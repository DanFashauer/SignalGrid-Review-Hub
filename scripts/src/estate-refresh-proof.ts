// Proof: the estate posture REFRESH loop re-decides, and it fails closed.
//
// `SignalGridCore.fromEstate()` reads posture ONCE, at boot. A deployment whose
// answers are pinned to the moment it started is the unearned affirmative on a
// clock: the device that fell out of compliance an hour ago still gets the verdict
// it earned at boot. The refresh is the other half — and the half that can go wrong
// quietly, because a loop that silently stopped applying anything looks exactly like
// an estate that stopped changing.
//
// Claims:
//   1. A refresh re-runs the SAME sync: one ConnectorSyncRun per pass, recorded on
//      the connector, and the verdicts move with the new posture.
//   2. The skip-and-count rule is unchanged. A refresh carrying a record for a
//      subject this tenant does not hold SKIPS it, COUNTS it, reports `partial`
//      (never `success`), and leaves the connector `degraded` (never `healthy`).
//   3. A refresh can only tighten on absence. Posture that goes from compliant to
//      unknown moves the verdict away from allow; the reverse needs a real
//      affirmative from the source. A run that carries NO records confirms nothing:
//      partial, degraded, every prior fact retracted (DR-059). A refresh that omits
//      a fact retracts that fact, and a posture never refreshed AGES at decision time.
//   4. Never in demo mode: `refreshEstatePosture` refuses (403) on a demo core,
//      which holds no estate connector.
//   5. Deterministic: the core reads no wall time. Two cores stepped through the
//      same clock and the same refreshes mint the same sync-run ids and the same
//      verdicts.
//   6. Custody (badge/dock) events reach an estate core after boot through
//      `refreshEstateCustody`: a removed badge restricts, a forced removal denies,
//      a stale read never allows, an estate with no custody connector (and a demo
//      core) refuses (403), and two runs on one clock mint the same decision ids.
//   7. Encryption, OS support, jailbreak state and user risk mapped from a Graph signal move the verdict both ways:
//      losing either, or no longer reading it, ends allow; reading it again restores it.
//   8. Manual sync never claims a fresh read on a live posture connector: it
//      refuses without writes, while fixture sync and estate refresh still work.
//   9. A read that failed leaves the connector degraded with its last real read
//      time, adds no sync run, and is told once per outage in the audit chain.
//
// --self-test plants the loosening claim 3 exists to catch: a refresh that reads an
// unknown compliance state as compliant.
import {
  CoreError,
  SHARED_DEVICE_RULES_V1,
  SHARED_DEVICE_RULES_V5,
  SignalGridCore,
  type Clock,
  type DockCustodyRecord,
  type EstateSpec,
  type EstateSubject,
  type FixturePostureRecord,
} from "@workspace/signalgrid-core";
import { parseMinimumOsVersions, toEstateSubjects, type GraphPostureSignal } from "@workspace/integrations/graph";

const SELF_TEST = process.argv.includes("--self-test");
let checks = 0;
let failed = 0;
function ok(name: string, cond: boolean, detail = ""): void {
  checks += 1;
  if (cond) {
    console.log(`  ok — ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL — ${name}${detail ? `: ${detail}` : ""}`);
  }
}

const OWNER = "estate-refresh-owner-token-0123456789";
const OPERATOR = "estate-refresh-operator-token-0123456789";
const START_MS = Date.parse("2026-06-16T12:00:00.000Z");

/**
 * A STEPPING clock, and it is the whole point of the boundary rule: wall time is read
 * by the caller (a server-side interval), never inside the core. Handing the core a
 * clock the proof advances by hand is only possible because the core reads nothing
 * else — swap this for `new Date()` and the deployment behaves identically.
 */
function steppingClock(): Clock & { advanceMinutes: (n: number) => void } {
  let ms = START_MS;
  return {
    now: () => new Date(ms),
    advanceMinutes: (n: number) => {
      ms += n * 60_000;
    },
  };
}

function subject(ref: string, posture: Partial<EstateSubject["posture"]> = {}): EstateSubject {
  return {
    identity: { externalRef: `user-${ref}`, displayName: ref, state: "enabled", assignedRole: "unassigned" },
    device: {
      externalRef: `dev-${ref}`,
      name: ref,
      osPlatform: "ios",
      osVersion: "18.0",
      ownerType: "corporate",
      managementAgent: "intune",
    },
    posture: {
      identityEnabled: true,
      managed: true,
      compliance: "compliant",
      encrypted: true,
      osSupported: true,
      lastSyncAt: new Date(START_MS - 60_000).toISOString(),
      sourceReference: `estate:managedDevices#${ref}`,
      ...posture,
    },
  };
}

function record(s: EstateSubject, posture: Partial<EstateSubject["posture"]> = {}) {
  return {
    ownerType: s.device.ownerType,
    deviceRef: s.device.externalRef,
    identityRef: s.identity.externalRef,
    identityState: s.identity.state,
    ...s.posture,
    ...posture,
  };
}

function spec(subjects: EstateSubject[]): EstateSpec {
  return {
    tenant: { id: "tenant_refresh-estate", slug: "refresh-estate", name: "Refresh estate" },
    principals: [
      { role: "owner", token: OWNER, subjectId: "user_refresh_owner" },
      { role: "operator", token: OPERATOR, subjectId: "user_refresh_operator" },
    ],
    connector: {
      mode: "fixture",
      sourceDescription: "the proof's synthetic estate read",
      permissionScope: "DeviceManagementManagedDevices.Read.All (read-only)",
      credentialRef: "fixture:no-credential",
    },
    subjects,
    shiftContextSource: "none",
  };
}

/** Self-test mutation: the refresh reads an unknown compliance state as compliant. */
function plant<T extends FixturePostureRecord>(records: T[]): T[] {
  if (!SELF_TEST) return records;
  return records.map((r) => (r.compliance === "unknown" ? { ...r, compliance: "compliant" as const } : r));
}

function main(): void {
  const clock = steppingClock();
  const healthy = subject("healthy");
  const core = SignalGridCore.fromEstate(clock, spec([healthy]));
  const connectorId = core.listConnectors(OWNER)[0]!.id;

  // A cached replay is not a source read. Advance the clock so a false success
  // cannot hide behind the boot read's timestamp, and snapshot values, not refs.
  const liveClock = steppingClock();
  const liveSpec = spec([healthy]);
  liveSpec.connector.mode = "live";
  const liveCore = SignalGridCore.fromEstate(liveClock, liveSpec);
  const liveId = liveCore.listConnectors(OWNER)[0]!.id;
  liveClock.advanceMinutes(180);
  const beforeConnector = JSON.stringify(liveCore.listConnectors(OWNER));
  const beforeRuns = JSON.stringify(liveCore.listSyncRuns(OWNER, liveId));
  const beforeSignals = JSON.stringify(liveCore.signalFreshnessInventory());
  const beforeAudit = JSON.stringify(liveCore.listAudit(OWNER));
  const syncError = (token: string, id: string): CoreError | undefined => {
    try {
      liveCore.syncConnector(token, id);
    } catch (err) {
      if (err instanceof CoreError) return err;
      throw err;
    }
    return undefined;
  };
  const liveError = syncError(OWNER, liveId);
  ok("manual sync on a live connector refuses with connector_unavailable (503)",
    liveError?.code === "connector_unavailable" && liveError.status === 503);
  ok("the refusal explains that manual sync does not read the source and names the timed refresh",
    liveError?.message === "A manual sync does not read the source. A live connector is read by the timed refresh.");
  ok("a refused manual sync leaves every sync run unchanged",
    JSON.stringify(liveCore.listSyncRuns(OWNER, liveId)) === beforeRuns);
  ok("a refused manual sync preserves connector status and lastSyncAt",
    JSON.stringify(liveCore.listConnectors(OWNER)) === beforeConnector);
  ok("a refused manual sync leaves signal freshness unchanged",
    JSON.stringify(liveCore.signalFreshnessInventory()) === beforeSignals);
  ok("a refused manual sync writes no audit event",
    JSON.stringify(liveCore.listAudit(OWNER)) === beforeAudit);
  const unsigned = syncError("", liveId);
  ok("manual sync authenticates before revealing a live connector (401)",
    unsigned?.code === "unauthorized" && unsigned.status === 401);
  const forbidden = syncError(OPERATOR, liveId);
  const forbiddenMissing = syncError(OPERATOR, "connector-not-held");
  ok("manual sync checks permission before revealing mode or existence (403)",
    forbidden?.code === "forbidden" && forbidden.status === 403 &&
      forbiddenMissing?.code === "forbidden" && forbiddenMissing.status === 403);
  const missing = syncError(OWNER, "connector-not-held");
  ok("an authorized manual sync of an unknown connector still returns not_found (404)",
    missing?.code === "not_found" && missing.status === 404);
  liveClock.advanceMinutes(5);
  const liveRefresh = liveCore.refreshEstatePosture([
    record(healthy, { compliance: "non_compliant", lastSyncAt: liveClock.now().toISOString() }),
  ]);
  ok("a timed live refresh after refusal still succeeds, applies signals and records one new run",
    liveRefresh.status === "success" && liveRefresh.recordsProcessed === 1 && liveRefresh.signalsNormalized > 0 &&
      liveCore.listSyncRuns(OWNER, liveId).length === 2);
  ok("only the real refresh moves the live connector's lastSyncAt to now",
    liveCore.listConnectors(OWNER)[0]!.lastSyncAt === liveClock.now().toISOString());
  ok("the live refresh applies the newly read non-compliant posture to decisions",
    liveCore.evaluate(OPERATOR, {
      identityRef: healthy.identity.externalRef,
      deviceRef: healthy.device.externalRef,
      workflowKey: "shared-device-session",
    }).outcome !== "allow");
  liveClock.advanceMinutes(5);
  const laterError = syncError(OWNER, liveId);
  ok("manual sync still refuses after a real refresh and cannot advance its time or add a run",
    laterError?.code === "connector_unavailable" && laterError.status === 503 &&
      liveCore.listSyncRuns(OWNER, liveId).length === 2 &&
      liveCore.listConnectors(OWNER)[0]!.lastSyncAt === liveRefresh.completedAt);

  // 9. a read that failed shows on the connector, and changes nothing else
  liveClock.advanceMinutes(5);
  liveCore.refreshEstatePosture([record(healthy, { lastSyncAt: liveClock.now().toISOString() })]);
  const shown = () => liveCore.listConnectors(OWNER)[0]!;
  const decides = () =>
    liveCore.evaluate(OPERATOR, {
      identityRef: healthy.identity.externalRef,
      deviceRef: healthy.device.externalRef,
      workflowKey: "shared-device-session",
    }).outcome;
  const lastRead = shown().lastSyncAt;
  const allowed = decides();
  ok("before a failed read the connector is healthy and the device allowed", shown().status === "healthy" && allowed === "allow", `${shown().status}/${allowed}`);
  liveClock.advanceMinutes(5);
  const runsBefore = JSON.stringify(liveCore.listSyncRuns(OWNER, liveId));
  const signalsBefore = JSON.stringify(liveCore.signalFreshnessInventory());
  const auditBefore = liveCore.listAudit(OWNER);
  liveCore.noteEstateReadMissed();
  ok("a failed read leaves the connector degraded, its last real read time as it was",
    shown().status === "degraded" && shown().lastSyncAt === lastRead, JSON.stringify(shown()));
  ok("a failed read records no sync run and touches no posture",
    JSON.stringify(liveCore.listSyncRuns(OWNER, liveId)) === runsBefore && JSON.stringify(liveCore.signalFreshnessInventory()) === signalsBefore);
  const known = new Set(auditBefore.map((e) => e.id));
  const added = liveCore.listAudit(OWNER).filter((e) => !known.has(e.id));
  ok("a failed read adds exactly one audit entry, in fixed words",
    added.length === 1 && added[0]!.type === "connector.synced" && added[0]!.subject === liveId &&
      added[0]!.summary === "Estate posture NOT refreshed: the source could not be read. The last good posture still decides.",
    JSON.stringify(added));
  liveClock.advanceMinutes(5);
  liveCore.noteEstateReadMissed();
  ok("the next failed read of the same outage adds none, and the connector stays degraded",
    liveCore.listAudit(OWNER).length === auditBefore.length + 1 && shown().status === "degraded");
  ok("the last good posture still decides", decides() === allowed);
  liveClock.advanceMinutes(5);
  liveCore.refreshEstatePosture([record(healthy, { lastSyncAt: liveClock.now().toISOString() })]);
  ok("the next good read makes it healthy again and moves its time",
    shown().status === "healthy" && shown().lastSyncAt === liveClock.now().toISOString(), JSON.stringify(shown()));
  const auditHealthy = liveCore.listAudit(OWNER).length;
  liveCore.noteEstateReadMissed();
  ok("a second outage is told again", liveCore.listAudit(OWNER).length === auditHealthy + 1 && shown().status === "degraded");
  const demoCore = SignalGridCore.demo();
  const demoOwner = demoCore.demoApiKeys().find((k) => k.role === "owner")!.token;
  const demoState = () => JSON.stringify([demoCore.listConnectors(demoOwner), demoCore.listAudit(demoOwner)]);
  const demoBefore = demoState();
  let demoError: unknown;
  try {
    demoCore.noteEstateReadMissed();
  } catch (err) {
    demoError = err;
  }
  ok("a demo core refuses to note a failed read (403) and writes nothing",
    demoError instanceof CoreError && demoError.code === "forbidden" && demoError.status === 403 && demoState() === demoBefore);
  const fixtureClock = steppingClock();
  const fixtureCore = SignalGridCore.fromEstate(fixtureClock, spec([healthy]));
  const fixtureId = fixtureCore.listConnectors(OWNER)[0]!.id;
  fixtureClock.advanceMinutes(5);
  const fixtureRun = fixtureCore.syncConnector(OWNER, fixtureId);
  ok("control: manual sync on a fixture connector still succeeds and records one new run",
    fixtureRun.status === "success" && fixtureRun.recordsProcessed === 1 &&
      fixtureCore.listSyncRuns(OWNER, fixtureId).length === 2);

  // Row 17c: this estate DECLARES it has no labor source (`shiftContextSource: "none"`, see
  // `spec`), so shift context does not participate and the verdicts below grade the POSTURE
  // axes alone. An estate that declares nothing steps up instead; `undeclared` pins that.
  const verdict = (): string =>
    core.evaluate(OPERATOR, {
      identityRef: healthy.identity.externalRef,
      deviceRef: healthy.device.externalRef,
      workflowKey: "shared-device-session",
    }).outcome;
  const undeclared = SignalGridCore.fromEstate(clock, { ...spec([healthy]), shiftContextSource: undefined }).evaluate(OPERATOR, {
    identityRef: healthy.identity.externalRef,
    deviceRef: healthy.device.externalRef,
    workflowKey: "shared-device-session",
  });
  ok(
    "row 17c: the SAME estate with no labor-source declaration is floored at step_up with SHIFT_CONTEXT_UNVERIFIED — unknown never reads as none",
    undeclared.outcome === "step_up" && undeclared.reasonCodes.includes("SHIFT_CONTEXT_UNVERIFIED"),
    `${undeclared.outcome} [${undeclared.reasonCodes.join(",")}]`,
  );

  // 1. one sync run per pass, and the verdicts move with the posture
  const bootRuns = core.listSyncRuns(OWNER, connectorId).length;
  ok("the boot read recorded exactly one sync run", bootRuns === 1, `runs=${bootRuns}`);
  const bootVerdict = verdict();
  ok("the boot posture decides (a fully-read, compliant, managed subject is allowed)", bootVerdict === "allow", bootVerdict);

  clock.advanceMinutes(5);
  const degraded = core.refreshEstatePosture(plant([record(healthy, { compliance: "unknown" })]));
  ok("a refresh records ANOTHER sync run", core.listSyncRuns(OWNER, connectorId).length === bootRuns + 1);
  ok("a clean refresh reports success and leaves the connector healthy",
    degraded.status === "success" && core.listConnectors(OWNER)[0]!.status === "healthy",
    `${degraded.status}/${core.listConnectors(OWNER)[0]!.status}`);
  ok("the refresh actually applied signals", degraded.signalsNormalized > 0 && degraded.recordsProcessed === 1,
    `normalized=${degraded.signalsNormalized} processed=${degraded.recordsProcessed}`);

  // 3. compliant -> unknown moves AWAY from allow (the direction that must hold)
  const afterUnknown = verdict();
  ok("posture that goes compliant → unknown is no longer allowed", afterUnknown !== "allow", afterUnknown);

  // ...and a real affirmative from the source restores it, so the check above is not
  // passing because the refresh broke evaluation outright.
  clock.advanceMinutes(5);
  core.refreshEstatePosture([record(healthy, { lastSyncAt: clock.now().toISOString() })]);
  ok("a refresh carrying a real affirmative restores allow (the tightening above was the posture, not a broken pipeline)",
    verdict() === "allow");

  // 3b. an EMPTY refresh confirms NOTHING (DR-059). The old assertion — "processes
  // nothing and normalizes nothing" — could not fail for `[]` by construction, and
  // the run it described reported success on a healthy connector while every prior
  // affirmative stood. Now: the run is partial, the connector degraded, every fact the
  // source stopped reporting is retracted to unknown, and the verdict tightens.
  clock.advanceMinutes(5);
  const empty = core.refreshEstatePosture([]);
  ok("a refresh with no records processes nothing and normalizes nothing",
    empty.recordsProcessed === 0 && empty.signalsNormalized === 0);
  ok("…and it is PARTIAL on a DEGRADED connector, never a healthy success",
    empty.status === "partial" && core.listConnectors(OWNER)[0]!.status === "degraded",
    `${empty.status}/${core.listConnectors(OWNER)[0]!.status}`);
  ok("…and it retracts: the verdict after an empty refresh is not the allow the last real read earned",
    verdict() !== "allow", verdict());
  ok("the run note says so", empty.note.includes("nothing was confirmed") && empty.note.includes("retracted"), empty.note);

  // 3c. a refresh that OMITS a fact retracts that fact (DR-059). Before: the upsert
  // kept the last affirmative, so a source that stopped reporting encryption still
  // allowed. Control: the same record WITH the fact restores allow.
  clock.advanceMinutes(5);
  core.refreshEstatePosture([record(healthy, { lastSyncAt: clock.now().toISOString() })]);
  ok("control: a full record after the empty refresh restores allow", verdict() === "allow", verdict());
  clock.advanceMinutes(5);
  const omitted = core.refreshEstatePosture([record(healthy, { encrypted: undefined, lastSyncAt: clock.now().toISOString() })]);
  ok("a refresh that omits encryption retracts it — the verdict leaves allow", verdict() !== "allow", verdict());
  ok("…and the run says what it retracted", omitted.note.includes("retracted"), omitted.note);
  clock.advanceMinutes(5);
  core.refreshEstatePosture([record(healthy, { lastSyncAt: clock.now().toISOString() })]);
  ok("control: reporting encryption again restores allow", verdict() === "allow", verdict());

  // 3d. POSTURE AGES (DR-059). A device read fresh and never refreshed cannot stay
  // fresh: at decision time the reading's own age is folded worst-wins with the
  // value the sync stamped. Forty days with no refresh moves the verdict away from
  // allow; a fresh refresh brings it back.
  clock.advanceMinutes(60 * 24 * 40);
  ok("forty days with no refresh: the posture read fresh at sync no longer allows", verdict() !== "allow", verdict());
  const refreshed = core.refreshEstatePosture([record(healthy, { lastSyncAt: clock.now().toISOString() })]);
  ok("control: a fresh refresh after the gap restores allow", verdict() === "allow" && refreshed.status === "success", `${verdict()}/${refreshed.status}`);

  // 2. the skip-and-count rule, unchanged from the boot sync
  clock.advanceMinutes(5);
  const partial = core.refreshEstatePosture([
    record(healthy),
    { ...record(healthy), deviceRef: "dev-the-tenant-does-not-hold", identityRef: "user-nobody" },
  ]);
  ok("a refresh naming an unknown subject reports partial, never success", partial.status === "partial", partial.status);
  ok("the skipped record is COUNTED out of recordsProcessed", partial.recordsProcessed === 1, `processed=${partial.recordsProcessed}`);
  ok("the skip names itself in the run note", partial.note.includes("does not hold") || partial.note.includes("skipped"), partial.note);
  ok("a partial refresh leaves the connector degraded, never healthy",
    core.listConnectors(OWNER)[0]!.status === "degraded", core.listConnectors(OWNER)[0]!.status);

  // 4. never in demo mode
  let demoRefused = false;
  try {
    SignalGridCore.demo().refreshEstatePosture([]);
  } catch (err) {
    demoRefused = err instanceof CoreError && err.status === 403;
  }
  ok("refreshEstatePosture refuses on a demo core (403) — no refresh in demo mode", demoRefused);

  // 5. determinism: no wall time inside the core
  const replay = (): { ids: string[]; verdicts: string[] } => {
    const c = steppingClock();
    const k = SignalGridCore.fromEstate(c, spec([healthy]));
    const id = k.listConnectors(OWNER)[0]!.id;
    const verdicts: string[] = [];
    for (const compliance of ["unknown", "compliant", "non_compliant"] as const) {
      c.advanceMinutes(5);
      k.refreshEstatePosture([record(healthy, { compliance, lastSyncAt: c.now().toISOString() })]);
      verdicts.push(
        k.evaluate(OPERATOR, {
          identityRef: healthy.identity.externalRef,
          deviceRef: healthy.device.externalRef,
          workflowKey: "shared-device-session",
        }).outcome,
      );
    }
    return { ids: k.listSyncRuns(OWNER, id).map((r) => r.id), verdicts };
  };
  const first = replay();
  const second = replay();
  ok("two cores stepped through the same clock mint the same sync-run ids",
    first.ids.length === 4 && first.ids.every((id, i) => id === second.ids[i]), first.ids.join(","));
  ok("…and the same verdicts", first.verdicts.every((v, i) => v === second.verdicts[i]), first.verdicts.join(","));

  // 6. custody events after boot (#248). Reason codes are READ from the policy, never re-encoded.
  const codeOf = (ruleId: string): string => SHARED_DEVICE_RULES_V1.find((r) => r.id === ruleId)!.reasonCode;
  const codeOfV5 = (ruleId: string): string => SHARED_DEVICE_RULES_V5.find((r) => r.id === ruleId)!.reasonCode;
  const activeVersionOf = (k: SignalGridCore) => {
    const policy = k.listPolicies(OWNER).find((p) => p.key === "shared-device-baseline")!;
    return k.listPolicyVersions(OWNER, policy.id).find((v) => v.id === policy.activeVersionId)!;
  };
  const custodySpec = (): EstateSpec => ({
    ...spec([healthy]),
    workflows: [{ key: "clinical-session", name: "Clinical session", riskTier: "elevated" }],
    custody: {
      mode: "fixture",
      sourceDescription: "the proof's synthetic badge reader",
      permissionScope: "Read-only dock/custody events (fixture)",
      credentialRef: "fixture:no-credential",
    },
  });
  ok("a posture-only estate keeps V4 active", activeVersionOf(core).id.endsWith("_v4"), activeVersionOf(core).id);
  const beforeBadgeRead = SignalGridCore.fromEstate(steppingClock(), custodySpec());
  ok("a custody estate activates V5 before its first badge read",
    activeVersionOf(beforeBadgeRead).id.endsWith("_v5"), activeVersionOf(beforeBadgeRead).id);
  const missingBadge = beforeBadgeRead.evaluate(OPERATOR, {
    identityRef: healthy.identity.externalRef,
    deviceRef: healthy.device.externalRef,
    workflowKey: "clinical-session",
  });
  ok("a configured custody feed without a badge read requires step_up with the policy's badge-unestablished code",
    missingBadge.outcome === "step_up" && missingBadge.reasonCodes.includes(codeOfV5("badge-unestablished")),
    `${missingBadge.outcome} ${missingBadge.reasonCodes}`);
  const dockRecord = (badge: DockCustodyRecord["badgeBinding"], observedAt: string): DockCustodyRecord => ({
    deviceRef: healthy.device.externalRef,
    hardwareVendor: "fixture",
    hardwareModel: "reader-case",
    caseSerial: "case-proof-0001",
    dockId: "dock-proof-01",
    bayId: "bay-01",
    chargeState: "charged",
    dockState: "occupied",
    custodyState: "checked_out",
    tamperState: "none",
    badgeBinding: badge,
    observedAt,
    sourceReference: "fixture:dockbridge:events#proof",
  });
  const custodyRun = (): { ids: string[]; outcomes: string[]; codes: string[][] } => {
    const c = steppingClock();
    const k = SignalGridCore.fromEstate(c, custodySpec());
    const ids: string[] = [];
    const outcomes: string[] = [];
    const codes: string[][] = [];
    for (const badge of ["present", "removed", "forced"] as const) {
      c.advanceMinutes(5);
      k.refreshEstateCustody([dockRecord(badge, c.now().toISOString())]);
      const d = k.evaluate(OPERATOR, {
        identityRef: healthy.identity.externalRef,
        deviceRef: healthy.device.externalRef,
        workflowKey: "clinical-session",
      });
      ids.push(d.decisionId);
      outcomes.push(d.outcome);
      codes.push(d.reasonCodes);
    }
    return { ids, outcomes, codes };
  };
  const tap = custodyRun();
  ok("badge present: the elevated workflow is allowed (control: the removal below is the badge, not a broken pipeline)",
    tap.outcomes[0] === "allow", tap.outcomes[0]);
  ok("badge removed: the elevated workflow is no longer allow and names the policy's badge code",
    tap.outcomes[1] !== "allow" && tap.codes[1]!.includes(codeOf("badge-removed")), `${tap.outcomes[1]} ${tap.codes[1]}`);
  ok("badge forced: the policy's forced-removal outcome (deny) and code",
    tap.outcomes[2] === "deny" && tap.codes[2]!.includes(codeOf("badge-forced-removal")), `${tap.outcomes[2]} ${tap.codes[2]}`);
  const again = custodyRun();
  ok("two runs on the same clock mint the same decision ids", tap.ids.length === 3 && tap.ids.every((id, i) => id !== undefined && id === again.ids[i]), tap.ids.join(","));

  // DR-061: an older or illegible read cannot replace a known forced removal,
  // even when the replay is still inside the custody freshness window.
  const orderedClock = steppingClock();
  const orderedCore = SignalGridCore.fromEstate(orderedClock, custodySpec());
  const custodyDecision = () => orderedCore.evaluate(OPERATOR, {
    identityRef: healthy.identity.externalRef,
    deviceRef: healthy.device.externalRef,
    workflowKey: "clinical-session",
  });
  const forcedAt = "2026-06-16T12:00:00.0009Z";
  orderedCore.refreshEstateCustody([dockRecord("forced", forcedAt)]);
  const forced = custodyDecision();
  ok("control: forced removal at T denies before any replay",
    forced.outcome === "deny" && forced.reasonCodes.includes(codeOf("badge-forced-removal")));
  for (const [name, observedAt] of [
    ["badge-present replay at T-60min", new Date(START_MS - 60 * 60_000).toISOString()],
    ["older badge-present read inside the same millisecond", "2026-06-16T12:00:00.0008Z"],
    ["older badge-present read with an equivalent zone offset", "2026-06-16T13:00:00.0008+01:00"],
    ["badge-present read with an invalid timestamp", "not-a-time"],
    ["badge-present read without a time zone", "2026-06-16T12:01:00"],
  ] as const) {
    const run = orderedCore.refreshEstateCustody([dockRecord("present", observedAt)]);
    const decision = custodyDecision();
    ok(`${name} preserves the forced-removal deny and policy code`,
      decision.outcome === "deny" && decision.reasonCodes.includes(codeOf("badge-forced-removal")),
      `${decision.outcome} ${decision.reasonCodes}`);
    ok(`${name} is counted as skipped and reports partial`,
      run.status === "partial" && run.recordsProcessed === 0 && run.signalsNormalized === 0,
      `${run.status} processed=${run.recordsProcessed} normalized=${run.signalsNormalized}`);
  }
  const equalTime = orderedCore.refreshEstateCustody([dockRecord("present", "2026-06-16T12:00:00.00090Z")]);
  ok("equal-time badge-present records retain the existing allow behavior",
    equalTime.status === "success" && custodyDecision().outcome === "allow");
  orderedClock.advanceMinutes(1);
  const newerRemoval = orderedCore.refreshEstateCustody([dockRecord("forced", orderedClock.now().toISOString())]);
  const afterNewerRemoval = custodyDecision();
  ok("badge present at T then forced removal at T+1min applies the newer deny",
    newerRemoval.status === "success" && afterNewerRemoval.outcome === "deny" &&
      afterNewerRemoval.reasonCodes.includes(codeOf("badge-forced-removal")),
    `${newerRemoval.status} ${afterNewerRemoval.outcome} ${afterNewerRemoval.reasonCodes}`);

  // a stale badge read never yields allow, whatever it says
  const staleCore = SignalGridCore.fromEstate(steppingClock(), custodySpec());
  staleCore.refreshEstateCustody([dockRecord("present", new Date(START_MS - 30 * 3_600_000).toISOString())]);
  const stale = staleCore.evaluate(OPERATOR, {
    identityRef: healthy.identity.externalRef,
    deviceRef: healthy.device.externalRef,
    workflowKey: "clinical-session",
  });
  ok("a stale badge-present read never yields allow", stale.outcome !== "allow", stale.outcome);

  // refusals are loud (403), never a silent no-op
  const refusal = (fn: () => unknown): boolean => {
    try {
      fn();
    } catch (err) {
      return err instanceof CoreError && err.status === 403;
    }
    return false;
  };
  ok("an estate built without a custody connector refuses refreshEstateCustody (403)",
    refusal(() => SignalGridCore.fromEstate(steppingClock(), spec([healthy])).refreshEstateCustody([])));
  ok("a demo core refuses refreshEstateCustody (403)", refusal(() => SignalGridCore.demo().refreshEstateCustody([])));

  // 7. encryption and OS support, from the Graph signal through the mapping, on every refresh
  const graphClock = steppingClock();
  const mapGraph = (fields: Partial<GraphPostureSignal>, declaredOs = "ios=18.0"): EstateSubject[] =>
    toEstateSubjects([{
      sourceSystem: "microsoft-graph", correlationId: "u:d", observedAt: graphClock.now().toISOString(), subjectId: "graph-user",
      identityStatus: "enabled", userRisk: "none", deviceId: "graph-device", deviceComplianceState: "compliant", deviceManagementState: "managed",
      deviceRegistrationState: "registered", deviceLastSeenAt: graphClock.now().toISOString(), ownership: "corporate",
      encrypted: true, operatingSystem: "iOS", osVersion: "18.0", jailBroken: false, ...fields,
    }], { minimumOsVersions: parseMinimumOsVersions(declaredOs) ?? undefined }).subjects;
  const graphCore = SignalGridCore.fromEstate(graphClock, spec(mapGraph({ encrypted: null })));
  const graphVerdict = (): string =>
    graphCore.evaluate(OPERATOR, { identityRef: "graph-user", deviceRef: "graph-device", workflowKey: "shared-device-session" }).outcome;
  const refreshGraph = (fields: Partial<GraphPostureSignal>, declaredOs?: string): string => {
    graphClock.advanceMinutes(5);
    graphCore.refreshEstatePosture(mapGraph(fields, declaredOs).map((s) => record(s)));
    return graphVerdict();
  };
  ok("a device whose encryption is unread at boot steps up", graphVerdict() === "step_up", graphVerdict());
  for (const [name, fields, declaredOs] of [
    ["is reported unencrypted", { encrypted: false }],
    ["no longer has an encryption fact", { encrypted: null }],
    ["drops below the declared version", { osVersion: "17.7" }],
    ["no longer has a version", { osVersion: null }],
    ["has an unreadable version", { osVersion: "unknown" }],
    ["reports a system nobody declared", { operatingSystem: "iPadOS" }],
    ["has no declared version", {}, ""],
    ["is reported jailbroken", { jailBroken: true }],
    ["no longer has a jailbreak state", { jailBroken: null }],
    ["has a high-risk user", { userRisk: "high" }],
    ["has a user whose risk is no longer read", { userRisk: "unknown" }],
  ] as const) {
    const restored = refreshGraph({});
    ok(`a refresh with both facts allows, before the device ${name}`, restored === "allow", restored);
    const after = refreshGraph(fields, declaredOs);
    ok(`a refresh in which the device ${name} ends allow with step_up`, after === "step_up", after);
  }
  ok("a last refresh with both facts restores allow", refreshGraph({}) === "allow");
  // 8. the person's own state, on a colleague's device, follows every refresh
  const pairOf = (risk: GraphPostureSignal["userRisk"]): EstateSubject[] => [
    ...mapGraph({ subjectId: "colleague", deviceId: "colleague-device" }),
    ...mapGraph({ userRisk: risk }),
  ];
  const pairCore = SignalGridCore.fromEstate(graphClock, spec(pairOf("none")));
  const onColleagues = (who: string): string => {
    const { outcome, reasonCodes } = pairCore.evaluate(OPERATOR, { identityRef: who, deviceRef: "colleague-device", workflowKey: "shared-device-session" });
    return `${outcome} ${reasonCodes.join()}`;
  };
  const refreshPair = (subjects: EstateSubject[]): string => {
    graphClock.advanceMinutes(5);
    pairCore.refreshEstatePosture(subjects.map((s) => record(s)));
    return onColleagues("graph-user");
  };
  const unvouched = "step_up IDENTITY_STATE_UNKNOWN";
  const vouched = "allow TRUST_ESTABLISHED";
  ok("a person without risk is allowed on a colleague's device", onColleagues("graph-user") === vouched, onColleagues("graph-user"));
  for (const risk of ["medium", "high", "unknown"] as const) {
    const got = refreshPair(pairOf(risk));
    ok(`a refresh that reads the person's risk as ${risk} ends that allow`, got === unvouched, got);
    ok(`and leaves the colleague's own allow (${risk})`, onColleagues("colleague") === vouched, onColleagues("colleague"));
    ok(`a refresh that reads it as none restores it (${risk})`, refreshPair(pairOf("none")) === vouched);
  }
  const gone = refreshPair(pairOf("none").slice(0, 1));
  ok("a person the refresh no longer names is not vouched for", gone === unvouched, gone);
  ok("and is again once a refresh names them", refreshPair(pairOf("none")) === vouched);

  console.log(`\nestate-refresh proof: ${checks - failed}/${checks} checks passed`);
  console.log(`summary=${failed === 0 ? "pass" : "fail"} (${checks - failed}/${checks})`);
  if (SELF_TEST) {
    if (failed > 0) {
      console.log("self-test: the planted loosening (a refreshed unknown compliance read as compliant) was CAUGHT — the proof can fail.");
      process.exit(0);
    }
    console.log("self-test: the planted loosening was NOT caught — the proof cannot fail.");
    process.exit(1);
  }
  process.exit(failed > 0 ? 1 : 0);
}

main();
