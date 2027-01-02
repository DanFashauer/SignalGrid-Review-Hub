// cd artifacts/signalgrid-app && node --test src/lib/system-health-offline.test.ts
//
// Offline, a request is paused, not failed. A health check that never ran must
// say so instead of leaving the page blank.
import { test } from "node:test";
import assert from "node:assert/strict";
import { onlineManager, type QueryClient } from "@tanstack/react-query";
import { renderPage } from "./render-page.ts";

const KEY = ["cp-self-audit"];
const NOT_CHECKED = "Not checked. This browser may be offline.";
const READ = {
  source: "real-run",
  plain: { headline: "Everything is working.", allClear: true, attentionCount: 0, lines: [], suggestedFixes: [] },
};

async function draw(online: boolean, prepare: (client: QueryClient) => void | Promise<void> = () => {}) {
  onlineManager.setOnline(online);
  try {
    return await renderPage("SystemHealth.tsx", prepare);
  } finally {
    onlineManager.setOnline(true);
  }
}

test("offline and never read: the page says that nothing was checked", async () => {
  assert.ok((await draw(false)).includes(NOT_CHECKED));
});

test("online, first read running: the page says that it is checking", async () => {
  const html = await draw(true);
  assert.match(html, /Checking…/);
  assert.ok(!html.includes(NOT_CHECKED));
});

test("failed first read: the page shows the error", async () => {
  const html = await draw(true, (client) =>
    client.prefetchQuery({ queryKey: KEY, queryFn: () => Promise.reject(new Error("down")) }),
  );
  assert.match(html, /reach the system right now/);
  assert.ok(!html.includes(NOT_CHECKED));
});

test("a finished read: the page shows the result, online and offline", async () => {
  for (const online of [true, false]) {
    const html = await draw(online, (client) => void client.setQueryData(KEY, READ));
    assert.match(html, /Everything is working\./);
    assert.ok(!html.includes(NOT_CHECKED));
  }
});
