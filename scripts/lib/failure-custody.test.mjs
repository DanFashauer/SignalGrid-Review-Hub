// Pure custody decisions: one replacement attempt of the same work, or one hold.
import test from "node:test";
import assert from "node:assert/strict";
import { decideFailureCustody } from "./failure-custody.mjs";

const HEAD = "a".repeat(40);
const failure = (overrides = {}) => ({
  stage: "provider-admission",
  cause: "provider_unreachable",
  issue: 297,
  workId: "work-297",
  attempt: 2,
  head: HEAD,
  custody: { owner: "original-lane" },
  evidence: ["provider failed before execution"],
  ...overrides,
});
const readback = (overrides = {}) => ({
  ownerState: "exited",
  remoteEffects: "none",
  currentHead: HEAD,
  destinations: [
    { name: "backup-a", available: true, privacyScope: "public", capacity: 1 },
    { name: "backup-b", available: true, privacyScope: "private", capacity: 2 },
  ],
  privacy: "public",
  refusal: "none",
  transient: false,
  delivered: false,
  ...overrides,
});
const TAKEOVER = {
  decision: "takeover", destination: "backup-a", attempt: 3, workId: "work-297", issue: 297,
};

const cases = [
  {
    name: "provider failure before work takes over the assigned work once",
    want: TAKEOVER,
  },
  {
    name: "settled interrupted work takes over with the same identity",
    failure: { stage: "execution", cause: "interrupted", evidence: ["owner exited after interruption"] },
    facts: { remoteEffects: "settled" },
    want: TAKEOVER,
  },
  {
    name: "still-running owner holds even when effects are settled",
    facts: { ownerState: "running", remoteEffects: "settled" },
    want: { decision: "hold", reason: "owner-running" },
  },
  {
    name: "expired owner with settled effects permits one takeover",
    facts: { ownerState: "expired", remoteEffects: "settled" },
    want: TAKEOVER,
  },
  {
    name: "unknown GitLab write holds until its effects are read back",
    failure: { stage: "publication", cause: "write_interrupted", evidence: ["GitLab write has no receipt"] },
    facts: { ownerState: "expired", remoteEffects: "unknown" },
    want: { decision: "hold", reason: "remote-effects-unknown" },
  },
  {
    name: "duplicate delivery holds instead of creating another attempt",
    facts: { delivered: true, remoteEffects: "settled" },
    want: { decision: "hold", reason: "already-delivered" },
  },
  {
    name: "changed HEAD holds the failed attempt",
    facts: { currentHead: "b".repeat(40) },
    want: { decision: "hold", reason: "head-changed" },
  },
  {
    name: "unavailable destination holds",
    facts: { destinations: [{ name: "backup-a", available: false, privacyScope: "public", capacity: 1 }] },
    want: { decision: "hold", reason: "no-eligible-destination" },
  },
  {
    name: "privacy refusal holds private work with only public destinations",
    facts: { privacy: "private", destinations: [{ name: "backup-a", available: true, privacyScope: "public", capacity: 1 }] },
    want: { decision: "hold", reason: "no-eligible-destination" },
  },
  {
    name: "publication refusal holds despite an eligible destination",
    facts: { refusal: "publication" },
    want: { decision: "hold", reason: "publication-refusal" },
  },
  {
    name: "transient SQLite lock without affected work needs no replacement",
    failure: { stage: "queue-read", cause: "sqlite_lock", issue: null, workId: null, evidence: ["SQLITE_BUSY before work selection"] },
    facts: { transient: true },
    want: { decision: "hold", reason: "no-replacement" },
  },
  {
    name: "security refusal holds",
    facts: { refusal: "security" },
    want: { decision: "hold", reason: "security-refusal" },
  },
  {
    name: "policy refusal holds",
    facts: { refusal: "policy" },
    want: { decision: "hold", reason: "policy-refusal" },
  },
  {
    name: "unknown owner holds rather than assuming it exited",
    facts: { ownerState: "unknown" },
    want: { decision: "hold", reason: "owner-unknown" },
  },
  {
    name: "private work skips public destinations and takes over locally",
    facts: { privacy: "private" },
    want: { decision: "takeover", destination: "backup-b", attempt: 3, workId: "work-297", issue: 297 },
  },
  {
    name: "destination selection skips unavailable and full entries in order",
    facts: { destinations: [
      { name: "offline", available: false, privacyScope: "private", capacity: 1 },
      { name: "full", available: true, privacyScope: "public", capacity: 0 },
      { name: "backup-b", available: true, privacyScope: "private", capacity: 2 },
      { name: "backup-a", available: true, privacyScope: "public", capacity: 1 },
    ] },
    want: { decision: "takeover", destination: "backup-b", attempt: 3, workId: "work-297", issue: 297 },
  },
  {
    name: "an empty destination list holds",
    facts: { destinations: [] },
    want: { decision: "hold", reason: "no-eligible-destination" },
  },
  {
    name: "a transient error with affected work still permits takeover",
    facts: { transient: true },
    want: TAKEOVER,
  },
  {
    name: "unknown privacy holds instead of treating work as public",
    facts: { privacy: undefined },
    want: { decision: "hold", reason: "privacy-unknown" },
  },
  {
    name: "missing refusal evidence holds",
    facts: { refusal: undefined },
    want: { decision: "hold", reason: "refusal-unknown" },
  },
  {
    name: "missing delivery evidence holds",
    facts: { delivered: undefined },
    want: { decision: "hold", reason: "delivery-unknown" },
  },
  {
    name: "missing head evidence holds even when both heads match",
    failure: { head: "" },
    facts: { currentHead: "" },
    want: { decision: "hold", reason: "head-unknown" },
  },
  {
    name: "nontransient failure without affected work holds",
    failure: { workId: null },
    want: { decision: "hold", reason: "no-work" },
  },
];

for (const marker of ["unresolved", "HEAD", "a".repeat(12), "A".repeat(40), " " + "a".repeat(40), "a".repeat(40) + "\n", "0".repeat(40), "g".repeat(40), "a".repeat(41)]) {
  cases.push({
    name: `matching non-commit head identity holds (${JSON.stringify(marker)})`,
    failure: { head: marker },
    facts: { currentHead: marker },
    want: { decision: "hold", reason: "head-unknown" },
  });
}
cases.push({
  name: "a malformed current head holds even when the recorded head is a full commit ID",
  facts: { currentHead: HEAD.slice(0, 12) },
  want: { decision: "hold", reason: "head-unknown" },
});
cases.push({
  name: "a stale but well-formed observed head holds as changed",
  facts: { currentHead: "b".repeat(40) },
  want: { decision: "hold", reason: "head-changed" },
});

for (const { name, failure: failed, facts, want } of cases) {
  test(name, () => {
    assert.deepEqual(decideFailureCustody(failure(failed), readback(facts)), want);
  });
}

test("the unknown-write assertion rejects a variant that takes over", () => {
  const failed = failure({ stage: "publication", cause: "write_interrupted" });
  const facts = readback({ ownerState: "expired", remoteEffects: "unknown" });
  const mustHold = (decide) => assert.deepEqual(decide(failed, facts), {
    decision: "hold", reason: "remote-effects-unknown",
  });
  mustHold(decideFailureCustody);
  // Deliberately unsafe variant: treat an unconfirmed write as settled.
  const unsafeVariant = (record, observed) => decideFailureCustody(record, { ...observed, remoteEffects: "settled" });
  assert.throws(() => mustHold(unsafeVariant), { code: "ERR_ASSERTION" });
});

test("takeover preserves a different work identity and increments its supplied attempt", () => {
  assert.deepEqual(decideFailureCustody(failure({ workId: "other-work", issue: "issue-298", attempt: 0 }), readback()), {
    decision: "takeover", destination: "backup-a", attempt: 1, workId: "other-work", issue: "issue-298",
  });
});

for (const attempt of [-1, 1.5, Number.MAX_SAFE_INTEGER]) {
  test(`an attempt that cannot safely increment holds (${attempt})`, () => {
    assert.deepEqual(decideFailureCustody(failure({ attempt }), readback()), {
      decision: "hold", reason: "invalid-attempt",
    });
  });
}

for (const capacity of [0, -1, NaN, Infinity, "1"]) {
  test(`a destination without positive finite numeric capacity holds (${capacity})`, () => {
    assert.deepEqual(decideFailureCustody(failure(), readback({ destinations: [
      { name: "backup-a", available: true, privacyScope: "public", capacity },
    ] })), { decision: "hold", reason: "no-eligible-destination" });
  });
}

test("decisions are repeatable and leave the failure and readback unchanged", () => {
  const failed = failure();
  const facts = readback();
  const before = structuredClone({ failed, facts });
  Object.freeze(failed.custody);
  Object.freeze(failed.evidence);
  Object.freeze(failed);
  facts.destinations.forEach(Object.freeze);
  Object.freeze(facts.destinations);
  Object.freeze(facts);
  assert.deepEqual(decideFailureCustody(failed, facts), TAKEOVER);
  assert.deepEqual(decideFailureCustody(failed, facts), TAKEOVER);
  assert.deepEqual({ failed, facts }, before);
});
