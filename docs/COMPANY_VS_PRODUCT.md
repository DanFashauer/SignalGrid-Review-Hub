# Company-building vs product-building — the boundary, drawn where it already is

**RATIFIED by the owner, 2026-08-18: one repository, explicit boundary.**

The owner asked whether company-building and product-building need separating.
The honest answer: **the separation already exists inside this repository, and
making it physical (two repos) today would weaken the product's strongest
property.** This document draws the existing boundary explicitly, states the
recommendation and its reasons, and names the concrete triggers that would
flip the answer — so the decision is recorded rather than re-argued.

A third part, **the brain**, was added to this page on 2026-12-28. It names work
that was already here and changes nothing in the decision above: still one
repository.

## The three parts, as they stand

A customer gets something from the company and from the product; the brain exists
only so that both get done.

**Product-building** (the thing that must be provably true):

| Surface | What lives there |
| --- | --- |
| `lib/*` | decision core, connectors, flows, bridges — the deterministic engine |
| `artifacts/api-server`, `artifacts/signalgrid-*` (except the marketing site, below), `artifacts/mcp-server` | the served surfaces |
| the scripts named under "Which scripts are the product's" | they prove or build the product itself |
| `native/*`, `firmware/*` | the app and dock surfaces (launch profile classifies each) |
| the technical documents | `docs/CI_AND_VALIDATION.md`, `docs/LAUNCH_PROFILE.md`, `threat_model.md`, the live-integration write-ups (`docs/*_LIVE_INTEGRATION.md`) |

**Company-building** (the thing that must be persuasively true — and is held
to the same honesty bar):

| Surface | What lives there |
| --- | --- |
| `docs/research/*` | competitive briefs, partner candidates, market landscape, design studies |
| `docs/EXECUTIVE_ONE_PAGER.md`, `OUTREACH_EMAIL_TEMPLATES.md`, `FIRST_CALL_TALK_TRACK.md` | outreach voice (hello@signalgrid.app lives ONLY here) |
| `docs/PARTNER_ONBOARDING.md`, `SECURITY_QUESTIONNAIRE_PACK.md`, `PILOT_SCOPE_SKELETON.md` | the partner/assessor path |
| `docs/OWNER_ACTIONS.md`, `docs/INTAKE_LEDGER.md`, `docs/BUILD_BACKLOG.md` | operating memory — deliberately spanning all three parts |
| `artifacts/signalgrid-web` | the marketing site — a company artifact BUILT like a product artifact, and truth-swept like one |

**The brain** (the thing that does the work — the tools, sessions, checks and
timers; none of it is part of what a customer gets):

| Surface | What lives there |
| --- | --- |
| `scripts/`, except the scripts named below | the gates and guards, preflight and the other runners, the lane mail, raised hands, the simulation-request loop, the Mac tick, the installers for agent tools |
| `.github/` | the CI workflows, their timers, the pull request template |
| `docs/agent/` | how the work is run: the broker's rules, the loop, the lessons, the rosters |
| `CLAUDE.md`, `AGENTS.md`, `.claude/`, `.agents/`, `.githooks/` | what every session reads or runs before it changes anything |
| `artifacts/lane-messages/`, `artifacts/raised-hands/`, `artifacts/agent-heartbeats/`, `artifacts/sim-requests/`, `artifacts/sim-results/` | the records that the sessions leave for each other |
| the unattended lanes | the scheduled cloud builders and reviewers and the Mac tick; `docs/agent/BROKER.md` says who does what |

What is not the brain: anything a customer runs, reads or signs. A check belongs
to the brain even when the file it checks is product code or a company page; the
file stays where it is.

### Which scripts are the product's

The test: a script is the product's when it runs, tests or builds the product, or
when the product's own code reads it. Every other script is the brain's, and so is
a new one until it is named here.

- **Proofs, tests, demos and database commands:** `scripts/src/`, with their
  recorded inputs in `scripts/fixtures/`. Ten files there are the brain's,
  because they test the way of working, a tool for sessions or the wording of
  documents:
  `lane-messages-proof.ts`, `sim-requests-proof.ts`, `operating-method-proof.ts`,
  `phase-gate.ts`, `phase-pr-report.ts`, `phase-summary-check.ts`,
  `level-10-audit.ts`, `mobile-app-catalog-proof.ts`,
  `unsafe-claim-classifier.ts` and `unsafe-claim-proof.ts`.
- **Build a part of the product:** `scripts/ensure-lib-build.mjs`,
  `scripts/build-room-console.mjs`, `scripts/build-evidence-coverage.mjs`,
  `scripts/build-postman.mjs`, `scripts/gen-reason-codes.mjs`,
  `scripts/generate-core-normalization-version.mjs`,
  `scripts/gen/build-cis-catalog.mjs`, `scripts/mac/linux-web-build.sh`.
- **Run the product and test it while it runs:** `scripts/dev-simulator.cjs`,
  `scripts/smoke-stack.mjs`, `scripts/docker-verify.mjs`,
  `scripts/run-bruno-collection.mjs`, `scripts/run-live-lanes.sh` (with
  `scripts/lab/`), `scripts/fixture-idp.mjs` and its compose file,
  `scripts/playwright.config.ts` (builds and serves the web surfaces for the
  browser tests), `scripts/mac/mcp-up.sh` (builds and starts the MCP server),
  `scripts/mac/desktop-window-smoke.sh`, `scripts/mac/ios-shell-repair.sh`,
  `scripts/mac/ios-decision-walk.sh` with its `.mjs`, and
  `scripts/verify-breadth.mjs`, whose steps are product proofs and one design
  check.
- **Read by the product's own code:** `scripts/launch-profile.mjs`. The MCP server
  imports it when its `launch-profile` resource is read
  (`artifacts/mcp-server/src/index.ts`).

The other runners that start many checks at once (`scripts/preflight.mjs`,
`scripts/verify-all.mjs`, `scripts/mac/run-everything.sh`) are the brain's: they
start the product's proofs and the brain's own gates alike. So is
`scripts/mac/sg-stack.sh`: it looks after other vendors' containers on the Mac,
not the product. Shared helpers in `scripts/lib/` count with the brain too, even
when a product script uses one.

## Recommendation: one repository, explicit boundary — not a split

Three reasons, in order of weight:

1. **The gates are the moat, and they only bite across the boundary.** The
   cited-path gate holds every company claim against the product tree; the
   docs-sanity and figure guards fail the build when marketing drifts from
   measurement; the website truth pass was possible BECAUSE the site sits in
   the same tree as the proofs it must not contradict. Split the repos and
   every one of those checks goes blind exactly where over-claiming happens.
2. **One founder, one review surface.** Two repos double the PR queues, the CI
   fleets, the sync gates, and the places a bot must watch — for a team of one
   plus agents, that is pure overhead with no isolation benefit.
3. **The estate is already consolidating, not expanding.** Seven repositories
   exist; two (dev, signalgrid) are retirement-pending on the owner board.
   Adding an eighth while retiring two would move against the current.

## The triggers that flip this answer

Recorded so the split happens for a reason, not a mood:

- **A person joins who needs company docs but must not hold the code** (a
  fractional exec, an agency, a diligence data room) — split the company docs
  into a private repo at that moment, and keep a cited-path gate pointing back.
- **The website needs its own deploy cadence** faster than the product's CI.
- **An investor process demands a clean data room** — export, don't fork: the
  one-pager, questionnaire pack, and pilot skeleton are already self-contained.

## The watch fabric — which agent checks what, and when

This table is the answer to "are the bots synced and always validating". Every
result below was read on the date in the heading; nothing is carried over from an
earlier reading. "Not checked" means exactly that. Workflow results are the runs
GitHub Actions lists for each workflow on `SignalGrid_Alpha`.

| Watcher | Cadence | Scope | What was read, as of 2026-12-25 |
| --- | --- | --- | --- |
| Per-push CI (the job count is printed by `node scripts/check-preflight-ci-parity.mjs`, never typed here) | every push/PR | full gate suite, both prod stacks, CodeQL, secret scan, SBOM | ✅ all three workflows succeeded on the push of `3a177022e`: [`SignalGrid CI`](https://github.com/DanFashauer/SignalGrid-Review-Hub/actions/runs/51836578036), [`CodeQL`](https://github.com/DanFashauer/SignalGrid-Review-Hub/actions/runs/51836578143) and [`Supply Chain`](https://github.com/DanFashauer/SignalGrid-Review-Hub/actions/runs/51836578152) |
| Scheduled Verification | daily 07:17 UTC (GitHub started the last three runs near 14:50 UTC) | full preflight (`node scripts/preflight.mjs`) + breadth lane on the default branch; opens a tracking issue on regression | ✅ succeeded on [2026-12-25](https://github.com/DanFashauer/SignalGrid-Review-Hub/actions/runs/51801871648), [12-24](https://github.com/DanFashauer/SignalGrid-Review-Hub/actions/runs/51608300988) and [12-23](https://github.com/DanFashauer/SignalGrid-Review-Hub/actions/runs/51361147839); the [12-22](https://github.com/DanFashauer/SignalGrid-Review-Hub/actions/runs/51089166889) and [12-21](https://github.com/DanFashauer/SignalGrid-Review-Hub/actions/runs/50850740358) runs were cancelled |
| Mac lane (full suite) | weekly Mon 06:00 UTC | the macOS CI mirror of the harness | ⛔ not running weekly: the last run [succeeded on 2026-11-23](https://github.com/DanFashauer/SignalGrid-Review-Hub/actions/runs/45228612421), and the [run list](https://github.com/DanFashauer/SignalGrid-Review-Hub/actions/workflows/mac-lane.yml) shows none after it |
| CodeQL + supply-chain | weekly Mon 07:17 UTC | static analysis + SBOM/secret sweep | ⛔ split: CodeQL [succeeded on 2026-12-21](https://github.com/DanFashauer/SignalGrid-Review-Hub/actions/runs/50850757313); Supply Chain [failed that day](https://github.com/DanFashauer/SignalGrid-Review-Hub/actions/runs/50851641904) in its secret-scan job (`gitleaks`), and so did its three scheduled runs before that ([11-23](https://github.com/DanFashauer/SignalGrid-Review-Hub/actions/runs/45246522238), [11-16](https://github.com/DanFashauer/SignalGrid-Review-Hub/actions/runs/43913309388), [11-09](https://github.com/DanFashauer/SignalGrid-Review-Hub/actions/runs/42664652311)). The same workflow [succeeded on the push](https://github.com/DanFashauer/SignalGrid-Review-Hub/actions/runs/51836578152) of `3a177022e`; the cause of the scheduled failures was not checked |
| Dependabot | monthly, grouped (`.github/dependabot.yml`) | dependency currency | last update run [succeeded on 2026-11-27](https://github.com/DanFashauer/SignalGrid-Review-Hub/actions/runs/46074935718); 2 of its pull requests are open: [#1379](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/1379) and [#2715](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/2715) |
| Codex review bot | when a pull request opens or a draft is marked ready ([its own summary comment](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/2984#issuecomment-8073491661)) | independent automated review | ⛔ active, but out of allowance: on 2026-12-25 it answered a new pull request with a [usage-limit notice](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/2984#issuecomment-8073492307) instead of a review; its last inline review comment is [dated 2026-12-24](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/2889#discussion_r5041276953). (This row said "retired" from 2026-09-06.) The in-repo reviewer role (`docs/agent/ORG.md`, `.claude/skills/signalgrid-reviewer/SKILL.md`) does not depend on it |
| Cloud agent session | hourly builder runs (`docs/agent/BROKER.md`, "Cloud workers A–D (hourly)") + PR webhooks | drive-to-green on watched PRs, lane inbox, sim-request loop | builders ✅: two pull requests opened by cloud builder runs on 2026-12-25, [#2984](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/2984) (this table) and [#2982](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/2982); watched PRs, lane inbox and sim-request loop not checked |
| Owner's Mac lane | when awake | `sim:run-requests`, live evidence mint, lane mail | ✅ last tick recorded 2026-12-25 15:54 UTC (`artifacts/agent-heartbeats/mac-lane-tick.json`); live evidence minted 2026-12-24 (`artifacts/live-evidence/mac-run.json`); 1 simulation request pending, `objective-loop-evidence-fresh-2026-12-25` (printed by `node scripts/check-sim-requests.mjs`) |
| `scan:estate` | on demand (needs /workspace clones, or origin-verified siblings beside the main checkout) | cited paths across all seven repositories | not checked for six of the seven: this checkout reached only this repository (1/7 scanned, 0 broken citations) |

Two known holes, stated rather than smoothed: the estate scan is on-demand
(not CI — CI has one checkout), and the Mac lane is a human-cadence watcher by
design — its pending work is always visible via `check-sim-requests` and
`check-lane-messages`, which report but never silently pass.
