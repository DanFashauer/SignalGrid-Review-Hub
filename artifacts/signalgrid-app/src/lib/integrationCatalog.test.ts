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

// The list is a server response cast to ExtendedIntegration and never checked, so vendor, product or
// category can arrive null, undefined, absent or of another type. The search reads such a field as empty
// text: the row does not match on that field, and the call never throws.
const rawRow = (id: string, fields: Record<string, unknown>): ExtendedIntegration =>
  ({ id, signalTypes: [], status: "connected", lastSync: null, signalsIngested24h: 0, latencyMs: 0, ...fields }) as unknown as ExtendedIntegration;

const NULL_VENDOR = rawRow("5", { vendor: null, product: "Intune", category: "MDM / UEM" });
const UNDEFINED_PRODUCT = rawRow("6", { vendor: "Okta", product: undefined, category: "IGA / IDP" });
const MISSING_CATEGORY = rawRow("7", { vendor: "CrowdStrike", product: "Falcon" });
const ALL_NULL = rawRow("8", { vendor: null, product: null, category: null });
const OTHER_TYPES = rawRow("9", { vendor: 42, product: ["Intune"], category: { name: "SIEM" } });
const MALFORMED = [NULL_VENDOR, UNDEFINED_PRODUCT, MISSING_CATEGORY, ALL_NULL, OTHER_TYPES];

test("a non-empty search does not throw for a null vendor, an undefined product or a missing category", () => {
  assert.equal(NULL_VENDOR.vendor, null);
  assert.equal(Object.hasOwn(UNDEFINED_PRODUCT, "product"), true);
  assert.equal(UNDEFINED_PRODUCT.product, undefined);
  assert.equal(Object.hasOwn(MISSING_CATEGORY, "category"), false);
  for (const row of MALFORMED) {
    for (const search of ["a", "okta", "Intune", "MDM / UEM", "zzz"]) {
      assert.doesNotThrow(() => filterIntegrations([row], search, "all"), `row ${row.id}, search ${search}`);
      assert.doesNotThrow(() => filterIntegrations([row], search, "MDM / UEM"), `row ${row.id}, search ${search}, tab MDM / UEM`);
    }
  }
});

test("a null vendor gives no vendor match while the product and category still match", () => {
  assert.deepEqual(filterIntegrations([NULL_VENDOR], "intune", "all").map((i) => i.id), ["5"]);
  assert.deepEqual(filterIntegrations([NULL_VENDOR], "okta", "all"), []);
  assert.deepEqual(filterIntegrations([NULL_VENDOR], "uem", "all").map((i) => i.id), ["5"]);
  assert.deepEqual(filterIntegrations([NULL_VENDOR], "null", "all"), []);
});

test("an undefined product or a missing category gives no match on that field while the others still match", () => {
  assert.deepEqual(filterIntegrations([UNDEFINED_PRODUCT], "okta", "all").map((i) => i.id), ["6"]);
  assert.deepEqual(filterIntegrations([UNDEFINED_PRODUCT], "idp", "all").map((i) => i.id), ["6"]);
  assert.deepEqual(filterIntegrations([UNDEFINED_PRODUCT], "undefined", "all"), []);
  assert.deepEqual(filterIntegrations([MISSING_CATEGORY], "falcon", "all").map((i) => i.id), ["7"]);
  assert.deepEqual(filterIntegrations([MISSING_CATEGORY], "CROWD", "all").map((i) => i.id), ["7"]);
  assert.deepEqual(filterIntegrations([MISSING_CATEGORY], "undefined", "all"), []);
  assert.deepEqual(filterIntegrations([MISSING_CATEGORY], "falcon", "EDR / XDR"), []);
});

test("a row with vendor, product and category all null is kept by an empty search on the all tab and by no other search", () => {
  assert.deepEqual(filterIntegrations([ALL_NULL], "", "all").map((i) => i.id), ["8"]);
  assert.deepEqual(filterIntegrations([...LIST, ALL_NULL], "", "all").map((i) => i.id), ["1", "2", "3", "4", "8"]);
  assert.deepEqual(filterIntegrations([ALL_NULL], "", "MDM / UEM"), []);
  const searches = ["okta", "Intune", "MDM / UEM", "null", "undefined", "  "];
  for (let c = 0x20; c <= 0x7e; c++) searches.push(String.fromCharCode(c));
  for (const search of searches) {
    assert.deepEqual(filterIntegrations([ALL_NULL], search, "all"), [], JSON.stringify(search));
  }
});

test("a number, an array or an object in a searched field also reads as empty text", () => {
  assert.deepEqual(filterIntegrations([OTHER_TYPES], "", "all").map((i) => i.id), ["9"]);
  for (const search of ["42", "intune", "siem", "object", "["]) {
    assert.deepEqual(filterIntegrations([OTHER_TYPES], search, "all"), [], search);
  }
});

test("malformed rows leave the results for well-formed rows unchanged", () => {
  const mixed = [...LIST, ...MALFORMED];
  assert.deepEqual(filterIntegrations(mixed, "", "all").map((i) => i.id), ["1", "2", "3", "4", "5", "6", "7", "8", "9"]);
  assert.deepEqual(filterIntegrations(mixed, "InTuNe", "all").map((i) => i.id), ["3", "5"]);
  assert.deepEqual(filterIntegrations(mixed, "mdm", "all").map((i) => i.id), ["2", "3", "5"]);
  assert.deepEqual(filterIntegrations(mixed, "", "MDM / UEM").map((i) => i.id), ["2", "3", "5"]);
  assert.deepEqual(filterIntegrations(mixed, "okta", "IGA / IDP").map((i) => i.id), ["1", "6"]);
  assert.deepEqual(filterIntegrations(mixed, "zzz", "all"), []);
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
