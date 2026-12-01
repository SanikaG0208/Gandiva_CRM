"use client";

import { Card, Col, Row, Typography } from "antd";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from "recharts";
import dayjs from "dayjs";

export interface NameCount {
  name: string;
  count: number;
}

export interface DashboardCharts {
  pipeline: { stage: string; status: string; count: number }[];
  leadsOverTime: { date: string; count: number }[];
  sources: NameCount[];
  followUps: { label: string; count: number }[];
  campaigns: NameCount[];
  lostReasons: NameCount[];
  summary: { conversionRate: number; wonCount: number; quotedValue: number; wonValue: number; lostCount: number };
}

const PRIMARY = "#4f46e5";
const AMBER = "#f59e0b";
const RED = "#ef4444";
const SKY = "#0ea5e9";
const GRID = "#eef0f3";
const SOURCE_COLORS = ["#4f46e5", "#0ea5e9", "#f59e0b", "#16a34a", "#a855f7", "#ef4444", "#64748b"];

const cardStyle = {
  borderRadius: 16,
  boxShadow: "0 2px 8px rgba(0,0,0,0.04)",
  border: "1px solid #f0f0f0",
};

const axisTick = { fontSize: 11, fill: "#6b7280" };

function ChartCard({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <Card bordered={false} style={{ ...cardStyle, height: "100%" }} styles={{ body: { padding: 20 } }}>
      <Typography.Text strong style={{ fontSize: 15 }}>
        {title}
      </Typography.Text>
      {subtitle && (
        <Typography.Text type="secondary" style={{ display: "block", fontSize: 12 }}>
          {subtitle}
        </Typography.Text>
      )}
      <div style={{ marginTop: 12 }}>{children}</div>
    </Card>
  );
}

function EmptyChart({ text = "No data yet" }: { text?: string }) {
  return (
    <div style={{ height: 220, display: "flex", alignItems: "center", justifyContent: "center", color: "#9ca3af", fontSize: 13 }}>
      {text}
    </div>
  );
}

/** Horizontal bar list used for pipeline, campaigns and lost reasons. */
function HorizontalBars({
  data,
  labelKey,
  color,
  labelWidth,
  rowHeight,
  barSize,
  truncate,
}: {
  data: object[];
  labelKey: string;
  color: string;
  labelWidth: number;
  rowHeight: number;
  barSize: number;
  truncate?: number;
}) {
  return (
    <ResponsiveContainer width="100%" height={data.length * rowHeight + 20}>
      <BarChart data={data} layout="vertical" margin={{ top: 0, right: 24, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={GRID} horizontal={false} />
        <XAxis type="number" allowDecimals={false} tick={axisTick} axisLine={false} tickLine={false} />
        <YAxis
          type="category"
          dataKey={labelKey}
          width={labelWidth}
          tick={{ fontSize: 12, fill: "#374151" }}
          tickFormatter={(v: string) => (truncate && v.length > truncate ? `${v.slice(0, truncate - 1)}…` : v)}
          axisLine={false}
          tickLine={false}
        />
        <ChartTooltip cursor={{ fill: "#f5f5f9" }} formatter={(v) => [v as number, "Leads"]} />
        <Bar dataKey="count" fill={color} radius={[0, 4, 4, 0]} barSize={barSize} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export default function DashboardChartsSection({ charts }: { charts: DashboardCharts }) {
  const hasPipeline = charts.pipeline.some((p) => p.count > 0);
  const hasFollowUps = charts.followUps.some((f) => f.count > 0);

  return (
    <>
      <Row gutter={[20, 20]} style={{ marginTop: 20 }}>
        <Col xs={24} lg={14}>
          <ChartCard title="Leads Received" subtitle="Last 30 days">
            <ResponsiveContainer width="100%" height={240}>
              <AreaChart data={charts.leadsOverTime} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <defs>
                  <linearGradient id="leadsArea" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={PRIMARY} stopOpacity={0.25} />
                    <stop offset="100%" stopColor={PRIMARY} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis
                  dataKey="date"
                  tickFormatter={(v: string) => dayjs(v).format("D MMM")}
                  tick={axisTick}
                  axisLine={false}
                  tickLine={false}
                  minTickGap={24}
                />
                <YAxis allowDecimals={false} tick={axisTick} axisLine={false} tickLine={false} />
                <ChartTooltip
                  labelFormatter={(v) => dayjs(String(v)).format("DD MMM YYYY")}
                  formatter={(v) => [v as number, "Leads"]}
                />
                <Area type="monotone" dataKey="count" stroke={PRIMARY} strokeWidth={2} fill="url(#leadsArea)" />
              </AreaChart>
            </ResponsiveContainer>
          </ChartCard>
        </Col>

        <Col xs={24} lg={10}>
          <ChartCard title="Lead Sources" subtitle="Where leads come from">
            {charts.sources.length === 0 ? (
              <EmptyChart />
            ) : (
              <ResponsiveContainer width="100%" height={240}>
                <PieChart>
                  <Pie
                    data={charts.sources}
                    dataKey="count"
                    nameKey="name"
                    innerRadius={55}
                    outerRadius={88}
                    paddingAngle={2}
                    label={({ name, value }) => `${name} (${value})`}
                    labelLine={false}
                  >
                    {charts.sources.map((_, i) => (
                      <Cell key={i} fill={SOURCE_COLORS[i % SOURCE_COLORS.length]} />
                    ))}
                  </Pie>
                  <ChartTooltip />
                </PieChart>
              </ResponsiveContainer>
            )}
          </ChartCard>
        </Col>
      </Row>

      <Row gutter={[20, 20]} style={{ marginTop: 20 }}>
        <Col xs={24} lg={14}>
          <ChartCard title="Pipeline by Stage" subtitle="Leads in each stage right now">
            {!hasPipeline ? (
              <EmptyChart />
            ) : (
              <HorizontalBars
                data={charts.pipeline}
                labelKey="stage"
                color={PRIMARY}
                labelWidth={190}
                rowHeight={30}
                barSize={16}
              />
            )}
          </ChartCard>
        </Col>

        <Col xs={24} lg={10}>
          <ChartCard title="Follow-ups Ahead" subtitle="Overdue and the next 7 days">
            {!hasFollowUps ? (
              <EmptyChart text="No follow-ups scheduled" />
            ) : (
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={charts.followUps} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke={GRID} vertical={false} />
                  <XAxis dataKey="label" tick={axisTick} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={axisTick} axisLine={false} tickLine={false} />
                  <ChartTooltip cursor={{ fill: "#f5f5f9" }} formatter={(v) => [v as number, "Follow-ups"]} />
                  <Bar dataKey="count" radius={[4, 4, 0, 0]} barSize={24}>
                    {charts.followUps.map((f, i) => (
                      <Cell key={i} fill={f.label === "Overdue" ? RED : f.label === "Today" ? AMBER : PRIMARY} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </ChartCard>
        </Col>
      </Row>

      <Row gutter={[20, 20]} style={{ marginTop: 20, marginBottom: 20 }}>
        <Col xs={24} lg={12}>
          <ChartCard title="Top Campaigns" subtitle="Leads per ad / campaign">
            {charts.campaigns.length === 0 ? (
              <EmptyChart />
            ) : (
              <HorizontalBars
                data={charts.campaigns}
                labelKey="name"
                color={SKY}
                labelWidth={200}
                rowHeight={40}
                barSize={18}
                truncate={30}
              />
            )}
          </ChartCard>
        </Col>

        <Col xs={24} lg={12}>
          <ChartCard title="Lost Reasons" subtitle="Why leads were lost">
            {charts.lostReasons.length === 0 ? (
              <EmptyChart text="No lost leads" />
            ) : (
              <HorizontalBars
                data={charts.lostReasons}
                labelKey="name"
                color={RED}
                labelWidth={160}
                rowHeight={40}
                barSize={18}
              />
            )}
          </ChartCard>
        </Col>
      </Row>
    </>
  );
}
