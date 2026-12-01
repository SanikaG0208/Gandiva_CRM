import type { SupabaseClient } from "@supabase/supabase-js";
import { chunkIds } from "@/lib/supabase/in-chunks";
import { summarizePacing, type CycleSummaryRow } from "@/lib/campaign/pacing";
import { todayInIst } from "@/lib/campaign/pacing-sync";

/** The two values every campaign table shows: the next pacing date and the current pacing count. */
export interface PacingListFields {
  pacing_next_due_date: string | null;
  pacing_cycle_target: number | null;
}

/**
 * Pacing values for a list of campaigns, computed from their cycle rows. One query per 200 ids.
 * Campaigns without pacing (or without cycles yet) get nulls. The list still loads if the
 * pacing table is missing, so pacing can never take down a campaigns page.
 */
export async function fetchPacingListFields(
  supabase: SupabaseClient,
  campaignIds: string[],
  today: string = todayInIst()
): Promise<Record<string, PacingListFields>> {
  const out: Record<string, PacingListFields> = {};
  for (const id of campaignIds) {
    out[id] = { pacing_next_due_date: null, pacing_cycle_target: null };
  }
  if (campaignIds.length === 0) return out;

  const byCampaign = new Map<string, CycleSummaryRow[]>();
  try {
    for (const idChunk of chunkIds(campaignIds)) {
      const { data, error } = await supabase
        .from("campaign_pacing_cycles")
        .select("campaign_id, cycle_number, due_date, cycle_target, actual_allocated_count, carry_forward_in, carry_forward_out, cycle_status")
        .in("campaign_id", idChunk);
      if (error) {
        console.warn("fetchPacingListFields:", error.message);
        return out;
      }
      for (const row of (data ?? []) as (CycleSummaryRow & { campaign_id: string })[]) {
        const bucket = byCampaign.get(row.campaign_id) ?? [];
        bucket.push(row);
        byCampaign.set(row.campaign_id, bucket);
      }
    }
  } catch (err) {
    console.warn("fetchPacingListFields failed:", err);
    return out;
  }

  for (const [campaignId, cycles] of byCampaign) {
    const summary = summarizePacing(cycles, today);
    out[campaignId] = {
      pacing_next_due_date: summary.nextDueDate,
      pacing_cycle_target: summary.current?.cycle_target ?? null,
    };
  }
  return out;
}
