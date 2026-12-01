import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/marketing/fetch-all";
import { NO_FOLLOW_UP_STAGES, parseStatusParam } from "@/lib/marketing/lead-stages";
import { fetchUserRoleNames } from "@/lib/auth/server-roles";
import { resolvePrimaryAuditRole } from "@/lib/audit/actor-role";
import { logAudit } from "@/lib/audit/log";
import { getAdminClientSafe, ADMIN_NOT_CONFIGURED_MESSAGE } from "@/lib/supabase/admin";
import {
  LEAD_ARRAY_FIELDS,
  LEAD_DECIMAL_FIELDS,
  LEAD_DATE_FIELDS,
  LEAD_NUMBER_FIELDS,
  LEAD_TEXT_FIELDS,
} from "@/lib/marketing/lead-options";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    // One stage or a comma-separated list (e.g. a summary group).
    const statuses = parseStatusParam(searchParams.get("status"));
    const followup = searchParams.get("followup"); // "today" | "overdue"
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const campaignId = searchParams.get("campaign_id");

    // TEMPORARY SCOPE: org-wide (same leads Marketing sees), not filtered to
    // this agent's own assigned_agent_id — matches the relaxed RLS while the
    // per-agent assignment chain is worked out.
    const { data, error } = await fetchAllRows<Record<string, unknown>>((from, to) => {
      let query = supabase
        .from("simplified_leads")
        .select("*, simplified_campaigns(name, external_campaign_id)");
      if (statuses.length > 0) query = query.in("status", statuses);
      if (followup === "today") {
        query = query
          .not("status", "in", `(${NO_FOLLOW_UP_STAGES.join(",")})`)
          .gte("callback_at", todayStart.toISOString())
          .lt("callback_at", new Date(todayStart.getTime() + 86400000).toISOString());
      } else if (followup === "overdue") {
        query = query
          .not("status", "in", `(${NO_FOLLOW_UP_STAGES.join(",")})`)
          .lt("callback_at", new Date().toISOString());
      }
      if (campaignId) query = query.eq("simplified_campaign_id", campaignId);
      // Callbacks due soonest first, then newest leads (e.g. fresh Meta imports).
      return query
        .order("callback_at", { ascending: true, nullsFirst: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, to);
    });

    if (error) {
      return NextResponse.json({ error }, { status: 500 });
    }

    return NextResponse.json({ leads: data });
  } catch (err) {
    console.error("List sm-agent leads error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

const MAX_PROPERTIES = 100;

function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function cleanInt(value: unknown): number | null | undefined {
  if (value === null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : undefined;
}

function cleanDate(value: unknown): string | null | undefined {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return undefined;
  return value;
}

function cleanTextArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === "string" && v.trim() !== "").map((v) => v.trim());
}

const ENUM_FIELDS: Record<string, string[]> = {
  website_available: ["yes", "no"],
  booking_engine_available: ["yes", "no"],
  decision_maker_status: ["yes", "no", "shared"],
  gst_registered: ["yes", "no", "applied_for", "not_sure"],
  plan_type: ["owners", "hotels"],
  billing_cycle: ["monthly", "annual"],
};

function buildLeadFields(body: Record<string, unknown>): { fields: Record<string, unknown>; error?: string } {
  const fields: Record<string, unknown> = {};

  for (const key of LEAD_TEXT_FIELDS) {
    if (!(key in body)) continue;
    const value = cleanText(body[key]);
    if (value && ENUM_FIELDS[key] && !ENUM_FIELDS[key].includes(value)) {
      return { fields, error: `Invalid value for ${key}` };
    }
    fields[key] = value;
  }

  for (const key of LEAD_NUMBER_FIELDS) {
    if (!(key in body)) continue;
    const raw = body[key];
    const value =
      LEAD_DECIMAL_FIELDS.includes(key)
        ? raw === null || raw === ""
          ? null
          : Number.isFinite(Number(raw)) && Number(raw) >= 0
            ? Number(raw)
            : undefined
        : cleanInt(raw);
    if (value === undefined) return { fields, error: `Invalid number for ${key}` };
    fields[key] = value;
  }

  for (const key of LEAD_DATE_FIELDS) {
    if (!(key in body)) continue;
    const value = cleanDate(body[key]);
    if (value === undefined) return { fields, error: `Invalid date for ${key}` };
    fields[key] = value;
  }

  for (const key of LEAD_ARRAY_FIELDS) {
    if (key in body) fields[key] = cleanTextArray(body[key]);
  }

  if ("assigned_agent_id" in body) {
    const owner = cleanText(body.assigned_agent_id);
    if (owner && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(owner)) {
      return { fields, error: "Invalid lead owner" };
    }
    fields.assigned_agent_id = owner;
  }

  if ("properties" in body) {
    if (!Array.isArray(body.properties) || body.properties.length > MAX_PROPERTIES) {
      return { fields, error: "Invalid properties" };
    }
    fields.properties = (body.properties as Record<string, unknown>[])
      .map((p) => ({
        name: cleanText(p?.name) ?? "",
        city: cleanText(p?.city) ?? "",
        type: cleanText(p?.type) ?? "",
        rooms: cleanInt(p?.rooms) ?? null,
        beds: cleanInt(p?.beds) ?? null,
      }))
      .filter((p) => p.name || p.city || p.type || p.rooms !== null || p.beds !== null);
  }

  if ("ota_listings" in body) {
    if (!Array.isArray(body.ota_listings)) return { fields, error: "Invalid ota_listings" };
    fields.ota_listings = (body.ota_listings as Record<string, unknown>[])
      .map((o) => ({
        ota: cleanText(o?.ota) ?? "",
        other_name: cleanText(o?.other_name) ?? undefined,
        listed: ["yes", "no", "not_sure"].includes(String(o?.listed)) ? String(o?.listed) : "not_sure",
        listings: cleanInt(o?.listings) ?? null,
      }))
      .filter((o) => o.ota);
  }

  return { fields };
}

export async function POST(request: Request) {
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
    if (!roleNames.includes("sm_agent")) {
      return NextResponse.json({ error: "Only sm_agent users can create leads" }, { status: 403 });
    }

    const { data: profile } = await supabase
      .from("users")
      .select("organization_id, full_name, email")
      .eq("id", user.id)
      .single();
    const userProfile = profile as { organization_id: string | null; full_name: string | null; email: string } | null;
    const orgId = userProfile?.organization_id;
    if (!orgId) {
      return NextResponse.json({ error: "No organization" }, { status: 400 });
    }

    const body = await request.json();

    const name = typeof body.name === "string" ? body.name.trim() : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim() : "";
    if (!name && !phone && !email) {
      return NextResponse.json({ error: "At least a name, phone, or email is required" }, { status: 400 });
    }

    const { fields, error: fieldsError } = buildLeadFields(body);
    if (fieldsError) {
      return NextResponse.json({ error: fieldsError }, { status: 400 });
    }

    const status = typeof body.status === "string" && body.status ? body.status : "new";
    if (status === "lost" && !fields.lost_reason) {
      return NextResponse.json({ error: "Lost Reason is required for a lost lead" }, { status: 400 });
    }

    const creatorName = userProfile?.full_name || userProfile?.email || "Unknown";
    const notes = typeof body.notes === "string" ? body.notes : undefined;

    const admin = getAdminClientSafe();
    if (!admin) {
      return NextResponse.json({ error: ADMIN_NOT_CONFIGURED_MESSAGE }, { status: 503 });
    }

    const { data, error } = await admin
      .from("simplified_leads")
      .insert({
        ...fields,
        organization_id: orgId,
        status,
        source: "manual",
        raw_data: {},
        updated_by: user.id,
        updated_by_name: creatorName,
        ...(notes !== undefined ? { call_form_response: { notes } } : {}),
      } as never)
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const lead = data as { id: string; name: string | null; phone: string | null };
    const leadLabel = lead.name || lead.phone || "new lead";
    void logAudit({
      organizationId: orgId,
      actorId: user.id,
      actorRole: resolvePrimaryAuditRole(roleNames),
      category: "leads",
      eventType: "simplified_lead_created",
      description: `${creatorName} manually created lead "${leadLabel}"`,
      targetType: "simplified_lead",
      targetId: lead.id,
      targetLabel: leadLabel,
      metadata: { source: "manual" },
      request,
    });

    return NextResponse.json({ lead: data }, { status: 201 });
  } catch (err) {
    console.error("Create sm-agent lead error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
