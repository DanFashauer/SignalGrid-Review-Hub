// The checker answers one question for the machine that holds the private activation: are its
// pins still the files on disk? Every case builds its OWN state and its OWN repository copy.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { assess, render, pinnedDependencies, EXIT, TICK, PUBLISHER } from "./brain-activation-check.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const NOW = Date.UTC(2026, 10, 26, 12, 0, 0);
const sha = (b) => createHash("sha256").update(b).digest("hex");

function fixture(run) {
  const root = mkdtempSync(join(tmpdir(), "brain-activation-check-"));
  try {
    const repoRoot = join(root, "repo"), stateDir = join(root, "state");
    mkdirSync(stateDir, { recursive: true });
    const deps = pinnedDependencies(readFileSync(join(repo, TICK), "utf8"));
    assert.ok(deps && deps.length >= 6, "the real tick still declares its pinned dependency list");
    const files = [TICK, PUBLISHER, ...deps];
    for (const rel of files) {
      mkdirSync(dirname(join(repoRoot, rel)), { recursive: true });
      writeFileSync(join(repoRoot, rel), rel === TICK ? readFileSync(join(repo, TICK)) : `own copy of ${rel}\n`);
    }
    const live = (rel) => sha(readFileSync(join(repoRoot, rel)));
    const activation = {
      format: "signalgrid-brain-publication-activation/v1", enabled: true, activation_id: "fixture",
      not_before: "2026-11-01T00:00:00Z", publisher_sha256: live(PUBLISHER), tick_sha256: live(TICK),
      dependency_sha256: Object.fromEntries(deps.map((d) => [d, live(d)])),
    };
    const write = (value) => writeFileSync(join(stateDir, "activation.json"), typeof value === "string" ? value : JSON.stringify(value) + "\n");
    write(activation);
    return run({ root, repoRoot, stateDir, deps, activation, write, check: () => assess({ stateDir, repoRoot, now: NOW }) });
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test("an activation whose pins equal the files reads current", () => fixture((f) => {
  const r = f.check();
  assert.equal(r.verdict, "current");
  assert.ok(r.pins.every((p) => p.state === "current"));
  assert.equal(EXIT[r.verdict], 0);
}));

test("a landing that changes the tick makes the activation stale, and names the tick", () => fixture((f) => {
  writeFileSync(join(f.repoRoot, TICK), readFileSync(join(f.repoRoot, TICK), "utf8") + "\n# a later landing\n");
  const r = f.check();
  assert.equal(r.verdict, "stale");
  assert.deepEqual(r.pins.filter((p) => p.state === "stale").map((p) => p.path), [TICK]);
  assert.equal(EXIT[r.verdict], 1);
  assert.match(render(r), /VERDICT: STALE/);
}));

test("a changed dependency or publisher is stale and named", () => fixture((f) => {
  writeFileSync(join(f.repoRoot, f.deps[3]), "changed\n");
  writeFileSync(join(f.repoRoot, PUBLISHER), "changed\n");
  const stale = f.check().pins.filter((p) => p.state === "stale").map((p) => p.path).sort();
  assert.deepEqual(stale, [PUBLISHER, f.deps[3]].sort());
}));

test("no activation file is not-activated, never current", () => fixture((f) => {
  rmSync(join(f.stateDir, "activation.json"));
  const r = f.check();
  assert.equal(r.verdict, "not-activated");
  assert.equal(EXIT[r.verdict], 1);
}));

test("enabled false is switched-off", () => fixture((f) => {
  f.write({ ...f.activation, enabled: false });
  assert.equal(f.check().verdict, "switched-off");
}));

test("unknown never reads as current", () => fixture((f) => {
  const cases = [
    ["not JSON", "{"],
    ["an array", "[]"],
    ["another format", { ...f.activation, format: "something-else" }],
    ["enabled is a string", { ...f.activation, enabled: "true" }],
    ["a missing tick pin", (() => { const a = { ...f.activation }; delete a.tick_sha256; return a; })()],
    ["a malformed pin", { ...f.activation, publisher_sha256: "abc" }],
    ["a dependency pin missing", { ...f.activation, dependency_sha256: Object.fromEntries(f.deps.slice(1).map((d) => [d, f.activation.dependency_sha256[d]])) }],
    ["an extra dependency pin", { ...f.activation, dependency_sha256: { ...f.activation.dependency_sha256, "scripts/other.mjs": "0".repeat(64) } }],
    ["a cutover in the future", { ...f.activation, not_before: "2027-01-01T00:00:00Z" }],
    ["a malformed cutover", { ...f.activation, not_before: "yesterday" }],
  ];
  for (const [label, value] of cases) {
    f.write(value);
    const r = f.check();
    assert.equal(r.verdict, "unknown", label);
    assert.equal(EXIT[r.verdict], 2, label);
  }
}));

test("a pinned file that cannot be read is unknown, not stale and not current", () => fixture((f) => {
  rmSync(join(f.repoRoot, f.deps[0]));
  assert.equal(f.check().verdict, "unknown");
}));

test("a symlinked activation is not followed", () => fixture((f) => {
  const real = join(f.root, "elsewhere.json");
  writeFileSync(real, JSON.stringify(f.activation));
  rmSync(join(f.stateDir, "activation.json"));
  symlinkSync(real, join(f.stateDir, "activation.json"));
  assert.equal(f.check().verdict, "unknown");
}));

test("the report carries no hash, no state path and nothing from the private file", () => fixture((f) => {
  f.write({ ...f.activation, activation_id: "PRIVATE-ID-7731", tick_sha256: "0".repeat(64) });
  const text = render(f.check());
  assert.doesNotMatch(text, /[0-9a-f]{16,}/);
  assert.ok(!text.includes(f.stateDir) && !text.includes(f.root));
  assert.ok(!text.includes("PRIVATE-ID-7731"));
}));

test("the dependency list is read from the tick's own literal and refuses a shape it does not know", () => {
  assert.deepEqual(pinnedDependencies("x\nDEPENDENCIES = ('a/b.mjs', 'c.sh')\ny\n"), ["a/b.mjs", "c.sh"]);
  assert.equal(pinnedDependencies("DEPENDENCIES = ('a', other())\n"), null);
  assert.equal(pinnedDependencies("DEPENDENCIES = ('a', 'a')\n"), null);
  assert.equal(pinnedDependencies("nothing here\n"), null);
});
