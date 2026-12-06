import test from "node:test";
import assert from "node:assert/strict";
import { format, formatDistanceToNow } from "date-fns";
import { formatDate, formatTimeAgo } from "./format.ts";

// #2190: a truthy non-string runtime value is unparseable, never coerced into a date or a throw.
const malformed = JSON.parse('{"valueOf":null,"toString":null}');
const bad: unknown[] = [malformed, 1, true, ["2026-01-01"], { at: "2026-01-01" }];

// Work item 98: loose text is not an ISO 8601 timestamp, so it must never be rendered as a date.
const loose = ["7", "allow 1", "decision 3"];
// A valid ISO timestamp must render exactly as it did before the ISO-prefix guard was added.
const iso = "2026-01-02T03:04:05Z";
const priorRendering = {
  formatDate: () => format(new Date(iso), "MMM d, yyyy HH:mm:ss"),
  formatTimeAgo: () => formatDistanceToNow(new Date(iso), { addSuffix: true }),
};

// Work item 102: only a whole ISO 8601 date or date-time may be dated. The parser also reads text after a
// valid date, so a date followed by anything else could be dated from a day the string never named.
const strayText = ["2026-12-04junk", "2026-12-04 march", "2026-12-04 10:00", "2026-12-04T10:00:00Z junk"];
// A whole ISO date or date-time must render exactly as it did before the whole-string guard was added.
const wholeIso = ["2026-01-02T03:04:05Z", "2026-01-02T03:04:05.123Z", "2026-01-02T03:04:05+05:30", "2026-01-02"];
const priorRenderingOf = {
  formatDate: (v: string) => format(new Date(v), "MMM d, yyyy HH:mm:ss"),
  formatTimeAgo: (v: string) => formatDistanceToNow(new Date(v), { addSuffix: true }),
};

for (const [name, fn] of [["formatDate", formatDate], ["formatTimeAgo", formatTimeAgo]] as const) {
  test(`${name}: a truthy non-string value is an unparseable timestamp`, () => {
    for (const v of bad) assert.equal(fn(v as string), "unparseable timestamp", JSON.stringify(v));
  });

  test(`${name}: missing, invalid and valid strings keep their existing behaviour`, () => {
    for (const v of [undefined, null, "", 0, false]) assert.equal(fn(v as string), "N/A");
    assert.equal(fn("not a date"), "unparseable timestamp");
    const out = fn("2026-01-02T03:04:05Z");
    assert.notEqual(out, "unparseable timestamp");
    assert.notEqual(out, "N/A");
  });

  test(`${name}: a loose non-ISO string is an unparseable timestamp, never a guessed date`, () => {
    for (const v of loose) assert.equal(fn(v), "unparseable timestamp", v);
    assert.equal(fn(iso), priorRendering[name]());
  });

  test(`${name}: a date followed by stray text is unparseable; a whole ISO date or date-time still renders`, () => {
    for (const v of strayText) assert.equal(fn(v), "unparseable timestamp", v);
    for (const v of wholeIso) assert.equal(fn(v), priorRenderingOf[name](v), v);
  });
}

// Work item 106: the parser can roll a day that does not exist in its month into the next month, so "2026-02-31"
// was dated 3 March, a day the string never named. Such a date is unparseable in both helpers, with or without a
// time. A real day, including a leap day, still renders exactly as before. "2028-02-29T23:30:00-05:00" is 1 March
// in UTC, yet it names a real day, so the check compares the written date part, never the parsed instant.
const nonexistentDays = ["2026-02-31", "2026-02-30T10:00:00Z", "2026-04-31", "2026-02-29", "2026-06-31T23:59:59+05:30"];
const realDays = ["2028-02-29", "2026-12-04", "2026-04-30T10:00:00Z", "2028-02-29T23:30:00-05:00"];

test("formatDate and formatTimeAgo: a calendar day that does not exist is unparseable; a real day still renders", () => {
  assert.equal(formatDate("2026-02-31"), "unparseable timestamp");
  assert.equal(formatDate("2026-02-30T10:00:00Z"), "unparseable timestamp");
  assert.equal(formatTimeAgo("2026-04-31"), "unparseable timestamp");
  assert.notEqual(formatDate("2028-02-29"), "unparseable timestamp");
  assert.notEqual(formatDate("2026-12-04"), "unparseable timestamp");
  for (const v of nonexistentDays) {
    assert.equal(formatDate(v), "unparseable timestamp", v);
    assert.equal(formatTimeAgo(v), "unparseable timestamp", v);
  }
  for (const v of realDays) {
    assert.equal(formatDate(v), priorRenderingOf.formatDate(v), v);
    assert.equal(formatTimeAgo(v), priorRenderingOf.formatTimeAgo(v), v);
  }
});
