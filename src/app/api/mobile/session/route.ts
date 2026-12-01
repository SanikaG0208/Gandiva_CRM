import { NextResponse } from "next/server";
import { requireApi } from "@/lib/api/require-api";
import { REQUIRE_API_LOGIN_FLOW } from "@/lib/api/require-api-gates";

export const dynamic = "force-dynamic";

/**
 * Minimal mobile session probe — login-flow (no MFA/device).
 * Returns roles + is_active so the app can drop direct reads of users/user_roles.
 */
export async function GET(request: Request) {
  try {
    const result = await requireApi(request, { scope: "org", ...REQUIRE_API_LOGIN_FLOW });
    if (!result.ok) return result.response;
    const { ctx } = result;

    return NextResponse.json({
      ok: true,
      is_active: ctx.isActive,
      auth_mode: ctx.authMode,
      user: {
        id: ctx.user.id,
        email: ctx.user.email ?? null,
      },
      roles: ctx.roles,
      organization_id: ctx.orgId,
      client_id: ctx.scope.clientId,
    });
  } catch (err) {
    console.error("[mobile/session] error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
