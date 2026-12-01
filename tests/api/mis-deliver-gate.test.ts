import { describe, expect, it, vi } from "vitest";
import {
  assertMayDeliverLead,
  denyIfAllocationFull,
  denyIfCampaignStatusBlocksDelivery,
  isNonDeliverableCampaignStatus,
} from "@/lib/campaign/deliver-gate";

describe("MIS/QA TL deliver gate — campaign status", () => {
  it.each(["paused", "completed", "cancelled", "Paused", " COMPLETED "])(
    "blocks delivery when status is %s",
    (status) => {
      expect(isNonDeliverableCampaignStatus(status)).toBe(true);
      const denial = denyIfCampaignStatusBlocksDelivery(status);
      expect(denial).toMatchObject({
        status: 409,
        code: "CAMPAIGN_NOT_DELIVERABLE",
      });
      expect(denial?.error.toLowerCase()).toContain(
        String(status).trim().toLowerCase()
      );
    }
  );

  it.each(["active", "draft", null, undefined, ""])(
    "allows delivery when status is %s",
    (status) => {
      expect(denyIfCampaignStatusBlocksDelivery(status)).toBeNull();
    }
  );
});

describe("MIS/QA TL deliver gate — total_allocation", () => {
  const on = { DELIVER_GATE_ENFORCE_ALLOCATION: "1" } as NodeJS.ProcessEnv;
  const off = { DELIVER_GATE_ENFORCE_ALLOCATION: "" } as NodeJS.ProcessEnv;

  it("default OFF: does not block when allocation is full", () => {
    expect(denyIfAllocationFull(100, 100, off)).toBeNull();
    expect(denyIfAllocationFull(50, 51, off)).toBeNull();
  });

  it("blocks when flag ON and delivered count has reached total_allocation", () => {
    const denial = denyIfAllocationFull(100, 100, on);
    expect(denial).toEqual({
      status: 409,
      code: "ALLOCATION_FULL",
      error: "Cannot deliver: campaign has reached total allocation",
    });
  });

  it("blocks when flag ON and delivered exceeds total_allocation", () => {
    expect(denyIfAllocationFull(50, 51, on)?.code).toBe("ALLOCATION_FULL");
  });

  it("allows when flag ON and remaining allocation", () => {
    expect(denyIfAllocationFull(100, 99, on)).toBeNull();
    expect(denyIfAllocationFull(1, 0, on)).toBeNull();
  });

  it("allows when total_allocation is unset or zero (no cap)", () => {
    expect(denyIfAllocationFull(null, 999, on)).toBeNull();
    expect(denyIfAllocationFull(undefined, 999, on)).toBeNull();
    expect(denyIfAllocationFull(0, 999, on)).toBeNull();
  });
});

describe("assertMayDeliverLead", () => {
  function mockClient(deliveredCount: number) {
    const maybeSingle = vi.fn();
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      then: undefined as unknown,
    };
    // countCampaignLeads awaits the builder; supabase-js returns a thenable promise-like.
    Object.assign(query, {
      then: (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ count: deliveredCount, error: null }).then(resolve),
    });
    return {
      from: vi.fn(() => query),
      _query: query,
      _maybeSingle: maybeSingle,
    };
  }

  it("returns CAMPAIGN_NOT_DELIVERABLE for paused before counting leads", async () => {
    const client = mockClient(0);
    const denial = await assertMayDeliverLead(client as never, {
      campaignId: "c1",
      orgId: "o1",
      campaignStatus: "paused",
      totalAllocation: 100,
      leadAlreadyDelivered: false,
    });
    expect(denial?.code).toBe("CAMPAIGN_NOT_DELIVERABLE");
    expect(client.from).not.toHaveBeenCalled();
  });

  it("default OFF: allows active campaign even when allocation exhausted", async () => {
    const prev = process.env.DELIVER_GATE_ENFORCE_ALLOCATION;
    delete process.env.DELIVER_GATE_ENFORCE_ALLOCATION;
    try {
      const client = mockClient(10);
      const denial = await assertMayDeliverLead(client as never, {
        campaignId: "c1",
        orgId: "o1",
        campaignStatus: "active",
        totalAllocation: 10,
        leadAlreadyDelivered: false,
      });
      expect(denial).toBeNull();
      expect(client.from).not.toHaveBeenCalled();
    } finally {
      if (prev === undefined) delete process.env.DELIVER_GATE_ENFORCE_ALLOCATION;
      else process.env.DELIVER_GATE_ENFORCE_ALLOCATION = prev;
    }
  });

  it("returns ALLOCATION_FULL when flag ON, active, and allocation exhausted", async () => {
    const prev = process.env.DELIVER_GATE_ENFORCE_ALLOCATION;
    process.env.DELIVER_GATE_ENFORCE_ALLOCATION = "1";
    try {
      const client = mockClient(10);
      const denial = await assertMayDeliverLead(client as never, {
        campaignId: "c1",
        orgId: "o1",
        campaignStatus: "active",
        totalAllocation: 10,
        leadAlreadyDelivered: false,
      });
      expect(denial?.code).toBe("ALLOCATION_FULL");
      expect(client.from).toHaveBeenCalledWith("leads");
    } finally {
      if (prev === undefined) delete process.env.DELIVER_GATE_ENFORCE_ALLOCATION;
      else process.env.DELIVER_GATE_ENFORCE_ALLOCATION = prev;
    }
  });

  it("skips allocation check for stamp-repair on already-delivered lead", async () => {
    const client = mockClient(10);
    const denial = await assertMayDeliverLead(client as never, {
      campaignId: "c1",
      campaignStatus: "active",
      totalAllocation: 10,
      leadAlreadyDelivered: true,
    });
    expect(denial).toBeNull();
    expect(client.from).not.toHaveBeenCalled();
  });

  it("allows active campaign under allocation", async () => {
    const client = mockClient(3);
    const denial = await assertMayDeliverLead(client as never, {
      campaignId: "c1",
      orgId: "o1",
      campaignStatus: "active",
      totalAllocation: 10,
      leadAlreadyDelivered: false,
    });
    expect(denial).toBeNull();
  });
});
