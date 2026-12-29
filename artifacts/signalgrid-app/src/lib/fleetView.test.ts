import test from "node:test";
import assert from "node:assert/strict";
import type { QueryClient } from "@tanstack/react-query";
import {
  STATUS_STYLE,
  indexBundleByTenant,
  indexSiteById,
  indexSyncByNode,
  nodeNeedsAttention,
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

const withStatus = (id: string, status: string): EdgeNode => ({ ...node(id, "s1"), status: status as EdgeNode["status"] });

test("nodeNeedsAttention leaves out only a node that is known healthy and known current", () => {
  assert.equal(nodeNeedsAttention(withStatus("n", "healthy"), plan("n", false)), false);
  for (const status of ["degraded", "unreachable", "rebooting", ""]) {
    assert.equal(nodeNeedsAttention(withStatus("n", status), plan("n", false)), true, `status "${status}"`);
  }
  assert.equal(nodeNeedsAttention(withStatus("n", "healthy"), plan("n", true)), true, "an update is waiting");
  assert.equal(nodeNeedsAttention(withStatus("n", "healthy"), undefined), true, "the plan was not read");
});

test("nodeNeedsAttention has no age limit: an old sync alone does not list a node", () => {
  assert.equal(nodeNeedsAttention({ ...withStatus("n", "healthy"), lastSyncMinsAgo: 100_000 }, plan("n", false)), false);
});

// ── The page itself, drawn to HTML with no browser and no API ──
const NONE_NEED = "No edge nodes need attention.";
const NO_NODES = "No edge nodes<";
const LOADING = "Loading edge nodes";
const NOT_LOADED = "Edge nodes could not be loaded.";
const down = () => Promise.reject(new Error("down"));
const TENANTS = [{ id: "t1", name: "Tenant one", vertical: "healthcare", tier: "standard" }];
const HEALTHY = [withStatus("ok-1", "healthy"), withStatus("ok-2", "healthy")];
const CURRENT = HEALTHY.map((n) => plan(n.id, false));

async function drawFleet(prepare: (client: QueryClient) => void | Promise<void>) {
  const { renderPage } = await import("./render-page.ts");
  const html = await renderPage("Fleet.tsx", async (client) => {
    client.setQueryData(["cp-tenants"], TENANTS);
    client.setQueryData(["cp-sites"], [site("s1", "t1")]);
    await prepare(client);
  });
  const rows = [...html.matchAll(/<tr class="hover:bg-muted\/20"><td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1]);
  return { html: html.replaceAll("<!-- -->", ""), rows };
}
const loaded = (nodes: EdgeNode[], plans?: SyncPlan[]) => (client: QueryClient) => {
  client.setQueryData(["cp-nodes"], nodes);
  if (plans) client.setQueryData(["cp-sync", nodes.map((n) => n.id).join(",")], plans);
};

test("Fleet shows only nodes needing attention", async () => {
  const nodes = [
    withStatus("ok-1", "healthy"), withStatus("unread-1", "healthy"), withStatus("down-1", "unreachable"),
    withStatus("ok-2", "healthy"), withStatus("update-1", "healthy"), withStatus("odd-1", "rebooting"), withStatus("slow-1", "degraded"),
  ];
  const plans = nodes.filter((n) => n.id !== "unread-1").map((n) => plan(n.id, n.id === "update-1"));
  const { html, rows } = await drawFleet(loaded(nodes, plans));
  assert.deepEqual(rows, ["unread-1", "down-1", "update-1", "odd-1", "slow-1"], "the rows, in the order of the list");
  assert.ok(html.includes("Edge nodes needing attention"), "the title of the card");
  assert.ok(html.includes("v3 · target unread"), "an unread plan still says so");
  assert.ok(html.includes("v3 → v4"), "a waiting update still says so");
  assert.ok(html.includes("UNKNOWN (rebooting)"));
  for (const text of [NONE_NEED, NO_NODES, LOADING, NOT_LOADED]) assert.ok(!html.includes(text), text);
});

test("Fleet: nodes that are all healthy and current give their own message, not the one for an empty list", async () => {
  const { html, rows } = await drawFleet(loaded(HEALTHY, CURRENT));
  assert.deepEqual(rows, []);
  assert.ok(html.includes(NONE_NEED));
  assert.ok(!html.includes(NO_NODES));
});

test("Fleet: a tenant with no nodes still says that there are none", async () => {
  const { html } = await drawFleet(loaded([]));
  assert.ok(html.includes(NO_NODES));
  assert.ok(!html.includes(NONE_NEED));
});

test("Fleet: nodes still loading are not reported as fine", async () => {
  const { html } = await drawFleet(() => {});
  assert.ok(html.includes(LOADING));
  assert.ok(!html.includes(NONE_NEED) && !html.includes(NO_NODES));
});

test("Fleet: a failed read of the nodes, first or repeated, is not reported as fine", async () => {
  const first = await drawFleet((client) => client.prefetchQuery({ queryKey: ["cp-nodes"], queryFn: down }));
  const again = await drawFleet(async (client) => {
    loaded(HEALTHY, CURRENT)(client);
    await client.prefetchQuery({ queryKey: ["cp-nodes"], queryFn: down });
  });
  for (const { html } of [first, again]) {
    assert.ok(html.includes(NOT_LOADED));
    assert.ok(!html.includes(NONE_NEED) && !html.includes(NO_NODES));
  }
});

test("Fleet: when the sync plans cannot be read, every node stays listed and the page says why", async () => {
  const { html, rows } = await drawFleet(async (client) => {
    loaded(HEALTHY)(client);
    await client.prefetchQuery({ queryKey: ["cp-sync", "ok-1,ok-2"], queryFn: down });
  });
  assert.deepEqual(rows, ["ok-1", "ok-2"]);
  assert.ok(html.includes("Sync plans unreadable"));
  assert.ok(!html.includes(NONE_NEED));
});
