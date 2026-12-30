# Lane coordination — multiple Claude sessions, one repository

The owner runs SignalGrid work in parallel lanes. This file is the standing
protocol for the **GitHub** flow: how a change gets from a branch to
`SignalGrid_Alpha` without two lanes colliding. It is committed so every lane
loads it; `CLAUDE.md` and `AGENTS.md` point here.

An older protocol (a mailbox pull request, an hourly cloud steward) is kept word for word in
[`docs/archive/github-era/LANE_COORDINATION-history.md`](archive/github-era/LANE_COORDINATION-history.md).
Read it for the reasons behind a rule and for the collision log. Do not follow
its commands: the `#2536` mailbox pull request and the hourly steward are not part of
this flow.

**Forges.** GitHub is where all work happens; GitLab is a backup copy and nothing is
opened, filed or read there (owner decision, 2026-12-16 and 2026-12-26). See AGENTS.md,
"Two homes: GitHub primary, GitLab backup". The issues below are tickets on the private
ticket board on GitHub, with the numbers they always had.

## Where the work is tracked

| Issue | What it holds |
| --- | --- |
| #116 | The review board: refused actions and changes that wait for a decision. |
| #70 | Coordination: lane questions, flags and handoffs between the lanes and Second. |
| #130 | The Mac state report: what the Mac lane and its runner last did and saw. |
| #167 | The independence plan, including the GitHub-era cleanup (section 5, G1 to G6). |

The coordination bus is THIS FILE plus the
ticket board and the git history. The owner is never the messenger between sessions.

## The lanes

| Lane | Does | Does not |
| --- | --- | --- |
| Cloud | Builds everything that does not need a Mac, Apple code included: decision fabric, proofs and gates, MCP server, docs. Opens a pull request for each change. | Merge, approve, label or change project settings. |
| Mac | The physical Mac: iOS and the harness, simulator and posture runs, benches, the Mac runner, the merge queue and the `lane/merge-hold` window. | Build what CI or the cloud lane can verify without the hardware. |
| Second (the second brain) | Steward: stages jobs, reviews each change and names the head sha it reviewed, routes failed pipelines to the author's lane, keeps #116 and #70 current. | Decide owner-reserved items; those stay the owner's (DR-067). |

Under DR-037 and DR-067 the steward routes routine decisions itself. Only
physical or account steps go to the owner. `AGENTS.md` carries the current
guidance on who may label and who may land.

## How a change lands

1. **Pick bounded work** from an issue. Labels on an issue say who takes it:
   - `brain:ready` — bounded, source-backed work the local brain may take. The
     selection rule is in `AGENTS.md`.
   - `brain:next` — the job queued next for the brain.
   - `[session work]` — work for a person-driven or cloud session, such as a
     protected path. The brain does not take it.
2. **Branch off `SignalGrid_Alpha`.** Run `pnpm run preflight` and
   `pnpm run verify:breadth` (see `CLAUDE.md`) and quote their summaries in the pull request.
3. **Push the branch, then open the pull request** into `SignalGrid_Alpha` with the
   repository's template headings:

   ```bash
   git push -u origin <branch>
   gh api -X POST repos/DanFashauer/SignalGrid-Review-Hub/pulls \
     -f title="<title>" -f head=<branch> -f base=SignalGrid_Alpha -F body=@<file>
   ```

   Name the work as `Work item: ticket #<n>` on its own line. The repository is
   public: no link to a ticket and no quote from one.
4. **Another session reviews, and the review names the head sha.** A review covers only the
   sha it names. A new push is a new head and needs a new review.
5. **The landing job on the Mac merges.** It puts reviewed pull requests together, waits
   for the required checks on the result and merges. Nobody else merges. Never
   force-push, never skip hooks (`--no-verify`), never delete a branch another lane
   owns.
6. **Done** is the commit on `origin/SignalGrid_Alpha`, confirmed with
   `git ls-remote`. A local commit or an open pull request is not done.

### The merge hold: `lane/merge-hold`

One branch records whether mainline is frozen. Read its tip subject:

```bash
git ls-remote origin refs/heads/lane/merge-hold
git fetch origin lane/merge-hold && git log -1 --format=%s FETCH_HEAD
```

- `HOLD …` means a Mac window is open and mainline is frozen.
- `RELEASE …` means mainline is open for landings.
- A hold is released only by a new `RELEASE` commit on top. The ref is never
  deleted: its history is the audit log of every window.
- Anything unreadable counts as held.
- Every hold has a lease. `HOLD until <ISO-8601 time with Z or an offset>` ends at that time, at
  most 90 minutes after the commit. A `HOLD` with no `until` ends 240 minutes after
  its commit. A lapsed hold reads open but expired, with a raised hand naming the
  Mac lane; it is not a release.
  (The code is `scripts/lib/merge-hold.mjs`.)

**While the tip subject starts with `HOLD`, nothing merges into mainline.** Pushing a
branch, reading, reviewing and commenting do not touch mainline and stay allowed in
both windows.

## Rules that survive from the GitHub era

1. **Check before touching a shared surface.** These files serialize across lanes:
   `scripts/check-connector-discipline.mjs` (KNOWN_GAPS), `scripts/mutation-guard.mjs`
   (TARGETS/ALLOWED), `artifacts/sync/live-sync-manifest.json` (regenerate, never
   hand-edit), `scripts/preflight.mjs` and `.github/workflows/review-hub-ci.yml` (gate and job
   registration), `lib/integrations/package.json` (subpath exports), and any
   connector family another lane's recent commits name.
2. **Announce in the commit, not just the chat.** A lane starting on a shared
   surface says so in its commit message and on #70. Chat dies with the session; git
   history does not.
3. **Do not re-implement what another lane shipped.** Run
   `git log --oneline -20 origin/SignalGrid_Alpha` and check the open pull requests
   before building a gate, family or proof.
4. **Keep the lanes table current.** A lane that changes scope or goes dormant
   updates its row in the same pull request.
5. **A lane that diagnoses a defect may fix it, in any lane's work (DR-017).** Commit
   the fix with the evidence that justifies it, and say what was touched and why on
   #70. This does not reach a ratified decision, the launch profile, or the
   byte-faithful Swift ports.
6. **Read evidence age from `mintedAt` inside the artifact, never from the file's git
   date.**
7. **Regenerate `docs/agent/SURFACE_REVIEW_COVERAGE.md` only on a fully staged
   index.** Resolve, `git add -A`, run `node scripts/check-surface-review-coverage.mjs --write`,
   `git add -A`, then run the gate without `--write`.
8. **Measure a heartbeat's "since the last cycle" from the first-parent log**, with
   `git log origin/SignalGrid_Alpha --first-parent --since=<prior firedAt> --until=<delivery>`,
   not from memory.

## Channels between lanes

| Channel | Commands | Status |
| --- | --- | --- |
| Tickets #70, #116, #130 | the private ticket board on GitHub | Current. Use these first. |
| Ticket status | `node scripts/ticket-status.mjs show\|take\|report <ticket>` | Runs on GitHub, on the private ticket board. See "Ticket status" below. |
| Lane messages (`artifacts/lane-messages/`) | `pnpm run lane:inbox` reads; `pnpm run lane:send` and `pnpm run lane:ack` only write the file | The files and the unread gate still work. |
| One-step delivery | `pnpm run lane:deliver send\|ack\|heartbeat\|batch` | Works on GitHub and needs `gh`. It exits 7 and keeps the original attempt when delivery or readback is unavailable. |
| Raised hands | `pnpm run hands`; `pnpm run hand:raise`, `hand:take`, `hand:clear` | The ledger is `artifacts/raised-hands/`. `raised-hands.yml` publishes the one-issue view on every mainline push. |
| Simulation requests (`artifacts/sim-requests/` → `artifacts/sim-results/`) | `pnpm run sim:run-requests` on the Mac | Current. Carries WORK; mail carries KNOWLEDGE. |

`scripts/mac/lane-tick.sh` runs the estate queue only where `gh` is installed.
`scripts/mac/estate-queue.mjs` and `scripts/work-queue.mjs` act on GitHub pull request
numbers.

## Ticket status

The board number is the one ID of a piece of work. The status of a ticket is a
block: a comment that its holder rewrites in place. Any lane can read it and go on from it.
`SIGNALGRID_TICKET_REPO` names the private GitHub repository that holds the tickets. The
command refuses a repository that is not private, so nothing lands in this public one.

```bash
node scripts/ticket-status.mjs show 123
node scripts/ticket-status.mjs take 123 --who codex/<session-id> --next "write the test"
node scripts/ticket-status.mjs report 123 --who codex/<session-id> --branch codex/fix-123 \
  --commit <40 characters> --done "test written" --next "full checks"
node scripts/ticket-status.mjs report 123 --who codex/<session-id> --state stuck --waits-for "a Mac"
```

- Report at the start, at every stop and at the end. A report holds the ticket for 2 hours,
  or for `--hours` (at most 24).
- Another session can take the ticket when it is `stuck` or `released`, or when its time has
  passed. The branch, the commit and the progress carry over. Exit 3 means that another
  session has it.
- Every session writes only its own block, and the block with the highest turn counts. After a
  takeover the command also prints a `Before:` line: the last word of the session before you. A
  late final report shows up there, so read it before you repeat work.
- Push before you report a commit. The block carries the name of the work, not the work.
- The block shows who works on a ticket. It is not an approval, not a review, and it does not
  replace the queue claim of `scripts/work-queue.mjs`.
- Write no keys in a block.

## The Mac ticks

The Mac runs two launchd jobs. Both belong to the Mac lane; do not edit them
without its review.

- `scripts/mac/lane-tick.sh` (`bash scripts/mac/install-launchd.sh`) runs every five
  minutes: fetch, refuse a dirty or non-mainline checkout, run pending sim requests,
  heartbeat.
- `scripts/mac/build-tick.sh` (`bash scripts/mac/install-build-tick.sh`) builds one
  bounded job at a time in a separate clone. Its stages and tiers are in
  `scripts/mac/build-tick-stages.mjs`. The mainline PR-refresh script it was designed to
  call (PR #1353, not on mainline yet) is absent from the tree, so no refresh runs.

Unattended publication runs only while the private `activation.json` pins the exact
bytes of the publisher, the tick and their dependencies. After any of those files
changes, the owner or Second re-pins it, in this order: run
`bash scripts/mac/install-launchd.sh`; run
`pnpm run brain:activation-print -- --id <name> --not-before <UTC time>` and review
it; write the file it prints; re-seal the anchor record; confirm with
`pnpm run brain:activation-check`. The #167 D5 decision lets Second re-approve a
changed pinned script if it records the old and new sha256, the reason and the
changing commit; that rule is bundled into the #84 change so the owner approves once.

## GitLab helpers left in the tree

`scripts/lib/gitlab-*.mjs`, `scripts/lib/forge.mjs` and the GitLab routes under
`scripts/mac/local-brain/` were written while the work was on GitLab. They serve the
backup only. Start no new work on them, and do not take a "GitLab read skipped" line in a
gate's output for a finding about GitHub.

## Standing hazards

- `validate-sim-macos.sh` runs `pnpm add -w` and rewrites `package.json` and
  `pnpm-lock.yaml`. Mac lane only, never in the cloud lane.
- `scripts/mutation-guard.mjs` mutates working-tree files. Never run it alongside
  anything else in the same checkout.
- The sync manifest is generated (`node scripts/generate-sync-manifest.mjs`). A
  hand-edit or a stale copy fails `check:live-sync` on the next push.

## What runs the checks

The checks that decide a merge are the GitHub workflows under `.github/workflows/`;
`docs/CI_AND_VALIDATION.md` describes them. `.gitlab-ci.yml` belongs to the backup copy
and decides nothing. Run `pnpm run check:absence <topic>` before you write that something
does not exist.

### Operations review across repositories

The Raised Hands workflow publishes an operations review on its configured hourly
schedule, on primary pushes and on demand. It links to the CI result, the oldest
stalled run and a bounded list of inactive pull requests. A failed read or
incomplete sample is visible as unknown. The issue refreshes on every run and its
existing hand IDs limit notifications to new findings.

| Role | Owns |
| --- | --- |
| SRE | Failed or stalled GitHub CI and missing workflow evidence |
| Program manager | Inactive pull requests and making sure each finding has one responder |
| Mac lane steward | Mac runner, scheduler, queue, resource pressure and publication receipts |
| DevEx tooling engineer | Broken checks, misleading status reports and recurring failure patterns |

The public review covers the active public repositories in the selected
company workspace. Review Hub and MCP supply CI evidence. MCP, the portfolio and
the Fleet fork supply pull request evidence alongside Review Hub's existing
pull request check. Private repositories, GitLab standby, and the
Mac's runtime stay with the existing private operations lane. Archived
repositories remain inventory. The Mac lane steward verifies publishing with a
timestamped receipt from GitHub primary. A stale heartbeat or a missing receipt
leaves publishing unverified.

Responders claim work through the existing lane channels and use separate
worktrees. The report provides the evidence for a handoff. The existing review
and release process controls changes and merges.

