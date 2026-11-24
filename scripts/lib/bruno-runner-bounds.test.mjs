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
    const owned = spawnOwned(process.execPath, ["-e", leader(mark, 2500, true)], process.env);
    try {
      await sleep(300);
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
  const owned = spawnOwned(process.execPath, ["-e", leader(join(dir, "old-survivor"), 60_000, true)], process.env);
  try {
    await sleep(300);
    owned.child.kill("SIGTERM");
    await sleep(500);
    assert.equal(groupState(owned.pgid, fsApi, process.platform), "alive", "the handle-only SIGTERM was expected to leave the group alive");
  } finally {
    forceClose(owned.pgid);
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
