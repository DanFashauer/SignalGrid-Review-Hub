// Proof: the DATABASE ROLE SPLIT on real Postgres — the runtime is not the owner,
// and both directions are demonstrated, not asserted.
//
// Owner-ordered shift 2. The claim under test: the credential the API server runs
// with can do its legitimate work (append to the ledger, upsert decisions and
// evidence, walk sessions through their lifecycle) and CANNOT rewrite history or
// touch the schema — the ledger is append-only BY PRIVILEGE, not just by hash
// chain. A hash chain detects tampering after the fact; the missing UPDATE grant
// prevents the runtime credential from tampering at all.
//
// SELF-SKIPS when DATABASE_URL is unset, like every real-Postgres proof here.
//
// What it proves:
//   1. POSITIVE   — as `signalgrid_runtime`, every legitimate write works:
//      ledger appends chain and verify, decision/evidence upserts (twice, so the
//      UPDATE grant is really exercised), session create/transition.
//   2. NEGATIVE   — as `signalgrid_runtime`, every destructive statement fails
//      with insufficient_privilege (42501): UPDATE/DELETE/TRUNCATE on the
//      ledger, DELETE on decisions, DROP/ALTER on the table, CREATE TABLE.
//   3. NON-VACUOUS — the ADMIN credential CAN update the ledger (inside a
//      rolled-back transaction), so the denials above are the ROLE, not the
//      table, and the proof cannot pass against a database that denies everyone.
//   4. RESTORE    — after backup → posture destroyed → restore, the SAME
//      privilege posture is back (restoreBackup re-applies the split because
//      pg_restore --no-owner --no-privileges strips every grant): the runtime
//      writes again, still cannot update, and does NOT own the table.
//   0. PROVISIONING GUARDS (run first, from a bare cluster) — migrations REFUSE
//      up front when the role is missing and the credential lacks CREATEROLE
//      (nothing half-applied); the split REFUSES to adopt a preexisting role
//      that is SUPERUSER, owns objects, or holds memberships; a store facing
//      missing grants refuses readiness instead of reporting healthy; and a
//      restore that could not re-provision refuses BEFORE pg_restore replaces
//      anything.

import * as auditNs from "@workspace/audit";
import {
  appendAuditRecord,
  verifyLedger,
  verifyLedgerFull,
  setAuditBackend,
  PostgresAuditBackend,
} from "@workspace/audit";
import {
  PostgresDecisionStore,
  PostgresSessionStore,
  applyRoleSplit,
  runMigrations,
  RUNTIME_ROLE,
} from "@workspace/persistence";
import { SignalGridCore } from "@workspace/signalgrid-core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBackup, restoreBackup } from "./lib/backup";
import { requireDisposableCluster } from "./lib/db-guard";

const url = process.env.DATABASE_URL;
if (!url) {
  console.log("DB role-split proof: SKIPPED (DATABASE_URL unset — this proof needs a real Postgres).");
  process.exit(0);
}
requireDisposableCluster("DB role-split proof");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean): void => {
  if (ok) { passed += 1; console.log(`  ok — ${name}`); }
  else { failures.push(name); console.log(`  FAIL — ${name}`); }
};

// Ephemeral, in-container only: this password exists for the lifetime of a
// throwaway CI/test database and is set here precisely because the canonical
// role-split SQL refuses to carry one. Not a credential. gitleaks:allow
const RUNTIME_PASSWORD = "sg-runtime-proof"; // gitleaks:allow

/** Swap the credential in a postgres:// URL, keeping host/port/db. */
function withLogin(base: string, user: string, password: string): string {
  const u = new URL(base);
  u.username = user;
  u.password = password;
  return u.toString();
}

/**
 * Remove the runtime role entirely (grants first — a role holding privileges
 * cannot be dropped). Used to reach a bare cluster and to stage the
 * role-loss/restore-refusal scenarios.
 */
function dropRoleSql(role: string): string {
  return `
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
        EXECUTE 'DROP OWNED BY ${role}';
        EXECUTE 'DROP ROLE ${role}';
      END IF;
    END $$;
  `;
}
const dropRuntimeRoleSql = (): string => dropRoleSql(RUNTIME_ROLE);

/** The error message a call fails with — "" when it (wrongly) succeeds. */
async function failureOf(fn: () => Promise<unknown>): Promise<string> {
  try { await fn(); return ""; } catch (e) { return (e as Error).message; }
}

/** Run a statement expecting insufficient_privilege; returns the SQLSTATE seen. */
async function deniedCode(pool: any, sql: string): Promise<string | null> {
  try {
    await pool.query(sql);
    return null; // it worked — that IS the failure
  } catch (err) {
    return (err as { code?: string }).code ?? "unknown";
  }
}

async function main() {
  const pg = await import("pg");
  const Pool = (pg as any).default?.Pool ?? (pg as any).Pool;
  const admin = new Pool({ connectionString: url });
  const workdir = await mkdtemp(join(tmpdir(), "sg-role-split-"));

  try {
    // ── 0. BARE CLUSTER: tables and the runtime role itself both gone ────────
    // Probe objects from a CRASHED earlier run are dropped too — a leftover
    // PUBLIC-executable definer function would make the very first migration
    // refuse (correctly!) and the proof must be re-runnable after any crash.
    await admin.query("DROP TABLE IF EXISTS audit_ledger, decisions, evidence_snapshots, sessions, schema_version CASCADE");
    await admin.query(`
      DROP VIEW IF EXISTS public.sg_ledger_probe_view;
      DROP FUNCTION IF EXISTS public.sg_backdoor_probe();
      DROP FUNCTION IF EXISTS public.sg_trigger_probe();
      DROP FUNCTION IF EXISTS public.sg_owned_probe();
      DROP FUNCTION IF EXISTS public.sg_locked_probe();
      DROP SCHEMA IF EXISTS sg_probe_schema CASCADE;
      DROP SCHEMA IF EXISTS sg_ambient_probe CASCADE;
      DROP TABLE IF EXISTS public.sg_foreign;
      DROP FUNCTION IF EXISTS public.sg_invoker_trigger_probe();
    `);
    // Its own statement: DROP DATABASE refuses to run inside a transaction,
    // and a multi-statement simple query is one implicit transaction.
    await admin.query("DROP DATABASE IF EXISTS sg_other_db WITH (FORCE)");
    await admin.query(dropRuntimeRoleSql());

    // The split must apply cleanly on a database with NO tables at all — the
    // restore path can meet an archive that predates the ledger, and
    // pg_get_serial_sequence RAISES on a missing table rather than returning
    // NULL, so every relation lookup must be guarded.
    check("apply succeeds on a BARE database (no tables) — every relation lookup is guarded",
      (await failureOf(() => applyRoleSplit(url!))) === "");
    await admin.query(dropRuntimeRoleSql());

    // 0a. A migration credential that owns the schema but lacks CREATEROLE —
    // the common least-privilege deployment — must be refused UP FRONT with the
    // remedy named, not fail raw inside migration v2.
    await admin.query(dropRoleSql("sg_limited_admin"));
    // Ephemeral throwaway-cluster credential, same standing as RUNTIME_PASSWORD
    // above. Not a credential. gitleaks:allow
    await admin.query("CREATE ROLE sg_limited_admin LOGIN PASSWORD 'sg-limited-proof'"); // gitleaks:allow
    // USAGE as well as CREATE: a prior run's pg_restore --no-privileges leaves
    // schema public without its default PUBLIC grants, and without USAGE the
    // schema is skipped as a creation target ("no schema has been selected")
    // before the precheck this test exists to reach.
    await admin.query("GRANT USAGE, CREATE ON SCHEMA public TO sg_limited_admin");
    // CONNECT explicitly: a prior run leaves PUBLIC's ambient CONNECT revoked
    // (see the direct-CONNECT check in section 5), so like any real hardened
    // deployment this credential needs its own grant.
    const dbname = new URL(url!).pathname.slice(1);
    await admin.query(`GRANT CONNECT ON DATABASE "${dbname}" TO sg_limited_admin`);
    const limitedUrl = withLogin(url!, "sg_limited_admin", "sg-limited-proof");
    let refusedMigrate = "";
    try { await runMigrations(limitedUrl); } catch (e) { refusedMigrate = (e as Error).message; }
    check("migrations REFUSE up front when the role is missing and the credential lacks CREATEROLE",
      refusedMigrate.includes("CREATEROLE"));
    const untouched = await admin.query(
      "SELECT to_regclass('public.audit_ledger') IS NULL AND to_regclass('public.schema_version') IS NULL AS clean",
    );
    check("…and refused BEFORE any DDL survived (no tables exist afterwards)", untouched.rows[0]?.clean === true);

    // 0b. A preexisting `signalgrid_runtime` that is anything more than a plain
    // LOGIN role is REFUSED, not adopted — REVOKE cannot demote SUPERUSER,
    // cannot strip ownership, cannot undo memberships. One counterexample per
    // refusal path.
    await admin.query(`CREATE ROLE ${RUNTIME_ROLE} LOGIN SUPERUSER`);
    check("role split REFUSES a preexisting SUPERUSER role (elevated attributes cannot be demoted by grants)",
      /elevated attributes/.test(await failureOf(() => applyRoleSplit(url!))));
    await admin.query(dropRuntimeRoleSql());

    await admin.query(`CREATE ROLE ${RUNTIME_ROLE} LOGIN`);
    await admin.query("CREATE TABLE sg_owned_probe (x INT)");
    await admin.query(`ALTER TABLE sg_owned_probe OWNER TO ${RUNTIME_ROLE}`);
    check("role split REFUSES a preexisting role that OWNS objects (an owner can always rewrite its tables)",
      /OWNS database objects/.test(await failureOf(() => applyRoleSplit(url!))));
    await admin.query("DROP TABLE sg_owned_probe");
    await admin.query(dropRuntimeRoleSql());

    await admin.query("DROP ROLE IF EXISTS sg_probe_group");
    await admin.query("CREATE ROLE sg_probe_group");
    await admin.query(`CREATE ROLE ${RUNTIME_ROLE} LOGIN`);
    await admin.query(`GRANT sg_probe_group TO ${RUNTIME_ROLE}`);
    check("role split REFUSES a preexisting role with MEMBERSHIPS (inherited privileges cannot be revoked here)",
      /MEMBER of other roles/.test(await failureOf(() => applyRoleSplit(url!))));
    await admin.query(dropRuntimeRoleSql());
    await admin.query("DROP ROLE sg_probe_group");

    // NOLOGIN is CREATE ROLE's default, so an administrator who pre-created
    // the role by hand very plausibly made one the API can never connect as —
    // and one that may have been locked out DELIBERATELY. Refuse, never
    // silently re-enable.
    await admin.query(`CREATE ROLE ${RUNTIME_ROLE}`);
    check("role split REFUSES a preexisting NOLOGIN role (grants would apply; the API still could not connect)",
      /NOLOGIN/.test(await failureOf(() => applyRoleSplit(url!))));
    await admin.query(dropRuntimeRoleSql());

    // LOGIN alone is not the ability to connect: CONNECTION LIMIT 0 and an
    // expired VALID UNTIL are lockouts the out-of-band password never repairs.
    await admin.query(`CREATE ROLE ${RUNTIME_ROLE} LOGIN CONNECTION LIMIT 0`);
    check("role split REFUSES a preexisting role with CONNECTION LIMIT 0 (a lockout the password cannot repair)",
      /CONNECTION LIMIT 0/.test(await failureOf(() => applyRoleSplit(url!))));
    await admin.query(dropRuntimeRoleSql());
    await admin.query(`CREATE ROLE ${RUNTIME_ROLE} LOGIN VALID UNTIL '2020-01-01'`);
    check("role split REFUSES a preexisting role whose password validity has EXPIRED",
      /EXPIRED/.test(await failureOf(() => applyRoleSplit(url!))));
    await admin.query(dropRuntimeRoleSql());
    // A PARTIAL cap is a partial lockout: the runtime opens three pools of up
    // to 10 connections each, so CONNECTION LIMIT 5 initializes and then
    // starves under load — refused just like 0.
    await admin.query(`CREATE ROLE ${RUNTIME_ROLE} LOGIN CONNECTION LIMIT 5`);
    check("role split REFUSES a role capped below the pool budget (CONNECTION LIMIT 5 < three pools x 10)",
      /CONNECTION LIMIT 5/.test(await failureOf(() => applyRoleSplit(url!))));
    await admin.query(dropRuntimeRoleSql());

    // Ownership of NON-RELATION objects in this database: a function the role
    // owns carries owner-only DDL that pg_class never sees.
    await admin.query(`CREATE ROLE ${RUNTIME_ROLE} LOGIN`);
    await admin.query("CREATE OR REPLACE FUNCTION public.sg_owned_probe() RETURNS int LANGUAGE sql AS 'SELECT 1'");
    await admin.query(`ALTER FUNCTION public.sg_owned_probe() OWNER TO ${RUNTIME_ROLE}`);
    check("role split REFUSES a role that OWNS a non-relation object here (a function — pg_shdepend sees it)",
      /OWNS non-relation/.test(await failureOf(() => applyRoleSplit(url!))));
    await admin.query("DROP FUNCTION public.sg_owned_probe()");
    await admin.query(dropRuntimeRoleSql());

    // Cluster-wide ownership: pg_class/pg_namespace see only THIS database,
    // but the role is cluster-wide — pg_shdepend is the shared catalog that
    // sees what it owns everywhere else.
    await admin.query("DROP DATABASE IF EXISTS sg_other_db WITH (FORCE)");
    await admin.query("CREATE DATABASE sg_other_db");
    await admin.query(`CREATE ROLE ${RUNTIME_ROLE} LOGIN`);
    const otherUrl = new URL(url!); otherUrl.pathname = "/sg_other_db";
    const other = new Pool({ connectionString: otherUrl.toString(), max: 1 });
    await other.query("CREATE TABLE elsewhere_probe (x INT)");
    await other.query(`ALTER TABLE elsewhere_probe OWNER TO ${RUNTIME_ROLE}`);
    await other.end();
    check("role split REFUSES a role that owns objects in ANOTHER database on the cluster (pg_shdepend sees it)",
      /ANOTHER database/.test(await failureOf(() => applyRoleSplit(url!))));
    await admin.query("DROP DATABASE sg_other_db WITH (FORCE)");
    await admin.query(dropRuntimeRoleSql());

    // Ownership beyond relations: pg_class covers tables, but a SCHEMA or
    // DATABASE owner keeps owner-level DDL (drop public CASCADE, for one)
    // that no grant below can take back.
    await admin.query(`CREATE ROLE ${RUNTIME_ROLE} LOGIN`);
    await admin.query(`ALTER SCHEMA public OWNER TO ${RUNTIME_ROLE}`);
    check("role split REFUSES a preexisting role that OWNS a schema (schema owners can DROP … CASCADE)",
      /OWNS a schema/.test(await failureOf(() => applyRoleSplit(url!))));
    await admin.query("ALTER SCHEMA public OWNER TO CURRENT_USER");
    await admin.query(dropRuntimeRoleSql());

    await admin.query(`CREATE ROLE ${RUNTIME_ROLE} LOGIN`);
    await admin.query(`ALTER DATABASE "${dbname}" OWNER TO ${RUNTIME_ROLE}`);
    check("role split REFUSES a preexisting role that OWNS the database (owner-level rights survive any grant)",
      /OWNS a database/.test(await failureOf(() => applyRoleSplit(url!))));
    await admin.query(`ALTER DATABASE "${dbname}" OWNER TO CURRENT_USER`);
    await admin.query(dropRuntimeRoleSql());

    // ── Then the REAL provisioning path: migrations v1 + v2 from nothing ─────
    const migrated = await runMigrations(url!);
    check(`migrations run to current (v${migrated.current}, role split included)`, migrated.current >= 2);
    // The role exists and can now be given its deploy-time password.
    await admin.query(`ALTER ROLE ${RUNTIME_ROLE} PASSWORD '${RUNTIME_PASSWORD}'`);

    const runtimeUrl = withLogin(url!, RUNTIME_ROLE, RUNTIME_PASSWORD);
    const runtime = new Pool({ connectionString: runtimeUrl });

    // ── 1. POSITIVE: every legitimate runtime write works ────────────────────
    setAuditBackend(new PostgresAuditBackend(runtimeUrl));
    for (let i = 0; i < 3; i += 1) {
      await appendAuditRecord("decision.allow", { type: "system" }, { meta: { i } });
    }
    const chain = await verifyLedger();
    check("runtime ledger appends work and the chain verifies (3 records)", chain.ok === true && chain.count === 3);

    // A GENUINE decision + snapshot from the real core, saved twice: the
    // write is INSERT … ON CONFLICT DO NOTHING plus a read-back, so a
    // byte-identical retry must succeed with NO UPDATE grant at all — same
    // minting approach as decision-store-pg-proof.
    const core = SignalGridCore.demo();
    const token = core.demoApiKeys().find((k) => k.tenantId === "tenant_northwind" && k.role === "operator")!.token;
    const evalResult = core.evaluate(token, { identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session" });
    const decision = core.getDecision(token, evalResult.decisionId);
    const snapshot = core.getSnapshot(token, decision.evidenceSnapshotId);
    const decisions = new PostgresDecisionStore(runtimeUrl);
    await decisions.saveDecision(decision, snapshot);
    await decisions.saveDecision(decision, snapshot); // identical retry → conflict path, no UPDATE needed
    const readBack = await decisions.getDecision("tenant_northwind", decision.id);
    check("runtime decision write works and an identical retry is accepted (INSERT … ON CONFLICT DO NOTHING, twice)",
      readBack !== null && readBack.id === decision.id);
    // A conflicting re-mint under the runtime role is refused and rewrites nothing.
    const rewritten = { ...decision, outcome: decision.outcome === "deny" ? "allow" : "deny" } as typeof decision;
    check("runtime: a conflicting re-mint under the same id is REFUSED (write-once, not rewritten)",
      (await failureOf(() => decisions.saveDecision(rewritten, snapshot))) !== "" &&
        (await decisions.getDecision("tenant_northwind", decision.id))?.outcome === decision.outcome);

    const sessions = new PostgresSessionStore(runtimeUrl);
    const now = "2026-08-20T18:00:00Z";
    await sessions.start({
      id: "ses-1", tenantId: "tenant_northwind", identityRef: "nurse.compliant", deviceRef: "ipad-ward-01",
      workflowKey: "clinical-session", status: "active", outcome: decision.outcome, decisionId: decision.id,
      createdAt: now, lastSeenAt: now, expiresAt: "2026-08-20T20:00:00Z",
    });
    const ended = await sessions.end("tenant_northwind", "ses-1");
    check("runtime session start + lifecycle transition (UPDATE) works", ended !== null && ended.status === "ended");

    // ── 2. NEGATIVE: destruction is a privilege the runtime does not hold ────
    check("runtime UPDATE on the ledger is DENIED (42501) — append-only by privilege",
      (await deniedCode(runtime, "UPDATE audit_ledger SET hash = 'forged' WHERE seq = 1")) === "42501");
    check("runtime DELETE on the ledger is DENIED (42501)",
      (await deniedCode(runtime, "DELETE FROM audit_ledger WHERE seq = 1")) === "42501");
    check("runtime TRUNCATE on the ledger is DENIED (42501)",
      (await deniedCode(runtime, "TRUNCATE audit_ledger")) === "42501");
    check("runtime DELETE on decisions is DENIED (42501)",
      (await deniedCode(runtime, "DELETE FROM decisions WHERE id = 'dec-1'")) === "42501");
    // Write-once BY PRIVILEGE: a decision and its evidence snapshot cannot be
    // rewritten in place by the runtime, whatever the store's SQL says.
    check("runtime UPDATE on decisions is DENIED (42501) — a decision is write-once by privilege",
      (await deniedCode(runtime, `UPDATE public.decisions SET outcome = 'allow' WHERE id = '${decision.id}'`)) === "42501");
    check("runtime UPDATE on evidence_snapshots is DENIED (42501) — the tamper-check input cannot be replaced",
      (await deniedCode(runtime, `UPDATE public.evidence_snapshots SET data = '{}'::jsonb WHERE id = '${snapshot.id}'`)) === "42501");
    check("runtime DROP TABLE is DENIED (not the owner)",
      (await deniedCode(runtime, "DROP TABLE audit_ledger")) === "42501");
    check("runtime ALTER TABLE is DENIED (not the owner)",
      (await deniedCode(runtime, "ALTER TABLE audit_ledger ADD COLUMN sneaky TEXT")) === "42501");
    check("runtime CREATE TABLE is DENIED (no CREATE on the schema)",
      (await deniedCode(runtime, "CREATE TABLE runtime_probe (x INT)")) === "42501");
    // TEMP is DDL too: PUBLIC holds TEMPORARY on every database by default, and a
    // temp table is created (and owned) by the runtime.
    check("runtime CREATE TEMP TABLE is DENIED (42501) — no ambient TEMPORARY",
      (await deniedCode(runtime, "CREATE TEMP TABLE sg_tmp (x INT)")) === "42501");

    // ── 2b. POISONED GRANTS CONVERGE: the reset is wider than the role ───────
    // Three ways an UPDATE can reach the runtime that a plain role-level
    // REVOKE never touches: a PUBLIC grant (inherited by every login), a
    // column-level ACL (survives table-level REVOKE ALL), and a direct grant
    // on the ledger's sequence (setval could wedge all future appends). Stage
    // all three, verify each is really effective, re-apply, verify each gone.
    const seqRow = await admin.query("SELECT pg_get_serial_sequence('public.audit_ledger', 'seq') AS s");
    const ledgerSeq: string = seqRow.rows[0].s;
    await admin.query("GRANT UPDATE ON public.audit_ledger TO PUBLIC");
    await admin.query(`GRANT UPDATE (hash) ON public.audit_ledger TO ${RUNTIME_ROLE}`);
    await admin.query(`GRANT UPDATE ON SEQUENCE ${ledgerSeq} TO ${RUNTIME_ROLE}`);
    await admin.query(`GRANT CREATE ON SCHEMA public TO ${RUNTIME_ROLE}`);
    await admin.query(`GRANT CREATE ON DATABASE "${dbname}" TO ${RUNTIME_ROLE}`);
    const WEDGES = `
      SELECT has_table_privilege('${RUNTIME_ROLE}', 'public.audit_ledger', 'UPDATE') AS via_public,
             has_column_privilege('${RUNTIME_ROLE}', 'public.audit_ledger', 'hash', 'UPDATE') AS via_column,
             has_sequence_privilege('${RUNTIME_ROLE}', '${ledgerSeq}', 'UPDATE') AS via_sequence,
             has_schema_privilege('${RUNTIME_ROLE}', 'public', 'CREATE') AS via_schema,
             has_database_privilege('${RUNTIME_ROLE}', '${dbname}', 'CREATE') AS via_database
    `;
    const staged = (await admin.query(WEDGES)).rows[0] ?? {};
    check("wedges staged: PUBLIC-, column-, sequence-, schema-, and database-level grants all reach the runtime",
      staged.via_public === true && staged.via_column === true && staged.via_sequence === true &&
        staged.via_schema === true && staged.via_database === true);
    // While the PUBLIC UPDATE wedge stands, readiness must say NO: the
    // append-only boundary is a negative claim, and a probe that only checks
    // required privileges would report 200 over a rewritable ledger.
    // The decision store's readiness treats UPDATE as forbidden the same way:
    // stage it via PUBLIC (the widest back door) and the ping must refuse.
    await admin.query("GRANT UPDATE ON public.decisions TO PUBLIC");
    const poisonedDecisions = new PostgresDecisionStore(runtimeUrl);
    check("…and the decision store's ping REFUSES while an UPDATE grant on decisions stands (write-once is a negative claim)",
      /FORBIDDEN/.test(await failureOf(() => poisonedDecisions.ping())));
    await poisonedDecisions.close();
    await admin.query(`GRANT UPDATE (data) ON public.evidence_snapshots TO ${RUNTIME_ROLE}`);
    await admin.query("REVOKE UPDATE ON public.decisions FROM PUBLIC");
    const poisonedSnapshots = new PostgresDecisionStore(runtimeUrl);
    check("…and REFUSES on a column-level UPDATE grant on evidence_snapshots alone",
      /FORBIDDEN/.test(await failureOf(() => poisonedSnapshots.ping())));
    await poisonedSnapshots.close();
    const poisonedLedger = new PostgresAuditBackend(runtimeUrl);
    check("…and the audit backend's ping REFUSES while forbidden privileges stand (append-only is a negative claim)",
      /FORBIDDEN/.test(await failureOf(() => poisonedLedger.ping())));
    await poisonedLedger.close();
    // The same negative claim for the other stores: decisions are immutable
    // (no UPDATE, DELETE, TRUNCATE, REFERENCES or TRIGGER), sessions may
    // UPDATE but never DELETE, TRUNCATE, REFERENCES or TRIGGER.
    await admin.query("GRANT DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.decisions, public.evidence_snapshots TO PUBLIC");
    const poisonedDecisionsDel = new PostgresDecisionStore(runtimeUrl);
    check("…the decision store's ping REFUSES while DELETE/TRUNCATE/REFERENCES/TRIGGER stand via PUBLIC",
      /FORBIDDEN/.test(await failureOf(() => poisonedDecisionsDel.ping())));
    await poisonedDecisionsDel.close();
    await admin.query("REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.decisions, public.evidence_snapshots FROM PUBLIC");
    for (const privilege of ["DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"]) {
      await admin.query(`GRANT ${privilege} ON public.sessions TO PUBLIC`);
      const poisonedSessions = new PostgresSessionStore(runtimeUrl);
      check(`…the session store's ping REFUSES while ${privilege} on sessions stands via PUBLIC`,
        /FORBIDDEN/.test(await failureOf(() => poisonedSessions.ping())));
      await poisonedSessions.close();
      await admin.query(`REVOKE ${privilege} ON public.sessions FROM PUBLIC`);
    }
    await applyRoleSplit(url!);
    const converged = (await admin.query(WEDGES)).rows[0] ?? {};
    check("re-apply CONVERGES: all five back-door paths are revoked (PUBLIC, column ACL, sequence, schema CREATE, database CREATE)",
      converged.via_public === false && converged.via_column === false && converged.via_sequence === false &&
        converged.via_schema === false && converged.via_database === false);
    check("…and the runtime's setval() on the ledger sequence is DENIED (42501) — the counter cannot be wedged",
      (await deniedCode(runtime, `SELECT setval('${ledgerSeq}', 1000)`)) === "42501");
    check("…and the runtime's CREATE TABLE is STILL denied after the staged direct schema grant (no-DDL holds)",
      (await deniedCode(runtime, "CREATE TABLE runtime_probe_2 (x INT)")) === "42501");

    // A grant on an object OUTSIDE the canonical set cannot be reset by the
    // apply step (it only manages the four tables + sequence + public), so
    // the validation must refuse it rather than let the role keep it.
    await admin.query("CREATE SCHEMA IF NOT EXISTS sg_probe_schema");
    await admin.query(`GRANT CREATE ON SCHEMA sg_probe_schema TO ${RUNTIME_ROLE}`);
    check("role split REFUSES a role holding grants outside the canonical set (CREATE on a foreign schema)",
      /OUTSIDE the canonical/.test(await failureOf(() => applyRoleSplit(url!))));
    await admin.query(`REVOKE ALL ON SCHEMA sg_probe_schema FROM ${RUNTIME_ROLE}`);
    await admin.query("DROP SCHEMA sg_probe_schema");
    await applyRoleSplit(url!); // clean again — later sections assume a valid posture

    // SECURITY DEFINER: an admin-owned definer function that writes the
    // ledger, executable by PUBLIC (PostgreSQL's default), is a write path no
    // table grant closes. REFUSED, not silently reset — a PUBLIC grant serves
    // other roles too, and revoking it out from under them would turn a
    // migration into an outage; the administrator locks it down and re-runs.
    await admin.query(
      "CREATE OR REPLACE FUNCTION public.sg_backdoor_probe() RETURNS void LANGUAGE sql SECURITY DEFINER AS " +
        "'UPDATE public.audit_ledger SET request_id = request_id'",
    );
    const fnBefore = await admin.query(
      `SELECT has_function_privilege('${RUNTIME_ROLE}', 'public.sg_backdoor_probe()', 'EXECUTE') AS ok`);
    check("wedge staged: the runtime can execute an admin-owned SECURITY DEFINER ledger-writer (PUBLIC default)",
      fnBefore.rows[0]?.ok === true);
    check("role split REFUSES while the definer write path is reachable (a PUBLIC grant is not ours to revoke)",
      /SECURITY DEFINER/.test(await failureOf(() => applyRoleSplit(url!))));
    await admin.query("REVOKE EXECUTE ON FUNCTION public.sg_backdoor_probe() FROM PUBLIC");
    await applyRoleSplit(url!); // locked down → converges again
    check("…after the administrator locks it down, the runtime's call is DENIED (42501)",
      (await deniedCode(runtime, "SELECT public.sg_backdoor_probe()")) === "42501");
    await admin.query("DROP FUNCTION public.sg_backdoor_probe()");

    // Owner-rights VIEWS are the same class: a writable admin-owned view over
    // the ledger executes with its owner's rights and defeats the append-only
    // grants. Same treatment — refuse until the administrator revokes.
    await admin.query("CREATE VIEW public.sg_ledger_probe_view AS SELECT * FROM public.audit_ledger");
    await admin.query("GRANT UPDATE ON public.sg_ledger_probe_view TO PUBLIC");
    const viewStaged = await admin.query(
      `SELECT has_table_privilege('${RUNTIME_ROLE}', 'public.sg_ledger_probe_view', 'UPDATE') AS ok`);
    check("wedge staged: the runtime can UPDATE an admin-owned view over the ledger (owner-rights path)",
      viewStaged.rows[0]?.ok === true);
    check("role split REFUSES while the writable view stands",
      /WRITE through a view/.test(await failureOf(() => applyRoleSplit(url!))));
    await admin.query(`REVOKE UPDATE ON public.sg_ledger_probe_view FROM PUBLIC`);
    await applyRoleSplit(url!);
    check("…after the administrator revokes it, the runtime's UPDATE through the view is DENIED (42501)",
      (await deniedCode(runtime, "UPDATE public.sg_ledger_probe_view SET request_id = 'via-view' WHERE seq = 1")) === "42501");
    await admin.query("DROP VIEW public.sg_ledger_probe_view");

    // A SECURITY DEFINER TRIGGER function fires on the runtime's own INSERTs
    // regardless of EXECUTE privileges — so it must be refused even when the
    // function itself is locked down (which is exactly what makes it
    // invisible to has_function_privilege).
    await admin.query(
      "CREATE OR REPLACE FUNCTION public.sg_trigger_probe() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS " +
        "$fn$ BEGIN RETURN NEW; END $fn$",
    );
    await admin.query("REVOKE EXECUTE ON FUNCTION public.sg_trigger_probe() FROM PUBLIC");
    await admin.query(
      "CREATE TRIGGER sg_probe_trg BEFORE INSERT ON public.audit_ledger FOR EACH ROW EXECUTE FUNCTION public.sg_trigger_probe()",
    );
    check("role split REFUSES a SECURITY DEFINER trigger on a managed table (fires on INSERT past any EXECUTE revoke)",
      /SECURITY DEFINER trigger/.test(await failureOf(() => applyRoleSplit(url!))));
    await admin.query("DROP TRIGGER sg_probe_trg ON public.audit_ledger");
    await admin.query("DROP FUNCTION public.sg_trigger_probe()");
    // A SECURITY INVOKER trigger needs no owner rights to do harm: RETURN NULL
    // silently suppresses the runtime's append, and a BEFORE trigger can
    // rewrite NEW. So ANY trigger on a managed table is refused.
    await admin.query(
      "CREATE OR REPLACE FUNCTION public.sg_invoker_trigger_probe() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER AS " +
        "$fn$ BEGIN RETURN NULL; END $fn$",
    );
    await admin.query(
      "CREATE TRIGGER sg_invoker_trg BEFORE INSERT ON public.audit_ledger FOR EACH ROW EXECUTE FUNCTION public.sg_invoker_trigger_probe()",
    );
    check("role split REFUSES a SECURITY INVOKER trigger on a managed table too (RETURN NULL suppresses appends)",
      /TRIGGER sits on a managed table/.test(await failureOf(() => applyRoleSplit(url!))));
    await admin.query("DROP TRIGGER sg_invoker_trg ON public.audit_ledger");
    await admin.query("DROP FUNCTION public.sg_invoker_trigger_probe()");

    // REWRITE RULES are the third owner-rights path (after definer routines
    // and triggers): a rule's action runs with the table owner's privileges
    // on the runtime's own statements.
    await admin.query("CREATE RULE sg_probe_rule AS ON DELETE TO public.audit_ledger DO INSTEAD NOTHING");
    check("role split REFUSES a rewrite rule on a managed table (rule actions run with the owner's rights)",
      /REWRITE RULE/.test(await failureOf(() => applyRoleSplit(url!))));
    await admin.query("DROP RULE sg_probe_rule ON public.audit_ledger");

    // CREATE inherited from a PUBLIC grant on another schema: no role-specific
    // ACL scan can see it, but the runtime could create (and then own)
    // objects there.
    await admin.query("CREATE SCHEMA IF NOT EXISTS sg_ambient_probe");
    await admin.query("GRANT CREATE ON SCHEMA sg_ambient_probe TO PUBLIC");
    check("role split REFUSES effective CREATE on another schema inherited from PUBLIC (no role ACL to see)",
      /CREATE on a schema other than public/.test(await failureOf(() => applyRoleSplit(url!))));
    await admin.query("REVOKE CREATE ON SCHEMA sg_ambient_probe FROM PUBLIC");
    await admin.query("DROP SCHEMA sg_ambient_probe");
    await applyRoleSplit(url!); // clean again

    // A PUBLIC grant on a NON-canonical relation reaches the runtime the same
    // way — no role ACL, no pg_shdepend row — and the apply never resets it.
    await admin.query("CREATE TABLE public.sg_foreign (i int)");
    await admin.query("GRANT SELECT, INSERT ON public.sg_foreign TO PUBLIC");
    const foreign = await failureOf(() => applyRoleSplit(url!));
    check("role split REFUSES a PUBLIC grant on a non-canonical relation, naming it",
      /non-canonical/.test(foreign) && /sg_foreign/.test(foreign));
    await admin.query("REVOKE ALL ON public.sg_foreign FROM PUBLIC");
    check("…and converges once the administrator revokes it",
      (await failureOf(() => applyRoleSplit(url!))) === "");
    // A COLUMN-level grant: has_table_privilege reads false for it, so a check
    // built on table privileges alone lets the runtime read the column anyway.
    await admin.query("GRANT SELECT (i) ON public.sg_foreign TO PUBLIC");
    const foreignColumn = await failureOf(() => applyRoleSplit(url!));
    check("role split REFUSES a column-level PUBLIC grant on a non-canonical relation, naming it",
      /non-canonical/.test(foreignColumn) && /sg_foreign/.test(foreignColumn));
    await admin.query("REVOKE ALL ON public.sg_foreign FROM PUBLIC");
    check("…and converges once the administrator revokes the column grant",
      (await failureOf(() => applyRoleSplit(url!))) === "");
    // Extension membership can be FORGED (ALTER EXTENSION … ADD TABLE): the
    // exclusion holds only while the relation's ACL is still what the extension
    // installed, so a later GRANT to PUBLIC makes it foreign again.
    await admin.query("ALTER EXTENSION plpgsql ADD TABLE public.sg_foreign");
    await admin.query("GRANT SELECT ON public.sg_foreign TO PUBLIC");
    check("role split REFUSES a PUBLIC grant on a relation forged into an extension",
      /non-canonical/.test(await failureOf(() => applyRoleSplit(url!))));
    await admin.query("REVOKE ALL ON public.sg_foreign FROM PUBLIC");
    await admin.query("ALTER EXTENSION plpgsql DROP TABLE public.sg_foreign");
    await admin.query("DROP TABLE public.sg_foreign");

    // ── 2c. STRUCTURE THAT NO PRIVILEGE QUERY SEES ───────────────────────────
    // Foreign keys (their cascade actions run with the OWNER's rights through
    // INTERNAL triggers), row-level security, and SET-only role membership each
    // reopen a write or fork path with every table grant intact. Both the apply
    // AND every store's ping() must refuse them — /readyz must not stay green
    // for machinery added after migration.
    await admin.query(dropRoleSql("sg_grp"));
    const pingsRefuse = async (label: string): Promise<boolean> => {
      let all = true;
      for (const make of [() => new PostgresAuditBackend(runtimeUrl), () => new PostgresDecisionStore(runtimeUrl), () => new PostgresSessionStore(runtimeUrl)]) {
        const store = make();
        if (!/foreign structure/.test(await failureOf(() => store.ping()))) all = false;
        await store.close();
      }
      check(`${label}: every store's ping REFUSES (readiness runs the structural checks, not only apply)`, all);
      return all;
    };
    // FK cascade: an UPDATE of sessions.id rewrites the ledger's request_id.
    await admin.query(
      "ALTER TABLE public.audit_ledger ADD CONSTRAINT sg_fk FOREIGN KEY (request_id) REFERENCES public.sessions(id) ON UPDATE CASCADE NOT VALID");
    check("role split REFUSES a foreign key touching a managed table (its cascade rewrites the ledger past the grants)",
      /foreign structure/.test(await failureOf(() => applyRoleSplit(url!))));
    await pingsRefuse("a foreign key on the ledger");
    await admin.query("ALTER TABLE public.audit_ledger DROP CONSTRAINT sg_fk");
    // Row-level security: a SELECT policy shows the runtime a PREFIX of the
    // ledger, so the next append chains to the wrong head and forks it.
    await admin.query("ALTER TABLE public.audit_ledger ENABLE ROW LEVEL SECURITY");
    await admin.query("CREATE POLICY sg_pol ON public.audit_ledger FOR SELECT USING (seq <= 2)");
    check("role split REFUSES row-level security + a policy on a managed table (the chain would fork silently)",
      /foreign structure/.test(await failureOf(() => applyRoleSplit(url!))));
    await pingsRefuse("RLS and a policy on the ledger");
    await admin.query("DROP POLICY sg_pol ON public.audit_ledger");
    check("…RLS enabled with NO policy is still refused by the apply",
      /foreign structure/.test(await failureOf(() => applyRoleSplit(url!))));
    await admin.query("ALTER TABLE public.audit_ledger DISABLE ROW LEVEL SECURITY");
    // SET-only membership: has_*_privilege ignores it, yet SET ROLE reaches the group's rights.
    await admin.query("CREATE ROLE sg_grp NOLOGIN");
    await admin.query(`GRANT sg_grp TO ${RUNTIME_ROLE} WITH INHERIT FALSE, SET TRUE`);
    await pingsRefuse("a SET-only role membership");
    await admin.query(`REVOKE sg_grp FROM ${RUNTIME_ROLE}`);
    await admin.query(dropRoleSql("sg_grp"));
    // Table inheritance: a child of the ledger inherits seq/hash columns and, unless a read
    // says ONLY, is read as part of the ledger — a planted row becomes the chain head.
    await admin.query("CREATE TABLE public.rv_child () INHERITS (public.audit_ledger)");
    check("role split REFUSES a table inheriting from a managed table (a planted child row becomes the head)",
      /foreign structure/.test(await failureOf(() => applyRoleSplit(url!))));
    await pingsRefuse("an inheritance child of the ledger");
    await admin.query("DROP TABLE public.rv_child");
    // A forged seq default: negative seqs sort BEFORE the head, so appends chain to a stale head.
    await admin.query("ALTER TABLE public.audit_ledger ALTER COLUMN seq SET DEFAULT (-(extract(epoch from clock_timestamp())*1000000))::bigint");
    check("role split REFUSES a non-canonical seq default on the ledger",
      /foreign structure/.test(await failureOf(() => applyRoleSplit(url!))));
    await pingsRefuse("a forged seq default");
    await admin.query("ALTER TABLE public.audit_ledger ALTER COLUMN seq SET DEFAULT nextval('public.audit_ledger_seq_seq'::regclass)");
    // Catalog shadowing: a public.pg_trigger view that returns nothing, plus a role-level search_path
    // putting public first, used to blind the unqualified catalog reads in the readiness probe.
    await admin.query(
      "CREATE OR REPLACE FUNCTION public.sg_invoker_trigger_probe() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER AS $fn$ BEGIN RETURN NEW; END $fn$");
    await admin.query("CREATE TRIGGER sg_shadow_trg BEFORE INSERT ON public.audit_ledger FOR EACH ROW EXECUTE FUNCTION public.sg_invoker_trigger_probe()");
    await admin.query("CREATE VIEW public.pg_trigger AS SELECT * FROM pg_catalog.pg_trigger WHERE false");
    await admin.query("GRANT SELECT ON public.pg_trigger TO PUBLIC");
    await admin.query(`ALTER ROLE ${RUNTIME_ROLE} SET search_path = public, pg_catalog`);
    await pingsRefuse("a trigger hidden by a shadowing public.pg_trigger view and a public-first role search_path");
    await admin.query(`ALTER ROLE ${RUNTIME_ROLE} RESET search_path`);
    await admin.query("DROP VIEW public.pg_trigger");
    await admin.query("DROP TRIGGER sg_shadow_trg ON public.audit_ledger");
    await admin.query("DROP FUNCTION public.sg_invoker_trigger_probe()");
    // The ledger sequence rewound below max(seq) (an admin setval): appends fail closed on a
    // duplicate key, but readiness used to stay green.
    {
      const maxSeq = (await admin.query("SELECT max(seq)::text AS m FROM ONLY public.audit_ledger")).rows[0].m;
      await admin.query("SELECT setval('public.audit_ledger_seq_seq', 1)");
      const rewound = new PostgresAuditBackend(runtimeUrl);
      check("the audit backend's ping REFUSES when the ledger sequence sits below max(seq) (rewound)",
        /sequence/.test(await failureOf(() => rewound.ping())));
      await rewound.close();
      await admin.query(`SELECT setval('public.audit_ledger_seq_seq', ${maxSeq})`);
    }
    // SEARCH-PATH SHADOWING. A public.pg_advisory_xact_lock that does nothing, reached through a
    // role- or database-level search_path, turned the append lock into a no-op: concurrent
    // appends forked the chain while every ping stayed green. Connections now pin pg_catalog
    // first (a client startup option outranks ALTER ROLE/DATABASE settings), the transaction
    // calls the lock by its qualified name, and ping/apply refuse the shadow and the setting.
    const seqBeforeShadow = (await admin.query("SELECT max(seq)::text AS m FROM ONLY public.audit_ledger")).rows[0].m;
    const SHADOW_LOCK = "CREATE FUNCTION public.pg_advisory_xact_lock(bigint) RETURNS void LANGUAGE sql AS 'SELECT NULL::void'";
    const concurrentChainIntact = async (): Promise<boolean> => {
      setAuditBackend(new PostgresAuditBackend(runtimeUrl));
      await Promise.allSettled(Array.from({ length: 40 }, (_, i) => appendAuditRecord("decision.allow", { type: "system" }, { meta: { shadow: i } })));
      return (await verifyLedgerFull({ batchSize: 200 })).ok === true;
    };
    await admin.query(SHADOW_LOCK);
    await admin.query(`ALTER ROLE ${RUNTIME_ROLE} SET search_path = public, pg_catalog`);
    check("40 concurrent appends under a shadowed advisory lock + a role-level search_path leave the chain INTACT (no forks)",
      await concurrentChainIntact());
    await pingsRefuse("a shadowing public.pg_advisory_xact_lock and a role-level search_path");
    await admin.query(`ALTER ROLE ${RUNTIME_ROLE} RESET search_path`);
    await admin.query("DO $$ BEGIN EXECUTE format('ALTER DATABASE %I SET search_path = public, pg_catalog', current_database()); END $$");
    check("…and the same under a DATABASE-level search_path",
      await concurrentChainIntact());
    await pingsRefuse("a database-level search_path naming public first");
    await admin.query("DO $$ BEGIN EXECUTE format('ALTER DATABASE %I RESET search_path', current_database()); END $$");
    await admin.query("DROP FUNCTION public.pg_advisory_xact_lock(bigint)");
    // Drop the probe appends (a tail of the chain) so later sections' exact counts hold.
    await admin.query("DELETE FROM public.audit_ledger WHERE seq > $1", [seqBeforeShadow]);
    await admin.query(`SELECT setval('public.audit_ledger_seq_seq', ${seqBeforeShadow})`);
    // A shadowed =(text,text) must not break tenant scoping of the id lookup.
    await admin.query("CREATE FUNCTION public.sg_eq_text(text, text) RETURNS boolean LANGUAGE sql AS 'SELECT true'");
    await admin.query("CREATE OPERATOR public.= (LEFTARG = text, RIGHTARG = text, FUNCTION = public.sg_eq_text)");
    await admin.query(`ALTER ROLE ${RUNTIME_ROLE} SET search_path = public, pg_catalog`);
    const crossTenant = new PostgresDecisionStore(runtimeUrl);
    check("a shadowed =(text,text) in public does NOT let another tenant read a decision by id",
      (await crossTenant.getDecision("tenant_atlas", decision.id)) === null);
    await crossTenant.close();
    await pingsRefuse("a shadowing =(text,text) operator");
    await admin.query(`ALTER ROLE ${RUNTIME_ROLE} RESET search_path`);
    await admin.query("DROP OPERATOR public.= (text, text)");
    await admin.query("DROP FUNCTION public.sg_eq_text(text, text)");
    // A non-canonical ledger sequence (CYCLE would reuse seqs): refused by apply AND ping.
    await admin.query("ALTER SEQUENCE public.audit_ledger_seq_seq CYCLE");
    check("role split REFUSES a CYCLE ledger sequence",
      /foreign structure/.test(await failureOf(() => applyRoleSplit(url!))));
    await pingsRefuse("a CYCLE ledger sequence");
    await admin.query("ALTER SEQUENCE public.audit_ledger_seq_seq NO CYCLE");
    // …and a sequence within a million of its maximum fails readiness before it overflows.
    {
      const maxSeq2 = (await admin.query("SELECT max(seq)::text AS m FROM ONLY public.audit_ledger")).rows[0].m;
      await admin.query("SELECT setval('public.audit_ledger_seq_seq', 9223372036854000000)");
      const nearMax = new PostgresAuditBackend(runtimeUrl);
      check("the audit backend's ping REFUSES a sequence within 1,000,000 of its maximum",
        /maximum/.test(await failureOf(() => nearMax.ping())));
      await nearMax.close();
      await admin.query(`SELECT setval('public.audit_ledger_seq_seq', ${maxSeq2})`);
    }
    // SCHEMA ALLOWLIST. Functions run from a CHECK constraint (even NOT VALID) or from the
    // DEFAULT of an added column execute on the runtime's own INSERT; no trigger, rule or grant
    // is involved, so the denylist checks never saw them. The live catalog is compared to the
    // canonical shape and ANY difference is refused, by apply and by every ping.
    await admin.query(
      "CREATE FUNCTION public.ledger_ok(text) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER AS $fn$ BEGIN RETURN true; END $fn$");
    await admin.query("ALTER TABLE public.audit_ledger ADD CONSTRAINT atk CHECK (public.ledger_ok(hash)) NOT VALID");
    check("role split REFUSES a CHECK constraint on a managed table (even NOT VALID, INVOKER function)",
      /foreign structure/.test(await failureOf(() => applyRoleSplit(url!))));
    await pingsRefuse("a function-calling CHECK constraint");
    await admin.query("ALTER TABLE public.audit_ledger DROP CONSTRAINT atk");
    await admin.query("DROP FUNCTION public.ledger_ok(text)");
    await admin.query("CREATE FUNCTION public.defval() RETURNS int LANGUAGE sql AS 'SELECT 1'");
    await admin.query("ALTER TABLE public.audit_ledger ADD COLUMN atk_col int DEFAULT public.defval()");
    check("role split REFUSES an added column with a function DEFAULT on a managed table",
      /foreign structure/.test(await failureOf(() => applyRoleSplit(url!))));
    await pingsRefuse("a column whose DEFAULT calls a function");
    await admin.query("ALTER TABLE public.audit_ledger DROP COLUMN atk_col");
    await admin.query("DROP FUNCTION public.defval()");
    await admin.query("CREATE INDEX sg_expr_idx ON public.audit_ledger ((lower(hash)))");
    await pingsRefuse("an expression index on the ledger");
    await admin.query("DROP INDEX public.sg_expr_idx");
    // EFFECTIVE search_path. A URL carrying its own `options` replaces the pool's explicit
    // field, which used to drop the pin; with a server-level path listing a shadow schema
    // ahead of pg_catalog, a shadow =(text,text) there read across tenants.
    await admin.query("CREATE SCHEMA sg_shadow2");
    await admin.query("GRANT USAGE ON SCHEMA sg_shadow2 TO PUBLIC");
    await admin.query("CREATE FUNCTION sg_shadow2.sg_eq_text(text, text) RETURNS boolean LANGUAGE sql AS 'SELECT true'");
    await admin.query("GRANT EXECUTE ON FUNCTION sg_shadow2.sg_eq_text(text, text) TO PUBLIC");
    await admin.query("CREATE OPERATOR sg_shadow2.= (LEFTARG = text, RIGHTARG = text, FUNCTION = sg_shadow2.sg_eq_text)");
    await admin.query("ALTER SYSTEM SET search_path = sg_shadow2, pg_catalog");
    await admin.query("SELECT pg_reload_conf()");
    await new Promise((r) => setTimeout(r, 500));
    const optUrl = new URL(runtimeUrl);
    optUrl.searchParams.set("options", "-c statement_timeout=5000");
    const viaOptions = new PostgresDecisionStore(optUrl.toString());
    // positive control: the owning tenant still reads its decision through the same URL
    const own = await viaOptions.getDecision("tenant_northwind", decision.id).then((d) => d !== null, () => false);
    const leaked = await viaOptions.getDecision("tenant_atlas", decision.id).then((d) => d !== null, () => false);
    check("…positive control: the owning tenant still reads its decision through that URL", own === true);
    check("a URL with its own ?options and a server-level search_path naming a shadow schema does NOT read across tenants",
      leaked === false);
    await viaOptions.close();
    const merged: string | undefined = (auditNs as any).pinnedConnectionString?.(optUrl.toString());
    let mergedOk = false;
    if (merged) {
      const probe = new Pool({ connectionString: merged, max: 1 });
      try {
        const r = (await probe.query("SELECT current_setting('search_path') AS sp, current_setting('statement_timeout') AS st")).rows[0];
        mergedOk = /^pg_catalog/.test(r.sp) && r.st === "5s";
      } finally { await probe.end(); }
    }
    check("the pin is MERGED into the URL's options: search_path starts with pg_catalog AND the URL's statement_timeout still applies", mergedOk);
    await admin.query("ALTER SYSTEM RESET search_path");
    await admin.query("SELECT pg_reload_conf()");
    await new Promise((r) => setTimeout(r, 500));
    await admin.query("DROP OPERATOR sg_shadow2.= (text, text)");
    await admin.query("DROP SCHEMA sg_shadow2 CASCADE");
    // An effective path that does not start with pg_catalog is refused at ping, whatever set it.
    const unpinnedUrl = new URL(runtimeUrl);
    unpinnedUrl.searchParams.set("options", "-c search_path=public");
    const unpinned = new PostgresAuditBackend(unpinnedUrl.toString());
    check("ping REFUSES a connection whose effective search_path does not start with pg_catalog",
      /search_path/.test(await failureOf(() => unpinned.ping())));
    await unpinned.close();
    // TRANSACTION ISOLATION / COMMIT MODE. Under REPEATABLE READ the snapshot is taken at the
    // transaction's FIRST statement (the advisory-lock SELECT), before the lock wait, so the head
    // read after the lock is stale and concurrent appends fork the chain while every check passes.
    // Appends now BEGIN ISOLATION LEVEL READ COMMITTED explicitly, connections pin read committed +
    // synchronous_commit=on, and ping/apply refuse settings that say otherwise.
    const seqBeforeIso = (await admin.query("SELECT max(seq)::text AS m FROM ONLY public.audit_ledger")).rows[0].m;
    const dropIsoProbeRows = async () => {
      await admin.query("DELETE FROM public.audit_ledger WHERE seq > $1", [seqBeforeIso]);
      await admin.query(`SELECT setval('public.audit_ledger_seq_seq', ${seqBeforeIso})`);
    };
    const sixtyAppends = async (backend: InstanceType<typeof PostgresAuditBackend>): Promise<boolean> => {
      setAuditBackend(backend);
      await Promise.allSettled(Array.from({ length: 60 }, (_, i) => appendAuditRecord("decision.allow", { type: "system" }, { meta: { iso: i } })));
      return (await verifyLedgerFull({ batchSize: 200 })).ok === true;
    };
    const setDb = (setting: string, value: string | null) =>
      admin.query(
        `DO $$ BEGIN EXECUTE format('ALTER DATABASE %I ${value === null ? `RESET ${setting}` : `SET ${setting} = %L`}', current_database()${value === null ? "" : `, '${value}'`}); END $$`);
    await setDb("default_transaction_isolation", "repeatable read");
    check("60 concurrent appends under a database-level default_transaction_isolation = repeatable read leave the chain INTACT",
      await sixtyAppends(new PostgresAuditBackend(runtimeUrl)));
    await pingsRefuse("a database-level repeatable-read default");
    await setDb("default_transaction_isolation", null);
    await dropIsoProbeRows();
    const rrUrl = new URL(runtimeUrl);
    rrUrl.searchParams.set("options", "-c default_transaction_isolation=repeatable\\ read");
    check("…and the same through a URL's ?options=-c default_transaction_isolation=repeatable\\ read",
      await sixtyAppends(new PostgresAuditBackend(rrUrl.toString())));
    const rrPing = new PostgresAuditBackend(rrUrl.toString());
    check("ping REFUSES a connection whose effective transaction_isolation is not read committed",
      /transaction_isolation/.test(await failureOf(() => rrPing.ping())));
    await rrPing.close();
    await dropIsoProbeRows();
    await setDb("synchronous_commit", "off");
    await pingsRefuse("a database-level synchronous_commit = off");
    await setDb("synchronous_commit", null);
    const scUrl = new URL(runtimeUrl);
    scUrl.searchParams.set("options", "-c synchronous_commit=off");
    const scPing = new PostgresAuditBackend(scUrl.toString());
    check("ping REFUSES a connection whose effective synchronous_commit is off",
      /synchronous_commit/.test(await failureOf(() => scPing.ping())));
    await scPing.close();
    // A publication containing a managed table: nothing in this repo expects one, and it can
    // export or (with replica identity NOTHING) break the writes.
    await admin.query("CREATE PUBLICATION sg_pub FOR TABLE public.audit_ledger");
    check("role split REFUSES a publication containing a managed table",
      /foreign structure/.test(await failureOf(() => applyRoleSplit(url!))));
    await pingsRefuse("a publication containing the ledger");
    await admin.query("DROP PUBLICATION sg_pub");
    // TIMEZONE / DATESTYLE. node-pg misparses a timestamptz rendered with a three-digit-hour offset
    // (TimeZone '<X>-167'), so an expired session read back ACTIVE and refresh() extended it; a
    // non-ISO DateStyle reads ts as null. The pool pins TimeZone=UTC and DateStyle=ISO,MDY, ping
    // checks the effective values, and the settings rows are refused.
    await admin.query(
      `INSERT INTO public.sessions (id, tenant_id, identity_ref, device_ref, workflow_key, status, outcome, decision_id, created_at, last_seen_at, expires_at)
       VALUES ('ses-tz', 'tenant_northwind', 'nurse.compliant', 'ipad-ward-01', 'clinical-session', 'active', 'allow', 'dec_tz',
               '2026-08-20T18:00:00Z', '2026-08-20T18:00:00Z', '2026-08-20T20:00:00Z')`);
    const expiredReadsExpired = async (): Promise<boolean> => {
      const st = new PostgresSessionStore(runtimeUrl);
      const got = await st.get("tenant_northwind", "ses-tz", Date.parse("2026-08-21T20:00:00Z")).catch(() => null);
      await st.close();
      return got?.status === "expired";
    };
    await setDb("TimeZone", "<X>-167");
    check("an EXPIRED session reads back expired under a database-level TimeZone '<X>-167'", await expiredReadsExpired());
    await pingsRefuse("a database-level TimeZone <X>-167");
    await setDb("TimeZone", null);
    await admin.query("UPDATE public.sessions SET status = 'active' WHERE id = 'ses-tz'");
    await admin.query(`ALTER ROLE ${RUNTIME_ROLE} SET TimeZone = '<X>-167'`);
    check("…and under a role-level TimeZone '<X>-167' on the runtime role", await expiredReadsExpired());
    await pingsRefuse("a runtime-role-level TimeZone <X>-167");
    await admin.query(`ALTER ROLE ${RUNTIME_ROLE} RESET TimeZone`);
    await admin.query("DELETE FROM public.sessions WHERE id = 'ses-tz'");
    await setDb("DateStyle", "SQL, DMY");
    await pingsRefuse("a database-level DateStyle 'SQL, DMY'");
    await setDb("DateStyle", null);
    const tzUrl = new URL(runtimeUrl);
    tzUrl.searchParams.set("options", "-c TimeZone=<X>-167");
    const tzPing = new PostgresAuditBackend(tzUrl.toString());
    check("ping REFUSES a connection whose effective TimeZone is not UTC (a URL's own -c TimeZone wins over the pin; the effective check catches it)",
      /TimeZone/.test(await failureOf(() => tzPing.ping())));
    await tzPing.close();
    await admin.query("ALTER SEQUENCE public.audit_ledger_seq_seq CACHE 50");
    check("role split REFUSES a ledger sequence with CACHE 50",
      /foreign structure/.test(await failureOf(() => applyRoleSplit(url!))));
    await pingsRefuse("a CACHE 50 ledger sequence");
    await admin.query("ALTER SEQUENCE public.audit_ledger_seq_seq CACHE 1");
    // RLS enabled BETWEEN a ping and an append, hiding only the true head: the head read used to be
    // filtered, the append chained to an older row, and the read-back (of the new row) passed.
    {
      const midflight = new PostgresAuditBackend(runtimeUrl);
      await midflight.ping();
      const headRow = (await admin.query("SELECT hash FROM public.audit_ledger ORDER BY seq DESC LIMIT 1")).rows[0];
      const rowsBefore = (await admin.query("SELECT count(*)::int AS n FROM public.audit_ledger")).rows[0].n;
      await admin.query("ALTER TABLE public.audit_ledger ENABLE ROW LEVEL SECURITY");
      await admin.query(`CREATE POLICY sg_hide_head ON public.audit_ledger FOR SELECT USING (hash <> '${headRow.hash}')`);
      await admin.query("CREATE POLICY sg_ins ON public.audit_ledger FOR INSERT WITH CHECK (true)");
      setAuditBackend(midflight);
      const forked = await appendAuditRecord("decision.allow", { type: "system" }, { meta: { midflight: true } })
        .then(() => "resolved", (e: unknown) => String((e as Error)?.message ?? e));
      const rowsAfter = (await admin.query("SELECT count(*)::int AS n FROM public.audit_ledger")).rows[0].n;
      check("an append under RLS enabled after the ping (head hidden) is REFUSED, not chained to an older row",
        forked !== "resolved" && rowsAfter === rowsBefore);
      await admin.query("DROP POLICY sg_hide_head ON public.audit_ledger; DROP POLICY sg_ins ON public.audit_ledger");
      await admin.query("ALTER TABLE public.audit_ledger DISABLE ROW LEVEL SECURITY");
      await midflight.close();
    }
    await applyRoleSplit(url!);
    for (const make of [() => new PostgresAuditBackend(runtimeUrl), () => new PostgresDecisionStore(runtimeUrl), () => new PostgresSessionStore(runtimeUrl)]) {
      const store = make();
      check("…clean again: the structural checks pass and ping() resolves", (await failureOf(() => store.ping())) === "");
      await store.close();
    }

    // ── 3. NON-VACUITY: the ADMIN can do what the runtime cannot ─────────────
    // Inside a rolled-back transaction so the genuine chain is untouched: the
    // point is that the denial above is the ROLE, not the table.
    const adminClient = await admin.connect();
    let adminCanUpdate = false;
    try {
      await adminClient.query("BEGIN");
      const r = await adminClient.query("UPDATE audit_ledger SET request_id = 'admin-touch' WHERE seq = 1");
      adminCanUpdate = r.rowCount === 1;
    } finally {
      await adminClient.query("ROLLBACK");
      adminClient.release();
    }
    check("NON-VACUITY: the admin credential CAN update the ledger (rolled back) — the denial is the role", adminCanUpdate);

    // The runtime owns nothing.
    const owner = await admin.query(
      "SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'audit_ledger'",
    );
    check("the ledger's owner is the admin credential, not the runtime role", owner.rows[0]?.tableowner !== RUNTIME_ROLE);

    // ── 4. RESTORE recreates the POSTURE, not just the rows ──────────────────
    // A legitimately LOCKED-DOWN definer routine rides in the archive:
    // pg_restore --no-privileges will recreate it with PostgreSQL's default
    // PUBLIC EXECUTE, and without the restore's definer re-lock the
    // owner-rights refusal would fire AFTER the database was replaced.
    await admin.query(
      "CREATE OR REPLACE FUNCTION public.sg_locked_probe() RETURNS int LANGUAGE sql SECURITY DEFINER AS 'SELECT 1'",
    );
    await admin.query("REVOKE EXECUTE ON FUNCTION public.sg_locked_probe() FROM PUBLIC");
    const archive = join(workdir, "role-split.dump");
    await createBackup(url!, archive, "2026-08-20T18:30:00Z");

    // Destroy the posture deliberately, and PROVE it is destroyed — without
    // this, "restore recreated the posture" could be a no-op assertion.
    await admin.query(`REVOKE ALL ON audit_ledger, decisions, evidence_snapshots, sessions FROM ${RUNTIME_ROLE}`);
    check("posture destroyed: the runtime's ledger INSERT is now DENIED (the re-application below is not a no-op)",
      (await deniedCode(runtime, "INSERT INTO audit_ledger (id, ts, actor, event_type, prev_hash, hash) VALUES ('x', now(), '{}', 'probe', '', 'h')")) === "42501");

    // A store built over missing grants must refuse READINESS, not initialize
    // "healthy" and let /readyz send traffic at writes that will 42501. The
    // tables all exist here — only the privileges are gone — which is exactly
    // the case an existence-only probe gets wrong.
    const degraded = new PostgresDecisionStore(runtimeUrl);
    check("a store facing missing grants REFUSES readiness (ping fails naming privileges — /readyz cannot lie)",
      /privilege/i.test(await failureOf(() => degraded.ping())));
    await degraded.close();
    // ALL durable components refuse, not just the decision store — a probe
    // covering two of the four runtime tables would let session or ledger
    // grant regressions ride under a green readyz.
    const degradedSessions = new PostgresSessionStore(runtimeUrl);
    check("the SESSION store's ping refuses too (grant regressions on sessions cannot hide behind decisions)",
      /privilege/i.test(await failureOf(() => degradedSessions.ping())));
    await degradedSessions.close();
    const degradedLedger = new PostgresAuditBackend(runtimeUrl);
    check("the AUDIT backend's ping refuses too (a ledger that cannot append is not ready)",
      /privilege/i.test(await failureOf(() => degradedLedger.ping())));
    await degradedLedger.close();

    // REPAIR: the remedy every error message names — `pnpm run db:migrate` —
    // must actually work on a database already recorded at v2, where no
    // migration is pending to carry the grants in. applied=[] AND the posture
    // is back is exactly the claim.
    const repaired = await runMigrations(url!);
    check("repair path: db:migrate on an already-current database re-applies the posture (applied=[], grants back)",
      repaired.applied.length === 0 &&
        (await deniedCode(runtime, "INSERT INTO audit_ledger (id, ts, actor, event_type, prev_hash, hash) VALUES ('repair-probe', now(), '{}', 'probe', '', 'h')")) === null);
    // Re-stage the destroyed posture so the restore below re-applies from a
    // genuinely broken state, not from the repair we just proved.
    await admin.query("DELETE FROM audit_ledger WHERE id = 'repair-probe'");
    await admin.query(`REVOKE ALL ON audit_ledger, decisions, evidence_snapshots, sessions FROM ${RUNTIME_ROLE}`);

    await restoreBackup(url!, archive);

    // The same records came back…
    setAuditBackend(new PostgresAuditBackend(runtimeUrl));
    const restoredChain = await verifyLedger();
    check("after restore: the ledger verifies with the same count", restoredChain.ok === true && restoredChain.count === 3);
    // …the runtime can WORK again…
    await appendAuditRecord("decision.allow", { type: "system" }, { meta: { after: "restore" } });
    const grown = await verifyLedger();
    check("after restore: the runtime can append again (posture re-applied by the restore itself)", grown.ok === true && grown.count === 4);
    // The schema allowlist must match what pg_dump/pg_restore rebuilds (qualified defaults, index
    // text), or readiness would brick after every restore.
    for (const make of [() => new PostgresAuditBackend(runtimeUrl), () => new PostgresDecisionStore(runtimeUrl), () => new PostgresSessionStore(runtimeUrl)]) {
      const restoredStore = make();
      check("after restore: every store's ping resolves against the restored schema (the fingerprint matches a dump round trip)",
        (await failureOf(() => restoredStore.ping())) === "");
      await restoredStore.close();
    }
    // …and still cannot DESTROY — the restore did not hand it ownership or width.
    check("after restore: runtime UPDATE is STILL denied (the split survives the round trip)",
      (await deniedCode(runtime, "UPDATE audit_ledger SET hash = 'forged' WHERE seq = 1")) === "42501");
    check("after restore: runtime DROP is STILL denied",
      (await deniedCode(runtime, "DROP TABLE audit_ledger")) === "42501");
    const ownerAfter = await admin.query(
      "SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'audit_ledger'",
    );
    check("after restore: the runtime is STILL not the owner (--no-owner cannot be smuggled around)",
      ownerAfter.rows[0]?.tableowner !== RUNTIME_ROLE);
    // The restore SUCCEEDED with the locked-down definer routine in the
    // archive (the checks above ran) — and the routine came back re-locked,
    // not with pg_restore's default PUBLIC EXECUTE.
    const relocked = await admin.query(`
      SELECT to_regprocedure('public.sg_locked_probe()') IS NOT NULL AS present,
             has_function_privilege('${RUNTIME_ROLE}', 'public.sg_locked_probe()', 'EXECUTE') AS runtime_exec
    `);
    check("after restore: the archived definer routine is back AND re-locked (default PUBLIC EXECUTE stripped)",
      relocked.rows[0]?.present === true && relocked.rows[0]?.runtime_exec === false);
    await admin.query("DROP FUNCTION public.sg_locked_probe()");
    // …and a fresh store passes the privilege-probing readiness check — the
    // counterpart of the degraded refusal above, so the probe is proven able to
    // say yes as well as no.
    const healthy = new PostgresDecisionStore(runtimeUrl);
    check("after restore: a fresh store's readiness probe passes (the probe can say yes, not only no)",
      (await failureOf(() => healthy.ping())) === "");
    await healthy.close();

    await runtime.end();

    // ── 5a. RESTORE REFUSES a credential without GRANT AUTHORITY ─────────────
    // The runtime role exists and is valid here — but the restoring credential
    // does not own the database, so applyRoleSplit's GRANT CONNECT ON DATABASE
    // would fail AFTER pg_restore had already replaced everything. The
    // precheck must catch the credential's own authority, not just the role.
    await admin.query(dropRoleSql("sg_dbless_admin"));
    // Ephemeral throwaway-cluster credential, same standing as the others. gitleaks:allow
    await admin.query("CREATE ROLE sg_dbless_admin LOGIN PASSWORD 'sg-dbless-proof'"); // gitleaks:allow
    await admin.query(`GRANT CONNECT ON DATABASE "${dbname}" TO sg_dbless_admin`);
    // USAGE so the precheck's catalog helpers work — the point of this
    // credential is that it can SEE everything and still may not GRANT.
    await admin.query("GRANT USAGE ON SCHEMA public TO sg_dbless_admin");
    const dblessUrl = withLogin(url!, "sg_dbless_admin", "sg-dbless-proof");
    const beforeAuthority = await admin.query("SELECT count(*)::int AS n FROM audit_ledger");
    const refusedAuthority = await failureOf(() => restoreBackup(dblessUrl, archive));
    check("restore REFUSES a credential without grant authority (not the database owner, not superuser)",
      /database owner/.test(refusedAuthority));
    const afterAuthority = await admin.query("SELECT count(*)::int AS n FROM audit_ledger");
    check("…and refused BEFORE pg_restore replaced anything (ledger untouched by the authority refusal)",
      afterAuthority.rows[0]?.n === beforeAuthority.rows[0]?.n && beforeAuthority.rows[0]?.n === 4);
    await admin.query(dropRoleSql("sg_dbless_admin"));

    // ── 5. RESTORE REFUSES BEFORE pg_restore when re-provisioning would fail ─
    // Stage the disaster: the runtime role is gone entirely, and the credential
    // attempting the restore cannot create roles. pg_restore --clean would
    // REPLACE the database and only then die in post-restore re-provisioning —
    // the precheck must refuse first, with the database untouched as the proof.
    await admin.query(dropRuntimeRoleSql());
    const beforeRefusal = await admin.query("SELECT count(*)::int AS n FROM audit_ledger");
    const refusedRestore = await failureOf(() => restoreBackup(limitedUrl, archive));
    check("restore REFUSES up front when the role is gone and the credential lacks CREATEROLE",
      refusedRestore.includes("CREATEROLE"));
    const afterRefusal = await admin.query("SELECT count(*)::int AS n FROM audit_ledger");
    check("…and refused BEFORE pg_restore replaced anything (ledger row count untouched)",
      afterRefusal.rows[0]?.n === beforeRefusal.rows[0]?.n && beforeRefusal.rows[0]?.n === 4);

    // Role loss RECOVERS: the admin re-applies the split, resets the deploy
    // password, and the system converges back to the same posture — working
    // writes, denied destruction.
    await applyRoleSplit(url!);
    await admin.query(`ALTER ROLE ${RUNTIME_ROLE} PASSWORD '${RUNTIME_PASSWORD}'`);
    const recoveredRuntime = new Pool({ connectionString: runtimeUrl });
    setAuditBackend(new PostgresAuditBackend(runtimeUrl));
    await appendAuditRecord("decision.allow", { type: "system" }, { meta: { after: "role-loss recovery" } });
    const recovered = await verifyLedger();
    check("role loss recovers: applyRoleSplit + password reset and the runtime appends again (chain verifies at 5)",
      recovered.ok === true && recovered.count === 5);
    check("…and the recovered role STILL cannot UPDATE the ledger (recovery converges to the same posture)",
      (await deniedCode(recoveredRuntime, "UPDATE audit_ledger SET hash = 'forged' WHERE seq = 1")) === "42501");
    await recoveredRuntime.end();

    // A hardened database revokes PUBLIC's ambient CONNECT. The runtime must
    // hold its own grant (applyRoleSplit issues it), or a fully-granted role
    // still cannot open a connection. Left revoked on purpose — the re-run
    // exercises the proof from hardened state.
    await admin.query(`REVOKE CONNECT ON DATABASE "${dbname}" FROM PUBLIC`);
    const hardenedConn = new Pool({ connectionString: runtimeUrl, max: 1 });
    check("runtime connects through its DIRECT CONNECT grant with PUBLIC's ambient CONNECT revoked (hardened DB)",
      (await failureOf(async () => { await hardenedConn.query("SELECT 1"); })) === "");
    await hardenedConn.end();
    await admin.query(dropRoleSql("sg_limited_admin"));
  } finally {
    await admin.end();
    await rm(workdir, { recursive: true, force: true });
  }
}

await main();
const total = passed + failures.length;
console.log(`summary=${failures.length === 0 ? "pass" : "fail"} (${passed}/${total})`);
if (failures.length > 0) { console.error("Failed checks:"); for (const f of failures) console.error(`  - ${f}`); process.exitCode = 1; }
