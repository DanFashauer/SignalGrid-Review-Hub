// otherLane(): an explicit value that is not a canonical transport lane is refused, never
// silently mapped to the Mac. Explicit undefined keeps the documented default argument.
import { test } from "node:test";
import assert from "node:assert/strict";
import { otherLane, currentLane } from "../../../lib/lane-identity.mjs";

test("canonical lanes map to each other and round-trip", () => {
  assert.equal(otherLane("mac"), "cloud");
  assert.equal(otherLane("cloud"), "mac");
  assert.equal(otherLane(otherLane("mac")), "mac");
  assert.equal(otherLane(otherLane("cloud")), "cloud");
});

test("explicit undefined and no argument use the current lane default", () => {
  assert.equal(otherLane(), otherLane(currentLane()));
  assert.equal(otherLane(undefined), otherLane(currentLane()));
});

for (const [name, value] of [
  ["unknown string", "linux"],
  ["wrong-case string", "Mac"],
  ["empty string", ""],
  ["null", null],
  ["number", 1],
  ["object", {}],
]) {
  test(`refuses ${name} with TypeError`, () => {
    assert.throws(() => otherLane(value), TypeError);
  });
}
