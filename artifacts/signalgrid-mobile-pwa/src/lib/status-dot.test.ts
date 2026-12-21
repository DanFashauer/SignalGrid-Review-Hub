import assert from "node:assert/strict";
import { test } from "node:test";
import { statusDot } from "./status-dot.ts";

test("preserves the colour and pulse for every listed status", () => {
  const cases = [
    ["connected", "bg-green-400", false],
    ["nominal", "bg-green-400", false],
    ["degraded", "bg-amber-400", true],
    ["anomalous", "bg-amber-400", true],
    ["critical", "bg-red-400", true],
    ["disconnected", "bg-red-400", true],
    ["not-configured", "bg-zinc-500", false],
    ["unknown", "bg-zinc-500", false],
  ] as const;

  for (const [status, color, pulse] of cases) {
    assert.deepEqual(statusDot(status), { color, pulse }, status);
  }
});

test("fails closed to the neutral colour for unrecognised and inherited keys", () => {
  for (const status of ["unexpected", "", "Connected", "constructor", "toString", "__proto__"]) {
    assert.deepEqual(statusDot(status), { color: "bg-zinc-500", pulse: false }, status);
  }
});
