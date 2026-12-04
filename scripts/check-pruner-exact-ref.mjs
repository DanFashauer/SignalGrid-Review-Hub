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
const REAL_GIT = (() => { const r = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }); return r.stdout.trim(); })();

// Every scratch git call goes through scratchGitOk (scrubs GIT_DIR and friends, fixed identity, no signing).
const sh = (cwd, args, env = {}) => scratchGitOk(cwd, args, { env: { HOME: cwd, ...env } });

/**
 * A bare remote with default branch SignalGrid_Alpha.
 *   base ← alpha        (SignalGrid_Alpha tip)
 *   base ← BRANCH       (`contained`: the base commit itself; `ahead`: one commit off base)
 * Returns { bare, old, next } — OLD is the branch tip, NEXT a later commit that exists in the bare repo.
 */
function makeRemote(root, { flavor, mrHead = false, extra = [] }) {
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
  for (const [name, sha] of extra) sh(work, ["push", "--quiet", bare, `${sha === "alpha" ? alpha : sha === "old" ? old : sha}:refs/heads/${name}`]);
  if (mrHead) sh(work, ["push", "--quiet", bare, `${old}:refs/merge-requests/7/head`]);
  return { bare, work, old, next, alpha };
}

function writeShim(dir, { bare, next, log, summary, moveOnDelete }) {
  mkdirSync(dir, { recursive: true });
  const shim = join(dir, "git");
  // Pushes are logged with whether the audit record was already complete; a delete push of BRANCH
  // optionally moves the branch first (the race).
  writeFileSync(shim, `#!/bin/sh
case " $* " in *" push "*) is_push=1;; *) is_push=0;; esac
if [ "$is_push" = "1" ]; then
  rec=no; if [ -f "${summary}" ] && grep -q '### Restore any of these' "${summary}"; then rec=yes; fi
  echo "push rec=$rec $*" >> "${log}"
  case " $* " in *":refs/heads/${BRANCH}"*) if [ "${moveOnDelete}" = "1" ]; then "${REAL_GIT}" --git-dir="${bare}" update-ref refs/heads/${BRANCH} ${next}; fi;; esac
fi
exec "${REAL_GIT}" "$@"
`);
  chmodSync(shim, 0o755);
}

function runPruner(subject, home, remote, env, shimOpts) {
  const shimDir = join(home, "shim"), log = join(home, "pushes.log"), summary = join(home, "summary.md");
  writeShim(shimDir, { bare: remote.bare, next: remote.next, log, summary, moveOnDelete: shimOpts?.move ? "1" : "0" });
  const child = spawnSync(process.execPath, [subject], {
    cwd: home, encoding: "utf8", timeout: 60000, maxBuffer: 1 << 20,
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
function readSideCases(subject, root, prefix) {
  const out = [];
  const one = (label, setup, env, check) => {
    const home = join(root, prefix + "-" + label);
    mkdirSync(home, { mode: 0o700 });
    const remote = makeRemote(home, setup);
    const r = runPruner(subject, home, remote, env);
    out.push({ label, passed: check(r, remote) === true, diagnostic: r.child.stderr.slice(-300) + r.child.stdout.slice(-300) });
  };
  one("dry-run-default", { flavor: "contained" }, {},
    (r, rm) => r.child.status === 0 && r.ref("refs/heads/" + BRANCH) === rm.old && r.pushes.length === 0 && /would be deleted/.test(r.summary));
  one("mr-head-kept", { flavor: "contained", mrHead: true }, { APPLY: "true" },
    (r, rm) => r.child.status === 0 && r.ref("refs/heads/" + BRANCH) === rm.old && r.pushes.length === 0 && /merge-request head/.test(r.child.stdout));
  one("mr-head-beats-force", { flavor: "ahead", mrHead: true }, { APPLY: "true", FORCE_BRANCHES: BRANCH },
    (r, rm) => r.ref("refs/heads/" + BRANCH) === rm.old && r.ref("refs/tags/archive/" + BRANCH) === null);
  one("unmerged-kept-without-force", { flavor: "ahead" }, { APPLY: "true" },
    (r, rm) => r.child.status === 0 && r.ref("refs/heads/" + BRANCH) === rm.old && /exist ONLY here/.test(r.child.stdout));
  one("long-lived-name-kept", { flavor: "contained", extra: [["dev", "old"]] }, { APPLY: "true" },
    (r, rm) => r.ref("refs/heads/dev") === rm.old && r.ref("refs/heads/" + BRANCH) === null);
  one("unreadable-remote-fails-closed", { flavor: "contained" }, { APPLY: "true", REMOTE: join(root, "does-not-exist.git") },
    (r, rm) => r.child.status === 1 && r.ref("refs/heads/" + BRANCH) === rm.old && r.pushes.length === 0);
  return out;
}

/** The shell cleanup script against the same kind of fixture. */
function cleanupCases(script, root) {
  const out = [];
  const one = (label, setup, args, check) => {
    const home = join(root, "cleanup-" + label);
    mkdirSync(home, { mode: 0o700 });
    const remote = makeRemote(home, setup);
    const clone = join(home, "clone");
    sh(home, ["clone", "--quiet", remote.bare, clone]);
    const r = spawnSync("bash", [script, ...args], { cwd: clone, encoding: "utf8", timeout: 60000,
      env: { PATH: "/usr/bin:/bin:" + dirname(process.execPath), HOME: home, REMOTE: "origin", BASE: "SignalGrid_Alpha",
        GIT_AUTHOR_NAME: "f", GIT_AUTHOR_EMAIL: "f@example.invalid", GIT_COMMITTER_NAME: "f", GIT_COMMITTER_EMAIL: "f@example.invalid" } });
    const ref = (n) => { try { return sh(home, ["--git-dir=" + remote.bare, "rev-parse", "--verify", "--quiet", n]); } catch { return null; } };
    out.push({ label: "cleanup-" + label, passed: check(r, ref, remote) === true, diagnostic: (r.stderr + r.stdout).slice(-300) });
    return { remote, clone, home };
  };
  one("dry-run", { flavor: "contained" }, [], (r, ref, rm) => r.status === 0 && ref("refs/heads/" + BRANCH) === rm.old && /Dry run/.test(r.stdout));
  one("apply-deletes-contained", { flavor: "contained" }, ["--apply"], (r, ref) => r.status === 0 && ref("refs/heads/" + BRANCH) === null);
  one("mr-head-kept", { flavor: "contained", mrHead: true }, ["--apply"], (r, ref, rm) => r.status === 0 && ref("refs/heads/" + BRANCH) === rm.old);
  one("unmerged-kept", { flavor: "ahead" }, ["--apply"], (r, ref, rm) => r.status === 0 && ref("refs/heads/" + BRANCH) === rm.old);
  {
    const home = join(root, "cleanup-ls-remote-fails");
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
    const read = readSideCases(subject, scratch, "read").filter((c) => !c.passed);
    if (read.length) throw new Error("Pruner git-only read side: " + JSON.stringify(read));
    const sh2 = cleanupCases(cleanup, scratch).filter((c) => !c.passed);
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
    const mutate = (from, to, file) => {
      if (!source.includes(from)) throw new Error("mutation target missing: " + from);
      const p = join(scratch, file); writeFileSync(p, source.replace(from, to), { flag: "wx", mode: 0o600 }); return p;
    };
    const applyMutant = mutate('const APPLY = process.env.APPLY === "true";', "const APPLY = true;", "always-apply.mjs");
    if (!readSideCases(applyMutant, scratch, "m-apply").some((c) => c.label === "dry-run-default" && !c.passed)) throw new Error("dry-run default is not protected by the gate");
    const mrMutant = mutate("if (mrHeads.has(sha)) {", "if (false) {", "no-mr-guard.mjs");
    const mrRejected = readSideCases(mrMutant, scratch, "m-mr").filter((c) => !c.passed).map((c) => c.label);
    if (!mrRejected.includes("mr-head-kept") || !mrRejected.includes("mr-head-beats-force")) throw new Error("merge-request-head guard is not protected by the gate: " + JSON.stringify(mrRejected));
    console.log("PASS branch-prune exact-tip self-test: 4 real CLI cases on a local bare remote; 6 read-side cases; 5 cleanup-script cases; 4 mutants caught (2 name-only deleters, always-apply, no-MR-guard)");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
if (isMainModule(process.argv[1], import.meta.url)) {
  try { main(); }
  catch (error) { console.error("FAIL branch-prune exact-tip regression:", error.message); process.exitCode = 1; }
}
