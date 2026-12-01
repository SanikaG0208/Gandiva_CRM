import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { authorizeTrashAccess, parseLeadIds, restoreLeadsFromTrash } from "@/lib/leads/lead-trash";
import { getActorLabel, logLeadStatusEvents } from "@/lib/lead-activity-log";
import { logAudit } from "@/lib/audit/log";

export const dynamic = "force-dynamic";

/** Restores leads from Trash back into their campaign's normal lists and counts. */
export async function POST(request: Request) {
  try {
    const auth = await authorizeTrashAccess();
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const { ctx } = auth;

    const leadIds = parseLeadIds(await request.json().catch(() => ({})));
    if (leadIds.length === 0) {
      return NextResponse.json({ error: "At least one lead id is required" }, { status: 400 });
    }

    const restored = await restoreLeadsFromTrash(ctx, leadIds);
    if (restored.length === 0) {
      return NextResponse.json({ error: "Lead(s) not found in Trash" }, { status: 404 });
    }

    await logLeadStatusEvents(ctx.admin, {
      leadIds: restored,
      changedBy: ctx.userId,
      actorName: await getActorLabel(await createClient(), ctx.userId),
      actorRole: ctx.actorRole,
      before: "In Trash",
      after: "Restored from Trash",
    });
    void logAudit({
      organizationId: ctx.orgId,
      actorId: ctx.userId,
      actorRole: ctx.actorRole,
      category: "leads",
      eventType: "lead_restored_from_trash",
      description: `Restored ${restored.length} lead${restored.length === 1 ? "" : "s"} from Trash`,
      targetType: "lead",
      targetLabel: `${restored.length} lead(s)`,
      metadata: { lead_ids: restored, source: "lead_trash" },
      request,
    });

    return NextResponse.json({ success: true, restored: restored.length });
  } catch (err) {
    console.error("Lead trash restore error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
