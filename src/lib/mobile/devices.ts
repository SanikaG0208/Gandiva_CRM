import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { normalizeRoleNames } from "@/lib/auth/config";
import { generateDeviceToken, hashDeviceToken } from "@/lib/devices/token";
import {
  getOrgDeviceSettings,
  isDeviceEnforcementActive,
  isDeviceGracePeriodActive,
} from "@/lib/devices/settings";
import { shouldBootstrapAutoApprove } from "@/lib/devices/bootstrap";

type AnyClient = SupabaseClient<Database>;

export type MobilePlatform = "ios" | "android";

export const MAX_INTERNAL_PHONE_DEVICES = 2;

const CLIENT_ROLES = new Set(["client", "client_viewer"]);

export function isInternalMobileUser(roleNames: string[]): boolean {
  const roles = normalizeRoleNames(roleNames);
  if (roles.length === 0) return true;
  return !roles.every((r) => CLIENT_ROLES.has(r));
}

/** Empty / missing → null (notifications denied until granted). */
export function normalizeOptionalPushToken(
  raw: string | null | undefined
): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  if (trimmed.length < 8) return null;
  return trimmed;
}

export type RegisterMobileDeviceInput = {
  organizationId: string;
  userId: string;
  roles: string[];
  isAdmin: boolean;
  /** Null when notifications are denied; can be set on a later register. */
  pushToken: string | null;
  platform: MobilePlatform;
  appVersion: string;
  deviceName?: string;
  os?: string;
  ip?: string | null;
  location?: string | null;
  /** Existing X-Device-Token plaintext — update that row instead of inserting. */
  existingDeviceToken?: string | null;
};

export type RegisterMobileDeviceResult =
  | {
      ok: true;
      deviceId: string;
      status: string;
      deviceToken: string;
      existing: boolean;
      enforcementActive: boolean;
    }
  | { ok: false; status: number; error: string; code?: string };

type DeviceRow = {
  id: string;
  status: string;
  platform: string | null;
  push_token: string | null;
  user_id: string;
};

/**
 * Clear `push_token` on every trusted_devices row that holds it
 * (any user, any status including revoked), optionally keeping one device.
 * Prevents another user's (or a stale revoked) row from receiving pushes.
 */
export async function clearPushTokenFromAll(
  admin: AnyClient,
  pushToken: string,
  exceptDeviceId?: string | null
): Promise<void> {
  let q = admin
    .from("trusted_devices")
    .update({ push_token: null } as never)
    .eq("push_token", pushToken);
  if (exceptDeviceId) {
    q = q.neq("id", exceptDeviceId);
  }
  const { error } = await q;
  if (error) {
    console.error("[mobile/devices] clearPushTokenFromAll:", error.message);
  }
}

/** Count approved phone devices (ios/android) for the max-2 internal limit. */
export async function countApprovedPhones(
  admin: AnyClient,
  userId: string
): Promise<number> {
  const { count, error } = await admin
    .from("trusted_devices")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("status", "approved")
    .in("platform", ["ios", "android"]);
  if (error) {
    console.error("[mobile/devices] countApprovedPhones:", error.message);
    return 0;
  }
  return count ?? 0;
}

async function findDeviceByTokenHash(
  admin: AnyClient,
  userId: string,
  deviceTokenPlain: string
): Promise<DeviceRow | null> {
  const tokenHash = hashDeviceToken(deviceTokenPlain);
  const { data } = await admin
    .from("trusted_devices")
    .select("id, status, platform, push_token, user_id")
    .eq("user_id", userId)
    .eq("token_hash", tokenHash)
    .maybeSingle();
  return (data as DeviceRow | null) ?? null;
}

async function findActiveByPushTokenForUser(
  admin: AnyClient,
  userId: string,
  pushToken: string
): Promise<DeviceRow | null> {
  const { data } = await admin
    .from("trusted_devices")
    .select("id, status, platform, push_token, user_id")
    .eq("user_id", userId)
    .eq("push_token", pushToken)
    .in("status", ["pending", "approved"])
    .maybeSingle();
  return (data as DeviceRow | null) ?? null;
}

async function refreshDeviceRow(
  admin: AnyClient,
  existing: DeviceRow,
  input: RegisterMobileDeviceInput,
  pushToken: string | null,
  enforcementActive: boolean
): Promise<RegisterMobileDeviceResult> {
  if (pushToken) {
    await clearPushTokenFromAll(admin, pushToken, existing.id);
  }

  const now = new Date().toISOString();
  const deviceToken = generateDeviceToken();
  const tokenHash = hashDeviceToken(deviceToken);
  const appVersion = input.appVersion.trim();

  const { error } = await admin
    .from("trusted_devices")
    .update({
      platform: input.platform,
      app_version: appVersion,
      device_name: input.deviceName?.trim() || undefined,
      os: input.os ?? undefined,
      last_seen_at: now,
      token_hash: tokenHash,
      push_token: pushToken,
    } as never)
    .eq("id", existing.id)
    .eq("user_id", input.userId);

  if (error) {
    console.error("[mobile/devices] refresh failed:", error.message);
    return { ok: false, status: 500, error: "Failed to update device" };
  }

  return {
    ok: true,
    deviceId: existing.id,
    status: existing.status,
    deviceToken,
    existing: true,
    enforcementActive,
  };
}

export async function registerMobileDevice(
  admin: AnyClient,
  userClient: AnyClient,
  input: RegisterMobileDeviceInput
): Promise<RegisterMobileDeviceResult> {
  if (input.platform !== "ios" && input.platform !== "android") {
    return {
      ok: false,
      status: 400,
      error: "platform must be ios or android",
      code: "PLATFORM_INVALID",
    };
  }
  const appVersion = input.appVersion.trim();
  if (!appVersion) {
    return {
      ok: false,
      status: 400,
      error: "app_version required",
      code: "APP_VERSION_REQUIRED",
    };
  }

  // Reject obviously bad non-empty tokens; empty/missing is allowed (null).
  const rawPush = (input.pushToken ?? "").trim();
  if (rawPush && rawPush.length < 8) {
    return {
      ok: false,
      status: 400,
      error: "push_token invalid",
      code: "PUSH_TOKEN_INVALID",
    };
  }
  const pushToken = normalizeOptionalPushToken(input.pushToken);

  const settings = await getOrgDeviceSettings(userClient, input.organizationId);
  const enforcementActive = isDeviceEnforcementActive(settings);
  const inGrace = isDeviceGracePeriodActive(settings);
  const bootstrap = await shouldBootstrapAutoApprove(admin, {
    organizationId: input.organizationId,
    userId: input.userId,
    isAdmin: input.isAdmin,
  });
  const autoApprove = !enforcementActive || inGrace || bootstrap;

  // Prefer updating the caller's existing device (X-Device-Token) when present.
  if (input.existingDeviceToken?.trim()) {
    const byHeader = await findDeviceByTokenHash(
      admin,
      input.userId,
      input.existingDeviceToken.trim()
    );
    if (byHeader && byHeader.status !== "revoked") {
      return refreshDeviceRow(
        admin,
        byHeader,
        input,
        pushToken,
        enforcementActive
      );
    }
  }

  // Same active push token already on this user → refresh.
  if (pushToken) {
    const existingByPush = await findActiveByPushTokenForUser(
      admin,
      input.userId,
      pushToken
    );
    if (existingByPush) {
      return refreshDeviceRow(
        admin,
        existingByPush,
        input,
        pushToken,
        enforcementActive
      );
    }
    // Drop the token from every other row (other users + revoked) before insert.
    await clearPushTokenFromAll(admin, pushToken);
  }

  if (isInternalMobileUser(input.roles)) {
    const phones = await countApprovedPhones(admin, input.userId);
    if (phones >= MAX_INTERNAL_PHONE_DEVICES) {
      return {
        ok: false,
        status: 403,
        error: `Maximum ${MAX_INTERNAL_PHONE_DEVICES} active phones. Revoke one in admin or ask your TL.`,
        code: "DEVICE_LIMIT",
      };
    }
  }

  const deviceToken = generateDeviceToken();
  const tokenHash = hashDeviceToken(deviceToken);
  const now = new Date().toISOString();
  const status = autoApprove ? "approved" : "pending";

  const insertOnce = async () =>
    admin
      .from("trusted_devices")
      .insert({
        organization_id: input.organizationId,
        user_id: input.userId,
        token_hash: tokenHash,
        device_name: input.deviceName?.trim() || `${input.platform} app`,
        browser: "mobile-app",
        os: input.os ?? input.platform,
        ip_at_registration: input.ip ?? null,
        location_approx: input.location ?? null,
        status,
        approved_by: bootstrap ? input.userId : null,
        approved_at: autoApprove ? now : null,
        last_seen_at: now,
        created_at: now,
        push_token: pushToken,
        platform: input.platform,
        app_version: appVersion,
      } as never)
      .select("id, status")
      .single();

  let { data: inserted, error } = await insertOnce();

  // Race on unique active push_token: clear again and retry once — never 409.
  if (
    error?.message?.includes("idx_trusted_devices_push_token") &&
    pushToken
  ) {
    await clearPushTokenFromAll(admin, pushToken);
    ({ data: inserted, error } = await insertOnce());
  }

  if (error || !inserted) {
    console.error("[mobile/devices] insert failed:", error?.message);
    return { ok: false, status: 500, error: "Failed to register device" };
  }

  const row = inserted as { id: string; status: string };
  return {
    ok: true,
    deviceId: row.id,
    status: row.status,
    deviceToken,
    existing: false,
    enforcementActive,
  };
}

/**
 * Clear push_token on the caller's device identified by X-Device-Token.
 * Used on sign-out so this phone stops receiving that user's pushes.
 */
export async function unregisterPushForDevice(
  admin: AnyClient,
  args: { userId: string; deviceTokenPlain: string }
): Promise<
  | { ok: true; deviceId: string }
  | { ok: false; status: number; error: string; code?: string }
> {
  const token = args.deviceTokenPlain.trim();
  if (!token) {
    return {
      ok: false,
      status: 400,
      error: "X-Device-Token required",
      code: "DEVICE_TOKEN_REQUIRED",
    };
  }

  const row = await findDeviceByTokenHash(admin, args.userId, token);
  if (!row) {
    return {
      ok: false,
      status: 404,
      error: "Device not found",
      code: "DEVICE_NOT_FOUND",
    };
  }

  const { error } = await admin
    .from("trusted_devices")
    .update({ push_token: null } as never)
    .eq("id", row.id)
    .eq("user_id", args.userId);

  if (error) {
    console.error("[mobile/devices] unregister-push:", error.message);
    return { ok: false, status: 500, error: "Failed to clear push token" };
  }

  return { ok: true, deviceId: row.id };
}
