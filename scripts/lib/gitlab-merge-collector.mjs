/**
 * Collect GitLab evidence through the caller's registered read-only transport.
 * The collector has no credential store, network client or write permission.
 *
 * get({method:"GET", url, redirect:"error"}) returns {status,url,body}, with
 * normalized pagination {page,nextPage,total} for jobs. null nextPage must
 * represent an observed terminal page. An absent marker is unknown. total and
 * status stay null when the registered transport cannot observe those fields.
 * A transport error must throw. Raw response text stays in the local receipt.
 *
 * records feeds the existing strict merge evidence inspector. The caller still
 * authenticates original custody, confirms its readback is current, and applies
 * its separately pinned required checks, review and delivery policy.
 */
import { createHash } from "node:crypto";
import { isDeepStrictEqual, types } from "node:util";
import {
  gitLabQualificationCaptureReceiptSchema, inspectGitLabCapturedQualificationRecords, inspectGitLabQualificationRecords,
  inspectGitLabRetainedOriginal, inspectGitLabRetainedQualificationCapture, isGitLabMergeReadSelection,
} from "./gitlab-merge-evidence.mjs";
import { observeGitLabPipelineReadback } from "./gitlab-pipeline-readback.mjs";
import { isGitLabTimestamp } from "./gitlab-timestamp.mjs";

const JOBS_PER_PAGE = 100;
const MAX_JOB_PAGES = 20;
const MAX_BODY_BYTES = 1 << 20;
// These are the two mandatory jobs for the protected review branch in .gitlab-ci.yml.
const REVIEW_HUB_JOBS = ["review-hub-smoke", "review-hub-validation"];
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);

function dataFields(value, required, optional = []) {
  if (!object(value) || types.isProxy(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  const fields = Reflect.ownKeys(value);
  return required.every(key => fields.includes(key)) && fields.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return (required.includes(key) || optional.includes(key)) && descriptor?.enumerable && Object.hasOwn(descriptor, "value");
  });
}

function validPagination(value, page) {
  return dataFields(value, ["page", "nextPage", "total"])
    && value.page === page && (value.nextPage === null || value.nextPage === page + 1)
    && (value.total === null || Number.isSafeInteger(value.total) && value.total >= 0);
}

function validSource(expected, project, mr, source, target) {
  const { projectId, repositoryUrl, mergeRequestIid, sourceBranch, targetBranch, headSha, targetSha } = expected;
  return project?.id === projectId && project.web_url === repositoryUrl
    && project.path_with_namespace === repositoryUrl.slice("https://gitlab.com/".length)
    && mr?.iid === mergeRequestIid && mr.project_id === projectId && mr.source_project_id === projectId
    && mr.target_project_id === projectId && mr.web_url === `${repositoryUrl}/-/merge_requests/${mergeRequestIid}`
    && mr.source_branch === sourceBranch && mr.target_branch === targetBranch
    && mr.sha === headSha && mr.diff_refs?.head_sha === headSha
    && mr.head_pipeline?.id === expected.pipelineId && mr.head_pipeline.sha === headSha
    && source?.name === sourceBranch && source.commit?.id === headSha
    && target?.name === targetBranch && target.protected === true && target.commit?.id === targetSha;
}

function mrState(mr, qualificationOnly) {
  const state = [mr.state, mr.draft, mr.work_in_progress, mr.has_conflicts, mr.detailed_merge_status, mr.head_pipeline];
  if (qualificationOnly) state.push(mr.diff_refs?.base_sha, mr.diff_refs?.start_sha);
  return state;
}

function reviewHubMergeChecks(project) {
  return project?.only_allow_merge_if_pipeline_succeeds === true
    && project.only_allow_merge_if_all_discussions_are_resolved === true
    && project.allow_merge_on_skipped_pipeline === false;
}

function readFailure(receipt) {
  if (receipt.status === 401 || receipt.status === 403) return "api_access_denied";
  if (receipt.status >= 400) return "api_read_failed";
  return "api_read_unverified";
}

function evidenceReader(get, reads) {
  return function read(url) {
    let reply;
    try { reply = get(Object.freeze({ method: "GET", url, redirect: "error" })); }
    catch { return { outcome: "unknown", status: null, value: null }; }
    if (types.isPromise(reply)) {
      Promise.prototype.then.call(reply, undefined, () => {});
      return { outcome: "unknown", status: null, value: null };
    }
    if (!dataFields(reply, ["status", "url", "body"], ["pagination"]) || reply.url !== url
      || !(reply.status === null || Number.isInteger(reply.status) && reply.status >= 100 && reply.status <= 599)
      || typeof reply.body !== "string" || Buffer.byteLength(reply.body, "utf8") > MAX_BODY_BYTES) {
      return { outcome: "unknown", status: null, value: null };
    }
    const hasPagination = dataFields(reply.pagination, ["page", "nextPage", "total"]);
    const pagination = hasPagination ? {
      page: reply.pagination.page, nextPage: reply.pagination.nextPage, total: reply.pagination.total,
    } : undefined;
    const receipt = { url, status: reply.status, body: reply.body, ...(hasPagination ? { pagination } : {}) };
    reads?.push(receipt);
    if (reply.status !== null && reply.status !== 200) {
      return { outcome: reply.status >= 400 ? "error" : "unknown", status: reply.status, value: null };
    }
    try { return { outcome: "received", status: reply.status, value: JSON.parse(reply.body), pagination }; }
    catch { return { outcome: "unknown", status: reply.status, value: null }; }
  };
}

function collectReadback(expected, get, reviewHubDelivery, qualificationOnly = false) {
  const reads = [];
  const inventory = [];
  let diagnostic = null;
  const report = (status, records = null, requiredJobs) => ({
    status, records, diagnostic, inventory, reads, authority: false, ...(requiredJobs ? { requiredJobs } : {}),
  });
  if (!isGitLabMergeReadSelection(expected) || typeof get !== "function") return report("selection_invalid");
  if (reviewHubDelivery && (expected.pipelineSource !== "merge_request_event" || expected.targetBranch !== "SignalGrid_Alpha"
    || Object.hasOwn(expected, "requiredJobs"))) return report("selection_invalid");
  const selection = structuredClone(expected);

  const read = evidenceReader(get, reads);

  const api = `https://gitlab.com/api/v4/projects/${selection.projectId}`;
  const mrUrl = `${api}/merge_requests/${selection.mergeRequestIid}`;
  const sourceUrl = `${api}/repository/branches/${encodeURIComponent(selection.sourceBranch)}`;
  const targetUrl = `${api}/repository/branches/${encodeURIComponent(selection.targetBranch)}`;
  const pipelineUrl = `${api}/pipelines/${selection.pipelineId}`;

  const metadata = [];
  for (const url of [api, mrUrl, sourceUrl, targetUrl]) {
    const response = read(url);
    if (response.outcome !== "received") return report(readFailure(response));
    if (url === api) {
      if (reviewHubDelivery && !reviewHubMergeChecks(response.value)) return report("project_merge_policy_unverified");
      if (qualificationOnly && response.value?.visibility !== "private") return report("project_visibility_unverified");
    }
    metadata.push(response.value);
  }
  const [project, firstMR, firstSource, firstTarget] = metadata;
  if (!validSource(selection, project, firstMR, firstSource, firstTarget)) return report("source_binding_mismatch");

  const pipeline = read(pipelineUrl);
  let jobs = { outcome: "unknown", status: null, value: null };
  let jobsComplete = false;
  let total = null;
  if (pipeline.outcome === "received") {
    for (let page = 1; page <= MAX_JOB_PAGES; page++) {
      jobs = read(`${pipelineUrl}/jobs?per_page=${JOBS_PER_PAGE}&page=${page}&include_retried=false`);
      if (jobs.outcome !== "received" || !Array.isArray(jobs.value) || jobs.value.length > JOBS_PER_PAGE) break;
      inventory.push(...jobs.value);
      const p = jobs.pagination;
      if (!validPagination(p, page) || (total !== null && p.total !== total)) break;
      total = p.total;
      if (p.nextPage === null) {
        jobsComplete = total === null || total === inventory.length;
        break;
      }
      if (jobs.value.length !== JOBS_PER_PAGE || (total !== null && inventory.length >= total)) break;
    }
  }
  const { projectId, pipelineId, headSha, pipelineRef, pipelineSource } = selection;
  diagnostic = observeGitLabPipelineReadback(
    { pipeline: pipeline.value, jobs: Array.isArray(jobs.value) ? inventory : jobs.value },
    { projectId, pipelineId, headSha, pipelineRef, pipelineSource },
    {
      pipelineRead: { outcome: pipeline.outcome, httpStatus: pipeline.status },
      jobsRead: { outcome: jobs.outcome, httpStatus: jobs.status },
      jobsComplete,
    },
  );
  const readyForInspection = ["records_collected", "jobs_not_successful", "execution_pending",
    "pipeline_not_successful", "pre_job_failure_observed", "no_jobs"];
  if (!readyForInspection.includes(diagnostic.classification)) return report(diagnostic.classification);

  const required = [];
  if (reviewHubDelivery) {
    for (const name of REVIEW_HUB_JOBS) {
      const matches = inventory.filter(record => record.name === name);
      if (matches.length === 0) return report("required_jobs_missing");
      if (matches.length !== 1) return report("required_jobs_ambiguous");
      const [job] = matches;
      if (job.stage !== "test" || job.allow_failure !== false) return report("required_job_policy_mismatch");
      required.push(job);
    }
  }
  for (const job of selection.requiredJobs ?? []) {
    const matches = inventory.filter(record => record.id === job.id || (record.name === job.name && record.stage === job.stage));
    if (matches.length === 0) return report("required_jobs_missing");
    if (matches.length !== 1 || matches[0].id !== job.id || matches[0].name !== job.name || matches[0].stage !== job.stage) {
      return report("required_jobs_ambiguous");
    }
    required.push(matches[0]);
  }

  // Reject a moving source, target, merge policy or MR pipeline while gathering the jobs.
  const current = [];
  for (const url of [sourceUrl, targetUrl, mrUrl, ...(reviewHubDelivery ? [api] : [])]) {
    const response = read(url);
    if (response.outcome !== "received") return report(readFailure(response));
    current.push(response.value);
  }
  const [sourceBranch, targetBranch, mergeRequest, currentProject = project] = current;
  if (reviewHubDelivery && !reviewHubMergeChecks(currentProject)) return report("project_merge_policy_unverified");
  if (qualificationOnly && currentProject?.visibility !== "private") return report("project_visibility_unverified");
  if (!validSource(selection, currentProject, mergeRequest, sourceBranch, targetBranch)
    || !isDeepStrictEqual(mrState(firstMR, qualificationOnly), mrState(mergeRequest, qualificationOnly))) {
    return report("source_moved");
  }
  if (!reviewHubDelivery && selection.requiredJobs === undefined) {
    return report(inventory.length === 0 ? diagnostic.classification : "inventory_collected");
  }
  const records = { project: currentProject, mergeRequest, sourceBranch, targetBranch, pipeline: pipeline.value, jobs: required };
  return report("collected", records, reviewHubDelivery ? required.map(({ id, name, stage }) => ({ id, name, stage })) : undefined);
}

export function collectGitLabMergeReadback(expected, get) {
  return collectReadback(expected, get, false);
}

/**
 * Collect the required Review Hub jobs from the complete, exact MR pipeline.
 * The caller must still run the strict evidence inspector with its independently
 * authenticated original receipt and separately verify review and release policy.
 */
export function collectGitLabReviewHubDeliveryReadback(expected, get) {
  return collectReadback(expected, get, true);
}


/**
 * A registered read-only caller supplies the authenticated transport and an
 * independently retained completed original. This packet only binds current
 * GitLab facts for local qualification. Review and release remain separate.
 */
export function collectGitLabReviewHubQualificationEvidence(options) {
  const report = (reasonCode, evidence = null) => Object.freeze({
    schema: "signalgrid-gitlab-native-qualification/v1",
    status: evidence === null ? "held" : "observed",
    reasonCode, evidenceOnly: true, authority: false, evidence,
  });
  const captured = dataFields(options, ["expected", "capture", "get"]);
  if ((!captured && !dataFields(options, ["expected", "original", "get"])) || typeof options.get !== "function"
    || types.isProxy(options.get)) return report("selection_invalid");
  const { expected, original, capture, get } = options;
  const originalProblem = captured ? inspectGitLabRetainedQualificationCapture(capture, expected)
    : inspectGitLabRetainedOriginal(original, expected);
  if (originalProblem) return report(originalProblem.reasonCode);

  // The live reader cannot replace retained evidence or its selected pins.
  const retained = structuredClone(captured ? capture : original);
  const pinned = structuredClone(expected);
  const { original: originalBinding, capture: captureBinding, requiredJobs, ...selected } = pinned;
  const current = collectReadback(selected, get, true, true);
  if (current.status !== "collected") return report(current.status);
  if (!isDeepStrictEqual(current.requiredJobs, requiredJobs)) return report("required_jobs_binding_mismatch");

  const inspected = captured ? inspectGitLabCapturedQualificationRecords(current.records, pinned, retained)
    : inspectGitLabQualificationRecords(current.records, { ...selected, requiredJobs, original: originalBinding }, retained);
  if (inspected.status !== "consistent") return report(inspected.reasonCode);

  const origin = captured ? { origin: Object.freeze({ schema: gitLabQualificationCaptureReceiptSchema, ...captureBinding }) } : {
    originalAttemptId: retained.attemptId,
    originalResultSha256: retained.resultSha256,
    originalResultRef: retained.parentTerminal.resultRef,
  };
  return report(null, Object.freeze({
    ...selected,
    diffBaseSha: current.records.mergeRequest.diff_refs.base_sha,
    requiredJobs: Object.freeze(requiredJobs.map(job => Object.freeze(job))),
    ...origin,
  }));
}

const DRAFT_TARGET = "SignalGrid_Alpha";
const DRAFT_SELECTION_FIELDS = ["projectId", "repositoryUrl", "issueIid", "targetSha", "headSha",
  "attemptId", "authorId", "claimSha", "descriptionSha256", "mergeRequestIid"];
const positiveId = value => Number.isSafeInteger(value) && value > 0;
const matches = (value, re) => typeof value === "string" && re.test(value);
const COMMIT_ID = /^(?!0{40}$)[0-9a-f]{40}$/;

/** Exact original draft intent chosen and retained by the managed caller. */
export function isGitLabDraftProposalSelection(expected) {
  return dataFields(expected, DRAFT_SELECTION_FIELDS, ["titleSha256"])
    && (!Object.hasOwn(expected, "titleSha256") || matches(expected.titleSha256, /^[0-9a-f]{64}$/))
    && [expected.projectId, expected.issueIid, expected.authorId].every(positiveId)
    && (expected.mergeRequestIid === null || positiveId(expected.mergeRequestIid))
    && [expected.targetSha, expected.headSha, expected.claimSha].every(value => matches(value, COMMIT_ID))
    && expected.headSha !== expected.targetSha
    && matches(expected.attemptId, /^[0-9a-f]{32}$/)
    && matches(expected.descriptionSha256, /^[0-9a-f]{64}$/)
    && matches(expected.repositoryUrl, /^https:\/\/gitlab\.com(?:\/[\w][\w.-]*){2,}$/)
    && !expected.repositoryUrl.includes("..") && !/\s/.test(expected.repositoryUrl);
}

const sha256 = text => createHash("sha256").update(text).digest("hex");

function matchesDraft(mr, expected, sourceBranch) {
  return positiveId(mr?.id) && positiveId(mr.iid)
    && (expected.mergeRequestIid === null || mr.iid === expected.mergeRequestIid)
    && mr.project_id === expected.projectId && mr.source_project_id === expected.projectId
    && mr.target_project_id === expected.projectId
    && mr.web_url === expected.repositoryUrl + "/-/merge_requests/" + mr.iid
    && mr.source_branch === sourceBranch && mr.target_branch === DRAFT_TARGET
    && mr.sha === expected.headSha && mr.author?.id === expected.authorId
    && mr.draft === true && mr.state === "opened"
    && (!Object.hasOwn(mr, "work_in_progress") || mr.work_in_progress === true)
    && (!Object.hasOwn(expected, "titleSha256")
      || (typeof mr.title === "string" && sha256(mr.title) === expected.titleSha256))
    && typeof mr.description === "string" && sha256(mr.description) === expected.descriptionSha256
    && mr.description.split(/\r?\n/).filter(
      line => line === "<!-- signalgrid-gitlab-draft:" + expected.attemptId + " -->").length === 1;
}

/**
 * Read back an existing draft for one original intent without retrying creation.
 * get must be the caller's registered authenticated transport. A lookup with
 * no receipt, no terminal inventory, or no matching draft leaves the intent
 * held. Only an opaque binding is returned. No read confers release authority.
 */
export function observeGitLabDraftProposal(expected, get) {
  const held = reasonCode => ({ status: "held", reasonCode, proposal: null, authority: false });
  if (!isGitLabDraftProposalSelection(expected) || typeof get !== "function") return held("draft_selection_invalid");
  const selection = Object.freeze({ ...expected });
  const { projectId, repositoryUrl, issueIid, targetSha, headSha, attemptId, claimSha } = selection;
  const read = evidenceReader(get);
  const sourceBranch = "brain/gitlab-issue-" + issueIid + "-" + attemptId;
  const api = "https://gitlab.com/api/v4/projects/" + projectId;
  const sourceUrl = api + "/repository/branches/" + encodeURIComponent(sourceBranch);
  const targetUrl = api + "/repository/branches/" + DRAFT_TARGET;
  const listUrl = api + "/merge_requests?scope=all&state=all&source_branch=" + encodeURIComponent(sourceBranch)
    + "&target_branch=" + DRAFT_TARGET + "&per_page=100&page=1";
  const observed = receipt => receipt.status === 200 && receipt.outcome === "received";

  function sourceCurrent() {
    const project = read(api);
    if (!observed(project)) return readFailure(project);
    if (project.value?.id !== projectId || project.value.web_url !== repositoryUrl
      || project.value.path_with_namespace !== repositoryUrl.slice("https://gitlab.com/".length)
      || project.value.visibility !== "private") return "draft_project_mismatch";
    const source = read(sourceUrl);
    if (!observed(source)) return readFailure(source);
    if (source.value?.name !== sourceBranch || source.value.commit?.id !== headSha) return "draft_source_mismatch";
    const target = read(targetUrl);
    if (!observed(target)) return readFailure(target);
    if (target.value?.name !== DRAFT_TARGET || target.value.commit?.id !== targetSha
      || target.value.protected !== true) return "draft_target_mismatch";
    return null;
  }

  function inventory() {
    const listing = read(listUrl);
    if (!observed(listing)) return held(readFailure(listing));
    const { value, pagination } = listing;
    // The exact branch pair should identify one draft. Any continuation means
    // this lookup cannot establish a unique candidate within its read bound.
    if (!Array.isArray(value) || value.length > 100 || !validPagination(pagination, 1)
      || pagination.nextPage !== null || (pagination.total !== null && pagination.total !== value.length)) {
      return held("draft_inventory_incomplete");
    }
    if (value.length === 0) return held("draft_not_observed");
    if (value.length !== 1) return held("draft_ambiguous");
    const [mr] = value;
    if (!matchesDraft(mr, selection, sourceBranch)) return held("draft_record_mismatch");
    return { id: mr.id, iid: mr.iid, url: mr.web_url };
  }

  const initialProblem = sourceCurrent();
  if (initialProblem) return held(initialProblem);
  const initial = inventory();
  if (initial.status === "held") return initial;

  const mrUrl = api + "/merge_requests/" + initial.iid;
  function detailProblem() {
    const detail = read(mrUrl);
    if (!observed(detail)) return readFailure(detail);
    const mr = detail.value;
    return matchesDraft(mr, selection, sourceBranch) && mr.id === initial.id && mr.iid === initial.iid
      && mr.diff_refs?.head_sha === headSha ? null : "draft_detail_mismatch";
  }
  const firstDetailProblem = detailProblem();
  if (firstDetailProblem) return held(firstDetailProblem);
  const current = inventory();
  if (current.status === "held") return current;
  if (!isDeepStrictEqual(current, initial)) return held("draft_inventory_changed");
  const currentDetailProblem = detailProblem();
  if (currentDetailProblem) return held(currentDetailProblem);
  const currentSourceProblem = sourceCurrent();
  if (currentSourceProblem) return held(currentSourceProblem);

  const binding = { projectId, issueIid, mergeRequestIid: initial.iid, url: initial.url,
    sourceBranch, targetBranch: DRAFT_TARGET, headSha, targetSha, attemptId, claimSha };
  return { status: "confirmed_draft", proposal: { ...binding,
    recordSha256: draftRecordDigest(binding, initial.id, selection) }, authority: false };
}

function draftRecordDigest(binding, recordId, selection) {
  const record = { ...binding, recordId, authorId: selection.authorId,
    descriptionSha256: selection.descriptionSha256 };
  if (Object.hasOwn(selection, "titleSha256")) record.titleSha256 = selection.titleSha256;
  return sha256(JSON.stringify(record));
}

/** Read one positive merged-state observation for an independently reopened draft receipt. */
export function readGitLabMergedDraft(selection, recordSha256, get) {
  if (!isGitLabDraftProposalSelection(selection) || !positiveId(selection.mergeRequestIid)
    || typeof get !== "function" || types.isProxy(get)) return null;
  const { projectId, repositoryUrl, issueIid, targetSha, headSha, attemptId, claimSha, mergeRequestIid } = selection;
  const sourceBranch = "brain/gitlab-issue-" + issueIid + "-" + attemptId;
  const url = repositoryUrl + "/-/merge_requests/" + mergeRequestIid;
  const api = "https://gitlab.com/api/v4/projects/" + projectId;
  const read = evidenceReader(get);
  const received = row => row.status === 200 && row.outcome === "received";
  const project = read(api);
  if (!received(project) || project.value?.id !== projectId || project.value.web_url !== repositoryUrl
    || project.value.path_with_namespace !== repositoryUrl.slice("https://gitlab.com/".length)
    || project.value.visibility !== "private") return null;
  const detail = read(api + "/merge_requests/" + mergeRequestIid);
  if (!received(detail)) return null;
  const mr = detail.value;
  if (!positiveId(mr?.id) || mr.iid !== mergeRequestIid || mr.web_url !== url
    || [mr.project_id, mr.source_project_id, mr.target_project_id].some(id => id !== projectId)
    || mr.source_branch !== sourceBranch || mr.target_branch !== DRAFT_TARGET
    || mr.sha !== headSha || mr.diff_refs?.head_sha !== headSha || mr.state !== "merged" || mr.draft !== false
    || (Object.hasOwn(mr, "work_in_progress") && mr.work_in_progress !== false)
    || !matches(mr.merge_commit_sha, COMMIT_ID) || mr.merge_commit_sha === headSha
    || mr.squash_commit_sha != null || !isGitLabTimestamp(mr.merged_at) || mr.author?.id !== selection.authorId) return null;
  const binding = { projectId, issueIid, mergeRequestIid, url, sourceBranch, targetBranch: DRAFT_TARGET,
    headSha, targetSha, attemptId, claimSha };
  // The selected title and description identify the original draft. A later
  // merge proves the same immutable MR identity, not its mutable text history.
  if (draftRecordDigest(binding, mr.id, selection) !== recordSha256) return null;
  const target = read(api + "/repository/branches/" + DRAFT_TARGET);
  if (!received(target) || target.value?.name !== DRAFT_TARGET || target.value.protected !== true
    || !matches(target.value.commit?.id, COMMIT_ID)) return null;
  return Object.freeze({ mergeSha: mr.merge_commit_sha, currentTargetSha: target.value.commit.id,
    mergedAt: mr.merged_at, recordId: mr.id });
}
