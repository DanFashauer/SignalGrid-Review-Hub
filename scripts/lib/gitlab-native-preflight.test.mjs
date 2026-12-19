import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { scratchGitEnv, scratchGitOk } from "./scratch-git.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const historical = {
  id: "nightly-build-agent", cron: "0 14 * * *", authorizedBy: "Owner",
  authorizationEvidence: "Retained decision", writeScope: "Retired branch scope", escalationBoundary: "Owner",
  heartbeatPath: null, heartbeatPathReason: "Branch evidence only", status: "retired",
  retiredAt: "2026-09-02T21:47Z", retiredBy: "Owner", retiredReason: "The replacement lane handles the ordinary review process.",
  retiredEvidence: { repositoryUrl: "https://github.com/DanFashauer/SignalGrid-Review-Hub.git", branchGlob: "claude/build-agent-*" },
};

const closedRoutine = { ...historical, retiredEvidence: { ...historical.retiredEvidence,
  auditClosure: { reason: "forge-terminated", decisionRecord: "DR-068", closedOn: "2026-12-04" } } };
const closingRecord = "# Decision records\n\n## DR-068 \u2014 close the audit (PROPOSED)\n\n**Status: PROPOSED \u2014 awaits the owner.**\n\n"
  + "Closes-retirement-audit: nightly-build-agent\n";

function fixture(t, { sourceOverride, decisionRecords, stepBody = 'require("node:fs").writeFileSync("ran-local", "1")',
  breadthProof = true, mainlineObservers = false, unclassifiedWorkflow = false, protectedMainline = false } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "gitlab-native-preflight-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const relative of ["scripts/mac", "docs/agent", "bin"]) mkdirSync(join(dir, relative), { recursive: true });
  cpSync(join(root, "scripts/lib"), join(dir, "scripts/lib"), { recursive: true });
  for (const relative of ["scripts/check-gitlab-review-context.mjs", "scripts/check-scheduled-routines.mjs",
    "scripts/mac/host-verification-lock.sh", "scripts/mac/ci-host-verification.sh"]) {
    cpSync(join(root, relative), join(dir, relative));
  }
  const ownLockDir = realpathSync(mkdtempSync(join(tmpdir(), "gitlab-native-preflight-lock-")));
  t.after(() => rmSync(ownLockDir, { recursive: true, force: true }));
  const source = readFileSync(join(root, "scripts/preflight.mjs"), "utf8");
  const start = source.indexOf("const STEPS = ["), end = source.indexOf("\n];", start);
  assert(start >= 0 && end > start);
  const steps = [
    { name: "ordinary checkout proof", cmd: ["node", "-e", stepBody] },
    { name: "Scheduled routines (every always-on lane declared, authorized, scoped, evidenced)",
      cmd: ["node", "scripts/check-scheduled-routines.mjs"] },
  ];
  const stepSources = steps.map(step => JSON.stringify(step));
  if (mainlineObservers) {
    cpSync(join(root, ".github/workflows"), join(dir, ".github/workflows"), { recursive: true });
    for (const file of ["scripts/check-ci-liveness.mjs", "scripts/check-mainline-workflow-streaks.mjs"]) {
      cpSync(join(root, file), join(dir, file));
    }
    if (unclassifiedWorkflow) writeFileSync(join(dir, ".github/workflows/unknown-fixture.yml"), "name: Fixture\n");
    const sourceRows = source.split("\n");
    const live = sourceRows.find(row => row.includes('cmd: ["node", "scripts/check-ci-liveness.mjs"]'));
    const streakAt = sourceRows.findIndex(row => row.includes('cmd: ["node", "scripts/check-mainline-workflow-streaks.mjs"]'));
    assert(live && streakAt >= 2);
    stepSources.push(live.trim().replace(/,$/, ""));
    const streakStart = streakAt - 2;
    const streakEnd = sourceRows.findIndex((row, index) => index > streakAt && row === "  },");
    assert(sourceRows[streakStart] === "  {" && streakEnd > streakAt);
    stepSources.push(sourceRows.slice(streakStart, streakEnd + 1).join("\n").replace(/,$/, ""));
    const childFile = join(dir, "bin/node");
    writeFileSync(childFile, '#!/bin/sh\n' +
      'if [ -n "${GITLAB_READ_TOKEN:-}${GITHUB_TOKEN:-}${GH_TOKEN:-}${CI_JOB_TOKEN:-}" ]; then exit 43; fi\n' +
      `exec '${process.execPath.replaceAll("'", "'\\''")}' "$@"\n`, { mode: 0o700 });
  }
  // Use production parsing, admission, the step loop and result logic. Limit
  // the fixture commands and use an owned reservation and fake pnpm only here.
  const plan = source.slice(0, start) + "const STEPS = [" + stepSources.join(",\n") + "\n];" + source.slice(end + 3);
  writeFileSync(join(dir, "scripts/preflight.mjs"),
    plan.replace("ensureCloudQualificationLease()", "ensureCloudQualificationLease({lockPath: "
      + JSON.stringify(join(ownLockDir, "lease")) + "})"));
  writeFileSync(join(dir, "bin/pnpm"), '#!/bin/sh\n[ "$*" = "run verify:breadth" ] || exit 41\nprintf 1 > ran-breadth\n'
    + (breadthProof ? 'printf "%s\\n" "Breadth lane PASSED — 1 breadth proofs green (fixture)."\n' : ""), { mode: 0o700 });
  writeFileSync(join(dir, ".gitignore"), "ran-local\nran-breadth\n/scripts/playwright-report/\n");
  writeFileSync(join(dir, "package.json"), '{"type":"module"}\n');
  writeFileSync(join(dir, "docs/agent/org-roster.json"), "{}\n");
  writeFileSync(join(dir, "docs/agent/scheduled-routines.json"), JSON.stringify({
    transcribedFrom: "Fixture", routines: [sourceOverride ?? historical],
  }));
  if (decisionRecords) writeFileSync(join(dir, "docs/DECISION_RECORDS.md"), decisionRecords);
  const git = (...args) => scratchGitOk(dir, args);
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "OWN review base and runner");
  const base = git("rev-parse", "HEAD");
  const wrapper = join(dir, "invoke.mjs");
  writeFileSync(wrapper, [
    'import { runGitLabNativePreflight } from "./scripts/lib/gitlab-native-preflight.mjs";',
    'import { writeFileSync, existsSync } from "node:fs";',
    'const script = JSON.parse(process.argv[2]);',
    'let calls = 0;',
    'const historyReads = [];',
    'const history = script.history ? { getMainlineCi(request) {',
    '  if (request.method !== "GET" || request.redirect !== "error") throw Error("not an exact history read");',
    '  historyReads.push(request.url);',
    '  const response = script.history[request.url];',
    '  if (!response) throw Error("unregistered history path");',
    '  return { status: 200, url: request.url, body: JSON.stringify(response.data), ...response.pagination };',
    '} } : {};',
    'const original = Object.hasOwn(script, "capture") ? { capture: script.capture } : { original: script.original };',
    'const outcome = await runGitLabNativePreflight({ expected: script.expected, ...original, ...history, get(request) {',
    '  calls++;',
    '  if (request.method !== "GET" || request.redirect !== "error") throw Error("not an exact read");',
    '  const response = script.replies[request.url];',
    '  if (!response) throw Error("unregistered route");',
    '  const data = structuredClone(response.data);',
    '  if (script.moveAfterLocal && existsSync("ran-local") && data.protected) data.commit.id = "f".repeat(40);',
    '  if (script.dirtyAfterBreadth && existsSync("ran-breadth")) writeFileSync("package.json", "changed");',
    '  return { status: 200, url: request.url, body: JSON.stringify(data), ...response.pagination };',
    '} });',
    'console.log(JSON.stringify({outcome,calls,historyReads}));',
  ].join("\n"));
  git("add", "invoke.mjs");
  git("commit", "-qm", "OWN selected head");
  const head = git("rev-parse", "HEAD");
  const url = protectedMainline ? "https://gitlab.com/DanFashauer/signalgrid-review-hub" : "https://gitlab.com/fixture/review-hub";
  const api = "https://gitlab.com/api/v4/projects/101";
  const ref = "refs/merge-requests/7/head", sourceBranch = "codex/fixture", targetBranch = "SignalGrid_Alpha";
  const project = { id: 101, web_url: url, path_with_namespace: url.slice("https://gitlab.com/".length), visibility: "private",
    only_allow_merge_if_pipeline_succeeds: true, only_allow_merge_if_all_discussions_are_resolved: true, allow_merge_on_skipped_pipeline: false };
  const sourceTip = { name: sourceBranch, commit: { id: head } };
  const targetTip = { name: targetBranch, commit: { id: base }, protected: true };
  const mr = { iid: 7, project_id: 101, source_project_id: 101, target_project_id: 101, web_url: url + "/-/merge_requests/7",
    source_branch: sourceBranch, target_branch: targetBranch, sha: head, diff_refs: { head_sha: head, base_sha: base },
    state: "opened", draft: true, work_in_progress: true, has_conflicts: false, head_pipeline: { id: 201, sha: head, status: "success" } };
  const pipeline = { id: 201, project_id: 101, sha: head, ref, source: "merge_request_event",
    status: "success", web_url: url + "/-/pipelines/201" };
  const jobs = ["review-hub-smoke", "review-hub-validation"].map((name, index) => ({
    id: 301 + index, name, stage: "test", status: "success", allow_failure: false, commit: { id: head },
    pipeline: { id: 201, project_id: 101, sha: head, ref }, web_url: url + "/-/jobs/" + (301 + index),
  }));
  const retained = { attemptId: "c".repeat(32), unit: "pass:4", lane: "cloud-final", head, claimSha: "d".repeat(40),
    policySha256: "e".repeat(64), executorRefSha256: "f".repeat(64) };
  const expected = { projectId: 101, repositoryUrl: url, mergeRequestIid: 7, sourceBranch, targetBranch, headSha: head, targetSha: base,
    pipelineId: 201, pipelineRef: ref, pipelineSource: "merge_request_event",
    requiredJobs: jobs.map(({ id, name, stage }) => ({ id, name, stage })), original: retained };
  const records = { project, mergeRequest: mr, sourceBranch: sourceTip, targetBranch: targetTip, pipeline, jobs };
  const original = { ...retained, submitted: true,
    resultSha256: createHash("sha256").update(JSON.stringify(records)).digest("hex"),
    parentTerminal: { status: 0, signal: null, spawnError: null, ownedChildrenJoined: true, resultRef: "1".repeat(64) } };
  const replies = {
    [api]: { data: project }, [api + "/merge_requests/7"]: { data: mr },
    [api + "/repository/branches/codex%2Ffixture"]: { data: sourceTip },
    [api + "/repository/branches/SignalGrid_Alpha"]: { data: targetTip }, [api + "/pipelines/201"]: { data: pipeline },
    [api + "/pipelines/201/jobs?per_page=100&page=1&include_retried=false"]: { data: jobs, pagination: {
      pagination: { page: 1, nextPage: null, total: jobs.length },
    } },
  };
  const run = (changes = {}, extraEnv = {}) => {
    const result = spawnSync(process.execPath, [wrapper, JSON.stringify({ expected, original, replies, ...changes })], {
      cwd: dir, env: scratchGitEnv({ PATH: join(dir, "bin") + ":" + process.env.PATH, ...extraEnv }),
      encoding: "utf8", timeout: 35_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return { ...JSON.parse(result.stdout.trimEnd().split("\n").at(-1)), stdout: result.stdout };
  };
  const runCaptured = (changes = {}) => {
    const { original: originalBinding, requiredJobs, ...selection } = expected;
    const captureId = originalBinding.attemptId, registrationSha256 = "4".repeat(64);
    const digest = value => createHash("sha256").update(value).digest("hex");
    const intent = JSON.stringify({ schema: "signalgrid-private-gitlab-qualification-capture-intent/v1",
      captureId, registrationSha256, selection, requiredJobs });
    const rawRecords = JSON.stringify(records);
    const intentSha256 = digest(intent), recordsSha256 = digest(rawRecords);
    const receipt = JSON.stringify({ schema: "signalgrid-private-gitlab-qualification-capture-receipt/v1",
      status: "captured", authority: false, evidenceOnly: true, captureId, registrationSha256, intentSha256,
      records: { name: `qualification-${captureId}.records.json`, sha256: recordsSha256, bytes: Buffer.byteLength(rawRecords) },
      parentTerminal: { status: 0, signal: null, spawnError: null, ownedChildrenJoined: true, resultRef: recordsSha256 } });
    return run({
      expected: { ...selection, requiredJobs, capture: { captureId, registrationSha256, intentSha256,
        receiptSha256: digest(receipt), recordsSha256 } },
      original: undefined,
      capture: { intent, receipt, records: rawRecords },
      ...changes,
    });
  };
  const runWithHistory = ({ red = false, tips = [base, base, base] } = {}) => {
    const list = data => ({ data, pagination: { pagination: { page: 1, nextPage: null, total: data.length } } });
    const all = tips.map((sha, index) => ({ id: 89 - index, project_id: 101, sha, ref: targetBranch,
      source: "schedule", status: red ? "failed" : "success" }));
    const listing = api + "/pipelines?ref=SignalGrid_Alpha&order_by=id&sort=desc&per_page=100&page=1";
    const history = { [api]: { data: project }, [api + "/repository/branches/SignalGrid_Alpha"]: { data: targetTip },
      [listing]: list(all), [listing + "&source=schedule"]: list(all) };
    const now = Date.now();
    for (const pipeline of all) {
      const { id, project_id, sha, ref } = pipeline;
      const path = api + "/pipelines/" + id;
      const finished = now - (90 - id) * 30_000;
      history[path] = { data: pipeline };
      history[path + "/jobs?include_retried=true&per_page=100&page=1"] = list([1, 2, 3, 4].map(shard => ({
        id: id * 10 + shard, name: `Daily mutation sweep ${shard}/4`,
        status: red && shard === 1 ? "failed" : "success", allow_failure: false, commit: { id: sha },
        pipeline: { id, project_id, sha, ref },
        started_at: new Date(finished - 30_000).toISOString(), finished_at: new Date(finished).toISOString(),
      })));
    }
    return run({ history });
  };
  return { run, runCaptured, runWithHistory, git, dir, base, head, localRan: () => existsSync(join(dir, "ran-local")),
    breadthRan: () => existsSync(join(dir, "ran-breadth")) };
}

test("the GitLab full local runner has an evidence-only entry independent of CLI env flags", async () => {
  let module;
  try { module = await import("./gitlab-native-preflight.mjs"); } catch (error) {
    if (error.code !== "ERR_MODULE_NOT_FOUND" || !error.url?.endsWith("/gitlab-native-preflight.mjs")) throw error;
  }
  assert.equal(typeof module?.runGitLabNativePreflight, "function", "missing the GitLab full local preflight entry");
});

test("exact hosted and local evidence executes the actual plan and breadth while preserving the historical gap", t => {
  const f = fixture(t);
  const { outcome, calls, stdout } = f.run();
  assert.equal(outcome.status, "review_checks_completed", JSON.stringify(outcome));
  assert.equal(outcome.authority, false);
  assert.equal(outcome.legacyGitHubRetirement, "unresolved");
  assert.deepEqual(outcome.evidence.scheduledRegistry.outstandingAudits, ["nightly-build-agent"]);
  assert.equal(outcome.evidence.checkout.headSha, f.head);
  assert.equal(outcome.evidence.checkout.targetSha, f.base);
  assert.equal(outcome.evidence.checks.length, 2);
  assert.equal(outcome.evidence.breadth.status, "ok");
  assert.ok(calls >= 18);
  assert.ok(f.localRan());
  assert.ok(f.breadthRan());
  assert.doesNotMatch(stdout, /Preflight PASSED/);
});

test("a closed audit reads closed-unverified with its record, never resolved", t => {
  const f = fixture(t, { sourceOverride: closedRoutine, decisionRecords: closingRecord });
  const { outcome } = f.run();
  assert.equal(outcome.status, "review_checks_completed", JSON.stringify(outcome));
  assert.equal(outcome.legacyGitHubRetirement, "closed-unverified (DR-068)");
  assert.doesNotMatch(JSON.stringify(outcome), /"resolved"/);
  assert.equal(outcome.authority, false);
  assert.deepEqual(outcome.evidence.scheduledRegistry.outstandingAudits, []);
  assert.deepEqual(outcome.evidence.scheduledRegistry.closedAudits, [{ name: "nightly-build-agent", decisionRecord: "DR-068" }]);
});

test("a retained hosted capture qualifies the same owned plan and breadth without implying a route result", t => {
  const f = fixture(t);
  const { outcome, calls } = f.runCaptured();
  assert.equal(outcome.status, "review_checks_completed", JSON.stringify(outcome));
  assert.equal(outcome.authority, false);
  assert.equal(outcome.legacyGitHubRetirement, "unresolved");
  assert.deepEqual(outcome.evidence.scheduledRegistry.outstandingAudits, ["nightly-build-agent"]);
  assert.equal(outcome.evidence.hosted.origin.schema, "signalgrid-private-gitlab-qualification-capture-receipt/v1");
  assert.equal(Object.hasOwn(outcome.evidence.hosted, "originalResultRef"), false);
  assert.equal(outcome.evidence.checkout.headSha, f.head);
  assert.equal(outcome.evidence.checks.length, 2);
  assert.equal(outcome.evidence.breadth.status, "ok");
  assert(calls >= 18 && f.localRan() && f.breadthRan());
});

test("the captured origin still needs a fresh exact hosted read after local checks", t => {
  const f = fixture(t);
  const { outcome } = f.runCaptured({ moveAfterLocal: true });
  assert.equal(outcome.status, "held");
  assert.equal(outcome.reasonCode, "hosted_evidence_changed");
  assert.equal(outcome.authority, false);
  assert(f.localRan() && f.breadthRan());
});

test("no local command starts without the exact hosted original or on a dirty checkout", t => {
  const f = fixture(t);
  const originalMissing = f.run({ original: null }, { GITLAB_CI: "true", CI_MERGE_REQUEST_EVENT_TYPE: "detached" });
  assert.equal(originalMissing.outcome.status, "held");
  assert.equal(originalMissing.calls, 0);
  const unverified = f.run({ original: null });
  assert.equal(unverified.outcome.status, "held");
  writeFileSync(join(f.dir, "package.json"), "changed");
  const dirty = f.run();
  assert.equal(dirty.outcome.status, "held");
  assert.equal(dirty.outcome.reasonCode, "checkout_unverified");
  assert.equal(f.localRan(), false);
  assert.equal(f.breadthRan(), false);
});

test("a target that moves during local verification withholds exact qualification", t => {
  const f = fixture(t);
  const { outcome } = f.run({ moveAfterLocal: true });
  assert.equal(outcome.status, "held");
  assert.equal(outcome.reasonCode, "hosted_evidence_changed");
  assert.equal(outcome.authority, false);
  assert.ok(f.localRan());
  assert.ok(f.breadthRan());
});

test("the final hosted reader cannot change the checkout after its local observation", t => {
  const f = fixture(t);
  const { outcome } = f.run({ dirtyAfterBreadth: true });
  assert.ok(f.breadthRan());
  assert.equal(outcome.status, "held");
  assert.equal(outcome.reasonCode, "checkout_changed");
});

test("a breadth command that exits successfully without proof remains unverified", t => {
  const f = fixture(t, { breadthProof: false });
  const { outcome } = f.run();
  assert.ok(f.breadthRan());
  assert.equal(outcome.status, "incomplete");
  assert.equal(outcome.evidence.breadth.status, "unverified");
});

test("native mode rejects a real scheduled registry defect and leaves later breadth unrun", t => {
  const f = fixture(t, { sourceOverride: { ...historical, authorizedBy: "" } });
  const { outcome, stdout } = f.run();
  assert.equal(outcome.status, "failed");
  assert.match(outcome.evidence.failedStep, /^Scheduled routines/);
  assert.equal(outcome.evidence.scheduledRegistry, null);
  assert.equal(f.breadthRan(), false);
  assert.doesNotMatch(stdout, /Preflight PASSED/);
});

test("native preflight records missing selected mainline evidence without dropping the live checks", t => {
  const f = fixture(t, { mainlineObservers: true });
  const { outcome, stdout } = f.run();
  assert.equal(outcome.status, "incomplete", JSON.stringify(outcome));
  assert.equal(outcome.reasonCode, "gitlab_mainline_ci_observation_required");
  assert.equal(outcome.authority, false);
  assert.equal(outcome.evidence.expectedSteps, 4);
  assert.equal(outcome.evidence.checks.length, 4);
  assert.deepEqual(outcome.evidence.missingInputs, [
    { observation: "liveness", check: outcome.evidence.checks[2].name },
    { observation: "streaks", check: outcome.evidence.checks[3].name },
  ]);
  assert.deepEqual(outcome.evidence.checks.slice(2).map(check => check.status), ["unverified", "unverified"]);
  assert.equal(outcome.evidence.breadth.status, "ok");
  assert(f.localRan() && f.breadthRan());
  assert.doesNotMatch(stdout, /Preflight PASSED/);
});

test("native observer processes cannot use credentials inherited from the launcher", t => {
  const f = fixture(t, { mainlineObservers: true });
  const { outcome, stdout } = f.run({}, { GITLAB_READ_TOKEN: "inert-fixture-marker", GITHUB_TOKEN: "inert-fixture-marker",
    GH_TOKEN: "inert-fixture-marker", CI_JOB_TOKEN: "inert-fixture-marker" });
  assert.equal(outcome.reasonCode, "gitlab_mainline_ci_observation_required", JSON.stringify(outcome));
  assert(!stdout.includes("inert-fixture-marker"));
  assert(f.localRan() && f.breadthRan());
});

test("native readiness still fails the source-classification check on an unknown workflow", t => {
  const f = fixture(t, { mainlineObservers: true, unclassifiedWorkflow: true });
  const { outcome } = f.run();
  assert.equal(outcome.status, "failed", JSON.stringify(outcome));
  assert.equal(outcome.reasonCode, "local_check_failed");
  assert.match(outcome.evidence.failedStep, /^Mainline workflow red streaks /);
  assert.equal(f.breadthRan(), false);
});

test("separately selected protected mainline readback satisfies both real native history rows", t => {
  const f = fixture(t, { mainlineObservers: true, protectedMainline: true });
  const { outcome, historyReads } = f.runWithHistory();
  assert.equal(outcome.status, "review_checks_completed", JSON.stringify(outcome));
  assert.equal(outcome.evidenceOnly, true);
  assert.equal(outcome.authority, false);
  assert.equal(outcome.legacyGitHubRetirement, "unresolved");
  assert.equal(outcome.evidence.checks.length, 4);
  assert.deepEqual(outcome.evidence.checks.slice(2).map(row => row.status), ["ok", "ok"]);
  assert.equal(outcome.evidence.mainline.subject.targetSha, f.base);
  assert.equal(outcome.evidence.mainline.liveness.state, "alive");
  assert.deepEqual(outcome.evidence.mainline.streaks, { jobs: 4, red: 0, unknown: 0 });
  assert(Object.values(Object.groupBy(historyReads, url => url)).every(list => list.length === 2));
  assert(f.localRan() && f.breadthRan());
});

for (const origin of ["an old Alpha tip", "the MR head"]) {
  test(`a green sweep at ${origin} cannot qualify the selected protected tip`, t => {
    const f = fixture(t, { mainlineObservers: true, protectedMainline: true });
    const sha = origin === "the MR head" ? f.head : "2".repeat(40);
    const { outcome } = f.runWithHistory({ tips: [sha] });
    assert.equal(outcome.evidence.mainline.liveness.state, "alive");
    assert.equal(outcome.evidence.mainline.liveness.sha, sha);
    assert.equal(outcome.status, "incomplete", JSON.stringify(outcome));
    assert.equal(outcome.reasonCode, "local_checks_incomplete");
    assert.deepEqual(outcome.evidence.checks.slice(2).map(row => row.status), ["unverified", "ok"]);
  });
}

test("a newer historical sweep does not mask a green sweep at the selected protected tip", t => {
  const f = fixture(t, { mainlineObservers: true, protectedMainline: true });
  const historicalSha = "2".repeat(40);
  const { outcome } = f.runWithHistory({ tips: [historicalSha, f.base] });
  assert.equal(outcome.status, "review_checks_completed", JSON.stringify(outcome));
  assert.equal(outcome.evidence.mainline.liveness.sha, historicalSha);
  assert.equal(outcome.evidence.mainline.exactTipLiveness?.state, "alive");
  assert.equal(outcome.evidence.mainline.exactTipLiveness.sha, f.base);
});

test("a verified dark sweep and red streak keep both native rows from passing", t => {
  const f = fixture(t, { mainlineObservers: true, protectedMainline: true });
  const { outcome } = f.runWithHistory({ red: true });
  assert.equal(outcome.status, "incomplete", JSON.stringify(outcome));
  assert.equal(outcome.reasonCode, "local_checks_incomplete");
  assert.equal(outcome.evidence.mainline.liveness.state, "dark");
  assert.equal(outcome.evidence.mainline.streaks.red, 1);
  assert.deepEqual(outcome.evidence.checks.slice(2).map(row => row.status), ["reported", "reported"]);
  assert.equal(outcome.authority, false);
});
