// Rate card from Subscription Agreement Schedule B (13 Oct 2026), shared by the
// Order Form PDF and the Plan & Pricing section of the lead form.
// No discount, override or custom price lives here: any change to the rate card
// needs Shaun's word first.
export const GST_RATE = 0.18;
export const ANNUAL_DISCOUNT = 0.15;

export type PlanType = "owners" | "hotels";
export type BillingCycle = "monthly" | "annual";

export const PLANS: Record<PlanType, { label: string; unit: string; unitPlural: string; quantityLabel: string }> = {
  owners: { label: "Owners (per Listing)", unit: "Listing", unitPlural: "Listings", quantityLabel: "Number of Listings" },
  hotels: { label: "Hotels (platform fee + per room)", unit: "room", unitPlural: "rooms", quantityLabel: "Number of rooms" },
};

export interface OrderQuote {
  plan: PlanType;
  qty: number;
  billing: BillingCycle;
  lines: { label: string; amount: number }[];
  monthly: number;
  gross12: number;
  base: number;
  gst: number;
  total: number;
  periodLabel: string;
  annualSaving: number;
}

export function quote(input: { plan: string | null; qty: number | string | null; billing: string | null }): OrderQuote | null {
  const qty = Math.floor(Number(input.qty));
  const plan = input.plan as PlanType;
  if (!PLANS[plan] || !(qty >= 1)) return null;
  const lines: { label: string; amount: number }[] = [];
  let monthly: number;
  if (plan === "owners") {
    const rate = qty <= 10 ? 799 : 499;
    monthly = qty * rate;
    lines.push({ label: `${qty} ${qty === 1 ? "Listing" : "Listings"} × ₹${rate} per month`, amount: monthly });
  } else {
    const fee = qty <= 15 ? 1000 : 3000;
    lines.push({ label: `Platform fee (${qty <= 15 ? "1 to 15" : "16 or more"} rooms)`, amount: fee });
    lines.push({ label: `${qty} ${qty === 1 ? "room" : "rooms"} × ₹100 per month`, amount: qty * 100 });
    monthly = fee + qty * 100;
  }
  const annual = input.billing === "annual";
  const gross12 = monthly * 12;
  const base = annual ? Math.round(gross12 * (1 - ANNUAL_DISCOUNT)) : monthly;
  const gst = Math.round(base * GST_RATE);
  return {
    plan,
    qty,
    billing: annual ? "annual" : "monthly",
    lines,
    monthly,
    gross12,
    base,
    gst,
    total: base + gst,
    periodLabel: annual ? "per year, billed annually in advance" : "per month, billed monthly in advance",
    annualSaving: annual ? gross12 - base : 0,
  };
}

export const inr = (n: number) => "₹" + Number(n).toLocaleString("en-IN");
