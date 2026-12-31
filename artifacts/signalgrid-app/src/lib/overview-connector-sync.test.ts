// cd artifacts/signalgrid-app && node --test src/lib/overview-connector-sync.test.ts
//
// The Overview's connector health card shows when the connectors last synced. When the
// connector records could not be read, it says so instead of leaving the time out.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { QueryClient } from "@tanstack/react-query";
import { renderPage } from "./render-page.ts";

const KEY = ["v1-connectors"];
const UNREAD = "last sync unknown: connector records could not be read";
const CONTEXT = { assurance: { tier: "assist", signalSource: "fixtures" } };
const connector = (lastSyncAt: string | null) => [{ kind: "microsoft-entra-intune", lastSyncAt }];
const fail = (client: QueryClient) =>
  client.prefetchQuery({ queryKey: KEY, queryFn: () => Promise.reject(new Error("down")) });

async function draw(prepare: (client: QueryClient) => void | Promise<void>) {
  const html = await renderPage("Dashboard.tsx", async (client) => {
    client.setQueryData(["v1-context"], CONTEXT);
    await prepare(client);
  });
  assert.match(html, /SIGNALGRID_TIER=/, "the connector health footer is not on the page");
  return html;
}

test("failed first read: the card says the last sync is unknown", async () => {
  assert.ok((await draw(fail)).includes(UNREAD));
});

test("loading: the card says nothing about the last sync", async () => {
  assert.doesNotMatch(await draw(() => {}), /last sync/);
});

test("loaded without a sync time: the card does not say the read failed", async () => {
  assert.doesNotMatch(await draw((client) => void client.setQueryData(KEY, connector(null))), /last sync/);
});

test("failed refresh: the last known sync time stays", async () => {
  const html = await draw(async (client) => {
    client.setQueryData(KEY, connector("2026-01-01T00:00:00.000Z"));
    await fail(client);
    assert.equal(client.getQueryState(KEY)?.status, "error");
  });
  assert.match(html, /last sync/);
  assert.ok(!html.includes(UNREAD));
});
