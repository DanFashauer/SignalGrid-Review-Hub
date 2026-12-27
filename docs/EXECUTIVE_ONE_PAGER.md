# Executive One-Pager

**The right access for every worker on every shared device, decided at the moment of use, with a record you can replay.**

**Contact:** Dan Fashauer, Founder — hello@signalgrid.app · signalgrid.app

**Status:** corrected 2026-12-25 to `docs/POSITIONING.md`, DR-069 (buyer) and DR-070
(one-line description). This edit names the buyer, updates the step-up and proof wording,
calls the segment size an assumption, removes statements that had no source and adds a
claim trace. The previous version, dated 2026-08-23, is superseded.

SignalGrid is **an access-decision service** embedded invisibly in the apps your staff
already use on shared frontline devices. Before a sensitive action, the host app asks and
gets one answer: allow, step_up, restrict, or deny. Your existing systems remain the
systems of record. SignalGrid reads their evidence and writes to none of them.

## What it decides on at Limited GA

Three signals, all from one source, your device-management evidence:

1. **Device compliance**, read-only.
2. **Whether that compliance answer is still current.** A "compliant" record can be out
   of date.
3. **Whether the device may act on its own authority right now.**

Missing or stale signals **tighten** the answer, never loosen it. Every verdict carries
reproducible evidence an operator can audit.

## Who it is for

**The buyer is IT and security leadership**: the people who own identity, device
management and security, up to the CIO and CISO. Hospitals come first.

We start with organizations that have **limited IT staff or limited resources** and run
shared frontline devices. Our working assumption is 75–1,000 employees and 1–10 people in
IT. We have not yet confirmed that size with evidence.

This page is also for design partners and pre-seed investors.

## The problem

Identity, device management and applications are often owned by different teams, so no
single administrator can make the whole chain work. A device record can say "compliant"
without showing how old that answer is. The workflow still needs one answer: *should this
action, on this device, right now, proceed?*

## Step-up

When the answer is step_up, your app runs the prompt with your existing authenticator.
SignalGrid can verify the passkey result and record it beside the decision. The decision
itself is never rewritten, and SignalGrid runs no MFA of its own.

## The pilot

30–45 days in shadow mode, read-only, on 25–100 shared endpoints and one workflow.
SignalGrid computes and records each verdict and blocks nothing. The pilot is free.

## Proof status

The decision core is deterministic, and its standard proofs run on made-up test data. We
have also run live proofs against real Fleet, Keycloak and Wazuh servers, and checked one
data format against a real FreeRADIUS server. **These live runs were in a lab, and they are
not continuous.**

- **Fleet, with a real osqueryd agent.** The live proof is in the repository.
- **Keycloak and Wazuh.** Each has a live proof in the repository. Wazuh threat signals
  are not in Limited GA.
- **FreeRADIUS.** One recorded check of the data format, not a proof that can be re-run.
  Network signals are not in Limited GA.

The live proofs refuse to pass without a real server. One identity proof, against an
OpenID Connect provider started inside the test, does run in our automated checks.

Microsoft Entra/Intune is on the roadmap as the enterprise connector: implemented,
wire-hardened, and awaiting a customer tenant. It still needs a check against a real
tenant. Our first ten live checks each found some difference between test data and the
real system.

## Not in Limited GA

Location, badges, custody, network and threat signals are roadmap. Code and proofs for
them exist in the public repository, but they do not ship at Limited GA.

## Boundaries

- SignalGrid is not an MDM: it never enrolls, configures, locks or wipes a device, and it
  cannot enforce anything on the device itself. That is your MDM's job on a supervised
  device.
- It is not an identity provider: it does not authenticate users or hold identities.
- It is not an EDR or a SIEM: it detects nothing and investigates nothing.
- Patient lookup, clinical rules and other domain safety stay in the host application.

## What is not claimed

No production readiness, compliance certification, regulatory approval, vendor
partnership, endorsement, acquisition outcome, valuation, or financial promise. For
regulated verticals, a human compliance review is required and is not something this
project substitutes for. Live integrations against a customer's own systems require
separate sandbox validation and the owner's approval.

**Limited GA target: 2027-02-04.**

## Claim trace

| Statement on this page | Source |
| --- | --- |
| The opening line | [`POSITIONING.md`](POSITIONING.md), "One-line description"; DR-070 in [`DECISION_RECORDS.md`](DECISION_RECORDS.md) |
| An access-decision service, embedded in your apps, four answers | [`POSITIONING.md`](POSITIONING.md), "The label question" and § 2 |
| Existing systems stay the systems of record; reads only, writes to none | [`POSITIONING.md`](POSITIONING.md) § 3 and "Claim-to-proof trace"; [`PURPOSE.md`](PURPOSE.md), "Mission" |
| Three signals from one source | [`POSITIONING.md`](POSITIONING.md) § 1 and § 2; `scripts/launch-profile.mjs`, `signal-kinds` |
| A "compliant" record can be out of date | `scripts/launch-profile.mjs`, `device-management-health` |
| Missing or stale signals tighten; evidence an operator can audit | [`POSITIONING.md`](POSITIONING.md) § 2 |
| The buyer is IT and security leadership, for the CIO and CISO | [`PURPOSE.md`](PURPOSE.md), "Economic buyer"; DR-069 |
| Hospitals first | [`PURPOSE.md`](PURPOSE.md), "Mission" |
| Limited IT staff or resources; 75–1,000 employees, 1–10 in IT | DR-012 in [`DECISION_RECORDS.md`](DECISION_RECORDS.md), as the target |
| The size is an assumption, not confirmed | [`ICP_EVIDENCE.md`](company/ICP_EVIDENCE.md), "What is NOT established" |
| Design partners and pre-seed investors | `docs/pitch-deck.html`, first slide |
| Different teams own the systems; no single administrator | [`PURPOSE.md`](PURPOSE.md) § 2 |
| Your app runs the prompt; SignalGrid can verify the passkey result and records it; the decision is never rewritten; no MFA | [`POSITIONING.md`](POSITIONING.md) § 3; `scripts/launch-profile.mjs`, the two `/v1/decisions/{id}/step-up` routes |
| Pilot length, shadow mode, size, read-only, free | [`PILOT_PACKAGE.md`](PILOT_PACKAGE.md), "What you get" and "What it costs you" |
| Deterministic core, proofs on test data | [`WHAT_SIGNALGRID_DOES_TODAY.md`](WHAT_SIGNALGRID_DOES_TODAY.md), "What is deterministic and fixture-backed" |
| Fleet run live with a real osqueryd agent | DR-012; `scripts/src/live-fleet-proof.ts` |
| Keycloak run live | [`KEYCLOAK_LIVE_INTEGRATION.md`](KEYCLOAK_LIVE_INTEGRATION.md); `scripts/src/live-keycloak-proof.ts` |
| Wazuh run live | `scripts/src/live-edr-proof.ts` |
| FreeRADIUS checked once | [`RADIUS_NAC_LIVE_SHAPE_CHECK.md`](RADIUS_NAC_LIVE_SHAPE_CHECK.md), "Status" |
| Lab runs, not continuous; no pass without a server | `scripts/run-live-lanes.sh`; [`FALSE_CLAIMS.json`](agent/FALSE_CLAIMS.json), `live-vendor-proofs-run-in-ci` |
| The identity proof in the automated checks | `scripts/src/live-idp-proof.ts`; `.github/workflows/review-hub-ci.yml`, "Live IdP proof" |
| Microsoft Entra/Intune status | [`POSITIONING.md`](POSITIONING.md) § 2; DR-012 |
| One check against a real tenant still owed; ten live checks, ten differences | DR-013 in [`DECISION_RECORDS.md`](DECISION_RECORDS.md) |
| Location, badges, custody, network and threat are not in Limited GA | [`POSITIONING.md`](POSITIONING.md), "Status"; `scripts/launch-profile.mjs`, `deferred` lists |
| Every line under "Boundaries" | [`POSITIONING.md`](POSITIONING.md) § 3 |
| What is not claimed; private validation first | [`PUBLIC_MESSAGING_GUARDRAILS.md`](PUBLIC_MESSAGING_GUARDRAILS.md) |
| A compliance claim needs a human review first | [`SECURITY_REVIEW_PACKAGE.md`](SECURITY_REVIEW_PACKAGE.md), "Compliance is not claimed" |
| Limited GA target date | `scripts/launch-profile.mjs`, `TARGET` |
