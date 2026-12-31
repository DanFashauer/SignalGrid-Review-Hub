// Proof: the durable decision + evidence store on REAL Postgres
// (@workspace/persistence). Production-persistence proof for the decision core's
// records. SELF-SKIPS when DATABASE_URL is unset, so the default preflight stays
// DB-free and deterministic.
//
//   DATABASE_URL=postgres://sg@localhost:5433/signalgrid \
//     pnpm --filter @workspace/scripts run proof:decision-store-pg
//
// Uses the REAL decision core to mint genuine Decision + EvidenceSnapshot records,
// then proves, against a live database:
//   1. SAVE + GET       — a persisted decision reads back intact.
//   2. TENANT ISOLATION — the same id under a DIFFERENT tenant returns null.
//   3. SNAPSHOT + VERIFY— the evidence snapshot persists and still verifies
//      (tamper-evident digest) when read from the DB.
//   4. LIST             — a tenant's decisions come back newest-first.
//   5. DURABILITY       — a SEPARATE store instance reads the same records.
//   6. CONCURRENCY      — N parallel saves all persist and are retrievable.
//   9. DATA LIFECYCLE   — retention, erasure and export run the REAL SQL of
//      PostgresLifecycleStore beside the REAL audit ledger. What that SQL gets
//      wrong today when a statement fails is asserted too, and printed as a
//      KNOWN GAP: it is counted apart and is never a safe result.

import { SignalGridCore, verifySnapshot } from "@workspace/signalgrid-core";
import {
  DEFAULT_RETENTION,
  DecisionCursorNotFoundError,
  PostgresDecisionStore,
  PostgresLifecycleStore,
  applyRetention,
  cutoff,
  eraseSubject,
  exportSubject,
  setDecisionStore,
} from "@workspace/persistence";
import { PostgresAuditBackend, setAuditBackend, verifyLedgerFull } from "@workspace/audit";
import { requireDisposableCluster } from "./lib/db-guard";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";
import { join } from "node:path";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync, statSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { constants as bufferConstants } from "node:buffer";
import { closeSync, openSync, writeSync } from "node:fs";
import { exportDecisions, exportDecisionTransaction, verifyDecisionExport, type DecisionExportLine } from "./decision-export";
import { fileURLToPath } from "node:url";

const url = process.env.DATABASE_URL;
if (!url) {
  console.log("Decision-store PG proof: SKIPPED (DATABASE_URL unset).");
  process.exit(0);
}
requireDisposableCluster("Decision-store PG proof");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean) => { ok ? (passed += 1) : failures.push(name); };
// A defect the code has TODAY, reproduced. Counted apart from the assertions, so
// the pass figure never includes one. When the defect is fixed this goes red: the
// caller must then assert the safe result instead.
let gaps = 0;
const knownGap = (name: string, reproduced: boolean) => {
  if (reproduced) { gaps += 1; console.log(`KNOWN GAP (not a safe result): ${name}`); }
  else failures.push(`a KNOWN GAP no longer reproduces, assert the safe result instead: ${name}`);
};

async function main() {
  const pg = await import("pg");
  const Pool = (pg as any).default?.Pool ?? (pg as any).Pool;
  const admin = new Pool({ connectionString: url });
  await admin.query("DROP TABLE IF EXISTS decisions");
  await admin.query("DROP TABLE IF EXISTS evidence_snapshots");

  const core = SignalGridCore.demo();
  const token = core.demoApiKeys().find(
    (k) => k.tenantId === "tenant_northwind" && k.role === "operator",
  )!.token;
  const tenantId = "tenant_northwind";

  // Mint a genuine decision + snapshot from the real core.
  function mint() {
    const r = core.evaluate(token, {
      identityRef: "nurse.compliant",
      deviceRef: "ipad-ward-01",
      workflowKey: "clinical-session",
    });
    const decision = core.getDecision(token, r.decisionId);
    const snapshot = core.getSnapshot(token, decision.evidenceSnapshotId);
    return { decision, snapshot };
  }

  const store = new PostgresDecisionStore(url!);
  setDecisionStore(store);

  // ── 1. SAVE + GET ──────────────────────────────────────────────────────────
  const { decision, snapshot } = mint();
  await store.saveDecision(decision, snapshot);
  const got = await store.getDecision(tenantId, decision.id);
  check("save + get: a persisted decision reads back with the same id/outcome",
    !!got && got.id === decision.id && got.outcome === decision.outcome);

  // ── 2. TENANT ISOLATION ────────────────────────────────────────────────────
  const crossTenant = await store.getDecision("tenant_atlas", decision.id);
  check("tenant isolation: the same id under another tenant returns null", crossTenant === null);

  // ── 3. SNAPSHOT + VERIFY ───────────────────────────────────────────────────
  const gotSnap = await store.getSnapshot(tenantId, snapshot.id);
  check("snapshot persists and reads back", !!gotSnap && gotSnap.id === snapshot.id);
  check("persisted snapshot still verifies (tamper-evident digest holds)",
    !!gotSnap && verifySnapshot(gotSnap) === true);
  const crossSnap = await store.getSnapshot("tenant_atlas", snapshot.id);
  check("tenant isolation: snapshot under another tenant returns null", crossSnap === null);

  // ── 4. LIST ────────────────────────────────────────────────────────────────
  const list = await store.listDecisions(tenantId);
  check("list returns the tenant's decision(s)", list.some((d) => d.id === decision.id));
  // "Newest first" over ONE row is not an assertion: flipping ORDER BY to ASC left
  // it green. Two rows with distinct created_at, and the count that pages must not
  // stand in for.
  const older = mint();
  await store.saveDecision({ ...older.decision, createdAt: new Date(Date.parse(decision.createdAt) - 60_000).toISOString() }, older.snapshot);
  const two = await store.listDecisions(tenantId);
  check("list is newest first (the older row comes second)", two.length === 2 && two[0]!.id === decision.id && two[1]!.id === older.decision.id);
  check("list honours its limit (a PAGE, not the whole set)", (await store.listDecisions(tenantId, 1)).length === 1);
  check("countDecisions is the tenant's real count, independent of any page", (await store.countDecisions(tenantId)) === 2);
  check("countDecisions is tenant-scoped", (await store.countDecisions("tenant_atlas")) === 0);

  // ── 5. DURABILITY: a separate store instance reads the same record ─────────
  const store2 = new PostgresDecisionStore(url!);
  const durable = await store2.getDecision(tenantId, decision.id);
  check("durability: a fresh store instance reads the persisted decision", !!durable && durable.id === decision.id);

  // ── 6. CONCURRENCY: N parallel saves all persist ───────────────────────────
  await admin.query("TRUNCATE decisions, evidence_snapshots");
  const N = 20;
  const minted = Array.from({ length: N }, () => mint());
  await Promise.all(minted.map((m) => store.saveDecision(m.decision, m.snapshot)));
  const after = await store.listDecisions(tenantId, 100);
  const ids = new Set(minted.map((m) => m.decision.id));
  check(`concurrency: ${N} parallel saves all persist and are retrievable`,
    after.length === N && after.every((d) => ids.has(d.id)));

  // ── 6b. INHERITANCE: a child row planted AFTER the ping is not part of the store ─
  // A table inheriting from `decisions` is read as part of it by any non-ONLY
  // statement; the store reads FROM ONLY, so a planted row is invisible to it.
  await admin.query("CREATE TABLE public.rv_dchild () INHERITS (public.decisions)");
  await admin.query(
    `INSERT INTO public.rv_dchild (id, tenant_id, created_at, outcome, data)
     VALUES ('planted-in-child', $1, now(), 'allow', '{"id":"planted-in-child"}'::jsonb)`, [tenantId]);
  check("PG: a decision planted in an inheritance child is NOT returned by getDecision/listDecisions/countDecisions",
    (await store.getDecision(tenantId, "planted-in-child")) === null &&
      !(await store.listDecisions(tenantId, 100)).some((d) => d.id === "planted-in-child") &&
      (await store.countDecisions(tenantId)) === N);
  await admin.query("DROP TABLE public.rv_dchild");

  // ── 6c. PAGING: ties, intervening writes, invalid cursors and inheritance ───
  // Bound the walk: an implementation that ignores beforeId must fail, not loop.
  await admin.query("TRUNCATE public.decisions, public.evidence_snapshots");
  const pageSize = 100;
  const sharedTime = "2026-09-18T12:00:00.000Z";
  for (let i = 0; i < 250; i++) {
    const m = mint();
    await store.saveDecision({ ...m.decision, createdAt: sharedTime }, m.snapshot);
  }
  const all = await store.listDecisions(tenantId, 250);
  const idsInOrder = (rows: typeof all) => JSON.stringify(rows.map((d) => d.id));
  const walk = async (firstPage?: typeof all) => {
    const pages = [firstPage ?? await store.listDecisions(tenantId, pageSize)];
    while (pages.length < 4 && pages[pages.length - 1]!.length === pageSize) {
      const last = pages[pages.length - 1]!;
      pages.push(await store.listDecisions(tenantId, pageSize, last[last.length - 1]!.id));
    }
    return pages;
  };
  const pages = await walk();
  const walked = pages.flat();
  check("paging: 250 decisions at one created_at are read exactly once in 3 pages, in full-read order",
    all.length === 250 && all.every((d) => d.createdAt === sharedTime) &&
      pages.length === 3 && walked.length === 250 && new Set(walked.map((d) => d.id)).size === 250 &&
      idsInOrder(walked) === idsInOrder(all));
  check("paging: omitting beforeId keeps the default newest 100",
    idsInOrder(await store.listDecisions(tenantId)) === idsInOrder(all.slice(0, pageSize)));
  check("paging: a valid cursor at the oldest decision returns an empty page",
    (await store.listDecisions(tenantId, pageSize, all[all.length - 1]!.id)).length === 0);

  const firstPage = await store.listDecisions(tenantId, pageSize);
  const inserted = mint();
  await store.saveDecision({ ...inserted.decision, createdAt: "2026-09-18T12:00:01.000Z" }, inserted.snapshot);
  const afterInsert = (await walk(firstPage)).flat();
  check("paging: a newer decision saved between pages causes no repeat or gap among the original 250",
    afterInsert.length === 250 && new Set(afterInsert.map((d) => d.id)).size === 250 &&
      idsInOrder(afterInsert) === idsInOrder(all));
  check("paging: a fresh first page sees the intervening decision",
    (await store.listDecisions(tenantId, 1))[0]?.id === inserted.decision.id);

  const foreignCursor = mint();
  await store.saveDecision({ ...foreignCursor.decision, tenantId: "tenant_atlas" },
    { ...foreignCursor.snapshot, tenantId: "tenant_atlas" });
  const cursorError = async (beforeId: string) => {
    try { await store.listDecisions(tenantId, pageSize, beforeId); return null; }
    catch (err) { return err instanceof Error ? err : null; }
  };
  const unknownError = await cursorError("unknown-paging-cursor");
  const foreignError = await cursorError(foreignCursor.decision.id);
  check("paging: unknown and other-tenant cursors are refused with the same named error and text",
    unknownError instanceof DecisionCursorNotFoundError && foreignError instanceof DecisionCursorNotFoundError &&
      unknownError.name === "DecisionCursorNotFoundError" && foreignError.name === unknownError.name &&
      foreignError.constructor === unknownError.constructor && foreignError.message === unknownError.message);

  await admin.query("CREATE TABLE public.rv_paging_child () INHERITS (public.decisions)");
  try {
    // A child-only row inside the tie group would contaminate a later page if
    // ONLY disappeared from the page query. It cannot serve as a cursor either.
    await admin.query(
      `INSERT INTO public.rv_paging_child (id, tenant_id, created_at, outcome, data)
       VALUES ($1, $2, $3, 'allow', $4::jsonb)`,
      [all[149]!.id + "-child", tenantId, sharedTime,
        JSON.stringify({ ...all[149]!, id: all[149]!.id + "-child" })]);
    const inheritedPages = (await walk()).flat();
    const current = await store.listDecisions(tenantId, 251);
    check("paging: an inherited-table row never appears on any page",
      inheritedPages.length === 251 && idsInOrder(inheritedPages) === idsInOrder(current) &&
        !inheritedPages.some((d) => d.id.endsWith("-child")));
    const inheritedError = await cursorError(all[149]!.id + "-child");
    check("paging: an inherited-table cursor is refused like an unknown cursor",
      inheritedError?.name === unknownError?.name && inheritedError?.message === unknownError?.message &&
        inheritedError !== null && unknownError !== null);
  } finally {
    await admin.query("DROP TABLE public.rv_paging_child");
  }

  // PostgreSQL stores microseconds; converting the cursor through a JS Date
  // would round both of these into the older, shared-time group and skip one.
  const preciseCursor = mint();
  const preciseNext = mint();
  await store.saveDecision({ ...preciseCursor.decision, createdAt: "2026-09-18T12:00:00.000002Z" }, preciseCursor.snapshot);
  await store.saveDecision({ ...preciseNext.decision, createdAt: "2026-09-18T12:00:00.000001Z" }, preciseNext.snapshot);
  check("paging: mixed timestamps keep PostgreSQL microsecond precision at the cursor",
    (await store.listDecisions(tenantId, 1, preciseCursor.decision.id))[0]?.id === preciseNext.decision.id);
  await decisionExportOffline();
  await decisionExportPg(admin, store, mint, tenantId);

  // ── 7. WRITE-ONCE: a re-mint under the same id rewrites NOTHING ────────────
  // BUILD_BACKLOG "Durable decision write is keyed on `id` alone": with
  // `ON CONFLICT (id) DO UPDATE` a second save under the same id replaced the
  // decision's data+outcome AND its evidence snapshot, and verifySnapshot still
  // returned true over the replacement — a rewritten audit record passing the
  // tamper check. Each table is probed on its OWN (the other half of the second
  // save is byte-identical), so restoring DO UPDATE on either one fails that
  // half alone. The second save carries DIFFERENT values, so an unchanged row is
  // evidence, not coincidence; the comparison is on the stored `data::text`.
  await admin.query("TRUNCATE decisions, evidence_snapshots");
  const first = mint();
  await store.saveDecision(first.decision, first.snapshot);
  const rowOf = async (table: "decisions" | "evidence_snapshots", id: string) =>
    (await admin.query(
      table === "decisions"
        ? "SELECT tenant_id, outcome, data::text AS data FROM decisions WHERE id = $1"
        : "SELECT tenant_id, decision_id, data::text AS data FROM evidence_snapshots WHERE id = $1",
      [id],
    )).rows[0] as Record<string, string> | undefined;
  const decBefore = await rowOf("decisions", first.decision.id);
  const snapBefore = await rowOf("evidence_snapshots", first.snapshot.id);
  const refused = async (fn: () => Promise<void>) => {
    try { await fn(); return false; } catch { return true; }
  };

  // 7a. decisions half: different outcome + data, the SAME snapshot.
  const otherOutcome = first.decision.outcome === "deny" ? "allow" : "deny";
  const rewrittenDecision = {
    ...first.decision,
    outcome: otherOutcome as typeof first.decision.outcome,
    reasonCodes: ["PLANTED_REWRITE"],
  } as typeof first.decision;
  const decRefused = await refused(() => store.saveDecision(rewrittenDecision, first.snapshot));
  const decAfter = await rowOf("decisions", first.decision.id);
  check("write-once (decisions): a re-mint with a different outcome leaves `outcome` byte-identical",
    !!decBefore && !!decAfter && decAfter.outcome === decBefore.outcome && decAfter.outcome === first.decision.outcome);
  check("write-once (decisions): a re-mint with different data leaves `data` byte-identical",
    !!decBefore && !!decAfter && decAfter.data === decBefore.data);
  check("write-once (decisions): the conflicting re-mint is REFUSED, not swallowed", decRefused);

  // 7b. evidence_snapshots half: the SAME decision, a different snapshot
  //     (capturedAt and evidence both moved).
  const rewrittenSnapshot = {
    ...first.snapshot,
    capturedAt: new Date(Date.parse(first.snapshot.capturedAt) + 3_600_000).toISOString(),
    evidence: { ...(first.snapshot as any).evidence, planted: "rewrite" },
  } as typeof first.snapshot;
  const snapRefused = await refused(() => store.saveDecision(first.decision, rewrittenSnapshot));
  const snapAfter = await rowOf("evidence_snapshots", first.snapshot.id);
  check("write-once (evidence_snapshots): a re-mint leaves the snapshot `data` byte-identical, capturedAt included",
    !!snapBefore && !!snapAfter && snapAfter.data === snapBefore.data &&
      JSON.parse(snapAfter.data).capturedAt === first.snapshot.capturedAt);
  check("write-once (evidence_snapshots): the conflicting re-mint is REFUSED, not swallowed", snapRefused);
  const readBack = await store.getSnapshot(tenantId, first.snapshot.id);
  check("write-once: the stored snapshot still verifies and is the ORIGINAL",
    !!readBack && verifySnapshot(readBack) === true && readBack.capturedAt === first.snapshot.capturedAt);

  // 7c. a genuine retry (byte-identical on both tables) still succeeds.
  const retryOk = !(await refused(() => store.saveDecision(first.decision, first.snapshot)));
  check("write-once: a byte-identical retry is idempotent (accepted, row unchanged)",
    retryOk && (await rowOf("decisions", first.decision.id))?.data === decBefore?.data);

  // 7d. tenant-aware guard: the same id arriving under ANOTHER tenant is refused
  //     and the owning tenant's row is untouched.
  const foreign = { ...first.decision, tenantId: "tenant_atlas" } as typeof first.decision;
  const foreignSnap = { ...first.snapshot, tenantId: "tenant_atlas" } as typeof first.snapshot;
  const foreignRefused = await refused(() => store.saveDecision(foreign, foreignSnap));
  const afterForeign = await rowOf("decisions", first.decision.id);
  check("write-once: a same-id save under another tenant is REFUSED and the row keeps its tenant",
    foreignRefused && afterForeign?.tenant_id === tenantId && afterForeign?.data === decBefore?.data);
  check("write-once: tenant B still cannot read tenant A's decision",
    (await store.getDecision("tenant_atlas", first.decision.id)) === null);

  // ── 8. SESSION START SAVES ITS GATING DECISION (#155, child of #47) ─────────
  // POST /v1/decisions/evaluate saves the decision and its evidence snapshot when
  // a durable store is configured; POST /v1/sessions/start evaluated and saved
  // neither, so on a durable deployment the decisionId a session carries 404'd at
  // GET /v1/decisions/:id and /evidence. The REAL api-server (built here, so this
  // proof never runs a stale bundle) is booted against this database.
  await admin.query("TRUNCATE decisions, evidence_snapshots");
  // The server also appends a session.start ledger row. proof:audit-ledger-pg runs
  // first in CI and leaves audit_ledger in a pre-v3 shape on purpose (its readiness
  // negative drops tenant_id), so the ledger is dropped here and the server's own
  // backend recreates it whole: this section tests the decision save, not that
  // leftover. The cluster is disposable (requireDisposableCluster above).
  await admin.query("DROP TABLE IF EXISTS audit_ledger");
  const sessionStart = await sessionStartGatingDecisionResolves(url!);
  check("session start (durable): the server boots against real Postgres and starts a session (#155)", sessionStart.started);
  check("session start (durable): its decisionId resolves at GET /v1/decisions/:id in the same tenant (#155)", sessionStart.decisionResolves);
  check("session start (durable): its evidence resolves at /evidence and verifies true (#155)", sessionStart.evidenceVerified);
  check("session start (durable): the saved decision is the one the session reports (outcome, reasons, snapshot id) (#155)", sessionStart.sameDecision);
  check("session start (durable): another tenant gets 404 for that decision and its evidence (#155)", sessionStart.crossTenant404);
  const persistedRow = sessionStart.decisionId
    ? (await admin.query("SELECT tenant_id FROM decisions WHERE id = $1", [sessionStart.decisionId])).rows[0]
    : undefined;
  check("session start (durable): the decision row is in the database under the session's tenant (#155)",
    persistedRow?.tenant_id === tenantId);

  // ── 9. DATA LIFECYCLE on the real SQL ──────────────────────────────────────
  await dataLifecycle(admin, core, store);

  await admin.query("DROP TABLE IF EXISTS decisions");
  await admin.query("DROP TABLE IF EXISTS evidence_snapshots");
  await admin.end();
  await store.close?.();
  await store2.close?.();

  const total = passed + failures.length;
  console.log(`Decision-store PG proof: ${passed}/${total} assertions passed`);
  console.log(`Known gaps reproduced (defects, not passes): ${gaps}`);
  if (failures.length) {
    console.error("Failed assertions:");
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log("Durable decision + evidence store verified on real Postgres — save/get/list, tenant isolation, tamper-evident snapshots, durability, concurrency.");
}

type Admin = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };

// Retention, erasure and export through PostgresLifecycleStore: first the healthy
// path, then what happens today when a statement fails part-way.
async function dataLifecycle(admin: Admin, core: SignalGridCore, store: PostgresDecisionStore) {
  const NORTHWIND = "tenant_northwind";
  const ATLAS = "tenant_atlas";
  const SUBJECT_REF = "nurse.compliant";
  const tokenOf = (tenantId: string, role: string) =>
    core.demoApiKeys().find((k) => k.tenantId === tenantId && k.role === role)!.token;
  const mintFor = (token: string, identityRef: string, deviceRef: string, workflowKey: string) => {
    const r = core.evaluate(token, {
      identityRef, deviceRef, workflowKey, requestContext: { ward: "3B", note: identityRef },
    });
    const decision = core.getDecision(token, r.decisionId);
    return { decision, snapshot: core.getSnapshot(token, decision.evidenceSnapshotId) };
  };
  const operator = tokenOf(NORTHWIND, "operator");
  const subject = () => mintFor(operator, SUBJECT_REF, "ipad-ward-01", "clinical-session");
  const colleague = () => mintFor(operator, "nurse.stale", "ipad-ward-03", "clinical-session");
  const atlas = () => mintFor(tokenOf(ATLAS, "owner"), "picker.compliant", "handheld-01", "pick-pack");
  type Minted = ReturnType<typeof subject>;

  const SUBJECT = subject().decision.identityId;
  const NOW = new Date("2026-09-18T12:00:00.000Z");
  // Save a minted pair as if it had been decided `days` before NOW; returns its id.
  const saveAged = async (m: Minted, days: number, patch: Partial<Minted["decision"]> = {}) => {
    await store.saveDecision({ ...m.decision, createdAt: cutoff(NOW, days), ...patch }, m.snapshot);
    return m.decision.id;
  };
  const sameIds = (rows: any[], want: string[]) =>
    JSON.stringify(rows.map((r) => r.id).sort()) === JSON.stringify([...want].sort());
  // Exactly these decisions are held, each with its own snapshot and nothing else.
  const holdsExactly = async (want: string[]) =>
    sameIds((await admin.query("SELECT id FROM public.decisions")).rows, want) &&
    sameIds((await admin.query("SELECT decision_id AS id FROM public.evidence_snapshots")).rows, want);
  const contextOf = async (id: string) =>
    (await admin.query("SELECT data->'requestContext' AS c FROM public.decisions WHERE id = $1", [id])).rows[0]?.c;
  const ledger = async () =>
    (await admin.query("SELECT event_type, tenant_id, meta FROM public.audit_ledger ORDER BY seq")).rows;
  const errorOf = async (fn: () => Promise<unknown>) => {
    try { await fn(); return ""; } catch (err) { return String((err as Error).message); }
  };
  const reset = () => admin.query("TRUNCATE public.decisions, public.evidence_snapshots");

  // The ledger starts empty: the api-server above appended a row of its own.
  await admin.query("DROP TABLE IF EXISTS public.audit_ledger");
  const audit = new PostgresAuditBackend(url!);
  setAuditBackend(audit);
  const lifecycle = new PostgresLifecycleStore(url!);

  try {
    await audit.countRecords(); // creates the table (ping() is for the runtime role only)

    // ── 9a. retention ────────────────────────────────────────────────────────
    await reset();
    const { decisionDays, requestContextDays } = DEFAULT_RETENTION;
    await saveAged(subject(), decisionDays + 1);
    const atWindow = await saveAged(colleague(), decisionDays);
    const staleContext = await saveAged(subject(), requestContextDays + 1);
    const freshContext = await saveAged(subject(), requestContextDays);
    const atlasOld = await saveAged(atlas(), decisionDays + 1);
    const run = await applyRetention(lifecycle, NORTHWIND, NOW);
    check("retention: only decisions older than the window go, each with its snapshot; another tenant's older row stays",
      await holdsExactly([atWindow, staleContext, freshContext, atlasOld]));
    check("retention: old request context is cleared to an empty object on the decisions that remain",
      JSON.stringify(await contextOf(atWindow)) === "{}" && JSON.stringify(await contextOf(staleContext)) === "{}");
    check("retention: context inside its window, and another tenant's context, are untouched",
      (await contextOf(freshContext))?.ward === "3B" && (await contextOf(atlasOld))?.ward === "3B");
    check("retention: the run reports what it did (1 decision, 1 snapshot, 2 contexts)",
      run.decisionsDeleted === 1 && run.snapshotsDeleted === 1 && run.requestContextsCleared === 2);
    const retained = await ledger();
    check("retention: one ledger record, in the tenant, with the same counts",
      retained.length === 1 && retained[0].event_type === "data.retention.applied" && retained[0].tenant_id === NORTHWIND &&
        retained[0].meta.decisionsDeleted === 1 && retained[0].meta.snapshotsDeleted === 1 && retained[0].meta.requestContextsCleared === 2);

    // ── 9b. export, then erasure ─────────────────────────────────────────────
    await reset();
    const mine = [await saveAged(subject(), 3), await saveAged(subject(), 2)];
    const theirs = await saveAged(colleague(), 2);
    // The SAME identity id under another tenant: only the tenant condition keeps it out.
    const twin = await saveAged(atlas(), 2, { identityId: SUBJECT });

    const exported = await exportSubject(lifecycle, NORTHWIND, SUBJECT, NOW);
    check("export: returns the subject's decisions in this tenant, oldest first, and only those",
      JSON.stringify(exported.decisions.map((d) => d.id)) === JSON.stringify(mine) &&
        exported.decisions.every((d) => d.tenantId === NORTHWIND && d.identityId === SUBJECT && d.requestContext["ward"] === "3B"));
    check("export: appends nothing to the ledger and removes nothing",
      (await ledger()).length === 1 && (await holdsExactly([...mine, theirs, twin])));

    // Ids alone would keep the other tenant safe in eraseSubject, so hand the store
    // a foreign id directly: the tenant condition on each DELETE is all that is left.
    const foreign = await lifecycle.deleteDecisions(NORTHWIND, [twin]);
    check("erasure: another tenant's decision id deletes neither its decision nor its snapshot",
      foreign.decisions === 0 && foreign.snapshots === 0 && (await holdsExactly([...mine, theirs, twin])));

    const receipt = await eraseSubject(lifecycle, NORTHWIND, SUBJECT, NOW, "req-healthy");
    check("erasure: the subject's decisions and snapshots go; another subject's and another tenant's rows stay",
      receipt.decisionsDeleted === 2 && receipt.snapshotsDeleted === 2 && (await holdsExactly([theirs, twin])));
    const erased = await ledger();
    check("erasure: one tombstone with the request id and the full counts",
      erased.length === 2 && erased[1].event_type === "data.subject.erased" && erased[1].tenant_id === NORTHWIND &&
        erased[1].meta.requestId === "req-healthy" && erased[1].meta.decisionsDeleted === 2 && erased[1].meta.snapshotsDeleted === 2);
    const chain = await verifyLedgerFull();
    check("lifecycle: the whole ledger verifies after retention and erasure", chain.ok && chain.count === 2);
    const named = await admin.query(
      "SELECT 1 FROM public.audit_ledger l WHERE position($1 in l::text) > 0 OR position($2 in l::text) > 0", [SUBJECT, SUBJECT_REF]);
    check("lifecycle: no ledger row contains the subject", named.rows.length === 0);

    // ── 9c. KNOWN GAPS: a statement fails part-way ───────────────────────────
    // The two deletes and the audit append are three separate commits, so a failure
    // between them leaves half a job behind. These assert TODAY's behaviour. Slice 3
    // of the data-lifecycle job (one transaction for the deletes and their audit
    // record) turns them red; replace each with the required result: everything
    // still there, no new record, and a rerun that records the full counts.
    await admin.query(`CREATE OR REPLACE FUNCTION public.sg_lifecycle_fault() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'planted lifecycle fault'; END $$`);
    const withFault = async (event: "DELETE" | "INSERT", table: "decisions" | "audit_ledger", fn: () => Promise<unknown>) => {
      await admin.query(`CREATE TRIGGER sg_lifecycle_fault BEFORE ${event} ON public.${table}
        FOR EACH ROW EXECUTE FUNCTION public.sg_lifecycle_fault()`);
      try { return (await errorOf(fn)).includes("planted lifecycle fault"); }
      finally { await admin.query(`DROP TRIGGER sg_lifecycle_fault ON public.${table}`); }
    };
    const jobs = [
      { name: "retention", days: decisionDays + 1, run: () => applyRetention(lifecycle, NORTHWIND, NOW) },
      { name: "erasure", days: 2, run: () => eraseSubject(lifecycle, NORTHWIND, SUBJECT, NOW, "req-fault") },
    ];
    for (const job of jobs) {
      // Second DELETE fails.
      await reset();
      const left = await saveAged(subject(), job.days);
      const before = (await ledger()).length;
      const deleteFailed = await withFault("DELETE", "decisions", job.run);
      const decisionsLeft = (await admin.query("SELECT id FROM public.decisions")).rows;
      const snapshotsLeft = (await admin.query("SELECT id FROM public.evidence_snapshots")).rows;
      knownGap(`${job.name}: the second DELETE fails, and the snapshot is gone while its decision is left, with no audit record`,
        deleteFailed && sameIds(decisionsLeft, [left]) && snapshotsLeft.length === 0 && (await ledger()).length === before);

      // The audit append fails after both deletes.
      await reset();
      await saveAged(subject(), job.days);
      const appendFailed = await withFault("INSERT", "audit_ledger", job.run);
      knownGap(`${job.name}: the audit append fails, and the rows are gone with no audit record`,
        appendFailed && (await holdsExactly([])) && (await ledger()).length === before);
      await job.run();
      const rerun = (await ledger()).slice(before);
      knownGap(`${job.name}: running it again records zero deletions, which hides the loss`,
        rerun.length === 1 && rerun[0].meta.decisionsDeleted === 0 && rerun[0].meta.snapshotsDeleted === 0);
    }
  } finally {
    // The next proofs share this database: leave no trigger, function or ledger.
    setAuditBackend(null);
    await lifecycle.close();
    await audit.close();
    await admin.query("DROP TABLE IF EXISTS public.audit_ledger");
    await admin.query("DROP FUNCTION IF EXISTS public.sg_lifecycle_fault() CASCADE");
  }
}

// Boot the built api-server against `dbUrl`, start a session as northwind's
// operator, and read its gating decision back over HTTP in both tenants.
async function sessionStartGatingDecisionResolves(dbUrl: string) {
  const out = { started: false, decisionResolves: false, evidenceVerified: false, sameDecision: false, crossTenant404: false, decisionId: "" };
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const build = spawnSync("pnpm", ["--filter", "@workspace/api-server", "run", "build"], { cwd: repoRoot, stdio: ["ignore", "ignore", "inherit"] });
  if (build.status !== 0) { console.error("session start (durable): api-server build failed"); return out; }
  const port = await new Promise<number>((done, fail) => {
    const srv = createServer();
    srv.once("error", fail);
    srv.listen(0, "127.0.0.1", () => { const p = (srv.address() as { port: number }).port; srv.close(() => done(p)); });
  });
  const base = `http://127.0.0.1:${port}/api`;
  const server = spawn(process.execPath, [resolve(repoRoot, "artifacts/api-server/dist/index.mjs")], {
    env: { PATH: process.env.PATH ?? "", PORT: String(port), NODE_ENV: "production", LOG_LEVEL: "silent", DATABASE_URL: dbUrl },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const closed = new Promise<void>((done) => server.once("close", () => done()));
  try {
    const t0 = Date.now();
    let up = false;
    while (Date.now() - t0 < 20_000 && server.exitCode === null) {
      try { if ((await fetch(`${base}/healthz`)).ok) { up = true; break; } } catch { /* not up yet */ }
      await new Promise((r) => setTimeout(r, 250));
    }
    if (!up) return out;
    const auth = (t: string) => ({ authorization: `Bearer ${t}`, "content-type": "application/json" });
    const OPERATOR = "sgk_demo_northwind_operator";
    const ATLAS = "sgk_demo_atlas_owner";
    const started = await fetch(`${base}/v1/sessions/start`, {
      method: "POST", headers: auth(OPERATOR),
      body: JSON.stringify({ identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session", ttlSeconds: 600 }),
    });
    const body = (await started.json().catch(() => null)) as any;
    const decisionId: string = body?.session?.decisionId ?? "";
    out.decisionId = decisionId;
    out.started = started.status === 200 && typeof body?.session?.id === "string" && decisionId !== "";
    if (!out.started) return out;
    const dec = await fetch(`${base}/v1/decisions/${decisionId}`, { headers: auth(OPERATOR) });
    const decBody = (await dec.json().catch(() => null)) as any;
    out.decisionResolves = dec.status === 200 && decBody?.decision?.id === decisionId;
    out.sameDecision = out.decisionResolves &&
      decBody.decision.outcome === body.decision?.outcome &&
      JSON.stringify(decBody.decision.reasonCodes) === JSON.stringify(body.decision?.reasonCodes) &&
      decBody.decision.evidenceSnapshotId === body.decision?.evidenceSnapshotId;
    const ev = await fetch(`${base}/v1/decisions/${decisionId}/evidence`, { headers: auth(OPERATOR) });
    const evBody = (await ev.json().catch(() => null)) as any;
    out.evidenceVerified = ev.status === 200 && evBody?.verified === true && evBody?.evidence?.decisionId === decisionId;
    const crossDec = await fetch(`${base}/v1/decisions/${decisionId}`, { headers: auth(ATLAS) });
    const crossEv = await fetch(`${base}/v1/decisions/${decisionId}/evidence`, { headers: auth(ATLAS) });
    out.crossTenant404 = crossDec.status === 404 && crossEv.status === 404;
    return out;
  } finally {
    server.kill("SIGTERM");
    await closed;
  }
}

// These cases need no database themselves. They exercise the actual offline
// verifier and CLI, never an in-memory substitute for the database export.
async function decisionExportOffline() {
  const dir = mkdtempSync(join(tmpdir(), "sg-decision-export-"));
  const file = join(dir, "decisions.jsonl");
  const core = SignalGridCore.demo();
  const token = core.demoApiKeys().find(k => k.tenantId === "tenant_northwind" && k.role === "operator")!.token;
  const result = core.evaluate(token, { identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session" });
  const decision = core.getDecision(token, result.decisionId);
  const snapshot = core.getSnapshot(token, decision.evidenceSnapshotId);
  const line: DecisionExportLine = {
    stored: { id: decision.id, tenantId: decision.tenantId, createdAt: decision.createdAt,
      outcome: decision.outcome, snapshotId: snapshot.id, snapshotTenantId: snapshot.tenantId, snapshotDecisionId: snapshot.decisionId },
    decision, snapshot,
  };
  const content = JSON.stringify(line) + "\n";
  const digest = (bytes: string) => createHash("sha256").update(bytes).digest("hex");
  // A fixture manifest, independent of the export code, pins the public format.
  const manifest = {
    format: "signalgrid-decisions-ndjson", formatVersion: 1, tenantId: decision.tenantId,
    recordCount: 1, firstTs: decision.createdAt, lastTs: decision.createdAt, fileSha256: digest(content),
    omitted: ["audit ledger", "sessions", "decisions held only in memory"],
    verification: "Checks file SHA-256, count, evidence digests, tenant, snapshot links and stored outcome consistency. " +
      "Does not authenticate the database or re-evaluate decisions. Evidence digests do not cover outcomes; " +
      "only the file SHA-256 protects outcomes after export. Record that SHA-256 separately outside this file and manifest.",
  };
  const restore = () => {
    writeFileSync(file, content);
    writeFileSync(file + ".manifest.json", JSON.stringify(manifest));
  };
  const refused = async (fn: () => unknown) => { try { await fn(); return false; } catch { return true; } };
  const cli = (args: string[]) => {
    const env = { ...process.env }; delete env.DATABASE_URL;
    return spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(new URL("./decision-export.ts", import.meta.url)), ...args], { env, encoding: "utf8" });
  };
  try {
    restore();
    check("offline: intact fixture verifies", (await verifyDecisionExport(file)).recordCount === 1);
    const verified = cli(["verify", file]);
    check("offline CLI: verify works with DATABASE_URL unset and prints no identities",
      verified.status === 0 && verified.stdout.includes("records: 1") && !verified.stdout.includes(decision.identityId) && !verified.stdout.includes(decision.tenantId));
    writeFileSync(file, content.replace(decision.identityId, "changed-reference"));
    check("offline: changed byte is refused", await refused(() => verifyDecisionExport(file)));
    restore(); writeFileSync(file, "");
    check("offline: removed last line is refused", await refused(() => verifyDecisionExport(file)));
    restore(); rmSync(file + ".manifest.json");
    check("offline: missing manifest is refused", await refused(() => verifyDecisionExport(file)));
    restore(); writeFileSync(file + ".manifest.json", JSON.stringify({ ...manifest, formatVersion: 999 }));
    check("offline: unknown format is refused", await refused(() => verifyDecisionExport(file)));
    restore(); writeFileSync(file, "");
    writeFileSync(file + ".manifest.json", JSON.stringify({ ...manifest, recordCount: 0, fileSha256: digest("") }));
    check("offline: empty file with matching digest is refused", await refused(() => verifyDecisionExport(file)));
    const rewrite = (row: DecisionExportLine) => {
      const bytes = JSON.stringify(row) + "\n";
      writeFileSync(file, bytes);
      writeFileSync(file + ".manifest.json", JSON.stringify({ ...manifest, fileSha256: digest(bytes) }));
    };
    const altered = structuredClone(line);
    altered.decision.outcome = altered.decision.outcome === "deny" ? "allow" : "deny";
    rewrite(altered);
    check("offline: stored outcome mismatch is refused even with a matching file hash", await refused(() => verifyDecisionExport(file)));
    altered.stored.outcome = altered.decision.outcome;
    rewrite(altered);
    check("offline LIMIT: changing BOTH outcomes and correcting the manifest hash passes (no authentication)", (await verifyDecisionExport(file)).recordCount === 1);
    console.log("Offline verification limitation: changing both outcomes and the manifest SHA-256 passes; keep the original SHA-256 separately.");
    for (const [name, mutate] of [
      ["evidence digest", (r: DecisionExportLine) => { r.snapshot.capturedAt += "changed"; }],
      ["snapshot id (outside its digest)", (r: DecisionExportLine) => { r.snapshot.id += "changed"; }],
      ["snapshot decision link", (r: DecisionExportLine) => { r.stored.snapshotDecisionId += "changed"; }],
      ["tenant", (r: DecisionExportLine) => { r.stored.tenantId = "tenant_atlas"; }],
      ["unknown outcome", (r: DecisionExportLine) => { (r.decision as any).outcome = r.stored.outcome = "unknown"; }],
    ] as const) {
      const row = structuredClone(line); mutate(row); rewrite(row);
      check(`offline: ${name} mismatch refused with corrected file hash`, await refused(() => verifyDecisionExport(file)));
    }
    restore();
    writeFileSync(file + ".manifest.json", JSON.stringify({ ...manifest, recordCount: 2 }));
    check("offline: line count mismatch is refused", await refused(() => verifyDecisionExport(file)));
    await decisionExportLineByLine(file, manifest, () => {
      const id = core.evaluate(token, { identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session" }).decisionId;
      const d = core.getDecision(token, id); const e = core.getSnapshot(token, d.evidenceSnapshotId);
      return { stored: { id: d.id, tenantId: d.tenantId, createdAt: d.createdAt, outcome: d.outcome,
        snapshotId: e.id, snapshotTenantId: e.tenantId, snapshotDecisionId: e.decisionId }, decision: d, snapshot: e };
    });
    restore();
    const absent = join(dir, "absent.jsonl");
    const missingDb = cli(["export", "--tenant", decision.tenantId, "--out", absent]);
    check("export CLI: missing DATABASE_URL refuses and creates neither file", missingDb.status !== 0 && !existsSync(absent) && !existsSync(absent + ".manifest.json"));
    check("export: blank tenant refused before connecting", await refused(() => exportDecisions(" ", absent, "unused")) && !existsSync(absent));
    check("export CLI: unknown arguments refuse", cli(["export", "--tenant", decision.tenantId, "--out", absent, "--unknown", "yes"]).status !== 0);
    let queries = 0;
    const neverConnect = { query: async () => { queries++; throw new Error("must not query"); } };
    check("export: existing data refused before DB access", await refused(() => exportDecisionTransaction(neverConnect, decision.tenantId, file)) && readFileSync(file, "utf8") === content);
    writeFileSync(absent + ".manifest.json", "keep");
    check("export: manifest collision removes new data and preserves old manifest", await refused(() => exportDecisionTransaction(neverConnect, decision.tenantId, absent)) && !existsSync(absent) && readFileSync(absent + ".manifest.json", "utf8") === "keep");
    rmSync(absent + ".manifest.json"); mkdirSync(absent + ".manifest.json");
    check("export: manifest creation error removes new data", await refused(() => exportDecisionTransaction(neverConnect, decision.tenantId, absent)) && !existsSync(absent));
    check("export: file collisions issue no database query", queries === 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// The verifier reads line by line: where a read ends must not matter, and an
// intact file longer than the longest possible string must still verify.
async function decisionExportLineByLine(file: string, manifest: object, mintLine: () => DecisionExportLine) {
  const reason = async (readBytes?: number) => {
    try { await verifyDecisionExport(file, readBytes); return "verified"; } catch (err) { return (err as Error).message; }
  };
  const made: DecisionExportLine[] = [];
  const row = (note: string) => { // the evidence digest does not cover requestContext
    const r = structuredClone(mintLine());
    (r.decision as any).requestContext = { note };
    made.push(r);
    return Buffer.from(JSON.stringify(r) + "\n", "utf8");
  };
  const write = (parts: Iterable<Buffer>) => {
    const fd = openSync(file, "w");
    const hash = createHash("sha256");
    try {
      for (const part of parts) { hash.update(part); for (let at = 0; at < part.length;) at += writeSync(fd, part, at); }
    } finally { closeSync(fd); }
    return hash.digest("hex");
  };
  // `parts` is written first, so a generator has filled `made` by then.
  const save = (parts: Iterable<Buffer>, recordCount: number) => {
    const fileSha256 = write(parts);
    writeFileSync(file + ".manifest.json", JSON.stringify({ ...manifest, recordCount, fileSha256,
      firstTs: made[0]!.stored.createdAt, lastTs: made[recordCount - 1]!.stored.createdAt }));
  };
  const small = [row("é€😀"), row("plain"), row("日本")];
  save(small, 3);
  const sizes = [1, 2, 3, 7, small[0]!.length - 1, small[0]!.length, small[0]!.length + 1];
  const results: string[] = [];
  for (const size of sizes) results.push(await reason(size));
  check("offline: the same file verifies wherever a read ends", results.every(r => r === "verified"));
  save([small[0]!, small[1]!.subarray(0, -1)], 2);
  check("offline: a last line without its newline is refused", (await reason(7)) === "incomplete JSON line");
  save([small[0]!, small[0]!], 2);
  check("offline: a repeated decision is refused", (await reason(7)) === "duplicate decision");
  save([...small, Buffer.from("\n")], 3);
  check("offline: an extra empty line is refused", (await reason(7)) === "decision count mismatch");
  save([small[0]!, Buffer.from("no record\n")], 2);
  writeFileSync(file + ".manifest.json", JSON.stringify({ ...manifest, recordCount: 2, fileSha256: "0".repeat(64) }));
  check("offline: a wrong file hash is the reason given, also when a line is bad", (await reason()) === "file SHA-256 mismatch");
  // Few long lines instead of many short ones keep this case fast.
  const note = "x".repeat(16 * 1024 * 1024);
  const count = Math.floor(bufferConstants.MAX_STRING_LENGTH / note.length) + 1;
  made.length = 0;
  save((function* () { for (let n = 0; n < count; n++) { const bytes = row(note); made.at(-1)!.decision.requestContext = undefined as any; yield bytes; } })(), count);
  const longer = statSync(file).size > bufferConstants.MAX_STRING_LENGTH;
  check("offline: an intact file longer than the longest string verifies", longer && (await reason()) === "verified");
}

// Real Postgres only: an exported transaction is injectable solely to interleave
// another REAL connection at a page boundary and plant a mismatching count.
async function decisionExportPg(admin: Admin, store: PostgresDecisionStore, mint: () => { decision: any; snapshot: any }, tenantId: string) {
  const { Client } = await import("pg");
  const dir = mkdtempSync(join(tmpdir(), "sg-decision-export-pg-"));
  const file = (name: string) => join(dir, name);
  const client = new Client({ connectionString: url });
  await client.connect();
  const absent = (name: string) => !existsSync(file(name)) && !existsSync(file(name) + ".manifest.json");
  const expectRefusal = async (name: string, run: () => Promise<unknown>, reason: string) => {
    let message = "";
    try { await run(); } catch (err) { message = (err as Error).message; }
    check(`PG export refuses ${name}, leaves neither file`, message.includes(reason) && absent(name));
  };
  const tableCounts = async () => (await admin.query(`SELECT
    (SELECT count(*) FROM ONLY public.decisions)::text AS decisions,
    (SELECT count(*) FROM ONLY public.evidence_snapshots)::text AS snapshots`)).rows[0];
  const exportTo = (name: string) => exportDecisions(tenantId, file(name), url);
  let createdRole = false;
  try {
    await admin.query("TRUNCATE public.decisions, public.evidence_snapshots");
    const rows = Array.from({ length: 250 }, () => mint());
    const sameTime = "2026-12-01T12:00:00.000Z";
    for (const row of rows) await store.saveDecision({ ...row.decision, createdAt: sameTime }, row.snapshot);
    const foreign = mint();
    const otherTenant = "tenant_atlas";
    await store.saveDecision({ ...foreign.decision, tenantId: otherTenant }, { ...foreign.snapshot, tenantId: otherTenant });
    // No valid snapshot for the planted child: including it must refuse, never
    // silently export a subset that appears complete.
    await admin.query("CREATE TABLE public.sg_export_child () INHERITS (public.decisions)");
    await admin.query(`INSERT INTO public.sg_export_child (id, tenant_id, created_at, outcome, data)
      VALUES ('planted-export-child', $1, now(), 'deny', '{}'::jsonb)`, [tenantId]);
    const before = await tableCounts();
    const exported = await exportTo("all");
    const lines = readFileSync(file("all"), "utf8").trimEnd().split("\n").map(s => JSON.parse(s) as DecisionExportLine);
    check("PG export: 250 same-time decisions yield 250 different lines in 3 pages", exported.recordCount === 250 && exported.pages === 3 && new Set(lines.map(r => r.decision.id)).size === 250);
    check("PG export: another tenant and inherited child never appear", lines.length === 250 && lines.every(r => r.decision.tenantId === tenantId && r.decision.id !== "planted-export-child"));
    check("PG export: full decision and snapshot survive", lines.every(r => verifySnapshot(r.snapshot) && r.decision.requestContext !== undefined));
    check("PG export: writes nothing to either table", JSON.stringify(before) === JSON.stringify(await tableCounts()));
    check("PG export: both files are operator-only", (statSync(file("all")).mode & 0o777) === 0o600 && (statSync(file("all") + ".manifest.json").mode & 0o777) === 0o600);
    const env = { ...process.env }; delete env.DATABASE_URL;
    const offline = spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(new URL("./decision-export.ts", import.meta.url)), "verify", file("all")], { env, encoding: "utf8" });
    check("PG export: all 250 verify offline without DATABASE_URL", offline.status === 0 && offline.stdout.includes("records: 250"));
    const repeated = await exportTo("repeated");
    check("PG export: unchanged database produces identical bytes", repeated.fileSha256 === exported.fileSha256);
    await admin.query("DROP TABLE public.sg_export_child");
    // Use sub-millisecond database times, never round the cursor through JS Date.
    await admin.query("UPDATE ONLY public.decisions SET created_at = '2026-12-01 12:00:00.123456+00' WHERE tenant_id = $1", [tenantId]);
    const micro = await exportTo("microseconds");
    check("PG export: microsecond cursor terminates with each record once", micro.recordCount === 250 && micro.firstTs.includes(".123456"));
    let pages = 0;
    const concurrent = await exportDecisionTransaction({ query: async (sql, params) => {
      const result = await client.query(sql, params);
      if (sql.includes("ORDER BY") && ++pages === 1) { const added = mint(); await store.saveDecision({ ...added.decision, createdAt: "2026-12-02T12:00:00.000Z" }, added.snapshot); } // later than the cursor: only the fixed view hides it
      return result;
    } }, tenantId, file("concurrent"));
    check("PG export: save between pages cannot change the transaction snapshot", concurrent.recordCount === 250 && concurrent.fileSha256 === micro.fileSha256 && (await store.countDecisions(tenantId)) === 251);
    await expectRefusal("unknown-tenant", () => exportDecisions("no-such-tenant", file("unknown-tenant"), url), "no decisions");
    await expectRefusal("count-mismatch", () => exportDecisionTransaction({ query: async (sql, params) => {
      const result = await client.query(sql, params);
      return sql.includes("count(*)") ? { rows: [{ n: "999" }] } : result;
    } }, tenantId, file("count-mismatch")), "count mismatch");
    const target = rows[0]!;
    const snapData = JSON.stringify(target.snapshot);
    await admin.query("UPDATE ONLY public.decisions SET outcome = $2 WHERE id = $1", [target.decision.id, target.decision.outcome === "allow" ? "deny" : "allow"]);
    await expectRefusal("outcome", () => exportTo("outcome"), "outcome");
    await admin.query("UPDATE ONLY public.decisions SET outcome = $2 WHERE id = $1", [target.decision.id, target.decision.outcome]);
    for (const [name, sql, params] of [
      ["bad-digest", "UPDATE ONLY public.evidence_snapshots SET data = jsonb_set(data, '{digest}', '\"bad\"') WHERE id = $1", [target.snapshot.id]],
      ["wrong-decision", "UPDATE ONLY public.evidence_snapshots SET decision_id = 'another-decision' WHERE id = $1", [target.snapshot.id]],
      ["wrong-snapshot-id", "UPDATE ONLY public.evidence_snapshots SET data = jsonb_set(data, '{id}', '\"another-snapshot\"') WHERE id = $1", [target.snapshot.id]],
      ["wrong-snapshot-tenant", "UPDATE ONLY public.evidence_snapshots SET tenant_id = 'tenant_atlas' WHERE id = $1", [target.snapshot.id]],
      ["missing-snapshot", "DELETE FROM ONLY public.evidence_snapshots WHERE id = $1", [target.snapshot.id]],
    ] as const) {
      await admin.query(sql, [...params]);
      await expectRefusal(name, () => exportTo(name), "snapshot");
      await admin.query(`INSERT INTO public.evidence_snapshots (id, tenant_id, decision_id, data) VALUES ($1,$2,$3,$4)
        ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id, decision_id = EXCLUDED.decision_id, data = EXCLUDED.data`, [target.snapshot.id, tenantId, target.decision.id, snapData]);
    }
    // Existing paths survive a refusal, including a failure creating manifest.
    writeFileSync(file("existing"), "keep");
    let refusedExisting = false; try { await exportTo("existing"); } catch { refusedExisting = true; }
    check("PG export: existing data never overwritten", refusedExisting && readFileSync(file("existing"), "utf8") === "keep");
    writeFileSync(file("manifest-exists") + ".manifest.json", "keep");
    try { await exportTo("manifest-exists"); } catch { /* asserted below */ }
    check("PG export: existing manifest preserved and new data removed", !existsSync(file("manifest-exists")) && readFileSync(file("manifest-exists") + ".manifest.json", "utf8") === "keep");
    mkdirSync(file("manifest-directory") + ".manifest.json");
    try { await exportTo("manifest-directory"); } catch { /* asserted below */ }
    check("PG export: manifest creation failure removes data", !existsSync(file("manifest-directory")));
    // A restricted role sees a plausible subset unless row_security=off makes
    // Postgres error. No password or second login is needed for SET LOCAL ROLE.
    await admin.query("CREATE ROLE sg_export_restricted NOLOGIN NOSUPERUSER NOBYPASSRLS");
    createdRole = true;
    await admin.query("GRANT USAGE ON SCHEMA public TO sg_export_restricted");
    await admin.query("GRANT SELECT ON public.decisions, public.evidence_snapshots TO sg_export_restricted");
    await admin.query("ALTER TABLE public.decisions ENABLE ROW LEVEL SECURITY");
    await admin.query(`CREATE POLICY sg_export_subset ON public.decisions FOR SELECT TO sg_export_restricted
      USING (id IN (SELECT decision_id FROM ONLY public.evidence_snapshots ORDER BY id LIMIT 80))`);
    await expectRefusal("rls", () => exportDecisionTransaction({ query: async (sql, params) => {
      const result = await client.query(sql, params);
      if (sql.startsWith("BEGIN")) await client.query("SET LOCAL ROLE sg_export_restricted");
      return result;
    } }, tenantId, file("rls")), "row-level security");
    await admin.query("ALTER TABLE public.decisions DISABLE ROW LEVEL SECURITY");
    const readOnly = await exportDecisionTransaction({ query: async (sql, params) => {
      const result = await client.query(sql, params);
      if (sql.startsWith("BEGIN")) await client.query("SET LOCAL ROLE sg_export_restricted");
      return result;
    } }, tenantId, file("select-only"));
    check("PG export: a SELECT-only role succeeds without DDL or write privileges", readOnly.recordCount === 251);
    await expectRefusal("read-only", () => exportDecisionTransaction({ query: async (sql, params) => {
      if (sql.includes("count(*)")) await client.query("DELETE FROM ONLY public.decisions WHERE false");
      return client.query(sql, params);
    } }, tenantId, file("read-only")), "read-only transaction");
  } finally {
    await client.end();
    await admin.query("DROP POLICY IF EXISTS sg_export_subset ON public.decisions");
    await admin.query("ALTER TABLE public.decisions DISABLE ROW LEVEL SECURITY");
    await admin.query("DROP TABLE IF EXISTS public.sg_export_child");
    if (createdRole) {
      await admin.query("DROP OWNED BY sg_export_restricted");
      await admin.query("DROP ROLE sg_export_restricted");
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
