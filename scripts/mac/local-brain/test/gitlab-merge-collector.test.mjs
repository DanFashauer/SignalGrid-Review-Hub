import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import test from "node:test";
import { collectGitLabMergeReadback } from "../../../lib/gitlab-merge-collector.mjs";
import * as mergeCollector from "../../../lib/gitlab-merge-collector.mjs";
import { inspectGitLabMergeEvidence } from "../../../lib/gitlab-merge-evidence.mjs";

const URL = "https://gitlab.com/fixture/review-hub";
const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const API = "https://gitlab.com/api/v4/projects/101";
const ref = "refs/merge-requests/7/head";
const sha256 = value => createHash("sha256").update(value).digest("hex");

function fixture() {
  const expected = {
    projectId: 101, repositoryUrl: URL, mergeRequestIid: 7, sourceBranch: "codex/fixture", targetBranch: "SignalGrid_Alpha",
    headSha: HEAD, targetSha: BASE, pipelineId: 201, pipelineRef: ref, pipelineSource: "merge_request_event",
    requiredJobs: [{ id: 301, name: "review-hub-smoke", stage: "test" }, { id: 302, name: "review-hub-validation", stage: "test" }],
    original: { attemptId: "c".repeat(32), unit: "pass:4", lane: "cloud-final", head: HEAD,
      claimSha: "d".repeat(40), policySha256: "e".repeat(64), executorRefSha256: "f".repeat(64) },
  };
  const pipeline = { id: 201, project_id: 101, sha: HEAD, ref, source: "merge_request_event",
    status: "success", web_url: URL + "/-/pipelines/201" };
  const mr = {
    iid: 7, project_id: 101, source_project_id: 101, target_project_id: 101, web_url: URL + "/-/merge_requests/7",
    source_branch: expected.sourceBranch, target_branch: expected.targetBranch, sha: HEAD, diff_refs: { head_sha: HEAD },
    state: "opened", draft: false, has_conflicts: false, detailed_merge_status: "mergeable",
    head_pipeline: { id: 201, sha: HEAD, status: "success" },
  };
  const makeJob = (id, name, extra = {}) => ({
    id, name, stage: "test", status: "success", allow_failure: false, commit: { id: HEAD },
    pipeline: { id: 201, project_id: 101, sha: HEAD, ref }, web_url: URL + "/-/jobs/" + id, ...extra,
  });
  const smoke = makeJob(301, "review-hub-smoke");
  const validation = makeJob(302, "review-hub-validation");
  const optional = makeJob(303, "optional-diagnostics", { allow_failure: true, status: "failed" });
  const firstPage = [optional, ...Array.from({ length: 98 }, (_, i) => makeJob(400 + i, "optional-" + i)), smoke];
  const project = {
    id: 101, web_url: URL, path_with_namespace: "fixture/review-hub", visibility: "private",
    only_allow_merge_if_pipeline_succeeds: true, only_allow_merge_if_all_discussions_are_resolved: true,
    allow_merge_on_skipped_pipeline: false,
  };
  const sourceBranch = { name: expected.sourceBranch, commit: { id: HEAD } };
  const targetBranch = { name: expected.targetBranch, commit: { id: BASE }, protected: true };
  const jobsPage = page => API + "/pipelines/201/jobs?per_page=100&page=" + page + "&include_retried=false";
  const replies = new Map([
    [API, { data: project }],
    [API + "/merge_requests/7", { data: mr }],
    [API + "/repository/branches/codex%2Ffixture", { data: sourceBranch }],
    [API + "/repository/branches/SignalGrid_Alpha", { data: targetBranch }],
    [API + "/pipelines/201", { data: pipeline }],
    [jobsPage(1), { data: firstPage, pagination: { page: 1, nextPage: 2, total: 101 } }],
    [jobsPage(2), { data: [validation], pagination: { page: 2, nextPage: null, total: 101 } }],
  ]);
  const calls = [];
  const get = request => {
    assert.deepEqual(request, { method: "GET", url: request.url, redirect: "error" });
    calls.push(request.url);
    const reply = replies.get(request.url);
    assert.ok(reply, "only the selected endpoint may be read");
    return { status: reply.status === undefined ? 200 : reply.status, url: reply.url ?? request.url,
      body: JSON.stringify(reply.data), ...(Object.hasOwn(reply, "pagination") ? { pagination: reply.pagination } : {}) };
  };
  const collect = (read = get) => {
    const { original, ...selection } = expected;
    return collectGitLabMergeReadback(selection, read);
  };
  return { expected, mr, pipeline, project, targetBranch, optional, validation, smoke, calls, get, collect, replies, jobsPage };
}

test("a complete inventory retains raw reads and supplies only the pinned jobs to the untouched verifier", () => {
  const f = fixture();
  const r = f.collect();
  assert.equal(r.status, "collected");
  assert.equal(r.authority, false);
  assert.equal(r.diagnostic.classification, "jobs_not_successful", "the optional job's failure remains visible");
  assert.deepEqual(r.records.jobs.map(j => j.id), [301, 302]);
  assert.equal(r.inventory.length, 101);
  assert.deepEqual(r.reads.filter(x => x.pagination).map(x => x.pagination.page), [1, 2]);
  assert.equal(r.reads.find(x => x.url === f.jobsPage(1)).body, JSON.stringify(f.replies.get(f.jobsPage(1)).data));
  assert.equal(f.calls.at(-1), API + "/merge_requests/7");
  assert.equal(inspectGitLabMergeEvidence(r.records, f.expected).status, "unknown", "collection cannot issue its own custody receipt");
  const original = { ...f.expected.original, submitted: true, resultSha256: sha256(JSON.stringify(r.records)),
    parentTerminal: { status: 0, signal: null, spawnError: null, ownedChildrenJoined: true, resultRef: "1".repeat(64) } };
  assert.equal(inspectGitLabMergeEvidence(r.records, f.expected, original).status, "consistent");
});

test("the zero-job result remains diagnostic and cannot produce merge records", () => {
  const f = fixture();
  Object.assign(f.pipeline, { status: "failed", started_at: null });
  f.replies.set(f.jobsPage(1), { data: [], pagination: { page: 1, nextPage: null, total: 0 } });
  const r = f.collect();
  assert.equal(r.diagnostic.classification, "pre_job_failure_observed");
  assert.equal(r.status, "required_jobs_missing");
  assert.equal(r.records, null);
});

for (const [name, change, code] of [
  ["missing next-page evidence", f => { delete f.replies.get(f.jobsPage(2)).pagination; }, "job_inventory_incomplete"],
  ["skipped page", f => { f.replies.get(f.jobsPage(1)).pagination.nextPage = 3; }, "job_inventory_incomplete"],
  ["false terminal", f => { f.replies.get(f.jobsPage(1)).pagination.nextPage = null; }, "job_inventory_incomplete"],
  ["short nonterminal page", f => { f.replies.get(f.jobsPage(1)).data.shift(); for (const n of [1, 2]) f.replies.get(f.jobsPage(n)).pagination.total = 100; }, "job_inventory_incomplete"],
  ["changed total", f => { f.replies.get(f.jobsPage(2)).pagination.total = 102; }, "job_inventory_incomplete"],
  ["malformed page items", f => { f.replies.get(f.jobsPage(2)).data = { message: "rate limited" }; }, "jobs_payload_invalid"],
  ["job duplicated across pages", f => { f.replies.get(f.jobsPage(1)).data[0] = f.validation; }, "jobs_payload_ambiguous"],
  ["foreign job pipeline", f => { f.validation.pipeline.id = 999; }, "job_binding_mismatch"],
  ["same-named runner result with different ID", f => { f.optional.name = f.smoke.name; }, "required_jobs_ambiguous"],
  ["protected target moved", f => { f.targetBranch.commit.id = "9".repeat(40); }, "source_binding_mismatch"],
  ["project identity differs", f => { f.project.id = 999; }, "source_binding_mismatch"],
  ["different pipeline revision", f => { f.pipeline.sha = "9".repeat(40); }, "pipeline_binding_mismatch"],
  ["same revision but different MR head pipeline", f => { f.mr.head_pipeline.id = 299; }, "source_binding_mismatch"],
  ["credential refused on a later page", f => { Object.assign(f.replies.get(f.jobsPage(2)), { status: 403, data: { message: "Forbidden" } }); }, "api_access_denied"],
  ["HTTP 200 from a different URL", f => { f.replies.get(f.jobsPage(2)).url = f.jobsPage(1); }, "api_read_unverified"],
]) test(name + " never yields merge records", () => {
  const f = fixture();
  change(f);
  const result = f.collect();
  assert.equal(result.status, code);
  assert.equal(result.records, null);
  assert.equal(result.authority, false);
});

test("a moved merge request during jobs collection refuses a mixed snapshot", () => {
  const f = fixture();
  const result = f.collect(request => {
    if (request.url === f.jobsPage(2)) f.mr.head_pipeline.id = 299;
    return f.get(request);
  });
  assert.equal(result.status, "source_moved");
  assert.equal(result.records, null);
});

test("a native connector can retain an unexposed HTTP status", () => {
  const f = fixture();
  f.replies.get(API + "/pipelines/201").status = null;
  const r = f.collect();
  assert.equal(r.status, "collected");
  assert.equal(r.diagnostic.httpStatus.pipeline, null);
  assert.equal(r.authority, false);
});

test("invalid selection causes no transport effect", () => {
  const f = fixture();
  f.expected.pipelineRef = "refs/merge-requests/8/head";
  assert.equal(f.collect().status, "selection_invalid");
  assert.deepEqual(f.calls, []);
});

test("first discovery needs neither job IDs nor an original claim and never produces merge records", () => {
  const f = fixture();
  const { original, requiredJobs, ...selection } = f.expected;
  const result = collectGitLabMergeReadback(selection, f.get);
  assert.equal(result.status, "inventory_collected");
  assert.equal(result.inventory.length, 101);
  assert.equal(result.records, null);
  assert.equal(result.authority, false);
});

test("a pre-job failure can be diagnosed without inventing required job IDs", () => {
  const f = fixture();
  const { original, requiredJobs, ...selection } = f.expected;
  Object.assign(f.pipeline, { status: "failed", started_at: null });
  f.replies.set(f.jobsPage(1), { data: [], pagination: { page: 1, nextPage: null, total: 0 } });
  const result = collectGitLabMergeReadback(selection, f.get);
  assert.equal(result.status, "pre_job_failure_observed");
  assert.equal(result.records, null);
  assert.deepEqual(result.inventory, []);
});

test("losing target protection during the jobs scan invalidates the result", () => {
  const f = fixture();
  const result = f.collect(request => {
    if (request.url === f.jobsPage(2)) f.targetBranch.protected = false;
    return f.get(request);
  });
  assert.equal(result.status, "source_moved");
  assert.equal(result.records, null);
});

test("a page cap with more jobs to read does not count as completion", () => {
  const f = fixture();
  const result = f.collect(request => {
    if (!request.url.includes("/jobs?")) return f.get(request);
    const page = Number(new globalThis.URL(request.url).searchParams.get("page"));
    const data = Array.from({ length: 100 }, (_, n) => ({ ...f.smoke, id: 1000 + (page - 1) * 100 + n }));
    f.replies.set(request.url, { data, pagination: { page, nextPage: page + 1, total: null } });
    return f.get(request);
  });
  assert.equal(result.status, "job_inventory_incomplete");
  assert.equal(result.records, null);
  assert.equal(f.calls.filter(url => url.includes("/jobs?")).length, 20);
});

test("an asynchronous read rejection is contained and cannot yield evidence", () => {
  const f = fixture();
  const result = f.collect(() => Promise.reject(new Error("original transport secret")));
  assert.equal(result.status, "api_read_unverified");
  assert.equal(result.records, null);
  assert.deepEqual(result.reads, []);
});

function collectReviewHub(f, overrides = {}) {
  const { original, requiredJobs, ...selection } = f.expected;
  assert.equal(typeof mergeCollector.collectGitLabReviewHubDeliveryReadback, "function",
    "GitLab Review Hub must bind the required checks itself");
  return mergeCollector.collectGitLabReviewHubDeliveryReadback({ ...selection, ...overrides }, f.get);
}

test("GitLab delivery binds both required jobs from the complete current merge request inventory", () => {
  const f = fixture();
  const result = collectReviewHub(f);
  assert.equal(result.status, "collected");
  assert.equal(result.authority, false);
  assert.deepEqual(result.requiredJobs, f.expected.requiredJobs);
  assert.deepEqual(result.records.jobs, [f.smoke, f.validation]);
  assert.equal(result.diagnostic.classification, "jobs_not_successful", "an optional failure stays visible");
  const expected = { ...f.expected, requiredJobs: result.requiredJobs };
  assert.equal(inspectGitLabMergeEvidence(result.records, expected).status, "unknown");
  const original = { ...expected.original, submitted: true, resultSha256: sha256(JSON.stringify(result.records)),
    parentTerminal: { status: 0, signal: null, spawnError: null, ownedChildrenJoined: true, resultRef: "1".repeat(64) } };
  assert.equal(inspectGitLabMergeEvidence(result.records, expected, original).status, "consistent");
});

test("a completed smoke-only pipeline cannot supply the required GitLab delivery records", () => {
  const f = fixture();
  f.replies.set(f.jobsPage(1), { data: [f.smoke], pagination: { page: 1, nextPage: null, total: 1 } });
  const result = collectReviewHub(f);
  assert.equal(result.diagnostic.classification, "records_collected");
  assert.equal(result.status, "required_jobs_missing");
  assert.equal(result.records, null);
});

test("web pipelines and caller-supplied check substitutions refuse before reading GitLab", () => {
  const f = fixture();
  for (const overrides of [
    { pipelineSource: "web", pipelineRef: f.expected.sourceBranch },
    { requiredJobs: [f.expected.requiredJobs[0]] },
    { targetBranch: "main" },
  ]) {
    assert.equal(collectReviewHub(f, overrides).status, "selection_invalid");
    assert.deepEqual(f.calls, []);
  }
});

for (const [name, change, status] of [
  ["optional validation", f => { f.validation.allow_failure = true; }, "required_job_policy_mismatch"],
  ["renamed validation stage", f => { f.validation.stage = "deploy"; }, "required_job_policy_mismatch"],
  ["duplicate validation names across stages", f => { f.optional.name = f.validation.name; f.optional.stage = "deploy"; }, "required_jobs_ambiguous"],
  ["partial job listing", f => { delete f.replies.get(f.jobsPage(2)).pagination; }, "job_inventory_incomplete"],
]) test(name + " cannot supply the required delivery records", () => {
  const f = fixture();
  change(f);
  const result = collectReviewHub(f);
  assert.equal(result.status, status);
  assert.equal(result.records, null);
});

test("the Review Hub collector requires GitLab to enforce pipeline success and resolved discussions", () => {
  for (const setting of ["only_allow_merge_if_pipeline_succeeds", "only_allow_merge_if_all_discussions_are_resolved",
    "allow_merge_on_skipped_pipeline"]) {
    const f = fixture();
    f.project[setting] = !f.project[setting];
    const result = collectReviewHub(f);
    assert.equal(result.status, "project_merge_policy_unverified");
    assert.equal(result.records, null);
    assert.deepEqual(f.calls, [API]);
  }
});

test("a change to project merge protections during collection refuses the current evidence", () => {
  const f = fixture();
  const get = f.get;
  f.get = request => {
    if (request.url === f.jobsPage(2)) f.project.only_allow_merge_if_pipeline_succeeds = false;
    return get(request);
  };
  const result = collectReviewHub(f);
  assert.equal(result.status, "project_merge_policy_unverified");
  assert.equal(result.records, null);
  assert.equal(f.calls.at(-1), API);
});

function retainedQualificationFixture() {
  const f = fixture();
  f.mr.draft = true;
  f.mr.work_in_progress = true;
  f.mr.detailed_merge_status = "draft_status";
  f.mr.diff_refs.base_sha = "8".repeat(40);
  f.mr.diff_refs.start_sha = BASE;
  const prior = collectReviewHub(f);
  assert.equal(prior.status, "collected");
  assert.deepEqual(prior.requiredJobs, f.expected.requiredJobs);
  const original = {
    ...f.expected.original, submitted: true, resultSha256: sha256(JSON.stringify(prior.records)),
    parentTerminal: { status: 0, signal: null, spawnError: null, ownedChildrenJoined: true, resultRef: "1".repeat(64) },
  };
  assert.equal(inspectGitLabMergeEvidence(prior.records, f.expected, original).reasonCode, "merge_request_not_ready",
    "the landing inspector must continue to hold the draft");
  f.calls.length = 0;
  return { ...f, original };
}

test("native qualification can observe the exact closed draft jobs without requiring landing readiness", () => {
  const f = retainedQualificationFixture();
  assert.equal(typeof mergeCollector.collectGitLabReviewHubQualificationEvidence, "function");
  const result = mergeCollector.collectGitLabReviewHubQualificationEvidence({ expected: f.expected, original: f.original, get: f.get });
  const { original, ...expected } = f.expected;
  assert.deepEqual(result, {
    schema: "signalgrid-gitlab-native-qualification/v1",
    status: "observed", reasonCode: null, evidenceOnly: true, authority: false,
    evidence: { ...expected, diffBaseSha: f.mr.diff_refs.base_sha,
      originalAttemptId: original.attemptId, originalResultSha256: f.original.resultSha256,
      originalResultRef: f.original.parentTerminal.resultRef },
  });
  assert.ok(Object.isFrozen(result.evidence));
  assert.ok(Object.isFrozen(result.evidence.requiredJobs));
  assert.ok(f.calls.includes(f.jobsPage(2)), "the positive must cross the complete paged native job inventory");
});

function qualify(f, overrides = {}) {
  return mergeCollector.collectGitLabReviewHubQualificationEvidence({
    expected: f.expected, original: f.original, get: f.get, ...overrides,
  });
}

function assertQualificationHeld(result, reasonCode) {
  assert.deepEqual(result, {
    schema: "signalgrid-gitlab-native-qualification/v1", status: "held", reasonCode,
    evidenceOnly: true, authority: false, evidence: null,
  });
}

test("qualification refuses an absent or unjoined original before contacting the selected reader", () => {
  const f = retainedQualificationFixture();
  assertQualificationHeld(qualify(f, { original: null }), "original_result_missing");
  assertQualificationHeld(qualify(f, {
    original: { ...f.original, parentTerminal: { ...f.original.parentTerminal, ownedChildrenJoined: false } },
  }), "original_terminal_or_closure_unknown");
  assertQualificationHeld(qualify(f, {
    original: { ...f.original, parentTerminal: { ...f.original.parentTerminal, status: 1 } },
  }), "original_not_successful");
  assert.deepEqual(f.calls, []);
});

test("qualification rejects mismatched, empty or invented retained job selection", () => {
  const f = retainedQualificationFixture();
  assertQualificationHeld(qualify(f, { expected: { ...f.expected, requiredJobs: [] } }), "expected_binding_invalid");
  const oneInventedJob = { ...f.expected.requiredJobs[1], id: 303 };
  assertQualificationHeld(qualify(f, {
    expected: { ...f.expected, requiredJobs: [f.expected.requiredJobs[0], oneInventedJob] },
  }), "required_jobs_binding_mismatch");
});

test("a registered GET cannot replace the independently retained result digest while collecting records", () => {
  const f = retainedQualificationFixture();
  f.mr.title = "updated fixture title";
  const changed = collectReviewHub(f);
  const newDigest = sha256(JSON.stringify(changed.records));
  assert.notEqual(newDigest, f.original.resultSha256);
  delete f.mr.title;
  const get = f.get;
  const result = qualify(f, { get(request) {
    f.mr.title = "updated fixture title";
    f.original.resultSha256 = newDigest;
    return get(request);
  } });
  assertQualificationHeld(result, "original_result_digest_mismatch");
});

for (const [name,change,code] of [
  ["fork MR source project", f => { f.mr.source_project_id = 102; }, "source_binding_mismatch"],
  ["missing branch protection", f => { f.targetBranch.protected = false; }, "source_binding_mismatch"],
  ["optional validation job", f => { f.validation.allow_failure = true; }, "required_job_policy_mismatch"],
  ["empty job inventory", f => {
    f.replies.set(f.jobsPage(1), { data: [], pagination: { page: 1, nextPage: null, total: 0 } });
  }, "required_jobs_missing"],
  ["an unavailable terminal job page", f => { delete f.replies.get(f.jobsPage(2)).pagination; }, "job_inventory_incomplete"],
]) test(`native qualification holds for ${name}`, () => {
  const f = retainedQualificationFixture();
  change(f);
  assertQualificationHeld(qualify(f), code);
});

for (const [name,change] of [
  ["current protected target", f => { f.targetBranch.commit.id = "9".repeat(40); }],
  ["current source head", f => {
    f.replies.get(API + "/repository/branches/codex%2Ffixture").data.commit.id = "9".repeat(40);
  }],
  ["current git diff base", f => { f.mr.diff_refs.base_sha = "9".repeat(40); }],
]) test(`native qualification refuses ${name} moving during the read`, () => {
  const f = retainedQualificationFixture();
  assertQualificationHeld(qualify(f, { get(request) {
    if (request.url === f.jobsPage(2)) change(f);
    return f.get(request);
  } }), "source_moved");
});

function retainCurrentRecords(f) {
  const collected = collectReviewHub(f);
  assert.equal(collected.status, "collected");
  return { ...f.original, resultSha256: sha256(JSON.stringify(collected.records)) };
}

test("a successfully retained read of a failed pipeline job does not qualify the job", () => {
  const f = retainedQualificationFixture();
  f.validation.status = "failed";
  assertQualificationHeld(qualify(f, { original: retainCurrentRecords(f) }), "required_job_not_successful");
});

test("a completed original still needs an actual private project and observed diff base", () => {
  const f = retainedQualificationFixture();
  f.project.visibility = "public";
  assertQualificationHeld(qualify(f, { original: retainCurrentRecords(f) }), "project_visibility_unverified");
  f.project.visibility = "private";
  delete f.mr.diff_refs.base_sha;
  assertQualificationHeld(qualify(f, { original: retainCurrentRecords(f) }), "diff_base_unverified");
});

test("a web pipeline and author-provided authority flags cannot create native qualification", () => {
  const f = retainedQualificationFixture();
  assertQualificationHeld(qualify(f, { expected: {
    ...f.expected, pipelineSource: "web", pipelineRef: f.expected.sourceBranch,
  } }), "selection_invalid");
  assertQualificationHeld(qualify(f, { authority: true }), "selection_invalid");
  assert.deepEqual(f.calls, []);
});

for (const [label,collect] of [
  ["generic merge", (f, get) => f.collect(get)],
  ["Review Hub delivery", (f, get) => collectReviewHub({ ...f, get })],
]) test(`legacy ${label} collection retains its diff-base behavior`, () => {
  const f = fixture();
  f.mr.diff_refs.base_sha = BASE;
  const get = f.get;
  const moving = request => {
    if (request.url === f.jobsPage(2)) f.mr.diff_refs.base_sha = "8".repeat(40);
    return get(request);
  };
  const result = collect(f, moving);
  assert.equal(result.status, "collected");
});

test("qualification cannot use a privately visible final project after an initial public observation", () => {
  const f = retainedQualificationFixture();
  f.project.visibility = "public";
  assertQualificationHeld(qualify(f, { get(request) {
    if (request.url === f.jobsPage(2)) f.project.visibility = "private";
    return f.get(request);
  } }), "project_visibility_unverified");
  assert.deepEqual(f.calls, [API]);
});

test("qualification withholds an exact source when final private project visibility is lost", () => {
  const f = retainedQualificationFixture();
  assertQualificationHeld(qualify(f, { get(request) {
    if (request.url === f.jobsPage(2)) f.project.visibility = "public";
    return f.get(request);
  } }), "project_visibility_unverified");
});

const captureSchema = "signalgrid-private-gitlab-qualification-capture-receipt/v1";
const captureIntentSchema = "signalgrid-private-gitlab-qualification-capture-intent/v1";

function capturedQualificationFixture() {
  const f = retainedQualificationFixture();
  const prior = collectReviewHub(f);
  assert.equal(prior.status, "collected");
  f.calls.length = 0;
  const { original, requiredJobs, ...selection } = f.expected;
  const captureId = "9".repeat(32), registrationSha256 = "8".repeat(64);
  const intent = JSON.stringify({ schema: captureIntentSchema, captureId, registrationSha256, selection, requiredJobs });
  const records = JSON.stringify(prior.records);
  const sealed = { schema: captureSchema, status: "captured", evidenceOnly: true, authority: false,
    captureId, registrationSha256, intentSha256: sha256(intent),
    records: { name: `qualification-${captureId}.records.json`, sha256: sha256(records), bytes: Buffer.byteLength(records) },
    parentTerminal: { status: 0, signal: null, spawnError: null, ownedChildrenJoined: true, resultRef: sha256(records) } };
  const receipt = JSON.stringify(sealed);
  const captureBinding = { captureId, registrationSha256, intentSha256: sha256(intent),
    receiptSha256: sha256(receipt), recordsSha256: sha256(records) };
  return { ...f, expected: { ...selection, requiredJobs, capture: captureBinding }, oldExpected: f.expected,
    prior, sealed, captured: { intent, receipt, records } };
}

const collectCapture = (f, changes = {}) => mergeCollector.collectGitLabReviewHubQualificationEvidence({
  expected: f.expected, capture: f.captured, get: f.get, ...changes,
});

test("native qualification accepts a distinct closed hosted capture as evidence only", () => {
  const f = capturedQualificationFixture();
  const { capture, ...selected } = f.expected;
  const result = collectCapture(f);
  assert.deepEqual(result, { schema: "signalgrid-gitlab-native-qualification/v1", status: "observed", reasonCode: null,
    evidenceOnly: true, authority: false,
    evidence: { ...selected, diffBaseSha: f.mr.diff_refs.base_sha, origin: { schema: captureSchema, ...capture } } });
  assert(Object.isFrozen(result.evidence.origin));
  assert(f.calls.includes(f.jobsPage(2)));
});

test("the native entry receives a retained capture before reaching its actual checkout gate", () => {
  const { expected, captured, replies, jobsPage } = capturedQualificationFixture();
  const native = import.meta.resolve("../../../lib/gitlab-native-preflight.mjs");
  const child = spawnSync(process.execPath, ["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    import { readFileSync } from "node:fs";
    import { runGitLabNativePreflight } from ${JSON.stringify(native)};
    const { expected, capture, replies } = JSON.parse(readFileSync(0, "utf8"));
    const responses = new Map(replies);
    const calls = [];
    const result = await runGitLabNativePreflight({ expected, capture, get(request) {
      assert.deepEqual(request, { method: "GET", url: request.url, redirect: "error" });
      calls.push(request.url);
      const reply = responses.get(request.url);
      assert.ok(reply, "only the selected endpoint may be read");
      return { status: 200, url: request.url, body: JSON.stringify(reply.data),
        ...(reply.pagination ? { pagination: reply.pagination } : {}) };
    } });
    console.log(JSON.stringify({ result, calls }));
  `], {
    input: JSON.stringify({ expected, capture: captured, replies: [...replies] }),
    // This is a local native context fixture, even when the collector suite runs on CI.
    env: { PATH: "/usr/bin:/bin" },
    encoding: "utf8",
    timeout: 15_000,
  });
  assert.ifError(child.error);
  assert.equal(child.status, 0, child.stderr);
  const { result, calls } = JSON.parse(child.stdout);
  assert.equal(result.reasonCode, "checkout_unverified");
  assert.equal(result.evidenceOnly, true);
  assert.equal(result.authority, false);
  assert(calls.includes(jobsPage(2)));
});

test("the capture origin cannot be passed as a route terminal, mixed with a route, or establish merge evidence", () => {
  const f = capturedQualificationFixture();
  assertQualificationHeld(collectCapture(f, { original: f.original }), "selection_invalid");
  assertQualificationHeld(collectCapture(f, { expected: { ...f.expected, original: f.oldExpected.original } }),
    "capture_binding_invalid");
  assertQualificationHeld(collectCapture(f, { expected: f.oldExpected }), "capture_binding_invalid");
  assert.equal(inspectGitLabMergeEvidence(f.prior.records, f.expected, f.sealed).reasonCode, "expected_binding_invalid");
  assert.equal(inspectGitLabMergeEvidence(f.prior.records, f.oldExpected, f.sealed).reasonCode, "original_result_mismatch");
  assert.deepEqual(f.calls, []);
});

for (const field of ["intent", "receipt", "records"]) test(`an altered capture ${field} cannot use the trusted origin pin`, () => {
  const f = capturedQualificationFixture();
  f.captured[field] += " ";
  assertQualificationHeld(collectCapture(f), "capture_digest_mismatch");
  assert.deepEqual(f.calls, []);
});

test("an independently pinned receipt still requires exact parent closure and positive raw byte count", () => {
  const f = capturedQualificationFixture();
  for (const patch of [
    { parentTerminal: { ...f.sealed.parentTerminal, ownedChildrenJoined: false } },
    { parentTerminal: { ...f.sealed.parentTerminal, resultRef: "f".repeat(64) } },
    { records: { ...f.sealed.records, bytes: f.sealed.records.bytes + 1 } },
    { records: { ...f.sealed.records, name: "../other.records.json" } },
    { authority: true },
  ]) {
    const receipt = JSON.stringify({ ...f.sealed, ...patch });
    const expected = { ...f.expected, capture: { ...f.expected.capture, receiptSha256: sha256(receipt) } };
    assertQualificationHeld(collectCapture(f, { expected, capture: { ...f.captured, receipt } }), "capture_receipt_unverified");
  }
  assert.deepEqual(f.calls, []);
});

test("the retained intent must select the same hosted tuple and required jobs", () => {
  const f = capturedQualificationFixture();
  const expected = { ...f.expected, requiredJobs: f.expected.requiredJobs.map((job, i) => i ? job : { ...job, id: 303 }) };
  assertQualificationHeld(collectCapture(f, { expected }), "capture_intent_mismatch");
  assertQualificationHeld(collectCapture(f, { expected: { ...f.expected, pipelineId: 202 } }), "capture_intent_mismatch");
  assert.deepEqual(f.calls, []);
});

test("a successful capture cannot make a different fresh hosted tuple or bytes qualify", () => {
  const f = capturedQualificationFixture();
  f.mr.title = "hosted title moved after capture";
  assertQualificationHeld(collectCapture(f), "capture_records_changed");
  delete f.mr.title;
  f.validation.allow_failure = true;
  assertQualificationHeld(collectCapture(f), "required_job_policy_mismatch");
});

test("the hosted reader cannot swap the retained capture and its pins during the re-read", () => {
  const f = capturedQualificationFixture();
  const later = capturedQualificationFixture();
  later.mr.title = "different settled read";
  const { capture, requiredJobs, ...selection } = later.expected;
  const laterRecords = JSON.stringify(collectReviewHub(later).records);
  const laterReceipt = JSON.stringify({ ...later.sealed,
    records: { ...later.sealed.records, bytes: Buffer.byteLength(laterRecords), sha256: sha256(laterRecords) },
    parentTerminal: { ...later.sealed.parentTerminal, resultRef: sha256(laterRecords) } });
  const result = collectCapture(f, { get(request) {
    f.mr.title = "different settled read";
    f.captured.records = laterRecords;
    f.captured.receipt = laterReceipt;
    Object.assign(f.expected.capture, { recordsSha256: sha256(laterRecords), receiptSha256: sha256(laterReceipt) });
    return f.get(request);
  } });
  assert.deepEqual(selection, JSON.parse(f.captured.intent).selection);
  assert.deepEqual(requiredJobs, JSON.parse(f.captured.intent).requiredJobs);
  assert.equal(capture.intentSha256, sha256(f.captured.intent));
  assertQualificationHeld(result, "capture_records_changed");
});
