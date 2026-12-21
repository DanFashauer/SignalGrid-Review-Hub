import test from "node:test";
import assert from "node:assert/strict";
import { routeOwnersFor } from "./route-owner.ts";

test("names every object inherits are never classified", () => {
  const inherited = ["constructor", "toString", "__proto__", "hasOwnProperty"];
  const got = routeOwnersFor(inherited);
  assert.deepEqual(got.owners, []);
  assert.deepEqual(got.unclassified, inherited);
});

test("a table code still routes to its owner, and an unknown one stays unclassified", () => {
  const got = routeOwnersFor(["IDENTITY_DISABLED", "IDENTITY_STATE_UNKNOWN", "NOPE"]);
  assert.equal(got.owners.length, 1);
  assert.equal(got.owners[0].id, "identity_platform_owner");
  assert.equal(got.owners[0].label, "Identity platform");
  assert.deepEqual(got.unclassified, ["NOPE"]);
});

test("inherited names mixed with real codes leave only the real owner", () => {
  const got = routeOwnersFor(["constructor", "IDENTITY_DISABLED", "__proto__", "NOPE"]);
  assert.deepEqual(got.owners.map((o) => o.id), ["identity_platform_owner"]);
  assert.deepEqual(got.unclassified, ["constructor", "__proto__", "NOPE"]);
});
