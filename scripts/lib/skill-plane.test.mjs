// Pins splitSkillPlane's contract: a first-party declaration must name a tracked skill directory.
// Run by the shared scripts/lib suite (preflight + CI).
import test from "node:test";
import assert from "node:assert/strict";
import { firstPartySkillDirsIn, splitSkillPlane } from "./skill-plane.mjs";

const row = (d) => `> | \`${d}/\` | 2026-01-01 | note |`;
const md = [row("alpha"), row("beta")].join("\n");

test("first-party rows are parsed from the carve-out table", () => {
  assert.deepEqual(firstPartySkillDirsIn(md), ["alpha", "beta"]);
});

test("vendored is tracked minus first-party", () => {
  const got = splitSkillPlane(["alpha", "beta", "up1", "up2"], md);
  assert.deepEqual(got.firstParty, ["alpha", "beta"]);
  assert.deepEqual(got.vendored, ["up1", "up2"]);
});

test("an untracked first-party declaration is rejected", () => {
  assert.throws(() => splitSkillPlane(["alpha", "up1"], md), /beta/);
});

test("a table that parses to zero rows is rejected", () => {
  assert.throws(() => splitSkillPlane(["alpha"], "no table here"), /zero rows/);
});
