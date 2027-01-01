# Demo Script for Partners — lab-first

Rewritten 2026-08-11 for the source-agnostic redirect (plan §12, intake ledger
row 77). The demo needs **no Microsoft tenant, no licensing, and no live
credentials**: everything runs on the open-source-MDM lab path, offline and
deterministic. "Bring your tenant" is the *enterprise chapter* at the end — an
option for later, never the entry ticket.

This script references only current validated assets. It must not be presented
as a production system, compliance artifact, live integration, current
partnership, or acquisition offer.

## What you demo with

- The **launch console** (`signalgrid-app`) served against the real `/v1` API —
  the same six screens the launch wireframes ratified: dashboard, connector
  setup & health, policies, decision detail, audit, deployment assurance.
- The **api-server** in fixture mode (its default): synthetic devices, real
  paging, the same code paths as live — nothing leaves the process.
- The proof suite, if the audience is technical — especially
  `proof:evidence-adapter`.

## The two-minute story on a phone

One command plays the whole story on any screen on the same Wi-Fi: a ward iPad
falls out of compliance, SignalGrid restricts it and says why, a ticket opens,
people are told, and access comes back only after the fix is checked.

You need git, Node 22 and pnpm. These steps are for a Mac with Apple silicon, or
Ubuntu or Debian Linux. Intel Macs are not supported, and Windows has not been
tried. Type each block into a terminal.

1. Get git. On a Mac, run this, accept the window that opens, and wait for it to
   finish:

   ```bash
   xcode-select --install
   ```

   On Ubuntu or Debian:

   ```bash
   sudo apt-get update && sudo apt-get install -y git curl ca-certificates
   ```

2. Get pnpm:

   ```bash
   curl -fsSL https://get.pnpm.io/install.sh | env PNPM_VERSION=10.28.1 sh -
   ```

3. Close the terminal, open a new one, and get Node 22:

   ```bash
   pnpm env use --global 22
   ```

4. Download this repository and start the demo:

   ```bash
   git clone https://github.com/DanFashauer/SignalGrid-Review-Hub.git
   cd SignalGrid-Review-Hub
   pnpm install --frozen-lockfile
   pnpm run demo:live
   ```

Once it is running:

1. Open the "On this Mac" address it prints, or the "On a phone" address on a
   phone on the same Wi-Fi. If macOS asks whether node may accept incoming
   connections, allow it.
2. The story starts when the first page opens and takes under a minute. The
   Replay button plays it again.
3. Press Ctrl-C in the terminal to stop it.

The decisions, reasons and statuses come from the real engine. The people, the
ticket desk and the device management system are stand-ins on that computer, the
incident trigger and the approval are scripted, and the page says so.
`pnpm run proof:demo-live` checks the story step by step.

## Script

### 1. Set the boundary

"This is SignalGrid's pre-production review surface. Everything shown is
synthetic and fixture-backed. There are no credentials, tenant IDs, customer
data, PHI, PII, or live vendor API calls in this demo — and the deployment
itself tells you that: the decision, policy, connector setup and audit screens
carry the assurance label, the Overview screen carries a preview banner, and the
`/status` page states fixture-backed, advisory, and tier in the server's own
words, not copy."

Source for the presenter, not to be read out: the label is `AssuranceBadge`, used in
`artifacts/signalgrid-app/src/pages/decisions/DecisionList.tsx`,
`artifacts/signalgrid-app/src/pages/decisions/DecisionDetail.tsx`,
`artifacts/signalgrid-app/src/pages/policies/PolicyList.tsx`,
`artifacts/signalgrid-app/src/pages/policies/PolicyDetail.tsx`,
`artifacts/signalgrid-app/src/pages/ConnectorSetup.tsx` and
`artifacts/signalgrid-app/src/pages/Audit.tsx`. The banner is `PreviewBanner` in
`artifacts/signalgrid-app/src/App.tsx`, which the `/overview` route renders
through `DashboardPreview`.

### 2. The problem, in the worker's terms

"On shared and frontline devices, the worker just wants to do the job. The
question SignalGrid answers is whether work should continue *right now* on
*this* device — from evidence that already exists: MDM state, identity, device
posture, workflow, and whether the device may act on its own authority (just
rebooted? offline past its grant?). SignalGrid is not an MDM. It is the trust
layer that reads that evidence and returns allow, step-up, restrict, or deny —
the source systems remain the systems of record, and nothing here remediates
anything on its own."

### 3. Source-agnostic, shown not claimed

"Device-management evidence enters through one adapter contract. The decision
engine never learns which vendor produced a reading. In this repository that is
a build-breaking test, not a slide: `proof:evidence-adapter` expresses the same
device states as a Fleet host, a Headwind-shaped Android device, and
Intune-shaped evidence, runs all three through the full pipeline, and fails the
build unless the decisions are identical — provenance is the only difference.
Open-source MDM gives SignalGrid a low-cost lab; Microsoft Intune is the first
enterprise production connector."

### 4. Walk the console — the one launch experience

Follow the flow the wireframes ratified: connector setup → policy (read) →
**evaluate** → decision detail → evidence → audit → verification.

1. **`/status`** — the honest one-pager: profile, tier, fixture signal source,
   advisory verdicts, declared divergences. Every claim is server-derived.
2. **`/connectors/setup`** — the gate checklist IS the setup instruction: each
   live-call gate independently required, the resolved mode is the server's own
   computation, and "RUN FIXTURE SYNC" drives the real sync pipeline. The
   Sources block names what feeds the lab and what the enterprise connector is.
3. **`/policies`** — versioned rule sets with content digests; the pinned
   policy tests run server-side. Read-only at launch: policy changes ride the
   repository.
4. **Overview live panel** (in the menu under "Fixture previews") — evaluate a
   decision against the real `/v1` core:
   pick the non-compliant preset, watch RESTRICT come back with its reason
   code, decision id, evidence id, and the versioned policy that decided.
   Source: the menu is in
   `artifacts/signalgrid-app/src/components/layout/AppLayout.tsx`; the panel is
   `LiveDecisionPanel` in `artifacts/signalgrid-app/src/pages/Dashboard.tsx`.
5. **Decision detail** — the trust moment: outcome, matched rules, reason
   codes, the tamper-evident evidence snapshot re-verified on this request,
   every signal with its **source chip**, freshness grade, and provenance
   string, and the ROUTE OWNER line — who picks the refusal up, per the
   declared IT-layer model.
6. **`/audit`** — the tamper-evident chain, every digest recomputed, read with
   the auditor role (separation of duties displayed, not hidden).

### 5. The shared-device story on the lab fixtures

Use the seeded subjects: the compliant nurse iPad allows; the non-compliant
ward iPad restricts with DEVICE_NONCOMPLIANT; the disabled account denies; the
compliant iPad with an out-of-date report asks for an extra step (POSTURE_STALE).
The just-rebooted device is not on the console; the command
`pnpm run proof:launch-seam` shows that it restricts while it waits for its first
unlock.
For rugged/Android contexts, the Headwind-shaped lab devices tell the same
story on scanners and kiosks — same engine, different source.

Source for the presenter, not to be read out: the iPad with the out-of-date report
is `ipad-ward-03` in `lib/signalgrid-core/src/seed.ts`, and the case
`stale-step-up` in `scripts/src/signalgrid-core-proof.ts` expects an extra step
with POSTURE_STALE for it. The presets that the console offers are listed in
`artifacts/signalgrid-app/src/components/LiveDecisionPanel.tsx`; none of them is a
rebooted device, and no device in `lib/signalgrid-core/src/seed.ts` waits for its
first unlock. The rebooted iPad is checked in `scripts/src/launch-seam-proof.ts`,
by the line "la: the rebooted iPad restricts — awaiting first unlock".

### 6. The enterprise chapter — bring your tenant (later, optional)

"When an enterprise wants its own truth in the loop, the Microsoft Graph
connector is the first supported production connector. It is read-only, and it
is off by default behind three independent gates — deployment tier,
`SIGNALGRID_LIVE_INTEGRATIONS`, and a credential — so a lab can never
accidentally reach a tenant. Wiring it is configuration, not code: the same
contract, the same engine, new provenance." Any live integration requires
separate owner approval, safe test boundaries, and private validation.

### 7. Close with the next validation question

Ask which workflow and which evidence source the partner would want to see
first: their Fleet or another open-source lab this week, or a private
Entra/Intune sandbox review when they are ready. Both land in the same console,
because the engine cannot tell them apart.
