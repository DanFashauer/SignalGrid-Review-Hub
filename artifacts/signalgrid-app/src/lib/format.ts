import { format, formatDistanceToNow, isValid } from "date-fns";

// The API sends ISO 8601 timestamps. The JavaScript date parser also accepts loose
// text such as "7", "allow 1" or "decision 3" and guesses a date for it (work item 98),
// so a string must begin with a YYYY-MM-DD date before it reaches the parser.
const ISO_DATE_PREFIX = /^\d{4}-\d{2}-\d{2}/;

export function formatDate(dateStr: string | undefined | null) {
  if (!dateStr) return "N/A";
  // A truthy non-string runtime value (#2190) is unparseable: never coerce it into a Date.
  if (typeof dateStr !== "string") return "unparseable timestamp";
  // Loose non-ISO text (work item 98) is unparseable: never let the parser guess a date.
  if (!ISO_DATE_PREFIX.test(dateStr)) return "unparseable timestamp";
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
  // Loose non-ISO text (work item 98) is unparseable: never let the parser guess a date.
  if (!ISO_DATE_PREFIX.test(dateStr)) return "unparseable timestamp";
  const d = new Date(dateStr);
  if (!isValid(d)) return "unparseable timestamp";
  return formatDistanceToNow(d, { addSuffix: true });
}
