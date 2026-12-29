---
name: landing-under-dr-037
description: How a finished pull request lands on SignalGrid_Alpha on GitHub, who may land it, and what must be true on its exact head first. Covers DR-037's five conditions, the stricter DR-076 rule for scripts/ tooling and the files it keeps with the owner, the DR-061 rule for decision-path changes, the merge hold, and the order when several changes land in a row. Use when a pull request is green and about to be merged, when deciding whether it may land without the owner, when two or more are waiting to land, or when a builder asks whether to merge its own work (it never does).
---

# Landing a pull request under DR-037 (GitHub)

GitHub is primary: the code, the pull requests, the reviews, the required checks
and the merges are there. GitLab is the backup (`AGENTS.md`, "Two homes: GitHub
primary, GitLab backup"). The repository is public, so nothing private goes into a
branch, a commit message, a pull request or a comment.

The records decide, not this page. Read them when a case is not plain:
DR-037, DR-061, DR-067 and DR-076 in `docs/DECISION_RECORDS.md`, and sections 4 and
4b of `docs/agent/BROKER.md`.

## Who does what

- **A builder opens a pull request into `SignalGrid_Alpha` and never merges it.**
  The first line of the description is the evidence line for the current head, with
  nothing before it on that line (`AGENTS.md`; `scripts/check-cloud-evidence-head.mjs`
  accepts no other form). The headings of `.github/pull_request_template.md` follow it:

  ```text
  Cloud gate evidence: head <40-hex sha> | preflight exit <n> | verify:breadth exit <n>
  ```

- **A reviewer who did not write the change reviews it.** The review names the
  exact 40-character head sha that it read. A new push is a new head and needs a
  new review.
- **The merge queue lands it, and nobody merges by hand** (`docs/agent/BROKER.md`,
  section 4b). Reviewed pull requests often land together: the queue puts them on
  one batch branch, and that batch is the pull request that merges. To see this, run
  `git log --first-parent -5 origin/SignalGrid_Alpha`.

If you built the change, your part ends with the pull request, its evidence line and
your answers to the review.

## The five conditions of DR-037, all on the current head

1. **The required GitHub checks are green on that head.** DR-037 names one check,
   "Typecheck, build, and proof scaffold". The branch rules now require more. Read
   the live list instead of a copy of it:

   ```bash
   gh api repos/DanFashauer/SignalGrid-Review-Hub/rules/branches/SignalGrid_Alpha \
     --jq '.[] | select(.type == "required_status_checks") | .parameters'
   gh api "repos/DanFashauer/SignalGrid-Review-Hub/commits/<head sha>/check-runs?per_page=100"
   ```

   A check that is queued, cancelled or missing has not passed. A pass on an earlier
   head is not a pass on this one.
2. **`node scripts/preflight.mjs` and `pnpm run verify:breadth` passed on the branch**
   before the push that made this head, and the description shows it. Green checks on
   GitHub are necessary, never sufficient. Name every gate that skipped itself: a skip
   is not a pass.
3. **Every finding is fixed or answered, and every review thread is resolved.** Check
   each finding against the source first. Never resolve a human reviewer's thread that
   you did not address.
4. **The branch has no conflict with `SignalGrid_Alpha` and is up to date with it**,
   because the branch rules require both. Merge mainline in. Regenerate generated
   files with the repository's own tools, never by hand.
5. **No lane approves a pull request, and no lane merges one that is not its to
   merge.** DR-037 limits a lane to the pull requests that it opened or was asked to
   drive. The merge queue is now the narrower rule.

## Which rule applies to the files that change

Classify the whole diff, not the main file. One reserved file in a pull request
reserves all of it. `scripts/check-owner-gated-surfaces.mjs` holds the classifier.

| The change touches | What applies |
| --- | --- |
| Nothing that the classifier matches | The five conditions |
| Only plain tooling under `scripts/` | The five conditions and DR-076 |
| Other safety machinery | It stays the owner's (DR-076, item 1) |
| The decision path | The five conditions and DR-061 |
| An owner-reserved file, or a path on the list in DR-061, rule 2 | It stays the owner's |

### Safety machinery: DR-076 is the stricter rule

DR-037 lets a lane merge safety machinery when its five conditions hold. DR-076 is
narrower. **Where the two differ, DR-076 applies.** Under it, a change lands without
the owner only when all of these are true:

- **Only plain tooling changes.** Everything under `.claude/`, `.github/workflows/`
  and `.githooks/`, the lockfile and workspace files, `.mcp.json`,
  `artifacts/mcp-server/`, `docs/DECISION_RECORDS.md` and the other files that item 1
  names stay the owner's. This skill is one of them.
- **No file from item 2 changes.** That list covers the gates that judge other
  changes: the classifier, the guard registries, the preflight and breadth runners,
  the test-execution gate, the launch and publication-boundary scripts, the merge
  tooling and the decision-path purity gate.
- **The machine check agrees.** It decides from the diff alone and also refuses a
  change that weakens a test or a gate:

  ```bash
  node scripts/check-reviewed-tooling.mjs --base origin/SignalGrid_Alpha --head HEAD
  ```

  Only `reviewed-tooling: eligible` counts. Anything else prints the reasons, and the
  change stays the owner's.
- **The review comes from a different lane than the author**, on the exact head.

The merge note says "merged under DR-076" and quotes the output of that check. If
mainline turns red because of the merge, it is reverted at once and the owner is told.
**Two such reverts within seven days suspend DR-076** (item 7): from then on every
`scripts/` change stays the owner's, until the owner says to resume.

DR-076 still carries the word "PROPOSED" in its heading. Its own text says that it
takes effect when the owner merges the change that carries it and its check runs in
preflight. Read the status line of the record before you rely on it. If you cannot
tell, treat every `scripts/` change as the owner's.

### The decision path: DR-061

`lib/`, the API server and the native ports of the decision engine need all five
conditions and, on the current head:

- an adversarial review by an agent that did not write the change, of the tier that
  DR-061 names, with no unresolved blocking finding. The description quotes the verdict
  and the head that it read. DR-061 also asks for the reviewer's model: put that in the
  run record, because `AGENTS.md` now allows no model name in a pull request;
- an executed counterexample in the description: the command, the line that it printed
  on the base (failing) and the line that it printed on the head (passing);
- the line "DECISION_PATH: merged under DR-061 with check run <id>" under "Owner decision
  needed".

`DecisionEngine.swift` and `AppWorkflows.swift` change only as a literal re-port that
the owner has ruled on in a record.

### What stays the owner's

The launch profile, the launch-claims gate with its two ceiling files, the publication
boundary, the decision records, `docs/agent/objective.json`, `AGENTS.md`, the golden
rules in `CLAUDE.md`, and every file that the classifier calls `OWNER_RESERVED`. No lane lands
these on its own authority. A builder or a reviewer says so on the pull request and
stops.

DR-067 lets the second brain decide items that are marked for the owner, and it lists
what only the owner can do. It never lets a builder decide, and it removes no check.
The decision and its reason are written on the pull request.

## Native clients and shared vectors

The suites of the iOS, Android and desktop clients run in their own workflows, and only
when a path that the workflow names has changed. They may be missing from the required
list, so all required checks can be green while one of these suites is red or still
waiting for a machine. For a change to `native/ios/**`, `native/android/**`,
`native/desktop/**` or `native/shared/**`:

1. Read the check runs of the head by name, not only the required ones.
2. Wait until each client suite that the change starts has passed on that head.
3. If a suite did not run, say so in the description. A Linux run is never proof for a
   device or a simulator.

## The merge hold: `lane/merge-hold`

One branch says whether mainline is frozen. Read the subject of its newest commit:

```bash
git fetch origin lane/merge-hold && git log -1 --format='%cI %s' FETCH_HEAD
```

- **`HOLD`:** nothing lands, and nobody pushes anything that starts CI
  (`docs/LANE_COORDINATION.md`, "The merge hold"). Reading, reviewing and commenting
  go on. Keep the commit local until the hold ends. If a push cannot wait, put
  `[skip ci]` in the message of the newest commit. GitHub then starts no push or
  pull request workflow, so the required checks stay missing on that head: it cannot
  land until a later push, after the hold, has run them. The `ci.skip` push option in
  `docs/LANE_COORDINATION.md` works only on GitLab.
- **`RELEASE`:** open.
- **Anything else, or an error:** treat it as held.

A valid hold has an end:

- `HOLD until <time>` ends at that time, if the time is readable, has a zone, and is at
  most 90 minutes after the commit.
- A `HOLD` without `until` ends 240 minutes after its commit.

**A `HOLD until` with any other time counts as held, not as ended.** That covers a time
more than 90 minutes after the commit, one before the commit, and one that is missing
or cannot be read. Such a hold does not run out: it stays until a new commit replaces it.
The same is true when the time of the commit itself cannot be read.

A valid hold that ran out reads as open, but it is not a release: the lane that set it
is asked to look. `scripts/lib/merge-hold.mjs` has the exact rules.

**Only the brain pushes `HOLD` and `RELEASE`.** It runs on the Mac, whose lane owns the
hold window (`docs/LANE_COORDINATION.md`). Only a new `RELEASE` commit releases a hold.
If you meet a hold, wait for it to end. If it looks wrong or forgotten, raise a hand for
the Mac lane (`pnpm run hand:raise`) and do not write to the branch yourself. Nobody
deletes the branch: its history is the record of every window, and the code reads a
deleted hold as open.

## The merge itself

This part is for the merge queue, or for a session that a record allows to merge.

1. Read the hold.
2. Read the head again, just before the merge.
3. Compare it with the sha in the review and in the evidence line. All three must be
   the same 40 characters.
4. Send that full sha with the merge request to GitHub (its `sha` field), so the merge
   fails if the head has moved.

## Order, when several land in a row

Each landing can move generated files, so land ONE AT A TIME, or as one tested batch.
Never land two changes in parallel that both move the sync manifest. Before each next
one:

1. Merge `SignalGrid_Alpha` into the branch. Do not rebase it.
2. Regenerate on top of the previous landing:

   ```bash
   node scripts/generate-sync-manifest.mjs
   node scripts/check-surface-review-coverage.mjs --write
   ```

   Regenerate the coverage page on a CLEAN index only: resolve every conflict and stage
   everything first. Never edit either file by hand.
3. Resolve a conflict in `docs/agent/LOOP.md` or `docs/agent/EVIDENCE.md` by **keeping
   both sides**. They are records of more than one lane, and a dropped entry is lost.
   Edit the STATE block afterwards, not during the merge.
4. Run both gates again on the merged tree, push (hold permitting), and wait for the
   checks and the review of the NEW head.
5. This applies to a heartbeat or tick pull request too (lesson L12). A counted file
   (`docs/`, `scripts/`, `artifacts/sim-requests/`, `artifacts/sim-results/`; the
   mailbox folders are not counted) may have moved on mainline since the page was
   generated, and a green run does not show that. If one has moved, do steps 1 and 2
   again before the merge.

## After the last one

- **Confirm the landing.** Done means that the commit is on
  `origin/SignalGrid_Alpha`, read with `git ls-remote` and `git log`, not that a merge
  was requested.
- **Record it.** The pull request, the `docs/agent/EVIDENCE.md` entry and the STATE line
  in `docs/agent/LOOP.md` name the merged sha.
- **Ask for one new evidence run, if the sync manifest moved.** The evidence from the
  Mac covers one manifest. Ask the Mac lane ONCE, after the last move, and name the
  final fingerprint. Use the channel that `docs/LANE_COORDINATION.md` gives. A request
  sent earlier runs against a manifest that is already out of date. Until the new
  evidence lands, readiness dimension (b) reads 0
  (`node scripts/check-readiness-figure.mjs`). That is by design, not a fault to work
  around.

## Never

- Never merge your own work, and never approve a pull request.
- Never merge on green checks alone, or on a head that the review does not name.
- Never force-push, never skip the git hooks, never delete a branch.
- Never land a change to the launch profile, the launch-claims gate or the publication
  boundary on a lane's own authority.
- Never land anything, or push anything that starts CI, while the hold reads `HOLD` or
  cannot be read.
- Never write to `lane/merge-hold`. Only the brain does.
- Never set or change a label on a pull request as a builder or a cloud session.
- Never go around a refusal. Say what was refused and who can clear it, and stop.
