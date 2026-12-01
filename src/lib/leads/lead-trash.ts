import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { getAdminClientSafe } from "@/lib/supabase/admin";
import { fetchUserRoleNames } from "@/lib/auth/server-roles";
import { isCampaignTeamLeaderRole } from "@/lib/auth/tl-access";
import { isSeniorTeamLeaderRole } from "@/lib/auth/stl-access";
import { fetchCampaignIdsForTeamLeader } from "@/lib/campaign/team-leader-assignments";
import { fetchCampaignIdsForSTL } from "@/lib/campaign/stl-assignments";
import { resolvePrimaryAuditRole } from "@/lib/audit/actor-role";

/**
 * Lead Trash. A lead is never physically deleted:
 *   delete   -> lead_is_mark_as_deleted = true,  lead_in_trash = true   (shown in Trash, restorable)
 *   restore  -> lead_is_mark_as_deleted = false, lead_in_trash = false  (back in normal lists)
 *   remove   -> lead_is_mark_as_deleted = true,  lead_in_trash = false  (kept in the DB, shown nowhere)
 */

export interface TrashContext {
  admin: SupabaseClient;
  userId: string;
  orgId: string;
  actorRole: string;
  /** Campaigns this TL / STL is assigned to; Trash is limited to leads in these. */
  campaignIds: string[];
}

export type TrashAuth =
  | { ok: true; ctx: TrashContext }
  | { ok: false; status: number; error: string };

/** Only a Team Leader or Senior Team Leader may use Trash, and only for campaigns assigned to them. */
export async function authorizeTrashAccess(): Promise<TrashAuth> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, status: 401, error: "Unauthorized" };

  const roleNames = await fetchUserRoleNames(supabase, user.id);
  const isTL = roleNames.some(isCampaignTeamLeaderRole);
  const isSTL = roleNames.some(isSeniorTeamLeaderRole);
  if (!isTL && !isSTL) {
    return { ok: false, status: 403, error: "Only Team Leader or Senior Team Leader can use Trash" };
  }

  const { data: profile } = await supabase.from("users").select("organization_id").eq("id", user.id).single();
  const orgId = (profile as { organization_id: string | null } | null)?.organization_id;
  if (!orgId) return { ok: false, status: 400, error: "No organization" };

  const admin = getAdminClientSafe();
  if (!admin) return { ok: false, status: 503, error: "Server is not configured for this action" };

  const ids = new Set<string>();
  const legacyFilters: string[] = [];
  if (isTL) {
    (await fetchCampaignIdsForTeamLeader(admin, user.id, orgId)).forEach((id) => ids.add(id));
    legacyFilters.push(`assigned_team_leader_id.eq.${user.id}`);
  }
  if (isSTL) {
    (await fetchCampaignIdsForSTL(admin, user.id, orgId)).forEach((id) => ids.add(id));
    legacyFilters.push(`assigned_stl_id.eq.${user.id}`);
  }
  const { data: legacy } = await admin
    .from("campaigns")
    .select("id")
    .eq("organization_id", orgId)
    .or(legacyFilters.join(","));
  ((legacy ?? []) as { id: string }[]).forEach((c) => ids.add(c.id));

  return {
    ok: true,
    ctx: { admin, userId: user.id, orgId, actorRole: resolvePrimaryAuditRole(roleNames), campaignIds: [...ids] },
  };
}

const CHUNK = 100;

/**
 * Restores leads that are in the caller's Trash. Returns the ids actually restored.
 * Database triggers refresh the campaign counts when lead_is_mark_as_deleted changes.
 */
export async function restoreLeadsFromTrash(ctx: TrashContext, leadIds: string[]): Promise<string[]> {
  return updateTrashLeads(ctx, leadIds, {
    lead_is_mark_as_deleted: false,
    lead_in_trash: false,
    trashed_at: null,
    trashed_by: null,
  });
}

/** "Delete" from Trash: the lead leaves Trash but stays in the database, still flagged as deleted. */
export async function removeLeadsFromTrash(ctx: TrashContext, leadIds: string[]): Promise<string[]> {
  return updateTrashLeads(ctx, leadIds, {
    lead_in_trash: false,
    trash_removed_at: new Date().toISOString(),
    trash_removed_by: ctx.userId,
  });
}

async function updateTrashLeads(
  ctx: TrashContext,
  leadIds: string[],
  patch: Record<string, unknown>
): Promise<string[]> {
  if (ctx.campaignIds.length === 0) return [];
  const done: string[] = [];
  for (let i = 0; i < leadIds.length; i += CHUNK) {
    const { data, error } = await ctx.admin
      .from("leads")
      .update(patch as never)
      .in("id", leadIds.slice(i, i + CHUNK))
      .in("campaign_id", ctx.campaignIds)
      .eq("organization_id", ctx.orgId)
      .eq("lead_is_mark_as_deleted", true)
      .eq("lead_in_trash", true)
      .select("id");
    if (error) throw new Error(error.message);
    ((data ?? []) as { id: string }[]).forEach((r) => done.push(r.id));
  }
  return done;
}

export function parseLeadIds(body: unknown): string[] {
  const b = (body ?? {}) as { lead_ids?: unknown; lead_id?: unknown };
  const raw = Array.isArray(b.lead_ids) ? b.lead_ids : typeof b.lead_id === "string" ? [b.lead_id] : [];
  return [...new Set(raw.map(String).filter(Boolean))].slice(0, 1000);
}
