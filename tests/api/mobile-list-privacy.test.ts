import { describe, expect, it } from "vitest";
import {
  MOBILE_CLIENT_LEAD_LIST_COLUMNS,
  MOBILE_LEAD_LIST_COLUMNS,
  toMobileClientLeadListRow,
  toMobileCampaignListRow,
  toMobileLeadListRow,
} from "@/lib/command/mobile-list-fields";
import {
  canSeeClientName,
  serializeClientDisplay,
} from "@/lib/command/client-display";

const FORBIDDEN_CLIENT_MOBILE_LEAD_KEYS = [
  "email",
  "phone",
  "direct_number",
  "status",
  "lead_disposition",
  "qa_status",
  "qa_comments",
  "qa_name",
  "assigned_agent_id",
  "assigned_user",
  "creator_display_name",
] as const;

describe("mobile leads privacy (view=mobile)", () => {
  it("never puts email/phone on the mobile list column set", () => {
    expect(MOBILE_LEAD_LIST_COLUMNS).not.toContain("email");
    expect(MOBILE_LEAD_LIST_COLUMNS).not.toContain("phone");
  });

  it("client_viewer mobile projection strips PII, QA status, disposition, agent fields", () => {
    const fat: Record<string, unknown> = {
      id: "l1",
      lead_id: "LD-1",
      campaign_id: "c1",
      name: "Ada Lovelace",
      first_name: "Ada",
      last_name: "Lovelace",
      email: "ada@example.com",
      phone: "+1-555-0100",
      direct_number: "+1-555-0101",
      job_title: "Engineer",
      company_name: "Analytical Engines",
      status: "qualified",
      lead_disposition: "Meeting Held",
      client_disposition: "Future Confirmed",
      delivery_status: "delivered",
      appointment: "2026-01-01T00:00:00Z",
      created_at: "2026-01-01T00:00:00Z",
      delivered_at: "2026-01-02T00:00:00Z",
      updated_at: "2026-01-03T00:00:00Z",
      qa_status: "qualified",
      qa_comments: "secret",
      qa_name: "QA Agent",
      assigned_agent_id: "agent-1",
      assigned_user: { full_name: "Agent Smith", email: "a@x.com" },
      creator_display_name: "Agent Smith",
      campaigns: {
        id: "c1",
        name: "Camp",
        campaign_id: "CMP-1",
        client_id: "cl-1",
        client_name: "Secret Corp",
      },
    };

    const projected = toMobileClientLeadListRow(fat);

    for (const key of FORBIDDEN_CLIENT_MOBILE_LEAD_KEYS) {
      expect(projected).not.toHaveProperty(key);
    }
    expect(projected.name).toBe("Ada Lovelace");
    expect(projected.client_disposition).toBe("Future Confirmed");
    expect(projected.campaigns).toEqual({
      id: "c1",
      name: "Camp",
      campaign_id: "CMP-1",
    });
    // Strict intersection drops delivery_status / appointment / etc.
    expect(MOBILE_CLIENT_LEAD_LIST_COLUMNS).not.toContain("status");
    expect(MOBILE_CLIENT_LEAD_LIST_COLUMNS).not.toContain("lead_disposition");
    expect(MOBILE_CLIENT_LEAD_LIST_COLUMNS).not.toContain("email");
  });

  it("internal mobile list still omits email/phone even if present on the row", () => {
    const projected = toMobileLeadListRow({
      id: "l1",
      lead_id: "LD-1",
      campaign_id: "c1",
      name: "Ada",
      email: "ada@example.com",
      phone: "555",
      status: "qualified",
      lead_disposition: "Meeting Held",
      created_at: "2026-01-01T00:00:00Z",
    });
    expect(projected.email).toBeUndefined();
    expect(projected.phone).toBeUndefined();
    expect(projected.status).toBe("qualified");
  });
});

describe("client-display (campaigns view=mobile)", () => {
  const row = {
    client_id: "cl-1",
    client_name: "Acme Corp",
    clients: { client_code: "ACM" },
  };

  it("client_viewer gets client_code only (no client_name)", () => {
    expect(canSeeClientName(["client_viewer"])).toBe(false);
    const d = serializeClientDisplay(row, ["client_viewer"]);
    expect(d).toEqual({
      client_id: "cl-1",
      client_code: "ACM",
      client_name: null,
    });
    const mobile = toMobileCampaignListRow(
      { id: "c1", name: "Camp", ...row },
      ["client_viewer"]
    );
    expect(mobile.client_code).toBe("ACM");
    expect(mobile.client_name).toBeNull();
    expect(mobile).not.toHaveProperty("clients");
  });

  it("operations_manager gets client_code only (no client_name)", () => {
    expect(canSeeClientName(["operations_manager"])).toBe(false);
    const d = serializeClientDisplay(row, ["operations_manager"]);
    expect(d.client_code).toBe("ACM");
    expect(d.client_name).toBeNull();
  });

  it("admin gets client_code and client_name", () => {
    expect(canSeeClientName(["admin"])).toBe(true);
    const d = serializeClientDisplay(row, ["admin"]);
    expect(d).toEqual({
      client_id: "cl-1",
      client_code: "ACM",
      client_name: "Acme Corp",
    });
  });

  it("sales and sales_manager get client_name", () => {
    expect(canSeeClientName(["sales"])).toBe(true);
    expect(canSeeClientName(["sales_manager"])).toBe(true);
    expect(serializeClientDisplay(row, ["sales"]).client_name).toBe("Acme Corp");
    expect(serializeClientDisplay(row, ["sales_manager"]).client_name).toBe(
      "Acme Corp"
    );
  });
});
