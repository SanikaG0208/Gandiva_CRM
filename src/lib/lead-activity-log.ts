import type { SupabaseClient } from "@supabase/supabase-js";
import { appendLeadHistory } from "@/lib/command/rules-engine";
import { getAdminClientSafe } from "@/lib/supabase/admin";

/**
 * Lead activity log: "who changed which field from what to what".
 *
 * Every save of a lead (the edit drawer, or a row of a bulk Excel/CSV upload) is compared with the
 * values the lead had just before, and ONE entry listing only the fields that really changed is
 * appended to the immutable `lead_history` table (change_type = "lead_edit"). Saving a form without
 * changing anything writes nothing.
 */

export { LEAD_ACTIVITY_LOG_VIEWER_ROLES } from "@/lib/lead-activity-roles";

export type LeadActivitySource = "form" | "bulk_import";

export interface LeadFieldChange {
  field: string;
  label: string;
  before: string;
  after: string;
}

/** Fields that change as a side effect of a save, or are not "edits" — never logged. */
const UNTRACKED_FIELDS = new Set([
  "id",
  "lead_id",
  "campaign_id",
  "organization_id",
  "created_by",
  "created_at",
  "updated_at",
  "channel",
  "lead_is_mark_as_deleted",
  // Stamped automatically when a QA saves; the log entry itself already names the QA.
  "qa_name",
  "qa_audited_by_id",
  "qa_audited_at",
  "delivered_at",
  "delivered_by",
]);

const LABEL_OVERRIDES: Record<string, string> = {
  qa_status: "QA Status",
  qa_comments: "QA Comments",
  audit_date: "Audit Date",
  ra_comment: "RA Comment",
  special_comments: "Lead Meeting Notes",
  lead_tagging: "Lead Tagging",
  lead_disposition: "Lead Disposition",
  contact_linkedin_url: "Contact LinkedIn URL",
  company_linkedin_url: "Company LinkedIn URL",
  job_title_link: "Job Title Link",
  phone_number_link: "Phone Number Link",
  address_link: "Address Link",
  industry_type_link: "Industry Type Link",
  employee_size_link: "Employee Size Link",
  revenue_link: "Revenue Link",
  founded_years_link: "Founded Years Link",
  sic_code_link: "SIC Code Link",
  naics_code_link: "NAICS Code Link",
  company_website_link: "Company Website Link",
  ev_tool: "EV Tool",
  vv_status: "VV Status",
  email_status: "Email Status",
  sic_code: "SIC Code",
  naics_code: "NAICS Code",
  zip_code: "Zip Code",
  cq1: "CQ1",
  cq2: "CQ2",
  cq3: "CQ3",
  cq4: "CQ4",
  cq5: "CQ5",
  extra_cq: "Extra CQs",
  asset_title: "Asset Title 1",
  asset_title2: "Asset Title 2",
  followup_date: "Follow-up Date",
  rectification_qa_name: "Rectification QA",
};

export function leadFieldLabel(field: string): string {
  if (LABEL_OVERRIDES[field]) return LABEL_OVERRIDES[field];
  return field
    .split("_")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/** JSON with sorted keys, so two equal objects always compare equal. */
function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

function norm(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v.trim();
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v) || typeof v === "object") {
    const s = stableStringify(v);
    return s === "{}" || s === "[]" ? "" : s;
  }
  return String(v).trim();
}

const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T/;

/** Equal after trimming; two timestamps are equal if they are the same instant, however written. */
function sameValue(a: unknown, b: unknown): boolean {
  const x = norm(a);
  const y = norm(b);
  if (x === y) return true;
  if (ISO_DATETIME.test(x) && ISO_DATETIME.test(y)) {
    const dx = Date.parse(x);
    const dy = Date.parse(y);
    if (!Number.isNaN(dx) && !Number.isNaN(dy)) return dx === dy;
  }
  return false;
}

const MAX_VALUE_LENGTH = 400;

function show(v: unknown): string {
  const s = norm(v);
  return s.length > MAX_VALUE_LENGTH ? `${s.slice(0, MAX_VALUE_LENGTH)}…` : s;
}

/** The fields in `updates` whose value really differs from `before` (untracked fields are skipped). */
export function diffLeadChanges(
  before: Record<string, unknown>,
  updates: Record<string, unknown>
): LeadFieldChange[] {
  const changes: LeadFieldChange[] = [];
  for (const field of Object.keys(updates)) {
    if (UNTRACKED_FIELDS.has(field)) continue;
    const after = updates[field];
    if (after === undefined) continue;
    if (sameValue(before[field], after)) continue;
    changes.push({ field, label: leadFieldLabel(field), before: show(before[field]), after: show(after) });
  }
  return changes;
}

/**
 * The current values of the fields about to be written. Returns null if they could not be read —
 * the caller then logs nothing rather than a misleading "everything changed".
 */
export async function snapshotLeadBefore(
  client: SupabaseClient,
  leadId: string,
  campaignId: string,
  fields: string[]
): Promise<Record<string, unknown> | null> {
  const columns = [...new Set(fields.filter((f) => !UNTRACKED_FIELDS.has(f)))];
  if (columns.length === 0) return {};
  try {
    const { data, error } = await client
      .from("leads")
      .select(columns.join(","))
      .eq("id", leadId)
      .eq("campaign_id", campaignId)
      .maybeSingle();
    if (error || !data) return null;
    return data as unknown as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Name to show for the person who made the change. */
export async function getActorLabel(client: SupabaseClient, userId: string): Promise<string> {
  try {
    const { data } = await client.from("users").select("full_name, email").eq("id", userId).maybeSingle();
    const u = data as { full_name: string | null; email: string | null } | null;
    return u?.full_name?.trim() || u?.email?.trim() || "Unknown user";
  } catch {
    return "Unknown user";
  }
}

/**
 * Appends one activity-log entry for a lead save. Never throws: a logging problem must not make a
 * lead save fail. Does nothing when nothing changed or the "before" values are unknown.
 */
export async function logLeadEdit(
  client: SupabaseClient,
  opts: {
    leadId: string;
    changedBy: string;
    actorName: string;
    actorRole: string;
    source: LeadActivitySource;
    before: Record<string, unknown> | null;
    updates: Record<string, unknown>;
    fileName?: string | null;
  }
): Promise<void> {
  try {
    if (!opts.before) return;
    const changes = diffLeadChanges(opts.before, opts.updates);
    if (changes.length === 0) return;

    const oldValue: Record<string, unknown> = {};
    const newValue: Record<string, unknown> = {};
    for (const c of changes) {
      oldValue[c.field] = c.before;
      newValue[c.field] = c.after;
    }

    // Write with the service connection when there is one, so logging never depends on the editor's row-level access.
    const writer = (getAdminClientSafe() ?? client) as never;
    await appendLeadHistory(writer, {
      leadId: opts.leadId,
      changedBy: opts.changedBy,
      changeType: "lead_edit",
      oldValue,
      newValue,
      triggerSource: "manual",
      reasonCode: "lead_edit",
      metadata: {
        source: opts.source,
        actor_name: opts.actorName,
        actor_role: opts.actorRole,
        file_name: opts.fileName ?? null,
        changes,
      },
    });
  } catch (error) {
    console.error("[lead-activity-log] Could not write activity log entry", error);
  }
}

/**
 * One activity-log entry per lead for a status event that is not a field edit
 * (moved to Trash, restored, removed from Trash). Never throws.
 */
export async function logLeadStatusEvents(
  client: SupabaseClient,
  opts: {
    leadIds: string[];
    changedBy: string;
    actorName: string;
    actorRole: string;
    before: string;
    after: string;
  }
): Promise<void> {
  try {
    const writer = (getAdminClientSafe() ?? client) as never;
    const change = { field: "lead_trash_status", label: "Lead", before: opts.before, after: opts.after };
    for (let i = 0; i < opts.leadIds.length; i += 20) {
      await Promise.allSettled(
        opts.leadIds.slice(i, i + 20).map((leadId) =>
          appendLeadHistory(writer, {
            leadId,
            changedBy: opts.changedBy,
            changeType: "lead_edit",
            oldValue: { lead_trash_status: opts.before },
            newValue: { lead_trash_status: opts.after },
            triggerSource: "manual",
            reasonCode: "lead_edit",
            metadata: {
              source: "form",
              actor_name: opts.actorName,
              actor_role: opts.actorRole,
              file_name: null,
              changes: [change],
            },
          })
        )
      );
    }
  } catch (error) {
    console.error("[lead-activity-log] Could not write status events", error);
  }
}
