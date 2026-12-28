// cd artifacts/signalgrid-desktop && node --test src/lib/empty-list.test.ts
//
// A page that maps API rows straight into the view draws nothing when the list
// is empty, so an empty result looks like a page that failed to draw. This file
// fails when a page gains such a list. It checks that the same list is tested
// with `.length === 0`, not what the page then says; that still needs review.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

// Lists with no empty case today, per file under src/pages. Every other file
// has none. When you fix one, lower its number; never raise one.
const SILENT: Record<string, number> = {
  "Dashboard.tsx": 2,
  "Decisions.tsx": 1,
  "Handoff.tsx": 1,
  "Policies.tsx": 1,
};

// `x?.rows.map(`, with an optional `.slice(...)`, and the page's own `filtered.map(`.
function silentLists(text: string): number[] {
  const maps = text.matchAll(/(\w+\?\.\w+|\bfiltered)(?:\.slice\([^()]*\))?\.map\(/g);
  return [...maps]
    .filter((match) => !text.includes(`${match[1]}.length === 0`))
    .map((match) => text.slice(0, match.index).split("\n").length);
}

test("a list is silent only when nothing tests it for being empty", () => {
  assert.deepEqual(silentLists("{data?.rows.map(r => r.id)}"), [1]);
  assert.deepEqual(silentLists("\n{data?.rows.slice(0, 4).map(r => r.id)}"), [2]);
  assert.deepEqual(silentLists("{filtered.map(r => r.id)}"), [1]);
  assert.deepEqual(silentLists("{data?.rows.length === 0 ? none : data?.rows.map(r => r.id)}"), []);
  assert.deepEqual(silentLists("{data?.other.length === 0 ? none : data?.rows.map(r => r.id)}"), [1]);
  assert.deepEqual(silentLists("{TYPES.map(t => t.label)}"), []);
});

test("no page gains a list that draws nothing when it is empty", () => {
  const pages = new URL("../pages/", import.meta.url);
  const files = readdirSync(pages, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".tsx"));
  assert.notEqual(files.length, 0, "the scan found no pages, so it checked nothing");

  const over: string[] = [];
  for (const file of files) {
    const lines = silentLists(readFileSync(new URL(file, pages), "utf8"));
    const allowed = SILENT[file] ?? 0;
    if (lines.length > allowed) {
      over.push(`${lines.map((line) => `${file}:${line}`).join(", ")} (${lines.length} found, ${allowed} recorded)`);
    }
  }
  assert.deepEqual(over, [], `show a message when the list is empty:\n${over.join("\n")}`);
});
