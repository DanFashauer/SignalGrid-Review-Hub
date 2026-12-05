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
  // The date parser accepts loose text that never held a time. Only a string
  // that begins with YYYY-MM-DD is dated.
  for (const bad of ["7", "allow 1", "decision 3", "2026", "12/04/2026"]) {
    assert.equal(formatTimeAgo(bad), "unknown", JSON.stringify(bad));
  }
  // A valid ISO timestamp keeps its age.
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  assert.equal(formatTimeAgo(hourAgo), "1 hour ago");
});
