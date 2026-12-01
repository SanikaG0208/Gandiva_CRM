import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  LIST_CLIENT_VIEWER_DELIVERED_LEADS_RPC,
  listClientViewerDeliveredLeadsPage,
  mapLateralDeliveredLeadRow,
} from "@/lib/command/list-client-viewer-delivered-leads";

const SQL_PATH = join(
  process.cwd(),
  "docs/backend/sql/client-viewer-lateral-delivered-list-editor.sql"
);

describe("list_client_viewer_delivered_leads_page SQL security", () => {
  const sql = readFileSync(SQL_PATH, "utf8");

  it("revokes EXECUTE from PUBLIC/anon/authenticated and grants only service_role", () => {
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.list_client_viewer_delivered_leads_page[\s\S]*FROM PUBLIC, anon, authenticated/
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.list_client_viewer_delivered_leads_page[\s\S]*TO service_role/
    );
    expect(sql).not.toMatch(
      /GRANT EXECUTE ON FUNCTION public\.list_client_viewer_delivered_leads_page[\s\S]*TO authenticated/
    );
  });

  it("AFTER check asserts authenticated has NO execute privilege", () => {
    expect(sql).toMatch(/has_function_privilege\(\s*'authenticated'/);
    expect(sql).toMatch(/authenticated_execute = false/);
    expect(sql).toMatch(/anon_execute = false/);
    expect(sql).toMatch(/service_role_execute = true/);
  });

  it("refuses end-user JWT inside the function (service_role only)", () => {
    expect(sql).toMatch(/auth\.uid\(\)/);
    expect(sql).toMatch(/service_role only/);
    expect(sql).toMatch(/p_client_id IS DISTINCT FROM v_user_client_id/);
    expect(sql).toMatch(/ERRCODE = '42501'/);
  });

  it("includes NULL delivered_at with DESC NULLS LAST and null-tail cursor", () => {
    expect(sql).toMatch(/DESC NULLS LAST/);
    expect(sql).toMatch(/OR x\.delivered_at IS NULL/);
    expect(sql).toMatch(/p_cursor_delivered_at IS NULL/);
    expect(sql).toMatch(/AND x\.delivered_at IS NULL/);
    expect(sql).toMatch(/AND x\.id < p_cursor_id/);
    expect(sql).not.toMatch(/Excludes NULL delivered_at/);
  });
});

describe("listClientViewerDeliveredLeadsPage (admin-only caller)", () => {
  it("maps RPC rows to mobile list shape with campaigns embed", () => {
    expect(
      mapLateralDeliveredLeadRow({
        id: "l1",
        lead_id: "L-1",
        campaign_id: "c1",
        name: "Ada",
        first_name: "Ada",
        last_name: "Lovelace",
        job_title: "Eng",
        company_name: "Analytical",
        client_disposition: null,
        delivery_status: "delivered",
        appointment: null,
        created_at: "2026-11-01T00:00:00Z",
        delivered_at: "2026-11-02T00:00:00Z",
        updated_at: "2026-11-02T00:00:00Z",
        campaign_uuid: "c1",
        campaign_name: "TEST-01",
        campaign_code: "T01",
      })
    ).toMatchObject({
      id: "l1",
      delivered_at: "2026-11-02T00:00:00Z",
      campaigns: { id: "c1", name: "TEST-01", campaign_id: "T01" },
    });
  });

  it("calls the RPC only through the provided admin client", async () => {
    const rpc = vi.fn(async () => ({ data: [], error: null }));
    const admin = { rpc } as never;
    await listClientViewerDeliveredLeadsPage(admin, {
      organizationId: "org-1",
      clientId: "client-1",
      limit: 21,
      cursorDeliveredAt: null,
      cursorId: null,
    });
    expect(rpc).toHaveBeenCalledWith(LIST_CLIENT_VIEWER_DELIVERED_LEADS_RPC, {
      p_organization_id: "org-1",
      p_client_id: "client-1",
      p_limit: 21,
      p_cursor_delivered_at: null,
      p_cursor_id: null,
    });
  });

  it("treats permission-denied from a user-scoped rpc as an error (JWT refused)", async () => {
    // Simulates PostgREST when authenticated has no EXECUTE (42501) or the
    // function raises not authorized for an end-user JWT.
    const rpc = vi.fn(async () => ({
      data: null,
      error: {
        message: "permission denied for function list_client_viewer_delivered_leads_page",
        code: "42501",
      },
    }));
    const userScoped = { rpc } as never;
    const result = await listClientViewerDeliveredLeadsPage(userScoped, {
      organizationId: "org-1",
      clientId: "other-client",
      limit: 21,
      cursorDeliveredAt: null,
      cursorId: null,
    });
    expect(result.rows).toEqual([]);
    expect(result.error).toMatch(/permission denied|not authorized/i);
  });
});
