import * as XLSX from "xlsx";
import { getPropertyValue, getLocation, formatPhone, getLeadSourceInfo } from "./lead-fields";
import { stageLabel } from "./lead-stages";
import {
  BOOKING_PROCESSES,
  DECISION_MAKER_STATUSES,
  EXISTING_SOFTWARE,
  FOLLOW_UP_METHODS,
  GST_STATUSES,
  LEAD_SOURCES,
  LOST_REASONS,
  OTA_PLATFORMS,
  PAYMENT_PLANS,
  PROPERTY_TYPES,
  QUOTATION_TYPES,
  REQUIRED_FEATURES,
  START_TIMELINES,
  YES_NO,
  type LeadOtaListing,
  type LeadProperty,
  type Opt,
} from "./lead-options";

const labelOf = (options: Opt[], value: string | null | undefined): string =>
  value ? options.find((o) => o.value === value)?.label ?? value : "";
const labelsOf = (options: Opt[], values: string[] | null | undefined): string =>
  (values ?? []).map((v) => labelOf(options, v)).join(", ");
const dateOnly = (v: string | null | undefined): string => (v ? new Date(v).toLocaleDateString() : "");

export interface ExportableLead {
  name: string | null;
  phone: string | null;
  email: string | null;
  status: string;
  raw_data: Record<string, string> | null;
  call_form_response: { notes?: string } | null;
  callback_at: string | null;
  updated_by_name: string | null;
  updated_at: string | null;
  created_at: string;
  source?: string | null;
  meta_form_name?: string | null;
  meta_campaign_name?: string | null;
  meta_ad_name?: string | null;
  campaignName?: string;
  // Lead-management fields (optional so older callers still type-check).
  company_name?: string | null;
  lead_source_type?: string | null;
  last_contacted_at?: string | null;
  number_of_properties?: number | null;
  properties?: LeadProperty[] | null;
  total_rooms?: number | null;
  total_beds?: number | null;
  ota_listings?: LeadOtaListing[] | null;
  existing_software?: string[] | null;
  existing_software_other?: string | null;
  website_available?: string | null;
  website_url?: string | null;
  booking_engine_available?: string | null;
  booking_engine_name?: string | null;
  booking_process?: string[] | null;
  required_features?: string[] | null;
  required_features_other?: string | null;
  start_timeline?: string | null;
  target_start_date?: string | null;
  decision_maker_status?: string | null;
  decision_maker_name?: string | null;
  quotation_type?: string | null;
  quotation_amount?: number | string | null;
  payment_plan?: string | null;
  gst_registered?: string | null;
  gstin?: string | null;
  follow_up_method?: string | null;
  next_action?: string | null;
  expected_closing_date?: string | null;
  lost_reason?: string | null;
  lost_reason_other?: string | null;
}

export function buildLeadsExportBuffer(leads: ExportableLead[], includeCampaignColumn: boolean): Buffer {
  const rows = leads.map((lead, index) => {
    const sourceInfo = getLeadSourceInfo(lead);
    return {
    "Sr No": index + 1,
    Name: lead.name || "",
    Phone: formatPhone(lead.phone) || lead.phone || "",
    Email: lead.email || "",
    Property: getPropertyValue(lead.raw_data) || "",
    Location: getLocation(lead.raw_data) || "",
    ...(includeCampaignColumn ? { Campaign: lead.campaignName || "" } : {}),
    Source: sourceInfo.sourceLabel,
    "Meta Form": sourceInfo.formName || "",
    "Meta Campaign": sourceInfo.campaignName || "",
    "Meta Ad": sourceInfo.adName || "",
    Status: stageLabel(lead.status),
    Notes: lead.call_form_response?.notes || "",
    "Last Updated By": lead.updated_by_name || "",
    "Last Updated At": lead.updated_at ? new Date(lead.updated_at).toLocaleString() : "",
    "Callback At": lead.callback_at ? new Date(lead.callback_at).toLocaleString() : "",
    "Created At": lead.created_at ? new Date(lead.created_at).toLocaleString() : "",
    Company: lead.company_name || "",
    "Lead Source": labelOf(LEAD_SOURCES, lead.lead_source_type),
    "Last Contact": lead.last_contacted_at ? new Date(lead.last_contacted_at).toLocaleString() : "",
    "Follow-up Method": labelOf(FOLLOW_UP_METHODS, lead.follow_up_method),
    "Next Action": lead.next_action || "",
    "Expected Closing": dateOnly(lead.expected_closing_date),
    "Lost Reason": lead.lost_reason_other || labelOf(LOST_REASONS, lead.lost_reason),
    "No. of Properties": lead.number_of_properties ?? "",
    Properties: (lead.properties ?? [])
      .map((p) =>
        `${p.name || "Unnamed"} (${[p.city, labelOf(PROPERTY_TYPES, p.type), p.rooms != null ? `${p.rooms} rooms` : "", p.beds != null ? `${p.beds} beds` : ""]
          .filter(Boolean)
          .join(", ")})`
      )
      .join("; "),
    "Total Rooms": lead.total_rooms ?? "",
    "Total Beds": lead.total_beds ?? "",
    "OTA Platforms": (lead.ota_listings ?? [])
      .map((o) => `${o.ota === "others" && o.other_name ? o.other_name : labelOf(OTA_PLATFORMS, o.ota)}: ${o.listed}${o.listings != null ? ` (${o.listings})` : ""}`)
      .join("; "),
    "Existing PMS / CM": [labelsOf(EXISTING_SOFTWARE, lead.existing_software), lead.existing_software_other].filter(Boolean).join(", "),
    Website: labelOf(YES_NO, lead.website_available),
    "Website URL": lead.website_url || "",
    "Booking Engine": labelOf(YES_NO, lead.booking_engine_available),
    "Booking Engine Name": lead.booking_engine_name || "",
    "Booking Process": labelsOf(BOOKING_PROCESSES, lead.booking_process),
    "Required Features": [labelsOf(REQUIRED_FEATURES, lead.required_features), lead.required_features_other].filter(Boolean).join(", "),
    "Start Timeline": labelOf(START_TIMELINES, lead.start_timeline),
    "Target Start Date": dateOnly(lead.target_start_date),
    "Decision Maker": labelOf(DECISION_MAKER_STATUSES, lead.decision_maker_status),
    "Decision Maker Name": lead.decision_maker_name || "",
    "Quotation Type": labelOf(QUOTATION_TYPES, lead.quotation_type),
    "Quotation Amount": lead.quotation_amount ?? "",
    "Payment Plan": labelOf(PAYMENT_PLANS, lead.payment_plan),
    "GST Registered": labelOf(GST_STATUSES, lead.gst_registered),
    GSTIN: lead.gstin || "",
    };
  });

  const sheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "Leads");
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
