# Field service pilot: how old is that "compliant"?

**DRAFT, not in use: needs the owner's approval before it is shown to a prospect.**

For the person who runs IT for field service or facilities crews, with a small IT team, shared handhelds and depot PCs.

## What it is

The right access for every worker on every shared device, decided at the moment of use, with a record you can replay.

## The problem

A scenario, not something we observed at a depot: a shared handheld leaves with a crew, is out of coverage all day and
comes back the next evening. Your device-management system still marks it "compliant". It last checked in 40 hours ago.
The next worker takes it from the shelf and opens a work order. Nothing says how old that answer is.

SignalGrid checks two ages: how old the last check-in was when it read your system, and how old that read is when an
answer is needed. If either is more than 24 hours, "compliant" alone is not enough: the answer is step_up, which asks
for one more check. A handheld that was already at 40 hours when SignalGrid read your system gets step_up. If there is
no usable check-in time at all, the answer is restrict.

The two ages are not added up, so a check-in up to 48 hours old can still count as current. How often SignalGrid reads
your system therefore matters. Repeated reading is off until it is set, so it has to be agreed before a pilot starts.

## Does it fit field service?

We don't know yet. Every source we have about the problem is about healthcare. The rule for old records is the same for any
shared device, but whether it helps a crew that is out all day is what the pilot would test:

- How many handhelds had a current record when it counted?
- How many "compliant" handhelds had an old one?
- Would one more check at the depot be useful, or only in the way?

## What the pilot does

- Runs in shadow mode: it works out allow, step_up, restrict or deny, records why, and blocks nothing.
- Read-only, on 25 to 100 shared endpoints, one workflow and one device-management source.
- Takes 30 to 45 days, with one 45-minute setup session, one mid-point check-in and one results readout.
- The pilot is free.

## What it touches

**Does it write to any of your systems?** No.

**Does it work while a handheld is offline?** No. Your app asks SignalGrid over the network, so without a connection
there is no answer. We have not tested a setup that keeps answering when the link is cut.

**What access does it need?** A read-only service account on your device-management source. With Microsoft as the
source, it reads your managed devices (each device's whole record, including its user), your directory's users (ID,
sign-in name, whether the account is enabled) and the users Microsoft has flagged as risky. Those lists cover your
whole tenant, not only the devices in the pilot.

**What can it not judge yet, with Microsoft as the source?** A device with no user in your device-management system is
left out and counted. Shared handhelds may have no user, so check this first. And a device gets allow only when
Microsoft reports it as encrypted and its version meets the lowest one you set for its operating system.
Intune must also report that the device is not jailbroken, and Microsoft must rate the user's risk as none or low.

**What does a decision record hold about a worker?** A reference for the person and one for the device, the workflow,
the exact time, the answer and the reasons for it, with the evidence behind it. Together these show which device
someone used, for what and when. A reference is personal data. Extra text your app sends with a request is stored too,
so send references, never names, email addresses or customer addresses. With Microsoft as the source, the reference for
the person can be the sign-in name if no user ID is available.

**Can a worker's records be deleted?** Not today. A deletion path for persisted records is not yet built.

**Can we stop?** Yes, with one email.

## What it works with

Fleet, the management plane lean IT teams run: SignalGrid cannot read your Fleet today. Its live Fleet runs were in a
lab. Microsoft Entra/Intune is the enterprise connector on the roadmap (implemented, wire-hardened, awaiting a customer
tenant).

## What it is not

- Not an MDM: it never enrolls, configures, locks or wipes a device.
- Not a sign-in product: it does not sign users in or run MFA.
- Not a dispatch or work-order system. Safety rules stay in your own apps.
- Not certified. We hold no SOC 2, ISO, HIPAA or other certification.
- Not in use at any customer. There are no customers yet, in field service or anywhere else.

## One question for you

When a handheld last came back to the depot, could you say how old its "compliant" answer was?

## Claim trace

| Claim on this page | Source |
| --- | --- |
| The line under "What it is" | [`POSITIONING.md`](../POSITIONING.md), DR-070 |
| More than 24 hours at the read, or since the read, gets step_up | [`connector.ts`](../../lib/signalgrid-core/src/connector.ts), `postureFreshness` (the check-in at the read); [`evidence.ts`](../../lib/signalgrid-core/src/evidence.ts), `readFreshness` (the read at the decision); [`util.ts`](../../lib/signalgrid-core/src/util.ts), `FRESH_WINDOW_HOURS`; [`policy.ts`](../../lib/signalgrid-core/src/policy.ts), rule `posture-stale` |
| A check-in up to 48 hours old can still count as current | [`PILOT_RESULTS_REPORT_TEMPLATE.md`](PILOT_RESULTS_REPORT_TEMPLATE.md), question 1 |
| Repeated reading is off until it is set | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `estateRefreshSecondsFromEnv` |
| No usable check-in time gets restrict | `lib/signalgrid-core/src/policy.ts`, rule `posture-missing` |
| Every source is about healthcare; the fit for field service has no evidence yet | [`ICP_EVIDENCE.md`](ICP_EVIDENCE.md), "What is NOT established, and must not be inferred from the above" |
| The first two questions the pilot would answer | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What you get" |
| Shadow mode, size, length, sessions, price, read-only account, no writes, how to stop | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What you get", "What it costs you" and "What we will never do during the pilot" |
| Your app asks over the network | `artifacts/api-server/src/routes/v1.ts`, `POST /v1/authorize` |
| No test yet cuts the link | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "How organizations run it", row "Isolated" |
| With Microsoft: managed devices, directory users and risky users are read, for the whole tenant | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `listManagedDevices`, `listUsers` and `listRiskyUsers` |
| A device with no user is left out and counted; without encryption and a version at the declared line, nothing gets allow | [`estate.ts`](../../lib/integrations/src/integrations/graph/estate.ts), `toEstateSubjects`; `lib/signalgrid-core/src/policy.ts`, rule `healthy-allow` |
| The reference can be the sign-in name | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `subjectId` |
| Person, device, workflow, time, answer and reasons in the record; saved evidence | `lib/signalgrid-core/src/types.ts`, `Decision` and `DecisionEvidence` |
| References are personal data; extra text is stored | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md), "Per-store inventory" |
| No deletion path yet | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What we will never do during the pilot" |
| Fleet cannot be read for a prospect today | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), the only estate source is Microsoft Graph |
| The Fleet runs were in a lab | [`FLEET_LIVE_INTEGRATION.md`](../FLEET_LIVE_INTEGRATION.md) |
| Fleet and Intune wording | [`POSITIONING.md`](../POSITIONING.md) § 2 |
| Not an MDM, not a sign-in product, no other source systems, safety rules stay in your apps | [`POSITIONING.md`](../POSITIONING.md) § 3 |
| No certification | [`SECURITY_REVIEW_PACKAGE.md`](../SECURITY_REVIEW_PACKAGE.md), "Compliance is not claimed" |
| No customers, none in field service | [`ROLE_ACTIVATION_MATRIX.md`](ROLE_ACTIVATION_MATRIX.md), customer success rows and "Field services & mobile-workforce solutions lead" |
