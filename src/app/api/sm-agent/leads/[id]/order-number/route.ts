import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAdminClientSafe } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const todayIst = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/**
 * Stand-in number used when the real one can't be stored (e.g. the order-form
 * migration hasn't been run yet): the same lead always gets the same number,
 * so a re-download matches. Real numbers are SM-SA-YYYYMM-NNNN from a counter.
 */
function fallbackNumber(leadId: string): string {
  const digits = leadId.replace(/\D/g, "").padEnd(4, "0").slice(0, 4);
  return `SM-SA-${todayIst().slice(0, 7).replace("-", "")}-${digits}`;
}

/**
 * Returns the lead's Order Form number and date, assigning them the first
 * time the form is downloaded so every later download of the same lead shows
 * the same number. Anyone who can see the lead (row-level security on the
 * read below) may download the form, so this works for view-only roles too —
 * the number itself is written with the service role.
 *
 * Only a lead the caller cannot see is an error. Anything else that goes wrong
 * with the numbering falls back to a stand-in number: the form must always
 * download.
 */
export async function POST(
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

    // Visibility check uses a column that has always existed.
    const { data: base } = await supabase.from("simplified_leads").select("organization_id").eq("id", id).single();
    const organizationId = (base as { organization_id: string } | null)?.organization_id;
    if (!organizationId) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }

    const fallback = () => NextResponse.json({ order_number: fallbackNumber(id), order_date: todayIst(), persisted: false });

    const readIdentity = async () => {
      const { data, error } = await supabase
        .from("simplified_leads")
        .select("order_number, order_date")
        .eq("id", id)
        .single();
      return error ? null : (data as { order_number: string | null; order_date: string | null } | null);
    };

    const existing = await readIdentity();
    if (!existing) {
      // The order columns aren't there (migration not run yet).
      return fallback();
    }
    if (existing.order_number && existing.order_date) {
      return NextResponse.json({ order_number: existing.order_number, order_date: existing.order_date, persisted: true });
    }

    const admin = getAdminClientSafe();
    if (!admin) return fallback();

    const { data: orderNumber, error: rpcError } = await admin.rpc(
      "next_simplified_order_number" as never,
      { p_org: organizationId } as never
    );
    if (rpcError || typeof orderNumber !== "string") return fallback();

    // Only fill it if nobody else did in the meantime (two downloads at once).
    await admin
      .from("simplified_leads")
      .update({ order_number: orderNumber, order_date: todayIst() } as never)
      .eq("id", id)
      .is("order_number", null);

    const finalIdentity = await readIdentity();
    return NextResponse.json({
      order_number: finalIdentity?.order_number ?? orderNumber,
      order_date: finalIdentity?.order_date ?? todayIst(),
      persisted: !!finalIdentity?.order_number,
    });
  } catch (err) {
    console.error("Order number error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
