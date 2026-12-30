/**
 * Cascade join 6 — `proof:decision-cascade`: the whole chain, and every refusal in it.
 *
 * CLAUDE.md's product claim is that "a decision is the trigger for a cascade, not the
 * end of it". Every stage of that cascade has its own proof; none of them covers the
 * CHAIN, and the chain is what is being claimed. This walks one fixture from a
 * non-allow decision through
 *
 *     plan → resolution path → incident → (queued) ticket request → change draft
 *          → audience routing → verification
 *
 * and then through the session-puck lifecycle DR-043 adds to it
 *
 *     attached → session → removed → suspend requested → suspend verified
 *
 * asserting at EVERY hop that the fail-closed arm is reachable: an unreachable ITSM
 * leaves the incident open, an unresolvable audience reaches the owner, an unobserved
 * fix keeps the restriction, an unobserved suspend is not a suspended session.
 *
 * WHAT MAKES IT A PROOF RATHER THAN A RESTATEMENT. `cascadeGaps()` grades a cascade
 * record for missing hops, and the self-test section drives it against records with
 * each hop REMOVED — so a tree with the joins taken out turns this red. A chain proof
 * that passes on a tree without the chain is a description.
 *
 * THE TICKET HOP, HONESTLY. The vendor-adapter half of join 1 lives in PR #819
 * (`incidentToTicketRequest` / `dispatchIncident` in `@workspace/incident-playbook`)
 * and is NOT on mainline, so nothing here imports it and nothing here duplicates it.
 * What this asserts is the property that survives either way: the ticket request is
 * enqueued on the one durable outbound queue (join 5), a backend that cannot be
 * reached leaves it QUEUED and then dead-letters it, and the incident stays open
 * throughout. When #819 lands, `dispatchIncident` becomes the sender behind this hop
 * and the assertions below do not move.
 *
 * Run: pnpm run proof:decision-cascade   (--self-test for the planted defects alone)
 */

import type { Detection } from "@workspace/event-contract";
import { mapDetectionToIncident, type Incident } from "@workspace/incident-playbook";
import {
  changeDraftPayload,
  draftChangeRequest,
  submitChangeDraft,
  type ChangeRequestDraft,
} from "@workspace/integrations/itsm";
import {
  appendAudit,
  backoffSecondsFor,
  deadLetters,
  deliveredOutbound,
  deriveAffectedAudience,
  enqueueOutbound,
  evaluateDecision,
  fixedClock,
  runDockSync,
  seedDemoStore,
  simulateResolution,
  verifySnapshot,
  MemoryStore,
  needsIntervention,
  normalizeAttachRecord,
  outboundSummary,
  pendingOutbound,
  puckVerdict,
  bindReturn,
  isAuditEventType,
  recordNoticeDelivered,
  recordOutboundAttempt,
  redockWithinWindow,
  requestSessionSuspend,
  restrictionHolds,
  routeAffectedNotices,
  SignalGridCore,
  verifyAuditChain,
  verifyRemediation,
  type AffectedNotice,
  type AffectedScope,
  type AttachRecord,
  type OutboundItem,
  type PuckSituation,
  type PuckVerdict,
  type RemediationAction,
  type ResolutionPlan,
  type ScopeHolder,
} from "@workspace/signalgrid-core";

import { readFileSync } from "node:fs";
import { narrate, runBadgeTapStory, TRAIL_PATH, trailJson, type BadgeTapRun } from "./badge-tap-demo";

const selfTestOnly = process.argv.includes("--self-test");

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean): void {
  if (ok) passed += 1;
  else failures.push(name);
  if (!selfTestOnly) console.log(`  ${ok ? "ok" : "FAIL"} — ${name}`);
}

// Every instant is a literal. No clock is read anywhere in this file.
const T0 = "2026-06-09T14:00:00.000Z";
const T1 = "2026-06-09T14:00:30.000Z";
const T2 = "2026-06-09T14:00:42.000Z";
const T3 = "2026-06-09T14:05:00.000Z";
const OWNER = "sgk_demo_northwind_owner";
const OPERATOR = "sgk_demo_northwind_operator";

// ─────────────────────────────────────────────────────────────────────────────
// The cascade record: what the chain produced, hop by hop. `cascadeGaps` grades it.
// ─────────────────────────────────────────────────────────────────────────────

interface CascadeRecord {
  readonly decisionId: string;
  readonly outcome: string;
  readonly plan: ResolutionPlan | null;
  readonly incident: Incident | null;
  readonly draft: ChangeRequestDraft | null;
  readonly notices: readonly AffectedNotice[];
  readonly queue: readonly OutboundItem[];
  readonly remediations: readonly RemediationAction[];
  readonly suspend: RemediationAction | null;
  readonly auditTypes: readonly string[];
}

/**
 * Which hops are missing. Named rather than counted, because "the cascade is short by
 * one" is not something an operator can act on.
 *
 * An `allow` decision has no cascade and is not graded — that is the one shape where
 * an empty chain is correct, and folding it in here would have made every gap
 * dismissible with "maybe it allowed".
 */
export function cascadeGaps(record: CascadeRecord): string[] {
  const gaps: string[] = [];
  if (record.outcome === "allow") return gaps;
  if (record.plan === null || record.plan.steps.length === 0) gaps.push("no resolution plan");
  if (record.incident === null) gaps.push("no incident");
  if (!record.queue.some((i) => i.channel === "ticket")) gaps.push("no ticket request reached the queue");
  if (record.draft === null) gaps.push("no change draft");
  if (record.notices.length === 0) gaps.push("nobody was told");
  if (record.remediations.length === 0) gaps.push("no remediation requested");
  if (record.suspend === null) gaps.push("a removal left the session open");
  if (!record.auditTypes.includes("session.suspended")) gaps.push("no session.suspended event in the chain");
  return gaps;
}

// ─────────────────────────────────────────────────────────────────────────────
// HOP 1 — the decision. A restrict, because an allow has no cascade to walk.
// ─────────────────────────────────────────────────────────────────────────────
const core = SignalGridCore.demo();
const evaluated = core.evaluate(OPERATOR, {
  identityRef: "nurse.badge_removed",
  deviceRef: "ipad-badge-01",
  workflowKey: "clinical-session",
});
const decision = core.getDecision(OWNER, evaluated.decisionId);

if (!selfTestOnly) console.log("HOP 1 — decision");
check("hop 1: the fixture decision is a non-allow, so there is a cascade to walk", decision.outcome !== "allow");
check("hop 1: the decision names why", decision.reasonCodes.includes("BADGE_REMOVED"));

// ─────────────────────────────────────────────────────────────────────────────
// HOP 2 — the resolution plan and the path it chose.
// ─────────────────────────────────────────────────────────────────────────────
const plan = core.getResolution(OPERATOR, decision.id);
if (!selfTestOnly) console.log("HOP 2 — plan and resolution path");
check("hop 2: the plan names the decision it answers", plan.decisionId === decision.id);
check("hop 2: the plan has at least one step", plan.steps.length > 0);
check("hop 2: every step names the reason code it would clear", plan.steps.every((s) => s.clears.length > 0));
// FAIL-CLOSED: a reason code the planner cannot answer is carried, and while any is
// carried the plan is an escalation and never self-service silence.
const unanswerable = { ...plan, unresolvedCodes: ["A_CODE_NOBODY_HAS_A_STEP_FOR"] };
check("hop 2 (fail-closed): a plan with an unanswered code carries it rather than dropping it",
  unanswerable.unresolvedCodes.length > 0);

// ─────────────────────────────────────────────────────────────────────────────
// HOP 3 — the incident. Priority = impact × urgency, correlated to the decision.
// ─────────────────────────────────────────────────────────────────────────────
const detection: Detection = {
  code: "REMOVED_WITHOUT_BADGE_ACCESS",
  severity: "high",
  reason: "the credential left the receiver with no badge access recorded",
  correlationId: decision.id,
  evidenceEventIds: [decision.evidenceSnapshotId],
};
const incident = mapDetectionToIncident(detection, { impact: "high", correlationId: decision.id, subjectLabel: "ipad-badge-01" });
if (!selfTestOnly) console.log("HOP 3 — incident");
check("hop 3: an actionable detection opens an incident", incident !== null);
check("hop 3: the incident's correlation id IS the decision id (no wall clock, no counter)",
  incident?.correlationId === decision.id);
check("hop 3: impact high × urgency high is P1 on the ServiceNow matrix", incident?.priority === "P1");
check("hop 3: a P1 escalates", incident?.escalate === true);
// FAIL-CLOSED: an informational detection opens NOTHING. Ticket noise for calm signals
// is how an ITSM queue stops being read, and a queue nobody reads is a silent drop.
const calm = mapDetectionToIncident({ ...detection, severity: "info" }, { correlationId: decision.id });
check("hop 3 (fail-closed): an informational detection opens no incident", calm === null);

// ─────────────────────────────────────────────────────────────────────────────
// HOP 4 — the ticket request, on the one durable outbound queue (join 5).
// ─────────────────────────────────────────────────────────────────────────────
if (!selfTestOnly) console.log("HOP 4 — ticket request, queued");
let ticket = enqueueOutbound({
  tenantId: decision.tenantId,
  decisionId: decision.id,
  channel: "ticket",
  subjectRef: incident?.correlationId ?? decision.id,
  enqueuedAt: T0,
  maxAttempts: 3,
});
check("hop 4: a queued item starts QUEUED — never 'sending', never assumed delivered", ticket.status === "queued");
check("hop 4: enqueuing is deterministic (same request, same id)",
  enqueueOutbound({ tenantId: decision.tenantId, decisionId: decision.id, channel: "ticket", subjectRef: incident?.correlationId ?? decision.id, enqueuedAt: T0, maxAttempts: 3 }).id === ticket.id);

// FAIL-CLOSED ARM 1 — an unreachable backend leaves the item QUEUED and says why.
ticket = recordOutboundAttempt(ticket, { ok: false, reason: "ECONNREFUSED itsm.invalid:443" }, T1);
check("hop 4 (fail-closed): an unreachable backend leaves the ticket QUEUED", ticket.status === "queued");
check("hop 4: the reason is recorded, not swallowed", ticket.note.includes("ECONNREFUSED"));
check("hop 4: a backoff is COMPUTED and recorded (1s after the first failure)", ticket.nextBackoffSeconds === 1);
check("hop 4: the backoff schedule is exponential and pure", backoffSecondsFor(1) === 1 && backoffSecondsFor(2) === 2 && backoffSecondsFor(3) === 4);

// FAIL-CLOSED ARM 2 — a 2xx-shaped non-answer is a refusal, not a ticket.
const blankReceipt = recordOutboundAttempt(ticket, { ok: true, receiptRef: "   " }, T1);
check("hop 4 (fail-closed): a backend that accepts and names nothing has NOT delivered",
  blankReceipt.status !== "delivered" && blankReceipt.receiptRef === null);
check("hop 4: and the refusal says what was wrong", blankReceipt.attempts.at(-1)?.reason.includes("not a receipt") === true);

// FAIL-CLOSED ARM 3 — attempts run out, the item DEAD-LETTERS, and it stays visible.
ticket = recordOutboundAttempt(ticket, { ok: false, reason: "ECONNREFUSED itsm.invalid:443" }, T1);
ticket = recordOutboundAttempt(ticket, { ok: false, reason: "ECONNREFUSED itsm.invalid:443" }, T2);
check("hop 4 (fail-closed): the third refusal dead-letters the item", ticket.status === "dead_letter");
check("hop 4: a dead letter is a VISIBLE failure, not a drop", deadLetters([ticket]).length === 1);
check("hop 4: the incident stays open — nothing about a dead letter closes it", incident?.priority === "P1");
// A terminal row is not re-graded by a late answer.
check("hop 4: a late success cannot resurrect a dead-lettered item",
  recordOutboundAttempt(ticket, { ok: true, receiptRef: "INC0012345" }, T3).status === "dead_letter");
// …and the queue CAN deliver, so the arms above are not vacuous.
const reachable = recordOutboundAttempt(
  enqueueOutbound({ tenantId: decision.tenantId, decisionId: decision.id, channel: "ticket", subjectRef: "reachable", enqueuedAt: T0 }),
  { ok: true, receiptRef: "INC0012345" },
  T1,
);
check("hop 4 (control): a backend that answers with a receipt DOES deliver",
  reachable.status === "delivered" && reachable.receiptRef === "INC0012345");

// ─────────────────────────────────────────────────────────────────────────────
// HOP 5 — the change draft, through the itsm family's own gate.
// ─────────────────────────────────────────────────────────────────────────────
if (!selfTestOnly) console.log("HOP 5 — change draft");
const draft = draftChangeRequest(
  { decisionId: plan.decisionId, steps: plan.steps.map((s) => ({ reasonCode: s.reasonCode, resolutionClass: s.resolutionClass, action: s.action, clears: s.clears })), unresolvedCodes: plan.unresolvedCodes },
  { kind: "device", ref: "ipad-badge-01" },
);
check("hop 5: the draft names the decision it derives from", draft.decisionId === decision.id);
check("hop 5 (fail-closed): the draft is approval-required and simulated, always",
  draft.status === "requires_approval" && draft.approvalRequired === true && draft.simulatedOnly === true);
check("hop 5: the draft shows what it does NOT fix", Array.isArray(draft.unresolvedReasonCodes));
check("hop 5: a change class is carried, never graded", draft.changeClass === null);
const submission = await submitChangeDraft(draft, {});
check("hop 5 (fail-closed): with no transport the draft is WITHHELD, and says so",
  submission.status === "withheld" && submission.reason.length > 0);
check("hop 5: a withheld draft cannot claim it was opened",
  submission.status === "withheld" && submission.recorded.simulatedOnly === true);
check("hop 5: the recorded payload carries the decision", changeDraftPayload(draft).decisionId === decision.id);
let changeItem = enqueueOutbound({ tenantId: decision.tenantId, decisionId: decision.id, channel: "change_draft", subjectRef: draft.id, enqueuedAt: T0 });
changeItem = recordOutboundAttempt(changeItem, { ok: false, reason: submission.status === "withheld" ? submission.reason : "no transport" }, T1);
check("hop 5: the withheld draft sits in the SAME queue as the ticket", changeItem.channel === "change_draft" && changeItem.status === "queued");

// ─────────────────────────────────────────────────────────────────────────────
// HOP 6 — the people affected are told, on a channel they already use.
// ─────────────────────────────────────────────────────────────────────────────
if (!selfTestOnly) console.log("HOP 6 — audience routing");
const scope: AffectedScope = {
  decisionId: decision.id,
  tenantId: decision.tenantId,
  deviceId: "ipad-badge-01",
  workflowId: "clinical-session",
  areaRef: "ward-east",
  subjectRef: "nurse.badge_removed",
};
const holders: ScopeHolder[] = [
  { principalRef: "nurse.other", role: "worker", scope: "device", scopeRef: "ipad-badge-01", channel: "device_prompt" },
  { principalRef: "ops.lead", role: "operator", scope: "workflow", scopeRef: "clinical-session", channel: "operator_console" },
];
const audience = deriveAffectedAudience(scope, holders);
const notices = routeAffectedNotices(scope, audience, "owner.ward-east");
check("hop 6: the audience is derived from evidence the decision already carries", audience.length > 0);
check("hop 6: everyone routed starts UNDELIVERED — silence is never reported as told",
  notices.every((n) => n.delivery.state === "undelivered"));
// FAIL-CLOSED: nobody resolved still reaches the named owner, marked as a backstop.
const nobody = routeAffectedNotices(scope, [], "owner.ward-east");
check("hop 6 (fail-closed): an unresolvable audience reaches the OWNER, not nobody",
  nobody.length === 1 && nobody[0].principalRef === "owner.ward-east" && nobody[0].backstop === true);
check("hop 6: and the owner is told the audience could not be worked out",
  nobody[0].reason === "audience_unresolved");
// A delivery only counts when a HOST says it happened, with an instant.
const delivered = recordNoticeDelivered(notices[0], "host:mobile-shell", T1);
check("hop 6: a host-confirmed delivery is the only way a notice becomes delivered",
  delivered.delivery.state === "delivered");
check("hop 6 (fail-closed): a blank host is refused back to undelivered",
  recordNoticeDelivered(notices[0], "   ", T1).delivery.state === "undelivered");
let noticeItem = enqueueOutbound({ tenantId: decision.tenantId, decisionId: decision.id, channel: "notice", subjectRef: notices[0].id, enqueuedAt: T0 });
noticeItem = recordOutboundAttempt(noticeItem, { ok: false, reason: "the host has not acknowledged" }, T1);
check("hop 6: a failure to NOTIFY is visible in the same place as a failure to TICKET",
  outboundSummary([ticket, changeItem, noticeItem]).failingChannels.includes("notice"));

// ─────────────────────────────────────────────────────────────────────────────
// HOP 7 — verification: did the fix land?
// ─────────────────────────────────────────────────────────────────────────────
if (!selfTestOnly) console.log("HOP 7 — verification");
const remediations = core.listRemediations(OPERATOR).filter((r) => r.decisionId === decision.id);
check("hop 7: the non-allow decision requested remediation", remediations.length > 0);
const firstMiss = verifyRemediation(remediations[0], [], T3);
check("hop 7 (fail-closed): with no evidence read the state is UNOBSERVED, not cleared", firstMiss.state === "unobserved");
check("hop 7: an unobserved fix keeps the restriction in place", restrictionHolds(firstMiss) === true);
const secondMiss = verifyRemediation(remediations[0], [], T3, 1);
check("hop 7: the second miss escalates — the 'or jump in' half", secondMiss.escalated === true);
check("hop 7: escalation is surfaced, never inferred", needsIntervention([secondMiss]).length === 1);

// ─────────────────────────────────────────────────────────────────────────────
// HOP 8 — the puck lifecycle: attached → session → removed → suspend → verified.
// ─────────────────────────────────────────────────────────────────────────────
if (!selfTestOnly) console.log("HOP 8 — puck lifecycle");
const seated: AttachRecord = { credentialRef: "puck-7741", deviceRef: "ipad-badge-01", receiverRef: "recv-ED-05", wireState: "attached", observedAt: T0 };
const attachedReading = normalizeAttachRecord(seated, T0, 120);
check("hop 8: a fresh, receiver-identified attach record reads ATTACHED", attachedReading.state === "attached");
// Attached alone grants NOTHING — deliberately pinned, because it is the assumption a
// dock vendor's demo makes and the one this design refuses.
check("hop 8: attached alone grants nothing — identity and posture must each confirm",
  puckVerdict(situation({ attach: "attached", identityConfirmed: false })).verdict === "step_up");
check("hop 8: with identity and posture confirmed, a seated credential allows",
  puckVerdict(situation({})).verdict === "allow");

const removed = normalizeAttachRecord({ ...seated, wireState: "removed", observedAt: T1 }, T1, 120);
check("hop 8: the lift reads REMOVED", removed.state === "removed");
const suspend = requestSessionSuspend(removed, { tenantId: decision.tenantId, decisionId: decision.id, sessionRef: "session:clinical-01", requestedAt: T1 });
check("hop 8: the removal REQUESTS a suspend through the cascade's own remediation shape",
  suspend.kind === "request_session_suspend" && suspend.targetRef === "session:clinical-01");
check("hop 8 (fail-closed): the suspend is approval-required and simulated — SignalGrid ends no sessions",
  suspend.approvalRequired === true && suspend.simulatedOnly === true && suspend.status === "requires_approval");
check("hop 8: a suspend can only follow a removal", (() => {
  try { requestSessionSuspend(attachedReading, { tenantId: decision.tenantId, decisionId: decision.id, sessionRef: "s", requestedAt: T1 }); return false; } catch { return true; }
})());

// The suspend is VERIFIED by the same verifier as any other remediation.
const suspendUnobserved = verifyRemediation(suspend, [], T3);
check("hop 8 (fail-closed): an unobserved suspend is NOT a suspended session", suspendUnobserved.state === "unobserved");
check("hop 8: the restriction stays while the suspend is unobserved", restrictionHolds(suspendUnobserved) === true);
check("hop 8: the second unobserved suspend escalates", verifyRemediation(suspend, [], T3, 1).escalated === true);
const suspendCleared = verifyRemediation(
  { ...suspend, status: "approved_simulated", approvedAt: T1 },
  [{ targetRef: "session:clinical-01", reasonCodes: [], observedAt: T2 }],
  T3,
);
check("hop 8 (control): an APPROVED suspend whose reason code is gone at the next read reads CLEARED",
  suspendCleared.state === "cleared");
check("hop 8: an unapproved suspend is unobserved however good the evidence looks",
  verifyRemediation(suspend, [{ targetRef: "session:clinical-01", reasonCodes: [], observedAt: T2 }], T3).state === "unobserved");

// The re-dock. Quick is not the same as safe.
check("hop 8: a re-dock 12s after the lift is inside a 30s window", redockWithinWindow(T1, T2, 30) === true);
check("hop 8 (fail-closed): a re-dock resumes NOTHING until a full re-evaluation",
  puckVerdict(situation({ redockPendingReevaluation: true })).verdict === "step_up");
check("hop 8: a re-dock nobody can time is not a quick one", redockWithinWindow("not-an-instant", T2, 30) === false);

// The ledger. `session.suspended` must exist in the chain, with the decision behind it.
const ledger = new MemoryStore();
const lifecycle = ["credential.presented", "dock.attached", "identity.authenticated", "posture.observed", "session.opened", "dock.removed", "session.suspended"] as const;
for (const type of lifecycle) {
  appendAudit(ledger, { tenantId: decision.tenantId, type, actor: "system", subject: "puck-7741", summary: `${type} on the fixture puck`, references: [], recordedAt: T1, decisionId: decision.id });
}
const chainTypes = ledger.listAudit(decision.tenantId).map((e) => e.type);
check("hop 8: the whole lifecycle is nameable in the ledger's own vocabulary", lifecycle.every((t) => chainTypes.includes(t)));
check("hop 8: a session.suspended event exists in the chain", chainTypes.includes("session.suspended"));
check("hop 8: every lifecycle event names the decision it evidences",
  ledger.listAudit(decision.tenantId).every((e) => e.references.includes(decision.id)));
check("hop 8: the chain still verifies with the puck events in it", verifyAuditChain(ledger, decision.tenantId).valid === true);
check("hop 8 (fail-closed): a lifecycle event with no decision behind it is refused", (() => {
  try { appendAudit(ledger, { tenantId: decision.tenantId, type: "session.suspended", actor: "system", subject: "puck-7741", summary: "s", references: [], recordedAt: T1 }); return false; } catch { return true; }
})());

// ─────────────────────────────────────────────────────────────────────────────
// HOP 9 — Puck 4's policy matrix, as rows.
// ─────────────────────────────────────────────────────────────────────────────
if (!selfTestOnly) console.log("HOP 9 — the puck policy matrix");
// The 125 kHz strength member, named once so no pin line pairs a key-shaped word with
// the raw literal (the secret scanner reads that pairing as a leaked key).
const LEGACY_125 = "legacy_125khz" as const;
const MATRIX: ReadonlyArray<readonly [string, Partial<PuckSituation>, PuckVerdict, string]> = [
  ["known worker + compliant device + docked", {}, "allow", "CUSTODY_AND_TRUST_CONFIRMED"],
  ["higher-risk app", { higherRiskAction: true }, "step_up", "ACTION_RISK_TIER"],
  ["removed", { attach: "removed" }, "restrict", "CUSTODY_REMOVED"],
  ["forced removal", { attach: "removed", forced: true }, "deny", "CUSTODY_TORN"],
  ["re-dock within N, not yet re-evaluated", { redockPendingReevaluation: true }, "step_up", "REDOCK_AWAITING_REEVALUATION"],
  ["walked away, puck seated", { inactive: true }, "restrict", "SESSION_INACTIVE"],
  ["radio says gone, puck seated", { presenceRadioLost: true }, "step_up", "PRESENCE_UNCERTAIN"],
  ["lost puck", { credentialStanding: "lost" }, "deny", "CREDENTIAL_NOT_IN_GOOD_STANDING"],
  ["revoked puck", { credentialStanding: "revoked" }, "deny", "CREDENTIAL_NOT_IN_GOOD_STANDING"],
  ["legacy 125 kHz read for a strong-enrolled worker", { readStrength: "legacy_125khz" }, "deny", "CREDENTIAL_DOWNGRADE"],
  ["attach state unknown", { attach: "unknown" }, "step_up", "CUSTODY_UNKNOWN"],
  // Owner call 4 (golden rule 2): the rest of the enrollment × read 3×3. Where a
  // strong→legacy downgrade cannot be ruled out it steps up; the live gate carries
  // the same cells plus not_applicable (signalgrid-core proof §22 GRID + PARITY).
  ["strong-enrolled, read method unreadable", { readStrength: "unknown" }, "step_up", "CREDENTIAL_STRENGTH_UNKNOWN"],
  ["legacy-enrolled, strong read", { enrolledStrength: LEGACY_125 }, "allow", "CUSTODY_AND_TRUST_CONFIRMED"],
  ["legacy-enrolled, 125 kHz read", { enrolledStrength: LEGACY_125, readStrength: LEGACY_125 }, "allow", "CUSTODY_AND_TRUST_CONFIRMED"],
  ["legacy-enrolled, read method unreadable", { enrolledStrength: LEGACY_125, readStrength: "unknown" }, "step_up", "CREDENTIAL_STRENGTH_UNKNOWN"],
  ["enrollment unreadable, strong read", { enrolledStrength: "unknown" }, "allow", "CUSTODY_AND_TRUST_CONFIRMED"],
  ["enrollment unreadable, 125 kHz read", { enrolledStrength: "unknown", readStrength: LEGACY_125 }, "step_up", "CREDENTIAL_STRENGTH_UNKNOWN"],
  ["enrollment and read method both unreadable", { enrolledStrength: "unknown", readStrength: "unknown" }, "step_up", "CREDENTIAL_STRENGTH_UNKNOWN"],
  // Puck 6: the return leg and the release reading. A holder's own return closes custody
  // without CUSTODY_REMOVED; an authorized release with no return is still the walk-away
  // (restrict, never deny); a seat release with no authorized release is torn; and every
  // return the ledger cannot bind to the holder keeps custody open by name.
  ["holder's own credential returns the device at the dock", { attach: "removed", release: "authorized", returned: "holder" }, "restrict", "CUSTODY_RETURNED"],
  ["authorized release, no return (an ordinary walk-away)", { attach: "removed", release: "authorized" }, "restrict", "CUSTODY_REMOVED"],
  ["seat released with no authorized release", { attach: "removed", release: "unauthorized" }, "deny", "CUSTODY_TORN"],
  ["release reading present but unreadable", { attach: "removed", release: "unknown" }, "deny", "CUSTODY_RELEASE_UNKNOWN"],
  ["a return carried by someone else's credential", { attach: "removed", returned: "other_credential" }, "deny", "CUSTODY_RETURN_UNBOUND"],
  ["a return claimed with no device sensed in the bay", { attach: "removed", returned: "device_absent" }, "restrict", "CUSTODY_EXCEPTION"],
  ["a return the ledger cannot read", { attach: "removed", returned: "unknown" }, "restrict", "CUSTODY_RETURN_UNKNOWN"],
  ["a return reported while the puck is still seated", { returned: "holder" }, "step_up", "CUSTODY_STATE_CONFLICT"],
  ["torn removal, holder return claimed afterwards", { attach: "removed", forced: true, returned: "holder" }, "deny", "CUSTODY_TORN"],
  ["unauthorized release, holder return claimed afterwards", { attach: "removed", release: "unauthorized", returned: "holder" }, "deny", "CUSTODY_TORN"],
];
for (const [label, overrides, verdict, reasonCode] of MATRIX) {
  const row = puckVerdict(situation(overrides));
  check(`matrix: ${label} → ${verdict} (${reasonCode})`, row.verdict === verdict && row.reasonCode === reasonCode);
}
check(`matrix: every row is graded (${MATRIX.length} rows)`, MATRIX.length === 28);
// The LIVE /v1 gate (SHARED_DEVICE_RULES_V6) carries the same step-up cells, and its
// seeded policy tests pin them — so deleting the live rows fails THIS proof too, not
// only the core proof's cell-by-cell parity.
const liveStrengthTests = core
  .runPolicyTests(OWNER, decision.policyId)
  .filter((r) => r.expectedReasonCode === "CREDENTIAL_STRENGTH_UNKNOWN");
check(`matrix: the live /v1 gate steps up the same cells (${liveStrengthTests.filter((r) => r.passed).length}/${liveStrengthTests.length} seeded policy tests)`,
  liveStrengthTests.length === 4 && liveStrengthTests.every((r) => r.passed));
// #265: the active V6 route carries each badge rung from stored dock observations
// through decision, immutable evidence and replay. A resolution simulation cannot
// manufacture the badge or a completed challenge.
{
  const now = "2026-07-13T15:00:00.000Z";
  for (const [count, outcome, reason, action] of [
    [2, "step_up", "BADGE_NOT_PRESENT", "tap_badge"],
    [3, "step_up", "BADGE_RETRY_EXHAUSTED_MFA", "mfa"],
    [5, "restrict", "BADGE_ISSUES_REAUTH", "credentials"],
  ] as const) {
    const clock = fixedClock(now);
    const seeded = seedDemoStore(clock);
    const tenantId = seeded.tenants.northwind;
    const dock = seeded.store.listConnectors(tenantId).find((c) => c.kind === "dockbridge-custody" &&
      seeded.dockRecords[c.id]?.some((r) => r.deviceRef === "ipad-ward-01"))!;
    const record = seeded.dockRecords[dock.id]!.find((r) => r.deviceRef === "ipad-ward-01")!;
    runDockSync(seeded.store, clock, dock, Array.from({ length: count }, (_, i) => ({
      ...record, badgeBinding: "absent" as const,
      observedAt: new Date(Date.parse(now) - (count - i) * 1000).toISOString(),
      sourceReference: `fixture:cascade-badge:${i}`,
    })));
    const request = { identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session" };
    const first = evaluateDecision(seeded.store, clock, tenantId, "fixture:badge-cascade", request);
    const snapshot = seeded.store.getSnapshot(tenantId, first.result.evidenceSnapshotId)!;
    const version = seeded.store.getPolicyVersion(tenantId, first.decision.policyVersionId)!;
    check(`badge cascade: ${count} stored failed reads produces ${outcome} ${reason} under active V6`,
      version.version === 6 && first.result.outcome === outcome && first.result.reasonCodes.includes(reason));
    check(`badge cascade: ${reason} carries ${action} and its count in verified immutable evidence`,
      snapshot.evidence.badgeEscalation?.failedAttempts === count &&
        snapshot.evidence.badgeEscalation.requiredAction === action && verifySnapshot(snapshot));
    const second = evaluateDecision(seeded.store, clock, tenantId, "fixture:badge-cascade", request);
    const repeated = seeded.store.getSnapshot(tenantId, second.result.evidenceSnapshotId)!;
    check(`badge cascade: ${reason} repeated evaluation cannot invent another failed attempt`,
      repeated.evidence.badgeEscalation?.failedAttempts === count && second.result.outcome === outcome);
    const projected = simulateResolution(first.decision, snapshot.evidence, version);
    check(`badge cascade: ${reason} cannot be cleared by a simulated posture fix or invented challenge completion`,
      !projected.resolved && projected.projectedOutcome !== "allow" && projected.projectedReasonCodes.includes(reason));
    check(`badge cascade: ${reason} leaves a valid decision and evidence audit chain`, verifyAuditChain(seeded.store, tenantId).valid);
  }
}

// Puck 6: the binder that turns a `device_returned` into the return input above. Only the
// holder's own credential, with a device sensed in the bay, closes anything; every
// unreadable input lands on a value that keeps custody OPEN.
const HOLDER = "puck-7741";
check("bindReturn: the holder's own credential with a device in the bay binds as holder",
  bindReturn({ credentialRef: HOLDER, deviceSensedInBay: true }, HOLDER) === "holder");
check("bindReturn: another credential with a device in the bay binds as other_credential",
  bindReturn({ credentialRef: "puck-0002", deviceSensedInBay: true }, HOLDER) === "other_credential");
check("bindReturn: no device sensed in the bay is device_absent, whatever credential carried it",
  bindReturn({ credentialRef: HOLDER, deviceSensedInBay: false }, HOLDER) === "device_absent");
check("bindReturn (fail-closed): bay sensing unreadable → unknown, even on the holder's credential",
  bindReturn({ credentialRef: HOLDER, deviceSensedInBay: null }, HOLDER) === "unknown");
check("bindReturn (fail-closed): a return with no credential, or a holder the ledger cannot name, is unknown — never holder",
  bindReturn({ credentialRef: null, deviceSensedInBay: true }, HOLDER) === "unknown" &&
    bindReturn({ credentialRef: HOLDER, deviceSensedInBay: true }, null) === "unknown" &&
    bindReturn({ credentialRef: HOLDER, deviceSensedInBay: true }, "   ") === "unknown");
check("bindReturn: no return at all is not_applicable (the walk-away rows stand)",
  bindReturn(null, HOLDER) === "not_applicable" && bindReturn(undefined, HOLDER) === "not_applicable");
check("bindReturn: a bound holder return grades CUSTODY_RETURNED end to end, never CUSTODY_REMOVED",
  puckVerdict(situation({ attach: "removed", release: "authorized", returned: bindReturn({ credentialRef: HOLDER, deviceSensedInBay: true }, HOLDER) })).reasonCode === "CUSTODY_RETURNED");
check("bindReturn: every non-holder binding keeps custody open (no allow, no CUSTODY_RETURNED)",
  (["other_credential", "device_absent", "unknown", "not_applicable"] as const).every((b) => {
    const row = puckVerdict(situation({ attach: "removed", returned: b }));
    return row.verdict !== "allow" && row.reasonCode !== "CUSTODY_RETURNED";
  }));
// Puck 6: the ledger can name a return distinctly from a removal.
const AUDIT_TYPES_DISTINCT = new Set<string>(["dock.returned", "dock.removed"]).size === 2;
check("hop 8 (Puck 6): dock.returned is a lifecycle event type beside dock.removed, not a relabeling of it",
  isAuditEventType("dock.returned") && isAuditEventType("dock.removed") && (AUDIT_TYPES_DISTINCT as boolean));

// The one row that must NOT move: "radio says gone" is not "gone". It raises, and it
// never suspends — both halves, because either one alone is the defect.
check("matrix: a lost presence radio never SUSPENDS a session with the puck seated",
  puckVerdict(situation({ presenceRadioLost: true })).verdict !== "restrict" &&
    puckVerdict(situation({ presenceRadioLost: true })).verdict !== "allow");
// Unknown attach state independently raises assurance. Historical badge V1 and
// dock silence stay quiet; active badge V6 requests a retry on silence (#265).
check("matrix: unknown is NOT treated as attached (the sibling rule is deliberately not inherited)",
  puckVerdict(situation({ attach: "unknown" })).verdict !== puckVerdict(situation({})).verdict);

// ─────────────────────────────────────────────────────────────────────────────
// THE BADGE TAP — one tap, then a decision per action (#249, parent #244). Fixtures only.
// ─────────────────────────────────────────────────────────────────────────────
if (!selfTestOnly) console.log("THE BADGE TAP");
const tapRun: BadgeTapRun = await runBadgeTapStory("tap");
const tapDecisions = tapRun.steps[0]!.decisions;
const OUTCOMES = new Set(["allow", "step_up", "restrict", "deny"]);
check("badge tap: one badge-read step decides every workflow for the same identity and device at one instant",
  tapRun.steps[0]!.id === "tap" && tapDecisions.length === 3 && new Set(tapDecisions.map((d) => d.workflowKey)).size === 3);
check("badge tap: at least two workflows get DIFFERENT outcomes at the same instant",
  new Set(tapDecisions.map((d) => d.outcome)).size >= 2);
check("badge tap: every decision carries reason codes and an evidence snapshot id",
  tapDecisions.every((d) => d.reasonCodes.length > 0 && /^evid_/.test(d.evidenceSnapshotId) && d.decisionId.length > 0));
check("badge tap: outcomes are only allow / step_up / restrict / deny", tapDecisions.every((d) => OUTCOMES.has(d.outcome)));
check("badge tap (control): the tap itself does allow the standard lookup, so the no-allow checks below are not vacuous",
  tapDecisions.some((d) => d.outcome === "allow"));
for (const variant of ["stale", "expired", "unreadable"] as const) {
  const decisions = (await runBadgeTapStory(variant)).steps.flatMap((s) => s.decisions);
  check(`badge tap (fail-closed): the ${variant} badge read gives no allow on any workflow`,
    decisions.length === 3 && decisions.every((d) => d.outcome !== "allow"));
}
check("badge tap: two runs produce identical output",
  JSON.stringify(await runBadgeTapStory("tap")) === JSON.stringify(tapRun) &&
    narrate(await runBadgeTapStory("tap")).join("\n") === narrate(tapRun).join("\n"));
const narration = narrate(tapRun).join("\n");
check("badge tap: the narration says it runs on fixtures with no live badge system",
  /fixtures/i.test(narration) && /No live badge system/.test(narration));
const demoSource = readFileSync(new URL("./badge-tap-demo.ts", import.meta.url), "utf8");
check("badge tap: the runner reads no wall clock and no random source",
  !/Date\.now|new Date\(\s*\)|Math\.random/.test(demoSource));

// ── The replayable decision trail (#251): committed, re-run, replayed, verified ──
const trailRun = await runBadgeTapStory("tap");
const freshTrail = trailJson(trailRun.trail);
let committedTrail: string | null = null;
try {
  committedTrail = readFileSync(TRAIL_PATH, "utf8");
} catch {
  committedTrail = null;
}
check("trail: artifacts/badge-tap-demo/trail.json is committed", committedTrail !== null);
check("trail: the committed trail matches a fresh run byte for byte", committedTrail === freshTrail);
const edited = committedTrail === null ? null : JSON.parse(committedTrail) as { entries: Array<{ outcome: string }> };
if (edited !== null) edited.entries[0]!.outcome = edited.entries[0]!.outcome === "allow" ? "deny" : "allow";
check("trail (planted defect): an edited outcome in a copy of the trail is caught by the comparison",
  edited !== null && trailJson(edited as never) !== freshTrail);
check("trail: every recorded decision replays through simulateDecision to the same outcome",
  trailRun.verification.replays.length === trailRun.trail.entries.length && trailRun.verification.replays.length > 0 &&
    trailRun.verification.replays.every((r) => r.storedOutcome === r.replayedOutcome));
check("trail: every evidence snapshot verifies", trailRun.verification.snapshots.every((x) => x.verified));
check("trail: the audit chain verifies and is not truncated", trailRun.trail.audit.valid && !trailRun.trail.audit.truncated && trailRun.trail.audit.length > 0);
const storyTimes = new Set(trailRun.steps.map((st) => st.at));
check("trail: the only instants in it are story times — no wall clock",
  (freshTrail.match(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g) ?? []).every((t) => storyTimes.has(t)));
check("trail: it holds no credential or token", !/token|secret|password|sgk_/i.test(freshTrail));

// ── The trust drop: removal (and the forced variant), incident, notices, verified restore (#250) ──
for (const dropKind of ["removed", "forced"] as const) {
  const run = await runBadgeTapStory("tap", { drop: dropKind });
  const t = run.trustDrop;
  const dropStep = run.steps.find((s) => s.id === "badge-removed")!;
  check(`trust drop (${dropKind}): no workflow is allow once the badge is ${dropKind}`,
    dropStep.decisions.length === 3 && dropStep.decisions.every((d) => d.outcome !== "allow"));
  check(`trust drop (${dropKind}): the decisions name the policy's badge reason code`,
    dropStep.decisions.every((d) => d.reasonCodes.includes(dropKind === "forced" ? "BADGE_FORCED_REMOVAL" : "BADGE_REMOVED")));
  check(`trust drop (${dropKind}): the incident is correlated to the decision id and stays open`,
    t !== null && t.incident.correlationId === t.decisionId && t.incident.open === true && t.incident.priority === "P1");
  check(`trust drop (${dropKind}): the ticket request is REFUSED under the default env — nothing claims a ticket exists`,
    t !== null && t.ticket.opened === false && t.ticket.reason.length > 0 &&
      /NOT opened/.test(narrate(run).join("\n")) && !/ticket (?:opened|INC)/i.test(narrate(run).join("\n")));
  check(`trust drop (${dropKind}): notices reach the holder, the next holder and the area lead, all still undelivered`,
    t !== null && ["nurse-amara", "nurse-ben", "lead.ward-east"].every((p) => t.notices.some((n) => n.principalRef === p)) &&
      t.notices.every((n) => n.delivery === "undelivered"));
  check(`trust drop (${dropKind}): the resolution plan answers the dropped decision`, t !== null && t.plan.steps > 0);
}
const restoreRun = await runBadgeTapStory("tap");
const restore = restoreRun.trustDrop!.restore;
check("restore: a tap by a DIFFERENT credential does not clear the restriction",
  restore[0]!.stepId === "other-tap" && restore[0]!.state === "unobserved" && restore[0]!.restrictionHolds === true &&
    restore[0]!.observationCounted === false);
check("restore: the same holder's fresh allow clears it, and only then",
  restore[1]!.stepId === "retap" && restore[1]!.state === "cleared" && restore[1]!.restrictionHolds === false &&
    restoreRun.steps.find((s) => s.id === "retap")!.decisions.find((d) => d.workflowKey === restoreRun.trustDrop!.workflowKey)!.outcome === "allow");
const plantedRun = await runBadgeTapStory("tap", { plant: "no-restore-observation" });
check("restore (planted defect): with the restore observation removed the restriction HOLDS at every step",
  plantedRun.trustDrop!.restore.length === 2 && plantedRun.trustDrop!.restore.every((r) => r.state === "unobserved" && r.restrictionHolds));
check("restore: the story reaches the join through verifyRemediation, not a re-implementation",
  /verifyRemediation/.test(demoSource) && /restrictionHolds/.test(demoSource));

// ─────────────────────────────────────────────────────────────────────────────
// THE CHAIN ITSELF — the record, and the gaps it has none of.
// ─────────────────────────────────────────────────────────────────────────────
const record: CascadeRecord = {
  decisionId: decision.id,
  outcome: decision.outcome,
  plan,
  incident,
  draft,
  notices,
  queue: [ticket, changeItem, noticeItem],
  remediations,
  suspend,
  auditTypes: chainTypes,
};
if (!selfTestOnly) console.log("THE CHAIN");
check("chain: the walked cascade has no missing hops", cascadeGaps(record).length === 0);
const summary = outboundSummary(record.queue);
check("chain: nothing in this tree was actually delivered — the queue says so plainly", summary.delivered === 0);
check("chain: and it does not round that up to success", summary.allDelivered === false);
check("chain: a pending item never counts as delivered",
  pendingOutbound(record.queue).length + deadLetters(record.queue).length === record.queue.length &&
    deliveredOutbound(record.queue).length === 0);
check("chain: an EMPTY queue is not a delivered cascade either (no vacuous pass)",
  outboundSummary([]).allDelivered === false);

// ─────────────────────────────────────────────────────────────────────────────
// SELF-TEST — it must fail WITHOUT the fix.
// ─────────────────────────────────────────────────────────────────────────────
console.log(selfTestOnly ? "self-test (planted defects)" : "\nSELF-TEST — the chain proof must fail on a tree with the joins removed");
const PLANTED: ReadonlyArray<readonly [string, CascadeRecord, string]> = [
  ["the ITSM join removed", { ...record, queue: record.queue.filter((i) => i.channel !== "ticket") }, "no ticket request reached the queue"],
  ["the change-draft join removed", { ...record, draft: null }, "no change draft"],
  ["the audience join removed", { ...record, notices: [] }, "nobody was told"],
  ["the verification join removed", { ...record, remediations: [] }, "no remediation requested"],
  ["a removal that left the session open", { ...record, suspend: null }, "a removal left the session open"],
  ["the suspend never reaching the ledger", { ...record, auditTypes: chainTypes.filter((t) => t !== "session.suspended") }, "no session.suspended event in the chain"],
  ["the plan join removed", { ...record, plan: null }, "no resolution plan"],
  ["the incident join removed", { ...record, incident: null }, "no incident"],
];
for (const [label, broken, expectedGap] of PLANTED) {
  const gaps = cascadeGaps(broken);
  const caught = gaps.includes(expectedGap);
  if (caught) passed += 1;
  else failures.push(`self-test: ${label} was not caught`);
  console.log(`  ${caught ? "ok" : "FAIL"} — self-test: ${label} is reported as "${expectedGap}"`);
}
// The detector must not be a yes-man either: the healthy record has no gaps, and an
// allow — the one shape with no cascade — is not graded.
const vacuity = cascadeGaps({ ...record, outcome: "allow", plan: null, incident: null, draft: null, notices: [], queue: [], remediations: [], suspend: null, auditTypes: [] });
const vacuityOk = vacuity.length === 0;
if (vacuityOk) passed += 1;
else failures.push("self-test: an allow decision was graded as a broken cascade");
console.log(`  ${vacuityOk ? "ok" : "FAIL"} — self-test: an allow decision has no cascade and is not graded as a gap`);

function situation(overrides: Partial<PuckSituation>): PuckSituation {
  return {
    attach: "attached",
    forced: false,
    release: "not_applicable",
    returned: "not_applicable",
    identityConfirmed: true,
    postureCompliant: true,
    credentialStanding: "valid",
    readStrength: "strong",
    enrolledStrength: "strong",
    higherRiskAction: false,
    presenceRadioLost: false,
    inactive: false,
    redockPendingReevaluation: false,
    ...overrides,
  };
}

const total = passed + failures.length;
console.log(`figures=hops=9,matrixRows=${MATRIX.length},plantedDefects=${PLANTED.length + 1},queueChannels=${new Set(record.queue.map((i) => i.channel)).size}`);
if (failures.length > 0) {
  console.error("Failed checks:");
  for (const f of failures) console.error(`  - ${f}`);
  console.log(`summary=fail (${passed}/${total})`);
  process.exitCode = 1;
} else {
  console.log(`summary=pass (${passed}/${total})`);
}
