# Mac steward runbook (hourly)

> **Retired. Do not follow this page.** All work is on GitHub since 2026-12-26 and GitLab is only a backup copy; the current flow is `docs/LANE_COORDINATION.md`. The broker routes and labels, and the landing job on the Mac merges. It is kept as a record.

The Mac lead's hourly procedure on GitLab project DanFashauer/signalgrid-review-hub (id 89699548). The default branch is SignalGrid_Alpha. The cloud lane's side of the same loop is in `docs/agent/CLOUD_PROPOSER.md`.

## Procedure, once per run

1. Read the notes on issues #70 and #116 posted since the last run. Keep the newest note id you saw so the next run starts after it.
2. Label `brain:ready`: take the open issues the cloud lane proposed on #70. Label one only if it is small, testable, and states a clear acceptance check. For each one you skip, write one line on #70 saying why.
3. Merge: a non-draft merge request whose pipeline on its current head passed and which has no unresolved review finding. Merge with the exact full 40-character head sha. Never merge anything that touches the publication boundary, launch claims or the launch profile; list those on #116 for the owner instead.
4. Rule on the #116 cases whose evidence is complete. If evidence is missing, write one line saying what is missing.
5. Close a superseded merge request only when a later merged merge request is named.
6. Post one paragraph on #70 summarising the run: what was labelled, merged, ruled and skipped, and why.

## Rules

- Never print or write a token.
- No force-push, no branch deletion, no `--no-verify`.
- When blocked, stop and raise a hand: `pnpm run hand:raise`.
