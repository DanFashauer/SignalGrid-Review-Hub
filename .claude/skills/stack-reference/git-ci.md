# Git, GitLab merge requests and CI — the commands the hooks refuse and the names that differ

The default branch is `SignalGrid_Alpha`, not `main`. `.claude/hooks/block-dangerous.sh`
denies `git reset --hard`, `git stash`, `--force`/`-f` pushes and `--no-verify` at
PreToolUse (quoted spans are stripped first, so only an INVOCATION trips it — a commit
message that mentions the command does not). `.claude/settings.json` adds
`Bash(git stash *)`. CLAUDE.md: destructive git is ask-first; done means the commit is
visible via `git ls-remote`. `docs/LANE_COORDINATION.md` governs how two lanes share a
branch. Forge sections rewritten for GitLab 2026-12-07 (flow: #70, #116).

## Local git

1. **SAYS** "Revert everything to the last commit: `git reset --hard`."
   **BREAKS** BANNED — hook-denied, and it destroys the other lane's unsaved batch edits
   along with yours.
   **DO** save the patch first: `git add -A -N && git diff HEAD > "$TMPDIR/patch"`; then
   discard by NAMED path: `git restore --worktree --staged -- <paths>`. To catch up to
   origin: `git fetch origin` then `git merge --ff-only origin/SignalGrid_Alpha`.
2. **SAYS** `git stash` / `stash list` / `stash pop` / `stash drop`.
   **BREAKS** BANNED in all forms (hook, settings, CLAUDE.md "no stash-to-dodge"). The stash
   stack is also SHARED across every worktree and every concurrent session — a `pop` can
   take another session's changes.
   **DO** commit a WIP on the branch (follow-up commit later — never amend once pushed), or
   open a second worktree with the native `EnterWorktree` tool. `git switch` already carries
   non-conflicting changes across branches.
3. **SAYS** "Diff of what is changed but not staged: `git diff`."
   **BREAKS** a staged change is invisible to it. PR #366's `emitter.ts` and the shared
   `scripts/lib/sanitize.mjs` (staged as a new file) were both lost this way on 2026-09-01.
   **DO** `git add -A -N && git diff HEAD` (intent-to-add makes untracked files visible;
   `HEAD` includes staged), then compare the patch's file list against the claimed changes
   BEFORE writing the description.
4. **SAYS** "Checkout a single file from another branch: `git checkout <branch> -- <file>`"
   (and `git restore <file>` used the same way).
   **BREAKS** CLAUDE.md: never inside a sandbox holding unsaved batch edits — it discards them
   along with whatever you meant to undo.
   **DO** inspect without touching the tree: `git show <branch>:<path>`, `git diff <branch>
   -- <path>`. Only after the batch is committed, `git restore --source=<branch> -- <path>`.
   To test a guard, plant a self-test string in a COPY of the file.
5. **SAYS** "Commit all your tracked files: `git commit -am "…"`."
   **BREAKS** LANE_COORDINATION standing hazard: `validate-sim-macos.sh` runs `pnpm add -w`
   and rewrites `package.json` / `pnpm-lock.yaml` with darwin binaries on the Mac; `-a`
   commits the rewritten manifests, and CI then fails on `Install dependencies`.
   **DO** `git status --porcelain` first; stage by path; never `-a`/`-A` after a harness run.
   If the manifests were rewritten: restore them FIRST, then `pnpm install --lockfile-only`,
   then stage.
6. **SAYS** `git commit --amend -m`, `git commit --amend --no-edit`, `git push origin --delete
   <branch>`, `git branch -D`.
   **BREAKS** CLAUDE.md "Ask before: destructive git (force-push, history rewrite, branch
   deletion)"; `git push --force`/`-f` is hook-denied.
   **DO** fix with a follow-up commit. Amend only a commit that `git log origin/<branch>..HEAD`
   PROVES is still local. Never delete a branch (a landed `brain/job-*` or `lane/*` branch is kept for the
   brain's bookkeeping); ask the owner, or use the reviewed prune script's dry run and
   read its plan first.
7. **SAYS** "Apply commits of the current branch ahead of the specified one: `git rebase
   <branch>`."
   **BREAKS** LANE_COORDINATION rule 3: base movement is absorbed by MERGE into the lane branch
   (prefer the deeper implementation, verify file by file, keep both when complementary).
   A rebase rewrites SHAs the other lane may already hold.
   **DO** `git fetch origin --prune` then `git merge --ff-only origin/SignalGrid_Alpha` (a
   plain merge when diverged). Rebase only commits `git log origin/<branch>..HEAD` shows are
   unpublished.
8. **SAYS** Conventional Commits — "commits MUST be prefixed with a type": `feat(ui)!: …`.
   **BREAKS** this repo's convention is a narrative subject that names the evidence and any
   SHARED SURFACE touched (LANE_COORDINATION rule 2: announce in the commit, not just the
   mail). Adopting `type:` prefixes is a doctrine change for the owner, not a lane's call.
   **DO** narrative subject + the two required trailers (`Co-Authored-By`, `Claude-Session`).
   The sheet's trailer rules do apply: one blank line after the body, `-` for whitespace in
   the token, `Token: value`.

## GitLab merge requests and CI

9. **SAYS** "Open a pull request: `gh pr create`" or the web button.
   **BREAKS** `gh` is gone from the flow (the GitHub repo is suspended) and no cloud session
   gets a curl or API rule for GitLab merge requests: such a rule would also allow merging.
   **DO** open the MR with the push itself:
   `git push -o merge_request.create -o merge_request.target=SignalGrid_Alpha
   -o merge_request.title="<narrative subject>" origin <branch>`; add `-o merge_request.draft`
   for a draft. Check the output for `View merge request` — without it no MR was opened (a
   multi-line `-o merge_request.description` fails silently). A one-commit branch takes the MR
   text from its commit message.
10. **SAYS** "Merge when the pipeline is green" / "enable auto-merge".
    **BREAKS** the cloud never merges, labels or approves. The Mac merge queue (`merge-tick`)
    lands a non-draft MR once its pipeline on the current head is green and no finding is
    unresolved; Second decides the merge after the local and cloud reviews (#70).
    **DO** post your review as a note on the MR naming the **head sha** you read (findings, or
    "no findings", with the commands run and exit codes). A review of an earlier head does not
    count. A merge passes the full 40-character head sha so it fails if the head moved.
11. **SAYS** "Push your fix now."
    **BREAKS** `lane/merge-hold` freezes mainline while the brain works. A tip subject starting
    `HOLD` means frozen, `RELEASE` open; unreadable or neither counts as held. A push starts an
    MR pipeline on the Mac runner and collides with the brain's window.
    **DO** `git fetch origin lane/merge-hold && git log -1 --format=%s origin/lane/merge-hold`
    first. While it reads HOLD, do not push and start no pipeline; if a push cannot wait, add
    `-o ci.skip`. Review (read-only) may continue during a hold. Never delete or write the hold
    branch — only the brain pushes HOLD and RELEASE, and a deleted hold reads as OPEN.
12. **SAYS** every GitHub Actions skeleton (`on: pull_request`, `actions/checkout`,
    `concurrency: ${{ github.head_ref }}`, `secrets.X`, `permissions:`).
    **BREAKS** nothing runs `.github/workflows` now; the live pipeline is `.gitlab-ci.yml`
    (jobs `review-hub-smoke`, `review-hub-validation`, tagged `mac-vm`, MR pipelines only).
    Only a subset of the old coverage is ported (#167 G4), and about 30 preflight gates still
    read `.github/workflows` until #38 retargets them — do not edit either side casually.
    **DO** read `.gitlab-ci.yml` before changing CI; keep `pnpm install --frozen-lockfile` on
    Node 22; never echo a token; remember the Mac runner waits for the brain to go idle and
    that wait counts against the job `timeout`.
13. **SAYS** "Call the GitLab API for status or notes."
    **BREAKS** the API limit is 3 calls a minute, and the token must never be printed, echoed or
    written. A token-shaped command (`env`, `echo $GITLAB_TOKEN`, a URL with credentials) puts a
    live token into the transcript.
    **DO** pass the token through a credential helper or header from the environment, space the
    calls, read once and reuse the result.
14. **SAYS** "Branch names: whatever you like."
    **BREAKS** `lane/*` and `brain/job-*` are protected names the prune scripts and the hold
    logic key on.
    **DO** cloud work uses `cloud/<topic>`; never reuse a `lane/*` or `brain/job-*` name.

## Found while landing this skill (2026-09-04) — not from the sheets

15. **SAYS** `git switch <branch>` / `git checkout <branch>` — a plain, safe command.
    **BREAKS** inside the Claude Code Bash sandbox, writes under `.claude/skills` and
    `.claude/hooks` are DENIED. A switch that must rewrite a file there aborts AFTER
    updating the index and part of the working tree and BEFORE moving HEAD. Verified:
    `git status` then shows staged deletions of files that are also present untracked,
    and `MM` on the one file it could not write — with rc 0 if the output was piped
    through `tail` (`shell.md` 30).
    **DO** run every git command that can write under `.claude/` — switch, checkout,
    restore, merge, pull — with the sandbox off, and print its full output. If it has
    already happened: nothing is lost while the commit exists. `git restore --source=HEAD
    --staged --worktree -- <named paths>` (sandbox off) puts index and tree back; then
    redo the switch. Never reach for the banned hard reset to "clean up" — the named
    restore is the whole fix.

## Forms that survived — keep these

- `git ls-remote origin refs/heads/<branch>` — this repo's definition of DONE, and absent
  from every sheet's "synchronize" section.
- `git log origin/<branch>..HEAD` — what is still local (the test before any amend).
  `git log branchB..branchA` (on A, not B); `git diff branchB...branchA`.
- `git log -S'<term>'` (search by content), `git log --follow <file>`, `git log --stat -M`.
- `git reflog` → `git branch rescue-<x> <sha>` — never the sheet's `git checkout <hash>`.
- `git cherry-pick -x <sha>` records the source SHA in the message.
- `git worktree list` / `prune` / `remove <path>` (refuses a LOCKED tree). The worktree
  guard in this repo refuses compound git chains (`a && b`), `export PATH=` and `curl | sh`
  — run plain, single git commands.
- `git ls-remote origin refs/heads/lane/merge-hold` and `git log -1 --format=%s origin/lane/merge-hold`
  — the hold check before any push.
