import assert from "node:assert/strict";
import { test } from "node:test";
import { formatClockTime, formatDateTime } from "./date-time.ts";

test("reads unknown for every unavailable timestamp, without throwing", () => {
  const cases: Array<[string, unknown]> = [
    ["undefined", undefined],
    ["null", null],
    ["empty string", ""],
    ["whitespace-only string", "   \t\n"],
    ["unparseable string", "not a date"],
    ["number", 1765000000000],
    ["zero", 0],
    ["empty array", []],
    ["array of an ISO string", ["2026-12-04T10:15:30Z"]],
    ["object", { evaluatedAt: "2026-12-04T10:15:30Z" }],
  ];
  for (const [name, value] of cases) {
    const text = formatDateTime(value);
    assert.equal(text, "unknown", name);
    assert.notEqual(text, "Invalid Date", name);
  }
});

test("keeps toLocaleString for a valid ISO timestamp", () => {
  const iso = "2026-12-04T10:15:30Z";
  assert.equal(formatDateTime(iso), new Date(iso).toLocaleString());
});

test("reads unknown for text the date parser would only guess at", () => {
  for (const value of ["7", "decision 3", "2026-02-31", "2026-12-04junk"]) {
    assert.equal(formatDateTime(value), "unknown", value);
  }
});

test("a clock time reads unknown for every value that names no time", () => {
  for (const value of [undefined, null, "", "  ", "not a date", 0, 1765000000000, [], "7", "2026-02-31", "2026-12-04junk"]) {
    assert.equal(formatClockTime(value), "unknown", JSON.stringify(value));
  }
  const iso = "2026-12-04T10:15:30Z";
  assert.equal(formatClockTime(iso), new Date(iso).toLocaleTimeString());
});
