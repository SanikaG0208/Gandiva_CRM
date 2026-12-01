import { createClient as createBrowserLikeClient } from "@supabase/supabase-js";
import { createClient as createCookieClient } from "@/lib/supabase/server";
import type { Database } from "@/types/database.types";
import type { SupabaseClient, User } from "@supabase/supabase-js";

export type RequestAuthMode = "cookie" | "bearer";

export type RequestSupabase = SupabaseClient<Database>;

function readBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? request.headers.get("Authorization");
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const token = match?.[1]?.trim();
  return token || null;
}

/** Decode JWT payload without verifying (fallback only when getClaims is unavailable). */
export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try {
    const json = Buffer.from(parts[1], "base64url").toString("utf8");
    const payload = JSON.parse(json) as unknown;
    if (!payload || typeof payload !== "object") return null;
    return payload as Record<string, unknown>;
  } catch {
    return null;
  }
}

function userFromClaims(claims: Record<string, unknown>): User | null {
  const sub = typeof claims.sub === "string" ? claims.sub.trim() : "";
  if (!sub) return null;
  const email = typeof claims.email === "string" ? claims.email : undefined;
  const appMetadata =
    claims.app_metadata && typeof claims.app_metadata === "object"
      ? (claims.app_metadata as Record<string, unknown>)
      : {};
  const userMetadata =
    claims.user_metadata && typeof claims.user_metadata === "object"
      ? (claims.user_metadata as Record<string, unknown>)
      : {};
  const aud = typeof claims.aud === "string" ? claims.aud : "authenticated";
  return {
    id: sub,
    email,
    app_metadata: appMetadata,
    user_metadata: userMetadata,
    aud,
    created_at: "",
    role: typeof claims.role === "string" ? claims.role : "authenticated",
  } as User;
}

function createBearerClient(accessToken: string): RequestSupabase {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://placeholder.supabase.co";
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "placeholder-anon-key";

  return createBrowserLikeClient<Database>(supabaseUrl, supabaseKey, {
    global: {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

/**
 * Prefer Authorization: Bearer when present; otherwise the existing cookie session.
 *
 * - Bearer (mobile): getClaims first (local JWKS verify when asymmetric) — faster.
 * - Cookie (web): getUser() first — same as main; optional getClaims for app_roles/aal.
 */
export async function createClientFromRequest(request: Request): Promise<{
  supabase: RequestSupabase;
  user: User | null;
  authMode: RequestAuthMode;
  accessToken: string | null;
  claims: Record<string, unknown> | null;
}> {
  const bearer = readBearerToken(request);

  if (bearer) {
    const supabase = createBearerClient(bearer);
    try {
      const { data, error } = await supabase.auth.getClaims(bearer);
      const claims =
        !error && data?.claims && typeof data.claims === "object"
          ? (data.claims as Record<string, unknown>)
          : null;
      const user = claims ? userFromClaims(claims) : null;
      if (user) {
        return {
          supabase,
          user,
          authMode: "bearer",
          accessToken: bearer,
          claims,
        };
      }
    } catch {
      // Fall through to getUser (symmetric JWT / older clients).
    }

    const {
      data: { user },
      error,
    } = await supabase.auth.getUser(bearer);
    if (error || !user) {
      return {
        supabase,
        user: null,
        authMode: "bearer",
        accessToken: bearer,
        claims: null,
      };
    }
    return {
      supabase,
      user,
      authMode: "bearer",
      accessToken: bearer,
      claims: decodeJwtPayload(bearer),
    };
  }

  // Web cookie path: keep getUser() first (matches main).
  const supabase = await createCookieClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  let claims: Record<string, unknown> | null = null;
  try {
    const { data, error } = await supabase.auth.getClaims();
    if (!error && data?.claims && typeof data.claims === "object") {
      claims = data.claims as Record<string, unknown>;
    }
  } catch {
    // getClaims unavailable — requireApi falls back to aal unknown + cookie/DB MFA
  }

  return {
    supabase: supabase as RequestSupabase,
    user,
    authMode: "cookie",
    accessToken: null,
    claims,
  };
}
