import { UNIFIED_ACTIONS, type SignalKind, type UnifiedAction, type UnifiedPosture } from "./types";
import { rankOf } from "./compose";

/** The four answers a host app shows. */
export type GateOutcome = "allow" | "step_up" | "restrict" | "deny";

export interface GateOutcomeResult {
  outcome: GateOutcome;
  reasons: string[];
}

// Total over the ladder by construction: the Record type makes a new UnifiedAction a compile error here.
// none/monitor are "allow IF observed" — gateOutcome downgrades them when nothing/not enough was seen.
const OUTCOME_BY_ACTION: Record<UnifiedAction, GateOutcome> = {
  none: "allow",
  monitor: "allow",
  patch: "step_up",
  locate: "step_up",
  step_up: "step_up",
  alert: "step_up",
  restrict: "restrict",
  escalate: "deny",
};

/**
 * Map a composed posture to allow / step_up / restrict / deny. Fail closed: no observation is never
 * `allow` — zero signals, or a required kind that never reported, is `step_up`; an action off the
 * ladder is `deny`. `composeDeviceRisk` keeps its own contract (ok/none when empty); this is the mapping.
 */
export function gateOutcome(
  posture: UnifiedPosture,
  opts: { requiredKinds: readonly SignalKind[] },
): GateOutcomeResult {
  // The worst of strongestAction and every driver, ranked through the guard (a hand-built posture can disagree with itself).
  const actions: string[] = [posture.strongestAction, ...posture.drivers.map((d) => d.action)];
  const worst = actions.reduce((a, b) => (rankOf(b) > rankOf(a) ? b : a));
  if (!Object.prototype.hasOwnProperty.call(OUTCOME_BY_ACTION, worst) || rankOf(worst) >= UNIFIED_ACTIONS.length) {
    return { outcome: "deny", reasons: [`action "${worst}" is not on the ladder`] };
  }
  const outcome = OUTCOME_BY_ACTION[worst as UnifiedAction];
  if (outcome !== "allow") return { outcome, reasons: [`strongest action ${worst}`] };

  if (posture.signalCount === 0 || posture.drivers.length === 0) {
    return { outcome: "step_up", reasons: ["no signals observed"] };
  }
  const seen = new Set<string>(posture.drivers.map((d) => d.kind));
  const missing = opts.requiredKinds.filter((k) => !seen.has(k));
  if (missing.length > 0) return { outcome: "step_up", reasons: missing.map((k) => `required kind ${k} not observed`) };
  return { outcome: "allow", reasons: [`strongest action ${worst}`] };
}
