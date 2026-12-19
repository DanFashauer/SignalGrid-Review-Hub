import test from "node:test";
import assert from "node:assert/strict";
import { formatRate, formatTimeAgo } from "./format.ts";

test("valid endpoints and interior fractions keep their formatting", () => {
  assert.equal(formatRate(0), "0.0%");
  assert.equal(formatRate(0.5), "50.0%");
  assert.equal(formatRate(1), "100.0%");
});

test("finite fractions outside 0..1 are unavailable, not clamped", () => {
  for (const bad of [-0.1, -1, 1.1, 2, -Number.MIN_VALUE, 1.0000001]) {
    assert.equal(formatRate(bad), "–", String(bad));
  }
});

test("missing and nonfinite values stay unavailable", () => {
  for (const v of [undefined, NaN, Infinity, -Infinity]) {
    assert.equal(formatRate(v), "–", String(v));
  }
});

test("non-string timestamps are unknown, never dated", () => {
  for (const bad of [1, true, ["2026-01-01"]] as unknown[]) {
    assert.equal(formatTimeAgo(bad as string), "unknown", JSON.stringify(bad));
  }
  for (const v of [undefined, "", "not a date"]) {
    assert.equal(formatTimeAgo(v), "unknown", JSON.stringify(v));
  }
});

test("loose non-ISO strings are unknown, never dated", () => {
  // The date parser accepts loose text that never held a time. Only a whole
  // ISO 8601 date or date-time is dated.
  for (const bad of ["7", "allow 1", "decision 3", "2026", "12/04/2026"]) {
    assert.equal(formatTimeAgo(bad), "unknown", JSON.stringify(bad));
  }
  // A valid ISO timestamp keeps its age.
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  assert.equal(formatTimeAgo(hourAgo), "1 hour ago");
});

test("a date followed by trailing text is unknown, never dated", () => {
  // A YYYY-MM-DD prefix is not a timestamp. Text after it reached the loose
  // parser: "junk" read as June and "march" as March, so the age shown
  // belonged to a day the string never named.
  for (const bad of [
    "2026-12-04junk",
    "2026-12-04 march",
    "2026-12-04 10:00",
    "2026-12-04Z",
    "2026-12-04T10:00:00Z junk",
  ]) {
    assert.equal(formatTimeAgo(bad), "unknown", JSON.stringify(bad));
  }
  // Whole ISO 8601 dates and date-times keep their age: toISOString() output,
  // the same instant without fraction or seconds, and with numeric offsets.
  const hourAgoMs = Date.now() - 60 * 60 * 1000;
  const iso = new Date(hourAgoMs).toISOString();
  const east = new Date(hourAgoMs + 330 * 60 * 1000).toISOString().slice(0, 23);
  const west = new Date(hourAgoMs - 8 * 60 * 60 * 1000).toISOString().slice(0, 19);
  for (const good of [
    iso,
    `${iso.slice(0, 19)}Z`,
    `${iso.slice(0, 16)}Z`,
    `${east}+05:30`,
    `${east}+0530`,
    `${west}-08:00`,
  ]) {
    assert.equal(formatTimeAgo(good), "1 hour ago", good);
  }
  // A bare YYYY-MM-DD date is dated too.
  assert.match(formatTimeAgo("2020-01-01"), / ago$/);
});

test("a calendar date that does not exist is unknown, never dated", () => {
  // The parser rolls a day that does not exist into the next month:
  // "2026-02-31" was dated from 3 March, a day the string never named. Month
  // 13 and hour 25 name no date or time at all. A date-time whose date part
  // does not exist is not dated either.
  for (const bad of [
    "2026-02-31",
    "2026-04-31",
    "2026-13-01",
    "2026-02-29",
    "1900-02-29",
    "2026-00-10",
    "2026-12-00",
    "2026-02-31T10:00:00Z",
    "2026-12-04T25:00:00Z",
  ]) {
    assert.equal(formatTimeAgo(bad), "unknown", JSON.stringify(bad));
  }
  // Real leap days are dated, and a valid date-time an hour old keeps its age.
  assert.match(formatTimeAgo("2024-02-29"), / ago$/);
  assert.match(formatTimeAgo("2000-02-29"), / ago$/);
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  assert.equal(formatTimeAgo(hourAgo), "1 hour ago");
});

test("an event that has just happened reads just now on either side of the device clock", () => {
  // A server timestamp a few seconds ahead of the device clock is ordinary
  // clock skew, not a future event. It read "in less than a minute"; it reads
  // "just now", the same as a timestamp a few seconds behind the clock.
  const now = Date.now();
  for (const offsetMs of [20 * 1000, -20 * 1000]) {
    const stamp = new Date(now + offsetMs).toISOString();
    assert.equal(formatTimeAgo(stamp), "just now", stamp);
  }
  // Every other result keeps its wording: an hour ago is still "1 hour ago",
  // and times further in the future keep their "in ..." wording.
  const hourAgo = new Date(now - 60 * 60 * 1000).toISOString();
  assert.equal(formatTimeAgo(hourAgo), "1 hour ago");
  const fiveMinutesAhead = new Date(now + 5 * 60 * 1000).toISOString();
  assert.equal(formatTimeAgo(fiveMinutesAhead), "in 5 minutes");
  const twoHoursAhead = new Date(now + 2 * 60 * 60 * 1000).toISOString();
  assert.match(formatTimeAgo(twoHoursAhead), /^in /);
});
