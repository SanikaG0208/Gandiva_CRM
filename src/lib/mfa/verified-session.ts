import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { MFA_SESSION_TTL_MS } from "@/lib/mfa/session-cookie";

type AnyClient = SupabaseClient<Database>;

/**
 * Persist email-OTP MFA OK for this GoTrue session_id.
 * Must use the **service-role** client (table has RLS and no authenticated policies).
 * Same TTL as gandiv_mfa_ok (12h); expiry is enforced server-side on read.
 */
export async function recordMfaVerifiedSession(
  admin: AnyClient,
  userId: string,
  sessionId: string
): Promise<void> {
  const expiresAt = new Date(Date.now() + MFA_SESSION_TTL_MS).toISOString();
  const { error } = await admin.from("mfa_verified_sessions").upsert(
    {
      user_id: userId,
      session_id: sessionId,
      expires_at: expiresAt,
      created_at: new Date().toISOString(),
    } as never,
    { onConflict: "user_id,session_id" }
  );
  if (error) {
    console.error("[mfa] recordMfaVerifiedSession failed:", error.message);
    throw error;
  }
}

/** True if a non-expired server-side MFA OK exists (service-role read). */
export async function hasMfaVerifiedSession(
  admin: AnyClient,
  userId: string,
  sessionId: string | null | undefined
): Promise<boolean> {
  if (!sessionId) return false;
  const { data, error } = await admin
    .from("mfa_verified_sessions")
    .select("expires_at")
    .eq("user_id", userId)
    .eq("session_id", sessionId)
    .maybeSingle();

  if (error || !data) return false;
  const expiresAt = (data as { expires_at: string }).expires_at;
  return new Date(expiresAt).getTime() > Date.now();
}

/** Invalidate MFA OK for one GoTrue session (call on sign-out). */
export async function clearMfaVerifiedSession(
  admin: AnyClient,
  userId: string,
  sessionId: string | null | undefined
): Promise<void> {
  if (!sessionId) return;
  const { error } = await admin
    .from("mfa_verified_sessions")
    .delete()
    .eq("user_id", userId)
    .eq("session_id", sessionId);
  if (error) {
    console.warn("[mfa] clearMfaVerifiedSession failed:", error.message);
  }
}

/** Drop all MFA OK rows for a user (e.g. global sign-out / account lock). */
export async function clearAllMfaVerifiedSessionsForUser(
  admin: AnyClient,
  userId: string
): Promise<void> {
  const { error } = await admin.from("mfa_verified_sessions").delete().eq("user_id", userId);
  if (error) {
    console.warn("[mfa] clearAllMfaVerifiedSessionsForUser failed:", error.message);
  }
}
