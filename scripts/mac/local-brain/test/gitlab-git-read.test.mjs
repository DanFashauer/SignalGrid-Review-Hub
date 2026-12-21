import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createGitLabSeededClaimObserver } from "../../../lib/gitlab-claim-slot-observer.mjs";
import { scratchGitOk } from "../../../lib/scratch-git.mjs";
import { gitLabSeededClaimBinding } from "../../../lib/gitlab-queue-forge.mjs";
import { refName } from "../../../work-queue.mjs";

let implementation;
try { implementation = await import("../../../lib/gitlab-git-read.mjs"); }
catch (error) { if (error.code !== "ERR_MODULE_NOT_FOUND") throw error; }
const verify = (value) => {
  assert.equal(typeof implementation?.readGitLabGitHeads, "function", "GitLab Git reader must exist");
  return implementation.readGitLabGitHeads(value);
};

const project = "https://gitlab.com/group/fixtures/review-hub";
const a = "a".repeat(40), b = "b".repeat(40);
const base = "SignalGrid_Alpha", repair = "codex/review";
const found = `${a}\trefs/heads/${base}\n${b}\trefs/heads/${repair}\n`;
const taskId = "gitlab-issue:101:7";
const claimRef = `refs/${refName(taskId)}`;
const readClaim = (run, options = {}) => {
  assert.equal(typeof implementation?.readGitLabGitClaim, "function", "GitLab claim reader must exist");
  return implementation.readGitLabGitClaim({ projectUrl: project, taskId, identityFile: "/fixture/key",
    knownHostsFile: "/fixture/hosts", run, ...options });
};
const setup = (run, options = {}) => verify({
  projectUrl: project, branches: [base, repair], identityFile: "/fixture/one's key",
  knownHostsFile: "/fixture/trusted hosts", run, ...options,
});

test("the deploy key reads exactly the named heads through strict SSH", () => {
  const result = setup((binary, args, options) => {
    assert.equal(binary, "/usr/bin/git");
    assert.deepEqual(args, ["--git-dir=/dev/null", "ls-remote", "--refs", "--exit-code", "git@gitlab.com:group/fixtures/review-hub.git",
      "refs/heads/SignalGrid_Alpha", "refs/heads/codex/review"]);
    assert.equal(options.env.GIT_TERMINAL_PROMPT, "0");
    assert.equal(options.env.GIT_CONFIG_GLOBAL, "/dev/null");
    assert.doesNotMatch(options.env.GIT_SSH_COMMAND, /StrictHostKeyChecking=(no|accept-new)/);
    assert.match(options.env.GIT_SSH_COMMAND, /StrictHostKeyChecking=yes/);
    assert.match(options.env.GIT_SSH_COMMAND, /IdentitiesOnly=yes/);
    assert.match(options.env.GIT_SSH_COMMAND, /IdentityAgent=none/);
    assert.ok(options.env.GIT_SSH_COMMAND.includes("'/fixture/one'\\''s key'"));
    assert.ok(options.env.GIT_SSH_COMMAND.includes('UserKnownHostsFile="/fixture/trusted hosts"'));
    assert.equal(options.timeout, 12000);
    return { status: 0, signal: null, stdout: found };
  });
  assert.deepEqual(result, { ok: true, heads: { [base]: a, [repair]: b } });
});

test("the branch result uses the selection passed to Git", () => {
  const branches = [base, repair];
  const result = setup(() => {
    branches[0] = "changed-after-selection";
    return { status: 0, signal: null, stdout: found };
  }, { branches });
  assert.deepEqual(result, { ok: true, heads: { [base]: a, [repair]: b } });
});

test("the effective Git directory prevents a repository URL rewrite", () => {
  const root = mkdtempSync(join(tmpdir(), "sg-git-config-test-"));
  try {
    const cwd = join(root, "checkout"), remote = join(root, "remote.git");
    scratchGitOk(root, ["init", "-q", cwd]);
    scratchGitOk(root, ["init", "--bare", "-q", remote]);
    scratchGitOk(cwd, ["config", "--local", `url.${join(root, "absent.git")}.insteadOf`, remote]);
    const result = setup((git, args, spawnOptions) => {
      const prefix = args.slice(0, args.indexOf("ls-remote"));
      const local = spawnSync(git, [...prefix, "ls-remote", "--refs", remote], { ...spawnOptions, cwd });
      return { ...local, stdout: found };
    });
    assert.equal(result.ok, true);
  } finally { rmSync(root, { recursive: true }); }
});

test("foreign URLs, relative credentials, and unsafe branch arguments refuse before invoking Git", () => {
  const run = () => assert.fail("no Git call is authorized");
  for (const options of [
    { projectUrl: "https://gitlab.com.example/group/hub" }, { projectUrl: project + "?access_token=do-not-echo" },
    { identityFile: "relative-key" }, { knownHostsFile: "/fixture/hosts\nother" },
    { knownHostsFile: "/fixture/hosts-%h" }, { identityFile: "/fixture/${SOME_PATH}/key" },
    { branches: ["--upload-pack=x"] }, { branches: ["refs/heads/main"] }, { branches: ["main", "main"] },
    { branches: ["queue/*"] }, { branches: ["codex/../main"] },
  ]) assert.equal(setup(run, options).reason, "invalid_selection");
});

test("missing, duplicate, or unexpected remote records never become verified heads", () => {
  for (const stdout of [
    `${a}\trefs/heads/${base}\n`,
    found + `${b}\trefs/heads/${repair}\n`,
    found + `${a}\trefs/queue/claims/1\n`,
    found.replace(a, "0".repeat(40)),
    found.replaceAll("\t", " "),
    "",
  ]) assert.equal(setup(() => ({ status: 0, signal: null, stdout })).reason, "incomplete_heads");
});

test("a failed or interrupted read leaves the refs unresolved and redacts errors", () => {
  const marker = "private git diagnostic";
  for (const output of [
    { status: 2, signal: null, stdout: "", stderr: marker },
    { status: 128, signal: null, stdout: "", stderr: marker },
    { status: null, signal: "SIGTERM", stdout: found },
    { status: 0, signal: null, stdout: found, error: new Error(marker) },
  ]) assert.deepEqual(setup(() => output), { ok: false, reason: "git_read_unverified" });
  assert.deepEqual(setup(() => { throw new Error(marker); }), { ok: false, reason: "git_read_unverified" });
});

test("claim reads reuse pinned SSH and select only the task's fully qualified claim ref", () => {
  const result = readClaim((binary, args, options) => {
    assert.equal(binary, "/usr/bin/git");
    assert.deepEqual(args, ["--git-dir=/dev/null", "ls-remote", "--refs", "--exit-code", "git@gitlab.com:group/fixtures/review-hub.git", claimRef]);
    assert.match(options.env.GIT_SSH_COMMAND, /StrictHostKeyChecking=yes/);
    assert.match(options.env.GIT_SSH_COMMAND, /IdentityAgent=none/);
    return { status: 0, signal: null, stdout: `${a}\t${claimRef}\n` };
  });
  assert.deepEqual(result, { ok: true, ref: claimRef, sha: a });
});

test("a seeded claim read selects exactly the bound generation and work ID", () => {
  const seededRef = "refs/heads/signalgrid-claim-slots/fixture-1/" + refName(taskId).split("/").at(-1);
  const result = readClaim((_binary, args) => {
    assert.equal(args.at(-1), seededRef);
    assert.equal(args.includes(claimRef), false);
    return { status: 0, signal: null, stdout: `${a}\t${seededRef}\n` };
  }, { seededRef });
  assert.deepEqual(result, { ok: true, ref: seededRef, sha: a });
  assert.deepEqual(readClaim(() => assert.fail("foreign ref read"), { seededRef, taskId: "gitlab-issue:101:8" }),
    { ok: false, reason: "invalid_selection" });
  assert.deepEqual(readClaim(() => ({ status: 2, signal: null, stdout: "" }), { seededRef }),
    { ok: false, reason: "git_read_unverified" });
});

function observerFixture() {
  const project = { id: 101, url: "https://gitlab.com/fixture-user/review-hub" };
  const manifestPath = "claim-slot.json";
  const manifest = Buffer.from(JSON.stringify({
    schema: "signalgrid-claim-slot-reference/v1", project, namespace: "signalgrid-claim-slots",
    generation: "fixture-1", workId: taskId, attemptId: "fixture-attempt", sourceSha: b, state: "vacant",
  }));
  const sha256 = data => createHash("sha256").update(data).digest("hex");
  const seededSlot = {
    namespace: "signalgrid-claim-slots", generation: "fixture-1", workId: taskId, attemptId: "fixture-attempt",
    sourceSha: b, seedSha: a, seedTree: "d".repeat(40), manifestSha256: sha256(manifest),
    taskSha256: "e".repeat(64), historySha256: "f".repeat(64), writerId: "deploy-key-41",
  };
  const slot = gitLabSeededClaimBinding({ project, base, seededSlot });
  const request = { project, slot, tip: a };
  const branch = slot.ref.slice("refs/heads/".length);
  const api = "https://gitlab.com/api/v4/projects/101";
  const branchUrl = api + "/repository/branches/" + encodeURIComponent(branch);
  const fileUrl = api + "/repository/files/" + manifestPath + "?ref=" + a;
  const rulesUrl = page => api + "/protected_branches?per_page=100&page=" + page;
  const projectRow = {
    id: project.id, web_url: project.url, path_with_namespace: "fixture-user/review-hub",
    visibility: "private", archived: false,
    namespace: { kind: "user", full_path: "fixture-user", path: "fixture-user", parent_id: null },
  };
  const branchRow = { name: branch, protected: true, commit: { id: a } };
  const fileRow = {
    ref: a, commit_id: a, file_path: manifestPath, encoding: "base64", size: manifest.length,
    content: manifest.toString("base64"), content_sha256: seededSlot.manifestSha256,
    blob_id: createHash("sha1").update(`blob ${manifest.length}\0`).update(manifest).digest("hex"),
  };
  const noAccess = { id: 1, access_level: 0, user_id: null, group_id: null };
  const deployKey = { id: 2, access_level: 40, user_id: null, group_id: null, deploy_key_id: 41 };
  const rule = { id: 101, name: branch, allow_force_push: false, code_owner_approval_required: false,
    push_access_levels: [deployKey], merge_access_levels: [noAccess] };
  const wildcard = { ...rule, id: 102, name: "signalgrid-claim-slots/*", push_access_levels: [noAccess] };
  const history = { state: "fresh", digest: slot.historySha256, workId: taskId, attemptId: slot.attemptId,
    ref: slot.ref, legacyRef: slot.legacyRef };
  const observed = { project, status: 200, visibility: "private",
    branchBefore: { status: 200, ref: slot.ref, sha: a, protected: true },
    branchAfter: { status: 200, ref: slot.ref, sha: a, protected: true },
    manifest: { status: 200, commitSha: a, path: manifestPath, raw: manifest },
    policy: { complete: true, ref: slot.ref, allEffectiveMatchingRules: [
      { allowForcePush: false, writerIds: [slot.writerId] }, { allowForcePush: false, writerIds: [] },
    ] }, history,
  };
  const log = [];
  const selection = { project, base, seededSlot };
  function run({ change = (_url, result) => result, readHistory = () => history, input = request, rulesPage2 = [] } = {}) {
    return createGitLabSeededClaimObserver({ ...selection, readHistory, get({ url, method, redirect }) {
      assert.equal(method, "GET");
      assert.equal(redirect, "error");
      log.push(url);
      const rows = new Map([[api, projectRow], [branchUrl, branchRow], [fileUrl, fileRow],
        [rulesUrl(1), [rule, wildcard]], [rulesUrl(2), rulesPage2]]);
      assert.ok(rows.has(url), url);
      return change(url, { url, status: 200, body: JSON.stringify(rows.get(url)),
        ...(url === rulesUrl(1) ? { pagination: { page: 1, nextPage: null, total: 2 } } : {}) });
    } })(input);
  }
  return { run, log, observed, api, branchUrl, fileUrl, rulesUrl, slot, request, projectRow, branchRow, fileRow, rule, wildcard,
    history };
}

test("the seed-slot observer reads exact private project, tip, manifest, rules and retained history", () => {
  const f = observerFixture();
  const result = f.run({ readHistory(request) {
    assert.deepEqual(request, f.request);
    assert.equal(f.log.filter(url => url === f.branchUrl).length, 1);
    return f.history;
  } });
  assert.deepEqual(result, f.observed);
  assert.equal(f.log[0], f.api);
  assert.equal(f.log.at(-1), f.branchUrl);
  assert.equal(f.log.filter(url => url === f.branchUrl).length, 2);
});

test("the seed-slot observer refuses changed identity, missing authority and altered manifest bytes", () => {
  for (const replace of [
    f => [f.api, { ...f.projectRow, visibility: "public" }, "identity"],
    f => [f.api, { ...f.projectRow, namespace: { ...f.projectRow.namespace, kind: "group" } }, "identity"],
    f => [f.api, { ...f.projectRow, namespace: { ...f.projectRow.namespace, full_path: "other-user" } }, "identity"],
    f => [f.branchUrl, { ...f.branchRow, protected: false }, "branch"],
    f => [f.fileUrl, { ...f.fileRow, commit_id: b }, "manifest"],
    f => [f.fileUrl, { ...f.fileRow, content: Buffer.from("different").toString("base64") }, "manifest"],
    f => [f.fileUrl, { ...f.fileRow, blob_id: b }, "manifest"],
  ]) {
    const f = observerFixture();
    const [target, body, message] = replace(f);
    assert.throws(() => f.run({ change: (url, result) => url === target ? { ...result, body: JSON.stringify(body) } : result }),
      new RegExp(message));
  }
  const f = observerFixture();
  assert.throws(() => f.run({ readHistory: () => ({ ...f.history, legacyRef: f.slot.ref }) }), /history/);
  assert.throws(() => f.run({ input: { ...f.request, slot: { ...f.slot, ref: f.slot.legacyRef } } }), /selection/);
  const moved = observerFixture();
  assert.throws(() => moved.run({ change: (url, result) => url === moved.branchUrl
    && moved.log.filter(value => value === moved.branchUrl).length === 2
    ? { ...result, body: JSON.stringify({ ...moved.branchRow, commit: { id: b } }) } : result }), /branch/);
});

test("the seed-slot observer refuses incomplete and weaker overlapping protection", () => {
  for (const mutate of [
    (f, result) => ({ ...result, pagination: undefined }),
    (f, result) => ({ ...result, pagination: { ...result.pagination, total: 4 } }),
    (f, result) => ({ ...result, body: JSON.stringify([f.rule, { ...f.wildcard, name: "signalgrid-claim-slots/?" }]) }),
    (f, result) => ({ ...result, body: JSON.stringify([f.rule, { ...f.wildcard, allow_force_push: true }]) }),
    (f, result) => ({ ...result, body: JSON.stringify([f.rule, { ...f.wildcard, inherited: true }]) }),
    (f, result) => ({ ...result, body: JSON.stringify([f.rule, { ...f.wildcard, inherited: null }]) }),
    (f, result) => ({ ...result, body: JSON.stringify([f.rule, { ...f.wildcard, push_access_levels: [{ access_level: 30 }] }]) }),
    (f, result) => ({ ...result, body: JSON.stringify([f.rule, { ...f.wildcard, push_access_levels: [
      { access_level: null, deploy_key_id: 42 },
    ] }]) }),
    (f, result) => ({ ...result, body: JSON.stringify([f.rule, { ...f.wildcard, merge_access_levels: [{ access_level: 40 }] }]) }),
    (f, result) => ({ ...result, body: JSON.stringify([f.rule, { ...f.wildcard, merge_access_levels: undefined }]) }),
    (f, result) => ({ ...result, body: JSON.stringify([f.rule, { ...f.wildcard, push_access_levels: undefined }]) }),
    (f, result) => ({ ...result, body: JSON.stringify([{ ...f.rule, push_access_levels: [] }, f.wildcard]) }),
  ]) {
    const f = observerFixture();
    assert.throws(() => f.run({ change: (url, result) => url === f.rulesUrl(1) ? mutate(f, result) : result }), /protection/);
  }
});

test("the seed-slot observer follows terminal pagination and includes rules from the final page", () => {
  const pageOne = f => [f.rule, ...Array.from({ length: 99 }, (_, i) => ({ id: 1000 + i, name: `another/${i}` }))];
  const paginate = f => (url, result) => {
    if (url === f.rulesUrl(1)) {
      return { ...result, body: JSON.stringify(pageOne(f)), pagination: { page: 1, nextPage: 2, total: 101 } };
    }
    if (url === f.rulesUrl(2)) return { ...result, pagination: { page: 2, nextPage: null, total: 101 } };
    return result;
  };
  const f = observerFixture();
  const noGrants = { ...f.wildcard, inherited: false, push_access_levels: [], merge_access_levels: [] };
  assert.deepEqual(f.run({ change: paginate(f), rulesPage2: [noGrants] }), f.observed);
  assert.ok(f.log.includes(f.rulesUrl(2)));
  const conflicting = observerFixture();
  assert.throws(() => conflicting.run({ change: paginate(conflicting),
    rulesPage2: [{ ...conflicting.wildcard, allow_force_push: true }] }), /protection/);
});

test("real Git reads an advertised claim but cannot establish absence from a hidden ref", () => {
  const root = mkdtempSync(join(tmpdir(), "sg-git-claim-test-"));
  try {
    scratchGitOk(root, ["init", "-q"]);
    scratchGitOk(root, ["commit", "-q", "--allow-empty", "-m", "claim fixture"]);
    const sha = scratchGitOk(root, ["rev-parse", "HEAD"]);
    scratchGitOk(root, ["update-ref", claimRef, sha]);
    const run = (binary, args, options) => {
      const output = spawnSync(binary, [...args.slice(0, 4), root, ...args.slice(5)], options);
      assert.equal(output.error, undefined);
      return output;
    };
    assert.deepEqual(readClaim(run), { ok: true, ref: claimRef, sha });
    assert.deepEqual(readClaim(run, { taskId: "gitlab-issue:101:8" }), { ok: false, reason: "git_read_unverified" });
    scratchGitOk(root, ["config", "uploadpack.hideRefs", "refs/queue/claims/"]);
    assert.equal(scratchGitOk(root, ["rev-parse", claimRef]), sha, "the hidden ref still exists");
    assert.deepEqual(readClaim(run), { ok: false, reason: "git_read_unverified" });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("claim reads reject invalid task IDs and ambiguous advertisements", () => {
  const run = () => assert.fail("invalid task IDs must never reach Git");
  for (const value of ["--upload-pack=x", claimRef, "gitlab-issue:101:*\n", "gitlab-issue:" + "x".repeat(120)]) {
    assert.deepEqual(readClaim(run, { taskId: value }), { ok: false, reason: "invalid_selection" });
  }
  const row = `${a}\t${claimRef}\n`;
  for (const stdout of ["", found, row + row, row + found, row.replace(a, "0".repeat(40))]) {
    assert.deepEqual(readClaim(() => ({ status: 0, signal: null, stdout })), { ok: false, reason: "incomplete_claim" });
  }
});
