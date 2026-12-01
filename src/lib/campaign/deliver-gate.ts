import type { SupabaseClient } from "@supabase/supabase-js";
import {
  countCampaignLeads,
  MIS_DELIVERED_ACHIEVED_OPTIONS,
  resolveCampaignPendingAllocation,
} from "@/lib/campaign-allocation";

/** Campaign statuses that must not accept new MIS/QA TL deliveries. */
export const NON_DELIVERABLE_CAMPAIGN_STATUSES = [
  "paused",
  "completed",
  "cancelled",
] as const;

export type NonDeliverableCampaignStatus =
  (typeof NON_DELIVERABLE_CAMPAIGN_STATUSES)[number];

export type DeliverGateDenial = {
  status: 409;
  code: "CAMPAIGN_NOT_DELIVERABLE" | "ALLOCATION_FULL";
  error: string;
};

const BLOCKED = new Set<string>(NON_DELIVERABLE_CAMPAIGN_STATUSES);

export function isNonDeliverableCampaignStatus(
  status: string | null | undefined
): status is NonDeliverableCampaignStatus {
  return BLOCKED.has(String(status ?? "").trim().toLowerCase());
}

/**
 * Block deliver when campaign is paused / completed / cancelled.
 * Clear 409 message for MIS / QA TL UI.
 */
export function denyIfCampaignStatusBlocksDelivery(
  campaignStatus: string | null | undefined
): DeliverGateDenial | null {
  const normalized = String(campaignStatus ?? "").trim().toLowerCase();
  if (!BLOCKED.has(normalized)) return null;
  return {
    status: 409,
    code: "CAMPAIGN_NOT_DELIVERABLE",
    error: `Cannot deliver leads while campaign status is ${normalized}`,
  };
}

/**
 * Allocation-full block is **opt-in** until Ops (Shubham) confirms.
 * Default OFF so bonus / over-allocation delivers remain allowed.
 * Enable with `DELIVER_GATE_ENFORCE_ALLOCATION=1` (or `true` / `yes`).
 */
export function isAllocationFullGateEnabled(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const raw = (env.DELIVER_GATE_ENFORCE_ALLOCATION ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

/**
 * Block deliver when MIS-delivered count has reached `total_allocation`.
 * Uses `resolveCampaignPendingAllocation` (no allocation → allow).
 * No-op when the allocation flag is off (default).
 */
export function denyIfAllocationFull(
  totalAllocation: number | null | undefined,
  deliveredCount: number,
  env: NodeJS.ProcessEnv = process.env
): DeliverGateDenial | null {
  if (!isAllocationFullGateEnabled(env)) return null;
  const pending = resolveCampaignPendingAllocation(
    { total_allocation: totalAllocation },
    { delivered: deliveredCount },
    MIS_DELIVERED_ACHIEVED_OPTIONS
  );
  if (pending == null || pending > 0) return null;
  return {
    status: 409,
    code: "ALLOCATION_FULL",
    error: "Cannot deliver: campaign has reached total allocation",
  };
}

export type AssertMayDeliverLeadArgs = {
  campaignId: string;
  orgId?: string;
  campaignStatus: string | null | undefined;
  totalAllocation: number | null | undefined;
  /** Lead already `delivery_status = delivered` (stamp repair) — skip allocation cap. */
  leadAlreadyDelivered: boolean;
};

/**
 * Shared gate for `PATCH …/campaigns/:id/leads` when setting `delivery_status = delivered`.
 * Status always checked; allocation only for first-time delivers.
 */
export async function assertMayDeliverLead(
  supabase: SupabaseClient,
  args: AssertMayDeliverLeadArgs
): Promise<DeliverGateDenial | null> {
  const statusDenial = denyIfCampaignStatusBlocksDelivery(args.campaignStatus);
  if (statusDenial) return statusDenial;
  if (args.leadAlreadyDelivered) return null;
  if (!isAllocationFullGateEnabled()) return null;

  const deliveredCount = await countCampaignLeads(supabase, args.campaignId, {
    orgId: args.orgId,
    deliveredOnly: true,
  });
  return denyIfAllocationFull(args.totalAllocation, deliveredCount);
}
