# MSP pilot: what does it read, and how do our clients stay apart?

**DRAFT, not in use: needs the owner's approval before it is shown to a prospect.**

For the person who runs service delivery at a managed service provider (MSP): a firm that runs IT for several clients.

## What it is

The right access for every worker on every shared device, decided at the moment of use, with a record you can replay.

## What does it read from the tools we already run?

It only reads. With Microsoft as the source, it reads three lists for the client's whole tenant: managed devices,
directory users, and users Microsoft has flagged as risky. These are the sources in the supported scope, each with its
limit:

| Source | What it gives | Limit today |
| --- | --- | --- |
| Microsoft Entra and Intune | Whether a device is compliant and managed, when it last checked in, and whether its user's account is enabled | Built, and tested against a stand-in for Microsoft with made-up data. It has not yet run against a customer's tenant |
| How current the Intune answer is | A "compliant" record counts as current if the last check-in was at most 24 hours old when SignalGrid read it, and that read is at most 24 hours old at the decision | So a check-in can be up to 48 hours old and still count. Unless a schedule is set, the source is read once, at the start. How often it is read is agreed for the pilot. A separate, finer check of this exists. It does not read from Microsoft unless someone sets it up to |
| The device itself | Whether a shared device may act on its own authority right now | The device reports it. The Microsoft connector does not read it |
| Fleet | The same kind of device evidence | Lab only. SignalGrid cannot read your Fleet today |

Two more limits apply with Microsoft as the source. A device with no user in Intune is left out. A device gets allow
only when Microsoft reports it as encrypted and its version meets the lowest one set for its operating system.
Intune must also report that the device is not jailbroken, and Microsoft must rate the user's risk as none or low.
Otherwise the best answer is step_up, which asks for one more check.

It reads nothing else you run for your clients.

## How do our clients stay apart?

Our tests run one server with several made-up organizations, each with its own key. With the key of one organization,
they try to reach another. These are the results:

| What the test tries with the wrong key | Result |
| --- | --- |
| Read another organization's decision | Not found (404) |
| Ask for a decision about another organization's person and device | Not found (404) |
| Start the extra check for another organization's decision | Not found (404), the same as for a decision that does not exist |

One more test reads the audit list with one organization's key, from a stand-in database. Only the rows that name that
organization come back. The other rows in that test name no organization, so it does not try another client's rows.

**What these tests do not show.** They use made-up data, not two real clients, and they are our own tests: there has
been no penetration test. For real data, one running copy of SignalGrid holds one client. Two real
clients in one copy is not something we offer.

## Not yet

- **One console for all your clients.** A key opens one client's decisions, so there is no view across clients.
- **Delegated partner access.** SignalGrid has no support for reaching a client through your own Microsoft partner
  rights. It uses one Microsoft credential, for one client.
- **Token renewal.** It can renew its own token through an application sign-in. That has not been run against a real
  tenant yet, and how the client hands over the secret must be agreed first.
- **Billing.** Nothing in SignalGrid bills you or your clients. The price after the pilot is not decided.
- **A partner program.** There is no program, no agreement and no partner.

## The pilot: your firm, with one client site

- One client, one site, one workflow and one device-management source, on 25 to 100 shared endpoints.
- Runs in shadow mode: it works out allow, step_up, restrict or deny, records why, and blocks nothing.
- Takes 30 to 45 days, with one 45-minute setup session, one mid-point check-in and one results readout.
- The pilot is free, and it can be ended with one email.

**Your client has to agree first.** The access is to your client's tenant, so your client's administrator approves it.
It is read-only, and SignalGrid writes to none of their systems. It reads all managed devices (each device's whole
record, including its user), all directory users (ID, sign-in name, and whether the account is enabled) and all users
Microsoft has flagged as risky. That is the client's whole tenant, not only the site in the pilot.

**What is kept about your client's staff.** Each decision record holds a reference for the person and one for the
device, the workflow, the time, the answer and the reasons for it. That is personal data. If
Microsoft gives no user ID, the reference can be the person's sign-in name. A way to delete stored records is not yet built into the running product.

## What it is not

- Not an MDM: it never enrolls, configures, locks or wipes a device.
- Not a sign-in product: it does not sign users in or hold their identities.
- Not certified. We hold no SOC 2, ISO, HIPAA or other certification.
- Not in use at any MSP or any other customer. There are no customers yet.

## One question for you

For which one client would you most like to know how old each "compliant" answer is?

## Claim trace

| Claim on this page | Source |
| --- | --- |
| The line under "What it is" | [`POSITIONING.md`](../POSITIONING.md), DR-070 |
| The supported scope is one read-only device-management source; Entra/Intune is the one enterprise connector, Fleet is the lab | [`LAUNCH_PROFILE.md`](../LAUNCH_PROFILE.md), "The criterion" and "The launch surface, in full" |
| Microsoft: compliant, managed, last check-in, account enabled | [`estate.ts`](../../lib/integrations/src/integrations/graph/estate.ts), `toEstateSubjects` |
| Microsoft: tested against a stand-in with made-up data | [`graph-connector-proof.ts`](../../scripts/src/graph-connector-proof.ts), run with `pnpm run proof:graph-connector`; [`graph-wire-proof.ts`](../../scripts/src/graph-wire-proof.ts), run with `pnpm run proof:graph-wire` |
| Microsoft: not yet run against a customer's tenant | [`POSITIONING.md`](../POSITIONING.md) § 2; [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What we will never do during the pilot" |
| Two ages of at most 24 hours each: the check-in at the read, and the read at the decision | [`util.ts`](../../lib/signalgrid-core/src/util.ts), `FRESH_WINDOW_HOURS`; [`connector.ts`](../../lib/signalgrid-core/src/connector.ts), `postureFreshness`; [`evidence.ts`](../../lib/signalgrid-core/src/evidence.ts), `readFreshness`; [`PILOT_RESULTS_REPORT_TEMPLATE.md`](PILOT_RESULTS_REPORT_TEMPLATE.md), "How each one is counted" |
| Read once at the start unless a schedule is set | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `SIGNALGRID_ESTATE_REFRESH_SECONDS` |
| The separate currency check does not read from Microsoft by default | [`LAUNCH_PROFILE.md`](../LAUNCH_PROFILE.md), "The gaps"; [`device-management-health/index.ts`](../../lib/integrations/src/integrations/device-management-health/index.ts), `DEVICE_MANAGEMENT_HEALTH_TRANSPORT` |
| Own authority is reported by the device; the Microsoft connector does not read it | [`LAUNCH_PROFILE.md`](../LAUNCH_PROFILE.md), `local-authority`; [`estate.ts`](../../lib/integrations/src/integrations/graph/estate.ts), `toEstateSubjects` sets no such field |
| Fleet: lab only, and the server cannot read it | [`FLEET_LIVE_INTEGRATION.md`](../FLEET_LIVE_INTEGRATION.md); [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `EstateRead`: its only connector is Microsoft |
| A device with no user is left out; without encryption and a version at the declared line, allow becomes step_up | [`estate.ts`](../../lib/integrations/src/integrations/graph/estate.ts), `skippedOwnerless` and `toEstateSubjects`; [`policy.ts`](../../lib/signalgrid-core/src/policy.ts), the `criticalSignalsPresent` check on `allow` |
| Reads nothing else for a client | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `buildCore`: the Microsoft connector is the only source it reads |
| The wrong key cannot read a decision | [`api.test.mjs`](../../artifacts/api-server/test/api.test.mjs), check "cross-tenant read is 404" |
| The wrong key cannot get a decision about another organization's person and device | [`api.test.mjs`](../../artifacts/api-server/test/api.test.mjs), check "atlas key cannot resolve northwind subjects (404)" |
| The wrong key cannot start the extra check | [`api.test.mjs`](../../artifacts/api-server/test/api.test.mjs), check "a challenge for another tenant's decision → 404 (same answer a nonexistent id gets)" |
| The audit list returns only the organization's own rows | [`api.test.mjs`](../../artifacts/api-server/test/api.test.mjs), check "durable audit: the tenant view is still a READ slice of the one chain (northwind's rows only)" |
| No penetration test | [`ROLE_ACTIVATION_MATRIX.md`](ROLE_ACTIVATION_MATRIX.md), row "Offensive security specialist" |
| One running copy holds one client | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `estateSpecFromEnv`: one `SIGNALGRID_ESTATE_TENANT`; [`estate.ts`](../../lib/signalgrid-core/src/estate.ts), `EstateSpec` |
| A key opens one client's decisions | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), `GET /v1/decisions`: the tenant comes from the key |
| One Microsoft credential, for one tenant; no delegated partner access | [`graph/index.ts`](../../lib/integrations/src/integrations/graph/index.ts), `resolveGraphPostureConnector`; [`PILOT_ACCESS_REQUEST.md`](PILOT_ACCESS_REQUEST.md), "Token renewal" |
| No billing | [`launch-profile.mjs`](../../scripts/launch-profile.mjs): its full list of API paths and apps has none for billing |
| Price after the pilot not decided | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What it costs you" |
| No partner program, agreement or partner | [`ROLE_ACTIVATION_MATRIX.md`](ROLE_ACTIVATION_MATRIX.md), row "Channel lead" |
| Size, length, sessions, price, shadow mode, no writes, how to stop | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What you get", "What it costs you" and "What we will never do during the pilot" |
| The client's administrator approves the access | [`MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md`](../connectors/MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md), "Scopes to grant" |
| Managed devices, directory users and risky users are read, for the whole tenant | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `listManagedDevices`, `listUsers` and `listRiskyUsers`: none of the three requests has a filter |
| What a decision record holds | [`types.ts`](../../lib/signalgrid-core/src/types.ts), `Decision` |
| The reference can be the sign-in name | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `subjectId` |
| It is personal data; no deletion in the running product | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md), the 2026-09-18 section and "Per-store inventory" |
| Not an MDM, not a sign-in product | [`POSITIONING.md`](../POSITIONING.md) § 3 |
| No certification | [`SECURITY_REVIEW_PACKAGE.md`](../SECURITY_REVIEW_PACKAGE.md), "Compliance is not claimed" |
| No customers | [`ROLE_ACTIVATION_MATRIX.md`](ROLE_ACTIVATION_MATRIX.md), customer success rows |
