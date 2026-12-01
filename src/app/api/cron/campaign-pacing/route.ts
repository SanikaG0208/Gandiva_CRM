import { NextResponse } from "next/server";
import { getAdminClientSafe } from "@/lib/supabase/admin";
import {
  sendShortfallReminders,
  syncCampaignPacing,
  todayInIst,
  type PacingCampaign,
} from "@/lib/campaign/pacing-sync";

export const dynamic = "force-dynamic";

const PAGE = 1000;

function authorizeCron(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    // Allow in non-production for local testing without secret
    return process.env.NODE_ENV !== "production";
  }
  const auth = request.headers.get("authorization");
  if (auth === `Bearer ${secret}`) return true;
  const header = request.headers.get("x-cron-secret");
  return header === secret;
}

async function runPacing() {
  const admin = getAdminClientSafe();
  if (!admin) {
    return NextResponse.json({ error: "Service unavailable" }, { status: 503 });
  }
  const today = todayInIst();

  // Page through every campaign that has pacing configured.
  const campaigns: PacingCampaign[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await admin
      .from("campaigns")
      .select(
        "id, organization_id, name, status, created_by, total_allocation, pacing_batch_count, pacing_interval_days, pacing_start_date, pacing_recurring"
      )
      .not("pacing_batch_count", "is", null)
      .order("id", { ascending: true })
      .range(offset, offset + PAGE - 1);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const rows = (data ?? []) as PacingCampaign[];
    campaigns.push(...rows);
    if (rows.length < PAGE) break;
  }

  let created = 0;
  const failures: { campaign_id: string; error: string }[] = [];
  for (const campaign of campaigns) {
    try {
      const result = await syncCampaignPacing(admin, campaign, today);
      created += result.created;
    } catch (err) {
      // One bad campaign must not stop the rest of the run.
      failures.push({ campaign_id: campaign.id, error: err instanceof Error ? err.message : String(err) });
    }
  }

  const { reminded } = await sendShortfallReminders(admin, today);
  return NextResponse.json({ ok: true, today, campaigns: campaigns.length, cycles_created: created, reminders_sent: reminded, failures });
}

export async function GET(request: Request) {
  try {
    if (!authorizeCron(request)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return await runPacing();
  } catch (err) {
    console.error("[cron/campaign-pacing] error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  return GET(request);
}
