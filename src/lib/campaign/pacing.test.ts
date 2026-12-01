import { test } from "node:test";
import { strict as assert } from "node:assert";
import {
  addDays,
  carryForwardOut,
  cycleStatus,
  firstDueDate,
  isIsoDate,
  planNextCycle,
  summarizePacing,
  validatePacingInput,
  type PlannedCycle,
} from "./pacing";

/** Runs the planner in sequence, treating every cycle as fully delivered unless actuals are given. */
function plan(
  cycles: number,
  opts: { batchCount: number; intervalDays: number; startDate: string; totalAllocation: number | null },
  actuals: number[] = []
): PlannedCycle[] {
  const out: PlannedCycle[] = [];
  let allocatedSoFar = 0;
  for (let i = 0; i < cycles; i++) {
    const previous = out.length
      ? { cycleNumber: out[out.length - 1].cycleNumber, dueDate: out[out.length - 1].dueDate, cycleTarget: out[out.length - 1].cycleTarget, actual: actuals[i - 1] ?? out[out.length - 1].cycleTarget }
      : null;
    const next = planNextCycle({ ...opts, allocatedSoFar, previous });
    if (!next) break;
    out.push(next);
    allocatedSoFar += actuals[i] ?? next.cycleTarget;
  }
  return out;
}

test("addDays crosses month and leap-year boundaries", () => {
  assert.equal(addDays("2026-10-26", 3), "2026-10-29");
  assert.equal(addDays("2026-10-30", 3), "2026-11-02");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(addDays("2027-02-28", 1), "2027-03-01");
});

test("First due date = start + interval (spec example: 26 Oct + 3 days = 29 Oct)", () => {
  assert.equal(firstDueDate("2026-10-26", 3), "2026-10-29");
});

test("Recurring schedule advances from the previous due date by the interval (spec table)", () => {
  const cycles = plan(4, { batchCount: 10, intervalDays: 3, startDate: "2026-10-26", totalAllocation: null });
  assert.deepEqual(
    cycles.map((c) => [c.dueDate, c.cycleTarget]),
    [
      ["2026-10-29", 10],
      ["2026-11-01", 10],
      ["2026-11-04", 10],
      ["2026-11-07", 10],
    ]
  );
  assert.equal(cycles[1].periodStartDate, "2026-10-29");
});

test("Carry-forward: 10 target, 8 delivered -> next cycle 12", () => {
  const first = planNextCycle({
    batchCount: 10, intervalDays: 3, startDate: "2026-10-26", totalAllocation: null, allocatedSoFar: 0, previous: null,
  })!;
  assert.equal(first.cycleTarget, 10);
  const second = planNextCycle({
    batchCount: 10, intervalDays: 3, startDate: "2026-10-26", totalAllocation: null, allocatedSoFar: 8,
    previous: { cycleNumber: 1, dueDate: first.dueDate, cycleTarget: 10, actual: 8 },
  })!;
  assert.equal(second.carryForwardIn, 2);
  assert.equal(second.cycleTarget, 12);
});

test("Carry-forward: 12 target, 9 delivered -> next cycle 13", () => {
  const cycle = planNextCycle({
    batchCount: 10, intervalDays: 3, startDate: "2026-10-26", totalAllocation: null, allocatedSoFar: 17,
    previous: { cycleNumber: 2, dueDate: "2026-11-01", cycleTarget: 12, actual: 9 },
  })!;
  assert.equal(cycle.carryForwardIn, 3);
  assert.equal(cycle.cycleTarget, 13);
});

test("Spec example: total 100, batch 10, cycle 1 delivers 7 -> cycle 2 target 13", () => {
  const first = planNextCycle({
    batchCount: 10, intervalDays: 7, startDate: "2026-10-26", totalAllocation: 100, allocatedSoFar: 0, previous: null,
  })!;
  const second = planNextCycle({
    batchCount: 10, intervalDays: 7, startDate: "2026-10-26", totalAllocation: 100, allocatedSoFar: 7,
    previous: { cycleNumber: 1, dueDate: first.dueDate, cycleTarget: first.cycleTarget, actual: 7 },
  })!;
  assert.equal(second.cycleTarget, 13);
});

test("Cycle target never exceeds the remaining campaign allocation", () => {
  const cycle = planNextCycle({
    batchCount: 10, intervalDays: 3, startDate: "2026-10-26", totalAllocation: 100, allocatedSoFar: 95,
    previous: { cycleNumber: 9, dueDate: "2026-12-01", cycleTarget: 10, actual: 5 },
  })!;
  assert.equal(cycle.cycleTarget, 5);
});

test("Planning stops once the allocation is fully covered", () => {
  assert.equal(planNextCycle({
    batchCount: 10, intervalDays: 3, startDate: "2026-10-26", totalAllocation: 100, allocatedSoFar: 100,
    previous: { cycleNumber: 10, dueDate: "2026-12-01", cycleTarget: 10, actual: 10 },
  }), null);
});

test("A full run over a 100-lead campaign plans exactly 100 leads when every cycle delivers its target", () => {
  const cycles = plan(50, { batchCount: 10, intervalDays: 3, startDate: "2026-10-26", totalAllocation: 100 });
  assert.equal(cycles.reduce((sum, c) => sum + c.cycleTarget, 0), 100);
});

test("Missed-then-shortfall carries forward without counting leads twice", () => {
  // Cycle 1 target 10 delivered 0; cycle 2 target 20 (10 + 10 carried). Total 100 caps the sum.
  const cycles = plan(3, { batchCount: 10, intervalDays: 3, startDate: "2026-10-26", totalAllocation: 100 }, [0, 0]);
  assert.deepEqual(cycles.map((c) => c.cycleTarget), [10, 20, 30]);
  assert.equal(cycles.reduce((sum, c) => sum + c.cycleTarget, 0), 60);
});

test("carryForwardOut is never negative", () => {
  assert.equal(carryForwardOut(10, 12), 0);
  assert.equal(carryForwardOut(10, 8), 2);
});

test("cycleStatus: met when delivered reaches target, short after the due date, open before", () => {
  assert.equal(cycleStatus({ cycleTarget: 10, actual: 10, dueDate: "2026-10-29", today: "2026-10-28" }), "met");
  assert.equal(cycleStatus({ cycleTarget: 10, actual: 8, dueDate: "2026-10-29", today: "2026-10-28" }), "open");
  assert.equal(cycleStatus({ cycleTarget: 10, actual: 8, dueDate: "2026-10-29", today: "2026-10-29" }), "short");
});

test("validatePacingInput accepts a valid configuration", () => {
  assert.deepEqual(
    validatePacingInput({ batchCount: 10, intervalDays: 3, startDate: "2026-10-26", totalAllocation: 100 }),
    []
  );
});

test("validatePacingInput rejects non-positive, fractional, and over-allocation batch counts", () => {
  const base = { intervalDays: 3, startDate: "2026-10-26", totalAllocation: 100 };
  assert.equal(validatePacingInput({ ...base, batchCount: 0 }).length, 1);
  assert.equal(validatePacingInput({ ...base, batchCount: 2.5 }).length, 1);
  assert.equal(validatePacingInput({ ...base, batchCount: "10" }).length, 1);
  assert.equal(validatePacingInput({ ...base, batchCount: 101 }).length, 1);
});

test("validatePacingInput rejects bad intervals and dates", () => {
  assert.equal(validatePacingInput({ batchCount: 10, intervalDays: 0, startDate: "2026-10-26", totalAllocation: null }).length, 1);
  assert.equal(validatePacingInput({ batchCount: 10, intervalDays: 3, startDate: "2026-02-30", totalAllocation: null }).length, 1);
  assert.equal(validatePacingInput({ batchCount: 10, intervalDays: 3, startDate: null, totalAllocation: null }).length, 1);
});

test("isIsoDate only accepts real calendar dates in YYYY-MM-DD form", () => {
  assert.equal(isIsoDate("2026-10-26"), true);
  assert.equal(isIsoDate("2026-13-01"), false);
  assert.equal(isIsoDate("26-10-2026"), false);
});

test("summarizePacing: current cycle is the open one, with its due date as the next pacing date", () => {
  const cycles = [
    { cycle_number: 1, due_date: "2026-10-29", cycle_target: 10, actual_allocated_count: 8, carry_forward_in: 0, carry_forward_out: 2, cycle_status: "short" },
    { cycle_number: 2, due_date: "2026-11-01", cycle_target: 12, actual_allocated_count: 3, carry_forward_in: 2, carry_forward_out: 0, cycle_status: "open" },
  ];
  const summary = summarizePacing(cycles, "2026-10-30");
  assert.equal(summary.current?.cycle_number, 2);
  assert.equal(summary.nextDueDate, "2026-11-01");
  assert.equal(summary.carryForwardBalance, 2);
  assert.equal(summary.actualAllocated, 11);
});

test("summarizePacing: with every cycle ended, shows the last cycle and no open balance beyond it", () => {
  const cycles = [
    { cycle_number: 1, due_date: "2026-10-29", cycle_target: 10, actual_allocated_count: 10, carry_forward_in: 0, carry_forward_out: 0, cycle_status: "met" },
  ];
  const summary = summarizePacing(cycles, "2026-11-05");
  assert.equal(summary.current?.cycle_number, 1);
  assert.equal(summary.carryForwardBalance, 0);
});

test("summarizePacing: no cycles gives an empty summary", () => {
  const summary = summarizePacing([], "2026-10-26");
  assert.equal(summary.current, null);
  assert.equal(summary.nextDueDate, null);
  assert.equal(summary.actualAllocated, 0);
});
