// Schema migrations — versioned, append-only, recorded in the database itself.
//
// Until this existed, "the schema" was whatever the three stores' idempotent
// CREATE IF NOT EXISTS blocks happened to produce, and no running database
// could answer "which schema revision am I?". That is fine right up until the
// first ALTER, at which point an unversioned schema is a guess. The runner is
// gated in CI's durable-persistence job so the migration path is exercised on
// every change, not discovered at the first real upgrade.
//
// RULES, enforced here rather than remembered:
//   · Append-only. A shipped migration is never edited; fixing one means
//     shipping the next. (The gate cannot see history, but the version check
//     below catches the observable symptom: a database recording a version
//     this code has never heard of.)
//   · Fail-closed on a FUTURE database: if schema_version records a version
//     greater than this code knows, the runner throws instead of "helpfully"
//     continuing — old code driving a newer schema is how data quietly rots.
//   · One advisory lock, same discipline as the audit backend: two instances
//     migrating concurrently serialize instead of interleaving DDL.
//
// v1 is the BASELINE: the exact tables the stores already create idempotently
// (audit_ledger, decisions, evidence_snapshots, sessions). Running v1 against
// a database those stores initialized records the baseline without touching
// data — CREATE IF NOT EXISTS meets existing tables and moves on. The stores
// keep their inline DDL for the no-migration fixture path; this is the
// authority an operator runs BEFORE pointing a new revision at a database.

import { ROLE_SPLIT_SQL, assertRoleSplitProvisionable } from "./role-split";

const MIGRATION_LOCK_KEY = 0x5194_a11d;

export interface Migration {
  version: number;
  name: string;
  statements: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "baseline-2026-08-16",
    statements: `
      CREATE TABLE IF NOT EXISTS audit_ledger (
        seq        BIGSERIAL PRIMARY KEY,
        id         TEXT NOT NULL,
        ts         TIMESTAMPTZ NOT NULL,
        request_id TEXT,
        actor      JSONB NOT NULL,
        event_type TEXT NOT NULL,
        target     JSONB,
        meta       JSONB,
        prev_hash  TEXT NOT NULL,
        hash       TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS decisions (
        id         TEXT PRIMARY KEY,
        tenant_id  TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        outcome    TEXT NOT NULL,
        data       JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS decisions_tenant_created_idx
        ON decisions (tenant_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS evidence_snapshots (
        id          TEXT PRIMARY KEY,
        tenant_id   TEXT NOT NULL,
        decision_id TEXT NOT NULL,
        data        JSONB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        id           TEXT PRIMARY KEY,
        tenant_id    TEXT NOT NULL,
        identity_ref TEXT NOT NULL,
        device_ref   TEXT NOT NULL,
        workflow_key TEXT NOT NULL,
        status       TEXT NOT NULL,
        outcome      TEXT NOT NULL,
        decision_id  TEXT NOT NULL,
        created_at   TIMESTAMPTZ NOT NULL,
        last_seen_at TIMESTAMPTZ NOT NULL,
        expires_at   TIMESTAMPTZ NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sessions_tenant_idx ON sessions (tenant_id);
    `,
  },
  {
    version: 2,
    name: "role-split-2026-08-20",
    // The database role split (owner-ordered shift 2): a `signalgrid_runtime`
    // LOGIN role that owns nothing and holds exactly the statements the stores
    // execute — the ledger append-only BY PRIVILEGE. The SQL lives in
    // role-split.ts because it is also the post-restore re-provisioning step
    // (pg_restore --no-privileges strips every grant); one source, two callers.
    statements: ROLE_SPLIT_SQL,
  },
  {
    version: 3,
    name: "audit-ledger-tenant-2026-09-01",
    statements: `
      ALTER TABLE audit_ledger ADD COLUMN IF NOT EXISTS tenant_id TEXT;
      CREATE INDEX IF NOT EXISTS audit_ledger_tenant_seq_idx
        ON audit_ledger (tenant_id, seq);
    `,
  },
  {
    version: 4,
    name: "session-decision-reasons-2026-12-07",
    // #156 (child of #47): the session record carries WHY its gating decision
    // answered as it did. Both columns are NULLABLE with no default, so every
    // existing row reads back with the fields absent — never "" or []. The
    // runtime role's grants are table-level (role-split.ts: SELECT, INSERT,
    // UPDATE on sessions), so they cover the new columns without a change.
    statements: `
      ALTER TABLE sessions ADD COLUMN IF NOT EXISTS reason_codes JSONB;
      ALTER TABLE sessions ADD COLUMN IF NOT EXISTS evidence_snapshot_id TEXT;
    `,
  },
];

export interface MigrationResult {
  /** Versions applied by THIS run (empty when already current). */
  applied: number[];
  /** The database's schema version after the run. */
  current: number;
}

export async function runMigrations(connectionString: string): Promise<MigrationResult> {
  const pg = await import("pg");
  const Pool = (pg as any).default?.Pool ?? (pg as any).Pool;
  const pool = new Pool({ connectionString, max: 2 });
  try {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // The lock by its qualified name FIRST: a shadowing public.pg_advisory_xact_lock under a
      // role/database search_path would make it a no-op. Then the baseline DDL, which is
      // unqualified, is pinned to public so a caller's search_path cannot build tables elsewhere
      // (transaction-scoped; never leaks past COMMIT).
      await client.query("SELECT pg_catalog.pg_advisory_xact_lock($1::bigint)", [MIGRATION_LOCK_KEY]);
      await client.query("SET LOCAL search_path = public, pg_temp");
      await client.query(`
        CREATE TABLE IF NOT EXISTS schema_version (
          version    INTEGER PRIMARY KEY,
          name       TEXT NOT NULL,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
      `);
      const res = await client.query("SELECT COALESCE(MAX(version), 0) AS v FROM schema_version");
      const recorded: number = Number(res.rows[0].v);
      const known = Math.max(...MIGRATIONS.map((m) => m.version));
      if (recorded > known) {
        throw new Error(
          `schema_version says ${recorded} but this code only knows through ${known}. ` +
            "A database AHEAD of its code is refused, not driven — run newer code instead.",
        );
      }
      const pending = MIGRATIONS.filter((m) => m.version > recorded);
      // The role-split migration needs cluster-wide CREATEROLE the first time.
      // Check BEFORE applying anything: the transaction makes a mid-v2 failure
      // atomic, but "your credential cannot do this, here is the remedy" beats
      // a raw 42501 after v1's DDL has already run and rolled back.
      if (pending.some((m) => m.version === 2)) {
        await assertRoleSplitProvisionable((sql) => client.query(sql));
      }
      const applied: number[] = [];
      for (const m of pending) {
        await client.query(m.statements);
        await client.query("INSERT INTO schema_version (version, name) VALUES ($1, $2)", [m.version, m.name]);
        applied.push(m.version);
      }
      // REPAIR PATH: on a database already at v2+, re-apply the (idempotent)
      // role split even though no migration is pending. Without this,
      // "re-apply the role split (`pnpm run db:migrate`)" — the remedy every
      // store error names — would apply NOTHING on the exact databases that
      // need it: schema_version records 2, so a dropped role or revoked grant
      // has no pending migration to ride in on. Same transaction, so a refused
      // re-apply (see assertRoleSplitProvisionable) leaves no partial state.
      if (recorded >= 2) {
        await assertRoleSplitProvisionable((sql) => client.query(sql));
        await client.query(ROLE_SPLIT_SQL);
      }
      await client.query("COMMIT");
      return { applied, current: Math.max(recorded, known) };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}
