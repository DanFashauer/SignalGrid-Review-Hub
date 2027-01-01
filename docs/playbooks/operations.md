# Operations / chief of staff playbook

Roles: program-manager, records-archivist, agent-ops-economics, mac-lane-steward, release-engineer
(see [`docs/agent/org-roster.json`](../agent/org-roster.json)).

## Duties

- Keep the queue moving: every open issue has a lane, the brain has 2–3 staged tasks, stale streams are
  finished or handed to another lane.
- Every 4 hours two scheduled cloud jobs, the R&D Scout and the Strategist (see
  [`docs/agent/BROKER.md`](../agent/BROKER.md)), propose new work as proposal issues with a department label.
  Lessons from recent merges and failures go into [`docs/agent/LESSONS.md`](../agent/LESSONS.md).
- Model order for every lane: the brain's local Bonsai first, then OmniRoute, then cloud models.

## Brain changes and the exam

The brain has a small exam that stays on the Mac (ticket #1577). Nothing starts it by itself: whoever installs a
brain change runs it.

- **Run it before and after** a change to the local model or its settings, to the prompt or rules of the local
  coding worker, to the history or feedback that worker is shown, or to its step or time limits.
- **Not needed** for other changes (finding, handing out or landing work, dashboards, cloud model prompts): the
  exam does not measure them.
- **Every note that reports an installed brain change has one line:** `Exam: better, same or worse (before, after)`,
  or `Exam: does not apply, because <one sentence>`.
- Limits: three tasks, one or two runs each, local model only. One run is weak evidence.

## Merge gate

The status board and dashboard issues match what is live, and nothing stale is left claimed.

## Lessons

- 2026-12-16 — A paused CI job that waits on a hold is not using the host; gate on running VMs or test
  processes, not on parked jobs. Why: a hold blocked the very install it was set for. Evidence: #388.
- 2026-12-11 — Measure output (last completed build), not the absence of errors. Why: zero brain builds
  for 55 hours went unseen. Evidence: #70.
