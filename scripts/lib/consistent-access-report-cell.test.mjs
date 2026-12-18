// markdownTableCell (scripts/src/consistent-access-report.ts, #407): a value must stay inside its
// own Markdown table cell. CodeQL js/incomplete-sanitization: escaping only the pipe let a value
// ending in a backslash turn the added `\|` into `\\|`, which closes the cell and splits the row.
import { test } from "node:test";
import assert from "node:assert/strict";
import { markdownTableCell } from "../src/consistent-access-report.ts";

// Split a Markdown table row the way GFM does: a pipe preceded by an even number of backslashes
// (zero included) is a column break; an odd number escapes it.
const splitRow = (row) => {
  const cells = [];
  let cur = "";
  for (let i = 0; i < row.length; i++) {
    const ch = row[i];
    if (ch === "\\" && i + 1 < row.length) { cur += ch + row[i + 1]; i++; continue; }
    if (ch === "|") { cells.push(cur); cur = ""; continue; }
    cur += ch;
  }
  cells.push(cur);
  return cells.slice(1, -1).map((c) => c.trim());
};
const unescape = (cell) => cell.replace(/\\(.)/g, "$1");

test("a backslash followed by a pipe stays in one cell and round-trips", () => {
  const value = "C:\\temp\\|wiped";
  const row = `| ${markdownTableCell(value)} | next |`;
  const cells = splitRow(row);
  assert.equal(cells.length, 2, `row split into ${cells.length} cells: ${row}`);
  assert.equal(unescape(cells[0]), value);
  assert.equal(cells[1], "next");
});

test("a value ending in a backslash does not swallow the column break", () => {
  const value = "domain\\";
  const cells = splitRow(`| ${markdownTableCell(value)}| next |`);
  assert.equal(cells.length, 2);
  assert.equal(unescape(cells[0]), value);
});

test("plain values and lone pipes are escaped as before", () => {
  assert.equal(markdownTableCell("dev-01"), "dev-01");
  assert.equal(markdownTableCell("a|b"), "a\\|b");
  assert.equal(markdownTableCell("a\\b"), "a\\\\b");
});
