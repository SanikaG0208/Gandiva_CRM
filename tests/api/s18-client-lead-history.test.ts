import { describe, expect, it } from "vitest";
import {
  toClientSafeLeadHistory,
  toClientSafeLeadHistoryRow,
} from "@/lib/command/to-client-safe-lead-history";
import { toClientSafeLead } from "@/lib/command/client-lead-status-cards";

describe("S-18: client_viewer lead history allowlist", () => {
  it("keeps client_disposition events and strips actor / QA / IP / metadata", () => {
    const row = {
      id: "h1",
      change_type: "client_disposition",
      old_value: { client_disposition: null, qa_comments: "secret" },
      new_value: { client_disposition: "Active Opportunity", notes: "nope" },
      reason: "internal reason",
      ip_address: "1.2.3.4",
      created_at: "2026-11-16T10:00:00Z",
      changed_by: "user-agent-1",
      previous_status: "qualified",
      new_status: "qualified",
      trigger_source: "api",
      reason_code: "X",
      metadata: { qa_name: "QA Person" },
    };
    const safe = toClientSafeLeadHistoryRow(row);
    expect(safe).toEqual({
      id: "h1",
      change_type: "client_disposition",
      created_at: "2026-11-16T10:00:00Z",
      old_value: { client_disposition: null },
      new_value: { client_disposition: "Active Opportunity" },
    });
    const json = JSON.stringify(safe);
    for (const bad of [
      "qa_comments",
      "notes",
      "ip_address",
      "changed_by",
      "qa_name",
      "reason",
      "metadata",
    ]) {
      expect(json.includes(`"${bad}"`)).toBe(false);
    }
  });

  it("drops status_change / qa_audit / lead_edit rows", () => {
    const rows = [
      {
        id: "1",
        change_type: "status_change",
        created_at: "2026-11-16T10:00:00Z",
        old_value: { status: "new" },
        new_value: { status: "qualified" },
        reason: "QA pass",
      },
      {
        id: "2",
        change_type: "qa_audit",
        created_at: "2026-11-16T10:01:00Z",
        old_value: null,
        new_value: { qa_comments: "bad pitch" },
        reason: null,
      },
      {
        id: "3",
        change_type: "client_disposition_set",
        created_at: "2026-11-16T10:02:00Z",
        old_value: null,
        new_value: { client_disposition: "Rejected" },
        reason: null,
      },
    ];
    expect(toClientSafeLeadHistory(rows)).toEqual([
      {
        id: "3",
        change_type: "client_disposition_set",
        created_at: "2026-11-16T10:02:00Z",
        old_value: null,
        new_value: { client_disposition: "Rejected" },
      },
    ]);
  });
});

describe("LeadAuditPanel + allowlisted lead (no crash on missing QA fields)", () => {
  /**
   * Mirrors the field reads in LeadAuditPanel without mounting React
   * (keeps the S-02 PR free of component test deps).
   */
  function panelFieldAccess(lead: Record<string, unknown> | null) {
    if (!lead) return { ok: false as const, error: "Lead not found" };
    const consent = String(lead.consent_status ?? "pending");
    const channel = String(lead.channel ?? "email");
    const riskFlags = (lead.risk_flags as unknown[]) ?? [];
    const status = lead.status;
    return {
      ok: true as const,
      name: (lead.name as string | null) ?? "—",
      company: (lead.company_name as string | null) ?? "—",
      email: (lead.email as string | null) ?? "—",
      phone: (lead.phone as string | null) ?? "—",
      city: (lead.city as string | null) ?? "—",
      campaign: (lead.campaigns as { name?: string } | undefined)?.name ?? lead.campaign_id,
      status,
      channel,
      consent,
      riskCount: riskFlags.length,
    };
  }

  it("reads allowlisted lead without throwing when consent/channel/risk_flags absent", () => {
    const safe = toClientSafeLead({
      id: "lead-1",
      lead_id: "L-1",
      campaign_id: "camp-1",
      name: "Jane",
      company_name: "Acme",
      email: "j@ex.com",
      phone: "1",
      city: "Austin",
      status: "qualified",
      lead_disposition: null,
      client_disposition: null,
      created_at: "2026-11-10T12:00:00Z",
      qa_comments: "should be stripped",
      campaigns: { id: "camp-1", name: "Camp", campaign_id: "C-1" },
    });
    expect(safe).not.toHaveProperty("consent_status");
    expect(safe).not.toHaveProperty("channel");
    expect(safe).not.toHaveProperty("qa_comments");
    expect(() => panelFieldAccess(safe)).not.toThrow();
    const view = panelFieldAccess(safe);
    expect(view.ok).toBe(true);
    if (view.ok) {
      expect(view.consent).toBe("pending");
      expect(view.channel).toBe("email");
      expect(view.riskCount).toBe(0);
      expect(view.status).toBe("qualified");
    }
  });
});
