// cd artifacts/signalgrid-app && node --test src/lib/integrations-narrow.test.ts
//
// On a phone two rows of the Integrations page are wider than the screen: the page
// title beside its three numbers, and a group name beside its source count. Both must
// be allowed to wrap below the md width, or the last number runs off the screen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../pages/integrations/IntegrationList.tsx", import.meta.url), "utf8");

// The classes of the row that directly holds the element starting with `child`. The last one
// counts: the page title also stands on the screen for a failed load.
function rowAround(child: string): string[] {
  const at = page.lastIndexOf(child);
  assert.notEqual(at, -1, `not found: ${child}`);
  const rows = [...page.slice(0, at).matchAll(/<div className="(flex [^"]*)">/g)];
  return rows.at(-1)?.[1]?.split(" ") ?? [];
}

test("the page title and its three numbers wrap on a phone", () => {
  assert.ok(rowAround('<h1 className="text-3xl').includes("max-md:flex-wrap"));
});

test("a group name and its source count wrap on a phone", () => {
  assert.ok(rowAround('<h2 className="text-sm font-mono').includes("max-md:flex-wrap"));
});
