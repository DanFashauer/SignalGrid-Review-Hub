// Run the actual CLI at its Git boundary. Every remote is disposable and local;
// --dry-run, a push refusal and a gh refusal prevent publication or provider use.
// An exact historical publisher can be selected without changing this fixture:
// SIGNALGRID_LANE_DELIVERY_FIXTURE_REF=<40-char commit> node --test --test-reporter=tap <this file>
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const MAINLINE = "SignalGrid_Alpha";
const MAINLINE_REF = `refs/heads/${MAINLINE}`;
const gitPath = spawnSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" });
assert.equal(gitPath.status, 0, "real Git is required for the disposable transport fixture");
const GIT = gitPath.stdout.trim();
const selectedRef = process.env.SIGNALGRID_LANE_DELIVERY_FIXTURE_REF;
assert.ok(selectedRef === undefined || /^[a-f0-9]{40}$/.test(selectedRef), "fixture source ref must be one exact commit");
let publisher;
if (selectedRef) {
  const source = spawnSync(GIT, ["show", `${selectedRef}:scripts/lane-deliver.mjs`], { cwd: ROOT, timeout: 5000 });
  assert.equal(source.status, 0, "the selected committed publisher must exist");
  publisher = source.stdout;
} else publisher = readFileSync(join(ROOT, "scripts/lane-deliver.mjs"));
const sourceHash = createHash("sha256").update(publisher).digest("hex");

function fixture(race) {
  const root = mkdtempSync(join(tmpdir(), "sg-lane-mainline-base-"));
  const repo = join(root, "repo"), remote = join(root, "remote.git"), bin = join(root, "bin");
  const receipt = join(root, "unused-receipt.json"), publication = join(root, "publication-attempts.jsonl");
  const raceLog = join(root, "mainline-race.json");
  mkdirSync(repo); mkdirSync(bin);
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_") || key === "NODE_OPTIONS") delete env[key];
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "file", SIGNALGRID_LANE: "cloud", TMPDIR: root });
  function git(args, cwd = repo) {
    const result = spawnSync(GIT, args, { cwd, env, encoding: "utf8", timeout: 5000 });
    assert.equal(result.status, 0, `fixture setup git ${args.join(" ")}: ${result.stderr}`);
    return result.stdout.trim();
  }
  function file(path, bytes) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, bytes); }
  try {
    git(["init", "-q", "-b", MAINLINE]);
    git(["config", "user.name", "Disposable lane delivery fixture"]);
    git(["config", "user.email", "fixture@example.invalid"]);
    file(join(repo, "scripts/lane-deliver.mjs"), publisher);
    for (const name of ["lane-identity.mjs", "lane-attempt-store.mjs", "lane-readback.mjs", "merge-hold.mjs"])
      file(join(repo, "scripts/lib", name), readFileSync(join(ROOT, "scripts/lib", name)));
    // Gate policy is outside this transport regression; no gate is skipped by the CLI.
    for (const name of ["check-lane-messages.mjs", "check-scheduled-routines.mjs", "check-surface-review-coverage.mjs"])
      file(join(repo, "scripts", name), "process.exit(0);\n");
    file(join(repo, "docs/agent/SURFACE_REVIEW_COVERAGE.md"), "Disposable fixture coverage stays unchanged.\n");
    file(join(repo, "docs/agent/scheduled-routines.json"), JSON.stringify({ routines: [{
      id: "fixture-routine", heartbeatPath: "artifacts/agent-heartbeats/fixture-routine.json",
    }] }));
    file(join(repo, "artifacts/agent-heartbeats/fixture-routine.json"), '{"firedAt":"2026-01-01T00:00:00.000Z","result":"old fixture"}\n');
    file(join(repo, "fixture-version.txt"), "old\n");
    git(["add", "."]); git(["commit", "-qm", "disposable old mainline"]);
    const old = git(["rev-parse", "HEAD"]);
    git(["init", "-q", "--bare", remote]);
    git(["remote", "add", "origin", remote]);
    git(["push", "-q", "origin", MAINLINE]);
    file(join(repo, "fixture-version.txt"), "current\n");
    git(["add", "fixture-version.txt"]); git(["commit", "-qm", "disposable current mainline"]);
    const current = git(["rev-parse", "HEAD"]);
    git(["push", "-q", "origin", `HEAD:${MAINLINE_REF}`]);
    file(join(repo, "fixture-version.txt"), "next\n");
    git(["add", "fixture-version.txt"]); git(["commit", "-qm", "disposable next mainline"]);
    const next = git(["rev-parse", "HEAD"]);
    git(["push", "-q", "origin", "HEAD:refs/heads/fixture-next"]);
    const restricted = "+refs/heads/fixture-other:refs/remotes/origin/fixture-other";
    git(["config", "--replace-all", "remote.origin.fetch", restricted]);
    git(["update-ref", `refs/remotes/origin/${MAINLINE}`, old]);

    const wrapper = join(bin, "git");
    file(wrapper, `#!${process.execPath}\nimport {spawnSync} from 'node:child_process';\nimport {appendFileSync,existsSync,writeFileSync} from 'node:fs';\nconst a=process.argv.slice(2);\nif(a[0]==='push'){appendFileSync(${JSON.stringify(publication)},JSON.stringify(a)+'\\n');console.error('fixture refuses publication');process.exit(97)}\nconst r=spawnSync(${JSON.stringify(GIT)},a,{encoding:'utf8'});\nif(${JSON.stringify(race)}&&a[0]==='ls-remote'&&a.includes(${JSON.stringify(MAINLINE_REF)})&&r.status===0&&!existsSync(${JSON.stringify(raceLog)})){\n const moved=spawnSync(${JSON.stringify(GIT)},['--git-dir',${JSON.stringify(remote)},'update-ref',${JSON.stringify(MAINLINE_REF)},${JSON.stringify(next)},${JSON.stringify(current)}],{encoding:'utf8'});\n if(moved.status!==0){process.stderr.write(moved.stderr);process.exit(moved.status??98)}\n writeFileSync(${JSON.stringify(raceLog)},JSON.stringify({advertised:${JSON.stringify(current)},next:${JSON.stringify(next)}}));\n}\nprocess.stdout.write(r.stdout??'');process.stderr.write(r.stderr??'');process.exit(r.status??99);\n`);
    chmodSync(wrapper, 0o755);
    file(join(bin, "gh"), "#!/bin/sh\nexit 97\n"); chmodSync(join(bin, "gh"), 0o755);
    const argv = [join(repo, "scripts/lane-deliver.mjs"), "heartbeat", "fixture-routine",
      "acted: disposable transport fixture", "--dry-run", "--no-wake", "--receipt", receipt];
    const result = spawnSync(process.execPath, argv,
    { cwd: repo, env: { ...env, PATH: `${bin}:${process.env.PATH}` }, encoding: "utf8", timeout: 10000, maxBuffer: 1024 * 1024 });
    return { root, argv, result, old, current, next, restricted, receipt, publication, raceLog,
      tracking: git(["rev-parse", `refs/remotes/origin/${MAINLINE}`]),
      fetchMapping: git(["config", "--get-all", "remote.origin.fetch"]),
      publishedTopics: git(["for-each-ref", "--format=%(refname)", "refs/heads/lane/"], remote) };
  } catch (error) { rmSync(root, { recursive: true, force: true }); throw error; }
}

function observation(t, f) {
  t.diagnostic(JSON.stringify({ source: selectedRef ?? "working-file", sourceBytes: publisher.length,
    sourceSha256: sourceHash, argv: [process.execPath, ...f.argv], status: f.result.status,
    signal: f.result.signal, error: f.result.error?.message ?? null, stdout: f.result.stdout, stderr: f.result.stderr }));
}

test("delivery prepares from the requested mainline despite a stale tracking ref", { timeout: 15000 }, (t) => {
  // Regresses if the publisher goes back to preparing from origin/SignalGrid_Alpha.
  const f = fixture(false);
  try {
    observation(t, f);
    assert.equal(f.result.error, undefined, "actual CLI must not time out or fail to spawn");
    assert.equal(f.result.signal, null, "actual CLI must have a normal terminal");
    assert.equal(f.result.status, 0, f.result.stderr);
    const selected = /worktree\s+\S+ @ ([a-f0-9]{40}) \(origin\/SignalGrid_Alpha\)/.exec(f.result.stdout)?.[1];
    assert.equal(selected, f.current, "delivery must use the fetched current mainline, not the stale tracking ref");
    assert.equal(f.tracking, f.old, "the fix must not rewrite the caller's tracking ref");
    assert.equal(f.fetchMapping, f.restricted, "the fix must not rewrite caller fetch configuration");
    assert.equal(existsSync(f.receipt), false, "dry-run must not record publication intent");
    assert.equal(existsSync(f.publication), false, "dry-run must not attempt publication");
    assert.equal(f.publishedTopics, "", "no topic is published by the fixture");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("a changed advertised mainline refuses before worktree operations or intent", { timeout: 15000 }, (t) => {
  // Regresses if fetching a changed head is accepted without an advertised-OID match.
  const f = fixture(true);
  try {
    observation(t, f);
    assert.equal(f.result.error, undefined, "actual CLI must not time out or fail to spawn");
    assert.equal(f.result.signal, null, "actual CLI must have a normal terminal");
    assert.equal(f.result.status, 1, "changed mainline must refuse before preparing any operation");
    assert.equal(existsSync(f.raceLog), true, "the real local transport must have advanced the advertised ref");
    assert.doesNotMatch(f.result.stdout, /worktree\s|commit\s|dry-run\s/, "a changed head must not prepare or commit operations");
    assert.equal(existsSync(f.receipt), false, "a changed head must not record publication intent");
    assert.equal(existsSync(f.publication), false, "a changed head must not attempt publication");
    assert.equal(f.publishedTopics, "", "no topic is published by the fixture");
    assert.equal(f.tracking, f.old, "refusal must leave the caller's tracking ref alone");
    assert.equal(f.fetchMapping, f.restricted, "refusal must leave caller fetch configuration alone");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
