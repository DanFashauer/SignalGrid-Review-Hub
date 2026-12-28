# SignalGrid voice sheet

The words to use, the words to avoid and what to say instead, in one page. Every line here is copied from a
ratified source and cites it. **The cited sources win on any disagreement**; when this page and its source
differ, the source is right and this page is fixed. This page adds no rule of its own and coins no category
name (DR-019, DR-020). It is the voice half of [`BRAND_STYLE.md`](BRAND_STYLE.md) § Voice.

## Use

Quote these lines as written. Do not paraphrase them.

**The product sentence** ([`docs/PURPOSE.md`](../PURPOSE.md) § 2, canonical under DR-020):

> **SignalGrid connects the systems a company already runs - access control,
> identity, device management, location, applications, ticketing, the legacy ones
> never built to talk to each other included - into one grid that decides and acts
> on the person's behalf.**

[`docs/POSITIONING.md`](../POSITIONING.md) § 1 says this sentence is the product, not the Limited GA scope:
"never quote §2 as the company description". For what ships today, use the POSITIONING § 2 text.

**The one-line description** (DR-070, [`docs/POSITIONING.md`](../POSITIONING.md)):

> The right access for every worker on every shared device, decided at the moment of use, with a record you can replay.

**The cold-reader descriptor** ([`docs/POSITIONING.md`](../POSITIONING.md), "The label question"): "an
access-decision service". It is a description, not a category claim.

**The five values** ([`docs/PURPOSE.md`](../PURPOSE.md) § Mission, DR-069):

- Trust is earned, never assumed.
- Security without workflow friction.
- Operational clarity over tool sprawl.
- Real-world context matters.
- Build for resilience and accountability.

## Avoid, and say instead

Each row comes from the source named in its last column. The phrases in the first column are listed here
only so they can be caught.

| Avoid | Say instead | Source |
| --- | --- | --- |
| A coined category name for SignalGrid | Describe it by what it does; for a cold reader, "an access-decision service" | DR-019, DR-020; `docs/POSITIONING.md` "The label question" |
| The product sentence in your own words | The product sentence, quoted from `docs/PURPOSE.md` § 2 | DR-019 rule 1; `docs/POSITIONING.md` § 1 ("quoted, never paraphrased") |
| "a decision gate" as the description of SignalGrid | The product sentence: a decision is the trigger for a cascade, not the output | `docs/POSITIONING.md` § 1 ("Corrected 2026-09-02"); DR-020 |
| "production-ready" | "SignalGrid is in pre-announcement/category-building with public-safe fixture-backed proof." | `docs/PUBLIC_MESSAGING_GUARDRAILS.md`, "Phrases to avoid publicly" and "Safe framing patterns" |
| Avoid: "certified", "compliant", "HIPAA compliant", "SOC 2 certified", "MFi certified" | "SignalGrid is not presented as a compliance certification or attestation." | `docs/PUBLIC_MESSAGING_GUARDRAILS.md`, "Phrases to avoid publicly" and "Safe framing patterns" |
| "partnered with" | "X-like systems are candidate signal categories only unless a formal partnership is approved and public." | `docs/PUBLIC_MESSAGING_GUARDRAILS.md`, "Safe framing patterns" |
| "customer-proven" | "design-partner conversation", "pre-announcement" | `docs/PUBLIC_MESSAGING_GUARDRAILS.md`, "Phrases to avoid publicly" and "Safer alternatives" |
| Avoid: "replaces Intune", "replaces Jamf", "replaces MDM", "replaces IAM", "replaces ServiceNow", "replaces Imprivata" | "SignalGrid explores orchestration above systems of record; source systems remain external." | `docs/PUBLIC_MESSAGING_GUARDRAILS.md`, "Phrases to avoid publicly" and "Safe framing patterns"; `docs/POSITIONING.md` § 3 |
| "live Microsoft Graph integration", "live Apple integration", "live PACS/locker integration" | "SignalGrid has a fixture-backed Microsoft Graph sandbox proof and any live integration would require separate private validation." | `docs/PUBLIC_MESSAGING_GUARDRAILS.md`, "Phrases to avoid publicly" and "Safe framing patterns" |
| Avoid: "autonomous production remediation" | "High-risk actions remain simulated or approval-required." | `docs/PUBLIC_MESSAGING_GUARDRAILS.md`, "Phrases to avoid publicly" and "Safe framing patterns" |
| A capability outside the `launch` class, stated in the present tense | Leave it out of outward copy, or say it in the roadmap, never in the present tense | `docs/brand/BRAND_STYLE.md` § Voice; `docs/POSITIONING.md`, "Claim-to-proof trace" |
| An adjective where a measured figure exists | "Prefer a number the repository proved over an adjective." | `docs/brand/BRAND_STYLE.md` § Voice |

## Before and after

Three short rewrites to the rules above. The "after" lines are quoted from, or built only from, the
sources cited.

**Headline.**
- Before (avoid): "The production-ready, HIPAA compliant platform that replaces MDM."
- After: "SignalGrid, an access-decision service embedded in the apps your staff already use."
  (the cold-reader example, quoted from `docs/POSITIONING.md`, "The label question")

**One-line product description.**
- Before (avoid): "A certified decision gate, customer-proven and partnered with the identity vendors you know."
- After: "The right access for every worker on every shared device, decided at the moment of use, with a
  record you can replay." (DR-070)

**Outreach opener.**
- Before (avoid): "We have a live Microsoft Graph integration and autonomous production remediation; can we book a
  demo of the rollout?"
- After: "We are building SignalGrid, an access-decision service, in pre-announcement with fixture-backed
  proof. Your systems remain the systems of record. Would you share comparison notes or have a
  design-partner conversation?" (built from "Safer alternatives" and the "Pre-post checklist" in
  `docs/PUBLIC_MESSAGING_GUARDRAILS.md`)

Before anything leaves the repository, run the "Pre-post checklist" in
[`docs/PUBLIC_MESSAGING_GUARDRAILS.md`](../PUBLIC_MESSAGING_GUARDRAILS.md). This page is a reference; it is
not sent, posted or published anywhere.
