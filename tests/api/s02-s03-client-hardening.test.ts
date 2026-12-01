import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

/**
 * Offline unit tests for S-02 (client lead detail) and S-03 (client campaign money).
 * The Supabase client is replaced by a recording fake, so these assert the query the
 * route builds and the JSON it returns, not live data.
 */

type Call = { method: string; args: unknown[] };
type QueryResult = { data: unknown; error: { message: string } | null };

const state = vi.hoisted(() => ({
  roles: [] as string[],
  profile: { organization_id: "org-1", client_id: "client-1" } as {
    organization_id: string | null;
    client_id: string | null;
  } | null,
  result: { data: null, error: null } as QueryResult,
  calls: [] as { table: string; call: Call }[],
  /** null ⇒ not allLeadsView (delivered-only); string ⇒ gated client. */
  statusCardsClientName: null as string | null,
}));

const fakeSupabase = () => ({
  auth: {
    getUser: async () => ({ data: { user: { id: "user-1", email: "viewer@client.test" } } }),
    getClaims: async () => ({
      data: {
        claims: {
          sub: "user-1",
          email: "viewer@client.test",
          app_roles: state.roles,
        },
      },
      error: null,
    }),
  },
  from: (table: string) => {
    const builder: Record<string, unknown> = {};
    for (const method of ["select", "eq", "in", "or", "order", "limit", "range"]) {
      builder[method] = (...args: unknown[]) => {
        state.calls.push({ table, call: { method, args } });
        return builder;
      };
    }
    builder.single = async () => state.result;
    builder.maybeSingle = async () => state.result;
    return builder;
  },
  storage: { from: () => ({ createSignedUrl: async () => ({ data: null }) }) },
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => fakeSupabase(),
}));

/** Routes use requireApi → createClientFromRequest; stub so offline tests need no real Request headers. */
vi.mock("@/lib/api/require-api", () => ({
  requireApi: async () => {
    const supabase = fakeSupabase();
    return {
      ok: true,
      ctx: {
        supabase,
        user: { id: "user-1", email: "viewer@client.test" },
        orgId: state.profile?.organization_id ?? "org-1",
        roles: state.roles,
        isActive: true,
        authMode: "cookie",
        scope: {
          kind: "org",
          organizationId: state.profile?.organization_id ?? "org-1",
          clientId: state.profile?.client_id ?? null,
          userId: "user-1",
        },
        sessionId: null,
        aal: null,
      },
    };
  },
}));

vi.mock("@/lib/command/db", () => ({
  getRoleNames: async () => state.roles,
  getProfile: async () => state.profile,
  upsertCampaignMetrics: async () => undefined,
  appendCampaignMetricsHistory: async () => undefined,
}));

vi.mock("@/lib/supabase/admin", () => ({ getAdminClientSafe: () => null }));

vi.mock("@/lib/campaign-allocation", async () => {
  const actual = await vi.importActual<typeof import("@/lib/campaign-allocation")>(
    "@/lib/campaign-allocation"
  );
  return { ...actual, countCampaignLeads: async () => 0 };
});

vi.mock("@/lib/command/client-lead-status-cards", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/command/client-lead-status-cards")
  >("@/lib/command/client-lead-status-cards");
  return {
    ...actual,
    getLeadStatusCardsClientName: async () => state.statusCardsClientName,
  };
});

import { GET as getLeadDetail } from "@/app/api/command/leads/[id]/route";
import { GET as getCampaignDetail } from "@/app/api/command/campaigns/[id]/route";
import { CLIENT_MONEY_KEYS } from "@/lib/command/client-safe-campaign";
import { toClientSafeLead } from "@/lib/command/client-lead-status-cards";

const req = new Request("http://localhost/api/command/test") as unknown as NextRequest;
const params = (id: string) => ({ params: Promise.resolve({ id }) });

const leadEqCalls = () =>
  state.calls
    .filter((c) => c.table === "leads" && c.call.method === "eq")
    .map((c) => c.call.args as [string, unknown]);

beforeEach(() => {
  state.roles = [];
  state.profile = { organization_id: "org-1", client_id: "client-1" };
  state.result = { data: null, error: null };
  state.calls = [];
  state.statusCardsClientName = null;
});

describe("S-02: GET /api/command/leads/:id for client_viewer", () => {
  const internalLead = {
    id: "lead-1",
    lead_id: "L-1",
    campaign_id: "camp-1",
    name: "Jane Doe",
    email: "jane@example.com",
    phone: "123",
    company_name: "Acme",
    status: "qualified",
    delivery_status: "delivered",
    // internal-only columns that must never reach a client
    qa_comments: "agent pitched badly",
    qa_name: "QA Person",
    creator_display_name: "Agent Smith",
    notes: "internal note",
    rectification_notes: "fix me",
    campaigns: {
      id: "camp-1",
      name: "Camp",
      campaign_id: "C-1",
      client_id: "client-1",
      client_name: "Client",
      campaign_questions: [],
    },
  };

  it("delivered-only when allLeadsView is off (non-gated client)", async () => {
    state.roles = ["client_viewer"];
    state.statusCardsClientName = null;
    state.result = { data: internalLead, error: null };
    await getLeadDetail(req, params("lead-1"));
    const eqs = leadEqCalls();
    expect(eqs).toContainEqual(["delivery_status", "delivered"]);
    expect(eqs).toContainEqual(["lead_is_mark_as_deleted", false]);
    expect(eqs).toContainEqual(["organization_id", "org-1"]);
    expect(eqs).toContainEqual(["campaigns.client_id", "client-1"]);
  });

  it("allows non-delivered in-scope leads when allLeadsView is on (same gate as list)", async () => {
    state.roles = ["client_viewer"];
    state.statusCardsClientName = "4castplus";
    const pendingLead = { ...internalLead, delivery_status: "pending" };
    state.result = { data: pendingLead, error: null };
    const res = await getLeadDetail(req, params("lead-1"));
    expect(res.status).toBe(200);
    expect(leadEqCalls()).not.toContainEqual(["delivery_status", "delivered"]);
    const body = (await res.json()) as { lead: Record<string, unknown> };
    expect(body.lead).toEqual(toClientSafeLead(pendingLead));
    expect(body.lead).not.toHaveProperty("qa_comments");
  });

  it("joins campaigns with !inner so an out-of-scope lead is dropped, not just its embed", async () => {
    state.roles = ["client_viewer"];
    state.result = { data: internalLead, error: null };
    await getLeadDetail(req, params("lead-1"));
    const select = state.calls.find((c) => c.table === "leads" && c.call.method === "select");
    expect(String(select?.call.args[0])).toContain("campaigns!inner(");
  });

  it("returns only allowlisted lead fields", async () => {
    state.roles = ["client_viewer"];
    state.result = { data: internalLead, error: null };
    const res = await getLeadDetail(req, params("lead-1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { lead: Record<string, unknown> };
    expect(body.lead).toEqual(toClientSafeLead(internalLead));
    for (const key of ["qa_comments", "qa_name", "creator_display_name", "notes", "rectification_notes", "delivery_status"]) {
      expect(body.lead).not.toHaveProperty(key);
    }
    expect(body.lead.campaigns).toEqual({ id: "camp-1", name: "Camp", campaign_id: "C-1" });
  });

  it("returns a generic 404 and no DB error text when the lead is not found / out of scope", async () => {
    state.roles = ["client_viewer"];
    state.result = {
      data: null,
      error: { message: 'JSON object requested, multiple (or no) rows returned; relation "leads" secret detail' },
    };
    const res = await getLeadDetail(req, params("lead-1"));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
  });

  it("returns a generic 404 when the client_viewer has no organization", async () => {
    state.roles = ["client_viewer"];
    state.profile = { organization_id: null, client_id: "client-1" };
    const res = await getLeadDetail(req, params("lead-1"));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
  });

  it("keeps the full row and no delivered filter for internal command roles", async () => {
    state.roles = ["internal_operator"];
    state.result = { data: internalLead, error: null };
    const res = await getLeadDetail(req, params("lead-1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { lead: Record<string, unknown> };
    expect(body.lead).toEqual(internalLead);
    expect(leadEqCalls()).not.toContainEqual(["delivery_status", "delivered"]);
  });

  it("rejects users with neither a command role nor client_viewer", async () => {
    state.roles = ["agent"];
    const res = await getLeadDetail(req, params("lead-1"));
    expect(res.status).toBe(403);
  });
});

describe("S-03: GET /api/command/campaigns/:id money fields", () => {
  const campaignRow = {
    id: "camp-1",
    name: "Camp",
    client_id: "client-1",
    client_name: "Client",
    cpl: 25,
    revenue: 10000,
    booked: 5,
    total_allocation: 100,
    campaign_metrics: [{ sponsor_name: "Acme", total_campaign_spend: 777, total_leads_delivered: 9 }],
  };

  it("strips cpl / revenue / booked / total_campaign_spend for client_viewer", async () => {
    state.roles = ["client_viewer"];
    state.result = { data: structuredClone(campaignRow), error: null };
    const res = await getCampaignDetail(req, params("camp-1"));
    expect(res.status).toBe(200);
    const text = JSON.stringify(await res.json());
    for (const key of CLIENT_MONEY_KEYS) expect(text).not.toContain(`"${key}"`);
    expect(text).toContain('"total_allocation":100');
  });

  it("keeps money fields for internal command roles", async () => {
    state.roles = ["internal_operator"];
    state.result = { data: structuredClone(campaignRow), error: null };
    const res = await getCampaignDetail(req, params("camp-1"));
    const body = (await res.json()) as { campaign: Record<string, unknown> };
    expect(body.campaign.cpl).toBe(25);
    expect(body.campaign.revenue).toBe(10000);
  });

  it("returns generic 404 text for client_viewer on lookup failure", async () => {
    state.roles = ["client_viewer"];
    state.result = { data: null, error: { message: "internal db detail" } };
    const res = await getCampaignDetail(req, params("camp-1"));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
  });
});
