import test from "node:test";
import assert from "node:assert/strict";
import {
  STATUS_STYLE,
  indexBundleByTenant,
  indexSiteById,
  indexSyncByNode,
  nodesForTenant,
  pct,
  statusStyle,
  syncState,
  verticalLabel,
} from "./fleetView.ts";
import type { EdgeNode, PolicyBundle, Site, SyncPlan } from "./control-plane.ts";

const LABELS = { healthcare: "Healthcare", warehouse: "Warehouse", retail: "Retail" };
const node = (id: string, siteId: string): EdgeNode => ({ id, siteId, coreVersion: "1.0.0", bundleVersion: 3, status: "healthy", lastSyncMinsAgo: 2 });
const site = (id: string, tenantId: string): Site => ({ id, tenantId, name: `site ${id}`, region: "r" });
const plan = (nodeId: string, updateAvailable: boolean): SyncPlan => ({ nodeId, currentBundleVersion: 3, targetBundleVersion: 4, updateAvailable, checksum: "c" });

test("statusStyle returns the style of each known status", () => {
  assert.equal(statusStyle("healthy"), STATUS_STYLE.healthy);
  assert.deepEqual(statusStyle("degraded"), { dot: "bg-amber-400", text: "text-amber-400", label: "DEGRADED" });
  assert.equal(statusStyle("unreachable").label, "UNREACHABLE");
});

test("statusStyle renders an unknown status as UNKNOWN in the unknown tone, keeping the raw value", () => {
  assert.deepEqual(statusStyle("rebooting"), { dot: "bg-gray-500", text: "text-gray-500", label: "UNKNOWN (rebooting)" });
  assert.equal(statusStyle("").label, "UNKNOWN ()");
  assert.deepEqual(statusStyle("offline"), { dot: "bg-gray-500", text: "text-gray-500", label: "UNKNOWN (offline)" });
});

test("statusStyle returns the STATUS_STYLE entry itself for each of the three real statuses", () => {
  assert.deepEqual(Object.keys(STATUS_STYLE), ["healthy", "degraded", "unreachable"]);
  for (const status of ["healthy", "degraded", "unreachable"] as const) {
    assert.equal(statusStyle(status), STATUS_STYLE[status]);
  }
});

test("statusStyle renders an inherited name such as constructor, toString or __proto__ as UNKNOWN, keeping the raw value", () => {
  for (const name of ["constructor", "toString", "__proto__"]) {
    assert.deepEqual(statusStyle(name), { dot: "bg-gray-500", text: "text-gray-500", label: `UNKNOWN (${name})` });
  }
});

test("statusStyle renders every name a plain object inherits as UNKNOWN", () => {
  const inherited = Object.getOwnPropertyNames(Object.prototype);
  for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"]) {
    assert.ok(inherited.includes(name), `expected Object.prototype to carry ${name}`);
  }
  for (const name of inherited) {
    const style = statusStyle(name);
    assert.equal(typeof style.label, "string", `label of ${name}`);
    assert.ok(style.label.startsWith("UNKNOWN ("), `label of ${name}`);
    assert.deepEqual(style, { dot: "bg-gray-500", text: "text-gray-500", label: `UNKNOWN (${name})` });
  }
});

test("verticalLabel maps a known vertical and returns the raw value for an unknown one", () => {
  assert.equal(verticalLabel("healthcare", LABELS), "Healthcare");
  assert.equal(verticalLabel("mining", LABELS), "mining");
  assert.equal(verticalLabel("healthcare", {}), "healthcare");
});

test("pct rounds, and is 0 when the denominator is not positive", () => {
  assert.equal(pct(1, 3), 33);
  assert.equal(pct(2, 3), 67);
  assert.equal(pct(5, 5), 100);
  assert.equal(pct(0, 10), 0);
  assert.equal(pct(5, 0), 0);
  assert.equal(pct(5, -1), 0);
  assert.equal(pct(1, 8), 13);
});

// The Fleet page feeds `pct` counts from a server response that is cast to its type and never
// checked, so at run time either argument can be missing, null, NaN, Infinity or a string. The
// alias only widens the static type so those values can be passed; it is the same function.
const loosePct = pct as (a: unknown, b: unknown) => number;

test("pct is 0 when the first argument is not a finite number", () => {
  for (const a of [undefined, null, NaN, Infinity, -Infinity, "5", "abc"]) {
    const result = loosePct(a, 10);
    assert.equal(result, 0, `pct(${String(a)}, 10)`);
    assert.ok(Number.isFinite(result), `pct(${String(a)}, 10) is finite`);
  }
});

test("pct is 0 when the second argument is not a finite number greater than zero", () => {
  for (const b of [undefined, null, NaN, Infinity, -Infinity, "10", "abc", 0, -1, -10]) {
    const result = loosePct(5, b);
    assert.equal(result, 0, `pct(5, ${String(b)})`);
    assert.ok(Number.isFinite(result), `pct(5, ${String(b)}) is finite`);
  }
});

test("pct keeps its result for two finite numbers with a positive second argument, and does not clamp", () => {
  const cases: Array<[number, number, number]> = [
    [1, 3, 33],
    [2, 3, 67],
    [5, 5, 100],
    [0, 7, 0],
    [12, 10, 120],
  ];
  for (const [a, b, expected] of cases) {
    const result = pct(a, b);
    assert.equal(result, expected, `pct(${a}, ${b})`);
    assert.ok(Number.isFinite(result), `pct(${a}, ${b}) is finite`);
  }
});

test("the index builders key by node id, site id and tenant id", () => {
  const syncs = indexSyncByNode([plan("n1", true), plan("n2", false)]);
  assert.deepEqual([...syncs.keys()], ["n1", "n2"]);
  assert.equal(syncs.get("n1")?.updateAvailable, true);
  const sites = indexSiteById([site("s1", "t1"), site("s2", "t2")]);
  assert.equal(sites.get("s2")?.tenantId, "t2");
  const bundles = indexBundleByTenant([{ tenantId: "t1", version: 7, workflows: [], checksum: "c", signature: "s" } as PolicyBundle]);
  assert.equal(bundles.get("t1")?.version, 7);
});

test("the index builders accept an absent list as empty", () => {
  assert.equal(indexSyncByNode(undefined).size, 0);
  assert.equal(indexSiteById(undefined).size, 0);
  assert.equal(indexBundleByTenant(undefined).size, 0);
});

test("a later duplicate id overwrites an earlier one in an index", () => {
  assert.equal(indexSiteById([site("s1", "t1"), site("s1", "t9")]).get("s1")?.tenantId, "t9");
});

test("nodesForTenant keeps the nodes whose site belongs to the tenant", () => {
  const sites = indexSiteById([site("s1", "t1"), site("s2", "t2"), site("s3", "t1")]);
  const nodes = [node("a", "s1"), node("b", "s2"), node("c", "s3")];
  assert.deepEqual(nodesForTenant(nodes, sites, "t1").map((n) => n.id), ["a", "c"]);
  assert.deepEqual(nodesForTenant(nodes, sites, "t2").map((n) => n.id), ["b"]);
  assert.deepEqual(nodesForTenant(nodes, sites, "t3"), []);
  assert.deepEqual(nodesForTenant([], sites, "t1"), []);
});

test("a node whose site is not known belongs to no tenant", () => {
  const sites = indexSiteById([site("s1", "t1")]);
  assert.deepEqual(nodesForTenant([node("orphan", "gone")], sites, "t1"), []);
});

test("syncState is three-way: an unread plan is not current", () => {
  assert.equal(syncState(undefined), "unread");
  assert.equal(syncState(plan("n", true)), "update");
  assert.equal(syncState(plan("n", false)), "current");
});
