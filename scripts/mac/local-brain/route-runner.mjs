/**
 * SignalGrid Local Brain: the route runner. It is the execution link between the brain's
 * queue and the four-pass route.
 *
 * The local brain owns the work and the queue (owner decision, 2026-11-15). This module takes
 * the brain's top eligible task (task-selector.mjs), resolves its route (scripts/lib/task-route.mjs,
 * DR-047 as data) and walks one JobState (job-state.mjs) through the passes:
 *
 *   pass 1  local LLM: intake, scoped plan, first implementation. When the local LLM is unavailable,
 *           a task explicitly marked `privacy: "public"` is offloaded to the cloud-build executor at
 *           its own routed tier instead of waiting; any other or missing privacy value never leaves
 *           the Mac and stops with the missing-pass-1 hand, as before
 *           Workload fit (owner 2026-11-23): given a `fit` input, pass 1 stays local only when the task
 *           FITS the local model (localFit: a known token estimate inside the budget in task-routing.json,
 *           a tier the local model takes, quota for its calls, a fit host). A task that does not fit is
 *           treated as "local LLM unavailable" for pass 1: public goes to cloud-build at its own tier,
 *           any other stops with the named hand "does not fit local budget: <why>". Every result and the
 *           pass-1 receipt carry the verdict (estimate and reason).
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
 * The job is left INTERRUPTED with the reason recorded, so a later run can resume it.
 *
 * Executors are injected: each is `(request) => result`. commandExecutor() below turns a command
 * into one (JSON in on stdin, JSON out on stdout). The commands are the Mac's to configure
 * (route-runner.config.json, which never lives in the tree). With no executor for a lane, the run
 * refuses; it never runs a default.
 *
 * Deterministic: no clock, no randomness. Times and ids come from the queue and the executors.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, lstatSync } from "node:fs";
import { isAbsolute, join, normalize } from "node:path";
import { selectEligible } from "./task-selector.mjs";
import JobState from "./job-state.mjs";
import { assessProof } from "./proof-policy.mjs";
import { resolveRoute, loadRoutingTable, CLOUD_BUILD_LANE } from "../../lib/task-route.mjs";
import { isMainModule } from "../../lib/is-main.mjs";
import { estimateTokens, budgetProblems, DEFAULT_SAFETY, DEFAULT_TIERS, NEVER_LOCAL_TIERS } from "../../lib/workload-estimate.mjs";
import { measure as measureHost, judge as judgeHost, tickSummary as hostSummary } from "../host-health.mjs";

/**
 * Is pass 1's local LLM available to this run? Only when the operator has not said no
 * (`--no-local-llm`) AND the host is fit (`host-health.mjs` verdict "ok"). Owner, 2026-11-22: the Mac
 * ran at 91–95% swap while local builds stopped as "model call failed"; a model call cannot finish on a
 * host that is out of memory. A starved or unreadable host therefore counts as "local LLM unavailable",
 * and the runner's existing hand-off applies: a task marked privacy "public" goes to the cloud-build
 * executor at its routed tier, and any other task stops with the missing-pass-1 hand. Pressure,
 * critical and unknown all read unavailable; no verdict reads available except "ok".
 */
export function localLlmAvailableFor({ operatorDisabled = false, hostVerdict } = {}) {
  return operatorDisabled !== true && hostVerdict === "ok";
}

/**
 * Does this task FIT the local model? (Owner, 2026-11-23: route Bonsai by token need and usage, as
 * Claude and Codex already route by tier and usage under DR-047.) Local only when ALL hold:
 *  - the estimate is known and at or under budget.contextTokens * budget.safety (default 0.6);
 *  - the task tier is in budget.tiers (default mechanical and build; judgment goes to the cloud);
 *  - the remaining local-model quota covers budget.callsPerTask;
 *  - the host verdict is "ok" (localLlmAvailableFor above).
 * Anything unknown, missing or malformed is { local: false } with the reason named: it never claims a
 * fit it cannot show. Pure: no clock, no randomness, no I/O.
 * @returns {{ local: boolean, why: string, estimate: object|null }}
 */
export function localFit({ estimate, tier, budget, quota, hostVerdict } = {}) {
  const no = (why) => ({ local: false, why, estimate: estimate ?? null });
  const bad = budgetProblems(budget);
  if (bad.length) return no(`local-llm budget unusable: ${bad[0]}`);
  if (!estimate || typeof estimate !== "object" || estimate.known !== true || !Number.isSafeInteger(estimate.tokens) || estimate.tokens < 0) {
    return no(`token estimate unknown${estimate && typeof estimate.why === "string" ? ` (${estimate.why})` : ""}`);
  }
  const safety = budget.safety ?? DEFAULT_SAFETY;
  const tiers = budget.tiers ?? DEFAULT_TIERS;
  const ceiling = Math.floor(budget.contextTokens * safety);
  if (estimate.tokens > ceiling) return no(`about ${estimate.tokens} tokens is over the local budget of ${ceiling} (${budget.contextTokens} x ${safety})`);
  if (typeof tier === "string" && NEVER_LOCAL_TIERS.includes(tier)) return no(`tier ${tier} is never local; judgment work goes to the cloud`);
  if (typeof tier !== "string" || !tiers.includes(tier)) return no(`tier ${JSON.stringify(tier ?? null).replace(/"/g, "")} is not one the local model takes (${tiers.join(", ")})`);
  const remaining = quota && typeof quota === "object" ? quota.remainingCalls : undefined;
  if (!Number.isSafeInteger(remaining) || remaining < 0) return no(`local-model quota unknown (remaining calls ${JSON.stringify(remaining ?? null)})`);
  if (remaining < budget.callsPerTask) return no(`local-model quota ${remaining} does not cover ${budget.callsPerTask} call(s) per task`);
  if (!localLlmAvailableFor({ hostVerdict })) return no(`host is not fit for a local model call (verdict ${JSON.stringify(hostVerdict ?? null)})`);
  return { local: true, why: `fits: about ${estimate.tokens} of ${ceiling} tokens, tier ${tier}, quota ${remaining} >= ${budget.callsPerTask}, host ok`, estimate };
}

// Ask the caller's fit function (or take its precomputed verdict) for this task. A malformed verdict
// or a throw is not a fit.
// or a throw is not a fit. Whatever the verdict says, the runner itself refuses a local pass 1 for a
// never-local tier (judgment) and when the local LLM is unavailable (operator opt-out or a starved host),
// so the recorded verdict always agrees with the lane pass 1 actually ran on.
function fitVerdict(fit, task, tier, localLlmAvailable) {
  let v;
  try { v = typeof fit === "function" ? fit({ task, tier }) : fit; } catch (e) { return { local: false, why: `fit check threw: ${e?.message ?? String(e)}`, estimate: null }; }
  if (!v || typeof v !== "object" || Array.isArray(v) || !Object.hasOwn(v, "local") || typeof v.local !== "boolean") return { local: false, why: "fit verdict malformed", estimate: null };
  const estimate = Object.hasOwn(v, "estimate") ? v.estimate ?? null : null;
  const why = Object.hasOwn(v, "why") && typeof v.why === "string" && v.why.trim() ? v.why : v.local ? "fits (no reason given)" : "does not fit (no reason given)";
  if (v.local && NEVER_LOCAL_TIERS.includes(tier)) return { local: false, why: `tier ${tier} is never local; judgment work goes to the cloud`, estimate };
  if (v.local && localLlmAvailable !== true) return { local: false, why: "the local LLM is unavailable (operator opt-out or a host that is not fit)", estimate };
  return { local: v.local, why, estimate };
}

/** The CLI's fit: sizes from the checkout, the table's budget, the given quota and host verdict. */
export function checkoutFit({ root, table, remainingCalls, hostVerdict }) {
  return ({ task, tier }) => localFit({
    estimate: estimateTokens({ body: task?.body, files: sizesFromCheckout(root, task?.files), tests: sizesFromCheckout(root, task?.tests) }),
    tier,
    budget: table?.lanes?.["local-llm"]?.budget,
    quota: remainingCalls === undefined ? undefined : { remainingCalls },
    hostVerdict,
  });
}

const READ_ONLY_KINDS = new Set(["log-scan"]);
const hand = (why, need, extra = {}) => ({ status: "hand", why, need, whoCanUnblock: extra.who ?? "mac lane", ...extra });

const CLOUD_PROVIDERS = new Set(["claude", "codex"]);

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
  if (cloudPass && result.provider === "claude" && !pass.claudeModel) return "has a claude provider but the route names no claudeModel";
  if (pass.lane === CLOUD_BUILD_LANE && (typeof result.model !== "string" || result.model.trim().length === 0)) return `offloaded pass named no model (got ${JSON.stringify(result.model)}); a cloud worker may choose its own model but must name it`;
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

/**
 * Run the brain's next task through its route.
 * @returns {{status:"idle"} | {status:"handed-to-cloud", task, route, job} | {status:"hand", why, need, whoCanUnblock, task?, route?, job?}}
 */
export function runNext({ tasks, scope, table, repo, head, executors, reviewLane = "local-claude", localLlmAvailable = true, unavailableTiers = [], fit }) {
  const eligible = selectEligible(tasks, scope);
  if (eligible.length === 0) return { status: "idle" };
  const task = eligible[0];
  // Workload fit (optional input): when given, pass 1 stays local only if the task fits the local model.
  // Its verdict travels on every record so the stall line can say why the task went where it went.
  const kindEntry = typeof task.kind === "string" && Object.hasOwn(table?.kinds ?? {}, task.kind) ? table.kinds[task.kind] : null;
  const fitResult = fit === undefined ? undefined : fitVerdict(fit, task, kindEntry?.tier, localLlmAvailable);
  const withFit = (r) => (fitResult === undefined ? r : { ...r, fit: fitResult });
  if (typeof head !== "string" || !/^[0-9a-f]{40}$/.test(head)) return withFit(hand("no full starting head", "the 40-character commit the task starts from", { task: task.id }));
  if (fitResult && fitResult.local !== true && kindEntry && task.privacy !== "public") {
    return withFit(hand(`does not fit local budget: ${fitResult.why}`, "a smaller task, a measured budget that covers it, quota, a fit host, or the task marked privacy \"public\" so a cloud worker may take pass 1", { task: task.id }));
  }
  if (fitResult && fitResult.local !== true) localLlmAvailable = false;
  // Offload pass 1 only when the local LLM is unavailable, a cloud-build executor is configured, and the
  // task itself says it may leave the Mac. Missing, unknown or non-public privacy fails closed: no offload.
  const cloudBuildAvailable = localLlmAvailable !== true && typeof executors?.[CLOUD_BUILD_LANE] === "function" && task.privacy === "public";
  const route = resolveRoute(table, task.kind, { reviewLane, localLlmAvailable, unavailableTiers, cloudBuildAvailable });
  if (route.gap) return withFit(hand(`no route for kind ${JSON.stringify(task.kind)}`, `the capability-gap route: ${route.route ?? "fallback"}`, { task: task.id, route, who: "cloud lane" }));
  if (route.pending) return withFit(hand(`route pending: ${route.why ?? "tier unavailable"}`, "the tier to come back; work waits, never runs lower", { task: task.id, route }));
  if (route.refused) return withFit(hand(`route refused: ${route.why}`, "a supported lane configuration", { task: task.id, route }));
  if (route.complete !== true) return withFit(hand(`pass 1 is missing: no local LLM build available${fitResult && fitResult.local !== true ? ` (does not fit local budget: ${fitResult.why})` : ""}`, "the local LLM running (Bonsai), or a cloud-build executor and a task marked privacy \"public\"", { task: task.id, route }));
  // A read-only kind changes no files, so pass 3's proof would be refused after three passes of
  // work (#2176). Refuse it here, before any job is claimed or any executor runs.
  if (READ_ONLY_KINDS.has(task.kind)) return withFit(hand(`read-only ${task.kind} has no proof-policy path yet`, "an explicit read-only proof path in proof-policy.mjs", { task: task.id, route }));

  const job = new JobState(task.id, repo, route.passes[0].lane, head);
  job.claim(route.passes[0].lane, job.getVersion());
  let current = head;
  let reviewFindings = [];
  let answered = [];
  let openFindings = [];
  for (const pass of route.passes) {
    const lane = pass.lane;
    if (job.assignedWorkerId !== lane) job.handoff(lane, job.getVersion(), job.assignedWorkerId);
    const run = executors?.[lane];
    const stop = (why) => {
      const reason = `pass ${pass.pass} on ${lane} ${why}`;
      job.interrupt(reason, job.getVersion(), lane);
      return withFit(hand(reason, `a working ${lane} executor`, { task: task.id, route, job: job.snapshot() }));
    };
    if (typeof run !== "function") return stop("has no executor configured");
    let result;
    try {
      result = run({ task, pass, head: current, role: route.role, skills: route.skills, validators: route.validators, ownerGated: route.ownerGated,
        reviewFindings: pass.pass >= 3 ? reviewFindings : undefined,
        findingsAnswered: pass.pass === 4 ? answered : undefined,
        openFindings: pass.pass === 4 ? openFindings : undefined });
    } catch (e) {
      return stop(`threw: ${e?.message ?? String(e)}`);
    }
    const bad = checkReceipt(pass, result, task, reviewFindings, current);
    if (bad) return stop(bad);
    const receipt = { ...(pass.pass === 1 && fitResult !== undefined ? { fit: fitResult } : {}), pass: pass.pass, lane, tier: pass.tier ?? null, provider: pass.pass === 4 || lane === CLOUD_BUILD_LANE ? result.provider : null, model: result.model ?? null, effort: result.effort ?? null, headIn: current, headOut: result.head };
    if (pass.pass === 2) {
      reviewFindings = result.findings.map((f) => ({ ...f }));
      job.checkpoint({ type: "pass", details: { ...receipt, findings: reviewFindings } }, job.getVersion(), lane);
    } else if (pass.pass === 3) {
      answered = result.findingsAnswered.map((f) => ({ id: f.id, disposition: f.disposition }));
      openFindings = Array.isArray(result.openFindings) ? result.openFindings.map((f) => ({ ...f })) : [];
      job.checkpoint({ type: "pass", details: { ...receipt, findingsAnswered: answered, openFindings, proof: result.proof } }, job.getVersion(), lane);
      const verification = { command: result.proof.command, exitCode: result.proof.exitCode, passed: result.proof.pass };
      // Keep every reported counter for JobState and downstream readback; do not
      // turn contradictory original evidence into a smaller green summary.
      for (const key of ["tests", "pass", "fail", "failed", "errors", "skipped", "cancelled", "todo"]) {
        if (Object.hasOwn(result.proof, key)) verification[key] = result.proof[key];
      }
      job.checkpoint({ type: "verification", details: verification }, job.getVersion(), lane);
    } else if (pass.pass === 4) {
      job.checkpoint({ type: "cloud-handoff", details: { ...receipt, deliveredRef: result.deliveredRef, ownerGated: route.ownerGated === true, reviewFindings, findingsAnswered: answered, openFindings } }, job.getVersion(), lane);
    } else {
      job.checkpoint({ type: "pass", details: receipt }, job.getVersion(), lane);
    }
    current = result.head;
  }
  // The job stays ASSIGNED to cloud-final: the cloud lane completes it after its final review,
  // with its own verification (JobState refuses completion without one).
  return withFit({ status: "handed-to-cloud", task: task.id, route, job: job.snapshot() });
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

/** Executors from a config object: { "local-llm": [argv...], "local-claude": [...], "local-codex": [...], "cloud-final": [...], "cloud-build": [...] (optional) }. */
export function executorsFromConfig(config) {
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new TypeError("the route-runner config must be an object of lane -> argv");
  const out = Object.create(null);
  for (const [lane, argv] of Object.entries(config)) out[lane] = commandExecutor(argv);
  return out;
}

/**
 * The sizes of a task's named files, read from a checkout. A path that is not a plain repo-relative path,
 * or does not name a readable regular file, gets no size, so the estimate is unknown and the task is
 * not local. Never guesses a size.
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

/** Parse --remaining-calls: a non-negative integer, or undefined (unknown, which is not local). */
export function parseRemainingCalls(raw) {
  return typeof raw === "string" && /^[0-9]{1,9}$/.test(raw) ? Number(raw) : undefined;
}

// CLI: node scripts/mac/local-brain/route-runner.mjs --tasks <queue.json> --scope <path> --repo <owner/name> --head <sha> --config <route-runner.config.json> [--review-lane local-codex] [--no-local-llm] [--remaining-calls N] [--root <checkout>]
// The workload fit reads the task text (task.body) and its named files (task.files, task.tests: lists of
// repo-relative path strings, [] when none; an absent list is unknown) from --root (default: the working
// directory) and the local-model quota from --remaining-calls; absent means unknown, which means not local.
// Prints the result as JSON. Exit 0 idle or handed-to-cloud, 3 hand (the caller raises it with hand:raise).
if (isMainModule(process.argv[1], import.meta.url)) {
  const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
  const need = ["--tasks", "--scope", "--repo", "--head", "--config"].filter((n) => !arg(n));
  if (need.length) { console.error(`route-runner: missing ${need.join(", ")}`); process.exit(2); }
  let hostVerdict = "unknown", hostLine = "host=unknown (host-health threw)";
  try { const reading = judgeHost(measureHost()); hostVerdict = reading.verdict; hostLine = hostSummary(reading); } catch { /* unknown: never assumed fit */ }
  const localLlmAvailable = localLlmAvailableFor({ operatorDisabled: process.argv.includes("--no-local-llm"), hostVerdict });
  if (!localLlmAvailable && hostVerdict !== "ok") console.error(`route-runner: local LLM treated as unavailable: ${hostLine}`);
  const table = loadRoutingTable();
  const root = arg("--root") ?? process.cwd();
  const remainingCalls = parseRemainingCalls(arg("--remaining-calls"));
  const fit = checkoutFit({ root, table, remainingCalls, hostVerdict });
  const result = runNext({
    tasks: JSON.parse(readFileSync(arg("--tasks"), "utf8")),
    scope: arg("--scope"),
    table,
    fit,
    repo: arg("--repo"),
    head: arg("--head"),
    executors: executorsFromConfig(JSON.parse(readFileSync(arg("--config"), "utf8"))),
    reviewLane: arg("--review-lane") ?? "local-claude",
    localLlmAvailable,
  });
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.status === "hand" ? 3 : 0);
}
