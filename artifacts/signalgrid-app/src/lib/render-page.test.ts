// cd artifacts/signalgrid-app && node --test src/lib/render-page.test.ts
//
// Shows how a test can draw a page in each state its request can be in. Copy a
// case for the page you change; the page file itself needs no edit.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { QueryClient } from "@tanstack/react-query";
import { renderPage } from "./render-page.ts";

const KEY = ["cp-grid-config-page"];
const CONFIG = {
  valid: true,
  issues: [],
  summary: { signals: 7, workflows: 3, errors: 0, warnings: 0 },
  config: { name: "demo", signals: [], workflows: [], situations: [] },
};
const fail = (client: QueryClient) =>
  client.prefetchQuery({ queryKey: KEY, queryFn: () => Promise.reject(new Error("down")) });

test("loading: the page says it is still checking", async () => {
  assert.match(await renderPage("GridConfig.tsx", () => {}), /Validating…/);
});

test("failed first read: the page gives no verdict", async () => {
  const html = await renderPage("GridConfig.tsx", fail);
  assert.match(html, /Config unavailable/);
  assert.doesNotMatch(html, /Config valid|Validating…/);
});

test("loaded: the page shows the data", async () => {
  const html = await renderPage("GridConfig.tsx", (client) => void client.setQueryData(KEY, CONFIG));
  assert.match(html, /Config valid/);
  assert.match(html, />7</);
  assert.doesNotMatch(html, /Refresh failed/);
});

test("failed refresh: the old data is still there, and the page says it may be stale", async () => {
  let status = "";
  const html = await renderPage("GridConfig.tsx", async (client) => {
    client.setQueryData(KEY, CONFIG);
    await fail(client);
    status = client.getQueryState(KEY)?.status ?? "";
  });
  assert.equal(status, "error");
  assert.match(html, />7</);
  assert.match(html, /Refresh failed/);
});
