import assert from "node:assert/strict";
import test from "node:test";
import { createBeforeUnit, reduceAvailability } from "./usage-availability.mjs";

const NOW = 1_800_000_000_000;
const POLICY = { policySha256: "1".repeat(64), maxAgeMs: 60_000, rateLimitReachedTypes: ["fixture_rate_limit"] };
const SUBSCRIPTION = {
  issuerKind: "subscription",
  client: "codex-cli",
  provider: "codex",
  model: "fixture-upstream-codex-model",
  accountScope: "fixture-account-only",
  limitId: "fixture-shared-bucket",
  policySha256: POLICY.policySha256,
};
const PRODUCER = { id: "fixture-reader", version: "1", sourceSha256: "2".repeat(64) };
const REF = { sha256: "3".repeat(64), producerSha256: PRODUCER.sourceSha256 };
const REQUEST = {
  binding: {
    repository: "fixture/repo",
    taskId: "issue:1",
    taskSha256: "4".repeat(64),
    startingCommit: "5".repeat(40),
    routeSha256: "6".repeat(64),
  },
  unit: "pass:3",
  lane: "local-codex",
  head: "7".repeat(40),
  claimSha: "8".repeat(40),
  planning: false,
};
const PLANNING = { ...REQUEST, claimSha: null, planning: true };

function expected(binding = REQUEST, executorRef = SUBSCRIPTION) {
  return { binding, producer: PRODUCER, executorRef, normalModelSlug: "fixture-model-alias" };
}

function read(overrides = {}, binding = REQUEST, executorRef = SUBSCRIPTION) {
  return {
    binding,
    executorRef,
    observation: {
      producer: { ...PRODUCER, observationSha256: REF.sha256 },
      accountScope: executorRef.accountScope,
      limitId: executorRef.limitId,
      normalModelSlug: "fixture-model-alias",
      fullReadAtMs: NOW - 1000,
      observedAtMs: NOW - 1000,
      ordinaryUsageAllowed: true,
      spendControlReached: false,
      rateLimitReachedType: null,
      primary: null,
      secondary: null,
      credits: null,
      ...overrides,
    },
  };
}

const reduce = (observation = read(), selection = expected(), nowMs = NOW, policy = POLICY) =>
  reduceAvailability(observation, selection, nowMs, policy);
const window = (resetsAt, usedPercent = 100) => ({ usedPercent, windowDurationMins: 60, resetsAt });
const abundantCredits = { hasCredits: true, unlimited: true, balance: "100" };

test("no normalized host reader, no read, and async/failed reads remain unknown", () => {
  assert.equal(reduce(null).state, "unknown");
  assert.equal(createBeforeUnit()(REQUEST, SUBSCRIPTION).state, "unknown");
  for (const readObservation of [() => null, () => Promise.resolve(read()), () => { throw new Error("fixture"); }]) {
    const before = createBeforeUnit({ expectedForUnit: expected, readObservation, nowMs: () => NOW, policy: POLICY });
    assert.equal(before(REQUEST, SUBSCRIPTION).state, "unknown");
  }
});

test("fresh included usage can be available with zero add-on credits", () => {
  for (const balance of [0, "0", null]) {
    const result = reduce(read({ credits: { hasCredits: false, unlimited: false, balance } }));
    assert.deepEqual(result, {
      state: "available", reasonCode: "ordinary_usage_allowed", observationRef: REF,
      wakeAtMs: null, binding: REQUEST, executorRef: SUBSCRIPTION,
    });
  }
});

test("false ordinary permission is exhausted, null is unknown, and balances/percentages authorize neither", () => {
  for (const [ordinaryUsageAllowed, state] of [[false, "exhausted"], [null, "unknown"], [1, "unknown"]]) {
    const result = reduce(read({ ordinaryUsageAllowed, credits: abundantCredits, primary: window(null, 1) }));
    assert.equal(result.state, state);
    assert.equal(result.executorRef, null);
  }
});

test("explicit backend limit and spend restrictions override positive ordinary permission", () => {
  const capped = reduce(read({ spendControlReached: true, primary: window(NOW / 1000 + 15) }));
  assert.equal(capped.state, "exhausted");
  assert.equal(capped.reasonCode, "spend_control_reached");
  assert.equal(capped.wakeAtMs, null);
  const reached = reduce(read({ rateLimitReachedType: "fixture_rate_limit", primary: window(NOW / 1000 + 15) }));
  assert.equal(reached.state, "exhausted");
  assert.equal(reached.reasonCode, "rate_limit_reached");
  assert.equal(reached.wakeAtMs, NOW + 15_000);
  assert.equal(reduce(read({ spendControlReached: null })).state, "unknown");
  assert.equal(reduce(read({ rateLimitReachedType: "other" })).state, "unknown");
});

test("freshness boundary, timestamp contradictions and malformed policy refuse", () => {
  const boundary = NOW - POLICY.maxAgeMs;
  assert.equal(reduce(read({ fullReadAtMs: boundary + 1, observedAtMs: boundary + 1 })).state, "available");
  assert.equal(reduce(read({ fullReadAtMs: boundary, observedAtMs: boundary })).reasonCode, "usage_observation_stale");
  for (const nowMs of [NOW - 1001, null, Number.NaN]) assert.equal(reduce(read(), expected(), nowMs).state, "unknown");
  for (const invalid of [{ observedAtMs: NOW + 1 }, { fullReadAtMs: NOW }, { fullReadAtMs: String(NOW - 1000) }]) {
    assert.equal(reduce(read(invalid)).state, "unknown");
  }
  for (const policy of [null, { ...POLICY, maxAgeMs: 0 }, { ...POLICY, policySha256: "9".repeat(64) }]) {
    assert.equal(reduce(read(), expected(), NOW, policy).state, "unknown");
  }
});

test("producer, account, exact metered bucket, alias or host client mismatches refuse", () => {
  for (const overrides of [
    { producer: { ...PRODUCER, sourceSha256: "9".repeat(64), observationSha256: REF.sha256 } },
    { producer: { ...PRODUCER, observationSha256: "not-a-digest" } },
    { accountScope: "fixture-other-account" },
    { limitId: null },
    { limitId: "guessed-model-tier" },
    { normalModelSlug: "fixture-other-alias" },
  ]) {
    assert.equal(reduce(read(overrides)).reasonCode, "usage_binding_mismatch");
  }
  const otherClient = { ...SUBSCRIPTION, provider: "claude" };
  assert.equal(reduce(read({}, REQUEST, otherClient)).reasonCode, "usage_binding_mismatch");
  assert.equal(reduce(read({}, REQUEST, otherClient), expected(REQUEST, otherClient)).state, "unknown");
  assert.equal(reduce(read({ normalModelSlug: null }), { ...expected(), normalModelSlug: null }).state, "available");
});

test("client and upstream provider/model bind independently without adding a second quota bucket", () => {
  const cloudBuild = { ...REQUEST, unit: "pass:1", lane: "cloud-build" };
  const routed = { ...SUBSCRIPTION, provider: "claude", model: "fixture-upstream-claude-model" };
  const worker = { ...routed, client: "cloud-worker" };
  const localClaude = { ...REQUEST, lane: "local-claude" };
  const claudeCode = { ...routed, client: "claude-code" };
  assert.equal(reduce(read({}, REQUEST, routed), expected(REQUEST, routed)).state, "unknown");
  assert.equal(reduce(read({}, localClaude, claudeCode), expected(localClaude, claudeCode)).state, "available");
  assert.equal(reduce(read({}, localClaude, routed), expected(localClaude, routed)).state, "unknown");
  assert.equal(reduce(read({}, cloudBuild, routed), expected(cloudBuild, routed)).state, "available");
  for (const selection of [routed, worker]) {
    const denied = reduce(read({ ordinaryUsageAllowed: false }, cloudBuild, selection), expected(cloudBuild, selection));
    assert.equal(denied.state, "exhausted");
    assert.equal(denied.executorRef, null);
  }

  for (const mismatch of [worker, { ...routed, model: "fixture-other-upstream-model" }]) {
    assert.equal(reduce(read({}, cloudBuild, mismatch), expected(cloudBuild, routed)).reasonCode, "usage_binding_mismatch");
  }
  const { client, ...missingClient } = routed;
  const { model, ...missingModel } = routed;
  for (const invalid of [missingClient, missingModel, { ...routed, client: "unqualified-client" }, { ...routed, model: "" }]) {
    assert.equal(reduce(read({}, cloudBuild, invalid), expected(cloudBuild, invalid)).state, "unknown");
    assert.equal(reduce(read({}, cloudBuild, invalid), expected(cloudBuild, routed)).reasonCode, "usage_binding_mismatch");
  }

  let reads = 0;
  const before = createBeforeUnit({
    expectedForUnit: (binding) => expected(binding, routed),
    readObservation(binding, selection) {
      reads++;
      assert.deepEqual(selection.executorRef, routed);
      return read({}, binding, selection.executorRef);
    },
    nowMs: () => NOW,
    policy: POLICY,
  });
  assert.equal(before(REQUEST, routed).state, "unknown");
  assert.equal(before(cloudBuild, worker).state, "unknown");
  assert.equal(reads, 0);
  assert.equal(before(cloudBuild, routed).state, "available");
  assert.equal(reads, 1);
});

test("windows stay separate and only a future full-window reset is a wake hint", () => {
  const primary = window(NOW / 1000 + 30);
  const secondary = window(NOW / 1000 + 20);
  const reading = read({ ordinaryUsageAllowed: false, primary, secondary });
  assert.equal(reduce(reading).wakeAtMs, NOW + 20_000);
  const later = reduce(reading, expected(), NOW + 20_000);
  assert.equal(later.state, "exhausted");
  assert.equal(later.wakeAtMs, NOW + 30_000);
  const after = reduce(reading, expected(), NOW + 31_000);
  assert.equal(after.state, "exhausted");
  assert.equal(after.wakeAtMs, null);
  assert.equal(reduce(read({ ordinaryUsageAllowed: false, primary: window(NOW / 1000 + 10, 99) })).wakeAtMs, null);
});

test("null, wrong-unit, overflow and invalid reset values never become a wake hint", () => {
  for (const value of [null, NOW + 30_000, Number.MAX_SAFE_INTEGER, "1800000030", 1.3]) {
    const result = reduce(read({ ordinaryUsageAllowed: false, primary: window(value) }));
    assert.equal(result.state, "exhausted");
    assert.equal(result.wakeAtMs, null);
  }
});

test("sparse or incomplete full data cannot clear a denial or refresh prior permission", () => {
  for (const ordinaryUsageAllowed of [true, null]) {
    const result = reduce(read({ observedAtMs: NOW, ordinaryUsageAllowed }));
    assert.equal(result.state, "unknown");
  }
  assert.equal(reduce(read({ observedAtMs: NOW, ordinaryUsageAllowed: false })).state, "exhausted");
  const partial = read();
  delete partial.observation.spendControlReached;
  assert.equal(reduce(partial).state, "unknown");
  assert.equal(reduce(read({ observedAtMs: NOW, fullReadAtMs: NOW - POLICY.maxAgeMs })).reasonCode, "usage_observation_stale");
});

test("shared bucket aliases and raw multibucket reports never supply additive authority", () => {
  const duplicate = read({
    ordinaryUsageAllowed: false,
    primary: window(null, 60), secondary: window(null, 60),
  });
  assert.equal(reduce(duplicate).state, "exhausted");
  const raw = read({ rateLimitsByLimitId: { "fixture-shared-bucket": read().observation } });
  assert.equal(reduce(raw).state, "unknown");
  assert.equal(reduce(read({ ordinaryUsageAllowed: null, primary: window(null, 10), secondary: window(null, 10) })).state, "unknown");
});

test("read envelope and bind-time request must agree on claim tip, unit, lane, head and source digest", () => {
  const changed = [
    { ...REQUEST, claimSha: "9".repeat(40) }, { ...REQUEST, unit: "pass:2" },
    { ...REQUEST, lane: "local-claude" }, { ...REQUEST, head: "9".repeat(40) },
    { ...REQUEST, binding: { ...REQUEST.binding, routeSha256: "9".repeat(64) } }, PLANNING,
  ];
  for (const binding of changed) assert.equal(reduce(read({}, binding)).reasonCode, "usage_binding_mismatch");
  assert.equal(reduce(read({}, PLANNING), expected(PLANNING)).state, "available");
  assert.equal(reduce(read({}, { ...PLANNING, planning: false })).state, "unknown");
});

test("adapter rereads selected scope at the real tip and cannot reuse the positive preclaim fixture", () => {
  const requests = [];
  const before = createBeforeUnit({
    expectedForUnit: expected,
    readObservation(binding, selection) {
      assert.ok(Object.isFrozen(binding) && Object.isFrozen(binding.binding) && Object.isFrozen(selection.executorRef));
      assert.deepEqual(selection.binding, binding);
      requests.push(binding);
      return read({ ordinaryUsageAllowed: binding.planning }, binding);
    },
    nowMs: () => NOW,
    policy: POLICY,
  });
  assert.equal(before(PLANNING, SUBSCRIPTION).state, "available");
  const actual = before(REQUEST, SUBSCRIPTION);
  assert.equal(actual.state, "exhausted");
  assert.deepEqual(actual.binding, REQUEST);
  assert.equal(actual.executorRef, null);
  assert.deepEqual(requests, [PLANNING, REQUEST]);

  const prior = read({}, PLANNING);
  const cached = createBeforeUnit({ expectedForUnit: expected, readObservation: () => prior, nowMs: () => NOW, policy: POLICY });
  assert.equal(cached(REQUEST, SUBSCRIPTION).state, "unknown");
  const wrongExpected = createBeforeUnit({
    expectedForUnit: () => expected(PLANNING),
    readObservation: () => { assert.fail("wrong expected tip read account"); },
    nowMs: () => NOW,
    policy: POLICY,
  });
  assert.equal(wrongExpected(REQUEST, SUBSCRIPTION).reasonCode, "usage_binding_mismatch");
});

test("non-record objects and accessors refuse without reading getter, proxy or coercion", () => {
  let invoked = 0;
  const getter = read();
  Object.defineProperty(getter.observation, "ordinaryUsageAllowed", { enumerable: true, get() { invoked++; return true; } });
  const proxied = new Proxy(read().observation, { getOwnPropertyDescriptor() { invoked++; return null; } });
  const inherited = Object.create(read().observation);
  const reset = { valueOf() { invoked++; return NOW / 1000; } };
  for (const malformed of [{ ...getter }, { ...read(), observation: proxied }, { ...read(), observation: inherited },
    read({ primary: window(reset) })]) {
    assert.equal(reduce(malformed).state, "unknown");
  }
  assert.equal(invoked, 0);
});

test("local decision and wrong-kind issuer never request commercial account evidence", () => {
  let reads = 0;
  const before = createBeforeUnit({
    expectedForUnit: expected,
    readObservation: () => { reads++; return read(); },
    nowMs: () => NOW,
    policy: POLICY,
  });
  const decision = { ...REQUEST, unit: "decision", lane: "local-llm" };
  const local = { issuerKind: "local-decision", provider: "bonsai", policySha256: POLICY.policySha256 };
  assert.equal(before(decision, SUBSCRIPTION).state, "unknown");
  assert.equal(before(REQUEST, local).state, "unknown");
  assert.equal(before(REQUEST, { ...SUBSCRIPTION, issuerKind: "local-decision" }).state, "unknown");
  assert.equal(reduce(read({}, decision), expected(decision)).state, "unknown");
  assert.equal(reads, 0);
});

test("DR-071 failover scopes: a decision on a local Claude/Codex session and pass 2/3 on the cloud review lane read account evidence; nothing else widens", () => {
  const CLAUDE = { ...SUBSCRIPTION, client: "claude-code", provider: "claude", model: "fixture-claude" };
  const CLOUD = { ...SUBSCRIPTION, client: "cloud-worker", provider: "claude", model: "fixture-claude" };
  const state = (request, ref) => reduce(read({}, request, ref), expected(request, ref)).state;
  assert.equal(state({ ...REQUEST, unit: "decision", lane: "local-claude" }, CLAUDE), "available");
  assert.equal(state({ ...REQUEST, unit: "decision", lane: "local-codex" }, SUBSCRIPTION), "available");
  assert.equal(state({ ...REQUEST, unit: "pass:2", lane: "cloud-review" }, CLOUD), "available");
  assert.equal(state({ ...REQUEST, unit: "pass:3", lane: "cloud-review" }, { ...CLOUD, provider: "codex" }), "available");
  for (const [request, ref] of [
    [{ ...REQUEST, unit: "decision", lane: "local-llm" }, CLAUDE],
    [{ ...REQUEST, unit: "decision", lane: "local-claude" }, SUBSCRIPTION],
    [{ ...REQUEST, unit: "decision", lane: "cloud-review" }, CLOUD],
    [{ ...REQUEST, unit: "decision", lane: "cloud-build" }, CLOUD],
    [{ ...REQUEST, unit: "pass:2", lane: "cloud-review" }, CLAUDE],
    [{ ...REQUEST, unit: "pass:1", lane: "cloud-review" }, CLOUD],
    [{ ...REQUEST, unit: "pass:4", lane: "cloud-review" }, CLOUD],
  ]) assert.equal(state(request, ref), "unknown", `${request.unit} on ${request.lane} via ${ref.client}`);
});
