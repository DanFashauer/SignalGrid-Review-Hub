# Manufacturing pilot: will it stop the line?

**DRAFT, not in use: needs the owner's approval before it is shown to a prospect.**

For the person who runs IT at a plant, with a small IT team and shared terminals or tablets on the floor.

## What it is

The right access for every worker on every shared device, decided at the moment of use, with a record you can replay.

## Will it stop the line?

In the pilot, no. It runs in shadow mode: it works out an answer and blocks nothing.

If you later have your own app act on the answer, it can affect work: missing or stale evidence tightens the
answer, so your app could ask for one more check or hold that action. Your app applies the answer, not SignalGrid.

## The problem

A scenario, not something we observed at a plant: a shared floor terminal is marked "compliant" in your
device-management system. It last checked in 40 hours ago. The next worker signs on to it. The record still says
"compliant", and nothing says how old that answer is.

SignalGrid counts a record as current for 24 hours after the device's last check-in. Past that, "compliant" alone is
not enough: the answer is step_up, which asks for one more check.

## What the pilot does

- Runs in shadow mode: it works out allow, step_up, restrict or deny, records why, and blocks nothing.
- Read-only, on 25 to 100 shared endpoints, one workflow and one device-management source.
- Takes 30 to 45 days, with one 45-minute setup session, one mid-point check-in and one results readout.
- The pilot is free.

## What it touches

**Does it write to any of your systems?** No.

**What access does it need?** A read-only service account on your device-management source. With Microsoft as the
source, it also reads your directory's users (ID, sign-in name, whether the account is enabled) and Identity
Protection's risky-user list.

**What does a decision record hold about a worker?** A reference for the person and one for the device, the
workflow, the exact time, the answer and the reasons for it, with the evidence behind it. Together these show which
device someone used, for what and when. A reference is personal data. With Microsoft as the source it can be the
sign-in name if no user ID is available. Extra text your app sends with a request is stored too, so send
references, never names or email addresses.

**Can a worker's records be deleted?** Not today. A deletion path for persisted records is not yet built.

## What it works with

Fleet, the management plane lean IT teams run: SignalGrid cannot read your Fleet today. Its live Fleet runs were
in a lab. Microsoft Entra/Intune is the enterprise connector on the roadmap (implemented, wire-hardened, awaiting a
customer tenant).

## What it is not

- Not an MDM: it never enrolls, configures, locks or wipes a device.
- Not a sign-in product: it does not sign users in or run MFA.
- Not connected to your production or line-control systems, and not a safety system. Safety rules stay in your own
  apps.
- Not certified. We hold no SOC 2, ISO, HIPAA or other certification.
- Not in use at any customer. There are no customers yet.

## One question for you

When someone last signed on to a floor terminal, could you say how old its "compliant" answer was?

## Claim trace

| Claim on this page | Source |
| --- | --- |
| The line under "What it is" | [`POSITIONING.md`](../POSITIONING.md), DR-070 |
| Shadow mode blocks nothing | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What you get" |
| Missing or stale evidence tightens the answer; your app applies it | [`POSITIONING.md`](../POSITIONING.md) § 2 |
| A record is current for 24 hours; a "compliant" record 40 hours old gets step_up | [`PILOT_DEMO_RUN_SHEET.md`](PILOT_DEMO_RUN_SHEET.md), step 3 and "Claim trace"; `lib/signalgrid-core/src/util.ts`, `FRESH_WINDOW_HOURS`; `lib/signalgrid-core/src/policy.ts`, rule `posture-stale` |
| Size, length, sessions, price, read-only account, no writes | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What it costs you" and "What we will never do during the pilot" |
| With Microsoft: reads directory users and the risky-user list | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `listUsers` and `listRiskyUsers` |
| Person, device, workflow, time, answer and reasons in the record; saved evidence | `lib/signalgrid-core/src/types.ts`, `Decision` and `DecisionEvidence` |
| The reference can be the sign-in name | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `subjectId` |
| References are personal data; extra text is stored | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md), "Per-store inventory" |
| No deletion path yet | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What we will never do during the pilot" |
| Fleet cannot be read for a prospect today | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), the only estate source is Microsoft Graph |
| The Fleet runs were in a lab | [`FLEET_LIVE_INTEGRATION.md`](../FLEET_LIVE_INTEGRATION.md) |
| Fleet and Intune wording | [`POSITIONING.md`](../POSITIONING.md) § 2 |
| Not an MDM, not a sign-in product, no other source systems such as production systems, safety rules stay in your apps | [`POSITIONING.md`](../POSITIONING.md) § 3 |
| No certification | [`SECURITY_REVIEW_PACKAGE.md`](../SECURITY_REVIEW_PACKAGE.md), "Compliance is not claimed" |
| No customers | [`ROLE_ACTIVATION_MATRIX.md`](ROLE_ACTIVATION_MATRIX.md), customer success rows |
