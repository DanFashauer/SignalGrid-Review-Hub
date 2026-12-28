# GitLab brain delivery — Mac runbook

> **Retired. Do not follow this page.** All work is on GitHub since 2026-12-26 and GitLab is only a backup copy; the current flow is `docs/LANE_COORDINATION.md`. Following it would point the Mac at the backup. It is kept as a record.

The repository lives on GitLab (`https://gitlab.com/DanFashauer/signalgrid-review-hub`, private).
Since !6 landed on `SignalGrid_Alpha` (2026-12-04), the second brain on the Mac can publish its own
merge request there unattended. This page says what publishes, what needs a token and what does not,
what the owner does on the Mac, and what is still GitHub-only.

## How a brain job is published (no token)

`scripts/mac/brain-proposal-pr.mjs --publish`, run by the lane tick (`scripts/mac/lane-tick.sh`, step d3),
publishes with **one SSH `git push`** of `brain/job-<id>` carrying GitLab merge-request push options, using
the Mac account's existing SSH key. The tick reads the result back from Git refs only:
`git ls-remote origin refs/heads/brain/job-<id>` and `refs/merge-requests/*/head`. No API call and no token is
on this path. Every existing gate (privacy clearance, scanner, ordinary pre-push hook, the attempt record, one attempt
per job) is unchanged.

Known limit, stated in `lane-tick.sh` itself: a refs-only read cannot see a request's state or target
branch. The tick's attempt record refuses a second attempt for the job, so a closed or retargeted request at the published
commit is not a case the tick can reach.

## What needs a token (the build tick only)

`scripts/mac/build-tick.sh` lists open merge requests and opens or updates its own draft MR through
`scripts/lib/forge.mjs` (GitLab REST v4). That needs a token with `api` scope on this project, read at call
time from `GITLAB_TOKEN` or, under launchd, from a private file:

```bash
mkdir -p ~/.config/signalgrid && chmod 700 ~/.config/signalgrid
umask 077 && pbpaste > ~/.config/signalgrid/gitlab-token   # paste the token first; no echo, no history
chmod 600 ~/.config/signalgrid/gitlab-token
```

`forge.mjs` refuses a token file that is a symlink, not yours, group/other readable, or in a directory
that is group/other writable. The token is sent only as the `PRIVATE-TOKEN` header to `gitlab.com/api/v4`;
it is never in argv, a URL, a log line or an error message. Each call the build tick makes runs a fresh
copy of `forge.mjs`, taken from the pinned mainline commit and checked against that blob.
If you do not use the build tick, you do not need the token.

`forge.mjs` is not a dependency of any Mac-pinned file. The publisher and the lane tick do not load it.

## What the owner does on the Mac after !6 (from !6's "After merge")

1. Move the checkout's `origin` to this project and fast-forward `SignalGrid_Alpha`.
   For publication the remote must be the SSH form with a key that can push:
   `git@gitlab.com:DanFashauer/signalgrid-review-hub.git`.
2. Reinstall the lane tick: `bash scripts/mac/install-launchd.sh`, then `bash scripts/mac/install-launchd.sh --status`.
3. Re-approve the pinned publisher, tick and dependencies in your own Terminal:
   `pnpm run brain:activation-check` shows which pins are stale (read-only);
   `pnpm run brain:activation-print` prints the activation file that would be current and the one command
   that writes it. Running that command yourself is the re-approval.
4. Re-freeze the brain's controller, as !6 describes.
5. Only if you use the build tick: place the token file above and run `bash scripts/mac/install-build-tick.sh`.

The brain then picks up `brain:ready` issues (#2 and the migrated #3–#25). A verified publication shows in the
tick's RESULT line as `verified brain publication: https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/N`.
Anything else (`readback required`, `unavailable`) is a stop, not a retry.

This branch (!5) leaves every pinned file byte-identical to `SignalGrid_Alpha`, so it adds no re-approval.

## Still GitHub-only or missing

- Results branches: `scripts/mac/lane-tick.sh:1003-1004` opens the PR for `mac/tick-*` with `gh pr create`, which
  does nothing on GitLab. !7 had to be opened by a session. Pinned file; proposed to Second on !5.
- Estate queue: `scripts/mac/lane-tick.sh:1052` and `scripts/mac/estate-queue.mjs:131` (`gh api`, skipped when gh is absent).
- `scripts/mac/lane-tick.sh:525` — a raised hand for a refused lane delivery links a GitHub compare/PR URL.
- Lane mailbox and delivery: `scripts/lane-deliver.mjs:745` (`gh auth status`), `:781` (compare URL), `:810`
  (mailbox PR #2536, `docs/agent/lane-mailbox.json:3`). On a GitLab origin lane-deliver holds with exit 7 by design.
- `scripts/mac/resume-lane.sh:139` checks `gh auth status`. `scripts/mac/gh-pr.mjs` is GitHub-only and refuses on GitLab.
- `scan:estate` counts only siblings whose origin is a github.com URL.
- Owner settings this page cannot change: the GitLab project's default branch is `main` (the repo-link gates
  pin `SignalGrid_Alpha`); the scheduled-routines gate reads retired-lane evidence from the terminated GitHub
  repository (`docs/agent/scheduled-routines.json:58`).

## Remaining risks

- The token file (build tick only) is readable by any process running as your account. Model sessions run with
  `GITLAB_TOKEN` removed and `SIGNALGRID_NO_FORGE_TOKEN=1`, under which `forge.mjs` loads no token. Their deny list
  blocks any spelling of `forge.mjs` and reads or edits of `~/.config/signalgrid`. The build tick's install,
  preflight and breadth over a worker-patched tree get the same marker. A plain read of the file by worker code or
  an escaped session is not closed (the same residual class as on-disk SSH keys; not an OS sandbox). Use a
  least-scope, short-expiry project token.
- The publication readback is refs-only (see above). An API read of the request's state and target would need the
  token on the lane-tick path and would make `forge.mjs` a pinned dependency. It is offered to Second on !5, not done.
