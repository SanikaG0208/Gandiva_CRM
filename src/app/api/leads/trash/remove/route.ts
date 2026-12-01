import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { authorizeTrashAccess, parseLeadIds, removeLeadsFromTrash } from "@/lib/leads/lead-trash";
import { getActorLabel, logLeadStatusEvents } from "@/lib/lead-activity-log";
import { logAudit } from "@/lib/audit/log";

export const dynamic = "force-dynamic";

/**
 * Removes leads from Trash. The lead is NOT deleted from the database: it stays flagged
 * lead_is_mark_as_deleted = true and is simply no longer shown in Trash either.
 */
export async function POST(request: Request) {
  try {
    const auth = await authorizeTrashAccess();
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const { ctx } = auth;

    const leadIds = parseLeadIds(await request.json().catch(() => ({})));
    if (leadIds.length === 0) {
      return NextResponse.json({ error: "At least one lead id is required" }, { status: 400 });
    }

    const removed = await removeLeadsFromTrash(ctx, leadIds);
    if (removed.length === 0) {
      return NextResponse.json({ error: "Lead(s) not found in Trash" }, { status: 404 });
    }

    await logLeadStatusEvents(ctx.admin, {
      leadIds: removed,
      changedBy: ctx.userId,
      actorName: await getActorLabel(await createClient(), ctx.userId),
      actorRole: ctx.actorRole,
      before: "In Trash",
      after: "Removed from Trash",
    });
    void logAudit({
      organizationId: ctx.orgId,
      actorId: ctx.userId,
      actorRole: ctx.actorRole,
      category: "leads",
      eventType: "lead_removed_from_trash",
      description: `Removed ${removed.length} lead${removed.length === 1 ? "" : "s"} from Trash (kept in database, soft-deleted)`,
      targetType: "lead",
      targetLabel: `${removed.length} lead(s)`,
      metadata: { lead_ids: removed, source: "lead_trash" },
      request,
    });

    return NextResponse.json({ success: true, removed: removed.length });
  } catch (err) {
    console.error("Lead trash remove error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
