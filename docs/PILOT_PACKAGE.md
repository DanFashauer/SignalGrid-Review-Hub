# The Shared-Device Trust Pilot — 30–45 days, shadow mode, read-only

**One page a lean-IT lead can say yes to.** Basis: DR-011/DR-012 and the
launch profile — nothing offered here exceeds what ships at Limited GA, and
every capability named traces to a proof that runs on every commit.

## What you get

For 30–45 days, SignalGrid watches a slice of your shared-device fleet in
**shadow mode**: it computes an allow / step-up / restrict / deny verdict for
sensitive-action checkpoints, records the evidence — and **blocks nothing**.
At the end you have data nobody's console gives you today:

| The six questions the pilot answers | Why it matters |
| --- | --- |
| How many devices had FRESH management evidence when it counted? | "Compliant" with no timestamp is a guess wearing a badge |
| How often did local evidence disagree with your system of record? | Disagreement is where incidents live |
| How many "healthy" devices were actually stale? | The unearned green, counted |
| How often was the context a decision needed simply missing? | Missing is a finding, not a shrug |
| How fast can an operator understand WHY a verdict changed? | Evidence beats dashboards |
| After a fix, could recovery be verified automatically? | Trust restored is trust proven |

**Success measure zero, always on: unknown-to-trusted escapes = 0.** An
unknown or stale device reading never improves an answer. That property is
machine-checked in our public repository on every commit.

## What it costs you

- **Scope**: 25–100 shared endpoints, ONE operational workflow, your choice.
- **Access**: a read-only service account on your device-management source —
  Fleet is proven live end-to-end today; if you run something else, the
  evidence contract is source-agnostic and your stack sets our adapter
  priority. With Microsoft as the source, that account also needs read access
  to your directory's users and risky users
  (`docs/connectors/MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md`). Read-only means
  read-only: the mutation-refusal property is gate-checked in public.
- **Time**: one 45-minute setup session, one mid-point check-in, one results
  readout. No agent rollout is required for the shadow phase's core signals.
- **Money**: the pilot is free. Pricing after the pilot is not yet decided;
  it is the owner's decision (DR-005, DR-069) and is published with its cost
  basis once made.

## How organizations run it

Three deployment shapes are designed (`docs/DEPLOYMENT_MODELS.md`), and none
is offered as a live service today:

| Shape | Where it runs | Status |
| --- | --- | --- |
| **Hosted** | SignalGrid runs it for you | Planned: a design direction, not a live, certified service |
| **Self-hosted** | In your own environment, including the hybrid split where only the decision plane is yours | Planned: the same decision core runs in every shape, but no customer deployment exists yet |
| **Isolated** | Self-hosted with no link out, for regulated or air-gapped sites | Planned: no test yet cuts the link between a running control plane and a running decision plane |

**The pilot shape** is the one on this page: shadow mode, read-only, one
operational workflow, 25–100 shared endpoints, 30–45 days, one device-management
source. Where the pilot runs is agreed at the scoping session. Whatever shape
you choose, the pilot never writes to your systems.

## Demo scenario: one shift, dock-out to dock-in

This story comes from the original concept (the 2026-05-23 marketing site, its
"Complete Shift Lifecycle"). It shows where the grid is heading. Read the
status column before reading it as product: only the decisions marked
**Runs today** are inside the pilot, and every hardware step is deferred.

| Step | What happens | Status |
| --- | --- | --- |
| Start of shift (dock-out) | A nurse takes a shared device from a smart dock | Deferred: the dock and reader hardware are a pre-production design concept (`docs/SIGNALGRID_SMARTDOCK.md`) |
| First sensitive action | The nurse's own app asks SignalGrid and gets allow, step_up, restrict or deny, from device compliance, how fresh that compliance is, and whether the device may act on its own authority | **Runs today** (the three launch signals); in the pilot it is computed in shadow mode and blocks nothing |
| During the shift | The same question is asked at each workflow trigger; stale or missing evidence tightens the answer | **Runs today** for the launch signals; room and specialty-area context is deferred |
| End of shift (dock-in) | The device goes back on the dock; sessions close and the device is cleared | Deferred: the hardware is not real; ending sessions belongs to your OS, identity or session broker and clearing to your MDM (DR-055) |
| Device not returned | The right owner is told | Deferred: a design target, not in the pilot |

## What we will never do during the pilot

No writes to any of your systems. No device enforcement (that is your MDM's
job, and stays so). No clinical, financial or HR record access. With Microsoft
as the source, SignalGrid does read data about people: your managed devices
(each device's whole record, including its user), your directory's users (ID,
sign-in name, and whether the account is enabled), and the users Microsoft has
flagged as risky (ID, risk level and risk state). Those lists cover your whole
tenant, not only the devices in the pilot. The three requests are in
`lib/integrations/src/integrations/graph/posture-connector.ts`. That connector
is built and tested, but it has not yet run against a customer's tenant
(`docs/POSITIONING.md`, section 2). Verdicts are computed from device evidence,
whether the person's account is enabled, and how sensitive the workflow is
(`lib/signalgrid-core/src/policy.ts`), not from business data.
No claim in any report that the public gates can't back. You can end the pilot
with one email. What we hold is fixture-backed demo data plus the decision records the pilot
generated; we export those to you on request. A deletion path for persisted records is
not yet built — stated here rather than promised (`docs/DATA_RETENTION_AND_PERSONAL_DATA.md`).

## Why trust a company this small

Because you can read it. The engine, the proofs, the audit ledger, the
security review package, and the release evidence (SBOM, signed artifacts,
scanner results) are public: the repository is the due-diligence packet.
Your security reviewer starts at `docs/SECURITY_REVIEW_PACKAGE.md`; every
door in it is machine-checked to open.

## The ask

If you run 75–1,000 people with shared frontline devices and a small IT
team: 45 minutes to scope it, one read-only account, and a slice of your
fleet. We'll show you where your green is real — and where it's just the
last thing anyone recorded.
