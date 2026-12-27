# SignalGrid — Competitive Battlecard

> **Audience:** sales / founder-led selling. **Source of truth:** the cited
> evaluations in this repo — [`MARKET_LANDSCAPE.md`](./MARKET_LANDSCAPE.md),
> [`COMPETITIVE_OLOID.md`](./COMPETITIVE_OLOID.md),
> [`COMPETITIVE_IMPRIVATA.md`](./COMPETITIVE_IMPRIVATA.md),
> [`COMPETITIVE_TELEPORT.md`](./COMPETITIVE_TELEPORT.md),
> [`COMPETITIVE_ENTRA.md`](./COMPETITIVE_ENTRA.md),
> [`COMPETITIVE_SGNL.md`](./COMPETITIVE_SGNL.md) and
> [`ORCHESTRATION_ADJACENCY.md`](./ORCHESTRATION_ADJACENCY.md). What we say about
> SignalGrid is traced in the [claim trace](#claim-trace) at the end. **Rule of the card:**
> be honest. We win by being *narrow and true*, not by claiming everything. Never
> overclaim custody certainty, compliance, or novelty on "step-up." Where a
> competitor already wins, say so and reframe.
>
> **Visual version:** a self-contained, theme-aware HTML rendering of this card is
> at [`competitive-battlecard.html`](../competitive-battlecard.html) (open in a
> browser). It has not had the corrections made here. Where the two differ, use
> this page.
>
> **What ships at Limited GA:** four verdicts from three signals (device compliance,
> whether that answer is current, and local authority). Custody, badge, tamper and
> security baseline are roadmap. If one comes up, say "roadmap" in the same sentence.

---

## 1. The 10-second frame

> **"When a worker takes a sensitive action on a *shared* device, your app asks SignalGrid one question: *should this go ahead, on this device, right now?* It answers allow, step-up, restrict or deny from three signals: whether your device management says the device is compliant, whether that answer is still current, and whether the device may act on its own authority. If the 'compliant' answer is out of date, the verdict tightens. We read your device management; we don't replace it."**

- **Lead with freshness.** It is our strongest true point: a "compliant" answer that is stale or expired gets a step-up, and a missing one gets a restrict. We have not checked how each competitor handles an out-of-date answer, so ask the buyer; do not say others fail at it.
- **Words to USE:** access-decision service (a description, not a category name) · decision at the moment of use · shared-device workflow · sits on top of what you already run.
- **Trap phrases to AVOID** (they hand the frame to a competitor): "device trust," "just-in-time access," "infrastructure identity" (→ Teleport); "passwordless login," "badge tap," "kill shared passwords" (→ OLOID); "badge SSO," "tap-and-go," "EPCS" (→ Imprivata). We are **not** an auth product.

---

## 2. Three hypotheses to test (none verified unique)

Every serious player now says "runtime access decision," "device trust," "step-up." Those words set nothing apart. Below are three things we want to test as differentiators. None is verified unique, and `docs/PURPOSE.md` forbids claiming a moat before deployment creates one. The shared clinical device access brief (GitLab #341, 2026-12-13) found that Imprivata (smart-hub check-out), Jamf + VAULT (dock workflows) and LocknCharge (locker logs) already market device custody, so treat pillar 1 as contested. For SignalGrid, custody as a decision input is a design target on the roadmap (deferred), not a current capability. The same is true of badge binding, tamper and security baseline:

1. **Physical custody + tamper as a decision input (roadmap)** — is the shared device docked / charging / in-hand / **tampered**, and is the badged-in holder still the one using it? (Custody is contested: others already market check-out, dock and locker custody. Whether any of them gates a per-action verdict on it is unverified.)
2. **CIS / security-baseline drift in the decision (roadmap)** — not just "is the device enrolled," but "has it drifted from baseline."
3. **Vendor-neutral overlay PDP** — one allow/step-up/restrict/deny verdict **and one record of why**, on top of what the buyer already runs. At Limited GA it reads one kind of source, device management. Reading EDR, ITSM and badge systems too is roadmap. We don't own the login.

Do not sell 1 or 2, and do not promise a date for them. If a buyer needs either one today, it is not our deal yet (see §4 and §8).

---

## 3. Discovery questions (surface the need; disqualify fast)

The questions about who is holding the device, and about baseline drift, are there to learn. Both capabilities are roadmap, so do not follow the answer with an offer.

- "When a nurse/associate does a **high-risk action** on a **shared** device — controlled-substance pull, inventory override, high-value refund — what decides whether it proceeds *right then*? Is that decision the same across every app?"
- "Who was **physically holding** that device at that moment, and how do you know? What happens if it's undocked, low battery, or walked off?"
- "How many **different vendors** touch that decision today — IdP, badge/SSO, UEM, EDR, ITSM? Is there **one** place that fuses them into a verdict and **one** audit trail, or is it stitched together?"
- "When your device management says a shared device is **compliant**, how old can that answer be? What happens if the device has not checked in for weeks?"
- "Do you evaluate **device security-baseline drift** at the moment of action, or only at enrollment?"
- "Outside healthcare — in your **retail/warehouse** sites — what's watching shared-scanner workflows? (Often: nothing.)"

Green flags: mixed multi-vendor fleet · non-EPCS high-risk workflows · retail/logistics frontline · "our audit can't say *why* an action was allowed." Red flags: "we just need passwordless login" · "we only need EPCS" · single-vendor all-Imprivata healthcare shop with no mixed-fleet pain.

---

## 4. Where we WIN / where we WALK

| WIN when… | WALK (or partner) when… |
|---|---|
| Several apps on shared devices need **one** place to ask, and **one** record of why | Pure "kill shared passwords / passwordless login" ask → that's OLOID's |
| **Retail / warehouse / logistics** frontline (Imprivata is shallower here; OLOID sells here too) | Deep all-Imprivata healthcare shop wanting only badge-SSO + EPCS |
| Buyer wants per-action gating **without changing how workers log in** | Buyer wants to *replace* their IdP/badge system (we're an overlay, not a replacement) |
| A **"compliant" answer that may be out of date** is a felt pain | The need is custody, tamper, badge or baseline drift today: that is roadmap, so note it and don't sell it |
| Wants an answer before a sensitive action, from inside the app staff already use | Moving data or automating steps between apps → their integration platform is the right tool |
| Has an app team that can call an API and apply the verdict | Infrastructure/server/K8s access for engineers → that's Teleport; refer and move on |
| Audit must explain **why** a decision was made, not just who acted | Compliance mandate is satisfied by attribution alone |

---

## 5. Per-competitor quick cards

### 🟥 OLOID — threat HIGH (closest thesis-twin)
- **Their strength (concede it):** owns the passwordless-frontline-login + badge-attribution frame, HIPAA/21 CFR Part 11 story, real logos, Okta/Entra/Ping/Workday certs, and hardware (readers/time-clocks). Their **FIL** (May 2026) is moving toward per-action governance.
- **Also concede:** they already step up, restrict and end sessions, and they read device-management posture for sign-in decisions. Do not say they ignore the device.
- **Our wedge:** OLOID's core is *who signed in*; ours is *whether this action should go ahead*. FIL sends high-risk actions to a **human for approval**; we **compute** the verdict by policy, and an out-of-date "compliant" answer tightens it. We sit on top and sell no hardware.
- **If they say "OLOID already does this":** "OLOID resolves *who's logged in* and logs it — brilliantly. Your app asks us a different question: *should this specific action go ahead on this device*, given whether its compliance answer is still current. Different job, same shift."
- **Walk/partner:** if the whole ask is passwordless login + attribution, it's theirs. Offer coexistence: we run beside them. Reading their badge event as an input is roadmap.
- **Watch:** FIL roadmap — the feature most likely to erode our edge. Don't claim that per-action decisions, or any mix of signals, are ours alone.

### 🟥 Imprivata — threat HIGH (healthcare) / MEDIUM (retail-logistics)
- **Their strength (concede it, loudly):** in healthcare they own badge tap-in/tap-out, roaming sessions, Entra Seamless SSO, **per-transaction EPCS step-up**, posture checks, charge-state custody — and bought **Verosint** (Nov 2025) for runtime risk decisioning. "We already own the badge; attribution's free" is *largely true*.
- **Our wedge:** a **vendor-neutral** verdict on the action, for workflows outside EPCS, that sits on top and replaces nothing. It uses device compliance, whether that answer is current, and local authority, and it keeps the evidence for each decision. Taking the Imprivata badge as an input is roadmap.
- **If they say "isn't this just Imprivata?":** "If you're all-Imprivata in one hospital, they cover most of this. We're for the **non-EPCS workflows** and for teams that run more than one vendor. Your app asks us before a sensitive action, and an out-of-date compliance answer tightens the verdict. We don't replace the badge, and reading it as an input is on our roadmap."
- **Do NOT fight head-on:** badge-SSO, roaming, Entra SSO, EPCS signing. You will lose.
- **Best ground:** retail/warehouse/logistics (Imprivata present but shallow). **Watch Verosint:** its risk signals are identity and fraud led today (ATO, MFA fatigue). Don't call that boundary lasting; it could move.

### 🟩 Teleport — threat LOW (orthogonal/adjacent)
- **Their world:** infrastructure access — servers/K8s/DBs/apps for **engineers, machines, AI agents** via a cert-issuing protocol proxy. Their "Device Trust" = hardware-attested **1:1 engineer laptops**; no shared-device/custody/badge notion.
- **Our wedge:** different resource (frontline *workflows* not servers), different user (clinical/frontline not engineers), different mechanism (overlay decision API, not an inline proxy).
- **If they say "isn't this Teleport for devices?":** "Teleport secures how engineers reach infrastructure. We decide whether a *frontline worker's action on a shared device* should proceed. Non-overlapping planes — they can run both." Then leave it; not a real contest.

### ⬜ Microsoft Entra (shared device mode + CAE) — objection more than competitor · threat MEDIUM
- **Their strength (concede precisely):** Conditional Access + Continuous Access Evaluation + Shared Device Mode + device posture — native, Microsoft-standardized buyers. **Do not claim "Entra can't do per-action"** — its Conditional Access *authentication context* already does per-action step-up (on auth *strength*, developer-wired).
- **Also concede:** Conditional Access already uses Intune compliance as a signal. Its per-action step-up needs work in each app, and so do we: your app has to call us and apply the verdict.
- **Our wedge:** Entra decides mainly at **session/token** level and assumes *session = person*. We answer for one action on a shared device, with four verdicts, not only a stronger sign-in. We add to Entra; we don't compete with it. Our Entra/Intune connector is built but not yet run in a customer's tenant, so call it roadmap.
- **If they say "we already have Entra":** "Keep it. Entra handles the sign-in and the session. Your app asks us whether *this action* should go ahead on *this shared device*, and if the compliance answer is out of date we tighten the verdict. You get the evidence behind each decision. It adds to Entra; it doesn't replace it." (Full: [`COMPETITIVE_ENTRA.md`](./COMPETITIVE_ENTRA.md))

### ⬜ Runtime-authz / PDP engines (Cerbos, SGNL/CrowdStrike, Oso, PlainID…) — vocabulary overlap
- **Their world:** fine-grained authorization for **software/app resources** (ABAC/ReBAC/policy-as-code). SGNL (acquired by CrowdStrike, ~$740M, Jan 2026) does identity+device+behavior for enterprise/cloud/AI-agent access. Their "device" = **EDR posture of an assigned endpoint**, not custody of a shared one.
- **Our wedge:** the same PDP *pattern*, applied to **workflows on shared frontline devices**. The policy comes with a rule for out-of-date and missing device evidence. We don't claim the pattern is new.
- **SGNL/CrowdStrike specifically — threat TODAY LOW / STRATEGIC LOW-MED:** don't claim to compete with CrowdStrike. Reading Falcon/EDR posture as an *input* is roadmap. Watch (don't fear) whether they ever ship device-*context* (vs posture) decisioning for frontline. (Full: [`COMPETITIVE_SGNL.md`](./COMPETITIVE_SGNL.md))

### ⬜ Integration platforms (Workato, Power Automate, MuleSoft, Boomi) — adjacent, with real overlap
- **Their strength (concede it):** Azure Logic Apps, Boomi and MuleSoft each list far more connectors than we have. Integration workflows change real systems, while our planner for follow-up steps executes nothing today. Power Automate and Workato offer approvals, and Workato keeps run history, so "we keep a record" does not set us apart by itself.
- **Also concede:** a customer can partly build this. A workflow can read a device's compliance and branch on it.
- **Our wedge:** they start from *"when this happens, what steps should run?"* We start from *"should this action go ahead, for this person, on this device?"* If they build it, they own the policy logic, what happens when a source is stale or unreachable, the evidence record and the tests, in each workflow. We put those in one place that every app asks.
- **Stay honest:** whether buyers will pay for that is **unvalidated**. Working together (a workflow asks us before a sensitive step) is a design pattern, not a tested integration, and our outbound webhooks are roadmap.
- **Walk:** if the need is moving data or automating steps between apps, their platform is the right tool and we add nothing. (Full: [`ORCHESTRATION_ADJACENCY.md`](./ORCHESTRATION_ADJACENCY.md))

---

## 6. Top objections → one-line responses

- **"Isn't this just Imprivata / OLOID?"** → "Those own the *login and badge*. We answer *should this action go ahead*, when your app asks. We sit on top and replace neither; reading their badge as an input is on our roadmap."
- **"We already have Entra Conditional Access."** → "Keep it. Entra decides the session, and can step up on a tagged action. We decide the *action on a shared device*, and an out-of-date compliance answer tightens the verdict."
- **"We already run Workato, or Power Automate."** → "Keep it. You could build part of this there. You would then own the policy, the stale-data rule, the evidence record and the tests in every workflow. We put those in one place your apps ask. If you only need steps automated between apps, you don't need us."
- **"We already do step-up for controlled substances (EPCS)."** → "That's mandated and solved. We're for the *other* high-risk workflows, with the evidence kept for each decision — not EPCS re-invention."
- **"Sounds like a policy engine / PDP."** → "It is one, for shared frontline devices. The pattern isn't new. What you get is the policy, the rule for out-of-date device evidence, and the evidence for each decision, ready for your app to ask."
- **"How reliable is 'custody' really?"** → "We don't evaluate custody at Limited GA; it's on our roadmap. We have no accuracy figures to share." *(Never overclaim custody certainty.)*
- **"Is this production-ready / certified?"** → *(Honesty guardrail)* "Today it's a fixture-backed, public-safe decision core with real integration adapters gated behind explicit config. It is not compliance-certified and doesn't replace your source systems. Here's exactly what it decides at Limited GA." (→ [`POSITIONING.md`](../POSITIONING.md) §2. [`WHAT_SIGNALGRID_DOES_TODAY.md`](../WHAT_SIGNALGRID_DOES_TODAY.md) covers the whole core, which also has roadmap signals that run on test data only.)

---

## 7. Coexistence plays (turn "competitor?" into "adjacent layer")

- **Consume, don't collide:** today we read device management. Taking an OLOID or Imprivata badge event, or Entra CAE events, as an input is roadmap. Teleport → different plane entirely.
- **The Switzerland pitch:** "Keep the vendors you already bought. Your apps get one place to ask before a sensitive action, one verdict, and the evidence behind it."
- The aim in an RFP is to be scored as a layer on top of the incumbent, not as "a worse [incumbent]."

---

## 8. Landmines (disqualify or partner — don't force it)

- All-single-vendor healthcare shop, ask = badge-SSO + EPCS only → Imprivata's; walk.
- Ask = passwordless login / kill shared passwords → OLOID's; walk or partner.
- Infrastructure/server/engineer access → Teleport's; refer.
- Buyer wants to *replace* IdP/badge/UEM → we're an overlay; reset expectations or pass.
- Compliance need met by attribution alone (no "why") → thin value; requalify.
- Needs custody, badge, tamper or baseline checks today → all are roadmap; say so and don't promise a date.
- Only needs steps automated between apps → their integration platform's; walk.

---

### One sentence to leave in every prospect's head
> *"You've already bought identity and device management. Before a sensitive action on a shared device, SignalGrid gives your app one answer — allow, step-up, restrict or deny — checks that the device's 'compliant' answer is still current, and keeps the evidence that explains **why**."*

---

## Claim trace

Every statement this card makes about SignalGrid, and where it comes from. "Launch" and "deferred" are the classes in `scripts/launch-profile.mjs`; this card says "roadmap" for deferred.

| Statement | Source |
|---|---|
| Your app asks before a sensitive action, and applies the verdict | `docs/POSITIONING.md` §2; `docs/EMBEDDED_UX_PRINCIPLE.md` |
| Four verdicts: allow, step-up, restrict, deny | `docs/PURPOSE.md` § The verdict enum; `/v1/decisions/evaluate` is launch |
| Three signals: compliance, whether it is current, local authority | `docs/POSITIONING.md` §2; launch signal kinds `device_posture`, `device_management_health`, `local_authority` |
| A stale or expired compliance answer gets at least a step-up; a missing one gets at least a restrict | `lib/signalgrid-core/src/policy.ts`, rules `posture-stale` and `posture-missing` |
| It computes the verdict by policy; the same inputs and policy version give the same verdict | `docs/PURPOSE.md` § The determinism invariant |
| The evidence behind each decision is kept and can be read | `/v1/decisions/{id}/evidence` is launch |
| We read device management, read-only, and it is the one kind of source at Limited GA | `docs/POSITIONING.md` §2 and §3 |
| We don't replace device management, identity or badge systems, and don't own the login | `docs/POSITIONING.md` §3; `docs/PURPOSE.md` § Architectural prerequisite |
| Vendor-neutral: the decision does not depend on which device-management product supplies the evidence | `scripts/launch-profile.mjs`, family `graph` (`proof:evidence-adapter`) |
| "Access-decision service" is a description, not a category name | `docs/POSITIONING.md` § The label question |
| The Entra/Intune connector is built and waits for a customer tenant | `docs/POSITIONING.md` §2 |
| Custody, tamper and dock signals are roadmap | `custody`, `custody_beacon` and `rtls-custody` are deferred; no dock or reader connector: `COMPETITIVE_IMPRIVATA.md` § Fundamental differences |
| Badge as an input is roadmap | `docs/POSITIONING.md`, opening paragraph (badges are not Limited GA) |
| Security baseline is roadmap | `benchmark-selection` and `benchmark_selection` are deferred; not one of the three signals in `docs/POSITIONING.md` §2 |
| EDR, ITSM and Entra CAE events as inputs are roadmap | `edr-threat`, `itsm` and `caep-events` are deferred |
| Outbound webhooks are roadmap | `/v1/webhooks` is deferred |
| None of the three hypotheses is verified unique, and we claim no moat | §2 of this card; `docs/PURPOSE.md` § Moat status |
| Fewer connectors than integration platforms; our planner executes nothing; asking us from a workflow is a design pattern | `ORCHESTRATION_ADJACENCY.md` § Where these vendors already win, § What SignalGrid does not do, § How the two could work together |
| A customer can partly build this; whether buyers will pay is unvalidated | `ORCHESTRATION_ADJACENCY.md` § Objection handling; `docs/PURPOSE.md` § Strategic hypothesis |
| We sell no hardware | `COMPETITIVE_OLOID.md` § Fundamental differences, "Hardware footprint" |
| No custody accuracy figures to share | None found in this repository; `MARKET_LANDSCAPE.md` only recommends publishing them |
| Fixture-backed core, adapters off unless configured, not compliance-certified | `docs/WHAT_SIGNALGRID_DOES_TODAY.md` |
