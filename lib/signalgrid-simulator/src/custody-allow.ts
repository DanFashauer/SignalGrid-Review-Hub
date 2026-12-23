// Custody-allow (DR-066): the third guard AROUND the engine.
//
// The engine clears an unauthorized removal when ANY signal carries `active: true`, so
// a session on another device, or one that names no device, turned an unclaimed lift
// into an allow. The engine is not edited: `DecisionEngine.swift` is its byte-faithful
// port (golden rule 1). The Swift twin is `CustodyAllow.swift`; both replay
// `native/shared/custody-allow-vectors.json`.
//
// THE RULE: every `dock.device_undocked` must be claimed by another signal that says
// `active: true` and names the same `deviceRef`. If one is not, the decision becomes
// what the engine gives an unclaimed undock: no allow, CUSTODY_EXCEPTION, and its three
// outcomes. A `deviceRef` counts only when it is text made of visible ASCII characters, so
// both twins read it alike and nothing invisible can match. Subjects are never compared,
// and nothing the engine returned is weakened. No clock, no randomness.

import { createAuditEvidence } from "./audit";
import {
  getSimulatorScenario,
  runScenario as runEngineScenario,
} from "./decisionEngine";
import { routeDecision } from "./routing";
import type {
  DecisionOutcome,
  SignalGridDecision,
  SignalGridSignal,
  SimulatorRunResult,
  SimulatorScenario,
} from "./types";

/** The bare engine, without this guard. For proofs only: its allow is not the product's answer. */
export { runEngineScenario };

type CustodySignal = Pick<SignalGridSignal, "type" | "attributes">;

const STRICTER_THAN_CUSTODY: DecisionOutcome[] = ["deny", "restrict", "step_up"];
const CUSTODY_OUTCOMES: DecisionOutcome[] = ["alert_operator", "create_ticket", "route_to_owner"];
/** The engine reports these only together with the allow this guard takes away. */
const TRUST_REASONS = ["APPLE_DECLARED_STATE_TRUSTED", "IDENTITY_AND_POSTURE_TRUSTED"];

export function hasUnclaimedRemoval(signals: readonly CustodySignal[]): boolean {
  const isUndock = (signal: CustodySignal) => signal.type === "dock.device_undocked";
  return signals.filter(isUndock).some((undock) => {
    const device = undock.attributes?.["deviceRef"];
    if (typeof device !== "string" || !/^[!-~]+$/.test(device)) return true;
    // An undock cannot vouch for itself or for another undock.
    return !signals.some(
      (signal) =>
        !isUndock(signal) &&
        signal.attributes?.["active"] === true &&
        signal.attributes["deviceRef"] === device,
    );
  });
}

export function guardCustody(
  signals: readonly CustodySignal[],
  decision: SignalGridDecision,
): SignalGridDecision {
  if (!hasUnclaimedRemoval(signals)) return decision;

  const kept = decision.outcomes.filter((o) => o !== "allow" && !CUSTODY_OUTCOMES.includes(o));
  const outcomes = [
    ...kept.filter((o) => STRICTER_THAN_CUSTODY.includes(o)),
    ...CUSTODY_OUTCOMES,
    ...kept.filter((o) => !STRICTER_THAN_CUSTODY.includes(o)),
  ];

  const reasonCodes = decision.reasonCodes.filter((code) => !TRUST_REASONS.includes(code));
  const allowRestedOnTrust = reasonCodes.length < decision.reasonCodes.length;
  if (!reasonCodes.includes("CUSTODY_EXCEPTION")) reasonCodes.push("CUSTODY_EXCEPTION");
  if (decision.outcomes.includes("allow") && !allowRestedOnTrust) {
    reasonCodes.push("ALLOW_REMOVED_DUE_TO_CUSTODY_FAILURE");
  }

  return {
    ...decision,
    outcomes,
    primaryOutcome: outcomes[0]!,
    reasonCodes,
    explanation: STRICTER_THAN_CUSTODY.includes(outcomes[0]!)
      ? decision.explanation
      : `Operational exception routed with reason codes: ${reasonCodes.join(", ")}.`,
  };
}

/** Run a scenario through the engine and this guard. `index.ts` exports it as `runScenario`. */
export function runScenario(scenario: SimulatorScenario): SimulatorRunResult {
  const engine = runEngineScenario(scenario);
  const decision = guardCustody(engine.normalizedSignals, engine.decision);
  if (decision === engine.decision) return engine;

  const routedActions = routeDecision(scenario, decision.outcomes);
  return {
    ...engine,
    decision,
    routedActions,
    auditEvidence: createAuditEvidence(scenario, decision, routedActions),
    status:
      scenario.expectedOutcomes.length > 0 &&
      scenario.expectedOutcomes.every((outcome) => decision.outcomes.includes(outcome))
        ? "PASS"
        : "FAIL",
  };
}

export function runSimulatorScenario(scenarioId: string): SimulatorRunResult {
  const scenario = getSimulatorScenario(scenarioId);
  if (!scenario) throw new Error(`Unknown simulator scenario: ${scenarioId}`);
  return runScenario(scenario);
}
