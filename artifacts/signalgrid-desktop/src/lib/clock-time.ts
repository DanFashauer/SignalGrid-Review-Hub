// formatClockTime: a row timestamp as a clock time, or the absent-value dash.
//
// The Decisions and Signals rows formatted their timestamp inline with
// `new Date(value).toLocaleTimeString()`. When a row arrives with that field
// missing, null or not a date, the Date is invalid and the cell printed the
// literal text "Invalid Date". This returns the dash the desktop already uses
// for an absent value instead.
//
// Only a non-empty string is formatted. Any other value is treated as
// malformed, even one `new Date()` would accept, such as an epoch number or an
// object whose toString() returns a date.
//
// No I/O and no read of the current time. For a valid string the result still
// follows the machine's locale and time zone, as the inline call it replaces did.

/** EN DASH, U+2013: the desktop's placeholder for an absent value. */
const ABSENT = "–";

export function formatClockTime(value: unknown): string {
  if (typeof value !== "string" || value === "") return ABSENT;
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) return ABSENT;
  return instant.toLocaleTimeString();
}
