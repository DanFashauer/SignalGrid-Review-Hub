// cd artifacts/signalgrid-app && node --test src/lib/policy-versions-tablet.test.ts
//
// On a tablet the version list of a policy must stand above the rules, because a
// quarter of that screen is too narrow for a status label or a date. This reads
// the classes of the drawn page; how wide the text really is, only a browser shows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderPage } from "./render-page.ts";

// The page is drawn without a route, so its policy id is undefined here and in the keys.
const POLICY = { name: "Shared device", key: "shared-device", workflowPattern: "*", activeVersionId: "v2" };
const VERSIONS = [
  { id: "v1", version: 1, status: "superseded", createdAt: "2026-01-01T00:00:00.000Z", digest: "a".repeat(64), rules: [] },
  { id: "v2", version: 2, status: "active", createdAt: "2026-02-01T00:00:00.000Z", digest: "b".repeat(64), rules: [] },
];

test("the version list and the rules share a row only from 1280 pixels up", async () => {
  const html = await renderPage("policies/PolicyDetail.tsx", (client) => {
    client.setQueryData(["v1-policies"], [POLICY]);
    client.setQueryData(["v1-policy-versions", undefined], VERSIONS);
  });
  assert.ok(html.includes("superseded"), "the version list is not on the page");

  const classes = [...html.matchAll(/class="([^"]*)"/g)].map((m) => m[1].split(/\s+/));
  const grids = classes.filter((c) => c.some((name) => /(^|:)grid-cols-4$/.test(name)));
  assert.equal(grids.length, 1, "the grid of the version list and the rules is not on the page");
  assert.ok(grids[0].includes("grid-cols-1"), "a narrow window does not get one column");
  assert.deepEqual(grids[0].filter((name) => /:grid-cols-/.test(name)), ["xl:grid-cols-4"]);

  // A span at a smaller width would make extra columns and squeeze the list again.
  const wide = classes.flat().filter((name) => /(^|:)col-span-[2-9]$/.test(name));
  assert.deepEqual(wide, ["xl:col-span-3"]);
});
