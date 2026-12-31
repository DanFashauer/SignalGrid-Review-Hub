# Read-only access request for the pilot

**DRAFT, not in use: needs the owner's approval before it is shown to a prospect.**

For the person who runs Microsoft Intune and Entra. A colleague is considering a pilot of SignalGrid and needs your
approval for the access on this page. SignalGrid is an access-decision service: an app asks it whether a shared device
should go ahead with a sensitive action, and it answers from your device records.

## 1. What we ask for

We ask for read-only access to your Intune device records, your directory's users and the users Microsoft has flagged
as risky. It is for a pilot of 30 to 45 days that writes nothing to your systems and blocks nothing.

Please don't send a token or a secret yet. How SignalGrid gets a valid token for the whole pilot is still to be agreed
with you.

## 2. The three permissions

All three are Microsoft Graph application permissions.

| Permission | What is read | Why | If you refuse it |
| --- | --- | --- | --- |
| `DeviceManagementManagedDevices.Read.All` | Your managed devices | Whether a device is compliant and managed, and when it last checked in | The whole read fails, so the pilot can't run on your data |
| `User.Read.All` | Your directory's users: ID, sign-in name, and whether the account is enabled | Whether the account of the device's user is enabled | The whole read fails, so the pilot can't run on your data |
| `IdentityRiskyUser.Read.All` | The users Microsoft has flagged as risky: ID, risk level and risk state | To know a user's risk. SignalGrid answers `allow` only when it is none or low | The pilot still runs, but nobody gets `allow`: the best answer is `step_up`. SignalGrid doesn't store the risk level. The record of an answer can show that the person's state was unclear |

Three facts from Microsoft's documentation that may help you plan:

- To approve Microsoft Graph application permissions for the whole tenant, Microsoft lists the Privileged Role
  Administrator role or a suitable custom role:
  [Grant tenant-wide admin consent](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent).
- Reading managed devices needs an active Intune license in the tenant:
  [List managedDevices](https://learn.microsoft.com/en-us/graph/api/intune-devices-manageddevice-list?view=graph-rest-1.0).
- Reading risky users needs a Microsoft Entra ID P2 license:
  [riskyUser](https://learn.microsoft.com/en-us/graph/api/resources/riskyuser?view=graph-rest-1.0).

## 3. What we never ask for

- No write permission. The connector only sends read requests. It can't enroll, configure or wipe a device, or disable
  an account.
- Nothing beyond the three permissions above. If anyone asks you for more in our name, refuse it.
- No access to Fleet at this stage. This page is for Microsoft Intune and Entra only.

## 4. What we read and what we keep

**What we read.** Three lists, all from `https://graph.microsoft.com/v1.0`:

| List | Fields |
| --- | --- |
| `/deviceManagement/managedDevices` | Each device's whole record, because the request does not limit the fields. Microsoft's example of that record includes the user's name, email address and phone number, and the device's serial number ([List managedDevices](https://learn.microsoft.com/en-us/graph/api/intune-devices-manageddevice-list?view=graph-rest-1.0)) |
| `/users` | `id`, `userPrincipalName` (the sign-in name), `accountEnabled` |
| `/identityProtection/riskyUsers` | `id`, `riskLevel`, `riskState` |

So yes, user names are read. The lists cover every user and every managed device in your tenant, not only the devices
in the pilot.

**What we keep.** The database has no table for these lists. It keeps a record of each decision: a reference for the
person and one for the device, the workflow, the time, the answer and the reasons for it. The evidence behind the answer
is saved with it, including whether the account was enabled. A person's reference is usually their user ID. It can be
their sign-in name if no user ID is available. Treat it as personal data.

Session records and an audit log are kept too, and they can hold the same references. If your staff enroll passkeys for
step-up, each person's passkey credential is also kept.

If the app that asks for a decision sends extra text, that text is stored too, so it should not contain names or email
addresses.

**Deletion.** A deletion path for stored records "is not yet built".

## 5. How to check it yourself

The code is public: https://github.com/DanFashauer/SignalGrid-Review-Hub. After `pnpm install` in a copy of it, run
these from the top folder. None of them contacts your tenant.

```bash
grep -rn "Read.All" lib/integrations/src/integrations/graph/       # the scopes in code
pnpm run proof:graph-connector                                     # read-only boundary proof
pnpm run proof:graph-wire                                          # throttling, 5xx, auth, malformed bodies fail closed
node scripts/check-graph-permission-boundary.mjs                   # the documented permissions match what the code reads
```

The last command prints the three permission names. They should be the same as the three in section 2.

These checks use sample data. The connector has not yet run against a customer's tenant.

## 6. How to end it

1. Send one email to your SignalGrid contact. That ends the pilot.
2. Remove the access in your own tenant. You don't need us for this. Microsoft describes the steps:
   [Review permissions granted to enterprise applications](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-application-permissions).

Do both. If you only remove the access, new reads fail, but SignalGrid keeps answering from the last records it read
until it is stopped.

Ending the pilot does not delete the decision records made up to that point, for the reason in section 4.

---

**Remove everything below this line before a prospect sees the page.**

## 7. Open points for the owner

1. **Token renewal.** The connector takes one access token when the server starts and never renews it. Microsoft gives
   an access token a default lifetime of 60 to 90 minutes
   ([Access tokens](https://learn.microsoft.com/en-us/entra/identity-platform/access-tokens)), so a pilot of 30 to 45
   days needs an answer that the code does not have yet. Settle this before anyone receives the page. The answer
   replaces the second paragraph of section 1.
2. **Is the risky-user permission worth asking for now?** Yes, if the pilot has to show `allow`. A person whose risk is
   medium, high, hidden or not read gets `step_up` on every device. Microsoft requires a Microsoft Entra ID P2 license
   for that list, so ask before the pilot whether the customer has it.
3. **The device read is wider than it needs to be.** It takes each device's whole record and uses only part of it. The
   sentence "Only those fields are selected" in
   [`MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md`](../connectors/MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md) is true for the
   other two lists, not for this one. Naming the fields in the request would let section 4 promise less data.
4. **Two pages disagree with this one.** [`PARTNER_ONBOARDING.md`](../PARTNER_ONBOARDING.md) names one permission, not
   three. [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) says "No clinical, financial, or personal record access", but this
   access reads data about people. Correct both before a prospect sees them beside this page.
5. **Fleet.** `PILOT_PACKAGE.md` names Fleet first, but the served API does not read a customer's Fleet yet (GitLab
   #918). A prospect on Fleet can't use this page.
6. **How fast access stops.** We have not tested how long a token that was already issued keeps working after the admin
   removes the permission. Test it before you promise a time.
7. **A large tenant stops the pilot, even with all three permissions granted.** The connector reads at most 50 pages of
   each list, and no setting raises that limit. If more pages of users or devices remain, the whole read fails and the
   server does not start on that data. The request for users sets no page size, and Microsoft's default is 100 users a
   page ([List users](https://learn.microsoft.com/en-us/graph/api/user-list?view=graph-rest-1.0)), so the limit is 5,000
   users. It counts every user in the directory, not only the people in the pilot. Ask for the number of users before
   you send the page, or raise the limit first. That is a separate code task.

## 8. Claim trace

| § | Statement | Source |
| --- | --- | --- |
| Top | An access-decision service; an app asks before a sensitive action | [`POSITIONING.md`](../POSITIONING.md) § 2 |
| 1 | 30 to 45 days, no writes, "blocks nothing" | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What you get" and "How organizations run it" |
| 1 | Three reads: devices, users, risky users | [`MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md`](../connectors/MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md) "What the connector reads" |
| 1, 7 | One token, taken at start, never renewed | [`index.ts`](../../lib/integrations/src/integrations/graph/index.ts), `GRAPH_ACCESS_TOKEN`; [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `accessToken` |
| 2 | The three permission names and what each one reads | [`MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md`](../connectors/MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md) "Scopes to grant" |
| 2 | They are application permissions | [`permissions.json`](../../artifacts/lab-collections/microsoft-graph/permissions.json), `application` |
| 2 | Compliance, managed state, last check-in, account state and user risk reach the decision | [`estate.ts`](../../lib/integrations/src/integrations/graph/estate.ts), `toEstateSubjects` |
| 2 | Without the device or user permission the whole read fails, and the server does not start on that data | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `fetchPosture` and `getAllPages`; [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `buildCore` |
| 2 | Without the risky-user permission the read goes on and nobody gets `allow`; the risk level itself is not stored | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `fetchPosture`; [`estate.ts`](../../lib/integrations/src/integrations/graph/estate.ts), `toEstateSubjects`, which turns it into an unknown person and an unread device fact; [`types.ts`](../../lib/signalgrid-core/src/types.ts), `Decision` and `DecisionEvidence`, which have no field for the level |
| 2 | Who can approve Graph application permissions | Microsoft, [Grant tenant-wide admin consent](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent), "Prerequisites" |
| 2 | An active Intune license is required | Microsoft, [List managedDevices](https://learn.microsoft.com/en-us/graph/api/intune-devices-manageddevice-list?view=graph-rest-1.0), first note |
| 2, 7 | A Microsoft Entra ID P2 license is required for risky users | Microsoft, [riskyUser](https://learn.microsoft.com/en-us/graph/api/resources/riskyuser?view=graph-rest-1.0), first note |
| 3 | Only read requests; no enrolling, configuring, wiping or disabling accounts; grant nothing else | [`MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md`](../connectors/MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md) "Writes" and "Scopes to grant"; [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `guardReadOnly` |
| 3, 7 | The served API reads Microsoft Graph, not a customer's Fleet | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `EstateRead` |
| 4 | The device request names no fields; the other two name theirs; each list is read in full | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `listManagedDevices`, `listUsers`, `listRiskyUsers` |
| 4 | What a device record can hold about a user | Microsoft, [List managedDevices](https://learn.microsoft.com/en-us/graph/api/intune-devices-manageddevice-list?view=graph-rest-1.0), "Response" (`userDisplayName`, `emailAddress`, `phoneNumber`, `serialNumber`) |
| 4 | The database tables: decisions, evidence, sessions and the audit log, none for the lists | [`migrations.ts`](../../lib/persistence/src/migrations.ts); [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md) "Per-store inventory" |
| 4 | What a decision record and its evidence hold | [`types.ts`](../../lib/signalgrid-core/src/types.ts), `Decision` and `DecisionEvidence` (`identityEnabled`) |
| 4 | Sessions and the audit log hold references | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md) "Per-store inventory" |
| 4 | An enrolled passkey credential is kept per person | [`store.ts`](../../lib/webauthn/src/webauthn/store.ts), `addCredential` |
| 4 | A person's reference can be the sign-in name | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `subjectId` |
| 4 | References are personal data; extra text is stored | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md) "Per-store inventory" |
| 4, 6 | No deletion path yet | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What we will never do during the pilot" |
| 5 | The repository is public | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "Why trust a company this small" |
| 5 | The four commands | [`MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md`](../connectors/MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md) "Verify rather than trust this page" |
| 5 | Not yet run against a customer's tenant | [`POSITIONING.md`](../POSITIONING.md) § 2 |
| 6 | One email ends the pilot | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What we will never do during the pilot" |
| 6 | The admin can remove the access without us | Microsoft, [Review permissions granted to enterprise applications](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-application-permissions) |
| 6 | After a failed read, the last good records still decide | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), the refresh loop |
| 7 | At most 50 pages of each list; with more users or devices left, the whole read fails; the users request sets no page size | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `pageLimit`, `getAllPages` and `listUsers` |
| 7 | No setting raises the limit, and a failed first read stops the start | [`index.ts`](../../lib/integrations/src/integrations/graph/index.ts), `resolveGraphPostureConnector`; [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `buildCore` |
| 7 | 100 users a page by default | Microsoft, [List users](https://learn.microsoft.com/en-us/graph/api/user-list?view=graph-rest-1.0), "Optional query parameters" |
