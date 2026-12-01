import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Mobile bound client_viewer list uses admin LATERAL RPC when available;
 * never calls the RPC on the user-scoped client.
 */

const state = vi.hoisted(() => ({
  roles: ["client_viewer"] as string[],
  email: "viewer@client.test",
  clientId: "client-1",
  orgId: "org-1",
  adminRpcCalls: [] as Record<string, unknown>[],
  userRpcCalls: [] as unknown[],
  lateralRows: [
    {
      id: "l1",
      lead_id: "L-1",
      campaign_id: "camp-1",
      name: "Ada",
      first_name: "Ada",
      last_name: "L",
      job_title: null,
      company_name: "Acme",
      client_disposition: null,
      delivery_status: "delivered",
      appointment: null,
      created_at: "2026-11-01T00:00:00Z",
      delivered_at: "2026-11-02T12:00:00Z",
      updated_at: "2026-11-02T12:00:00Z",
      campaign_uuid: "camp-1",
      campaign_name: "TEST-01",
      campaign_code: "T01",
    },
  ],
}));

function userBuilder() {
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "or", "order", "limit", "range"]) {
    builder[method] = () => builder;
  }
  builder.maybeSingle = async () => ({ data: null, error: null });
  builder.single = async () => ({ data: null, error: null });
  (builder as { then: typeof Promise.prototype.then }).then = (onfulfilled, onrejected) =>
    Promise.resolve({ data: [], error: null }).then(onfulfilled, onrejected);
  return builder;
}

const userSupabase = () => ({
  auth: {
    getUser: async () => ({
      data: { user: { id: "user-1", email: state.email } },
    }),
  },
  from: () => userBuilder(),
  rpc: async (...args: unknown[]) => {
    state.userRpcCalls.push(args);
    return { data: null, error: { message: "user must not call lateral rpc", code: "42501" } };
  },
});

const adminSupabase = () => ({
  rpc: async (fn: string, args: Record<string, unknown>) => {
    state.adminRpcCalls.push({ fn, ...args });
    if (fn === "list_client_viewer_delivered_leads_page") {
      return { data: state.lateralRows, error: null };
    }
    return { data: null, error: { message: "unknown rpc" } };
  },
});

vi.mock("@/lib/api/require-api", () => ({
  requireApi: async () => ({
    ok: true,
    ctx: {
      supabase: userSupabase(),
      user: { id: "user-1", email: state.email },
      orgId: state.orgId,
      roles: state.roles,
      isActive: true,
      authMode: "bearer",
      scope: {
        kind: "org",
        organizationId: state.orgId,
        clientId: state.clientId,
        userId: "user-1",
      },
      sessionId: null,
      aal: null,
    },
  }),
}));

vi.mock("@/lib/command/db", async () => {
  const actual = await vi.importActual<typeof import("@/lib/command/db")>(
    "@/lib/command/db"
  );
  return {
    ...actual,
    getRoleNames: async () => state.roles,
    getProfile: async () => ({
      organization_id: state.orgId,
      client_id: state.clientId,
    }),
  };
});

vi.mock("@/lib/supabase/admin", () => ({
  getAdminClientSafe: () => adminSupabase(),
}));

vi.mock("@/lib/command/client-lead-status-cards", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/command/client-lead-status-cards")
  >("@/lib/command/client-lead-status-cards");
  return {
    ...actual,
    getLeadStatusCardsClientName: async () => null,
  };
});

import { GET } from "@/app/api/command/leads/route";

describe("GET /api/command/leads lateral RPC wiring", () => {
  beforeEach(() => {
    state.roles = ["client_viewer"];
    state.email = "viewer@client.test";
    state.clientId = "client-1";
    state.adminRpcCalls = [];
    state.userRpcCalls = [];
  });

  it("uses admin RPC with requireApi org/client_id and never user.rpc", async () => {
    const res = await GET(
      new NextRequest("http://localhost/api/command/leads?view=mobile&limit=20")
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { leads: unknown[]; hasMore: boolean };
    expect(body.leads).toHaveLength(1);
    expect(state.userRpcCalls).toEqual([]);
    expect(state.adminRpcCalls).toEqual([
      {
        fn: "list_client_viewer_delivered_leads_page",
        p_organization_id: "org-1",
        p_client_id: "client-1",
        p_limit: 21,
        p_cursor_delivered_at: null,
        p_cursor_id: null,
      },
    ]);
  });
});
