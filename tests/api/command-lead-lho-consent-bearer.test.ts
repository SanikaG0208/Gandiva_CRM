import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

/**
 * Bearer (mobile) auth for lead LHO + consent-pdf.
 * Own-client lead → 200; out-of-scope / other client → 404.
 * Scope still uses applyClientViewerLeadScope (campaigns.client_id join).
 */

type Call = { method: string; args: unknown[] };
type QueryResult = { data: unknown; error: { message: string } | null };

const state = vi.hoisted(() => ({
  roles: ["client_viewer"] as string[],
  email: "viewer@client.test",
  orgId: "org-1",
  clientId: "client-1" as string | null,
  authMode: "bearer" as "bearer" | "cookie",
  leadResult: { data: null, error: null } as QueryResult,
  calls: [] as { table: string; call: Call }[],
  requireApiCalls: 0,
}));

const fakeSupabase = () => ({
  from: (table: string) => {
    const builder: Record<string, unknown> = {};
    for (const method of ["select", "eq", "in", "or", "order", "limit", "range"]) {
      builder[method] = (...args: unknown[]) => {
        state.calls.push({ table, call: { method, args } });
        return builder;
      };
    }
    builder.single = async () => state.leadResult;
    builder.maybeSingle = async () => state.leadResult;
    // consent-pdf awaits the filter chain (not .single) for consent_records.
    (builder as { then: typeof Promise.prototype.then }).then = (
      onFulfilled: (v: unknown) => unknown,
      onRejected?: (e: unknown) => unknown
    ) =>
      Promise.resolve(
        table === "leads" ? state.leadResult : { data: [], error: null }
      ).then(onFulfilled, onRejected);
    return builder;
  },
});

vi.mock("@/lib/api/require-api", () => ({
  requireApi: async () => {
    state.requireApiCalls += 1;
    return {
      ok: true,
      ctx: {
        supabase: fakeSupabase(),
        user: { id: "user-1", email: state.email },
        orgId: state.orgId,
        roles: state.roles,
        isActive: true,
        authMode: state.authMode,
        scope: {
          kind: "org",
          organizationId: state.orgId,
          clientId: state.clientId,
          userId: "user-1",
        },
        sessionId: null,
        aal: null,
      },
    };
  },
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
    queryLeadHistory: async () => ({ items: [], nextCursor: null, hasMore: false }),
  };
});

vi.mock("@/lib/supabase/admin", () => ({
  getAdminClientSafe: () => ({}),
  ADMIN_NOT_CONFIGURED_MESSAGE: "Admin not configured",
}));

vi.mock("@/lib/lead-assets", () => ({
  listLhoFilesForLead: async () => [{ name: "lho.pdf", path: "org/lho.pdf" }],
}));

vi.mock("@/lib/command/pdf", () => ({
  generateConsentPDF: async () => Buffer.from("%PDF-1.4 mock"),
}));

import { GET as getLho } from "@/app/api/command/leads/[id]/lho/route";
import { GET as getConsentPdf } from "@/app/api/command/leads/[id]/consent-pdf/route";

const params = (id: string) => ({ params: Promise.resolve({ id }) });

function bearerReq(path: string): NextRequest {
  return new Request(path, {
    headers: { Authorization: "Bearer test-token" },
  }) as unknown as NextRequest;
}

const leadEqCalls = () =>
  state.calls
    .filter((c) => c.table === "leads" && c.call.method === "eq")
    .map((c) => c.call.args as [string, unknown]);

beforeEach(() => {
  state.roles = ["client_viewer"];
  state.email = "viewer@client.test";
  state.orgId = "org-1";
  state.clientId = "client-1";
  state.authMode = "bearer";
  state.leadResult = { data: null, error: null };
  state.calls = [];
  state.requireApiCalls = 0;
});

describe("GET /api/command/leads/:id/lho Bearer client_viewer", () => {
  it("own lead → 200 and scopes via campaigns.client_id", async () => {
    state.leadResult = {
      data: {
        id: "lead-1",
        campaign_id: "camp-1",
        organization_id: "org-1",
      },
      error: null,
    };

    const res = await getLho(
      bearerReq("http://localhost/api/command/leads/lead-1/lho"),
      params("lead-1")
    );
    expect(state.requireApiCalls).toBe(1);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { files: unknown[] };
    expect(body.files).toHaveLength(1);
    expect(leadEqCalls()).toEqual(
      expect.arrayContaining([
        ["id", "lead-1"],
        ["lead_is_mark_as_deleted", false],
        ["campaigns.client_id", "client-1"],
      ])
    );
  });

  it("other client's lead (no scoped row) → 404", async () => {
    state.leadResult = {
      data: null,
      error: { message: "JSON object requested, multiple (or no) rows returned" },
    };

    const res = await getLho(
      bearerReq("http://localhost/api/command/leads/lead-other/lho"),
      params("lead-other")
    );
    expect(res.status).toBe(404);
    expect(leadEqCalls()).toEqual(
      expect.arrayContaining([["campaigns.client_id", "client-1"]])
    );
  });
});

describe("GET /api/command/leads/:id/consent-pdf Bearer client_viewer", () => {
  it("own lead → 200 PDF", async () => {
    state.leadResult = {
      data: {
        id: "lead-1",
        name: "Jane",
        email: null,
        phone: null,
        status: "qualified",
        consent_status: "yes",
        channel: "Email",
        created_at: "2026-11-01T00:00:00Z",
        campaign_id: "camp-1",
        campaigns: {
          id: "camp-1",
          name: "Camp",
          campaign_id: "C-1",
          client_name: "Acme",
          start_date: null,
          end_date: null,
        },
      },
      error: null,
    };

    const res = await getConsentPdf(
      bearerReq("http://localhost/api/command/leads/lead-1/consent-pdf"),
      params("lead-1")
    );
    expect(state.requireApiCalls).toBe(1);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(leadEqCalls()).toEqual(
      expect.arrayContaining([["campaigns.client_id", "client-1"]])
    );
  });

  it("other client's lead → 404", async () => {
    state.leadResult = {
      data: null,
      error: { message: "not found" },
    };

    const res = await getConsentPdf(
      bearerReq("http://localhost/api/command/leads/lead-other/consent-pdf"),
      params("lead-other")
    );
    expect(res.status).toBe(404);
  });
});
