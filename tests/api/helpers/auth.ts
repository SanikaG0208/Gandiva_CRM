import { createClient } from "@supabase/supabase-js";
import { requireTestEnv, testUserEmail, testUserPassword } from "./env";

export type TestSession = {
  accessToken: string;
  refreshToken: string;
  userId: string;
  email: string;
  /** Cookie header value usable with Next.js cookie-session routes (sb-* project cookies). */
  cookieHeader: string;
};

/**
 * Sign in a staging test user via GoTrue and return Bearer token + cookie header.
 * Passwords live in env / password manager only — never in the repo.
 */
export async function signInAsRole(roleKey: string): Promise<TestSession> {
  const env = requireTestEnv();
  const email = testUserEmail(roleKey);
  const password = testUserPassword(roleKey);
  if (!email || !password) {
    throw new Error(
      `Missing TEST_USER_${roleKey.toUpperCase()}_EMAIL / _PASSWORD. See docs/backend/08-testing.md.`
    );
  }

  const supabase = createClient(env.supabaseUrl, env.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.session || !data.user) {
    throw new Error(`signInAsRole(${roleKey}) failed: ${error?.message ?? "no session"}`);
  }

  const projectRef = new URL(env.supabaseUrl).hostname.split(".")[0];
  const cookieName = `sb-${projectRef}-auth-token`;
  const cookiePayload = JSON.stringify({
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
    expires_at: data.session.expires_at,
    expires_in: data.session.expires_in,
    token_type: data.session.token_type,
    user: data.user,
  });

  return {
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    userId: data.user.id,
    email,
    cookieHeader: `${cookieName}=${encodeURIComponent(cookiePayload)}`,
  };
}

export function bearerHeaders(session: TestSession, extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  headers.set("Authorization", `Bearer ${session.accessToken}`);
  headers.set("apikey", requireTestEnv().supabaseAnonKey);
  return headers;
}

export function cookieHeaders(session: TestSession, extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  headers.set("Cookie", session.cookieHeader);
  return headers;
}

/** Call an app API route on TEST_API_BASE_URL with Bearer auth. */
export async function apiFetch(
  path: string,
  init: RequestInit & { session?: TestSession; auth?: "bearer" | "cookie" } = {}
): Promise<Response> {
  const env = requireTestEnv();
  const { session, auth = "bearer", ...rest } = init;
  const headers = new Headers(rest.headers);
  if (session) {
    if (auth === "cookie") {
      headers.set("Cookie", session.cookieHeader);
    } else {
      headers.set("Authorization", `Bearer ${session.accessToken}`);
    }
  }
  const url = path.startsWith("http") ? path : `${env.apiBaseUrl}${path.startsWith("/") ? "" : "/"}${path}`;
  return fetch(url, { ...rest, headers });
}
