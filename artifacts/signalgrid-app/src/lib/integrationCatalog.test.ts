import test from "node:test";
import assert from "node:assert/strict";
import {
  CATEGORY_ORDER,
  CATEGORY_OWNER_TEAM,
  SIGNAL_TYPE_COLORS,
  SIGNAL_TYPE_FALLBACK_COLOR,
  filterIntegrations,
  groupByCategory,
  latencyClass,
  signalTypeColor,
  statusTotals,
  type ExtendedIntegration,
} from "./integrationCatalog.ts";

const item = (id: string, vendor: string, product: string, category: string, status = "connected"): ExtendedIntegration => ({
  id, vendor, product, category, signalTypes: [], status, lastSync: null, signalsIngested24h: 0, latencyMs: 0,
});

const LIST = [
  item("1", "Okta", "Identity Cloud", "IGA / IDP"),
  item("2", "Jamf", "Pro", "MDM / UEM", "degraded"),
  item("3", "Microsoft", "Intune", "MDM / UEM"),
  item("4", "Splunk", "Enterprise", "SIEM", "disconnected"),
];

test("CATEGORY_ORDER has sixteen categories and each has an owner team", () => {
  assert.equal(CATEGORY_ORDER.length, 16);
  assert.equal(new Set(CATEGORY_ORDER).size, 16);
  for (const c of CATEGORY_ORDER) {
    assert.equal(typeof CATEGORY_OWNER_TEAM[c], "string", c);
  }
});

test("an empty search and the all tab keep everything", () => {
  assert.deepEqual(filterIntegrations(LIST, "", "all").map((i) => i.id), ["1", "2", "3", "4"]);
  assert.deepEqual(filterIntegrations([], "", "all"), []);
});

test("search is case-insensitive over vendor, product and category", () => {
  assert.deepEqual(filterIntegrations(LIST, "OKTA", "all").map((i) => i.id), ["1"]);
  assert.deepEqual(filterIntegrations(LIST, "intune", "all").map((i) => i.id), ["3"]);
  assert.deepEqual(filterIntegrations(LIST, "mdm", "all").map((i) => i.id), ["2", "3"]);
  assert.deepEqual(filterIntegrations(LIST, "zzz", "all"), []);
});

test("search is a plain substring match, not a pattern", () => {
  assert.deepEqual(filterIntegrations(LIST, ".*", "all"), []);
  assert.deepEqual(filterIntegrations(LIST, "(", "all"), []);
  assert.deepEqual(filterIntegrations(LIST, "IGA / IDP", "all").map((i) => i.id), ["1"]);
});

test("the category tab narrows by exact category and combines with the search", () => {
  assert.deepEqual(filterIntegrations(LIST, "", "MDM / UEM").map((i) => i.id), ["2", "3"]);
  assert.deepEqual(filterIntegrations(LIST, "jamf", "MDM / UEM").map((i) => i.id), ["2"]);
  assert.deepEqual(filterIntegrations(LIST, "okta", "MDM / UEM"), []);
});

test("groupByCategory follows CATEGORY_ORDER, omits empty categories and keeps item order", () => {
  const grouped = groupByCategory(LIST, CATEGORY_ORDER);
  assert.deepEqual(Object.keys(grouped), ["IGA / IDP", "MDM / UEM", "SIEM"]);
  assert.deepEqual(grouped["MDM / UEM"].map((i) => i.id), ["2", "3"]);
  assert.deepEqual(groupByCategory([], CATEGORY_ORDER), {});
});

test("groupByCategory honours a custom order", () => {
  assert.deepEqual(Object.keys(groupByCategory(LIST, ["SIEM", "IGA / IDP"])), ["SIEM", "IGA / IDP"]);
});

test("statusTotals counts connected and degraded", () => {
  assert.deepEqual(statusTotals(LIST), { totalConnected: 2, totalDegraded: 1 });
  assert.deepEqual(statusTotals([]), { totalConnected: 0, totalDegraded: 0 });
});

test("signalTypeColor returns the mapped class for a known type and the fallback otherwise", () => {
  assert.equal(signalTypeColor("identity"), SIGNAL_TYPE_COLORS["identity"]);
  assert.equal(signalTypeColor("physical-access"), "text-orange-400 bg-orange-400/10 border-orange-400/20");
  assert.equal(signalTypeColor("no-such-type"), SIGNAL_TYPE_FALLBACK_COLOR);
  assert.equal(SIGNAL_TYPE_FALLBACK_COLOR, "text-muted-foreground bg-muted/20 border-border");
});

test("signalTypeColor returns the own value for each of the six SIGNAL_TYPE_COLORS keys", () => {
  assert.deepEqual(Object.keys(SIGNAL_TYPE_COLORS), [
    "identity",
    "device-posture",
    "session-context",
    "operational-signals",
    "network-posture",
    "physical-access",
  ]);
  for (const [key, value] of Object.entries(SIGNAL_TYPE_COLORS)) {
    assert.equal(signalTypeColor(key), value, key);
  }
});

test("signalTypeColor gives the fallback for an unknown or empty signal type", () => {
  assert.equal(signalTypeColor("unknown-type"), SIGNAL_TYPE_FALLBACK_COLOR);
  assert.equal(signalTypeColor(""), SIGNAL_TYPE_FALLBACK_COLOR);
});

// An index read on a plain object also reaches Object.prototype, so only own entries may count.
test("signalTypeColor gives the fallback for an inherited name such as constructor, toString or __proto__", () => {
  assert.equal(signalTypeColor("constructor"), SIGNAL_TYPE_FALLBACK_COLOR);
  assert.equal(signalTypeColor("toString"), SIGNAL_TYPE_FALLBACK_COLOR);
  assert.equal(signalTypeColor("__proto__"), SIGNAL_TYPE_FALLBACK_COLOR);
});

test("signalTypeColor returns a string, the fallback, for every name a plain object inherits", () => {
  const inherited = Object.getOwnPropertyNames(Object.prototype);
  for (const name of ["constructor", "toString", "valueOf", "hasOwnProperty"]) {
    assert.ok(inherited.includes(name), name);
  }
  for (const name of inherited) {
    assert.equal(typeof signalTypeColor(name), "string", name);
    assert.equal(signalTypeColor(name), SIGNAL_TYPE_FALLBACK_COLOR, name);
  }
});

test("latencyClass is amber only above one second", () => {
  assert.equal(latencyClass(1000), "");
  assert.equal(latencyClass(1001), "text-amber-400");
  assert.equal(latencyClass(0), "");
});
