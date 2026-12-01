import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAdminClientSafe, ADMIN_NOT_CONFIGURED_MESSAGE } from "@/lib/supabase/admin";
import { fetchUserRoleNames } from "@/lib/auth/server-roles";
import { isCampaignTeamLeaderRole } from "@/lib/auth/tl-access";
import { isSeniorTeamLeaderRole } from "@/lib/auth/stl-access";
import { isUserAssignedToCampaignAsTeamLeader } from "@/lib/campaign/team-leader-assignments";
import { isUserAssignedToCampaignAsSTL } from "@/lib/campaign/stl-assignments";
import { getActorLabel, logLeadStatusEvents } from "@/lib/lead-activity-log";
import { resolvePrimaryAuditRole } from "@/lib/audit/actor-role";

export async function POST(
  _request: Request,
  { params }: { params: { id: string } }
) {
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
    const canDeleteAsTL = roleNames.some(isCampaignTeamLeaderRole);
    const canDeleteAsSTL = roleNames.some(isSeniorTeamLeaderRole);
    if (!canDeleteAsTL && !canDeleteAsSTL) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { data: profile } = await supabase
      .from("users")
      .select("organization_id")
      .eq("id", user.id)
      .single();
    const organizationId = (profile as { organization_id: string | null } | null)
      ?.organization_id;
    if (!organizationId) {
      return NextResponse.json({ error: "No organization" }, { status: 400 });
    }

    const admin = getAdminClientSafe();
    if (!admin) {
      return NextResponse.json({ error: ADMIN_NOT_CONFIGURED_MESSAGE }, { status: 503 });
    }

    const { data: lead } = await admin
      .from("leads")
      .select("id, campaign_id, organization_id")
      .eq("id", params.id)
      .eq("organization_id", organizationId)
      .eq("lead_is_mark_as_deleted", false)
      .maybeSingle();
    if (!lead) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }
    const leadRow = lead as { id: string; campaign_id: string; organization_id: string };

    const { data: campaign } = await admin
      .from("campaigns")
      .select("id, assigned_team_leader_id, assigned_stl_id")
      .eq("id", leadRow.campaign_id)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (!campaign) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }
    const campaignRow = campaign as {
      id: string;
      assigned_team_leader_id: string | null;
      assigned_stl_id: string | null;
    };

    const assignedAsTL = canDeleteAsTL && await isUserAssignedToCampaignAsTeamLeader(
      admin,
      campaignRow.id,
      user.id,
      campaignRow.assigned_team_leader_id
    );
    const assignedAsSTL = canDeleteAsSTL && await isUserAssignedToCampaignAsSTL(
      admin,
      campaignRow.id,
      user.id,
      campaignRow.assigned_stl_id
    );
    if (!assignedAsTL && !assignedAsSTL) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }

    const { data: updated, error } = await admin
      .from("leads")
      .update({
        lead_is_mark_as_deleted: true,
        // Goes to Trash (restorable); never physically deleted.
        lead_in_trash: true,
        trashed_at: new Date().toISOString(),
        trashed_by: user.id,
        trash_removed_at: null,
        trash_removed_by: null,
      } as never)
      .eq("id", params.id)
      .eq("organization_id", organizationId)
      .eq("lead_is_mark_as_deleted", false)
      .select("id")
      .maybeSingle();
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (!updated) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }

    await logLeadStatusEvents(admin, {
      leadIds: [params.id],
      changedBy: user.id,
      actorName: await getActorLabel(supabase, user.id),
      actorRole: resolvePrimaryAuditRole(roleNames),
      before: "Active",
      after: "Moved to Trash",
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Lead soft-delete error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}