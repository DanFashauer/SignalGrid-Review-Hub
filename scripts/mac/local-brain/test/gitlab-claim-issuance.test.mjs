import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { scratchGit, scratchGitOk } from "../../../lib/scratch-git.mjs";
import { makeGitLabClaimIssuance, verifyGitLabClaimCommitReadback, verifyGitLabClaimIssuance } from "../../../lib/gitlab-claim-issuance.mjs";

const project = { id: 101, url: "https://gitlab.com/fixture/review-hub" };
const nonce = "1".repeat(32);
const message = '{"task":"gitlab-issue:101:7","state":"claimed"}';
const date = "2026-12-01T12:00:00.000Z";

function repository(t) {
  const directory = mkdtempSync(join(tmpdir(), "sg-claim-issuance-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  scratchGitOk(directory, ["init", "-q"]);
  const env = { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  const commit = (tree, text, parent = null) => scratchGitOk(directory, [
    "commit-tree", tree, ...(parent === null ? [] : ["-p", parent]), "-F", "-",
  ], { env, input: text });
  const object = (sha) => {
    const result = scratchGit(directory, ["cat-file", "commit", sha]);
    assert.equal(result.status, 0);
    return Buffer.from(result.stdout);
  };
  const tree = scratchGitOk(directory, ["write-tree"]);
  const parent = commit(tree, "fixture parent");
  const sha = commit(tree, message, parent);
  writeFileSync(join(directory, "changed"), "other tree");
  scratchGitOk(directory, ["add", "changed"]);
  const otherTree = scratchGitOk(directory, ["write-tree"]);
  const intent = makeGitLabClaimIssuance({ project, nonce, parent, tree, message });
  const evidence = (id = sha) => ({
    request: structuredClone(intent.request),
    response: { status: 201, url: intent.request.url, body: {
      id, parent_ids: [parent], message,
      committed_date: "2026-12-01T07:00:00.000-05:00",
      created_at: date,
      web_url: project.url + "/-/commit/" + id,
    } },
    branch: { name: intent.request.body.branch, commit: { id },
      web_url: project.url + "/-/tree/" + encodeURIComponent(intent.request.body.branch) },
    commitObject: object(id),
    parentObject: object(parent),
  });
  return { tree, parent, sha, otherTree, commit, object, intent, evidence };
}

test("one empty-commit request and real Git bytes bind the exact issuance evidence", (t) => {
  const f = repository(t);
  assert.deepEqual(f.intent.request, {
    method: "POST", url: "https://gitlab.com/api/v4/projects/101/repository/commits",
    body: { branch: "queue-issuance/" + nonce, start_sha: f.parent,
      commit_message: message, allow_empty: true },
  });
  assert.deepEqual(verifyGitLabClaimIssuance(f.intent, f.evidence()), {
    evidenceOnly: true, sha: f.sha, tree: f.tree, parents: [f.parent], message, date,
  });
});

test("a GET, replayed branch, mismatched response URL, or noncreation result cannot supply issuance evidence", (t) => {
  const f = repository(t);
  for (const mutate of [
    (e) => { e.request.method = "GET"; },
    (e) => { e.request.body.branch = "queue-issuance/" + "2".repeat(32); },
    (e) => { e.request.body.force = true; },
    (e) => { e.request.body.actions = [{ action: "delete", file_path: "unexpected" }]; },
    (e) => { e.response.status = 200; },
    (e) => { e.response.url = e.response.url.replace("/101/", "/102/"); },
    (e) => { e.branch.name = "queue-issuance/" + "2".repeat(32); },
    (e) => { e.branch.commit.id = f.parent; },
  ]) {
    const evidence = f.evidence();
    mutate(evidence);
    assert.throws(() => verifyGitLabClaimIssuance(f.intent, evidence));
  }
});

test("a connector without raw HTTP status can prove object readback without satisfying issuance", (t) => {
  const f = repository(t);
  const { response, branch, commitObject, parentObject } = f.evidence();
  assert.equal(verifyGitLabClaimCommitReadback(f.intent, { body: response.body, branch, commitObject, parentObject }).sha, f.sha);
  assert.throws(() => verifyGitLabClaimIssuance(f.intent, {
    request: f.intent.request, response: { url: response.url, body: response.body }, branch, commitObject, parentObject,
  }), /creation response is unverified/);
});

test("a forged clock, different raw object, changed parent tree or altered message is rejected", (t) => {
  const f = repository(t);
  for (const mutate of [
    (e) => { e.response.body.committed_date = "2026-12-01T12:00:01Z"; },
    (e) => { e.response.body.committed_date = "2026-12-01T12:00:00.000000001Z"; },
    (e) => { e.response.body.created_at = "2026-12-01T12:00:01Z"; },
    (e) => { delete e.response.body.committed_date; e.response.body.created_at = date; },
    (e) => { e.response.body.message += "\n"; },
    (e) => { e.commitObject = Buffer.from(e.commitObject.toString() + "\n"); },
    (e) => { e.parentObject = f.object(f.sha); },
  ]) {
    const evidence = f.evidence();
    mutate(evidence);
    assert.throws(() => verifyGitLabClaimIssuance(f.intent, evidence));
  }
  for (const id of [f.commit(f.otherTree, message, f.parent), f.commit(f.tree, "different", f.parent),
    f.commit(f.tree, message + "\n", f.parent),
    f.commit(f.tree, message, f.sha)]) {
    assert.throws(() => verifyGitLabClaimIssuance(f.intent, f.evidence(id)));
  }
});
