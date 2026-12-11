import { test } from "node:test";
import assert from "node:assert/strict";
import { FRESHNESS_TONE, freshnessTone } from "./freshness.ts";

// Pins the decision page's freshness colouring, moved out of
// pages/decisions/DecisionDetail.tsx so node --test can load it: only `fresh`
// earns the allow tone, and the unrecognised values below get the deny tone.

test("FRESHNESS_TONE gives the allow tone to fresh only", () => {
  assert.deepEqual(FRESHNESS_TONE, {
    fresh: "bg-status-allow",
    missing: "bg-signal-anomalous",
    unknown: "bg-signal-anomalous",
    stale: "bg-status-deny",
    expired: "bg-status-deny",
  });
});

test("freshnessTone maps each member of the union to its tone", () => {
  assert.equal(freshnessTone("fresh"), "bg-status-allow");
  assert.equal(freshnessTone("missing"), "bg-signal-anomalous");
  assert.equal(freshnessTone("unknown"), "bg-signal-anomalous");
  assert.equal(freshnessTone("stale"), "bg-status-deny");
  assert.equal(freshnessTone("expired"), "bg-status-deny");
});

test("freshnessTone fails closed: an unrecognised value gets the deny tone", () => {
  for (const value of ["weird", "", "Fresh", " fresh"]) {
    assert.equal(freshnessTone(value), "bg-status-deny", `freshnessTone(${JSON.stringify(value)})`);
  }
});

test("freshnessTone fails closed on inherited Object keys (#193)", () => {
  for (const value of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    assert.equal(freshnessTone(value), "bg-status-deny", `freshnessTone(${JSON.stringify(value)})`);
  }
});
