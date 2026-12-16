// run-preflight-self-tests.mjs — every preflight `--self-test` step, judged exactly as preflight judges it.
//
//   node scripts/run-preflight-self-tests.mjs
//   node scripts/run-preflight-self-tests.mjs --changed-since <ref>
//
// WHY: the GitLab merge-request pipeline runs neither preflight nor its gate self-tests, so a change
// that breaks a text-pinned self-test merges green (it happened). This runs the self-test half of
// preflight in the MR pipeline. The list comes from `preflight.mjs --list-steps`, never a copy, so a
// new step joins automatically. Each step is judged by classifyStep + expectFor (#132): exit 0
// without the step's pass line is a FAILURE.
//
// Unlike preflight it does not stop at the first failure: every step runs and every failure is named.
// Skips are named too, never silent: heavy and native-build steps (preflight's own skips off a full run),
// a step whose self-skip env var is unset that prints SKIPPED, and (#186) a step that needs a web-build native
// binary this platform's install lacks, with that reason. A reportOnly step's failure is
// printed and not fatal, as in preflight.
import { execFileSync, spawn } from "node:child_process";
import { cpus } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyStep, expectFor, nativeSkipReason } from "./lib/preflight-verdict.mjs";
import { nativeBuildExclusion } from "./lib/platform-native-build.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== "--changed-since"
  || !args[1] || args[1].startsWith("-") || /[\x00-\x20\x7f]/.test(args[1]))) {
  console.error("usage: node scripts/run-preflight-self-tests.mjs [--changed-since <ref>]");
  process.exit(2);
}
const changedSince = args.length ? args[1] : null;
const listFlag = changedSince ? "--list" : "--list-steps";
// --list-steps may print an "ℹ native web build unavailable on <platform>" notice before the JSON line (it does on
// linux-arm64, where the job VM now runs). The step list is the last line that starts with "[", as
// scripts/mac/local-brain/test/support/derive-executed.mjs parseStepListing reads it.
const listing = execFileSync(process.execPath,
  ["scripts/preflight.mjs", listFlag, ...(changedSince ? ["--changed-since", changedSince] : [])],
  { cwd: repo, encoding: "utf8", maxBuffer: 1e8, ...(changedSince ? { stdio: ["ignore", "pipe", "inherit"] } : {}) });
const stepLine = listing.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("[")).pop();
if (stepLine === undefined) { console.error(`preflight ${listFlag} printed no step list`); process.exit(1); }
if (changedSince) for (const line of listing.split("\n").filter((line) => line.trim() && line.trim() !== stepLine)) console.log(line);
const steps = JSON.parse(stepLine)
  .filter((s) => Array.isArray(s.cmd) && s.cmd.includes("--self-test"));
// A walker that finds nothing is broken, not clean.
if (steps.length < 100) { console.error(`only ${steps.length} --self-test steps listed; expected 100+`); process.exit(1); }

// Steps whose subject only exists on the Mac host. Off macOS they are SKIPPED by name, never silently;
// preflight on the Mac still runs them.
const MAC_HOST_ONLY = new Map([
  ["scripts/mac/build-tick-stages.mjs", "macOS host wrapper; its lock-FD check (/dev/fd/9) holds only on the Mac host"],
]);
// Steps that need a web-build native binary this platform's install lacks (#186: @esbuild/linux-arm64 on the
// linux-arm64 job VM). Derived as preflight derives it, from pnpm-workspace.yaml plus what resolves; SKIPPED with the
// reason, never a pass. On linux-x64 nothing is excluded and nothing is skipped.
const nativeExclusion = nativeBuildExclusion(repo);
const failed = [], reported = [], skipped = [];
let passed = 0;

// Steps run JOBS at a time (default: CPU count, at most 4). Serially the job took ~31 min of every MR's
// ~45 on the single Mac runner, so merges queued behind it. Each step is its own process, as before;
// only the waiting overlaps. The slowest known step starts first so it is not the tail.
const JOBS = Math.max(1, Number(process.env.SELF_TEST_JOBS) || Math.min(4, cpus().length));
const SLOW_FIRST = ["scripts/loop-state.mjs", "scripts/check-scratch-git-hygiene.mjs"];
const queue = steps.filter((s) => {
  if (changedSince && s.skipReason) { skipped.push(`${s.name} — ${s.skipReason}`); return false; }
  if (process.platform !== "darwin" && MAC_HOST_ONLY.has(s.cmd[1])) { skipped.push(`${s.name} (${MAC_HOST_ONLY.get(s.cmd[1])})`); return false; }
  const native = nativeSkipReason(s.cmd, nativeExclusion);
  if (native) { skipped.push(`${s.name} (${native})`); return false; }
  if (s.heavy || s.needsNativeBuild) { skipped.push(`${s.name} (${s.heavy ? "heavy" : "native build"})`); return false; }
  return true;
}).sort((a, b) => SLOW_FIRST.includes(b.cmd[1]) - SLOW_FIRST.includes(a.cmd[1]));

// spawnSync's result shape, asynchronously: { status, error, stdout, stderr }.
function run(cmd) {
  return new Promise((done) => {
    const out = [], err = [];
    let error;
    const child = spawn(cmd[0] === "node" ? process.execPath : cmd[0], cmd.slice(1), { cwd: repo, stdio: ["ignore", "pipe", "pipe"] }); // stdin at EOF, as spawnSync gave
    // loop-state took 579s in the VM; preflight itself has no per-step cap.
    const timer = setTimeout(() => { error = Object.assign(new Error("timed out"), { code: "ETIMEDOUT" }); child.kill("SIGKILL"); }, 20 * 60_000);
    child.stdout.on("data", (d) => out.push(d));
    child.stderr.on("data", (d) => err.push(d));
    child.on("error", (e) => { error = e; });
    child.on("close", (status) => { clearTimeout(timer); done({ status: error ? null : status, error, stdout: Buffer.concat(out).toString(), stderr: Buffer.concat(err).toString() }); });
  });
}

// A step that fails in the parallel pass is not judged yet: it is re-run once, alone, after the pass, and
// only that clean run decides. VM contention at 4 at a time failed two steps that pass alone (job
// 18744806576). A pass on retry is printed as such, so flakiness stays visible; a real failure fails twice.
const retry = [], passedOnRetry = [];
async function judge(s, firstPass = true) {
  const t0 = Date.now();
  const r = await run(s.cmd);
  const combined = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  const envSet = Boolean(s.selfSkipsWithout && process.env[s.selfSkipsWithout]);
  const { verdict, reason } = classifyStep({ status: r.status, combined, selfSkipsWithout: s.selfSkipsWithout, envSet, expect: expectFor(s.cmd) });
  const took = `${((Date.now() - t0) / 1000).toFixed(1)}s`;
  if (verdict === "skipped-env") { skipped.push(`${s.name} (needs ${s.selfSkipsWithout})`); return; }
  if (verdict !== "failed") {
    passed++;
    if (!firstPass) passedOnRetry.push(s.name);
    console.log(`  ✓ ${s.name} (${took}${firstPass ? "" : ", passed on serial retry"})`);
    return;
  }
  const why = r.error ? r.error.code ?? r.error.message : reason ?? `exit ${r.status}`;
  if (firstPass) { retry.push(s); console.log(`  ~ ${s.name} — ${why} (${took}); re-run alone after the parallel pass`); return; }
  // Every failing assertion line, then the tail: a 15-line tail alone cut the failing lines off (!89's first run).
  const lines = combined.trimEnd().split("\n");
  const failing = lines.filter((l) => /\bFAIL|✗|^\s*not ok\b/.test(l)).slice(0, 60);
  const row = `${s.name} — ${why}\n${failing.join("\n")}\n  … last lines:\n${lines.slice(-15).join("\n")}`;
  (s.reportOnly ? reported : failed).push(row);
  console.log(`  ${s.reportOnly ? "!" : "✗"} ${s.name} — ${why} (${took})`);
}

const t0 = Date.now();
await Promise.all(Array.from({ length: JOBS }, async () => { while (queue.length) await judge(queue.shift()); }));
console.log(`\n${JOBS} at a time, ${((Date.now() - t0) / 60_000).toFixed(1)} min`);
if (retry.length) console.log(`\nre-running ${retry.length} step(s) alone:`);
for (const s of retry) await judge(s, false);

for (const name of passedOnRetry) console.log(`  PASSED ON SERIAL RETRY (failed in the parallel pass): ${name}`);
for (const row of skipped) console.log(`  SKIPPED: ${row}`);
for (const row of reported) console.log(`\n── REPORTED (not fatal): ${row}`);
for (const row of failed) console.log(`\n── FAILED: ${row}`);
console.log(`\npreflight self-tests: ${passed} passed, ${failed.length} failed, ${reported.length} reported, ${skipped.length} skipped (of ${steps.length})${passedOnRetry.length ? `; ${passedOnRetry.length} of the passes on serial retry` : ""}`);
process.exit(failed.length ? 1 : 0);
