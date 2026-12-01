export const LEAD_SOFT_DELETE_COLUMN = "lead_is_mark_as_deleted";

export function applyLeadSoftDeleteFilter<T extends { eq: (column: string, value: boolean) => T }>(
  query: T
): T {
  return query.eq(LEAD_SOFT_DELETE_COLUMN, false);
}

export function isDeletedLeadRecord(
  record: { lead_is_mark_as_deleted?: boolean | null } | null | undefined
): boolean {
  return Boolean(record?.lead_is_mark_as_deleted);
}
