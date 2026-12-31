// Durable decision + evidence store (production persistence).
//
// The decision CORE stays pure and in-memory: it computes a decision
// deterministically with no I/O, which is what the proofs depend on. This store
// sits BESIDE the core as a durable sink — when DATABASE_URL is set, each
// computed decision and its evidence snapshot are persisted for retention and
// query, and the read paths serve from the database so records survive a
// restart. When DATABASE_URL is unset, `getDecisionStore()` returns null and the
// caller uses the core's in-memory store exactly as before (fixture-safe default).
//
// Tenant isolation is preserved structurally: every row carries `tenant_id`, and
// every single-object read is keyed on `(id, tenant_id)` — a decision is never
// looked up by id alone, mirroring the in-memory store's invariant.

import { durableDatabaseUrl, assertStructuralPosture, catalogQuery, PINNED_PG_OPTIONS, pinnedConnectionString } from "@workspace/audit";
import type { Decision, EvidenceSnapshot } from "@workspace/signalgrid-core";

export interface DecisionStore {
  /** Persist a decision and its evidence snapshot, WRITE-ONCE: a byte-identical
   *  retry is accepted, any other save under an existing id is refused. */
  saveDecision(decision: Decision, snapshot: EvidenceSnapshot): Promise<void>;
  /** A decision by id, ONLY if it belongs to the tenant (else null). */
  getDecision(tenantId: string, id: string): Promise<Decision | null>;
  /** A tenant's decisions, newest first, at most `limit` (default 100). With
   *  beforeId, start strictly after that tenant's decision; an unknown or foreign
   *  cursor throws DecisionCursorNotFoundError. A PAGE: callers reporting a total
   *  must ask countDecisions, never this array's length. */
  listDecisions(tenantId: string, limit?: number, beforeId?: string): Promise<Decision[]>;
  /** How many decisions the tenant has — the real count, independent of any page. */
  countDecisions(tenantId: string): Promise<number>;
  /** An evidence snapshot by id, ONLY if it belongs to the tenant (else null). */
  getSnapshot(tenantId: string, id: string): Promise<EvidenceSnapshot | null>;
  /**
   * Round-trip the backing store (a real query, not a cached answer). Rejects
   * when the store is configured but unreachable — which is exactly the state
   * `/readyz` exists to expose, so this must never swallow the failure.
   */
  ping?(): Promise<void>;
  close?(): Promise<void>;
}

export class DecisionCursorNotFoundError extends Error {
  constructor() {
    super("Decision cursor not found");
    this.name = "DecisionCursorNotFoundError";
  }
}

export class PostgresDecisionStore implements DecisionStore {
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
   * A REJECTED first init must not poison the store forever — a review finding,
   * and the scenario is mundane: the pod boots before the database, the first
   * request's CREATE TABLE rejects, and `this.ready` becomes a permanently
   * cached rejection. Every later call — including /readyz's "probe" — then
   * awaits the same stale failure while the recovered database sits reachable,
   * and only a process restart heals it (which liveness-keyed orchestration
   * never triggers, because /healthz stays green). So: a failed init is
   * RETRIED on next use, after tearing down any half-built pool. A probe is
   * only a probe if it can change its answer.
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
    const pg = await import("pg");
    const Pool = (pg as any).default?.Pool ?? (pg as any).Pool;
    this.pool = new Pool({ connectionString: pinnedConnectionString(connectionString), max: 10, options: PINNED_PG_OPTIONS });
    // pg removes failed idle clients and creates replacements on demand.
    // Handle the error event so an idle disconnect cannot crash the process.
    this.pool.on("error", (err: { code?: unknown } | null | undefined) => {
      // Log only a bounded SQLSTATE; error messages can contain private values.
      const code = typeof err?.code === "string" && /^[0-9A-Z]{5}$/.test(err.code) ? err.code : "unknown";
      console.error("[decision-store] Idle Postgres client error", { code });
    });
    try {
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS public.decisions (
          id         TEXT PRIMARY KEY,
          tenant_id  TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL,
          outcome    TEXT NOT NULL,
          data       JSONB NOT NULL
        );
        CREATE INDEX IF NOT EXISTS decisions_tenant_created_idx
          ON public.decisions (tenant_id, created_at DESC);
        CREATE TABLE IF NOT EXISTS public.evidence_snapshots (
          id          TEXT PRIMARY KEY,
          tenant_id   TEXT NOT NULL,
          decision_id TEXT NOT NULL,
          data        JSONB NOT NULL
        );
      `);
    } catch (err) {
      // Under the role split the runtime credential holds NO DDL privilege, and
      // PostgreSQL rejects even CREATE TABLE IF NOT EXISTS without CREATE on the
      // schema. A denied bootstrap is fine exactly when migrations already built
      // the schema: verify that and proceed; otherwise name the real remedy.
      if ((err as { code?: string }).code !== "42501") throw err;
      const probe = await this.pool.query(
        "SELECT to_regclass('public.decisions') IS NOT NULL AND to_regclass('public.evidence_snapshots') IS NOT NULL AS ok",
      );
      if (!probe.rows[0]?.ok) {
        throw new Error(
          "decisions/evidence_snapshots do not exist and this credential may not create them — " +
            "run `pnpm run db:migrate` with the admin credential first (the runtime role owns no schema).",
        );
      }
      // The tables existing is NOT the same as this credential being able to
      // use them. Without this, a runtime role with missing grants initializes
      // "healthy", /readyz returns 200, and the first real read or write dies
      // with insufficient_privilege in front of a user instead of here.
      await this.assertPrivileges();
    }
    // Existence + privilege is still not SHAPE: CREATE TABLE IF NOT EXISTS is a
    // no-op against an older table, so a database behind its code passed both
    // probes and failed on the first bound column (the audit ledger learned this
    // first — lib/audit/src/backend.ts assertSchema). Checked here and on ping().
    await this.assertSchema();
  }

  /**
   * The exact per-table privileges the store's statements need — SELECT and
   * INSERT (the write is INSERT … ON CONFLICT DO NOTHING plus a read-back), and
   * NOT UPDATE, which is checked as forbidden. Cheap catalog reads — also
   * run on every ping() so /readyz flips if the posture regresses underneath a
   * running process instead of reporting a health it no longer has.
   */
  private async assertPrivileges(): Promise<void> {
    const priv = await catalogQuery(this.pool, `
      SELECT has_table_privilege('public.decisions', 'SELECT')
         AND has_table_privilege('public.decisions', 'INSERT')
         AND has_table_privilege('public.evidence_snapshots', 'SELECT')
         AND has_table_privilege('public.evidence_snapshots', 'INSERT') AS ok,
             has_any_column_privilege('public.decisions', 'UPDATE')
          OR has_table_privilege('public.decisions', 'DELETE')
          OR has_table_privilege('public.decisions', 'TRUNCATE')
          OR has_any_column_privilege('public.decisions', 'REFERENCES')
          OR has_table_privilege('public.decisions', 'TRIGGER')
          OR has_any_column_privilege('public.evidence_snapshots', 'UPDATE')
          OR has_table_privilege('public.evidence_snapshots', 'DELETE')
          OR has_table_privilege('public.evidence_snapshots', 'TRUNCATE')
          OR has_any_column_privilege('public.evidence_snapshots', 'REFERENCES')
          OR has_table_privilege('public.evidence_snapshots', 'TRIGGER') AS forbidden
    `);
    if (!priv.rows[0]?.ok) {
      throw new Error(
        "this credential is missing table privileges on decisions/evidence_snapshots — " +
          "re-apply the role split with the admin credential (`pnpm run db:migrate`); " +
          "refusing to report ready for work that would fail.",
      );
    }
    // Write-once is a NEGATIVE claim, so readiness checks the forbidden
    // direction too (as the audit ledger does): an UPDATE grant on either table
    // — table- or column-level, direct or via PUBLIC — means a decision or its
    // evidence snapshot could be rewritten in place. Not a ready state.
    if (priv.rows[0]?.forbidden) {
      throw new Error(
        "this credential holds FORBIDDEN privileges on decisions/evidence_snapshots (UPDATE, DELETE, TRUNCATE, REFERENCES or TRIGGER — directly, " +
          "via PUBLIC, or column-level): decisions would not be write-once. Re-apply the role split with " +
          "the admin credential (`pnpm run db:migrate`); refusing to report ready.",
      );
    }
  }

  async saveDecision(decision: Decision, snapshot: EvidenceSnapshot): Promise<void> {
    await this.ensureReady();
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      await client.query("SET LOCAL search_path = pg_catalog, pg_temp");
      // WRITE-ONCE. A decision and its evidence snapshot are immutable audit
      // records (engine.ts documents the decision immutable; the snapshot is what
      // verifySnapshot re-derives over). `DO UPDATE` here used to let a re-mint
      // under the same id replace both — and because the snapshot was replaced
      // with a self-consistent one, the tamper check then passed over the
      // rewrite. So: `DO NOTHING`, and when the row already existed (rowCount 0)
      // read it back and accept ONLY a byte-for-byte retry from the SAME tenant.
      // Anything else is a collision and is refused (the transaction rolls back)
      // rather than swallowed: silently keeping the first row would leave the
      // caller holding a decision the durable record contradicts. The runtime
      // role holds no UPDATE on either table (role-split.ts), so this is also
      // the only shape that can run under it.
      const dec = await client.query(
        `INSERT INTO public.decisions (id, tenant_id, created_at, outcome, data)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (id) DO NOTHING`,
        [decision.id, decision.tenantId, decision.createdAt, decision.outcome, JSON.stringify(decision)],
      );
      if (dec.rowCount !== 1) {
        await PostgresDecisionStore.assertIdenticalRetry(client, "decisions", decision.id, decision.tenantId, JSON.stringify(decision));
      }
      const snap = await client.query(
        `INSERT INTO public.evidence_snapshots (id, tenant_id, decision_id, data)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (id) DO NOTHING`,
        [snapshot.id, snapshot.tenantId, snapshot.decisionId, JSON.stringify(snapshot)],
      );
      if (snap.rowCount !== 1) {
        await PostgresDecisionStore.assertIdenticalRetry(client, "evidence_snapshots", snapshot.id, snapshot.tenantId, JSON.stringify(snapshot));
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * The row under `id` already existed. Pass ONLY if it belongs to the same
   * tenant and its stored JSONB equals what this save carried (JSONB equality,
   * so key order is not a difference; any value is). A missing row here — the
   * INSERT reported nothing inserted yet nothing is there — is not "fine"
   * either: fail closed.
   */
  private static async assertIdenticalRetry(
    client: { query: (sql: string, params: unknown[]) => Promise<{ rows: any[] }> },
    table: "decisions" | "evidence_snapshots",
    id: string,
    tenantId: string,
    json: string,
  ): Promise<void> {
    const res = await client.query(
      `SELECT tenant_id, (data = $2::jsonb) AS same FROM ONLY public.${table} WHERE id = $1`,
      [id, json],
    );
    const row = res.rows[0];
    if (!row) {
      throw new Error(`${table} ${id}: insert reported a conflict but no row exists — refusing to report it saved.`);
    }
    if (row.tenant_id !== tenantId) {
      throw new Error(`${table} ${id}: id already held by another tenant — refusing the write (records are write-once and tenant-owned).`);
    }
    if (row.same !== true) {
      throw new Error(`${table} ${id}: a different record already exists under this id — refusing to rewrite an immutable record.`);
    }
  }

  async getDecision(tenantId: string, id: string): Promise<Decision | null> {
    await this.ensureReady();
    // Keyed on (id, tenant_id): a cross-tenant id returns nothing.
    const res = await this.pool.query(
      "SELECT data FROM ONLY public.decisions WHERE id = $1 AND tenant_id = $2",
      [id, tenantId],
    );
    return res.rows[0] ? (res.rows[0].data as Decision) : null;
  }

  async listDecisions(tenantId: string, limit = 100, beforeId?: string): Promise<Decision[]> {
    await this.ensureReady();
    if (beforeId !== undefined) {
      // Keep the database timestamp's full precision: pg's Date parser would
      // truncate microseconds and could skip rows at the page boundary.
      const cursor = await this.pool.query(
        "SELECT created_at::text AS created_at FROM ONLY public.decisions WHERE id = $1 AND tenant_id = $2",
        [beforeId, tenantId],
      );
      if (!cursor.rows[0]) throw new DecisionCursorNotFoundError();
      const res = await this.pool.query(
        `SELECT data FROM ONLY public.decisions WHERE tenant_id = $1
         AND (created_at, id) < ($3::timestamptz, $4::text)
         ORDER BY created_at DESC, id DESC LIMIT $2`,
        [tenantId, limit, cursor.rows[0].created_at, beforeId],
      );
      return res.rows.map((r: any) => r.data as Decision);
    }
    // `id DESC` as the tiebreak: deterministic fixtures make equal created_at
    // likely, and without it "newest first" was nondeterministic among ties.
    const res = await this.pool.query(
      "SELECT data FROM ONLY public.decisions WHERE tenant_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2",
      [tenantId, limit],
    );
    return res.rows.map((r: any) => r.data as Decision);
  }

  async countDecisions(tenantId: string): Promise<number> {
    await this.ensureReady();
    const res = await this.pool.query("SELECT COUNT(*)::int AS n FROM ONLY public.decisions WHERE tenant_id = $1", [tenantId]);
    const n = res.rows[0]?.n;
    if (typeof n !== "number" || !Number.isFinite(n)) throw new Error("decision count did not come back as a number");
    return n;
  }

  async getSnapshot(tenantId: string, id: string): Promise<EvidenceSnapshot | null> {
    await this.ensureReady();
    const res = await this.pool.query(
      "SELECT data FROM ONLY public.evidence_snapshots WHERE id = $1 AND tenant_id = $2",
      [id, tenantId],
    );
    return res.rows[0] ? (res.rows[0].data as EvidenceSnapshot) : null;
  }

  /** Every column the store's statements bind, per table. A missing one means the
   *  schema predates the code; readiness must say so rather than 500 on first use. */
  private static readonly BOUND_COLUMNS: Record<string, string[]> = {
    decisions: ["id", "tenant_id", "created_at", "outcome", "data"],
    evidence_snapshots: ["id", "tenant_id", "decision_id", "data"],
  };

  private async assertSchema(): Promise<void> {
    for (const [table, columns] of Object.entries(PostgresDecisionStore.BOUND_COLUMNS)) {
      const res = await catalogQuery(this.pool, 
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
        [table],
      );
      const present = new Set(res.rows.map((r: any) => String(r.column_name)));
      const missing = columns.filter((c) => !present.has(c));
      if (missing.length > 0) {
        throw new Error(
          `${table} is missing column(s) ${missing.join(", ")} — the schema is behind the code. ` +
            "Run `pnpm run db:migrate` with the admin credential; refusing to report ready for statements that would fail.",
        );
      }
    }
  }

  async ping(): Promise<void> {
    await this.ensureReady();
    // Liveness AND fitness: `SELECT 1` proves the connection; the privilege
    // probe proves the next real statement can succeed. A /readyz that stays
    // 200 while every write would 42501 is a health report about nothing.
    await this.pool.query("SELECT 1");
    await this.assertPrivileges();
    await this.assertSchema();
    await assertStructuralPosture(this.pool, ["decisions", "evidence_snapshots"]);
  }

  async close(): Promise<void> {
    if (this.pool) await this.pool.end();
  }
}

// ── gated selector ──────────────────────────────────────────────────────────
let store: DecisionStore | null | undefined;

/**
 * The durable decision store, or null when durable persistence is off (no
 * DATABASE_URL) — in which case the caller uses the core's in-memory store.
 * Fail-safe default is off; cached after first call.
 */
export function getDecisionStore(): DecisionStore | null {
  if (store !== undefined) return store;
  // durableDatabaseUrl throws on a set-but-blank value; that is NOT cached, so
  // every caller (and /readyz) keeps refusing until the config is fixed.
  const url = durableDatabaseUrl();
  store = url ? new PostgresDecisionStore(url) : null;
  return store;
}

/** Test/tooling hook: set the store explicitly (e.g. point at a test DB). */
export function setDecisionStore(s: DecisionStore | null): void {
  store = s;
}
