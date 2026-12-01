import { Tooltip, Typography } from "antd";
import dayjs from "dayjs";
import type { ColumnsType } from "antd/es/table";

/** Fields the list APIs add to each campaign row (see lib/campaign/pacing-list.ts). */
interface PacingRowFields {
  pacing_next_due_date?: string | null;
  pacing_cycle_target?: number | null;
  pacing_batch_count?: number | null;
}

const EMPTY = (
  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
    —
  </Typography.Text>
);

/**
 * "Pacing Date" and "Pacing Count" columns for any campaigns table.
 * Pacing Date is the next due date. Pacing Count is the current cycle's target, which includes any
 * carry-forward. Hovering the count shows the base batch count.
 */
export function pacingColumns<T>(): ColumnsType<T> {
  return [
    {
      title: "Pacing Date",
      dataIndex: "pacing_next_due_date",
      key: "pacing_next_due_date",
      width: 120,
      align: "center",
      render: (_: unknown, record: T) => {
        const due = (record as unknown as PacingRowFields).pacing_next_due_date;
        return due ? (
          <Typography.Text style={{ fontSize: 13, whiteSpace: "nowrap" }}>
            {dayjs(due).format("DD MMM YYYY")}
          </Typography.Text>
        ) : (
          EMPTY
        );
      },
    },
    {
      title: "Pacing Count",
      dataIndex: "pacing_cycle_target",
      key: "pacing_cycle_target",
      width: 110,
      align: "center",
      render: (_: unknown, record: T) => {
        const row = record as unknown as PacingRowFields;
        if (row.pacing_cycle_target == null) return EMPTY;
        return (
          <Tooltip title={row.pacing_batch_count != null ? `Batch count: ${row.pacing_batch_count}` : undefined}>
            <Typography.Text strong style={{ fontSize: 13 }}>
              {row.pacing_cycle_target.toLocaleString()}
            </Typography.Text>
          </Tooltip>
        );
      },
    },
  ];
}
