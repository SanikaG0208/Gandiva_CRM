import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createClientFromRequest } from "@/lib/supabase/request-client";
import { normalizeRoleName } from "@/lib/auth/config";
import type { User } from "@supabase/supabase-js";
import type { RequestSupabase } from "@/lib/supabase/request-client";

/**
 * Auth for device routes. Pass `request` so Bearer (mobile) works; without it,
 * behaviour stays cookie-only (existing web callers).
 */
export async function getDeviceApiUser(request?: Request) {
  let supabase: RequestSupabase;
  let user: User | null;

  if (request) {
    const ctx = await createClientFromRequest(request);
    supabase = ctx.supabase;
    user = ctx.user;
  } else {
    supabase = (await createClient()) as RequestSupabase;
    const result = await supabase.auth.getUser();
    user = result.data.user;
    if (result.error || !user) {
      return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
    }
  }

  if (!user) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }

  const [{ data: profile }, { data: roleRows }] = await Promise.all([
    supabase.from("users").select("organization_id, full_name, email").eq("id", user.id).single(),
    supabase.from("user_roles").select("roles(name)").eq("user_id", user.id),
  ]);

  const orgId = (profile as { organization_id: string | null } | null)?.organization_id;
  if (!orgId) {
    return { error: NextResponse.json({ error: "No organization" }, { status: 400 }) };
  }

  const roles = (roleRows ?? [])
    .map((r: { roles: { name: string } | null }) => normalizeRoleName(r.roles?.name))
    .filter(Boolean);
  const primaryRole = roles[0] ?? "user";
  const isAdmin = roles.includes("admin");
  const isAdminSupport = roles.includes("admin_support");
  const fullName =
    (profile as { full_name: string | null; email: string | null } | null)?.full_name?.trim() ||
    (profile as { email: string | null } | null)?.email ||
    "User";

  return {
    supabase,
    user,
    orgId,
    roles,
    primaryRole,
    isAdmin,
    isAdminSupport,
    fullName,
  };
}

export async function verifyOrgAdmin(request?: Request) {
  const ctx = await getDeviceApiUser(request);
  if ("error" in ctx && ctx.error) return { error: ctx.error };
  const c = ctx as Awaited<ReturnType<typeof getDeviceApiUser>> & { error?: undefined };
  if (!("isAdmin" in c) || (!c.isAdmin && !c.isAdminSupport)) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return c;
}

/** Lead Finder: Admin, Operations Manager, Team Leader, and Email Marketing Manager. */
export async function verifyLeadFinderAccess(request?: Request) {
  const ctx = await getDeviceApiUser(request);
  if ("error" in ctx && ctx.error) return { error: ctx.error };
  const c = ctx as Awaited<ReturnType<typeof getDeviceApiUser>> & { error?: undefined };
  const allowed =
    "roles" in c &&
    (c.isAdmin ||
      c.roles.includes("operations_manager") ||
      c.roles.includes("team_leader") ||
      c.roles.includes("tl") ||
      c.roles.includes("email_marketing_manager"));
  if (!allowed) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return c;
}
