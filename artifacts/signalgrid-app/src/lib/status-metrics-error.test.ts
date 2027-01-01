// cd artifacts/signalgrid-app && node --test src/lib/status-metrics-error.test.ts
//
// The Status page tells a screen reader that the decision metrics could not be
// read. This holds the same sentence on screen, for everyone else.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { QueryClient } from "@tanstack/react-query";
import { renderPage } from "./render-page.ts";

const SENTENCE = "Decision metrics could not be read.";
const METRICS_KEY = ["v1-metrics"];
const CONTEXT = {
  assurance: {
    profile: "demo",
    tier: "assist",
    signalSource: "fixtures",
    verdictEffect: "advisory",
    stepUpAnswerable: true,
  },
};
const METRICS = {
  totalDecisions: 41,
  decisionsWithEvidence: 37,
  pendingReview: 2,
  p95LatencyMs: 12,
  byOutcome: { allow: 30, step_up: 5, restrict: 4, deny: 2 },
};

// The card with the metrics is drawn only once the context has been read.
const contextRead = (client: QueryClient) => void client.setQueryData(["v1-context"], CONTEXT);

/** The page without its screen-reader-only live regions. */
async function draw(prepare: (client: QueryClient) => void | Promise<void>) {
  const html = await renderPage("Status.tsx", async (client) => {
    contextRead(client);
    await prepare(client);
  });
  const visible = html.replace(/<div[^>]*class="[^"]*\bsr-only\b[^"]*"[^>]*>[^<]*<\/div>/g, "");
  assert.doesNotMatch(visible, /sr-only/, "a screen-reader-only element was not removed");
  assert.match(visible, /DECISIONS MINTED/, "the metrics card is not on the page");
  return { html, visible };
}

test("failed first read: the page says on screen that the metrics could not be read", async () => {
  const { html, visible } = await draw((client) =>
    client.prefetchQuery({ queryKey: METRICS_KEY, queryFn: () => Promise.reject(new Error("down")) }),
  );
  assert.ok(html.includes(SENTENCE), "a screen reader is told");
  assert.ok(visible.includes(SENTENCE), "the sentence is only there for a screen reader");
});

test("loading: the sentence is not on screen", async () => {
  const { visible } = await draw(() => {});
  assert.ok(!visible.includes(SENTENCE));
});

test("loaded: the figures are on screen and the sentence is not", async () => {
  const { visible } = await draw((client) => void client.setQueryData(METRICS_KEY, METRICS));
  assert.match(visible, />41</);
  assert.ok(!visible.includes(SENTENCE));
});

/** What the card shows beside each of the three metric labels, in page order. */
const metricValues = (visible: string) =>
  ["DECISIONS MINTED", "WITH EVIDENCE SNAPSHOT", "P95 LATENCY"].map(
    (label) => visible.match(new RegExp(`>${label}</span><span[^>]*>([^<]*)<`))?.[1],
  );

test("online, the three figures say unknown only after a failed first read", async () => {
  const fail = (client: QueryClient) =>
    client.prefetchQuery({ queryKey: METRICS_KEY, queryFn: () => Promise.reject(new Error("down")) });
  assert.deepEqual(metricValues((await draw(fail)).visible), ["unknown", "unknown", "unknown"]);
  assert.deepEqual(metricValues((await draw(() => {})).visible), ["…", "…", "…"]);
  const refreshFailed = await draw(async (client) => {
    client.setQueryData(METRICS_KEY, METRICS);
    await fail(client);
  });
  assert.deepEqual(metricValues(refreshFailed.visible).slice(0, 2), ["41", "37"]);
});
