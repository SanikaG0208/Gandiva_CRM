import { NextResponse, type NextRequest } from "next/server";
import { requireApi } from "@/lib/api/require-api";
import { hasCommandRole } from "@/lib/command/rules-engine";
import {
  countCampaignLeads,
  enrichCampaignAllocationFields,
  MIS_DELIVERED_ACHIEVED_OPTIONS,
} from "@/lib/campaign-allocation";
import {
  getRoleNames,
  upsertCampaignMetrics,
  appendCampaignMetricsHistory,
  getProfile,
} from "@/lib/command/db";
import { getAdminClientSafe } from "@/lib/supabase/admin";
import {
  buildClientViewerCampaignScope,
  applyClientViewerCampaignListScope,
  guardClientViewerCampaign,
} from "@/lib/command/client-viewer-scope";
import { parsedRowsToLeadInserts } from "@/lib/command/campaignFormLeadPayloads";
import {
  campaignQuestionsToDbValue,
  normalizeCampaignQuestions,
} from "@/lib/campaign-questions";
import { normalizeRevenueSize } from "@/lib/campaign/revenue-size";
import { logAudit } from "@/lib/audit/log";
import { resolvePrimaryAuditRole } from "@/lib/audit/actor-role";
import { createCampaignLog } from "@/lib/campaign-logs";
import { stripClientMoneyFields } from "@/lib/command/client-safe-campaign";
import {
  bodyHasCampaignMetricsPayload,
  pickClientViewerCampaignWriteBody,
  pickClientViewerSponsorName,
} from "@/lib/command/client-viewer-campaign-write";

const COMMAND_CAMPAIGN_LEAD_IMPORT_MAX = 500;

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const auth = await requireApi(request, { scope: "org" });
  if (!auth.ok) return auth.response;
  const { supabase, user } = auth.ctx;

  const userRoles = await getRoleNames(supabase, user.id);
  const isAllowed = hasCommandRole(userRoles) || userRoles.includes("client_viewer");
  if (!isAllowed) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const profile = await getProfile(supabase, user.id);

  let query = supabase
    .from("campaigns")
    .select(`
      *,
      clients(company_name),
      campaign_files(id, file_name, file_path, created_at),
      campaign_metrics(
        sponsor_name,
        total_leads_allocated,
        total_campaign_spend,
        total_leads_delivered,
        daily_reporting,
        channel_split,
        deficit_leads,
        lead_increment,
        lead_replace
      )
    `)
    .eq("id", id);

  if (userRoles.includes("client_viewer")) {
    const scope = buildClientViewerCampaignScope(user.email, profile?.client_id ?? null);
    query = applyClientViewerCampaignListScope(query, scope);
  }

  const { data: campaign, error } = await query.single();

  if (error) {
    // Never echo DB error text to a client_viewer.
    return NextResponse.json(
      { error: userRoles.includes("client_viewer") ? "Not found" : error.message },
      { status: 404 }
    );
  }

  const campaignObj = campaign as Record<string, unknown>;
  if (!campaignObj.client_name && campaignObj.client_id) {
    const admin = getAdminClientSafe();
    if (admin) {
      const { data: clientRow } = await admin
        .from("clients")
        .select("company_name")
        .eq("id", campaignObj.client_id as string)
        .single();
      campaignObj.client_name =
        (clientRow as { company_name?: string | null } | null)?.company_name ?? null;
    }
  }

  const rawFiles = Array.isArray(campaignObj.campaign_files)
    ? (campaignObj.campaign_files as Array<Record<string, unknown>>)
    : [];
  if (rawFiles.length > 0) {
    const filesWithUrls = await Promise.all(
      rawFiles.map(async (f) => {
        const filePath = String(f.file_path ?? "");
        if (!filePath) return { ...f, download_url: null };
        const { data: signed } = await supabase.storage
          .from("campaign-files")
          .createSignedUrl(filePath, 3600);
        return { ...f, download_url: signed?.signedUrl ?? null };
      })
    );
    campaignObj.campaign_files = filesWithUrls;
  }

  const isClientViewer = userRoles.includes("client_viewer");
  const [totalLeads, deliveredLeads] = await Promise.all([
    countCampaignLeads(supabase, id, { orgId: profile?.organization_id ?? undefined }),
    countCampaignLeads(supabase, id, {
      orgId: profile?.organization_id ?? undefined,
      deliveredOnly: true,
    }),
  ]);
  const enrichedCampaign = enrichCampaignAllocationFields(
    campaignObj,
    { total: totalLeads, delivered: deliveredLeads },
    { ...MIS_DELIVERED_ACHIEVED_OPTIONS, capToAllocation: false }
  );

  // S-03: clients never see CPL / revenue / booked / spend (select("*") above pulls them in).
  return NextResponse.json({
    campaign: isClientViewer ? stripClientMoneyFields(enrichedCampaign) : enrichedCampaign,
  });
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const auth = await requireApi(request, { scope: "org" });
  if (!auth.ok) return auth.response;
  const { supabase, user } = auth.ctx;

  const userRoles = await getRoleNames(supabase, user.id);
  const isCommand = hasCommandRole(userRoles);
  const isClientViewer = userRoles.includes("client_viewer");
  if (!isCommand && !isClientViewer) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const rawBody = (await request.json()) as Record<string, unknown>;
  const profile = await getProfile(supabase, user.id);
  const admin = getAdminClientSafe();

  if (!isCommand && isClientViewer) {
    const scope = buildClientViewerCampaignScope(user.email, profile?.client_id ?? null);
    const allowed = await guardClientViewerCampaign(supabase, scope, id);
    if (!allowed) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (!admin) {
      return NextResponse.json(
        { error: "Admin API not configured. Set SUPABASE_SERVICE_ROLE_KEY in deployment environment." },
        { status: 503 }
      );
    }
  }

  const commandAllowedFields = [
    "name", "description", "status", "start_date", "end_date",
    "client_id", "client_name", "lead_type", "campaign_type", "lead_aggregated", "cpl", "revenue", "total_allocation",
    "industry", "geography", "revenue_size", "additional_comments", "weekly_call", "weekly_report", "campaign_questions",
  ];

  // S-17: client_viewer → UI allowlist (status, total_allocation, …); silent drop of money/pacing.
  const updates: Record<string, unknown> = {};
  if (!isCommand && isClientViewer) {
    const picked = pickClientViewerCampaignWriteBody(rawBody);
    for (const [field, value] of Object.entries(picked)) {
      if (field === "campaign_id") continue; // immutable on edit
      updates[field] = value;
    }
  } else {
    for (const field of commandAllowedFields) {
      if (field in rawBody) updates[field] = rawBody[field];
    }
  }

  if ("revenue_size" in updates) {
    updates.revenue_size = normalizeRevenueSize(updates.revenue_size);
  }
  if ("campaign_questions" in updates) {
    updates.campaign_questions = campaignQuestionsToDbValue(
      normalizeCampaignQuestions(updates.campaign_questions)
    );
  }

  // Keep client_name synced when client_id changes via dropdown selection
  if (isCommand && "client_id" in rawBody && !("client_name" in rawBody)) {
    if (admin) {
      const { data: clientRow } = await admin
        .from("clients")
        .select("company_name")
        .eq("id", (rawBody.client_id as string) ?? "")
        .single();
      updates.client_name = (clientRow as { company_name?: string | null } | null)?.company_name ?? null;
    }
  }

  const writeClient = isClientViewer && admin ? admin : supabase;

  const { data: campaign, error } = await writeClient
    .from("campaigns")
    .update(updates as never)
    .eq("id", id)
    .select()
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!campaign) return NextResponse.json({ error: "Campaign not found" }, { status: 404 });

  // Metrics/spend: command full upsert; client_viewer may write sponsor_name alone.
  if (isCommand && rawBody.metrics) {
    await upsertCampaignMetrics(writeClient, id, rawBody.metrics as Record<string, unknown>);
  }

  if (
    isCommand &&
    bodyHasCampaignMetricsPayload(rawBody) &&
    ("sponsor_name" in rawBody ||
      "total_leads_allocated" in rawBody ||
      "total_campaign_spend" in rawBody ||
      "total_leads_delivered" in rawBody ||
      "daily_reporting" in rawBody ||
      "channel_split" in rawBody ||
      "deficit_leads" in rawBody ||
      "lead_increment" in rawBody ||
      "lead_replace" in rawBody)
  ) {
    const historyPayload = {
      date: (rawBody.metric_date as string | null) ?? undefined,
      total_leads_delivered: (rawBody.total_leads_delivered as number | null) ?? 0,
      channel_split: (rawBody.channel_split as Record<string, unknown> | null) ?? {},
      deficit_leads: (rawBody.deficit_leads as number | null) ?? 0,
      lead_increment: (rawBody.lead_increment as number | null) ?? 0,
      lead_replace: (rawBody.lead_replace as number | null) ?? 0,
      total_campaign_spend: (rawBody.total_campaign_spend as number | null) ?? 0,
      updated_by: user.id,
    };
    await upsertCampaignMetrics(writeClient, id, {
      sponsor_name: (rawBody.sponsor_name as string | null) ?? null,
      total_leads_allocated: (rawBody.total_leads_allocated as number | null) ?? 0,
      total_campaign_spend: (rawBody.total_campaign_spend as number | null) ?? 0,
      total_leads_delivered: (rawBody.total_leads_delivered as number | null) ?? 0,
      daily_reporting: (rawBody.daily_reporting as Record<string, unknown> | null) ?? {},
      channel_split: (rawBody.channel_split as Record<string, unknown> | null) ?? {},
      deficit_leads: (rawBody.deficit_leads as number | null) ?? 0,
      lead_increment: (rawBody.lead_increment as number | null) ?? 0,
      lead_replace: (rawBody.lead_replace as number | null) ?? 0,
    });
    await appendCampaignMetricsHistory(writeClient, id, historyPayload);
  } else if (isClientViewer) {
    const sponsor = pickClientViewerSponsorName(rawBody);
    if (sponsor !== undefined) {
      await upsertCampaignMetrics(writeClient, id, { sponsor_name: sponsor });
    }
  }

  const rawLeads =
    isCommand && Array.isArray(rawBody.leads)
      ? (rawBody.leads as Record<string, unknown>[])
      : [];
  if (rawLeads.length > COMMAND_CAMPAIGN_LEAD_IMPORT_MAX) {
    return NextResponse.json(
      { error: `Maximum ${COMMAND_CAMPAIGN_LEAD_IMPORT_MAX} leads per import` },
      { status: 400 }
    );
  }
  if (rawLeads.length > 0) {
    const leadPayloads = parsedRowsToLeadInserts(rawLeads, {
      organizationId: profile?.organization_id ?? "",
      campaignId: id,
      createdBy: user.id,
    });
    if (leadPayloads.length > 0) {
      const { error: insertLeadsError } = await writeClient.from("leads").insert(leadPayloads as never);
      if (insertLeadsError) {
        return NextResponse.json({ error: insertLeadsError.message }, { status: 500 });
      }
    }
  }

  const camp = campaign as { id: string; name: string | null; status?: string | null };
  const campName = String(camp.name ?? "campaign");
  const orgId = (profile?.organization_id ?? "") as string;
  const changedFields = Object.keys(updates);

  void createCampaignLog(writeClient, {
    campaign_id: id,
    action: "campaign_updated",
    message: "Campaign details updated",
    created_by: user.id,
  });

  const statusChanged = typeof updates.status === "string";
  if (statusChanged) {
    void logAudit({
      organizationId: orgId,
      actorId: user.id,
      actorRole: resolvePrimaryAuditRole(userRoles),
      category: "campaigns",
      eventType: "campaign_status_changed",
      description: `Changed campaign status to ${String(updates.status)}`,
      targetType: "campaign",
      targetId: id,
      targetLabel: campName,
      metadata: {
        new_status: updates.status,
        source: isClientViewer ? "command_client_viewer" : "command_campaigns",
        changed_fields: changedFields,
      },
      request,
    });
  }
  const nonStatusFields = changedFields.filter((f) => f !== "status");
  if (nonStatusFields.length > 0 || rawLeads.length > 0 || (isCommand && Boolean(rawBody.metrics))) {
    void logAudit({
      organizationId: orgId,
      actorId: user.id,
      actorRole: resolvePrimaryAuditRole(userRoles),
      category: "campaigns",
      eventType: "campaign_updated",
      description: `Updated campaign (${[...nonStatusFields, rawLeads.length > 0 ? "leads" : null, isCommand && rawBody.metrics ? "metrics" : null].filter(Boolean).join(", ") || "fields"})`,
      targetType: "campaign",
      targetId: id,
      targetLabel: campName,
      metadata: {
        changed_fields: nonStatusFields,
        leads_imported: rawLeads.length,
        metrics_updated: isCommand && Boolean(rawBody.metrics),
        source: isClientViewer ? "command_client_viewer" : "command_campaigns",
      },
      request,
    });
  }

  return NextResponse.json({ campaign });
}
