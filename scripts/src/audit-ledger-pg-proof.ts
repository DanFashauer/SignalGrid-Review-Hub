// Proof: the audit ledger on REAL Postgres (durability + tamper-evidence +
// concurrency). This is the production-persistence proof for @workspace/audit.
//
// It SELF-SKIPS when DATABASE_URL is unset, so the default preflight (which runs
// no external services) passes trivially and stays deterministic. Point it at a
// throwaway Postgres to exercise the durable path:
//
//   DATABASE_URL=postgres://sg@localhost:5433/signalgrid \
//     pnpm --filter @workspace/scripts run proof:audit-ledger-pg
//
// What it proves against a real database:
//   1. DURABILITY   — records written by one backend instance are read back by a
//      SEPARATE instance (survives a "reconnect"), which the in-memory store can't.
//   2. INTEGRITY    — verifyLedger accepts the genuine chain and localizes a
//      tampered row (simulated via a direct UPDATE).
//   3. REDACTION    — a secret in array-valued metadata never lands in the DB.
//   4. CONCURRENCY  — N concurrent appends produce an intact, fork-free chain
//      (the advisory-lock critical section holds).
//   5. TRANSACTIONS — a caller's commit/rollback covers its change and append;
//      joined and ordinary writers serialize, and unsupported callers refuse.

import { spawnSync } from "node:child_process";
import {
  appendAuditRecord,
  getAuditBackend,
  getAuditRecords,
  getAuditRecordsForTenant,
  verifyLedger,
  verifyLedgerFull,
  setAuditBackend,
  PostgresAuditBackend,
  type AuditRecord,
} from "@workspace/audit";
import { requireDisposableCluster } from "./lib/db-guard";

const url = process.env.DATABASE_URL;
if (!url) {
  console.log("Audit-ledger PG proof: SKIPPED (DATABASE_URL unset — in-memory default is covered by proof:audit-ledger).");
  process.exit(0);
}
requireDisposableCluster("Audit-ledger PG proof");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean) => { ok ? (passed += 1) : failures.push(name); };
// A deliberately fake, obviously-not-real value used ONLY to prove it gets
// redacted before it can reach the database. Not a credential. gitleaks:allow
const SECRET = "pg-s3cr3t-never-persisted"; // gitleaks:allow

type RecordBuilder = (prevHash: string) => AuditRecord;

// Reuse appendAuditRecord's normalization, redaction and record construction.
// Capture its callback before starting any concurrent writers; the temporary
// backend stores nothing, and the real append builds against its locked head.
async function transactionBuilder(meta: Record<string, unknown>): Promise<RecordBuilder> {
  const previous = getAuditBackend();
  let captured: RecordBuilder | undefined;
  setAuditBackend({
    appendWithChain: async (build) => {
      captured = build;
      return build("");
    },
    getRecords: async () => [],
  });
  try {
    await appendAuditRecord("admin.access", { type: "system" }, { meta });
  } finally {
    setAuditBackend(previous);
  }
  if (!captured) throw new Error("transaction proof did not capture a record builder");
  return captured;
}

async function main() {
  const pg = await import("pg");
  const Pool = (pg as any).default?.Pool ?? (pg as any).Pool;
  const admin = new Pool({ connectionString: url });
  // Clean slate so counts are deterministic across reruns.
  await admin.query("DROP TABLE IF EXISTS audit_ledger");

  // ── write through backend instance A ──────────────────────────────────────
  setAuditBackend(new PostgresAuditBackend(url!));
  await appendAuditRecord("admin.access", { type: "admin", id: "a1" }, {
    meta: { action: "rotate", headers: [{ authorization: SECRET }], token: SECRET },
  });
  await appendAuditRecord("session.start", { type: "user", id: "u1" }, { meta: { reason: "login" } });
  await appendAuditRecord("decision.allow", { type: "system" }, { meta: { outcome: "allow" } });

  // ── 1. DURABILITY: a SEPARATE instance reads the same chain ────────────────
  const b = new PostgresAuditBackend(url!);
  setAuditBackend(b);
  const reread = await getAuditRecords();
  check("durability: a fresh backend instance reads all 3 persisted records", reread.length === 3);

  // ── 2. INTEGRITY: genuine chain verifies ───────────────────────────────────
  const clean = await verifyLedger();
  check("genuine persisted chain verifies ok", clean.ok === true && clean.count === 3);

  // ── 3. REDACTION: no secret reached the database ───────────────────────────
  const raw = await admin.query("SELECT meta::text AS m FROM audit_ledger");
  const anySecret = raw.rows.some((r: any) => (r.m || "").includes(SECRET));
  check("no secret value is persisted (redacted at any depth, incl. arrays)", !anySecret);

  // ── 4. INTEGRITY: a direct DB tamper is detected at the right row ───────────
  await admin.query(
    "UPDATE audit_ledger SET meta = '{\"action\":\"tampered\"}'::jsonb WHERE seq = (SELECT MIN(seq) FROM audit_ledger)",
  );
  const broken = await verifyLedger();
  check("verifyLedger DETECTS a row mutated directly in the database", broken.ok === false);
  check("tamper is localized to the first record", broken.brokenAtIndex === 0);

  // ── 5. CONCURRENCY: parallel appends keep the chain intact ─────────────────
  await admin.query("TRUNCATE audit_ledger RESTART IDENTITY");
  setAuditBackend(new PostgresAuditBackend(url!));
  const N = 25;
  await Promise.all(
    Array.from({ length: N }, (_, i) =>
      appendAuditRecord("policy.matched", { type: "system" }, { meta: { i } }),
    ),
  );
  const conc = await verifyLedger();
  check(`concurrency: ${N} parallel appends produce an intact, fork-free chain`, conc.ok === true && conc.count === N);

  // ── 6. PAGINATING VERIFIER on the real database ────────────────────────────
  // The capped verifier's false all-clear was worst HERE: only Postgres ledgers
  // ever grow past the cap. Reuse the 25-row chain: paginate in batches of 10,
  // then plant a tamper in the THIRD batch via direct UPDATE (row 21 → global
  // index 20, the first record of batch 3) so detection requires the linking
  // hash to survive the page turn on the SQL OFFSET/LIMIT path specifically.
  const fullClean = await verifyLedgerFull({ batchSize: 10 });
  check("verifyLedgerFull pages the persisted chain end to end (3 batches of 10)",
    fullClean.ok === true && fullClean.count === N && fullClean.batches === 3);

  const cappedHonest = await verifyLedger(10);
  check("the capped verifier over a longer persisted ledger says truncated:true",
    cappedHonest.ok === true && cappedHonest.truncated === true);

  await admin.query(
    "UPDATE audit_ledger SET meta = '{\"i\":999}'::jsonb WHERE seq = (SELECT seq FROM audit_ledger ORDER BY seq ASC OFFSET 20 LIMIT 1)",
  );
  const beyond = await verifyLedgerFull({ batchSize: 10 });
  check("verifyLedgerFull DETECTS a direct-UPDATE tamper planted beyond the first batch", beyond.ok === false);
  check("…localized to the correct global index across SQL pagination", beyond.brokenAtIndex === 20);
  const blindPrefix = await verifyLedger(10);
  check("the capped verifier still passes its clean 10-row prefix over the same tampered ledger",
    blindPrefix.ok === true && blindPrefix.truncated === true);

  // ── END-TRUNCATION: what the chain CANNOT see ────────────────────────────────
  //
  // A hash chain binds each record to the one before it. Delete records from the
  // END and every surviving link still recomputes — so the verifier reports a
  // clean chain over a ledger whose recent history has been removed. Confirmed
  // against a real Postgres before it was written down: 40 records seeded, the
  // last 10 deleted, `db:verify-ledger` printed "Chain intact" and exited 0.
  //
  // Asserted here as a PASSING assertion on purpose. This is a known limit of the
  // construction, not a bug in the verifier, and the only thing worse than the
  // limit is rediscovering it during an incident. Pinning it means that the day
  // someone adds an external anchor or a monotonic counter, THIS assertion fails
  // and the doctrine gets updated deliberately instead of drifting.
  //
  // The operator-facing answer is `db:verify-ledger --min-records N`: the expected
  // count is an assertion the ledger's OWNER makes, because nothing inside the
  // chain can make it.
  await admin.query("DROP TABLE IF EXISTS audit_ledger");
  setAuditBackend(new PostgresAuditBackend(url!));
  for (let i = 0; i < 12; i++) {
    await appendAuditRecord("admin.access", { type: "admin", id: "op" }, { meta: { i } });
  }
  const beforeCut = await verifyLedgerFull({ batchSize: 100 });
  check("truncation setup: 12 records, chain intact", beforeCut.ok === true && beforeCut.count === 12);

  await admin.query("DELETE FROM audit_ledger WHERE seq > (SELECT MIN(seq) + 7 FROM audit_ledger)");
  const afterCut = await verifyLedgerFull({ batchSize: 100 });
  check(
    "KNOWN LIMIT: deleting records from the END leaves the chain verifying CLEAN — " +
      "a hash chain detects edits, not deletions of its own tail",
    afterCut.ok === true && afterCut.count === 8,
  );
  check(
    "…and the head MOVED, so a separately-recorded head or count is what detects it",
    afterCut.headHash !== beforeCut.headHash,
  );

  // ── THE OPERATOR CLI'S EXIT CODES, exercised end to end ──────────────────────
  //
  // Everything above tests the library (`verifyLedgerFull`). The published
  // article reports `db:verify-ledger` OUTPUT AND EXIT CODES, and a regression
  // in the CLI's exit-code wiring would leave every library assertion green
  // while the published table went false. So the CLI itself runs here, as a
  // child process against the same database, and its exit codes are asserted —
  // this is the standing independent recheck DR-005 cites before publication.
  // Exit code AND verdict output are asserted: an exit-code-only check would stay
  // green while the CLI printed a wrong count, a wrong break index, or the wrong
  // verdict sentence — and the published table quotes the CLI's words. Scale here
  // is 8 records where the article ran 40; the STATES match (clean, short-of-floor,
  // tampered) and the verdict lines are the same code paths, which is what the
  // standing-recheck claim in DR-005 is scoped to.
  const cli = (args: string[]) => {
    const r = spawnSync("npx", ["tsx", "./src/verify-ledger-cli.ts", ...args], {
      env: { ...process.env, DATABASE_URL: url },
      encoding: "utf8",
    });
    if (r.error) throw r.error;
    return { status: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
  };
  // State at this point: 8 records, chain intact (the truncation block above).
  const cliClean = cli([]);
  check("CLI: a clean chain exits 0 AND says so with the right count",
    cliClean.status === 0 && cliClean.out.includes("Chain intact") && cliClean.out.includes("records:  8"));
  const cliShort = cli(["--min-records", "12"]);
  check("CLI: --min-records above the count exits 1 and names both numbers — truncation catchable from outside the chain",
    cliShort.status === 1 && cliShort.out.includes("TOO FEW RECORDS: 8 < the 12"));
  await admin.query(
    "UPDATE audit_ledger SET meta = '{\"i\":777}'::jsonb WHERE seq = (SELECT MIN(seq) + 3 FROM audit_ledger)",
  );
  const cliTampered = cli([]);
  check("CLI: a tampered row exits 1 and localizes the break to its exact index",
    cliTampered.status === 1 && cliTampered.out.includes("CHAIN BROKEN at record index 3"));

  await admin.query("DROP TABLE IF EXISTS audit_ledger");
  // ── Tenant scope over the persisted chain (DR-025): the SQL read path ──────
  setAuditBackend(new PostgresAuditBackend(url!));
  await appendAuditRecord("decision.evaluated", { type: "user", id: "n1" }, { tenantId: "t-a", meta: { n: 1 } });
  await appendAuditRecord("decision.evaluated", { type: "user", id: "n2" }, { tenantId: "t-b", meta: { n: 2 } });
  await appendAuditRecord("decision.evaluated", { type: "user", id: "n1" }, { tenantId: "t-a", meta: { n: 3 } });
  await appendAuditRecord("session.start", { type: "system", id: "boot" }, { meta: { n: 4 } }); // pre-column shape: no tenant
  const persistedA = await getAuditRecordsForTenant("t-a", 10, 0);
  check("PG: a tenant's rows come back from SQL in seq order, that tenant only",
    persistedA.length === 2 && persistedA.map((r) => (r.meta as { n: number }).n).join(",") === "1,3" && persistedA.every((r) => r.tenantId === "t-a"));
  check("PG: an unknown tenant reads nothing", (await getAuditRecordsForTenant("t-none", 10, 0)).length === 0);
  const persistedWhole = await verifyLedgerFull({ batchSize: 10 });
  check("PG: the one chain verifies whole with tenanted and untenanted rows side by side (count 4)",
    persistedWhole.ok === true && persistedWhole.count === 4);
  // A row at seq <= 0 sits below the verifier's old cursor start (seq > 0) and was never walked.
  await admin.query(`INSERT INTO public.audit_ledger (seq, id, ts, actor, event_type, prev_hash, hash)
                     VALUES (-5, 'neg-row', now(), '{}'::jsonb, 'decision.evaluated', '', 'forged-hash')`);
  const negWalk = await verifyLedgerFull({ batchSize: 10 });
  check("PG: verifyLedgerFull does NOT report ok when a row sits at seq <= 0", negWalk.ok === false);
  await admin.query("DELETE FROM public.audit_ledger WHERE seq = -5");

  // A table inheriting from the ledger: a planted child row (seq 999999, bogus hash) is read as
  // part of the ledger by any non-ONLY read, so the next append chained to it.
  const realHead = (await admin.query("SELECT hash FROM ONLY public.audit_ledger ORDER BY seq DESC LIMIT 1")).rows[0].hash;
  await admin.query(`
    CREATE TABLE public.rv_child () INHERITS (public.audit_ledger);
    INSERT INTO public.rv_child (seq, id, ts, actor, event_type, prev_hash, hash)
      VALUES (999999, 'planted', now(), '{}'::jsonb, 'decision.evaluated', 'x', 'bogus-planted-hash');
  `);
  await appendAuditRecord("decision.evaluated", { type: "system" }, { meta: { n: 8 } }).catch(() => undefined);
  const chained = (await admin.query("SELECT prev_hash FROM ONLY public.audit_ledger ORDER BY seq DESC LIMIT 1")).rows[0].prev_hash;
  check("PG: an append chains to the ledger's OWN head, never to a row planted in an inheritance child",
    chained !== "bogus-planted-hash");
  await admin.query("DROP TABLE public.rv_child");

  // A forged seq default (negative values sort before the head): the append must refuse, because
  // the returned seq is not greater than the head it chained to.
  await admin.query("ALTER TABLE public.audit_ledger ALTER COLUMN seq SET DEFAULT (-(extract(epoch from clock_timestamp())*1000000))::bigint");
  const negMsg = await appendAuditRecord("decision.evaluated", { type: "system" }, { meta: { n: 9 } })
    .then(() => "resolved", (err: unknown) => String((err as Error)?.message ?? err));
  check("PG: an append that receives a seq NOT GREATER than the head it chained to REJECTS (forked ordering)",
    negMsg !== "resolved" && negMsg.includes("seq"));
  await admin.query("ALTER TABLE public.audit_ledger ALTER COLUMN seq SET DEFAULT nextval('public.audit_ledger_seq_seq'::regclass)");


  await admin.query("UPDATE audit_ledger SET tenant_id = 't-a' WHERE tenant_id = 't-b'");
  const movedRow = await verifyLedgerFull({ batchSize: 10 });
  check("PG: moving a row between tenants by direct UPDATE is DETECTED at that row (tenant is hashed)",
    movedRow.ok === false && movedRow.brokenAtIndex === 1);
  check("PG: …and the moved row now shows in the other tenant's view — the read is honest, the chain is the alarm",
    (await getAuditRecordsForTenant("t-a", 10, 0)).length === 3);

  // ── 6b. A SUPPRESSED INSERT IS NOT AN APPEND ──────────────────────────────
  // A BEFORE INSERT trigger that RETURNs NULL makes the INSERT succeed with ZERO
  // rows written — no error, so appendWithChain used to COMMIT and hand back a
  // record the ledger never stored. SECURITY INVOKER on purpose: suppression
  // needs no owner rights.
  await admin.query(`
    CREATE OR REPLACE FUNCTION public.sg_suppress_probe() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER AS
      $fn$ BEGIN RETURN NULL; END $fn$;
    CREATE TRIGGER sg_suppress_trg BEFORE INSERT ON public.audit_ledger
      FOR EACH ROW EXECUTE FUNCTION public.sg_suppress_probe();
  `);
  const beforeSuppressed = (await getAuditRecords()).length;
  const suppressed = await appendAuditRecord("decision.evaluated", { type: "system" }, { meta: { n: 5 } })
    .then(() => "resolved", (err: unknown) => String((err as Error)?.message ?? err));
  check("PG: an append a trigger SUPPRESSED (RETURN NULL, zero rows) REJECTS instead of reporting an unwritten record",
    suppressed !== "resolved" && suppressed.includes("0 rows"));
  check("PG: …and the ledger count is unchanged", (await getAuditRecords()).length === beforeSuppressed);
  await admin.query("DROP TRIGGER sg_suppress_trg ON public.audit_ledger; DROP FUNCTION public.sg_suppress_probe();");

  // rowCount is not proof of a write: a DO INSTEAD rule reports the rewritten
  // statement's count, and a BEFORE trigger can rewrite NEW. The append reads the
  // row back by id and compares it to what it returned.
  await admin.query(`
    CREATE TABLE public.sg_sink (LIKE public.audit_ledger INCLUDING DEFAULTS);
    CREATE RULE sg_redirect AS ON INSERT TO public.audit_ledger DO INSTEAD
      INSERT INTO public.sg_sink (id, ts, request_id, actor, event_type, target, meta, tenant_id, prev_hash, hash)
      VALUES (NEW.id, NEW.ts, NEW.request_id, NEW.actor, NEW.event_type, NEW.target, NEW.meta, NEW.tenant_id, NEW.prev_hash, NEW.hash);
  `);
  const beforeRule = (await getAuditRecords()).length;
  const redirected = await appendAuditRecord("decision.evaluated", { type: "system" }, { meta: { n: 6 } })
    .then(() => "resolved", (err: unknown) => String((err as Error)?.message ?? err));
  check("PG: an append a DO INSTEAD rule REDIRECTED (rowCount 1, nothing in the ledger) REJECTS",
    redirected !== "resolved");
  check("PG: …and the ledger count is unchanged", (await getAuditRecords()).length === beforeRule);
  await admin.query("DROP RULE sg_redirect ON public.audit_ledger; DROP TABLE public.sg_sink;");
  await admin.query(`
    CREATE OR REPLACE FUNCTION public.sg_rewrite_probe() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER AS
      $fn$ BEGIN NEW.meta := '{"n":999}'::jsonb; RETURN NEW; END $fn$;
    CREATE TRIGGER sg_rewrite_trg BEFORE INSERT ON public.audit_ledger
      FOR EACH ROW EXECUTE FUNCTION public.sg_rewrite_probe();
  `);
  const rewritten = await appendAuditRecord("decision.evaluated", { type: "system" }, { meta: { n: 7 } })
    .then(() => "resolved", (err: unknown) => String((err as Error)?.message ?? err));
  check("PG: an append whose content a BEFORE trigger REWROTE rejects on read-back instead of returning different content",
    rewritten !== "resolved" && rewritten.includes("read-back"));
  check("PG: …and the ledger count is unchanged", (await getAuditRecords()).length === beforeRule);
  await admin.query("DROP TRIGGER sg_rewrite_trg ON public.audit_ledger; DROP FUNCTION public.sg_rewrite_probe();");

  // ── 7. READINESS vs a PRE-v3 SCHEMA ───────────────────────────────────────
  // `CREATE TABLE IF NOT EXISTS` is a no-op against an older shape, so a pre-v3
  // ledger let ping() resolve and /readyz report READY while `GET /v1/audit`
  // (`WHERE tenant_id = $1`) answered 500.
  //
  // A DEDICATED LEAST-PRIVILEGE ROLE, because the POSITIVE control needs one: this
  // proof's DATABASE_URL is a superuser, whose UPDATE/DELETE/TRUNCATE assertPrivileges
  // correctly refuses, so a superuser ping could never resolve and the refusal below
  // would pass against a probe that is simply always red.
  const probePassword = "sg_probe_pw"; // gitleaks:allow — disposable cluster, created and dropped here
  await admin.query(`
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sg_probe') THEN
        EXECUTE 'DROP OWNED BY sg_probe';
        EXECUTE 'DROP ROLE sg_probe';
      END IF;
    END $$;
    CREATE ROLE sg_probe LOGIN PASSWORD '${probePassword}';
    GRANT USAGE ON SCHEMA public TO sg_probe;
    GRANT SELECT, INSERT ON public.audit_ledger TO sg_probe;
    GRANT USAGE ON SEQUENCE public.audit_ledger_seq_seq TO sg_probe;
  `);
  const probeUrl = (() => {
    const u = new URL(url!);
    u.username = "sg_probe";
    u.password = probePassword;
    return u.toString();
  })();

  const readyCurrent = new PostgresAuditBackend(probeUrl);
  const currentOk = await readyCurrent.ping().then(() => true).catch(() => false);
  check("PG readiness: ping() RESOLVES on the CURRENT (v3) schema with a runtime-shaped credential — the probe is not simply always-red",
    currentOk === true);
  await readyCurrent.close?.();

  await admin.query("ALTER TABLE public.audit_ledger DROP COLUMN tenant_id");
  const readyPreV3 = new PostgresAuditBackend(probeUrl);
  const preV3 = await readyPreV3.ping().then(() => "resolved").catch((err: unknown) => String((err as Error)?.message ?? err));
  check("PG readiness: against a PRE-v3 schema (no tenant_id) ping() REFUSES — /readyz cannot be green while /v1/audit 500s",
    preV3 !== "resolved");
  check("PG readiness: …and the refusal names the missing column and the command that fixes it",
    preV3.includes("tenant_id") && preV3.includes("db:migrate"));
  await readyPreV3.close?.();
  await admin.query(`DROP OWNED BY sg_probe; DROP ROLE sg_probe;`);

  // ── #229: undefined fields hash as they are stored; non-finite is refused ──
  await admin.query("DROP TABLE IF EXISTS audit_ledger");
  setAuditBackend(new PostgresAuditBackend(url!));
  await appendAuditRecord("decision.evaluated", { type: "user", id: undefined as unknown as string },
    { meta: { reason: undefined, kept: "x" } });
  const undefPg = await verifyLedgerFull();
  check("#229 PG: append with meta {reason: undefined} and actor.id undefined verifies ok after the jsonb round-trip",
    undefPg.ok === true && undefPg.count === 1);
  const nanRefused = await appendAuditRecord("decision.evaluated", { type: "system" }, { meta: { n: NaN } })
    .then(() => false, () => true);
  check("#229 PG: an append with NaN is refused and nothing is written",
    nanRefused && (await getAuditRecords()).length === 1 && (await verifyLedgerFull()).ok === true);

  // #229 review: sparse arrays and non-string top-level scalars, through jsonb/TEXT.
  // eslint-disable-next-line no-sparse-arrays
  const sparsePg = await appendAuditRecord("decision.evaluated", { type: "system" }, { meta: { a: [, 1], b: new Array(2) } }).then(() => true, () => false);
  check("#229 PG: sparse arrays ([,1], new Array(2)) append ok and verifyLedgerFull is ok", sparsePg && (await verifyLedgerFull()).ok === true);
  const badScalarPg = (o: object) => appendAuditRecord("decision.evaluated", { type: "system" }, o as never).then(() => false, () => true);
  check("#229 PG: tenantId null / requestId 5 are refused and the ledger stays intact",
    (await badScalarPg({ tenantId: null })) && (await badScalarPg({ requestId: 5 })) && (await verifyLedgerFull()).ok === true);

  // ── CALLER-OWNED TRANSACTIONS: synthetic changes and audit stay atomic ─────
  const previousBackend = getAuditBackend();
  const joinedBackend = new PostgresAuditBackend(url!);
  setAuditBackend(joinedBackend);
  // Finish backend initialization before a caller opens its own transaction.
  await getAuditRecords();
  await admin.query("TRUNCATE public.audit_ledger RESTART IDENTITY");
  await admin.query(`
    DROP TABLE IF EXISTS public.sg_transaction_probe;
    CREATE TABLE public.sg_transaction_probe (id TEXT PRIMARY KEY);
    INSERT INTO public.sg_transaction_probe (id)
      VALUES ('commit'), ('rollback'), ('repeatable'), ('serializable');
  `);
  const commitBuild = await transactionBuilder({ scenario: "caller-commit" });
  const rollbackBuild = await transactionBuilder({ scenario: "caller-rollback" });
  const mixedBuilds: RecordBuilder[] = [];
  for (let i = 0; i < 6; i++) mixedBuilds.push(await transactionBuilder({ scenario: "mixed", writer: i * 2 }));
  const missingBuild = await transactionBuilder({ scenario: "missing-transaction" });
  const isolationBuilds = [
    await transactionBuilder({ scenario: "repeatable" }),
    await transactionBuilder({ scenario: "serializable" }),
  ];
  const observed = async (subjectId: string, recordId: string) => (await admin.query(
    `SELECT EXISTS (SELECT 1 FROM public.sg_transaction_probe WHERE id = $1) AS subject_exists,
            EXISTS (SELECT 1 FROM ONLY public.audit_ledger WHERE id = $2) AS record_exists`,
    [subjectId, recordId],
  )).rows[0];
  const caller = await admin.connect();
  try {
    await caller.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    const commitDelete = await caller.query("DELETE FROM public.sg_transaction_probe WHERE id = 'commit'");
    const committed = await joinedBackend.appendInTransaction(caller, commitBuild);
    const pendingCommit = await observed("commit", committed.id);
    check("PG joined: neither the deletion nor append is visible before the caller commits",
      commitDelete.rowCount === 1 && pendingCommit.subject_exists === true && pendingCommit.record_exists === false);
    await caller.query("COMMIT");
    const committedState = await observed("commit", committed.id);
    check("PG joined: the caller's COMMIT persists both the synthetic deletion and its audit record",
      committedState.subject_exists === false && committedState.record_exists === true);
    const committedChain = await verifyLedgerFull({ batchSize: 3 });
    check("PG joined: the committed record verifies in the full ledger",
      committedChain.ok === true && committedChain.count === 1 && committedChain.headHash === committed.hash);

    await caller.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    const rollbackDelete = await caller.query("DELETE FROM public.sg_transaction_probe WHERE id = 'rollback'");
    const rolledBack = await joinedBackend.appendInTransaction(caller, rollbackBuild);
    const pendingRollback = await observed("rollback", rolledBack.id);
    const insideRollback = await caller.query("SELECT 1 FROM ONLY public.audit_ledger WHERE id = $1", [rolledBack.id]);
    check("PG joined: an append leaves the caller's deletion and audit record pending in its transaction",
      rollbackDelete.rowCount === 1 && insideRollback.rowCount === 1 &&
      pendingRollback.subject_exists === true && pendingRollback.record_exists === false);
    await caller.query("ROLLBACK");
    const rolledBackState = await observed("rollback", rolledBack.id);
    check("PG joined: the caller's ROLLBACK restores the synthetic row and removes its audit record",
      rolledBackState.subject_exists === true && rolledBackState.record_exists === false);
    const rolledBackChain = await verifyLedgerFull({ batchSize: 3 });
    check("PG joined: rollback leaves the complete prior ledger unchanged",
      rolledBackChain.ok === true && rolledBackChain.count === 1 && rolledBackChain.headHash === committed.hash);

    await admin.query("TRUNCATE public.audit_ledger RESTART IDENTITY");
    const mixed = await Promise.all(Array.from({ length: 12 }, async (_, i) => {
      if (i % 2 !== 0) {
        return appendAuditRecord("admin.access", { type: "system" }, { meta: { scenario: "mixed", writer: i } });
      }
      const writer = await admin.connect();
      try {
        await writer.query("BEGIN ISOLATION LEVEL READ COMMITTED");
        const record = await joinedBackend.appendInTransaction(writer, mixedBuilds[i / 2]);
        await writer.query("COMMIT");
        return record;
      } catch (err) {
        await writer.query("ROLLBACK");
        throw err;
      } finally {
        writer.release();
      }
    }));
    const mixedChain = await verifyLedgerFull({ batchSize: 3 });
    check("PG joined: 6 caller-owned and 6 ordinary concurrent writers produce one full intact chain",
      mixed.length === 12 && new Set(mixed.map((record) => record.id)).size === 12 &&
      mixedChain.ok === true && mixedChain.count === 12);

    // SET LOCAL alone is insufficient as a transaction probe when the session
    // already has row_security=off. Both session defaults must refuse BEFORE
    // the build callback or any write, even with a fully initialized backend.
    for (const setting of ["on", "off"] as const) {
      const beforeMissing = await verifyLedgerFull({ batchSize: 3 });
      await caller.query(`SET row_security = ${setting}`);
      let built = false;
      const missing = await joinedBackend.appendInTransaction(caller, (prevHash) => {
        built = true;
        return missingBuild(prevHash);
      }).then(() => "resolved", (err: unknown) => String((err as Error)?.message ?? err));
      check(`PG joined: no BEGIN with session row_security=${setting} refuses before building a record`,
        missing.includes("open READ COMMITTED transaction") && !built);
      await caller.query("ROLLBACK");
      await caller.query("RESET row_security");
      const afterMissing = await verifyLedgerFull({ batchSize: 3 });
      check(`PG joined: a missing transaction with row_security=${setting} writes nothing and the whole chain verifies`,
        afterMissing.ok === true && afterMissing.count === beforeMissing.count && afterMissing.headHash === beforeMissing.headHash);
    }

    // Establish the caller's snapshot BEFORE another ordinary writer commits.
    // Refusal alone is not enough: the callback must remain uncalled, and the
    // caller's deletion must stay pending until its own ROLLBACK. Removing the
    // admission guard lets the stale caller build. If it wrongly succeeds,
    // commit that attempt so the full verifier also observes the broken chain.
    const isolations = ["REPEATABLE READ", "SERIALIZABLE"] as const;
    const subjects = ["repeatable", "serializable"] as const;
    for (let i = 0; i < isolations.length; i++) {
      const beforeIsolation = await verifyLedgerFull({ batchSize: 3 });
      await caller.query(`BEGIN ISOLATION LEVEL ${isolations[i]}`);
      await caller.query("SELECT count(*) FROM ONLY public.audit_ledger");
      const outside = await appendAuditRecord("admin.access", { type: "system" }, { meta: { scenario: "outside-snapshot", isolation: isolations[i] } });
      const isolationDelete = await caller.query("DELETE FROM public.sg_transaction_probe WHERE id = $1", [subjects[i]]);
      let built = false;
      const refused = await joinedBackend.appendInTransaction(caller, (prevHash) => {
        built = true;
        return isolationBuilds[i](prevHash);
      }).then(() => "resolved", (err: unknown) => String((err as Error)?.message ?? err));
      check(`PG joined: ${isolations[i]} with a snapshot older than another writer refuses before building`,
        refused.includes("open READ COMMITTED transaction") && !built);
      const pendingDeletion = await caller.query("SELECT 1 FROM public.sg_transaction_probe WHERE id = $1", [subjects[i]]);
      check(`PG joined: ${isolations[i]} refusal leaves rollback to the caller`,
        isolationDelete.rowCount === 1 && pendingDeletion.rowCount === 0);
      await caller.query(refused === "resolved" ? "COMMIT" : "ROLLBACK");
      const afterIsolation = await verifyLedgerFull({ batchSize: 3 });
      const restored = await observed(subjects[i], outside.id);
      check(`PG joined: ${isolations[i]} caller rollback restores its row; only the other writer remains in the full verified chain`,
        restored.subject_exists === true && restored.record_exists === true && afterIsolation.ok === true &&
        afterIsolation.count === beforeIsolation.count + 1 && afterIsolation.headHash === outside.hash);
    }
  } finally {
    await caller.query("ROLLBACK");
    caller.release();
    await admin.query("DROP TABLE IF EXISTS public.sg_transaction_probe");
    setAuditBackend(previousBackend);
    await joinedBackend.close();
  }

  await admin.end();
  await b.close?.();

  const total = passed + failures.length;
  console.log(`Audit-ledger PG proof: ${passed}/${total} assertions passed`);
  if (failures.length) {
    console.error("Failed assertions:");
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log("Durable audit ledger verified on real Postgres — durability, tamper-evidence, redaction, concurrency.");
}

main().catch((err) => { console.error(err); process.exit(1); });
