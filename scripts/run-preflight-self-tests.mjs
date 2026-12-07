// run-preflight-self-tests.mjs — every preflight `--self-test` step, judged exactly as preflight judges it.
//
//   node scripts/run-preflight-self-tests.mjs
//
// WHY: the GitLab merge-request pipeline runs neither preflight nor its gate self-tests, so a change
// that breaks a text-pinned self-test merges green (it happened). This runs the self-test half of
// preflight in the MR pipeline. The list comes from `preflight.mjs --list-steps`, never a copy, so a
// new step joins automatically. Each step is judged by classifyStep + expectFor (#132): exit 0
// without the step's pass line is a FAILURE.
//
// Unlike preflight it does not stop at the first failure: every step runs and every failure is named.
// Skips are named too, never silent: heavy and native-build steps (preflight's own skips off a full run),
// and a step whose self-skip env var is unset that prints SKIPPED. A reportOnly step's failure is
// printed and not fatal, as in preflight.
import { execFileSync, spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyStep, expectFor } from "./lib/preflight-verdict.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const steps = JSON.parse(execFileSync(process.execPath, ["scripts/preflight.mjs", "--list-steps"], { cwd: repo, encoding: "utf8", maxBuffer: 1e8 }))
  .filter((s) => Array.isArray(s.cmd) && s.cmd.includes("--self-test"));
// A walker that finds nothing is broken, not clean.
if (steps.length < 100) { console.error(`only ${steps.length} --self-test steps listed; expected 100+`); process.exit(1); }

// Steps whose subject only exists on the Mac host. Off macOS they are SKIPPED by name, never silently;
// preflight on the Mac still runs them.
const MAC_HOST_ONLY = new Map([
  ["scripts/mac/build-tick-stages.mjs", "macOS host wrapper; its lock-FD check (/dev/fd/9) holds only on the Mac host"],
]);
const failed = [], reported = [], skipped = [];
let passed = 0;
for (const s of steps) {
  if (process.platform !== "darwin" && MAC_HOST_ONLY.has(s.cmd[1])) { skipped.push(`${s.name} (${MAC_HOST_ONLY.get(s.cmd[1])})`); continue; }
  if (s.heavy || s.needsNativeBuild) { skipped.push(`${s.name} (${s.heavy ? "heavy" : "native build"})`); continue; }
  const t0 = Date.now();
  const r = spawnSync(s.cmd[0] === "node" ? process.execPath : s.cmd[0], s.cmd.slice(1), { cwd: repo, encoding: "utf8", maxBuffer: 1e8, timeout: 20 * 60_000 }); // loop-state took 579s in the VM; preflight itself has no per-step cap
  const combined = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  const envSet = Boolean(s.selfSkipsWithout && process.env[s.selfSkipsWithout]);
  const { verdict, reason } = classifyStep({ status: r.status, combined, selfSkipsWithout: s.selfSkipsWithout, envSet, expect: expectFor(s.cmd) });
  const took = `${((Date.now() - t0) / 1000).toFixed(1)}s`;
  if (verdict === "skipped-env") { skipped.push(`${s.name} (needs ${s.selfSkipsWithout})`); continue; }
  if (verdict !== "failed") { passed++; console.log(`  ✓ ${s.name} (${took})`); continue; }
  const why = r.error ? r.error.code ?? r.error.message : reason ?? `exit ${r.status}`;
  // Every failing assertion line, then the tail: a 15-line tail alone cut the failing lines off (!89's first run).
  const lines = combined.trimEnd().split("\n");
  const failing = lines.filter((l) => /\bFAIL|✗|^\s*not ok\b/.test(l)).slice(0, 60);
  const row = `${s.name} — ${why}\n${failing.join("\n")}\n  … last lines:\n${lines.slice(-15).join("\n")}`;
  (s.reportOnly ? reported : failed).push(row);
  console.log(`  ${s.reportOnly ? "!" : "✗"} ${s.name} — ${why} (${took})`);
}

for (const row of skipped) console.log(`  SKIPPED: ${row}`);
for (const row of reported) console.log(`\n── REPORTED (not fatal): ${row}`);
for (const row of failed) console.log(`\n── FAILED: ${row}`);
console.log(`\npreflight self-tests: ${passed} passed, ${failed.length} failed, ${reported.length} reported, ${skipped.length} skipped (of ${steps.length})`);
process.exit(failed.length ? 1 : 0);
