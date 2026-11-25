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
//   - Bonsai decisions are a max-effort, no-edit prerequisite, not implementation;
//   - the additive local-first policy selects a local implementation lane at the task tier;
//     Cloud implementation requires an explicit planning selection, never an availability fallback;
//   - passes 2 and 3 retain distinct local session lanes; pass 4 retains Cloud final review;
//   - a missing local decision prerequisite or selected implementation lane is incomplete;
//     neither is silently replaced and Bonsai never becomes the implementation fallback;
//   - an owner-gated kind is marked so, and is never landed by a lane.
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

// The old table is retained only for exact historical route/claim restoration or
// explicit legacy fixtures. Current planning must use the current table.
export function legacyRoutingTable(table) {
  const { implementationPolicy, ...legacy } = table;
  return legacy;
}

// Absence is the frozen legacy contract. A present policy must be wholly known;
// a malformed policy must never turn into a legacy Cloud route on restoration.
export function implementationPolicyValid(table) {
  if (!Object.hasOwn(table, "implementationPolicy")) return true;
  const policy = table.implementationPolicy;
  return policy !== null && typeof policy === "object" && !Array.isArray(policy)
    && Object.keys(policy).length === 3
    && Object.hasOwn(policy, "mode") && policy.mode === "local-first"
    && Object.hasOwn(policy, "preferredLane") && LOCAL_SESSION_LANES.includes(policy.preferredLane)
    && Object.hasOwn(policy, "cloudEscalation") && policy.cloudEscalation === "explicit";
}

// Bonsai decisions precede pass 1 implementation. Passes 2-4 keep their
// existing source review, independent validation and final delivery contracts.
// Availability here describes a planning candidate only. Dispatch still needs
// fresh, source-bound beforeUnit admission; lane selection creates no grant.
export function resolveRoute(table, kind, { implementationLane, reviewLane, unavailableTiers = [], localLlmAvailable = true, localBuildAvailable = false, cloudBuildAvailable = false } = {}) {
  const entry = typeof kind === "string" && KIND.test(kind) && Object.hasOwn(table.kinds ?? {}, kind) ? table.kinds[kind] : null;
  if (!entry) {
    return { kind: String(kind), gap: true, route: table.fallback?.route ?? "capability-gap", steps: [...(table.fallback?.steps ?? [])] };
  }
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
  if (!implementationPolicyValid(table)) return refuse("implementationPolicy must declare a supported local-first preference with explicit Cloud escalation");
  const localFirst = Object.hasOwn(table, "implementationPolicy");
  const buildLane = localFirst ? (implementationLane === undefined ? table.implementationPolicy.preferredLane : implementationLane) : CLOUD_BUILD_LANE;
  if (typeof buildLane !== "string" || (!LOCAL_SESSION_LANES.includes(buildLane) && buildLane !== CLOUD_BUILD_LANE)) {
    return refuse(`unsupported implementation lane ${JSON.stringify(buildLane)}`);
  }
  reviewLane = reviewLane === undefined
    ? (LOCAL_SESSION_LANES.includes(buildLane) ? LOCAL_SESSION_LANES.find((lane) => lane !== buildLane) : "local-claude")
    : reviewLane;
  if (typeof reviewLane !== "string" || !LOCAL_SESSION_LANES.includes(reviewLane)) {
    return refuse(`pass 2 must run on a local session lane (${LOCAL_SESSION_LANES.join(", ")}), got ${JSON.stringify(reviewLane)}`);
  }
  if (localFirst && buildLane === reviewLane) return refuse("the implementation lane cannot review its own artifact");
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
  // The caller must establish eligibility separately. Never truthy-coerce it or
  // infer Cloud escalation from missing/unknown local availability.
  const cloud = cloudBuildAvailable === true;
  const buildAvailable = buildLane === CLOUD_BUILD_LANE ? cloud : localBuildAvailable === true;
  const implementation = buildLane === CLOUD_BUILD_LANE
    ? { pass: 1, lane: CLOUD_BUILD_LANE, tier: tierName, claudeModel: tier.model, effort: tier.effort, missing: !(bonsai && cloud), offloaded: true, does: "Cloud implementation within existing public-source and sharing grants" }
    : { pass: 1, lane: buildLane, tier: tierName, model: modelFor(buildLane, tier), effort: tier.effort, missing: !(bonsai && buildAvailable), offloaded: false, does: "local implementation within existing public-source grants; fresh executor admission required" };
  return {
    kind,
    gap: false,
    pending: false,
    refused: false,
    // Complete only when every stage has somewhere to run; a missing stage is reported, never folded in.
    complete: bonsai && buildAvailable,
    offloaded: buildLane === CLOUD_BUILD_LANE && cloud,
    decision: { pass: 1, phase: "decision", lane: "local-llm", model: "bonsai", effort: "max", missing: !bonsai, does: "intake, scoped plan and routing decisions only; no implementation edits" },
    tier: tierName,
    ownerGated: entry.ownerGated === true,
    role: entry.role,
    skills: [...(entry.skills ?? [])],
    validators: [...(entry.validators ?? [])],
    passes: [
      implementation,
      { pass: 2, lane: reviewLane, tier: reviewTierName, model: modelFor(reviewLane, reviewTier), effort: reviewTier.effort, does: "review the first artifact and record findings" },
      { pass: 3, lane: validateLane, tier: tierName, model: modelFor(validateLane, tier), effort: tier.effort, does: "run the real checks and consume pass 2 findings", validators: [...(entry.validators ?? [])] },
      // The final review is a review: it runs on the review tier like pass 2, never on the task tier. The cloud
      // final lane may be a Claude or a Codex executor, so the Claude family is named as claudeModel; a Codex
      // executor picks its own model and takes only the effort.
      { pass: 4, lane: "cloud-final", tier: reviewTierName, claudeModel: reviewTier.model, effort: reviewTier.effort, does: entry.ownerGated === true ? "final review of the final head; owner merges" : "final review of the final head; DR-037 landing" },
    ],
  };
}

// CLI: node scripts/lib/task-route.mjs <kind> [reviewLane]  -> JSON route
if (isMainModule(process.argv[1], import.meta.url)) {
  const [kind, reviewLane] = process.argv.slice(2);
  console.log(JSON.stringify(resolveRoute(loadRoutingTable(), kind, reviewLane === undefined ? {} : { reviewLane }), null, 2));
}
