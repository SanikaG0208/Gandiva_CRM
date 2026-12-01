// Dropdown vocabularies and the shape of the lead-management fields captured
// by Simplified Management agents. Values are stored as the `value` strings.

export interface Opt {
  value: string;
  label: string;
}

const opts = (labels: string[]): Opt[] =>
  labels.map((label) => ({ value: label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""), label }));

export const YES_NO: Opt[] = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
];
export const YES_NO_NOT_SURE: Opt[] = [...YES_NO, { value: "not_sure", label: "Not Sure" }];

export const LEAD_SOURCES = opts(["Meta", "Website / Organic", "Referral", "Inbound Call", "WhatsApp", "Partner", "Others"]);
export const PROPERTY_TYPES = opts(["Hotel", "Resort", "Homestay", "Villa", "Apartment", "Hostel", "PG / Dormitory", "Guest House", "Others"]);
export const OTA_PLATFORMS = opts(["Airbnb", "Booking.com", "MakeMyTrip", "Goibibo", "Agoda", "Expedia", "Vrbo", "StayVista", "Others"]);
export const EXISTING_SOFTWARE = opts([
  "None / Manual",
  "eZee",
  "Hotelogix",
  "RMS Cloud",
  "Cloudbeds",
  "Staah",
  "SiteMinder",
  "RateGain",
  "Others",
]);
export const BOOKING_PROCESSES = opts(["OTAs", "Website", "Phone Calls", "WhatsApp", "Walk-ins", "Travel Agents"]);
export const REQUIRED_FEATURES = opts([
  "PMS",
  "Channel Manager",
  "OTA Connectivity",
  "Booking Engine",
  "Multi-property Management",
  "Others",
]);
export const START_TIMELINES = [
  { value: "asap", label: "ASAP" },
  { value: "within_8_10_days", label: "Within 8–10 days" },
  { value: "this_month", label: "This month" },
  { value: "next_month", label: "Next month" },
  { value: "later", label: "Later" },
];
export const DECISION_MAKER_STATUSES = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
  { value: "shared", label: "Shared Decision" },
];
export const QUOTATION_TYPES = opts(["Standard", "Custom", "Revised"]);
export const PAYMENT_PLANS = opts(["Monthly", "Quarterly", "Half-yearly", "Annual", "Custom"]);
export const GST_STATUSES = [...YES_NO, { value: "applied_for", label: "Applied For" }, { value: "not_sure", label: "Not Sure" }];
export const CUSTOMER_TYPES = opts(["Individual", "Proprietorship", "Partnership", "LLP", "Private Limited Company", "Public Limited Company"]);
export const PLAN_TYPES: Opt[] = [
  { value: "owners", label: "Owners: priced per Listing" },
  { value: "hotels", label: "Hotels: platform fee + per room" },
];
export const BILLING_CYCLES: Opt[] = [
  { value: "monthly", label: "Monthly" },
  { value: "annual", label: "Annual, 15% off, paid yearly" },
];
export const FOLLOW_UP_METHODS = opts(["Call", "WhatsApp", "Email"]);
export const LOST_REASONS = opts([
  "Price too high",
  "Using competitor",
  "No budget",
  "Not interested",
  "Not decision maker",
  "Not in this business",
  "No response",
  "Others",
]);

export interface LeadProperty {
  name: string;
  city: string;
  type: string;
  rooms: number | null;
  beds: number | null;
}

export interface LeadOtaListing {
  ota: string;
  other_name?: string;
  listed: string; // yes | no | not_sure
  listings: number | null;
}

/** Scalar columns on simplified_leads editable through the agent drawer. */
export const LEAD_TEXT_FIELDS = [
  "name",
  "phone",
  "email",
  "company_name",
  "lead_source_type",
  "lead_source_other",
  "website_available",
  "website_url",
  "booking_engine_available",
  "booking_engine_name",
  "existing_software_other",
  "required_features_other",
  "start_timeline",
  "decision_maker_status",
  "decision_maker_name",
  "quotation_type",
  "payment_plan",
  "gst_registered",
  "gstin",
  "follow_up_method",
  "next_action",
  "lost_reason",
  "lost_reason_other",
  // Order form: customer, signer, contacts and plan
  "customer_type",
  "pan",
  "billing_address",
  "billing_contact",
  "operations_contact",
  "legal_contact",
  "signer_name",
  "signer_designation",
  "signer_email",
  "signer_phone",
  "plan_type",
  "billing_cycle",
  "setup_note",
] as const;

export const LEAD_NUMBER_FIELDS = [
  "number_of_properties",
  "total_rooms",
  "total_beds",
  "users_limit",
  "plan_quantity",
  "quotation_amount",
] as const;

/** Number fields that may carry decimals (money); the rest are whole numbers. */
export const LEAD_DECIMAL_FIELDS: readonly string[] = ["quotation_amount"];

/** ISO date/timestamp columns. */
export const LEAD_DATE_FIELDS = [
  "last_contacted_at",
  "callback_at",
  "expected_closing_date",
  "target_start_date",
] as const;

export const LEAD_ARRAY_FIELDS = ["existing_software", "booking_process", "required_features"] as const;
