// Consistent access (#260, parent #246): each tool's own answer beside SignalGrid's one answer.
//
// Intune, Entra Conditional Access and the NAC each answer "may this device/user in?" by
// themselves, and they disagree. compareAccess lays the three answers side by side and adds
// the composed SignalGrid answer, which requires all three dimensions: a source that is
// missing, stale or unreadable can never make the composed answer `allow`.
//
// Pure and deterministic: no clock, no I/O. Callers evaluate CA and NAC (with a posed clock)
// before calling, and pass each source as null when it has no record for the subject.
import type { GraphPostureSignal, ConditionalAccessSignal, ConditionalAccessVerdict } from "@workspace/integrations/graph";
import type { NormalizedNetworkSignal, NetworkVerdict } from "@workspace/integrations/network-nac";
import { composeDeviceRisk } from "./compose";
import { fromConditionalAccess, fromDevicePosture, fromNetwork } from "./adapters";
import { gateOutcome, type GateOutcome } from "./gate-outcome";
import type { ComposableSignal, SignalKind } from "./types";

export type ToolAnswer = "allow" | "block" | "no_answer";

export interface AccessSubject {
  deviceId: string;
  userId: string;
  intune: GraphPostureSignal | null;
  ca: { signal: ConditionalAccessSignal; verdict: ConditionalAccessVerdict } | null;
  nac: { signal: NormalizedNetworkSignal; verdict: NetworkVerdict } | null;
}

export interface AccessComparisonRow {
  deviceId: string;
  userId: string;
  intune: ToolAnswer;
  ca: ToolAnswer;
  nac: ToolAnswer;
  /** True unless all three answers are equal; no_answer counts as different from allow and block. */
  disagree: boolean;
  signalgrid: GateOutcome;
  reasons: string[];
}

export const CONSISTENT_ACCESS_REQUIRED_KINDS: readonly SignalKind[] = ["device_posture", "conditional_access", "network"];

export function intuneAnswer(s: GraphPostureSignal | null): ToolAnswer {
  if (!s || typeof s !== "object") return "no_answer";
  if (s.deviceComplianceState === "compliant" && s.deviceManagementState === "managed") return "allow";
  if (s.deviceComplianceState === "non_compliant" || s.deviceManagementState === "unmanaged") return "block";
  return "no_answer";
}

export function caAnswer(s: ConditionalAccessSignal | null): ToolAnswer {
  if (!s || typeof s !== "object") return "no_answer";
  if (s.status === "success") return "allow";
  if (s.status === "failure") return "block";
  return "no_answer";
}

export function nacAnswer(s: NormalizedNetworkSignal | null): ToolAnswer {
  if (!s || typeof s !== "object") return "no_answer";
  if (s.authState === "authenticated" && s.nacCompliant === true) return "allow";
  if (s.authState === "quarantined" || s.authState === "unauthenticated" || s.nacCompliant === false) return "block";
  return "no_answer";
}

export function compareAccess(subjects: readonly AccessSubject[]): AccessComparisonRow[] {
  const rows = (Array.isArray(subjects) ? subjects : []).map((sub): AccessComparisonRow => {
    // A non-object row is not a subject: report it as unanswerable and deny, without taking the
    // rest of the report down with it.
    if (!sub || typeof sub !== "object") {
      return { deviceId: "", userId: "", intune: "no_answer", ca: "no_answer", nac: "no_answer", disagree: false, signalgrid: "deny", reasons: ["subject is not an object"] };
    }
    const intune = intuneAnswer(sub.intune);
    const ca = caAnswer(sub.ca?.signal ?? null);
    const nac = nacAnswer(sub.nac?.signal ?? null);
    const signals: ComposableSignal[] = [];
    if (sub.intune) signals.push(fromDevicePosture(sub.intune));
    if (sub.ca) signals.push(fromConditionalAccess(sub.ca.verdict));
    if (sub.nac) signals.push(fromNetwork(sub.nac.verdict));
    const posture = composeDeviceRisk(signals);
    const gate = gateOutcome(posture, { requiredKinds: CONSISTENT_ACCESS_REQUIRED_KINDS });
    return {
      deviceId: String(sub.deviceId),
      userId: String(sub.userId),
      intune,
      ca,
      nac,
      disagree: !(intune === ca && ca === nac),
      signalgrid: gate.outcome,
      // The drivers' own reason codes, most severe first, then the gate's (e.g. a required kind not observed).
      reasons: [...posture.drivers.map((d) => d.reason), ...gate.reasons],
    };
  });
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return rows.sort((a, b) => cmp(a.deviceId, b.deviceId) || cmp(a.userId, b.userId));
}
