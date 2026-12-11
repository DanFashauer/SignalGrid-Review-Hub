import { types } from "node:util";

// This module consumes observations from a qualified host. The public repository
// does not provide an account reader or authorize API credit use.
const DIGEST = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40}$/;
const TOKEN = /^[!-~]{1,256}$/;
const UNITS = ["decision", "pass:1", "pass:2", "pass:3", "pass:4"];
const CLIENTS = ["codex-cli", "claude-code", "cloud-worker"];

const stringMatching = (value, pattern) => typeof value === "string" && pattern.test(value);
const token = (value) => stringMatching(value, TOKEN);
const digest = (value) => stringMatching(value, DIGEST);
const commit = (value) => stringMatching(value, COMMIT);
const timestamp = (value) => Number.isSafeInteger(value) && value >= 0;
const positiveInteger = (value) => Number.isSafeInteger(value) && value > 0;
const nullableBoolean = (value) => value === null || typeof value === "boolean";

function record(value, keys) {
  if (value === null || typeof value !== "object" || types.isProxy(value) || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype) return null;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).length !== keys.length) return null;
  const entries = [];
  for (const key of keys) {
    const descriptor = Object.hasOwn(descriptors, key) && descriptors[key];
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) return null;
    entries.push([key, descriptor.value]);
  }
  return Object.fromEntries(entries);
}

function requestSnapshot(value) {
  const request = record(value, ["binding", "unit", "lane", "head", "claimSha", "planning"]);
  if (!request || !UNITS.includes(request.unit) || !token(request.lane) || !commit(request.head)) return null;
  if (request.planning === true ? request.claimSha !== null : request.planning !== false || !commit(request.claimSha)) return null;
  const binding = record(request.binding, ["repository", "taskId", "taskSha256", "startingCommit", "routeSha256"]);
  if (!binding || !token(binding.repository) || !token(binding.taskId) || !digest(binding.taskSha256)
    || !commit(binding.startingCommit) || !digest(binding.routeSha256)) return null;
  return Object.freeze({ ...request, binding: Object.freeze(binding) });
}

function equalFields(a, b) {
  return Object.entries(b).every(([key, value]) => a[key] === value);
}

function equalRequest(a, b) {
  return a.unit === b.unit && a.lane === b.lane && a.head === b.head && a.claimSha === b.claimSha
    && a.planning === b.planning && equalFields(a.binding, b.binding);
}

function executorSnapshot(value) {
  const executor = record(value, ["issuerKind", "client", "provider", "model", "accountScope", "limitId", "policySha256"]);
  if (!executor || executor.issuerKind !== "subscription" || !CLIENTS.includes(executor.client)
    || !["claude", "codex"].includes(executor.provider) || !token(executor.model) || !token(executor.accountScope)
    || !token(executor.limitId) || !digest(executor.policySha256)) return null;
  return Object.freeze(executor);
}

// Failover (DR-072): a decision may be re-issued on a local Claude or Codex session when Bonsai cannot run,
// and pass 2 or pass 3 on the cloud review lane (a cloud worker, the cloud account) to keep the two passes on
// different providers. Both are still per-unit account observations; nothing here admits anything by itself.
function subscriptionScope({ unit, lane }, { client, provider }) {
  if (unit === "pass:1") return lane === "cloud-build";
  if (unit === "pass:4") return lane === "cloud-final";
  const local = (lane === "local-codex" && client === "codex-cli" && provider === "codex")
    || (lane === "local-claude" && client === "claude-code" && provider === "claude");
  if (unit === "decision") return local;
  if (unit !== "pass:2" && unit !== "pass:3") return false;
  return local || (lane === "cloud-review" && client === "cloud-worker");
}

function producerSnapshot(value, observed = false) {
  const keys = ["id", "version", "sourceSha256"];
  if (observed) keys.push("observationSha256");
  const producer = record(value, keys);
  if (!producer || !token(producer.id) || !token(producer.version) || !digest(producer.sourceSha256)
    || (observed && !digest(producer.observationSha256))) return null;
  return Object.freeze(producer);
}

function expectedSnapshot(value, request, selectedExecutorRef) {
  const expected = record(value, ["binding", "producer", "executorRef", "normalModelSlug"]);
  if (!expected || !(expected.normalModelSlug === null || token(expected.normalModelSlug))) return null;
  const binding = requestSnapshot(expected.binding);
  const producer = producerSnapshot(expected.producer);
  const executorRef = executorSnapshot(expected.executorRef);
  if (!binding || !producer || !executorRef || (request && !equalRequest(binding, request))) return null;
  if (selectedExecutorRef !== undefined) {
    const selected = executorSnapshot(selectedExecutorRef);
    if (!selected || !equalFields(selected, executorRef)) return null;
  }
  // Local fit belongs to the existing qualified local host, not this account reader.
  if (!subscriptionScope(binding, executorRef)) return null;
  return Object.freeze({ ...expected, binding, producer, executorRef });
}

function policySnapshot(value) {
  const policy = record(value, ["policySha256", "maxAgeMs", "rateLimitReachedTypes"]);
  if (!policy || !digest(policy.policySha256) || !positiveInteger(policy.maxAgeMs)) return null;
  const reachedTypes = policy.rateLimitReachedTypes;
  if (types.isProxy(reachedTypes) || !Array.isArray(reachedTypes) || Object.getPrototypeOf(reachedTypes) !== Array.prototype) return null;
  const descriptors = Object.getOwnPropertyDescriptors(reachedTypes);
  const length = descriptors.length?.value;
  if (!timestamp(length) || length > 64 || Reflect.ownKeys(descriptors).length !== length + 1) return null;
  const rateLimitReachedTypes = [];
  for (let index = 0; index < length; index += 1) {
    const descriptor = Object.hasOwn(descriptors, index) && descriptors[index];
    if (!descriptor?.enumerable || !token(descriptor.value) || rateLimitReachedTypes.includes(descriptor.value)) return null;
    rateLimitReachedTypes.push(descriptor.value);
  }
  return { ...policy, rateLimitReachedTypes };
}

function windowSnapshot(value, observedAtMs) {
  if (value === null) return { valid: true, full: false, resetMs: null };
  const window = record(value, ["usedPercent", "windowDurationMins", "resetsAt"]);
  if (!window || !Number.isFinite(window.usedPercent) || window.usedPercent < 0 || window.usedPercent > 100
    || !positiveInteger(window.windowDurationMins)) return { valid: false, full: false, resetMs: null };
  const durationMs = window.windowDurationMins * 60_000;
  if (!Number.isSafeInteger(durationMs)) return { valid: false, full: false, resetMs: null };
  if (window.resetsAt === null) return { valid: true, full: window.usedPercent === 100, resetMs: null };
  if (!positiveInteger(window.resetsAt)) return { valid: false, full: false, resetMs: null };
  const resetMs = window.resetsAt * 1000;
  // A reset beyond the observed window cannot be a qualified hint. This also
  // refuses milliseconds received in the epoch-seconds field.
  const valid = Number.isSafeInteger(resetMs) && resetMs - observedAtMs <= durationMs;
  return { valid, full: window.usedPercent === 100, resetMs: valid ? resetMs : null };
}

function creditsValid(value) {
  if (value === null) return true;
  const credits = record(value, ["hasCredits", "unlimited", "balance"]);
  return credits !== null && typeof credits.hasCredits === "boolean" && typeof credits.unlimited === "boolean"
    && (credits.balance === null || (Number.isFinite(credits.balance) && credits.balance >= 0)
      || stringMatching(credits.balance, /^\d{1,64}(?:\.\d{1,32})?$/));
}

function result(binding, reasonCode, { state = "unknown", observationRef = null, wakeAtMs = null, executorRef = null } = {}) {
  return { state, reasonCode, observationRef, wakeAtMs, binding, executorRef };
}

function evaluate(read, expected, checkTimeMs, policy) {
  const binding = expected.binding;
  if (!policy || policy.policySha256 !== expected.executorRef.policySha256 || !timestamp(checkTimeMs)) {
    return result(binding, "usage_observation_unknown");
  }
  // The host envelopes the observation with the request and executor actually
  // checked. A null-tip read cannot be reused as a claimed dispatch read.
  const envelope = record(read, ["binding", "executorRef", "observation"]);
  if (!envelope) return result(binding, "usage_observation_unknown");
  const readBinding = requestSnapshot(envelope.binding);
  const readExecutor = executorSnapshot(envelope.executorRef);
  if (!readBinding || !readExecutor || !equalRequest(readBinding, binding) || !equalFields(readExecutor, expected.executorRef)) {
    return result(binding, "usage_binding_mismatch");
  }
  const observation = record(envelope.observation, ["producer", "accountScope", "limitId", "normalModelSlug", "fullReadAtMs",
    "observedAtMs", "ordinaryUsageAllowed", "spendControlReached", "rateLimitReachedType", "primary", "secondary", "credits"]);
  if (!observation) return result(binding, "usage_observation_unknown");
  const producer = producerSnapshot(observation.producer, true);
  if (!producer || !equalFields(producer, expected.producer) || observation.accountScope !== expected.executorRef.accountScope
    || observation.limitId !== expected.executorRef.limitId || observation.normalModelSlug !== expected.normalModelSlug) {
    return result(binding, "usage_binding_mismatch");
  }
  const observationRef = { sha256: producer.observationSha256, producerSha256: producer.sourceSha256 };
  const { fullReadAtMs, observedAtMs, ordinaryUsageAllowed, spendControlReached, rateLimitReachedType } = observation;
  if (!timestamp(fullReadAtMs) || !timestamp(observedAtMs) || fullReadAtMs > observedAtMs || observedAtMs > checkTimeMs) {
    return result(binding, "usage_observation_unknown", { observationRef });
  }
  if (checkTimeMs - fullReadAtMs >= policy.maxAgeMs) return result(binding, "usage_observation_stale", { observationRef });
  if (!nullableBoolean(ordinaryUsageAllowed) || !nullableBoolean(spendControlReached)
    || (rateLimitReachedType !== null && !policy.rateLimitReachedTypes.includes(rateLimitReachedType))) {
    return result(binding, "usage_observation_unknown", { observationRef });
  }

  if (spendControlReached === true) return result(binding, "spend_control_reached", { state: "exhausted", observationRef });
  const windows = [windowSnapshot(observation.primary, observedAtMs), windowSnapshot(observation.secondary, observedAtMs)];
  if (ordinaryUsageAllowed === false || rateLimitReachedType !== null) {
    const resets = windows.filter((window) => window.full && window.resetMs !== null && window.resetMs > checkTimeMs)
      .map((window) => window.resetMs);
    return result(binding, rateLimitReachedType !== null ? "rate_limit_reached" : "ordinary_usage_disallowed", {
      state: "exhausted", observationRef, wakeAtMs: resets.length ? Math.min(...resets) : null,
    });
  }
  // Only a full fresh read can grant ordinary usage. A sparse update can deny,
  // but its timestamp, window percentages and credit metadata cannot promote it.
  if (fullReadAtMs !== observedAtMs || ordinaryUsageAllowed !== true || spendControlReached !== false
    || !windows.every((window) => window.valid) || !creditsValid(observation.credits)) {
    return result(binding, "usage_observation_unknown", { observationRef });
  }
  return result(binding, "ordinary_usage_allowed", { state: "available", observationRef, executorRef: expected.executorRef });
}

/** Reduce a host-bound read envelope to admission metadata. No normalized account reader is shipped here. */
export function reduceAvailability(observation, expected, checkTimeMs, policy) {
  let binding = null;
  try {
    const snapshot = expectedSnapshot(expected);
    if (!snapshot) return result(binding, "usage_observation_unknown");
    binding = snapshot.binding;
    return evaluate(observation, snapshot, checkTimeMs, policySnapshot(policy));
  } catch {
    return result(binding, "usage_observation_unknown");
  }
}

/**
 * Build the account-backed part of the coordinator's beforeUnit callback.
 * readObservation must read and bind the qualified source for this exact request.
 * Both host callbacks are synchronous. Private executor data stays with the host.
 */
export function createBeforeUnit({ readObservation, expectedForUnit, nowMs, policy } = {}) {
  return (request, selectedExecutorRef) => {
    let binding = null;
    try {
      binding = requestSnapshot(request);
      // The local decision model's admission belongs to the qualified local host, never to this account reader.
      if (!binding || binding.lane === "local-llm"
        || typeof expectedForUnit !== "function" || typeof readObservation !== "function" || typeof nowMs !== "function") {
        return result(binding, "usage_observation_unknown");
      }
      const policyAtRead = policySnapshot(policy);
      if (!policyAtRead) return result(binding, "usage_observation_unknown");
      const selected = selectedExecutorRef === undefined ? undefined : executorSnapshot(selectedExecutorRef);
      if (selected === null) return result(binding, "usage_binding_mismatch");
      const expected = expectedSnapshot(expectedForUnit(binding, selected), binding, selected);
      if (!expected || policyAtRead.policySha256 !== expected.executorRef.policySha256) {
        return result(binding, "usage_binding_mismatch");
      }
      const observation = readObservation(binding, expected);
      return evaluate(observation, expected, nowMs(), policyAtRead);
    } catch {
      return result(binding, "usage_observation_unknown");
    }
  };
}
