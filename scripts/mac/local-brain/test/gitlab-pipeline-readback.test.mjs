import assert from 'node:assert/strict';
import test from 'node:test';
import { observeGitLabPipelineReadback as observe } from '../../../lib/gitlab-pipeline-readback.mjs';

const HEAD = 'a'.repeat(40), OTHER = 'b'.repeat(40);
function fixture() {
  return {
    expected: { projectId: 101, pipelineId: 301, headSha: HEAD,
      pipelineRef: 'refs/merge-requests/7/head', pipelineSource: 'merge_request_event' },
    collection: { pipelineRead: { outcome: 'received', httpStatus: 200 },
      jobsRead: { outcome: 'received', httpStatus: 200 }, jobsComplete: true },
    records: { pipeline: { id: 301, project_id: 101, sha: HEAD,
      ref: 'refs/merge-requests/7/head', source: 'merge_request_event', status: 'success',
      started_at: '2026-12-01T12:00:00Z' },
    jobs: [{ id: 501, status: 'success', commit: { id: HEAD },
      pipeline: { id: 301, project_id: 101, sha: HEAD, ref: 'refs/merge-requests/7/head' } }] },
  };
}
const run = f => observe(f.records, f.expected, f.collection);
function check(f, classification) {
  const result = run(f);
  assert.equal(result.classification, classification);
  assert.equal(result.authority, false);
  assert.equal(result.evidenceOnly, true);
  assert.equal(result.validation, 'not_evaluated');
  assert.equal(Object.hasOwn(result, 'ok'), false);
  return result;
}

test('same-head terminal records are collection diagnostics only and inputs stay unchanged', () => {
  const f = fixture(), before = JSON.stringify(f);
  check(f, 'records_collected');
  assert.equal(JSON.stringify(f), before);
});
test('a connector without numeric HTTP status preserves null rather than inventing 200', () => {
  const f = fixture(); f.collection.pipelineRead.httpStatus = f.collection.jobsRead.httpStatus = null;
  assert.deepEqual(check(f, 'records_collected').httpStatus, { pipeline: null, jobs: null });
});

for (const endpoint of ['pipelineRead', 'jobsRead']) {
  for (const status of [401, 403]) test(`${endpoint} HTTP ${status} is access denial, even with stale success-shaped bodies`, () => {
    const f = fixture(); f.collection[endpoint].httpStatus = status;
    assert.equal(check(f, 'api_access_denied').endpoint, endpoint === 'pipelineRead' ? 'pipeline' : 'jobs');
  });
  for (const status of [404, 429, 500]) test(`${endpoint} HTTP ${status} is not an empty successful response`, () => {
    const f = fixture(); f.collection[endpoint].httpStatus = status; check(f, 'api_read_failed');
  });
  test(`${endpoint} connector error with unknown HTTP status remains a failed read`, () => {
    const f = fixture(); f.collection[endpoint] = { outcome: 'error', httpStatus: null };
    assert.equal(check(f, 'api_read_failed').httpStatus[endpoint === 'pipelineRead' ? 'pipeline' : 'jobs'], null);
  });
  test(`${endpoint} unknown outcome does not inherit optimistic cached data`, () => {
    const f = fixture(); f.collection[endpoint].outcome = 'unknown'; check(f, 'api_read_unverified');
  });
}
test('redirects do not establish that the selected endpoint was read', () => {
  const f = fixture(); f.collection.pipelineRead.httpStatus = 302; check(f, 'api_read_unverified');
});

for (const [name, edit] of [
  ['pipeline ID', f => f.records.pipeline.id++],
  ['project', f => f.records.pipeline.project_id++],
  ['head SHA', f => f.records.pipeline.sha = OTHER],
  ['ref', f => f.records.pipeline.ref = 'main'],
  ['event source', f => f.records.pipeline.source = 'push'],
]) test(`${name} mismatch cannot be interpreted as validation of the selected revision`, () => {
  const f = fixture(); edit(f); check(f, 'pipeline_binding_mismatch');
});
for (const [name, body] of [
  ['plain auth error', { message: '401 Unauthorized' }],
  ['structured connector error', { error_code: 'FORBIDDEN', error: 'private error text' }],
]) test(`${name} payload is not pipeline metadata even if the collector mislabels it received`, () => {
  const f = fixture(); f.records.pipeline = body;
  const result = check(f, 'pipeline_binding_mismatch');
  assert.equal(JSON.stringify(result).includes('private error text'), false);
});
test('an error object from the jobs endpoint is never coerced into an empty array', () => {
  const f = fixture(); f.records.jobs = { message: '403 Forbidden' }; check(f, 'jobs_payload_invalid');
});
test('a missing pipeline remains unverified', () => {
  const f = fixture(); f.records.pipeline = null; check(f, 'pipeline_record_unverified');
});

for (const state of ['success', 'failed', 'pending', 'created']) test(`${state} with zero jobs does not supply validation`, () => {
  const f = fixture(); f.records.pipeline.status = state; f.records.jobs = [];
  const result = check(f, 'no_jobs');
  assert.equal(result.jobCount, 0);
  assert.equal(Object.hasOwn(result, 'pendingJobsWithoutAssignedRunner'), false);
});
test('failed, never-started pipeline with complete empty inventory is a pre-job observation, not a cause diagnosis', () => {
  const f = fixture(); f.records.pipeline.status = 'failed'; f.records.pipeline.started_at = null; f.records.jobs = [];
  const result = check(f, 'pre_job_failure_observed');
  assert.equal(Object.hasOwn(result, 'cause'), false);
});
for (const empty of [false, true]) test(`incomplete pagination remains unverified with ${empty ? 'zero' : 'some'} jobs`, () => {
  const f = fixture(); f.collection.jobsComplete = false; if (empty) f.records.jobs = [];
  check(f, 'job_inventory_incomplete');
});
test('missing pagination evidence cannot be silently defaulted to complete', () => {
  const f = fixture(); delete f.collection.jobsComplete; check(f, 'collection_receipt_invalid');
});

for (const [name, edit] of [
  ['commit SHA', f => f.records.jobs[0].commit.id = OTHER],
  ['pipeline ID', f => f.records.jobs[0].pipeline.id++],
  ['project', f => f.records.jobs[0].pipeline.project_id++],
  ['pipeline SHA', f => f.records.jobs[0].pipeline.sha = OTHER],
  ['ref', f => f.records.jobs[0].pipeline.ref = 'main'],
]) test(`job ${name} mismatch is retained`, () => {
  const f = fixture(); edit(f); check(f, 'job_binding_mismatch');
});
test('duplicate job IDs are ambiguous', () => {
  const f = fixture(); f.records.jobs.push(structuredClone(f.records.jobs[0])); check(f, 'jobs_payload_ambiguous');
});
test('a pending unassigned job is observed without asserting runner starvation', () => {
  const f = fixture(); f.records.pipeline.status = f.records.jobs[0].status = 'pending'; f.records.jobs[0].runner = null;
  const result = check(f, 'execution_pending');
  assert.equal(result.pendingJobsWithoutAssignedRunner, 1);
  assert.equal(result.pendingJobsWithUnknownRunner, 0);
  assert.equal(Object.hasOwn(result, 'cause'), false);
});
test('missing runner metadata is not interpreted as an explicitly unassigned runner', () => {
  const f = fixture(); f.records.pipeline.status = f.records.jobs[0].status = 'pending';
  const result = check(f, 'execution_pending');
  assert.equal(result.pendingJobsWithoutAssignedRunner, 0);
  assert.equal(result.pendingJobsWithUnknownRunner, 1);
});
test('a pending job with an identified runner still supplies no cause diagnosis', () => {
  const f = fixture(); f.records.pipeline.status = f.records.jobs[0].status = 'pending'; f.records.jobs[0].runner = { id: 9 };
  const result = check(f, 'execution_pending');
  assert.equal(result.pendingJobsWithoutAssignedRunner, 0);
  assert.equal(result.pendingJobsWithUnknownRunner, 0);
  assert.equal(Object.hasOwn(result, 'cause'), false);
});
for (const runner of [{}, 'invalid', { id: 0 }]) test('malformed runner metadata remains explicitly unknown', () => {
  const f = fixture(); f.records.pipeline.status = f.records.jobs[0].status = 'pending'; f.records.jobs[0].runner = runner;
  const result = check(f, 'execution_pending');
  assert.equal(result.pendingJobsWithoutAssignedRunner, 0);
  assert.equal(result.pendingJobsWithUnknownRunner, 1);
});
for (const state of ['failed', 'canceled', 'skipped', 'manual']) test(`terminal pipeline ${state} is not collected as successful execution`, () => {
  const f = fixture(); f.records.pipeline.status = state; check(f, 'pipeline_not_successful');
});
for (const state of ['failed', 'canceled', 'skipped', 'manual']) test(`job ${state} is not collected as successful execution`, () => {
  const f = fixture(); f.records.jobs[0].status = state; check(f, 'jobs_not_successful');
});
test('a success-labelled pipeline with a running job is incomplete', () => {
  const f = fixture(); f.records.jobs[0].status = 'running'; check(f, 'execution_pending');
});
test('unknown execution states remain unknown', () => {
  const f = fixture(); f.records.pipeline.status = 'new-provider-state'; check(f, 'execution_state_unverified');
});
for (const edit of [f => f.expected.headSha = '', f => f.expected.headSha = '0'.repeat(40),
  f => f.expected.projectId = 0, f => f.expected.pipelineRef = 'main\nother']) test('malformed selection is refused', () => {
  const f = fixture(); edit(f); check(f, 'selection_invalid');
});
for (const status of ['200', 200.5, 99, 600]) test(`malformed HTTP status ${status} stays invalid`, () => {
  const f = fixture(); f.collection.jobsRead.httpStatus = status; check(f, 'collection_receipt_invalid');
});
test('getters and proxies are refused without invoking their behavior', () => {
  const f = fixture(); let called = 0;
  Object.defineProperty(f.records.pipeline, 'sha', { enumerable: true, get() { called++; return HEAD; } });
  check(f, 'input_not_json_data'); assert.equal(called, 0);
  const g = fixture(); g.records = new Proxy(g.records, { ownKeys() { called++; return []; } });
  check(g, 'input_not_json_data'); assert.equal(called, 0);
});
test('sparse and extended arrays are refused', () => {
  const f = fixture(); f.records.jobs = new Array(1); f.records.jobs.extra = 'not a job';
  check(f, 'input_not_json_data');
});
