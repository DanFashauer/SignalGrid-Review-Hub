// cd artifacts/signalgrid-app && node --test src/lib/empty-list.test.ts
//
// A page that maps API rows straight into the view draws nothing when the list
// is empty, so an empty result looks like a page that failed to draw. This file
// fails when a page gains such a list. It checks that the same list is tested
// with `.length === 0` or `!list.length`, not what the page then says; that still needs review.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

// Lists with no empty case today, per file under src/pages. Every other file
// has none. When you fix one, lower its number; never raise one.
const SILENT: Record<string, number> = {
  "Audit.tsx": 1,
  "Dashboard.tsx": 1,
  "Fleet.tsx": 2,
  "GridConfig.tsx": 3,
  "Intelligence.tsx": 1,
  "Provisioning.tsx": 1,
  "policies/PolicyDetail.tsx": 2,
};

// This app's form: `(x.data ?? []).map(`, with optional `.slice(...)`, `.reverse()` or
// `.sort(...)` in between. A list built another way still needs review.
function silentLists(text: string): number[] {
  const code = text.replace(/^\s*\/\/.*$/gm, "");
  const maps = code.matchAll(/\(([\w?.]+) \?\? \[\]\)(?:\s*\.(?:slice|reverse|sort)\((?:[^()]|\([^()]*\))*\))*\s*\.map\(/g);
  return [...maps]
    .filter((match) => {
      const list = match[1].replaceAll("?", "");
      const tested = [
        ...code.matchAll(/([\w?.]+)(?: \?\? \[\]\))?\.length === 0/g),
        ...code.matchAll(/!([\w?.]+)\.length\b/g),
      ];
      return !tested.some((check) => check[1].replaceAll("?", "") === list);
    })
    .map((match) => code.slice(0, match.index).split("\n").length);
}

test("a list is silent only when nothing tests it for being empty", () => {
  assert.deepEqual(silentLists("{(data?.rows ?? []).map(r => r.id)}"), [1]);
  assert.deepEqual(silentLists("\n{(rows ?? []).slice(0, 5).map(r => r.id)}"), [2]);
  assert.deepEqual(silentLists("{(rows ?? [])\n.slice()\n.reverse()\n.sort((a, b) => a.n - b.n)\n.map(r => r.id)}"), [1]);
  assert.deepEqual(silentLists("{rows?.length === 0 ? none : (rows ?? []).map(r => r.id)}"), []);
  assert.deepEqual(silentLists("{(q.data ?? []).length === 0 && none}{(q.data ?? []).map(r => r.id)}"), []);
  assert.deepEqual(silentLists("{!rows?.length && none}{(rows ?? []).map(r => r.id)}"), []);
  assert.deepEqual(silentLists("{other?.length === 0 ? none : (rows ?? []).map(r => r.id)}"), [1]);
  assert.deepEqual(silentLists("{TABS.map(t => t.label)}"), []);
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
