import assert from "node:assert/strict";
import test from "node:test";
import { gitLabIssueOrigin } from "../route-runner.mjs";

let implementation;
try { implementation = await import("../../../lib/gitlab-issue-reader.mjs"); }
catch (error) { if (error.code !== "ERR_MODULE_NOT_FOUND") throw error; }
const PROJECT = { id: 101, url: "https://gitlab.com/reader-fixtures/hub" };
const BASE = "release/fixture", HEAD = "a".repeat(40);
const PROJECT_URL = "https://gitlab.com/api/v4/projects/101";
const ISSUE_URL = "https://gitlab.com/api/v4/projects/101/issues/7";
const BASE_URL = "https://gitlab.com/api/v4/projects/101/repository/branches/release%2Ffixture";
const copy = (v) => JSON.parse(JSON.stringify(v));
function fixture() {
  const issue = { id: 701, iid: 7, project_id: 101, web_url: `${PROJECT.url}/-/issues/7`, issue_type: "issue",
    state: "opened", confidential: false, labels: ["brain:ready"], title: "Public fixture",
    description: "Fixture instructions.\nPreserve this text.", updated_at: "2026-12-01T12:00:00.000Z" };
  const branch = { name: BASE, protected: true, commit: { id: HEAD }, web_url: `${PROJECT.url}/-/tree/${BASE}` };
  const projectRow = { id: 101, web_url: PROJECT.url, path_with_namespace: "reader-fixtures/hub", visibility: "public" };
  const calls = [];
  const get = (request) => {
    calls.push(request);
    return { status: 200, url: request.url, body: JSON.stringify(request.url === PROJECT_URL ? projectRow
      : request.url === ISSUE_URL ? issue : branch) };
  };
  return { issue, branch, projectRow, calls, get };
}
function reader(f, changes = {}) {
  assert.equal(typeof implementation?.createGitLabIssueReader, "function", "the read-only issue transport core must exist");
  return implementation.createGitLabIssueReader({ project: PROJECT, base: BASE, head: HEAD, get: f.get, ...changes });
}
const readIssue = (r) => r.readIssue({ projectId: 101, iid: 7 });
const readBase = (r) => r.readBase({ projectId: 101, branch: BASE });
const readProject = (r) => r.readProject({ projectId: 101 });
function outcome(action, expected, code) {
  assert.throws(action, (error) => error.name === "GitLabIssueReadError" && error.outcome === expected
    && (!code || error.code === code));
}

test("the reader returns the native issue and protected pinned branch through fixed GET endpoints", () => {
  const f = fixture(), r = reader(f);
  assert.deepEqual(readIssue(r), f.issue); assert.deepEqual(readBase(r), f.branch);
  assert.deepEqual(f.calls, [
    { method: "GET", url: ISSUE_URL, redirect: "error" },
    { method: "GET", url: BASE_URL, redirect: "error" },
  ]);
  assert.ok(f.calls.every(Object.isFrozen));
  assert.deepEqual(Object.keys(r).sort(), ["readBase", "readIssue", "readProject"]);
  assert.ok(Object.isFrozen(r));
});

test("each read is fresh, keeps native privacy/closed/moved fields and changes no supplied records", () => {
  const f = fixture(), before = copy(f.issue), r = reader(f);
  const first = readIssue(r); first.labels.push("caller-change");
  assert.deepEqual(f.issue, before);
  f.issue.confidential = true; f.issue.state = "closed"; f.issue.moved_to_id = 800;
  const second = readIssue(r);
  assert.equal(second.confidential, true); assert.equal(second.state, "closed"); assert.equal(second.moved_to_id, 800);
  assert.deepEqual(second.labels, ["brain:ready"]); assert.equal(f.calls.length, 2);
});

test("the project read carries native visibility and refuses changed identity or missing visibility", () => {
  const f = fixture(), r = reader(f);
  assert.deepEqual(readProject(r), f.projectRow);
  f.projectRow.visibility = "private";
  assert.equal(readProject(r).visibility, "private");
  delete f.projectRow.visibility;
  outcome(() => readProject(r), "refused", "project_visibility_unavailable");
  f.projectRow.visibility = "public";
  f.projectRow.path_with_namespace = "other/project";
  outcome(() => readProject(r), "refused", "project_identity_mismatch");
  outcome(() => r.readProject({ projectId: 102 }), "refused", "invalid_project_request");
  assert.ok(f.calls.every(({ url }) => url === PROJECT_URL));
});

test("factory configuration cannot create a default transport or trust an authentication flag", () => {
  const f = fixture();
  for (const changes of [{ get: undefined }, { authenticated: true }, { head: "a".repeat(39) }, { head: HEAD.toUpperCase() },
    { project: { ...PROJECT, id: "101" } }, { project: { ...PROJECT, url: "https://gitlab.com.attacker.invalid/g/h" } },
    { project: { ...PROJECT, url: "https://fixture-user@gitlab.com/reader-fixtures/hub" } },
    { project: { ...PROJECT, url: PROJECT.url + "/" } }, { base: "../other" }, { base: "refs/heads/main" }]) {
    outcome(() => reader(f, changes), "refused");
  }
  assert.equal(f.calls.length, 0);
});

test("wrong project, branch, IID or extra request options are refused before transport", () => {
  const f = fixture(), r = reader(f);
  for (const request of [{ projectId: 102, iid: 7 }, { projectId: 101, iid: "7" }, { projectId: 101, iid: 0 },
    { projectId: 101, iid: 7, url: "https://example.invalid" }, { projectId: 101, iid: 7, method: "POST" }]) {
    outcome(() => r.readIssue(request), "refused");
  }
  for (const request of [{ projectId: 102, branch: BASE }, { projectId: 101, branch: "main" },
    { projectId: 101, branch: BASE, token: "fixture-token" }]) outcome(() => r.readBase(request), "refused");
  assert.equal(f.calls.length, 0);
});

for (const [label, response, expected] of [
  ["not visible", { status: 404 }, "not_found"],
  ["unauthorized", { status: 401 }, "unknown"],
  ["forbidden", { status: 403 }, "unknown"],
  ["rate limit", { status: 429 }, "unknown"],
  ["server unavailable", { status: 503 }, "unknown"],
  ["redirect", { status: 302 }, "refused"],
  ["unexpected created", { status: 201 }, "refused"],
]) test(`HTTP ${label} stays a distinct non-success without disclosing response content`, () => {
  const f = fixture(), secret = "fixture-sensitive-response";
  const r = reader(f, { get: ({ url }) => ({ url, body: secret, ...response }) });
  outcome(() => readIssue(r), expected);
  try { readIssue(r); } catch (error) { assert.ok(!JSON.stringify(error).includes(secret)); assert.ok(!error.message.includes(secret)); }
});

test("transport errors, promises and malformed envelopes remain unknown without exposing transport errors", () => {
  const f = fixture(), secret = "fixture-sensitive-error";
  for (const get of [() => { throw new Error(secret); }, () => Promise.resolve({}), () => null,
    () => ({ status: "200", url: ISSUE_URL, body: "{}" })]) {
    const r = reader(f, { get }); outcome(() => readIssue(r), "unknown");
    try { readIssue(r); } catch (error) { assert.ok(!error.message.includes(secret)); }
  }
});

test("an accidentally rejected asynchronous reply cannot leak its transport error as an unhandled rejection", async () => {
  const f = fixture();
  const r = reader(f, { get: () => Promise.reject(new Error("fixture-sensitive-async-error")) });
  outcome(() => readIssue(r), "unknown");
  await new Promise((resolve) => setImmediate(resolve));
});

test("redirected, foreign or query-altered final endpoints are refused", () => {
  const f = fixture();
  for (const url of [ISSUE_URL + "?other=1", ISSUE_URL.replace("/101/", "/102/"),
    ISSUE_URL.replace("gitlab.com", "example.invalid")]) {
    outcome(() => readIssue(reader(f, { get: () => ({ status: 200, url, body: JSON.stringify(f.issue) }) })), "refused");
  }
});

for (const [label, change] of [
  ["project", x => { x.project_id++; }], ["IID", x => { x.iid++; }], ["missing ID", x => { delete x.id; }],
  ["URL", x => { x.web_url += "?redirect=1"; }], ["visibility", x => { delete x.confidential; }],
  ["state", x => { x.state = "open"; }], ["labels", x => { x.labels = [null]; }],
  ["title", x => { x.title = null; }], ["description", x => { x.description = {}; }],
  ["revision", x => { x.updated_at = "2026-02-30T12:00:00.000Z"; }], ["moved ID", x => { x.moved_to_id = "800"; }],
]) test(`native issue ${label} inconsistency is refused`, () => {
  const f = fixture(); change(f.issue); outcome(() => readIssue(reader(f)), "refused");
});

for (const [label, change] of [
  ["name", x => { x.name = "other"; }], ["unprotected", x => { x.protected = false; }],
  ["unknown protection", x => { delete x.protected; }], ["changed head", x => { x.commit.id = "b".repeat(40); }],
  ["short head", x => { x.commit.id = HEAD.slice(0, 8); }], ["foreign URL", x => { x.web_url = "https://gitlab.com/other/hub/-/tree/main"; }],
]) test(`native branch ${label} cannot stand in for the protected pinned base`, () => {
  const f = fixture(); change(f.branch); outcome(() => readBase(reader(f)), "refused");
});

test("raw JSON text is required; invalid, partial, scalar and oversized bodies are refused", () => {
  const f = fixture();
  for (const body of ["{", "null", "[]", "true", JSON.stringify(f.issue).slice(0, -1), f.issue, " ".repeat((1 << 20) + 1)]) {
    outcome(() => readIssue(reader(f, { get: ({ url }) => ({ status: 200, url, body }) })), "refused");
  }
});

test("the legacy native issue URL and encoded branch display URL stay compatible", () => {
  const f = fixture(); f.issue.web_url = `${PROJECT.url}/issues/7`;
  f.branch.web_url = `${PROJECT.url}/-/tree/${encodeURIComponent(BASE)}`;
  const r = reader(f); assert.deepEqual(readIssue(r), f.issue); assert.deepEqual(readBase(r), f.branch);
});

test("native work-item issue URLs retain privacy fields and use the unchanged issues REST endpoint", () => {
  for (const confidential of [false, true]) {
    const f = fixture();
    f.issue.web_url = `${PROJECT.url}/-/work_items/7`;
    f.issue.confidential = confidential;
    assert.deepEqual(readIssue(reader(f)), f.issue);
    assert.deepEqual(f.calls, [{ method: "GET", url: ISSUE_URL, redirect: "error" }]);
  }
});

for (const [label, webUrl] of [
  ["wrong IID", `${PROJECT.url}/-/work_items/8`],
  ["foreign project", "https://gitlab.com/other/hub/-/work_items/7"],
  ["foreign host", "https://example.invalid/reader-fixtures/hub/-/work_items/7"],
  ["query", `${PROJECT.url}/-/work_items/7?view=other`],
  ["fragment", `${PROJECT.url}/-/work_items/7#other`],
  ["noncanonical IID", `${PROJECT.url}/-/work_items/07`],
]) test(`native work-item URL with ${label} remains refused`, () => {
  const f = fixture(); f.issue.web_url = webUrl;
  outcome(() => readIssue(reader(f)), "refused");
});

test("documented ISO timestamp variants retain their raw issue revision", () => {
  for (const timestamp of [
    "2026-12-01T12:00:00+00:00", "2026-12-01T12:00:00Z", "2026-12-01T12:00:00.1+00:00",
    "2026-12-01T17:30:00.000+05:30", "2026-12-01T07:00:00.000-05:00",
    "2024-02-29T23:59:59.123456Z", "2026-12-01T12:00:00.123456789+00:00",
  ]) {
    const f = fixture(); f.issue.updated_at = timestamp;
    const issue = readIssue(reader(f));
    assert.equal(issue.updated_at, timestamp);
    assert.equal(gitLabIssueOrigin(PROJECT, issue)?.updatedAt, timestamp);
  }
});

test("invalid calendar in issue origin is refused rather than Date.parse-normalized", () => {
  const f = fixture(); f.issue.updated_at = "2026-02-30T12:00:00.000Z";
  assert.equal(gitLabIssueOrigin(PROJECT, f.issue), null);
});

test("reader and origin reject the same malformed, ambiguous or timezone-free timestamp shapes", () => {
  for (const timestamp of [
    "2026-12-01T12:00:00", "December 1, 2026 12:00 UTC", "2026-12-01T12:00:00.000Z\n",
    "2026-12-01T12:00:00.000+24:00", "2026-12-01T12:00:00.000+01:60", "2026-12-01T24:00:00Z",
    "2026-12-01T12:00:60Z", "2026-12-01T12:00:00-00:00", "2026-13-01T12:00:00Z",
    "2026-00-01T12:00:00Z", "2026-12-00T12:00:00Z", "2026-12-01T12:00:00.1234567890Z",
    "2026-12-01t12:00:00z", "2026-12-01T12:00:00.000+0530", "", null, 0,
  ]) {
    const f = fixture(); f.issue.updated_at = timestamp;
    outcome(() => readIssue(reader(f)), "refused");
    assert.equal(gitLabIssueOrigin(PROJECT, f.issue), null);
  }
});

test("equivalent instants and submillisecond revisions never collapse the stable issue-origin representation", () => {
  for (const [left, right] of [
    ["2026-12-01T12:00:00.000Z", "2026-12-01T17:30:00.000+05:30"],
    ["2026-12-01T12:00:00.123456Z", "2026-12-01T12:00:00.123457Z"],
  ]) {
    const a = fixture(), b = fixture(); a.issue.updated_at = left; b.issue.updated_at = right;
    assert.equal(Date.parse(left), Date.parse(right));
    const before = gitLabIssueOrigin(PROJECT, readIssue(reader(a)));
    const after = gitLabIssueOrigin(PROJECT, readIssue(reader(b)));
    assert.equal(before.updatedAt, left); assert.equal(after.updatedAt, right);
    assert.notDeepEqual(before, after);
  }
});
