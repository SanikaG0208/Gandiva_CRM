/**
 * Server-Timing helper for measuring hot API routes (mobile perf).
 * Emits `Server-Timing` + `Timing-Allow-Origin: *` so Expo/web can read it.
 */

import { NextResponse } from "next/server";

export type TimingMarks = Record<string, number>;

export function createServerTimer(): {
  mark: (name: string) => void;
  ms: (name: string) => number | undefined;
  headerValue: () => string;
  apply: (headers: Headers) => void;
  totalMs: () => number;
} {
  const start = performance.now();
  const marks: TimingMarks = {};
  let last = start;

  return {
    mark(name: string) {
      const now = performance.now();
      marks[name] = now - last;
      last = now;
    },
    ms(name: string) {
      return marks[name];
    },
    totalMs() {
      return performance.now() - start;
    },
    headerValue() {
      const parts = Object.entries(marks).map(
        ([name, dur]) => `${sanitizeName(name)};dur=${dur.toFixed(1)}`
      );
      parts.push(`total;dur=${(performance.now() - start).toFixed(1)}`);
      return parts.join(", ");
    },
    apply(headers: Headers) {
      headers.set("Server-Timing", this.headerValue());
      headers.set("Timing-Allow-Origin", "*");
    },
  };
}

function sanitizeName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
}

/** Clamp mobile list page size: default 20, max 50. */
export function clampMobileLimit(raw: unknown, fallback = 20): number {
  const n = typeof raw === "number" ? raw : parseInt(String(raw ?? fallback), 10);
  if (Number.isNaN(n)) return fallback;
  return Math.max(1, Math.min(50, n));
}

export function isMobileView(sp: URLSearchParams): boolean {
  return (sp.get("view") ?? "").trim().toLowerCase() === "mobile";
}

export function parseIncludeSet(sp: URLSearchParams): Set<string> {
  const raw = sp.get("include") ?? "";
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function jsonWithTiming(
  body: unknown,
  timer: ReturnType<typeof createServerTimer>,
  init?: { status?: number; headers?: HeadersInit }
): NextResponse {
  const headers = new Headers(init?.headers);
  timer.apply(headers);
  return NextResponse.json(body, { status: init?.status, headers });
}

/** Attach Server-Timing to an existing NextResponse (success or error). */
export function withTiming(
  response: NextResponse,
  timer: ReturnType<typeof createServerTimer>
): NextResponse {
  timer.apply(response.headers);
  return response;
}
