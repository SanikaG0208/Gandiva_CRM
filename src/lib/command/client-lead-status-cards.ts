import type { createClient } from "@/lib/supabase/server";
import { getAdminClientSafe } from "@/lib/supabase/admin";
import {
  FOURCASTPLUS_CLIENT,
  isFourCastPlusClientRecord,
  FOURCASTPLUS_DISPOSITION_CARDS,
  FOURCASTPLUS_HAS_CARD_RULES,
  classifyFourCastPlusLeads,
  type FourCastPlusDispositionCounts,
} from "@/lib/fourcastplus";

type SupabaseServer = Awaited<ReturnType<typeof createClient>>;


/** Shown in "Created By" on the client's single summary row. */
export const CLIENT_SUMMARY_CREATED_BY = "Sanket";

/**
 * The client's company name when this client_viewer's client is one of the
 * clients above, otherwise null.
 */
export async function getLeadStatusCardsClientName(
  supabase: SupabaseServer,
  clientId: string | null | undefined
): Promise<string | null> {
  if (!clientId) return null;
  // Service role when available: a client_viewer may not be able to read the clients table.
  const db = getAdminClientSafe() ?? supabase;
  const { data } = await db
    .from("clients")
    .select("id, company_name, client_code, contact_work_email")
    .eq("id", clientId)
    .maybeSingle();
  const client = data as {
    id: string;
    company_name: string | null;
    client_code: string | null;
    contact_work_email: string | null;
  } | null;
  // Only the 4castplus client (see FOURCASTPLUS_CLIENT): 2 of id / code / name / email must match.
  return client && isFourCastPlusClientRecord(client) ? (client.company_name ?? FOURCASTPLUS_CLIENT.companyName) : null;
}

type Row = Record<string, unknown>;
const num = (v: unknown) => Number(v ?? 0) || 0;

/**
 * Collapses a client's campaigns into ONE row for the Campaign Command Center
 * table: the client's name, "Created By" = Sanket, and the other columns rolled
 * up (allocations and lead counts summed, earliest start, latest end, lead types
 * combined). The row carries `is_client_summary` so the table does not link it
 * to a single campaign.
 */
export function mergeCampaignsIntoClientRow(rows: Row[], companyName: string): Row[] {
  if (rows.length === 0) return [];
  const first = rows[0];
  const statuses = rows.map((r) => String(r.status ?? ""));
  const starts = rows.map((r) => r.start_date as string | null).filter((d): d is string => !!d).sort();
  const ends = rows.map((r) => r.end_date as string | null).filter((d): d is string => !!d).sort();
  const leadTypes = [...new Set(rows.map((r) => String(r.lead_type ?? "").trim()).filter(Boolean))];

  type Stats = Record<string, number>;
  const stats = rows.map((r) => (r.list_stats ?? {}) as Stats);
  const sumStat = (key: string) => stats.reduce((s, x) => s + num(x[key]), 0);
  const totalLeads = sumStat("total_leads");
  const qualified = sumStat("qualified_count");

  return [
    {
      ...first,
      name: companyName,
      campaign_code: null,
      client_name: companyName,
      created_by_name: CLIENT_SUMMARY_CREATED_BY,
      lead_type: leadTypes.join(", ") || null,
      status: statuses.includes("active") ? "active" : statuses[0] || "active",
      start_date: starts[0] ?? null,
      end_date: ends[ends.length - 1] ?? null,
      cpl: null,
      total_allocation: rows.reduce((s, r) => s + num(r.total_allocation), 0),
      achieved: rows.reduce((s, r) => s + num(r.achieved), 0),
      pending_allocation: rows.reduce((s, r) => s + num(r.pending_allocation), 0),
      list_stats: {
        total_leads: totalLeads,
        delivered_count: sumStat("delivered_count"),
        qualified_count: qualified,
        qualified_pct: totalLeads > 0 ? Math.round((qualified / totalLeads) * 1000) / 10 : 0,
        qa_verified_pct:
          totalLeads > 0
            ? Math.round(stats.reduce((s, x) => s + num(x.qa_verified_pct) * num(x.total_leads), 0) / totalLeads)
            : 0,
        override_count: sumStat("override_count"),
        consent_issues_count: sumStat("consent_issues_count"),
        dq_count: sumStat("dq_count"),
        unresolved_alerts: sumStat("unresolved_alerts"),
      },
      is_client_summary: true,
    },
  ];
}

export interface FourCastPlusLeadSummary {
  /** Every lead across the campaigns (deleted excluded). */
  total: number;
  /** Per card, each lead counted in at most one card. */
  counts: FourCastPlusDispositionCounts;
  /** Leads that match no card yet, so counts + unclassified = total. */
  unclassified: number;
}

/**
 * Total and per-card counts across every campaign the viewer can see (not just the current
 * page of the list). A lead counts toward every card it matches, so a card's count can overlap
 * with another's. "Not yet classified" is the leads that match no card.
 */
export async function summarizeFourCastPlusLeads(
  supabase: SupabaseServer,
  organizationId: string,
  campaignIds: string[],
  opts?: { clientId?: string | null }
): Promise<FourCastPlusLeadSummary> {
  const emptyCounts = () =>
    Object.fromEntries(FOURCASTPLUS_DISPOSITION_CARDS.map((c) => [c.key, 0])) as FourCastPlusDispositionCounts;
  const clientId = opts?.clientId?.trim() || null;
  if (!clientId && campaignIds.length === 0) {
    return { total: 0, counts: emptyCounts(), unclassified: 0 };
  }

  const total = await countAllLeads(supabase, organizationId, campaignIds, clientId);
  if (!FOURCASTPLUS_HAS_CARD_RULES || total === 0) {
    return { total, counts: emptyCounts(), unclassified: total };
  }

  type Row = { lead_disposition?: string | null; client_disposition?: string | null };
  // PostgREST caps one response at 1000 rows, so page through the dispositions.
  const PAGE = 1000;
  const scan = async (columns: string) => {
    const counts = emptyCounts();
    let classified = 0;
    for (let offset = 0; ; offset += PAGE) {
      let q = clientId
        ? supabase
            .from("leads")
            .select(`${columns}, campaigns!inner(client_id)`)
            .eq("organization_id", organizationId)
            .eq("campaigns.client_id", clientId)
            .eq("lead_is_mark_as_deleted", false)
        : supabase
            .from("leads")
            .select(columns)
            .eq("organization_id", organizationId)
            .in("campaign_id", campaignIds)
            .eq("lead_is_mark_as_deleted", false);
      const { data, error } = await q
        .order("id", { ascending: true })
        .range(offset, offset + PAGE - 1);
      if (error) throw new Error(error.message);
      const rows = (data ?? []) as unknown as Row[];
      for (const row of rows) {
        const keys = classifyFourCastPlusLeads(row);
        if (keys.length > 0) classified += 1;
        for (const key of keys) counts[key] += 1;
      }
      if (rows.length < PAGE) break;
    }
    return { counts, classified };
  };

  let result: { counts: FourCastPlusDispositionCounts; classified: number };
  try {
    result = await scan("lead_disposition, client_disposition");
  } catch {
    // The client's own disposition column isn't there yet (migration not run): use the agents' value alone.
    result = await scan("lead_disposition");
  }
  return { total, counts: result.counts, unclassified: Math.max(0, total - result.classified) };
}

/**
 * The only lead fields a 4castplus client_viewer receives in the all-leads
 * view. A whitelist, so QA status, audit notes, call notes and anything added
 * to leads later stay private by default. Voice recordings are separate and are
 * never requested for this view.
 */
/** Allowlist for client_viewer lead responses (detail / web). Exported for mobile intersection. */
export const CLIENT_SAFE_LEAD_FIELDS = [
  "id",
  "lead_id",
  "campaign_id",
  "name",
  "first_name",
  "last_name",
  "salutation",
  "email",
  "phone",
  "direct_number",
  "job_title",
  "job_level",
  "job_function",
  "department",
  "company_name",
  "company_number",
  "industry",
  "employee_size",
  "revenue_range",
  "address",
  "city",
  "state",
  "country",
  "zip_code",
  "contact_linkedin_url",
  "company_linkedin_url",
  "company_website_link",
  "status",
  "lead_disposition",
  "client_disposition",
  "created_at",
  "campaigns",
] as const;

export function toClientSafeLead(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of CLIENT_SAFE_LEAD_FIELDS) {
    if (key in row) out[key] = row[key];
  }
  // Only the campaign's identity, not its internal client / dates metadata.
  const c = row.campaigns as { id?: string; name?: string; campaign_id?: string } | null | undefined;
  out.campaigns = c ? { id: c.id, name: c.name, campaign_id: c.campaign_id } : null;
  return out;
}

/** Total number of leads across the given campaigns (deleted leads excluded). */
export async function countAllLeads(
  supabase: SupabaseServer,
  organizationId: string,
  campaignIds: string[],
  clientId?: string | null
): Promise<number> {
  if (clientId) {
    const { count } = await supabase
      .from("leads")
      .select("id, campaigns!inner(client_id)", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("campaigns.client_id", clientId)
      .eq("lead_is_mark_as_deleted", false);
    return count ?? 0;
  }
  if (campaignIds.length === 0) return 0;
  const { count } = await supabase
    .from("leads")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .in("campaign_id", campaignIds)
    .eq("lead_is_mark_as_deleted", false);
  return count ?? 0;
}
