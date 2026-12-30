// cd artifacts/signalgrid-desktop && node --test src/lib/latency.test.ts
// Node strips the module's type annotations itself; the explicit ".ts" specifier
// below is what lets it resolve the module without the bundler.
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatLatency, formatLatencyMs } from "./latency.ts";

// U+2013 EN DASH, pinned by code point so the dash cannot drift here and in
// latency.ts at once.
const ABSENT = String.fromCodePoint(0x2013);

test("a finite latency renders as its rounded whole-millisecond figure", () => {
  assert.equal(formatLatency(42), "42");
  assert.equal(formatLatency(12.4), "12");
  assert.equal(formatLatency(12.5), "13");
  assert.equal(formatLatency(1234.6), "1235");
});

test("zero is a measured latency, not an absent one", () => {
  assert.equal(formatLatency(0), "0");
});

test("a missing, null or non-finite latency renders the absent-value dash", () => {
  for (const value of [undefined, null, NaN, Infinity, -Infinity]) {
    assert.equal(formatLatency(value), ABSENT, `formatLatency(${String(value)})`);
  }
});

test("a numeric-looking string is not a latency and is not coerced into one", () => {
  assert.equal(formatLatency("12"), ABSENT);
  assert.equal(formatLatency(""), ABSENT);
});

test("with its unit, a finite latency is the rounded figure and ms, and an absent one is the dash alone", () => {
  assert.equal(formatLatencyMs(41.6), "42ms");
  assert.equal(formatLatencyMs(0), "0ms");
  for (const value of [undefined, null, NaN, Infinity, "12"]) {
    assert.equal(formatLatencyMs(value), ABSENT, `formatLatencyMs(${String(value)})`);
  }
});

// The shell rounded `metrics.avgLatencyMs` itself, so a metrics response without
// the figure showed "NaNms". Read as source text because the component needs the
// bundler and the DOM; this pins the call sites, and the tests above pin what
// formatLatencyMs renders.
test("the desktop shell renders every avgLatencyMs through formatLatencyMs", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../components/DesktopLayout.tsx", import.meta.url), "utf8");
  const reads = [...source.matchAll(/\bavgLatencyMs\b/g)].length;
  const formatted = [...source.matchAll(/\bformatLatencyMs\(metrics\??\.avgLatencyMs\)(?!\}?\s*ms\b)/g)].length;
  assert.notEqual(reads, 0, "the shell no longer reads avgLatencyMs, so this test checks nothing");
  assert.equal(formatted, reads, "an avgLatencyMs is rendered without formatLatencyMs, or with a second ms");
  assert.match(source, /import\s*\{[^}]*\bformatLatencyMs\b[^}]*\}\s*from\s*["']@\/lib\/latency["']/);
});
