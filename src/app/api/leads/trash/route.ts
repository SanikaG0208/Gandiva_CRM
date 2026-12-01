import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { authorizeTrashAccess } from "@/lib/leads/lead-trash";

export const dynamic = "force-dynamic";

interface TrashLeadRow {
  id: string;
  lead_id: string | null;
  name: string | null;
  first_name: string | null;
  last_name: string | null;
  company_name: string | null;
  email: string | null;
  campaign_id: string;
  trashed_at: string | null;
  trashed_by: string | null;
}

/** Only the campaigns that currently have at least one lead in Trash (for the filter dropdown). */
async function campaignsWithTrash(
  admin: SupabaseClient,
  orgId: string,
  campaignIds: string[]
): Promise<{ id: string; name: string }[]> {
  const withTrash = new Set<string>();
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from("leads")
      .select("campaign_id")
      .eq("organization_id", orgId)
      .eq("lead_is_mark_as_deleted", true)
      .eq("lead_in_trash", true)
      .in("campaign_id", campaignIds)
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) break;
    const rows = (data ?? []) as { campaign_id: string }[];
    rows.forEach((r) => withTrash.add(r.campaign_id));
    if (rows.length < PAGE) break;
  }
  if (withTrash.size === 0) return [];
  const { data } = await admin.from("campaigns").select("id, name").in("id", [...withTrash]).order("name");
  return ((data ?? []) as { id: string; name: string }[]).map((c) => ({ id: c.id, name: c.name }));
}

/**
 * The caller's Trash: leads a Team Leader / Senior Team Leader deleted from campaigns assigned to them
 * (lead_is_mark_as_deleted = true and lead_in_trash = true), newest first.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeTrashAccess();
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const { admin, orgId, campaignIds } = auth.ctx;

    const sp = request.nextUrl.searchParams;
    const page = Math.max(1, parseInt(sp.get("page") ?? "1", 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(sp.get("limit") ?? "20", 10) || 20));
    const campaignFilter = sp.get("campaign_id");
    const q = (sp.get("q") ?? "").trim().replace(/[,()%*]/g, " ");

    if (campaignIds.length === 0 || (campaignFilter && !campaignIds.includes(campaignFilter))) {
      return NextResponse.json({ items: [], pagination: { page, limit, total: 0 }, campaigns: [] });
    }

    let query = admin
      .from("leads")
      .select("id, lead_id, name, first_name, last_name, company_name, email, campaign_id, trashed_at, trashed_by", {
        count: "exact",
      })
      .eq("organization_id", orgId)
      .eq("lead_is_mark_as_deleted", true)
      .eq("lead_in_trash", true)
      .in("campaign_id", campaignFilter ? [campaignFilter] : campaignIds)
      .order("trashed_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false })
      .range((page - 1) * limit, page * limit - 1);
    if (q) {
      query = query.or(
        ["name", "first_name", "last_name", "company_name", "email", "lead_id"].map((c) => `${c}.ilike.%${q}%`).join(",")
      );
    }

    const { data, count, error } = await query;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const rows = (data ?? []) as unknown as TrashLeadRow[];

    const campaignIdsOnPage = [...new Set(rows.map((r) => r.campaign_id))];
    const userIds = [...new Set(rows.map((r) => r.trashed_by).filter((v): v is string => !!v))];
    const [campaignsRes, usersRes, filterCampaigns] = await Promise.all([
      campaignIdsOnPage.length
        ? admin.from("campaigns").select("id, name").in("id", campaignIdsOnPage)
        : Promise.resolve({ data: [] }),
      userIds.length ? admin.from("users").select("id, full_name, email").in("id", userIds) : Promise.resolve({ data: [] }),
      campaignsWithTrash(admin, orgId, campaignIds),
    ]);
    const campaignName = new Map(((campaignsRes.data ?? []) as { id: string; name: string }[]).map((c) => [c.id, c.name]));
    const userName = new Map(
      ((usersRes.data ?? []) as { id: string; full_name: string | null; email: string | null }[]).map((u) => [
        u.id,
        u.full_name?.trim() || u.email || "Unknown",
      ])
    );

    const items = rows.map((r) => ({
      id: r.id,
      lead_id: r.lead_id,
      name: r.name?.trim() || [r.first_name, r.last_name].filter(Boolean).join(" ").trim() || null,
      company_name: r.company_name,
      email: r.email,
      campaign_id: r.campaign_id,
      campaign_name: campaignName.get(r.campaign_id) ?? "",
      trashed_at: r.trashed_at,
      trashed_by_name: r.trashed_by ? (userName.get(r.trashed_by) ?? "Unknown") : null,
    }));

    return NextResponse.json({
      items,
      pagination: { page, limit, total: count ?? items.length },
      campaigns: filterCampaigns,
    });
  } catch (err) {
    console.error("Lead trash list error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
