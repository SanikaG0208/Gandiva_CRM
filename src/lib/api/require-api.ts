import { NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import { fetchUserRoleNames } from "@/lib/auth/server-roles";
import { normalizeRoleName, normalizeRoleNames } from "@/lib/auth/config";
import {
  createClientFromRequest,
  type RequestAuthMode,
  type RequestSupabase,
} from "@/lib/supabase/request-client";
import {
  evaluateMfaGate,
  extractSessionMeta,
  getOrgMfaSettings,
  getUserMfaEnrollment,
  isMfaExemptRole,
} from "@/lib/mfa/enrollment";
import { isMfaCookieValidForUser } from "@/lib/mfa/session-cookie";
import { MFA_COOKIE_NAME } from "@/lib/mfa/constants";
import { hasMfaVerifiedSession } from "@/lib/mfa/verified-session";
import { requireApprovedDevice } from "@/lib/devices/require-approved";
import { getOrgDeviceSettings } from "@/lib/devices/settings";
import { getAdminClientSafe } from "@/lib/supabase/admin";
import { resolveMfaDeviceEnforcement } from "@/lib/api/require-api-gates";

export type ApiScopeKind = "org" | "client" | "assignment" | "team" | "caller";

/** Mobile experience codes (app routes /client /agent /tl /qa /mis /mgmt). */
export type MobileExperience = "client" | "agent" | "tl" | "qa" | "mis" | "mgmt";

export type RequireApiOptions = {
  /** If set, caller must hold at least one of these roles (normalized). */
  roles?: string[];
  /** Scope kind resolved onto the context (handlers still filter queries). */
  scope?: ApiScopeKind;
  /**
   * MFA when org enforces it.
   * Default: Bearer true; cookie false unless API_ENFORCE_WEB_MFA_DEVICE=true.
   * Login-flow routes must pass false (see REQUIRE_API_LOGIN_FLOW).
   */
  requireMfa?: boolean;
  /**
   * Approved device when org enforcement is on.
   * Default: same as requireMfa (Bearer on, cookie off unless env flag).
   */
  requireDevice?: boolean;
};

export type ApiScope = {
  kind: ApiScopeKind;
  organizationId: string;
  clientId: string | null;
  userId: string;
};

export type ApiAuthContext = {
  supabase: RequestSupabase;
  user: User;
  orgId: string;
  roles: string[];
  isActive: boolean;
  authMode: RequestAuthMode;
  scope: ApiScope;
  sessionId: string | null;
  aal: string | null;
};

export type RequireApiResult =
  | { ok: true; ctx: ApiAuthContext }
  | { ok: false; response: NextResponse };

function readCookieValue(request: Request, name: string): string | undefined {
  const raw = request.headers.get("cookie");
  if (!raw) return undefined;
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key !== name) continue;
    return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return undefined;
}

/**
 * Shared API guard (S-07 foundation + mobile Bearer).
 * Cookie session (web) OR Authorization: Bearer (verified via getClaims/JWKS when asymmetric).
 * MFA/device lookups run only when the request actually enforces them; org settings prefetch in parallel.
 */
export async function requireApi(
  request: Request,
  options: RequireApiOptions = {}
): Promise<RequireApiResult> {
  const { supabase, user, authMode, claims } = await createClientFromRequest(request);
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  const { requireMfa, requireDevice } = resolveMfaDeviceEnforcement(authMode, options);

  const claimRoles = Array.isArray(claims?.["app_roles"])
    ? normalizeRoleNames(
        (claims!["app_roles"] as unknown[]).filter((r): r is string => typeof r === "string")
      )
    : [];

  // Profile is always required; roles from JWT when present; org MFA/device settings only if gated.
  const profilePromise = supabase
    .from("users")
    .select("organization_id, client_id, status")
    .eq("id", user.id)
    .single();
  const rolesPromise =
    claimRoles.length > 0
      ? Promise.resolve(claimRoles)
      : fetchUserRoleNames(supabase, user.id).then((r) => normalizeRoleNames(r));

  const [{ data: profile, error: profileError }, rolesFromSource] = await Promise.all([
    profilePromise,
    rolesPromise,
  ]);

  if (profileError || !profile) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  const row = profile as {
    organization_id: string | null;
    client_id: string | null;
    status: string | null;
  };

  // Same body as main GET /api/profile — AuthContext treats any 403 as deactivated.
  if (row.status === "inactive") {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "Your account has been deactivated. Contact your Team Leader.",
        },
        { status: 403 }
      ),
    };
  }

  const orgId = row.organization_id;
  if (!orgId) {
    return {
      ok: false,
      response: NextResponse.json({ error: "No organization" }, { status: 400 }),
    };
  }

  const roles = rolesFromSource;

  if (options.roles && options.roles.length > 0) {
    const allowed = new Set(
      options.roles.map((r) => normalizeRoleName(r)).filter(Boolean)
    );
    const okRole = roles.some((r) => allowed.has(r));
    if (!okRole) {
      return {
        ok: false,
        response: NextResponse.json({ error: "Forbidden", code: "ROLE_FORBIDDEN" }, { status: 403 }),
      };
    }
  }

  const { aal, sessionId: metaSessionId } = extractSessionMeta(claims ?? undefined);
  // extractSessionMeta falls back to `sub` when session_id is missing — do not use user id as session key.
  const claimSessionId =
    typeof claims?.session_id === "string" ? claims.session_id.trim() : "";
  const resolvedSessionId =
    claimSessionId ||
    (metaSessionId && metaSessionId !== user.id ? metaSessionId : null);

  const needMfaLookup = requireMfa && !isMfaExemptRole(roles);
  // Skip org MFA/device DB hits entirely when the request does not enforce them.
  const [mfaSettings, deviceSettings] = await Promise.all([
    needMfaLookup ? getOrgMfaSettings(supabase, orgId) : Promise.resolve(null),
    requireDevice ? getOrgDeviceSettings(supabase, orgId) : Promise.resolve(null),
  ]);

  if (needMfaLookup && mfaSettings?.enforced) {
    const admin = getAdminClientSafe();
    const mfaCookie = readCookieValue(request, MFA_COOKIE_NAME);
    const cookieOk = isMfaCookieValidForUser(user.id, mfaCookie);

    const [enrollment, dbOk] = await Promise.all([
      getUserMfaEnrollment(supabase, admin, user.id),
      admin
        ? hasMfaVerifiedSession(admin, user.id, resolvedSessionId)
        : Promise.resolve(false),
    ]);

    const mfaSessionValid = cookieOk || dbOk;
    const gate = evaluateMfaGate({
      settings: mfaSettings,
      enrollment,
      sessionAal: aal,
      mfaSessionValid,
      exempt: false,
    });

    if (gate.needsSetup || gate.needsChallenge) {
      return {
        ok: false,
        response: NextResponse.json(
          {
            error: gate.needsSetup ? "MFA setup required" : "MFA challenge required",
            code: gate.needsSetup ? "MFA_SETUP_REQUIRED" : "MFA_REQUIRED",
          },
          { status: 403 }
        ),
      };
    }
  }

  if (requireDevice) {
    const deviceErr = await requireApprovedDevice(
      request,
      supabase,
      user.id,
      orgId,
      deviceSettings
    );
    if (deviceErr) return { ok: false, response: deviceErr };
  }

  const scopeKind = options.scope ?? "org";
  const scope: ApiScope = {
    kind: scopeKind,
    organizationId: orgId,
    clientId: row.client_id,
    userId: user.id,
  };

  return {
    ok: true,
    ctx: {
      supabase,
      user,
      orgId,
      roles,
      isActive: true,
      authMode,
      scope,
      sessionId: resolvedSessionId,
      aal,
    },
  };
}
