#!/usr/bin/env node
// =============================================================================
// check-build-tick-host-gate.mjs — the Mac build tick never starts a local-model build on a host
// that host-health.mjs does not call fit.
//
// It lifts the REAL "1a'" block out of scripts/mac/build-tick.sh and runs it under bash, with
// REPO_ROOT pointed at a temp directory whose scripts/mac/host-health.mjs is a stub printing a
// chosen reading. No real host is read and nothing outside the temp directory is written.
//
//   node scripts/check-build-tick-host-gate.mjs              the cases against the real block
//   node scripts/check-build-tick-host-gate.mjs --self-test  the same, plus a mutant that must fail
// =============================================================================
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { scratchGitOk, scratchGitEnv } from "./lib/scratch-git.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const START = "# ── 1a'. is the host fit to run a local-model build?";
const END = "# Run a command under a wall-clock cap";

function block(source) {
  const a = source.indexOf(START), b = source.indexOf(END, a);
  if (a < 0 || b < 0) return null;
  return source.slice(a, b);
}

const stubOf = (line) => (line === null ? "process.exit(1);" : `console.log(${JSON.stringify(line)}); process.exit(${line === "host=ok" ? 0 : 3});`);

/**
 * Run the block. A real run (dry=false) must read host-health.mjs from the PINNED mainline commit, so the
 * temp REPO_ROOT is a git repo whose commit (passed as MAINLINE_SHA) holds a stub printing `line`
 * (null: it exits 1 and prints nothing). `checkout` is what the working tree holds instead, AFTER that
 * commit: "absent" deletes the file (a checkout older than the block); any other value is another stub.
 */
function run(text, line, dry, checkout = line) {
  const root = mkdtempSync(join(tmpdir(), "build-tick-host-"));
  try {
    mkdirSync(join(root, "scripts/mac"), { recursive: true });
    mkdirSync(join(root, "scripts/lib"), { recursive: true });
    const g = (...a) => scratchGitOk(root, a);
    g("init", "-q");
    writeFileSync(join(root, "scripts/mac/host-health.mjs"), stubOf(line));
    writeFileSync(join(root, "scripts/lib/is-main.mjs"), "export const isMainModule = () => true;\n");
    g("add", "-A"); g("commit", "-q", "-m", "pinned");
    const sha = g("rev-parse", "HEAD");
    if (checkout === "absent") rmSync(join(root, "scripts/mac/host-health.mjs"));
    else writeFileSync(join(root, "scripts/mac/host-health.mjs"), stubOf(checkout));
    const script = `set -u\nREPO_ROOT=${JSON.stringify(root)}\nMAINLINE_SHA=${sha}\nDRY=${dry ? 1 : 0}\nsay(){ printf '%s\\n' "$1"; }\n${text}\necho REACHED-NEXT-STAGE\n`;
    // The block's own `git -C "$REPO_ROOT" show` must not follow an inherited GIT_DIR into the real repo.
    const r = spawnSync("bash", ["-c", script], { encoding: "utf8", timeout: 20000, env: scratchGitEnv() });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function judge(text) {
  if (text === null) return ["the host-fit block (1a') is missing from scripts/mac/build-tick.sh"];
  const f = [];
  const ok = run(text, "host=ok", false);
  if (!ok.out.includes("REACHED-NEXT-STAGE") || /skipped/.test(ok.out)) f.push(`a fit host must proceed (got: ${ok.out.trim().slice(0, 120)})`);
  for (const [label, line] of [["pressure", "host=pressure (chrome-runaway)"], ["critical", "host=critical (swap>=80%)"], ["unknown", "host=unknown (memory-unreadable)"], ["no reading", null], ["garbage", "segfault"]]) {
    const r = run(text, line, false);
    if (r.out.includes("REACHED-NEXT-STAGE")) f.push(`a ${label} host must skip before any claim, but the run went on`);
    else if (r.status !== 0 || !/result: skipped: host not fit \(host=/.test(r.out)) f.push(`a ${label} host must skip with "result: skipped: host not fit (host=…)" and exit 0 (status ${r.status}: ${r.out.trim().slice(0, 120)})`);
  }
  // Codex review of #2550: a real run reads the PINNED copy, never the checkout's.
  const stale = run(text, "host=ok", false, "absent");
  if (!stale.out.includes("REACHED-NEXT-STAGE")) f.push(`a checkout without host-health.mjs must still proceed on a fit host via the pinned mainline copy (got: ${stale.out.trim().slice(0, 120)})`);
  const lying = run(text, "host=critical (swap>=80%)", false, "host=ok");
  if (lying.out.includes("REACHED-NEXT-STAGE")) f.push("a real run must judge by the pinned mainline host-health.mjs, not a checkout copy that says ok");
  const dry = run(text, "host=pressure (free<20%)", true);
  if (!dry.out.includes("REACHED-NEXT-STAGE") || !/dry-run: a real run would skip here: host not fit/.test(dry.out)) f.push("a dry run must report the skip and carry on to show its plan");
  return f;
}

const source = readFileSync(join(repo, "scripts/mac/build-tick.sh"), "utf8");
const real = block(source);
const failures = judge(real);
if (process.argv.includes("--self-test") && real !== null) {
  const mutant = real.replace(/\n    exit 0\n/, "\n");
  if (mutant === real) failures.push("self-test could not build the no-exit mutant");
  else if (judge(mutant).length === 0) failures.push("the no-exit mutant passed: this check cannot fail");
  const unpinned = real.replace(/node "\$_host_dir\/scripts\/mac\/host-health\.mjs"/, 'node "$REPO_ROOT/scripts/mac/host-health.mjs"');
  if (unpinned === real) failures.push("self-test could not build the read-the-checkout mutant");
  else if (judge(unpinned).length === 0) failures.push("the read-the-checkout mutant passed: this check cannot tell a pinned read from a checkout read");
}
for (const x of failures) console.error(`FAIL ${x}`);
console.log(failures.length === 0
  ? `build-tick host gate passed: a fit host proceeds; pressure, critical, unknown, no reading and garbage all skip before any claim; a real run reads the pinned mainline copy, not the checkout; a dry run reports and carries on${process.argv.includes("--self-test") ? "; the no-exit and read-the-checkout mutants fail" : ""}.`
  : `build-tick host gate FAILED: ${failures.length} problem(s).`);
process.exit(failures.length === 0 ? 0 : 1);
