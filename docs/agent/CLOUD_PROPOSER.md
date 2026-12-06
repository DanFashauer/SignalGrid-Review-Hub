Run as: /loop 1h Follow docs/agent/CLOUD_PROPOSER.md

# Cloud proposer runbook (hourly)

The cloud lane's hourly procedure on GitLab project DanFashauer/signalgrid-review-hub (id 89699548). The Mac steward's side of the same loop is in `docs/agent/MAC_STEWARD.md`.

## Procedure, once per run

1. Read the open issues. Pick the small, testable ones that carry a clear acceptance check and propose them for `brain:ready` in one note on #70, each with its acceptance check in one line.
2. Review the open brain merge requests whose current head has no cloud review note. Post the findings (or "no findings") with the commands run and their exit codes.
3. Read any reply on #70 and #116 and act only on what is inside the cloud lane's rules.

## Rules

- Never label, merge or approve.
- Never print or write a token. No force-push, no branch deletion, no `--no-verify`.
- Respect the rate limit of 3 API calls per minute and the merge hold: no pipeline while `lane/merge-hold` reads HOLD.
