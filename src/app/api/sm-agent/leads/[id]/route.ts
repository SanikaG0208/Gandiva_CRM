import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { fetchUserRoleNames } from "@/lib/auth/server-roles";
import { resolvePrimaryAuditRole } from "@/lib/audit/actor-role";
import { logAudit } from "@/lib/audit/log";
import { getAdminClientSafe } from "@/lib/supabase/admin";
import { sendLeadStatusEvent } from "@/lib/marketing/meta-conversions";
import { isLeadStatus } from "@/lib/marketing/lead-stages";
import {
  LEAD_ARRAY_FIELDS,
  LEAD_DECIMAL_FIELDS,
  LEAD_DATE_FIELDS,
  LEAD_NUMBER_FIELDS,
  LEAD_TEXT_FIELDS,
} from "@/lib/marketing/lead-options";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: lead, error: leadError } = await supabase
      .from("simplified_leads")
      .select("*, simplified_campaigns(name, external_campaign_id)")
      .eq("id", id)
      .single();

    if (leadError) {
      return NextResponse.json({ error: leadError.message }, { status: 404 });
    }

    const { data: calls, error: callsError } = await supabase
      .from("simplified_lead_calls")
      .select("*")
      .eq("simplified_lead_id", id)
      .order("called_at", { ascending: false });

    if (callsError) {
      return NextResponse.json({ error: callsError.message }, { status: 500 });
    }

    return NextResponse.json({ lead, calls: calls ?? [] });
  } catch (err) {
    console.error("Get sm-agent lead error:", err);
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

/**
 * Builds the column update for the call-script fields. Only keys present in
 * the body are touched, so a partial save never wipes other captured data.
 * Returns an error string for a value that can't be stored.
 */
function buildLeadFieldsUpdate(body: Record<string, unknown>): { update: Record<string, unknown>; error?: string } {
  const update: Record<string, unknown> = {};

  for (const key of LEAD_TEXT_FIELDS) {
    if (!(key in body)) continue;
    const value = cleanText(body[key]);
    if (value && ENUM_FIELDS[key] && !ENUM_FIELDS[key].includes(value)) {
      return { update, error: `Invalid value for ${key}` };
    }
    update[key] = value;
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
    if (value === undefined) return { update, error: `Invalid number for ${key}` };
    update[key] = value;
  }

  for (const key of LEAD_DATE_FIELDS) {
    if (!(key in body)) continue;
    const value = cleanDate(body[key]);
    if (value === undefined) return { update, error: `Invalid date for ${key}` };
    update[key] = value;
  }

  for (const key of LEAD_ARRAY_FIELDS) {
    if (key in body) update[key] = cleanTextArray(body[key]);
  }

  if ("assigned_agent_id" in body) {
    const owner = cleanText(body.assigned_agent_id);
    if (owner && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(owner)) {
      return { update, error: "Invalid lead owner" };
    }
    update.assigned_agent_id = owner;
  }

  if ("properties" in body) {
    if (!Array.isArray(body.properties) || body.properties.length > MAX_PROPERTIES) {
      return { update, error: "Invalid properties" };
    }
    update.properties = (body.properties as Record<string, unknown>[])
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
    if (!Array.isArray(body.ota_listings)) return { update, error: "Invalid ota_listings" };
    update.ota_listings = (body.ota_listings as Record<string, unknown>[])
      .map((o) => ({
        ota: cleanText(o?.ota) ?? "",
        other_name: cleanText(o?.other_name) ?? undefined,
        listed: ["yes", "no", "not_sure"].includes(String(o?.listed)) ? String(o?.listed) : "not_sure",
        listings: cleanInt(o?.listings) ?? null,
      }))
      .filter((o) => o.ota);
  }

  return { update };
}

/**
 * Direct stage + lead-details update — the primary way agents work a lead.
 * Accepts the stage, notes and any of the call-script fields (see
 * lead-options.ts); only the keys sent are changed. This does not write a
 * simplified_lead_calls history row.
 * Only sm_agent may update (also enforced in the DB by
 * trg_guard_simplified_lead_status_change). A status change on a Meta lead is
 * reported back to Meta as a CRM lead event.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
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
      return NextResponse.json(
        { error: "Only sm_agent users can update a lead's status" },
        { status: 403 }
      );
    }

    const body = await request.json();
    const status = typeof body.status === "string" ? body.status : "";
    if (!isLeadStatus(status)) {
      return NextResponse.json({ error: "Invalid status" }, { status: 400 });
    }

    const { update: fieldsUpdate, error: fieldsError } = buildLeadFieldsUpdate(body);
    if (fieldsError) {
      return NextResponse.json({ error: fieldsError }, { status: 400 });
    }
    if (status === "lost" && "lost_reason" in body && !fieldsUpdate.lost_reason) {
      return NextResponse.json({ error: "Lost Reason is required for a lost lead" }, { status: 400 });
    }

    const { data: profile } = await supabase
      .from("users")
      .select("full_name, email")
      .eq("id", user.id)
      .single();
    const updaterProfile = profile as { full_name: string | null; email: string } | null;
    const updaterName = updaterProfile?.full_name || updaterProfile?.email || "Unknown";

    const { data: existing } = await supabase
      .from("simplified_leads")
      .select("status, name, phone, email, organization_id, meta_lead_id, raw_data")
      .eq("id", id)
      .single();
    const existingLead = existing as {
      status: string;
      name: string | null;
      phone: string | null;
      email: string | null;
      organization_id: string;
      meta_lead_id: string | null;
      raw_data: Record<string, string> | null;
    } | null;

    const update: Record<string, unknown> = {
      ...fieldsUpdate,
      status,
      updated_by: user.id,
      updated_by_name: updaterName,
    };
    if (existingLead?.status !== status && (status === "lost" || status === "won")) {
      update.resolved_at = new Date().toISOString();
    }
    if (typeof body.notes === "string") {
      update.call_form_response = { notes: body.notes };
    }

    const { data, error } = await supabase
      .from("simplified_leads")
      .update(update as never)
      .eq("id", id)
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    if (existingLead?.organization_id) {
      const leadLabel = existingLead.name || existingLead.phone || "lead";
      void logAudit({
        organizationId: existingLead.organization_id,
        actorId: user.id,
        actorRole: resolvePrimaryAuditRole(roleNames),
        category: "leads",
        eventType: "simplified_lead_updated",
        description:
          existingLead.status !== status
            ? `${updaterName} changed "${leadLabel}" status from ${existingLead.status} to ${status}`
            : `${updaterName} updated "${leadLabel}" (lead details)`,
        targetType: "simplified_lead",
        targetId: id,
        targetLabel: leadLabel,
        metadata: {
          previous_status: existingLead.status,
          new_status: status,
          notes: typeof body.notes === "string" ? body.notes : undefined,
        },
        request,
      });
    }

    if (existingLead && existingLead.status !== status) {
      const admin = getAdminClientSafe();
      // Awaited (not fire-and-forget): serverless functions can be frozen as
      // soon as the response is sent. A Meta failure never fails the update.
      if (admin) {
        const result = await sendLeadStatusEvent(admin, { ...existingLead, status });
        if (result.error) console.error("Meta CRM lead event failed:", result.error);
      }
    }

    return NextResponse.json({ lead: data });
  } catch (err) {
    console.error("Update sm-agent lead status error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
