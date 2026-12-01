/**
 * Staging / test-env gates for API tests.
 * Never put real passwords in the repo — use CI secrets or a local `.env.test`.
 */

export type TestEnv = {
  supabaseUrl: string;
  supabaseAnonKey: string;
  apiBaseUrl: string;
};

export function readTestEnv(): TestEnv | null {
  const supabaseUrl =
    process.env.TEST_SUPABASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    "";
  const supabaseAnonKey =
    process.env.TEST_SUPABASE_ANON_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    "";
  const apiBaseUrl =
    process.env.TEST_API_BASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    "http://localhost:3000";

  if (!supabaseUrl || !supabaseAnonKey) return null;
  if (supabaseUrl.includes("placeholder")) return null;

  return { supabaseUrl, supabaseAnonKey, apiBaseUrl: apiBaseUrl.replace(/\/$/, "") };
}

/** Skip the current test file when staging credentials are missing. */
export function requireTestEnv(): TestEnv {
  const env = readTestEnv();
  if (!env) {
    throw new Error(
      "Missing TEST_SUPABASE_URL / TEST_SUPABASE_ANON_KEY (or NEXT_PUBLIC_*). See docs/backend/08-testing.md."
    );
  }
  return env;
}

export function hasTestEnv(): boolean {
  return readTestEnv() !== null;
}

export function testUserEmail(roleKey: string): string | undefined {
  const envKey = `TEST_USER_${roleKey.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_EMAIL`;
  return process.env[envKey]?.trim() || undefined;
}

export function testUserPassword(roleKey: string): string | undefined {
  const envKey = `TEST_USER_${roleKey.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_PASSWORD`;
  return process.env[envKey]?.trim() || undefined;
}
