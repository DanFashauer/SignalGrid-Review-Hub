// The post-run re-measure of an INCONCLUSIVE preflight step (owner ruling on PR #2604 unchanged):
// a step that returned its declared `inconclusiveExit` is re-run ONCE, after every other step,
// with the identical command. Exit 0 then → ok (said so); the inconclusive code again → still
// inconclusive (preflight ends NOT PASSED, exit 3); any other code → FAILED. A clean failure on
// attempt 1 never reaches the re-measure. Fixture steps here are real child processes whose exit
// code is driven by a counter file, so the re-run is observed, not assumed.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { remeasureInconclusive } from "./preflight-remeasure.mjs";
import { scratchGitEnv, scratchGitOk } from "./scratch-git.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** A step whose Nth invocation exits codes[N-1]; every invocation appends one line to <dir>/calls. */
function fixtureStep(dir, name, codes) {
  const counter = join(dir, `${name}.calls`);
  const script = `const fs=require("fs");const f=${JSON.stringify(counter)};fs.appendFileSync(f,"x\\n");const n=fs.readFileSync(f,"utf8").trim().split("\\n").length;const codes=${JSON.stringify(codes)};const c=codes[Math.min(n,codes.length)-1];if(c===3)console.log("INCONCLUSIVE — host-starved: P1 never measured clean (call "+n+")");if(c===1)console.log("FAILED — clean collapse (call "+n+")");if(typeof c==="string"){process.kill(process.pid,c);setInterval(()=>{},1000);}else process.exit(c);`;
  return { step: { name, cmd: [process.execPath, "-e", script], inconclusiveExit: 3 }, calls: () => (existsSync(counter) ? readFileSync(counter, "utf8").trim().split("\n").length : 0) };
}

const run = async (step) => {
  const [bin, ...args] = step.cmd;
  const r = spawnSync(bin, args, { encoding: "utf8" });
  return { status: r.status, signal: r.signal, error: r.error?.code ?? null, combined: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};

/** What preflight's loop does on attempt 1: run it once and record the result row. */
async function firstAttempt(step) {
  const r = await run(step);
  if (r.status === step.inconclusiveExit) {
    const line = r.combined.split("\n").find((l) => l.startsWith("INCONCLUSIVE — "))?.trim() ?? `exit ${r.status}`;
    return { name: step.name, status: "inconclusive", line, exit: r.status, signal: r.signal, error: r.error };
  }
  return { name: step.name, status: r.status === 0 ? "ok" : "failed", exit: r.status };
}

const withDir = async (fn) => {
  const dir = mkdtempSync(join(tmpdir(), "pf-remeasure-"));
  try { await fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};

test("exit 3 then exit 0: re-run exactly once after the run, counts ok, and says it passed on the post-run re-measure", () => withDir(async (dir) => {
  const f = fixtureStep(dir, "bench", [3, 0]);
  const results = [await firstAttempt(f.step)];
  assert.equal(results[0].status, "inconclusive");
  const out = await remeasureInconclusive({ results, steps: [f.step], run, log: () => {} });
  assert.equal(f.calls(), 2, "the identical command ran exactly twice");
  assert.equal(out.failed, null);
  assert.equal(results[0].status, "ok");
  assert.equal(results[0].remeasure.attempts.length, 2);
  assert.deepEqual(results[0].remeasure.attempts.map((a) => a.exit), [3, 0]);
  assert.match(results[0].line, /passed on the post-run re-measure/);
  assert.match(results[0].line, /attempt 1: INCONCLUSIVE — host-starved/);
}));

test("exit 3 twice: still INCONCLUSIVE (never ok), both attempts recorded, re-run exactly once", () => withDir(async (dir) => {
  const f = fixtureStep(dir, "bench", [3, 3, 0]);
  const results = [await firstAttempt(f.step)];
  const out = await remeasureInconclusive({ results, steps: [f.step], run, log: () => {} });
  assert.equal(f.calls(), 2, "one re-run, never a loop (a third call would have exited 0)");
  assert.equal(out.failed, null);
  assert.equal(results[0].status, "inconclusive");
  assert.equal(results[0].exit, 3);
  assert.deepEqual(results[0].remeasure.attempts.map((a) => a.exit), [3, 3]);
  assert.match(results[0].line, /attempt 1: .*post-run re-measure: INCONCLUSIVE/);
}));

test("exit 3 then exit 1: FAILED with exit 1, the step leaves the results", () => withDir(async (dir) => {
  const f = fixtureStep(dir, "bench", [3, 1]);
  const results = [await firstAttempt(f.step)];
  const out = await remeasureInconclusive({ results, steps: [f.step], run, log: () => {} });
  assert.equal(f.calls(), 2);
  assert.equal(out.failed, "bench");
  assert.equal(out.failedExit, 1);
  assert.match(out.failedOutput, /FAILED — clean collapse/);
  assert.equal(results.length, 0);
}));

test("exit 1 on attempt 1: never re-run", () => withDir(async (dir) => {
  const f = fixtureStep(dir, "bench", [1, 0]);
  const results = [await firstAttempt(f.step)];
  assert.equal(results[0].status, "failed");
  const out = await remeasureInconclusive({ results, steps: [f.step], run, log: () => {} });
  assert.equal(f.calls(), 1, "a clean failure on attempt 1 is never re-measured");
  assert.equal(out.failed, null);
  assert.equal(results[0].status, "failed");
}));

test("ordinary ok steps and steps without inconclusiveExit are never re-run", () => withDir(async (dir) => {
  const a = fixtureStep(dir, "a", [0]);
  const results = [await firstAttempt(a.step), { name: "undeclared", status: "inconclusive", line: "x", exit: 3 }];
  await assert.rejects(remeasureInconclusive({ results, steps: [a.step, { name: "undeclared", cmd: ["true"] }], run, log: () => {} }), /does not declare inconclusiveExit/);
  assert.equal(a.calls(), 1);
}));

test("preflight.mjs re-measures AFTER its step loop and before the summary/verdict, and only when nothing failed", () => {
  const src = readFileSync(join(repo, "scripts/preflight.mjs"), "utf8");
  const loopStart = src.indexOf("for (const step of STEPS) {");
  const call = src.indexOf("await remeasureInconclusive(");
  const summary = src.indexOf('console.log("\\n── preflight summary ──");');
  assert.ok(loopStart > 0 && summary > 0);
  assert.ok(call > loopStart && call < summary, "the re-measure call sits between the loop and the summary");
  assert.match(src.slice(call - 200, call), /if \(!failed\b/);
});

// Only the registry is replaced in this OWN copy. Both CLI producers, their real
// counter-file proof children and the unchanged aggregate consumer execute.
function sliceFixture(codes, verify) {
  const own = mkdtempSync(join(tmpdir(), "pf-remeasure-slices-"));
  const lockDir = mkdtempSync(join(tmpdir(), "pf-remeasure-lock-"));
  try {
    mkdirSync(join(own, "scripts/lib"), { recursive: true });
    mkdirSync(join(own, ".github/workflows"), { recursive: true });
    mkdirSync(join(own, "records"));
    // ci-jobs.mjs reads the repo's .gitlab-ci.yml (not .github/workflows) beside itself; copy the real one.
    writeFileSync(join(own, ".gitlab-ci.yml"), readFileSync(join(repo, ".gitlab-ci.yml")));
    writeFileSync(join(own, "package.json"), '{"type":"module"}\n');
    for (const file of ["preflight-slice.mjs", "preflight-remeasure.mjs", "preflight-verdict.mjs", "ci-jobs.mjs",
      "platform-native-build.mjs", "e2e-ports.mjs", "is-main.mjs", "cloud-qualification-lease.mjs", "clock-gate-scope.mjs"]) {
      writeFileSync(join(own, "scripts/lib", file), readFileSync(join(repo, "scripts/lib", file)));
    }
    // The cloud-qualification lease preflight admits before its first step resolves its helper and guardian
    // beside itself. Copy the actual ones: the admission path runs unmodified, it is not stubbed out.
    mkdirSync(join(own, "scripts/mac"), { recursive: true });
    for (const file of ["host-verification-lock.sh", "ci-host-verification.sh"]) {
      writeFileSync(join(own, "scripts/mac", file), readFileSync(join(repo, "scripts/mac", file)));
    }
    const bench = fixtureStep(own, "bench", codes), ordinary = fixtureStep(own, "ordinary", [0]);
    delete ordinary.step.inconclusiveExit;
    const source = readFileSync(join(repo, "scripts/preflight.mjs"), "utf8");
    const start = source.indexOf("const STEPS = ["), end = source.indexOf("\n];", start);
    assert(start > 0 && end > start);
    // The copy admits against an OWN lock inode, outside its checkout. With the account's real lock it
    // exits 75 whenever another verification chain holds the host — including the preflight run that
    // executes this very test — and every producer assertion below then fails for a reason unrelated to
    // re-measurement. The admission code itself still runs unmodified; only the inode it contends on is OWN.
    const admit = "ensureCloudQualificationLease()";
    assert.equal(source.split(admit).length, 2, "preflight.mjs admits exactly once");
    const ownLock = join(lockDir, "host-verification.lock");
    const fixtureSource = source.slice(0, start) + "const STEPS = " + JSON.stringify([bench.step, ordinary.step]) + ";" + source.slice(end + 3);
    writeFileSync(join(own, "scripts/preflight.mjs"), fixtureSource.replace(admit, `ensureCloudQualificationLease({ lockPath: ${JSON.stringify(ownLock)} })`));
    scratchGitOk(own, ["init", "-q"]);
    scratchGitOk(own, ["add", "."]);
    scratchGitOk(own, ["commit", "-qm", "OWN public counter fixture"]);
    const head = scratchGitOk(own, ["rev-parse", "HEAD"]);
    const env = scratchGitEnv({ PATH: process.env.PATH ?? "", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GITHUB_RUN_ID: "777", GITHUB_RUN_ATTEMPT: "1", PREFLIGHT_PR_HEAD: "b".repeat(40) });
    const invoke = (args) => {
      const child = spawnSync(process.execPath, [join(own, "scripts/preflight.mjs"), ...args], { cwd: own, env, encoding: "utf8" });
      assert.equal(child.error, undefined, child.error?.message);
      assert.equal(child.signal, null, child.stderr);
      return child;
    };
    const recordPath = (n) => join(own, "records", `preflight-slice-${n}.json`);
    const first = invoke(["--slice", "1/2", "--slice-record", recordPath(1)]);
    const second = invoke(["--slice", "2/2", "--slice-record", recordPath(2)]);
    const aggregate = () => invoke(["--aggregate", join(own, "records"), "--slices", "2", "--jobs-result", "success"]);
    const read = (n) => JSON.parse(readFileSync(recordPath(n), "utf8"));
    const write = (n, value) => writeFileSync(recordPath(n), JSON.stringify(value) + "\n");
    return verify({ first, second, aggregate, read, write, head, bench, ordinary });
  } finally { rmSync(own, { recursive: true, force: true }); rmSync(lockDir, { recursive: true, force: true }); }
}

test("actual 3→0 slice producer retains both attempts and the aggregate discloses the re-measure", () => sliceFixture([3, 0], (f) => {
  assert.equal(f.first.status, 0, f.first.stderr);
  assert.equal(f.second.status, 0, f.second.stderr);
  const actual = f.aggregate();
  assert.equal(actual.status, 0, actual.stderr);
  assert.equal(f.bench.calls(), 2);
  assert.equal(f.ordinary.calls(), 1);
  const row = f.read(1);
  assert.equal(row.checkout, f.head);
  assert.equal(row.prHead, "b".repeat(40));
  assert.equal(row.attempt, "777.1");
  assert.deepEqual(row.remeasures?.map((r) => [r.index, r.attempts.map((a) => a.exit)]), [[0, [3, 0]]], "the actual producer must retain initial and re-measure outcomes");
  assert.match(actual.stdout, /initially INCONCLUSIVE.*re-measured once/);
  assert.match(actual.stdout, /attempt 1: exit 3.*post-run re-measure: exit 0/);
  assert.match(actual.stdout, /Preflight PASSED/);
}));

test("actual 3→3 slice remains NOT PASSED with both inconclusive attempts", () => sliceFixture([3, 3, 0], (f) => {
  assert.equal(f.first.status, 0, f.first.stderr);
  const actual = f.aggregate();
  assert.equal(actual.status, 3, actual.stderr);
  assert.equal(f.bench.calls(), 2, "a third measurement must never run");
  assert.deepEqual(f.read(1).remeasures[0].attempts.map((a) => a.exit), [3, 3]);
  assert.match(actual.stdout, /attempt 1: exit 3.*post-run re-measure: exit 3/);
  assert.match(actual.stderr, /Preflight NOT PASSED/);
  assert.doesNotMatch(actual.stdout, /Preflight PASSED/);
}));

test("actual 3→1 slice preserves both attempts and fails the aggregate", () => sliceFixture([3, 1], (f) => {
  assert.equal(f.first.status, 1, f.first.stderr);
  assert.equal(f.bench.calls(), 2);
  assert.deepEqual(f.read(1).remeasures[0].attempts.map((a) => a.exit), [3, 1]);
  const actual = f.aggregate();
  assert.equal(actual.status, 1);
  assert.match(actual.stderr, /FAILED \(exit 1\)/);
  assert.doesNotMatch(actual.stdout, /Preflight PASSED/);
}));

test("actual initial clean failure is never re-measured or accepted by the aggregate", () => sliceFixture([1, 0], (f) => {
  assert.equal(f.first.status, 1);
  assert.equal(f.bench.calls(), 1);
  assert.deepEqual(f.read(1).remeasures, []);
  assert.equal(f.aggregate().status, 1);
}));

test("actual signalled second attempt stays failed and retains its null exit and signal", () => sliceFixture([3, "SIGTERM"], (f) => {
  assert.equal(f.first.status, 1, f.first.stderr);
  assert.equal(f.bench.calls(), 2);
  const [first, second] = f.read(1).remeasures[0].attempts;
  assert.equal(first.exit, 3);
  assert.equal(second.exit, null);
  assert.equal(second.signal, "SIGTERM");
  assert.equal(second.error, null);
  const actual = f.aggregate();
  assert.equal(actual.status, 1);
  assert.doesNotMatch(actual.stdout, /Preflight PASSED/);
}));

test("actual aggregate refuses malformed, contradictory and foreign attempt history", () => sliceFixture([3, 0], (f) => {
  assert.equal(f.first.status, 0);
  const original = f.read(1), copy = () => JSON.parse(JSON.stringify(original));
  for (const [label, mutate] of [
    ["non-array", (r) => { r.remeasures = null; }],
    ["duplicate", (r) => { r.remeasures.push(r.remeasures[0]); }],
    ["third attempt", (r) => { r.remeasures[0].attempts.push(r.remeasures[0].attempts[1]); }],
    ["first failure", (r) => { r.remeasures[0].attempts[0].exit = 1; }],
    ["second still inconclusive", (r) => { r.remeasures[0].attempts[1].exit = 3; }],
    ["unknown second", (r) => { r.remeasures[0].attempts[1].exit = null; }],
    ["signalled second", (r) => { r.remeasures[0].attempts[1].signal = "SIGTERM"; }],
    ["second error", (r) => { r.remeasures[0].attempts[1].error = "EIO"; }],
    ["foreign step", (r) => { r.remeasures[0].index = 1; }],
    ["unknown entry field", (r) => { r.remeasures[0].extra = 1; }],
    ["missing terminal field", (r) => { delete r.remeasures[0].attempts[0].signal; }],
    ["oversize marker", (r) => { r.remeasures[0].attempts[0].line = "x".repeat(4097); }],
    ["multiline marker", (r) => { r.remeasures[0].attempts[0].line = "first\nsecond"; }],
    ["foreign checkout", (r) => { r.checkout = "c".repeat(40); }],
    ["foreign PR head", (r) => { r.prHead = "c".repeat(40); }],
    ["foreign plan", (r) => { r.plan = "c".repeat(64); }],
    ["foreign CI run", (r) => { r.attempt = "999.1"; }],
  ]) {
    const changed = copy(); mutate(changed); f.write(1, changed);
    const actual = f.aggregate();
    assert.equal(actual.status, 1, label + ": " + actual.stdout + actual.stderr);
    assert.doesNotMatch(actual.stdout, /Preflight PASSED/, label);
  }
}));

test("actual legacy slice records remain usable with explicitly unrecorded measurement history", () => sliceFixture([3, 0], (f) => {
  for (const n of [1, 2]) { const record = f.read(n); delete record.remeasures; f.write(n, record); }
  const actual = f.aggregate();
  assert.equal(actual.status, 0, actual.stderr);
  assert.match(actual.stdout, /Legacy slice record\(s\) 1, 2 did not retain re-measurement history/);
  assert.match(actual.stdout, /first-attempt outcomes are not recorded/);
  assert.doesNotMatch(actual.stdout, /initially INCONCLUSIVE were re-measured once/);
}));

test("an unknown second terminal refuses and keeps the first inconclusive observation", () => withDir(async (dir) => {
  const f = fixtureStep(dir, "bench", [3]);
  const results = [await firstAttempt(f.step)];
  const out = await remeasureInconclusive({ results, steps: [f.step], run: async () => ({ status: null, error: "EIO", signal: null, combined: "OWN unknown terminal" }), log: () => {} });
  assert.equal(out.failed, "bench");
  assert.equal(out.failedExit, 1);
  assert.equal(results.length, 0);
  assert.deepEqual(out.remeasures[0].attempts.map((a) => [a.exit, a.signal, a.error]), [[3, null, null], [null, null, "EIO"]]);
}));

test("an unverified first terminal refuses before any re-measure command starts", () => withDir(async (dir) => {
  const f = fixtureStep(dir, "bench", [3]);
  const genuine = await firstAttempt(f.step);
  for (const damage of [(r) => { r.exit = 1; }, (r) => { r.exit = null; }, (r) => { r.signal = "SIGTERM"; }, (r) => { r.error = "EIO"; }]) {
    const row = { ...genuine }; damage(row); let calls = 0;
    await assert.rejects(remeasureInconclusive({ results: [row], steps: [f.step], run: async () => { calls++; return { status: 0, combined: "" }; }, log: () => {} }), /initial terminal/);
    assert.equal(calls, 0, "an unknown or failed initial attempt never grants a re-measure");
  }
}));

test("a new final-inconclusive record cannot omit its re-measure history", () => sliceFixture([3, 3], (f) => {
  const record = f.read(1); record.remeasures = []; f.write(1, record);
  const actual = f.aggregate();
  assert.equal(actual.status, 1);
  assert.match(actual.stderr, /missing re-measure history/);
  assert.doesNotMatch(actual.stdout, /Preflight PASSED/);
}));
