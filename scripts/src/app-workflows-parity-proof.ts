// App-workflows parity proof — the shared TS plan vectors the Swift port replays.
//
// `native/ios/EnterpriseShell/Services/AppWorkflows.swift` is a byte-faithful port of
// `lib/app-workflows` (golden rule 1), so it is checked, never edited. This proof
// generates a BOUNDED grid of plans from the TS planner — every catalog integration x
// every decision outcome x a reason-code variant, plus the confirm / step-up / single
// action-gate paths — and pins them in `native/shared/app-workflows-vectors.json`.
// The Swift XCTest replays that file; this proof keeps the file honest.
//
//   pnpm run proof:app-workflows-parity            check the committed vectors
//   pnpm run proof:app-workflows-parity -- --emit  rewrite them (alias: --write)
//
// WHAT IS GATED: regeneration is deterministic (two runs are byte-identical); the
// committed file is byte-identical to a fresh regeneration; every integration and every
// outcome is crossed; every disposition and every mode is exercised (non-vacuity both
// directions); no sensitive action is ever `auto` on any case; ids are unique.
// Inputs are fixed literals — no clock, no randomness.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  completeAppStepUp,
  gateAppAction,
  listAppIntegrations,
  planAppSession,
  type AppActionPlan,
  type AppIntegration,
  type AppPlanInput,
  type AppSessionPlan,
  type AppVertical,
} from "@workspace/app-workflows";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const VECTOR_PATH = "native/shared/app-workflows-vectors.json";
const argv = process.argv.slice(2);
const EMIT = argv.includes("--emit") || argv.includes("--write");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean): void => {
  if (ok) {
    passed += 1;
    console.log(`  ok — ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL — ${name}`);
  }
};

console.log("App-workflows parity proof — TS plans pinned for the Swift replay\n");

const OUTCOMES = ["allow", "step_up", "restrict", "deny"] as const;
const REASON_VARIANTS: Record<string, string[]> = {
  risk: ["RISK_ELEVATED", "POSTURE_UNAFFIRMED"],
  none: [],
};

type ActionRow = [key: string, disposition: string, requiresConfirmation: boolean, reason: string];
const rows = (actions: AppActionPlan[]): ActionRow[] =>
  actions.map((a) => [a.key, a.disposition, a.requiresConfirmation, a.reason]);
const planExpect = (p: AppSessionPlan) => ({ mode: p.mode, summary: p.summary, actions: rows(p.actions) });

interface Vector {
  id: string;
  why: string;
  fn: "planAppSession" | "gateAppAction" | "completeAppStepUp";
  integrationId: string;
  outcome: string;
  reasonCodes: string[];
  confirmedActionKeys: string[];
  stepUpSatisfiedActionKeys?: string[];
  actionKey?: string;
  expect: ReturnType<typeof planExpect> | { action: ActionRow | null };
}

// No catalog row has a vertical the confirmer table lacks, so one synthetic row
// carries that fallback into the Swift replay.
const catalog = listAppIntegrations();
const integrations: AppIntegration[] = [
  ...catalog,
  { ...catalog[0]!, id: "synthetic-unlisted-vertical", vertical: "unlisted" as AppVertical },
];
const build = (): Vector[] => {
const vectors: Vector[] = [];
for (const integration of integrations) {
  const sensitiveKeys = integration.actions.filter((a) => a.sensitive).map((a) => a.key);
  const input = (outcome: AppPlanInput["outcome"], reasonCodes: string[], confirmedActionKeys: string[] = []): AppPlanInput => ({
    integration,
    outcome,
    reasonCodes,
    confirmedActionKeys,
  });
  for (const outcome of OUTCOMES) {
    for (const [variant, reasonCodes] of Object.entries(REASON_VARIANTS)) {
      vectors.push({
        id: `${integration.id}/plan/${outcome}/${variant}`,
        why:
          variant === "none"
            ? `${outcome} with no reason codes exercises the per-disposition fallback reason text`
            : `${outcome} with reason codes: the first code is quoted in the held/blocked reason`,
        fn: "planAppSession",
        integrationId: integration.id,
        outcome,
        reasonCodes,
        confirmedActionKeys: [],
        expect: planExpect(planAppSession(input(outcome, reasonCodes))),
      });
    }
  }
  if (sensitiveKeys.length > 0) {
    vectors.push({
      id: `${integration.id}/plan/allow/confirmed`,
      why: "every sensitive action confirmed by a human on an allow becomes applied; nothing else changes",
      fn: "planAppSession",
      integrationId: integration.id,
      outcome: "allow",
      reasonCodes: [],
      confirmedActionKeys: sensitiveKeys,
      expect: planExpect(planAppSession(input("allow", [], sensitiveKeys))),
    });
  }
  vectors.push({
    id: `${integration.id}/stepup/complete`,
    why: "a satisfied step-up releases every held action; the plan reads as allow and says so",
    fn: "completeAppStepUp",
    integrationId: integration.id,
    outcome: "step_up",
    reasonCodes: ["RISK_ELEVATED"],
    confirmedActionKeys: [],
    expect: planExpect(completeAppStepUp(input("step_up", ["RISK_ELEVATED"]))),
  });
  const heldKeys = integration.actions.filter((a) => a.sensitive || a.gatedByStepUp).map((a) => a.key);
  if (heldKeys.length > 0) {
    for (const [label, keys, why] of [
      ["one", heldKeys.slice(0, 1), "a gesture bound to one held action releases that action and no other"],
      ["wrong", ["no.such.action"], "a key the integration does not have releases nothing"],
      ["all", heldKeys, "keys covering every held action are the same as a full release"],
    ] as const) {
      const stepUpSatisfiedActionKeys = [...keys];
      vectors.push({
        id: `${integration.id}/stepup/scoped/${label}`,
        why,
        fn: "planAppSession",
        integrationId: integration.id,
        outcome: "step_up",
        reasonCodes: ["RISK_ELEVATED"],
        confirmedActionKeys: [],
        stepUpSatisfiedActionKeys,
        expect: planExpect(planAppSession({ ...input("step_up", ["RISK_ELEVATED"]), stepUpSatisfiedActionKeys })),
      });
    }
  }
  const held = integration.actions.find((a) => a.sensitive || a.gatedByStepUp);
  const open = integration.actions.find((a) => !a.sensitive && !a.gatedByStepUp);
  for (const [label, action] of [["held", held], ["open", open]] as const) {
    if (!action) continue;
    for (const outcome of ["step_up", "restrict"] as const) {
      const got = gateAppAction(input(outcome, ["RISK_ELEVATED"]), action.key);
      vectors.push({
        id: `${integration.id}/gate/${outcome}/${label}`,
        why: `gating the single ${label === "held" ? "gated or sensitive" : "ungated low-risk"} action ${action.key} under ${outcome}`,
        fn: "gateAppAction",
        integrationId: integration.id,
        outcome,
        reasonCodes: ["RISK_ELEVATED"],
        confirmedActionKeys: [],
        actionKey: action.key,
        expect: { action: got ? (rows([got])[0] as ActionRow) : null },
      });
    }
  }
}

return vectors;
};
const vectors = build();

const integrationTable = integrations.map((i: AppIntegration) => ({
  id: i.id,
  name: i.name,
  category: i.category,
  vertical: i.vertical,
  workflowKey: i.workflowKey,
  actions: i.actions.map((a) => ({ key: a.key, label: a.label, riskTier: a.riskTier, sensitive: a.sensitive, gatedByStepUp: a.gatedByStepUp })),
}));

const document = {
  $comment:
    "Shared app-workflows vectors. The TypeScript planner (lib/app-workflows/src/index.ts) and its Swift port (native/ios/EnterpriseShell/Services/AppWorkflows.swift) must agree on EVERY case. Generated by scripts/src/app-workflows-parity-proof.ts — do not hand-edit; run `pnpm run proof:app-workflows-parity -- --emit`. A mismatch is a finding about the Swift port, never a reason to edit a vector.",
  version: 1,
  source: "lib/app-workflows/src/index.ts",
  proof: "scripts/src/app-workflows-parity-proof.ts",
  rowShape: ["key", "disposition", "requiresConfirmation", "reason"],
  requires: {
    $comment: "Non-vacuity floor, asserted by each client before the cases run.",
    minCases: vectors.length,
    outcomesPresent: [...OUTCOMES],
    modesPresent: ["proceed", "assist", "step_up", "hold", "deny"],
    dispositionsPresent: ["auto", "assist", "step_up", "blocked", "applied"],
    functionsPresent: ["planAppSession", "gateAppAction", "completeAppStepUp"],
  },
  integrations: integrationTable,
  cases: vectors,
};
const serialized = `${JSON.stringify(document, null, 2)}\n`;

// ── gates ────────────────────────────────────────────────────────────────────
const vectorFile = resolve(repoRoot, VECTOR_PATH);
if (EMIT) {
  writeFileSync(vectorFile, serialized);
  console.log(`  (emitted ${VECTOR_PATH} — ${vectors.length} cases)`);
}
let committed = "";
try {
  committed = readFileSync(vectorFile, "utf8");
} catch {
  committed = "";
}
check(`${VECTOR_PATH} is byte-identical to a fresh regeneration (re-emit with --emit if this fails)`, committed === serialized);
check("regeneration is deterministic (the whole grid built twice serialises identically)", JSON.stringify(build()) === JSON.stringify(vectors));

const ids = vectors.map((v) => v.id);
check("vector ids are unique", new Set(ids).size === ids.length);
check("every vector states WHY it exists", vectors.every((v) => v.why.length > 20));
check(`the table stays small (${vectors.length} cases, ceiling 400, floor 100)`, vectors.length >= 100 && vectors.length <= 400);
check("every catalog integration is crossed", integrations.every((i) => vectors.some((v) => v.integrationId === i.id)));
for (const o of OUTCOMES) check(`outcome "${o}" is crossed`, vectors.some((v) => v.outcome === o));
const planned = vectors.filter((v): v is Vector & { expect: ReturnType<typeof planExpect> } => "mode" in v.expect);
for (const m of document.requires.modesPresent) check(`mode "${m}" is exercised`, planned.some((v) => v.expect.mode === m));
const dispositions = new Set<string>();
for (const v of planned) for (const r of v.expect.actions) dispositions.add(r[1]);
for (const v of vectors) if ("action" in v.expect && v.expect.action) dispositions.add(v.expect.action[1]);
for (const d of document.requires.dispositionsPresent) check(`disposition "${d}" is exercised`, dispositions.has(d));
check(
  "no sensitive action is ever auto, on any case (the planner's own invariant, read back from the vectors)",
  planned.every((v) => {
    const integration = integrations.find((i) => i.id === v.integrationId)!;
    return v.expect.actions.every((r) => !(integration.actions.find((a) => a.key === r[0])!.sensitive && r[1] === "auto"));
  }),
);
check("a deny plan never releases an action (every row blocked)", planned.filter((v) => v.outcome === "deny").every((v) => v.expect.actions.every((r) => r[1] === "blocked")));
check("some gate case returns a plan row (a planner that returned null would fail)", vectors.some((v) => v.fn === "gateAppAction" && "action" in v.expect && v.expect.action !== null));

console.log(`\nfigures=vectors=${vectors.length},integrations=${integrations.length},outcomes=${OUTCOMES.length}`);
console.log(`\nsummary=${failures.length === 0 ? "pass" : "fail"} (${passed}/${passed + failures.length})`);
console.log(`App-workflows parity proof: ${passed}/${passed + failures.length} checks passed`);
if (failures.length > 0) {
  for (const f of failures) console.log(`  ✗ ${f}`);
  process.exit(1);
}
