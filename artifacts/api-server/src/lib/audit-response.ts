import type { AuditRecord } from "@workspace/audit";

/** Display projection only: the original global-ledger row remains the hash input. */
export function projectDurableAuditEvent(record: AuditRecord, tenantId: string) {
  if (!tenantId || record.tenantId !== tenantId) {
    throw new Error("audit: refusing a ledger row outside the authenticated tenant");
  }
  return {
    id: record.id,
    tenantId: record.tenantId,
    // The durable reader does not return a tenant sequence. Neither the page offset
    // nor the global verification index is one; leave it explicitly unknown.
    seq: null,
    type: record.eventType,
    actor: record.actor.id ? `${record.actor.type}:${record.actor.id}` : record.actor.type,
    subject: record.target?.id ?? record.target?.type ?? "",
    summary: record.eventType,
    references: [...new Set([record.requestId, record.target?.id].filter((id): id is string => !!id))],
    recordedAt: record.ts,
    prevDigest: record.prevHash,
    digest: record.hash,
    digestScope: "global-ledger" as const,
    // These bytes, not the display fields above, are what verifyLedgerFull checks.
    ledgerRecord: record,
  };
}
