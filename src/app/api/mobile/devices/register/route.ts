import { NextResponse } from "next/server";
import { requireApi } from "@/lib/api/require-api";
import { getAdminClientSafe } from "@/lib/supabase/admin";
import {
  registerMobileDevice,
  type MobilePlatform,
} from "@/lib/mobile/devices";
import {
  approximateLocationFromHeaders,
  getRequestMeta,
  readDeviceTokenFromRequest,
} from "@/lib/devices";

export const dynamic = "force-dynamic";

type Body = {
  push_token?: string | null;
  platform?: string;
  app_version?: string;
  device_name?: string;
  os?: string;
  model?: string;
};

/**
 * Mobile device + optional Expo push token register (R2a).
 * Does not require an approved device yet (this call creates it).
 * Returns deviceToken once for subsequent X-Device-Token headers.
 *
 * push_token is optional (notifications denied). Send it later on the same
 * device via X-Device-Token to attach/update. Same token on another user is
 * claimed (cleared from the old row) — never 409.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireApi(request, {
      scope: "org",
      requireDevice: false,
    });
    if (!auth.ok) return auth.response;
    const { ctx } = auth;

    const admin = getAdminClientSafe();
    if (!admin) {
      return NextResponse.json({ error: "Service unavailable" }, { status: 503 });
    }

    const body = (await request.json()) as Body;
    const platform = (body.platform ?? "").trim().toLowerCase() as MobilePlatform;
    const deviceName =
      body.device_name?.trim() ||
      (body.model?.trim() ? `${body.model.trim()} (${platform})` : undefined);

    const { ip } = getRequestMeta(request);
    const location = approximateLocationFromHeaders(request.headers);
    const existingDeviceToken = readDeviceTokenFromRequest(request) ?? null;

    const result = await registerMobileDevice(admin, ctx.supabase, {
      organizationId: ctx.orgId,
      userId: ctx.user.id,
      roles: ctx.roles,
      isAdmin: ctx.roles.includes("admin"),
      pushToken:
        body.push_token === undefined || body.push_token === null
          ? null
          : String(body.push_token),
      platform,
      appVersion: body.app_version ?? "",
      deviceName,
      os: body.os?.trim() || body.model?.trim() || platform,
      ip,
      location,
      existingDeviceToken,
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, code: result.code },
        { status: result.status }
      );
    }

    return NextResponse.json({
      ok: true,
      deviceId: result.deviceId,
      status: result.status,
      deviceToken: result.deviceToken,
      existing: result.existing,
      enforcementActive: result.enforcementActive,
    });
  } catch (err) {
    console.error("[mobile/devices/register] error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
