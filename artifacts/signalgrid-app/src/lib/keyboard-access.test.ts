// cd artifacts/signalgrid-app && node --test src/lib/keyboard-access.test.ts
//
// A plain element with a click handler works with a mouse only: it cannot take
// keyboard focus (WCAG 2.1.1). This file fails when a page gains one.
//
// It reads source text, so it sees only the elements listed below, and it takes
// an onKeyDown as enough; that the handler and focus work still needs review.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

// Mouse-only controls today, per file under src/pages. Every other file has
// none. When you fix one, lower its number; never raise one.
const MOUSE_ONLY: Record<string, number> = {
  "FacilityGraph.tsx": 1,
  "integrations/IntegrationList.tsx": 1,
};

const PLAIN = /<(?:div|span|li|tr|td|g|p|Card)(?=[\s/>])/g;

// The opening tag that starts at `from`. A `>` inside braces or quotes (the one
// in `=>`, for example) does not end it.
function openingTag(text: string, from: number): string {
  let depth = 0;
  let quote = "";
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0) return text.slice(from, i + 1);
  }
  return text.slice(from);
}

function mouseOnly(text: string): number[] {
  return [...text.matchAll(PLAIN)]
    .filter((match) => {
      const tag = openingTag(text, match.index);
      return /\sonClick\s*=/.test(tag) && !/\sonKeyDown\s*=/.test(tag);
    })
    .map((match) => text.slice(0, match.index).split("\n").length);
}

test("the scanner flags a clickable plain element and accepts a button or a keyed one", () => {
  assert.deepEqual(mouseOnly(`<div onClick={() => go(1)}>x</div>`), [1]);
  assert.deepEqual(mouseOnly(`<g\n  key={id}\n  onClick={() => pick(a > b ? a : b)}\n>`), [1]);
  assert.deepEqual(mouseOnly(`<Card className="a>b" onClick={open}>`), [1]);
  assert.deepEqual(mouseOnly(`<button onClick={() => go(1)}>x</button>`), []);
  assert.deepEqual(mouseOnly(`<div onClick={go} onKeyDown={key}>x</div>`), []);
  assert.deepEqual(mouseOnly(`<div className="p-2"><Button onClick={go} /></div>`), []);
});

test("no page gains a control that only a mouse can use", () => {
  const pages = new URL("../pages/", import.meta.url);
  const files = readdirSync(pages, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".tsx"));

  assert.notEqual(files.length, 0, "the scan found no pages, so it checked nothing");
  const over: string[] = [];
  for (const file of files) {
    const lines = mouseOnly(readFileSync(new URL(file, pages), "utf8"));
    const allowed = MOUSE_ONLY[file] ?? 0;
    if (lines.length > allowed) {
      over.push(`${lines.map((line) => `${file}:${line}`).join(", ")} (${lines.length} found, ${allowed} recorded)`);
    }
  }
  assert.deepEqual(over, [], `use a button or a link, or handle the keyboard:\n${over.join("\n")}`);
});

test("a clickable TableRow takes keyboard focus and opens on Enter", () => {
  const source = readFileSync(new URL("../components/ui/table.tsx", import.meta.url), "utf8");
  const row = /const TableRow = [\s\S]*?TableRow\.displayName/.exec(source)?.[0] ?? "";
  assert.match(row, /tabIndex=\{tabIndex \?\? \(onClick \? 0 : undefined\)\}/);
  assert.match(row, /key === "Enter"/);
  assert.match(row, /target === \w+\.currentTarget/);
  assert.match(row, /currentTarget\.click\(\)/);
});
