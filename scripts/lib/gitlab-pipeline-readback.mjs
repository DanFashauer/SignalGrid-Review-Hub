/**
 * Read-only diagnostics for retained GitLab pipeline/job collection results.
 * This is NOT an API client, required-check policy, claim writer or admission gate.
 *
 * Integrate at the current Mac producer's collection boundary, before calling
 * inspectGitLabMergeEvidence with its original, unmodified records and digest.
 * Never derive read outcomes from an empty fallback or parse HTTP codes from prose.
 * Unknown HTTP status stays null. jobsComplete is supplied only after the producer
 * has established pagination completeness. These inputs are data, not attestation.
 *
 * records: { pipeline, jobs }
 * expected: { projectId, pipelineId, headSha, pipelineRef, pipelineSource }
 * collection: { pipelineRead, jobsRead, jobsComplete }
 * each read: { outcome: 'received' | 'error' | 'unknown', httpStatus: number | null }
 *
 * Every result has authority:false and validation:'not_evaluated'. In particular,
 * records_collected means only that the next evidence check can inspect the tuple.
 * It does not establish authenticity, required-job coverage, review or delivery.
 */
import { types } from 'node:util';

const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const exact = (v, keys) => object(v) && Object.keys(v).length === keys.length
  && keys.every(key => Object.hasOwn(v, key));
const id = v => Number.isSafeInteger(v) && v > 0;
const sha = v => typeof v === 'string' && /^(?!0{40}$)[0-9a-f]{40}$/.test(v);
const label = v => typeof v === 'string' && v.length > 0 && v.length <= 240
  && v === v.trim() && !/[\x00-\x1f\x7f]/.test(v);
const active = new Set(['created', 'waiting_for_resource', 'preparing', 'waiting_for_callback',
  'pending', 'running', 'canceling', 'scheduled']);
const states = new Set([...active, 'success', 'failed', 'canceled', 'skipped', 'manual']);
const report = (classification, details = {}) => ({ classification, ...details,
  authority: false, evidenceOnly: true, validation: 'not_evaluated' });

// Inspect JSON data without executing caller getters, proxies or serialization.
function jsonData(value, parents = new Set(), depth = 0) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || types.isProxy(value) || parents.has(value) || depth > 64) return false;
  const proto = Object.getPrototypeOf(value);
  if (Array.isArray(value) ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) return false;
  const keys = Reflect.ownKeys(value);
  if (Array.isArray(value) && (keys.length !== value.length + 1 || !keys.every(key => key === 'length'
    || typeof key === 'string' && /^(?:0|[1-9][0-9]*)$/.test(key) && Number(key) < value.length))) return false;
  parents.add(value);
  try {
    return keys.every(key => {
      if (Array.isArray(value) && key === 'length') return true;
      const entry = Object.getOwnPropertyDescriptor(value, key);
      return typeof key === 'string' && entry?.enumerable && Object.hasOwn(entry, 'value')
        && jsonData(entry.value, parents, depth + 1);
    });
  } finally { parents.delete(value); }
}

const validRead = value => exact(value, ['outcome', 'httpStatus'])
  && ['received', 'error', 'unknown'].includes(value.outcome)
  && (value.httpStatus === null || Number.isInteger(value.httpStatus)
    && value.httpStatus >= 100 && value.httpStatus <= 599);

export function observeGitLabPipelineReadback(records, expected, collection) {
  if (![records, expected, collection].every(value => jsonData(value))) return report('input_not_json_data');
  if (!exact(expected, ['projectId', 'pipelineId', 'headSha', 'pipelineRef', 'pipelineSource'])
    || !id(expected.projectId) || !id(expected.pipelineId) || !sha(expected.headSha)
    || !label(expected.pipelineRef) || !label(expected.pipelineSource)) return report('selection_invalid');
  if (!exact(collection, ['pipelineRead', 'jobsRead', 'jobsComplete'])
    || !validRead(collection.pipelineRead) || !validRead(collection.jobsRead)
    || typeof collection.jobsComplete !== 'boolean') return report('collection_receipt_invalid');

  const httpStatus = { pipeline: collection.pipelineRead.httpStatus, jobs: collection.jobsRead.httpStatus };
  for (const [endpoint, receipt] of [['pipeline', collection.pipelineRead], ['jobs', collection.jobsRead]]) {
    if (receipt.httpStatus === 401 || receipt.httpStatus === 403)
      return report('api_access_denied', { endpoint, httpStatus });
    if (receipt.outcome === 'error' || receipt.httpStatus >= 400)
      return report('api_read_failed', { endpoint, httpStatus });
    if (receipt.outcome !== 'received' || receipt.httpStatus !== null && receipt.httpStatus !== 200)
      return report('api_read_unverified', { endpoint, httpStatus });
  }
  if (!exact(records, ['pipeline', 'jobs']) || !object(records.pipeline))
    return report('pipeline_record_unverified', { httpStatus });
  const { pipeline, jobs } = records;
  const binding = { pipelineId: expected.pipelineId, expectedHeadSha: expected.headSha,
    observedHeadSha: sha(pipeline.sha) ? pipeline.sha : null,
    expectedRef: expected.pipelineRef, observedRef: label(pipeline.ref) ? pipeline.ref : null, httpStatus };
  if (pipeline.id !== expected.pipelineId || pipeline.project_id !== expected.projectId
    || pipeline.sha !== expected.headSha || pipeline.ref !== expected.pipelineRef
    || pipeline.source !== expected.pipelineSource) return report('pipeline_binding_mismatch', binding);
  if (!Array.isArray(jobs)) return report('jobs_payload_invalid', binding);
  if (jobs.some(job => !object(job) || !id(job.id)) || new Set(jobs.map(job => job.id)).size !== jobs.length)
    return report('jobs_payload_ambiguous', binding);
  if (jobs.some(job => job.commit?.id !== expected.headSha || job.pipeline?.id !== expected.pipelineId
    || job.pipeline?.project_id !== expected.projectId || job.pipeline?.sha !== expected.headSha
    || job.pipeline?.ref !== expected.pipelineRef)) return report('job_binding_mismatch', binding);

  const details = { ...binding, pipelineStatus: states.has(pipeline.status) ? pipeline.status : null,
    jobCount: jobs.length };
  if (!collection.jobsComplete) return report('job_inventory_incomplete', details);
  if (!states.has(pipeline.status) || jobs.some(job => !states.has(job.status)))
    return report('execution_state_unverified', details);
  if (jobs.length === 0) {
    // An empty listing is not a successful validation or evidence of a runner queue.
    return report(pipeline.status === 'failed' && pipeline.started_at === null ? 'pre_job_failure_observed' : 'no_jobs', details);
  }
  const pending = jobs.filter(job => job.status === 'pending');
  const progress = { ...details, pendingJobs: pending.length,
    pendingJobsWithoutAssignedRunner: pending.filter(job => Object.hasOwn(job, 'runner') && job.runner === null).length,
    pendingJobsWithUnknownRunner: pending.filter(job => !Object.hasOwn(job, 'runner')
      || job.runner !== null && (!object(job.runner) || !id(job.runner.id))).length };
  if (active.has(pipeline.status)) return report('execution_pending', progress);
  if (pipeline.status !== 'success') return report('pipeline_not_successful', progress);
  if (jobs.some(job => active.has(job.status))) return report('execution_pending', progress);
  if (jobs.some(job => job.status !== 'success')) return report('jobs_not_successful', progress);
  return report('records_collected', progress);
}
