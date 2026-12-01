import { NextResponse } from "next/server";
import { requireApi } from "@/lib/api/require-api";
import { getAdminClientSafe } from "@/lib/supabase/admin";
import { getProfile, getRoleNames } from "@/lib/command/db";
import { getClientViewerCampaignIds } from "@/lib/command/client-viewer-scope";
import { getLeadStatusCardsClientName } from "@/lib/command/client-lead-status-cards";
import { FOURCASTPLUS_CLIENT_DISPOSITION_VALUES } from "@/lib/fourcastplus";

export const dynamic = "force-dynamic";

/**
 * Sets (or clears) the client's own disposition on one lead. Only a client_viewer
 * of a client with disposition cards (4castplus) may call it, and only for a lead
 * in one of their own campaigns. The write uses the service role because client
 * viewers have no update access to leads; everything is checked here first.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const gate = await requireApi(request, { scope: "org" });
    if (!gate.ok) return gate.response;
    const { supabase, user } = gate.ctx;

    const roles = await getRoleNames(supabase, user.id);
    if (!roles.includes("client_viewer")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const profile = await getProfile(supabase, user.id);
    const orgId = profile?.organization_id ?? "";
    if (!orgId || !profile?.client_id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (!(await getLeadStatusCardsClientName(supabase, profile.client_id))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = (await request.json().catch(() => null)) as { client_disposition?: unknown } | null;
    const raw = body?.client_disposition;
    const value = typeof raw === "string" && raw.trim() ? raw.trim() : null;
    if (value !== null && !FOURCASTPLUS_CLIENT_DISPOSITION_VALUES.includes(value)) {
      return NextResponse.json({ error: "Invalid disposition" }, { status: 400 });
    }

    const campaignIds = await getClientViewerCampaignIds(supabase, orgId, profile.client_id, user.email);
    const admin = getAdminClientSafe();
    if (!admin) return NextResponse.json({ error: "Service unavailable" }, { status: 503 });

    const { data: lead } = await admin
      .from("leads")
      .select("id, campaign_id")
      .eq("id", id)
      .eq("organization_id", orgId)
      .eq("lead_is_mark_as_deleted", false)
      .maybeSingle();
    const leadRow = lead as { id: string; campaign_id: string } | null;
    if (!leadRow || !campaignIds.includes(leadRow.campaign_id)) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }

    const { error } = await admin
      .from("leads")
      .update({
        client_disposition: value,
        client_disposition_at: value ? new Date().toISOString() : null,
        client_disposition_by: value ? user.id : null,
      } as never)
      .eq("id", id);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ client_disposition: value });
  } catch (err) {
    console.error("Client disposition error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
