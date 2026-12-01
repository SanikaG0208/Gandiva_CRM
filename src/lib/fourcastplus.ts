/**
 * 4castplus-specific lead disposition. Agents pick one of these values in the
 * lead form (stored in leads.lead_disposition) for any campaign under the
 * 4castplus client, and the client's Campaign Command Center counts them.
 * Matched by name (like CloudThat AG in cloudthat-ag.ts).
 */

/** Dropdown options. The stored value is the label. */
export const FOURCASTPLUS_LEAD_DISPOSITION_OPTIONS = [
  { value: "Meeting Held", label: "Meeting Held" },
  { value: "To be Connected", label: "To be Connected" },
  { value: "Declined", label: "Declined" },
  { value: "Future", label: "Future" },
  { value: "Future Confirmed", label: "Future Confirmed" },
  { value: "NRPC", label: "NRPC" },
  { value: "DNC", label: "DNC" },
  { value: "Client Reject", label: "Client Reject" },
];

/**
 * Maps whatever was typed or imported ("meeting held", " FUTURE CONFIRMED ") to the exact dropdown
 * value ("Meeting Held"). Returns null for empty or unrecognised text.
 */
export function canonicalFourCastPlusDisposition(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim().replace(/\s+/g, " ").toLowerCase();
  if (!t) return null;
  return FOURCASTPLUS_LEAD_DISPOSITION_OPTIONS.find((o) => o.value.toLowerCase() === t)?.value ?? null;
}
 


/** The client's own disposition (set by the client viewer in the lead drawer; leads.client_disposition). */
export const FOURCASTPLUS_CLIENT_DISPOSITION_OPTIONS = [
  { value: "Meeting Held", label: "Meeting Held" },
  { value: "Active Opportunity", label: "Active Opportunity" },
  { value: "Pipeline", label: "Pipeline" },
  { value: "Nurture", label: "Nurture" },
  { value: "Rejected", label: "Rejected" },
  { value: "NRPC", label: "NRPC" },
  { value: "Not Interested", label: "Not Interested" },
];

export const FOURCASTPLUS_CLIENT_DISPOSITION_VALUES: string[] = FOURCASTPLUS_CLIENT_DISPOSITION_OPTIONS.map(
  (o) => o.value
);

/** Same as canonicalFourCastPlusDisposition, for the client's own list ("not interested" -> "Not Interested"). */
export function canonicalFourCastPlusClientDisposition(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim().replace(/\s+/g, " ").toLowerCase();
  if (!t) return null;
  return FOURCASTPLUS_CLIENT_DISPOSITION_OPTIONS.find((o) => o.value.toLowerCase() === t)?.value ?? null;
}

/**
 * Cards on the 4castplus Campaign Command Center, in display order.
 *
 * Counting rules per card: a lead belongs to a card when its agent Lead Disposition is in `agent` OR
 * the client's own disposition is in `client`. A lead is counted in EVERY card whose rule it matches,
 * so one lead can appear in more than one card (e.g. an Active Opportunity is also a Meeting Held).
 * Anything that matches no card is shown as "Not yet classified".
 * An empty rule means "not defined yet": that card shows 0 and takes no leads.
 */
interface CardRule {
  agent: readonly string[];
  client: readonly string[];
}
export const FOURCASTPLUS_DISPOSITION_CARDS = [
  { key: "meeting_held", title: "Meeting Held", rule: { agent: ["Meeting Held"], client: ["Meeting Held", "Active Opportunity"] } as CardRule },
  { key: "future_confirmed", title: "Future Confirmed", rule: { agent: ["Future Confirmed"], client: [] } as CardRule },
  { key: "active_opportunities", title: "Active Opportunities", rule: { agent: [], client: ["Active Opportunity"] } as CardRule },
  { key: "to_be_rescheduled", title: "To be Rescheduled", rule: { agent: [], client: [] } as CardRule },
  { key: "future_pipeline", title: "Future Pipeline", rule: { agent: ["Future"], client: ["Pipeline"] } as CardRule },
  { key: "deal_closed", title: "Deals Closed", rule: { agent: [], client: [] } as CardRule },
] as const;

export type FourCastPlusCardKey = (typeof FOURCASTPLUS_DISPOSITION_CARDS)[number]["key"];
export type FourCastPlusDispositionCounts = Record<FourCastPlusCardKey, number>;

/** True once at least one card has a counting rule. */
export const FOURCASTPLUS_HAS_CARD_RULES = FOURCASTPLUS_DISPOSITION_CARDS.some(
  (c) => c.rule.agent.length > 0 || c.rule.client.length > 0
);

/** Every card a lead counts toward (empty when it matches none). Case-insensitive. */
export function classifyFourCastPlusLeads(lead: {
  lead_disposition?: string | null;
  client_disposition?: string | null;
}): FourCastPlusCardKey[] {
  const agent = (lead.lead_disposition ?? "").trim().toLowerCase();
  const client = (lead.client_disposition ?? "").trim().toLowerCase();
  return FOURCASTPLUS_DISPOSITION_CARDS.filter(
    (card) =>
      (agent && card.rule.agent.some((v) => v.toLowerCase() === agent)) ||
      (client && card.rule.client.some((v) => v.toLowerCase() === client))
  ).map((card) => card.key);
}

/**
 * The exact identity of the 4castplus client (Clients page, "Client - 18").
 * Every 4castplus-only behaviour (the Command Center cards, the single client row, the all-leads
 * view with its drawer, the client's own disposition, the agents' Lead Disposition dropdown) is
 * gated on this, so no other client or campaign is ever affected.
 */
export const FOURCASTPLUS_CLIENT = {
  id: "eed62538-d2a3-441d-9d26-9a4c8af4486c",
  code: "Client - 18",
  companyName: "4castplus",
  contactEmail: "ken.payne@4castplus.com",
} as const;

const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();

/**
 * A clients row is 4castplus when at least TWO of its id, client code, company
 * name and contact email match. Two, not one, so a stray or renamed record can't
 * match by accident, and one edited field doesn't switch the features off.
 */
export function isFourCastPlusClientRecord(client: {
  id?: string | null;
  client_code?: string | null;
  company_name?: string | null;
  contact_work_email?: string | null;
}): boolean {
  const matches = [
    norm(client.id) === norm(FOURCASTPLUS_CLIENT.id),
    norm(client.client_code) === norm(FOURCASTPLUS_CLIENT.code),
    norm(client.company_name) === norm(FOURCASTPLUS_CLIENT.companyName),
    norm(client.contact_work_email) === norm(FOURCASTPLUS_CLIENT.contactEmail),
  ];
  return matches.filter(Boolean).length >= 2;
}

/**
 * A campaign is under 4castplus when its client name is "4castplus" AND its own
 * name starts with "4castplus" (e.g. "4castplus BANT", "4castplus AG"). If a
 * client id is known it must also be the 4castplus id.
 */
export function isFourCastPlusCampaign(campaign: {
  name?: string | null;
  clientName?: string | null;
  clientId?: string | null;
}): boolean {
  if (norm(campaign.clientName) !== norm(FOURCASTPLUS_CLIENT.companyName)) return false;
  if (!norm(campaign.name).startsWith(norm(FOURCASTPLUS_CLIENT.companyName))) return false;
  if (campaign.clientId && norm(campaign.clientId) !== norm(FOURCASTPLUS_CLIENT.id)) return false;
  return true;
}

/**
 * True only for Ken Payne, the 4castplus client contact: the signed-in user must belong to the
 * 4castplus client (client id) AND have his email. Used for the few things hidden for him alone
 * (for example the Overview page); other 4castplus users and every other client are unaffected.
 */
export function isFourCastPlusKen(user: { clientId?: string | null; email?: string | null } | null | undefined): boolean {
  if (!user) return false;
  return (
    norm(user.clientId) === norm(FOURCASTPLUS_CLIENT.id) &&
    norm(user.email) === norm(FOURCASTPLUS_CLIENT.contactEmail)
  );
}
