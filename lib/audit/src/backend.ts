// Audit ledger storage backends.
//
// The ledger is a hash chain: each record's `prevHash` must equal the previous
// record's `hash`. So "read the current head, build the record against it, then
// persist" MUST be atomic — otherwise two concurrent appends could both chain
// off the same head and fork the ledger. Every backend therefore exposes a
// single `appendWithChain(build)` critical section rather than separate
// read-head / insert calls.
//
// Selection is gated and fail-safe: the default (no DATABASE_URL) is the
// in-memory backend, so the public build, the deterministic proofs, and every
// test keep their existing behavior. A Postgres backend is used ONLY when
// DATABASE_URL is set (a real production deploy). `pg` is imported lazily so it
// is never loaded on the default path.

import { durableDatabaseUrl } from "./database-url";
import { assertStructuralPosture, catalogQuery, PINNED_PG_OPTIONS, pinnedConnectionString } from "./structural-posture";
import type { AuditRecord } from "./types";
import type { PoolClient } from "pg";

export interface AuditBackend {
  /** Atomically: read the head hash, build the record against it, persist it. */
  appendWithChain(build: (prevHash: string) => AuditRecord): Promise<AuditRecord>;
  /** Records in insertion order, sliced. */
  getRecords(limit: number, offset: number): Promise<AuditRecord[]>;
  /**
   * The next `limit` records in insertion order AFTER an opaque `cursor` ("" =
   * the start of the ledger), plus the cursor of the last record returned. The
   * whole-chain walk (`verifyLedgerFull`) pages with this when it exists: on
   * Postgres an OFFSET read re-scans every skipped row, so paging a long ledger
   * by OFFSET costs roughly the square of its length; a keyset read on `seq`
   * keeps the walk linear. The cursor is only ever one this method returned.
   */
  getRecordsAfter?(cursor: string, limit: number): Promise<{ records: AuditRecord[]; cursor: string }>;
  /** Row count of the ledger itself (durable backends): the whole-chain walk cross-checks it. */
  countRecords?(): Promise<number>;
  /** One tenant's records in ledger order, sliced (a READ view over the one chain). */
  getRecordsForTenant?(tenantId: string, limit: number, offset: number): Promise<AuditRecord[]>;
  /**
   * Round-trip readiness probe (durable backends only). Resolves when the
   * backend can actually append — connection AND privileges — and rejects
   * otherwise, so /readyz reflects fitness rather than mere liveness.
   */
  ping?(): Promise<void>;
  /** Optional teardown (Postgres pool). */
  close?(): Promise<void>;
}

// ── in-memory (default, fixture-safe) ───────────────────────────────────────
export class InMemoryAuditBackend implements AuditBackend {
  private ledger: AuditRecord[] = [];
  private headHash = "";

  async appendWithChain(build: (prevHash: string) => AuditRecord): Promise<AuditRecord> {
    const record = build(this.headHash);
    this.ledger.push(record);
    this.headHash = record.hash;
    return record;
  }

  async getRecords(limit: number, offset: number): Promise<AuditRecord[]> {
    return this.ledger.slice(offset, offset + limit);
  }
  async getRecordsAfter(cursor: string, limit: number): Promise<{ records: AuditRecord[]; cursor: string }> {
    const start = cursor === "" ? 0 : Number(cursor);
    const records = this.ledger.slice(start, start + limit);
    return { records, cursor: String(start + records.length) };
  }
  async getRecordsForTenant(tenantId: string, limit: number, offset: number): Promise<AuditRecord[]> {
    return this.ledger.filter((r) => r.tenantId === tenantId).slice(offset, offset + limit);
  }
}

// ── Postgres (production; used only when DATABASE_URL is set) ────────────────
// A monotonic `seq` gives a total insertion order; a transaction-scoped
// advisory lock serializes the read-head → insert critical section so the hash
// chain cannot fork under concurrent writers.
const ADVISORY_LOCK_KEY = 0x516e414c; // "sgAL" — stable per-ledger lock id

// node-postgres returns TIMESTAMPTZ as a Date; re-serialize to the exact ISO string
// the hash was computed over so verifyLedger recomputes equal.
const rowToRecord = (r: any): AuditRecord => ({
  id: r.id,
  ts: r.ts instanceof Date ? r.ts.toISOString() : String(r.ts),
  requestId: r.request_id ?? undefined,
  actor: r.actor,
  eventType: r.event_type,
  target: r.target ?? undefined,
  meta: r.meta ?? undefined,
  tenantId: r.tenant_id ?? undefined,
  prevHash: r.prev_hash,
  hash: r.hash,
});

export class PostgresAuditBackend implements AuditBackend {
  private pool: any;
  private ready: Promise<void>;
  private retry: Promise<void> | null = null;
  private readonly connectionString: string;

  constructor(connectionString: string) {
    this.connectionString = connectionString;
    this.ready = this.init(connectionString);
    // A caller may never await this.ready (readyz can bail on an earlier
    // component before probing this one) — without a standing handler, a
    // rejected eager init becomes an unhandledRejection that KILLS the
    // process. The branch below only defuses that; ensureReady still sees and
    // retries the real rejection.
    this.ready.catch(() => {});
  }

  /**
   * A REJECTED first init must not poison this class forever (the same review
   * finding fixed in PostgresDecisionStore): boot before the database, the
   * first query rejects, and `this.ready` is a permanently cached rejection —
   * every later call replays the stale failure while the recovered database
   * sits reachable, healed only by a process restart that liveness-keyed
   * orchestration never triggers. A failed init is RETRIED on next use, after
   * tearing down any half-built pool.
   */
  private async ensureReady(): Promise<void> {
    try {
      await this.ready;
      return;
    } catch {
      // fall through to the single-flight rebuild below
    }
    // SINGLE-FLIGHT: a recovery burst after an outage must not have every
    // caller independently tear down and rebuild the pool — overlapping
    // retries overwrite each other's pool reference, leak the orphaned pools'
    // connections, and can exhaust the server. The first caller performs the
    // rebuild; every concurrent caller awaits that same attempt.
    if (!this.retry) {
      this.retry = (async () => {
        if (this.pool) {
          try { await this.pool.end(); } catch { /* the old pool may already be dead */ }
          this.pool = undefined;
        }
        await this.init(this.connectionString);
      })();
      this.ready = this.retry;
      this.ready.catch(() => {});
      this.retry.finally(() => { this.retry = null; }).catch(() => {});
    }
    await this.ready;
  }

  private async init(connectionString: string): Promise<void> {
    // Lazy import so `pg` is only loaded when a Postgres backend is selected.
    const pg = await import("pg");
    const Pool = (pg as any).default?.Pool ?? (pg as any).Pool;
    this.pool = new Pool({ connectionString: pinnedConnectionString(connectionString), max: 10, options: PINNED_PG_OPTIONS });
    // pg removes failed idle clients and replaces them as needed. Handle the
    // pool event so an idle disconnect does not become an uncaught exception.
    this.pool.on("error", (err: { code?: unknown } | null | undefined) => {
      // Log only a bounded SQLSTATE; error messages can contain private values.
      const code = typeof err?.code === "string" && /^[0-9A-Z]{5}$/.test(err.code) ? err.code : "unknown";
      console.error("[audit] Idle Postgres client error", { code });
    });
    try {
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS public.audit_ledger (
          seq        BIGSERIAL PRIMARY KEY,
          id         TEXT NOT NULL,
          ts         TIMESTAMPTZ NOT NULL,
          request_id TEXT,
          actor      JSONB NOT NULL,
          event_type TEXT NOT NULL,
          target     JSONB,
          meta       JSONB,
          tenant_id  TEXT,
          prev_hash  TEXT NOT NULL,
          hash       TEXT NOT NULL
        );
      `);
    } catch (err) {
      // Under the role split the runtime credential holds NO DDL privilege, and
      // PostgreSQL rejects even CREATE TABLE IF NOT EXISTS without CREATE on the
      // schema — before checking whether the table exists. A denied bootstrap is
      // FINE exactly when migrations already built the schema: verify that and
      // proceed. A denied bootstrap over a missing table is a misconfiguration,
      // named precisely instead of surfacing as a bare permission error.
      if ((err as { code?: string }).code !== "42501") throw err;
      const probe = await this.pool.query("SELECT to_regclass('public.audit_ledger') IS NOT NULL AS ok");
      if (!probe.rows[0]?.ok) {
        throw new Error(
          "audit_ledger does not exist and this credential may not create it — " +
            "run `pnpm run db:migrate` with the admin credential first (the runtime role owns no schema).",
        );
      }
      // Existence is not usability: the appender needs SELECT (chain head) +
      // INSERT + USAGE on the seq sequence, and nothing else. Verify exactly
      // that, so missing grants read as "not ready" here instead of a 42501
      // on the first append — which for the LEDGER would mean decisions
      // happening without their audit trail.
      await this.assertPrivileges();
    }
    // Unconditionally, on BOTH branches: `CREATE TABLE IF NOT EXISTS` is a no-op
    // against an OLDER shape, so a pre-v3 ledger reported READY while `GET /v1/audit`
    // (`WHERE tenant_id = $1`) answered 500.
    await this.assertSchema();
  }

  /** The `tenant_id` column the tenant-scoped reads bind to. Checked on init AND on
   *  every ping(), like assertPrivileges, so a schema regressing under a running
   *  process is NOT ready. A future migration adds its own check. */
  private async assertSchema(): Promise<void> {
    const res = await catalogQuery(this.pool, 
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'audit_ledger'
          AND column_name = 'tenant_id'`,
    );
    if (res.rowCount === 0) {
      throw new Error(
        "audit_ledger is missing column(s) tenant_id — the schema predates migration 3 " +
          "(audit-ledger-tenant-2026-09-01). Run `pnpm run db:migrate` with the admin credential; " +
          "refusing to report ready while the tenant-scoped audit reads would fail.",
      );
    }
  }

  /** The exact privileges appendWithChain needs; also run on every ping() so
   *  /readyz flips when the posture regresses mid-flight. */
  private async assertPrivileges(): Promise<void> {
    const priv = await catalogQuery(this.pool, `
      SELECT has_table_privilege('public.audit_ledger', 'SELECT')
         AND has_table_privilege('public.audit_ledger', 'INSERT')
         AND has_sequence_privilege(pg_get_serial_sequence('public.audit_ledger', 'seq'), 'USAGE') AS ok,
             has_any_column_privilege('public.audit_ledger', 'UPDATE')
          OR has_table_privilege('public.audit_ledger', 'DELETE')
          OR has_table_privilege('public.audit_ledger', 'TRUNCATE')
          OR has_any_column_privilege('public.audit_ledger', 'REFERENCES')
          -- TRIGGER lets the runtime attach a trigger that suppresses or edits appends
          OR has_table_privilege('public.audit_ledger', 'TRIGGER')
          -- sequence UPDATE means setval(): the append counter could be wedged
          OR has_sequence_privilege(pg_get_serial_sequence('public.audit_ledger', 'seq'), 'UPDATE') AS forbidden
    `);
    if (!priv.rows[0]?.ok) {
      throw new Error(
        "this credential is missing privileges on audit_ledger (or its sequence) — re-apply the " +
          "role split with the admin credential (`pnpm run db:migrate`); refusing to report ready " +
          "for appends that would fail.",
      );
    }
    // The append-only boundary is a NEGATIVE claim, so readiness must also
    // check the forbidden direction: a grant of UPDATE (table- or
    // column-level), DELETE, or TRUNCATE that appears under a running process
    // means the ledger is rewritable — that is not a ready state for a
    // tamper-evidence component, whatever the required privileges say.
    if (priv.rows[0]?.forbidden) {
      throw new Error(
        "this credential holds FORBIDDEN privileges on audit_ledger (UPDATE, DELETE, TRUNCATE, REFERENCES or TRIGGER — " +
          "directly, via PUBLIC, or column-level): the ledger would not be append-only. Re-apply the " +
          "role split with the admin credential (`pnpm run db:migrate`); refusing to report ready.",
      );
    }
  }

  async ping(): Promise<void> {
    await this.ensureReady();
    await this.pool.query("SELECT 1");
    await this.assertPrivileges();
    await this.assertSchema();
    await assertStructuralPosture(this.pool, ["audit_ledger"]);
    // A sequence rewound below max(seq) (an admin setval) fails appends closed on a
    // duplicate key — readiness must say so before the first append does.
    const seqRes = await catalogQuery(
      this.pool,
      `SELECT (SELECT max(seq) FROM ONLY public.audit_ledger) AS max_seq,
              (SELECT last_value FROM pg_catalog.pg_sequences
                WHERE schemaname = 'public' AND sequencename = 'audit_ledger_seq_seq') AS last_value,
              (SELECT seqmax FROM pg_catalog.pg_sequence
                WHERE seqrelid = pg_catalog.to_regclass('public.audit_ledger_seq_seq')) AS seq_max`,
    );
    const { max_seq, last_value, seq_max } = seqRes.rows[0] ?? {};
    // Within a million of the sequence's own maximum, the next appends fail on overflow.
    if (last_value != null && seq_max != null && BigInt(last_value) > BigInt(seq_max) - 1_000_000n) {
      throw new Error(
        "the audit_ledger sequence (last_value " + last_value + ") is within 1,000,000 of its maximum " + seq_max +
          " — appends are about to overflow; refusing to report ready.",
      );
    }
    if (max_seq != null && (last_value == null || BigInt(last_value) < BigInt(max_seq))) {
      throw new Error(
        "the audit_ledger sequence (last_value " + last_value + ") sits below max(seq) " + max_seq +
          " — it was rewound; appends would fail on a duplicate key. Repair with the admin credential; refusing to report ready.",
      );
    }
  }

  async appendWithChain(build: (prevHash: string) => AuditRecord): Promise<AuditRecord> {
    await this.ensureReady();
    const client = await this.pool.connect();
    try {
      // Explicit: no default_transaction_isolation (role, database, URL options) may move the
      // snapshot ahead of the lock wait, which would make the head read below stale.
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      const record = await this.appendOnClient(client, build);
      await client.query("COMMIT");
      return record;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Append on the caller's open READ COMMITTED transaction. The caller must roll
   * back on failure. This method never begins, commits, rolls back or releases it.
   * Make this the last statement before COMMIT: it holds the ledger's lock until
   * the transaction ends and changes search_path for the rest of the transaction.
   */
  async appendInTransaction(client: PoolClient, build: (prevHash: string) => AuditRecord): Promise<AuditRecord> {
    await this.ensureReady();
    // Probe both values across statements: a session already using row_security=off
    // must not be mistaken for an open transaction when SET LOCAL is ignored.
    await client.query("SET LOCAL row_security = on");
    const localOn = await client.query("SELECT pg_catalog.current_setting('row_security') AS row_security");
    await client.query("SET LOCAL row_security = off");
    // SET LOCAL has no lasting effect without an open transaction. READ COMMITTED
    // takes the head snapshot after the lock wait; a repeatable-read snapshot may
    // already be stale when another writer releases the lock.
    const settings = await client.query(
      "SELECT pg_catalog.current_setting('row_security') AS row_security, " +
        "pg_catalog.current_setting('transaction_isolation') AS isolation",
    );
    if (localOn.rows[0]?.row_security !== "on" || settings.rows[0]?.row_security !== "off" || settings.rows[0]?.isolation !== "read committed") {
      throw new Error("audit append requires an open READ COMMITTED transaction (row_security must be off)");
    }
    return this.appendOnClient(client, build);
  }

  private async appendOnClient(client: PoolClient, build: (prevHash: string) => AuditRecord): Promise<AuditRecord> {
    // Belt over the pool's startup option: pg_catalog first for this transaction, and the
    // lock called by its qualified name — a shadowing public.pg_advisory_xact_lock would
    // otherwise turn the serialization into a no-op and fork the chain.
    await client.query("SET LOCAL search_path = pg_catalog, pg_temp");
    // Serialize the critical section across all writers.
    await client.query("SELECT pg_catalog.pg_advisory_xact_lock($1::bigint)", [ADVISORY_LOCK_KEY]);
    // With row_security off a table that has RLS makes a statement ERROR instead of
    // silently filtering — a policy hiding the true head (enabled after the last
    // ping) must not let the append chain to an older row. ONLY: a table inheriting
    // from the ledger must not supply the head (or be read back).
    await client.query("SET LOCAL row_security = off");
    const head = await client.query(
      "SELECT seq::text AS seq_text, hash FROM ONLY public.audit_ledger ORDER BY seq DESC LIMIT 1",
    );
    const prevHash: string = head.rows[0]?.hash ?? "";
    const headSeq = BigInt(head.rows[0]?.seq_text ?? "0");
    const record = build(prevHash);
    const ins = await client.query(
      `INSERT INTO public.audit_ledger
         (id, ts, request_id, actor, event_type, target, meta, tenant_id, prev_hash, hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING seq::text AS seq_text`,
      [
        record.id,
        record.ts,
        record.requestId ?? null,
        JSON.stringify(record.actor),
        record.eventType,
        record.target ? JSON.stringify(record.target) : null,
        record.meta ? JSON.stringify(record.meta) : null,
        record.tenantId ?? null,
        record.prevHash,
        record.hash,
      ],
    );
    // An INSERT can succeed and write nothing (a BEFORE trigger returning
    // NULL). Returning the record then would report an append that never
    // reached the ledger.
    if (ins.rowCount !== 1) {
      throw new Error("audit append wrote " + ins.rowCount + " rows — refusing to report an unwritten record as appended");
    }
    // The ledger's order IS its seq: a row that did not land AFTER the head it chained
    // to (a forged default, a rewound or negative sequence) forks the chain silently.
    if (record.prevHash !== prevHash || BigInt(ins.rows[0].seq_text) <= headSeq) {
      throw new Error("audit append received seq " + ins.rows[0].seq_text + " not greater than the head seq " + headSeq + " it chained to — refusing to fork the ledger");
    }
    // rowCount is not proof of a write: a DO INSTEAD rule reports the rewritten
    // statement's count, and a BEFORE trigger can rewrite NEW. Read the row back
    // by id and compare it to what is about to be returned.
    const back = await client.query(
      `SELECT (hash = $2 AND prev_hash = $3 AND event_type = $4
               AND tenant_id IS NOT DISTINCT FROM $5::text AND request_id IS NOT DISTINCT FROM $6::text
               AND actor = $7::jsonb AND target IS NOT DISTINCT FROM $8::jsonb
               AND meta IS NOT DISTINCT FROM $9::jsonb AND ts = $10::timestamptz) AS same
         FROM ONLY public.audit_ledger WHERE id = $1`,
      [
        record.id, record.hash, record.prevHash, record.eventType, record.tenantId ?? null,
        record.requestId ?? null, JSON.stringify(record.actor),
        record.target ? JSON.stringify(record.target) : null,
        record.meta ? JSON.stringify(record.meta) : null, record.ts,
      ],
    );
    if (back.rows.length !== 1 || back.rows[0].same !== true) {
      throw new Error("audit append read-back found " + back.rows.length + " row(s) and/or content differing from what was appended — refusing to report it as appended");
    }
    return record;
  }

  async getRecords(limit: number, offset: number): Promise<AuditRecord[]> {
    await this.ensureReady();
    const res = await this.pool.query(
      `SELECT id, ts, request_id, actor, event_type, target, meta, tenant_id, prev_hash, hash
         FROM ONLY public.audit_ledger ORDER BY seq ASC OFFSET $1 LIMIT $2`,
      [offset, limit],
    );
    return res.rows.map(rowToRecord);
  }

  async getRecordsAfter(cursor: string, limit: number): Promise<{ records: AuditRecord[]; cursor: string }> {
    await this.ensureReady();
    // Keyset on the BIGSERIAL primary key: the index seeks straight to the page,
    // where OFFSET would re-scan every row before it. Same order as getRecords.
    const res = await this.pool.query(
      `SELECT seq, id, ts, request_id, actor, event_type, target, meta, tenant_id, prev_hash, hash
         FROM ONLY public.audit_ledger WHERE seq > $1 ORDER BY seq ASC LIMIT $2`,
      // "" starts BELOW every possible bigint: a row at seq <= 0 (forged default,
      // direct insert) must be walked, not skipped.
      [cursor === "" ? "-9223372036854775808" : cursor, limit],
    );
    const last = res.rows[res.rows.length - 1];
    return { records: res.rows.map(rowToRecord), cursor: last ? String(last.seq) : cursor };
  }

  async countRecords(): Promise<number> {
    await this.ensureReady();
    const res = await this.pool.query("SELECT count(*)::text AS n FROM ONLY public.audit_ledger");
    return Number(res.rows[0].n);
  }

  async getRecordsForTenant(tenantId: string, limit: number, offset: number): Promise<AuditRecord[]> {
    await this.ensureReady();
    const res = await this.pool.query(
      `SELECT id, ts, request_id, actor, event_type, target, meta, tenant_id, prev_hash, hash
         FROM ONLY public.audit_ledger WHERE tenant_id = $1 ORDER BY seq ASC OFFSET $2 LIMIT $3`,
      [tenantId, offset, limit],
    );
    return res.rows.map(rowToRecord);
  }

  async close(): Promise<void> {
    if (this.pool) await this.pool.end();
  }
}

// ── gated selector ──────────────────────────────────────────────────────────
let backend: AuditBackend | null = null;

/**
 * The active ledger backend. Fail-safe default is in-memory; Postgres is used
 * ONLY when DATABASE_URL is set. Cached after first selection.
 */
export function getAuditBackend(): AuditBackend {
  if (backend) return backend;
  // Same reading as the decision and session stores (database-url.ts): trimmed,
  // and a set-but-blank value refused (not cached) rather than read as "off".
  const url = durableDatabaseUrl();
  backend = url ? new PostgresAuditBackend(url) : new InMemoryAuditBackend();
  return backend;
}

/** Test/tooling hook: swap the backend explicitly (e.g. to point at a test DB). */
export function setAuditBackend(b: AuditBackend | null): void {
  backend = b;
}
