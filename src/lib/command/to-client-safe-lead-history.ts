/**
 * S-18: client_viewer must not see internal lead_history payloads
 * (QA comments, status transitions, agent edits, IP, changed_by, metadata).
 * Only client_disposition-related events, with a minimal field allowlist.
 */

export const CLIENT_SAFE_HISTORY_CHANGE_TYPES = [
  "client_disposition",
  "client_disposition_set",
  "client_disposition_clear",
  "client_disposition_update",
] as const;

export type ClientSafeHistoryRow = {
  id: string;
  change_type: string;
  created_at: string;
  old_value: { client_disposition?: string | null } | null;
  new_value: { client_disposition?: string | null } | null;
};

function isClientDispositionChangeType(changeType: string): boolean {
  const ct = changeType.trim().toLowerCase();
  if (
    (CLIENT_SAFE_HISTORY_CHANGE_TYPES as readonly string[]).includes(ct)
  ) {
    return true;
  }
  // Defensive: any change_type that clearly names client_disposition.
  return ct.includes("client_disposition");
}

function pickDisposition(value: unknown): { client_disposition?: string | null } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!("client_disposition" in row)) return null;
  const v = row.client_disposition;
  return {
    client_disposition:
      v == null ? null : typeof v === "string" ? v : String(v),
  };
}

/** Strip one history row for client_viewer. Returns null if the event is internal-only. */
export function toClientSafeLeadHistoryRow(
  row: Record<string, unknown>
): ClientSafeHistoryRow | null {
  const changeType = String(row.change_type ?? "");
  if (!isClientDispositionChangeType(changeType)) return null;
  const id = row.id;
  const created_at = row.created_at;
  if (typeof id !== "string" || typeof created_at !== "string") return null;
  return {
    id,
    change_type: changeType,
    created_at,
    old_value: pickDisposition(row.old_value),
    new_value: pickDisposition(row.new_value),
  };
}

export function toClientSafeLeadHistory(
  rows: Array<Record<string, unknown>>
): ClientSafeHistoryRow[] {
  const out: ClientSafeHistoryRow[] = [];
  for (const row of rows) {
    const safe = toClientSafeLeadHistoryRow(row);
    if (safe) out.push(safe);
  }
  return out;
}
