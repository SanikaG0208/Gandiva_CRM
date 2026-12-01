import type { createClient } from "@/lib/supabase/server";
import { isFourCastPlusCampaign } from "@/lib/fourcastplus";

type SupabaseServer = Awaited<ReturnType<typeof createClient>>;

/** Server-side: is this campaign under the 4castplus client (client name + campaign name + client id rules)? */
export async function isFourCastPlusCampaignById(
  supabase: SupabaseServer,
  campaignId: string
): Promise<boolean> {
  const { data } = await supabase
    .from("campaigns")
    .select("name, client_name, client_id")
    .eq("id", campaignId)
    .maybeSingle();
  const c = data as { name: string | null; client_name: string | null; client_id: string | null } | null;
  return !!c && isFourCastPlusCampaign({ name: c.name, clientName: c.client_name, clientId: c.client_id });
}
