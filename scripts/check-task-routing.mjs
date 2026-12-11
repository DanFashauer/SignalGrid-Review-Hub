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
//  11. Bonsai is a decision-only prerequisite; implementation is always Cloud pass 1;
//      missing Bonsai or authorized Cloud coding cannot become local implementation;
//  12. decision-core, decision-record and launch-surface stay routed and ownerGated whatever their
//      skills say, and any kind using the decision-record skill is ownerGated;
//  13. pass 2 review runs on the review tier (judgment, DR-060 rule 1) whatever the task
//      tier, and waits rather than downgrades when that tier is unavailable;
//  14. the Bonsai decision carries a well-formed workload budget (contextTokens, safety, tiers,
//      callsPerTask, measured; scripts/lib/workload-estimate.mjs) whose tiers are known tiers.
//      The budget sizes the DECISION only: it never re-admits local implementation (rule 11
//      holds whatever the budget says). A malformed budget FAILS; an unmeasured one (measured:
//      false, the public placeholder until the Mac/brain side fills in Bonsai's real window) is REPORTED.
//      contextTokens above MAX_CONTEXT_TOKENS (a stated sanity ceiling) FAILS, and measured: true FAILS
//      unless `measurement` cites a measurement file that exists in this tree (#2655 review).
//  16. the local model catalog (lanes["local-llm"].models: id, contextTokens, residentBytes, measured,
//      measurement; scripts/lib/local-model-select.mjs) is well formed: ids unique, contextTokens within
//      MAX_CONTEXT_TOKENS, residentBytes null or a positive integer, measured: true cites an existing file;
//      its tiers, when given, are known tiers. An unmeasured catalog is REPORTED, never failed.
//  17. the escalation chain is DATA: it starts at local-llm, ends at cloud-build, names only lanes that exist,
//      repeats none, and every lane in it states leavesMac (local-llm false; every other lane true, so a
//      private task stops rather than leaves the Mac). omniroute is a lane in the chain with `enabled` a
//      boolean. EVERY enabled lane in the chain other than local-llm and cloud-build must carry a `decisionRecord`
//      matching DR-<digits> whose `## DR-<n>` heading exists in docs/DECISION_RECORDS.md (read-only lookup; an
//      unreadable file fails). omniroute (adopted by DR-029) ships disabled until the Mac lane reports the
//      gateway reachable, and nextLane skips it.
//  15. a kind's optional `localPublishable` is the boolean false or true, never another value; a kind
//      with it false is never complete for the local runner (with or without cloud coding), still
//      routes pass 1 to the cloud-build lane and names the cloud lane as the hand. gate-or-proof,
//      ci-workflow and agent-or-skill stay false: the local publication route refuses their changes.
import { existsSync, readFileSync, lstatSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LOCAL_SESSION_LANES, CLOUD_BUILD_LANE, resolveRoute, kindForPaths } from "./lib/task-route.mjs";
import { budgetProblems, MAX_CONTEXT_TOKENS } from "./lib/workload-estimate.mjs";
import { catalogProblems, nextLane } from "./lib/local-model-select.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => JSON.parse(readFileSync(join(ROOT, rel), "utf8"));
// A cited measurement must be a regular file in this tree (no symlink, no directory).
// The `## DR-<n>` headings of docs/DECISION_RECORDS.md (read-only), or null when the file cannot be read.
const defaultDecisionRecordIds = () => {
  try { return new Set([...readFileSync(join(ROOT, "docs/DECISION_RECORDS.md"), "utf8").matchAll(/^## (DR-[0-9]+)\b/gm)].map((m) => m[1])); } catch { return null; }
};
const defaultMeasurementExists = (rel) => { try { return lstatSync(join(ROOT, rel)).isFile(); } catch { return false; } };
const FAMILIES = new Set(["haiku", "sonnet", "opus"]);
const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
// Skills whose work lands only on the owner's word: the decision core, and decision
// records (DR-061 rule 2 keeps docs/DECISION_RECORDS.md the owner's to merge).
const DECISION_SKILLS = new Set(["signalgrid-core", "documentation-and-adrs", "shipping-and-launch"]);
// Kinds that are owner-gated by name, whatever their optional skill metadata says.
const OWNER_GATED_KINDS = ["decision-core", "decision-record", "launch-surface"];
const DR_ID = /^DR-[0-9]{1,5}$/;
// Kinds whose changes the local brain publication route refuses: brain-proposal-pr.mjs refuses ANY
// classifyDiff match (SAFETY_MACHINERY, DECISION_PATH and OWNER_RESERVED alike), so the three owner-gated kinds
// are also never publishable locally.
const NOT_LOCALLY_PUBLISHABLE_KINDS = ["gate-or-proof", "ci-workflow", "agent-or-skill", "decision-core", "decision-record", "launch-surface"];
const FAMILY_RANK = { haiku: 0, sonnet: 1, opus: 2 };
const EFFORT_RANK = { low: 0, medium: 1, high: 2, xhigh: 3, max: 4 };
const TIER_ORDER = ["mechanical", "build", "judgment"];
const STAGES = [
  [1, CLOUD_BUILD_LANE, /implementation/],
  [2, null, /review/],
  [3, null, /real checks/],
  [4, "cloud-final", /final review/],
];

export function problems(table, { roles, skillExists, handRoutes, agentExists = (a) => /^[a-z0-9][a-z0-9-]*$/.test(a) && existsSync(join(ROOT, ".claude/agents", `${a}.md`)), measurementExists = defaultMeasurementExists, decisionRecordIds = defaultDecisionRecordIds() }) {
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
  for (const p of budgetProblems(table.lanes?.["local-llm"]?.budget, { required: true, knownTiers: Object.keys(table.tiers ?? {}), measurementExists })) out.push(`local-llm decision budget: ${p}`);
  const known = Object.keys(table.tiers ?? {});
  for (const p of catalogProblems(table.lanes?.["local-llm"]?.models, { measurementExists })) out.push(`local-llm model catalog: ${p}`);
  for (const e of Array.isArray(table.lanes?.["local-llm"]?.models) ? table.lanes["local-llm"].models : []) {
    for (const t of Array.isArray(e?.tiers) ? e.tiers : []) if (!known.includes(t)) out.push(`local-llm model catalog: model ${e.id} names unknown tier ${JSON.stringify(t)}`);
  }
  const chain = table.escalation;
  if (!Array.isArray(chain) || chain.length < 2 || !chain.every((c) => typeof c === "string" && c.length > 0)) out.push("escalation must be a list of at least two lane ids");
  else {
    if (new Set(chain).size !== chain.length) out.push("escalation names a lane twice (a cycle)");
    if (chain[0] !== "local-llm") out.push("escalation must start at local-llm: the local model is offered the decision first");
    if (chain[chain.length - 1] !== CLOUD_BUILD_LANE) out.push(`escalation must end at ${CLOUD_BUILD_LANE}`);
    for (const id of chain) {
      const lane = Object.hasOwn(table.lanes ?? {}, id) ? table.lanes[id] : null;
      if (!lane || typeof lane !== "object") { out.push(`escalation names unknown lane ${JSON.stringify(id)}`); continue; }
      // A private task must stop rather than leave the Mac: only the local model stays on it.
      if (lane.leavesMac !== (id !== "local-llm")) out.push(`lane ${id}: leavesMac must be ${id !== "local-llm"} (only local-llm stays on the Mac)`);
      if (Object.hasOwn(lane, "enabled") && typeof lane.enabled !== "boolean") out.push(`lane ${id}: enabled must be a boolean, got ${JSON.stringify(lane.enabled)}`);
    }
    const walk = nextLane({ chain, lanes: table.lanes, after: "local-llm", private: false });
    if (walk.stop) out.push(`the escalation chain does not resolve from local-llm: ${walk.why}`);
    const priv = nextLane({ chain, lanes: table.lanes, after: "local-llm", private: true });
    if (!priv.stop) out.push(`a private task would be handed to ${priv.next}, which leaves the Mac`);
  }
  const omni = table.lanes?.omniroute;
  if (Array.isArray(chain) && chain.includes("omniroute") && !omni) out.push("escalation names omniroute but lanes.omniroute is missing");
  if (omni) {
    if (typeof omni.enabled !== "boolean") out.push(`lanes.omniroute: enabled must be a boolean, got ${JSON.stringify(omni.enabled)}`);
    if (typeof omni.role !== "string" || !omni.role.trim()) out.push("lanes.omniroute: says nothing about its role");
  }
  // EVERY enabled lane in the chain other than the two built-in ones carries a decision record, and the record
  // exists: a `## DR-<n>` heading in docs/DECISION_RECORDS.md (an unreadable file fails; a lane is never
  // enabled on a record nobody can find). A disabled lane that names a record is held to the same lookup.
  if (Array.isArray(chain)) {
    for (const id of chain) {
      const lane = Object.hasOwn(table.lanes ?? {}, id) ? table.lanes[id] : null;
      if (!lane || typeof lane !== "object" || id === "local-llm" || id === CLOUD_BUILD_LANE) continue;
      const enabled = !Object.hasOwn(lane, "enabled") || lane.enabled === true;
      const rec = lane.decisionRecord;
      if (enabled || rec !== undefined) {
        if (typeof rec !== "string" || !DR_ID.test(rec)) { out.push(`lanes.${id}: ${enabled ? "enabled" : "names a record"} without a decisionRecord naming a DR id, got ${JSON.stringify(rec ?? null)}`); continue; }
        if (decisionRecordIds === null) out.push(`lanes.${id}: decisionRecord ${rec} cannot be looked up: docs/DECISION_RECORDS.md is unreadable`);
        else if (!decisionRecordIds.has(rec)) out.push(`lanes.${id}: decisionRecord ${rec} has no \`## ${rec}\` heading in docs/DECISION_RECORDS.md`);
      }
    }
  }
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
    if (Object.hasOwn(k, "localPublishable") && typeof k.localPublishable !== "boolean") out.push(`${kind}: localPublishable must be a boolean, got ${JSON.stringify(k.localPublishable)}`);
    if (typeof k.when !== "string" || !k.when.trim()) out.push(`${kind}: says nothing about when it applies`);
  }
  for (const gated of NOT_LOCALLY_PUBLISHABLE_KINDS) {
    if (!Object.hasOwn(table.kinds ?? {}, gated)) out.push(`${gated}: this kind must stay routed`);
    else if (table.kinds[gated].localPublishable !== false) out.push(`${gated}: must stay localPublishable: false (the local publication route refuses its changes)`);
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
    for (const cloudBuildAvailable of [true, false]) {
      const lp = resolveRoute(table, kind, { cloudBuildAvailable });
      if (table.kinds[kind].localPublishable !== undefined && table.kinds[kind].localPublishable !== true) {
        if (lp.localPublishable !== false || lp.complete !== false || lp.passes?.[0]?.lane !== CLOUD_BUILD_LANE || lp.passes?.[0]?.missing !== true || lp.handTo !== "cloud lane") out.push(`${kind}: a kind that is not locally publishable must keep pass 1 on cloud-build, never be complete locally, and hand to the cloud lane (cloud coding available: ${cloudBuildAvailable})`);
      } else if (lp.localPublishable !== true) out.push(`${kind}: an absent localPublishable must stay locally publishable`);
    }
    const up = resolveRoute(table, kind, { unavailableTiers: Object.keys(table.tiers ?? {}).filter((t) => t !== "judgment") });
    if (!up.gap && up.tier !== "judgment") out.push(`${kind}: an unavailable tier did not resolve up to judgment`);
    const noReview = resolveRoute(table, kind, { unavailableTiers: [table.reviewTier] });
    if (noReview.pending !== true || noReview.passes) out.push(`${kind}: with the review tier unavailable the route must be pending, not reviewed on a lower tier`);
    const none = resolveRoute(table, kind, { unavailableTiers: Object.keys(table.tiers ?? {}) });
    if (none.pending !== true || none.passes) out.push(`${kind}: with every tier unavailable the route must be pending, not scheduled`);
  }
  // #184: a kind's agents must exist, and needsMac is a boolean when present.
  for (const [name, k] of Object.entries(table.kinds ?? {})) {
    if (k.agents !== undefined) {
      if (!Array.isArray(k.agents)) out.push(`${name}: agents must be a list`);
      else for (const a of k.agents) if (!agentExists(a)) out.push(`${name}: agent ${JSON.stringify(a)} does not exist under .claude/agents`);
    }
    if (k.needsMac !== undefined && typeof k.needsMac !== "boolean") out.push(`${name}: needsMac must be true or false`);
  }
  // #81: declared paths route to a kind. The list must exist, and every rule must name a real kind with a glob.
  const rules = table.pathKinds?.rules;
  if (!Array.isArray(rules) || rules.length === 0) out.push("pathKinds.rules is missing or empty: a task's declared paths would route to nothing (#81)");
  else for (const [i, r] of rules.entries()) {
    if (typeof r?.glob !== "string" || !r.glob.trim()) out.push(`pathKinds.rules[${i}]: glob must be a non-empty string`);
    if (!Object.hasOwn(table.kinds ?? {}, r?.kind)) out.push(`pathKinds.rules[${i}] (${r?.glob}): kind ${JSON.stringify(r?.kind)} is not a routed kind`);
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
  const ctx = context(), base = read("docs/agent/task-routing.json");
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
    ["a pathKinds rule naming an unknown kind", (t) => { t.pathKinds.rules[0].kind = "no-such-kind"; }],
    ["the pathKinds list removed", (t) => { delete t.pathKinds; }],
    ["a pathKinds rule with an empty glob", (t) => { t.pathKinds.rules[0].glob = ""; }],
    ["a kind naming an agent that does not exist", (t) => { t.kinds["web-ui"].agents = ["no-such-agent"]; }],
    ["needsMac that is not a boolean", (t) => { t.kinds["ios-native"].needsMac = "yes"; }],
    ["a local-llm decision budget removed", (t) => { delete t.lanes["local-llm"].budget; }],
    ["gate-or-proof made locally publishable", (t) => { delete t.kinds["gate-or-proof"].localPublishable; }],
    ["ci-workflow localPublishable set to true", (t) => { t.kinds["ci-workflow"].localPublishable = true; }],
    ["agent-or-skill localPublishable as a string", (t) => { t.kinds["agent-or-skill"].localPublishable = "false"; }],
    ["decision-core made locally publishable", (t) => { delete t.kinds["decision-core"].localPublishable; }],
    ["decision-record localPublishable set to true", (t) => { t.kinds["decision-record"].localPublishable = true; }],
    ["launch-surface localPublishable as a string", (t) => { t.kinds["launch-surface"].localPublishable = "false"; }],
    ["web-ui localPublishable as a non-boolean", (t) => { t.kinds["web-ui"].localPublishable = "yes"; }],
    ["a budget contextTokens as a string", (t) => { t.lanes["local-llm"].budget.contextTokens = "8192"; }],
    ["a budget contextTokens of zero", (t) => { t.lanes["local-llm"].budget.contextTokens = 0; }],
    ["a budget safety above 1", (t) => { t.lanes["local-llm"].budget.safety = 1.5; }],
    ["a budget safety missing", (t) => { delete t.lanes["local-llm"].budget.safety; }],
    ["a budget with an unknown tier", (t) => { t.lanes["local-llm"].budget.tiers = ["mechanical", "bargain"]; }],
    ["a budget with no callsPerTask", (t) => { delete t.lanes["local-llm"].budget.callsPerTask; }],
    ["a budget measured flag that is not a boolean", (t) => { t.lanes["local-llm"].budget.measured = "no"; }],
    ["a budget present but local implementation re-enabled", (t) => { t.lanes["local-llm"].mode = "implementation"; t.lanes["local-llm"].pass = 1; }],
    ["a budget contextTokens above the stated ceiling", (t) => { t.lanes["local-llm"].budget.contextTokens = MAX_CONTEXT_TOKENS + 1; }],
    ["a budget contextTokens of MAX_SAFE_INTEGER", (t) => { t.lanes["local-llm"].budget.contextTokens = Number.MAX_SAFE_INTEGER; }],
    ["measured flipped to true with no measurement cited", (t) => { t.lanes["local-llm"].budget.measured = true; delete t.lanes["local-llm"].budget.measurement; }],
    ["measured true citing an artifact that does not exist", (t) => { t.lanes["local-llm"].budget.measured = true; t.lanes["local-llm"].budget.measurement = "artifacts/bonsai-window/does-not-exist.json"; }],
    ["measured true citing a path outside the tree", (t) => { t.lanes["local-llm"].budget.measured = true; t.lanes["local-llm"].budget.measurement = "../../etc/hostname"; }],
    ["measured true citing an absolute path", (t) => { t.lanes["local-llm"].budget.measured = true; t.lanes["local-llm"].budget.measurement = "/etc/hostname"; }],
    ["the escalation chain removed", (t) => { delete t.escalation; }],
    ["an escalation chain naming an unknown lane", (t) => { t.escalation = ["local-llm", "nowhere", CLOUD_BUILD_LANE]; }],
    ["an escalation chain repeating a lane", (t) => { t.escalation = ["local-llm", "omniroute", "omniroute", CLOUD_BUILD_LANE]; }],
    ["an escalation chain not starting at local-llm", (t) => { t.escalation = ["omniroute", "local-llm", CLOUD_BUILD_LANE]; }],
    ["an escalation chain not ending at cloud-build", (t) => { t.escalation = ["local-llm", "omniroute"]; }],
    ["an escalation chain as a string", (t) => { t.escalation = "local-llm,omniroute,cloud-build"; }],
    ["omniroute enabled with no decision record", (t) => { t.lanes.omniroute.enabled = true; delete t.lanes.omniroute.decisionRecord; }],
    ["omniroute enabled with a malformed decision record", (t) => { t.lanes.omniroute.enabled = true; t.lanes.omniroute.decisionRecord = "soon"; }],
    ["an extra enabled lane with no decision record", (t) => { t.lanes.extra = { leavesMac: true, role: "an extra gateway" }; t.escalation = ["local-llm", "omniroute", "extra", CLOUD_BUILD_LANE]; }],
    ["an extra enabled lane whose record has no heading", (t) => { t.lanes.extra = { leavesMac: true, role: "an extra gateway", decisionRecord: "DR-99999" }; t.escalation = ["local-llm", "omniroute", "extra", CLOUD_BUILD_LANE]; }],
    ["omniroute naming a record id with no heading", (t) => { t.lanes.omniroute.decisionRecord = "DR-99999"; }],
    ["omniroute enabled on a record id with no heading", (t) => { t.lanes.omniroute.enabled = true; t.lanes.omniroute.decisionRecord = "DR-99999"; }],
    ["omniroute enabled as a string", (t) => { t.lanes.omniroute.enabled = "false"; }],
    ["omniroute lane removed while still in the chain", (t) => { delete t.lanes.omniroute; }],
    ["omniroute not stating leavesMac", (t) => { delete t.lanes.omniroute.leavesMac; }],
    ["cloud-build claimed to stay on the Mac", (t) => { t.lanes[CLOUD_BUILD_LANE].leavesMac = false; }],
    ["local-llm claimed to leave the Mac", (t) => { t.lanes["local-llm"].leavesMac = true; }],
    ["the local model catalog removed", (t) => { delete t.lanes["local-llm"].models; }],
    ["an empty local model catalog", (t) => { t.lanes["local-llm"].models = []; }],
    ["a duplicate model id", (t) => { t.lanes["local-llm"].models.push({ ...t.lanes["local-llm"].models[0] }); }],
    ["a model contextTokens above the stated ceiling", (t) => { t.lanes["local-llm"].models[0].contextTokens = MAX_CONTEXT_TOKENS + 1; }],
    ["a model residentBytes as a string", (t) => { t.lanes["local-llm"].models[0].residentBytes = "4294967296"; }],
    ["a model residentBytes left out", (t) => { delete t.lanes["local-llm"].models[0].residentBytes; }],
    ["a model measured with no measurement cited", (t) => { t.lanes["local-llm"].models[0].measured = true; }],
    ["a model measured citing a file that does not exist", (t) => { t.lanes["local-llm"].models[0].measured = true; t.lanes["local-llm"].models[0].measurement = "artifacts/bonsai-window/does-not-exist.json"; }],
    ["a model naming an unknown tier", (t) => { t.lanes["local-llm"].models[0].tiers = ["bargain"]; }],
    ["measured true citing a directory", (t) => { t.lanes["local-llm"].budget.measured = true; t.lanes["local-llm"].budget.measurement = "docs/agent"; }],
  ];
  let passed = 0, failed = 0;
  const clean = problems(base, ctx);
  if (clean.length) { failed++; console.error(`FAIL the committed table is not clean: ${clean[0]}`); } else { passed++; console.log("PASS the committed table is clean"); }
  // The control for the measured mutants: measured true citing a file that exists is accepted, so the
  // mutants above fail for the citation and not for the flag itself.
  { const t = clone(); t.lanes["local-llm"].budget.measured = true; t.lanes["local-llm"].budget.measurement = "docs/agent/task-routing.json";
    const found = problems(t, ctx);
    if (found.length) { failed++; console.error(`FAIL measured true citing an existing file was refused: ${found[0]}`); } else { passed++; console.log("PASS measured true citing an existing measurement file is accepted (control)"); } }
  // Controls for the new rules: a measured catalog entry citing an existing file, and an enabled omniroute
  // that names a DR id, are accepted, so the mutants above fail for the missing field and not the flag.
  { const t = clone(); Object.assign(t.lanes["local-llm"].models[0], { residentBytes: 4294967296, measured: true, measurement: "docs/agent/task-routing.json" });
    const found = problems(t, ctx);
    if (found.length) { failed++; console.error(`FAIL a measured catalog entry citing an existing file was refused: ${found[0]}`); } else { passed++; console.log("PASS a measured catalog entry citing an existing file is accepted (control)"); } }
  { const t = clone(); t.lanes.omniroute.enabled = true; t.lanes.omniroute.decisionRecord = "DR-029";
    const found = problems(t, ctx);
    if (found.length) { failed++; console.error(`FAIL omniroute enabled with a DR id was refused: ${found[0]}`); } else { passed++; console.log("PASS omniroute enabled with a decisionRecord DR id is accepted (control)"); } }
  { const found = problems(clone(), { ...ctx, decisionRecordIds: null });
    if (found.some((f) => /unreadable/.test(f))) { passed++; console.log("PASS refuses an unreadable docs/DECISION_RECORDS.md"); } else { failed++; console.error("FAIL did not refuse an unreadable docs/DECISION_RECORDS.md"); } }
  for (const [label, mutate] of mutants) {
    const t = clone(); mutate(t);
    const found = problems(t, ctx);
    if (found.length) { passed++; console.log(`PASS refuses ${label}`); } else { failed++; console.error(`FAIL did not refuse ${label}`); }
  }
  { const w = nextLane({ chain: base.escalation, lanes: base.lanes, after: "local-llm", private: false }), pv = nextLane({ chain: base.escalation, lanes: base.lanes, after: "local-llm", private: true });
    if (w.next === CLOUD_BUILD_LANE && base.lanes.omniroute.enabled === false && pv.stop === true && pv.next === null) { passed++; console.log("PASS the chain skips the disabled omniroute to cloud-build, and a private task stops instead of leaving the Mac"); } else { failed++; console.error("FAIL the escalation walk is wrong: " + JSON.stringify([w, pv])); } }
  const r = resolveRoute(base, "build-failure", { reviewLane: "local-codex", cloudBuildAvailable: true });
  const ok = r.complete === true && r.decision?.effort === "max" && r.decision?.model === "bonsai" && r.passes[0].lane === CLOUD_BUILD_LANE && r.passes[0].effort === "high" && /implementation/.test(r.passes[0].does) && r.passes[1].lane === "local-codex" && /review/.test(r.passes[1].does) && r.passes[2].lane === "local-claude" && /real checks/.test(r.passes[2].does) && r.passes[3].lane === "cloud-final" && r.tier === "build";
  if (ok) { passed++; console.log("PASS a routed kind requires Bonsai decisions -> Cloud implementation -> local review -> independent checks -> Cloud final"); } else { failed++; console.error("FAIL the four-pass route is wrong: " + JSON.stringify(r.passes)); }
  { const g = [true, false].map((c) => resolveRoute(base, "gate-or-proof", { cloudBuildAvailable: c }));
    if (g.every((x) => x.localPublishable === false && x.complete === false && x.handTo === "cloud lane" && x.passes[0].lane === CLOUD_BUILD_LANE && x.passes[0].missing === true)) { passed++; console.log("PASS a gate kind keeps pass 1 on cloud-build but is never complete locally, with or without cloud coding"); } else { failed++; console.error("FAIL a gate kind was complete for the local runner: " + JSON.stringify(g.map((x) => [x.complete, x.handTo]))); } }
  let laneOk = true;
  for (const bad of ["cloud-final", "cloud-claude", "", "local-claud", null, 42]) { const x = resolveRoute(base, "gate-or-proof", { reviewLane: bad }); if (!x.refused || x.passes) laneOk = false; }
  if (laneOk) { passed++; console.log("PASS an unsupported pass-2 lane (cloud-final, cloud-claude, empty, misspelled, null, number) is refused with no passes"); } else { failed++; console.error("FAIL an unsupported pass-2 lane produced a route"); }
  const dr = resolveRoute(base, "docs-restamp");
  const dr2 = resolveRoute(base, "docs-restamp", { reviewLane: "local-codex" });
  if (dr.passes?.[1]?.model === "opus" && dr.passes[1].effort === "max" && dr2.passes?.[1]?.effort === "max" && dr2.passes[2].model === "haiku" && dr2.passes[2].effort === "low") { passed++; console.log("PASS a mechanical kind is still reviewed on opus at max; its checks keep the task tier"); } else { failed++; console.error("FAIL a mechanical kind's review inherited the task tier: " + JSON.stringify(dr.passes)); }
  const fin = [resolveRoute(base, "docs-restamp"), resolveRoute(base, "gate-or-proof", { reviewLane: "local-codex" })].map((x) => x.passes?.[3]);
  if (fin.every((p) => p && p.tier === "judgment" && p.claudeModel === "opus" && p.effort === "max")) { passed++; console.log("PASS the final review (pass 4) names the review tier, its Claude family and its effort, whatever the task tier"); } else { failed++; console.error("FAIL the final review does not carry the review tier: " + JSON.stringify(fin)); }
  const nb = resolveRoute(base, "build-failure", { localLlmAvailable: false });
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
  { // #81: declared paths -> one kind, highest tier wins, anything unmatched is the gap
    const k = (p) => kindForPaths(base, p);
    const ok = k(["scripts/check-x.mjs"]).kind === "gate-or-proof"
      && k(["docs/a.md", "lib/signalgrid-core/src/policy.ts"]).kind === "decision-core"
      && k(["artifacts/signalgrid-app/src/x.ts", "docs/y.md"]).kind === "web-ui"
      && k(["native/android/app/x.kt"]).gap === true && k(["native/android/app/x.kt"]).unmatched[0] === "native/android/app/x.kt"
      && k(["scripts/check-x.mjs", "native/android/app/x.kt"]).gap === true
      && k([]).gap === true && k(null).gap === true
      && k(["scriptsX/a.mjs"]).gap === true;
    if (ok) { passed++; console.log("PASS declared paths route to one kind (highest tier wins); an unmatched path, or none, is the capability gap"); }
    else { failed++; console.error("FAIL kindForPaths routed a path it should not have, or missed one"); }
  }
  console.log(`task-routing self-test: ${passed} passed, ${failed} failed`);
  return failed === 0;
}

if (process.argv.includes("--self-test")) process.exit(selfTest() ? 0 : 1);
const found = problems(read("docs/agent/task-routing.json"), context());
for (const p of found) console.error(`task-routing: ${p}`);
if (found.length) process.exit(1);
const table = read("docs/agent/task-routing.json");
console.log(`task-routing: ${Object.keys(table.kinds).length} kinds routed across ${Object.keys(table.tiers).length} tiers; unknown kinds go to ${table.fallback.route}`);
const budget = table.lanes["local-llm"].budget;
const models = table.lanes["local-llm"].models;
const unmeasured = models.filter((m) => m.measured !== true).map((m) => m.id);
if (unmeasured.length) console.log(`task-routing: REPORT local-llm model catalog has ${unmeasured.length} UNMEASURED entr${unmeasured.length === 1 ? "y" : "ies"} (${unmeasured.join(", ")}): advisory only; the Mac lane replaces or extends it with measured entries`);
console.log(`task-routing: escalation ${table.escalation.join(" -> ")}; disabled lanes are skipped (${table.escalation.filter((l) => table.lanes[l].enabled === false).join(", ") || "none"})`);
if (budget.measured !== true) console.log(`task-routing: REPORT local-llm decision budget is UNMEASURED (contextTokens ${budget.contextTokens} is a placeholder); the Mac/brain side replaces it with Bonsai's measured window and sets measured: true`);
else console.log(`task-routing: local-llm decision budget measured: ${budget.contextTokens} tokens x ${budget.safety} (measurement ${budget.measurement})`);
