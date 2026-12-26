#!/usr/bin/env bash
# Start both demo apps in a simulator and fail when one is gone after a few
# seconds. Run after verify.sh: it launches what that script built.
#   launch-smoke.sh [screenshot-dir]
set -euo pipefail
cd "$(dirname "$0")/.."
SHOTS="${1:-build/launch-smoke}"
mkdir -p "$SHOTS"
SHOTS="$(cd "$SHOTS" && pwd)"

PICKED=$(xcrun simctl list devices available -j | python3 ../scripts/pick-simulator.py iPhone)
UDID=${PICKED%%$'\t'*}
xcrun simctl bootstatus "$UDID" -b

failed=0
for scheme in SignalGridOperator WardlinkDemo; do
  settings=$(xcodebuild -project SignalGridMobile.xcodeproj -scheme "$scheme" \
    -destination 'generic/platform=iOS Simulator' -showBuildSettings)
  setting() { awk -F' = ' -v k="    $1" '$1 == k { print $2; exit }' <<<"$settings"; }
  app="$(setting BUILT_PRODUCTS_DIR)/$(setting FULL_PRODUCT_NAME)"
  bundle=$(setting PRODUCT_BUNDLE_IDENTIFIER)

  xcrun simctl install "$UDID" "$app"
  # "bundle.id: 1234". The PID is the proof: a launch that returns 0 says nothing
  # about an app that dies a moment later, and relaunching would hide it.
  out=$(xcrun simctl launch --terminate-running-process "$UDID" "$bundle")
  pid=${out##*: }
  case "$pid" in
    ''|*[!0-9]*) echo "FAIL: $scheme: no process id in '$out'" >&2; exit 1 ;;
  esac
  sleep 8
  xcrun simctl io "$UDID" screenshot "$SHOTS/$scheme.png"
  if kill -0 "$pid" 2>/dev/null; then
    echo "PASS: $scheme still running 8 s after launch (pid $pid)"
    xcrun simctl terminate "$UDID" "$bundle"
  else
    echo "FAIL: $scheme stopped within 8 s of launch (pid $pid)" >&2
    failed=1
  fi
done
exit $failed
