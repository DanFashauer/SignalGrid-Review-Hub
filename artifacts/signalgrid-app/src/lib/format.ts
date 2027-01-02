import { format, formatDistanceToNow, isValid } from "date-fns";

// The API sends ISO 8601 timestamps. The JavaScript date parser also accepts loose
// text such as "7", "allow 1" or "decision 3" and guesses a date for it (work item 98),
// and it keeps reading text after a valid date, so "2026-12-04junk" was dated from
// 12 June 2026 (work item 102). A string reaches the parser only when the WHOLE string
// is an ISO 8601 date or date-time: YYYY-MM-DD alone, or YYYY-MM-DD, "T", HH:mm with
// optional :ss and .fraction, then an optional "Z" or numeric offset (+HH:mm or +HHmm).
// This is a shape check only: field ranges are left to the parser, isValid and namesRealDay below.
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

// The parser can also roll a day that does not exist in its month into the next month, so "2026-02-31"
// was dated 3 March, a day the string never named (work item 106). The date part (the first ten
// characters, YYYY-MM-DD) is parsed alone, as a UTC date, and its UTC year, month and day must equal the
// ones written in the string. The written date part is compared, never the parsed instant, so a real day
// whose offset crosses midnight UTC, such as "2028-02-29T23:30:00-05:00", still renders.
function namesRealDay(dateStr: string): boolean {
  const datePart = dateStr.slice(0, 10);
  const day = new Date(datePart);
  return (
    isValid(day) &&
    day.getUTCFullYear() === Number(datePart.slice(0, 4)) &&
    day.getUTCMonth() + 1 === Number(datePart.slice(5, 7)) &&
    day.getUTCDate() === Number(datePart.slice(8, 10))
  );
}

export function formatDate(dateStr: string | undefined | null) {
  if (!dateStr) return "N/A";
  // A truthy non-string runtime value (#2190) is unparseable: never coerce it into a Date.
  if (typeof dateStr !== "string") return "unparseable timestamp";
  // Anything but a whole ISO 8601 date or date-time (work items 98 and 102) is unparseable:
  // never let the parser guess a date from loose text or from text after a date.
  if (!ISO_TIMESTAMP.test(dateStr)) return "unparseable timestamp";
  // A non-empty but unparseable timestamp yields an Invalid Date; date-fns's
  // format()/formatDistanceToNow() throw RangeError on one. Guard with isValid so
  // a bad value reads as unverified/unparseable, never crashes the render.
  const d = new Date(dateStr);
  if (!isValid(d)) return "unparseable timestamp";
  // A day that does not exist in its month (work item 106) is unparseable: never date it from the next month.
  if (!namesRealDay(dateStr)) return "unparseable timestamp";
  return format(d, "MMM d, yyyy HH:mm:ss");
}

export function formatTimeAgo(dateStr: string | undefined | null) {
  if (!dateStr) return "N/A";
  // A truthy non-string runtime value (#2190) is unparseable: never coerce it into a Date.
  if (typeof dateStr !== "string") return "unparseable timestamp";
  // Anything but a whole ISO 8601 date or date-time (work items 98 and 102) is unparseable:
  // never let the parser guess a date from loose text or from text after a date.
  if (!ISO_TIMESTAMP.test(dateStr)) return "unparseable timestamp";
  const d = new Date(dateStr);
  if (!isValid(d)) return "unparseable timestamp";
  // A day that does not exist in its month (work item 106) is unparseable: never date it from the next month.
  if (!namesRealDay(dateStr)) return "unparseable timestamp";
  return formatDistanceToNow(d, { addSuffix: true }).replace("in less than a minute", "just now");
}

// How old a /v1 record is, or its time when no age would be true. The demo core runs on a
// clock that stands still, so it stamps every record with the moment its tenant was made, and
// "6 months ago" stood under a decision of this second. While the tenant's moment has not
// been read, the age is not known either.
export function formatRecordAge(at: string | undefined | null, tenantCreatedAt: string | undefined) {
  return tenantCreatedAt === undefined || at === tenantCreatedAt ? formatDate(at) : formatTimeAgo(at);
}

// A count from the API (such as an integration's signalsIngested24h) can arrive missing, null or
// not a number at all; calling .toLocaleString() on it directly crashed the page into the error
// boundary (#351). Only a finite number renders; anything else reads as "-", the placeholder the
// dashboard already uses for an absent figure. A real zero still renders as "0".
export function formatCount(n: unknown): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "-";
  return n.toLocaleString();
}

export function formatLatency(ms: unknown): string {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return "-";
  return `${Math.round(ms)}ms`;
}
