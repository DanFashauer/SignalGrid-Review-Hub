// Proof fixture helper (row 17c): since an unverified labor-plane reading steps up,
// a proof that builds its own subjects through `runFixtureSync` and then asserts a
// healthy ALLOW must also give those devices a verified labor reading — otherwise it
// is asserting the very silence-composes-to-allow the core no longer does. This syncs
// a fixture WFM connector reporting `confirmed` for every named device, observed at
// the injected clock's instant (no wall clock read here).
import { runShiftSync, type Clock, type Connector, type MemoryStore } from "@workspace/signalgrid-core";

export function confirmLaborPlane(
  store: MemoryStore,
  clock: Clock,
  tenantId: string,
  deviceRefs: readonly string[],
): void {
  const observedAt = clock.now().toISOString();
  const wfm: Connector = {
    id: `conn_${tenantId}_wfm_shift_proof`,
    tenantId,
    kind: "wfm-shift",
    mode: "fixture",
    permissionScope: "Read-only WFM labor summaries (fixture; no punch, schedule, or pay touched)",
    credentialRef: `keyvault-placeholder://${tenantId}/wfm-shift-readonly (non-secret placeholder)`,
    status: "never_synced",
    lastSyncAt: null,
  };
  store.putConnector(wfm);
  runShiftSync(
    store,
    clock,
    wfm,
    deviceRefs.map((deviceRef) => ({
      deviceRef,
      state: "confirmed" as const,
      observedAt,
      sourceReference: `fixture:wfm:laborSummary#${deviceRef}`,
    })),
  );
}
