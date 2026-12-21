/**
 * Read-only GitLab.com issue/base transport core for runGitLabNext. No default
 * network client, credentials, token handling, writes, cache or CLI is provided.
 *
 * createGitLabIssueReader({project:{id,url},base,head,get}) -> {readProject,readIssue,readBase}
 * get is an injected, synchronous ordinary authenticated GET transport:
 *   get({method:'GET',url,redirect:'error'}) -> {status,url,body:<raw JSON text>}
 * The transport must enforce GET, disable redirects, and report the actual final
 * response URL/status/body. Authentication and transport provenance belong to the
 * existing managed caller; an object or `authenticated` flag is not authority.
 *
 * readProject({projectId}) returns the exact project identity and visibility.
 * readIssue({projectId,iid}) returns the native issue, retaining confidential,
 * closed and moved fields for the runner's existing eligibility checks.
 * readBase({projectId,branch}) returns only the exact protected, pinned base.
 * Every call reads again. No response creates a claim, sharing grant or approval.
 *
 * Errors carry a fixed outcome/code, never transport messages or response text.
 * `not_found` means an HTTP 404 at the exact endpoint. GitLab can hide inaccessible
 * private records behind 404; it does NOT prove absence, a free task or deletion.
 * runGitLabNext already catches these errors and returns its normal hand/refusal.
 */
import { types } from "node:util";
import { gitLabIssueSource } from "./gitlab-issue-url.mjs";
import { isGitLabTimestamp } from "./gitlab-timestamp.mjs";

const SHA = /^[0-9a-f]{40}$/;
const MAX_BODY_BYTES = 1 << 20;
const id = (v) => Number.isSafeInteger(v) && v > 0;
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && !types.isProxy(v)
  && [Object.prototype, null].includes(Object.getPrototypeOf(v));
const fields = (v, keys) => plain(v) && Reflect.ownKeys(v).length === keys.length && keys.every((key) => {
  const d = Object.getOwnPropertyDescriptor(v, key);
  return d?.enumerable && Object.hasOwn(d, "value");
});

export class GitLabIssueReadError extends Error {
  constructor(outcome, code) {
    super(`GitLab issue reader: ${code}`);
    this.name = "GitLabIssueReadError";
    this.outcome = outcome;
    this.code = code;
  }
}
const stop = (outcome, code) => { throw new GitLabIssueReadError(outcome, code); };
const need = (condition, code) => { if (!condition) stop("refused", code); };
const text = (v) => typeof v === "string" && v.trim().length > 0 && !v.includes("\0");
function validBranch(value) {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/.test(value)
    && !value.startsWith("refs/") && !value.includes("..") && !value.includes("//")
    && value.split("/").every((p) => p && !p.startsWith(".") && !p.endsWith(".") && !p.endsWith(".lock"));
}

export function createGitLabIssueReader(options) {
  need(fields(options, ["project", "base", "head", "get"]), "invalid_configuration");
  const { project, base, head, get } = options;
  need(fields(project, ["id", "url"]) && id(project.id) && typeof project.url === "string"
    && /^https:\/\/gitlab\.com(?:\/[\w][\w.-]*){2,}$/.test(project.url)
    && !project.url.includes("..") && !/\s/.test(project.url), "invalid_project");
  need(validBranch(base) && typeof head === "string" && SHA.test(head), "invalid_base_binding");
  need(typeof get === "function", "get_transport_required");
  const selected = Object.freeze({ id: project.id, url: project.url });
  const prefix = `https://gitlab.com/api/v4/projects/${selected.id}`;

  function read(url) {
    let response;
    try { response = get(Object.freeze({ method: "GET", url, redirect: "error" })); }
    catch { stop("unknown", "transport_unavailable"); }
    if (types.isPromise(response)) {
      // An unsupported async reply must not leave its private rejection unhandled.
      Promise.prototype.then.call(response, undefined, () => {});
      stop("unknown", "asynchronous_transport_unsupported");
    }
    // Do not inspect a caller's then/getter or retain its original error/cause.
    if (!fields(response, ["status", "url", "body"]) || !Number.isInteger(response.status)
      || response.status < 100 || response.status > 599) stop("unknown", "response_unavailable");
    need(response.url === url, "endpoint_mismatch");
    if (response.status === 404) stop("not_found", "endpoint_not_visible");
    if (response.status >= 300 && response.status < 400) stop("refused", "redirect_refused");
    if (response.status >= 400) stop("unknown", "read_unavailable");
    need(response.status === 200, "unexpected_http_status");
    need(typeof response.body === "string" && Buffer.byteLength(response.body, "utf8") <= MAX_BODY_BYTES, "invalid_body");
    let body;
    try { body = JSON.parse(response.body); }
    catch { stop("refused", "invalid_json_body"); }
    need(plain(body), "invalid_record");
    return body;
  }

  function readProject(request) {
    need(fields(request, ["projectId"]) && request.projectId === selected.id, "invalid_project_request");
    const project = read(prefix);
    need(project.id === selected.id && project.web_url === selected.url
      && project.path_with_namespace === selected.url.slice("https://gitlab.com/".length), "project_identity_mismatch");
    need(["public", "internal", "private"].includes(project.visibility), "project_visibility_unavailable");
    const { id, web_url, path_with_namespace, visibility } = project;
    return { id, web_url, path_with_namespace, visibility };
  }

  function readIssue(request) {
    need(fields(request, ["projectId", "iid"]) && request.projectId === selected.id && id(request.iid), "invalid_issue_request");
    const issue = read(`${prefix}/issues/${request.iid}`);
    need(id(issue.id) && issue.iid === request.iid && issue.project_id === selected.id
      && gitLabIssueSource(selected.url, request.iid, issue.web_url) !== null, "issue_identity_mismatch");
    need(["opened", "closed"].includes(issue.state) && text(issue.issue_type) && typeof issue.confidential === "boolean"
      && Array.isArray(issue.labels) && issue.labels.every(text) && text(issue.title)
      && (issue.description === null || typeof issue.description === "string") && isGitLabTimestamp(issue.updated_at)
      && (!Object.hasOwn(issue, "moved_to_id") || issue.moved_to_id === null || id(issue.moved_to_id)), "invalid_issue_record");
    return issue;
  }

  function readBase(request) {
    need(fields(request, ["projectId", "branch"]) && request.projectId === selected.id && request.branch === base, "invalid_base_request");
    const branch = read(`${prefix}/repository/branches/${encodeURIComponent(base)}`);
    need(branch.name === base && branch.protected === true && plain(branch.commit) && branch.commit.id === head
      && [ `${selected.url}/-/tree/${base}`, `${selected.url}/-/tree/${encodeURIComponent(base)}` ].includes(branch.web_url), "base_binding_changed");
    if (Object.hasOwn(branch.commit, "web_url")) need(branch.commit.web_url === `${selected.url}/-/commit/${head}`, "base_commit_identity_mismatch");
    return branch;
  }

  return Object.freeze({ readProject, readIssue, readBase });
}
