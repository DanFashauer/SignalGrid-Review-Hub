// cd artifacts/signalgrid-app && node --test src/lib/decisions-offline.test.ts
//
// Offline, a request is paused, not failed. A decision log that was never read
// must not be shown as an empty one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { onlineManager, type QueryClient } from "@tanstack/react-query";
import { renderPage } from "./render-page.ts";

const KEY = ["v1-decisions"];
const NOT_READ = "Decision log not read. This browser may be offline.";

async function draw(online: boolean, prepare: (client: QueryClient) => void | Promise<void> = () => {}) {
  onlineManager.setOnline(online);
  try {
    return await renderPage("decisions/DecisionList.tsx", prepare);
  } finally {
    onlineManager.setOnline(true);
  }
}

test("offline and never read: the page says so and does not call the log empty", async () => {
  const html = await draw(false);
  assert.ok(html.includes(NOT_READ));
  assert.doesNotMatch(html, /No decisions yet/);
});

test("online, first read running: the page says that it is loading", async () => {
  const html = await draw(true);
  assert.match(html, /Loading\.\.\./);
  assert.ok(!html.includes(NOT_READ));
});

test("failed first read: the page shows the error", async () => {
  const html = await draw(true, (client) =>
    client.prefetchQuery({ queryKey: KEY, queryFn: () => Promise.reject(new Error("down")) }),
  );
  assert.match(html, />down</);
  assert.ok(!html.includes(NOT_READ));
});

test("a read that found nothing: the log is called empty", async () => {
  const html = await draw(true, (client) => void client.setQueryData(KEY, []));
  assert.match(html, /No decisions yet/);
  assert.ok(!html.includes(NOT_READ));
});
