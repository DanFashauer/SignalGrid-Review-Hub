import { after, test } from "node:test";
import assert from "node:assert/strict";

// Pins the /cp/v1 client outside Vite. Plain Node has no `import.meta.env`, so
// control-plane.ts must read VITE_API_BASE_URL with optional chaining; without it
// the dynamic import below throws a TypeError. With no base URL, request paths stay
// relative ("/api/cp/v1/..."). fetch is stubbed before the import, so no request
// ever reaches the network.

const calls: string[] = [];
const okResponse = () => ({ ok: true, json: async () => ({ tenants: [{ id: "t1" }] }) });
let respond: () => unknown = okResponse;

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: unknown) => {
  calls.push(String(input));
  return respond();
}) as unknown as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

const { controlPlane, VERTICAL_LABEL } = await import("./control-plane.ts");

const lastUrl = () => calls[calls.length - 1];

test("VERTICAL_LABEL maps every vertical to its display label", () => {
  assert.deepEqual(VERTICAL_LABEL, {
    healthcare: "Healthcare",
    warehouse: "Warehouse",
    global_fleet: "Global fleet",
    retail: "Retail",
    industrial: "Industrial",
    data_center: "Data center / NOC",
  });
});

test("tenants() fetches /api/cp/v1/tenants and unwraps the tenants array", async () => {
  assert.deepEqual(await controlPlane.tenants(), [{ id: "t1" }]);
  assert.equal(lastUrl(), "/api/cp/v1/tenants");
});

test("health() encodes the tenant query and omits it when no tenant is given", async () => {
  await controlPlane.health("a b");
  assert.equal(lastUrl(), "/api/cp/v1/health?tenant=a%20b");
  await controlPlane.health();
  assert.equal(lastUrl(), "/api/cp/v1/health");
});

test("sync() encodes the node id as a single path segment", async () => {
  await controlPlane.sync("node/1");
  assert.equal(lastUrl(), "/api/cp/v1/sync/node%2F1");
});

test("a non-ok response rejects with the path and HTTP status", async () => {
  respond = () => ({ ok: false, status: 503 });
  try {
    await assert.rejects(controlPlane.tenants(), { message: "/api/cp/v1/tenants → HTTP 503" });
  } finally {
    respond = okResponse;
  }
});
