import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

import { fetchAllRows } from "@/lib/marketing/fetch-all";
import { LEAD_STAGES, NO_FOLLOW_UP_STAGES, STAGE_GROUPS, stageLabel } from "@/lib/marketing/lead-stages";
import { LEAD_SOURCES, LOST_REASONS } from "@/lib/marketing/lead-options";
import { LEAD_SOURCE_LABELS } from "@/lib/marketing/lead-fields";

export const dynamic = "force-dynamic";

const NO_FOLLOW_UP_FILTER = `(${NO_FOLLOW_UP_STAGES.join(",")})`;

function startOfTodayIso(): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

const IST = "Asia/Kolkata";
const dayKey = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: IST }); // YYYY-MM-DD

interface DashboardLeadRow {
  status: string;
  created_at: string;
  callback_at: string | null;
  source: string | null;
  lead_source_type: string | null;
  quotation_amount: number | string | null;
  lost_reason: string | null;
  simplified_campaigns: { name: string } | null;
}

function countBy<T>(rows: T[], key: (row: T) => string | null): Map<string, number> {
  const map = new Map<string, number>();
  for (const row of rows) {
    const k = key(row);
    if (k) map.set(k, (map.get(k) ?? 0) + 1);
  }
  return map;
}

/** Chart datasets for the agent dashboard, computed from every lead in the org. */
function buildCharts(rows: DashboardLeadRow[]) {
  const now = new Date();

  const byStage = countBy(rows, (r) => r.status);
  const pipeline = LEAD_STAGES.map((s) => ({ stage: s.label, status: s.value, count: byStage.get(s.value) ?? 0 }));

  // Leads received per day, last 30 days (zero-filled).
  const received = countBy(rows, (r) => dayKey(new Date(r.created_at)));
  const leadsOverTime = Array.from({ length: 30 }, (_, i) => {
    const d = new Date(now.getTime() - (29 - i) * 86400000);
    const key = dayKey(d);
    return { date: key, count: received.get(key) ?? 0 };
  });

  const sourceLabel = (r: DashboardLeadRow) => {
    if (r.lead_source_type) return LEAD_SOURCES.find((o) => o.value === r.lead_source_type)?.label ?? r.lead_source_type;
    return LEAD_SOURCE_LABELS[r.source ?? "manual"] ?? "Other";
  };
  const sources = [...countBy(rows, sourceLabel).entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);

  // Follow-ups: overdue + each of the next 7 days.
  const open = rows.filter((r) => r.callback_at && !NO_FOLLOW_UP_STAGES.includes(r.status as never));
  const todayKey = dayKey(now);
  const followUps = [
    { label: "Overdue", count: open.filter((r) => dayKey(new Date(r.callback_at as string)) < todayKey).length },
    ...Array.from({ length: 7 }, (_, i) => {
      const d = new Date(now.getTime() + i * 86400000);
      const key = dayKey(d);
      return {
        label: i === 0 ? "Today" : d.toLocaleDateString("en-IN", { timeZone: IST, weekday: "short", day: "numeric" }),
        count: open.filter((r) => dayKey(new Date(r.callback_at as string)) === key).length,
      };
    }),
  ];

  const campaigns = [...countBy(rows, (r) => r.simplified_campaigns?.name ?? null).entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  const lostRows = rows.filter((r) => r.status === "lost");
  const lostReasons = [
    ...countBy(lostRows, (r) => (r.lost_reason ? LOST_REASONS.find((o) => o.value === r.lost_reason)?.label ?? r.lost_reason : "Not specified")).entries(),
  ]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);

  const won = rows.filter((r) => ["won", "onboarding", "active_client"].includes(r.status)).length;
  const quotedRows = rows.filter((r) => ["quotation_sent", "negotiation"].includes(r.status));
  const quotedValue = quotedRows.reduce((sum, r) => sum + (Number(r.quotation_amount) || 0), 0);
  const wonValue = rows
    .filter((r) => ["won", "onboarding", "active_client"].includes(r.status))
    .reduce((sum, r) => sum + (Number(r.quotation_amount) || 0), 0);

  return {
    pipeline,
    leadsOverTime,
    sources,
    followUps,
    campaigns,
    lostReasons,
    summary: {
      conversionRate: rows.length ? Math.round((won / rows.length) * 1000) / 10 : 0,
      wonCount: won,
      quotedValue,
      wonValue,
      lostCount: lostRows.length,
    },
    stageLabelOfTop: stageLabel(pipeline.slice().sort((a, b) => b.count - a.count)[0]?.status),
  };
}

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

    const todayStart = startOfTodayIso();
    const nowIso = new Date().toISOString();

    // Org-wide, matching Marketing's own numbers — sm_agent visibility isn't
    // assignment-gated. Every metric here comes directly off
    // simplified_leads.status/callback_at; there's no per-call activity
    // metric anymore since the outcome-history system was removed.
    const [
      { count: totalAssigned },
      { count: newCount },
      { count: followUpsDueToday },
      { count: overdueFollowUps },
      { count: closedCount },
    ] = await Promise.all([
      supabase.from("simplified_leads").select("id", { count: "exact", head: true }),
      supabase
        .from("simplified_leads")
        .select("id", { count: "exact", head: true })
        .eq("status", "new"),
      supabase
        .from("simplified_leads")
        .select("id", { count: "exact", head: true })
        .not("status", "in", NO_FOLLOW_UP_FILTER)
        .gte("callback_at", todayStart)
        .lt("callback_at", new Date(new Date(todayStart).getTime() + 86400000).toISOString()),
      supabase
        .from("simplified_leads")
        .select("id", { count: "exact", head: true })
        .not("status", "in", NO_FOLLOW_UP_FILTER)
        .lt("callback_at", nowIso),
      supabase
        .from("simplified_leads")
        .select("id", { count: "exact", head: true })
        .in("status", STAGE_GROUPS.closed.stages),
    ]);

    const { data: leadRows, error: leadsError } = await fetchAllRows<Record<string, unknown>>((from, to) =>
      supabase
        .from("simplified_leads")
        .select(
          "status, created_at, callback_at, source, lead_source_type, quotation_amount, lost_reason, simplified_campaigns(name)"
        )
        .order("id", { ascending: true })
        .range(from, to)
    );
    if (leadsError) {
      return NextResponse.json({ error: leadsError }, { status: 500 });
    }
    const charts = buildCharts(leadRows as unknown as DashboardLeadRow[]);

    return NextResponse.json({
      charts,
      totalAssigned: totalAssigned ?? 0,
      newLeads: newCount ?? 0,
      followUpsDueToday: followUpsDueToday ?? 0,
      overdueFollowUps: overdueFollowUps ?? 0,
      closedLeads: closedCount ?? 0,
    });
  } catch (err) {
    console.error("sm-agent dashboard error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
