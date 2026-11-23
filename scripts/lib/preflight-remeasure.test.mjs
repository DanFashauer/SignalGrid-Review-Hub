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

// ── slice → aggregate (PR #2623 review): the receipt of attempt 1 must survive the machine-readable path ──────────
import { aggregate, expectedSequence, planOf, sliceRecord } from "./preflight-slice.mjs";
import { remeasureReceipts } from "./preflight-remeasure.mjs";

const SHA = "a".repeat(40);
/** Run a 2-slice preflight over fixture steps the way scripts/preflight.mjs does: each slice runs the steps it owns,
 *  re-measures its inconclusive ones once after the rest, and writes a record carrying the receipts. */
async function slicedRun(dir, benchCodes) {
  const bench = fixtureStep(dir, "bench", benchCodes);
  const others = ["a", "b", "c"].map((n) => { const f = fixtureStep(dir, n, [0]); delete f.step.inconclusiveExit; return f; });
  const steps = [bench.step, ...others.map((o) => o.step)];
  const plan = planOf(steps, dir);
  const records = [];
  for (const k of [1, 2]) {
    const results = [];
    for (const [index, role] of expectedSequence(plan, { index: k, count: 2 })) {
      assert.equal(role, "owned");
      results.push(await firstAttempt(steps[index]));
    }
    const out = await remeasureInconclusive({ results, steps, run, log: () => {} });
    const indexOf = (name) => steps.findIndex((s) => s.name === name);
    const rows = results.map((r) => [indexOf(r.name), "owned", r.status, r.status === "inconclusive" ? r.exit : 0]);
    if (out.failed) rows.push([indexOf(out.failed), "owned", "failed", out.failedExit]);
    rows.sort((x, y) => x[0] - y[0]);
    const failedRemeasure = out.failed ? { name: out.failed, remeasure: out.failedRemeasure } : null;
    records.push(sliceRecord({ slice: { index: k, count: 2 }, checkout: SHA, prHead: null, attempt: null, plan, steps: rows, remeasured: remeasureReceipts(results, indexOf, failedRemeasure) }));
  }
  return { plan, records, bench };
}
const judge = (plan, records) => aggregate({ records, plan, count: 2, checkout: SHA, prHead: null, attempt: null, jobResult: null });

test("slice/aggregate 3→0: aggregate passes AND carries the original inconclusive receipt (never a bare ok)", () => withDir(async (dir) => {
  const { plan, records, bench } = await slicedRun(dir, [3, 0]);
  assert.equal(bench.calls(), 2);
  const owner = records.find((r) => r.remeasured);
  assert.ok(owner, "the slice that owned the bench writes a remeasured receipt");
  assert.deepEqual(owner.remeasured[0].attempts.map((a) => a.exit), [3, 0]);
  assert.match(owner.remeasured[0].attempts[0].line, /^INCONCLUSIVE — host-starved: P1 never measured clean \(call 1\)$/, "attempt 1 is kept verbatim");
  const v = judge(plan, records);
  assert.equal(v.ok, true, JSON.stringify(v.problems));
  assert.equal(v.counts.ok, 4);
  assert.equal(v.remeasured.length, 1);
  assert.equal(v.remeasured[0].name, "bench");
  assert.deepEqual(v.remeasured[0].attempts.map((a) => a.exit), [3, 0]);
}));

test("slice/aggregate 3→3: still inconclusive in the aggregate, both attempts carried", () => withDir(async (dir) => {
  const { plan, records } = await slicedRun(dir, [3, 3]);
  const v = judge(plan, records);
  assert.equal(v.ok, true, JSON.stringify(v.problems));
  assert.equal(v.counts.inconclusive, 1);
  assert.deepEqual(v.remeasured[0].attempts.map((a) => a.exit), [3, 3]);
}));

test("slice/aggregate 3→1: the aggregate FAILS, and the receipt still records both attempts", () => withDir(async (dir) => {
  const { plan, records } = await slicedRun(dir, [3, 1]);
  const owner = records.find((r) => r.remeasured);
  assert.deepEqual(owner.remeasured[0].attempts.map((a) => a.exit), [3, 1]);
  const v = judge(plan, records);
  assert.equal(v.ok, false);
  assert.ok(v.problems.some((p) => /bench\) FAILED \(exit 1\)/.test(p)), JSON.stringify(v.problems));
}));

test("forged or malformed receipts are refused by the aggregate", () => withDir(async (dir) => {
  const { plan, records } = await slicedRun(dir, [3, 0]);
  const k = records.findIndex((r) => r.remeasured);
  const other = records.findIndex((r) => !r.remeasured);
  const withReceipt = (mutate) => records.map((r, i) => (i === k ? mutate(structuredClone(r)) : r));
  const refused = (recs, re) => { const v = judge(plan, recs); assert.equal(v.ok, false); assert.ok(v.problems.some((p) => re.test(p)), JSON.stringify(v.problems)); };
  refused(withReceipt((r) => { r.remeasured[0].attempts[0].exit = 0; return r; }), /only an inconclusive is re-run/);
  refused(withReceipt((r) => { r.remeasured[0].attempts[1].exit = 3; return r; }), /does not match the row/);
  refused(withReceipt((r) => { r.remeasured[0].attempts.pop(); return r; }), /not exactly two attempts/);
  refused(withReceipt((r) => { r.remeasured.push(structuredClone(r.remeasured[0])); return r; }), /two re-measure receipts/);
  refused(withReceipt((r) => { r.remeasured = []; return r; }), /malformed re-measure list/);
  // a receipt on an ordinary step (no inconclusiveExit), and one for a step another slice owns
  const ordinary = records[other].steps[0][0];
  refused(records.map((r, i) => (i === other ? { ...structuredClone(r), remeasured: [{ index: ordinary, attempts: [{ exit: 3, line: "x" }, { exit: 0, line: "y" }] }] } : r)), /does not declare inconclusiveExit/);
  refused(records.map((r, i) => (i === other ? { ...structuredClone(r), remeasured: structuredClone(records[k].remeasured) } : r)), /does not own/);
}));

test("preflight.mjs writes the receipts into the slice record and the aggregate prints them", () => {
  const src = readFileSync(join(repo, "scripts/preflight.mjs"), "utf8");
  assert.match(src, /sliceRecord\(\{[^\n]*remeasured: remeasureReceipts\(results, \(name\) => indexOf\.get\(name\), failedRemeasure\) \}\)/);
  assert.match(src, /const passedOnRemeasure = verdict\.remeasured\.filter\(\(r\) => r\.attempts\[1\]\.exit === 0\);/);
  assert.match(src, /const receipt = verdict\.remeasured\.find\(\(r\) => r\.name === name\);/);
});
