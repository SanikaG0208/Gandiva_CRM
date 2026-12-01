import { NextResponse } from "next/server";
import { requireApi } from "@/lib/api/require-api";
import { readDeviceTokenFromRequest } from "@/lib/devices";
import { unregisterPushForDevice } from "@/lib/mobile/devices";
import { getAdminClientSafe } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * Clear push_token on the caller's device (sign-out).
 * Requires Bearer + X-Device-Token; own device only.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireApi(request, {
      scope: "org",
      requireDevice: false,
      requireMfa: false,
    });
    if (!auth.ok) return auth.response;
    const { ctx } = auth;

    const deviceToken = readDeviceTokenFromRequest(request);
    if (!deviceToken) {
      return NextResponse.json(
        { error: "X-Device-Token required", code: "DEVICE_TOKEN_REQUIRED" },
        { status: 400 }
      );
    }

    const admin = getAdminClientSafe();
    if (!admin) {
      return NextResponse.json({ error: "Service unavailable" }, { status: 503 });
    }

    const result = await unregisterPushForDevice(admin, {
      userId: ctx.user.id,
      deviceTokenPlain: deviceToken,
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, code: result.code },
        { status: result.status }
      );
    }

    return NextResponse.json({ ok: true, deviceId: result.deviceId });
  } catch (err) {
    console.error("[mobile/devices/unregister-push] error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
