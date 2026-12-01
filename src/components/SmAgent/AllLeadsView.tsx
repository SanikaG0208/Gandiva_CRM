"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Alert, Button, Card, Drawer, Input, Select, Table, Tag, Tooltip, Typography, Space, message } from "antd";
import { ClockCircleOutlined, DownloadOutlined, PlusOutlined, ReloadOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import LeadManagementForm, { type SmLeadFields } from "@/components/SmAgent/LeadManagementForm";
import { formatPhone, getLeadSourceInfo, getLocation, getPropertyValue } from "@/lib/marketing/lead-fields";
import {
  NO_FOLLOW_UP_STAGES,
  STAGE_COLORS,
  STAGE_GROUPS,
  STAGE_OPTIONS,
  type StageGroupKey,
  parseStatusParam,
  stageLabel,
  type LeadStatus,
} from "@/lib/marketing/lead-stages";

const { Text } = Typography;

interface AllLead extends SmLeadFields {
  raw_data: Record<string, string>;
  created_at: string;
  updated_by_name: string | null;
  updated_at: string | null;
  source: string | null;
  meta_form_name: string | null;
  meta_campaign_name: string | null;
  meta_adset_name: string | null;
  meta_ad_name: string | null;
  meta_form_id: string | null;
  meta_created_time: string | null;
  simplified_campaigns: { name: string } | null;
}

/** Option label with a green count bubble. */
function withCount(label: string, count: number) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
      {label}
      <span
        style={{
          minWidth: 22,
          height: 22,
          padding: "0 6px",
          borderRadius: 11,
          background: "#22c55e",
          color: "#fff",
          fontSize: 12,
          fontWeight: 600,
          lineHeight: "22px",
          textAlign: "center",
        }}
      >
        {count}
      </span>
    </span>
  );
}

const FOLLOWUP_FILTERS: Record<string, string> = {
  today: "Follow-ups due today",
  overdue: "Overdue follow-ups",
};

function isOverdue(lead: AllLead): boolean {
  return !NO_FOLLOW_UP_STAGES.includes(lead.status) && !!lead.callback_at && dayjs(lead.callback_at).isBefore(dayjs());
}

interface AllLeadsViewProps {
  /** Route this view is mounted on, used for filter links (e.g. "/sm-agent/leads"). */
  basePath: string;
  /** sm_marketing: lead details open view-only. */
  readOnly?: boolean;
}

const EMPTY_LEAD: SmLeadFields = {
  id: "",
  status: "new" as const,
  name: null, phone: null, email: null, company_name: null,
  assigned_agent_id: null, lead_source_type: null, lead_source_other: null,
  number_of_properties: null, properties: [], total_rooms: null, total_beds: null,
  ota_listings: [], existing_software: [], existing_software_other: null,
  website_available: null, website_url: null, booking_engine_available: null,
  booking_engine_name: null, booking_process: [], required_features: [],
  required_features_other: null, start_timeline: null, target_start_date: null,
  decision_maker_status: null, decision_maker_name: null, quotation_type: null,
  quotation_amount: null, payment_plan: null, gst_registered: null, gstin: null,
  last_contacted_at: null, callback_at: null, follow_up_method: null,
  next_action: null, expected_closing_date: null, lost_reason: null,
  lost_reason_other: null, customer_type: null, pan: null, billing_address: null,
  billing_contact: null, operations_contact: null, legal_contact: null,
  signer_name: null, signer_designation: null, signer_email: null, signer_phone: null,
  plan_type: null, plan_quantity: null, billing_cycle: null, users_limit: null,
  setup_note: null, call_form_response: null,
};

/** Every lead in one list, regardless of campaign — open one to work it (or just view it). */
export default function AllLeadsView({ basePath, readOnly = false }: AllLeadsViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const statusFilter = parseStatusParam(searchParams.get("status")).join(",") || null;
  const rawFollowup = searchParams.get("followup");
  const followupFilter = rawFollowup && rawFollowup in FOLLOWUP_FILTERS ? rawFollowup : null;
  const sourceFilter = searchParams.get("source") === "manual" ? "manual" : null;
  const listFilter = statusFilter ?? followupFilter ?? sourceFilter ?? "all";

  const [leads, setLeads] = useState<AllLead[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [activeLead, setActiveLead] = useState<AllLead | null>(null);

  const loadLeads = useCallback(async () => {
    setLoading(true);
    try {
      // Always load every lead: the filter dropdown shows a count per option,
      // and filtering happens client-side.
      const res = await fetch("/api/sm-agent/leads");
      const json = await res.json();
      if (res.ok) {
        setLeads(json.leads ?? []);
        setLoadError(null);
      } else {
        setLoadError(json.error || `Request failed (HTTP ${res.status})`);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Network error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLeads();
  }, [loadLeads]);

  useEffect(() => {
    setPage(1);
  }, [listFilter, sourceFilter]);

  const [fetching, setFetching] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);

  /** Pulls new leads from the Google Sheet / Meta sources, then reloads the list. */
  const handleFetchNewLeads = async () => {
    setFetching(true);
    try {
      const res = await fetch("/api/marketing/ad-sources/sync", { method: "POST" });
      const json = await res.json();
      if (!res.ok) {
        message.error(json.error || "Could not fetch new leads");
        return;
      }
      const results: { ok: boolean; leadsInserted?: number }[] = json.results ?? [];
      const failed = results.filter((r) => !r.ok).length;
      const added = results.reduce((sum, r) => sum + (r.leadsInserted ?? 0), 0);
      if (failed > 0) message.warning(`Fetched with ${failed} error(s) — check with your marketing team`);
      else message.success(added > 0 ? `${added} new lead(s) added` : "No new leads");
      await loadLeads();
    } catch {
      message.error("Could not fetch new leads");
    } finally {
      setFetching(false);
    }
  };

  const setFilter = (value: string) => {
    if (value === "all") router.push(basePath);
    else if (value === "manual") router.push(`${basePath}?source=manual`);
    else if (value in FOLLOWUP_FILTERS) router.push(`${basePath}?followup=${value}`);
    else router.push(`${basePath}?status=${value}`);
  };

  const matchesFollowup = (l: AllLead, kind: string): boolean => {
    if (NO_FOLLOW_UP_STAGES.includes(l.status) || !l.callback_at) return false;
    if (kind === "overdue") return dayjs(l.callback_at).isBefore(dayjs());
    return dayjs(l.callback_at).isSame(dayjs(), "day");
  };

  const filterOptions = useMemo(() => {
    const countStages = (stages: string[]) => leads.filter((l) => stages.includes(l.status)).length;
    const manualCount = leads.filter((l) => l.source === "manual").length;
    return [
      { value: "all", label: withCount("All leads", leads.length) },
      {
        label: "Source",
        options: [{ value: "manual", label: withCount("Manually Added", manualCount) }],
      },
      {
        label: "Follow-ups",
        options: Object.entries(FOLLOWUP_FILTERS).map(([value, label]) => ({
          value,
          label: withCount(label, leads.filter((l) => matchesFollowup(l, value)).length),
        })),
      },
      {
        label: "Groups",
        // One-stage groups are skipped: their value would equal the plain stage's
        // value ("new"), and a Select needs unique option values.
        options: (Object.keys(STAGE_GROUPS) as StageGroupKey[])
          .filter((key) => STAGE_GROUPS[key].stages.length > 1)
          .map((key) => ({
          value: STAGE_GROUPS[key].stages.join(","),
          label: withCount(`${STAGE_GROUPS[key].label} (group)`, countStages(STAGE_GROUPS[key].stages)),
        })),
      },
      {
        label: "Stages",
        options: STAGE_OPTIONS.map((o) => ({ value: o.value as string, label: withCount(o.label, countStages([o.value])) })),
      },
    ];
  }, [leads]);

  const visibleLeads = useMemo(() => {
    const q = search.trim().toLowerCase();
    const stages = statusFilter ? statusFilter.split(",") : null;
    const base = leads.filter(
      (l) =>
        (!stages || stages.includes(l.status)) &&
        (!followupFilter || matchesFollowup(l, followupFilter)) &&
        (!sourceFilter || l.source === sourceFilter)
    );
    if (!q) return base;
    return base.filter((l) =>
      [l.name, l.phone, l.email, l.company_name, getPropertyValue(l.raw_data), getLocation(l.raw_data)]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [leads, search, statusFilter, followupFilter, sourceFilter]);

  const handleSaved = (lead: SmLeadFields) => {
    setActiveLead((prev) => (prev ? { ...prev, ...(lead as AllLead) } : prev));
    loadLeads();
  };

  return (
    <div>
      {loadError && (
        <Alert type="error" showIcon message="Couldn't load leads" description={loadError} style={{ marginBottom: 20 }} />
      )}

      <div
        style={{
          marginBottom: 20,
          display: "flex",
          alignItems: "flex-end",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <Space wrap align="end" size={16}>
          <div>
            <Text type="secondary" style={{ display: "block", marginBottom: 6, fontSize: 12 }}>
              Filter by stage
            </Text>
            <Select<string>
              value={listFilter}
              onChange={setFilter}
              style={{ width: 280 }}
              options={filterOptions}
            />
          </div>
          <div>
            <Text type="secondary" style={{ display: "block", marginBottom: 6, fontSize: 12 }}>
              Search
            </Text>
            <Input.Search
              allowClear
              placeholder="Name, phone, email, company, property"
              style={{ width: 300 }}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
        </Space>
        <Space>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => setCreateOpen(true)}
          >
            Create Lead
          </Button>
          <Tooltip title="Pull the latest leads from all active sources, then refresh the list">
            <Button
              icon={<ReloadOutlined />}
              onClick={handleFetchNewLeads}
              loading={fetching || loading}
              style={{ background: "linear-gradient(135deg, #eef5ff 0%, #cfe2ff 100%)", borderColor: "#b4cffb", color: "#1d4ed8", fontWeight: 500 }}
            >
              Fetch New Leads
            </Button>
          </Tooltip>
          <Button
            icon={<DownloadOutlined />}
            onClick={() =>
              window.open(`/api/marketing/leads/export${statusFilter ? `?status=${statusFilter}` : ""}`, "_blank")
            }
          >
            Export
          </Button>
        </Space>
      </div>

      <Card bordered={false} style={{ borderRadius: 16 }}>
        <Table
          rowKey="id"
          loading={loading}
          dataSource={visibleLeads}
          tableLayout="fixed"
          scroll={{ x: 1300 }}
          onRow={(row) => ({ onClick: () => setActiveLead(row), style: { cursor: "pointer" } })}
          pagination={{
            current: page,
            pageSize,
            showTotal: (total) => `${total} leads`,
            onChange: (nextPage, nextPageSize) => {
              setPage(nextPage);
              setPageSize(nextPageSize);
            },
          }}
          columns={[
            {
              title: "Sr.No",
              key: "srNo",
              width: 70,
              render: (_: unknown, __: AllLead, index: number) => (page - 1) * pageSize + index + 1,
            },
            { title: "Name", dataIndex: "name", width: 170, ellipsis: true, render: (v: string | null) => v || "—" },
            { title: "Phone", dataIndex: "phone", width: 150, ellipsis: true, render: (v: string | null) => formatPhone(v) || "—" },
            { title: "Company", dataIndex: "company_name", width: 150, ellipsis: true, render: (v: string | null) => v || "—" },
            {
              title: "Property",
              key: "property",
              width: 170,
              ellipsis: true,
              render: (_: unknown, row: AllLead) =>
                row.properties?.[0]?.name || getPropertyValue(row.raw_data) || "—",
            },
            {
              title: "Source",
              key: "source",
              width: 130,
              render: (_: unknown, row: AllLead) => {
                const info = getLeadSourceInfo(row);
                return <Tag color={info.source === "meta" ? "blue" : "default"}>{info.sourceLabel}</Tag>;
              },
            },
            {
              title: "Next Follow-up",
              key: "callback_at",
              width: 170,
              render: (_: unknown, row: AllLead) =>
                row.callback_at ? (
                  <span style={{ color: isOverdue(row) ? "#ef4444" : undefined, fontWeight: isOverdue(row) ? 600 : 400 }}>
                    <ClockCircleOutlined /> {dayjs(row.callback_at).format("DD MMM, HH:mm")}
                    {isOverdue(row) && (
                      <Tag color="red" style={{ marginLeft: 8 }}>
                        Overdue
                      </Tag>
                    )}
                  </span>
                ) : (
                  "—"
                ),
            },
            {
              title: "Stage",
              dataIndex: "status",
              width: 200,
              render: (status: LeadStatus) => <Tag color={STAGE_COLORS[status]}>{stageLabel(status)}</Tag>,
            },
            {
              title: "Received",
              dataIndex: "created_at",
              width: 170,
              // Newest leads first by default.
              defaultSortOrder: "descend" as const,
              sorter: (a: AllLead, b: AllLead) => dayjs(a.created_at).valueOf() - dayjs(b.created_at).valueOf(),
              render: (v: string) => (v ? dayjs(v).format("DD MMM YYYY, HH:mm") : "—"),
            },
            { title: "Last Updated By", dataIndex: "updated_by_name", width: 160, ellipsis: true, render: (v: string | null) => v || "—" },
          ]}
        />
      </Card>

      <Drawer
        title="Create New Lead"
        placement="right"
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        width={900}
        destroyOnClose
        styles={{ body: { paddingBottom: 80 } }}
      >
        <LeadManagementForm
          lead={EMPTY_LEAD}
          createMode
          onCreate={(newLead) => {
            setCreateOpen(false);
            loadLeads();
            setActiveLead(newLead as AllLead);
          }}
        />
      </Drawer>

      <Drawer
        title={activeLead?.name || "Lead"}
        placement="right"
        open={!!activeLead}
        onClose={() => setActiveLead(null)}
        width={900}
        destroyOnClose
        styles={{ body: { paddingBottom: 80 } }}
        footer={
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <Button onClick={() => setActiveLead(null)}>Close</Button>
          </div>
        }
      >
        {activeLead && (
          <>
            <LeadManagementForm
              lead={activeLead}
              onSaved={handleSaved}
              readOnly={readOnly}
              topLeft={
              <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 32px", flex: 1, minWidth: 0 }}>
                {(() => {
                  const info = getLeadSourceInfo(activeLead);
                  const items: [string, string][] = [
                    ["Source", info.sourceLabel],
                    ["Received", dayjs(info.metaCreatedTime || activeLead.created_at).format("DD MMM YYYY, HH:mm")],
                    ["Campaign", info.campaignName || activeLead.simplified_campaigns?.name || "—"],
                  ];
                  if (info.adName) items.push(["Ad", info.adName]);
                  // Label and value on one line; a long value wraps beside its label instead of dropping below it.
                  return items.map(([label, value]) => (
                    <div key={label} style={{ display: "flex", gap: 8, alignItems: "baseline", minWidth: 0 }}>
                      <Text type="secondary" style={{ fontSize: 13, flexShrink: 0 }}>
                        {label}:
                      </Text>
                      <Text style={{ minWidth: 0, wordBreak: "break-word" }}>{value}</Text>
                    </div>
                  ));
                })()}
              </div>
              }
            />
          </>
        )}
      </Drawer>
    </div>
  );
}
