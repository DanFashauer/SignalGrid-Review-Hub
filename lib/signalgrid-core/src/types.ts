import type { AttachState, CredentialStrength } from "./attach";
/**
 * SignalGrid product-shaped core — type model.
 *
 * PUBLIC-SAFE: every type in this package describes deterministic, synthetic,
 * fixture-backed data. There are no real credentials, tenant identifiers,
 * customer data, PHI/PII, or live vendor calls anywhere in this module. The
 * connector is fixture-only and read-only. This is a product-SHAPED core for
 * review and validation, not the production core and not production-ready.
 */

// ── Roles & principals ───────────────────────────────────────────────────────

export type Role = "owner" | "admin" | "operator" | "auditor" | "connector";

export type Permission =
  | "decision:evaluate"
  | "decision:read"
  | "policy:read"
  | "policy:write"
  | "connector:read"
  | "connector:sync"
  | "audit:read"
  | "remediation:approve"
  | "session:read"
  | "session:write"
  | "tenant:admin";

export type PrincipalType = "user" | "service";

export interface Principal {
  tenantId: string;
  principalType: PrincipalType;
  subjectId: string;
  role: Role;
  /** Non-secret display reference for the presented key (e.g. "sk_live_demo…a1"). */
  keyReference: string;
}

// ── Core tenant-scoped entities ──────────────────────────────────────────────

export interface Tenant {
  id: string;
  slug: string;
  name: string;
  createdAt: string;
}

export interface User {
  id: string;
  email: string;
  displayName: string;
}

export interface Membership {
  id: string;
  tenantId: string;
  userId: string;
  role: Role;
}

/**
 * Public-safe fixture API key. We never store a real secret — only a stable
 * synthetic token used for local review and a non-secret display reference.
 */
export interface ApiKeyRecord {
  id: string;
  tenantId: string;
  principalType: PrincipalType;
  subjectId: string;
  role: Role;
  /** Synthetic demo token. Public-safe: not a real credential. */
  token: string;
  keyReference: string;
}

export type IdentityState = "enabled" | "disabled" | "unknown";

export interface Identity {
  id: string;
  tenantId: string;
  externalRef: string;
  displayName: string;
  state: IdentityState;
  /** Per connector: what each row of its last listing says about this person, when more than one names them. A rule against any of it fires too. */
  rowReadings?: Readonly<Record<string, Pick<RetainedAccusations, "identityEnabled">>>;
  assignedRole: string;
}

/** Every device ownership shape, as a const array with the union DERIVED from it.
 *  A sweep must be able to enumerate this: the core proof's probe set was
 *  `[true, false, "unknown", ...FRESHNESS_VALUES]`, which contains no ownership
 *  member at all, so a planted `ownerType !== "personal"` clause in
 *  `deriveCriticalSignalsPresent` passed 322/322 assertions undetected
 *  (second-review finding F-C, 2026-09-02). A union cannot be enumerated; an
 *  array can, and deriving the union from the array keeps the two from drifting. */
export const OWNER_TYPES = ["corporate", "personal", "shared", "unknown"] as const;
export type OwnerType = (typeof OWNER_TYPES)[number];
export type ManagementAgent = "intune" | "jamf" | "workspace_one" | "unknown";

export interface Device {
  id: string;
  tenantId: string;
  externalRef: string;
  name: string;
  osPlatform: string;
  osVersion: string;
  ownerType: OwnerType;
  /** Owners a rule must see beside `ownerType`: what other rows of the same listing say and, while it is unknown, what its source said last. */
  otherOwnerTypes?: readonly OwnerType[];
  /** Per connector: what each row of its last listing says about the posture, when it lists the device more than once. A rule against any of it fires too. */
  rowReadings?: Readonly<Record<string, RowReadings>>;
  managementAgent: ManagementAgent;
}

/** Every posture value the rows of one listing name for one device; each sync of the connector that gave them replaces its own. */
export type RowReadings = Pick<RetainedAccusations, "deviceManaged" | "deviceCompliance" | "deviceEncrypted" | "osSupported" | "postureFreshness">;

/** Every workflow risk tier, array-first for the same reason as `OWNER_TYPES`. */
export const RISK_TIERS = ["low", "standard", "elevated", "critical"] as const;
export type RiskTier = (typeof RISK_TIERS)[number];

export interface Workflow {
  id: string;
  tenantId: string;
  key: string;
  name: string;
  riskTier: RiskTier;
}

// ── Connector (fixture-only, read-only) ──────────────────────────────────────

export type ConnectorKind = "microsoft-entra-intune" | "dockbridge-custody" | "wfm-shift";
/** `fixture`: synthetic posture committed to the repo. `live`: posture a caller
 *  fetched from a real read-only source and handed to the core — the core itself
 *  never performs I/O, in either mode. */
export type ConnectorMode = "fixture" | "live";
export type ConnectorStatus = "healthy" | "degraded" | "never_synced";

/**
 * How dock/custody events reach SignalGrid. All are modeled as fixture
 * ingestion here (public-safe, no real hardware or vendor calls):
 *  - app_in_dock: a generic SignalGrid agent embedded in a third-party
 *    dock/cradle firmware,
 *  - vendor_api: polling a dock/locker vendor's existing event API,
 *  - edge_gateway: an on-site gateway relaying events,
 *  - embedded_smartdock: the dedicated SignalGrid SmartDock — SignalGrid
 *    firmware on SignalGrid-designed smart-charging hardware, emitting the full
 *    custody/charge/tamper/dock/badge signal set natively. Optional layer; see
 *    docs/SIGNALGRID_SMARTDOCK.md.
 */
export type ConnectorIngestionMode =
  | "app_in_dock"
  | "vendor_api"
  | "edge_gateway"
  | "embedded_smartdock";

export interface Connector {
  id: string;
  tenantId: string;
  kind: ConnectorKind;
  mode: ConnectorMode;
  /** Present for hardware connectors: documents the (fixture) ingestion path. */
  ingestionMode?: ConnectorIngestionMode;
  /** Read-only least-privilege permission, documented not exercised. */
  permissionScope: string;
  /**
   * Placeholder reference to a secret store entry (e.g. a Key Vault URI). This
   * is NOT a secret and NOT a real reference — it documents where a real
   * credential reference would live in the private production core.
   */
  credentialRef: string;
  status: ConnectorStatus;
  lastSyncAt: string | null;
}

export type SyncStatus = "success" | "partial" | "failed";

export interface ConnectorSyncRun {
  id: string;
  tenantId: string;
  connectorId: string;
  startedAt: string;
  completedAt: string;
  status: SyncStatus;
  recordsProcessed: number;
  signalsNormalized: number;
  note: string;
}

// ── Normalized signals ───────────────────────────────────────────────────────

export type ComplianceState = "compliant" | "non_compliant" | "unknown";
export type Freshness = "fresh" | "stale" | "expired" | "missing" | "unknown";
export type SubjectType = "device" | "identity";

/**
 * Security-baseline (hardening) alignment for a device, normalized from an
 * endpoint-management / posture source that reports against a recognized
 * baseline (e.g. a CIS Benchmark or CIS Controls v8 profile, or an equivalent
 * NIST 800-53 / STIG hardening baseline). Vendor-neutral and public-safe:
 *  - aligned:      meets the device's assigned baseline profile,
 *  - partial:      minor, non-critical control drift,
 *  - drifted:      material drift from the baseline (hardening regressed),
 *  - not_assessed: no baseline scan on record for this device yet,
 *  - unknown:      state could not be determined (fail-safe, never "aligned").
 */
export type BaselineState =
  | "aligned"
  | "partial"
  | "drifted"
  | "not_assessed"
  | "unknown";

/**
 * Was the baseline answer above produced by the RIGHT test? Summarized from the
 * benchmark-selection dimension (docs/BENCHMARK_SELECTION.md), which grades the
 * QUESTION the way `BaselineState` records the ANSWER: which benchmark document
 * graded this device, at what version, from whose content, on what platform,
 * covering how many rules, and whether it is the one this workflow requires.
 *  - confirmed:  the assessment was the right document, honestly sourced,
 *                adequately covered, and the one this work requires,
 *  - misfit:     an AFFIRMATIVE selection failure — a document for another
 *                platform, an empty assessment, a benchmark off this workflow's
 *                requirement, or one the published catalog does not carry. The
 *                alignment answer is unreliable no matter what it says,
 *  - unverified: not established either way (no signal, axes unknown).
 *                Fail-safe: never read as confirmed — and, deliberately, never
 *                matched by the ACTIVE v1 rule either, so a fleet that does not
 *                yet emit this signal is not stepped up on day one.
 */
export type BenchmarkSelectionState = "confirmed" | "misfit" | "unverified";

/**
 * The labor plane's summary for the worker acting on this device, from the
 * shift-context dimension (docs/SHIFT_CONTEXT.md): is this the right TIME and
 * SITE for this worker to be operating? Custody says which badge holds the
 * device; this says whether the workforce-management plane agrees with the
 * moment.
 *  - confirmed:  scheduled now, on the clock, and the site question (if posed)
 *                answered matched,
 *  - misfit:     an AFFIRMATIVE labor mismatch — scheduled-but-clocked-out
 *                (off-the-clock work, or someone else's badge), operating while
 *                neither scheduled nor punched in, or a shift that places the
 *                worker at a different site,
 *  - unverified: not established either way (no signal, axes unknown).
 *                Fail-safe: never read as confirmed. Policy versions 1 to 3 do
 *                not match it; from version 4 (row 17c, DR-075) it steps up.
 */
export type ShiftContextState = "confirmed" | "misfit" | "unverified" | "not_applicable";
/** `not_applicable` means the tenant EXPLICITLY declared it has no labor source (a tenant/estate
 *  configuration value, emitted as a signal) — never silence, never an unreadable reading. */

/**
 * Badge-binding state from the RFID/prox/NFC badge-reader case — whether the
 * assigned worker's credential is physically bound to this shared device at the
 * moment a workflow fires. This is the signal that ties a human to a shared
 * device; vendor-neutral and public-safe (no live reader, no real credential):
 *  - present: the assigned badge is seated in the reader case (bound now),
 *  - removed: the badge was withdrawn (the session should not continue),
 *  - forced:  the badge was forcibly removed / the reader case was tampered,
 *  - absent:  no badge is present (an unbound shared device — not itself a fault),
 *  - unknown: no reader signal (fail-safe; never assumed present).
 */
export type BadgeBindingState =
  | "present"
  | "removed"
  | "forced"
  | "absent"
  | "unknown"
  | "unreadable";

// Physical-custody / DockBridge hardware states (vendor-neutral).
export type CustodyState =
  | "checked_in"
  | "checked_out"
  | "overdue"
  | "exception"
  | "maintenance"
  | "unknown"
  | "unreadable";
export type ChargeState =
  | "charging"
  | "charged"
  | "low"
  | "critical"
  | "not_present"
  | "unknown"
  | "unreadable";
export type TamperState =
  | "none"
  | "suspected"
  | "confirmed"
  | "sensor_unavailable"
  | "unknown"
  | "unreadable";
export type DockState =
  | "occupied"
  | "empty"
  | "reserved"
  | "faulted"
  | "offline"
  | "unknown"
  | "unreadable";
/**
 * DR-043 credential fields on the LIVE evidence path. The vocabularies are
 * attach.ts's own (`AttachState`, `CredentialStrength`) — one vocabulary shared
 * with `puckVerdict`, never a second one — plus `not_applicable`: the category
 * never appeared, so no credential of this kind is in play. That is distinct from
 * `unknown` (a reading was present but unreadable), which raises.
 */
export type AttachEvidence = AttachState | "not_applicable";
export type CredentialStrengthEvidence = CredentialStrength | "not_applicable";
/**
 * Battery HEALTH, which is a different question from `ChargeState`.
 *
 * `chargeState` answers "how full is it right now" — a state charging changes.
 * `batteryHealth` answers "can this battery still hold a shift" — a state
 * charging does NOT change. The distinction is the reason this field exists:
 * without it, a device whose battery can no longer hold charge reports `low`,
 * gets routed the self-service step "dock it and charge it", comes back `low`,
 * and loops forever on a fix that cannot work. `failing` is the state that
 * says the remedy is a battery, not a bay.
 *
 *  - healthy:  holds expected capacity for a shift,
 *  - degraded: measurably reduced capacity but still serviceable — evidence
 *              only, deliberately carrying NO rule (see policy.ts),
 *  - failing:  will not hold a shift; needs replacement, not charging,
 *  - unknown:  no battery-health read.
 *
 * On `unknown`, and stated precisely because an earlier draft of this comment
 * called it "fail-safe" and that was not true. `unknown` is never *labelled*
 * healthy, but no rule keys on it and it is excluded from
 * `deriveCriticalSignalsPresent`, so a device with no health read is *treated*
 * exactly like a healthy one — `allow` / `TRUST_ESTABLISHED`. That matches how
 * every other custody signal handles absence, and it is deliberate: a rule on
 * `unknown` would step up every device in every fleet whose docks cannot measure
 * capacity, which is most of them today. But under this repo's own standard —
 * a grant requires positive confirmation of every input — it is an honest gap,
 * not a safe default, and calling it "fail-safe" would have hidden that.
 */
/**
 * DR-065 (PROPOSED). The six dock-family evidence unions (BadgeBindingState,
 * CustodyState, ChargeState, TamperState, DockState and this one) carry
 * TWO non-answers, and they are different answers:
 *  - `"unknown"`    — SILENCE: no reading of that category arrived at all. This is
 *                     day-one-quiet: a tenant without dock hardware is not stepped up.
 *  - `"unreadable"` — an EMITTED reading was present but nothing in it could be read
 *                     (a value outside the family's domain, or only a good value whose
 *                     clock stamp cannot be ordered). It steps up, exactly as an
 *                     emitted unknown attach / credential reading does under DR-043.
 */
export type BatteryHealthState = "healthy" | "degraded" | "failing" | "unknown" | "unreadable";

/** Every normalized signal category the core evaluates.
 *
 *  Declared as a const ARRAY with the union derived from it, rather than as a bare
 *  union — the same correction `SIGNAL_KINDS` in @workspace/posture-composition
 *  already carries, and for the same reason, now demonstrated twice.
 *
 *  A bare union is invisible at runtime, so nothing can COUNT it. Every document
 *  that wanted to state how many categories exist had to restate the list by hand,
 *  and `docs/WHAT_SIGNALGRID_DOES_TODAY.md` duly drifted: it claimed 13 while the
 *  union held 15, having already been hand-corrected once from an earlier wrong
 *  figure. Deriving the union from the array makes the list enumerable, so
 *  `signalgrid-core-proof.ts` can emit a real count and the figure guard can hold
 *  every document to it. The failure mode is designed out rather than watched for. */
export const SIGNAL_CATEGORIES = [
  "identity_state",
  "device_compliance",
  "device_management",
  "device_encryption",
  "os_support",
  "posture_freshness",
  "custody_state",
  "charge_state",
  "battery_health",
  "tamper_state",
  "dock_state",
  "security_baseline",
  "benchmark_selection",
  "shift_context",
  "badge_binding",
  // DR-043: the credential's own custody and strength (see attach.ts).
  "attach_state",
  "enrollment_strength",
  "credential_read_method",
  // The two launch families the core could not previously represent — found by the
  // 2026-08-10 full-repo scan (PRODUCT_COMPLETION_PLAN §9): device-management-health
  // and local-authority shipped as connectors, proofs and doctrine while the engine
  // had no vocabulary for either. Coarse rollups by design, like security_baseline
  // rolling up the whole CIS engine: the family computes, the core reads the verdict.
  "device_management_health",
  "local_authority",
] as const;

export type SignalCategory = (typeof SIGNAL_CATEGORIES)[number];

/** Rollup of the device-management-health family: is the MANAGEMENT PLANE itself
 *  trustworthy for this device — enrollment live, check-ins fresh, policy on
 *  baseline. `broken` is affirmative (enrollment failed/retired, never checked in);
 *  silence reads as `unknown`, never as healthy. */
export type ManagementHealthState = "healthy" | "degraded" | "broken" | "unknown";

/** Rollup of the local-authority family: may this shared device act on its own
 *  authority right now (offline lease live, clock trusted). Only the two
 *  AFFIRMATIVE values are readable from a signal — `verified` and `withheld` —
 *  absent or unrecognized falls back to `unverified`, the same
 *  silence-is-not-an-answer rule as benchmark_selection and shift_context. */
export type LocalAuthorityGrantState = "verified" | "withheld" | "unverified";

export interface NormalizedSignal {
  id: string;
  tenantId: string;
  connectorId: string;
  subjectType: SubjectType;
  subjectId: string;
  category: SignalCategory;
  value: string | number | boolean | null;
  observedAt: string;
  freshness: Freshness;
  sourceReference: string;
}

// ── Versioned policy engine ──────────────────────────────────────────────────

export type DecisionOutcome = "allow" | "step_up" | "restrict" | "deny";
/** What the device facts under a decision rest on; see `SignalGridCore.decisionBasis`. */
export type DecisionBasis = "live" | "sample" | "unknown";
export type Severity = "low" | "medium" | "high" | "critical";

/** Fields of the normalized decision-evidence context a rule can test. */
/** Every evidence field a policy rule can test. Const array for the same reason
 *  `SIGNAL_CATEGORIES` above is one: the controls documentation claimed "these —
 *  and only these — are the dimensions a policy rule can test today" over a list
 *  of 15 while the union held 18, and no gate could see the difference because a
 *  union cannot be counted. */
export const EVIDENCE_FIELDS = [
  "identityEnabled",
  "deviceManaged",
  "deviceCompliance",
  "deviceEncrypted",
  "osSupported",
  "ownerType",
  "postureFreshness",
  "workflowRiskTier",
  "criticalSignalsPresent",
  "custodyState",
  "chargeState",
  "batteryHealth",
  "tamperState",
  "dockState",
  "baselineState",
  "benchmarkSelectionState",
  "shiftContextState",
  "badgeState",
  "managementHealthState",
  "localAuthorityState",
  "attachState",
  "enrollmentStrength",
  "credentialReadMethod",
] as const;

export type EvidenceField = (typeof EVIDENCE_FIELDS)[number];

export type RuleCondition =
  | { field: "identityEnabled"; equals: boolean | "unknown" }
  | { field: "deviceManaged"; equals: boolean | "unknown" }
  | { field: "deviceEncrypted"; equals: boolean | "unknown" }
  | { field: "osSupported"; equals: boolean | "unknown" }
  | { field: "criticalSignalsPresent"; equals: boolean }
  | { field: "deviceCompliance"; in: ComplianceState[] }
  | { field: "postureFreshness"; in: Freshness[] }
  | { field: "ownerType"; in: OwnerType[] }
  | { field: "workflowRiskTier"; in: RiskTier[] }
  | { field: "custodyState"; in: CustodyState[] }
  | { field: "chargeState"; in: ChargeState[] }
  | { field: "batteryHealth"; in: BatteryHealthState[] }
  | { field: "tamperState"; in: TamperState[] }
  | { field: "dockState"; in: DockState[] }
  | { field: "baselineState"; in: BaselineState[] }
  | { field: "benchmarkSelectionState"; in: BenchmarkSelectionState[] }
  | { field: "shiftContextState"; in: ShiftContextState[] }
  | { field: "badgeState"; in: BadgeBindingState[] }
  | { field: "managementHealthState"; in: ManagementHealthState[] }
  | { field: "localAuthorityState"; in: LocalAuthorityGrantState[] }
  | { field: "attachState"; in: AttachEvidence[] }
  | { field: "enrollmentStrength"; in: CredentialStrengthEvidence[] }
  | { field: "credentialReadMethod"; in: CredentialStrengthEvidence[] };

export interface PolicyRuleSpec {
  id: string;
  description: string;
  /** ALL conditions must hold (logical AND) for the rule to fire. */
  match: RuleCondition[];
  outcome: DecisionOutcome;
  reasonCode: string;
  severity: Severity;
}

export type PolicyVersionStatus = "active" | "superseded" | "draft";

export interface PolicyVersion {
  id: string;
  tenantId: string;
  policyId: string;
  version: number;
  status: PolicyVersionStatus;
  rules: PolicyRuleSpec[];
  createdAt: string;
  /** Deterministic content digest of the rule set (tamper-evidence demo). */
  digest: string;
}

export interface Policy {
  id: string;
  tenantId: string;
  key: string;
  name: string;
  description: string;
  workflowPattern: string;
  activeVersionId: string;
}

// ── Decision evidence, decisions, snapshots ──────────────────────────────────

export interface DecisionEvidence {
  identityEnabled: boolean | "unknown";
  deviceManaged: boolean | "unknown";
  deviceCompliance: ComplianceState;
  deviceEncrypted: boolean | "unknown";
  osSupported: boolean | "unknown";
  ownerType: OwnerType;
  postureFreshness: Freshness;
  workflowRiskTier: RiskTier;
  /** Physical-custody / DockBridge hardware context (default "unknown"). */
  custodyState: CustodyState;
  dockChargeState: ChargeState;
  /**
   * Battery health (default "unknown"). Distinct from `dockChargeState`: this is
   * the state charging cannot change. See BatteryHealthState.
   */
  batteryHealth: BatteryHealthState;
  tamperState: TamperState;
  /**
   * The WORST freshness across the dock-family signals that are actually
   * present (custody, charge, battery health, tamper, dock, badge binding, attach), or
   * "missing" when the device has no dock evidence at all.
   *
   * WHY THIS EXISTS. `runDockSync` already classified each record's age and
   * stamped `freshness` onto every signal it emitted — and `buildEvidence` never
   * read it. A dock that last reported a year ago produced a
   * `tamperState: "none"` indistinguishable from one measured a minute ago, so
   * the verdict rested on a year-old reading with nothing marking it as such.
   * The asymmetry was the giveaway: a dock that HONESTLY reports
   * `sensor_unavailable` steps up, while a dock silent for a year did not.
   *
   * Note what this field is NOT. The obvious fix — degrade a stale value to
   * "unknown" — is wrong and would have relaxed the gateway: an expired
   * `custody_state: "checked_out"` would stop matching `custody-overdue` and a
   * restriction would vanish. Staleness therefore travels as its OWN input and
   * is consumed by the fail-closed backstop, which can only ever move `allow` to
   * `step_up`.
   */
  dockEvidenceFreshness: Freshness;
  /**
   * Dock/SmartDock hardware state (default "unknown"). A `faulted` or `offline`
   * dock means the custody/charge/tamper channel for the device is unreliable,
   * so `allow` should not rest on it. See docs/SIGNALGRID_SMARTDOCK.md.
   */
  dockState: DockState;
  /** Security-baseline (CIS/hardening) alignment for the device (default "unknown"). */
  baselineCompliance: BaselineState;
  /** Whether the baseline answer above came from the RIGHT test (default
   *  "unverified") — see BenchmarkSelectionState. `aligned` + `misfit` means the
   *  device passed a test that does not apply to it. */
  benchmarkSelection: BenchmarkSelectionState;
  /** Labor-plane summary from the shift-context dimension (default "unverified") —
   *  see ShiftContextState. The badge says WHO; this says whether the WFM agrees
   *  it is the right TIME and SITE for them to be operating. */
  shiftContext: ShiftContextState;
  /** Badge-binding state from the RFID/prox badge-reader case (default "unknown"). */
  badgeBinding: BadgeBindingState;
  /** Management-plane health rollup from the device-management-health family
   *  (default "unknown" — silence is not a healthy management plane). */
  managementHealthState: ManagementHealthState;
  /** Local-authority grant rollup (default "unverified" — day-one-quiet until the
   *  connector emits it, like benchmarkSelection and shiftContext). */
  localAuthorityState: LocalAuthorityGrantState;
  /** DR-043: is the credential seated in its receiver. Absent → "not_applicable";
   *  present but unreadable → "unknown", which steps up and never grants. */
  attachState: AttachEvidence;
  /** DR-043: how the worker is ENROLLED. Strong enrollment is the accusing half of
   *  the downgrade rule (see EVIDENCE_VALUE_DOMAINS.enrollment in evidence.ts). */
  enrollmentStrength: CredentialStrengthEvidence;
  /** DR-043: how THIS read arrived. legacy_125khz for a strong-enrolled worker → deny. */
  credentialReadMethod: CredentialStrengthEvidence;
  /** True only when every critical input is present and not degraded. */
  criticalSignalsPresent: boolean;
  /**
   * OWNER DECISION (a), 2026-11-06 — KEEP BOTH. When one family carries two or more
   * DIFFERENT values the core cannot order (the same instant, or a stamp it cannot
   * read), the field above holds the one the SHIPPED rules rank worst, and this lists
   * every value the reader could have answered (good values and the family's
   * unreadable floor included, since the 2026-11-07 reviews), sorted. `evaluatePolicy` runs the
   * active policy once per combination and keeps the most restrictive outcome, so a
   * tenant policy that ranks the members differently still sees the milder one.
   * ABSENT whenever there is no such ambiguity, so every unambiguous snapshot's
   * digest body is byte-identical to before; present, it is inside the digest.
   */
  retainedAccusations?: RetainedAccusations;
  /**
   * ROUND 5 (2026-11-07). The evidence as the PRE-STRICT reader (`Date.parse`, mainline's) read the same signals,
   * once per modelled host offset, each kept as the fields where it DIFFERS from the strict evidence above (the
   * backstop is recomputed on each, never carried). `evaluatePolicy` judges every one with the active policy and
   * keeps the most restrictive outcome, so the verdict is never milder than the pre-strict reader's. `bounded` is
   * set when a stamp's pre-strict reading could not be placed: the policy then bounds the outcome. ABSENT whenever
   * the two readers agree, so every such snapshot's digest body is byte-identical to before.
   */
  preStrictReadings?: PreStrictReadings;
}

/** Round 5: the pre-strict readings of one evidence set (see `DecisionEvidence.preStrictReadings`). */
export interface PreStrictReadings {
  readonly worlds: readonly Partial<Omit<DecisionEvidence, "criticalSignalsPresent" | "retainedAccusations" | "preStrictReadings">>[];
  readonly bounded?: true;
}

/** Owner decision (a): every accusing member a family read, when the core could not order them. */
export interface RetainedAccusations {
  identityEnabled?: readonly (boolean | "unknown")[];
  deviceManaged?: readonly (boolean | "unknown")[];
  deviceEncrypted?: readonly (boolean | "unknown")[];
  ownerType?: readonly OwnerType[];
  osSupported?: readonly (boolean | "unknown")[];
  deviceCompliance?: readonly ComplianceState[];
  postureFreshness?: readonly Freshness[];
  custodyState?: readonly CustodyState[];
  dockChargeState?: readonly ChargeState[];
  batteryHealth?: readonly BatteryHealthState[];
  tamperState?: readonly TamperState[];
  dockState?: readonly DockState[];
  baselineCompliance?: readonly BaselineState[];
  benchmarkSelection?: readonly BenchmarkSelectionState[];
  shiftContext?: readonly ShiftContextState[];
  badgeBinding?: readonly BadgeBindingState[];
  managementHealthState?: readonly ManagementHealthState[];
  localAuthorityState?: readonly LocalAuthorityGrantState[];
  attachState?: readonly AttachEvidence[];
  enrollmentStrength?: readonly CredentialStrengthEvidence[];
  credentialReadMethod?: readonly CredentialStrengthEvidence[];
}

export interface MatchedRule {
  ruleId: string;
  reasonCode: string;
  outcome: DecisionOutcome;
  severity: Severity;
}

export type ReviewStatus = "not_required" | "pending_review" | "reviewed";

export interface EvidenceSnapshot {
  id: string;
  tenantId: string;
  decisionId: string;
  capturedAt: string;
  evidence: DecisionEvidence;
  signalsUsed: NormalizedSignal[];
  policyVersionId: string;
  policyVersion: number;
  sourceReferences: string[];
  /**
   * Which build of the core decision path derived these facts.
   *
   * OPTIONAL, and that is load-bearing rather than lazy: durable rows written before
   * this field existed deserialize without it (`decision-store.ts` casts JSONB with an
   * unchecked `as EvidenceSnapshot`), so a required field would make the type lie about
   * what is actually in the database. Absence means "minted before provenance was
   * stamped" and is surfaced as exactly that — never coerced to 0, never back-dated.
   *
   * Generated by `scripts/generate-core-normalization-version.mjs`; it claims ONE
   * direction only — the same value means the covered core source was byte-identical,
   * a different value means something in the core decision path changed.
   */
  coreNormalizationVersion?: number;
  /** Which digest function minted `digest`. ABSENT = a row minted before the WTF-8 fix
   *  (legacy low-byte FNV); verified with that function, never re-stamped. Any other
   *  value verifies false. Inside the digest body, so stripping it is itself tampering. */
  digestAlg?: "fnv1a64-wtf8";
  /** Deterministic content digest making the snapshot tamper-evident. */
  digest: string;
}

export interface Decision {
  id: string;
  tenantId: string;
  identityId: string;
  deviceId: string;
  workflowId: string;
  outcome: DecisionOutcome;
  policyId: string;
  policyVersionId: string;
  policyVersion: number;
  matchedRules: MatchedRule[];
  reasonCodes: string[];
  signalIds: string[];
  evidenceSnapshotId: string;
  requestContext: Record<string, string>;
  latencyMs: number;
  createdAt: string;
  reviewStatus: ReviewStatus;
  reviewable: boolean;
  explanation: string;
  /** Copied from the evidence snapshot this decision was minted with — never re-read
   *  from the constant, so all carriers report the value that was actually digested. */
  coreNormalizationVersion?: number;
}

// ── Policy tests (fixtures that pin a version's behaviour) ───────────────────

export interface PolicyTest {
  id: string;
  tenantId: string;
  policyId: string;
  name: string;
  evidence: DecisionEvidence;
  expectedOutcome: DecisionOutcome;
  expectedReasonCode?: string;
}

export interface PolicyTestResult {
  testId: string;
  name: string;
  passed: boolean;
  expectedOutcome: DecisionOutcome;
  actualOutcome: DecisionOutcome;
  expectedReasonCode?: string;
  actualReasonCodes: string[];
}

// ── Simulation / replay ──────────────────────────────────────────────────────

export interface SimulationResult {
  decisionId: string;
  storedOutcome: DecisionOutcome;
  simulatedPolicyVersionId: string;
  simulatedPolicyVersion: number;
  simulatedOutcome: DecisionOutcome;
  simulatedReasonCodes: string[];
  simulatedMatchedRules: MatchedRule[];
  changed: boolean;
  /** The (immutable) evidence the replay was evaluated against. */
  evidence: DecisionEvidence;
}

// ── Operator metrics ─────────────────────────────────────────────────────────

export interface MetricsSummary {
  totalDecisions: number;
  byOutcome: Record<DecisionOutcome, number>;
  allowRate: number;
  restrictDenyRate: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  decisionsWithPolicyVersion: number;
  decisionsWithEvidence: number;
  pendingReview: number;
  /** What the fields above were computed over. Past the per-tenant FIFO cap they
   *  describe a WINDOW: `pendingReview` counts DOWN and `restrictDenyRate` drifts. */
  window: MetricsWindow;
}

export interface MetricsWindow {
  /** How many decisions the aggregates above actually looped over. */
  decisionsConsidered: number;
  /** True once the per-tenant FIFO bound has evicted anything: this is a suffix of history. */
  capped: boolean;
  /** The per-tenant retention cap in force. */
  maxPerTenant: number;
  /** Rows whose outcome is outside the union; counted toward restrictDenyRate, never allowRate. */
  unrecognizedOutcomes: number;
}

// ── Remediation requests (approval-gated, always simulated) ──────────────────

export type RemediationKind =
  | "request_device_remediation"
  | "request_posture_refresh"
  | "request_encryption_enforcement"
  | "notify_identity_owner"
  | "notify_security"
  | "request_custody_check"
  | "request_baseline_reapply"
  // DR-043 (Puck 2). A custody CHECK asks somebody to go and look; a session
  // SUSPEND asks the host app to stop the session it is running. They are different
  // requests with different verifications, so folding the second into the first
  // would have made "the suspend landed" unanswerable.
  | "request_session_suspend";

export type RemediationStatus =
  | "requires_approval"
  | "approved_simulated"
  | "dismissed";

/**
 * A proposed follow-up action for a non-allow decision. It is ALWAYS
 * approval-required and ALWAYS simulated — SignalGrid records the request and
 * (when approved) simulates it; it never executes a change on a source system.
 * There is deliberately no "executed" status.
 */
export interface RemediationAction {
  id: string;
  tenantId: string;
  decisionId: string;
  kind: RemediationKind;
  targetType: "device" | "identity" | "workflow";
  targetRef: string;
  reasonCode: string;
  status: RemediationStatus;
  approvalRequired: true;
  simulatedOnly: true;
  requestedAt: string;
  approvedAt: string | null;
  note: string;
}

/**
 * The ANSWER to a `step_up` verdict, recorded against the decision that raised it.
 *
 * The gate can return `step_up`; until this record existed nothing served could say
 * one had been SATISFIED, so a deployment in shadow mode returned a verdict the host
 * app had no way to resolve. One answer per decision, minted only after a
 * cryptographic verification the caller could not fake, and it carries a MASKED
 * credential reference — never the credential.
 *
 * It does not change the decision. A `step_up` stays a `step_up` forever: the
 * evidence it was computed from is immutable, and rewriting a stored verdict because
 * a gesture arrived later would make the audit chain describe something that never
 * happened. The host app reads the answer beside the decision and proceeds.
 */
export interface StepUpAnswer {
  id: string;
  tenantId: string;
  decisionId: string;
  /** The identity the decision was about — never one named by the request. */
  identityId: string;
  method: "webauthn";
  /** A masked reference to the credential that signed. Never the credential. */
  credentialReference: string;
  answeredAt: string;
}

// ── Resolution Assistant (deterministic, approval-gated, simulated) ──────────

export type ResolutionAudience = "worker" | "operator" | "admin" | "system";

export type ResolutionChannel =
  | "device_prompt"
  | "operator_console"
  | "itsm_ticket"
  | "credential_reader"
  | "smart_locker"
  | "notify_owner";

/**
 * How a resolution step may be actioned:
 *  - auto_proposed: low-risk, reversible; the system proposes it automatically
 *    (still approval-gated + simulated — never auto-executed).
 *  - requires_approval: an owner/admin must approve before it is (simulated).
 *  - manual_only: a hard block that needs a person; not self-resolvable.
 */
export type ResolutionClass =
  | "auto_proposed"
  | "requires_approval"
  | "manual_only";

export type ResolutionPathKind = "self_service" | "assisted" | "escalation";

export interface ResolutionStep {
  order: number;
  reasonCode: string;
  audience: ResolutionAudience;
  channel: ResolutionChannel;
  resolutionClass: ResolutionClass;
  action: string;
  /** The reason code this step would clear if completed. */
  clears: string;
}

export interface ResolutionPlan {
  decisionId: string;
  outcome: DecisionOutcome;
  summaryForWorker: string;
  summaryForOperator: string;
  steps: ResolutionStep[];
  /** True when at least one block is auto-proposable/approvable (not all hard)
   *  AND no reason code was left unanswered (see `unresolvedCodes`). */
  autoResolvable: boolean;
  path: ResolutionPathKind;
  /** Reason codes on a non-allow decision that the planner has NO descriptor for,
   *  and therefore no step for. They are carried rather than dropped: while this
   *  list is non-empty the plan is `escalation` and never `autoResolvable`, so a
   *  block the planner cannot answer can no longer read as self-service silence. */
  unresolvedCodes: string[];
}

export interface ResolutionSimulation {
  decisionId: string;
  originalOutcome: DecisionOutcome;
  /** Reason codes whose (simulated) fix was applied in this preview. */
  appliedReasonCodes: string[];
  projectedOutcome: DecisionOutcome;
  projectedReasonCodes: string[];
  /** True when the projected outcome is allow. */
  resolved: boolean;
  note: string;
}

/** Per-organization control over how resolution flows. */
export interface ResolutionConfig {
  tenantId: string;
  /** The organization's primary hardware channel for worker-facing steps. */
  primaryHardwareChannel: ResolutionChannel;
  /** When false, auto_proposed steps are downgraded to requires_approval. */
  autoProposeEnabled: boolean;
}

// ── Webhook delivery (simulated, public-safe) ────────────────────────────────

export type DeliveryStatus = "delivered" | "failed" | "dead_letter";

export interface WebhookEndpoint {
  id: string;
  tenantId: string;
  /** Fixture sink URL (…demo.invalid). No real request is ever made. */
  url: string;
  events: AuditEventType[];
  active: boolean;
  /**
   * Fixture reliability knob: the simulated sink rejects this many attempts
   * before succeeding, so retry/backoff can be demonstrated deterministically.
   */
  failuresBeforeSuccess: number;
  maxAttempts: number;
}

export interface DeliveryAttempt {
  attempt: number;
  status: "ok" | "error";
  simulatedStatusCode: number;
  backoffSeconds: number;
}

export interface WebhookDelivery {
  id: string;
  tenantId: string;
  endpointId: string;
  decisionId: string;
  event: AuditEventType;
  status: DeliveryStatus;
  attempts: DeliveryAttempt[];
  createdAt: string;
}

// ── Audit ledger ─────────────────────────────────────────────────────────────

/**
 * The ledger's whole vocabulary, as a RUNTIME array.
 *
 * It was a bare type union, which no census can count and no guard can check: a
 * caller could append any string it liked and TypeScript's erasure meant nothing
 * downstream could tell. The union is derived from this array instead, so the
 * compile-time and run-time answers cannot disagree.
 *
 * The first seven are the original ledger plus the step_up answer (#869). The last nine are the session-puck
 * lifecycle (DR-043, Puck 6): a credential presented, a dock seated, an identity proven, a
 * posture read, a session opened, the dock broken, the device RETURNED by its holder
 * (Puck 6 — a planned return is not a removal, so it is not recorded as one), the session
 * suspended, the credential revoked. Each is what the system KNEW at that instant,
 * recorded once and never rewritten — the chain digest is over the canonical body, as it
 * already was.
 */
export const AUDIT_EVENT_TYPES = [
  "decision.evaluated",
  "connector.synced",
  "policy.version_activated",
  "evidence.captured",
  "remediation.requested",
  "remediation.approved",
  "decision.step_up_answered",
  "credential.presented",
  "dock.attached",
  "identity.authenticated",
  "posture.observed",
  "session.opened",
  "dock.removed",
  "dock.returned",
  "session.suspended",
  "credential.revoked",
] as const;

export type AuditEventType = (typeof AUDIT_EVENT_TYPES)[number];

/**
 * The nine puck-lifecycle members. They carry a stricter admission rule than the
 * original seven (see `appendAudit`): each must name the decision it evidences, because
 * a lifecycle event with no decision behind it is a log line, not a ledger entry.
 */
export const PUCK_LIFECYCLE_EVENT_TYPES = [
  "credential.presented",
  "dock.attached",
  "identity.authenticated",
  "posture.observed",
  "session.opened",
  "dock.removed",
  "dock.returned",
  "session.suspended",
  "credential.revoked",
] as const;

/** Runtime membership test. A string that is not in the union is not an event type. */
export function isAuditEventType(value: string): value is AuditEventType {
  return (AUDIT_EVENT_TYPES as readonly string[]).includes(value);
}

export interface AuditEvent {
  id: string;
  tenantId: string;
  seq: number;
  type: AuditEventType;
  actor: string;
  subject: string;
  summary: string;
  references: string[];
  recordedAt: string;
  /** Digest of the previous event in this tenant's chain ("genesis" if first). */
  prevDigest: string;
  /** Digest over (prevDigest + canonical event body): tamper-evident chain. */
  digest: string;
}

// ── Evaluate request/response ────────────────────────────────────────────────

export interface EvaluateRequest {
  identityRef: string;
  deviceRef: string;
  workflowKey: string;
  requestContext?: Record<string, string>;
}

export interface EvaluateResult {
  decisionId: string;
  outcome: DecisionOutcome;
  reasonCodes: string[];
  policyId: string;
  policyVersion: number;
  policyVersionId: string;
  evidenceSnapshotId: string;
  matchedRules: MatchedRule[];
  reviewable: boolean;
  latencyMs: number;
  explanation: string;
  /** Copied through from the snapshot. Absent on a decision minted before the stamp
   *  existed — surfaced as "unstamped", never coerced to a number. */
  coreNormalizationVersion?: number;
}

// ── Errors ───────────────────────────────────────────────────────────────────

export type CoreErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "validation"
  | "cross_tenant_denied"
  | "connector_unavailable";

export class CoreError extends Error {
  readonly code: CoreErrorCode;
  readonly status: number;
  constructor(code: CoreErrorCode, message: string, status: number) {
    super(message);
    this.name = "CoreError";
    this.code = code;
    this.status = status;
  }
}
