# Backup and restore — self-hosted SignalGrid

For an operator running the durable stack (`docker-compose.prod.yml`, Postgres).

## Why this document exists

The audit ledger is a tamper-evident hash chain, and the product's claim about it is
that a decision can be shown to have happened, unaltered. Until this was built, this
repository had **no backup path at all** — `pg_dump` appeared in zero files. An
operator had a ledger they could lose and no way to show a restore of it was the same
ledger.

**A backup nobody has restored is not a backup.** The restore path is the one that is
never exercised until the day it matters, so it is exercised on every pull request:
`proof:backup-restore` seeds a ledger, backs it up, **destroys the schema**, restores,
and re-verifies the chain.

## Take a backup

```bash
DATABASE_URL=postgres://user:pass@host:5432/signalgrid \
  pnpm run db:backup -- /var/backups/signalgrid
```

Writes two files:

| File | What it is |
| --- | --- |
| `signalgrid-<timestamp>.dump` | `pg_dump --format=custom` archive |
| `signalgrid-<timestamp>.dump.manifest.json` | SHA-256, byte count, `pg_dump` version, per-table row counts, and **the audit head hash and record count at dump time** |

**Keep the manifest next to the archive.** A restore refuses an archive it cannot
check, so an archive without its manifest is not restorable by this tool. That is
deliberate: "I could not check it" and "I checked it and it is good" must never produce
the same outcome.

## Check a backup without touching a database

```bash
pnpm run db:verify-backup -- /var/backups/signalgrid/signalgrid-2026-08-08T....dump
```

Recomputes the checksum, lists the archive with `pg_restore --list` (so it needs
`pg_restore` on the path) to refuse the same foreign machinery a restore would, and
prints what the archive contains. Needs no `DATABASE_URL`, so it is safe to run against
an archive on a shelf. **Run this on a schedule** — an
archive that has silently rotted is discovered here, or during the incident.

## Backup every day by itself

[`scripts/pilot/`](../scripts/pilot/backup.sh) has a daily backup for a Linux server with systemd. **It is not switched
on for any customer**, and nothing in this repository switches it on. You do that on the server.

| File | What it does |
| --- | --- |
| [`backup.sh`](../scripts/pilot/backup.sh) | Takes one backup and checks it, with the two commands above. Only if both succeed does it write the time and the archive's name to `last-good-backup.txt` |
| [`signalgrid-backup.service`](../scripts/pilot/signalgrid-backup.service) | Runs `backup.sh` once, as the user `signalgrid`, into `/var/backups/signalgrid` |
| [`signalgrid-backup.timer`](../scripts/pilot/signalgrid-backup.timer) | Starts the service every day at 02:30, server time. If the server was off then, it runs after the next start ([systemd: `Persistent=`](https://www.freedesktop.org/software/systemd/man/latest/systemd.timer.html)) |

### How the backup reaches the database

The backup runs on the server itself, not in a container. It connects to the address in `DATABASE_URL` and to nothing
else.

- **Your own PostgreSQL:** use its normal address, with the admin login.
- **The database in `docker-compose.prod.yml`:** it has no address on the server, because that file opens no port for
  it. The only way in this repository is [`docker-compose.migrate.yml`](../docker-compose.migrate.yml), which opens
  `127.0.0.1:55432`, for programs on the same machine only. The commands are in
  [the deployment guide](DEPLOYMENT.md#schema--migrate-first-then-boot), step 1. After you close the port again, as that
  guide says, every backup fails at step 1.

**Open decision for the database in `docker-compose.prod.yml`.** A daily backup needs that port open every day, and
`docker-compose.migrate.yml` says not to leave it open on a production server. Nothing here opens it for the backup and
closes it again. Until this is decided, take backups of that database by hand: open the port, back up, close it. Each
change stops the database container and creates it again
([Docker: `compose up`](https://docs.docker.com/reference/cli/docker/compose/up/)), so the server can't reach its
database for a moment.

### Switch it on

1. Put the repository in `/opt/signalgrid` and install its packages
   ([setup page](PILOT_SERVER_SETUP.md#before-you-start)).
2. Create the user and the folder for the backups:

   ```bash
   sudo useradd --system --create-home signalgrid
   sudo install -d -m 700 -o signalgrid /var/backups/signalgrid
   ```

3. Check that this user finds the tools where systemd looks for them
   ([systemd: `$PATH`](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)). This must print three
   paths and the pnpm version that `package.json` names:

   ```bash
   cd /opt/signalgrid
   sudo -H -u signalgrid env PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin \
     sh -c 'command -v node && command -v pnpm && command -v pg_dump && pnpm --version'
   ```

   `pg_dump` must not be older than the database: it
   [refuses a newer major version](https://www.postgresql.org/docs/16/app-pgdump.html#PG-DUMP-NOTES).
4. Create the file for the database address, readable only by root. Then write one line into it, `DATABASE_URL=...`, with
   the admin login. The restricted login of [the runtime role](#the-runtime-role) can't take a backup.

   ```bash
   sudo mkdir -p /etc/signalgrid
   sudo touch /etc/signalgrid/backup.env
   sudo chmod 600 /etc/signalgrid/backup.env
   sudoedit /etc/signalgrid/backup.env
   ```

5. Install the two files and take one backup now:

   ```bash
   sudo cp scripts/pilot/signalgrid-backup.service scripts/pilot/signalgrid-backup.timer /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl start signalgrid-backup.service
   ```

6. Check that it worked, as the next section says. Only then switch on the timer:

   ```bash
   sudo systemctl enable --now signalgrid-backup.timer
   ```

### See that it ran

```bash
sudo cat /var/backups/signalgrid/last-good-backup.txt
```

**Go by the date in this file.** It is the time, in UTC, of the last backup that was taken and passed its check. If it is
more than a day old, or if the file is missing, backups are failing. **Nobody is told when that happens**, so a person
has to look.

| Command | What it shows |
| --- | --- |
| `systemctl list-timers signalgrid-backup.timer` | When the timer last started a backup and when it starts the next one ([systemd: `list-timers`](https://www.freedesktop.org/software/systemd/man/latest/systemctl.html)). It does not show that the backup was good |
| `sudo journalctl -u signalgrid-backup.service` | The result of each run: `good`, `FAILED at step ...`, or `refused, no backup was started`, with the reason for a refusal |

`FAILED` does not give the cause, because an error of these tools can contain the database address. To see it, run the
named command by hand ([Take a backup](#take-a-backup)).

A good date does not show that it was the right database. Once, and after every change of the address, check the archive
that the file names:

```bash
cd /opt/signalgrid
sudo -H -u signalgrid pnpm run db:verify-backup -- /var/backups/signalgrid/<name of the archive>
```

It prints how many rows each table has. Zero decisions on a server that has worked for a week means the wrong database.

### Nothing deletes old archives

The daily backup never deletes an archive, so the folder grows until a person clears it. Each run writes the number of
archives and their total size to its log. When you delete one, delete its manifest too, and keep the one that
`last-good-backup.txt` names.

The archives are on the same machine as the database and are not encrypted. Nothing here copies them elsewhere: see
[What this does NOT give you](#what-this-does-not-give-you).

## Restore

```bash
DATABASE_URL=postgres://user:pass@host:5432/signalgrid \
  pnpm run db:restore -- /var/backups/signalgrid/signalgrid-2026-08-08T....dump
```

**This overwrites the database named by `DATABASE_URL`.** Before replacing anything it
verifies the archive and prints what is currently there against what is about to be
installed, so you can stop if the numbers surprise you.

Afterwards it compares the restored audit head against the manifest. If they differ it
**exits non-zero and says so** — the rows restored, but that is not the chain the backup
recorded, and that is a fact you need immediately rather than at the next audit.

**The privilege posture is re-applied, not restored.** `pg_restore` runs with
`--no-owner --no-privileges`, so every table comes back owned by the admin
credential that ran the restore, with every grant stripped — which is the safe
direction (an archive can never smuggle the runtime role into ownership), but on
its own it would silently un-split the database roles. The restore therefore
re-applies the canonical role split as its last step: `signalgrid_runtime` gets
back exactly the statements the stores execute — the ledger `SELECT`+`INSERT`
only (append-only **by privilege**, not just by hash chain) — and still owns
nothing. `proof:db-role-split` exercises this whole round trip in CI: backup,
posture deliberately destroyed, restore, runtime writes again, destructive
statements still denied. See "The runtime role" below.

A matching head hash means the same last record. To establish that every record
between them is intact, verify the whole chain — read-only, paginated, any length:

```bash
DATABASE_URL=... pnpm run db:verify-ledger
```

It recomputes every hash and every link from the first record to the head, in bounded
batches, and exits non-zero at the first break with the exact record index. It never
writes. (`verifyLedgerFull` in `@workspace/audit` is the library form; the capped
`verifyLedger()` still exists for quick checks and now reports `truncated: true`
whenever its 10,000-record cap may have cut the read short — a truncated `ok` is a
statement about a prefix, never about the chain.)

### Try a restore

Use an empty database on a **separate PostgreSQL server**, for example on a test machine. A second database on the
server that holds the live one does not work: the restore refuses it, before it changes anything. A login
belongs to the whole PostgreSQL server, not to one database
([PostgreSQL: database roles](https://www.postgresql.org/docs/16/database-roles.html)). So `signalgrid_runtime` is the
same login in both databases, and it already has rights in the live one. The restore accepts no rights of that login in
another database ([`role-split.ts`](../lib/persistence/src/role-split.ts), `assertRoleSplitProvisionable`).

**Do not follow the advice in that error message on a live server.** It says to remove the rights in the other
database. Here that is the live database, and the server would lose its access to it.

### What the chain cannot see: deletion from the end

**A clean `db:verify-ledger` does not mean no records are missing.** Each record
binds to the one before it, so an *edit* anywhere breaks the chain and is localised
to the exact index. Deleting records from the **end** breaks nothing — every
surviving link still recomputes, and the verifier reports a clean chain over a
ledger whose most recent history has been removed.

This is measured, not theorised. Forty records were seeded into a real Postgres,
the last ten deleted with a plain `DELETE`, and `db:verify-ledger` printed
*"Chain intact — every record from first to head recomputes and links"* and exited
**0**. `proof:audit-ledger-pg` now pins the behaviour as an explicit assertion, so
the day an external anchor or a monotonic counter is added, that assertion fails and
this section gets rewritten deliberately rather than quietly going stale.

The chain cannot detect this because nothing inside it knows how long it is
supposed to be. Only someone outside it does — so say it:

```bash
DATABASE_URL=... pnpm run db:verify-ledger -- --min-records 40000
```

`--min-records N` fails, non-zero, when the ledger holds fewer than `N` records.
Use it wherever a machine reads the exit code — a cron job, a monitoring probe, a
pre-audit check — because until this flag existed those callers could not tell a
verified ledger from a wiped one. Without the flag an empty ledger still prints
*"The ledger is EMPTY. Nothing to verify is not the same as verified history."* and
exits 0, which is correct for a first-run deployment and useless to cron.

The backup manifest is the other half of the answer: it records the audit head hash
**and record count** at dump time, so a restore that comes back short is caught by
`db:restore` comparing against it.

> **DO NOT run `proof:audit-ledger-pg` against a restored database.** An earlier
> revision of this page told you to, and doing so destroys the ledger you just
> restored: the proof's first statement is `DROP TABLE IF EXISTS audit_ledger`
> (`scripts/src/audit-ledger-pg-proof.ts:51`). It is a CI proof that builds and tears
> down its own table on a throwaway database. `db:verify-ledger` is the operator tool.

## Export the chain out of custody

Tamper-evidence checked only by the machine that holds the data is weaker than it
sounds: whoever can rewrite the table can also run that machine's verifier. The
export is the chain **leaving custody** — a file an assessor, a cold-storage vault,
or the owner's laptop can re-verify with no database at all:

```bash
DATABASE_URL=... pnpm run db:export-ledger -- --out ledger.ndjson
pnpm run verify:ledger-export -- ledger.ndjson        # anywhere, no DATABASE_URL
```

The export writes one canonical record per line plus a manifest
(`ledger.ndjson.manifest.json`): record count, head hash, first/last timestamps, and
the SHA-256 of the file bytes. **The manifest is what makes truncation detectable** —
a hash chain alone cannot see records missing from its end, because a shorter chain
is also a valid chain; only the manifest knows how long this one must be. Write the
head hash and file digest down *outside* the exporting machine (or countersign
them): the manifest proves the file, something else must prove the manifest.

Refusals are deliberate, and match `db:verify-ledger`'s posture: no `DATABASE_URL`
(exporting a fresh in-memory void is not an export), a broken chain (an export would
launder the break into archival-looking provenance — investigate first), and an
empty ledger. The offline verifier likewise refuses a missing manifest and an empty
file, and exits non-zero with the exact record index on a break. The round trip —
export, verify offline, byte-flip caught at two layers, truncation caught by the
manifest, mid-file deletion localized — is pinned by `proof:audit-ledger`
(`scripts/src/audit-ledger-proof.ts`), which drives the same code these commands run.

## Export one customer's decisions

The ledger export above covers every tenant and holds no decision records. To give one
customer their own records, use the decision export
([`decision-export.ts`](../scripts/src/decision-export.ts)). It reads the database and
changes nothing in it. Run both commands from the repository root:

```bash
DATABASE_URL=... pnpm --filter @workspace/scripts exec tsx ./src/decision-export.ts export --tenant tenant_SLUG --out /full/path/decisions.ndjson
pnpm --filter @workspace/scripts exec tsx ./src/decision-export.ts verify /full/path/decisions.ndjson   # needs no database
```

- **The tenant.** `SLUG` is the value of `SIGNALGRID_ESTATE_TENANT` on the server
  ([`core.ts`](../artifacts/api-server/src/lib/core.ts), `estateSpecFromEnv`). While the
  server runs, `GET /v1/context` shows the whole id under `tenant.id`
  ([`v1.ts`](../artifacts/api-server/src/routes/v1.ts), `GET /v1/context`).
- **The path.** Use a full path, because the command runs inside `scripts/`. Do not put
  `--` before `export`: the tool refuses it.
- **What you get.** One line for each saved decision of that tenant, with its evidence,
  and a manifest beside it (`decisions.ndjson.manifest.json`) with the record count, the
  first and last times and the file's SHA-256. Only the account that ran the command can
  read the two files. The tool never overwrites a file, and after a refusal it leaves no
  new file behind. A tenant with no saved decisions is refused, so a mistyped id does not
  give you an empty export.
- **What is not in it.** The audit log, sessions, and anything held only in memory, such
  as the answer to a `step_up`. While the server runs, `GET /v1/decisions/{id}` returns
  that answer ([`v1.ts`](../artifacts/api-server/src/routes/v1.ts), the note in
  `GET /v1/decisions/:id`). The memory holds a tenant's newest 5,000 decisions. An older
  decision's answer is dropped and then reads as `null`, the same as one that was never
  given ([`store.ts`](../lib/signalgrid-core/src/store.ts), `maxDecisionsPerTenant` and
  `putDecision`).
- **Treat the file as personal data.** It holds references to people and devices, and
  whatever the host app sent with a request.
- **Write the SHA-256 down somewhere else.** The export prints it. The evidence digests do
  not cover the outcomes ([`evidence.ts`](../lib/signalgrid-core/src/evidence.ts),
  `snapshotDigestBody`, lists what they cover), so after the export only this number
  protects them ([`decision-export.ts`](../scripts/src/decision-export.ts), `VERIFICATION`).

`verify` checks the file against its manifest, and each decision against its evidence. It
does not prove that the database itself was right, and it does not decide anything again.

## Two ledgers, honestly

This repository carries **two audit chains**, and they are not the same thing:

- **`@workspace/audit`** — the durable SHA-256 hash chain this page is about.
  Postgres-backed when `DATABASE_URL` is set, concurrency-safe under an advisory
  lock, backed up and restored by the commands above, verified end to end by
  `db:verify-ledger`. It has **no HTTP route yet**; its consumers are in-process.
- **The core's per-tenant digest chain** (`lib/signalgrid-core`) — what
  `GET /v1/audit` and the console's Audit page actually serve. It lives in process
  memory and **does not survive a restart**. It is the reviewer-facing surface at
  launch, and calling it "durable" was a false claim this repository has corrected.

Bridging the two (anchoring the core chain's digests into the durable ledger) is a
deliberate open decision, not an accident — until it is made, any statement about
"the audit ledger" should say which one it means.

## What the CI proof actually establishes

`proof:backup-restore` runs on every pull request against a real Postgres and
asserts:

- a seeded ledger verifies **before** backup, and the manifest records its true head
- the database is **genuinely destroyed** in between — asserted, not assumed. Without
  that check the "restore" could be a no-op and every other assertion would still pass
- every table returns with the same row count; the head hash is **the same chain**
- the restored chain **verifies end to end**, and is **still appendable** — a restore
  that produces a read-only or broken-sequence ledger has restored rows, not a system
- **a single flipped byte is refused**, and the refusal says *checksum*
- a truncated archive is refused and named as truncated
- an archive with no manifest is refused rather than assumed good
- and a positive control: a good archive is **accepted**, so the verifier cannot pass
  the negative tests by simply refusing everything
- a checksum-valid archive whose table of contents lists a **trigger, rule, policy or
  row-level security on a managed table, or any event trigger**, is refused *before*
  `pg_restore` replaces anything — a sentinel row on the live ledger survives the
  refusal, and nothing leaks into the live database. This reads the objects as `pg_dump`
  labelled them in the archive's table of contents: it defends against a contaminated
  source database, not a hand-crafted archive (the manifest proves integrity, not
  authenticity, so whoever can write the archive can rewrite the manifest and the labels)

## What this does NOT give you

- **No point-in-time recovery.** No WAL archiving, no RPO/RTO claim. This is a full
  logical dump and a full restore, nothing finer. If you need PITR, use your
  provider's or Postgres's own mechanism; this does not replace it.
- **No proof a backup is ever taken.** This proves the mechanism, not its use. A
  schedule is an operator's job, and an unattended `db:backup` that has been failing
  for a month looks exactly like one that has been working.
  [Backup every day by itself](#backup-every-day-by-itself) has a schedule and a date to
  look at, but a person has to switch it on and look.
- **No encryption at rest, and no opinion about where archives live — here is
  one, in operator terms.** `db:backup`'s output is a plain logical dump: it
  contains everything the database contains, in the clear, and nothing in
  this tree encrypts it or ships it anywhere. Neither is a dependency of this
  repo — nothing here requires them, and neither is installed by anything in
  this tree — but both close the gap with tools already built for exactly
  this: `rclone crypt` wraps a destination remote (S3, GCS, a bare disk, an
  SSH host, anything rclone supports) with client-side AES-256-CTR encryption,
  so the archive is encrypted before it leaves the machine that ran the dump
  and the remote never holds a plaintext copy or the key; `rclone hashsum`
  (or the manifest's own SHA-256, already asserted in `db:restore`) re-checks
  the archive after a copy, catching corruption or truncation in transit
  independent of the storage backend. Neither is a compliance claim: `crypt`
  is client-side confidentiality for the blob at rest and in transit, not an
  audited key-management system, and an operator in a regulated vertical
  still needs the human compliance review CLAUDE.md requires before treating
  either as satisfying HIPAA/SOC 2. Treat the archive as you would treat the
  database it came from — a decrypted restore target is exactly as sensitive
  as the running system.
- **No application-version compatibility check.** Restoring an old dump into a newer
  schema is not handled here; migrate after restoring, not before.

## Upgrades

The schema is versioned: `pnpm run db:migrate` applies the append-only migration
list (`lib/persistence/src/migrations.ts`) and records each step in a
`schema_version` table, so a running database can answer which revision it is.
The runner is idempotent (a second run applies nothing), refuses a database whose
recorded version is NEWER than the code driving it (old code must never drive a
newer schema), and is exercised in CI's durable-persistence job on every PR — the
upgrade path is tested continuously, not discovered at the first real upgrade.

The honest procedure is still: take a backup, verify it, run `db:migrate`, deploy,
and keep the archive until you are satisfied. `db:verify-backup` is what makes
"keep the archive" mean something.

## The runtime role

Migration v2 splits the database credentials: the API server should run as
`signalgrid_runtime`, a plain `LOGIN` role that **owns nothing** and holds
exactly the statements the stores execute —

| Table | Grants | Why |
| --- | --- | --- |
| `audit_ledger` | `SELECT`, `INSERT` (+ sequence `USAGE`) | Append-only **by privilege**. The hash chain detects tampering after the fact; the missing `UPDATE`/`DELETE` grant prevents the runtime credential from doing it at all. |
| `decisions`, `evidence_snapshots` | `SELECT`, `INSERT` | **Write-once.** The store writes `INSERT … ON CONFLICT DO NOTHING` and reads the row back: a byte-identical retry is accepted, any other save under an existing id is refused. With no `UPDATE` grant the runtime cannot rewrite a decision or its evidence snapshot in place, and the decision store's readiness probe treats an `UPDATE` grant on either table (direct, via `PUBLIC`, or column-level) as forbidden. A database provisioned before this change keeps its old `UPDATE` grant until `db:migrate` re-applies the split, and `/readyz` reports not ready until it does. |
| `sessions` | `SELECT`, `INSERT`, `UPDATE` | Lifecycle transitions are `UPDATE`s. |

No `DELETE` anywhere, no `TRUNCATE`, no DDL, no `CREATE` on the schema, and no
`TEMP` tables: the role split revokes `TEMPORARY` from `PUBLIC` on the SignalGrid
database (a role that needs temp tables is granted it explicitly). Schema
and admin work (`db:migrate`, `db:backup`/`db:restore`) stays with the admin
credential — a different login entirely.

To wire it up: run `db:migrate` with the admin credential (creates the role and
grants), set a password out of band — the canonical SQL deliberately carries
none — and point the application's `DATABASE_URL` at the runtime login:

```bash
psql "$ADMIN_DATABASE_URL" -c '\password signalgrid_runtime'   # prompts twice; never in argv or history
DATABASE_URL=postgres://signalgrid_runtime:…@host:5432/signalgrid  # the app
```

`\password` hashes the password client-side and sends it inside the session, so
it never appears in shell history, process arguments, or captured deployment
logs — never inline it into an `ALTER ROLE … PASSWORD '…'` command. In the
`DATABASE_URL`, percent-encode any password character that is reserved in URLs
(`@`, `:`, `/`, `#`, `?`, `%`), or the URL parser will split the string in the
wrong place.

The stores' bootstrap DDL degrades honestly under this role: if migrations
already built the schema they proceed; if the schema is missing they refuse with
the exact remedy ("run `db:migrate` with the admin credential") instead of a
bare permission error. And existence is not usability — after the missing-schema
check, each store verifies the exact table privileges its statements need (the
ledger appender additionally checks sequence `USAGE`), and all three durable
components' `ping()` probes re-verify them on every `/readyz`, so it goes unready when the
posture regresses instead of reporting a health the first real write would
disprove. `proof:db-role-split` proves both directions on a real Postgres in
CI — every legitimate runtime write works, every destructive statement is
denied with `insufficient_privilege`, the admin can still do what the runtime
cannot (so the denial is the role, not the table), and a backup → restore round
trip recreates the same posture without ever making the runtime an owner.

**Provisioning is prechecked, fail-closed.** Creating `signalgrid_runtime`
needs cluster-wide `CREATEROLE` (or `SUPERUSER`) — an attribute many
least-privilege migration credentials deliberately lack. Both `db:migrate` and
`db:restore` check this **before doing any work**: if the role is missing and
the credential cannot create it, they refuse with the remedy (`CREATE ROLE
signalgrid_runtime LOGIN;` run by a cluster administrator) instead of dying
mid-migration or — worse — after `pg_restore` has already replaced the
database. The same precheck verifies the caller's own **grant authority**:
`GRANT CONNECT ON DATABASE` needs the database owner or a superuser, so a
credential that owns the tables but not the database is refused up front
rather than after the restore has stripped every privilege. The split also refuses to **adopt** a preexisting `signalgrid_runtime`
that is anything more than a plain LOGIN role: elevated attributes
(`SUPERUSER`, `CREATEROLE`, `BYPASSRLS`, …), `NOLOGIN`, a `CONNECTION LIMIT` below the
runtime's pool budget (three stores × 10 pooled connections), or an expired `VALID UNTIL` (grants would apply and the API still could not
connect — and a deliberate lockout must not be silently re-enabled), ownership
of ANY object here (relations, schemas, the database itself, and non-relation
objects such as functions or types), ownership or grants in ANY OTHER database
on the cluster (`pg_shdepend`, the cluster-wide catalog, is checked —
database-local catalogs cannot see them), grants here outside the canonical
set, reachable owner-rights paths (a `SECURITY DEFINER` routine the runtime
can execute, a writable admin-owned view — both run with their OWNER's
privileges and defeat the table grants; refused rather than silently revoked,
because a `PUBLIC` grant serves other roles too),
or role memberships — all grounds for refusal, because `REVOKE` cannot demote
any of them and the append-only claim would be false. Each refusal names its
one remedy, and a restore runs the same validation BEFORE `pg_restore`. The
grant reset is wider than the role: `PUBLIC`-level grants, column-level ACLs,
and the ledger sequence's ACL are all reset on every apply, every relation
schema-qualified. And `pnpm run db:migrate` doubles as the REPAIR command: on
a database already at the current schema version it re-applies the (idempotent)
split, so a dropped role or revoked grant is fixed by exactly the command the
error messages name.

**The real-Postgres proofs demand a disposable cluster.** Every `proof:*-pg`
and `proof:backup-restore`/`proof:db-role-split` run DROPs the tables it tests,
and the role-split proof re-passwords the cluster-wide `signalgrid_runtime`
role. Setting `DATABASE_URL` is therefore not consent: the proofs refuse
(loudly, exit 1 — never a silent skip) unless `SIGNALGRID_DB_DISPOSABLE=1`
declares the **entire target cluster** — data, schema, and roles; roles are
cluster-wide, so a throwaway *database* on a shared server is not isolation —
safe to destroy. CI's service container sets it; never set it against anything
persistent.
