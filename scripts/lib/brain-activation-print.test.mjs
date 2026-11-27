// The printer and the checker share one pin computation. Every case builds its OWN runtime copy
// and state path in a temp directory; the real state directory is never read or written.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PUBLISHER, TICK, activationBytes, assess, buildActivation, computePins, pinnedDependencies, validateActivationId, validateNotBefore } from "./brain-activation-check.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const NOW = Date.UTC(2026, 10, 27, 12, 0, 0);
const GOOD = { id: "publication-2026-11-27", notBefore: "2026-11-27T09:00:00Z" };

function fixture(run) {
  const root = mkdtempSync(join(tmpdir(), "brain-activation-print-"));
  try {
    const repoRoot = join(root, "runtime"), stateDir = join(root, "never-created", "state");
    const deps = pinnedDependencies(readFileSync(join(repo, TICK), "utf8"));
    assert.ok(deps && deps.length >= 6);
    for (const rel of [TICK, PUBLISHER, ...deps]) {
      mkdirSync(dirname(join(repoRoot, rel)), { recursive: true });
      writeFileSync(join(repoRoot, rel), rel === TICK ? readFileSync(join(repo, TICK)) : `own copy of ${rel}\n`);
    }
    return run({ repoRoot, stateDir, deps, build: (over = {}) => buildActivation({ repoRoot, now: NOW, ...GOOD, ...over }) });
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const writeAct = (f, bytes) => { mkdirSync(f.stateDir, { recursive: true }); writeFileSync(join(f.stateDir, "activation.json"), bytes); };
const check = (f) => assess({ stateDir: f.stateDir, repoRoot: f.repoRoot, now: NOW });

test("round trip: what the printer builds, the checker reads as current", () => fixture((f) => {
  writeAct(f, activationBytes(f.build()));
  const r = check(f);
  assert.equal(r.verdict, "current");
  assert.ok(r.pins.every((p) => p.state === "current"));
}));

test("one changed pinned byte makes the printed activation stale, and names the file", () => fixture((f) => {
  writeAct(f, activationBytes(f.build()));
  writeFileSync(join(f.repoRoot, f.deps[2]), "one byte different\n");
  const r = check(f);
  assert.equal(r.verdict, "stale");
  assert.deepEqual(r.pins.filter((p) => p.state === "stale").map((p) => p.path), [f.deps[2]]);
}));

test("each pin tracks its own file: rewriting the dependencies moves only their pins", () => fixture((f) => {
  const pins = computePins(f.repoRoot);
  assert.equal(Object.keys(pins.dependency_sha256).length, f.deps.length);
  for (const rel of f.deps) writeFileSync(join(f.repoRoot, rel), `rewritten ${rel}\n`);
  const after = computePins(f.repoRoot);
  for (const rel of f.deps) assert.notEqual(after.dependency_sha256[rel], pins.dependency_sha256[rel]);
  assert.equal(after.publisher_sha256, pins.publisher_sha256);
  assert.equal(after.tick_sha256, pins.tick_sha256);
}));

test("the id and the not-before time are refused on the tick's own rules", () => fixture((f) => {
  for (const id of ["", "-leading", "has space", "a".repeat(129), "ünï", "x\n"]) assert.throws(() => f.build({ id }), /activation id/, JSON.stringify(id));
  for (const t of ["2026-11-27", "2026-11-27 09:00:00Z", "2026-11-27T09:00:00+01:00", "2026-11-27T09:00:00", "2026-02-30T00:00:00Z", "2026-13-01T00:00:00Z"]) assert.throws(() => f.build({ notBefore: t }), /not-before/, t);
  assert.throws(() => f.build({ notBefore: "2026-11-27T12:00:01Z" }), /future/);
  assert.equal(validateNotBefore("2026-11-27T12:00:00Z", NOW), "2026-11-27T12:00:00Z");
  assert.equal(validateNotBefore("2026-11-27T09:00:00.123456+00:00", NOW), "2026-11-27T09:00:00.123456+00:00");
  assert.equal(validateActivationId("a"), "a");
}));

test("an unreadable pinned file is refused, never pinned as anything", () => fixture((f) => {
  rmSync(join(f.repoRoot, f.deps[0]));
  assert.throws(() => f.build(), /unreadable/);
}));

test("building and printing never create the state directory", () => fixture((f) => {
  activationBytes(f.build());
  check(f);
  assert.equal(existsSync(f.stateDir), false);
  assert.equal(existsSync(dirname(f.stateDir)), false);
}));

test("the printed bytes are the activation object, enabled, with only the fields the tick reads", () => fixture((f) => {
  const v = JSON.parse(activationBytes(f.build()));
  assert.deepEqual(Object.keys(v).sort(), ["activation_id", "dependency_sha256", "enabled", "format", "not_before", "publisher_sha256", "tick_sha256"]);
  assert.equal(v.enabled, true);
  assert.match(v.tick_sha256, /^[0-9a-f]{64}$/);
}));
