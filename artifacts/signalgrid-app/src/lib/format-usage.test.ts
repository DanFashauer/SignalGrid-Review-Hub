// cd artifacts/signalgrid-app && node --test src/lib/format-usage.test.ts
//
// A page that rounds a latency itself shows "NaNms" when the API leaves the
// figure out, and "0ms" when it is null. formatLatency in ./format.ts shows "-".
// This file fails when a page passes a latency field straight to Math.round. It
// does not look at other figures, or at a latency with a fallback (`?? 0`).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

// The argument may hold one level of calls, as in `Math.round(rows.at(0)?.latencyMs)`.
const ROUNDED_LATENCY = /\bMath\.round\((?:[^()]|\([^()]*\))*[lL]atencyMs!?\s*,?\s*\)/g;

function roundedLatencyLines(text: string): number[] {
  return [...text.matchAll(ROUNDED_LATENCY)].map((match) => text.slice(0, match.index).split("\n").length);
}

test("the scan finds a rounded latency and leaves other rounding alone", () => {
  for (const text of [
    "Math.round(d.latencyMs)",
    "Math.round(metrics.data?.p95LatencyMs)",
    "Math.round(i.latencyMs!)",
    "Math.round(rows.at(0)?.latencyMs)",
    "Math.round(\n  metrics.avgLatencyMs,\n)",
  ]) {
    assert.deepEqual(roundedLatencyLines(`\n${text}`), [2], text);
  }
  for (const text of ["formatLatency(d.latencyMs)", "Math.round(r.confidence * 100)", "Math.round(a) + d.latencyMs"]) {
    assert.deepEqual(roundedLatencyLines(text), [], text);
  }
});

test("no page rounds a latency without formatLatency", () => {
  const pages = new URL("../pages/", import.meta.url);
  const files = readdirSync(pages, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".tsx"));
  assert.notEqual(files.length, 0, "the scan found no pages, so it checked nothing");

  const found = files.flatMap((file) =>
    roundedLatencyLines(readFileSync(new URL(file, pages), "utf8")).map((line) => `${file}:${line}`),
  );
  assert.deepEqual(found, [], `use formatLatency from @/lib/format instead of Math.round:\n${found.join("\n")}`);
});
