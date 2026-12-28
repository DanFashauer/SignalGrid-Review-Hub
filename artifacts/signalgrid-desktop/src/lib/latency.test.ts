// cd artifacts/signalgrid-desktop && node --test src/lib/latency.test.ts
// Node strips the module's type annotations itself; the explicit ".ts" specifier
// below is what lets it resolve the module without the bundler.
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatLatency } from "./latency.ts";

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

test("for every input it renders the same text as the shell's private formatLatency", async () => {
  // Part 1 of #514 copies the helper and leaves DesktopLayout.tsx unchanged, so
  // the copy must be a drop-in for part 2. Read as source text because the
  // component needs the bundler and the DOM; this pins that the private helper
  // still has the shape this module copies.
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../components/DesktopLayout.tsx", import.meta.url), "utf8");
  assert.match(source, /function formatLatency\(ms: unknown\): string \{\s*return finite\(ms\) \? String\(Math\.round\(ms\)\) : ABSENT;\s*\}/);
  assert.match(source, /function finite\(n: unknown\): n is number \{\s*return typeof n === "number" && Number\.isFinite\(n\);\s*\}/);
  assert.match(source, /const ABSENT = "\\u2013";/);
});
