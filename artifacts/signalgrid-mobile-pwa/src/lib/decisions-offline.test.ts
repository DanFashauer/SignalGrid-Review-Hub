// cd artifacts/signalgrid-mobile-pwa && node --test src/lib/decisions-offline.test.ts
//
// Offline, a request is paused, not failed. An old decision list must then say
// that it may be out of date.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { createServer } from "vite";

const NOTICE = "Offline: these decisions may be out of date.";
const LIST = {
  decisions: [{
    id: "d1", identityId: "worker-1", deviceId: "device-1", workflowId: "sign-in",
    outcome: "allow", latencyMs: 12, evaluatedAt: "2026-01-01T00:00:00Z",
  }],
};

async function draw(online: boolean, prepare: (client: QueryClient, key: readonly unknown[]) => unknown) {
  const root = path.resolve(import.meta.dirname, "../..");
  const server = await createServer({
    configFile: false, root, logLevel: "error", appType: "custom",
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: { "@": path.join(root, "src") } },
    oxc: { jsx: { runtime: "automatic" } },
  });
  try {
    const { default: Page } = await server.ssrLoadModule("/src/pages/Decisions.tsx");
    const { getListDecisionsQueryKey } = await server.ssrLoadModule("@workspace/api-client-react");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, gcTime: Infinity } } });
    await prepare(client, getListDecisionsQueryKey({ limit: 100, outcome: undefined }));
    onlineManager.setOnline(online);
    return renderToString(createElement(QueryClientProvider, { client }, createElement(Page)));
  } finally {
    onlineManager.setOnline(true);
    await server.close();
  }
}
const load = (client: QueryClient, key: readonly unknown[]) => client.setQueryData(key, LIST);

test("offline with an earlier answer: the list stays and says it may be old", async () => {
  const html = await draw(false, load);
  assert.match(html, /worker-1/);
  assert.ok(html.includes(NOTICE));
});

test("online with an answer: no offline notice", async () => {
  const html = await draw(true, load);
  assert.match(html, /worker-1/);
  assert.ok(!html.includes(NOTICE));
});

test("offline with no earlier answer: the log is unreachable", async () => {
  const html = await draw(false, () => {});
  assert.match(html, /Decision log unreachable/);
  assert.ok(!html.includes(NOTICE));
});

test("failed refresh: the log is unreachable", async () => {
  const html = await draw(true, async (client, key) => {
    load(client, key);
    await client.prefetchQuery({ queryKey: key, queryFn: () => Promise.reject(new Error("down")) });
  });
  assert.match(html, /Decision log unreachable/);
  assert.ok(!html.includes(NOTICE));
});
