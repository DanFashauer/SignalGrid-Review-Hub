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
