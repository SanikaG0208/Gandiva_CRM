import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  applyClientViewerLeadScope,
  buildClientViewerCampaignScope,
  clientViewerUsesClientIdJoin,
  getClientViewerEmailCampaignOverride,
} from "@/lib/command/client-viewer-scope";

/**
 * Email-override client_viewers must keep a small `.in(campaign_id, …)` allowlist.
 * Bound clients use `campaigns.client_id` join. Regression coverage for #88.
 */

const OVERRIDE_EMAIL = "kstagnito2@rh-hub.com";
const OVERRIDE_IDS = getClientViewerEmailCampaignOverride(OVERRIDE_EMAIL)!;

type Call = { method: string; args: unknown[] };
type QueryResult = { data: unknown; error: { message: string } | null };

const state = vi.hoisted(() => ({
  roles: ["client_viewer"] as string[],
  email: "viewer@client.test",
  profile: {
    organization_id: "org-1",
    client_id: "client-1",
  } as { organization_id: string | null; client_id: string | null },
  result: { data: [], error: null } as QueryResult,
  /** Separate from list `result` so guard maybeSingle does not poison leads rows. */
  guardRow: { id: "camp-1" } as { id: string } | null,
  calls: [] as { table: string; call: Call }[],
  fourCastScope: {
    mode: "client" as "client" | "campaign_ids",
    clientId: "client-1",
    campaignIds: [] as string[],
  },
  statusCardsClientName: "4castplus" as string | null,
}));

function recordingBuilder(table: string) {
  const builder: Record<string, unknown> = {};
  for (const method of [
    "select",
    "eq",
    "in",
    "or",
    "order",
    "limit",
    "range",
    "update",
  ]) {
    builder[method] = (...args: unknown[]) => {
      state.calls.push({ table, call: { method, args } });
      return builder;
    };
  }
  builder.single = async () => state.result;
  builder.maybeSingle = async () => ({
    data: state.guardRow,
    error: null,
  });
  // Thenable so `await query.order(...)` resolves like PostgREST.
  const settled = () => Promise.resolve(state.result);
  (builder as { then: typeof Promise.prototype.then }).then = (
    onfulfilled,
    onrejected
  ) => settled().then(onfulfilled, onrejected);
  return builder;
}

const fakeSupabase = () => ({
  auth: {
    getUser: async () => ({
      data: { user: { id: "user-1", email: state.email } },
    }),
  },
  from: (table: string) => recordingBuilder(table),
  // Lateral RPC is admin-only; default mock errors so tests exercise PostgREST fallback.
  rpc: async (fn: string, args: Record<string, unknown>) => {
    state.calls.push({ table: "__rpc__", call: { method: fn, args: [args] } });
    return { data: null, error: { message: "rpc unavailable in unit mock" } };
  },
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => fakeSupabase(),
}));

vi.mock("@/lib/api/require-api", () => ({
  requireApi: async () => ({
    ok: true,
    ctx: {
      supabase: fakeSupabase(),
      user: { id: "user-1", email: state.email },
      orgId: state.profile.organization_id ?? "org-1",
      roles: state.roles,
      isActive: true,
      authMode: "cookie",
      scope: {
        kind: "org",
        organizationId: state.profile.organization_id ?? "org-1",
        clientId: state.profile.client_id,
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
    getProfile: async () => state.profile,
    queryAlerts: async (
      _sb: unknown,
      opts: {
        allowedClientId?: string | null;
        allowedCampaignIds?: string[] | null;
      }
    ) => {
      state.calls.push({
        table: "__queryAlerts__",
        call: {
          method: "opts",
          args: [opts.allowedClientId ?? null, opts.allowedCampaignIds ?? null],
        },
      });
      return { items: [], nextCursor: null, hasMore: false };
    },
  };
});

vi.mock("@/lib/supabase/admin", () => ({
  getAdminClientSafe: () => fakeSupabase(),
  ADMIN_NOT_CONFIGURED_MESSAGE: "admin missing",
}));

vi.mock("@/lib/command/client-lead-status-cards", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/command/client-lead-status-cards")
  >("@/lib/command/client-lead-status-cards");
  return {
    ...actual,
    getLeadStatusCardsClientName: async () => state.statusCardsClientName,
    summarizeFourCastPlusLeads: async (
      _sb: unknown,
      _org: string,
      campaignIds: string[],
      opts?: { clientId?: string | null }
    ) => {
      state.calls.push({
        table: "__summarizeFourCastPlusLeads__",
        call: { method: "args", args: [campaignIds, opts?.clientId ?? null] },
      });
      return { total: 0, counts: {}, unclassified: 0 };
    },
  };
});

vi.mock("@/lib/command/fourcastplus-client-auth", () => ({
  requireFourCastPlusClientViewer: async () => {
    if (state.fourCastScope.mode === "campaign_ids") {
      return {
        ok: true,
        userId: "user-1",
        orgId: "org-1",
        clientId: state.profile.client_id,
        campaignIds: state.fourCastScope.campaignIds,
        scope: {
          mode: "campaign_ids" as const,
          campaignIds: state.fourCastScope.campaignIds,
        },
      };
    }
    return {
      ok: true,
      userId: "user-1",
      orgId: "org-1",
      clientId: state.profile.client_id,
      campaignIds: [],
      scope: {
        mode: "client" as const,
        clientId: state.fourCastScope.clientId,
      },
    };
  },
}));

import { GET as getLeads } from "@/app/api/command/leads/route";
import { GET as getOverview } from "@/app/api/command/overview/route";
import { GET as getAlerts } from "@/app/api/command/alerts/route";
import { GET as getSearch } from "@/app/api/dashboard/search/route";
import { GET as getCampaigns } from "@/app/api/command/campaigns/route";
import { POST as postImport } from "@/app/api/command/lead-dispositions/import/route";

function asNextRequest(url: string): NextRequest {
  return new NextRequest(url);
}

function leadInCalls() {
  return state.calls
    .filter((c) => c.table === "leads" && c.call.method === "in")
    .map((c) => c.call.args as [string, unknown]);
}

function leadEqCalls() {
  return state.calls
    .filter((c) => c.table === "leads" && c.call.method === "eq")
    .map((c) => c.call.args as [string, unknown]);
}

function leadSelectCalls() {
  return state.calls
    .filter((c) => c.table === "leads" && c.call.method === "select")
    .map((c) => String(c.call.args[0]));
}

beforeEach(() => {
  state.roles = ["client_viewer"];
  state.email = "viewer@client.test";
  state.profile = { organization_id: "org-1", client_id: "client-1" };
  state.result = { data: [], error: null };
  state.guardRow = { id: "camp-1" };
  state.calls = [];
  state.fourCastScope = { mode: "client", clientId: "client-1", campaignIds: [] };
  state.statusCardsClientName = "4castplus";
});

describe("client viewer scope helpers", () => {
  it("email override → campaign_ids mode (no client_id join)", () => {
    const scope = buildClientViewerCampaignScope(OVERRIDE_EMAIL, "client-1");
    expect(scope).toEqual({ mode: "campaign_ids", campaignIds: OVERRIDE_IDS });
    expect(clientViewerUsesClientIdJoin(scope)).toBe(false);

    const calls: Call[] = [];
    const q = {
      eq: (column: string, value: string) => {
        calls.push({ method: "eq", args: [column, value] });
        return q;
      },
      in: (column: string, values: string[]) => {
        calls.push({ method: "in", args: [column, values] });
        return q;
      },
    };
    applyClientViewerLeadScope(q, scope, { joinOnCampaigns: true });
    expect(calls).toEqual([{ method: "in", args: ["campaign_id", OVERRIDE_IDS] }]);
  });

  it("bound client → client_id join when joinOnCampaigns", () => {
    const scope = buildClientViewerCampaignScope("normal@client.test", "client-9");
    expect(clientViewerUsesClientIdJoin(scope)).toBe(true);
    const calls: Call[] = [];
    const q = {
      eq: (column: string, value: string) => {
        calls.push({ method: "eq", args: [column, value] });
        return q;
      },
      in: (column: string, values: string[]) => {
        calls.push({ method: "in", args: [column, values] });
        return q;
      },
    };
    applyClientViewerLeadScope(q, scope, { joinOnCampaigns: true });
    expect(calls).toEqual([{ method: "eq", args: ["campaigns.client_id", "client-9"] }]);
  });
});

describe("GET /api/command/leads scope", () => {
  it("override user uses .in(campaign_id) and not campaigns.client_id", async () => {
    state.email = OVERRIDE_EMAIL;
    state.result = { data: [], error: null };
    await getLeads(asNextRequest("http://localhost/api/command/leads?view=mobile&limit=20"));
    expect(leadInCalls()).toContainEqual(["campaign_id", OVERRIDE_IDS]);
    expect(leadEqCalls()).not.toContainEqual(["campaigns.client_id", "client-1"]);
    expect(leadSelectCalls().some((s) => s.includes("campaigns!inner"))).toBe(false);
  });

  it("bound client uses campaigns.client_id join", async () => {
    state.email = "normal@client.test";
    await getLeads(asNextRequest("http://localhost/api/command/leads?view=mobile&limit=20"));
    expect(leadEqCalls()).toContainEqual(["campaigns.client_id", "client-1"]);
    expect(leadSelectCalls().some((s) => s.includes("campaigns!inner"))).toBe(true);
    const campaignIdIns = leadInCalls().filter(([col]) => col === "campaign_id");
    expect(campaignIdIns).toEqual([]);
  });

  it("bound client mobile list tries LATERAL RPC via admin with requireApi client_id", async () => {
    state.email = "normal@client.test";
    state.statusCardsClientName = null;
    await getLeads(asNextRequest("http://localhost/api/command/leads?view=mobile&limit=20"));
    const rpcCall = state.calls.find(
      (c) => c.table === "__rpc__" && c.call.method === "list_client_viewer_delivered_leads_page"
    );
    expect(rpcCall?.call.args[0]).toEqual({
      p_organization_id: "org-1",
      p_client_id: "client-1",
      p_limit: 21,
      p_cursor_delivered_at: null,
      p_cursor_id: null,
    });
  });

  it("bound client + campaign_id: eq campaign only (no client_id join / !inner)", async () => {
    state.email = "normal@client.test";
    state.statusCardsClientName = null; // delivered-only
    state.guardRow = { id: "camp-1" };
    state.result = { data: [], error: null };
    await getLeads(
      asNextRequest(
        "http://localhost/api/command/leads?view=mobile&limit=20&campaign_id=camp-1"
      )
    );
    expect(leadEqCalls()).toContainEqual(["campaign_id", "camp-1"]);
    expect(leadEqCalls()).not.toContainEqual(["campaigns.client_id", "client-1"]);
    expect(leadSelectCalls().some((s) => s.includes("campaigns!inner"))).toBe(false);
    expect(leadEqCalls()).toContainEqual(["delivery_status", "delivered"]);
  });

  it("all-leads-view + campaign_id: no delivery_status=delivered filter", async () => {
    state.email = "normal@client.test";
    state.statusCardsClientName = "4castplus";
    state.guardRow = { id: "camp-1" };
    state.result = { data: [], error: null };
    await getLeads(
      asNextRequest(
        "http://localhost/api/command/leads?view=mobile&limit=20&campaign_id=camp-1"
      )
    );
    expect(leadEqCalls()).toContainEqual(["campaign_id", "camp-1"]);
    expect(leadEqCalls()).not.toContainEqual(["delivery_status", "delivered"]);
    expect(leadEqCalls()).not.toContainEqual(["campaigns.client_id", "client-1"]);
  });

  it("email-override + campaign_id on allowlist: no client_id join", async () => {
    state.email = OVERRIDE_EMAIL;
    state.statusCardsClientName = null;
    const allowed = OVERRIDE_IDS[0];
    state.result = { data: [], error: null };
    await getLeads(
      asNextRequest(
        `http://localhost/api/command/leads?view=mobile&limit=20&campaign_id=${allowed}`
      )
    );
    expect(leadEqCalls()).toContainEqual(["campaign_id", allowed]);
    expect(leadEqCalls()).not.toContainEqual(["campaigns.client_id", "client-1"]);
    expect(leadSelectCalls().some((s) => s.includes("campaigns!inner"))).toBe(false);
  });
});

describe("GET /api/command/overview scope", () => {
  it("override user scopes leads via .in(campaign_id), not client_id join", async () => {
    state.email = OVERRIDE_EMAIL;
    // campaigns list returns the override allowlist rows
    state.result = {
      data: OVERRIDE_IDS.map((id) => ({ id, name: id, campaign_id: id, client_id: "client-1" })),
      error: null,
    };
    await getOverview(asNextRequest("http://localhost/api/command/overview"));
    expect(leadInCalls()).toContainEqual(["campaign_id", OVERRIDE_IDS]);
    expect(leadEqCalls()).not.toContainEqual(["campaigns.client_id", "client-1"]);
  });

  it("bound client uses campaigns.client_id join on leads", async () => {
    state.email = "normal@client.test";
    state.result = {
      data: [{ id: "c1", name: "Camp", campaign_id: "C1", client_id: "client-1" }],
      error: null,
    };
    await getOverview(asNextRequest("http://localhost/api/command/overview"));
    expect(leadEqCalls()).toContainEqual(["campaigns.client_id", "client-1"]);
  });
});

describe("GET /api/command/alerts scope", () => {
  it("override user passes allowedCampaignIds (not allowedClientId)", async () => {
    state.email = OVERRIDE_EMAIL;
    await getAlerts(asNextRequest("http://localhost/api/command/alerts"));
    const opts = state.calls.find((c) => c.table === "__queryAlerts__");
    expect(opts?.call.args).toEqual([null, OVERRIDE_IDS]);
  });

  it("bound client passes allowedClientId", async () => {
    state.email = "normal@client.test";
    await getAlerts(asNextRequest("http://localhost/api/command/alerts"));
    const opts = state.calls.find((c) => c.table === "__queryAlerts__");
    expect(opts?.call.args).toEqual(["client-1", null]);
  });
});

describe("GET /api/dashboard/search scope", () => {
  it("override user uses .in(campaign_id) on leads", async () => {
    state.email = OVERRIDE_EMAIL;
    await getSearch(
      new Request("http://localhost/api/dashboard/search?q=acme&category=leads")
    );
    expect(leadInCalls()).toContainEqual(["campaign_id", OVERRIDE_IDS]);
    expect(leadEqCalls()).not.toContainEqual(["campaigns.client_id", "client-1"]);
  });

  it("bound client uses campaigns.client_id on leads", async () => {
    state.email = "normal@client.test";
    await getSearch(
      new Request("http://localhost/api/dashboard/search?q=acme&category=leads")
    );
    expect(leadEqCalls()).toContainEqual(["campaigns.client_id", "client-1"]);
  });
});

describe("4castplus disposition counts scope", () => {
  it("override user passes campaignIds allowlist (no clientId)", async () => {
    state.email = OVERRIDE_EMAIL;
    state.statusCardsClientName = "4castplus";
    await getCampaigns(
      asNextRequest("http://localhost/api/command/campaigns?enrich=1&limit=10")
    );
    const summary = state.calls.find((c) => c.table === "__summarizeFourCastPlusLeads__");
    expect(summary?.call.args).toEqual([OVERRIDE_IDS, null]);
  });

  it("bound client passes clientId join option", async () => {
    state.email = "normal@client.test";
    state.statusCardsClientName = "4castplus";
    await getCampaigns(
      asNextRequest("http://localhost/api/command/campaigns?enrich=1&limit=10")
    );
    const summary = state.calls.find((c) => c.table === "__summarizeFourCastPlusLeads__");
    expect(summary?.call.args).toEqual([[], "client-1"]);
  });
});

describe("POST /api/command/lead-dispositions/import (write) scope", () => {
  it("override user looks up leads with .in(campaign_id)", async () => {
    state.fourCastScope = {
      mode: "campaign_ids",
      clientId: "client-1",
      campaignIds: OVERRIDE_IDS,
    };
    state.result = { data: [], error: null };
    await postImport(
      new Request("http://localhost/api/command/lead-dispositions/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          rows: [{ lead_id: "L-1", lead_disposition: "Meeting Held" }],
        }),
      })
    );
    expect(leadInCalls()).toContainEqual(["campaign_id", OVERRIDE_IDS]);
    expect(leadEqCalls()).not.toContainEqual(["campaigns.client_id", "client-1"]);
    expect(leadSelectCalls().some((s) => s.includes("campaigns!inner"))).toBe(false);
  });

  it("bound client looks up leads with campaigns.client_id join", async () => {
    state.fourCastScope = { mode: "client", clientId: "client-1", campaignIds: [] };
    await postImport(
      new Request("http://localhost/api/command/lead-dispositions/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          rows: [{ lead_id: "L-1", lead_disposition: "Meeting Held" }],
        }),
      })
    );
    expect(leadEqCalls()).toContainEqual(["campaigns.client_id", "client-1"]);
    expect(leadSelectCalls().some((s) => s.includes("campaigns!inner"))).toBe(true);
    expect(leadInCalls().filter(([col]) => col === "campaign_id")).toEqual([]);
  });
});

describe("cookie vs Bearer session verification", () => {
  it("createClientFromRequest cookie path calls getUser before getClaims", async () => {
    const order: string[] = [];
    vi.resetModules();
    vi.doMock("@/lib/supabase/server", () => ({
      createClient: async () => ({
        auth: {
          getUser: async () => {
            order.push("getUser");
            return { data: { user: { id: "u1", email: "a@b.c" } } };
          },
          getClaims: async () => {
            order.push("getClaims");
            return { data: { claims: { sub: "u1", email: "a@b.c" } }, error: null };
          },
        },
      }),
    }));
    const { createClientFromRequest } = await import("@/lib/supabase/request-client");
    const result = await createClientFromRequest(new Request("http://localhost/api/x"));
    expect(result.authMode).toBe("cookie");
    expect(order[0]).toBe("getUser");
    expect(order).toContain("getClaims");
  });
});
