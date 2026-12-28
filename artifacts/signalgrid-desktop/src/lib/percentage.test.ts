// cd artifacts/signalgrid-desktop && node --test src/lib/percentage.test.ts
// Node strips the module's type annotations itself; the explicit ".ts" specifier
// below is what lets it resolve the module without the bundler.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { formatPercentage } from "./percentage.ts";

// U+2013 EN DASH, pinned by code point so the glyph cannot drift here and in
// percentage.ts at once.
const DASH = String.fromCodePoint(0x2013);

test("a finite rate is a percentage with one decimal and its sign, zero included", () => {
  assert.equal(formatPercentage(0), "0.0%");
  assert.equal(formatPercentage(0.1234), "12.3%");
  assert.equal(formatPercentage(1), "100.0%");
});

test("a missing or non-finite rate is the dash alone: no sign, no NaN, no made-up zero", () => {
  for (const value of [undefined, null, NaN, Infinity, -Infinity]) {
    assert.equal(formatPercentage(value), DASH, `formatPercentage(${String(value)})`);
  }
});

test("a rate that arrives as a string is not coerced into a measured one", () => {
  assert.equal(formatPercentage("0.5" as unknown as number), DASH);
});

// Read as source text because the components need the bundler and the DOM. This
// pins the call sites; the tests above pin what they render.
for (const [file, uses] of [["pages/Dashboard.tsx", 4], ["components/DesktopLayout.tsx", 2]] as const) {
  test(`${file} renders every rate through formatPercentage`, () => {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    const reads = source.match(/\.(?:allowRate|restrictDenyRate)\b/g) ?? [];
    const formatted = source.match(/formatPercentage\(metrics\??\.(?:allowRate|restrictDenyRate)\)(?!\}%)/g) ?? [];
    assert.equal(formatted.length, uses, "a rate display was added or removed: update the number");
    assert.equal(reads.length, formatted.length, "a rate is read without formatPercentage, or adds its own percent sign");
  });
}
