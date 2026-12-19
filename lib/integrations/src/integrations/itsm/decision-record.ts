// Core Decision -> ITSMTicketRequest (pure, fixture-fed; no transport, no clock). Only a decision a person has to
// act on gets a ticket: step_up, restrict and deny. `allow` is not an error and not a refusal — it is no ticket.
// A decision this cannot read faithfully is REFUSED with a typed reason, never ticketed half-formed: a ticket that
// names no reason codes, no evidence snapshot or no decision time cannot be reconstructed later.
import type { Decision, DecisionOutcome } from '@workspace/signalgrid-core';
import { parseObservedInstant } from '@workspace/signalgrid-core';
import type { ITSMTicketRequest } from '../adapters/types';

export type DecisionTicketRefusal =
  | 'DECISION_NOT_AN_OBJECT'
  | 'DECISION_ID_MISSING'
  | 'DECISION_OUTCOME_UNKNOWN'
  | 'DECISION_CREATED_AT_MISSING'
  | 'DECISION_CREATED_AT_UNPARSEABLE'
  | 'DECISION_REASON_CODES_MISSING'
  | 'DECISION_EVIDENCE_SNAPSHOT_MISSING';

/** `request: null` is the honest answer for an allow: no ticket. */
export type DecisionTicketResult =
  | { ok: true; request: ITSMTicketRequest | null }
  | { ok: false; refusal: DecisionTicketRefusal };

const SEVERITY: Record<Exclude<DecisionOutcome, 'allow'>, ITSMTicketRequest['severity']> = {
  step_up: 'medium',
  restrict: 'high',
  deny: 'critical',
};

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);

export function decisionRecordToTicketRequest(decision: Decision): DecisionTicketResult {
  const d = decision as unknown as Record<string, unknown> | null;
  if (typeof d !== 'object' || d === null) return { ok: false, refusal: 'DECISION_NOT_AN_OBJECT' };
  const id = text(d.id);
  if (id === null) return { ok: false, refusal: 'DECISION_ID_MISSING' };
  const outcome = d.outcome;
  if (outcome === 'allow') return { ok: true, request: null };
  if (typeof outcome !== 'string' || !Object.hasOwn(SEVERITY, outcome)) return { ok: false, refusal: 'DECISION_OUTCOME_UNKNOWN' };
  const createdAt = text(d.createdAt);
  if (createdAt === null) return { ok: false, refusal: 'DECISION_CREATED_AT_MISSING' };
  if (!Number.isFinite(parseObservedInstant(createdAt))) return { ok: false, refusal: 'DECISION_CREATED_AT_UNPARSEABLE' };
  const codes = d.reasonCodes;
  if (!Array.isArray(codes) || codes.length === 0 || !codes.every((c) => text(c) !== null)) {
    return { ok: false, refusal: 'DECISION_REASON_CODES_MISSING' };
  }
  const snapshot = text(d.evidenceSnapshotId);
  if (snapshot === null) return { ok: false, refusal: 'DECISION_EVIDENCE_SNAPSHOT_MISSING' };
  const reasonCodes = [...(codes as string[])];
  const policyId = String(d.policyId);
  const policyVersion = String(d.policyVersion);
  return {
    ok: true,
    request: {
      title: `SignalGrid decision ${outcome}: ${reasonCodes[0]}`,
      description:
        `Decision ${id} resulted in ${outcome}.\n` +
        `Reason codes: ${reasonCodes.join(', ')}\n` +
        `Policy: ${policyId} version ${policyVersion} (${String(d.policyVersionId)})\n` +
        `Evidence snapshot: ${snapshot}\n` +
        `Decision time: ${createdAt}`,
      severity: SEVERITY[outcome as keyof typeof SEVERITY],
      category: 'policy_violation',
      source: 'signalgrid',
      correlationId: id,
      rawEvent: {
        decisionId: id,
        outcome,
        reasonCodes,
        policyId: d.policyId,
        policyVersion: d.policyVersion,
        policyVersionId: d.policyVersionId,
        evidenceSnapshotId: snapshot,
        workflowId: d.workflowId,
        deviceId: d.deviceId,
        createdAt,
      },
    },
  };
}
