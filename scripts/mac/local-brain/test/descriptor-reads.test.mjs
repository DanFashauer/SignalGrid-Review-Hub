// CodeQL #290 (js/file-system-race): the stage-runner pin in build-tick-stages.mjs and readSafe in
// migrate-forge-state.mjs now check and read through ONE descriptor instead of stat-then-read by path. A race is
// not reproducible deterministically, so these pin the behaviour the change must keep: what was refused is still
// refused (symlink, directory, FIFO without hanging, oversize), and what was read is still read and identified.
import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HelperFault, stageRunner } from "../../build-tick-stages.mjs";
import { planStateDir } from "../../migrate-forge-state.mjs";

const scratch = (tag) => realpathSync(mkdtempSync(join(tmpdir(), `sg-desc-${tag}-`)));

test("stage runner: a regular executable is pinned with its hash; a later change is refused", () => {
  const dir = scratch("runner");
  try {
    const runner = join(dir, "runner.sh");
    writeFileSync(runner, "#!/bin/sh\nexit 0\n"); chmodSync(runner, 0o755);
    const ctx = { cwd: join(dir, "clone"), runDir: join(dir, "run") };
    const pinned = stageRunner(ctx, { SG_STAGE_RUNNER: runner });
    assert.equal(pinned.path, runner);
    assert.equal(pinned.sha256, createHash("sha256").update("#!/bin/sh\nexit 0\n").digest("hex"));
    writeFileSync(runner, "#!/bin/sh\nexit 1\n");
    assert.throws(() => stageRunner(ctx, { SG_STAGE_RUNNER: runner }), (e) => e instanceof HelperFault && /changed after it was pinned/.test(e.message));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("stage runner: a directory, a FIFO and a non-executable file are refused (and a FIFO does not hang)", () => {
  const dir = scratch("runner-bad");
  try {
    const ctx = () => ({ cwd: join(dir, "clone"), runDir: join(dir, "run") });
    const sub = join(dir, "subdir"); mkdirSync(sub);
    assert.throws(() => stageRunner(ctx(), { SG_STAGE_RUNNER: sub }), (e) => e instanceof HelperFault && /regular executable file/.test(e.message));
    const plain = join(dir, "plain"); writeFileSync(plain, "x"); chmodSync(plain, 0o644);
    assert.throws(() => stageRunner(ctx(), { SG_STAGE_RUNNER: plain }), (e) => e instanceof HelperFault && /cannot be read or executed/.test(e.message));
    const fifo = join(dir, "fifo");
    if (spawnSync("mkfifo", [fifo]).status === 0) {
      chmodSync(fifo, 0o755);
      assert.throws(() => stageRunner(ctx(), { SG_STAGE_RUNNER: fifo }), (e) => e instanceof HelperFault && /regular executable file/.test(e.message));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("migration readSafe: a readable ledger is read; a symlinked, FIFO or directory ledger is not", () => {
  const ledgerNote = (setup) => {
    const dir = scratch("ledger");
    try { setup(dir, join(dir, "estate-attempts.jsonl")); return planStateDir(dir, {}).notes.join("\n"); }
    finally { rmSync(dir, { recursive: true, force: true }); }
  };
  assert.match(ledgerNote((d, l) => writeFileSync(l, JSON.stringify({ repo: "DanFashauer/SignalGrid-Review-Hub" }) + "\n{}\n")),
    /LEAVE \| estate-attempts\.jsonl: header repo=GitHub slug, 1 record\(s\)/);
  assert.match(ledgerNote((d, l) => { writeFileSync(join(d, "real.jsonl"), "{}\n"); symlinkSync(join(d, "real.jsonl"), l); }),
    /NOT-COVERED \| estate-attempts\.jsonl present but header unreadable/);
  assert.match(ledgerNote((d, l) => mkdirSync(l)), /NOT-COVERED \| estate-attempts\.jsonl present but header unreadable/);
  assert.match(ledgerNote((d, l) => { if (spawnSync("mkfifo", [l]).status !== 0) mkdirSync(l); }),
    /NOT-COVERED \| estate-attempts\.jsonl present but header unreadable/);
});
