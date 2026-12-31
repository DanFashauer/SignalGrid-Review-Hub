# Security summary for the pilot

**DRAFT, not in use: needs the owner's approval before it is shown to a prospect.**

For the person who reviews security before a pilot starts. This is the short version. The full version is the
[security review package](../SECURITY_REVIEW_PACKAGE.md). No independent security review has been done.

## What it is

SignalGrid is an access-decision service for shared frontline devices. It reads evidence about the device and the
person's account, and answers allow, step_up, restrict or deny, with the evidence behind the answer. It does not carry
the answer out. Your app and your own systems do that.

The most restrictive rule that applies wins. If critical evidence is missing or degraded, the answer is never a silent
allow.

## What it touches

**Does it write to our systems?** The parts that read your systems supply evidence only, and your systems stay the
systems of record. High-risk actions are simulated and recorded, never run on a source system.

**Can it send data out?** Code for it exists: six groups of adapters can send, for example, a ticket or a security
event. Nothing in the product uses them today. Only our tests and demos do.

**Does it call other systems by default?** No. Every default run uses made-up sample data. A live call needs three
things together: a beta or production tier, a switch that someone must turn on, and the credential the
receiving system asks for. Where that system asks for none, the first two still apply.

**What will the pilot read from us?** That is in the [pilot package](../PILOT_PACKAGE.md), under "What we will never do
during the pilot". It includes data about your staff, so read it together with this page.

## What data it holds

| Record | What it holds about a person |
| --- | --- |
| Decisions | A reference for the person and one for the device, the reasons, and any extra text your app sends |
| Evidence | What the decision was based on. It repeats the references and can hold device identifiers |
| Sessions | A reference for the person and one for the device |
| Audit ledger | Who did what. The "who" can be a person's reference |

- **References, not always anonymous.** SignalGrid's own fields hold references. With Microsoft as the source, the
  person's reference can be their sign-in name if no user ID is available. Treat every reference as personal data.
- **Extra text can hold a name too.** If your app sends a name or an email address as extra text, it is stored. Send
  references only.
- **How long is it kept?** No retention period is in force today. An expired session stops being valid, but its row
  stays.
- **Can you delete a person's records?** Not as a service today, and nothing runs it for you. Code for it exists. Its
  SQL runs in our automated checks against a throwaway Postgres with sample data, never with real customer data. That
  test reports 6 known gaps: when a statement fails part-way, records can be gone without an audit record. The audit
  ledger only grows and is never edited.
- **Can we export our own data?** Not by yourself today. There is an export command for the operator, for the audit
  ledger only, and it cannot separate one customer from another.

## What you can check yourself

This repository is public ([`NOTICE`](../../NOTICE)). The private core is not in it, so these checks don't cover that
part. With Node 22, run `pnpm install` in a copy of the repository, then these commands from its top folder:

| Question | Command | What it does not show |
| --- | --- | --- |
| Does missing evidence tighten the answer? | `pnpm run proof:signalgrid-core` | It runs a fixed set of cases, not every possible one |
| Can one customer read another's records? | `pnpm run proof:isolation-scope` | It tests the decision core with sample customers |
| Can anything be sent without those conditions? | `pnpm run proof:emit-gate` | It covers the adapters that send, on sample data |
| Does any connector call out without that check? | `pnpm run guard:ungated-fetch` | It reads the code. It can't prove the check is reached on every path |
| Which fields could leave? | `node scripts/check-emit-payload-discipline.mjs` | It can't see what an app puts into the open fields |
| Do the links and commands in the full package still work? | `node scripts/check-assessor-package.mjs` | Whether the package is right |

Section 6 of the full package lists where we would attack first. Section 7 lists the limits we know.

## What this is not

- **Not independently reviewed.** Nobody outside the project has assessed it. This page and the full package are
  preparation for that.
- **Not certified.** We claim no HIPAA, SOC 2, ISO, FedRAMP or other certification.
- **Not in production.** There is no production deployment, no real tenant and no customer data. All evidence comes from
  sample data.
- **Not a replacement** for your identity, device-management, security-monitoring or ticketing systems.
- **Not a control on the device.** Restricting apps or locking a device to one app needs your device management.

Found a problem? [`SECURITY.md`](../../SECURITY.md) says how to report it.

## Claim trace

| Claim on this page | Source |
| --- | --- |
| "an access-decision service" | [`VOICE.md`](../brand/VOICE.md), "The cold-reader descriptor" |
| Four answers, evidence behind them, does not carry the answer out | [`SECURITY_REVIEW_PACKAGE.md`](../SECURITY_REVIEW_PACKAGE.md) § 1 |
| Device and account evidence; most restrictive rule wins; never a silent allow | [`WHAT_SIGNALGRID_DOES_TODAY.md`](../WHAT_SIGNALGRID_DOES_TODAY.md), "What the deterministic core evaluates today" and "The four outcomes" |
| Adapters supply evidence only; your systems stay the systems of record; high-risk actions are simulated | [`WHAT_SIGNALGRID_DOES_TODAY.md`](../WHAT_SIGNALGRID_DOES_TODAY.md), "What is deterministic and fixture-backed" |
| Six groups of adapters can send; only tests and demos use them | [`SECURITY_REVIEW_PACKAGE.md`](../SECURITY_REVIEW_PACKAGE.md) § 2; [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md), "Data that LEAVES the system"; [`demo-live.ts`](../../scripts/src/demo-live.ts) for a demo |
| Sample data by default; three conditions for a live call | [`SECURITY_REVIEW_PACKAGE.md`](../SECURITY_REVIEW_PACKAGE.md) § 3; [`emit-gate.ts`](../../lib/integrations/src/integrations/adapters/emit-gate.ts) |
| The pilot reads data about staff | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What we will never do during the pilot" |
| The four records; references are personal data; extra text; expired sessions stay | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md), "The one-paragraph truth" and "Per-store inventory" |
| The reference can be the sign-in name | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `subjectId` |
| No retention period in force; deletion code exists, nothing runs it; the ledger is never edited | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md), the 2026-09-18 section |
| The deletion SQL runs in our automated checks on a throwaway Postgres; 6 known gaps when a statement fails | [`decision-store-pg-proof.ts`](../../scripts/src/decision-store-pg-proof.ts), part 9, lines printed as `KNOWN GAP`; [`review-hub-ci.yml`](../../.github/workflows/review-hub-ci.yml), "Durable decision-store proof on Postgres" |
| Export only for the operator, without a customer filter | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md), "What this means for claims" |
| This repository is public; the private core is not in it | [`NOTICE`](../../NOTICE), opening paragraph; [`SECURITY_REVIEW_PACKAGE.md`](../SECURITY_REVIEW_PACKAGE.md) § 2, "Explicitly out of scope, and why" |
| Node 22, then `pnpm install` | [`SECURITY_REVIEW_PACKAGE.md`](../SECURITY_REVIEW_PACKAGE.md) § 5; [`package.json`](../../package.json), `engines` |
| Where to attack first, and the known limits | [`SECURITY_REVIEW_PACKAGE.md`](../SECURITY_REVIEW_PACKAGE.md) § 6 and § 7 |
| How to report a problem | [`SECURITY.md`](../../SECURITY.md), "Reporting a vulnerability" |
| What the core and isolation commands show | [`SECURITY_REVIEW_PACKAGE.md`](../SECURITY_REVIEW_PACKAGE.md) § 5; [`isolation-scope-proof.ts`](../../scripts/src/isolation-scope-proof.ts) |
| What the three sending checks show | [`SECURITY_REVIEW_PACKAGE.md`](../SECURITY_REVIEW_PACKAGE.md) § 3; [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md), "What is GATED and what is REPORTED" |
| What the package check shows | [`check-assessor-package.mjs`](../../scripts/check-assessor-package.mjs), its closing output |
| No independent review, no certification, no production deployment, tenant or customer data | [`SECURITY_REVIEW_PACKAGE.md`](../SECURITY_REVIEW_PACKAGE.md), opening status and § 7 |
| Not a replacement | [`WHAT_SIGNALGRID_DOES_TODAY.md`](../WHAT_SIGNALGRID_DOES_TODAY.md), "Non-claims" |
| Device control needs device management | [`SECURITY_REVIEW_PACKAGE.md`](../SECURITY_REVIEW_PACKAGE.md) § 2, "Anything MDM-enforced" |
