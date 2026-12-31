# Clinic pilot: what does it touch?

**DRAFT, not in use: needs the owner's approval before it is shown to a prospect.**

For the person who runs IT at a clinic, outpatient or home health provider with shared tablets or carts.

## What it is

The right access for every worker on every shared device, decided at the moment of use, with a record you can replay.

## The problem

A scenario, not something we observed at a clinic: a shared tablet on a cart is marked "compliant" in your
device-management system. It last checked in 40 hours ago. The next person picks it up and opens a chart. The record
still says "compliant", and nothing says how old that answer is.

SignalGrid counts a record as current for 24 hours after the device's last check-in. Past that, "compliant" alone is not
enough: the answer is step_up, which asks for one more check. A tablet that checked in 8 hours ago still counts as
current.

## What the pilot does

- Runs in shadow mode: it works out allow, step_up, restrict or deny, records why, and blocks nothing.
- Read-only, on 25 to 100 shared endpoints, one workflow and one device-management source.
- Takes 30 to 45 days, with one 45-minute setup session, one mid-point check-in and one results readout.
- The pilot is free.

## What it touches

**Does it write to any of our systems?** No.

**Does it enforce anything on the device?** No. That stays your MDM's job.

**Does it read patient records?** No. It does not read clinical, financial or HR records either. The answer is computed
from device evidence, whether the person's account is enabled, and how sensitive the workflow is.

**Does it read data about our staff?** Yes, with Microsoft as the source. It reads your managed devices (each device's
whole record, including its user), your directory's users (ID, sign-in name, and whether the account is enabled), and
the users Microsoft has flagged as risky (ID, risk level and risk state). Those lists cover your whole tenant, not only
the devices in the pilot.

**What access do you need?** A read-only service account on your device-management source. With Microsoft as the source,
that account also needs read access to your directory's users and risky users.

**What does a decision record hold about a worker?** A reference for the person and one for the device, the workflow,
the exact time, the answer and the reasons for it. The evidence behind the answer is saved with it, including whether
the person's account is enabled. Together these show which device someone used, for what and when. A reference is not a
name, but it is still personal data. If your app sends extra text with a request, that text is stored too, so send
references, never names or email addresses.

**Can we have a worker's records deleted?** Not today. A deletion path for persisted records is not yet built for you
to use: code that erases one person's decision records exists, but no service offers it and nothing runs it for a
customer. Our automated tests run its database commands against a throwaway Postgres with sample data; no customer data
was ever in it. Those tests also report 6 known gaps, not yet fixed: when a database command fails part-way, records can
be gone without an audit record. The audit ledger is append-only and is not erased.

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
| A "compliant" record 40 hours old gets step_up; a record is current for 24 hours | [`PILOT_DEMO_RUN_SHEET.md`](PILOT_DEMO_RUN_SHEET.md), step 3 and "Claim trace"; `lib/signalgrid-core/src/util.ts`, `FRESH_WINDOW_HOURS`; `lib/signalgrid-core/src/policy.ts`, rule `posture-stale` |
| Shadow mode, size, length, time, price, how to stop | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What you get", "What it costs you" and "What we will never do during the pilot" |
| No writes, no enforcement, no clinical, financial or HR record access, read-only account | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What we will never do during the pilot" and "What it costs you" |
| With Microsoft as the source: managed devices, directory users and risky users are read, for the whole tenant | `lib/integrations/src/integrations/graph/posture-connector.ts`, `listManagedDevices`, `listUsers` and `listRiskyUsers`: none of the three requests has a filter, and the device request does not limit the fields |
| With Microsoft as the source, the account also needs read access to directory users and risky users | [`MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md`](../connectors/MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md), "Scopes to grant"; `artifacts/api-server/src/lib/core.ts`, `permissionScope` |
| The answer uses device evidence, whether the account is enabled, and how sensitive the workflow is | `lib/signalgrid-core/src/policy.ts`, fields `identityEnabled` and `workflowRiskTier` |
| Person, device, workflow, time, answer and reasons in the record; account state in the saved evidence | `lib/signalgrid-core/src/types.ts`, `Decision` (`identityId`, `deviceId`, `workflowId`, `createdAt`) and `DecisionEvidence` (`identityEnabled`) |
| References are personal data; extra text is stored; deletion | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md), the 2026-09-18 section and "Per-store inventory" |
| The deletion code is tested against a throwaway Postgres with sample data; 6 known gaps when a command fails part-way | `scripts/src/decision-store-pg-proof.ts`, part 9: its output prints 6 lines that start with "KNOWN GAP"; `.github/workflows/review-hub-ci.yml`, step "Durable decision-store proof on Postgres" |
| Fleet and Intune wording | [`POSITIONING.md`](../POSITIONING.md) § 2 |
| The Fleet runs were in a lab | [`FLEET_LIVE_INTEGRATION.md`](../FLEET_LIVE_INTEGRATION.md) |
| Not an MDM, not a sign-in product, clinical rules stay in your apps | [`POSITIONING.md`](../POSITIONING.md) § 3 |
| No certification | [`SECURITY_REVIEW_PACKAGE.md`](../SECURITY_REVIEW_PACKAGE.md), "Compliance is not claimed" |
| No customers | [`ROLE_ACTIVATION_MATRIX.md`](ROLE_ACTIVATION_MATRIX.md), customer success rows |
