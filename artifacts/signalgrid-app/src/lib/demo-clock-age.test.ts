// cd artifacts/signalgrid-app && node --test src/lib/demo-clock-age.test.ts
//
// The demo core's clock stands still, so an age counted from today is never true there. The
// Overview then shows the time of a record. On a core whose clock runs, it shows the age.
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderPage } from "./render-page.ts";

const MADE = "2026-07-13T15:00:00.000Z";

async function draw(at: string, tenant: { createdAt: string } | undefined): Promise<string> {
  const html = await renderPage("Dashboard.tsx", (client) => {
    client.setQueryData(["v1-context"], { assurance: { tier: "dev", signalSource: "fixtures" }, tenant });
    client.setQueryData(["v1-connectors"], [{ kind: "microsoft-entra-intune", lastSyncAt: at }]);
    client.setQueryData(["v1-decisions"], [{ id: "dec_1", identityId: "id_1", deviceId: "dev_1", workflowId: "wf", outcome: "allow", latencyMs: 1, createdAt: at }]);
  });
  assert.match(html, /dev_1/, "the decision is not on the page");
  assert.match(html, /last sync /, "the last sync is not on the page");
  return html;
}

test("a clock that stands still: the decision and the last sync show their time, never an age", async () => {
  const html = await draw(MADE, { createdAt: MADE });
  assert.equal(html.match(/Jul 1[34], 2026 \d\d:\d\d:00/g)?.length, 2);
  assert.doesNotMatch(html, /(month|year)s? ago/);
});

test("a clock that runs: both show their age", async () => {
  const html = await draw(new Date(Date.now() - 3 * 60_000).toISOString(), { createdAt: MADE });
  assert.equal(html.match(/3 minutes ago/g)?.length, 2);
});

test("the tenant is not read yet: no age is claimed", async () => {
  assert.doesNotMatch(await draw(MADE, undefined), /(month|year)s? ago/);
});
