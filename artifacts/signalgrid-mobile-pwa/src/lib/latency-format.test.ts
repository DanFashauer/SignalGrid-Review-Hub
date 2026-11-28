import test from "node:test";
import assert from "node:assert/strict";
import { formatLatency } from "./format.ts";

// A duration below zero is not a measurement. Clock skew between the device and
// the decision API can mint one, and "-3ms" on a phone reads as a real (and
// impossible) latency. Below zero renders the same dash as an absent value.
const ABSENT = "–";

test("every finite value below zero renders as absent", () => {
  for (const ms of [-1, -3, -0.4, -0.5, -0.6, -1e-9, -Number.MIN_VALUE, -1234.56, -Number.MAX_VALUE]) {
    assert.equal(formatLatency(ms), ABSENT, `formatLatency(${ms})`);
  }
});

test("zero and negative zero are a measured 0ms", () => {
  assert.equal(formatLatency(0), "0ms");
  assert.equal(formatLatency(-0), "0ms");
});

test("finite non-negative values keep their rounding", () => {
  assert.equal(formatLatency(0.4), "0ms");
  assert.equal(formatLatency(12), "12ms");
  assert.equal(formatLatency(12.5), "13ms");
  assert.equal(formatLatency(999.49), "999ms");
});

test("absent, NaN and infinite values stay absent", () => {
  for (const ms of [undefined, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(formatLatency(ms), ABSENT, `formatLatency(${ms})`);
  }
});

import { formatNumber } from "./format.ts";

// formatNumber chose "k" before rounding, so 999950..999999 rendered "1000.0k"
// although the millions unit can say 1.0M. Once the one-decimal thousands
// figure rounds to 1000.0, the millions representation is used instead.
test("formatNumber promotes a thousands figure that rounds to 1000.0 to millions", () => {
  assert.equal(formatNumber(999949), "999.9k");
  assert.equal(formatNumber(999950), "1.0M");
  assert.equal(formatNumber(999999), "1.0M");
  assert.equal(formatNumber(1000000), "1.0M");
});

test("formatNumber keeps thousands, millions and small counts as before", () => {
  assert.equal(formatNumber(0), "0");
  assert.equal(formatNumber(999), "999");
  assert.equal(formatNumber(1000), "1.0k");
  assert.equal(formatNumber(1500000), "1.5M");
});

test("formatNumber renders absent, NaN and infinite values as the dash", () => {
  for (const n of [undefined, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(formatNumber(n), ABSENT, `formatNumber(${n})`);
  }
});

test("formatNumber leaves negative values unchanged", () => {
  assert.equal(formatNumber(-5), "-5");
  assert.equal(formatNumber(-1500), "-1500");
  assert.equal(formatNumber(-999999), "-999999");
});
