# GitLab brain delivery — Mac runbook

The repository moved to GitLab (`https://gitlab.com/DanFashauer/signalgrid-review-hub`, private).
This branch lets the second brain on the Mac publish its own **draft merge request** there,
unattended, with every existing safety gate kept. Only the forge transport changed.

## What changed

- `scripts/lib/forge.mjs` — one small module. It detects the forge from `origin` (the canonical
  GitLab project in ssh **or** https form, case-insensitive, optional `.git`; GitHub otherwise) and,
  on GitLab, creates a draft MR for an already-pushed branch, lists open MRs, finds the MR for a
  head branch, reads one, comments, and does the GET-only publication readback the tick needs.
  It fails closed: no token, a non-2xx answer, an unparsable body, a record from another project
  or a fork, a page set that does not prove its last page, or a readback that does not match is an
  error — never "no open work". `node scripts/lib/forge.mjs --self-test`.
- `scripts/mac/brain-proposal-pr.mjs` (publisher) — the origin check accepts the GitLab project;
  on GitLab the proposal is a draft MR into `SignalGrid_Alpha`, and its URL is reported only after
  reading back branch, target, sha and draft state. GitHub keeps `gh pr create` unchanged.
- `scripts/mac/lane-tick.sh` — the d3 publication step: the trusted-git origin check accepts the
  GitLab project (one destination, push URL identical); MR existence and the after-publication
  readback come from `forge.mjs publication-readback` (MR open, exact sha, exact file list, commit
  parent = replay base, branch head, and the published tree from the local object). `gh` is not
  needed on GitLab. `scripts/lib/forge.mjs` joined the pinned `DEPENDENCIES`.
- `scripts/mac/build-tick.sh` — in-flight list and the PR step use `forge.mjs` on GitLab, run from
  the copy at the pinned mainline sha (never the build clone's). `gh` is not required on GitLab.
- `scripts/mac/gh-pr.mjs` — refuses on a GitLab origin and names the forge command instead.

## The token

GitLab needs a personal or project access token with `api` scope on the project.
`forge.mjs` reads it at call time from `GITLAB_TOKEN`, or, when that is unset (launchd), from:

```bash
mkdir -p ~/.config/signalgrid && chmod 700 ~/.config/signalgrid
umask 077 && pbpaste > ~/.config/signalgrid/gitlab-token   # paste the token first; no echo, no history
chmod 600 ~/.config/signalgrid/gitlab-token
```

The file must be a regular file owned by you with no group/other bits; anything else is refused.
The token is sent only as the `PRIVATE-TOKEN` header to `gitlab.com/api/v4`; it is never in argv,
a URL, a log line or an error message. Model sessions run by the build tick have `GITLAB_TOKEN`
removed from their environment and `node scripts/lib/forge*` on their deny list (see Remaining risks).

## What the Mac must do once reachable

1. **Point origin at GitLab** (if not already): `git remote set-url origin git@gitlab.com:DanFashauer/signalgrid-review-hub.git`
   (ssh with a deploy key that has write access) or the https form. Exactly one fetch URL and no
   different push URL — the publisher and the tick refuse anything else. With https, git itself
   needs a credential for the push (for example the macOS keychain helper in your *global* config;
   the tick refuses credential settings in the repository's local config).
2. **Get the code**: pull `SignalGrid_Alpha` once this MR has landed (or check out
   `claude/gitlab-brain-delivery` to try it before landing).
3. **Place the token file** (above).
4. **Re-approve the pinned files.** This branch changes files the brain publication activation pins,
   so the current activation reads stale until it is re-sealed:
   - `pnpm run brain:activation-check` — says which pins are stale (read-only).
   - `pnpm run brain:activation-print` — prints the activation file that would be current and the
     one command that writes it; run that command yourself (it is the one-time owner re-approval).
   Pinned files this branch changes: `scripts/mac/brain-proposal-pr.mjs`, `scripts/mac/lane-tick.sh`,
   and the new pinned dependency `scripts/lib/forge.mjs`. Not changed: `publication-gitleaks.toml`,
   `host-verification-lock.sh`, `check-owner-gated-surfaces.mjs`, `tick-runtime.mjs`, `is-main.mjs`,
   `scratch-git.mjs`, `.githooks/pre-push`.
5. **Re-install the tick**: `bash scripts/mac/install-launchd.sh`, then `bash scripts/mac/install-launchd.sh --status`
   (and `bash scripts/mac/install-build-tick.sh` if the build tick is used).
6. The brain then picks up issue #2 (label `brain:ready`) on its next ticks and publishes a draft MR.

Check after the first publication: the tick's RESULT line reads
`verified brain publication: https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/N`.
Anything else (`readback required`, `unavailable`) is a stop, not a retry.

## Not ported (still GitHub-only)

- Lane mailbox and lane delivery: `scripts/lane-deliver.mjs:745` (`gh auth status --hostname github.com`),
  `:781` (GitHub compare URL), `:810` (comment on mailbox PR #2536, `docs/agent/lane-mailbox.json:3`).
- `scripts/mac/lane-tick.sh:525` — a raised hand for a refused lane delivery links a GitHub compare/PR URL.
- `scripts/mac/lane-tick.sh:1017` — the GitHub `gh pr create --fill` arm for `mac/tick-*` result branches
  (GitLab now has its own arm just above it, through `forge.mjs open-or-update`).
- `scripts/mac/lane-tick.sh:1065` and `scripts/mac/estate-queue.mjs:131` — the estate queue (multi-repository,
  `gh api`); it is skipped when `gh` is absent.
- `scripts/mac/resume-lane.sh:139` — checks `gh auth status`.
- `scripts/mac/gh-pr.mjs` — GitHub only (refuses on GitLab; its only caller, the build tick, has a GitLab path).
- `scan:estate` (CLAUDE.md) only counts siblings whose origin is a github.com URL.

## Remaining risks

- **The token file is readable by any process running as your account.** What is hardened: model sessions run
  with `GITLAB_TOKEN` removed and `SIGNALGRID_NO_FORGE_TOKEN=1`, under which `forge.mjs` loads no token at all;
  their deny list blocks any spelling of `forge.mjs` and reads or edits of `~/.config/signalgrid`. The build
  tick's install, preflight and breadth runs over a worker-patched tree get the same marker and no `GITLAB_TOKEN`.
  Each forge call the tick makes runs a fresh copy of `forge.mjs` checked against the pinned mainline blob.
  What is not closed: worker code run by the gates, or a session that escapes its deny list, can still open the
  token file directly (a plain read needs no `forge.mjs`). This is the same residual class the repository already
  documents for on-disk SSH keys. The permission rules and environment scrub are not an OS sandbox. A
  project-scoped token with the least scope (`api` on this project only, short expiry) limits the damage.
- GitLab computes an MR's diff asynchronously. The readback waits a bounded time for a non-empty file
  list; if GitLab is slower, the tick records `readback required` and does not retry the publication.
- The live transport was proven from a cloud session against the real project: draft MR created, read
  back, listed, commented, closed, and the publication readback read !5 (22 files, one page) and !4
  (106 files over two pages). Nothing has been run on the Mac yet.
