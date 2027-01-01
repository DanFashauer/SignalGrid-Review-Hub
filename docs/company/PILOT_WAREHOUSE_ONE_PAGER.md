# Warehouse pilot: how old is "compliant"?

**DRAFT, not in use: needs the owner's approval before it is shown to a prospect.**

For the person who runs IT at a warehouse or logistics firm, with a small IT team, shared scanners and station PCs.

## What it is

The right access for every worker on every shared device, decided at the moment of use, with a record you can replay.

## The problem

A scenario, not something we observed at a warehouse: a shared scanner is marked "compliant" in your
device-management system. It last checked in 40 hours ago. The next shift picks it up and starts work. The record
still says "compliant", and nothing says how old that answer is. A shared station PC can have the same gap.

SignalGrid checks two ages: how old the last check-in was when it read your system, and how old that read is when an
answer is needed. If either is more than 24 hours, "compliant" alone is not enough: the answer is step_up, which asks
for one more check. A scanner that was already at 40 hours when SignalGrid read your system gets step_up.

The two ages are not added up, so a check-in up to 48 hours old can still count as current. How often SignalGrid reads
your system therefore matters. Repeated reading is off until it is set, so it has to be agreed before a pilot starts.

## What the pilot does

- Runs in shadow mode: it works out allow, step_up, restrict or deny, records why, and blocks nothing. It does not
  stop a pick, a pack or a shipment.
- Read-only, on 25 to 100 shared endpoints, one workflow and one device-management source.
- Takes 30 to 45 days, with one 45-minute setup session, one mid-point check-in and one results readout.
- The pilot is free.

## Will it see our scanners and station PCs?

Only the ones your device-management source lists. With Microsoft as the source, there are two limits today:

- **A device with no user in the source is left out.** Shared devices may well have none, so each pilot
  device has to be looked up in the source before the start.
- **Allow needs more facts.** Microsoft must report the device as encrypted, and its version must meet the lowest
  one you set for its operating system. Intune must also report that the device is not jailbroken, and Microsoft must
  rate the user's risk as none or low. SignalGrid does not assume any of these, so without them the best answer is step_up. The pilot can still show
  which records were current and which were too old, but not their age in hours.

## What it touches

**Does it write to any of our systems?** No.

**What access does it need?** A read-only service account on your device-management source. With Microsoft as the
source, it reads your managed devices (each device's whole record, including its user), your directory's users (ID,
sign-in name, and whether the account is enabled), and the users Microsoft has flagged as risky (ID, risk level and
risk state). Those lists cover your whole tenant, not only the devices in the pilot.

**What does a decision record hold about a worker?** A reference for the person and one for the device, the
workflow, the exact time, the answer and the reasons for it, with the evidence behind it. Together these show which
device someone used, for what and when. A reference is personal data. With Microsoft as the source it can be the
sign-in name if no user ID is available. Extra text your app sends with a request is stored too, so send
references, never names or email addresses.

**Can a worker's records be deleted?** Not today. A way to delete stored records is not yet built into the running
product.

## What it works with

Microsoft Entra/Intune is the enterprise connector on the roadmap (implemented, wire-hardened, awaiting a customer
tenant). SignalGrid cannot read your Fleet today. Its live Fleet runs were in a lab.

## What it is not

- Not an MDM: it never enrolls, configures, locks or wipes a device.
- Not a sign-in product: it does not sign users in or run MFA.
- Not a warehouse management system, and the pilot does not read one. Its one source is your device-management
  system.
- Not certified. We hold no SOC 2, ISO, HIPAA or other certification.
- Not in use at any warehouse or any other customer. There are no customers yet.

## One question for you

When someone last picked up a shared scanner, could you say how old its "compliant" answer was?

## Claim trace

| Claim on this page | Source |
| --- | --- |
| The line under "What it is" | [`POSITIONING.md`](../POSITIONING.md), DR-070 |
| More than 24 hours at the read, or since the read, gets step_up | [`connector.ts`](../../lib/signalgrid-core/src/connector.ts), `postureFreshness` (the check-in at the read); [`evidence.ts`](../../lib/signalgrid-core/src/evidence.ts), `readFreshness` (the read at the decision); [`util.ts`](../../lib/signalgrid-core/src/util.ts), `FRESH_WINDOW_HOURS`; [`policy.ts`](../../lib/signalgrid-core/src/policy.ts), rule `posture-stale` |
| A check-in up to 48 hours old can still count as current | [`PILOT_RESULTS_REPORT_TEMPLATE.md`](PILOT_RESULTS_REPORT_TEMPLATE.md), question 1 |
| Repeated reading is off until it is set | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `estateRefreshSecondsFromEnv` |
| Each pilot device has to be looked up in the source | [`PILOT_MIDPOINT_CHECKIN.md`](PILOT_MIDPOINT_CHECKIN.md), "Check for devices without a user" |
| Shadow mode; the four answers; nothing blocked | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What you get" |
| Size, length, sessions, price, read-only account, no writes | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What it costs you" and "What we will never do during the pilot" |
| With Microsoft: only listed devices, and a device with no user is left out | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `fetchPosture`; [`estate.ts`](../../lib/integrations/src/integrations/graph/estate.ts), `toEstateSubjects` and `skippedOwnerless` |
| With Microsoft: without encryption and a version at the declared line, allow becomes step_up | [`estate.ts`](../../lib/integrations/src/integrations/graph/estate.ts), `toEstateSubjects`; [`evidence.ts`](../../lib/signalgrid-core/src/evidence.ts), `deriveCriticalSignalsPresent`; [`policy.ts`](../../lib/signalgrid-core/src/policy.ts), the `criticalSignalsPresent` check on `allow` |
| The pilot shows which records were current or too old, not the age in hours | [`PILOT_RESULTS_REPORT_TEMPLATE.md`](PILOT_RESULTS_REPORT_TEMPLATE.md), questions 1 and 3; [`connector.ts`](../../lib/signalgrid-core/src/connector.ts), `postureFreshness`: the check-in time becomes a group |
| With Microsoft: managed devices, directory users and risky users are read, for the whole tenant | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `listManagedDevices`, `listUsers` and `listRiskyUsers`: none of the three requests has a filter |
| Person, device, workflow, time, answer and reasons in the record; saved evidence | [`types.ts`](../../lib/signalgrid-core/src/types.ts), `Decision` and `DecisionEvidence` |
| The reference can be the sign-in name | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `subjectId` |
| References are personal data; extra text is stored; no deletion in the running product | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md), "Per-store inventory" and the 2026-09-18 section |
| Entra/Intune wording | [`POSITIONING.md`](../POSITIONING.md) § 2 |
| Fleet cannot be read today: the served API's only live source is Microsoft | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `EstateRead` |
| The Fleet runs were in a lab | [`FLEET_LIVE_INTEGRATION.md`](../FLEET_LIVE_INTEGRATION.md) |
| Not an MDM, not a sign-in product | [`POSITIONING.md`](../POSITIONING.md) § 3 |
| No warehouse system is read: the pilot has one device-management source | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "How organizations run it" |
| No certification | [`SECURITY_REVIEW_PACKAGE.md`](../SECURITY_REVIEW_PACKAGE.md), "Compliance is not claimed" |
| No customers; no warehouse customer | [`ROLE_ACTIVATION_MATRIX.md`](ROLE_ACTIVATION_MATRIX.md), customer success rows; [`ROLE_CATALOG.md`](ROLE_CATALOG.md), "Warehouse & logistics solutions lead" |
