#!/usr/bin/env bash
# =============================================================================
# SignalGrid — resume the Mac lane after a reboot, suspend, or long gap.
# ONE command brings the local lane current and says exactly what is owed:
#
#   ./scripts/mac/resume-lane.sh            # sync + health + what's owed
#   ./scripts/mac/resume-lane.sh --full     # …then run the full proof harness
#   ./scripts/mac/resume-lane.sh --run      # …then run any pending sim requests
#
# Built for the post-patch reboot case (owner request, 2026-08-21): after
# macOS updates, run this from the repo root — or tell the local Claude
# session "run the resume script" — and everything picks up where it left
# off. Every step reports what it did; nothing fails silently, and a step
# that cannot run says WHY (the bash-3.2 lesson: the one mode meant to run
# everything must never be the one mode that cannot).
#
# Runs under stock macOS bash 3.2 — guarded array expansion only, no
# mapfile, no ${var,,}.
# =============================================================================
set -u

if [ "$(uname -s)" != "Darwin" ]; then echo "resume-lane.sh: macOS only" >&2; exit 1; fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT" || { echo "cannot enter $REPO_ROOT" >&2; exit 1; }

FULL=0; RUN_REQUESTS=0
for arg in "$@"; do
  case "$arg" in
    --full) FULL=1 ;;
    --run) RUN_REQUESTS=1 ;;
    *) echo "unknown flag: $arg (known: --full, --run)" >&2; exit 2 ;;
  esac
done

PROBLEMS=0
say()  { printf '\n\033[1m== %s\033[0m\n' "$1"; }
ok()   { printf '   ok  %s\n' "$1"; }
warn() { printf '   \033[33mWARN\033[0m %s\n' "$1"; PROBLEMS=$((PROBLEMS+1)); }

# Source versions never become update destinations. This is a refusal, not authority.
node "$REPO_ROOT/scripts/lib/tick-runtime.mjs" mutable "$REPO_ROOT" || exit 1

# ── 1. git: come current without clobbering anything ─────────────────────────
say "git — sync with origin"
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
FETCH_OK=0
if git fetch origin --prune; then
  FETCH_OK=1
else
  warn "could not reach origin — everything below (branch state, lane mail, sim requests) describes a possibly-STALE clone, not the lane"
fi
if [ -n "$(git status --porcelain)" ]; then
  warn "uncommitted local changes exist — NOT pulling over them. Commit or stash, then re-run."
  git status --short | head -10
elif [ "$FETCH_OK" = "1" ]; then
  if ! git rev-parse --verify --quiet "refs/remotes/origin/$BRANCH" >/dev/null 2>&1; then
    # There is nothing to fast-forward FROM. Saying "local and remote diverged"
    # here — which is what the old `git pull --ff-only` fallthrough said — sends the
    # reader to a merge-conflict procedure for a branch that simply was never pushed.
    ok "branch $BRANCH has no counterpart on origin yet — nothing to fast-forward (see the WARN below)"
  elif git merge-base --is-ancestor "origin/$BRANCH" HEAD 2>/dev/null; then
    ok "branch $BRANCH already current"
  elif git pull --ff-only origin "$BRANCH"; then
    ok "fast-forwarded $BRANCH to origin"
  else
    warn "could not fast-forward $BRANCH — local and remote diverged; resolve per docs/LANE_COORDINATION.md before running anything"
  fi
fi
# Undelivered work is invisible work: the push is the delivery.
#
# THE NEVER-PUSHED BRANCH WAS THE ONE CASE THIS MISSED. The old line was
#
#     AHEAD="$(git rev-list --count "origin/$BRANCH"..HEAD 2>/dev/null || echo 0)"
#
# and with no `origin/$BRANCH` the rev-list FAILS, so `|| echo 0` reported ZERO
# unpushed commits — total silence for the worst possible state of this check:
# a branch whose every commit is undelivered, because it has never been pushed at
# all. A failed measurement was written down as a measurement of nothing owed,
# which is the fail-open shape golden rule 2 forbids. Three answers now, not two:
# the remote branch exists and we can count; it does not exist; or the count itself
# failed and is UNKNOWN.
if git rev-parse --verify --quiet "refs/remotes/origin/$BRANCH" >/dev/null 2>&1; then
  AHEAD="$(git rev-list --count "origin/$BRANCH"..HEAD 2>/dev/null || echo "")"
  if [ -z "$AHEAD" ]; then
    warn "could not count commits against origin/$BRANCH — unpushed work is UNKNOWN, not zero"
  elif [ "$AHEAD" != "0" ]; then
    warn "$AHEAD commit(s) on $BRANCH not pushed — the push is the delivery; run: git push"
  fi
else
  LOCAL_COMMITS="$(git rev-list --count HEAD 2>/dev/null || echo '?')"
  warn "$BRANCH has NO branch on origin — it has NEVER been pushed, so all $LOCAL_COMMITS commit(s) on it are undelivered. Run: git push -u origin $BRANCH"
fi

# ── 2. dependencies: only when the lockfile moved ────────────────────────────
say "dependencies"
if command -v pnpm >/dev/null 2>&1; then
  # Compare against what was actually INSTALLED, not a reflog position — a
  # local commit moved HEAD@{1} and silently skipped a required install.
  LOCK_SHA="$(shasum -a 256 pnpm-lock.yaml 2>/dev/null | cut -d' ' -f1)"
  STAMP="node_modules/.sg-installed-lock-sha"
  if [ -n "$LOCK_SHA" ] && [ -f "$STAMP" ] && [ "$(cat "$STAMP" 2>/dev/null)" = "$LOCK_SHA" ]; then
    ok "installed node_modules matches the lockfile — skipping install"
  else
    echo "   lockfile differs from installed state (or no stamp) — installing…"
    if pnpm install --frozen-lockfile; then
      printf '%s' "$LOCK_SHA" > "$STAMP"
      ok "pnpm install clean"
    else
      warn "pnpm install failed — nothing below can be trusted until it passes"
    fi
  fi
else
  warn "pnpm not on PATH — install Node+pnpm before anything else"
fi

# ── 3. container engine (the fleet/wazuh live lanes need it) ─────────────────
say "container engine"
if command -v podman >/dev/null 2>&1; then
  # --noheading: the header row made a bare grep match even with no machine,
  # so the "create one" remedy was unreachable.
  if podman machine list --noheading 2>/dev/null | grep -qi "running"; then
    ok "podman machine running"
  elif podman machine list --noheading 2>/dev/null | grep -q .; then
    echo "   starting podman machine…"
    if podman machine start >/dev/null 2>&1; then ok "podman machine started"; else warn "podman machine failed to start — the live fleet/EDR lanes will SKIP (they say so themselves)"; fi
  else
    warn "no podman machine exists — 'podman machine init && podman machine start' before the live lanes"
  fi
elif command -v docker >/dev/null 2>&1; then
  if docker info >/dev/null 2>&1; then ok "docker daemon reachable"; else warn "docker installed but daemon not running — start Docker Desktop for the live lanes"; fi
else
  warn "no container engine — live fleet/wazuh lanes unavailable (proofs and sim are unaffected)"
fi

# ── 4. GitLab SSH reachability (the one blocker that has bitten this lane before) ──
say "GitLab SSH"
# Exit 0 = GitLab greeted an authenticated user; 1 = key refused; 2 = could not be verified.
# Only 0 says ok. An unverified result is reported as exactly that, never as ok.
GL_VERDICT="$(bash "$REPO_ROOT/scripts/mac/gitlab-ssh-check.sh")"; GL_RC=$?
case "$GL_RC" in
  0) ok "gitlab.com accepted this machine's SSH key (${GL_VERDICT#ok: }); push rights are proven by the first push, not by this check" ;;
  1) warn "gitlab.com REFUSED this machine's SSH key (${GL_VERDICT#denied: }). Add the key under GitLab → Preferences → SSH Keys (this blocked local commits from delivering once already)" ;;
  *) echo "   NOT VERIFIED: ${GL_VERDICT#unverified: } — GitLab SSH reachability could not be checked from here (offline, DNS, timeout or no ssh). This is not an ok." ;;
esac

# ── 5. what the other lane needs you to know ─────────────────────────────────
say "lane mail (cloud ↔ mac)"
pnpm run --silent lane:inbox || warn "lane:inbox failed to run"

say "sim requests owed"
node scripts/check-sim-requests.mjs || warn "check-sim-requests reported pending or failed — see above"

# ── 6. optional heavy phases ─────────────────────────────────────────────────
if [ "$RUN_REQUESTS" = "1" ]; then
  say "running pending sim requests"
  pnpm run sim:run-requests || warn "sim:run-requests reported failures — results (and refusals) are committed either way"
fi
if [ "$FULL" = "1" ]; then
  say "full proof harness"
  ./validate-sim-macos.sh || warn "validate-sim-macos reported failures — read its SUMMARY line"
fi

# ── verdict ──────────────────────────────────────────────────────────────────
printf '\n\033[1m== RESUME SUMMARY ==\033[0m\n'
if [ "$PROBLEMS" = "0" ]; then
  echo "Lane is current. Next moves, if any, are listed under 'lane mail' and 'sim requests' above."
  echo "Deeper check when wanted:  ./scripts/mac/resume-lane.sh --full"
else
  echo "$PROBLEMS item(s) need attention — each is marked WARN above with its exact remedy."
  exit 1
fi
