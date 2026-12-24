// cd artifacts/signalgrid-desktop && node --test src/lib/failed-read.test.ts
//
// A page can speak a failed request to a screen reader through LiveRegion and
// still show sighted users a blank panel or an endless "Loading...". This file
// fails when a page gains a read whose error state is used only by LiveRegion.
// It checks that the page uses the error state elsewhere, not what it then
// shows; that still needs review.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

// Reads with no visible failure today, per file under src/pages. Every other
// file has none. When you fix one, lower its number; never raise one.
const SILENT: Record<string, number> = {
  "Dashboard.tsx": 1,
  "Handoff.tsx": 1,
  "Signals.tsx": 1,
};

const READ = /const\s*\{([^;]*?)\}\s*=\s*use(?:Query|List[A-Z]\w*|Get[A-Z]\w*)\s*(?:<[^(]*>)?\(/g;

// The line of each read whose error state nothing outside LiveRegion uses.
function silentReads(text: string): number[] {
  const drawn = text.replace(/<LiveRegion\b[\s\S]*?\n?\s*\/>/g, "").replace(/\/\/.*$/gm, "");
  return [...text.matchAll(READ)]
    .filter((match) => {
      const error = /\bisError\b(?:\s*:\s*(\w+))?/.exec(match[1]);
      if (!error) return true;
      const uses = drawn.match(new RegExp(String.raw`\b${error[1] ?? "isError"}\b`, "g")) ?? [];
      return uses.length < 2; // the first use is the read itself
    })
    .map((match) => text.slice(0, match.index).split("\n").length);
}

test("a read is silent when only LiveRegion uses its error state", () => {
  // Built from parts: scripts/check-web-a11y-basics.mjs takes a hook call written
  // out in this file for a real polling view.
  const hook = ["use", "ListThings()"].join("");
  const read = `const { data, isError: failed } = ${hook};\n`;
  assert.deepEqual(silentReads(read + '<LiveRegion alert={failed ? "x" : ""} />'), [1]);
  assert.deepEqual(silentReads(read + '<LiveRegion alert={failed ? "x" : ""} />\n{failed && <p>x</p>}'), []);
  assert.deepEqual(silentReads(`\nconst { data } = ${hook};`), [2]);
  assert.deepEqual(silentReads(`const { data, isError } = ${hook};\n{isError ? 1 : 2}`), []);
});

test("no page gains a read that fails silently", () => {
  const pages = new URL("../pages/", import.meta.url);
  const files = readdirSync(pages).filter((name) => name.endsWith(".tsx"));
  assert.ok(files.length > 0, "no pages were read");
  for (const file of files) {
    const lines = silentReads(readFileSync(new URL(file, pages), "utf8"));
    assert.ok(
      lines.length <= (SILENT[file] ?? 0),
      `${file} has ${lines.length} silent reads, at lines ${lines.join(", ")}`,
    );
  }
});
