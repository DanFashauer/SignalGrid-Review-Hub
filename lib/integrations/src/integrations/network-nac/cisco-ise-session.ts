// Cisco ISE session -> NetworkPostureRaw (read-only, pure, fixture-fed; no transport, no clock).
//
// Source reference: Cisco pxGrid `com.cisco.ise.session` "session" object —
// https://github.com/cisco-pxgrid/pxgrid-rest-ws/wiki/Session-Directory (linked from
// https://developer.cisco.com/docs/pxgrid/subscribe-to-session-directory-topic/). Documented fields used:
//   macAddress (uppercase colon form), state ("AUTHENTICATING" | "AUTHENTICATED" | "POSTURED" | "STARTED" |
//   "DISCONNECTED"), postureStatus ("Compliant or NonCompliant"), nasPortId, timestamp (ISO8601, "the time the
//   session record was created or updated in ISE"). pxGrid documents NO vlan field; `vlan` is read only if a
//   caller supplies it (e.g. from an MnT export) and is otherwise left out.
//
// FAIL-CLOSED: only the exact, case-sensitive `Compliant` is true and `NonCompliant` false. Pending, unknown,
// not-applicable, a trailing space, a number or any unlisted word leaves `nacCompliant` out (null downstream, which
// the evaluator grades `monitor`, never `none`). Only AUTHENTICATED / POSTURED read as authenticated; STARTED is
// NOT claimed as authenticated (the reference does not say it is), nor is DISCONNECTED read as anything.
// No endpoint id => null (refused). No timestamp is invented: a missing or non-string one stays absent, a garbled
// string passes through so the evaluator's own freshness check grades it stale.
import type { NetworkPostureRaw } from "./types";

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v : undefined);

export function normalizeIseSession(raw: unknown): NetworkPostureRaw | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const s = raw as Record<string, unknown>;
  const deviceId = str(s.macAddress)?.trim();
  if (!deviceId) return null;
  const out: NetworkPostureRaw = { deviceId };
  if (s.state === "AUTHENTICATED" || s.state === "POSTURED") out.authState = "authenticated";
  if (s.postureStatus === "Compliant") out.nacCompliant = true;
  else if (s.postureStatus === "NonCompliant") out.nacCompliant = false;
  if (typeof s.vlan === "number" ? Number.isFinite(s.vlan) : str(s.vlan) !== undefined) out.vlan = s.vlan as string | number;
  const port = str(s.nasPortId);
  if (port) out.switchPort = port;
  const ts = str(s.timestamp);
  if (ts) out.lastAuthAt = ts;
  return out;
}
