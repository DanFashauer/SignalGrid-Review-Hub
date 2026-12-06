import test from "node:test";
import assert from "node:assert/strict";
import { DECISIONS_CSV_HEADER, decisionsSummaryMessage, decisionsToCsv, filterByOutcome } from "./decisionsCsv.ts";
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

test("filterByOutcome keeps everything for all, and only the chosen outcome otherwise", () => {
  const list = [rec({ id: "1" }), rec({ id: "2", outcome: "deny" }), rec({ id: "3", outcome: "step_up" })];
  assert.deepEqual(filterByOutcome(list, "all").map((d) => d.id), ["1", "2", "3"]);
  assert.deepEqual(filterByOutcome(list, "deny").map((d) => d.id), ["2"]);
  assert.deepEqual(filterByOutcome(list, "restrict"), []);
  assert.deepEqual(filterByOutcome(undefined, "all"), []);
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
