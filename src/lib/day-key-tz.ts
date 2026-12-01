const dayFormatters = new Map<string, Intl.DateTimeFormat>();

/**
 * The calendar day (YYYY-MM-DD) of an ISO timestamp in the given timezone.
 * Reuses one Intl formatter per timezone. Converting every row with dayjs creates a timezone
 * formatter each time, which is roughly 50x slower when a request handles thousands of leads.
 */
export function dayKeyInTz(iso: string, tz: string): string {
  let formatter = dayFormatters.get(tz);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    dayFormatters.set(tz, formatter);
  }
  return formatter.format(new Date(iso));
}
