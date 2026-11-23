#!/usr/bin/env node
// Blocking scope — a gate whose verdict is another lane's clock or the host's load must not
// block an unrelated pull request, and must still block SOMEWHERE (gate audit 2026-11-23,
// docs/agent/GATE_AUDIT_2026-11-23.md). Three demotions were made there; this gate holds each
// from both sides so neither the loop (fatal on every PR) nor the silence (fatal nowhere) returns:
//
//   1. raised hands: preflight runs `--check --warn` (stalls REPORTED via its `surface`) AND
//      raised-hands.yml runs the strict `--check` (no --warn) on its schedule and mainline push.
//   2. CI liveness and scheduled routines: both route their clock verdicts through
//      scripts/lib/clock-gate-scope.mjs (false on pull_request, true on push/schedule/unknown;
//      their own --self-tests drive that; this gate requires the calls).
//   3. the throughput bench: `--host-starved=report` is passed where it runs on a shared host, and
//      the bench itself still FAILS a clean collapse under that flag and REPORTS (exit 0) a
//      persistently starved slot — both driven for real here with the bench's own --inject modes.
//
//   node scripts/check-blocking-scope.mjs              # static wiring + two short bench runs (~15 s)
//   node scripts/check-blocking-scope.mjs --static     # wiring only (no bench run)
//   node scripts/check-blocking-scope.mjs --self-test  # planted mutants of each wiring clause must fail

import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(resolve(repo, p), "utf8");
const failures = [];
const ok = (msg) => console.log(`  ✓ ${msg}`);
const fail = (msg) => { failures.push(msg); console.error(`  ✗ ${msg}`); };
const stripComments = (yaml) => yaml.split("\n").map((l) => l.replace(/(^|\s)#.*$/, "")).join("\n");

/** Pure: the wiring findings for the four texts. Returns [{ ok, msg }]. Driven by --self-test with planted mutants. */
export function auditWiring({ preflight, rhYml, live, ci, routines }) {
  const out = [];
  const check = (cond, okMsg, failMsg) => out.push(cond ? { ok: true, msg: okMsg } : { ok: false, msg: failMsg });
  const rhStep = preflight.split("\n").find((l) => l.includes('"scripts/raised-hands.mjs", "--check"'));
  check(Boolean(rhStep && /"--warn"/.test(rhStep) && /surface:/.test(rhStep)),
    "preflight runs raised-hands --check --warn with a surface (stalls REPORTED, not passed)",
    "preflight's raised-hands --check step must carry \"--warn\" and a `surface` (a stall is another lane's clock)");
  const rh = stripComments(rhYml);
  const strict = [...rh.matchAll(/node scripts\/raised-hands\.mjs --check([^\n]*)/g)].filter((m) => !/--warn/.test(m[1]));
  check(strict.length > 0 && /schedule:/.test(rh) && /branches:\s*\[SignalGrid_Alpha\]/.test(rh),
    "raised-hands.yml runs the strict --check (fatal) on its schedule and mainline push",
    "raised-hands.yml must run `node scripts/raised-hands.mjs --check` WITHOUT --warn, on schedule and on push to SignalGrid_Alpha — otherwise a stall blocks nothing");
  check(/export function darkSweepBlocks\(/.test(live) && /darkSweepBlocks\(process\.env\)/.test(live),
    "check-ci-liveness.mjs scopes its clock verdicts with darkSweepBlocks(process.env)",
    "check-ci-liveness.mjs must export darkSweepBlocks and apply it to process.env");
  check(/export function scopeClockFindings\(/.test(routines) && /scopeClockFindings\(auditScheduledRoutines\([^)]*\), process\.env\)/.test(routines),
    "check-scheduled-routines.mjs scopes its clock-only bounds with scopeClockFindings(…, process.env)",
    "check-scheduled-routines.mjs must apply scopeClockFindings(auditScheduledRoutines(…), process.env) in its main path");
  const benchCi = [...stripComments(ci).matchAll(/bench:decision-throughput[^\n]*/g)].map((m) => m[0]);
  check(benchCi.length > 0 && benchCi.every((l) => l.includes("--host-starved=report")),
    "CI passes --host-starved=report to every throughput bench run (hosted runners are shared)",
    "review-hub-ci.yml must pass --host-starved=report to the throughput bench");
  const benchPf = preflight.split("\n").filter((l) => l.includes('"bench:decision-throughput"'));
  check(benchPf.length > 0 && benchPf.every((l) => l.includes('"--host-starved=report"')),
    "preflight passes --host-starved=report to the throughput bench",
    "preflight must pass --host-starved=report to the throughput bench");
  return out;
}

const texts = () => ({
  preflight: read("scripts/preflight.mjs"),
  rhYml: read(".github/workflows/raised-hands.yml"),
  live: read("scripts/check-ci-liveness.mjs"),
  ci: read(".github/workflows/review-hub-ci.yml"),
  routines: read("scripts/check-scheduled-routines.mjs"),
});

if (process.argv.includes("--self-test")) {
  // Controls: the real tree is clean, and each planted mutant fails exactly the clause it breaks.
  const real = texts();
  const bad = (t) => auditWiring(t).filter((f) => !f.ok).length;
  const cases = [
    ["control: the real tree has no finding", bad(real) === 0],
    ["planted: preflight raised-hands without --warn fails", bad({ ...real, preflight: real.preflight.replace('"--check", "--warn"]', '"--check"]') }) === 1],
    ["planted: raised-hands.yml strict --check turned --warn fails (fatal nowhere)", bad({ ...real, rhYml: real.rhYml.replace(/(run: node scripts\/raised-hands\.mjs --check)\s*$/m, "$1 --warn") }) === 1],
    ["planted: raised-hands.yml strict --check only in a comment fails", bad({ ...real, rhYml: real.rhYml.replace(/(run: node scripts\/raised-hands\.mjs --check)\s*$/m, "# $1") }) === 1],
    ["planted: ci-liveness without darkSweepBlocks(process.env) fails", bad({ ...real, live: real.live.replaceAll("darkSweepBlocks(process.env)", "false") }) === 1],
    ["planted: scheduled-routines main path without scopeClockFindings fails", bad({ ...real, routines: real.routines.replace("scopeClockFindings(auditScheduledRoutines(registry, heartbeats, rosterText), process.env)", "auditScheduledRoutines(registry, heartbeats, rosterText)") }) === 1],
    ["planted: CI bench without --host-starved=report fails", bad({ ...real, ci: real.ci.replace("--seconds=2 --host-starved=report", "--seconds=2") }) === 1],
    ["planted: preflight bench without --host-starved=report fails", bad({ ...real, preflight: real.preflight.replace(', "--host-starved=report"]', "]") }) === 1],
  ];
  for (const [name, held] of cases) console.log(`  ${held ? "ok" : "FAIL"} — self-test: ${name}`);
  const failed = cases.filter(([, held]) => !held).length;
  console.log(failed ? `\nself-test FAILED (${cases.length - failed}/${cases.length})` : `\nself-test passed (${cases.length}/${cases.length})`);
  process.exit(failed ? 1 : 0);
}

console.log("Blocking scope — clock- and host-dependent gates block only on mainline/schedule\n");
for (const f of auditWiring(texts())) (f.ok ? ok : fail)(f.msg);

// 3b. the bench's behaviour under the flag, driven for real
if (!process.argv.includes("--static")) {
  const bench = (args) => spawnSync("pnpm", ["--filter", "@workspace/scripts", "exec", "tsx", "./src/throughput-bench.ts", "--seconds=0.5", "--pairs=1", "--workers=2", ...args], { cwd: repo, encoding: "utf8", timeout: 240_000 });
  const starved = bench(["--inject=host-stall-persistent:1", "--host-starved=report"]);
  const sOut = `${starved.stdout}${starved.stderr}`;
  if (starved.status === 0 && /^REPORTED — host-starved/m.test(sOut) && !/^PASS:/m.test(sOut)) ok("a persistently starved slot under --host-starved=report exits 0 as REPORTED, never PASS");
  else fail(`a persistently starved slot under --host-starved=report must exit 0 with a REPORTED line and no PASS (exit ${starved.status})\n${sOut.split("\n").slice(-6).join("\n")}`);
  const strictStarved = bench(["--inject=host-stall-persistent:1"]);
  if (strictStarved.status === 1) ok("…and without the flag the same run still FAILS (an isolated host keeps the strict verdict)");
  else fail(`a persistently starved slot WITHOUT --host-starved=report must exit 1 (exit ${strictStarved.status})`);
  const lock = bench(["--inject=lock", "--host-starved=report"]);
  const lOut = `${lock.stdout}${lock.stderr}`;
  if (lock.status === 1 && /FAIL: no parallel gain/.test(lOut)) ok("a clean collapse (a shared lock) still FAILS under --host-starved=report");
  else fail(`a clean collapse must still fail under --host-starved=report (exit ${lock.status})\n${lOut.split("\n").slice(-6).join("\n")}`);
}

if (failures.length > 0) {
  console.error(`\nBlocking-scope gate FAILED — ${failures.length} problem(s).`);
  process.exit(1);
}
console.log("\nBlocking-scope gate passed — clock- and host-dependent verdicts are reported on PRs and still block on mainline/schedule.");
