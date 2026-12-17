// Resolve a task kind to its route through the four-pass pipeline, from
// docs/agent/task-routing.json (DR-047 rules 1-3 as data). Pure given the table.
//
// Fail-closed by construction:
//   - an unknown or malformed kind NEVER defaults to a cheap tier: it returns the
//     capability-gap route (find an existing agent/skill, search sibling repos, or
//     have one built), so the brain never guesses;
//   - an unknown or unavailable tier resolves UP to the judgment tier (DR-047 rule 3);
//     when that tier is unavailable too, the route is PENDING: the work waits for the
//     reset and is never scheduled on an exhausted tier (DR-047 rule 4);
//   - an unsupported pass-2 lane, or no supported validation lane distinct from it, is
//     REFUSED rather than returned with usable passes;
//   - Bonsai decisions are a max-effort, no-edit prerequisite, not implementation; the decision names the
//     local model catalog and the escalation chain as descriptive fields only (local-model-select.mjs);
//   - pass 1 implementation always uses the configured Cloud coding lane at the task tier;
//   - passes 2 and 3 retain distinct local session lanes; pass 4 retains Cloud final review;
//   - a missing local decision prerequisite or authorized Cloud coder is incomplete;
//     neither is silently replaced and Bonsai never becomes the implementation fallback;
//   - an owner-gated kind is marked so, and is never landed by a lane;
//   - a kind that is not locally publishable (its change is SAFETY_MACHINERY, which the local
//     brain's publication route refuses, scripts/mac/brain-proposal-pr.mjs) keeps pass 1 on the
//     cloud-build lane but is never complete for the local runner, with or without cloud
//     coding: it is handed to the cloud lane, never built locally and then refused at publish.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainModule } from "./is-main.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const TABLE_PATH = join(ROOT, "docs/agent/task-routing.json");

export function loadRoutingTable(path = TABLE_PATH) {
  return JSON.parse(readFileSync(path, "utf8"));
}

const KIND = /^[a-z][a-z0-9-]{0,63}$/;
// The only lanes that may hold passes 2 and 3 (docs/LANE_COORDINATION.md, 2026-11-13 operating notes).
export const LOCAL_SESSION_LANES = Object.freeze(["local-claude", "local-codex"]);
// The existing Cloud implementation lane; selection is not a new source or data-sharing grant.
export const CLOUD_BUILD_LANE = "cloud-build";

// Descriptive only: the local model catalog ids and the escalation chain, when the table carries them.
function catalogFields(table) {
  const models = table.lanes?.["local-llm"]?.models;
  return {
    ...(Array.isArray(models) ? { catalog: models.map((m) => (m && typeof m.id === "string" ? m.id : null)) } : {}),
    ...(Array.isArray(table.escalation) ? { escalation: [...table.escalation] } : {}),
  };
}

// Bonsai decisions precede pass 1 Cloud implementation. Passes 2-4 keep their
// existing source review, independent validation and final delivery contracts.
export function resolveRoute(table, kind, { reviewLane = "local-claude", unavailableTiers = [], localLlmAvailable = true, cloudBuildAvailable = false } = {}) {
  const entry = typeof kind === "string" && KIND.test(kind) && Object.hasOwn(table.kinds ?? {}, kind) ? table.kinds[kind] : null;
  if (!entry) {
    return { kind: String(kind), gap: true, route: table.fallback?.route ?? "capability-gap", steps: [...(table.fallback?.steps ?? [])] };
  }
  // Fail closed: a gate that is present but not the boolean false is an unknown, so it is owner-gated.
  // `in`, not hasOwn: a gate that reaches the entry through its prototype is still a gate. Only an absent
  // property or the boolean false leaves the kind lane-landable.
  const isEntryObject = entry !== null && typeof entry === "object";
  const ownerGated = isEntryObject && "ownerGated" in entry && entry.ownerGated !== false;
  // Fail closed: only an absent field or the boolean true is locally publishable; any other value is an
  // unknown. `in` for the same reason: an inherited false must not read as publishable.
  const localPublishable = !(isEntryObject && "localPublishable" in entry) || entry.localPublishable === true;
  const up = table.unavailableTierResolvesTo ?? "judgment";
  let tierName = Object.hasOwn(table.tiers ?? {}, entry.tier) ? entry.tier : up;
  if (unavailableTiers.includes(tierName)) tierName = up;
  const tier = Object.hasOwn(table.tiers ?? {}, tierName) ? table.tiers[tierName] : null;
  if (!tier || unavailableTiers.includes(tierName)) {
    return { kind, gap: false, pending: true, refused: false, tier: tierName, why: `tier ${tierName} is unavailable; the work waits for its reset (DR-047 rule 4)` };
  }
  // Pass 2 is review, and review runs on its own tier whatever the task's tier (DR-060
  // rule 1: review on Opus); cheaper implementation work never downgrades its review.
  const reviewTierName = table.reviewTier ?? up;
  const reviewTier = Object.hasOwn(table.tiers ?? {}, reviewTierName) ? table.tiers[reviewTierName] : null;
  if (!reviewTier || unavailableTiers.includes(reviewTierName)) {
    return { kind, gap: false, pending: true, refused: false, tier: tierName, why: `review tier ${reviewTierName} is unavailable; the review waits for its reset (DR-047 rule 4, DR-060 rule 1)` };
  }
  const refuse = (why) => ({ kind, gap: false, pending: false, refused: true, tier: tierName, why });
  if (typeof reviewLane !== "string" || !LOCAL_SESSION_LANES.includes(reviewLane)) {
    return refuse(`pass 2 must run on a local session lane (${LOCAL_SESSION_LANES.join(", ")}), got ${JSON.stringify(reviewLane)}`);
  }
  if (table.lanes?.["local-llm"]?.mode !== "decision-only" || table.lanes?.["local-llm"]?.effort !== "max" || table.lanes?.[CLOUD_BUILD_LANE]?.pass !== 1 || table.lanes?.[CLOUD_BUILD_LANE]?.required !== true) {
    return refuse("the route must require Bonsai decisions and Cloud implementation");
  }
  const configured = Array.isArray(table.lanes?.["local-validate"]?.lanes) ? table.lanes["local-validate"].lanes : [];
  const validateLane = configured.find((lane) => LOCAL_SESSION_LANES.includes(lane) && lane !== reviewLane) ?? null;
  if (!validateLane) {
    return refuse(`no supported validation lane other than ${reviewLane}`);
  }
  // A tier names a Claude family (DR-047); a Codex lane picks its own model and takes only the effort.
  const modelFor = (lane, t) => (lane === "local-claude" ? t.model : null);
  const bonsai = localLlmAvailable === true;
  // The caller must establish Cloud eligibility separately. Never truthy-coerce it,
  // and never use local availability as permission for local implementation.
  const cloud = cloudBuildAvailable === true;
  return {
    kind,
    gap: false,
    pending: false,
    refused: false,
    // Complete only when every stage has somewhere to run; a missing stage is reported, never folded in.
    complete: bonsai && cloud && localPublishable,
    offloaded: cloud,
    localPublishable,
    ...(localPublishable ? {} : { handTo: "cloud lane", why: "the kind is not locally publishable (its change is SAFETY_MACHINERY, refused by the local brain publication route); build it on the cloud lane" }),
    // The catalog ids and the escalation chain are DESCRIPTIVE: the model pick and the chain walk live in
    // scripts/lib/local-model-select.mjs and gate nothing here (a table without them resolves exactly as before).
    decision: { pass: 1, phase: "decision", lane: "local-llm", model: "bonsai", effort: "max", missing: !bonsai, does: "intake, scoped plan and routing decisions only; no implementation edits", ...catalogFields(table) },
    tier: tierName,
    ownerGated,
    role: entry.role,
    skills: [...(entry.skills ?? [])],
    validators: [...(entry.validators ?? [])],
    passes: [
      { pass: 1, lane: CLOUD_BUILD_LANE, tier: tierName, claudeModel: tier.model, effort: tier.effort, missing: !(bonsai && cloud && localPublishable), offloaded: true, does: "Cloud implementation within existing public-source and sharing grants" },
      { pass: 2, lane: reviewLane, tier: reviewTierName, model: modelFor(reviewLane, reviewTier), effort: reviewTier.effort, does: "review the first artifact and record findings" },
      { pass: 3, lane: validateLane, tier: tierName, model: modelFor(validateLane, tier), effort: tier.effort, does: "run the real checks and consume pass 2 findings", validators: [...(entry.validators ?? [])] },
      // The final review is a review: it runs on the review tier like pass 2, never on the task tier. The cloud
      // final lane may be a Claude or a Codex executor, so the Claude family is named as claudeModel; a Codex
      // executor picks its own model and takes only the effort.
      { pass: 4, lane: "cloud-final", tier: reviewTierName, claudeModel: reviewTier.model, effort: reviewTier.effort, does: ownerGated ? "final review of the final head; owner merges" : "final review of the final head; DR-037 landing" },
    ],
  };
}

// CLI: node scripts/lib/task-route.mjs <kind> [reviewLane]  -> JSON route
if (isMainModule(process.argv[1], import.meta.url)) {
  const [kind, reviewLane] = process.argv.slice(2);
  console.log(JSON.stringify(resolveRoute(loadRoutingTable(), kind, reviewLane === undefined ? {} : { reviewLane }), null, 2));
}

// #81: a glob from task-routing.json's pathKinds. `**` crosses directories, `*` stays within one segment.
function globRegExp(glob) {
  const body = glob.split("**").map((part) => part.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")).join(".*");
  return new RegExp(`^${body}$`);
}

/** #81: one kind for a task's declared paths, or the capability gap. Each path takes the first matching rule;
 *  across paths the highest-tier kind wins (a tie keeps the earlier rule). Any unmatched path, or no paths at
 *  all, is the gap: reported, never defaulted. */
export function kindForPaths(table, paths) {
  const rules = (table.pathKinds?.rules ?? []).map((r) => ({ ...r, re: globRegExp(r.glob) }));
  const rank = (k) => ["mechanical", "build", "judgment"].indexOf(table.kinds?.[k]?.tier);
  const list = Array.isArray(paths) ? paths.filter((p) => typeof p === "string" && p) : [];
  const unmatched = [];
  let best = null;
  for (const path of list) {
    const i = rules.findIndex((r) => r.re.test(path));
    if (i < 0) { unmatched.push(path); continue; }
    if (!best || rank(rules[i].kind) > rank(best.kind) || (rank(rules[i].kind) === rank(best.kind) && i < best.i)) best = { kind: rules[i].kind, i };
  }
  if (!list.length || unmatched.length || !best) {
    return { gap: true, unmatched, route: table.fallback?.route ?? "capability-gap" };
  }
  return { kind: best.kind };
}

// ── #184 follow-up: which session lane BUILDS a task, and on which model ─────────────────────────────────────
// Owner, 2026-12-08: the brain should know whether a task is for the Mac itself, a local Claude or Codex
// session, or the cloud, and which model, skills and agents it needs; same process either way. This picks
// the IMPLEMENTER only. Bonsai's decision step (decision-only, owner rule #2605), the review and validation
// passes and every owner-gated refusal are unchanged: the result carries resolveRoute's verdict through.
//   1. needsMac (a kind flag): a local session (local-codex for build-tier coding, else local-claude).
//   2. otherwise cloud-build (the default lane since 2026-12-08), then the local sessions as fallback.
//   3. a lane marked unavailable in laneStatus (out of usage, rate-limited) is skipped;
//      a lane the outcome ledger has PROVEN bad at this kind (>= 5 outcomes, < 20% success) is skipped.
// Every step is recorded in `reasons`. Pure: laneStatus and ledger cells are injected.
const SESSION_LANES = ["local-codex", "local-claude"];
const LEDGER_PROVIDER = { "local-codex": "codex", "local-claude": "claude", "cloud-build": "cloud-build", "mac-brain": "mlx" };

// Labels Second's duty watch already applies (its interim lane_for), so this router can replace it with the
// history kept continuous: one label per decision, never a relabel.
export const LANE_LABEL = Object.freeze({ "mac-brain": "brain:next", "cloud-build": "brain:offload", "local-codex": "codex:offload", "local-claude": "hands" });

export function selectExecutor(table, { paths, kind: givenKind, laneStatus = {}, cells = new Map(), small = false, today = null, bonsaiNeedsMac, macReason } = {}) {
  const reasons = [];
  const picked = givenKind ? { kind: givenKind } : kindForPaths(table, paths);
  if (picked.gap) {
    const none = !(picked.unmatched?.length);
    return { gap: true, unmatched: picked.unmatched, route: table.fallback?.route ?? "capability-gap", label: none ? "needs-breakdown" : "hands",
      reasons: [none ? "declares no paths: needs breakdown into slices with declared paths" : "no path rule matches: capability gap (a session finds or builds the agent)"] };
  }
  const kind = picked.kind;
  const route = resolveRoute(table, kind, { cloudBuildAvailable: true });
  if (route.gap) return { gap: true, kind, route: route.route, reasons: [`kind ${kind} is not routed: capability gap`] };
  const entry = table.kinds[kind];
  // The highest-tier kind controls review and effort, but every declared path keeps its Mac constraint.
  // Reuse first-match path classification so a lower-tier native kind cannot disappear in a mixed task.
  const pathKinds = Array.isArray(paths) ? paths.map((path) => kindForPaths(table, [path]).kind) : [];
  const macKind = [kind, ...pathKinds].find((candidate) => table.kinds[candidate]?.needsMac === true);
  const kindNeedsMac = macKind !== undefined;
  // Bonsai's answer to "does this need the Mac?" (Second's ruling on #185): true or "unknown" keeps it on the
  // Mac; only an explicit false lets it leave, and a false never overrides a kind that needs the Mac. Absent
  // (not asked) leaves the kind's own rule in charge.
  const bonsaiSaysMac = bonsaiNeedsMac === true || bonsaiNeedsMac === "unknown";
  const needsMac = kindNeedsMac || bonsaiSaysMac;
  let order;
  if (needsMac) {
    order = entry.tier === "build" ? ["local-codex", "local-claude"] : ["local-claude", "local-codex"];
    // Second's refinement: when the ONLY reason to stay on the Mac is private data (Bonsai said so, or it is
    // unclear), and the task is small, brain-publishable and not judgment work, the brain may build it: Bonsai
    // runs here, so the data stays here. Xcode, simulator, hardware or signals (a needsMac kind, or any other
    // reason) still go to a local session. Never to the cloud either way.
    const privacyOnly = !kindNeedsMac && (bonsaiNeedsMac === "unknown" || macReason === "privacy");
    if (privacyOnly && small === true && entry.localPublishable !== false && route.tier !== "judgment") order = ["mac-brain", ...order];
    reasons.push(kindNeedsMac ? `${macKind} needs the Mac: local session lanes only` : `Bonsai says ${bonsaiNeedsMac === true ? "it needs the Mac" : "it is unclear whether it needs the Mac (private data?)"}: local session lanes only`);
  } else {
    // The brain's own pipeline (Bonsai decides, then its publisher) takes small work it can publish; the cloud
    // takes the rest by default; the local sessions are the fallback.
    const brainOk = small === true && entry.localPublishable !== false && route.tier !== "judgment";
    order = [...(brainOk ? ["mac-brain"] : []), "cloud-build", ...SESSION_LANES];
    reasons.push(brainOk ? `${kind} is small and brain-publishable: the brain first, then cloud, then local sessions` : `${kind} does not need the Mac: cloud first, local sessions as fallback`);
  }
  let lane = null;
  for (const candidate of order) {
    const status = laneStatus[candidate];
    // An `until` date before `today` (both YYYY-MM-DD, injected; no clock here) has lapsed: the lane is back.
    if (status && status.available === false && today && typeof status.until === "string" && /^\d{4}-\d{2}-\d{2}$/.test(status.until) && status.until < today) reasons.push(`${candidate} was out until ${status.until}: lapsed, available again`);
    else if (status && status.available === false) { reasons.push(`skip ${candidate}: unavailable${status.until ? ` until ${status.until}` : ""}${status.reason ? ` (${status.reason})` : ""}`); continue; }
    const cell = cells.get(`${kind}\t${LEDGER_PROVIDER[candidate]}`);
    if (cell && cell.trials >= 5 && cell.successes / cell.trials < 0.2) { reasons.push(`skip ${candidate}: proven bad at ${kind} (${cell.successes}/${cell.trials})`); continue; }
    lane = candidate;
    break;
  }
  if (!lane) return { kind, pending: true, needsMac, label: needsMac ? "hands" : null, reasons: [...reasons, "every candidate lane is unavailable or proven bad: pending, not degraded"] };
  const tier = table.tiers?.[route.tier] ?? null;
  const model = lane === "local-codex" ? { effort: tier?.effort ?? "high" } : lane === "mac-brain" ? { model: "bonsai (decision) + brain pipeline", effort: "max" } : { model: tier?.model, effort: tier?.effort };
  reasons.push(`build on ${lane}${lane === "local-codex" ? ` (effort ${model.effort})` : ` (${model.model}, effort ${model.effort})`}`);
  return {
    kind, lane, label: LANE_LABEL[lane], needsMac, ...model, tier: route.tier,
    role: route.role, skills: route.skills ?? [], agents: Array.isArray(entry.agents) ? [...entry.agents] : [], validators: route.validators ?? [],
    ownerGated: route.ownerGated === true, decision: "local-llm (Bonsai, decision-only)", reasons,
  };
}
