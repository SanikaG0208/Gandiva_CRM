"use client";

import { useState } from "react";
import { Alert, Modal, Typography, Upload, message } from "antd";
import { InboxOutlined } from "@ant-design/icons";
import * as XLSX from "xlsx";
import { fetchWithAuthRetry } from "@/lib/api/fetch-with-auth-retry";

const { Text } = Typography;

interface ParsedRow {
  lead_id: string;
  lead_disposition: string;
  client_disposition: string;
}

/** "Lead ID", "lead_id", "LEAD  ID" -> "lead_id" */
const normHeader = (h: unknown) =>
  String(h ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");

const LEAD_ID_HEADERS = new Set(["lead_id", "leadid"]);
const LEAD_DISPOSITION_HEADERS = new Set(["lead_disposition", "call_disposition"]);
const CLIENT_DISPOSITION_HEADERS = new Set(["your_disposition", "client_disposition"]);

/** Reads the first sheet of an .xlsx / .xls / .csv file into the rows the import endpoint expects. */
function parseSheet(buffer: ArrayBuffer): ParsedRow[] {
  const wb = XLSX.read(buffer, { type: "array" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) return [];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, blankrows: false, defval: "" });
  if (matrix.length < 2) return [];
  const headers = (matrix[0] as unknown[]).map(normHeader);
  const col = (set: Set<string>) => headers.findIndex((h) => set.has(h));
  const idCol = col(LEAD_ID_HEADERS);
  const agentCol = col(LEAD_DISPOSITION_HEADERS);
  const clientCol = col(CLIENT_DISPOSITION_HEADERS);
  if (idCol < 0) throw new Error('The file needs a "Lead ID" column (use the Export CSV file as your starting point).');
  if (agentCol < 0 && clientCol < 0) {
    throw new Error('The file needs a "Lead Disposition" and/or "Your Disposition" column.');
  }
  return matrix.slice(1).map((r) => {
    const row = r as unknown[];
    return {
      lead_id: String(row[idCol] ?? "").trim(),
      lead_disposition: agentCol >= 0 ? String(row[agentCol] ?? "").trim() : "",
      client_disposition: clientCol >= 0 ? String(row[clientCol] ?? "").trim() : "",
    };
  });
}

interface Props {
  open: boolean;
  onClose: () => void;
  /** Called after a successful import so the table can reload. */
  onImported: () => void;
}

export default function ImportDispositionsModal({ open, onClose, onImported }: Props) {
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [fileName, setFileName] = useState("");
  const [parseError, setParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<{ updated: number; not_found: string[]; warnings: string[] } | null>(null);

  const reset = () => {
    setRows([]);
    setFileName("");
    setParseError(null);
    setResult(null);
  };

  const handleFile = (file: File) => {
    reset();
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const buffer = e.target?.result as ArrayBuffer;
        const parsed = parseSheet(buffer).filter((r) => r.lead_id && (r.lead_disposition || r.client_disposition));
        if (parsed.length === 0) {
          setParseError("No rows with a Lead ID and a disposition were found in this file.");
          return;
        }
        setRows(parsed);
      } catch (err) {
        setParseError(err instanceof Error ? err.message : "Could not read this file.");
      }
    };
    reader.readAsArrayBuffer(file);
    return false; // keep antd from uploading it anywhere
  };

  const handleImport = async () => {
    setImporting(true);
    try {
      const res = await fetchWithAuthRetry("/api/command/lead-dispositions/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        updated?: number;
        not_found?: string[];
        warnings?: string[];
      };
      if (!res.ok) throw new Error(json.error || "Import failed");
      const summary = { updated: json.updated ?? 0, not_found: json.not_found ?? [], warnings: json.warnings ?? [] };
      setResult(summary);
      setRows([]);
      if (summary.updated > 0) {
        message.success(`${summary.updated} lead(s) updated`);
        onImported();
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : "Import failed");
    } finally {
      setImporting(false);
    }
  };

  const close = () => {
    reset();
    onClose();
  };

  return (
    <Modal
      title="Import Dispositions"
      open={open}
      onCancel={close}
      onOk={result ? close : handleImport}
      okText={result ? "Done" : rows.length > 0 ? `Import ${rows.length} row(s)` : "Import"}
      okButtonProps={{ disabled: !result && rows.length === 0, loading: importing }}
      cancelButtonProps={{ style: result ? { display: "none" } : undefined }}
      width={560}
      destroyOnClose
    >
      <Text type="secondary" style={{ display: "block", marginBottom: 12 }}>
        Download the leads with <b>Export CSV</b>, fill in the <b>Lead Disposition</b> and/or <b>Your Disposition</b>{" "}
        columns, and upload the file here. Leads are matched by <b>Lead ID</b>. A blank cell keeps the current value.
      </Text>

      {!result && (
        <Upload.Dragger
          accept=".xlsx,.xls,.csv"
          maxCount={1}
          showUploadList={false}
          beforeUpload={(file) => handleFile(file)}
        >
          <p className="ant-upload-drag-icon">
            <InboxOutlined />
          </p>
          <p className="ant-upload-text">{fileName || "Click or drag an Excel / CSV file here"}</p>
        </Upload.Dragger>
      )}

      {parseError && <Alert type="error" showIcon message={parseError} style={{ marginTop: 12 }} />}
      {rows.length > 0 && !result && (
        <Text type="success" style={{ display: "block", marginTop: 12 }}>
          {rows.length} row(s) ready to import.
        </Text>
      )}

      {result && (
        <div style={{ marginTop: 4 }}>
          <Alert
            type={result.updated > 0 ? "success" : "warning"}
            showIcon
            message={`${result.updated} lead(s) updated`}
          />
          {result.not_found.length > 0 && (
            <Alert
              style={{ marginTop: 10 }}
              type="warning"
              showIcon
              message={`${result.not_found.length} Lead ID(s) not found in your campaigns`}
              description={result.not_found.slice(0, 10).join(", ") + (result.not_found.length > 10 ? ", …" : "")}
            />
          )}
          {result.warnings.length > 0 && (
            <Alert
              style={{ marginTop: 10 }}
              type="warning"
              showIcon
              message="Some values were skipped"
              description={
                <div style={{ maxHeight: 160, overflow: "auto" }}>
                  {result.warnings.map((w) => (
                    <div key={w}>{w}</div>
                  ))}
                </div>
              }
            />
          )}
        </div>
      )}
    </Modal>
  );
}
