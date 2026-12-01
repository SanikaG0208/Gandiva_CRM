"use client";

import { useEffect, useState } from "react";
import { Col, Drawer, Row, Select, Space, Tag, Typography, message } from "antd";
import dayjs from "dayjs";
import { STATUS_OPTIONS } from "@/types/lead.types";
import { FOURCASTPLUS_CLIENT_DISPOSITION_OPTIONS } from "@/lib/fourcastplus";
import { fetchWithAuthRetry } from "@/lib/api/fetch-with-auth-retry";

const { Text, Title } = Typography;

/** The client-safe lead fields the API sends in the all-leads view (see toClientSafeLead). */
export interface ClientLeadRow {
  id: string;
  name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  salutation?: string | null;
  email?: string | null;
  phone?: string | null;
  direct_number?: string | null;
  job_title?: string | null;
  job_level?: string | null;
  job_function?: string | null;
  department?: string | null;
  company_name?: string | null;
  company_number?: string | null;
  industry?: string | null;
  employee_size?: string | null;
  revenue_range?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  zip_code?: string | null;
  contact_linkedin_url?: string | null;
  company_linkedin_url?: string | null;
  company_website_link?: string | null;
  status?: string | null;
  lead_disposition?: string | null;
  client_disposition?: string | null;
  created_at?: string | null;
  campaigns?: { id?: string; name?: string; campaign_id?: string } | null;
}

const BORDER = "#eceef3";
const LABEL = "#6b7280";

const externalLink = (url?: string | null, text?: string) =>
  url ? (
    <a href={/^https?:\/\//i.test(url) ? url : `https://${url}`} target="_blank" rel="noreferrer">
      {text ?? url}
    </a>
  ) : null;

/** A titled card of label / value rows; empty values show a dash. */
function Section({ title, rows }: { title: string; rows: [string, React.ReactNode][] }) {
  return (
    <div
      style={{
        border: `1px solid ${BORDER}`,
        borderRadius: 12,
        background: "#fff",
        height: "100%",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          padding: "10px 16px",
          background: "#f8f9fc",
          borderBottom: `1px solid ${BORDER}`,
          fontWeight: 600,
          fontSize: 13,
          letterSpacing: 0.2,
        }}
      >
        {title}
      </div>
      <div style={{ padding: "4px 16px 8px" }}>
        {rows.map(([label, value], i) => {
          const empty = value === null || value === undefined || value === "";
          return (
            <div
              key={label}
              style={{
                display: "flex",
                gap: 12,
                padding: "9px 0",
                borderTop: i === 0 ? "none" : `1px solid ${BORDER}`,
              }}
            >
              <Text style={{ width: 130, flexShrink: 0, color: LABEL, fontSize: 13 }}>{label}</Text>
              <div style={{ flex: 1, minWidth: 0, wordBreak: "break-word", fontSize: 14 }}>
                {empty ? <Text type="secondary">—</Text> : value}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** One figure in the summary strip under the header. */
function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div style={{ flex: 1, minWidth: 0, padding: "12px 16px" }}>
      <Text style={{ display: "block", color: LABEL, fontSize: 12, marginBottom: 4 }}>{label}</Text>
      <div style={{ fontWeight: 600, fontSize: 15, wordBreak: "break-word" }}>{value}</div>
    </div>
  );
}

/**
 * Read-only lead details for client viewers (4castplus): the person, their
 * company, and the lead's status and disposition. It deliberately has no QA
 * status, audit notes or voice recordings — and the API does not send them.
 */
export default function ClientLeadDrawer({
  lead,
  onClose,
  onDispositionSaved,
}: {
  lead: ClientLeadRow | null;
  onClose: () => void;
  /** Called after the client's disposition is saved, so the list can refresh. */
  onDispositionSaved?: (leadId: string, value: string | null) => void;
}) {
  const [clientDisposition, setClientDisposition] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Start from the saved value whenever a different lead is opened.
  useEffect(() => {
    setClientDisposition(lead?.client_disposition ?? null);
  }, [lead?.id, lead?.client_disposition]);

  const saveClientDisposition = async (value: string | null) => {
    if (!lead) return;
    const previous = clientDisposition;
    setClientDisposition(value);
    setSaving(true);
    try {
      const res = await fetchWithAuthRetry(`/api/command/leads/${lead.id}/client-disposition`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_disposition: value }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Could not save your disposition");
      message.success(value ? `Disposition saved: ${value}` : "Disposition cleared");
      onDispositionSaved?.(lead.id, value);
    } catch (err) {
      setClientDisposition(previous);
      message.error(err instanceof Error ? err.message : "Could not save your disposition");
    } finally {
      setSaving(false);
    }
  };

  const statusKey = (lead?.status ?? "new").toLowerCase();
  const statusLabel = STATUS_OPTIONS.find((o) => o.value === statusKey)?.label ?? statusKey;
  const fullName =
    [lead?.salutation, lead?.first_name, lead?.last_name].filter(Boolean).join(" ").trim() || lead?.name || "Lead";
  const initials =
    fullName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join("") || "L";
  const location = [lead?.city, lead?.state, lead?.country].filter(Boolean).join(", ");

  return (
    <Drawer open={!!lead} onClose={onClose} width={900} destroyOnClose title="Lead Details" styles={{ body: { background: "#fafbfd" } }}>
      {lead && (
        <Space direction="vertical" size={18} style={{ width: "100%" }}>
          {/* Header */}
          <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
            <div
              style={{
                width: 56,
                height: 56,
                borderRadius: "50%",
                background: "#4f46e5",
                color: "#fff",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontWeight: 700,
                fontSize: 20,
                flexShrink: 0,
              }}
            >
              {initials}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <Title level={4} style={{ margin: 0 }}>
                {fullName}
              </Title>
              <Text type="secondary">{[lead.job_title, lead.company_name].filter(Boolean).join(" · ") || "—"}</Text>
            </div>
            <Space wrap align="center">
              <Tag color="geekblue" style={{ margin: 0, fontSize: 13, padding: "2px 10px" }}>
                {lead.lead_disposition || "No disposition yet"}
              </Tag>
              <Tag style={{ margin: 0, fontSize: 13, padding: "2px 10px" }}>{statusLabel}</Tag>
              <Select
                allowClear
                placeholder="Set your disposition"
                value={clientDisposition ?? undefined}
                onChange={(v) => void saveClientDisposition(v ?? null)}
                options={FOURCASTPLUS_CLIENT_DISPOSITION_OPTIONS}
                loading={saving}
                disabled={saving}
                style={{ width: 200 }}
              />
            </Space>
          </div>

          {/* Summary strip */}
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              border: `1px solid ${BORDER}`,
              borderRadius: 12,
              background: "#fff",
            }}
          >
            <Stat label="Lead Disposition" value={lead.lead_disposition || <Text type="secondary">Not set</Text>} />
            <Stat label="Your Disposition" value={clientDisposition || <Text type="secondary">Not set</Text>} />
            <Stat label="Status" value={statusLabel} />
            <Stat label="Campaign" value={lead.campaigns?.name || "—"} />
            <Stat label="Created" value={lead.created_at ? dayjs(lead.created_at).format("DD MMM YYYY, HH:mm") : "—"} />
          </div>

          {/* Two columns: person | company */}
          <Row gutter={[18, 18]} align="stretch">
            <Col xs={24} md={12}>
              <Section
                title="Contact Information"
                rows={[
                  ["Name", fullName],
                  ["Job Title", lead.job_title],
                  ["Job Level", lead.job_level],
                  ["Job Function", lead.job_function],
                  ["Department", lead.department],
                  ["Email", lead.email ? <a href={`mailto:${lead.email}`}>{lead.email}</a> : null],
                  ["Phone", lead.phone],
                  ["Direct Number", lead.direct_number],
                  ["LinkedIn", externalLink(lead.contact_linkedin_url, "View profile")],
                ]}
              />
            </Col>
            <Col xs={24} md={12}>
              <Section
                title="Company Information"
                rows={[
                  ["Company", lead.company_name],
                  ["Industry", lead.industry],
                  ["Employee Size", lead.employee_size],
                  ["Revenue Range", lead.revenue_range],
                  ["Company Phone", lead.company_number],
                  ["Website", externalLink(lead.company_website_link)],
                  ["Company LinkedIn", externalLink(lead.company_linkedin_url, "View page")],
                  ["Location", location],
                  ["Address", [lead.address, lead.zip_code].filter(Boolean).join(", ")],
                ]}
              />
            </Col>
          </Row>
        </Space>
      )}
    </Drawer>
  );
}
