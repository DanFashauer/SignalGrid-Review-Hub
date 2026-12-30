// cd artifacts/signalgrid-app && node --test src/lib/query-paused-usage.test.ts
//
// While the browser is offline, the query library pauses a request: it reports no
// loading, no error and no data. A page that knows only loading and error then
// shows a blank area, or a false statement. This file fails when a page gains such
// a read. It checks that the page names `isPaused` or tests that the data is
// missing, not what it then says; that still needs review.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

// Reads that ignore a paused request today, per file under src/pages. Every
// other file has none. When you fix one, lower its number; never raise one.
const BLIND: Record<string, number> = {
  "Audit.tsx": 1,
  "ConnectorSetup.tsx": 2,
  "Dashboard.tsx": 7,
  "Fleet.tsx": 4,
  "GridOverview.tsx": 5,
  "Intelligence.tsx": 3,
  "Status.tsx": 2,
  "SystemHealth.tsx": 1,
  "decisions/DecisionList.tsx": 1,
  "integrations/IntegrationList.tsx": 1,
  "policies/PolicyDetail.tsx": 3,
  "policies/PolicyList.tsx": 1,
  "signals/SignalList.tsx": 1,
};

type Read = { line: number; seesPaused: boolean };

const HOOK = /\buse(?:Query|List[A-Z]\w*|Get[A-Z]\w*)\s*(?:<[^(]*>)?\(/g;

// `!x`, `x === undefined` or `x == null`. `!x.length` and `!x?.rows` ask about what is
// inside the data, and `isError && !x` is never reached by a paused request.
function testsMissing(code: string, value: string): boolean {
  const name = value.replaceAll(".", String.raw`\.`);
  return (
    new RegExp(String.raw`(?<![!\w])(?<!\b(?:isError|error)\s*&&\s*)!${name}\b(?!\s*(?:\?\.|[.[(]))`).test(code) ||
    new RegExp(String.raw`(?<![\w.])${name}\s*===?\s*(?:undefined|null)\b`).test(code)
  );
}

// The data itself, and every local name taken from it: `const plan = q.data;`,
// `const rows = data?.rows;`, `const item = raw as Item;`. A name with a fallback
// (`data?.rows ?? []`) or a search result (`data?.find(...)`) is not the data.
function namesOf(code: string, data: string): string[] {
  const names = [data];
  for (const name of names) {
    const taken = new RegExp(String.raw`const\s+(\w+)\s*=\s*${name.replaceAll(".", String.raw`\.`)}(?:\??\.\w+)*(?:\s+as\s+[^;=]+)?;`, "g");
    for (const match of code.matchAll(taken)) if (!names.includes(match[1])) names.push(match[1]);
  }
  return names;
}

function apiReads(text: string): Read[] {
  // Comments do not count. Their line breaks stay, so the line numbers stay right.
  const code = text.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, "")).replace(/^[ \t]*\/\/.*$/gm, "");
  return [...code.matchAll(HOOK)].map((match) => {
    const before = code.slice(0, match.index);
    const declared = before.slice(Math.max(0, before.lastIndexOf("const"))).match(/^const\s*(?:\{([^;]*)\}|(\w+))\s*=\s*$/);
    let seesPaused = false; // a form that this file cannot read counts as blind
    if (declared?.[2]) {
      // `const q = useQuery(...)`
      const q = declared[2];
      seesPaused = new RegExp(String.raw`\b${q}\.isPaused\b`).test(code) || namesOf(code, `${q}.data`).some((name) => testsMissing(code, name));
    } else if (declared) {
      // `const { data: rows, isPaused } = useQuery(...)`: the property taken counts, not its local name.
      const taken = declared[1].split(",").map((name) => name.trim());
      const data = taken.map((name) => name.match(/^data(?:\s*:\s*(\w+))?$/)).find(Boolean);
      seesPaused =
        taken.some((name) => /^isPaused\b/.test(name)) || (!!data && namesOf(code, data[1] ?? "data").some((name) => testsMissing(code, name)));
    }
    return { line: before.split("\n").length, seesPaused };
  });
}

test("a read sees a paused request only when the page names isPaused or tests for missing data", () => {
  const sees = (text: string) => apiReads(text).map((read) => read.seesPaused);
  // Loading and error alone.
  assert.deepEqual(sees("const { data, isLoading, isError } = useListThings(); isLoading ? a : isError ? b : c"), [false]);
  assert.deepEqual(sees("const q = useQuery({}); q.isLoading ? a : q.isError ? b : c"), [false]);
  // isPaused.
  assert.deepEqual(sees("const { data, isPaused } = useListThings();"), [true]);
  assert.deepEqual(sees("const { data, isPaused: offline } = useQuery({});"), [true]);
  assert.deepEqual(sees("const { data: isPaused } = useQuery({});"), [false]);
  assert.deepEqual(sees("const q = useQuery<Thing[]>({}); q.isPaused"), [true]);
  // Missing data.
  assert.deepEqual(sees("const { data } = useQuery({}); !data && note"), [true]);
  assert.deepEqual(sees("const { data: rows } = useQuery({}); !rows ? note : list"), [true]);
  assert.deepEqual(sees("const q = useQuery({}); if (q.isLoading || !q.data) {}"), [true]);
  assert.deepEqual(sees("const q = useQuery({}); q.data === undefined"), [true]);
  assert.deepEqual(sees("const q = useQuery({}); const plan = q.data?.plan; !plan && note"), [true]);
  assert.deepEqual(sees("const { data: raw } = useGetThing(id); const item = raw as Thing | undefined; !item"), [true]);
  // What is inside the data, or data that counts only after a failure.
  assert.deepEqual(sees("const { data } = useQuery({}); data.length === 0"), [false]);
  assert.deepEqual(sees("const { data } = useQuery({}); data?.rows"), [false]);
  assert.deepEqual(sees("const { data } = useQuery({}); !data?.length && none"), [false]);
  assert.deepEqual(sees("const { data } = useQuery({}); !data.valid && broken"), [false]);
  assert.deepEqual(sees("const { data } = useQuery({}); !!data && list"), [false]);
  assert.deepEqual(sees("const q = useQuery({}); q.isError && !q.data && note"), [false]);
  assert.deepEqual(sees("const q = useQuery({}); const item = q.data?.find((x) => x.id === id); !item && gone"), [false]);
  assert.deepEqual(sees("const q = useQuery({}); const rows = q.data?.rows ?? []; !rows"), [false]);
  // Each read on its own, no comments, and no form that cannot be read.
  assert.deepEqual(sees("const q = useQuery({}); const r = useQuery({}); !r.data"), [false, true]);
  assert.deepEqual(sees("const q = useQuery({});\n// !q.data\n{/* q.isPaused */}"), [false]);
  assert.deepEqual(sees("show(useQuery({}));"), [false]);
  assert.equal(apiReads("/* a\n b */\n\n// c\nconst q = useQuery({});")[0].line, 5);
});

test("no page gains an API read that ignores a paused request", () => {
  const pages = new URL("../pages/", import.meta.url);
  const files = readdirSync(pages, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".tsx"));

  let found = 0;
  const over: string[] = [];
  for (const file of files) {
    const reads = apiReads(readFileSync(new URL(file, pages), "utf8"));
    found += reads.length;
    const blind = reads.filter((read) => !read.seesPaused);
    const allowed = BLIND[file] ?? 0;
    if (blind.length > allowed) {
      over.push(`${blind.map((read) => `${file}:${read.line}`).join(", ")} (${blind.length} found, ${allowed} recorded)`);
    }
  }
  assert.notEqual(found, 0, "the scan found no API reads, so it checked nothing");
  assert.deepEqual(over, [], `name isPaused, or test that the data is missing, and say that nothing was read:\n${over.join("\n")}`);
});
