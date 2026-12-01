import { describe, expect, it } from "vitest";
import {
  CLIENT_VIEWER_CAMPAIGN_DROP_FIELDS,
  CLIENT_VIEWER_CAMPAIGN_WRITE_FIELDS,
  bodyHasCampaignMetricsPayload,
  pickClientViewerCampaignWriteBody,
  pickClientViewerSponsorName,
} from "@/lib/command/client-viewer-campaign-write";

describe("S-17 client_viewer campaign write allowlist", () => {
  it("keeps UI fields including total_allocation and status; drops money", () => {
    const picked = pickClientViewerCampaignWriteBody({
      campaign_id: "CMP-1",
      name: "Demo",
      campaign_type: "BANT",
      description: "Brief",
      revenue_size: ["$1M-$10M"],
      start_date: "2026-01-01",
      end_date: "2026-12-31",
      status: "paused",
      total_allocation: 500,
      lead_aggregated: "Agg",
      campaign_questions: [{ key: "cq1", label: "Budget?" }],
      cpl: 99,
      revenue: 9999,
      booked: 1,
      total_campaign_spend: 1000,
      sponsor_name: "Spend Sponsor",
      metrics: { total_campaign_spend: 50 },
      pacing_batch_count: 3,
      client_id: "should-drop",
      organization_id: "should-drop",
      industry: "should-drop",
      leads: [{ name: "x" }],
    });

    expect(picked).toEqual({
      campaign_id: "CMP-1",
      name: "Demo",
      campaign_type: "BANT",
      description: "Brief",
      revenue_size: ["$1M-$10M"],
      start_date: "2026-01-01",
      end_date: "2026-12-31",
      status: "paused",
      total_allocation: 500,
      lead_aggregated: "Agg",
      campaign_questions: [{ key: "cq1", label: "Budget?" }],
    });

    for (const key of [
      "cpl",
      "revenue",
      "booked",
      "total_campaign_spend",
      "pacing_batch_count",
      "metrics",
    ] as const) {
      expect(picked).not.toHaveProperty(key);
    }
    // sponsor_name is not a campaigns column — picked separately for metrics-only write
    expect(picked).not.toHaveProperty("sponsor_name");
  });

  it("allowlist includes allocation + status; excludes money", () => {
    expect(CLIENT_VIEWER_CAMPAIGN_WRITE_FIELDS).toContain("total_allocation");
    expect(CLIENT_VIEWER_CAMPAIGN_WRITE_FIELDS).toContain("status");
    expect(CLIENT_VIEWER_CAMPAIGN_DROP_FIELDS).toContain("cpl");
    expect(CLIENT_VIEWER_CAMPAIGN_DROP_FIELDS).toContain("revenue");
    expect(CLIENT_VIEWER_CAMPAIGN_DROP_FIELDS).toContain("booked");
    expect(CLIENT_VIEWER_CAMPAIGN_DROP_FIELDS).toContain("total_campaign_spend");
    expect(CLIENT_VIEWER_CAMPAIGN_DROP_FIELDS).not.toContain("total_allocation");
    expect(CLIENT_VIEWER_CAMPAIGN_DROP_FIELDS).not.toContain("sponsor_name");
  });

  it("picks sponsor_name alone for client metrics write", () => {
    expect(pickClientViewerSponsorName({ name: "x" })).toBeUndefined();
    expect(pickClientViewerSponsorName({ sponsor_name: "Acme Sponsor" })).toBe("Acme Sponsor");
    expect(pickClientViewerSponsorName({ sponsor_name: null })).toBeNull();
  });

  it("detects metrics/spend payload keys", () => {
    expect(bodyHasCampaignMetricsPayload({ name: "x" })).toBe(false);
    expect(bodyHasCampaignMetricsPayload({ total_campaign_spend: 1 })).toBe(true);
    expect(bodyHasCampaignMetricsPayload({ sponsor_name: "x" })).toBe(true);
  });
});
