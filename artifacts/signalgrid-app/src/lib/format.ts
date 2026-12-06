import { format, formatDistanceToNow, isValid } from "date-fns";

// The API sends ISO 8601 timestamps. The JavaScript date parser also accepts loose
// text such as "7", "allow 1" or "decision 3" and guesses a date for it (work item 98),
// and it keeps reading text after a valid date, so "2026-12-04junk" was dated from
// 12 June 2026 (work item 102). A string reaches the parser only when the WHOLE string
// is an ISO 8601 date or date-time: YYYY-MM-DD alone, or YYYY-MM-DD, "T", HH:mm with
// optional :ss and .fraction, then an optional "Z" or numeric offset (+HH:mm or +HHmm).
// This is a shape check only: field ranges are left to the parser and isValid below.
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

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
  return formatDistanceToNow(d, { addSuffix: true });
}
