#!/usr/bin/env node
// Blocking scope — a gate whose verdict is another lane's clock or the host's load must not
// block an unrelated pull request, and must still block SOMEWHERE (gate audit 2026-11-23,
// docs/agent/GATE_AUDIT_2026-11-23.md). Three demotions were made there; this gate holds each
// from both sides so neither the loop (fatal on every PR) nor the silence (fatal nowhere) returns:
//
//   1. raised hands: preflight runs `--check --warn` (stalls REPORTED via its `surface`) AND
//      raised-hands.yml runs the strict `--check --github` (no --warn) on its schedule and mainline push.
//      raised-hands.yml also runs check-scheduled-routines.mjs on its schedule (a silent job is red hourly).
//   2. CI liveness and scheduled routines: both route their clock verdicts through
//      scripts/lib/clock-gate-scope.mjs (false on pull_request, true on push/schedule/unknown;
//      their own --self-tests drive that; this gate requires the calls).
//   3. the throughput bench: `--host-starved=report` is passed where it runs on a shared host, and the
//      report-or-fail decision is the pure starvedDisposition(), which the bench self-tests with fixed
//      inputs (a clean collapse stays judged). No timing outcome is asserted here: a real run depends on
//      the host, which is the flakiness this gate removes (PR #2604 review).
//
//   node scripts/check-blocking-scope.mjs              # static wiring + the bench's deterministic self-test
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
export function auditWiring({ preflight, rhYml, live, ci, routines, bench }) {
  const out = [];
  const check = (cond, okMsg, failMsg) => out.push(cond ? { ok: true, msg: okMsg } : { ok: false, msg: failMsg });
  const rhStep = preflight.split("\n").find((l) => l.includes('"scripts/raised-hands.mjs", "--check"'));
  check(Boolean(rhStep && /"--warn"/.test(rhStep) && /surface:/.test(rhStep)),
    "preflight runs raised-hands --check --warn with a surface (stalls REPORTED, not passed)",
    "preflight's raised-hands --check step must carry \"--warn\" and a `surface` (a stall is another lane's clock)");
  const rh = stripComments(rhYml);
  const strict = [...rh.matchAll(/node scripts\/raised-hands\.mjs --check([^\n]*)/g)].filter((m) => !/--warn/.test(m[1]));
  check(strict.some((m) => /(?:^|\s)--github(?:\s|$)/.test(m[1])) && /schedule:/.test(rh) && /branches:\s*\[SignalGrid_Alpha\]/.test(rh),
    "raised-hands.yml runs the strict --check --github (fatal) on its schedule and mainline push",
    "raised-hands.yml must run `node scripts/raised-hands.mjs --check --github` WITHOUT --warn, on schedule and on push to SignalGrid_Alpha — otherwise a stall blocks nothing");
  // One step block, so the event guard and the command cannot be borrowed from two different steps (#1564).
  const silence = rh.split(/^ {6}- /m).find((b) => /^ +run: node scripts\/check-scheduled-routines\.mjs(?: > "\$RUNNER_TEMP\/routines\.txt" 2>&1)? *$/m.test(b));
  check(Boolean(silence) && /^ +if: \$\{\{ !cancelled\(\) && github\.event_name == 'schedule' \}\} *$/m.test(silence) && !/continue-on-error/.test(silence),
    "raised-hands.yml runs check-scheduled-routines.mjs on its schedule (a silent job is red hourly)",
    "raised-hands.yml needs a step, guarded by `!cancelled() && github.event_name == 'schedule'`, that runs `node scripts/check-scheduled-routines.mjs` with its exit code kept");
  // The comment step is the only thing that reaches a person, so it is held the same way (#1564).
  const alarm = rh.split(/^ {6}- /m).find((b) => /^ +const \{ red \} = await runAlarm\(\{ github, context, outcome: process\.env\.ROUTINES_OUTCOME, output \}\);$/m.test(b));
  check(Boolean(alarm) && /^ +if: \$\{\{ !cancelled\(\) && github\.event_name == 'schedule' \}\} *$/m.test(alarm) && /^ +if \(red\) core\.setFailed\(/m.test(alarm) && !/continue-on-error/.test(alarm),
    "raised-hands.yml comments when the owner's machine falls silent, and stays red for any other failure",
    "raised-hands.yml needs a step, guarded by `!cancelled() && github.event_name == 'schedule'`, that awaits runAlarm and calls core.setFailed when it says red");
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
  check(/export function starvedDisposition\(/.test(bench) && /starvedDisposition\(verdict\.reason, hostStarvedMode\) === "report"/.test(bench) && /\.\.\.starvedDispositionSelfTest\(\)/.test(bench),
    "the bench decides report-vs-fail with starvedDisposition() and self-tests it before every measurement",
    "throughput-bench.ts must decide host-starved report/fail via starvedDisposition(verdict.reason, hostStarvedMode) and include starvedDispositionSelfTest() in its self-tests");
  const benchStep = preflight.slice(preflight.indexOf('name: "Decision-throughput saturation gate (bench)"'), preflight.indexOf('name: "Decision-throughput saturation gate (bench)"') + 1200);
  check(/inconclusiveExit: 3,/.test(benchStep) && !/surface:/.test(benchStep.split("},")[0]) && /process\.exitCode = 3;/.test(bench)
      && /Preflight NOT PASSED — \$\{inconclusive\.length\} step\(s\) INCONCLUSIVE/.test(preflight) && /process\.exit\(3\);/.test(preflight),
    "an inconclusive bench exits 3 and preflight ends NOT PASSED with exit 3 — never a pass DR-037 could count (owner ruling 2026-11-23)",
    "the bench's report mode must exit 3, its preflight step must declare inconclusiveExit: 3 (no surface), and preflight must end NOT PASSED with exit 3 on an inconclusive step");
  check(/import \{ remeasureInconclusive \} from "\.\/lib\/preflight-remeasure\.mjs";/.test(preflight) && /if \(!failed && results\.some\(\(r\) => r\.status === "inconclusive"\)\) \{\n  const again = await remeasureInconclusive\(\{ results, steps: STEPS, run: runStep,/.test(preflight)
      && preflight.indexOf("await remeasureInconclusive(") > preflight.indexOf("for (const step of STEPS) {") && preflight.indexOf("await remeasureInconclusive(") < preflight.indexOf("── preflight summary ──"),
    "preflight re-measures an INCONCLUSIVE step once, after every other step, with the identical runner (exit 0 → ok, 3 again → NOT PASSED exit 3, else FAILED)",
    "preflight must call remeasureInconclusive({ results, steps: STEPS, run: runStep, … }) after its step loop and before the summary, only when nothing failed");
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
  bench: read("scripts/src/throughput-bench.ts"),
});

if (process.argv.includes("--self-test")) {
  // Controls: the real tree is clean, and each planted mutant fails exactly the clause it breaks.
  const real = texts();
  const bad = (t) => auditWiring(t).filter((f) => !f.ok).length;
  const cases = [
    ["control: the real tree has no finding", bad(real) === 0],
    ["planted: preflight raised-hands without --warn fails", bad({ ...real, preflight: real.preflight.replace('"--check", "--warn"]', '"--check"]') }) === 1],
    ["planted: raised-hands.yml strict --check turned --warn fails (fatal nowhere)", bad({ ...real, rhYml: real.rhYml.replace(/(run: node scripts\/raised-hands\.mjs --check --github)\s*$/m, "$1 --warn") }) === 1],
    ["planted: raised-hands.yml strict --check only in a comment fails", bad({ ...real, rhYml: real.rhYml.replace(/(run: node scripts\/raised-hands\.mjs --check --github)\s*$/m, "# $1") }) === 1],
    ["planted: strict gate excluding GitHub checks fails", bad({ ...real, rhYml: real.rhYml.replace("--check --github", "--check") }) === 1],
    ["planted: raised-hands.yml without the scheduled-routines step fails", bad({ ...real, rhYml: real.rhYml.replace(/^ +run: node scripts\/check-scheduled-routines\.mjs.*\n/m, "") }) === 1],
    ["planted: raised-hands.yml scheduled-routines step only in a comment fails", bad({ ...real, rhYml: real.rhYml.replace(/(run: node scripts\/check-scheduled-routines\.mjs)/, "# $1") }) === 1],
    ["planted: raised-hands.yml without the runAlarm line fails", bad({ ...real, rhYml: real.rhYml.replace(/^.*await runAlarm\(.*\n/m, "") }) === 1],
    ["planted: raised-hands.yml runAlarm only in a comment fails", bad({ ...real, rhYml: real.rhYml.replace("const { red } = await runAlarm", "// const { red } = await runAlarm") }) === 1],
    ["planted: raised-hands.yml that ignores the red answer fails", bad({ ...real, rhYml: real.rhYml.replace("if (red) core.setFailed", "if (red) core.warning") }) === 1],
    ["planted: ci-liveness without darkSweepBlocks(process.env) fails", bad({ ...real, live: real.live.replaceAll("darkSweepBlocks(process.env)", "false") }) === 1],
    ["planted: scheduled-routines main path without scopeClockFindings fails", bad({ ...real, routines: real.routines.replace("scopeClockFindings(auditScheduledRoutines(registry, heartbeats, rosterText), process.env)", "auditScheduledRoutines(registry, heartbeats, rosterText)") }) === 1],
    ["planted: bench deciding host-starved by a raw string compare (bypassing starvedDisposition) fails", bad({ ...real, bench: real.bench.replace('starvedDisposition(verdict.reason, hostStarvedMode) === "report"', 'verdict.reason === "host-starved"') }) === 1],
    ["planted: bench self-test list without the disposition cases fails", bad({ ...real, bench: real.bench.replace("...starvedDispositionSelfTest()", "...[]") }) === 1],
    ["planted: bench report mode exiting 0 fails (an inconclusive must never read as a pass)", bad({ ...real, bench: real.bench.replace("process.exitCode = 3;", "process.exitCode = 0;") }) === 1],
    ["planted: preflight bench step without inconclusiveExit fails", bad({ ...real, preflight: real.preflight.replace("    inconclusiveExit: 3,\n", "") }) === 1],
    ["planted: preflight without the post-run re-measure fails", bad({ ...real, preflight: real.preflight.replace("const again = await remeasureInconclusive(", "const again = await Promise.resolve(") }) === 1],
    ["planted: preflight re-measuring with a different runner than the loop fails", bad({ ...real, preflight: real.preflight.replace("run: runStep,", "run: otherRunner,") }) === 1],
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

// 3b. the bench's report mode, proved WITHOUT a timing outcome (PR #2604 review: a real run's result depends on
// the host, which is the flakiness this gate exists to remove). The decision is starvedDisposition(), a pure
// function the bench self-tests on every run before it measures anything; here we require that self-test to be
// wired, to cover the clean-collapse case, and to pass — all deterministic.
if (!process.argv.includes("--static")) {
  const r = spawnSync("pnpm", ["--filter", "@workspace/scripts", "exec", "tsx", "./src/throughput-bench.ts", "--self-test"], { cwd: repo, encoding: "utf8", timeout: 240_000 });
  const out = `${r.stdout}${r.stderr}`;
  if (r.status === 0 && /host-starved disposition \(report mode reports only host-starved; a clean collapse stays judged\)/.test(out)) ok("the bench self-test passes, including the host-starved disposition (report mode never swallows a clean collapse)");
  else fail(`the throughput bench --self-test must pass and include the host-starved disposition cases (exit ${r.status})\n${out.split("\n").slice(-6).join("\n")}`);
}

if (failures.length > 0) {
  console.error(`\nBlocking-scope gate FAILED — ${failures.length} problem(s).`);
  process.exit(1);
}
console.log("\nBlocking-scope gate passed — clock- and host-dependent verdicts are reported on PRs and still block on mainline/schedule.");
