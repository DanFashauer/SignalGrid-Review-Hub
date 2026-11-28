# Gate audit — 2026-11-23

Owner ask (verbatim, 2026-11-23 ~02:00Z): "need you to review all the checks implemented and validate they're still worth having and doing because it might be causing more issues and getting stuck in loops with only portions being done vs whole so need to implement a solution that works and fixes any and all blockers going forward and now."

## Answer

Most checks are worth keeping. They are cheap and deterministic: 358 of 455 preflight steps take under 1 s each, 1.6 min in total. The loops come from a handful of gates whose verdict depends on something the pull request does not control: another lane's heartbeat, the wall clock, or how busy the host is. Three of those blocked PRs and are fixed on this branch. Eleven steps use 53% of preflight wall time (14.2 of 27.0 min). They are listed as proposed fixes that need an owner decision, and they are unchanged.

## How this was measured

Every number below comes from command output captured on 2026-11-23 in the cloud container (4 vCPU). Nothing is from memory.

- **Wall time per step.** `PREFLIGHT_TIMINGS=<file> node scripts/preflight.mjs`, a new opt-in that writes one JSON line per step and never changes a verdict.
  - *Before* is mainline `4ee70d30` with only that timing patch applied.
  - *After* is this branch.
- **Inputs.** A static scan of each step's command and the scripts it invokes. It flags clock reads (`Date.now()`/`new Date()`), network (`fetch`, `gh api`, `git fetch`), other-lane state (heartbeats, mailbox, sim requests, raised hands), host parallelism and `DATABASE_URL`. The scan is coarse: most flagged self-tests inject fake clocks. Every flagged gate that can *fail* on a clock was then read by hand (listed under Findings).
- **CI failures.** The last 300 workflow runs, read through the Actions API: 2026-11-22T12:16Z to 2026-11-23T02:04Z. Every failed job and its failing step was listed, and the inner gate was taken from the job log. This is a one-day sample, not a long-run rate. The API reports a capped total, so earlier runs were not read.
- **Defects caught.** Over the 10,791 commits on `origin/SignalGrid_Alpha` (2026-05-14 to 2026-11-22), the table counts commit messages that name the gate's script or `pnpm` alias (`mentions`). The second number counts those that also use a catch word: caught, found, regression, bug, went red, and similar. It is a lead, not proof. A mention is not a catch, and silence is not uselessness.
- **Duplicates.** No two preflight steps share a command (an exact-match check over all 455). Semantic duplicates were not audited and are named as remaining risk.

## Totals

| | Before (mainline) | After (this branch) |
|---|---|---|
| Full local preflight | **FAILED at step 360** ("Raised hands") after **19.1 min** (`real 19m8s`): `heartbeat:mac-lane-tick silent 10.5h … NO hand raised`. Steps 361–453 never ran. | **PASSED** in **27.0 min** (`real 26m58s`), with the same stall shown as `REPORTED` |
| Steps 0–360, same commands | 19.1 min | 18.9 min |
| Steps 361–end | not reached | 8.1 min (included the first version of the new gate at 16.9 s; the deterministic version takes about 1.7 s) |
| Throughput bench | 16.4 s here; passed in this run | unchanged cost; only its *host-starved* verdict changes |
| PR failures in the 300-run sample caused by a gate fixed here | 2 of 8 (`Raised hands` on Mac slice 4: runs 45088787314 and 45090389817) | 0, by construction (falsified below) |
| Scheduled failures caused by a gate fixed here | 1 of 1 (`Decision-throughput saturation gate`, self-hosted Mac: run 45039962447) | reported, not failed, on a shared host |

**Minutes per PR.** The gates themselves cost the same: +0.3 min for the new gate. What changes is the re-run loop. With the brief's figures (about 40 min re-qualification plus about 45 min CI per spurious red), each clock-caused red cost about 85 min. In the sample, 2 of the 37 Mac-runner runs went red on raised hands. That is an expected **≈4.6 min per run before → 0 after** from that cause alone (2/37 × 85). Separately, while a stall lasts, **every** local preflight fails (above), so a PR cannot meet DR-037's two-exit-0 rule at all. That blocking time is now zero.

## Findings and what was done

1. **Raised hands (`scripts/raised-hands.mjs --check`): DEMOTE (done; ratified by the owner on 2026-11-23 on PR #2604, superseding DR-054 §5's "preflight stays fatal").**
   - *Problem.* Its stall verdict is another lane's heartbeat measured against the wall clock. CI's own step had used `--warn` since DR-054 §5 (2026-09-24), but local preflight did not, and the four Mac PR slices run preflight's list. So every PR's slice 4 failed whenever the Mac's lane tick went quiet for 9 h, and so did mainline's own local preflight (measured above).
   - *Change.* Preflight now runs `--check --warn`, with a `surface` so the stall prints as `REPORTED`, never as a bare pass. Register integrity (an unreadable hand, a route naming a missing agent) still fails everywhere.
   - *Where it still blocks.* The strict `--check` runs in a new `stall-gate` job in `.github/workflows/raised-hands.yml`, hourly and on every mainline push. It is a separate job, so a stall is a red run of that workflow and does not trip the "this job itself failed" comment. The hourly issue still lists every stall.
2. **CI liveness (`scripts/check-ci-liveness.mjs`): FIX (done).**
   - *Problem.* "Did the scheduled mutation sweep succeed in the last 48 h" is the wall clock and another workflow's state. It was fatal on every PR, and the 2026-10-22 note in that file records GitHub's flapping `status` filter turning every open PR red.
   - *Change.* `darkSweepBlocks(env)` returns false only for `pull_request` / `pull_request_target`. There, the three clock and network verdicts (API unreachable, state unreadable, sweep stale) print `REPORTED —` and exit 0.
   - *Where it still blocks.* Push, schedule, a manual dispatch and an unknown event name stay fatal (unknown tightens). A missing token is a broken step and stays fatal everywhere. Six new self-test cases cover the scope; the self-test now passes 66/66.
3. **Decision-throughput bench (`scripts/src/throughput-bench.ts`): FIX (done).**
   - *Problem.* `host-starved, INCONCLUSIVE` means a slot never measured clean because the host was busy. The bench itself says the cause is not determined. On a shared host it failed full preflight whenever a second workload ran.
   - *Change.* New `--host-starved=report|fail`; `fail` is the default and any other value is refused. Preflight and CI pass `report`. A host-starved run in report mode prints `INCONCLUSIVE — host-starved …` and `BENCH-RECORD … "verdict":"inconclusive"` and exits **3**, never 0. Preflight declares `inconclusiveExit: 3` for the step: it keeps running the other steps, then ends `Preflight NOT PASSED — N step(s) INCONCLUSIVE` with exit 3, and the slice aggregate does the same. So DR-037, which reads exit 0 as passed, can never count an unmeasured run (owner ruling 2026-11-23, after the steward lane's objection on PR #2604). A rerun on a quieter host clears it.
   - *Still fatal.* A **clean** collapsed pair, the single-core floor, and determinism under concurrency stay fatal under `report`. An isolated host keeps the strict verdict by omitting the flag.
4. **New gate, `scripts/check-blocking-scope.mjs`.** It holds all three changes from both sides, in preflight and CI:
   - the wiring: `--warn` plus surface in preflight; a strict `--check` on schedule and mainline; `darkSweepBlocks(process.env)`; `--host-starved=report` everywhere the bench runs;
   - the bench's decision, deterministically: report-or-fail is the pure `starvedDisposition()`, which the bench self-tests with fixed inputs before every measurement (a clean collapse stays judged under `report`). The first version drove real bench runs; PR review pointed out that a real run's outcome depends on the host, so it was replaced (the gate now runs in about 1.7 s, not 16.9 s). The real-run demonstrations were still done once by hand: a persistently starved slot gave exit 0 and REPORTED with the flag and exit 1 without it, and a shared lock (clean collapse) gave exit 1 with the flag;
   - `--self-test` plants six mutants, one per wiring clause, and each fails; a copy-tree mutation run also fails with 3 findings.

**Left unchanged on purpose.** Fail-closed decision-core gates, the launch-claims gate, the launch profile, the publication boundary, `review:invariants`, and `docs/DECISION_RECORDS.md`.

### Clock-dependent gates checked and kept

These read the clock but either only REPORT on it or fail only on a long, owned bound:

- **Report only:** `check-sim-requests` (pending is reported), `check-lane-messages` (unread is reported), `check-memory-freshness`, the RELIABILITY_SLO age in `check-proof-figures`, `check-mainline-workflow-streaks`, and `objective-loop`, whose one clock line is age reporting.
- **Scheduled routines (FIX, done in the follow-up commit):** `check-scheduled-routines` was fatal past 168 h never-fired or 30 days awaiting activation, on another lane's routine. Those two clock-only findings now go through the same rule as CI liveness (`scripts/lib/clock-gate-scope.mjs`): REPORTED on a pull request, fatal on the mainline push and the schedule. Every other finding stays fatal everywhere. Four self-test cases cover it (63/63).

## Owner decision needed

These are left unchanged. Each needs a call that is the owner's, either because it rescopes lane machinery the other lane owns or because it touches DR-037.

1. **Eleven costly steps (53% of preflight time).** Lane delivery 102.9 s, Proof tz-ordering 97.3 s, local-brain regression suite 92.7 s, skill instruction conflicts 90.1 s, proof-count sync 85.4 s, sim-script self-check 80.7 s, loop-state seam self-test 71.9 s, docs↔proof figure guard 69.4 s, lane repair 58.0 s, scratch-git hygiene self-test 57.2 s, staged Mac worker self-test 47.7 s.
   - *Mac cost.* On hosted macOS these grow sharply. Run 45026225873 timed out a slice (exit 124 at about 40 min), and its log shows lane delivery at about 1214 s and the loop-state seam self-test at about 611 s.
   - *Proposal.* Run each only when its own paths change (path-scoped), or move it to `verify:breadth`, where it stays visible.
   - *Why it needs you.* Several are lane-coordination machinery (`docs/LANE_COORDINATION.md`), and rescoping them changes what the Mac lane relies on.
2. **Re-run of one failed Mac slice forces all four.** `pr-mac-checks` reads only the current attempt's slice records, so "Re-run failed jobs" is refused and a full four-slice re-run (about 4 × 40 min of macOS) is the only path. That happened in runs 45038539041 and 45084757145; the second had all four slices green.
   - *Proposal.* Accept the newest record per slice whose `prHead` and plan hash match.
   - *In flight.* Draft PR #2597 (`claude/mac-aggregate-partial-rerun`) implements exactly this; it was not duplicated here.
3. **DR-037 full re-gate on every base move.** About 40 min local plus about 45 min CI each time the base moves. Narrowing it, for example a full re-gate only when the merge touches `scripts/**`, `.github/**` or `lib/**`, is a doctrine change and still needs your decision. Related, in flight: draft PR #2600 (one full preflight/breadth per host via a qualification lease).
4. **`check-scheduled-routines` long-fuse clock failures.** Done after the owner's go-ahead on 2026-11-23 (see "Clock-dependent gates checked" above).
5. **No RETIRE.** 50 steps have zero commit mentions, but they are cheap (most run under 1 s) and a zero count is not evidence of zero value. Retiring any of them should go row by row.

Lead #3 (Mac slices on drafts) is PR #2593 (`claude/mac-ci-skip-drafts`) and was not touched here. The silent `mac-lane-tick` heartbeat behind the raised-hands failures has its own fix in flight (draft PR #2594, a lane tick that survives a Mac reboot) and stale heartbeat hands are being cleared in drafts #2595 and #2596.

## Per-step table

Columns:
- **#**: preflight index on this branch.
- **before / after s**: wall seconds here. "—" means not reached, because the mainline run stopped at step 360.
- **inputs**: static-scan flags (`tree` means none).
- **CI fails**: count in the 300-run sample.
- **mentions/caught**: commit messages naming the gate / of those, with a catch word.
- **class** and **why**.

CI jobs outside preflight: `review-hub-ci.yml` mirrors preflight gates. The parity gate reports "42 jobs, 6 mirrored by preflight, 5 not a gate, 31 reported as uncovered"; that is unchanged here, and those jobs had **0** failures in the sample except the Mac-runner workflow (8) and Phase PR Evidence (1, a missing PR-body section on #2554's branch).

| # | step | before s | after s | inputs | CI fails | mentions/caught | class | why |
|---|---|---|---|---|---|---|---|---|
| 0 | Reap orphaned api-servers under this tree (ppid 1 only; live runs are left) | 0.0 | 0.0 | tree | 0 | 10/1 | KEEP | deterministic on the tree |
| 1 | Lockfile matches manifests (what CI installs with) | 0.6 | 0.6 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 2 | Docker carries every install-hook entrypoint | 0.0 | 0.0 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 3 | Branch-prune exact-tip regression (real CLI and name-only deletion mutants) | 0.4 | 0.4 | network | 0 | 0/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 4 | Loop-state seam self-test (squash-of-a-merge-tree, whitespace twin and same-name-ahead fixtures can fail) | 72.9 | 71.9 | clock+network+lane | 0 | 108/25 | FIX (proposed, unchanged) | costly (72.9 s here; Mac slices measured up to ~20 min for lane self-tests): scope to changed paths or move to breadth — owner decision |
| 5 | Lane delivery (protected PR topics and one-attempt readback) | 105.8 | 102.9 | clock+network+lane | 0 | 13/1 | FIX (proposed, unchanged) | costly (105.8 s here; Mac slices measured up to ~20 min for lane self-tests): scope to changed paths or move to breadth — owner decision |
| 6 | Lane original push (raw terminal and strict refusal unit) | 44.2 | 42.9 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 7 | Lane heartbeat mismatch (real uncertainty route, no refusal authority) | 15.8 | 15.2 | lane | 0 | 0/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 8 | Lane readback (bounded cadence and exact durable observations) | 33.6 | 31.5 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 9 | Invariant review self-test (a default-less switch / stray clock read must fail) | 0.4 | 0.4 | clock | 0 | 40/18 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 10 | Invariant review (fail-closed / determinism / Assist / truth) | 2.1 | 2.1 | clock | 0 | 40/18 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 11 | Clock-spelling matcher mutation guard (every listed mutant of the shared matcher must fail its self-test) | 2.0 | 2.0 | clock | 0 | 0/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 12 | Shell lint (the one language with no static analysis) | 4.5 | 4.2 | tree | 0 | 7/2 | KEEP | deterministic on the tree |
| 13 | Bash deny-list hook self-test (a wrapped `sh -c` payload and unreadable input must DENY) | 1.1 | 1.0 | clock | 0 | 11/4 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 14 | Bash deny-list gate self-test (a hung hook self-test must fail closed within the timeout and reap its descenda | 1.1 | 1.1 | clock | 0 | 11/4 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 15 | Docs-sanity self-test (a planted over-claim fails; empty scan roots fail via the floor) | 0.0 | 0.0 | tree | 0 | 87/24 | KEEP | deterministic on the tree |
| 16 | Docs sanity (required docs + unsafe-claim scan) | 0.7 | 0.7 | tree | 0 | 87/24 | KEEP | deterministic on the tree |
| 17 | Doc orphans (a new doc must be reachable from an index) | 0.1 | 0.1 | tree | 0 | 18/7 | KEEP | deterministic on the tree |
| 18 | Doc-orphan self-test (a prose mention is not a route) | 0.2 | 0.2 | tree | 0 | 18/7 | KEEP | deterministic on the tree |
| 19 | Lessons ledger self-test (each malformed row shape must fail) | 0.0 | 0.0 | clock | 0 | 16/2 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 20 | Lessons ledger (every incident has evidence and a landing) | 0.0 | 0.0 | clock | 0 | 16/2 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 21 | Land-branch push gate self-test (a missing, non-zero or stale sentinel must refuse the push) | 0.2 | 0.2 | tree | 0 | 8/1 | KEEP | deterministic on the tree |
| 22 | Staged Mac worker self-test (triage, review, limits and transport) | 50.3 | 47.7 | clock+network+lane+db | 1 (PR slice 1: run 45060955187, cause not in log) | 11/2 | FIX (proposed, unchanged) | costly (50.3 s here; Mac slices measured up to ~20 min for lane self-tests): scope to changed paths or move to breadth — owner decision |
| 23 | Local worker job-state proofs | 0.1 | 0.1 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 24 | Local worker task-selector proofs | 0.1 | 0.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 25 | Local worker task-selector C0 regressions | 0.1 | 0.1 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 26 | Entry identity: a query or fragment import is never the entry (#2185) | 0.1 | 0.1 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 27 | Local worker task-selector C0 proof envelope | 0.1 | 0.1 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 28 | Local worker proof-policy proofs | 0.1 | 0.1 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 29 | Local worker route-runner proofs (queue -> local LLM -> local sessions -> cloud, fail-closed) | 0.1 | 0.1 | tree | 0 | 2/0 | KEEP | deterministic on the tree |
| 30 | Local worker log-scan early refusal (no executor call before the hand) | 0.0 | 0.0 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 31 | Untracked-ignore input: a non-string is never ignored scratch and no coercion hook runs | 0.1 | 0.0 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 32 | MCP roster self-test (a drifted tool count, a ghost grant and an ungranted mcp__ call must fail) | 20.7 | 20.2 | tree | 0 | 33/0 | KEEP | deterministic on the tree |
| 33 | MCP roster (per-lane and per-skill grants; signalgrid-mcp tool count derived from the server source) | 1.1 | 1.0 | tree | 0 | 33/0 | KEEP | deterministic on the tree |
| 34 | Estate scan self-test (an unreachable or misidentified sibling must read NOT SCANNED; only an archived repo's  | 0.0 | 0.0 | network | 0 | 1/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 35 | Wire-truth ledger self-test (an unknown dimension, an undeclared bound symbol and an uncited live record must  | 0.0 | 0.0 | tree | 0 | 2/2 | KEEP | deterministic on the tree |
| 36 | Wire-truth ledger (live checks bound to real dimensions, tracked evidence and declared symbols; coverage count | 0.0 | 0.0 | tree | 0 | 2/2 | KEEP | deterministic on the tree |
| 37 | Index↔banner parity self-test (the gate must be able to fail) | 0.0 | 0.0 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 38 | Index↔banner parity (a bannered doc is not described alive in INDEX.md) | 0.1 | 0.1 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 39 | Cross-doc banner parity self-test (the gate must be able to fail) | 0.1 | 0.1 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 40 | Cross-doc banner parity (no live doc cites a bannered doc as live) | 1.0 | 1.0 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 41 | Published-page scope banner self-test (the gate must be able to fail) | 0.0 | 0.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 42 | Published-page scope banner (every page pages.yml publishes states its deferred scope) | 0.0 | 0.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 43 | Product-sentence drift self-test (the detector must find the planted sentences) | 0.0 | 0.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 44 | Product-sentence drift REPORT (never fatal on findings; fatal on a broken derivation) | 1.1 | 1.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 45 | Readiness figure self-test (the derivation must be able to fail) | 0.0 | 0.0 | clock | 0 | 15/3 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 46 | Readiness figure REPORT (never fatal on the number; fatal on a broken derivation) | 0.5 | 0.4 | clock | 0 | 15/3 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 47 | Postman collection tracks the /v1 spec (57 paths at registration) | 0.0 | 0.0 | tree | 0 | 5/0 | KEEP | deterministic on the tree |
| 48 | Gate census (every gate runs somewhere; self-test proves it can fail) | 0.3 | 0.3 | tree | 0 | 8/3 | KEEP | deterministic on the tree |
| 49 | Gate census self-test | 0.5 | 0.5 | tree | 0 | 8/3 | KEEP | deterministic on the tree |
| 50 | Failure-diagnosis registry audit (evidence paths still exist) | 0.0 | 0.0 | lane | 0 | 1/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 51 | Failure classifier self-test (exit contract + evidence parser) | 0.0 | 0.0 | lane | 0 | 1/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 52 | Gap scan (blocking findings fail; degraded scan is blocking) | 0.2 | 0.2 | clock+db | 0 | 2/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 53 | Gap scan self-test | 0.2 | 0.2 | clock+db | 0 | 2/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 54 | Decision vocabulary (one name for the decision transaction) | 0.1 | 0.1 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 55 | Product framing (current-truth surfaces reference PURPOSE.md) | 0.0 | 0.0 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 56 | Product-framing self-test (a permitted phrase may not match a retired pattern; a single positive is not a pass | 0.0 | 0.0 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 57 | Docs-HTML figure guard self-test (the gate must be able to fail) | 0.0 | 0.0 | tree | 0 | 2/0 | KEEP | deterministic on the tree |
| 58 | Docs-HTML figures (a rendered page may not contradict a derived figure) | 0.0 | 0.1 | tree | 0 | 2/0 | KEEP | deterministic on the tree |
| 59 | Derived-doc-figure self-test (a planted drift in each live document must fail) | 2.4 | 2.5 | lane | 0 | 55/20 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 60 | Doc line-count self-test (a planted drift must fail; the real tree must be clean) | 0.1 | 0.2 | tree | 0 | 66/22 | KEEP | deterministic on the tree |
| 61 | Doc line counts (every `path (N)` figure is within max(25 lines, 5%) of the file it names) | 0.2 | 0.1 | tree | 0 | 66/22 | KEEP | deterministic on the tree |
| 62 | Performance-figure self-test (a drifted or undated restatement must fail) | 0.0 | 0.0 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 63 | Performance figures (every restatement matches RELIABILITY_SLO.md and carries its date) | 0.1 | 0.1 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 64 | Sim-result provenance self-test (an unresolvable sha is reported; a non-ancestor and later evidence must fail) | 5.1 | 4.5 | network | 0 | 3/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 65 | Sim-result provenance (every result names a checkable commit and cites evidence no newer than itself) | 4.9 | 4.9 | network | 0 | 3/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 66 | api-zod wiring self-test (an orphan schema and a stale declaration must fail) | 0.0 | 0.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 67 | api-zod wiring (every generated input schema is invoked or declared client/type-only) | 0.0 | 0.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 68 | /api fixture-contract self-test (each of the four rules must be able to fail) | 0.0 | 0.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 69 | /api fixture contract (the document describes what the fixtures answer) | 0.0 | 0.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 70 | /v1 refusal-coverage self-test (a missing 401/429/400/404 must fail; the floors must fire) | 0.0 | 0.0 | tree | 0 | 2/0 | KEEP | deterministic on the tree |
| 71 | /v1 refusal coverage (every refusal the server returns is documented) | 0.0 | 0.0 | tree | 0 | 2/0 | KEEP | deterministic on the tree |
| 72 | Compose healthcheck self-test (a planted port without a healthcheck must fail) | 0.0 | 0.0 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 73 | Compose healthchecks (every published port has a service that says whether it answers) | 0.0 | 0.0 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 74 | Derived doc figures (a stated count equals the artifact it describes) | 1.2 | 1.2 | lane | 0 | 55/20 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 75 | Discovery-log self-test (a planted hardware-tally drift must fail; a hardware-tagged row must move the count) | 0.0 | 0.0 | tree | 0 | 4/2 | KEEP | deterministic on the tree |
| 76 | Discovery-log hardware tally (the typed Rh/Ch/Ph sentence matches the Running tally's marks) | 0.0 | 0.0 | tree | 0 | 4/2 | KEEP | deterministic on the tree |
| 77 | Documented-branch self-test (the gate must be able to fail) | 0.0 | 0.0 | network | 0 | 2/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 78 | Documented branches (a doc may not state a pruned branch as existing) | 0.1 | 0.1 | network | 0 | 2/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 79 | Cited paths (a doc may not cite a file that does not exist) | 0.9 | 0.9 | tree | 0 | 77/27 | KEEP | deterministic on the tree |
| 80 | Cited-path self-test (the gate can actually fail) | 5.2 | 5.0 | tree | 0 | 77/27 | KEEP | deterministic on the tree |
| 81 | Stamp citations (a re-measured stamp must backtick the repo paths it cites) | 0.2 | 0.1 | tree | 0 | 14/3 | KEEP | deterministic on the tree |
| 82 | Stamp-citation self-test (the gate can actually fail) | 0.5 | 0.5 | tree | 0 | 14/3 | KEEP | deterministic on the tree |
| 83 | Env-doc readers (an instructed SIGNALGRID_* variable must be read by something) | 1.2 | 1.2 | tree | 0 | 8/4 | KEEP | deterministic on the tree |
| 84 | Env-doc-reader self-test (the gate can actually fail) | 2.4 | 2.2 | tree | 0 | 8/4 | KEEP | deterministic on the tree |
| 85 | Markdown links (a relative link resolves from its own document to a tracked file) | 0.1 | 0.1 | tree | 0 | 17/8 | KEEP | deterministic on the tree |
| 86 | Markdown-link self-test (the gate can actually fail) | 0.2 | 0.2 | tree | 0 | 17/8 | KEEP | deterministic on the tree |
| 87 | Graph permission boundary (the page names exactly what the connector reads) | 0.0 | 0.0 | tree | 0 | 2/0 | KEEP | deterministic on the tree |
| 88 | Graph-permission-boundary self-test (the gate can actually fail) | 0.3 | 0.2 | tree | 0 | 2/0 | KEEP | deterministic on the tree |
| 89 | Send-copy banner (a send template is claim-scanned or bannered do-not-send) | 0.1 | 0.1 | tree | 0 | 3/0 | KEEP | deterministic on the tree |
| 90 | Send-copy-banner self-test (the gate can actually fail) | 0.1 | 0.1 | tree | 0 | 3/0 | KEEP | deterministic on the tree |
| 91 | SVG outcome ladder (a rendered decision ladder is allow · step_up · restrict · deny) | 0.0 | 0.0 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 92 | SVG-outcome-ladder self-test (the gate can actually fail) | 0.0 | 0.0 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 93 | SwiftLint custom rules (each regex fires on a planted positive, not on a planted negative) | 0.0 | 0.0 | tree | 0 | 2/0 | KEEP | deterministic on the tree |
| 94 | SwiftLint-rules self-test (the gate can actually fail) | 0.0 | 0.0 | tree | 0 | 2/0 | KEEP | deterministic on the tree |
| 95 | Role headings carry no status word (status lives in the entry's table) | 0.0 | 0.0 | tree | 0 | 2/0 | KEEP | deterministic on the tree |
| 96 | Role-heading-status self-test (the gate can actually fail) | 0.0 | 0.0 | tree | 0 | 2/0 | KEEP | deterministic on the tree |
| 97 | Postman coverage self-test (a planted orphan request must be reported) | 0.0 | 0.0 | tree | 0 | 5/0 | KEEP | deterministic on the tree |
| 98 | MCP-ecosystem-map self-test (the gate can fail both directions) | 0.0 | 0.0 | tree | 0 | 2/0 | KEEP | deterministic on the tree |
| 99 | MCP-ecosystem map (every externally-sourced family has an ecosystem row or a stated gap) | 0.0 | 0.0 | tree | 0 | 2/0 | KEEP | deterministic on the tree |
| 100 | Absence-check self-test (a word in a disclaimer is not the thing existing) | 1.2 | 1.0 | tree | 0 | 15/5 | KEEP | deterministic on the tree |
| 101 | Untracked-ignore self-test (verify-all: an untracked lockfile is source, scratch stays ignored) | 0.0 | 0.0 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 102 | Brain-freshness self-test (empty derivation + drift must fail; identical is clean) | 0.0 | 0.0 | lane | 0 | 0/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 103 | Brain-cycle decision self-test (ran:false=HARD NO, veto/owner-gated open nothing, consensus floor) | 0.0 | 0.0 | tree | 0 | 4/1 | KEEP | deterministic on the tree |
| 104 | Brain-cycle spine self-test (readBoard+decide integrate; malformed lens = ran:false) | 0.1 | 0.0 | tree | 0 | 49/8 | KEEP | deterministic on the tree |
| 105 | Package reachability self-test (a comment naming a package is not an import) | 0.0 | 0.0 | tree | 0 | 5/2 | KEEP | deterministic on the tree |
| 106 | Package reachability (a library nobody ships is a library nobody runs) | 0.1 | 0.1 | tree | 0 | 5/2 | KEEP | deterministic on the tree |
| 107 | Core normalization-version (the provenance stamp must track the code it names) | 0.2 | 0.1 | tree | 0 | 6/1 | KEEP | deterministic on the tree |
| 108 | Claim-inventory drift (the derived Markdown matches its JSON source) | 0.1 | 0.1 | tree | 0 | 25/6 | KEEP | deterministic on the tree |
| 109 | Claim-inventory self-test (the drift check can actually fail) | 0.1 | 0.1 | tree | 0 | 25/6 | KEEP | deterministic on the tree |
| 110 | Claim-inventory anchors (a quoted claim is still a quotation; absent is ratcheted) | 0.9 | 0.8 | tree | 0 | 26/8 | KEEP | deterministic on the tree |
| 111 | Claim-inventory anchors self-test (the check can actually fail) | 0.0 | 0.0 | tree | 0 | 26/8 | KEEP | deterministic on the tree |
| 112 | Cited symbols (a symbol named beside a code citation must still be in that file; missing is ratcheted) | 0.3 | 0.3 | tree | 0 | 17/5 | KEEP | deterministic on the tree |
| 113 | Cited symbols self-test (the check can actually fail) | 0.0 | 0.0 | tree | 0 | 17/5 | KEEP | deterministic on the tree |
| 114 | Inspiration catalog structure (a stated total, a row-wise URL claim, a constant column and a duplicate product | 0.1 | 0.1 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 115 | Inspiration catalog structure self-test (the check can actually fail) | 0.0 | 0.0 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 116 | Entry guards (a module's gate body runs only when it IS the entry, never on a filename match) | 3.8 | 3.6 | lane | 0 | 11/3 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 117 | Entry-guard self-test (the suffix form is flagged, the exact form is not) | 31.0 | 31.5 | lane | 0 | 11/3 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 118 | Container shipped-import model (every script a container ships alone has its relative imports shipped beside i | 0.1 | 0.1 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 119 | Shipped-import model self-test (an import the container does not ship is flagged) | 0.6 | 0.5 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 120 | Plugin manifest (the signalgrid plugin's agent list equals the tracked agent files; skills and commands presen | 0.9 | 0.9 | tree | 0 | 4/3 | KEEP | deterministic on the tree |
| 121 | Plugin-manifest self-test (a manifest missing or inventing an agent is flagged) | 0.0 | 0.0 | tree | 0 | 4/3 | KEEP | deterministic on the tree |
| 122 | Rendered assets (a committed PNG must be a render of the committed HTML; unpinned PNGs reported) | 0.1 | 0.1 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 123 | Rendered assets self-test (the check can actually fail) | 0.2 | 0.2 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 124 | Skill instruction conflicts (no skill may prescribe a command the Bash deny-list hook refuses, unless VENDORED | 92.7 | 90.1 | clock | 0 | 18/5 | FIX (proposed, unchanged) | costly (92.7 s here; Mac slices measured up to ~20 min for lane self-tests): scope to changed paths or move to breadth — owner decision |
| 125 | Skill instruction conflicts self-test (the check can actually fail) | 17.9 | 17.9 | clock | 0 | 18/5 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 126 | Gitignore producers (every path a vendored skill writes into the tree is ignored by the TRACKED ignore files) | 0.1 | 0.1 | tree | 0 | 3/1 | KEEP | deterministic on the tree |
| 127 | Gitignore producers self-test (the check can actually fail) | 0.1 | 0.1 | tree | 0 | 3/1 | KEEP | deterministic on the tree |
| 128 | Console error states (a settled query error may never render as a pending word) | 0.1 | 0.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 129 | Console error states self-test (the check can actually fail) | 0.0 | 0.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 130 | Console enum coverage (every IntegrationHealthStatus member is bucketed and badged) | 0.0 | 0.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 131 | Console enum coverage self-test (the check can actually fail) | 0.0 | 0.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 132 | Console routes reachable (every registered route is linked; every non-launch route is preview-wrapped) | 0.0 | 0.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 133 | Console routes reachable self-test (the check can actually fail) | 0.0 | 0.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 134 | Console launch families (LAUNCH_FAMILIES equals the launch connector families, both directions) | 0.0 | 0.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 135 | Console launch families self-test (the check can actually fail) | 0.0 | 0.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 136 | Cost figures (every currency amount resolves to docs/COST_MODEL.md's register; no owner-only billing figure is | 0.4 | 0.3 | tree | 0 | 2/2 | KEEP | deterministic on the tree |
| 137 | Cost figures self-test (the check can actually fail) | 0.3 | 0.3 | tree | 0 | 2/2 | KEEP | deterministic on the tree |
| 138 | Decision-path purity (a verdict may not be fetched, spawned, or sampled from a model) | 0.0 | 0.0 | network | 0 | 1/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 139 | Decision-path purity self-test (the gate must be able to fail) | 0.0 | 0.0 | network | 0 | 1/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 140 | Guard-registry drift (coverage lists derived, not trusted) | 0.0 | 0.0 | tree | 0 | 17/11 | KEEP | deterministic on the tree |
| 141 | CI↔preflight drift (every proof runs in both places) | 0.0 | 0.0 | tree | 0 | 13/3 | KEEP | deterministic on the tree |
| 142 | Container native base (a Dockerfile that cannot build is not a deploy path) | 0.0 | 0.0 | tree | 0 | 4/3 | KEEP | deterministic on the tree |
| 143 | Image build hardening (retried corepack fetch, cache strip kept, grype can fail) | 0.0 | 0.0 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 144 | Image build hardening self-test (the gate must be able to fail) | 0.1 | 0.0 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 145 | Publication boundary (nothing reaches a public repo unclassified) | 0.7 | 0.6 | tree | 0 | 25/9 | KEEP | deterministic on the tree |
| 146 | API collection (a committed request must name a served route) | 0.0 | 0.0 | tree | 0 | 3/3 | KEEP | deterministic on the tree |
| 147 | Deployment runbook (the documented path must be the real one) | 0.1 | 0.1 | tree | 0 | 4/2 | KEEP | deterministic on the tree |
| 148 | Assist wire self-test (the gate must be able to fail) | 0.0 | 0.0 | tree | 0 | 7/3 | KEEP | deterministic on the tree |
| 149 | Assist wire served-ness (a bound wire is served or a declared gap) | 0.0 | 0.0 | tree | 0 | 7/3 | KEEP | deterministic on the tree |
| 150 | Decision palette self-test (the gate must be able to fail) | 0.2 | 0.2 | tree | 0 | 5/1 | KEEP | deterministic on the tree |
| 151 | Verdict tone source (a verdict may not pick its own colour inline) | 0.5 | 0.6 | tree | 0 | 14/5 | KEEP | deterministic on the tree |
| 152 | Verdict tone source self-test (the gate can actually fail) | 6.6 | 6.4 | tree | 0 | 14/5 | KEEP | deterministic on the tree |
| 153 | PWA fixture labels (control-plane data on the PWA says it is a fixture) | 0.0 | 0.0 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 154 | PWA fixture labels self-test (the gate can actually fail) | 0.0 | 0.0 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 155 | Decision palette (one palette, every tree, AA everywhere) | 0.1 | 0.0 | tree | 0 | 5/1 | KEEP | deterministic on the tree |
| 156 | Web a11y basics self-test (the gate must be able to fail) | 0.1 | 0.1 | clock | 0 | 11/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 157 | Web a11y basics (live regions on polling views, labelled icon buttons, reduced motion) | 0.2 | 0.2 | clock | 0 | 11/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 158 | Reason codes self-test (the gate must be able to fail) | 0.4 | 0.2 | tree | 0 | 10/2 | KEEP | deterministic on the tree |
| 159 | Reason codes (the engine's vocabulary is the catalog's and the contract's) | 0.2 | 0.2 | tree | 0 | 10/2 | KEEP | deterministic on the tree |
| 160 | Retention claims self-test (the gate must be able to fail) | 0.0 | 0.0 | tree | 0 | 5/2 | KEEP | deterministic on the tree |
| 161 | Retention claims (no surface sells a duration nothing implements) | 0.4 | 0.4 | tree | 0 | 5/2 | KEEP | deterministic on the tree |
| 162 | iOS dynamic type self-test (the gate must be able to fail) | 0.0 | 0.0 | tree | 0 | 8/1 | KEEP | deterministic on the tree |
| 163 | iOS dynamic type (no raw system font outside DesignSystem.swift) | 0.0 | 0.0 | tree | 0 | 8/1 | KEEP | deterministic on the tree |
| 164 | iOS dead stored properties self-test (the gate must be able to fail) | 0.0 | 0.0 | tree | 0 | 3/3 | KEEP | deterministic on the tree |
| 165 | iOS dead stored properties (a field nothing assigns makes every read of it dead) | 0.1 | 0.1 | tree | 0 | 3/3 | KEEP | deterministic on the tree |
| 166 | iOS policy defaults self-test (the gate must be able to fail) | 0.0 | 0.0 | tree | 0 | 3/2 | KEEP | deterministic on the tree |
| 167 | iOS policy defaults (no managed-config default derived from the absence of policy) | 0.1 | 0.1 | tree | 0 | 3/2 | KEEP | deterministic on the tree |
| 168 | Override parity self-test (the gate must be able to fail) | 0.0 | 0.0 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 169 | Override parity (a package.json version that the workspace override overrides is dead text) | 0.0 | 0.0 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 170 | Console unknown-render self-test (the gate must be able to fail) | 1.0 | 1.1 | tree | 0 | 6/2 | KEEP | deterministic on the tree |
| 171 | Console unknown-render (no good-state render on unguarded query data) | 0.8 | 0.9 | tree | 0 | 6/2 | KEEP | deterministic on the tree |
| 172 | iOS restriction defaults self-test (the gate must be able to fail) | 0.0 | 0.0 | tree | 0 | 2/2 | KEEP | deterministic on the tree |
| 173 | iOS restriction defaults (a DLP restriction may not default to permitted on an unknown session) | 0.0 | 0.0 | tree | 0 | 2/2 | KEEP | deterministic on the tree |
| 174 | Shell backend paths self-test (the gate must be able to fail) | 0.0 | 0.0 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 175 | Shell backend paths (every path EnterpriseShell's control-plane client builds is a declared /v1 path — no sile | 0.0 | 0.0 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 176 | Screen inventory self-test (the gate must be able to fail) | 1.8 | 1.9 | tree | 0 | 8/0 | KEEP | deterministic on the tree |
| 177 | Screen inventory (every page file listed; every stated launch status is launch-profile.mjs's) | 0.4 | 0.4 | tree | 0 | 8/0 | KEEP | deterministic on the tree |
| 178 | Sim-script self-check self-test (the gate must be able to fail) | 0.1 | 0.2 | tree | 0 | 9/2 | KEEP | deterministic on the tree |
| 179 | Sim-script self-check (a queued Mac operation must name a script that runs) | 79.0 | 80.7 | tree | 0 | 9/2 | FIX (proposed, unchanged) | costly (79.0 s here; Mac slices measured up to ~20 min for lane self-tests): scope to changed paths or move to breadth — owner decision |
| 180 | CI host observer lock self-test (the gate must be able to fail) | 8.5 | 8.6 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 181 | CI host observer lock (the brain is observed without the host reservation or fd 9; only a fresh acquisition au | 5.8 | 5.8 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 182 | Sim-request runner self-test (a result awaiting landing on a tick branch is never re-run; refused/unreadable s | 0.0 | 0.0 | clock+lane | 0 | 17/6 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 183 | Brain proposal-PR route self-test (review build only; governance, decision-path and non-applying patches refus | 5.4 | 5.6 | clock+lane+host | 0 | 4/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 184 | Local-brain guard repairs self-test (stripped synthetic brain: --check fails, --apply restores and re-pins, dr | 0.0 | 0.1 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 185 | Lane status line self-test (open hands and unread mail counted from a fixture tree; an unreadable part is left | 1.7 | 1.6 | lane | 0 | 12/7 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 186 | Swift serious violations self-test (the gate must be able to fail) | 0.0 | 0.0 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 187 | Swift serious violations (the error-severity swiftlint rules, without a Swift toolchain) | 0.1 | 0.1 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 188 | iOS demo flags (every simulator flag the shell reads is documented, and vice versa) | 0.0 | 0.0 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 189 | Pagination-truncation guard (a capped read must not look complete) | 0.0 | 0.0 | network | 0 | 4/3 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 190 | Absent-collection law (nothing observed ≠ nothing wrong) | 0.9 | 0.8 | tree | 0 | 9/5 | KEEP | deterministic on the tree |
| 191 | Mutation sharding partitions the registry (the daily sweep loses no target) | 12.3 | 12.3 | host | 0 | 11/4 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 192 | Scratch-git hygiene self-test (it can actually fail) | 58.0 | 57.2 | tree | 0 | 4/1 | FIX (proposed, unchanged) | costly (58.0 s here; Mac slices measured up to ~20 min for lane self-tests): scope to changed paths or move to breadth — owner decision |
| 193 | Scratch-repo self-tests spawn git through one hermetic helper | 0.8 | 0.8 | tree | 0 | 4/1 | KEEP | deterministic on the tree |
| 194 | Backlog row citations name rows that exist | 0.0 | 0.0 | tree | 0 | 5/2 | KEEP | deterministic on the tree |
| 195 | Row-citation gate self-test (it can actually fail) | 0.0 | 0.0 | tree | 0 | 5/2 | KEEP | deterministic on the tree |
| 196 | IT-layer model (every refusal has an owner; nothing routes to a phantom) | 0.0 | 0.0 | tree | 0 | 4/3 | KEEP | deterministic on the tree |
| 197 | IT-layer model self-test (the gate can actually fail) | 0.0 | 0.0 | tree | 0 | 4/3 | KEEP | deterministic on the tree |
| 198 | Port parity (DecisionEngine + AppWorkflows vs their TS originals; SignalGridMobile's mock vs the core vocabula | 0.0 | 0.0 | tree | 0 | 14/6 | KEEP | deterministic on the tree |
| 199 | iOS port sources (Xcode and SwiftPM must compile the same port) | 0.0 | 0.0 | tree | 0 | 6/3 | KEEP | deterministic on the tree |
| 200 | Assist conformance (every client answers the shared cases the same way) | 0.0 | 0.0 | tree | 0 | 8/2 | KEEP | deterministic on the tree |
| 201 | Read-error swallowing (a failed lookup must not report "nothing found") | 0.1 | 0.1 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 202 | Read-error swallowing self-test (detector + floors) | 0.1 | 0.1 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 203 | Text safety (no file may render differently from how it executes) | 1.4 | 1.4 | tree | 0 | 4/2 | KEEP | deterministic on the tree |
| 204 | Merge markers (no unresolved conflict may be committed) | 0.2 | 0.2 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 205 | Proof: mcp-server (the published plugin path boots and serves its declared tools) | 1.4 | 1.2 | tree | 0 | 2/2 | KEEP | deterministic on the tree |
| 206 | Preflight↔CI parity self-test (a comment mention is not a run) | 0.1 | 0.1 | lane+db | 0 | 29/12 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 207 | Preflight↔CI parity (a gate that runs only locally is not a gate) | 8.6 | 8.3 | lane+db | 0 | 29/12 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 208 | Assessor package (every link, command and path in it resolves) | 0.0 | 0.0 | tree | 0 | 2/0 | KEEP | deterministic on the tree |
| 209 | OpenAPI validity (the published contract parses as OpenAPI; self-tested) | 0.4 | 0.3 | tree | 0 | 5/4 | KEEP | deterministic on the tree |
| 210 | Launch claims (buyer-facing copy asserts nothing deferred as current; self-tested) | 0.9 | 0.9 | tree | 0 | 54/22 | KEEP | deterministic on the tree |
| 211 | Repo links self-test (a blob/main link must be caught) | 0.0 | 0.0 | tree | 0 | 2/0 | KEEP | deterministic on the tree |
| 212 | Repo links (every link into this repository names the default branch and a tracked path) | 0.2 | 0.2 | tree | 0 | 2/0 | KEEP | deterministic on the tree |
| 213 | Site figures self-test (a stale count must be caught) | 0.0 | 0.0 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 214 | Site figures (a number on the site is bound to the artifact it counts) | 0.0 | 0.0 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 215 | Permission enforcement (no declared scope goes unrequired — DR-002; self-tested) | 1.1 | 1.1 | tree | 0 | 5/3 | KEEP | deterministic on the tree |
| 216 | Decision-record format (every call states how it gets undone; self-tested) | 0.0 | 0.0 | tree | 0 | 6/3 | KEEP | deterministic on the tree |
| 217 | Test execution (a test no runner reaches is not coverage; self-tested) | 0.8 | 0.8 | tree | 0 | 7/4 | KEEP | deterministic on the tree |
| 218 | Accuracy doctrine (DR-015 — unsourced citations, bare external statistics; self-tested) | 0.1 | 0.1 | tree | 0 | 4/1 | KEEP | deterministic on the tree |
| 219 | Agent roster (DR-016 — tier, charter, disjoint write boundary, vendor drift; self-tested) | 0.0 | 0.0 | tree | 0 | 7/3 | KEEP | deterministic on the tree |
| 220 | Skill-plane conformance self-test (the gate must be able to fail) | 0.0 | 0.0 | tree | 0 | 12/3 | KEEP | deterministic on the tree |
| 221 | Skill-plane conformance (every skill/agent carries the name+description the harness selects it by) | 0.0 | 0.0 | tree | 0 | 12/3 | KEEP | deterministic on the tree |
| 222 | Agent raise-your-hand self-test (the gate must be able to fail) | 0.0 | 0.0 | tree | 0 | 7/1 | KEEP | deterministic on the tree |
| 223 | Agent raise-your-hand (every subagent definition carries the surface-when-stuck contract) | 0.0 | 0.0 | tree | 0 | 7/1 | KEEP | deterministic on the tree |
| 224 | Gate self-tests run self-test (a gate's --self-test that no step runs is run by a gate) | 9.2 | 9.1 | tree | 0 | 5/0 | KEEP | deterministic on the tree |
| 225 | Gate self-tests run (a flag-less gate names a control; an unregistered --self-test is spawned) | 5.9 | 5.7 | tree | 0 | 5/0 | KEEP | deterministic on the tree |
| 226 | Positioning trace (every ratified claim resolves by id in the launch profile; self-tested) | 0.0 | 0.0 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 227 | Module init order (a const read before it is initialised; self-tested) | 9.7 | 9.7 | network | 0 | 9/3 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 228 | Walker-floor self-test (a floorless roots-array walk must fail) | 0.2 | 0.2 | tree | 0 | 15/7 | KEEP | deterministic on the tree |
| 229 | Walker floors (every ROOTS/roots-array walk declares a non-vacuity floor) | 0.2 | 0.2 | tree | 0 | 15/7 | KEEP | deterministic on the tree |
| 230 | NaN fail-open (an unparseable expiry must read as EXPIRED; self-tested) | 1.5 | 1.5 | clock | 0 | 5/4 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 231 | Native-build attestation self-test (a VM-run step is recorded only when bound to this exact tree) | 0.0 | 0.0 | tree | 0 | 5/0 | KEEP | deterministic on the tree |
| 232 | Posed-bound self-test (the gate must be able to fail) | 0.2 | 0.2 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 233 | Posed bounds (a caller-posed numeric bound is never read with ??) | 0.2 | 0.3 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 234 | Workspace-cycles self-test (the gate must be able to fail) | 0.0 | 0.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 235 | Workspace cycles (no workspace package depends on itself through any chain) | 0.0 | 0.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 236 | Freshness-divergence self-test (the gate must be able to fail) | 0.0 | 0.0 | clock | 0 | 2/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 237 | Freshness divergence (one future/age rule, one body; exemptions REPORTED) | 0.2 | 0.2 | clock | 0 | 2/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 238 | CI liveness (a sweep that stops running must fail a build; self-tested) | 0.2 | 0.1 | clock+network+lane | 0 | 10/4 | FIX (done) | dark-sweep verdict = wall clock + another workflow; REPORTED on pull_request, fatal on push/schedule/unknown event |
| 239 | Scheduled-workflow liveness self-test (the gate must be able to fail) | 14.4 | 14.4 | lane | 0 | 1/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 240 | Scheduled-workflow liveness (every scheduled workflow names its watcher or a dated exemption) | 0.1 | 0.1 | lane | 0 | 1/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 241 | CI job timeouts (an unbounded job is an unbounded outage; self-tested) | 0.0 | 0.0 | tree | 0 | 7/0 | KEEP | deterministic on the tree |
| 242 | CI shard aggregate (the required check cannot pass on a shard that did not; self-tested) | 2.1 | 2.4 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 243 | Security controls matrix (every status in the legend; every Implemented row's paths + proof exist; self-tested | 4.2 | 4.2 | db | 0 | 2/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 244 | Connector discipline (every family gated + proven, none acting on a device) | 1.1 | 1.1 | network | 0 | 9/3 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 245 | Launch profile (the declared product edge matches the real one) | 0.1 | 0.1 | tree | 0 | 7/6 | KEEP | deterministic on the tree |
| 246 | Launch-proof bindings self-test (the gate must be able to fail) | 0.2 | 0.2 | db | 0 | 7/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 247 | Launch-proof bindings (every launch item names real, per-push proofs) | 0.1 | 0.1 | db | 0 | 7/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 248 | Ungated-fetch self-test (the gate must be able to fail) | 4.1 | 4.2 | network | 0 | 12/6 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 249 | Ungated fetch (a health check is still a live call) | 0.1 | 0.1 | network | 0 | 12/6 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 250 | Connector-emulator evidence self-test (a planted fetch, GUID or typed claim must fail) | 0.1 | 0.1 | network | 0 | 1/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 251 | Connector-emulator evidence (the manifest asserts only what a step measured) | 0.0 | 0.0 | network | 0 | 1/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 252 | Scheduled-verification scope self-test (a hand-picked nightly gate must fail) | 0.0 | 0.0 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 253 | Scheduled-verification scope (the daily rot check runs preflight whole) | 0.0 | 0.0 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 254 | Signing-unconditional self-test (the gate must be able to fail) | 0.0 | 0.0 | network | 0 | 1/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 255 | Signing unconditional (a missing secret refuses; it never sends unsigned) | 0.1 | 0.1 | network | 0 | 1/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 256 | Emit-payload-discipline self-test (the gate must be able to fail) | 0.0 | 0.0 | network | 0 | 1/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 257 | Emit payload discipline (every field crossing to a vendor is named; open slots declared) | 0.1 | 0.1 | network | 0 | 1/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 258 | Emitter-wire-discipline self-test (the gate must be able to fail) | 2.8 | 3.6 | network | 0 | 4/2 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 259 | Emitter wire discipline (validated target, one signature scheme, checked vendor values) | 0.1 | 0.1 | network | 0 | 4/2 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 260 | Fabricated status (a connector may not report a status it never observed) | 0.0 | 0.0 | tree | 0 | 7/5 | KEEP | deterministic on the tree |
| 261 | Fabricated status self-test (the gate can actually fail) | 0.0 | 0.0 | tree | 0 | 7/5 | KEEP | deterministic on the tree |
| 262 | Durable-path authorization (a durable read must authorize, not just authenticate) | 0.0 | 0.0 | db | 0 | 5/2 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 263 | Proof: isolation-scope (no tenant can read another's row) | 0.9 | 1.0 | tree | 0 | 5/3 | KEEP | deterministic on the tree |
| 264 | Proof: graph-wire (throttling, 5xx, auth and malformed bodies fail closed) | 0.9 | 1.0 | network | 0 | 4/4 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 265 | Proof: estate-core (a customer estate boots a core; no allow on unread facts) | 0.9 | 0.9 | tree | 0 | 3/3 | KEEP | deterministic on the tree |
| 266 | Proof: estate-refresh (a scheduled posture re-read re-decides, and fails closed) | 1.0 | 0.9 | clock | 0 | 3/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 267 | Proof: secrets (one read site, fail-closed, and a rotation that actually rotates) | 0.8 | 0.9 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 268 | Proof: data-lifecycle (retention, erasure and DSAR leave the audit chain verifiable) | 0.9 | 1.0 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 269 | DMH domains exhaustive-by-construction self-test (a new field/member/raw key must fail tsc) | 4.0 | 4.0 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 270 | Figure-guard self-test (the baseline-age report must be able to fail) | 0.1 | 0.1 | clock+lane | 0 | 37/17 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 271 | Docs↔proof FIGURE guard (a measured number must still be one) | 70.7 | 69.4 | clock+lane | 0 | 37/17 | FIX (proposed, unchanged) | costly (70.7 s here; Mac slices measured up to ~20 min for lane self-tests): scope to changed paths or move to breadth — owner decision |
| 272 | Proof-count self-test (a zeroed claim scan fails via the floor) | 0.1 | 0.1 | tree | 0 | 31/13 | KEEP | deterministic on the tree |
| 273 | Proof-count sync (documented check counts match their proofs) | 84.7 | 85.4 | tree | 0 | 31/13 | FIX (proposed, unchanged) | costly (84.7 s here; Mac slices measured up to ~20 min for lane self-tests): scope to changed paths or move to breadth — owner decision |
| 274 | Live-sync manifest (external builders see current contracts) | 0.1 | 0.1 | tree | 0 | 22/8 | KEEP | deterministic on the tree |
| 275 | Live-sync evidence-kind self-test (unreadable is not hardware) | 0.1 | 0.1 | tree | 0 | 22/8 | KEEP | deterministic on the tree |
| 276 | MCP surface self-test (coverage + resource parity must be able to fail) | 0.0 | 0.0 | tree | 0 | 4/3 | KEEP | deterministic on the tree |
| 277 | MCP surface (chat connection must match the fabric) | 0.0 | 0.0 | tree | 0 | 4/3 | KEEP | deterministic on the tree |
| 278 | Lib-build heal self-test (an orphaned tsbuildinfo with no dist must be flagged) | 0.0 | 0.0 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 279 | Typecheck (all packages) | 21.2 | 22.6 | tree | 0 | 215/82 | KEEP | deterministic on the tree |
| 280 | Build (all packages) | 19.5 | 18.8 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 281 | Proof: intune-entra-posture | 0.9 | 0.9 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 282 | Proof: signalgrid-core | 1.5 | 1.6 | db | 0 | 23/12 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 283 | Proof: live-idp (real OIDC provider, real DPoP) | 3.7 | 3.8 | clock+network | 0 | 10/4 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 284 | E2E port allocator self-test (distinct free ports; an explicit or busy port is never reused) | 1.2 | 1.1 | tree | 0 | 4/0 | KEEP | deterministic on the tree |
| 285 | Browser E2E (review console, website, admin) | 33.1 | 32.8 | db | 0 | 7/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 286 | Proof: signalgrid-simulator | 0.8 | 0.8 | tree | 0 | 6/3 | KEEP | deterministic on the tree |
| 287 | Proof: affected-audience (the blast radius is told, and silence is never reported as told) | 0.9 | 0.9 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 288 | Proof: remediation-verification (an unobserved fix is not a cleared fix) | 0.9 | 0.9 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 289 | Proof: remediation-allow (a recorded-but-unverified remediation never buys an allow) | 1.0 | 0.9 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 290 | Remediation-allow conformance (the shared vectors bind the TS side; the native port is REPORTED) | 0.0 | 0.0 | tree | 0 | 3/1 | KEEP | deterministic on the tree |
| 291 | Proof: posture-allow (an unknown or illegible posture never buys an allow) | 0.8 | 0.9 | tree | 0 | 3/0 | KEEP | deterministic on the tree |
| 292 | Proof: device-registry (injective keys, an allowlist that opens only on an explicit false, freshness consulted | 1.0 | 1.0 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 293 | Posture-allow conformance (the shared vectors bind the TS proof AND the Swift twin's XCTest) | 0.0 | 0.0 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 294 | Proof: signalgrid-grid | 1.0 | 1.0 | tree | 0 | 10/5 | KEEP | deterministic on the tree |
| 295 | Proof: microsoft-graph-sandbox | 0.9 | 1.0 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 296 | Proof: graph-connector (read-only, gated) | 1.0 | 1.0 | tree | 0 | 4/2 | KEEP | deterministic on the tree |
| 297 | Proof: event-contract (validation + cross-domain detections) | 1.0 | 0.9 | tree | 0 | 8/4 | KEEP | deterministic on the tree |
| 298 | Proof: local-authority (may this device act on its own authority now) | 0.9 | 0.9 | tree | 0 | 3/0 | KEEP | deterministic on the tree |
| 299 | Proof: launch-profile (the declared Limited GA scope is coherent and its figures are published) | 0.8 | 0.8 | tree | 0 | 5/3 | KEEP | deterministic on the tree |
| 300 | Proof: launch-seam (fixture connector → bridge → core decision → evidence, all 3 launch families, offline) | 0.9 | 0.9 | network | 0 | 3/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 301 | Proof: evidence-adapter (source-agnostic — swap fleet/headwind/intune, the decision must not change) | 1.0 | 0.9 | clock+network | 0 | 6/2 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 302 | Proof: mobile-app-catalog (hardened scanner — leak/symlink/determinism/cap; needs python3, FAILS without it) | 1.0 | 1.1 | tree | 0 | 5/1 | KEEP | deterministic on the tree |
| 303 | Proof: sim-requests (the cloud↔Mac loop — a request cannot carry a command, an unrun run is never green) | 1.4 | 1.4 | lane | 0 | 7/5 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 304 | /v1 under concurrency (correctness gated; throughput and saturation reported, never asserted) | 2.9 | 2.6 | tree | 0 | 9/3 | KEEP | correctness gated, latency reported (already the rule) |
| 305 | Simulation request loop (every result binds to a request; pending is reported, never silent) | 0.3 | 0.3 | clock+lane | 0 | 14/3 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 306 | Simulation request loop self-test (the gate can actually fail) | 0.0 | 0.0 | clock+lane | 0 | 14/3 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 307 | Resource-scan binding (an intake row citing a scan file is backed by it) | 0.0 | 0.0 | lane | 0 | 3/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 308 | Resource-scan binding self-test (the gate can actually fail) | 0.0 | 0.0 | lane | 0 | 3/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 309 | Known-false claims (a claim proven false once is not made twice) | 1.0 | 0.9 | tree | 0 | 15/6 | KEEP | deterministic on the tree |
| 310 | Known-false-claim self-test (the gate can actually fail) | 0.0 | 0.0 | tree | 0 | 15/6 | KEEP | deterministic on the tree |
| 311 | Memory freshness (an aging 'as of' claim is named; stale is reported, registry rot is fatal) | 0.0 | 0.0 | clock+lane | 0 | 2/2 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 312 | Memory freshness self-test (the gate can actually fail) | 0.0 | 0.0 | clock+lane | 0 | 2/2 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 313 | Action pinning (a third-party action on a mutable tag is somebody else's write access to CI) | 0.0 | 0.0 | network | 0 | 1/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 314 | Action pinning self-test (the gate can actually fail) | 0.0 | 0.0 | network | 0 | 1/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 315 | Scheduled routines self-test (the gate must be able to fail) | 0.0 | 0.0 | clock+network+lane | 0 | 23/7 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 316 | Scheduled routines (every always-on lane declared, authorized, scoped, evidenced) | 0.6 | 0.5 | clock+network+lane | 0 | 23/7 | FIX (proposed, unchanged) | fatal past 7/30-day wall-clock bounds on another lane's routine; long fuse, not seen failing in sample |
| 317 | Lane fixture snapshot (exact filesystem descriptor binding) | 0.2 | 0.3 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 318 | Lane heartbeat self-refresh (own behind PR only, pinned head, verified) | 2.9 | 2.8 | lane | 0 | 1/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 319 | Lab registry self-test (the gate must be able to fail) | 0.0 | 0.0 | clock+lane | 0 | 3/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 320 | Lab source collections are declared, openable, read-only and parseable | 0.0 | 0.0 | tree | 0 | 4/0 | KEEP | deterministic on the tree |
| 321 | Lab registry (both halves agree; every deployment claim cites evidence on disk) | 0.0 | 0.0 | clock+lane | 0 | 3/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 322 | Evidence sources self-test (the gate must be able to fail) | 0.0 | 0.0 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 323 | Evidence sources (the contract's vocabulary matches what exists) | 0.0 | 0.0 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 324 | Org roster (a role nobody has ever run is named on every run) | 0.0 | 0.0 | clock | 0 | 14/4 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 325 | Org roster self-test (the gate can actually fail) | 0.0 | 0.0 | clock | 0 | 14/4 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 326 | Task routing (each task kind -> model, effort, lane, role, validators; unknown kinds go to capability-gap) | 0.0 | 0.0 | tree | 0 | 2/0 | KEEP | deterministic on the tree |
| 327 | Task routing self-test (the gate can actually fail) | 0.1 | 0.0 | tree | 0 | 2/0 | KEEP | deterministic on the tree |
| 328 | Backlog ownership (a row with work left in it names the role that owns it) | 0.1 | 0.1 | tree | 0 | 35/14 | KEEP | deterministic on the tree |
| 329 | Backlog ownership self-test (the gate can actually fail) | 0.1 | 0.1 | tree | 0 | 35/14 | KEEP | deterministic on the tree |
| 330 | Raised-hands monitor self-test (DR-054 routing + gap detection must work) | 0.3 | 0.3 | clock+lane | 0 | 8/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 331 | Raised hands schema (every hand file has its fields, a valid status/unblocker, id == filename) | 0.0 | 0.0 | clock+lane | 0 | 8/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 332 | Backlog evidence (a row that says DONE says how you'd check) | 0.0 | 0.0 | tree | 0 | 25/8 | KEEP | deterministic on the tree |
| 333 | Backlog evidence self-test (the gate can actually fail) | 0.1 | 0.1 | tree | 0 | 25/8 | KEEP | deterministic on the tree |
| 334 | Row status drift (an open row still reading FIX PROPOSED for a merged PR; REPORTED, never fatal) | 29.5 | 30.1 | network | 0 | 10/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 335 | Row status drift self-test (a planted stale row must be flagged) | 10.1 | 10.3 | network | 0 | 10/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 336 | Surface-ownership self-test (the gate must be able to fail) | 0.0 | 0.1 | lane | 0 | 4/3 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 337 | Surface ownership (every file is somebody's) | 0.1 | 0.0 | lane | 0 | 4/3 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 338 | Role coverage (has each role read the portion it owns; ratcheted) | 0.1 | 0.1 | tree | 0 | 13/6 | KEEP | deterministic on the tree |
| 339 | Role-coverage self-test (the gate can actually fail) | 0.0 | 0.0 | tree | 0 | 13/6 | KEEP | deterministic on the tree |
| 340 | Owner-gated surfaces manifest (the autonomous-merge escalation line is non-empty and well-formed) | 0.0 | 0.0 | tree | 0 | 12/4 | KEEP | deterministic on the tree |
| 341 | Owner-gated surfaces self-test (classify routes safety-machinery + owner-reserved diffs to the owner) | 0.0 | 0.0 | tree | 0 | 12/4 | KEEP | deterministic on the tree |
| 342 | PR gate-falsification (a green suite proves nothing if no gate can fail on the changed lines) | 0.0 | 0.0 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 343 | PR gate-falsification self-test (every fail-closed arm, both directions) | 0.0 | 0.0 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 344 | Brain-cycle merge authorizer (affirmative-green allowlist; an empty context is refused) | 0.0 | 0.0 | tree | 0 | 4/2 | KEEP | deterministic on the tree |
| 345 | Merge-authorizer self-test (every conjunct falsified in both directions) | 0.0 | 0.0 | tree | 0 | 4/2 | KEEP | deterministic on the tree |
| 346 | Cited commands (a command a document promises must still exist) | 0.1 | 0.1 | tree | 0 | 12/6 | KEEP | deterministic on the tree |
| 347 | Cited-command self-test (the gate can actually fail) | 0.0 | 0.0 | tree | 0 | 12/6 | KEEP | deterministic on the tree |
| 348 | Review coverage (a green gate suite is not a reviewed codebase) | 0.9 | 0.9 | tree | 0 | 13/7 | KEEP | deterministic on the tree |
| 349 | Review-coverage self-test (the gate can actually fail) | 0.0 | 0.0 | tree | 0 | 13/7 | KEEP | deterministic on the tree |
| 350 | Surface-read-coverage self-test (the gate must be able to fail) | 29.6 | 28.1 | clock+lane | 0 | 85/19 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 351 | Surface read coverage (an unread surface is named, never silent) | 1.9 | 1.8 | clock+lane | 0 | 85/19 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 352 | Proof: lane-messages (the cloud↔Mac channel — identity is derived, and no lane acknowledges its own mail) | 1.8 | 1.8 | lane | 0 | 6/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 353 | Lane messages (unread mail is named on every run; only the addressee can close one) | 0.1 | 0.2 | lane | 0 | 11/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 354 | Lane message self-test (the gate can actually fail) | 0.0 | 0.0 | lane | 0 | 11/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 355 | codeOnly offsets: an unterminated template never gains a closing backtick or interpolation delimiter | 0.0 | 0.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 356 | Ratchet genesis: only an exact boolean false from the history probe is proven absence | 0.0 | 0.1 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 357 | Sanitizer line continuation: a backslash-LF inside a literal keeps its newline at the same offset | 0.0 | 0.1 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 358 | Role-heading indent: a 0-3 space role heading is still found (brain build #2528) | 0.0 | 0.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 359 | Raise-hand visible clause: hidden or spliced text never satisfies the contract (brain build #2538) | 0.0 | 0.1 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 360 | Raised hands (nothing stuck past its limit without a hand raised) | 0.9 | 1.0 | clock+network+lane | 2 (PR slice 4: runs 45088787314, 45090389817) | 206/12 | DEMOTE (done) | stall verdict = another lane's heartbeat; now `--warn` + surface in preflight/CI, fatal hourly + mainline in raised-hands.yml `stall-gate` |
| 361 | Raised hands self-test (the gate can actually fail) | — | 9.9 | clock+network+lane | 0 | 206/12 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 362 | Objective loop state (well-formed, derived against the declared objective, every ranked task has a real execut | — | 0.0 | clock+lane | 0 | 90/6 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 363 | Objective loop self-test (every clause driven from the failing side) | — | 0.1 | clock+lane | 0 | 90/6 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 364 | Proof: operating-method (the handbook is a gate — buckets, ladder, dispositions, links, roles) | — | 0.7 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 365 | Proof: evidence-coverage (what can this estate actually answer) | — | 0.8 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 366 | Proof: evidence observedAt ordering is host-timezone independent (TZ=UTC, New_York, Tokyo as child processes) | — | 97.3 | tree | 0 | 13/2 | FIX (proposed, unchanged) | costly (97.3 s here; Mac slices measured up to ~20 min for lane self-tests): scope to changed paths or move to breadth — owner decision |
| 367 | Proof: device-resolver (read-only at the injection boundary) | — | 1.0 | tree | 0 | 6/2 | KEEP | deterministic on the tree |
| 368 | Proof: config-scope (connector config keyed per tenant, never normalized) | — | 0.9 | tree | 0 | 4/3 | KEEP | deterministic on the tree |
| 369 | Proof: unsafe-claim (a disclaimer is not a claim) | — | 0.9 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 370 | Proof: macos-apple-schema (apple/device-management alignment) | — | 0.8 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 371 | Proof: mcp-answer-discipline (silence is not an affirmative, over the raw wire) | — | 1.2 | tree | 0 | 7/5 | KEEP | deterministic on the tree |
| 372 | Proof: mdm-profile (the shipped profiles say what the product claims) | — | 1.0 | tree | 0 | 5/3 | KEEP | deterministic on the tree |
| 373 | Proof: facility-trust-graph (canonical space model + location certainty vs required precision) | — | 0.8 | tree | 0 | 4/2 | KEEP | deterministic on the tree |
| 374 | Proof: device-management-health (management-plane health / config drift, gated) | — | 16.3 | tree | 0 | 10/3 | KEEP | deterministic on the tree |
| 375 | Proof: work-context (continuity carries work, trust re-earned per device) | — | 0.8 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 376 | Proof: handoff-sim (cross-device handoff + exception-release loop) | — | 0.9 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 377 | Proof: adaptive-proposals (governed recommendation lifecycle, human-gated activation) | — | 0.8 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 378 | Proof: self-audit (self-aware, self-healing checklist; fail-closed; no self-heal) | — | 0.8 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 379 | Proof: reliability (SLO/error-budget; fail-closed integrity has no budget) | — | 1.3 | tree | 0 | 3/1 | KEEP | deterministic on the tree |
| 380 | Proof: iac (trust-gated GitOps; plan/approve/apply; a rollout cannot apply itself) | — | 0.8 | tree | 0 | 4/2 | KEEP | deterministic on the tree |
| 381 | Proof: verdict-attestation (a forged verdict is degraded, not just flagged) | — | 0.8 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 382 | Proof: pim-activation (Entra PIM custom-extension decision surface) | — | 1.0 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 383 | Proof: dual-control (two-person integrity; a grant needs two distinct, co-present, verified authorizers) | — | 1.0 | tree | 0 | 6/4 | KEEP | deterministic on the tree |
| 384 | Proof: grant-safety (shared allow-path brute-force harness self-test) | — | 0.9 | tree | 0 | 2/0 | KEEP | deterministic on the tree |
| 385 | Proof: posture-composition (unified signal fusion) | — | 1.0 | tree | 0 | 8/4 | KEEP | deterministic on the tree |
| 386 | Proof: incident-playbook (decision → prioritized incident) | — | 0.9 | tree | 0 | 7/4 | KEEP | deterministic on the tree |
| 387 | Proof: fabric-evals (golden multi-signal decision quality) | — | 0.9 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 388 | Proof: connector-emulator | — | 0.8 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 389 | OpenAPI contract check (proof:api-contract) | — | 0.9 | tree | 0 | 8/2 | KEEP | deterministic on the tree |
| 390 | Proof: api-client-react (the web client's fetch boundary refuses what it cannot vouch for) | — | 1.0 | tree | 0 | 4/1 | KEEP | deterministic on the tree |
| 391 | API integration test (boots the server) | — | 17.8 | tree | 0 | 62/27 | KEEP | deterministic on the tree |
| 392 | Lane repair (original uncertainty DATA and owned notification) | — | 58.0 | lane | 0 | 2/1 | FIX (proposed, unchanged) | costly (58.0 s here; Mac slices measured up to ~20 min for lane self-tests): scope to changed paths or move to breadth — owner decision |
| 393 | Lane repair callers (durable handoff and current tick ownership) | — | 23.4 | lane | 0 | 1/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 394 | Lane repair bounds (fair cursor and healthy hand suppression) | — | 21.7 | lane | 0 | 1/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 395 | Console + PWA unit tests (policyTests, facilityGraphLayout, outcomeTone, signal-tone) | — | 1.3 | tree | 0 | 5/2 | KEEP | deterministic on the tree |
| 396 | MCP server unit tests (tool/resource contract + annotations) | — | 0.9 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 397 | Console routes self-test (the gate must be able to fail) | — | 0.0 | network | 0 | 1/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 398 | Console routes (every console fetch target maps to a served route: method + path) | — | 0.0 | network | 0 | 1/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 399 | Dead nav self-test (the gate must be able to fail) | — | 0.0 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 400 | Dead nav (a *_NAV/*_GROUPS array in components/layout rendered nowhere is dead code) | — | 0.0 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 401 | OIDC middleware test (the PRODUCTION auth branch actually executes) | — | 17.4 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 402 | Bruno collection live run (the committed contract, executed both profiles) | — | 14.1 | clock+network | 0 | 5/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 403 | Proof: observability (metrics endpoint) | — | 2.1 | clock+network+db | 0 | 10/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 404 | Proof: enterprise-auth (OIDC/JWT) | — | 1.0 | tree | 0 | 4/1 | KEEP | deterministic on the tree |
| 405 | Proof: fixture-idp (the deploy-stack smoke's token source) | — | 1.3 | clock+network | 0 | 2/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 406 | Proof: webauthn-verify | — | 3.0 | clock | 0 | 5/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 407 | Proof: webauthn-revocation (a revoked credential stays revoked; re-read before release) | — | 1.0 | tree | 0 | 4/1 | KEEP | deterministic on the tree |
| 408 | Proof: backup-restore (the restore path, exercised not assumed) | — | 0.8 | db | 0 | 8/2 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 409 | Proof: db-role-split (the ledger append-only by privilege) | — | 0.9 | db | 0 | 2/2 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 410 | Proof: audit-ledger | — | 1.0 | tree | 0 | 8/5 | KEEP | deterministic on the tree |
| 411 | Proof: itsm-credential-crypto (a weak key is refused, not stretched) | — | 0.9 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 412 | Proof: telemetry-posture-cache (stale posture is never served as current) | — | 1.0 | clock | 0 | 0/0 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 413 | Proof: itsm-template (evidence text cannot rewrite itself on the way into a ticket) | — | 0.9 | tree | 0 | 3/3 | KEEP | deterministic on the tree |
| 414 | Proof: itsm-dispatch (cascade join 1 — the mapper is total; every way the ticket fails to open refuses by name | — | 0.9 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 415 | Proof: session-store | — | 0.9 | tree | 0 | 4/1 | KEEP | deterministic on the tree |
| 416 | Proof: orchestration | — | 0.8 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 417 | Proof: room-sim | — | 0.9 | tree | 0 | 2/2 | KEEP | deterministic on the tree |
| 418 | Proof: app-workflows | — | 0.9 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 419 | Proof: app-workflow-templates | — | 0.9 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 420 | Proof: flows | — | 0.9 | tree | 0 | 3/0 | KEEP | deterministic on the tree |
| 421 | Proof: grid-coverage (build the grid — the coverage ceiling and its basis) | — | 0.9 | tree | 0 | 4/3 | KEEP | deterministic on the tree |
| 422 | Proof: grid-config (workflows as code — CI validation) | — | 1.0 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 423 | Proof: app-resilience (cloud-app downtime, PHI-safe fallback) | — | 0.9 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 424 | Proof: provisioning (zero-touch setup — record/validate/apply) | — | 0.9 | tree | 0 | 5/3 | KEEP | deterministic on the tree |
| 425 | Proof: provisioning-order (step order — the numbering is load-bearing) | — | 0.8 | tree | 0 | 5/3 | KEEP | deterministic on the tree |
| 426 | Proof: provisioning-teardown (prove the retreat before deploy) | — | 0.8 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 427 | Proof: recommendations | — | 0.9 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 428 | Proof: signal-discovery | — | 0.8 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 429 | Proof: ddm-connector | — | 1.0 | tree | 0 | 5/2 | KEEP | deterministic on the tree |
| 430 | Proof: fleet-connector | — | 0.9 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 431 | Proof: signal-radar | — | 0.9 | tree | 0 | 2/1 | KEEP | deterministic on the tree |
| 432 | Proof: control-plane | — | 0.8 | tree | 0 | 3/0 | KEEP | deterministic on the tree |
| 433 | Proof: edge-sync | — | 0.8 | tree | 0 | 3/0 | KEEP | deterministic on the tree |
| 434 | Proof: decision-cascade (the whole chain, and every refusal in it) | — | 0.9 | tree | 0 | 3/1 | KEEP | deterministic on the tree |
| 435 | Proof: decision-continuity (which decision wins across a partition) | — | 1.0 | tree | 0 | 5/1 | KEEP | deterministic on the tree |
| 436 | Safety gate (guardrails) | — | 1.3 | clock+db | 0 | 20/14 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 437 | Postman collection committed in sync | — | 0.5 | tree | 0 | 1/0 | KEEP | deterministic on the tree |
| 438 | Evidence Coverage page committed in sync | — | 0.7 | tree | 0 | 1/1 | KEEP | deterministic on the tree |
| 439 | Room Entry console committed in sync (and its signal colours pass their vectors) | — | 0.8 | tree | 0 | 8/3 | KEEP | deterministic on the tree |
| 440 | STATUS.md figures still describe the repo | — | 0.0 | network | 0 | 10/6 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 441 | STATUS.md figure gate self-test (the gate can actually fail) | — | 0.0 | network | 0 | 10/6 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 442 | Decision-latency pilot gate (bench) | — | 3.1 | tree | 0 | 3/2 | KEEP (watch) | 750 ms p95 is ~500x the measured p50; host-sensitive in principle, 0 failures in sample |
| 443 | Decision-throughput saturation gate (bench) | — | 16.4 | host | 1 (schedule, self-hosted Mac: run 45039962447) | 9/2 | FIX (done) | host-starved = host load; `--host-starved=report` on shared hosts; clean collapse, floor, determinism still fatal |
| 444 | Blocking scope (clock- and host-dependent gates report on PRs and still block on mainline/schedule) | — | 16.9 | lane | 0 | 0/0 | NEW | holds the three changes above from both sides (falsified by mutation) |
| 445 | CycloneDX SBOM committed in sync | — | 1.7 | tree | 0 | 0/0 | KEEP | deterministic on the tree |
| 446 | Licence policy self-test (the gate must be able to fail) | — | 0.0 | tree | 0 | 2/2 | KEEP | deterministic on the tree |
| 447 | Licence policy (every component's licence resolves to a declared class) | — | 0.0 | tree | 0 | 2/2 | KEEP | deterministic on the tree |
| 448 | Vendor-doc drift watch self-test (the comparison logic must actually work) | — | 0.0 | clock | 0 | 2/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 449 | Vendor-doc drift watch (report-only — informational, never fails on a stale or unverified URL) | — | 0.0 | clock | 0 | 2/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 450 | Mainline workflow red streaks self-test (the verdict and its own-error paths must be able to fail) | — | 0.0 | clock+lane | 0 | 8/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 451 | Mainline workflow red streaks (report-only — names every non-gating workflow red 3+ runs in a row; own errors  | — | 0.1 | clock+lane | 0 | 8/1 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 452 | Shared build-regression runner self-test (hash, case-count, counter-forgery, symlink and discovery defects mus | — | 17.3 | lane | 0 | 3/2 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 453 | Changed regression targets vs canonical (shared runner; an empty diff is not proof a build's regression ran) | — | 0.0 | lane | 0 | 3/2 | KEEP | inputs flagged by static scan are fixtures/self-test clocks or report-only paths |
| 454 | Local-brain regression suite (shared runner; every tracked build regression keeps running after it lands) | — | 92.7 | lane | 0 | 3/2 | FIX (proposed, unchanged) | costly (92.7 s here; Mac slices measured up to ~20 min for lane self-tests): scope to changed paths or move to breadth — owner decision |
