import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  canAssignCampaignTeamLeader,
  hasOrgWideCampaignAccess,
} from "@/lib/auth/tl-access";
import { createNotification } from "@/lib/notifications";
import { fetchUserRoleNames } from "@/lib/auth/server-roles";
import { logAudit } from "@/lib/audit/log";
import { resolvePrimaryAuditRole } from "@/lib/audit/actor-role";
import { resolveUserDisplayNames } from "@/lib/campaign/team-leader-display";
import { enrichLeadsWithCreatorNames } from "@/lib/lead-display-names";
import {
  campaignQuestionsToDbValue,
  normalizeCampaignQuestions,
} from "@/lib/campaign-questions";
import { normalizeRevenueSize } from "@/lib/campaign/revenue-size";
import { createCampaignLog } from "@/lib/campaign-logs";
import {
  coerceNumber,
  summarizePacing,
  validatePacingInput,
  type CycleSummaryRow,
} from "@/lib/campaign/pacing";
import { syncCampaignPacing, todayInIst } from "@/lib/campaign/pacing-sync";
import { getAdminClientSafe } from "@/lib/supabase/admin";
import {
  fetchCampaignTeamLeaderAssignments,
  formatTeamLeaderAssignmentLabel,
  isUserAssignedToCampaignAsTeamLeader,
  normalizeTeamLeaderAssignments,
  syncCampaignTeamLeaderAssignments,
} from "@/lib/campaign/team-leader-assignments";
import {
  fetchCampaignSTLAssignments,
  formatSTLAssignmentLabel,
  normalizeSTLAssignments,
} from "@/lib/campaign/stl-assignments";
import { buildPaginationMeta, parseListPagination } from "@/lib/api-pagination";
import {
  enrichCampaignAllocationFields,
  MIS_DELIVERED_ACHIEVED_OPTIONS,
} from "@/lib/campaign-allocation";
import { aggregateTlLeadCountsByCampaign } from "@/lib/tl/dashboard-leads";
import {
  fetchAllTlLeadsForCampaigns,
  fetchTlLeadsPageForCampaigns,
  TL_LEADS_LIST_SELECT,
} from "@/lib/tl/leads-list";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: profile } = await supabase
      .from("users")
      .select("organization_id")
      .eq("id", user.id)
      .single();

    const orgId = (profile as { organization_id: string | null } | null)?.organization_id;
    if (!orgId) {
      return NextResponse.json({ error: "No organization" }, { status: 400 });
    }

    const { id: campaignId } = await params;
    if (!campaignId) {
      return NextResponse.json({ error: "Campaign ID required" }, { status: 400 });
    }

    const { data: campaign, error: campaignError } = await supabase
      .from("campaigns")
      .select("id, campaign_id, campaign_code, client_id, name, client_name, description, industry, geography, target_designation, lead_type, status, start_date, end_date, cpl, revenue, booked, total_allocation, post_qa, achieved, pending_allocation, weekly_call, weekly_report, additional_comments, assigned_team_leader_id, assigned_stl_id, employee_size, revenue_size, abm, seniority, job_function, creatives_url, lead_aggregated, campaign_questions, created_at, pacing_batch_count, pacing_interval_days, pacing_start_date, pacing_recurring, total_allocation")
      .eq("id", campaignId)
      .eq("organization_id", orgId)
      .single();

    if (campaignError || !campaign) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
    }

    const roleNames = await fetchUserRoleNames(supabase, user.id);
    const camp = campaign as { assigned_team_leader_id?: string | null; [k: string]: unknown };
    const tlAssigned = await isUserAssignedToCampaignAsTeamLeader(
      supabase,
      campaignId,
      user.id,
      camp.assigned_team_leader_id ?? null
    );
    if (!hasOrgWideCampaignAccess(roleNames) && !tlAssigned) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
    }

    let team_leader_assignments = await fetchCampaignTeamLeaderAssignments(
      supabase,
      campaignId,
      camp.assigned_team_leader_id ?? null
    );
    const legacyTlId = camp.assigned_team_leader_id ?? null;
    if (legacyTlId && !team_leader_assignments.some((a) => a.team_leader_id === legacyTlId)) {
      const legacyNames = await resolveUserDisplayNames(supabase, [legacyTlId]);
      team_leader_assignments = [
        ...team_leader_assignments,
        {
          team_leader_id: legacyTlId,
          team_leader_name: legacyNames[legacyTlId] ?? null,
        },
      ];
    }
    team_leader_assignments = normalizeTeamLeaderAssignments(team_leader_assignments, {
      assigned_team_leader_id: legacyTlId,
    });
    const assigned_team_leader_name = formatTeamLeaderAssignmentLabel(team_leader_assignments);

    // Additive: STL assignments, so the shared "Assign Team Leaders" modal can also
    // show/manage STLs assigned to this campaign, alongside actual Team Leaders.
    const legacyStlId = (camp as { assigned_stl_id?: string | null }).assigned_stl_id ?? null;
    let stl_assignments = await fetchCampaignSTLAssignments(supabase, campaignId, legacyStlId);
    stl_assignments = normalizeSTLAssignments(stl_assignments, { assigned_stl_id: legacyStlId });
    const assigned_stl_name = formatSTLAssignmentLabel(stl_assignments);

    const campaignWithTlName = {
      ...(campaign as Record<string, unknown>),
      assigned_team_leader_name,
      team_leader_assignments,
      assigned_stl_name,
      stl_assignments,
    };

    const sp = new URL(request.url).searchParams;
    const exportAll = sp.get("export") === "all";
    const searchRaw = sp.get("q")?.trim() || "";
    const dateFrom = sp.get("date_from")?.trim() || undefined;
    const dateTo = sp.get("date_to")?.trim() || undefined;
    const { page: leadsPage, limit: leadsLimit, offset: leadsOffset } = parseListPagination(sp);

    let leadsList: Record<string, unknown>[] = [];
    let leadsTotal = 0;

    const [leadsFetchRes, assignmentsRes, filesRes] = await Promise.all([
      exportAll
        ? fetchAllTlLeadsForCampaigns(supabase, {
            campaignIds: [campaignId],
            search: searchRaw || undefined,
            dateFrom,
            dateTo,
            select: TL_LEADS_LIST_SELECT,
          }).then(({ rows, total }) => ({ rows, total, error: null as { message: string } | null }))
        : fetchTlLeadsPageForCampaigns(supabase, {
            campaignIds: [campaignId],
            offset: leadsOffset,
            limit: leadsLimit,
            search: searchRaw || undefined,
            dateFrom,
            dateTo,
            select: TL_LEADS_LIST_SELECT,
          }).then(({ rows, total }) => ({ rows, total, error: null as { message: string } | null }))
            .catch((err: Error) => ({
              rows: [] as Record<string, unknown>[],
              total: 0,
              error: { message: err.message },
            })),
      supabase
        .from("campaign_assignments")
        .select("id, agent_id, assigned_by, assigned_at, is_active")
        .eq("campaign_id", campaignId)
        .eq("is_active", true),
      supabase
        .from("campaign_files")
        .select("id, file_name, file_path, file_size, mime_type, created_at")
        .eq("campaign_id", campaignId)
        .order("created_at", { ascending: false }),
    ]);

    if (leadsFetchRes.error) {
      return NextResponse.json({ error: leadsFetchRes.error.message }, { status: 500 });
    }
    leadsList = leadsFetchRes.rows;
    leadsTotal = leadsFetchRes.total;

    if (assignmentsRes.error) {
      return NextResponse.json({ error: assignmentsRes.error.message }, { status: 500 });
    }
    const fileRows = filesRes.error ? [] : (filesRes.data ?? []);

    type AssignmentRow = { id: string; agent_id: string; assigned_by: string | null; assigned_at: string; is_active: boolean };
    const assignments = (assignmentsRes.data ?? []) as AssignmentRow[];
    const agentIds = [...new Set(assignments.map((a) => a.agent_id))];
    let agentNames: Record<string, string> = {};
    if (agentIds.length > 0) {
      const { data: agentUsers } = await supabase
        .from("users")
        .select("id, full_name, email")
        .in("id", agentIds);
      ((agentUsers ?? []) as { id: string; full_name: string | null; email: string | null }[]).forEach((u) => {
        agentNames[u.id] = u.full_name || u.email || "Unknown";
      });
    }

    const assignmentsWithNames = assignments.map((a) => ({
      ...a,
      agent_name: agentNames[a.agent_id] || "Unknown",
    }));

    // Voice recordings load lazily via POST /api/leads/voice-recordings.
    const leadsWithRecordings = await enrichLeadsWithCreatorNames(supabase, leadsList, orgId);

    type FileRow = { id: string; file_name: string; file_path: string; file_size: number | null; mime_type: string | null; created_at: string };
    const files = fileRows as FileRow[];
    const filesWithUrls = await Promise.all(
      files.map(async (f) => {
        const { data: signed } = await supabase.storage.from("campaign-files").createSignedUrl(f.file_path, 3600);
        return {
          id: f.id,
          file_name: f.file_name,
          file_path: f.file_path,
          file_size: f.file_size,
          mime_type: f.mime_type,
          created_at: f.created_at,
          download_url: signed?.signedUrl ?? null,
        };
      })
    );

    const leadCounts = await aggregateTlLeadCountsByCampaign(supabase, orgId, [campaignId]);
    const metrics = leadCounts[campaignId] ?? { total: 0, qualified: 0, disqualified: 0, delivered: 0 };
    const campaignWithAllocation = enrichCampaignAllocationFields(
      campaignWithTlName,
      metrics,
      MIS_DELIVERED_ACHIEVED_OPTIONS
    );

    if (exportAll) {
      const exportRoleNames = await fetchUserRoleNames(supabase, user.id);
      void logAudit({
        organizationId: orgId,
        actorId: user.id,
        actorRole: resolvePrimaryAuditRole(exportRoleNames),
        category: "exports",
        eventType: "lead_export",
        description: `Exported ${leadsTotal.toLocaleString()} leads (campaign detail)`,
        targetType: "campaign",
        targetId: campaignId,
        targetLabel: String(camp.name ?? campaignId),
        metadata: {
          row_count: leadsTotal,
          source: "tl_campaign_detail",
          search: searchRaw || null,
          date_from: dateFrom ?? null,
          date_to: dateTo ?? null,
        },
        request,
      });
    }

    // Lead pacing: read-only here. Editing needs the create/edit permissions, not just viewing.
    const { data: pacingRows } = await supabase
      .from("campaign_pacing_cycles")
      .select("cycle_number, period_start_date, due_date, base_batch_target, carry_forward_in, cycle_target, actual_allocated_count, carry_forward_out, cycle_status")
      .eq("campaign_id", campaignId)
      .order("cycle_number", { ascending: true });
    const pacingCycles = (pacingRows ?? []) as CycleSummaryRow[];
    const pacingSummary = summarizePacing(pacingCycles, todayInIst());
    const pacingCampaign = campaignWithAllocation as unknown as Record<string, unknown>;

    return NextResponse.json({
      campaign: campaignWithAllocation,
      pacing: {
        enabled: pacingCampaign.pacing_batch_count != null,
        batch_count: pacingCampaign.pacing_batch_count ?? null,
        interval_days: pacingCampaign.pacing_interval_days ?? null,
        start_date: pacingCampaign.pacing_start_date ?? null,
        recurring: pacingCampaign.pacing_recurring !== false,
        next_due_date: pacingSummary.nextDueDate,
        current_cycle: pacingSummary.current,
        carry_forward_balance: pacingSummary.carryForwardBalance,
        actual_allocated: pacingSummary.actualAllocated,
        cycles: pacingCycles,
      },
      leads: leadsWithRecordings,
      leads_pagination: buildPaginationMeta(
        exportAll ? 1 : leadsPage,
        exportAll ? Math.max(leadsTotal, 1) : leadsLimit,
        leadsTotal
      ),
      assignments: assignmentsWithNames,
      files: filesWithUrls,
    });
  } catch (err) {
    console.error("Fetch campaign error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: profile } = await supabase
      .from("users")
      .select("organization_id")
      .eq("id", user.id)
      .single();

    const orgId = (profile as { organization_id: string | null } | null)?.organization_id;
    if (!orgId) {
      return NextResponse.json({ error: "No organization" }, { status: 400 });
    }

    const { id: campaignId } = await params;
    if (!campaignId) {
      return NextResponse.json({ error: "Campaign ID required" }, { status: 400 });
    }

    const roleNames = await fetchUserRoleNames(supabase, user.id);
    const canAssignTl = canAssignCampaignTeamLeader(roleNames);

    const { data: existingCampaign, error: existingError } = await supabase
      .from("campaigns")
      .select("id, name, status, assigned_team_leader_id, created_by, total_allocation, pacing_batch_count, pacing_interval_days, pacing_start_date, pacing_recurring")
      .eq("id", campaignId)
      .eq("organization_id", orgId)
      .single();

    if (existingError || !existingCampaign) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
    }

    const existing = existingCampaign as {
      id: string;
      name: string;
      status: string;
      assigned_team_leader_id: string | null;
      created_by: string | null;
      total_allocation: number | null;
      pacing_batch_count: number | null;
      pacing_interval_days: number | null;
      pacing_start_date: string | null;
      pacing_recurring: boolean;
    };

    if (
      !hasOrgWideCampaignAccess(roleNames) &&
      existing.assigned_team_leader_id !== user.id
    ) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
    }

    const body = await request.json();
    const {
      name,
      campaign_id: clientCampaignIdParam,
      client_name,
      description,
      industry,
      geography,
      target_designation,
      lead_type,
      start_date,
      end_date,
      status,
      cpl,
      revenue,
      booked,
      total_allocation,
      post_qa,
      weekly_call,
      weekly_report,
      additional_comments,
      assigned_team_leader_id,
      employee_size,
      revenue_size,
      abm,
      seniority,
      job_function,
      creatives_url,
      lead_aggregated,
      campaign_questions,
      pacing_batch_count,
      pacing_interval_days,
      pacing_start_date,
      pacing_recurring,
    } = body;

    const updates: Record<string, unknown> = {};
    if (typeof name === "string") updates.name = name.trim();
    if (clientCampaignIdParam !== undefined) {
      const clientCampaignIdStr =
        typeof clientCampaignIdParam === "string" ? clientCampaignIdParam.trim() : "";
      if (clientCampaignIdStr) {
        const { data: duplicateCampaign } = await supabase
          .from("campaigns")
          .select("id")
          .eq("campaign_id", clientCampaignIdStr)
          .neq("id", campaignId)
          .maybeSingle();
        if (duplicateCampaign) {
          return NextResponse.json(
            { error: "A campaign with this Client Camp Id already exists." },
            { status: 409 }
          );
        }
        updates.campaign_id = clientCampaignIdStr;
      }
    }
    if (client_name !== undefined) updates.client_name = client_name?.trim() || null;
    if (description !== undefined) updates.description = description?.trim() || null;
    if (industry !== undefined) updates.industry = industry?.trim() || null;
    if (geography !== undefined) updates.geography = geography?.trim() || null;
    if (target_designation !== undefined) updates.target_designation = target_designation?.trim() || null;
    if (lead_type !== undefined) {
      const leadTypeStr =
        Array.isArray(lead_type) && lead_type.length
          ? lead_type
              .map((v: unknown) => (typeof v === "string" ? v.trim() : String(v).trim()))
              .filter(Boolean)
              .join(", ")
          : typeof lead_type === "string"
          ? lead_type.trim() || null
          : null;
      updates.lead_type = leadTypeStr;
    }
    if (start_date !== undefined) updates.start_date = start_date || null;
    if (end_date !== undefined) updates.end_date = end_date || null;
    if (typeof status === "string" && ["draft", "active", "paused", "completed"].includes(status)) {
      updates.status = status;
    }
    if (cpl !== undefined) updates.cpl = cpl != null ? Number(cpl) : null;
    if (revenue !== undefined) updates.revenue = revenue != null ? Number(revenue) : null;
    if (booked !== undefined) updates.booked = booked != null ? Number(booked) : null;
    if (total_allocation !== undefined) updates.total_allocation = total_allocation != null ? Number(total_allocation) : null;
    if (post_qa !== undefined) updates.post_qa = post_qa != null ? Number(post_qa) : null;
    // achieved / pending_allocation are derived from MIS-delivered leads (DB trigger + API enrichment).
    if (weekly_call !== undefined) updates.weekly_call = weekly_call?.trim() || null;
    if (weekly_report !== undefined) updates.weekly_report = weekly_report?.trim() || null;
    if (additional_comments !== undefined) updates.additional_comments = additional_comments?.trim() || null;
    if (assigned_team_leader_id !== undefined) {
      const newTlId = assigned_team_leader_id || null;
      const currentTlId = existing.assigned_team_leader_id ?? null;

      if (!canAssignTl) {
        if (newTlId !== currentTlId) {
          return NextResponse.json(
            {
              error:
                "You do not have permission to assign Team Leaders. Contact Sales or Operations Manager.",
            },
            { status: 403 }
          );
        }
      } else if (newTlId !== currentTlId) {
        const { error: syncError } = await syncCampaignTeamLeaderAssignments(supabase, {
          organizationId: orgId,
          campaignId,
          teamLeaderIds: newTlId ? [newTlId] : [],
          assignedBy: user.id,
        });
        if (syncError) {
          return NextResponse.json({ error: syncError }, { status: 500 });
        }
        updates.assigned_team_leader_id = newTlId;
      }
    }
    if (employee_size !== undefined) updates.employee_size = Array.isArray(employee_size) && employee_size.length > 0 ? employee_size.filter((v) => v && typeof v === "string").map((v) => String(v).trim()) : null;
    if (revenue_size !== undefined) updates.revenue_size = normalizeRevenueSize(revenue_size);
    if (abm !== undefined) updates.abm = abm === true || abm === "true" || abm === "yes" ? true : abm === false || abm === "false" || abm === "no" ? false : null;
    if (seniority !== undefined) updates.seniority = seniority != null && typeof seniority === "string" ? seniority.trim() || null : null;
    if (job_function !== undefined) updates.job_function = job_function != null && typeof job_function === "string" ? job_function.trim() || null : null;
    if (creatives_url !== undefined) updates.creatives_url = Array.isArray(creatives_url) && creatives_url.length > 0 ? creatives_url.filter((v) => v && typeof v === "string").map((v) => String(v).trim()).filter(Boolean) : null;
    if (lead_aggregated !== undefined) updates.lead_aggregated = lead_aggregated != null && typeof lead_aggregated === "string" ? lead_aggregated.trim() || null : null;
    if (campaign_questions !== undefined) {
      updates.campaign_questions = campaignQuestionsToDbValue(
        normalizeCampaignQuestions(campaign_questions)
      );
    }

    // Pacing. An empty batch count turns pacing off. Cycle history is kept either way.
    // Changes apply to cycles not yet created. Cycles already due keep their recorded targets.
    const pacingTouched =
      pacing_batch_count !== undefined ||
      pacing_interval_days !== undefined ||
      pacing_start_date !== undefined ||
      pacing_recurring !== undefined;
    const pacingClearing = pacing_batch_count === null || pacing_batch_count === "";
    if (pacingTouched && pacingClearing) {
      updates.pacing_batch_count = null;
      updates.pacing_interval_days = null;
      updates.pacing_start_date = null;
    } else if (pacingTouched) {
      const nextBatch = pacing_batch_count !== undefined ? coerceNumber(pacing_batch_count) : existing.pacing_batch_count;
      const nextInterval = pacing_interval_days !== undefined ? coerceNumber(pacing_interval_days) : existing.pacing_interval_days;
      const nextStart =
        pacing_start_date !== undefined
          ? typeof pacing_start_date === "string" ? pacing_start_date.trim() : null
          : existing.pacing_start_date;
      const nextTotal =
        total_allocation !== undefined
          ? total_allocation != null && total_allocation !== "" ? Number(total_allocation) : null
          : existing.total_allocation;
      const pacingErrors = validatePacingInput({
        batchCount: nextBatch,
        intervalDays: nextInterval,
        startDate: nextStart,
        totalAllocation: nextTotal,
      });
      if (pacingErrors.length) {
        return NextResponse.json({ error: pacingErrors.join(" ") }, { status: 400 });
      }
      updates.pacing_batch_count = Number(nextBatch);
      updates.pacing_interval_days = Number(nextInterval);
      updates.pacing_start_date = nextStart;
    }
    if (pacing_recurring !== undefined) updates.pacing_recurring = pacing_recurring !== false;

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: "No valid fields to update" }, { status: 400 });
    }

    const { data: campaign, error: updateError } = await supabase
      .from("campaigns")
      .update(updates as never)
      .eq("id", campaignId)
      .eq("organization_id", orgId)
      .select()
      .single();

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 });
    }
    if (!campaign) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
    }

    // Re-sync when pacing or anything that affects recurrence changed (status, total allocation).
    const pacingSyncNeeded =
      (pacingTouched && !pacingClearing) || total_allocation !== undefined || status !== undefined;
    if (pacingSyncNeeded) {
      const saved = campaign as Record<string, unknown>;
      const admin = getAdminClientSafe();
      if (saved.pacing_batch_count != null && admin) {
        try {
          await syncCampaignPacing(admin, {
            id: campaignId,
            organization_id: orgId,
            name: String(saved.name ?? existing.name),
            status: String(saved.status ?? existing.status),
            created_by: (saved.created_by as string | null) ?? existing.created_by,
            total_allocation: saved.total_allocation != null ? Number(saved.total_allocation) : null,
            pacing_batch_count: Number(saved.pacing_batch_count),
            pacing_interval_days: Number(saved.pacing_interval_days),
            pacing_start_date: String(saved.pacing_start_date),
            pacing_recurring: saved.pacing_recurring !== false,
          });
        } catch (err) {
          console.error("[tl/campaigns PATCH] pacing sync failed:", err);
        }
      }
    }

    const updated = campaign as {
      id: string;
      name?: string;
      assigned_team_leader_id?: string | null;
      [k: string]: unknown;
    };
    const team_leader_assignments = await fetchCampaignTeamLeaderAssignments(
      supabase,
      campaignId,
      updated.assigned_team_leader_id ?? null
    );
    const assigned_team_leader_name = formatTeamLeaderAssignmentLabel(team_leader_assignments);

    const newTlId = updated.assigned_team_leader_id ?? null;
    if (canAssignTl && newTlId && newTlId !== existing.assigned_team_leader_id && newTlId !== user.id) {
      void createNotification({
        title: "Campaign Assigned",
        message: `Campaign "${String(updated.name ?? existing.name)}" has been assigned to you.`,
        type: "campaign",
        sender_id: user.id,
        receiver_id: newTlId,
        reference_type: "campaign",
        reference_id: updated.id,
        organization_id: orgId,
      });
    }

    const auditRole = resolvePrimaryAuditRole(roleNames);
    const campaignLabel = String(updated.name ?? existing.name);
    const changedFields = Object.keys(updates);
    const statusChanged =
      typeof updates.status === "string" && updates.status !== existing.status;

    void createCampaignLog(supabase, {
      campaign_id: campaignId,
      action: "campaign_updated",
      message: `Campaign updated (${changedFields.join(", ") || "fields"})`,
      created_by: user.id,
    });

    if (statusChanged) {
      void logAudit({
        organizationId: orgId,
        actorId: user.id,
        actorRole: auditRole,
        category: "campaigns",
        eventType: "campaign_status_changed",
        description: `Changed campaign status from ${existing.status} to ${updates.status}`,
        targetType: "campaign",
        targetId: campaignId,
        targetLabel: campaignLabel,
        metadata: {
          previous_status: existing.status,
          new_status: updates.status,
          source: "tl_campaigns",
          changed_fields: changedFields,
        },
        request,
      });
    }
    const nonStatusFields = changedFields.filter((f) => f !== "status");
    if (nonStatusFields.length > 0) {
      void logAudit({
        organizationId: orgId,
        actorId: user.id,
        actorRole: auditRole,
        category: "campaigns",
        eventType: "campaign_updated",
        description: `Updated campaign (${nonStatusFields.join(", ")})`,
        targetType: "campaign",
        targetId: campaignId,
        targetLabel: campaignLabel,
        metadata: { changed_fields: nonStatusFields, source: "tl_campaigns" },
        request,
      });
    }

    return NextResponse.json({
      campaign: { ...updated, assigned_team_leader_name, team_leader_assignments },
    });
  } catch (err) {
    console.error("Update campaign error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: profile } = await supabase
      .from("users")
      .select("organization_id")
      .eq("id", user.id)
      .single();

    const orgId = (profile as { organization_id: string | null } | null)?.organization_id;
    if (!orgId) {
      return NextResponse.json({ error: "No organization" }, { status: 400 });
    }

    const { id: campaignId } = await params;
    if (!campaignId) {
      return NextResponse.json({ error: "Campaign ID required" }, { status: 400 });
    }

    const { data: existing, error: fetchError } = await supabase
      .from("campaigns")
      .select("id, name, campaign_id, campaign_code, status, client_name")
      .eq("id", campaignId)
      .eq("organization_id", orgId)
      .single();

    if (fetchError || !existing) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
    }

    const camp = existing as {
      id: string;
      name: string;
      campaign_id: string | null;
      campaign_code: string | null;
      status: string | null;
      client_name: string | null;
    };

    const { error: deleteError } = await supabase
      .from("campaigns")
      .delete()
      .eq("id", campaignId)
      .eq("organization_id", orgId);

    if (deleteError) {
      return NextResponse.json({ error: deleteError.message }, { status: 500 });
    }

    const roleNames = await fetchUserRoleNames(supabase, user.id);
    void logAudit({
      organizationId: orgId,
      actorId: user.id,
      actorRole: resolvePrimaryAuditRole(roleNames),
      category: "campaigns",
      eventType: "campaign_deleted",
      description: `Deleted campaign "${camp.name}"`,
      targetType: "campaign",
      targetId: campaignId,
      targetLabel: camp.name,
      metadata: {
        campaign_display_id: camp.campaign_id,
        campaign_code: camp.campaign_code,
        status: camp.status,
        client_name: camp.client_name,
        source: "tl_campaigns",
      },
      request,
    });

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Delete campaign error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
