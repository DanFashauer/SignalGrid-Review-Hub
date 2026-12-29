import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderPage } from "./render-page.ts";

// A manual sync reads no source system. On a live connector it would only record
// a fresh success, so the page offers it for fixture mode and for nothing else.
const source = readFileSync(new URL("../pages/ConnectorSetup.tsx", import.meta.url), "utf8");

const draw = (mode: string | undefined) =>
  renderPage("ConnectorSetup.tsx", (client) => {
    if (mode === undefined) return;
    client.setQueryData(["v1-connectors"], [
      { id: "c1", tenantId: "t1", kind: "microsoft-entra-intune", mode, permissionScope: "read", credentialRef: "none", status: "healthy", lastSyncAt: null },
    ]);
    client.setQueryData(["v1-syncs", "c1"], []);
  });

function syncButtonIsDisabled(html: string) {
  const tag = html.match(/<button([^>]*)>RUN FIXTURE SYNC<\/button>/)?.[1];
  assert.ok(tag !== undefined, "the sync button was not found");
  return /\sdisabled=""/.test(tag);
}

test("the button depends on the fixture mode, and the page no longer says the core refuses", () => {
  assert.match(source, /const canSync = primary\?\.mode === "fixture";/);
  assert.match(source, /disabled=\{!canSync \|\| runSync\.isPending\}/);
  assert.doesNotMatch(source, /core refuses/i);
});

test("a fixture connector can be synced by hand", async () => {
  const html = await draw("fixture");
  assert.equal(syncButtonIsDisabled(html), false);
  assert.match(html, /run one above/);
  assert.doesNotMatch(html, /does not read the source/);
});

for (const mode of ["live", "", "something-new"]) {
  test(`mode "${mode}": the button is off and the page says why`, async () => {
    const html = await draw(mode);
    assert.equal(syncButtonIsDisabled(html), true);
    assert.ok(html.includes(`Not available in ${mode || "unknown"} mode: a manual sync does not read the source.`));
    assert.doesNotMatch(html, /run one above/);
  });
}

test("no connector read yet: the button is off", async () => {
  assert.equal(syncButtonIsDisabled(await draw(undefined)), true);
});

test("the core code the page cites still replays held, synthetic records", () => {
  const core = (file: string) =>
    readFileSync(new URL(`../../../../lib/signalgrid-core/src/${file}`, import.meta.url), "utf8");
  for (const cited of ["lib/signalgrid-core/src/engine.ts", "lib/signalgrid-core/src/seed.ts"]) {
    assert.ok(source.includes(cited), `the page does not cite ${cited}`);
  }
  // From the method's signature to the closing brace at its own indent.
  const sync = core("engine.ts").match(/\n  syncConnector\([\s\S]*?\n  \}\n/)?.[0];
  assert.ok(sync, "syncConnector was not found in the core");
  for (const held of ["dockRecords", "shiftRecords", "fixtureRecords"]) {
    assert.ok(sync.includes(`this.${held}[connector.id]`), `syncConnector no longer replays ${held}`);
  }
  assert.doesNotMatch(sync, /\bawait\b|\bfetch\(/);
  assert.match(core("seed.ts"), /All identities, devices, tokens, and posture records\s+\* are synthetic\./);
});
