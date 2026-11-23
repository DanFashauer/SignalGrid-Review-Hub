#!/usr/bin/env node
// Blocking scope — a gate whose verdict is another lane's clock or the host's load must not
// block an unrelated pull request, and must still block SOMEWHERE (gate audit 2026-11-23,
// docs/agent/GATE_AUDIT_2026-11-23.md). Three demotions were made there; this gate holds each
// from both sides so neither the loop (fatal on every PR) nor the silence (fatal nowhere) returns:
//
//   1. raised hands: preflight runs `--check --warn` (stalls REPORTED via its `surface`) AND
//      raised-hands.yml runs the strict `--check` (no --warn) on its schedule and mainline push.
//   2. CI liveness: check-ci-liveness.mjs's darkSweepBlocks() is false on pull_request and true
//      on push/schedule/unknown (its own --self-test drives that; this gate requires the call).
//   3. the throughput bench: `--host-starved=report` is passed where it runs on a shared host, and
//      the bench itself still FAILS a clean collapse under that flag and REPORTS (exit 0) a
//      persistently starved slot — both driven for real here with the bench's own --inject modes.
//
//   node scripts/check-blocking-scope.mjs              # static wiring + two short bench runs (~15 s)
//   node scripts/check-blocking-scope.mjs --static     # wiring only (no bench run)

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

console.log("Blocking scope — clock- and host-dependent gates block only on mainline/schedule\n");

// 1. raised hands
const preflight = read("scripts/preflight.mjs");
const rhStep = preflight.split("\n").find((l) => l.includes('"scripts/raised-hands.mjs", "--check"'));
if (rhStep && /"--warn"/.test(rhStep) && /surface:/.test(rhStep)) ok("preflight runs raised-hands --check --warn with a surface (stalls REPORTED, not passed)");
else fail("preflight's raised-hands --check step must carry \"--warn\" and a `surface` (a stall is another lane's clock)");
const rhYml = stripComments(read(".github/workflows/raised-hands.yml"));
const strict = [...rhYml.matchAll(/node scripts\/raised-hands\.mjs --check([^\n]*)/g)].filter((m) => !/--warn/.test(m[1]));
if (strict.length > 0 && /schedule:/.test(rhYml) && /branches:\s*\[SignalGrid_Alpha\]/.test(rhYml)) ok("raised-hands.yml runs the strict --check (fatal) on its schedule and mainline push");
else fail("raised-hands.yml must run `node scripts/raised-hands.mjs --check` WITHOUT --warn, on schedule and on push to SignalGrid_Alpha — otherwise a stall blocks nothing");

// 2. CI liveness
const live = read("scripts/check-ci-liveness.mjs");
if (/export function darkSweepBlocks\(/.test(live) && /darkSweepBlocks\(process\.env\)/.test(live)) ok("check-ci-liveness.mjs scopes its clock verdicts with darkSweepBlocks(process.env)");
else fail("check-ci-liveness.mjs must export darkSweepBlocks and apply it to process.env");

// 3. throughput bench wiring
const ci = stripComments(read(".github/workflows/review-hub-ci.yml"));
const benchCi = [...ci.matchAll(/bench:decision-throughput[^\n]*/g)].map((m) => m[0]);
const benchPf = preflight.split("\n").filter((l) => l.includes('"bench:decision-throughput"'));
if (benchCi.length > 0 && benchCi.every((l) => l.includes("--host-starved=report"))) ok("CI passes --host-starved=report to every throughput bench run (hosted runners are shared)");
else fail("review-hub-ci.yml must pass --host-starved=report to the throughput bench");
if (benchPf.length > 0 && benchPf.every((l) => l.includes('"--host-starved=report"'))) ok("preflight passes --host-starved=report to the throughput bench");
else fail("preflight must pass --host-starved=report to the throughput bench");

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
