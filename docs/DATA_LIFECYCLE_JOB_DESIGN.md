# Data lifecycle job: design

Status: **a design, not a feature.** Nothing it proposes runs today. No `db:lifecycle-*` command exists, no
schedule is installed, and no SignalGrid route offers retention, erasure or export to a customer. What may be *said*
about retention is decided by [the retention position](DATA_RETENTION_AND_PERSONAL_DATA.md), and this page
does not change it.

Written 2026-12-22, and checked again on 2026-12-29 against mainline `2339e8a8`. Every `file:line` below is
at that commit.

## Why this page exists

The logic is written; only proofs call it. `lib/persistence/src/lifecycle.ts` has `applyRetention` (:141),
`eraseSubject` (:207) and `exportSubject` (:266). Their callers are `scripts/src/data-lifecycle-proof.ts` and
`scripts/src/decision-store-pg-proof.ts`. `package.json:34-39` has commands for backup, migration and ledger
export, and none for the lifecycle. `docs/BUILD_BACKLOG.md:2286` records the gap.

### What was measured for this page

For this design the SQL was run once, by hand, on 2026-12-22, as a superuser on a throwaway PostgreSQL 16
with the real migrations. Since then `scripts/src/decision-store-pg-proof.ts` runs part of it on a real
PostgreSQL 16 in CI (`.github/workflows/review-hub-ci.yml:1794`). It asserts the healthy path, and it prints
the failures it reproduces as `KNOWN GAP`. The last column says which rows that proof repeats. The other rows
were seen only in that run by hand, and no gate holds them.

| Case | Result | Repeated in CI |
| --- | --- | --- |
| Retention, erasure and export, healthy database, superuser credential | Worked. The audit chain verified afterwards | Yes |
| Same job with the `signalgrid_runtime` credential | Refused before deleting anything | No |
| Audit append fails after the deletes | **Rows gone, no audit record.** The rerun recorded zero deletions | Yes, as a known gap |
| Second `DELETE` fails | **Snapshot gone, decision left.** The rerun recorded one decision and zero snapshots | Yes, as a known gap; not the rerun |
| `DATABASE_URL` unset, store given its own connection string | **Rows gone, exit 0, no durable audit record** | No |
| Database closes an idle connection | **The process crashed** on an unhandled error (SQLSTATE `57P01`) | No |
| Erasure for a subject who has a session row | **The session row stayed** | No |

The five bold rows are what the design has to fix.

## 1. Invocation

Four proposed package scripts, in the shape of `scripts/src/export-ledger-cli.ts`: flags only, refuse
rather than guess, no prompts.

```
db:lifecycle-retention  --tenants FILE --policy FILE [--max-decisions N] [--apply]
db:lifecycle-erase      --tenant ID --subject-file FILE --request-id ID [--expect-decisions N --apply]
db:lifecycle-export     --tenant ID --subject-file FILE --out FILE
db:lifecycle-status     --tenants FILE --max-age-hours N
```

**A dry run is the default.** Without `--apply`, retention and erasure only read: they print the counts per
tenant and the cutoff instants, delete nothing and append nothing. A dry run must count request contexts
only on decisions that would survive, because the real run deletes expired decisions first (`lifecycle.ts:150-159`).

| Argument | Rule |
| --- | --- |
| `--tenants` | An explicit list. The job also reports any tenant that has decisions but is not listed, so a forgotten tenant is visible. It never adds one by itself |
| `--policy` | Required, even when every tenant uses the default. A missing or invalid value is refused |
| `--max-decisions` | Refuse, deleting nothing, if a tenant's count is above N. It catches a wrong clock or a wrong window |
| `--expect-decisions` | Required with `--apply` on an erasure: the number the dry run printed. A different number is refused |
| `--subject-file` | The subject is read from a file, never from the command line, where process lists and shell history would keep it |
| `--request-id` | The operator's own reference. Refused if it contains the subject or an `@`, because it is written to a ledger that cannot be edited (`lifecycle.ts:229`) |
| `--out` | Created exclusively and readable by the operator only. An existing file is refused, as in `export-ledger-cli.ts:53-58` |

**The policy file must be refused when it is wrong, not defaulted.** `retentionFor` replaces an invalid
override with the default window (`lifecycle.ts:81-84`). The header calls that shortening (`lifecycle.ts:29`),
but it lengthens the window for any tenant whose intended override was shorter than the default. The command
checks the file first, so that fallback is never reached.

| Exit | Meaning |
| --- | --- |
| 0 | Finished. For a dry run: the counts are complete |
| 1 | Failed, or (status only) a tenant is overdue. Output says which tenants had already committed |
| 2 | Refused before any change: bad arguments, no `DATABASE_URL`, wrong credential, a count guard |
| 3 | Another lifecycle run holds the lock. Nothing changed |

Codes 0, 1 and 2 match the ledger export command (`export-ledger-cli.ts:9-16`). Code 3 is new, so a
scheduler can tell "busy" from "broken".

## 2. Credential

**The admin credential only, for anything that deletes.** `signalgrid_runtime` stays without `DELETE`
(`lib/persistence/src/role-split.ts:16`), and no route may construct the store (`lifecycle.ts:288-293`).

- **Where it comes from.** The operator's secret store, given to the job process as `DATABASE_URL` for that
  run only. This is how migration already takes it (`docs/DEPLOYMENT.md:323`). It is never a flag, is
  never written to a file by the job, and is never added to the API's environment.
- **One connection string, not two.** Today the store takes its own (`lifecycle.ts:305`) while the ledger
  reads `DATABASE_URL` and falls back to memory when it is unset (`lib/audit/src/backend.ts:425-431`). The
  command passes the one value to both and refuses to start without it.
- **Check the credential first.** `assertCanErase` runs only at the first delete (`lifecycle.ts:371`), so a
  dry run with the wrong credential looks healthy. The command checks at the start of every retention and
  erasure run.
- **Not every deployment has split the roles.** The production compose file falls back to the owner URL when
  `DATABASE_URL` is unset (`docs/DEPLOYMENT.md:339-341`). There, the served process *can* delete. The role
  split must be in place before this job is scheduled.
- **The status command does not need it.** It only reads the ledger, which `signalgrid_runtime` may do
  (`role-split.ts:8`). The monitor should not hold a credential that can delete.

**Never logged:** the connection string or any part of it; the subject identifier or a digest of it; decision
ids from an erasure; request context; database error text, which can carry row values. Log the SQLSTATE only,
as the stores already do (`backend.ts:154-158`). Allowed: tenant id, counts, cutoffs, the request id, the
exit code. The `--subject-file` and export file hold personal data, and the operator removes them when the
request closes.

## 3. Schedule

SignalGrid ships the command. The scheduler belongs to whoever runs the database. The job goes where the
decisions are stored, which is the decision plane (`docs/DEPLOYMENT_MODELS.md:106`).

| Model (`docs/DEPLOYMENT_MODELS.md:18-22`) | Who triggers it | Who holds the admin credential |
| --- | --- | --- |
| Hosted | The SignalGrid operator, from the hosting platform's scheduler | The SignalGrid operator |
| Customer's environment | The customer's operator, from their own scheduler | The customer |
| Split (hybrid) | The customer's operator, beside the decision plane | The customer. The control plane never gets it and cannot start a run |

Only retention is scheduled. Erasure and export are run by a person for one request at a time.

**Where it runs.** From a repository checkout, or a separate job image built for this. Not in the API
container: that image holds the built server and not the operator scripts (`docker-compose.migrate.yml:1-5`),
and its credential is the runtime one.

**Two runs at once.** Every run that can delete takes one PostgreSQL advisory lock before its first read and
holds it to the end. It uses the "try" form, so a second run exits 3 at once and does not queue. The key must
differ from the ledger's (`backend.ts:77`) and the migration's (`lib/persistence/src/migrations.ts:30`). The
lock belongs to the database session, so a killed job releases it. For that reason the job connects
directly, not through a transaction-mode connection pooler.

**A missed run.** A job that did not start cannot report itself, so the check sits outside it. Every applied
retention run appends `data.retention.applied`, including one that deleted nothing (`lifecycle.ts:172`).
`db:lifecycle-status` reads the newest *completed* run for each listed tenant and exits 1 if it is older than
the allowed age or does not exist. Because retention works in batches (section 4), the last batch's record must
say the tenant is finished. A run that stopped halfway then reads as missed, not as done. Run it from the monitoring system, not from the scheduler it is checking,
with an allowed age of about twice the interval.

**The clock.** The job reads the time once, at the start, and passes it in, as `lifecycle.ts:139` requires.
It also compares that with the database's clock and refuses if they clearly disagree: a clock set in the
future would make every decision look expired.

## 4. Failure and restart

### What the code does today

- `deleteDecisions` sends two `DELETE` statements (`lifecycle.ts:375` and `:379`) through a pool, with no
  transaction. `BEGIN` does not appear in the file. If the second fails, the evidence snapshots are gone and
  the decisions remain.
- `applyRetention` appends its record (`:172`) after the deletes (`:152`) and the context clearing (`:161`).
  `eraseSubject` does the same (`:223` after `:220`). The append uses a different connection and its own
  transaction (`backend.ts:292-296`). If it fails, the data is gone and the ledger does not say so.
- **Running it again hides the loss.** The rerun finds nothing left and appends a record of zero deletions.
  For an erasure, that is a tombstone saying nothing was removed.
- The pool has no `error` listener (`lifecycle.ts:314`), unlike the ledger's (`backend.ts:154`), so a dropped
  idle connection ends the process at an arbitrary point.
- `findOlderThan` loads every matching decision whole and has no limit (`lifecycle.ts:361-366`), so a first
  run over old data could run out of memory.

### Proposed fix

**The deletes and the audit record commit together or not at all.** One connection, one transaction:

1. Begin at `READ COMMITTED`, with the search path pinned as the ledger does (`backend.ts:296-300`).
2. Select the ids. Delete snapshots, then decisions. For retention, clear old request context.
3. Append the audit record **on the same connection**, then commit.

Step 3 needs a small addition to the audit package: an append that joins a transaction the caller already
opened, using the same lock, head read, insert and read-back as `appendWithChain`. There must be one
implementation, called by both. A second copy of the chaining rules could fork the chain.

The append comes last because it takes the ledger's lock, and every API audit write waits for that lock until
the commit. Retention works in batches of bounded size, each with its own transaction and its own record, so
the wait stays short. An erasure is one transaction, so there is one tombstone with the full count.

**Restart is then simple: run it again.** A failed batch left nothing behind, and a committed batch has its
record. If the connection drops during the commit itself, the outcome is unknown. The operator checks the
ledger for the request id before running an erasure again.

*Considered and not proposed:* writing an "about to delete" record first. It needs no audit change, but it
puts a claim in the ledger that may never come true, and someone has to reconcile the pairs.

### Counterexample tests

Each needs a real database. The first three already have a counterpart in
`scripts/src/decision-store-pg-proof.ts:376-415`, which asserts what the code does wrong today. When the fix
lands those checks turn red, and each is then replaced by the result below. The last three wait for the commands.

| Make this fail | Must hold afterwards | Today |
| --- | --- | --- |
| The second `DELETE` (a trigger that raises) | Snapshots and decisions both still there; no new audit record | Known gap in the proof |
| The audit append | Same | Known gap in the proof |
| Then rerun each one | The record shows the full counts, not zero | Known gap, for the audit append only |
| `DATABASE_URL` unset | Exit 2, nothing deleted | Not written |
| An idle connection is closed | Exit 1 or a clean retry, never an uncaught exception | Not written |
| A second run while one holds the lock | Exit 3, nothing deleted | Not written |

## 5. Operator runbook (draft)

Usable only once the build slices land. Keep the evidence outside the SignalGrid database.

**Before first use:** the role split is applied; a backup exists and `db:verify-backup` passes; the owner
questions in section 7 are answered and the policy file is approved.

### A scheduled retention run

1. Run a dry run. Read the counts, the cutoffs and any unlisted tenants.
2. For the first run on a database, have a second person approve those counts.
3. Run with `--apply` and `--max-decisions` a little above the dry-run figure.
4. Run `db:verify-ledger`, then `db:lifecycle-status`.

*Keep:* the policy file version, both outputs, the exit codes, and the ledger's record count and head hash.

### An erasure request

1. Confirm who the subject is in the customer's identity system. SignalGrid cannot do this.
2. Find the identity id. Decisions are keyed on it, and it is not the reference the host app sends. In the
   seeded fixtures it is built from the tenant and that reference (`lib/signalgrid-core/src/seed.ts:1016`).
   **A wrong id finds nothing and still looks like success**, so a dry-run count of zero is a question to
   answer, not a result.
3. If an access request is also open, export first. Erasure cannot be undone.
4. Run a dry run, then `--apply` with the count it printed.
5. Run another dry run. It must print zero. A decision written during the run would show up here.
6. Tell the requester what was **not** removed (section 6), backups included.
7. Remove the subject file.

*Keep:* the request record, which is the only link between the request id and the person; the receipt; both
dry-run outputs; the ledger verification. Never put the subject in a ticket title or a file name.

### An export request

1. Confirm the subject and find the identity id, as above.
2. Run the export and check that the file says what it leaves out.
3. Send it by the customer's approved channel, then remove the local copy.

*Keep:* the request record, the file's SHA-256, who sent it and when. The export appends nothing to the
ledger, on purpose (`lifecycle.ts:263-264`), so this record is the only evidence that it happened.

### After restoring a backup

A restore brings back everything erased since that backup. Before the API takes traffic, run again every
erasure completed after the backup was taken, using the operator's own request records, then run retention.
The restored ledger cannot give the list: later tombstones are missing from it, and none of them names a
subject.

## 6. Not covered

- **Sessions.** The table holds an identity reference and a device reference
  (`lib/persistence/migrations/002_sessions.sql:14-15`). Neither retention nor erasure touches it, and the
  export's list of what it leaves out does not mention it (`lifecycle.ts:277-281`).
- **The audit ledger.** It is never edited. Its records can name a user as the actor, for example when a security key is
  registered (`lib/webauthn/src/webauthn/server.ts:354-356`), so an erased subject may still appear there. The export text says the ledger does not hold the subject's
  data (`lifecycle.ts:278`); that needs correcting before a customer sees it.
- **Evidence snapshots in the export.** They are deleted with the decision but not exported, and the export
  does not say so. The export also returns seven fields of a decision (`lifecycle.ts:94-102`), not the whole
  stored record.
- **Security-key credentials.** They live in a separate store (`lib/webauthn/src/webauthn/store.ts:2`), which
  this logic does not reach.
- **Backups, log files, and anything already sent to another system.**
- **Part of the SQL in CI.** The rows marked "No" in the first table are not continuously proven.

## 7. Open questions for the owner

Nothing here is decided, and this page recommends no value.

1. **Which figure stands for what?** DR-003 sets an intended default for the *audit ledger*
   (`docs/DECISION_RECORDS.md:106`). The code has different values for *decisions* and *request context*:
   `{ decisionDays: 400, requestContextDays: 30 }` (`lifecycle.ts:64`). They cover different stores, so both
   could stand, but no decision record approves the code's values.
2. **Should the audit ledger ever be trimmed?** DR-003 implies a window. The ledger is append-only, and
   removing its newest records goes undetected (`docs/LEDGER_TRUNCATION_FINDING.md`). This job never trims it.
3. **Should sessions be covered** by retention, erasure and export?
4. **What happens to backups** that still hold an erased subject?
5. **What do we tell a requester about the ledger**, where an actor reference may remain? This needs legal
   advice, not an engineering answer.
6. **May a customer keep data longer than the default, and is there a limit?** The code accepts any whole
   number up to 3650 (`lifecycle.ts:70`).

## 8. Build slices

In order. A slice that touches `lib/audit/` or `lib/persistence/` needs a decision-path review (DR-061).

| # | Slice | Touches | Gate |
| --- | --- | --- | --- |
| 1 | A live-database proof for the lifecycle SQL: the healthy path first, then the counterexamples as known failures | `scripts/src/decision-store-pg-proof.ts` | **Landed**, for the rows marked in the first table |
| 2 | An audit append that joins the caller's transaction, sharing one implementation | `lib/audit/` | a decision-path review (DR-061) |
| 3 | Transactional, batched retention and erasure using slice 2; the pool `error` listener; pinned connection options. Slice 1's counterexamples now pass | `lib/persistence/` | a decision-path review (DR-061) |
| 4 | Correct the export: name sessions and snapshots as left out, and fix the ledger sentence | `lib/persistence/` | a decision-path review (DR-061) |
| 5 | The retention and status commands: dry run, lock, guards, exit codes | `scripts/src/`, `package.json` | After 3 and question 1 |
| 6 | The erasure and export commands | `scripts/src/`, `package.json` | After 3, 4 and questions 3 to 5 |
| 7 | The final runbook, and the scheduler example for each deployment model | `docs/` | After 5 and 6 |
| 8 | A decision record, then the position document's table and any customer wording | `docs/` | the owner decides, last |

Slices 5 and 6 may land with `--apply` refused until slice 3 is on mainline. The backlog row stays open until
slice 7.
