# Pilot problem sheet

**DRAFT, not in use: needs the owner's approval before it is shown to a prospect.**

Both sides fill this in before the pilot starts, so that everyone knows what to do when something goes wrong. It is a
working page, not a contract. A blank stays blank until both sides agree on it. A filled-in copy holds customer details,
so keep it out of this repository, which is public.

## 1. What we do not promise

- No SLA and no on-call support.
- No incident response process. We have not built one, so this page is only a list of steps that both sides agree on.

## 2. Who to contact

| Item | Your side | SignalGrid |
| --- | --- | --- |
| Name | `________` | `________` |
| Contact | `________` | `________` |
| Second person, if the first can't be reached | `________` | `________` |
| Reply time that SignalGrid will aim for | | `________` |

## 3. Four situations

### SignalGrid does not answer

In the pilot, SignalGrid blocks nothing. That holds only if your app does not act on the answer, or on a missing one.
Outside a pilot, an app is meant to treat a failed reply as deny. **Before the pilot starts, stop SignalGrid once and
check that your staff can still work.** Tested by `________` on `________`

| Who | What to do |
| --- | --- |
| You | If staff are held up, turn off the request to SignalGrid in your app. Then tell the SignalGrid contact |
| SignalGrid | Saves the server log, and the records if the server still answers, before any restart (section 4). Then finds the cause |
| Write down | When it started and ended, what your app received (an error number, or nothing), and whether staff were held up. A failed reply usually has no decision ID |

### The answers look wrong or old

A stricter answer than you expected is not always a fault. An old record makes the answer stricter. SignalGrid checks two
ages: how old the device's last check-in was when your system was read, and how old that read is when the answer is
given. Each may be up to 24 hours, so a check-in up to 48 hours old can still count as current. A manual sync on a live
posture connector is refused with `connector_unavailable` (HTTP 503). It changes no records, `status` or `lastSyncAt`,
adds no sync run, and does not restart either count. After the read at start, only the timed refresh reads your system
again. On a fixture connector, a manual sync still reapplies held sample records with a new read time; it does not read
your system.

| Who | What to do |
| --- | --- |
| You | Look up the device in your own system and note what it says and when it last checked in. Send the decision ID to the SignalGrid contact |
| SignalGrid | Opens the decision and its evidence, compares them with what you saw, and checks in the server log when your system was last read |
| Write down | The decision ID, the time, the answer you got, the answer you expected and why |

### Someone may have misused the access, or seen data they should not have

**Remove SignalGrid's access to your system first. You don't need us for that.** If the key your app uses to ask
SignalGrid may be known to others, that is not enough: that key still works, so ask us to stop SignalGrid at once.

| Who | What to do |
| --- | --- |
| You, first | Remove the access in your own system. With Microsoft as the source, the steps are in the [access request](PILOT_ACCESS_REQUEST.md), section 6. We have not tested how soon access that was already given stops working |
| You, next | Ask the SignalGrid contact to stop SignalGrid. Until it is stopped, it keeps answering from the last records it read |
| You, if a key may be in the wrong hands | Tell the SignalGrid contact which key: the one to your system, or the one your app uses to ask SignalGrid |
| SignalGrid | Asks you whether to save the records and the log first (section 4). Whoever runs the server then stops it |
| SignalGrid, before it starts again | Replaces the key your app uses, if others may know it. Starts again only after you have agreed to new access, because without it the server can't read your system |
| Write down | What was seen, by whom, from when to when, when the access was removed and when SignalGrid was stopped |

Whether you must tell anyone else, such as your staff or an authority, is for you and your legal adviser.

### Someone finds a security flaw in the code

| Who | What to do |
| --- | --- |
| You | Tell us in private, by the route in [`SECURITY.md`](../../SECURITY.md) or through the SignalGrid contact. Don't open a public issue, and leave out real keys and customer data |
| SignalGrid | Tells you whether the flaw affects your pilot, and what we suggest: go on, pause or stop |
| Write down | The file or address with the flaw, how to repeat it, and when you told us |

You can end the pilot with one email at any time, and you don't have to give a reason.

## 4. What to keep

- **The times,** and whether they are local time or UTC.
- **The decision IDs.** With an ID, SignalGrid can look up the answer, the reasons and the evidence, as long as
  the record is still held.
- **The server log.** SignalGrid saves it. It shows when your system was read and which requests failed.

**Save the records before a restart or a stop.** Without a database, both lose every decision and the audit log. With a
database, the decisions and the audit log stay, but some other records are lost, such as the answer to a step_up.

**Treat all of it as personal data.** A decision record names a person and a device by a reference, which can be a
sign-in name. An error in the log can hold data too. Keep these files with the people who need them, and never put them
in the public repository, a public issue or a pull request.

## 5. Agreed by

| Side | Name | Date |
| --- | --- | --- |
| Customer | `________` | `________` |
| SignalGrid | `________` | `________` |

---

**Remove everything below this line before a prospect sees the page.**

## 6. Open points for the owner

1. **The contact and the reply time.** Who is it, who stands in for that person, and what reply time do we aim for? This
   page gives none. [`SECURITY.md`](../../SECURITY.md) already says that we aim to acknowledge a flaw report "within a few
   business days", so the two should agree.
2. **The private route for a flaw is switched off.** `SECURITY.md` names GitHub's **Report a vulnerability** first. On
   December 29, 2026 the setting behind it was off for this repository, so a reader may not find it. Turn it on, or
   change `SECURITY.md`, before a prospect gets this page.
3. **Who tells whom if personal data is involved.** The customer, SignalGrid, or both, and how fast? This needs legal
   advice. Until then the page only says that the customer asks its own adviser.
4. **Who stops the server, and how fast.** If SignalGrid runs it, one person must be able to stop it at any time. If the
   customer runs it, the page can say that they stop it themselves. Where the pilot runs is agreed at the scoping
   session.
5. **Records or speed.** When misuse is suspected, saving the records first delays the stop. Without a database, stopping
   first loses them. Agree on which comes first before the pilot starts.
6. **Access that was already given.** We have not tested how long a Microsoft token that was already issued keeps
   working after the customer removes the permission.
7. **The gap stays open.** This page is a list of steps, not a support promise or an incident process. The row in
   [`FIRST_PILOT_GAPS.md`](FIRST_PILOT_GAPS.md) says "Partly ready" and names what is still open.

**How to do our steps:**

- **Look up one decision:** `GET /api/v1/decisions/{id}` and `GET /api/v1/decisions/{id}/evidence`.
  Without a database, a decision from before a restart answers 404.
- **Was the source read?** Count only the log lines `estate core: posture read at boot` and `estate core: posture
  refreshed`. `status` can stay `healthy` after a failed read; on a fixture connector, a manual sync can move
  `lastSyncAt` without reading the source. Confirm `assurance.signalSource` is `live`. See the
  [mid-point check-in](PILOT_MIDPOINT_CHECKIN.md), Part A.
- **What a stop loses, and how to save it first:** the [closing sheet](PILOT_CLOSING_SHEET.md), Part B. One part of it is out of
  date: decisions from the two app-workflow routes are now saved too. The log goes only to the server's standard output,
  so save it from there.
- **Replace the key an app uses to ask SignalGrid:** set the new value and restart. Do not use the `_NEXT` setting for a
  key that others may know: it keeps the old key valid beside the new one.
- **The key to the customer's system:** only the customer can cancel it, in their own system. Changing our setting does
  not. Do not start the server without that key and call it repaired: it then reads the sample data in this repository.
  `assurance.signalSource` in `GET /api/v1/context` must say `live`.

## 7. Claim trace

| § | Statement | Source |
| --- | --- | --- |
| 1 | No SLA, no incident response process | [`SECURITY_QUESTIONNAIRE_PACK.md`](../SECURITY_QUESTIONNAIRE_PACK.md) "Operations — honest gaps" |
| 1 | No on-call support | [`PILOT_SCOPE_SHEET.md`](PILOT_SCOPE_SHEET.md) § 4 |
| 3 | The pilot blocks nothing | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What you get"; [`assurance.ts`](../../artifacts/api-server/src/lib/assurance.ts), `verdictEffect` |
| 3 | An app is meant to read a failed or missing reply as deny | [`DEPLOYMENT.md`](../DEPLOYMENT.md), "host apps read non-2xx as deny"; [`assist-wire-conformance.json`](../../native/shared/assist-wire-conformance.json), `status-zero-timeout` |
| 3 | A failed reply usually has no decision ID | [`errors.ts`](../../artifacts/api-server/src/middlewares/errors.ts), `errorHandler` sends a request ID, an error and a message |
| 3 | An old record makes the answer stricter | [`policy.ts`](../../lib/signalgrid-core/src/policy.ts), rules `posture-stale` and `healthy-allow` |
| 3 | Two ages, each up to 24 hours | [`connector.ts`](../../lib/signalgrid-core/src/connector.ts), `postureFreshness` (the check-in at the read); [`evidence.ts`](../../lib/signalgrid-core/src/evidence.ts), `postureReadingFreshness` (the read at the decision); [`util.ts`](../../lib/signalgrid-core/src/util.ts), `FRESH_WINDOW_HOURS` |
| 3, 4, 6 | A decision and its evidence can be opened by ID | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), `GET /v1/decisions/:id` and `/v1/decisions/:id/evidence` |
| 3, 4, 6 | The log shows each read of the source and each failed one | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), "posture read at boot", "posture refreshed" and "posture refresh FAILED" |
| 3 | The customer can remove the access without us | [`PILOT_ACCESS_REQUEST.md`](PILOT_ACCESS_REQUEST.md) § 6 |
| 3 | After a failed read, SignalGrid keeps answering from the last records it read | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), the `catch` in the refresh loop |
| 3, 6 | How soon issued access stops working is untested | [`PILOT_ACCESS_REQUEST.md`](PILOT_ACCESS_REQUEST.md) § 7, point 6 |
| 3 | A live posture manual sync returns 503 and changes nothing; a fixture manual sync reapplies held records with a new read time | [`engine.ts`](../../lib/signalgrid-core/src/engine.ts), `syncConnector`; [`connector.ts`](../../lib/signalgrid-core/src/connector.ts), `runFixtureSync` and `buildSignal` with `nowIso` |
| 3, 6 | The keys an app uses to ask SignalGrid are taken once, at start; with `_NEXT` set, both are valid | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `estateSpecFromEnv` |
| 3, 6 | Without access the first read fails and the server does not start on that data; without the key it uses sample data | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `buildCore`; [`index.ts`](../../lib/integrations/src/integrations/graph/index.ts), `resolveGraphPostureConnector` |
| 6 | The server says whether its signals are `live` or `fixtures` | [`assurance.ts`](../../artifacts/api-server/src/lib/assurance.ts), `signalSource` |
| 3 | The private route, no public issue, no real keys or customer data in a report | [`SECURITY.md`](../../SECURITY.md) "Reporting a vulnerability" |
| 3 | One email ends the pilot | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What we will never do during the pilot" |
| 4 | The log shows which requests failed | [`app.ts`](../../artifacts/api-server/src/app.ts), `pinoHttp` writes the address and status of each request |
| 4 | Without a database, a stop or restart loses the decisions and the audit log; with one, both stay and the answer to a `step_up` is lost | [`lifecycle.ts`](../../lib/persistence/src/lifecycle.ts), the note on the in-memory core's decisions; [`store.ts`](../../lib/signalgrid-core/src/store.ts), `appendAudit`; [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), `saveDecision` and the note in `GET /v1/decisions/:id` |
| 4 | A decision refers to a person and a device; the reference can be a sign-in name and is personal data | [`types.ts`](../../lib/signalgrid-core/src/types.ts), `Decision`; [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `subjectId` in `fetchPosture`; [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md) "Per-store inventory" |
| 4 | An error in the log can hold data | [`errors.ts`](../../artifacts/api-server/src/middlewares/errors.ts), "Unhandled error" logs the whole error |
| 6 | "within a few business days" | [`SECURITY.md`](../../SECURITY.md) "Reporting a vulnerability" |
| 6 | Private vulnerability reporting was off on December 29, 2026 | `gh api repos/DanFashauer/SignalGrid-Review-Hub/private-vulnerability-reporting` answered `{"enabled":false}` |
| 6 | Where the pilot runs is agreed at the scoping session | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "How organizations run it" |
| 6 | With a database, decisions from the two app-workflow routes are saved | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), `saveDecision` in `POST /v1/app-workflows/evaluate` and `POST /v1/app-workflows/complete-step-up` |
| 6 | A failed read can leave `status` at `healthy`; a fixture manual sync moves `lastSyncAt` without reading the source | [`PILOT_MIDPOINT_CHECKIN.md`](PILOT_MIDPOINT_CHECKIN.md), Part A, section 1 |
| 6 | The log goes to standard output | [`logger.ts`](../../artifacts/api-server/src/lib/logger.ts), which sets no file |
