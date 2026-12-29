import test from "node:test";
import assert from "node:assert/strict";
import { DECISIONS_CSV_HEADER, decisionsSummaryMessage, decisionsToCsv, filterByOutcome, filterBySearch } from "./decisionsCsv.ts";
import type { V1DecisionRecord } from "./v1.ts";

const rec = (over: Partial<V1DecisionRecord> = {}): V1DecisionRecord =>
  ({
    id: "dec_abcdef123456", tenantId: "t1", identityId: "id-1", deviceId: "dev-1", workflowId: "wf-1", outcome: "allow",
    policyId: "pol-1", policyVersionId: "pv-1", policyVersion: 3, matchedRules: [], reasonCodes: ["A", "B"], signalIds: [],
    evidenceSnapshotId: "snap-1", requestContext: {}, latencyMs: 12, createdAt: "2026-12-05T10:00:00.000Z", reviewStatus: "none",
    reviewable: false, explanation: "", ...over,
  }) as V1DecisionRecord;

test("the header names the ten exported columns in order", () => {
  assert.deepEqual(DECISIONS_CSV_HEADER, ["id", "identityId", "deviceId", "workflowId", "outcome", "reasonCodes", "latencyMs", "createdAt", "policyId", "policyVersion"]);
});

test("decisionsToCsv writes the header then one comma-joined row per decision", () => {
  const csv = decisionsToCsv([rec(), rec({ id: "dec_2", outcome: "deny", reasonCodes: ["X"], latencyMs: 0 })]);
  const lines = csv.split("\n");
  assert.equal(lines.length, 3);
  assert.equal(lines[0], DECISIONS_CSV_HEADER.join(","));
  assert.equal(lines[1], "dec_abcdef123456,id-1,dev-1,wf-1,allow,A|B,12,2026-12-05T10:00:00.000Z,pol-1,3");
  assert.equal(lines[2], "dec_2,id-1,dev-1,wf-1,deny,X,0,2026-12-05T10:00:00.000Z,pol-1,3");
});

test("reason codes are joined with a pipe, and an empty list leaves the cell empty", () => {
  assert.equal(decisionsToCsv([rec({ reasonCodes: ["A", "B", "C"] })]).split("\n")[1].split(",")[5], "A|B|C");
  assert.equal(decisionsToCsv([rec({ reasonCodes: [] })]).split("\n")[1].split(",")[5], "");
});

test("an empty list yields just the header row", () => {
  assert.equal(decisionsToCsv([]), DECISIONS_CSV_HEADER.join(","));
});

// Reads CSV text back by the standard rule (RFC 4180, with the export's LF row breaks). It is strict on
// purpose: a double quote or carriage return outside quotes, text after a closing quote, or an unclosed
// quoted field throws, so a badly quoted export cannot read back as the right shape by luck.
function readCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let i = 0;
  for (;;) {
    let field = "";
    if (text[i] === '"') {
      i++;
      for (;;) {
        if (i >= text.length) throw new Error("unclosed quoted field");
        if (text[i] === '"') {
          if (text[i + 1] !== '"') break;
          i++;
        }
        field += text[i++];
      }
      i++;
      if (i < text.length && text[i] !== "," && text[i] !== "\n") throw new Error(`text after a closing quote at ${i}`);
    } else {
      while (i < text.length && text[i] !== "," && text[i] !== "\n") {
        if (text[i] === '"' || text[i] === "\r") throw new Error(`unquoted ${JSON.stringify(text[i])} at ${i}`);
        field += text[i++];
      }
    }
    row.push(field);
    if (i >= text.length) {
      rows.push(row);
      return rows;
    }
    if (text[i] === "\n") {
      rows.push(row);
      row = [];
    }
    i++;
  }
}

test("the test's CSV reader follows the standard rule and rejects bad quoting", () => {
  assert.deepEqual(readCsv('a,"b,c"\n"d""e",\n"f\ng",h'), [["a", "b,c"], ['d"e', ""], ["f\ng", "h"]]);
  assert.throws(() => readCsv('a"b'), /unquoted/);
  assert.throws(() => readCsv("a\rb"), /unquoted/);
  assert.throws(() => readCsv('"a"b'), /closing quote/);
  assert.throws(() => readCsv('"ab'), /unclosed/);
});

test("a value holding a comma is wrapped in double quotes and its row still reads back as ten fields", () => {
  const csv = decisionsToCsv([rec({ identityId: "a,b" })]);
  assert.equal(csv.split("\n")[1], 'dec_abcdef123456,"a,b",dev-1,wf-1,allow,A|B,12,2026-12-05T10:00:00.000Z,pol-1,3');
  const rows = readCsv(csv);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].length, 10);
  assert.equal(rows[1][1], "a,b");
});

test("a value holding a double quote is wrapped in double quotes and every inner double quote is doubled", () => {
  const csv = decisionsToCsv([rec({ workflowId: 'say "hi"' })]);
  assert.equal(csv.split("\n")[1], 'dec_abcdef123456,id-1,dev-1,"say ""hi""",allow,A|B,12,2026-12-05T10:00:00.000Z,pol-1,3');
  assert.equal(readCsv(csv)[1][3], 'say "hi"');
});

test("a value holding a line feed is wrapped in double quotes and the export still reads back as one header row and one data row", () => {
  const csv = decisionsToCsv([rec({ policyId: "pol\n1" })]);
  assert.equal(csv, `${DECISIONS_CSV_HEADER.join(",")}\ndec_abcdef123456,id-1,dev-1,wf-1,allow,A|B,12,2026-12-05T10:00:00.000Z,"pol\n1",3`);
  const rows = readCsv(csv);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], DECISIONS_CSV_HEADER);
  assert.equal(rows[1].length, 10);
  assert.equal(rows[1][8], "pol\n1");
});

test("a value holding a carriage return is wrapped in double quotes too", () => {
  const csv = decisionsToCsv([rec({ deviceId: "dev\r1" })]);
  assert.equal(csv.split("\n")[1], 'dec_abcdef123456,id-1,"dev\r1",wf-1,allow,A|B,12,2026-12-05T10:00:00.000Z,pol-1,3');
  assert.equal(readCsv(csv)[1][2], "dev\r1");
});

test("reason codes are joined with a pipe first, and the joined text is then quoted like any other value", () => {
  const csv = decisionsToCsv([rec({ reasonCodes: ["A,1", 'B"2'] })]);
  assert.equal(csv.split("\n")[1], 'dec_abcdef123456,id-1,dev-1,wf-1,allow,"A,1|B""2",12,2026-12-05T10:00:00.000Z,pol-1,3');
  assert.equal(readCsv(csv)[1][5], 'A,1|B"2');
});

test("every field reads back to its original text, whatever mix of those characters it holds", () => {
  const d = rec({ id: 'x"', identityId: "a,b", deviceId: "c\r\nd", workflowId: "\n", policyId: '""', reasonCodes: [",", '"'] });
  const rows = readCsv(decisionsToCsv([d, rec()]));
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], DECISIONS_CSV_HEADER);
  assert.deepEqual(rows[1], ['x"', "a,b", "c\r\nd", "\n", "allow", ',|"', "12", "2026-12-05T10:00:00.000Z", '""', "3"]);
  assert.deepEqual(rows[2], ["dec_abcdef123456", "id-1", "dev-1", "wf-1", "allow", "A|B", "12", "2026-12-05T10:00:00.000Z", "pol-1", "3"]);
});

test("a value with no comma, double quote, carriage return or line feed is written exactly as before", () => {
  const csv = decisionsToCsv([rec({ identityId: "o'brien; ops team", workflowId: "wf:1|x\ty" })]);
  assert.equal(csv.split("\n")[1], "dec_abcdef123456,o'brien; ops team,dev-1,wf:1|x\ty,allow,A|B,12,2026-12-05T10:00:00.000Z,pol-1,3");
});

test("a missing value is still written as an empty field, not as the text null or undefined", () => {
  const csv = decisionsToCsv([rec({ deviceId: undefined as never, policyId: null as never })]);
  assert.equal(csv.split("\n")[1], "dec_abcdef123456,id-1,,wf-1,allow,A|B,12,2026-12-05T10:00:00.000Z,,3");
});

test("filterByOutcome keeps everything for all, and only the chosen outcome otherwise", () => {
  const list = [rec({ id: "1" }), rec({ id: "2", outcome: "deny" }), rec({ id: "3", outcome: "step_up" })];
  assert.deepEqual(filterByOutcome(list, "all").map((d) => d.id), ["1", "2", "3"]);
  assert.deepEqual(filterByOutcome(list, "deny").map((d) => d.id), ["2"]);
  assert.deepEqual(filterByOutcome(list, "restrict"), []);
  assert.deepEqual(filterByOutcome(undefined, "all"), []);
});

const searchable = [rec({ id: "1", identityId: "nurse-Ada", deviceId: "ipad-07" }), rec({ id: "2", identityId: "nurse-bo", deviceId: "Scanner-7" }), rec({ id: "3", identityId: "porter-cy", deviceId: "ipad-12" })];
const foundIds = (query: string) => filterBySearch(searchable, query).map((d) => d.id);

test("filterBySearch finds a person by part of the identity id", () => {
  assert.deepEqual(foundIds("nurse"), ["1", "2"]);
  assert.deepEqual(foundIds("porter-cy"), ["3"]);
});

test("filterBySearch finds a device by part of the device id", () => {
  assert.deepEqual(foundIds("ipad"), ["1", "3"]);
  assert.deepEqual(foundIds("ipad-12"), ["3"]);
});

test("filterBySearch ignores case, and spaces around the query", () => {
  assert.deepEqual(foundIds("  NURSE-ADA "), ["1"]);
  assert.deepEqual(foundIds("scanner-7"), ["2"]);
});

test("filterBySearch keeps everything for an empty query or one of only spaces", () => {
  assert.deepEqual(foundIds(""), ["1", "2", "3"]);
  assert.deepEqual(foundIds("   "), ["1", "2", "3"]);
});

test("filterBySearch leaves nothing when no person or device matches, even if another field does", () => {
  assert.deepEqual(foundIds("no-such-id"), []);
  assert.deepEqual(foundIds("wf-1"), []);
});

test("filterBySearch does not throw on a missing id, and still searches the other one", () => {
  const list = [rec({ id: "1", identityId: undefined as never, deviceId: "ipad-07" }), rec({ id: "2", identityId: "nurse-ada", deviceId: null as never })];
  assert.deepEqual(filterBySearch(list, "ipad").map((d) => d.id), ["1"]);
  assert.deepEqual(filterBySearch(list, "ada").map((d) => d.id), ["2"]);
  assert.deepEqual(filterBySearch(list, "undefined"), []);
  assert.deepEqual(filterBySearch(list, "null"), []);
});

test("the summary is empty until the decisions have loaded", () => {
  assert.equal(decisionsSummaryMessage(undefined, []), "");
});

test("the summary counts shown and denied decisions and names the newest record", () => {
  const list = [rec({ id: "dec_zzzzzz123456" }), rec({ id: "dec_2", outcome: "deny" })];
  assert.equal(
    decisionsSummaryMessage(list, list, () => "10:00:00"),
    "2 decisions shown, 1 denied, newest record 123456 at 10:00:00.",
  );
});

test("the summary has no newest record when the filter leaves nothing, and a short id is not padded", () => {
  assert.equal(decisionsSummaryMessage([rec()], [], () => "t"), "0 decisions shown, 0 denied.");
  assert.equal(decisionsSummaryMessage([rec({ id: "abc" })], [rec({ id: "abc" })], () => "t"), "1 decisions shown, 0 denied, newest record abc at t.");
});

test("the default time formatter is the local time of the newest record", () => {
  const d = rec();
  assert.ok(decisionsSummaryMessage([d], [d]).includes(`at ${new Date(d.createdAt).toLocaleTimeString()}.`));
});

test("a missing, null or non-array reasonCodes is an empty field and does not throw (#353)", () => {
  for (const reasonCodes of [undefined, null, "A|B", 7, { 0: "A" }]) {
    const csv = decisionsToCsv([rec({ reasonCodes: reasonCodes as never }), rec({ id: "dec_2" })]);
    const rows = readCsv(csv);
    assert.equal(rows.length, 3, String(reasonCodes));
    assert.equal(rows[1].length, 10);
    assert.equal(rows[1][5], "", String(reasonCodes));
    assert.equal(rows[2][5], "A|B");
  }
});

test("a record still holding [\"A\", \"B\"] writes A|B after the #353 guard", () => {
  assert.equal(decisionsToCsv([rec({ reasonCodes: ["A", "B"] })]).split("\n")[1].split(",")[5], "A|B");
});

test("the default time formatter says unknown time, never Invalid Date, for a missing or invalid createdAt (#353)", () => {
  for (const createdAt of ["", "not a date", undefined as never]) {
    const d = rec({ createdAt });
    const message = decisionsSummaryMessage([d], [d]);
    assert.ok(message.includes("at unknown time."), message);
    assert.ok(!message.includes("Invalid Date"), message);
  }
});
