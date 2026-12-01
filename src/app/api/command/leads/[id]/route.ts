import { NextResponse, type NextRequest } from "next/server";
import { requireApi } from "@/lib/api/require-api";
import { hasCommandRole } from "@/lib/command/rules-engine";
import { getRoleNames, getProfile } from "@/lib/command/db";
import {
  buildClientViewerCampaignScope,
  applyClientViewerLeadScope,
} from "@/lib/command/client-viewer-scope";
import {
  getLeadStatusCardsClientName,
  toClientSafeLead,
} from "@/lib/command/client-lead-status-cards";

export const dynamic = "force-dynamic";

const INTERNAL_LEAD_SELECT =
  "*, campaigns(id, name, campaign_id, status, client_id, client_name, campaign_questions)";
// `!inner` so the campaigns.client_id scope filter drops the lead itself, not just the embed.
const CLIENT_LEAD_SELECT =
  "*, campaigns!inner(id, name, campaign_id, status, client_id, client_name, campaign_questions)";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const gate = await requireApi(request, { scope: "org" });
  if (!gate.ok) return gate.response;
  const { supabase, user } = gate.ctx;

  const userRoles = await getRoleNames(supabase, user.id);
  if (!hasCommandRole(userRoles) && !userRoles.includes("client_viewer")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const profile = await getProfile(supabase, user.id);
  const isClientViewer = userRoles.includes("client_viewer");

  // Internal command roles keep the full row; client_viewer is scoped + allowlisted (S-02).
  if (!isClientViewer) {
    const { data: lead, error } = await supabase
      .from("leads")
      .select(INTERNAL_LEAD_SELECT)
      .eq("id", id)
      .eq("lead_is_mark_as_deleted", false)
      .single();
    if (error) return NextResponse.json({ error: error.message }, { status: 404 });
    return NextResponse.json({ lead });
  }

  const orgId = profile?.organization_id;
  if (!orgId) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // Same gate as list (`GET /api/command/leads`): allLeadsView ⇒ non-delivered in scope OK.
  const allLeadsView =
    (await getLeadStatusCardsClientName(supabase, profile?.client_id)) !== null;

  const scope = buildClientViewerCampaignScope(user.email, profile?.client_id ?? null);
  let query = supabase
    .from("leads")
    .select(CLIENT_LEAD_SELECT)
    .eq("id", id)
    .eq("organization_id", orgId)
    .eq("lead_is_mark_as_deleted", false);
  if (!allLeadsView) {
    query = query.eq("delivery_status", "delivered");
  }
  query = applyClientViewerLeadScope(query, scope, { joinOnCampaigns: true });

  const { data: lead, error } = await query.single();

  // Generic body: never leak DB error text or whether the lead exists out of scope.
  if (error || !lead) return NextResponse.json({ error: "Not found" }, { status: 404 });

  return NextResponse.json({ lead: toClientSafeLead(lead as unknown as Record<string, unknown>) });
}
