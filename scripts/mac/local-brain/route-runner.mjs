/**
 * SignalGrid Local Brain: the route runner. It is the execution link between the brain's
 * queue and the four-pass route.
 *
 * The local brain owns the work and the queue (owner decision, 2026-11-15). This module takes
 * the brain's top eligible task (task-selector.mjs), resolves its route (scripts/lib/task-route.mjs,
 * DR-047 as data) and walks one JobState (job-state.mjs) through the passes:
 *
 *   prerequisite  Bonsai: intake, scoped plan and routing decisions; unchanged head, no edits
 *   pass 1  the selected local session implements at the task tier; an explicit Cloud
 *           selection requires its own qualified source, sharing and account admission.
 *           Only public tasks enter this public claim/final-review path. A planning
 *           preference, missing executor or uncertain capacity never authorizes a retry.
 *   pass 2  a local session, Claude or Codex: review the first artifact
 *   pass 3  the OTHER local session: run the real checks (must return a verification)
 *   pass 4  handed to the cloud lane for the final review and landing
 *
 * Fail-closed. Each of these stops the run with a HAND (DR-054). None is skipped, guessed,
 * or folded into a later pass:
 *  - no route, a pending tier, a refused lane, or a missing pass 1;
 *  - no executor for a lane, or an executor that throws or answers malformed;
 *  - a pass that reports a different model or effort than its route asked for (no silent downgrade);
 *  - a review (pass 2) that returns no findings list (an empty list is allowed; a missing one is not);
 *  - a pass 3 whose proof the brain's own policy (proof-policy.mjs assessProof) does not pass:
 *    exit 0, tests > 0, every test passed, no failures, no skips, changed files inside the task's
 *    scope. The runner never bypasses that policy. A proof with no changed files (a read-only kind)
 *    is refused with its own reason until the policy has an explicit read-only path, and a kind
 *    known to be read-only (log-scan) is refused before any job or executor starts (#2176);
 *  - a pass 3 or pass 4 that reports a head other than the one it was given: the validated
 *    artifact and the handed-off artifact must be the reviewed one, never a silent substitute;
 *  - a pass 3 whose answers list is not a list of {id, disposition} rows, or whose open findings
 *    are not a list of {id} rows.
 * The review's findings are forwarded to pass 3 (which must answer each one) and to the cloud
 * hand-off, together with any findings pass 3 leaves open.
 * Durable claim history holds unresolved attempts. Only a validated completed prefix and a
 * genuinely unstarted next unit can continue.
 *
 * Executors are injected: each is `(request) => result`. commandExecutor() below turns a command
 * into one (JSON in on stdin, JSON out on stdout). The commands are the Mac's to configure
 * (route-runner.config.json, which never lives in the tree). With no executor for a lane, the run
 * refuses; it never runs a default.
 *
 * The coordinator owns the claim and its original executor and availability evidence.
 */
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual, types } from "node:util";
import { selectEligible } from "./task-selector.mjs";
import JobState from "./job-state.mjs";
import { assessProof } from "./proof-policy.mjs";
import { resolveRoute, loadRoutingTable, CLOUD_BUILD_LANE, LOCAL_SESSION_LANES,
  legacyRoutingTable, implementationPolicyValid } from "../../lib/task-route.mjs";
import { claim, readRouteClaim, saveRouteClaim } from "../../work-queue.mjs";
import { isMainModule } from "../../lib/is-main.mjs";
import { measure as measureHost, judge as judgeHost, tickSummary as hostSummary } from "../host-health.mjs";

/** Only a known-ok host admits the Bonsai decision prerequisite. No fit or coding claim. */
export function localLlmAvailableFor({ operatorDisabled = false, hostVerdict } = {}) {
  return operatorDisabled !== true && hostVerdict === "ok";
}

const READ_ONLY_KINDS = new Set(["log-scan"]);
const hand = (why, need, extra = {}) => ({ status: "hand", why, need, whoCanUnblock: extra.who ?? "mac lane", ...extra });

const CLOUD_PROVIDERS = new Set(["claude", "codex"]);
const SUBSCRIPTION_CLIENTS = new Set(["codex-cli", "claude-code", "cloud-worker"]);
const SHA = /^[0-9a-f]{40}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const isSha = (value) => typeof value === "string" && SHA.test(value);
const isDigest = (value) => typeof value === "string" && DIGEST.test(value);
const exactKeys = (obj, keys) => obj !== null && typeof obj === "object" && !types.isProxy(obj)
  && (Object.getPrototypeOf(obj) === Object.prototype || Object.getPrototypeOf(obj) === null)
  && Reflect.ownKeys(obj).length === keys.length
  && keys.every(key => { const d = Object.getOwnPropertyDescriptor(obj, key); return d?.enumerable && Object.hasOwn(d, "value"); });
const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const jsonCopy = (value) => JSON.parse(JSON.stringify(value));

function passVerification(proof) {
  const verification = { command: proof.command, exitCode: proof.exitCode, passed: proof.pass };
  // Carry every reported counter into JobState; a smaller summary could conceal
  // contradictory evidence from restore or a later consumer.
  for (const key of ["tests", "pass", "fail", "failed", "errors", "skipped", "cancelled", "todo"]) {
    if (Object.hasOwn(proof, key)) verification[key] = proof[key];
  }
  return verification;
}

/**
 * What a pass must have done, from its route entry. A local Codex lane names no model (it picks
 * its own). The cloud final pass may run on either provider, so its receipt must NAME the provider:
 * a Claude reviewer must report the route's claudeModel, a Codex reviewer keeps its own model
 * choice, and a missing or unknown provider is refused, never read as a waiver.
 */
function expectation(pass, result) {
  if (pass.pass === 4 || pass.lane === CLOUD_BUILD_LANE) return { effort: pass.effort, model: result?.provider === "claude" ? pass.claudeModel ?? null : null };
  return { effort: pass.effort ?? null, model: pass.model ?? null };
}

const isRow = (f) => f !== null && typeof f === "object" && !Array.isArray(f) && typeof f.id === "string" && f.id.length > 0;

function checkReceipt(pass, result, task, findings, headIn) {
  if (!result || typeof result !== "object" || Array.isArray(result)) return "answered nothing usable";
  if (result.ok !== true) return `reported failure: ${typeof result.why === "string" ? result.why : "no reason given"}`;
  if (typeof result.head !== "string" || !/^[0-9a-f]{40}$/.test(result.head)) return "did not report a full 40-character head";
  if ((pass.pass === 3 || pass.pass === 4) && result.head !== headIn) {
    return `reported head ${result.head}, but was given ${headIn} (pass ${pass.pass} must not change the artifact it was handed)`;
  }
  const cloudPass = pass.pass === 4 || pass.lane === CLOUD_BUILD_LANE;
  if (cloudPass && !CLOUD_PROVIDERS.has(result.provider)) return `named no known cloud provider (got ${JSON.stringify(result.provider)}; claude or codex)`;
  if (pass.pass === 1 && !CLOUD_PROVIDERS.has(result.provider)) return `named no known implementation provider (got ${JSON.stringify(result.provider)}; claude or codex)`;
  if (pass.pass === 1 && ((pass.lane === "local-codex" && result.provider !== "codex")
    || (pass.lane === "local-claude" && result.provider !== "claude"))) return "implementation provider contradicts its local lane";
  if (cloudPass && result.provider === "claude" && !pass.claudeModel) return "has a claude provider but the route names no claudeModel";
  if (pass.pass === 1 && (typeof result.model !== "string" || result.model.trim().length === 0)) return pass.lane === CLOUD_BUILD_LANE
    ? `offloaded pass named no model (got ${JSON.stringify(result.model)}); a cloud worker may choose its own model but must name it`
    : `implementation pass named no model (got ${JSON.stringify(result.model)}); the qualified worker must name its actual model`;
  const want = expectation(pass, result);
  if (want.effort && result.effort !== want.effort) return `ran at effort ${JSON.stringify(result.effort)}, route asked for ${want.effort}`;
  if (want.model && result.model !== want.model) return `ran on ${JSON.stringify(result.model)}, route asked for ${want.model}`;
  if (pass.pass === 2 && (!Array.isArray(result.findings) || !result.findings.every((f) => f && typeof f.id === "string" && f.id.length > 0))) {
    return "returned no findings list (each finding needs an id; an empty list means none)";
  }
  if (pass.pass === 3) {
    if (result.proof && typeof result.proof === "object" && Array.isArray(result.proof.changedFiles) && result.proof.changedFiles.length === 0) {
      return "pass 3 proof changed no files: a read-only kind has no proof-policy path yet, so it is refused, not waived";
    }
    if (assessProof(result.proof, task.scope) !== "review") {
      return "pass 3 proof did not pass the brain's proof policy (exit 0, tests > 0, all passed, no fail, no skip, changed files in scope)";
    }
    if (!Array.isArray(result.findingsAnswered) || !result.findingsAnswered.every((f) => isRow(f) && typeof f.disposition === "string" && f.disposition.trim().length > 0)) {
      return "findingsAnswered must be a list of {id, disposition} rows (an empty list when the review found nothing)";
    }
    const answered = new Set(result.findingsAnswered.map((f) => f.id));
    const missing = findings.filter((f) => !answered.has(f.id)).map((f) => f.id);
    if (missing.length) return `pass 3 did not answer review finding(s) ${missing.join(", ")}`;
    if (result.openFindings !== undefined && (!Array.isArray(result.openFindings) || !result.openFindings.every(isRow))) return "openFindings must be a list of {id} rows";
  }
  if (pass.pass === 4 && (typeof result.deliveredRef !== "string" || !result.deliveredRef.trim())) return "the cloud hand-off named no delivered ref";
  return null;
}

/** Decision receipts never authorize edits, grant sharing, or substitute for a numbered pass. */
function checkDecisionReceipt(result, source, head) {
  if (!result || typeof result !== "object" || Array.isArray(result)) return "did not return a usable decision";
  if (result.ok !== true) return `reported failure: ${typeof result.why === "string" ? result.why : "no reason given"}`;
  const keys = ["ok", "head", "model", "effort", "source", "plan", "changedFiles"];
  if (Object.keys(result).length !== keys.length || !keys.every((k) => Object.hasOwn(result, k))) return "returned unsupported or missing decision fields";
  if (result.head !== head) return "changed the original head; Bonsai decisions must not implement edits";
  if (result.model !== "bonsai" || result.effort !== "max") return "must identify Bonsai at max effort";
  if (typeof result.plan !== "string" || !result.plan.trim()) return "returned no scoped plan";
  if (!Array.isArray(result.changedFiles) || result.changedFiles.length !== 0) return "reported edits; the local model is decision-only";
  if (!result.source || typeof result.source !== "object" || Array.isArray(result.source) || Object.keys(result.source).length !== Object.keys(source).length || !Object.entries(source).every(([key, value]) => Object.hasOwn(result.source, key) && result.source[key] === value)) return "did not bind the original task, repository, scope and head";
  return null;
}

function selectTask(tasks, scope, taskId) {
  const eligible = selectEligible(tasks, scope);
  return taskId === undefined ? eligible[0] : eligible.find(t => t.id === taskId);
}

function selectRoute({ table, repo, head, executors, implementationLane, reviewLane, localLlmAvailable = true, unavailableTiers = [] }, task, { restoring = false } = {}) {
  if (!isSha(head)) return hand("no full starting head", "the 40-character commit the task starts from", { task: task.id });
  // A public label does not confer Cloud execution authority. Resuming a known
  // route can read its past checkpoints without the earlier executors installed.
  const requested = implementationLane === undefined ? table.implementationPolicy?.preferredLane ?? CLOUD_BUILD_LANE : implementationLane;
  const publicTask = task.privacy === "public";
  const cloudBuildAvailable = publicTask && (restoring || typeof executors?.[CLOUD_BUILD_LANE] === "function");
  const localBuildAvailable = publicTask && LOCAL_SESSION_LANES.includes(requested)
    && (restoring || typeof executors?.[requested] === "function");
  const route = resolveRoute(table, task.kind, { implementationLane, reviewLane,
    localLlmAvailable: restoring || localLlmAvailable === true, unavailableTiers, cloudBuildAvailable, localBuildAvailable });
  if (route.gap) return hand(`no route for kind ${JSON.stringify(task.kind)}`, `the capability-gap route: ${route.route ?? "fallback"}`, { task: task.id, route, who: "cloud lane" });
  if (route.pending) return hand(`route pending: ${route.why ?? "tier unavailable"}`, "the tier to come back; work waits, never runs lower", { task: task.id, route, pending: true });
  if (route.refused) return hand(`route refused: ${route.why}`, "a supported lane configuration", { task: task.id, route });
  if (route.complete !== true) return route.passes?.[0]?.lane === CLOUD_BUILD_LANE
    ? hand("pass 1 is missing: requires a Bonsai decision and authorized Cloud coding", "an available Bonsai decision executor and configured cloud-build within existing public-source and sharing grants", { task: task.id, route })
    : hand("pass 1 is missing: requires Bonsai decisions and the selected local implementation", "the selected local executor for an explicitly public task within existing source and scope grants", { task: task.id, route });
  if (!restoring && typeof executors?.[route.decision.lane] !== "function") return hand("Bonsai decision executor is missing", "the configured decision-only local executor", { task: task.id, route });
  if (READ_ONLY_KINDS.has(task.kind)) return hand(`read-only ${task.kind} has no proof-policy path yet`, "an explicit read-only proof path in proof-policy.mjs", { task: task.id, route });
  const source = { repository: repo, head, taskId: task.id, scope: task.scope, taskSha256: digest(task) };
  const binding = { repository: repo, taskId: task.id, taskSha256: source.taskSha256, startingCommit: head, routeSha256: digest({ table, route }) };
  return { task, route, source, binding };
}

function routeUnits(route) {
  return [{ id: "decision", pass: route.decision }, ...route.passes.map(pass => ({ id: `pass:${pass.pass}`, pass }))];
}

function initialRoute({ binding, route }) {
  const job = new JobState(binding.taskId, binding.repository, route.decision.lane, binding.startingCommit);
  return { v: 1, binding, job: job.snapshot(), attempt: null };
}

function passDetails(pass, result, context) {
  const details = { pass: pass.pass, lane: pass.lane, tier: pass.tier ?? null,
    provider: pass.pass === 4 || pass.pass === 1 ? result.provider : null,
    model: result.model ?? null, effort: result.effort ?? null, headIn: context.current, headOut: result.head };
  if (pass.pass === 2) details.findings = result.findings.map(f => ({ ...f }));
  if (pass.pass === 3) Object.assign(details, { proof: result.proof,
    findingsAnswered: result.findingsAnswered.map(({ id, disposition }) => ({ id, disposition })),
    openFindings: (result.openFindings ?? []).map(f => ({ ...f })) });
  if (pass.pass === 4) Object.assign(details, { deliveredRef: result.deliveredRef, ownerGated: context.ownerGated,
    reviewFindings: context.reviewFindings, findingsAnswered: context.answered, openFindings: context.openFindings });
  return details;
}

function advancePass(pass, details, context) {
  context.current = details.headOut;
  if (pass.pass === 2) context.reviewFindings = details.findings;
  if (pass.pass === 3) {
    context.answered = details.findingsAnswered;
    context.openFindings = details.openFindings;
  }
}

/** JobState checks individual records. The runner also owns the exact route grammar. */
function restorePrefix(record, { task, route, source, binding }) {
  if (record?.v !== 1 || !isDeepStrictEqual(record.binding, binding)) throw new Error("saved route binding changed");
  const job = JobState.restore(record.job);
  const checkpoints = job.checkpoints;
  const pending = checkpoints.length === 0;
  if (job.jobId !== task.id || job.repository !== binding.repository || job.startingCommit !== binding.startingCommit
    || job.status !== (pending ? "PENDING" : "ASSIGNED") || job.getVersion() !== (pending ? 1 : checkpoints.length + 2)) {
    throw new Error("saved JobState identity, status or version differs from the route");
  }
  let position = 0;
  let completed = 0;
  let worker = route.decision.lane;
  const take = (type, lane) => {
    const c = checkpoints[position++];
    if (c?.type !== type || c.workerId !== lane || !exactKeys(c, ["id", "type", "timestamp", "workerId", "details"])) {
      throw new Error(`saved checkpoint ${position} is not ${type} from ${lane}`);
    }
    return c.details;
  };
  const context = { current: binding.startingCommit, reviewFindings: [], answered: [], openFindings: [], ownerGated: route.ownerGated === true };
  let decision;
  if (!pending) {
    decision = take("decision", worker);
    const problem = checkDecisionReceipt(decision, source, binding.startingCommit);
    if (problem) throw new Error(`saved decision ${problem}`);
    completed++;
  }
  for (const pass of route.passes) {
    if (position === checkpoints.length) break;
    if (pass.lane !== worker) {
      if (!isDeepStrictEqual(take("handoff", worker), { from: worker, to: pass.lane })) throw new Error("saved handoff has different workers");
      worker = pass.lane;
    }
    const details = take(pass.pass === 4 ? "cloud-handoff" : "pass", worker);
    const result = { ...details, ok: true, head: details?.headOut };
    const problem = checkReceipt(pass, result, task, context.reviewFindings, context.current);
    if (problem || !isDeepStrictEqual(details, passDetails(pass, result, context))) throw new Error(`saved pass ${pass.pass} ${problem ?? "does not bind its assigned route and preceding evidence"}`);
    if (pass.pass === 3 && !isDeepStrictEqual(take("verification", worker), passVerification(result.proof))) throw new Error("saved verification differs from pass 3 evidence");
    advancePass(pass, details, context);
    completed++;
  }
  const units = routeUnits(route);
  const { attempt } = record;
  const completedAttempt = attempt?.state === "closed" && attempt.disposition === "completed";
  const attestedUnit = units[completedAttempt ? completed - 1 : completed];
  if (position !== checkpoints.length || job.assignedWorkerId !== worker
    || (attempt === null ? completed !== 0 : attempt.unit !== attestedUnit?.id || attempt.lane !== attestedUnit?.pass.lane)
    || (Object.hasOwn(record, "pending") && record.pending.unit !== units[completed]?.id)) {
    throw new Error("saved JobState and original attempt are not an exact completed prefix");
  }
  return { job, decision, context, completed };
}

function pendingHand(selected, extra = {}) {
  return hand("route pending: qualified usage and claim evidence unavailable", "a fresh qualified observation for the selected unit and claim tip", {
    pending: true, reasonCode: "provider_unavailable", task: selected.task.id, route: selected.route, ...extra,
  });
}

function observationRequest(selected, unit, head, claimSha) {
  return { binding: jsonCopy(selected.binding), unit: unit.id, lane: unit.pass.lane, head, claimSha, planning: claimSha === null };
}

function observe(beforeUnit, request) {
  let result;
  try { result = beforeUnit(jsonCopy(request)); } catch { return null; }
  if (!exactKeys(result, ["state", "reasonCode", "observationRef", "wakeAtMs", "binding", "executorRef"])
    || !exactKeys(result.binding, Object.keys(request)) || !exactKeys(result.binding.binding, Object.keys(request.binding))
    || !Object.entries(request).every(([key, value]) => key === "binding"
      ? Object.entries(value).every(([part, expected]) => result.binding.binding[part] === expected) : result.binding[key] === value)
    || !["available", "exhausted", "unknown"].includes(result.state)
    || typeof result.reasonCode !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(result.reasonCode)
    || !(result.wakeAtMs === null || (Number.isSafeInteger(result.wakeAtMs) && result.wakeAtMs > 0))) return null;
  return result;
}

function observationRef(value) {
  return exactKeys(value, ["sha256", "producerSha256"]) && isDigest(value.sha256) && isDigest(value.producerSha256)
    ? { sha256: value.sha256, producerSha256: value.producerSha256 } : null;
}

function admitted(observation, unit) {
  if (observation?.state !== "available" || observation.wakeAtMs !== null) return false;
  const ref = observation.executorRef;
  const evidence = observationRef(observation.observationRef);
  if (!evidence) return false;
  if (unit.id === "decision") {
    return observation.reasonCode === "local_admission_available"
      && exactKeys(ref, ["issuerKind", "provider", "policySha256", "sourceSha256", "model", "requestClass"])
      && ref.issuerKind === "local-decision" && ref.provider === "bonsai" && isDigest(ref.policySha256)
      && isDigest(ref.sourceSha256) && ref.sourceSha256 === evidence.producerSha256
      && ref.model === unit.pass.model && ref.requestClass === "decision-only";
  }
  if (observation.reasonCode !== "ordinary_usage_allowed"
    || !exactKeys(ref, ["issuerKind", "client", "provider", "model", "accountScope", "limitId", "policySha256"])
    || ref.issuerKind !== "subscription" || !SUBSCRIPTION_CLIENTS.has(ref.client) || !CLOUD_PROVIDERS.has(ref.provider) || !isDigest(ref.policySha256)
    || ![ref.model, ref.accountScope, ref.limitId].every(value => typeof value === "string" && value.trim().length > 0)) return false;
  const { lane } = unit.pass;
  if (lane === "local-codex") return ref.provider === "codex" && ref.client === "codex-cli";
  if (lane === "local-claude") return ref.provider === "claude" && ref.client === "claude-code" && ref.model === unit.pass.model;
  return (lane === CLOUD_BUILD_LANE || lane === "cloud-final") && (ref.provider !== "claude" || ref.model === unit.pass.claudeModel);
}

function plan(options, selected) {
  let unavailableTiers = [...(options.unavailableTiers ?? [])];
  // Selection may use the existing upward fallback once. Never apply ordinary
  // account observations to a pinned claim's route or consider them execution permission.
  for (let choice = 0; choice < 2; choice++) {
    // A local implementation can finish while final review is waiting. Its
    // final unit is still admitted against the claimed tip and verified head.
    const deferFinalReview = LOCAL_SESSION_LANES.includes(selected.route.passes[0].lane);
    const planningUnits = routeUnits(selected.route).filter(unit => !deferFinalReview || unit.id !== "pass:4");
    const denied = planningUnits.filter(unit => !admitted(observe(options.beforeUnit,
      observationRequest(selected, unit, selected.binding.startingCommit, null)), unit));
    if (denied.length === 0) return selected;
    if (denied.some(unit => !unit.pass.tier)) return pendingHand(selected);
    unavailableTiers = [...new Set([...unavailableTiers, ...denied.map(unit => unit.pass.tier)])];
    const alternative = selectRoute({ ...options, unavailableTiers }, selected.task);
    if (alternative.status || alternative.binding.routeSha256 === selected.binding.routeSha256) return pendingHand(selected);
    selected = alternative;
  }
  return pendingHand(selected);
}

function resumeSelection(options, task, saved) {
  if (!implementationPolicyValid(options.table)) return hand("claimed route policy is invalid", "the original valid canonical policy and exact claim", { task: task.id, pending: true });
  // Reconstruct only finite canonical choices. Current capacity, a new preference,
  // and a missing executor cannot change a claimed route's identity or actor.
  const policies = [options.table];
  if (Object.hasOwn(options.table, "implementationPolicy")) policies.push(legacyRoutingTable(options.table));
  const matches = [];
  for (const table of policies) {
    const implementations = Object.hasOwn(table, "implementationPolicy") ? [...LOCAL_SESSION_LANES, CLOUD_BUILD_LANE] : [CLOUD_BUILD_LANE];
    for (const implementationLane of implementations) for (const reviewLane of LOCAL_SESSION_LANES) {
      const base = { ...options, table, implementationLane, reviewLane };
      const primary = selectRoute({ ...base, unavailableTiers: [] }, task, { restoring: true });
      if (primary.status) continue;
      const candidates = [primary, selectRoute({ ...base, unavailableTiers: [primary.route.tier] }, task, { restoring: true })];
      for (const candidate of candidates) if (!candidate.status && isDeepStrictEqual(candidate.binding, saved.binding)
        && !matches.some(row => isDeepStrictEqual(row.binding, candidate.binding))) matches.push(candidate);
    }
  }
  return matches.length === 1 ? matches[0] : hand("claimed history has no exact current or retained legacy route", "the original bound task, policy, head and claim; never a newly selected route", { task: task.id, pending: true });
}

/** Results from the executor are child JSON. Only its qualified parent can supply this callback. */
function terminalFor(value, attempt) {
  if (!exactKeys(value, ["attemptId", "unit", "lane", "head", "claimSha", "policySha256", "executorRefSha256", "submitted", "resultSha256", "parentTerminal"])
    || value.attemptId !== attempt.id || value.unit !== attempt.unit || value.lane !== attempt.lane
    || value.head !== attempt.head || value.claimSha !== attempt.claimSha || value.policySha256 !== attempt.policySha256
    || value.executorRefSha256 !== attempt.executorRefSha256
    || ![false, true, null].includes(value.submitted) || !(value.resultSha256 === null || isDigest(value.resultSha256))) return null;
  const terminal = value.parentTerminal;
  if (!exactKeys(terminal, ["status", "signal", "spawnError", "ownedChildrenJoined", "resultRef"])
    || !(terminal.status === null || (Number.isInteger(terminal.status) && terminal.status >= 0 && terminal.status <= 255))
    || !(terminal.signal === null || (typeof terminal.signal === "string" && /^SIG[A-Z0-9]{2,12}$/.test(terminal.signal)))
    || !(terminal.spawnError === null || (typeof terminal.spawnError === "string" && /^[A-Z0-9_]{1,32}$/.test(terminal.spawnError)))
    || typeof terminal.ownedChildrenJoined !== "boolean" || !(terminal.resultRef === null || isDigest(terminal.resultRef))) return null;
  if (terminal.signal !== null && terminal.status !== null) return null;
  return { submitted: value.submitted, resultSha256: value.resultSha256, terminal: jsonCopy(terminal) };
}

function runRoute({ selected, executors, localLlmAvailable, restored, lifecycle }) {
  const { task, route, source } = selected;
  const { job, context, completed } = restored;
  let { decision } = restored;
  const units = routeUnits(route);
  for (const unit of units.slice(completed)) {
    const { pass } = unit;
    const lane = pass.lane;
    const deciding = unit.id === "decision";
    const stop = (why) => lifecycle.stop({ unit, why });
    const run = executors?.[lane];
    if (typeof run !== "function") return stop("has no executor configured");
    if (deciding && localLlmAvailable !== true) return stop("is unavailable on this host");
    const permit = lifecycle.begin(unit, context.current);
    if (permit.hand) return permit.hand;
    const req = { task, repo: source.repository, source, pass, head: context.current, role: route.role,
      skills: route.skills, validators: route.validators, ownerGated: route.ownerGated };
    if (!deciding) Object.assign(req, { decision, reviewFindings: pass.pass >= 3 ? context.reviewFindings : undefined,
      findingsAnswered: pass.pass === 4 ? context.answered : undefined, openFindings: pass.pass === 4 ? context.openFindings : undefined });
    let result;
    let problem;
    try {
      result = run(jsonCopy(req), permit.control);
      if (typeof result?.then === "function") throw new Error("asynchronous executor outcome");
      if (result && typeof result === "object") result = jsonCopy(result);
      problem = deciding ? checkDecisionReceipt(result, source, context.current) : checkReceipt(pass, result, task, context.reviewFindings, context.current);
      if (result && Object.hasOwn(result, "provider") && result.provider !== permit.executorRef.provider) {
        problem ??= "reported a different provider from the qualified executor";
      }
      if (result && Object.hasOwn(result, "model") && result.model !== permit.executorRef.model) {
        problem ??= "reported a different model from the qualified executor";
      }
    } catch {
      problem = "executor threw; original terminal must be read back";
    }
    const outcome = lifecycle.outcome(permit, result, problem);
    if (outcome.disposition === "completed") {
      if (job.status === "PENDING") job.claim(lane, job.getVersion());
      if (job.assignedWorkerId !== lane) job.handoff(lane, job.getVersion(), job.assignedWorkerId);
      if (deciding) {
        decision = jsonCopy(result);
        job.checkpoint({ type: "decision", details: decision }, job.getVersion(), lane);
      } else {
        const details = passDetails(pass, result, context);
        job.checkpoint({ type: pass.pass === 4 ? "cloud-handoff" : "pass", details }, job.getVersion(), lane);
        if (pass.pass === 3) job.checkpoint({ type: "verification", details: passVerification(result.proof) }, job.getVersion(), lane);
        advancePass(pass, details, context);
      }
    }
    const held = lifecycle.finish(outcome, job, stop);
    if (held) return held;
  }
  // The cloud still owns its final review and landing after the handoff.
  return { status: "handed-to-cloud", task: task.id, route, job: job.snapshot(), ...lifecycle.identity() };
}

function claimedLifecycle(selected, owned, tip, initial, beforeUnit) {
  let claimSha = tip;
  let saved = initial;
  const identity = () => ({ claimSha });
  const pending = (recordedPending = null) => pendingHand(selected, { ...identity(), job: saved.job,
    ...(recordedPending?.wakeAtMs != null ? { wakeAtMs: recordedPending.wakeAtMs } : {}) });
  const write = (route) => {
    let report;
    try { report = saveRouteClaim({ ...owned, expectedClaimSha: claimSha, route }); } catch { return false; }
    if (!report.ok || !isSha(report.claimSha) || report.claimSha === claimSha || !isDeepStrictEqual(report.route, route)) return false;
    claimSha = report.claimSha;
    saved = report.route;
    return true;
  };
  return {
    identity,
    begin(unit, head) {
      const request = observationRequest(selected, unit, head, claimSha);
      const observed = observe(beforeUnit, request);
      if (!admitted(observed, unit)) {
        const evidence = observationRef(observed?.observationRef);
        const resetHint = unit.id !== "decision" && observed?.state === "exhausted"
          && ["rate_limit_reached", "ordinary_usage_disallowed"].includes(observed.reasonCode)
          && observed.executorRef === null && evidence !== null
          && Number.isSafeInteger(observed.wakeAtMs) && observed.wakeAtMs > 0;
        const snapshot = { unit: unit.id, reasonCode: "provider_unavailable", observationRef: evidence,
          wakeAtMs: resetHint ? observed.wakeAtMs : null };
        const retained = isDeepStrictEqual(saved.pending, snapshot) || write({ ...saved, pending: snapshot });
        return { hand: pending(retained && resetHint ? snapshot : null) };
      }
      const executorRef = jsonCopy(observed.executorRef);
      const admission = { request, observationRef: observationRef(observed.observationRef) };
      const attempt = { id: randomBytes(16).toString("hex"), unit: unit.id, lane: request.lane, state: "intent", disposition: null, parentTerminal: null };
      if (!write({ v: saved.v, binding: saved.binding, job: saved.job, attempt })) return { hand: pending() };
      let observations = 0;
      let terminal = null;
      const invocation = { id: attempt.id, unit: unit.id, lane: request.lane, head, claimSha, policySha256: executorRef.policySha256, executorRefSha256: digest(executorRef) };
      return { executorRef, readTerminal: () => terminal, control: { attemptId: attempt.id, claimSha, admission, executorRef: jsonCopy(executorRef), onTerminal(value) {
        observations++;
        terminal = observations === 1 ? terminalFor(value, invocation) : null;
      } } };
    },
    stop({ unit, why }) {
      const reason = unit.id === "decision" ? `pass 1 decision on ${unit.pass.lane} ${why}` : `pass ${unit.pass.pass} on ${unit.pass.lane} ${why}`;
      // The caller still gets the existing INTERRUPTED job display. The claim
      // retains the exact old checkpoint prefix, and cannot use this display to resume.
      const display = JobState.restore(saved.job);
      if (display.status === "PENDING") display.claim(unit.pass.lane, display.getVersion());
      if (display.assignedWorkerId !== unit.pass.lane) display.handoff(unit.pass.lane, display.getVersion(), display.assignedWorkerId);
      display.interrupt(reason, display.getVersion(), unit.pass.lane);
      return hand(reason, "the qualified original receipt or unchanged held claim", { task: selected.task.id, route: selected.route, job: display.snapshot(), ...identity() });
    },
    outcome(permit, result, problem) {
      const terminal = permit.readTerminal();
      if (terminal?.terminal.ownedChildrenJoined !== true || !terminal.terminal.resultRef || terminal.submitted === null) {
        return { state: "unknown", disposition: null, problem: "has no proved original terminal and owned closure", parentTerminal: terminal?.terminal ?? null };
      }
      const { status, signal, spawnError } = terminal.terminal;
      if (status === null && signal === null && spawnError === null) return { state: "unknown", disposition: null, problem: "has an unknown original terminal", parentTerminal: terminal.terminal };
      if (!terminal.submitted) {
        return terminal.terminal.signal === null && result?.ok !== true
          ? { state: "closed", disposition: "not_started", problem: "did not start (proved by the original parent)", parentTerminal: terminal.terminal }
          : { state: "unknown", disposition: null, problem: "has conflicting original no-submit evidence", parentTerminal: terminal.terminal };
      }
      const normal = status === 0 && signal === null && spawnError === null;
      if (normal && !problem && terminal.resultSha256 !== digest(result)) {
        return { state: "unknown", disposition: null, problem: "has a different result from the qualified original", parentTerminal: terminal.terminal };
      }
      return { state: "closed", disposition: normal && !problem ? "completed" : "failed", problem: problem ?? (normal ? null : "did not exit normally with status 0"), parentTerminal: terminal.terminal };
    },
    finish(outcome, job, stop) {
      const { state, disposition, problem, parentTerminal } = outcome;
      const attempt = { ...saved.attempt, state, disposition, parentTerminal };
      if (!write({ ...saved, attempt, job: disposition === "completed" ? job.snapshot() : saved.job })) return stop("could not reconcile the original attempt closure; held");
      if (disposition === "not_started") return pending();
      if (disposition !== "completed") return stop(problem);
      return null;
    },
  };
}

/** Run only the next units of an owned route under fresh, exact-tip admission. */
export function runNext(options) {
  const { tasks, scope, executors, beforeUnit, continuation, localLlmAvailable = true } = options;
  const { lane, token, taskId, expectedClaimSha, forge } = continuation ?? {};
  const resuming = taskId !== undefined || expectedClaimSha !== undefined;
  const taskRow = selectTask(tasks, scope, taskId);
  if (!taskRow) return !resuming ? { status: "idle" } : hand("claimed route task is no longer eligible", "the original bound task and scope", { task: taskId });
  const task = jsonCopy(taskRow);
  const owned = { lane, token, taskId: task.id, forge };
  let selected = selectRoute(options, task, { restoring: resuming });
  if (selected.status && !resuming) return selected;
  if (typeof beforeUnit !== "function" || !forge || typeof forge !== "object" || typeof lane !== "string" || typeof token !== "string" || !token.trim()) {
    return hand("route host adapter is not configured", "the qualified host coordinator's admission callback and claim services", {
      pending: true, reasonCode: "host_adapter_required", task: task.id, route: selected.route,
    });
  }
  if (resuming && (taskId === undefined || !isSha(expectedClaimSha))) {
    return hand("route resume identity is invalid", "the original bound task and exact claim tip", {
      pending: true, reasonCode: "resume_identity_invalid", task: task.id, route: selected.route,
    });
  }
  let saved;
  let tip;
  if (resuming) {
    let read;
    try { read = readRouteClaim({ ...owned, expectedClaimSha }); } catch { return pendingHand(selected.status ? { task } : selected); }
    if (!read.ok || read.claimSha !== expectedClaimSha) return pendingHand(selected.status ? { task } : selected);
    saved = read.route;
    tip = read.claimSha;
    selected = resumeSelection(options, task, saved);
    if (selected.status) return selected;
  } else {
    selected = plan(options, selected);
    if (selected.status) return selected;
    saved = initialRoute(selected);
    let created;
    try { created = claim({ ...owned, tasks: [task], route: saved }); } catch { return pendingHand(selected); }
    if (!created.ok || !isSha(created.claimSha) || !isDeepStrictEqual(created.claim?.route, saved)) return pendingHand(selected);
    tip = created.claimSha;
  }
  let restored;
  try { restored = restorePrefix(saved, selected); } catch {
    return hand("claimed history is not the exact valid route prefix", "the original bound task, policy and current claim", { task: task.id, pending: true });
  }
  const attempt = saved.attempt;
  if (attempt !== null && (attempt.state !== "closed" || attempt.disposition === "failed")) {
    return hand("original route attempt is held", "the existing qualified disposition for that original", { task: task.id, pending: true, claimSha: tip, job: saved.job });
  }
  return runRoute({ selected, executors, localLlmAvailable, restored, lifecycle: claimedLifecycle(selected, owned, tip, saved, beforeUnit) });
}

/** An executor that runs `argv` with the request as JSON on stdin and parses its JSON stdout. */
export function commandExecutor(argv, { timeoutMs = 4 * 60 * 60 * 1000 } = {}) {
  if (!Array.isArray(argv) || argv.length === 0 || !argv.every((a) => typeof a === "string" && a.length > 0)) {
    throw new TypeError("an executor command must be a non-empty array of strings");
  }
  return (request) => {
    const r = spawnSync(argv[0], argv.slice(1), { input: JSON.stringify(request), encoding: "utf8", timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 });
    if (r.error) throw new Error(`could not run ${argv[0]}: ${r.error.message}`);
    if (r.status !== 0) return { ok: false, why: `exit ${r.status}${r.signal ? ` (${r.signal})` : ""}` };
    try { return JSON.parse(r.stdout); } catch { return { ok: false, why: "stdout was not JSON" }; }
  };
}

/** Existing lane commands. A configured command is not admission or a Cloud escalation grant. */
export function executorsFromConfig(config) {
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new TypeError("the route-runner config must be an object of lane -> argv");
  const out = Object.create(null);
  for (const [lane, argv] of Object.entries(config)) out[lane] = commandExecutor(argv);
  return out;
}

// CLI: node scripts/mac/local-brain/route-runner.mjs --tasks <queue.json> --scope <path> --repo <owner/name> --head <sha> --config <route-runner.config.json> [--review-lane local-codex] [--no-local-llm]
// Prints the result as JSON. Exit 0 idle or handed-to-cloud, 3 hand (the caller raises it with hand:raise).
if (isMainModule(process.argv[1], import.meta.url)) {
  const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
  const need = ["--tasks", "--scope", "--repo", "--head", "--config"].filter((n) => !arg(n));
  if (need.length) { console.error(`route-runner: missing ${need.join(", ")}`); process.exit(2); }
  let hostVerdict = "unknown", hostLine = "host=unknown (host-health threw)";
  try { const reading = judgeHost(measureHost()); hostVerdict = reading.verdict; hostLine = hostSummary(reading); } catch { /* unknown: never assumed fit */ }
  const localLlmAvailable = localLlmAvailableFor({ operatorDisabled: process.argv.includes("--no-local-llm"), hostVerdict });
  if (!localLlmAvailable) console.error(`route-runner: Bonsai decisions unavailable: ${hostLine}`);
  const result = runNext({
    tasks: JSON.parse(readFileSync(arg("--tasks"), "utf8")),
    scope: arg("--scope"),
    table: loadRoutingTable(),
    repo: arg("--repo"),
    head: arg("--head"),
    executors: executorsFromConfig(JSON.parse(readFileSync(arg("--config"), "utf8"))),
    implementationLane: arg("--implementation-lane"),
    reviewLane: arg("--review-lane"),
    localLlmAvailable,
  });
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.status === "hand" ? 3 : 0);
}
