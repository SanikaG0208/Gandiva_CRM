/**
 * Client-safe (no server imports): who may read a lead's activity log, and how roles are labelled in it.
 * Role names are normalised: lower-case, spaces as underscores.
 */
export const LEAD_ACTIVITY_LOG_VIEWER_ROLES = [
  "admin",
  "team_leader",
  "tl",
  "stl",
  "senior_team_leader",
  "qa",
  "qa_tl",
  "mis",
  "mis_tl",
] as const;

export const LEAD_ACTIVITY_ROLE_LABELS: Record<string, string> = {
  admin: "Admin",
  team_leader: "TL",
  tl: "TL",
  stl: "STL",
  senior_team_leader: "STL",
  qa: "QA",
  qa_tl: "QA TL",
  mis: "MIS",
  mis_tl: "MIS TL",
  sales: "Sales",
  sales_manager: "Sales Manager",
  operations_manager: "Operations Manager",
  agent: "Agent",
  dc: "DC",
};
