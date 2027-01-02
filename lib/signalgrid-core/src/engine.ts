import { assertSameTenant, authenticate, authorize, isKnownRole } from "./auth";
import { runFixtureSync, runPostureSync, type FixturePostureRecord } from "./connector";
import { buildEstateStore, type EstateSpec } from "./estate";
import { runDockSync, type DockCustodyRecord } from "./dock";
import { noLaborSourceId, runShiftSync, type ShiftContextRecord } from "./shift";
import { evaluateDecision } from "./decision";
import { agedSignalFreshness, verifySnapshot } from "./evidence";
import { verifyAuditChain, type ChainVerification } from "./audit";
import { appendAudit } from "./audit";
import { computeMetrics } from "./metrics";
import {
  ruleSetDigest,
  runPolicyTests as runTests,
  validatePolicyRules,
} from "./policy";
import {
  buildResolutionPlan,
  simulateResolution as runResolutionSimulation,
} from "./resolution";
import { simulateDecision as simulate } from "./simulate";
import { seedDemoStore } from "./seed";
import { MemoryStore } from "./store";
import { classifyFreshness, FRESH_WINDOW_HOURS, STALE_WINDOW_HOURS, fixedClock, type Clock } from "./util";
import {
  CoreError,
  type ApiKeyRecord,
  type AuditEvent,
  type Connector,
  type ConnectorSyncRun,
  type Decision,
  type DecisionBasis,
  type EvaluateRequest,
  type EvaluateResult,
  type Permission,
  type EvidenceSnapshot,
  type MetricsSummary,
  type Policy,
  type PolicyTestResult,
  type PolicyVersion,
  type Principal,
  type PrincipalType,
  type Role,
  type RemediationAction,
  type ResolutionPlan,
  type ResolutionSimulation,
  type SimulationResult,
  type StepUpAnswer,
  type Tenant,
  type WebhookDelivery,
  type WebhookEndpoint,
  type OwnerType,
} from "./types";

/** The fixed evaluation clock used by the deterministic demo. */
export const DEMO_CLOCK_ISO = "2026-07-13T15:00:00.000Z";

export interface TenantContext {
  principal: Omit<Principal, "keyReference"> & { keyReference: string };
  tenant: Tenant;
}

/**
 * SignalGridCore is the tenant-safe facade over the in-memory product core.
 * Every method takes a bearer token, authenticates it to a principal, and
 * operates strictly inside that principal's tenant. There is no method that
 * accepts a tenant id from the caller — the tenant always comes from the
 * authenticated key, which is what makes cross-tenant access structurally
 * impossible through this surface.
 */
export class SignalGridCore {
  private readonly store: MemoryStore;
  private readonly clock: Clock;
  private readonly fixtureRecords: Record<string, FixturePostureRecord[]>;
  private readonly dockRecords: Record<string, DockCustodyRecord[]>;
  private readonly shiftRecords: Record<string, ShiftContextRecord[]>;
  /** True only for a core built via `demo()`; gates the public-safe demo-key accessor. */
  private readonly demoMode: boolean;
  /** Set only by `fromEstate`: the one connector a posture REFRESH may re-apply to.
   *  Null on a demo core, which is what makes `refreshEstatePosture` refuse there. */
  private estateConnector: { tenantId: string; id: string } | null = null;
  /** Set only by `fromEstate` when the spec declared a custody connector; null otherwise,
   *  which is what makes `refreshEstateCustody` refuse on an estate that declared none. */
  private estateCustody: { tenantId: string; id: string } | null = null;
  /** When the caller last handed over posture it had READ (boot or refresh), on this core's
   *  clock. A connector-sync replay does not move it: replaying old records reads nothing. */
  private estateReadAt: string | null = null;
  /** True from the moment a caller reports that a read failed or is overdue, until one lands. */
  private estateReadMissed = false;

  private constructor(
    store: MemoryStore,
    clock: Clock,
    fixtureRecords: Record<string, FixturePostureRecord[]>,
    dockRecords: Record<string, DockCustodyRecord[]>,
    shiftRecords: Record<string, ShiftContextRecord[]>,
    demoMode: boolean,
  ) {
    this.store = store;
    this.clock = clock;
    this.fixtureRecords = fixtureRecords;
    this.dockRecords = dockRecords;
    this.shiftRecords = shiftRecords;
    this.demoMode = demoMode;
  }

  /**
   * Build a core around a CUSTOMER estate: its own tenant, its own principals,
   * and subjects + posture the caller already read from a real source. The
   * clock is the caller's too — a deployment passes wall time, a proof passes a
   * fixed one — so the core stays a pure function of what it was handed. Not a
   * demo core: `demoApiKeys()` refuses on it.
   */
  static fromEstate(clock: Clock, spec: EstateSpec, storeOptions?: { maxDecisionsPerTenant?: number }): SignalGridCore {
    const built = buildEstateStore(clock, spec, storeOptions);
    const dock: Record<string, DockCustodyRecord[]> = built.custodyConnectorId ? { [built.custodyConnectorId]: [] } : {};
    const core = new SignalGridCore(built.store, clock, { [built.connectorId]: built.postureRecords }, dock, {}, false);
    core.estateConnector = { tenantId: spec.tenant.id, id: built.connectorId };
    core.estateReadAt = clock.now().toISOString();
    if (built.custodyConnectorId) core.estateCustody = { tenantId: spec.tenant.id, id: built.custodyConnectorId };
    return core;
  }

  /**
   * Re-apply posture the CALLER read from the estate's source — the refresh half of
   * the boot-time read, so a deployment's answers track the estate instead of the
   * moment it started.
   *
   * The core still performs NO I/O: whoever calls this fetched the posture first,
   * exactly as `fromEstate` requires, and the same `runPostureSync` runs on it — same
   * normalization, same freshness windows, the same SKIP-AND-COUNT rule for a record
   * naming a subject this tenant does not hold, and one `ConnectorSyncRun` per pass
   * (status `partial` and connector `degraded` the moment anything was skipped). Wall
   * time is never read here; the clock is the one the caller handed `fromEstate`.
   *
   * Refuses on a demo core — there is no estate connector to refresh, and a refresh
   * that silently did nothing would be indistinguishable from one that worked.
   */
  refreshEstatePosture(records: (FixturePostureRecord & { ownerType: OwnerType })[]): ConnectorSyncRun {
    if (this.demoMode || this.estateConnector === null) {
      throw new CoreError(
        "forbidden",
        "Posture refresh is an estate-core operation; this core holds no estate connector.",
        403,
      );
    }
    const { tenantId, id } = this.estateConnector;
    const connector = this.store.getConnector(tenantId, id);
    if (!connector) {
      throw new CoreError("not_found", `Estate connector "${id}" not found.`, 404);
    }
    // Fixture-mode manual sync replays the latest report, not the boot report.
    // Live-mode manual sync refuses; only a caller's source read refreshes it.
    this.fixtureRecords[id] = records;
    const run = runPostureSync(this.store, this.clock, connector, records);
    this.estateReadAt = run.completedAt;
    this.estateReadMissed = false;
    appendAudit(this.store, {
      tenantId,
      type: "connector.synced",
      actor: "estate-refresh",
      subject: id,
      summary:
        `Estate posture refreshed: ${run.signalsNormalized} signals normalized from ` +
        `${run.recordsProcessed} records (${run.status}). ${run.note}`,
      references: [id, run.id],
      recordedAt: run.completedAt,
    });
    return run;
  }

  /**
   * The caller tried to read the estate's posture and could not, or the read is overdue. The
   * last good posture keeps deciding (it ages on its own), but `decisionBasis` stops saying
   * "live" and the connector reads `degraded` until a read lands. Its `lastSyncAt` stays the
   * last real read, and no sync run is recorded: none happened. The audit chain gets one entry
   * per outage, not one per attempt, and never the source's own error. Refuses on a demo core.
   */
  noteEstateReadMissed(): void {
    if (this.demoMode || this.estateConnector === null) {
      throw new CoreError(
        "forbidden",
        "A missed posture read is an estate-core event; this core holds no estate connector.",
        403,
      );
    }
    const already = this.estateReadMissed;
    this.estateReadMissed = true;
    const { tenantId, id } = this.estateConnector;
    const connector = this.store.getConnector(tenantId, id);
    if (!connector || already) return;
    this.store.putConnector({ ...connector, status: "degraded" });
    appendAudit(this.store, {
      tenantId,
      type: "connector.synced",
      actor: "estate-refresh",
      subject: id,
      summary: "Estate posture NOT refreshed: the source could not be read. The last good posture still decides.",
      references: [id],
      recordedAt: this.clock.now().toISOString(),
    });
  }

  /**
   * Apply badge/dock custody events the CALLER read (a badge tap, a removal, a forced
   * removal), so a decision after the event reflects it. Same boundary as
   * `refreshEstatePosture`: no I/O here, the same `runDockSync` runs on the clock handed
   * to `fromEstate`, and no policy rule is added — the badge reason codes are the policy's.
   *
   * Refuses (403) on a demo core and on an estate built without a custody connector:
   * a refresh that silently did nothing would read as a badge still seated.
   */
  refreshEstateCustody(records: DockCustodyRecord[]): ConnectorSyncRun {
    if (this.demoMode || this.estateCustody === null) {
      throw new CoreError(
        "forbidden",
        "Custody refresh is an estate-core operation; this core holds no custody connector.",
        403,
      );
    }
    const { tenantId, id } = this.estateCustody;
    const connector = this.store.getConnector(tenantId, id);
    if (!connector) {
      throw new CoreError("not_found", `Estate custody connector "${id}" not found.`, 404);
    }
    // The replayable set moves with the live one, as in refreshEstatePosture.
    this.dockRecords[id] = records;
    const run = runDockSync(this.store, this.clock, connector, records);
    appendAudit(this.store, {
      tenantId,
      type: "connector.synced",
      actor: "estate-refresh",
      subject: id,
      summary:
        `Estate custody refreshed: ${run.signalsNormalized} signals normalized from ` +
        `${run.recordsProcessed} records (${run.status}). ${run.note}`,
      references: [id, run.id],
      recordedAt: run.completedAt,
    });
    return run;
  }

  /** Whether this core was built by `demo()`. Routes that publish demo bearers or
   *  pre-mint demo decisions must ask this instead of assuming. */
  isDemo(): boolean {
    return this.demoMode;
  }

  /** Build a core preloaded with the deterministic public-safe demo seed. */
  static demo(clockIso: string = DEMO_CLOCK_ISO, storeOptions?: { maxDecisionsPerTenant?: number }): SignalGridCore {
    const seeded = seedDemoStore(fixedClock(clockIso), storeOptions);
    return new SignalGridCore(
      seeded.store,
      seeded.clock,
      seeded.fixtureRecords,
      seeded.dockRecords,
      seeded.shiftRecords,
      true,
    );
  }

  context(token: string): TenantContext {
    const principal = authenticate(this.store, token);
    const tenant = this.requireTenant(principal.tenantId);
    return { principal, tenant };
  }

  /**
   * `context()` AUTHENTICATES ONLY — it deliberately carries no permission, because
   * plenty of callers legitimately need the tenant before they know what they are
   * about to do. That is exactly how a hole opened.
   *
   * Three GA read routes are written as: if a durable decision store is configured,
   * take `context(token).tenant.id`, query Postgres directly, and RETURN. The
   * in-memory fallback on the very same handlers goes through `listDecisions` /
   * `getDecision` / `getSnapshot`, each of which calls
   * `authorize(principal, "decision:read")`. So the permission was enforced on the
   * path CI exercises most and skipped on the path production uses, and `connector`
   * — the one role WITHOUT `decision:read` — could read a tenant's whole decision
   * history the moment DATABASE_URL was set. Dev was stricter than prod.
   *
   * Tenant isolation still held throughout (every durable query is keyed by
   * tenantId), so this was privilege escalation inside a tenant, never across one.
   *
   * The fix is shaped so the mistake is hard to repeat: a caller that needs a
   * tenantId in order to READ must name the permission to get it. `permission` is
   * the typed `Permission` union, so a typo does not compile, and the throw is the
   * same `forbidden`/403 as every other path — raised BEFORE any query runs.
   */
  authorizedContext(token: string, permission: Permission): TenantContext {
    const ctx = this.context(token);
    authorize(ctx.principal, permission);
    return ctx;
  }

  /**
   * Bind a principal that was authenticated by an EXTERNAL provider (the gated
   * enterprise OIDC path) to its already-verified bearer token, so every
   * existing tenant-scoped method resolves that token to this principal with no
   * other change. The signature/claims of the token are verified upstream by
   * `@workspace/enterprise-auth`; this method performs only authorization-side
   * validation — the target tenant must exist and the role must be known — and
   * fails closed otherwise. It never mints a tenant and never widens a role.
   */
  registerVerifiedPrincipal(
    token: string,
    input: { tenantId: string; role: Role; subjectId: string; principalType: PrincipalType; keyReference: string },
  ): Principal {
    const trimmed = token.trim();
    if (!trimmed) {
      throw new CoreError("unauthorized", "Missing bearer token.", 401);
    }
    // The tenant must already exist — an OIDC identity cannot conjure one.
    this.requireTenant(input.tenantId);
    // The role must be one of the five in the matrix. Refused here, at the
    // boundary, so a bad role claim is a clean 400 rather than a principal that
    // is accepted and then fails on every later call.
    if (!isKnownRole(input.role)) {
      throw new CoreError("validation", "Unknown role for a verified principal.", 400);
    }
    const record: ApiKeyRecord = {
      id: `evk_${input.tenantId}_${input.subjectId}`,
      tenantId: input.tenantId,
      principalType: input.principalType,
      subjectId: input.subjectId,
      role: input.role,
      token: trimmed,
      keyReference: input.keyReference,
    };
    this.store.putVerifiedKey(record);
    return {
      tenantId: record.tenantId,
      principalType: record.principalType,
      subjectId: record.subjectId,
      role: record.role,
      keyReference: record.keyReference,
    };
  }

  evaluate(token: string, request: EvaluateRequest): EvaluateResult {
    const principal = authenticate(this.store, token);
    authorize(principal, "decision:evaluate");
    const { result } = evaluateDecision(
      this.store,
      this.clock,
      principal.tenantId,
      this.actorLabel(principal),
      request,
    );
    return result;
  }

  listDecisions(token: string): Decision[] {
    const principal = authenticate(this.store, token);
    authorize(principal, "decision:read");
    return this.store.listDecisions(principal.tenantId);
  }

  getDecision(token: string, id: string): Decision {
    const principal = authenticate(this.store, token);
    authorize(principal, "decision:read");
    const decision = this.store.getDecision(principal.tenantId, id);
    if (!decision) {
      throw new CoreError("not_found", `Decision "${id}" not found.`, 404);
    }
    return decision;
  }

  getSnapshot(token: string, id: string): EvidenceSnapshot {
    const principal = authenticate(this.store, token);
    authorize(principal, "decision:read");
    const snapshot = this.store.getSnapshot(principal.tenantId, id);
    if (!snapshot) {
      throw new CoreError("not_found", `Evidence snapshot "${id}" not found.`, 404);
    }
    return snapshot;
  }

  verifyEvidence(token: string, snapshotId: string): boolean {
    return verifySnapshot(this.getSnapshot(token, snapshotId));
  }

  /**
   * Record that a `step_up` was ANSWERED — the half of the verdict nothing served
   * could express before. The gate returns `step_up`; without this the host app had
   * no route to say the challenge was satisfied, and the deployment was in shadow
   * mode by omission rather than by decision.
   *
   * The verification itself happens OUTSIDE this core, at the boundary, because it is
   * I/O and cryptography (a WebAuthn assertion verified against an enrolled
   * credential). What the core enforces is everything the caller could otherwise get
   * wrong, and each one fails CLOSED:
   *
   *   · the decision must exist IN THIS TENANT (404 otherwise, the same 404 a
   *     nonexistent id gets, so a cross-tenant probe learns nothing);
   *   · its outcome must be `step_up` — answering an `allow` records a ceremony that
   *     released nothing, and answering a `deny` or `restrict` would read as an
   *     upgrade the evidence never supported (409);
   *   · one answer per decision (409 on a second), so a replayed ceremony cannot
   *     appear as two independent satisfactions of the same challenge.
   *
   * The decision is NOT rewritten. It was computed from evidence that is immutable
   * and digested; the answer is a separate, chained record beside it.
   */
  answerStepUp(token: string, decisionId: string, verification: { credentialReference: string }): StepUpAnswer {
    const principal = authenticate(this.store, token);
    // Answering is part of the decision flow, so it takes the same permission the
    // evaluation did — a read-only auditor can SEE the answer and never mint one.
    authorize(principal, "decision:evaluate");
    const decision = this.store.getDecision(principal.tenantId, decisionId);
    if (!decision) {
      throw new CoreError("not_found", `Decision "${decisionId}" not found.`, 404);
    }
    if (decision.outcome !== "step_up") {
      throw new CoreError(
        "validation",
        `Decision "${decisionId}" answered "${decision.outcome}", not "step_up" — there is nothing to answer.`,
        409,
      );
    }
    if (this.store.getStepUpAnswer(principal.tenantId, decisionId)) {
      throw new CoreError(
        "validation",
        `Decision "${decisionId}" already carries a step-up answer; a second ceremony must answer a fresh decision.`,
        409,
      );
    }
    const reference = verification.credentialReference.trim();
    if (reference === "") {
      throw new CoreError("validation", "A step-up answer must carry a credential reference.", 400);
    }
    const answeredAt = this.clock.now().toISOString();
    const answer: StepUpAnswer = {
      id: `sua_${decision.id}`,
      tenantId: principal.tenantId,
      decisionId: decision.id,
      // From the DECISION, never from the request: the answer is about the identity
      // the gate stepped up, whoever posted it.
      identityId: decision.identityId,
      method: "webauthn",
      credentialReference: reference,
      answeredAt,
    };
    this.store.putStepUpAnswer(answer);
    appendAudit(this.store, {
      tenantId: principal.tenantId,
      type: "decision.step_up_answered",
      actor: this.actorLabel(principal),
      subject: answer.id,
      summary:
        `Step-up answered for decision ${decision.id} by a verified ${answer.method} assertion ` +
        `(credential ${reference}). The decision itself is unchanged.`,
      references: [decision.id, answer.id],
      recordedAt: answeredAt,
    });
    return answer;
  }

  /**
   * The EXTERNAL refs of the subjects a decision was about.
   *
   * Exists so the step-up ceremony can bind itself to the decision instead of to
   * something the caller typed: a WebAuthn credential is enrolled under an identity's
   * external ref, and a route that took that ref from the request body would let a
   * caller mint a challenge against one identity's credential for another identity's
   * decision. Read-only, tenant-scoped, and 404 on a decision this tenant does not
   * hold — the same 404 a nonexistent id gets.
   */
  decisionSubjectRefs(token: string, decisionId: string): { identityRef: string; deviceRef: string } {
    const principal = authenticate(this.store, token);
    authorize(principal, "decision:read");
    const decision = this.store.getDecision(principal.tenantId, decisionId);
    if (!decision) {
      throw new CoreError("not_found", `Decision "${decisionId}" not found.`, 404);
    }
    const identity = this.store.getIdentity(principal.tenantId, decision.identityId);
    const device = this.store.getDevice(principal.tenantId, decision.deviceId);
    if (!identity || !device) {
      throw new CoreError("not_found", `The subjects of decision "${decisionId}" are no longer held by this tenant.`, 404);
    }
    return { identityRef: identity.externalRef, deviceRef: device.externalRef };
  }

  /**
   * What the device facts under a decision rest on, for a client that must not loosen its own
   * check on an answer nobody measured. Derived from what this core holds, never from a setting:
   *
   *   - "sample": a demo core, or any signal the decision used came from a fixture connector (or
   *     from one this tenant does not hold);
   *   - "live": every signal came from a connector in `live` mode, at least one of them states
   *     a fact about THIS device, and the last read of the estate landed within the posture
   *     freshness window;
   *   - "unknown": anything else. A read that failed, is overdue or is too old ends here.
   *
   * It says what KIND of source was read, not that the source is honest and not that the caller
   * is the device it names. The outcome does not depend on it.
   */
  decisionBasis(token: string, decisionId: string): DecisionBasis {
    const principal = authenticate(this.store, token);
    authorize(principal, "decision:read");
    const decision = this.store.getDecision(principal.tenantId, decisionId);
    const snapshot = decision && this.store.getSnapshot(principal.tenantId, decision.evidenceSnapshotId);
    if (!decision || !snapshot) {
      throw new CoreError("not_found", `Decision "${decisionId}" not found.`, 404);
    }
    if (this.demoMode) return "sample";
    // The declaration "this customer has no shift source" is configuration, not a reading.
    const used = snapshot.signalsUsed.filter((s) => s.connectorId !== noLaborSourceId(principal.tenantId));
    if (used.some((s) => this.store.getConnector(principal.tenantId, s.connectorId)?.mode !== "live")) return "sample";
    const estate = this.estateConnector;
    const read = used.some(
      (s) =>
        s.subjectType === "device" &&
        s.subjectId === decision.deviceId &&
        s.value !== null &&
        estate !== null &&
        s.connectorId === estate.id &&
        decision.tenantId === estate.tenantId,
    );
    const age = classifyFreshness(this.estateReadAt, this.clock.now().toISOString(), FRESH_WINDOW_HOURS, STALE_WINDOW_HOURS);
    return read && !this.estateReadMissed && age === "fresh" ? "live" : "unknown";
  }

  /** The step-up answer recorded for a decision, or undefined if it is unanswered. */
  getStepUpAnswer(token: string, decisionId: string): StepUpAnswer | undefined {
    const principal = authenticate(this.store, token);
    authorize(principal, "decision:read");
    return this.store.getStepUpAnswer(principal.tenantId, decisionId);
  }

  listPolicies(token: string): Policy[] {
    const principal = authenticate(this.store, token);
    authorize(principal, "policy:read");
    return this.store.listPolicies(principal.tenantId);
  }

  listPolicyVersions(token: string, policyId: string): PolicyVersion[] {
    const principal = authenticate(this.store, token);
    authorize(principal, "policy:read");
    const policy = this.store.getPolicy(principal.tenantId, policyId);
    if (!policy) {
      throw new CoreError("not_found", `Policy "${policyId}" not found.`, 404);
    }
    return this.store.listPolicyVersions(principal.tenantId, policyId);
  }

  listConnectors(token: string): Connector[] {
    const principal = authenticate(this.store, token);
    authorize(principal, "connector:read");
    return this.store.listConnectors(principal.tenantId);
  }

  /** Where this deployment's signals come from — derived from the connectors it
   *  actually holds. No token: it is a fact about the process, not about a tenant. */
  signalSource(): "live" | "fixtures" {
    return this.store.hasNonFixtureConnector() ? "live" : "fixtures";
  }

  /**
   * What this process's signals ARE, per category: how many are held and which
   * connector modes produced them. No token, for the same reason `signalSource()`
   * takes none — it is a fact about the PROCESS, not about a tenant — and it carries
   * no id, subject, ref or tenant, only category names, counts and modes.
   *
   * This is what a runtime enforced-vs-observed-vs-simulated report must be derived
   * FROM. Deriving such a report from an environment flag would let a deployment
   * assert a posture its connectors do not have, which is the defect
   * SIGNALGRID_LIVE_INTEGRATIONS already caused once.
   */
  signalInventory(): ReturnType<MemoryStore["signalInventory"]> {
    return this.store.signalInventory();
  }

  /**
   * How many connectors this process holds, per kind and status. No token, for
   * the same reason `signalInventory()` takes none — a fact about the PROCESS,
   * not a tenant — and no id, ref, subject or tenant. This is what /metrics
   * derives connector health FROM, so the gauge reports held state rather than a
   * counter incremented beside a route.
   */
  connectorInventory(): ReturnType<MemoryStore["connectorInventory"]> {
    return this.store.connectorInventory();
  }

  /** How many signals this process holds, per freshness value. Same rule as
   *  `signalInventory()`: no token, no id, ref, subject or tenant. */
  signalFreshnessInventory(): ReturnType<MemoryStore["signalFreshnessInventory"]> {
    // Posture readings are aged at THIS core's clock, the instant its decisions
    // are made at (DR-059): wall time in a deployment, the fixed clock in the
    // demo. The clock is the one handed to the constructor; nothing new is read.
    const nowIso = this.clock.now().toISOString();
    return this.store.signalFreshnessInventory((signal) => agedSignalFreshness(signal, nowIso));
  }

  listSyncRuns(token: string, connectorId: string): ConnectorSyncRun[] {
    const principal = authenticate(this.store, token);
    authorize(principal, "connector:read");
    const connector = this.store.getConnector(principal.tenantId, connectorId);
    if (!connector) {
      throw new CoreError("not_found", `Connector "${connectorId}" not found.`, 404);
    }
    return this.store.listSyncRuns(principal.tenantId, connectorId);
  }

  /** Replay the fixture connector sync deterministically (read-only). */
  syncConnector(token: string, connectorId: string): ConnectorSyncRun {
    const principal = authenticate(this.store, token);
    authorize(principal, "connector:sync");
    const connector = this.store.getConnector(principal.tenantId, connectorId);
    if (!connector) {
      throw new CoreError("not_found", `Connector "${connectorId}" not found.`, 404);
    }
    if (connector.kind === "dockbridge-custody") {
      const dock = this.dockRecords[connector.id] ?? [];
      return runDockSync(this.store, this.clock, connector, dock);
    }
    if (connector.kind === "wfm-shift") {
      const shift = this.shiftRecords[connector.id] ?? [];
      return runShiftSync(this.store, this.clock, connector, shift);
    }
    const records = this.fixtureRecords[connector.id] ?? [];
    // Replaying cached records is not a source read and must not stamp a live
    // connector as freshly synced. Only fixture posture is replayable here.
    if (connector.mode === "live") {
      throw new CoreError(
        "connector_unavailable",
        "A manual sync does not read the source. A live connector is read by the timed refresh.",
        503,
      );
    }
    return runFixtureSync(this.store, this.clock, connector, records);
  }

  /**
   * Create a new draft policy version from a rule set (owner/admin).
   *
   * The rule set is untrusted request input, so it is fully validated and
   * re-materialised by `validatePolicyRules` before it is ever persisted. This
   * guarantees the stored version can only contain well-formed rules — a
   * malformed rule can never reach `evaluatePolicy` to crash a later decision.
   */
  createPolicyDraft(
    token: string,
    policyId: string,
    rules: unknown,
  ): PolicyVersion {
    const principal = authenticate(this.store, token);
    authorize(principal, "policy:write");
    const policy = this.store.getPolicy(principal.tenantId, policyId);
    if (!policy) {
      throw new CoreError("not_found", `Policy "${policyId}" not found.`, 404);
    }
    const validatedRules = validatePolicyRules(rules);
    const version = this.store.nextPolicyVersionNumber(
      principal.tenantId,
      policyId,
    );
    const createdAt = this.clock.now().toISOString();
    const draft: PolicyVersion = {
      id: `${policyId}_v${version}`,
      tenantId: principal.tenantId,
      policyId,
      version,
      status: "draft",
      rules: validatedRules,
      createdAt,
      digest: ruleSetDigest(validatedRules),
    };
    this.store.putPolicyVersion(draft);
    return draft;
  }

  /** Activate a policy version; supersedes the previously active one (owner/admin). */
  activatePolicyVersion(
    token: string,
    policyId: string,
    versionId: string,
  ): Policy {
    const principal = authenticate(this.store, token);
    authorize(principal, "policy:write");
    const policy = this.store.getPolicy(principal.tenantId, policyId);
    if (!policy) {
      throw new CoreError("not_found", `Policy "${policyId}" not found.`, 404);
    }
    const target = this.store.getPolicyVersion(principal.tenantId, versionId);
    if (!target || target.policyId !== policyId) {
      throw new CoreError(
        "not_found",
        `Policy version "${versionId}" not found for this policy.`,
        404,
      );
    }
    for (const version of this.store.listPolicyVersions(
      principal.tenantId,
      policyId,
    )) {
      if (version.status === "active" && version.id !== versionId) {
        this.store.putPolicyVersion({ ...version, status: "superseded" });
      }
    }
    this.store.putPolicyVersion({ ...target, status: "active" });
    const updated: Policy = { ...policy, activeVersionId: versionId };
    this.store.putPolicy(updated);
    appendAudit(this.store, {
      tenantId: principal.tenantId,
      type: "policy.version_activated",
      actor: this.actorLabel(principal),
      subject: versionId,
      summary: `Policy "${policy.key}" activated version ${target.version}.`,
      references: [policyId, versionId],
      recordedAt: this.clock.now().toISOString(),
    });
    return updated;
  }

  runPolicyTests(
    token: string,
    policyId: string,
    versionId?: string,
  ): PolicyTestResult[] {
    const principal = authenticate(this.store, token);
    authorize(principal, "policy:read");
    const policy = this.store.getPolicy(principal.tenantId, policyId);
    if (!policy) {
      throw new CoreError("not_found", `Policy "${policyId}" not found.`, 404);
    }
    const version = this.store.getPolicyVersion(
      principal.tenantId,
      versionId ?? policy.activeVersionId,
    );
    if (!version) {
      throw new CoreError("not_found", "Policy version not found.", 404);
    }
    const tests = this.store.listPolicyTests(principal.tenantId, policyId);
    return runTests(version, tests);
  }

  /** Replay a stored decision against a chosen policy version (no mutation). */
  simulateDecision(
    token: string,
    decisionId: string,
    policyVersionId: string,
  ): SimulationResult {
    const principal = authenticate(this.store, token);
    authorize(principal, "decision:read");
    authorize(principal, "policy:read");
    const decision = this.store.getDecision(principal.tenantId, decisionId);
    if (!decision) {
      throw new CoreError("not_found", `Decision "${decisionId}" not found.`, 404);
    }
    const snapshot = this.store.getSnapshot(
      principal.tenantId,
      decision.evidenceSnapshotId,
    );
    if (!snapshot) {
      throw new CoreError("not_found", "Evidence snapshot not found.", 404);
    }
    const version = this.store.getPolicyVersion(
      principal.tenantId,
      policyVersionId,
    );
    if (!version) {
      throw new CoreError(
        "not_found",
        `Policy version "${policyVersionId}" not found.`,
        404,
      );
    }
    return simulate(decision, snapshot, version);
  }

  metrics(token: string): MetricsSummary {
    const principal = authenticate(this.store, token);
    authorize(principal, "decision:read");
    // The window comes from the STORE, which is the only thing that knows whether
    // rows have been evicted — the list alone cannot tell a small tenant from a
    // truncated one.
    return computeMetrics(
      this.store.listDecisions(principal.tenantId),
      this.store.decisionBound(principal.tenantId),
    );
  }

  /** The Resolution Assistant's plan for a decision (deterministic). */
  getResolution(token: string, decisionId: string): ResolutionPlan {
    const principal = authenticate(this.store, token);
    authorize(principal, "decision:read");
    const decision = this.store.getDecision(principal.tenantId, decisionId);
    if (!decision) {
      throw new CoreError("not_found", `Decision "${decisionId}" not found.`, 404);
    }
    // A tenant with NO resolution configuration gets the restrictive default:
    // no auto-proposed resolution, operator console as the channel. The default
    // used to be `autoProposeEnabled: true` — an ABSENT configuration switched
    // the most permissive resolution class on, which is the unknown loosening
    // the answer (eighth-round verdict-core finding, 2026-09-05). Absence of a
    // decision is not a decision to propose.
    const config = this.store.getResolutionConfig(principal.tenantId) ?? {
      tenantId: principal.tenantId,
      primaryHardwareChannel: "operator_console" as const,
      autoProposeEnabled: false,
    };
    return buildResolutionPlan(decision, config);
  }

  /**
   * Preview the outcome after the decision's resolvable fixes are (simulated)
   * applied — approval-gated, nothing is executed. No stored state changes.
   */
  simulateResolution(token: string, decisionId: string): ResolutionSimulation {
    const principal = authenticate(this.store, token);
    authorize(principal, "decision:read");
    const decision = this.store.getDecision(principal.tenantId, decisionId);
    if (!decision) {
      throw new CoreError("not_found", `Decision "${decisionId}" not found.`, 404);
    }
    const snapshot = this.store.getSnapshot(
      principal.tenantId,
      decision.evidenceSnapshotId,
    );
    if (!snapshot) {
      throw new CoreError("not_found", "Evidence snapshot not found.", 404);
    }
    const version = this.store.getPolicyVersion(
      principal.tenantId,
      decision.policyVersionId,
    );
    if (!version) {
      throw new CoreError("not_found", "Policy version not found.", 404);
    }
    return runResolutionSimulation(decision, snapshot.evidence, version);
  }

  listWebhookEndpoints(token: string): WebhookEndpoint[] {
    const principal = authenticate(this.store, token);
    authorize(principal, "connector:read");
    return this.store.listWebhookEndpoints(principal.tenantId);
  }

  listWebhookDeliveries(token: string): WebhookDelivery[] {
    const principal = authenticate(this.store, token);
    authorize(principal, "connector:read");
    return this.store.listWebhookDeliveries(principal.tenantId);
  }

  listRemediations(token: string): RemediationAction[] {
    const principal = authenticate(this.store, token);
    authorize(principal, "decision:read");
    return this.store.listRemediations(principal.tenantId);
  }

  /**
   * Approve a remediation request. Approval is simulated only: it records the
   * decision to act, it does NOT execute any change on a source system.
   */
  approveRemediation(token: string, id: string): RemediationAction {
    const principal = authenticate(this.store, token);
    authorize(principal, "remediation:approve");
    const action = this.store.getRemediation(principal.tenantId, id);
    if (!action) {
      throw new CoreError("not_found", `Remediation "${id}" not found.`, 404);
    }
    if (action.status !== "requires_approval") {
      throw new CoreError(
        "validation",
        `Remediation "${id}" is not awaiting approval.`,
        400,
      );
    }
    const approvedAt = this.clock.now().toISOString();
    const approved: RemediationAction = {
      ...action,
      status: "approved_simulated",
      approvedAt,
    };
    this.store.putRemediation(approved);
    appendAudit(this.store, {
      tenantId: principal.tenantId,
      type: "remediation.approved",
      actor: this.actorLabel(principal),
      subject: approved.id,
      summary: `Remediation ${approved.kind} approved (simulated only; no source-system change executed).`,
      references: [approved.decisionId, approved.id],
      recordedAt: approvedAt,
    });
    return approved;
  }

  listAudit(token: string): AuditEvent[] {
    const principal = authenticate(this.store, token);
    authorize(principal, "audit:read");
    return this.store.listAudit(principal.tenantId);
  }

  verifyAudit(token: string): ChainVerification {
    const principal = authenticate(this.store, token);
    authorize(principal, "audit:read");
    return verifyAuditChain(this.store, principal.tenantId);
  }

  /**
   * The public-safe demo API keys. This exists ONLY because the review build
   * ships intentionally-public fixture tokens (`sgk_demo_*`) so reviewers can
   * authenticate against the seeded tenants. It is available only on a core
   * built via `SignalGridCore.demo()`; on any non-demo core it throws, so the
   * production-shaped surface never has an unscoped, raw-token accessor. A real
   * production core would expose only masked `keyReference`s, tenant-scoped and
   * behind `tenant:admin`. There is no `unsafeStore()` / caller-supplied-tenant
   * probe on this class — cross-tenant access is structurally impossible.
   */
  demoApiKeys(): ApiKeyRecord[] {
    if (!this.demoMode) {
      throw new CoreError(
        "forbidden",
        "Demo API keys are only available on a demo-seeded core.",
        403,
      );
    }
    return [...this.store.apiKeys.values()];
  }

  private requireTenant(tenantId: string): Tenant {
    const tenant = this.store.getTenant(tenantId);
    if (!tenant) {
      throw new CoreError("not_found", `Tenant "${tenantId}" not found.`, 404);
    }
    return tenant;
  }

  private actorLabel(principal: Principal): string {
    return `${principal.principalType}:${principal.subjectId}`;
  }
}

export { assertSameTenant };
