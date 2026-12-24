# Clinic pilot: what does it touch?

**DRAFT, not in use: needs the owner's approval before it is shown to a prospect.**

For the person who runs IT at a clinic, outpatient or home health provider with shared tablets or carts.

## What it is

The right access for every worker on every shared device, decided at the moment of use, with a record you can replay.

## The problem

A scenario, not something we observed at a clinic: a shared tablet on a cart is marked "compliant" in your
device-management system. It has not checked in for hours. The next person picks it up and opens a chart. The record
still says "compliant", and nothing says how old that answer is.

## What the pilot does

- Runs in shadow mode: it works out allow, step_up, restrict or deny, records why, and blocks nothing.
- Read-only, on 25 to 100 shared endpoints, one workflow and one device-management source.
- Takes 30 to 45 days, with one 45-minute setup session, one mid-point check-in and one results readout.
- The pilot is free.

## What it touches

**Does it write to any of our systems?** No.

**Does it enforce anything on the device?** No. That stays your MDM's job.

**Does it read patient records?** No. No clinical, financial or personal record access: verdicts are computed from
device evidence.

**What access do you need?** A read-only service account on your device-management source.

**What does a decision record hold about a worker?** A reference for the person and one for the device, the answer
and the reasons for it. A reference is not a name, but it is still personal data. If your app sends extra text with a
request, that text is stored too, so send references, never names or email addresses.

**Can we have a worker's records deleted?** Not today. A deletion path for persisted records is not yet built for you
to use: code that erases one person's decision records exists and is tested in memory, but nothing runs it, and it has
not been run against a real database. The audit ledger is append-only and is not erased.

**Can we stop?** Yes, with one email.

## What it works with

Device compliance, read-only from your device-management source — proven live against Fleet, the management plane lean
IT teams actually run, with Microsoft Entra/Intune as the enterprise connector on the roadmap (implemented,
wire-hardened, awaiting a customer tenant). The live Fleet runs were in a lab.

## What it is not

- Not an MDM: it never enrolls, configures, locks or wipes a device.
- Not a sign-in product: it does not authenticate users, hold identities or run MFA.
- Not certified. We hold no HIPAA, SOC 2, ISO or other certification.
- Not in use at any customer. There are no customers yet.
- Not where patient lookup or clinical rules live. Those stay in your own apps.

## One question for you

When a shared tablet last opened a chart, could you say how old its "compliant" answer was?

## Claim trace

| Claim on this page | Source |
| --- | --- |
| The line under "What it is" | [`POSITIONING.md`](../POSITIONING.md), DR-070 |
| A "compliant" record with an old check-in gets a tighter answer | [`PILOT_DEMO_RUN_SHEET.md`](PILOT_DEMO_RUN_SHEET.md) |
| Shadow mode, size, length, time, price, how to stop | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What you get", "What it costs you" and "What we will never do during the pilot" |
| No writes, no enforcement, no record access, read-only account | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What we will never do during the pilot" and "What it costs you" |
| What a decision record holds; deletion | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md), the 2026-09-18 section and "Per-store inventory" |
| Fleet and Intune wording | [`POSITIONING.md`](../POSITIONING.md) § 2 |
| The Fleet runs were in a lab | [`FLEET_LIVE_INTEGRATION.md`](../FLEET_LIVE_INTEGRATION.md) |
| Not an MDM, not a sign-in product, clinical rules stay in your apps | [`POSITIONING.md`](../POSITIONING.md) § 3 |
| No certification | [`SECURITY_REVIEW_PACKAGE.md`](../SECURITY_REVIEW_PACKAGE.md), "Compliance is not claimed" |
| No customers | [`ROLE_ACTIVATION_MATRIX.md`](ROLE_ACTIVATION_MATRIX.md), customer success rows |
