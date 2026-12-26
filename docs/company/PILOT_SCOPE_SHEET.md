# Pilot scope sheet

**DRAFT, not in use: needs the owner's approval before it is shown to a prospect.**

An IT lead and SignalGrid fill this in together during the 45-minute scoping session. It is a scoping aid, not a
contract. A blank stays blank until both sides agree on it. A filled-in copy holds customer details, so keep it
out of this repository, which is public.

## 1. What we agree today

The pilot runs in shadow mode: SignalGrid works out an answer (allow, step_up, restrict or deny), records the
evidence, and blocks nothing. The pilot is free.

| Item | Agreed |
| --- | --- |
| The one workflow | `________` |
| Number of shared endpoints (25 to 100) | `________` |
| Sites | `________` |
| The one device-management source | `________` |
| SignalGrid has confirmed that it can read this source (name, date) | `________` |
| Where the pilot runs | `________` |
| Start date | `________` |
| End date (30 to 45 days after the start) | `________` |
| Contact on your side | `________` |
| Contact at SignalGrid | `________` |

Set the start date only after the source is confirmed.

## 2. What to have ready

| Item | Name or date |
| --- | --- |
| A read-only service account on the device-management source | `________` |
| With Microsoft as the source: read access for that account to your directory's users and risky users | `________` |
| Who can approve that account and what it can read | `________` |
| Who attends the mid-point check-in | `________` |
| Who attends the results readout | `________` |

## 3. What we will measure

Agree on the last column before the pilot starts.

| # | Question | Can it be measured today? | A result you would call useful |
| --- | --- | --- | --- |
| 1 | How many devices had FRESH management evidence when it counted? | Yes | `________` |
| 2 | How often did local evidence disagree with your system of record? | No | `________` |
| 3 | How many "healthy" devices were actually stale? | Yes | `________` |
| 4 | How often was the context a decision needed simply missing? | Yes, for the fields your source supplies | `________` |
| 5 | How fast can an operator understand WHY a verdict changed? | By hand, in a timed exercise | `________` |
| 6 | After a fix, could recovery be verified automatically? | No | `________` |

Where the answer is "No", the results report leaves that line blank instead of estimating it.

## 4. What the pilot will not do

- It does not write to any of your systems.
- It does not block anyone or enforce anything on a device. Enforcement stays your MDM's job.
- It does not read clinical, financial or HR records. With Microsoft as the source, it does read data about people:
  your managed devices (each device's whole record, including its user), your directory's users (ID, sign-in name,
  and whether the account is enabled), and the users Microsoft has flagged as risky (ID, risk level and risk state).
- It comes with no SLA and no on-call support.
- It is not covered by any certification. We hold no SOC 2, ISO 27001, HIPAA or FedRAMP attestation. If you work in
  a regulated field, your own compliance review comes first.

## 5. Data

**What a decision record holds.** A reference for the person and one for the device, the workflow, the time, the
answer and the reasons for it. The evidence behind the answer is saved with it. A reference is usually an id, but it
can be a sign-in name in the form of an email address, depending on the source. Treat it as personal data. If an app
sends extra text with a request, that text is stored too, so keep names and email addresses out of it.

**How to ask for an export.** Write to the SignalGrid contact in section 1. No tool exports the full records with their
evidence yet, so agree here on what you would need and by when: `________`

**Deletion.** A way to delete stored records is not yet built into the running product. Do not share anything that you
would need removed.

## 6. How to stop

Send one email to the SignalGrid contact in section 1. You can do that at any time.

Stopping does not delete the decision records made up to that point. They stay stored wherever the pilot ran, for the
reason in section 5.

---

**Remove everything below this line before a prospect sees the page.**

## 7. Open points for the owner

1. **Export.** [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) already promises an export of the decision records on request,
   and no tool exports the full records with their evidence. The console's decision list has an EXPORT CSV button that
   a prospect may see in a demo; its file leaves the evidence out. Decide whether the full export is built before the
   first pilot (GitLab #1021).
2. **Fee and length.** `PILOT_PACKAGE.md` says free and 30 to 45 days, and this sheet follows it.
   [`REALISTIC_LAUNCH_PLAN.md`](../REALISTIC_LAUNCH_PLAN.md) says paid and 8 to 12 weeks.
   [`BUILD_BACKLOG.md`](../BUILD_BACKLOG.md) still lists the choice as yours.
3. **The source.** The served API cannot read a customer's Fleet today (GitLab #918). Its only live source is the
   read-only Microsoft Graph connector, which has not yet run against a customer tenant. `PILOT_PACKAGE.md` names
   Fleet first, so a prospect may expect it. That is why section 1 has a line to confirm the source.
4. **What asks for the decisions.** SignalGrid makes a decision when an app asks for one. `PILOT_PACKAGE.md` does not
   say what asks during a shadow pilot. Settle this before the first session, because the prospect may have work to do
   that section 2 does not list.
5. **Questions 2 and 6.** `PILOT_PACKAGE.md` offers six answers, and the product can't give these two today. Decide
   whether to keep them in the offer.
6. **The older skeleton.** [`PILOT_SCOPE_SKELETON.md`](../PILOT_SCOPE_SKELETON.md) contradicts the current offer. Do not
   use it with a prospect. Once you approve this sheet, a separate ticket corrects or retires it.
7. **Personal data.** `PILOT_PACKAGE.md` and [`PILOT_CLINIC_ONE_PAGER.md`](PILOT_CLINIC_ONE_PAGER.md) still say "no
   personal record access". With Microsoft as the source that is not true, so section 4 says what is read. Correct both
   pages before a prospect sees them beside this one.

## 8. Claim trace

| § | Statement | Source |
| --- | --- | --- |
| Top | One 45-minute scoping session | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What it costs you" and "The ask" |
| 1 | Shadow mode, four answers, evidence recorded, nothing blocked | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What you get" |
| 1 | The pilot is free | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What it costs you", Money |
| 1 | One workflow, 25 to 100 shared endpoints, 30 to 45 days, one source, place agreed at scoping | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "How organizations run it", the pilot shape |
| 2 | Read-only service account, mid-point check-in, results readout | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What it costs you" |
| 2 | With Microsoft as the source, the account also needs read access to directory users and risky users | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `permissionScope`; [`MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md`](../connectors/MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md) "Scopes to grant" |
| 3 | The six questions, word for word | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What you get" |
| 3 | Which questions can be measured today, and that 2 and 6 stay blank in the report | [`PILOT_RESULTS_REPORT_TEMPLATE.md`](PILOT_RESULTS_REPORT_TEMPLATE.md) § 3 |
| 4 | No writes, no enforcement, no clinical or financial record access | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What we will never do during the pilot" |
| 4 | No HR record access; with Microsoft as the source, it reads managed devices, directory users and risky users, and no other list | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `listManagedDevices`, `listUsers` and `listRiskyUsers`; [`MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md`](../connectors/MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md) "What the connector reads" |
| 4 | No SLA | [`SECURITY_QUESTIONNAIRE_PACK.md`](../SECURITY_QUESTIONNAIRE_PACK.md), row "Hosted service / SLA?" |
| 4 | No on-call support | [`PILOT_SCOPE_SKELETON.md`](../PILOT_SCOPE_SKELETON.md) "What the pilot is not", first point |
| 4 | No certification held; a regulated customer's own review comes first | [`SECURITY_QUESTIONNAIRE_PACK.md`](../SECURITY_QUESTIONNAIRE_PACK.md), row "SOC 2 / ISO 27001 / HIPAA / FedRAMP?" |
| 5 | Person, device, workflow, time, answer and reasons; the evidence is saved with it | [`types.ts`](../../lib/signalgrid-core/src/types.ts), `Decision` (`identityId`, `deviceId`, `workflowId`, `createdAt`, `outcome`, `reasonCodes`, `evidenceSnapshotId`) |
| 5 | A person's reference can be a sign-in name: the Microsoft Graph connector uses the `userPrincipalName` when a device has no user id and no matching user | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `fetchPosture` (`subjectId`); [`estate.ts`](../../lib/integrations/src/integrations/graph/estate.ts), `externalRef` |
| 5 | A reference is personal data; extra text (`requestContext`) is stored | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md) "Per-store inventory" |
| 5, 7 | No tool exports the full records with their evidence; the console's CSV file has no evidence column | [`decisionsCsv.ts`](../../artifacts/signalgrid-app/src/lib/decisionsCsv.ts), `decisionsToCsv`; [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md) "What this means for claims"; [`lifecycle.ts`](../../lib/persistence/src/lifecycle.ts), `exportSubject` covers one person at a time and no command runs it |
| 5, 6 | Stored records cannot be deleted in the running product | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What we will never do during the pilot"; [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md), 2026-09-18 section |
| 6 | One email ends the pilot | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What we will never do during the pilot" |
| 7 | Paid, 8 to 12 weeks | [`REALISTIC_LAUNCH_PLAN.md`](../REALISTIC_LAUNCH_PLAN.md) "Design-partner offer" |
| 7 | The fee and length are an open owner decision | [`BUILD_BACKLOG.md`](../BUILD_BACKLOG.md), row "the fee and length of a first design-partner pilot" |
| 7 | The served API's only live source is Microsoft Graph | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `EstateRead` |
| 7 | The Graph connector awaits a customer tenant | [`POSITIONING.md`](../POSITIONING.md) § 2 |
| 7 | Two other pages say "no personal record access" | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What we will never do during the pilot"; [`PILOT_CLINIC_ONE_PAGER.md`](PILOT_CLINIC_ONE_PAGER.md), "Does it read patient records?" |
| 7 | A decision is made when an app asks for one | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), `POST /v1/decisions/evaluate`; [`POSITIONING.md`](../POSITIONING.md) § 2 |
