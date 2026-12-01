/**
 * Admin-only LATERAL page for bound client_viewer mobile lists
 * (delivered_at DESC NULLS LAST, id DESC — same as web client_viewer list).
 * Pair with docs/backend/sql/client-viewer-lateral-delivered-list-editor.sql
 * (service_role EXECUTE only — never call with the user-scoped Supabase client).
 */

import type { AdminClient } from "@/lib/supabase/admin";

export const LIST_CLIENT_VIEWER_DELIVERED_LEADS_RPC =
  "list_client_viewer_delivered_leads_page" as const;

/** Row key used for delivered_at DESC NULLS LAST, id DESC pagination. */
export type DeliveredAtCursorRow = {
  id: string;
  delivered_at: string | null;
};

/**
 * Mirror of the SQL cursor predicate (including NULL delivered_at tail).
 * - No cursor → all rows
 * - Dated cursor → older dated rows, same-date lower id, or any NULL delivered_at
 * - Null-tail cursor (date null, id set) → NULL delivered_at AND id < cursor id
 */
export function matchesDeliveredAtDescNullsLastCursor(
  row: DeliveredAtCursorRow,
  cursor: DeliveredAtCursorRow | null
): boolean {
  if (!cursor) return true;
  if (cursor.delivered_at !== null) {
    if (row.delivered_at === null) return true;
    if (row.delivered_at < cursor.delivered_at) return true;
    if (row.delivered_at === cursor.delivered_at && row.id < cursor.id) return true;
    return false;
  }
  return row.delivered_at === null && row.id < cursor.id;
}

/** Same order as PostgREST `.order(delivered_at,{ascending:false,nullsFirst:false}).order(id,{ascending:false})`. */
export function compareDeliveredAtDescNullsLast(
  a: DeliveredAtCursorRow,
  b: DeliveredAtCursorRow
): number {
  if (a.delivered_at === null && b.delivered_at === null) {
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
  }
  if (a.delivered_at === null) return 1;
  if (b.delivered_at === null) return -1;
  if (a.delivered_at !== b.delivered_at) {
    return a.delivered_at < b.delivered_at ? 1 : -1;
  }
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/** Paginate a globally ordered list with the RPC cursor semantics (limit+1 style). */
export function pageDeliveredAtDescNullsLast(
  rows: DeliveredAtCursorRow[],
  limit: number,
  cursor: DeliveredAtCursorRow | null
): { page: DeliveredAtCursorRow[]; hasMore: boolean; nextCursor: DeliveredAtCursorRow | null } {
  const ordered = [...rows].sort(compareDeliveredAtDescNullsLast);
  const filtered = ordered.filter((r) => matchesDeliveredAtDescNullsLastCursor(r, cursor));
  const slice = filtered.slice(0, limit + 1);
  const hasMore = slice.length > limit;
  const page = hasMore ? slice.slice(0, limit) : slice;
  const last = page[page.length - 1] ?? null;
  return {
    page,
    hasMore,
    nextCursor: hasMore && last ? { id: last.id, delivered_at: last.delivered_at } : null,
  };
}

export type LateralDeliveredLeadRpcRow = {
  id: string;
  lead_id: string | null;
  campaign_id: string | null;
  name: string | null;
  first_name: string | null;
  last_name: string | null;
  job_title: string | null;
  company_name: string | null;
  client_disposition: string | null;
  delivery_status: string | null;
  appointment: string | null;
  created_at: string | null;
  delivered_at: string | null;
  updated_at: string | null;
  campaign_uuid: string | null;
  campaign_name: string | null;
  campaign_code: string | null;
};

type RpcClient = {
  rpc: (
    fn: string,
    args: Record<string, unknown>
  ) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>;
};

/** Map RPC row → shape expected by toMobileClientLeadListRow (incl. campaigns embed). */
export function mapLateralDeliveredLeadRow(
  row: LateralDeliveredLeadRpcRow
): Record<string, unknown> {
  return {
    id: row.id,
    lead_id: row.lead_id,
    campaign_id: row.campaign_id,
    name: row.name,
    first_name: row.first_name,
    last_name: row.last_name,
    job_title: row.job_title,
    company_name: row.company_name,
    client_disposition: row.client_disposition,
    delivery_status: row.delivery_status,
    appointment: row.appointment,
    created_at: row.created_at,
    delivered_at: row.delivered_at,
    updated_at: row.updated_at,
    campaigns: row.campaign_uuid
      ? {
          id: row.campaign_uuid,
          name: row.campaign_name,
          campaign_id: row.campaign_code,
        }
      : null,
  };
}

export async function listClientViewerDeliveredLeadsPage(
  admin: AdminClient,
  opts: {
    organizationId: string;
    clientId: string;
    /** Fetch this many rows (callers pass limit+1 for hasMore). */
    limit: number;
    cursorDeliveredAt: string | null;
    cursorId: string | null;
  }
): Promise<{ rows: Record<string, unknown>[]; error: string | null }> {
  const client = admin as unknown as RpcClient;
  const { data, error } = await client.rpc(LIST_CLIENT_VIEWER_DELIVERED_LEADS_RPC, {
    p_organization_id: opts.organizationId,
    p_client_id: opts.clientId,
    p_limit: opts.limit,
    p_cursor_delivered_at: opts.cursorDeliveredAt,
    p_cursor_id: opts.cursorId,
  });

  if (error) {
    return { rows: [], error: error.message };
  }

  const raw = (Array.isArray(data) ? data : []) as LateralDeliveredLeadRpcRow[];
  return { rows: raw.map(mapLateralDeliveredLeadRow), error: null };
}
