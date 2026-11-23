// Workload estimate for the brain's Bonsai DECISION step: does a task's decision FIT the local model?
//
// Scope (owner rule, #2605): Bonsai makes the decision (bounded, no edits) and Cloud implements
// pass 1; there is no local-implementation fallback. #2581's workload fit is carried for the
// decision step ONLY: it decides whether Bonsai can make the decision, never where code is written.
//
// Owner, 2026-11-23: "I'd raise the level of Bonsai to match what has been done in both
// Claude and Codex for its tokens to match workloads or be smart enough to know what to
// handle and pass off to x based off token needs and usage." Claude and Codex already route
// by tier and usage (DR-047). Before this, Bonsai took every pass 1 whatever its size, and
// large or judgment-heavy tasks were admitted locally and stopped (15 of 18 local builds
// stopped on 2026-11-22, as reported in the owner's brief for this change; that figure is not measured
// in this tree).
//
// This module is the pure half: a token estimate and the shape check of the local-llm decision
// budget in docs/agent/task-routing.json. The fit decision itself (decisionFit) lives in
// scripts/mac/local-brain/route-runner.mjs beside the host check it reuses.
//
// Deterministic: no clock, no randomness, no I/O. Fail-closed: an unknown file size or a
// malformed input gives { known: false }, never a small number, so nothing can be shown to
// fit that was not measured.

// A rough, deliberately conservative ratio: about four characters (or bytes) per token.
export const CHARS_PER_TOKEN = 4;
// Room for the model's own answer (the decision: a scoped plan), fixed so the
// estimate never depends on anything the task did not state.
export const OUTPUT_ALLOWANCE_TOKENS = 2048;

// A task must STATE its files and tests: an explicit [] means "names none". An absent list is unknown,
// never read as "no files" (a large task with no list would otherwise look small).
const tokensOf = (n) => Math.ceil(n / CHARS_PER_TOKEN);

function sumEntries(list) {
  let total = 0;
  for (const f of list) {
    if (!f || typeof f !== "object" || Array.isArray(f)) return null;
    if (typeof f.path !== "string" || f.path.length === 0) return null;
    if (!Number.isSafeInteger(f.bytes) || f.bytes < 0) return null;
    total += tokensOf(f.bytes);
  }
  return total;
}

/**
 * estimateTokens({ body, files: [{path, bytes}], tests: [{path, bytes}] })
 *   -> { known: true, tokens, parts: { body, files, tests, output } } | { known: false, why }
 * body is the task text (chars/4); each file and test adds bytes/4; then a fixed output allowance.
 * files and tests must be lists ([] when the task names none); absent or malformed is unknown.
 */
export function estimateTokens(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { known: false, why: "no task input to estimate" };
  const { body, files, tests } = input;
  if (typeof body !== "string") return { known: false, why: "the task text is missing or not text" };
  if (!Array.isArray(files) || !Array.isArray(tests)) return { known: false, why: "files and tests must be stated as lists of {path, bytes} ([] when the task names none)" };
  const f = sumEntries(files);
  if (f === null) return { known: false, why: "a named file has no known size" };
  const t = sumEntries(tests);
  if (t === null) return { known: false, why: "a named test has no known size" };
  const b = tokensOf(body.length);
  return { known: true, tokens: b + f + t + OUTPUT_ALLOWANCE_TOKENS, parts: { body: b, files: f, tests: t, output: OUTPUT_ALLOWANCE_TOKENS } };
}

export const DEFAULT_SAFETY = 0.6;
// The run-time default when a budget names no tiers: the narrower pair, so an absent list never
// widens what Bonsai is asked to decide. The committed table must name its tiers (the gate demands it).
export const DEFAULT_TIERS = Object.freeze(["mechanical", "build"]);

/**
 * The shape problems of a local-llm budget ({ contextTokens, safety, tiers, callsPerTask, measured }).
 * `required` (the committed table) demands every field; at run time safety and tiers may fall back to
 * their defaults when absent, but a field that is PRESENT and malformed is always a problem.
 */
export function budgetProblems(budget, { required = false, knownTiers = null } = {}) {
  const out = [];
  if (!budget || typeof budget !== "object" || Array.isArray(budget)) return ["the local-llm budget is missing or not an object"];
  if (!Number.isSafeInteger(budget.contextTokens) || budget.contextTokens <= 0) out.push(`contextTokens must be a positive integer, got ${JSON.stringify(budget.contextTokens)}`);
  if (!Number.isSafeInteger(budget.callsPerTask) || budget.callsPerTask <= 0) out.push(`callsPerTask must be a positive integer, got ${JSON.stringify(budget.callsPerTask)}`);
  if (budget.safety !== undefined || required) {
    if (typeof budget.safety !== "number" || !Number.isFinite(budget.safety) || budget.safety <= 0 || budget.safety > 1) out.push(`safety must be a number in (0, 1], got ${JSON.stringify(budget.safety)}`);
  }
  if (budget.tiers !== undefined || required) {
    if (!Array.isArray(budget.tiers) || budget.tiers.length === 0 || !budget.tiers.every((t) => typeof t === "string" && t.length > 0)) out.push(`tiers must be a non-empty list of tier names, got ${JSON.stringify(budget.tiers)}`);
    else if (knownTiers) for (const t of budget.tiers) if (!knownTiers.includes(t)) out.push(`tiers names unknown tier ${JSON.stringify(t)}`);
  }
  if ((budget.measured !== undefined || required) && typeof budget.measured !== "boolean") out.push(`measured must be true or false, got ${JSON.stringify(budget.measured)}`);
  return out;
}
