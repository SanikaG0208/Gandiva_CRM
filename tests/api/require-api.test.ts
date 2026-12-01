import { describe, expect, it } from "vitest";
import { decodeJwtPayload } from "@/lib/supabase/request-client";
import { MFA_SESSION_TTL_MS } from "@/lib/mfa/session-cookie";
import { apiFetch, signInAsRole } from "./helpers/auth";
import { hasTestEnv, testUserEmail, testUserPassword } from "./helpers/env";

describe("decodeJwtPayload", () => {
  it("decodes a base64url JWT payload", () => {
    const payload = { sub: "user-1", aal: "aal1", session_id: "sess-1" };
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const token = `hdr.${body}.sig`;
    expect(decodeJwtPayload(token)).toEqual(payload);
  });

  it("returns null for malformed tokens", () => {
    expect(decodeJwtPayload("not-a-jwt")).toBeNull();
    expect(decodeJwtPayload("")).toBeNull();
  });
});

describe("MFA session TTL", () => {
  it("matches the 12h web cookie", () => {
    expect(MFA_SESSION_TTL_MS).toBe(12 * 60 * 60 * 1000);
  });
});

const staging = hasTestEnv();
const hasAgent =
  staging && Boolean(testUserEmail("agent") && testUserPassword("agent"));
const hasClientViewer =
  staging &&
  Boolean(testUserEmail("client_viewer") && testUserPassword("client_viewer"));

describe.runIf(hasAgent)("GET /api/mobile/session (staging)", () => {
  it("accepts Bearer without MFA/device (login-flow)", async () => {
    const session = await signInAsRole("agent");
    const res = await apiFetch("/api/mobile/session", { session, auth: "bearer" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      is_active: boolean;
      auth_mode: string;
      roles: string[];
      user: { id: string };
    };
    expect(body.ok).toBe(true);
    expect(body.is_active).toBe(true);
    expect(body.auth_mode).toBe("bearer");
    expect(body.user.id).toBe(session.userId);
    expect(Array.isArray(body.roles)).toBe(true);
  });

  it("rejects missing auth", async () => {
    const res = await apiFetch("/api/mobile/session");
    expect(res.status).toBe(401);
  });
});

describe.runIf(hasAgent)("cookie vs Bearer MFA gates (staging)", () => {
  it("cookie GET /api/profile returns 200 without MFA cookie (web login path)", async () => {
    const session = await signInAsRole("agent");
    const res = await apiFetch("/api/profile", { session, auth: "cookie" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { profile?: { id?: string; client_features?: unknown } };
    expect(body.profile?.id).toBe(session.userId);
    // non-client roles: client_features null/absent
    expect(body.profile?.client_features == null).toBe(true);
  });

  it("Bearer GET /api/profile returns 200 without MFA (login-flow)", async () => {
    const session = await signInAsRole("agent");
    const res = await apiFetch("/api/profile", { session, auth: "bearer" });
    expect(res.status).toBe(200);
  });

  it("Bearer GET /api/command/campaigns without MFA → 403 MFA_* or DEVICE_* when org enforces", async () => {
    const session = await signInAsRole("agent");
    const res = await apiFetch("/api/command/campaigns?limit=1", {
      session,
      auth: "bearer",
    });
    // If org does not enforce MFA/device, 200/403 ROLE is also ok — assert not a false inactive body
    if (res.status === 403) {
      const body = (await res.json()) as { code?: string; error?: string };
      expect(body.error).not.toMatch(/deactivated/i);
      if (body.code) {
        expect([
          "MFA_REQUIRED",
          "MFA_SETUP_REQUIRED",
          "DEVICE_REQUIRED",
          "DEVICE_PENDING",
          "DEVICE_REVOKED",
          "ROLE_FORBIDDEN",
        ]).toContain(body.code);
      }
      return;
    }
    expect([200, 403]).toContain(res.status);
  });
});

describe.runIf(hasClientViewer)("client_features on profile (staging)", () => {
  it("client_viewer profile includes client_features object", async () => {
    const session = await signInAsRole("client_viewer");
    const res = await apiFetch("/api/profile", { session, auth: "bearer" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      profile: {
        client_features: {
          disposition_enabled: boolean;
          all_leads_view: boolean;
          can_post_feed: boolean;
          can_update_campaign: boolean;
        } | null;
      };
    };
    expect(body.profile.client_features).toBeTruthy();
    expect(typeof body.profile.client_features!.disposition_enabled).toBe("boolean");
    expect(typeof body.profile.client_features!.all_leads_view).toBe("boolean");
    expect(body.profile.client_features!.can_post_feed).toBe(true);
    expect(body.profile.client_features!.can_update_campaign).toBe(true);
  });
});
