// node --test artifacts/signalgrid-app/src/lib/signalSearch.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderPage } from "./render-page.ts";
import { filterSignalsByDevice } from "./signalSearch.ts";

type Row = { id: string; deviceId?: unknown; signalType?: string; platform?: string };

const ROWS: Row[] = [
  { id: "3", deviceId: "iPad-Ward-07", signalType: "identity", platform: "ios" },
  { id: "1", deviceId: "zebra-tc52-01", signalType: "device-posture", platform: "android" },
  { id: "2", deviceId: "IPAD-ward-12", signalType: "device-posture", platform: "ios" },
];
const ids = (rows: Row[]) => rows.map((row) => row.id);

test("a full device ID finds its row", () => {
  assert.deepEqual(ids(filterSignalsByDevice(ROWS, "zebra-tc52-01")), ["1"]);
});

test("part of a device ID, in any case, finds every match in the order given", () => {
  assert.deepEqual(ids(filterSignalsByDevice(ROWS, "ward")), ["3", "2"]);
  assert.deepEqual(ids(filterSignalsByDevice(ROWS, "iPaD-wArD")), ["3", "2"]);
});

test("space around the query is ignored", () => {
  assert.deepEqual(ids(filterSignalsByDevice(ROWS, "  tc52\t")), ["1"]);
});

test("a blank or cleared query keeps every row", () => {
  assert.deepEqual(filterSignalsByDevice(ROWS, ""), ROWS);
  assert.deepEqual(filterSignalsByDevice(ROWS, " \t "), ROWS);
  const malformed: Row[] = [{ id: "a" }, { id: "b", deviceId: null }];
  assert.deepEqual(filterSignalsByDevice(malformed, ""), malformed);
});

test("a query that no device ID contains finds nothing", () => {
  assert.deepEqual(filterSignalsByDevice(ROWS, "pixel"), []);
});

test("characters with a meaning in a pattern are taken literally", () => {
  const rows: Row[] = [{ id: "a", deviceId: "dock.1[a]*" }, { id: "b", deviceId: "dockx1a" }];
  assert.deepEqual(ids(filterSignalsByDevice(rows, "k.1")), ["a"]);
  assert.deepEqual(ids(filterSignalsByDevice(rows, "[a]*")), ["a"]);
  assert.deepEqual(filterSignalsByDevice(rows, ".*"), []);
  assert.deepEqual(filterSignalsByDevice(rows, "("), []);
});

test("only the device ID is searched", () => {
  assert.deepEqual(filterSignalsByDevice(ROWS, "android"), []);
  assert.deepEqual(filterSignalsByDevice(ROWS, "identity"), []);
});

test("a device ID that is not text never matches a query", () => {
  const rows: Row[] = [
    { id: "a" },
    { id: "b", deviceId: null },
    { id: "c", deviceId: 42 },
    { id: "d", deviceId: { toString: () => "42" } },
    { id: "e", deviceId: ["42"] },
    { id: "f", deviceId: "42" },
  ];
  assert.deepEqual(ids(filterSignalsByDevice(rows, "42")), ["f"]);
  assert.deepEqual(filterSignalsByDevice(rows, "undefined"), []);
  assert.deepEqual(filterSignalsByDevice(rows, "null"), []);
});

test("an empty feed stays empty", () => {
  assert.deepEqual(filterSignalsByDevice([], ""), []);
  assert.deepEqual(filterSignalsByDevice([], "ward"), []);
});

test("rows of one signal type are searched on their own", () => {
  const posture = ROWS.filter((row) => row.signalType === "device-posture");
  assert.deepEqual(ids(filterSignalsByDevice(posture, "ward")), ["2"]);
});

test("the rows given are not changed", () => {
  const rows = Object.freeze(ROWS.map((row) => Object.freeze({ ...row }))) as Row[];
  const before = structuredClone(rows);
  assert.equal(filterSignalsByDevice(rows, "ward")[0], rows[0]);
  assert.notEqual(filterSignalsByDevice(rows, ""), rows);
  assert.deepEqual(rows, before);
});

// The page. `renderPage` cannot type, so the last test reads the page's source instead.
const PAGE = "signals/SignalList.tsx";
const signal = (id: string, deviceId: string) => ({
  id, deviceId, signalType: "identity", platform: "ios", status: "nominal", value: {}, receivedAt: "2026-01-01T00:00:00Z",
});
const drawFeed = (signals: unknown[]) =>
  renderPage(PAGE, (client) => void client.setQueryData(["/api/signals/latest", { limit: 100, signalType: undefined }], { signals }));

test("the page has a labelled device search, and shows every row before anything is typed", async () => {
  const html = await drawFeed([signal("1", "ipad-07"), signal("2", "zebra-01")]);
  const input = html.match(/<input[^>]*>/)?.[0] ?? "";
  assert.match(input, /type="search"/);
  assert.match(input, /placeholder="Search by device ID"/);
  const id = input.match(/ id="([^"]+)"/)?.[1];
  assert.match(html, new RegExp(`<label[^>]* for="${id}"[^>]*>Search devices</label>`));
  assert.match(html, /Searches the loaded signals \(up to 100\)\./);
  assert.match(html, /2 SIGNALS/);
  assert.doesNotMatch(html, /2 OF 2|No signals match/);
  assert.match(html, />ipad-07</);
  assert.match(html, />zebra-01</);
});

test("the page still says that an empty feed is empty", async () => {
  const html = await drawFeed([]);
  assert.match(html, /No signals found\./);
  assert.doesNotMatch(html, /No signals match/);
});

test("the page draws the rows that the search keeps, and says when it keeps none", () => {
  const source = readFileSync(new URL(`../pages/${PAGE}`, import.meta.url), "utf8");
  assert.match(source, /shownSignals = filterSignalsByDevice\(loadedSignals, deviceQuery\)/);
  assert.match(source, /shownSignals\.map\(/);
  assert.match(source, /loadedSignals\.length > 0 && shownSignals\.length === 0 \?[\s\S]{0,200}No signals match this device search\./);
});
