// The cloud-evidence job must bind the MR's "Cloud gate evidence" line to the exact head the pipeline runs on.
// Before this check existed the rules only regex-matched the line, so a push after the evidence was written still
// skipped the Mac validation jobs: stale evidence loosened the answer (golden rule 2).
import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { scratchGitOk } from "./scratch-git.mjs";
import { evidenceVerdict } from "../check-cloud-evidence-head.mjs";

const H = "a".repeat(40), G = "b".repeat(40);
const line = (h) => `Cloud gate evidence: head ${h} | preflight exit 0 | verify:breadth exit 0\n\nbody`;

test("evidence for the running head passes", () => {
  assert.equal(evidenceVerdict({ description: line(H), commitSha: H, checkoutSha: H }).ok, true);
});
test("merged-results pipelines compare the source-branch sha, not the merge commit", () => {
  assert.equal(evidenceVerdict({ description: line(H), commitSha: G, sourceSha: H, checkoutSha: G }).ok, true);
});
test("evidence for an older head fails", () => {
  const v = evidenceVerdict({ description: line(G), commitSha: H, checkoutSha: H });
  assert.equal(v.ok, false); assert.match(v.reason, /stale/);
});
test("no evidence line fails", () => {
  assert.equal(evidenceVerdict({ description: "no line", commitSha: H, checkoutSha: H }).ok, false);
});
test("two evidence lines naming different heads fail", () => {
  assert.equal(evidenceVerdict({ description: line(G) + "\n" + line(H), commitSha: H, checkoutSha: H }).ok, false);
});
test("a missing or malformed commit sha fails", () => {
  assert.equal(evidenceVerdict({ description: line(H), commitSha: "", checkoutSha: H }).ok, false);
  assert.equal(evidenceVerdict({ description: line(H), commitSha: "abc", checkoutSha: H }).ok, false);
});
test("a non-zero exit in the line fails", () => {
  assert.equal(evidenceVerdict({ description: line(H).replace("preflight exit 0", "preflight exit 1"), commitSha: H, checkoutSha: H }).ok, false);
});

test("matching evidence on a later line fails", () => {
  const v = evidenceVerdict({ description: "Summary\n" + line(H), commitSha: H, checkoutSha: H });
  assert.equal(v.ok, false); assert.match(v.reason, /first line/);
});
test("the first line must contain only the canonical record", () => {
  for (const description of ["prefix " + line(H), line(H).replaceAll("\n", " extra\n")]) {
    assert.equal(evidenceVerdict({ description, commitSha: H, checkoutSha: H }).ok, false);
  }
});
test("a canonical first line with CRLF passes", () => {
  assert.equal(evidenceVerdict({ description: line(H).replaceAll("\n", "\r\n"), commitSha: H, checkoutSha: H }).ok, true);
});
test("a substituted checkout fails for branch and merged-results pipelines", () => {
  for (const sourceSha of ["", H]) {
    const v = evidenceVerdict({ description: line(H), commitSha: H, sourceSha, checkoutSha: G });
    assert.equal(v.ok, false); assert.match(v.reason, /checkout/);
  }
});
test("a source head cannot hide a missing or malformed pipeline commit", () => {
  for (const commitSha of ["", "abc"]) {
    assert.equal(evidenceVerdict({ description: line(H), commitSha, sourceSha: H, checkoutSha: H }).ok, false);
  }
});
test("a missing checkout fails closed", () => {
  assert.equal(evidenceVerdict({ description: line(H), commitSha: H }).ok, false);
});

const root = fileURLToPath(new URL("../../", import.meta.url));
const checker = fileURLToPath(new URL("../check-cloud-evidence-head.mjs", import.meta.url));
function runCli(head, env = {}) {
  return spawnSync(process.execPath, [checker], {
    cwd: root, encoding: "utf8",
    env: { PATH: process.env.PATH, CI_COMMIT_SHA: head, CI_MERGE_REQUEST_DESCRIPTION: line(head), ...env },
  });
}
test("CLI accepts evidence for the actual checkout", () => {
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const result = runCli(head);
  assert.equal(result.status, 0, result.stderr + result.stdout);
});
test("CLI rejects matching environment values for a different checkout", () => {
  const result = runCli(H);
  assert.equal(result.status, 1, result.stderr + result.stdout);
  assert.match(result.stdout, /checkout/);
});
test("CLI cannot be redirected to another repository by Git environment", (t) => {
  const other = mkdtempSync(join(tmpdir(), "cloud-evidence-head-"));
  t.after(() => rmSync(other, { recursive: true, force: true }));
  scratchGitOk(other, ["init"]);
  scratchGitOk(other, ["commit", "--allow-empty", "-m", "fixture"]);
  const head = scratchGitOk(other, ["rev-parse", "HEAD"]);
  const result = runCli(head, { GIT_DIR: join(other, ".git"), GIT_WORK_TREE: other });
  assert.equal(result.status, 1, result.stderr + result.stdout);
  assert.match(result.stdout, /checkout/);
});
