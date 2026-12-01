import { describe, expect, it } from "vitest";
import { encodeCursor, decodeCursor } from "@/lib/command/db";
import {
  compareDeliveredAtDescNullsLast,
  pageDeliveredAtDescNullsLast,
  type DeliveredAtCursorRow,
} from "@/lib/command/list-client-viewer-delivered-leads";

/**
 * Cursor pages must cross dated → NULL delivered_at without duplicates/gaps,
 * matching web: delivered_at DESC NULLS LAST, id DESC.
 */

function ids(rows: DeliveredAtCursorRow[]): string[] {
  return rows.map((r) => r.id);
}

describe("delivered_at DESC NULLS LAST cursor pagination", () => {
  const fixture: DeliveredAtCursorRow[] = [
    { id: "d3", delivered_at: "2026-11-03T00:00:00.000Z" },
    { id: "d2", delivered_at: "2026-11-02T00:00:00.000Z" },
    { id: "d1b", delivered_at: "2026-11-01T00:00:00.000Z" },
    { id: "d1a", delivered_at: "2026-11-01T00:00:00.000Z" },
    { id: "n3", delivered_at: null },
    { id: "n2", delivered_at: null },
    { id: "n1", delivered_at: null },
  ];

  it("orders like web (nulls last; within null tail by id DESC only)", () => {
    const ordered = [...fixture].sort(compareDeliveredAtDescNullsLast);
    expect(ids(ordered)).toEqual(["d3", "d2", "d1b", "d1a", "n3", "n2", "n1"]);
  });

  it("pages across dated → NULL with no duplicates, no gaps; last page ends cleanly", () => {
    const limit = 3;
    const seen: string[] = [];
    let cursor: DeliveredAtCursorRow | null = null;
    let pages = 0;
    let lastHasMore = true;

    while (lastHasMore) {
      pages += 1;
      expect(pages).toBeLessThanOrEqual(10);
      const { page, hasMore, nextCursor } = pageDeliveredAtDescNullsLast(
        fixture,
        limit,
        cursor
      );
      for (const row of page) {
        expect(seen).not.toContain(row.id);
        seen.push(row.id);
      }
      lastHasMore = hasMore;
      cursor = nextCursor;
      if (!hasMore) {
        expect(nextCursor).toBeNull();
      }
    }

    expect(seen).toEqual(["d3", "d2", "d1b", "d1a", "n3", "n2", "n1"]);
    expect(pages).toBe(3); // 3+3+1
  });

  it("dated cursor next page includes the NULL tail", () => {
    const { page, nextCursor } = pageDeliveredAtDescNullsLast(fixture, 3, null);
    expect(ids(page)).toEqual(["d3", "d2", "d1b"]);
    expect(nextCursor).toEqual({ id: "d1b", delivered_at: "2026-11-01T00:00:00.000Z" });

    const page2 = pageDeliveredAtDescNullsLast(fixture, 3, nextCursor);
    expect(ids(page2.page)).toEqual(["d1a", "n3", "n2"]);
    expect(page2.nextCursor).toEqual({ id: "n2", delivered_at: null });

    const page3 = pageDeliveredAtDescNullsLast(fixture, 3, page2.nextCursor);
    expect(ids(page3.page)).toEqual(["n1"]);
    expect(page3.hasMore).toBe(false);
    expect(page3.nextCursor).toBeNull();
  });

  it("encode/decode preserves NULL delivered_at in the cursor token", () => {
    const token = encodeCursor("n2", null);
    expect(decodeCursor(token)).toEqual({ id: "n2", created_at: null });
    const dated = encodeCursor("d1b", "2026-11-01T00:00:00.000Z");
    expect(decodeCursor(dated)).toEqual({
      id: "d1b",
      created_at: "2026-11-01T00:00:00.000Z",
    });
  });
});
