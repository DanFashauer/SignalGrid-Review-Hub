// The post-run re-measure of an INCONCLUSIVE preflight step (owner ruling on PR #2604 unchanged):
// a step that returned its declared `inconclusiveExit` is re-run ONCE, after every other step,
// with the identical command. Exit 0 then → ok (said so); the inconclusive code again → still
// inconclusive (preflight ends NOT PASSED, exit 3); any other code → FAILED. A clean failure on
// attempt 1 never reaches the re-measure. Fixture steps here are real child processes whose exit
// code is driven by a counter file, so the re-run is observed, not assumed.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { remeasureInconclusive } from "./preflight-remeasure.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** A step whose Nth invocation exits codes[N-1]; every invocation appends one line to <dir>/calls. */
function fixtureStep(dir, name, codes) {
  const counter = join(dir, `${name}.calls`);
  const script = `const fs=require("fs");const f=${JSON.stringify(counter)};fs.appendFileSync(f,"x\\n");const n=fs.readFileSync(f,"utf8").trim().split("\\n").length;const codes=${JSON.stringify(codes)};const c=codes[Math.min(n,codes.length)-1];if(c===3)console.log("INCONCLUSIVE — host-starved: P1 never measured clean (call "+n+")");if(c===1)console.log("FAILED — clean collapse (call "+n+")");process.exit(c);`;
  return { step: { name, cmd: [process.execPath, "-e", script], inconclusiveExit: 3 }, calls: () => (existsSync(counter) ? readFileSync(counter, "utf8").trim().split("\n").length : 0) };
}

const run = async (step) => {
  const [bin, ...args] = step.cmd;
  const r = spawnSync(bin, args, { encoding: "utf8" });
  return { status: r.status, combined: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};

/** What preflight's loop does on attempt 1: run it once and record the result row. */
async function firstAttempt(step) {
  const r = await run(step);
  if (r.status === step.inconclusiveExit) {
    const line = r.combined.split("\n").find((l) => l.startsWith("INCONCLUSIVE — "))?.trim() ?? `exit ${r.status}`;
    return { name: step.name, status: "inconclusive", line, exit: r.status };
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
