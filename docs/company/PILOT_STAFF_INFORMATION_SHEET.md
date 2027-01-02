# Staff information sheet for the pilot

**DRAFT, not in use: needs the owner's approval before it is shown to a prospect.**

For a customer that runs a pilot of SignalGrid and wants to tell its staff what is recorded about them. Part A is for
staff: the customer fills in the blanks, adapts the text and hands it out in its own name. Part B is for the
customer's IT lead. Both parts assume that Microsoft Intune and Entra are the source.

## Part A: for staff

### 1. What is happening

From `________` to `________`, `________` (employer) is testing SignalGrid on shared devices in `________` (area),
for one task: `________`. SignalGrid works out whether a shared device should go ahead with that task.

### 2. What changes for you

SignalGrid blocks nothing during the test. You do not need to install anything for SignalGrid.

### 3. What is recorded about you

**Saved.** Each time the app asks SignalGrid about the task, SignalGrid saves an ID for you, the device, the task, the
time, the answer and the reasons, including whether your work account was active or its state was unclear. It is also
recorded as unclear when Microsoft has flagged the account as risky, or when that could not be read. So a record can show which device you
used and when. Your employer can link the ID to you. Sometimes the ID is your sign-in name. Any extra text the app sends
is saved too. SignalGrid also keeps an activity log, which can hold the same IDs.

**Read, but the lists are not saved.** SignalGrid reads these for the whole organization, not only for the people in
the test:

- every work account: its ID, sign-in name and whether it is active
- the accounts Microsoft has flagged as risky, and how risky
- the record of every managed device, which can include its user's name, email address and phone number

**Deletion.** A way to delete saved records is not yet built.

### 4. What it does not look at

SignalGrid does not read clinical, financial or HR records.

### 5. What your employer will and will not use this for

Will: `________`

Will not: `________`

### 6. Who to ask

`________` (name), `________` (contact)

---

**Remove everything below this line before you give Part A to staff.**

## Part B: for the customer's IT lead

### 1. The facts behind Part A

| Fact | Where to check it |
| --- | --- |
| Each read (at the start, and at every refresh if one is set) asks Microsoft for the ID, sign-in name and enabled state of every user in your directory, not only the pilot group | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `listUsers` |
| It asks for the users Microsoft has flagged as risky, with their risk level and risk state. Without that permission the risk is recorded as unknown and the read goes on. A person whose risk is not none or low gets no `allow` on any device. The risk level is not stored; the record can show that the person's state was unclear | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `listRiskyUsers` and `fetchPosture`; [`estate.ts`](../../lib/integrations/src/integrations/graph/estate.ts), `toEstateSubjects` |
| It asks for every managed device and does not limit the fields. Microsoft's example of a device record includes the user's name, email address and phone number | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `listManagedDevices`; Microsoft, [List managedDevices](https://learn.microsoft.com/en-us/graph/api/intune-devices-manageddevice-list?view=graph-rest-1.0) |
| The result carries a user ID, not the sign-in name, unless the device record has no user ID and matches no user. Then the sign-in name is used as the ID | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `subjectId` in `fetchPosture` |
| Each decision record holds a person ID, a device ID, the workflow, the answer, the reasons and the time, plus any text your app sends in `requestContext`. The evidence saved with it includes whether the account was enabled | [`types.ts`](../../lib/signalgrid-core/src/types.ts), `Decision` and `DecisionEvidence`; [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md) |
| Session records and the audit log can hold the same IDs. If staff enroll passkeys, each person's passkey credential is kept too | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md) "Per-store inventory"; [`store.ts`](../../lib/webauthn/src/webauthn/store.ts), `addCredential` |
| With a database, decision records stay after a restart, whichever route the app uses. Without a database, every decision record is only in memory. A restart loses what is only in memory | [`decision-store.ts`](../../lib/persistence/src/decision-store.ts), the note at the top; [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), `saveDecision` in every route that makes a decision |
| A way to delete stored records is not yet built. With a database, ending the pilot does not delete them | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What we will never do during the pilot" |

The IDs are pseudonymous, not anonymous. Treat them as personal data.

This was read in the code. The connector has not yet run against a customer's tenant.

**If your source is not Microsoft,** do not use this table or section 3 of Part A as they stand. SignalGrid cannot read
a customer's Fleet today, so what it would read there has to be checked first.

### 2. Settle these before the pilot starts

1. May the records be used in performance or disciplinary matters? Write the answer in Part A, section 5. SignalGrid
   can't make this promise for you.
2. How long are the records kept, and by whom?
3. How do you answer a person who asks to see or delete their records? There is no way to delete them yet, so agree
   what you will say.
4. Must staff representatives or a privacy officer be told first?
5. Does the app that asks SignalGrid need an update, or does it add a step that staff must learn? If so, say it in
   Part A, section 2. Part A does not promise that staff have nothing to learn.
6. Will staff enroll passkeys for the pilot? If so, add that to Part A, section 3.

### 3. What your app should send

Send references, not names or email addresses. SignalGrid stores what your app puts in `requestContext`, and stored
text can't be deleted yet.

### 4. Not legal advice

This is not legal advice. Ask your own adviser which rules apply to you.

---

**Remove everything below this line before a prospect sees the page.**

## Claim trace

| Part | Statement | Source |
| --- | --- | --- |
| A 1 | Works out whether a shared device should go ahead with a task | [`POSITIONING.md`](../POSITIONING.md) § 2 |
| A 1 | One task (workflow) per pilot | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What it costs you" |
| A 2 | Blocks nothing | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What you get" |
| A 2 | Nothing for staff to install | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What it costs you": "No agent rollout is required for the shadow phase's core signals". It does not cover a change in the customer's own app, so Part B 2 asks about that |
| A 3, B 1 | Person, device, workflow, time, answer and reasons are saved | [`types.ts`](../../lib/signalgrid-core/src/types.ts), `Decision` (`identityId`, `deviceId`, `workflowId`, `createdAt`, `outcome`, `reasonCodes`) |
| A 3, B 1 | Whether the account was active is saved with the evidence | [`types.ts`](../../lib/signalgrid-core/src/types.ts), `DecisionEvidence` (`identityEnabled`); [`decision-store.ts`](../../lib/persistence/src/decision-store.ts), `saveDecision` |
| A 3, B 1 | The employer can link an ID to a person; the IDs are personal data | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md) "Per-store inventory" |
| A 3, B 1 | The ID is sometimes the sign-in name | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `subjectId` in `fetchPosture` |
| A 3, B 1, B 3 | Extra text from the app is saved | [`types.ts`](../../lib/signalgrid-core/src/types.ts), `Decision` (`requestContext`); [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md) "Per-store inventory" |
| A 3, B 1 | The audit log and session records can hold the same IDs | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md) "Per-store inventory" |
| A 3, B 1 | Three lists are read in full: all users, flagged users, all managed devices | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `listUsers`, `listRiskyUsers`, `listManagedDevices` |
| A 3, B 1 | A device record can include the user's name, email address and phone number | Microsoft, [List managedDevices](https://learn.microsoft.com/en-us/graph/api/intune-devices-manageddevice-list?view=graph-rest-1.0), "Response" (`userDisplayName`, `emailAddress`, `phoneNumber`) |
| A 3 | The lists are not saved | [`migrations.ts`](../../lib/persistence/src/migrations.ts), whose tables have no place for them; [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `fetchPosture`, which returns no name, email address or phone number field |
| B 1 | Risk is unknown without the permission. A risk that is not none or low makes the person's state `unknown`, in the answer and in the record; the level itself is not kept | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `fetchPosture`; [`estate.ts`](../../lib/integrations/src/integrations/graph/estate.ts), `toEstateSubjects` |
| A 3, B 1, B 2 | Saved records can't be deleted in the running product | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What we will never do during the pilot"; [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md), 2026-09-18 section |
| A 4 | No clinical, financial or HR records | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What we will never do during the pilot" |
| B 1 | With a database decision records survive a restart; without one they are only in memory | [`decision-store.ts`](../../lib/persistence/src/decision-store.ts), the note at the top; [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), where all five routes that make a decision call `saveDecision` |
| B 1 | An enrolled passkey credential is kept per person | [`store.ts`](../../lib/webauthn/src/webauthn/store.ts), `addCredential` |
| B 1 | Pseudonymous, not anonymous | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md) "Per-store inventory" |
| B 1 | A refresh runs only if one is set | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `SIGNALGRID_ESTATE_REFRESH_SECONDS` |
| B 1 | Not yet run against a customer's tenant | [`POSITIONING.md`](../POSITIONING.md) § 2 |
| B 1 | A customer's Fleet can't be read today | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `EstateRead`, whose only source is the Microsoft connector |
| B 3 | Send references, not names or email addresses | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md) "Per-store inventory" |
