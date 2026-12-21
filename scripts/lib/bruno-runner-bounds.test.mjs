// Bounded phases and truthful group closure for scripts/run-bruno-collection.mjs (2026-11-24).
// Fixtures only: plain `node -e` processes stand in for the build, bru and the api-server. No server is
// built, no collection runs, no vendor is called. Each control fails on the pre-change behaviour:
//   - an unbounded phase (spawnSync with no timeout) would wait out the hang instead of 500 ms;
//   - SIGTERM to the server HANDLE only (the old cleanup) leaves a TERM-ignoring server's group alive;
//   - progress written after the call, or no budget, would not name the phase or refuse the next one.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeOwnedGroup, runSupervisedProgram, spawnOwned, unitBudget } from "../run-bruno-collection.mjs";
import { BudgetExhausted, groupState } from "../check-local-build-regressions.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Every fixture group is force-closed in `finally`, so a broken closure fails its test instead of
// hanging the file or leaving fixture processes behind (each test is also bounded at 30 s).
const forceClose = (pgid) => { try { process.kill(-pgid, "SIGKILL"); } catch {} };
const fsApi = await import("node:fs");
// A process that spawns a descendant which writes `mark` after `afterMs`, then idles. With `ignoreTerm`
// the leader ignores SIGTERM, as a wedged server would.
const leader = (mark, afterMs, ignoreTerm) =>
  `${ignoreTerm ? "process.on('SIGTERM',()=>{});" : ""}`
  + `require("node:child_process").spawn(process.execPath,["-e",'setTimeout(()=>require("node:fs").writeFileSync(process.argv[1],"alive"),${afterMs});setInterval(()=>{},1000)',${JSON.stringify(mark)}],{stdio:"ignore"});`
  + "setInterval(()=>{},1000);";
// #316: the same leader, but observable. It prints READY only after its SIGTERM handler (if any) is installed
// AND its descendant has started, so a test signals a fixture that is set up instead of guessing a delay.
// `startupDelayMs` stalls the leader before any setup, standing in for a slow host (the race #316 reproduced:
// a fixed 300 ms wait signalled before the handler existed, so the group died and read "empty").
const readyLeader = (mark, afterMs, ignoreTerm, startupDelayMs = 0) =>
  `${startupDelayMs > 0 ? `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,${startupDelayMs});` : ""}`
  + `${ignoreTerm ? "process.on('SIGTERM',()=>{});" : ""}`
  + `const d=require("node:child_process").spawn(process.execPath,["-e",${JSON.stringify(`process.stdout.write("UP\\n");setTimeout(()=>require("node:fs").writeFileSync(process.argv[1],"alive"),${afterMs});setInterval(()=>{},1000)`)},${JSON.stringify(mark)}],{stdio:["ignore","pipe","ignore"]});`
  + `d.stdout.once("data",()=>process.stdout.write("READY\\n"));`
  + "setInterval(()=>{},1000);";
// Wait (bounded) until an owned fixture prints READY; false if it never does.
const untilReady = async (owned, ms = 10_000) => {
  for (let t = 0; t < ms; t += 25) { if (/READY/.test(owned.output())) return true; await sleep(25); }
  return /READY/.test(owned.output());
};

test("a hung supervised phase is cut at its deadline with its whole group closed", { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "sg-bruno-"));
  try {
    const mark = join(dir, "phase-survivor");
    const t0 = Date.now();
    const r = runSupervisedProgram(process.execPath, ["-e", leader(mark, 2500, false)], { cwd: dir, env: process.env, timeoutMs: 500 });
    const ms = Date.now() - t0;
    assert.match(r.reason ?? "", /did not finish within 500 ms/);
    assert.ok(ms < 8000, `took ${ms} ms`);
    await sleep(3000);
    assert.equal(existsSync(mark), false, "a descendant of the timed-out phase survived and wrote its marker");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a normal supervised phase reports its own exit status and no reason", { timeout: 30_000 }, () => {
  const r = runSupervisedProgram(process.execPath, ["-e", "process.exit(3)"], { cwd: tmpdir(), env: process.env, timeoutMs: 10_000 });
  assert.equal(r.reason, null);
  assert.equal(r.status, 3);
});

test("a server that exits on SIGTERM closes as 'normal' and its group is empty", { timeout: 30_000 }, async () => {
  const owned = spawnOwned(process.execPath, ["-e", "setInterval(()=>{},1000)"], process.env);
  try {
    await sleep(200);
    const closed = await closeOwnedGroup(owned, { graceMs: 2000 });
    assert.equal(closed.result, "normal", closed.detail);
    assert.equal(groupState(owned.pgid, fsApi, process.platform), "empty");
  } finally { forceClose(owned.pgid); }
});

test("a server that ignores SIGTERM is escalated and its descendant cannot outlive it", { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "sg-bruno-"));
  try {
    const mark = join(dir, "server-survivor");
    const owned = spawnOwned(process.execPath, ["-e", readyLeader(mark, 2500, true)], process.env);
    try {
      assert.ok(await untilReady(owned), `fixture never became ready: ${owned.output()}`);
      const closed = await closeOwnedGroup(owned, { graceMs: 300 });
      assert.equal(closed.result, "escalated", closed.detail);
      assert.equal(groupState(owned.pgid, fsApi, process.platform), "empty");
      await sleep(3000);
      assert.equal(existsSync(mark), false, "the server's descendant survived the close");
    } finally { forceClose(owned.pgid); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("control: the old cleanup (SIGTERM to the server handle only) leaves the group alive", { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "sg-bruno-"));
  const owned = spawnOwned(process.execPath, ["-e", readyLeader(join(dir, "old-survivor"), 60_000, true)], process.env);
  try {
    assert.ok(await untilReady(owned), `fixture never became ready: ${owned.output()}`);
    owned.child.kill("SIGTERM");
    await sleep(500);
    assert.equal(groupState(owned.pgid, fsApi, process.platform), "alive", "the handle-only SIGTERM was expected to leave the group alive");
  } finally {
    forceClose(owned.pgid);
    rmSync(dir, { recursive: true, force: true });
  }
});

// #316: a delayed fixture startup proves both behaviours. The old fixed 300 ms wait signals a leader that has
// not installed its SIGTERM handler yet, so the TERM kills it and the group reads "empty" where the control
// expects "alive" (the case-5 failure). Waiting for READY signals only a set-up fixture, so the group stays alive.
test("delayed fixture startup: a fixed 300 ms wait signals too early; waiting for READY does not", { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "sg-bruno-"));
  const early = spawnOwned(process.execPath, ["-e", readyLeader(join(dir, "early-survivor"), 60_000, true, 1200)], process.env);
  const ready = spawnOwned(process.execPath, ["-e", readyLeader(join(dir, "ready-survivor"), 60_000, true, 1200)], process.env);
  try {
    await sleep(300);
    assert.equal(/READY/.test(early.output()), false, "the delayed fixture was already ready at 300 ms");
    early.child.kill("SIGTERM");
    await sleep(500);
    assert.equal(groupState(early.pgid, fsApi, process.platform), "empty", "old fixed wait: the TERM was expected to land before the handler");
    assert.ok(await untilReady(ready), `fixture never became ready: ${ready.output()}`);
    ready.child.kill("SIGTERM");
    await sleep(500);
    assert.equal(groupState(ready.pgid, fsApi, process.platform), "alive", "after READY the handle-only SIGTERM must leave the group alive");
  } finally {
    forceClose(early.pgid);
    forceClose(ready.pgid);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("each phase is named before its call, labels are bounded, and a spent unit budget refuses", { timeout: 30_000 }, () => {
  let clock = 0;
  const lines = [];
  const b = unitBudget({ totalMs: 1000, now: () => clock, write: (l) => lines.push(l) });
  b.stage("build api-server");
  b.stage("review-demo: bru health\n\u0007" + "y".repeat(400));
  assert.equal(lines[0], "SG_BRUNO_PHASE 1 build api-server\n");
  assert.match(lines[1], /^SG_BRUNO_PHASE 2 review-demo: bru health\?\?y+\n$/);
  assert.ok(lines[1].length <= "SG_BRUNO_PHASE 2 ".length + 160 + 1);
  assert.equal(b.clamp(120_000), 1000);
  clock = 1000;
  assert.throws(() => b.stage("gateway: start api-server"), (e) => e instanceof BudgetExhausted && /exhausted before case 3/.test(e.message));
  assert.equal(lines.length, 2);
});

// ---- 2026-11-24 re-review: readiness deadline, true termination, and the real pass() wiring ----
import { createServer } from "node:net";
import { pass, waitForServer } from "../run-bruno-collection.mjs";

const freePort = () => new Promise((r) => { const p = createServer(); p.listen(0, () => { const n = p.address().port; p.close(() => r(n)); }); });

test("readiness: once the deadline has passed no further probe starts", { timeout: 30_000 }, async () => {
  // The clock also moves between probes (every now() read advances it), so the deadline passes during the
  // wait after the first refused probe. The second probe must never start.
  let clock = 0, probes = 0;
  const fetchImpl = async () => { probes += 1; clock += 300; throw new Error("refused"); };
  await assert.rejects(waitForServer(() => null, 500, 1, { fetchImpl, now: () => (clock += 100) }), /did not answer \/healthz within 500 ms \(still running\)/);
  assert.equal(probes, 1, `a probe started after the deadline (probes: ${probes})`);
});

test("readiness: an answer that arrives after the deadline is rejected as late, not accepted", { timeout: 30_000 }, async () => {
  let clock = 0;
  const fetchImpl = async () => { clock += 1000; return { ok: true }; };
  await assert.rejects(waitForServer(() => null, 500, 1, { fetchImpl, now: () => clock }), /within 500 ms \(it answered late\)/);
});

test("termination: a program killed by a signal is reported with that signal, never as exit 1", { timeout: 30_000 }, () => {
  const r = runSupervisedProgram(process.execPath, ["-e", "process.kill(process.pid,'SIGTERM')"], { cwd: tmpdir(), env: process.env, timeoutMs: 10_000 });
  assert.equal(r.signal, "SIGTERM", JSON.stringify(r));
  assert.match(r.reason ?? "", /terminated by signal SIGTERM/);
  assert.notEqual(r.status, 0);
});

test("pass() wiring: a server that becomes ready only after the unit budget fails the pass and its group is closed", { timeout: 30_000 }, async () => {
  const port = await freePort();
  const late = `setTimeout(()=>require("node:http").createServer((q,r)=>r.end("ok")).listen(Number(process.env.PORT)),2500);setInterval(()=>{},1000);`;
  const budget = unitBudget({ totalMs: 1200, write: () => {} });
  const log = console.log, err = console.error;
  const lines = [];
  console.log = (...a) => lines.push(a.join(" ")); console.error = (...a) => lines.push(a.join(" "));
  try {
    await assert.rejects(pass("review-demo", [], "fixture", budget, { server: [process.execPath, ["-e", late]], port }));
  } finally { console.log = log; console.error = err; }
  const close = lines.find((l) => /api-server group close: (normal|escalated)/.test(l));
  assert.ok(close, `no truthful group close line: ${lines.join(" | ")}`);
  const pgid = Number(/group ([0-9]+)/.exec(close)[1]);
  assert.equal(groupState(pgid, fsApi, process.platform), "empty");
});

test("pass() wiring: a server ready inside the budget passes with no problems and closes normally", { timeout: 30_000 }, async () => {
  const port = await freePort();
  const ready = `require("node:http").createServer((q,r)=>r.end("ok")).listen(Number(process.env.PORT));`;
  const budget = unitBudget({ totalMs: 20_000, write: () => {} });
  const log = console.log;
  const lines = [];
  console.log = (...a) => lines.push(a.join(" "));
  let problems;
  try { problems = await pass("review-demo", [], "fixture", budget, { server: [process.execPath, ["-e", ready]], port }); }
  finally { console.log = log; }
  assert.deepEqual(problems, []);
  assert.ok(lines.some((l) => /api-server group close: normal/.test(l)), lines.join(" | "));
});

// ---- 2026-11-24 review: interruption closes the detached groups ----
// A runner's group receiving TERM must not leave the detached api-server group, or a running phase's
// detached target group, alive. Each runner is a fixture process in its OWN group, so the signal goes to
// that group exactly as preflight cancellation would.
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
const RUNNER = pathToFileURL(new URL("../run-bruno-collection.mjs", import.meta.url).pathname).href;
const fixtureRunner = (src) => {
  const child = spawn(process.execPath, ["--input-type=module", "-e", src], { detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { out += d; });
  const exited = new Promise((r) => child.on("exit", (code, signal) => r({ code, signal })));
  return { child, out: () => out, exited };
};
const waitFor = async (pred, ms) => { for (let t = 0; t < ms; t += 50) { if (pred()) return true; await sleep(50); } return pred(); };

for (const installed of [true, false]) {
  test(`interruption while the api-server starts: ${installed ? "the server group is closed" : "control — without the handler the server group survives"}`, { timeout: 30_000 }, async () => {
    const port = await freePort();
    const r = fixtureRunner(`import { pass, unitBudget, installInterruptCleanup, liveGroups } from ${JSON.stringify(RUNNER)};
${installed ? "installInterruptCleanup();" : ""}
setTimeout(() => process.stdout.write("PGID " + [...liveGroups][0] + "\\n"), 300);
await pass("review-demo", [], "fixture", unitBudget({ totalMs: 25_000, write: () => {} }), { server: [process.execPath, ["-e", "setInterval(()=>{},1000)"]], port: ${port} });`);
    let pgid = 0;
    try {
      assert.ok(await waitFor(() => /PGID [0-9]+/.test(r.out()), 10_000), r.out());
      pgid = Number(/PGID ([0-9]+)/.exec(r.out())[1]);
      assert.equal(groupState(pgid, fsApi, process.platform), "alive");
      process.kill(-r.child.pid, "SIGTERM");
      const ex = await r.exited;
      assert.equal(ex.signal, "SIGTERM", JSON.stringify(ex));
      await sleep(300);
      assert.equal(groupState(pgid, fsApi, process.platform), installed ? "empty" : "alive");
    } finally { forceClose(r.child.pid); if (pgid) forceClose(pgid); }
  });
}

// The runner here installs NO handler, so TERM kills it at once mid-spawnSync and its post-phase settle never
// runs; only the supervisor's own handler can close the target group. (With installInterruptCleanup the
// runner outlives the phase and its settle closes the group too — a second, independent layer.)
test("interruption during a synchronous phase: the phase's detached target group is closed by its supervisor", { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "sg-bruno-"));
  const mark = join(dir, "phase-interrupt-survivor");
  const r = fixtureRunner(`import { runSupervisedProgram } from ${JSON.stringify(RUNNER)};
process.stdout.write("STARTED\\n");
runSupervisedProgram(process.execPath, ["-e", ${JSON.stringify(leader(mark, 2500, false))}], { cwd: ${JSON.stringify(dir)}, env: process.env, timeoutMs: 20_000 });`);
  try {
    assert.ok(await waitFor(() => /STARTED/.test(r.out()), 10_000), r.out());
    await sleep(800);
    process.kill(-r.child.pid, "SIGTERM");
    await r.exited;
    await sleep(3000);
    assert.equal(existsSync(mark), false, "the interrupted phase's descendant survived and wrote its marker");
  } finally { forceClose(r.child.pid); rmSync(dir, { recursive: true, force: true }); }
});
