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
import { isDeepStrictEqual, types } from "node:util";
import { isGitLabMergeReadSelection } from "./gitlab-merge-evidence.mjs";
import { observeGitLabPipelineReadback } from "./gitlab-pipeline-readback.mjs";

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

function mrState(mr) {
  return [mr.state, mr.draft, mr.work_in_progress, mr.has_conflicts, mr.detailed_merge_status, mr.head_pipeline];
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

function collectReadback(expected, get, reviewHubDelivery) {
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

  function read(url) {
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
    reads.push(receipt);
    if (reply.status !== null && reply.status !== 200) {
      return { outcome: reply.status >= 400 ? "error" : "unknown", status: reply.status, value: null };
    }
    try { return { outcome: "received", status: reply.status, value: JSON.parse(reply.body), pagination }; }
    catch { return { outcome: "unknown", status: reply.status, value: null }; }
  }

  const api = `https://gitlab.com/api/v4/projects/${selection.projectId}`;
  const mrUrl = `${api}/merge_requests/${selection.mergeRequestIid}`;
  const sourceUrl = `${api}/repository/branches/${encodeURIComponent(selection.sourceBranch)}`;
  const targetUrl = `${api}/repository/branches/${encodeURIComponent(selection.targetBranch)}`;
  const pipelineUrl = `${api}/pipelines/${selection.pipelineId}`;

  const metadata = [];
  for (const url of [api, mrUrl, sourceUrl, targetUrl]) {
    const response = read(url);
    if (response.outcome !== "received") return report(readFailure(response));
    if (reviewHubDelivery && url === api && !reviewHubMergeChecks(response.value)) return report("project_merge_policy_unverified");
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
  if (!validSource(selection, currentProject, mergeRequest, sourceBranch, targetBranch) || !isDeepStrictEqual(mrState(firstMR), mrState(mergeRequest))) {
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
