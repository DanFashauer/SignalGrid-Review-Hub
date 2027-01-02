// cd artifacts/signalgrid-app && node --test src/lib/connector-setup-narrow.test.ts
//
// A connector's row on Connector Setup holds what the connector may do, beside its mode
// and sync time. On a tablet the sentence needs the whole row, and on a phone the sync
// time does too: both must be allowed to wrap, or text is squeezed or leaves its box.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../pages/ConnectorSetup.tsx", import.meta.url), "utf8");

// The classes of the nearest flex row that stands before `child`.
function rowBefore(child: string): string[] {
  const at = page.indexOf(child);
  assert.notEqual(at, -1, `not found: ${child}`);
  const rows = [...page.slice(0, at).matchAll(/className="(flex [^"]*)"/g)];
  return rows.at(-1)?.[1]?.split(" ") ?? [];
}

test("what a connector may do gets a line of its own on a tablet", () => {
  assert.ok(rowBefore("{c.permissionScope}</span>").includes("max-xl:flex-wrap"));
});

test("the mode and the sync time wrap on a phone", () => {
  const row = rowBefore("{c.mode}</Badge>");
  assert.ok(row.includes("max-sm:flex-wrap"));
  assert.ok(!row.includes("shrink-0"), "the group may shrink on a phone, or it never wraps");
});
