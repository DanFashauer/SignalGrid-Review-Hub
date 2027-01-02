// Proof: session lifecycle on REAL Postgres (@workspace/persistence).
// SELF-SKIPS without DATABASE_URL. Proves durability across instances plus the
// lifecycle + tenant isolation + concurrency against a live database.
//
//   DATABASE_URL=postgres://sg@localhost:5433/signalgrid \
//     pnpm --filter @workspace/scripts run proof:session-store-pg

import { PostgresSessionStore, setSessionStore, type Session } from "@workspace/persistence";
import { requireDisposableCluster } from "./lib/db-guard";

const url = process.env.DATABASE_URL;
if (!url) {
  console.log("Session-store PG proof: SKIPPED (DATABASE_URL unset).");
  process.exit(0);
}
requireDisposableCluster("Session-store PG proof");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean) => { ok ? (passed += 1) : failures.push(name); };

const T0 = 1_700_000_000_000;
const iso = (ms: number) => new Date(ms).toISOString();
function mk(id: string, tenantId: string, ttlSeconds: number, now = T0): Session {
  return {
    id, tenantId,
    identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session",
    status: "active", outcome: "allow", decisionId: "dec_test",
    createdAt: iso(now), lastSeenAt: iso(now), expiresAt: iso(now + ttlSeconds * 1000),
  };
}

async function main() {
  const pg = await import("pg");
  const Pool = (pg as any).default?.Pool ?? (pg as any).Pool;
  const admin = new Pool({ connectionString: url });
  await admin.query("DROP TABLE IF EXISTS sessions");

  const store = new PostgresSessionStore(url!);
  setSessionStore(store);

  // ── start + get + isolation ─────────────────────────────────────────────────
  await store.start(mk("sess_pg_a", "tenant_northwind", 900));
  check("start + get: active session reads back", (await store.get("tenant_northwind", "sess_pg_a", T0 + 1000))?.status === "active");
  check("tenant isolation: cross-tenant get returns null", (await store.get("tenant_atlas", "sess_pg_a", T0 + 1000)) === null);

  // ── refresh + expiry ────────────────────────────────────────────────────────
  const r = await store.refresh("tenant_northwind", "sess_pg_a", 1800, T0 + 60_000);
  check("refresh extends the persisted TTL", !!r && Date.parse(r.expiresAt) === T0 + 60_000 + 1800 * 1000);
  await store.start(mk("sess_pg_b", "tenant_northwind", 60));
  check("expired session reads as expired (persisted transition)",
    (await store.get("tenant_northwind", "sess_pg_b", T0 + 120_000))?.status === "expired");
  check("refresh of an EXPIRED session returns null on Postgres too (nothing was refreshed)",
    (await store.refresh("tenant_northwind", "sess_pg_b", 900, T0 + 130_000)) === null);

  // ── DURABILITY: a fresh instance reads the same sessions ────────────────────
  const store2 = new PostgresSessionStore(url!);
  check("durability: a fresh instance reads the persisted session", (await store2.get("tenant_northwind", "sess_pg_a", T0 + 61_000))?.status === "active");

  // ── end + isolation ─────────────────────────────────────────────────────────
  check("end marks ended", (await store.end("tenant_northwind", "sess_pg_a"))?.status === "ended");
  check("tenant isolation: cross-tenant end returns null", (await store.end("tenant_atlas", "sess_pg_b")) === null);

  // ── UNKNOWN DURABLE STATUS reads as expired (fail closed) ───────────────────
  // `status` is TEXT NOT NULL with no CHECK, so an out-of-band row can hold any
  // string. Each is inserted raw (the store only ever writes active|expired|ended).
  // Past expiry AND a still-future expiry: an unknown status must read expired
  // either way, and refresh must hand back nothing.
  const planted = async (id: string, status: string, expiresAtMs: number) =>
    admin.query(
      `INSERT INTO sessions (id, tenant_id, identity_ref, device_ref, workflow_key, status, outcome, decision_id, created_at, last_seen_at, expires_at)
       VALUES ($1,'tenant_northwind','nurse.compliant','ipad-ward-01','clinical-session',$2,'allow','dec_test',$3,$3,$4)`,
      [id, status, iso(T0), iso(expiresAtMs)],
    );
  for (const [id, status] of [["sess_pg_zombie", "zombie"], ["sess_pg_valid", "valid"], ["sess_pg_upper", "ACTIVE"], ["sess_pg_empty", ""]] as const) {
    await planted(id, status, T0 + 60_000);
    check(`unknown durable status '${status}' + past expiry reads as expired`,
      (await store.get("tenant_northwind", id, T0 + 120_000))?.status === "expired");
    check(`refresh of unknown durable status '${status}' returns null`,
      (await store.refresh("tenant_northwind", id, 900, T0 + 130_000)) === null);
  }
  await planted("sess_pg_zombie_live", "zombie", T0 + 900_000);
  check("unknown durable status with a FUTURE expiry still reads as expired",
    (await store.get("tenant_northwind", "sess_pg_zombie_live", T0 + 1000))?.status === "expired");
  const stored = await admin.query("SELECT status FROM sessions WHERE id = 'sess_pg_zombie_live'");
  check("the expired transition is persisted over the unknown status", stored.rows[0]?.status === "expired");

  // ── refresh RACING end: the losing refresh reports nothing ───────────────────
  // refresh() reads the row, then UPDATEs. Force end() to commit exactly between
  // the two (deterministic, not timing-dependent). Without `AND status='active'`
  // the UPDATE still matched, and the response echoed an `active` session that
  // had already ended — which the route then audited as a session.refresh.
  await store.start(mk("sess_pg_race", "tenant_northwind", 900));
  const realGet = store.get.bind(store);
  let endedInWindow = false;
  (store as any).get = async (t: string, i: string, n: number) => {
    const s = await realGet(t, i, n);
    if (!endedInWindow && i === "sess_pg_race") {
      endedInWindow = true;
      await store.end(t, i);
    }
    return s;
  };
  const lost = await store.refresh("tenant_northwind", "sess_pg_race", 1800, T0 + 5_000);
  (store as any).get = realGet;
  check("race: end() committed between refresh's read and write", endedInWindow);
  check("race: the losing refresh returns null, never an `active` session", lost === null);
  const raced = await admin.query("SELECT status, expires_at FROM sessions WHERE id = 'sess_pg_race'");
  check("race: the row ends `ended`", raced.rows[0]?.status === "ended");
  check("race: the losing refresh did not move expires_at",
    raced.rows[0] && new Date(raced.rows[0].expires_at).getTime() === T0 + 900 * 1000);

  // ── WHY the session was gated is durable (#156, child of #47) ───────────────
  // reasonCodes and evidenceSnapshotId survive a fresh instance; a row written
  // without them (NULL columns, as every pre-v4 row is) reads back with both
  // fields ABSENT, never as "" or []; an unreadable stored list is reported as
  // absent rather than invented.
  await store.start({ ...mk("sess_pg_why", "tenant_northwind", 900), reasonCodes: ["DEVICE_COMPLIANT", "BADGE_PRESENT"], evidenceSnapshotId: "snap_pg_why" });
  const whyStore = new PostgresSessionStore(url!);
  const why = await whyStore.get("tenant_northwind", "sess_pg_why", T0 + 1000).catch(() => null);
  await whyStore.close?.();
  check("reasonCodes are durable: a fresh instance reads them back exactly (#156)",
    JSON.stringify(why?.reasonCodes) === JSON.stringify(["DEVICE_COMPLIANT", "BADGE_PRESENT"]));
  check("evidenceSnapshotId is durable: a fresh instance reads it back (#156)", why?.evidenceSnapshotId === "snap_pg_why");
  await store.start(mk("sess_pg_old", "tenant_northwind", 900));
  const old = await store.get("tenant_northwind", "sess_pg_old", T0 + 1000);
  check("a session started without them reads back with both fields ABSENT (#156)",
    !!old && !("reasonCodes" in old) && !("evidenceSnapshotId" in old));
  const storedOld = await admin.query("SELECT * FROM sessions WHERE id = 'sess_pg_old'").catch(() => ({ rows: [] as any[] }));
  check("…stored as SQL NULL, not as an empty string or empty list (#156)",
    storedOld.rows[0] !== undefined && storedOld.rows[0].reason_codes === null && storedOld.rows[0].evidence_snapshot_id === null);
  const plantedOk = await admin.query(
    `INSERT INTO sessions (id, tenant_id, identity_ref, device_ref, workflow_key, status, outcome, decision_id, created_at, last_seen_at, expires_at, reason_codes)
     VALUES ('sess_pg_badcodes','tenant_northwind','nurse.compliant','ipad-ward-01','clinical-session','active','allow','dec_test',$1,$1,$2,'{"not":"a list"}'::jsonb)`,
    [iso(T0), iso(T0 + 900_000)],
  ).then(() => true, () => false);
  const bad = plantedOk ? await store.get("tenant_northwind", "sess_pg_badcodes", T0 + 1000) : null;
  check("a stored reason_codes that is not a list of strings reads back ABSENT, not coerced (#156)",
    plantedOk && !!bad && !("reasonCodes" in bad));

  // ── UPGRADE: a pre-v4 sessions table gains the columns; its rows read absent ─
  // The inline bootstrap (admin credential, no migration run) meets a table in
  // the OLD shape: it must add the nullable columns rather than refuse forever,
  // and the old row must read back with the fields absent.
  await admin.query("DROP TABLE IF EXISTS sessions");
  await admin.query(`CREATE TABLE sessions (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, identity_ref TEXT NOT NULL, device_ref TEXT NOT NULL,
    workflow_key TEXT NOT NULL, status TEXT NOT NULL, outcome TEXT NOT NULL, decision_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL, last_seen_at TIMESTAMPTZ NOT NULL, expires_at TIMESTAMPTZ NOT NULL)`);
  await admin.query(
    `INSERT INTO sessions VALUES ('sess_pg_v3','tenant_northwind','nurse.compliant','ipad-ward-01','clinical-session','active','allow','dec_test',$1,$1,$2)`,
    [iso(T0), iso(T0 + 900_000)],
  );
  const upgraded = new PostgresSessionStore(url!);
  const v3 = await upgraded.get("tenant_northwind", "sess_pg_v3", T0 + 1000).catch(() => null);
  check("upgrade: a pre-v4 row reads back active with both fields absent (#156)",
    v3?.status === "active" && !("reasonCodes" in v3) && !("evidenceSnapshotId" in v3));
  await upgraded.start({ ...mk("sess_pg_v4", "tenant_northwind", 900), reasonCodes: ["X"], evidenceSnapshotId: "snap_v4" }).catch(() => {});
  const v4 = await upgraded.get("tenant_northwind", "sess_pg_v4", T0 + 1000).catch(() => null);
  check("upgrade: the upgraded table stores the new fields (#156)",
    JSON.stringify(v4?.reasonCodes) === JSON.stringify(["X"]) && v4?.evidenceSnapshotId === "snap_v4");
  await upgraded.close?.();

  // ── CONCURRENCY: N parallel starts all persist ──────────────────────────────
  await admin.query("TRUNCATE sessions");
  const N = 20;
  await Promise.all(Array.from({ length: N }, (_, i) => store.start(mk(`sess_pg_c_${i}`, "tenant_northwind", 900))));
  const rows = await admin.query("SELECT count(*)::int AS n FROM sessions WHERE tenant_id = 'tenant_northwind'");
  check(`concurrency: ${N} parallel session starts all persist`, rows.rows[0].n === N);

  // Independent pools contend on the same tenant/device, including an empty device.
  const replacement = { ...mk("replace_pg_old", "replace_pg_tenant", 900), deviceRef: "replace-device" };
  await store.start(replacement);
  await store.start({ ...replacement, id: "replace_pg_other_device", deviceRef: "other-device" });
  await store.start({ ...replacement, id: "replace_pg_other_tenant", tenantId: "other-tenant" });
  const replacementNew = { ...replacement, id: "replace_pg_new", identityRef: "next-worker" };
  const endedIds = await store2.start(replacementNew, { replaceActive: true });
  check("PG replacement: reports exactly the ended ID for audit", JSON.stringify(endedIds) === JSON.stringify([replacement.id]));
  const oldRead = await store.get(replacement.tenantId, replacement.id, T0);
  check("PG replacement: allowed start ends prior session", oldRead?.status === "ended");
  check("PG replacement: the old record's other fields stay intact", JSON.stringify(oldRead) === JSON.stringify({ ...replacement, status: "ended" }));
  check("PG replacement: another device stays active", (await store.get(replacement.tenantId, "replace_pg_other_device", T0))?.status === "active");
  check("PG replacement: another tenant stays active", (await store.get("other-tenant", "replace_pg_other_tenant", T0))?.status === "active");
  for (const outcome of ["deny", "restrict", "step_up"] as const) {
    await store.start({ ...replacement, id: `replace_pg_${outcome}`, outcome }, { replaceActive: true });
    check(`PG replacement: ${outcome} leaves prior allow alone`, (await store2.get(replacement.tenantId, replacementNew.id, T0))?.status === "active");
  }
  const retryIds = await store.start(replacement, { replaceActive: true });
  check("PG replacement: a duplicate ID leaves the current session alone", retryIds?.length === 0 && (await store2.get(replacement.tenantId, replacementNew.id, T0))?.status === "active");
  let insertFailed = false;
  try { await store.start({ ...replacement, id: "replace_pg_bad", expiresAt: "invalid" }, { replaceActive: true }); }
  catch { insertFailed = true; }
  check("PG replacement: an unfinished insert ends nothing", insertFailed && (await store2.get(replacement.tenantId, replacementNew.id, T0))?.status === "active");
  await admin.query("ALTER TABLE public.sessions ADD CONSTRAINT replacement_rollback_test CHECK (id <> 'replace_pg_new' OR status = 'active')");
  let updateFailed = false;
  try { await store.start({ ...replacement, id: "replace_pg_rolled_back" }, { replaceActive: true }); }
  catch { updateFailed = true; }
  await admin.query("ALTER TABLE public.sessions DROP CONSTRAINT replacement_rollback_test");
  check("PG replacement: a failed end rolls the new insert back", updateFailed && (await store.get(replacement.tenantId, "replace_pg_rolled_back", T0)) === null && (await store.get(replacement.tenantId, replacementNew.id, T0))?.status === "active");
  const parallel = Array.from({ length: 20 }, (_, i) => ({ ...replacement, id: `replace_pg_parallel_${i}`, deviceRef: "initially-empty-device" }));
  await Promise.all(parallel.map((session, i) => (i % 2 ? store : store2).start(session, { replaceActive: true })));
  const parallelRows = await admin.query("SELECT status FROM ONLY public.sessions WHERE tenant_id = $1 AND device_ref = $2", [replacement.tenantId, "initially-empty-device"]);
  check("PG replacement: independent pools leave one active session", parallelRows.rows.filter((row: any) => row.status === "active").length === 1);
  check("PG replacement: every concurrent record remains", parallelRows.rows.length === parallel.length);

  // ── INHERITANCE: a child row planted AFTER the ping is not part of the store ───
  await admin.query("CREATE TABLE public.rv_schild () INHERITS (public.sessions)");
  await admin.query(
    `INSERT INTO public.rv_schild (id, tenant_id, identity_ref, device_ref, workflow_key, status, outcome, decision_id, created_at, last_seen_at, expires_at)
     VALUES ('sess_planted_child','tenant_northwind','nurse.compliant','ipad-ward-01','clinical-session','active','allow','dec_test',$1,$1,$2)`,
    [iso(T0), iso(T0 + 3_600_000)]);
  check("PG: a session planted in an inheritance child is NOT returned by get/refresh/end (reads and writes are ONLY)",
    (await store.get("tenant_northwind", "sess_planted_child", T0 + 1000)) === null &&
      (await store.refresh("tenant_northwind", "sess_planted_child", 900, T0 + 2000)) === null &&
      (await store.end("tenant_northwind", "sess_planted_child")) === null);
  await admin.query("DROP TABLE public.rv_schild");

  await admin.query("DROP TABLE IF EXISTS sessions");
  await admin.end();
  await store.close?.();
  await store2.close?.();

  const total = passed + failures.length;
  console.log(`Session-store PG proof: ${passed}/${total} assertions passed`);
  if (failures.length) {
    console.error("Failed assertions:");
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log("Durable session lifecycle verified on real Postgres — start/refresh/expire/end, tenant isolation, durability, concurrency.");
}

main().catch((err) => { console.error(err); process.exit(1); });
