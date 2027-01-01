# Who to call when the pilot server fails

**DRAFT, not in use: needs the owner's approval before it is shown to a prospect.**

For the person at the customer who notices that SignalGrid does not answer. Fill in section 1 before the pilot starts. A
blank stays blank until both sides agree on it. A filled-in copy holds names and phone numbers, so keep it out of this
repository, which is public.

This page is for the first minutes. The [problem sheet](PILOT_PROBLEM_SHEET.md) says what each side does after that, and
what to do about wrong answers, misused access or a security flaw. Use the same SignalGrid contact on both.

## 1. Who is called

| Call first for | Name | Phone | Hours | Who stands in |
| --- | --- | --- | --- | --- |
| The server and its network (your side) | `________` | `________` | `________` | `________` |
| The app that asks SignalGrid (your side) | `________` | `________` | `________` | `________` |
| SignalGrid | `________` | `________` | `________` | `________` |

The pilot comes with no SLA and no on-call support, so this page promises no response time.

## 2. What the staff see

- **No usable answer is never an allow.** An app that follows our shared rules treats a server error, a timeout, an
  empty answer or a Wi-Fi sign-in page as "deny".
- **SignalGrid's own iPhone app** waits up to 10 seconds. Then it does not run the action, and its message is: "No
  connection to check this device. Nothing was done — try again."
- **SignalGrid's own Android app** is an example: it never contacts a server, so a failure changes nothing on it.
- **Your own app** shows what its developers built. The pilot blocks nothing (shadow mode) only if your app does
  not act on a missing answer. The problem sheet, section 3, has the test to do before the start.

## 3. The first five minutes

Do this on the machine that runs the server, in the folder with `docker-compose.prod.yml`. If yours has another address,
use it in place of `http://localhost:8080`.

1. **Is it up?** `curl -i -m 10 http://localhost:8080/api/healthz`. A 200 means that the server runs. No answer means
   that it is down, or that the network is. If sign-in (OIDC) is set up wrongly, the server refuses to start, and the log
   (step 3) says which setting.
2. **Can it take work?** `curl -i -m 10 http://localhost:8080/api/readyz`. A 200 means yes. If step 1 gave a 200 and this
   gives no answer within 10 seconds, look at the database first: it may accept the connection and never reply. A 503
   means that the server is up but should take no work. The usual reasons:
   - sign-in (OIDC) is not set up at all
   - the database address is not valid
   - the database can't be reached
   - the server's database login has too few rights, or too many, such as the admin login
3. **What does the log say?** `docker compose -f docker-compose.prod.yml logs --since 15m api`, and the same with `db`
   for the database. After a 503, neither the answer ("Not ready.") nor the log of `api` names the reason, so go
   through the list in step 2. The log of `db` may show a refused login.
4. **Are staff held up?** Turn off the request to SignalGrid in your app.
5. **Call** the first person in section 1 and read out what steps 1 to 3 showed.

**Do not restart the server before the log and the records are saved.** Without a database, a restart loses every
decision. Do not delete anything, and do not switch on the demo setting to get it going again: that setting gives sample keys to
anyone who asks.

## 4. How to stop the pilot

Send one email to the SignalGrid contact. You can do that at any time. The decision records made so far are not deleted.

**Open: who may stop the server at once, during a failure.** The scope sheet does not say. Decide before the start:

- Who may stop it without asking anyone else: `________`
- Who turns off the request in your app first: `________`
- Whether the records are saved before the stop, and by whom: `________`

## 5. What to write down

One line for each problem. Write no names of patients or staff, and no sign-in names.

| Date and time | What was seen | What was done | Decision number, if there is one |
| --- | --- | --- | --- |
| `________` | `________` | `________` | `________` |

When the server gave no answer, there is no decision number.

---

**Remove everything below this line before a prospect sees the page.**

## Open points for the owner

1. Nobody has agreed to this page. SignalGrid has no incident process, and who answers for SignalGrid, and when, is not
   decided.
2. [`DEPLOYMENT.md`](../DEPLOYMENT.md) names no command that shows the log. Section 3 uses the standard Docker Compose
   one with the file that the guide starts the server from.
3. This page and the [problem sheet](PILOT_PROBLEM_SHEET.md) overlap: both have a contact table and a part on a server
   that does not answer. Decide whether a customer gets both or one page made from the two.
4. What asks for decisions in a shadow pilot is still open ([scope sheet](PILOT_SCOPE_SHEET.md) § 7, point 4). Until it
   is settled, nobody can say what staff see in the customer's own app.

## Claim trace

| § | Statement | Source |
| --- | --- | --- |
| 1 | No SLA and no on-call support | [`PILOT_SCOPE_SHEET.md`](PILOT_SCOPE_SHEET.md) § 4 |
| 2 | An error, a timeout, an empty answer or a Wi-Fi sign-in page counts as deny | [`assist-wire-conformance.json`](../../native/shared/assist-wire-conformance.json), cases `http-500`, `http-503`, `status-zero-timeout`, `empty-body`, `captive-portal-html` |
| 2 | The iPhone app waits up to 10 seconds, and a missing answer becomes a deny | [`DecisionService.swift`](../../native/ios/EnterpriseShell/Services/DecisionService.swift), `timeoutSeconds` and `unanswered` |
| 2 | The iPhone app's message, word for word | [`HostAppViewController.swift`](../../native/ios/EnterpriseShell/Views/HostAppViewController.swift), `unansweredBanner` |
| 2 | The Android app never contacts a server | [`MainActivity.kt`](../../native/android/app/src/main/kotlin/com/signalgrid/assist/MainActivity.kt), the fixed sample answer in `onCreate` |
| 2 | Shadow mode blocks nothing, if the app does not act on a missing answer | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What you get"; [`PILOT_PROBLEM_SHEET.md`](PILOT_PROBLEM_SHEET.md) § 3 |
| 3 | Up and ready are two questions; the reasons for 503; "Not ready." is all that a pilot server says | [`health.ts`](../../artifacts/api-server/src/routes/health.ts), `/healthz` and `/readyz` |
| 3 | With sign-in set up wrongly, the server refuses to start and the log names the setting | [`context.ts`](../../artifacts/api-server/src/middlewares/context.ts), "Enterprise OIDC is configured but invalid" |
| 3 | A database that accepts the connection and never replies leaves `/readyz` without an answer | [`health.ts`](../../artifacts/api-server/src/routes/health.ts), `runProbes` waits for every check of the database; [`decision-store.ts`](../../lib/persistence/src/decision-store.ts), `new Pool` sets no time limit for a connection or a query |
| 3 | After a 503, the log of `api` names no reason | [`health.ts`](../../artifacts/api-server/src/routes/health.ts), `notReady` writes the answer and no log line, and `runProbes` drops the error of a failed check |
| 3 | Too few or too many rights in the database give a 503 | [`decision-store.ts`](../../lib/persistence/src/decision-store.ts), `assertPrivileges`; [`DEPLOYMENT.md`](../DEPLOYMENT.md) "One command" |
| 3 | The address, the file and the services `api` and `db` | [`DEPLOYMENT.md`](../DEPLOYMENT.md) "One command"; [`docker-compose.prod.yml`](../../docker-compose.prod.yml) |
| 3 | Turn off the request if staff are held up; save the log and the records before a restart; what a restart loses | [`PILOT_PROBLEM_SHEET.md`](PILOT_PROBLEM_SHEET.md) §§ 3 and 4 |
| 3 | The log command | Docker, [docker compose logs](https://docs.docker.com/reference/cli/docker/compose/logs/) |
| 3 | The demo setting gives sample keys to anyone | [`docker-compose.prod.yml`](../../docker-compose.prod.yml), the note at `SIGNALGRID_PRODUCT_PROFILE` |
| 4 | One email stops the pilot, and the records stay | [`PILOT_SCOPE_SHEET.md`](PILOT_SCOPE_SHEET.md) § 6 |
| 5 | A decision has a number (`decisionId`); a refusal for want of an answer has none | [`DecisionService.swift`](../../native/ios/EnterpriseShell/Services/DecisionService.swift), `DecisionResult` |
