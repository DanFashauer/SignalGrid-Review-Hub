import assert from "node:assert/strict";
import { test } from "node:test";
import { integrationStatus } from "./integration-status.ts";

test("preserves the label and tone for every supported integration status", () => {
  const cases = [
    ["connected", "Connected", "bg-signal-nominal"],
    ["degraded", "Degraded", "bg-signal-anomalous"],
    ["disconnected", "Disconnected", "bg-signal-critical"],
    ["not-configured", "Not Configured", "bg-signal-unknown"],
  ] as const;

  for (const [status, label, tone] of cases) {
    assert.deepEqual(integrationStatus(status), { label, tone }, status);
  }
});

test("distinguishes a disconnected integration from one that is not configured", () => {
  const disconnected = integrationStatus("disconnected");
  const notConfigured = integrationStatus("not-configured");

  assert.notEqual(disconnected.label, notConfigured.label);
  assert.notEqual(disconnected.tone, notConfigured.tone);
});

test("preserves unrecognised statuses verbatim with no tone", () => {
  for (const status of [
    "unexpected-status",
    "",
    "Connected",
    "constructor",
    "toString",
    "__proto__",
    "hasOwnProperty",
  ]) {
    assert.deepEqual(integrationStatus(status), { label: status, tone: null }, status);
  }
});
