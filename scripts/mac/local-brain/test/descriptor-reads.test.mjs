// CodeQL #290 (js/file-system-race): the stage-runner pin in build-tick-stages.mjs and readSafe in
// migrate-forge-state.mjs now check and read through ONE descriptor instead of stat-then-read by path.
// The first two tests are the regression tests for the race itself. They make it deterministic: fs.readFileSync is
// wrapped (and pushed into the ESM named imports with module.syncBuiltinESMExports) so the file is swapped at the
// last moment, AFTER every check and immediately before the read. On the old check-then-read code the read follows
// the path to the swapped-in file, so these two fail; reading the descriptor that was checked, they pass.
// The remaining tests pin the behaviour the change must keep: what was refused is still refused (symlink,
// directory, FIFO without hanging), and what was read is still read and identified.
import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import fs, { chmodSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HelperFault, stageRunner } from "../../build-tick-stages.mjs";
import { planStateDir } from "../../migrate-forge-state.mjs";

const scratch = (tag) => realpathSync(mkdtempSync(join(tmpdir(), `sg-desc-${tag}-`)));

// Run fn() with `swap` performed once, immediately before the first read of `target` — by its path, or through a
// descriptor that still names the file that was there when the read was armed. Everything else reads normally.
function swapJustBeforeRead(target, swap, fn) {
  const real = fs.readFileSync, realFstat = fs.fstatSync, ino = statSync(target).ino;
  let swapped = false;
  fs.readFileSync = function (what, ...rest) {
    const hit = what === target || (typeof what === "number" && realFstat(what).ino === ino);
    if (hit && !swapped) { swapped = true; swap(); }
    return real.call(this, what, ...rest);
  };
  syncBuiltinESMExports();
  try { const out = fn(); assert.equal(swapped, true, "the read of the target was never reached"); return out; }
  finally { fs.readFileSync = real; syncBuiltinESMExports(); }
}

test("race: the runner swapped after its checks is not what gets hashed (the pin hashes the file it stat'ed)", () => {
  const dir = scratch("race-runner");
  try {
    const runner = join(dir, "runner.sh"), other = join(dir, "other.sh");
    const good = "#!/bin/sh\nexit 0\n", evil = "#!/bin/sh\necho swapped\n";
    writeFileSync(runner, good); chmodSync(runner, 0o755);
    writeFileSync(other, evil); chmodSync(other, 0o755);
    const ctx = { cwd: join(dir, "clone"), runDir: join(dir, "run") };
    const ino = statSync(runner).ino;
    // stageRunner pins, then re-checks the path at once; the swapped-in file fails that re-check on either code, so
    // the stage is refused. What differs is the pin it recorded: identity of one file, hash of the other, on the old code.
    swapJustBeforeRead(runner, () => renameSync(other, runner), () => assert.throws(
      () => stageRunner(ctx, { SG_STAGE_RUNNER: runner }), (e) => e instanceof HelperFault && /changed after it was pinned/.test(e.message)));
    const pinned = ctx.pinnedStageRunner;
    assert.equal(pinned.ino, ino);
    assert.equal(pinned.sha256, createHash("sha256").update(good).digest("hex"),
      "the pinned hash must be of the file whose identity was pinned, not of the file swapped in before the read");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("race: a ledger swapped for a symlink after readSafe's checks is not followed", () => {
  const dir = scratch("race-ledger"), outside = scratch("race-outside");
  try {
    const ledger = join(dir, "estate-attempts.jsonl"), secret = join(outside, "secret.jsonl");
    writeFileSync(ledger, JSON.stringify({ repo: "DanFashauer/SignalGrid-Review-Hub" }) + "\n{}\n");
    writeFileSync(secret, JSON.stringify({ repo: "elsewhere" }) + "\n{}\n{}\n{}\n");
    const notes = swapJustBeforeRead(ledger, () => { rmSync(ledger); symlinkSync(secret, ledger); },
      () => planStateDir(dir, {}).notes.join("\n"));
    assert.doesNotMatch(notes, /header repo=other, 3 record\(s\)/, "readSafe followed a symlink swapped in after its checks");
    assert.match(notes, /LEAVE \| estate-attempts\.jsonl: header repo=GitHub slug, 1 record\(s\)/);
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); }
});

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

test("hand.txt: a FIFO stops the tick and does not hang (#452); a written one is still read", () => {
  const dir = scratch("hand");
  try {
    const url = new URL("../../build-tick-stages.mjs", import.meta.url).href;
    const hand = () => spawnSync(process.execPath, ["--input-type=module", "-e",
      `const m = await import(${JSON.stringify(url)}); console.log(JSON.stringify(m.handFrom({ runDir: ${JSON.stringify(dir)} }, "build")));`],
      { encoding: "utf8", timeout: 20_000 });
    assert.equal(spawnSync("mkfifo", [join(dir, "hand.txt")]).status, 0);
    const fifo = hand();
    assert.equal(fifo.status, 0, `timed out or failed: ${fifo.signal} ${fifo.stderr}`);
    assert.match(fifo.stdout, /"outcome":"hand".*not a regular file/);
    rmSync(join(dir, "hand.txt")); writeFileSync(join(dir, "hand.txt"), "need a lab");
    assert.match(hand().stdout, /asked for a hand: need a lab/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
