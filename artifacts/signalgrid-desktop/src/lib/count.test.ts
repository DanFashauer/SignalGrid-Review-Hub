// cd artifacts/signalgrid-desktop && node --test src/lib/count.test.ts
// Node strips the module's type annotations itself; the explicit ".ts" specifier
// below is what lets it resolve the module without the bundler.
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatCount } from "./count.ts";

// U+2013 EN DASH: the glyph the desktop already renders for absent values
// ("– TOTAL", "– CONNECTED", the latency cell).
const ABSENT = "–";

test("the absent-value dash is U+2013 EN DASH, not a hyphen-minus or an em dash", () => {
  // Pinned by numeric code point, not a pasted glyph, so the dash cannot drift in
  // this file and count.ts at once. Pinning ABSENT also pins the tests below.
  const EN_DASH = String.fromCodePoint(0x2013);
  assert.equal(formatCount(undefined), EN_DASH);
  assert.equal(ABSENT, EN_DASH);
});

test("a missing, null or non-finite count renders the absent-value dash instead of throwing", () => {
  for (const value of [undefined, null, NaN, Infinity, -Infinity]) {
    assert.equal(formatCount(value), ABSENT, `formatCount(${String(value)})`);
  }
});

test("a numeric-looking string is not a count and is not coerced into one", () => {
  assert.equal(formatCount("12"), ABSENT);
});

test("a finite count is formatted with toLocaleString, zero included", () => {
  assert.equal(formatCount(0), (0).toLocaleString());
  assert.equal(formatCount(1234), (1234).toLocaleString());
});
