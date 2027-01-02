#!/usr/bin/env bash
# Delete remote branches that are FULLY CONTAINED in the base branch.
#
#   ./scripts/cleanup-merged-branches.sh            # show what would be deleted
#   ./scripts/cleanup-merged-branches.sh --apply    # actually delete them
#
# WHY THIS IS A SCRIPT AND NOT A LIST. A hand-written list of branches to delete
# is a fossil the moment someone opens a new PR — the same defect class the
# registry-drift guard exists to prevent elsewhere in this repo. So the deletion
# set is DERIVED, from two independent signals:
#
#   1. `git branch -r --merged` — every commit on the branch is already in the
#      base. Unconditionally safe: there is nothing to lose.
#   2. The branch's pull request is MERGED, per GitHub. This repo SQUASH-merges,
#      which rewrites the branch's commits into one new commit — so a
#      squash-merged branch NEVER satisfies (1), and a git-containment-only
#      script would quietly never clean up anything this workflow produces.
#      Signal (2) is the one that matches how the work actually lands.
#
# NO FORGE API. This script reads only git. Signal (2) above ("the PR/MR is merged") has no git
# equivalent, so it is NOT used: a squash-merged branch is not an ancestor of the base and is left
# alone, and the script says so. What git CAN tell us is which tips are merge-request heads:
# refs/merge-requests/N/head (GitLab) and refs/pull/N/head (GitHub) exist for open, merged and closed
# requests alike, so a branch
# whose tip equals ANY of them is kept (it may be open, and deleting its source branch closes it).
# If the merge-request listing cannot be read, the script stops: an unknown is not an empty list.
#
# PROTECTED names are excluded on top of both, because "already merged" is true
# of the long-lived environment branches too and they must survive anyway.

set -euo pipefail

BASE="${BASE:-SignalGrid_Alpha}"
REMOTE="${REMOTE:-origin}"
APPLY=0
[[ "${1:-}" == "--apply" ]] && APPLY=1

# Long-lived branches that are merged by construction and must never be deleted.
# lane/merge-hold is the mainline freeze: an absent hold reads as OPEN, so deleting it unfreezes
# mainline. Every other lane/* and brain/job-* branch is a delivery or brain branch that a human
# removes deliberately, never this script.
# Dependabot branches are excluded too: Dependabot owns their lifecycle, and
# deleting one out from under it makes it re-open the same PR.
PROTECTED='^(SignalGrid_Alpha|alpha|beta|dev|prod|main|master|lane/merge-hold|lane/.*|brain/job-.*)$'
BOT_PREFIX='^dependabot/'

# An unreachable remote or an absent base is a stop, said out loud: under `set -e` a bare failing
# fetch ended the script with no message, and a missing base read as "nothing to clean up".
if ! git fetch --prune "$REMOTE" >/dev/null 2>&1; then
  echo "error: could not fetch from $REMOTE; refusing to judge any branch." >&2
  exit 1
fi
if ! git rev-parse --verify --quiet "refs/remotes/$REMOTE/$BASE^{commit}" >/dev/null; then
  echo "error: base branch $BASE is not on $REMOTE; refusing to judge any branch." >&2
  exit 1
fi

# `mapfile` is a bash 4+ builtin and macOS still ships bash 3.2, where it does not
# exist: the script errored at this line, produced an EMPTY candidate set, and
# still exited 0 — a clean-sweep report over a scan that never ran, which is the
# exact failure this script's own design notes warn about. read_lines is the
# 3.2-compatible equivalent used throughout.
read_lines() { # read_lines VAR_NAME < input
  local __var="$1" __line
  eval "$__var=()"
  while IFS= read -r __line; do
    [[ -z "$__line" ]] && continue
    eval "$__var+=(\"\$__line\")"
  done
}

read_lines MERGED < <(
  git branch -r --merged "$REMOTE/$BASE" \
    | sed "s|^ *$REMOTE/||" \
    | grep -v '^HEAD' \
    | grep -Ev "$PROTECTED" \
    | grep -Ev "$BOT_PREFIX" \
    | sort
)

# Merge-request head shas, from the remote itself. A failed listing is fatal (never `|| true`).
if ! MR_LISTING=$(git ls-remote "$REMOTE" 'refs/merge-requests/*/head' 'refs/pull/*/head'); then
  echo "error: could not list merge-request heads on $REMOTE; refusing to judge any branch." >&2
  exit 1
fi
# GitHub always has refs/pull once a pull request exists, so none at all is a broken read, not "no
# requests". The configured and the rewritten URL are both looked at (url.insteadOf).
if { git config --get "remote.$REMOTE.url"; git remote get-url "$REMOTE"; echo "$REMOTE"; } 2>/dev/null \
    | grep -Ei '(^|@|//)github\.com[:/]' >/dev/null \
  && ! printf '%s\n' "$MR_LISTING" | grep '[[:space:]]refs/pull/' >/dev/null; then
  echo "error: $REMOTE is on github.com but listed no refs/pull heads; refusing to judge any branch." >&2
  exit 1
fi
MR_SHAS=$(printf '%s\n' "$MR_LISTING" | cut -f1)
echo "note: squash-merged branches are not detectable with git alone and are left alone." >&2

# Guarded expansion: under `set -u`, bash 3.2 treats an EMPTY array's "${a[@]}" as
# unbound and aborts (bash 4+ expands it to nothing). Same ${var+...} form already
# used below — applied here so a repo with no contained branches still runs.
CANDIDATES=(${MERGED+"${MERGED[@]}"})

TO_DELETE=()
TO_DELETE_SHAS=()
for b in ${CANDIDATES+"${CANDIDATES[@]}"}; do
  tip=$(git rev-parse --verify --quiet "refs/remotes/$REMOTE/$b^{commit}") || continue
  # Keep a branch whose tip is any merge-request head (it may be open). Not `grep -q`: it stops at the
  # first match, printf then gets SIGPIPE on a long list, and pipefail reads that as "no match".
  if printf '%s\n' "$MR_SHAS" | grep -x "$tip" >/dev/null; then
    echo "kept $b: a merge-request head points at its tip" >&2
    continue
  fi
  TO_DELETE+=("$b")
  TO_DELETE_SHAS+=("$tip")
done

if (( ${#TO_DELETE[@]} == 0 )); then
  echo "Nothing to clean up: no fully-merged, unprotected branches remain."
  exit 0
fi

echo "Safe to delete (${#TO_DELETE[@]}) — all commits already in $BASE:"
printf '  %s\n' ${TO_DELETE+"${TO_DELETE[@]}"}

# Report what is being LEFT BEHIND and why. A cleanup that silently skips
# branches reads as "everything is tidy" when it is not.
echo
echo "Left alone (unique commits not in $BASE — deleting these would lose work):"
git for-each-ref --format='%(refname:short)' "refs/remotes/$REMOTE" \
  | grep -v HEAD | sed "s|^$REMOTE/||" \
  | while read -r b; do
      n=$(git rev-list --count "$REMOTE/$BASE..$REMOTE/$b" 2>/dev/null || echo 0)
      [[ "$n" != "0" ]] && echo "  $b (ahead $n)"
    done || true

if (( ! APPLY )); then
  echo
  echo "Dry run. Re-run with --apply to delete the ${#TO_DELETE[@]} merged branches above."
  exit 0
fi

echo
# Delete with a lease on the exact tip that was judged: if the branch moved since, the push is
# refused and the newer tip survives. No name-only delete.
i=0
FAILED=0
for b in ${TO_DELETE+"${TO_DELETE[@]}"}; do
  if git push "--force-with-lease=refs/heads/$b:${TO_DELETE_SHAS[$i]}" "$REMOTE" ":refs/heads/$b"; then
    echo "deleted $b"
  else
    echo "error: could not delete $b (refused or moved); it is left in place." >&2
    FAILED=$((FAILED + 1))
  fi
  i=$((i + 1))
done
# A refused delete is a failed run, not a quiet skip.
if (( FAILED > 0 )); then
  echo "error: $FAILED deletion(s) failed." >&2
  exit 1
fi
