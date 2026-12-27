// cd artifacts/signalgrid-app && node --test src/lib/query-error-usage.test.ts
//
// A page that asks the API for data and never looks at the request's error state
// shows a blank area, or a false statement, when the request fails. This file
// fails when a page gains such a read. It checks that the page names the error
// state, not that it shows a message with it; that still needs review.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

// Reads that ignore a failed request today, per file under src/pages. Every
// other file has none. When you fix one, lower its number; never raise one.
const IGNORED: Record<string, number> = {
  "Dashboard.tsx": 2,
  "Intelligence.tsx": 3,
};

type Read = { line: number; seesError: boolean };

const HOOK = String.raw`use(?:Query|List[A-Z]\w*|Get[A-Z]\w*)\s*(?:<[^(]*>)?\(`;

function apiReads(text: string): Read[] {
  const lineOf = (index: number) => text.slice(0, index).split("\n").length;
  // `const { data, isError } = useQuery(...)`: the property taken counts, not its local name.
  const taken = [...text.matchAll(new RegExp(String.raw`const\s*\{([^;]*?)\}\s*=\s*${HOOK}`, "g"))].map((match) => {
    const names = match[1]
      .replace(/\{[^{}]*\}/g, "")
      .split(",")
      .map((name) => name.split(/[:=]/)[0].trim());
    return { line: lineOf(match.index), seesError: names.includes("isError") || names.includes("error") };
  });
  // `const q = useQuery(...)`: the page must name `q.isError` or `q.error`, or
  // hand the whole read over as `[q, "name"]`, as GridOverview does for failedSurfaceNames.
  const named = [...text.matchAll(new RegExp(String.raw`const\s+(\w+)\s*=\s*${HOOK}`, "g"))].map((match) => ({
    line: lineOf(match.index),
    seesError: new RegExp(String.raw`\b${match[1]}\.(?:isError|error)\b|\[${match[1]},\s*"`).test(text),
  }));
  return [...taken, ...named];
}

test("a read sees a failed request only when the page names its error state", () => {
  const sees = (text: string) => apiReads(text).map((read) => read.seesError);
  assert.deepEqual(sees("const { data, isError } = useListThings();"), [true]);
  assert.deepEqual(sees("const { data, error: failed } = useQuery({});"), [true]);
  assert.deepEqual(sees("const { data: error } = useQuery({});"), [false]);
  assert.deepEqual(sees("const q = useQuery({}); q.isError"), [true]);
  assert.deepEqual(sees("const q = useQuery({}); q.data"), [false]);
  assert.deepEqual(sees('const q = useQuery({}); failedSurfaceNames([[q, "coverage"]])'), [true]);
  assert.deepEqual(sees("const q = useQuery({}); const r = useQuery({}); r.error"), [false, true]);
});

test("no page gains an API read that ignores a failed request", () => {
  const pages = new URL("../pages/", import.meta.url);
  const files = readdirSync(pages, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".tsx"));

  let found = 0;
  const over: string[] = [];
  for (const file of files) {
    const reads = apiReads(readFileSync(new URL(file, pages), "utf8"));
    found += reads.length;
    const ignoring = reads.filter((read) => !read.seesError);
    const allowed = IGNORED[file] ?? 0;
    if (ignoring.length > allowed) {
      over.push(`${ignoring.map((read) => `${file}:${read.line}`).join(", ")} (${ignoring.length} found, ${allowed} recorded)`);
    }
  }
  assert.notEqual(found, 0, "the scan found no API reads, so it checked nothing");
  assert.deepEqual(over, [], `take the error state from the read and show the failure:\n${over.join("\n")}`);
});
