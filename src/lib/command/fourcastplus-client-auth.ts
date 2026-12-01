import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getProfile, getRoleNames } from "@/lib/command/db";
import {
  buildClientViewerCampaignScope,
  clientViewerScopeHasAccess,
  type ClientViewerCampaignScope,
} from "@/lib/command/client-viewer-scope";
import { getLeadStatusCardsClientName } from "@/lib/command/client-lead-status-cards";

type SupabaseServer = Awaited<ReturnType<typeof createClient>>;

export type FourCastPlusClientViewerContext =
  | {
      ok: true;
      userId: string;
      orgId: string;
      clientId: string;
      /** Populated for email-override scopes (small allowlist). Empty for bound client. */
      campaignIds: string[];
      scope: ClientViewerCampaignScope;
    }
  | { ok: false; response: NextResponse };

/**
 * For endpoints only the 4castplus client viewer may use: the caller must be a client_viewer whose
 * client is 4castplus (2-of-4 identity match). Scope is either bound client_id or a tiny email override.
 */
export async function requireFourCastPlusClientViewer(
  supabase: SupabaseServer
): Promise<FourCastPlusClientViewerContext> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };

  const forbidden = { ok: false as const, response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  const roles = await getRoleNames(supabase, user.id);
  if (!roles.includes("client_viewer")) return forbidden;

  const profile = await getProfile(supabase, user.id);
  const orgId = profile?.organization_id ?? "";
  if (!orgId || !profile?.client_id) return forbidden;
  if (!(await getLeadStatusCardsClientName(supabase, profile.client_id))) return forbidden;

  const scope = buildClientViewerCampaignScope(user.email, profile.client_id);
  if (!clientViewerScopeHasAccess(scope)) return forbidden;

  return {
    ok: true,
    userId: user.id,
    orgId,
    clientId: profile.client_id,
    campaignIds: scope.mode === "campaign_ids" ? scope.campaignIds : [],
    scope,
  };
}
