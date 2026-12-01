"use client";

import { useEffect, useState, useMemo } from "react";
import {
  Button,
  Input,
  Select,
  Space,
  Typography,
  Row,
  Col,
  Card,
  Statistic,
  message,
  Skeleton,
  DatePicker,
} from "antd";
import {
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  RocketOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  StarOutlined,
  PhoneOutlined,
  TeamOutlined,
  TrophyOutlined,
} from "@ant-design/icons";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useAuthReady } from "@/hooks/useAuthReady";
import { usePaginatedListQuery } from "@/hooks/usePaginatedListQuery";
import {
  serverTableInitialLoading,
  useServerTablePagination,
  useSyncListPaginationTotal,
} from "@/hooks/useServerTablePagination";
import { fetchWithAuthRetry } from "@/lib/api/fetch-with-auth-retry";
import CampaignTable, { type CommandCampaignRow } from "@/components/command/CampaignTable";
import { predictCampaignPerformance, type CampaignHealthStatus } from "@/lib/campaign-performance-prediction";
import {
  FOURCASTPLUS_DISPOSITION_CARDS,
  type FourCastPlusCardKey,
  type FourCastPlusDispositionCounts,
} from "@/lib/fourcastplus";
import dayjs from "dayjs";
import type { Dayjs } from "dayjs";

const { Title, Text } = Typography;
const { RangePicker } = DatePicker;

type StatusFilter = "all" | "active" | "completed";
type HealthFilter = "all" | CampaignHealthStatus;

function getCampaignHealthStatus(row: CommandCampaignRow): CampaignHealthStatus | null {
  const achieved =
    row.achieved != null
      ? Number(row.achieved)
      : row.list_stats?.delivered_count ?? 0;
  if (!row.total_allocation) return null;
  const pred = predictCampaignPerformance({
    totalAllocation: row.total_allocation,
    achieved,
    startDate: row.start_date,
    endDate: row.end_date,
  });
  return pred.status;
}

export default function CampaignsPage() {
  const router = useRouter();
  const { hasRole, authVersion } = useAuth();
  const authReady = useAuthReady();
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [healthFilter, setHealthFilter] = useState<HealthFilter>("all");
  const [dateRange, setDateRange] = useState<[Dayjs | null, Dayjs | null] | null>(null);
  const { page, pageSize, total, applyPaginationMeta, resetPage, tablePagination } =
    useServerTablePagination();

  const canCreate =
    hasRole("internal_operator") ||
    hasRole("internal_admin") ||
    hasRole("admin") ||
    hasRole("client_viewer");

  const isClientViewerTable =
    hasRole("client_viewer") &&
    !hasRole("internal_operator") &&
    !hasRole("internal_admin") &&
    !hasRole("admin");

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput.trim()), 400);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    resetPage();
  }, [debouncedSearch, statusFilter, dateRange, resetPage]);

  const [df, dt] = dateRange ?? [null, null];

  const {
    items: campaigns,
    pagination,
    response: campaignsResponse,
    isLoading,
    error: campaignsError,
    refetch,
  } = usePaginatedListQuery<CommandCampaignRow>({
    queryKeyPrefix: ["command", "campaigns", "list", authVersion],
    url: "/api/command/campaigns",
    params: {
      enrich: 1,
      page,
      limit: pageSize,
      q: debouncedSearch || undefined,
      status: statusFilter !== "all" ? statusFilter : undefined,
      date_from: df?.format("YYYY-MM-DD"),
      date_to: dt?.format("YYYY-MM-DD"),
    },
    listField: "campaigns",
    enabled: authReady,
    fetcher: fetchWithAuthRetry,
  });

  useSyncListPaginationTotal(pagination, applyPaginationMeta);

  useEffect(() => {
    if (campaignsError) {
      message.error(
        campaignsError instanceof Error ? campaignsError.message : "Failed to load campaigns"
      );
    }
  }, [campaignsError]);

  const loading = serverTableInitialLoading(isLoading, campaigns.length);

  const filteredCampaigns =
    isClientViewerTable && healthFilter !== "all"
      ? campaigns.filter((c) => getCampaignHealthStatus(c) === healthFilter)
      : campaigns;

  const summary = campaignsResponse?.summary as
    | { total: number; active: number; completed: number; paused: number }
    | undefined;

  const stats = useMemo(
    () => ({
      total: summary?.total ?? total,
      active: summary?.active ?? 0,
      completed: summary?.completed ?? 0,
      paused: summary?.paused ?? 0,
    }),
    [summary, total]
  );

  // Present only for clients that have disposition cards (4castplus); null for everyone else.
  const dispositionCounts = campaignsResponse?.lead_disposition_counts as
    | FourCastPlusDispositionCounts
    | null
    | undefined;

  const totalLeads = campaignsResponse?.total_leads as number | null | undefined;
  const unclassifiedLeads = campaignsResponse?.unclassified_leads as number | null | undefined;

  const DISPOSITION_CARD_STYLE: Record<FourCastPlusCardKey, { icon: React.ReactNode; color: string; bg: string }> = {
    meeting_held: { icon: <TeamOutlined />, color: "#4f46e5", bg: "#eef2ff" },
    future_confirmed: { icon: <CheckCircleOutlined />, color: "#16a34a", bg: "#f0fdf4" },
    active_opportunities: { icon: <StarOutlined />, color: "#0284c7", bg: "#e0f2fe" },
    to_be_rescheduled: { icon: <ClockCircleOutlined />, color: "#ea580c", bg: "#fff7ed" },
    future_pipeline: { icon: <PhoneOutlined />, color: "#7c3aed", bg: "#f5f3ff" },
    deal_closed: { icon: <TrophyOutlined />, color: "#b45309", bg: "#fffbeb" },
  };
  const dispositionStatCards = dispositionCounts
    ? FOURCASTPLUS_DISPOSITION_CARDS.map((c) => ({
        title: c.title,
        value: dispositionCounts[c.key] ?? 0,
        ...DISPOSITION_CARD_STYLE[c.key],
      }))
    : [];

  const cardStyle = {
    borderRadius: 12,
    boxShadow: "0 2px 8px rgba(0,0,0,0.04)",
    border: "1px solid #f0f0f0",
  };

  return (
    <div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 20,
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div>
          <Title level={3} style={{ margin: 0 }}>
            <RocketOutlined style={{ color: "#4f46e5", marginRight: 10 }} />
            Campaign Command Center
          </Title>
          <Text type="secondary" style={{ fontSize: 13 }}>
            Analytics · Lead Audit · Alerts
          </Text>
        </div>

        {canCreate && (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => router.push("/dashboard/campaigns/create")}
            size="middle"
          >
            New Campaign
          </Button>
        )}
      </div>

      {dispositionCounts && typeof totalLeads === "number" && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            marginBottom: 16,
            padding: "10px 18px",
            background: "#fff",
            border: "1px solid #eceef3",
            borderRadius: 10,
          }}
        >
          <TeamOutlined style={{ color: "#4f46e5", fontSize: 18 }} />
          <Text style={{ fontSize: 14 }}>Total Leads</Text>
          <Text strong style={{ fontSize: 20, color: "#4f46e5", lineHeight: 1 }}>
            {totalLeads.toLocaleString()}
          </Text>
          {typeof unclassifiedLeads === "number" && unclassifiedLeads > 0 && (
            <Text type="secondary" style={{ marginLeft: "auto", fontSize: 13 }}>
              Not yet classified: {unclassifiedLeads.toLocaleString()}
            </Text>
          )}
        </div>
      )}

      <Row gutter={[16, 16]} style={{ marginBottom: 20 }}>
        {(dispositionCounts ? dispositionStatCards : [
          {
            title: "Total Campaigns",
            value: stats.total,
            icon: <RocketOutlined />,
            color: "#4f46e5",
            bg: "#eef2ff",
          },
          {
            title: "Active",
            value: stats.active,
            icon: <CheckCircleOutlined />,
            color: "#52c41a",
            bg: "#f6ffed",
          },
          {
            title: "Completed",
            value: stats.completed,
            icon: <CheckCircleOutlined />,
            color: "#722ed1",
            bg: "#f9f0ff",
          },
          {
            title: "Paused",
            value: stats.paused,
            icon: <ClockCircleOutlined />,
            color: "#f59e0b",
            bg: "#fffbe6",
          },
        ]).map((stat) => (
          <Col xs={12} sm={dispositionCounts ? 8 : 6} lg={dispositionCounts ? 4 : 6} key={stat.title}>
            <Card
              bordered
              // Same height for every card, even when a title wraps onto two lines.
              style={{ ...cardStyle, cursor: "pointer", height: 112 }}
              styles={{ body: { padding: "0 20px", height: "100%", display: "flex", alignItems: "center" } }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <div
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 10,
                    backgroundColor: stat.bg,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: 18,
                    color: stat.color,
                  }}
                >
                  {stat.icon}
                </div>
                <Statistic
                  title={<Text style={{ fontSize: 12, lineHeight: 1.3, display: "block" }}>{stat.title}</Text>}
                  value={stat.value}
                  valueStyle={{ fontSize: 22, fontWeight: 700, color: stat.color }}
                />
              </div>
            </Card>
          </Col>
        ))}
      </Row>

      <div
        style={{
          background: "#fff",
          padding: "14px 20px",
          borderRadius: 10,
          border: "1px solid #f0f0f0",
          marginBottom: 16,
        }}
      >
        <Row gutter={[10, 10]} align="middle">
          {/* Search */}
          <Col xs={24} sm={24} md={isClientViewerTable ? 7 : 9} lg={isClientViewerTable ? 6 : 8}>
            <Input
              prefix={<SearchOutlined style={{ color: "#6b7280" }} />}
              placeholder="Search by campaign name…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              style={{ width: "100%" }}
              allowClear
            />
          </Col>

          {/* Status filter */}
          <Col xs={12} sm={8} md={isClientViewerTable ? 4 : 5} lg={isClientViewerTable ? 4 : 5}>
            <Select<StatusFilter>
              value={statusFilter}
              onChange={setStatusFilter}
              style={{ width: "100%" }}
              options={[
                { value: "all", label: "All statuses" },
                { value: "active", label: "Active" },
                { value: "completed", label: "Completed" },
              ]}
            />
          </Col>

          {/* Campaign Health filter — Client Viewer only */}
          {isClientViewerTable && (
            <Col xs={12} sm={8} md={4} lg={4}>
              <Select<HealthFilter>
                value={healthFilter}
                onChange={setHealthFilter}
                style={{ width: "100%" }}
                options={[
                  { value: "all", label: "All health" },
                  {
                    value: "very_good",
                    label: (
                      <span>
                        <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: "50%", background: "#389e0d", marginRight: 7, verticalAlign: "middle" }} />
                        Very Good
                      </span>
                    ),
                  },
                  {
                    value: "good",
                    label: (
                      <span>
                        <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: "50%", background: "#d4b106", marginRight: 7, verticalAlign: "middle" }} />
                        Good
                      </span>
                    ),
                  },
                  {
                    value: "fair",
                    label: (
                      <span>
                        <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: "50%", background: "#f59e0b", marginRight: 7, verticalAlign: "middle" }} />
                        Fair
                      </span>
                    ),
                  },
                  {
                    value: "bad",
                    label: (
                      <span>
                        <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: "50%", background: "#ef4444", marginRight: 7, verticalAlign: "middle" }} />
                        Bad
                      </span>
                    ),
                  },
                ]}
              />
            </Col>
          )}

          {/* Date range */}
          <Col xs={24} sm={isClientViewerTable ? 16 : 16} md={isClientViewerTable ? 9 : 10} lg={isClientViewerTable ? 8 : 9}>
            <RangePicker
              value={dateRange}
              onChange={(v) => setDateRange(v)}
              format="YYYY-MM-DD"
              style={{ width: "100%" }}
              allowEmpty={[true, true]}
            />
          </Col>

          {/* Results + Refresh — always one line, icon-only button */}
          <Col xs={24} flex="auto"
            style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 10, flexWrap: "nowrap" }}
          >
            <Text type="secondary" style={{ fontSize: 13, whiteSpace: "nowrap" }}>
              {filteredCampaigns.length}
              {isClientViewerTable && healthFilter !== "all" && (
                <Text type="secondary" style={{ fontSize: 12, marginLeft: 4 }}>(filtered)</Text>
              )}
              {!isClientViewerTable || healthFilter === "all" ? (
                <Text type="secondary" style={{ fontSize: 12, marginLeft: 4 }}>
                  of {total}
                </Text>
              ) : null}
            </Text>
            <Button
              icon={<ReloadOutlined />}
              size="small"
              onClick={() => void refetch()}
              title="Refresh"
            />
          </Col>
        </Row>
      </div>

      {loading ? (
        <Card style={cardStyle}>
          <Skeleton active title={{ width: "32%" }} paragraph={{ rows: 4 }} />
        </Card>
      ) : (
        <Card style={{ ...cardStyle, padding: 0 }} styles={{ body: { padding: 0 } }}>
          <CampaignTable
            campaigns={filteredCampaigns}
            loading={loading}
            clientViewer={isClientViewerTable}
            pagination={tablePagination}
            page={page}
            pageSize={pageSize}
          />
        </Card>
      )}

    </div>
  );
}
