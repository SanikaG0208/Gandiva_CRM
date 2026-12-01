/**
 * S-17: client_viewer campaign create/PATCH — keep UI-visible non-money fields
 * (including total_allocation, status, sponsor_name). Silently drop billing money
 * and pacing keys.
 *
 * CampaignForm client-visible fields (kept):
 * campaign_id, name, campaign_type, client_id (server-forced), status, description,
 * revenue_size, start_date, end_date, total_allocation, sponsor_name (metrics row only),
 * lead_aggregated, campaign_questions (+ files via separate API).
 *
 * Dropped: cpl, revenue, booked, total_campaign_spend, other metrics money fields, pacing_*.
 */

export const CLIENT_VIEWER_CAMPAIGN_WRITE_FIELDS = [
  "campaign_id",
  "name",
  "campaign_type",
  "description",
  "revenue_size",
  "start_date",
  "end_date",
  "status",
  "total_allocation",
  "lead_aggregated",
  "campaign_questions",
] as const;

export type ClientViewerCampaignWriteField =
  (typeof CLIENT_VIEWER_CAMPAIGN_WRITE_FIELDS)[number];

/** Keys that must never be applied from a client_viewer body (S-17). */
export const CLIENT_VIEWER_CAMPAIGN_DROP_FIELDS = [
  "cpl",
  "revenue",
  "booked",
  "organization_id",
  "client_id",
  "client_name",
  "total_leads_allocated",
  "total_campaign_spend",
  "total_leads_delivered",
  "daily_reporting",
  "channel_split",
  "deficit_leads",
  "lead_increment",
  "lead_replace",
  "metric_date",
  "metrics",
  "pacing_batch_count",
  "pacing_interval_days",
  "pacing_start_date",
  "pacing_recurring",
  "industry",
  "geography",
  "lead_type",
  "additional_comments",
  "weekly_call",
  "weekly_report",
  "leads",
] as const;

const WRITE_SET = new Set<string>(CLIENT_VIEWER_CAMPAIGN_WRITE_FIELDS);

/**
 * Campaign-table fields only (sponsor_name is metrics — handled separately).
 */
export function pickClientViewerCampaignWriteBody(
  body: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of CLIENT_VIEWER_CAMPAIGN_WRITE_FIELDS) {
    if (key in body) out[key] = body[key];
  }
  return out;
}

export function isClientViewerCampaignWriteField(key: string): boolean {
  return WRITE_SET.has(key);
}

/** True when the body would have triggered the full metrics/spend upsert path. */
export function bodyHasCampaignMetricsPayload(body: Record<string, unknown>): boolean {
  return (
    "metrics" in body ||
    "sponsor_name" in body ||
    "total_leads_allocated" in body ||
    "total_campaign_spend" in body ||
    "total_leads_delivered" in body ||
    "daily_reporting" in body ||
    "channel_split" in body ||
    "deficit_leads" in body ||
    "lead_increment" in body ||
    "lead_replace" in body
  );
}

/** client_viewer may set sponsor_name alone (no spend / delivery metrics). */
export function pickClientViewerSponsorName(
  body: Record<string, unknown>
): string | null | undefined {
  if (!("sponsor_name" in body)) return undefined;
  const v = body.sponsor_name;
  if (v === null) return null;
  if (typeof v === "string") return v;
  return null;
}
