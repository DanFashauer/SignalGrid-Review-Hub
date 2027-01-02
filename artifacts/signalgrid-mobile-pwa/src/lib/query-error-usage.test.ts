// cd artifacts/signalgrid-mobile-pwa && node --test src/lib/query-error-usage.test.ts
//
// A page that asks the API for data and never looks at the request's error state
// shows a blank area, or a false "nothing here", when the request fails. This
// file fails when a page gains such a read.
//
// It checks that the error state is taken from the read, not that the page shows
// a message with it; that still needs review. It reads only the
// `const { ... } = useList...(` / `useGet...(` form, which every page uses today.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { createServer } from "vite";

// Reads that ignore a failed request today, per file under src/pages. Every
// other file has none. When you fix one, lower its number; never raise one.
const IGNORED: Record<string, number> = {
};

type Read = { line: number; seesError: boolean };

function apiReads(text: string): Read[] {
  const calls = text.matchAll(/const\s*\{([^;]*?)\}\s*=\s*use(?:List|Get)\w*\s*(?:<[^(]*>)?\(/g);
  return [...calls].map((match) => {
    // The property taken is what counts, not its local name: `isError: failed`
    // sees the failure, `data: error` does not. Nested patterns belong to `data`.
    const names = match[1]
      .replace(/\{[^{}]*\}/g, "")
      .split(",")
      .map((name) => name.split(/[:=]/)[0].trim());
    return {
      line: text.slice(0, match.index).split("\n").length,
      seesError: names.includes("isError") || names.includes("error"),
    };
  });
}

test("a read sees a failed request only when it takes isError or error", () => {
  const sees = (names: string) => apiReads(`const { ${names} } = useGetThing("id");`).map((read) => read.seesError);
  assert.deepEqual(sees("data, isError"), [true]);
  assert.deepEqual(sees("data, isError: failed"), [true]);
  assert.deepEqual(sees("data,\n  error,\n"), [true]);
  assert.deepEqual(sees("data"), [false]);
  assert.deepEqual(sees("data: error"), [false]);
  assert.deepEqual(sees("data: { error } = {}, isLoading"), [false]);
});

test("no page gains an API read that ignores a failed request", () => {
  const pages = new URL("../pages/", import.meta.url);
  const files = readdirSync(pages, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".tsx"));

  let found = 0;
  const over: string[] = [];
  const stale = Object.keys(IGNORED).filter((file) => !files.includes(file)).map((file) => `${file} (no such file)`);
  for (const file of files) {
    const reads = apiReads(readFileSync(new URL(file, pages), "utf8"));
    found += reads.length;
    const ignoring = reads.filter((read) => !read.seesError);
    const allowed = IGNORED[file] ?? 0;
    if (ignoring.length < allowed) stale.push(`${file} (${ignoring.length} found, ${allowed} recorded)`);
    if (ignoring.length > allowed) {
      over.push(`${ignoring.map((read) => `${file}:${read.line}`).join(", ")} (${ignoring.length} found, ${allowed} recorded)`);
    }
  }
  assert.notEqual(found, 0, "the scan found no API reads, so it checked nothing");
  assert.deepEqual(over, [], `take isError from the read and show the failure:\n${over.join("\n")}`);
  assert.deepEqual(stale, [], `lower the recorded number in IGNORED:\n${stale.join("\n")}`);
});

// When the signal feed fails, the hidden status text for screen readers must not
// keep the counts of the last good answer. The page is drawn to HTML to see it.
const KEY = ["signals", "all"];
const FEED = {
  signals: [{
    id: "s1", deviceId: "device-1", platform: "ios", signalType: "identity",
    status: "critical", receivedAt: "2026-01-01T00:00:00Z", value: { state: "x" },
  }],
};

async function draw(online: boolean, prepare: (client: QueryClient) => unknown) {
  const root = path.resolve(import.meta.dirname, "../..");
  const server = await createServer({
    configFile: false, root, logLevel: "error", appType: "custom",
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: { "@": path.join(root, "src") } },
    oxc: { jsx: { runtime: "automatic" } },
  });
  try {
    const { default: Page } = await server.ssrLoadModule("/src/pages/Signals.tsx");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, gcTime: Infinity } } });
    await prepare(client);
    onlineManager.setOnline(online);
    const html = renderToString(createElement(QueryClientProvider, { client }, createElement(Page)));
    const region = (role: string) => html.match(new RegExp(`<div role="${role}"[^>]*>([^<]*)</div>`))?.[1];
    return { html, status: region("status"), alert: region("alert") };
  } finally {
    onlineManager.setOnline(true);
    await server.close();
  }
}
const load = (client: QueryClient) => client.setQueryData(KEY, FEED);

test("failed refresh: the status text drops the old counts and the alert speaks", async () => {
  const page = await draw(true, async (client) => {
    load(client);
    await client.prefetchQuery({ queryKey: KEY, queryFn: () => Promise.reject(new Error("down")) });
  });
  assert.match(page.html, /Signal feed unreachable — nothing is known/);
  assert.equal(page.status, "");
  assert.equal(page.alert, "Signal feed unreachable; critical signal count unknown.");
});

test("a good answer: the status text names the counts and the alert is silent", async () => {
  const page = await draw(true, load);
  assert.match(page.status ?? "", /^all filter: 1 signals, 1 critical; newest: critical identity on device-1/);
  assert.equal(page.alert, "");
});

// The row already said "unknown" for such a time, while the status text read
// "Invalid Date", or a clock time from a day the feed never named.
test("a received time that is not known reads unknown in the status text, as in the row", async () => {
  for (const receivedAt of ["not a date", "", null, "2026-02-31"]) {
    const page = await draw(true, (client) =>
      client.setQueryData(KEY, { signals: [{ ...FEED.signals[0], receivedAt }] }));
    assert.match(page.status ?? "", /on device-1, received unknown\.$/, JSON.stringify(receivedAt));
    assert.match(page.html, />unknown<\/span>/, JSON.stringify(receivedAt));
  }
  const good = await draw(true, load);
  const clock = new Date(FEED.signals[0].receivedAt).toLocaleTimeString();
  assert.ok(good.status?.endsWith(`received ${clock}.`), good.status);
});

test("offline with an earlier answer: the list stays, so its counts stay", async () => {
  const page = await draw(false, load);
  assert.match(page.html, /Offline: these signals may be out of date\./);
  assert.match(page.status ?? "", /^all filter: 1 signals, 1 critical/);
  assert.match(page.status ?? "", /Offline: these signals may be out of date\.$/);
  assert.equal(page.alert, "");
});

test("offline with no earlier answer: no counts, and the alert speaks", async () => {
  const page = await draw(false, () => {});
  assert.equal(page.status, "");
  assert.equal(page.alert, "Signal feed unreachable; critical signal count unknown.");
});
