/**
 * Pins the current behaviour of `./outcome-tone.ts`: the badge tone and chart
 * fill each verdict gets, the hatch geometry, the stack order, and the fallback
 * for a verdict this tree does not recognise, which must be the RESTRICTIVE tone
 * and never a neutral one.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { HATCH_PATTERN, OUTCOME_ORDER, chartFill, hatchPatternId, outcomeBadgeTone } from "./outcome-tone.ts";

test("outcomeBadgeTone gives each known verdict its own badge tone", () => {
  assert.equal(outcomeBadgeTone("allow"), "bg-status-allow");
  assert.equal(outcomeBadgeTone("step-up"), "bg-status-step-up");
  assert.equal(outcomeBadgeTone("restrict"), "bg-status-restrict");
  assert.equal(outcomeBadgeTone("deny"), "bg-status-deny");
});

test("outcomeBadgeTone resolves an unrecognised verdict to the restrictive tone", () => {
  // The underscore spelling is not how the control-plane API spells step-up.
  assert.equal(outcomeBadgeTone("step_up"), "bg-status-restrict");
  // A missing verdict.
  assert.equal(outcomeBadgeTone(""), "bg-status-restrict");
  // Keys inherited from Object.prototype are not verdicts.
  assert.equal(outcomeBadgeTone("toString"), "bg-status-restrict");
  assert.equal(outcomeBadgeTone("constructor"), "bg-status-restrict");
  assert.equal(outcomeBadgeTone("__proto__"), "bg-status-restrict");
  // A verdict outside the four-verdict vocabulary.
  assert.equal(outcomeBadgeTone("escalate"), "bg-status-restrict");
});

test("chartFill hatches restrict and paints deny solid from the shared deny token", () => {
  assert.equal(chartFill("restrict"), "url(#sg-hatch-chart-restrict)");
  assert.equal(chartFill("deny"), "hsl(var(--decision-deny))");
  assert.notEqual(chartFill("restrict"), chartFill("deny"));
  assert.equal(chartFill("allow"), "hsl(var(--decision-allow))");
  assert.equal(chartFill("step-up"), "hsl(var(--decision-review))");
  assert.equal(chartFill("restrict", "legend"), "url(#sg-hatch-legend-restrict)");
});

test("hatchPatternId scopes the id so chart and legend patterns stay distinct", () => {
  assert.equal(hatchPatternId("deny", "legend"), "sg-hatch-legend-deny");
  assert.equal(hatchPatternId("restrict"), "sg-hatch-chart-restrict");
});

test("HATCH_PATTERN leaves gaps and OUTCOME_ORDER runs least to most restrictive", () => {
  assert.ok(HATCH_PATTERN.stripeWidth < HATCH_PATTERN.size, "the hatch stripe must be narrower than its tile");
  assert.deepEqual(OUTCOME_ORDER, ["allow", "step-up", "restrict", "deny"]);
});
