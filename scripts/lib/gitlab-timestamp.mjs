/**
 * Strict timezone-bearing GitLab ISO 8601 timestamp predicate. Issues API uses
 * ISO 8601, including timestamps without a fraction; REST docs demonstrate a
 * numeric offset. Preserve the original string in records/revision bindings.
 * https://docs.gitlab.com/api/issues/
 * https://docs.gitlab.com/api/rest/#encoding--in-iso-8601-dates
 *
 * Supported precision is whole seconds through nanoseconds. No local-time/prose
 * parsing, calendar rollover, leap-second coercion or unknown -00:00 offset.
 * This validates syntax/calendar only, never freshness or server-clock provenance.
 */
export function isGitLabTimestamp(value) {
  if (typeof value !== "string") return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!m || m[0] !== value) return false;
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > monthDays[month - 1]
    || hour > 23 || minute > 59 || second > 59) return false;
  const zone = m[8];
  if (zone !== "Z" && (zone === "-00:00" || Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4, 6)) > 59)) return false;
  return Number.isFinite(Date.parse(value));
}

/** Preserve fractional precision when comparing authenticated GitLab dates. */
export function gitLabTimestampNs(value) {
  if (!isGitLabTimestamp(value)) return null;
  const fraction = /\.(\d+)/.exec(value)?.[1] ?? "";
  return BigInt(Date.parse(value)) * 1_000_000n + BigInt(fraction.padEnd(9, "0").slice(3));
}
