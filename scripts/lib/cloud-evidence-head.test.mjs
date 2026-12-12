// The cloud-evidence job must bind the MR's "Cloud gate evidence" line to the exact head the pipeline runs on.
// Before this check existed the rules only regex-matched the line, so a push after the evidence was written still
// skipped the Mac validation jobs: stale evidence loosened the answer (golden rule 2).
import assert from "node:assert/strict";
import { test } from "node:test";
import { evidenceVerdict } from "../check-cloud-evidence-head.mjs";

const H = "a".repeat(40), G = "b".repeat(40);
const line = (h) => `Cloud gate evidence: head ${h} | preflight exit 0 | verify:breadth exit 0\n\nbody`;

test("evidence for the running head passes", () => {
  assert.equal(evidenceVerdict({ description: line(H), commitSha: H }).ok, true);
});
test("merged-results pipelines compare the source-branch sha, not the merge commit", () => {
  assert.equal(evidenceVerdict({ description: line(H), commitSha: G, sourceSha: H }).ok, true);
});
test("evidence for an older head fails", () => {
  const v = evidenceVerdict({ description: line(G), commitSha: H });
  assert.equal(v.ok, false); assert.match(v.reason, /stale/);
});
test("no evidence line fails", () => {
  assert.equal(evidenceVerdict({ description: "no line", commitSha: H }).ok, false);
});
test("two evidence lines naming different heads fail", () => {
  assert.equal(evidenceVerdict({ description: line(G) + "\n" + line(H), commitSha: H }).ok, false);
});
test("a missing or malformed commit sha fails", () => {
  assert.equal(evidenceVerdict({ description: line(H), commitSha: "" }).ok, false);
  assert.equal(evidenceVerdict({ description: line(H), commitSha: "abc" }).ok, false);
});
test("a non-zero exit in the line fails", () => {
  assert.equal(evidenceVerdict({ description: line(H).replace("preflight exit 0", "preflight exit 1"), commitSha: H }).ok, false);
});
