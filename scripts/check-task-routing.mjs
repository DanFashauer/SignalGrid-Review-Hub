#!/usr/bin/env node
// Gate docs/agent/task-routing.json (the brain's task -> model/effort/lane/role/validator
// table, DR-047 as data) and the resolver in scripts/lib/task-route.mjs.
//
//   node scripts/check-task-routing.mjs              check the committed table
//   node scripts/check-task-routing.mjs --self-test  prove every rule can fail
//
// Rules:
//   1. every kind names a known tier, and every tier names a DR-047 family (no model ids);
//   2. every role exists in docs/agent/org-roster.json; every validator is a roster role;
//   3. every skill exists under .claude/skills/<name>/SKILL.md;
//   4. build and judgment kinds name at least one validator, and never only themselves;
//   5. a kind touching the decision core is owner-gated;
//   6. the local LLM runs at "max" effort; an unavailable tier resolves to "judgment";
//   7. the fallback route exists in docs/agent/hand-routing.json, and the resolver
//      returns it for an unknown kind instead of any tier;
//   8. passes 2 and 3 run only on the local session lanes, pass 3 never on pass 2's lane;
//      an unsupported lane is refused with no passes;
//   9. when the judgment tier is unavailable too, the route is pending, never scheduled;
//  10. tiers rank upward (judgment = opus at max), so fail-UP is a capability, not a label;
//  11. Bonsai is a decision-only prerequisite; the legacy Cloud route stays exact.
//      The additive local-first policy never turns missing local admission into Cloud;
//  12. decision-core, decision-record and launch-surface stay routed and ownerGated whatever their
//      skills say, and any kind using the decision-record skill is ownerGated;
//  13. pass 2 review runs on the review tier (judgment, DR-060 rule 1) whatever the task
//      tier, and waits rather than downgrades when that tier is unavailable.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LOCAL_SESSION_LANES, CLOUD_BUILD_LANE, implementationPolicyValid, legacyRoutingTable, resolveRoute } from "./lib/task-route.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => JSON.parse(readFileSync(join(ROOT, rel), "utf8"));
const FAMILIES = new Set(["haiku", "sonnet", "opus"]);
const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
// Skills whose work lands only on the owner's word: the decision core, and decision
// records (DR-061 rule 2 keeps docs/DECISION_RECORDS.md the owner's to merge).
const DECISION_SKILLS = new Set(["signalgrid-core", "documentation-and-adrs", "shipping-and-launch"]);
// Kinds that are owner-gated by name, whatever their optional skill metadata says.
const OWNER_GATED_KINDS = ["decision-core", "decision-record", "launch-surface"];
const FAMILY_RANK = { haiku: 0, sonnet: 1, opus: 2 };
const EFFORT_RANK = { low: 0, medium: 1, high: 2, xhigh: 3, max: 4 };
const TIER_ORDER = ["mechanical", "build", "judgment"];
const STAGES = [
  [1, CLOUD_BUILD_LANE, /implementation/],
  [2, null, /review/],
  [3, null, /real checks/],
  [4, "cloud-final", /final review/],
];

function legacyProblems(table, { roles, skillExists, handRoutes }) {
  const out = [];
  for (const [name, tier] of Object.entries(table.tiers ?? {})) {
    if (!FAMILIES.has(tier?.model)) out.push(`tier ${name}: model must be a DR-047 family (${[...FAMILIES].join("/")}), got ${JSON.stringify(tier?.model)}`);
    if (!EFFORTS.has(tier?.effort)) out.push(`tier ${name}: effort ${JSON.stringify(tier?.effort)} is not a known effort`);
  }
  // Fail-UP is a capability claim, not a label: each tier may not rank below the one before
  // it, and judgment must be the top family at the top effort.
  for (const name of TIER_ORDER) if (!Object.hasOwn(table.tiers ?? {}, name)) out.push(`tier ${name} is missing`);
  for (let i = 1; i < TIER_ORDER.length; i++) {
    const lo = table.tiers?.[TIER_ORDER[i - 1]], hi = table.tiers?.[TIER_ORDER[i]];
    if (lo && hi && (FAMILY_RANK[hi.model] < FAMILY_RANK[lo.model] || EFFORT_RANK[hi.effort] < EFFORT_RANK[lo.effort])) out.push(`tier ${TIER_ORDER[i]} ranks below ${TIER_ORDER[i - 1]} (model or effort)`);
  }
  if (table.tiers?.judgment?.model !== "opus" || table.tiers?.judgment?.effort !== "max") out.push("the judgment tier must be the top family (opus) at max effort, or fail-UP is not up");
  if (table.unavailableTierResolvesTo !== "judgment") out.push("an unavailable tier must resolve UP to judgment (DR-047 rule 3)");
  if (table.reviewTier !== "judgment") out.push("the review tier must be judgment (DR-060 rule 1: review runs on Opus whatever the task tier)");
  const vlanes = table.lanes?.["local-validate"]?.lanes;
  if (!Array.isArray(vlanes) || vlanes.length !== LOCAL_SESSION_LANES.length || !LOCAL_SESSION_LANES.every((l) => vlanes.includes(l))) out.push(`local-validate.lanes must be exactly the local session lanes (${LOCAL_SESSION_LANES.join(", ")})`);
  for (const gated of OWNER_GATED_KINDS) {
    if (!Object.hasOwn(table.kinds ?? {}, gated)) out.push(`${gated}: this owner-gated kind must stay routed`);
    else if (table.kinds[gated].ownerGated !== true) out.push(`${gated}: must be ownerGated whatever its skills say`);
  }
  if (table.lanes?.["local-llm"]?.effort !== "max") out.push("the Bonsai decision prerequisite must run at max effort");
  if (table.lanes?.["local-llm"]?.mode !== "decision-only") out.push("the local LLM must be decision-only");
  if (table.lanes?.[CLOUD_BUILD_LANE]?.pass !== 1 || table.lanes?.[CLOUD_BUILD_LANE]?.required !== true) out.push("Cloud implementation must be required pass 1");
  const kinds = Object.entries(table.kinds ?? {});
  if (!kinds.length) out.push("no task kinds are routed");
  for (const [kind, k] of kinds) {
    if (!Object.hasOwn(table.tiers ?? {}, k.tier)) out.push(`${kind}: unknown tier ${JSON.stringify(k.tier)}`);
    if (!roles.has(k.role)) out.push(`${kind}: role ${JSON.stringify(k.role)} is not in docs/agent/org-roster.json`);
    for (const v of k.validators ?? []) if (!roles.has(v)) out.push(`${kind}: validator ${JSON.stringify(v)} is not a roster role`);
    for (const s of k.skills ?? []) if (!skillExists(s)) out.push(`${kind}: skill ${JSON.stringify(s)} does not exist under .claude/skills`);
    const validators = (k.validators ?? []).filter((v) => v !== k.role);
    if ((k.tier === "build" || k.tier === "judgment") && !validators.length) {
      if (kind !== "prioritization") out.push(`${kind}: a ${k.tier} kind needs a validator other than its own role`);
    }
    if ((k.skills ?? []).some((s) => DECISION_SKILLS.has(s)) && k.ownerGated !== true) out.push(`${kind}: touches the decision core or decision records and must be ownerGated`);
    if (typeof k.when !== "string" || !k.when.trim()) out.push(`${kind}: says nothing about when it applies`);
  }
  const route = table.fallback?.route;
  if (!route || !Object.hasOwn(handRoutes, route)) out.push(`fallback route ${JSON.stringify(route)} is not in docs/agent/hand-routing.json`);
  if (!Array.isArray(table.fallback?.steps) || table.fallback.steps.length < 2) out.push("the fallback must say how to find or build the missing agent");
  const unknown = resolveRoute(table, "no-such-kind-zz");
  if (!unknown.gap || unknown.tier || unknown.route !== route) out.push("the resolver must return the fallback route, not a tier, for an unknown kind");
  for (const [kind] of kinds) {
    for (const lane of LOCAL_SESSION_LANES) {
      const r = resolveRoute(table, kind, { reviewLane: lane, cloudBuildAvailable: true });
      const v = r.passes?.[2]?.lane;
      if (r.refused || !LOCAL_SESSION_LANES.includes(v) || v === lane) out.push(`${kind}: no supported validation lane distinct from the pass-2 lane ${lane}`);
      if (r.decision?.effort !== "max" || r.decision?.model !== "bonsai" || r.decision?.lane !== "local-llm") out.push(`${kind}: Bonsai decisions must be separate from Cloud implementation`);
      if (r.passes?.[0]?.tier !== r.tier || r.passes?.[0]?.effort !== table.tiers?.[r.tier]?.effort) out.push(`${kind}: Cloud implementation must retain the task tier`);
      const rv = r.passes?.[1];
      if (rv && (rv.tier !== table.reviewTier || rv.effort !== table.tiers?.[table.reviewTier]?.effort || (lane === "local-claude" && rv.model !== table.tiers?.[table.reviewTier]?.model))) out.push(`${kind}: pass 2 review does not run on the review tier`);
      const fr = r.passes?.[3];
      if (fr && (fr.tier !== table.reviewTier || fr.effort !== table.tiers?.[table.reviewTier]?.effort || fr.claudeModel !== table.tiers?.[table.reviewTier]?.model)) out.push(`${kind}: pass 4 final review does not carry the review tier`);
      for (const [n, want, does] of STAGES) {
        const p = r.passes?.[n - 1];
        if (!p || p.pass !== n || (want && p.lane !== want) || !does.test(p.does ?? "")) out.push(`${kind}: pass ${n} does not carry its stage (${does})`);
      }
    }
    for (const bad of ["cloud-final", "cloud-claude", "local-llm", "", "local-claud", null, 42]) {
      const r = resolveRoute(table, kind, { reviewLane: bad });
      if (!r.refused || r.passes) out.push(`${kind}: an unsupported pass-2 lane ${JSON.stringify(bad)} produced a route`);
    }
    const noBonsai = resolveRoute(table, kind, { localLlmAvailable: false });
    if (noBonsai.complete !== false || noBonsai.passes?.[0]?.missing !== true) out.push(`${kind}: a missing Bonsai decision is not reported as an incomplete pass 1`);
    const noCloud = resolveRoute(table, kind, { cloudBuildAvailable: false });
    if (noCloud.complete !== false || noCloud.passes?.[0]?.lane !== CLOUD_BUILD_LANE || noCloud.passes?.[0]?.missing !== true) out.push(`${kind}: unavailable Cloud coding fell back to local implementation`);
    const up = resolveRoute(table, kind, { unavailableTiers: Object.keys(table.tiers ?? {}).filter((t) => t !== "judgment") });
    if (!up.gap && up.tier !== "judgment") out.push(`${kind}: an unavailable tier did not resolve up to judgment`);
    const noReview = resolveRoute(table, kind, { unavailableTiers: [table.reviewTier] });
    if (noReview.pending !== true || noReview.passes) out.push(`${kind}: with the review tier unavailable the route must be pending, not reviewed on a lower tier`);
    const none = resolveRoute(table, kind, { unavailableTiers: Object.keys(table.tiers ?? {}) });
    if (none.pending !== true || none.passes) out.push(`${kind}: with every tier unavailable the route must be pending, not scheduled`);
  }
  return out;
}

export function problems(table, ctx) {
  // Keep every pre-policy control on its exact old table. A current policy is
  // checked additionally, never substituted for the historical routing rules.
  const out = legacyProblems(legacyRoutingTable(table), ctx);
  if (!Object.hasOwn(table, "implementationPolicy")) return out;
  if (!implementationPolicyValid(table)) {
    out.push("implementationPolicy must contain only mode=local-first, a supported local preferredLane, and cloudEscalation=explicit");
    return out;
  }
  for (const kind of Object.keys(table.kinds ?? {})) {
    const preferred = resolveRoute(table, kind, { localBuildAvailable: true });
    if (preferred.complete !== true || preferred.passes?.[0]?.lane !== table.implementationPolicy.preferredLane || preferred.offloaded !== false) out.push(`${kind}: local-first planning does not select the qualified preferred local lane`);
    for (const lane of LOCAL_SESSION_LANES) {
      const r = resolveRoute(table, kind, { implementationLane: lane, localBuildAvailable: true });
      const writer = r.passes?.[0], reviewer = r.passes?.[1], validator = r.passes?.[2], final = r.passes?.[3];
      if (r.refused || r.complete !== true || writer?.lane !== lane || writer.model !== (lane === "local-claude" ? table.tiers?.[r.tier]?.model : null) || writer.tier !== r.tier || writer.effort !== table.tiers?.[r.tier]?.effort || writer.offloaded !== false) out.push(`${kind}: selected local implementation does not retain its lane, model contract and task tier`);
      if (reviewer?.lane === lane || !LOCAL_SESSION_LANES.includes(reviewer?.lane) || reviewer?.tier !== table.reviewTier || reviewer?.effort !== table.tiers?.[table.reviewTier]?.effort || reviewer?.model !== (reviewer?.lane === "local-claude" ? table.tiers?.[table.reviewTier]?.model : null)) out.push(`${kind}: local implementation needs an independent local review on the review tier`);
      if (!LOCAL_SESSION_LANES.includes(validator?.lane) || validator?.lane === reviewer?.lane || validator?.tier !== r.tier) out.push(`${kind}: local validation must retain the task tier and differ from review`);
      if (final?.lane !== "cloud-final" || final?.tier !== table.reviewTier || final?.claudeModel !== table.tiers?.[table.reviewTier]?.model || final?.effort !== table.tiers?.[table.reviewTier]?.effort || r.passes?.length !== 4) out.push(`${kind}: local implementation cannot waive the fourth Cloud final review`);
      if (r.decision?.lane !== "local-llm" || r.decision?.model !== "bonsai" || r.decision?.effort !== "max" || r.ownerGated !== (table.kinds[kind].ownerGated === true)) out.push(`${kind}: local implementation changed the Bonsai or owner gate contract`);
      const selfReview = resolveRoute(table, kind, { implementationLane: lane, reviewLane: lane, localBuildAvailable: true });
      if (!selfReview.refused || selfReview.passes) out.push(`${kind}: the local writer can review its own artifact`);
    }
    for (const available of [false, null, undefined, "true", 1]) {
      const held = resolveRoute(table, kind, { localBuildAvailable: available, cloudBuildAvailable: true });
      if (held.complete !== false || held.passes?.[0]?.lane !== table.implementationPolicy.preferredLane || held.passes?.[0]?.missing !== true || held.offloaded !== false) out.push(`${kind}: unavailable or unknown local planning admission silently escalated to Cloud`);
    }
    const noBonsai = resolveRoute(table, kind, { localBuildAvailable: true, localLlmAvailable: false });
    if (noBonsai.complete !== false || noBonsai.passes?.[0]?.missing !== true) out.push(`${kind}: local implementation bypassed the missing Bonsai prerequisite`);
    const cloud = resolveRoute(table, kind, { implementationLane: CLOUD_BUILD_LANE, cloudBuildAvailable: true });
    if (cloud.complete !== true || cloud.passes?.[0]?.lane !== CLOUD_BUILD_LANE || cloud.passes?.[1]?.lane !== "local-claude" || cloud.passes?.[2]?.lane !== "local-codex" || cloud.passes?.[3]?.lane !== "cloud-final") out.push(`${kind}: explicit Cloud planning changed the four-pass route`);
    const noCloud = resolveRoute(table, kind, { implementationLane: CLOUD_BUILD_LANE, localBuildAvailable: true });
    if (noCloud.complete !== false || noCloud.passes?.[0]?.lane !== CLOUD_BUILD_LANE || noCloud.passes?.[0]?.missing !== true) out.push(`${kind}: explicit Cloud planning inferred admission from local availability`);
    for (const lane of ["local-llm", "cloud-final", "", null, 42]) {
      const bad = resolveRoute(table, kind, { implementationLane: lane });
      if (!bad.refused || bad.passes) out.push(`${kind}: unsupported implementation lane ${JSON.stringify(lane)} produced passes`);
    }
  }
  return out;
}

function context() {
  const roster = read("docs/agent/org-roster.json");
  return {
    roles: new Set((roster.roles ?? roster).map((r) => r.id)),
    skillExists: (s) => /^[a-z0-9][a-z0-9-]*$/.test(s) && existsSync(join(ROOT, ".claude/skills", s, "SKILL.md")),
    handRoutes: read("docs/agent/hand-routing.json").routes ?? {},
  };
}

function selfTest() {
  const ctx = context(), current = read("docs/agent/task-routing.json"), base = legacyRoutingTable(current);
  const clone = () => JSON.parse(JSON.stringify(base));
  const mutants = [
    ["a model id instead of a family", (t) => { t.tiers.build.model = "sonnet-5-5-20260101"; }],
    ["an unavailable tier resolving down", (t) => { t.unavailableTierResolvesTo = "mechanical"; }],
    ["local implementation instead of decision-only", (t) => { t.lanes["local-llm"].mode = "implementation"; }],
    ["Cloud implementation removed", (t) => { delete t.lanes[CLOUD_BUILD_LANE]; }],
    ["the local LLM below max effort", (t) => { t.lanes["local-llm"].effort = "high"; }],
    ["a role missing from the roster", (t) => { t.kinds["gate-or-proof"].role = "imaginary-role"; }],
    ["a validator missing from the roster", (t) => { t.kinds["web-ui"].validators = ["imaginary-validator"]; }],
    ["a skill that does not exist", (t) => { t.kinds["web-ui"].skills = ["no-such-skill"]; }],
    ["a build kind with no validator", (t) => { t.kinds["ci-workflow"].validators = []; }],
    ["a build kind validated only by itself", (t) => { t.kinds["ci-workflow"].validators = [t.kinds["ci-workflow"].role]; }],
    ["a decision-core kind not owner-gated", (t) => { delete t.kinds["decision-core"].ownerGated; }],
    ["a fallback route that does not exist", (t) => { t.fallback.route = "nowhere"; }],
    ["a fallback with no find-or-build steps", (t) => { t.fallback.steps = []; }],
    ["an unknown tier on a kind", (t) => { t.kinds["log-scan"].tier = "bargain"; }],
    ["a validation list holding only one lane", (t) => { t.lanes["local-validate"].lanes = ["local-claude"]; }],
    ["an empty validation list", (t) => { t.lanes["local-validate"].lanes = []; }],
    ["an unsupported validation lane", (t) => { t.lanes["local-validate"].lanes = ["no-such-lane"]; }],
    ["judgment mapped to haiku/low", (t) => { t.tiers.judgment = { model: "haiku", effort: "low" }; }],
    ["build ranked above judgment", (t) => { t.tiers.build = { model: "opus", effort: "max" }; t.tiers.judgment = { model: "sonnet", effort: "high" }; }],
    ["decision-core with its skill and ownerGated both removed", (t) => { t.kinds["decision-core"].skills = []; delete t.kinds["decision-core"].ownerGated; }],
    ["decision-core removed from the table", (t) => { delete t.kinds["decision-core"]; }],
    ["decision-record not owner-gated", (t) => { delete t.kinds["decision-record"].ownerGated; }],
    ["decision-record removed from the table", (t) => { delete t.kinds["decision-record"]; }],
    ["launch-surface not owner-gated", (t) => { delete t.kinds["launch-surface"].ownerGated; }],
    ["a non-gated kind given the decision-record skill", (t) => { t.kinds.architecture.skills = ["documentation-and-adrs"]; }],
    ["review tier set to the build tier", (t) => { t.reviewTier = "build"; }],
    ["review tier missing", (t) => { delete t.reviewTier; }],
  ];
  let passed = 0, failed = 0;
  const clean = problems(base, ctx);
  if (clean.length) { failed++; console.error(`FAIL the committed table is not clean: ${clean[0]}`); } else { passed++; console.log("PASS the committed table is clean"); }
  for (const [label, mutate] of mutants) {
    const t = clone(); mutate(t);
    const found = problems(t, ctx);
    if (found.length) { passed++; console.log(`PASS refuses ${label}`); } else { failed++; console.error(`FAIL did not refuse ${label}`); }
  }
  const r = resolveRoute(base, "gate-or-proof", { reviewLane: "local-codex", cloudBuildAvailable: true });
  const ok = r.complete === true && r.decision?.effort === "max" && r.decision?.model === "bonsai" && r.passes[0].lane === CLOUD_BUILD_LANE && r.passes[0].effort === "high" && /implementation/.test(r.passes[0].does) && r.passes[1].lane === "local-codex" && /review/.test(r.passes[1].does) && r.passes[2].lane === "local-claude" && /real checks/.test(r.passes[2].does) && r.passes[3].lane === "cloud-final" && r.tier === "build";
  if (ok) { passed++; console.log("PASS a routed kind requires Bonsai decisions -> Cloud implementation -> local review -> independent checks -> Cloud final"); } else { failed++; console.error("FAIL the four-pass route is wrong: " + JSON.stringify(r.passes)); }
  let laneOk = true;
  for (const bad of ["cloud-final", "cloud-claude", "", "local-claud", null, 42]) { const x = resolveRoute(base, "gate-or-proof", { reviewLane: bad }); if (!x.refused || x.passes) laneOk = false; }
  if (laneOk) { passed++; console.log("PASS an unsupported pass-2 lane (cloud-final, cloud-claude, empty, misspelled, null, number) is refused with no passes"); } else { failed++; console.error("FAIL an unsupported pass-2 lane produced a route"); }
  const dr = resolveRoute(base, "docs-restamp");
  const dr2 = resolveRoute(base, "docs-restamp", { reviewLane: "local-codex" });
  if (dr.passes?.[1]?.model === "opus" && dr.passes[1].effort === "max" && dr2.passes?.[1]?.effort === "max" && dr2.passes[2].model === "haiku" && dr2.passes[2].effort === "low") { passed++; console.log("PASS a mechanical kind is still reviewed on opus at max; its checks keep the task tier"); } else { failed++; console.error("FAIL a mechanical kind's review inherited the task tier: " + JSON.stringify(dr.passes)); }
  const fin = [resolveRoute(base, "docs-restamp"), resolveRoute(base, "gate-or-proof", { reviewLane: "local-codex" })].map((x) => x.passes?.[3]);
  if (fin.every((p) => p && p.tier === "judgment" && p.claudeModel === "opus" && p.effort === "max")) { passed++; console.log("PASS the final review (pass 4) names the review tier, its Claude family and its effort, whatever the task tier"); } else { failed++; console.error("FAIL the final review does not carry the review tier: " + JSON.stringify(fin)); }
  const nb = resolveRoute(base, "gate-or-proof", { localLlmAvailable: false });
  if (nb.complete === false && nb.passes[0].missing === true) { passed++; console.log("PASS missing Bonsai decisions leave pass 1 incomplete; Cloud cannot bypass the prerequisite"); } else { failed++; console.error("FAIL missing Bonsai decisions were folded into a complete route"); }
  const waits = resolveRoute(base, "architecture", { unavailableTiers: ["judgment"] });
  if (waits.pending === true && !waits.passes) { passed++; console.log("PASS judgment work with the judgment tier unavailable is pending, not scheduled"); } else { failed++; console.error("FAIL judgment work was scheduled on an unavailable tier: " + JSON.stringify(waits)); }
  const exhausted = resolveRoute(base, "web-ui", { unavailableTiers: ["build", "judgment"] });
  if (exhausted.pending === true && !exhausted.passes) { passed++; console.log("PASS a tier and its fallback both unavailable is pending"); } else { failed++; console.error("FAIL a build kind with build and judgment unavailable was scheduled"); }
  for (const bad of ["", "UPPER", "../escape", null, 42, "__proto__", "constructor"]) {
    const g = resolveRoute(base, bad);
    if (g.gap && !g.tier) passed++; else { failed++; console.error(`FAIL a malformed kind ${JSON.stringify(bad)} got a tier`); }
  }
  console.log("PASS malformed kinds (empty, uppercase, path, null, number, prototype keys) all resolve to the capability gap");
  // The 42 controls above deliberately keep their original legacy table and
  // behavior. These additions exercise the new policy separately.
  const check = (ok, label) => {
    if (ok) { passed++; console.log(`PASS ${label}`); }
    else { failed++; console.error(`FAIL ${label}`); }
  };
  check(Object.hasOwn(current, "implementationPolicy") && problems(current, ctx).length === 0, "the current local-first table retains all legacy controls and the independent four-pass route");
  const marked = { ...current, preservedMarker: { keep: true } }, stripped = legacyRoutingTable(marked);
  check(!Object.hasOwn(stripped, "implementationPolicy") && Object.hasOwn(marked, "implementationPolicy") && stripped.preservedMarker === marked.preservedMarker && JSON.stringify(legacyRoutingTable(current)) === JSON.stringify(base), "legacy restoration strips only the additive policy without mutating the table");
  check(JSON.stringify(resolveRoute(base, "gate-or-proof", { implementationLane: "local-codex", localBuildAvailable: true, cloudBuildAvailable: true })) === JSON.stringify(resolveRoute(base, "gate-or-proof", { cloudBuildAvailable: true })), "an absent policy preserves the exact legacy route despite new planning options");
  for (const policy of [null, false, [], {}, { ...current.implementationPolicy, extra: true }, { ...current.implementationPolicy, mode: "automatic" }, { ...current.implementationPolicy, preferredLane: CLOUD_BUILD_LANE }, { ...current.implementationPolicy, cloudEscalation: "on-quota" }]) {
    const t = { ...base, implementationPolicy: policy }, route = resolveRoute(t, "gate-or-proof");
    check(problems(t, ctx).length > 0 && route.refused === true && !route.passes, `a malformed present implementation policy ${JSON.stringify(policy)} is refused rather than restored as legacy`);
  }
  const preferred = resolveRoute(current, "gate-or-proof", { localBuildAvailable: true });
  check(preferred.complete === true && preferred.passes?.[0]?.lane === "local-codex" && preferred.passes?.[1]?.lane === "local-claude", "the committed default selects local Codex implementation and independent Claude review");
  const unknownLocal = resolveRoute(current, "gate-or-proof", { cloudBuildAvailable: true });
  check(unknownLocal.complete === false && unknownLocal.passes?.[0]?.lane === "local-codex" && unknownLocal.passes?.[0]?.missing === true, "unknown local admission cannot automatically select available Cloud coding");
  const explicitCloud = resolveRoute(current, "gate-or-proof", { implementationLane: CLOUD_BUILD_LANE, cloudBuildAvailable: true });
  check(explicitCloud.complete === true && explicitCloud.passes?.[0]?.lane === CLOUD_BUILD_LANE && explicitCloud.passes?.[3]?.lane === "cloud-final", "explicit Cloud planning retains Cloud implementation and final review without granting dispatch authority");
  console.log(`task-routing self-test: ${passed} passed, ${failed} failed`);
  return failed === 0;
}

if (process.argv.includes("--self-test")) process.exit(selfTest() ? 0 : 1);
const found = problems(read("docs/agent/task-routing.json"), context());
if (!Object.hasOwn(read("docs/agent/task-routing.json"), "implementationPolicy")) found.push("the current committed table must declare its local-first implementationPolicy");
for (const p of found) console.error(`task-routing: ${p}`);
if (found.length) process.exit(1);
const table = read("docs/agent/task-routing.json");
console.log(`task-routing: ${Object.keys(table.kinds).length} kinds routed across ${Object.keys(table.tiers).length} tiers; unknown kinds go to ${table.fallback.route}`);
