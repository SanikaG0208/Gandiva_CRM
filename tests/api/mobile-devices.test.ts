import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashDeviceToken } from "@/lib/devices/token";

vi.mock("@/lib/devices/settings", () => ({
  getOrgDeviceSettings: async () => ({
    organizationId: "org-1",
    enabled: false,
    graceEndsAt: null,
  }),
  isDeviceEnforcementActive: () => false,
  isDeviceGracePeriodActive: () => false,
}));

vi.mock("@/lib/devices/bootstrap", () => ({
  shouldBootstrapAutoApprove: async () => false,
}));

type Row = {
  id: string;
  user_id: string;
  push_token: string | null;
  status: string;
  token_hash: string;
  platform: string | null;
  organization_id: string;
  app_version?: string;
  device_name?: string;
  os?: string;
  last_seen_at?: string;
};

function createMemoryAdmin(seed: Row[] = []) {
  const rows: Row[] = seed.map((r) => ({ ...r }));
  let seq = rows.length + 1;

  type Filters = Record<string, unknown>;

  function matches(row: Row, filters: Filters, inFilters: Record<string, unknown[]>): boolean {
    for (const [k, v] of Object.entries(filters)) {
      if ((row as Record<string, unknown>)[k] !== v) return false;
    }
    for (const [k, vals] of Object.entries(inFilters)) {
      if (!vals.includes((row as Record<string, unknown>)[k] as never)) return false;
    }
    return true;
  }

  function from(_table: string) {
    const state: {
      filters: Filters;
      inFilters: Record<string, unknown[]>;
      neq: Filters;
      action: "select" | "update" | "insert";
      patch: Partial<Row>;
      insertRow: Partial<Row> | null;
      head: boolean;
    } = {
      filters: {},
      inFilters: {},
      neq: {},
      action: "select",
      patch: {},
      insertRow: null,
      head: false,
    };

    const api: Record<string, unknown> = {};

    const chain = () => api;

    api.select = (_cols?: string, opts?: { count?: string; head?: boolean }) => {
      // insert().select().single() must keep insert action
      if (state.action !== "insert") state.action = "select";
      state.head = Boolean(opts?.head);
      return chain();
    };
    api.update = (patch: Partial<Row>) => {
      state.action = "update";
      state.patch = patch;
      return chain();
    };
    api.insert = (row: Partial<Row>) => {
      state.action = "insert";
      state.insertRow = row;
      return chain();
    };
    api.eq = (k: string, v: unknown) => {
      state.filters[k] = v;
      return chain();
    };
    api.neq = (k: string, v: unknown) => {
      state.neq[k] = v;
      return chain();
    };
    api.in = (k: string, vals: unknown[]) => {
      state.inFilters[k] = vals;
      return chain();
    };
    api.maybeSingle = async () => {
      const found = rows.find(
        (r) =>
          matches(r, state.filters, state.inFilters) &&
          Object.entries(state.neq).every(
            ([k, v]) => (r as Record<string, unknown>)[k] !== v
          )
      );
      return { data: found ? { ...found } : null, error: null };
    };
    api.single = async () => {
      if (state.action === "insert" && state.insertRow) {
        const id = `dev-${seq++}`;
        const row: Row = {
          id,
          user_id: String(state.insertRow.user_id),
          push_token: (state.insertRow.push_token as string | null) ?? null,
          status: String(state.insertRow.status ?? "pending"),
          token_hash: String(state.insertRow.token_hash),
          platform: (state.insertRow.platform as string | null) ?? null,
          organization_id: String(state.insertRow.organization_id),
          app_version: state.insertRow.app_version as string | undefined,
        };
        // Simulate unique active push_token index
        if (
          row.push_token &&
          ["pending", "approved"].includes(row.status) &&
          rows.some(
            (r) =>
              r.push_token === row.push_token &&
              ["pending", "approved"].includes(r.status)
          )
        ) {
          return {
            data: null,
            error: { message: "duplicate key value violates unique constraint idx_trusted_devices_push_token_active" },
          };
        }
        rows.push(row);
        return { data: { id: row.id, status: row.status }, error: null };
      }
      return { data: null, error: { message: "not found" } };
    };
    // update().eq()... resolves when awaited (thenable)
    api.then = (resolve: (v: unknown) => unknown) => {
      if (state.action === "update") {
        for (const r of rows) {
          if (!matches(r, state.filters, state.inFilters)) continue;
          if (
            Object.entries(state.neq).some(
              ([k, v]) => (r as Record<string, unknown>)[k] === v
            )
          ) {
            continue;
          }
          Object.assign(r, state.patch);
        }
        return Promise.resolve(resolve({ data: null, error: null }));
      }
      if (state.action === "select" && state.head) {
        const count = rows.filter((r) =>
          matches(r, state.filters, state.inFilters)
        ).length;
        return Promise.resolve(resolve({ count, error: null }));
      }
      return Promise.resolve(resolve({ data: null, error: null }));
    };

    return api;
  }

  return {
    from: from as never,
    _rows: rows,
  };
}

describe("mobile device helpers", () => {
  it("treats TL/QA/MIS/admin as internal (max phone limit applies)", async () => {
    const { isInternalMobileUser, MAX_INTERNAL_PHONE_DEVICES } = await import(
      "@/lib/mobile/devices"
    );
    expect(isInternalMobileUser(["team_leader"])).toBe(true);
    expect(isInternalMobileUser(["qa"])).toBe(true);
    expect(isInternalMobileUser(["admin"])).toBe(true);
    expect(MAX_INTERNAL_PHONE_DEVICES).toBe(2);
  });

  it("treats client / client_viewer as non-internal for phone cap", async () => {
    const { isInternalMobileUser } = await import("@/lib/mobile/devices");
    expect(isInternalMobileUser(["client_viewer"])).toBe(false);
    expect(isInternalMobileUser(["client"])).toBe(false);
  });

  it("normalizeOptionalPushToken accepts empty as null", async () => {
    const { normalizeOptionalPushToken } = await import("@/lib/mobile/devices");
    expect(normalizeOptionalPushToken(undefined)).toBeNull();
    expect(normalizeOptionalPushToken("")).toBeNull();
    expect(normalizeOptionalPushToken("  ")).toBeNull();
    expect(normalizeOptionalPushToken("short")).toBeNull();
    expect(normalizeOptionalPushToken("ExponentPushToken[abc]")).toBe(
      "ExponentPushToken[abc]"
    );
  });
});

describe("registerMobileDevice push token claim / optional / unregister", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  const baseInput = {
    organizationId: "org-1",
    roles: ["team_leader"],
    isAdmin: false,
    platform: "ios" as const,
    appVersion: "1.0.0",
    deviceName: "iPhone",
  };

  it("a) claims the same push_token from another user (and revoked); never 409", async () => {
    const { registerMobileDevice } = await import("@/lib/mobile/devices");
    const token = "ExponentPushToken[shared-phone]";
    const admin = createMemoryAdmin([
      {
        id: "old-user-dev",
        user_id: "user-old",
        push_token: token,
        status: "approved",
        token_hash: "hash-old",
        platform: "ios",
        organization_id: "org-1",
      },
      {
        id: "revoked-dev",
        user_id: "user-revoked",
        push_token: token,
        status: "revoked",
        token_hash: "hash-rev",
        platform: "ios",
        organization_id: "org-1",
      },
    ]);

    const result = await registerMobileDevice(admin as never, admin as never, {
      ...baseInput,
      userId: "user-new",
      pushToken: token,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.existing).toBe(false);
    const old = admin._rows.find((r) => r.id === "old-user-dev");
    const revoked = admin._rows.find((r) => r.id === "revoked-dev");
    const neu = admin._rows.find((r) => r.user_id === "user-new");
    expect(old?.push_token).toBeNull();
    expect(revoked?.push_token).toBeNull();
    expect(neu?.push_token).toBe(token);
  });

  it("b) registers without push_token, then attaches it via X-Device-Token", async () => {
    const { registerMobileDevice } = await import("@/lib/mobile/devices");
    const admin = createMemoryAdmin();

    const first = await registerMobileDevice(admin as never, admin as never, {
      ...baseInput,
      userId: "user-1",
      pushToken: null,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(admin._rows[0]?.push_token).toBeNull();

    const second = await registerMobileDevice(admin as never, admin as never, {
      ...baseInput,
      userId: "user-1",
      pushToken: "ExponentPushToken[later]",
      existingDeviceToken: first.deviceToken,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.existing).toBe(true);
    const row = admin._rows.find((r) => r.id === first.deviceId);
    expect(row?.push_token).toBe("ExponentPushToken[later]");
  });

  it("c) unregisterPushForDevice clears only the caller's device token", async () => {
    const { unregisterPushForDevice } = await import("@/lib/mobile/devices");
    const plain = "device-plain-token-xyz";
    const admin = createMemoryAdmin([
      {
        id: "mine",
        user_id: "user-1",
        push_token: "ExponentPushToken[mine]",
        status: "approved",
        token_hash: hashDeviceToken(plain),
        platform: "android",
        organization_id: "org-1",
      },
      {
        id: "other",
        user_id: "user-2",
        push_token: "ExponentPushToken[other]",
        status: "approved",
        token_hash: "other-hash",
        platform: "android",
        organization_id: "org-1",
      },
    ]);

    const result = await unregisterPushForDevice(admin as never, {
      userId: "user-1",
      deviceTokenPlain: plain,
    });
    expect(result.ok).toBe(true);
    expect(admin._rows.find((r) => r.id === "mine")?.push_token).toBeNull();
    expect(admin._rows.find((r) => r.id === "other")?.push_token).toBe(
      "ExponentPushToken[other]"
    );

    const wrongUser = await unregisterPushForDevice(admin as never, {
      userId: "user-2",
      deviceTokenPlain: plain,
    });
    expect(wrongUser.ok).toBe(false);
    if (!wrongUser.ok) expect(wrongUser.status).toBe(404);
  });
});
