import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import test from "node:test";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createGitLabQueueForge } from "../../../lib/gitlab-queue-forge.mjs";
import * as draftCreation from "../../../lib/gitlab-draft-create.mjs";
import { observeGitLabDraftProposal } from "../../../lib/gitlab-merge-collector.mjs";
import * as queue from "../../../work-queue.mjs";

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

const fixtureHeads = { headSha, targetSha };
function fixture({ headSha, targetSha } = fixtureHeads) {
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

test("pinned title changes the proof digest while the legacy read-only proof stays byte-compatible", () => {
  const f = fixture();
  const title = "Draft: Exact fixture title";
  f.projection.list[0].title = title;
  f.projection.detail.title = title;
  const unbound = f.observe();
  assert.equal(unbound.status, "confirmed_draft");
  const { recordSha256, ...binding } = unbound.proposal;
  const originalProof = { ...binding, recordId: f.projection.detail.id,
    authorId, descriptionSha256: f.expected.descriptionSha256 };
  assert.equal(recordSha256, sha256(JSON.stringify(originalProof)));
  const titleSha256 = sha256(title);
  const bound = observeGitLabDraftProposal({ ...f.expected, titleSha256 }, f.get);
  assert.equal(bound.status, "confirmed_draft");
  assert.deepEqual(bound.proposal, { ...binding, recordSha256: sha256(JSON.stringify({ ...originalProof, titleSha256 })) });
  assert.notEqual(bound.proposal.recordSha256, recordSha256);
});

for (const endpoint of ["list", "detail"]) test(`a different pinned title on the second ${endpoint} read stays held`, () => {
  const f = fixture();
  const title = "Draft: Exact fixture title";
  f.projection.list[0].title = title;
  f.projection.detail.title = title;
  f.beforeReply.set(endpoint, count => {
    if (count !== 2) return;
    if (endpoint === "list") delete f.projection.list[0].title;
    else f.projection.detail.title = "Draft: Renamed fixture";
  });
  assertHeld(observeGitLabDraftProposal({ ...f.expected, titleSha256: sha256(title) }, f.get));
  assert.equal(f.reads.get(endpoint), 2);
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

function draftCreationFixture(t, { publication = false, objects } = {}) {
  const temp = mkdtempSync(join(realpathSync(tmpdir()), "sg-draft-creation-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const f = fixture(objects);
  const { headSha, targetSha } = f.expected;
  const workId = `gitlab-issue:${projectId}:${issueIid}`;
  const token = "fixture-custodian";
  const originalClaimSha = "e".repeat(40);
  const seedSha = "f".repeat(40);
  const tree = objects?.tree ?? "1".repeat(40);
  const generation = "g1", buildAttemptId = "fixture-build";
  const marker = "2".repeat(64), date = "2026-12-03T15:00:00.000Z";
  const project = { id: projectId, url: repositoryUrl };
  const namespace = "signalgrid-claim-slots";
  const ref = `refs/heads/${namespace}/${generation}/${Buffer.from(workId).toString("hex")}`;
  const legacyRef = `refs/queue/claims/${Buffer.from(workId).toString("hex")}`;
  const raw = Buffer.from(JSON.stringify({ schema: "signalgrid-claim-slot-reference/v1", project,
    namespace, generation, workId, attemptId: buildAttemptId, sourceSha: targetSha, state: "vacant" }));
  const slot = { namespace, generation, workId, attemptId: buildAttemptId, sourceSha: targetSha, seedSha,
    seedTree: tree, manifestSha256: sha256(raw), taskSha256: sha256(workId),
    historySha256: "3".repeat(64), writerId: "fixture" };
  const claim = { v: 2, task: workId, action: null, model: null, lane: "mac-brain", holder: sha256(token),
    leaseMin: 5, pr: null, headSha: null, reviews: {} };
  const commits = new Map([
    [targetSha, { parents: [], message: "fixture baseline", clock: "client" }],
    [seedSha, { parents: [targetSha], message: "fixture seed", clock: "client" }],
    [originalClaimSha, { parents: [seedSha], message: JSON.stringify({ ...claim, state: "claimed" }), clock: "server" }],
    [claimSha, { parents: [originalClaimSha], message: JSON.stringify({ ...claim, state: "built",
      leaseFrom: originalClaimSha, buildBindingSha256: marker }), clock: "server" }],
  ]);
  const mutations = [];
  let tip = claimSha;
  let activeTarget = targetSha;
  const mergedClaimSha = "7".repeat(40);
  let beforeClaimWrite = () => {};
  let beforeMainlineRead = () => {};
  let afterClaimWrite = () => {};
  const publishedSha = "6".repeat(40);
  const makeForge = () => createGitLabQueueForge({ project, base: targetBranch, seededSlot: slot, primitives: {
    readRef(request) {
      if (request.ref !== ref) beforeMainlineRead();
      return { ...request, state: "present", sha: request.ref === ref ? tip : activeTarget };
    },
    readCommit: request => ({ ...request, date, tree, ...commits.get(request.sha) }),
    observeClaimSlot({ tip }) {
      const branch = { status: 200, ref, sha: tip, protected: true };
      return { project, status: 200, visibility: "private", branchBefore: branch, branchAfter: { ...branch },
        policy: { complete: true, ref, allEffectiveMatchingRules: [{ allowForcePush: false, writerIds: ["fixture"] }] },
        history: { state: "fresh", digest: slot.historySha256, workId, attemptId: buildAttemptId, ref, legacyRef },
        manifest: { status: 200, commitSha: seedSha, path: "claim-slot.json", raw } };
    },
    createCommit({ project, message, tree: issuedTree, parents }) {
      mutations.push("claim issuance");
      if (!publication) throw Error("draft creation may not move the claim");
      if (JSON.parse(message).state === "merged") {
        assert.deepEqual(parents, [tip]);
        assert.equal(issuedTree, tree);
        assert.ok(readdirSync(temp).some(name => name.endsWith(".merge.intent.json")));
        const commit = { parents, message, clock: "server", date: "2026-12-03T15:00:29.000Z" };
        commits.set(mergedClaimSha, commit);
        return { project, sha: mergedClaimSha, tree, ...commit };
      }
      assert.deepEqual(parents, [claimSha]);
      assert.equal(issuedTree, tree);
      assert.ok(readdirSync(temp).some(name => name.endsWith(".claim.intent.json")));
      const commit = { parents, message, clock: "server" };
      commits.set(publishedSha, commit);
      return { project, sha: publishedSha, ...commit, date, tree };
    },
    compareAndSwapRef() { mutations.push("claim append"); throw Error("draft creation may not move the claim"); },
    compareAndSwapRefGuarded({ project, ref: updatedRef, expectedSha, sha, beforeWrite }) {
      if (!publication) throw Error("draft creation may not move the claim");
      assert.equal(updatedRef, ref);
      assert.equal(expectedSha, tip);
      assert.equal(sha, expectedSha === claimSha ? publishedSha : mergedClaimSha);
      beforeClaimWrite();
      if (!beforeWrite()) throw Error("claim write held");
      mutations.push("claim append");
      tip = sha;
      afterClaimWrite();
      return { project, ref, expectedSha, sha, outcome: "applied" };
    },
  } });
  const forge = makeForge();
  const title = "Draft: Public-safe fixture title";
  const expected = { ...f.expected, mergeRequestIid: null, generation, buildAttemptId, originalClaimSha,
    buildBindingSha256: marker, treeSha: tree, artifactSha256: "4".repeat(64),
    clearanceSha256: "5".repeat(64), titleSha256: sha256(title) };
  const verifyArtifact = selection => ({ selection: { ...selection }, title, description });
  f.projection.list = [];
  f.pagination.total = 0;
  const draft = f.projection.detail;
  draft.title = title;
  let source = null;
  let now = Date.parse(date) + 30_000;
  const transport = {
    get(request) { return f.get(request); },
    readSource: () => ({ projectId, repositoryUrl, state: source === null ? "vacant" : "present", sourceBranch,
      targetBranch, targetSha, targetProtected: true, visibility: "private", headSha: source, treeSha: source === null ? null : tree }),
    pushSource(request, beforeWrite) {
      assert.equal(request.headSha, headSha);
      assert.equal(request.treeSha, tree);
      assert.ok(readdirSync(temp).some(name => name.endsWith(".source.intent.json")));
      if (beforeWrite() !== true) return;
      mutations.push("source");
      source = request.headSha;
    },
    createDraft(request, beforeWrite) {
      assert.equal(request.title, title);
      assert.equal(request.description, description);
      assert.ok(readdirSync(temp).some(name => name.endsWith(".draft.intent.json")));
      if (beforeWrite() !== true) return;
      mutations.push("draft");
      f.projection.list = [draft];
      f.pagination.total = 1;
    },
  };
  const deliver = overrides => {
    assert.equal(typeof draftCreation.coordinateGitLabDraftCreation, "function", "draft creation coordinator is missing");
    return draftCreation.coordinateGitLabDraftCreation({ expected, token, forge, verifyArtifact, transport,
      stateDir: temp, now: () => now, ...overrides });
  };
  const publish = overrides => {
    assert.equal(typeof draftCreation.coordinateGitLabDraftPublication, "function", "the recorded draft handoff is missing");
    return draftCreation.coordinateGitLabDraftPublication({ expected, token, forge, verifyArtifact, transport,
      stateDir: temp, now: () => now, ...overrides });
  };
  const publishGuarded = overrides => {
    const coordinate = draftCreation.coordinateGitLabGuardedDraftPublication ?? draftCreation.coordinateGitLabDraftPublication;
    return coordinate({ expected, token, forge, verifyArtifact, transport,
      stateDir: temp, now: () => now, ...overrides });
  };
  function addReviews([codexDate, cloudDate] = [date, date]) {
    assert.equal(tip, publishedSha);
    for (const [lane, sha, reviewDate] of [["codex", "8".repeat(40), codexDate], ["cloud-claude", "9".repeat(40), cloudDate]]) {
      const body = JSON.parse(commits.get(tip).message);
      body.reviews[lane] = { pr: mergeRequestIid, headSha };
      commits.set(sha, { parents: [tip], message: JSON.stringify(body), clock: "server", date: reviewDate });
      tip = sha;
    }
    return tip;
  }
  function setActiveTarget(value) {
    activeTarget = value;
    if (!commits.has(value)) commits.set(value, { parents: [targetSha], message: "fixture Alpha tip", clock: "client" });
  }
  return { deliver, publish, publishGuarded, makeForge, publishedSha, readClaim: () => JSON.parse(commits.get(tip).message),
    addReviews, setActiveTarget, token, forge, now: () => now, mergedClaimSha,
    projection: f.projection, expected, transport, mutations, temp, resetNow: () => { now = Date.parse(date) + 30_000; },
    beforeClaimWrite: fn => { beforeClaimWrite = fn; },
    beforeMainlineRead: fn => { beforeMainlineRead = fn; },
    afterClaimWrite: fn => { afterClaimWrite = fn; },
    expire: () => { now = Date.parse(date) + 5 * 60_000; }, moveSource: value => { source = value; } };
}

const exactEffect = (request, iid, status = "applied") => ({
  schema: "signalgrid-gitlab-draft-effect/v1", status,
  requestSha256: sha256(JSON.stringify(Object.fromEntries(Object.keys(request).sort().map(key => [key, request[key]])))),
  mergeRequestIid: iid, authority: false,
});

function useExactWrites(f) {
  const { pushSource, createDraft } = f.transport;
  f.transport.pushSource = (request, beforeWrite) => {
    pushSource(request, beforeWrite);
    return exactEffect(request, null);
  };
  f.transport.createDraft = (request, beforeWrite) => {
    createDraft(request, beforeWrite);
    return exactEffect(request, mergeRequestIid);
  };
}

function mergedGitFixture(t, { changeDuringMerge = false, sideParent = false, longHistory = false } = {}) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "sg-private-merge-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: "fixture@example.invalid", GIT_COMMITTER_NAME: "Fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.invalid" };
  const git = (...args) => execFileSync("/usr/bin/git", ["-c", "core.hooksPath=/dev/null", ...args],
    { cwd: root, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 5000 }).trim();
  const write = (name, content) => fs.writeFileSync(join(root, name), content);
  git("init", "-q", "-b", targetBranch);
  write("existing.txt", "original target\n");
  git("add", "existing.txt");
  git("commit", "-qm", "fixture base");
  if (longHistory) {
    const start = git("rev-parse", "HEAD"), message = "fixture history";
    const history = ["feature done\n"];
    for (let index = 0; index < 4096; index++) {
      history.push(`commit refs/heads/${targetBranch}\ncommitter Fixture <fixture@example.invalid> 1764705600 +0000\ndata ${message.length}\n${message}\n`);
      if (index === 0) history.push(`from ${start}\n`);
      history.push("\n");
    }
    history.push("done\n");
    execFileSync("/usr/bin/git", ["-c", "core.hooksPath=/dev/null", "fast-import", "--quiet"],
      { cwd: root, env, input: history.join(""), timeout: 10000 });
    assert.equal(git("rev-list", "--first-parent", "--count", "HEAD"), "4097");
  }
  const targetSha = git("rev-parse", "HEAD");
  git("checkout", "-qb", sourceBranch);
  write("result.txt", "candidate bytes\n");
  git("add", "result.txt");
  git("commit", "-qm", "candidate");
  const headSha = git("rev-parse", "HEAD"), tree = git("rev-parse", "HEAD^{tree}");
  git("checkout", "-q", targetBranch);
  write("existing.txt", "target changed independently\n");
  git("commit", "-qam", "advance target before merge");
  if (sideParent) git("checkout", "-qb", "other-integration");
  if (changeDuringMerge) {
    git("merge", "-q", "--no-ff", "--no-commit", sourceBranch);
    write("result.txt", "different landed bytes\n");
    git("add", "result.txt");
    git("commit", "-qm", "changed merge");
  } else git("merge", "-q", "--no-ff", "-m", "merge candidate", sourceBranch);
  const mergeSha = git("rev-parse", "HEAD");
  if (sideParent) {
    git("checkout", "-q", targetBranch);
    git("commit", "--allow-empty", "-qm", "advance protected branch independently");
    git("merge", "-q", "--no-ff", "-m", "integrate the other branch", "other-integration");
  }
  git("branch", "-D", sourceBranch);
  git("commit", "--allow-empty", "-qm", "advance after merge");
  return { root, targetSha, headSha, tree, mergeSha, currentTargetSha: git("rev-parse", "HEAD") };
}

function retainedMergeFixture(t, options) {
  const objects = mergedGitFixture(t, options);
  const f = draftCreationFixture(t, { publication: true, objects });
  useExactWrites(f);
  const original = f.publishGuarded();
  assert.equal(original.status, "recorded", original.reasonCode);
  const { dev, ino, uid, mode } = fs.lstatSync(f.temp, { bigint: true });
  const stateDirIdentity = { device: String(dev), inode: String(ino), uid: Number(uid), mode: Number(mode) };
  const recorded = { mergeRequestIid, recordSha256: original.proposal.recordSha256, claimSha: original.claimSha };
  const reads = [];
  function observe(overrides = {}) {
    const get = request => {
      reads.push(request);
      return f.transport.get(request);
    };
    return draftCreation.observeGitLabSeededMerge({ expected: f.expected, stateDir: f.temp,
      stateDirIdentity, recorded, checkoutRoot: objects.root, get, ...overrides });
  }
  function markMerged() {
    f.projection.target.commit.id = objects.currentTargetSha;
    f.setActiveTarget(objects.currentTargetSha);
    Object.assign(f.projection.detail, { state: "merged", draft: false, work_in_progress: false,
      title: "Public-safe fixture title", merge_commit_sha: objects.mergeSha, squash_commit_sha: null,
      merged_at: "2026-12-03T15:00:16Z" });
    f.projection.source = null;
  }
  return { f, objects, observe, markMerged, reads, stateDirIdentity, recorded };
}

test("an authentic recorded draft only settles after the exact Git merge and stable protected tip", t => {
  const { f, observe, markMerged, objects, reads } = retainedMergeFixture(t);
  assert.equal(observe().status, "held", "both prior draft effects and a recorded claim cannot settle an open MR");
  reads.length = 0;
  markMerged();
  const journalBefore = readdirSync(f.temp).map(name => [name, readFileSync(join(f.temp, name), "utf8")]);
  const result = observe();
  assert.equal(result.status, "observed", result.reasonCode);
  assert.equal(result.authority, false);
  assert.equal(result.evidence.mergeSha, objects.mergeSha);
  assert.equal(result.evidence.currentTargetSha, objects.currentTargetSha);
  assert.deepEqual(f.mutations, ["source", "draft", "claim issuance", "claim append"]);
  assert.deepEqual(readdirSync(f.temp).map(name => [name, readFileSync(join(f.temp, name), "utf8")]), journalBefore);
  const endpoints = [api, `${api}/merge_requests/${mergeRequestIid}`, `${api}/repository/branches/${targetBranch}`];
  assert.deepEqual(reads.map(row => row.url).sort(), [...endpoints, ...endpoints].sort());
  assert.ok(reads.every(row => row.method === "GET" && row.redirect === "error"));
});

test("a complete protected Alpha history window tolerates bounded Git advisories", t => {
  const { observe, markMerged, objects } = retainedMergeFixture(t, { longHistory: true });
  markMerged();
  const result = observe();
  assert.equal(result.status, "observed", result.reasonCode);
  assert.equal(result.evidence.mergeSha, objects.mergeSha);
});

test("a real merge that changes the artifact cannot settle the retained draft", t => {
  const { observe, markMerged } = retainedMergeFixture(t, { changeDuringMerge: true });
  markMerged();
  assert.equal(observe().reasonCode, "merge_artifact_unverified");
});

test("unmatched draft record, journal identity or missing terminal stays held before hosted reads", t => {
  const { f, observe, markMerged, reads, recorded, stateDirIdentity } = retainedMergeFixture(t);
  markMerged();
  assert.equal(observe({ recorded: { ...recorded, recordSha256: "a".repeat(64) } }).status, "held");
  assert.equal(observe({ stateDirIdentity: { ...stateDirIdentity, inode: "1" } }).status, "held");
  fs.unlinkSync(join(f.temp, readdirSync(f.temp).find(name => name.endsWith(".claim.recorded.json"))));
  assert.equal(observe().status, "held");
  assert.deepEqual(reads, []);
});

test("a substitute GitLab MR record and source project cannot supply the retained merge proof", t => {
  const { f, observe, markMerged } = retainedMergeFixture(t);
  markMerged();
  const { detail } = f.projection;
  const id = detail.id;
  detail.id += 1;
  assert.equal(observe().reasonCode, "merge_event_unverified");
  detail.id = id;
  detail.source_project_id += 1;
  assert.equal(observe().reasonCode, "merge_event_unverified");
});

test("a positive merged row cannot replace offline ancestry or a matching protected tip", t => {
  const { f, objects, observe, markMerged } = retainedMergeFixture(t);
  markMerged();
  f.projection.detail.merge_commit_sha = objects.targetSha;
  assert.equal(observe().reasonCode, "merge_lineage_unverified");
  f.projection.detail.merge_commit_sha = objects.mergeSha;
  f.projection.target.commit.id = objects.mergeSha;
  assert.equal(observe().reasonCode, "merge_lineage_unverified");
});

test("a merge reachable only through another merge's second parent does not settle direct Alpha delivery", t => {
  const { observe, markMerged } = retainedMergeFixture(t, { sideParent: true });
  markMerged();
  assert.equal(observe().reasonCode, "merge_lineage_unverified");
});

test("changed hosted target or replaced terminal during the final reads stays held", t => {
  const { f, objects, observe, markMerged } = retainedMergeFixture(t);
  markMerged();
  const targetUrl = api + "/repository/branches/" + targetBranch;
  const terminal = join(f.temp, readdirSync(f.temp).find(name => name.endsWith(".claim.recorded.json")));
  let targets = 0;
  assert.equal(observe({ get(request) {
    if (request.url === targetUrl && ++targets === 2) f.projection.target.commit.id = objects.mergeSha;
    return f.transport.get(request);
  } }).reasonCode, "merge_readback_changed");
  markMerged();
  targets = 0;
  assert.equal(observe({ get(request) {
    if (request.url === targetUrl && ++targets === 2) {
      fs.renameSync(terminal, terminal + ".retained");
      fs.copyFileSync(terminal + ".retained", terminal);
    }
    return f.transport.get(request);
  } }).status, "held");
});

function settleRetained(fixture, expectedClaimSha, overrides = {}) {
  assert.equal(typeof queue.recordGitLabSeededMerge, "function", "the seeded settlement entry is missing");
  const { f, objects, recorded, stateDirIdentity } = fixture;
  return queue.recordGitLabSeededMerge({ expected: f.expected, stateDir: f.temp, stateDirIdentity, recorded,
    checkoutRoot: objects.root, get: f.transport.get, expectedClaimSha, token: f.token, forge: f.forge, now: f.now, ...overrides });
}

function settlementRows(f) {
  return readdirSync(f.temp).filter(name => /\.merge\.(?:intent|recorded)\.json$/.test(name)).sort();
}

test("seeded settlement reopens the original and records the verified merge with its unchanged lease", t => {
  const selected = retainedMergeFixture(t);
  const { f, objects } = selected;
  const tip = f.addReviews();
  selected.markMerged();
  const prior = f.readClaim();
  const result = settleRetained(selected, tip);
  assert.equal(result.status, "recorded", result.reasonCode);
  assert.equal(result.claimSha, f.mergedClaimSha);
  assert.equal(result.authority, false);
  const [intent, recorded] = settlementRows(f).map(name => JSON.parse(readFileSync(join(f.temp, name), "utf8")));
  const mergeBindingSha256 = sha256(JSON.stringify(intent.evidence));
  assert.deepEqual(f.readClaim(), { ...prior, state: "merged", mergeBindingSha256 });
  assert.equal(intent.evidence.mergeSha, objects.mergeSha);
  assert.equal(intent.evidence.currentTargetSha, objects.currentTargetSha);
  assert.equal(intent.evidence.expectedClaimSha, tip);
  assert.equal(intent.evidence.headSha, objects.headSha);
  assert.deepEqual(recorded.evidence, { mergeBindingSha256, claimSha: f.mergedClaimSha });
  assert.equal(f.mutations.length, 6);
  assert.equal(settleRetained(selected, tip, { forge: f.makeForge() }).status, "held");
  assert.equal(f.mutations.length, 6);
});

test("an open MR, missing reviews or expired original lease refuses before a settlement intent", t => {
  const selected = retainedMergeFixture(t);
  const { f } = selected;
  const tip = f.addReviews();
  assert.equal(settleRetained(selected, tip).status, "held");
  selected.markMerged();
  assert.equal(settleRetained(selected, f.publishedSha).status, "held");
  f.expire();
  assert.equal(settleRetained(selected, tip).status, "held");
  assert.deepEqual(settlementRows(f), []);
  assert.equal(f.mutations.length, 4);
});

for (const [name, dates] of [
  ["both reviews appended after landing", ["2026-12-03T15:00:17Z", "2026-12-03T15:00:18Z"]],
  ["a reviewed parent dated later than its child", ["2026-12-03T15:00:17Z", "2026-12-03T15:00:14Z"]],
]) test(`${name} cannot establish pre-merge review`, t => {
  const selected = retainedMergeFixture(t);
  const { f } = selected;
  const tip = f.addReviews(dates);
  selected.markMerged();
  assert.equal(settleRetained(selected, tip).status, "held");
  assert.deepEqual(settlementRows(f), []);
  assert.equal(f.mutations.length, 4);
});

test("Alpha movement at the provider edge keeps the original settlement intent held across restart", t => {
  const selected = retainedMergeFixture(t);
  const { f, objects } = selected;
  const tip = f.addReviews();
  selected.markMerged();
  f.beforeClaimWrite(() => { f.setActiveTarget(objects.mergeSha); });
  const result = settleRetained(selected, tip);
  assert.equal(result.status, "held");
  assert.equal(f.readClaim().state, "pr");
  assert.equal(f.mutations.length, 5, "issuance occurred without an authorized ref update");
  assert.equal(settlementRows(f).length, 1);
  f.setActiveTarget(objects.currentTargetSha);
  f.beforeClaimWrite(() => {});
  assert.equal(settleRetained(selected, tip, { forge: f.makeForge() }).status, "held");
  assert.equal(f.mutations.length, 5);
});

test("a replaced settlement intent cannot authorize the guarded ref update", t => {
  const selected = retainedMergeFixture(t);
  const { f } = selected;
  const tip = f.addReviews();
  selected.markMerged();
  f.beforeClaimWrite(() => {
    const [name] = settlementRows(f);
    const path = join(f.temp, name);
    fs.renameSync(path, path + ".original");
    fs.copyFileSync(path + ".original", path);
  });
  assert.equal(settleRetained(selected, tip).status, "held");
  assert.equal(f.readClaim().state, "pr");
  assert.equal(f.mutations.length, 5);
  assert.equal(settlementRows(f).length, 1);
});

test("intent replacement during the final Alpha provider read holds before the ref update", t => {
  const selected = retainedMergeFixture(t);
  const { f } = selected;
  const tip = f.addReviews();
  selected.markMerged();
  f.beforeClaimWrite(() => f.beforeMainlineRead(() => {
    f.beforeMainlineRead(() => {});
    const [name] = settlementRows(f);
    const path = join(f.temp, name);
    fs.renameSync(path, path + ".original");
    fs.copyFileSync(path + ".original", path);
  }));
  assert.equal(settleRetained(selected, tip).status, "held");
  assert.equal(f.readClaim().state, "pr");
  assert.equal(f.mutations.length, 5);
  assert.equal(settlementRows(f).length, 1);
});

test("a replacement object store with the same Git objects cannot authorize a ref update", t => {
  const selected = retainedMergeFixture(t);
  const { f, objects } = selected;
  const tip = f.addReviews();
  selected.markMerged();
  const gitDir = join(objects.root, ".git");
  f.beforeClaimWrite(() => {
    fs.renameSync(gitDir, gitDir + ".retained");
    fs.cpSync(gitDir + ".retained", gitDir, { recursive: true });
  });
  assert.equal(settleRetained(selected, tip).status, "held");
  assert.equal(f.readClaim().state, "pr");
  assert.equal(f.mutations.length, 5);
  assert.equal(settlementRows(f).length, 1);
});

test("Alpha movement after the claim update leaves the exact original without a local completion", t => {
  const selected = retainedMergeFixture(t);
  const { f, objects } = selected;
  const tip = f.addReviews();
  selected.markMerged();
  f.afterClaimWrite(() => { f.setActiveTarget(objects.mergeSha); });
  assert.equal(settleRetained(selected, tip).status, "held");
  assert.equal(f.readClaim().state, "merged");
  assert.equal(f.mutations.length, 6);
  assert.equal(settlementRows(f).length, 1);
});

test("guarded delivery holds a matching source installed by a different dispatch", t => {
  const f = draftCreationFixture(t, { publication: true });
  useExactWrites(f);
  f.transport.pushSource = (request, beforeWrite) => {
    assert.equal(beforeWrite(), true);
    // Another dispatch won the expected-absence race using the same SHA.
    f.moveSource(request.headSha);
    f.mutations.push("separately published fixture source");
    return exactEffect(request, null, "held");
  };
  assertHeld(f.publishGuarded());
  assertHeld(f.publishGuarded({ forge: f.makeForge() }));
  assert.deepEqual(f.mutations, ["separately published fixture source"]);
  assert.equal(f.readClaim().state, "built");
  assert.equal(readdirSync(f.temp).some(name => name.endsWith(".source.admitted.json")), false);
});

test("guarded delivery keeps a matching MR held when the original POST outcome is unknown", t => {
  const f = draftCreationFixture(t, { publication: true });
  useExactWrites(f);
  const create = f.transport.createDraft;
  f.transport.createDraft = (request, beforeWrite) => {
    create(request, beforeWrite);
    return exactEffect(request, null, "unknown");
  };
  assertHeld(f.publishGuarded());
  assertHeld(f.publishGuarded({ forge: f.makeForge() }));
  assert.deepEqual(f.mutations, ["source", "draft"]);
  assert.equal(f.readClaim().state, "built");
});

test("guarded delivery requires the original request hash and the same observed MR IID", t => {
  for (const field of ["requestSha256", "mergeRequestIid"]) {
    const f = draftCreationFixture(t, { publication: true });
    useExactWrites(f);
    const create = f.transport.createDraft;
    f.transport.createDraft = (request, beforeWrite) => ({
      ...create(request, beforeWrite), [field]: field === "mergeRequestIid" ? mergeRequestIid + 1 : "9".repeat(64),
    });
    assertHeld(f.publishGuarded());
    assertHeld(f.publishGuarded({ forge: f.makeForge() }));
    assert.deepEqual(f.mutations, ["source", "draft"]);
  }
});

test("guarded delivery durably ties the observed MR to the applied terminal and reopens after expiry", t => {
  const f = draftCreationFixture(t, { publication: true });
  useExactWrites(f);
  let claimChecks = 0;
  const recorded = f.publishGuarded({ verifyArtifact(selection, stage) {
    // The local clearance reader needs the original built claim and cannot
    // authorize another write after a successful move to pr.
    assert.equal(f.readClaim().state, "built");
    if (stage === "claim_before_write") claimChecks++;
    return { selection: { ...selection }, title: f.projection.detail.title, description };
  } });
  assert.equal(recorded.status, "recorded", JSON.stringify(recorded));
  assert.equal(claimChecks, 1);
  const name = readdirSync(f.temp).find(row => row.endsWith(".draft.admitted.json"));
  assert.deepEqual(JSON.parse(readFileSync(join(f.temp, name), "utf8")).evidence, {
    mergeRequestIid, recordSha256: recorded.proposal.recordSha256,
  });
  f.expire();
  assert.deepEqual(f.publishGuarded({ forge: f.makeForge() }), recorded);
  assert.deepEqual(f.mutations, ["source", "draft", "claim issuance", "claim append"]);
});

test("guarded draft claim holds when local clearance expires during the final MR read", t => {
  const f = draftCreationFixture(t, { publication: true });
  useExactWrites(f);
  const read = f.transport.get;
  let physicalChecks = 0;
  let delayedReads = 0;
  let current = true;
  f.beforeClaimWrite(() => {
    assert.deepEqual(f.mutations, ["source", "draft", "claim issuance"]);
    physicalChecks++;
  });
  f.transport.get = request => {
    if (physicalChecks && current) {
      current = false;
      delayedReads++;
    }
    return read(request);
  };
  const verifyArtifact = (selection, stage) => {
    if (stage === "claim_before_write") assert.equal(delayedReads, 1);
    return current ? { selection: { ...selection }, title: f.projection.detail.title, description } : null;
  };
  const result = f.publishGuarded({ verifyArtifact });
  assert.equal(physicalChecks, 1, "the guarded expected-tip update must be reached");
  assert.equal(delayedReads, 1, "the MR read after entering the write fence must expire local clearance");
  assertHeld(result);
  assert.equal(f.readClaim().state, "built");
  assert.deepEqual(f.mutations, ["source", "draft", "claim issuance"]);
  assert.equal(readdirSync(f.temp).filter(name => name.endsWith(".claim.intent.json")).length, 1);
  assert.equal(readdirSync(f.temp).some(name => name.endsWith(".claim.recorded.json")), false);

  current = true;
  assertHeld(f.publishGuarded({ verifyArtifact, forge: f.makeForge() }));
  assert.equal(physicalChecks, 1);
  assert.equal(f.readClaim().state, "built");
  assert.deepEqual(f.mutations, ["source", "draft", "claim issuance"]);
});

test("guarded delivery cannot adopt a legacy creation journal or resume it as a second attempt", t => {
  const f = draftCreationFixture(t, { publication: true });
  assert.equal(f.deliver().status, "confirmed_draft");
  useExactWrites(f);
  assertHeld(f.publishGuarded());
  assert.equal(f.readClaim().state, "built");
  assert.deepEqual(f.mutations, ["source", "draft"]);
});

test("guarded delivery rereads a resumed draft receipt during the source-to-claim handoff", t => {
  const f = draftCreationFixture(t, { publication: true });
  useExactWrites(f);
  const get = f.transport.get;
  const admission = () => readdirSync(f.temp).find(name => name.endsWith(".draft.admitted.json"));
  f.transport.get = request => admission() ? { status: 503, url: request.url, body: "" } : get(request);
  assertHeld(f.publishGuarded());
  assert.ok(admission());
  assert.deepEqual(f.mutations, ["source", "draft"]);
  f.transport.get = get;
  const readSource = f.transport.readSource;
  f.transport.readSource = request => {
    const name = admission();
    if (name) rmSync(join(f.temp, name));
    return readSource(request);
  };
  assertHeld(f.publishGuarded({ forge: f.makeForge() }));
  assert.equal(f.readClaim().state, "built");
  assert.deepEqual(f.mutations, ["source", "draft"]);
  assert.equal(readdirSync(f.temp).some(name => name.endsWith(".claim.intent.json")), false);
});

test("publication records the exact observed draft and reopens the verified receipt without another write", t => {
  const f = draftCreationFixture(t, { publication: true });
  const recorded = f.publish();
  assert.equal(recorded.status, "recorded", JSON.stringify(recorded));
  assert.equal(recorded.authority, false);
  assert.equal(recorded.claimSha, f.publishedSha);
  assert.equal(recorded.proposal.mergeRequestIid, mergeRequestIid);
  assert.deepEqual(f.mutations, ["source", "draft", "claim issuance", "claim append"]);
  const claim = f.readClaim();
  assert.equal(claim.state, "pr");
  assert.equal(claim.pr, mergeRequestIid);
  assert.equal(claim.headSha, headSha);
  assert.equal(claim.leaseFrom, f.expected.originalClaimSha);
  assert.equal(claim.buildBindingSha256, f.expected.buildBindingSha256);
  f.expire();
  assert.deepEqual(f.publish({ forge: f.makeForge() }), recorded);
  const receipt = readdirSync(f.temp).find(name => name.endsWith(".claim.recorded.json"));
  assert.ok(receipt, "the recorded claim must have a durable readback receipt");
  assert.doesNotMatch(readFileSync(join(f.temp, receipt), "utf8"), /fixture-custodian|Validate the scoped fixture/);
  assert.deepEqual(f.mutations, ["source", "draft", "claim issuance", "claim append"]);
});

test("an uncertain claim append is held after restart and cannot issue or open a second draft", t => {
  const f = draftCreationFixture(t, { publication: true });
  f.beforeClaimWrite(() => { throw Error("fixture lost claim response"); });
  assert.equal(f.publish().status, "held");
  f.beforeClaimWrite(() => {});
  assert.equal(f.publish({ forge: f.makeForge() }).status, "held");
  assert.equal(f.readClaim().state, "built");
  assert.equal(readdirSync(f.temp).some(name => name.endsWith(".claim.recorded.json")), false);
  assert.deepEqual(f.mutations, ["source", "draft", "claim issuance"]);
});

test("a lost claim response after the ref changed stays held without a recorded terminal", t => {
  const f = draftCreationFixture(t, { publication: true });
  f.afterClaimWrite(() => { throw Error("fixture lost response after applying claim"); });
  assert.equal(f.publish().status, "held");
  assert.equal(f.readClaim().state, "pr");
  assert.equal(f.publish({ forge: f.makeForge() }).status, "held");
  assert.equal(readdirSync(f.temp).some(name => name.endsWith(".claim.recorded.json")), false);
  assert.deepEqual(f.mutations, ["source", "draft", "claim issuance", "claim append"]);
});

test("a visible terminal stays held until its file and directory sync succeed", t => {
  const f = draftCreationFixture(t, { publication: true });
  const originalSync = fs.fsyncSync;
  let fail = "write directory";
  let syncedTerminal = false;
  fs.fsyncSync = fd => {
    const name = readdirSync(f.temp).find(value => value.endsWith(".claim.recorded.json"));
    if (name) {
      const info = fs.fstatSync(fd);
      const terminal = fs.lstatSync(join(f.temp, name));
      if (info.dev === terminal.dev && info.ino === terminal.ino) {
        if (fail === "read file") throw Error("fixture terminal file sync unavailable");
        syncedTerminal = true;
      }
      if (info.isDirectory() && (fail === "write directory" || fail === "read directory" && syncedTerminal)) {
        throw Error("fixture terminal directory sync unavailable");
      }
    }
    return originalSync(fd);
  };
  syncBuiltinESMExports();
  try {
    assert.equal(f.publish().status, "held");
    assert.ok(readdirSync(f.temp).some(name => name.endsWith(".claim.recorded.json")));
    fail = "read file";
    assert.equal(f.publish({ forge: f.makeForge() }).status, "held");
    fail = "read directory";
    syncedTerminal = false;
    assert.equal(f.publish({ forge: f.makeForge() }).status, "held");
    assert.equal(syncedTerminal, true);
    fail = null;
    assert.equal(f.publish({ forge: f.makeForge() }).status, "recorded");
    assert.deepEqual(f.mutations, ["source", "draft", "claim issuance", "claim append"]);
  } finally {
    fs.fsyncSync = originalSync;
    syncBuiltinESMExports();
  }
});

test("a draft retained by the creation-only caller can be recorded without another push or draft request", t => {
  const f = draftCreationFixture(t, { publication: true });
  assert.equal(f.deliver().status, "confirmed_draft");
  assert.deepEqual(f.mutations, ["source", "draft"]);
  const recorded = f.publish({ forge: f.makeForge() });
  assert.equal(recorded.status, "recorded", JSON.stringify(recorded));
  assert.deepEqual(f.mutations, ["source", "draft", "claim issuance", "claim append"]);
  f.projection.source.commit.id = "9".repeat(40);
  assert.equal(f.publish({ forge: f.makeForge() }).status, "held");
  assert.deepEqual(f.mutations, ["source", "draft", "claim issuance", "claim append"]);
});

test("a different draft record at the same IID after creation cannot be written onto the claim", t => {
  const f = draftCreationFixture(t, { publication: true });
  const get = f.transport.get;
  f.transport.get = request => {
    if (readdirSync(f.temp).some(name => name.endsWith(".claim.intent.json"))) {
      f.projection.detail.id = 717;
      f.projection.list[0].id = 717;
    }
    return get(request);
  };
  assert.equal(f.publish().status, "held");
  assert.equal(f.publish({ forge: f.makeForge() }).status, "held");
  assert.equal(f.readClaim().state, "built");
  assert.deepEqual(f.mutations, ["source", "draft"]);
});

test("a changed title at the same draft IID holds the exact original before any claim write", t => {
  const f = draftCreationFixture(t, { publication: true });
  assert.equal(f.deliver().status, "confirmed_draft");
  assert.equal(f.projection.detail.iid, mergeRequestIid);
  f.projection.detail.title = "Draft: Changed public-safe fixture title";
  assertHeld(f.publish({ forge: f.makeForge() }));
  assertHeld(f.deliver());
  assert.equal(f.readClaim().state, "built");
  assert.deepEqual(f.mutations, ["source", "draft"]);
  assert.equal(readdirSync(f.temp).some(name => name.endsWith(".claim.intent.json")), false);
});

test("a title changed during resumed source verification holds before writing a claim intent", t => {
  const f = draftCreationFixture(t, { publication: true });
  assert.equal(f.deliver().status, "confirmed_draft");
  const readSource = f.transport.readSource;
  f.transport.readSource = request => {
    f.projection.detail.title = "Draft: Changed during resumed source verification";
    return readSource(request);
  };
  assertHeld(f.publish({ forge: f.makeForge() }));
  assert.deepEqual(f.mutations, ["source", "draft"]);
  assert.equal(f.readClaim().state, "built");
  assert.equal(readdirSync(f.temp).some(name => name.endsWith(".claim.intent.json")), false);
});

test("a title change during the claim update stays held without a terminal or replay", t => {
  const f = draftCreationFixture(t, { publication: true });
  f.afterClaimWrite(() => { f.projection.detail.title = "Draft: Changed after an actual claim update"; });
  assertHeld(f.publish());
  assert.equal(f.readClaim().state, "pr");
  assert.equal(readdirSync(f.temp).some(name => name.endsWith(".claim.recorded.json")), false);
  assertHeld(f.publish({ forge: f.makeForge() }));
  assert.deepEqual(f.mutations, ["source", "draft", "claim issuance", "claim append"]);
});

test("a changed title does not reopen an already recorded claim receipt", t => {
  const f = draftCreationFixture(t, { publication: true });
  assert.equal(f.publish().status, "recorded");
  const prior = f.mutations.slice();
  f.projection.detail.title = "Draft: Changed after the recorded receipt";
  assertHeld(f.publish({ forge: f.makeForge() }));
  assert.deepEqual(f.mutations, prior);
});

test("creates one exact guarded source and draft from a qualified built claim and reads it back", t => {
  const f = draftCreationFixture(t);
  const result = f.deliver();
  assert.equal(result.status, "confirmed_draft", JSON.stringify(result));
  assert.equal(result.authority, false);
  assert.equal(result.proposal.mergeRequestIid, mergeRequestIid);
  assert.deepEqual(f.mutations, ["source", "draft"]);
  assert.deepEqual(f.deliver(), result);
  assert.deepEqual(f.mutations, ["source", "draft"]);
  for (const name of readdirSync(f.temp)) {
    const raw = readFileSync(join(f.temp, name), "utf8");
    assert.doesNotMatch(raw, /Public-safe fixture title|Validate the scoped fixture|fixture-custodian/);
  }
});

test("an unknown source mutation and a new draft attempt never push again", t => {
  const f = draftCreationFixture(t);
  f.transport.pushSource = (_request, beforeWrite) => {
    assert.equal(beforeWrite(), true);
    f.mutations.push("source uncertain");
    throw Error("fixture reply lost with no positive source readback");
  };
  assert.equal(f.deliver().status, "held");
  assert.equal(f.deliver().status, "held");
  assert.equal(f.deliver({ expected: { ...f.expected, attemptId: "b".repeat(32) } }).status, "held");
  assert.deepEqual(f.mutations, ["source uncertain"]);
});

test("known source and a lost draft POST are reconciled only after a positive original observation", t => {
  const f = draftCreationFixture(t);
  const create = f.transport.createDraft;
  f.transport.createDraft = (request, beforeWrite) => {
    create(request, beforeWrite);
    throw Error("fixture response lost after exact guarded creation");
  };
  const result = f.deliver();
  assert.equal(result.status, "confirmed_draft", JSON.stringify(result));
  assert.deepEqual(f.deliver(), result);
  assert.deepEqual(f.mutations, ["source", "draft"]);
});

test("unknown draft creation never POSTs again when later reads are empty", t => {
  const f = draftCreationFixture(t);
  f.transport.createDraft = (_request, beforeWrite) => {
    assert.equal(beforeWrite(), true);
    f.mutations.push("draft uncertain");
    throw Error("fixture unknown creation");
  };
  assert.equal(f.deliver().status, "held");
  assert.equal(f.deliver().status, "held");
  assert.deepEqual(f.mutations, ["source", "draft uncertain"]);
});

test("late expiry at the injected transport boundary leaves the original held without mutation", t => {
  const f = draftCreationFixture(t);
  const push = f.transport.pushSource;
  f.transport.pushSource = (request, beforeWrite) => {
    f.expire();
    return push(request, beforeWrite);
  };
  assert.equal(f.deliver().status, "held");
  f.resetNow();
  assert.equal(f.deliver().status, "held");
  assert.deepEqual(f.mutations, []);
});

test("a current artifact and exact original claim are required before either intent", t => {
  const f = draftCreationFixture(t);
  const bad = [
    { expected: { ...f.expected, originalClaimSha: "9".repeat(40) } },
    { expected: { ...f.expected, buildBindingSha256: "9".repeat(64) } },
    { verifyArtifact: selection => ({ selection, title: "Draft: Different body", description }) },
    { verifyArtifact: () => Promise.reject(Error("fixture asynchronous verifier")) },
  ];
  for (const overrides of bad) assert.equal(f.deliver(overrides).status, "held");
  assert.deepEqual(readdirSync(f.temp), []);
  assert.deepEqual(f.mutations, []);
});

test("a same-looking draft from an unacknowledged dispatch stays held on restart", t => {
  const f = draftCreationFixture(t);
  const create = f.transport.createDraft;
  f.transport.createDraft = request => create(request, () => true); // It ignores the supplied gate.
  assert.equal(f.deliver().status, "held");
  assert.equal(f.deliver().status, "held");
  assert.deepEqual(f.mutations, ["source", "draft"]);
  assert.equal(readdirSync(f.temp).some(name => name.endsWith(".draft.admitted.json")), false);
});

test("source movement during draft preparation prevents POST and leaves a single held attempt", t => {
  const f = draftCreationFixture(t);
  const create = f.transport.createDraft;
  f.transport.createDraft = (request, beforeWrite) => {
    f.moveSource("9".repeat(40));
    return create(request, beforeWrite);
  };
  assert.equal(f.deliver().status, "held");
  f.moveSource(headSha);
  assert.equal(f.deliver().status, "held");
  assert.deepEqual(f.mutations, ["source"]);
});

test("a candidate source without an owned source intent is not adopted", t => {
  const f = draftCreationFixture(t);
  f.moveSource(headSha);
  assert.equal(f.deliver().status, "held");
  assert.deepEqual(f.mutations, []);
  assert.deepEqual(readdirSync(f.temp), []);
});

test("a lost source reply advances only after the exact committed source and tree read back", t => {
  const f = draftCreationFixture(t);
  const push = f.transport.pushSource;
  f.transport.pushSource = (request, beforeWrite) => {
    push(request, beforeWrite);
    throw Error("fixture response lost after source mutation");
  };
  const result = f.deliver();
  assert.equal(result.status, "confirmed_draft", JSON.stringify(result));
  assert.deepEqual(f.mutations, ["source", "draft"]);
  assert.deepEqual(f.deliver(), result);
});
