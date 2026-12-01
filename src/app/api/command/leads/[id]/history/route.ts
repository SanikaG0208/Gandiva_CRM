import { NextResponse, type NextRequest } from "next/server";
import { requireApi } from "@/lib/api/require-api";
import { hasCommandRole } from "@/lib/command/rules-engine";
import { getRoleNames, queryLeadHistory, clampLimit, getProfile } from "@/lib/command/db";
import {
  buildClientViewerCampaignScope,
  guardClientViewerLead,
} from "@/lib/command/client-viewer-scope";
import { toClientSafeLeadHistory } from "@/lib/command/to-client-safe-lead-history";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const auth = await requireApi(request, { scope: "org" });
  if (!auth.ok) return auth.response;
  const { supabase, user } = auth.ctx;

  const userRoles = await getRoleNames(supabase, user.id);
  if (!hasCommandRole(userRoles) && !userRoles.includes("client_viewer")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const profile = await getProfile(supabase, user.id);
  const isClientViewer = userRoles.includes("client_viewer");

  if (isClientViewer) {
    const scope = buildClientViewerCampaignScope(user.email, profile?.client_id ?? null);
    const allowed = await guardClientViewerLead(supabase, scope, id);
    if (!allowed) {
      // Match lead detail: never 403 for id probing.
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
  }

  const sp = request.nextUrl.searchParams;
  const cursor = sp.get("cursor");
  const limit = clampLimit(sp.get("limit") ?? "50");

  try {
    const result = await queryLeadHistory(supabase, id, { limit, cursor });
    const history = isClientViewer
      ? toClientSafeLeadHistory(result.items as unknown as Array<Record<string, unknown>>)
      : result.items;
    return NextResponse.json({
      history,
      nextCursor: isClientViewer ? null : result.nextCursor,
      hasMore: isClientViewer ? false : result.hasMore,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Internal error" },
      { status: 500 }
    );
  }
}
