// Single source of truth for the Simplified Management lead pipeline.
// The DB CHECK constraint on simplified_leads.status (migration
// 20260925120000_simplified_lead_management.sql) must match STAGE_VALUES.

export const LEAD_STAGES = [
  { value: "new", label: "New Lead", color: "gold" },
  { value: "contact_attempted", label: "Contact Attempted", color: "orange" },
  { value: "connected", label: "Connected", color: "cyan" },
  { value: "qualified", label: "Qualified", color: "blue" },
  { value: "demo_scheduled", label: "Demo Scheduled", color: "geekblue" },
  { value: "demo_completed", label: "Demo Completed", color: "purple" },
  { value: "quotation_sent", label: "Quotation Sent", color: "magenta" },
  { value: "negotiation", label: "Negotiation", color: "volcano" },
  { value: "won", label: "Won – Payment Plan Confirmed", color: "green" },
  { value: "onboarding", label: "Onboarding / Implementation", color: "lime" },
  { value: "active_client", label: "Active Client", color: "success" },
  { value: "follow_up", label: "Follow-up Required", color: "processing" },
  { value: "nurturing", label: "Nurturing / Future Prospect", color: "default" },
  { value: "lost", label: "Lost / Not Interested", color: "red" },
] as const;

export type LeadStatus = (typeof LEAD_STAGES)[number]["value"];

export const STAGE_VALUES: LeadStatus[] = LEAD_STAGES.map((s) => s.value);

export const STAGE_LABELS = Object.fromEntries(LEAD_STAGES.map((s) => [s.value, s.label])) as Record<
  LeadStatus,
  string
>;

export const STAGE_COLORS = Object.fromEntries(LEAD_STAGES.map((s) => [s.value, s.color])) as Record<
  LeadStatus,
  string
>;

export const STAGE_OPTIONS = LEAD_STAGES.map((s) => ({ value: s.value as LeadStatus, label: s.label as string }));

export function isLeadStatus(value: unknown): value is LeadStatus {
  return typeof value === "string" && (STAGE_VALUES as string[]).includes(value);
}

export function stageLabel(status: string | null | undefined): string {
  return status ? STAGE_LABELS[status as LeadStatus] ?? status : "—";
}

/** Stages where no further follow-up is expected (excluded from overdue counts). */
export const NO_FOLLOW_UP_STAGES: LeadStatus[] = ["lost", "active_client"];

// Summary buckets for the campaign tables and dashboards, so they stay a
// compact four columns instead of fourteen.
export const STAGE_GROUPS = {
  new: { label: "New", stages: ["new"] as LeadStatus[] },
  follow_up: {
    label: "Follow Up",
    stages: ["contact_attempted", "follow_up", "nurturing"] as LeadStatus[],
  },
  in_progress: {
    label: "In Pipeline",
    stages: ["connected", "qualified", "demo_scheduled", "demo_completed", "quotation_sent", "negotiation"] as LeadStatus[],
  },
  closed: {
    label: "Won / Lost",
    stages: ["won", "onboarding", "active_client", "lost"] as LeadStatus[],
  },
};

export type StageGroupKey = keyof typeof STAGE_GROUPS;

export const EMPTY_GROUP_COUNTS = { new: 0, follow_up: 0, in_progress: 0, closed: 0, total: 0 };

export function stageGroupOf(status: string): StageGroupKey | null {
  for (const key of Object.keys(STAGE_GROUPS) as StageGroupKey[]) {
    if ((STAGE_GROUPS[key].stages as string[]).includes(status)) return key;
  }
  return null;
}

/** Filter-select options: all stages, plus the four summary groups (comma-joined stage list). */
export const STAGE_FILTER_OPTIONS = [
  {
    label: "Groups",
    // One-stage groups are skipped: their value would equal the plain stage's
    // value, and a Select needs unique option values.
    options: (Object.keys(STAGE_GROUPS) as StageGroupKey[])
      .filter((key) => STAGE_GROUPS[key].stages.length > 1)
      .map((key) => ({
        value: STAGE_GROUPS[key].stages.join(","),
        label: `${STAGE_GROUPS[key].label} (group)`,
      })),
  },
  { label: "Stages", options: STAGE_OPTIONS },
];

/** Parses a `status` query param: one stage or a comma-separated list. Invalid values are dropped. */
export function parseStatusParam(param: string | null | undefined): LeadStatus[] {
  if (!param) return [];
  return param
    .split(",")
    .map((s) => s.trim())
    .filter(isLeadStatus);
}
