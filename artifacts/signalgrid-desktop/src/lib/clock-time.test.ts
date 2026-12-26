// cd artifacts/signalgrid-desktop && node --test src/lib/clock-time.test.ts
//
// The import below names `./clock-time.ts` with its extension on purpose: Node
// runs this file directly, and its module loader does not guess extensions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { formatClockTime } from "./clock-time.ts";

// The desktop's absent-value placeholder is an EN DASH, U+2013. It is spelled
// by code point here, so a hyphen or an em dash in the helper fails this file.
const DASH = String.fromCodePoint(0x2013);

// A valid instant: the good case below, and also the payload hidden inside
// values that must NOT be coerced into a clock time.
const ISO = "2026-12-04T10:15:30Z";

test("undefined and null render the dash", () => {
  assert.equal(formatClockTime(undefined), DASH);
  assert.equal(formatClockTime(null), DASH);
});

test("an empty string renders the dash", () => {
  assert.equal(formatClockTime(""), DASH);
});

test("a string that is not a date renders the dash, not the text Invalid Date", () => {
  // The defect being fixed: formatting this value directly prints the error text.
  assert.equal(new Date("not a date").toLocaleTimeString(), "Invalid Date");
  assert.equal(formatClockTime("not a date"), DASH);
});

test("a number renders the dash, although new Date() would accept it", () => {
  const epochMs = Date.UTC(2026, 11, 4, 10, 15, 30);
  assert.equal(Number.isNaN(new Date(epochMs).getTime()), false);
  assert.equal(formatClockTime(epochMs), DASH);
});

test("an object renders the dash, even one that stringifies to a valid date", () => {
  assert.equal(formatClockTime({}), DASH);
  const lookalike = { toString: () => ISO };
  assert.equal(Number.isNaN(new Date(lookalike as unknown as string).getTime()), false);
  assert.equal(formatClockTime(lookalike), DASH);
});

test("a valid ISO timestamp renders this machine's clock time for that instant", () => {
  // Compared with the platform's own formatting of the same instant, so the
  // result does not depend on the machine's time zone or locale.
  const expected = new Date(ISO).toLocaleTimeString();
  assert.equal(formatClockTime(ISO), expected);
  assert.notEqual(expected, DASH);
  assert.notEqual(expected, "Invalid Date");
});

// Inline `new Date(x).toLocaleTimeString()` calls not yet converted to
// formatClockTime, per file under src/. Every other file has none. When you
// convert a call, lower its number; never raise one.
const UNCONVERTED: Record<string, number> = {
  "pages/Dashboard.tsx": 3,
  "pages/Policies.tsx": 1,
};

test("no .tsx file gains an inline clock time that can read Invalid Date", () => {
  const src = new URL("../", import.meta.url);
  const files = readdirSync(src, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".tsx"));
  assert.notEqual(files.length, 0, "the scan found no .tsx files, so it checked nothing");

  const over: string[] = [];
  const stale = Object.keys(UNCONVERTED).filter((file) => !files.includes(file)).map((file) => `${file} (no such file)`);
  for (const file of files) {
    const text = readFileSync(new URL(file, src), "utf8");
    const lines = [...text.matchAll(/new Date\([^()]*\)\.toLocaleTimeString\(/g)].map(
      (match) => text.slice(0, match.index).split("\n").length,
    );
    const allowed = UNCONVERTED[file] ?? 0;
    if (lines.length < allowed) stale.push(`${file} (${lines.length} found, ${allowed} recorded)`);
    if (lines.length > allowed) {
      over.push(`${lines.map((line) => `${file}:${line}`).join(", ")} (${lines.length} found, ${allowed} recorded)`);
    }
  }
  assert.deepEqual(over, [], `use formatClockTime from lib/clock-time.ts instead:\n${over.join("\n")}`);
  assert.deepEqual(stale, [], `lower the recorded number in UNCONVERTED:\n${stale.join("\n")}`);
});
