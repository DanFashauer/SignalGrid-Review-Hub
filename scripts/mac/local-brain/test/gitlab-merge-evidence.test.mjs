import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

let implementation;
try { implementation = await import("../../../lib/gitlab-merge-evidence.mjs"); }
catch (error) { if (error.code !== "ERR_MODULE_NOT_FOUND") throw error; }
const inspect = (...args) => {
  assert.equal(typeof implementation?.inspectGitLabMergeEvidence, "function", "the pure evidence verifier must exist");
  return implementation.inspectGitLabMergeEvidence(...args);
};
const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const HEAD = "a".repeat(40), TARGET = "b".repeat(40), URL = "https://gitlab.com/review-fixtures/hub";

function fixture() {
  const expected = {
    projectId: 101, repositoryUrl: URL, mergeRequestIid: 7,
    sourceBranch: "codex/recovery-fixture", targetBranch: "SignalGrid_Alpha",
    headSha: HEAD, targetSha: TARGET, pipelineId: 301, pipelineSource: "web", pipelineRef: "codex/recovery-fixture",
    requiredJobs: [{ id: 501, name: "review-hub-smoke", stage: "test" }],
    original: { attemptId: "c".repeat(32), unit: "pass:4", lane: "cloud-final", head: HEAD,
      claimSha: "d".repeat(40), policySha256: "e".repeat(64), executorRefSha256: "f".repeat(64) },
  };
  const records = {
    project: { id: 101, web_url: URL, path_with_namespace: "review-fixtures/hub",
      only_allow_merge_if_pipeline_succeeds: true,
      only_allow_merge_if_all_discussions_are_resolved: true,
      allow_merge_on_skipped_pipeline: false },
    mergeRequest: { iid: 7, project_id: 101, source_project_id: 101, target_project_id: 101,
      web_url: `${URL}/-/merge_requests/7`, source_branch: expected.sourceBranch, target_branch: expected.targetBranch,
      sha: HEAD, diff_refs: { head_sha: HEAD }, state: "opened", draft: false, has_conflicts: false,
      detailed_merge_status: "mergeable", head_pipeline: { id: 301, sha: HEAD, status: "success" } },
    sourceBranch: { name: expected.sourceBranch, commit: { id: HEAD } },
    targetBranch: { name: expected.targetBranch, commit: { id: TARGET }, protected: true },
    pipeline: { id: 301, project_id: 101, sha: HEAD, ref: expected.pipelineRef, source: "web", status: "success",
      web_url: `${URL}/-/pipelines/301` },
    jobs: [{ id: 501, name: "review-hub-smoke", stage: "test", status: "success", allow_failure: false,
      commit: { id: HEAD }, pipeline: { id: 301, project_id: 101, sha: HEAD, ref: expected.pipelineRef },
      web_url: `${URL}/-/jobs/501` }],
  };
  const original = { ...expected.original, submitted: true, resultSha256: digest(records),
    parentTerminal: { status: 0, signal: null, spawnError: null, ownedChildrenJoined: true, resultRef: "1".repeat(64) } };
  return { records, expected, original };
}
const run = (f) => inspect(f.records, f.expected, f.original);
const reseal = (f) => { f.original.resultSha256 = digest(f.records); return f; };

test("exact same-head API records and a matching normal original are consistent evidence only", () => {
  const f = fixture(), before = JSON.stringify(f);
  const result = run(f);
  assert.equal(result.status, "consistent");
  assert.equal(result.authority, false);
  assert.equal(result.evidenceOnly, true);
  assert.equal(result.reasonCode, "supplied_records_consistent");
  assert.deepEqual(result.jobIds, [501]);
  assert.equal(JSON.stringify(f), before, "inspection must not mutate inputs");
});

test("a detached merge-request source-head pipeline can be selected explicitly", () => {
  const f = fixture();
  f.expected.pipelineSource = f.records.pipeline.source = "merge_request_event";
  f.expected.pipelineRef = f.records.pipeline.ref = f.records.jobs[0].pipeline.ref = "refs/merge-requests/7/head";
  assert.equal(run(reseal(f)).status, "consistent");
});

for (const [field, unsafe] of [
  ["only_allow_merge_if_pipeline_succeeds", false],
  ["only_allow_merge_if_all_discussions_are_resolved", false],
  ["allow_merge_on_skipped_pipeline", true],
]) test(`project policy ${field}=${unsafe} refuses despite successful exact-head jobs`, () => {
  const f = fixture(); f.records.project[field] = unsafe;
  const result = run(reseal(f));
  assert.equal(result.status, "refused");
  assert.equal(result.reasonCode, "project_merge_gates_not_enforced");
  assert.equal(result.authority, false);
});

for (const field of ["only_allow_merge_if_pipeline_succeeds", "only_allow_merge_if_all_discussions_are_resolved", "allow_merge_on_skipped_pipeline"]) {
  for (const [name, value] of [["missing", undefined], ["null", null], ["string false", "false"], ["string true", "true"], ["zero", 0], ["one", 1]]) {
    test(`project policy ${field} ${name} stays unknown`, () => {
      const f = fixture();
      if (value === undefined) delete f.records.project[field];
      else f.records.project[field] = value;
      const result = run(reseal(f));
      assert.equal(result.status, "unknown");
      assert.equal(result.reasonCode, "project_merge_gate_metadata_missing");
      assert.equal(result.authority, false);
    });
  }
}

for (const [name, source, ref] of [
  ["web pipeline on another branch", "web", "unrelated-branch"],
  ["detached pipeline for another MR IID", "merge_request_event", "refs/merge-requests/8/head"],
  ["unsupported merged-results ref", "merge_request_event", "refs/merge-requests/7/merge"],
]) test(`${name} refuses even when expected, pipeline and job refs agree`, () => {
  const f = fixture();
  f.expected.pipelineSource = f.records.pipeline.source = source;
  f.expected.pipelineRef = f.records.pipeline.ref = f.records.jobs[0].pipeline.ref = ref;
  const result = run(reseal(f));
  assert.equal(result.status, "refused");
  assert.equal(result.reasonCode, "expected_binding_invalid");
  assert.equal(result.authority, false);
});

for (const [name, change] of [
  ["project ID", f => { f.records.project.id++; }],
  ["repository", f => { f.records.project.web_url += "-other"; }],
  ["project path", f => { f.records.project.path_with_namespace = "other/hub"; }],
  ["MR IID", f => { f.records.mergeRequest.iid++; }],
  ["MR target project", f => { f.records.mergeRequest.target_project_id++; }],
  ["fork source", f => { f.records.mergeRequest.source_project_id++; }],
  ["source branch", f => { f.records.mergeRequest.source_branch = "other"; }],
  ["target branch", f => { f.records.mergeRequest.target_branch = "other"; }],
  ["MR head", f => { f.records.mergeRequest.sha = TARGET; }],
  ["diff head", f => { f.records.mergeRequest.diff_refs.head_sha = TARGET; }],
  ["source branch head", f => { f.records.sourceBranch.commit.id = TARGET; }],
  ["target tip", f => { f.records.targetBranch.commit.id = HEAD; }],
  ["unprotected target", f => { f.records.targetBranch.protected = false; }],
  ["draft", f => { f.records.mergeRequest.draft = true; }],
  ["conflicts", f => { f.records.mergeRequest.has_conflicts = true; }],
  ["closed MR", f => { f.records.mergeRequest.state = "closed"; }],
  ["foreign pipeline", f => { f.records.pipeline.project_id++; }],
  ["different pipeline", f => { f.records.mergeRequest.head_pipeline.id++; }],
  ["merged-result SHA", f => { f.records.pipeline.sha = TARGET; }],
  ["unselected pipeline source", f => { f.records.pipeline.source = "push"; }],
  ["different pipeline ref", f => { f.records.pipeline.ref = "main"; }],
  ["wrong job head", f => { f.records.jobs[0].commit.id = TARGET; }],
  ["wrong job pipeline", f => { f.records.jobs[0].pipeline.id++; }],
  ["wrong job name", f => { f.records.jobs[0].name = "other"; }],
  ["wrong job stage", f => { f.records.jobs[0].stage = "other"; }],
  ["allowed failure", f => { f.records.jobs[0].allow_failure = true; }],
  ["duplicate job", f => { f.records.jobs.push({ ...f.records.jobs[0] }); }],
]) test(`${name} mismatch refuses even with otherwise optimistic success records`, () => {
  const f = fixture(); change(f);
  const result = run(reseal(f));
  assert.equal(result.status, "refused"); assert.equal(result.authority, false);
});

for (const state of ["failed", "canceled", "skipped", "manual"]) test(`pipeline ${state} is not a successful pipeline`, () => {
  const f = fixture(); f.records.pipeline.status = state;
  assert.equal(run(reseal(f)).status, "refused");
});
for (const state of ["failed", "canceled", "skipped", "manual"]) test(`required job ${state} is not a pass`, () => {
  const f = fixture(); f.records.jobs[0].status = state;
  assert.equal(run(reseal(f)).status, "refused");
});

for (const [name, change] of [
  ["missing record", f => { delete f.records.pipeline; }],
  ["missing job", f => { f.records.jobs = []; }],
  ["running pipeline", f => { f.records.pipeline.status = "running"; }],
  ["pending job", f => { f.records.jobs[0].status = "pending"; }],
  ["async mergeability", f => { f.records.mergeRequest.detailed_merge_status = "checking"; }],
  ["missing original", f => { f.original = null; }],
  ["unknown submission", f => { f.original.submitted = null; }],
  ["unknown terminal", f => { f.original.parentTerminal.status = null; }],
  ["missing closure", f => { f.original.parentTerminal.ownedChildrenJoined = false; }],
  ["missing retained result", f => { f.original.parentTerminal.resultRef = null; }],
]) test(`${name} remains explicitly unknown`, () => {
  const f = fixture(); change(f);
  const result = f.original ? run(reseal(f)) : run(f);
  assert.equal(result.status, "unknown"); assert.equal(result.authority, false);
});

for (const [name, change] of [
  ["original attempt", f => { f.original.attemptId = "2".repeat(32); }],
  ["original claim", f => { f.original.claimSha = TARGET; }],
  ["original policy", f => { f.original.policySha256 = "2".repeat(64); }],
  ["original producer", f => { f.original.executorRefSha256 = "2".repeat(64); }],
  ["result digest", f => { f.original.resultSha256 = "2".repeat(64); }],
  ["failed original", f => { f.original.parentTerminal.status = 1; }],
  ["signaled original", f => { f.original.parentTerminal.status = null; f.original.parentTerminal.signal = "SIGTERM"; }],
  ["spawn error", f => { f.original.parentTerminal.spawnError = "EACCES"; }],
  ["not submitted", f => { f.original.submitted = false; }],
]) test(`${name} cannot be replaced by a success label`, () => {
  const f = fixture(); change(f); assert.equal(run(f).status, "refused");
});

test("missing or ambiguous requirements cannot create an empty green check set", () => {
  for (const requiredJobs of [[], null, [{ id: 501, name: "review-hub-smoke", stage: "test" }, { id: 501, name: "other", stage: "test" }]]) {
    const f = fixture(); f.expected.requiredJobs = requiredJobs; assert.equal(run(f).status, "refused");
  }
});

test("an array that stringifies to a digest cannot bind the original claim or policy", () => {
  for (const field of ["claimSha", "policySha256", "executorRefSha256"]) {
    const f = fixture();
    f.expected.original[field] = f.original[field] = [f.original[field]];
    assert.equal(run(f).status, "refused");
  }
});

test("missing primitive metadata remains unknown rather than becoming optimistic false/zero", () => {
  for (const drop of [f => delete f.records.targetBranch.protected, f => delete f.records.mergeRequest.draft,
    f => delete f.records.mergeRequest.has_conflicts, f => delete f.records.jobs[0].allow_failure]) {
    const f = fixture(); drop(f); assert.equal(run(reseal(f)).status, "unknown");
  }
});

test("non-JSON objects, getters and status prose supply no evidence authority", () => {
  let calls = 0;
  const f = fixture();
  Object.defineProperty(f.records.project, "id", { enumerable: true, get() { calls++; return 101; } });
  assert.equal(run(f).status, "refused"); assert.equal(calls, 0);
  assert.equal(inspect("all checks green", f.expected, f.original).status, "refused");
  const g = fixture(); g.records.project = new Proxy(g.records.project, {});
  assert.equal(run(g).status, "refused");
});

test("a sparse array with compensating extra properties is refused without traversing a missing job", () => {
  const f = fixture();
  f.records.jobs = new Array(1);
  f.records.jobs.extra = "not a JSON array element";
  assert.equal(run(reseal(f)).status, "refused");
});

test("consistent fixture data never claims authenticity, freshness, approvals or merge authority", () => {
  const result = run(fixture());
  assert.equal(result.authority, false);
  assert.ok(result.unverified.includes("record authenticity and freshness"));
  assert.ok(result.unverified.includes("required-check policy and complete job inventory"));
  assert.ok(result.unverified.includes("independent review, local full preflight and breadth"));
  assert.ok(result.unverified.includes("merge permission and immediate expected-tip currentness"));
});
