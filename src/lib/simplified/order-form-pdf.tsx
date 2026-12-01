"use client";

import React from "react";
import { Document, Font, Page, StyleSheet, Text, View, pdf } from "@react-pdf/renderer";
import { PLANS, inr, quote, type BillingCycle, type PlanType } from "./order-fees";

// Noto Sans is used (not the built-in Helvetica) because Helvetica has no ₹ glyph.
Font.register({
  family: "NotoSans",
  fonts: [
    { src: "/fonts/NotoSans-Regular.ttf" },
    { src: "/fonts/NotoSans-Bold.ttf", fontWeight: "bold" },
  ],
});
// No automatic hyphenation: keeps words (and the long URLs) intact.
Font.registerHyphenationCallback((word) => [word]);

const NAVY = "#1F3F7A";
const BLUE = "#2F5FA8";
const SHADE = "#D5E0F0";
const TEXT = "#111827";
const TBC = "[TO COMPLETE]";

const COMPANY = {
  name: "Simplified Management Private Limited",
  cin: "U62099PN2026PTC254686",
  gstin: "24AAHCB0758N1ZG",
  address: "805, 8th Floor, SkyVista, Viman Nagar, Pune, Maharashtra 411014",
  email: "info@simplifiedmanagement.in",
  signatory: { name: "Sanket Modi", designation: "Managing Director", email: "sanket@simplifiedmanagement.in" },
};

const s = StyleSheet.create({
  page: { fontFamily: "NotoSans", fontSize: 8.6, color: TEXT, paddingTop: 34, paddingBottom: 52, paddingHorizontal: 52, lineHeight: 1.35 },
  headerBrand: { textAlign: "right", fontWeight: "bold", fontSize: 8, color: BLUE, marginBottom: 22 },
  title: { fontSize: 21, fontWeight: "bold", color: NAVY, lineHeight: 1.25, paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: BLUE, marginBottom: 12 },
  subtitle: { marginBottom: 20 },
  intro: { marginBottom: 18 },
  sectionTitle: { fontSize: 10, fontWeight: "bold", color: NAVY, marginBottom: 4 },
  table: { marginBottom: 16 },
  tr: { flexDirection: "row", paddingVertical: 3.5, paddingHorizontal: 6 },
  tdLabel: { width: "50%", fontWeight: "bold", color: NAVY, paddingRight: 8 },
  tdValue: { width: "50%", color: NAVY },
  bold: { fontWeight: "bold" },
  clauseTitle: { fontSize: 13, fontWeight: "bold", color: NAVY, marginTop: 10, marginBottom: 3 },
  clauseBody: { marginBottom: 2 },
  ackTitle: { fontSize: 10, fontWeight: "bold", color: NAVY, marginTop: 14, marginBottom: 3 },
  sigTable: { borderWidth: 0.7, borderColor: "#111827", marginTop: 4 },
  sigRow: { flexDirection: "row", borderTopWidth: 0.7, borderTopColor: "#111827" },
  sigCell: { width: "50%", padding: 4, minHeight: 20 },
  footer: { position: "absolute", left: 52, right: 52, bottom: 24, textAlign: "center", fontSize: 8 },
});

/** Everything the form needs. Any text may be empty: it then prints as a [TO COMPLETE] / blank line. */
export interface OrderFormData {
  orderNumber: string;
  orderDate: string; // YYYY-MM-DD
  legalName: string;
  customerType: string; // label, e.g. "Individual"
  pan: string;
  gstin: string;
  address: string;
  properties: string; // one per line
  plan: PlanType;
  quantity: number | null; // Listings (Owners) or rooms (Hotels)
  billing: BillingCycle;
  propertiesCount: number | null;
  users: number | null;
  channels: string;
  serviceStartDate: string | null; // YYYY-MM-DD (trial start)
  trialMonths?: number; // free trial length in calendar months, default 2
  setupNote: string;
  billingContact: string;
  operationsContact: string;
  legalContact: string;
  accountManager: string;
  signerName: string;
  signerDesignation: string;
  signerEmail: string;
  signerPhone: string;
}

function longDate(iso: string | null): string {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

/** Adds whole months to a YYYY-MM-DD date (clamped to month end). */
function addMonths(iso: string, months: number): Date {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const target = new Date(y, m - 1 + months, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(d, last));
  return target;
}
const addDays = (dt: Date, days: number) => new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + days);
const isoOf = (dt: Date) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
const fmt = (dt: Date | null) => (dt ? longDate(isoOf(dt)) : TBC);
const ordinal = (n: number) => {
  const v = n % 100;
  const suf = ["th", "st", "nd", "rd"];
  return n + (suf[(v - 20) % 10] || suf[v] || suf[0]);
};

const Row = ({ label, children, shaded, first, last }: { label: string; children: React.ReactNode; shaded: boolean; first: boolean; last: boolean }) => (
  <View
    style={[
      s.tr,
      shaded ? { backgroundColor: SHADE } : {},
      first ? { borderTopWidth: 1, borderTopColor: BLUE } : {},
      last ? { borderBottomWidth: 1, borderBottomColor: BLUE } : {},
    ]}
  >
    <Text style={s.tdLabel}>{label}</Text>
    <Text style={s.tdValue}>{children}</Text>
  </View>
);

const CLAUSES: [string, string][] = [
  ["1. Contract formation and precedence", "The Customer represents that its signatory is authorised to bind the legal entity identified in the Schedule. This Agreement takes effect on the later of signature by both parties or electronic acceptance by an authorised representative, without changing the expressly agreed Service Commencement Date. The Schedule prevails for customer-specific commercial terms; these operative terms prevail over conflicting website terms unless the parties expressly agree otherwise in writing. The Provider’s Terms of Service, Data Processing Agreement and Privacy Policy apply only to the extent supplied or made accessible to the Customer at acceptance; material later changes do not retrospectively amend agreed fees or risk allocation."],
  ["2. Licence and permitted use", "Subject to compliance and payment, Provider grants a limited, non-exclusive, non-transferable, revocable right to access the hosted PMS for the subscribed property, rooms and authorised users during the term. No software ownership or source-code rights transfer. Customer must not resell, sublicense, reverse engineer, scrape, interfere with security, share credentials or use the PMS unlawfully. Excess rooms, properties, users, modules and integrations require written commercial approval and may attract additional charges."],
  ["3. Trial and automatic conversion", "The trial runs for the exact dates in the Schedule and expires automatically without a separate reminder or fresh signature. Unless Customer cancels in writing at least 7 calendar days before trial expiry, the subscription converts automatically to a paid monthly subscription on the First Paid Subscription Period date. Provider may send courtesy reminders, but failure to send or receive one does not extend the trial. The trial is limited to the stated scope and may not be repeatedly claimed by the same Customer or property without written consent."],
  ["3A. Trial access, Basic PMS scope and optional premium add-ons", "During the free trial, Provider may enable access to its complete PMS software suite, including advanced and premium modules, on a temporary evaluation-only basis. This trial access does not form part of the purchased subscription and does not create any right to continued use of premium features after the trial. On the first paid subscription date stated in the Schedule, Customer’s account will automatically transition to the Basic PMS plan only, at the agreed Basic PMS subscription fee. Provider may disable, restrict or remove trial-only premium features at that time without this constituting a service reduction, breach or grounds for a refund. Premium modules, advanced tools, higher usage limits and other add-ons are available only if separately selected and expressly accepted by Customer in writing or through an authenticated in-product purchase flow identifying the feature, price, applicable taxes, effective date and billing frequency. No premium add-on charge will be debited without such affirmative authorisation and any required payment-mandate approval. Any third-party channel connection or integration is included only to the extent expressly stated in the Basic PMS feature schedule supplied at acceptance. Customer should assess which functions are included in Basic PMS before trial expiry. Provider may give advance notice of the impending feature transition as a courtesy, but such notice is not a condition of the transition."],
  ["4. Express recurring-payment consent", "By signing the separate authorisation immediately below and completing an approved e-mandate or equivalent recurring-payment setup with Provider’s payment processor, Customer expressly authorises collection of the subscription fee, applicable taxes and separately approved recurring plan charges on each billing date until cancellation becomes effective. The payment processor/bank controls mandate authentication, pre-debit notices, applicable thresholds, cancellation and other RBI/network requirements. No debit shall be initiated solely on the strength of this contract where an independently authenticated mandate is legally required. Provider shall not unilaterally debit unapproved one-off fees, penalties or materially increased charges through an existing mandate unless permitted by the mandate and applicable law."],
  ["5. Charges, taxes and billing", "Subscription fees are billed in advance and are exclusive of applicable GST. Customer shall provide correct tax and invoicing details and bear applicable taxes other than taxes on Provider’s income. Any tax-rate change is reflected in invoices. Price changes require at least 30 days’ advance written notice and apply no earlier than the next renewal; if the change requires a new mandate authorisation, Provider shall obtain it. Invoices and payment receipts may be sent electronically. There is no promise of perpetual pricing."],
  ["6. Payment failure, suspension and reinstatement", "If an authorised debit fails, Provider may retry only as permitted by the mandate and payment network, notify Customer and request an alternative payment method. Undisputed amounts remain payable within 7 days of invoice. Provider may suspend access after 7 days’ written notice of overdue payment, except for urgent fraud/security concerns. Suspension does not extinguish accrued fees. Provider may charge simple late interest at 1.5% per month or the maximum lawful rate, whichever is lower, on overdue undisputed amounts. Restoration may require settlement of dues and technical reactivation; Provider will take reasonable steps to preserve Customer data during suspension."],
  ["7. Renewal, cancellation and refunds", "After trial conversion, the subscription renews for successive periods of the billing frequency in the Schedule unless either party gives written notice at least 7 calendar days before the next renewal date. Cancellation takes effect at the end of the then-current paid period; it stops future renewals and future mandate collections, subject to payment-provider processing. Customer may also revoke its payment mandate through its bank/payment provider, but revocation alone does not discharge charges already due or constitute cancellation notice to Provider. Prepaid fees are non-refundable except where required by law, for Provider’s uncured material breach, or as expressly agreed. Provider may terminate for material breach not cured within 15 days of notice, or immediately for unlawful use or serious security risk."],
  ["8. Customer operational responsibility", "Customer is solely responsible for property licences, guest registrations, taxes, guest safety, rates, taxes configured in PMS, inventory, restrictions, bookings, refunds, overbooking resolution and fulfilment of guest stays. Customer must verify initial migration, mapped room types, channel connections, rate plans and inventory before going live and monitor discrepancies thereafter. Customer shall maintain secure user permissions and promptly report suspected unauthorised access."],
  ["9. Third-party channels and integrations", "Booking.com, MakeMyTrip, Agoda, payment gateways, messaging services and other third parties operate independently and may impose their own terms, permissions, fees, outages, API limits and changes. Provider does not guarantee channel acceptance, uninterrupted synchronisation, ranking, bookings, occupancy or revenue. Customer must promptly reconcile critical reservations and availability. Provider remains responsible for its own proven failure to perform agreed integration services, subject to the liability provisions, and will use commercially reasonable efforts to investigate reported defects."],
  ["10. Availability, support and maintenance", "Provider will use commercially reasonable efforts to maintain the PMS and provide support through notified channels during published support hours. The prior order form refers to a 99.5% monthly uptime target, daily backups and service credits; those commitments shall apply only under a separately furnished, agreed SLA specifying measurement, exclusions, credit calculation and claim procedure. Scheduled maintenance, internet/telecom failures, force majeure and third-party platform failures are excluded from any availability calculation. No guarantee of error-free or uninterrupted service is made."],
  ["11. Data, confidentiality and security", "Customer retains ownership and control of its hotel, booking and guest data. Customer authorises Provider and its approved subprocessors to host, process, transmit and back up such data solely to provide, secure and improve contracted services and comply with law. Each party shall protect the other’s confidential information with reasonable safeguards and disclose it only on a need-to-know basis or as legally required. The parties shall comply with applicable Indian data-protection law according to their respective roles, including lawful collection and guest notices. Provider will notify Customer without undue delay after confirming a personal-data breach affecting Customer data and provide available details reasonably needed for compliance; any statutory deadlines take precedence."],
  ["12. Export, retention and deletion", "On expiry or termination, Customer may request a reasonably usable export of its available data within 30 days, subject to identity verification and payment of undisputed outstanding fees; Provider will not withhold legally required access or exports solely to pressure payment. Provider may delete active Customer data after that 30-day window and ordinarily complete deletion within the following 90 days, except for backups, security logs and records retained under applicable law, legitimate dispute preservation or documented retention schedules. Customer should independently retain operational records and export data before termination."],
  ["13. Intellectual property and feedback", "Provider and its licensors retain all rights in the PMS, documentation, trademarks, configuration methods and enhancements. Customer retains rights in its supplied data and branding. Customer grants a limited licence to use its data and marks solely to deliver the services; public logo use or case studies require separate permission. Suggestions may be used by Provider without transferring Customer confidential information."],
  ["14. Warranties and exclusions", "Each party warrants it has authority to enter this Agreement. Provider will provide the PMS with reasonable skill and care and materially in accordance with agreed documentation. Except for express obligations and non-excludable statutory rights, the PMS is supplied without warranties of fitness for a particular commercial result, uninterrupted operation, compatibility with every third-party system or guaranteed increase in revenue."],
  ["15. Liability allocation", "Neither party is liable to the other for indirect or consequential loss, loss of anticipated profit, goodwill or business opportunity, to the extent permitted by law. Provider’s aggregate liability arising from this Agreement shall not exceed subscription fees actually paid or payable by Customer in the 12 months immediately preceding the event giving rise to the claim; if fewer than 12 months have elapsed, the cap is the fees paid or payable for that elapsed period, with a minimum cap equal to 3 months of the then-current subscription fee. This cap does not limit fraud, wilful misconduct, liabilities that cannot lawfully be limited, or Customer’s payment obligations. Neither party is excused for its own proven negligence merely because a third-party integration was involved."],
  ["16. Indemnities", "Customer shall defend and indemnify Provider against third-party claims to the extent arising from Customer’s unlawful hotel operations, guest-facing services, inaccurate Customer-supplied content or unauthorised use of the PMS, except to the extent caused by Provider’s breach, negligence or misconduct. Provider shall defend Customer against third-party claims that the unmodified PMS, as supplied and used as authorised, infringes Indian intellectual-property rights, subject to prompt notice, reasonable cooperation and Provider control of defence; Provider may procure rights, modify functionality or terminate the affected feature with a proportionate refund of unused prepaid fees."],
  ["17. Force majeure and changes", "Neither party is liable for delay caused by events beyond reasonable control, excluding obligations to pay accrued amounts. The affected party shall notify the other and mitigate effects. If material service interruption persists for more than 30 consecutive days, either party may terminate the affected service by written notice. Material scope changes require written acceptance; routine security patches and non-material improvements may be deployed without separate approval."],
  ["18. Notices, disputes and governing law", "Formal notices must be sent by email to the notice addresses in the Schedule (or updated by written notice) and are deemed received when delivered without bounce-back, excluding automated out-of-office replies. Parties will first attempt good-faith resolution for 15 days. This Agreement is governed by Indian law and, subject to mandatory statutory forums, courts at Pune, Maharashtra shall have exclusive jurisdiction."],
  ["19. General provisions", "Neither party may assign this Agreement without the other’s prior written consent, not to be unreasonably withheld, except to an affiliate or successor in a bona fide reorganisation with continued performance obligations. Invalid provisions shall be severed without invalidating the remainder. Waiver must be in writing. This Agreement and expressly incorporated policies constitute the entire agreement; amendments require authorised written or authenticated electronic acceptance. Counterparts and valid electronic signatures are permitted."],
];

export function OrderFormDocument({ d }: { d: OrderFormData }) {
  const planInfo = PLANS[d.plan] ?? PLANS.hotels;
  const q = quote({ plan: d.plan, qty: d.quantity, billing: d.billing });
  const annual = d.billing === "annual";
  const money = (n: number | undefined) => (q && n !== undefined ? inr(n) : TBC);

  // Free trial = trialMonths calendar months from the start date.
  const trialMonths = d.trialMonths && d.trialMonths >= 1 ? Math.floor(d.trialMonths) : 2;
  const start = d.serviceStartDate ? d.serviceStartDate.slice(0, 10) : null;
  const trialEnd = start ? addDays(addMonths(start, trialMonths), -1) : null;
  const paidStart = start ? addMonths(start, trialMonths) : null;
  const paidEnd = paidStart ? addDays(addMonths(isoOf(paidStart), annual ? 12 : 1), -1) : null;
  const startShort = start
    ? new Date(start + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "long" })
    : TBC;

  const legalName = d.legalName || TBC;
  const customerCell = [
    `${legalName}${d.customerType ? ` (${d.customerType})` : ""}`,
    `GSTIN ${d.gstin || TBC}`,
    d.address ? d.address.replace(/\s*\n\s*/g, ", ") : TBC,
    `PAN: ${d.pan || TBC}`,
  ].join(" | ");
  const contact = d.billingContact.replace(/,\s*/g, " | ") || TBC;

  const unitCount =
    d.quantity != null ? `up to ${d.quantity} ${d.quantity === 1 ? planInfo.unit : planInfo.unitPlural.toLowerCase()}` : `${planInfo.unitPlural.toLowerCase()} ${TBC}`;
  const props = d.propertiesCount ?? 1;
  const planText =
    `Basic PMS subscription: ${props} ${props === 1 ? "property" : "properties"}, ${unitCount}` +
    `${d.users != null ? ` and ${d.users} named users` : ""}. ` +
    `${d.channels ? `${d.channels} connections are` : "Channel connections are"} included only to the extent expressly supported within the Basic PMS feature schedule; premium modules and advanced features are excluded unless separately purchased.`;

  const feeLines = q ? q.lines : [];
  const per = annual ? "year" : "month";
  const totalText = q ? `${inr(q.base)} plus applicable GST; ${inr(q.total)} at illustrative GST rate of 18%` : TBC;

  const feeRows: [string, string][] =
    d.plan === "hotels" && feeLines.length === 2
      ? [
          ["Monthly platform fee", `${money(feeLines[0].amount)} (for ${d.quantity != null && d.quantity <= 15 ? "1–15" : "16 or more"} rooms)`],
          ["Monthly room fee", `${d.quantity} rooms × ₹100 = ${money(feeLines[1].amount)}`],
        ]
      : feeLines.map((l) => ["Monthly listing fee", `${l.label.replace(/ per month$/, "")} = ${inr(l.amount)}`] as [string, string]);
  const annualRows: [string, string][] =
    q && annual
      ? [
          ["Monthly total", inr(q.monthly)],
          ["12 months", inr(q.gross12)],
          ["Annual billing discount (15%)", `- ${inr(q.annualSaving)}`],
        ]
      : [];

  const rows: [string, React.ReactNode][] = [
    ["Provider", <Text key="p" style={s.bold}>{`${COMPANY.name} | CIN ${COMPANY.cin} | GSTIN ${COMPANY.gstin} | ${COMPANY.address}`}</Text>],
    ["Customer / contracting legal entity", customerCell],
    ["Customer billing and legal notice contact", contact],
    ["Provider notice email", COMPANY.email],
    ["Plan and authorised use", planText],
    [
      "Trial feature access vs paid plan",
      `During the complimentary trial (${startShort}–${fmt(trialEnd)}), Customer may access the full software suite, including premium features enabled by Provider, solely for evaluation. From ${fmt(paidStart)}, the subscription automatically switches to Basic PMS only; premium features cease unless separately ordered and paid for.`,
    ],
    ["Service commencement / trial start", longDate(start) || TBC],
    ["Free trial period", `${longDate(start) || TBC} through ${fmt(trialEnd)} (both dates inclusive); ${trialMonths} calendar month${trialMonths === 1 ? "" : "s"}`],
    ["First paid subscription period", `${fmt(paidStart)} through ${fmt(paidEnd)}`],
    ["First scheduled auto-debit", `${fmt(paidStart)}, or next permitted processing date under the registered mandate`],
    [
      "Subsequent billing / renewal",
      annual
        ? `Annually in advance on ${paidStart ? `${ordinal(paidStart.getDate())} ${paidStart.toLocaleDateString("en-GB", { month: "long" })}` : TBC} of each year, subject to payment network processing`
        : `Monthly in advance on the ${paidStart ? ordinal(paidStart.getDate()) : TBC} of each month, subject to payment network processing`,
    ],
    ...feeRows,
    ...annualRows,
    [annual ? "Total annual subscription" : "Total monthly subscription", totalText],
    ["Setup / migration / custom work", d.setupNote || "None included or quoted; any additional services require separate written approval"],
    ["Payment mandate status", "[NOT YET VERIFIED — mandate reference, payment instrument and approval date to be completed]"],
  ];

  const ackFee = q
    ? `${inr(q.base)} plus applicable GST per ${per} (currently ${inr(q.total)} including illustrative 18% GST)`
    : `${TBC} plus applicable GST per ${per}`;

  return (
    <Document title={`PMS Subscription & Recurring Payment Agreement - ${d.legalName}`} author={COMPANY.name}>
      <Page size="A4" style={s.page}>
        <Text style={s.headerBrand} fixed>SIMPLIFIED MANAGEMENT  |  PRIVATE LIMITED</Text>

        <Text style={s.title}>PMS SUBSCRIPTION & RECURRING PAYMENT AGREEMENT</Text>
        <Text style={s.subtitle}>
          Customer-specific subscription schedule and binding service terms | Draft
          {d.orderNumber ? ` | Order No. ${d.orderNumber}` : ""}
          {d.orderDate ? ` | ${longDate(d.orderDate)}` : ""}
        </Text>
        <Text style={s.intro}>
          This Agreement is entered into between Simplified Management Private Limited (the “Provider”) and the Customer identified below. It governs access to the Provider’s property-management software (“PMS”) and any enabled integrations. The Subscription Schedule and clauses below form one agreement.
        </Text>

        <Text style={s.sectionTitle}>A. SUBSCRIPTION SCHEDULE</Text>
        {/* Rows are direct children of the page (no wrapper View) so they flow across pages without leaving a gap. */}
        {rows.map(([label, val], i) => (
          <Row key={label + i} label={label} shaded={i % 2 === 1} first={i === 0} last={i === rows.length - 1}>
            {val}
          </Row>
        ))}

        <Text style={[s.sectionTitle, { marginTop: 16 }]}>B. OPERATIVE TERMS</Text>
        {CLAUSES.map(([title, body]) => (
          // Short clauses stay together with their heading; long ones flow across pages so no gap is left.
          <View key={title} wrap={body.length > 450}>
            <Text style={s.clauseTitle}>{title}</Text>
            <Text style={s.clauseBody}>{body}</Text>
          </View>
        ))}

        <View wrap={false}>
          <Text style={s.ackTitle}>C. EXPLICIT AUTO-DEBIT ACKNOWLEDGEMENT</Text>
          <Text>
            CUSTOMER ACKNOWLEDGEMENT: I understand that the complimentary PMS access ends on {fmt(trialEnd)} and that, unless cancelled in accordance with clause 3, a paid subscription starts on {fmt(paidStart)} at {ackFee}. I authorise Simplified Management Private Limited to request recurring collections through my separately authenticated payment mandate beginning {fmt(paidStart)} and on {annual ? "annual" : "monthly"} renewal dates thereafter, subject to applicable banking and regulatory rules. I understand how to cancel the subscription and revoke the mandate. This acknowledgement does not replace bank/payment-processor authentication. I further acknowledge that full-suite access during the free trial is temporary, that my paid subscription covers BASIC PMS ONLY, and that premium features and modules will require a separate opt-in purchase and additional charges.
          </Text>
          <Text style={{ marginTop: 6 }}>
            Customer authorised signatory initials: __________   Mandate reference: __________________   Mandate activation date: __________
          </Text>
        </View>

        <View wrap={false}>
          <Text style={s.ackTitle}>D. EXECUTION</Text>
          <View style={s.sigTable}>
            <View style={[s.sigRow, { borderTopWidth: 0 }]}>
              <Text style={s.sigCell}>FOR SIMPLIFIED MANAGEMENT PRIVATE LIMITED</Text>
              <Text style={s.sigCell}>FOR CUSTOMER: {legalName.toUpperCase()}</Text>
            </View>
            <View style={s.sigRow}>
              <Text style={s.sigCell}>Authorised signatory: {COMPANY.signatory.name}</Text>
              <Text style={s.sigCell}>Authorised signatory: {d.signerName || "____________________"}</Text>
            </View>
            <View style={s.sigRow}>
              <Text style={s.sigCell}>Designation: {COMPANY.signatory.designation}</Text>
              <Text style={s.sigCell}>Designation: {d.signerDesignation || "[confirm Partner / Proprietor / Director]"}</Text>
            </View>
            <View style={[s.sigRow, { minHeight: 44 }]}>
              <Text style={s.sigCell}>Signature: _______________________</Text>
              <Text style={s.sigCell}>Signature: _______________________</Text>
            </View>
            <View style={s.sigRow}>
              <Text style={s.sigCell}>Date / Place: ____________________</Text>
              <Text style={s.sigCell}>Date / Place: ____________________</Text>
            </View>
            <View style={s.sigRow}>
              <Text style={s.sigCell}>Email: {COMPANY.signatory.email}</Text>
              <Text style={s.sigCell}>Email: {d.signerEmail || "____________________"}</Text>
            </View>
          </View>
        </View>

        <Text style={s.footer} fixed>Simplified Management Private Limited  •  Confidential commercial agreement</Text>
      </Page>
    </Document>
  );
}

/** Safe file name from the client's name, e.g. "Yatin Bansal - Subscription Order Form.pdf". */
export function orderFormFileName(customerName: string): string {
  const clean = customerName.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim() || "Customer";
  return `${clean} - Subscription Order Form.pdf`;
}

export async function downloadOrderFormPdf(data: OrderFormData): Promise<void> {
  const blob = await pdf(<OrderFormDocument d={data} />).toBlob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = orderFormFileName(data.legalName);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
