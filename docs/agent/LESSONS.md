# Lessons — what each cycle got wrong, and where the fix landed

**The rule (DR-060, rule 2).** Every incident a cycle hits gets a row here in the same
session: a failed gate, a stuck waiter, a lost chain, a wrong figure, a missed rule. A
row names what happened, the evidence (quoted output or a path), and a **landing**: a
gate, a skill rule, a script change, a backlog row, or `recorded only — <reason>`. A
lesson with no landing is a story; the landing is what stops the next cycle repeating it.

**Row shape.** One block per lesson, append-only, ids never reused:

```
### L<n> — short title
- **date:** YYYY-MM-DD
- **lane:** cloud | mac | both
- **incident:** what happened
- **evidence:** quoted output or a path
- **landing:** where it landed, or "pending — <where it will land>"
- **status:** landed | pending
```

**The gate.** `node scripts/check-lessons.mjs` fails on a missing or repeated field, an
unknown status or lane, ids that do not run L1..Ln in order (a duplicate, a gap, a
deleted row), a heading that looks like a row but is not `### L<n>`, a future or
impossible date, a `landed` row whose landing says "pending" anywhere or names nothing
checkable (a tracked path, `#<PR>`, `DR-0NN`, a sha, or `recorded only — <reason>`), and
a landing that names a file git does not track. It REPORTS, not fails, every row still
pending more than 14 days after its date. `--self-test` plants each failing shape and
asserts it fails.

**What no gate can see.** The gate checks shape only. It cannot see an incident that
never got a row, or whether a row's evidence supports it; the ledger is as complete as
the LOOP END ritual makes it. Which model tier ran a stage inside a session is invisible
too. The record of that is the `TIERS THIS SESSION` line in the [LOOP](LOOP.md) STATE
block; a stage run on the wrong tier is a lesson here.

---

### L1 — an orphaned api-server held a test port and failed two preflights
- **date:** 2026-09-26
- **lane:** cloud
- **incident:** A read-only measurement subagent booted the api-server to reproduce plan rows 97–99 and left five `dist/index.mjs` processes running (ppid 1, cwd in a scratch worktree) on 127.0.0.1:5395–5399. Two local preflight runs on two tranche branches then failed at the OIDC middleware test, whose JWKS fixture port is 5399. Reaping the five processes fixed it; the third run passed.
- **evidence:** both preflight logs: `Error: listen EADDRINUSE: address already in use 127.0.0.1:5399` at `OIDC middleware test (the PRODUCTION auth branch actually executes)`; the process inventory showed PORT=5395..5399 in the environment.
- **landing:** the cause that landed is `.claude/skills/orchestrator-over-workers/SKILL.md` "Sequential chains and waiters": a read-only brief boots no server. `scripts/preflight.mjs` also runs `scripts/mac/free-test-port.sh` first, but it reaps only orphans (ppid 1) under its OWN tree, so it would not have caught these, which sat in a scratch worktree. The ROOT CAUSE — the fixed ports 5397–5399 in `artifacts/api-server/test/oidc.test.mjs`, plus the two other fixed ports #1106 left behind — is now fixed: `artifacts/api-server/test/oidc.test.mjs` (`JWKS_PORT`/`PORT`/`ABSENT_PORT`/each broken-config `brokenPort`), `artifacts/api-server/test/load.test.mjs` (`PORT`/`LIMIT_PORT`), and `scripts/src/observability-proof.ts` (`PORT`) all bind OS-assigned ports via the same `freePort()` shape #1106 introduced for `api.test.mjs`; none of those three files can collide on a fixed port across trees again (`scripts/run-live-lanes.sh` still binds 5330/5390 for the live telemetry lane, outside L1's scope).
- **status:** landed

### L2 — a hand-picked gate subset stood in for preflight and CI caught what it missed
- **date:** 2026-09-26
- **lane:** cloud
- **incident:** Measurement-tranche PRs were pushed after seven hand-picked doc gates instead of the full preflight. The list left out cross-doc banner parity, and CI's Mac job failed on PR #1100 (efcead31) because a stamp cited an archived note without repeating its banner. Fixed by b0b3c038.
- **evidence:** Mac job 108335885542: `Preflight FAILED at: Cross-doc banner parity (no live doc cites a bannered doc as live)`
- **landing:** `.claude/workflows/land-branch.js` — the saved workflow's Chain stage refuses to push unless both `PREFLIGHT_EXIT` and `BREADTH_EXIT` sentinels read 0 on the exact expected head; the `docs/BUILD_BACKLOG.md` row "The plan-row measurement tranche is a scripted workflow" is closed against it.
- **status:** landed

### L3 — two waiters each waited for the other forever
- **date:** 2026-09-26
- **lane:** cloud
- **incident:** Two background wait loops each used `pgrep -f` on the verify-breadth pattern to wait for the other gate chain. Each loop's own command line matched the other's pattern, so both waited until stopped by hand.
- **evidence:** both waiters stopped by hand and replaced by one sequential command writing PREFLIGHT_EXIT / BREADTH_EXIT sentinels.
- **landing:** `.claude/skills/orchestrator-over-workers/SKILL.md` "Sequential chains and waiters": one chain per host for port-bound gates; wait on a sentinel file, never on a process pattern your own command line can match.
- **status:** landed

### L4 — a container restart killed every running chain
- **date:** 2026-09-26
- **lane:** cloud
- **incident:** A container restart stopped five background gate chains and four measurement agents mid-run. The scratchpad, worktrees and sentinel logs survived, so the chains were rebuilt from the sentinels and the agents re-spawned from the saved row texts.
- **evidence:** the harness reported five background tasks and four agents `stopped`; the per-tranche notes and run-head files in the scratchpad were intact.
- **landing:** `.claude/skills/orchestrator-over-workers/SKILL.md` "Sequential chains and waiters": chain state lives in files under the scratchpad, never only in a process; a self-scheduled check-in is the recovery signal after a restart.
- **status:** landed

### L5 — the coordinator did bulk stages itself
- **date:** 2026-09-26
- **lane:** cloud
- **incident:** The coordinating session, on the creative tier DR-047 says never runs an engineering stage, wrote patch scripts, PR bodies and commit messages and parsed a CI job listing itself instead of dispatching them to cheaper workers. The owner restated the routing directive in his own words the same day.
- **evidence:** `git log origin/SignalGrid_Alpha --since=2026-09-26T00:00Z --grep="Co-Authored-By: Claude Fable 5.1"` lists cloud-lane commits carrying the creative tier's trailer, among them b0b3c038 (a one-line stamp fix) and 5750b04e (a lane-mail heartbeat). The job-listing parse left no saved output, so only the commits are evidenced here.
- **landing:** `docs/DECISION_RECORDS.md` DR-060; the stage table in `.claude/skills/orchestrator-over-workers/SKILL.md` "Stage table — the coordinator runs none of the bulk"; the `TIERS THIS SESSION` line in `docs/agent/LOOP.md`.
- **status:** landed

### L6 — the Mac tick and the self-hosted runner booted the api-server on the same port
- **date:** 2026-09-25
- **lane:** mac
- **incident:** The tick's 20:30Z evidence run failed test:api with ECONNREFUSED because the self-hosted runner ran a job on the same Mac from 20:25Z to 20:31Z and both harnesses boot the api-server on the same fixed port. Same class as L1, on the other host.
- **evidence:** `artifacts/lane-messages/mac-correction-to-my-ack-on-the-20-30z-evidence-.json`
- **landing:** the Mac lane's PR #1106, merged to mainline as 9222c677: `artifacts/api-server/test/api.test.mjs` and `scripts/run-bruno-collection.mjs` bind ephemeral ports, so the tick's evidence run and the self-hosted runner no longer race for :5310.
- **status:** landed

### L7 — DR-060's own PR broke its stage table on day one
- **date:** 2026-09-26
- **lane:** cloud
- **incident:** The coordinator, on the creative tier, wrote the DR-060 spec, a stage DR-047 rule 2 puts on Opus; one Opus worker then built the PR, a stage the table puts on Sonnet; and DR-060's first draft said "the coordinator writes specs and reviews", giving a creative-tier coordinator the review stage DR-047 forbids it. Review caught all three. The fix round also ran on Opus.
- **evidence:** the `TIERS THIS SESSION` line in `docs/agent/LOOP.md` ("one Opus worker built this PR"; "the coordinator (creative tier) wrote the spec"); review findings on DR-060 rule 1 and the SKILL stage table.
- **landing:** `docs/DECISION_RECORDS.md` DR-060 rule 1 now puts spec, review and gate design on Opus and has a creative-tier coordinator dispatch them; the `TIERS THIS SESSION` line in `docs/agent/LOOP.md` records the break instead of presenting it as compliant.
- **status:** landed

### L8 — the GitHub Pages branch build had failed on every mainline push for 34 days and nothing watched it
- **date:** 2026-09-26
- **lane:** cloud
- **incident:** The Pages workflow "pages build and deployment" (deploy-from-branch, Jekyll) concluded failure on every push to SignalGrid_Alpha from 8dbea78d (PR #263, 2026-08-23 06:06Z, which vendored `third_party/everything-claude-code`) through 2026-09-26: Jekyll's Liquid parser dies on `{{ height: ... }}` inside a vendored skill file's JSX code sample. No gate reads a non-gating workflow's conclusion, so a red mainline workflow was invisible for a month; `docs/OWNER_ACTIONS.md` meanwhile said Pages was "already enabled and deploying".
- **evidence:** job 108343230933 step "Build with Jekyll": `Liquid Exception: Liquid syntax error (line 368): Variable '{{ height: `${virtualizer.getTotalSize()}' was not properly terminated with regexp: /\}\}/ in third_party/everything-claude-code/skills/frontend-patterns/SKILL.md`; last success run 300 at 982ae6b0 (2026-08-23 05:54Z), first failure run 301 at 8dbea78d.
- **landing:** PR #1111 (merged 5f586f96): a root `.nojekyll` so Pages serves statically with no build step, the publication-boundary entry classifying it, and the Pages lines in `docs/OWNER_ACTIONS.md` section 1 that now say the branch build failed and name the owner-only Pages-source setting. The watch: `scripts/check-mainline-workflow-streaks.mjs` reads the last 10 completed runs on SignalGrid_Alpha of every workflow that runs there unwatched by any other gate (Pages, the gating workflow itself, CodeQL, Supply Chain and nine more, every workflow file classified or the check fails) and REPORTS any with 3+ red in a row, with the streak's start and run URL; exit 0 on a streak by design, exit 1 on its own errors. Wired in `scripts/preflight.mjs` (SKIPPED without GITHUB_TOKEN, classified as a self-skip) and in `.github/workflows/review-hub-ci.yml`'s validation job with the workflow token. Its `--self-test` proves the verdict offline over a synthetic payload; the first CI run on SignalGrid_Alpha is what proves it reads the real history.
- **status:** landed

### L9 — a gate run before `git add` measured the old tree and passed
- **date:** 2026-09-26
- **lane:** cloud
- **incident:** A build worker ran check-publication-boundary and five other gates while the new root file was still untracked (`?? .nojekyll`), saw them all pass, then committed. The gate scans TRACKED paths only, so it had measured the tree without the file; CI's gating job then failed on the first push with ".nojekyll falls under NO declared area". Reproduced locally after the commit (exit 1), fixed by one classification entry.
- **evidence:** PR #1111 gating job 108345723055 "Publication-boundary gate FAILED: 1 problem area(s)"; the worker's report quoting `?? .nojekyll` at gate time and "Publication-boundary gate passed" before the commit.
- **landing:** `.claude/skills/orchestrator-over-workers/SKILL.md` — a rule under "Sequential chains and waiters" (or the nearest section about worker briefs): gates run AFTER `git add -A` (or after the commit), never on a tree with untracked new files; a worker's report quotes `git status --short` immediately before the gate run.
- **status:** landed

### L10 — a worker's `git fetch --depth=1` made the shared repository shallow
- **date:** 2026-09-26
- **lane:** cloud
- **incident:** At 05:59Z a read-only diagnostic subagent ran `git fetch --depth=1 origin SignalGrid_Alpha` (and `git fetch --depth=1 origin <sha>`) inside a worktree of the shared repository. That wrote `.git/shallow` with five boundary commits including the current mainline head, so every history-based check broke at once. `git fetch --unshallow origin` re-fetched every object (3.5s, all already local) and the seam went green again.
- **evidence:** `node scripts/loop-state.mjs` reported "Local tip ahead of its same-named Hub branch SignalGrid_Alpha (+1958)" and listed seven already-squash-landed branches as "Local work not on the Review Hub"; `git branch -vv` showed cloud-work "ahead 3075, behind 1"; `.git/shallow` was written at 05:59Z and removed by `git fetch --unshallow origin` (3.5 s, every object already local).
- **landing:** `.claude/hooks/block-dangerous.sh` denies `--depth`, `--deepen`, `--shallow-since` and `--shallow-exclude` on `git fetch` or `git pull` by one regex — wherever the flag sits and after any `-C <dir>`, `-c k=v` or `--opt` global options, so `git -C <wt> fetch origin x --depth=1` is caught — and its refusal names this lesson and `git fetch --unshallow origin` (`git clone --depth` and `git fetch --unshallow` stay allowed); `scripts/src/phase-pr-report.ts` fetches `--depth=1` only under CI (`GITHUB_BASE_REF`), as `phase-gate.ts` already did, because the hook cannot see what a script spawns and a local run with `PHASE_BASE_REF` set would have repeated this; `.claude/skills/orchestrator-over-workers/SKILL.md` gets a rule under "Sequential chains and waiters" that a worker never runs a depth-limited or shallow fetch against the shared repository or any of its worktrees, and that a broken history seam after a subagent ran is checked with `git rev-parse --is-shallow-repository` first (`ls .git/shallow` fails open in a worktree, where `.git` is a file).
- **status:** landed

### L11 — a coverage-page `--write` ran while the page itself sat mid-merge-conflict
- **date:** 2026-09-26
- **lane:** cloud
- **incident:** In PR #1113 (DR-060, merged 428a12a8), after `git merge origin/SignalGrid_Alpha` at 7de35816 left `docs/agent/SURFACE_REVIEW_COVERAGE.md` in conflict, `node scripts/check-surface-review-coverage.mjs --write` was run BEFORE the conflict was resolved. The generator walked an index holding three stages of the page (ours/theirs/base) and rendered wrong counts; commit e3b444cf carried that page and `node scripts/check-surface-review-coverage.mjs` failed on it. d2d39883 regenerated on a clean index and passed. A rule in prose did not hold; the generator did — `.claude/skills/landing-under-dr-037/SKILL.md` already said "Regenerate the coverage page on a CLEAN index only" (line 54: "Regenerate the coverage page on a CLEAN index only, so the write is the") and the mid-conflict `--write` still happened.
- **evidence:** `git log --format='%h %s' e3b444cf -1` → `e3b444cf Merge origin/SignalGrid_Alpha into DR-060: coverage page regenerated on top of 7de35816`; `git log --format='%h %s' d2d39883 -1` → `d2d39883 coverage page regenerated on a clean index (the previous regeneration ran mid-conflict)`; `.claude/skills/landing-under-dr-037/SKILL.md` line 54.
- **landing:** `scripts/check-surface-review-coverage.mjs` — a pure `writeRefusal(unmergedListing)` function; `--write` now runs `git ls-files -u` first and, if it prints anything, refuses (exit 1, naming the unmerged path(s) and "resolve the conflict first, then regenerate") instead of writing. Three `--self-test` cases added: an empty listing proceeds, a listing naming the coverage page itself refuses, and a listing naming an unrelated file (any unmerged path means a mid-merge index) refuses too. Proved live in a throwaway worktree (`git worktree add --detach .../wt-l11probe origin/SignalGrid_Alpha`, a real conflict on `README.md` between two temp branches `l11-probe-a`/`l11-probe-b`): `node scripts/check-surface-review-coverage.mjs --write` printed "refusing to regenerate over a mid-conflict index — resolve the conflict first, then regenerate. Unmerged path(s): ✗ README.md" and exited 1; the probe worktree and both temp branches were then removed. `.claude/skills/orchestrator-over-workers/SKILL.md` "Sequential chains and waiters" gets a matching rule: a generated file is regenerated only with `git ls-files -u` empty.
- **status:** landed

### L12 — a Mac tick PR's coverage page went stale between its gating run and its merge
- **date:** 2026-09-26
- **lane:** cloud
- **incident:** Mac tick PR #1114 (head 3cb08b9f) carried a coverage page generated before #1111 (5f586f96, 06:24Z) added the root file `.nojekyll` to mainline. CI on the PR's merge ref was green (gating 108352073887), but after the merge landed at 1f337e7d (06:30Z) mainline's own run failed the surface-read-coverage gate; #1116 (ffa8cc53, 06:49Z) regenerated the page in its delivery and mainline went green again.
- **evidence:** `git show 1f337e7d:docs/agent/SURFACE_REVIEW_COVERAGE.md` vs `git show ffa8cc53:docs/agent/SURFACE_REVIEW_COVERAGE.md` differ on one line: `2971 of 2971 in-scope tracked files` (1f337e7d) vs `2972 of 2972 in-scope tracked files` (ffa8cc53) — `.nojekyll` landing on mainline between the two runs is the extra file.
- **landing:** `.claude/skills/landing-under-dr-037/SKILL.md`, "Order, when several land in a row" — a numbered rule that this applies to a Mac tick PR too: if mainline has moved a counted surface (`docs/`, `scripts/`, `artifacts/sim-requests/`, `artifacts/sim-results/`; the mailbox trees `artifacts/lane-messages`, `artifacts/agent-heartbeats`, `artifacts/raised-hands` are not counted) since the tick's page was generated, merge `SignalGrid_Alpha` into the tick branch and regenerate before merging — a green merge-ref run is not proof, because a counted file can land between the run and the merge. `docs/LANE_COORDINATION.md`'s Rule 2 (the steward's tick-PR practice) gets a matching sentence.
- **status:** landed

### L13 — a bare /proc scan, used alone as a chain lock, can make two waiters wait on each other
- **date:** 2026-09-26
- **lane:** cloud
- **incident:** Caught at design time, before it fired: a chain lock built as a BARE scan of running processes (`ps -eo args | grep -E 'scripts/preflight.mjs|verify-breadth.mjs'`, with no lock file at all) is unsafe, because each of two waiters can match the OTHER waiter's own `ps`/`grep` invocation as "someone is running the gates" and each then waits on the other forever — the same failure class as L3, one level up: L3 was two waiters polling a process pattern to detect completion, this would be two waiters polling a process pattern to decide who holds the lock. `.claude/workflows/land-branch.js` was written directly with the lock-file design below and never carried the bare-scan version, so this is a documented design hazard this codebase avoided, not a reproduced deadlock.
- **evidence:** no tracked artifact demonstrates the bare-scan failure firing; the class of bug is the one described above. The checkable path is `.claude/workflows/land-branch.js`, whose Chain stage acquires `<scratch>/chain.lock` as a FILE (`set -o noclobber`) and uses a bracketed ps pattern (`[s]cripts/preflight.mjs`) only as a precondition on acquiring that file — the brackets make the pattern not match the very `grep` command checking it, so a waiter cannot see its own check as "busy".
- **landing:** `.claude/workflows/land-branch.js` — lock state is a FILE, acquired with `noclobber` and a 40-minute stale-clear, in the script's own loop (never inside a worker that could return early and drop it); the bracketed-pattern ps check is only a same-host courtesy precondition on top of that file, not the lock itself.
- **status:** landed

### L14 — a worker-owned background chain died mid-preflight when the worker's turn ended
- **date:** 2026-09-26
- **lane:** cloud
- **incident:** A background chain tagged `l8c`, started from inside a worker's own shell rather than detached, died mid-preflight when the worker's turn ended: its log stopped at 08:56:28Z after the line "Cost figures self-test", no process was left running, and no `PREFLIGHT_EXIT`/`BREADTH_EXIT` line was ever written. Three Haiku validators sent to check on it returned "blocked" after under a minute instead of waiting on the sentinel file, compounding the problem with L3's failure mode.
- **evidence:** the `l8c` run in this session — log's last line text: `Cost figures self-test` (no exit line follows, and no matching process remained); the `l8d` coordinator re-run, started as one detached `setsid nohup` job, passed.
- **landing:** `.claude/workflows/land-branch.js` — the Chain stage starts the whole preflight+breadth chain as ONE detached `setsid nohup` job that outlives the worker's own turn, and both the lock wait and the sentinel wait live in the workflow script's own loops (short mechanical readers, repeated by the script) rather than in one worker's patience — the chain-run worker returned exits of -1 after ~10 minutes on 2026-09-26 while the detached job ran on to 0/0, and only a script-side re-read turns that into a push.
- **status:** landed

### L15 — merging a base branch's tip into a stacked branch before the base lands gives GitHub a conflict git does not have
- **date:** 2026-09-26
- **lane:** cloud
- **incident:** The MCP-roster branch was stacked on the L2 landing branch and, to pre-resolve an adjacent-row edit in `docs/BUILD_BACKLOG.md`, had the L2 tip (08949c61) merged INTO it before L2 landed. L2 then landed by merge commit (#1126, 8216cf6b), so the stacked branch and mainline had TWO merge bases (62b07014 and 08949c61). git's recursive merge of the two was clean, but GitHub's mergeability check uses one base and reported PR #1127 as `dirty`, naming `docs/agent/SURFACE_REVIEW_COVERAGE.md` and `scripts/preflight.mjs` — files neither side had edited against the other — so the merge button refused a PR in which nothing conflicted.
- **evidence:** `git merge-base --all b26d7f60 origin/SignalGrid_Alpha` printed both `62b07014…` and `08949c61…`; `git merge-tree --write-tree --merge-base=62b07014… b26d7f60 origin/SignalGrid_Alpha` exits 1 naming `docs/agent/SURFACE_REVIEW_COVERAGE.md` and `scripts/preflight.mjs`, while the same command without the forced base exits 0. The repair on this branch is the merge of `origin/SignalGrid_Alpha` at 8216cf6b, after which the merge base is single.
- **landing:** `.claude/skills/orchestrator-over-workers/SKILL.md` — a stacked branch WAITS for its base PR to land and then merges `origin/SignalGrid_Alpha`; it never merges the base branch's own tip, and an adjacent-line edit shared with the base is resolved on that Alpha merge, not before.
- **status:** landed

### L16 — PR bodies written on Haiku fabricated facts twice; the saved workflow runs them on Sonnet and the stage table now says so
- **date:** 2026-09-26
- **lane:** cloud
- **incident:** On 2026-09-26 a Haiku PR-body writer for the L10/L11/L12 landing (#1119) invented a check-run id and a Jekyll cause and mis-attributed files, and a Haiku body draft for the 07:20Z record and the L8 landing invented facts again; the coordinator rewrote each body by hand from verified output. The saved workflow `.claude/workflows/land-branch.js` therefore runs its PR-body stage on Sonnet (its prompt says so), while `.claude/skills/orchestrator-over-workers/SKILL.md`'s stage table still assigned PR bodies to Haiku — a wrong-tier stage by the table, recorded in the 11:45Z LOOP entry's TIERS line, with no ledger row (Codex flagged it on #1128, thread 4111450454). The coordinator's own bulk edits this window (registering the L2 gate self-test in preflight/CI, the sentinel-wait loop and canPush mirror in the saved workflow, the L15 row and skill rule, the criss-cross repair merge, two PR-body rewrites) are the L7 pattern recurring.
- **evidence:** the 11:45Z `TIERS THIS SESSION` line in `docs/agent/LOOP.md` (on origin/SignalGrid_Alpha once #1128 lands; cite the file); the #1119 and #1128 PR-body rewrites (cite the PR numbers); the body stage's prompt text in `.claude/workflows/land-branch.js`.
- **landing:** `.claude/skills/orchestrator-over-workers/SKILL.md` — the stage table's PR-body assignment moves to Sonnet with this row as the reason, so the table and the workflow agree; the coordinator's remaining stages are briefs, corrections and merges — the merge/regenerate/chain/push/open stages now run inside the saved workflow.
- **status:** landed

### L17 — each review round on a large docs PR found a new instance of an old defect class, in text the previous fix had added
- **date:** 2026-09-27
- **lane:** cloud
- **incident:** On #1128 (sixteen Codex reviews) and #1148 (two Codex reviews, then the lane's own re-reviews), each fix commit added sentences, and the next round found defects in those new sentences of classes an earlier round had already named: a claim wider than its cited source (#1148's "DR-025 says nothing about record count", written while narrowing an overclaim); a Check labelled "would fail today" that passes on unfixed code (flagged in one #1148 row, then found in two more); an owner item with nothing to act on (#1128's fourteenth review asked for actionable owner items, and its sixteenth found the doctrine hand with no channel to answer on). Codex reached its usage limit at 02:52Z on 2026-09-27 (the notice is on #1153), after #1148's second review at 02:45Z, and reviewed again at 04:32Z; the lane's own Opus passes carried the reviews in between.
- **evidence:** PR #1128 and PR #1148 review threads; #1148 commits bf13e950 (a self-sweep of every new row for the round-2 classes), 6eecade9, 8d5b018b and de240f3d.
- **landing:** `.claude/skills/orchestrator-over-workers/SKILL.md` "Briefs, reviews and records" — before a review-fix commit is pushed, every sentence it adds is swept against every defect class the PR's earlier rounds found; once two rounds find only new instances of old classes, the next review is a narrow verification (is each finding fixed, and is each new sentence true of its cited source), and anything else goes to notes or a backlog row, except a mandatory class (an unsafe allow, an approval or gate bypass, exposed private data, a live API call, a prohibited product claim, a proof-coverage regression), which is fixed in the PR whenever found.
- **status:** landed

### L18 — a window record reopened after its window kept absorbing later events, and each refresh drew another review round
- **date:** 2026-09-27
- **lane:** cloud
- **incident:** #1128, the LOOP/EVIDENCE record for the 2026-09-26 07:15Z–11:55Z window, was opened at 12:24Z that day and refreshed again and again to carry events after 11:55Z. Each refresh moved the entry against a moving tree, and Codex found a new inconsistency each time: sixteen Codex reviews between 12:29Z on 2026-09-26 and 04:32Z on 2026-09-27, fifteen of them on the long entry. The fifteenth also found the EVIDENCE entry leaking live state: a command that fetched `origin`, a check-run read not bound to a head, and host paths. Commit ff278881 ("record: compact entry frozen at the window's close (L18) — post-window events move to the next record (#1128)") rewrote the entry compact and froze it at 11:55Z (the #1127 merge, a4507f9a); the sixteenth review, the first on the frozen entry, found three defects in its text and none from drift.
- **evidence:** PR #1128 (its sixteen Codex reviews and their threads); commit ff278881; the entry in `docs/agent/LOOP.md` whose header reads "frozen at the window's close, 11:55Z" (on #1128's branch; on mainline once #1128 lands).
- **landing:** `.claude/skills/orchestrator-over-workers/SKILL.md` "Briefs, reviews and records" — a record freezes at its window's close, a named mainline merge sha; an event after the close goes to the next record, never into an open one; an EVIDENCE entry's re-runnable commands are local reads pinned to fixed shas (no `origin`, no `HEAD`, no network, no host paths), and a tool read that cannot be re-run is marked as recorded and bound to its head by a local command.
- **status:** landed

### L19 — worker briefs: a note filed as a blocker, a hand-picked gate list, an unproven "pre-existing", and a relative path
- **date:** 2026-09-27
- **lane:** cloud
- **incident:** Four brief defects in one session. (1) A worker put a scope note in its report schema's `blockers` array, and the wrapper, which stops on any non-empty `blockers`, stopped #1128's landing on a note. (2) The #1146 build stage ran a hand-picked gate list without `check-doc-line-counts`; the land-branch Merge stage caught the figure for `lib/signalgrid-core/src/evidence.ts` moving 831 → 848, and its agent called the drift "pre-existing" because the Alpha merge had not touched the file — the branch had. (3) A #1148 docs stage named a proposed flag the env-doc gate did not know, which no stage's list ran; the chain's preflight caught it and 856ca257 declared the flag (the L2 class, recurring inside stages). (4) A worker tested with `$(pwd)`-relative paths; the Bash tool's working directory resets to the main checkout between calls, so a stray `chain.lock` and `klasstest-job.pid` landed in the main checkout (inspected — the pid was dead — and removed).
- **evidence:** (2) PR #1146, whose branch moved the `docs/COMPANY_BUILD_PLAN.md` line-count figure for `lib/signalgrid-core/src/evidence.ts` from 831 to 848 with its own edit to that file; (3) #1148 commit 856ca257 "row 12: declare SIGNALGRID_GRAPH_LIVE as a proposed flag in the Graph-live row". (1) and (4) left no tracked artifact: the wrapper and the worker ran in session-local workflow scripts.
- **landing:** `.claude/skills/orchestrator-over-workers/SKILL.md` "Briefs, reviews and records" — a report schema keeps `blockers` (the unit cannot finish) apart from `notes`, a note never stops a wrapper, and a wrapper stops on any blocker or any failed or missing required gate result; a stage's gate list is a subset its report names as one, and a stage that edits a document runs at least the doc gates that section lists; "pre-existing" is claimed only after the same gate fails on mainline with the same diagnostic on the same subject; every path in a brief is absolute.
- **status:** landed

### L20 — a self-test that plants a mutation at a literal-text anchor went silently no-op when the anchored line changed
- **date:** 2026-09-27
- **lane:** cloud
- **incident:** The self-test in `scripts/check-assist-wire-served.mjs` placed its planted field by matching the exact text of the `decisionId` line in `lib/api-spec/v1-openapi.yaml`. #1153 changed that line's wording, the anchor matched nothing, and the plant did nothing; the two cases that depend on it failed under names that did not say why (17/19), the first landing attempt on 75619db4 ended `PREFLIGHT_EXIT 1`, and the saved workflow refused the push. a894309f finds the line by its structure and adds a named case asserting the plant took effect.
- **evidence:** PR #1153 (commit a894309f; its body's review history).
- **landing:** `scripts/check-assist-wire-served.mjs` has the named case "the obligations plant found its anchor" (a894309f, on mainline), and `.claude/skills/orchestrator-over-workers/SKILL.md` "Briefs, reviews and records" carries the rule.
- **status:** landed

### L21 — a wrapper reported a refused landing as landed, and another threw on arguments that arrived as a JSON string
- **date:** 2026-09-27
- **lane:** cloud
- **incident:** A session wrapper around the saved `land-branch` workflow reported #1153's first landing as landed after `PREFLIGHT_EXIT 1` and a refused push, because it read that the child workflow had returned, not whether it pushed. A second wrapper threw `TypeError` on `args.last.findings`, because its arguments reached the script as a JSON string rather than an object.
- **evidence:** PR #1153 (the refused first landing on 75619db4); `.claude/workflows/land-branch.js`, which returns `{ pre, merge, chainRun, gate }` with no `push` when the script refuses the push, and `{ pre, merge, chainRun, push }` when the push worker reports `pushed: false`.
- **landing:** `.claude/skills/orchestrator-over-workers/SKILL.md` "Briefs, reviews and records" — a caller of `land-branch` treats the branch as pushed only when `child?.push?.pushed === true` (`push` is absent when the script refuses the push or stops earlier, and null or `pushed: false` when the push itself fails) and as landed only when `child.pr` also carries a PR number and no blocker, and a session wrapper script reads its arguments as `typeof args === 'string' ? JSON.parse(args) : args`.
- **status:** landed

### L22 — removing finished agent worktrees resurfaced 19 old scratch branches as unpushed local work
- **date:** 2026-09-27
- **lane:** cloud
- **incident:** Finished agent worktrees under `.claude/worktrees/` were removed to free disk. That deleted their per-worktree HEAD reflogs, which `branchesInAgentWorktrees()` in `scripts/loop-state.mjs` reads to classify an agent's scratch branches as ephemeral, so 19 local branches from 2026-09-14 (#758's review fixtures) then failed loop-state's "Local work not on the Review Hub" seam. Pushing them is not the way out — `scripts/loop-state.mjs` says an attack reproduction must not be pushed — and deleting them needs the owner's OK; the hand went out in #1154 (99e62a73).
- **evidence:** `scripts/loop-state.mjs` (`branchesInAgentWorktrees`, the seam that names unpushed branches, and its rule against pushing attack reproductions); PR #1154's raised hand.
- **landing:** `.claude/skills/orchestrator-over-workers/SKILL.md` "Briefs, reviews and records" — to free disk, delete an agent worktree's build output (`node_modules`, `dist`) and keep the worktree until its scratch branches are deleted with the owner's OK; keep a finished worktree only for that reason, after pushing or landing any real work in it, since `scripts/loop-state.mjs` treats every branch in a kept worktree's reflog as ephemeral.
- **status:** landed

### L23 — The coordinator edited the registry row and the hands itself, on the wrong tier
- **date:** 2026-10-15
- **lane:** cloud
- **incident:** On the first fire after the 5d17h weekly-usage-limit outage (2026-10-09T16:40Z to 2026-10-15T10:00Z), with every validation that ran after the dependabot-queue-review row's 30-day bound red, the coordinating session (creative tier) wrote the row's retirement and the raised hands directly and authored the commits itself for two rounds, instead of handing the edits to a Sonnet builder and the commit message to Haiku as DR-060 rule 1 requires. Both review rounds (a Sonnet reviewer and an Opus refuter) found untrue sentences in those direct edits (the Mac tick was alive, a provenance read time later than the commit, a duty-performed claim the heartbeats contradict), which is the defect the rule exists to prevent.
- **evidence:** Commits 2f5c8809 and 50bb19d7 on branch `fix/retire-dependabot-queue-review-row` (trailer "Co-Authored-By: Claude Fable 5.1"); the review verdicts' trailer notes; `docs/DECISION_RECORDS.md` DR-060 rule 1.
- **landing:** recorded only — the rule already exists (DR-060 rule 1); round 3 of the same change was built by a Sonnet builder and this row is the record that the two direct rounds were the defect, so the next repo-wide red is handed to a builder on its first round
- **status:** landed

### L24 — an awaiting-activation row that needs an owner go, with a hard 30-day bound and no fallback, turned a silent owner and a dark lane into a red on every new validation
- **date:** 2026-10-15
- **lane:** cloud
- **incident:** `docs/agent/scheduled-routines.json` carried `dependabot-queue-review` as `awaiting-activation` since 2026-09-12, and its contract forbade the cloud lane from creating the trigger without an explicit owner go that was never recorded. `scripts/check-scheduled-routines.mjs` makes such a row FATAL once it is more than 30 days old by the wall clock, and its one exit ("install it, or retire the row with evidence") is an edit someone has to make. The bound passed at 2026-10-12T00:00Z, inside the weekly-usage-limit outage (2026-10-09T16:40Z to 2026-10-15T10:00Z; instants recorded from the owner hand, not re-measured), with the cloud lane dark and nobody else retiring the row: every validation that ran after the bound went red (tick PRs #1509 to #1512 failed at the step "Scheduled routines"; #1508 had passed on 2026-10-11), while a check that had completed before the bound kept its result (#1501's gating run 113898621289 completed 2026-10-09T15:58:12Z, stayed success, and the PR merged on it at 12:31:32Z on 2026-10-15), and no new lane-deliver heartbeat delivery could pass the gate until #1513 merged at 12:04Z on 2026-10-15, about 3.5 days after the bound (mainline's tip did not move between f3dccd957 and the merge of #1506, a forward-build heartbeat PR whose gating check had passed on 2026-10-09, as 764cb99d at 10:22:23Z on 2026-10-15). The same bound had already gone red once, for `brain-cycle` on 2026-10-09; that time a lane was awake and #1480 retired the row at 02:43:48Z, which is why the missing fallback did not show.
- **evidence:** on a scratch extraction of 764cb99d, `node scripts/check-scheduled-routines.mjs` exits 1 with `✗ dependabot-queue-review: awaiting-activation since 2026-09-12 — 33.5 days, past the 30-day bound.` as its only incoherence (33.5 is the reading at about 12:35Z on 2026-10-15; the figure is the wall clock, and the re-run of the recorded command at 15:56Z read 33.7), and the same extraction with that row's `awaitingSince` set to 2026-10-15 exits 0 and asks for no fallback; gating jobs 114610006992, 115062679308, 115604960364 and 116171542140 (#1509 to #1512) each failed at step 59 "Scheduled routines (every always-on lane declared, authorized, scoped, evidenced)" while job 114344648506 (#1508) passed; the `brain-cycle` precedent is the resolved hand `artifacts/raised-hands/2026-10-09-scripts-check-scheduled-routines-mjs-fails-on-ma.json`; the first `## 2026-10-15` entry in `docs/agent/EVIDENCE.md` is the full record, and its actions/runs listing shows the five "SignalGrid CI" runs created between the bound and #1513's merge: those four failures and #1513's own passing run.
- **landing:** pending — the open `docs/BUILD_BACKLOG.md` row "A routine-registry row that is `awaiting-activation` on an owner go names, before its 30-day bound, what happens at the bound" (the owner picks the fallback shape: the row's option (a), a fallback the gate applies at the bound, closes the class, and its option (b), a lead-time hand, only notifies); #1513 retired this one row and changes nothing for the next.
- **status:** pending


### L25 — a fresh clone needs workspace dependency links before preflight
- **date:** 2026-10-27
- **lane:** mac
- **incident:** The new coordination-source clone linked only the repository-root dependency directory. It did not have the scripts package's workspace links, so full preflight stopped at the readiness derivation before breadth. This was clone setup, not a simulator assertion failure.
- **evidence:** The direct unchanged-source command `node --import tsx src/readiness-scenarios.ts` from scripts returned `ERR_MODULE_NOT_FOUND` for tsx. A pinned offline frozen-lockfile workspace install restored the links; the readiness derivation then exited 0.
- **landing:** recorded only — in every fresh clone, complete the pinned frozen-lockfile workspace installation before full preflight; preserve the initial setup failure and check the real failing child command rather than its final Node version line.
- **status:** landed


### L26 — Qualify the complete local coding path with actual tools and checks
- **date:** 2026-10-27
- **lane:** mac
- **incident:** Earlier small-model runs ended without a qualified edit, while CLI exit status and generated prose could have hidden the missing implementation. V2 tool paths also required relative permission resources.
- **evidence:** A fresh pinned local candidate performed complete reads, assertion RED, a real file write and all39 GREEN checks; the parent independently verified the one-expression diff, all65536 UTF-16 code units and unchanged frozen tests. All prior failures remain retained.
- **landing:** `scripts/mac/local-brain/task-selector.mjs` and its frozen regression `scripts/mac/local-brain/test/task-selector-control-scope.test.mjs` (0fe3153ef, on mainline). Later brain builds reached mainline one after another, for example bcaf9e2e6, fe734fc21 and 92bd2511a.
- **status:** landed


### L27 — A passing regression must be reached by both regular runners
- **date:** 2026-10-27
- **lane:** mac
- **incident:** The new C0 test passed directly but full preflight correctly refused it because no regular runner reached the file.
- **evidence:** The unchanged test-execution gate reproduced one unreachable-file problem before wiring and zero afterward; explicit unchanged33-test and six original-test commands passed, and preflight-CI parity passed.
- **landing:** `scripts/preflight.mjs` and `.github/workflows/review-hub-ci.yml` each run "Local worker task-selector C0 regressions" (7afa2fb32), and `scripts/check-test-execution.mjs` refuses a test no runner reaches.
- **status:** landed


### L28 — Refresh bound figures when a runner change changes their source
- **date:** 2026-10-27
- **lane:** mac
- **incident:** The new regular regression command added one preflight line while the company plan still quoted its prior967-line measurement; full preflight refused the drift.
- **evidence:** The direct unchanged gate named the exact stale sentence and measured968lines. Correcting that number alone made both the original line-count check and its self-test pass.
- **landing:** recorded only — the 968-line figure was a one-time correction that later measurements replaced; `scripts/check-doc-line-counts.mjs` runs in preflight and refuses the next drift.
- **status:** landed


### L29 — Run pinned canonical generators after changing the tracked file inventory
- **date:** 2026-10-27
- **lane:** mac
- **incident:** Adding the real regression changed the tracked surface inventory while its generated Markdown view still described the prior tree; full preflight refused the stale view.
- **evidence:** The original surface-review-coverage check named the stale derived page. The existing pinned generators rederived only allowed output, with review-history JSON and actual model/test source hashes unchanged.
- **landing:** recorded only — a one-time regeneration of the derived page; `scripts/check-surface-review-coverage.mjs` runs in preflight, refuses a stale page and regenerates it with `--write`.
- **status:** landed


### L30 — a regression runner must reject an empty required domain
- **date:** 2026-10-27
- **lane:** mac
- **incident:** In a complete isolated94a tree, setting the new C0 loop to zero still exited0 with one ordinary passing test.
- **evidence:** The direct registered command accepted zero control cases; the checked runner self-test and actual39test run are quoted in EVIDENCE. The original model selector and both test files stay byte-identical.
- **landing:** `scripts/check-local-worker-task-selector-proof.mjs` requires every C0 case (e81aad16c); `scripts/preflight.mjs` and `.github/workflows/review-hub-ci.yml` both run it.
- **status:** landed


### L31 — Match optional runtime flags to the declared CI runtime
- **date:** 2026-10-28
- **lane:** mac
- **incident:** The checked C0 runner used an optional flag renamed in Node23.6 while CI declares Node22; local Node24 success did not establish CI compatibility.
- **evidence:** The official Node CLI flag history identifies the rename; removing the unnecessary option produced actual39GREEN and all13 envelope self-tests with zero skips, recorded in EVIDENCE. Node22 execution is still checked by current-head CI rather than inferred from local Node24.
- **landing:** `scripts/check-local-worker-task-selector-proof.mjs` uses the default test isolation and passes no renamed flag (c2b1bfe5e).
- **status:** landed


### L32 — Keep a dated evidence record contiguous
- **date:** 2026-10-28
- **lane:** mac
- **incident:** A new source-preparation sentence split the old CURRENT EVIDENCE measurement from its continuation, blurring which source its pass figures described.
- **evidence:** A genuine first Ponytail lens returned FIX; direct byte comparison now proves both original measurement lines are verbatim and adjacent, with all unrelated LOOP bytes preserved. EVIDENCE records the accepted finding; the other three lenses were unrun.
- **landing:** recorded only — a one-time wording fix in `docs/agent/LOOP.md` (2382d7f4a): the preparation note has its own label below the complete evidence record.
- **status:** landed


### L33 — A recorded test count belongs to its exact command
- **date:** 2026-10-28
- **lane:** mac
- **incident:** A new evidence entry put the33-test single-file RED result beneath a command that ran both test files.
- **evidence:** A genuine Ponytail source lens returned FIX; exact independent reproductions now show33/2/31/0skipped for the single-file frozen-validator RED and39/39/0/0skipped for the corrected two-file GREEN.
- **landing:** recorded only — a one-time record fix: `docs/agent/EVIDENCE.md` "Source-pinned local coding capability and task-scope repair" lists the RED and GREEN commands separately (0777f82e9).
- **status:** landed


### L34 — Record a second measurement when later wiring changes a cited count
- **date:** 2026-10-28
- **lane:** mac
- **incident:** The historical968-line preflight measurement stayed true for its source, but the later C0 envelope step made the final source969lines without a separate measurement record.
- **evidence:** A genuine security source lens returned FIX. The actual `node scripts/check-doc-line-counts.mjs` invocation reports32figures across2documents,4dated exemptions and0drift; scripts/preflight.mjs has969lines and the plan cites969.
- **landing:** recorded only — `docs/agent/EVIDENCE.md` holds the separate 969-line measurement (e440266cc); later measurements replaced the figure, and `scripts/check-doc-line-counts.mjs` guards the current one.
- **status:** landed


### L35 — Construct a missing tracking reference explicitly in a fixture
- **date:** 2026-10-28
- **lane:** mac
- **incident:** Mainline CI failed R6p1d and nested R12 when Git2.56 wrote a tracking ref for a URL push that older Git left absent.
- **evidence:** Actual CI and pinned release behavior are linked in EVIDENCE. The specific original/fixed R6p1d assertion is RED/GREEN on a limited exact-source Git2.56 build. The installed-toolchain full self-test passes309applicable cases with6platform skips; the limited resource's8other failures stay explicit.
- **landing:** `scripts/loop-state.mjs` deletes the tracking ref with `update-ref -d` before its R6-p1d case (3bb991aa7, on mainline); preflight runs that self-test.
- **status:** landed


### L36 — A ruleset refusal is not a moved canonical branch
- **date:** 2026-10-30
- **lane:** mac
- **incident:** The Mac delivery path pushed heartbeat/mail/ack commits directly to the protected canonical branch. Its generic rejected-push handler retried a policy refusal five times, while the scheduled tick still exited 0.
- **evidence:** The actual canonical heartbeat readback remained 2026-10-24T07:30:38.430Z; active ruleset 25774497 requires a PR and strict checks with no bypass. Disposable-Git original-source regression is 5 pass / 2 fail; corrected source is 7 pass / 0 fail / 0 skip. These fixtures do not establish a real remote delivery. The first full preflight refused the new fixture until its Git setup used the existing scratchGit helper; no guard or PENDING debt row was relaxed.
- **landing:** `scripts/lane-deliver.mjs` publishes a protected `lane/` topic and stops on a refused push, on mainline through merge e39becaea (#1903); `scripts/check-lane-delivery.mjs` covers it. Mac heartbeats then reached mainline from 6d7fe30b6 (2026-11-11) to b0a13c1e3 (2026-11-27).
- **status:** landed


### L37 — A pending or uncertain mail attempt must survive the next tick
- **date:** 2026-10-31
- **lane:** mac
- **incident:** Only exit 0 was remembered by objective mail; failed or unconfirmed children could create another topic each tick. The heartbeat held unknowns without recovery, and a failure assertion still checked obsolete success wording.
- **evidence:** New frozen controls reproduced 12 failures on be1. Corrected source passes 37 controls with zero failures/skips; a separate actual Bash control reproduces old refusal pacing. Receipt-aware I/O fixed one fixture failure without weakening the estate-clearance assertion. Four deliberate false-success/ID mutants are rejected.
- **landing:** `scripts/lane-deliver.mjs` (receipt and `readback`), `scripts/mac/lane-tick.sh` and `scripts/objective-loop.mjs` keep one durable attempt per send (3c015fc47), on mainline through merge e39becaea (#1903); `scripts/check-lane-delivery.mjs` covers it.
- **status:** landed


### L38 — Preserve the caller prefix and existing private delivery log
- **date:** 2026-10-31
- **lane:** mac
- **incident:** The new receipt option was placed before `batch`, breaking existing protocol consumers, while captured delivery output stopped being appended to the established private run log. Full preflight held at the staged worker (246/248 before the aborted tail).
- **evidence:** The unchanged staged-worker assertions now pass 265/265; caller controls pass 37 with zero failures/skips, and objective-loop passes 136/136. The full 3c015fc failure remains a separate measurement.
- **landing:** `scripts/mac/build-tick.sh` and `scripts/objective-loop.mjs` pass `--receipt` after the original arguments, and the build tick appends the delivery output to its run log (161ac812f), on mainline through merge e39becaea (#1903).
- **status:** landed


### L39 — A readback must pin canonical and read real objects
- **date:** 2026-10-31
- **lane:** mac
- **incident:** Readback could attest an unmerged topic after concurrent FETCH_HEAD replacement or a local Git replacement ref, despite the remote canonical branch remaining unchanged.
- **evidence:** New controls were 0/2 before correction and 1/1 after only pinning canonical; complete correction passes 39 caller controls with zero failures/skips.
- **landing:** `scripts/lane-deliver.mjs` reads with `--no-replace-objects` and pins the canonical sha from the remote, never `FETCH_HEAD` (03a76c58f), on mainline through merge e39becaea (#1903); `scripts/check-lane-delivery.mjs` covers it.
- **status:** landed


### L40 — JSON quoting is not shell escaping in a test harness
- **date:** 2026-10-31
- **lane:** mac
- **incident:** CodeQL found an environment-derived executable/path embedded in a Bash fixture with JSON.stringify; the original fixture failed under a special-character path.
- **evidence:** Actual original block0/1; corrected integrated suite40/40, with real plain/special-path one-attempt assertions and no command-substitution markers.
- **landing:** `scripts/check-lane-delivery.mjs` runs its Bash fixture under a special-character path and asserts that no command substitution executes (5ed976ad6), on mainline through merge e39becaea (#1903).
- **status:** landed


### L41 — A late optional observation cannot undo an accepted submission
- **date:** 2026-10-31
- **lane:** mac
- **incident:** Malformed or unreadable wake metadata threw after a PR and auto-merge request were accepted, falsely classifying the delivery as a prepublication failure.
- **evidence:** Actual frozen CLI baseline 40/2; final 42/0 under network denial, asserting successful push/create/merge before the outcome boundary. No source assertion relaxed.
- **landing:** `scripts/lane-deliver.mjs` reports "optional wake unavailable" and keeps the submission result (19a81800b), on mainline through merge e39becaea (#1903); `scripts/check-lane-delivery.mjs` covers it.
- **status:** landed


### L42 — A maintained PR head is not the original payload identity
- **date:** 2026-10-31
- **lane:** mac
- **incident:** Exact PR-head equality permanently held a mail attempt after a lawful behind-branch refresh, even when the original commit and payload reached canonical.
- **evidence:** Real Git refresh/merge and cleanup-permission counterexamples drove frozen48 from40/8 to48/0 under network denial; original-payload changes still refuse, unknown mutations never resend.
- **landing:** `scripts/lane-deliver.mjs` `readback` proves the original commit by ancestry and its payload by blob, not by PR-head equality (9dec86ab6), on mainline through merge e39becaea (#1903); `scripts/check-lane-delivery.mjs` has the refreshed-landing cases.
- **status:** landed


### L43 — Attempt ownership follows the machine, not a disposable checkout
- **date:** 2026-10-31
- **lane:** mac
- **incident:** Cwd-relative dependency caches split one machine's pending heartbeat and escalation into separate chains when the tick switched to its linked worktree; clearing dependencies also erased the fence.
- **evidence:** Frozen cross-checkout baseline0/4 became4/0. Current61/0 under actual Mac network denial covers shared paths, real distinct-TMPDIR locking, parent-terminal completeness, damaged-store refusal and inherited Git environment binding.
- **landing:** `scripts/lib/lane-attempt-store.mjs` is the one per-machine store that `scripts/mac/lane-tick.sh`, `scripts/mac/build-tick.sh` and `scripts/mac/install-launchd.sh` all use (82aa20ff1), on mainline through merge e39becaea (#1903).
- **status:** landed


### L44 — A pinned reader includes its imports and remains a library
- **date:** 2026-10-31
- **lane:** mac
- **incident:** Adding a store import to the objective module broke the build tick's standalone pinned reader, first through an incomplete file list and then a CLI guard that treated a node-e label as a filename.
- **evidence:** Actual full failure and import RED retained; corrected current62 delivery controls pass under network denial, all265 staged checks pass in the supported process-inspection environment, with unchanged assertions. Unsupported sandbox CI-cleanup failures and exact own kernel-exit cleanup remain separate evidence.
- **landing:** `scripts/mac/build-tick.sh` copies the reader with its imports, `scripts/lib/lane-attempt-store.mjs` included (11f448d6f), on mainline through merge e39becaea (#1903); the `scripts/mac/build-tick-stages.mjs` self-test covers it.
- **status:** landed


### L45 — Notification clearance is a new episode, never a task retry
- **date:** 2026-10-31
- **lane:** mac
- **incident:** A permanent per-cause fence correctly held unknown notifications but also suppressed a recurrence after the original hand was landed and resolved.
- **evidence:** Frozen5/3 RED became8/0; current74/0 under actual network denial includes real Git original-merge/current-clearance binding, distinct successor IDs, wrong-ID refusal and no publication during readback. Existing staged265/265 assertions remain unchanged.
- **landing:** `scripts/mac/build-tick.sh` starts a new notification episode only after `readback --resolved-hand` names the canonical resolved hand (4c6fb98f1), on mainline through merge e39becaea (#1903); `scripts/check-lane-repair-callers.mjs` case CW10 covers the refusal.
- **status:** landed


### L46 — An available kernel guard is not permission to replay an unfinished tick
- **date:** 2026-10-31
- **lane:** mac
- **incident:** A second linked-checkout tick could steal the directory between mkdir and PID publication; the original EXIT trap could then remove another holder. PID absence also erased unresolved ownership.
- **evidence:** Independent disposable source acceptance first failed11 of12 cases, then passed12/12 with actual Mac network denial and positively awaited original children. The portable delivery checker passed84/84, zero skips, preserving all original assertion expressions. Its first77/7 result remains failed: command-string Bash fixture launches were corrected to actual script files matching production; the runtime parent-identity check was retained.
- **landing:** `scripts/lib/lane-attempt-store.mjs` and `scripts/mac/lane-tick.sh` hold the FD8 guard and ownership records (ee84f3bf5), on mainline through merge e39becaea (#1903). Later self-recovery replaced one part: the next guard holder records an interrupted OPEN tick as ABANDONED instead of holding the slot (fe1081ab1).
- **status:** landed


### L47 — A fixture must execute the startup contract it claims to protect
- **date:** 2026-10-31
- **lane:** mac
- **incident:** The linked-checkout heartbeat fixture recomputed RECORD_DIR, so a production regression back to dependency-cache state escaped. A separate staged check still demanded the removed PID-deleting trap and failed the new descriptor-guard source.
- **evidence:** Actual startup mutation controls: the old fixture passed2/2 on the bad assignment; the corrected fixture failed2/2 on that same mutant and passed2/2 on actual source. Current network-denied delivery84/84 and supported staged267/267 pass. The original full264/265 failure and separate reproducing diagnostic remain failed; runtime guard and independent12 source acceptance bytes are unchanged.
- **landing:** `scripts/check-lane-delivery.mjs` and the `scripts/mac/build-tick-stages.mjs` self-test run the real startup assignment and finalization, nonzero status included (d5835065d), on mainline through merge e39becaea (#1903).
- **status:** landed


### L48 — A publication receipt outranks an exit-code shortcut
- **date:** 2026-10-31
- **lane:** mac
- **incident:** An old loaded Bash producer could acquire new publication JS without its new receipt contract. Separately, a refused push returned1 after persisting its receipt, while the tick treated every1/2 as prepublication. Pending PRs also lacked a bounded repair handoff.
- **evidence:** Actual network-denied45/45 private,12/12 independent guard and96/96 portable controls, zero failures/errors/skips. The frozen receipt-boundary RED reproduced6 failures in12 cases using real disposable local Git. Original assertions and all failed histories are preserved.
- **landing:** `scripts/lane-deliver.mjs` refuses a Mac caller without `--receipt` before any Git access, and `scripts/mac/lane-tick.sh` reads the receipt before it classifies exit 1 or 2 (7d749f20c), on mainline through merge e39becaea (#1903).
- **status:** landed


### L49 — Preservation snapshots must refuse missing original evidence
- **date:** 2026-10-31
- **lane:** mac
- **incident:** A new preservation test enumerated original records without requiring its five expected records; the unchanged walker gate caught the missing floor during full preflight.
- **evidence:** Frozen filesystem RED2/3 became GREEN3/3; delivery96/96 and unchanged walker16/16 pass. The01fc full489.746s failure remains failed. Runtime and previous assertions are byte-identical.
- **landing:** `scripts/check-lane-delivery.mjs` throws "snapshot omitted original heartbeat evidence" when fewer than five records exist (fef6c9379), on mainline through merge e39becaea (#1903).
- **status:** landed


### L50 — Snapshot a checked file through its opened object
- **date:** 2026-10-31
- **lane:** mac
- **incident:** CodeQL identified the fixture snapshot's separate lstat/path-read operations. Controlled path replacement could make the snapshot associate original metadata with different bytes.
- **evidence:** Real filesystem RED2/5 became GREEN5/5; delivery96/96 passes with prior assertions and runtime bytes preserved.
- **landing:** `scripts/check-lane-delivery.mjs` opens each snapshot file with `O_NOFOLLOW` and `O_NONBLOCK` and reads through that descriptor (111922614), on mainline through merge e39becaea (#1903); `scripts/check-lane-lease-tree.mjs` covers it.
- **status:** landed


### L51 — Bind refusal repair to the original push, not its error text alone
- **date:** 2026-10-31
- **lane:** mac
- **incident:** A rejected push left no exact durable child terminal, so subsequent readback could not distinguish a known refusal from an unknown publication attempt or request bounded repair.
- **evidence:** Frozen RED8/31 became GREEN31/31; unchanged delivery96/96 passes with zero failures/errors/skips. Raw Git bytes are retained before interpretation and independently bound to the original source, receipt, target and exact ref observation.
- **landing:** `scripts/lane-deliver.mjs` (`originalPushRefusal`) binds a refusal to the original push capture and an exact ref readback (6e23eb7f1), on mainline through merge e39becaea (#1903); `scripts/check-lane-push.mjs` covers it.
- **status:** landed


### L52 - Bind repair reporting to original evidence and the current owner
- **date:** 2026-11-01
- **lane:** mac
- **incident:** Failed producer reporting and repeated pending reads could retain redundant work or treat unrelated repair evidence as permission to publish again.
- **evidence:** Focused160 checks plus35 strict-refusal/full-heartbeat controls passed in separate source-bound cohorts, zero failures/skips. The earlier191 cohort remains failed in its27/4 refusal portion.
- **landing:** `scripts/lib/lane-repair.mjs` sends one owner-bound notice and drains in bounded rounds, and `scripts/lane-deliver.mjs` keeps the 120-minute read cadence, on mainline through merge e39becaea (#1903); `scripts/check-lane-repair.mjs`, `scripts/check-lane-repair-bounds.mjs` and `scripts/check-lane-readback.mjs` cover them.
- **status:** landed


### L53 - Test the current repair recipient and public location
- **date:** 2026-11-01
- **lane:** mac
- **incident:** Full preflight on feef1add failed the staged Mac worker self-test264/267: three expectations still named the old Mac recipient or private-log location after the source deliberately routed repair to Cloud and identified its public script.
- **evidence:** A focused diagnostic reproduced exactly those three failures. Updating only the expected recipient/location values and the fallback case name produced self-test267/267. All home/token redaction, four-field privacy, private-log preservation and submission assertions remain. The failed full run stays failed; breadth did not start.
- **landing:** the `scripts/mac/build-tick-stages.mjs` self-test expects the cloud lane as recipient and the public script as location (2f64a655f), on mainline through merge e39becaea (#1903).
- **status:** landed


### L54 - Bind intermediate source checkpoints and inventory figures to actual bytes
- **date:** 2026-11-01
- **lane:** mac
- **incident:** The preflight inventory still described 970 lines while its exact source contains 977; earlier failed full runs remain failed.
- **evidence:** Actual source SHA256 a41a3859eacdf884e5b9774ed001c5b889ab1464940cf0c7a62414500766ce87 contains 977 newline-counted lines. Inspected protected ancestor 1691751207779b1a97af0a906c88bc3ff6d0ad57 was ordinarily integrated from 2f64a655fb92a77661aabbe819664ec8076ad93d as intermediate merge 39acc9396483820120eb451cd12407165700e090. Observed live 3d2829778952625cc79d13c369769c989f38cbc0 is newer unreviewed source; only the vetted ancestor was merged.
- **landing:** recorded only — a checkpoint of one figure (977 lines) that later measurements replaced; `scripts/check-doc-line-counts.mjs` runs in preflight and refuses the next drift.
- **status:** landed


### L55 — Separate vetted-source integration and derived views from final qualification
- **date:** 2026-11-01
- **lane:** mac
- **incident:** Protected canonical source advanced again while the owned checkpoint preserved the earlier inspected ancestor and exact inventory correction.
- **evidence:** Vetted JWT/JWKS source 3d2829778952625cc79d13c369769c989f38cbc0 was integrated as d0427b5bea88cb31d4a33f87d63aeb6e23155770; later observed 5886f1e62441bbc272207dc541c9b89407d3e78a is still explicitly unreviewed. Preflight source SHA256 a41a3859eacdf884e5b9774ed001c5b889ab1464940cf0c7a62414500766ce87 and its977-line figure remain unchanged.
- **landing:** recorded only — a checkpoint of an intermediate merge (d0427b5be); the branch it belonged to is on mainline through merge e39becaea (#1903).
- **status:** landed


### L56 — Reanchor exact evidence after source wiring without weakening the inventory
- **date:** 2026-11-01
- **lane:** mac
- **incident:** The retained D003 full stopped because the README evidence still cited preflight591 although its literal target moved; breadth never started.
- **evidence:** The sole normal writer derives the unique current literal after source integration/owned generators. Every other parsed inventory field and row stays identical; the ratchet remains byte-exact, with no ceiling, floor or window waiver. Vetted source 5886f1e62441bbc272207dc541c9b89407d3e78a is an other-lane delivery.
- **landing:** recorded only — a one-time re-anchor (215cc7652); `scripts/gen-claim-inventory-md.mjs` and `scripts/check-claim-inventory-anchors.mjs` run in preflight and refuse the next moved citation.
- **status:** landed


### L57 — Preserve runtime redaction controls with explicit synthetic marker construction
- **date:** 2026-11-01
- **lane:** mac
- **incident:** The retained215cc full stopped at publication-boundary because two source lines in a malformed-payload negative fixture carried a literal synthetic credential-shaped marker. No actual credential or public source push was involved.
- **evidence:** Two fixture lines now use the existing safety-check runtime-concatenation convention. A closed literal check preserved every input and forbidden value; all18 repair cases and the unchanged publication-boundary gate passed with actual network denial. Production and publication-policy bytes remained unchanged.
- **landing:** `scripts/check-lane-repair.mjs` builds its synthetic token by concatenation at runtime (ed3907533), on mainline through merge e39becaea (#1903); `scripts/check-publication-boundary.mjs` runs in preflight.
- **status:** landed


### L58 — Use the shared isolated Git launcher in disposable repair fixtures
- **date:** 2026-11-01
- **lane:** mac
- **incident:** The retaineded390 full stopped at the unchanged scratch-repository hygiene gate: three new repair fixtures used a bespoke Git launcher instead of the shared helper.
- **evidence:** Each fixture now imports and calls scratchGit for its disposable local Git operations. All original assertion lines and cases are preserved; the current18 repair,12 caller and9 bounded-drain cases and unchanged hygiene gate passed with real network denial. Production and gate source bytes remained unchanged.
- **landing:** `scripts/check-lane-repair.mjs`, `scripts/check-lane-repair-callers.mjs` and `scripts/check-lane-repair-bounds.mjs` use `scratchGit` (88d821643), on mainline through merge e39becaea (#1903); `scripts/check-scratch-git-hygiene.mjs` enforces it.
- **status:** landed


### L59 — Expose the actual regression runner bindings as controls
- **date:** 2026-11-01
- **lane:** mac
- **incident:** The retained88d821 full stopped at the unchanged gate-registration self-test: seven new checks did not name their existing execution controls on a code line.
- **evidence:** Only imported local runner names and their bound call identifiers changed. All arguments, targets,177 assertion lines and99 cases remain exact; the current99 controls and unchanged159-case gate self-test passed with real network denial. Registration remains the documented control-only visibility floor, not new self-test coverage. Production, Python targets, gate source and thresholds stayed unchanged.
- **landing:** the lane checks bind their runner as `controls`, for example `scripts/check-lane-push.mjs` (4a4158e0c), on mainline through merge e39becaea (#1903); `scripts/check-gate-self-tests-run.mjs` enforces the registration.
- **status:** landed


### L60 — Reuse the shared Git environment policy in repair fixtures
- **date:** 2026-11-01
- **lane:** mac
- **incident:** The retained4a4158e full stopped at the unchanged walker self-test. Its proximity heuristic classified three duplicated Git-environment-key arrays beside readdirSync as filesystem roots.
- **evidence:** The fixtures now use the existing scratchGitEnv function instead of duplicating its16-key policy. Final fixture environment values, executable lookup PATH,177 assertions and all39 cases are preserved. Actual39 controls,16 walker self-tests, the regular walker and scratch-hygiene gates and closed environment-equivalence vectors passed under real network denial. No copy walk, floor, threshold, waiver, PENDING entry or idle-empty rule changed.
- **landing:** the three lane-repair checks use `scratchGitEnv` from `scripts/lib/scratch-git.mjs` (06c80db78), on mainline through merge e39becaea (#1903); `scripts/check-walker-floors.mjs` runs in preflight.
- **status:** landed


### L61 — A new self-test that builds a scratch Git repo must use the shared helper
- **date:** 2026-11-18
- **lane:** cloud
- **incident:** Preflight run 3 on the uncommitted shared regression runner exited 1 at "Scratch-repo self-tests spawn git through one hermetic helper", because the new self-test spawned git directly.
- **evidence:** preflight3.log ends with "Preflight FAILED at: Scratch-repo self-tests spawn git through one hermetic helper. Fix before pushing." and "exit 1". The self-test now builds its disposable repositories through the shared scratchGit helper, and the runner's own git calls scrub the repository-location variables. Preflight run 4 on that source ended with "Preflight PASSED — everything it runs is green." and "exit 0". Neither the gate nor its pending list changed.
- **landing:** `scripts/check-local-build-regressions.mjs` builds its scratch repositories through `scratchGit`, on mainline through merge 4506e3730 (#2326); `scripts/check-scratch-git-hygiene.mjs` enforces it.
- **status:** landed


### L62 — Bind publisher preparation to the original task scope
- **date:** 2026-11-18
- **lane:** mac
- **incident:** #2317 reached review, but initial publisher preparation added executable code, CI wiring and global journals beyond the original code/test scope. Genuine source privacy rejected the preparation before any push.
- **evidence:** #439 comment 6971551694 records the refusal; #2326 and canonical merge 4506e3730144dfe792714bc570a9191786369084 record the shared regression runner that replaces those per-job additions.
- **landing:** `scripts/check-local-build-regressions.mjs` replaces the per-job wiring (4506e3730, #2326). Later automatic brain builds merged with only task files changed: bcaf9e2e6, fe734fc21, f9b8379ed, 167334bb5 and 92bd2511a.
- **status:** landed


### L63 — Apply landing checks to their actual branch and path scope
- **date:** 2026-11-24
- **lane:** cloud
- **incident:** the own non-native PR #2624 was held for hosted Mac jobs by applying the automatic Mac landing aggregate rule outside its documented scope.
- **evidence:** `.claude/skills/landing-under-dr-037/SKILL.md` gives the five conditions and limits extra native-client checks to native paths; `docs/LANE_COORDINATION.md` limits that aggregate step to `mac/brain-build-*`. The actual 55 changed paths had zero native paths. Current gating 138138363477 passed and all 15 discussions were resolved.
- **landing:** recorded only — apply those existing scopes before adding a delivery wait; #2624 merged as 0d608ac52a728f0128d815d8d288675ee0d9adbe after the actual five conditions and fresh OPEN hold were verified. No required status or test result was bypassed.
- **status:** landed

### L64 — A branch-only fetch can leave the local tracking ref stale
- **date:** 2026-11-24
- **lane:** cloud
- **incident:** a post-merge branch-only fetch populated FETCH_HEAD while origin/SignalGrid_Alpha still resolved to the older 4d50e6f6 tracking value. The authoritative remote reads used for Q17 and landing were separate and current.
- **evidence:** after #2624 merged, primary remote read returned 0d608ac52a728f0128d815d8d288675ee0d9adbe; the tracking ref still returned 4d50e6f6615743fdf7c68c78e9d0af693c409e3b. A normal explicit refs/heads/SignalGrid_Alpha:refs/remotes/origin/SignalGrid_Alpha fetch exited 0 and synchronized it to the actual remote.
- **landing:** recorded only — verify the tracking ref separately after a branch-only fetch, or use the explicit normal tracking refspec before relying on that name. Source and qualified branch 7c19399f remained unchanged; no original outcome was reclassified.
- **status:** landed

## 2026-12-16 — what landed and what failed

### L65 — Clear a generated-file mainline red with the repo's own generator, in its own MR
- **date:** 2026-12-16
- **lane:** both
- **dept:** engineering
- **incident:** Mainline preflight went red at c91bd17b on two generated files (proof:sim-requests read a stale `docs/STATUS.md`; the Org roster gate read a stale devex agent profile). The fix first rode inside the owner-gated !273, so mainline stayed red while !273 waited.
- **evidence:** [!274](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/274) split the two regenerated files out of !273 (`check-proof-figures.mjs` exit 1 → 0, `check-org-roster.mjs` exit 1 → 0) and merged as b2698c0f41; [!276](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/276) did the same from the Mac lane with `scripts/status-summary.mjs --write`.
- **landing:** rule for every stream — regenerate with the generator (`scripts/status-summary.mjs`, `scripts/gen-github-agent-profiles.mjs`), never by hand, and ship a mainline-red fix as its own small MR, not inside a gated feature MR; landed in b2698c0f41.
- **status:** landed

### L66 — A platform-toolchain change must carry its paired test and licence-registry update
- **date:** 2026-12-16
- **lane:** both
- **dept:** engineering
- **incident:** !269 kept the linux-arm64 gnu build tools but left the #301 test expecting them stripped and the licence registry without their entries. That caused two separate mainline reds in a row: the regression suite, then CycloneDX SBOM sync.
- **evidence:** [!275](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/275) fixed the test (3/3; re-adding the esbuild override fails it), merge 3d98884f37. [!283](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/283) added 4 registry entries and the 24 resulting basis lines, so darwin regeneration reproduces the committed SBOM byte for byte, merge 82c43bbd5b.
- **landing:** `scripts/data/third-party-licences.json` holds the entries; rule — any change to which platform packages ship updates the platform test and the registry, then regenerates the SBOM in the same MR (82c43bbd5b).
- **status:** landed

### L67 — When a limit is raised, derive its over-limit probe from the constant
- **date:** 2026-12-16
- **lane:** cloud
- **dept:** engineering
- **incident:** Raising the publisher privacy clearance TTL from 1 h to 6 h (#271) would have quietly broken the overlong self-probe: its fixed +2 h grant is valid under a 6 h limit, so the probe would stop proving that an over-limit clearance is refused.
- **evidence:** [!289](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/289): `scripts/mac/brain-proposal-pr.mjs:92` sets `MAX_PRIVACY_TTL_MS` to 6 h; the probe at `scripts/mac/brain-proposal-pr.mjs:1895` now grants `MAX_PRIVACY_TTL_MS + 3600000`; self-test 471/471. Merge 59e12affa4.
- **landing:** `scripts/mac/brain-proposal-pr.mjs` probe is relative to the constant; rule — a negative probe for a bound is always written as bound + margin, never as a literal (59e12affa4).
- **status:** landed

### L68 — Run the reviewed-tooling check before routing a scripts/ change to the owner
- **date:** 2026-12-16
- **lane:** cloud
- **dept:** operations
- **incident:** About a third of the open queue on 2026-12-14 waited on the owner only because it touched `scripts/` (!210, !249 and the issues the workers skipped).
- **evidence:** [!268](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/268) proposed DR-076 and [!282](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/282) built `scripts/check-reviewed-tooling.mjs` (self-test 19/19, registered in preflight and CI): it prints `reviewed-tooling: eligible` or the exact reasons not, and fails closed on an empty diff. Merge e7bfc2e1dd.
- **landing:** DR-076 and `scripts/check-reviewed-tooling.mjs`; rule — a stream that touches `scripts/` runs `node scripts/check-reviewed-tooling.mjs --base SignalGrid_Alpha --head HEAD` and puts the verdict in its MR, so an eligible change goes to Second's queue instead of the owner.
- **status:** landed

### L69 — A red cloud MR gets two fix attempts per head, then escalates
- **date:** 2026-12-16
- **lane:** cloud
- **dept:** operations
- **incident:** Red cloud-lane MRs had no retry budget: a run could retry the same failure without limit or leave it with no escalation.
- **evidence:** [!273](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/273): `scripts/lib/commander-core.mjs:297` sets `SELF_HEAL_MAX = 2`; `scripts/lib/commander-core.mjs:309` escalates when the attempt history is unreadable ("unknown never buys a retry"); tests 20/20, and a planted third try fails 1. Merge d5e55730a5.
- **landing:** `docs/agent/SELF_HEAL.md` is the procedure; rule — post `Self-heal attempt N/2 on <sha>` before each fix, and stop at 2 (d5e55730a5).
- **status:** landed

### L70 — One issue, one open MR: check before opening a mainline-red fix
- **date:** 2026-12-16
- **lane:** both
- **dept:** operations
- **incident:** Two lanes opened fixes for the same SBOM red (#376): !280 and !283. !283 landed; !280 is now left in conflict and needs closing by its lane.
- **evidence:** [!280](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/280) "CI fix: record four linux-arm64-gnu licences … (#376)" shows conflict; [!283](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/283) merged as 82c43bbd5b with the same fix.
- **landing:** the board script of that time (commander-core `workStreams`, !279, merge 1d3488ccbb; removed 2026-12-29, ticket #1456) treated an open MR naming an issue as taken; rule — before opening a fix MR for a mainline red, search open MRs for the issue number and review that one instead.
- **status:** landed

## 2026-12-17 — what landed and what failed

### L71 — Render every API count through formatCount, never a bare toLocaleString
- **date:** 2026-12-17
- **lane:** cloud
- **dept:** product
- **incident:** Three console pages crashed the same way in one day: a count missing from the API response reached `.toLocaleString()` and threw (#370 dashboard integrations, #403 fleet, #406 desktop decisions total).
- **evidence:** [!277](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/277) (`artifacts/signalgrid-app/src/pages/Dashboard.tsx:194`), [!305](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/305) (`artifacts/signalgrid-app/src/pages/Fleet.tsx:60`) and [!309](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/309) (`artifacts/signalgrid-desktop/src/pages/Decisions.tsx:109`) all switched to `formatCount` (`artifacts/signalgrid-app/src/lib/format.ts:63`, `artifacts/signalgrid-desktop/src/lib/count.ts:11`), which renders a dash for a missing value. The same unguarded call is still at `artifacts/signalgrid-desktop/src/pages/Dashboard.tsx:23`, `:39` and `artifacts/signalgrid-desktop/src/components/DesktopLayout.tsx:222`.
- **landing:** rule for every UI stream — format a count from the API with `formatCount`, and fix the remaining sites in the same class rather than one page per issue; landed in d00d60858d, 88d41ed4a5 and 7a7eac731d.
- **status:** landed

### L72 — Every pg Pool gets an 'error' listener that logs only the SQLSTATE
- **date:** 2026-12-17
- **lane:** cloud
- **dept:** engineering
- **incident:** The audit, decision and session stores created a `pg.Pool` with no `error` listener, so an idle client disconnect became an uncaught exception that could take the api-server down (#385, #386, #387).
- **evidence:** [!288](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/288): `lib/audit/src/backend.ts:154`, `lib/persistence/src/decision-store.ts:101` and `lib/persistence/src/session-store.ts:207` attach `pool.on("error")` and log a code that matches `/^[0-9A-Z]{5}$/` or `unknown`, never the message, which can carry private values. The fake pool in `artifacts/api-server/test/fixtures/fake-pg/fake-pg.mjs` became an EventEmitter so tests exercise the listener.
- **landing:** rule — any new Pool or long-lived client attaches an error listener in its constructor and logs a bounded code only; landed in 51b87f9c6c.
- **status:** landed

### L73 — A destructive reset must stop on any unreadable Git read, and a reviewer's open finding blocks the merge
- **date:** 2026-12-17
- **lane:** both
- **dept:** operations
- **incident:** The first head of !294 (47e5a954) piped `git status` through `wc`/`tr`, so a failed read counted as zero changed files and the forced checkout and clean still ran. Three independent reviews caught it before merge. !294 then merged at e0dc5f5a, the same head the cloud review marked "changes requested". Its finding is still open: `add -A` runs under the dead run's `.gitignore`, then `clean -fdq` runs under mainline's, so a newly ignored file is neither saved nor kept.
- **evidence:** [!294](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/294): `scripts/mac/build-tick.sh:528` now refuses on an unreadable status, `:446` on an unreadable HEAD, and `:476` writes `refs/salvage/<stamp>` create-only. The open gap is `scripts/mac/build-tick.sh:468` (salvage `add -A`) against `:550` (`clean -fdq`).
- **landing:** pending — the clean-gap fix belongs in `scripts/mac/build-tick.sh` (compare `clean -n -d` with the salvage tree and hold on any difference); the fail-closed reads are in e2a8a4fab6. Rule now: read a Git value into a variable and check its exit before you count it (never `| wc`), and never queue an MR whose exact head has an unanswered "changes requested" verdict.
- **status:** pending

### L74 — A "tool is missing" fixture's PATH holds no system directory
- **date:** 2026-12-17
- **lane:** cloud
- **dept:** engineering
- **incident:** The lane-delivery no-gh fixture put `/usr/bin:/bin` on PATH. Hosted runners install gh at `/usr/bin/gh`, and with usrmerge `/bin` reaches it too, so the "gh is missing" case found gh (#415).
- **evidence:** [!316](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/316): `scripts/check-lane-delivery.mjs:41` builds a private `tools` directory that links only node, git and sh, and the no-gh PATH is `${bin}:${tools}`.
- **landing:** rule — a fixture that simulates an absent binary links in exactly the binaries it needs and puts no `/usr/bin`, `/bin` or other system directory on PATH; landed in dbfc38a16a.
- **status:** landed

### L75 — When copy makes a claim the purpose forbids, register it as known-false
- **date:** 2026-12-17
- **lane:** cloud
- **dept:** marketing
- **incident:** The battlecard told sellers to anchor every conversation on a claimed moat, but `docs/PURPOSE.md` forbids claiming a moat before deployment creates one, and the #341 brief found one of the three pillars already marketed by a competitor.
- **evidence:** [!292](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/292) rewrote `docs/research/COMPETITIVE_BATTLECARD.md:28` as "Three hypotheses to test (none verified unique)"; [!302](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/302) added `signalgrid-has-a-moat` at `docs/agent/FALSE_CLAIMS.json:364`, whose denials make `scripts/check-known-false-claims.mjs` fail if the wording returns.
- **landing:** rule for marketing and brand streams — a differentiator is written as a hypothesis to test, and a refuted claim is added to `docs/agent/FALSE_CLAIMS.json` in the same stream so it cannot come back; landed in b67a5d65c2 and f6d5e9f6b9.
- **status:** landed

### L76 — A failure message names the first error line, not the last line of stderr
- **date:** 2026-12-17
- **lane:** cloud
- **dept:** engineering
- **incident:** When the simulator scenarios failed to start, the readiness gate reported only "Node.js v22…": Node prints its version banner last, and the gate took the last stderr line (#416, the same symptom as L25).
- **evidence:** [!317](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/317): `scripts/check-readiness-figure.mjs:260` `scenarioFailureReason` skips the banner, stack frames and caret lines, takes the first error line and adds "run pnpm install" for a missing tsx; its self-test plants the banner-last case.
- **landing:** rule — any gate that reports a child process's failure takes the first error line from its stderr and names the fix when it is known; landed in 31293a0ad0.
- **status:** landed

## 2026-12-18 — what landed and what failed

### L77 — A watcher's verdict has three states, and "inconclusive" never overwrites the last real one
- **date:** 2026-12-18
- **lane:** both
- **dept:** operations
- **incident:** preflight-watch treated any non-zero exit as red. On a starved Mac, preflight's own exit 3 ("not passed, nothing failed") made the board read "RED at None". Fixing that exposed two more gaps in the same day: an inconclusive run then erased the remembered red, and a green run with no remembered verdict skipped the check for an incident issue that was still open (#302).
- **evidence:** [!323](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/323) `scripts/second-ops/preflight_watch/preflight_watch.py:90` (`INCONCLUSIVE_EXITS = (3, 124)`) and `:93` (`verdict` returns True, False or None, and a red always names a step or the bare exit code); [!334](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/334) `:148` (`conclusive` carries the last real verdict through inconclusive runs); [!340](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/340) `:161` (with no remembered verdict, a green run still looks for an open incident and closes it).
- **landing:** rule for every monitor, gate wrapper and board reader — model the result as pass / fail / inconclusive; report only on a change between real verdicts; an inconclusive run keeps the previous real verdict; a red names its cause; and "no memory" means look, not assume green. Landed in fc4b4b3dc, baa325b00 and d2b426a96.
- **status:** landed

### L78 — A parser of issue structure is tested on label lines copied from real issues, and every reader shares it
- **date:** 2026-12-18
- **lane:** cloud
- **dept:** engineering
- **incident:** The open-issue router only read a bare `## Declared paths` heading. The departments write `**Declared paths (2)**:`, `## Declared paths (max 2)` and `**Declared paths (2).**`, so their proposals were reported as declaring nothing and were never routed (#457).
- **evidence:** [!336](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/336) `scripts/route-open-issues.mjs:25` (`LABEL_LINE`: heading or bold, optional count and punctuation, and a sentence that only mentions the words is not a label) and `:39` (`declaredPaths`), and its self-test copies the label lines verbatim from #401, #409, #419, #426, #430, #438 and #449. The same strict heading regex is still in `scripts/second-ops/review_tick/review_tick.py:83` and `scripts/second-ops/duty_watch.py:142`, and brain admission is tracked on #458.
- **landing:** pending — the remaining readers need the same grammar. Rule now: when a script reads a section that people or agents write by hand, its self-test uses label lines copied from at least three real issues, and one grammar serves every reader (port `LABEL_LINE` to the remaining readers rather than fixing one script per issue). The router landed in 312a9d095.
- **status:** pending

### L79 — Catch a missing `Closes #N` before the merge, not after
- **date:** 2026-12-18
- **lane:** cloud
- **dept:** engineering
- **incident:** MRs whose branch named issue N but whose description said only "(#N)" merged and left N open, so lanes picked the finished work up again. The commander only noticed after the merge (#436).
- **evidence:** [!324](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/324) `scripts/lib/commander-core.mjs:159`: every open MR whose branch names issue N and whose description lacks `close[sd]`/`fix(e[sd])`/`resolve[sd]` `#N` goes back to its lane as `closes-missing`, and a missing or non-string description counts as missing.
- **landing:** rule for every build lane — the MR description carries a `Closes #N` line for the issue it builds, checked while the MR is open. Landed in 1e2542c71.
- **status:** landed

### L80 — Type a collected value at the collector boundary, and map only the exact forms you know
- **date:** 2026-12-18
- **lane:** cloud
- **dept:** product
- **incident:** `defaults read` prints booleans as "1" or "0". The MCP update-settings collector passed the raw string, `compute_verdict` trusts only a real boolean, and so a Mac with automatic updates on read "updates unknown" (#443).
- **evidence:** [!331](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/331) `native/macos/signalgrid-mcp/src/signalgrid_mcp/tools/software.py:55` (`_pref_bool` maps exactly "1" to True and "0" to False, and anything else to None) and `:72` (`_SU_BOOL_KEYS`), with parser tests in `native/macos/signalgrid-mcp/tests/test_parsers.py`.
- **landing:** rule for every collector or connector — convert to the type the posture contract declares where the value is read; any form you do not recognise becomes unknown, never a guess. Landed in e112a96ef.
- **status:** landed

### L81 — Compare a path from a child process with the realpath of the target
- **date:** 2026-12-18
- **lane:** mac
- **dept:** engineering
- **incident:** On macOS, `/var` and the tmp directories are symlinks into `/private`. The regression runner compared TAP failure locations with the unresolved target path, so a failed case on the Mac never matched and the report lost its file:line (#428).
- **evidence:** [!322](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/322) `scripts/check-local-build-regressions.mjs:418` resolves the target with `realpathSync` (falling back to the plain path if that fails) before it matches the TAP locations.
- **landing:** rule — any comparison between a path you built and a path a tool reported resolves both with realpath first; a test that passes only on Linux tmp paths is not proof for the Mac. Landed in c50674d2a.
- **status:** landed

## 2026-12-19 — what landed and what failed

### L82 — Open a signal file non-blocking and check its type on the same descriptor
- **date:** 2026-12-19
- **lane:** mac
- **dept:** engineering
- **incident:** The build tick read `hand.txt` with a blocking open. A FIFO left at that path made `handFrom` wait forever, so the whole tick hung until it was killed (#452).
- **evidence:** [!335](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/335) `scripts/mac/build-tick-stages.mjs:626` opens with `O_NONBLOCK`, and `:629` returns "unreadable" (which stops the tick) when `fstatSync(fd).isFile()` is false. Its test `scripts/mac/local-brain/test/descriptor-reads.test.mjs:115` is killed at the 20 s timeout against the old `handFrom` and passes on the fix. The cloud review passed the head with preflight 0 and verify:breadth 0.
- **landing:** rule for every script that reads a stop, hand or marker file — open it non-blocking, check that it is a regular file on the same descriptor (never `stat` the path and then open it), and treat anything else as a stop signal you cannot read, so the script stops instead of going on. Landed in e81422556.
- **status:** landed

### L83 — Read the live brain DB through a query_only connection, never `immutable=1`
- **date:** 2026-12-19
- **lane:** mac
- **dept:** engineering
- **incident:** The brain job table runs in WAL mode. `immutable=1` makes SQLite ignore the WAL, so a reader sees only the rows that were checkpointed. Second ran !345's `gap_watch` on the merge result: with 4 committed rows it saw 1 and reported "no gaps", exit 0. The newest failures are the ones a reader like this misses. Second held !345 (changes requested). The same fix was made on 2026-12-13 for #305 in one reader only.
- **evidence:** [!345](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/345) (`scripts/second-ops/gap_watch/gap_watch.py:201` on its branch) is held. The pattern that works is `scripts/second-ops/duty_watch.py:21` (`brain_db`): a normal connection with `pragma query_only=1`, whose docstring records that plain `mode=ro` cannot open the DB without `-shm`. Mainline still opens the DB with `immutable=1` at `scripts/second-ops/review_tick/review_tick.py:37` and `scripts/second-ops/brain_busy.sh:6`.
- **landing:** pending. The fix for !345 belongs on its branch, and the two mainline readers need the same change. Rule now: every reader of a live SQLite DB uses one shared helper (a normal connection plus `query_only`) and a test with a live WAL writer. When one reader is fixed, `git grep` for the same pattern and fix every match in that stream.
- **status:** pending

### L84 — An offload MR quotes its issue's requested change and acceptance criteria word for word
- **date:** 2026-12-19
- **lane:** cloud
- **dept:** operations
- **incident:** The unattended review tick held both brand offloads, !352 (#488) and !355 (#493), for the same reason: the MR carried only the builder's own summary and gate report. The reviewer could not check that the diff did what the issue asked and nothing more. Both MRs then waited for a session to review them by hand before they could merge.
- **evidence:** [!352](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/352) was held at 03:27Z and Second merged it at 03:47Z. [!355](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/355) was held at 11:24Z and Second merged it at 11:30Z. Both hold notes said the same thing: supply the issue text with its acceptance criteria. [!354](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/354) declared its two files and added a test, and Second reviewed it cleanly.
- **landing:** recorded only — no gate checks this yet. Rule for every offload and build lane: the MR description quotes the issue's "requested change" and "acceptance criteria" sections verbatim, maps each criterion to the file:line or check that meets it, and adds a test or check script for any criterion that can be executed. A claim backed only by the author's own reported run does not count as evidence.
- **status:** landed

### L85 — Compute every contrast figure in a brand asset, including the non-text pairs, and recompute them all in review
- **date:** 2026-12-19
- **lane:** cloud
- **dept:** brand
- **incident:** !352 merged with a wrong non-text ratio. Its comment gives border `#DDD8D0` as 1.13:1 on `#F3F1EC`, but the WCAG formula the same comment cites gives 1.26:1 (1.13:1 is `#F3F1EC` against `#FFFFFF`). The unattended review tick caught it. The session review then recomputed only the text pairs and merged.
- **evidence:** [!352](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/352), merge 8aaf58eef: `docs/brand/one-pager-print.html:31` still says "1.13:1 / 1.42:1". Recomputed here: `#DDD8D0`/`#F3F1EC` 1.256, `#DDD8D0`/`#FFFFFF` 1.418, `#F3F1EC`/`#FFFFFF` 1.129. [!355](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/355) `docs/brand/email-signature.html:34` gives 1.42:1 on white, which is correct.
- **landing:** pending. `docs/brand/one-pager-print.html:31` needs to read 1.26:1, and brand proposal #478 (a token and AA-contrast gate) is the place to check this mechanically. Rule now: generate contrast figures with a script and paste its output, never type them by hand. A review recomputes every pair listed, including non-text pairs, before its verdict says "matches".
- **status:** pending

### L86 — A routing constraint applies if any declared path needs it
- **date:** 2026-12-19
- **lane:** both
- **dept:** engineering
- **incident:** The task router checked whether a task needed the Mac only for the chosen kind. A task whose declared paths mixed a Mac-only kind with an ordinary one could therefore lose the Mac constraint and reach a lane that cannot build it (#424). The same day, `laneOfBranch` returned "other" for every `stream/<n>-<lane>` branch, so the commander could not tell which lane owned a stream (#485).
- **evidence:** [!350](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/350): `scripts/lib/task-route.mjs:192` finds the Mac-needing kind across `[kind, ...pathKinds]`, and `privacyOnly` uses the same value. `task-route*.test.mjs` passes 12/12, merge 780334de7. [!349](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/349) uses a strict anchored regex that maps `-local-codex` to codex and `-mac`/`-mac-local` to mac, and leaves other suffixes as "other". `commander-core.test.mjs` passes 28/28, merge 9da8d7488.
- **landing:** rule for every router and classifier — compute a constraint over every input (each declared path, not only the primary kind), so adding a path can only tighten the route. Map names with anchored patterns for the exact forms you know, and leave unknown forms as "other" rather than guessing. Landed in 780334de7 and 9da8d7488.
- **status:** landed

## 2026-12-21 — what landed and what failed

### L87 — A formatter owns the unit and the absent glyph, and one sweep fixes every call site
- **date:** 2026-12-21
- **lane:** both
- **dept:** engineering
- **incident:** "Render a missing latency as a dash" landed as six separate one-page MRs in a day ([!391](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/391), [!399](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/399), [!402](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/402), [!403](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/403), [!404](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/404), [!406](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/406)). On the desktop app, `formatLatency` returns a bare number or "–" and each caller appends `ms`, so a missing latency now renders "–ms", not a dash. !406 skipped the helper and inlined its own `> 0` test.
- **evidence:** `artifacts/signalgrid-desktop/src/lib/latency.ts:17` returns no unit. Callers append one at `artifacts/signalgrid-desktop/src/pages/Handoff.tsx:143`, `pages/Decisions.tsx:103`, `pages/Dashboard.tsx:28` and `:41`, and `components/DesktopLayout.tsx:51`, which still uses its own private copy at `:242`. `artifacts/signalgrid-desktop/src/pages/Integrations.tsx:39` (!406) checks inline. By contrast, the web app's `artifacts/signalgrid-app/src/lib/format.ts:68` (!391) returns `"<n>ms"` or "-", so its callers cannot get this wrong.
- **landing:** pending. Rule for every display fix: put the unit and the absent glyph inside one exported formatter, test the rendered string (not only the number), and grep for every call site in the same MR. A pattern fixed page by page needs a check that fails on the next unconverted page; #554 is that check for the web app, and the desktop app needs the same.
- **status:** pending

### L88 — A router asks the same classifier as the gate that will judge the work
- **date:** 2026-12-21
- **lane:** mac
- **dept:** engineering
- **incident:** The open-issue router offered owner-gated work to cloud workers as `brain:offload`, and the workers' own gate then refused the diff. Each refusal spent a worker run (#462, paths from #426).
- **evidence:** [!357](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/357): `scripts/route-open-issues.mjs:69` imports `classifyDiff` from `scripts/check-owner-gated-surfaces.mjs:125` (the gate's function, not a copy), and `:73` routes an owner-reserved path to `needs-owner` and a safety-machinery path to `hands`, with no lane. Its self-tests cover both cases using #426's real paths. Merge d2c0efcfd.
- **landing:** rule for every pre-check (router, admission, triage): import the exact function that the final gate uses, so the two cannot disagree. A pre-check that keeps its own copy of the rule will drift and send lanes work they must refuse. Landed in d2c0efcfd.
- **status:** landed

### L89 — When a convention changes form, readers accept both forms until the old one is gone
- **date:** 2026-12-21
- **lane:** cloud
- **dept:** engineering
- **incident:** Re-filed issues began naming their original with a `brain:supersedes-<N>` label instead of a first body line "Supersedes #N". Admission R3 read only the body line, so it could admit work that had already been done under the original number (#597).
- **evidence:** [!401](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/401): `scripts/mac/local-brain/admission-check.mjs:189` matches only the anchored form `^brain:supersedes-([0-9]+)$`, and `:331` checks `new Set([issue.number, ...body supersedes, ...label supersedes])`, so each number is checked once. `test/admission-check.test.mjs:78` covers a label with no body line, for both GitLab string labels and `{ name }` objects. Merge 95d5a2687.
- **landing:** rule: when the writer of a convention changes, ship the reader for the new form first. Read both the old and new forms, deduplicate, and drop the old form only once nothing writes it. This extends L86's anchored-pattern rule to migrations. Landed in 95d5a2687.
- **status:** landed

### L90 — A bad-input loop must include in-domain values that must not allow, and a planned counterexample is run before "ready"
- **date:** 2026-12-21
- **lane:** cloud
- **dept:** product
- **incident:** !220 (row 17c) was called "ready to merge" at 00:09Z and the call was withdrawn at 01:22Z: the DR-061 counterexample planned on 12-12 had never been run. When it was run (#568), mutation A loosened the composition floor so that `unverified` or `misfit` could allow, and every proof still passed.
- **evidence:** [!220](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/220) executed-counterexample note at head cb23399a. The mutation, at L422 of the core policy file on that branch, swaps the floor's allow-set test for a whole-domain test. The section 23 loop in `scripts/src/signalgrid-core-proof.ts` L4895 tries only out-of-domain junk (`undefined`, `null`, `"stale"`, `42` …), never the in-domain non-allowing values. Mutation B was caught (40 failures).
- **landing:** `scripts/src/signalgrid-core-proof.ts` runs both in-domain readings against the composition floor (GitHub #2847, which replaced !220). Rule for every decision-path proof: enumerate the in-domain values that must not allow as well as junk input, and a mutation that loosens the floor must fail at least one test. A "ready" verdict on a decision-path MR quotes the executed counterexample. A plan to run one does not count.
- **status:** landed

### L91 — Take "now" from the clock, never from the largest date in the data
- **date:** 2026-12-21
- **lane:** mac
- **dept:** operations
- **incident:** `gap_watch` ([!345](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/345)) received changes requested twice. First, its regression test for the WAL reader was defined after the `__main__` block and never ran. Second, it set "now" to the latest `updated_at` across all rows, so one future or invalid date (`2099-01-01`, `2026-19-40`) made every real gap look old and the tool reported "no gaps".
- **evidence:** cloud review at a0083061: `scripts/second-ops/gap_watch/gap_watch.py:113-116` accepts any `\d{4}-\d{2}-\d{2}`, and `:213-216` takes the max. Three real failures with one 2099 completed row gave `gaps: []`. The self-heal moved `LiveWalReader` above `__main__` (`test_gap_watch.py:153`). A mutation check (putting `immutable=1` back) then made it fail, which proved that the test was live.
- **landing:** pending on !345. Rule for every watcher or scorecard: the reference time comes from the clock or an explicit argument. An out-of-range or unparsable date is unreadable, not a value. When the reference time is implausible, exit 3 (inconclusive) rather than report "no gaps". In a Python test file, every test class sits above `if __name__ == "__main__"`, and a mutation check shows it runs.
- **status:** pending

### L92 — Measure brand contrast as rendered: composite opacity, both schemes, base and head
- **date:** 2026-12-21
- **lane:** cloud
- **dept:** brand
- **incident:** The unattended review tick held [!398](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/398) (#581) because the HELD chip changed colour outside the declared `--appsoft` scope. The cloud review measured the rendered page: at `.85` opacity the old chip was 3.86:1, so the out-of-scope change was what the issue's own AA requirement needed. A hex-on-hex calculation would have missed it.
- **evidence:** !398 cloud review at 77232a5b. Headless Chromium computed the WCAG 2.x ratio of each rendered text element's colour, multiplied by its ancestors' opacity and composited over its background, through the clickable flow, in both colour schemes. The base had 16 (dark) and 27 (light) pairs below 4.5:1, and the head had none apart from the exempt logotype and a disabled button. The change was at `docs/embedded-host-app-demo.html:59`.
- **landing:** recorded only — no gate measures rendered contrast yet; brand proposal #478 is where it belongs. Rule for every retone and brand review: compute contrast on the rendered, opacity-composited colours in both schemes, at base and at head, and report both counts. A change outside the declared scope that a stated acceptance criterion requires is disclosed and judged against that criterion, not held for scope alone. This extends L85.
- **status:** landed

## 2026-12-26 — what landed and what failed

### L93 — A freshness limit must cover the interval, the landing time and the wait for the previous report
- **date:** 2026-12-26
- **lane:** mac
- **dept:** operations
- **incident:** A heartbeat turned mainline preflight red although the machine that sends it was running. Its age may be 3 h, but the send interval and the landing time together were often longer. A new one also waits until the last one is read back as merged, and a read that finds it pending was not repeated for 120 minutes.
- **evidence:** The fixed wait is `CADENCE_MS` at `scripts/lib/lane-readback.mjs:10`. A shorter send interval alone could have made one case worse, so the first repair was replaced by one that changes both.
- **landing:** pending — [PR 3014](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3014). Rule for every report with an age limit: add the send interval, the usual landing time and the longest wait for the previous report, and keep the sum under the limit. Do not raise the limit. Test "pending at the first read, merged ten minutes later", and name who re-runs a report whose check failed.
- **status:** pending

### L94 — A library fix can carry a test that needs only Node
- **date:** 2026-12-26
- **lane:** cloud
- **dept:** engineering
- **incident:** An acceptance check for a library file was thought to need an installed workspace, because plain Node cannot load files that import others without an extension. That was wrong: a short hook in the command adds the missing `.ts`.
- **evidence:** With [`registerHooks`](https://nodejs.org/docs/latest-v22.x/api/module.html#moduleregisterhooksoptions) from `node:module` and a canned `fetch` answer, one Node command loads the Jira adapter at a0565703a on Node 22.24 and reproduces a real fault: it stops at `lib/integrations/src/integrations/itsm/jira.ts:240` ("Cannot read properties of undefined (reading 'status')").
- **landing:** recorded only — the pattern is described here and no gate needs it. Rule for a library fix: when the file imports only relative files, write the acceptance check as a Node command with that hook, and show that it fails before the fix. It needs Node 22.15 or later (the linked page gives the version) and does not load `.tsx` files or packages imported by name.
- **status:** landed

### L95 — Read the whole answer of a check before acting on it
- **date:** 2026-12-26
- **lane:** both
- **dept:** engineering
- **incident:** A written instruction ran the repository's own path classifier and then dropped one category from its result before reading it. It therefore reported "allowed" for files that the final check always refuses. This is L88 again, in a written instruction instead of code.
- **evidence:** `classifyDiff` at `scripts/check-owner-gated-surfaces.mjs:125` returns every category that matches a path. An empty result means something only when nothing was removed from it.
- **landing:** recorded only — the instruction is not in this repository. Rule for every pre-check, in code or in prose: use the same function as the final check and drop nothing from its answer. When the same step fails twice for different reasons, list the reason of every past failure before trying again.
- **status:** landed

### L96 — A connector that can no longer read its source must not still say healthy
- **date:** 2026-12-26
- **lane:** cloud
- **dept:** product
- **incident:** The Intune connector takes one access token at start and never renews it. Microsoft's tokens last 60 to 90 minutes by default ([access tokens](https://learn.microsoft.com/en-us/entra/identity-platform/access-tokens)), so a live pilot would stop reading Intune after about an hour. In a test where the source began to answer 401, the refresh failed with one log line, and the product still showed the connector as live and healthy.
- **evidence:** #1088, measured at d4a2b48: `GET /v1/connectors` kept `status: healthy` while `lastSyncAt` stood still, and `/readyz` stayed 200. The token is read once at `lib/integrations/src/integrations/graph/index.ts:56`; the status is set only by a read that finished, at `lib/signalgrid-core/src/connector.ts:252`.
- **landing:** pending — #1088 (renewal) and #1105 (a check for a source that stopped syncing). Rule for every live connector: test it past the life of its credential, with a source that answers normally once and then 401. The status must change on the failed read, not only on the next good one.
- **status:** pending

### L97 — Check when every credential ends before starting a run that lasts days
- **date:** 2026-12-26
- **lane:** both
- **dept:** operations
- **incident:** A run of several days was started without checking whether every credential it needs stays valid until the end. The plan to renew one of them also missed a place that holds a copy.
- **evidence:** Found by review before anything stopped. Details are kept off this public page.
- **landing:** recorded only — credentials are handled outside this repository. Rule for every run of more than a day: before it starts, list each credential it needs, its end date and every place that holds a copy, in a private place. If one ends before the run does, plan the change inside the run. Never write the value anywhere.
- **status:** landed

### L98 — A limit on open changes must show what holds it
- **date:** 2026-12-26
- **lane:** cloud
- **dept:** operations
- **incident:** A limit on open changes stopped new work, and nothing showed that it had been reached or which changes held it. Some of those changes only waited for an answer to a small question, and an urgent fix waited behind them.
- **evidence:** The urgent fix kept one person's decision from being shown under another person's button; it landed on 2026-12-27 with [PR 3032](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3032).
- **landing:** recorded only — the limit is not set in this repository. Rule for every limit on open work: when it is reached, show it together with the changes that hold it and the questions they wait for. Answer those questions before adding work, and decide beforehand whether an urgent fix may pass the limit.
- **status:** landed

## 2026-12-27 — what landed and what failed

### L99 — Declare the test file with the page, and show that the test fails without the fix
- **date:** 2026-12-27
- **lane:** cloud
- **dept:** engineering
- **incident:** Four app fixes in one day were right, and each was held for the same reason: no committed test failed without the changed line, so it could be removed later unnoticed. The tasks declared only the page file, so the test was left out and the descriptions said so. Each needed a second head and a second review.
- **evidence:** [PR 3021](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3021), [PR 3032](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3032), [PR 3037](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3037) and [PR 3040](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3040). The repairs were small: the last test in `artifacts/signalgrid-app/src/lib/livePresets.test.ts` and in `artifacts/signalgrid-mobile-pwa/src/lib/date-time.test.ts`, one check of the badge at `artifacts/signalgrid-app/src/lib/outcomeTone.test.ts:63`, and one line removed from the list of known faults at `artifacts/signalgrid-app/src/lib/pressed-state.test.ts:17`.
- **landing:** recorded only — no gate compares a fix with its test. Rule for whoever writes a task: declare the test file beside the page, and check first whether an existing test keeps a count of known faults that the fix must lower. Rule for the builder: put the old source back, run the test, and quote the failure. "No committed test guards this" in a description is a reason to ask for the path, not a note to leave.
- **status:** landed

### L100 — A sentence copied from an approved page still has to be checked against the code
- **date:** 2026-12-27
- **lane:** cloud
- **dept:** marketing
- **incident:** The pilot scope sheet told a prospect that SignalGrid does not read personal records. With Microsoft as the source it reads every directory user's sign-in name and the users flagged as risky. The author had copied the sentence faithfully from the pilot package. The access request had a similar fault: it said that every user's risk is recorded as "unknown", but no user risk is recorded at all.
- **evidence:** [PR 3036](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3036), held twice, and [PR 3058](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3058), held once. The reads are `listUsers` and `listRiskyUsers` at `lib/integrations/src/integrations/graph/posture-connector.ts:80` and `:99`. The new page is right (`docs/company/PILOT_SCOPE_SHEET.md:58`); the source of the copy still has the old sentence at `docs/PILOT_PACKAGE.md:75`, and so does `docs/company/PILOT_CLINIC_ONE_PAGER.md:34`.
- **landing:** pending — `docs/PILOT_PACKAGE.md` and `docs/company/PILOT_CLINIC_ONE_PAGER.md` need the corrected sentence. Rule for every outward statement about what is read, stored or sent: the claim trace names the line of code that does it, not another page. When a copied sentence turns out to be wrong, search for it in all of `docs/` and file the correction of every copy in the same step.
- **status:** pending

### L101 — A fallback's answer never replaces the last answer the primary confirmed
- **date:** 2026-12-27
- **lane:** both
- **dept:** engineering
- **incident:** A new command fetches mainline from GitHub, or from the backup when GitHub does not answer. It kept one "last confirmed" ref and moved it for both. One commit that only the backup had was then treated as confirmed, and when GitHub came back the command refused GitHub's own mainline, with no way to recover. The next head fixed another fault, so the same objection was raised again. Nothing had landed.
- **evidence:** [PR 3063](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3063), reviews of 2026-12-27 08:58Z, 10:05Z, 11:33Z and 13:01Z. The repaired head keeps two refs, one written only by GitHub's answer. A second review then found that a write skipped as "unchanged" hid a change made by another run; git now checks the old value every time. The new tests for both sequences fail on the older source.
- **landing:** pending — [PR 3063](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3063) is open. Rule for every primary with a standby: store what each one said separately, compare the primary only with what the primary confirmed, and mark the standby's answer as not current. Test the full sequence: primary answers, primary down with the standby ahead, primary back. When a hold names a sequence, the next head answers that sequence first.
- **status:** pending

### L102 — A time limit on a batch must not end it while its last check is running
- **date:** 2026-12-27
- **lane:** both
- **dept:** operations
- **incident:** The landing job closes a batch that is not ready after an hour. The Apple jobs often wait 15 minutes for a hosted Mac, get none, are cancelled and must be started again, so waiting uses up the hour. Two batches were closed about a minute after their last missing job had been restarted, and in both that job then passed. The first was closed because its checks gave no result, the second because a member was "unreadable or under review". Eight reviewed changes of the second batch then went through a third and a fourth, and landed almost five hours later.
- **evidence:** [PR 3027](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3027): last restart 14:58:16Z, closed 14:59:11Z, all Apple jobs green at 15:03:43Z. [PR 3041](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3041): last restart 20:16:29Z, closed 20:17:59Z, all green at 20:27:27Z. [PR 3045](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3045) was closed too, with two jobs that still had no Mac on the fifth try. [PR 3049](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3049) left out the member that still had an objection and landed at 01:03Z on 2026-12-27.
- **landing:** pending — the landing job runs outside this repository. Rule for every time limit on a landing: count from the last restart of a check, not from the opening of the pull request, and do not close while a check is queued or running. A member with an open objection leaves the batch; it does not end it. A check that got no machine is "not started", which is neither failed nor passed.
- **status:** pending

### L103 — Measure a layout change at narrow widths, not only at the size the window opens
- **date:** 2026-12-27
- **lane:** both
- **dept:** brand
- **incident:** A mark was added in front of each verdict on the desktop decision screen. The first cloud review passed it at 720 px, the size the window opens at. In a narrower window the mark dropped onto its own line above the word. A second reviewer, on the Mac, measured two narrow widths and found it.
- **evidence:** [PR 3033](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3033), hold of 2026-12-27 04:22Z and review of 06:29Z: the badge was 50 px high instead of 30 px at every width from 480 px down. The repair is one line, `white-space: nowrap` at `native/desktop/app/ui/index.html:38`. Landed in 96151dbcf.
- **landing:** recorded only — no committed test measures layout. Rule for every change that adds something beside text: compare element sizes at base and head at the opening width, at 480, 360 and 320 px, and with the text doubled in size. A review names the widths it measured. This extends L92, which covers contrast.
- **status:** landed

### L104 — A total that is the length of the returned list cannot show that the list is complete
- **date:** 2026-12-27
- **lane:** cloud
- **dept:** product
- **incident:** A new command counts allow decisions that rest on unproven evidence, and reports "0" as a clean result. It called its reading partial only when `total` was larger than the number of rows. Without a database, the API sets `total` to the length of the list it returns, and the store drops the oldest decisions past its limit. A dropped decision was therefore never missed: with a limit of 3 and 7 decisions made, the command read "3 of 3" and exited 0. Nothing had landed.
- **evidence:** [PR 3042](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3042), review of 2026-12-26 20:52Z. The two causes are `artifacts/api-server/src/routes/v1.ts:166` and the eviction in `lib/signalgrid-core/src/store.ts:435`. The store does record that it dropped something (`capped`, `lib/signalgrid-core/src/store.ts:459`), and `GET /v1/metrics` reports it. The repaired head reads that field and refuses when it is missing.
- **landing:** pending — [PR 3042](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3042) is open. Rule for every command that reports "none found": prove first that everything was read, from a source other than the list itself. If that proof is missing or unreadable, the answer is "not complete", never zero. Test it with a limit smaller than the data.
- **status:** pending

## 2026-12-28 — what landed and what failed

### L105 — Try each check on a customer's checklist against the failure it must catch
- **date:** 2026-12-28
- **lane:** cloud
- **dept:** marketing
- **incident:** Two pilot pages told the reader to check something, and the check passed in the very case it was there to find. The mid-point page accepted a source when its sync time was recent and its status healthy. A manual sync of a live source moves both without reading the source. The closing sheet told the customer to copy the records before the stop, but not how to see that the server had already dropped the oldest ones, or that decisions from two routes are never in the list. Every sentence matched some line of code; the procedure was still wrong.
- **evidence:** [PR 3110](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3110), reviews of 2026-12-27 21:32Z and 23:35Z, passed at its third head. [PR 3119](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3119), reviews of 2026-12-28 03:07Z and 04:29Z, passed at its fifth head. The replay is `syncConnector` at `lib/signalgrid-core/src/engine.ts:524`. The reviewers found the faults by running the server with a decision limit of 3 and by moving the clock 10 days without a read. The repaired checks are at `docs/company/PILOT_MIDPOINT_CHECKIN.md:17` (count a read only if the server log shows it) and `docs/company/PILOT_CLOSING_SHEET.md:135` (was the memory full).
- **landing:** recorded only — no gate can run a procedure written in prose. Rule for the author of a checklist: for each check, name the failure it must catch, cause that failure on a built server, and follow the page. If the page still says "pass", the check is wrong. Do it with and without a database, because the two lose different records. L104 is the same fault in a command.
- **status:** landed

### L106 — A new statement of fact names its source in the first head
- **date:** 2026-12-28
- **lane:** cloud
- **dept:** engineering
- **incident:** Four changes in one day were held because a new sentence, on a screen or in a document, had no source beside it. In three of them the sentence was true, and the repair was a comment or a link of a few lines. In the fourth nobody could name a source, and the sentence ("nothing to learn") was taken out. Each hold cost a new head, both gates again and another review.
- **evidence:** [PR 3106](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3106), [PR 3146](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3146), [PR 3124](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3124) and [PR 3148](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3148). The form that passed: a comment beside the sentence that names the file and the symbol, at `artifacts/signalgrid-app/src/pages/signals/SignalList.tsx:59` and `artifacts/signalgrid-app/src/pages/Provisioning.tsx:125`.
- **landing:** recorded only — no gate can tell a statement of fact from other text. Rule for the builder: before the first push, read every added sentence that says what the product does, does not do or needs, and put the file and symbol that prove it beside the sentence, not only in the task or the description. If there is no source, delete the sentence. This extends L100.
- **status:** landed

### L107 — Complete the history before you compare two commits
- **date:** 2026-12-28
- **lane:** both
- **dept:** engineering
- **incident:** The command that reads mainline from GitHub or its backup compared two local commits before it completed a shallow history. In a shallow repository git cannot see how the two are related, so the older-newer pair looked like two separate lines. The command then discarded the newer one and went back to an older backup. In a full repository the same steps were right, so all 25 tests passed. Nothing had landed.
- **evidence:** [PR 3063](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3063), review of 2026-12-27 15:09Z. The repaired head, 95fe059b5, reads the backup before the comparison and has the sequence as a test. The next reviewer ran 660 combinations of full or shallow history and of what each side holds: no wrong answer on the repaired head, 14 rollbacks on the one before.
- **landing:** pending — [PR 3063](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3063) is open. Rule for every tool that asks git which commit is newer: complete the history first. If it is still shallow, "not related" means "unknown", and unknown keeps the newer known commit. Test each sequence in a full and in a shallow repository. This is another case than L101, which is about what each side confirmed.
- **status:** pending

### L108 — Offline is neither loading nor failed: draw all four states of a read
- **date:** 2026-12-28
- **lane:** cloud
- **dept:** engineering
- **incident:** While a device is offline, the query library pauses a request instead of failing it. The loading flag and the error flag are then both false. Pages that handle only those two drew an empty panel, as if there were nothing to show, or kept an old list that looked current. The fault was repaired one page at a time, in five changes. A related fault, a failed refresh after a good read, took three more.
- **evidence:** Paused: [PR 3127](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3127), [PR 3128](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3128), [PR 3157](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3157), [PR 3159](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3159) and [PR 3163](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3163). Failed refresh: [PR 3130](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3130), [PR 3149](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3149) and [PR 3156](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3156). The pattern to copy is `artifacts/signalgrid-mobile-pwa/src/pages/Signals.tsx:17`.
- **landing:** recorded only — no gate looks for the paused state. Rule for every page that reads: draw four states. No answer yet and none coming (failed or paused): say it is unreachable. An earlier answer whose refresh failed or is paused: say it may be old, also in the text for a screen reader. An answer with no rows: say it is empty. Otherwise: draw it. When one page has the fault, search the other pages of all three web apps and file them together, as in L87.
- **status:** landed

### L109 — A gate can rewrite a tracked file: compare the file list before you commit
- **date:** 2026-12-28
- **lane:** cloud
- **dept:** operations
- **incident:** Preflight records a lower count of launch claims in a tracked file by itself. A builder ran it, committed everything, and sent that file along with a two-line text fix. The content was right, but the file was outside the task and the description did not name it, so the change was held. Two other builders saw the same rewrite, left the file out and said so; neither was held for it.
- **evidence:** [PR 3145](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3145), review of 2026-12-28 07:28Z; the repair is commit 29fd8f135. Left out and named in [PR 3106](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3106) and [PR 3146](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3146). The write is at `scripts/check-launch-claims.mjs:1846`, to `docs/agent/launch-claims-docs-ceiling.json`.
- **landing:** recorded only — the gate writes on purpose, and a lower count makes it stricter. Rule for the builder: commit before the gates run and add files by name. After the gates, run `git status`; a file that a gate wrote stays out and is named under "Remaining risks". The lower count goes in as a change of its own.
- **status:** landed

### L110 — When a scarce machine is missing, land first what does not need it
- **date:** 2026-12-28
- **lane:** both
- **dept:** operations
- **incident:** A batch of two changes waited 50 minutes because GitHub had no free Mac, and one of the two did not touch the Apple apps. The landing job closed the batch, kept both approvals and opened a new one with only changes that need no Mac. Six changes landed 35 minutes later. The Apple change went alone in a later batch and landed that night. Nothing was reviewed twice.
- **evidence:** [PR 3120](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3120), closed 00:20:05Z with the reason. [PR 3123](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3123), opened 00:20:28Z, merged 00:55:47Z with [PR 3108](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3108) in it. [PR 3125](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3125), merged 02:30:54Z with the Apple change, [PR 3117](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3117).
- **landing:** recorded only — the landing job runs outside this repository. Rule for every queue with a scarce machine: group changes by the machine they need, so that one that waits does not hold the others. A closed batch keeps its approvals, and the reason is written on it. This is the working side of L102.
- **status:** landed

## 2026-12-29 — what landed and what failed

### L111 — A check-in and a read each get 24 hours: state both ages, and check every sibling page
- **date:** 2026-12-29
- **lane:** cloud
- **dept:** marketing
- **incident:** Three draft pilot pages told a prospect that a device record counts as current for 24 hours after its last check-in. The product checks two ages one by one: the check-in when the source was read, and the read when the decision is made. So a check-in can be up to 48 hours old and still count. The fault was found in the first page, an hour later in the second, and nearly three hours after the first in the third, after that page had passed its own review. That review had tried only the first of the two checks.
- **evidence:** [PR 3220](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3220), review of 2026-12-29 03:27Z; [PR 3227](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3227), review of 04:27Z; [PR 3221](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3221), passed at 05:28Z, and the finding of 06:17Z on the batch [PR 3237](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3237). A check-in 20 hours before the read and a decision 20 hours after it gave `fresh`. The correct text was already in the repository, at `docs/company/PILOT_RESULTS_REPORT_TEMPLATE.md:58`. The second age is taken in `postureReadingFreshness`, `lib/signalgrid-core/src/evidence.ts:1464`.
- **landing:** recorded only — no gate reads the meaning of a sentence about age. Rule for the author: when a page says how old evidence may be, take the two-age text of the results template and say how often the source is read. Rule for the reviewer: a wrong product fact in one page of a set is looked for in every open page of that set in the same hour, and written on each one that has it. This extends L100.
- **status:** landed

### L112 — When a refresh no longer confirms a device, take back every fact, also those stored on the device itself
- **date:** 2026-12-29
- **lane:** cloud
- **dept:** engineering
- **incident:** A change began to trust the owner of a device (company or personal) as the source reports it. The start-up read stored it, and the refresh did not. The first repair updated the owner when a record was applied. A device that was no longer listed, or was listed as personal without a known user, has no applied record, so the core still held it as company-owned. Every other fact about that device was already taken back, because the loop that does it walks the signals and the owner is a field on the device. On a critical workflow the answer became looser than on mainline: `restrict` instead of `deny`. Nothing had landed.
- **evidence:** [PR 3185](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3185), reviews of 2026-12-28 16:24Z and 20:15Z, repaired at head 172a0b7a2 (review of 2026-12-29 01:58Z, no fault found). The loop starts at `lib/signalgrid-core/src/connector.ts:214`. With the repair taken out, four checks of `proof:estate-core` fail.
- **landing:** pending — [PR 3185](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3185) is open. Rule for every new fact that a source supplies: name the place where a refresh changes it and the place where a refresh takes it back, before a rule reads it. Test five cases: another value, no longer listed, listed without a user, listed with an unknown user, and an empty refresh. Compare each answer with mainline; it may be stricter, never looser.
- **status:** pending

### L113 — A "never allowed" check proves nothing when the fixture is refused for another reason
- **date:** 2026-12-29
- **lane:** cloud
- **dept:** engineering
- **incident:** A proof said that a company device is still never allowed on a critical workflow. Every company device in its fixtures also had stale posture and an unverified shift, and either of those is enough to prevent an allow. The reviewer made the code claim that encryption and system support were known, which the source never reports. The proof stayed green, while a fresh company device got `allow`. The code under review was right; the check could not have shown it if it were wrong.
- **evidence:** [PR 3185](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3185), review of 2026-12-28 16:24Z: 19 of 19 with the planted fault. After fresh cases were added, the same planted fault fails the proof: 23 of 27, and 27 of 38 at head 172a0b7a2.
- **landing:** pending — the new cases are in [PR 3185](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3185), which is open. Rule for every check that something is refused: make all other evidence in the fixture good, so that the one fact under test is the only reason left, and assert the reason code, not only the outcome. Then plant the fault once and see the check fail. This is the fixture side of L90.
- **status:** pending

### L114 — A finding on a batch belongs to one of its changes: write it there, and let the others land
- **date:** 2026-12-29
- **lane:** both
- **dept:** operations
- **incident:** A batch of eight approved changes was closed because the automatic reviewer left two comments on it. The comments were right, and each was about one change. The other six had no finding, but they lost their batch too. The comments stood only on the closed batch, so the two changes still showed as approved, without an open finding, until a session carried the points over by hand. More than seven hours after the batch closed, one of the eight had landed.
- **evidence:** [PR 3237](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3237), opened 2026-12-29 06:15Z, closed 06:32Z with "a reviewer left 2 open thread(s)". The two changes are [PR 3221](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3221) and [PR 3228](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3228); both were repaired and passed again (08:06Z and 08:25Z). The one that landed is [PR 3231](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3231), at 09:26Z. Read at about 13:45Z, [PR 3207](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3207), [PR 3215](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3215), [PR 3219](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3219), [PR 3220](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3220) and [PR 3230](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3230) were open and behind mainline.
- **landing:** recorded only — the landing job runs outside this repository. Rule for every batch: a finding names a file, and the file names the change. Write the finding on that change, withdraw its approval, and make the next batch from the others at once. Until the job does this, the session that sees a batch close reads its comments and carries them over. L110 is the same idea for a missing machine.
- **status:** landed

### L115 — A library fix without its proof is not protected: file the proof with the fix
- **date:** 2026-12-29
- **lane:** cloud
- **dept:** engineering
- **incident:** Four fixes in shared libraries went to review with only the source file. Their counterexamples were real, but they stood in the description, and every committed proof passes with and without the fix. Two of the four have landed, so an edit could now undo them and no gate would notice. The authors did not forget: a library change and its proof were kept in separate pull requests, and the task named only the first one.
- **evidence:** [PR 3199](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3199) and [PR 3205](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3205), both landed on 2026-12-29; [PR 3252](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3252) and [PR 3253](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3253), both open. For the second one, `scripts/src/location-services-proof.ts:268` tries an expired lease but not a released one, and the guard is `lib/location/src/radius-dhcp.ts:244`. The review of 2026-12-28 22:52Z ran that proof: 53 of 53, also without the fix.
- **landing:** pending — the cases are still to be added to `scripts/src/location-services-proof.ts`, `scripts/src/event-contract-proof.ts` and `scripts/src/webhooks-proof.ts`. Rule for whoever writes the task: declare the proof file beside the library file. If they must be separate, file the proof as its own task before the fix lands, with the failing case written out, so that it does not depend on somebody reading the description again. This extends L99 from pages to libraries.
- **status:** pending

### L116 — Try the exact text a task asks for against the gates before you hand the task out
- **date:** 2026-12-29
- **lane:** cloud
- **dept:** operations
- **incident:** Two tasks fixed the exact words of the change and checked for them by text search, and in both the words could not be used. In one, the asked line made the accessibility check fail, because that check cannot read a spread on a live region. In the other, the asked phrase "not adopted" broke a rule of the file it was meant for. Both builders said so in the description. Each change was still held, and the task text had to change as well as the code.
- **evidence:** [PR 3249](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3249), review of 2026-12-29 10:09Z: with the asked line, `node scripts/check-web-a11y-basics.mjs` exits 1. [PR 3177](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3177), review of 2026-12-28 15:42Z; the rule is number 5 of `docs/agent/RESOURCE_INTAKE.md:77`. Both passed after the repair.
- **landing:** recorded only — the tasks are written outside this repository. Rule for whoever writes a task: check behaviour with a test that fails before and passes after, and use a text search only for words that must be exact. If the task gives exact words, put them in once and run the gates of that file first. Rule for the builder: when the asked text cannot pass, ask for the task to be corrected before the first push.
- **status:** landed

## 2026-12-30 — what landed and what failed

### L117 — In a self-test, never mix a fixed date with an age counted from now
- **date:** 2026-12-30
- **lane:** cloud
- **dept:** engineering
- **incident:** From 2026-12-29 16:00Z every run of one self-test failed, on every branch, although nobody had changed it. Its sample had a fixed retirement date (2026-12-13T00:00Z) and a heartbeat dated "400 hours ago". The case needs the heartbeat to be older than the retirement. On 2026-12-29 at 16:00Z, 400 hours ago became later than the fixed date, so the sample no longer described a retired job. Changes with no fault of their own went red with it and needed mainline merged in and a new run of the gates.
- **evidence:** [PR 3274](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3274), comment of 2026-12-29 16:08Z ("200/201"); the reviews of [PR 3267](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3267) and [PR 3272](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3272) report preflight exit 1 for the same line, and the second one passed 201 of 201 with the clock set back one hour. Repaired by [PR 3276](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3276): both times are now counted from the clock, at `scripts/check-scheduled-routines.mjs:679`.
- **landing:** `scripts/check-scheduled-routines.mjs`, by [PR 3276](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3276), which repairs this sample; no gate looks for the pattern in other tests. Rule for every sample with two times: take both from the clock, or fix both and pass in a fixed "now". If one test turns red on all branches at a round hour, look for this first, and repair it in a change of its own that lands before the others.
- **status:** landed

### L118 — Two changes that each pass alone can fail together: look for a shared allowance before blaming either
- **date:** 2026-12-30
- **lane:** both
- **dept:** operations
- **incident:** A batch of ten approved changes failed one check, and no member was wrong by itself. Two of them added lines above the same quoted sentence in one page. The citation check allows a quotation to move by ten lines. Each change alone stayed inside that, and the two together moved it from line 103 to line 118. The other eight members lost the batch as well.
- **evidence:** [PR 3292](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3292), closed 2026-12-29 20:23Z after "Proof scaffold 1/3" failed. The two are [PR 3281](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3281) and [PR 3282](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3282). A batch without the second one, [PR 3296](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3296), landed at 21:10Z. The hold on PR 3282 at 23:10Z names the moved quotation; it was re-anchored and landed at 2026-12-30 05:13Z. The allowance is described at `scripts/check-claim-inventory-anchors.mjs:22`.
- **landing:** recorded only — the landing job runs outside this repository. Rule for whoever builds a batch: two changes to one file do not go into the same batch; the later one keeps its approval and comes next. Rule for a red batch: run the failed check on mainline with each member alone and then with the members that share a file, before any author is asked for a repair. The change that lands second runs the anchor script with `--write` on the new mainline.
- **status:** landed

### L119 — Only proof of finished work ends an alarm, not a clean exit
- **date:** 2026-12-30
- **lane:** mac
- **dept:** operations
- **incident:** A new alarm counts how often a timed run skips its work. In the first version the count went back to zero at the next run that exited 0 and had no line about that skip. A run that finds no network, or that puts its work off, also exits 0. So three skips followed by an offline run showed no alarm, although nothing had been done. Later reviews found two more ways to lose the alarm: a failed run in the same second, and a broken record that was not read because no run had logged a verdict.
- **evidence:** [PR 3283](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3283), review comment of 2026-12-29 19:25Z and hold of 22:31Z, landed 2026-12-30 05:13Z. A working run is now one that logged its verdict, logged no skip, failure or deferral, and whose own record closed with 0: `tick_skips` at `scripts/second-ops/duty_watch.py:804` and `_worked` at line 768. What cannot be read raises the alarm.
- **landing:** [PR 3283](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3283), with its cases in `scripts/second-ops/test_duty_watch_repair.py`. Rule for every alarm that clears itself: name the positive evidence that ends it, and test each way a run can end without doing the work: offline, deferred, failed, killed, and with an unreadable record.
- **status:** landed

### L120 — A status that is read again on a timer also has to work offline, and its recovery has to be announced
- **date:** 2026-12-30
- **lane:** cloud
- **dept:** engineering
- **incident:** The sidebar showed "Operational" for as long as the page was open, because it read the API status once. The repair read it again every 15 seconds, and two faults were left. Without a network the query library pauses the timed read and reports no error, so the green "Operational" stayed. And the text for screen readers was the same before, during and after an outage, so the end of the outage was never spoken.
- **evidence:** [PR 3320](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3320), review of 2026-12-30 02:21Z: offline for 35 seconds without a change on screen. With `networkMode: "always"` the footer said "Unreachable" 17 seconds after the network went and "Operational" 4 seconds after it came back. The page on mainline still reads once: `artifacts/signalgrid-app/src/components/layout/AppLayout.tsx:133`.
- **landing:** pending — [PR 3320](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3320) is open. Rule for every status with a timer: set `networkMode: "always"` for that read, and empty the polite text during the outage so that it changes when the service is back. Try three cases in a browser: the server stops, the browser goes offline, and each of them recovers. This is the timed form of L108.
- **status:** pending

### L121 — Before you remove a warning, find the servers for which it is still true
- **date:** 2026-12-30
- **lane:** cloud
- **dept:** engineering
- **incident:** A command warned that decisions from two routes may be missing. The current server saves them, so the warning was removed. An older server does not save them, and it also does not say where its list came from. For that answer the new code prints no warning and exits 0. The warning was lost in the one case where it was right. A sister command in the same file already treats a missing source as an incomplete list.
- **evidence:** [PR 3372](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3372), review of 2026-12-30 13:28Z, on head bb913d667. At that head the pilot report printed no sentence when the source was null (cli.ts of that pull request, line 371), while the escapes command in the same file reported PARTIAL (lines 397 and 401). The new test covered the missing value, but expected no sentence for it. Repaired before it landed on 2026-12-30: a list with no named source now prints PARTIAL, in `unnamedSourceLines` in `artifacts/signalgrid-cli/src/cli.ts`.
- **landing:** `artifacts/signalgrid-cli/src/cli.ts`, by [PR 3372](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3372). Rule: a warning goes only for the answers that prove it is no longer needed. A missing or unknown value keeps a warning. When a command talks to a server that can be older than itself, test it with the older answer, and compare it with the sister command.
- **status:** landed

### L122 — A result taken over from another commit counts only for the same files, and a failed handover is not a pass
- **date:** 2026-12-30
- **lane:** cloud
- **dept:** engineering
- **incident:** To save a scarce Mac, a change without Apple code was to take over mainline's latest Swift scan. The first version took the newest result without looking at its commit. If an Apple change had just landed and its own scan had failed or was still running, the result of the older code was handed in as current. After that was repaired, a second review found that a result that cannot be fetched or uploaded still leaves the Swift job green, with no scan made.
- **evidence:** [PR 3349](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3349), review of 2026-12-30 11:01Z on head ca3f17f4e, and the later review of head 35c407326. At the second head `sameApple` in the new script of that pull request, codeql-lanes.mjs, compares the Apple files with the scanned commit, and `--carry` still ends with 0 when nothing was carried. Nothing had landed.
- **landing:** pending — [PR 3349](https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/3349) is open. Rule for every check that reuses an earlier result: compare the checked files with the commit the result was made from, and do the real run when they differ or cannot be compared. When the handover fails, do the real run or fail the job. Test both: a newer commit whose own run failed, and an answer that cannot be read.
- **status:** pending
