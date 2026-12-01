import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { normalizeRoleNames } from "@/lib/auth/config";
import { getLeadStatusCardsClientName } from "@/lib/command/client-lead-status-cards";
import { hasCampaignFeedRole } from "@/lib/command/campaign-feed-access";
import { hasCommandRole } from "@/lib/command/rules-engine";

export type ClientFeatures = {
  /** 4castplus disposition cards + PATCH client-disposition (same gate as web). */
  disposition_enabled: boolean;
  /** Non-delivered leads allowed in list/detail (same gate as disposition). */
  all_leads_view: boolean;
  /** Campaign feed tab / Ask (hasCampaignFeedRole). */
  can_post_feed: boolean;
  /** Create/edit campaign (dashboard canCreate / PATCH allowlist roles). */
  can_update_campaign: boolean;
};

/**
 * client_viewer-only feature flags for GET /api/profile.
 * Null for non-client roles. Gates match web Command Center helpers.
 */
export async function resolveClientFeatures(
  supabase: SupabaseClient<Database>,
  roleNames: string[],
  clientId: string | null
): Promise<ClientFeatures | null> {
  const roles = normalizeRoleNames(roleNames);
  if (!roles.includes("client_viewer")) return null;

  const gatedName = clientId
    ? await getLeadStatusCardsClientName(supabase, clientId)
    : null;
  const dispositionEnabled = gatedName !== null;

  const canUpdateCampaign =
    roles.includes("client_viewer") ||
    hasCommandRole(roles) ||
    roles.includes("admin");

  return {
    disposition_enabled: dispositionEnabled,
    all_leads_view: dispositionEnabled,
    can_post_feed: hasCampaignFeedRole(roles),
    can_update_campaign: canUpdateCampaign,
  };
}
