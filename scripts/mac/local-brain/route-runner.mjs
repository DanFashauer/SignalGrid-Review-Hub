/**
 * SignalGrid Local Brain: the route runner. It is the execution link between the brain's
 * queue and the four-pass route.
 *
 * The local brain owns the work and the queue (owner decision, 2026-11-15). This module takes
 * the brain's top eligible task (task-selector.mjs), resolves its route (scripts/lib/task-route.mjs,
 * DR-047 as data) and walks one JobState (job-state.mjs) through the passes:
 *
 *   prerequisite  Bonsai: intake, scoped plan and routing decisions; unchanged head, no edits
 *           Decision workload fit (owner 2026-11-23; re-ported from #2617): a negative or invalid
 *           verdict stops with "decision does not fit Bonsai budget: <why>" before any claim or
 *           executor on a fresh run, and before the decision's admission write on a restore whose
 *           decision has not completed. A positive verdict is advisory (authority: false); an omitted
 *           one is recorded as unknown. The verdict is recomputed every call and never persisted (runNext).
 *   pass 1  configured cloud-build: implementation at the task tier, only for an explicitly
 *           public task within existing source/privacy/sharing grants. The label is not a
 *           new grant. Missing Cloud capacity or permission never falls back to local coding
 *           (a failover swaps the Cloud provider on the same lane; it never codes locally).
 *   pass 2  a local session, Claude or Codex: review the first artifact
 *   pass 3  the OTHER local session: run the real checks (must return a verification)
 *   pass 4  handed to the cloud lane for the final review and landing
 *
 * Diagnose, then fail over (owner-directed 2026-12-11, DR-071; scripts/lib/brain-failover.mjs). When a unit
 * cannot run, the runner first classifies WHY from evidence into a closed set: usage_limit, rate_limit,
 * provider_unreachable, host_unhealthy (availability), work_failure, or unknown. The diagnosis (cause, evidence,
 * provider, time from the injected nowMs, id) goes into the HAND text and `diagnosis` field, the claim's pending
 * record, and the failover record on the completed unit, so the dashboard says why the work is stuck.
 *  - An AVAILABILITY cause re-issues the SAME unit, with the same request, route, scope, grants and checks, on the
 *    other provider: local Claude <-> local Codex for passes 2 and 3, the other Cloud provider on the same lane for
 *    passes 1 and 4, and a local Claude or Codex session for the Bonsai decision (only with a measured unhealthy
 *    host verdict as evidence). The tier never goes down (DR-047 rule 3). A pre-dispatch refusal fails over before
 *    any attempt is written; a run that failed fails over only once its original is CLOSED (proved terminal, owned
 *    children joined), never while it may still be running. The route slot keeps its lane as the JobState worker;
 *    the receipt's `failover` names the lane and provider that actually ran, the reason and the diagnosis.
 *  - Independence: pass 3 never runs on the provider pass 2 actually used. When a pass 2 failover would put them
 *    on one provider, pass 3 moves to the other local session, then the cloud review lane (cloud-review, a cloud
 *    worker on the cloud account). With no independent provider the unit is logged pending with its diagnosis and
 *    re-issued when capacity returns (DR-047 rule 5): never silently collapsed into one reviewer.
 *  - A private task never fails over to a provider its grant does not cover (only explicitly public tasks move).
 *  - A WORK failure or an UNKNOWN cause is NOT an outage: it stops with a HAND exactly as below, never retried on
 *    another model to get a green. `failover: false` restores the pre-DR-071 behaviour.
 *
 * Fail-closed. Each of these stops the run with a HAND (DR-054). None is skipped, guessed,
 * or folded into a later pass:
 *  - no route, a pending tier, a refused lane, or a missing pass 1;
 *  - no executor for a lane, or an executor that throws or answers malformed (unless the diagnosis is an
 *    availability cause with a failover candidate, above);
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
import { readFileSync, lstatSync } from "node:fs";
import { isAbsolute, join, normalize } from "node:path";
import { isDeepStrictEqual, types } from "node:util";
import { selectEligible } from "./task-selector.mjs";
import JobState from "./job-state.mjs";
import { assessProof } from "./proof-policy.mjs";
import { resolveRoute, loadRoutingTable, CLOUD_BUILD_LANE } from "../../lib/task-route.mjs";
import { claim, inspectGitLabIssueIntake, readRouteClaim, saveRouteClaim } from "../../work-queue.mjs";
import { isGitLabQueueForge } from "../../lib/gitlab-queue-forge.mjs";
import { isGitLabTimestamp } from "../../lib/gitlab-timestamp.mjs";
import { isMainModule } from "../../lib/is-main.mjs";
import { estimateTokens, budgetProblems, isPlainRelativePath, DEFAULT_SAFETY, DEFAULT_TIERS } from "../../lib/workload-estimate.mjs";
import { selectLocalModel, nextLane, hostMemoryFrom } from "../../lib/local-model-select.mjs";
import { measure as measureHost, judge as judgeHost, tickSummary as hostSummary } from "../host-health.mjs";
import { causeFromObservation, causeFromRun, causeFromHost, diagnosis as makeDiagnosis, failsOver, failoverCandidates, validFailover,
  LANE_PROVIDER, CLOUD_REVIEW_LANE } from "../../lib/brain-failover.mjs";

/** Only a known-ok host admits the Bonsai decision prerequisite. No fit or coding claim. */
export function localLlmAvailableFor({ operatorDisabled = false, hostVerdict } = {}) {
  return operatorDisabled !== true && hostVerdict === "ok";
}

/**
 * Does this task's DECISION fit Bonsai? (Owner, 2026-11-23: route Bonsai by token need and usage, as
 * Claude and Codex already route by tier and usage under DR-047; carried for the decision step only,
 * under the owner rule that Bonsai decides and Cloud codes.) Fits only when ALL hold:
 *  - the estimate is known and at or under budget.contextTokens * budget.safety (default 0.6);
 *  - the task tier is in budget.tiers;
 *  - the remaining local-model quota covers budget.callsPerTask;
 *  - the host verdict is "ok" (localLlmAvailableFor above).
 * Anything unknown, missing or malformed is { fits: false } with the reason named: it never claims a
 * fit it cannot show. A non-fit is a hand, never a local implementation and never a skipped decision.
 * A fit is a planning estimate only: runNext records it with authority: false (fitAuthority below) and
 * never treats it as admission.
 * Pure: no clock, no randomness, no I/O.
 * @returns {{ fits: boolean, why: string, estimate: object|null }}
 */
export function decisionFit(args = {}) {
  const base = budgetFit(args);
  // Callers that pass neither a catalog nor a chain get the verdict exactly as before.
  if (args.models === undefined && args.chain === undefined) return base;
  return withCatalog(base, args);
}

/**
 * The local model catalog and escalation chain over a budget verdict (owner 2026-11-27; selectLocalModel and
 * nextLane, scripts/lib/local-model-select.mjs). The verdict gains `selection` (the catalog pick, advisory:
 * authority false) and, when it does not fit, `escalation` (the next enabled lane, or a named stop: a task
 * that is not explicitly public is private and is never handed to a lane that leaves the Mac).
 * The catalog GATES only once it holds a measured entry: an unmeasured catalog is advisory, as the unmeasured
 * budget is, and the placeholder entry has no resident size so it could never admit anything. A gate can only
 * tighten: a budget no-fit stays a no-fit.
 */
function withCatalog(base, { estimate, tier, budget, hostVerdict, hostMemory, models, chain, lanes, isPrivate, loadedModelId }) {
  const out = { ...base };
  if (models !== undefined) {
    const host = hostMemory && typeof hostMemory === "object" ? { ...hostMemory, verdict: hostVerdict } : undefined;
    out.selection = selectLocalModel({ estimate, tier, models, safety: budget?.safety, host, tiers: budget?.tiers, loadedId: loadedModelId });
    const gates = Array.isArray(models) && models.some((m) => m && m.measured === true);
    if (base.fits && gates && out.selection.model === null) { out.fits = false; out.why = out.selection.why; }
  }
  if (!out.fits && chain !== undefined) out.escalation = nextLane({ chain, lanes, after: "local-llm", private: isPrivate });
  return out;
}

function budgetFit({ estimate, tier, budget, quota, hostVerdict } = {}) {
  const no = (why) => ({ fits: false, why, estimate: estimate ?? null });
  const bad = budgetProblems(budget);
  if (bad.length) return no(`local-llm decision budget unusable: ${bad[0]}`);
  if (!estimate || typeof estimate !== "object" || estimate.known !== true || !Number.isSafeInteger(estimate.tokens) || estimate.tokens < 0) {
    return no(`token estimate unknown${estimate && typeof estimate.why === "string" ? ` (${estimate.why})` : ""}`);
  }
  const safety = budget.safety ?? DEFAULT_SAFETY;
  const tiers = budget.tiers ?? DEFAULT_TIERS;
  const ceiling = Math.floor(budget.contextTokens * safety);
  if (estimate.tokens > ceiling) return no(`about ${estimate.tokens} tokens is over the Bonsai decision budget of ${ceiling} (${budget.contextTokens} x ${safety})`);
  if (typeof tier !== "string" || !tiers.includes(tier)) return no(`tier ${JSON.stringify(tier ?? null).replace(/"/g, "")} is not one the decision budget lists (${tiers.join(", ")})`);
  const remaining = quota && typeof quota === "object" ? quota.remainingCalls : undefined;
  if (!Number.isSafeInteger(remaining) || remaining < 0) return no(`local-model quota unknown (remaining calls ${JSON.stringify(remaining ?? null)})`);
  if (remaining < budget.callsPerTask) return no(`local-model quota ${remaining} does not cover ${budget.callsPerTask} call(s) per task`);
  if (!localLlmAvailableFor({ hostVerdict })) return no(`host is not fit for a Bonsai call (verdict ${JSON.stringify(hostVerdict ?? null)})`);
  return { fits: true, why: `fits: about ${estimate.tokens} of ${ceiling} tokens, tier ${tier}, quota ${remaining} >= ${budget.callsPerTask}, host ok`, estimate };
}

// A thrown value's text, without letting a hostile throw escape: a null-prototype object, a throwing
// `message` getter or a throwing toString all read as "an unprintable value" (#2655 review).
function thrownText(e) {
  try { if (typeof e?.message === "string") return e.message; } catch { /* fall through */ }
  try { const s = String(e); return typeof s === "string" ? s : "an unprintable value"; } catch { return "an unprintable value"; }
}

// Ask the caller's fit function (or take its precomputed verdict) for this task. A malformed verdict, an
// inherited field, an accessor, a proxy or a throw is not a fit. Whatever the verdict says, the runner itself
// refuses a fit while the local LLM is unavailable (operator opt-out or a starved host), so the recorded
// verdict always agrees with whether the decision could run.
function fitVerdict(fit, task, tier, localLlmAvailable) {
  let v;
  try { v = typeof fit === "function" ? fit({ task, tier }) : fit; } catch (e) { return { fits: false, why: `fit check threw: ${thrownText(e)}`, estimate: null }; }
  if (!v || typeof v !== "object" || Array.isArray(v) || types.isProxy(v)) return { fits: false, why: "fit verdict malformed", estimate: null };
  // Read each field ONCE, as an own DATA property (#2617 review): a getter or a proxy could answer true
  // to validation and something else to the recorded row, so neither is accepted.
  const field = (k) => {
    const d = Object.getOwnPropertyDescriptor(v, k);
    if (d === undefined) return { present: false };
    if (!Object.hasOwn(d, "value")) return { accessor: true };
    return { present: true, value: d.value };
  };
  const f = field("fits"), e = field("estimate"), w = field("why");
  if (f.accessor || e.accessor || w.accessor) return { fits: false, why: "fit verdict malformed (accessor field)", estimate: null };
  if (!f.present || typeof f.value !== "boolean") return { fits: false, why: "fit verdict malformed", estimate: null };
  const fits = f.value;
  let estimate = e.present ? e.value ?? null : null;
  try { estimate = estimate === null ? null : jsonCopy(estimate); } catch { return { fits: false, why: "fit verdict malformed (estimate is not plain data)", estimate: null }; }
  const why = w.present && typeof w.value === "string" && w.value.trim() ? w.value : fits ? "fits (no reason given)" : "does not fit (no reason given)";
  // The model selection and the escalation step are DESCRIPTIVE (local-model-select.mjs): carried as plain data
  // when present, never read as admission. An accessor or non-plain value is malformed, like the fields above.
  const extra = {};
  for (const key of ["selection", "escalation"]) {
    const x = field(key);
    if (x.accessor) return { fits: false, why: `fit verdict malformed (accessor field ${key})`, estimate: null };
    if (!x.present) continue;
    try { extra[key] = jsonCopy(x.value); } catch { return { fits: false, why: `fit verdict malformed (${key} is not plain data)`, estimate: null }; }
  }
  if (fits && localLlmAvailable !== true) return { fits: false, why: "Bonsai is unavailable (operator opt-out or a host that is not fit)", estimate, ...extra };
  return { fits, why, estimate, ...extra };
}

// Why no fit verdict is admission evidence yet (review of #2617). Every reason is a gap that a bound,
// mandatory verdict would have to close; until then the verdict is recorded and refuses, but never admits.
const FIT_UNBOUND = "no fit producer is bound to the complete request, the current source and head, trusted quota and resource producers, and enforced limits; sizes, root and remaining calls are caller inputs, there is no model or request memory envelope; UTF-8 bytes / 4 + 2048 is a rough average, not an upper bound (Bonsai's tokenizer is unmeasured), and does not count the full served frame";

/**
 * The advisory record of a fit verdict. authority is ALWAYS false: a positive verdict never admits the
 * decision by itself, a caller-supplied { fits: true } with no estimate says so, and an omitted fit is
 * { fits: null, measured: false }: unknown, never read as a pass.
 */
export function fitAuthority(verdict, budget) {
  const gaps = [];
  if (!budget || typeof budget !== "object" || budget.measured !== true) gaps.push("the decision budget is unmeasured (measured is not true)");
  else gaps.push(`the decision budget cites measurement ${JSON.stringify(budget.measurement)}, whose existence check-task-routing verifies for the committed table; this run does not re-read it`);
  if (verdict === undefined) {
    return { fits: null, measured: false, why: "no fit verdict supplied: the decision fit is unknown (unmeasured), not passed", estimate: null, authority: false, authorityWhy: ["no fit verdict was supplied", ...gaps, FIT_UNBOUND].join("; ") };
  }
  if (verdict.fits === true && verdict.estimate === null) gaps.unshift("the positive verdict carries no estimate");
  return { ...verdict, authority: false, authorityWhy: [verdict.fits === true ? "advisory only: a positive verdict does not admit the decision" : "refusal: a negative verdict stops the run", ...gaps, FIT_UNBOUND].join("; ") };
}

/** The CLI's decision fit: sizes from the checkout, the table's decision budget, the given quota and host verdict. */
export function checkoutFit({ root, table, remainingCalls, hostVerdict, hostMemory, loadedModelId }) {
  return ({ task, tier }) => decisionFit({
    estimate: estimateTokens({ body: task?.body, files: sizesFromCheckout(root, task?.files), tests: sizesFromCheckout(root, task?.tests) }),
    tier,
    budget: table?.lanes?.["local-llm"]?.budget,
    quota: remainingCalls === undefined ? undefined : { remainingCalls },
    hostVerdict,
    ...(Array.isArray(table?.lanes?.["local-llm"]?.models) ? { models: table.lanes["local-llm"].models, hostMemory, loadedModelId } : {}),
    ...(Array.isArray(table?.escalation) ? { chain: table.escalation, lanes: table.lanes, isPrivate: task?.privacy !== "public" } : {}),
  });
}

/**
 * The sizes of a task's named files, read from a checkout. A path that is not a plain repo-relative path,
 * or does not name a readable regular file, gets no size, so the estimate is unknown and the decision
 * does not fit. Never guesses a size.
 */
export function sizesFromCheckout(root, paths) {
  if (paths === undefined) return undefined;
  if (!Array.isArray(paths)) return null;
  return paths.map((path) => {
    const ok = typeof path === "string" && path.length > 0 && !isAbsolute(path) && !path.includes("\\") && path.split("/").every((x) => x !== "" && x !== "." && x !== "..");
    if (!ok) return { path: String(path) };
    // Walk every component with lstat: a symlink anywhere on the path is refused, so no size from
    // outside the checkout is ever read.
    try {
      const parts = normalize(path).split(/[\\/]/);
      let at = root;
      for (let i = 0; i < parts.length; i++) {
        at = join(at, parts[i]);
        const st = lstatSync(at);
        if (st.isSymbolicLink()) return { path };
        if (i === parts.length - 1) return st.isFile() ? { path, bytes: st.size } : { path };
        if (!st.isDirectory()) return { path };
      }
      return { path };
    } catch { return { path }; }
  });
}

/** Parse --remaining-calls: a non-negative integer, or undefined (unknown, which does not fit). */
export function parseRemainingCalls(raw) {
  return typeof raw === "string" && /^[0-9]{1,9}$/.test(raw) ? Number(raw) : undefined;
}

const READ_ONLY_KINDS = new Set(["log-scan"]);
const hand = (why, need, extra = {}) => ({ status: "hand", why, need, whoCanUnblock: extra.who ?? "mac lane", ...extra });
// A diagnosis in one line, for the HAND text and the dashboard (DR-071).
const diagnosisText = (d) => (d ? ` [diagnosis ${d.cause}: ${d.evidence}${d.provider ? `; provider ${d.provider}` : ""}]` : "");
const isCloudLane = (lane) => lane === CLOUD_BUILD_LANE || lane === "cloud-final" || lane === CLOUD_REVIEW_LANE;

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
  if (pass.pass === 4 || isCloudLane(pass.lane)) return { effort: pass.effort, model: result?.provider === "claude" ? pass.claudeModel ?? null : null };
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
  const cloudPass = pass.pass === 4 || isCloudLane(pass.lane);
  if (cloudPass && !CLOUD_PROVIDERS.has(result.provider)) return `named no known cloud provider (got ${JSON.stringify(result.provider)}; claude or codex)`;
  if (cloudPass && result.provider === "claude" && !pass.claudeModel) return "has a claude provider but the route names no claudeModel";
  if ((pass.lane === CLOUD_BUILD_LANE || pass.lane === CLOUD_REVIEW_LANE) && (typeof result.model !== "string" || result.model.trim().length === 0)) return `offloaded pass named no model (got ${JSON.stringify(result.model)}); a cloud worker may choose its own model but must name it`;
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
function checkDecisionReceipt(result, source, head, decisionPass = null) {
  if (!result || typeof result !== "object" || Array.isArray(result)) return "did not return a usable decision";
  if (result.ok !== true) return `reported failure: ${typeof result.why === "string" ? result.why : "no reason given"}`;
  const keys = ["ok", "head", "model", "effort", "source", "plan", "changedFiles"];
  if (Object.keys(result).length !== keys.length || !keys.every((k) => Object.hasOwn(result, k))) return "returned unsupported or missing decision fields";
  if (result.head !== head) return "changed the original head; Bonsai decisions must not implement edits";
  // A decision failed over from Bonsai (DR-071) is still decision-only at max effort, on the review tier's Claude
  // model or a Codex session's own named model; it may never claim to be Bonsai.
  if (decisionPass && decisionPass.lane !== "local-llm") {
    if (result.effort !== "max") return "failover decision must run at max effort";
    if (decisionPass.model ? result.model !== decisionPass.model : (typeof result.model !== "string" || !result.model.trim() || result.model === "bonsai")) {
      return `failover decision ran on ${JSON.stringify(result.model)}, route asked for ${decisionPass.model ?? "a named Codex model"}`;
    }
  } else if (result.model !== "bonsai" || result.effort !== "max") return "must identify Bonsai at max effort";
  if (typeof result.plan !== "string" || !result.plan.trim()) return "returned no scoped plan";
  if (!Array.isArray(result.changedFiles) || result.changedFiles.length !== 0) return "reported edits; the local model is decision-only";
  if (!result.source || typeof result.source !== "object" || Array.isArray(result.source) || Object.keys(result.source).length !== Object.keys(source).length || !Object.entries(source).every(([key, value]) => Object.hasOwn(result.source, key) && result.source[key] === value)) return "did not bind the original task, repository, scope and head";
  return null;
}

function selectTask(tasks, scope, taskId) {
  const eligible = selectEligible(tasks, scope);
  return taskId === undefined ? eligible[0] : eligible.find(t => t.id === taskId);
}

function selectRoute({ table, repo, head, executors, reviewLane = "local-claude", localLlmAvailable = true, unavailableTiers = [], failover = true, hostVerdict }, task, { restoring = false } = {}) {
  if (!isSha(head)) return hand("no full starting head", "the 40-character commit the task starts from", { task: task.id });
  // A public label does not confer Cloud execution authority. Resuming a known
  // route can read its past checkpoints without the earlier executors installed.
  const cloudBuildAvailable = task.privacy === "public" && (restoring || typeof executors?.[CLOUD_BUILD_LANE] === "function");
  // DR-071: when a measured unhealthy host keeps Bonsai from deciding, the decision may fail over to a local Claude
  // or Codex session for a public task, so the route stays the normal one (and binds the same routeSha256).
  const decisionFailover = failover !== false && causeFromHost(hostVerdict).cause === "host_unhealthy" && task.privacy === "public"
    && ["local-claude", "local-codex"].some((lane) => typeof executors?.[lane] === "function");
  const route = resolveRoute(table, task.kind, { reviewLane, localLlmAvailable: restoring || localLlmAvailable === true || decisionFailover, unavailableTiers, cloudBuildAvailable });
  if (route.gap) return hand(`no route for kind ${JSON.stringify(task.kind)}`, `the capability-gap route: ${route.route ?? "fallback"}`, { task: task.id, route, who: "cloud lane" });
  if (route.pending) return hand(`route pending: ${route.why ?? "tier unavailable"}`, "the tier to come back; work waits, never runs lower", { task: task.id, route, pending: true });
  if (route.refused) return hand(`route refused: ${route.why}`, "a supported lane configuration", { task: task.id, route });
  // A read-only kind changes no files, so pass 3's proof would be refused after three passes of
  // work (#2176). Refuse it before the decision/Cloud completeness check so the specific reason is reported.
  if (READ_ONLY_KINDS.has(task.kind)) return hand(`read-only ${task.kind} has no proof-policy path yet`, "an explicit read-only proof path in proof-policy.mjs", { task: task.id, route });
  // A kind the local publication route refuses (brain-proposal-pr.mjs refuses ANY classifyDiff match: SAFETY_MACHINERY, DECISION_PATH and OWNER_RESERVED) is never built here and then refused at publish: hand it to the cloud lane before any pass runs, with or without cloud coding.
  // A job of such a kind being RESTORED is handed the same way rather than resumed: its publish would be refused too.
  if (route.localPublishable !== true) return hand(`kind ${JSON.stringify(task.kind)} is not locally publishable`, "the cloud lane builds it (label cloud:build); the local brain route refuses any owner-gated or safety-machinery path at publish", { task: task.id, route, who: "cloud lane" });
  if (route.complete !== true) return hand("pass 1 is missing: requires a Bonsai decision and authorized Cloud coding", "an available Bonsai decision executor and configured cloud-build within existing public-source and sharing grants", { task: task.id, route });
  if (!restoring && typeof executors?.[route.decision.lane] !== "function") return hand("Bonsai decision executor is missing", "the configured decision-only local executor", { task: task.id, route });
  const source = { repository: repo, head, taskId: task.id, scope: task.scope, taskSha256: digest(task) };
  const binding = { repository: repo, taskId: task.id, taskSha256: source.taskSha256, startingCommit: head, routeSha256: digest({ table, route }) };
  return { task, route, source, binding, table };
}

function routeUnits(route) {
  return [{ id: "decision", pass: route.decision }, ...route.passes.map(pass => ({ id: `pass:${pass.pass}`, pass }))];
}

function initialRoute({ binding, route }) {
  const job = new JobState(binding.taskId, binding.repository, route.decision.lane, binding.startingCommit);
  return { v: 1, binding, job: job.snapshot(), attempt: null };
}

/**
 * The pass as it runs after a failover (DR-071): the same pass number, tier, effort, scope and checks on the lane
 * the failover names. A Claude session takes the tier's own model; a Codex session picks its own model (none is
 * named); the cloud review lane names the tier's Claude model as claudeModel, like the other cloud lanes. A
 * decision runs at max effort on the review tier's Claude model or a Codex session. The tier never goes down.
 */
function effectivePass(pass, failover, route, table) {
  if (!failover) return pass;
  const lane = failover.toLane;
  if (pass.phase === "decision") return { ...pass, lane, model: lane === "local-claude" ? route.passes.find((p) => p.pass === 4)?.claudeModel ?? null : null };
  if (lane === pass.lane) return pass;
  const tierModel = table?.tiers?.[pass.tier]?.model ?? null;
  if (lane === CLOUD_REVIEW_LANE) {
    const { model: _model, ...rest } = pass;
    return { ...rest, lane, claudeModel: tierModel };
  }
  return { ...pass, lane, model: lane === "local-claude" ? tierModel : null };
}

const ownFailover = (record) => (record && typeof record === "object" && Object.hasOwn(record, "failover") ? record.failover : null);

// The route slot keeps its lane and tier in the receipt; a failover adds which lane and provider actually ran.
function passDetails(slot, pass, result, context, failover = null) {
  const details = { pass: slot.pass, lane: slot.lane, tier: slot.tier ?? null,
    provider: pass.pass === 4 || isCloudLane(pass.lane) ? result.provider : null,
    model: result.model ?? null, effort: result.effort ?? null, headIn: context.current, headOut: result.head };
  if (pass.pass === 2) details.findings = result.findings.map(f => ({ ...f }));
  if (pass.pass === 3) Object.assign(details, { proof: result.proof,
    findingsAnswered: result.findingsAnswered.map(({ id, disposition }) => ({ id, disposition })),
    openFindings: (result.openFindings ?? []).map(f => ({ ...f })) });
  if (pass.pass === 4) Object.assign(details, { deliveredRef: result.deliveredRef, ownerGated: context.ownerGated,
    reviewFindings: context.reviewFindings, findingsAnswered: context.answered, openFindings: context.openFindings });
  if (failover) details.failover = jsonCopy(failover);
  return details;
}

function advancePass(pass, details, context) {
  context.current = details.headOut;
  // Which provider actually ran each pass: pass 3 must never share pass 2's (independence, DR-071).
  const failover = ownFailover(details);
  context.ran[pass.pass] = { provider: failover?.provider ?? details.provider ?? LANE_PROVIDER[details.lane] ?? null, diagnosis: failover?.diagnosis ?? null };
  if (pass.pass === 2) context.reviewFindings = details.findings;
  if (pass.pass === 3) {
    context.answered = details.findingsAnswered;
    context.openFindings = details.openFindings;
  }
}

/** JobState checks individual records. The runner also owns the exact route grammar. */
function restorePrefix(record, { task, route, source, binding, table }) {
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
  const context = { current: binding.startingCommit, reviewFindings: [], answered: [], openFindings: [], ownerGated: route.ownerGated === true, ran: {} };
  // A saved failover must be a valid availability failover for its unit, and only a public task ever moves.
  const savedFailover = (details, unitId) => {
    const failover = ownFailover(details);
    if (failover !== null && (!validFailover(failover, unitId) || task.privacy !== "public")) throw new Error(`saved ${unitId} failover is not a valid availability failover`);
    return failover;
  };
  let decision;
  if (!pending) {
    decision = take("decision", worker);
    const failover = savedFailover(decision, "decision");
    const { failover: _f, ...bare } = decision ?? {};
    const problem = checkDecisionReceipt(failover ? bare : decision, source, binding.startingCommit, effectivePass(route.decision, failover, route, table));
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
    const failover = savedFailover(details, `pass:${pass.pass}`);
    const ran = effectivePass(pass, failover, route, table);
    const result = { ...details, ok: true, head: details?.headOut };
    const problem = checkReceipt(ran, result, task, context.reviewFindings, context.current);
    if (problem || !isDeepStrictEqual(details, passDetails(pass, ran, result, context, failover))) throw new Error(`saved pass ${pass.pass} ${problem ?? "does not bind its assigned route and preceding evidence"}`);
    if (failover && isCloudLane(ran.lane) && details.provider !== failover.provider) throw new Error(`saved pass ${pass.pass} failover names a different provider from its receipt`);
    if (pass.pass === 3 && (failover?.provider ?? LANE_PROVIDER[ran.lane] ?? details.provider) === context.ran[2]?.provider) throw new Error("saved pass 3 ran on the provider pass 2 used");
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
  return hand(`route pending: qualified usage and claim evidence unavailable${diagnosisText(extra.diagnosis)}`, "a fresh qualified observation for the selected unit and claim tip", {
    pending: true, reasonCode: "provider_unavailable", task: selected.task.id, route: selected.route, ...extra,
  });
}

function observationRequest(selected, unit, head, claimSha) {
  return { binding: jsonCopy(selected.binding), unit: unit.id, lane: unit.pass.lane, head, claimSha, planning: claimSha === null };
}

// `prefer` ({ provider }) is passed ONLY for a failover unit on a CLOUD lane, where the lane alone does not name the
// provider: it asks the host for that provider's account. A local lane names its provider, so nothing extra is
// passed there. A host that does not understand `prefer` answers with a mismatch, which is unknown, so that failover
// does not happen (fail-closed).
const preferFor = (lane, provider) => (isCloudLane(lane) && provider ? { provider } : undefined);
function observe(beforeUnit, request, prefer) {
  let result;
  try { result = prefer === undefined ? beforeUnit(jsonCopy(request)) : beforeUnit(jsonCopy(request), { ...prefer }); } catch { return null; }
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

function admitted(observation, unit, wantProvider = null) {
  if (observation?.state !== "available" || observation.wakeAtMs !== null) return false;
  const ref = observation.executorRef;
  const evidence = observationRef(observation.observationRef);
  if (!evidence) return false;
  if (unit.id === "decision" && unit.pass.lane === "local-llm") {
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
  // A failover asks for one provider; the qualified executor must be that provider (DR-071).
  if (wantProvider !== null && ref.provider !== wantProvider) return false;
  if (lane === "local-codex") return ref.provider === "codex" && ref.client === "codex-cli";
  if (lane === "local-claude") return ref.provider === "claude" && ref.client === "claude-code" && ref.model === unit.pass.model;
  if (lane === CLOUD_REVIEW_LANE) return unit.id !== "decision" && ref.client === "cloud-worker" && (ref.provider !== "claude" || ref.model === unit.pass.claudeModel);
  return unit.id !== "decision" && (lane === CLOUD_BUILD_LANE || lane === "cloud-final") && (ref.provider !== "claude" || ref.model === unit.pass.claudeModel);
}

function plan(options, selected) {
  let unavailableTiers = [...(options.unavailableTiers ?? [])];
  // Selection may use the existing upward fallback once. Never apply ordinary
  // account observations to a pinned claim's route or consider them execution permission.
  // A unit whose own lane is refused for an availability cause still plans when a failover candidate is admitted
  // (DR-071): the same tier on the other provider is tried before resolving up a tier.
  const plannable = (current, unit) => {
    const start = current.binding.startingCommit;
    const observed = observe(options.beforeUnit, observationRequest(current, unit, start, null));
    if (admitted(observed, unit)) return true;
    if (options.failover === false) return false;
    // A starved host's local admission may refuse the decision; the measured host verdict is the evidence then.
    const { cause } = unit.id === "decision" && options.localLlmAvailable === false ? causeFromHost(options.hostVerdict) : causeFromObservation(observed);
    return failoverCandidates({ unitId: unit.id, slotLane: unit.pass.lane, failedLane: unit.pass.lane, failedProvider: LANE_PROVIDER[unit.pass.lane] ?? null,
      cause, isPublic: current.task.privacy === "public" }).some((candidate) => {
      if (typeof options.executors?.[candidate.lane] !== "function") return false;
      const ran = { id: unit.id, pass: effectivePass(unit.pass, { toLane: candidate.lane, provider: candidate.provider }, current.route, current.table) };
      return admitted(observe(options.beforeUnit, observationRequest(current, ran, start, null), preferFor(ran.pass.lane, candidate.provider)), ran, candidate.provider);
    });
  };
  for (let choice = 0; choice < 2; choice++) {
    const denied = routeUnits(selected.route).filter(unit => !plannable(selected, unit));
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
  const primary = selectRoute({ ...options, unavailableTiers: [] }, task, { restoring: true });
  if (primary.status || primary.binding.routeSha256 === saved.binding.routeSha256) return primary;
  const alternative = selectRoute({ ...options, unavailableTiers: [primary.route.tier] }, task, { restoring: true });
  return !alternative.status && alternative.binding.routeSha256 === saved.binding.routeSha256 ? alternative : primary;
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

function runRoute({ selected, executors, localLlmAvailable, fitRefusal, restored, lifecycle, failover: failoverOn = true, nowMs, hostVerdict }) {
  const { task, route, source, table } = selected;
  const { job, context, completed } = restored;
  let { decision } = restored;
  const units = routeUnits(route);
  // The diagnosis time comes from an injected clock only; with none it is recorded as null, never invented.
  const clock = () => { try { const t = typeof nowMs === "function" ? nowMs() : null; return Number.isSafeInteger(t) && t >= 0 ? t : null; } catch { return null; } };
  const diagnose = (unit, lane, provider, found) => makeDiagnosis({ unit: unit.id, lane, provider, cause: found.cause, evidence: found.evidence, atMs: clock() });
  for (const unit of units.slice(completed)) {
    const slot = unit.pass;
    const deciding = unit.id === "decision";
    const stop = (why, diagnosis = null) => lifecycle.stop({ unit, why, diagnosis });
    const tried = [];
    let failover = null;
    let firstDenied = null;
    // The next lane for the SAME unit after a diagnosed availability failure (DR-071), or null. Never for a work
    // failure or an unknown, never with failover switched off, never to a lane with no configured executor.
    const next = (d, failedLane, failedProvider, reason = "availability", avoidProvider = unit.id === "pass:3" ? context.ran[2]?.provider ?? null : null) => {
      tried.push({ lane: failedLane, provider: failedProvider });
      if (failoverOn === false || !failsOver(d)) return null;
      for (const candidate of failoverCandidates({ unitId: unit.id, slotLane: slot.lane, failedLane, failedProvider, cause: d.cause, avoidProvider, tried,
        isPublic: task.privacy === "public" })) {
        tried.push(candidate);
        if (typeof executors?.[candidate.lane] !== "function") continue;
        return { fromLane: failedLane, toLane: candidate.lane, provider: candidate.provider, reason, diagnosis: d };
      }
      return null;
    };
    // Independence: pass 3 never runs on the provider pass 2 actually used. When a pass 2 failover put pass 3's own
    // lane on that provider, pass 3 moves (the other local session, then the cloud lane); with none, it waits.
    if (unit.id === "pass:3" && failoverOn !== false) {
      const p2 = context.ran[2];
      if (p2?.provider && p2.provider === (LANE_PROVIDER[slot.lane] ?? null)) {
        failover = p2.diagnosis ? next(p2.diagnosis, slot.lane, null, "independence", p2.provider) : null;
        if (!failover) return lifecycle.defer(unit, null, p2.diagnosis);
      }
    }
    for (;;) {
      const pass = effectivePass(slot, failover, route, table);
      const lane = pass.lane;
      const run = executors?.[lane];
      if (typeof run !== "function") return stop("has no executor configured");
      if (deciding && lane === "local-llm" && localLlmAvailable !== true) {
        const d = diagnose(unit, lane, "bonsai", causeFromHost(hostVerdict));
        const again = next(d, lane, "bonsai");
        if (again) { failover = again; continue; }
        return stop("is unavailable on this host", d);
      }
      // A restored route whose decision has not completed is refused here by a negative LIVE fit
      // verdict, before any admission write or executor. A completed decision is never re-judged:
      // the fit sizes the Bonsai decision only, and is not part of the saved evidence.
      if (deciding && lane === "local-llm" && fitRefusal) return stop(`does not fit Bonsai budget: ${fitRefusal}`);
      const asked = failover?.provider ?? LANE_PROVIDER[lane] ?? null;
      const permit = lifecycle.begin({ id: unit.id, pass }, context.current, failover, slot.lane);
      if (permit.denied) {
        const d = diagnose(unit, lane, asked, causeFromObservation(permit.observed));
        firstDenied ??= { observed: permit.observed, diagnosis: d };
        const again = next(d, lane, asked);
        if (again) { failover = again; continue; }
        // Logged pending with the first availability diagnosis and re-issued when capacity returns (DR-047 rule 5).
        return lifecycle.defer(unit, firstDenied.observed, failsOver(firstDenied.diagnosis) ? firstDenied.diagnosis : d);
      }
      if (permit.hand) return permit.hand;
      const req = { task, repo: source.repository, source, pass, head: context.current, role: route.role,
        skills: route.skills, validators: route.validators, ownerGated: route.ownerGated };
      if (failover) req.failover = jsonCopy(failover);
      if (!deciding) Object.assign(req, { decision, reviewFindings: pass.pass >= 3 ? context.reviewFindings : undefined,
        findingsAnswered: pass.pass === 4 ? context.answered : undefined, openFindings: pass.pass === 4 ? context.openFindings : undefined });
      let result;
      let problem;
      try {
        result = run(jsonCopy(req), permit.control);
        if (typeof result?.then === "function") throw new Error("asynchronous executor outcome");
        if (result && typeof result === "object") result = jsonCopy(result);
        problem = deciding ? checkDecisionReceipt(result, source, context.current, pass) : checkReceipt(pass, result, task, context.reviewFindings, context.current);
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
        // The route slot owns the JobState; a failover is recorded on the receipt, never as a different worker.
        if (job.status === "PENDING") job.claim(slot.lane, job.getVersion());
        if (job.assignedWorkerId !== slot.lane) job.handoff(slot.lane, job.getVersion(), job.assignedWorkerId);
        if (deciding) {
          decision = jsonCopy(result);
          if (failover) decision.failover = jsonCopy(failover);
          job.checkpoint({ type: "decision", details: decision }, job.getVersion(), slot.lane);
        } else {
          const details = passDetails(slot, pass, result, context, failover);
          job.checkpoint({ type: pass.pass === 4 ? "cloud-handoff" : "pass", details }, job.getVersion(), slot.lane);
          if (pass.pass === 3) job.checkpoint({ type: "verification", details: passVerification(result.proof) }, job.getVersion(), slot.lane);
          advancePass(slot, details, context);
        }
        const held = lifecycle.finish(outcome, job, stop);
        if (held) return held;
        break;
      }
      const ranOn = permit.executorRef?.provider ?? asked;
      const d = diagnose(unit, lane, ranOn, causeFromRun({ result, problem, terminal: outcome.parentTerminal }));
      // Only a CLOSED original (proved terminal, owned children joined) may be re-issued: an unknown one may still be running.
      if (outcome.state === "closed" && (outcome.disposition === "failed" || outcome.disposition === "not_started")) {
        const again = next(d, lane, ranOn);
        if (again) {
          if (!lifecycle.close(outcome)) return stop("could not reconcile the original attempt closure; held", d);
          failover = again;
          continue;
        }
      }
      return lifecycle.finish(outcome, job, stop, d);
    }
  }
  // The cloud still owns its final review and landing after the handoff.
  return { status: "handed-to-cloud", task: task.id, route, job: job.snapshot(), ...lifecycle.identity() };
}

// Two pending records say the same thing when only the diagnosis id and time differ: no claim rewrite per tick.
const samePending = (a, b) => {
  if (!a || !b) return false;
  const strip = ({ diagnosis, ...rest }) => ({ ...rest, diagnosis: diagnosis ? { ...diagnosis, id: null, atMs: null } : null });
  return isDeepStrictEqual(strip(a), strip(b));
};

function claimedLifecycle(selected, owned, tip, initial, beforeUnit) {
  let claimSha = tip;
  let saved = initial;
  const identity = () => ({ claimSha });
  const pending = (diagnosis = null) => pendingHand(selected, { ...identity(), job: saved.job, ...(diagnosis ? { diagnosis } : {}) });
  const write = (route) => {
    let report;
    try { report = saveRouteClaim({ ...owned, expectedClaimSha: claimSha, route }); } catch { return false; }
    if (!report.ok || !isSha(report.claimSha) || report.claimSha === claimSha || !isDeepStrictEqual(report.route, route)) return false;
    claimSha = report.claimSha;
    saved = report.route;
    return true;
  };
  const lifecycle = {
    identity,
    begin(unit, head, failover = null, slotLane = unit.pass.lane) {
      const request = observationRequest(selected, unit, head, claimSha);
      const observed = observe(beforeUnit, request, preferFor(unit.pass.lane, failover?.provider));
      if (!admitted(observed, unit, failover?.provider ?? null)) return { denied: true, observed };
      const executorRef = jsonCopy(observed.executorRef);
      const admission = { request, observationRef: observationRef(observed.observationRef) };
      const attempt = { id: randomBytes(16).toString("hex"), unit: unit.id, lane: slotLane, state: "intent", disposition: null, parentTerminal: null,
        ...(failover ? { failover: jsonCopy(failover) } : {}) };
      if (!write({ v: saved.v, binding: saved.binding, job: saved.job, attempt })) return { hand: pending() };
      let observations = 0;
      let terminal = null;
      const invocation = { id: attempt.id, unit: unit.id, lane: request.lane, head, claimSha, policySha256: executorRef.policySha256, executorRefSha256: digest(executorRef) };
      return { executorRef, readTerminal: () => terminal, control: { attemptId: attempt.id, claimSha, admission, executorRef: jsonCopy(executorRef), onTerminal(value) {
        observations++;
        terminal = observations === 1 ? terminalFor(value, invocation) : null;
      } } };
    },
    // No lane can run the unit now: record WHY in the claim and wait for capacity. A failed original cannot be
    // deferred (the claim holds it), so that is a held HAND with the same diagnosis.
    defer(unit, observed, diagnosis = null) {
      const attempt = saved.attempt;
      if (attempt !== null && !(attempt.state === "closed" && ["completed", "not_started"].includes(attempt.disposition))) {
        return lifecycle.stop({ unit, why: "has no available failover after a failed original; held", diagnosis });
      }
      const snapshot = { unit: unit.id, reasonCode: "provider_unavailable", observationRef: observationRef(observed?.observationRef),
        wakeAtMs: Number.isSafeInteger(observed?.wakeAtMs) && observed.wakeAtMs > 0 ? observed.wakeAtMs : null, ...(diagnosis ? { diagnosis } : {}) };
      if (!samePending(saved.pending, snapshot)) write({ ...saved, pending: snapshot });
      return pending(diagnosis);
    },
    stop({ unit, why, diagnosis = null }) {
      const reason = `${unit.id === "decision" ? `pass 1 decision on ${unit.pass.lane}` : `pass ${unit.pass.pass} on ${unit.pass.lane}`} ${why}${diagnosisText(diagnosis)}`;
      // The caller still gets the existing INTERRUPTED job display. The claim
      // retains the exact old checkpoint prefix, and cannot use this display to resume.
      const display = JobState.restore(saved.job);
      if (display.status === "PENDING") display.claim(unit.pass.lane, display.getVersion());
      if (display.assignedWorkerId !== unit.pass.lane) display.handoff(unit.pass.lane, display.getVersion(), display.assignedWorkerId);
      display.interrupt(reason, display.getVersion(), unit.pass.lane);
      return hand(reason, "the qualified original receipt or unchanged held claim", { task: selected.task.id, route: selected.route, job: display.snapshot(),
        ...(diagnosis ? { diagnosis } : {}), ...identity() });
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
    // Close a failed or not-started original before its failover is issued (DR-071). The claim keeps it in history.
    close(outcome) {
      const { state, disposition, parentTerminal } = outcome;
      return write({ ...saved, attempt: { ...saved.attempt, state, disposition, parentTerminal }, job: saved.job });
    },
    finish(outcome, job, stop, diagnosis = null) {
      const { state, disposition, problem, parentTerminal } = outcome;
      const attempt = { ...saved.attempt, state, disposition, parentTerminal };
      if (!write({ ...saved, attempt, job: disposition === "completed" ? job.snapshot() : saved.job })) return stop("could not reconcile the original attempt closure; held", diagnosis);
      if (disposition === "not_started") return pending(diagnosis);
      if (disposition !== "completed") return stop(problem, diagnosis);
      return null;
    },
  };
  return lifecycle;
}

/**
 * Run only the next units of an owned route under fresh, exact-tip admission.
 *
 * Decision workload fit (owner 2026-11-23, #2581 carried decisions-only; re-ported from #2617 onto the
 * resumable route). `fit` is a verdict `{ fits, why, estimate }` or a function `({ task, tier }) => verdict`.
 * It is ADVISORY OUTPUT, recomputed on every call and never written into the claim, the binding or any
 * checkpoint: its inputs (quota, host, budget) are live observations, not evidence of what a unit did.
 *  - A SUPPLIED verdict that is not exactly fits:true refuses with "decision does not fit Bonsai budget: <why>":
 *    on a fresh run before any claim, observation or executor; on a restore whose decision has not
 *    completed, before that decision's admission write or executor (runRoute). A restore past the decision
 *    is not re-judged.
 *  - A positive verdict admits nothing (authority: false); an omitted one is recorded as unknown.
 *  - Every result after task selection carries the verdict as `fit`.
 */
export function runNext(options) {
  const { tasks, scope, continuation } = options;
  const { taskId } = continuation ?? {};
  const resuming = taskId !== undefined || continuation?.expectedClaimSha !== undefined;
  const taskRow = selectTask(tasks, scope, taskId);
  if (!taskRow) return !resuming ? { status: "idle" } : hand("claimed route task is no longer eligible", "the original bound task and scope", { task: taskId });
  const task = jsonCopy(taskRow);
  const { table, fit, localLlmAvailable = true } = options;
  const kindEntry = typeof task.kind === "string" && Object.hasOwn(table?.kinds ?? {}, task.kind) ? table.kinds[task.kind] : null;
  const fitResult = fitAuthority(fit === undefined ? undefined : fitVerdict(fit, jsonCopy(task), kindEntry?.tier, localLlmAvailable), table?.lanes?.["local-llm"]?.budget);
  const fitRefusal = fit !== undefined && fitResult.fits !== true ? fitResult.why : null;
  return { ...runOwned(options, task, resuming, fitRefusal, fitResult), fit: fitResult };
}

/** Identify a fresh GitLab issue eligible for the normal Mac assignment flow. */
export function gitLabIssueOrigin(project, issue) {
  if (!inspectGitLabIssueIntake([issue], project).ok || issue.state !== "opened" || issue.issue_type !== "issue"
    || issue.confidential || issue.moved_to_id != null || !issue.labels.includes("brain:ready")
    || issue.labels.includes("cloud:build") || issue.labels.includes("brain:attempt-3")
    || issue.labels.some(label => ["brain:hold", "owner:hold", "owner:reserved"].includes(label))
    || !Number.isSafeInteger(issue.id) || issue.id < 1 || typeof issue.title !== "string" || !issue.title.trim()
    || typeof issue.description !== "string" || !issue.description.trim()
    || !isGitLabTimestamp(issue.updated_at)) return null;
  return {
    projectId: project.id, projectUrl: project.url, iid: issue.iid, issueId: issue.id, updatedAt: issue.updated_at,
    issueSha256: digest([issue.title, issue.description, [...new Set(issue.labels)].sort()]),
  };
}

/**
 * Observe one explicit managed assignment and make the exact task consumed by
 * runGitLabNext. No claim or executor is called during preparation.
 */
export function prepareGitLabIssueAssignment({ project, base, head, scope, assignment, readProject, readIssue, readBase } = {}) {
  if (!exactKeys(project, ["id", "url"]) || !inspectGitLabIssueIntake([], project).ok || !isSha(head)
    || typeof base !== "string" || !base || typeof readProject !== "function"
    || typeof readIssue !== "function" || typeof readBase !== "function"
    || !exactKeys(assignment, ["iid", "kind", "scope", "privacy", "priority", "dependencies", "files", "tests"])) return null;
  try {
    const { iid, kind, scope: taskScope, privacy, priority, dependencies, files, tests } = jsonCopy(assignment);
    if (!Number.isSafeInteger(iid) || iid < 1 || typeof kind !== "string" || !kind.trim() || privacy !== "public"
      || ![files, tests].every(paths => Array.isArray(paths) && paths.every(isPlainRelativePath))) return null;
    const task = { id: `gitlab-issue:${project.id}:${iid}`, kind, scope: taskScope, privacy, priority,
      status: "queued", dependencies, files, tests };
    if (selectEligible([task], scope).length !== 1) return null;
    const currentBase = () => {
      const branch = readBase({ projectId: project.id, branch: base });
      return branch?.name === base && branch.protected === true && branch.commit?.id === head;
    };
    if (!publicGitLabProject(project, readProject) || !currentBase()) return null;
    const issue = readIssue({ projectId: project.id, iid });
    const origin = gitLabIssueOrigin(project, issue);
    if (origin?.iid !== iid || !currentBase()) return null;
    return { ...task, title: issue.title, body: issue.description, gitLabOrigin: origin };
  } catch { return null; }
}

function publicGitLabProject(project, readProject) {
  const observed = readProject({ projectId: project.id });
  return observed?.id === project.id && observed.web_url === project.url && observed.visibility === "public";
}

/**
 * The managed caller supplies the registered task, project-bound issue reader,
 * claim transport and ordinary per-unit observations. An issue label or snapshot
 * never assigns a task, grants sharing, or replaces the existing runner admission.
 */
export function runGitLabNext({ project, base, task, readProject, readIssue, readBase, beforeUnit, head, scope, continuation, fit,
  localLlmAvailable, table, executors, reviewLane, unavailableTiers, failover, nowMs, hostVerdict } = {}) {
  const refused = () => hand("GitLab route pending: assignment or admission evidence unavailable",
    "the original assigned issue, exact protected base and registered Mac coordinator", { pending: true });
  const forge = continuation?.forge;
  if (!isGitLabQueueForge(forge, { id: project?.id, url: project?.url, base }) || continuation.lane !== "mac-brain"
    || typeof continuation.token !== "string" || !continuation.token.trim() || typeof readProject !== "function"
    || typeof readIssue !== "function" || typeof readBase !== "function"
    || typeof beforeUnit !== "function" || typeof fit !== "function" || typeof localLlmAvailable !== "boolean"
    || !table || typeof table !== "object" || Array.isArray(table) || !isSha(head)) return refused();
  const expectedProject = Object.freeze({ id: project.id, url: project.url });
  let selected;
  try {
    selected = jsonCopy(task);
    if (selectEligible([selected], scope).length !== 1) return refused();
  } catch { return refused(); }
  const iid = selected.gitLabOrigin?.iid;
  if (!Number.isSafeInteger(iid) || iid < 1 || selected.id !== `gitlab-issue:${expectedProject.id}:${iid}`
    || (continuation.taskId !== undefined && continuation.taskId !== selected.id)) return refused();
  const current = () => {
    try {
      if (!publicGitLabProject(expectedProject, readProject)) return false;
      const issue = readIssue({ projectId: expectedProject.id, iid });
      const origin = gitLabIssueOrigin(expectedProject, issue);
      if (origin?.iid !== iid || !isDeepStrictEqual(origin, selected.gitLabOrigin)) return false;
      if (selected.body !== issue.description || selected.title !== issue.title) return false;
      const branch = readBase({ projectId: expectedProject.id, branch: base });
      return branch?.name === base && branch.protected === true && branch.commit?.id === head && forge.mainline().sha === head;
    } catch { return false; }
  };
  if (!current()) return refused();
  return runNext({ tasks: [selected], scope, repo: expectedProject.url, head, table, executors, reviewLane,
    unavailableTiers, fit, localLlmAvailable, continuation, expectedClaimBase: head, failover, nowMs, hostVerdict,
    beforeUnit: (request, ...prefer) => {
      if (!current()) return null;
      const observation = beforeUnit(request, ...prefer);
      return observation && current() ? observation : null;
    },
  });
}

function runOwned(options, task, resuming, fitRefusal, fitResult) {
  const { executors, beforeUnit, continuation, expectedClaimBase, localLlmAvailable = true } = options;
  const { lane, token, taskId, expectedClaimSha, forge } = continuation ?? {};
  const owned = { lane, token, taskId: task.id, forge };
  let selected = selectRoute(options, task, { restoring: resuming });
  if (selected.status && !resuming) return selected;
  // A fresh decision that does not fit stops here: before planning observations, any claim or any
  // executor. Never a local implementation, never a skipped decision, never a Cloud bypass.
  if (!resuming && fitRefusal) {
    return hand(`decision does not fit Bonsai budget: ${fitRefusal}`, "a smaller task, a measured decision budget that covers it, quota, or a fit host", { task: task.id, route: selected.route, ...(fitResult?.escalation ? { escalation: fitResult.escalation } : {}) });
  }
  if (typeof beforeUnit !== "function" || !forge || typeof forge !== "object" || typeof lane !== "string" || typeof token !== "string" || !token.trim()
    || (resuming && (taskId === undefined || !isSha(expectedClaimSha)))) {
    return pendingHand(selected.status ? { task, route: selected.route } : selected);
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
    try { created = claim({ ...owned, tasks: [task], route: saved, expectedBase: expectedClaimBase }); } catch { return pendingHand(selected); }
    if (created.reasonCode === "route_base_changed") {
      return hand("the protected base changed before claim creation", "reselect the issue and plan from the current protected base",
        { pending: true, reasonCode: created.reasonCode, task: task.id, route: selected.route });
    }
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
  return runRoute({ selected, executors, localLlmAvailable, fitRefusal, restored, lifecycle: claimedLifecycle(selected, owned, tip, saved, beforeUnit),
    failover: options.failover !== false, nowMs: options.nowMs, hostVerdict: options.hostVerdict });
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

/** Executors from a config object: { "local-llm": [argv...], "local-claude": [...], "local-codex": [...], "cloud-final": [...], "cloud-build": [...] (required for implementation) }. */
export function executorsFromConfig(config) {
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new TypeError("the route-runner config must be an object of lane -> argv");
  const out = Object.create(null);
  for (const [lane, argv] of Object.entries(config)) out[lane] = commandExecutor(argv);
  return out;
}

// CLI: node scripts/mac/local-brain/route-runner.mjs --tasks <queue.json> --scope <path> --repo <owner/name> --head <sha> --config <route-runner.config.json> [--review-lane local-codex] [--no-local-llm] [--remaining-calls N] [--root <checkout>] [--no-failover]
// Failover (DR-071) is on by default; --no-failover restores the pre-DR-071 behaviour. A "cloud-review" lane in the config
// is the independent cloud provider for pass 2 or 3; without it, a provider collision waits pending instead.
// The decision fit is OPT-IN by --remaining-calls (#2655 review item 6): the brain's caller is not in this
// tree, and a fit built on every call would refuse every Bonsai decision for a caller that predates the flag.
//  - flag absent: no verdict is supplied. The result records the fit as unknown (fits: null, never a pass),
//    stderr says so, and the run is admitted or refused exactly as before the fit existed.
//  - flag present: the fit is evaluated from the task text (task.body) and its named files (task.files,
//    task.tests: lists of repo-relative path strings, [] when none; an absent list is unknown) under --root
//    (default: the working directory). A blank, missing or unparseable value is quota UNKNOWN, which refuses.
//  - --root without --remaining-calls is a caller error (exit 2): a root only matters to the fit.
// Prints the result as JSON. Exit 0 idle or handed-to-cloud, 3 hand (the caller raises it with hand:raise).
if (isMainModule(process.argv[1], import.meta.url)) {
  const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
  const need = ["--tasks", "--scope", "--repo", "--head", "--config"].filter((n) => !arg(n));
  if (need.length) { console.error(`route-runner: missing ${need.join(", ")}`); process.exit(2); }
  let hostVerdict = "unknown", hostLine = "host=unknown (host-health threw)", hostMemory;
  try { const measured = measureHost(); const reading = judgeHost(measured); hostVerdict = reading.verdict; hostLine = hostSummary(reading); hostMemory = hostMemoryFrom(measured) ?? undefined; } catch { /* unknown: never assumed fit */ }
  const localLlmAvailable = localLlmAvailableFor({ operatorDisabled: process.argv.includes("--no-local-llm"), hostVerdict });
  if (!localLlmAvailable) console.error(`route-runner: Bonsai decisions unavailable: ${hostVerdict !== "ok" ? hostLine : "operator opt-out (--no-local-llm)"}`);
  const table = loadRoutingTable();
  // --root, when given, must name a path: a blank value or a missing one (the flag last, or followed by
  // another flag) is refused, never read as "the working directory" (#2655 review).
  let root = process.cwd();
  if (process.argv.includes("--root")) {
    const given = arg("--root");
    if (typeof given !== "string" || !given.trim() || given.startsWith("--")) { console.error("route-runner: --root needs a checkout path (blank or missing value refused)"); process.exit(2); }
    root = given;
  }
  const fitRequested = process.argv.includes("--remaining-calls");
  // A root only matters to the fit, so --root without --remaining-calls is a caller error, not a no-op.
  if (process.argv.includes("--root") && !fitRequested) { console.error("route-runner: --root is only read by the decision fit; give --remaining-calls with it, or drop --root"); process.exit(2); }
  const remainingCalls = fitRequested ? parseRemainingCalls(arg("--remaining-calls")) : undefined;
  if (!fitRequested) console.error("route-runner: decision fit not evaluated: --remaining-calls was not given (recorded as unknown, not passed)");
  const result = runNext({
    tasks: JSON.parse(readFileSync(arg("--tasks"), "utf8")),
    scope: arg("--scope"),
    table,
    fit: fitRequested ? checkoutFit({ root, table, remainingCalls, hostVerdict, hostMemory }) : undefined,
    repo: arg("--repo"),
    head: arg("--head"),
    executors: executorsFromConfig(JSON.parse(readFileSync(arg("--config"), "utf8"))),
    reviewLane: arg("--review-lane") ?? "local-claude",
    localLlmAvailable,
    // DR-071: failover is on unless --no-failover; the clock is read here, at the edge, for the diagnosis time only.
    failover: !process.argv.includes("--no-failover"),
    hostVerdict,
    nowMs: () => Date.now(),
  });
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.status === "hand" ? 3 : 0);
}
