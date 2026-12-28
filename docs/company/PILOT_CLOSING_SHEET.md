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

**Settle this section before SignalGrid is stopped.** Some records can be lost when it stops.

**What a decision record holds.** A reference for the person and one for the device, the workflow, the time, the
answer and the reasons for it. The evidence behind the answer is saved with it. A person's reference is usually an ID,
but it can be a sign-in name in the form of an email address. If an app sent extra text with a request, that text is in
the record too. Treat the records as personal data.

**What else is kept.** Session records and an audit log, which can hold the same references. If your staff enrolled
passkeys, each person's passkey credential is kept too.

| Question | Your answer |
| --- | --- |
| Do you want a copy of the decision records? | `________` |
| What do you need in it, and by when? | `________` |
| Who should receive it? | `________` |
| Where are the records stored now? | `________` |
| Which records are missing, or can't be shown to be complete? | `________` |

We export the decision records to you on request. No tool exports the full records with their evidence yet, so
we need to agree on what you get and when.

**Deletion.** A way to delete stored records is not yet built. Ending the pilot does not delete them. The audit log is
append-only: entries are added to it, and the running service cannot change or remove them.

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
| 1 | Check whether decisions are already gone (see below), and write what is missing in Part A, section 4 | `________` |
| 2 | Settle the rest of Part A, section 4. If the customer wants a copy, make it and check it before you stop anything. A stop loses everything that is only in memory. Without a database, that is every decision. With one, it is the decisions made through the two app-workflow routes, and the answer to each `step_up` | `________` |
| 3 | Save the answer to `GET /v1/connectors` and the server log. The log is the record of when the source was last read | `________` |
| 4 | Stop the server. Its refresh loop stops with it | `________` |
| 5 | Remove the customer's credential from the settings: `GRAPH_ACCESS_TOKEN`, and `GRAPH_ACCESS_TOKEN_NEXT` if it is set. Do this wherever a copy is kept | `________` |
| 6 | Confirm that reading has stopped (see below) | `________` |

**How to check whether decisions are already gone.** A copy can look complete when it is not, because `total` in
`GET /v1/decisions` counts only what is left. Look for two losses before you make the copy:

- **The memory was full.** Read `metrics.window.capped` in `GET /v1/metrics`. If it is `true`, the server has dropped
  its oldest decisions from memory. Without a database they are gone. With one, the saved decisions are still there,
  but those from the two app-workflow routes, and the answers to a `step_up`, may be gone.
- **The server restarted during the pilot.** A restart loses the same things as a stop and sets `capped` back to
  `false`, so neither answer shows it. Check the server log for more than one start. If you can't rule out a restart,
  write that the record can't be shown to be complete.

**Removing the credential does not stop a server that is running.** It takes the credential once, when it starts.

**How to confirm that reading has stopped.** The proof is that the process is gone. If you must keep it running until
the records are copied, watch `lastSyncAt` in `GET /v1/connectors` for longer than one reading interval
(`SIGNALGRID_ESTATE_REFRESH_SECONDS`). If it does not move, no read has succeeded in that time. Three things can
mislead you:

- **`status` is not a sign.** When a read fails, `status` keeps its last value, so it can still say `healthy`.
- **A still `lastSyncAt` does not mean that the server has stopped trying.** After the customer removes the access,
  the refresh loop keeps sending requests and they fail. Each failure is in the server log. Until it is stopped, the
  server also keeps answering from the last records it read.
- **A moving `lastSyncAt` does not mean that the source was read.** A manual sync (`POST /v1/connectors/{id}/sync`)
  moves it by applying the records already held. A server started again without the credential reads the sample data
  in this repository instead. `assurance.signalSource` in `GET /v1/context` then says `fixtures`, not `live`.

### 2. Open points

1. **The copy of the records.** [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) promises one on request, and no tool makes it
   yet. How is it made until one exists? By hand, each decision's evidence has its own route, but with a database the
   decision list returns only the newest 100, with no way to ask for more. Decisions made through the two app-workflow
   routes, and the answer to a `step_up`, are not saved to the database at all. Without a database, the server keeps
   only a limited number of decisions and drops the oldest.
2. **How long the records are kept.** No retention job runs. DR-003 and the code in `lifecycle.ts` each name a
   different period, and neither is applied. What do we tell a customer who asks?
3. **A customer who insists on deletion.** Code exists that erases one person's decisions, and no route or operator
   command runs it. It does not touch sessions or passkeys, and it adds a line to the audit log instead of removing
   one. What do we answer, and who decides?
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
| A4 | An enrolled passkey credential is kept per person | [`store.ts`](../../lib/webauthn/src/webauthn/store.ts), `addCredential` |
| A4 | Decision records are exported on request | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What we will never do during the pilot" |
| A4, B2 | No tool exports the full records with their evidence | [`decisionsCsv.ts`](../../artifacts/signalgrid-app/src/lib/decisionsCsv.ts), `decisionsToCsv`, has no evidence column; [`lifecycle.ts`](../../lib/persistence/src/lifecycle.ts), `exportSubject`, covers one person's decisions and no command runs it; [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md) "What this means for claims" |
| A4 | Deletion is "not yet built" | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What we will never do during the pilot" |
| A4 | The audit log is append-only, and the running service cannot change or remove an entry | [`role-split.ts`](../../lib/persistence/src/role-split.ts), the note on `audit_ledger` |
| A4, B1 | Without a database, a stop loses the decisions | [`lifecycle.ts`](../../lib/persistence/src/lifecycle.ts), the note on the in-memory core's decisions; [`DEPLOYMENT.md`](../DEPLOYMENT.md), row `DATABASE_URL` |
| B1, B2 | With a database, the answer to a `step_up` is still held only in memory | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), the note in `GET /v1/decisions/:id` |
| B1, B2 | The memory keeps a limited number of decisions and drops the oldest with their evidence and `step_up` answers; `capped` is then `true` | [`store.ts`](../../lib/signalgrid-core/src/store.ts), `maxDecisionsPerTenant` and `putDecision`; [`metrics.ts`](../../lib/signalgrid-core/src/metrics.ts), `window` |
| B1 | Without a database, `total` counts only the decisions still in memory | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), `GET /v1/decisions` |
| B1 | A restart sets `capped` back to `false` | [`store.ts`](../../lib/signalgrid-core/src/store.ts), `decisionsEvicted`, which is held in memory |
| B1 | The credential is taken once, at start; the refresh loop uses the same connector | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `buildCore` and `EstateRead` |
| B1 | `GRAPH_ACCESS_TOKEN_NEXT` can hold a second credential | [`DEPLOYMENT.md`](../DEPLOYMENT.md), row `GRAPH_ACCESS_TOKEN_NEXT` |
| B1 | A successful read is logged; a failed one is logged as an error, records no sync run, and the last good records still decide | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), the refresh loop |
| B1 | `status` keeps its last value when a source stops answering | [`METRIC_STANDARDS.md`](../METRIC_STANDARDS.md), "What the series hold, and not an outage detector" |
| B1 | A manual sync applies the records already held and moves `lastSyncAt` | [`engine.ts`](../../lib/signalgrid-core/src/engine.ts), `syncConnector`; [`connector.ts`](../../lib/signalgrid-core/src/connector.ts), `runPostureSync` |
| B1 | Without the credential, the connector uses the sample data | [`index.ts`](../../lib/integrations/src/integrations/graph/index.ts), `resolveGraphPostureConnector` |
| B1 | The server says whether its signals are `live` or `fixtures` | [`assurance.ts`](../../artifacts/api-server/src/lib/assurance.ts), `signalSource` |
| B2 | Each decision's evidence has its own route; the list takes no page or limit | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), `/v1/decisions/:id/evidence` and `/v1/decisions` |
| B2 | With a database, the list holds the newest 100 | [`decision-store.ts`](../../lib/persistence/src/decision-store.ts), `listDecisions` |
| B1, B2 | The two app-workflow routes do not save to the database | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts): `saveDecision` is called in the evaluate, authorize and session-start routes only |
| B2 | No retention job runs; the two periods differ | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md), 2026-09-18 section; [`DECISION_RECORDS.md`](../DECISION_RECORDS.md) DR-003; [`lifecycle.ts`](../../lib/persistence/src/lifecycle.ts), `DEFAULT_RETENTION` |
| B2 | Erasure covers one person's decisions and evidence, no route or command runs it, and it adds a line to the audit log | [`lifecycle.ts`](../../lib/persistence/src/lifecycle.ts), `eraseSubject`; [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md), 2026-09-18 section |
| B2 | The pilot is free and lasts 30 to 45 days | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), title and "What it costs you" |
| B2 | How long an issued token keeps working is untested | [`PILOT_ACCESS_REQUEST.md`](PILOT_ACCESS_REQUEST.md) § 7, point 6 |
| B2 | The skeleton's "Data on exit" contradicts the pilot page | [`PILOT_SCOPE_SKELETON.md`](../PILOT_SCOPE_SKELETON.md) "Exit and rollback"; [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What we will never do during the pilot" |
