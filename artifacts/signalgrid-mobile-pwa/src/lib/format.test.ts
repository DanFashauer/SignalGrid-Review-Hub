import test from "node:test";
import assert from "node:assert/strict";
import { formatRate } from "./format.ts";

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
