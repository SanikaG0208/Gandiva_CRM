import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * client_viewer analytics: requireApi (cookie|Bearer) + same access rule as web.
 * Delivered-only channelBreakdown after access check.
 */

const state = vi.hoisted(() => ({
  roles: ["client_viewer"] as string[],
  email: "viewer@client.test",
  clientId: "client-1" as string | null,
  orgId: "org-1",
  campaignGuardRow: { id: "camp-1" } as { id: string } | null,
  adminGuardRow: { id: "camp-1" } as { id: string } | null,
  analyticsLeads: [
    {
      id: "l1",
      status: "new",
      consent_status: "pending",
      channel: "email",
      delivery_status: "delivered",
      created_at: "2026-11-01T00:00:00Z",
      delivered_at: "2026-11-01T00:00:00Z",
    },
    {
      id: "l2",
      status: "new",
      consent_status: "pending",
      channel: "email",
      delivery_status: "delivered",
      created_at: "2026-11-01T00:00:00Z",
      delivered_at: "2026-11-01T00:00:00Z",
    },
    {
      id: "l3",
      status: "new",
      consent_status: "pending",
      channel: "telemarketing",
      delivery_status: "delivered",
      created_at: "2026-11-01T00:00:00Z",
      delivered_at: "2026-11-01T00:00:00Z",
    },
    {
      id: "l4",
      status: "new",
      consent_status: "pending",
      channel: "email",
      delivery_status: "not_delivered",
      created_at: "2026-11-01T00:00:00Z",
      delivered_at: null,
    },
  ],
}));

function userBuilder(table: string) {
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "or", "order", "limit", "range"]) {
    builder[method] = () => builder;
  }
  builder.single = async () => {
    if (table === "campaigns") {
      return {
        data: { start_date: "2026-01-01", end_date: "2026-12-31" },
        error: null,
      };
    }
    return { data: null, error: null };
  };
  builder.maybeSingle = async () => ({
    data: state.campaignGuardRow,
    error: null,
  });
  (builder as { then: typeof Promise.prototype.then }).then = (onfulfilled, onrejected) =>
    Promise.resolve({ data: [], error: null }).then(onfulfilled, onrejected);
  return builder;
}

function adminBuilder() {
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in"]) {
    builder[method] = () => builder;
  }
  builder.maybeSingle = async () => ({
    data: state.adminGuardRow,
    error: null,
  });
  return builder;
}

const fakeUserSupabase = () => ({
  auth: {
    getUser: async () => ({
      data: { user: { id: "user-1", email: state.email } },
    }),
  },
  from: (table: string) => userBuilder(table),
});

const fakeAdminSupabase = () => ({
  from: () => adminBuilder(),
});

vi.mock("@/lib/api/require-api", () => ({
  requireApi: async () => ({
    ok: true,
    ctx: {
      supabase: fakeUserSupabase(),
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
    getCampaignAnalytics: async () => ({
      metrics: {
        id: "m1",
        campaign_id: "camp-1",
        sponsor_name: "Acme",
        total_leads_allocated: 10,
        total_leads_delivered: 3,
        deficit_leads: 7,
        channel_split: { email: 2, telemarketing: 1 },
        total_campaign_spend: 99999,
        cpl: 50,
        revenue: 1000,
        booked: 2,
        qa_pending_count: 4,
        qualified_count: 1,
        lead_increment: 5,
        lead_replace: 1,
      },
      leads: state.analyticsLeads,
      history: [{ id: "h1", change_type: "status", created_at: "2026-11-01T00:00:00Z" }],
      alerts: [{ id: "a1", alert_type: "deficit", severity: "critical", is_resolved: false }],
    }),
  };
});

vi.mock("@/lib/supabase/admin", () => ({
  getAdminClientSafe: () => fakeAdminSupabase(),
}));

import { GET } from "@/app/api/command/campaigns/[id]/analytics/route";

describe("GET /api/command/campaigns/:id/analytics client_viewer", () => {
  beforeEach(() => {
    state.roles = ["client_viewer"];
    state.email = "viewer@client.test";
    state.clientId = "client-1";
    state.campaignGuardRow = { id: "camp-1" };
    state.adminGuardRow = { id: "camp-1" };
  });

  it("Bearer client_viewer → 200 with delivered-only channelBreakdown", async () => {
    const res = await GET(
      new NextRequest("http://localhost/api/command/campaigns/camp-1/analytics"),
      { params: Promise.resolve({ id: "camp-1" }) }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      leads: { total: number; channelBreakdown: Record<string, number> };
    };
    expect(body.leads.total).toBe(3);
    expect(body.leads.channelBreakdown).toEqual({ email: 2, telemarketing: 1 });
  });

  it("client_viewer response keys are exactly metrics/leads/trends (no internal payloads)", async () => {
    const res = await GET(
      new NextRequest("http://localhost/api/command/campaigns/camp-1/analytics"),
      { params: Promise.resolve({ id: "camp-1" }) }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;

    expect(Object.keys(body).sort()).toEqual(["leads", "metrics", "trends"]);

    expect(Object.keys(body.metrics as object).sort()).toEqual([
      "channel_split",
      "deficit_leads",
      "sponsor_name",
      "total_leads_allocated",
      "total_leads_delivered",
    ]);
    expect(body.metrics).toMatchObject({
      total_leads_allocated: 10,
      total_leads_delivered: 3,
      deficit_leads: 7,
      channel_split: { email: 2, telemarketing: 1 },
      sponsor_name: "Acme",
    });
    for (const forbidden of [
      "total_campaign_spend",
      "cpl",
      "revenue",
      "booked",
      "qa_pending_count",
      "qualified_count",
      "id",
      "campaign_id",
    ]) {
      expect(body.metrics).not.toHaveProperty(forbidden);
    }

    expect(Object.keys(body.leads as object).sort()).toEqual([
      "channelBreakdown",
      "dailyLeads",
      "total",
    ]);
    expect(body.leads).not.toHaveProperty("statusBreakdown");
    expect(body.leads).not.toHaveProperty("consentBreakdown");

    expect(Object.keys(body.trends as object).sort()).toEqual([
      "daily",
      "monthly",
      "rangeEnd",
      "rangeStart",
      "weekly",
    ]);

    expect(body).not.toHaveProperty("history");
    expect(body).not.toHaveProperty("alerts");
  });

  it("forbidden when campaign not in client scope (user + admin miss)", async () => {
    state.campaignGuardRow = null;
    state.adminGuardRow = null;
    const res = await GET(
      new NextRequest("http://localhost/api/command/campaigns/other/analytics"),
      { params: Promise.resolve({ id: "other" }) }
    );
    expect(res.status).toBe(403);
  });

  it("allows when user RLS misses but admin confirms client_id", async () => {
    state.campaignGuardRow = null;
    state.adminGuardRow = { id: "camp-1" };
    const res = await GET(
      new NextRequest("http://localhost/api/command/campaigns/camp-1/analytics"),
      { params: Promise.resolve({ id: "camp-1" }) }
    );
    expect(res.status).toBe(200);
  });
});
