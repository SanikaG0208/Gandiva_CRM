"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert, Button, Empty, Input, Modal, Select, Space, Table, Typography, message } from "antd";
import type { ColumnsType } from "antd/es/table";
import { DeleteOutlined, ReloadOutlined, UndoOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { fetchWithAuthRetry } from "@/lib/api/fetch-with-auth-retry";

const { Title, Text } = Typography;

interface TrashItem {
  id: string;
  lead_id: string | null;
  name: string | null;
  company_name: string | null;
  email: string | null;
  campaign_id: string;
  campaign_name: string;
  trashed_at: string | null;
  trashed_by_name: string | null;
}

interface CampaignOption {
  id: string;
  name: string;
}

/**
 * Trash for Team Leaders / Senior Team Leaders: the leads they deleted from their campaigns.
 * Restore puts a lead back into its campaign. "Remove from Trash" takes it out of this list too —
 * it is NOT deleted from the database, it just stays soft-deleted and is no longer shown anywhere.
 */
export default function LeadTrashView() {
  const [items, setItems] = useState<TrashItem[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignOption[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [campaignId, setCampaignId] = useState<string | undefined>(undefined);
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [acting, setActing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(page), limit: String(pageSize) });
      if (query) params.set("q", query);
      if (campaignId) params.set("campaign_id", campaignId);
      const res = await fetchWithAuthRetry(`/api/leads/trash?${params.toString()}`);
      const json = (await res.json().catch(() => ({}))) as {
        items?: TrashItem[];
        pagination?: { total: number };
        campaigns?: CampaignOption[];
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "Could not load Trash");
      setItems(json.items ?? []);
      setTotal(json.pagination?.total ?? 0);
      setCampaigns(json.campaigns ?? []);
      // A filter on a campaign whose Trash is now empty (everything restored/removed) would show nothing; clear it.
      if (campaignId && !(json.campaigns ?? []).some((c) => c.id === campaignId)) {
        setCampaignId(undefined);
        setPage(1);
      }
      setSelected([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load Trash");
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, query, campaignId]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (kind: "restore" | "remove") => {
    if (selected.length === 0) return;
    setActing(true);
    try {
      const res = await fetchWithAuthRetry(`/api/leads/trash/${kind}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lead_ids: selected }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; restored?: number; removed?: number };
      if (!res.ok) throw new Error(json.error || "Action failed");
      const n = kind === "restore" ? json.restored : json.removed;
      message.success(
        kind === "restore"
          ? `${n} lead${n === 1 ? "" : "s"} restored`
          : `${n} lead${n === 1 ? "" : "s"} removed from Trash`
      );
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "Action failed");
    } finally {
      setActing(false);
    }
  };

  const confirmRemove = () => {
    Modal.confirm({
      title: `Remove ${selected.length} lead${selected.length === 1 ? "" : "s"} from Trash?`,
      content:
        "They will no longer appear in Trash and cannot be restored from here. The leads are not erased from the database; they stay soft-deleted.",
      okText: "Remove from Trash",
      okButtonProps: { danger: true },
      onOk: () => act("remove"),
    });
  };

  const columns: ColumnsType<TrashItem> = [
    { title: "Lead ID", dataIndex: "lead_id", width: 150, ellipsis: true, render: (v) => v ?? "—" },
    { title: "Name", dataIndex: "name", ellipsis: true, render: (v) => v ?? "—" },
    { title: "Company", dataIndex: "company_name", ellipsis: true, render: (v) => v ?? "—" },
    { title: "Email", dataIndex: "email", ellipsis: true, render: (v) => v ?? "—" },
    { title: "Campaign", dataIndex: "campaign_name", ellipsis: true, render: (v) => v || "—" },
    { title: "Deleted by", dataIndex: "trashed_by_name", width: 160, ellipsis: true, render: (v) => v ?? "—" },
    {
      title: "Deleted on",
      dataIndex: "trashed_at",
      width: 170,
      render: (v) => (v ? dayjs(v).format("DD MMM YYYY, HH:mm") : "—"),
    },
  ];

  return (
    <div>
      <Title level={4} style={{ marginBottom: 4 }}>
        Trash
      </Title>
      <Text type="secondary">
        Leads you deleted from your campaigns. Restore a lead to put it back, or remove it from Trash. Leads are never
        erased from the database.
      </Text>

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", margin: "16px 0", alignItems: "center" }}>
        <Input.Search
          allowClear
          placeholder="Search name, company, email or lead ID"
          style={{ width: 320 }}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onSearch={(v) => {
            setPage(1);
            setQuery(v.trim());
          }}
        />
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="All campaigns"
          style={{ width: 260 }}
          value={campaignId}
          options={campaigns.map((c) => ({ value: c.id, label: c.name }))}
          onChange={(v) => {
            setPage(1);
            setCampaignId(v);
          }}
        />
        <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
          Refresh
        </Button>
        <div style={{ flex: 1 }} />
        <Space>
          <Button
            type="primary"
            icon={<UndoOutlined />}
            disabled={selected.length === 0}
            loading={acting}
            onClick={() => void act("restore")}
          >
            Restore{selected.length ? ` (${selected.length})` : ""}
          </Button>
          <Button danger icon={<DeleteOutlined />} disabled={selected.length === 0} loading={acting} onClick={confirmRemove}>
            Remove from Trash{selected.length ? ` (${selected.length})` : ""}
          </Button>
        </Space>
      </div>

      {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 12 }} />}

      <Table<TrashItem>
        rowKey="id"
        size="middle"
        loading={loading}
        columns={columns}
        dataSource={items}
        rowSelection={{ selectedRowKeys: selected, onChange: (keys) => setSelected(keys as string[]) }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Trash is empty" /> }}
        pagination={{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          onChange: (p, s) => {
            setPage(p);
            setPageSize(s);
          },
        }}
        scroll={{ x: 900 }}
      />
    </div>
  );
}
