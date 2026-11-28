#!/usr/bin/env node
// Bruno collection live run — the contract plane actually executed.
//
// The static gate (scripts/check-api-collection.mjs) proves the collection and
// the registered routes agree ON PAPER, in both directions. This runner proves
// the paper against a RUNNING server: it boots the built api-server exactly
// the way test/api.test.mjs does (same port, same in-memory demo core, same
// intentionally-public sgk_demo_* fixtures), executes the collection with the
// real Bruno CLI, and fails on any request error, any 5xx, or any failed
// Bruno assertion.
//
// Two passes, because the profile fence is real:
//   pass A — SIGNALGRID_PRODUCT_PROFILE=review-demo: health/, v1/,
//            control-plane/, review-demo/ (the fenced routes SERVE here).
//   pass B — SIGNALGRID_PRODUCT_PROFILE=shared-device-gateway:
//            negative-tests/ (the fence 404 and the refusals prove here —
//            a passing negative test is a refusal happening on schedule).
// sources/ is DELIBERATELY not run: those requests target the external lab
// services run-live-lanes.sh starts, not the api-server — the Mac lane runs
// them against a live lab via the sim-request loop.
//
// Success criteria per pass, read from Bruno's JSON results file:
//   - every request completed (no transport error),
//   - no response carries status >= 500 (a plain request without asserts must
//     still not crash the server),
//   - every explicit assertion/test passed.
// Results land under artifacts/bruno/ (gitignored — a CI artifact and a local
// record, not a committed claim; committed evidence flows through the
// sim-results loop with provenance).
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeSync } from "node:fs";
import { resolve } from "node:path";
import { isMainModule } from "./lib/is-main.mjs";
import {
  BudgetExhausted, DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS, groupState, makeBudget, runSupervisedCommand,
} from "./check-local-build-regressions.mjs";

// BOUNDS (2026-11-24). Every blocking step now has a finite deadline and a closed process group, using the
// shared regression runner's supervisor and probes rather than new machinery or new numbers:
//   - each supervised phase (the api-server build, each bru target) gets DEFAULT_TIMEOUT_MS (120 s);
//   - the whole unit gets MAX_TIMEOUT_MS (600 s), and each phase gets min(its bound, what remains);
//   - server startup keeps its 15 s / 2 s probe / 250 ms poll, clamped to what remains;
//   - the server runs in its OWN process group; cleanup sends SIGTERM to that group, waits up to
//     SERVER_CLOSE_GRACE_MS (the supervisor's 3 s quiesce), escalates to SIGKILL, and then requires
//     groupState(pgid) === "empty". Anything else is reported as a problem, never as a pass.
// Before each blocking call one `SG_BRUNO_PHASE <n> <label>` line goes to stderr, so a unit stopped from
// outside still names the phase it was in.
export const PHASE_TIMEOUT_MS = DEFAULT_TIMEOUT_MS;
export const UNIT_BUDGET_MS = MAX_TIMEOUT_MS;
export const SERVER_CLOSE_GRACE_MS = 3000;

const repo = resolve(new URL(".", import.meta.url).pathname, "..");
const COLLECTION = resolve(repo, "artifacts/api-collection");
const BRU = resolve(repo, "scripts/node_modules/.bin/bru");
const SERVER = resolve(repo, "artifacts/api-server/dist/index.mjs");
const OUT_DIR = resolve(repo, "artifacts/bruno");
// Ephemeral port: the Local environment bakes :5310 for a human at the keyboard, but
// this runner shares the build Mac with the launchd tick and the self-hosted runner,
// and a fixed port is a bind race between them (2026-09-25). bru gets the real base
// URL via --env-var, which overrides the environment file's `baseUrl`.
// The probe binds the WILDCARD, as the api-server does: a port free on 127.0.0.1 can be
// held on <eth0> by an outbound connection, and the server then reads EADDRINUSE
// (2026-10-02, cloud box: 55% of the ephemeral range held by a sibling process).
const PORT = await new Promise((resolvePort) => {
  const probe = createServer();
  probe.listen(0, () => { const p = probe.address().port; probe.close(() => resolvePort(p)); });
});

// `exitedOf()` reports the child's exit once it has happened. A server that dies at
// startup (EADDRINUSE on a port another process took between the probe and the bind,
// a missing build, a throw at import) used to be indistinguishable from a slow one:
// the runner waited out the whole deadline and printed only "did not answer"
// (2026-11-08, Mac job 128762340027). It now fails at once, naming the exit.
export function waitForServer(exitedOf, timeoutMs = 15000, port = PORT, { fetchImpl = fetch, now = Date.now } = {}) {
  const deadline = now() + timeoutMs;
  return new Promise((resolveWait, reject) => {
    const tick = async () => {
      const exited = exitedOf();
      if (exited) return reject(new Error(`server exited before answering /healthz (code ${exited.code}, signal ${exited.signal})`));
      // Each probe gets only what is LEFT of the deadline (never the original budget again), and nothing is
      // started once it has passed.
      const left = deadline - now();
      if (left <= 0) return reject(new Error(`server did not answer /healthz within ${timeoutMs} ms (still running)`));
      let ok = false;
      try {
        // Bounded per probe: a listener that accepts and never answers (another
        // process holding the port) would otherwise park this loop forever, past
        // both the exit check and the deadline.
        const res = await fetchImpl(`http://localhost:${port}/api/healthz`, { signal: AbortSignal.timeout(Math.max(1, Math.min(2000, left))) });
        ok = !!res?.ok;
      } catch {
        // not up yet
      }
      // Readiness counts only inside the deadline: an answer that arrives after it is a late answer, not a pass.
      if (now() > deadline) return reject(new Error(`server did not answer /healthz within ${timeoutMs} ms${ok ? " (it answered late)" : " (still running)"}`));
      if (ok) return resolveWait();
      setTimeout(tick, Math.max(1, Math.min(250, deadline - now())));
    };
    tick();
  });
}

function runBru(target, outFile, timeoutMs) {
  // ONE target (folder or single .bru file) per invocation: bru 4.0.0
  // silently honours only part of a multi-path argument list — a run that
  // looked green once covered 26 of 79 requests because the last folder was
  // dropped. The caller aggregates across invocations instead.
  // bru exits non-zero on failed assertions; we ALSO parse the results file
  // because a plain request with no asserts can fail (5xx) without failing
  // the run — trust the data, not only the exit code. --reporter-skip-*
  // keeps bodies/headers out of the file: it is a pass/fail record, not a
  // data capture.
  // -r: a folder target runs its subfolders too (review-demo/ is ONLY
  // subfolders and executed zero requests without it — the empty-run check
  // below caught that, which is exactly why it exists).
  const args = ["run", target, "-r", "--env", "Local", "--env-var", `baseUrl=http://localhost:${PORT}/api`, "--output", outFile, "--format", "json",
    "--reporter-skip-all-headers", "--reporter-skip-response-body", "--reporter-skip-request-body"];
  return runSupervisedProgram(BRU, args, { cwd: COLLECTION, env: process.env, timeoutMs });
}

/** Run a program (not only node) inside the shared supervisor's owned group: a node shim started by the
 *  supervisor execs it with inherited stdio, so the program and every descendant share the group the
 *  supervisor times out, caps and proves empty. Returns { status, reason } — reason is null only on a
 *  normal exit whose group was proven empty. */
export function runSupervisedProgram(file, args, { cwd, env, timeoutMs }) {
  // The shim passes the program's REAL termination through: an exit status as its own exit status, and a
  // signal by re-raising that signal on itself, so the supervisor records "terminated by signal X" instead
  // of a made-up exit 1.
  const shim = `const r=require("node:child_process").spawnSync(${JSON.stringify(file)},${JSON.stringify(args)},{stdio:"inherit"});`
    + `if(r.error){process.stderr.write("spawn error: "+(r.error.code||r.error.message)+"\\n");process.exit(127);}`
    + `if(r.signal){process.stderr.write("SG_BRUNO_CHILD_SIGNAL "+r.signal+"\\n");process.kill(process.pid,r.signal);setTimeout(()=>process.exit(126),2000);}`
    + `else process.exit(r.status);`;
  const r = runSupervisedCommand(["-e", shim], { cwd, env, timeoutMs });
  if (r.settled) return { status: r.status, reason: r.settled, stdout: r.stdout };
  if (r.error) return { status: r.status, reason: `supervisor error: ${r.error.code ?? r.error.message}`, stdout: r.stdout };
  if (r.status === 124) return { status: r.status, reason: `did not finish within ${timeoutMs} ms (whole group killed and proven empty)`, stdout: r.stdout };
  if (r.status === 125) return { status: r.status, reason: "output exceeded the cap (whole group killed)", stdout: r.stdout };
  if (r.status === 128) return { status: r.status, reason: "left a process running after it finished (killed)", stdout: r.stdout };
  const childSignal = /^SG_BRUNO_CHILD_SIGNAL (\S+)$/m.exec(r.stderr)?.[1] ?? null;
  if (childSignal) return { status: r.status, signal: childSignal, reason: `terminated by signal ${childSignal}`, stdout: r.stdout };
  if (r.status === 126) return { status: r.status, signal: /SG_LBR_SIGNAL (\S+)/.exec(r.stderr)?.[1] ?? null, reason: `terminated by signal ${/SG_LBR_SIGNAL (\S+)/.exec(r.stderr)?.[1] ?? "unknown"}`, stdout: r.stdout };
  if (r.status === 129) return { status: r.status, signal: null, reason: `supervisor exit 129: ${r.stderr.trim().split("\n").pop() ?? ""}`, stdout: r.stdout };
  if (r.status === null) return { status: null, signal: r.signal ?? null, reason: `supervisor ended without a status (signal ${r.signal ?? "none"})`, stdout: r.stdout };
  return { status: r.status, signal: null, reason: null, stdout: r.stdout };
}

/** Groups this runner owns and has not yet closed. A detached group does not receive a signal sent to the
 *  runner's group, and a signal's default action skips `finally`, so interruption closes them explicitly. */
export const liveGroups = new Set();
export function closeLiveGroups(groups = liveGroups, kill = (pgid, sig) => process.kill(pgid, sig)) {
  for (const pgid of groups) { try { kill(-pgid, "SIGKILL"); } catch {} }
  groups.clear();
}
/** TERM/INT/HUP: close every owned group, then die by the same signal. A synchronous phase cannot run this
 *  handler until it returns, but that phase's supervisor receives the same signal and closes its own group. */
export function installInterruptCleanup() {
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.once(sig, () => { closeLiveGroups(); process.kill(process.pid, sig); });
}

/** Start a process in its OWN process group with drained, bounded output. */
export function spawnOwned(cmd, args, env) {
  const child = spawn(cmd, args, { env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  if (child.pid > 0) liveGroups.add(child.pid);
  let output = "";
  const keep = (chunk) => { output = (output + chunk).slice(-8000); };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  let exited = null;
  child.on("exit", (code, signal) => { exited = { code, signal }; });
  return { child, pgid: child.pid, output: () => output, exited: () => exited };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Close an owned group truthfully: SIGTERM to the GROUP, wait up to graceMs for the leader to exit and the
 *  group to empty, then SIGKILL the group and require it empty. Returns { result, detail } where result is
 *  "normal" (closed on SIGTERM), "escalated" (needed SIGKILL, now empty) or "unverified" (not provably empty). */
export async function closeOwnedGroup(owned, { graceMs = SERVER_CLOSE_GRACE_MS, fs = { readdirSync, readFileSync } } = {}) {
  const pgid = owned.pgid;
  if (!(Number.isSafeInteger(pgid) && pgid > 1)) return { result: "unverified", detail: "no process group id" };
  const state = () => groupState(pgid, fs, process.platform);
  try { process.kill(-pgid, "SIGTERM"); } catch (e) { if (e?.code !== "ESRCH") return { result: "unverified", detail: `SIGTERM failed: ${e?.code}` }; }
  for (let waited = 0; waited < graceMs; waited += 25) {
    if (owned.exited() && state() === "empty") return { result: "normal", detail: `group ${pgid} empty after SIGTERM` };
    await sleep(25);
  }
  for (let waited = 0; waited <= SERVER_CLOSE_GRACE_MS; waited += 25) {
    try { process.kill(-pgid, "SIGKILL"); } catch {}
    const s = state();
    if (s === "empty") return { result: "escalated", detail: `group ${pgid} did not close on SIGTERM within ${graceMs} ms; SIGKILLed and now empty` };
    if (s !== "alive") return { result: "unverified", detail: `group ${pgid} is ${s}` };
    await sleep(25);
  }
  return { result: "unverified", detail: `group ${pgid} still alive after SIGKILL` };
}

function auditResults(outFile, label) {
  const problems = [];
  let data;
  try {
    data = JSON.parse(readFileSync(outFile, "utf8"));
  } catch {
    return [`${label}: results file did not parse — the run itself is unproven`];
  }
  // Bruno's JSON output: array of { iterationIndex, summary, results: [...] }
  // or a flat object with .results depending on version; normalise.
  const runs = Array.isArray(data) ? data : [data];
  let requests = 0;
  for (const run of runs) {
    for (const res of run.results ?? []) {
      requests += 1;
      const name = res.suitename ?? res.test?.filename ?? res.request?.url ?? "unnamed";
      if (res.error) problems.push(`${label}: ${name} — transport error: ${res.error}`);
      // Defence in depth (review sweep on #1133, round 3): a request skipped by a
      // pre-request script (bru.runner.skipRequest()) carries error: null and an
      // empty assertionResults, so none of the checks below see it — it would
      // otherwise count toward `requests` without ever being asserted on. Verified
      // live against real bru 4.0.0 output: a skipped result's top-level `status` is
      // the STRING "skipped" (not the numeric res.response.status the check below
      // reads) and it also carries `skipped: true`. The primary fix is gating
      // collection.bru/bruno.json/environments/ in scripts/check-owner-gated-
      // surfaces.mjs so this path can't be edited autonomously in the first place;
      // this is the second layer, in case a request is ever skipped some other way.
      if (res.skipped || res.status === "skipped") {
        problems.push(`${label}: ${name} — skipped, not executed (a skipped request asserts nothing)`);
      }
      const status = res.response?.status;
      if (typeof status === "number" && status >= 500) {
        problems.push(`${label}: ${name} — server error ${status}`);
      }
      for (const a of [...(res.assertionResults ?? []), ...(res.testResults ?? [])]) {
        if (a.status === "fail") problems.push(`${label}: ${name} — ${a.lhsExpr ?? a.description ?? "assertion"} failed: ${a.error ?? ""}`);
      }
    }
  }
  if (requests === 0) problems.push(`${label}: zero requests executed — an empty run must not read as a green one`);
  console.log(`  ${label}: ${requests} request(s) executed, ${problems.length} problem(s)`);
  return problems;
}

export async function pass(profile, targets, outPrefix, budget, { server = ["node", ["--enable-source-maps", SERVER]], port = PORT } = {}) {
  // EXPLICIT MINIMAL ENV for the child, not `...process.env`. The api-server here
  // runs in fixture mode (in-memory demo core), so it needs only its port, the
  // product profile, and a log level — plus PATH so `node` itself resolves.
  // Forwarding the parent's whole environment handed a public-safe fixture server
  // every ambient secret and credential the runner happened to hold (METRICS_TOKEN,
  // SIGNALGRID_ENROLLMENT_SECRET, any DB URL, …); the harness starts a fixture
  // process and its environment should say exactly that. Omitting SIGNALGRID_TIER
  // and SIGNALGRID_LIVE_INTEGRATIONS is deliberate: tier then resolves to "dev",
  // which can never make a live vendor call — the fixture-safe direction.
  budget.stage(`${profile}: start api-server`);
  const owned = spawnOwned(server[0], server[1], {
      PATH: process.env.PATH ?? "",
      PORT: String(port),
      SIGNALGRID_PRODUCT_PROFILE: profile,
      // "error", not "silent": a listen failure is logged at error level and then
      // exits, and a silent logger made that exit carry no reason at all.
      LOG_LEVEL: "error",
  });
  // Piped, not ignored, so a startup failure can say why. The tail is kept in a bounded buffer
  // (spawnOwned) and printed ONLY when the server never became ready; a healthy pass prints nothing
  // from it. Both pipes are drained continuously so the child can never block on a full pipe.
  const output = owned.output;
  const problems = [];
  try {
    try {
      budget.stage(`${profile}: wait for /healthz`);
      await waitForServer(owned.exited, budget.clamp(15000), port);
    } catch (e) {
      if (e instanceof BudgetExhausted) throw e;
      console.error(`  ${profile}: ${e.message} on port ${port}`);
      console.error(output().trim() ? `  server output (last ${output().length} chars):\n${output().trimEnd()}` : "  server output: (none)");
      throw e;
    }
    for (const target of targets) {
      const outFile = resolve(OUT_DIR, `${outPrefix}-${target.replaceAll("/", "_").replace(".bru", "")}.json`);
      rmSync(outFile, { force: true });
      budget.stage(`${profile}: bru ${target}`);
      const r = runBru(target, outFile, budget.clamp(PHASE_TIMEOUT_MS));
      if (r.reason) problems.push(`${profile} ${target}: bru ${r.reason}`);
      const found = auditResults(outFile, `${profile} ${target}`);
      problems.push(...found);
      if (!r.reason && r.status !== 0 && found.length === 0) {
        problems.push(`${profile} ${target}: bru exited ${r.status} but the results file shows no failure — refusing to guess, treating as failed`);
      }
    }
    return problems;
  } finally {
    const closed = await closeOwnedGroup(owned);
    if (closed.result !== "unverified") liveGroups.delete(owned.pgid);
    console.log(`  ${profile}: api-server group close: ${closed.result} (${closed.detail})`);
    if (closed.result === "unverified") problems.push(`${profile}: api-server process group cleanup not verified — ${closed.detail}`);
  }
}

export function unitBudget({ totalMs = UNIT_BUDGET_MS, now = () => Number(process.hrtime.bigint() / 1_000_000n), write = (l) => writeSync(2, l) } = {}) {
  let phase = 0;
  const b = makeBudget({ totalMs, now, write: (l) => write(l.replace(/^SG_LBR_CASE /, "SG_BRUNO_PHASE ")), nextCase: () => phase });
  return { ...b, stage: (label) => { phase += 1; b.stage(label); } };
}

const main = async () => {
  installInterruptCleanup();
  mkdirSync(OUT_DIR, { recursive: true });
  const budget = unitBudget();
  budget.stage("build api-server");
  const build = runSupervisedProgram("pnpm", ["--filter", "@workspace/api-server", "run", "build"], { cwd: repo, env: process.env, timeoutMs: budget.clamp(PHASE_TIMEOUT_MS) });
  if (build.reason || build.status !== 0) {
    console.error(`api-server build failed — cannot run the collection against nothing${build.reason ? ` (${build.reason})` : ` (exit ${build.status})`}`);
    process.exit(1);
  }
  console.log("Bruno collection live run — the committed contract, executed");
  // The token-dependent negative tests (cross-tenant 404, malformed 400) run
  // under review-demo, where the sgk_demo_* fixtures authenticate — under the
  // gateway profile every demo bearer is refused outright (verified live:
  // both answered 401 before their real check could fire). The gateway pass
  // keeps exactly the two that prove there: the profile fence 404 and the
  // no-token 401.
  const problems = [
    ...(await pass("review-demo", [
      "health", "v1", "control-plane", "review-demo",
      // The adversarial-trust folder: every request proves a refusal,
      // a tightening, or a correctly-scoped replay — the "no unearned
      // affirmative" doctrine executed on the wire. Order matters for the
      // replay pair (same-body stores, different-body must miss), and bru
      // runs a folder in seq order, which is why they carry seq 12/13.
      "adversarial-trust",
      "negative-tests/cross-tenant-decision.bru",
      "negative-tests/malformed-evaluate.bru",
    ], "review-demo", budget)),
    ...(await pass("shared-device-gateway", [
      "negative-tests/gateway-fence-demo-route.bru",
      "negative-tests/unauthenticated-context.bru",
    ], "gateway", budget)),
  ];
  if (problems.length > 0) {
    console.error(`Bruno live run FAILED: ${problems.length} problem(s).`);
    for (const p of problems) console.error(`  ✗ ${p}`);
    process.exit(1);
  }
  console.log(`Bruno live run passed — every request executed, no server errors, every assertion held (${budget.elapsed()} ms of ${UNIT_BUDGET_MS} ms).`);
};

if (isMainModule(process.argv[1], import.meta.url)) {
  main().catch((e) => {
    console.error(e instanceof BudgetExhausted ? `Bruno live run FAILED: unit ${e.message}` : `Bruno live run FAILED: ${e?.message ?? e}`);
    process.exit(1);
  });
}
