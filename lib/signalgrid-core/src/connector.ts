import type { MemoryStore } from "./store";
import type { Clock } from "./util";
import { classifyFreshness, deterministicId, FRESH_WINDOW_HOURS, STALE_WINDOW_HOURS } from "./util";
import {
  CoreError,
  type BaselineState,
  type LocalAuthorityGrantState,
  type ManagementHealthState,
  type Connector,
  type Device,
  type ConnectorSyncRun,
  type Identity,
  type IdentityState,
  type NormalizedSignal,
  type SignalCategory,
  type SubjectType,
  type OwnerType,
  type RowReadings,
} from "./types";

/** Freshness windows (hours) applied when normalizing posture signals. */
export { FRESH_WINDOW_HOURS, STALE_WINDOW_HOURS } from "./util";

/**
 * A fixture posture record. This is the shape a read-only Microsoft
 * Entra/Intune connector would normalize from `GET /deviceManagement/
 * managedDevices` — but here it is entirely synthetic. No Graph call is made,
 * no credential is used, and nothing leaves this process.
 */
export interface FixturePostureRecord {
  deviceRef: string;
  identityRef: string;
  identityEnabled: boolean;
  managed: boolean;
  /**
   * What the source can vouch for about the PERSON, on whatever device they use. Present, it
   * replaces the stored state, and a person a refresh of this kind no longer names reads as
   * `unknown`. A source that found the account flagged says `unknown` here, not only on the
   * device it lists under that person.
   */
  identityState?: IdentityState;
  /** Who the source says owns the device. Present, it replaces the stored owner; an estate refresh must state it. */
  ownerType?: OwnerType;
  /** What other rows of the same listing say about the owner, when they disagree. A rule against one of these fires too. */
  otherOwnerTypes?: readonly OwnerType[];
  compliance: "compliant" | "non_compliant" | "unknown";
  /**
   * Optional: a source that did not read encryption (Graph's managedDevices list
   * without `isEncrypted`) leaves it ABSENT, and an absent signal evaluates as
   * "unknown" — `criticalSignalsPresent` then fails closed, so allow can never
   * fire on a fact nobody read. Never default it to true or false.
   */
  encrypted?: boolean;
  /** Optional, same rule as `encrypted`. */
  osSupported?: boolean;
  /** Last Intune sync time; drives posture freshness. */
  lastSyncAt: string | null;
  /** Each row on its own, when the source lists the device more than once. The fields above are then the strictest of them. */
  rows?: readonly PostureRow[];
  /** What each row that names this person says about them, on whatever device: enabled, not enabled, or not vouched for. */
  personRows?: readonly (boolean | "unknown")[];
  /**
   * Optional security-baseline (CIS/hardening) alignment reported by the
   * posture source against the device's assigned benchmark profile. Absent =
   * the source reported no baseline, which normalizes to "unknown" (never
   * assumed aligned).
   */
  baseline?: BaselineState;
  /**
   * Optional management-plane health rollup from the device-management-health
   * family (enrollment + check-in freshness + drift). Absent = the source
   * reported nothing, which normalizes to "unknown" — never assumed healthy.
   */
  managementHealth?: ManagementHealthState;
  /**
   * Optional local-authority grant rollup. Absent = "unverified" (day-one-quiet);
   * only an affirmative "withheld" restricts.
   */
  localAuthority?: LocalAuthorityGrantState;
  sourceReference: string;
}

/** What one row of a listing says, before the rows of one device are folded into one answer. */
export type PostureRow = Pick<FixturePostureRecord, "managed" | "compliance" | "encrypted" | "osSupported" | "lastSyncAt">;

/**
 * Run a fixture-backed connector sync. Mirrors the plan's connector-worker
 * contract: sync on a controlled interval, normalize posture signals, mark
 * freshness, and make cached signals available to the decision engine — so the
 * decision path never depends on a live Graph call.
 */
export function runFixtureSync(
  store: MemoryStore,
  clock: Clock,
  connector: Connector,
  records: FixturePostureRecord[],
): ConnectorSyncRun {
  if (connector.mode !== "fixture") {
    throw new CoreError(
      "connector_unavailable",
      "Only fixture-mode connectors run in the public-safe core.",
      503,
    );
  }
  return runPostureSync(store, clock, connector, records);
}

/**
 * Apply already-fetched posture records to the store, in either mode. The
 * records are the caller's: a fixture connector's committed dataset, or what an
 * estate deployment read from its real source BEFORE constructing the core. The
 * core performs no I/O here either way — same normalization, same freshness
 * windows, same skip-and-count rule for an unknown subject.
 */
export function runPostureSync(
  store: MemoryStore,
  clock: Clock,
  connector: Connector,
  records: FixturePostureRecord[],
): ConnectorSyncRun {

  const startedAt = clock.now().toISOString();
  const nowIso = startedAt;
  let signalsNormalized = 0;
  // A record whose subject the store does not know is SKIPPED, and a skip is
  // counted: a run that applied nothing reports "partial", not "success", and the
  // connector is "degraded", not "healthy" (eighth-round verdict-core finding,
  // 2026-09-05 — every record skipped used to read as a clean sync).
  let recordsSkipped = 0;
  // RETRACTION (DR-059). A sync after this connector's FIRST is a refresh. On a
  // refresh, a fact the source stopped reporting — or a device it stopped listing
  // — is retracted: the category is re-put with value null at this instant, which
  // every evidence reader folds to "unknown". Before this, the upsert kept the last
  // affirmative forever (a refresh with `encrypted` omitted still allowed; a device
  // dropped from the feed kept its verdict; `[]` was a healthy success). Boot has
  // no prior run and retracts nothing, so the pinned first-sync snapshots stand.
  const isRefresh = store.listSyncRuns(connector.tenantId, connector.id).length > 0;
  const emittedByDevice = new Map<string, Set<SignalCategory>>();
  const statedPeople = new Set<string>();
  let retracted = 0;

  for (const record of records) {
    const device = store.findDeviceByRef(connector.tenantId, record.deviceRef);
    const identity = store.findIdentityByRef(
      connector.tenantId,
      record.identityRef,
    );
    if (!device || !identity) {
      // A record referencing an unknown subject is skipped, not trusted.
      recordsSkipped += 1;
      continue;
    }
    if (record.ownerType !== undefined || record.rows !== undefined || device.rowReadings !== undefined) {
      const known = record.ownerType === undefined ? device : withOwner(device, record.ownerType, record.otherOwnerTypes);
      store.putDevice(withReadings(known, connector.id, record.rows === undefined ? undefined : readRows(record.rows, nowIso)));
    }
    if (record.identityState !== undefined) {
      statedPeople.add(identity.id);
    }
    if (record.identityState !== undefined || record.personRows !== undefined || identity.rowReadings !== undefined) {
      const person = { ...identity, state: record.identityState ?? identity.state };
      store.putIdentity(withReadings(person, connector.id, record.personRows === undefined ? undefined : { identityEnabled: record.personRows }));
    }

    const postureFreshness = classifyFreshness(
      record.lastSyncAt,
      nowIso,
      FRESH_WINDOW_HOURS,
      STALE_WINDOW_HOURS,
    );

    const deviceSignals: Array<{
      category: SignalCategory;
      value: NormalizedSignal["value"];
    }> = [
      { category: "device_compliance", value: record.compliance },
      { category: "device_management", value: record.managed },
    ];
    // A fact the source did not read is NOT emitted: evidence reads the absent
    // category as "unknown" and the allow path refuses on it. Emission ORDER is
    // part of the snapshot digest the migration proof pins, so the two optional
    // facts keep their original slots between management and freshness.
    if (record.encrypted !== undefined) {
      deviceSignals.push({ category: "device_encryption", value: record.encrypted });
    }
    if (record.osSupported !== undefined) {
      deviceSignals.push({ category: "os_support", value: record.osSupported });
    }
    deviceSignals.push({ category: "posture_freshness", value: postureFreshness });

    // Security-baseline (CIS/hardening) alignment, when the source reports it.
    if (record.baseline !== undefined) {
      deviceSignals.push({
        category: "security_baseline",
        value: record.baseline,
      });
    }

    // The two other launch families, when the source reports them. Absence emits
    // nothing — the evidence readers turn silence into "unknown"/"unverified",
    // never into a healthy plane or a live grant.
    if (record.managementHealth !== undefined) {
      deviceSignals.push({
        category: "device_management_health",
        value: record.managementHealth,
      });
    }
    if (record.localAuthority !== undefined) {
      deviceSignals.push({
        category: "local_authority",
        value: record.localAuthority,
      });
    }

    emittedByDevice.set(device.id, new Set(deviceSignals.map((s) => s.category)));
    for (const spec of deviceSignals) {
      store.putSignal(
        buildSignal(
          connector,
          "device",
          device.id,
          spec.category,
          spec.value,
          nowIso,
          postureFreshness,
          record.sourceReference,
        ),
      );
      signalsNormalized += 1;
    }

    store.putSignal(
      buildSignal(
        connector,
        "identity",
        identity.id,
        "identity_state",
        record.identityEnabled,
        nowIso,
        // Identity state is read live from the directory in the model, so it is
        // treated as fresh at evaluation time in the fixture.
        "fresh",
        record.sourceReference,
      ),
    );
    signalsNormalized += 1;
  }

  if (isRefresh) {
    for (const device of store.listDevices(connector.tenantId)) {
      const emitted = emittedByDevice.get(device.id) ?? new Set<SignalCategory>();
      const reported = store
        .listSignalsForSubject(connector.tenantId, "device", device.id)
        .filter((s) => s.connectorId === connector.id);
      // What its rows said goes with the facts: a device this connector does not list now keeps no reading of its own.
      if (device.rowReadings?.[connector.id] !== undefined && !emittedByDevice.has(device.id)) {
        store.putDevice(withReadings(device, connector.id, undefined));
      }
      // The owner is a reported fact too: a device this connector covers and applied no record for
      // reads as unknown. A device only another source reported on keeps its owner.
      if (reported.length > 0 && !emittedByDevice.has(device.id) && device.ownerType !== "unknown") {
        store.putDevice(withOwner(store.findDeviceByRef(connector.tenantId, device.externalRef) ?? device, "unknown"));
        retracted += 1;
      }
      const prior = reported.filter((s) => s.value !== null && !emitted.has(s.category));
      for (const s of prior) {
        store.putSignal(buildSignal(connector, "device", device.id, s.category, null, nowIso, "unknown", s.sourceReference));
        retracted += 1;
      }
    }
    // The same for people, when this run states people at all: one this connector reported before
    // and no longer names is not vouched for. (A run without records leaves no device to allow on.)
    for (const identity of statedPeople.size > 0 ? store.listIdentities(connector.tenantId) : []) {
      const covered = store
        .listSignalsForSubject(connector.tenantId, "identity", identity.id)
        .some((s) => s.connectorId === connector.id);
      if (covered && !statedPeople.has(identity.id) && identity.state === "enabled") {
        store.putIdentity({ ...identity, state: "unknown" });
        retracted += 1;
      }
    }
  }
  // A refresh that carries no records confirms nothing: it is a partial run on a
  // degraded connector, never a healthy success that re-affirms the old answers.
  const confirmedNothing = isRefresh && records.length === 0;
  const clean = recordsSkipped === 0 && !confirmedNothing;

  const completedAt = clock.now().toISOString();
  const run: ConnectorSyncRun = {
    id: deterministicId("sync", connector.id, startedAt),
    tenantId: connector.tenantId,
    connectorId: connector.id,
    startedAt,
    completedAt,
    status: clean ? "success" : "partial",
    recordsProcessed: records.length - recordsSkipped,
    signalsNormalized,
    note:
      (recordsSkipped === 0
        ? "Fixture sync: synthetic posture only, read-only, no Graph call."
        : `Fixture sync: synthetic posture only, read-only, no Graph call. ${recordsSkipped} of ${records.length} record(s) named a device or identity this tenant does not hold and were skipped.`) +
      (confirmedNothing ? " The refresh carried no records: nothing was confirmed." : "") +
      (retracted > 0 ? ` ${retracted} previously reported fact(s) the source no longer reports were retracted to unknown.` : ""),
  };
  store.putSyncRun(run);

  store.putConnector({
    ...connector,
    status: clean ? "healthy" : "degraded",
    lastSyncAt: completedAt,
  });

  return run;
}

/** The owner as read now, beside it what other rows say. When it, or one of those rows, cannot be read, the last ones stay beside it too, so a rule against them still fires. */
function withOwner(device: Device, read: OwnerType, others: readonly OwnerType[] = []): Device {
  const { otherOwnerTypes = [], ...rest } = device;
  const last = [read, ...others].includes("unknown") ? [device.ownerType, ...otherOwnerTypes] : [];
  const beside = [...new Set([...others, ...last])].filter((owner) => owner !== read).sort();
  return { ...rest, ownerType: read, ...(beside.length > 0 ? { otherOwnerTypes: beside } : {}) };
}

/** The same device or person with what this connector's rows say replaced, or ended; what another connector's rows say stays. */
function withReadings<T extends Pick<Device, "rowReadings"> | Pick<Identity, "rowReadings">>(subject: T, connectorId: string, said: NonNullable<T["rowReadings"]>[string] | undefined): T {
  const { rowReadings = {}, ...rest } = subject;
  const { [connectorId]: _own, ...others } = rowReadings;
  const all = said === undefined ? others : { ...others, [connectorId]: said };
  return { ...rest, ...(Object.keys(all).length === 0 ? {} : { rowReadings: all }) } as T;
}

/** Every value the rows name, per fact. A fact a row does not state is "unknown", as it is for a device listed once. */
function readRows(rows: readonly PostureRow[], nowIso: string): RowReadings {
  return {
    deviceManaged: rows.map((row) => row.managed),
    deviceCompliance: rows.map((row) => row.compliance),
    deviceEncrypted: rows.map((row) => row.encrypted ?? "unknown"),
    osSupported: rows.map((row) => row.osSupported ?? "unknown"),
    postureFreshness: rows.map((row) => classifyFreshness(row.lastSyncAt, nowIso, FRESH_WINDOW_HOURS, STALE_WINDOW_HOURS)),
  };
}

function buildSignal(
  connector: Connector,
  subjectType: SubjectType,
  subjectId: string,
  category: SignalCategory,
  value: NormalizedSignal["value"],
  observedAt: string,
  freshness: NormalizedSignal["freshness"],
  sourceReference: string,
): NormalizedSignal {
  return {
    id: deterministicId(
      "sig",
      connector.tenantId,
      // The connector id is PART OF THE KEY, and that is the whole point.
      // Without it, two connectors reporting the same category for the same
      // device mint the SAME id, and `store.putSignal` overwrites in place with
      // no freshness comparison — so a second source carrying an OLDER reading
      // silently erased a newer one and the outcome flipped deny -> allow.
      // Per-connector rows now coexist, which lets `groupLatest` in evidence.ts
      // do the greatest-observedAt arbitration it was always written to do.
      connector.id,
      subjectType,
      subjectId,
      category,
    ),
    tenantId: connector.tenantId,
    connectorId: connector.id,
    subjectType,
    subjectId,
    category,
    value,
    observedAt,
    freshness,
    sourceReference,
  };
}
