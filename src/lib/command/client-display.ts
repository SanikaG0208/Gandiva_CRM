/**
 * Client identity on API responses: prefer opaque client_code; real names only for
 * roles that already see company names on web (admin / sales / sales_manager).
 */

import { normalizeRoleName } from "@/lib/auth/config";

const CLIENT_NAME_ROLES = new Set(["admin", "sales", "sales_manager"]);

export function canSeeClientName(
  roleNames: Array<string | null | undefined>
): boolean {
  return roleNames.some((r) => CLIENT_NAME_ROLES.has(normalizeRoleName(r)));
}

export type ClientDisplayFields = {
  client_id: string | null;
  client_code: string | null;
  /** Present only when canSeeClientName(roles); otherwise null. */
  client_name: string | null;
};

type ClientDisplayInput = {
  client_id?: string | null;
  client_name?: string | null;
  client_code?: string | null;
  /** PostgREST embed `clients(client_code)`. */
  clients?: { client_code?: string | null } | { client_code?: string | null }[] | null;
};

function embedClientCode(
  clients: ClientDisplayInput["clients"]
): string | null {
  if (!clients) return null;
  if (Array.isArray(clients)) {
    const first = clients[0];
    return first?.client_code?.trim() || null;
  }
  return clients.client_code?.trim() || null;
}

/**
 * Serialize client identity for a campaign (or similar) row.
 * Always returns `client_code` when known; `client_name` only for privileged roles.
 * Strips nested `clients` embed from the caller's responsibility (caller deletes it).
 */
export function serializeClientDisplay(
  row: ClientDisplayInput,
  roleNames: Array<string | null | undefined>
): ClientDisplayFields {
  const clientId =
    typeof row.client_id === "string" && row.client_id.trim()
      ? row.client_id.trim()
      : null;
  const code =
    (typeof row.client_code === "string" && row.client_code.trim()
      ? row.client_code.trim()
      : null) ?? embedClientCode(row.clients);
  const rawName =
    typeof row.client_name === "string" && row.client_name.trim()
      ? row.client_name.trim()
      : null;

  return {
    client_id: clientId,
    client_code: code,
    client_name: canSeeClientName(roleNames) ? rawName : null,
  };
}

/** Apply serializeClientDisplay onto a campaign-like row; drops nested `clients`. */
export function applyClientDisplayToRow<T extends Record<string, unknown>>(
  row: T,
  roleNames: Array<string | null | undefined>
): T {
  const display = serializeClientDisplay(row as ClientDisplayInput, roleNames);
  const out: Record<string, unknown> = { ...row };
  delete out.clients;
  out.client_id = display.client_id;
  out.client_code = display.client_code;
  out.client_name = display.client_name;
  return out as T;
}
