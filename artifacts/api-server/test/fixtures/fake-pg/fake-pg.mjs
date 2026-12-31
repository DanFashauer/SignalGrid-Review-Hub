// A fake `pg` driver that answers EXACTLY the statements PostgresAuditBackend
// (lib/audit/src/backend.ts) issues, over an in-process `audit_ledger` table
// seeded from the NDJSON file named by SIGNALGRID_FAKE_PG_SEED (rows in the
// DB's own column shape, minted by the real appendAuditRecord so every hash is
// genuine). It also answers the three statements PostgresSessionStore issues to
// create the table, check its columns and INSERT a started session (the rows are
// kept in `sessions` and read by nothing yet), so a test can start a session on the
// durable server and read the audit row that start wrote. It answers the
// PostgresDecisionStore statements a session start and the decision reads issue
// (create, column check, the write-once INSERT pair, the two tenant-keyed reads)
// over in-process `decisions` / `evidence_snapshots` maps (#155). FAIL-CLOSED: a statement it does not recognise THROWS, so a code
// path this fake was never taught can never pass silently as an empty result.
//
// Test knobs for the whole-chain walk's keyset page (`WHERE seq > $1`), all optional:
//   SIGNALGRID_FAKE_PG_PAGE_DELAY_MS   each page answers after this many ms (a walk that takes time)
//   SIGNALGRID_FAKE_PG_READ_LOG        a file that gets one line per page read (how many walks ran)
//   SIGNALGRID_FAKE_PG_FAIL_AFTER_SEQ  a page starting at or past this seq THROWS (a database error mid-walk)
//   SIGNALGRID_FAKE_PG_FAIL_DECISION_WRITE=1  the decision INSERT THROWS (an unwritable decision store)
//   SIGNALGRID_FAKE_PG_TENANT_DELAY_MS the tenant-scoped read answers after this many ms (the window
//                                      BEFORE the route reaches the walk)
import { EventEmitter } from "node:events";
import { appendFileSync, readFileSync } from "node:fs";

const seedPath = process.env.SIGNALGRID_FAKE_PG_SEED;
if (!seedPath) throw new Error("fake-pg: SIGNALGRID_FAKE_PG_SEED is unset");
// node-postgres returns BIGSERIAL as a string; so does this.
const table = readFileSync(seedPath, "utf8").split("\n").filter(Boolean).map((line, i) => ({ seq: String(i + 1), ...JSON.parse(line) }));
const pageDelayMs = Number(process.env.SIGNALGRID_FAKE_PG_PAGE_DELAY_MS ?? 0);
const readLog = process.env.SIGNALGRID_FAKE_PG_READ_LOG;
const failAfterSeq = process.env.SIGNALGRID_FAKE_PG_FAIL_AFTER_SEQ;
const sessions = [];
const SESSION_COLUMNS = ["id", "tenant_id", "identity_ref", "device_ref", "workflow_key", "status", "outcome", "decision_id", "created_at", "last_seen_at", "expires_at", "reason_codes", "evidence_snapshot_id"];
const tenantDelayMs = Number(process.env.SIGNALGRID_FAKE_PG_TENANT_DELAY_MS ?? 0);
const failDecisionWrite = process.env.SIGNALGRID_FAKE_PG_FAIL_DECISION_WRITE === "1";
const decisions = new Map();
const snapshots = new Map();
const DECISION_COLUMNS = { decisions: ["id", "tenant_id", "created_at", "outcome", "data"], evidence_snapshots: ["id", "tenant_id", "decision_id", "data"] };

// The role split (#59, !168) reads with FROM ONLY so a child table inheriting from the
// ledger cannot add rows to a read; the fake has no inheritance, so ONLY is the same read.
const norm = (sql) => sql.replace(/\s+/g, " ").trim().replace(/\bFROM ONLY public\./g, "FROM public.");
const result = (rows) => ({ rows, rowCount: rows.length });

async function query(state, sqlIn, params = []) {
  const sql = norm(sqlIn);
  if (sql === "SELECT seq, id, ts, request_id, actor, event_type, target, meta, tenant_id, prev_hash, hash FROM public.audit_ledger WHERE seq > $1 ORDER BY seq ASC LIMIT $2") {
    const [after, limit] = params.map(Number);
    if (readLog) appendFileSync(readLog, `page after ${after}\n`);
    if (pageDelayMs > 0) await new Promise((r) => setTimeout(r, pageDelayMs));
    if (failAfterSeq !== undefined && after >= Number(failAfterSeq)) throw new Error("fake-pg: planted read failure mid-walk");
    return result(table.filter((r) => Number(r.seq) > after).slice(0, limit));
  }
  if (sql.startsWith("CREATE TABLE IF NOT EXISTS public.audit_ledger")) return result([]);
  if (sql.startsWith("CREATE TABLE IF NOT EXISTS public.sessions")) return result([]);
  if (sql.includes("FROM information_schema.columns") && sql.includes("table_name = 'sessions'")) return result(SESSION_COLUMNS.map((column_name) => ({ column_name })));
  if (sql.startsWith("INSERT INTO public.sessions")) { sessions.push(params); return result([]); }
  if (sql.startsWith("CREATE TABLE IF NOT EXISTS public.decisions")) return result([]);
  if (sql === "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1" && DECISION_COLUMNS[params[0]]) {
    return result(DECISION_COLUMNS[params[0]].map((column_name) => ({ column_name })));
  }
  if (sql.startsWith("INSERT INTO public.decisions")) {
    if (failDecisionWrite) throw new Error("fake-pg: planted decision write failure");
    const [id, tenant_id, , , data] = params;
    if (decisions.has(id)) return { rows: [], rowCount: 0 };
    decisions.set(id, { tenant_id, data: JSON.parse(data) });
    return { rows: [], rowCount: 1 };
  }
  if (sql.startsWith("INSERT INTO public.evidence_snapshots")) {
    const [id, tenant_id, , data] = params;
    if (snapshots.has(id)) return { rows: [], rowCount: 0 };
    snapshots.set(id, { tenant_id, data: JSON.parse(data) });
    return { rows: [], rowCount: 1 };
  }
  if (sql === "SELECT data FROM public.decisions WHERE id = $1 AND tenant_id = $2" || sql === "SELECT data FROM public.evidence_snapshots WHERE id = $1 AND tenant_id = $2") {
    const row = (sql.includes("public.decisions") ? decisions : snapshots).get(params[0]);
    return result(row && row.tenant_id === params[1] ? [{ data: row.data }] : []);
  }
  if (sql === "SELECT 1") return result([{ "?column?": 1 }]);
  if (sql.includes("FROM information_schema.columns") && sql.includes("column_name = 'tenant_id'")) return result([{ "?column?": 1 }]);
  if (sql.startsWith("SELECT has_table_privilege('public.audit_ledger', 'SELECT')")) return result([{ ok: true, forbidden: false }]);
  if (sql === "SELECT id, ts, request_id, actor, event_type, target, meta, tenant_id, prev_hash, hash FROM public.audit_ledger ORDER BY seq ASC OFFSET $1 LIMIT $2") {
    const [offset, limit] = params.map(Number);
    return result(table.slice(offset, offset + limit));
  }
  if (sql === "SELECT id, ts, request_id, actor, event_type, target, meta, tenant_id, prev_hash, hash FROM public.audit_ledger WHERE tenant_id = $1 ORDER BY seq ASC OFFSET $2 LIMIT $3") {
    const [tenantId, offset, limit] = params;
    if (tenantDelayMs > 0) await new Promise((r) => setTimeout(r, tenantDelayMs));
    return result(table.filter((r) => r.tenant_id === tenantId).slice(Number(offset), Number(offset) + Number(limit)));
  }
  const begin = /^BEGIN(?: ISOLATION LEVEL (READ COMMITTED|READ UNCOMMITTED|REPEATABLE READ|SERIALIZABLE))?$/.exec(sql);
  if (begin) {
    state.transaction ??= {
      rowSecurity: state.rowSecurity,
      commitRowSecurity: state.rowSecurity,
      isolation: (begin[1] ?? "READ COMMITTED").toLowerCase(),
    };
    return result([]);
  }
  if (sql === "COMMIT" || sql === "ROLLBACK") {
    if (sql === "COMMIT" && state.transaction) state.rowSecurity = state.transaction.commitRowSecurity;
    state.transaction = null;
    return result([]);
  }
  const rowSecurity = /^SET (LOCAL )?row_security = (on|off)$/.exec(sql);
  if (rowSecurity) {
    const [, local, value] = rowSecurity;
    if (state.transaction) {
      state.transaction.rowSecurity = value;
      if (!local) state.transaction.commitRowSecurity = value;
    } else if (!local) {
      state.rowSecurity = value;
    }
    return result([]);
  }
  if (sql === "SELECT pg_catalog.current_setting('row_security') AS row_security") {
    return result([{ row_security: state.transaction?.rowSecurity ?? state.rowSecurity }]);
  }
  if (sql === "SELECT pg_catalog.current_setting('row_security') AS row_security, pg_catalog.current_setting('transaction_isolation') AS isolation") {
    return result([{
      row_security: state.transaction?.rowSecurity ?? state.rowSecurity,
      isolation: state.transaction?.isolation ?? "read committed",
    }]);
  }
  if (sql === "SELECT pg_advisory_xact_lock($1)") return result([]);
  // The role split (#59, !168) pins search_path inside each read transaction so an
  // unqualified name cannot resolve to a planted object; a no-op here.
  if (sql === "SET LOCAL search_path = pg_catalog, pg_temp") return result([]);
  if (sql === "SELECT pg_catalog.pg_advisory_xact_lock($1::bigint)") return result([]);
  if (sql === "SELECT count(*)::text AS n FROM public.audit_ledger") return result([{ n: String(table.length) }]);
  if (sql === "SELECT seq::text AS seq_text, hash FROM public.audit_ledger ORDER BY seq DESC LIMIT 1") {
    const last = table[table.length - 1];
    return result(last ? [{ seq_text: String(last.seq), hash: last.hash }] : []);
  }
  // The append read-back (!168): the row stored under id must equal what was appended.
  if (sql.startsWith("SELECT (hash = $2 AND prev_hash = $3 AND event_type = $4") && sql.endsWith("AS same FROM public.audit_ledger WHERE id = $1")) {
    const [id, hash, prev_hash, event_type, tenant_id, request_id, actor, target, meta, ts] = params;
    const row = table.find((r) => r.id === id);
    if (!row) return result([]);
    const j = (v) => (v === null || v === undefined ? null : JSON.stringify(typeof v === "string" ? JSON.parse(v) : v));
    const same = row.hash === hash && row.prev_hash === prev_hash && row.event_type === event_type
      && (row.tenant_id ?? null) === (tenant_id ?? null) && (row.request_id ?? null) === (request_id ?? null)
      && j(row.actor) === j(actor) && j(row.target) === j(target) && j(row.meta) === j(meta)
      && new Date(row.ts).getTime() === new Date(ts).getTime();
    return result([{ same }]);
  }
  if (sql === "SELECT hash FROM public.audit_ledger ORDER BY seq DESC LIMIT 1") return result(table.length ? [{ hash: table[table.length - 1].hash }] : []);
  if (sql.startsWith("INSERT INTO public.audit_ledger")) {
    const [id, ts, request_id, actor, event_type, target, meta, tenant_id, prev_hash, hash] = params;
    const parse = (v) => (v === null ? null : JSON.parse(v));
    table.push({ seq: String(table.length + 1), id, ts, request_id, actor: parse(actor), event_type, target: parse(target), meta: parse(meta), tenant_id, prev_hash, hash });
    return { rows: [{ seq_text: String(table.length) }], rowCount: 1 }; // one row written; RETURNING seq::text AS seq_text (!168)
  }
  throw new Error(`fake-pg: unrecognised statement: ${sql.slice(0, 120)}`);
}

function createClient() {
  // Settings belong to a connection. LOCAL overrides vanish at transaction end;
  // without BEGIN they have no effect on a later statement.
  const state = { rowSecurity: "on", transaction: null };
  return { query: (sql, params) => query(state, sql, params), release() {} };
}

// Like the real pg.Pool, an EventEmitter: the stores attach a pool 'error' listener (#385–#387).
export class Pool extends EventEmitter {
  #client = createClient();
  constructor() { super(); }
  async query(sql, params) { return this.#client.query(sql, params); }
  async connect() { return createClient(); }
  async end() {}
}

export default { Pool };
