# Cloud proposer runbook (hourly)

> **Retired. Do not follow this page.** All work is on GitHub since 2026-12-26 and GitLab is only a backup copy; the current flow is `docs/LANE_COORDINATION.md`. The scheduled cloud builders, reviewers and the scout do this work now. It is kept as a record.

The cloud lane's hourly procedure on GitLab project DanFashauer/signalgrid-review-hub (id 89699548). The Mac steward's side of the same loop is in `docs/agent/MAC_STEWARD.md`.

## Procedure, once per run

1. Read the open issues. Pick the small, testable ones that carry a clear acceptance check and propose them for `brain:ready` in one note on #70, each with its acceptance check in one line.
   Every acceptance check must be verifiable from the diff and the commands it names (a test that fails when an expected value is changed, a count, a command that exits 0). Never ask for something to be quoted in the merge request text: the brain's publisher cannot write MR text, so review-tick holds every such MR (!99, 2026-12-07).
   A brain task may create new files only under `docs/`, `src/`, `web/`, `apps/`, `packages/`, `test/`, `tests/`, `public/`, `assets/` or `artifacts/signalgrid-{app,desktop,mobile-pwa}/src/` (`NEW_PUBLIC_DIRECTORY` in `scripts/mac/brain-proposal-pr.mjs`); a new file anywhere else, such as `native/ios/`, is refused at publication with no retry (#139, 2026-12-07). Such work is session work, or the task edits existing files only.
2. Review the open brain merge requests whose current head has no cloud review note. Post the findings (or "no findings") with the commands run and their exit codes.
3. Read any reply on #70 and #116 and act only on what is inside the cloud lane's rules.

## Rules

- Never label, merge or approve.
- Never print or write a token. No force-push, no branch deletion, no `--no-verify`.
- Respect the rate limit of 3 API calls per minute and the merge hold: no pipeline while `lane/merge-hold` reads HOLD.
