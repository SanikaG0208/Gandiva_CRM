import { describe, expect, it } from "vitest";
import {
  CLIENT_MONEY_KEYS,
  CLIENT_SAFE_CAMPAIGN_METRICS_KEYS,
  stripClientMoneyFields,
  toClientSafeCampaignMetrics,
} from "@/lib/command/client-safe-campaign";

describe("stripClientMoneyFields (S-03)", () => {
  it("lists the money keys that must never reach a client_viewer", () => {
    expect([...CLIENT_MONEY_KEYS]).toEqual(["cpl", "revenue", "booked", "total_campaign_spend"]);
  });

  it("removes top-level money keys and keeps everything else", () => {
    const row = {
      id: "c1",
      name: "Campaign",
      cpl: 12.5,
      revenue: 9000,
      booked: 4,
      total_allocation: 100,
    };
    expect(stripClientMoneyFields(row)).toEqual({ id: "c1", name: "Campaign", total_allocation: 100 });
  });

  it("removes total_campaign_spend from a nested campaign_metrics object", () => {
    const row = {
      id: "c1",
      campaign_metrics: { sponsor_name: "Acme", total_campaign_spend: 500, total_leads_delivered: 10 },
    };
    expect(stripClientMoneyFields(row)).toEqual({
      id: "c1",
      campaign_metrics: { sponsor_name: "Acme", total_leads_delivered: 10 },
    });
  });

  it("removes money keys from every element of a campaign_metrics array", () => {
    const row = {
      id: "c1",
      campaign_metrics: [
        { total_campaign_spend: 1, total_leads_delivered: 3 },
        { total_campaign_spend: 2, cpl: 7, total_leads_delivered: 4 },
      ],
    };
    expect(stripClientMoneyFields(row)).toEqual({
      id: "c1",
      campaign_metrics: [{ total_leads_delivered: 3 }, { total_leads_delivered: 4 }],
    });
  });

  it("handles null / missing campaign_metrics and null money values", () => {
    expect(stripClientMoneyFields({ id: "c1", cpl: null, campaign_metrics: null })).toEqual({
      id: "c1",
      campaign_metrics: null,
    });
    expect(stripClientMoneyFields({ id: "c1" })).toEqual({ id: "c1" });
  });

  it("does not mutate the input row", () => {
    const row = { id: "c1", cpl: 1, campaign_metrics: { total_campaign_spend: 2 } };
    const snapshot = JSON.parse(JSON.stringify(row)) as typeof row;
    stripClientMoneyFields(row);
    expect(row).toEqual(snapshot);
  });

  it("leaves no money key anywhere in the serialized output", () => {
    const out = JSON.stringify(
      stripClientMoneyFields({
        id: "c1",
        cpl: 1,
        revenue: 2,
        booked: 3,
        campaign_metrics: [{ total_campaign_spend: 4 }],
      })
    );
    for (const key of CLIENT_MONEY_KEYS) expect(out).not.toContain(`"${key}"`);
  });
});

describe("toClientSafeCampaignMetrics", () => {
  it("allowlists Metrics / Average Analysis fields only", () => {
    expect([...CLIENT_SAFE_CAMPAIGN_METRICS_KEYS]).toEqual([
      "total_leads_allocated",
      "total_leads_delivered",
      "deficit_leads",
      "channel_split",
      "sponsor_name",
    ]);
    expect(
      toClientSafeCampaignMetrics({
        total_leads_allocated: 10,
        total_leads_delivered: 6,
        deficit_leads: 4,
        channel_split: { email: 6 },
        sponsor_name: "Acme",
        total_campaign_spend: 500,
        qa_pending_count: 2,
        id: "m1",
      })
    ).toEqual({
      total_leads_allocated: 10,
      total_leads_delivered: 6,
      deficit_leads: 4,
      channel_split: { email: 6 },
      sponsor_name: "Acme",
    });
  });

  it("returns null for null/undefined metrics", () => {
    expect(toClientSafeCampaignMetrics(null)).toBeNull();
    expect(toClientSafeCampaignMetrics(undefined)).toBeNull();
  });
});
