"use client";

import { useEffect, useMemo, useState } from "react";
import { Button, Checkbox, Col, Collapse, ConfigProvider, DatePicker, Input, InputNumber, Row, Select, Typography, message } from "antd";
import { DeleteOutlined, FilePdfOutlined, PlusOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { STAGE_OPTIONS, type LeadStatus } from "@/lib/marketing/lead-stages";
import { PLANS, inr, quote, type PlanType } from "@/lib/simplified/order-fees";
import { formatPhone } from "@/lib/marketing/lead-fields";
import {
  BOOKING_PROCESSES,
  CUSTOMER_TYPES,
  BILLING_CYCLES,
  PLAN_TYPES,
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
  YES_NO_NOT_SURE,
  type LeadOtaListing,
  type LeadProperty,
} from "@/lib/marketing/lead-options";

const { Text } = Typography;

/** The simplified_leads columns this form reads and writes. */
export interface SmLeadFields {
  id: string;
  status: LeadStatus;
  name: string | null;
  phone: string | null;
  email: string | null;
  company_name: string | null;
  assigned_agent_id: string | null;
  lead_source_type: string | null;
  lead_source_other: string | null;
  number_of_properties: number | null;
  properties: LeadProperty[] | null;
  total_rooms: number | null;
  total_beds: number | null;
  ota_listings: LeadOtaListing[] | null;
  existing_software: string[] | null;
  existing_software_other: string | null;
  website_available: string | null;
  website_url: string | null;
  booking_engine_available: string | null;
  booking_engine_name: string | null;
  booking_process: string[] | null;
  required_features: string[] | null;
  required_features_other: string | null;
  start_timeline: string | null;
  target_start_date: string | null;
  decision_maker_status: string | null;
  decision_maker_name: string | null;
  quotation_type: string | null;
  quotation_amount: number | string | null;
  payment_plan: string | null;
  gst_registered: string | null;
  gstin: string | null;
  last_contacted_at: string | null;
  callback_at: string | null;
  follow_up_method: string | null;
  next_action: string | null;
  expected_closing_date: string | null;
  lost_reason: string | null;
  lost_reason_other: string | null;
  customer_type: string | null;
  pan: string | null;
  billing_address: string | null;
  billing_contact: string | null;
  operations_contact: string | null;
  legal_contact: string | null;
  signer_name: string | null;
  signer_designation: string | null;
  signer_email: string | null;
  signer_phone: string | null;
  plan_type: string | null;
  plan_quantity: number | null;
  billing_cycle: string | null;
  users_limit: number | null;
  setup_note: string | null;
  call_form_response: { notes?: string } | null;
}

interface FormValues {
  status: LeadStatus;
  notes: string;
  name: string;
  phone: string;
  email: string;
  company_name: string;
  assigned_agent_id: string | null;
  lead_source_type: string | null;
  lead_source_other: string;
  number_of_properties: number | null;
  properties: LeadProperty[];
  total_rooms: number | null;
  total_beds: number | null;
  ota_listings: LeadOtaListing[];
  existing_software: string[];
  existing_software_other: string;
  website_available: string | null;
  website_url: string;
  booking_engine_available: string | null;
  booking_engine_name: string;
  booking_process: string[];
  required_features: string[];
  required_features_other: string;
  start_timeline: string | null;
  target_start_date: string | null;
  decision_maker_status: string | null;
  decision_maker_name: string;
  quotation_type: string | null;
  quotation_amount: number | null;
  payment_plan: string | null;
  gst_registered: string | null;
  gstin: string;
  last_contacted_at: string | null;
  callback_at: string | null;
  follow_up_method: string | null;
  next_action: string;
  expected_closing_date: string | null;
  lost_reason: string | null;
  lost_reason_other: string;
  customer_type: string | null;
  pan: string;
  billing_address: string;
  billing_contact: string;
  operations_contact: string;
  legal_contact: string;
  signer_name: string;
  signer_designation: string;
  signer_email: string;
  signer_phone: string;
  plan_type: string;
  plan_quantity: number | null;
  billing_cycle: string;
  users_limit: number | null;
  setup_note: string;
}

function toFormValues(lead: SmLeadFields): FormValues {
  return {
    status: lead.status,
    notes: lead.call_form_response?.notes ?? "",
    name: lead.name ?? "",
    phone: lead.phone ?? "",
    email: lead.email ?? "",
    company_name: lead.company_name ?? "",
    assigned_agent_id: lead.assigned_agent_id,
    lead_source_type: lead.lead_source_type,
    lead_source_other: lead.lead_source_other ?? "",
    number_of_properties: lead.number_of_properties,
    properties: lead.properties ?? [],
    total_rooms: lead.total_rooms,
    total_beds: lead.total_beds,
    ota_listings: lead.ota_listings ?? [],
    existing_software: lead.existing_software ?? [],
    existing_software_other: lead.existing_software_other ?? "",
    website_available: lead.website_available,
    website_url: lead.website_url ?? "",
    booking_engine_available: lead.booking_engine_available,
    booking_engine_name: lead.booking_engine_name ?? "",
    booking_process: lead.booking_process ?? [],
    required_features: lead.required_features ?? [],
    required_features_other: lead.required_features_other ?? "",
    start_timeline: lead.start_timeline,
    target_start_date: lead.target_start_date,
    decision_maker_status: lead.decision_maker_status,
    decision_maker_name: lead.decision_maker_name ?? "",
    quotation_type: lead.quotation_type,
    quotation_amount: lead.quotation_amount === null || lead.quotation_amount === "" ? null : Number(lead.quotation_amount),
    payment_plan: lead.payment_plan,
    gst_registered: lead.gst_registered,
    gstin: lead.gstin ?? "",
    last_contacted_at: lead.last_contacted_at,
    callback_at: lead.callback_at,
    follow_up_method: lead.follow_up_method,
    next_action: lead.next_action ?? "",
    expected_closing_date: lead.expected_closing_date,
    lost_reason: lead.lost_reason,
    lost_reason_other: lead.lost_reason_other ?? "",
    customer_type: lead.customer_type,
    pan: lead.pan ?? "",
    billing_address: lead.billing_address ?? "",
    billing_contact: lead.billing_contact ?? "",
    operations_contact: lead.operations_contact ?? "",
    legal_contact: lead.legal_contact ?? "",
    signer_name: lead.signer_name ?? "",
    signer_designation: lead.signer_designation ?? "",
    signer_email: lead.signer_email ?? "",
    signer_phone: lead.signer_phone ?? "",
    plan_type: lead.plan_type ?? "hotels",
    plan_quantity: lead.plan_quantity ?? null,
    billing_cycle: lead.billing_cycle ?? "monthly",
    users_limit: lead.users_limit ?? 2,
    setup_note: lead.setup_note ?? "",
  };
}

function Field({ label, children, required }: { label: string; children: React.ReactNode; required?: boolean }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
        {label}
        {required && <span style={{ color: "#ef4444" }}> *</span>}
      </Text>
      {children}
    </div>
  );
}

function Question({ children }: { children: React.ReactNode }) {
  return (
    <Text italic type="secondary" style={{ display: "block", marginBottom: 12, fontSize: 13 }}>
      “{children}”
    </Text>
  );
}

function Section({ k, title, icon, children }: { k: string; title: string; icon: string; children: React.ReactNode }) {
  return (
    <Collapse defaultActiveKey={[k]} expandIconPosition="end" style={{ marginBottom: 16 }}>
      <Collapse.Panel
        key={k}
        header={
          <span style={{ fontWeight: 600, fontSize: 14 }}>
            {icon} {title}
          </span>
        }
      >
        {children}
      </Collapse.Panel>
    </Collapse>
  );
}

const FULL = { width: "100%" } as const;

interface Props {
  lead: SmLeadFields;
  onSaved?: (lead: SmLeadFields) => void;
  /** View-only (sm_marketing): every control is disabled and there is no save button. */
  readOnly?: boolean;
  /** Content for the top-left of the form, on the same row as the Download Order Form button (top right). */
  topLeft?: React.ReactNode;
  /** When true the form POSTs to create a new lead instead of PATCHing an existing one. lead.id must be "". */
  createMode?: boolean;
  /** Called after a successful creation. */
  onCreate?: (lead: SmLeadFields) => void;
}

/**
 * Editable lead record for the sm_agent calling script: stage, follow-up,
 * contact, properties, OTAs, software, requirement, decision-maker, commercials
 * and GST. Everything is saved with one PATCH and stays on the lead across
 * stage changes.
 */
export default function LeadManagementForm({ lead, onSaved, readOnly = false, topLeft, createMode = false, onCreate }: Props) {
  const [values, setValues] = useState<FormValues>(() => toFormValues(lead));
  const [initial, setInitial] = useState<FormValues>(() => toFormValues(lead));
  const [saving, setSaving] = useState(false);
  const [agents, setAgents] = useState<{ id: string; name: string }[]>([]);

  // Re-sync when a different lead is opened or the server returns a fresh copy.
  useEffect(() => {
    const next = toFormValues(lead);
    setValues(next);
    setInitial(next);
  }, [lead]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/sm-agent/agents")
      .then((res) => (res.ok ? res.json() : { agents: [] }))
      .then((json) => {
        if (!cancelled) setAgents(json.agents ?? []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) =>
    setValues((prev) => ({ ...prev, [key]: value }));

  const dirty = useMemo(() => JSON.stringify(values) !== JSON.stringify(initial), [values, initial]);

  const agentOptions = useMemo(() => {
    const options = agents.map((a) => ({ value: a.id, label: a.name }));
    // Keep an owner who isn't in the list (e.g. later removed) visible.
    if (values.assigned_agent_id && !options.some((o) => o.value === values.assigned_agent_id)) {
      options.push({ value: values.assigned_agent_id, label: "Current owner" });
    }
    return options;
  }, [agents, values.assigned_agent_id]);

  // --- properties -----------------------------------------------------------
  const updateProperty = (index: number, patch: Partial<LeadProperty>) =>
    set(
      "properties",
      values.properties.map((p, i) => (i === index ? { ...p, ...patch } : p))
    );
  const addProperty = () =>
    set("properties", [...values.properties, { name: "", city: "", type: "", rooms: null, beds: null }]);
  const removeProperty = (index: number) =>
    set(
      "properties",
      values.properties.filter((_, i) => i !== index)
    );

  // --- OTA listings ---------------------------------------------------------
  const selectedOtas = values.ota_listings.map((o) => o.ota);
  const setOtaSelection = (otas: string[]) =>
    set(
      "ota_listings",
      otas.map(
        (ota) => values.ota_listings.find((o) => o.ota === ota) ?? { ota, listed: "yes", listings: null }
      )
    );
  const updateOta = (ota: string, patch: Partial<LeadOtaListing>) =>
    set(
      "ota_listings",
      values.ota_listings.map((o) => (o.ota === ota ? { ...o, ...patch } : o))
    );

  const handleSave = async () => {
    if (values.status === "lost" && !values.lost_reason) {
      message.error("Please select a Lost Reason");
      return;
    }
    if (createMode) {
      if (!values.name.trim() && !values.phone.trim() && !values.email.trim()) {
        message.error("Enter at least a name, phone, or email");
        return;
      }
    }
    setSaving(true);
    try {
      const url = createMode ? "/api/sm-agent/leads" : `/api/sm-agent/leads/${lead.id}`;
      const method = createMode ? "POST" : "PATCH";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const json = await res.json();
      if (!res.ok) {
        message.error(json.error || (createMode ? "Could not create lead" : "Could not update lead"));
        return;
      }
      if (createMode) {
        message.success("Lead created");
        onCreate?.(json.lead);
      } else {
        message.success("Lead updated");
        onSaved?.(json.lead);
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : "Network error");
    } finally {
      setSaving(false);
    }
  };

  const [downloading, setDownloading] = useState(false);
  const [signerSame, setSignerSame] = useState(false);

  /** Account manager on the order form = the Lead Owner. */
  const ownerName = agents.find((a) => a.id === values.assigned_agent_id)?.name ?? "";

  const isPerson = values.customer_type === "individual" || values.customer_type === "proprietorship";
  /** Legal name on the form: the person for an individual / proprietor, otherwise the business. */
  const legalName = (isPerson ? values.name : values.company_name || values.name).trim() || values.company_name.trim();
  const leadPhone = formatPhone(values.phone) ?? "";
  const leadEmail = values.email.trim();

  // "Same as client details": copy the client's own details into the signer lines and lock them.
  useEffect(() => {
    if (!signerSame) return;
    const contact = values.billing_contact;
    const next = {
      signer_name: isPerson ? legalName : contact.split(",")[0].trim() || values.name.trim(),
      signer_email: (contact.match(/[^\s,;<>]+@[^\s,;<>]+\.[^\s,;<>]+/) || [""])[0] || leadEmail,
      signer_phone: (contact.match(/\+?\d[\d\s-]{7,}\d/) || [""])[0].trim() || leadPhone,
    };
    const role = values.customer_type === "individual" ? "Owner" : values.customer_type === "proprietorship" ? "Proprietor" : "";
    setValues((prev) => {
      const designation = prev.signer_designation || role;
      if (
        prev.signer_name === next.signer_name &&
        prev.signer_email === next.signer_email &&
        prev.signer_phone === next.signer_phone &&
        prev.signer_designation === designation
      ) {
        return prev;
      }
      return { ...prev, ...next, signer_designation: designation };
    });
  }, [signerSame, isPerson, legalName, values.billing_contact, values.customer_type, values.name, leadEmail, leadPhone]);

  /** Rooms for a Hotels plan default to the Total Rooms already captured in the call script. */
  const quantity =
    values.plan_quantity ??
    (values.plan_type === "hotels"
      ? values.total_rooms ?? (values.properties.reduce((sum, p) => sum + (p.rooms ?? 0), 0) || null)
      : null);
  const feeQuote = quote({ plan: values.plan_type, qty: quantity, billing: values.billing_cycle });
  const plan = PLANS[values.plan_type as PlanType] ?? PLANS.hotels;
  const [trialMonths, setTrialMonths] = useState<number | null>(2);
  const [legalNameEdit, setLegalNameEdit] = useState<string | null>(null);
  const [propertiesEdit, setPropertiesEdit] = useState<string | null>(null);
  const [channelsEdit, setChannelsEdit] = useState<string | null>(null);
  const [accountManagerEdit, setAccountManagerEdit] = useState<string | null>(null);
  const [orderDateEdit, setOrderDateEdit] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);

  const derivedProperties = values.properties
    .filter((p) => p.name || p.city)
    .map((p) => [p.name, p.city, PROPERTY_TYPES.find((o) => o.value === p.type)?.label ?? p.type].filter(Boolean).join(", "))
    .join("\n");
  const derivedChannels = values.ota_listings
    .filter((o) => o.listed !== "no")
    .map((o) => (o.ota === "others" && o.other_name ? o.other_name : OTA_PLATFORMS.find((x) => x.value === o.ota)?.label ?? o.ota))
    .join(", ");
  const formLegalName = (legalNameEdit ?? legalName).trim();
  const formProperties = propertiesEdit ?? derivedProperties;
  const formChannels = channelsEdit ?? derivedChannels;
  const formAccountManager = accountManagerEdit ?? ownerName;
  const trialStartD = values.target_start_date ? dayjs(values.target_start_date) : null;
  const trialEndD = trialStartD && trialMonths && trialMonths >= 1 ? trialStartD.add(trialMonths, "month").subtract(1, "day") : null;
  const orderFormErrors: Record<string, string> = {};
  if (!formLegalName) orderFormErrors.legalName = "Legal name is required";
  if (!values.target_start_date) orderFormErrors.trialStart = "Trial start date is required";
  if (!trialMonths || trialMonths < 1) orderFormErrors.trialMonths = "Enter a trial duration of at least 1 month";
  if (values.pan.trim() && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(values.pan.trim().toUpperCase())) orderFormErrors.pan = "PAN must look like AAAAA9999A";
  if (values.gstin.trim() && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(values.gstin.trim().toUpperCase())) orderFormErrors.gstin = "Enter a valid 15-character GSTIN";
  if (values.signer_email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.signer_email.trim())) orderFormErrors.signerEmail = "Enter a valid email address";
  if (values.signer_phone.trim() && values.signer_phone.replace(/\D/g, "").length < 10) orderFormErrors.signerPhone = "Enter a valid phone number";
  if (values.users_limit != null && values.users_limit < 1) orderFormErrors.users = "Users must be at least 1";
  const errFor = (k: string) => (showErrors ? orderFormErrors[k] : undefined);
  const errProps = (k: string) => (errFor(k) ? ({ status: "error" } as const) : {});
  const ErrText = ({ k }: { k: string }) => (errFor(k) ? <Text type="danger" style={{ fontSize: 12 }}>{errFor(k)}</Text> : null);

  const handleDownloadOrderForm = async () => {
    setShowErrors(true);
    const problems = Object.values(orderFormErrors);
    if (problems.length) {
      message.error(`Fix before downloading: ${problems[0]}${problems.length > 1 ? ` (+${problems.length - 1} more)` : ""}`);
      return;
    }
    const fileName = formLegalName || values.name.trim() || "Customer";
    setDownloading(true);
    try {
      // The order number is a nicety: if it can't be fetched, the form still downloads (number left blank).
      let order: { order_number?: string; order_date?: string; persisted?: boolean } = {};
      try {
        const res = await fetch(`/api/sm-agent/leads/${lead.id}/order-number`, { method: "POST" });
        if (res.ok) order = await res.json();
      } catch {
        /* keep going without a number */
      }
      const { downloadOrderFormPdf } = await import("@/lib/simplified/order-form-pdf");

      await downloadOrderFormPdf({
        orderNumber: order.order_number ?? "",
        orderDate: orderDateEdit ?? order.order_date ?? new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
        legalName: fileName,
        customerType: CUSTOMER_TYPES.find((o) => o.value === values.customer_type)?.label ?? "",
        pan: values.pan.trim().toUpperCase(),
        gstin: values.gstin.trim().toUpperCase(),
        address: values.billing_address.trim(),
        properties: formProperties.trim(),
        trialMonths: trialMonths ?? 2,
        plan: (values.plan_type as PlanType) || "hotels",
        quantity,
        billing: values.billing_cycle === "annual" ? "annual" : "monthly",
        propertiesCount: values.number_of_properties ?? (values.properties.length || null),
        users: values.users_limit,
        channels: formChannels.trim(),
        serviceStartDate: values.target_start_date,
        setupNote: values.setup_note.trim(),
        billingContact: values.billing_contact.trim() || [values.name.trim(), leadEmail, leadPhone].filter(Boolean).join(", "),
        operationsContact: values.operations_contact.trim(),
        legalContact: values.legal_contact.trim() || [values.name.trim(), leadEmail].filter(Boolean).join(", "),
        accountManager: formAccountManager.trim(),
        signerName: values.signer_name.trim(),
        signerDesignation: values.signer_designation.trim(),
        signerEmail: values.signer_email.trim(),
        signerPhone: values.signer_phone.trim(),
      });
      if (order.persisted === false) {
        message.warning("Order form downloaded. The order number isn't saved yet — the database migration for the order form still needs to be run.");
      } else {
        message.success("Order form downloaded");
      }
    } catch (err) {
      console.error("Order form error", err);
      message.error("Could not generate the order form");
    } finally {
      setDownloading(false);
    }
  };

  const showOtherSoftware = values.existing_software.includes("others");
  const showOtherFeatures = values.required_features.includes("others");

  return (
    <>
    {/* Outside the disabled region: anyone who can see the lead may download the form. */}
    {!createMode && (
    <div style={{ display: "flex", justifyContent: topLeft ? "space-between" : "flex-end", alignItems: "flex-start", gap: 16, marginBottom: 12 }}>
      {topLeft}
      <Button
        icon={<FilePdfOutlined />}
        onClick={handleDownloadOrderForm}
        loading={downloading}
        style={{ background: "#eef4ff", borderColor: "#c7dafd", color: "#1d4ed8", fontWeight: 500, flexShrink: 0 }}
      >
        Download Order Form
      </Button>
    </div>
    )}
    <ConfigProvider componentDisabled={readOnly}>
    <div>
      <Section k="stage" title="Stage & Follow-up" icon="📊">
        <Question>
          When would be a convenient time to contact you again, and would you prefer a call, WhatsApp message or
          email? If a demo is required, what time would work best?
        </Question>
        <Row gutter={16}>
          <Col xs={24} sm={12}>
            <Field label="Lead Stage">
              <Select<LeadStatus>
                style={FULL}
                value={values.status}
                onChange={(v) => set("status", v)}
                options={STAGE_OPTIONS}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Expected Closing Date">
              <DatePicker
                style={FULL}
                value={values.expected_closing_date ? dayjs(values.expected_closing_date) : null}
                onChange={(d) => set("expected_closing_date", d ? d.format("YYYY-MM-DD") : null)}
              />
            </Field>
          </Col>
          {values.status === "lost" && (
            <>
              <Col xs={24} sm={12}>
                <Field label="Lost Reason" required>
                  <Select
                    style={FULL}
                    allowClear
                    placeholder="Select reason"
                    value={values.lost_reason}
                    onChange={(v) => set("lost_reason", v ?? null)}
                    options={LOST_REASONS}
                  />
                </Field>
              </Col>
              {values.lost_reason === "others" && (
                <Col xs={24} sm={12}>
                  <Field label="Other Lost Reason">
                    <Input
                      value={values.lost_reason_other}
                      onChange={(e) => set("lost_reason_other", e.target.value)}
                    />
                  </Field>
                </Col>
              )}
            </>
          )}
          <Col xs={24} sm={12}>
            <Field label="Last Contact Date">
              <DatePicker
                showTime
                style={FULL}
                value={values.last_contacted_at ? dayjs(values.last_contacted_at) : null}
                onChange={(d) => set("last_contacted_at", d ? d.toISOString() : null)}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Next Follow-up Date">
              <DatePicker
                showTime
                style={FULL}
                value={values.callback_at ? dayjs(values.callback_at) : null}
                onChange={(d) => set("callback_at", d ? d.toISOString() : null)}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Follow-up Method">
              <Select
                style={FULL}
                allowClear
                value={values.follow_up_method}
                onChange={(v) => set("follow_up_method", v ?? null)}
                options={FOLLOW_UP_METHODS}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Next Action">
              <Input
                value={values.next_action}
                onChange={(e) => set("next_action", e.target.value)}
                placeholder="e.g. Send quotation, demo at 4 PM"
              />
            </Field>
          </Col>
          <Col xs={24}>
            <Field label="Comment / Notes">
              <Input.TextArea
                rows={3}
                value={values.notes}
                onChange={(e) => set("notes", e.target.value)}
                placeholder="What happened on this call, context for next time..."
              />
            </Field>
          </Col>
        </Row>
      </Section>

      <Section k="contact" title="Contact & Ownership" icon="👤">
        <Question>
          Could you please confirm your name, phone number, email address and company or business name?
        </Question>
        <Row gutter={16}>
          <Col xs={24} sm={12}>
            <Field label="Contact Name">
              <Input value={values.name} onChange={(e) => set("name", e.target.value)} />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Phone Number">
              <Input value={values.phone} onChange={(e) => set("phone", e.target.value)} />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Email Address">
              <Input type="email" value={values.email} onChange={(e) => set("email", e.target.value)} />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Company Name">
              <Input value={values.company_name} onChange={(e) => set("company_name", e.target.value)} />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Lead Owner / Assigned Salesperson">
              <Select
                style={FULL}
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder="Select salesperson"
                value={values.assigned_agent_id}
                onChange={(v) => set("assigned_agent_id", v ?? null)}
                options={agentOptions}
              />
            </Field>
          </Col>
          <Col xs={24} sm={values.lead_source_type === "others" ? 6 : 12}>
            <Field label="Lead Source">
              <Select
                style={FULL}
                allowClear
                value={values.lead_source_type}
                onChange={(v) => set("lead_source_type", v ?? null)}
                options={LEAD_SOURCES}
              />
            </Field>
          </Col>
          {values.lead_source_type === "others" && (
            <Col xs={24} sm={6}>
              <Field label="Specify Source">
                <Input value={values.lead_source_other} onChange={(e) => set("lead_source_other", e.target.value)} />
              </Field>
            </Col>
          )}
        </Row>
      </Section>

      <Section k="properties" title="Properties" icon="🏨">
        <Question>
          How many properties do you own or manage? Could you share the name and city of each property?
        </Question>
        <Row gutter={16}>
          <Col xs={24} sm={12}>
            <Field label="Number of Properties">
              <InputNumber
                min={0}
                style={FULL}
                value={values.number_of_properties}
                onChange={(v) => set("number_of_properties", v === null ? null : Number(v))}
              />
            </Field>
          </Col>
        </Row>
        {values.properties.map((p, index) => (
          <div
            key={index}
            style={{ border: "1px solid #f0f0f0", borderRadius: 8, padding: 12, marginBottom: 12, background: "#fafafa" }}
          >
            <Row gutter={12} align="bottom">
              <Col xs={24} sm={8}>
                <Field label={`Property ${index + 1} Name`}>
                  <Input value={p.name} onChange={(e) => updateProperty(index, { name: e.target.value })} />
                </Field>
              </Col>
              <Col xs={24} sm={8}>
                <Field label="City">
                  <Input value={p.city} onChange={(e) => updateProperty(index, { city: e.target.value })} />
                </Field>
              </Col>
              <Col xs={24} sm={8}>
                <Field label="Property Type">
                  <Select
                    style={FULL}
                    allowClear
                    value={p.type || undefined}
                    onChange={(v) => updateProperty(index, { type: v ?? "" })}
                    options={PROPERTY_TYPES}
                  />
                </Field>
              </Col>
              <Col xs={12} sm={8}>
                <Field label="Rooms / Units">
                  <InputNumber
                    min={0}
                    style={FULL}
                    value={p.rooms}
                    onChange={(v) => updateProperty(index, { rooms: v === null ? null : Number(v) })}
                  />
                </Field>
              </Col>
              <Col xs={12} sm={8}>
                <Field label="Beds (if applicable)">
                  <InputNumber
                    min={0}
                    style={FULL}
                    value={p.beds}
                    onChange={(v) => updateProperty(index, { beds: v === null ? null : Number(v) })}
                  />
                </Field>
              </Col>
              <Col xs={24} sm={8}>
                <Field label=" ">
                  <Button danger icon={<DeleteOutlined />} onClick={() => removeProperty(index)}>
                    Remove
                  </Button>
                </Field>
              </Col>
            </Row>
          </div>
        ))}
        <Button icon={<PlusOutlined />} onClick={addProperty}>
          Add Property
        </Button>
      </Section>

      <Section k="rooms" title="Rooms / Units" icon="🛏️">
        <Question>
          How many total rooms or units do you have? If you operate a dormitory or PG, how many beds are available in
          total?
        </Question>
        <Row gutter={16}>
          <Col xs={24} sm={12}>
            <Field label="Total Rooms / Units">
              <InputNumber
                min={0}
                style={FULL}
                value={values.total_rooms}
                onChange={(v) => set("total_rooms", v === null ? null : Number(v))}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Total Beds (wherever applicable)">
              <InputNumber
                min={0}
                style={FULL}
                value={values.total_beds}
                onChange={(v) => set("total_beds", v === null ? null : Number(v))}
              />
            </Field>
          </Col>
        </Row>
      </Section>

      <Section k="ota" title="OTA Platforms" icon="🌐">
        <Question>
          Which OTA platforms are your properties listed on, such as Airbnb, Booking.com, MakeMyTrip, Goibibo, Agoda or
          Expedia?
        </Question>
        <Field label="Current OTA Platforms">
          <Select
            mode="multiple"
            style={FULL}
            placeholder="Select all that apply"
            value={selectedOtas}
            onChange={setOtaSelection}
            options={OTA_PLATFORMS}
          />
        </Field>
        {values.ota_listings.map((o) => {
          const label = OTA_PLATFORMS.find((x) => x.value === o.ota)?.label ?? o.ota;
          return (
            <Row key={o.ota} gutter={12} align="bottom">
              <Col xs={24} sm={o.ota === "others" ? 6 : 8}>
                <Field label="Platform">
                  <Text strong>{label}</Text>
                </Field>
              </Col>
              {o.ota === "others" && (
                <Col xs={24} sm={6}>
                  <Field label="Platform Name">
                    <Input
                      value={o.other_name ?? ""}
                      onChange={(e) => updateOta(o.ota, { other_name: e.target.value })}
                    />
                  </Field>
                </Col>
              )}
              <Col xs={12} sm={o.ota === "others" ? 6 : 8}>
                <Field label="Listed?">
                  <Select
                    style={FULL}
                    value={o.listed}
                    onChange={(v) => updateOta(o.ota, { listed: v })}
                    options={YES_NO_NOT_SURE}
                  />
                </Field>
              </Col>
              <Col xs={12} sm={o.ota === "others" ? 6 : 8}>
                <Field label="No. of Listings">
                  <InputNumber
                    min={0}
                    style={FULL}
                    value={o.listings}
                    onChange={(v) => updateOta(o.ota, { listings: v === null ? null : Number(v) })}
                  />
                </Field>
              </Col>
            </Row>
          );
        })}
      </Section>

      <Section k="software" title="Existing Software & Booking Process" icon="💻">
        <Question>
          Are you currently using any Property Management System (PMS) or Channel Manager? If not, are you managing
          bookings manually?
        </Question>
        <Row gutter={16}>
          <Col xs={24} sm={showOtherSoftware ? 12 : 24}>
            <Field label="Existing PMS / Channel Manager">
              <Select
                mode="multiple"
                style={FULL}
                placeholder="Select all that apply"
                value={values.existing_software}
                onChange={(v) => set("existing_software", v)}
                options={EXISTING_SOFTWARE}
              />
            </Field>
          </Col>
          {showOtherSoftware && (
            <Col xs={24} sm={12}>
              <Field label="Other Software Name">
                <Input
                  value={values.existing_software_other}
                  onChange={(e) => set("existing_software_other", e.target.value)}
                />
              </Field>
            </Col>
          )}
        </Row>

        <Question>
          Do you have a website? If yes, does it have a direct booking engine? If so, which system are you using?
        </Question>
        <Row gutter={16}>
          <Col xs={24} sm={6}>
            <Field label="Website Available">
              <Select
                style={FULL}
                allowClear
                value={values.website_available}
                onChange={(v) => set("website_available", v ?? null)}
                options={YES_NO}
              />
            </Field>
          </Col>
          <Col xs={24} sm={18}>
            <Field label="Website URL">
              <Input
                value={values.website_url}
                onChange={(e) => set("website_url", e.target.value)}
                placeholder="https://"
              />
            </Field>
          </Col>
          <Col xs={24} sm={6}>
            <Field label="Booking Engine Available">
              <Select
                style={FULL}
                allowClear
                value={values.booking_engine_available}
                onChange={(v) => set("booking_engine_available", v ?? null)}
                options={YES_NO}
              />
            </Field>
          </Col>
          <Col xs={24} sm={18}>
            <Field label="Booking Engine Name">
              <Input
                value={values.booking_engine_name}
                onChange={(e) => set("booking_engine_name", e.target.value)}
              />
            </Field>
          </Col>
        </Row>

        <Question>
          How do you currently receive bookings – through OTAs, your website, phone calls, WhatsApp, walk-ins or travel
          agents?
        </Question>
        <Field label="Current Booking Process">
          <Select
            mode="multiple"
            style={FULL}
            placeholder="Select all that apply"
            value={values.booking_process}
            onChange={(v) => set("booking_process", v)}
            options={BOOKING_PROCESSES}
          />
        </Field>
      </Section>

      <Section k="requirement" title="Requirement, Timeline & Decision-Maker" icon="🎯">
        <Question>
          What are you looking for from Simplified Management – PMS, Channel Manager, OTA Connectivity, Booking Engine
          or Multi-property Management?
        </Question>
        <Row gutter={16}>
          <Col xs={24} sm={showOtherFeatures ? 12 : 24}>
            <Field label="Required Features">
              <Select
                mode="multiple"
                style={FULL}
                placeholder="Select all that apply"
                value={values.required_features}
                onChange={(v) => set("required_features", v)}
                options={REQUIRED_FEATURES}
              />
            </Field>
          </Col>
          {showOtherFeatures && (
            <Col xs={24} sm={12}>
              <Field label="Other Requirements">
                <Input
                  value={values.required_features_other}
                  onChange={(e) => set("required_features_other", e.target.value)}
                />
              </Field>
            </Col>
          )}
        </Row>

        <Question>When would you like to get started – ASAP, within 8–10 days, this month, next month or later?</Question>
        <Row gutter={16}>
          <Col xs={24} sm={12}>
            <Field label="Expected Start Timeline">
              <Select
                style={FULL}
                allowClear
                value={values.start_timeline}
                onChange={(v) => set("start_timeline", v ?? null)}
                options={START_TIMELINES}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Target Start Date (optional)">
              <DatePicker
                style={FULL}
                value={values.target_start_date ? dayjs(values.target_start_date) : null}
                onChange={(d) => set("target_start_date", d ? d.format("YYYY-MM-DD") : null)}
              />
            </Field>
          </Col>
        </Row>

        <Question>
          Will you be making the final decision regarding the software, or will anyone else be involved?
        </Question>
        <Row gutter={16}>
          <Col xs={24} sm={12}>
            <Field label="Decision-Maker Status">
              <Select
                style={FULL}
                allowClear
                value={values.decision_maker_status}
                onChange={(v) => set("decision_maker_status", v ?? null)}
                options={DECISION_MAKER_STATUSES}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Decision-Maker Name">
              <Input
                value={values.decision_maker_name}
                onChange={(e) => set("decision_maker_name", e.target.value)}
              />
            </Field>
          </Col>
        </Row>
      </Section>

      <Section k="commercials" title="Commercials & GST" icon="💰">
        <Question>
          Do you have an approximate budget or preferred payment plan? Would you require a customised quotation?
        </Question>
        <Row gutter={16}>
          <Col xs={24} sm={8}>
            <Field label="Quotation Type">
              <Select
                style={FULL}
                allowClear
                value={values.quotation_type}
                onChange={(v) => set("quotation_type", v ?? null)}
                options={QUOTATION_TYPES}
              />
            </Field>
          </Col>
          <Col xs={24} sm={8}>
            <Field label="Quotation Amount (₹)">
              <InputNumber
                min={0}
                style={FULL}
                value={values.quotation_amount}
                onChange={(v) => set("quotation_amount", v === null ? null : Number(v))}
              />
            </Field>
          </Col>
          <Col xs={24} sm={8}>
            <Field label="Payment Plan">
              <Select
                style={FULL}
                allowClear
                value={values.payment_plan}
                onChange={(v) => set("payment_plan", v ?? null)}
                options={PAYMENT_PLANS}
              />
            </Field>
          </Col>
        </Row>

        <Question>Is your business registered under GST? If yes, you can share the GST number later.</Question>
        <Row gutter={16}>
          <Col xs={24} sm={12}>
            <Field label="GST Registered">
              <Select
                style={FULL}
                allowClear
                value={values.gst_registered}
                onChange={(v) => set("gst_registered", v ?? null)}
                options={GST_STATUSES}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="GSTIN (optional)">
              <Input
                value={values.gstin}
                maxLength={15}
                onChange={(e) => set("gstin", e.target.value.toUpperCase())}
                {...errProps("gstin")}
              />
              <ErrText k="gstin" />
            </Field>
          </Col>
        </Row>
      </Section>

      <Section k="customer" title="Customer & Contract Details" icon="📄">
        <Text italic type="secondary" style={{ display: "block", marginBottom: 12, fontSize: 13 }}>
          Everything here, and in Plan & Pricing, prints on the Order Form. Properties and channels are pre-filled from
          the call script and can be edited. GSTIN is in Commercials above. Anything left empty prints as “[TO COMPLETE]”.
        </Text>
        <Row gutter={16}>
          <Col xs={24} sm={12}>
            <Field label="Customer Legal Name" required>
              <Input
                value={legalNameEdit ?? legalName}
                onChange={(e) => setLegalNameEdit(e.target.value)}
                {...errProps("legalName")}
              />
              <ErrText k="legalName" />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Order Date">
              <DatePicker
                style={FULL}
                allowClear={false}
                value={orderDateEdit ? dayjs(orderDateEdit) : dayjs()}
                onChange={(d) => setOrderDateEdit(d ? d.format("YYYY-MM-DD") : null)}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Properties (one per line)">
              <Input.TextArea rows={2} value={formProperties} onChange={(e) => setPropertiesEdit(e.target.value)} />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Channels">
              <Input.TextArea rows={2} value={formChannels} onChange={(e) => setChannelsEdit(e.target.value)} placeholder="Booking.com, MakeMyTrip, Agoda" />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Account Manager">
              <Input value={formAccountManager} onChange={(e) => setAccountManagerEdit(e.target.value)} />
            </Field>
          </Col>
        </Row>
        <Row gutter={16}>
          <Col xs={24} sm={12}>
            <Field label="Customer Type">
              <Select
                style={FULL}
                allowClear
                value={values.customer_type}
                onChange={(v) => set("customer_type", v ?? null)}
                options={CUSTOMER_TYPES}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="PAN">
              <Input
                value={values.pan}
                maxLength={10}
                onChange={(e) => set("pan", e.target.value.toUpperCase())}
                placeholder="AAAAA9999A"
                {...errProps("pan")}
              />
              <ErrText k="pan" />
            </Field>
          </Col>
          <Col xs={24}>
            <Field label="Principal Place of Business">
              <Input.TextArea
                rows={2}
                value={values.billing_address}
                onChange={(e) => set("billing_address", e.target.value)}
              />
            </Field>
          </Col>
        </Row>

        <Text strong style={{ display: "block", margin: "4px 0 6px" }}>
          Who signs for the client
        </Text>
        <Checkbox checked={signerSame} onChange={(e) => setSignerSame(e.target.checked)} style={{ marginBottom: 10 }}>
          Same as client details
        </Checkbox>
        <Row gutter={16}>
          <Col xs={24} sm={12}>
            <Field label="Full Name">
              <Input value={values.signer_name} onChange={(e) => set("signer_name", e.target.value)} placeholder="As they will sign" disabled={signerSame} />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Designation">
              <Input value={values.signer_designation} onChange={(e) => set("signer_designation", e.target.value)} placeholder="Director, Partner, Proprietor" />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Email">
              <Input value={values.signer_email} onChange={(e) => set("signer_email", e.target.value)} disabled={signerSame} {...errProps("signerEmail")} />
              <ErrText k="signerEmail" />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Phone">
              <Input value={values.signer_phone} onChange={(e) => set("signer_phone", e.target.value)} placeholder="+91" disabled={signerSame} {...errProps("signerPhone")} />
              <ErrText k="signerPhone" />
            </Field>
          </Col>
        </Row>

        <Text strong style={{ display: "block", margin: "4px 0 6px" }}>
          Contacts
        </Text>
        <Row gutter={16}>
          <Col xs={24} sm={24}>
            <Field label="Billing Contact">
              <Input value={values.billing_contact} onChange={(e) => set("billing_contact", e.target.value)} placeholder="Name, email, phone" />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Operations Contact">
              <Input value={values.operations_contact} onChange={(e) => set("operations_contact", e.target.value)} placeholder="Name, email, phone" />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Legal Notices Contact">
              <Input value={values.legal_contact} onChange={(e) => set("legal_contact", e.target.value)} placeholder="Name and email" />
            </Field>
          </Col>
        </Row>
      </Section>

      <Section k="pricing" title="Plan & Pricing" icon="🧾">
        <Text italic type="secondary" style={{ display: "block", marginBottom: 12, fontSize: 13 }}>
          Fees come from the rate card, so there is nothing to calculate by hand. The free trial runs from the Trial
          Start Date for the duration below.
        </Text>
        <Row gutter={16}>
          <Col xs={24} sm={8}>
            <Field label="Trial Start Date (Service Start)" required>
              <DatePicker
                style={FULL}
                value={trialStartD}
                onChange={(d) => set("target_start_date", d ? d.format("YYYY-MM-DD") : null)}
                status={errFor("trialStart") ? "error" : undefined}
              />
              <ErrText k="trialStart" />
            </Field>
          </Col>
          <Col xs={24} sm={8}>
            <Field label="Trial Duration (months)" required>
              <InputNumber
                min={1}
                max={12}
                precision={0}
                style={FULL}
                value={trialMonths}
                onChange={(v) => setTrialMonths(v === null ? null : Number(v))}
                status={errFor("trialMonths") ? "error" : undefined}
              />
              <ErrText k="trialMonths" />
            </Field>
          </Col>
          <Col xs={24} sm={8}>
            <Field label="Trial End Date (auto)">
              <DatePicker style={FULL} value={trialEndD} disabled format="DD MMM YYYY" />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Plan">
              <Select
                style={FULL}
                value={values.plan_type}
                onChange={(v) => set("plan_type", v)}
                options={PLAN_TYPES}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label={plan.quantityLabel}>
              <InputNumber
                min={1}
                style={FULL}
                value={quantity}
                placeholder={values.plan_type === "hotels" ? "Defaults to Total Rooms" : ""}
                onChange={(v) => set("plan_quantity", v === null ? null : Number(v))}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Billing">
              <Select
                style={FULL}
                value={values.billing_cycle}
                onChange={(v) => set("billing_cycle", v)}
                options={BILLING_CYCLES}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label="Staff Users">
              <InputNumber
                min={1}
                style={FULL}
                value={values.users_limit}
                onChange={(v) => set("users_limit", v === null ? null : Number(v))}
              />
            </Field>
          </Col>
          <Col xs={24}>
            <Field label="Setup, Migration or Custom Work (only if already quoted in writing)">
              <Input
                value={values.setup_note}
                onChange={(e) => set("setup_note", e.target.value)}
                placeholder="Leave empty if none"
              />
            </Field>
          </Col>
        </Row>
        <div style={{ background: "#f6f8ff", border: "1px solid #e0e7ff", borderRadius: 8, padding: "10px 14px", marginTop: 4 }}>
          <Text strong style={{ display: "block", marginBottom: 6 }}>
            Fee summary
          </Text>
          {feeQuote ? (
            <>
              {feeQuote.lines.map((l) => (
                <div key={l.label} style={{ display: "flex", justifyContent: "space-between" }}>
                  <Text>{l.label}</Text>
                  <Text>{inr(l.amount)}</Text>
                </div>
              ))}
              {feeQuote.billing === "annual" && (
                <>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <Text>12 months</Text>
                    <Text>{inr(feeQuote.gross12)}</Text>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <Text>Annual discount 15%</Text>
                    <Text>− {inr(feeQuote.annualSaving)}</Text>
                  </div>
                </>
              )}
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <Text>GST 18%</Text>
                <Text>{inr(feeQuote.gst)}</Text>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4 }}>
                <Text strong>{feeQuote.billing === "annual" ? "Per year" : "Per month"}, incl. GST</Text>
                <Text strong>{inr(feeQuote.total)}</Text>
              </div>
              <Text type="secondary" style={{ fontSize: 12 }}>
                Excluding GST: {inr(feeQuote.base)}
              </Text>
            </>
          ) : (
            <Text type="secondary">Enter the {plan.quantityLabel.toLowerCase()} to see the fee.</Text>
          )}
          <div style={{ marginTop: 6 }}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              Account Manager: {ownerName || "— (set the Lead Owner)"}
            </Text>
          </div>
        </div>
      </Section>

      {!readOnly && (
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <Button type="primary" onClick={handleSave} loading={saving} disabled={!createMode && !dirty}>
            {createMode ? "Create Lead" : "Update Lead"}
          </Button>
        </div>
      )}
    </div>
    </ConfigProvider>
    </>
  );
}
