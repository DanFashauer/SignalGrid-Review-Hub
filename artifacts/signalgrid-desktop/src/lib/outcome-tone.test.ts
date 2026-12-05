/**
 * Proof for `outcome-tone.ts`.
 *
 * The property under test is the one the source states: an unrecognised verdict
 * resolves to the RESTRICTIVE tone. "Unrecognised" includes a verdict spelled
 * like a name inherited from `Object.prototype` (`toString`, `constructor`,
 * `__proto__`). An index read into an ordinary object finds those names on the
 * prototype chain and returns a function or an object, not `undefined`, so a
 * `??` fallback alone never fires. The real verdicts and the fail modes must
 * keep exactly the tones they already had.
 *
 * Run from artifacts/signalgrid-desktop:
 *   node --test src/lib/outcome-tone.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { OUTCOME_TONE, failModeTone, outcomeTone } from "./outcome-tone.ts";

const RESTRICT_TONE = "text-status-restrict";
const FAIL_CLOSED_TONE =
  "border-status-allow/20 bg-status-allow/5 text-status-allow";
const HAZARD_TONE = "border-status-deny/20 bg-status-deny/5 text-status-deny";

for (const inherited of ["toString", "constructor", "__proto__"]) {
  test(`outcomeTone(${JSON.stringify(inherited)}) is the restrictive tone`, () => {
    assert.equal(outcomeTone(inherited), RESTRICT_TONE);
  });
}

test("outcomeTone: every own name of Object.prototype is the restrictive tone", () => {
  const names = Object.getOwnPropertyNames(Object.prototype);
  // Guard against a vacuous sweep: the loop below must actually see the names.
  assert.ok(names.includes("toString") && names.includes("constructor"));
  for (const name of names) {
    assert.equal(
      outcomeTone(name),
      RESTRICT_TONE,
      `outcomeTone(${JSON.stringify(name)})`,
    );
  }
});

test("outcomeTone: the real verdicts keep their tones", () => {
  assert.equal(outcomeTone("deny"), "text-status-deny");
  assert.equal(outcomeTone("allow"), "text-status-allow");
  assert.equal(outcomeTone("step-up"), "text-status-step-up");
  assert.equal(outcomeTone("restrict"), "text-status-restrict");
});

test("outcomeTone matches OUTCOME_TONE on each of its four own keys", () => {
  assert.deepEqual(Object.keys(OUTCOME_TONE).sort(), [
    "allow",
    "deny",
    "restrict",
    "step-up",
  ]);
  for (const [verdict, tone] of Object.entries(OUTCOME_TONE)) {
    assert.equal(outcomeTone(verdict), tone);
  }
});

for (const unknown of ["", "step_up", "bogus", "Allow"]) {
  test(`outcomeTone(${JSON.stringify(unknown)}) is the restrictive tone`, () => {
    assert.equal(outcomeTone(unknown), RESTRICT_TONE);
  });
}

test('failModeTone("fail-closed") is the allow tone', () => {
  assert.equal(failModeTone("fail-closed"), FAIL_CLOSED_TONE);
});

for (const failMode of ["fail-open", "", "Fail-Closed"]) {
  test(`failModeTone(${JSON.stringify(failMode)}) is the hazard tone`, () => {
    assert.equal(failModeTone(failMode), HAZARD_TONE);
  });
}
