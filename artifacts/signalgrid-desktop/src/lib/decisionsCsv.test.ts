// cd artifacts/signalgrid-desktop && node --test src/lib/decisionsCsv.test.ts
// Node strips the module's type annotations itself; the explicit ".ts" specifier
// below is what lets it resolve the module without the bundler.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decisionsToCsv, type DecisionCsvRow } from "./decisionsCsv.ts";

const HEADER = "id,identity,device,workflow,outcome,latency_ms,evaluated_at";

const row = (over: Partial<DecisionCsvRow> = {}): DecisionCsvRow => ({
  id: "dec-1",
  identityId: "id-1",
  deviceId: "dev-1",
  workflowId: "wf-1",
  outcome: "allow",
  latencyMs: 12,
  evaluatedAt: "2026-12-05T10:00:00.000Z",
  ...over,
});

// The whole file is compared, not a split line, so a value holding a line break is checked too.
const expectRow = (over: Partial<DecisionCsvRow>, line: string) =>
  assert.equal(decisionsToCsv([row(over)]), `${HEADER}\n${line}`);

test("plain values are written unquoted, one row per decision under the header", () => {
  assert.equal(
    decisionsToCsv([row(), row({ id: "dec-2", outcome: "deny", latencyMs: 0 })]),
    [
      HEADER,
      "dec-1,id-1,dev-1,wf-1,allow,12,2026-12-05T10:00:00.000Z",
      "dec-2,id-1,dev-1,wf-1,deny,0,2026-12-05T10:00:00.000Z",
    ].join("\n"),
  );
});

test("no decisions yields only the header", () => {
  assert.equal(decisionsToCsv([]), HEADER);
});

test("a value holding a comma is quoted", () => {
  expectRow({ identityId: "a,b" }, 'dec-1,"a,b",dev-1,wf-1,allow,12,2026-12-05T10:00:00.000Z');
});

test("a value holding a double quote is quoted and every inner quote is doubled", () => {
  expectRow({ workflowId: 'say "hi"' }, 'dec-1,id-1,dev-1,"say ""hi""",allow,12,2026-12-05T10:00:00.000Z');
});

test("a value holding a line feed is quoted", () => {
  expectRow({ deviceId: "dev\n1" }, 'dec-1,id-1,"dev\n1",wf-1,allow,12,2026-12-05T10:00:00.000Z');
});

test("a value holding a carriage return is quoted", () => {
  expectRow({ deviceId: "dev\r1" }, 'dec-1,id-1,"dev\r1",wf-1,allow,12,2026-12-05T10:00:00.000Z');
});

test("null is an empty field, not the text null", () => {
  expectRow({ deviceId: null as never }, "dec-1,id-1,,wf-1,allow,12,2026-12-05T10:00:00.000Z");
});

test("undefined is an empty field, not the text undefined", () => {
  expectRow({ latencyMs: undefined as never }, "dec-1,id-1,dev-1,wf-1,allow,,2026-12-05T10:00:00.000Z");
});
