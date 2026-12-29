# Self-healing CI — how a red merge request gets fixed without anyone asking

> **Retired. Do not follow this page.** All work is on GitHub since 2026-12-26 and GitLab is only a backup copy; the current flow is `docs/LANE_COORDINATION.md`. A cloud builder repairs its own pull request after a review objection or a failed check; the `commander-cycle` script it used is removed. It is kept as a record.

Owner direction, 2026-12-15: the brain runs 24/7; sessions talk through the dashboard
(#190, #167) and the brain, never through chat; nobody should have to prompt a session.
This page is the procedure the hourly cloud run follows for red merge requests. It is
the "fail → triage → fix → re-run → limited retries → escalate" loop, with the brain
still deciding everything that is not a cloud lane's own branch.

## Who fixes what

| Red MR from | What happens |
| --- | --- |
| a cloud lane (`claude/`, `claude/offload-`) | The hourly cloud run fixes it: up to **2 attempts**, then escalates. |
| the brain, Codex, Second | Routed back to that lane with a note on the work item's ticket. The cloud never edits another lane's branch. |

## One attempt

1. Sort each red MR: FIX (a cloud lane's branch with an attempt left), WAIT, RERUN, ROUTE (another
   lane's branch) or ESCALATE. No script does this sorting since `commander-cycle` was retired (#1456).
2. For a FIX: reproduce the failing gate locally on the MR head, fix the cause, run
   `node scripts/preflight.mjs` and `pnpm run verify:breadth`, then push.
3. Leave an MR note that starts `Self-heal attempt N/2 on <40-hex head pushed>` with the gate
   that failed and what changed. The notes are the memory: a fresh session counts them.
4. WAIT means an attempt is already on this head; let its pipeline finish.
5. RERUN means the MR description's evidence line already names the head: the pipeline only read
   the description before it was rewritten.
   Start one fresh merge request pipeline and leave an MR note that starts
   `Evidence rerun on <40-hex head>`. Do not re-run the gates, and count no attempt.

## When it stops

- Two attempts used, or the attempt history could not be read: ESCALATE. The run posts one
  `Self-heal escalation !N on <head>` note on #167 per head and the cloud stops retrying.
  Unknown history never buys another try.
- Owner-gated files in the fix (the classifier in `scripts/check-owner-gated-surfaces.mjs`):
  the fix is still pushed, but the merge stays with the owner, as before.
- Never: force-push, `--no-verify`, skipping a gate, or changing the gate to go green.
