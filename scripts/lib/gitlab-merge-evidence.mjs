/**
 * Pure consistency inspection of supplied GitLab API records. NOT an API client,
 * authenticated collector, approval, claim transition or publication authority.
 *
 * records: { project, mergeRequest, sourceBranch, targetBranch, pipeline, jobs }
 * contains unmodified API-shaped objects. jobs contains ONLY the explicitly
 * pinned required job records; this function does not establish inventory or
 * pagination completeness, nor derive the required check policy.
 *
 * expected: { projectId, repositoryUrl, mergeRequestIid, sourceBranch,
 * targetBranch, headSha, targetSha, pipelineId, pipelineSource, pipelineRef,
 * requiredJobs: [{ id, name, stage }], original: { attemptId, unit, lane, head,
 * claimSha, policySha256, executorRefSha256 } } is selected by the normal caller.
 *
 * original uses route-runner.mjs terminalFor's EXISTING exact shape. Its result
 * digest covers JSON.stringify(records), using that route's existing digest
 * convention. The qualified caller must authenticate the retained producer and
 * raw records OUTSIDE this function; a copied/mock tuple cannot grant authority.
 *
 * Supported subset: one GitLab.com project, opened non-draft MR, protected target
 * at its separately pinned tip, source-head web/detached MR pipeline and pinned
 * non-optional job IDs. Forks, merged-results and child pipelines are unsupported.
 * diff_refs.base_sha is a merge base, NEVER a current target-tip attestation.
 * Project policy must require successful pipelines and resolved discussions and
 * must forbid merging skipped pipelines. Missing policy metadata stays unknown.
 *
 * API field references:
 * https://docs.gitlab.com/api/merge_requests/
 * https://docs.gitlab.com/api/branches/
 * https://docs.gitlab.com/api/pipelines/
 * https://docs.gitlab.com/api/jobs/
 */
import { createHash } from "node:crypto";
import { isDeepStrictEqual, types } from "node:util";

const SHA = /^[0-9a-f]{40}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const sha = (value) => typeof value === "string" && SHA.test(value);
const digest = (value) => typeof value === "string" && DIGEST.test(value);
const positiveId = (v) => Number.isSafeInteger(v) && v > 0;
const text = (v) => typeof v === "string" && v.length > 0 && v === v.trim() && !/[\x00-\x1f\x7f]/.test(v);
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const exact = (v, keys) => object(v) && Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));
const originalKeys = ["attemptId", "unit", "lane", "head", "claimSha", "policySha256", "executorRefSha256"];
const terminalKeys = ["status", "signal", "spawnError", "ownedChildrenJoined", "resultRef"];
const recordKeys = ["project", "mergeRequest", "sourceBranch", "targetBranch", "pipeline", "jobs"];
const bindingKeys = ["projectId", "repositoryUrl", "mergeRequestIid", "sourceBranch", "targetBranch", "headSha", "targetSha",
  "pipelineId", "pipelineSource", "pipelineRef"];
const readKeys = [...bindingKeys, "requiredJobs"];
export const gitLabQualificationCaptureReceiptSchema = "signalgrid-private-gitlab-qualification-capture-receipt/v1";
const captureIntentSchema = "signalgrid-private-gitlab-qualification-capture-intent/v1";
const captureBindingKeys = ["captureId", "registrationSha256", "intentSha256", "receiptSha256", "recordsSha256"];
const captureRawKeys = ["intent", "receipt", "records"];
const captureReceiptKeys = ["schema", "status", "evidenceOnly", "authority", "captureId", "registrationSha256",
  "intentSha256", "records", "parentTerminal"];
const captureMetadataBytes = 64 * 1024;
const captureRecordsBytes = 4 * 1024 * 1024;
const sha256 = value => createHash("sha256").update(value).digest("hex");
const active = new Set(["created", "waiting_for_resource", "preparing", "waiting_for_callback", "pending", "running", "canceling", "scheduled"]);
const unverified = ["record authenticity and freshness", "required-check policy and complete job inventory",
  "independent review, local full preflight and breadth", "merge permission and immediate expected-tip currentness"];
const result = (status, reasonCode, details = {}) => ({ status, reasonCode, authority: false, evidenceOnly: true, ...details,
  unverified: [...unverified] });
const refused = (reason) => result("refused", reason);
const unknown = (reason) => result("unknown", reason);

// JSON data only. Do not invoke getters, proxies, toJSON or caller methods while
// inspecting or hashing the records. This is a data boundary, not an object API.
function jsonData(value, ancestors = new Set(), depth = 0) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || types.isProxy(value) || depth > 64 || ancestors.has(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (Array.isArray(value) ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) return false;
  ancestors.add(value);
  try {
    const keys = Reflect.ownKeys(value);
    if (Array.isArray(value) && (keys.length !== value.length + 1 || !keys.every((key) => key === "length"
      || typeof key === "string" && /^(?:0|[1-9][0-9]*)$/.test(key) && Number(key) < value.length))) return false;
    return keys.every((key) => {
      if (Array.isArray(value) && key === "length") return true;
      const d = Object.getOwnPropertyDescriptor(value, key);
      return typeof key === "string" && d?.enumerable && Object.hasOwn(d, "value") && jsonData(d.value, ancestors, depth + 1);
    });
  } finally { ancestors.delete(value); }
}

function validReadSelection(e) {
  if ((!exact(e, bindingKeys) && !exact(e, readKeys))
    || !positiveId(e.projectId) || !positiveId(e.mergeRequestIid) || !positiveId(e.pipelineId)
    || !sha(e.headSha) || !sha(e.targetSha)
    || ![e.sourceBranch, e.targetBranch, e.pipelineRef].every(text) || e.sourceBranch === e.targetBranch
    || !["web", "merge_request_event"].includes(e.pipelineSource)
    || (e.pipelineSource === "web" ? e.pipelineRef !== e.sourceBranch
      : e.pipelineRef !== `refs/merge-requests/${e.mergeRequestIid}/head`)
    || typeof e.repositoryUrl !== "string" || !/^https:\/\/gitlab\.com(?:\/[\w][\w.-]*){2,}$/.test(e.repositoryUrl)
    || e.repositoryUrl.includes("..") || /[\r\n\u2028\u2029]/.test(e.repositoryUrl)) return false;
  if (!Object.hasOwn(e, "requiredJobs")) return true;
  if (!Array.isArray(e.requiredJobs) || e.requiredJobs.length === 0
    || !e.requiredJobs.every((j) => exact(j, ["id", "name", "stage"]) && positiveId(j.id) && text(j.name) && text(j.stage))
    || new Set(e.requiredJobs.map((j) => j.id)).size !== e.requiredJobs.length
    || new Set(e.requiredJobs.map((j) => `${j.stage}\0${j.name}`)).size !== e.requiredJobs.length) return false;
  return true;
}

/** Read-only selection before a qualified producer has supplied a terminal receipt. */
export function isGitLabMergeReadSelection(expected) {
  return jsonData(expected) && validReadSelection(expected);
}

function validExpected(expected) {
  if (!exact(expected, [...readKeys, "original"])) return false;
  const { original: o, ...e } = expected;
  if (!validReadSelection(e)) return false;
  return exact(o, originalKeys) && typeof o.attemptId === "string" && /^[0-9a-f]{32}$/.test(o.attemptId)
    && ["decision", "pass:1", "pass:2", "pass:3", "pass:4"].includes(o.unit) && text(o.lane)
    && o.head === e.headSha && sha(o.claimSha) && digest(o.policySha256) && digest(o.executorRefSha256);
}

function inspectOriginalTerminal(original, expected) {
  if (original === null || original === undefined) return unknown("original_result_missing");
  if (!jsonData(original) || !exact(original, [...originalKeys, "submitted", "resultSha256", "parentTerminal"])
    || !originalKeys.every((key) => original[key] === expected.original[key])
    || ![false, true, null].includes(original.submitted)
    || !(original.resultSha256 === null || digest(original.resultSha256))) return refused("original_result_mismatch");
  const t = original.parentTerminal;
  if (!exact(t, terminalKeys)
    || !(t.status === null || (Number.isInteger(t.status) && t.status >= 0 && t.status <= 255))
    || !(t.signal === null || (typeof t.signal === "string" && /^SIG[A-Z0-9]{2,12}$/.test(t.signal)))
    || !(t.spawnError === null || (typeof t.spawnError === "string" && /^[A-Z0-9_]{1,32}$/.test(t.spawnError)))
    || (t.status !== null && t.signal !== null) || typeof t.ownedChildrenJoined !== "boolean"
    || !(t.resultRef === null || digest(t.resultRef))) return refused("original_terminal_malformed");
  if (original.submitted === false || t.signal !== null || t.spawnError !== null || (t.status !== null && t.status !== 0)) return refused("original_not_successful");
  if (original.submitted === null || t.status === null || t.ownedChildrenJoined !== true || t.resultRef === null
    || original.resultSha256 === null) return unknown("original_terminal_or_closure_unknown");
  return null;
}

/** Validate safely before a caller snapshots its independently retained original. */
export function inspectGitLabRetainedOriginal(original, expected) {
  if (!isGitLabMergeEvidenceSelection(expected)) return refused("expected_binding_invalid");
  return inspectOriginalTerminal(original, expected);
}

function isGitLabMergeEvidenceSelection(expected) {
  return jsonData(expected) && validExpected(expected);
}

function parseCaptureJson(raw) {
  try {
    const parsed = JSON.parse(raw);
    // The registered parent writes exact compact JSON. Reject extra bytes,
    // duplicate keys and noncanonical values even when supplied with a pin.
    return jsonData(parsed) && JSON.stringify(parsed) === raw ? parsed : null;
  } catch {
    return null;
  }
}

/** The private launcher opens and pins custody before passing the three original strings here. */
export function inspectGitLabRetainedQualificationCapture(capture, expected) {
  if (!jsonData(expected) || !exact(expected, [...readKeys, "capture"])) return refused("capture_binding_invalid");
  const { capture: pin, requiredJobs, ...selection } = expected;
  if (!validReadSelection({ ...selection, requiredJobs }) || !exact(pin, captureBindingKeys)
    || typeof pin.captureId !== "string" || pin.captureId.length !== 32 || !/^[0-9a-f]{32}$/.test(pin.captureId)
    || !captureBindingKeys.slice(1).every(key => digest(pin[key]) && pin[key].length === 64)) {
    return refused("capture_binding_invalid");
  }
  if (capture === null || capture === undefined) return unknown("capture_missing");
  const bounded = (value, limit) => typeof value === "string" && value.length > 0 && value.length <= limit
    && Buffer.byteLength(value, "utf8") <= limit;
  if (!jsonData(capture) || !exact(capture, captureRawKeys)
    || !bounded(capture.intent, captureMetadataBytes) || !bounded(capture.receipt, captureMetadataBytes)
    || !bounded(capture.records, captureRecordsBytes)) return refused("capture_packet_invalid");
  if (!captureRawKeys.every(key => sha256(capture[key]) === pin[key + "Sha256"])) return refused("capture_digest_mismatch");

  const intent = parseCaptureJson(capture.intent);
  if (!exact(intent, ["schema", "captureId", "registrationSha256", "selection", "requiredJobs"])
    || intent.schema !== captureIntentSchema || intent.captureId !== pin.captureId
    || intent.registrationSha256 !== pin.registrationSha256 || !isDeepStrictEqual(intent.selection, selection)
    || !isDeepStrictEqual(intent.requiredJobs, requiredJobs)) return refused("capture_intent_mismatch");

  const receipt = parseCaptureJson(capture.receipt);
  if (!exact(receipt, captureReceiptKeys) || receipt.schema !== gitLabQualificationCaptureReceiptSchema
    || receipt.status !== "captured" || receipt.evidenceOnly !== true || receipt.authority !== false
    || receipt.captureId !== pin.captureId || receipt.registrationSha256 !== pin.registrationSha256
    || receipt.intentSha256 !== pin.intentSha256 || !exact(receipt.records, ["name", "sha256", "bytes"])
    || receipt.records.name !== `qualification-${pin.captureId}.records.json` || receipt.records.sha256 !== pin.recordsSha256
    || receipt.records.bytes !== Buffer.byteLength(capture.records, "utf8") || !isDeepStrictEqual(receipt.parentTerminal, {
      status: 0, signal: null, spawnError: null, ownedChildrenJoined: true, resultRef: pin.recordsSha256,
    })) return refused("capture_receipt_unverified");
  if (!exact(parseCaptureJson(capture.records), recordKeys)) return refused("capture_records_unverified");
  return null;
}

/** Returns supplied-record consistency ONLY; authority is false in every result. */
export function inspectGitLabMergeEvidence(records, expected, original = null) {
  return inspectGitLabRoutedRecords(records, expected, original, false);
}

/** Reuse original and job bindings before local qualification, including for an open draft. */
export function inspectGitLabQualificationRecords(records, expected, original = null) {
  return inspectGitLabRoutedRecords(records, expected, original, true);
}

function inspectGitLabRoutedRecords(records, expected, original, qualification) {
  if (!isGitLabMergeEvidenceSelection(expected)) return refused("expected_binding_invalid");
  return inspectGitLabRecords(records, expected, qualification, () => inspectOriginalTerminal(original, expected)
    ?? (original.resultSha256 === sha256(JSON.stringify(records)) ? null : refused("original_result_digest_mismatch")));
}

/** A captured observation is a distinct original for qualification only. */
export function inspectGitLabCapturedQualificationRecords(records, expected, capture) {
  const problem = inspectGitLabRetainedQualificationCapture(capture, expected);
  if (problem) return problem;
  return inspectGitLabRecords(records, expected, true, () => expected.capture.recordsSha256 === sha256(JSON.stringify(records))
    ? null : refused("capture_records_changed"));
}

function inspectGitLabRecords(records, expected, qualification, inspectOrigin) {
  if (records === null || records === undefined) return unknown("records_missing");
  if (!jsonData(records) || !object(records)) return refused("records_not_json_data");
  if (!recordKeys.every((key) => Object.hasOwn(records, key) && records[key] !== null)) return unknown("record_missing");
  if (!exact(records, recordKeys) || !recordKeys.slice(0, 5).every((key) => object(records[key])) || !Array.isArray(records.jobs)) return refused("records_malformed");
  const originalProblem = inspectOrigin();
  if (originalProblem) return originalProblem;
  const { project, mergeRequest: mr, sourceBranch: source, targetBranch: target, pipeline, jobs } = records;
  const e = expected, url = e.repositoryUrl;
  if (project.id !== e.projectId || project.web_url !== url || project.path_with_namespace !== url.slice("https://gitlab.com/".length)) return refused("project_mismatch");
  if (![project.only_allow_merge_if_pipeline_succeeds, project.only_allow_merge_if_all_discussions_are_resolved,
    project.allow_merge_on_skipped_pipeline].every((value) => typeof value === "boolean")) return unknown("project_merge_gate_metadata_missing");
  if (project.only_allow_merge_if_pipeline_succeeds !== true || project.only_allow_merge_if_all_discussions_are_resolved !== true
    || project.allow_merge_on_skipped_pipeline !== false) return refused("project_merge_gates_not_enforced");
  if (mr.iid !== e.mergeRequestIid || mr.project_id !== e.projectId || mr.target_project_id !== e.projectId || mr.source_project_id !== e.projectId
    || mr.web_url !== `${url}/-/merge_requests/${e.mergeRequestIid}` || mr.source_branch !== e.sourceBranch || mr.target_branch !== e.targetBranch
    || mr.sha !== e.headSha || !object(mr.diff_refs) || mr.diff_refs.head_sha !== e.headSha) return refused("merge_request_binding_mismatch");
  if (source.name !== e.sourceBranch || source.commit?.id !== e.headSha || target.name !== e.targetBranch || target.commit?.id !== e.targetSha) return refused("branch_tip_mismatch");
  if (![target.protected, mr.draft, mr.has_conflicts].every((v) => typeof v === "boolean")) return unknown("merge_request_metadata_missing");
  if (target.protected !== true || mr.state !== "opened") return refused("merge_request_not_ready");
  if (qualification) {
    if (project.visibility !== "private" || e.targetBranch !== "SignalGrid_Alpha" || e.pipelineSource !== "merge_request_event"
      || e.targetSha === e.headSha || /^(?:0{40})$/.test(e.targetSha) || /^(?:0{40})$/.test(e.headSha)
      || (Object.hasOwn(mr, "work_in_progress") && mr.work_in_progress !== mr.draft)) return refused("qualification_scope_mismatch");
    if (!sha(mr.diff_refs.base_sha) || mr.diff_refs.base_sha === "0".repeat(40)) return unknown("diff_base_unverified");
  } else {
    if (mr.draft || mr.has_conflicts || (Object.hasOwn(mr, "work_in_progress") && mr.work_in_progress !== false)) return refused("merge_request_not_ready");
    if (mr.detailed_merge_status !== "mergeable") return unknown("mergeability_not_confirmed");
  }
  if (pipeline.id !== e.pipelineId || pipeline.project_id !== e.projectId || pipeline.sha !== e.headSha
    || pipeline.source !== e.pipelineSource || pipeline.ref !== e.pipelineRef || pipeline.web_url !== `${url}/-/pipelines/${e.pipelineId}`
    || !object(mr.head_pipeline) || mr.head_pipeline.id !== e.pipelineId || mr.head_pipeline.sha !== e.headSha) return refused("pipeline_binding_mismatch");
  if (active.has(pipeline.status) || active.has(mr.head_pipeline.status)) return unknown("pipeline_incomplete");
  if (pipeline.status !== "success" || mr.head_pipeline.status !== "success") return refused("pipeline_not_successful");
  if (jobs.length < e.requiredJobs.length) return unknown("required_job_missing");
  if (jobs.length !== e.requiredJobs.length || jobs.some((j) => !object(j)) || new Set(jobs.map((j) => j.id)).size !== jobs.length) return refused("job_set_ambiguous");
  const jobIds = [];
  for (const required of e.requiredJobs) {
    const job = jobs.find((j) => j.id === required.id);
    if (!job) return unknown("required_job_missing");
    if (job.name !== required.name || job.stage !== required.stage || job.commit?.id !== e.headSha
      || job.pipeline?.id !== e.pipelineId || job.pipeline?.project_id !== e.projectId || job.pipeline?.sha !== e.headSha
      || job.pipeline?.ref !== e.pipelineRef || job.web_url !== `${url}/-/jobs/${required.id}`) return refused("job_binding_mismatch");
    if (typeof job.allow_failure !== "boolean") return unknown("job_metadata_missing");
    if (job.allow_failure) return refused("required_job_optional");
    if (active.has(job.status)) return unknown("required_job_incomplete");
    if (job.status !== "success") return refused("required_job_not_successful");
    jobIds.push(job.id);
  }
  return result("consistent", "supplied_records_consistent", {
    projectId: e.projectId, mergeRequestIid: e.mergeRequestIid, headSha: e.headSha, targetSha: e.targetSha, pipelineId: e.pipelineId, jobIds,
  });
}
