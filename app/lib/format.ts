import type { Batch } from "./types";

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/** "2026-08-14" -> "Aug 14, 2026" (no time zone shift). */
export function formatDay(day: string): string {
  const m = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return day;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** "2026-08-14" -> "August 14, 2026". */
export function longDay(day: string): string {
  const m = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return day;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export type BatchStatus = "new" | "working" | "review" | "ready" | "approved" | "error";

export function batchStatus(b: Pick<Batch, "run" | "approved">): BatchStatus {
  if (b.run.status === "running") return "working";
  if (b.run.status === "error") return "error";
  const r = b.run.result;
  if (!r) return "new";
  if (b.approved) return "approved";
  return r.checks.every((c) => c.pass) ? "ready" : "review";
}

export const STATUS_LABELS: Record<BatchStatus, string> = {
  new: "Not run yet",
  working: "Working",
  review: "Points to check",
  ready: "Ready to approve",
  approved: "Approved for release",
  error: "Needs attention",
};
