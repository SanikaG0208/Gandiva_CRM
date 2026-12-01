import { NextResponse } from "next/server";
import { requireApi } from "@/lib/api/require-api";
import type { RequestSupabase } from "@/lib/supabase/request-client";
import { getProfile } from "@/lib/command/db";
import { hasCampaignFeedRole } from "@/lib/command/campaign-feed-access";
import { assertCampaignFeedAccess } from "@/lib/command/campaign-feed";

export type FeedAuthContext =
  | { ok: false; response: NextResponse }
  | {
      ok: true;
      supabase: RequestSupabase;
      userId: string;
      orgId: string;
      roleNames: string[];
      clientId: string | null;
    };

/**
 * Cookie (web) or Bearer (mobile). Pass `request` so Authorization is read.
 * Role + campaign scope checks unchanged.
 */
export async function authorizeCampaignFeed(
  campaignId: string,
  request?: Request
): Promise<FeedAuthContext> {
  if (!request) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  const gate = await requireApi(request, { scope: "org" });
  if (!gate.ok) return { ok: false, response: gate.response };

  const { supabase, user, orgId, roles: roleNames } = gate.ctx;
  if (!hasCampaignFeedRole(roleNames)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    };
  }

  const profile = await getProfile(supabase, user.id);
  if (!orgId) {
    return {
      ok: false,
      response: NextResponse.json({ error: "No organization" }, { status: 400 }),
    };
  }

  const access = await assertCampaignFeedAccess(
    supabase,
    campaignId,
    orgId,
    roleNames,
    profile?.client_id ?? null,
    user.email
  );

  if (!access.ok) {
    return {
      ok: false,
      response: NextResponse.json({ error: access.error }, { status: access.status }),
    };
  }

  return {
    ok: true,
    supabase,
    userId: user.id,
    orgId,
    roleNames,
    clientId: profile?.client_id ?? null,
  };
}
