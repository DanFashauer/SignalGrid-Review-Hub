import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { observeGitLabDraftProposal } from "../../../lib/gitlab-merge-collector.mjs";

const projectId = 101;
const repositoryUrl = "https://gitlab.com/draft-fixtures/hub";
const api = `https://gitlab.com/api/v4/projects/${projectId}`;
const issueIid = 17;
const attemptId = "a".repeat(32);
const targetBranch = "SignalGrid_Alpha";
const sourceBranch = `brain/gitlab-issue-${issueIid}-${attemptId}`;
const headSha = "b".repeat(40);
const targetSha = "c".repeat(40);
const claimSha = "d".repeat(40);
const authorId = 25;
const mergeRequestIid = 7;
const url = `${repositoryUrl}/-/merge_requests/${mergeRequestIid}`;
const description = `Validate the scoped fixture documentation.\n\n<!-- signalgrid-gitlab-draft:${attemptId} -->\n`;
const sha256 = value => createHash("sha256").update(value).digest("hex");

function fixture() {
  const expected = {
    projectId, repositoryUrl, issueIid, targetSha, headSha, attemptId, authorId, claimSha,
    descriptionSha256: sha256(description), mergeRequestIid: null,
  };
  const endpoints = {
    project: api,
    source: `${api}/repository/branches/${encodeURIComponent(sourceBranch)}`,
    target: `${api}/repository/branches/${targetBranch}`,
    list: `${api}/merge_requests?scope=all&state=all&source_branch=${encodeURIComponent(sourceBranch)}&target_branch=${targetBranch}&per_page=100&page=1`,
    detail: `${api}/merge_requests/${mergeRequestIid}`,
  };
  const draft = {
    id: 271, iid: mergeRequestIid, web_url: url, source_branch: sourceBranch, target_branch: targetBranch,
    project_id: projectId, source_project_id: projectId, target_project_id: projectId,
    state: "opened", draft: true, work_in_progress: true, sha: headSha, author: { id: authorId }, description,
  };
  const projection = {
    project: { id: projectId, path_with_namespace: "draft-fixtures/hub", web_url: repositoryUrl, visibility: "private" },
    source: { name: sourceBranch, commit: { id: headSha } },
    target: { name: targetBranch, commit: { id: targetSha }, protected: true },
    list: [structuredClone(draft)],
    detail: { ...structuredClone(draft), diff_refs: { head_sha: headSha } },
  };
  const pagination = { page: 1, nextPage: null, total: 1 };
  const reads = new Map();
  const violations = [];
  const endpointNames = new Map(Object.entries(endpoints).map(([name, endpoint]) => [endpoint, name]));
  const beforeReply = new Map();
  const get = request => {
    const endpoint = endpointNames.get(request?.url);
    if (!endpoint || request.method !== "GET" || request.redirect !== "error") {
      violations.push(request);
      throw new Error("unregistered fixture request");
    }
    const count = (reads.get(endpoint) ?? 0) + 1;
    reads.set(endpoint, count);
    beforeReply.get(endpoint)?.(count);
    return { status: 200, url: request.url, body: JSON.stringify(projection[endpoint]),
      ...(endpoint === "list" ? { pagination: { ...pagination } } : {}) };
  };
  const observe = (read = get) => {
    const result = observeGitLabDraftProposal(expected, read);
    assert.deepEqual(violations, [], "the observer may only issue GETs to the exact selected fixture endpoints");
    return result;
  };
  return { expected, endpoints, projection, pagination, reads, beforeReply, get, observe };
}

function assertHeld(result) {
  assert.equal(result.status, "held");
  assert.equal(result.authority, false);
  assert.equal(result.proposal, null);
}

for (const [name, iid, total] of [
  ["a lost POST response recovers the uniquely identified draft", null, 1],
  ["a retained IID can be confirmed with an explicit terminal page and unknown total", mergeRequestIid, null],
]) test(name, () => {
  const f = fixture();
  f.expected.mergeRequestIid = iid;
  f.pagination.total = total;
  const result = f.observe();
  assert.equal(result.status, "confirmed_draft");
  assert.equal(result.authority, false);
  assert.equal(result.proposal.mergeRequestIid, mergeRequestIid);
  assert.equal(result.proposal.sourceBranch, sourceBranch);
  assert.equal(result.proposal.headSha, headSha);
  assert.equal(result.proposal.targetSha, targetSha);
  assert.equal(result.proposal.url, url);
  assert.match(result.proposal.recordSha256, /^[a-f0-9]{64}$/);
  for (const endpoint of ["project", "source", "target", "detail"]) {
    assert.ok(f.reads.get(endpoint) >= 2, `refresh ${endpoint} before confirmation`);
  }
  assert.ok(f.reads.get("list") >= 2, "refresh the complete branch-pair inventory");
});

for (const [name, change, endpoint] of [
  ["list head changes", f => { f.projection.list[0].sha = targetSha; }, "list"],
  ["detail diff head changes", f => { f.projection.detail.diff_refs.head_sha = targetSha; }, "detail"],
  ["draft details omit the attested diff head", f => { delete f.projection.detail.diff_refs; }, "detail"],
  ["two drafts share the selected branches", f => {
    f.projection.list.push({ ...f.projection.list[0], id: 272, iid: 8, web_url: `${repositoryUrl}/-/merge_requests/8` });
    f.pagination.total = 2;
  }, "list"],
  ["one matching draft is on an incomplete page", f => { f.pagination.nextPage = 2; }, "list"],
  ["terminal page count disagrees with its rows", f => { f.pagination.total = 2; }, "list"],
  ["selected author differs in the detail", f => { f.projection.detail.author.id = 26; }, "detail"],
  ["known IID differs from the listed draft", f => { f.expected.mergeRequestIid = 8; }, "list"],
  ["same-name branch comes from a fork", f => { f.projection.list[0].source_project_id = 202; }, "list"],
  ["detail returns a different global merge-request ID", f => { f.projection.detail.id = 272; }, "detail"],
  ["only a closed sibling exists", f => { f.projection.list[0].state = "closed"; }, "list"],
  ["only a non-draft merge request exists", f => {
    f.projection.list[0].draft = false;
    f.projection.list[0].work_in_progress = false;
  }, "list"],
  ["the same project has become public", f => { f.projection.project.visibility = "public"; }, "project"],
  ["target protection is missing", f => { delete f.projection.target.protected; }, "target"],
  ["the intent marker has the wrong attempt even with a matching description digest", f => {
    const replacement = description.replace(attemptId, "e".repeat(32));
    f.expected.descriptionSha256 = sha256(replacement);
    f.projection.list[0].description = replacement;
    f.projection.detail.description = replacement;
  }, "list"],
  ["the right marker comes with an unexpected description", f => {
    f.projection.detail.description = description.replace("scoped", "unscoped");
  }, "detail"],
]) test(`${name} holds the claim`, () => {
  const f = fixture();
  change(f);
  assertHeld(f.observe());
  assert.ok(f.reads.has(endpoint), "refusal reached the changed record");
});

for (const endpoint of ["source", "target", "detail"]) test(`a moving ${endpoint} cannot close the proposal`, () => {
  const f = fixture();
  f.beforeReply.set(endpoint, count => {
    if (count === 1) return;
    if (endpoint === "detail") f.projection.detail.author.id = 26;
    else f.projection[endpoint].commit.id = "e".repeat(40);
  });
  assertHeld(f.observe());
  assert.ok(f.reads.get(endpoint) >= 2);
});

test("a closed sibling appearing on the refreshed list keeps the proposal held", () => {
  const f = fixture();
  f.beforeReply.set("list", count => {
    if (count !== 2) return;
    f.projection.list.push({ ...f.projection.list[0], id: 272, iid: 8, state: "closed",
      web_url: `${repositoryUrl}/-/merge_requests/8` });
    f.pagination.total = 2;
  });
  assertHeld(f.observe());
  assert.ok(f.reads.get("list") >= 2);
});

test("a changed global ID on the refreshed list keeps the proposal held", () => {
  const f = fixture();
  f.beforeReply.set("list", count => {
    if (count === 2) f.projection.list[0].id = 272;
  });
  assertHeld(f.observe());
  assert.ok(f.reads.get("list") >= 2);
});

test("a draft inventory with unobserved HTTP status cannot close the proposal", () => {
  const f = fixture();
  assertHeld(f.observe(request => {
    const response = f.get(request);
    return request.url === f.endpoints.list ? { ...response, status: null } : response;
  }));
  assert.ok(f.reads.has("list"));
});

test("a malformed issue identity refuses before transport", () => {
  const f = fixture();
  f.expected.issueIid = 0;
  assertHeld(f.observe());
  assert.equal(f.reads.size, 0);
});

test("an HTTP 200 from a different list URL cannot confirm the selected draft", () => {
  const f = fixture();
  assertHeld(f.observe(request => {
    const response = f.get(request);
    return request.url === f.endpoints.list ? { ...response, url: response.url + "0" } : response;
  }));
  assert.ok(f.reads.has("list"));
});
