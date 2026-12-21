// Core Decision -> SIEMEventRequest (pure, fixture-fed; no transport, no clock). The event time is the decision's
// own `createdAt`, never "now": the same decision always yields the same event, and a retry or replay cannot
// re-stamp it. A decision this cannot read faithfully is REFUSED with a typed reason, never sent half-formed.
import type { Decision, DecisionOutcome } from '@workspace/signalgrid-core';
import { parseObservedInstant } from '@workspace/signalgrid-core';
import type { SIEMEventRequest } from '../adapters/types';

export type DecisionRecordRefusal =
  | 'DECISION_NOT_AN_OBJECT'
  | 'DECISION_ID_MISSING'
  | 'DECISION_OUTCOME_UNKNOWN'
  | 'DECISION_CREATED_AT_MISSING'
  | 'DECISION_CREATED_AT_UNPARSEABLE'
  | 'DECISION_REASON_CODES_MALFORMED';

export type DecisionRecordResult =
  | { ok: true; event: SIEMEventRequest }
  | { ok: false; refusal: DecisionRecordRefusal };

const SEVERITY: Record<DecisionOutcome, SIEMEventRequest['severity']> = {
  allow: 'info',
  step_up: 'medium',
  restrict: 'high',
  deny: 'critical',
};

export function decisionRecordToSiemEvent(decision: Decision): DecisionRecordResult {
  const d = decision as unknown as Record<string, unknown> | null;
  if (typeof d !== 'object' || d === null) return { ok: false, refusal: 'DECISION_NOT_AN_OBJECT' };
  if (typeof d.id !== 'string' || d.id === '') return { ok: false, refusal: 'DECISION_ID_MISSING' };
  const outcome = d.outcome;
  if (typeof outcome !== 'string' || !Object.hasOwn(SEVERITY, outcome)) return { ok: false, refusal: 'DECISION_OUTCOME_UNKNOWN' };
  if (typeof d.createdAt !== 'string' || d.createdAt === '') return { ok: false, refusal: 'DECISION_CREATED_AT_MISSING' };
  if (!Number.isFinite(parseObservedInstant(d.createdAt))) return { ok: false, refusal: 'DECISION_CREATED_AT_UNPARSEABLE' };
  if (!Array.isArray(d.reasonCodes) || !d.reasonCodes.every((c) => typeof c === 'string')) {
    return { ok: false, refusal: 'DECISION_REASON_CODES_MALFORMED' };
  }
  return {
    ok: true,
    event: {
      type: 'signalgrid.decision',
      severity: SEVERITY[outcome as DecisionOutcome],
      timestamp: d.createdAt,
      correlationId: d.id,
      device: typeof d.deviceId === 'string' && d.deviceId !== '' ? { deviceId: d.deviceId } : undefined,
      customFields: {
        outcome,
        reasonCodes: [...(d.reasonCodes as string[])],
        policyId: d.policyId,
        policyVersion: d.policyVersion,
        policyVersionId: d.policyVersionId,
        evidenceSnapshotId: d.evidenceSnapshotId,
        workflowId: d.workflowId,
      },
    },
  };
}
