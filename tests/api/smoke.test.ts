import { describe, expect, it } from "vitest";
import { apiFetch, signInAsRole } from "./helpers/auth";
import { hasTestEnv, testUserEmail, testUserPassword } from "./helpers/env";

/**
 * Smoke: each configured staging role can hit its own dashboard-ish API.
 * Skips cleanly when TEST_* credentials are not present (local unit CI).
 */
const ROLE_SMOKE: Array<{ roleKey: string; path: string }> = [
  { roleKey: "admin", path: "/api/profile" },
  { roleKey: "agent", path: "/api/profile" },
  { roleKey: "team_leader", path: "/api/profile" },
  { roleKey: "qa", path: "/api/profile" },
  { roleKey: "mis", path: "/api/profile" },
  { roleKey: "client_viewer_a", path: "/api/profile" },
];

const staging = hasTestEnv();

describe.runIf(staging)("API smoke (staging)", () => {
  for (const { roleKey, path } of ROLE_SMOKE) {
    it(`${roleKey} can GET ${path}`, async () => {
      if (!testUserEmail(roleKey) || !testUserPassword(roleKey)) {
        // Role not seeded yet — skip without failing the suite.
        return;
      }
      const session = await signInAsRole(roleKey);
      const res = await apiFetch(path, { session, auth: "cookie" });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { profile?: { id?: string }; error?: string };
      expect(body.error).toBeUndefined();
      expect(body.profile?.id).toBe(session.userId);
    });
  }
});

describe("test harness (offline)", () => {
  it("exports helpers without throwing", async () => {
    const env = await import("./helpers/env");
    expect(typeof env.hasTestEnv).toBe("function");
    expect(typeof env.readTestEnv).toBe("function");
  });
});
