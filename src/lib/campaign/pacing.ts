/**
 * Lead pacing rules. Pure functions only (no database or framework imports), so the
 * date and carry-forward maths can be tested directly. Persistence lives in pacing-sync.ts.
 *
 * Dates are calendar dates ("YYYY-MM-DD"). Date arithmetic is done in UTC so a
 * local timezone can never shift a due date by a day.
 */

/** Dropdown presets. Any other whole number of days is entered as "Custom". */
export const PACING_INTERVAL_PRESETS = [3, 5, 7, 8, 10, 15, 30] as const;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Adds whole calendar days to an ISO date and returns the ISO date. */
export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** First Due Date = Pacing Start Date + Pacing Interval (Days). */
export function firstDueDate(startDate: string, intervalDays: number): string {
  return addDays(startDate, intervalDays);
}

/** Form and JSON payloads may send numbers as strings. Empty strings and null stay as-is. */
export function coerceNumber(value: unknown): unknown {
  return typeof value === "string" && value.trim() !== "" ? Number(value) : value;
}

export interface PacingInput {
  batchCount: unknown;
  intervalDays: unknown;
  startDate: unknown;
  /** The campaign's Total Allocation (the overall target). Null means no cap. */
  totalAllocation: number | null;
}

/** Backend validation. Returns one message per problem; an empty list means valid. */
export function validatePacingInput(input: PacingInput): string[] {
  const errors: string[] = [];
  const batch = input.batchCount;
  if (typeof batch !== "number" || !Number.isInteger(batch) || batch <= 0) {
    errors.push("Pacing batch count must be a positive whole number.");
  } else if (input.totalAllocation != null && batch > input.totalAllocation) {
    errors.push(
      `Pacing batch count (${batch}) cannot exceed the campaign's total allocation (${input.totalAllocation}).`
    );
  }
  const interval = input.intervalDays;
  if (typeof interval !== "number" || !Number.isInteger(interval) || interval <= 0) {
    errors.push("Pacing interval must be a positive whole number of days.");
  }
  if (!isIsoDate(input.startDate)) {
    errors.push("Pacing start date is required.");
  }
  return errors;
}

export interface PreviousCycle {
  dueDate: string;
  cycleTarget: number;
  actual: number;
}

export interface PlannedCycle {
  cycleNumber: number;
  periodStartDate: string;
  dueDate: string;
  baseBatchTarget: number;
  carryForwardIn: number;
  cycleTarget: number;
}

/** Outstanding part of a cycle that rolls into the next one. Never negative. */
export function carryForwardOut(cycleTarget: number, actual: number): number {
  return Math.max(0, cycleTarget - actual);
}

/**
 * Plans the next cycle.
 *
 *   Carry-Forward Balance = max(0, Previous Cycle Target - Actual Leads in Previous Cycle)
 *   Cycle Target          = min(Batch Count + Carry-Forward Balance, Remaining Campaign Target)
 *
 * `allocatedSoFar` is the sum of actuals across every existing cycle, so the remaining target
 * never counts the same lead twice. Returns null when nothing remains to plan.
 */
export function planNextCycle(args: {
  batchCount: number;
  intervalDays: number;
  startDate: string;
  totalAllocation: number | null;
  allocatedSoFar: number;
  previous: (PreviousCycle & { cycleNumber: number }) | null;
}): PlannedCycle | null {
  const remaining =
    args.totalAllocation == null ? Number.POSITIVE_INFINITY : args.totalAllocation - args.allocatedSoFar;
  if (remaining <= 0) return null;

  const carryIn = args.previous ? carryForwardOut(args.previous.cycleTarget, args.previous.actual) : 0;
  const cycleTarget = Math.min(args.batchCount + carryIn, remaining);
  if (cycleTarget <= 0) return null;

  return {
    cycleNumber: args.previous ? args.previous.cycleNumber + 1 : 1,
    periodStartDate: args.previous ? args.previous.dueDate : args.startDate,
    dueDate: args.previous
      ? addDays(args.previous.dueDate, args.intervalDays)
      : firstDueDate(args.startDate, args.intervalDays),
    baseBatchTarget: args.batchCount,
    carryForwardIn: carryIn,
    cycleTarget,
  };
}

export interface CycleSummaryRow {
  cycle_number: number;
  due_date: string;
  cycle_target: number;
  actual_allocated_count: number;
  carry_forward_in: number;
  carry_forward_out: number;
  cycle_status: string;
}

/**
 * What the campaign screens show. The current cycle is the one still open (due after today), or
 * the last cycle when none is open. The next pacing date is that cycle's due date. The carry-forward
 * balance is the outstanding amount from the most recent ended cycle that will roll into the next.
 */
export function summarizePacing(cycles: CycleSummaryRow[], today: string) {
  if (cycles.length === 0) {
    return {
      current: null as CycleSummaryRow | null,
      nextDueDate: null as string | null,
      carryForwardBalance: 0,
      actualAllocated: 0,
    };
  }
  const ordered = [...cycles].sort((a, b) => a.cycle_number - b.cycle_number);
  const current = ordered.find((c) => c.due_date > today) ?? ordered[ordered.length - 1];
  const ended = ordered.filter((c) => c.due_date <= today);
  const lastEnded = ended[ended.length - 1];
  return {
    current,
    nextDueDate: current.due_date,
    carryForwardBalance: lastEnded ? lastEnded.carry_forward_out : 0,
    actualAllocated: ordered.reduce((sum, c) => sum + c.actual_allocated_count, 0),
  };
}

/**
 * Status of a cycle. A cycle covers [periodStart, dueDate), so it has ended once the
 * due date is today or earlier.
 */
export function cycleStatus(args: { cycleTarget: number; actual: number; dueDate: string; today: string }): "open" | "met" | "short" {
  if (args.actual >= args.cycleTarget) return "met";
  return args.dueDate <= args.today ? "short" : "open";
}
