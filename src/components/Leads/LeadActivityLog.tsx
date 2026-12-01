"use client";

import { useCallback, useState } from "react";
import { Alert, Collapse, Empty, Skeleton, Tag, Timeline, Tooltip, Typography } from "antd";
import { HistoryOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { useAuth } from "@/context/AuthContext";
import { fetchWithAuthRetry } from "@/lib/api/fetch-with-auth-retry";
import { LEAD_ACTIVITY_LOG_VIEWER_ROLES, LEAD_ACTIVITY_ROLE_LABELS } from "@/lib/lead-activity-roles";

const { Text } = Typography;

interface Change {
  field: string;
  label: string;
  before: string;
  after: string;
}

interface Entry {
  id: string;
  created_at: string;
  actor_name: string;
  actor_role: string | null;
  source: "form" | "bulk_import";
  file_name: string | null;
  changes: Change[];
}

const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T/;

/** Shows a stored value the way a person would read it (timestamps formatted, blanks marked). */
function Value({ value }: { value: string }) {
  if (!value) {
    return <Text type="secondary" italic>(empty)</Text>;
  }
  const text = ISO_DATETIME.test(value) && dayjs(value).isValid() ? dayjs(value).format("DD MMM YYYY, HH:mm") : value;
  const shown = text.length > 80 ? `${text.slice(0, 80)}…` : text;
  return (
    <Tooltip title={text.length > 80 ? text : undefined}>
      <Text strong>“{shown}”</Text>
    </Tooltip>
  );
}

/**
 * Collapsed-by-default list at the bottom of the lead drawer: one entry per save, naming who made it
 * and listing each field they changed ("QA One changed Name from “A” to “B”"). Only shown to the
 * roles allowed to read it; it loads when it is opened.
 */
export default function LeadActivityLog({ leadId }: { leadId?: string | null }) {
  const { hasRole } = useAuth();
  const allowed = LEAD_ACTIVITY_LOG_VIEWER_ROLES.some((r) => hasRole(r));

  const [open, setOpen] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [entries, setEntries] = useState<Entry[] | null>(null);

  const load = useCallback(async () => {
    if (!leadId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchWithAuthRetry(`/api/leads/${leadId}/activity-log`);
      const json = (await res.json().catch(() => ({}))) as { entries?: Entry[]; error?: string };
      if (!res.ok) throw new Error(json.error || "Could not load the activity log");
      setEntries(json.entries ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the activity log");
    } finally {
      setLoading(false);
    }
  }, [leadId]);

  if (!allowed || !leadId) return null;

  const label = (
    <span style={{ fontWeight: 600 }}>
      <HistoryOutlined style={{ marginRight: 8 }} />
      Activity Log{entries ? ` (${entries.length})` : ""}
    </span>
  );

  return (
    <Collapse
      style={{ marginTop: 24 }}
      activeKey={open}
      onChange={(keys) => {
        const next = Array.isArray(keys) ? keys : [keys];
        setOpen(next);
        if (next.length > 0) void load(); // fresh each time it is opened
      }}
      items={[
        {
          key: "log",
          label,
          children: (
            <>
              {error && <Alert type="error" showIcon message={error} />}
              {loading && !entries && <Skeleton active paragraph={{ rows: 3 }} />}
              {entries && entries.length === 0 && !error && (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No edits recorded for this lead yet" />
              )}
              {entries && entries.length > 0 && (
                <Timeline
                  style={{ marginTop: 8 }}
                  items={entries.map((e) => ({
                    color: e.source === "bulk_import" ? "orange" : "blue",
                    children: (
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <Text strong>{e.actor_name}</Text>
                          {e.actor_role && (
                            <Tag style={{ margin: 0 }}>{LEAD_ACTIVITY_ROLE_LABELS[e.actor_role] ?? e.actor_role}</Tag>
                          )}
                          {e.source === "bulk_import" && (
                            <Tag color="orange" style={{ margin: 0 }}>
                              Bulk upload{e.file_name ? ` · ${e.file_name}` : ""}
                            </Tag>
                          )}
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            {dayjs(e.created_at).format("DD MMM YYYY, HH:mm")}
                          </Text>
                        </div>
                        <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                          {e.changes.map((c) => (
                            <li key={c.field} style={{ marginBottom: 2 }}>
                              changed <Text strong>{c.label}</Text> from <Value value={c.before} /> to{" "}
                              <Value value={c.after} />
                            </li>
                          ))}
                        </ul>
                      </div>
                    ),
                  }))}
                />
              )}
            </>
          ),
        },
      ]}
    />
  );
}
