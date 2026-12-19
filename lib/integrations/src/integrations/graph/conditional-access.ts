// Entra sign-in Conditional Access outcome -> verdict (read-only, pure, fixture-fed; no transport, URL or new
// Graph permission). Field names are Microsoft Graph v1.0 (Microsoft Learn: signIn, appliedConditionalAccessPolicy):
//   signIn.conditionalAccessStatus: success | failure | notApplied | unknownFutureValue
//   appliedConditionalAccessPolicy.result: success | failure | notApplied | notEnabled | unknown | unknownFutureValue
//     | reportOnlySuccess | reportOnlyFailure | reportOnlyNotApplied | reportOnlyInterrupted
//   appliedConditionalAccessPolicy.enforcedGrantControls (string collection), signIn.createdDateTime,
//   signIn.deviceDetail.deviceId. v1.0 has no authenticationRequirement / authentication-strength field (beta only),
//   so neither is read.
//
// FAIL-CLOSED: an unlisted status or result, a missing/unparseable/offset-less createdDateTime, or policies that are
// not an array make the read `malformed` (step_up, never none). Report-only results are tallied apart and are never
// enforcement. Strength is affirmed only by an ENFORCED-success policy naming an exact grant control below.
import { deriveFreshness, parseSightingInstant } from "../../utils/freshness";
import { posedBound } from "../../utils/posed-bound";

export type ConditionalAccessStatus = "success" | "failure" | "not_applied" | "unknown";
export type ConditionalAccessAction = "none" | "step_up" | "restrict";
export type ConditionalAccessReasonCode =
  | "CA_SATISFIED" | "CA_FAILURE" | "CA_NOT_APPLIED" | "CA_UNKNOWN" | "CA_MALFORMED" | "CA_STALE" | "CA_STRENGTH_UNAFFIRMED";

export interface ConditionalAccessSignal {
  sourceSystem: "microsoft-graph";
  signInId: string | null;
  userId: string | null;
  deviceId: string | null;
  /** signIn.createdDateTime verbatim, or null when absent / not a string. */
  observedAt: string | null;
  status: ConditionalAccessStatus;
  enforcedSuccessCount: number;
  enforcedFailureCount: number;
  /** reportOnly* results: counted, never enforcement. */
  reportOnlyCount: number;
  strength: "affirmed" | "unknown";
  integrity: "intact" | "malformed";
}

export interface ConditionalAccessVerdict {
  recommendedAction: ConditionalAccessAction;
  reasonCode: ConditionalAccessReasonCode;
}

const STATUSES: Record<string, ConditionalAccessStatus> = {
  success: "success", failure: "failure", notApplied: "not_applied", unknownFutureValue: "unknown",
};
const ENFORCED_RESULTS = new Set(["success", "failure", "notApplied", "notEnabled", "unknown", "unknownFutureValue"]);
const REPORT_ONLY_RESULTS = new Set(["reportOnlySuccess", "reportOnlyFailure", "reportOnlyNotApplied", "reportOnlyInterrupted"]);
/** Exact enforcedGrantControls strings that affirm strength (Learn's own example). Anything else stays unknown. */
const STRENGTH_CONTROLS: ReadonlySet<string> = new Set(["Require multifactor authentication"]);

const DEFAULT_MAX_AGE_MS = 15 * 60 * 1000;
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

export function normalizeSignInConditionalAccess(raw: unknown): ConditionalAccessSignal {
  const s = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  const dd = s && typeof s.deviceDetail === "object" && s.deviceDetail !== null ? (s.deviceDetail as Record<string, unknown>) : null;
  let malformed = s === null;
  const observedAt = s ? str(s.createdDateTime) : null;
  if (observedAt === null || Number.isNaN(parseSightingInstant(observedAt))) malformed = true;
  const rawStatus = s?.conditionalAccessStatus;
  const listed = typeof rawStatus === "string" && Object.hasOwn(STATUSES, rawStatus) ? STATUSES[rawStatus] : undefined;
  if (listed === undefined) malformed = true;
  let status: ConditionalAccessStatus = listed ?? "unknown";
  let enforcedSuccessCount = 0, enforcedFailureCount = 0, reportOnlyCount = 0, affirmed = false;
  const policies = s?.appliedConditionalAccessPolicies;
  if (!Array.isArray(policies)) malformed = true;
  else for (const p of policies) {
    const pr = typeof p === "object" && p !== null && !Array.isArray(p) ? (p as Record<string, unknown>) : null;
    const result = pr?.result;
    if (typeof result !== "string" || (!ENFORCED_RESULTS.has(result) && !REPORT_ONLY_RESULTS.has(result))) { malformed = true; continue; }
    if (REPORT_ONLY_RESULTS.has(result)) { reportOnlyCount += 1; continue; }
    if (result === "failure") enforcedFailureCount += 1;
    if (result !== "success") continue;
    enforcedSuccessCount += 1;
    const grants = pr?.enforcedGrantControls;
    if (!Array.isArray(grants)) { malformed = true; continue; }
    if (grants.some((g) => typeof g === "string" && STRENGTH_CONTROLS.has(g))) affirmed = true;
  }
  // An enforced policy that failed outranks an aggregate that says otherwise (raise, never lower).
  if (enforcedFailureCount > 0) status = "failure";
  return {
    sourceSystem: "microsoft-graph",
    signInId: s ? str(s.id) : null,
    userId: s ? str(s.userId) : null,
    deviceId: dd ? str(dd.deviceId) : null,
    observedAt,
    status,
    enforcedSuccessCount,
    enforcedFailureCount,
    reportOnlyCount,
    strength: affirmed && status === "success" ? "affirmed" : "unknown",
    integrity: malformed ? "malformed" : "intact",
  };
}

/** Pure; the clock is posed by the caller. A failure restricts whatever else is wrong with the read. */
export function evaluateConditionalAccess(
  signal: ConditionalAccessSignal,
  nowMs: number,
  options: { maxAgeMs?: number } = {},
): ConditionalAccessVerdict {
  const v = (recommendedAction: ConditionalAccessAction, reasonCode: ConditionalAccessReasonCode): ConditionalAccessVerdict => ({ recommendedAction, reasonCode });
  if (signal.status === "failure") return v("restrict", "CA_FAILURE");
  if (signal.integrity === "malformed") return v("step_up", "CA_MALFORMED");
  if (signal.status === "not_applied") return v("step_up", "CA_NOT_APPLIED");
  if (signal.status === "unknown") return v("step_up", "CA_UNKNOWN");
  if (deriveFreshness(signal.observedAt, nowMs, posedBound(options.maxAgeMs, DEFAULT_MAX_AGE_MS)) !== "fresh") return v("step_up", "CA_STALE");
  if (signal.strength !== "affirmed") return v("step_up", "CA_STRENGTH_UNAFFIRMED");
  return v("none", "CA_SATISFIED");
}
