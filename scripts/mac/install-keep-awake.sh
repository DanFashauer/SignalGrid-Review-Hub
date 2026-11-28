#!/usr/bin/env bash
# =============================================================================
# SignalGrid — keep the Mac lane's machine awake, as a launchd user agent.
# OPT-IN, ONE command, on the Mac that runs the local model:
#
#   bash scripts/mac/install-keep-awake.sh            # install / update
#   bash scripts/mac/install-keep-awake.sh --status
#   bash scripts/mac/install-keep-awake.sh --uninstall
#
# Why (owner, 2026-11-22): "make sure it's always on and that it's optimized for this
# purpose". The lane tick and the local build lane only run while the Mac is awake; an
# idle sleep stops both, and the cloud then sees a stale heartbeat.
#
# What it does: runs /usr/bin/caffeinate -i -m under launchd with KeepAlive, so idle
# sleep and disk sleep are prevented for as long as the agent is loaded. -s (no system
# sleep) is added only while on AC power, as caffeinate itself defines it. It does NOT
# stop the lid-closed sleep of a laptop, change Energy Saver settings, or need sudo:
# those are `pmset` changes and stay the owner's own decision. Remove it with
# --uninstall and the Mac sleeps normally again.
#
# A separate installer, not a label inside install-launchd.sh: the same pattern as
# install-build-tick.sh, so the lane tick's installer, and the registry check that
# parses it (check-scheduled-routines.mjs), are unchanged.
#
# Stock macOS bash 3.2.
# =============================================================================
set -u

LABEL="com.signalgrid.keep-awake"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
UID_NUM="$(id -u)"

if [ "$(uname -s)" != "Darwin" ]; then
  echo "install-keep-awake.sh: launchd and caffeinate are macOS-only; nothing to do on this host." >&2
  exit 2
fi

case "${1:-}" in
  --uninstall)
    # Success is claimed only after a readback shows the agent is no longer loaded. A failed
    # bootout can leave caffeinate running (KeepAlive), and deleting the plist proves nothing,
    # so the plist is kept for a retry and the exit is non-zero (Codex review of #2550).
    launchctl bootout "gui/$UID_NUM" "$PLIST" >/dev/null 2>&1 || launchctl bootout "gui/$UID_NUM/$LABEL" >/dev/null 2>&1 || true
    # Only launchctl's own "no such service" answer (exit 113) proves the agent is gone. Any other
    # failure (launchctl missing, 127; an error) leaves the state UNKNOWN: plist kept, exit 1
    # (Codex Cloud follow-up on #2550, 7084507020).
    # The not-found answer must also be launchctl's exact diagnostic for THIS label and uid (retained
    # macOS read, #2550 7085676769): a permission error, a foreign label or extra output is not absence.
    _print_out="$(launchctl print "gui/$UID_NUM/$LABEL" 2>&1)"
    _print_rc=$?
    if [ "$_print_rc" -eq 0 ]; then
      echo "NOT removed: $LABEL is still loaded after bootout, so idle sleep is still prevented; plist kept at $PLIST. Retry, or run: launchctl bootout gui/$UID_NUM/$LABEL" >&2
      exit 1
    fi
    _missing="$(printf 'Bad request.\nCould not find service "%s" in domain for user gui: %s' "$LABEL" "$UID_NUM")"
    if [ "$_print_rc" -ne 113 ] || [ "$_print_out" != "$_missing" ]; then
      echo "NOT removed: could not read back whether $LABEL is still loaded (launchctl print exit $_print_rc); plist kept at $PLIST. Check with: launchctl print gui/$UID_NUM/$LABEL" >&2
      exit 1
    fi
    if ! rm -f "$PLIST" || [ -e "$PLIST" ]; then
      echo "NOT removed: $LABEL is unloaded but its plist could not be deleted ($PLIST); it would load again at next login" >&2
      exit 1
    fi
    echo "removed $LABEL ($PLIST): no longer loaded; the Mac sleeps normally again"
    exit 0
    ;;
  --status)
    # Only launchctl's exact not-found answer (exit 113 plus its diagnostic for THIS label and uid)
    # establishes absence. Exit 0 is loaded. Anything else (launchctl missing 127, a permission
    # error, a silent 113, foreign output) is UNKNOWN: non-zero, and no install is recommended
    # (Codex review of #2550, 4660401632).
    _st_out="$(launchctl print "gui/$UID_NUM/$LABEL" 2>&1)"
    _st_rc=$?
    _st_missing="$(printf 'Bad request.\nCould not find service "%s" in domain for user gui: %s' "$LABEL" "$UID_NUM")"
    if [ "$_st_rc" -eq 0 ]; then
      echo "$LABEL is loaded: idle sleep is prevented (caffeinate -i -m)"
      pgrep -fl "caffeinate -i -m" 2>/dev/null || echo "  but no caffeinate process is running right now: launchd will restart it"
      exit 0
    elif [ "$_st_rc" -eq 113 ] && [ "$_st_out" = "$_st_missing" ]; then
      echo "$LABEL is NOT loaded — to enable: bash scripts/mac/install-keep-awake.sh"
      exit 1
    fi
    echo "UNKNOWN: could not read whether $LABEL is loaded (launchctl print exit $_st_rc); no state change made. Check by hand: launchctl print gui/$UID_NUM/$LABEL" >&2
    exit 3
    ;;
  "") ;;
  *) echo "unknown flag: $1 (known: --uninstall, --status)" >&2; exit 2 ;;
esac

# Stage the plist in the same directory, check every step, then move it into place. launchctl runs
# only after a complete successful commit; on any failure the existing plist and the loaded agent are
# left untouched (Codex review of #2550, 4660401629).
_install_fail() {
  [ -n "${_tmp:-}" ] && rm -f "$_tmp" 2>/dev/null
  echo "NOT installed: $1; existing state left untouched ($PLIST)" >&2
  exit 1
}
_dir="$(dirname "$PLIST")"
mkdir -p "$_dir" || _install_fail "could not create $_dir"
_tmp="$(mktemp "$_dir/.$LABEL.XXXXXX")" || { _tmp=""; _install_fail "could not create a temporary file in $_dir"; }
render_plist() {
cat <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/caffeinate</string>
    <string>-i</string>
    <string>-m</string>
    <string>-s</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict>
</plist>
PLIST_EOF
}
render_plist > "$_tmp" || _install_fail "could not write the new plist"
chmod 644 "$_tmp" || _install_fail "could not set the new plist mode"
mv -f "$_tmp" "$PLIST" || _install_fail "could not move the new plist into place"
_tmp=""

launchctl bootout "gui/$UID_NUM" "$PLIST" >/dev/null 2>&1 || true
if launchctl bootstrap "gui/$UID_NUM" "$PLIST"; then
  echo "installed $LABEL: idle sleep prevented while loaded (lid-closed sleep and Energy Saver unchanged)"
  echo "check with: bash scripts/mac/install-keep-awake.sh --status"
else
  echo "launchctl bootstrap failed — see $PLIST" >&2
  exit 1
fi
