import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { formatCount, formatDate, formatLatency, formatTimeAgo } from "./format.ts";

// Pins the current behaviour of formatDate and formatTimeAgo (work items 98, 102, 106 and #2190).
// The expected formatDate strings are UTC wall-clock renderings, and format.ts renders in the
// process's local time zone. The suite sets TZ=UTC itself before any test runs and restores the
// previous value afterwards, so the result does not depend on how the runner was started.

const FORMATTERS = { formatDate, formatTimeAgo };

const EMPTY_INPUTS = [undefined, null, ""];

// The number 7 is a truthy non-string runtime value (#2190). "7" and "allow 1" are loose text
// (work item 98). "2026-12-04junk" has text after a date (work item 102). "2026-02-31",
// "2026-13-01" and "2027-02-29" have the ISO 8601 shape but name no real date (work item 106
// for the days that would roll into the next month).
const UNPARSEABLE_INPUTS = [
  7 as any,
  "7",
  "allow 1",
  "2026-12-04junk",
  "2026-02-31",
  "2026-13-01",
  "2027-02-29",
];

// formatDate renders "MMM d, yyyy HH:mm:ss" in local time, which is UTC inside this suite.
const RENDERED_IN_UTC = [
  ["2026-02-28", "Feb 28, 2026 00:00:00"],
  ["2026-12-04T10:20:30Z", "Dec 4, 2026 10:20:30"],
  ["2026-12-04T10:20:30.5+0100", "Dec 4, 2026 09:20:30"],
  // A real day whose offset crosses midnight UTC still renders.
  ["2028-02-29T23:30:00-05:00", "Mar 1, 2028 04:30:00"],
];

function label(input: unknown): string {
  return typeof input === "string" ? JSON.stringify(input) : String(input);
}

describe("format.ts timestamp guards (TZ=UTC)", () => {
  let previousTZ: string | undefined;

  before(() => {
    previousTZ = process.env.TZ;
    process.env.TZ = "UTC";
  });

  after(() => {
    if (previousTZ === undefined) delete process.env.TZ;
    else process.env.TZ = previousTZ;
  });

  for (const [name, fn] of Object.entries(FORMATTERS)) {
    describe(name, () => {
      for (const input of EMPTY_INPUTS) {
        test(`returns "N/A" for ${label(input)}`, () => {
          assert.equal(fn(input), "N/A");
        });
      }

      for (const input of UNPARSEABLE_INPUTS) {
        test(`returns "unparseable timestamp" for ${label(input)}`, () => {
          assert.equal(fn(input), "unparseable timestamp");
        });
      }
    });
  }

  describe("formatDate renders a whole ISO 8601 date or date-time that names a real day", () => {
    for (const [input, expected] of RENDERED_IN_UTC) {
      test(`${label(input)} renders as ${label(expected)}`, () => {
        assert.equal(formatDate(input), expected);
      });
    }
  });

  describe("formatTimeAgo renders a real past timestamp", () => {
    test('ends with " ago"', () => {
      // Only the suffix is pinned: the rest of the text depends on the clock.
      const result = formatTimeAgo("2020-01-01T00:00:00Z");
      assert.ok(result.endsWith(" ago"), `expected a " ago" suffix, got ${label(result)}`);
    });
  });
});

// formatCount (#351): a missing, null or non-numeric count renders "-" instead of crashing the page.
describe("formatCount", () => {
  for (const input of [undefined, null, NaN, Infinity, -Infinity, "12"]) {
    test(`returns "-" for ${label(input)}`, () => {
      assert.equal(formatCount(input), "-");
    });
  }

  test("a real zero renders using the current locale", () => {
    assert.equal(formatCount(0), (0).toLocaleString());
  });

  test("a finite number renders as its toLocaleString()", () => {
    assert.equal(formatCount(1234), (1234).toLocaleString());
  });
});

describe("formatLatency", () => {
  for (const input of [undefined, null, NaN, Infinity, "12"]) {
    test(`returns "-" for ${label(input)}`, () => {
      assert.equal(formatLatency(input), "-");
    });
  }

  test("a real zero renders as 0ms", () => {
    assert.equal(formatLatency(0), "0ms");
  });

  test("a finite latency rounds to the nearest millisecond", () => {
    assert.equal(formatLatency(41.6), "42ms");
  });
});
