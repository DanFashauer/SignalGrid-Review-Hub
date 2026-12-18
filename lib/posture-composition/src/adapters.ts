import { deriveFreshness, parseSightingInstant } from "@workspace/integrations/utils/freshness";
import type { ReachabilityVerdict } from "@workspace/integrations/carrier";
import type { LocationVerdict } from "@workspace/integrations/location-services";
import type { VulnVerdict } from "@workspace/integrations/vuln-scan";
import type { NetworkVerdict } from "@workspace/integrations/network-nac";
import type { ThreatVerdict } from "@workspace/integrations/edr-threat";
import type { IdentityRiskVerdict } from "@workspace/integrations/identity-risk";
import type { CustodyVerdict } from "@workspace/integrations/rtls-custody";
import type { PeripheralVerdict } from "@workspace/integrations/peripheral-control";
import type { DlpVerdict } from "@workspace/integrations/data-protection";
import type { CredentialExposureVerdict } from "@workspace/integrations/credential-exposure";
import type { MacosPostureVerdict } from "@workspace/integrations/macos-posture";
import type { OtPostureVerdict } from "@workspace/integrations/ot-posture";
import type { AccessGovernanceVerdict } from "@workspace/integrations/access-governance";
import type { AttestationVerdict } from "@workspace/integrations/device-attestation";
import type { SsoSessionVerdict } from "@workspace/integrations/sso-session";
import type { OAuthConsentVerdict } from "@workspace/integrations/oauth-consent";
import type { TokenBindingVerdict } from "@workspace/integrations/token-binding";
import type { PacsAccessVerdict } from "@workspace/integrations/pacs-access";
import type { AgentIdentityVerdict } from "@workspace/integrations/agent-identity";
import type { AgentBehaviorVerdict } from "@workspace/integrations/agent-behavior";
import type { CustodyBeaconVerdict } from "@workspace/integrations/custody-beacon";
import type { AppUpdateVerdict } from "@workspace/integrations/app-update";
import type { PlatformSsoVerdict } from "@workspace/integrations/platform-sso";
import type { PolicyBindingVerdict } from "@workspace/integrations/policy-binding";
import type { BenchmarkSelectionVerdict } from "@workspace/integrations/benchmark-selection";
import type { ShiftContextVerdict } from "@workspace/integrations/shift-context";
import type { ChangeWindowVerdict } from "@workspace/integrations/change-window";
import type { AppProtectionVerdict } from "@workspace/integrations/app-protection";
import type { BootstrapCredentialVerdict } from "@workspace/integrations/bootstrap-credential";
import type { ChallengeCapabilityVerdict } from "@workspace/integrations/challenge-capability";
import type { SseEgressVerdict } from "@workspace/integrations/sse-egress";
import type { ServiceLifecycleVerdict } from "@workspace/integrations/service-lifecycle";
import type { SessionReadinessVerdict } from "@workspace/integrations/session-readiness";
import type { BreakGlassVerdict } from "@workspace/integrations/break-glass";
import type { CredentialRotationVerdict } from "@workspace/integrations/credential-rotation";
import type { ObservabilityIntegrityVerdict } from "@workspace/integrations/observability-integrity";
import type { LocalAuthorityVerdict } from "@workspace/integrations/local-authority";
import type { LocationCertaintyVerdict } from "@workspace/facility-trust-graph";
import type { DeviceManagementHealthVerdict } from "@workspace/integrations/device-management-health";
import type { LinkUsabilityVerdict } from "@workspace/integrations/link-usability";
import type { ConditionalAccessVerdict } from "@workspace/integrations/graph";
// Type-only, via the "./task-exception" subpath export (wired in the same change
// that adds this adapter). Erased at compile time.
import type * as taskException from "@workspace/integrations/task-exception";
import type {
  DeviceComplianceState,
  DeviceManagementState,
  DeviceRegistrationState,
  GraphPostureSignal,
  IdentityStatus,
  UserRisk,
} from "@workspace/integrations/graph";
import type { Detection } from "@workspace/event-contract";
import { ACTION_RANK } from "./compose";
import type { ComposableSignal, UnifiedAction } from "./types";

/**
 * Adapters that map each dimension's native verdict onto the ONE unified action
 * ladder, so `composeDeviceRisk` can fuse them. Each dimension's action set is a
 * subset of the unified ladder; these adapters keep that mapping in one place and
 * are pure.
 */

export function fromReachability(v: ReachabilityVerdict): ComposableSignal {
  // Reachability actions are already on the unified ladder.
  return { kind: "reachability", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromLocation(v: LocationVerdict): ComposableSignal {
  return { kind: "location", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromVuln(v: VulnVerdict): ComposableSignal {
  return { kind: "vulnerability", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromNetwork(v: NetworkVerdict): ComposableSignal {
  // Network/NAC actions (none|monitor|step_up|restrict) are already on the ladder.
  return { kind: "network", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromThreat(v: ThreatVerdict): ComposableSignal {
  // EDR/EPP threat actions (none|monitor|step_up|alert|restrict|escalate) are
  // already on the unified ladder.
  return { kind: "threat", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromIdentityRisk(v: IdentityRiskVerdict): ComposableSignal {
  // Identity / SSO sign-in-risk actions (none|monitor|step_up|alert|restrict|
  // escalate) are already on the unified ladder.
  return { kind: "identity", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromCustody(v: CustodyVerdict): ComposableSignal {
  // RTLS custody actions (none|monitor|locate|alert|escalate) are already on the
  // unified ladder.
  return { kind: "custody", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromPeripheral(v: PeripheralVerdict): ComposableSignal {
  // Peripheral-control actions (none|monitor|step_up|alert|restrict) are already
  // on the unified ladder.
  return { kind: "peripheral", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromDataProtection(v: DlpVerdict): ComposableSignal {
  // Data-protection / DLP actions (none|monitor|step_up|alert|restrict|escalate)
  // are already on the unified ladder.
  return { kind: "data_protection", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromCredentialExposure(v: CredentialExposureVerdict): ComposableSignal {
  // Credential-exposure actions (none|monitor|step_up|alert|restrict|escalate)
  // are already on the unified ladder. A live high-value secret on the endpoint
  // escalates — contain the blast radius of a device assumed compromised.
  return { kind: "credential_exposure", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromOtPosture(v: OtPostureVerdict): ComposableSignal {
  // OT/IIoT edge-device posture from the grid_collected path (an edge gateway
  // reading a PLC/RTU/HMI that can't run an agent). Actions are already on the
  // unified ladder. Fail-safe: a flat network / exposed protocol / unpatchable
  // device restricts; a stale gateway or unreadable control steps up — an
  // unseen OT device is never fused as secure.
  return { kind: "ot_posture", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromAccessGovernance(v: AccessGovernanceVerdict): ComposableSignal {
  // IAM / access-governance runtime authorization for the identity bound to a
  // badge-checked-out session — "is this principal ALLOWED to do this, and is that
  // grant still governed?". Its actions (none|monitor|step_up|alert|restrict|
  // escalate) are already on the unified ladder. Fail-safe: a leaver/disabled
  // account still transacting escalates; an orphaned account / out-of-scope or
  // decertified entitlement / SoD conflict / expired or unmonitored privilege
  // restricts; standing (not JIT) privilege or a stale certification steps up — an
  // unverified or uncovered grant is never fused as authorized.
  return { kind: "access_governance", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromAttestation(v: AttestationVerdict): ComposableSignal {
  // Hardware-rooted Managed Device Attestation — the top assurance tier. Its
  // actions (none|monitor|step_up|alert|restrict|escalate) are already on the
  // unified ladder. Fail-safe: a cryptographically-PROVEN bad state (attested SIP
  // off → escalate; permissive secure boot → restrict) is the strongest negative;
  // an expected-but-unverifiable/stale attestation steps up; only a proven-healthy
  // fresh attestation contributes 'none', and hardware provably not attestation-
  // capable abstains — an unverified attestation is never fused as attested-secure.
  return { kind: "attestation", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromSsoSession(v: SsoSessionVerdict): ComposableSignal {
  // Live SSO session-binding on a shared, badge-checked-out device. Its actions
  // (none|monitor|step_up|alert|restrict|escalate) are already on the unified
  // ladder. Fail-safe: a leftover session whose subject ≠ the current badge-holder
  // is the strongest negative (a live one escalates, an expired one restricts); an
  // active session bound to nobody restricts; a single-factor / near- or past-expiry
  // / unreadable bound session steps up; only a bound, MFA-backed, fresh session
  // contributes 'none'. No active session is the baseline; unknown is never bound.
  return { kind: "sso_session", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromOAuthConsent(v: OAuthConsentVerdict): ComposableSignal {
  // OAuth-consent / workload-identity — what third-party apps can do ON BEHALF OF
  // the session's principal via a delegated grant. Its actions are already on the
  // unified ladder. Fail-safe: an illicit consent grant (consent-phishing) escalates;
  // a full-access grant not admin-governed restricts; over-scoped / unverified-
  // publisher / unmanaged-workload-secret steps up; only a positively-confirmed
  // governed (or no-) grant contributes 'none'. Unknown is never fused as governed.
  return { kind: "oauth_consent", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromTokenBinding(v: TokenBindingVerdict): ComposableSignal {
  // Token-binding / proof-of-possession — is the session's access token sender-
  // constrained (DPoP/mTLS, bound to a hardware key on THIS device) or a replayable
  // bearer. Its actions are already on the unified ladder. Fail-safe: a bound token
  // whose key belongs to another device escalates (a stolen bound token); an unbound
  // bearer token restricts (replayable); a software-key / unattested / non-audience-
  // restricted / unverified token steps up; only a positively-confirmed sender-
  // constrained token contributes 'none'. Unknown is never fused as bound.
  return { kind: "token_binding", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromPacsAccess(v: PacsAccessVerdict): ComposableSignal {
  // Physical access-control (PACS) — did the badge-holder legitimately badge into
  // this controlled area, are they authorized right now, and is the door secure. Its
  // actions are already on the unified ladder. Fail-safe: a denied/revoked entry or a
  // PACS holder ≠ the checked-out device holder escalates; an anti-passback
  // (tailgating) violation or a forced door restricts; an out-of-schedule/zone entry
  // or a held door steps up; only a positively-confirmed authorized entry at a secure
  // door contributes 'none'. Unknown is never fused as a confirmed physical entry.
  return { kind: "pacs_access", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromAgentIdentity(v: AgentIdentityVerdict): ComposableSignal {
  // Agentic / non-human identity — WHO is taking this action, and if it is not a
  // person, is that identity governed. Its actions are already on the unified ladder.
  // Fail-safe: an unregistered agent, an expired approval, or a standing credential
  // escalates; an over-scoped/unscoped, unrecorded, or never-approved agent restricts;
  // a long-lived credential or pending approval steps up; only a confirmed human, or a
  // fully-governed non-human identity contributes 'none'. A confirmed human contributes
  // 'monitor' — the same healthy tier, without certifying an actor label this dimension
  // cannot verify. Unknown is never fused as governed; an actor we cannot identify never
  // grants.
  return { kind: "agent_identity", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromAgentBehavior(v: AgentBehaviorVerdict): ComposableSignal {
  // Agent BEHAVIOR — is this ACTION sane and authorized, or anomalous. The sibling
  // `agent_identity` asks WHO is acting and whether that identity is governed; this asks
  // whether what they are DOING is in-pattern — the judgment layer a credentialed agent
  // can still violate. Its actions are already on the unified ladder. Fail-safe: a burst
  // volume (a one-line prompt that became tens of thousands of updates) escalates; an
  // action with no authorizing provenance, or one whose blast radius fans out across many
  // resources, restricts; an elevated volume, a first-seen target, a superhuman cadence,
  // or anything unreadable steps up. Only an action positively confirmed in-pattern on
  // every signal — within-baseline volume, familiar target, authorized provenance, scoped
  // blast radius, human-plausible cadence, bridge reachable — contributes 'none'. Judgment
  // we could not verify never grants.
  return { kind: "agent_behavior", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromCustodyBeacon(v: CustodyBeaconVerdict): ComposableSignal {
  // Custody BEACON — asset recovery. The independent, out-of-band channel that still
  // reports when every ONLINE custody signal (rtls, location, reachability, dock-state)
  // has gone dark with the device. Its whole value is the fusion it already performed:
  // in-zone + unreachable is benign (powered off in its bay) → monitor, no alarm;
  // off-premises + dark is high-confidence removal → escalate. Its actions are already on
  // the unified ladder. Fail-safe: only a device positively confirmed in the custody zone,
  // reachable, on a FRESH reading, contributes 'none'; a stale reading, an unknown zone,
  // or anything unreadable raises. It never lowers what the online custody dimensions say.
  return { kind: "custody_beacon", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromAppUpdate(v: AppUpdateVerdict): ComposableSignal {
  // App-update currency — the host app's version graded against the tenant's release
  // manifest (the per-app sibling of the fleet OS floor). Below the enforced floor or
  // a forced update pending contributes `restrict`; behind-but-permitted is a
  // `monitor` nudge; an unmanaged install is untrusted provenance even when current;
  // anything unknowable raises to `step_up`. Its actions are already on the unified
  // ladder, and it never lowers what any other dimension says — SignalGrid gates on
  // currency; distributing the update stays with MDM (docs/APP_UPDATE_CURRENCY.md).
  return { kind: "app_update", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromPlatformSso(v: PlatformSsoVerdict): ComposableSignal {
  // Platform SSO — what the Mac's platform credential is actually worth, vendor
  // "passwordless" labels notwithstanding. Only a user-registered Secure Enclave
  // key / smart card on a clean report contributes `none`; the Password method is a
  // `monitor` note (password-grade), a pre-release web method raises, and a login
  // policy claimed on a method it cannot work with is config drift (`alert` — the
  // tenant believes a control is enforced that the OS is not enforcing). Its
  // actions are already on the unified ladder; it never lowers what the identity
  // dimensions say.
  return { kind: "platform_sso", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromPolicyBinding(v: PolicyBindingVerdict): ComposableSignal {
  // Policy binding — is this device in the RIGHT group/team for what it is?
  // Membership IS the policy binding (Intune dynamic groups, Fleet teams, PACS
  // access levels — docs/POLICY_BINDING.md maps them), so a wrong binding applies
  // the wrong policies silently: unbound is ungoverned (restrict), a too-wide
  // binding is fail-open (restrict), too-narrow is a fail-closed nuisance
  // (monitor), mixed membership breaks targeting at group scale (alert). A correct
  // binding to a policy in REPORT-ONLY mode is `monitor`, not a grant — the device
  // is governed on paper and gated by nothing — and a disabled policy is `restrict`,
  // since it is `unbound` in effect. Its actions are already on the unified ladder;
  // it never lowers what any other dimension says.
  return { kind: "policy_binding", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromBenchmarkSelection(v: BenchmarkSelectionVerdict): ComposableSignal {
  // Benchmark selection — was this device graded against the RIGHT hardening
  // benchmark, from CIS's own published content, on the platform the document
  // targets, covering enough rules to mean anything? The baseline dimension records
  // the ANSWER (`aligned`/`drifted`); this one records whether the QUESTION was
  // sound. A device scored against a superseded or wrong-platform document reports
  // "aligned" and is not hardened — so this dimension raises where the answer alone
  // would have granted. It never lowers what any other dimension says, and it never
  // asserts the device passed: that stays with `baselineCompliance`.
  return { kind: "benchmark_selection", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromLocationCertainty(v: LocationCertaintyVerdict): ComposableSignal {
  // Location certainty — is the fix precise, fresh, healthy, on the CURRENT
  // map, and inside the graph, to the floor the workflow demands? A room-level
  // candidate against a bed-confirmed requirement steps up (scan the wristband)
  // rather than automating — the multi-bed rule. Never lowers what any other
  // dimension says, and never claims WHO or WHAT is at the location — identity,
  // custody, and the labor plane stay with their own dimensions.
  return { kind: "location_certainty", posture: v.state, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromShiftContext(v: ShiftContextVerdict): ComposableSignal {
  // Labor context — is this the right TIME and SITE for this worker to be
  // operating? Custody says which badge holds the device; access-governance says
  // the account is alive; this says the workforce-management plane agrees the
  // worker is scheduled now, on the clock, and where the shift places them.
  // Off-the-clock work on a scheduled shift and off-duty operation both step up
  // (a challenge resolves a borrowed badge without stranding an emergency
  // call-in); an unscheduled clock-in is visible, not blocked. Never lowers what
  // any other dimension says, and never grades WHO holds the badge — that stays
  // with custody.
  return { kind: "shift_context", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromChangeWindow(v: ChangeWindowVerdict): ComposableSignal {
  // Change governance — is this change-class operation running under a record the
  // organization approved, inside the window that record authorizes, by the
  // implementer it names, on a read current enough to be evidence about now? A
  // rejected or cancelled record restricts (the organization holds an explicit
  // denial, the access-governance-decertified class); everything else that fails
  // steps up, because windows slip and emergency work overruns, and stranding an
  // operator mid-change is the worst possible moment to block.
  //
  // NOTE THE ASYMMETRY, which is the whole design: this adapter can only RAISE.
  // There is no "we are in the maintenance window, so relax" rung — that is how
  // change integrations usually work elsewhere, and it would let anyone who can
  // write an ITSM row write themselves a grant. `changeClass` (emergency/standard)
  // is carried as evidence for the human answering the step-up and is never read
  // by the gate.
  return { kind: "change_window", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromAppProtection(v: AppProtectionVerdict): ComposableSignal {
  // App-protection / MAM — is a mobile-application-management protection policy
  // applied, clean and current for the app the worker is using? The management plane
  // (Intune App Protection, Graph managedAppRegistrations) is the system of record; a
  // missing or flagged policy on a SENSITIVE app restricts (corporate data with no
  // MAM containment, the same class the connector emulator scripts as
  // MISSING_MAM_POLICY_SENSITIVE_APP), everything else that fails steps up, and an
  // app affirmatively out of MAM scope grants `none`.
  //
  // NOTE THE ASYMMETRY, which is the whole design: this adapter can only RAISE. There
  // is no "a policy is applied, so relax" rung, and there is no wipe — selective wipe
  // is a deliberate non-feature, kept out of the tree by construction.
  return { kind: "app_protection", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromBootstrapCredential(v: BootstrapCredentialVerdict): ComposableSignal {
  // Credential provenance — did a TEMPORARY bootstrap pass open this session,
  // and is it being used the only way a bootstrap pass may be used
  // (enrollment/recovery, alive, one-time, narrowly scoped, verified issuance)?
  // A bootstrap session beyond enrollment scope restricts — the hard TAP rule —
  // and even a perfectly-used pass reads monitor, because a temporary
  // credential is an elevated state, not a clean one. Never grades the
  // STRENGTH of a standing method (passkey-assurance / platform-sso own that),
  // and never lowers what any other dimension says.
  return { kind: "bootstrap_credential", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromChallengeCapability(v: ChallengeCapabilityVerdict): ComposableSignal {
  // The answerable step-up — could this device+worker pair actually ANSWER the
  // challenge a workflow's step_up would pose? READY contributes nothing;
  // UNANSWERABLE alerts (an operator-scale provisioning defect: the remedy
  // path is a dead end, so fix enrollment or swap the device before a doomed
  // challenge); a blind spot monitors. Deliberately NEVER a step_up of its
  // own — a dimension about challenge efficacy must not prescribe the very
  // challenge it just reported impossible — and never lowers what any other
  // dimension says: it grades the REMEDY, not the trust.
  return { kind: "challenge_capability", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromSseEgress(v: SseEgressVerdict): ComposableSignal {
  // The mandated edge path — is this device's traffic actually traversing the
  // deployment's SSE, or egressing raw while every console reads "protected"?
  // network-nac owns LAN admission and edr-threat owns the endpoint agent;
  // this is the same blind-spot doctrine on the egress plane. Protected
  // contributes nothing; disabled/never-installed alert (operator-scale
  // provisioning defects); a bypass or an uncorroborated tunnel claim steps
  // up; unposed mandates stay silent. Never lowers what any other dimension
  // says.
  return { kind: "sse_egress", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromBreakGlass(v: BreakGlassVerdict): ComposableSignal {
  // Was this emergency override ACCOUNTABLE? Not whether it should have been allowed
  // — it already happened, and the host application granted it.
  //
  // ITS CEILING IS `alert`, LOWER THAN EVERY OTHER DIMENSION HERE, and that is the
  // point rather than a limitation. Every other family can at least step up. This one
  // cannot, because stepping up on an emergency override means inserting friction
  // between a clinician and a patient, and no governance value justifies that. The
  // override is graded after the fact, for the compliance owner, never against the
  // person at the bedside.
  //
  // The posture rides along because `accountable` and `unassessed` both look calm
  // from the action alone: one is a reviewed, justified, time-boxed override, the
  // other is a deployment whose break-glass programme reported nothing at all.
  return { kind: "break_glass", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromSessionReadiness(v: SessionReadinessVerdict): ComposableSignal {
  // Is the app this worker needs actually USABLE right now — the tap-to-app question,
  // consumed as an input rather than reproduced. `app-update` grades a version's
  // currency and stability; `link-usability` asks whether the network link carries
  // traffic; this asks the only question the worker cares about, which is whether the
  // thing they tapped for is working.
  //
  // Its actions are already on the unified ladder and its ceiling is `restrict` —
  // never escalate, never deny. A slow or unmeasured app is an operational fact, not
  // evidence of an intrusion, and this dimension has no standing to end a shift over a
  // broker delay.
  //
  // THE POSTURE MATTERS MORE THAN THE ACTION HERE, which is why it rides along.
  // `unassessed` is a deployment whose endpoints nobody instrumented or whose DEX plane
  // is down — no bad news and no news — while `ready` is a corroborated measurement.
  // A consumer reading only the action would report both as fine, which is exactly the
  // green-dashboard failure this dimension exists to prevent.
  return { kind: "session_readiness", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromCredentialRotation(v: CredentialRotationVerdict): ComposableSignal {
  // Is the secret this actor is presenting still inside its OWN rotation policy?
  // `credential-exposure` sees a secret that LEAKED, `token-binding` sees one that is
  // replayable, `bootstrap-credential` sees a temporary pass being used as a pass.
  // A four-hundred-day-old service secret that has never leaked is invisible to all
  // three, which is the whole reason this dimension exists.
  //
  // Its actions are already on the unified ladder and its ceiling is `restrict`, never
  // escalate: an overdue key is a hygiene fact about the credential, not evidence of an
  // intrusion, and a dimension that could escalate on date arithmetic alone would be a
  // blunt instrument wired to a clock.
  //
  // THE POSTURE RIDES ALONG because the action alone cannot distinguish the two clean
  // states. `rotation_not_applicable` (a correctly-classified short-lived credential)
  // and `rotation_current` (a static secret genuinely inside its window) both emit
  // `none`, and they are different facts about how much was actually established.
  return { kind: "credential_rotation", posture: v.posture, action: v.action as UnifiedAction, reason: v.reasonCodes[0] ?? "CREDENTIAL_ROTATION" };
}

export function fromObservabilityIntegrity(v: ObservabilityIntegrityVerdict): ComposableSignal {
  // When a decision is about to rest on the ABSENCE of a reported problem, is that
  // absence an observation or a gap? `session-readiness` already covers a telemetry
  // plane that goes SILENT; this covers the one that is reachable, current and
  // healthy-looking while carrying one record in a hundred.
  //
  // Its actions are already on the unified ladder and its ceiling is `restrict`, never
  // escalate: a sampled stream is a limit on what silence can support, not an intrusion.
  //
  // THE POSTURE RIDES ALONG for the reason this dimension exists at all. `evidence_sound`
  // and `evidence_reduced` are both "no bad news", and a consumer reading only the
  // action would treat a 1%-sampled stream and a full-fidelity one as the same evidence.
  // They are not: one supports "that did not happen" and the other does not.
  return { kind: "observability_integrity", posture: v.posture, action: v.action as UnifiedAction, reason: v.reasonCodes[0] ?? "OBSERVABILITY_INTEGRITY" };
}

export function fromLocalAuthority(v: LocalAuthorityVerdict): ComposableSignal {
  // May this device act on its OWN authority right now, and did it ever establish that
  // authority since it last booted? `signalgrid-core/continuity.ts` reconciles offline
  // decisions after they exist; this is the gate in front of them.
  //
  // Its actions are already on the unified ladder and its ceiling is `restrict`, never
  // escalate and never deny: a device that cannot act alone is narrowed to recovery,
  // because the worker standing at it may be the person who can unlock it.
  //
  // THE POSTURE RIDES ALONG because `awaiting_unlock` is operationally different from
  // every other restrict in the fabric. It is fixed by a human walking over and typing a
  // passcode — an errand, not an investigation — and a consumer reading only `restrict`
  // would route it like a compromise.
  return { kind: "local_authority", posture: v.posture, action: v.action as UnifiedAction, reason: v.reasonCodes[0] ?? "LOCAL_AUTHORITY" };
}

export function fromServiceLifecycle(v: ServiceLifecycleVerdict): ComposableSignal {
  // Does the SERVICE plane still agree with the ACCOUNT plane that this principal is
  // here? `access-governance` grades accountStatus and `active` is its clean state —
  // but a tenant reclaims the licence first (it bills monthly) and disables the account
  // second (it costs nothing), so a functional leaver reads `active` until a
  // cadence-based IGA sync catches up. This is the second witness that contradicts it.
  //
  // Its actions are already on the unified ladder and its ceiling is `restrict`, never
  // escalate: it RELAYS a lifecycle fact and access-governance OWNS lifecycle authority,
  // so a relayed fact must not outrank its owner. A service plan assigned after an
  // unsuperseded departure restricts; entitlements outliving a recorded closure, and a
  // stripped principal with no closure recorded anywhere, step up.
  //
  // TWO OUTCOMES CARRY ACTION `none` AND MEAN DIFFERENT THINGS, which is exactly why
  // the posture rides along here rather than the action alone: `consistent` is
  // corroboration, `unassessed` is a deployment with no licensing bridge, and
  // `deferred` is this dimension standing down because access-governance already
  // carries the concern. A consumer reading only the action would call all three fine.
  return { kind: "service_lifecycle", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromDeviceManagementHealth(v: DeviceManagementHealthVerdict): ComposableSignal {
  // Management-plane health — is this device still under EFFECTIVE management, and on
  // the baseline it was assigned. This is what gives the other device signals an
  // expiry: a device that stopped checking in reports its last-known posture forever.
  // Its actions are already on the unified ladder. Fail-safe: a retired or failed
  // enrollment, or a device no compliance policy covers, restricts; a detected but
  // unremediated defect alerts; drift, a stale or absent check-in on EITHER delivery
  // channel, a remediation script that could not run, an unreachable plane, and anything
  // unreadable step up. Only a device confirmed fresh on the MDM channel + fresh (or
  // confirmed agent-less) on the agent channel + remediation-healthy + on-baseline +
  // covered + enrolled + reachable contributes 'none' — a management plane we could not
  // reach never grants.
  return { kind: "device_management_health", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromLinkUsability(v: LinkUsabilityVerdict): ComposableSignal {
  // Link usability — is the network link this device is sitting on actually carrying
  // traffic. `network-nac` answers "was it admitted"; this answers whether that
  // admission is still worth anything, which is what gives every OTHER dimension's
  // freshness claim its expiry: a bridge that answers over an associated-but-unusable
  // link returns a stale read wearing a fresh timestamp. Its actions are already on the
  // unified ladder. Fail-safe, with the severity inversion the dimension exists for: an
  // ASSOCIATED link the bridge affirmatively reports is carrying nothing alerts, above a
  // device that is plainly not associated, because the honest failure is the safer one.
  // Sticky or flapping roaming, degraded latency, an unreachable controller, a
  // self-contradictory report, and anything unreadable step up. Only a link confirmed
  // associated + carrying traffic + stable (or roam-less) + latency-nominal +
  // capability-reported + controller-reachable contributes 'none'.
  return { kind: "link_usability", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromTaskException(v: taskException.TaskExceptionVerdict): ComposableSignal {
  // Task-exception state from the execution system behind a shared frontline device —
  // did the system raise an exception about the WORK, and is anyone on it. This is the
  // one witness that watches every confirm, so it is where the fabric learns that the
  // person-to-device binding certified by badge/session/custody did not hold where the
  // work actually happened. Its actions are already on the unified ladder. Fail-safe:
  // an assignment mismatch (the executing worker/device differs from the assigned one)
  // or a bypassed required verification restricts; a failed verification or an open
  // inventory exception alerts — and acknowledged/resolution-task-created do NOT
  // soften either, because a ticket is not a fix; a failed RF transaction, a
  // self-contradictory report, an unreachable execution system, and anything
  // unreadable step up; a bridge-derived stall or a RESOLVED exception contributes
  // 'monitor' — watched, never granted. Only a stream confirmed exception-free +
  // lifecycle-free + on an affirmative task state + system-reachable + fully parsed
  // contributes 'none'. An unread task stream is never fused as clean work.
  return { kind: "task_exception", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

export function fromMacosPosture(v: MacosPostureVerdict): ComposableSignal {
  // macOS endpoint-hardening from the grid_collected path (signalgrid-mcp). Its
  // actions (none|monitor|step_up|alert|restrict|escalate) are already on the
  // unified ladder. Fail-safe: a disabled control restricts, and an unverifiable
  // control steps up — an unreadable Mac is never fused as compliant.
  return { kind: "device_posture", posture: v.posture, action: v.recommendedAction as UnifiedAction, reason: v.reasonCode };
}

/** Cross-domain detection severity → unified action. */
export function fromDetection(d: Detection): ComposableSignal {
  const action: UnifiedAction =
    d.severity === "critical" ? "escalate" : d.severity === "high" ? "restrict" : d.severity === "medium" ? "alert" : "monitor";
  return { kind: "detection", posture: d.code, action, reason: d.reason };
}

/**
 * How stale an MDM posture record may be before the grant it supports is no longer
 * current. Seven days: an Intune-managed device syncs far more often than that under
 * any default policy, so a week without a sync is a device that has dropped out of
 * management's view rather than one that merely missed a check-in. The
 * microsoft-graph sandbox proof has modelled the same seven days since it was written.
 */
const DEVICE_POSTURE_STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Each Graph field's declared domain, as an exhaustive `Record<Union, true>` (the
 * FRESHNESS_SEVERITY pattern) so a union member added without being listed here is a
 * compile error. A value OUTSIDE the domain — a new Graph enum member, case drift, a
 * missing field — reads as that field's `unknown`. Before this, every rule below was a
 * `=== known-bad | "unknown"` test, so an out-of-domain value matched nothing and fell
 * through to COMPLIANT_MANAGED. `Object.hasOwn`, not `in`: "constructor" and
 * "__proto__" are not known values.
 */
const IDENTITY_STATUS_DOMAIN: Record<IdentityStatus, true> = { enabled: true, disabled: true, unknown: true };
const USER_RISK_DOMAIN: Record<UserRisk, true> = { none: true, low: true, medium: true, high: true, unknown: true };
const COMPLIANCE_STATE_DOMAIN: Record<DeviceComplianceState, true> = {
  compliant: true, non_compliant: true, in_grace_period: true, missing: true, unknown: true,
};
const MANAGEMENT_STATE_DOMAIN: Record<DeviceManagementState, true> = { managed: true, unmanaged: true, retire_pending: true, unknown: true };
const REGISTRATION_STATE_DOMAIN: Record<DeviceRegistrationState, true> = { registered: true, not_registered: true, unknown: true };

function inDomain<T extends string>(domain: Record<T, true>, value: unknown): T | "unknown" {
  return typeof value === "string" && Object.hasOwn(domain, value) ? (value as T) : "unknown";
}

/**
 * Device posture (Graph/MDM) → unified action. Fail-safe and ORDER-PROOF: every
 * matching condition contributes a candidate action, and the STRONGEST (highest
 * rank on the unified ladder) wins — so a severe concern is never diluted by a
 * calmer one that happens to be checked later. Ranks: escalate > restrict > alert >
 * step_up, so e.g. a high-risk user (alert) on an unmanaged device (step_up)
 * composes to `alert`, and any non-compliant/disabled state outranks both.
 *
 * A GRANT REQUIRES POSITIVE CONFIRMATION OF EVERY INPUT. This function previously
 * tested only five specific bad values and let everything else fall through to
 * `{ action: "none", reason: "COMPLIANT_MANAGED" }`. Every Graph field carries an
 * `"unknown"` member, `deviceComplianceState` also carries `"in_grace_period"`,
 * `deviceManagementState` also carries `"retire_pending"` — and
 * `deviceRegistrationState` was never read at all. All of them contributed nothing
 * and composed to an affirmative claim that the device was compliant and managed.
 *
 * Measured over the full 900-state input space before the fix: 216 states composed
 * to `none`, of which 213 were NOT positively confirmed on every input — a grant
 * path 72x wider than the three genuinely-clean states. That inverts golden rule 2
 * (an unknown or unreachable signal must raise assurance, never lower it) and the
 * reason code made it worse: `COMPLIANT_MANAGED` asserted managed-and-compliant for
 * a device whose management state was unreadable.
 *
 * Unknowns FORECLOSE a grant but never deny — `step_up` throughout, never
 * `restrict`. An unreadable signal is not evidence of wrongdoing, and denying on one
 * would strand a clinician mid-shift over an API timeout. The sibling
 * `fromMacosPosture` already drew this line ("an unreadable Mac is never fused as
 * compliant"), and `macos-posture/types.ts` states it in the type itself: "null =
 * enrollment state could not be determined (unknown, not 'unmanaged')". This adapter
 * now matches. After the fix only the three fully-confirmed states grant.
 *
 * `deviceLastSeenAt` IS NOW ONE OF THOSE INPUTS. It was the last field on the signal
 * that this function did not read — carried from `lastSyncDateTime` by the connector,
 * normalized, and consulted by nothing — so a device whose MDM record was last synced
 * years ago, still stating compliant/managed/registered, composed to `COMPLIANT_MANAGED`
 * and action `none`. Every other field was confirmed; the one that says WHEN they were
 * confirmed was not. That is the same "a grant requires positive confirmation of every
 * input" rule this note already states, applied to the input it had missed.
 *
 * NO CLOCK IS READ. The signal carries its own `observedAt` — the instant the connector
 * made the read — so the age is entirely internal to the record and this function stays
 * pure and deterministic. `deriveFreshness` is the shared body, so a sighting dated
 * AFTER the read resolves to `unknown` (which raises) rather than to maximally fresh.
 */
export function fromDevicePosture(raw: GraphPostureSignal): ComposableSignal {
  const s = {
    ...raw,
    identityStatus: inDomain(IDENTITY_STATUS_DOMAIN, raw.identityStatus),
    userRisk: inDomain(USER_RISK_DOMAIN, raw.userRisk),
    deviceComplianceState: inDomain(COMPLIANCE_STATE_DOMAIN, raw.deviceComplianceState),
    deviceManagementState: inDomain(MANAGEMENT_STATE_DOMAIN, raw.deviceManagementState),
    deviceRegistrationState: inDomain(REGISTRATION_STATE_DOMAIN, raw.deviceRegistrationState),
  };
  const candidates: Array<{ action: UnifiedAction; reason: string }> = [];

  // AFFIRMATIVE CONCERNS — a known-bad fact was reported.
  if (s.identityStatus === "disabled") candidates.push({ action: "escalate", reason: "IDENTITY_DISABLED" });
  if (s.deviceComplianceState === "non_compliant") candidates.push({ action: "restrict", reason: "DEVICE_NON_COMPLIANT" });
  if (s.userRisk === "high") candidates.push({ action: "alert", reason: "USER_RISK_HIGH" });
  if (s.deviceManagementState === "unmanaged") candidates.push({ action: "step_up", reason: "DEVICE_UNMANAGED" });
  if (s.deviceManagementState === "retire_pending") candidates.push({ action: "step_up", reason: "DEVICE_RETIRE_PENDING" });
  if (s.deviceRegistrationState === "not_registered") candidates.push({ action: "step_up", reason: "DEVICE_NOT_REGISTERED" });
  if (s.deviceComplianceState === "missing") candidates.push({ action: "step_up", reason: "COMPLIANCE_MISSING" });
  if (s.deviceComplianceState === "in_grace_period") candidates.push({ action: "step_up", reason: "COMPLIANCE_IN_GRACE_PERIOD" });

  // UNCONFIRMED INPUTS — not bad news, but not good news either, and a grant needs
  // good news on every input. Each is enumerated separately rather than collapsed
  // into one catch-all so the evidence names WHICH signal could not be confirmed.
  if (s.identityStatus === "unknown") candidates.push({ action: "step_up", reason: "IDENTITY_STATE_UNKNOWN" });
  if (s.userRisk === "unknown") candidates.push({ action: "step_up", reason: "USER_RISK_UNKNOWN" });
  if (s.deviceComplianceState === "unknown") candidates.push({ action: "step_up", reason: "COMPLIANCE_STATE_UNKNOWN" });
  if (s.deviceManagementState === "unknown") candidates.push({ action: "step_up", reason: "MANAGEMENT_STATE_UNKNOWN" });
  if (s.deviceRegistrationState === "unknown") candidates.push({ action: "step_up", reason: "REGISTRATION_STATE_UNKNOWN" });
  // STALE and UNKNOWN are separate reasons on purpose: "the record is old" and "the
  // record does not say when it was current" are different things for whoever reads the
  // evidence, and collapsing them would hide which one happened. Both `step_up`, both
  // for the same reason as every other unconfirmed input above — an unread freshness is
  // not bad news, but it is not the good news a grant needs either.
  {
    const seen = deriveFreshness(s.deviceLastSeenAt, parseSightingInstant(s.observedAt), DEVICE_POSTURE_STALE_AFTER_MS);
    if (seen === "stale") candidates.push({ action: "step_up", reason: "DEVICE_POSTURE_STALE" });
    if (seen === "unknown") candidates.push({ action: "step_up", reason: "DEVICE_LAST_SEEN_UNKNOWN" });
  }

  const winner = candidates.reduce<{ action: UnifiedAction; reason: string }>(
    (max, c) => (ACTION_RANK[c.action] > ACTION_RANK[max.action] ? c : max),
    { action: "none", reason: "COMPLIANT_MANAGED" },
  );

  const posture =
    winner.action === "none"
      ? "compliant"
      : winner.action === "escalate"
        ? "identity_blocked"
        : winner.action === "restrict"
          ? "non_compliant"
          : "degraded";
  return { kind: "device_posture", posture, action: winner.action, reason: winner.reason };
}

const CONDITIONAL_ACCESS_ACTIONS: ReadonlySet<string> = new Set(["none", "step_up", "restrict"]);

export function fromConditionalAccess(v: ConditionalAccessVerdict): ComposableSignal {
  // Entra Conditional Access — what the sign-in's enforced CA policies said (#253's
  // evaluateConditionalAccess). Its ladder (none / step_up / restrict) is a subset of the
  // unified one and passes through. An action outside that set, or a verdict that is not
  // an object, is not an answer: it raises to step_up and never composes to allow.
  const action = v && typeof v === "object" && CONDITIONAL_ACCESS_ACTIONS.has(v.recommendedAction as string)
    ? (v.recommendedAction as UnifiedAction)
    : "step_up";
  const reason = v && typeof v === "object" && typeof v.reasonCode === "string" ? v.reasonCode : "CA_MALFORMED";
  return { kind: "conditional_access", posture: reason, action, reason };
}
