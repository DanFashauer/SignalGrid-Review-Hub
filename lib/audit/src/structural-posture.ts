// ONE structural-posture check, shared by the role-split apply (persistence) and
// every durable store's ping() — so machinery added AFTER migration cannot leave
// /readyz green. Privilege queries (has_*_privilege) cannot see any of these:
// they reopen a write or fork path with every table grant intact.
//
//   · ANY trigger on a managed table, INTERNAL ones included (a foreign key's
//     cascade actions run through internal triggers with the owner's rights)
//   · any rewrite rule (a DO INSTEAD rule redirects the runtime's INSERT)
//   · any foreign key whose referencing OR referenced table is managed
//   · row-level security (enabled or forced) or any policy: a SELECT policy
//     shows the runtime a prefix of the ledger and the chain forks silently
//   · any role membership of the connected role: SET ROLE reaches the group's
//     rights though has_*_privilege (which honours INHERIT only) never shows it
//   · table inheritance (a child's planted rows read as part of the ledger)
//   · a seq default other than the canonical sequence (negative seqs sort before
//     the head, so appends chain to a stale head)
//
// Every catalog relation and function is pg_catalog-qualified, and `catalogQuery`
// pins search_path to pg_catalog for the statement: a public.pg_trigger view or
// a role-level search_path must not be able to blind the check.
//
// Fail closed: a query error propagates, and a managed table the caller needs
// that is missing counts as not ready.

export const MANAGED_TABLES = ["audit_ledger", "decisions", "evidence_snapshots", "sessions"] as const;

const MANAGED_LIST = MANAGED_TABLES.map((t) => `'${t}'`).join(", ");

/** Startup option for EVERY store connection: pg_catalog first, so a role- or
 *  database-level `SET search_path` (which a client startup option overrides)
 *  and any public.* function or operator cannot shadow the built-ins the stores
 *  call (pg_advisory_xact_lock, nextval, =, >...). The stores schema-qualify
 *  their own tables, so `public` second costs nothing. */
export const PINNED_PG_OPTIONS =
  "-c search_path=pg_catalog,public -c default_transaction_isolation=read\\ committed -c synchronous_commit=on -c TimeZone=UTC -c DateStyle=ISO,MDY";

/** The connection string a store pool must use: the pin MERGED into any `options` the URL
 *  already carries (pg lets a URL's options replace the pool's explicit field, which
 *  dropped the pin). Prepended, so e.g. a statement_timeout keeps working; an explicit
 *  search_path later in the URL's own options still wins — and ping() then refuses on the
 *  EFFECTIVE setting. Unparseable strings are returned unchanged (ping() is the backstop). */
export function pinnedConnectionString(connectionString: string): string {
  try {
    const u = new URL(connectionString);
    const existing = u.searchParams.get("options");
    u.searchParams.set("options", existing ? `${PINNED_PG_OPTIONS} ${existing}` : PINNED_PG_OPTIONS);
    return u.toString();
  } catch {
    return connectionString;
  }
}

const PC = "pg_catalog.";
const SHADOWED_FUNCTIONS = ["pg_advisory_xact_lock", "nextval", "count", "max", "min", "string_agg", "to_regclass", "current_setting", "now", "has_table_privilege", "has_any_column_privilege", "has_sequence_privilege", "has_schema_privilege", "pg_get_expr", "pg_get_serial_sequence", "unnest"];
const SHADOWED_OPERATORS = ["=", ">", "<", ">=", "<=", "<>", "||", "~~", "!~~"];
const lit = (xs: string[]) => xs.map((x) => `'${x}'`).join(", ");
const managedOids = `(SELECT o.oid FROM ${PC}pg_class o WHERE o.relnamespace = 'public'::${PC}regnamespace AND o.relname IN (${MANAGED_LIST}))`;

// ── The canonical shape (an ALLOWLIST) ────────────────────────────────────────
// Derived from the migrations. Each item is one pipe-joined fact about a managed
// table; the live catalog is rendered to the same strings and the two SETS are
// compared, so ANY difference — an extra column (with whatever default function), a
// CHECK/exclusion/unique constraint, an extra index, a domain-typed or generated
// column, an unlogged/partitioned relation — is named and refused. Defaults are
// compared with `public.` stripped (a restored dump qualifies, a migration does not).
type Col = [name: string, type: string, notNull: boolean, dflt?: string];
const TZ = "timestamp with time zone";
const SHAPE: Record<string, { cols: Col[]; pk: string; indexes: [string, string][] }> = {
  audit_ledger: {
    cols: [
      ["seq", "bigint", true, "nextval('audit_ledger_seq_seq'::regclass)"], ["id", "text", true], ["ts", TZ, true],
      ["request_id", "text", false], ["actor", "jsonb", true], ["event_type", "text", true], ["target", "jsonb", false],
      ["meta", "jsonb", false], ["prev_hash", "text", true], ["hash", "text", true], ["tenant_id", "text", false],
    ],
    pk: "seq",
    indexes: [["audit_ledger_tenant_seq_idx", "CREATE INDEX audit_ledger_tenant_seq_idx ON audit_ledger USING btree (tenant_id, seq)"]],
  },
  decisions: {
    cols: [["id", "text", true], ["tenant_id", "text", true], ["created_at", TZ, true], ["outcome", "text", true], ["data", "jsonb", true]],
    pk: "id",
    indexes: [["decisions_tenant_created_idx", "CREATE INDEX decisions_tenant_created_idx ON decisions USING btree (tenant_id, created_at DESC)"]],
  },
  evidence_snapshots: {
    cols: [["id", "text", true], ["tenant_id", "text", true], ["decision_id", "text", true], ["data", "jsonb", true]],
    pk: "id",
    indexes: [],
  },
  sessions: {
    cols: [
      ["id", "text", true], ["tenant_id", "text", true], ["identity_ref", "text", true], ["device_ref", "text", true],
      ["workflow_key", "text", true], ["status", "text", true], ["outcome", "text", true], ["decision_id", "text", true],
      ["created_at", TZ, true], ["last_seen_at", TZ, true], ["expires_at", TZ, true], ["reason_codes", "jsonb", false],
      ["evidence_snapshot_id", "text", false],
    ],
    pk: "id",
    indexes: [["sessions_tenant_idx", "CREATE INDEX sessions_tenant_idx ON sessions USING btree (tenant_id)"]],
  },
};

/** The expected facts, one string each (shared by ping and the apply). */
export function canonicalShapeItems(): string[] {
  const items: string[] = [];
  for (const [t, sh] of Object.entries(SHAPE)) {
    items.push(`${t}|rel|r|p|false`);
    for (const [n, ty, nn, d] of sh.cols) items.push(`${t}|col|${n}|${ty}|b|${nn}|${d ?? ""}|||true`);
    items.push(`${t}|con|p|${t}_pkey|PRIMARY KEY (${sh.pk})`);
    items.push(`${t}|idx|${t}_pkey|CREATE UNIQUE INDEX ${t}_pkey ON ${t} USING btree (${sh.pk})|true`);
    for (const [n, def] of sh.indexes) items.push(`${t}|idx|${n}|${def}|true`);
  }
  return items;
}
const sqlLit = (v: string) => `'${v.replace(/'/g, "''")}'`;

/** (kind, detail) rows for every difference between the live managed tables and the
 *  canonical shape. Extra items are always fatal; a MISSING item is fatal except an
 *  index (a missing index is a performance fact, not an integrity one). */
function fingerprintSql(includeMissing: boolean): string {
  const expected = canonicalShapeItems().map((i) => `(${sqlLit(i)})`).join(", ");
  return `
    SELECT f.kind, f.detail FROM (
      WITH live(item) AS (
        SELECT c.relname || '|rel|' || c.relkind::text || '|' || c.relpersistence::text || '|' || c.relispartition::text
          FROM ${PC}pg_class c WHERE c.relnamespace = 'public'::${PC}regnamespace AND c.relname IN (${MANAGED_LIST})
        UNION ALL
        SELECT c.relname || '|col|' || a.attname || '|' || ${PC}format_type(a.atttypid, a.atttypmod) || '|' || t.typtype::text || '|' ||
               a.attnotnull::text || '|' || COALESCE(${PC}replace(${PC}pg_get_expr(d.adbin, d.adrelid), 'public.', ''), '') || '|' ||
               a.attidentity::text || '|' || a.attgenerated::text || '|' || (a.attcollation IN (0, 100))::text
          FROM ${PC}pg_class c
          JOIN ${PC}pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
          JOIN ${PC}pg_type t ON t.oid = a.atttypid
          LEFT JOIN ${PC}pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
         WHERE c.relnamespace = 'public'::${PC}regnamespace AND c.relname IN (${MANAGED_LIST})
        UNION ALL
        SELECT c.relname || '|con|' || k.contype::text || '|' || k.conname || '|' || ${PC}replace(${PC}pg_get_constraintdef(k.oid), 'public.', '')
          FROM ${PC}pg_constraint k JOIN ${PC}pg_class c ON c.oid = k.conrelid
         WHERE c.relnamespace = 'public'::${PC}regnamespace AND c.relname IN (${MANAGED_LIST}) AND k.contype <> 'n'
        UNION ALL
        SELECT c.relname || '|idx|' || ic.relname || '|' || ${PC}replace(${PC}pg_get_indexdef(i.indexrelid), 'public.', '') || '|' || i.indisvalid::text
          FROM ${PC}pg_index i JOIN ${PC}pg_class c ON c.oid = i.indrelid JOIN ${PC}pg_class ic ON ic.oid = i.indexrelid
         WHERE c.relnamespace = 'public'::${PC}regnamespace AND c.relname IN (${MANAGED_LIST})
      ), expected(item) AS (VALUES ${expected})
      SELECT 'unexpected schema' AS kind, u.item AS detail FROM (SELECT item FROM live EXCEPT SELECT item FROM expected) u
      ${includeMissing ? `UNION ALL
      SELECT 'missing schema', m.item FROM (SELECT item FROM expected EXCEPT SELECT item FROM live) m
       WHERE m.item NOT LIKE '%|idx|%'
         AND ${PC}split_part(m.item, '|', 1) IN (SELECT c2.relname FROM ${PC}pg_class c2 WHERE c2.relnamespace = 'public'::${PC}regnamespace)` : ""}
    ) f`;
}

/** Rows of (kind, detail) naming each piece of foreign structure. `roleExpr` is
 *  a SQL expression naming the role whose memberships matter (`current_user`
 *  for ping; a quoted literal for the apply). Contains no `$` or backslash, so
 *  it is safe inside a plpgsql body. */
export function structuralProblemsSql(roleExpr: string, opts: { missing?: boolean } = {}): string {
  return `
    SELECT 'trigger' AS kind, c.relname || '.' || t.tgname AS detail
      FROM ${PC}pg_trigger t JOIN ${PC}pg_class c ON c.oid = t.tgrelid JOIN ${PC}pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname IN (${MANAGED_LIST})
    UNION ALL
    SELECT 'rule', c.relname || '.' || r.rulename
      FROM ${PC}pg_rewrite r JOIN ${PC}pg_class c ON c.oid = r.ev_class JOIN ${PC}pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname IN (${MANAGED_LIST}) AND r.rulename <> '_RETURN'
    UNION ALL
    SELECT 'foreign key', k.conname
      FROM ${PC}pg_constraint k
     WHERE k.contype = 'f' AND (k.conrelid IN ${managedOids} OR k.confrelid IN ${managedOids})
    UNION ALL
    SELECT 'row-level security', c.relname
      FROM ${PC}pg_class c JOIN ${PC}pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname IN (${MANAGED_LIST}) AND (c.relrowsecurity OR c.relforcerowsecurity)
    UNION ALL
    SELECT 'policy', c.relname || '.' || p.polname
      FROM ${PC}pg_policy p JOIN ${PC}pg_class c ON c.oid = p.polrelid JOIN ${PC}pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname IN (${MANAGED_LIST})
    UNION ALL
    SELECT 'inheritance', i.inhrelid::${PC}regclass::text || ' of ' || i.inhparent::${PC}regclass::text
      FROM ${PC}pg_inherits i WHERE i.inhparent IN ${managedOids} OR i.inhrelid IN ${managedOids}
    UNION ALL
    SELECT 'seq default', 'audit_ledger.seq'
     WHERE ${PC}to_regclass('public.audit_ledger') IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM ${PC}pg_attrdef d JOIN ${PC}pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
          WHERE d.adrelid = ${PC}to_regclass('public.audit_ledger') AND a.attname = 'seq'
            AND ${PC}pg_get_expr(d.adbin, d.adrelid) IN (
              'nextval(''audit_ledger_seq_seq''::regclass)', 'nextval(''public.audit_ledger_seq_seq''::regclass)'))
    UNION ALL
    SELECT 'shadowing function', pf.proname || '(' || ${PC}pg_get_function_identity_arguments(pf.oid) || ')'
      FROM ${PC}pg_proc pf
     WHERE pf.pronamespace = 'public'::${PC}regnamespace AND pf.proname IN (${lit(SHADOWED_FUNCTIONS)})
    UNION ALL
    SELECT 'shadowing operator', po.oprname
      FROM ${PC}pg_operator po
     WHERE po.oprnamespace = 'public'::${PC}regnamespace AND po.oprname IN (${lit(SHADOWED_OPERATORS)})
    UNION ALL
    SELECT 'unsafe session setting', cfg
      FROM ${PC}pg_db_role_setting s, ${PC}unnest(s.setconfig) AS cfg
     WHERE s.setdatabase IN (0, (SELECT d.oid FROM ${PC}pg_database d WHERE d.datname = ${PC}current_database()))
       AND s.setrole IN (0, (SELECT r.oid FROM ${PC}pg_roles r WHERE r.rolname = ${roleExpr}))
       AND ((cfg LIKE 'search_path=%' AND cfg NOT LIKE 'search_path=pg_catalog%')
         OR (cfg LIKE 'default_transaction_isolation=%' AND cfg <> 'default_transaction_isolation=read committed')
         OR cfg IN ('synchronous_commit=off', 'synchronous_commit=local')
         -- node-pg misreads some TimeZone offsets and any non-ISO DateStyle: expiry and ledger
         -- timestamps would be read wrong.
         OR (${PC}lower(cfg) LIKE 'timezone=%' AND ${PC}lower(cfg) <> 'timezone=utc')
         OR (${PC}lower(cfg) LIKE 'datestyle=%' AND ${PC}lower(cfg) NOT LIKE 'datestyle=iso%')
         OR (${PC}lower(cfg) LIKE 'intervalstyle=%' AND ${PC}lower(cfg) <> 'intervalstyle=postgres'))
    UNION ALL
    SELECT 'publication', pt.pubname || ' ' || pt.tablename
      FROM ${PC}pg_publication_tables pt
     WHERE pt.schemaname = 'public' AND pt.tablename IN (${MANAGED_LIST})
    UNION ALL
    SELECT 'ledger sequence', 'audit_ledger_seq_seq'
      FROM ${PC}pg_sequence q
     WHERE q.seqrelid = ${PC}to_regclass('public.audit_ledger_seq_seq')
       AND (q.seqincrement <> 1 OR q.seqmin < 1 OR q.seqcycle OR q.seqcache <> 1)
    UNION ALL
    ${fingerprintSql(opts.missing !== false)}
    UNION ALL
    SELECT 'role membership', g.rolname
      FROM ${PC}pg_auth_members m JOIN ${PC}pg_roles g ON g.oid = m.roleid
     WHERE m.member = (SELECT r.oid FROM ${PC}pg_roles r WHERE r.rolname = ${roleExpr})`;
}

type PoolLike = { connect: () => Promise<{ query: (sql: string, params?: unknown[]) => Promise<any>; release: () => void }> };

/** Run ONE readiness statement with search_path pinned to pg_catalog (transaction-
 *  scoped), so a shadowing public.* object or a role-level search_path cannot
 *  redirect the catalog reads or operators it uses. */
export async function catalogQuery(pool: PoolLike, sql: string, params?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL search_path = pg_catalog, pg_temp");
    const res = await client.query(sql, params);
    await client.query("COMMIT");
    return res;
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch { /* the original error is the news */ }
    throw err;
  } finally {
    client.release();
  }
}

/** Throws unless the connected credential sees NO foreign structure and every
 *  `required` managed table exists. Runs on every ping(). */
export async function assertStructuralPosture(pool: PoolLike, required: readonly string[]): Promise<void> {
  // The EFFECTIVE search_path of this pooled connection, read before any SET LOCAL: whatever
  // the role, database, server or URL options say, it must start with pg_catalog.
  const probe = await pool.connect();
  let effective = "";
  let isolation = "";
  let syncCommit = "";
  let tz = "";
  let dateStyle = "";
  try {
    const eff = (await probe.query(
      `SELECT pg_catalog.current_setting('search_path') AS sp, pg_catalog.current_setting('transaction_isolation') AS iso,
              pg_catalog.current_setting('synchronous_commit') AS sc,
              pg_catalog.current_setting('TimeZone') AS tz, pg_catalog.current_setting('DateStyle') AS ds`)).rows[0] ?? {};
    effective = String(eff.sp ?? "");
    isolation = String(eff.iso ?? "");
    syncCommit = String(eff.sc ?? "");
    tz = String(eff.tz ?? "");
    dateStyle = String(eff.ds ?? "");
  } finally {
    probe.release();
  }
  if (tz !== "UTC" || !/^ISO/i.test(dateStyle)) {
    throw new Error(
      "the connection's effective TimeZone is '" + tz + "' and DateStyle '" + dateStyle + "' (they must be UTC and ISO): " +
        "timestamps — session expiry, ledger ts — would be read wrong; refusing to report ready.",
    );
  }
  // A non-default isolation level moves the snapshot to the first statement of a transaction
  // (before the advisory-lock wait), so the head read after the lock is stale; asynchronous
  // commit acknowledges an append that a crash can still lose.
  if (isolation !== "read committed" || syncCommit === "off" || syncCommit === "local") {
    throw new Error(
      "the connection's effective transaction_isolation is '" + isolation + "' and synchronous_commit is '" + syncCommit +
        "' (they must be 'read committed' and not off/local) — refusing to report ready.",
    );
  }
  if (!/^\s*"?pg_catalog"?\s*(,|$)/.test(effective)) {
    throw new Error(
      "the connection's effective search_path is '" + effective + "' (it must start with pg_catalog): a " +
        "shadowing function or operator in an earlier schema could redirect the stores' statements — refusing to report ready.",
    );
  }
  const res = await catalogQuery(
    pool,
    `SELECT (SELECT ${PC}count(*)::int FROM ${PC}pg_class c WHERE c.relnamespace = 'public'::${PC}regnamespace
                AND c.relkind = 'r' AND c.relname = ANY($1::text[])) AS present,
            COALESCE((SELECT ${PC}string_agg(kind || ' ' || detail, ', ') FROM (${structuralProblemsSql("current_user")}) p), '') AS problems`,
    [required as string[]],
  );
  const row = res.rows[0];
  if (!row || row.present !== required.length) {
    throw new Error(
      "managed table(s) missing or unreadable (" + required.join(", ") + ") — refusing to report ready.",
    );
  }
  if (row.problems) {
    throw new Error(
      "foreign structure on the managed tables or the connected role (" + row.problems + ") — a trigger " +
        "(internal ones included), rewrite rule, foreign key, row-level security/policy, inheritance child, " +
        "non-canonical column/constraint/index (the schema allowlist), or role membership reopens a write or fork path no table grant closes. " +
        "Remove it with the admin credential and re-run `pnpm run db:migrate`; refusing to report ready.",
    );
  }
}
