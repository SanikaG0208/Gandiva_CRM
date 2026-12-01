import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { fetchUserRoleNames } from "@/lib/auth/server-roles";
import { getAdminClientSafe } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Salespeople (sm_agent users in the caller's org) for the Lead Owner dropdown. */
export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const roleNames = await fetchUserRoleNames(supabase, user.id);
    if (!roleNames.includes("sm_agent") && !roleNames.includes("sm_marketing") && !roleNames.includes("admin")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = getAdminClientSafe();
    if (!admin) {
      return NextResponse.json({ error: "Server not configured" }, { status: 500 });
    }

    const { data: me } = await supabase.from("users").select("organization_id").eq("id", user.id).single();
    const organizationId = (me as { organization_id: string } | null)?.organization_id;
    if (!organizationId) {
      return NextResponse.json({ agents: [] });
    }

    const { data: roleRows } = await admin.from("roles").select("id, name");
    const agentRoleIds = ((roleRows ?? []) as { id: string; name: string }[])
      .filter((r) => r.name.toLowerCase().replace(/\s+/g, "_") === "sm_agent")
      .map((r) => r.id);
    if (agentRoleIds.length === 0) {
      return NextResponse.json({ agents: [] });
    }

    const { data: links } = await admin.from("user_roles").select("user_id").in("role_id", agentRoleIds);
    const userIds = ((links ?? []) as { user_id: string }[]).map((l) => l.user_id);
    if (userIds.length === 0) {
      return NextResponse.json({ agents: [] });
    }

    const { data: users, error } = await admin
      .from("users")
      .select("id, full_name, email")
      .eq("organization_id", organizationId)
      .in("id", userIds)
      .order("full_name", { ascending: true });
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      agents: ((users ?? []) as { id: string; full_name: string | null; email: string }[]).map((u) => ({
        id: u.id,
        name: u.full_name || u.email,
      })),
    });
  } catch (err) {
    console.error("List sm-agent agents error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
