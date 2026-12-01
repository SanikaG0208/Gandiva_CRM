import type { RequestAuthMode } from "@/lib/supabase/request-client";

export type MfaDeviceGateOptions = {
  requireMfa?: boolean;
  requireDevice?: boolean;
};

/**
 * Resolve MFA/device enforcement for requireApi.
 *
 * - Cookie (web): off unless API_ENFORCE_WEB_MFA_DEVICE=true (default false).
 *   Keeps AuthContext GET /api/profile after password sign-in byte-compatible with main.
 * - Bearer (mobile): on by default; login-flow routes pass requireMfa/requireDevice false.
 */
export function resolveMfaDeviceEnforcement(
  authMode: RequestAuthMode,
  options: MfaDeviceGateOptions = {},
  env: Record<string, string | undefined> = process.env
): { requireMfa: boolean; requireDevice: boolean } {
  const webEnforce =
    authMode === "cookie" && env.API_ENFORCE_WEB_MFA_DEVICE === "true";
  const defaultOn = authMode === "bearer" || webEnforce;

  return {
    requireMfa: options.requireMfa !== undefined ? options.requireMfa : defaultOn,
    requireDevice:
      options.requireDevice !== undefined ? options.requireDevice : defaultOn,
  };
}

/** Login / bootstrap routes — never gate MFA or device (cookie or Bearer). */
export const REQUIRE_API_LOGIN_FLOW: MfaDeviceGateOptions = {
  requireMfa: false,
  requireDevice: false,
};
