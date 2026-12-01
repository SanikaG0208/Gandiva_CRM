import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAdminClientSafe } from "@/lib/supabase/admin";
import { getRoleNames } from "@/lib/command/db";
import { LEAD_ACTIVITY_LOG_VIEWER_ROLES } from "@/lib/lead-activity-roles";

export const dynamic = "force-dynamic";

interface HistoryRow {
  id: string;
  created_at: string;
  changed_by: string;
  metadata: {
    source?: string;
    actor_name?: string;
    actor_role?: string;
    file_name?: string | null;
    changes?: { field: string; label: string; before: string; after: string }[];
  } | null;
}

/**
 * A lead's activity log: who changed which field from what to what, newest first.
 * Only admin, TL, STL, QA, QA TL, MIS and MIS TL may read it, and only for a lead they can open
 * (row-level security on `leads` decides that).
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const roles = await getRoleNames(supabase, user.id);
    if (!roles.some((r) => (LEAD_ACTIVITY_LOG_VIEWER_ROLES as readonly string[]).includes(r))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // The caller must be able to open this lead. Some of these roles (QA TL, admin) read leads through the
    // service client because row-level security hides them from their own session, so check the lead
    // belongs to the caller's organization instead of relying on RLS alone.
    const reader = getAdminClientSafe() ?? supabase;
    const { data: profile } = await supabase
      .from("users")
      .select("organization_id")
      .eq("id", user.id)
      .maybeSingle();
    const orgId = (profile as { organization_id: string | null } | null)?.organization_id;
    const { data: lead } = await reader
      .from("leads")
      .select("id, organization_id")
      .eq("id", id)
      .maybeSingle();
    const leadOrg = (lead as { organization_id: string | null } | null)?.organization_id;
    if (!lead || !orgId || (leadOrg && leadOrg !== orgId)) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }

    const limit = Math.min(200, Math.max(1, parseInt(request.nextUrl.searchParams.get("limit") ?? "100", 10) || 100));
    const { data, error } = await reader
      .from("lead_history")
      .select("id, created_at, changed_by, metadata")
      .eq("lead_id", id)
      .eq("change_type", "lead_edit")
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const entries = ((data ?? []) as unknown as HistoryRow[]).map((row) => ({
      id: row.id,
      created_at: row.created_at,
      actor_name: row.metadata?.actor_name || "Unknown user",
      actor_role: row.metadata?.actor_role || null,
      source: row.metadata?.source === "bulk_import" ? "bulk_import" : "form",
      file_name: row.metadata?.file_name ?? null,
      changes: row.metadata?.changes ?? [],
    }));

    return NextResponse.json({ entries });
  } catch (err) {
    console.error("Lead activity log error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
