#!/usr/bin/env bash
# gitlab-ssh-check.sh — can this machine authenticate to gitlab.com over SSH?
#
#   scripts/mac/gitlab-ssh-check.sh            # prints one verdict line, exits 0 / 1 / 2
#
#   exit 0  `ok: …`          ssh reached gitlab.com AND GitLab greeted an authenticated user
#   exit 1  `denied: …`      ssh reached gitlab.com and the key was refused (permission denied)
#   exit 2  `unverified: …`  anything else (no network, DNS, timeout, missing ssh, an unexpected
#                            reply). NOT verified — this is never reported as ok.
#
# `ssh -T git@gitlab.com` exits 0 with "Welcome to GitLab, @user!" on success and 255 for every
# failure, so the exit code alone cannot tell a refused key from a dead network; the text decides.
# Only the success greeting counts as ok. Push rights are proven by the first push, not by this check.
#
# SG_SSH overrides the ssh binary (tests only). Runs under bash 3.2.
set -u

# macOS only, like the lane scripts that call it; SG_SSH (a test's fake ssh) is the one exception.
if [ "$(uname -s)" != "Darwin" ] && [ -z "${SG_SSH:-}" ]; then echo "gitlab-ssh-check.sh: macOS only" >&2; exit 1; fi

SSH_BIN="${SG_SSH:-ssh}"
HOST="${SG_GITLAB_SSH_HOST:-git@gitlab.com}"

classify_gitlab_ssh() { # classify_gitlab_ssh EXIT_CODE OUTPUT -> prints verdict, returns 0/1/2
  local code="$1" out="$2" first
  first="$(printf '%s\n' "$out" | head -n 1 | tr -d '\r')"
  if [ "$code" = "0" ] && printf '%s' "$out" | grep -q 'Welcome to GitLab'; then
    echo "ok: ${first}"; return 0
  fi
  if printf '%s' "$out" | grep -qi 'permission denied'; then
    echo "denied: ${first}"; return 1
  fi
  echo "unverified: exit ${code}${first:+, ${first}}"; return 2
}

main() {
  if ! command -v "$SSH_BIN" >/dev/null 2>&1; then
    echo "unverified: ssh is not installed"; return 2
  fi
  local out code
  out="$("$SSH_BIN" -o BatchMode=yes -o ConnectTimeout=10 -T "$HOST" 2>&1)"; code=$?
  classify_gitlab_ssh "$code" "$out"
}

# Run only when executed; sourcing (the resume script, the test) just defines the functions.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then main; exit $?; fi
