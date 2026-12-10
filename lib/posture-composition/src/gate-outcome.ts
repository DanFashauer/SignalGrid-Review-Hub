import { SIGNAL_KINDS, type SignalKind, type UnifiedAction, type UnifiedPosture } from "./types";
import { rankOf } from "./compose";

/** The four answers a host app shows. */
export type GateOutcome = "allow" | "step_up" | "restrict" | "deny";

export interface GateOutcomeResult {
  outcome: GateOutcome;
  reasons: string[];
}

// Total over the ladder by construction: the Record type makes a new UnifiedAction a compile error here.
// Only `none` is allow (and only when every required kind was observed). `monitor` is step_up: across the
// connector catalogue `monitor` is how "unknown / not observed" is reported (NOT_SCANNED, NOT_REPORTING,
// NO_LOCATION, NETWORK_STATE_UNKNOWN, REACHABILITY_UNKNOWN, NOT_COVERED, *_FEED_UNOBSERVED) — a blind spot,
// not a clean bill. Stricter than benign advisories need; that is the side golden rule 2 wants.
const OUTCOME_BY_ACTION: Record<UnifiedAction, GateOutcome> = {
  none: "allow",
  monitor: "step_up",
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
  // Never throw on a malformed input. Missing/empty declarations or drivers are step_up; a driver that is
  // null, or whose action is missing or off the ladder, is deny.
  const drivers: unknown[] = Array.isArray(posture?.drivers) ? posture.drivers : [];
  const canon = (reasons: string[]): string[] => [...new Set(reasons)].sort();
  const onLadder = (a: unknown): a is UnifiedAction =>
    typeof a === "string" && Object.prototype.hasOwnProperty.call(OUTCOME_BY_ACTION, a);
  // Only a missing posture.strongestAction may be skipped; EVERY driver's action is judged (undefined/null = off-ladder).
  const actions: unknown[] = drivers.map((d) => (d as { action?: unknown } | null)?.action);
  if (posture?.strongestAction !== undefined) actions.push(posture.strongestAction);
  const bad = actions.find((a) => !onLadder(a));
  if (actions.some((a) => !onLadder(a))) return { outcome: "deny", reasons: [`action "${String(bad)}" is not on the ladder`] };
  // Worst of strongestAction and every driver, ranked through the guard (a hand-built posture can disagree with itself).
  const worst = (actions as UnifiedAction[]).reduce<UnifiedAction | undefined>((a, b) => (a === undefined || rankOf(b) > rankOf(a) ? b : a), undefined);
  const outcome = worst === undefined ? "step_up" : OUTCOME_BY_ACTION[worst];
  if (outcome !== "allow") return { outcome, reasons: [worst === undefined ? "no signals observed" : `strongest action ${worst}`] };

  const required = Array.isArray(opts?.requiredKinds) ? opts.requiredKinds : [];
  if (required.length === 0) return { outcome: "step_up", reasons: ["no required kinds declared"] };
  if (posture.signalCount === 0 || drivers.length === 0) return { outcome: "step_up", reasons: ["no signals observed"] };
  // Only a real kind on a real, on-ladder driver counts as observed; an unknown required kind can never be satisfied.
  const kinds: readonly string[] = SIGNAL_KINDS;
  const seen = new Set<string>(drivers.map((d) => (d as { kind: string }).kind).filter((k) => kinds.includes(k)));
  const missing = required.filter((k) => !kinds.includes(k as string) || !seen.has(k));
  if (missing.length > 0) return { outcome: "step_up", reasons: canon(missing.map((k) => `required kind ${String(k)} not observed`)) };
  return { outcome: "allow", reasons: [`strongest action ${worst}`] };
}
