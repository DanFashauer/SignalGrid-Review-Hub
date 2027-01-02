// Exercise the real pruner and cleanup CLIs against a LOCAL BARE-REPO fixture. No network, no forge API,
// no real refs: each case builds its own bare "remote" in a scratch directory.
//
// The "branch moved after it was judged" race is staged by a `git` shim first on PATH: when it sees the
// delete push it first advances the branch in the bare remote, then runs the real git. The product has
// no test hook; the shim is the only thing that moves the ref. The shim also records whether the audit
// record already held the restore section at every mutating push.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { isMainModule } from "./lib/is-main.mjs";
import { scratchGitOk } from "./lib/scratch-git.mjs";

const BRANCH = "mac/cas-fixture";
const GITHUB_URL = "https://github.com/fixture/fixture.git";
const REAL_GIT = (() => { const r = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }); return r.stdout.trim(); })();

// Every scratch git call goes through scratchGitOk (scrubs GIT_DIR and friends, fixed identity, no signing).
const sh = (cwd, args, env = {}) => scratchGitOk(cwd, args, { env: { HOME: cwd, ...env } });

/**
 * A bare remote with default branch SignalGrid_Alpha.
 *   base ← alpha        (SignalGrid_Alpha tip)
 *   base ← BRANCH       (`contained`: the base commit itself; `ahead`: one commit off base)
 * `extra` adds branches ([name, "alpha" | "old" | "next" | sha]); `head` repoints the remote's HEAD
 * (the forge default branch, which is NOT the base).
 * Returns { bare, old, next } — OLD is the branch tip, NEXT a later commit that exists in the bare repo.
 */
function makeRemote(root, { flavor, mrHead = false, prHead = false, otherPr = false, manyPr = false, extra = [], head = null }) {
  const work = join(root, "work"), bare = join(root, "remote.git");
  mkdirSync(work, { recursive: true });
  sh(root, ["init", "--quiet", "--bare", "--initial-branch=SignalGrid_Alpha", bare]);
  sh(work, ["init", "--quiet", "--initial-branch=SignalGrid_Alpha"]);
  const commit = (msg) => { writeFileSync(join(work, "f.txt"), msg + "\n"); sh(work, ["add", "f.txt"]); sh(work, ["commit", "--quiet", "-m", msg]); return sh(work, ["rev-parse", "HEAD"]); };
  const base = commit("base");
  const alpha = commit("alpha");
  sh(work, ["checkout", "--quiet", "-b", "tmp", base]);
  const side = commit("side");
  const next = commit("next");
  const old = flavor === "contained" ? base : side;
  sh(work, ["push", "--quiet", bare, "SignalGrid_Alpha:refs/heads/SignalGrid_Alpha", `${old}:refs/heads/${BRANCH}`, `${next}:refs/fixture/next`]);
  for (const [name, sha] of extra) sh(work, ["push", "--quiet", bare, `${sha === "alpha" ? alpha : sha === "old" ? old : sha === "next" ? next : sha}:refs/heads/${name}`]);
  if (head) sh(root, ["--git-dir=" + bare, "symbolic-ref", "HEAD", "refs/heads/" + head]);
  if (mrHead) sh(work, ["push", "--quiet", bare, `${old}:refs/merge-requests/7/head`]);
  if (prHead) sh(work, ["push", "--quiet", bare, `${old}:refs/pull/7/head`]);
  // A pull ref elsewhere: GitHub's listing is not empty, and BRANCH's tip is not on it.
  if (otherPr) sh(work, ["push", "--quiet", bare, `${next}:refs/pull/9/head`]);
  // Thousands of request refs, with BRANCH's tip first in the listing: a reader that stops early breaks the pipe.
  if (manyPr) {
    const lines = [`create refs/pull/1/head ${old}`, ...Array.from({ length: 5000 }, (_, i) => `create refs/pull/${i + 2}0/head ${next}`)];
    const r = spawnSync(REAL_GIT, ["--git-dir=" + bare, "update-ref", "--stdin"], { input: lines.join("\n") + "\n", encoding: "utf8" });
    if (r.status !== 0) throw new Error("fixture update-ref failed: " + r.stderr);
  }
  return { bare, work, old, next, alpha };
}

function writeShim(dir, { bare, next, log, summary, moveOnDelete, failMergeBase = false, dropTagPush = false, shortSha = false }) {
  mkdirSync(dir, { recursive: true });
  const shim = join(dir, "git");
  // Pushes are logged with whether the audit record was already complete; a delete push of BRANCH
  // optionally moves the branch first (the race). Three more staged faults, each off by default:
  // merge-base errors (exit 128); the archive-tag push reports success but writes nothing; the head
  // listing reports BRANCH with a 39-character tip.
  writeFileSync(shim, `#!/bin/sh
case " $* " in *" push "*) is_push=1;; *) is_push=0;; esac
if [ "$is_push" = "1" ]; then
  rec=no; if [ -f "${summary}" ] && grep -q '### Restore any of these' "${summary}"; then rec=yes; fi
  echo "push rec=$rec $*" >> "${log}"
  case " $* " in *":refs/tags/archive/"*) if [ "${dropTagPush ? 1 : 0}" = "1" ]; then exit 0; fi;; esac
  case " $* " in *":refs/heads/${BRANCH}"*) if [ "${moveOnDelete}" = "1" ]; then "${REAL_GIT}" --git-dir="${bare}" update-ref refs/heads/${BRANCH} ${next}; fi;; esac
fi
case " $* " in *" merge-base "*) if [ "${failMergeBase ? 1 : 0}" = "1" ]; then echo "simulated merge-base failure" >&2; exit 128; fi;; esac
case " $* " in *" ls-remote --heads "*) if [ "${shortSha ? 1 : 0}" = "1" ]; then "${REAL_GIT}" "$@" | sed 's|^\\(.\\{39\\}\\).\\(\trefs/heads/${BRANCH}\\)$|\\1\\2|'; exit 0; fi;; esac
exec "${REAL_GIT}" "$@"
`);
  chmodSync(shim, 0o755);
}

function runPruner(subject, home, remote, env, shimOpts) {
  const shimDir = join(home, "shim"), log = join(home, "pushes.log"), summary = join(home, "summary.md");
  writeShim(shimDir, { bare: remote.bare, next: remote.next, log, summary, moveOnDelete: shimOpts?.move ? "1" : "0",
    failMergeBase: shimOpts?.failMergeBase, dropTagPush: shimOpts?.dropTagPush, shortSha: shimOpts?.shortSha });
  const child = spawnSync(process.execPath, [subject], {
    cwd: shimOpts?.cwd ?? home, encoding: "utf8", timeout: 60000, maxBuffer: 1 << 20,
    env: { PATH: shimDir + ":" + dirname(process.execPath) + ":/usr/bin:/bin", HOME: home, TMPDIR: home,
      REMOTE: remote.bare, PRUNE_SUMMARY_FILE: summary, ...env },
  });
  if (child.error || child.signal || !Number.isInteger(child.status)) throw new Error("Fixture child did not close normally");
  const ref = (r) => { try { return sh(home, ["--git-dir=" + remote.bare, "rev-parse", "--verify", "--quiet", r]); } catch { return null; } };
  return { child, ref, pushes: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : [],
    summary: existsSync(summary) ? readFileSync(summary, "utf8") : "" };
}

function runCases(subject, root, prefix) {
  const cases = [];
  for (const flow of ["normal", "forced"]) for (const scenario of ["same", "moved"]) {
    const label = flow + "-" + scenario, home = join(root, prefix + "-" + label);
    mkdirSync(home, { mode: 0o700 });
    const remote = makeRemote(home, { flavor: flow === "forced" ? "ahead" : "contained" });
    const r = runPruner(subject, home, remote, { APPLY: "true", FORCE_BRANCHES: flow === "forced" ? BRANCH : "" }, { move: scenario === "moved" });
    const tip = r.ref("refs/heads/" + BRANCH), archive = r.ref("refs/tags/archive/" + BRANCH);
    const selectedOutcome = scenario === "moved" ? tip === remote.next && r.child.status === 1 : tip === null && r.child.status === 0;
    const archiveCorrect = flow === "forced" ? archive === remote.old : archive === null;
    const recoveryBeforeMutation = r.pushes.length > 0 && r.pushes.every((p) => p.startsWith("push rec=yes")) &&
      r.summary.includes("### Restore any of these") && r.summary.includes(flow === "forced" ? "archive/" + BRANCH : remote.old);
    cases.push({ label, passed: selectedOutcome && archiveCorrect && recoveryBeforeMutation, status: r.child.status, diagnostic: r.child.stderr.slice(-400) + r.child.stdout.slice(-600) });
  }
  return cases;
}

/** Extra properties of the git-only read side. Each returns an error string or null. */
function readSideCases(subject, root, prefix, only = null) {
  const out = [];
  const one = (label, setup, env, check, shimOpts = {}) => {
    if (only && !only.includes(label)) return;
    const home = join(root, prefix + "-" + label);
    mkdirSync(home, { mode: 0o700 });
    const remote = makeRemote(home, setup);
    if (shimOpts.byName) { sh(remote.work, ["remote", "add", "origin", remote.bare]); shimOpts = { ...shimOpts, cwd: remote.work }; }
    if (setup.github) {
      writeFileSync(join(home, ".gitconfig"), `[url "${remote.bare}"]\n\tinsteadOf = ${GITHUB_URL}\n`);
      env = { ...env, REMOTE: GITHUB_URL };
    }
    const r = runPruner(subject, home, remote, env, shimOpts);
    out.push({ label, passed: check(r, remote) === true, diagnostic: r.child.stderr.slice(-300) + r.child.stdout.slice(-300) });
  };
  one("dry-run-default", { flavor: "contained" }, {},
    (r, rm) => r.child.status === 0 && r.ref("refs/heads/" + BRANCH) === rm.old && r.pushes.length === 0 && /would be deleted/.test(r.summary));
  one("mr-head-kept", { flavor: "contained", mrHead: true }, { APPLY: "true" },
    (r, rm) => r.child.status === 0 && r.ref("refs/heads/" + BRANCH) === rm.old && r.pushes.length === 0 && /merge-request head/.test(r.child.stdout));
  one("mr-head-beats-force", { flavor: "ahead", mrHead: true }, { APPLY: "true", FORCE_BRANCHES: BRANCH },
    (r, rm) => r.ref("refs/heads/" + BRANCH) === rm.old && r.ref("refs/tags/archive/" + BRANCH) === null);
  // GitHub's name for the same ref.
  one("pull-head-kept", { flavor: "contained", prHead: true }, { APPLY: "true" },
    (r, rm) => r.child.status === 0 && r.ref("refs/heads/" + BRANCH) === rm.old && r.pushes.length === 0 && /merge-request head/.test(r.child.stdout));
  one("pull-head-beats-force", { flavor: "ahead", prHead: true }, { APPLY: "true", FORCE_BRANCHES: BRANCH },
    (r, rm) => r.ref("refs/heads/" + BRANCH) === rm.old && r.ref("refs/tags/archive/" + BRANCH) === null);
  one("github-without-pull-refs-stops", { flavor: "contained", github: true }, { APPLY: "true" },
    (r, rm) => r.child.status === 1 && r.ref("refs/heads/" + BRANCH) === rm.old && r.pushes.length === 0 && /no refs\/pull/.test(r.child.stderr));
  one("github-with-pull-refs-runs", { flavor: "contained", github: true, otherPr: true }, { APPLY: "true" },
    (r) => r.child.status === 0 && r.ref("refs/heads/" + BRANCH) === null);
  one("unmerged-kept-without-force", { flavor: "ahead" }, { APPLY: "true" },
    (r, rm) => r.child.status === 0 && r.ref("refs/heads/" + BRANCH) === rm.old && /exist ONLY here/.test(r.child.stdout));
  one("long-lived-name-kept", { flavor: "contained", extra: [["dev", "old"]] }, { APPLY: "true" },
    (r, rm) => r.ref("refs/heads/dev") === rm.old && r.ref("refs/heads/" + BRANCH) === null);
  one("unreadable-remote-fails-closed", { flavor: "contained" }, { APPLY: "true", REMOTE: join(root, "does-not-exist.git") },
    (r, rm) => r.child.status === 1 && r.ref("refs/heads/" + BRANCH) === rm.old && r.pushes.length === 0);
  // A remote NAME is resolved in the caller's directory, not in the scratch repository.
  one("remote-by-name", { flavor: "contained" }, { APPLY: "true", REMOTE: "origin" },
    (r) => r.child.status === 0 && r.ref("refs/heads/" + BRANCH) === null, { byName: true });
  // The merge hold, delivery, brain and bot branches survive by NAME: contained, and when forced.
  const named = ["lane/merge-hold", "lane/cloud-x-1", "brain/job-1", "dependabot/npm/x"];
  const namedExtra = named.map((n) => [n, "old"]);
  one("protected-names-kept", { flavor: "contained", extra: namedExtra }, { APPLY: "true" },
    (r, rm) => r.child.status === 0 && named.every((n) => r.ref("refs/heads/" + n) === rm.old) && r.ref("refs/heads/" + BRANCH) === null);
  one("protected-names-beat-force", { flavor: "ahead", extra: namedExtra }, { APPLY: "true", FORCE_BRANCHES: named.join(",") },
    (r, rm) => r.child.status === 0 && named.every((n) => r.ref("refs/heads/" + n) === rm.old && r.ref("refs/tags/archive/" + n) === null));
  // "Merged" means contained in BASE. The remote's HEAD is `main`; a branch contained only in it is kept.
  one("main-only-branch-kept", { flavor: "ahead", extra: [["main", "next"]], head: "main" }, { APPLY: "true" },
    (r, rm) => r.child.status === 0 && r.ref("refs/heads/" + BRANCH) === rm.old && r.pushes.length === 0 && /exist ONLY here \(not in SignalGrid_Alpha\)/.test(r.child.stdout));
  one("absent-base-fails-closed", { flavor: "contained" }, { APPLY: "true", BASE: "no-such-base" },
    (r, rm) => r.child.status === 1 && r.ref("refs/heads/" + BRANCH) === rm.old && r.pushes.length === 0);
  // An errored containment check is neither "contained" nor "unmerged": kept, not forceable, exit 1.
  one("containment-error-kept", { flavor: "contained" }, { APPLY: "true" },
    (r, rm) => r.child.status === 1 && r.ref("refs/heads/" + BRANCH) === rm.old && r.pushes.length === 0 && /CONTAINMENT CHECK FAILED/.test(r.child.stdout),
    { failMergeBase: true });
  one("containment-error-beats-force", { flavor: "ahead" }, { APPLY: "true", FORCE_BRANCHES: BRANCH },
    (r, rm) => r.child.status === 1 && r.ref("refs/heads/" + BRANCH) === rm.old && r.ref("refs/tags/archive/" + BRANCH) === null && r.pushes.length === 0,
    { failMergeBase: true });
  // The archive-tag push "succeeds" but leaves no tag: the read-back must stop the forced delete.
  one("archive-not-readable-keeps-branch", { flavor: "ahead" }, { APPLY: "true", FORCE_BRANCHES: BRANCH },
    (r, rm) => r.child.status === 1 && r.ref("refs/heads/" + BRANCH) === rm.old && r.ref("refs/tags/archive/" + BRANCH) === null,
    { dropTagPush: true });
  one("non-sha-tip-kept", { flavor: "contained" }, { APPLY: "true" },
    (r, rm) => r.child.status === 0 && r.ref("refs/heads/" + BRANCH) === rm.old && r.pushes.length === 0 && /no full commit sha/.test(r.child.stdout),
    { shortSha: true });
  return out;
}

/** The shell cleanup script against the same kind of fixture. */
function cleanupCases(script, root, prefix = "cleanup", only = null) {
  const out = [];
  const one = (label, setup, args, check, { move = false, env = {} } = {}) => {
    if (only && !only.includes(label)) return;
    const home = join(root, prefix + "-" + label);
    mkdirSync(home, { mode: 0o700 });
    const remote = makeRemote(home, setup);
    const clone = join(home, "clone");
    sh(home, ["clone", "--quiet", remote.bare, clone]);
    if (setup.github) {
      sh(clone, ["config", "remote.origin.url", GITHUB_URL]);
      sh(clone, ["config", "url." + remote.bare + ".insteadOf", GITHUB_URL]);
    }
    // The same shim as the pruner's: it only passes git through unless the race is asked for.
    const shimDir = join(home, "race-shim");
    writeShim(shimDir, { bare: remote.bare, next: remote.next, log: join(home, "pushes.log"), summary: join(home, "summary.md"), moveOnDelete: move ? "1" : "0" });
    const r = spawnSync("bash", [script, ...args], { cwd: clone, encoding: "utf8", timeout: 60000,
      env: { PATH: shimDir + ":/usr/bin:/bin:" + dirname(process.execPath), HOME: home, REMOTE: "origin", BASE: "SignalGrid_Alpha",
        GIT_AUTHOR_NAME: "f", GIT_AUTHOR_EMAIL: "f@example.invalid", GIT_COMMITTER_NAME: "f", GIT_COMMITTER_EMAIL: "f@example.invalid", ...env } });
    const ref = (n) => { try { return sh(home, ["--git-dir=" + remote.bare, "rev-parse", "--verify", "--quiet", n]); } catch { return null; } };
    out.push({ label: "cleanup-" + label, passed: check(r, ref, remote) === true, diagnostic: (r.stderr + r.stdout).slice(-300) });
    return { remote, clone, home };
  };
  one("dry-run", { flavor: "contained" }, [], (r, ref, rm) => r.status === 0 && ref("refs/heads/" + BRANCH) === rm.old && /Dry run/.test(r.stdout));
  one("apply-deletes-contained", { flavor: "contained" }, ["--apply"], (r, ref) => r.status === 0 && ref("refs/heads/" + BRANCH) === null);
  one("mr-head-kept", { flavor: "contained", mrHead: true }, ["--apply"], (r, ref, rm) => r.status === 0 && ref("refs/heads/" + BRANCH) === rm.old);
  one("long-pull-list-kept", { flavor: "contained", manyPr: true }, ["--apply"], (r, ref, rm) => r.status === 0 && ref("refs/heads/" + BRANCH) === rm.old);
  one("pull-head-kept", { flavor: "contained", prHead: true }, ["--apply"], (r, ref, rm) => r.status === 0 && ref("refs/heads/" + BRANCH) === rm.old);
  one("github-without-pull-refs-stops", { flavor: "contained", github: true }, ["--apply"],
    (r, ref, rm) => r.status !== 0 && ref("refs/heads/" + BRANCH) === rm.old && /listed no refs\/pull/.test(r.stderr));
  one("github-with-pull-refs-runs", { flavor: "contained", github: true, otherPr: true }, ["--apply"],
    (r, ref) => r.status === 0 && ref("refs/heads/" + BRANCH) === null);
  one("unmerged-kept", { flavor: "ahead" }, ["--apply"], (r, ref, rm) => r.status === 0 && ref("refs/heads/" + BRANCH) === rm.old);
  // The branch moves between the judgement and the delete: the lease refuses it, and the run is not green.
  one("moved-refused-exits-nonzero", { flavor: "contained" }, ["--apply"],
    (r, ref, rm) => r.status !== 0 && ref("refs/heads/" + BRANCH) === rm.next && /could not delete/.test(r.stderr), { move: true });
  const named = ["dev", "lane/merge-hold", "lane/cloud-x-1", "brain/job-1", "dependabot/npm/x"];
  one("protected-names-kept", { flavor: "contained", extra: named.map((n) => [n, "old"]) }, ["--apply"],
    (r, ref, rm) => r.status === 0 && named.every((n) => ref("refs/heads/" + n) === rm.old) && ref("refs/heads/" + BRANCH) === null);
  one("main-only-branch-kept", { flavor: "ahead", extra: [["main", "next"]], head: "main" }, ["--apply"],
    (r, ref, rm) => r.status === 0 && ref("refs/heads/" + BRANCH) === rm.old);
  one("unreachable-remote-says-so", { flavor: "contained" }, ["--apply"],
    (r, ref, rm) => r.status !== 0 && ref("refs/heads/" + BRANCH) === rm.old && /could not fetch from no-such-remote/.test(r.stderr), { env: { REMOTE: "no-such-remote" } });
  one("absent-base-fails-closed", { flavor: "contained" }, ["--apply"],
    (r, ref, rm) => r.status !== 0 && ref("refs/heads/" + BRANCH) === rm.old && /base branch no-such-base is not on origin/.test(r.stderr), { env: { BASE: "no-such-base" } });
  if (!only || only.includes("ls-remote-fails")) {
    const home = join(root, prefix + "-ls-remote-fails");
    mkdirSync(home, { mode: 0o700 });
    const remote = makeRemote(home, { flavor: "contained" });
    const clone = join(home, "clone");
    sh(home, ["clone", "--quiet", remote.bare, clone]);
    // A remote the clone can fetch from by name but whose MR listing fails: a wrapper git that fails ls-remote.
    const shimDir = join(home, "shim");
    mkdirSync(shimDir);
    writeFileSync(join(shimDir, "git"), `#!/bin/sh\nif [ "$1" = "ls-remote" ]; then echo "simulated listing failure" >&2; exit 2; fi\nexec "${REAL_GIT}" "$@"\n`);
    chmodSync(join(shimDir, "git"), 0o755);
    const r = spawnSync("bash", [script, "--apply"], { cwd: clone, encoding: "utf8", timeout: 60000,
      env: { PATH: shimDir + ":/usr/bin:/bin", HOME: home, REMOTE: "origin", BASE: "SignalGrid_Alpha" } });
    let tip = null; try { tip = sh(home, ["--git-dir=" + remote.bare, "rev-parse", "--verify", "--quiet", "refs/heads/" + BRANCH]); } catch {}
    out.push({ label: "cleanup-ls-remote-fails", passed: r.status !== 0 && tip === remote.old, diagnostic: (r.stderr + r.stdout).slice(-300) });
  }
  return out;
}

function main() {
  const subject = realpathSync(process.argv[2] ?? fileURLToPath(new URL("./prune-merged-branches.mjs", import.meta.url)));
  const cleanup = realpathSync(fileURLToPath(new URL("./cleanup-merged-branches.sh", import.meta.url)));
  const scratch = mkdtempSync(join(tmpdir(), "sg-pruner-ref-"));
  try {
    const cases = runCases(subject, scratch, "current");
    const failed = cases.filter((c) => !c.passed);
    if (failed.length) throw new Error("Actual pruner exact-tip regression: " + JSON.stringify(failed));
    const readAll = readSideCases(subject, scratch, "read"), cleanupAll = cleanupCases(cleanup, scratch);
    const read = readAll.filter((c) => !c.passed);
    if (read.length) throw new Error("Pruner git-only read side: " + JSON.stringify(read));
    const sh2 = cleanupAll.filter((c) => !c.passed);
    if (sh2.length) throw new Error("cleanup-merged-branches.sh: " + JSON.stringify(sh2));

    // The gate must also reject the old behavior in BOTH mutation sites.
    // Mutants live in the scratch dir, so the pruner's relative import is pinned to the real helper.
    const helperUrl = new URL("./lib/scratch-git.mjs", import.meta.url).href;
    const source = readFileSync(subject, "utf8").replace('"./lib/scratch-git.mjs"', JSON.stringify(helperUrl));
    const calls = /deleteExactHeadRef\(([df])\.name, \1\.sha\);/g;
    let changed = 0;
    const mutant = source.replace(calls, (_m, v) => { changed++; return 'git(["push", REMOTE, ":refs/heads/" + ' + v + ".name]);"; });
    if (changed !== 2) throw new Error("Both pruner deletion sites must be mutation-tested");
    const mutantPath = join(scratch, "name-only-deleter.mjs");
    writeFileSync(mutantPath, mutant, { flag: "wx", mode: 0o600 });
    const oldCases = runCases(mutantPath, scratch, "name-only");
    const rejected = oldCases.filter((c) => !c.passed).map((c) => c.label);
    if (JSON.stringify(rejected) !== JSON.stringify(["normal-moved", "forced-moved"])) {
      throw new Error("Regression gate did not reject exactly both concurrent name-only deletions: " + JSON.stringify(rejected));
    }
    // Two more mutants: the dry-run default and the merge-request-head guard must each be load-bearing.
    // `from` → `to`, or several [from, to] pairs applied together. Every target must be present.
    const mutateText = (text, from, to, file) => {
      let out = text;
      for (const [f, t] of Array.isArray(from) ? from : [[from, to]]) {
        if (!out.includes(f)) throw new Error("mutation target missing: " + f);
        out = out.replace(f, t);
      }
      const p = join(scratch, file); writeFileSync(p, out, { flag: "wx", mode: 0o600 }); return p;
    };
    const mutate = (from, to, file) => mutateText(source, from, to, file);
    const applyMutant = mutate('const APPLY = process.env.APPLY === "true";', "const APPLY = true;", "always-apply.mjs");
    if (!readSideCases(applyMutant, scratch, "m-apply", ["dry-run-default"]).some((c) => c.label === "dry-run-default" && !c.passed)) throw new Error("dry-run default is not protected by the gate");
    const mrMutant = mutate("if (mrHeads.has(sha)) {", "if (false) {", "no-mr-guard.mjs");
    const mrRejected = readSideCases(mrMutant, scratch, "m-mr", ["mr-head-kept", "mr-head-beats-force"]).filter((c) => !c.passed).map((c) => c.label);
    if (!mrRejected.includes("mr-head-kept") || !mrRejected.includes("mr-head-beats-force")) throw new Error("merge-request-head guard is not protected by the gate: " + JSON.stringify(mrRejected));

    // Each remaining guard, switched off one at a time: the named cases must then FAIL.
    const containmentGuard = "if (anc.error || anc.signal || (anc.status !== 0 && anc.status !== 1)) {";
    const pruneMutants = [
      ["name-guards-off", [["if (PROTECTED_NAME.test(name)) {", "if (false) {"], ["if (HUMAN_ONLY_NAME.test(name)) {", "if (false) {"]], ["protected-names-kept", "protected-names-beat-force"]],
      ["human-only-guard-off", [["if (HUMAN_ONLY_NAME.test(name)) {", "if (false) {"]], ["protected-names-kept"]],
      ["remote-head-as-base", [["const defaultBranch = BASE;", 'const defaultBranch = "main";']], ["main-only-branch-kept"]],
      ["remote-name-unresolved", [["const url = r.status === 0 && r.stdout.trim() ? r.stdout.trim() : REMOTE_GIVEN;", "const url = REMOTE_GIVEN;"]], ["remote-by-name"]],
      ["containment-error-not-refused", [[containmentGuard, "if (false) {"]], ["containment-error-kept", "containment-error-beats-force"]],
      ["containment-error-as-contained", [[containmentGuard, "if (false) {"], ["if (anc.status === 0) {", "if (anc.status !== 1) {"]], ["containment-error-kept", "containment-error-beats-force"]],
      ["no-archive-read-back", [["if (!anchored) {", "if (false) {"]], ["archive-not-readable-keeps-branch"]],
      ["pull-refs-unread", [[', "refs/pull/*/head"]', "]"]], ["pull-head-kept", "pull-head-beats-force"]],
      ["no-github-empty-stop", [['!requests.some((r) => r.ref.startsWith("refs/pull/"))', "false"]], ["github-without-pull-refs-stops"]],
      ["dependabot-guard-off", [['if (name.startsWith("dependabot/")) {', "if (false) {"]], ["protected-names-kept"]],
      ["non-sha-tip-accepted", [["if (!SHA40.test(sha)) {", "if (false) {"]], ["non-sha-tip-kept"]],
    ];
    for (const [name, pairs, mustFail] of pruneMutants) {
      const got = readSideCases(mutate(pairs, null, name + ".mjs"), scratch, "m-" + name, mustFail);
      const survived = mustFail.filter((l) => !got.some((c) => c.label === l && !c.passed));
      if (survived.length) throw new Error(`pruner mutant ${name} is not caught by: ${survived.join(", ")}`);
    }
    // The shell script's two guards, the same way.
    const shellSource = readFileSync(cleanup, "utf8");
    const shellMutants = [
      ["name-only-delete", [['git push "--force-with-lease=refs/heads/$b:${TO_DELETE_SHAS[$i]}" "$REMOTE"', 'git push "$REMOTE"']], ["moved-refused-exits-nonzero"]],
      ["pull-refs-unread", [[" 'refs/pull/*/head'); then", "); then"]], ["pull-head-kept"]],
      ["no-github-empty-stop", [['listed no refs/pull heads; refusing to judge any branch." >&2\n  exit 1', 'listed no refs/pull heads" >&2']], ["github-without-pull-refs-stops"]],
      ["early-exit-grep", [['grep -x "$tip" >/dev/null; then', 'grep -qx "$tip"; then']], ["long-pull-list-kept"]],
      ["no-protected-filter", [['    | grep -Ev "$PROTECTED" \\\n', ""]], ["protected-names-kept"]],
      ["no-bot-filter", [['    | grep -Ev "$BOT_PREFIX" \\\n', ""]], ["protected-names-kept"]],
      ["delete-failure-exits-zero", [['echo "error: $FAILED deletion(s) failed." >&2\n  exit 1', "exit 0"]], ["moved-refused-exits-nonzero"]],
    ];
    for (const [name, pairs, mustFail] of shellMutants) {
      const got = cleanupCases(mutateText(shellSource, pairs, null, "cleanup-" + name + ".sh"), scratch, "ms-" + name, mustFail);
      const survived = mustFail.filter((l) => !got.some((c) => c.label === "cleanup-" + l && !c.passed));
      if (survived.length) throw new Error(`cleanup mutant ${name} is not caught by: ${survived.join(", ")}`);
    }
    console.log(`PASS branch-prune exact-tip self-test: 4 real CLI cases on a local bare remote; ${readAll.length} read-side cases; ${cleanupAll.length} cleanup-script cases; ${4 + pruneMutants.length + shellMutants.length} mutants caught (2 name-only deleters, always-apply, no-MR-guard, ${[...pruneMutants, ...shellMutants].map((m) => m[0]).join(", ")})`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
if (isMainModule(process.argv[1], import.meta.url)) {
  try { main(); }
  catch (error) { console.error("FAIL branch-prune exact-tip regression:", error.message); process.exitCode = 1; }
}
