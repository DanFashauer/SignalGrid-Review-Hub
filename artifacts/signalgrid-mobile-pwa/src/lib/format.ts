import { formatDistanceToNow } from "date-fns";

/**
 * A rate that may be absent. `(metrics?.allowRate || 0) * 100` rendered
 * "0.0%" for a metrics feed that never answered — a measured figure minted from
 * nothing. Absent renders as a dash, exactly as the desktop does.
 */
export function formatRate(fraction: number | undefined): string {
  if (fraction === undefined || !Number.isFinite(fraction)) return "–";
  // A fraction outside 0..1 is malformed metric input, not a measurement: never clamp it.
  if (fraction < 0 || fraction > 1) return "–";
  return `${(fraction * 100).toFixed(1)}%`;
}

// A whole ISO 8601 date or date-time, anchored at both ends: YYYY-MM-DD alone,
// or the date, "T", HH:MM with optional :SS and fraction, then an optional "Z"
// or numeric offset (+HH:MM or +HHMM). Nothing may precede or follow it.
const ISO_8601_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

export function formatTimeAgo(dateString: string | undefined): string {
  if (!dateString) return "unknown";
  // A non-string timestamp is malformed input, not a date: `new Date(1)` reads
  // as 1970 and an array is coerced to its string. Never date it.
  if (typeof dateString !== "string") return "unknown";
  // The API sends ISO 8601 timestamps, but the date parser also accepts loose
  // text that never held a time: "7", "allow 1" and "decision 3" each read as
  // a date decades ago. A YYYY-MM-DD prefix is not enough: text after it still
  // reached the parser, so "2026-12-04junk" read "jun" as June and was dated
  // from a day the string never named. Only the whole ISO string is dated.
  if (!ISO_8601_TIMESTAMP.test(dateString)) return "unknown";
  const parsed = new Date(dateString);
  // An invalid parsed date, such as month 13 or hour 25, is never dated.
  if (Number.isNaN(parsed.getTime())) return "unknown";
  // The parser rolls a day that does not exist into the next month:
  // "2026-02-31" was dated from 3 March, a day the string never named. A
  // date-only string is parsed as midnight UTC, so it names a real day only
  // when the parsed date holds the written year, month and day in UTC. A
  // date-time's date is local to its offset, so its YYYY-MM-DD part is parsed
  // alone, as a date-only string, and checked the same way.
  const calendarDay =
    dateString.length === 10 ? parsed : new Date(dateString.slice(0, 10));
  if (
    calendarDay.getUTCFullYear() !== Number(dateString.slice(0, 4)) ||
    calendarDay.getUTCMonth() + 1 !== Number(dateString.slice(5, 7)) ||
    calendarDay.getUTCDate() !== Number(dateString.slice(8, 10))
  ) {
    return "unknown";
  }
  try {
    // A server timestamp a few seconds ahead of the device clock is ordinary
    // clock skew, not a future event, and it read "in less than a minute". An
    // event that has just happened reads "just now" on either side of the
    // device clock. Times further in the future keep their "in ..." wording.
    return formatDistanceToNow(parsed, { addSuffix: true })
      .replace("about ", "")
      .replace("less than a minute ago", "just now")
      .replace("in less than a minute", "just now");
  } catch (e) {
    return "unknown";
  }
}

export function formatLatency(ms: number | undefined): string {
  // Below zero is not a measured duration (clock skew can mint one); render it
  // as absent. Negative zero is not below zero and stays a measured 0ms.
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return "–";
  return `${ms.toFixed(0)}ms`;
}

export function formatNumber(n: number | undefined): string {
  // An absent count is not zero. "Total Decisions 0" for a feed that never
  // answered was byte-identical to a real zero; the dash is what the desktop
  // renders for the same state, and it is the honest one.
  if (n === undefined || !Number.isFinite(n)) return "–";
  // k is chosen before rounding: 999950+ would render "1000.0k". When the
  // one-decimal thousands figure rounds to 1000.0, use the millions form.
  if (n >= 1000000 || (n >= 1000 && (n / 1000).toFixed(1) === "1000.0")) {
    return `${(n / 1000000).toFixed(1)}M`;
  }
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return n.toString();
}
