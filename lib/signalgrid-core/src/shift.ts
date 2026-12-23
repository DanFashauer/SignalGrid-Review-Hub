import type { MemoryStore } from "./store";
import { classifyFreshness, deterministicId, parseObservedInstant } from "./util";
import type { Clock } from "./util";
import {
  CoreError,
  type Connector,
  type ConnectorSyncRun,
  type NormalizedSignal,
  type ShiftContextState,
} from "./types";

export const SHIFT_FRESH_WINDOW_HOURS = 6;
export const SHIFT_STALE_WINDOW_HOURS = 24;

/**
 * A fixture labor-context summary. This is the shape a WFM connector (UKG,
 * Dayforce, ADP and their peers) would produce after the shift-context dimension
 * (`@workspace/integrations/shift-context`) graded one worker's schedule, punch
 * and site coherence — the SUMMARY of that verdict, in the core's vocabulary.
 * Here it is entirely synthetic (public-safe): no WFM is called and no schedule,
 * punch, or payroll record is read or written. Only the two AFFIRMATIVE states
 * are representable on a record — a worker the WFM has no verdict for simply has
 * no record, so evidence reads `unverified` rather than a fabricated value.
 */
export interface ShiftContextRecord {
  deviceRef: string;
  /** "confirmed" (scheduled now + on the clock + site coherent) or "misfit" (an
   *  affirmative labor mismatch). The `unverified` default is expressed by the
   *  ABSENCE of a record, never by a record that asserts it. `not_applicable` is a
   *  tenant declaration (`declareNoLaborSource`), never something a labor source reports. */
  state: Extract<ShiftContextState, "confirmed" | "misfit">;
  observedAt: string;
  sourceReference: string;
}

/**
 * Run a fixture-backed WFM shift-context sync: normalize labor-context summaries
 * into cached signals so the decision engine can weigh the labor plane alongside
 * identity, posture and custody. Read-only; no punch, schedule, or pay is touched.
 */
export function runShiftSync(
  store: MemoryStore,
  clock: Clock,
  connector: Connector,
  records: ShiftContextRecord[],
): ConnectorSyncRun {
  if (connector.mode !== "fixture") {
    throw new CoreError(
      "connector_unavailable",
      "Only fixture-mode connectors run in the public-safe core.",
      503,
    );
  }

  const startedAt = clock.now().toISOString();
  let signalsNormalized = 0;
  // A record whose subject the store does not know is SKIPPED, and a skip is
  // counted: a run that applied nothing reports "partial", not "success", and the
  // connector is "degraded", not "healthy" (eighth-round verdict-core finding,
  // 2026-09-05 — every record skipped used to read as a clean sync).
  let recordsSkipped = 0;

  for (const record of records) {
    const device = store.findDeviceByRef(connector.tenantId, record.deviceRef);
    if (!device) {
      recordsSkipped += 1;
      continue;
    }
    // connector.id is in the key; see the note in connector.ts buildSignal.
    const id = deterministicId("sig", connector.tenantId, connector.id, "device", device.id, "shift_context");
    const held = store.listSignalsForSubject(connector.tenantId, "device", device.id).find((s) => s.id === id);
    // An instant this sync can place, by the one freshness rule: legible, and not in its future.
    const ageOf = (iso: string) => classifyFreshness(iso, startedAt, SHIFT_FRESH_WINDOW_HOURS, SHIFT_STALE_WINDOW_HOURS);
    const place = (iso: string): number => (["unknown", "missing"].includes(ageOf(iso)) ? Number.NaN : parseObservedInstant(iso));
    const at = place(record.observedAt);
    const heldAt = held ? place(held.observedAt) : Number.NaN;
    // A source's own record never replaces a newer one from the same source: a replay of an old
    // confirmation must not undo what was heard since. At the same instant the stricter one stands.
    if (at < heldAt || (at === heldAt && record.state === "confirmed" && held?.value !== "confirmed")) {
      recordsSkipped += 1;
      continue;
    }
    // A labor source may report only `confirmed` or `misfit`; anything else (a forged
    // `not_applicable`, an `unverified`, a garbled value), and a confirmation whose time cannot be
    // placed, is counted as not applied, so the run reads partial. It also takes back what this
    // source confirmed before: the last thing heard about the device cannot be read, so it is
    // `unverified` until a newer record can. A misfit stands: noise never clears a mismatch.
    if (record.state !== "misfit" && (record.state !== "confirmed" || Number.isNaN(at))) {
      recordsSkipped += 1;
      if (held?.value === "confirmed") {
        store.putSignal({
          ...held,
          value: "unverified",
          observedAt: Number.isNaN(at) ? startedAt : record.observedAt,
          freshness: "fresh",
          sourceReference: record.sourceReference,
        });
      }
      continue;
    }
    // Only a misfit reaches here without a time that can be placed: it counts from this sync.
    const observedAt = Number.isNaN(at) ? startedAt : record.observedAt;
    const freshness = ageOf(observedAt);
    const signal: NormalizedSignal = {
      id,
      tenantId: connector.tenantId,
      connectorId: connector.id,
      subjectType: "device",
      subjectId: device.id,
      category: "shift_context",
      value: record.state,
      observedAt,
      freshness,
      sourceReference: record.sourceReference,
    };
    store.putSignal(signal);
    signalsNormalized += 1;
  }

  const completedAt = clock.now().toISOString();
  const run: ConnectorSyncRun = {
    id: deterministicId("sync", connector.id, startedAt),
    tenantId: connector.tenantId,
    connectorId: connector.id,
    startedAt,
    completedAt,
    status: recordsSkipped === 0 ? "success" : "partial",
    recordsProcessed: records.length - recordsSkipped,
    signalsNormalized,
    note: `WFM shift-context fixture sync: synthetic labor summaries only, read-only, no punch, schedule, or pay touched.${recordsSkipped === 0 ? "" : ` ${recordsSkipped} of ${records.length} record(s) were not applied: an unknown device, a record that could not be read, or one older than the reading already held.`}`,
  };
  store.putSyncRun(run);
  store.putConnector({ ...connector, status: recordsSkipped === 0 ? "healthy" : "degraded", lastSyncAt: completedAt });
  return run;
}

/**
 * A tenant's EXPLICIT declaration that it has no labor source (row 17c): one
 * `shift_context = not_applicable` signal per device, stamped fresh at the injected
 * clock and sourced `declaration:`, so the audit trail says it is configuration and not
 * a reading. This is the only way a deployment without a WFM connector keeps the old
 * day-one-quiet outcome. Silence is NOT a declaration: a tenant that says nothing either
 * way reads `unverified` and steps up.
 */
export function declareNoLaborSource(
  store: MemoryStore,
  clock: Clock,
  tenantId: string,
  deviceRefs: readonly string[],
): void {
  // Its own source id, NOT a posture connector's: a posture refresh retracts every signal its
  // connector no longer reports (DR-059), and a declaration is configuration, not a posture fact.
  const connectorId = `declaration:${tenantId}:shift-context-source`;
  const observedAt = clock.now().toISOString();
  for (const deviceRef of deviceRefs) {
    const device = store.findDeviceByRef(tenantId, deviceRef);
    if (!device) continue;
    const signal: NormalizedSignal = {
      id: deterministicId("sig", tenantId, connectorId, "device", device.id, "shift_context", "declared-none"),
      tenantId,
      connectorId,
      subjectType: "device",
      subjectId: device.id,
      category: "shift_context",
      value: "not_applicable",
      observedAt,
      freshness: "fresh",
      sourceReference: "declaration:shiftContextSource=none",
    };
    store.putSignal(signal);
  }
}
