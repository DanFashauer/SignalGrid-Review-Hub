# Shift context — the right time and site for this worker to be operating

## The gap this closes

SignalGrid's premise is shift workers on shared, badge-checked-out devices — yet
nothing in the fabric consumed the **labor plane**. The custody dimensions know
which badge holds the device; `access-governance` knows the account is alive and
not a leaver; PACS knows the door opened inside the badge system's own permitted
hours. None of them can say what a workforce-management system (UKG, Dayforce,
ADP and their peers) already records: whether this worker is **scheduled** to be
working right now, whether they are **on the clock**, and **where** the shift
places them.

A worker operating a controlled workflow while clocked out is either working off
the clock — a labor-law exposure the employer is liable for — or is not the
person the badge says. Both deserve a step-up, and until this dimension neither
was representable.

## What it grades

Three questions, on one worker at one instant:

| Question | Axis | How it is answered |
| --- | --- | --- |
| Scheduled to be working now? | `scheduleStanding` | **derived** — the WFM's reported shift window against a caller-supplied reference instant; never a believed `on_shift: true` boolean |
| On the clock? | `punchStatus` | the WFM's own punch record, read as an **allowlisted enum** — the one trusted axis, because the WFM is the source of truth for punches; an unlisted spelling is malformed, never coerced |
| At the scheduled site? | `siteMatch` | two strings compared by case/whitespace fold, only when the **caller poses the question** by supplying the device's site |

The headline derivation is the **coherence** of schedule × punch:

| Observation | Verdict | Why |
| --- | --- | --- |
| on shift + clocked in (+ site matched or unposed) | `none` — the grant | the labor plane agrees: right time, right place |
| scheduled NOW and **clocked out** | `step_up` | off-the-clock work, or someone else's badge — a challenge resolves both |
| neither scheduled nor punched in, yet operating | `step_up` | the strongest wrong-time signal — still a step_up, **not** a restrict: an emergency call-in is legitimate, and a challenge resolves it where a block would strand them mid-crisis |
| clocked in **outside** any reported window | `monitor` | real overtime and early starts happen — visible, never blocked |
| on break | `monitor` | carried, so controlled work on break is attributable |
| the shift places the worker at a **different site** | `step_up` | floating staff are real; so are borrowed badges |
| any axis unknown, malformed report, no WFM record | `step_up` | unknown raises, never grants; agency/contract staff outside the WFM are an honest hole, not a pass |

The grant requires **five affirmative clauses**: clean parse + covered + on
shift + clocked in + a site answer of `matched` or `unassessed`. Not one clause
has the form `!== bad`.

## No clock in the decision path

The schedule axis is deterministic on three **supplied** inputs: the WFM reports
the window, and the caller supplies the reference instant — `Date.now()` never
runs. The proof pins the temporal point directly: the same record grades a grant
at 14:00 and `OFF_DUTY_OPERATION` at 03:00 the next day; nothing about the
worker changed, only the instant.

Window boundaries are inclusive on both ends and there is **no grace allowance**
— an allowance is a tuned number, and this dimension has none. A worker punching
in a few minutes early reads as an unscheduled clock-in, which is the
non-blocking `monitor` rung, not a refusal. A window that ends before it starts
is a wire-level contradiction (`malformed`), and a future-shaped or unreadable
asserted instant is an assertion we could not read, distinct from silence.

## The site question is posed, never presumed

`unassessed` (the caller supplied no device site) is carried on the record and
does **not** foreclose the grant — nobody claimed a match, and that fact is
visible rather than defaulted. A **posed** question the WFM cannot answer
(`scheduled_site` absent) is `unknown` and raises. Matching is equality after
case-folding and whitespace collapse — no geo inference, no site-name aliasing.

## What this deliberately does not do

- **It never says who is holding the badge.** Custody (`rtls-custody`,
  `custody-beacon`, badge-binding) owns that; this dimension only says whether
  the labor plane agrees with the moment.
- **It never grades role fit.** `scheduled_role` is carried as evidence;
  entitlements are `access-governance` and core RBAC.
- **It touches nothing payroll-adjacent.** No hours totals, no pay, no
  punch writes — reading a schedule is not managing one. The connector is
  GET-only with the same tier + `SIGNALGRID_LIVE_INTEGRATIONS` + credential +
  injected-transport gate as every family, and ships no transport.
- **It never lowers.** A confirmed labor context contributes `none`; every
  other dimension still fires alongside it.

Field naming follows the HR Open Standards vocabulary (worker, shift, punch,
site) so a future canonical-schema mapping is a rename, not a redesign.

## The /v1 arm

The dimension also has an arm in the core policy layer, mirroring
benchmark-selection's:

- `DecisionEvidence.shiftContext: "confirmed" | "misfit" | "unverified"`, derived
  from a `shift_context` signal through `buildEvidence`. An absent or
  unrecognized signal derives **`unverified`, never `confirmed`**.
- Two **active rules**, two truths, two reason codes, in the labor-graded policy versions
  V4 (V1 + labor plane, active without a badge feed) and V5 (V3 + labor plane, active with
  one) (row 17c, DR-075, owner-approved 2026-12-11). V1, V2 and V3 are unchanged and replay
  exactly as before: under V1 the `unverified` default still allows. `shift-context-misfit` matches the affirmative mismatch only:
  `misfit` → `step_up` (`SHIFT_CONTEXT_MISFIT`, which accuses). `shift-context-unverified`
  matches `unverified` → `step_up` (`SHIFT_CONTEXT_UNVERIFIED`, which accuses no one).
  `unverified` is what the evidence carries for silence (no `shift_context` signal), an
  emitted value outside the domain, an emitted `unverified`, and a `confirmed` reading
  whose stamped freshness is not `fresh` OR that is not fresh against the evaluation
  instant by the sync's windows (6 h fresh; the instant is an input to the rule, as for
  posture, and nothing reads a clock; exactly at the limit is fresh, a future, offset-less
  or illegible stamp is not).
- **Declared none.** A tenant that EXPLICITLY declares it has no labor source
  (`EstateSpec.shiftContextSource: "none"`, set by `SIGNALGRID_ESTATE_SHIFT_CONTEXT_SOURCE`,
  emitted as a `not_applicable` signal from the declaration source only; a labor connector
  that emits it reads `unverified`) keeps the old outcome: shift context does not participate. A tenant with a
  labor source configured, or with NO declaration either way, steps up on an absent,
  unverified, unreadable or stale reading. Unknown never reads as none.
- **The allow rule is total.** In V4/V5 `healthy-allow` requires `shiftContextState` in
  `["confirmed", "not_applicable"]`, and `evaluateWorld` floors any `allow` whose
  `shiftContext` is not one of those two (absent, `null`, a wrong type, any future state) to
  `step_up` with `SHIFT_CONTEXT_UNVERIFIED` under policy version 4 or later, whatever its
  rules, so a tenant-authored draft (always numbered later) that omits the labor rules cannot
  allow on junk evidence. V1–V3 are not floored, so their decisions replay unchanged.
- The **v2 STRICT draft** is unchanged: it already matched `["misfit", "unverified"]` with
  its own code (`SHIFT_CONTEXT_UNESTABLISHED_STRICT`).
- The core proof pins all of it (section 23, an outcome table) and fails on the old
  `misfit`-only rule.
- The arm **never lowers**: `confirmed` grants nothing a healthy device did not
  already have.
- The demo carries it end to end: the fixture WFM connector (`wfm-shift`, seed:
  no punch, schedule, or pay touched) marks one ward iPad's holder scheduled but
  NOT clocked in, and the `offclock-medroom` room-entry scenario — identity,
  posture, and custody all green — steps up on `SHIFT_CONTEXT_MISFIT` alone.

Proven by `proof:shift-context` (67 checks; the coherence ladder, both
derivations asserted directly, the posed/unposed site split, hostile wire
shapes, the live-call gate clause by clause, both grant-safety enumerations,
fusion; deterministic, offline).
