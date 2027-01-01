#!/usr/bin/env bash
# ios-decision-walk.sh — does the iPhone app do what our own server says, and nothing
# when nobody answers? Starts the server and a fresh simulator, walks the app through
# four answers and four failures, and says PASS or FAIL. The work is in
# ios-decision-walk.mjs; `--self-check` runs the same walk against a pretend app, on
# any machine, and proves that it can fail.
set -euo pipefail
export PATH="/opt/homebrew/bin:$PATH"
cd "$(dirname "$0")/../.."
if [ "${1:-}" = "--self-check" ]; then exec node scripts/mac/ios-decision-walk.mjs --self-check; fi
if [ "$(uname -s)" != "Darwin" ]; then echo "ios-decision-walk.sh: macOS only" >&2; exit 1; fi
exec node scripts/mac/ios-decision-walk.mjs ${1+"$@"}
