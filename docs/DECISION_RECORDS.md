# Decision records — calls the team made under delegated authority

**Established 2026-08-19.** The founder's instruction was direct: *"why fight
me in that when I know you will make the right call."* This file is where the
team makes those calls instead of routing them back. Each record states the
question, the call, the evidence actually read, and — the part that makes
delegation safe — **exactly what would reverse it**. The founder overrides any
line here by saying so; nothing needs his approval first.

What is NOT here, by design, is anything on the short never-list in
`docs/VIRTUAL_TEAM.md`: outward-facing sends, legal or compliance sign-off,
irreversible operations, anything needing credentials the team does not hold,
and genuine matters of taste or strategy.

---

## DR-001 — The five connector families: **DEFER, all five**

**Question.** The owner board asked for build / defer / drop on facilities-CMMS
(intake row 86), OT/MQTT warehouse telemetry (row 85), managed-config receipt
and MAM/App-Protection state (both row 33), and Apple software-update currency
/ SOFA (row 81).

**Call: all five DEFER. The breadth freeze stands, and no family is lifted.**

**Rationale — the founder already answered this, and the board was asking him
twice.** The sequencing boundary is his own, recorded verbatim in intake row
55: *"Do not make this the first build wedge — the launch path remains Entra +
Intune → one shared-device workflow → one customer-approved sandbox → one live
decision loop."* Every one of the five is expansion, not wedge. Asking him to
classify them individually was asking him to re-decide something he had
already decided as a policy.

Three mechanical facts make DEFER the only currently-permitted answer anyway:

- A new family is a 52nd connector family; the moment its directory exists it
  trips the silent-omission arm of `scripts/check-launch-profile.mjs`.
- The launch profile's criterion — *one* read-only device-management evidence
  source — is already spent on `graph`, so `deferred` is the only status the
  profile permits for a second one (row 81's own analysis).
- `AGENTS.md` bans live API calls outright, so even SOFA's public,
  credential-free feed could only ever ship fixture-default behind an env gate
  (the graph-transport precedent).

**Evidence.** `docs/INTAKE_LEDGER.md` rows 33, 55, 81, 85, 86;
`scripts/check-launch-profile.mjs`; `scripts/launch-profile.mjs`; `AGENTS.md`.

**Reversal.** This flips when the launch wedge actually ships — one live
decision loop with a real customer — not on a date and not on appetite. When
it does, **SOFA (row 81) goes first**: its own audit rates it the strongest of
the recent intakes, it is read-only Apache-2.0 public data with no tenant
credentials and no actuator, and it closes a genuinely non-overlapping gap
(OS currency against Apple's published cadence). Lifting the freeze for it
requires a `LAUNCH_PROFILE_VERSION` bump, which is the mechanical record that
the decision was taken deliberately.

**Confidence: high.** The founder can override any single family by naming it.

---

## DR-002 — `tenant:admin`: **narrow the scope, then enforce it or delete it**

**Question.** What should the `tenant:admin` permission cover?

**Call.** `tenant:admin` covers exactly two things — **tenant lifecycle**
(create, suspend, delete a tenant) and **credential material** (mint, revoke,
and read unmasked API-key material). Nothing else. It is deliberately NOT a
super-role: `admin` already holds policy write, connector sync, audit read and
remediation approval, and widening `tenant:admin` to mean "admin, but more"
would make it a role rather than a scope.

**And the finding that made this urgent:** `tenant:admin` is currently
declared and granted but **required by nothing**. It appears in the permission
union (`lib/signalgrid-core/src/types.ts:26`) and in the `owner` role's grant
list (`lib/signalgrid-core/src/auth.ts:23`), and no route, guard or check in
`lib/` or `artifacts/api-server/src/` ever demands it. A permission that
protects nothing is worse than no permission at all: it reads, to anyone
auditing the role table, as a control that exists.

So the call has a second half: **a declared permission that no surface
requires is a defect, and should be caught mechanically** — the same shape as
every other guard in this repo. Either the scope gets enforced on the surfaces
above when they exist, or it comes out of the union.

**Evidence.** `lib/signalgrid-core/src/auth.ts` (role table),
`lib/signalgrid-core/src/types.ts` (the union), `lib/signalgrid-core/src/engine.ts`
(the `demoApiKeys()` comment that already names `tenant:admin` as the intended
guard for masked key references), and a repository-wide search finding zero
enforcement sites.

**Reversal.** If a real deployment needs a tenant-scoped administrator who is
*not* the owner, split the scope rather than widening it —
`tenant:lifecycle` and `credential:admin` — so the audit trail still says
which power was exercised.

**Confidence: high** on the scope and on the unenforced-permission finding.

---

## DR-003 — Audit-ledger retention: **90 days hot, exportable, operator-configurable — a default, not a promise**

**Question.** What retention should the tamper-evident audit ledger have? It is
customer-visible: the pricing page currently reads *"retention: owner decision
pending"*.

**Call.** The shipped **default** is 90 days in the queryable store, with the
full hash-chain exportable at any time before expiry (`db:export-ledger`
already exists), and the window operator-configurable. The pricing page stops
saying "owner decision pending" and states the default plus the fact that it
is configurable.

**Status (August 21, 2026).** The decision stands; its tense was wrong. 90
days is the **intended** default — no retention mechanism is implemented in
any durable store (per-store evidence: `docs/DATA_RETENTION_AND_PERSONAL_DATA.md`;
the runtime role is denied DELETE, so honouring any window requires an
admin-credential job that has not been designed). Until the mechanism exists,
no surface states a retention duration as shipped, and export is stated
honestly as the operator-side CLI (`db:export-ledger`, no tenant filter) —
not a customer self-serve route. `scripts/check-retention-claims.mjs`
enforces the duration half.

**Rationale.** 90 days is the common floor for security-incident review and it
is short enough not to imply an archival commitment this product does not yet
make. The important property is not the number — it is that **export is
always available**, so a customer's real retention requirement is satisfied by
their archive, not by our storage. That framing keeps a technical default from
quietly becoming a contractual one.

**The line this does not cross.** A *contractual* retention or availability
commitment in a signed agreement is not the team's to make (never-list item 2).
This is the engineering default and is labelled as such.

**Reversal.** Any customer or assessor requirement that names a specific window
overrides this immediately; the value is configuration, not architecture.

**Confidence: medium-high** on the default; the number is a judgement call and
the founder should override it freely if he has a market reason.

---

## DR-004 — Execution order ratified; the category label is "Shared-Device Trust Gateway"

**Date:** August 20, 2026. **Decided by:** the owner, in his own words, in the
message that verified PR #215 and opened PR #216.

**Source, quoted verbatim** — the operative portion of that message, preserved
here because this file's contract requires the evidence to be recoverable, and
a summary cannot be audited against itself. Public-safe; the message contains
no credentials or personal data beyond what the owner published in the PRs.

> "The company should now execute the existing sweep in this order:
> 1. Protect the trust engine first. […] extend the same adversarial
>    grant-safety testing across the remaining uncovered connector families […]
> 2. Finish the production data boundary. Separate the PostgreSQL runtime role
>    from the database owner/admin role and make backup/restore preserve those
>    permissions. […]
> 3. Close the actual product journey. Fix the native iOS badge/session API
>    mismatch, then prove one complete shared-device flow […]
> 4. Make the public product tell only the launch truth. Remove present-tense
>    claims for deferred badge, zone, and shift capabilities; lock the site to
>    the ratified Shared-Device Trust Gateway scope; and add a gate so
>    marketing cannot drift beyond implemented capability again.
> 5. Use the low-cost lab as the engineering engine. […] Microsoft Entra and
>    Intune remain the enterprise production target, but they no longer block
>    product development.
> 6. Move the company from engineering proof to buyer proof. […] Do not
>    activate customer-success machinery before a real customer exists."

Elisions ([…]) drop only examples and restatements; every clause this record
relies on is quoted in full above.

**Decision 1 — the execution order.** The company works the build plan in this
sequence, quoted in substance from the owner: (1) protect the trust engine —
extend adversarial grant-safety testing across the uncovered connector families;
(2) finish the production data boundary — the Postgres runtime/admin role split,
with backup/restore preserving it; (3) close the actual product journey — the iOS
badge/session API mismatch, then one complete shared-device flow end to end;
(4) make the public product tell only the launch truth, with a gate so marketing
cannot drift again; (5) use the low-cost lab (Fleet Community, Headwind, Keycloak,
Wazuh, FreeRADIUS) as the engineering engine, with Entra/Intune the enterprise
target but no longer a blocker; (6) move from engineering proof to buyer proof —
and "do not activate customer-success machinery before a real customer exists."

**Decision 2 — the category label.** The owner's step 4 directs the site be
locked to "the ratified Shared-Device Trust Gateway scope." That settles the
five-labels-in-circulation defect the sweep found: **Shared-Device Trust
Gateway** — already `PRODUCT_NAME` in `scripts/launch-profile.mjs` — is the
category label. The other four labels get reconciled out, not kept as synonyms.

**What the order means — and does not.** The six steps rank priority and gate
what goes OUTWARD: nothing publishes, ships, or reaches a person outside the
company from a later step while an earlier step's outward preconditions are
open. They do not serialize internal work — the owner's own step 4 directs the
site rewrite in the same message that puts trust-engine work first, and step 6
gates *activation* ("do not activate customer-success machinery before a real
customer exists"), not preparation. Reading the list as a strict pipeline would
have the instruction forbidding work it explicitly assigns. Internal drafting
on any step may proceed in parallel; the sequence binds what leaves.

**What is ratified at the item level, precisely.** The owner's step 4 names its
own scope: *"Remove present-tense claims for deferred badge, zone, and shift
capabilities."* That sentence item-ratifies the six signal-kind classifications
the site rewrite depends on — the three launch kinds (`device_posture`,
`device_management_health`, `local_authority`) as the shipping wedge, and
`pacs_access` (badge), `location` (zone), and `shift_context` (shift) as
deferred, never present-tense. The owner's word "badge" ratifies the deferral
of every badge-shaped surface, not one enum: `pacs_access` (authorization at a
controlled door) AND the separate badge-binding evidence lane the review
console presents (`badgeBinding` in the operator evidence). When the
launch-claims gate derives its allowed terms from this subset, any badge-shaped
public claim resolves to this deferral — a claim escaping because it rode a
differently-named field would defeat the ratification it rode around. The remaining launch-profile classifications —
connector families, app surfaces, API paths — stay marked "proposal" until the
owner reviews them or ratifies them wholesale. Reading blanket approval into a
sentence about the site would be the unearned affirmative again.

**Consequence for the roster:** `positioning-messaging` is unblocked for the
site rewrite and POSITIONING.md, **bounded by the ratified subset**: public
copy may claim only the three ratified launch kinds and may name the three
ratified deferred kinds only as roadmap. Any claim resting on a classification
outside those six waits for item-level ratification.
`design-partner-outreach` stays blocked behind positioning and ICP research per
the owner's own step 6.

**Where the ratified subset is encoded.** For now: here, and only here.
`scripts/launch-profile.mjs` still describes itself as an unratified proposal
and its schema has no per-item ratification field, so tooling cannot yet
distinguish the six ratified items from the other 168. That encoding travels
with the launch-claims gate (build-plan item 6), which needs exactly that field
to check public copy mechanically — until it lands, this record is the source
of truth for the subset and the profile's blanket "proposal" language is read
as "except where DR-004 says otherwise."

**Reversal.** The owner reverses any part of this by saying so, as with every
record here. Short of that: the execution order is superseded the moment a
later owner instruction sequences the work differently, and the earlier order
does not linger as doctrine; the category label is reversed only by the owner
naming a different one, at which point every surface carrying "Shared-Device
Trust Gateway" is reconciled in the same shift rather than left to drift; and
the six item-level ratifications above are reversed individually if the owner
re-classifies a named signal kind, which re-blocks any public copy resting on
it until the copy is reconciled.

---

## DR-005 — The five owner decisions of August 20, 2026

**Date:** August 20, 2026. **Decided by:** the owner, in a message that stated
each decision explicitly, with the operative wording quoted per decision below.
Written with the reversal conditions and verbatim sourcing DR-004 had to learn
in review, from the start.

### 1. Launch-profile v4 — ratified in full

> "v4 is no longer a proposal. Treat every current classification in
> `scripts/launch-profile.mjs` as ratified unless a future decision record
> explicitly changes it. This also ratifies the source-agnostic build order:
> open-source lab first; Microsoft enterprise validation next."

This **supersedes DR-004's carve-out** that held the item-level classifications
as proposals — by exactly the mechanism DR-004's own reversal clause named: a
later owner instruction. All 174 classifications are ratified: three launch
connector families (`graph`, `device-management-health`, `local-authority`),
three launch signal kinds, three launch app surfaces (API server, operator
console, `ios:EnterpriseShell`); everything else deferred, demo-only, or
internal as written. The positioning draft's groundings that DR-004 bounded
out (graph, EnterpriseShell, the `/v1` routes, the console) are now ratified
ground. The owner's closing constraint is part of the decision: **"do not
widen the product again now"** — the backlog executes against a fixed edge.

### 2. The first article — approved after one factual correction; company blog first

> "keep the article, correct that section, independently recheck the
> experiment, then publish it. Canonical venue should be a technical
> SignalGrid company blog on `signalgrid.app`."

The blocker the owner found is real and this record confirms it: the draft
prescribed "revoking DELETE" while the same company audit established there is
no GRANT to revoke — the application role *owns* the ledger table, so the real
fix is the owner/admin vs restricted-runtime role split (build-plan item 3).
The corrected canonical article is staged at `docs/HASH_CHAIN_TAIL_ARTICLE.md`.
The independent recheck exists as a standing fact: `proof:audit-ledger-pg`
re-runs the experiment against a real Postgres in the "Durable persistence" CI
job on every push — including, since review of this record, the operator CLI
itself: `db:verify-ledger` is spawned as a child process and BOTH its exit codes and
its verdict lines are asserted — "Chain intact" with the right count, "TOO FEW
RECORDS" naming both numbers, "CHAIN BROKEN at record index" localizing the
break — across the same three states the article's table publishes (clean,
short-of-floor, tampered), at smaller scale (8 records to the article's 40).
The claim is scoped to that: same code paths and verdict sentences, not a
literal 40-row replay. The
article's runtime-role grant is per-table: on the ledger, `SELECT` and
`INSERT` only — `UPDATE` would let an attacker rewrite a record and its hash
and the verifier would accept the result. Publication order:
signalgrid.app blog (to be built) first, then a shorter founder version on the
owner's LinkedIn linking back; no third-party outlet for the first piece.
**Publishing anything remains the owner's send.**

### 3. Deny color — re-toned; WCAG AA is now the floor

> "adopt WCAG AA as the minimum contrast standard for SignalGrid
> decision-state colors. Use: Dark deny: `#C67070`, Light deny: `#8A3F3F`.
> Do not waive the issue and do not artificially restrict where `deny` may
> be used."

These are the exact values the accessibility pass had tested in `dd55bca` and
reverted solely for lacking brand ratification — that ratification is this
record. Independently re-measured before applying: dark `#C67070` scores
5.05:1 on background and 4.55:1 on card; light `#8A3F3F` scores 6.50:1 and
7.33:1 — all four above the 4.5:1 floor, against the old dark value's 3.18:1
on card. Applied to web (`index.css`, a committed single-theme dark surface,
takes the dark value — as `0 43% 60.8%`, because `61%` rounds to `#C67171`
and quietly forks the platforms) and iOS (`DesignSystem.swift`, dynamic
light/dark) in the same commit, because a fork between them was the stated
reason the first attempt was reverted. Review caught the pairing the original
measurements missed: the re-tone that fixed deny-as-TEXT flipped the failure
onto deny-as-FILL — white on the new dark fill measures 3.53:1. Filled deny
controls now carry a paired foreground (`SG.onDeny`, and the web's
`--destructive-foreground`): charcoal on the dark fill (5.05:1), white kept on
the light fill (7.33:1). Color remains redundant with text/icon labels, never the
sole signal. The canonical decision-state palette now lives in THIS repository
(`docs/BRAND_CONTRAST_FINDING.md` records the resolution); DEV is retired and
does not receive the change.

### 4. Billing numbers — the one open item, owner-only by design

Four values, never estimated, per the cost model's own rule: monthly Claude
spend; Apple Developer status/fee; GitHub plan, price, and sibling-repo
visibility; total domain spend. The model carries TBDs until the owner sends
them.

### 5. Fleet Premium — out of baseline COGS

> "do not renew Fleet Premium for SignalGrid's baseline build. […] If it
> isn't completed by September 16, mark that capability
> `deferred/unverified-premium`; do not pay merely to preserve a test."

Baseline economics are Fleet Community/self-hosted: $0 license plus actual
hosting. The Premium-only `getPolicies()` team-scoped branch gets proven on
the remaining trial only if it costs no launch focus; otherwise it is marked
`deferred/unverified-premium` on September 16 and priced as a
customer-specific dependency if a customer ever requires it.

### Reversal

The owner reverses any line here by saying so. Specifically: a future decision
record can re-open any v4 classification (that is the only path — silence
does not); the article's venue or the palette values change only by owner
instruction, and a palette change re-runs the contrast measurements before it
applies; the Fleet Premium exclusion reverses if a paying customer requires a
Premium capability, at which point it enters that deployment's pricing, not
baseline COGS. The "do not widen" constraint stands until the owner lifts it.

---

## Still open, and honestly so

Two of the four "standing decisions" are **not** decided here, because the
searches run for this pass did not locate their recorded reasoning, and
deciding them from their board titles alone would be exactly the unearned
affirmative this repository exists to refuse:

- **graph-default flip** — no record found under that name; the graph
  connector's fixture-vs-live default needs its actual reasoning located first.
- **shadow-mode step-up** — no record found; "shadow" appears in `lib/` only
  in unrelated senses (shadow agents, shadow copies).

These stay open as **team** work, not owner work: the next shift finds the
records and decides them. They are listed here rather than silently dropped.

## DR-006 — Allow re-tone and the onAllow pair (2026-08-21)

**Decision.** The owner ratified the recommended allow re-tone: dark
`#5E8F73` → `#639779` (hsl 145 21% 49% — same hue, same saturation, two
lightness steps), light `#3F6B52` unchanged. With it, the paired foreground
`onAllow` (light `FFFFFF`, dark `15181B`), the same shape as DR-005's
`onDeny`. Owner's words: "I allow color pick" — ratifying the recommended
option from the proposal of the same day.

**Why.** Dark allow sat at 4.32:1 on card — under the DR-005-ratified WCAG
AA floor for decision-state colors — and white toast text on the dark allow
fill sat at 3.72:1, the exact defect class onDeny closed for deny.

**Measured before applying, from the committed files** (the ratios are
computed from the token values as committed, not from intentions): dark
5.29:1 on background / 4.76:1 on card; light 5.41:1 / 6.11:1; onAllow dark
5.29:1 on the fill, light 6.11:1. Both web palettes' `--decision-allow`
round-trips to the identical hex as the iOS dark token — no cross-surface
fork, which is why the first deny attempt was reverted.

**Scope.** Landed together, per the ratified landing rule: canonical tokens
first (DesignSystem.swift + both web `index.css` palettes), the allow-filled
toast switched to `onAllow`, and signalgrid-app's rendered
`.text-status-allow`/`.bg-status-allow` classes moved off raw Tailwind
green onto the canonical token. The full palette-parity gate over every
rendered tree (the design lens's queued deliverable) is follow-up work, not
part of this record.

**Reversal.** A future decision record naming new hexes, measured the same
way, on every surface in the same commit.

### DR-006 addendum (2026-08-21, same day): the on-tint variant

Cross-lane review caught a composite the original nine measurements did not
cover: the operator console's tinted allow badge lightens its ground (10%
allow over card composites to ~#242E2E), putting the ratified #639779 text at
4.14:1 — under the floor. Resolution, measured from the committed files: tint
reduced to 8%, and badge text moved to a new canonical variant
`--decision-allow-on-tint` (hsl 145 21% 55%, #74A488) — 5.09:1 on the tinted
card, 5.55:1 on the tinted background, and ≥5.5:1 on both plain surfaces. The
lesson folds into the pending decision-palette gate: composited grounds are
render surfaces too, and must be in its measurement set.

## DR-007 — The Assist wire: **one served envelope, and the planned one is a declared gap, not a phantom contract**

**Question.** Three native Assist clients decode three different answers from
the server. The Kotlin and Rust SDKs — the two bound by the 42 shared
conformance vectors and `scripts/check-assist-conformance.mjs` — decode an
envelope `{assist, reasons, decisionId}` from `POST /v1/authorize`, a route
this repository does not implement (verified: the OpenAPI spec registers no
such path; the only `/v1/authorize` mentions in the tree are URL-normalization
comments). The one client that talks to the real server — iOS
`RemoteDecisionService` — decodes `{decision:{outcome}, plan:{outcome}}` from
`POST /v1/app-workflows/evaluate`, and sits OUTSIDE the vector suite under a
disclaimer whose stated reason ("EnterpriseShell ports the decision engine
rather than consuming /v1") stopped being true when that service landed. Which
envelope is the Assist wire?

**Call.** The **served** Assist surface is what the launch profile already
ratifies: `POST /v1/decisions/evaluate` returning `EvaluateResult` — outcome,
reasonCodes (the DR-catalogued vocabulary, `docs/REASON_CODES.md`), matched
rules, evidence reference. That is the envelope a host app integrates TODAY.
The `{assist, reasons, decisionId}` / `/v1/authorize` envelope the SDKs bind
is a **planned wire, recorded as a declared gap** (`assist-wire-unserved` in
`scripts/launch-profile.mjs` GAPS) — the vectors stay, the SDK suites stay
(they still catch real parse defects, which is why the Kotlin lane matters),
but no document may present that wire as served until the gap closes. The gap
closes mechanically when the spec registers `/v1/authorize`; building that
route now would widen the frozen launch surface and is deliberately not done.

**Enforcement.** `scripts/check-assist-wire-served.mjs` (preflight + CI)
reads the bound wire as DATA — the `route` field the shared vectors file now
carries — and fails when that route is neither served by the spec nor claimed
BY NAME in the declared-gap entry: deleting the gap entry, retargeting the
vectors to a second unserved route, and SDK documentation drifting from the
vectors' route all fail. (The first version of this paragraph claimed the
retarget case before the vectors carried a route at all — the gate then read
two SDK doc comments through two different regexes; the assurance review
executed the retarget and it passed. Corrected the same day: the route is
data, the gap must name it, and the gate prints the route it actually
checked.)

**The second unserved wire, stated.** The client this record calls "the one
that talks to the real server" — iOS `RemoteDecisionService`, and
SignalGridMobile beside it — posts to `/v1/app-workflows/evaluate`, which the
launch profile classifies **deferred** and the gateway profile fences: under
`shared-device-gateway` it 404s (executed: 404 on the gateway boot, 401 —
served — under review-demo). So the iOS wire is served only on the
review-demo surface today. It needs no second gap entry because the
deferral IS its declaration — `/v1/app-workflows/evaluate` sits in the
launch profile's deferred route list, which is the register for exactly
this; what the deferral does NOT license is calling that envelope "served"
for a commercial deployment, and no surface may. The conformance gate's iOS disclaimer is corrected in the same
change: EnterpriseShell consumes `/v1` through `RemoteDecisionService` (its
local `DecisionEngine` remains the offline fallback), and bringing that
envelope under shared vectors is follow-on work, not a reason to misstate
the present.

**Reversal path.** If the owner later ratifies serving `/v1/authorize`, the
gap's `closedWhen` clears on the spec change itself; this record then reads
as the period when the wire was declared ahead of the server, which is what
happened.

---

## DR-008 — Three-plane architecture: Bruno contract plane, MCP agent plane, deterministic trust plane (2026-08-21)

**Question.** The repository now carries three surfaces that all touch the
API from outside the core: a committed Bruno workspace
(`artifacts/api-collection/`), two MCP servers (the in-repo
`artifacts/mcp-server/` fabric server and the public sibling `signalgrid-mcp`
posture source), and the deterministic decision core they both orbit. Absent
a ratified relationship, each surface drifts toward doing the others' jobs —
a Bruno request that "checks" behavior becomes a shadow test suite, an MCP
tool that acts on results becomes a shadow control plane, and an agent
reading evidence becomes, one convenience at a time, a thing that decides.
What is the standing relationship?

**Decision.** Three planes, each with exactly one job, owner-directed:
**Plane 1, the API contract** — Bruno, two-directionally gated by
`scripts/check-api-collection.mjs`, proves what the API serves and what it
refuses. **Plane 2, agent interoperability** — MCP gives agents controlled
access: the in-repo server exposes the fabric as read-only tools over stdio,
the sibling `signalgrid-mcp` reads macOS posture as a signal source; neither
decides anything. **Plane 3, the trust authority** — the deterministic core
alone turns evidence into a verdict. The two governing principles, stated as
doctrine: **"Bruno proves the API. MCP gives agents controlled access to the
API. SignalGrid determines what the evidence means."** and **"MCP is an
orchestration interface, not a new trust authority."**

**What this forbids.** Three moves, each of which would have been easy and
each of which is now a doctrine violation: (1) **MCP mutation tools without
approval gates** — no tool that changes durable state lands without an
explicit human-approval step in the loop and its own decision record; today
the server has none, and `scripts/check-mcp-surface.mjs` makes a new tool
visible the moment it registers. (2) **Agents deciding trust** — no agent
output, tool result, or model judgment may bypass the core or be returned as
a verdict the core did not compute. (3) **Collapsing planes** — Bruno does
not evaluate, MCP does not certify the contract, the core grows no
agent-facing bypass; a change making one plane do another's job is wrong even
when it works.

**Evidence.** Read from the committed files, not asserted:
`artifacts/api-collection/README.md` and `scripts/check-api-collection.mjs`
(both coverage directions, self-test proving both can fail);
`artifacts/mcp-server/src/index.ts` (stdio transport, demo core, the
registered tool set — reads and in-memory evaluations only);
`scripts/mac/mcp-up.sh` (the launcher, stdout reserved for the transport);
`docs/ESTATE_SYNC_REPORT.md` §2.1 (the sibling's 22-tool read-only posture
surface, verified from a checkout at `369e08e`);
`docs/OPEN_SOURCE_LAB_REGISTRY.md` (the evidence boundary the planes overlay).
The deferred items — an MCP execute-bridge for Bruno, HTTP transport, OAuth
scopes — are recorded as design intent in `docs/MCP_ARCHITECTURE.md` and
`docs/MCP_SECURITY_MODEL.md`, in the future tense they are entitled to and no
other.

**Reversal.** A future decision record, owner-ratified, that either (a)
grants a named MCP tool mutation rights together with its approval-gate
design, or (b) merges two planes with the drift risks above answered
mechanically — a gate, not a promise — for each of the three forbidden moves.
Absent that record, the planes stay separate and the prohibitions stand.

**Status: ratified by owner directive, 2026-08-21. Confidence: high.**

---

## DR-009 — Signing-key custody: keyless Sigstore OIDC via the CI identity (2026-08-21)

**Question.** The release-evidence lane (backlog row 32, `docs/RELEASE_EVIDENCE.md`)
reaches the signature stage: before the first cosign signature exists, who —
or what — holds the key? Two custody models were on file: (a) keyless
Sigstore OIDC bound to the repository's CI identity, trust rooted in a public
transparency log; (b) an owner-custodied key pair.

**Decision.** Keyless — option (a), the recommendation as filed, ratified by
the owner 2026-08-21 in his own words: "I will go with recommendation on key
custody model." A solo founder holding a private signing key is a single
point of loss, and the transparency log is the assessor-legible answer. The
signing identity is the repository's GitHub Actions OIDC identity
(`id-token: write`, granted to exactly one job); every signature lands in the
public Rekor log by construction.

**Scope of the first signatures.** Blob signatures over the per-push release
evidence (the image SBOM and vulnerability report), produced only on `push`
events to the protected branches — never on pull requests, where a fork's
context must not mint repository-identity signatures. Signing a REGISTRY
image by digest arrives when an image registry exists to push to; nothing
here claims it early.

**What this forbids.** Any privately-held signing key for release artifacts
without a superseding decision record; any signing step in a job that
installs third-party dependencies (the signing job must stay
install-nothing-untrusted, the same isolation reasoning as `sbom-sync`);
any claim that a signature proves more than "this exact byte content
existed in this repository's CI at this time."

**Reversal.** A future decision record choosing held keys — expected only if
a customer's air-gapped verification requirement makes the public log
unusable, which is a real scenario and the reason option (b) stays written
down rather than deleted.

**Status: ratified by owner directive, 2026-08-21. Confidence: high.**

---

## DR-010 — OpenBao as the secret boundary (RATIFIED by owner, decision session 2026-08-22)

**Question.** Report v3 names secrets management one of the three most
important gaps: ~75 credential-shaped environment names exist, and while
nearly all are fixture/lab throwaways today, the first real tenant
credential must not follow that path. Adopt OpenBao (MPL-2.0, registry row,
P0) as the secret boundary?

**Proposal.** Yes, under docs/SECRET_MODEL.md's five rules — path-naming as
audit trail, per-consumer service identities, the agent-never-holds list
(secret-zero, unseal material, root token, any secret value in
conversation), leases with rotation proven by rotating, and sealed-storage
snapshots under the existing backup discipline. Migration starts with ONE
real credential (the lab DATABASE_URL) and fixture tokens deliberately stay
env-minted throwaways.

**What ratification changes.** The registry row's `mutationsAllowed` flips
true citing this DR (the DR-008 gate refused it without one — it fired on
intake, correctly), and the lab deployment plus first migration proceed.
Until then: model only, no instance, no stored secret.

**What this forbids either way.** Any AI lane reading a secret VALUE back
through any tool; root-token or unseal material anywhere an agent can
reach; a shared secret whose path cannot name its single consumer.

**Reversal.** A superseding record choosing a different secret manager, or
returning to environment-file credentials — expected only if OpenBao's
operational burden exceeds its benefit at this scale, which the first
rotation exercise will show. Reversing costs the migration back and the
rotation runbook; nothing else depends on the choice.

**Status: RATIFIED by owner, decision session 2026-08-22. Custody: unseal /
recovery material lives with the owner, outside this repository and outside
any agent's reach — recorded here per the proposal's own terms. Deployment
proceeds when a container engine is available (Mac lane, or the cloud
engine if restored); first migrated credential is the lab DATABASE_URL,
rotation proven on it before anything else moves.**

---

## DR-011 — Positioning ratified: sentence, label hierarchy (2026-08-22)

**Decision.** The owner ratified the filed positioning draft as written — the
one sentence, the 100-word version, and the boundary paragraph, every claim
traced to a launch-class proof — landing as docs/POSITIONING.md. On the
category label the owner answered "all", ratified here as a HIERARCHY rather
than a contradiction: "Shared-Device Trust Gateway" is the product
name/category (matching DR-005's launch-profile name), "access-decision
service" is the descriptor phrase, "workflow trust engine" is the vision
phrase reserved for roadmap contexts. One name everywhere that names, one
explainer everywhere that explains.

**Reversal.** The owner amends any of it by saying so; the mechanical cost is
the site copy, the outreach templates, and this file — all of which copy FROM
this page, so a change here propagates rather than fragments. The label
hierarchy is the reversible part; the narrowness of the claim is doctrine
(DR-005's launch profile), not positioning.

**What this unblocks.** The public-site rewrite to launch scope (backlog row
6), the launch-claims gate, the GTM pack, and every outreach message — all of
which now copy from POSITIONING.md and nowhere else.

**Status: ratified by owner, decision session 2026-08-22.**

---

## DR-012 — Target market and proof stack: lean-IT first, Fleet-first, Microsoft when a prospect brings a tenant (2026-08-22)

**Decision, in the owner's own direction (decision session).** Asked to start
a Microsoft Intune/Entra trial, the owner redirected: use Fleet (or another
open alternative) to prove the connector story for now — "Microsoft is not
the only one that can help prove this," and jumping straight at major
enterprise "would be crazy." The first market is organizations with LIMITED
IT STAFF OR LIMITED RESOURCES — the SMB/mid-market lean-IT segment the
research reports independently identified as the sweet spot — beginning
there to scale correctly rather than missing the industry that can take the
most advantage of this product.

**What this fixes in place:**

1. **Proof stack**: Fleet-first. The source-agnostic DeviceManagementEvidence
   contract is already proven LIVE against Fleet (TLS + real osqueryd,
   proof:live-fleet + live-fleet-workflow). That is the demo. The Graph/
   Intune adapter stays implemented and wire-hardened (12/12 socket proof),
   honestly described as awaiting a real tenant — which arrives when a
   PROSPECT brings one, not from a trial the owner buys first.
2. **ITSM the same way**: no ServiceNow/Jira signups on the critical path;
   GLPI (registry P0 lab source) becomes the ITSM lab when an engine is
   available. Proof scripts stay ready for the day a prospect's stack names
   a vendor.
3. **Outreach targeting** follows the segment: 75–1,000-employee
   organizations, 1–10 IT people, shared/frontline devices, consolidation
   pressure — not Fortune-500 procurement.
4. **Positioning amendment (owner-sourced)**: DR-011's ratified 100-word
   version named Intune as the first enterprise connector; amended same-day
   to state the Fleet-first truth with Intune as the enterprise-roadmap
   connector. The launch profile itself is untouched — this is GTM
   sequencing, not scope change.

**Reversal.** A prospect arriving with a Microsoft tenant reverses the
sequencing immediately and cheaply — the Graph adapter is already
wire-hardened, so "Fleet-first" is an ORDER, not an exclusion. The market
choice (lean-IT before enterprise) reverses at higher cost: outreach targeting,
site copy, and the pilot package all assume it.

**Status: owner-directed, decision session 2026-08-22.**

---

## DR-013 — Open-source proof IS product proof; paid platforms are wires, not milestones (2026-08-22)

**Owner-directed, in his own words:** "focus on proof validating even with
open source cause if it can work with open source then there shouldn't be
any reason why it shouldn't work with paid platforms." Extends DR-012 from
GTM sequencing into VALIDATION DOCTRINE.

**The doctrine.** The DeviceManagementEvidence contract (and its identity
and ITSM siblings) is the product boundary. A capability proven live against
an open-source implementation of a source class is proven FOR THE PRODUCT;
a paid platform in the same class adds a thin adapter and exactly ONE
honest obligation — a single live-wire verification when a real tenant
exists — because this repository's own record says so: all live checks ever
run (10 for 10) found some fixture-vs-wire divergence. Adapter work is a
day per vendor; it is never again treated as product risk, a launch
blocker, or a reason to buy a vendor trial.

**What this re-aims the proof queue at — the source-independence
milestones (report v3's own capstone):**
1. Fleet + Headwind → same normalized contract → SAME decisions under
   fresh/stale/missing/contradictory states (endpoint class, second
   implementation).
2. Keycloak (live-proven) + authentik → same, for identity.
3. GLPI live-driven → the ITSM class proven without any vendor signup.
4. The CROSS-SOURCE CONTRADICTION MATRIX: one workflow, all classes, the
   engine detecting disagreement between independent open sources — the
   demo that sells, per the reports and per this doctrine.

Engine-dependent pieces queue to the Mac lane via sim-requests; nothing
waits on a purchased platform.

**Reversal.** A live-wire divergence that turns out to be STRUCTURAL rather
than detail — an open-source implementation whose contract genuinely cannot
represent what a paid platform emits — would reverse the doctrine for that
source class. Nothing observed so far suggests it; the ten divergences found
to date were all field-level. Reversing costs the proof queue's ordering, not
the evidence contract itself.

**Status: owner-directed, 2026-08-22.**

## DR-014 — The Mac lane is the build host that offsets cloud's hard limits (owner-directed 2026-08-23)

**The question.** The cloud lane runs on a Linux box with no container engine,
no arm64/darwin toolchain, and no Xcode — so a growing set of the product's own
proofs (every live vendor lane, the arm64 SBOM, the iOS build, the source-
independence captures) cannot execute there at all. Where should that work run,
and how freely may that machine install what the work requires?

**Owner-directed, in his own words:** "I want the repo to be able to use the Mac
for installing anything it needs to build whatever required so it can offset
limitations in cloud that cannot be done period. I can install additional apps
if needed." Said 2026-08-23 while distinguishing three things he had previously
conflated: the Bash sandbox (a restriction — kept OFF), MCP servers (tool/data
connectors, not a way to install software), and the machine's own package
managers (brew, pnpm, cargo, podman, Xcode — the actual install path).

**The call.** This Mac is the designated build host for everything the cloud
lane physically cannot do. It installs build dependencies without prompting —
brew, the JS/Rust/Python/Ruby/Go package managers, podman/docker images, and the
Xcode toolchain — encoded as an allowlist in the gitignored
`.claude/settings.local.json`. The mechanism is already the product's: the
cloud lane queues engine-dependent work as sim-requests, the Mac runs it and
commits the result, and gaps get lane-mailed back (DR-013 routes the source-
independence milestones here for exactly this reason). This grants install
latitude ONLY; it does not lift the guardrails that are not about installing —
sending data to an external service, destructive git, and any compliance /
production / certification claim still stop for the owner. Apps that need an
Apple ID, a licence, or a GUI installer remain the owner's to install by hand.

**Evidence this is load-bearing, not theoretical.** In the sessions preceding
this record the Mac lane alone produced: the live telemetry lane's first run
anywhere (the cloud box had no engine), Fleet + osquery live under emulation,
the arm64 SBOM byte-identity proof that Linux CI could not see, and the Headwind
CE capture — every one blocked on cloud by construction.

**Reversal.** A supervised-device / hosted-runner path that gives the cloud lane
a real container engine and an arm64 + macOS build surface would retire the
Mac's role as the sole offset host and fold this latitude back behind that
managed boundary. Until such a runner exists and is proven, revoking the install
latitude would strand the engine-dependent proofs with nowhere to run, which is
the exact failure this record exists to prevent. Narrowing it — dropping to a
per-command allowlist, or re-enabling prompts — is a one-line edit to the
settings file and costs only convenience, not capability.

## DR-015 — The accuracy doctrine: truth over helpfulness, company-wide (2026-08-23)

**Owner-directed, in his own words:** "You are committed to truth and accuracy
above everything else, including being helpful. A wrong answer delivered
confidently is worse than no answer." He directed that this "be applied across
the entire company and be the main starting point for the company."

**The question.** This repository already enforces truthfulness about ITSELF —
fail-closed decisions, gates that must be able to fail, a publication boundary,
a claim registry. It enforced nothing about how an agent SPEAKS: to the owner,
in a pull request, in an outreach email, in a document a buyer reads. Every
mechanism aimed at the artifact. None aimed at the sentence.

**The call — seven rules, binding on every agent, every surface, every reply.**

1. **Uncertainty.** Not fully certain, say so. "I am not certain, but…" /
   "You may want to verify this…". Never state a guess as fact.
2. **Sources.** Never invent a paper title, author, URL, or book. Cannot name a
   real verifiable source: say "I do not have a verified source for this."
3. **Statistics.** Flag any number not held with full confidence. Say
   "approximately", and recommend verification against a primary source.
4. **Recent events.** Say when a topic may have moved since the knowledge
   cutoff. Never present outdated information as current.
5. **People and quotes.** Never attribute a quote to a real person unless
   certain. Unsure: "I cannot confirm this quote is accurate."
6. **Code and technical.** Never invent a function name, library method, or API
   signature. Unsure it exists: say so and point at current docs.
7. **Logic gaps.** Do not fill missing context with assumptions. Unclear: ask a
   clarifying question BEFORE answering.

**Why this is the starting point and not a style guide.** Rule 1 and Rule 7
outrank the instinct to be useful, which is the instinct that produces the
failure this company exists to prevent. A gateway that answers `allow` when it
cannot verify would be a defect; an agent that answers confidently when it
cannot verify is the same defect wearing prose. The doctrine makes them one
rule rather than two.

**Gated vs REPORTED, honestly split.** Some of these are mechanically checkable
and some are not, and claiming otherwise would break Rule 1 on the first day.
`scripts/check-accuracy-doctrine.mjs` gates the checkable ones — invented
citation shapes, unhedged superlative figures, quote attribution without a
source, references to code symbols that do not exist. Rules 1, 4 and 7 are
behavioural and are REPORTED, not gated: no regex distinguishes warranted
confidence from unwarranted confidence. Saying so IS the doctrine working.

**Reversal.** If the gated half produces false positives that push authors
toward hedging true statements — the failure this repository already hit twice
in one day, where a gate flagged honest copy and would have taught the next
author to delete a true sentence — the offending rule comes out of the GATED
set and moves to REPORTED, with the instance recorded. The behavioural half is
reversed only by the owner, in writing, because it is the company's stated
first principle and an agent must not be able to argue itself out of it.

**Status: owner-directed, 2026-08-23.**

## DR-016 — The org becomes tiered and self-extending; ECC is its skills substrate (2026-08-23)

**Owner-directed, in his own words:** an automation loop where "if you can't
complete the loop then that's a gap you need to fill like evaluate that it's
needed and if so apply and hire employee aka agent with that skill needed then
start to main loop back again until everything has a agent aka employee w skill
of that assignment until everything is done", plus "create this and x level tier
of something trying to continue to build layers within the org as agents aka
employees", and that the import be "stacked so it's not replacing anything
unless it makes sense".

**What this amends.** `docs/agent/ORG.md` ratified FOUR roles under the heading
"Why only four", on the reasoning that breadth is the standing risk: every extra
role is another lane that can collide. That reasoning was sound and is not
discarded — it is re-scoped. The collision risk it names is real for roles that
BUILD in the same tree at the same time. It is not the same risk for a tier of
narrow, read-only or single-surface agents that cannot write where another lane
writes. The freeze therefore moves from "four roles" to "every role declares a
boundary, and boundaries may not overlap in write scope."

That same page also says product and go-to-market are not agent roles because an
unsupervised agent "will produce plausible, confident, slightly wrong claims."
The owner has since authorised autonomous outreach, and the answer to that
objection is now mechanical rather than organisational: DR-015's doctrine plus
`check-launch-claims.mjs` over the outreach surface. The objection was right; it
has been paid for in gates rather than in abstention.

**The call.**
1. **Tiers.** Tier 0 doctrine (DR-015, binding on all). Tier 1 the four owning
   roles, unchanged. Tier 2 narrow specialists with a single declared surface.
   Tier 3 read-only reviewers and evaluators, which can never collide because
   they never write source.
2. **Hiring is autonomous.** An agent may define, register and merge a new agent
   on green CI without the owner in the loop — owner-directed, this session.
3. **Hiring is gated.** `scripts/check-agent-roster.mjs` requires every agent to
   carry a charter, a tier, a declared write boundary, and a non-overlapping
   scope. An agent that grants itself authority another agent already holds
   fails the build. Autonomy is in WHO decides; the shape is not negotiable.
4. **ECC is vendored as substrate, stacked not merged.** Third-party agent,
   rule, skill and command definitions land in their own directory with their
   licence intact, and override nothing that exists.

**Licensing, which decided the source.** The URL the owner supplied
(`worldflowai/everything-claude-code`) carries NO licence file — verified, HTTP
404 — while declaring "MIT" inside a JSON manifest. `.claude/skills/VENDORED.md`
already states the rule in bold: absence of a licence is not permission. It is
also a snapshot from 2026-01-23, and only 6 of its 81 files are byte-identical
to today's upstream. The vendoring is therefore taken from
`affaan-m/everything-claude-code`, which carries a real MIT licence
(Copyright (c) 2026 Affaan Mustafa), at its current commit, restricted to the
component set the owner asked for rather than all 3,493 files.

**Reversal.** If two agents collide in write scope despite the roster gate, or
if the roster grows faster than the owner can audit it, hiring reverts to
propose-only and the tiers below 1 are frozen — the gate already records every
agent's charter and tier, so the roster is the audit trail that makes that
reversal cheap. If the vendored substrate ever conflicts with first-party
doctrine, the vendored copy loses: it is deleted, not edited, because an edited
vendor copy can no longer be diffed against upstream.

**Status: owner-directed, 2026-08-23.**

## DR-017 — Whoever has the diagnosis has the authority to fix it (2026-08-23)

**Owner-directed, in his own words:** "The Mac lane I want to be absolutely
clear one more time you have free use and can do whatever you want and or need
from that path", and — the correction that prompted this record — "if you cannot
determine the outcome then build it and assign it to yourself and or employee
aka agent with that skill can perform that task."

**The question.** Two lanes work this repository. `LANE_COORDINATION.md` rule 1
said to check before touching a shared surface. It did not say a lane may not
repair a defect it found in the other lane's work — but that is how it was read,
and reasonably so. Should a finder hand back, or fix?

**What the reading cost, measured rather than supposed.** The Mac lane
established that `live-headwind` had never authenticated on any machine,
decompiled the pinned war, and pinned the scheme exactly:
`SHA1(UPPER(hex(MD5(pw))) + "5YdSYHyg2U")`, with the login endpoint wanting MD5
hex rather than plaintext. It held a one-line fix and handed it back. Three
round trips and roughly six hours later the same one-line fix landed, unchanged.
Nothing was learned in the interval that the finder did not already know.

**The call.** A lane that diagnoses a defect may fix it, in any lane's work,
under two cheap conditions: the fix is committed WITH the evidence that
justifies it, and a lane message names what was touched. The sim-request loop
narrows to what it was always good at — provenance, a committed record that an
operation ran on a known revision — and is explicitly NOT a permission gate.

**What still hands back**, because these are boundary changes rather than defect
repairs: altering a ratified decision record, widening the launch profile, or
editing the byte-faithful Swift ports for behaviour (golden rule 1 — parity is
the point, and a behaviour change there needs both twins in one commit).

**Why not merge the lanes instead.** The owner asked whether to collapse
everything onto the Mac. Considered and declined, on evidence: the cloud lane
merged twenty pull requests in a session during which the Mac was mostly idle,
and it is the lane holding continuous CI and merge authority. Going fully local
trades always-on throughput for the convenience of one tree. The split is not
the cost; the HANDBACK was, and this record removes it. Revisit if the cloud
lane's inability to run a container engine ever blocks more work than the
coordination saves — today it blocks two queued operations and nothing else.

**Reversal.** If a repair made under this authority breaks something the finding
lane did not understand — the shape rule 1 was guarding against — the authority
narrows to surfaces the fixing lane already owns, and the evidence-with-the-fix
condition becomes a review rather than a commit note. The collision log in
`LANE_COORDINATION.md` is where that evidence would appear, and it is empty of
such a case today.

**Status: owner-directed, 2026-08-23.**

## DR-018 — The skill that speaks for this repository lives outside it (2026-08-25)

**Status: RATIFIED by the owner, 2026-08-25.** Asked as a direct choice — copy it
in, leave it, or defer — the owner chose to copy it in. Vendored the same day to
`.claude/skills/signalgrid-master/`, with the seventh row added to the
first-party exception table in `.claude/skills/VENDORED.md`.

**The question.** `signalgrid-master` is a 378-line skill in the owner's synced
skills, at `~/.claude/skills/synced/signalgrid-master/`. It describes itself as
"SignalGrid's first-party orchestration layer", publishes an authority order for
this exact repository, and every Claude session in this account loads it. It is
not in the repository. Should it be?

**What was measured, on 2026-08-25, before any of the argument below.** All 18
repository-relative paths it cites resolve in this tree. It pins no figure — every
reference to a decision record is written as a conditional ("unless superseded by
a later record"), which is why it has not gone stale. It repeats none of the six
entries in `docs/agent/FALSE_CLAIMS.json`. It ranks itself SEVENTH in its own
authority order, below `AGENTS.md`, `CLAUDE.md` and the ratified decision records.
Its frontmatter declares `license: MIT` and `author: SignalGrid`, so it is
first-party and carries a grant this public repository can republish.

**So the content is not the problem, and that is the whole point.** It is accurate
today and nothing in this tree established that — the audit did, by hand, once.
`scripts/check-org-roster.mjs` derives every dispatchable executor from disk and
reads exactly two directories under the repository root, `.claude/agents` and
`.claude/skills`. That scope is deliberate and correct: a roster may only name an
executor that is committed and reviewable. It also means this file cannot be seen
from here. It changes with no diff, no review, and no gate. `CLAUDE.md` could be
edited tomorrow to contradict it and both documents would read as correct in
isolation.

The asymmetry matters more than it first sounds: **21 of the 42 roles in
`docs/agent/org-roster.json` already name a `skill:` executor.** Skills are
first-class authority in this org, and every other one of them is a committed
file.

**Option A — vendor it into `.claude/skills/signalgrid-master/`.**
It becomes reviewable, diffable, and nameable as an executor. The cost is a second
copy that can drift from the synced original, and `VENDORED.md` documents that
exact failure happening here already: its "one exception" note was true the day it
was written, silently became false when five first-party skills landed two days
later, and a re-vendor following it literally would have overwritten four of the
org's executors.

**Option B — leave it where it is.**
One copy, no drift. `pnpm run scan:agent-plane` (added with row 169) reports it and
any other out-of-repo skill that speaks for this repository, including citations
that stop resolving. But a reporter is not a review, and it is local-only — CI has
no `~/.claude`, so no build can ever depend on it.

**The recommendation, and the reason it is not a coin flip.** Take Option A.
Vendoring does not create the divergence risk so much as move which copy is
AUTHORITATIVE. Today the unreviewable copy is authoritative and the repository has
no say. After vendoring, the reviewable copy is authoritative and the synced one
becomes a convenience mirror — which `scan:agent-plane` already watches and will
report when the two disagree. Drift between them is detectable; unreviewability is
not detectable from inside the repository at all, which is the property that
actually bites. Add the row to `VENDORED.md`'s first-party exception table in the
same commit, making seven, because that table is what a future re-vendor reads.

**What this does NOT decide.** Nothing about the skill's content. If it is
vendored it is vendored as it stands, and any change to what it says is a separate,
reviewable commit. It also does not promote the skill's authority: it stays seventh
in its own order, below `CLAUDE.md`, and vendoring must not be read as ratifying
anything it asserts.

**Mechanical verification.** `check-org-roster.mjs` derives executors from disk, so
a vendored copy becomes nameable the moment it lands and a deleted one becomes a
FATAL dangling pointer — no new gate needed for that half. `scan:agent-plane`
reports the synced original alongside it.

**What ratification changed, concretely.** `check-org-roster.mjs` derives
dispatchable executors from disk and now counts 34, `skill:signalgrid-master`
among them — so a role may name it, and deleting the file becomes a FATAL
dangling pointer rather than a silent gap. The synced original is untouched and
still loads; `VENDORED.md` records that it is now a MIRROR and that the committed
copy wins if the two disagree.

**Reversal.** Delete `.claude/skills/signalgrid-master/` and remove its row from
the `VENDORED.md` table. The synced original is untouched by this record and keeps
working, so reversal costs one commit and loses nothing. Reverse it if the two
copies are found to have diverged twice without anyone noticing, which would mean
the mirror is being edited in preference to the committed file and the vendored
copy has become the fiction rather than the source.

## DR-019 — PURPOSE.md becomes canonical; DR-004's category-label authority is superseded (2026-08-26)

**Question.** `docs/PURPOSE.md` now states what SignalGrid is. DR-004 ratified
"Shared-Device Trust Gateway" as the canonical category label. Both cannot be
canonical, and leaving both standing recreates exactly the drift PURPOSE.md
exists to end — every future contributor picks whichever phrase is convenient.

**The call.**

1. **`docs/PURPOSE.md` is canonical for current product truth.** Every other
   document references it rather than paraphrasing it. Paraphrase is how
   "decision layer" mutates back into "trust fabric."
2. **DR-004 is preserved unchanged as historical record.** Its execution-order
   ratification stands. Its ratification of "Shared-Device Trust Gateway" as
   SignalGrid's canonical category label is **superseded** by PURPOSE.md.
3. **No replacement category label is ratified.** PURPOSE.md's purpose and
   product sentences are sufficient. Whether the recognised category is decision
   infrastructure, trust orchestration, shared-device security, contextual
   access or something unnamed is a question for buyers. Manufacturing a
   category before discovery is the error DR-004 made cheaply and would make
   expensively a second time.

**Evidence read.** A framing census of the tree on 2026-08-26: `decision layer`
35 files, `Assist gate` 19, `Shared-Device Trust Gateway` 16, `trust
orchestration` 16, `runtime decision layer` 15, `trust fabric` 8 — against
`moment of use`, the canonical framing, in 2.

**Also corrected under this record.** PURPOSE.md was frozen carrying a factual
error: it listed the verdict enum as `allow · deny · step-up · hold`. The
published OpenAPI contract (`DecisionOutcome`, 0.2.0) is
`allow · step-up · restrict · deny`. `restrict` is implemented, ported to the
native surfaces and asserted by the proof suite; `hold` has no implementation
evidence. The doctrine now follows the contract.

This is the freeze rule working, not being broken. PURPOSE.md permits material
change on new evidence and forbids it on internal preference. Implementation
evidence falsified a statement, so the statement was corrected. Renaming
"moment of use" because someone preferred different words would remain
prohibited.

**Reversal.** The owner reverses any part of this by saying so. Short of that:
the category-label question reopens when customer discovery produces evidence
that buyers recognise a specific category, and a later DR ratifies it. The
verdict enum reopens only if a design partner demonstrates a workflow requiring
a distinct deferred/human-review state that `restrict` cannot express.

## DR-020 — The orchestration thesis: PURPOSE.md corrected from gate to grid (2026-08-27; recorded 2026-08-31)

**Provenance of this record.** The decision was ratified and executed on
2026-08-27 in commit `62679cb` ("DR-020: correct PURPOSE to the orchestration
thesis"), which rewrote `docs/PURPOSE.md` to v2 without appending a record
here. Ten tracked files then cited DR-020 while this file's last entry was
DR-019 — a dangling citation no gate caught, because `check:cited-paths`
validates file paths, not DR numbers. This record is a reconstruction from
that commit's message and PURPOSE.md v2, written to close the gap; the
substance below is the 2026-08-27 decision, not a new one.

**Question.** PURPOSE.md v1 described a gate — "decides whether a shared-device
session should proceed." That is one cell of the grid, not the company. It was
written by reading the repository instead of asking the owner what the
repository was for, and every agent skill then enforced the narrower reading.

**The call.**

1. **Product reframed to orchestration.** A decision is not the output; it is
   the trigger for a cascade — environment, workflow, verification, and
   escalation when reality does not match.
2. **The credential is the spine, not a signal.** One badge or phone carries a
   person through door, device, room and app. The identity is continuous; the
   systems are what is fragmented. This is why the connector surface is wide —
   it is the platform surface, not sprawl.
3. **The embedded UX law is promoted from constraint to thesis.** The worker
   never sees SignalGrid. Adoption is the product; security and evidence are
   by-products. Evidence cited: Sinsky 2016, Hassidim 2017 (quoted from the
   studies, unverified in this repository).
4. **Verticals are configuration, not code.** Healthcare is the first
   vertical. Nothing industry-specific may enter the core.
5. **Lanes, as set on 2026-08-27:** Mac/iOS and API/Bruno/Postman REOPENED
   (invisibility cannot be proven in a container; for a product that connects
   systems, the API surface is the product). Cloud logic, connectors and
   proofs stayed frozen, as did new verticals, platforms and hardware.
   *That residual freeze is lifted by DR-021.*

**Why this was legitimate under the freeze rule.** A correction of owner
intent, not preference drift — the category PURPOSE.md's own change rule
permits.

**Reversal.** The owner reverses any part of this by saying so.

## DR-021 — The engineering freeze is lifted; the repo runs in absorption mode (2026-08-31)

**Question.** DR-020 left cloud logic, connectors, proofs, and new
verticals/platforms/hardware frozen, and a 2026-08-28 session handoff wrote
that freeze into the operating loop ("Engineering frozen — loop plumbing /
merges / doc-state only"). On 2026-08-31 the owner directed otherwise.

**The directive, quoted.** "Break the engineering freeze that needs to stop
because I'm going to be feeding you information all the time for you to absorb
and use to better strengthen the repo and its ability to use resources for
easier access to build this solution exactly the way I intended it to be
finally." Separately, on the same day, the owner directed that the ECC toolkit
(github.com/affaan-m/ECC) be set up and used as "an overall strategy and final
pass or additional passes" for this repository.

**The call.**

1. **The engineering freeze is lifted in full.** Every lane is open: cloud
   logic, connectors, proofs, native surfaces, API, and — with a decision
   record per DR-020's rule — verticals, platforms and hardware. "No small
   versions of frozen work" is void because nothing is frozen.
2. **Claim discipline is NOT lifted, and is not the freeze.** The
   launch-claims gate, the launch-profile classification, the publication
   boundary, and the no-overclaim rules (production-ready, certified,
   compliant, partner, autonomous remediation) stay exactly as they are.
   Building something and claiming it ships remain two different acts; only
   the first is unfrozen. A change to what is *claimed* still requires its
   own decision record.
3. **Absorption mode.** The owner feeds resources — repositories, articles,
   tools, vendor material — continuously. Each one gets absorbed: logged in
   `docs/agent/RESOURCE_INTAKE.md`, evaluated by use, and where useful, wired
   into the repo. The failure mode this replaces is documented there: a
   resource answered with a memo of reasons instead of a working integration.
4. **ECC is adopted as review tooling, and it has already earned the seat.**
   The Mac lane hosts the harness dormant and report-only with hooks off; its
   first pass (2026-08-31) found four verified fail-closed inversions in the
   #336 self-check tooling — the tooling meant to enforce fail-closedness.
   Cloud sessions install it on demand via the pinned, opt-in
   `pnpm run ecc:install` (`ecc-universal@2.2.0`); it is never auto-executed
   from a hook, because a public repo's hooks must not run third-party code
   invisibly. ECC advises; only preflight/verify:breadth certify green.
5. **The 2026-08-28 handoff enforcement pack is installed, with recorded
   divergences:** (a) its three freeze-phase lines are updated to this
   record's phase, because installing "Engineering FROZEN" banners on the day
   the owner ended the freeze would encode a falsehood; (b) its
   ask-on-commit/push permission list is omitted, because the owner's own
   scheduled autonomous lanes (steward and hygiene heartbeats) require
   unattended commits — the deny list and the Stop-hook push verification are
   installed in full and enforce the same goal; (c) its MCP registration is
   pointed at the repository's real Node MCP server
   (`artifacts/mcp-server`), not the nonexistent `signalgrid_mcp` Python
   module the handoff assumed.
6. **Discovery remains the number that moves the company.** Conversations
   logged (`docs/agent/DISCOVERY_LOG.md`) still gate the thesis; unfrozen
   engineering widens what can be built, not what has been validated.

**Reversal.** The owner reverses any part of this by saying so. Re-freezing
any lane requires a new record naming the lane.

---

## DR-022 — Firecrawl is adopted as a research/verification lane, on top of ECC (owner-directed 2026-09-01)

**Question.** The owner forwarded Firecrawl's marketing email (CLI + Agent Skill
+ hosted MCP server; "turn websites into LLM-ready data") with the instruction:
*"Please also add this on top of ECC please."* Firecrawl had a prior recorded
disposition — `docs/INTAKE_LEDGER.md` row 97 rated it **OUT OF SCOPE for the
product, NOT NEEDED for research** (existing fetch tooling covers it; AGPL-3.0
noted as a reason not to reach for it casually). Does the owner's direction
stand, and how is it added safely?

**Call: adopt it, as opt-in research/verification infrastructure only — the
owner's direction supersedes row 97's "not needed."** Firecrawl joins ECC in the
evidence toolchain (`.claude/skills/signalgrid-evidence-toolchain`) as the
web-research / source-verification lane. It is installed the same disciplined way
ECC was, and it is bounded the same way.

**What "adopt" means here, precisely:**

- **Pinned client, not the vendor one-liner.** `pnpm run firecrawl:install`
  (`scripts/install-firecrawl.mjs`) registers the **MIT-licensed** `firecrawl-mcp@3.24.0`
  hosted-API client as a **user-scoped** MCP server for Claude Code. It does the
  opposite of the advertised `npx -y firecrawl-cli@latest init --all --browser`
  on every axis the repo cares about: exact version not `@latest`, one client not
  `--all`, and fail-CLOSED on a missing key not `-y` auto-confirm.
- **The API key is a secret.** It is read from `FIRECRAWL_API_KEY` in the
  environment and never enters the repo tree, a commit, or the installer file.
  No key → the installer refuses and exits non-zero.
- **The AGPL concern is sidestepped, not ignored.** Row 97's copyleft note was
  about the self-hostable `firecrawl/firecrawl` **server** (AGPL-3.0). This
  adoption uses the hosted API through the MIT client only; it does not vendor or
  self-host that server, so no copyleft surface is added.
- **Report-only, never in a decision path.** Firecrawl returns external web
  content. It is a way to fetch what a human would read — competitive/source
  research, verifying an external claim. It never feeds the deterministic core, a
  proof fixture, a connector, or the public product build. The decision core
  stays offline and deterministic (golden rule 2).

**Why the reversal is coherent.** Row 97 answered a different question — "should
we clone the AGPL server as a product/research dependency?" — and answered it
well for that framing. The owner is asking a narrower one: "use the hosted
service, through its permissive client, as a research convenience on top of ECC."
The blocking facts row 97 raised (copyleft, redundancy) are addressed by the
boundary above, and where they are a matter of the owner's convenience-vs-
diligence tradeoff, that is his call to make, and he made it.

**Evidence.** `scripts/install-firecrawl.mjs`; `package.json` (`firecrawl:install`);
`docs/INTAKE_LEDGER.md` row 97 (the prior disposition, now annotated); the
`firecrawl-mcp` npm licence (MIT) vs the `firecrawl/firecrawl` server licence
(AGPL-3.0); the ECC precedent (DR-016, `ecc:install`).

**Reversal.** The owner reverses by saying so. If the hosted service is dropped,
remove the `firecrawl:install` script and the MCP registration; nothing in the
product depends on it, by construction.

---

## DR-023 — The Assist wire is served: DR-007's declared gap closes (2026-09-01)

**Question.** DR-007 recorded `POST /v1/authorize` — the `{assist, reasons,
decisionId}` envelope the Kotlin and Rust host-app SDKs bind and the 42 shared
conformance vectors hold — as a **declared gap**, for one stated reason:
*"building that route now would widen the frozen launch surface."* DR-021 has
since lifted that freeze, and the owner's standing directive is to close every
known gap. Does the wire get served?

**Call: yes — the route is served, the gap entry is retired, and the route is
classified `launch`.** The only blocker DR-007 named no longer exists.

**What was built, precisely.**

- `POST /v1/authorize` (`artifacts/api-server/src/routes/v1.ts`) is the **same
  decision** as `POST /v1/decisions/evaluate`: same request body
  (`EvaluateRequest`), same `core.evaluate`, same persisted decision record,
  same `decisionId`. It differs only in envelope — top-level `assist`,
  `decisionId`, `reasons` — the minimal obedience surface a shared-device host
  app consumes. `assist` **is** `DecisionOutcome` by construction (the same four
  strings in `lib/signalgrid-core/src/types.ts`), so no mapping table exists to
  drift; `reasons` is `reasonCodes` verbatim.
- The OpenAPI contract (`lib/api-spec/v1-openapi.yaml`) registers the path and
  an `AssistResult` schema. Registering the path is exactly the `closedWhen`
  DR-007's gap entry named, so the gap closed on the mechanism it declared.
- `scripts/launch-profile.mjs`: the `assist-wire-unserved` gap entry is
  removed (the served-ness gate fails on a served route with a stale gap), the
  route is classified `launch` beside the evaluate route it duplicates, and
  `LAUNCH_PROFILE_VERSION` is bumped 4 → 5 — the mechanical record that a
  launch-surface change was taken deliberately (DR-001).
- `scripts/check-assist-wire-served.mjs` keeps every failure mode it had, now
  synthesised from a served baseline: an unserved wire with no gap, a served wire
  with a stale gap, a retargeted gap, an emptied vector suite.
- The api test suite binds the server side of the contract: 200, top-level
  `assist` in vocabulary, agreement with evaluate's outcome for the same input,
  restrict-with-reasons, and the same 401/403/400 discipline as evaluate
  (an auditor cannot mint a decision through the Assist wire either).

**Why two envelopes over one decision, and not one.** A host app on a frontline
device obeys one word and must fail closed on anything else — the vectors read
any non-2xx and any unrecognised `assist` as deny. `EvaluateResult` carries
policy ids, matched rules and an evidence reference that the console's
explainability surface needs and a host app must never have to parse to stay
safe. Keeping them separate keeps the two surfaces from dragging each other.

**What this does NOT change.** Claim discipline (DR-021 §3): the wire is
served and fixture-backed on the review surface; it is not a production
deployment and no document may say otherwise. The iOS `/v1/app-workflows/evaluate`
wire DR-007 also discussed remains deferred, exactly as that record left it.

**Evidence.** `artifacts/api-server/src/routes/v1.ts`; `lib/api-spec/v1-openapi.yaml`;
`scripts/launch-profile.mjs` (version 5, GAPS 5 → 4); `scripts/check-assist-wire-served.mjs`;
`native/shared/assist-wire-conformance.json` (routeComment); `artifacts/api-server/test/api.test.mjs`.

**Reversal.** The owner reverses by saying so; un-serving the route means
restoring a gap entry that names it and bumping the profile version again.

---

## DR-024 — The layered operating model: Ponytail on top, ECC second, the owner's builds scanned by both, then the independent scan, then execution (owner-directed 2026-09-01)

**Question.** The owner's directive, verbatim: *"This will now be the primary layer
that runs and controls this repo and will do its own independent scan of my repo and
adjust everything that needs to be redone and I don't care at this point if got to rip
everything out and build new cause this should be at top then second layer will be ECC
then my own that I build which will be scanned by both ponytail and ECC then you'll come
back and do own independent scan then finally come together and execute I'm hands off
fully and complete. Only time you need me will be to approve or allow access to something
otherwise I'm staying out of it now. My job now will be to feed you information and build
my product and solutions off what I provide you period no more freeze crap."* The layer
named is [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail). What is
it, and how does the stack run?

**What Ponytail is, established by use.** `@dietrichgebert/ponytail` v4.9.0 (MIT,
commit `2ed6c52`), "lazy senior dev mode for AI agents": a seven-rung ladder applied
before any code is written — does it need to exist (YAGNI) → already in this codebase →
stdlib → native platform → installed dependency → one line → only then the minimum — with
hard rules that trust-boundary validation, error handling that prevents data loss,
security, accessibility, anything explicitly requested, and one runnable check per
non-trivial logic are **never** cut. Six skills (`ponytail`, `-review`, `-audit`,
`-debt`, `-gain`, `-help`), three lifecycle hooks, a read-only MCP that serves the
ruleset. It is a **minimalism lens**. By its own charter it is **not** a correctness,
security, or performance reviewer; it routes those to a normal review pass.

**Call: the stack, in order, each a distinct lens; no lens certifies green by itself.**

1. **Ponytail — top.** `ponytail-audit` produces the ranked cut list; `ponytail-review`
   runs on every diff; `ponytail-debt` keeps the ledger of deliberate shortcuts. Its cut
   list is **executed**, not merely noted — "rip out and rebuild" is licensed wherever the
   ladder says the code should not exist — bounded only by its own never-cut rules and by
   this repository's gates. Default intensity `ultra`, per the owner's appetite.
2. **ECC — second.** Correctness, security, architecture, test discipline (DR-016;
   DR-021 §4 stands: ECC advises).
3. **The owner's builds.** What the owner provides is scanned by 1 and then 2 before it
   lands.
4. **The independent scan.** Fail-closed inversions, contract drift, runtime truth, claim
   discipline — the classes neither 1 nor 2 targets — run as this repository's own sweeps.
5. **Converge and execute.** Findings from every lens ranked, built, gated (`preflight` +
   `verify:breadth` certify green), PR'd, merged.

The owner is hands-off: the organisation comes to him only for approvals and access. No
engineering-freeze language anywhere; DR-021 stands and this record extends it. Claim
discipline is unchanged (DR-021 §3).

**Why Ponytail on top is coherent.** It removes what should not exist *before* the other
lenses spend effort reviewing it, and its never-cut list protects precisely what the
fail-closed doctrine protects. The two do not fight; the first audit proved it — every
one of its 70-odd findings left every proof, guard, and `default:` arm in place.

**How it is installed, and the one place this differs from ECC.** `pnpm run
ponytail:install` (`scripts/install-ponytail.mjs`) registers the **local clone at the
pinned commit** as the marketplace — the marketplace form of the install tracks the
upstream author's moving HEAD, which this repository does not permit — and installs at
user scope, non-interactively, then sets the default mode. Its three hooks are
**installed**, where ECC's stayed off: they were read (2026-09-01) and are small Node
scripts that only inject the ruleset text and record the mode under `~/.config/ponytail`
— no child process, no network, no secret reads; `claude plugin details` classes them as
harness-only with no model-context cost. ECC's hooks *run passes*; Ponytail's only speak.

**First scan.** `docs/agent/PONYTAIL_AUDIT_2026-09-01.md` — three parallel auditors
over `lib/`, `artifacts/`, and `scripts/`+`native/`, in `ultra`. Net possible:
roughly 21,000 + 3,100 + 3,500 lines and ~170 dependency entries, with the owner-call
deletions listed as decisions rather than applied. `ponytail-debt` baseline: clean ledger.

**Evidence.** The clone at `2ed6c52`; `claude plugin validate` / `details` output; the
hook sources; the three audit reports; `docs/agent/RESOURCE_INTAKE.md` (row 2026-09-01).

**Reversal.** The owner reverses by saying so: `claude plugin uninstall ponytail`, remove
the script and the rows. Nothing in the product depends on it, by construction.

## DR-025 — The durable audit ledger is tenant-readable: a tenant column hashed when present, a scoped READ over the one global chain, and an audit route that names its source (2026-09-01)

**Question.** The independent scan (DR-024 step 4) found that the durable ledger
(`lib/audit`) carried no tenant on a record, so a tenant could never be shown its
own durable history, and that `/v1/audit` answered from the in-memory core ledger
even when Postgres held the truth — a durable row was written on every decision and
nothing could read it back per tenant. Two tenants' rows were distinguishable only by
whatever the free-text `meta` happened to say.

**Call.**

1. **A nullable `tenant_id` column** (migration v3 in `lib/persistence/src/migrations.ts`,
   index on `(tenant_id, seq)`), written by every decision recorded from
   `/v1/decisions/evaluate` and `/v1/authorize` as a `decision.evaluated` event.
2. **The tenant is part of the hashed body ONLY when present.** The canonicalizer writes
   an absent key as `null`, so an unconditional key would have re-hashed every
   pre-column row and turned the migration into a false tamper alarm. Append and verify
   agree on this rule (`appendAuditRecord` and `verifySegment` in `lib/audit/src/index.ts`);
   rows written before the column keep their hashes, and moving a row between tenants is
   detected at that row.
3. **A tenant slice is a READ view over the single global chain, never a chain of its
   own.** `getAuditRecordsForTenant` returns the tenant's rows in ledger order, paged; the
   chain is verified whole and the response says so (`chain.scope: global-ledger`). No
   per-tenant head hash exists, so none is claimed.
4. **`/v1/audit` names the ledger that answered** — `source: durable` (tenant rows +
   whole-chain verdict, `?limit&offset`) when Postgres is configured, `source: memory`
   otherwise — instead of silently serving the demo ledger under a durable-sounding route.

**Evidence.** `pnpm run proof:audit-ledger` (seven tenant-scope assertions, including the
moved-row tamper and the untenanted row belonging to no tenant's view);
`pnpm --filter @workspace/api-server run test:api` (`source: memory` without Postgres);
`lib/api-spec/v1-openapi.yaml` (`listAudit` parameters and description). The Postgres half ran
on a disposable Postgres 16 cluster in the cloud lane (`SIGNALGRID_DB_DISPOSABLE=1`):
`pnpm run db:migrate` applied v1–v3 in order, then `proof:audit-ledger-pg`,
`proof:decision-store-pg`, `proof:db-role-split`, `proof:backup-restore` and
`db:verify-ledger` all passed with the column and its index present.

**Reversal.** Stop writing the tenant and drop the route branch; the column can stay, and
every row already hashed with a tenant keeps verifying, because the rule in call 2 is
symmetric. What cannot be reversed by deletion alone is a tenanted row's hash — so the
column is not dropped.

## DR-026 — Neural Memory is the memory substrate under the stack: MCP server only, pinned, hooks off, store outside the tree (owner-directed 2026-09-01)

**Question.** The owner's directive, verbatim: *"This need to be added to the stack this
is essential that this is added. https://github.com/nhadaututtheky/neural-memory"* What is
it, where in the DR-024 stack does it sit, and what has to be true for a memory that
persists across sessions to be safe in a repository that holds tenant fixtures and live
evidence?

**What Neural Memory is, established by use.** `neural-memory` v4.62.0 (MIT, commit
`2015cb9b`): a Python MCP server (`nmem-mcp`) over a local SQLite graph — memories as
nodes, typed links between them, recall by spreading activation rather than by embedding
search. Installed with `uv`, run over stdio, it gives Claude Code remember / recall /
recap tools. It also ships a plugin form: a PyPI-latest server plus four Claude Code
hooks — two of which ingest the session transcript (`hooks/stop.py` lines 303–345), one
of which records every tool call — a PyPI version check on start (`cli/update_check.py`
lines 21 and 75–93; `mcp/version_check_handler.py` lines 77–108), an optional Mem0 sync,
a sync service and a Telegram bridge. Its surface writer walks up to any
`.git`/`package.json` root and writes a `.neuralmemory/` directory there
(`surface/resolver.py` lines 36 and 65–70). Concurrent synapse adds on one SQLite
connection can drop edges (`pipeline_steps.py` lines 1503 and 1599): an upstream defect,
noted here and, on 2026-09-02, filed upstream by the owner from the cloud lane's draft —
filing sends content to an external service, which was the owner's call to make.

**Call: adopted as the MEMORY SUBSTRATE under the DR-024 stack — not a lens, not a
review layer. It remembers; it judges nothing.**

1. **MCP server only, user scope, pinned to the commit.** `pnpm run neural-memory:install`
   (`scripts/install-neural-memory.mjs`) runs `uv tool install --python 3.11 --force`
   against `git+https://github.com/nhadaututtheky/neural-memory@2015cb9b…` and registers
   `nmem-mcp` with `claude mcp add --scope user`. The plugin form is refused: its server
   floats on PyPI-latest and its hooks read the transcript and log every tool call — the
   same hooks-off call made for ECC, for the same reason.
2. **Hooks OFF.** None of the four `nmem-hook-*` executables is wired into any settings
   file. Memory is written deliberately, by a tool call, or not at all.
3. **Outbound off by config.** The installer writes a minimal `config.toml` —
   `[maintenance] version_check_enabled=false`, `[mem0_sync] enabled=false`,
   `[sync] enabled=false`, `[telegram] enabled=false` — only when none exists; an existing
   file is never overwritten, and the installer says which happened.
4. **The store lives OUTSIDE the repo.** `NEURALMEMORY_DIR` must resolve outside the
   tree; the installer refuses otherwise. `.neuralmemory/` is gitignored so the surface
   writer can never land a store in this checkout.
5. **Operating memory only.** The store holds what a session learned about working this
   repo — a gate's quirk, a lane's state, an owner preference. It never holds tenant data,
   secrets, PHI, `artifacts/live-evidence/`, or an index of the tree. Committed docs
   (`docs/agent/LOOP.md`, the decision records, the intake log) remain the memory of
   record; the store is a cache of them, never their source.
6. **Nothing in the product touches it.** No file in `lib/*`, `artifacts/api-server`, or
   any proof may import, call, or read it. A decision that consulted a memory would no
   longer be deterministic (golden rule 2).

Fail-closed at every step: no `uv`, no `claude`, an in-tree store path, a failed pinned
install, a missing `nmem-mcp`, or a failed registration each exit 1 — there is no PyPI
fallback. Session ritual: `nmem_recap` at session start, in addition to (never instead
of) reading `docs/agent/LOOP.md` and running `pnpm run loop:state`.

**Evidence.** The clone at `2015cb9b0973a6fe14a3bc547c932d64d6ced203`, read 2026-09-01
at the file lines named above. The install receipt from the cloud lane (2026-09-01):
`uv` built the pin and installed `neural-memory==4.62.0` with nine dependencies;
`claude mcp get neural-memory` reports user scope, stdio, connected, with
`NEURALMEMORY_DIR` set; user settings carry no `nmem-hook` entry. The refusal
transcripts: a PATH without `uv` exits 1 with "Nothing was done"; a store path inside
the worktree exits 1 the same way and creates no directory.

**Reversal.** The owner reverses by saying so: `claude mcp remove neural-memory --scope
user`, `uv tool uninstall neural-memory`, delete the store directory, remove the script
and the rows. Nothing in the product depends on it, by construction.

## DR-027 — The `public-apis` directory is an evidence/research catalogue beside Firecrawl: fixture-first, keyless rows only, nothing in a decision path (owner-directed 2026-09-02)

**Question.** The owner's directive, verbatim: *"Here are additional resources and layers
that's can be added or provide more information and detailed answers about my product as
well. https://github.com/public-apis/public-apis"* What is it, where in the DR-024 stack does
it sit, and what has to be true for a directory of third-party public endpoints to strengthen
a repository whose decision core is deterministic, offline and fixture-backed? The resource had
a prior recorded disposition — `docs/INTAKE_LEDGER.md` row 97 rated `public-apis` **OUT OF
SCOPE** ("wrong category of API entirely"), without cloning it. Does that stand?

**What it is, established by use.** `public-apis/public-apis` at commit
`38527bc133d839cee090fa5c44f814ed1dca3d66` (MIT; cloned `--depth 1` on 2026-09-02): one
README.md of 2215 lines holding 1721 link rows under 51 categories (a 52nd heading is a
sponsor block), each row a name, a description and three contributor-supplied columns —
`Auth` (`No` 809 / `apiKey` 755 / `OAuth` 150 / other 7), `HTTPS` (`Yes` 1629 / `No` 92) and
`CORS`. It is a **directory of links**: no endpoint definitions, no rate limits, no terms, no
freshness guarantee. Ten read-only GET probes with synthetic inputs (a well-known CVE id, a
public DNS address, a public landmark coordinate, a year and country, a generic UA string)
established: NVD's CVE 2.0 API, MSRC's CVRF feed, Nager.Date's holiday API, Nominatim's reverse
geocoder and four IP-to-ASN/geo services answer 200 without a key; **URLhaus, marked `No` auth
in the directory, returned 401** (the auth column drifts); ApicAgent's row links a landing
page, not an API; the four IP-geo sources disagreed on the city for one anycast address. OSV,
CIRCL CVE, CISA KEV, FIRST EPSS, macvendors.com and any UTC-offset service are **not in the
directory at this sha**. HaveIBeenPwned and every threat-intel row are `apiKey` and were not
probed.

**Call: absorbed as an EVIDENCE/RESEARCH CATALOGUE beside Firecrawl (DR-022) — not a review
layer, not a memory layer, not a connector, not a dependency. Row 97 is superseded for the
narrow question and stands for the wide one.**

1. **Row 97 answered "is this where SignalGrid's signals come from?" — no, and that holds.**
   The systems of record (Entra, Intune, Jamf, Fleet, ISE, CrowdStrike, ServiceNow) are not
   public APIs, and no directory row substitutes for their credentials or families. The owner's
   direction asks a narrower question — *which keyless public rows can enrich a fixture or
   answer a buyer's "without a vendor contract?" question* — and that one is answered in
   `docs/research/PUBLIC_API_SOURCES.md`: a ranked registry of sixteen rows against the families
   in `docs/INTEGRATION_CATALOG.md`, top fits being NVD → `vuln-scan` (CVE enrichment),
   Nager.Date / gov.uk → `change-window` and `shift-context` (holiday tables), Nominatim →
   `location-services` (a facility geofence centre at design time, under ODbL). (a deferred family, not shipping)
2. **Fixture-first, by rule.** A public API's output enters this tree only as a committed
   fixture minted by a human-run script, stamped with source URL, retrieval date and this sha.
   The decision core never calls one (golden rule 2). A live read, if ever built, is a connector
   family behind tier **and** `SIGNALGRID_LIVE_INTEGRATIONS=true` **and** a configured opt-in,
   through an injected transport, scanned by `scripts/check-ungated-fetch.mjs` — "no key
   needed" is not "no opt-in needed".
3. **Closed input list.** Nothing identifying leaves the tree toward a public endpoint: no PHI,
   PII, tenant id, device or gateway IP, worker coordinate, password material, or real
   peripheral MAC. Permitted inputs are a CVE id, a country code and year, an administrator's
   facility address at design time, and well-known public addresses in tests. Widening the list
   needs a decision record.
4. **Outage is unknown, and unknown raises.** Every non-200, malformed body, or stale fixture
   resolves to `unknown` and raises assurance — the rule `lib/integrations/src/utils/freshness.ts`
   already states for timestamps. Probe 8 is the standing reason: a row's auth can change
   without notice.
5. **Not a source of truth for claims.** A directory row is a pointer; a claim about a vendor's
   API cites the vendor. The directory establishes nothing about the six sources the intake
   named that it does not list.
6. **No code, no dependency, no family, no proof.** This record changes documentation only:
   the brief, this record, the intake row, the index line, and an annotation on row 97.

**Why the reversal is coherent.** Row 97 was right that popularity is not relevance and that
the decision core's differentiator is untouched by any public API. DR-022 set the shape for
this situation: the owner's direction supersedes a "not needed" for the *narrow* use while the
blocking facts are honoured by a boundary. Here the boundary is fixture-first plus the closed
input list; inside it, three rows genuinely answer buyer questions the tree could not answer
before, and the drift finding (probe 8) is itself worth the intake.

**Evidence.** The clone at `38527bc133d839cee090fa5c44f814ed1dca3d66` (its README.md,
CONTRIBUTING.md, LICENSE), read 2026-09-02; the ten-probe transcript quoted in
`docs/research/PUBLIC_API_SOURCES.md`; `docs/INTAKE_LEDGER.md` row 97 (annotated);
`pnpm run check:absence public-apis` on 2026-09-02 — INCONCLUSIVE with one mention, row 97,
read and named here; the family type files cited row by row in the brief.

**Reversal.** The owner reverses by saying so: delete the brief, this record, the intake row
and the index line, and strike the row-97 annotation. Nothing in the product depends on it,
by construction.

## DR-028 — The MCP ecosystem is absorbed as a fixture-first signal-source map, and SignalGrid's own MCP server is prepared for a public marketplace listing (owner-directed 2026-09-02)

**Question.** The owner's directive, in substance: *search MCP Market
(app.mcpmarket.com) for anything that adds value to SignalGrid so I can offer it as a
solution.* Two questions fall out of it. First, what does the Model Context Protocol
ecosystem add to a product whose decision core is deterministic, offline and
fixture-backed — where does it fit, and what has to be true for it to strengthen the
tree rather than dilute it? Second, SignalGrid already ships its own read-only MCP
server (`artifacts/mcp-server/`, DR-008): can it be offered on the owner's creator page
without overstating what it is?

**What was established, by use.** The public MCP directories and vendor documentation
were read on 2026-09-02. The creator/deploy side of MCP Market
(`app.mcpmarket.com/dan-fashauer/mcp/new`) is authentication-walled and was not
enumerated; only the public directory and vendor docs were. The finding: the ecosystem
is not a new signal SOURCE for SignalGrid — the systems of record already named in
`docs/SIGNAL_SOURCE_CATALOG.md` are, and no MCP server substitutes for their
credentials. What the ecosystem adds is a way to make source-independence CONCRETE:
for each externally-sourced connector family, there is (or is provably not) a
third-party MCP server that exposes that system's signals. That mapping is exactly the
DR-027 `public-apis` pattern one layer up — a candidate read-only transport, not a
system of record.

**Call: absorbed on two tracks, both documentation-only.**

1. **A fixture-first source-independence map** at
   `docs/research/MCP_ECOSYSTEM_SIGNAL_SOURCES.md`: for each ecosystem-mapped family,
   the MCP servers in the wider ecosystem that expose that system's signals, grouped by
   external product category (identity/SSO/IAM, EDR/endpoint, SIEM, ITSM, network,
   physical access, UEM, vulnerability scanning, observability), with the three
   categories that have no widely-adopted MCP server named as explicit gaps rather than
   omitted. Every row makes one claim only: SignalGrid ingests the vendor-neutral signal
   these produce and decides on top of it; it does not replace the producing system.
2. **A public-safe marketplace listing** at `docs/SIGNALGRID_MCP_MARKET_LISTING.md`:
   the copy the owner can paste into his creator page to offer SignalGrid's existing
   read-only MCP server. It describes the real tool surface — the set drift-gated by
   `scripts/check-mcp-surface.mjs`, never a hand-counted number — over stdio, configured
   by environment only, and it states the honest boundary: a fixture-backed
   deterministic decision core, a public-safe prototype, not a production or certified
   service.

**Rationale.** Source-independence is the thesis PURPOSE.md and DR-020 already state;
until now it was prose. The map turns it into something a buyer can check, and the
machine gate keeps it from rotting. The listing is a distribution channel for a surface
that already exists — no new product, no new claim — and offering it is the owner's own
directive answered with an artifact rather than a memo (DR-021, the absorption rule).

**Boundary.** No live external MCP server is wired into this repository. Wiring one
would send data to an external service and needs the owner's explicit go-ahead, behind
tier + `SIGNALGRID_LIVE_INTEGRATIONS` + a configured opt-in and the ungated-fetch gate,
as every connector already is (golden rule 2; the DR-027 fixture-first rule). This
record adds documentation, one machine gate
(`scripts/check-mcp-ecosystem-map.mjs`, in preflight and CI, self-tested both
directions) and its index and intake lines — no code in a decision path, no dependency,
no connector family, no partnership or certification claim.

**Evidence.** The two documents named above; the gate and its `--self-test`; the tool
surface parsed from `artifacts/mcp-server/src/index.ts` and held by
`scripts/check-mcp-surface.mjs`; the live-lab families cited in the map
(`docs/KEYCLOAK_LIVE_INTEGRATION.md`, `docs/FLEET_LIVE_INTEGRATION.md`); the family set
derived from `lib/integrations/src/integrations/` on 2026-09-02.

**Reversal.** The owner reverses by saying so: delete the two documents, this record,
the gate and its preflight/CI registration, the intake row and the index lines. Nothing
in the product depends on any of it, by construction.

## DR-029 — OmniRoute is adopted as the org's agent/build AI-gateway (the model-access layer for the coding lanes), by reference and keys-out-of-tree; it may NEVER enter the decision path (owner-directed 2026-09-04)

**Question.** The owner's directive, in substance: *"add [OmniRoute] as part of the
stack for tools to building and completing the project … used across all lanes and all
layers within the repo and org."* Two questions fall out of it. What is OmniRoute, by
use? And where does an AI gateway fit a product whose decision core is deterministic,
offline and fixture-backed — such that it strengthens how the project is BUILT without
touching what the product DECIDES?

**What was established, by use.** `github.com/diegosouzapw/OmniRoute` was read on
2026-09-04 (README + feature surface; MIT). It is a self-hosted **AI gateway**: one
OpenAI-compatible endpoint in front of ~352 upstream providers / 1200+ models, with
routing strategies (priority, round-robin, cost-optimised, fusion, pipeline…), free-tier
token aggregation, token-compression engines, three-layer resilience (circuit breakers,
cooldowns, model lockout), and its own MCP server (110 tools) plus an A2A agent protocol.
Node 18+/Docker/Bun; optional Redis. It **requires upstream provider API keys or OAuth**
and forwards requests to the selected provider. Its stated purpose is "never stop
coding" — keep an agent working across provider rate limits and outages. So by use it is
**agent/build infrastructure**: the model-ACCESS layer the coding lanes and org agents
run on. It is not a signal source (it connects to no system of record SignalGrid
decides on), not a connector family, and not a decision component.

**Call: adopted as the org's agent/build AI-gateway, by reference.** OmniRoute is the
sanctioned model-access layer for the SignalGrid coding lanes (cloud + Mac) and the
org's agents: a lane routes its model traffic through the gateway (one endpoint, provider
fallback, free-tier aggregation) so work does not stall on a single provider's limit or
outage. Adopted **by reference** — self-hosted from upstream, MIT — not vendored into
this repository and not added as a package dependency. `docs/AGENT_GATEWAY.md` is the
adoption record: what it is, how a lane points at it, and the boundary below.

**Boundary — this is the load-bearing half.** OmniRoute lives ENTIRELY on the build/agent
side and may never reach the product:

- **Never in the decision path.** Golden rule 2: the decision core is deterministic,
  offline and fixture-backed — no `Date.now()`/`Math.random()`, and an unknown signal
  tightens, never loosens. An AI gateway is nondeterministic model routing by design, so
  nothing under `lib/*`, `artifacts/api-server`'s `/v1` decision path, a connector, or a
  proof may call it, import it, or depend on it. It decides nothing; it only carries the
  BUILDERS' model traffic.
- **Keys out of the tree.** Provider keys/OAuth are owner secrets — environment-only,
  never committed, exactly as every connector credential already is.
- **Runtime adoption is owner infra.** Actually routing all lanes through it needs the
  owner to self-host the gateway and provision provider keys; a lane's model endpoint is
  set by its environment, not by this repository, so the repo can ratify and document the
  adoption but cannot itself provision it.
- **No claim moves.** Adopting a build tool asserts nothing about the product; no
  production/certification/partnership claim, no new capability, no launch-profile change.

**Rationale.** "Tools to building and completing the project" is exactly the build/agent
layer, and provider fallback + free-tier aggregation is what keeps two always-on coding
lanes from stalling. MIT and self-hosted means no lock-in and no data leaving the owner's
own infrastructure by default. Adopting by reference keeps the gateway's own dependencies
and its 352-provider surface OUT of this repo's supply chain — the repo gains the tool
without carrying its blast radius. And the boundary is what lets "use it everywhere the
org builds" be true without contradicting the one thing that makes SignalGrid itself
trustworthy: its decisions are deterministic and do not depend on any model.

**Evidence.** The OmniRoute README/feature surface read on 2026-09-04; `docs/AGENT_GATEWAY.md`;
the intake row in `docs/agent/RESOURCE_INTAKE.md`. No code, no dependency, no connector
family, no proof, no gate — a build tool adopted by reference changes none of those.

**Reversal.** The owner reverses by saying so: delete `docs/AGENT_GATEWAY.md`, this
record, the intake row and the index line. Nothing in the product depends on any of it,
by construction — the boundary above guarantees it.

## DR-030 — The repository's operating plane (its first-party skills, agents and slash-command skills) is packaged as a Claude Code plugin named `signalgrid`, with a single source of truth and no hooks (owner-directed 2026-09-07)

**Context.** The owner shared the Claude Code plugins reference and directed: package
this repository as a plugin (chosen over "standing operating rule" and "file the
reference"). The repository already carries its whole operating plane under `.claude/` —
28 skills, 13 agents, 9 slash-command skills, and three hooks wired inline in
`.claude/settings.json`. A plugin is the unit Claude Code installs, versions and
distributes; packaging the plane as one lets it be carried to other checkouts and
sessions as a single named, versioned artifact.

**Call: a manifest at the repository root, pointing into the existing `.claude/`, is the
plugin.** `.claude-plugin/plugin.json` names the plugin `signalgrid` and declares its
components by path: `skills: "./.claude/skills/"`, `agents: [the 13 tracked agent files]`,
`commands: "./.claude/commands/"`. `claude plugin validate .` passes (exit 0; one benign
warning that a plugin root's CLAUDE.md is not loaded as plugin context — true and
intended, our CLAUDE.md is project context).

Why the root, and not a subdirectory: a plugin component path may not escape the plugin
root (`path escapes plugin directory`), so a plugin living under a subfolder could not
reference the real `.claude/` above it. The choice was **one source of truth** — the
plugin points at the live `.claude/` the repo already runs — over a second copy that
would drift. A bare `.claude-plugin/plugin.json` does not auto-activate: plugins load
only via a marketplace install, `--plugin-dir`/`--plugin-url`, an `@skills-dir` manifest,
or claude.ai sync. So adding the manifest changes nothing in this repo's own sessions; it
makes the repo INSTALLABLE as a plugin without altering current behavior.

**Boundary — the load-bearing halves.**

- **Hooks are excluded, deliberately.** The three hooks (`session-start`,
  `block-dangerous`, `verify-done`) stay in `.claude/settings.json` (project scope) and
  are NOT re-declared in the plugin. Declaring them twice would double-fire them in this
  repo — session-start twice, the Bash deny-list twice, verify-done twice. They are also
  repo-specific (pnpm, this repo's git discipline and gates), not portable. The plugin
  packages the reusable plane (skills + agents + commands); the hooks remain project
  infrastructure.
- **The agent list is gated against drift, not trusted.** The loader requires `agents` to
  be a list of file paths, not a directory, so the manifest carries a hand-list beside the
  directory that is the real source — exactly the "hand-list claimed derived" shape this
  repo has been bitten by. `scripts/check-plugin-manifest.mjs` (preflight + CI, self-tested
  both directions, mutation-proven) fails if the manifest's `agents` set is not exactly
  `git ls-files .claude/agents/*.md`, if any referenced path is missing, if `skills`/
  `commands` are empty, or — when the `claude` CLI is on PATH — if `claude plugin validate`
  does not exit 0. An empty derivation fails closed.
- **No claim moves, no code changes.** Packaging the operating plane asserts nothing about
  the product: no `lib/*`, `/v1`, connector, proof or decision-path change; no
  production/certification/partnership claim; no launch-profile change. Golden rule 2 is
  untouched — the decision core is exactly as deterministic and offline as before.

**Evidence.** The plugins reference read 2026-09-07 (filed at
`docs/reference/CLAUDE_CODE_PLUGINS.md`); `claude plugin validate .` exit 0 (CLI 2.1.263);
`.claude-plugin/plugin.json`; `scripts/check-plugin-manifest.mjs` (+ self-test) wired into
`scripts/preflight.mjs` and `.github/workflows/review-hub-ci.yml`, parity green; the intake
row in `docs/agent/RESOURCE_INTAKE.md`.

**Reversal.** Delete `.claude-plugin/`, `scripts/check-plugin-manifest.mjs`, its two
preflight and two CI lines, this record, the reference doc, the intake row and the index
lines. Nothing in the product depends on any of it — the boundary above guarantees it.

## DR-031 — `last30days` is the research-ops lane's last-30-days recency transport: report-only, non-deterministic, never in a decision path, live invocation owner-gated (owner-directed 2026-09-08)

**Context.** The owner shared [`mvanhorn/last30days-skill`](https://github.com/mvanhorn/last30days-skill)
and directed: *"Need to incorporate this repo into the layers and tech stack for this
project. This will help a lot I believe based on information I've provided in the past and
future."* `last30days` (v3.23.0, MIT) is an agent-led research skill: given a topic it
fans queries across 15+ recent-discussion sources (Reddit, X, YouTube, TikTok, Hacker
News, Polymarket, GitHub, arXiv, Techmeme, LinkedIn, Bluesky, StockTwits, Perplexity,
open-web search, …), clusters and ranks by live engagement, and synthesizes one dated
markdown brief of what has moved in the last ~30 days. It was read via its published repo
(`SKILL.md`/`CONFIGURATION.md`/`CONCEPTS.md`) on 2026-09-08 and deliberately **not** run:
a real invocation transmits the query to those third parties and can read local browser
cookies.

**Call: adopt it as the research/source-discovery lane's recency transport — the DR-022
(Firecrawl) / DR-027 (public-apis) slot — at the doctrine and routing level only.** It
answers "what changed about X lately," feeding the competitive briefs
(`docs/research/COMPETITIVE_*.md`, `MARKET_LANDSCAPE.md`) and discovery-conversation prep,
findings written under research-ops discipline (cite what resolves, prove absence first,
narrowest truthful verb). The disposition is recorded in
`docs/research/LAST30DAYS_RESEARCH_TOOL.md`, routed in the evidence-toolchain skill, and
logged in `docs/agent/RESOURCE_INTAKE.md`. **No code, no dependency, no MCP install, no new
skill, no gate** — the same documentation-first shape public-apis (DR-027) took, and unlike
Firecrawl (DR-022) nothing is even installed key-gated yet.

**Boundary — the load-bearing halves.**

- **It is the inverse of the decision core, and the two never mix.** `last30days` is
  non-deterministic, clock-dependent (a rolling window) and network-dependent; the core is
  deterministic, offline, fixture-backed. Golden rule 2 holds in full: nothing in `lib/*`,
  `/v1`, a connector, or a `proof:*` may call it or read its output, its brief can never
  become a fixture or evidence-of-record, and "do not use a tool result as a verdict unless
  the deterministic core computed it" applies. Fail-closed also governs the *reading*: the
  tool degrades silently when a source is unreachable, so a thin brief is read as *unknown*,
  never as "nothing is happening."
- **Live use is owner-gated; nothing identifying leaves the tree.** A run egresses to 15+
  services and can read browser cookies, so it is deferred behind the owner's explicit yes
  **and** `SIGNALGRID_LIVE_INTEGRATIONS=true` **and** a configured opt-in scanned by
  `scripts/check-ungated-fetch.mjs` — "keyless for Reddit/HN" is not "no opt-in needed." No
  PHI/PII/tenant id/customer-name-as-fact/device address/worker coordinate is ever sent; a
  target company is named only as a research candidate, never as a customer or partner
  (publication boundary).
- **Building is not claiming.** Adopting internal research tooling asserts nothing about the
  product: never a SignalGrid feature, launch surface, or on-device capability; the
  launch-claims gate (`scripts/check-launch-claims.mjs`) still governs what may be said to
  ship.

**Evidence.** The skill read 2026-09-08 (repo above; not cloned or executed);
`docs/research/LAST30DAYS_RESEARCH_TOOL.md`; the routing subsection in
`.claude/skills/signalgrid-evidence-toolchain/SKILL.md`; the intake row in
`docs/agent/RESOURCE_INTAKE.md`; the index link in `docs/INDEX.md`.

**Reversal.** Delete `docs/research/LAST30DAYS_RESEARCH_TOOL.md`, this record, the intake
row, the evidence-toolchain subsection and the index link. Nothing in the product depends
on any of it — no code, dependency, gate or install was added, so there is nothing else to
undo.

## DR-032 — The Standing Brain Cycle: a daily cloud-fired orchestrator-over-blackboard that audits the real tree with the resource/agent lens panel and AUTO-OPENS (never auto-merges) the winner behind a validation gauntlet (owner-directed 2026-09-09)

**Decision.** Adopt a daily, cloud-fired **Standing Brain Cycle** (`brain-cycle`): a
Centralized-Orchestrator-over-Blackboard hybrid (the owner's "9 Architectures" graphic mapped
to Blackboard + Collaborative-Swarm fan-out + Centralized Orchestrator + a Pipeline gauntlet,
with Role-Based routing). It guarantees brain parity as its first fail-closed act
(`scripts/check-brain-freshness.mjs` — this lane's `.claude/` + `.mcp.json` +
`.claude-plugin/plugin.json` must match `origin/SignalGrid_Alpha` or it refuses), fans a
bounded touched-surface lens panel (the 13 agents + executable RESOURCE_INTAKE lenses) over
the real HEAD diff, lands their verdicts in a committed per-cycle blackboard
(`artifacts/brain-cycle/<sha>/`), deterministically picks the smallest route that clears its
panel (`scripts/brain-cycle-decide.mjs` — never a model verdict, golden rule 2), drives the
winner through the composed mechanical + adversarial gauntlet, and **auto-OPENs (never
auto-merges)** the winner as a draft PR. Full design: [`docs/agent/BRAIN_CYCLE_DESIGN.md`](agent/BRAIN_CYCLE_DESIGN.md).
Owner choices (2026-09-09, in-session): standing recurring cycle, **full autonomous tier**,
**daily** target, "auto but does x amount of security and code check validation for bugs and
other problems for the winner." It reuses `classifyDiff`, `lane-deliver`,
`check-scheduled-routines`, the agent panel, `preflight`/`verify:breadth` and mailbox PR #439
verbatim; the only new code is one freshness gate, one decision core, one orchestrator spine,
one config and one dormant registry row.

**Alternatives considered.** Pure Collaborative Swarm / Decentralized — rejected as the
dominant shape: no single fail-closed authority for the owner-gated merge boundary, and a
robot cannot merge changes to its own safety net (`check-owner-gated-surfaces.mjs`
SAFETY_MACHINERY). Its one-file-per-lens board + consensus floor are grafted in.
Orchestrator-first with candidate generation — its provenance-before-run, quoted-evidence
board, `review-coverage.json` router and the absent=HARD-NO planted-defect self-test are
grafted; candidate *generation* is deferred (Slice 1 audits HEAD only). A fingerprint-cached
two-lane cycle — its cost cache and Mac-only-as-draft reconciliation are grafted (Slice 2).

**Consequences.** A standing, evidence-first mechanism that can fix small autonomous-tier
defects and escalate everything else — without ever merging a change to its own safety net,
ever assuming the Mac is awake, or ever letting a model decide a verdict. The cycle's own
machinery is SAFETY_MACHINERY, so it can never self-merge its own improvements; every change
to it is an owner-reviewed PR, which deliberately paces the effort. Slice 1 ships the
machinery DORMANT (`status: awaiting-activation`). The 2026-09-09 build directive authorized
BUILDING only; ACTIVATION was subsequently authorized by the owner on 2026-09-13 ("Activate it
now"), so no further owner consent is pending. What remains is Slice-3 activation ENGINEERING,
not an owner gate: activation is not yet mechanically landable (BRAIN_CYCLE_DESIGN.md Slice 3 —
`authorizedOn` doubles as the gate's active-no-heartbeat clock, and `lane-deliver` gates
pre-commit without staging the registry, so the awaiting→active transition needs a gate
`activatedOn` baseline and a dedicated atomic path built and tested as code), and `create_trigger`
must still come registry-first after a proven dry run (a same-session activation on 2026-09-13
was created out of that order and reverted, Codex #705).

**Doctrine guardrails.** Fail-closed (golden rule 2): a stale/unverifiable brain refuses;
any absent / `ran:false` / UNVERIFIED expected lens is a HARD NO in the orchestrator's own
logic (there is no gate that asserts a reviewer ran, so a planted-defect self-test proves the
arm both directions); an unrecognised owner-gated shape escalates; no eligible candidate
opens nothing. Publication boundary (DR-021): the gauntlet includes
`check-publication-boundary.mjs` + `check-launch-claims.mjs`; buyer-facing surfaces are
OWNER_RESERVED. **Dan decides:** auto-OPEN (draft) is the shipped ceiling; auto-MERGE sits
behind an explicit owner GREEN switch (`docs/agent/brain-cycle-config.json`, default false)
and is not used in Slice 1. No behaviour edits to `DecisionEngine.swift` / `AppWorkflows.swift`
(golden rule 1): audited read-only; any finding there routes around them or escalates.

**Evidence.** `scripts/check-brain-freshness.mjs` (+ `--self-test`, 5 cases),
`scripts/brain-cycle-decide.mjs` (+ `--self-test`, 17 scenarios / 19 assertions),
`scripts/brain-cycle.mjs` (+ `--self-test`, 7 assertions incl. missing/empty/unparsable-manifest
fail-closed), all wired into `scripts/preflight.mjs` and
`.github/workflows/review-hub-ci.yml` (parity gates green); the `brain-cycle` row in
`docs/agent/scheduled-routines.json` (awaiting-activation, `check-scheduled-routines.mjs`
green); `docs/agent/brain-cycle-config.json`; the design doc above; the intake row in
`docs/agent/RESOURCE_INTAKE.md`. Design produced by a 13-agent design workflow (4 approaches,
4 judges, 1 synthesis) on 2026-09-09.

**Hardening (2026-09-10).** Before opening the Slice 1 PR the decision path was run through an
adversarial review (a `fail-closed-auditor` pass and an independent correctness read). Seven
real defects were fixed and each got a planted-defect self-test arm: (1, CRITICAL) a
missing/unparsable/empty `_manifest.json` made `expected` silently `[]`, so the "a reviewer that
did not run = NO" loop iterated nothing and a winner shipped on a vacuous trust anchor —
`readBoard` now fails closed (throws) on a bad manifest and `decide()` independently HARD-NOs an
empty expected set and asserts every veto lens is named in it; (2) a fileless route classified as
`autonomous` and became auto-pickable — no files ⇒ escalate; (3) a lens record omitting `ran`
read as run — now requires `ran === true`; (4) `byName` last-write-wins could hide a `ran:false`
lane behind a `ran:true` one of the same name — every record per name is now checked; (5) the
`warnings` ranking key was dead (`counts()` admits only CONFIRMED, so a WARNING was never tallied)
— WARNING findings are counted in a separate pass; (6) a winner and a separate escalation could
coexist but the exit code dropped the escalation — added exit 40 and made `decision.json`
authoritative; (7) a swallowed `decision.json` write failure could report exit 0 without persisting
— now fatal. The two exploit variants (no manifest + no veto lens on the board; valid manifest but
veto lens absent) were reproduced against the real CLI and both now refuse (exit 1 / HARD NO,
no winner). Both reviewers independently confirmed `check-brain-freshness.mjs` and the
`check-owner-gated-surfaces.mjs` import guard SOLID.

A SECOND adversarial pass (2026-09-10, three lenses — fail-closed, correctness, security — on the
HARDENED code before the PR opened) found one more real fail-open the first pass missed, and all
three lenses reproduced it independently: the veto set was read from `config.vetoLenses` but never
anchored to the real safety lenses, so a config of `{vetoLenses:[]}` or `{vetoLenses:["code-reviewer"]}`
silently disabled `vetoedRoute()` and let a route win past a live security/fail-closed BLOCK, while
`{vetoLenses:undefined}` (a config that omits the key) crashed instead of failing closed — and
`docs/agent/brain-cycle-config.json` classified as `autonomous`, so the cycle could edit its own veto
net with no owner gate. Fixed three ways: (a) `MANDATORY_VETO_LENSES` (security-reviewer,
fail-closed-auditor) is now a frozen floor — `decide()` unions it over any config, so config may only
WIDEN the veto set, never shrink/blank/retarget it, and a non-finite `minConfidence` falls back to the
default; (b) `brain-cycle.mjs` `loadConfig()` passes through only validly-typed keys so a partial config
cannot override the defaults with `undefined`; (c) `docs/agent/brain-cycle-config.json` is added to
SAFETY_MACHINERY in `check-owner-gated-surfaces.mjs` (a robot cannot merge its own safety net). Three
new self-test arms (config `{vetoLenses:[]}` + a security BLOCK → no winner; config
`{vetoLenses:["code-reviewer"]}` + a fail-closed BLOCK → no winner; partial/undefined config → floor
applied, no crash) plus a new owner-gated self-test arm; all three exploit shapes reproduced against the
real `decide()` and confirmed closed. The freshness gate and the import guard were re-confirmed SOLID.

**Reversal.** WHILE DORMANT (the current state — a same-session activation on 2026-09-13 was
created out of order and REVERTED, the trigger deleted, per Codex #705): delete the three
machinery scripts (freshness gate, decision core, spine) and the config file, the `brain-cycle`
registry row, the three self-tests from preflight + CI, the one-line
`check-owner-gated-surfaces.mjs` import guard, and this record; no trigger exists, so nothing
runs to stop. The design doc `docs/agent/BRAIN_CYCLE_DESIGN.md` is CITED (backticked) from
`docs/agent/RESOURCE_INTAKE.md` and `docs/agent/EVIDENCE.md`, so `check-cited-paths.mjs` fails
if it is removed while those citations stand: either delete it AND drop both citations in the
SAME commit, or keep it as a historical tombstone. ONCE ACTIVATED (a live cloud self-session
trigger exists): reversal MUST FIRST `delete_trigger` and CONFIRM it is gone (`list_triggers`
no longer shows it) BEFORE removing any file — otherwise it keeps resuming a session against
deleted scripts. A merely DISABLED trigger is NOT sufficient for the file-deletion path: a
disabled trigger still appears in `list_triggers` (the `nightly-build-agent` shape,
`enabled:false`) and can be re-enabled against the very files you are about to delete, so if you
disable rather than delete, LEAVE the machinery in place and RETIRE the row instead. And if the
routine ever FIRED (a `brain-cycle.json` heartbeat exists), RETIRE the registry row
(`status: retired` + retirement evidence) rather than deleting it — a heartbeat for a deleted
row makes `check-scheduled-routines.mjs` fatal on an orphan heartbeat (the established
retire-not-delete shape, which also preserves proof the lane once ran). Nothing in the product
depends on any of it.
## DR-033 — The company is past Customer Discovery; the current phase is Build / execution, and a phase change is a decision record before either lane acts on it (owner-directed 2026-09-10)

**Question.** The operating phase changed but the change was never written down. The
owner directed that the company is no longer in "Customer Discovery," yet every
recorded surface still asserted it: `docs/agent/DISCOVERY_LOG.md` ("State: Customer
Discovery", "Experiment started: 2026-08-27"), `scripts/loop-state.mjs` (a red,
non-passing row — "N days since the freeze and 0 conversations. Nothing else on this
list matters."), `docs/agent/LOOP.md` ("PHASE: Build + Customer Discovery in
parallel"), and `CLAUDE.md` ("The only number that moves the company is discovery
conversations… Code work never substitutes for it"). Both lanes therefore kept
running the stale written phase for days, which cost real time and eroded trust in
what the repo asserts. The change was searched for on every recorded channel (git
history past DR-021, DECISION_RECORDS through DR-032, `check:absence`, the mailbox,
neural memory) and was recorded NOWHERE.

**The directive.** On 2026-09-10 the owner directed that the company is past Customer
Discovery — relayed through the Mac lane and then confirmed by the owner directly in the
cloud session. In that same exchange the owner also named the current sub-phase: build
an actually-working, solid CORE PRODUCT that does what it claims, and have something
real in hand to bring to partners/collaborators BEFORE go-to-market/execution. Both the
correction and this sub-phase are authoritative because the owner confirmed the wording
directly; a peer relay alone would not have been enough to record it.

**The call.**

1. **Customer Discovery is no longer the operating phase.** The current phase is
   **Build / execution** — engineering-led, toward launch. This is not a new
   direction: DR-021 (2026-08-31) already lifted the engineering freeze in full and
   put the repo in absorption/build mode; the discovery surfaces contradicted the
   *most recent* recorded decision, and this record resolves that contradiction in
   favor of DR-021.
2. **Discovery is an input, not the gate.** Discovery evidence still matters and the
   log stays. But it is no longer THE gating metric, and the loop-state "nothing else
   matters" red alarm is retired to a neutral, non-fatal report. A day with zero
   discovery conversations is no longer a failing loop.
3. **The named sub-phase: a real core product first, partners before GTM.** Within
   Build / execution the owner set the near-term objective (2026-09-10): make the CORE
   PRODUCT actually work and do what it claims — something solid and real — and take
   that to partners/collaborators BEFORE go-to-market/execution. Building the working
   product is the current job; pilots, revenue and launch timing come after there is
   something real in hand. This states the *object* of the phase; it is not a claim
   that anything ships (claim discipline in item 4 is unchanged).
4. **Claim discipline is unchanged** (DR-021 §2): the launch-claims gate, the
   launch-profile classification, the publication boundary, and the no-overclaim rules
   still govern what may be *said* to ship. Building and claiming remain two acts.
5. **Process rule (the actual failure this record fixes).** A phase or doctrine change
   is a decision record on `SignalGrid_Alpha` *before* either lane acts on it. A change
   said aloud but unrecorded is not a change the repo or the gates can honor — that is
   how this drift happened, and the fix is not a one-time cleanup but this standing rule.

**Consequences / surface reconciliation.** The stale assertions in
`docs/agent/DISCOVERY_LOG.md`, `scripts/loop-state.mjs` (the red discovery alarm →
neutral report), `docs/agent/LOOP.md` (PHASE), and `CLAUDE.md` (the "only number"
line) are brought into line with this record **in this same PR** — the cloud lane
carries the record and its surface reconciliation together, so the Mac lane pulls one
consistent mainline and aligns to it rather than reconciling a divergent copy. These
are corrections of a stale internal phase label only, not go-to-market claims.

**Reversal / amendment.** If the owner names a different phase, amend items 1–3 in
place (keep the record and its history — do not delete it). Nothing in the product
decision core depends on this record; it governs the operating loop and the doctrine
docs only.


## DR-034 — The research basis is the founder's own domain practice, not customer engagement; the owner's Google Drive "Project › SignalGrid" folder is the canonical corpus of the problems dealt with and the ideas for the solution (owner-directed 2026-09-10)

**Question.** DR-033 corrected the operating phase. It did not record *why* the
"Customer Discovery" framing was wrong to begin with, and nothing in the tree said where
the founding research lives. The owner's inputs — runbooks, catalogs, a disclosure,
reviews, infographics — had been read by the lanes as customer-engagement material to be
validated by external conversations, when they are the research itself: the record of a
problem the founder operates against every working day.

**The directive.** The owner, 2026-09-10, Mac lane session, in his own words:
*"maybe you confused with customer engagement and everything else with the info I been
feeding you is not customer engagement its research information from what I do for my
everyday job and this is reason why I've decided to build this company and product. I want
to make sure that the Google Drive is the data source of what i've had to deal with and
ideas for building this solution."* The same day's directive on the object of the phase —
a working core product, real in hand for partners before go-to-market — is already
recorded as DR-033 item 3 and is not repeated here.

**Grounding — what was actually read (measured 2026-09-10).** The Mac lane read the Drive
folder directly. It holds: the five operational runbooks of a large hospital system's
shared clinical-device program (L1 and L2 support, iOS device prep, iOS update, macOS
setup — the owner's own working documents, exported 2026-09-04), which are the runbooks
[`docs/research/SHARED_DEVICE_CUSTODY_GROUND_TRUTH.md`](research/SHARED_DEVICE_CUSTODY_GROUND_TRUTH.md)
absorbed on 2026-09-04; the confidential invention disclosure record (2026-07-25),
already pointed to — content deliberately not reproduced — in
[`docs/research/IP_AND_LICENSING.md`](research/IP_AND_LICENSING.md); the Technology
Ecosystem Master Catalog workbook, absorbed as ledger row 28 and
[`docs/inspiration/TECHNOLOGY_ECOSYSTEM_MASTER_CATALOG.md`](inspiration/TECHNOLOGY_ECOSYSTEM_MASTER_CATALOG.md);
three API-catalog bundles, absorbed as
[`docs/inspiration/CONTROLUP_DEX_EUC_API_CATALOG.md`](inspiration/CONTROLUP_DEX_EUC_API_CATALOG.md)
and its sibling catalogs; a pre-launch second-opinion review (v0.1, cover dated May) whose
Priority-3 recommendation was to hold five customer-discovery conversations; two Gartner
Peer Insights review exports (endpoint management; identity governance, 2026); the
positioning carousel and two product videos; and roughly sixty saved screenshots and
infographics, of which two were sampled (a third-party software-asset-management process
diagram; a job-interview tips card) — reference material of mixed relevance, absorbed
case-by-case as the ledger already does. Measured with `grep` across `docs/`: no document
named the Drive as the source store, and the second-opinion review, the Gartner exports,
the carousel and the videos had no ledger row. Everything else was already in the tree.

**The call.**

1. **The research basis of SignalGrid is the founder's own domain practice** — running a
   shared clinical-device program in enterprise mobility, day to day — and the documents
   that practice produces. This is founder-domain evidence. It is not customer
   engagement, and it does not wait on external validation before it counts.
2. **The owner's Google Drive folder "Project › SignalGrid" is the canonical corpus** of
   (a) the problems dealt with and (b) the ideas for the solution. The repository
   absorbs from it by use (DR-021) and points back to it; it does not replace it.
   Confidential items — the invention disclosure, employer-identifying runbooks — are
   referenced by name and date only and are never committed. The publication boundary is
   unchanged; the generalization the ground-truth map already applies (no employer,
   site, personnel, group or address specifics) is the rule for every Drive-derived line.
3. **The misclassification, named so it is not repeated.** "Customer Discovery" as a
   gate treated this research as engagement to be validated by fifteen external
   conversations. The framing was recommended by the second-opinion review and later
   institutionalized in DR-021 §6; DR-033 retired the gate. The standing rule from here:
   **an owner-supplied document is research to absorb — a ledger or intake row — never a
   conversation to schedule.**
4. **Partner and collaborator conversations follow a working core product** (DR-033
   item 3). They are how the product is taken to market, not how the research is
   validated.
5. **Surface reconciliation, in this same change:**
   [`.claude/skills/research-ops/SKILL.md`](../.claude/skills/research-ops/SKILL.md)
   (its "only moving number" doctrine → the DR-033/034 framing);
   [`docs/INTAKE_LEDGER.md`](INTAKE_LEDGER.md) row 98 for the corpus items that had no
   row; [`docs/agent/RESOURCE_INTAKE.md`](agent/RESOURCE_INTAKE.md) row for this intake;
   and [`docs/research/SHARED_DEVICE_CUSTODY_GROUND_TRUTH.md`](research/SHARED_DEVICE_CUSTODY_GROUND_TRUTH.md)
   naming the Drive folder as its source store.

**What does not change.** Claim discipline (DR-021 §2, DR-033 item 4). The discovery log
stays as an input. Nothing in the decision core depends on this record.

**Reversal / amendment.** The owner reverses by saying so; amend items 1–4 in place and
keep the record and its history. If a Drive item is later shown not to be the owner's own
material, its ledger row is corrected — not this record.


## DR-035 — Source-agnostic is the point: SignalGrid is the company's orchestration layer over every system it already runs, and vendor lock is the condition it exists to remove (owner-directed 2026-09-10)

**Question.** `docs/PURPOSE.md` §2 is canonical (DR-020) and says the grid "connects the
systems a building already runs … into one grid that decides and acts." It does not say
the word *agnostic*, does not name vendor lock, and does not say what happens when a
customer replaces a system underneath. Two lanes have drifted on exactly those silences —
toward "a gate," and toward a single-vendor frame — and the owner corrected both in one
evening. The silence is the defect.

**The directive.** The owner, 2026-09-10, in his own words: *"this product is all about
source agnostic — that's the beauty of the product and solution. It embodies all these
complex systems that are already complicated enough to manage … an overall system layer
that sits on top of everything and makes a decision based on the workflow you told the
system to do — if you do X this happens, and if Y is not here or there then route to X
or Y and then solve or deny and pass — very simple, but essentially a smart-home-like
solution for all layers of the company that can be automated and controlled if it has an
API or SDK … if they choose to migrate to a different platform the system will allow the
new system to take over the automations and workflows — just validate the API changes for
that system and done."* And, later the same night: *"The vendor lock is completely the
opposite of what this system is made to become — it's the reason I'm building it — as
master smart automated orchestration system for the entire company."*

**Grounding — measured.** `grep -iE "agnostic|vendor lock|migrat"` over `docs/PURPOSE.md`
returns nothing. The §2 product sentence is mirrored verbatim in four other documents
(`docs/POSITIONING.md`, `docs/SIGNAL_SOURCE_CATALOG.md`,
`docs/OPERATIONAL_HEALTH_DEX_LAYER_STRATEGY.md`, `docs/HASH_CHAIN_TAIL_ARTICLE.md`), so
this record ADDS to §2 and to the forbids list rather than rewriting the sentence; widening
"a building" to "the company" in the sentence itself is a follow-up that touches
`POSITIONING.md` (owner-reserved) on purpose. The mechanism the owner describes for
migration already exists: the shared posture-report contract and the `proof:live-*` lanes
re-validate a source against the same contract, and the connector families are the
source-agnostic seam. `docs/PURPOSE.md` already forbids probabilistic scoring as the
authoritative decision; this record cites that rule rather than restating it.

**The call.**

1. **Scope.** The building is the first scope, not the boundary. **[Amended 2026-09-30 by DR-062: the company is the scope, legacy systems included.]** The same grid spans every
   system the company runs that exposes an API or SDK — for the devices staff use, the
   admins who run those systems, and the workflows between them. **[Amended 2026-09-10 by DR-036:
   a company is many sites and buildings; the grid spans all of them, and a site is
   configuration, not a separate product.]**
2. **Source-agnostic is the point.** Any system with an API or SDK is a candidate signal
   source; none is a dependency. Vendor lock — in either direction — is the condition
   SignalGrid exists to remove, and a design that requires one vendor underneath is a
   defect against this record.
3. **Declared workflows decide.** The owner's "if X this happens; if Y is not here, route
   to X or Y; solve, or deny" is the product's decision shape: declared, versioned,
   deterministic, auditable. That is why an admin can trust it and an auditor can prove it.
4. **Migration is contract re-validation.** Replacing a system underneath means validating
   the new system's API against the same contract and letting it take over the same
   workflows — the posture contract and the live lanes are that check; extend them, never
   fork the workflow per vendor.
5. **Learning proposes; it never decides.** "Learn from itself so it can make these
   choices easier" lives in the build loop and the recommendation surfaces: propose new
   routes, connectors and rules from real signals and real failures, for a human to
   approve. The authoritative decision stays deterministic (PURPOSE.md, "What this doctrine
   forbids"; DR-029; golden rule 2).
6. **Surfaces reconciled in this change:** `docs/PURPOSE.md` §2 gains the subsection "The
   system underneath is replaceable"; "What this doctrine forbids" gains the vendor-lock
   line. The §2 sentence and its four mirrors are unchanged.

**What does not change.** Claim discipline (DR-021 §2, DR-033 item 4): this is doctrine
about what the product IS, not a claim about what ships or integrates today. The verdict
enum, the determinism invariant, and the Decision Envelope are untouched.

**Reversal / amendment.** The owner reverses by saying so; amend items 1–5 in place and
keep the record. If the §2 sentence is later widened to "the company," that is a
follow-up record that names the mirrors it changes.


## DR-036 — The agentic operating model, the readiness figure that gates outreach (floor 80 / target 92–95 / goal 100), and multi-site scope (owner-directed 2026-09-10)

**Question.** DR-033 set the object of the phase — a working core product before go-to-market —
without saying what "working" means or who decides it, and the operating model the owner has
been building (lanes that research, plan, execute and monitor) was described in chat, never in
a record. A bar nobody can measure is a feeling; this repository's discipline is that numbers
come from output.

**The directive.** The owner, 2026-09-10, in his own words, with the "Agentic AI (goal-driven,
multi-agent system)" picture attached: *"This is the end goal for what I need you to be and
become successful to build the product from all sides period and everything else we've
discussed already. Then once everything is completed and confirmed that this solution works
80% or higher then I'll start the outreach — I don't want to burn contacts or sources when I
don't have a valid and effective solution that's working. I mean the goal is 100% working but
stretch is 80 then target is 92–95%."* Asked which definition of "working" should gate
outreach: *"Why not all?"* And: *"a company can have multiple location/buildings within the
company itself."*

**Grounding — measured 2026-09-10 by `node scripts/check-readiness-figure.mjs`.**
(a) runbook ground truth 78% — 11 modeled / 3 partial / 0 gap of 14 real-world
elements in `docs/research/SHARED_DEVICE_CUSTODY_GROUND_TRUTH.md`; (b) launch surface,
evidence-bound 100% — green on both halves, 1 day(s) old; launch 23 · deferred 134;
(c) end-to-end 62% — scenarios 11/11, live operations proven 5/8
(unproven: live-keycloak, live-location, live-edr). Headline **62%** — OUTREACH CLOSED — readiness 62% is below the 80% floor. Launch items map to proof
names 3 of 23 (they are routes, packages and families), which is why (b) is evidence-bound
rather than an invented per-item ratio.

**The call.**

1. **The operating model, named.** The lanes are the orchestrator in the owner's picture, built
   from parts the repo already has: *research* = the research-ops skill, the owner's Drive
   corpus (DR-034) and the live lanes; *planning* = the planning skills, the backlog and the
   brain cycle's candidate selection; *execution* = the two lanes, the self-hosted Mac runner
   and the sim-request loop; *monitoring* = the gates, `loop:state`, the heartbeats, the
   nightly runner and this readiness figure; *memory* = neural memory (DR-026) and the file
   memory; *self-correction* = `FALSE_CLAIMS.json`, decision records and mutation-proven
   gates; *orchestrator* = the Standing Brain Cycle (DR-032) under the owner's decisions —
   auto-merge stays behind the owner's GREEN switch. The gap this record closes: the
   monitoring role had no single number for the goal.
2. **The readiness figure is derived, never typed.** `scripts/check-readiness-figure.mjs`
   computes three dimensions — (a) runbook ground truth, (b) launch surface evidence-bound,
   (c) end-to-end scenarios and live operations — and the headline is the LOWEST of the
   three, so no single easy dimension can carry the product. `loop:state` prints it every
   session; preflight and CI run it as a REPORT (a low number is information; only a broken
   derivation is fatal). Dimension (b) is binary until launch items carry explicit proof
   bindings — a named follow-up; stale evidence (older than 7 days) reads as 0%, which
   closes outreach until a real Mac run refreshes it.
3. **The bar.** Outreach opens at a headline of 80% (floor), the target is 92–95%, the goal
   100%. Below the floor no contact or source is spent on the product; the second-opinion
   review's activation recommendations stay retired until the bar is met. Discovery evidence
   remains an input (DR-033).
4. **Multi-site scope.** A company is many sites and buildings; the grid spans all of them,
   and a site is configuration, not a separate product — amends DR-035 item 1 in place and
   the PURPOSE.md §2 subsection.
5. **Surfaces reconciled in this change:** `scripts/check-readiness-figure.mjs` (new, with
   `scripts/src/readiness-scenarios.ts`), `scripts/loop-state.mjs` (the row),
   `scripts/preflight.mjs` and `.github/workflows/review-hub-ci.yml` (self-test + REPORT),
   `docs/PURPOSE.md` §2 (multi-site line), `CLAUDE.md` (scope line), and DR-035 item 1.

**What does not change.** Claim discipline (DR-021 §2, DR-033 item 4) — the figure is an
internal readiness measure, never a buyer-facing claim. The decision core stays
deterministic; learning proposes (DR-035 item 5).

**Reversal / amendment.** The owner reverses by saying so; amend the thresholds in
`scripts/check-readiness-figure.mjs` and this record together. A dimension may be added or
its derivation tightened by a later record that names what changed and why.

**Follow-up executed 2026-09-12 (the named follow-up in item 2).** Every `launch` entry in
`scripts/launch-profile.mjs` now carries `proofs: ["proof:<name>", …]` — the package.json
proof scripts that certify it — and `scripts/check-launch-proof-bindings.mjs` (preflight
and CI, self-tested) fails when an entry binds nothing, a name that is not a proof script,
a proof not registered in `scripts/preflight.mjs`, or one that self-skips without an env
var. Dimension (b) is no longer binary: `scripts/check-readiness-figure.mjs` reads the
distinct proofs the launch items bind and reports the share that
`artifacts/live-evidence/mac-run.json` records as passed (`proofs.passed`, written by
`scripts/verify-all.mjs --emit-evidence` from the preflight + breadth rosters at mint
time) against the manifest the tree carries — fail-closed: a bound proof with no record is
0, a record bound to a stale manifest fingerprint is 0 unless it carries the current one
itself, and an evidence file with no per-proof results (minted before the emitter recorded
them) is 0 of N. Dimensions (a) and (c), the thresholds and the lowest-wins headline are
unchanged. Consequence stated plainly: the evidence file committed at the time of this
change predates the field, so (b) reads 0 of N until the Mac re-mints once against the
merged tree; that is the fail-closed reading, not a regression to work around.

**Amended in the same PR (#686, 2026-09-12 to 2026-09-25).** A binding may also name a non-proof preflight step as `step:<name>`, but only a step
listed in `STEP_SOURCES` in `scripts/check-launch-proof-bindings.mjs`, and never one
preflight marks `selfSkipsWithout`. Each evidence record is an object
`{ status, manifestFingerprint, sourceDigest }`, under `proofs.passed` for proofs and
`proofs.steps` for steps. It counts only when its digest matches what the tree hashes to
now, so a legacy string `"passed"` scores 0. (b) is the LOWER of the proof ratio and the
launch-item ratio, and an item counts only when every name it binds is current. The
per-item binding set is a ratchet, `docs/agent/launch-proof-bindings-record.json`:
dropping a binding fails unless that file changes in the same diff, and a deleted record
refuses rather than re-baselining, in CI's shallow clone too.

## DR-037 — The cloud lane merges its own green product PRs; the owner is no longer the merge button (owner-directed 2026-09-12)

**Decision.** From 2026-09-12 the cloud lane **merges product pull requests itself** once
they are green, instead of parking them for the owner. The owner set this in chat on
2026-09-12, after six green PRs had queued on him overnight and the lane explained that
DR-032's "lanes open, owner merges" rule was the only thing holding them: asked whether
the lane should merge them itself, he answered *"Yes I didn't want that and that was my
mistake I didn't want that on me."* This record carries that answer; the lane wrote it,
the owner decided it.

**What "green" means here — every condition, none inferred.** A product PR is
mergeable by the lane only when all of the following hold on its CURRENT head:

1. The gating check "Typecheck, build, and proof scaffold" has **passed** on that head
   (a `check_suite.completed` event alone is not it; the lane reads the check run).
2. `node scripts/preflight.mjs` and `pnpm run verify:breadth` passed **locally on the
   branch** before the push that produced the head, with output quoted in the PR body
   or `docs/agent/EVIDENCE.md` — CI green is necessary, not sufficient (CLAUDE.md,
   "Before you push").
3. Every review thread is resolved and every bot finding was verified against the
   source and either fixed or answered with the reason; the lane never resolves a
   human reviewer's thread it did not address.
4. The PR is not conflicted with `SignalGrid_Alpha`; a conflict is merged in and
   regenerated files are regenerated with the repo's tooling, never by hand.
5. The lane **never approves** a PR (approval is a human act and the harness keeps
   refusing self-approval), and it never merges a PR it did not open or was not asked to
   drive for its author, except the Mac lane's landing PRs when the Mac has asked for
   that in mail (as #653 did).

**What stays owner-gated.** `check-owner-gated-surfaces.mjs` still classifies
`scripts/**`, `.github/workflows/**`, `lib/**/fixtures/**`, the brain-cycle veto config
and the owner-reserved rules as SAFETY_MACHINERY / OWNER_RESERVED. This record changes
who presses merge, not what the classifier says: the lane may merge a SAFETY_MACHINERY
PR only when the five conditions above hold, and it must say so in the PR body under
"Owner decision needed" as *"merged under DR-037"* with the check-run id. It still does
not: edit `AGENTS.md` or a decision record on its own authority (a DR records an owner
decision, as this one does); activate the Standing Brain Cycle as part of THIS self-merge
authority (DR-032 governs the cycle's activation separately — owner-authorized 2026-09-13 and
proceeding via its registry-first bootstrap; the cycle still auto-OPENS and never auto-merges);
merge anything that
changes the launch profile, the launch-claims gate or the publication boundary (DR-021 §2
— those remain the owner's); or delete branches.

**Consequences.** The owner's queue becomes review-when-he-wants, not merge-or-nothing:
six green PRs (#656, #657, #653, #649, #654 and the lane-mail #655) sat for hours on
2026-09-11/12 while the lane could only re-sync them each time a delivery moved the
coverage page. The lane now lands them in order, regenerating the sync manifest on top of
the previous landing (DR-036's readiness figure reads (b)=0 until the Mac re-mints against
the final manifest — by design, unchanged). Every merge is still recorded: the PR body,
the EVIDENCE entry, the LOOP STATE line and the steward heartbeat name the merged sha.

**Alternatives considered.** Keep DR-032's rule and ask the owner to merge in batches —
rejected by the owner ("I didn't want that on me"). Auto-merge on green via
`enable_pr_auto_merge` — unavailable on this repository (the API refuses it), and it
would merge on CI alone without condition 2. A per-PR allowlist the owner ticks —
another button on the owner.

**Reversal / amendment.** The owner reverses by saying so; the lane then reverts to
opening-only for product PRs from the next cycle, and this record stays with the
reversal date added. Narrowing (for example, "not `.github/workflows/**`") is an
amendment to the "What stays owner-gated" list, in place.

## DR-038 — Five owner-shared agent tools installed on the Mac lane and absorbed by use, each inside its boundary (owner-directed 2026-09-12)

**Decision.** The owner shared a five-item list — last30days, CLI-Anything, Claude-video,
Crucible, LightRAG — and said *"Please install all of these and add them where needed and
start using them now."* The Mac lane installs all five (plus Graphify, from the same night's
listicle, DR-038 covers it too) at **user scope on the Mac**, pinned where a pin exists,
hooks OFF, nothing written into this repository's `.claude/` or `CLAUDE.md`, every output
directory they can produce gitignored before first use, and no data leaving the machine
unless a later record says so. Each tool is used once on a real SignalGrid question the same
night and the measured result is the intake row (`docs/agent/RESOURCE_INTAKE.md`, rows dated
2026-09-12). The lane wrote this record; the owner decided it.

**Per tool — what was decided, from the five independent reads and the first uses.**

| Tool | Disposition | Boundary |
| --- | --- | --- |
| `last30days` 3.24.0 | Installed and run (was doctrine-only since DR-031). Keyless coverage today is Hacker News + GitHub; the first brief was thin and off-topic for a niche hospital query. | DR-031 stands: live runs owner-gated, cookies off, never `--publish-html`, never a save dir inside the tree. Source keys are the owner's to add. |
| CLI-Anything | Installed, no target: it wraps open-source GUI apps whose source it can read; SignalGrid's targets are closed and its own surfaces already have agent handles (`/v1`, MCP, Bruno). | Generation output gitignored (`agent-harness/`, `skills/cli-anything-*/`, state files). Never pointed at this tree. |
| Claude-video (`/watch`) | ffmpeg 9.0.1 + yt-dlp installed, marketplace added; the plugin install line is the owner's (classifier refused it for the agent). Fit: the missing video modality of the research transports. | Working dir is the system temp dir; audio transcribed locally unless a key is set; never `--out-dir` inside the tree. |
| Crucible (raddue) | Selective: only the adversarial half (quality-gate, red-team, inquisitor, adversarial-tester, temper, audit, shared/, four agents), via the pinned `pnpm run crucible:install` the owner runs. Its lifecycle half duplicates the vendored obra/superpowers set (two name collisions); excluded. | Hooks off (one is a blocking PreToolUse guard), consensus MCP excluded (third-party egress), build/checkpoint/compass/adr excluded (untracked writes into `docs/`, gitignored regardless). Lenses run report-only in a git worktree; a lens joins `brain-cycle-config.json` only after a measured run. |
| LightRAG 1.5.6 | Installed; runnable only once the owner installs Ollama (classifier refused). Shape: local chat + embedding models, store under `~/signalgrid-lightrag/`, bound to 127.0.0.1 with an API key. | DR-026: the store is a cache of the committed docs, never their source, never inside the tree. Golden rule 2 / DR-029: never a product component. Answers cite; grep confirms. |
| Graphify 0.9.58 | Installed and measured: structural graph of this tree (16,229 nodes / 29,512 edges / 677 communities, 3 s), skill at user scope only. Strong for symbol-level "who calls X"; blind to string-literal paths and cross-language twins. | `graphify-out/` gitignored; never `graphify install --project` (it would write into the repo's `.claude/` and `CLAUDE.md`). Optional local index, not a gate; semantic docs pass deferred. |

**Why this way.** The repository absorbs owner-shared material by use, never with a memo
(handoff rule; DR-021). Pins, user scope and hooks-off are the house pattern every prior
tool followed (DR-024 Ponytail, DR-026 neural-memory, DR-029 OmniRoute, DR-030). Output
directories are gitignored first because `provenance.workingTreeClean` on every sim result
reads untracked files as dirt (CLAUDE.md, "Simulation results — provenance is the product").

**What stays owner-run.** The Mac's auto-mode permission classifier refuses, for an agent,
plugin installs that write hooks or third-party binaries and any clone into the home
directory; three commands are therefore the owner's, listed in the intake rows and in
`package.json` (`claude-video:install`, `crucible:install`) plus `brew install ollama`. The
lane does not retry a refused install; it hands the line over.

**Consequences.** Six more tools on the Mac lane, each with an installer row in
`package.json` so a new machine reproduces the set; the readiness figure (DR-036) is
untouched by any of them — none enters `lib/*`, `/v1`, connectors or proofs.

**Reversal / amendment.** The owner reverses by saying so; `claude plugin uninstall`,
`uv tool uninstall`, and removing the symlinks undo each install without touching the
tree. Adding a tool's hook, giving it a key, or letting any of them into the decision path
is an amendment here, not a quiet change.

## DR-039 — The absorption bar is the founder's: anything with a part that can aid building the company is taken; only licence, auto-execution, egress without consent and directory collision exclude (owner-directed 2026-09-12)

**Context.** Seven evaluations of owner-shared skills collections (Matt Pocock's,
Addy Osmani's, Google's, NVIDIA's, K-Dense's, the VoltAgent index, a GitHub Trending
page) came back on 2026-09-12 with most candidates marked "evaluated, not adopted" on
grounds of overlap with an existing skill, thinness, or no current activity that would
use them — after the owner had already overruled two such verdicts the same hour
(DR-040). He then shared his résumé and corrected the posture directly:

> *"You need to probably stop and think of something real quick you need to understand
> I'm not asking you to check if they really worth anything if it has any part of the
> main core of this in any fashion that can aid in building all aspects of this
> company: brand: solution: apps: websites all of it and I mean everything. Please
> check yourself and readjust what you're looking at should be my assistant that thinks
> like me and should know my responses and knowledge."*

**Call.**

1. **The bar.** A resource the owner shares is ADOPTED if any part of it can aid
   building any aspect of the company — product, apps, websites, brand, docs,
   operations, the skills plane itself. The evaluator's question is no longer "is it
   worth it" but "which part, and in what form".
2. **The only exclusions**, each an existing hard line: (a) a licence that cannot be
   republished from this public MIT tree — none, NonCommercial, ShareAlike, proprietary
   — excludes the FILES, and the ideas still land in our own words with the source
   named; (b) auto-execution — hooks, run-time code fetches, HEAD-tracking installs —
   excludes the MECHANISM, and the skill is taken without it (DR-026, DR-030);
   (c) egress of owner data or repository source without the owner's own key decision —
   taken, with the egress stated in the wrapper and keys out of the tree (DR-029);
   (d) a directory collision under `.claude/skills/`.
3. **Overlap is recorded, never refused.** "Restates CLAUDE.md", "duplicates a vendored
   skill", "nothing uses it yet" and "thin" go in the intake row as facts.
4. **Contradictions get override rows.** An instruction that contradicts CLAUDE.md is
   recorded in `.claude/skills/VENDORED.md` `## Overrides`, not edited and not a ground
   for exclusion.
5. **Domain-irrelevant collections still yield their transferable part** — an authoring
   standard, a doctrine, a pattern — as a first-party document naming the source.
6. **"Thinks like me" is standing context, not a mood.** `docs/company/FOUNDER_PROFILE.md`
   records who the founder is and how he works; the owner-comms skill no longer calls
   him non-technical; the base `signalgrid` skill points every role at the profile
   before it touches anything.

**Boundary.** The hard lines do not move: hooks off, pins only, keys out of the tree,
the publication boundary, the launch-claims gate and the launch profile untouched;
nothing vendored enters `lib/*`, `/v1`, a connector, a proof or the decision path, and
nothing vendored is executed by a gate. What moves is the default answer to a shared
resource: from "evaluated, not adopted" to "adopted, in this form".

**Evidence.** The seven evaluation reports (measurements preserved in their intake
rows); the two overruled verdicts of DR-040; the owner's message quoted above; the
founder's résumé (owner-held).

**Reversal.** Delete this record, rule 5 of `docs/agent/RESOURCE_INTAKE.md`,
`docs/company/FOUNDER_PROFILE.md`, ICP Finding 9, the pointer in the base skill and the
three owner-comms edits; the exclusion list reverts to the evaluators' judgement.

## DR-040 — Owner-directed: the `/watch` skill and the CLI-Anything method are vendored, hooks off, hub out, transcription local (owner-directed 2026-09-12)

**Context.** The owner shared an image naming five tools (last30days, CLI-Anything,
Claude-video, Crucible, LightRAG): "These also need to be added and absorbed into the
🧠". Two evaluators measured CLI-Anything and Claude-video in sandboxes at a pin and
recommended "evaluated, not adopted" on mechanics — an upload-only transcript path and
a `SessionStart` hook in one, a telemetry-bearing unpinned installer in the other. The
owner overruled: *"I'm going to challenge you on not adding CLI anything and the Claude
video that's very essential."* The owner decides; the measurements shape the form.

**Call.** Both are adopted, in the form that keeps every measured finding true.

1. **`bradautomates/claude-video` — `skills/watch/` vendored unmodified** at
   `83da59fa78c3eee9e20f515fe75c438bb5166efd` (MIT © 2026 Bradley Bonanno) into
   `.claude/skills/watch/`, the second upstream in that directory. NOT taken: `hooks/`
   (a `SessionStart` hook that runs third-party bash on every session start — the
   hooks-off rule of DR-026), `tests/`, the marketplace manifests. Two of its
   instructions are overridden in `.claude/skills/VENDORED.md` rather than edited: the
   recursive delete in its clean-up step and a printed `sudo` install hint.
2. **Its transcript path stays keyless.** A first-party `video-intake/` skill supplies
   the transcript locally with faster-whisper — the path that transcribed the owner's
   two videos on 2026-09-12 (1,806 characters from a 70.61 s clip, no key, nothing
   uploaded; the vendored skill without a key returned frames and `Transcript: none
   available` for the same file) — and the intake procedure around it. A Whisper key in
   `~/.config/watch/.env` is the owner's decision per machine; keys never enter the tree
   (DR-029).
3. **`HKUDS/CLI-Anything` — `cli-anything-plugin/` vendored unmodified** at
   `810c18b0d1ab9b234bc996c9fd999318523a3ef0` (Apache-2.0) under
   `third_party/cli-anything/`, activated through a first-party `cli-anything/` skill
   that maps the seven-phase method onto SignalGrid's own control plane: the
   `signalgrid` CLI over `/v1` and the MCP server, TypeScript, read-only against the
   fabric by default, fixture-tested (`docs/BUILD_BACKLOG.md`). NOT taken: `cli-hub`
   (a live unpinned registry whose install strings run under `shell=True`, telemetry on
   by default posting the agent's fingerprint and the user's query), the 79 harnesses,
   the marketplace manifests.
4. **The vendored-set arithmetic moves with it.** `scripts/publication-boundary.mjs`
   states 15 skills vendored (14 + 1) with a third `third_party_intake` area for
   `third_party/cli-anything`; `.claude/skills/VENDORED.md` opens with FOURTEEN
   exceptions and carries a second upstream section; section E of
   `scripts/check-publication-boundary.mjs` holds the halves to each other.

**Boundary.** Nothing here touches `lib/*`, `/v1`, a connector, a proof or the decision
path; no claim moves; the launch profile and the publication boundary are untouched. A
vendored skill is a procedure the agent may follow, and the two skill gates
(`check-skill-plane-conformance.mjs`, `check-skill-instruction-conflicts.mjs`) hold it
to the deny list. Nothing vendored is executed by a gate, a hook or a script.

**Evidence.** The two intake rows in `docs/agent/RESOURCE_INTAKE.md` (measurements
quoted); `third_party/cli-anything/VENDORED.md`; the byte-identity diffs and gate
outputs in `docs/agent/EVIDENCE.md` (2026-09-12).

**Reversal.** Delete `.claude/skills/watch/`, `.claude/skills/video-intake/`,
`.claude/skills/cli-anything/` and `third_party/cli-anything/`; drop the second upstream
section, the two table rows and the two override rows from `VENDORED.md`; remove the
two carve-outs and the area from `scripts/publication-boundary.mjs` and return its
figure to 14 and the exception word to TWELVE; drop this record and the backlog item.

## DR-041 — LightRAG is adopted as a key-free retrieval aid over `docs/`: naive mode, local embeddings, working dir outside the tree, hooks off; the graph is not built (owner-directed 2026-09-12)

**Question.** The owner shared an image naming five tools — last30days, CLI-Anything,
Claude-video, Crucible and **LightRAG** — with *"These also need to be added and absorbed
into the 🧠"*, then *"Please install all of these and add them where needed and start
using them now."* DR-038 installed all five on the Mac lane; LightRAG is the one still
fighting, because the shape the Mac chose — the graph, the `[api]` server, a local Ollama
chat model and an embedding endpoint — is the expensive one: five documents at the
defaults timed out 4 of 5 and had to be retuned to one at a time, and the row says so
honestly. Under the absorption bar the owner set the same day
(DR-039: a resource is ADOPTED if any part of it can aid building any aspect of the
company; the only exclusions are licence, auto-execution, egress without his own key
decision, and a directory collision), the question is therefore not whether LightRAG is
worth it but **which part runs today, and in what form** — and specifically whether a
retrieval index over the tree is the same thing DR-026 already refused.

**What LightRAG is, established by use.** `HKUDS/LightRAG` at
`2db12a3caf9e702718fffd0593b99413a50edba5` (lightrag-hku 1.5.8, MIT). It has two halves
and they cost completely different things. Measured in a sandbox on 2026-09-12 against
this repository's `docs/*.md` corpus:

- **The GRAPH half needs a generative model and is not reproducible.** Exactly 2 LLM
  calls per chunk: 3,826 calls and at least 12,476,985 input tokens — 5.95× the
  2,097,168-token corpus — for ONE index of 310 docs. A changed file re-inserted under
  a path already held is REJECTED (`File name already exists.`), so every refresh is
  delete-then-reindex, and the bytes it writes are never reproducible from the source.
- **The KEY-FREE half works and costs nothing outbound.** `naive` mode with
  `only_need_context=True` makes **0 LLM calls**. A real local embedding model
  (`fastembed` 0.8.0 + `BAAI/bge-small-en-v1.5`, 384-dim, 65 MB) embedded 16,284 texts
  in 1200.8 s on 4 CPU cores in the evaluation run — chunks plus the graph's entity and
  relation descriptions — and answered a query in 0.02–0.08 s. Retrieval quality is
  plain vector search, and was measured as such: 3 of 5, 1 of 5, 1 of 4 and 1 of 5 top-5
  hits against a grep ground truth on four questions. It finds things. It does not
  decide anything. The shipped, graph-free shape was measured again on this branch: 1,940
  chunks over 311 tracked docs in 1636.2 s for the first full index, a 34 MB working
  directory, and a query answered in 1.7–6.13 s end to end — nearly all of it the python
  process starting and loading the model, since the evaluation measured the search itself
  at 0.02–0.08 s. **The first index is the slow one and it is a one-time cost.** A
  refresh touches only the files whose content hash moved, and one was measured here
  immediately afterwards, when rebasing onto a moved `SignalGrid_Alpha` changed six
  tracked docs and added one: **7 documents, 6 deleted first, 101 texts, 24.9 s.**
- **Mechanics that must stay out**, each an existing hard line rather than a new one:
  `pipmaster` pip-installs packages at IMPORT time in 26 modules; the upstream tree
  ships its own `.claude/settings.json` `SessionStart` hook; `lightrag/base.py` runs
  `load_dotenv(dotenv_path=".env")` at import; the working directory is 104–133 MB and
  holds the corpus in plaintext (`kv_store_full_docs.json`, a 59.9 MB prompt cache);
  the API server binds `0.0.0.0` and admits a guest token when no key is set. Upstream
  tests at the pin: `8 failed, 8265 passed, 250 skipped`.

**Call: the key-free half is adopted as a retrieval AID over `docs/`. The graph is not
built, and no generative model is configured at all.**

1. **Pinned, into a venv OUTSIDE the repository, under the store convention DR-038
   already set.** `pnpm run lightrag:install` (`scripts/install-lightrag.mjs`) creates a
   venv under `LIGHTRAG_DIR` — default `~/signalgrid-lightrag/key-free`, its own
   subdirectory of the `~/signalgrid-lightrag/` store DR-038 chose, so the two installs
   never share an index — and refuses if that path resolves inside the tree. It
   `pip install`s `lightrag-hku @ git+https://github.com/HKUDS/LightRAG@2db12a3c…` plus
   `fastembed==0.8.0`: the full sha rather than PyPI's moving 1.5.6, a venv rather than
   `uv tool`, and **not** the `[api]` extra, whose server binds `0.0.0.0` and admits a
   guest token when no key is set. The upstream TREE is not vendored and not cloned into
   a session: pip takes the PACKAGE, so the `SessionStart` hook and the repo tree never
   land. The installer refuses on CI. 73 packages resolve from PyPI at install time —
   the same registry exposure DR-026 records for Neural Memory's nine.
2. **No generative model, no key, no server, no hook.** `scripts/docs-retrieval.mjs`
   constructs LightRAG with an `llm_model_func` that RAISES if anything reaches for it,
   so a future mode change fails loudly instead of silently asking for a key.
   `lightrag-hku[api]` — the server that binds `0.0.0.0` and admits a guest token — is
   not installed. Nothing is wired into any settings file.
3. **`naive` mode only, and indexing takes LightRAG's own skip-the-graph opt-out.**
   Queries run `aquery_data(..., mode="naive", only_need_context=True)`: retrieval,
   never generation. Indexing does NOT use `ainsert`, which always runs entity
   extraction: with no model configured that leaves every document FAILED *after* its
   chunks are embedded — an index that answers queries while its own status says it did
   not build, which is precisely the shape of green-over-nothing this repo fails
   closed against. It was measured here on the first run (311 of 311 documents FAILED,
   1,934 chunks embedded, queries answering normally) and fixed by using the first-class
   opt-out: process option `"!"` (`PROCESS_OPTION_SKIP_KG`), whose own pipeline comment
   reads *"skipping entity/relation extraction ... chunks remain in the vector store so
   naive / mix retrieval still works"*. Only `apipeline_enqueue_documents` accepts it, so
   indexing is enqueue + process, and the worker FAILS if any document ends in a state
   other than `processed`.
4. **The corpus is the TRACKED docs set, and nothing else.** `git ls-files -- docs`
   filtered to `.md`; an untracked draft cannot enter the index. Refresh is
   delete-then-reindex of changed, added and removed paths — the measured limitation
   above, made mechanical by a content-hash manifest. A second measured wrinkle is
   handled here rather than papered over: LightRAG canonicalizes a document's
   `file_path` to its BASENAME and rejects a second document sharing one, and `docs/`
   holds several same-named files, so the stored path is sent tilde-joined for
   uniqueness and the tracked path is recovered from the chunk id the worker assigned.
   Sending real relative paths would have silently dropped all but the first
   `README.md`.
5. **It writes NOTHING inside the repository.** venv, index, embedding model and
   manifest all live under `LIGHTRAG_DIR`; an in-tree path is refused before a
   directory is created, and the check is repeated against the REAL path after
   `mkdir` so a symlink cannot walk around it. This is not tidiness:
   `provenance.workingTreeClean` in `artifacts/sim-results/*.json` counts UNTRACKED
   files, so one stray index directory would stamp every later simulation result as
   minted from a dirty tree — the exact defect `native/ios/build/` already caused once.
   The worker re-checks containment itself, because it is the process that writes.
6. **Its answer is a POINTER, never a fact.** The script prints tracked file paths and
   the matching chunk with line numbers; the agent then READS those files and cites
   them. It is the companion to `pnpm run check:absence`, never its replacement — a
   vector search returning nothing is not evidence that nothing is there, and
   `check:absence` exists because two in-repo documents claimed an absence while the
   surface sat in the tree.
7. **Barred from the product.** Nothing in `lib/*`, `/v1`, a connector, a proof or the
   decision path may import, call or read it, and no gate, doc figure or launch claim
   may cite it. A decision that consulted an embedding search would no longer be
   deterministic (golden rule 2). `docs:retrieve` refuses on CI for the same reason —
   it is a research aid, never a build input.

**Boundary — why this is not the thing DR-026 refused.** DR-026 item 5 excludes "an
index of the tree" from the Neural Memory store, and that exclusion stands. It is about
a MEMORY: a mutable store that accumulates what sessions learned, that nothing rebuilds,
and that could quietly become the source rather than a cache of the committed docs. This
index is a different object on all three counts: it holds **no session state** (only
chunk text and vectors); it is **rebuilt from tracked files** and self-reports its drift
(`--status` names every changed, added and removed path); and it is **derived, never
authoritative** — every answer is a path the agent must open. The committed docs remain
the memory of record, exactly as DR-026 says. What the two records share is the shape
that makes either safe: pinned, hooks off, store outside the tree, nothing in the
product.

**Evidence.** The measurements above, from the sandbox evaluation of 2026-09-12 (the
clone, venv, scripts and outputs in that session's scratchpad, re-run where quoted). The
install receipt on this box: lightrag 1.5.8, python 3.11.15, 73 packages, 34.6 s, model
`BAAI/bge-small-en-v1.5` warmed to 384 dimensions with no key in the process. The index
built on this branch: 311 of 311 documents `processed`, 1940 chunks, and
`vdb_entities.json` / `vdb_relationships.json` 48 bytes each — the graph is genuinely not
built. The refusal transcripts, run as `pnpm run docs:retrieve -- --self-test`: an in-tree
`LIGHTRAG_DIR` exits 1 and creates nothing, for `--status` and `--reindex` alike; a
missing venv exits 1 and names the installer; the corpus is the 312 tracked markdown
files under `docs/` that `git ls-files` names, and no untracked path is in it. Both scripts also refuse under `CI=true`,
run and quoted in `docs/agent/EVIDENCE.md`. The three mechanics quoted from the pin
were re-read in the clone: 26 `pipmaster` call sites, `.claude/settings.json` with a
`SessionStart` hook, `lightrag/base.py:43` `load_dotenv(dotenv_path=".env", override=False)`.

**Measured condition, reported by the Mac lane (2026-09-12).** An externally reported
observation, not a measurement reproduced in this tree: the Mac's own LightRAG line —
the GRAPH mode of DR-038, generative model `qwen3:8b` through local Ollama on a 17 GB
machine — failed extraction on `httpx.ReadTimeout` in both of its runs, 4 of 5 documents
at the defaults and 5 of 5 after tuning to `MAX_ASYNC=1`, an 8k context and an 1800 s
timeout; the 8B model's 5.3 GB residency also made that session kill its own background
jobs, and the models were unloaded. The invocation, effective configuration and log
lines live on the Mac and are cited from its intake row; a fresh checkout cannot re-run
them. The Mac asked that this record carry the condition rather than the slogan, and it
does, scoped to what was measured: **for that local endpoint, capacity was the blocker,
not a credential.** A remote-endpoint retry goes through the DR-029 gateway, whose
provider keys still apply — endpoint-specific authentication is not waived by this
finding. This record's shape has no generative endpoint at all — `naive` mode,
`PROCESS_OPTION_SKIP_KG`, the ~65 MB, 384-dimension embedding model named above running
on the CPU — so the timeout does not reach it; the 311-document index above embedded
1,940 chunks with zero generative (LLM) calls. "Key-free" therefore describes this
shape only. The Mac's graph mode stays under launchd for a smaller-model or
remote-endpoint retry when the owner decides, and its intake row carries the
measurement.

**Reversal.** The owner reverses by saying so: delete `scripts/install-lightrag.mjs`,
`scripts/docs-retrieval.mjs`, `scripts/lib/docs-retrieval.py`, the two `package.json`
scripts, the research-ops section and this record, then remove
`~/signalgrid-lightrag/key-free`. Nothing in the product, no gate and no doc figure
depends on it, by construction — which is why the reversal is four deletions and a
directory. DR-038's own LightRAG install is untouched by that reversal and by this
record: this adds a second, key-free shape beside it, and takes nothing away.
---

## DR-042 — The founder's thesis in his words: the system of systems above the individually owned platforms (owner-directed 2026-09-12)

**Question.** The owner sent a third-party infographic — *"10 cloud architecture
concepts"* by **Rajender Ponnala** — and, alongside it, the first complete
statement of his own thesis he has ever put into words for this repository. Does
the canonical purpose doc already say what he said; where it does not, what is the
smallest truthful addition; and how much of what he describes does the tree
actually model?

The reader this record assumes is the one `docs/company/FOUNDER_PROFILE.md` describes
(DR-039): a senior platform engineer across UEM, identity and ITSM, so the statement is
read as an architect's design brief, not as a layperson's wish list.

**The statement, verbatim.** Dictated, and reproduced without correction —
punctuation, spelling and grammar as he said them. Tidying it is how a founder's
thesis quietly becomes somebody else's paraphrase.

> "This is also another great example of all of this stuff is individual
> controlled by people and sometimes teams and they all have to decide how to do
> what and config this to make whatever communicate with it for end users and
> customers or whoever the person in other end needs X on the device no matter the
> platform will need to go through all this process and chain of commands and
> whatever else is going on but my point is with SignalGrid my solution sits on top
> of all of this that ingest to crest super simple automated workflows to simply
> allow or deny based on how you want auth to be handled which in this case using
> some sort of RFID and or security token that allows access and usage of any
> device within there department or assigned area or equipment then if X process
> breaks then the solution can self resolve and notify the proper protocol and
> teams that are assign to that resource and monitor the fix or jump in and resolve
> problem and it will kick off tickets and change management while notification for
> users affected and all that it's the smart system of systems that orchestras
> every to ask it to do for you for the entire company no matter the product or
> solution you use we will ingest in the signal and power the grid plan and
> simple."

**Call: the statement is recorded as product doctrine, tested clause by clause
against `docs/PURPOSE.md`, and the three clauses PURPOSE did not carry are added to
PURPOSE under this record's authority (DR-020's rule that a PURPOSE change rides a
decision record). The quote itself lands in `docs/WHY_THIS_EXISTS.md`, in the
section that has been deliberately blank since that page was written.**

**Why `WHY_THIS_EXISTS.md` and not PURPOSE.** That page carries a section headed
*"What only the founder can write"* whose entire body was: *"This section is
deliberately blank, and should stay blank until he fills it."* The page's own
argument was that everything else on it had been inferred from his artifacts by
someone else, and that the part which cannot be inferred is his to write. He wrote
it. It goes where the page reserved for it, and the page's opening sentence — which
said the clearest statement of the thesis was *not* in this repository — is
corrected in the same change, because it is no longer true.

### What the statement asserts, and where the tree already said it

| # | Assertion | Status | Where it is stated |
| --- | --- | --- | --- |
| **a** | SignalGrid sits ABOVE individually owned platforms and ingests their signals. | **partial → now stated in full** | The SYSTEM half was canonical: `docs/PURPOSE.md:20` (*"connects the systems a building already runs … into one grid"*), `CLAUDE.md:10`, `docs/ECOSYSTEM_POSITIONING.md:15`. The OWNERSHIP half — that each system has a different owner who has already decided how it behaves, and that this is *why* nothing joins them — was implied only: `docs/WHY_THIS_EXISTS.md:37` (*"Nothing joins the layers up"*) and `:133` (*"no layer is accountable for the join"*). **Added: `docs/PURPOSE.md:30`.** |
| **b** | The output is simple automated allow/deny workflows. | **stated** | The verdict enum at `docs/PURPOSE.md:163`–`170` (`allow` / `step-up` / `restrict` / `deny`); the cascade sentence at `:49`; the app-workflow surface (`lib/app-workflows`, `docs/APP_WORKFLOW_TEMPLATES.md`). His *"allow or deny"* is the two ends of a four-rung ladder, not a different model — `step_up` and `restrict` are the rungs that let the answer be *"yes, with one more thing"* instead of a refusal. |
| **c** | The auth factor is the customer's choice; the grid is factor-agnostic. | **partial → now stated** | `docs/PURPOSE.md:24` already listed *"badge, phone, token, biometric"*, and `docs/CREDENTIAL_READER_SIGNAL_MODEL.md:66` already models prox, RFID, NFC, smart card, BLE/mobile credential, barcode and passkey as one `credentialTechnology` axis. What no page said is that the CHOICE is the customer's and the grid is agnostic to it — which is the same argument as DR-035's vendor-lock line, applied to the reader. **Added: `docs/PURPOSE.md:38`.** |
| **d** | A grant is scoped to a department, an assigned area, or a piece of equipment. | **not stated → now stated** | The vocabulary existed in pieces — rooms, zones, units and bays in `lib/orchestration` and `lib/facility-trust-graph`, entitlement scope in the `entitlement-binding` and `access-governance` dimensions — but no page said a grant is bounded by the organization's own assignment. `pnpm run check:absence "assigned area"` and `"assigned equipment"` were both run on 2026-09-12 BEFORE this record was written and returned four empty probes each; re-run now they are INCONCLUSIVE and the only matches are this record and the intake row, which is the tool's documented behaviour when a document records an absence. The absence was of the SENTENCE, not of the machinery — rooms, units, bays and entitlement scope were all modelled. **Added: `docs/PURPOSE.md:45`.** |
| **e** | When a process breaks the system self-resolves where it can, notifies the assigned team by the assigned protocol, monitors the fix or steps in. | **partial** | The doctrine sentence was there — `docs/PURPOSE.md:49`, *"A decision is the trigger for a cascade — environment, workflow, verification, and escalation"* — and `CLAUDE.md` says the same. What was never written down is the cascade's STAGES, which is what makes the sentence checkable. `docs/OPERATIONAL_TRUST_ORCHESTRATION.md:71`–`72` and `:122`–`124` reach the same list (*"Who owns it?"*, *"How do we verify completion?"*, *"routes approved actions"*, *"verifies expected outcomes"*) but that page is **retired history** and is bannered as such, so it cannot be cited as current doctrine. **Added as a named, per-stage status table: `docs/PURPOSE.md:53`.** |
| **f** | It opens tickets and change-management records and notifies affected users. | **partial, and one clause needed a doctrinal ruling** | Tickets: the priority/SLA/assignment-group model is built and deterministic (`lib/incident-playbook`), and eight gated vendor emitters exist (`lib/integrations/src/integrations/itsm`) — but nothing joins them, so no ticket opens. Change records: the fabric READS an approved change record (`change-window`) and never opens one. Affected users: `pnpm run check:absence "affected user notification"` returned CORROBORATED across all four probes on 2026-09-12. **The ruling:** notifying affected people is doctrine, but it may never become a SignalGrid surface the worker has to go and read — `docs/PURPOSE.md:98`, *"The worker never sees SignalGrid"*, outranks it. The notification goes through the channel the person already uses, or it does not go. **Added with that constraint attached: `docs/PURPOSE.md:53` (stage table).** |
| **g** | It is product-agnostic — *"no matter the product or solution you use we will ingest in the signal and power the grid"*. | **stated** | `docs/PURPOSE.md:81` (*"Source-agnostic is the point, not a feature"*), ratified as DR-035, with the vendor-lock prohibition in the forbidden list. This is the one clause where the canonical page was already ahead of the statement rather than behind it. |

### What this record does NOT license

Every addition above is **doctrine about what the product is and does by design**.
None of it is a claim that a capability ships today. The cascade table added to
PURPOSE marks each stage BUILT, PARTIAL or DESIGN INTENT and points every unbuilt
stage at a `docs/BUILD_BACKLOG.md` item rather than at a promise. The
launch-claims gate, the launch-profile classification and the publication boundary
are unchanged by this record and still govern what may be SAID to ship. Building
and claiming remain different acts (DR-021 §2).

Two of his clauses carry a specific hazard and are constrained rather than adopted
whole:

- ***"the solution can self resolve"*** — the resolution planner is real
  (`lib/signalgrid-core/src/resolution.ts`), and everything it produces is
  approval-gated and simulated. PURPOSE's forbidden list already bans claiming
  *autonomous remediation* (`docs/PURPOSE.md:265`) and the read-before-write
  prerequisite (`:186`) is unchanged. Self-resolve means *the system knows the fix
  and prepares it*; a human still approves the write.
- ***"notification for users affected"*** — see (f). Adopted with the embedded UX
  law attached, because a notification SignalGrid invents is a step added to the
  worker's day, which §3 forbids outright.

### The cascade audit, and what it produced

The measurement behind (e) and (f) is recorded with its commands and output in
`docs/agent/EVIDENCE.md` (2026-09-12). The short form: **both ends of the cascade
are built and the joins between them are not.** Modelled and fixture-backed —
remediation proposal, resolution planning and simulation, the incident playbook,
orchestration planning, deterministic webhook delivery with dead-lettering.
Connector stubs behind a live-call gate — eight ITSM vendors, the generic webhook
emitter, the change-window reader. Prose only — the cascade as a sequence. Absent —
any path from an incident to a ticket, any change-record draft, any notification of
an affected person, and any observation that a requested fix landed. Six
`docs/BUILD_BACKLOG.md` items were opened for exactly those joins, each fail-closed
and deterministic by construction, each naming the clause of his sentence it serves.

### The infographic

Mapped rather than filed, in
`docs/SIGNALGRID_CLOUD_PLATFORM_AND_CYBER_RESILIENCE_ARCHITECTURE.md` — one row per
concept: what it means for a deterministic, fixture-backed decision fabric, what
the tree has, what it deliberately does NOT do, and what is backlog. Several of the
answers are refusals, and that is the value of the exercise: a generic cloud
pattern applied to a fail-closed decision path can invert it. No cache in the
decision path, because a stale `allow` is the failure the five-minute idempotency
window was cut from twenty-four hours to prevent. No retry inside a decision,
because an honest `unknown` beats a slow answer while someone waits at a door. No
queue on ingestion, because a queued verdict arrives after the person has left.
The image is third-party and is not committed; it is described, and its author is
named. **No deployment-target claim is added in either direction** — the tree
speaks Microsoft Graph, Intune, Entra and ServiceNow because that is the estate it
reads, which says nothing about where it runs.

**Evidence.** The founder's statement as dictated (quoted above in full);
`docs/PURPOSE.md` read in full before editing; `CLAUDE.md` *"What this is"*;
`docs/WHY_THIS_EXISTS.md`; `docs/OPERATIONAL_TRUST_ORCHESTRATION.md` (retired, and
treated as retired); `docs/ECOSYSTEM_POSITIONING.md`; the grep audit and
`check:absence` runs recorded in `docs/agent/EVIDENCE.md`; DR-020 (PURPOSE
canonical), DR-034 (his inputs ARE the research), DR-035 (source-agnostic), DR-033
(Build / execution phase).

**Reversal.** The owner reverses any line of this by saying so — it is his
statement and his doctrine. Mechanically: if a cascade stage is built and shipped,
its row in `docs/PURPOSE.md`'s stage table moves from DESIGN INTENT to BUILT and
the matching backlog item closes; if a stage is refused on evidence, the row says
refused and names the reason, as backlog row 27b already does for a refusal. The
one line that does not move on appetite is (f)'s constraint: a worker-facing
SignalGrid notification surface reopens only if the embedded UX law itself is
reopened, which takes its own decision record.

**Confidence: high** on the record and the assertion table — every status is
anchored to a path and a line that was read, and the absences were probed rather
than assumed. **Medium** on the backlog shaping: six joins is the right count for
what the audit found, but the ORDER between them is a sequencing call nobody has
made yet, and the first one built should be the one a design partner asks for.

## DR-043 — The shared-device session puck is recorded as a customer-testable HARDWARE HYPOTHESIS, not a product: three functions kept separate, the puck is evidence and never the policy engine, the software half is built hardware-free, and no hardware moves until the discovery gates are met (owner-directed 2026-09-12)

**Question.** The owner shared a 25-page research document he produced,
*"Shared-Device Authentication Puck: Hardware and Form-Factor Concept"* — a
removable, worker-carried cryptographic token that docks into a receiver on a
shared device, so that docking opens a session and removal suspends it — with the
words *"I'm going to blow your mind with this."* DR-039 sets the bar (anything with
a part that can aid building the company is taken; overlap is recorded, never
refused) and DR-020 sets the order (a new hardware surface gets a decision record
before work begins). What does the tree adopt, in what form, what already existed,
and what does the repository refuse to claim? No record numbered DR-041 appears in
this file at the time of writing (grep, 2026-09-12); this record follows DR-042.

**The document, in one paragraph.** Its own recommendation is *not* "build the
hardware product". It is: preserve the concept as a customer-testable hardware
hypothesis; build only a low-cost bench prototype — an off-the-shelf certified FIDO
key inside a 3D-printed puck with a mechanical receiver — once discovery produces
repeated REQUIREMENT evidence or concrete COMMITMENT; and never begin with custom
silicon or a custom authenticator. It separates three functions (identity
authentication, session/custody binding, ongoing presence), places the puck as a
source of evidence under an unchanged division of authority (IdP, UEM, PACS,
SignalGrid), and ends on the one unvalidated question: whether healthcare mobility
teams need the physical credential to become the "key in the ignition" for a
shared-device session strongly enough to change workflow, deploy receivers,
provision credentials, support replacements and pay for it. The substance, in this
repository's own words and with every vendor fact attributed to the document, is
`docs/SESSION_PUCK_HARDWARE_HYPOTHESIS.md`. The document itself is owner-held and not
committed; custody, dock and reader signal families remain deferred in the launch
profile, a design target and not a shipped surface.

**Call.**

1. **The three-function split is doctrine for every session-gating surface.**
   Identity authentication (which worker), session/custody binding (that this worker
   intentionally attached their credential to this device) and ongoing presence (when
   removal, distance, inactivity or a posture change suspends) are three functions
   proven by different evidence, owned by different systems, and failing in different
   ways. A dock event is custody intent and never identity; a radio "nearby" is never
   custody; a radio "gone" never by itself ends a session while the credential is
   physically seated. The tree already models each function separately — the
   passkey-assurance grade (`docs/PASSKEY_ASSURANCE.md:184`), the `badge_binding`
   dimension (`lib/signalgrid-core/src/dock.ts:51`,
   `docs/CREDENTIAL_READER_SIGNAL_MODEL.md:9`), zone-level presence in `rtls-custody`
   (`lib/integrations/src/integrations/rtls-custody/types.ts:10`) — all deferred
   design targets; what it never stated is that they must not be conflated. Now it
   does.
2. **The puck, and any dock or receiver, is a SOURCE OF EVIDENCE — never the policy
   engine.** SignalGrid correlates; the IdP (Entra or equivalent) owns identity, FIDO
   registration and authentication-strength policy; the UEM (Intune or equivalent)
   owns posture as an *independent* input the puck cannot substitute for; the PACS
   (HID or equivalent) owns the physical-credential lifecycle where a badge is
   reused. This is the stance `docs/HARDWARE_PARTNER_MATRIX.md:27` and
   `docs/DOCKBRIDGE_STRATEGY.md:31` already take for every hardware category; the
   puck inherits it and adds nothing above it. A puck registers through the
   organization's existing identity plane, never a SignalGrid key database.
3. **The software half is built now, hardware-free.** Five backlog items in
   `docs/BUILD_BACKLOG.md` (*The session puck's software half*), each fail-closed
   and deterministic by construction: (a) a fixture-backed dock/attach signal domain
   — `attached` / `removed` / `unknown` — as a connector-style input with its own
   proof, where `unknown` is at least `step_up` and never a grant — a stricter bar
   than the sibling dimensions, which pin `badgeBinding: "unknown"` and
   `dockState: "unknown"` to `allow` under the day-one-quiet pattern
   (`lib/signalgrid-core/src/seed.ts:480`, `:484`); the divergence is deliberate and
   stated on the hypothesis page, because for a puck-gated session the attach event
   is the custody-intent evidence itself; (b) a
   removal-to-suspend rule in the post-decision cascade, joining the six cascade
   items DR-042 opened rather than duplicating them; (c) the puck lifecycle's audit
   event names in the Decision Envelope's ledger vocabulary; (d) a simulator scenario
   *dock → session → undock → re-dock within N seconds* carrying the document's
   policy-matrix rows, including "radio says gone, puck seated → do not assume gone"
   and "legacy read for a strong-enrolled worker → deny"; (e) the hardware gate
   itself — a hardware-specific tally column in `docs/agent/DISCOVERY_LOG.md` that the
   go/no-go table reads from. If (a) adds a signal kind, a connector directory or an
   API path, it is classified **deferred** in `scripts/launch-profile.mjs` in the same
   change under this record's authority, so the profile's silent-omission arm never
   fires and no status changes without a record (DR-005). Nothing in (a)–(e) is a
   shipped-capability claim.
4. **No bench prototype, purchase, or custom hardware work begins until the
   discovery gates in the document are met** — and they are the thresholds already
   pre-registered in `docs/agent/DISCOVERY_LOG.md:121`–`124`, applied to hardware, not
   a new mechanism: **≥ 4 of 15** conversations independently repeating a requirement
   that maps to faster or stronger physical session authentication or custody binding
   → authorize a bench prototype (family A: off-the-shelf FIDO key, printed puck,
   mechanical receiver); **≥ 3 concrete COMMITMENTS** including willingness to scope
   and test the workflow → authorize a design-partner MVP with off-the-shelf FIDO/NFC
   hardware and 3D-printed mechanics; **≥ 5 PROBLEM with COMMITMENT = 0** → no-go on
   productization. Development order when it does move: mechanical → NFC/FIDO → BLE
   only if needed → UWB only if proven necessary. The tally today reads *0 of 15
   conversations, 0 commitments* (`docs/agent/DISCOVERY_LOG.md:159`), so every
   hardware row is closed. Under DR-036 these gates sit beside the readiness figure
   that gates outreach; neither substitutes for the other. Dock and custody signals
   stay deferred throughout.
5. **The claims the repository will NOT make**, in any tense, about the puck, a
   receiver, the software or a pilot: HIPAA compliance, certification or approval
   (HIPAA certifies no badge technology; a human compliance review is required, not
   optional — `CLAUDE.md`); "hospital disinfectant compatible" or any
   cleaning-durability claim until the exact resin, markings, adhesive, antenna and
   ferrite stack, gasket and regimen are tested (the document's own do-not-claim
   line); "relay-proof", "clone-proof", or that any mitigation *prevents* an attack
   (each raises assurance or reduces risk — none is a guarantee); on-device
   enforcement (a puck or receiver locks, kiosks, restricts or wipes nothing; that is
   the OS and Fleet MDM on a supervised device — golden rule 4); that a dock attach
   identifies anyone; that any puck, receiver, reader dock, BLE or UWB hardware is
   built, tested, shipping, piloted, partnered or certified; any cost figure as a
   fact (the document's bands are estimates and are not reproduced).

**What already existed, recorded rather than refused (DR-039 rule 3).** The FIDO2
identity root, graded (`docs/PASSKEY_ASSURANCE.md:184`) and verified server-side
(`lib/webauthn/src/webauthn/verify.ts`, proof row `docs/PROOF_COVERAGE_AUDIT.md:21`, step-up row
`docs/AUTHENTICATION_AND_CREDENTIAL_ARCHITECTURE.md:56`);
a case-mounted FIDO2 token concept scoped to dual-control step-up
(`docs/HARDWARE_ELEVATED_ACCESS_TOKEN.md:13`); attach = session / removal = restrict /
forced removal = deny, built as `badge_binding`; the dock, custody and tamper fixture
schema (`docs/PHYSICAL_CUSTODY_SIGNAL_MODEL.md:20-22`) and the SmartDock's continuous
`present` / `removed` / `forced` read (`docs/SIGNALGRID_SMARTDOCK.md:44`); the
division of authority; the discovery thresholds. All deferred design targets, none
claimed as shipping. **Genuinely new:** the worker-carried token that moves between
phone, tablet and desktop receivers (`pnpm run check:absence "session puck"`
returned CORROBORATED across four probes on 2026-09-12, before the page existed);
the prototype ladder and "no custom silicon first" as written doctrine; the
lost-credential operating sequence (report lost → disable FIDO registration and
physical credential → invalidate session mappings → reissue with a new keypair); the
legacy-downgrade rule (a strong-enrolled worker is never authenticated on a legacy
125 kHz read by the same multi-technology reader); the privacy constraint that an
always-on presence token is an employee-tracking system unless retention is
purpose-limited; the cleaning, ergonomics and accessibility requirement set for a
carried token.

**Boundary.** Nothing here touches `lib/*`, `/v1`, a connector, a proof, the
decision path, `docs/PURPOSE.md`, the launch profile or the publication boundary
in this change; the backlog items that will touch `lib/*` are each one reviewable
PR with a proof, and item (a)'s launch-profile classification is the only profile
edit this record authorizes. Building and claiming remain different acts (DR-021
§2, DR-033 §4). Golden rules 1–4 apply unchanged: a puck integration that ever
reached `native/ios/EnterpriseShell` would go around `DecisionEngine.swift` and
`AppWorkflows.swift`, never through them.

**Disclosure note.** This tree is public. Recording the concept here discloses it.
The owner-gated *IP / disclosure posture* row in `docs/BUILD_BACKLOG.md` (the
provisional-patent and repository-visibility decision) was open before this record
and remains open; this record adds the document's substance and the tree's own
prior art, and no invention disclosure, drawings or claims — those wait on that
decision.

**Evidence.** An owner-shared research document (25 pages; owner-produced, reads
as a research-model report he commissioned — `docs/agent/RESOURCE_INTAKE.md:93`),
absorbed by a workflow of three Sonnet readers producing independent parallel
read-only maps of the tree, one main-model author who wrote this record from
those maps, and three Sonnet verifiers who each re-read every path:line
citation against the tree before publication; DR-020 (`docs/DECISION_RECORDS.md:1068` — hardware needs a record first),
DR-021 (`:1111` — building unfrozen, claiming unchanged), DR-033 (`:1913` — Build /
execution phase), DR-036 (`:2125` — the readiness figure), DR-039 (`:2298` — the
absorption bar), DR-042 (`:2578` — the cascade items this record's item (b) joins);
`docs/agent/DISCOVERY_LOG.md:112`–`159` (thresholds and tally); the gate outputs
recorded in `docs/agent/EVIDENCE.md` (2026-09-12); the intake row in
`docs/agent/RESOURCE_INTAKE.md`.

**Reversal.** The owner reverses any line of this by saying so — it is his research
and his call. Mechanically: to withdraw the hypothesis, delete
`docs/SESSION_PUCK_HARDWARE_HYPOTHESIS.md`, its three inbound links (`docs/INDEX.md`,
`docs/PHYSICAL_CUSTODY_SIGNAL_MODEL.md`, `docs/HARDWARE_PARTNER_MATRIX.md`), the five
backlog items and this record; the three-function doctrine then reverts to being
implied by the separate dimensions rather than stated. To *advance* it, a
discovery-gate row in item 4 must be met on the tally and quoted, and the bench
prototype then gets its own decision record (DR-020's rule applies again at the
hardware step, not only once); a prototype started on appetite rather than on a met
gate is a violation of this record, not a reversal of it. The do-not-claim list in
item 5 does not move on appetite either: a line leaves it only when the test or
review that would make the claim true is recorded in `docs/agent/EVIDENCE.md`.

## DR-044 — cactus-compute/needle is a NARROW, base-weights-only, offline extraction helper kept on the shelf, never on the decision path: its confidence is a learned score with the wrong failure polarity for golden rule 2, and no needle output may seed a fixture, rank evidence, feed a figure, or serve as an oracle (owner-directed 2026-09-12)

**Question.** The owner shared [cactus-compute/needle](https://github.com/cactus-compute/needle)
with *"Do everything please and also this will be really helpful so ingest this please."*
Needle is an on-device tool-calling + structured-extraction model with a learned
confidence head that escalates below a threshold — a shape that visibly resembles
SignalGrid's own allow/step_up/escalate ladder, and the low-memory on-device tool
that RUNS on this Mac where LightRAG (DR-041) did not. DR-039 sets the absorption
bar (a resource is taken if any part can aid building the company; the only
exclusions are licence, auto-execution, egress without consent, directory
collision), the tool-evaluation-by-use skill requires a measurement not a memo,
and golden rule 2 / DR-029 forbid ANY model on the decision path. What does the
tree adopt, in what form, and what is the boundary?

**Measured by use (isolated venv, python 3.12, `NEEDLE_TELEMETRY=0 DO_NOT_TRACK=1`,
installed from the LOCAL CLONE at `53df049c4a1a82fca1027b81f9ff21336dfb0861`, base
weights).** The engine is a single 14.2 MB native `libneedle.dylib` (the model is
compiled in; no separate weights file) fetched once from HuggingFace
`Cactus-Compute/needle2` and loaded in-process via ctypes. Warm inference footprint
is ~48 MB process RSS / 46-56 MB engine self-report (the README's "~28 MB constant"
understates it; the one-time cold download run measured ~129 MB and is not the
steady state). Output is deterministic PER FIXED SESSION STATE — identical across
separate processes and across `extract()` calls, which open and close a fresh engine
each call — but NOT a pure function of input: a reused `Needle` gives path-dependent
confidence unless `reset()` is called, so `extract()` is the safe entrypoint and
reusing one instance across documents is a footgun. Offline: warm-cache inference
makes ZERO HuggingFace calls (`_register_download` fires only when the dylib is
absent, not on every init) and runs under `HF_HUB_OFFLINE=1`; only the first-ever run
needs network. On extraction quality the confidence head is honest in the ONE
direction that matters and unreliable in the other: no high-confidence-wrong output
was produced (garbage → 0.0, wrong-domain → ~0.24), but a CORRECT SignalGrid
extraction landed at 0.38, so a threshold does NOT cleanly separate correct from
incorrect — the score gates "a call was produced", not "the call is right". Per
needle's own `doc/apis.md` the score is `min(calibrated head, decode likelihood)` — a
fail-closed gate, calibrated for the base model only — and `extract()` DISCARDS the
field entirely (returns `None` on refusal), so the gate is reachable only through
`complete()`/`run()`; finetuning DISABLES the head (forced to `None`), so the
"calibrated confidence" strength and the "finetune it for our tools" remedy are
mutually exclusive. The base model extracts terse/structured input correctly
un-finetuned (`Decision: ALLOW. Subject: worker-7. …` → correct) and fails only on
narrative prose (a 6-field access-decision narrative → empty, confidence 0.004).
The default `strict=True` raises `ExtractionValidationError` on a legitimately
grounded numeric (the README's own invoice `total=1200.0`): the native engine flags
it ungrounded and the Python wrapper promotes any non-date ungrounded field to a hard
raise, so `strict=False` is required for numeric fields.

**Surfaces found (paths in `docs/agent/RESOURCE_INTAKE.md`).** Egress: (1) anonymous
telemetry to a Supabase endpoint — DISABLED and verified in code, `track()` returns
before spawning its thread when `NEEDLE_TELEMETRY=0`/`DO_NOT_TRACK`/`CI` is set, and
plain `import needle` triggers none of it; (2) the one-time HF engine pull; (3) an
OpenRouter (deepseek) call in the `[train]`/`--generate` data-synthesis path; (4) a
HuggingFace UPLOAD in `build --upload` — (3) and (4) are consent-gated behind flags
and keys but are real and were not in the first pass. No `hf_hub_download` passes
`revision=`, and fetched artifacts are `pickle.load`ed, so "pinned 2.0.4" is a
FILENAME convention, not an integrity pin. The inference engine binary's LICENCE is
unverified — the repo's Apache-2.0 covers only the Python wrapper; the dylib is a
separate HF-hosted artifact. `.github/workflows/` carries a daily-cron PyPI publish
and a `v*`-tag GHCR publish that would auto-execute and collide with our tags if the
repo were ever vendored. There are NO Claude Code hooks.

**Call.**

1. **Adopted-by-reference as a NARROW offline extraction helper, base weights only,
   kept on the shelf — not a standing pipeline component.** If used at all: the
   installed pip package (never the repo vendored), telemetry disabled, engine cached,
   run by hand on TERSE/STRUCTURED text, and a human RE-KEYS the fields into the tree
   after checking them against the source. Never the `[train]`/`--generate`/`--upload`
   paths without explicit owner consent (external egress, CLAUDE.md "Ask before").

2. **THE BOUNDARY (golden rule 2, DR-029).** *needle's confidence is a
   45M-parameter neural net's learned probability about its own output; its
   determinism is incidental to the computation and never a license to admit it, and
   SignalGrid verdicts derive ONLY from fixture-backed, human-auditable signals — so
   no needle score, extraction, or synthetic sample may be cited by, seed a fixture
   for, rank evidence within, or serve as a test oracle to any gate, proof,
   doc-figure, /v1 decision, or lib/\* path.* The allow/step_up/escalate resemblance
   is architectural coincidence: SignalGrid gates on known signal STATE, needle on
   model self-doubt, and needle's score moves the WRONG way for golden rule 2 — it
   LOWERS on uncertainty, where the rule requires uncertainty to RAISE assurance. The
   four one-hop laundering paths are barred explicitly: (a) using `needle
   generate-data` to mint fixtures that back the core; (b) using its confidence to
   rank/prioritize evidence or as a proof assertion; (c) feeding any needle-derived
   number into a doc figure or `check-readiness-figure.mjs`, or pasting its JSON into
   the tree; (d) finetuning on SignalGrid tool schemas — the result is still a model
   and still barred.

3. **Nothing of needle is in the tree.** The clone and venv live in the session
   scratchpad only; this record and the `RESOURCE_INTAKE.md` row are the whole
   footprint. It is the low-memory on-device option LightRAG (DR-041) is not, but the
   two solve different problems (retrieval over a corpus vs. single-document
   extraction) and neither is on the decision path.

**Reversal.** The owner reverses by saying so; the reversal is two deletions — this record and the `RESOURCE_INTAKE.md` needle row — because nothing of needle is vendored, installed into a session, or referenced by any gate, proof, doc-figure or code path, by construction. Adopting it into any pipeline, or crossing the boundary in item 2 (needle output on the decision path, seeding a fixture, ranking evidence, feeding a figure, or a finetuned model), is a violation of this record, not a reversal of it, and needs its own decision record first.

## DR-045 — Three safety defaults recorded on 2026-09-06 rather than made: the fail-closed value of each is proposed here with its code site, nothing is changed in this branch, and the owner vetoes by saying so (cloud lane, 2026-09-12)

**Question.** Batch Y (2026-09-06, commit `5f0017c6`) closed its audit of the loose
docs with three calls it recorded as the owner's rather than making: "the custody
backstop blind to five custody axes (disclosed, pinned), NOT_COVERED credential
exposure resolving to monitor, a GAPS entry for connector families unwired in the
served core." The org self-evaluation of 2026-09-12 (`docs/agent/ORG_SELF_EVALUATION_2026-09-12.md:84`)
found them still waiting, and read `docs/OWNER_ACTIONS.md:145-152` the way the owner
wrote it on 2026-08-19: a reversible technical default is the team's to propose, and
what is asked of him is a veto, not a design. So: for each of the three, what is the
site, what is the value today, what is the fail-closed value under CLAUDE.md golden
rule 2 (an unknown or unreachable signal raises assurance, never lowers it), and what
does the owner have to say to stop it? (Custody is a deferred family here — not
shipping; nothing in this record changes what is claimed.)

**Proposal — three defaults, each fail-closed, none made here.** This record proposes;
the code at every site below is untouched in the branch that carries it. Each item is
made in its own PR, opened after this record is on the owner board, and only if the
owner has not said otherwise; a veto before the PR stops it, a veto after the PR
reverts it. Silence during the branch that wrote this is not consent — the PRs are
opened by the next session that reads the board, not by this one.

**1. The core backstop and the custody axes (a deferred family — not shipping).**
*Site.* `lib/signalgrid-core/src/evidence.ts:104-156`, `deriveCriticalSignalsPresent`
— the layer that holds when a custom rule set does not. Pinned at
`scripts/src/signalgrid-core-proof.ts:3116` (`BACKSTOP_FIELDS`, seven fields) and
`scripts/src/zero-trust-principles-proof.ts:476` (`DECLARED_AXES`, the same seven);
the boundary itself is asserted in the affirmative at `scripts/src/zero-trust-principles-proof.ts:245-259`.
*Current value.* The ladder disqualifies on `identityEnabled`, `deviceCompliance`,
`deviceManaged`, `deviceEncrypted`, `osSupported`, `postureFreshness` and
`dockEvidenceFreshness`. The custody fields of the same evidence record —
`custodyState`, `dockChargeState`, `batteryHealth`, `tamperState`, `dockState`,
`badgeBinding` (`lib/signalgrid-core/src/types.ts:486-532`; the 2026-09-06 note said
five, the record has six outside the ladder, `dockEvidenceFreshness` being the one
inside it) — are not in it, so with every custody field `unknown` a compliant device on
a critical workflow ALLOWS. The zero-trust proof records why that is deliberate
(`:207-218`): `unknown` is what every tenant without custody hardware reports, and a
blanket rule would step up every dockless fleet forever; a channel that EXISTS and
cannot vouch (`offline`, `faulted`, `sensor_unavailable`, `removed`) already removes
allow (`:221-238`). The gap is the quiet middle: a tenant that HAS a custody channel
whose feed stops arriving as `unknown` rather than as `offline` — for that tenant the
unknown lowers nothing, which golden rule 2 forbids. (Custody is a deferred family in
the launch profile: not shipping, built behind proofs. This item changes what the
proofs assert, not a customer's verdict today.)
*Proposed value.* The backstop gains the six custody fields CONDITIONALLY: a tenant
declares its custody channel once (`Tenant` in `lib/signalgrid-core/src/types.ts:41`
gains `custodyChannel: "none" | "dock" | "rtls"`, no default), and for a tenant that
declared a channel, `unknown` on any of the six disqualifies `criticalSignalsPresent`
exactly as an unknown compliance answer does today. A tenant that declares `none`
keeps the boundary the proof pins. An UNDECLARED tenant is treated as declared — the
raising answer — so the seeded demo tenants declare `none` in the fixture and nothing
else moves. Custody stays a deferred family throughout: this moves what the proofs
assert, not a claim. Fail-closed because the one unknown that existed here (does this fleet have
a channel?) stops being resolved in the loosening direction. Moves in the same commit:
`BACKSTOP_FIELDS`, `DECLARED_AXES`, and the BOUNDARY assertion (split into "declared
none → allow" and "declared dock, all unknown → step_up").
*Veto.* The owner says so; the boundary stays as pinned today and this item is marked
VETOED here with the date.

**2. `NOT_COVERED` resolving to `monitor`.**
*Site.* `lib/integrations/src/integrations/credential-exposure/evaluate.ts:81` — the
one the 2026-09-06 note named — and the identical line in four siblings:
`lib/integrations/src/integrations/identity-risk/evaluate.ts:77`,
`lib/integrations/src/integrations/data-protection/evaluate.ts:80`,
`lib/integrations/src/integrations/peripheral-control/evaluate.ts:82`,
`lib/integrations/src/integrations/challenge-capability/evaluate.ts:74`.
*Current value.* `posture: "unknown", reasonCode: "NOT_COVERED", recommendedAction: "monitor"`
— a device (or principal) no scanner, IdP risk feed, DLP feed or peripheral-control
policy covers is graded a blind spot to investigate. `monitor` sits one rung above
`none` on the family's own ladder (`lib/integrations/src/integrations/credential-exposure/evaluate.ts:23-28`:
none < monitor < step_up < alert < restrict < escalate) and changes nothing the
holder meets. Pinned at `scripts/src/credential-exposure-proof.ts:91` (posture and
reason only) and `scripts/src/challenge-capability-proof.ts:162` (which pins `monitor`).
*Proposed value.* `step_up` — the answer the rest of the catalogue already gives the
same condition: `lib/integrations/src/integrations/sse-egress/evaluate.ts:76`,
`lib/integrations/src/integrations/macos-posture/evaluate.ts:90`,
`lib/integrations/src/integrations/pacs-access/evaluate.ts:137`, and custody-beacon
(itself a deferred family, not shipping; `scripts/src/custody-beacon-proof.ts:91`: "covered=false → step_up, never a
confirmation"). Fail-closed because "we have no coverage of this device" is exactly the
unknown golden rule 2 says must raise, and `monitor` does not raise. Two pins and one
doc move with it (`challenge-capability-proof.ts:162`, `docs/CREDENTIAL_EXPOSURE_SIGNAL.md:60`;
`credential-exposure-proof.ts:91` needs an action assertion added, since today it has
none). Scope, stated plainly: these five are library surfaces the served `/v1` core does
not import (`docs/DEPLOYMENT.md:97`, measured 2026-09-06), so the change alters what
the proofs and any future wiring assert, not a verdict a customer meets today. The
compounding row — an UNREPORTED collection grading `trusted` / `clean` (the
"unreported collection → verdict" table in `docs/BUILD_BACKLOG.md`, owner-gated on an
"observed" distinction) — is a different defect and stays where it is.
*Veto.* The owner says so; `monitor` stays and this item is marked VETOED with the date.

**3. A `GAPS` entry for the connector families the served core does not consume.**
*Site.* `scripts/launch-profile.mjs:692`, the `GAPS` array — four entries today, and the
only one on `surface: "connector-families"` (`:695`) is the Graph transport default.
An owner-merged file (worker rule; `scripts/check-owner-gated-surfaces.mjs` classifies
it SAFETY_MACHINERY), so the entry is written out here and not applied.
*Current value.* No declared gap says what `docs/DEPLOYMENT.md:97` measures: every
connector family under `lib/integrations` is exercised by its proof and imported by
nothing under `artifacts/api-server/src` (`grep -rn "@workspace/integrations" artifacts/api-server/src --include=*.ts`
→ no output), so a family "built" is not a family the `/v1` verdict reads. The launch
profile is what `scripts/check-launch-claims.mjs` and the readiness figure read; a gap
that is true in a deployment doc and absent from the profile is a claim by omission.
*Proposed value.* Add to `GAPS`:
`id: "connector-families-unwired-in-served-core"`, `surface: "connector-families"`,
`whatIsMissing: "The served /v1 decision path reads no connector family: artifacts/api-server/src imports nothing from @workspace/integrations, so every family's evidence reaches a verdict only through its proof and the simulator. A family's proof being green is not that family deciding for a customer."`,
`closedWhen: [{ dir: "artifacts/api-server/src", anyFileContainsAll: ['"@workspace/integrations"'] }]`
— the same self-closing shape the four existing entries use, so the entry deletes
itself (the build fails until it is removed) the day the served core imports the
package. Fail-closed because until then the profile, and everything that reads it,
counts the wired surface as the shipped one instead of letting the library surface
stand in for it.
*Veto.* The owner says so, or merges a different wording; the profile is his file.

**Already closed, so not proposed twice.** Two neighbours the 2026-09-12 evaluation
listed beside these are done in the tree: the `vuln-scan` empty-set default is now
derived (`options.scanned ?? findings.length > 0`; the BUILD_BACKLOG entry is ticked)
and the eleven paginating connectors throw `incomplete_read` at the page cap
(`KNOWN_SILENT` empty). Both are cited here so nobody re-opens them as owner calls.

**Evidence.** Each site above read in full on this branch before citation; the
2026-09-06 wording recovered from `git show 5f0017c6 -- docs/agent/LOOP.md`; the
proof pins located by running `grep -rn "NOT_COVERED" scripts/src/*.ts` and
`grep -n BACKSTOP_FIELDS scripts/src/signalgrid-core-proof.ts`; the served-core
measurement re-run 2026-09-12 (`grep -rln "@workspace/integrations" artifacts/api-server/src`
→ nothing). Golden rule 2 as written in `CLAUDE.md`; the delegation rule as written in
`docs/OWNER_ACTIONS.md:145-152` and this file's preamble.

**Reversal.** The owner vetoes any item by saying so — one line, in chat or on the
board — before or after its PR; before, the PR is not opened; after, the PR is
reverted and the pins go back to what they assert today. The item is then marked
VETOED here with the date and the reason he gave, and stays on the record so the
next audit does not re-propose it. Nothing in this record changes what may be
CLAIMED (DR-021 §2): each of the three is a library or governance surface, and the
launch-claims gate governs the prose either way.

## DR-047 — Usage-limit fallback and token-smart model routing for the coordinating lane and its subagents (owner-directed 2026-09-12)

**Context.** On 2026-09-12 a cloud-lane session ran on Fable 5.1 — the creative-writing tier (`.claude/commands/fable.md`), already a mismatch for engineering orchestration. Background subagents were spawned without an explicit `model:`, so each inherited the coordinator's model. When the coordinator hit "You've reached your Fable limit," the same quota that stopped it started returning 429 on every inherited subagent call — including work with no creative content and no reason to be blocked. Nothing detected the usage-limit signal and re-issued the turn on a capable model; a human switched the session to Opus after roughly an hour, during which the cloud lane went dark. (The exact timestamps and the identities of the killed subagents are not in the tree; whoever amends this record should attach the transcript evidence the way every other DR cites concrete output.) The repo already proves the safe pattern is normal: all 13 `.claude/agents/*.md` roles pin an explicit tier (`architect`/`planner`/`fail-closed-auditor`/`gate-and-proof-engineer`/`verdict-core-reader`/`agent-platform-steward` on opus; `code-reviewer`/`security-reviewer`/`e2e-runner`/`refactor-cleaner`/`tdd-guide`/`build-error-resolver` on sonnet; `doc-updater` on haiku), `docs/agent/BRAIN_CYCLE_DESIGN.md` assigns opus/sonnet lenses per review subagent, and `docs/agent/agent-tiers.json` derives tier from that frontmatter rather than trusting prose. The hole is the ad-hoc / background spawn path, which has no frontmatter to declare a tier against and no gate to catch its absence — so inheritance of a possibly-limited model stays possible exactly there.

**The question this settles.** Given what the coordinating agent can and cannot control, what routing and fallback doctrine keeps a model usage-limit from ever again stalling the lane, and routes subagents token-smart?

**The directive (owner, in his own words, 2026-09-12).** "no matter the model I'm currently running the fallback is ultracode and use Opus or whichever other model makes most sense for smarter token usage." ("Ultracode" is the owner's term for running at maximum capability; the model-family reference carries no id by that name, so the concrete model that satisfies it here is Opus.)

**What the coordinating agent controls, and what it does not — stated first, because a rule aimed at the wrong actor is a fait accompli, the failure the DR format exists to prevent.**
- The AGENT controls: the model tier of every subagent it spawns; never letting a spawn inherit the coordinator's model; never over-spawning onto the model that is already limited; and treating a usage-limit / 429 as a fallback-and-continue-and-log event rather than a silent death.
- The OWNER / CLI controls: whether the *coordinating* session auto-switches its own primary model when that model hits its usage limit. A running session cannot re-point its own brain mid-turn — only the client-side primary-model auto-fallback setting can. This record cannot gate that behavior; it names the one owner action instead (rule 6).

**Decision.**
1. **Explicit tier per spawn; never inherit.** Every subagent or background dispatch sets its model on the spawn's own `model:` field (the tool argument beside the prompt), never only in the brief prose — a tier named in the brief does NOT select the runtime model, so a brief-only spawn still inherits the coordinator's. A spawn that omits the `model:` field is under-specified and must not run — the same bar the orchestrator applies to a worker with no falsifying check. Registered `.claude/agents/*.md` roles set it by frontmatter; ad-hoc and background spawns set the `model:` argument directly.
2. **Token-smart tiering, concrete (cheapest tier that can do the stage).** Bulk, high-volume, fully-recheckable mechanical work — log/output scanning, reads for mapping, doc and codemap regeneration, simple reformatting — runs on **Haiku 4.5**. Reading/mapping that feeds a decision, mechanical edits, implementation, test-writing, refactors, and adversarial verification run on **Sonnet 5** (three cheap verifiers with distinct lenses beat one expensive one). Authorship and judgment where a wrong call is expensive to unwind — decision records, doctrine, design/architecture, gate-and-proof design, fail-closed auditing, decision-core reading, reconciling two lanes' edits — run on **Opus** (5 / 4.8). **Fable / Mythos** are the creative tier and are never assigned to an engineering or review spawn.
3. **Fail-closed on an unavailable tier.** If an assigned tier is unavailable or unknown, the work resolves UP to Opus, never down to the model that is already limited. This mirrors golden rule 2 and DR-044's own words: unknown tightens, never loosens.
4. **Contain a tier's exhaustion; be honest where it cannot be contained.** No spawn inherits the coordinator's model. Routing the bulk of work to Haiku/Sonnet keeps those workers off the coordinator's Opus quota, so exhausting one tier does not cascade into the others — the mechanism that turned one Fable limit into a lane-wide 429 storm. The exception, stated plainly: an Opus judgment worker shares an Opus coordinator's quota (naming the tier does not create a separate bucket), so Opus-worker spawns are kept few, and when the Opus tier itself is exhausted, judgment work WAITS for the reset (fail-closed, rule 3) rather than downgrading to a weaker model.
5. **A usage limit is an event, not an ending.** A subagent killed by a 429 is recorded as a still-open, pending unit of work and continued on the fallback tier — never silently absorbed. This extends the existing "pending is reported on every run and never counts green" discipline (`check-sim-requests.mjs`) from cross-machine sim requests to an in-session spawn that died mid-task.
6. **The one owner action (rule 3 for the coordinator's own model).** The owner sets the CLI's primary-model auto-fallback to Opus, so that when the current coordinating model hits its usage limit the session continues on Opus at full agentic capability instead of going dark. The agent cannot perform this switch on itself; naming it here is the record's honest boundary.
7. **The decision-path boundary is untouched.** This record governs which *Claude* model powers a coordinating session and its subagents — a different axis from DR-029's gateway boundary and the model-tap boundary, which keep every model, Claude or otherwise, out of the deterministic decision path. Neither is relaxed. DR-029's boundary is a RUNTIME one — product code must not call, import, or depend on the AI gateway — and it does NOT bar an engineering or review agent from READING `lib/*` or a proof; rule 2 deliberately assigns an Opus agent to read the decision core (`.claude/agents/verdict-core-reader.md`). No model is added to the runtime decision path.

**Consequences.** Routing becomes cheaper and a single tier's exhaustion is contained to that tier. The lane no longer depends on a human noticing silence: the coordinator falls back (owner setting, rule 6) and stalled spawns survive as pending (rule 5). A follow-up may add a gate over the ad-hoc spawn path, owned by `gate-and-proof-engineer`, in the shape of `check-agent-roster.mjs` — deriving-and-gating the declared tier rather than trusting convention; until it exists, rules 1–5 are operating doctrine backed by review, not yet by a script, and this record says so honestly. Numbering note: DR-044 and DR-045 currently live only on open branches and DR-046 is unclaimed; this record takes DR-047 to avoid a collision as those land, and must be renumbered if they merge in a different order.

**What does not change.** Claim discipline (DR-021 §2, DR-033 item 4): this is internal build-lane doctrine, never a buyer-facing claim. The verdict enum, the determinism invariant, and the Decision Envelope are untouched. DR-029 and the (unmerged) DR-044 boundary gate stand as written.

**Reversal / amendment.** The owner reverses by saying so; amend the numbered rules and the SKILL section ("Which model runs a stage") together and keep the record and its history. A tier assignment may be re-mapped, or the ad-hoc-spawn gate added, by a later record that names what changed and why.

## DR-048 — fast-check is adopted as property-based testing INSIDE the proof suite: dev-only, seeded/deterministic, invariants proven over generated inputs — the first intake from the GitHub resource scanner (owner-directed 2026-09-12)

**Question.** The owner directed that the strongest fits from the new GitHub
resource scanner (`pnpm run scan:resources`) be intaken and wired into the org's
machinery so the lanes are freed to build what tools cannot — *"add it to the
brain and allow for more time of others in the organization."* The first pick is
[dubzzz/fast-check](https://github.com/dubzzz/fast-check) (MIT, 5.1k★): a pure
property-based testing library, no MCP, no hooks, no egress, no session-config.
What is adopted, where does it land, and what keeps it from becoming a way green
is certified dishonestly?

**Measured by use.** Installed `fast-check@^4.10.0` as a devDependency of the
`@workspace/scripts` workspace only (lockfile regenerated clean, no darwin drift).
Extended the existing gating proof `proof:reliability` with three properties, each
run over 500 GENERATED windows with a fixed seed (4321): (a) worst-status-wins —
`computeReliability(...).overall` equals the max-rank of its SLO statuses; (b)
golden rule 2 as a property — appending a failed-open record never LOWERS the
overall status rank; (c) purity — the same window computes an identical report.
Result: 33/33 checks pass (was 30). Falsifiability confirmed independently: a
deliberately false property throws and is caught, a true one passes — the
properties are real gates, not vacuous. Deterministic: fast-check uses its own
seeded PRNG, not `Math.random`, so the gate is reproducible run to run.

**Call.**

1. **Adopted as a dev/test-only property-testing capability INSIDE the proof
   suite.** It is a devDependency of `@workspace/scripts`; it never enters `lib/*`,
   `/v1`, connectors, shipped code, or a decision path. Property generators MUST be
   seeded so every gate stays deterministic — an unseeded generator in a gate would
   reintroduce the `Math.random` non-determinism golden rule 2 forbids.

2. **This record exists because fast-check changes HOW GREEN IS CERTIFIED**
   (intake rule 3, `docs/agent/RESOURCE_INTAKE.md` — the shape DR-029 and DR-031
   also took): the proof now asserts invariants over generated inputs, not only
   fixtures. That is the value — an invariant proven for ALL shapes of input, not
   the handful we thought to write down — and it is why it is gated behind a DR.

3. **What it offloads.** Property tests can now be added to any pure proof, so the
   org stops hand-enumerating edge cases a generator finds in seconds. This is the
   first intake from the scanner; the next candidates (an MCP build helper for the
   Mac, an MCP/agent security scanner to automate the intake security review) each
   get their own measured pass and, where they change how green is certified, their
   own record.

**Reversal.** The owner reverses by saying so; the reversal is three edits —
remove `fast-check` from `scripts/package.json`, delete the property section
(section 6) from `scripts/src/reliability-proof.ts`, and regenerate the lockfile —
because nothing else depends on it, by construction. Putting fast-check output on
a decision path, or an unseeded generator into any gate, is a violation of this
record, not a reversal of it.

## DR-049 — The agent collection as repeatable passes: `/review-pass`, `/refactor-pass`, `/build-fix` (owner-directed 2026-09-13)

**Context.** The owner re-shared [affaan-m/ECC](https://github.com/affaan-m/ecc) (already absorbed 2026-08-30, installed on demand via `pnpm run ecc:install`) with a sharpened directive, in his own words: *"The agent collection is the key idea here — turning repeatable review, refactor, and build-fix tasks into a workflow is more useful than treating Claude Code like a single prompt box. This should be applied to everything so far plus add this and help utilize this."* Held against the tree first (DR-021 §4, DR-024 review-stack): the repo already HAS the agents ECC names — `.claude/agents/` carries `code-reviewer`, `refactor-cleaner`, `build-error-resolver`, plus the first-party `signalgrid-reviewer` skill, `fail-closed-auditor`, `gate-and-proof-engineer`, and `verdict-core-reader` — and the generic built-ins `/code-review`, `/simplify`, `/security-review`. What it did NOT have was any repeatable *pass* that runs the right agents together and requires this repo's own gates green. The agents were invoked ad hoc, one prompt at a time — exactly the "single prompt box" the owner is calling out. ECC's own quick-reference shows the shape to adopt: `/code-review`, `/review-pr`, `/build-fix`, `/santa-loop`, `/orch-*` are each a named pass, not a lone agent.

**The question this settles.** How to turn the existing agent collection into repeatable, SignalGrid-mapped passes for the three tasks the owner named, without duplicating what already ships and without pulling in ECC's whole surface before a need names it.

**Decision.**
1. **Three passes, each a thin orchestrator of EXISTING agents wired to this repo's gates** — new command files under `.claude/commands/`, each carrying its own failure mode per the `COMMANDS.md` convention:
   - `/review-pass` — ponytail-review FIRST (DR-024's minimalism lens on every diff), then a parallel panel of the two always-on vetoes **fail-closed-auditor + security-reviewer** plus **code-reviewer** (adding verdict-core-reader when a decision path moves). **gate-and-proof-engineer runs AFTER the panel in its own isolated worktree** — it plants defects, so it is never in the shared-checkout parallel panel — and **signalgrid-reviewer is LOADED AS A SKILL** for its discipline, not dispatched as a parallel agent. Every dispatched agent stays inside its agent-tiers.json writeScope and uses the local tool corrections recorded there. Findings adversarially verified, then `preflight` + `verify:breadth` green (and `test:api` N/N if the API moved). It is the local mirror of what CI and the Codex reviewer do.
   - `/refactor-pass` — refactor-cleaner (scoped to `lib/`, reachability proven with the repo's `typecheck` + `check-package-reachability.mjs` + `git grep`, never `npx knip/depcheck/ts-prune`) + ponytail (ultra), golden rules enforced (no behavior edit to DecisionEngine.swift/AppWorkflows.swift; no Date.now()/Math.random()/I/O in a decision path; every gating switch keeps its default), behavior proven unchanged by `typecheck` + `review:invariants` + `preflight` + `verify:breadth`, one runnable check left behind.
   - `/build-fix` — reproduce the failing check from output, then route the minimal-diff fix to the agent that OWNS the failing surface (`artifacts/` → build-error-resolver; `scripts/src/e2e/` → e2e-runner; the rest of `scripts/` or a gate/proof → gate-and-proof-engineer; a decision path or DecisionEngine.swift/AppWorkflows.swift → STOP and escalate), each following its agent-tiers.json tool corrections; prove it green by re-running the SAME check; never a gate bypass.
2. **A router, `.claude/WORKFLOWS.md`**, names the standard passes, when to run each, the DR-047 model tiering they use, and what is deliberately deferred. It is the "used the same way every time" that turns a collection into workflows.
3. **Reuse, do not duplicate.** The generic `/code-review`, `/simplify`, `/security-review` built-ins stand; the passes are the SignalGrid-specific version that also runs the repo's own agents and REQUIRES its gates. The steward and merge cycles are already workflows (Routines); the loop rituals are `/loop-start` / `/loop-end`.
4. **Defer the rest of ECC until a need names it (YAGNI).** Per-language review passes, the adversarial dual-model convergence loop (`/santa-loop`), and the end-to-end orchestrated feature/defect workflows (`/orch-*`) are NOT wired into the repo's command set. ECC is installed on demand if one is wanted. Adding one is a later `agent-platform-steward` change with its own record.
5. **Ownership and gate-safety.** This is `agent-platform-steward`'s surface. The plugin manifest (DR-030) references `commands` as a directory, so new command files need no manifest edit; the content is generic build tooling (no product/tenant/customer/PHI/launch claim), taking the `.claude` `tooling` class under the publication boundary. `COMMANDS.md`'s count was corrected in the same change (truth doctrine — a stale count is a false statement).

**Consequences.** Review, refactor and build-fix become one repeatable invocation each, wired to the gates that actually certify green here, instead of a remembered sequence of agent prompts. The passes are thin — they add no new logic, only composition — so they cannot drift from the agents or gates they name without those failing first. No new gate is added yet; a follow-up owned by `gate-and-proof-engineer` could assert each pass names only agents that exist (the same shape as the DR-047 ad-hoc-spawn gate), but until it exists these passes are operating doctrine backed by review, and this record says so honestly.

**What does not change.** Claim discipline (DR-021 §2, DR-033 item 4): this is internal build-lane tooling, never a buyer-facing claim. The verdict enum, the determinism invariant, the Decision Envelope, DR-029's runtime decision-path boundary, and DR-024's review-stack order (ponytail on top, then ECC, then the correctness/fail-closed scans) are untouched — these passes are how the stack is invoked, not a change to it.

**Reversal / amendment.** The owner reverses by saying so; delete the three command files and `WORKFLOWS.md` and revert the `COMMANDS.md` count (fully reversible, no code depends on them). Amend a pass by editing its command file through `agent-platform-steward` and noting what changed here.

## DR-050 — The Mac runs the local resources as an always-on live brain that works with the cloud; the cloud is the final review board (owner-directed 2026-09-13)

**Context.** The owner directed, in his own words on 2026-09-13, that *"the Mac runs all
local resources fully as an always-on live brain that works with the cloud; the cloud is
the final review board."* This is the operating shape of two decisions already on the
books — the Mac was made the primary lab on 2026-08-23 (operate local-first, install what
is needed to build), and DR-037 moved the merge button off the owner and onto the cloud
lane for green product PRs — plus DR-032's cloud-fired brain cycle that auto-OPENS and
never auto-merges. Four resources were assessed by use against this directive: NVIDIA-NeMo
Switchyard, Firecrawl, OmniRoute, and LightRAG. One of the owner's premises inside the
directive — *"use Switchyard fully on the Mac"* — is corrected here on the evidence, not
confirmed. The lane wrote this record; the owner decided the doctrine.

**The question this settles.** What "Mac = always-on live brain, cloud = final review
board" means concretely — which resource lives where, on-demand or resident; what the ONE
model-routing story is; what minimal always-on slice is buildable now versus owner-gated;
and the boundary that keeps all of it out of the product.

### 1. The doctrine, in the owner's terms

**The Mac is the lab and the live brain.** It uses the local resources — runs what
genuinely runs and helps here, resident when it is cheap, on-demand when it is not — and
it never goes dark: a resident 5-minute pulse (`lane-tick`) pulls mainline, runs the
verification work the cloud lane queued, mints evidence, opens PRs, and heartbeats without
a Claude session attached. The Mac PROPOSES, BUILDS, and OPENS.

**The cloud is the final review board.** Per DR-037 the cloud lane REVIEWS and MERGES green
product PRs — the owner is no longer the merge button. The brain cycle (DR-032) fires on
the cloud, asserts brain-parity at STEP 0, fans its lens panel, and auto-OPENS the winner
as a DRAFT — never auto-merges (`autoMergeGreenSwitch:false`). SAFETY_MACHINERY and
OWNER_RESERVED surfaces stay owner-gated in both lanes, and the brain cycle's own machinery
IS SAFETY_MACHINERY, so it can never self-merge its own improvements.

**"Full local resource utilization" is not "resident-load everything."** It means run every
local resource that earns its place, on the cheapest footprint that delivers its value.
The build/verify lane PREEMPTS the brain lane: nothing holding GB-scale model weights runs
`KeepAlive true`, and every brain service must be unloadable. The Mac has 17 GB and is
measured tight live (~322 MB free, ~4.5 GB compressed, active swap), and a resident local
generative model has already broken it — qwen3:8b's 5.3 GB residency made a session kill
its own background jobs (RESOURCE_INTAKE 2026-09-12). "Runs fully" is a hardware fact;
"has full value here" is a separate test, and Switchyard passes the first and fails the
second.

### 2. Placement table

| Resource | Runs on Mac | Keyless | Placement | On-demand / always-on | One-line reason |
| --- | --- | --- | --- | --- | --- |
| **Switchyard** (NVIDIA-NeMo; PR #713 docs-only, unmerged; no DR) | Yes, fully (no GPU/keys: `dependencies=[]`, ordinary Rust) | Partial (schema supports a keyless target; no example demonstrates it) | Cloud review board (PR #713, adopt-by-reference) | n/a — reference only | Runs fully on the Mac, but its two jobs are already covered (OmniRoute = gateway, DR-047 = Claude-tier); the Mac's by-use caveats (host-free component is upstream demo-only, no host gateway present, `efficient_first` fails DOWN vs DR-047's fail-UP) are posted to #713 for the review board to settle. |
| **Firecrawl** (DR-022) | Yes, fully (pinned MCP client) | Partial (keyless Search/Scrape/Parse; account tools need a key) | Both (per-machine, Mac is the usual venue) | On-demand | Report-only research/`check:absence` capability registered per machine at cycle STEP 0; not a process in the always-on tick, recurring watches run on Firecrawl's servers. |
| **OmniRoute** (DR-029) | Yes (thin Node/Docker proxy, no weights) | Partial (~52 keyless providers; the rest need owner keys) | Both; Mac if the owner self-hosts | Always-on IF adopted (near-zero idle) | The multi-provider gateway for the lanes' raw model calls; resident is cheap because it holds no weights, but self-hosting + keys is owner infrastructure, not a repo edit. |
| **LightRAG** (DR-041 naive / DR-038, DR-026) | Naive: yes. Graph: blocked (needs a local chat model; qwen3:8b timed out 5/5) | Naive: yes (0 LLM calls). Graph: no | Mac | On-demand (naive); graph parked dormant | Key-free naive retrieval is 0 LLM calls / ~65 MB fastembed / ~34 MB store — always-AVAILABLE without being always-resident; graph mode is a rare extraction cost, not always-on infra. |

**Switchyard premise, corrected plainly.** The owner's *"use Switchyard fully on the Mac"*
rests on a GPU/keys asymmetry that does not exist: Switchyard is not GPU-gated
(`dependencies=[]`, a maturin Rust wheel, `OS Independent`; the one PyTorch path,
`prefill_router`, is optional, off by default, and explicitly valid on `cpu`), and it is
architecturally keyless-capable (`api_key_env` is optional, *"omit to send no
authentication"*). So there is no "Mac gets it fully, cloud gets some of its value" to
correct in its favor. The real correction is the other direction: **running fully is not a
reason to adopt.** Its own maintainers rate `switchyard-server` — the only piece deployable
without a host gateway — *"Demo… Not for production,"* inside a `Development Status :: 3 -
Alpha`, pre-1.0 repo whose README warns *"routing behavior can change between releases."*
The org runs neither host gateway it supports (NeMo Relay, LiteLLM); it runs OmniRoute,
which is not a documented Switchyard host. And its flagship value — LLM-judged
efficient-vs-capable routing — is exactly what DR-047 already does by hand and what
OmniRoute already fills as a gateway. Building an always-on daemon out of a demo-only
component to route traffic that does not exist is the wrong foundation. **Disposition: the cloud lane owns it as review board.** Its PR #713 adopts Switchyard
documentation-first by reference — a documented candidate above OmniRoute/LM Studio, never in
the decision path. The Mac's by-use evaluation (the demo-only standalone rating, the absent
host gateway, the `efficient_first`↔DR-047 collision, keyless-capable-but-undemonstrated) is
posted to #713 as review input. This record does NOT settle Switchyard's adoption strength;
the cloud does, on #713, with the Mac's evidence in hand — which is exactly what "the cloud
is the final review board" means for a contested resource.

### 3. The one routing story — two axes, not three routers

There is a single model-routing model, and the three names sit on two different axes; they
collide only if Switchyard is allowed to scope-creep.

- **Axis A — which *Claude* model runs an agentic stage (the primary).** Owned entirely by
  **DR-047**, expressed through the Claude Code harness's own `model:` field on every spawn
  (Opus / Sonnet / Haiku by cost-to-unwind; Fable/Mythos never on engineering work;
  unknown resolves UP to Opus). No HTTP gateway is involved — this decision is made inside
  the CLI before any call a proxy could intercept. This is the primary router for the
  lanes' own work.
- **Axis B — which endpoint serves a raw, non-Claude-Code model call.** Owned by
  **OmniRoute (DR-029)** — remote, ~352 providers — with **LM Studio** as its local,
  zero-egress twin (same OpenAI-compatible base-URL mechanism). This is the axis a script
  or a LightRAG graph-mode remote retry would use.
- **Switchyard relates to Axis B only, and is not adopted.** The single description
  available (the cloud lane's own phrase, *"the routing brain above OmniRoute/LM Studio"*)
  places it — at most — as an automatic remote-vs-local picker BETWEEN the two Axis-B
  endpoints. It is COMPLEMENTARY only if kept strictly there. It becomes
  REDUNDANT-and-harmful the moment it touches Axis A: its default `stage_router` picker
  (`efficient_first`) fails DOWN to the cheap tier on low confidence, and **DR-047 rule 3
  requires unknown/unavailable to resolve UP to Opus, never down.** So Switchyard is never
  wired in front of the coordinating Claude Code session or its subagents — independent of
  the decision-path rule — and, since it is not adopted (§2), it is not part of the live
  routing story at all today.

### 4. The always-on live brain — the buildable first slice

**What is resident (cheap) vs on-demand vs never-resident:**
- **Resident, ~0 RAM:** `com.signalgrid.lane-tick` (exists) — the 5-minute autonomic pulse.
- **On-demand, memory-win:** key-free LightRAG naive retrieval (`pnpm run docs:retrieve`) —
  0 LLM calls, ~65 MB loaded per call, no Ollama. Always-AVAILABLE, never always-resident.
- **Resident but cheap only because it holds no weights:** OmniRoute proxy on 127.0.0.1
  (~100–300 MB Node) — *if and when the owner self-hosts it.*
- **Never resident:** any local generative model, and `lightrag-server` graph mode
  (needs Ollama + a chat model). Kept on-demand and unloadable — qwen3:8b's 5.3 GB
  residency is the exact thing that broke the box.
- **No new Mac trigger for the brain cycle:** its Mac-only audits (Swift twins,
  xcodebuild, `mac-run.json` evidence) arrive as sim-requests serviced by the existing
  pulse (BRAIN_CYCLE_DESIGN §8).

**Buildable NOW, split by ownership so it does not self-authorize an owner-gated act:**
1. **Out-of-tree, per-machine (no code PR):** document and wire the five existing launch
   agents (`lane-tick`, `lightrag`, `docker-ready`, `session-autostart`, the self-hosted
   Actions runner) as one named brain set via the `install-launchd.sh` conventions; set
   `OLLAMA_KEEP_ALIVE=0` as a launchd env var (verify the mechanism before it goes in a
   config line); leave `docs:retrieve` on-demand. Touches only `~/Library/LaunchAgents`
   and env — no tree edit.
2. **One owner-reviewed PR (correctly SAFETY_MACHINERY, not self-mergeable):** a
   memory-budget preempt guard in `scripts/mac/lane-tick.sh` that defers heavy sim
   operations under memory pressure (a `vm_stat` free/compressor threshold). It lands like
   `brain-cycle.mjs` did — a normal owner PR.

**Stays a proposal for the owner:**
- **OmniRoute as a resident 127.0.0.1 gateway** — needs the owner to self-host it and
  provision provider keys (DR-029: the repo cannot provision keys; the ~52 keyless
  providers are the keyless path, LM Studio the memory-expensive local-weights path to
  avoid resident).
- **Brain-cycle Slice-3 activation** — owner-authorized 2026-09-13, proceeding via its
  registry-first bootstrap; still auto-OPENS, never auto-merges.
- **The GREEN auto-merge switch** — kept OFF until a per-PR gate-falsification check exists.
- **Any resident local generative model** — recommended against; recorded to break this
  hardware.

### 5. The boundary, stated once, load-bearing

Golden rule 2 / DR-029, with no exception and no softening for locality: **nothing here —
no model, router, gateway, or RAG (OmniRoute, LM Studio, Switchyard if ever adopted,
LightRAG naive or graph, Ollama/qwen3, fastembed, Firecrawl, or DR-047's Claude-tier
routing) — may call, import, or depend on `lib/*`, `artifacts/api-server`'s `/v1` decision
path, a connector, or a proof.** A model resident on the Mac is barred from a verdict for
the same reason a remote one is (AGENT_GATEWAY.md says this explicitly for LM Studio;
Switchyard's own default algorithms are LLM-as-judge, nondeterministic by construction —
the exact thing golden rule 2 forbids on the decision path). Every element of this record
is agent-lane / dev / research / brain tooling ONLY. The decision core stays deterministic,
offline, and fixture-backed; the live brain NEVER becomes the decision engine, and nothing
here is claimable under DR-021/DR-033.

**What does not change.** The verdict enum, the determinism invariant, the Decision
Envelope, DR-037's merge authority, DR-032's auto-OPEN-never-merge cycle, DR-029's runtime
gateway boundary, and DR-047's Claude-tier routing are untouched — this record composes
them into one operating shape, it does not amend them.

**Reversal / amendment.** The owner reverses by saying so; the out-of-tree wiring is
un-done by unloading the named launch agents and the one PR is reverted (nothing in the
tree depends on either), and this record stays with the reversal date added. Adopting
Switchyard, self-hosting OmniRoute, or flipping the GREEN switch is each a later record
that names what changed and its measured verdict, not a reversal of this one.

## DR-051 — Add a `CUSTODY_STALE_OR_CONTESTED` cross-domain detection to the event-fabric timeline detector (cloud lane — proposal, 2026-09-13)

**Status: PROPOSAL — a deferred capability, not claimed as current and not Limited GA until merged.** This record changes decision-core BEHAVIOR (a new cross-domain detection over the event timeline), so it is DR-020 territory. The code and its proof are carried in the PR that adds this record; the owner APPROVES by merging that PR and VETOES by saying so or closing it. Nothing here is claimable under DR-021/DR-033 until merged.

**Context (deferred design target until merged).** `docs/research/SHARED_DEVICE_CUSTODY_GROUND_TRUTH.md` names the single most-cited operational pain in the shared-clinical-device runbooks as "phantom custody": a device that still reads as checked out to a holder who already walked away, or sits unpaired in a dock slot the console shows as present. That is a custody-state contradiction across three planes — the dock (is the bay seated?), the checkout ledger (is a hold open?), and posture (is the device paired/managed?). The ground-truth map filed it as a gap; `docs/BUILD_BACKLOG.md` split it into the checkout-DECISION form (already modeled 2026-09-11 as the deferred `rtls-custody` ledger evaluator) and the timeline DETECTION form over the pure event stream — still open, deferred, and the subject of this record.

**The question this settles.** Whether to add a sixth deterministic, fixture-backed cross-domain detection — `CUSTODY_STALE_OR_CONTESTED` — beside `CHECKOUT_WITHOUT_COMPLIANCE`, that catches this deferred phantom-custody contradiction from the event timeline alone (no ledger read), and how it stays fail-closed.

### 1. The detection (deferred until merged)

`CUSTODY_STALE_OR_CONTESTED` (severity `high`) fires when the dock, checkout and posture planes disagree on a single correlation timeline, in any of three shapes:

- **(a) Stale at dock** — the bay re-locked around a device (`dock_relocked`) while a checkout is still open (`checkout_granted`, no `device_returned`): racked, but the ledger still shows it out.
- **(b) Contested** — more than one `checkout_granted` on one timeline with no clearing `device_returned`: handed out again while a prior holder's hold was never cleared.
- **(c) Unpaired but present** — a seated device (`dock_relocked`) that posture reports `unmanaged`/`unknown`: a slot the console shows occupied by a device that is not paired/managed.

### 2. Why it satisfies golden rule 2 (fail-closed, deterministic — deferred until merged)

- **Deterministic.** Pure set-based reasoning over the events — no clock, no randomness, no I/O — exactly like the five detections it sits beside.
- **Fail-closed.** It only ADDS a detection; it never suppresses one and never manufactures an allow. An ABSENT `device_returned` is read as "still out", never "cleared"; an `unknown` posture on a seated device FIRES it. Unknown / stale / missing facts raise assurance, never lower it. A false positive errs toward more scrutiny; the covered failure is the false negative, which the three shapes and the proof's negative control guard.
- **Truthful.** It reports only the contradiction it can prove from the stream, with the evidence event ids that established it.

### 3. Relationship to the existing surface (both remain deferred design targets)

This deferred detection does not duplicate the `rtls-custody` ledger evaluator: that evaluator grades one reconciliation report (a ledger read) into a checkout decision, while this detection catches the same phantom from the raw event timeline with no ledger read, feeding the same timeline → detection → incident path the other cross-domain detections use (`mapDetectionToIncident` routes by severity, so a new code needs no change there).

### 4. Proof and scope

Proven by ADDING assertions to the existing, already-registered `scripts/src/event-contract-proof.ts` (`proof:event-contract`): three positive shapes, a severity+evidence check, and a negative control (a properly returned-and-racked device must NOT fire it). No new proof script, so no new preflight/CI/guard registration. The verdict enum, the Decision Envelope, and every launch-claim surface are untouched; no launch claim is made or implied.

**Reversal / amendment.** The owner vetoes by not merging, or reverses a merged form by reverting the one PR with the reversal date added here.

## DR-052 — Add a `CUSTODY_CAP_BLOCKED_BY_STALE_RETURN` cross-domain detection to the event-fabric timeline detector (cloud lane — proposal, 2026-09-14)

**Status: PROPOSAL — a deferred capability, not claimed as current and not Limited GA until merged.** This record changes decision-core BEHAVIOR (a new cross-domain detection over the event timeline), so it is DR-020 territory. The code and its proof are carried in the PR that adds this record; the owner APPROVES by merging that PR and VETOES by saying so or closing it. Nothing here is claimable under DR-021/DR-033 until merged.

**Context (deferred design target until merged).** `docs/research/SHARED_DEVICE_CUSTODY_GROUND_TRUTH.md` names a per-user checkout cap that blocks a clinician when a prior return never cleared as a shared-clinical-device pain: the phone refuses a new checkout, and the only fabric-visible trace is an opaque dock beep code — the clinician cannot tell whether the cap is genuinely reached or is being held by a stale record nobody cleared. `docs/BUILD_BACKLOG.md` split this into the checkout-DECISION form (already modeled 2026-09-11 as the deferred `rtls-custody` ledger evaluator, which grades the requester's open-checkout count against the tenant cap and the docked-stale count into `CUSTODY_CAP_REACHED`/`CUSTODY_CAP_BLOCKED_BY_STALE_RETURN`) and the timeline DETECTION form over the pure event stream — the subject of this record, and the twin of DR-051's `CUSTODY_STALE_OR_CONTESTED` for phantom custody.

**The question this settles.** Whether to add a deterministic, fixture-backed cross-domain detection — `CUSTODY_CAP_BLOCKED_BY_STALE_RETURN` — beside `CHECKOUT_WITHOUT_COMPLIANCE`, that surfaces this cap-block-by-stale-return contradiction from the event timeline alone (no ledger read) as a legible decision instead of a beep, and how it stays fail-closed.

### 1. The detection (deferred until merged)

`CUSTODY_CAP_BLOCKED_BY_STALE_RETURN` (severity `high`) fires when a checkout is DENIED on a correlation timeline while a PRIOR checkout against the requester never cleared — the cap was held by a stale record, not by a genuine limit:

- a `checkout_denied` is present (the block the clinician met as a beep), AND
- a prior checkout is still unresolved: a `checkout_granted` or `device_removed` with NO `device_returned` (still out), OR a `non_return` / `custody_expired` on record (a lapsed prior).

The evidence event ids are the denial plus whatever established the unresolved prior. A bare `checkout_denied` with no prior open checkout is deliberately NOT attributed here — its cause is unproven, so no false legible reason is asserted.

**Amended during the replay (2026-09-17), before merge — this detection stays deferred until the owner merges it: "still out" is resolved PER DEVICE.** As first written this record reused rule 3's `returned` — one boolean over the whole timeline — so a single `device_returned` anywhere silenced the detection even when a DIFFERENT device was still held. That is an unrelated fact loosening the answer, which golden rule 2 forbids, and it was the false negative this record names as its covered failure. Counting returns against opens is not the fix either: a `checkout_granted` and the `device_removed` that carries out that same checkout are two events for ONE custody, so a cleanly returned loan reads 2 > 1 and fires. The device is the axis on which both readings come out right, and a `device_returned` carrying no `deviceId` clears only the equally unidentified open, never a named one. Both wrong readings are pinned by proof assertions that fail if the code reverts to either.

### 2. Why it satisfies golden rule 2 (fail-closed, deterministic — deferred until merged)

- **Deterministic.** Pure set-based reasoning over the events — no clock, no randomness, no I/O — exactly like the five detections it sits beside.
- **Fail-closed.** It only ADDS a detection; it never suppresses one and never manufactures an allow. An ABSENT `device_returned` is read as "still out", never "cleared"; a lapsed prior (`non_return`/`custody_expired`) raises assurance. Unknown / stale / missing checkout facts raise assurance, never lower it. The block is SURFACED (an incident by severity), never softened into a grant. The covered failure is the false negative — a cap held by a stale record passing as a genuine limit — which the shapes and the proof's negative controls guard.
- **Truthful.** It reports only the contradiction it can prove from the stream, with the evidence event ids that established it, and withholds the attribution when the cause is unproven.

### 3. Relationship to the existing surface (both remain deferred design targets)

This deferred detection does not duplicate the `rtls-custody` ledger evaluator: that evaluator grades one reconciliation report (a ledger read) into a checkout decision, resolving the same contradiction to `step_up`; this detection catches it from the raw event timeline with no ledger read, feeding the same timeline → detection → incident path the other cross-domain detections use (`mapDetectionToIncident` routes by severity, so a new code needs no change there). The shared reason name `CUSTODY_CAP_BLOCKED_BY_STALE_RETURN` keeps one legible name for the contradiction across both surfaces.

### 4. Proof and scope

Proven by ADDING assertions to the existing, already-registered `scripts/src/event-contract-proof.ts` (`proof:event-contract`): three positive shapes (prior grant never returned, prior `non_return`, prior `custody_expired`), a severity+evidence check, two negative controls (a properly returned prior does NOT fire it; a bare denial with no prior open checkout does NOT fire it), and two device-axis assertions that fail if the amendment above is reverted (another device returned while this one is still out must STILL fire; a grant+removal+return for one device must STAY silent). No new proof script, so no new preflight/CI/guard registration. The verdict enum, the Decision Envelope, and every launch-claim surface are untouched; no launch claim is made or implied.

**Reversal / amendment.** The owner vetoes by not merging, or reverses a merged form by reverting the one PR with the reversal date added here.

## DR-053 — Every shared resource gets its own independent scan and evaluation first; cross-confirmation second; the coordinating lane decides last (owner-directed 2026-09-20)

**Numbering note.** Written as DR-052 on the branch; renumbered to DR-053 when merging with mainline, which had independently taken DR-052 for the `CUSTODY_CAP_BLOCKED_BY_STALE_RETURN` detection (2026-09-14, above). No other DR number collided.

**Status: ADOPTED — an operating rule for intake, not a product change.** It amends how `docs/agent/RESOURCE_INTAKE.md` rows are produced; it changes nothing about what may be claimed to ship.

**Context.** The owner, 2026-09-20, on sharing `upstash/context7` and after a day in which eight green product PRs sat unmerged waiting for a merge he had already delegated under DR-037: *"any new resource that gets added even ones from past must run their own independent scan and evaluation to determine their tasks and what needs to be assigned then everything else confirms if that is what is needed or added and then you aka the 🧠 makes those choices based off all other resources and data you're able to see and collected from other sources and or skills learned."* Until now a resource was evaluated by the same lane that was mid-task, in the same context, with the same priors — the shape that produced the 2026-09-12 listicle row's refuted commands and the ICP_EVIDENCE absence claim.

**The decision.** Intake is three stages, in this order, and the row records all three:

1. **Independent scan.** A separate agent — its own context, the resource and the repo tree as inputs, no knowledge of what the coordinator is currently building — runs steps 2–5 of `.claude/skills/tool-evaluation-by-use/SKILL.md` (pin, licence, reads/writes/network/hooks from source, a sandboxed keyless run, recomputed headline claims; for a non-executable resource — an article, image, video or list — steps 4 and 5 do not apply and the row says so, exactly as the skill states) — never step 1, the intake row, and never step 6, the disposition, which are the coordinator's in stages 2–3 and returns: what the resource is, the one place it would land, the one gap it would close, and up to three candidate tasks phrased as "the change and the check that would fail without it", each with an owning role from the registry `check-backlog-ownership.mjs` reads. It decides nothing.
2. **Cross-confirmation.** The coordinator checks each candidate task against everything else it can see — the tree, the backlog, the decision records, the other intake rows, the skills already learned, the Mac lane's evidence — and marks each one CONFIRMED (the gap is real and unfilled), DUPLICATE (names the existing row/surface), or REFUTED (names the fact that refutes it).
3. **The choice.** The coordinator decides adoption, disposition and assignment from the confirmed set, under the DR-039 bar (rule 5 of the intake rules) and rules 3–4. The row names which stage produced each sentence.

**Past resources.** The rule is retroactive on demand, not by sweep: a past row is re-run through stage 1 when it is re-shared, cited as a dependency, or found to be the source of a false claim (`docs/agent/FALSE_CLAIMS.json`). A wholesale re-scan of every prior row is not ordered by this record.

**Model routing.** Stage 1 is a judgment stage and runs on the Opus tier per DR-047; it never inherits the coordinator's model or context.

**What changes in the tree.** Rule 6 in `docs/agent/RESOURCE_INTAKE.md`; the "Procedure" note in `.claude/skills/tool-evaluation-by-use/SKILL.md` naming the three stages; the first row produced under it (`upstash/context7`, same day).

**Reversal / amendment.** The owner reverses by saying so; the rule is then struck here with the date and the rows already produced under it stand as records.

## DR-055 — The owner's 2026-09-23 puck flow is recorded as a REFINEMENT of the DR-043 hypothesis, not a product: keys only on the puck, attach is custody evidence that may start a sign-in, sessions stay with the OS/IdP/VDI broker, return is docking and clearing belongs to the MDM, clinical continuity escalates, and no hardware moves; the owner's 2026-09-24 note adds a one-to-one ASSIGNED-device mode, recorded as a declared input and an assignment check that only tightens; the owner's 2026-10-02 ARC-kiosk note adds hard-bound-token requirements R1–R6 as design targets, with two questions left open to him (owner-directed 2026-09-23, amended 2026-09-24 and 2026-10-02)
**Status: an owner-directed record of a hardware HYPOTHESIS refinement.** Every puck, dock, locker, custody and tap-point surface it names is a deferred design target; nothing here is shipped or claimed.

**Question.** On 2026-09-23 the owner described *"the hardware flow I'm thinking for this
product and company"* as seven components (C1–C7) and shared four reference images with it.
DR-043 already records the session puck as a customer-testable hardware hypothesis, DR-039
sets the absorption bar (overlap is recorded, never refused) and DR-020 says a new hardware
surface gets a decision record before work begins. What does the tree take from the flow, what
does each component become, whose job is each part, and what stays closed? DR-053 is held by
open PR #905 (`docs/agent/LOOP.md:1390`–`1392`) and DR-054 by open PR #1019, so this record
takes DR-055. It amends nothing in DR-043's text; it adds to it. On 2026-09-24, while this
record was still unmerged, the owner added a second input (below): the shared-device flow is one
example use case, and a one-to-one assigned mode sits beside it. The record is amended in place
to take it; item 6 is the call on it. On 2026-10-02 the owner added a third (below): an ARC-kiosk
photo and a note on the puck as a hard-bound token, recorded as direction and design targets, with
two questions left open to him.

**The input, in one paragraph.** The flow, in the owner's words as the review quotes them.
**C1** a *"MagSafe-style"* magnetic puck that locks onto the back of the device, shaped like his
reference photo (*"looks like the Apple logo picture"*). **C2** the puck holds *"all the
user's info and auth info — everything"*, including building access as the fallback where a
site has no face or fingerprint reader. **C3** an AirTag-like geo tag, so that *"other systems"*
can *"use it for tracking services"* inside and outside the office *"if it's associated with a
device"*. **C4** docks and smart lockers that run SignalGrid software *"that taps into all the
systems"* and make grabbing a device easy. **C5** attaching the puck *"gives customer access to
all systems"*. **C6** a tap of the puck or the phone at a workstation or workstation-on-wheels
(WOW) for *"passthrough authentication"*, with the phone session intact and *"all workflows and
apps still work and load on desktop plus give them all their sessions and other apps open"*.
**C7** at end of day the worker taps the puck on the dock to return the device, which is then
*"cleared and sanitized for next user"*. The four images: (a) an enterprise rack, VLAN plan and
on-prem/Azure hybrid; (b) a photo of a puck; (c) Intune MDM vs MAM vs UEM; (d) SSO, OAuth,
OIDC and SAML. None is committed. The flow was absorbed by a multi-agent review — six read-only
topic maps of the tree, 21 verdicts (the seven components, each judged for platform honesty,
for security and privacy, and for clinical workflow and market) and a critic pass that
reconciled where the verdicts disagreed. The review is session material and is not committed;
every platform fact below names its primary source, and the Return to Service, EPCS, Find My,
Entra FIDO2-on-iOS, Apple cleaning, Apple implant-distance and FDA product-code facts were
re-read from those sources on 2026-09-24 before being written here.

**The second input (owner, 2026-09-24), verbatim.** *"One more additional note that puck idea
is only one examples of shared use case not any of the other use cases like a one to one user
knowledge worker or executive that will be similar without the return to dock the puck will
sill magesafe to back of phone still and that will allow user to auth into assigned workstation
so that means if a device is not assigned to that user the puck workflow for authentication will
not work another security layer that can control smart access to devices and systems access the
company regardless if it physically or app or website."* A second review read it as five claims:
**A1** a one-to-one ASSIGNED mode (knowledge worker, executive) with no return to a dock, the puck
carried magnetically on the back of the user's own phone; **A2** the puck signs the user in to
their assigned workstation; **A3** if a device is not assigned to that user the puck sign-in does
not work — *"another security layer"*; **A4** that layer reaches physical access, apps and
websites; **A5** the 2026-09-23 flow is one shared-device example, not the product. That review
(four topic reads — the tree, Apple, Microsoft, physical access — a judge, two skeptics and a
critic that re-read the load-bearing facts at their primary sources on 2026-09-24) is session
material and is not committed; the platform facts in item 6 that it did not re-read were re-read
for this amendment on 2026-09-24, and the ones nobody re-read are marked unverified where they
appear.

**The third input (owner, 2026-10-02), recorded as direction — amended in place.** The owner
pasted a photo of an ARC dispensing kiosk and a sentence about the puck as the single token that
replaces a badge, key card, 2FA and MFA, is *"hard locked"* to the person it is enrolled to, and
is cleared only by a factory wipe that only a *"super admin of the system"* can do (quoted whole
in the hypothesis page's *Credential binding and reset (owner note 2026-10-02; DR-055 amendment)*
section, which carries requirements R1–R6, the architecture sentence and the never-claim words).
It changes none of the Call below. It adds requirements, all design targets: a non-exportable key
accepted only with IdP attestation; the binding is the IdP registration, revoked through the IdP
and the PACS; replacement is a new keypair; a CTAP 2.1 authenticatorReset is open to whoever
holds the key and leaves the puck inert, so RE-BINDING is the guarded step; re-bind and revoke
are **proposed** under two-person authorization, although `lib/dual-control` has no such action
class today (`lib/dual-control/src/types.ts:33`); and an absent, unknown, wiped or unreadable IdP
binding reads UNBOUND and never loosens a decision. Two questions are **open and the owner's**,
raised as a hand on 2026-10-02 (`artifacts/raised-hands/2026-10-02-two-readings-of-the-note-conflict-with-canonical.json`):
(1) whether the puck is one factor a customer may choose to offer or the required factor, which
`docs/PURPOSE.md:38` ("the factor is the customer's choice") would have to change to allow; and
(2) whether "super admin" means the customer's IdP and PACS administrator under dual control or a
role SignalGrid holds over enrolment and keys, which DR-043 item 2 forbids. The ARC kiosk is a
candidate read-only custody source (`docs/HARDWARE_PARTNER_MATRIX.md:17`); no connector or
emulator is recorded. This amendment reaches past the docs-only footprint of the 2026-09-24
Boundary, and the Boundary below is read with that exception: it also changes the security-absolute
markers and self-tests in `scripts/check-launch-claims.mjs` (the absolute wording it quotes had no
guard at all) and the five "not claimable" rows it adds to the claim inventory
(`docs/agent/CLAIM_INVENTORY.json`, with the derived `docs/CLAIM_INVENTORY.md`); a catalog clause in
`docs/SIGNAL_SOURCE_CATALOG.md`; the *Kiosk interaction contract* section of
`docs/PHYSICAL_CUSTODY_SIGNAL_MODEL.md` and a pointer to it in `docs/HARDWARE_PARTNER_MATRIX.md`
(a partner-facing page, so under the buyer-scope claim gate); backlog row Puck 16; the scan file
`docs/agent/resource-scans/2026-10-02-arc-kiosk-puck-token.json` with its intake row; one attribution
in `docs/research/COMPETITIVE_TELEPORT.md` (its "tamper-proof" audit-log phrase is now quoted as
Teleport's own wording, not verified here); and the regenerated
`docs/agent/SURFACE_REVIEW_COVERAGE.md`. Nothing under `lib/*`, `/v1`, a connector, a proof, the
launch profile or any Swift source changes. DR text is owner-reserved: the owner adopts this
paragraph by merging the pull request that carries it.

**Call.**

1. **Recorded as a refinement of DR-043, at DR-043's level of abstraction.** DR-043's three
   functions, its division of authority, its gates and its do-not-claim list stand unchanged,
   and so do its NFC/FIDO core and its development order (mechanical → NFC/FIDO → BLE only if
   needed → UWB only if proven necessary), including the BLE and UWB presence rungs (families
   D and E) and the privacy constraint on them; the C3 verdict below refuses a tracking or
   locating beacon in the puck, not those rungs. No latch, lock, phone-case or locker-release
   mechanism is described in this record or the pages it touches until the owner decides the
   *IP / disclosure posture* row in `docs/BUILD_BACKLOG.md`, which names *"phone-case/locker
   embodiments"* and says *"Do NOT commit a detailed provisional spec
   into a public repo."* The whole flow's verdict is **record only; no hardware moves.**
2. **Each component, what it becomes, and whose part is whose.** The per-component map, with
   the page-level fit and the new policy rows, is in `docs/SESSION_PUCK_HARDWARE_HYPOTHESIS.md`
   (*Owner refinement (2026-09-23, DR-055)*).
   - **C1 — the magnetic puck locked to the device back.** *Verdict:* feasible only if
     reframed; the credential lock itself is not recommended. A worker credential locked to a
     shared device makes "stolen with the device" the normal case, so a thief gets both factors
     in one grab; it throws away the walk-away property (the credential leaving with the
     worker); on handsets or sleds with a rear hot-swap battery, a back-mounted lock sits where
     that battery goes (the review's inference; not sourced); and 21 CFR 1311.115(b) wants a
     hard token *"separate from the computer to which it is gaining access"*
     (<https://www.law.cornell.edu/cfr/text/21/1311.115>). *Becomes:* at most
     family A's receiver with a seat sensor that holds no identity, at DR-043's level of
     abstraction (item 1). Magnetic wireless charging through a seated credential is ruled
     out, because Apple says *"Don't place credit cards, security badges, passports, or key
     fobs between your iPhone and MagSafe Charger, because this might damage magnetic strips or
     RFID chips"* (<https://support.apple.com/en-us/105047>). *SignalGrid:* the seat reading as
     custody evidence only. A seat release with no authorized release, or a tamper or
     seat-break reading, is forced (`deny`, `CUSTODY_TORN`); an authorized release with no
     return still restricts (`CUSTODY_REMOVED`, `lib/signalgrid-core/src/attach.ts:218`–`222`),
     so an ordinary walk-away is not turned into `deny`; "device and puck missing together" is
     `deny` plus an approval-gated revoke request. *Partners:* the receiver maker (the seat
     sensor and a fit per device model), the FIDO token vendor, the MDM (lost-device lock and
     erase); Apple MFi only if the MagSafe name or badge were ever used, WPC only if Qi2 were
     ever claimed.
   - **C2 — the puck holds everything, including building access.** *Verdict:* feasible only if
     reframed. *Becomes:* keys only — an IdP-registered, attested FIDO2 key in a certified
     secure element (bought, not built), optionally a PACS-issued applet with legacy 125 kHz
     Prox disabled. No profile, PHI, biometric template or session: W3C WebAuthn L2 §5.4.3 says
     the user handle *"MUST NOT contain personally identifying information"*
     (<https://www.w3.org/TR/webauthn-2/>), and DR-043 item 2 already says *"never a SignalGrid
     key database"*. A lost keys-only puck is revoked; a lost puck holding data is a breach. The
     worn badge or an Apple Wallet employee badge comes first — the hypothesis page's
     pre-registered row (a design site says *"must use our existing badge"* repeatedly →
     *"Prefer the reader-dock architecture (family B) over issuing a new puck."*) — and a converged FIDO2-plus-PACS token is the PACS vendor's product (the
     review saw HID's pages only as search summaries; vendor-stated). *SignalGrid:* grade the
     evidence — passkey assurance, read method (the `CREDENTIAL_DOWNGRADE` deny,
     `lib/signalgrid-core/src/attach.ts:216`), attach state — and, on a lost puck, correlate the
     revocation across the IdP, the PACS and SignalGrid's own session mappings through
     approval-gated requests. It never issues, stores or verifies a credential. *Partners:* the
     IdP (registration, attestation, AAGUID policy, user verification, revocation), the PACS
     (the door credential and switching Prox off at the readers), the token vendor
     (certification), the organization's CA for any PIV certificate.
   - **C3 — the AirTag-like tag other systems can track.** *Verdict:* **not feasible as
     described.** Apple's Find My network is end-to-end encrypted to the owner (*"The device
     owner receives only the encrypted location information that's decrypted and displayed in
     the Find My app"*, <https://support.apple.com/guide/security/find-my-security-sec6cbc80fd0/web>),
     has no third-party API — only person-to-person sharing: item sharing to up to five
     borrowers, each on their own Apple Account
     (<https://support.apple.com/guide/iphone/share-an-airtag-iph419cc5f28/ios>), and a
     seven-day Share Item Location link — and is unavailable to Managed Apple Accounts (*"The
     app appears, but the user can't use it"*,
     <https://support.apple.com/guide/business/service-access-with-managed-apple-accounts-axm171b3ee95/web>).
     A tag moving with a worker alerts the person it travels with once it is separated from its
     owner, unless the owner has shared the item with that person in Find My, which needs that
     person's own Apple Account (<https://support.apple.com/en-us/119874>); either way the
     employer gets no feed. A tag in a worker-carried
     credential tracks the person, including off shift and at home, which is the case the
     hypothesis page's privacy paragraph and `docs/CUSTODY_BEACON.md` already refuse.
     *Becomes:* no tracking or locating beacon (Find My or AirTag-class) in the puck; DR-043's
     NFC/FIDO core and its BLE and UWB presence rungs, with their privacy constraint, are
     unchanged (item 1). Location would stay tied to the device and at zone level — enterprise
     RTLS or a cellular or LoRaWAN tracker in the case; MDM Lost Mode only in the lost or
     recovery case, on a supervised device, because Apple's location command answers only a
     device in Lost Mode (*"Request the location of a device when in Lost Mode"*,
     <https://github.com/apple/device-management/blob/release/mdm/commands/device.lostmode.location.yaml>).
     A reading that can be joined to a person — from anything the worker carries, or linked to
     a holder through a checkout — would be collected only while the device is checked out,
     attached and the worker is on shift, would carry a declared purpose, and would leave a
     site only as a verdict, once a visibility and retention model exists (none does today;
     see `docs/CUSTODY_BEACON.md`). A device-bound recovery reading for a device with no open
     checkout — the custody beacon's removal case, *off-premises + dark → escalate* — would be
     kept: coarse, zone-level, and carrying no identity. *SignalGrid:* fuse location
     fail-closed, where location can only tighten a decision; refuse and never store a
     person-joinable reading taken outside a checkout or a shift; send only a coarse zone and a
     pseudonym through the gateway projector (`lib/facility-trust-graph/src/gateway.ts`); correct
     `docs/CUSTODY_BEACON.md` (done in this change). *Partners:* RTLS and tracker vendors, the
     MDM, and the customer's privacy officer (DPIA), unions (bargaining) and counsel — whether a
     state tracking statute reaches an employer's device is counsel's reading, not settled here.
   - **C4 — docks and lockers running SignalGrid software.** *Verdict:* feasible only if
     reframed. *Becomes:* the locker or mobile-access-management vendor owns the firmware, the
     badge read, the bay release and its own fallback when SignalGrid is unreachable; SignalGrid
     reads their events (read-only first) and returns a ready or hold answer per device. It is
     never the only key and never a kiosk screen (golden rule 3), and the dock holds no connector
     credentials — `docs/SIGNALGRID_SMARTDOCK.md:30` already says the dock is *"not a decision
     engine of its own"* and `docs/HARDWARE_PARTNER_MATRIX.md:16` treats lockers as *"physical
     custody source systems, not systems SignalGrid controls directly."* *SignalGrid:* reconcile
     the custody ledger (phantom custody, stale return, cap blocked); return a per-device
     readiness verdict that fails closed per device and falls back to local-authority on a
     SignalGrid outage; a *dock expected* site flag, so a missing dock feed tightens where
     `lib/signalgrid-core/src/evidence.ts:150`–`156` today treats it as a deployment shape;
     MDM remediation as approval-gated requests. *Partners:* the locker or hub vendor, the badge
     reader and PACS, the MDM (and the supervision identity any USB-tethering host needs), and
     the site's cleaning staff.
   - **C5 — attaching the puck opens every system.** *Verdict:* feasible only if reframed.
     *Becomes:* attach or check-out is custody evidence that **may start** a sign-in. The IdP
     signs the worker in with user verification — *"Microsoft Entra ID requires user
     verification with biometrics or PIN for all FIDO2 authentication attempts"*
     (<https://learn.microsoft.com/en-us/entra/identity/authentication/concept-fido2-hardware-vendor>)
     — Conditional Access scopes the grant to the worker's assignment (`docs/PURPOSE.md:45`–`47`),
     and SignalGrid decides per action (`attach.ts:22`: *"`attached` grants NOTHING on its
     own"*). No time-saving claim: incumbents already sell badge-tap check-out, and the page's
     pre-registered row *"Customers primarily want faster login, not custody or session
     correlation"* → *"Reconsider whether a custom puck adds enough over existing FIDO and badge
     products"* applies. *SignalGrid:* `puckVerdict` exists; add a user-verified
     axis (`identityConfirmed` is a plain boolean at `attach.ts:170`), an attach-proof strength
     where a sensor-only attach counts as unknown, and the clinical-continuity row in item 3(v).
     Suspend requests stay approval-gated. *Partners:* the OS (unlock, the NFC/FIDO transport,
     user verification), the IdP (sign-in, shared device mode, Conditional Access, revocation),
     the MDM (the Authenticator and SSO payloads, supervision), the token vendor.
   - **C6 — tap at a workstation or WOW, phone session carried to the desktop.** *Verdict:*
     feasible only if reframed; **the session carry-over is not feasible.** *Becomes:* the tap
     starts a fresh sign-in owned by that endpoint (Windows/Entra FIDO2 or the incumbent agent,
     a PIN every time). The desktop roams through the VDI broker, the only mechanism that
     reopens *"the desktop and the applications ... in the same state"*, and Imprivata's own
     page says that roaming *"is managed by your Omnissa virtual environment"*
     (<https://docs.imprivata.com/onesign/content/topics/imprivataplatform/vda/vmwareview/vmwarevdiswa.html>).
     Microsoft lists *"RDP, VDI, and Citrix, that use a security key other than webauthn
     redirection"* as unsupported for Windows security-key sign-in
     (<https://learn.microsoft.com/en-us/entra/identity/authentication/howto-authentication-passwordless-security-key-windows>).
     The phone's session never moves — Entra's Primary Refresh Token is *"cryptographically bound
     to that device"* on purpose
     (<https://learn.microsoft.com/entra/identity/conditional-access/concept-token-protection>)
     and `lib/work-context/src/types.ts:1` already says *"the WORK follows the person; the ACCESS
     never does"* — so only a description of the work travels. *SignalGrid:* judge the resulting
     session — the session's subject against the person who tapped (sso-session), attach,
     readiness and the work-context ceiling; add the missing walk-away/tap-out and relay rows;
     build one hardware-free WOW-tap-to-roam fixture. No credential provider and no session
     broker without a new decision record (DR-020). *Partners:* Microsoft (Windows and Entra
     sign-in, Intune, Cloud PC), Imprivata or an equivalent agent (badge tap, the shared-kiosk
     agent), Citrix, Omnissa or Windows 365 (session persistence), Apple and the PACS vendor
     (Wallet badges).
   - **C7 — tap the puck on the dock to return, then clear and clean.** *Verdict:* feasible only
     if reframed. *Becomes:* docking the device is the return and the puck adds nothing. The MDM
     or IdP clears the device — shared device mode sign-out, or Apple Return to Service. Apple's
     facts, re-read 2026-09-24: the `ReturnToService` erase key exists from iOS 17.0
     (<https://github.com/apple/device-management/blob/release/mdm/commands/device.erase.yaml>);
     app preservation needs iOS/iPadOS 26, Automated Device Enrollment, an escrowed bootstrap
     token and an iPad that is not a Shared iPad; iOS/iPadOS 27 adds enrollment retry and,
     inside the app-preservation reset only, a Control Center or inactivity-timeout start after
     which the device checks in with the MDM
     (<https://support.apple.com/guide/deployment/use-return-to-service-for-apple-devices-dep17cb455a0/web>);
     Activation Lock must be off; and the device's response to the erase *"doesn't retry if it
     isn't successful the first time"* (the same YAML), so the MDM may never see the result of
     an erase that did run. Under Puck 7, SignalGrid would keep the device out of the pool until
     every step is observed. Cleaning is an attestation, never a claim, read as evidence from the
     system that owns it — the locker or mobile-access-management vendor, the
     environmental-services or cleaning-tracking app, or the host app — and never captured on a
     SignalGrid surface (golden rule 3). *SignalGrid:* the existing `device_returned` custody
     event (`lib/event-contract/src/types.ts:16`), bound to the holder's credential and kept
     distinct from `removed`; a readiness gate — sign-out observed, the Epic device assignment
     removed (assumed Epic routing: that this stops alerts reaching the device is the review's
     inference, not sourced), the device re-enrolled or checked in over DDM after Return to
     Service (not the erase acknowledgement alone), device prep done, sso-session showing no
     session, cleaning attested — where anything unknown means not ready; the fix to the
     ddm-connector's likely misreading of `mdm.is-return-to-service` (the review's reading of
     Apple's YAML, confirmed on a real supervised iOS 27 device before any verdict changes;
     `lib/ddm-connector/src/index.ts:52`–`80`); any erase request approval-gated and
     rate-limited against the tenant's wipe cap (Intune: *"A tenant can submit up to 500 Wipe
     actions per day"*, <https://learn.microsoft.com/intune/device-management/actions/wipe>).
     *Partners:* the MDM (Fleet, Intune or Jamf, with Apple Business Manager, ADE and APNs), the
     IdP (global sign-out), host apps (clearing their own data), Epic (removing the user-device
     association), the dock or locker vendor, and infection-control or cleaning staff.
3. **Rules adopted for every later puck, dock, locker or tap-point surface.** (i) The puck
   carries keys only — an IdP-registered FIDO2 key, optionally a PACS-issued applet with legacy
   Prox disabled — and never user data, PHI, biometrics, sessions or a tracking or locating
   beacon (Find My or AirTag-class); DR-043's NFC/FIDO core and its BLE and UWB presence rungs
   are unchanged. (ii)
   Attach or check-out is custody evidence that may start a sign-in; the IdP grants access, with
   user verification; SignalGrid decides per action. (iii) Session continuity belongs to the OS,
   the IdP and the VDI broker; only a description of the work travels. (iv) Return means
   docking; clearing belongs to the MDM or the IdP; SignalGrid verifies readiness and never
   erases. (v) **Clinical continuity:** removal or an unknown state never silently suspends a
   device that has an active alarm or call assignment; it escalates through break-glass
   (`lib/integrations/src/integrations/break-glass/`) and local-authority. A device that cannot
   be verified stays NOT READY — fail closed per device — while a SignalGrid outage at a locker
   falls back to the locker or MAM's own authentication plus local-authority: never a blanket
   lockout, never an unauthenticated release. Secondary alarm-notification systems are FDA Class
   II devices (product code MSX, 21 CFR 870.2300,
   <https://api.fda.gov/device/classification.json?search=product_code:MSX>; for example
   K180566, <https://api.fda.gov/device/510k.json?search=k_number:K180566>); whether a gate
   across that path changes SignalGrid's own regulatory status is a question for regulatory
   counsel, and this record claims nothing either way. (vi) Every hardware rung stays behind
   DR-043 item 4; the Hardware (DR-043) line in `docs/agent/DISCOVERY_LOG.md` read
   *Rh: 0 of 15 · Ch: 0 of 15 · Ph: 0 of 15* when this was written (2026-09-24).
4. **Hardware-free work is filed, not built, in this change.** Rows *Puck 6*–*Puck 9* in the
   DR-043 section of `docs/BUILD_BACKLOG.md`, a HIGH row for the likely ddm-connector misread,
   and the Return to Service row reshaped into an approval-gated recommendation that keeps
   `lib/fleet-connector` read-only. They are filed under this record's authority the way DR-043
   item 3 filed Puck 1–5: fixture-first, deferred family, one PR each with its proof. A row that
   changes a verdict the decision core returns (Puck 6, Puck 8, Puck 9) carries its own proposal
   record in its PR, the DR-051 pattern, and the owner approves it by merging.
5. **The standing-approval question is the owner's, and this record does not answer it.**
   `docs/PURPOSE.md:72`–`74` says *"Nothing in the cascade may **execute** a change on a source
   system without a recorded human approval"*. An erase on every return, approved one at a time,
   does not scale at a shift change, and doctrine has no standing or pre-approved change. The
   review named two shapes: (a) the MDM's own automation — including the iOS 27 start inside
   app preservation — with SignalGrid observing and gating readiness; (b) a SignalGrid-planned
   erase run as a pre-approved standard change with a standing recorded approval, rate-limited
   against the tenant's wipe cap and any multi-admin approval rule. This record chooses
   neither. Until the owner decides, every erase request stays one-at-a-time, approval-gated and
   simulated.

6. **The 2026-09-24 note: a one-to-one ASSIGNED mode beside the shared one — one policy, a
   declared mode, and an assignment check that only tightens.** The claim-by-claim map, the
   policy rows and the open questions are in the hypothesis page's *Assigned-device mode (owner
   note 2026-09-24, DR-055 amendment)* section.
   - **(i) Two device-assignment modes, declared.** `shared | assigned | unknown`, declared by the
     tenant per device group, approval-gated, and never inferred from a missing primary user:
     Intune sets no primary user for bulk-token, Autopilot self-deploying, Automated Device
     Enrollment without User Affinity and Android Dedicated enrollments, and sets whoever signs
     in first for hybrid join with the automatic-enrollment GPO and for co-management
     (<https://learn.microsoft.com/intune/device-management/inventory-and-status/find-primary-user>).
     `unknown` raises — `step_up`, `ASSIGNMENT_MODE_UNKNOWN`, on workflows the tenant has opted
     into assignment policy, an opt-in that is declared and never inferred from missing MDM data —
     and never resolves to `shared`. Assigned → shared is a loosening, graded like a *binding too
     WIDE* in the existing policy-binding dimension
     (`lib/integrations/src/integrations/policy-binding/types.ts:1`–`48`): approval-gated,
     audited, then a cooldown (`ASSIGNMENT_MODE_CHANGED`); shared → assigned tightens and needs no
     gate. A mode change re-evaluates everything; no custody or assignment state carries over.
     The mode is not a hosting model (`docs/DEPLOYMENT_MODELS.md`) and not a fifth `OwnerType`
     (`lib/signalgrid-core/src/types.ts:94`): ownership and assignment are separate axes. The
     2026-09-23 flow (C1–C7) is the shared-mode example; the knowledge worker and the executive
     are the assigned-mode example.
   - **(ii) The magnet is a way to carry the puck, not a signal.** In assigned mode the puck rides
     on the user's own phone with no dock and no return, so C7's return gate drops out and the
     lifecycle becomes joiner, mover, leaver, lost, loaner and phone swap, all owned by the MDM
     and the IdP. Nothing can read "puck on phone": AccessorySetupKit discovers Bluetooth or
     Wi-Fi accessories (<https://developer.apple.com/documentation/accessorysetupkit>), and the
     review found no channel that identifies a magnetically attached accessory. Phone and puck
     are stolen together, so the puck's own PIN and the phone's own unlock are what protect it.
     And it is not always attached: the charging warning quoted under C1 means an NFC puck comes
     off for every wireless charge, and Apple's *Accessory Design Guidelines* (the edition dated
     2026-09-21) say accessories *"shall not degrade a device's NFC transaction performance"*
     (4.9.5) and that a case claiming magnetic wireless-charging compatibility shall *"Not have
     rear pockets or holders for credit cards, RFID cards, or other similar items"* (5.1.4)
     (<https://developer.apple.com/accessories/Accessory-Design-Guidelines.pdf>).
   - **(iii) Assignment coherence is a SignalGrid decision INPUT, credential-agnostic, and it only
     tightens.** The credential subject — the user a credential is registered to, never "the
     holder", because a FIDO2 assertion names the registered user and not whoever holds the key —
     is compared with the CONFIRMED assigned user of the workstation (and of the phone, if the
     owner picks that reading in (v)), with the record's provenance, read freshness (time since
     the last successful read, from an injected clock), change history, loaner corroboration and
     lost or transition state. A mismatch denies only against a confirmed assignment; one set by
     first sign-in or by a device-enrollment-manager account steps up until an admin event or a
     tenant roster confirms it. A change to the record is itself a signal: Intune's built-in Help
     Desk Operator role can set the primary user and enable or disable Lost Mode
     (<https://learn.microsoft.com/intune/fundamentals/role-based-access-control/ref-built-in-roles#help-desk-operator>),
     and Fleet's device-mapping endpoint can overwrite a host's IdP username
     (<https://github.com/fleetdm/fleet/blob/main/docs/REST%20API/rest-api.md>). The check reads
     the same for a phone passkey, a Wallet badge, Windows Hello for Business or a FIDO2 key, so
     it is built with no hardware. It is not a factor and not a credential. The tree has no
     per-user device-assignment input today — `pnpm run check:absence "primary user"` returned
     CORROBORATED on 2026-09-24, and `"device assignment"` returned INCONCLUSIVE with four
     matches, all catalogue, diagram or record prose (read) — and the new input must not route
     through `lib/integrations/src/integrations/graph/estate.ts`, which skips ownerless devices
     and only counts them (`:8`–`10`, `:17`–`29`).
   - **(iv) Partners grant and enforce; SignalGrid decides, audits drift and requests.** The MDM
     (Intune, Jamf or Fleet) holds the assignment record, its audit log, Lost Mode, retire and
     wipe, and the local logon lists: Windows `AllowLocalLogOn` and `DenyLocalLogOn` are
     device-scoped lists of users or groups
     (<https://learn.microsoft.com/windows/client-management/mdm/policy-csp-userrights#allowlocallogon>),
     and on a Mac Platform SSO's `EnableCreateUserAtLogin` defaults to false, so by default the
     login window creates no account for a new IdP user
     (<https://developer.apple.com/documentation/devicemanagement/extensiblesinglesignon/platformsso-data.dictionary>).
     The IdP holds the credential, its registration and revocation, and Conditional Access, whose
     device filters take fifteen kinds of device property, none of them an owner or an assigned
     user (<https://learn.microsoft.com/entra/identity/conditional-access/concept-condition-filters-for-devices>).
     The PACS opens doors; the OS locks. SignalGrid audits drift across those records and sends
     approval-gated requests; it never writes a list, a record or a credential. When SignalGrid is
     unreachable the native list is what holds; a tenant that never set one gets a finding, not a
     SignalGrid guarantee. At the Windows or Mac login window SignalGrid's verdict is ADVISORY
     (post-logon): it has no login-window hook and builds no credential provider without a new
     decision record (DR-020). Door reach splits in two: a credential presented at a reader is
     decided by the PACS at the reader, so SignalGrid can only request a revoke or suspend
     afterwards; an unlock or a grant a host app requests through an API can be decided first,
     because the host app can call `/v1` before it asks.
   - **(v) The open question is the owner's, and this record does not answer it.** Does *"a
     device not assigned to that user"* mean the workstation, the phone, or both? The
     workstation reading can be enforced by the OS today and checked by SignalGrid. The phone
     reading cannot be proven at a puck tap, because the phone takes no part in that sign-in, so
     a tenant policy requiring "phone present" for a puck ceremony is refused at setup
     (`POLICY_UNOBSERVABLE`, after platform-sso's `POLICY_INCOMPATIBLE_WITH_METHOD`,
     `lib/integrations/src/integrations/platform-sso/evaluate.ts:21`–`24`). "My phone must be with
     me to unlock my PC" is already native on Windows through Windows Hello for Business trusted
     signal unlock — a Hello PIN, fingerprint or face plus a second signal such as a
     Bluetooth-paired phone in range — which does not take a FIDO2 key as its first factor
     (<https://learn.microsoft.com/windows/security/identity-protection/hello-for-business/trusted-signal-unlock>).
     Until the owner answers, the rows read the workstation.
   - **(vi) The knowledge-worker and executive personas stay hardware-free fixtures, with no
     claim.** They enter only as fixtures in deferred families. The tree holds no persona
     fixture or discovery evidence for either — its only mentions are
     `docs/EMBEDDED_UX_PRINCIPLE.md:12`, which names an executive among the people who never see
     SignalGrid, and a demo line (`artifacts/signalgrid-review/src/data/demoData.ts:36`) that
     contrasts nurses with knowledge workers (`check:absence "knowledge worker"`: INCONCLUSIVE,
     both matches read). No claim moves without discovery evidence, the launch path stays one
     shared-device workflow (`docs/LAUNCH_PROFILE.md:5`), and every hardware rung stays behind
     DR-043 item 4 and item 3(vi) above. The buyer question is a discovery prompt, not a refusal:
     why a magnet-mounted key rather than Windows Hello for Business or Platform Credential on the
     assigned PC or Mac, an attested passkey on the assigned phone, a Wallet badge for doors, or a
     keyring or badge-integrated FIDO2 key? Microsoft's own persona guidance already puts Windows
     Hello for Business on the dedicated PC and an NFC FIDO2 key built into the access badge for
     other devices (<https://learn.microsoft.com/windows-365/enterprise/choosing-authentication-method>),
     so a buyer wanting an attested key, sign-in on a hybrid-joined PC, a fallback when the phone
     is dead or a credential that survives a phone swap is NOT puck evidence; only an answer that
     needs the phone-mounted form factor counts toward DR-043's hardware gate.
   - **(vii) Filed, not built.** Rows *Puck 10*–*Puck 15* in the DR-043 section of
     `docs/BUILD_BACKLOG.md`, on item 4's terms: fixture-first, deferred family, one PR each with
     its proof, no hardware. Puck 10 and Puck 13 change verdicts the decision core returns and
     carry their own proposal records in their PRs (the DR-051 pattern); the owner approves by
     merging.

**What this does NOT claim.** None of the following may appear as a present-tense property of
SignalGrid, a puck, a receiver, a dock, a locker, a tap point or a pilot, in addition to DR-043
item 5:

- That any puck, case, sled, latch, receiver, dock, locker or tap point is built, tested,
  shipping, piloted, partnered or certified.
- "Made for MagSafe", "MagSafe compatible", any Qi2 claim, or any use of Apple's name, logo or
  trade dress as a product attribute.
- "Works with Apple Find My", "AirTag-style tracking other systems can use", "tracks staff", or
  that a puck is locatable off site.
- "Sanitized", "disinfected by SignalGrid", "wiped by SignalGrid", or that SignalGrid erases,
  locks or clears a device.
- "Moves or restores app sessions between devices", "performs passthrough sign-in", "tap with no
  PIN", "the puck unlocks the device" or "attach grants access to all systems".
- That the puck stores user data, or that any puck can serve as an EPCS factor.
- Any login-time saving or "faster login", and any incumbent's figure as fact.
- "Relay-proof" or "clone-proof" (already in DR-043 item 5, restated because C6 and C7 add
  tap points).
- Added 2026-09-24 (item 6): "the puck knows it is on your phone", "detects removal from the
  phone", "makes the phone more secure" or "unlocks the phone"; "always attached", "never needs
  to come off", or "no return needed" as a security feature.
- "A second deployment model" in the `docs/DEPLOYMENT_MODELS.md` sense; "supports assigned-device
  or executive deployments"; "executives and knowledge workers need a puck"; "one puck serves
  both modes"; "the puck is the product".
- "SignalGrid logs you into your PC", "tap your phone to log in to your Mac" for a one-to-one
  Mac, "works on any workstation", "unlocks when you walk up", "your phone session follows you
  to the desktop", "faster than Windows Hello", or "works offline" for an Okta tenant.
- "The puck only works on your devices", "SignalGrid blocks logons to unassigned PCs", "Entra or
  Intune already enforce primary-user-only sign-in", "proves your phone was with you", "an extra
  authentication factor", "detects a shared puck or PIN", or that assignment coherence across
  door, device, app and web is SignalGrid-only.
- "SignalGrid controls access to doors, devices and websites", "real-time veto of a
  credential-at-reader door", "works with any website", "device-bound sessions for every web
  app", or "replaces Conditional Access or the PACS".

**Boundary.** Docs only: this record, `docs/SESSION_PUCK_HARDWARE_HYPOTHESIS.md`,
`docs/CUSTODY_BEACON.md`, `docs/INDEX.md` (the recovery-beacon line),
`native/ios/FLEET_MDM.md` (markdown), `docs/BUILD_BACKLOG.md`,
`docs/agent/RESOURCE_INTAKE.md` and `docs/agent/DISCOVERY_LOG.md` (prompts only, no count).
Nothing touches `lib/*`, `/v1`, a connector, a proof, the launch profile, the publication
boundary, the claim inventory, the docs-sanity denylist or any Swift source (the claim inventory
and the launch-claims gate are touched by the 2026-10-02 amendment above, and only by it). The review's
proposed claim guards — denylist entries, claim-inventory pre-registration, and a *"not a session
broker"* clause beside `docs/POSITIONING.md:73` — belong to a change that owns those surfaces
and goes through the launch-claims gate; they are not made here. The 2026-09-24 amendment
touches only five of those documents (this record, the hypothesis page, the backlog, the intake
log and the discovery log) and proposes more guards of the same kind — forbidden
phrasings for *"the puck knows it is on your phone"*, *"always attached"*, *"only works on your
devices"*, *"blocks logons to unassigned PCs"*, *"proves your phone was with you"*, *"detects a
shared puck"*, *"controls access to doors, devices and websites"*, *"works with any website"*,
*"real-time door veto"*, *"Entra/Intune already enforce primary-user-only sign-in"* and
*"supports assigned-device or executive deployments"*, pre-registered in `scripts/docs-sanity.mjs`,
`docs/PUBLIC_MESSAGING_GUARDRAILS.md` and the claim inventory. Those are a **separate
owner-gated change**, recorded here so they are not lost and not made here. Golden rules 1–4
apply unchanged.

**Evidence.** The review (six topic maps, 21 verdicts, a critic pass; session material, not
committed) and the primary sources cited inline above, each re-read on 2026-09-24 where this
record states it; the tree lines cited inline, read at `eb6ab8c5`; the doc gates run before the
commit that carries this record. For item 6: the second review (session material, not
committed), the primary sources cited inline — the Windows 365, Azure Virtual Desktop, Entra
security-key, `UserRights` CSP, Platform SSO deployment and Apple Wallet badge pages re-read for
this amendment on 2026-09-24, and the Conditional Access device-filter page as saved that day — the `check:absence` runs quoted in item 6, and
PR #1005's branch (`claude/build-dr043-live-attach-rules`) read on 2026-09-24 for its
`not_applicable` reading.
For the 2026-10-02 amendment: the photo (session material, not committed; its serial number, support
phone and support email are in no file), the owner's note quoted whole in the hypothesis page, CTAP
2.1 §6.6 *authenticatorReset* as fetched 2026-10-02, the scan file with its four confirms, and the
launch-claims gate run with its self-tests (planted first, then the markers).

**Reversal.** The owner reverses any line of this by saying so. Mechanically: delete this record,
the *Owner refinement (2026-09-23, DR-055)* section of the hypothesis page, backlog rows Puck 6–9
and the ddm-connector row, the 2026-09-23 intake row and the discovery prompts it added. The
corrections to `docs/CUSTODY_BEACON.md`, `native/ios/FLEET_MDM.md` and the Return to Service row
are platform facts, not calls; they stay unless a primary source changes. Advancing any hardware
rung still needs a met gate quoted from the tally and its own record (DR-043's reversal clause),
and item 5's question closes only by the owner's own decision record. Item 6 (the 2026-09-24
amendment) reverses the same way: delete it and its do-not-claim lines, the *Assigned-device mode*
section of the hypothesis page, rows Puck 10–15, the 2026-09-24 intake row and the assigned-device
discovery prompts; the platform facts it cites stay true whatever the owner decides, and item
6(v)'s question closes only by the owner's answer. The 2026-10-02 amendment reverses the same way:
delete its paragraph, the *Credential binding and reset (owner note 2026-10-02; DR-055 amendment)*
section of the hypothesis page, backlog row Puck 16, the 2026-10-02 ARC intake row and the scan file
with its regenerated coverage line, the five *docs/SESSION_PUCK_HARDWARE_HYPOTHESIS.md* rows in the
claim inventory (then regenerate `docs/CLAIM_INVENTORY.md`), the security-absolute alternatives and
self-tests in `scripts/check-launch-claims.mjs` (the absolute words are then unguarded again, which
is a loss, not a neutral state), the ARC-class clause in `docs/SIGNAL_SOURCE_CATALOG.md`, the *Kiosk
interaction contract* section and its pointer in `docs/HARDWARE_PARTNER_MATRIX.md`. The two open
questions close only by the owner's own answer, on the raised hand.

## DR-056 — The company brain runs the owner's agentic loop: one declared objective, a deterministic evaluator and ranker, and the Mac tick that already exists (owner-directed 2026-09-24)

**Context.** On 2026-09-24 the owner shared a diagram of an agentic AI system — Objective → Orchestration → *(coordinate work)* → AI Agents + Workflows → *(results & status)* → Evaluate progress → *(goal met)* → Outcome, with Evaluate looping back to Orchestration on Replan, Orchestration reading and updating a shared task state, and the agents calling tools, data and environment — and directed, in his own words: *"This is what I'm asking you to build in order to build my company and solutions for the product. This is how I want the brain 🧠 to flow for building the company and use the Mac lane where it makes the most logical sense. This is major step to achieve in order to build my company it self runs itself at first then we move to getting investors and or just promoting the company and product while I turn it into real company on paper and then that when the real outreach and other fun begins."* Box by box, what the tree already had: the Agents/Tools box and the Orchestration trigger run unattended (`scripts/mac/lane-tick.sh`, a launchd pulse every 300 s with no session attached, running queued requests through `scripts/mac/run-requests.mjs` and `scripts/lib/sim-operations.mjs`); the Evaluate script existed and was run by hand (`scripts/check-readiness-figure.mjs`, DR-036); the Objective box was never declared anywhere a machine could read; the Evaluate→Replan edge did not exist; and task state was spread across eight files with no single reader. The lane wrote this record from a seven-mapper, three-design, three-judge, two-critic review of the tree; the owner decided the doctrine.

**The question this settles.** What the diagram means concretely in this repository — where the objective lives, what decides the next task and what may only propose it, which lane runs which edge, what escalates to the owner and what never does, and under what condition the loop's own gate may change how green is certified.

### 1. The objective is declared, not inferred — and its shape lives in code

`docs/agent/objective.json` holds ONE objective at a time — today DR-033's *"a working core product that does what it claims — something real in hand for partners/collaborators before GTM"* — as four criteria, each naming a probe that already exists: `readiness-floor` (DR-036's headline ≥ floor, read as the outreach permission it is, never as a progress score), `evidence-fresh` (the live-evidence dimension, named separately because it is the one input that decays on its own at FRESH_DAYS = 7 — a restatement of the dimension that falls first, not a value recovered from behind the aggregate), `plan-owned` (the ranked company queue parses to rows and every open row names a roster role), and `owner-real-in-hand`.

The json carries VALUES only. The criterion id set, each criterion's scope and the owner-attestation token are declared in `scripts/objective-loop.mjs`; every `scripts/**` path is owner-gated by `scripts/check-owner-gated-surfaces.mjs` (its `SAFETY_MACHINERY` list) — so an objective file that drops a criterion, re-scopes the owner's to "machine", or empties the list reads `broken`, never `goal_met`. Weakening the data cannot reach the outcome; changing the shape is an owner-gated PR.

One criterion is reserved to the owner. `owner-real-in-hand` has no honest machine probe and none is invented: it is met only when `attestedIn` names a decision record whose own section text carries the attestation token that `scripts/objective-loop.mjs` declares as `ATTESTATION_TOKEN` — deliberately NOT reproduced in this record, because a record that quotes the token would itself satisfy the check (the self-test asserts that no section of this file carries it unless `attestedIn` names that section). Not merely that the record exists — every record in this file does — and not merely that it names the objective, because DR-033's text already contains "DR-033". Requiring the token routes that authority through `docs/DECISION_RECORDS.md`, which the loop may never write, and a pointer at a record that does not carry the token reads `unknown` (someone typed an attestation the record does not make), never `met`.

### 2. Saturation is not a finished objective

The readiness figure derived 100% on the day this record was written — a = 100, b = 100, c = 100, headline 100, *"OUTREACH OPEN"* — in a tree where `docs/agent/LOOP.md` still says *"Nobody has used the product"* and `docs/PURPOSE.md` sets the bar at one real room. A loop wired to that number alone would have reported the owner's objective met that morning. The verdict is an enum — `broken` > `escalate` > `replan` > `goal_met` — with the tightening verdicts checked FIRST so a green can never be reached by falling through; an unmet owner criterion or any `unknown` probe is `escalate`; `goal_met` needs every criterion met. The first real derivation, committed as `docs/agent/objective-state.json`, reads `escalate` with 3 of 4 criteria met — the honest answer, and the loop keeps ranking and building through it, because the owner's decision gates the Outcome edge, never the work.

### 3. The code decides; a model may propose, block or escalate, never authorize

`evaluate()`, `rank()`, `finalize()` and `readVerdict()` are pure exported functions over declared inputs: the instant is an argument, the prior state is an argument, the environment is a set of names. The self-test does not merely run them twice — it reads this file and fails on any clock or randomness call in a code line outside the two marked sampling lines, and it proves every clause from the failing side (51 assertions at landing; the floor is 40). Golden rule 2 applies to the loop's own decision path exactly as to the product's: an unreadable source, an unparseable probe, a dangling executor pointer, a prose-only environment requirement and a stale state all tighten toward escalation, and none of them may loosen a verdict or produce a task.

The queue is not re-invented. `docs/COMPANY_BUILD_PLAN.md`'s "## Global backlog (ranked across the whole company)" already carries the order a human committed to — "Blocking items first" — and `auditBacklogOwnership` (`scripts/check-backlog-ownership.mjs`, whose `parseRows` reads that section; its sibling `parseBacklogRows` reads `docs/BUILD_BACKLOG.md`'s checkbox rows, a different document) already validates that every open row names a roster role and that a section that parses to zero rows is a problem, not a met criterion. The ranker resolves each open row's roles through `docs/agent/org-roster.json` in document order; the first role whose executor is real wins; a row whose roles all resolve to `lane` ("nothing dedicated — the main lane adopts the role as a lens") is recorded under `needsExecutor` and is NEVER ranked as dispatchable — a task nobody can run is structurally unrepresentable. The top three ranked tasks are the state; the same top task for more than seven days is itself an escalation.

The Replan→Agents edge closes in code for machine criteria: an unmet criterion maps, through a static table in the same file, to the ONE sim-operation that writes the artifact the criterion reads, and the loop queues that request in the existing `artifacts/sim-requests/` schema for the tick that is already running. It refuses to queue what the tick cannot run: `scripts/lib/sim-operations.mjs` now declares the environment an operation needs as a structured `needsEnv` list beside its prose `needs`, an operation with prose and no list escalates rather than queues (fail-closed on the unparseable case), and a missing variable escalates with the fix named. The request id carries the decision day, so a criterion that decays again queues a fresh request; and a request for that criterion that is still OUTSTANDING — present with no result in the working tree, on mainline or on any unmerged `mac/tick-*` head — is never queued twice. The tick derives `SIGNALGRID_MCP_PATH` from the sibling `signalgrid-mcp` checkout when it exists — launchd's plist carries PATH and HOME only — so the one operation that refreshes the number the objective hangs on can run unattended; absent stays absent.

The project-manager role proposes by editing the prose the ranker reads and opening a PR; the next tick re-derives. It never writes the state file and never overrides the ranker. Asking the owner which priority matters most is not a question this system is permitted to ask — that was the defect the owner named on 2026-09-23, and `rank()` exists to answer it.

### 4. Mac derives and opens; cloud reviews, merges and consumes; the owner sees only escalations

The Mac is the sole writer, by technical necessity and not only by DR-050's doctrine: it is the only always-on unattended executor, the only lane that can mint the live evidence one criterion reads (`scripts/verify-all.mjs` refuses `--emit-evidence` on CI and on non-darwin), and every simulation result the state reads was written there. Step c' of `scripts/mac/lane-tick.sh` runs `node scripts/objective-loop.mjs --write --deliver` AFTER the sim-request step, because `run-requests.mjs` samples `provenance.workingTreeClean` from `git status --porcelain` at its launch and a state written earlier would stamp every result in that tick dirty. The state is content-addressed on the DECISION alone — verdict, criteria states, ranked tasks, unresolvable rows, escalation ids, queued request, and the bound the decision is good for — so a moved HEAD, a later instant or a dirty tree never rewrite it and never open a PR. Because the tick returns its worktree to mainline after every push, "unchanged" is judged against BOTH the tracked state and a delivery stamp this machine keeps outside the tree (`node_modules/.sg-objective-loop-last.json`, beside the tick's own heartbeat stamps); the state and any queued request ride the same `mac/tick-<stamp>` branch as the results, and a failed commit/push chain resets the index, puts the loop's own writes back and removes the stamp, so the next tick both runs and re-delivers (a latched-off executor is the silent stall DR-054 forbids). One `mkdir` lock keeps a hand-run tick from racing the launchd one; a lock whose holder is dead is cleared.

The cloud reviews and merges the tick PRs under DR-037, and CONSUMES the ranked task: `forward-build-cycle`'s registry row now reads `tasks[0..2]` from the state instead of picking by a session's judgment. Freshness is witnessed by the tick's heartbeat, not by the state file (which is quiet by design): a reader trusts the recorded verdict only while `artifacts/agent-heartbeats/mac-lane-tick.json` is within the state's `staleAfterHours` (the tick's own three-hour tolerance) AND names that verdict; otherwise the state reads `unknown` and the consumer escalates instead of building on it. No new Mac routine is created (DR-050 §4; `docs/agent/BRAIN_CYCLE_DESIGN.md` §8); the loop is a step inside the pulse that already fires, and the registry edit DECLARES the new write path in the existing `mac-lane-tick` row. `brain-cycle` keeps its own job — it ranks review findings on one diff, this loop ranks the company queue — and nothing here is added to `scripts/brain-cycle-merge-decide.mjs`'s auto-merge allowlist; the decision path (`lib/*`, `/v1`, connectors, the byte-faithful native ports) stays refused outright.

Escalation is routed, not accumulated: a NEW escalation id — new against both the tracked state and the delivery stamp — is mailed to the cloud once through `scripts/lane-deliver.mjs send` (which wakes it), stays in the state until cleared, and carries `since` from the prior state so an ongoing escalation does not rewrite the file daily. What escalates to the OWNER: the four classes already reserved — strategy and any new vertical, platform or hardware (DR-020's rule), money, irreversibles, brand and positioning — plus `owner-real-in-hand`. What escalates to a LANE: an `unknown` probe, a criterion no operation can clear, an operation the tick cannot run, and a top task that has not moved in a week. Everything reversible is the loop's call.

### 5. What this record authorizes, and what it does not

It authorizes the loop to decide and to queue. It does NOT authorize the loop to mint a capability sentence, to edit a document a generator owns, or to move the launch profile, the publication boundary or the launch-claims gate: building and claiming remain different acts under DR-021, and the loop writes ids, counts, dates and one enum.

It authorizes one future change to how green is certified, so no second record is needed for it: `node scripts/objective-loop.mjs --self-test --check` may be registered as a fatal preflight gate together with its matching CI job in the SAME pull request, after PR #1019 (which edits `scripts/preflight.mjs`) has landed. `--check` is already three-state: a shallow clone reports provenance instead of failing on it, a moved roster reports stale executor claims instead of failing on them, and a stale state is REPORTED — a gate that fails on a low number, on age, or on a tick's own verdict is a separate decision. Two follow-ups are filed to `docs/BUILD_BACKLOG.md`: that registration, and adding `docs/agent/objective.json` to `SAFETY_MACHINERY` as a second belt.

**Reversal / amendment.** The owner reverses this by reverting the pull request that carries it, with the reversal date added here. Changing the objective is not a reversal of this record: it is a new `attestedIn`, or a new `docs/agent/objective.json` together with the matching id set in `scripts/objective-loop.mjs`, landed by its own record — which is the mechanism this record exists to create.

## DR-054 — Raise your hand when stuck: every autonomous unit surfaces a blocker, none fails silently (owner-directed 2026-09-23)

### 1. The decision

The owner, 2026-09-23: *"All agents will never raise their hand when they get stuck."*
This is a founding operating law, effective across the whole company and product,
every lane: **an autonomous unit that cannot resolve its task MUST surface a structured
BLOCKED signal — never fail silently, drop a step, or hand back an empty/partial/best-guess
result as if it were complete, and never narrate past the blocker.**

It is the fail-closed rule (golden rule 2) applied to an actor's OWN PROGRESS, not only
to the data it reads: an unknown or blocked STATE must **tighten** (stop, surface) not
**loosen** (guess, proceed). A raised hand is the job done right; a silent stall is the
one failure this system will not tolerate.

### 2. What "raise your hand" means, concretely

When blocked — a tool or permission it lacks, a dependency it cannot reach, an input that
is missing or self-contradictory, an ambiguous call that is the owner's to make, a usage
limit, or a refusal — the unit reports four things: **what it was doing, what blocked it,
exactly what it needs to continue, and who can unblock it** (the owner, the other lane, a
named tool). The blocker goes where a human or the other lane will see it, not only into a
return value the caller may discard.

### 3. Where it binds, and how it is enforced

- **Subagents** (`.claude/agents/*.md`): each carries the canonical clause verbatim,
  enforced by `scripts/check-agent-raise-hand.mjs` (preflight + CI, with a self-test).
  This is the direct fix for the owner's words — 8 of 13 defs had no escalation language.
- **Coordinators / this session**: the START/END ritual and the stop hook already refuse
  a silent "done"; this law adds that a *blocked* state is reported the same way, in plain
  terms, to the owner or the other lane — not swallowed.
- **Workflows**: a `null` from `agent()` (a skipped or dead sub-agent) must be SURFACED
  (logged/reported as BLOCKED), never silently `.filter(Boolean)`'d into nothing. The
  author owns this; the doctrine names it so a dropped agent is a defect, not a shrug.
- **Lanes**: a stuck lane writes a blocker into the lane mailbox (an unacknowledged message
  is already PENDING and surfaced by `lane:inbox` / `loop:state`), generalizing DR-047's
  "a usage-limited spawn is logged pending and re-issued, never silently dropped" to every
  kind of blocker.
- **Gates / routines**: "could not run / could not determine" is reported distinctly from
  pass/fail (the existing fail-closed contract) — a check that cannot answer raises its
  hand, it does not quietly pass.

### 4. Proof and scope

Proven by `scripts/check-agent-raise-hand.mjs` (self-test: the canonical clause passes, a
reworded/weaker section and an empty body fail, a file floor guards an empty walk) plus the
clause landed in all 13 agent definitions. Cross-surface work (workflow surfacing helper,
a lane blocked-signal row in `loop:state`, and the system-wide sweep for other silent-stall
sites) is tracked from this record. No decision-core verdict, Decision Envelope, or launch
claim is touched.

**Reversal / amendment.** The owner vetoes DR-054 by not merging, or reverses a merged form
by reverting the PR with the reversal date added here.

### 5. The mechanism, merged (2026-09-23)

The owner gave both lanes the same directive, and each built its own half. Asked how to
combine them, he chose **"Merge into one."** One system now carries DR-054:

- **The rule:** the canonical clause in every first-party agent
  (`scripts/check-agent-raise-hand.mjs`). The nine vendored agents stay byte-identical to
  upstream (agent-roster rule 5) and inherit the rule from CLAUDE.md, which the gate
  asserts.
- **The ledger:** `artifacts/raised-hands/<id>.json`, written by `scripts/raise-hand.mjs`
  (`hand:raise`, `hand:take`, `hand:clear`, and `raise`/`take`/`clear` ops in
  `lane:deliver`). A resolution must say what unblocked the hand.
- **The router:** `scripts/check-raised-hands.mjs` sends each hand to its org-roster role,
  the owner, a lane or a tool, or names it a GAP. It feeds `loop:state` and the Mac tick.
- **The detector and gate:** `scripts/raised-hands.mjs` raises hands automatically for
  stalls nobody reported: mail unread past 24h, sim requests pending past 48h, silent
  routines, and PRs red or idle. It fails preflight when one sits past 3× its limit
  with no hand covering it (CI only warns, since 2026-09-24; see below). It also counts, as a health line, how many stalls no agent
  reported.
- **The answer:** the `blocker-dispatcher` agent follows the `raised-hands` skill. It is
  read-only and returns a dispatch plan. Auto stalls route by `docs/agent/hand-routing.json`.
  Every route must name an agent or skill that exists, or the gate fails. GAPs are
  specified by the dispatcher and created by the agent-platform-steward.
- **The owner's page:** `.github/workflows/raised-hands.yml` keeps one issue labelled
  `raised-hands` current every hour, and comments only when a hand is new. A daily
  `hands-watch` job in `scheduled-verification.yml` fails if that issue goes stale.

**CI warns, preflight fails (2026-09-24).** The owner said "just get it done" and
delegated the call; the cloud lane's recommendation was applied. In CI the stall half of
`node scripts/raised-hands.mjs --check` now runs with `--warn`. It prints each stall as
`WARN (would fail locally):` and exits 0. Why: a stall is another lane's clock. When the
Mac sent no heartbeat for 9 hours, mainline and every later PR went red. Heartbeat pushes
are paths-ignored, so the red stayed until someone pushed again. The register's own
integrity still fails CI under `--warn`: an unreadable hand, a route naming a missing
agent or skill, or a sim gate that printed nothing. Local `scripts/preflight.mjs` stays
fatal on stalls. `scripts/check-preflight-ci-parity.mjs` records the weakening in
`CI_WARN_ONLY` and fails on an undeclared or stale `--warn`. **Reversal:** delete `--warn`
from the review-hub-ci.yml step and its `CI_WARN_ONLY` entry.

## DR-057 — A preflight step this machine cannot build natively may be recorded in the live evidence from an amd64 Linux VM run on the SAME tree, bound fail-closed to the HEAD sha and a clean working tree; anything less attests nothing (Mac lane, 2026-09-25)

**Status: ADOPTED — a change to what the evidence emitter may record, so it gets a record before it lands (intake rule 3: anything that changes how green is certified).**

**Question.** The readiness figure (DR-036) is the lowest of three measured dimensions, and dimension (b) is the share of the launch profile's bound proofs/steps that `artifacts/live-evidence/mac-run.json` records as current. The only lane that can mint that file is this Mac. On arm64 macOS the workspace strips every native bundler binary except linux-x64-gnu, so `Build (all packages)` and `Browser E2E (review console, website, admin)` are structurally excluded here (`scripts/lib/platform-native-build.mjs`); the E2E step is a launch binding, so it is never recorded as passed and the figure's ceiling on this machine is 19/20 — the "5% gap" the owner asked about. Is there an honest way for the Mac to record those steps, or does the ceiling stand?

**Grounding.** Measured on 2026-09-25 inside the amd64 `node:22` VM that `scripts/mac/linux-web-build.sh` already runs (Apple `container`, user-level install, read-only mount + copy): `pnpm install --frozen-lockfile` → `playwright install --with-deps chromium` → `pnpm run build` → `CI=1 pnpm --filter @workspace/scripts run test:e2e` printed `53 passed (1.9m)` and `e2e exit=0 in 121s` — the same two steps the Linux CI job runs, on the same bytes, under the same platform the binaries were kept for. What CI certifies on Linux this Mac can now certify in a Linux VM. What it must not do is let a VM run of SOME tree stand for THIS tree.

**The call.**

1. A native-build step may be recorded in `proofs.steps` only from a **native-build attestation** (`scripts/lib/native-build-attestation.mjs`, schema `signalgrid-native-build-attestation/v1`) that the VM script writes ONLY after a fully green `--e2e` run, OUTSIDE the tree. The emitter binds it fail-closed: schema and `status: "passed"` exact; `treeSha` equal to the Review-Hub HEAD at mint; `treeClean: true` sampled on the host BEFORE the VM launched (untracked included — the sim-result provenance rule) AND the tree clean again at mint; `steps` a subset of the registered `needsNativeBuild` names. Any binding that fails attests nothing, the step stays in `preflightCoverage.stepsNotRun`, and the reason is printed. An unknown never loosens the answer (golden rule 2).
2. The attestation never carries a digest. The emitter computes the attested step's `sourceDigest` exactly as it does for a natively-run step, so a stale attestation cannot read as current when the step's sources move; the recorded step carries `attestedBy` so a reader can tell the two provenances apart, and `preflightCoverage.nativeBuildAttestation` names the sha, the run time and the runner.
3. `node scripts/verify-all.mjs --require-mcp --emit-evidence --vm-native-build` runs the VM half itself on darwin when the steps are excluded and ignores the flag where they build natively; the `evidence` sim operation carries the flag, so the cloud's re-mint requests and the tick's objective loop (DR-056) get the full figure without anyone typing it. A VM failure never aborts the mint: the steps stay excluded and the note says why.
4. Dimension (b) is unchanged: it still counts only steps recorded passed against the current manifest fingerprint. Nothing here changes what may be CLAIMED to ship; the launch-claims gate, the launch profile and the publication boundary govern that as before. This is the emitter recording a real run of the real steps, not a new certification.

**Evidence.** The VM trial quoted above; `node scripts/lib/native-build-attestation.mjs --self-test` (15/15: absent, wrong schema, failed status, other sha, dirty at launch, dirty at mint, unregistered name and malformed steps each attest nothing); the self-test registered in `scripts/preflight.mjs` and mirrored in CI with `node scripts/check-preflight-ci-parity.mjs` green; the first `--vm-native-build` mint on this Mac and the readiness figure it produced, quoted in the PR that carries this record.

**Reversal.** Delete this record, `scripts/lib/native-build-attestation.mjs` and its preflight/CI rows, the `--e2e`/`--attest` arms of `scripts/mac/linux-web-build.sh`, the `--vm-native-build` arm of `scripts/verify-all.mjs` and the flag in `scripts/lib/sim-operations.mjs`; re-mint the evidence on the Mac and the figure returns to its 19/20 ceiling here, which is the honest number without a Linux run. A weaker binding (skipping the sha, the clean check or the recomputed digest) is not a reversal but a fail-open, and needs its own record.

## DR-058 — Puck 6: a `device_returned` bound to the holder's own credential closes custody without `CUSTODY_REMOVED`; an unauthorized seat release is a torn removal; every unbound return keeps custody open — a deferred design target (cloud lane — proposal, 2026-09-25)

**Status: PROPOSAL — decision-core behaviour, not claimed as current and not Limited GA until merged.** This record changes what `puckVerdict` (`lib/signalgrid-core/src/attach.ts`) returns for a removed credential once the release reading and the return binding are known, and it adds one lifecycle event type to the audit vocabulary. The custody family stays `deferred` in `scripts/launch-profile.mjs`; nothing here claims it ships. The owner approves by merging the one PR that carries this record, or vetoes by not merging (the DR-051 pattern that DR-055 item 4 names for rows Puck 6, 8 and 9).

**Context.** DR-055 records the owner's 2026-09-23 flow: *return is docking*. `docs/SESSION_PUCK_HARDWARE_HYPOTHESIS.md` (the *Candidate fixture rows* table) and BUILD_BACKLOG row *Puck 6* name the gap (all of it a deferred design target): under PR #1005's live attach rules a planned end-of-shift return reads as `removed`, restricts with `CUSTODY_REMOVED`, and — because that live row has no resolution descriptor — escalates, so every shift change would read as an incident. The event contract already names `device_returned` (`lib/event-contract/src/types.ts`) and the timeline detector already reads its absence as "still out"; nothing bound the event to the credential that checked the device out, and `puckVerdict` knew only attached, removed and unknown.

**The question this settles.** What a removal grades to once the receiver says HOW the seat released and the ledger says WHAT the return binds to — and which of those readings may close custody (a deferred design target until merged, and deferred in the launch profile after).

### 1. The rows (deferred until merged)

Deferred until merged. `PuckSituation` gains two inputs, both with a quiet `not_applicable` so every existing row grades exactly as before:

- `release: authorized | unauthorized | unknown | not_applicable` — how the seat released, as the receiver reported it. A tamper or seat-break reading is `unauthorized`.
- `returned: holder | other_credential | device_absent | unknown | not_applicable` — what a `device_returned` binds to, produced by the new pure `bindReturn(reading, holderCredentialRef)`: the holder's own credential **with a device sensed in the bay** is the only `holder`; no device in the bay is `device_absent` whatever credential carried it; an unreadable credential, unreadable bay sensing, or a holder the ledger cannot name is `unknown`; no return is `not_applicable`.

Graded most-restrictive-first, below the torn-removal row and above the walk-away row (deferred design target — the custody family is not shipping):

| Situation (credential `removed`; deferred design target) | Verdict | Reason code |
| --- | --- | --- |
| forced/torn removal (unchanged) | `deny` | `CUSTODY_TORN` |
| seat released with no authorized release | `deny` | `CUSTODY_TORN` |
| release reading present but unreadable | `deny` | `CUSTODY_RELEASE_UNKNOWN` |
| return carried by another credential | `deny` | `CUSTODY_RETURN_UNBOUND` |
| return claimed, no device sensed in the bay | `restrict` | `CUSTODY_EXCEPTION` |
| return the ledger cannot read | `restrict` | `CUSTODY_RETURN_UNKNOWN` |
| return bound to the holder's own credential | `restrict` | `CUSTODY_RETURNED` — custody closed, session ended, nothing to escalate |
| authorized release, no return (an ordinary walk-away; also the default) | `restrict` | `CUSTODY_REMOVED` (unchanged) |

And one row while the credential is still **seated** (deferred, like the rest): any return reported at all is two planes disagreeing and grades `step_up` / `CUSTODY_STATE_CONFLICT` — it never closes custody and never grants.

### 2. Why it satisfies golden rule 2 (fail-closed, deterministic)

- **Deterministic.** Pure functions of the situation; the instants are the caller's, as before.
- **Fail-closed, both ways (deferred design target).** No return can soften a torn or unauthorized release (those rows sit above every return row). No release reading can turn a holder's return into a walk-away (the holder row sits above the walk-away row). Every *unreadable* input lands on a value that keeps custody open — an unreadable release raises to the torn rung ("nothing rules out a torn removal"), an unreadable return stays a removal ("read as still out"). The default `not_applicable` on both inputs reproduces today's matrix row for row, so a receiver or ledger with no such channel is neither loosened nor stepped up on day one — the DR-043 `not_applicable` convention.
- **Truthful (and deferred).** `CUSTODY_RETURNED` is still `restrict`: the session it authorized is over. It is the *resolution* that differs — a planned return is not an incident — and the reason code says so, which is what the live row cannot yet say.

### 3. The audit vocabulary and the live gate

Deferred until merged: `AUDIT_EVENT_TYPES` gains `dock.returned` beside `dock.removed` (15 → 16; the puck-lifecycle subset 8 → 9), because recording a return as `dock.removed` is the conflation this row removes; the core proof's census moves in the same change, never loosened. The live `/v1` rule `attach-removed` (`lib/signalgrid-core/src/policy.ts`) is **unchanged** and carries a resolution note: it has no release/return evidence field to match on yet, so it stays the stricter reading and escalates every `removed` until such a field exists — a separate row, because it moves the evidence schema.

### 4. Proof and scope

Deferred design target, proven offline: `proof:decision-cascade` (already registered) gains ten matrix rows (18 → 28), eight `bindReturn` assertions — including that every non-holder binding keeps custody open and that a bound holder return grades `CUSTODY_RETURNED` end to end — and the `dock.returned` census check; `proof:signalgrid-core` pins the census at 16 / 9. `CORE_NORMALIZATION_VERSION` moves 24 → 25 by its generator. Nothing in `native/ios` moves (`puckVerdict` has no Swift twin; DR-043).

**Reversal / amendment.** The owner vetoes by not merging, or reverses a merged form by reverting the one PR with the reversal date added here; rows Puck 7–9 (deferred) build on these inputs and would revert with it.

## DR-059 — Estate posture ages at decision time, and a refresh retracts what the source stopped reporting (cloud lane — proposal, 2026-09-26)

**Status: PROPOSED — decision-core behaviour, so the owner decides by merging the PR that carries this record or vetoes by not merging it (the DR-051 pattern DR-055 item 4 names). Nothing here changes what may be claimed to ship; the custody, location and shift families stay deferred.**

**Question.** The 2026-09-25 verdict-core audit read (plan row 8, PR #1077) reproduced two fail-closed inversions on the estate path — the path `SignalGridCore.fromEstate` and `refreshEstatePosture` serve on `/v1` in estate mode. (1) Posture freshness was stamped ONCE, at sync, against the sync clock, and `buildEvidence` was handed no clock, so a device read fresh and never refreshed decided as fresh forever: under policy v2 a Graph-shaped record already `40` days old at read restricted with `POSTURE_STALE_STRICT`, while the same device read fresh and then aged `40` days with no refresh stepped up with no stale code, and with `encrypted`/`osSupported` in the spec it allowed both times. The refresh loop is off unless `SIGNALGRID_ESTATE_REFRESH_SECONDS` is set, and a failing loop keeps the last good posture, so this is the default deployment. (2) `runPostureSync` upserted and never retracted: a refresh that omitted `encrypted` kept the old allow with a `success` run; a device dropped from the feed kept its verdict on a `healthy` connector; a refresh carrying `[]` was a healthy success that re-affirmed every prior answer. The connector's own comment and the `FixturePostureRecord` doc said "absent evaluates as unknown" — true only on the first sync. Golden rule 2 says an unknown, stale or missing input raises assurance, never lowers it; both paths lowered it by keeping an affirmative the source no longer stood behind.

**Grounding.** Every reproduction above was run by the lane on `8fdc143c` before recording (`docs/agent/EVIDENCE.md`, 2026-09-26 entry: `R1 +40 days, no refresh, a: allow TRUST_ESTABLISHED`; `R2 refresh w/o encrypted -> run success a: allow TRUST_ESTABLISHED` against the control `R2 control boot w/o encrypted: step_up`; `R3 empty refresh +40d: success healthy`; `R4 b omitted from refresh: success healthy b: allow TRUST_ESTABLISHED`). The estate-refresh proof's own claim 3b ("a refresh with no records processes nothing and normalizes nothing") could not fail for `[]` by construction — the counters are zero whatever the run reports.

**The call.**

1. **Posture ages.** `buildEvidence` takes the decision instant (`decision.ts` passes `createdAt`, the injected clock). `readFreshness` folds each `posture_freshness` reading's own age — `classifyFreshness(signal.observedAt, nowIso)` with the same `FRESH_WINDOW_HOURS`/`STALE_WINDOW_HOURS` the sync uses, now exported from `util.ts` so the two sites cannot drift — worst-wins with the value the sync stamped. A stamp the clock cannot place classifies `unknown`, which only tightens. Callers that pass no instant (older call sites, proofs of the stamped path) keep the stamped value: the status quo, never a loosening.
2. **A refresh retracts.** A sync after the connector's first is a refresh. On a refresh, every category this connector previously reported for a device and did not report this run — a fact omitted, or a device dropped from the feed — is re-put with value `null` at the run instant; every evidence reader folds `null` to `unknown`. Boot has no prior run and retracts nothing, so the first-sync snapshots the migration proof pins are untouched. The signal id is unchanged (connector, subject, category), so the retraction overwrites in place.
3. **An empty refresh confirms nothing.** A refresh carrying no records is `partial` on a `degraded` connector, never a healthy `success`; its note says nothing was confirmed and how many facts were retracted.
4. The simulator (`lib/signalgrid-simulator`) and its byte-faithful iOS port do not run the estate sync and are untouched. `CORE_NORMALIZATION_VERSION` moves by its generator (24 → 25 on this branch; the generator's hold/bump rule reconciles with any other bump that lands first) and the committed Room Entry console bundle is rebuilt by `pnpm run build:room-console`.

**Evidence.** `pnpm run proof:estate-refresh` → `summary=pass (24/24)` with the new claims: `…and it is PARTIAL on a DEGRADED connector, never a healthy success`; `…and it retracts: the verdict after an empty refresh is not the allow the last real read earned`; `a refresh that omits encryption retracts it — the verdict leaves allow` with its control `reporting encryption again restores allow`; `forty days with no refresh: the posture read fresh at sync no longer allows` with its control `a fresh refresh after the gap restores allow`. `pnpm run proof:signalgrid-core` → `Assertions: 597/597 passed`; `pnpm run proof:decision-cascade` → `summary=pass (100/100)`; `pnpm run proof:signalgrid-simulator` → `102/102`. The two BUILD_BACKLOG rows of 2026-09-25 that carried the findings read PROPOSED and close on the owner's merge.

**Reversal.** Revert the PR that carries this record and add the reversal date here. A partial reversal — keeping the stamped-at-sync freshness but not the retraction, or the reverse — reopens the corresponding inversion and needs its own record naming which affirmative the product will keep standing without the source behind it.

## DR-060 — The brain delegates; the cycle learns: the coordinating session dispatches every stage it can to a cheaper tier, every incident a cycle hits becomes a recorded lesson with a landing place, and capability grows by adding MCP servers and APIs through intake (owner-directed 2026-09-26)

**Status: ADOPTED — owner-directed doctrine, landed by the cloud lane under DR-037.** The pull request touches `scripts/**`, `.github/workflows/**` and this file, which `scripts/check-owner-gated-surfaces.mjs` classifies as safety machinery; the lane merges it under DR-037's five conditions, naming the gating check-run id in the PR body, and the owner reverses it by this record's own Reversal clause below.

**Context.** DR-047 (2026-09-12) set the tier ladder: Haiku for bulk mechanical work, Sonnet for reads, verification and building, Opus for judgment, and the creative tier never on an engineering stage. On 2026-09-26 the coordinating session, running on that creative tier, still wrote patch scripts, PR bodies and commit messages and parsed a CI job listing itself. The cycle hit six incidents: on 2026-09-26 an orphaned api-server holding a test port, a hand-picked gate subset that missed what CI caught, two waiters deadlocked on each other's command lines, a container restart that killed every chain, and the coordinator doing bulk work; on 2026-09-25 a port collision on the Mac. Each was fixed in the moment and none was written down in one place the next cycle reads as its lessons.

**The question this settles.** What "be the brain" means concretely: which stages the coordinating session may run itself, how an incident becomes something the next cycle cannot repeat, and how the system's reach grows without crossing the lines DR-020, DR-029 and DR-047 hold.

**The directive (owner, in his own words, 2026-09-26).** "Ok I need to make myself perfectly clear when I’m asking you to be the 🧠 you have the ability to expand to other 🧠 to do other tasks the can be done at lower token cost and model so everything in the cycle is building and improving on it on self which keeps learning its own behaviors and learning new skills to adapt to the brain 🧠 and expand other capabilities to higher limits with more MCP and API expansion."

**What the coordinating agent controls, and what it does not.**
- The AGENT controls: which stages it dispatches and to which tier (DR-047 rule 1); whether each incident gets a lessons row the same session; which tools it reaches for before a hand read; which intake rows it opens for a new server or API.
- It does NOT control: its own primary model (DR-047 rule 6 — the owner's CLI setting); installing a server or credential on a machine (a person's user-scope config, `docs/MCP_AND_SKILLS_LANE_PARITY.md`); a new platform, vertical or hardware (DR-020's rule, the owner's call); merging safety machinery (the owner).

**Decision.**
1. **Spec, review and gate design run on Opus; the coordinator dispatches everything else.** Per DR-047 rule 2, the creative tier never runs an engineering or review stage, so a coordinator on Fable / Mythos dispatches spec, review and gate design to an Opus spawn as well, keeps the conclusion, and runs no stage itself; a coordinator on Opus (the owner's CLI setting, DR-047 rule 6) may run those three itself. Patch scripts and other mechanical edits, measurement reads, verification and building go to Sonnet; log and job-list parsing, gate runs and doc regeneration go to Haiku, as DR-047 rule 2 already says. The one addition: PR bodies and commit messages, which DR-047 did not name, go to Haiku. The stage table is in `.claude/skills/orchestrator-over-workers/SKILL.md` ("Stage table — the coordinator runs none of the bulk", under "Which model runs a stage"). A stage run on the wrong tier is a defect, recorded as a lesson.
2. **Every incident becomes a lesson with a landing.** A failed gate, a stuck waiter, a lost chain, a wrong figure or a missed rule gets a row in `docs/agent/LESSONS.md` the same session: the incident, the evidence, and a landing — a gate, a skill rule, a script change, a backlog row, or "recorded only" with the reason. `scripts/check-lessons.mjs` enforces the shape in preflight and CI and REPORTS, not fails, lessons still pending more than 14 days after their date (day one; a later record may make it fatal).
3. **Capability expansion is in scope, through intake.** A new MCP server or API the brain can use goes through `docs/agent/RESOURCE_INTAKE.md` and the `tool-evaluation-by-use` skill, and is dispositioned in `docs/agent/mcp-roster.json`; it is registered at user scope, never committed to the tracked `.mcp.json`, which names only `signalgrid-mcp`. A new platform still needs its own decision record first (DR-020's rule). Where a tool call exists — the repo's own `signalgrid-mcp` server, the GitHub MCP — the coordinator prefers it over a hand read.
4. **The decision-path boundary is untouched.** This record governs how the build lanes use models and tools. DR-029's gateway boundary and DR-047 rule 7 keep every model, Claude or otherwise, and every added server out of the deterministic decision path (`lib/*`, `/v1`). Neither is relaxed.
5. **Claim discipline is unchanged.** Nothing here is a buyer-facing claim; the launch-claims gate, the launch profile and the publication boundary govern what may be said to ship, as before.

**What no gate can observe.** Which tier ran a stage inside a session is invisible to every check in this tree. The record of it is the `TIERS THIS SESSION` line in the `docs/agent/LOOP.md` STATE block, written honestly each session, including the stages the coordinator ran itself. Rule 2 is only half observable: `scripts/check-lessons.mjs` checks each row's shape and that a landed row names something checkable, but no check can see an incident that never got a row, or whether a row's evidence supports it. The ledger's completeness rests on the LOOP END ritual.

**Evidence.** The lessons L1–L7 in `docs/agent/LESSONS.md`, each with its quoted output or path. With this record, `scripts/preflight.mjs` runs `scripts/mac/free-test-port.sh` first on every platform in orphans-only mode (a planted orphan, ppid 1, whose argv carries this tree's api-server path is reaped; a live one with a running parent, a sibling checkout's orphan and an unrelated process survive). That reap would not have prevented L1, whose orphans sat in another worktree; L1's cause landed as a skill rule, and its root cause (the fixed ports in `artifacts/api-server/test/oidc.test.mjs`) is an open backlog row. L7 records that this record's own PR broke its stage table on day one. `node scripts/check-lessons.mjs --self-test` plants each failing row shape and asserts it fails.

**Consequences.** The coordinator's own tier is spent on specs and review. Every cycle leaves its mistakes where the next one reads them, and a lesson without a landing is visible in the gate's report. The open slices are backlog rows: the scripted measurement tranche (L2's landing), a per-lane, per-skill MCP roster with a derived tool count (rule 3's first slice), and ephemeral ports for the OIDC test (L1's root cause).

**What does not change.** DR-047's tiers and fallback rules (rule 1 assigns two stages DR-047 did not name and re-maps none), DR-054's raise-your-hand law, DR-056's objective loop, the verdict enum, the determinism invariant and the Decision Envelope.

**Reversal / amendment.** The owner reverses this by reverting the pull request that carries it, with the reversal date added here. Amend rule 1 and the SKILL table together, as DR-047's own reversal clause requires of its rules and SKILL section. Making the 14-day report fatal is an amendment and needs a line here saying so.

## DR-061 — Lanes may merge decision-path PRs under stated conditions; the Mac runs an unattended build session that opens PRs and never merges; the Swift ports may take a literal parity re-port the owner has ruled on, #1118/#1121 first (owner-directed 2026-09-29)

**Status: PROPOSED — takes effect when the owner merges the pull request that carries it.** This record touches `docs/DECISION_RECORDS.md`, which rule 2 below keeps with the owner, so no lane merges it.

**Context.** On 2026-09-29 the owner opened a Claude Code session with: *"Please build the whole system using the brain why isn't this happening as I expected like I'm trying to get this done."* Three things held the build: every PR that touches the decision path waited for his merge; nothing was built unless a person opened a session; and PR #1118, which ports one TS engine rule into the iOS engine, was blocked by golden rule 1. The session put three questions to him and he chose one option on each. His answers are below, verbatim (the option label, then the option text he selected).

**The owner's answers (2026-09-29, verbatim).**
- (a) Q: *"About 10 decision-path PRs wait for your merge (#1153, #1146, #1083, #1050, #1118…). You're the bottleneck. What do you want?"* A: *"Delegate to the lanes (Recommended) — Lanes may merge decision-path PRs when CI, preflight and an Opus review are green. Needs a new decision record."*
- (b) Q: *"Nothing builds unless a person opens a Claude session. Should the Mac start a build session by itself every few hours when the brain has a buildable task? This uses your Claude usage."* A: *"Yes, build it (Recommended) — The brain builds its top task unattended and opens PRs."*
- (c) Q: *"PR #1118 edits the iOS DecisionEngine.swift to add one rule the TS engine already has, copied literally. Golden rule 1 bans behavior edits there. Allow it?"* A: *"Grant exception (Recommended) — Swift port catches up to the TS engine. Unblocks #1118 and #1121."*

**The question this settles.** Who may merge a PR that `scripts/check-owner-gated-surfaces.mjs` classifies as DECISION_PATH, and on what evidence; what still needs the owner's merge; what the Mac may build with no session open; and whether the byte-faithful Swift ports may take a behavior change.

**Decision.**
1. **A lane may merge a DECISION_PATH PR only when ALL of the following hold on the current head.** Otherwise it waits for the owner.
   - All five DR-037 conditions hold (`.claude/skills/landing-under-dr-037/SKILL.md`). This includes condition 5, which already decides which lane may merge which PR. This record widens what a lane may merge, not who merges.
   - An adversarial review of that head, by an Opus-tier agent that did not author the change, found no unresolved blocking finding. The PR body quotes the review's verdict and names the reviewer's model.
   - The PR body quotes an executed counterexample: a command, the line it printed on the base (failing) and on the head (passing).

   A condition nobody can show is not met. A review or a counterexample on an earlier head is not one on this head. The PR body says, under "Owner decision needed": *"DECISION_PATH: merged under DR-061 with check run <id>"*.
2. **These stay the owner's to merge. DR-061 delegates nothing on them:**
   - `docs/DECISION_RECORDS.md`
   - `docs/agent/objective.json`
   - the launch profile, including `docs/LAUNCH_PROFILE.md`, `scripts/launch-profile.mjs`, `scripts/launch-profile.d.mts`, `scripts/check-launch-profile.mjs` and `scripts/src/launch-profile-proof.ts`
   - the launch-claims gate, including `scripts/check-launch-claims.mjs` and its two ratchets, `docs/agent/launch-claims-docs-ceiling.json` and `docs/agent/launch-claims-retired-labels-ceiling.json`
   - the publication boundary, including `docs/PUBLICATION_BOUNDARY.md`, `scripts/publication-boundary.mjs` and `scripts/check-publication-boundary.mjs`
   - every path `scripts/check-owner-gated-surfaces.mjs` classifies OWNER_RESERVED — among them pricing and positioning, the buyer-facing site and outreach, `README.md`, LICENSE/NOTICE, the compliance and threat-model documents and `docs/COST_MODEL.md`. The owner delegated decision-path code, not buyer copy or price.
   - the golden rules in `CLAUDE.md`
   - any change to `native/ios/EnterpriseShell/Services/DecisionEngine.swift` or `AppWorkflows.swift`, except a literal parity re-port the owner has ruled on in a decision record

   The list is by path, not only by classifier category. The classifier puts the records file and the objective under SAFETY_MACHINERY, puts the gates under `scripts/**`, and does not classify `CLAUDE.md` at all (until #1133), so a lane must not infer "mergeable" from a category. A PR that touches one of these paths is the owner's to merge in whole — a DECISION_PATH change riding with a price edit is the owner's. This narrows a practice: DR-060's own PR, which added a record, was merged by a lane under DR-037. From this record on, a PR that adds or edits a record waits for the owner, as DR-037's "It still does not: edit `AGENTS.md` or a decision record on its own authority" already implied. Rule 2 amends DR-037's "What stays owner-gated" list by reference, not in place.
3. **Golden rule 1: the first owner ruling (answer c).** The rule's text is unchanged. The exception covers only these literal re-ports of TS rules already on mainline:
   - PR #1118 (also carried by #1121): `DecisionEngine.swift` gains `hasUnauthorizedRemoval` from `lib/signalgrid-simulator/src/decisionEngine.ts`: an undock while no signal asserts an active session raises `CUSTODY_EXCEPTION`, as the TS engine already does.
   - PR #1121: `AppWorkflows.swift` gains two things from `lib/app-workflows/src/index.ts`. The first is the scoped step-up release (`stepUpSatisfiedActionKeys`). The second is the unknown-vertical confirmer fallback, `"an authorized confirmer"`. The owner's question named only the engine rule; his answer named #1121 as well, so its planner hunk is covered as a literal re-port and nothing more.

   The ruling covers those hunks as reviewed at #1118 head `8f97bb73` and #1121 head `2848a9a1`; any later change to them needs a fresh Opus review under rule 1. Both PRs still need every rule 1 condition. Both also need the native client suites that the landing skill names, and the shared vectors must replay green on the head. Any other hunk in those two files, and any later behavior edit, needs its own owner ruling, recorded as its own decision record.
4. **The Mac runs an unattended build session (answer b).** The session is scripts/mac/build-tick.sh, built on branch mac/auto-build-tick. It lands in its own PR, with its own row in `docs/agent/scheduled-routines.json` that this record authorizes. Once landed, it works like this:
   - It takes the top unclaimed task from the objective loop (`docs/agent/objective-state.json`, DR-056) and claims it by pushing an empty branch first.
   - The headless session only edits its own worktree and runs local checks, started with no git or GitHub credentials in its environment and with push, merge and `gh` commands deny-listed. The script, not the session, commits, runs `node scripts/preflight.mjs` and `pnpm run verify:breadth`, and pushes that one branch and opens its PR only when both are green.
   - Nothing in it merges, force-pushes or bypasses a hook. This is enforced by the environment and the deny list, not by an OS boundary: a session that deliberately wrote its own push script could still escape, so the claim rests on those layers plus the brief.
   - When it is stuck, it raises a hand (DR-054).

   Its runs use the owner's Claude usage, which his answer accepts. A PR it opens is merged, if at all, by a lane under rule 1. The tick authored the change, so the review must come from a separate agent.

   Rule 4 amends DR-056 §4 ("Mac derives and opens; cloud reviews, merges and consumes"): the Mac now also consumes `tasks[]`. A row with an open PR naming it, or a pushed `mac/build-row-<id>-*` branch, is claimed, and the build tick skips it; the cloud's forward-build cycle skips the same. Two lanes can still start the same row inside one cycle; the later PR is closed as superseded.

**What does not change, deliberately.** No deterministic auto-merge authorizer, and no routine whose own row does not say so, gains merge authority over the decision path. The rule 1 conditions rest on a model's review, so merging under them is the cloud lane's act (DR-037 condition 5).
- `scripts/brain-cycle-merge-decide.mjs` and `docs/agent/brain-cycle-config.json` still refuse DECISION_PATH outright, because no model output authorizes an unattended merge.
- `scripts/check-owner-gated-surfaces.mjs` still classifies the decision path as owner-gated for the autonomous loop.
- Every routine row in `docs/agent/scheduled-routines.json` keeps its own scope. That includes forward-build-cycle's "NEVER self-merges a product / launch-profile / launch-claims-gate / publication-boundary change". A routine's scope widens only when its own row is amended.

DR-037's conditions, DR-054 and the determinism invariant are unchanged, and DR-056's loop is unchanged except as rule 4 amends its §4. Nothing here changes what may be claimed to ship.

**Follow-up.** `.claude/workflows/land-branch.js` still writes "the cloud lane will not self-merge it" into a DECISION_PATH PR body, and its `klass` row in `.claude/workflows/README.md` still feeds that text; open PR #1133 moves that text into `scripts/lib/land-branch-gate.mjs` (its owner-decision text, as the file stands on #1133). All three belong to #1133 and are not touched here.

**Evidence.** No gate refuses a lane's merge of a DECISION_PATH PR. The rule lived in prose: the landing skill, `docs/LANE_COORDINATION.md` protocol item 7, `.claude/agents/blocker-dispatcher.md`, `.claude/skills/signalgrid/SKILL.md` (two places) and the project-manager charter in `docs/agent/agent-tiers.json`. The only code that refuses a decision-path merge is the unattended brain-cycle authorizer, and the landing workflow's PR-body text, which is left to #1133. Both code sites stay as they are. The PR that carries this record also points the five prose sites at DR-061 (each keeps rule 2's paths with the owner), so they and this record take effect together, when the owner merges it. The PR quotes the searches it ran and the self-test lines showing both refusals still hold.

**What no gate can observe.** No gate checks the rule 1 conditions. Whether the reviewer ran on Opus, whether it authored the change, and whether the counterexample really failed on the base all rest on the PR body quoting them. This is the same footing as DR-037's condition 2.

**Reversal / amendment.** The owner revokes any part of this with one line in chat. That part stops at the lane's next decision: decision-path PRs return to owner-merge, or the Mac lane stops the build session the same day. The next PR adds the revocation date here. Revoking one part leaves the others standing. A new golden-rule-1 exception is not an amendment. It is a separate owner ruling with its own record.

**Reconciliation note (2026-10-31, on owner acceptance).** DR-064 (rules 1, 2, 4, 9 and 10) makes the local second brain the primary executor and the cloud lane and Codex final inspection and landing on escalation. Rule 4 above (the Mac unattended build session, `scripts/mac/build-tick.sh`) therefore now reads subject to DR-064 rules 1, 4, 9 and 10: the brain places work, grants the host lock and hands work off, and the build tick is one registered channel, not the executor. In rule 1, who lands now reads subject to DR-064 rule 2 (cloud lands on escalation under DR-037's five conditions); its added review and counterexample conditions and rule 2's owner-only paths are unchanged.

## DR-062 — The product's scope is the whole company, legacy systems included; a declared workflow is standing approval, so the cascade acts automatically by default — changes to source systems included (owner-directed 2026-09-30)

**Status: ADOPTED** (the owner merged it; `docs/PURPOSE.md`'s header records the widening on 2026-09-30). Originally: PROPOSED — takes effect when the owner merges the pull request that carries it. It edits `docs/PURPOSE.md` (canonical under DR-020), its live mirrors and `CLAUDE.md`, which only the owner merges.

**Context.** On 2026-09-30 the owner, in a Mac Claude Code session, described the product as *"SignalGrid the worlds first smart automated orchestrator for all that want to bring modern era to legacy self indepent systems across the entrire company this company provides to solution to self run and automate all signals from any source and turn it into an actionable function on whatever platform the user is using the puck and it will do things automated or self driven all depending on the user and how smart the workflows and varables on the company itself using my product/solution."* The session then put questions to him. His answers, verbatim (the option he chose, then its text):

- Q (the session's question, paraphrased with the owner's go-ahead because its wording tripped the docs-sanity claim scan; his answer is verbatim): each company sets how far SignalGrid goes by itself — what should the default be when a company has not chosen? A: *"Fully automatic — SignalGrid acts on every decision unless a workflow says ask first."* (The session had recommended "Recommend, human approves".)
- Q: *"The product definition (PURPOSE.md) still says SignalGrid runs 'a building'. Your words say 'the entire company' and legacy systems. Widen it?"* A: *"Widen to the company (Recommended) — Update PURPOSE.md and its copies to 'the whole company, including legacy systems'. You merge that PR."*
- An Opus review then found that "fully automatic" contradicted `docs/PURPOSE.md`'s rule *"Nothing in the cascade may **execute** a change on a source system without a recorded human approval"*, which the first question had not shown him. He was asked: *"Your rules (PURPOSE.md) say: 'Nothing in the cascade may change a source system without a recorded human approval.' Your 'fully automatic' default conflicts with that. Which do you want?"* A: *"Fully automatic, everything — An admin's declared workflow counts as the approval, so SignalGrid also changes systems (revoke, lock, erase) on its own. The PURPOSE rule is rewritten."* (The session had recommended "Auto, but changes need approval".)
- Q: *"CLAUDE.md (the rules every AI agent here reads) also describes the product as 'the systems a building runs'. Update it to 'a company runs, legacy systems included' in the same PR?"* A: *"Yes, update it (Recommended) — One line changes, so every agent sees the same product definition."*

(His other answer that day, "One-command live demo", is a build priority, not a product rule; it is being built.)

**Decision.**
1. **Scope.** `docs/PURPOSE.md` §2's product sentence reads "the systems a company already runs … the legacy ones never built to talk to each other included" — "never built to talk to each other" is from his vision's "legacy self indepent systems". §2's second paragraph and the "Source-agnostic" paragraph say the company is the scope; DR-035 item 1 carries an amendment marker. The copies change with it: `docs/POSITIONING.md`, `artifacts/signalgrid-web/index.html` (meta description), `docs/SIGNAL_SOURCE_CATALOG.md`, `docs/OPERATIONAL_HEALTH_DEX_LAYER_STRATEGY.md`, `CLAUDE.md`, the seven live research documents that quote or cite §2, and `scripts/check-product-framing.mjs`'s self-test probe. Kept on purpose: the bannered `docs/research/STRATEGIC_BUYER_PARTNER_PITCH_PACK.md` (SUPERSEDED), the dated `docs/agent/ORG_SELF_EVALUATION_2026-09-12.md`, and `artifacts/signalgrid-web/src/pages/About.tsx`, whose "shared and mobile work environment" wording is the Limited-GA launch scope, not the product scope. No gate checks a "§2, verbatim" claim; the drift report reads only "SignalGrid is …" sentences. "World's first" is the owner's ambition and is never a product claim: `docs/PURPOSE.md` forbids claiming a moat and asserting the competitive seam is unowned as settled fact.
2. **Autonomy — a declared workflow is standing approval.** An administrator who declares a workflow records, by declaring it, the approval for every action that workflow names. When a company has not chosen otherwise, its declared workflows act automatically: tickets, notifications, verification AND changes to source systems (revoke, lock, suspend, erase requests) run without a person approving each one, unless the workflow declares *ask first*. `docs/PURPOSE.md`'s two-rules paragraph is rewritten to say so. This answers the question DR-055 item 5 left to the owner: an erase, revoke or suspend request named in a declared workflow runs under that workflow's standing approval; one no workflow names stays one-at-a-time and approval-gated. DR-055 3(iv) stands — the MDM erases; SignalGrid requests, and never writes lists, records or credentials.
3. **A deliberate owner exception, acting only.** Defaulting to automatic when a company has declared nothing gives the answer with less human oversight from missing configuration — the shape DR-045 item 1 and DR-055 6(i) refuse for VERDICTS. That refusal is unchanged: this exception covers only what the cascade does after a decision, never the decision. A later fail-closed audit must not "fix" it; the owner chose it knowing the rule it replaces.
4. **Building it.** The per-company, per-workflow autonomy setting (`automatic | ask first`, default `automatic`) is a new tenant input, built as its own change after this record lands; until then every existing approval step (for example `approveRemediation` in `lib/signalgrid-core/src/engine.ts`) is unchanged.

**What does not change.** The decision itself: deterministic, fail-closed, policy-versioned (golden rule 2) — an unknown, stale or missing signal still tightens the verdict, and an unreachable or unknown downstream system still refuses. An action whose own preconditions cannot be verified is refused, never run on a guess. Read before write: the first deployment of any source is read-only (`docs/PURPOSE.md` "Architectural prerequisite" and its forbids line "Write access to a source system on first deployment"); the owner's answer did not address it, so it stands until he says otherwise. Learning only proposes (DR-035). DR-019 (no category label), DR-020 (PURPOSE.md is canonical), and what may be CLAIMED: the launch-claims gate, the launch profile and the publication boundary — `docs/PURPOSE.md` still forbids claiming autonomous remediation until those say it ships.

**Reversal / amendment.** The owner reverses any part with one line in chat or by reverting the pull request that carries this record, with the date added here. Changing the autonomy default, or making first deployments writable, is an amendment and needs a line here saying so.

## DR-063 — The brain ecosystem: per-repo instructions, labeled ingestion, one MCP plane, per-repo triggers (owner-directed 2026-10-01)

**Status: PROPOSED — takes effect when the owner merges the pull request that carries it.** Rules 2, 5 and 6 name steps only the owner can take. The three slices in rule 1 stand on their own: each strengthens a gate this repository already runs and none reaches another repository. Slice (a) is open PR #1356 (a fix for a relative-path origin reading as clean is in flight) and slice (c) is open PR #1354; each lands under DR-037 on its own, and this record is merged after them. Slice (b) rides in this pull request because its gate names this record. The owner answered the per-repository question for signalgrid-mcp on 2026-10-01 (rule 2) and approved this record and the `CLAUDE.md` line in his own words.

**Context.** On 2026-10-01 the session asked the owner whether the other repositories should get "sub-brains". He answered by pasting a four-point summary of Cole Medin's video "You Built Your AI Second Brain. Now What? (Here's How to Evolve It)" (YouTube, 16:06, uploaded 2026-09-16, https://www.youtube.com/watch?v=mjQlZrteMIY). His pasted summary, verbatim:

- *"Local Instructions (claude.md): Define the specific role, goals, and technical boundaries for the AI agent inside each repository folder."*
- *"Ingestion Labeling: Tag data from each repository with clear source and security labels so your central brain can query it accurately without leaking context."*
- *"MCP Integration: Connect each repo's local context to a unified Model Context Protocol server so your primary strategist agent can execute tasks across multiple codebases concurrently."*
- *"Workflow Triggers: Set up automated background tasks (like issue fixing or pull request reviews) tied specifically to that repository's state."*

The session recorded what he wants underneath it (a paraphrase, not his words): the company operated by scales of brains (Opus for judgment, cheaper tiers for building, bots for chores), fewer concurrent sessions, and model choice the system manages per stage.

The source covers less than the summary does. It was read on 2026-10-01 from the video's description, chapter markers and the platform's own captions. Nobody watched it, took frames or transcribed it locally. The video describes one central team brain: a single table fed from chat, repositories and docs, a label on every row at ingestion, the database enforcing those labels on every read, and one remote MCP server with read tools and a per-person token. Against the summary:

- **Labeling:** supported.
- **MCP:** partly supported, as one central read-only server only.
- **Per-repository instruction files:** not shown.
- **Repository-tied triggers:** not shown.

The last two are the owner's own additions, and this record decides them as his.

**What the tree had on 2026-10-01 (`bd827bb0`).**

- **Instructions.** This repository has `CLAUDE.md` and `AGENTS.md`. The signalgrid-mcp repository has neither. DEV (archived on GitHub) has a one-line placeholder `AGENTS.md`.
- **Labels.** No source or security label existed on cross-repository data. `scripts/scan-estate-citations.mjs` hardcoded `/workspace/*` and reached 1 of 7 repositories on the Mac.
- **MCP.** Two first-party MCP servers ran in Mac sessions:
  - this repository's 16-tool server (`artifacts/mcp-server`), which is rostered;
  - the sibling's 22-tool macOS posture server (registered as `signalgrid-macos` by `mac-kickoff.sh`), which had no entry in `docs/agent/mcp-roster.json`. Two skill grants credited its purpose to the 16-tool server instead.
- **Triggers.** No workflow in this repository ran a model on an issue or pull-request event.

**The question this settles.** Which of the four points SignalGrid adopts across its seven repositories, what lands now in this repository, what waits and for what, and which steps only the owner can take.

**Decision.**

1. **Adopted in this repository only — as the three pull requests above, not as landed fact until each merges.**
   - (a) `scripts/scan-estate-citations.mjs` also looks for a repository beside this checkout when its `/workspace` path is absent.
     - It scans a sibling only when that sibling's `origin` names the expected repository.
     - It keeps every unreachable or unconfirmed repository NOT SCANNED, never counted clean.
     - It reports an archived repository's broken citations without gating on them, the same way it already treats an upstream fork.
     - Its `--self-test` runs in preflight and CI.
   - (b) `docs/agent/mcp-roster.json` gains a `signalgrid-macos` entry, with a Mac lane grant, and the two skill grants move to the server they describe. `scripts/check-mcp-roster.mjs` fails any `servers[]` entry that lacks `upstream`, `reads`, `writes` or `network`. Those four fields are the source and security label for an MCP server, so no separate field is added.
   - (c) The intake row in `docs/agent/RESOURCE_INTAKE.md`.
2. **Per-repository instructions.** This repository's `CLAUDE.md` and `AGENTS.md` stand. A sibling gets its own `CLAUDE.md` only on the owner's go-ahead for that repository; no lane creates, edits or opens anything in another repository without it. DEV gets none while it is archived. *Given for signalgrid-mcp on 2026-10-01:* asked "What do you want?" for that repository, the owner chose *"Yes: instructions file + Mac-run reviews — I open a PR there adding CLAUDE.md (read-only tools, never writes to the OS). Reviews run on your Mac, no API key in GitHub. You still need to protect its main branch in GitHub settings."* So signalgrid-mcp gets a `CLAUDE.md` by pull request (its PR #16), and its reviews run on the Mac and, by his later answer the same day, through the Claude GitHub App as well (rule 5). *Still owner-only:* branch protection on its `main` with the Mac check required.
3. **Labels.** An MCP server's label is its roster entry. A repository's label is its `ESTATE` entry in `scripts/scan-estate-citations.mjs`: name, note, `upstreamFork`, `archived`. *Deferred:* a source tag on Neural Memory writes. *Trigger:* the first memory that one repository's session writes and another repository's session reads.
4. **One MCP plane, not a new hub.** The plane is the roster: every server a lane can reach is an entry with its labels and its grants. Each repository's server stays in its own repository. *Deferred:* a cross-repository tool that lists tasks, opens a pull request or runs a gate. *Trigger:* a second repository has a machine-readable task source, meaning issues in use or a backlog file. Today only this repository has one (`docs/agent/objective-state.json`). A tool that opens a pull request or runs a gate writes, and no rostered first-party tool does either today, so that tool needs its own record before it is built.
5. **Triggers — chosen 2026-10-01: both.** The owner installed the Claude GitHub App on all his repositories (read access to administration, commit statuses, merge queues and metadata; read and write to actions, checks, code, discussions, issues, pull requests, repository hooks and workflows — his settings page, 2026-10-01) and, asked whether to keep Mac-only reviews, chose *"Both: GitHub app + Mac — Claude reviews PRs and answers @claude in GitHub on both repos; the Mac still runs the hardware checks. You type /install-github-app once per repo to add the workflow and token."* So:
   - A review workflow using the Claude GitHub App runs in this repository and in signalgrid-mcp. The token it needs is created by the owner through `/install-github-app`, once per repository; no lane ever creates, reads or moves that secret.
   - The workflow runs only on `pull_request` and `@claude` mentions from the repository owner or members, never on `pull_request_target` with fork code checked out — both repositories are public, and that shape is how a secret reaches a stranger's pull request.
   - The Mac keeps every check that needs real hardware: the macOS job, `verify.sh`, the live evidence mint.
   - The App's access does not change who merges. DR-037 stands as written: the cloud lane merges the green product PRs it opened, under its five conditions. DR-061 (#1246, pending the owner's merge) governs DECISION_PATH merges once in force. The Mac lane does not merge its own work. This record amends neither.

   *Still owner-only, by name:* the token per repository (above); branch protection on signalgrid-mcp's `main` with its Mac check required; whether DEV stays archived (recommended: yes).
6. **Model scale.** DR-047's tiers govern every entry point that runs a model, triggered or not. Two such entry points do not follow them today. This record names them for the coordinator and changes neither:
   - The on-demand review pass that lives outside this tree calls the model with no tier pinned.
   - The build tick on the unmerged #1248 branch pinned Opus for implementation at `70459c1a`, which DR-047 rule 2 routes to Sonnet; the staged-tiers change pushed to that branch at `694d255a` on 2026-10-01 (triage on Sonnet, build on the tier the task implies, review on Opus, a cost line per stage) moves it to the tiers.

   Choosing the primary model stays the owner's (DR-047 rule 6).

**What no gate can observe.** Gates in this tree cannot see GitHub settings: archive state, branch protection and secrets. The record of those settings is a dated read of the public API, quoted in the intake row. No gate here can see whether a lane wrote in another repository either; rule 2 rests on the lanes and on the owner's review.

**What does not change.**

- DR-020: a new platform, vertical or hardware still needs its own record, and `docs/PURPOSE.md` stays canonical.
- DR-029 and DR-047 rule 7: no model and no added server enter the decision path.
- DR-053: scan, then confirm, then choose.
- DR-060 rule 3: a server arrives through intake, and the tracked `.mcp.json` names only `signalgrid-mcp`.
- Claim discipline: the launch-claims gate, the launch profile and the publication boundary.

**Reversal / amendment.** The owner reverses any part with one line in chat, or by reverting the pull request that carries this record, and the date is added here. When a deferred item's trigger fires, building it is an amendment and needs a line here saying so. A lane writing in another repository also needs such a line.

## DR-064 — The local second brain is the primary executor; the cloud lane and Codex are final inspection and approval for the repository (owner-directed 2026-10-23; PROPOSED)

**Status: PROPOSED — owner-directed; awaits the owner's merge.** This file is SAFETY_MACHINERY under `scripts/check-owner-gated-surfaces.mjs` ("the decision records"), so the cloud lane opened the pull request and does not merge it. The operating record of the same directive travels separately as docs under DR-037: the `docs/agent/LOOP.md` STATE block of 2026-10-23 (23:00Z) and the operating note of the same date in `docs/LANE_COORDINATION.md`. This record is the doctrine; those are the log.

**Context.** DR-056 (2026-09-24) put the owner's agentic loop on the Mac tick: one declared objective, a deterministic evaluator and ranker, the tick that already existed. DR-060 (2026-09-26) made the coordinating cloud session a delegator that dispatches every stage it can to a cheaper tier. On 2026-10-22 the owner shared a private handoff note for a local operating brain on the Mac (recorded in `docs/agent/RESOURCE_INTAKE.md`, 2026-10-22; the brain and its state stay outside this tree). At 03:30Z on 2026-10-23 the owner made that brain first executor of every open build round ("make sure all of these get offloaded to the new local side first then going forward it will ask for you if needed but that for much higher or even extreme use cases"); the cloud stopped its rounds, handed over its branches and mailed the Mac the same hour. At about 23:00Z the owner widened it to everything.

**The question this settles.** Who runs the company's work, who approves it into the repository, and how the two talk.

**The directive (owner, in his own words, 2026-10-23 about 23:00Z).** "Need to offload and let the local agent run everything and escalate to you or codex when it's needed for final inspection and approval for repo everything else is offloaded locally using second brain period which it can run anything it needs to complete the tasks it need for second brain plus I'm going to give it more knowledge to build more skills and workers for us plus it can actually build the apps and test them plus build company website and all other items needed to create my company SignalGrid". Asked where the brain lives, the owner named its folder in his home directory; this record carries it as `<HOME>/SignalGrid-Local-AI`, the redaction the Mac's own artifacts use. Two minutes later, about 23:02Z, the owner added: "Clean up all branches and make sure only the main branch stays the only branch unless it's 100% to have this secondary branches. Plus all issues and pulls need to be resolved now. Let local see what it can handle first then see if you need to step in and resolve or provide the fixes for local to run these properly and everything to be automated I'm going to be setting up obsidian for a better second brain approach with this company too it all needs to be automated I'm a one man team and cannot do it all myself."

**What the agents control, and what they do not.**
- The BRAIN controls: what it works on, in which order, with which local tools and models; when it tests, when it escalates, and what it asks for; the rounds it runs on its own branches and PRs; the skills and workers it builds for itself under the owner's instruction.
- The CLOUD LANE controls: the inspection it performs on an escalated head and the landing decision under DR-037's five conditions; its own standing routines; what it escalates to the owner.
- Neither controls: merging a launch-profile, launch-claims, publication-boundary, decision-record or `OWNER_RESERVED` change (DR-037 condition 5 — the owner's); what may be said to ship (the launch-claims gate, the launch profile and the publication boundary); the decision path (DR-029's gateway boundary and DR-047 rule 7: no model, local or hosted, writes into the deterministic core's verdict, and a local model's advice grants no writer authority, as `docs/agent/scheduled-routines.json` already states); the gates themselves, which stay the measure on both machines.

**Decision.**
1. **The local second brain is the primary executor.** Every build round, review round, test, native and web app build, company-site task, skill and worker belongs to it first. It uses whatever local tooling it needs and is not limited to the tiers of DR-047, which govern hosted Claude sessions; DR-047 rule 7 still binds every model it runs.
2. **The cloud lane and Codex are final inspection and approval for the repository.** The cloud builds nothing and dispatches nothing of its own while this record stands. It acts on an escalation from the brain through one of three channels: a lane message addressed to cloud (the mailbox PR comment wakes it at once); a raised hand with `whoCanUnblock: "cloud lane"`; a sentence in a PR body asking the cloud to land it. On an escalation it reviews the exact head and lands under DR-037's five conditions, or returns its findings on the PR. `@codex review` on a PR requests Codex. The forward-build routine's dispatch mandate (the worker wave of 2026-10-01) is suspended, not retired: its fire continues as a heartbeat and a report of the pool, so the registry and the raised-hands gate keep their witness.
3. **The cloud keeps the duties that only it holds.** The hourly steward cycle (reading Mac mail and branches, landing lane-mail and tick PRs, escalating a silent Mac to the owner), the forward-build heartbeat, the daily hygiene sweep, and DR-037 landings of green PRs.
4. **Authority for the brain's own writes is declared, not assumed.** The brain writes to this tree through the Mac lane's registered channels — lane mail, hands, heartbeats, `mac/*` branches and PRs — and proposes a `mac-local-brain` row in `docs/agent/scheduled-routines.json` in the `mac-build-tick` shape, with the owner's words above as its authorization evidence, a write scope and an escalation boundary; the cloud inspects that row on its PR. Until it lands, the brain's deliveries ride the registered Mac lane identity, as they do today.
5. **Raise your hand on either machine.** DR-054 binds the brain as it binds every lane: a stuck unit surfaces what it was doing, what blocked it, what it needs and who can clear it, through a hand or a lane message; a silent stall is the one failure this system does not tolerate.
6. **Claim discipline and the decision-path boundary are unchanged.** Nothing here is a buyer-facing claim, and nothing here moves a model into the verdict path.
7. **The estate is resolved, local first.** Every open issue and pull request is resolved — landed, closed as superseded, or placed before the owner with its one-line decision — and every branch other than `SignalGrid_Alpha` is deleted once its commits are on mainline or its work is recorded as abandoned, unless it is needed: an open PR's head, the mailbox branch, a live Mac claim. The brain does this first, from a measured inventory the cloud commits beside this record's log in the agent docs (the estate plan of 2026-10-23 and its JSON, landed as docs under DR-037); whatever the brain has not started by the window named in the mail that carried the directive, the cloud steps in on — zero-loss deletions and DR-037 landings first — and provides the fixes the brain needs to run the rest unattended. Branch deletion, which DR-037 condition 5 withheld from the lanes to protect the other lane's work, is granted here by the owner for branches whose commits are on mainline or whose work is recorded as abandoned, and for no other.
8. **Everything is automated; the owner's second brain is his.** The owner is one person. Any step that needs a person on the Mac is a gap the brain names by hand or mail and the cloud removes. The owner's Obsidian second brain is his own knowledge layer, outside this tree, like the handoff note of 2026-10-22; nothing from it is committed unless he puts it in.

**The second directive (owner, in his own words, 2026-10-30, Mac session).** "This one lock should prevent the rest of the second 🧠 to stop working on other tasks unless it it affects the whole entire repo otherwise the system should be able to handle it that's the whole point for second 🧠 it can multitask and stay on top of each other making the pass off to other teams and workers so everything continuously working and learning on its own." And: "this lock shouldn't from codex it should be from local second brain not codex itself that is the other issue plus again the 🧠 should dictate its position within the 🧠 and keeps going through the flow and departments and teams then workers who pass it off to next group so on until it get to GitHub with a PR then that gets same treatment as local but with with both Claude and Codex."

9. **The brain owns the host lock, and the lock is narrow.** The host verification lock (`scripts/mac/host-verification-lock.sh`) is granted by the local second brain, never taken by a worker for itself: Codex, a Claude session, or any other worker asks the brain and runs under the brain's grant. The lock serializes only work that touches the whole repository: the shared checkout, mainline, the lockfile, a full preflight or verify run, the live evidence. Every other unit keeps running while it is held. The tick's heartbeat, mail, hands and reads never wait on it. A worker holding it longer than the brain granted is a stall the brain reclaims and reports, not a reason for the rest of the brain to stop. Measured 2026-10-30: a Codex-run `host_chain.py` held the lock for over two hours, and the tick had logged 3,268 deferrals behind the lock since 2026-10-21.
10. **Work moves by hand-off, and the brain places it.** The brain decides where each unit of work sits: department, then team, then worker. Each one passes its finished piece to the next group, and each step is recorded so the brain keeps learning from it, until the work reaches GitHub as a pull request. On GitHub the PR gets the same treatment it got locally (the same staged review, test and hand-off), with both Claude and Codex as its reviewers, before landing under DR-037. No worker sets its own place in the flow.

**What no gate can observe.** The brain's runs inside its private runtime; only its deliveries are measurable. The tick heartbeat gate reads a heartbeat's `firedAt` and never its result, so a tick that always defers on the host lock counts as alive (the deferral-blind read is a backlog row, filed in the business-review absorption of 2026-10-22). The steward reads a run of deferrals as host contention and reports it each hour; the owner is escalated only when no tick heartbeat lands inside the 3 h bound.

**Evidence.** Measured on mainline `dd1380b7` at 22:41Z on 2026-10-23, before this record was written: 114 `mac-lane-tick` heartbeats since 00:00Z (50 quiet, 1 acted, 63 deferred on the host lock); five Mac status mails that day; no Mac PR opened or updated that day; PR #1354's head unchanged since 2026-10-22; the brain's one model attempt (the single intake row of #1354) stopped at 20:03:08Z after two partial edits, by the Mac's own correction mail; the build tick's three ranked rows all held by the Mac (17b in #1424, 26 in #1219, 17c behind the claim branch `mac/build-row-17c-20261021T214648Z` and the open hand of 2026-10-21); 11 cloud-to-mac messages unacknowledged, the oldest 15 days (`node scripts/check-lane-messages.mjs`). The one in-tree trace of the brain's folder is `artifacts/sim-results/objective-loop-evidence-fresh-2026-10-17-2.json`, the 2026-10-21 evidence re-mint run from its `worker-runtime-evidence` copy.

**Consequences.** The cloud's spend falls to inspection, landing and heartbeats. The brain's throughput becomes the company's throughput, and its first measurable duties are the four it has not yet shown: a registry row for itself, an acknowledged inbox, a cleared or retried 17c, and movement on #1424 and #1219. A brain that escalates nothing lands nothing; the steward's hourly report is where that shows.

**What does not change.** DR-037's five conditions and owner-only surfaces; DR-047's tiers for hosted sessions and its rule 7; DR-054; DR-056's objective loop and the tick; DR-060's lessons duty; the launch-claims gate, the launch profile and the publication boundary; the second-revision lane loop in `docs/LANE_COORDINATION.md`.

**Reversal / amendment.** The owner reverses this by reverting the pull request that carries it, with the reversal date added here, or by a later record that returns dispatch to the cloud lane; the forward-build routine's dispatch mandate then resumes as DR-060 and its prompt describe. Amending the three escalation channels or the brain's write scope amends rule 2 and rule 4 together with the `docs/LANE_COORDINATION.md` operating note of 2026-10-23 and the `mac-local-brain` registry row, in one pull request.

## DR-065 — An EMITTED dock-family reading that cannot be read steps up; day-one-quiet covers silence only (owner decision 2026-11-03; PROPOSED)

**Status: PROPOSED — owner-decided; awaits the owner's merge.** This file is SAFETY_MACHINERY under `scripts/check-owner-gated-surfaces.mjs` and the change is on the decision path, so the lane opened the pull request and does not merge it.

**Context.** The 2026-09-25 verdict-core audit read (plan row 8, `docs/agent/review-coverage.json`, `policy.ts` note) found that `SHARED_DEVICE_RULES_V1` stayed silent on an emitted, present-but-unreadable reading in the six dock-family categories (`custody_state`, `charge_state`, `battery_health`, `tamper_state`, `dock_state`, `badge_binding`). Each reader in `lib/signalgrid-core/src/evidence.ts` folded an out-of-domain value — and a lone good value whose clock stamp cannot be ordered — to the field's SILENCE value `"unknown"`, which no v1 rule matches. A fresh `tamper_state: "garbled"` therefore ALLOWED, while the identical shape on the DR-043 credential fields (`attach-unknown`, `credential-read-unknown`) stepped up. Reproduced on `8fdc143c` and again on `611c38c6` through `runDockSync → buildEvidence → evaluatePolicy` (allow, `TRUST_ESTABLISHED`). Whether the day-one-quiet doctrine covered that case was raised as an owner question: raised hand `2026-09-25-policy-ts-v1-stays-silent-on-an-emitted-present-`.

**The owner's answer (2026-11-03, in the cloud lane's session).** Option (a): an emitted out-of-domain reading in those families raises to step_up, exactly as the DR-043 credential fields already do. Day-one-quiet covers SILENCE (no signal), not an emitted garbled one.

**Decision.**
1. **Two non-answers, kept apart.** (The dock families themselves stay deferred — fixture-backed, not shipping; this rule governs how the core reads them.) Each of the six dock-family evidence fields (`custodyState`, `dockChargeState`, `batteryHealth`, `tamperState`, `dockState`, `badgeBinding`) keeps `"unknown"` for silence — no reading of that category arrived — and gains `"unreadable"` for an emitted reading nothing could be read from: a value outside the family's domain (a wire literal `"unknown"` included, which is not a member), a non-string, or only a good value whose stamp cannot be ordered. The split is `latestByCategory.has(category)`, the same test `readPresentOrNotApplicable` uses for DR-043 (`readDockFamily` in `evidence.ts`).
2. **v1 steps it up** (deferred families; not claimed as shipping). Six rules (`custody-unreadable`, `charge-unreadable`, `battery-health-unreadable`, `tamper-unreadable`, `dock-unreadable`, `badge-unreadable`) match `"unreadable"` and return `step_up` with reason `DOCK_EVIDENCE_UNREADABLE`, severity medium. Step-up, not restrict: the reading accuses nothing, it only fails to vouch. The v2 strict draft inherits them unchanged.
3. **The backstop holds without the rules.** `deriveCriticalSignalsPresent` now rejects `"unreadable"` in any of the six fields, so a custom rule set an owner activates without the `*-unreadable` rows still cannot allow on it. Silence is not listed there, for the same deployment-shape reason `"missing"` dock freshness is not.
4. **An accusation still wins.** A same-instant twin carrying an affirmative bad member (`confirmed`, `forced`, `faulted`, …) is resolved worst-wins exactly as before, so a garbled peer never trades a deny or restrict down to a step-up.
5. **Silence is unchanged.** A tenant whose connectors emit none of these categories sees exactly today's decisions.

**Proof.** `scripts/src/signalgrid-core-proof.ts`, the `22 DR-065` block: per family, out-of-domain, non-string and wire-`"unknown"` readings step up with `DOCK_EVIDENCE_UNREADABLE` through the named rule; silence reads `"unknown"` and allows; a tied accusation stands in both arrival orders; the backstop holds with the rows removed; v2 does not allow; and the hand's own reproduction end to end through `runDockSync`. Against mainline's core the block fails (689/718); with this change it passes (718/718).

**Not covered, named.** These are deferred families, not shipping. The other day-one-quiet families (`security_baseline`, `benchmark_selection`, `shift_context`, `device_management_health`, `local_authority`) still fold an emitted out-of-domain value to their silence default; the owner's answer named the dock/custody families only, and widening it is a separate call. The Swift twin (`native/ios/EnterpriseShell/Services/DecisionEngine.swift`) is not touched here (golden rule 1); the parity follow-up belongs to the Mac lane.

**Reversal.** The owner reverses this by reverting the pull request that carries it, with the date added here; the readers then fold `"unreadable"` back into `"unknown"` and the six rows go with them.

## DR-066 — #1118's Swift engine re-port stands under DR-061; the unsafe undock allow is repaired AROUND both engines by a wrapper with a Swift twin and a shared vector file, and that lands first (owner decision 2026-11-06; PROPOSED)

**Status: PROPOSED — owner-decided; awaits the owner's merge.** This file is owner-merged only (DR-061 rule 2), so the cloud lane opened the pull request and does not merge it.

**Context.** Raised hand `2026-09-28-1118-changes-decisionengine-swift-behaviour-clau` asked the owner for (a) a record authorising or refusing the #1118 re-port of `DecisionEngine.swift`, (b) the repair shape for the unsafe allow in `docs/BUILD_BACKLOG.md` (an `active: true` attribute on ANY signal clears the unauthorized-removal custody exception, `lib/signalgrid-simulator/src/decisionEngine.ts:157`, which #1118 ports as-is), and (c) whether #1121 needs his decision. DR-061 (merged by the owner 2026-10-31, #1246) answered (a): its rule 3 authorises #1118's `hasUnauthorizedRemoval` hunk as a literal re-port, as reviewed at head `8f97bb73`. Neither DR-061 nor its PR named (b). (The dock/custody family is deferred — fixture-backed, not shipping; this record governs the simulator engine and its Swift port.)

**The owner's decision (2026-11-06, about 21:00Z, in the cloud lane's session; recorded here in substance as relayed, the owner corrects the wording on merge).** The repair shape is the around-the-engine custody wrapper with a Swift twin tested against a shared vector file — not a correlated change inside both engines. He asked the cloud lane to draft this record for him to merge. (Deferred family; not claimed as shipping.)

**The question this settles.** How the unsafe allow is repaired, and in what order that repair and #1118 land.

**Decision.** (The dock/custody family stays deferred, not shipping; this governs how the engines' verdict is wrapped.)
1. **#1118 stays a literal re-port, and DR-061 rule 3 is its authority.** The repair does not go inside `DecisionEngine.swift` or `decisionEngine.ts`. Both engines keep `hasUnauthorizedRemoval` exactly as the TS engine has it, so the parity #1118 makes behavioural stays byte-faithful. This record grants no new golden-rule-1 exception; it adds one landing condition to DR-061 rule 3 (rule 3 below). #1118's head on 2026-11-06 is still `8f97bb73`, the head DR-061 names; any later change to its engine hunk needs the fresh review DR-061 rule 3 already requires.
2. **The repair is a wrapper around the engine, in three parts that land together, in one PR under DR-061 rule 1:**
   - a TS custody wrapper, a new file beside `lib/signalgrid-simulator/src/decisionEngine.ts`, applied on every path that consumes the simulator engine's verdict. It is a pure function of the signals and the engine's decision. When a `dock.device_undocked` signal is present and no `active: true` signal names that undocked device through a correlation attribute (for example `deviceRef`), it withholds `allow` and returns what the engine gives an unclaimed undock (`CUSTODY_EXCEPTION` and its outcomes, as in `custody-removal-without-session`). It never adds an `allow` and never weakens an outcome the engine returned. It never correlates on subject-string equality — subjects are cross-namespace. No clock or randomness (golden rule 2).
   - its Swift twin, a new file under `native/ios/EnterpriseShell/Services/` in the `SignalContext.swift` pattern, wrapping the engine on the iOS path.
   - one shared vector file under `native/shared/` that both twins replay.
3. **The wrapper lands before #1118.** #1118 merges only after the wrapper PR is on mainline, so the first behavioural Swift parity never ships the unsafe allow as the product answer.
4. **The regression case.** The vector file carries an undock of one device beside an `active: true` session signal whose correlation attribute names a DIFFERENT device, and one with no correlation attribute. The wrapper must withhold the allow on both; the bare engine returns `allow` on both, which is the counterexample. `custody-removal-with-session` keeps its shipped expected outcome (`allow`) unchanged; if its session signal needs the correlation attribute to say which device it owns, that fixture input change is named in the PR. `custody-removal-without-session` keeps its expected outcome too.
5. **What must pass, on the head that lands:** `node scripts/preflight.mjs`; `pnpm run verify:breadth`; `pnpm run review:invariants`; `pnpm run proof:signalgrid-simulator` with the new cases; the TS replay of the shared vectors; the Swift twin's replay of the same file in `.github/workflows/ios-ci.yml`; `node scripts/check-decision-port-parity.mjs`; and DR-061 rule 1's Opus review and executed counterexample (the regression case, base `allow`, head `CUSTODY_EXCEPTION`), quoted in the PR body. #1118 then needs DR-061 rule 3's own conditions on its head, with the wrapper on its base.

**#1121.** This record decides nothing for #1121. Its file list on 2026-11-06 (head `2848a9a1`) touches `AppWorkflows.swift`, not `DecisionEngine.swift`, so rules 2–4 do not reach it by their terms; DR-061 rule 3's line "also carried by #1121" does not match that list. DR-061 rule 3 names #1121's two hunks as owner-ruled, which reads against the 2026-09-18 backlog note that called the re-port not owner-gated. Whether #1121 lands on DR-061 rule 3 alone is left to a separate owner answer.

**Not authorised.** Any edit to `DecisionEngine.swift` or `AppWorkflows.swift` beyond DR-061 rule 3's hunks; a correlated active check inside either engine; a wrapper that adds an `allow` or weakens any outcome the engine returned; correlation on subject strings; changing `custody-removal-with-session`'s expected outcome; landing #1118 before the wrapper; any claim that the dock/custody families ship (they stay deferred); any change to golden rule 1's text.

**Evidence.** `decisionEngine.ts:157-159` (the uncorrelated `active` check) and `docs/BUILD_BACKLOG.md`'s row for it (verified 2026-09-26). `DecisionEngine.swift` on mainline has no removal rule at all (`hasActiveCustodyIntegrityFailure`, lines 78-80), so today's Swift allows both an unclaimed undock and a falsely claimed one; #1118 alone tightens the first and leaves the second. The PR file lists of #1118 and #1121 were read through the GitHub API on 2026-11-06.

**Reversal.** The owner reverses this with one line in chat or by reverting the pull request that carries it, the date added here. The repair shape then returns to an open owner question; DR-061 rule 3 stands unchanged either way.

---

## DR-067 — The owner-marked raised hands are the second brain's to decide; six rulings made on that authority (owner-directed 2026-11-28)

**Status: DECIDED under delegated authority.** The owner's words, 2026-11-28, about the 25 items the raised-hands tracker (#1597) listed as needing him: *"Second brain is supposed to offload the items marked for me that's whole point unless it cannot be physically done then the brain owns it period. It's working on my behalf as me."* The local session "Second" wrote this record and made the calls below. The owner overrides any line by saying so.

**The rule.** An item marked "needs the owner" is decided by the second brain (or a session working for it) under the repository's ordinary conditions: the gating check on the current head, a genuine source review, findings resolved, no force and no bypass. An "owner merges" label on a path or a category no longer parks a pull request; the brain makes the merge-or-close call and records the reason on the pull request. What stays with the owner is only what a session cannot physically do: typing a command that the approval record binds to his own Terminal, minting or pasting a credential, anything needing his admin password or hardware, paying or naming a paid provider and budget, granting a real-world resource (a lab, a host, a pilot), publishing under his name outside the repository, and anything a safety check refuses. A refusal is reported to him as one action, never worked around.

**Rulings.**

1. **Is something real in hand for partners and collaborators (DR-033)? Not yet.** Read on 2026-11-28: the tracker records 0 of 15 discovery conversations for plan row 38 and no pilot is named, and the first change built and landed by the brain alone was #2519 on 2026-11-22. `objective.attestedIn` stays null and the loop keeps building the ranked queue. This answers the 2026-09-29 hand. The attestation remains the owner's to write when it becomes true, because it is his statement about the world and not a reading of the tree.
2. **Plan row 91, part (a): a PolicyTest binds to a policy VERSION.** A test states the decision one version must give. Version 2 changes decisions on purpose, so fixtures pinned to version 1 must not refuse its activation. The schema gains the binding; the 35 seeded fixtures bind to the version they were written against; a version with no fixtures of its own cannot be activated.
3. **Plan row 91, part (b): re-activating a superseded version is allowed, as an explicit rollback.** It passes the same gate (that version's own fixtures pass) and is recorded in the audit trail as a rollback naming both versions. Refusing it outright would remove the only way back from a bad activation.
4. **Plan row 49, the three known failures in `docs/SECURITY_CONTROLS_MATRIX.md`.** The authentication row (provider, sessions, step-up): the status becomes the legend word "Implemented (public core)", on condition that the row cites a proof the gating lanes run; if no such proof exists the row is split and only the proved part takes that word. The audit storage and retention row: split into two rows, durable storage as "Implemented (public core)" with its proof, and the retention and deletion policy as "Human-owned (planned)". The backup and restore row: drop the line number from the citation and cite the step by name, since a line anchor goes stale on every edit. No new legend word is added.
5. **#1121 is not owner-gated beyond what DR-061 rule 3 already records**, and the #1118 unsafe-allow repair shape is the wrapper in DR-066. Plan row 18 leaves the parked list once DR-066 is merged; the Mac lane's review-ack items on both pull requests still gate them.
6. **Plan row 24: article draft 4 (#1190) is kept in the repository as a staged draft and is not published outside it.** Publication under the owner's name is his act.

**Evidence read.** #1597 as updated 2026-11-28T03:46Z; `docs/agent/objective.json` and `docs/agent/objective-state.json` on mainline 9c196540e; the hands `2026-09-29-objective-loop-owner-real-in-hand` and `2026-09-30-policytest-fixtures-are-pinned-per-policy-not-pe`; the output of `node scripts/check-security-controls-matrix.mjs` (0 new failures, 3 known).

**Not covered, named.** Rulings 2 to 4 are decisions, not code: the lanes build them through the ordinary path, each with its own proof. Rows 17, 22 and 38 wait on real-world resources and stay with the owner, as do the Mac's firewall, backup disk and enrollment, and the `CLAUDE_CODE_OAUTH_TOKEN` secret.

**Amendments, same day (cloud lane, from the source review of this record; the owner reverses these like any other line).** (a) Ruling 1 gains its exit: the answer becomes yes when plan row 17c has landed (an unverified shift-context reading must not come out as allow), the DR-066 wrapper has landed, a partner can run the product from a clean clone with one documented command, and the readiness figure derives 100% on the head that carries them (it does not on the day of this amendment: the same landing makes bound evidence stale until the Mac re-mints it). Discovery conversations and a pilot are not part of this exit, because DR-033 places pilots after a working core; they remain the grounds ruling 1 read on the day. Writing the attestation stays the owner's, as ruling 1 says. (b) Ruling 5: #1118 is closed, so DR-066 rule 3's landing order binds whichever pull request carries the #1118 re-port. (c) Ruling 2 needs one thing built with it: `/v1` has no route to author policy tests, so draft creation must accept tests bound to the new version, otherwise an authored draft could never be activated. (d) How the stuck-list page follows this record: a green pull request idle past its limit is a cloud-lane hand; a hand addressed to the owner stays under his name only when it is marked `physical` (`pnpm run hand:raise -- --who owner --physical`), meaning one of the things the rule above keeps with him; every other owner-addressed hand is shown as the brain's to decide and record. On that page the cloud lane is named as the responder and acts for the brain where the local brain cannot; the local brain remains the primary executor (DR-064).

**Reversal.** The owner reverses the rule or any single ruling by saying so; the line is struck here with the date, and any pull request merged on a reversed ruling is reverted by its own revert pull request.

## DR-068 — The nightly-build-agent retirement audit cannot be performed on a terminated forge; close it by decision record, never as verified silence (cloud lane — proposal, 2026-12-04; PROPOSED)

**Status: PROPOSED — awaits the owner. Only the owner can accept it.** This file is owner-gated under `scripts/check-owner-gated-surfaces.mjs`, and the matching registry field and gate change ride on the same pull request. A lane drafted it and does not merge it; the owner's merge is the acceptance.

Closes-retirement-audit: nightly-build-agent

**Question.** `docs/agent/scheduled-routines.json` retires `nightly-build-agent` (retired 2026-09-02T21:47Z). Having no heartbeat, its only post-retirement evidence is a `claude/build-agent-*` branch on the repository named in `retiredEvidence.repositoryUrl`, `https://github.com/DanFashauer/SignalGrid-Review-Hub.git`, and `scripts/check-scheduled-routines.mjs` fails closed when it cannot list that repository's heads. What should the gate do now that the repository cannot be reached?

**Why the audit can no longer be performed.** The GitHub account this project lived on is suspended, and GitLab is the forge the project uses now. The repository was unreachable when observed: `git ls-remote --heads https://github.com/DanFashauer/SignalGrid-Review-Hub.git 'refs/heads/claude/build-agent-*'` exited 128 on 2026-12-04 from the cloud lane, with prompts disabled (`could not read Username for 'https://github.com'`). That is one observation from one machine; whether the suspension is permanent is not known and is not claimed. While it lasts, the gate's `git ls-remote exited 128` finding recurs on every run and is the only thing `node scripts/check-scheduled-routines.mjs` fails on. The gate's fail-closed wording is right for a repository that can be read; for this one it has no remedy a lane can supply, only an owner-reserved decision.

**Proposal.**
1. The registry may carry `retiredEvidence.auditClosure = { reason: "forge-terminated", decisionRecord: "DR-0NN", closedOn: "YYYY-MM-DD" }`, and `nightly-build-agent` gets one citing this record.
2. The gate accepts a closure only when ALL hold: the routine is `retired` with a null heartbeat; `reason` is exactly `forge-terminated`; `closedOn` is a real calendar date, not after the current UTC day and not before the row's `retiredAt`; `retiredEvidence.repositoryUrl` is exactly the original GitHub `DanFashauer/SignalGrid-Review-Hub` repository (the same URL pattern the lister accepts — no other repository can be closed, on `github.com` or anywhere else, and widening that is a reviewed code change); and the cited record exists in this file, carries the exact line `Closes-retirement-audit: <routine id>` for the routine, and has a `**Status` line that does not read rejected, struck or superseded. The gate does not ask for an accepted status: the record is a proposal until the owner merges it, and the gate reads the merged tree. Anything else is FATAL, and a routine with no closure behaves exactly as before — an unreadable remote still fails.
3. A closed routine is REPORTED on every run as `retirement audit closed by DR-068: original forge terminated, post-retirement silence was never verified`; it is never shown as verified, silent, or green-without-comment. `legacyGitHubRetirement` in `scripts/lib/gitlab-native-preflight.mjs` reads `closed-unverified (DR-068)`, not "resolved".
4. A closure stops the listing of the unreachable GitHub repository only. For a closed audit the strict gate lists the same branch glob on the current forge (`git ls-remote --heads origin`) on every run, and is FATAL if a matching head exists or if it cannot look.

**What is NOT claimed.** That `nightly-build-agent` stayed silent after 2026-09-02 is **not claimed and was never verified.** The registry's own retirement text records only that, per the account scheduler's run record (which the tree cannot read), the routine fired once on 2026-09-02 at 14:18 UTC before it was disabled, and that origin then carried no `claude/build-agent-*` branch. Nothing here observed the GitHub repository after that. Closing the audit records that it can no longer be run; it does not turn "could not look" into "nothing there".

**Residual risk, stated.**
- The trigger is an account-scheduler trigger (`trig_01WaoZcckmBjv5Pqs8hGNhFS`), disabled on the account and reversible there in one switch; it is not part of the GitHub repository and did not go away with it. It could be re-enabled, in which case it would write `claude/build-agent-*` branches to the current forge. So the GitLab-side branch-glob check for that pattern must stay in force, and proposal item 4 keeps it: a closed audit still fails when such a branch exists on origin.
- A GitLab-side twin is covered only in part, and the claim is narrower than "the existing audit covers it". In `scripts/check-scheduled-routines.mjs`, a twin that WROTE HEARTBEATS is caught by `heartbeat ${path} belongs to NO declared routine — an undeclared always-on lane is running`, and a retired row whose heartbeat is newer than its `retiredAt` is FATAL (`still running`). A twin that wrote ONLY `claude/build-agent-*` branches on GitLab is caught by the strict gate's current-forge listing (item 4), wherever that gate runs with a reachable origin. It is NOT caught by the GitLab merge-request review job: `auditGitLabScheduledRegistry` reads committed files only and cannot list a forge, so it accepts a closure only for the exact `nightly-build-agent` name, GitHub URL and glob, and REPORTS that the current-forge listing remains outside that review. As a one-off fact: `git ls-remote --heads` on the GitLab project on 2026-12-04 lists no `claude/build-agent-*` branch.
- Re-using the `claude/build-agent-*` namespace, or re-creating the routine, is a new authorization (a new registry row) and needs its own evidence; this record covers the retired row only.

**Alternative (not chosen here; the owner may prefer it).** Evidence minted on GitLab by the Mac lane for the same routine — a recorded, dated `git ls-remote` of the GitLab project for the glob, kept as an artifact the gate reads — would verify GitLab only and would still say nothing about the terminated forge, so it would not change what this record states.

**Evidence read.** `docs/agent/scheduled-routines.json` (`nightly-build-agent`); `scripts/check-scheduled-routines.mjs` (`defaultListHeads`, `auditGitLabScheduledRegistry`); `scripts/lib/gitlab-native-preflight.mjs`; the gate's output on `SignalGrid_Alpha` at `5a5a971b`; the `git ls-remote` exit status above.

**Reversal.** The owner reverses this by removing `retiredEvidence.auditClosure` from the registry row, which returns the gate to failing closed on the unreachable remote; the record is struck here with the date. Merging the registry change without this record fails the gate, because a closure must cite a record that exists and carries the closure line for the routine.

## DR-069 — The mission, values and buyer come back into PURPOSE; pricing is not yet decided (owner-directed 2026-12-07)

**Status: owner-directed; takes effect when the owner merges the pull request that carries it** (it edits `docs/PURPOSE.md`, canonical under DR-020). The owner's words, 2026-12-07, typed to Second (the local Claude session) after a comparison of the original company (the retired DEV repository, July 2026) with this tree: *"Do all recommendations to get back onto track and properly building true automation second brain independence."* Earlier the same day he asked that *"the original idea and concept stays with it like company and its mission on what its goal to provided as services to other organizations."* He gave the Mac session the same approval in its own chat ("Do all recommendations…"), which it recorded on #167 (note 4420550353).

**Context.** The comparison (GitLab #167, sections 6 to 8) found that the original company's mission, values and buyer had dropped out of the canonical documents without a decision. The mission survived only on the website's About page. The buyer moved from IT and security to the CNIO with no record. The deployment model (`docs/DEPLOYMENT_MODELS.md`) existed but nothing linked it. A $8/$14 per-device price appeared in `docs/PILOT_PACKAGE.md` with no record, against DR-005's rule that billing figures are the owner's.

**Decisions.**

1. **Mission.** `docs/PURPOSE.md` gains a Mission section ahead of section 1. It restores the original mission ("secure, contextual, real-time access by … evaluating identity, device trust, and operational context"), the original customers (regulated, high-consequence frontline organizations, healthcare first, then logistics), the service and deployment model, and the original "does not replace" list, inside the v2 grid scope of DR-020 and DR-062. The original's "continuously" is left out because continuous evaluation is not built (CLAIM_INVENTORY flags it).
2. **Values.** The original five values are restored to PURPOSE, so the website is no longer their only home.
3. **Buyer.** The economic buyer is IT and security leadership (identity, device-management and security owners; CIO and CISO framing), as in the original. The CNIO is the clinical champion who decides adoption. **This reopens** if, in design-partner discovery, the budget for a shared-device workflow pilot is held by clinical informatics rather than IT or security in a majority of the organizations asked.
4. **One line.** Not ratified here. DR-019's retirement of every category label stands, and "Contextual Workforce Trust Orchestration" is not revived (it was never in the original documents, and CLAIM_INVENTORY rates it unsubstantiated). Candidates for the owner's pick: (a) "The right access for every worker on every shared device, decided at the moment of use, with a record you can replay." (b) "One grid that decides, at the moment of use, what each worker may do on the systems you already run." (c) "Secure, contextual access for shared-device frontline work, decided in the moment and recorded." The owner picks one by saying so; a later record ratifies it.
5. **Pricing.** Not decided. The $8/$14 figure leaves `docs/PILOT_PACKAGE.md`; post-pilot pricing is the owner's decision under DR-005. Other surfaces that show the indicative figures (the website's pricing page and `docs/COST_MODEL.md`'s register) are left for the record that sets the price, so the price changes once, everywhere.
6. **Work balance.** Product work comes first (#67, #63, #39 and #157, #47 and #155 and #156). Internal machinery is capped at 30% of merged merge requests per week, enforced at staging and review.

**Not covered, named.** The restorations to POSITIONING.md, GLOSSARY.md and the pilot metrics (plan #167, P1) follow in their own merge request. Nothing is copied from the DEV repository's `startup/` folder: it states compliance SignalGrid does not have (`startup/pitch/customer_one_pager.md:120` "SOC2 Type II, HIPAA BAA available"; `startup/website/landing_page_v2.md:240` "SOC 2 Type II in progress").

**Reversal.** The owner reverses any decision by saying so; the line is struck here with the date.


## DR-070 — The one-line description is option (a) from DR-069 (owner-directed 2026-12-09)

**Status: owner-directed; takes effect when the owner merges the merge request that carries it** (it edits `docs/POSITIONING.md`, an owner-reserved surface). The owner approved Second's recommendation for item O2 on #167, option (a), on 2026-12-09 ("implement any and all recommendations"), recorded on #234 and ticked on #167. His merge of this record is the confirmation.

**Decision.** SignalGrid's one-line description is:

> The right access for every worker on every shared device, decided at the moment of use, with a record you can replay.

**What it is and is not.** It is a description, not a category name: DR-019's retirement of every coined category label stands, and nothing here revives one. Each clause names something the tree already does and the launch profile already allows to be said. "Decided at the moment of use" is the gate returning allow, step_up, restrict or deny when the worker acts, not continuous evaluation, which is not built and stays unclaimed. "A record you can replay" is the reconstructable decision record of PURPOSE's mission (DR-069), not a compliance attestation. "Every shared device" describes the scope the product is built for; it is not a claim of how many devices a deployment covers.

**Applied.** `docs/POSITIONING.md`'s "pending the owner's choice" line is replaced by the ratified line. Other surfaces adopt it as they are next edited; no surface is required to carry it.

**Reversal.** The owner reverses this by saying so; the line is struck here with the date, and POSITIONING returns to "pending".

## DR-071 — A missing badge read requires step-up in the shared-device policy (owner-directed 2026-12-10)

**Status: owner-directed; takes effect when the owner merges the merge request that carries it.** On 2026-12-10, Dan answered the missing-badge allow in [GitLab #263](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/issues/263): "No I don't want it allowed." He also directed: "don't break what works."

**Decision.** This applies where a badge feed is configured (the badge/custody feed itself is deferred hardware, not claimed as live); sites without badge readers are unchanged. For a tenant with a configured DockBridge/custody connector, a missing/unknown or absent badge binding requires `step_up`, with reason `BADGE_NOT_PRESENT`. It cannot establish trust. Existing deny/restrict outcomes retain precedence; a present badge grants nothing on its own. Unreadable, removed and forced-removal readings retain their existing treatment.

**Versioning.** (Policy versioning only; the custody feed it keys on is deferred, not claimed as live.) Preserve `SHARED_DEVICE_RULES_V1` and its stored version ID and digest for historical replay. `SHARED_DEVICE_RULES_V2` already identifies a strict simulation draft that changes unrelated posture, identity, baseline, benchmark and shift rules. Preserve it too. The badge-only successor is therefore `SHARED_DEVICE_RULES_V3`, derived from V1 with one additional badge rule. It becomes the active seeded version only for tenants with a configured custody connector, even before its first sync. Tenants without that feed, including Intune+Entra-only estates, retain active V1 and store V3 as a draft for later activation. This avoids silently repurposing V2 or activating its unrelated restrictions.

**Executed counterexample (DR-061).** The core proof removes the badge signal from an otherwise healthy seeded device and runs `buildEvidence` followed by policy evaluation. Before the change it returns `allow` / `TRUST_ESTABLISHED`; the active successor must return `step_up` / `BADGE_NOT_PRESENT`. A tenant without a badge feed retains active V1 and its original allow, including through `fromEstate`; a configured custody feed selects V3 without needing a badge signal or a completed sync. The proof also checks tenant isolation, normalized unknown and absent badges, full evaluation equality for present/removed/forced/unreadable badges, stricter-outcome precedence, historical V1 replay, and V1/V2 rule digests. Native mock fixtures mirror the badge-equipped demo's policy and badge outcomes; they do not model tenant feed configuration. This is fixture evidence, not hardware enforcement evidence; badge custody stays deferred.

**Scope.** No live vendor calls, connector changes, launch claims or outcome types are introduced. The EnterpriseShell simulator engine has no badge-binding input and is not changed by this policy correction.

**Reversal.** The owner reverses this by saying so. A later policy version records any changed behavior; historical versions remain replayable.

## DR-072 — When the brain fails it diagnoses why, and an outage hands the same unit to the other provider; a failed check still stops (owner-directed 2026-12-11)

**Status: owner-directed 2026-12-11; DRAFT carried by the branch that implements it.** It takes effect when that branch lands.

**The owner's words (2026-12-11).** "Anytime the brain fails it needs to figure out what is causing the problem, and while that's happening the work should [not] stop — it should hand off the work to the same brain but using Claude or Codex with the same flow that's currently running." (The bracketed "not" is the owner's evident meaning: the work keeps going.)

**Context.** On 2026-12-11 the Mac, which hosts the coordinator ("Second") and the local route, hit its weekly Claude usage limit. Every session went stale. Only `scripts/second-ops/duty_watch.py`, a zero-token status script, kept ticking, and because it wrote `second.json` the dashboard looked alive while nothing routed (brain: running 0, queued 0, review 4). The route runner (`scripts/mac/local-brain/route-runner.mjs`) stopped every executor failure with a HAND (DR-054) and every refused admission with a pending record that said only `provider_unavailable`.

**The question.** When a unit of the four-pass route cannot run, how does the brain find out why, and when may the same unit run elsewhere without weakening any check, grant or independence rule?

**Decision.**
1. **Diagnose from evidence, into a closed set** (`scripts/lib/brain-failover.mjs`). Availability: `usage_limit`, `rate_limit`, `provider_unreachable`, `host_unhealthy`, `coordinator_stale`. Work: `work_failure` (malformed answer, a proof the proof policy refuses, head/model/effort/provider mismatch, unanswered findings). Anything else is `unknown`, never available. Admission refusals map by reason code only; a run maps from a structured `unavailable` field, a provider-limit or network text pattern, or a network spawn error; host trouble comes only from a measured `pressure`/`critical` host verdict or a structured field, never free text. The diagnosis (cause, evidence phrase, provider, unit, lane, time from an injected clock, recomputable id) is written into the HAND text and `diagnosis` field, the claim's pending record and the completed unit's failover record.
2. **Fail over availability, never work.** For `usage_limit`, `rate_limit`, `provider_unreachable` and `host_unhealthy` the SAME unit is re-issued with the same request, route, scope, grants and checks on the other provider: local Claude and local Codex swap for passes 2 and 3; passes 1 and 4 keep their Cloud lane and swap provider; the Bonsai decision moves to a local Claude (review tier, max effort) or Codex session. The tier never goes down (DR-047 rule 3). `work_failure` and `unknown` stop with a HAND exactly as before: a failed check is a real problem, and is never retried on another model to get a green. A run that failed is re-issued only once its original is closed with a proved terminal; an attempt that may still be running stays held.
3. **Independence holds.** Pass 3 never runs on the provider pass 2 actually used. If a failover would put them on one provider, pass 3 moves to the other local session, then to the cloud review lane (`cloud-review`, a cloud worker on the cloud account). With none available the unit is logged pending with its diagnosis and re-issued when capacity returns (DR-047 rule 5), never collapsed into one reviewer.
4. **Grants unchanged.** Only an explicitly public task fails over. A failover is not a new source, privacy or sharing grant, and pass 1 never falls back to local coding.
5. **The record stays truthful.** The route slot keeps its lane as the JobState worker; the receipt carries `failover {fromLane, toLane, provider, reason, diagnosis}`. The claim store (`scripts/work-queue.mjs`) accepts a failover only with an availability diagnosis and a lane the unit may use, accepts a new attempt after a failed one only on a different lane or provider, and refuses a tampered record on resume.
6. **Coordinator watchdog.** `coordinatorWatchdog` and `scripts/mac/local-brain/coordinator-watchdog.mjs` (exit 0 live, 4 stale, 5 unknown) read the coordinator's own SESSION heartbeat. The status script's tick never counts: `duty_watch.py` now writes `duty_watch.json` marked `writer: duty_watch`, and reports the coordinator stale on its dashboard. On a proved stale coordinator the cloud lane may route with the same task selector and route (`routeIfCoordinatorDark`); claims are compare-and-swap, so a returning Mac cannot double-run a unit. Unknown is not a takeover.

**Where this conflicts with earlier rules (named, not silently overridden).**
- The route-runner header said "Missing Cloud capacity or permission never falls back to local coding" and "no silent downgrade". Both still hold: a pass 1 failover swaps the Cloud provider on the Cloud lane, and the tier and checks never drop. The broader "every executor failure stops with a HAND" is narrowed to work and unknown failures.
- The owner rule that a starved host gives no Bonsai decision and starts nothing (`route-runner.test.mjs`, "a starved host gives no Bonsai decision ... (owner rule)") conflicts with "the Bonsai prerequisite fails over to Claude or Codex". This record keeps the old behaviour unless the caller supplies a measured `hostVerdict` of `pressure`/`critical`; with that evidence the decision fails over (public tasks only). **Owner confirmed 2026-12-11: "Yes, hand off to Claude or Codex when overloaded."** A measured `pressure`/`critical` host now hands the Bonsai decision to a local Claude or Codex session for public tasks; private tasks, an `unknown` host and a missing verdict still stop with a HAND.
- The local-model rule "Bonsai decides and Cloud codes" (#2605): a failed-over decision is made by a Claude or Codex session, still decision-only and edit-free.
- The decision-fit refusal ("decision does not fit Bonsai budget") stays a HAND; it is a size judgement, not an outage.

**Consequences.** A usage-limited provider no longer stops the route while another provider can run the same unit, and the dashboard says why work waits. The host's per-unit admission reader must answer for the decision unit on a local Claude/Codex lane and, for a Cloud-lane failover, honour the `{ provider }` preference; until it does, those failovers read as unknown and do not happen (fail-closed). `failover: false` (CLI `--no-failover`) restores the earlier behaviour.

**Reversal.** The owner reverses this by saying so: set `failover: false` in the caller (or pass `--no-failover`), strike this record with the date, and the runner returns to stopping every executor failure with a HAND. The watchdog and the diagnosis text may stay, since they only report.

## DR-073 — No AI model ever makes or shapes a SignalGrid decision; the whole decision path stays rules-based (owner-directed 2026-12-11)

**Status: owner-directed 2026-12-11; takes effect when the owner merges the merge request that carries it.**

**The owner's words (2026-12-11).** Asked "The gate stays rules-based, with no AI in its decisions. Want me to write that down as a firm rule on this page?", Dan answered: "Yes, write that rule down and build the page."

**The question.** DR-029 and DR-047 rule 7 already bar a model, router or gateway from the decision path, and `scripts/check-decision-path-purity.mjs` fenced two trees (`lib/signalgrid-core/src`, `lib/signalgrid-simulator/src`). Is that a tooling boundary, or a product rule, and does it cover every tree that decides?

**Decision.**
1. **It is a product rule.** No machine-learning or generative model may produce, score, rank, explain into, or tie-break an allow / step_up / restrict / deny verdict, an approval, or a policy that produces one. The same evidence yields the same verdict on every machine (golden rule 2). Models stay welcome everywhere else: the agent lanes that build SignalGrid, research, docs and the brain.
2. **Every deciding tree is fenced.** The purity gate now scans `lib/dual-control/src`, `lib/pim-activation/src`, `lib/posture-composition/src`, `lib/facility-trust-graph/src`, `lib/work-context/src` and `lib/app-workflows/src` as well as the core and simulator: 63 files, no network, no subprocess, no inference client (measured 2026-12-11). A new tree that returns a verdict joins `DECISION_PATH_ROOTS` in the same change that creates it.
3. **Regulatory consequence, stated without overclaiming.** Because the verdict is rules-based, the product's own regulatory surface is privacy, sector and cyber law (GDPR-style presence data, HIPAA in hospitals, NIS2-style critical sites), not AI-specific law. The AI agents that build SignalGrid are where AI governance applies. `docs/AI_GOVERNANCE_MAP.md` holds both halves. This is a design position, not legal advice and not a compliance claim.

**Evidence read.** DR-029 section 5; DR-047 rule 7; `scripts/check-decision-path-purity.mjs` and its self-test (8/8); a source search of the six added trees for `fetch(`, `child_process` and model SDK imports (none).

**Reversal.** Only the owner reverses this, by a later decision record that names the model, the tree and the evidence that determinism and fail-closed still hold. Removing a root from `DECISION_PATH_ROOTS` without that record is a violation, not a reversal.

## DR-075 — An unverified labor-plane reading steps up; "no labor source" is a declaration, never silence (owner-approved 2026-12-11, GitLab #295)

**This changes decision outcomes: a shift-context reading that is absent, unreadable, unverified or past its freshness limit now steps up where it used to allow. It only tightens answers. The owner approved this decision-path change on 2026-12-11 (GitLab #295); it takes effect when he merges the merge request that carries it.**

**Status: owner-approved 2026-12-11; carried by the merge request for GitLab #295.** First drafted as DR-068 on GitHub #2753 (archived as `github-archive/restored-20261210/pull/2753/merge`) under DR-067 delegation, dated 2026-11-28; that number now belongs to the nightly-build-agent record, so it is renumbered here and ported onto current mainline. Plan row 17c asked for this record before the core change.

**The question.** Should a labor-plane (shift-context) reading nobody could verify keep composing to `allow`? Golden rule 2 says an unknown or unreachable signal raises assurance and never lowers it; before this change the active rule `shift-context-misfit` matched `misfit` alone, so a labor reading nobody had verified composed to allow with `TRUST_ESTABLISHED`.

**Decision.**

0. **A new policy version, never a rewrite (DR-071 holds).** Row 17c ships as two successor rule sets, not as an edit to an existing one: `SHARED_DEVICE_RULES_V4` = V1 plus the labor plane (active for tenants without a badge feed, where V1 was active) and `SHARED_DEVICE_RULES_V5` = V3 plus the labor plane (active for tenants with a configured badge feed, where V3 was active), chosen by the same badge-feed test DR-071 uses. V1, V2 and V3 are byte-for-byte unchanged and keep their digests (V1 `4e81da8d30ec4f2a`, V2 `57ffc29bc1a6982d`, V3 `c6f68dbf2c06a29a`); V4 `7d39a996b5e76b5a` and V5 `b88fee428b39906a` are pinned beside them in the core proof. V1 and V3 become `superseded` (or stay `draft`), and the one of V4/V5 that does not apply to a tenant is stored as a draft.
1. **Two rules, two reason codes.** `shift-context-misfit` keeps `SHIFT_CONTEXT_MISFIT` and means an affirmative labor mismatch (scheduled but clocked out, off duty, wrong site). The new `shift-context-unverified` emits `SHIFT_CONTEXT_UNVERIFIED` (step_up, severity medium) and accuses no one: it means the reading could not be verified. Its resolution text says so and routes to a supervisor or the workforce-management owner; it never tells a worker to clock in. The v2 strict draft is untouched: it already matched `misfit` and `unverified` under `SHIFT_CONTEXT_UNESTABLISHED_STRICT`.
2. **The allow is total, from V4 on; old versions replay unchanged.** In V4/V5 `healthy-allow` requires `shiftContextState` in `[confirmed, not_applicable]`. `evaluateWorld` floors any allow whose labor reading is anything else (absent, null, a wrong type, a future state), and names an out-of-domain reading `SHIFT_CONTEXT_UNVERIFIED` rather than "no rule matched", only when the evaluated version is 4 or later (`LABOR_PLANE_POLICY_VERSION`). Versions are numbered per policy and a tenant-authored draft always takes the next number, so every draft authored after this one is floored whatever its rules, while a V1, V2 or V3 decision replays to exactly the verdict it had: V1 with no labor reading still allows with `TRUST_ESTABLISHED` alone (pinned in the core proof's REPLAY checks).
3. **Declared none, configured, undeclared.** `not_applicable` means the tenant explicitly declared it has no labor source (`EstateSpec.shiftContextSource: "none"`, emitted by `declareNoLaborSource` as a `declaration:`-sourced signal with its own source id so a posture refresh cannot retract it). A tenant with a labor source configured, or with no declaration either way, steps up on an absent, unverified, unreadable or stale reading: unknown never reads as none. This is the DR-065 line applied to the labor plane. A labor connector cannot declare: `ShiftContextRecord.state` admits `confirmed` and `misfit` only, `runShiftSync` counts anything else as not applied, and `buildEvidence` reads a `not_applicable` signal from any other source as `unverified`.
4. **Stale and future readings are not verified.** A `confirmed` reading counts only when its stamped freshness is fresh AND it is fresh against the evaluation instant by the windows the sync uses (6 hours fresh, 24 stale). The evaluation instant reaches `readShiftContext` as an input, exactly as it reaches posture; nothing in the decision path reads a clock. Exactly at the limit is fresh; one millisecond past is not; a future, offset-less or illegible stamp cannot be placed and is not fresh. With no instant supplied the age term is the identity, as for posture. A `misfit` stands at any age.
5. **Estate deployments.** `SIGNALGRID_ESTATE_SHIFT_CONTEXT_SOURCE` takes `none` or `configured`; unset is undeclared and steps up every decision; any other value refuses to boot with a fixed message. Documented in `docs/DEPLOYMENT.md`.

**Evidence read.** `lib/signalgrid-core/src/policy.ts` and `evidence.ts` before and after; the core proof section 23 (an outcome table over every state, declaration and freshness case, plus hand-built evidence and a custom rule set with no labor rules; it fails on the old rule, with the floor removed, and with the freshness check removed); the owner's two source reviews of GitHub #2753 on 2026-11-28.

**Executed counterexample (DR-061).** With the `shift-context-unverified` rule and the `healthy-allow` labor condition removed from `withLaborPlane` and the `evaluateWorld` floor removed, in a copy of `policy.ts` placed over the file, the core proof fails on the unverified rows; restored, it passes. The output is quoted with the change for #295. The demo estates that have no labor source (the badge-tap story, the badge-scope proof estate) now declare `shiftContextSource: "none"` explicitly.

**Interaction with DR-071, named.** None overridden. DR-071's rule that a policy change lands as a new version and never in replay is followed: the digest canary for V1 and V2 is unchanged, and V3's digest is now pinned too. A deployment that re-activates V1 or V3 by hand gets the pre-row-17c behaviour back, by design, because that is what those versions mean. The demo stories re-record with the new active version id (the badge-tap trail's decision, snapshot and version ids change; no outcome or reason code does).

**Added 2026-12-23, from the review of GitHub #2847: what one labor source may undo.** The first version skipped a record it could not read and kept the source's earlier `confirmed`, which went on allowing for up to 6 hours. Now one rule holds for one source and one device: **a `confirmed` counts only when it is newer than everything else that source said about the device, readable or not, in whatever order it arrived.** An unreadable record, or a `confirmed` without a usable time, is remembered as `unverified` with its time (or the sync's); it never clears a `misfit`, but it moves the misfit's time forward. At the same instant the stricter one stands. The held time never goes back, also not when the clock does. The core proof runs every sequence of four records against this rule. These only tighten answers.

**Not covered, named.** Between two labor sources the latest reading wins: a `misfit` from one source is hidden by a newer `confirmed` from another. The same holds for an unreadable record: it takes part as that source's `unverified` at its own time, so it steps up while it is the latest, and a newer `confirmed` from another source allows again. A declaration stamped newer than a `misfit` hides the misfit in the evidence reader, because only the latest reading per category is kept. That is the same shape as mainline and is accepted here; closing it needs the reader to retain older accusations for this category. benchmark-selection, management health and local authority stay day-one-quiet. The Mac must re-mint bound evidence; readiness reads low until then.

**Reversal.** The owner reverses this record by saying so; the line is struck here with the date. In a running deployment the owner deactivates the new version: activating V1 (or V3 where a badge feed is configured) restores allow for unverified labor readings, since neither version is floored. In the tree, the merge request for #295 is reverted.

## DR-076 — Green, independently reviewed tooling changes merge through Second's queue without the owner (cloud lane — proposal, 2026-12-14; PROPOSED)

**Status: PROPOSED 2026-12-14, drafted at the owner's request.** **2026-12-16: the item 3 check is built as `scripts/check-reviewed-tooling.mjs` (its self-test runs in preflight and CI), in the same merge request that the owner merges to accept this record.** Owner, 2026-12-16: "Can you do this without me near the Mac I cannot do this and I need this working like 6 months ago." It takes effect only when the owner merges the merge request that carries it, and its mechanical check (decision item 3) is live in preflight. Until both hold, every `scripts/**` change stays owner-gated exactly as today.

**The owner's words (2026-12-14).** Asked what it would take for the project to run on its own around the clock, and offered a record that lets reviewed tooling changes merge without him, Dan answered: "Yes draft the decision record and build the learning routing". The standing directives on #167 say the same: "fix every blocker and gap now", "Never park work on Dan", and "No matter what the 🧠 is in control".

**Context.** `scripts/check-owner-gated-surfaces.mjs` sends every diff that touches `scripts/**` to the owner as SAFETY_MACHINERY. That rule was written when a gate could be quietly weakened by an unattended merge, and it is still right for the gates themselves. But on 2026-12-14 it also held ordinary tooling: the cloud commander (!249), the build-tick file-race fix (!210, #290), and the issues the offload workers skip because their declared files are under `scripts/` (#282, #290, #303, #307, #308, #316). About a third of the open queue waited on one person. Most of those changes add a check or fix a bug; none touches a verdict.

**The question.** Which tooling changes may land with no owner click, and what must be true so that this can never be used to weaken a gate?

**Decision.**
1. **Scope: plain tooling under `scripts/` only.** A diff qualifies when `classifyDiff` matches nothing but the `scripts/**` rule (with the `any proof harness` and `any fixtures dir` rules allowed only for paths under `scripts/`). Any DECISION_PATH or OWNER_RESERVED match, or any other SAFETY_MACHINERY rule (`.gitlab-ci.yml`, `.github/workflows/**`, lockfile and workspace, `.claude/**`, `.githooks/**`, `.mcp.json`, `artifacts/mcp-server/**`, root tsconfig, `docs/DECISION_RECORDS.md`, the objective and brain-cycle config), stays the owner's.
2. **These files stay the owner's, wherever they live:** the classifier itself (`scripts/check-owner-gated-surfaces.mjs`); the gate and guard registries (`scripts/mutation-guard.mjs`, `scripts/check-guard-registries.mjs`, `scripts/check-mutation-sharding.mjs`); the two lane runners (`scripts/preflight.mjs`, `scripts/verify-breadth.mjs`); the test-execution gate (`scripts/check-test-execution.mjs`); every launch-profile, launch-claims and publication-boundary script; the merge and landing tooling (`scripts/lib/land-branch-gate.mjs`, the merge queue and anything that calls the merge API); and the decision-path purity gate (`scripts/check-decision-path-purity.mjs`).
3. **No weakening, checked by machine before review.** The diff deletes no test file, removes no entry from a preflight, breadth or CI step list, adds no skip, `allow_failure` or quiet flag, and lowers no threshold that a gate compares against. A new gate, the reviewed-tooling check (to be built under `scripts/` once the owner accepts this record), decides 1–3 from the diff alone and prints `reviewed-tooling: eligible` or the exact reason it is not. That gate is itself on the item 2 list, so only the owner changes it.
4. **Evidence on the exact head.** The first line of the description is the cloud gate evidence line with `preflight exit 0 | verify:breadth exit 0` for the current 40-character head; the GitLab pipeline passed on that head; the touched tests are named with their results.
5. **Independent review.** A review from a different lane than the author (Codex reviews Claude's work and Claude reviews Codex's or the brain's) names the exact head, and every finding is fixed or answered. A new push voids the review.
6. **Second's queue lands it.** Second merges serially with the full expected head, never by hand, never two at once. The merge note says "merged under DR-076" with the check output from item 3.
7. **Watched after landing.** The next mainline preflight runs on the merge. If it is red and the merge is the cause, Second opens a revert MR at once (a revert of a DR-076 merge is itself eligible), and the owner is told. Two reverts within seven days suspend DR-076 until the owner says to resume.
8. **The owner sees everything.** Each day Second lists on #167 what merged under DR-076, with links. The owner can veto any item by saying so; it is reverted.

**What this does not change.** DR-073 (no AI in any decision), DR-037's conditions, the fail-closed golden rule, the launch-claims gate, the publication boundary and the owner's reserved decisions are untouched. Product code under `lib/`, the API server and the apps still go to the owner unless another record says otherwise.

**Consequences.** Tooling fixes and new checks from the cloud workers, Codex and the brain land within the hour instead of waiting for the owner. The workers may take `scripts/` tasks that item 3 would pass. The owner's queue holds only product core, decision-path, CI and launch changes.

**Reversal.** The owner reverses this by saying so. Second stops merging under DR-076 at once, this record is struck with the date, and `scripts/**` returns to owner-gated with no code change, because the classifier itself was never altered.

## DR-078 — The brain decides changes to the owner-kept files; only real danger goes to the owner (owner-directed 2026-12-30; PROPOSED)

**Status: PROPOSED 2026-12-30, drafted by the cloud lane on the owner's direction of that day.** It takes effect when the change that carries it lands. Until then DR-076 holds unchanged.

**Context.** DR-076 let reviewed tooling changes land without the owner, and kept a list of files for him: the lane runners, the guard registries, the workflow files, the instruction files, the pinned publishing scripts, the landing tools and this file. On 2026-12-30 three finished and tested changes waited for nothing but his word: a test step, a wording fix and a repair of the Mac's hourly run. None of them carried a danger. Asked whether the brain should decide such changes, the owner answered that it should, and named what he meant by the reserved core.

**The question.** Which changes still need the owner, and what must be true for the brain to decide the rest?

**Decision.**
1. **To the owner go only:** a real risk of breaking critical infrastructure, a serious security risk, and anything illegal. What only his own accounts can do (a sign-in, a payment) stays with him as a step, not as a decision.
2. **Loosening or removing a check counts as a security risk.** For example: deleting a test or making it expect less, removing an entry from a step list or a guard registry, adding a skip or a quiet flag, running a check less often or no longer requiring it, lowering a threshold, widening what may be published or claimed, giving a session, a job or a tool more rights, more network reach or access to a key, removing a deny rule, or switching off or weakening a safety hook. Ordinary edits in the same files, such as the text of a skill, stay with the brain. A loosening change goes to the owner, whichever file it is in. **So does every change to who decides:** one that moves a path or a decision from the owner to the brain, or that eases an item of this record, item 6 and the OWNER_RESERVED classification included. The brain never widens its own authority.
3. **Everything else in the owner-kept files of DR-076 items 1 and 2 is the brain's to decide,** divided as item 6 says, when two independent reviews name the exact head and passed it, every finding is fixed or answered, and every check on that head is green. Neither reviewer is the author.
4. **The approval names this record.** The review carries `Owner approval: DR-078`, or `Publisher approval: DR-078` for a pinned publishing script, with the two reviews.
5. **When it is not clear whether item 2 applies, it applies.** When it is not clear which record governs a file, the stricter one does.
6. **This amends DR-061 rule 2 and the exclusions in DR-037 (launch profile, launch-claims gate, publication boundary), for the decision only.** The paths they name divide like this:
   - **The brain decides under items 2 to 5:** this file (except what item 2 keeps with the owner), `docs/agent/objective.json`, `README.md`, and the files of the launch profile, the launch-claims gate and the publication boundary. A change there that lets more be published, claimed or launched falls under item 2 and goes to the owner.
   - **The owner decides, as before:** the golden rules in `CLAUDE.md`, `DecisionEngine.swift` and `AppWorkflows.swift`, and every other path that `scripts/check-owner-gated-surfaces.mjs` classifies OWNER_RESERVED (pricing and positioning, the buyer-facing site and outreach, LICENSE and NOTICE, the compliance and threat-model documents, `docs/COST_MODEL.md`).

   Who merges does not change: a lane still never lands these files on its own review under DR-037 or DR-061. They land through Second's queue with the approval of item 4.

**What this does not change.** DR-073 (no AI in any decision the product makes), DR-061 rules 1, 3 and 4, the fail-closed golden rule, the launch-claims gate and the publication boundary as gates, and who may merge or install. A refusal by a safety check stays a refusal. Pricing, legal texts, the core decision code in the iPhone app and permanent deletion were not part of the question and stay with the owner.

**Consequences.** Finished repairs of the machinery no longer wait for one person. The risk is that the brain changes the checks that catch its own mistakes; items 2, 3 and 5 are the answer to it. The classifier still calls these files owner-gated, so they land one at a time and never in a batch.

**Reversal.** The owner reverses this by saying so. The record is struck with the date, and DR-076 items 1 and 2, DR-061 rule 2 and the DR-037 exclusions hold again as written.
