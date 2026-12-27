# Pilot questions and answers

**DRAFT, not in use: needs the owner's approval before any answer is sent to a prospect.**

Each answer can be pasted into an email. The source line under it is for us, not for the prospect. The claim
trace at the end lists every factual statement.

## 1. What does it read, and can it change anything in our systems?

SignalGrid reads device-management evidence, read-only: whether a device is compliant, whether that answer is
still current, and whether the device may act on its own authority right now. With Microsoft as the source, it
reads three lists: your managed devices (each device's whole record, including its user, ownership and
enrollment), your directory's users (ID, sign-in name, and whether the account is enabled), and the users
Microsoft has flagged as risky (ID, risk level and risk state). The pilot never writes to your systems.

Source: [`POSITIONING.md`](../POSITIONING.md) § 2 and § 3, [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md),
[`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts)

## 2. Will it block our staff during the pilot?

No. The pilot runs in shadow mode: SignalGrid works out allow, step_up, restrict or deny, records the
evidence, and blocks nothing.

Source: [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md)

## 3. Does it replace our MDM or our identity provider?

No. SignalGrid is not an MDM and not an identity provider: it does not enroll, lock or wipe devices, sign
users in or run MFA. When its answer is step_up, your app handles that with your existing sign-in tools.

Source: [`POSITIONING.md`](../POSITIONING.md) § 3

## 4. We run Fleet, Intune or Jamf. Does it work with ours?

SignalGrid cannot read your Fleet today. The Microsoft Entra/Intune connector is built and on the roadmap,
and has not yet run against a customer tenant. Fleet, Intune or Jamf stays your management system.

Source: [`core.ts`](../../artifacts/api-server/src/lib/core.ts), [`POSITIONING.md`](../POSITIONING.md) § 2 and § 3

## 5. What do you store about our people?

A record of each decision and the evidence behind it, sessions, and an audit log, which refer to people and
devices by ID. With Microsoft as the source, a person's ID can be their sign-in name if no user ID is
available. The app that asks for a decision can also send free text in a field called `requestContext`, which
is kept with the decision, so it should send references only. If you enroll passkeys for step-up, we also keep
the passkey credential registered for each person.

Source: [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md) "Per-store inventory",
[`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts),
[`store.ts`](../../lib/webauthn/src/webauthn/store.ts)

## 6. Can you delete our data afterwards?

Not today. A way to delete stored records is not yet built into the running product, so please do not share
anything with us that you would need removed.

Source: [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md),
[`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md), section dated 2026-09-18

## 7. Do you hold SOC 2 or HIPAA certification, and have you had a penetration test?

No to each. We hold no SOC 2 certification and no HIPAA attestation, and no penetration test has been performed.

Source: [`SECURITY_QUESTIONNAIRE_PACK.md`](../SECURITY_QUESTIONNAIRE_PACK.md)

## 8. Where does it run?

We agree that with you at the scoping session. Hosted, self-hosted and isolated setups are designed, but none
is offered as a live service today.

Source: [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "How organizations run it"

## 9. What does it cost, during the pilot and after?

The pilot is free. Pricing after the pilot is not yet decided.

Source: [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What it costs you"

## 10. Who else uses it?

Nobody yet: we have no customers. The code, its proofs and our security review package are public, so you can
check them yourself: https://github.com/DanFashauer/SignalGrid-Review-Hub

Source: [`PILOT_CLINIC_ONE_PAGER.md`](PILOT_CLINIC_ONE_PAGER.md),
[`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "Why trust a company this small"

## Claim trace

| Q | Statement | Source |
| --- | --- | --- |
| 1 | Reads device-management evidence, read-only | [`POSITIONING.md`](../POSITIONING.md) § 3 |
| 1 | Three signals: compliance, whether it is current, local authority | [`POSITIONING.md`](../POSITIONING.md) § 2 |
| 1 | With Microsoft: reads managed devices, whole record (the request selects no fields) | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `listManagedDevices` |
| 1 | With Microsoft: reads directory users (ID, sign-in name, account enabled) | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `listUsers` |
| 1 | With Microsoft: reads flagged risky users (ID, risk level, risk state) | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `listRiskyUsers` |
| 1 | The pilot never writes to the prospect's systems | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "How organizations run it" |
| 2 | Shadow mode; four verdicts; evidence recorded; nothing blocked | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What you get" |
| 3 | Not an MDM: no enrolling, locking or wiping | [`POSITIONING.md`](../POSITIONING.md) § 3 |
| 3 | Not an identity provider: no sign-in or MFA; the app satisfies step_up | [`POSITIONING.md`](../POSITIONING.md) § 3 |
| 4 | The served API's only estate source is Microsoft Graph, not Fleet | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `EstateRead` |
| 4 | Entra/Intune connector: built, on the roadmap, awaiting a customer tenant | [`POSITIONING.md`](../POSITIONING.md) § 2 |
| 4 | Fleet, Intune or Jamf remain the management plane | [`POSITIONING.md`](../POSITIONING.md) § 3 |
| 5 | Stores decisions, evidence snapshots, sessions and an audit ledger, by reference | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md) "Per-store inventory" |
| 5 | The person's reference can fall back to the sign-in name | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `subjectId` |
| 5 | `requestContext` is caller-supplied free text kept with the decision | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md) "Per-store inventory" |
| 5 | An enrolled passkey credential is kept per person | [`store.ts`](../../lib/webauthn/src/webauthn/store.ts), `addCredential` |
| 6 | No deletion path for stored records in the running product | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What we will never do"; [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md) 2026-09-18, "No route serves any of this" |
| 7 | No SOC 2 or HIPAA certification; no penetration test | [`SECURITY_QUESTIONNAIRE_PACK.md`](../SECURITY_QUESTIONNAIRE_PACK.md), both rows |
| 8 | Run location agreed at scoping; three shapes designed; none live | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "How organizations run it" |
| 9 | Pilot free; later pricing undecided | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What it costs you" |
| 10 | No customers | [`PILOT_CLINIC_ONE_PAGER.md`](PILOT_CLINIC_ONE_PAGER.md) |
| 10 | Code, proofs and security review package are public | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "Why trust a company this small" |
