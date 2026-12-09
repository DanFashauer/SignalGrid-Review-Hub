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
//
// Fail closed: a query error propagates, and a managed table the caller needs
// that is missing counts as not ready.

export const MANAGED_TABLES = ["audit_ledger", "decisions", "evidence_snapshots", "sessions"] as const;

const MANAGED_LIST = MANAGED_TABLES.map((t) => `'${t}'`).join(", ");

/** Rows of (kind, detail) naming each piece of foreign structure. `roleExpr` is
 *  a SQL expression naming the role whose memberships matter (`current_user`
 *  for ping; a quoted literal for the apply). Contains no `$` or backslash, so
 *  it is safe inside a plpgsql body. */
export function structuralProblemsSql(roleExpr: string): string {
  return `
    SELECT 'trigger' AS kind, c.relname || '.' || t.tgname AS detail
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname IN (${MANAGED_LIST})
    UNION ALL
    SELECT 'rule', c.relname || '.' || r.rulename
      FROM pg_rewrite r JOIN pg_class c ON c.oid = r.ev_class JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname IN (${MANAGED_LIST}) AND r.rulename <> '_RETURN'
    UNION ALL
    SELECT 'foreign key', k.conname
      FROM pg_constraint k
     WHERE k.contype = 'f'
       AND (k.conrelid IN (SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname IN (${MANAGED_LIST}))
         OR k.confrelid IN (SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname IN (${MANAGED_LIST})))
    UNION ALL
    SELECT 'row-level security', c.relname
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname IN (${MANAGED_LIST}) AND (c.relrowsecurity OR c.relforcerowsecurity)
    UNION ALL
    SELECT 'policy', c.relname || '.' || p.polname
      FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname IN (${MANAGED_LIST})
    UNION ALL
    SELECT 'role membership', g.rolname
      FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid
     WHERE m.member = (SELECT oid FROM pg_roles WHERE rolname = ${roleExpr})`;
}

/** Throws unless the connected credential sees NO foreign structure and every
 *  `required` managed table exists. Runs on every ping(). */
export async function assertStructuralPosture(
  pool: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> },
  required: readonly string[],
): Promise<void> {
  const res = await pool.query(
    `SELECT (SELECT count(*)::int FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace
                AND c.relkind = 'r' AND c.relname = ANY($1::text[])) AS present,
            COALESCE((SELECT string_agg(kind || ' ' || detail, ', ') FROM (${structuralProblemsSql("current_user")}) p), '') AS problems`,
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
        "(internal ones included), rewrite rule, foreign key, row-level security/policy, or role membership " +
        "reopens a write or fork path no table grant closes. Remove it with the admin credential and re-run " +
        "`pnpm run db:migrate`; refusing to report ready.",
    );
  }
}
