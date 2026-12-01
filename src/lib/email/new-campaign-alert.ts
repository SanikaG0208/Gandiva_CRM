import { getAdminClientSafe } from "@/lib/supabase/admin";

/**
 * Emails exactly these people whenever a new campaign is added, with the campaign's details.
 * It is a fixed list on purpose (not "everyone with a role"), so nobody else is ever emailed, and a new
 * Sales user or a reactivated account does not start receiving it. To change who gets it, edit this list,
 * or set NEW_CAMPAIGN_ALERT_RECIPIENTS (comma-separated emails) in the environment to override it.
 */
const DEFAULT_NEW_CAMPAIGN_RECIPIENTS = [
  "saurabh@b2bindemand.com", // Saurabh Ghosh
  "nikhil_pardeshi@b2bindemand.com", // Nikhil Pardeshi
  "sanket@b2bindemand.com", // Sanket
];

function configuredRecipients(): string[] {
  const fromEnv = (process.env.NEW_CAMPAIGN_ALERT_RECIPIENTS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.includes("@"));
  const list = fromEnv.length > 0 ? fromEnv : DEFAULT_NEW_CAMPAIGN_RECIPIENTS;
  return [...new Set(list.map((e) => e.toLowerCase()))];
}

const RESEND_API_URL = "https://api.resend.com/emails";

export interface NewCampaignEmailInput {
  id: string;
  name: string | null;
  campaign_id: string | null;
  campaign_code: string | null;
  client_name: string | null;
  status: string | null;
  campaign_type: string | null;
  lead_type: string | null;
  start_date: string | null;
  end_date: string | null;
  total_allocation: number | null;
  cpl: number | null;
  industry: string | null;
  geography: string | null;
  description: string | null;
  created_at: string | null;
}

const esc = (v: string) =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const IST = "Asia/Kolkata";

function fmtDate(v: string | null | undefined): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString("en-IN", { timeZone: IST, day: "numeric", month: "short", year: "numeric" });
}

function fmtDateTime(v: string | null | undefined): string {
  const d = v ? new Date(v) : new Date();
  return (Number.isNaN(d.getTime()) ? new Date() : d).toLocaleString("en-IN", { timeZone: IST });
}

function baseUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, "");
  if (explicit) return explicit;
  const vercel = process.env.VERCEL_URL?.trim();
  if (vercel) return `https://${vercel}`;
  return "https://app.gaandiva.com";
}

/** Subject and body for the "new campaign" email. Pure, so it can be previewed and tested without sending. */
export function buildNewCampaignEmail(
  c: NewCampaignEmailInput,
  creator: { name: string; email: string },
  appUrl = baseUrl()
): { subject: string; html: string; text: string } {
  const name = (c.name ?? "Untitled Campaign").trim() || "Untitled Campaign";
  const link = `${appUrl}/sales/campaigns/${c.id}`;
  const spend = c.cpl != null && c.total_allocation != null ? c.cpl * c.total_allocation : null;
  const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const rows: [string, string | null][] = [
    ["Campaign", name],
    ["Campaign ID", c.campaign_id],
    ["Campaign Code", c.campaign_code],
    ["Client", c.client_name],
    ["Status", c.status],
    ["Campaign Type", c.campaign_type],
    ["Lead Type", c.lead_type],
    ["Start Date", fmtDate(c.start_date)],
    ["End Date", fmtDate(c.end_date)],
    ["Total Allocation", c.total_allocation != null ? String(c.total_allocation) : null],
    ["CPL", c.cpl != null ? money(c.cpl) : null],
    ["Total Campaign Spend", spend != null ? money(spend) : null],
    ["Industry", c.industry],
    ["Geography", c.geography],
    ["Description", c.description],
    ["Created By", `${creator.name}${creator.email ? ` (${creator.email})` : ""}`],
    ["Created At", fmtDateTime(c.created_at)],
  ];
  const shown = rows.filter((r): r is [string, string] => !!r[1] && String(r[1]).trim() !== "");

  const html = `
    <div style="font-family:Arial,sans-serif;line-height:1.45;color:#111827;">
      <p style="margin:0 0 10px 0;"><strong>A new campaign has been added</strong></p>
      <table style="border-collapse:collapse;">
        ${shown
          .map(
            ([label, value]) =>
              `<tr><td style="padding:2px 14px 2px 0;vertical-align:top;"><strong>${esc(label)}</strong></td><td style="padding:2px 0;">${esc(value)}</td></tr>`
          )
          .join("\n        ")}
      </table>
      <p style="margin:16px 0 0 0;"><a href="${esc(link)}" style="color:#4f46e5;">Open campaign details</a></p>
    </div>`;

  const text = [
    "A new campaign has been added",
    ...shown.map(([label, value]) => `${label}: ${value}`),
    `Open campaign details: ${link}`,
  ].join("\n");

  return { subject: `New campaign added: ${name}`, html, text };
}

export async function sendResend(to: string[], subject: string, html: string, text: string): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.CAMPAIGN_ALERT_EMAIL_FROM;
  if (!apiKey || !from) {
    console.warn("[new-campaign-email] Missing RESEND_API_KEY or CAMPAIGN_ALERT_EMAIL_FROM; skipping email.");
    return;
  }
  const res = await fetch(RESEND_API_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to, subject, html, text }),
  });
  if (!res.ok) {
    console.error("[new-campaign-email] Failed to send email", { status: res.status, body: await res.text().catch(() => "") });
  }
}

/**
 * Call after a campaign row has been created (any creation path). Looks the campaign up itself, so
 * callers only pass its id. It never throws: a mail problem must not stop a campaign from being created.
 * The person who created the campaign is not emailed about their own action.
 */
export async function notifyNewCampaignCreated(campaignUuid: string): Promise<void> {
  try {
    const admin = getAdminClientSafe();
    if (!admin) return;

    const { data: campaignRow } = await admin
      .from("campaigns")
      .select(
        "id, organization_id, name, campaign_id, campaign_code, client_name, status, campaign_type, lead_type, start_date, end_date, total_allocation, cpl, industry, geography, description, created_at, created_by"
      )
      .eq("id", campaignUuid)
      .maybeSingle();
    const campaign = campaignRow as (NewCampaignEmailInput & { organization_id: string; created_by: string | null }) | null;
    if (!campaign) return;

    let creator = { name: "Unknown", email: "" };
    if (campaign.created_by) {
      const { data: creatorRow } = await admin.from("users").select("full_name, email").eq("id", campaign.created_by).maybeSingle();
      const cr = creatorRow as { full_name: string | null; email: string | null } | null;
      if (cr) creator = { name: cr.full_name?.trim() || cr.email || "Unknown", email: cr.email ?? "" };
    }

    // The fixed list, minus the person who created the campaign (no email about their own action).
    const creatorEmail = creator.email.trim().toLowerCase();
    const recipients = configuredRecipients().filter((e) => e !== creatorEmail);
    if (recipients.length === 0) return;

    const { subject, html, text } = buildNewCampaignEmail(campaign, creator);
    await sendResend(recipients, subject, html, text);
  } catch (error) {
    console.error("[new-campaign-email] Unexpected error while notifying", error);
  }
}
