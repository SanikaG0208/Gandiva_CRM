import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAdminClientSafe } from "@/lib/supabase/admin";
import { requireFourCastPlusClientViewer } from "@/lib/command/fourcastplus-client-auth";
import {
  canonicalFourCastPlusClientDisposition,
  canonicalFourCastPlusDisposition,
} from "@/lib/fourcastplus";

export const dynamic = "force-dynamic";

const MAX_ROWS = 500;

interface ImportRow {
  lead_id?: unknown;
  lead_disposition?: unknown;
  client_disposition?: unknown;
}

const text = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());

/**
 * Bulk-sets Lead Disposition and the client's own disposition from an uploaded sheet. Only the
 * 4castplus client viewer may call it, only for leads in their own campaigns. Rows are matched by
 * Lead ID. A blank cell leaves that value unchanged; an unrecognised value is skipped and reported.
 */
export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const auth = await requireFourCastPlusClientViewer(supabase);
    if (!auth.ok) return auth.response;

    const body = (await request.json().catch(() => null)) as { rows?: ImportRow[] } | null;
    const rows = Array.isArray(body?.rows) ? body.rows : [];
    if (rows.length === 0) return NextResponse.json({ error: "No rows to import" }, { status: 400 });
    if (rows.length > MAX_ROWS) {
      return NextResponse.json({ error: `Maximum ${MAX_ROWS} rows per import` }, { status: 400 });
    }

    const warnings: string[] = [];
    const wanted = new Map<string, { lead_disposition?: string; client_disposition?: string }>();
    rows.forEach((row, i) => {
      const leadId = text(row.lead_id);
      const line = `Row ${i + 2}`; // +2: header row, and 1-based
      if (!leadId) {
        warnings.push(`${line}: no Lead ID, skipped.`);
        return;
      }
      const entry: { lead_disposition?: string; client_disposition?: string } = {};
      const agentRaw = text(row.lead_disposition);
      if (agentRaw) {
        const v = canonicalFourCastPlusDisposition(agentRaw);
        if (v) entry.lead_disposition = v;
        else warnings.push(`${line} (${leadId}): "${agentRaw}" is not a valid Lead Disposition, ignored.`);
      }
      const clientRaw = text(row.client_disposition);
      if (clientRaw) {
        const v = canonicalFourCastPlusClientDisposition(clientRaw);
        if (v) entry.client_disposition = v;
        else warnings.push(`${line} (${leadId}): "${clientRaw}" is not a valid Your Disposition, ignored.`);
      }
      if (entry.lead_disposition || entry.client_disposition) {
        wanted.set(leadId, { ...wanted.get(leadId), ...entry });
      }
    });

    if (wanted.size === 0) {
      return NextResponse.json({ updated: 0, not_found: [], warnings });
    }

    const admin = getAdminClientSafe();
    if (!admin) return NextResponse.json({ error: "Service unavailable" }, { status: 503 });

    const leadIds = [...wanted.keys()];
    // Email-override → small .in(campaignIds). Bound client → campaigns.client_id join.
    let found: { id: string; lead_id: string }[] | null = null;
    let findError: { message: string } | null = null;
    if (auth.scope.mode === "campaign_ids") {
      if (auth.campaignIds.length === 0) {
        return NextResponse.json({ updated: 0, not_found: leadIds, warnings });
      }
      const res = await admin
        .from("leads")
        .select("id, lead_id, campaign_id")
        .eq("organization_id", auth.orgId)
        .in("campaign_id", auth.campaignIds)
        .eq("lead_is_mark_as_deleted", false)
        .in("lead_id", leadIds);
      found = (res.data ?? null) as { id: string; lead_id: string }[] | null;
      findError = res.error;
    } else if (auth.scope.mode === "client") {
      const res = await admin
        .from("leads")
        .select("id, lead_id, campaign_id, campaigns!inner(client_id)")
        .eq("organization_id", auth.orgId)
        .eq("campaigns.client_id", auth.clientId)
        .eq("lead_is_mark_as_deleted", false)
        .in("lead_id", leadIds);
      found = (res.data ?? null) as { id: string; lead_id: string }[] | null;
      findError = res.error;
    } else {
      return NextResponse.json({ updated: 0, not_found: leadIds, warnings });
    }
    if (findError) return NextResponse.json({ error: findError.message }, { status: 500 });

    const leads = (found ?? []) as { id: string; lead_id: string }[];
    const foundIds = new Set(leads.map((l) => l.lead_id));
    const notFound = [...wanted.keys()].filter((id) => !foundIds.has(id));

    const now = new Date().toISOString();
    let updated = 0;
    // Small batches keep the number of simultaneous writes modest.
    for (let i = 0; i < leads.length; i += 25) {
      const batch = leads.slice(i, i + 25);
      const results = await Promise.all(
        batch.map(async (lead) => {
          const w = wanted.get(lead.lead_id);
          if (!w) return false;
          const update: Record<string, unknown> = {};
          if (w.lead_disposition) update.lead_disposition = w.lead_disposition;
          if (w.client_disposition) {
            update.client_disposition = w.client_disposition;
            update.client_disposition_at = now;
            update.client_disposition_by = auth.userId;
          }
          const { error } = await admin
            .from("leads")
            .update(update as never)
            .eq("id", lead.id);
          if (error) {
            warnings.push(`${lead.lead_id}: could not be saved (${error.message}).`);
            return false;
          }
          return true;
        })
      );
      updated += results.filter(Boolean).length;
    }

    return NextResponse.json({ updated, not_found: notFound, warnings });
  } catch (err) {
    console.error("Disposition import error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
