import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeRoleName } from "@/lib/auth/config";
import { createNotifications } from "@/lib/notifications";
import { sendResend } from "@/lib/email/new-campaign-alert";
import {
  addDays,
  cycleStatus,
  carryForwardOut,
  planNextCycle,
  type PlannedCycle,
} from "@/lib/campaign/pacing";

/**
 * Roles that receive pacing notices (shortfall reminders and allocation-complete). Normalized role
 * names: TL, STL, MIS, MIS TL, QA, QA TL and the managers (Sales Manager, Operations Manager).
 */
export const PACING_ALERT_ROLES = new Set([
  "team_leader",
  "tl",
  "stl",
  "senior_team_leader",
  "mis",
  "mis_tl",
  "qa",
  "qa_tl",
  "sales_manager",
  "operations_manager",
]);

/** Safety stop for catch-up after a long pause (for example, a campaign reactivated years later). */
const MAX_CYCLES_PER_SYNC = 500;

const IST = "Asia/Kolkata";

export interface PacingCampaign {
  id: string;
  organization_id: string;
  name: string | null;
  status: string;
  created_by: string | null;
  total_allocation: number | null;
  pacing_batch_count: number | null;
  pacing_interval_days: number | null;
  pacing_start_date: string | null;
  pacing_recurring: boolean;
}

export interface PacingCycleRow {
  id: string;
  campaign_id: string;
  cycle_number: number;
  period_start_date: string;
  due_date: string;
  base_batch_target: number;
  carry_forward_in: number;
  cycle_target: number;
  actual_allocated_count: number;
  carry_forward_out: number;
  cycle_status: "open" | "met" | "short";
  reminder_sent_at: string | null;
}

/** Today's calendar date in the business timezone (IST), as YYYY-MM-DD. */
export function todayInIst(now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: IST });
}

/** Start of a calendar day in IST, as an ISO timestamp. Used as the period boundary for counting. */
function istDayStart(isoDate: string): string {
  return `${isoDate}T00:00:00+05:30`;
}

/**
 * Leads delivered for a campaign in [periodStart, dueDate), counted straight from the leads table.
 * This is the authoritative figure. Nothing is cached or derived from the campaign total.
 */
export async function countDeliveredInPeriod(
  supabase: SupabaseClient,
  campaign: Pick<PacingCampaign, "id" | "organization_id">,
  periodStart: string,
  dueDate: string
): Promise<number> {
  const { count, error } = await supabase
    .from("leads")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", campaign.organization_id)
    .eq("campaign_id", campaign.id)
    .eq("lead_is_mark_as_deleted", false)
    .eq("delivery_status", "delivered")
    .gte("delivered_at", istDayStart(periodStart))
    .lt("delivered_at", istDayStart(dueDate));
  if (error) throw new Error(`Pacing count failed: ${error.message}`);
  return count ?? 0;
}

async function insertCycle(
  supabase: SupabaseClient,
  campaign: Pick<PacingCampaign, "id" | "organization_id">,
  planned: PlannedCycle,
  actual: number,
  today: string
): Promise<void> {
  const status = cycleStatus({ cycleTarget: planned.cycleTarget, actual, dueDate: planned.dueDate, today });
  // Deterministic rows plus the unique constraints mean a parallel insert of the same cycle is a no-op.
  const { error } = await supabase.from("campaign_pacing_cycles").upsert(
    {
      campaign_id: campaign.id,
      organization_id: campaign.organization_id,
      cycle_number: planned.cycleNumber,
      period_start_date: planned.periodStartDate,
      due_date: planned.dueDate,
      base_batch_target: planned.baseBatchTarget,
      carry_forward_in: planned.carryForwardIn,
      cycle_target: planned.cycleTarget,
      actual_allocated_count: actual,
      carry_forward_out: carryForwardOut(planned.cycleTarget, actual),
      cycle_status: status,
    } as never,
    { onConflict: "campaign_id,cycle_number", ignoreDuplicates: true }
  );
  if (error) throw new Error(`Pacing cycle insert failed: ${error.message}`);
}

/**
 * Brings one campaign's pacing schedule up to date:
 *   1. Recounts every existing cycle from the leads table.
 *   2. Creates the next cycle while the previous one has ended and the campaign may recur.
 *
 * Safe to run repeatedly and in parallel: the result is deterministic, and the unique constraints
 * stop duplicate cycles. Cycles are never edited after their due date, except for their counts.
 */
export async function syncCampaignPacing(
  supabase: SupabaseClient,
  campaign: PacingCampaign,
  today: string = todayInIst()
): Promise<{ cycles: number; created: number }> {
  if (campaign.pacing_batch_count == null || campaign.pacing_interval_days == null || !campaign.pacing_start_date) {
    return { cycles: 0, created: 0 };
  }
  const batchCount = campaign.pacing_batch_count;
  const intervalDays = campaign.pacing_interval_days;
  const startDate = campaign.pacing_start_date;

  const { data: existingRows, error: readError } = await supabase
    .from("campaign_pacing_cycles")
    .select("cycle_number, period_start_date, due_date, base_batch_target, carry_forward_in, cycle_target")
    .eq("campaign_id", campaign.id)
    .order("cycle_number", { ascending: true });
  if (readError) throw new Error(`Pacing read failed: ${readError.message}`);

  type Stored = {
    cycle_number: number;
    period_start_date: string;
    due_date: string;
    base_batch_target: number;
    carry_forward_in: number;
    cycle_target: number;
  };
  const stored = (existingRows ?? []) as Stored[];

  // Recount existing cycles. Their counts can still change until the cycle ends.
  const counted: { due: string; target: number; actual: number; periodStart: string; cycleNumber: number }[] = [];
  for (const row of stored) {
    const actual = await countDeliveredInPeriod(supabase, campaign, row.period_start_date, row.due_date);
    counted.push({
      cycleNumber: row.cycle_number,
      periodStart: row.period_start_date,
      due: row.due_date,
      target: row.cycle_target,
      actual,
    });
    const { error } = await supabase
      .from("campaign_pacing_cycles")
      .update({
        actual_allocated_count: actual,
        carry_forward_out: carryForwardOut(row.cycle_target, actual),
        cycle_status: cycleStatus({ cycleTarget: row.cycle_target, actual, dueDate: row.due_date, today }),
        updated_at: new Date().toISOString(),
      } as never)
      .eq("campaign_id", campaign.id)
      .eq("cycle_number", row.cycle_number);
    if (error) throw new Error(`Pacing update failed: ${error.message}`);
  }

  // The first cycle is created when pacing is saved, so the schedule always has one.
  if (counted.length === 0) {
    const planned = planNextCycle({
      batchCount,
      intervalDays,
      startDate,
      totalAllocation: campaign.total_allocation,
      allocatedSoFar: 0,
      previous: null,
    });
    if (!planned) return { cycles: 0, created: 0 };
    const actual = await countDeliveredInPeriod(supabase, campaign, planned.periodStartDate, planned.dueDate);
    await insertCycle(supabase, campaign, planned, actual, today);
    counted.push({
      cycleNumber: planned.cycleNumber,
      periodStart: planned.periodStartDate,
      due: planned.dueDate,
      target: planned.cycleTarget,
      actual,
    });
  }

  // Catch-up: plan later cycles only after the previous one has ended. Missed cycles keep their
  // original due dates, and their shortfall rolls into the next eligible cycle.
  const mayRecur = campaign.pacing_recurring && campaign.status === "active";
  let created = 0;
  while (mayRecur && counted.length < MAX_CYCLES_PER_SYNC) {
    const last = counted[counted.length - 1];
    if (last.due > today) break;

    const allocatedSoFar = counted.reduce((sum, c) => sum + c.actual, 0);
    const planned = planNextCycle({
      batchCount,
      intervalDays,
      startDate,
      totalAllocation: campaign.total_allocation,
      allocatedSoFar,
      previous: { cycleNumber: last.cycleNumber, dueDate: last.due, cycleTarget: last.target, actual: last.actual },
    });
    if (!planned) break;

    const actual = await countDeliveredInPeriod(supabase, campaign, planned.periodStartDate, planned.dueDate);
    await insertCycle(supabase, campaign, planned, actual, today);
    counted.push({
      cycleNumber: planned.cycleNumber,
      periodStart: planned.periodStartDate,
      due: planned.dueDate,
      target: planned.cycleTarget,
      actual,
    });
    created += 1;
  }

  // Allocation complete: stop reminders and send the one-time completion notice.
  // A raised allocation clears the flag, so a later completion notifies again.
  const allocatedTotal = counted.reduce((sum, c) => sum + c.actual, 0);
  if (campaign.total_allocation != null && allocatedTotal >= campaign.total_allocation) {
    await markPacingComplete(supabase, campaign, allocatedTotal);
  } else {
    const { error } = await supabase
      .from("campaigns")
      .update({ pacing_completed_at: null } as never)
      .eq("id", campaign.id)
      .not("pacing_completed_at", "is", null);
    if (error) throw new Error(`Pacing completion reset failed: ${error.message}`);
  }

  return { cycles: counted.length, created };
}

/** Recipients: active users in the organization holding one of the alert roles. */
async function alertRecipients(
  supabase: SupabaseClient,
  organizationId: string
): Promise<{ id: string; email: string | null }[]> {
  const { data: roles } = await supabase
    .from("roles")
    .select("id, name")
    .eq("organization_id", organizationId);
  const roleIds = ((roles ?? []) as { id: string; name: string | null }[])
    .filter((r) => PACING_ALERT_ROLES.has(normalizeRoleName(r.name)))
    .map((r) => r.id);
  if (roleIds.length === 0) return [];

  const { data: links } = await supabase.from("user_roles").select("user_id").in("role_id", roleIds);
  const userIds = [...new Set(((links ?? []) as { user_id: string }[]).map((l) => l.user_id))];
  if (userIds.length === 0) return [];

  const { data: users } = await supabase
    .from("users")
    .select("id, email")
    .eq("organization_id", organizationId)
    .in("id", userIds);
  return ((users ?? []) as { id: string; email: string | null }[]).map((u) => ({ id: u.id, email: u.email }));
}

/** Sends one pacing notice to every alert-role user in the organization: an in-app notification and an email. */
async function sendPacingNotice(
  supabase: SupabaseClient,
  args: {
    organizationId: string;
    campaignId: string;
    senderId: string | null;
    title: string;
    message: string;
    emailSubject: string;
  }
): Promise<void> {
  const recipients = await alertRecipients(supabase, args.organizationId);
  if (recipients.length === 0) return;

  await createNotifications(
    recipients.map((r) => ({
      title: args.title,
      message: args.message,
      type: "campaign" as const,
      sender_id: args.senderId ?? r.id,
      receiver_id: r.id,
      reference_type: "campaign" as const,
      reference_id: args.campaignId,
      organization_id: args.organizationId,
    }))
  );

  const emails = recipients.map((r) => r.email).filter((e): e is string => Boolean(e));
  if (emails.length > 0) {
    await sendResend(emails, args.emailSubject, `<p>${args.message}</p>`, args.message);
  }
}

/**
 * Sends the allocation-complete notice exactly once. The flag is claimed with a conditional update
 * first, so two parallel syncs cannot both send it.
 */
async function markPacingComplete(
  supabase: SupabaseClient,
  campaign: PacingCampaign,
  allocatedTotal: number
): Promise<void> {
  const { data: claimed, error } = await supabase
    .from("campaigns")
    .update({ pacing_completed_at: new Date().toISOString() } as never)
    .eq("id", campaign.id)
    .is("pacing_completed_at", null)
    .select("id");
  if (error) throw new Error(`Pacing completion claim failed: ${error.message}`);
  if (!claimed || claimed.length === 0) return;

  const name = campaign.name?.trim() || "Untitled campaign";
  const message =
    `Allocation complete for "${name}": ${allocatedTotal} of ${campaign.total_allocation} leads delivered. ` +
    `Pacing has stopped and no further reminders will be sent.`;
  await sendPacingNotice(supabase, {
    organizationId: campaign.organization_id,
    campaignId: campaign.id,
    senderId: campaign.created_by,
    title: "Pacing allocation complete",
    message,
    emailSubject: `Allocation complete: ${name}`,
  });
}

/**
 * Two days before a cycle is due, tell the alert roles when delivery is short of the cycle target.
 * Cycles due tomorrow or the day after are included, so a cycle created late (for example, a 1-day
 * interval) still gets its one reminder.
 * Runs once per cycle (reminder_sent_at). Call after syncCampaignPacing so the counts are current.
 */
export async function sendShortfallReminders(
  supabase: SupabaseClient,
  today: string = todayInIst()
): Promise<{ reminded: number }> {
  const from = addDays(today, 1);
  const to = addDays(today, 2);
  const { data, error } = await supabase
    .from("campaign_pacing_cycles")
    .select(
      "id, campaign_id, organization_id, cycle_number, due_date, cycle_target, actual_allocated_count, reminder_sent_at, campaigns!inner(name, status, created_by, pacing_completed_at)"
    )
    .gte("due_date", from)
    .lte("due_date", to)
    .is("reminder_sent_at", null)
    .eq("campaigns.status", "active")
    .is("campaigns.pacing_completed_at", null);
  if (error) throw new Error(`Pacing reminder read failed: ${error.message}`);

  type Due = {
    id: string;
    campaign_id: string;
    organization_id: string;
    due_date: string;
    cycle_target: number;
    actual_allocated_count: number;
    campaigns: { name: string | null; created_by: string | null } | null;
  };
  let reminded = 0;
  for (const row of (data ?? []) as unknown as Due[]) {
    const shortBy = row.cycle_target - row.actual_allocated_count;
    const now = new Date().toISOString();
    // Mark first, so a retry or a second cron run cannot send the same reminder twice.
    const { data: claimed } = await supabase
      .from("campaign_pacing_cycles")
      .update({ reminder_sent_at: now } as never)
      .eq("id", row.id)
      .is("reminder_sent_at", null)
      .select("id");
    if (!claimed || claimed.length === 0) continue;
    if (shortBy <= 0) continue;

    const campaignName = row.campaigns?.name?.trim() || "Untitled campaign";
    const message =
      `Pacing for "${campaignName}" is due ${row.due_date}. Target ${row.cycle_target} leads, ` +
      `delivered ${row.actual_allocated_count} so far (${shortBy} short).`;
    await sendPacingNotice(supabase, {
      organizationId: row.organization_id,
      campaignId: row.campaign_id,
      senderId: row.campaigns?.created_by ?? null,
      title: "Pacing shortfall",
      message,
      emailSubject: `Pacing shortfall: ${campaignName}`,
    });
    reminded += 1;
  }
  return { reminded };
}
