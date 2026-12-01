/**
 * Commercial fields a client_viewer must never receive from campaign endpoints
 * (security finding S-03). `booked` is listed defensively: it is not a column today,
 * but must stay hidden if one is added.
 */
export const CLIENT_MONEY_KEYS = ["cpl", "revenue", "booked", "total_campaign_spend"] as const;

/**
 * Fields from `campaign_metrics` that Metrics / Average Analysis may expose to
 * client_viewer. Everything else (spend, QA counts, increments, ids, …) is dropped.
 */
export const CLIENT_SAFE_CAMPAIGN_METRICS_KEYS = [
  "total_leads_allocated",
  "total_leads_delivered",
  "deficit_leads",
  "channel_split",
  "sponsor_name",
] as const;

const NESTED_METRICS_KEY = "campaign_metrics";

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function stripKeys(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...obj };
  for (const key of CLIENT_MONEY_KEYS) delete out[key];
  return out;
}

/**
 * Allowlist serializer for a `campaign_metrics` row (or null) for client_viewer.
 * Never returns spend / cpl / revenue / booked or internal QA counters.
 */
export function toClientSafeCampaignMetrics(
  metrics: Record<string, unknown> | null | undefined
): Record<string, unknown> | null {
  if (!metrics || !isPlainObject(metrics)) return null;
  const out: Record<string, unknown> = {};
  for (const key of CLIENT_SAFE_CAMPAIGN_METRICS_KEYS) {
    if (Object.prototype.hasOwnProperty.call(metrics, key)) {
      out[key] = metrics[key];
    }
  }
  // Defense in depth — never leak money keys even if allowlist drifts.
  return stripKeys(out);
}

/**
 * Returns a copy of a campaign row without money fields, including inside the nested
 * `campaign_metrics` embed (PostgREST returns an object or an array of objects).
 * Input is not mutated.
 */
export function stripClientMoneyFields<T extends Record<string, unknown>>(row: T): T {
  const out = stripKeys(row);
  const metrics = out[NESTED_METRICS_KEY];
  if (Array.isArray(metrics)) {
    out[NESTED_METRICS_KEY] = metrics.map((m) => (isPlainObject(m) ? stripKeys(m) : m));
  } else if (isPlainObject(metrics)) {
    out[NESTED_METRICS_KEY] = stripKeys(metrics);
  }
  return out as T;
}
