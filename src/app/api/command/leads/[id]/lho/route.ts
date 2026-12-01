import { NextResponse } from "next/server";
import { requireApi } from "@/lib/api/require-api";
import { getAdminClientSafe, ADMIN_NOT_CONFIGURED_MESSAGE } from "@/lib/supabase/admin";
import { hasCommandRole } from "@/lib/command/rules-engine";
import { getRoleNames, getProfile } from "@/lib/command/db";
import {
  applyClientViewerLeadScope,
  buildClientViewerCampaignScope,
  clientViewerUsesClientIdJoin,
} from "@/lib/command/client-viewer-scope";
import { listLhoFilesForLead } from "@/lib/lead-assets";

export const dynamic = "force-dynamic";

type LeadRecord = {
  id: string;
  campaign_id: string;
  organization_id: string;
};

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const admin = getAdminClientSafe();
    if (!admin) {
      return NextResponse.json(
        { error: ADMIN_NOT_CONFIGURED_MESSAGE },
        { status: 503 }
      );
    }

    const auth = await requireApi(request, { scope: "org" });
    if (!auth.ok) return auth.response;
    const { supabase, user } = auth.ctx;

    const userRoles = await getRoleNames(supabase, user.id);
    if (!hasCommandRole(userRoles) && !userRoles.includes("client_viewer")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const profile = await getProfile(supabase, user.id);
    const orgId = profile?.organization_id;
    if (!orgId) {
      return NextResponse.json({ error: "No organization" }, { status: 400 });
    }

    const { id: leadId } = await params;
    if (!leadId) {
      return NextResponse.json({ error: "Lead ID required" }, { status: 400 });
    }

    const isClientViewer = userRoles.includes("client_viewer");
    const scope = isClientViewer
      ? buildClientViewerCampaignScope(user.email, profile?.client_id ?? null)
      : null;
    const useClientJoin = !!scope && clientViewerUsesClientIdJoin(scope);

    let leadQuery = supabase
      .from("leads")
      .select(
        useClientJoin
          ? "id, campaign_id, organization_id, campaigns!inner(client_id)"
          : "id, campaign_id, organization_id, campaigns(client_id)"
      )
      .eq("id", leadId)
      .eq("lead_is_mark_as_deleted", false);

    if (scope) {
      leadQuery = applyClientViewerLeadScope(leadQuery, scope, {
        joinOnCampaigns: useClientJoin,
      });
    }

    const { data: leadRaw, error: leadError } = await leadQuery.single();

    if (leadError || !leadRaw) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }

    const lead = leadRaw as LeadRecord & { organization_id: string };
    if (lead.organization_id !== orgId) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }

    const files = await listLhoFilesForLead(admin, admin, orgId, lead);
    return NextResponse.json({ files });
  } catch (err) {
    console.error("Command LHO GET error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
