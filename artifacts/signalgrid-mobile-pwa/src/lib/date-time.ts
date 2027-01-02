import { formatTimeAgo } from "./format.ts";

/**
 * Date-time text for the decision metadata "Time" row, pure so it can be tested
 * without React.
 *
 * Fail-closed: anything that is not a nonblank string parsing to a valid date
 * reads "unknown" (the placeholder `formatTimeAgo` already uses), never the
 * literal "Invalid Date" and never an epoch date. `new Date(null)` is the Unix
 * epoch and `new Date(0)` or `new Date([])` coerce, so non-strings are refused
 * before parsing rather than dated.
 */
export function formatDateTime(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") return "unknown";
  if (formatTimeAgo(value) === "unknown") return "unknown";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "unknown";
  return parsed.toLocaleString();
}

/** The same check for a clock time alone: "unknown" for anything `formatDateTime` refuses. */
export function formatClockTime(value: unknown): string {
  if (typeof value !== "string" || formatDateTime(value) === "unknown") return "unknown";
  return new Date(value).toLocaleTimeString();
}
