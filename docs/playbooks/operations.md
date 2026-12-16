# Operations / chief of staff playbook

Roles: program-manager, records-archivist, agent-ops-economics, mac-lane-steward, release-engineer
(see [`docs/agent/org-roster.json`](../agent/org-roster.json)).

## Duties

- Keep the queue moving: every open issue has a lane, the brain has 2–3 staged tasks, stale streams are
  finished or handed to another lane.
- Every 4 hours the heartbeat (`second-tools/heartbeat.py`) proposes new work as `proposal` issues with a
  `dept:` label; operations turns recent merges and failures into playbook lessons the same way.
- Model order for every lane: the brain's local Bonsai first, then OmniRoute, then cloud models.

## Merge gate

The status board and dashboard issues match what is live, and nothing stale is left claimed.

## Lessons

- 2026-12-16 — A paused CI job that waits on a hold is not using the host; gate on running VMs or test
  processes, not on parked jobs. Why: a hold blocked the very install it was set for. Evidence: #388.
- 2026-12-11 — Measure output (last completed build), not the absence of errors. Why: zero brain builds
  for 55 hours went unseen. Evidence: #70.
