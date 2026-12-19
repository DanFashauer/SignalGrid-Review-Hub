import test from "node:test";
import assert from "node:assert/strict";
import {
  HEALTH_BUCKET,
  bucketOf,
  countByStatus,
  noStaleSignals,
  notConnectedView,
  notConnectedWorstFirst,
  staleSignals,
  staleSignalsShown,
  topConnectedBySignals,
} from "./dashboardIntegrationHealth.ts";

const row = (id: string, status: string, signalsIngested24h = 0, latencyMs = 0) => ({
  id, status, vendor: `v-${id}`, product: `p-${id}`, signalsIngested24h, latencyMs,
});

test("the four wire statuses each have a bucket, in the tile order the page renders", () => {
  assert.deepEqual(Object.keys(HEALTH_BUCKET).sort(), ["connected", "degraded", "disconnected", "not-configured"]);
  assert.deepEqual(
    (["connected", "degraded", "disconnected", "not-configured"] as const).map((s) => HEALTH_BUCKET[s].label),
    ["CONNECTED", "DEGRADED", "DOWN", "NOT CONFIGURED"],
  );
  assert.deepEqual(Object.values(HEALTH_BUCKET).map((b) => b.rank).sort(), [0, 1, 2, 3]);
});

test("bucketOf returns the bucket of a known status and the worst bucket for an unknown one", () => {
  assert.equal(bucketOf("degraded"), HEALTH_BUCKET.degraded);
  assert.equal(bucketOf("error"), HEALTH_BUCKET.disconnected);
  assert.equal(bucketOf(""), HEALTH_BUCKET.disconnected);
});

test("bucketOf returns each of the four wire statuses its own bucket", () => {
  const statuses = ["connected", "degraded", "disconnected", "not-configured"] as const;
  for (const s of statuses) {
    assert.equal(bucketOf(s), HEALTH_BUCKET[s], s);
  }
});

test("bucketOf gives an inherited name such as constructor, toString or __proto__ the worst bucket", () => {
  assert.equal(bucketOf("constructor"), HEALTH_BUCKET.disconnected);
  assert.equal(bucketOf("toString"), HEALTH_BUCKET.disconnected);
  assert.equal(bucketOf("__proto__"), HEALTH_BUCKET.disconnected);
  // Every other name a plain object inherits is unknown to the table too.
  for (const name of Object.getOwnPropertyNames(Object.prototype)) {
    assert.equal(bucketOf(name), HEALTH_BUCKET.disconnected, name);
  }
});

test("notConnectedWorstFirst ranks an inherited name with the worst bucket, ahead of degraded", () => {
  const list = [row("t", "toString"), row("g", "degraded"), row("d", "disconnected")];
  const order = notConnectedWorstFirst(list).map((i) => i.status);
  // "toString" and "disconnected" share the DOWN rank, so either may come first; "degraded" is last.
  assert.deepEqual(order.slice(0, 2).sort(), ["disconnected", "toString"]);
  assert.deepEqual(order.slice(2), ["degraded"]);
});

test("notConnectedWorstFirst moves an inherited name listed after degraded ahead of it", () => {
  const list = [row("g", "degraded"), row("t", "toString"), row("d", "disconnected")];
  const order = notConnectedWorstFirst(list).map((i) => i.status);
  assert.deepEqual(order.slice(0, 2).sort(), ["disconnected", "toString"]);
  assert.deepEqual(order.slice(2), ["degraded"]);
});

test("countByStatus counts exactly the integrations in that status", () => {
  const list = [row("a", "connected"), row("b", "connected"), row("c", "degraded")];
  assert.equal(countByStatus(list, "connected"), 2);
  assert.equal(countByStatus(list, "degraded"), 1);
  assert.equal(countByStatus(list, "disconnected"), 0);
  assert.equal(countByStatus([], "connected"), 0);
});

test("topConnectedBySignals keeps connected rows with signals, busiest first, at most six", () => {
  const list = [
    row("idle", "connected", 0),
    row("down", "disconnected", 99),
    ...[1, 2, 3, 4, 5, 6, 7].map((n) => row(`c${n}`, "connected", n * 10)),
  ];
  const top = topConnectedBySignals(list);
  assert.deepEqual(top.map((i) => i.id), ["c7", "c6", "c5", "c4", "c3", "c2"]);
  assert.deepEqual(topConnectedBySignals(list, 2).map((i) => i.id), ["c7", "c6"]);
  assert.deepEqual(topConnectedBySignals([]), []);
});

test("topConnectedBySignals does not reorder the list it is given", () => {
  const list = [row("a", "connected", 1), row("b", "connected", 5)];
  topConnectedBySignals(list);
  assert.deepEqual(list.map((i) => i.id), ["a", "b"]);
});

test("notConnectedWorstFirst orders disconnected, degraded, not-configured and drops connected", () => {
  const list = [row("nc", "not-configured"), row("ok", "connected"), row("dg", "degraded"), row("dn", "disconnected")];
  assert.deepEqual(notConnectedWorstFirst(list).map((i) => i.id), ["dn", "dg", "nc"]);
});

test("notConnectedView is null when everything is connected", () => {
  assert.equal(notConnectedView([row("a", "connected")]), null);
  assert.equal(notConnectedView([]), null);
});

test("notConnectedView shows the first three worst-first and counts the rest", () => {
  const list = [
    row("n1", "not-configured"), row("n2", "not-configured"), row("g1", "degraded"),
    row("d1", "disconnected"), row("d2", "disconnected"),
  ];
  const view = notConnectedView(list);
  assert.ok(view);
  assert.deepEqual(view.shown.map((i) => i.id), ["d1", "d2", "g1"]);
  assert.equal(view.more, 2);
  const exactly3 = notConnectedView(list.slice(0, 3));
  assert.ok(exactly3);
  assert.equal(exactly3.shown.length, 3);
  assert.equal(exactly3.more, 0);
});

test("an unknown status is listed as not connected, in the DOWN rank, though no tile counts it", () => {
  const list = [row("x", "error"), row("a", "connected")];
  assert.deepEqual(notConnectedWorstFirst(list).map((i) => i.id), ["x"]);
  assert.equal((Object.keys(HEALTH_BUCKET) as string[]).reduce((n, s) => n + countByStatus(list, s), 0), 1);
});

test("staleSignals keeps every status except nominal", () => {
  const signals = [{ status: "nominal" }, { status: "stale" }, { status: "unknown" }, { status: "non_compliant" }];
  assert.deepEqual(staleSignals(signals).map((s) => s.status), ["stale", "unknown", "non_compliant"]);
  assert.deepEqual(staleSignals(undefined), []);
});

test("staleSignalsShown lists at most three and noStaleSignals reports an empty card", () => {
  const four = ["a", "b", "c", "d"].map(() => ({ status: "stale" }));
  assert.equal(staleSignalsShown(four).length, 3);
  assert.equal(staleSignalsShown(four, 2).length, 2);
  assert.equal(noStaleSignals(four), false);
  assert.equal(noStaleSignals([{ status: "nominal" }]), true);
  assert.equal(noStaleSignals(undefined), true);
});
