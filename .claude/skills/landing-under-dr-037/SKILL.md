---
name: landing-under-dr-037
description: Use when a green product merge request is about to be merged, or several in a row — before the merge, and before deciding the order they land in. GitLab flow: the Mac merge queue lands, Second's review names the head sha.
---

# Landing a product merge request under DR-037 (GitLab)

DR-037 (owner-directed 2026-09-12) moved the merge button from the owner to the
lanes: *"I didn't want that on me."* The authority is conditional, and the
conditions are the whole record. `docs/LANE_COORDINATION.md` protocol item 7 is
the short form. The forge is GitLab (project `DanFashauer/signalgrid-review-hub`,
default branch `SignalGrid_Alpha`); the flow below is the one on #70 and #116, and
`docs/agent/MAC_STEWARD.md` and `docs/agent/CLOUD_PROPOSER.md` are the runbooks.

## Who does what

- **Builders and the cloud lane open merge requests; they never merge.** The
  cloud lane never labels, merges or approves. A cloud session opens its MR with
  the push itself, not an API call:

  ```bash
  git push -o merge_request.create -o merge_request.target=SignalGrid_Alpha \
    -o merge_request.title="<narrative subject>" origin <branch>
  ```

  Add `-o merge_request.draft` for a draft (`docs/agent/WORKER_BRIEF.md`). Check
  the push output for `View merge request`: without it no MR was opened (a
  multi-line `-o merge_request.description` fails this way, silently). For a
  one-commit branch GitLab takes the MR text from the commit message.
- **Review is read-only and posted as notes on the MR.** Local and cloud
  reviewers each post findings (or "no findings") with the commands run and their
  exit codes. The review that counts names the **head sha** it read; a note for an
  earlier head is not a review of this one. Review can run while the hold is on.
- **Second decides the merge** (#70, stage 6): after the reviews, on the evidence,
  with the reason recorded on the MR. There is no GitLab auto-merge for brain
  merge requests.
- **The Mac merge queue lands it.** `merge-tick` merges a non-draft MR as soon as
  its pipeline on the current head is green and no review finding is unresolved
  (`docs/agent/MAC_STEWARD.md`, step 3). The cloud never merges.

## The merge hold: `lane/merge-hold`

One branch records whether mainline is frozen. Read its tip subject
(`git log -1 --format=%s origin/lane/merge-hold`):

- starts with `HOLD` — mainline is frozen. **Do not push and do not start a
  pipeline.** If a push cannot wait, add `-o ci.skip`.
- starts with `RELEASE` — open.
- unreadable, absent-by-error, or neither — counts as held. (A deleted hold reads
  as open, which is why nobody deletes it.)

Only the brain pushes HOLD and RELEASE. A HOLD carries a lease:
`HOLD until <ISO-8601 time with offset or Z> <reason>`, at most 90 minutes from
the commit, so a lost RELEASE cannot freeze mainline for good. A hold scopes to
the brain's job; review keeps going during it.

## The conditions — all of them, on the CURRENT head

1. The merge request pipeline has **passed on that head**. Read the pipeline for
   the head sha. A pass on an earlier head is not a pass on this one.
2. `node scripts/preflight.mjs` and `pnpm run verify:breadth` passed **locally on
   the branch**, before the push that produced that head, with the summaries
   quoted in the MR description or in `docs/agent/EVIDENCE.md`. CI green is
   necessary, never sufficient (CLAUDE.md, "Before you push").
3. Every review discussion is resolved, and every finding was verified against
   the source and then fixed or answered with the reason. A human reviewer's
   discussion is never resolved by a lane unless the lane addressed it.
4. The MR is not conflicted with `SignalGrid_Alpha`. A conflict is merged in and
   regenerated files are regenerated with the repo's own tooling.
5. Nobody approves, nobody merges a change to the launch profile, the
   launch-claims gate or the publication boundary (list those on #116 for the
   owner), and nobody deletes a branch. No force-push, no `--no-verify`.

DR-067: the brain decides and records owner-marked items it can physically do;
merge-or-close is decided on the same evidence, with the reason written on the MR.
See the record for what stays the owner's. Never-approve and never-bypass stay.

A SAFETY_MACHINERY MR (`scripts/**`, `.gitlab-ci.yml`, fixtures) may be merged
under the same conditions, and the MR description says so under "Owner decision
needed" as "merged under DR-037" with the pipeline id.

A DECISION_PATH MR may be merged under DR-061 only when, on the CURRENT head, the
conditions hold AND an adversarial review by an Opus-tier agent that did not
author the change found no unresolved blocking finding AND the description quotes
an executed counterexample (the command, its failing line on the base, its
passing line on the head). DR-061 rule 2's paths stay the owner's merge whatever
their category: `docs/DECISION_RECORDS.md`, `docs/agent/objective.json`, the
launch profile, the launch-claims gate and its two ceiling ratchets, the
publication boundary, every path `scripts/check-owner-gated-surfaces.mjs`
classifies OWNER_RESERVED, CLAUDE.md's golden rules, and `DecisionEngine.swift` /
`AppWorkflows.swift` outside a literal re-port the owner has ruled on in a record.

## Native client and shared-vector MRs

A merge request that changes `native/shared/**`, `native/android/**`,
`native/desktop/**` or `native/ios/**` must show its client suites passing on the
current head, as far as the GitLab pipeline runs them today. Only the smoke and
validation jobs exist in `.gitlab-ci.yml`; the iOS, desktop, Android and firmware
jobs are not ported yet (#167 G4). Where the pipeline does not run a suite, the
MR description says so and quotes the local run — do not read a green pipeline as
coverage it does not have.

## The merge call

Merge with the **full 40-character head sha** (`sha` on the GitLab merge call).
Re-read the head immediately before the call and merge that exact string, so the
merge fails if the head moved after the review.

## Order, when several land in a row

Each landing moves generated files, so they land ONE AT A TIME, and the next one
is rebuilt on top of the last:

1. Merge `SignalGrid_Alpha` into the branch — never rebase, never force anything.
2. Regenerate ON TOP of the previous landing:
   ```bash
   node scripts/generate-sync-manifest.mjs
   node scripts/check-surface-review-coverage.mjs --write
   ```
   Regenerate the coverage page on a CLEAN index only. Never hand-edit either file.
3. Resolve a conflict in `docs/agent/LOOP.md` or `docs/agent/EVIDENCE.md` by
   **keeping both sides**. They are append-only records of two lanes; a dropped
   entry is a lost record, and the STATE block is edited afterwards, not during
   the merge.
4. Re-run `node scripts/preflight.mjs` and `pnpm run verify:breadth` on the merged
   tree, push (hold permitting), and wait for the pipeline on the NEW head before
   the review is re-read and the merge is made.
5. This applies to a brain or heartbeat MR too (lesson L12): a counted surface
   (`docs/`, `scripts/`, `artifacts/sim-requests/`, `artifacts/sim-results/` — the
   mailbox trees are not counted) may have moved on mainline since the page was
   generated. A green merge-ref pipeline is not proof of this: check whether
   mainline has moved a counted surface, and if so merge `SignalGrid_Alpha` in and
   regenerate (step 2) before merging.

## After the last one

The manifest has moved N times; the Mac's evidence covers the first of them. Ask
the Mac lane for **ONE** re-mint, after the last manifest move, naming the final
fingerprint, through the lane's current channel (see `docs/LANE_COORDINATION.md`;
the mailbox-PR path is being retired, #167 G5):

```bash
pnpm run lane:deliver send "<subject>" "<body>"     # positional; flags here become the subject (see the 2026-11-01 EVIDENCE lesson)
```

Readiness dimension (b) reads 0 until that re-mint lands — by design
(`node scripts/check-readiness-figure.mjs`), not a regression to work around. One
request per batch: a queued request runs the moment the Mac's checkout returns to
`SignalGrid_Alpha`, so a request written early runs against an intermediate
manifest and cannot be superseded afterwards.

## Never

- Never merge on a green pipeline alone — condition 2 is the local half.
- Never merge on a head you have not re-read, or one the review does not name.
- Never push or start a pipeline while `lane/merge-hold` reads HOLD (use
  `-o ci.skip` if you must push).
- Never approve an MR, label it, delete a branch, or merge a launch-profile,
  launch-claims or publication-boundary change; those stay the owner's unless
  DR-067 says otherwise (read the record; no check is bypassed either way).
- Never hand-edit `artifacts/sync/live-sync-manifest.json` or
  `docs/agent/SURFACE_REVIEW_COVERAGE.md`.
- Never land two MRs in parallel that both move the manifest.
- Never close a landing without the record: the MR description, the
  `docs/agent/EVIDENCE.md` entry and the LOOP STATE line each name the merged sha.
