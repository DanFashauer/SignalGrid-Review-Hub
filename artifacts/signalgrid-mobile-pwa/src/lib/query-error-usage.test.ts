// cd artifacts/signalgrid-mobile-pwa && node --test src/lib/query-error-usage.test.ts
//
// A page that asks the API for data and never looks at the request's error state
// shows a blank area, or a false "nothing here", when the request fails. This
// file fails when a page gains such a read.
//
// It checks that the error state is taken from the read, not that the page shows
// a message with it; that still needs review. It reads only the
// `const { ... } = useList...(` / `useGet...(` form, which every page uses today.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

// Reads that ignore a failed request today, per file under src/pages. Every
// other file has none. When you fix one, lower its number; never raise one.
const IGNORED: Record<string, number> = {
  "Overview.tsx": 2,
};

type Read = { line: number; seesError: boolean };

function apiReads(text: string): Read[] {
  const calls = text.matchAll(/const\s*\{([^;]*?)\}\s*=\s*use(?:List|Get)\w*\s*(?:<[^(]*>)?\(/g);
  return [...calls].map((match) => {
    // The property taken is what counts, not its local name: `isError: failed`
    // sees the failure, `data: error` does not. Nested patterns belong to `data`.
    const names = match[1]
      .replace(/\{[^{}]*\}/g, "")
      .split(",")
      .map((name) => name.split(/[:=]/)[0].trim());
    return {
      line: text.slice(0, match.index).split("\n").length,
      seesError: names.includes("isError") || names.includes("error"),
    };
  });
}

test("a read sees a failed request only when it takes isError or error", () => {
  const sees = (names: string) => apiReads(`const { ${names} } = useGetThing("id");`).map((read) => read.seesError);
  assert.deepEqual(sees("data, isError"), [true]);
  assert.deepEqual(sees("data, isError: failed"), [true]);
  assert.deepEqual(sees("data,\n  error,\n"), [true]);
  assert.deepEqual(sees("data"), [false]);
  assert.deepEqual(sees("data: error"), [false]);
  assert.deepEqual(sees("data: { error } = {}, isLoading"), [false]);
});

test("no page gains an API read that ignores a failed request", () => {
  const pages = new URL("../pages/", import.meta.url);
  const files = readdirSync(pages, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".tsx"));

  let found = 0;
  const over: string[] = [];
  const stale = Object.keys(IGNORED).filter((file) => !files.includes(file)).map((file) => `${file} (no such file)`);
  for (const file of files) {
    const reads = apiReads(readFileSync(new URL(file, pages), "utf8"));
    found += reads.length;
    const ignoring = reads.filter((read) => !read.seesError);
    const allowed = IGNORED[file] ?? 0;
    if (ignoring.length < allowed) stale.push(`${file} (${ignoring.length} found, ${allowed} recorded)`);
    if (ignoring.length > allowed) {
      over.push(`${ignoring.map((read) => `${file}:${read.line}`).join(", ")} (${ignoring.length} found, ${allowed} recorded)`);
    }
  }
  assert.notEqual(found, 0, "the scan found no API reads, so it checked nothing");
  assert.deepEqual(over, [], `take isError from the read and show the failure:\n${over.join("\n")}`);
  assert.deepEqual(stale, [], `lower the recorded number in IGNORED:\n${stale.join("\n")}`);
});
