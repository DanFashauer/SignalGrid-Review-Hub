// Split out of gitlab-review-context.test.mjs (P0, 8 Dec): the protected check's --self-test runs that file under a
// 30 s cap, and these two cases (added by !10) pushed it past the cap in the CI VM. Unchanged in substance; the
// local-brain test suite runs this file (preflight and CI), and check-test-execution counts it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { scratchGitEnv, scratchGitOk } from "../../../lib/scratch-git.mjs";

const script = fileURLToPath(new URL("../../../check-gitlab-review-context.mjs", import.meta.url));

const retiredRoutine = {
  id: "nightly-build-agent", cron: "0 14 * * *", authorizedBy: "Owner",
  authorizationEvidence: "Retained owner decision", writeScope: "Retired branch scope",
  escalationBoundary: "Report to the owner", heartbeatPath: null, heartbeatPathReason: "Branch evidence only",
  status: "retired", retiredAt: "2026-09-02T21:47Z", retiredBy: "Owner",
  retiredReason: "The replacement lane now carries the ordinary review process.",
  retiredEvidence: { repositoryUrl: "https://github.com/DanFashauer/SignalGrid-Review-Hub.git", branchGlob: "claude/build-agent-*" },
};

const closedRoutine = { ...retiredRoutine, retiredEvidence: { ...retiredRoutine.retiredEvidence,
  auditClosure: { reason: "forge-terminated", decisionRecord: "DR-068", closedOn: "2026-12-04" } } };
const closingRecord = "# Decision records\n\n## DR-068 \u2014 close the audit (PROPOSED)\n\n**Status: PROPOSED \u2014 awaits the owner.**\n\n"
  + "Closes-retirement-audit: nightly-build-agent\n";

function fixture(t, routines, decisionRecords) {
  const cwd = mkdtempSync(join(tmpdir(), "sg-gitlab-review-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => scratchGitOk(cwd, args);
  git("init", "-q");
  const tracked = join(cwd, "source.txt");
  writeFileSync(tracked, "source\n");
  git("add", "source.txt");
  git("commit", "-m", "base");
  const base = git("rev-parse", "HEAD");
  if (routines) {
    mkdirSync(join(cwd, "docs/agent"), { recursive: true });
    writeFileSync(join(cwd, "docs/agent/scheduled-routines.json"), JSON.stringify({ transcribedFrom: "Test fixture", routines }));
    writeFileSync(join(cwd, "docs/agent/org-roster.json"), "{}\n");
    if (decisionRecords) writeFileSync(join(cwd, "docs/DECISION_RECORDS.md"), decisionRecords);
    git("add", "docs");
  }
  git("commit", "--allow-empty", "-m", "MR head");
  const head = git("rev-parse", "HEAD");
  const unrelated = git("commit-tree", "HEAD^{tree}", "-m", "different lineage");
  const env = {
    GITLAB_CI: "true",
    CI_SERVER_URL: "https://gitlab.com",
    CI_PIPELINE_SOURCE: "merge_request_event",
    CI_PIPELINE_ID: "42",
    CI_PROJECT_ID: "101",
    CI_COMMIT_SHA: head,
    CI_MERGE_REQUEST_PROJECT_ID: "101",
    CI_MERGE_REQUEST_SOURCE_PROJECT_ID: "101",
    CI_MERGE_REQUEST_EVENT_TYPE: "detached",
    CI_MERGE_REQUEST_IID: "7",
    CI_MERGE_REQUEST_REF_PATH: "refs/merge-requests/7/head",
    CI_MERGE_REQUEST_TARGET_BRANCH_NAME: "SignalGrid_Alpha",
    CI_MERGE_REQUEST_TARGET_BRANCH_PROTECTED: "true",
    CI_MERGE_REQUEST_SOURCE_BRANCH_NAME: "codex/repair",
    CI_MERGE_REQUEST_DIFF_BASE_SHA: base,
  };
  const run = (overrides = {}, args = []) => spawnSync(process.execPath, [script, ...args], {
    cwd, env: scratchGitEnv({ PATH: process.env.PATH, ...env, ...overrides }), encoding: "utf8", timeout: 8000,
  });
  return { run, git, base, head, unrelated, tracked, grafts: join(cwd, ".git/info/grafts") };
}

test("a closed audit is carried as closedAudits evidence, with the unlisted current-forge glob named", t => {
  const f = fixture(t, [closedRoutine], closingRecord);
  const result = f.run({}, ["--scheduled-registry"]);
  assert.equal(result.status, 0, result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.deepEqual(evidence.scheduledRegistry, {
    status: "checked", declaredRoutines: 1, heartbeats: 0,
    outstandingAudits: [],
    closedAudits: [{ name: "nightly-build-agent", decisionRecord: "DR-068" }],
    reported: [
      "nightly-build-agent: retirement audit closed by DR-068: original forge terminated, post-retirement silence was never verified",
      "nightly-build-agent: current-forge claude/build-agent-* branch listing remains outside GitLab review (the strict audit runs it)",
    ],
  });
  assert.equal(evidence.legacyGitHubRetirement, "not_evaluated");
});

test("a closure the cited record does not state, or on another repository, fails GitLab registry validation", t => {
  const elsewhere = { ...closedRoutine, retiredEvidence: { ...closedRoutine.retiredEvidence, repositoryUrl: "https://github.com/DanFashauer/other.git" } };
  for (const [routine, records] of [
    [closedRoutine, closingRecord.replace("Closes-retirement-audit: nightly-build-agent", "This record mentions nightly-build-agent.")],
    [closedRoutine, closingRecord.replace("PROPOSED \u2014 awaits the owner", "REJECTED by the owner")],
    [closedRoutine, undefined],
    [elsewhere, closingRecord],
  ]) {
    const f = fixture(t, [routine], records);
    const result = f.run({}, ["--scheduled-registry"]);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /auditClosure refused/);
    assert.equal(result.stdout, "");
  }
});
