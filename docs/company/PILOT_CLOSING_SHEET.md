# Pilot closing sheet

**DRAFT, not in use: needs the owner's approval before it is shown to a prospect.**

Both sides fill in Part A when a pilot ends, either at the results readout or after the email that ends it early.
Part B is for the owner. **Remove Part B and everything below it before a customer sees this page.** A blank stays
blank until it is true. A filled-in copy holds customer details, so keep it out of this repository, which is public.

## Part A: closing the pilot (both sides)

This is a checklist, not a contract.

### 1. How it ended

| Item | Filled in |
| --- | --- |
| Date the pilot ended | `________` |
| Who ended it | `________` |
| Ran to its planned end, or stopped early | `________` |

You can stop early with one email, and you don't have to give a reason.

### 2. What happens next

Choose one.

| Choice | Your choice | Notes |
| --- | --- | --- |
| Stop here | `________` | `________` |
| Extend the pilot, still in shadow mode | `________` | New end date: `________` |
| Talk about what comes after the pilot | `________` | Who and when: `________` |

Pricing after the pilot is not yet decided, so this page gives no figure.

If you extend the pilot, leave sections 3 and 4 until it ends.

### 3. Turning off access

You remove the access in your own system, so this does not depend on us.

| Step | Who did it | When |
| --- | --- | --- |
| Removed the read-only account, or its permissions, from the device-management source | `________` | `________` |
| Turned off the request in any app of yours that was set up to ask SignalGrid for a decision | `________` | `________` |
| SignalGrid stopped reading your source and removed your credential from its settings | `________` | `________` |

The pilot never writes to your systems, so SignalGrid has left no change in them for you to undo.

### 4. The records

**Settle this section before SignalGrid is stopped.** Where the records are kept depends on how the pilot was set up:

- **With a database,** most records are saved and stay there after SignalGrid stops. Some are held only in memory, and
  those are lost when it stops.
- **Without a database,** the decision records, session records and audit log are held only in memory. The oldest
  decisions and audit entries are dropped when a limit is reached, and the rest are lost when SignalGrid stops.
- **Passkey credentials are kept apart from both.** If a separate store for them (Redis) was set up, they are saved
  there and stopping SignalGrid does not remove them, with or without a database. If not, they are held only in memory
  and are lost when SignalGrid stops.

Set up with a database (yes or no): `________`

Set up with a separate store for passkeys (yes or no): `________`

**What a decision record holds.** A reference for the person and one for the device, the workflow, the time, the
answer and the reasons for it. The evidence behind the answer is saved with it. A person's reference is usually an ID,
but it can be a sign-in name in the form of an email address. If an app sent extra text with a request, that text is in
the record too. Treat the records as personal data.

**What else is recorded.** Session records and an audit log, which can hold the same references. If your staff enrolled
passkeys, each person's passkey credential is recorded too.

| Question | Your answer |
| --- | --- |
| Do you want a copy of the decision records? | `________` |
| What do you need in it, and by when? | `________` |
| Who should receive it? | `________` |
| Where are the records stored now? | `________` |
| Which records are missing, or can't be shown to be complete? | `________` |

We export the decision records to you on request:

- **With a database,** you can get one file with every saved decision and its evidence. Session records, the audit log,
  passkey credentials and the answer to a step-up are not in it. You can check the file without our systems: our
  export tool is public, and its check needs no database. We also give you the file's checksum (SHA-256) separately.
  Compare it with the file to see whether the file has changed since we made it.
- **Without a database,** that file can't be made, so we need to agree on what is copied and when.

**Deletion.** A way to delete stored records is not yet built, with one exception: while SignalGrid runs, we can remove
passkey credentials one at a time, and a mark that each was removed stays in the same store. Records saved in a
database, and passkey credentials saved in the separate store, stay there when the pilot ends. In a database the audit
log is append-only: entries are added to it, and the running service cannot change or remove them. Without a database,
the oldest audit entries are dropped too, and the rest are lost when SignalGrid stops.

### 5. What we learned

- What was useful? `________`
- What was missing? `________`
- What would have to be true for you to use this for real? `________`

### 6. Signed off by

| Side | Name | Date |
| --- | --- | --- |
| Customer | `________` | `________` |
| SignalGrid | `________` | `________` |

---

**Remove everything below this line before a customer sees the page.**

## Part B: for the owner

### 1. Our own steps, in this order

| # | Step | Done (who, when) |
| --- | --- | --- |
| 1 | Before anyone fills in Part A, confirm that `GET /api/readyz` answers 200. With a database, a 503 can mean that the server connects with more rights than it should have. The sentence in Part A, section 4 that the running service cannot change or remove audit entries then does not hold, even though decisions are still answered. Find the cause, but don't restart the server before step 3 is done, because a restart loses what is only in memory. If you can't get a 200 without a restart, take that sentence out of Part A. Without a database, a 200 says nothing about the records | `________` |
| 2 | Check which records are already gone or missing from the API's answers (see below), and write them in Part A, section 4 | `________` |
| 3 | Settle the rest of Part A, section 4. If the customer wants a copy, make it and check it before you stop anything. A stop loses everything that is only in memory (see the table below). With a database, make the copy with the export tool, [`scripts/src/decision-export.ts`](../../scripts/src/decision-export.ts), and verify the file with the same tool before the server stops. Send the customer the SHA-256 that the export prints, separately from the file and its manifest | `________` |
| 4 | Save the answer to `GET /v1/connectors` and the server log. The log is the record of when the source was last read | `________` |
| 5 | Stop the server. Its refresh loop stops with it | `________` |
| 6 | Remove the customer's credential from the settings: `GRAPH_ACCESS_TOKEN`, and `GRAPH_ACCESS_TOKEN_NEXT` if it is set. Do this wherever a copy is kept | `________` |
| 7 | Confirm that reading has stopped (see below) | `________` |

**Where each record is.** "Memory" means that a stop or a restart loses it.

| Record | With a database | Without a database |
| --- | --- | --- |
| Decisions and evidence from every route that decides: `POST /v1/decisions/evaluate`, `POST /v1/authorize`, `POST /v1/sessions/start`, `POST /v1/app-workflows/evaluate` and `POST /v1/app-workflows/complete-step-up` | Saved | Memory, oldest dropped at the limit |
| The answer to a `step_up` | Memory, dropped with its decision | Memory, dropped with its decision |
| Session records | Saved | Memory |
| Audit log | Saved, but `POST /v1/app-workflows/evaluate` writes no entry to it | Memory, oldest dropped at the limit |
| Passkey credentials | In Redis if `REDIS_URL` is set, otherwise memory | In Redis if `REDIS_URL` is set, otherwise memory |

**How to check what is already gone or missing.** A copy can look complete when it is not, because `total` in
`GET /v1/decisions` counts only what that list can see. Make all of these checks before you make the copy:

- **Was the memory full?** Read `metrics.window.capped` in `GET /v1/metrics`. If it is `true`, the server has dropped
  its oldest decisions from memory. Without a database they are gone. With one, the saved decisions are still there,
  but answers to a `step_up` may be gone. A lost answer reads as `null`, the same as one that was never given.
- **Were audit entries dropped?** Read `chain.truncated` in `GET /v1/audit`. Without a database, `true` means that the
  oldest entries are gone, and `chain.evictedCount` says how many.
- **Did the server restart during the pilot?** A restart loses the same things as a stop, and it sets both of those
  values back, so no answer shows it. Check the server log for more than one start. If you can't rule out a restart,
  write that the record can't be shown to be complete.
- **With a database: are there more than 100 decisions?** The list shows only the newest 100, with no way to ask for
  more. The export has no such limit. Compare `recordCount` in its manifest with `total` in `GET /v1/decisions`, and do
  it again just before you stop the server. If `total` is higher, decisions were made after the export: export again, to
  a new file.

**Removing the credential does not stop a server that is running.** It takes the credential once, when it starts.

**How to confirm that reading has stopped.** The proof is that the process is gone. If you must keep it running until
the records are copied, watch `lastSyncAt` in `GET /v1/connectors` for longer than one reading interval
(`SIGNALGRID_ESTATE_REFRESH_SECONDS`). If it does not move, no read has succeeded in that time. Three things can
mislead you:

- **`status` is not a sign.** When a read fails, `status` keeps its last value, so it can still say `healthy`.
- **A still `lastSyncAt` does not mean that the server has stopped trying.** After the customer removes the access,
  the refresh loop keeps sending requests. They may still succeed for a time: we have not tested how soon a token
  that was already issued stops working (section 2, point 5). Each read that fails is in the server log. Until it
  is stopped, the server also keeps answering from the last records it read.
- **Check the connector's mode.** On a live posture connector, a manual sync (`POST /v1/connectors/{id}/sync`) returns
  `connector_unavailable` (HTTP 503), changes no records, `status` or `lastSyncAt`, and adds no sync run. After the read
  at start, only the timed refresh reads the source again. On a fixture connector, a manual sync still reapplies held
  sample records and moves `lastSyncAt`. A server started again without the credential reads this repository's sample
  data instead. `assurance.signalSource` in `GET /v1/context` then says `fixtures`, not `live`.

### 2. Open points

1. **The copy of the records.** [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) promises one on request. With a database, the
   export tool makes it. Two things stay open. The answer to a `step_up` is not in the file, so copy each one from
   `GET /v1/decisions/{id}` while the server runs. And without a database there is no file at all: by hand, each
   decision's evidence has its own route, but the server keeps only a limited number of decisions and drops the oldest.
   What do we offer then?
2. **How long the records are kept.** No retention job runs. DR-003 and the code in `lifecycle.ts` each name a
   different period, and neither is applied. What do we tell a customer who asks?
3. **A customer who insists on deletion.** Code exists that erases one person's decisions, and no route or operator
   command runs it. It does not touch sessions or passkeys, and it adds a line to the audit log instead of removing
   one. A passkey credential has its own route, `POST /v1/step-up/enroll/revoke`, which removes one at a time while the
   server runs and keeps a mark that it was revoked. What do we answer, and who decides?
4. **An extension.** The pilot page offers 30 to 45 days, free. Is an extension also free, and how long can it be?
5. **Access that was already given.** We have not tested how long a Microsoft token that was already issued keeps
   working after the customer removes the permission. Do we test it before we say when access ends?
6. **The older skeleton.** "Data on exit" in [`PILOT_SCOPE_SKELETON.md`](../PILOT_SCOPE_SKELETON.md) contradicts the
   pilot page and this one. Who corrects or retires it?

## Claim trace

| Part | Statement | Source |
| --- | --- | --- |
| Top, A1 | The pilot has a results readout, and one email ends it | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What it costs you" and "What we will never do during the pilot" |
| A2 | Shadow mode; pricing after the pilot "is not yet decided" | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What you get" and "What it costs you", Money |
| A3 | The access is a read-only account on the device-management source | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What it costs you", Access |
| A3 | The customer can remove the access without us | [`PILOT_ACCESS_REQUEST.md`](PILOT_ACCESS_REQUEST.md) § 6, for Microsoft as the source |
| A3 | A decision is made when an app asks for one | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), `POST /v1/decisions/evaluate` |
| A3 | No writes to the customer's systems | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What we will never do during the pilot"; [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `guardReadOnly` |
| A4 | What a decision record holds, extra text included; the evidence is saved with it | [`types.ts`](../../lib/signalgrid-core/src/types.ts), `Decision` (`identityId`, `deviceId`, `workflowId`, `createdAt`, `outcome`, `reasonCodes`, `requestContext`, `evidenceSnapshotId`) |
| A4 | A person's reference can be a sign-in name | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `fetchPosture` (`subjectId`); [`estate.ts`](../../lib/integrations/src/integrations/graph/estate.ts), `externalRef` |
| A4 | References are personal data; sessions and the audit log can hold them | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md) "Per-store inventory" |
| A4, B1 | A passkey credential is recorded per person, in Redis if it is configured and otherwise in memory | [`store.ts`](../../lib/webauthn/src/webauthn/store.ts), `addCredential` and `redisConfigured` |
| A4, B2 | A passkey credential can be removed one at a time, and a mark that it was revoked stays | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), `POST /v1/step-up/enroll/revoke`; [`store.ts`](../../lib/webauthn/src/webauthn/store.ts), `removeCredential` and `REVOKED_PREFIX` |
| A4, B1 | Session records are saved only with a database | [`session-store.ts`](../../lib/persistence/src/session-store.ts), `getSessionStore` |
| A4 | Decision records are exported on request | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What we will never do during the pilot" |
| A4, B1, B2 | With a database, one tool exports every saved decision of one customer with its evidence; the file leaves out the audit log, sessions and anything held only in memory | [`decision-export.ts`](../../scripts/src/decision-export.ts), `exportDecisionTransaction` and `OMITTED` |
| A4, B1 | The check of the file needs no database. It covers the file's SHA-256, the count, each evidence digest and the links between records. A SHA-256 kept apart from the file and its manifest is what protects the answers after the export | [`decision-export.ts`](../../scripts/src/decision-export.ts), `verifyDecisionExport` and `VERIFICATION` |
| A4 | Deletion is "not yet built" | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What we will never do during the pilot" |
| A4 | In a database, the audit log is append-only, and the running service cannot change or remove an entry | [`role-split.ts`](../../lib/persistence/src/role-split.ts), the note on `audit_ledger` |
| B1 | `GET /api/readyz` answers 503 when the database account can change or remove audit entries; without a database it answers 200 without a check of any store | [`backend.ts`](../../lib/audit/src/backend.ts), `ping` and the check for forbidden privileges on `audit_ledger`; [`health.ts`](../../artifacts/api-server/src/routes/health.ts), `GET /readyz` |
| A4, B1 | Without a database, the oldest audit entries are dropped and a stop loses the rest; `chain.truncated` and `chain.evictedCount` show the drop | [`store.ts`](../../lib/signalgrid-core/src/store.ts), `appendAudit` and `auditEviction`; [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), `GET /v1/audit` |
| A4, B1 | Without a database, a stop loses the decisions | [`lifecycle.ts`](../../lib/persistence/src/lifecycle.ts), the note on the in-memory core's decisions; [`DEPLOYMENT.md`](../DEPLOYMENT.md), row `DATABASE_URL` |
| A4, B1, B2 | With a database, the answer to a `step_up` is still held only in memory | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), the note in `GET /v1/decisions/:id` |
| B1, B2 | The memory keeps a limited number of decisions and drops the oldest with their evidence and `step_up` answers; `capped` is then `true` | [`store.ts`](../../lib/signalgrid-core/src/store.ts), `maxDecisionsPerTenant` and `putDecision`; [`metrics.ts`](../../lib/signalgrid-core/src/metrics.ts), `window` |
| B1 | Without a database, `total` counts only the decisions still in memory | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), `GET /v1/decisions` |
| B1 | A restart sets `capped` and `truncated` back to `false` | [`store.ts`](../../lib/signalgrid-core/src/store.ts), `decisionsEvicted` and `auditEvicted`, which are held in memory |
| B1 | The credential is taken once, at start; the refresh loop uses the same connector | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `buildCore` and `EstateRead` |
| B1 | `GRAPH_ACCESS_TOKEN_NEXT` can hold a second credential | [`DEPLOYMENT.md`](../DEPLOYMENT.md), row `GRAPH_ACCESS_TOKEN_NEXT` |
| B1 | A successful read is logged; a failed one is logged as an error, records no sync run, and the last good records still decide | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), the refresh loop |
| B1 | `status` keeps its last value when a source stops answering | [`METRIC_STANDARDS.md`](../METRIC_STANDARDS.md), "What the series hold, and not an outage detector" |
| B1 | A live posture manual sync returns 503 and changes nothing; a fixture manual sync reapplies held records and moves `lastSyncAt` | [`engine.ts`](../../lib/signalgrid-core/src/engine.ts), `syncConnector`; [`connector.ts`](../../lib/signalgrid-core/src/connector.ts), `runFixtureSync` and `runPostureSync` |
| B1 | Without the credential, the connector uses the sample data | [`index.ts`](../../lib/integrations/src/integrations/graph/index.ts), `resolveGraphPostureConnector` |
| B1 | The server says whether its signals are `live` or `fixtures` | [`assurance.ts`](../../artifacts/api-server/src/lib/assurance.ts), `signalSource` |
| B1, B2 | Each decision's evidence has its own route; the list takes no page or limit | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), `/v1/decisions/:id/evidence` and `/v1/decisions` |
| B1 | With a database, the list holds the newest 100 | [`decision-store.ts`](../../lib/persistence/src/decision-store.ts), `listDecisions` |
| B1 | With a database, every route that decides saves the decision and its evidence before it answers | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts): `saveDecision` is called in the evaluate, authorize, session-start, app-workflow evaluate and complete-step-up routes |
| B1 | `POST /v1/app-workflows/evaluate` writes no entry to the saved audit log | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts): that route does not call `audit`, and the evaluate and authorize routes do |
| B2 | No retention job runs; the two periods differ | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md), 2026-09-18 section; [`DECISION_RECORDS.md`](../DECISION_RECORDS.md) DR-003; [`lifecycle.ts`](../../lib/persistence/src/lifecycle.ts), `DEFAULT_RETENTION` |
| B2 | Erasure covers one person's decisions and evidence, no route or command runs it, and it adds a line to the audit log | [`lifecycle.ts`](../../lib/persistence/src/lifecycle.ts), `eraseSubject`; [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md), 2026-09-18 section |
| B2 | The pilot is free and lasts 30 to 45 days | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), title and "What it costs you" |
| B1, B2 | How long an issued token keeps working is untested | [`PILOT_ACCESS_REQUEST.md`](PILOT_ACCESS_REQUEST.md) § 7, point 6 |
| B2 | The skeleton's "Data on exit" contradicts the pilot page | [`PILOT_SCOPE_SKELETON.md`](../PILOT_SCOPE_SKELETON.md) "Exit and rollback"; [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What we will never do during the pilot" |
