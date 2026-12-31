/**
 * Internal-consistency pins for the two tables in `route-owner.ts`.
 *
 * `route-owner.test.ts` pins `routeOwnersFor`. This file pins the tables it
 * reads. Every owner id in `ROUTE_OWNER_BY_REASON_CODE` must be a role in
 * `OWNER_ROLE_LABELS`. If the two drift apart, `routeOwnersFor` does not
 * fail: it shows the raw id as the label and an empty `covers`. So the drift
 * is caught here instead.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { OWNER_ROLE_LABELS, ROUTE_OWNER_BY_REASON_CODE } from "./route-owner.ts";

test("every ROUTE_OWNER_BY_REASON_CODE value is an own key of OWNER_ROLE_LABELS", () => {
  // Own keys only: an inherited name such as `constructor` is not a role.
  const missing = Object.values(ROUTE_OWNER_BY_REASON_CODE).filter(
    (ownerId) => !Object.hasOwn(OWNER_ROLE_LABELS, ownerId),
  );
  assert.deepEqual(missing, []);
});

// TRIPWIRE COUNTS. 9 roles, 38 reason codes and 6 distinct owner roles are
// today's table sizes. They are asserted on purpose so that a change in the
// size of either table, or in how many roles the codes use, is seen. They do
// not catch a renamed code or a code moved between roles already in use.
// If a deliberate change to either table in route-owner.ts moves these
// counts, update the numbers here in the same pull request.

test("OWNER_ROLE_LABELS role count is pinned and every role has a non-empty label and covers", () => {
  const roles = Object.entries(OWNER_ROLE_LABELS);
  assert.equal(roles.length, 9);
  for (const [id, role] of roles) {
    assert.ok(typeof role.label === "string" && role.label.trim() !== "", `${id} has an empty label`);
    assert.ok(typeof role.covers === "string" && role.covers.trim() !== "", `${id} has an empty covers`);
  }
});

test("ROUTE_OWNER_BY_REASON_CODE reason-code count and distinct-owner count are pinned", () => {
  assert.equal(Object.keys(ROUTE_OWNER_BY_REASON_CODE).length, 42); // +BADGE_RETRY_EXHAUSTED_MFA, +BADGE_ISSUES_REAUTH (#265, DR-079), +BADGE_NOT_PRESENT (#263, DR-071), +SHIFT_CONTEXT_UNVERIFIED (#295, DR-075)
  assert.equal(new Set(Object.values(ROUTE_OWNER_BY_REASON_CODE)).size, 6);
});
