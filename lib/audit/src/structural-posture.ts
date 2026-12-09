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
export const PINNED_PG_OPTIONS = "-c search_path=pg_catalog,public";

const PC = "pg_catalog.";
const SHADOWED_FUNCTIONS = ["pg_advisory_xact_lock", "nextval", "count", "max", "min", "string_agg", "to_regclass", "current_setting", "now", "has_table_privilege", "has_any_column_privilege", "has_sequence_privilege", "has_schema_privilege", "pg_get_expr", "pg_get_serial_sequence", "unnest"];
const SHADOWED_OPERATORS = ["=", ">", "<", ">=", "<=", "<>", "||", "~~", "!~~"];
const lit = (xs: string[]) => xs.map((x) => `'${x}'`).join(", ");
const managedOids = `(SELECT o.oid FROM ${PC}pg_class o WHERE o.relnamespace = 'public'::${PC}regnamespace AND o.relname IN (${MANAGED_LIST}))`;

/** Rows of (kind, detail) naming each piece of foreign structure. `roleExpr` is
 *  a SQL expression naming the role whose memberships matter (`current_user`
 *  for ping; a quoted literal for the apply). Contains no `$` or backslash, so
 *  it is safe inside a plpgsql body. */
export function structuralProblemsSql(roleExpr: string): string {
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
    SELECT 'search_path setting', cfg
      FROM ${PC}pg_db_role_setting s, ${PC}unnest(s.setconfig) AS cfg
     WHERE s.setdatabase IN (0, (SELECT d.oid FROM ${PC}pg_database d WHERE d.datname = ${PC}current_database()))
       AND s.setrole IN (0, (SELECT r.oid FROM ${PC}pg_roles r WHERE r.rolname = ${roleExpr}))
       AND cfg LIKE 'search_path=%' AND cfg NOT LIKE 'search_path=pg_catalog%'
    UNION ALL
    SELECT 'ledger sequence', 'audit_ledger_seq_seq'
      FROM ${PC}pg_sequence q
     WHERE q.seqrelid = ${PC}to_regclass('public.audit_ledger_seq_seq')
       AND (q.seqincrement <> 1 OR q.seqmin < 1 OR q.seqcycle)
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
        "non-canonical seq default, or role membership reopens a write or fork path no table grant closes. " +
        "Remove it with the admin credential and re-run `pnpm run db:migrate`; refusing to report ready.",
    );
  }
}
