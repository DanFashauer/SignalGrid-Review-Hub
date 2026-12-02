import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { scratchGitOk } from "../../../lib/scratch-git.mjs";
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
    found.replace("\t", " "),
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
