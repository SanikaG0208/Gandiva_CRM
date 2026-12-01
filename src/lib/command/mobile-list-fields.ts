/**
 * Lean column sets for `view=mobile` list endpoints.
 * Keep in sync with what mobile Leads / Campaigns tabs render — not full web rows.
 *
 * Privacy:
 * - List never includes email/phone (detail only).
 * - client_viewer: intersection with CLIENT_SAFE_LEAD_FIELDS, minus status + lead_disposition.
 */

import { CLIENT_SAFE_LEAD_FIELDS } from "@/lib/command/client-lead-status-cards";
import { applyClientDisplayToRow } from "@/lib/command/client-display";

/** Base mobile leads list columns (internal/command). No email/phone. */
export const MOBILE_LEAD_LIST_COLUMNS = [
  "id",
  "lead_id",
  "campaign_id",
  "name",
  "first_name",
  "last_name",
  "job_title",
  "company_name",
  "status",
  "lead_disposition",
  "client_disposition",
  "delivery_status",
  "appointment",
  "created_at",
  "delivered_at",
  "updated_at",
] as const;

/** Fields client_viewer must never get on the mobile list (even if in CLIENT_SAFE). */
const MOBILE_CLIENT_LEAD_EXCLUDE = new Set([
  "email",
  "phone",
  "direct_number",
  "status",
  "lead_disposition",
  "qa_status",
  "qa_comments",
  "qa_name",
  "assigned_agent_id",
  "assigned_user",
  "creator_display_name",
]);

const CLIENT_SAFE_SET = new Set<string>(CLIENT_SAFE_LEAD_FIELDS);

/** Intersection of mobile list columns ∩ client-safe, minus status/disposition/PII. */
export const MOBILE_CLIENT_LEAD_LIST_COLUMNS = MOBILE_LEAD_LIST_COLUMNS.filter(
  (key) => CLIENT_SAFE_SET.has(key) && !MOBILE_CLIENT_LEAD_EXCLUDE.has(key)
);

export const MOBILE_LEAD_LIST_SELECT = `${MOBILE_LEAD_LIST_COLUMNS.join(", ")},
  campaigns(id, name, campaign_id)`;

/** client_viewer bound to client_id: inner join so campaigns.client_id can filter without a huge .in(). */
export const MOBILE_LEAD_LIST_SELECT_INNER = `${MOBILE_LEAD_LIST_COLUMNS.join(", ")},
  campaigns!inner(id, name, campaign_id)`;

export function toMobileLeadListRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of MOBILE_LEAD_LIST_COLUMNS) {
    if (key in row) out[key] = row[key];
  }
  // Never leak contact PII on list even if present on the row.
  delete out.email;
  delete out.phone;
  delete out.direct_number;
  const c = row.campaigns as { id?: string; name?: string; campaign_id?: string } | null | undefined;
  out.campaigns = c ? { id: c.id, name: c.name, campaign_id: c.campaign_id } : null;
  return out;
}

/**
 * client_viewer mobile list: client-safe ∩ mobile columns, no status/lead_disposition/PII.
 */
export function toMobileClientLeadListRow(
  row: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of MOBILE_CLIENT_LEAD_LIST_COLUMNS) {
    if (key in row) out[key] = row[key];
  }
  for (const key of MOBILE_CLIENT_LEAD_EXCLUDE) {
    delete out[key];
  }
  const c = row.campaigns as { id?: string; name?: string; campaign_id?: string } | null | undefined;
  out.campaigns = c ? { id: c.id, name: c.name, campaign_id: c.campaign_id } : null;
  return out;
}

/** Campaign list row for mobile home / campaigns tab. */
export const MOBILE_CAMPAIGN_LIST_COLUMNS = [
  "id",
  "campaign_id",
  "campaign_code",
  "name",
  "description",
  "status",
  "start_date",
  "end_date",
  "client_id",
  "lead_type",
  "campaign_type",
  "total_allocation",
  "achieved",
  "pending_allocation",
  "created_at",
  "created_by",
] as const;

/** Select includes client_name for privileged roles; embed clients.client_code for everyone. */
export const MOBILE_CAMPAIGN_LIST_SELECT = `${MOBILE_CAMPAIGN_LIST_COLUMNS.join(", ")},
  client_name,
  clients(client_code),
  campaign_metrics(sponsor_name, total_leads_allocated, total_leads_delivered)`;

export function toMobileCampaignListRow(
  row: Record<string, unknown>,
  roleNames: Array<string | null | undefined> = []
): Record<string, unknown> {
  const withDisplay = applyClientDisplayToRow(row, roleNames);
  const out: Record<string, unknown> = {};
  for (const key of MOBILE_CAMPAIGN_LIST_COLUMNS) {
    if (key in withDisplay) out[key] = withDisplay[key];
  }
  out.client_code = withDisplay.client_code ?? null;
  out.client_name = withDisplay.client_name ?? null;
  const m = withDisplay.campaign_metrics;
  out.campaign_metrics = m ?? null;
  if ("created_by_name" in withDisplay) out.created_by_name = withDisplay.created_by_name;
  if ("list_stats" in withDisplay) out.list_stats = withDisplay.list_stats;
  return out;
}
