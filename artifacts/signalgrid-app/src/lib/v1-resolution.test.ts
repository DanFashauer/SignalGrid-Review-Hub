import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";

// Pins the console's reader for `GET /v1/decisions/{id}/resolution`. The route is
// deferred in the launch profile, so the reader asks for it on review-demo only.
// A plan it cannot read is refused by name: "no steps" and "could not read the
// steps" are different answers, so a malformed plan never comes back as empty.
//
// PLANS holds what the api-server returned for its review-demo seed decisions.
// fetch is stubbed before the import, so no request reaches the network.

const sent: { url: string; authorization: string | undefined }[] = [];
let body: unknown;

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  const headers = (init?.headers ?? {}) as Record<string, string>;
  sent.push({ url: String(input), authorization: headers.authorization });
  return { ok: true, json: async () => body };
}) as unknown as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

const { V1ResolutionPlanError, V1ReviewDemoOnlyError, getResolutionV1, setV1Profile, setV1TokenSource } = await import("./v1.ts");

const step = (order: number, reasonCode: string, resolutionClass: string, audience: string, channel: string, action: string) => ({
  order, reasonCode, audience, channel, resolutionClass, action, clears: reasonCode,
});

const PLANS = {
  stale: {
    decisionId: "dec_stale",
    outcome: "step_up",
    summaryForWorker: "You can resolve this yourself in a moment — complete the step below and retry.",
    summaryForOperator: "STEP_UP · path=self_service · 1 self-service, 0 approval-gated, 0 manual. All actions are approval-gated and simulated.",
    steps: [step(1, "POSTURE_STALE", "auto_proposed", "worker", "device_prompt", "Reconnect the device (or return it to its dock) to refresh its compliance check, then retry.")],
    autoResolvable: true,
    path: "self_service",
    unresolvedCodes: [],
  },
  noncompliant: {
    decisionId: "dec_noncompliant",
    outcome: "restrict",
    summaryForWorker: "This needs a quick approval from your operator/IT before you can continue.",
    summaryForOperator: "RESTRICT · path=assisted · 0 self-service, 1 approval-gated, 0 manual. All actions are approval-gated and simulated.",
    steps: [step(1, "DEVICE_NONCOMPLIANT", "requires_approval", "operator", "itsm_ticket", "Approve a compliance remediation request to the device-management owner, then re-evaluate.")],
    autoResolvable: true,
    path: "assisted",
    unresolvedCodes: [],
  },
  unmanaged: {
    decisionId: "dec_unmanaged",
    outcome: "restrict",
    summaryForWorker: "Access is blocked (restrict) and needs a person to review — see the guidance below.",
    summaryForOperator: "RESTRICT · path=escalation · 0 self-service, 2 approval-gated, 0 manual. All actions are approval-gated and simulated. 1 reason code(s) have no resolution step and need a person: BADGE_NOT_PRESENT.",
    steps: [
      step(1, "DEVICE_UNMANAGED", "requires_approval", "operator", "itsm_ticket", "Approve an enrolment request, or direct the worker to a managed device."),
      step(2, "ENCRYPTION_REQUIRED_FOR_WORKFLOW", "requires_approval", "operator", "operator_console", "Approve an encryption-enforcement request for this device."),
    ],
    autoResolvable: false,
    path: "escalation",
    unresolvedCodes: ["BADGE_NOT_PRESENT"],
  },
  disabled: {
    decisionId: "dec_disabled",
    outcome: "deny",
    summaryForWorker: "Access is blocked (deny) and needs a person to review — see the guidance below.",
    summaryForOperator: "DENY · path=escalation · 0 self-service, 0 approval-gated, 1 manual. All actions are approval-gated and simulated.",
    steps: [step(1, "IDENTITY_DISABLED", "manual_only", "operator", "notify_owner", "Route to the identity/access owner: the account is disabled and needs human review.")],
    autoResolvable: false,
    path: "escalation",
    unresolvedCodes: [],
  },
  allowed: {
    decisionId: "dec_allowed",
    outcome: "allow",
    summaryForWorker: "Access needs another look (allow). There's no self-service step for this one — retry, or ask your operator/IT to review.",
    summaryForOperator: "ALLOW · path=self_service · 0 self-service, 0 approval-gated, 0 manual. All actions are approval-gated and simulated.",
    steps: [],
    autoResolvable: false,
    path: "self_service",
    unresolvedCodes: [],
  },
};

const refuses = (id: string, reason: string) =>
  assert.rejects(getResolutionV1(id), (err: unknown) => {
    assert.ok(err instanceof V1ResolutionPlanError, `expected V1ResolutionPlanError, got ${String(err)}`);
    assert.equal(err.reason, reason);
    return true;
  });

beforeEach(() => {
  sent.length = 0;
  body = undefined;
  setV1TokenSource(null);
  setV1Profile("review-demo");
});

for (const plan of [PLANS.stale, PLANS.noncompliant, PLANS.unmanaged, PLANS.disabled]) {
  test(`reads the ${plan.outcome} plan of ${plan.decisionId} whole`, async () => {
    body = { resolution: plan };
    assert.deepEqual(await getResolutionV1(plan.decisionId), { kind: "plan", plan });
    assert.deepEqual(sent, [
      { url: `/api/v1/decisions/${plan.decisionId}/resolution`, authorization: "Bearer sgk_demo_northwind_operator" },
    ]);
  });
}

test("a code the planner has no step for survives as unresolved", async () => {
  body = { resolution: PLANS.unmanaged };
  const read = await getResolutionV1("dec_unmanaged");
  assert.ok(read.kind === "plan");
  assert.deepEqual(read.plan.unresolvedCodes, ["BADGE_NOT_PRESENT"]);
});

test("an allow has nothing to resolve, and its worker text is not passed on", async () => {
  body = { resolution: PLANS.allowed };
  assert.deepEqual(await getResolutionV1("dec_allowed"), { kind: "nothing_to_resolve", decisionId: "dec_allowed" });
});

test("outside review-demo it refuses by name and sends nothing, signed in or not", async () => {
  setV1Profile("shared-device-gateway");
  body = { resolution: PLANS.stale };
  for (const source of [null, () => "sgk_session_token_abc"]) {
    setV1TokenSource(source);
    await assert.rejects(getResolutionV1("dec_stale"), (err: unknown) => {
      assert.ok(err instanceof V1ReviewDemoOnlyError);
      assert.equal(err.code, "review_demo_only");
      return true;
    });
  }
  assert.equal(sent.length, 0);
});

test("on review-demo the bearer still comes from a registered source", async () => {
  setV1TokenSource(() => "sgk_session_token_abc");
  body = { resolution: PLANS.stale };
  await getResolutionV1("dec_stale");
  assert.deepEqual(sent.map((s) => s.authorization), ["Bearer sgk_session_token_abc"]);
});

test("a missing plan is refused", async () => {
  for (const answer of [null, {}, { resolution: null }, { resolution: [] }, { resolution: "none" }]) {
    body = answer;
    await refuses("dec_stale", "plan_missing");
  }
});

test("a plan for another decision is refused, an allow included", async () => {
  body = { resolution: PLANS.noncompliant };
  await refuses("dec_stale", "decision_mismatch");
  body = { resolution: PLANS.allowed };
  await refuses("dec_stale", "decision_mismatch");
});

// One field of a good plan is broken at a time.
const without = (key: string): Record<string, unknown> => {
  const copy: Record<string, unknown> = { ...PLANS.stale };
  delete copy[key];
  return copy;
};
const staleStep = PLANS.stale.steps[0];
const BROKEN: [string, unknown, string][] = [
  ["steps missing", without("steps"), "steps_not_a_list"],
  ["steps an object", { ...PLANS.stale, steps: {} }, "steps_not_a_list"],
  ["unresolvedCodes missing", without("unresolvedCodes"), "unresolved_codes_not_a_list"],
  ["unresolvedCodes a string", { ...PLANS.stale, unresolvedCodes: "BADGE_NOT_PRESENT" }, "unresolved_codes_not_a_list"],
  ["an unresolved code that is not text", { ...PLANS.disabled, decisionId: "dec_stale", unresolvedCodes: [null] }, "unresolved_codes_not_a_list"],
  ["an unknown resolutionClass", { ...PLANS.stale, steps: [{ ...staleStep, resolutionClass: "auto_applied" }] }, "unknown_resolution_class"],
  ["an unknown resolutionClass in a later step", { ...PLANS.stale, steps: [staleStep, { ...staleStep, resolutionClass: undefined }] }, "unknown_resolution_class"],
  ["a step that is null", { ...PLANS.stale, steps: [null] }, "step_unreadable"],
  ["a step with no action", { ...PLANS.stale, steps: [{ ...staleStep, action: undefined }] }, "step_unreadable"],
  ["autoResolvable true with an unresolved code", { ...PLANS.stale, unresolvedCodes: ["BADGE_NOT_PRESENT"] }, "auto_resolvable_with_unresolved_codes"],
  ["autoResolvable not a boolean", { ...PLANS.stale, autoResolvable: "true", unresolvedCodes: ["BADGE_NOT_PRESENT"] }, "plan_field_unreadable"],
  ["an unknown outcome", { ...PLANS.stale, outcome: "allowed" }, "plan_field_unreadable"],
  ["an unknown path", { ...PLANS.stale, path: "automatic" }, "plan_field_unreadable"],
  ["no worker summary", without("summaryForWorker"), "plan_field_unreadable"],
  ["an allow that carries an unresolved code", { ...PLANS.allowed, decisionId: "dec_stale", unresolvedCodes: ["BADGE_NOT_PRESENT"] }, "allow_with_unresolved_codes"],
  ["an allow with no steps list", { ...without("steps"), outcome: "allow" }, "steps_not_a_list"],
];
for (const [name, plan, reason] of BROKEN) {
  test(`refused, never read as empty: ${name}`, async () => {
    body = { resolution: plan };
    await refuses("dec_stale", reason);
  });
}
