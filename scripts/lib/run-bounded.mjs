// Run independent child processes concurrently, bounded by the machine's parallelism,
// and hand each caller back a result shaped EXACTLY like `spawnSync`'s.
//
// WHY. `check-proof-counts.mjs` and `check-proof-figures.mjs` each spawned every proof
// they check one after another — 63 and 50 children, user time ≈ wall time, one core
// busy out of four (measured 2026-11-23: 85-97 s and 69 s). The children are independent
// offline processes, so the serial loop bought nothing but wall time, and on hosted macOS
// that wall time pushed preflight slices against their 40-minute job bound.
//
// WHAT IS NOT CHANGED, and why the result is spawnSync-shaped. Both gates already
// classify a child by `status`, `signal`, `error` and its transcript, and their fail-closed
// branches (a timeout, a crash, a child that never started, a proof that printed figures
// and then failed) are self-tested against spawnSync semantics. This helper reproduces
// those semantics rather than asking the gates to learn new ones:
//   - timeout     → SIGTERM, `signal: "SIGTERM"`, `error.code === "ETIMEDOUT"`
//   - maxBuffer   → 1 MiB per stream (spawnSync's default), overflow kills the child
//                   with `error.code === "ENOBUFS"` — a run that would have failed
//                   before still fails
//   - spawn error → `error` set, `status: null`
// Results come back in INPUT order, whatever order the children finish in, so each gate
// prints and judges exactly as its serial loop did. Nothing here reads a clock or a
// random source to make a decision; the clock is read only to report elapsed time.

import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";

const SPAWN_SYNC_MAX_BUFFER = 1024 * 1024;

/** Run one command; resolve to a spawnSync-shaped result plus `elapsedMs`. Never rejects. */
export function runOne(cmd, args, { cwd, timeout, maxBuffer = SPAWN_SYNC_MAX_BUFFER } = {}) {
  return new Promise((resolveRun) => {
    const started = performance.now();
    const out = [];
    const err = [];
    let outLen = 0;
    let errLen = 0;
    let error;
    let settled = false;
    let child;
    try {
      child = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      resolveRun({ status: null, signal: null, error: e, stdout: "", stderr: "", elapsedMs: performance.now() - started });
      return;
    }
    const kill = (code) => {
      if (error === undefined) {
        error = Object.assign(new Error(`spawn ${cmd} ${code}`), { code });
      }
      child.kill("SIGTERM");
    };
    const timer = timeout ? setTimeout(() => kill("ETIMEDOUT"), timeout) : null;
    child.stdout.on("data", (d) => {
      outLen += d.length;
      if (outLen > maxBuffer) kill("ENOBUFS");
      else out.push(d);
    });
    child.stderr.on("data", (d) => {
      errLen += d.length;
      if (errLen > maxBuffer) kill("ENOBUFS");
      else err.push(d);
    });
    const finish = (status, signal) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolveRun({
        status,
        signal,
        error,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
        elapsedMs: performance.now() - started,
      });
    };
    child.on("error", (e) => {
      if (error === undefined) error = e;
      finish(null, null);
    });
    child.on("close", (code, signal) => finish(code, signal));
  });
}

/** The concurrency bound: the parallelism this process may use, never below 1. */
export function concurrencyLimit() {
  return Math.max(1, availableParallelism());
}

/**
 * LIVE controls for the semantics both gates' fail-closed branches depend on. Each case
 * spawns a real child, so a regression here (a killed child reported as exit 0, a lost
 * stream, results returned in completion order) is caught by the gates' own --self-test
 * rather than by a proof that silently certified a document. Returns `[name, ok]` pairs.
 */
export async function runBoundedControls() {
  const node = process.execPath;
  const [ok, three, slow, missing, flood] = await runBounded(
    [
      // Finishes LAST (it waits), but must come back FIRST: results are in input order.
      { cmd: node, args: ["-e", "setTimeout(() => { console.log('figures=a=1'); console.error('e'); }, 400)"] },
      { cmd: node, args: ["-e", "process.exit(3)"] },
      { cmd: node, args: ["-e", "setTimeout(() => {}, 60000)"] },
      { cmd: "signalgrid-no-such-command-for-run-bounded", args: [] },
      { cmd: node, args: ["-e", `process.stdout.write("x".repeat(${SPAWN_SYNC_MAX_BUFFER + 1}))`] },
    ],
    { timeout: 2_000, limit: 5 },
  );
  return [
    ["a clean child: status 0, no signal, no error, both streams kept",
      ok.status === 0 && ok.signal === null && ok.error === undefined && ok.stdout === "figures=a=1\n" && ok.stderr === "e\n"],
    ["results come back in INPUT order, not completion order", ok.stdout.startsWith("figures=") && three.status === 3],
    ["a non-zero exit keeps its status", three.status === 3 && three.error === undefined],
    ["a child over the ceiling is killed: SIGTERM + ETIMEDOUT, as spawnSync reports it",
      slow.status === null && slow.signal === "SIGTERM" && slow.error?.code === "ETIMEDOUT"],
    ["a child that cannot start reports an error and no status", missing.status === null && missing.error?.code === "ENOENT"],
    ["output past spawnSync's 1 MiB default fails as ENOBUFS, as it did before",
      flood.error?.code === "ENOBUFS" && flood.stdout.length <= SPAWN_SYNC_MAX_BUFFER],
  ];
}

/**
 * Run `jobs` (each `{ cmd, args }`) with at most `limit` in flight. Resolves to the
 * results in the SAME ORDER as `jobs`.
 */
export async function runBounded(jobs, { cwd, timeout, limit = concurrencyLimit() } = {}) {
  const results = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next;
      next += 1;
      results[i] = await runOne(jobs[i].cmd, jobs[i].args, { cwd, timeout });
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, worker));
  return results;
}
