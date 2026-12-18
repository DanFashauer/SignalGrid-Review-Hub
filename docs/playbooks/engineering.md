# Engineering & R&D playbook

Roles: principal-engineer, qa-engineer, security-engineer, sre, devex-tooling-engineer, web-engineer,
mobile-native-engineer, desktop-engineer, api-contract-architect, data-persistence-engineer,
performance-engineer, agent-platform-engineer (see [`docs/agent/org-roster.json`](../agent/org-roster.json)).

## Before you build

- Read [`CLAUDE.md`](../../CLAUDE.md) and [`AGENTS.md`](../../AGENTS.md); the decision core is deterministic
  and fixture-backed, and `docs/PURPOSE.md` § 3 outranks everything else.
- Run the touched tests first, then `node scripts/preflight.mjs` and `pnpm run verify:breadth` on the exact head.
- Heavy gates share one Mac: run them only when the brain is idle and no CI job is waiting.

## Merge gate

Unit and touched tests pass, preflight and breadth pass on the head, and a reviewer who is not the author
(a different model where possible) checks security and logic.

## Lessons

- 2026-12-16 — A queued brain job counts as busy: never start a preflight while one waits. Why: the brain
  defers while host verification runs, so both stall. Evidence: #388 check-in.
- 2026-12-16 — A detached child started from a launchd job dies when the job ends; run it in the foreground
  with a time cap. Why: the brain feeder silently never ran. Evidence: #390.
- 2026-12-15 — A new top-level directory under `artifacts/`, `tools/` or `native/` needs the launch-profile
  check on the merge result. Why: !253 turned mainline red. Evidence: !253.
- 2026-12-12 — An INCONCLUSIVE (host-starved) bench says the Mac was overloaded, not that the code is slow;
  find the load, never relax the bench. Evidence: preflight-watch.
- 2026-12-06 — Brain tasks declare only files a worker may edit; a declared `.yml` was refused and killed
  the build. Evidence: #138.
- 2026-12-05 — GitLab allows 100 API requests per minute per user, shared with the brain; stay quiet on the
  API while a brain build publishes. Evidence: lost build on 2026-12-05.
