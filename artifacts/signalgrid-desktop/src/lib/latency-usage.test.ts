// cd artifacts/signalgrid-desktop && node --test src/lib/latency-usage.test.ts
//
// formatLatency returns a bare number or the dash, so a caller that adds its own
// "ms" shows a missing latency as "–ms". formatLatencyMs carries the unit. This
// file fails when a .tsx file gains a latency with its own "ms", and when a
// recorded number is higher than what the scan finds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { formatLatencyMs } from "./latency.ts";

const DASH = String.fromCodePoint(0x2013);

test("a measured latency carries its unit, and a missing one is the dash alone", () => {
  assert.equal(formatLatencyMs(0), "0ms");
  assert.equal(formatLatencyMs(41.6), "42ms");
  for (const value of [undefined, null, NaN, Infinity, "12"]) {
    assert.equal(formatLatencyMs(value), DASH, `formatLatencyMs(${String(value)})`);
  }
});

// Latencies that still add their own "ms", per file under src/. Every other file
// has none. When you convert one, lower its number; never raise one.
const UNCONVERTED: Record<string, number> = {
  "components/DesktopLayout.tsx": 2,
  "pages/Dashboard.tsx": 3,
  "pages/Decisions.tsx": 1,
  "pages/Handoff.tsx": 1,
  "pages/Integrations.tsx": 2,
};

test("no .tsx file adds its own ms to a latency beyond the recorded ones", () => {
  const src = new URL("../", import.meta.url);
  const found: Record<string, number> = {};
  const files = readdirSync(src, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".tsx"));
  assert.notEqual(files.length, 0, "the scan found no .tsx files, so it checked nothing");
  for (const file of files) {
    const text = readFileSync(new URL(file, src), "utf8");
    const count = [...text.matchAll(/latencyMs\s*\)?\s*\}\s*ms\b/gi)].length;
    if (count > 0) found[file] = count;
  }
  assert.deepEqual(found, UNCONVERTED, "use formatLatencyMs from lib/latency.ts, and lower the number of a file you converted");
});
