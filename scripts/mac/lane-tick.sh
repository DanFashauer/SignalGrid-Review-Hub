#!/usr/bin/env bash
# =============================================================================
# SignalGrid — the Mac lane's automatic tick. Runs WITHOUT a person and WITHOUT a
# Claude session, from launchd (scripts/mac/install-launchd.sh); the interval is the
# installer's (default 5 min). A short interval picks up queued sim requests fast. The
# sign of life goes to the branch signal/mac-lane-tick without a pull request: at once
# when the outcome changed, else every 30 minutes (sign_of_life below, #1543).
#
#   bash scripts/mac/lane-tick.sh            # one tick, prints what it did
#   bash scripts/mac/lane-tick.sh --dry-run  # say what would run, run nothing
#
# WHY THIS EXISTS (owner, 2026-09-05, second time: "this isn't working and causing
# delay"). Everything the cloud lane asked the Mac for waited on a HUMAN opening a
# Claude session on the Mac: six messages sat unread for hours, queued sim
# requests sat pending, and a Swift twin waited days. Two things fix that:
#
#   1. Anything CI's macOS runners can verify — an xcodebuild, `swift test`, a
#      Swift twin against pinned vectors, a shell-script fix — the CLOUD LANE now
#      does itself and ios-ci.yml proves. The Mac is no longer on that path.
#   2. What genuinely needs THIS machine — the sim-request loop (real hardware,
#      the local harness, the live lanes on the LAN), and the fact that the Mac
#      has SEEN the mail — runs from this tick, unattended.
#
# WHAT ONE TICK DOES, in order, each step reporting itself:
#   a. fetch --prune in the separate mutable worktree; never update executable source
#      (a person's work is never pulled over) — since 2026-09-12 the tick then runs
#      from its OWN detached worktree (SIGNALGRID_TICK_WORKTREE, default a sibling
#      directory `<repo>.tick`) at origin/SignalGrid_Alpha, so a person's checkout
#      never stops the unattended work; before that it heartbeat "skipped" every 5
#      minutes for as long as the checkout stayed parked (an hour and a half on
#      2026-09-11/12, with a landing branch checked out);
#   b. move the mutable detached worktree to origin/SignalGrid_Alpha; install
#      deps only if the lockfile moved (resume-lane.sh's stamp);
#   c. run every PENDING sim request (`pnpm run sim:run-requests`) — results land
#      in artifacts/sim-results/ with provenance;
#   d. commit + push any new results on a `mac/tick-<stamp>` branch (the cloud
#      steward opens the PR within the hour; if `gh` is on PATH the PR is opened
#      here) and return the mutable worktree to origin/SignalGrid_Alpha;
#   e. HEARTBEAT on a changed outcome or the keepalive through `lane:deliver` — so "the Mac
#      ran and had nothing to do" is distinguishable from "the Mac never ran",
#      and the cloud steward escalates to the owner when this stops arriving.
#
# WHAT IT NEVER DOES: read or ack lane MAIL on a person's behalf (only the
# addressee closes a message — a machine cannot say it understood), touch a
# non-Alpha branch, or run an operation the request allowlist does not name.
#
# Stock macOS bash 3.2: guarded array expansion only, no mapfile, no ${var,,}.
# =============================================================================
set -u

if [ "$(uname -s)" != "Darwin" ]; then echo "lane-tick.sh: macOS only" >&2; exit 1; fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT" || { echo "cannot enter $REPO_ROOT" >&2; exit 1; }

DRY=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY=1 ;;
    *) echo "unknown flag: $arg (known: --dry-run)" >&2; exit 2 ;;
  esac
done

# launchd starts with a minimal PATH; the tools this repo needs live in the usual
# places. Appended, never prepended, so a person's PATH still wins when run by hand.
PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.nvm/current/bin:$HOME/Library/pnpm"
# The `evidence` sim-operation needs SIGNALGRID_MCP_PATH (scripts/lib/sim-operations.mjs,
# `needsEnv`). launchd's plist carries PATH and HOME only (install-launchd.sh), so derive it
# from the sibling checkout when that exists — never invent one: absent stays absent, and
# the objective loop then ESCALATES instead of queuing a request nobody can run (DR-056).

export PATH

# BEGIN TICK RUNTIME ROOTS
# This selects locations, never publication authority. Every linked runtime keeps
# the same common-dir state; source execution never follows the mutable worktree.
EXECUTION_ROOT="$REPO_ROOT"
_runtime_roots="$(node "$EXECUTION_ROOT/scripts/lib/tick-runtime.mjs" context "$EXECUTION_ROOT" "${SIGNALGRID_TICK_WORKTREE:-}")" || exit 1
CANONICAL_ROOT="$(printf '%s\n' "$_runtime_roots" | sed -n '2p')"
TICK_WT="$(printf '%s\n' "$_runtime_roots" | sed -n '3p')"
TICK_RUNTIME_KIND="$(printf '%s\n' "$_runtime_roots" | sed -n '4p')"
# END TICK RUNTIME ROOTS

# Preserve the original external sibling lookup across versioned source roots.
if [ -z "${SIGNALGRID_MCP_PATH:-}" ] && [ -f "$CANONICAL_ROOT/../signalgrid-mcp/pyproject.toml" ]; then
  SIGNALGRID_MCP_PATH="$(cd "$CANONICAL_ROOT/../signalgrid-mcp" && pwd)"
  export SIGNALGRID_MCP_PATH
fi

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
LOG_PREFIX="lane-tick $STAMP"
say() { printf '%s  %s\n' "$LOG_PREFIX" "$1"; }

# Resolve once before use_tick_worktree can change cwd. `ensure` initializes a store only
# when both its directory and marker are absent; a damaged or marker-less store holds
# and the error names its path. Nothing is renamed or reset automatically.
_record_mode=ensure
# A runtime upgrade must find the original journal, not initialize a new history.
[ "$TICK_RUNTIME_KIND" != versioned ] || _record_mode=path
RECORD_DIR="$(node "$EXECUTION_ROOT/scripts/lib/lane-attempt-store.mjs" "$_record_mode" "$EXECUTION_ROOT")" || exit 1

# ── one tick at a time ───────────────────────────────────────────────────────
# BEGIN OWNED TICK GUARD
# Linked checkouts share a persistent, identity-pinned descriptor lock. Only
# explicit store initialization creates it; opening read-only cannot recreate it.
# The next tick that holds the kernel guard recovers an interrupted tick's OPEN
# slot (records it ABANDONED, CLOSES it) and renames an old tick.lock aside, but
# only on positive evidence the original is gone (dead shell, empty process group).
# CLOSED records authorized lease finalization, not an independent parent exit,
# accepted task, canonical delivery or provider-cleanup witness.
TICK_LOCK_ROOT="$REPO_ROOT"
TICK_LOCK_HELPER="$REPO_ROOT/scripts/lib/lane-attempt-store.mjs"
TICK_GUARD_PATH="$(node "$TICK_LOCK_HELPER" tick-guard "$TICK_LOCK_ROOT")" || exit 1
exec 8<"$TICK_GUARD_PATH" || { say "tick guard cannot be opened; READBACK ONLY"; exit 1; }
# The owner record names this tick's process group, so a later recovery can
# verify the whole group is gone (not only this shell) before closing its slot.
# Its start time (ps lstart) lets recovery tell this shell from a reused PID after a reboot.
_tick_pgid="$(ps -o pgid= -p $$ | tr -d ' ')"
# Read in the C locale and UTC: the store compares start times as epochs.
_tick_start="$(LC_ALL=C TZ=UTC0 ps -o lstart= -p $$ | sed 's/^ *//; s/ *$//')"
_tick_err="$(mktemp "${TMPDIR:-/tmp}/sg-tick-acquire.XXXXXX" 2>/dev/null)" || {
  say "RAISED HAND: cannot create a temp file under ${TMPDIR:-/tmp}; the tick cannot record why ownership would hold; no work started"
  exec 8<&-; exit 1; }
# The helper must be a DIRECT child of this shell: the store checks process.ppid against
# "$$". No command substitution, then. Bash 5.1+ execs a lone command inside $(...) in
# place, but the launchd tick runs stock /bin/bash 3.2, which always forks a subshell
# there; measured on the Mac runner 2026-11-11, a plain $(node ...) had a different
# parent. So the helper runs as an ordinary command with its output sent to files.
_tick_out="$(mktemp "${TMPDIR:-/tmp}/sg-tick-acquire-out.XXXXXX" 2>/dev/null)" || {
  rm -f "$_tick_err"
  say "RAISED HAND: cannot create a temp file under ${TMPDIR:-/tmp}; the tick cannot read its ownership answer; no work started"
  exec 8<&-; exit 1; }
node "$TICK_LOCK_HELPER" tick-acquire "$TICK_LOCK_ROOT" "$$" ${_tick_pgid:+"$_tick_pgid"} ${_tick_pgid:+${_tick_start:+"$_tick_start"}} >"$_tick_out" 2>"$_tick_err"
_tick_acquire_status=$?
_tick_acquired="$(cat "$_tick_out" 2>/dev/null)"; rm -f "$_tick_out"
_tick_acquire_msg=""
if [ -n "$_tick_err" ]; then _tick_acquire_msg="$(cat "$_tick_err" 2>/dev/null)"; rm -f "$_tick_err"; fi
if [ -n "$_tick_acquire_msg" ]; then printf '%s\n' "$_tick_acquire_msg" >&2; fi
TICK_OWNER_TOKEN="$(printf '%s\n' "$_tick_acquired" | sed -n 1p)"
TICK_RECOVERED="$(printf '%s\n' "$_tick_acquired" | sed -n '2,$p' | sed 's/^recovered: //' | paste -sd ';' -)"
if [ -n "$TICK_RECOVERED" ]; then say "recovered: $TICK_RECOVERED"; fi
if [ "$_tick_acquire_status" != "0" ]; then
  if [ "$_tick_acquire_status" = "75" ]; then
    exec 8<&-
    say "another tick owns the shared guard; no work started"
    exit 0
  fi
  say "tick ownership is held or incomplete; no work started; READBACK ONLY"
  # A liveness hold (original shell alive, its group busy, or EPERM) is made visible
  # on the Hub: one hand per held cause, through the ordinary hand path (DR-054).
  # Raised BEFORE FD8 is closed: this tick still holds the kernel guard, so two
  # ticks can never raise (or retry) the same hold hand at once.
  case "$_tick_acquire_msg" in
    *holding*)
      if [ "${DRY:-0}" = "1" ]; then say "dry-run: would raise a hand: tick recovery holding; $_tick_acquire_msg"
      else
        # A direct child, as for tick-acquire: no command substitution around the helper.
        # Its stdout and stderr (a thrown reason) go to one file, read back afterwards.
        _tick_hold_file="$(mktemp "${TMPDIR:-/tmp}/sg-tick-hold.XXXXXX" 2>/dev/null)" || _tick_hold_file=""
        if [ -n "$_tick_hold_file" ]; then
          node "$TICK_LOCK_HELPER" raise-hold "$TICK_LOCK_ROOT" "$$" "$_tick_acquire_msg" >"$_tick_hold_file" 2>&1
          _tick_hold_out="$(cat "$_tick_hold_file" 2>/dev/null)"; rm -f "$_tick_hold_file"
        else
          _tick_hold_out="no temp file under ${TMPDIR:-/tmp}; the hold hand was not raised"
        fi
        say "RAISED HAND: tick recovery holding; $_tick_hold_out"
      fi ;;
  esac
  exec 8<&-
  exit 1
fi
TICK_INTERRUPTED=0
sg_tick_guard_cleanup() {
  local _tick_exit=$?
  trap - EXIT
  if declare -F sg_host_verify_release >/dev/null; then sg_host_verify_release; fi
  if [ "$TICK_INTERRUPTED" = "0" ] && [ "$_tick_exit" -lt 128 ]; then
    if ! node "$TICK_LOCK_HELPER" tick-release "$TICK_LOCK_ROOT" "$TICK_OWNER_TOKEN" "$$" "$_tick_exit"; then
      say "tick terminal ownership could not be committed; READBACK ONLY"
      [ "$_tick_exit" != "0" ] || _tick_exit=1
    fi
  else
    say "tick interrupted; original OPEN ownership remains held until the next tick records it ABANDONED and recovers the slot"
  fi
  # Never unlink a shared guard or another owner's pathname.
  exec 8<&-
  exit "$_tick_exit"
}
trap 'TICK_INTERRUPTED=1; exit 129' HUP
trap 'TICK_INTERRUPTED=1; exit 130' INT
trap 'TICK_INTERRUPTED=1; exit 143' TERM
trap sg_tick_guard_cleanup EXIT
# END OWNED TICK GUARD

# Producers may retain repair DATA without owning this tick. Only this actual
# FD8 owner consumes one distinct request; a refused (exit 1/2) notice is retried.
if [ "$DRY" != "1" ]; then
  node "$REPO_ROOT/scripts/lib/lane-repair.mjs" drain "$REPO_ROOT" "$TICK_OWNER_TOKEN" "$$" ||
    say "RAISED HAND: queued delivery repair remains held; original attempts unchanged"
fi

# An UNCHANGED tick heartbeats at most once per this many minutes, so a short launchd
# interval does not create a protected PR every run. The default leaves an hour
# for CI within the steward's three-hour tolerance. The attempt pointer and result
# record the last attempted submission, not a claim that canonical delivery happened.
#
# "Unchanged", not "quiet" (2026-09-12): the throttle used to exempt every skipped
# and failed result, so a checkout parked on a landing branch for an hour pushed
# "skipped: checkout on mac/land-…" to Alpha every 5 minutes — twelve pushes an hour,
# each starting four workflows, each cancelling the mainline CI run before it, and
# between them exhausting the repository's GITHUB_TOKEN budget until the CI liveness
# gate failed a product PR on a 403. A repeated result is not news; a CHANGED result
# is, and still delivers at once — including the first skip and the first failure.
QUIET_HEARTBEAT_MIN="${SIGNALGRID_QUIET_HEARTBEAT_MIN:-120}"
HB_LAST_RESULT="$RECORD_DIR/.sg-last-heartbeat-result"
HB_LAST_ATTEMPT="$RECORD_DIR/.sg-last-heartbeat-attempt"
ESTATE_RESULT="$RECORD_DIR/.sg-estate-result"

# Node is already required by the tick. Keep private cache writes and immutable
# attempt records on the same regular-file, no-follow, fsynced primitive.
tick_record() {
  node - "$@" <<'JS'
const fs = require("node:fs");
const [mode, a, b, c, d, e, f] = process.argv.slice(2);
function check(fd) {
  const info = fs.fstatSync(fd);
  if (!info.isFile() || info.nlink !== 1) throw Error("owned regular record required");
}
function write(path, data, exclusive = false) {
  const fd = fs.openSync(path, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW | (exclusive ? fs.constants.O_EXCL : 0), 0o600);
  try {
    check(fd);
    fs.ftruncateSync(fd, 0); fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
}
if (mode === "prepare") {
  write(a, JSON.stringify({attempt:b,result:c,...(f ? {retryOf:JSON.parse(f)} : {})}) + "\n", true);
  write(d, b); write(e, c);
} else {
  const code = Number(b);
  if (!Number.isInteger(code) || code < 0 || code > 255) throw Error("invalid actual child exit");
  if (mode === "terminal") write(a, code + "\n", true);
  else if (mode === "estate") {
    if (code) write(a, `estate queue FAILED (exit ${code}); see private tick log\n`);
    else {
      try {
        const fd = fs.openSync(a, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
        try { check(fd); } finally { fs.closeSync(fd); }
        fs.unlinkSync(a);
      } catch (error) { if (error.code !== "ENOENT") throw error; }
    }
  } else throw Error("invalid private record mode");
}
JS
}

# The heartbeat is the tick's ONLY obligation on every path, including failure
# paths: a tick that died silently is exactly what this script exists to prevent.
RESULT="quiet"

# THE MAILBOX, FOLDED INTO THE HEALTH SIGNAL.
#
# This tick reported "quiet" on 2026-09-17 while FIVE cloud->mac messages sat
# unread, the oldest nearly four days. That was true about the tick and silent
# about the mailbox: it runs sim requests and heartbeats and does both correctly,
# but nothing in it reads the inbox, so "nothing happened" and "nobody looked"
# produced the same word.
#
# It deliberately does NOT acknowledge anything. An ack is supposed to say what was
# done, and a script has done nothing; a tick that acked its own inbox would be
# manufacturing exactly the false green this repo hunts. It only stops the state
# being invisible, which is the part a script can honestly do.
#
# The figure is COARSE (whole days) because an identical result is throttled: an age
# that ticks up continuously would differ every run and push a heartbeat commit to
# Alpha every five minutes, trading a silent mailbox for a flooded mainline.
# AND THE SAME DISTINCTION ONE LAYER DOWN, because the first draft of this function
# got it wrong in exactly the way the function exists to fix. It left RESULT
# untouched on a failed read — so an unreadable mailbox and an empty one both said
# "quiet", which is "nothing happened" and "nobody looked" wearing the same word
# again. An empty inbox is silence by design; a mailbox that could not be READ says
# so.
# This lane's own identity — the tick runs ON the Mac, so the inbox that matters is
# the one addressed to it. Overridable the same way lane-message.mjs allows, so this
# does not become a second, divergent notion of which lane you are.
LANE_SELF="${SIGNALGRID_LANE:-mac}"
append_unread_state() {
  # context permits absent WORK only for creation. A failed creation heartbeat
  # must not let the mailbox reader interpret that absent directory as no mail.
  if ! _mailbox_root="$(node "$EXECUTION_ROOT/scripts/lib/tick-runtime.mjs" existing-work "$EXECUTION_ROOT" "$TICK_WT" 2>/dev/null)"; then
    RESULT="$RESULT; mailbox UNREADABLE"
    return
  fi
  _u="$(SIGNALGRID_LANE_REPO="$_mailbox_root" node "$EXECUTION_ROOT/scripts/check-lane-messages.mjs" --unread-summary "$LANE_SELF" 2>/dev/null || true)"
  case "$_u" in
    unread=0) : ;;                                    # genuinely empty; silence is honest here
    unread=*) RESULT="$RESULT; $_u to $LANE_SELF" ;;  # e.g. "quiet; unread=5 oldest=3d to mac"
    *) RESULT="$RESULT; mailbox UNREADABLE" ;;        # never mistaken for an empty inbox
  esac
}

# Fold any OPEN raised hands (DR-054) into the heartbeat, so the unattended lane surfaces
# a blocker the same way it surfaces unread mail — never lost between sessions.
append_raised_hands_state() {
  if ! _rh="$(node "$EXECUTION_ROOT/scripts/check-raised-hands.mjs" --data-root "$TICK_WT" --tick-summary 2>/dev/null)"; then
    RESULT="$RESULT; raised hands UNREADABLE"
    return
  fi
  case "$_rh" in
    "") : ;;                                   # monitor succeeded: none open
    raised-hands=*) RESULT="$RESULT; $_rh" ;;  # e.g. "quiet; raised-hands=2 gaps=1"
  esac
}

# Fold the host's memory state into the heartbeat (owner, 2026-11-22: the Mac locked up and
# Chrome kept relaunching a dashboard while local builds stopped as "model call failed").
# A starved host is now a stated reason the steward can read from the heartbeat FILE. The
# verdict is always printed: "host=unknown" when memory cannot be read, never silence.
# --tick-summary is coarse (verdict + named causes, no figures) so the throttle on an
# identical result still holds: an exact free-memory % would change every tick.
append_host_health_state() {
  _hh="$(node "$EXECUTION_ROOT/scripts/mac/host-health.mjs" --tick-summary 2>/dev/null)"
  case "$_hh" in
    host=*) RESULT="$RESULT; $_hh" ;;
    *) RESULT="$RESULT; host=unknown (host-health.mjs gave no reading)" ;;
  esac
}

# The sign of life goes to its own branch on GitHub (#1543): one ordinary commit on top of the last,
# never forced, with no pull request and no wait for a confirmation. As a file on mainline it was
# late 10 times in 10 days while the Mac worked, because each one had to land first. The branch is
# the only memory: what was sent last is read from it, so a sign that got lost never stops the next.
# It holds this one file, so a push there starts no workflow. Due when the result changed or the
# last one is 30 minutes old. Returns 1 only when origin is not GitHub: then the older route below
# runs. A failure is said and tried again at the next tick.
# ponytail: one small commit per sign, about 50 a day; start the branch anew if a fetch gets slow.
sign_of_life() {
  case "$(git -C "$EXECUTION_ROOT" config --get remote.origin.url)" in
    git@github.com:*|ssh://git@github.com/*|https://github.com/*) ;;
    *) return 1 ;;
  esac
  local ref=refs/heads/signal/mac-lane-tick file=artifacts/agent-heartbeats/mac-lane-tick.json
  local head last="" text id rc
  _sol_git() { GIT_TERMINAL_PROMPT=0 sg_run_bounded 120 git -C "$EXECUTION_ROOT" "$@" 8<&-; }
  head="$(_sol_git ls-remote --exit-code origin "$ref" 2>/dev/null)"; rc=$?
  head="${head%%[[:space:]]*}"
  if [ "$rc" = 0 ] && _sol_git fetch -q --no-tags --no-write-fetch-head origin "$ref" 2>/dev/null; then
    last="$(_sol_git show "$head:$file" 2>/dev/null)"
  elif [ "$rc" != 2 ]; then
    say "WARN sign of life not sent: the branch could not be read; next tick tries again"; return 0
  fi
  # The branch is public: no local path in the text. A path may hold any character, "; " too, so
  # its end cannot be told: everything from its first character on goes.
  if ! text="$(node -e '
    const [result, last] = process.argv.slice(1), now = Date.now();
    const clean = result.replace(/(?:\/(?:Users|home|private|var|tmp|Volumes)\/|(?<![\w.:\/-])~?\/(?=[^\/\s;]))[\s\S]*/g, "(local path; rest withheld)");
    let sent = clean.includes("/") ? "(result withheld: it held a slash)" : clean;
    // The task intake trusts the state only if the sign names its verdict (objective-loop.mjs,
    // readVerdict), so that one fixed word stays when the rest is cut or withheld.
    const verdict = /; objective: (?:goal_met|replan|escalate|broken)(?=;|$)/.exec(result)?.[0];
    if (verdict && !sent.includes(verdict)) sent += verdict;
    let was = {}; try { was = JSON.parse(last) ?? {}; } catch {}
    const age = now - Date.parse(was.firedAt);
    if (was.result === sent && age >= 0 && age < 30 * 60_000) process.exit(0);
    console.log(JSON.stringify({ firedAt: new Date(now).toISOString(), result: sent }, null, 2));
  ' "$RESULT" "$last" 8<&-)"; then
    say "WARN sign of life not sent: its text could not be written; next tick tries again"; return 0
  fi
  if [ -z "$text" ]; then say "sign of life unchanged, sent <30m ago"; return 0; fi
  if id="$(printf '%s\n' "$text" | git -C "$EXECUTION_ROOT" hash-object -w --stdin)" \
    && id="$(printf '100644 blob %s\t%s\n' "$id" mac-lane-tick.json | git -C "$EXECUTION_ROOT" mktree)" \
    && id="$(printf '040000 tree %s\t%s\n' "$id" agent-heartbeats | git -C "$EXECUTION_ROOT" mktree)" \
    && id="$(printf '040000 tree %s\t%s\n' "$id" artifacts | git -C "$EXECUTION_ROOT" mktree)" \
    && id="$(git -C "$EXECUTION_ROOT" commit-tree "$id" ${head:+-p "$head"} -m "mac-lane-tick: sign of life")" \
    && _sol_git push -q origin "$id:$ref" >/dev/null 2>&1; then
    say "sign of life sent: $RESULT"
  else
    say "WARN sign of life not sent: the push did not go through; next tick tries again"
  fi
  return 0
}

heartbeat() {
  if [ -n "${TICK_RECOVERED:-}" ]; then RESULT="$RESULT; recovered: $TICK_RECOVERED"; fi
  # A cause refused past its retry cap is held; say so on every heartbeat (DR-054).
  # A cap whose cause later succeeded is cleared (kept as .capped-cleared-<k>).
  if _hb_caps="$(node "$EXECUTION_ROOT/scripts/lib/lane-attempt-store.mjs" capped "$EXECUTION_ROOT" "$RECORD_DIR" 2>/dev/null)"; then
    [ -z "$_hb_caps" ] || RESULT="$RESULT; $_hb_caps"
  else
    RESULT="$RESULT; refused causes UNREADABLE"
  fi
  append_unread_state
  append_raised_hands_state
  append_host_health_state
  # Retain an estate failure until a later actual success. Successful PR counts
  # stay in the private log; their hourly churn is not a changed heartbeat outcome.
  if [ -e "$ESTATE_RESULT" ] || [ -L "$ESTATE_RESULT" ]; then
    if [ ! -L "$ESTATE_RESULT" ] && _estate_result="$(cat "$ESTATE_RESULT" 2>/dev/null)" && [ -n "$_estate_result" ]; then
      RESULT="$RESULT; last estate: $_estate_result"
    else
      RESULT="$RESULT; last estate: UNKNOWN (record unreadable)"
    fi
  fi
  if [ "$DRY" = "1" ]; then say "dry-run: would heartbeat: $RESULT"; return 0; fi
  if sign_of_life; then return 0; fi

  _hb_hold() {
    say "RAISED HAND: $1; READBACK ONLY, no submission (see docs/LANE_COORDINATION.md, held deliveries)"
    local _hb_repair_attempt="${2:-${_hb_previous:-}}" _hb_repair_request _hb_repair_root
    if [[ "$_hb_repair_attempt" =~ ^[0-9]{8}T[0-9]{6}Z-[0-9]+$ ]]; then
      _hb_repair_root="$EXECUTION_ROOT"
      if _hb_repair_request="$(node "$EXECUTION_ROOT/scripts/lib/lane-repair.mjs" request "$_hb_repair_root" heartbeat "$RECORD_DIR/.sg-heartbeat-${_hb_repair_attempt}")"; then
        node "$EXECUTION_ROOT/scripts/lib/lane-repair.mjs" notify "$_hb_repair_root" "$_hb_repair_request" "${TICK_OWNER_TOKEN:-}" "$$" ||
          say "RAISED HAND: distinct repair notice unconfirmed; its original intent remains consumed"
      else
        say "RAISED HAND: original repair DATA unavailable; evidence retained without a new delivery"
      fi
    fi
  }

  # A pending PR or a source-bound refused original push may need Cloud repair.
  # One DIFFERENT hand only; never resend/requeue/close the original heartbeat.
  _hb_pending_hand() {
    node - "$_hb_submission" "$1" "$RECORD_DIR" "$_hb_previous" "${TICK_LOCK_ROOT:-}" "${TICK_OWNER_TOKEN:-}" "$$" "$EXECUTION_ROOT" <<'JS'
  const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
  const { spawnSync } = require("node:child_process");
  const [originalPath, output, records, attempt, guardRoot, guardToken, shellPid, repo] = process.argv.slice(2);
  // The state stays in the original common directory; consumers use fixed source.
  const sha = raw => crypto.createHash("sha256").update(raw).digest("hex");
  const own = st => st.isFile() && st.nlink === 1 && (typeof process.getuid !== "function" || st.uid === process.getuid());
  function read(file) {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const before = fs.fstatSync(fd);
      if (!own(before) || before.size > 1024 * 1024) throw Error("owned bounded record required");
      const raw = fs.readFileSync(fd), after = fs.fstatSync(fd);
      if (raw.length !== before.size || ["dev", "ino", "size", "mtimeMs", "ctimeMs"].some(key => before[key] !== after[key])) throw Error("record changed");
      return raw;
    } finally { fs.closeSync(fd); }
  }
  function write(file, value) {
    fs.writeFileSync(file, JSON.stringify(value) + "\n", { flag: "wx", mode: 0o600, flush: true });
  }
  function exists(file) { try { fs.lstatSync(file); return true; } catch (error) { if (error.code === "ENOENT") return false; throw error; } }
  (async () => {
    if (!/^[0-9]{8}T[0-9]{6}Z-[0-9]+$/.test(attempt) || Buffer.byteLength(output) > 32768) throw Error("pending input differs");
    const raw = read(originalPath), original = JSON.parse(raw.toString("utf8"));
    if (original.version !== 1 || !/^[a-f0-9]{40}$/.test(original.head ?? "") ||
        !/^lane\/mac-mail-\d{8}-\d{6}Z-[a-f0-9]{12}$/.test(original.target ?? "") ||
        !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(original.repository ?? "")) throw Error("original binding differs");
    const refusedPrefix = "refused delivery observation ", pendingPrefix = "pending delivery observation ";
    const refused = output.split("\n").some(line => line.startsWith(refusedPrefix));
    const prefix = refused ? refusedPrefix : pendingPrefix;
    const lines = output.split("\n").filter(line => line.startsWith(prefix));
    if (lines.length !== 1 || output.split("\n").some(line => line.startsWith(refused ? pendingPrefix : refusedPrefix))) throw Error("one original delivery observation required");
    const text = lines[0].slice(prefix.length), observed = JSON.parse(text);
    const keys = refused ? ["version", "kind", "repository", "target", "original_head", "base", "receipt_sha256", "push_result_sha256", "ref_readback_sha256", "remote_ref_state", "remote_oid", "producer_head", "producer_source_sha256", "original_push_exit", "publication_state", "no_replay", "repair_only"] :
      ["version", "repository", "target", "original_head", "receipt_sha256", "pr_number", "base", "pr_head", "created_at", "observed_at", "age_seconds", "merge_state", "check_state", "auto_merge_requested"];
    // A steward-pending delivery (never self-armed; lane-deliver only emits the key
    // with positive push evidence) adds exactly one key, and only on a pending line.
    if (!refused && observed && typeof observed === "object" && Object.prototype.hasOwnProperty.call(observed, "steward_pending")) keys.push("steward_pending");
    const literalKeys = [...text.matchAll(/(?:^|[,{])\s*"([A-Za-z_][A-Za-z_0-9]*)"\s*:/g)].map(match => match[1]);
    if (!observed || typeof observed !== "object" || Array.isArray(observed) ||
        Object.keys(observed).sort().join("\n") !== [...keys].sort().join("\n") ||
        literalKeys.length !== keys.length || new Set(literalKeys).size !== keys.length ||
        literalKeys.some(key => !keys.includes(key))) throw Error("pending scalar schema differs");
    let reason;
    if (refused) {
      function capture(prefix) {
        const terminalBytes = read(prefix + ".json"), rawBytes = read(prefix + ".raw.json");
        const p = JSON.parse(terminalBytes.toString("utf8")), b = JSON.parse(rawBytes.toString("utf8"));
        if (!Buffer.from(JSON.stringify(p) + "\n").equals(terminalBytes) || !Buffer.from(JSON.stringify(b) + "\n").equals(rawBytes) ||
            p.raw_capture_sha256 !== sha(rawBytes) || b.kind !== p.kind + "-raw" || p.utf8_valid !== true) throw Error("raw refusal capture differs");
        for (const key of ["version", "receipt_sha256", "repository", "base", "head", "target", "producer_head", "producer_source_sha256", "push_result_sha256", "command", "status", "signal", "error", "stdout_sha256", "stderr_sha256"]) {
          if (JSON.stringify(p[key]) !== JSON.stringify(b[key])) throw Error("raw refusal binding differs");
        }
        for (const name of ["stdout", "stderr"]) {
          if (typeof b[name + "_base64"] !== "string") throw Error("raw refusal bytes missing");
          const bytes = Buffer.from(b[name + "_base64"], "base64"), decoded = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
          if (bytes.toString("base64") !== b[name + "_base64"] || sha(bytes) !== p[name + "_sha256"] || !Buffer.from(decoded).equals(bytes) || decoded !== p[name]) throw Error("raw refusal bytes or UTF-8 differ");
        }
        return { value: p, sha256: sha(terminalBytes) };
      }
      const push = capture(originalPath + ".push"), ref = capture(originalPath + ".push-ref"), p = push.value, q = ref.value;
      if (observed.version !== 1 || observed.kind !== "original-push-refused" || observed.repository !== original.repository || observed.target !== original.target ||
          observed.original_head !== original.head || observed.base !== original.base || !/^[a-f0-9]{40}$/.test(original.base ?? "") || observed.receipt_sha256 !== sha(raw) ||
          observed.push_result_sha256 !== push.sha256 || observed.ref_readback_sha256 !== ref.sha256 ||
          observed.remote_ref_state !== "ABSENT" || observed.remote_oid !== null || observed.publication_state !== "KNOWN_REFUSED" ||
          observed.no_replay !== true || observed.repair_only !== true || p.version !== 1 || p.kind !== "original-lane-push-terminal" ||
          p.receipt_sha256 !== sha(raw) || ["repository", "base", "head", "target", "producer_head", "producer_source_sha256"].some(key => p[key] !== original[key]) ||
          !/^[a-f0-9]{40}$/.test(p.producer_head ?? "") || !/^[a-f0-9]{64}$/.test(p.producer_source_sha256 ?? "") ||
          observed.producer_head !== p.producer_head || observed.producer_source_sha256 !== p.producer_source_sha256 ||
          !Number.isInteger(p.status) || p.status <= 0 || p.status > 255 || p.signal !== null || p.error !== null || observed.original_push_exit !== p.status ||
          !/GH006|GH013|remote rejected|protected branch|permission .+ denied/i.test(p.stderr + p.stdout) ||
          JSON.stringify(p.command) !== JSON.stringify(["git", "push", "origin", "HEAD:refs/heads/" + original.target]) ||
          q.version !== 1 || q.kind !== "original-lane-push-ref-readback" || q.receipt_sha256 !== sha(raw) || q.push_result_sha256 !== push.sha256 ||
          ["repository", "head", "target", "producer_head", "producer_source_sha256"].some(key => q[key] !== p[key]) ||
          JSON.stringify(q.command) !== JSON.stringify(["git", "ls-remote", "origin", "refs/heads/" + original.target]) ||
          q.status !== 0 || q.signal !== null || q.error !== null || q.stdout !== "") throw Error("original refusal or exact ref absence remains UNKNOWN");
      const source = spawnSync("git", ["--no-replace-objects", "-c", "core.fsmonitor=false", "show", p.producer_head + ":scripts/lane-deliver.mjs"],
        { cwd: repo, maxBuffer: 16 * 1024 * 1024 });
      if (source.status !== 0 || source.signal || source.error || !Buffer.isBuffer(source.stdout) || sha(source.stdout) !== p.producer_source_sha256) throw Error("original producing source differs");
      reason = "original Git push refused; exact original topic observed absent";
    } else {
    const created = typeof observed.created_at === "string" ? Date.parse(observed.created_at) : NaN;
    const at = typeof observed.observed_at === "string" ? Date.parse(observed.observed_at) : NaN;
    if (observed.version !== 1 || observed.repository !== original.repository || observed.target !== original.target ||
        observed.original_head !== original.head || observed.receipt_sha256 !== sha(raw) || observed.base !== "SignalGrid_Alpha" ||
        typeof observed.pr_head !== "string" || !/^[a-f0-9]{40}$/.test(observed.pr_head) || !Number.isInteger(observed.pr_number) || observed.pr_number <= 0 ||
        !Number.isFinite(created) || !Number.isFinite(at) || created > at || at > Date.now() || Date.now() - at > 300000 ||
        !Number.isInteger(observed.age_seconds) || observed.age_seconds < 0 || observed.age_seconds !== Math.floor((at - created) / 1000) ||
        !["BEHIND", "BLOCKED", "CLEAN", "DIRTY", "DRAFT", "HAS_HOOKS", "UNKNOWN", "UNSTABLE"].includes(observed.merge_state) ||
        !["failed", "pending", "success", "unknown"].includes(observed.check_state) ||
        ("steward_pending" in observed
          ? observed.steward_pending !== true || original.steward_pending !== true || observed.auto_merge_requested !== false
          : observed.auto_merge_requested !== true)) throw Error("pending metadata missing, stale or foreign");
    reason = observed.check_state === "failed" ? "terminal failed check" : observed.age_seconds >= 3600 ? "pending at least one hour" : null;
    }
    if (!reason) { console.log("pending heartbeat metadata is current; no new notification needed"); process.exit(0); }
    const { checkTickOwner, resumeArchivals, setAsideRefusedAttempt } = await import(require("node:url").pathToFileURL(path.join(repo, "scripts/lib/lane-attempt-store.mjs")).href);
    if (typeof checkTickOwner !== "function") throw Error("qualified read-only owner check unavailable");
    function activeOwner() {
      const owner = checkTickOwner(guardRoot, guardToken, shellPid), named = fs.lstatSync(records);
      if (owner.directory !== records || owner.token !== guardToken || owner.shellPid !== Number(shellPid) ||
          !named.isDirectory() || named.dev !== owner.store.dev || named.ino !== owner.store.ino ||
          (typeof process.getuid === "function" && named.uid !== process.getuid()) || (named.mode & 0o022)) throw Error("original notification store or owner changed");
      return owner;
    }
    const active = activeOwner(), store = active.store;
    function stillActive() {
      const current = activeOwner();
      if (current.openedSha256 !== active.openedSha256 || current.guard.dev !== active.guard.dev || current.guard.ino !== active.guard.ino ||
          current.store.dev !== active.store.dev || current.store.ino !== active.store.ino) throw Error("original active lease changed");
    }
    const id = "pending-heartbeat-" + sha(attempt), root = path.join(records, id);
    const files = { intent: root + ".attempt.json", ops: root + ".ops.json", output: root + ".output", terminal: root + ".terminal.json", receipt: root + ".submission.json" };
    // The cause identity excludes GET timing, transient output and ref snapshots.
    // Reusing the existing original-attempt ID also prevents another hand when a
    // later observation changes category. Failure/UNKNOWN never creates a new ID.
    const binding = refused ? { version: 1, kind: "refused-heartbeat-notification", attempt, receipt_sha256: sha(raw), repository: original.repository,
      target: original.target, original_head: original.head, producer_head: observed.producer_head, producer_source_sha256: observed.producer_source_sha256,
      push_result_sha256: observed.push_result_sha256, store: { dev: store.dev, ino: store.ino } } :
      { version: 1, kind: "pending-heartbeat-notification", attempt, receipt_sha256: sha(raw), repository: original.repository,
      target: original.target, original_head: original.head, pr_number: observed.pr_number, store: { dev: store.dev, ino: store.ino } };
    // A PERSISTED intent's store identity is compared reboot-tolerantly (same inode, valid
    // device numbers that may differ after a reboot), like every other persisted record.
    // Every other binding field stays exact; the live owner checks above stay strict.
    function sameNotificationBinding(prior, current) {
      if (!prior || typeof prior !== "object" || Array.isArray(prior)) return false;
      const { store: ps, ...pr } = prior, { store: cs, ...cr } = current;
      const ok = (n) => Number.isSafeInteger(n) && n >= 0;
      return JSON.stringify(pr) === JSON.stringify(cr) && !!ps && typeof ps === "object" && !Array.isArray(ps) &&
        Object.keys(ps).sort().join() === "dev,ino" && [ps.dev, ps.ino, cs.dev, cs.ino].every(ok) && ps.ino === cs.ino;
    }
    let retryOf = null;
    if (typeof resumeArchivals === "function") resumeArchivals(records); // finish an interrupted notice archival first
    if (Object.values(files).some(exists)) {
      const prior = JSON.parse(read(files.intent).toString("utf8"));
      if (!sameNotificationBinding(prior.binding, binding)) throw Error("notification intent binding differs");
      read(files.ops); read(files.output);
      const terminal = JSON.parse(read(files.terminal).toString("utf8"));
      if (!Number.isInteger(terminal.status) || terminal.status < 0 || terminal.status > 255 || terminal.signal !== null || terminal.error !== null) throw Error("notification parent terminal unknown");
      // Exit 1/2 is retried only when a readback proves nothing was published.
      // A notice is retried under its same id (shared rule, "move" shape).
      const retry = (terminal.status === 1 || terminal.status === 2) && typeof setAsideRefusedAttempt === "function" ?
        setAsideRefusedAttempt(repo, records, id, terminal.status, "move") : null;
      if (retry?.setAsideAs) {
        retryOf = { ...retry, stamp: new Date().toISOString() };
      } else if (retry?.done) {
        console.log("pending heartbeat notification already on the Hub (existing id); nothing to retry");
        process.exit(0);
      } else {
        read(files.receipt);
        console.log("pending heartbeat notification was already attempted; READBACK ONLY, no new hand");
        process.exit(0);
      }
    }
    const url = refused ? `https://github.com/${original.repository}/compare/SignalGrid_Alpha...${encodeURIComponent(original.target)}` : `https://github.com/${original.repository}/pull/${observed.pr_number}`;
    const op = { op: "raise", id, who: "cloud lane", domain: "lane", where: url,
      doing: "canonical delivery of a Mac heartbeat",
      blocked: refused ? `Original heartbeat ${reason}; source ${observed.producer_head}; original topic ${original.target} @ ${original.head}.` :
        `Protected heartbeat PR #${observed.pr_number} is ${reason}; original topic ${original.target} @ ${original.head}.`,
      need: "Cloud lane: inspect the current PR checks and source, then repair or land only through the existing protected review/CI route. This hand does not authorize resending, reposting or closing the original attempt." };
    stillActive();
    write(files.intent, { at: new Date().toISOString(), binding, state: "one distinct notification attempted; original heartbeat unchanged", receipt: files.receipt, ...(retryOf ? { retryOf } : {}) });
    write(files.ops, [op]);
    const fd = fs.openSync(files.output, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
    let result;
    try {
      if (!own(fs.fstatSync(fd))) throw Error("owned notification output required");
      stillActive();
      result = spawnSync(process.execPath, [path.join(repo, "scripts/lane-deliver.mjs"), "batch", files.ops, "--receipt", files.receipt],
        { cwd: repo, stdio: ["ignore", fd, fd] });
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    write(files.terminal, { at: new Date().toISOString(), status: result.status, signal: result.signal ?? null,
      error: result.error?.code ?? null, pid: result.pid ?? null, readback_only: true });
    if (result.status !== 0 || result.signal || result.error) throw Error("new notification remains unconfirmed");
    read(files.receipt);
    console.log(refused ? "refused original heartbeat: one distinct Cloud repair hand submitted; canonical merge unverified" : `pending heartbeat PR #${observed.pr_number}: one distinct Cloud hand submitted; canonical merge unverified`);
  })().catch(() => {
    console.log("RAISED HAND: pending heartbeat diagnostic or notification remains held; a refused send (exit 1/2) is retried next tick");
    process.exitCode = 1;
  });
JS
  }

  _hb_window="$QUIET_HEARTBEAT_MIN"
  _hb_submission=""
  _hb_attempt="${STAMP}-$$"
  _hb_retry=""
  local _hb_transport_exit _hb_registration_hold
  _hb_registration_hold="RAISED HAND: GitLab lane delivery or receipt readback is not registered; original heartbeat attempt retained; READBACK ONLY, no submission"
  # An independent parent-written terminal, not child output or a PID check,
  # closes an attempt. Unknown/interrupted mutations remain readback-only.
  if [ -e "$HB_LAST_ATTEMPT" ] || [ -L "$HB_LAST_ATTEMPT" ]; then
    _hb_previous="$(cat "$HB_LAST_ATTEMPT" 2>/dev/null)"
    if [ -L "$HB_LAST_ATTEMPT" ] || ! [[ "$_hb_previous" =~ ^[0-9]{8}T[0-9]{6}Z-[0-9]+$ ]]; then
      _hb_hold "unknown heartbeat receipt"; return 1
    fi
    # Follow refused/<name>.retried to the newest successor first: a tick that died
    # after preparing a resend (its .log written) but before moving the pointer left
    # the pointer on the predecessor; the readback rule applies to that successor.
    _hb_head="$(node "$EXECUTION_ROOT/scripts/lib/lane-attempt-store.mjs" retry-head "$EXECUTION_ROOT" "$RECORD_DIR" ".sg-heartbeat-${_hb_previous}" 2>/dev/null)" || _hb_head=""
    case "${_hb_head#.sg-heartbeat-}" in
      "$_hb_previous"|"") ;;
      *) if [[ "${_hb_head#.sg-heartbeat-}" =~ ^[0-9]{8}T[0-9]{6}Z-[0-9]+$ ]]; then _hb_previous="${_hb_head#.sg-heartbeat-}"; else _hb_hold "heartbeat retry chain names an unknown attempt"; return 1; fi
         # A marked successor with no files is a retry that never started (killed after
         # the marker, before prepare): start it now, under the id the marker names.
         if ! compgen -G "$RECORD_DIR/.sg-heartbeat-${_hb_previous}.*" >/dev/null; then
           _hb_attempt="$_hb_previous"; _hb_retry="{\"resumed\":true,\"successor\":\"$_hb_head\"}"
         fi ;;
    esac
    _hb_previous_log="$RECORD_DIR/.sg-heartbeat-${_hb_previous}.log"
    _hb_previous_exit="$RECORD_DIR/.sg-heartbeat-${_hb_previous}.exit"
    _hb_previous_receipt="$RECORD_DIR/.sg-heartbeat-${_hb_previous}.submission.json"
    # Current origin alone cannot establish where a retained attempt published.
    # Check the selected legacy origin and any original receipt before recovery.
    if node "$EXECUTION_ROOT/scripts/lane-deliver.mjs" check-transport "$_hb_previous_receipt" >/dev/null 2>&1; then
      _hb_transport_exit=0
    else
      _hb_transport_exit=$?
    fi
    case "$_hb_transport_exit" in
      0) ;;
      7) say "$_hb_registration_hold"; return 1 ;;
      *) say "RAISED HAND: lane delivery origin or receipt binding is unavailable; original heartbeat attempt retained; READBACK ONLY, no submission"; return 1 ;;
    esac
    # Heartbeats follow the hands' rule: killed (no .exit) or refused (exit 1/2) is
    # sent again only when the shared readback proves nothing was published (no
    # receipt: killed before its push; receipt: its target ref absent on origin).
    # The original stays in place; the new attempt names it in retryOf.
    _hb_previous_status=""
    [ -f "$_hb_previous_exit" ] && [ ! -L "$_hb_previous_exit" ] && _hb_previous_status="$(cat "$_hb_previous_exit" 2>/dev/null)"
    if [ -f "$_hb_previous_log" ] && [ ! -L "$_hb_previous_log" ] && [ ! -L "$_hb_previous_exit" ] && [ ! -L "$_hb_previous_receipt" ]; then
      case "$_hb_previous_status" in
        ""|1|2)
          _hb_retry="$(node "$EXECUTION_ROOT/scripts/lib/lane-attempt-store.mjs" retry-refused "$EXECUTION_ROOT" "$RECORD_DIR" ".sg-heartbeat-${_hb_previous}" "${_hb_previous_status:-none}" ".sg-heartbeat-${_hb_attempt}" 2>/dev/null)" || _hb_retry=""
          case "$_hb_retry" in *'"successor"'*) ;; *) _hb_retry="" ;; esac ;;
      esac
    fi
    # Killed after its push (receipt names a ref now on origin): read it back like exit 3.
    if [ -z "$_hb_retry" ] && [ -z "$_hb_previous_status" ] && [ -f "$_hb_previous_receipt" ] &&
       case "$(node "$EXECUTION_ROOT/scripts/lib/lane-attempt-store.mjs" refused-disposition "$EXECUTION_ROOT" "$_hb_previous_receipt" 2>/dev/null)" in published|landed) true ;; *) false ;; esac; then
      _hb_previous_status=3
    fi
  fi
  if [ -n "$_hb_retry" ]; then
    say "heartbeat ${_hb_previous} published nothing (readback); sending it again"
  elif [ -e "$HB_LAST_ATTEMPT" ] || [ -L "$HB_LAST_ATTEMPT" ]; then
    if [ ! -f "$_hb_previous_log" ] || [ -L "$_hb_previous_log" ] || [ -z "$_hb_previous_status" ]; then
      _hb_hold "unfinished heartbeat receipt"; return 1
    fi
    case "$_hb_previous_status" in
      0|1|2|3|4) ;;
      7) say "$_hb_registration_hold"; return 1 ;;
      *) _hb_hold "invalid independent heartbeat terminal"; return 1 ;;
    esac
    # The immutable receipt is written BEFORE push. A refused push or later
    # cleanup can still exit 1/2; that receipt always binds the ORIGINAL attempt.
    _hb_submission="$RECORD_DIR/.sg-heartbeat-${_hb_previous}.submission.json"
    if [ -e "$_hb_submission" ] || [ -L "$_hb_submission" ]; then
      if [ ! -f "$_hb_submission" ] || [ -L "$_hb_submission" ]; then
        _hb_hold "original heartbeat submission binding is not a regular owned receipt"; return 1
      fi
    else
      _hb_hold "unconfirmed/unfinished heartbeat lacks its exact submission binding"; return 1
    fi
  fi
  # A lost pointer alongside existing attempt evidence is damage, never a first run.
  if [ ! -e "$HB_LAST_ATTEMPT" ] && [ -n "$(find "$RECORD_DIR" -maxdepth 1 -name '.sg-heartbeat-*' -print -quit)" ]; then
    _hb_hold "heartbeat pointer missing beside original attempt evidence"; return 1
  fi
  # Keep the tick's OWN delivered heartbeat PR current. The mainline ruleset is
  # strict, so every mainline merge leaves that PR behind and nothing else refreshes
  # it; the next heartbeat waits for it to merge, so a behind PR makes a running Mac
  # look silent (PR #1698 review, HIGH). This runs on every tick, before the
  # throttle below, and only for an attempt that exited 0. The script updates the
  # branch only when a fresh GET proves the PR is the tick's own (lane/mac-mail-*
  # topic, this repo, our gh user) at the head the tick recorded, and claims a
  # refresh only after a second GET shows the head moved; any doubt touches
  # nothing. Its outcome is logged and never fails or delays the tick.
  if [ -n "$_hb_submission" ] && [ "$_hb_previous_status" = "0" ]; then
    _hb_refresh="$(node "$EXECUTION_ROOT/scripts/lane-heartbeat-refresh.mjs" "$_hb_submission" 2>&1)"
    say "${_hb_refresh:-heartbeat-refresh: no output}"
  fi
  # Throttle a result IDENTICAL to the last attempted one ("quiet" again, the same
  # "skipped: …" again, the same failure again) inside the window; anything that
  # differs from the previous attempt submits now. A tick that ACTED names
  # what it did, so its result differs and submits immediately. `find -mmin -N` and the
  # `cat` comparison are BSD/bash-3.2 safe; a missing result file compares unequal.
  LAST_RESULT=""
  [ -f "$HB_LAST_RESULT" ] && LAST_RESULT="$(cat "$HB_LAST_RESULT" 2>/dev/null)"
  if [ -z "$_hb_retry" ] && [ "$RESULT" = "$LAST_RESULT" ] && [ -f "$HB_LAST_ATTEMPT" ] && [ -n "$(find "$HB_LAST_ATTEMPT" -mmin -"$_hb_window" 2>/dev/null)" ]; then
    say "unchanged ($RESULT), last submission attempt <${_hb_window}m ago — no new mail PR; original submission not rechecked"
    return 0
  fi
  # A due/changed observation checks the original submission before any new one.
  # Unchanged ticks do not fetch and write duplicate observations every five minutes.
  if [ -n "$_hb_submission" ]; then
    # A direct child, as for tick-acquire: the owner check compares process.ppid with "$$",
    # and stock bash 3.2 forks a subshell for every $(...). With the helper inside a
    # substitution every due readback failed that check, the tick held, and no later
    # heartbeat was sent. Output goes to a file and is read back.
    _hb_readback_file="$(mktemp "${TMPDIR:-/tmp}/sg-hb-readback.XXXXXX" 2>/dev/null)" || _hb_readback_file=""
    if [ -n "$_hb_readback_file" ]; then
      node "$EXECUTION_ROOT/scripts/lane-deliver.mjs" readback "$_hb_submission" --pending-cadence "${TICK_OWNER_TOKEN:-}" "$$" >"$_hb_readback_file" 2>&1
      _hb_readback_exit=$?
      _hb_readback="$(cat "$_hb_readback_file" 2>/dev/null)"; rm -f "$_hb_readback_file"
    else
      _hb_readback="no temp file under ${TMPDIR:-/tmp}; readback not run"; _hb_readback_exit=1
    fi
    if [ "$_hb_readback_exit" = "0" ]; then
      say "$_hb_readback"
    else
      if [ "$_hb_readback_exit" = "7" ]; then
        say "$_hb_registration_hold"; return 1
      fi
      if [ "$_hb_readback_exit" = "6" ]; then
        say "$_hb_readback"; return 0
      fi
      if [ "$_hb_readback_exit" = "4" ] || [ "$_hb_readback_exit" = "5" ]; then
        say "$_hb_readback"
        _hb_pending_hand "$_hb_readback" || _hb_hold "pending heartbeat has no new qualified notification"
        return 0
      fi
      _hb_hold "original heartbeat canonical readback is unavailable"; return 1
    fi
  fi
  # --no-wake: the tick heartbeat is a STALENESS record, read from the heartbeat
  # FILE by the cloud steward's hourly cycle — it never carries cloud-addressed
  # mail (append_unread_state reports THIS lane's inbox, mac's), so it must not
  # post the mailbox-PR comment that wakes the cloud lane. Real cloud mail travels
  # on a separate `lane-deliver send` (no --no-wake), which still wakes at once;
  # mail topics pass their required checks before merging. This ends the
  # every-tick quiet wake that flooded the cloud session (owner decision 2026-09-23).
  # Sync the intent before calling a mutating child, and its independent terminal
  # afterwards. Existing receipts remain immutable; no automatic unknown override.

  _hb_log="$RECORD_DIR/.sg-heartbeat-${_hb_attempt}.log"
  if ! tick_record prepare "$_hb_log" "$_hb_attempt" "$RESULT" "$HB_LAST_ATTEMPT" "$HB_LAST_RESULT" ${_hb_retry:+"$_hb_retry"}; then
    say "WARN could not preserve heartbeat intent; no submission"; return 1
  fi
  if node "$EXECUTION_ROOT/scripts/lane-deliver.mjs" heartbeat mac-lane-tick "$RESULT" --no-wake --receipt "$RECORD_DIR/.sg-heartbeat-${_hb_attempt}.submission.json" >>"$_hb_log" 2>&1; then
    _hb_exit=0
  else
    _hb_exit=$?
  fi
  if ! tick_record terminal "$RECORD_DIR/.sg-heartbeat-${_hb_attempt}.exit" "$_hb_exit"; then
    _hb_hold "heartbeat terminal not recorded" "$_hb_attempt"; return 1
  fi
  if [ "$_hb_exit" = "0" ]; then
    say "heartbeat submitted for protected PR merge: $RESULT"
  elif [ "$_hb_exit" = "7" ]; then
    say "$_hb_registration_hold"; return 1
  else
    say "WARN heartbeat submission not confirmed (exit $_hb_exit); receipt $_hb_log: $RESULT"
    _hb_hold "heartbeat submission remains unconfirmed" "$_hb_attempt"
  fi
}

# ── the tick's own worktree, separate from every executable source version ────────
# DETACHED at origin/SignalGrid_Alpha on purpose: a worktree that held the branch
# would make `git checkout SignalGrid_Alpha` in the main checkout refuse ("already
# checked out at …"), which is the person's next move after parking. Nothing here
# is pushed from a branch except the mac/tick-<stamp> result branches (step d).
# TICK_WT was derived from the canonical main worktree, not a version path.
# The launch-claims gate rewrites its two count files when a count drops, and exits 0. Left
# here by an earlier tick, they made every later tick skip as "dirty too" (#1502). They are
# put back only on proof: nothing else is changed, nothing is staged, and the gate of the
# bound source, run in a throwaway worktree of this HEAD, writes the same bytes. The gate never
# makes a file executable, so a file that is one was changed by somebody. Anything else
# still stops the tick. Another process may write at any moment, so no step overwrites: the
# file is moved aside in one rename, what was moved is what gets compared, and
# `sg_link_exact` puts a file in place only where nothing is. The index is never touched.
# Only these two files: docs/agent/launch-claims-docs-ceiling.json and
# docs/agent/launch-claims-retired-labels-ceiling.json
sg_put_back_gate_counts() {
  local _gc_dirty _gc_sha _gc_git _gc_tmp _gc_kept _gc_file
  _gc_dirty="$(git -C "$TICK_WT" status --porcelain 8<&-)" || return 0
  [ -n "$_gc_dirty" ] || return 0
  if printf '%s\n' "$_gc_dirty" | grep -qvxE ' M docs/agent/launch-claims-(docs|retired-labels)-ceiling\.json'; then return 0; fi
  if [ "${DRY:-0}" != "0" ]; then say "dry-run: would check whether the count files are the work of the launch-claims gate"; return 0; fi
  _gc_sha="$(git -C "$TICK_WT" rev-parse HEAD 8<&-)" || return 0
  _gc_git="$(git -C "$TICK_WT" rev-parse --absolute-git-dir 8<&-)" || return 0
  _gc_tmp="$(mktemp -d "${TMPDIR:-/tmp}/sg-gate-counts.XXXXXX")" || return 0
  if git -C "$TICK_WT" -c core.hooksPath=/dev/null worktree add -q --detach "$_gc_tmp/copy" "$_gc_sha" >/dev/null 2>&1 8<&- \
    && sg_run_bounded 120 bash -c 'cd "$1" && exec node "$2"' _ "$_gc_tmp/copy" "$EXECUTION_ROOT/scripts/check-launch-claims.mjs" >/dev/null 2>&1 8<&-; then
    for _gc_file in $(printf '%s\n' "$_gc_dirty" | cut -c4-); do
      if [ -x "$TICK_WT/$_gc_file" ] || ! cmp -s "$TICK_WT/$_gc_file" "$_gc_tmp/copy/$_gc_file"; then _gc_drop; return 0; fi
    done
    # The proof takes time: something staged meanwhile (or a new commit) means a person is at work.
    if ! git -C "$TICK_WT" diff --cached --quiet "$_gc_sha" 8<&-; then _gc_drop; return 0; fi
    for _gc_file in $(printf '%s\n' "$_gc_dirty" | cut -c4-); do
      # Inside the git directory, so it is never dirt.
      _gc_kept="$(mktemp -d "$_gc_git/sg-gate-counts.XXXXXX")" || break
      git -C "$TICK_WT" show "$_gc_sha:$_gc_file" > "$_gc_kept/committed" 2>/dev/null 8<&- || { rm -f "$_gc_kept/committed"; rmdir "$_gc_kept" 2>/dev/null; break; }
      # A worktree on another volume cannot be linked back into, so nothing is moved there.
      if ! sg_link_exact "$TICK_WT/$_gc_file" "$_gc_kept/probe" 2>/dev/null; then
        say "left $_gc_file as it is: no link is possible between the tick worktree and its git directory"; rm -f "$_gc_kept/committed"; rmdir "$_gc_kept" 2>/dev/null; break
      fi
      rm -f "$_gc_kept/probe"
      # The exit code does not say whether the rename happened, so what is there decides; and
      # `rmdir` cannot remove a directory that still holds a version.
      mv "$TICK_WT/$_gc_file" "$_gc_kept/found" 2>/dev/null || true
      if [ ! -e "$_gc_kept/found" ]; then
        say "left $_gc_file as it is: it could not be moved aside"; rm -f "$_gc_kept/committed"; rmdir "$_gc_kept" 2>/dev/null || true; break
      fi
      # The moved version stays in the git directory after a restore: a process may still hold
      # it open and write into it. It is a few KB, and only a restore leaves one.
      if [ -L "$_gc_kept/found" ]; then
        say "could not put $_gc_file in place: what was moved is a link, kept at $_gc_kept/found"
      elif [ ! -x "$_gc_kept/found" ] && cmp -s "$_gc_kept/found" "$_gc_tmp/copy/$_gc_file" \
        && git -C "$TICK_WT" diff --cached --quiet "$_gc_sha" 8<&- && sg_link_exact "$_gc_kept/committed" "$TICK_WT/$_gc_file" 2>/dev/null; then
        say "put back $_gc_file (exactly what the launch-claims gate writes at this commit); the moved version is kept at $_gc_kept/found"
      elif sg_link_exact "$_gc_kept/found" "$TICK_WT/$_gc_file" 2>/dev/null; then
        rm -f "$_gc_kept/found" "$_gc_kept/committed"; rmdir "$_gc_kept" 2>/dev/null
      else
        say "could not put $_gc_file in place; the version that was there is kept at $_gc_kept/found"
      fi
    done
  fi
  _gc_drop
}
# Removes the proof worktree without force, after its two count files are as committed again: git
# refuses when anything else in it is not, and then it stays and is said.
_gc_drop() {
  git -C "$_gc_tmp/copy" checkout -q -- 'docs/agent/launch-claims-*-ceiling.json' >/dev/null 2>&1 8<&-
  if [ -e "$_gc_tmp/copy" ] && ! git -C "$TICK_WT" worktree remove "$_gc_tmp/copy" >/dev/null 2>&1 8<&-; then
    say "left the proof worktree at $_gc_tmp/copy: git would not remove it"; return 0
  fi
  rmdir "$_gc_tmp" 2>/dev/null || true
}
# link(2) on exactly these two names. The `ln` command puts its file INSIDE a target that is a
# directory or a link to one, and reports success; this fails on every target that exists.
sg_link_exact() {
  node -e 'require("node:fs").linkSync(process.argv[1], process.argv[2])' "$1" "$2" 8<&-
}
IN_TICK_WT=0
use_tick_worktree() {
  why="$1"
  # RESULT goes into the public heartbeat, so it names no path; the local log does.
  if [ ! -e "$TICK_WT/.git" ]; then
    if ! git worktree add -q --detach "$TICK_WT" origin/SignalGrid_Alpha >/dev/null 2>&1; then
      RESULT="skipped: $why; and the tick worktree could not be created"
      say "$RESULT [$TICK_WT]"
      heartbeat
      exit 0
    fi
    say "created the tick worktree at $TICK_WT (detached at origin/SignalGrid_Alpha)"
  fi
  if ! cd "$TICK_WT"; then
    RESULT="skipped: $why; and the tick worktree cannot be entered"
    say "$RESULT [$TICK_WT]"
    heartbeat
    exit 0
  fi
  node "$EXECUTION_ROOT/scripts/lib/tick-runtime.mjs" context "$EXECUTION_ROOT" "$TICK_WT" >/dev/null || exit 1
  sg_put_back_gate_counts
  if [ -n "$(git status --porcelain)" ]; then
    RESULT="skipped: $why; and the tick worktree is dirty too (a person's work; not touching it)"
    say "$RESULT [$TICK_WT]"
    heartbeat
    exit 0
  fi
  IN_TICK_WT=1
  say "$why — ticking from the tick worktree at $TICK_WT instead"
}

# ── a. sync, never over a person's work ──────────────────────────────────────
# Bounded: a hung network must not hold the tick (and its guard) forever. git runs
# in its own session/process group; at the limit the WHOLE group (ssh, credential
# helpers) gets TERM, then KILL 2 s later, and the wrapper exits 124.
sg_run_bounded() {
  perl -MPOSIX -e '
    my $limit = shift; my $pid = fork; exit 125 unless defined $pid;
    if (!$pid) { POSIX::setsid(); exec @ARGV or POSIX::_exit(127); }
    $SIG{ALRM} = sub { kill "TERM", -$pid; sleep 2; kill "KILL", -$pid; waitpid($pid, 0); exit 124 };
    alarm $limit; waitpid($pid, 0); my $status = $?; alarm 0;
    exit(($status & 127) ? 128 + ($status & 127) : $status >> 8);' "$@"
}
use_tick_worktree "separate mutable tick worktree; executable source remains fixed"

# 8<&-: the tick guard (FD8) never leaks into git, ssh or credential helpers.
if ! sg_run_bounded "${SIGNALGRID_TICK_FETCH_TIMEOUT_SEC:-120}" git fetch origin --prune >/dev/null 2>&1 8<&-; then
  RESULT="skipped: origin unreachable (offline?)"
  say "$RESULT"
  heartbeat
  exit 0
fi

# ── b. fast-forward + deps only when the lockfile moved ──────────────────────
if ! git merge-base --is-ancestor origin/SignalGrid_Alpha HEAD 2>/dev/null; then
  if git checkout -q --detach origin/SignalGrid_Alpha; then
    say "tick worktree moved to origin/SignalGrid_Alpha $(git rev-parse --short HEAD)"
  else
    RESULT="failed: the tick worktree could not move to mainline"
    say "$RESULT"
    heartbeat
    exit 1
  fi
fi

if ! command -v pnpm >/dev/null 2>&1 || ! command -v node >/dev/null 2>&1; then
  RESULT="skipped: pnpm or node not on PATH for launchd (edit PATH at the top of lane-tick.sh)"
  say "$RESULT"
  # This arm was the ONE early exit with no heartbeat, and it is the arm most
  # likely to fire under launchd (a minimal PATH is launchd's default). The cloud
  # steward escalates on a MISSING heartbeat, so a tick that dies here looked
  # exactly like a Mac that never ran — the loudest possible failure reported as
  # silence. `heartbeat` itself shells to node and will WARN if it cannot; that is
  # still more than nothing, and it costs one line.
  heartbeat
  exit 0
fi
# Keep the tick alive and honest while another chain owns this host's heavyweight lane.
defer_host_verification() {
  RESULT="deferred: $SG_VERIFY_LOCK_REASON; sim requests and objective evaluation not run"
  say "$RESULT"
  heartbeat
}
SIM_HOST_DEFERRED=0
if [ "$DRY" = "0" ]; then
  _verify_cache="$HOME/Library/Caches/signalgrid"
  mkdir -p "$_verify_cache" || { SG_VERIFY_LOCK_REASON="host verification cache unavailable"; defer_host_verification; exit 1; }
  _verify_helper="$(mktemp "$_verify_cache/host-verification.XXXXXX")" || { SG_VERIFY_LOCK_REASON="host verification reader unavailable"; defer_host_verification; exit 1; }
  _verify_sha="$(git -C "$EXECUTION_ROOT" rev-parse HEAD)"
  if ! git -C "$EXECUTION_ROOT" show "$_verify_sha:scripts/mac/host-verification-lock.sh" > "$_verify_helper"; then
    rm -f "$_verify_helper"; SG_VERIFY_LOCK_REASON="mainline host verification helper unavailable"; defer_host_verification; exit 1
  fi
  # The digest of the helper this tick actually sources. The publication step requires it to equal the
  # helper it binds with its other dependencies, so a drifted helper can admit nothing public.
  SG_VERIFY_HELPER_SHA256="$(shasum -a 256 "$_verify_helper" 2>/dev/null | cut -d' ' -f1)"
  export SG_VERIFY_HELPER_SHA256
  # shellcheck source=/dev/null
  . "$_verify_helper" || { rm -f "$_verify_helper"; SG_VERIFY_LOCK_REASON="mainline host verification helper could not load"; defer_host_verification; exit 1; }
  rm -f "$_verify_helper"
  # Bounded ordinary admission, the same helper call publication uses: build-tick.sh takes this lock
  # on the same 300 s launchd interval, so a single attempt can lose to a chain that frees it later.
  # The holder is the local brain's read-only audits, held for a whole model call. Measured on the Mac,
  # 2026-11-27, over the last 32 audits: completion spacing min 92 s / median 134 s / max 313 s with a
  # 28 s gap between audits, and the single attempt was deferred on 71-89% of ticks per day.
  # 240 s covers the median with wide margin and most of the spread. Not 330: longer than the 300 s
  # period. Not 180: covers the median but little of the tail. Overlap is not a concern at 240 s:
  # launchd does not start a job that is still running and the tick guard (FD 8) makes a second
  # tick exit without work. Only "held by another chain" is waited on. The bound is fixed and checked
  # here (1-240 s, the helper's ceiling): a bad value defers without any attempt rather than waiting
  # forever or silently becoming a single attempt. A sourced helper without the bounded function (or
  # with an older, lower ceiling) also defers; there is no fallback admission. Once acquired, the lock
  # is held exactly as long as before.
  SIM_ADMISSION_WAIT_SEC=240
  case "$SIM_ADMISSION_WAIT_SEC" in
    [1-9]|[1-9][0-9]|1[0-9][0-9]|2[0-3][0-9]|240) _sim_bound_ok=1 ;;
    *) _sim_bound_ok=0 ;;
  esac
  if [ "$_sim_bound_ok" != "1" ]; then
    SG_VERIFY_LOCK_REASON="invalid sim admission bound"; _sim_admitted=0
  elif ! declare -F sg_host_verify_acquire_bounded >/dev/null; then
    SG_VERIFY_LOCK_REASON="mainline host verification helper has no bounded admission"; _sim_admitted=0
  elif sg_host_verify_acquire_bounded "$HOME/Library/Caches/signalgrid/host-verification.lock" "$SIM_ADMISSION_WAIT_SEC"; then
    _sim_admitted=1
  else
    _sim_admitted=0
  fi
  if [ "$_sim_admitted" != "1" ]; then
    RESULT="deferred: $SG_VERIFY_LOCK_REASON; sim requests and objective evaluation not run"
    say "$RESULT"
    SIM_HOST_DEFERRED=1
  fi
fi
# A busy sim/objective lane skips only work covered by that reservation. Step d3
# still inspects review jobs and uses its own bounded ordinary host admission.
# No install, sim, objective or estate operation below runs without admission.
if [ "$SIM_HOST_DEFERRED" = "0" ]; then
LOCK_SHA="$(shasum -a 256 pnpm-lock.yaml 2>/dev/null | cut -d' ' -f1)"
INSTALL_STAMP="node_modules/.sg-installed-lock-sha"
if [ -z "$LOCK_SHA" ] || [ ! -f "$INSTALL_STAMP" ] || [ "$(cat "$INSTALL_STAMP" 2>/dev/null)" != "$LOCK_SHA" ]; then
  if [ "$DRY" = "1" ]; then
    say "dry-run: would pnpm install --frozen-lockfile"
  elif pnpm install --frozen-lockfile >/dev/null 2>&1; then
    printf '%s' "$LOCK_SHA" > "$INSTALL_STAMP"
    say "pnpm install --frozen-lockfile (lockfile moved)"
  else
    RESULT="failed: pnpm install --frozen-lockfile (see signalgrid-lane-tick.log)"
    say "$RESULT"
    heartbeat
    exit 1
  fi
fi

# ── c. run what the cloud asked for ──────────────────────────────────────────
# `--plan` prints one `  PENDING <id> …` line per request it would run, then a
# `--plan: N request(s) PENDING …` summary. Until 2026-09-06 it printed NEITHER —
# the word PENDING lived only in that file's `//` comments — so this grep matched
# nothing on every tick since the tick was written, the count was always 0, and
# step (c), the only reason this script runs unattended, never once fired.
#
# The old line also swallowed a broken planner: `2>/dev/null | grep -c … || true`
# turns a crash into "0", which reads as "nothing to do". A plan this tick cannot
# READ is now a failure, never an empty queue — the summary line must be present.
PLAN_OUT="$(node scripts/mac/run-requests.mjs --plan 2>/dev/null)"
PLAN_STATUS=$?
if [ "$PLAN_STATUS" != "0" ] || ! printf '%s\n' "$PLAN_OUT" | grep -q '^--plan: [0-9][0-9]* request'; then
  RESULT="failed: could not read the sim-request plan (run-requests.mjs --plan exited $PLAN_STATUS with no roster) — pending work was NOT counted, and is NOT known to be zero"
  say "$RESULT"
  heartbeat
  exit 1
fi
PENDING="$(printf '%s\n' "$PLAN_OUT" | grep -c '^  PENDING')"
PENDING="${PENDING:-0}"
SIM_RESULT="sim: no pending requests"
if [ "$PENDING" = "0" ]; then
  say "no pending sim requests"
else
  say "$PENDING pending sim request(s)"
  if [ "$DRY" = "1" ]; then
    say "dry-run: would pnpm run sim:run-requests"
  else
    # Preserve the actual runner roster and exit. A safe host deferral exits 0
    # without running/writing anything; the earlier plan is not an execution receipt.
    RUN_OUT="$(pnpm run sim:run-requests)"
    RUN_STATUS=$?
    printf '%s\n' "$RUN_OUT" | while IFS= read -r _l; do say "  $_l"; done
    SIM_RESULT="$(printf '%s\n' "$RUN_OUT" | node -e '
const lines = require("node:fs").readFileSync(0, "utf8").split("\n").filter(l => l.startsWith("--outcomes: "));
try {
  if (lines.length !== 1) throw Error("missing or duplicate summary");
  const s = JSON.parse(lines[0].slice("--outcomes: ".length));
  const counts = ["considered", "executed", "deferred", "notRun", "failed"];
  const keys = ["schema", ...counts].sort();
  if (Object.keys(s).sort().join() !== keys.join() || s.schema !== "signalgrid-sim-request-outcomes/v1" ||
      !counts.every(k => Number.isSafeInteger(s[k]) && s[k] >= 0) ||
      s.executed + s.deferred + s.notRun !== s.considered || s.failed > s.executed + s.notRun ||
      process.argv[1] !== String(s.failed > 0 ? 1 : 0)) throw Error("invalid counts or exit");
  console.log(`sim: executed operations in ${s.executed} request(s); deferred ${s.deferred}; not run ${s.notRun}; failed ${s.failed}`);
} catch {
  process.exitCode = 1;
}
' "$RUN_STATUS")"
    if [ "$?" != "0" ]; then
      SIM_RESULT="sim-request outcome UNKNOWN (runner exit $RUN_STATUS; missing or invalid summary); planned $PENDING — see run log, no execution count inferred"
    fi
    say "$SIM_RESULT"
  fi
fi

# ── c'. evaluate + replan (DR-056) — AFTER step c, never before ──────────────
# run-requests.mjs samples provenance.workingTreeClean from `git status --porcelain`
# (untracked included) at ITS launch; a state file written before step c would stamp
# every result in this tick dirty. The loop rewrites docs/agent/objective-state.json only
# when the DECISION changed, queues at most one request the tick can actually run, and
# mails the cloud once per NEW escalation id. A loop that cannot run is named in the
# heartbeat, never swallowed (DR-054).
LOOP_VERDICT="not run"
if [ "$DRY" = "1" ]; then
  say "dry-run: would node scripts/objective-loop.mjs --write --deliver"
  LOOP_VERDICT="dry-run"
else
  LOOP_OUT="$(node "$EXECUTION_ROOT/scripts/objective-loop.mjs" --write --deliver --work-root "$TICK_WT" 2>&1)"
  LOOP_STATUS=$?
  # Select the summary by its PREFIX, never by position: a node warning on stderr would
  # otherwise become the verdict in the commit message and the heartbeat.
  LOOP_LINE="$(printf '%s\n' "$LOOP_OUT" | grep -m1 '^objective-loop: ' || true)"
  say "${LOOP_LINE:-objective-loop printed no summary line}"
  if [ "$LOOP_STATUS" = "0" ]; then
    printf '%s\n' "$LOOP_OUT" | grep -E '^(RAISED HAND:|WARN )' | while IFS= read -r _l; do say "  $_l"; done
  fi
  if [ "$LOOP_STATUS" = "0" ] && [ -n "$LOOP_LINE" ]; then
    LOOP_VERDICT="${LOOP_LINE#objective-loop: }"
    LOOP_VERDICT="${LOOP_VERDICT%% —*}"
  elif [ "$LOOP_STATUS" = "0" ]; then
    LOOP_VERDICT="BROKEN (no summary line)"
  else
    LOOP_VERDICT="BROKEN (objective-loop exit $LOOP_STATUS)"
    printf '%s\n' "$LOOP_OUT" | tail -n +2 | while IFS= read -r _l; do say "  $_l"; done
  fi
fi

# ── d. deliver results on a mac/tick-* branch ────────────────────────────────
if [ -n "$(git status --porcelain -- artifacts/sim-results artifacts/live-evidence docs/agent/objective-state.json artifacts/sim-requests 2>/dev/null)" ]; then
  TICK_BRANCH="mac/tick-$STAMP"
  if [ "$DRY" = "1" ]; then
    say "dry-run: would commit results to $TICK_BRANCH and push"
  else
    # RESULT used to be assigned AFTER this chain unconditionally, so a checkout,
    # commit or push that failed still heartbeat "results on mac/tick-<stamp>" — the
    # cloud lane was told work had been delivered to a branch that does not exist on
    # origin. The claim now lives INSIDE the success arm, and the failure arm says
    # what actually happened.
    # A new result file moves the tracked-file count, and the derived coverage
    # page is gated against it (check-surface-review-coverage): the first tick PR
    # (#844, 2026-09-18) went red on exactly that and needed a cloud commit to
    # land. Re-derive the page here so the result lands on its own.
    #
    # ORDER MATTERS: the page counts TRACKED files (git ls-files). Deriving it before
    # `git add` counted nothing new, so a tick that queued its first sim request (#1052,
    # 2026-09-25) committed a page derived without the request file and went red on the
    # very gate this block exists to satisfy. Stage the new files first, derive second,
    # then stage the page.
    if git checkout -q -b "$TICK_BRANCH" \
      && git add artifacts/sim-results artifacts/live-evidence docs/agent/objective-state.json artifacts/sim-requests 2>/dev/null \
      && { node scripts/check-surface-review-coverage.mjs --write >/dev/null 2>&1 \
           || say "WARN could not re-derive docs/agent/SURFACE_REVIEW_COVERAGE.md — the PR will fail the coverage gate until it is"; } \
      && git add docs/agent/SURFACE_REVIEW_COVERAGE.md 2>/dev/null \
      && git commit -q -m "Mac tick $STAMP: sim outcomes; objective loop: $LOOP_VERDICT" \
      && git push -q -u origin "$TICK_BRANCH"; then
      say "pushed $TICK_BRANCH (the cloud steward opens its PR within the hour)"
      RESULT="$SIM_RESULT; changes on ${TICK_BRANCH#mac\/}"
      if command -v gh >/dev/null 2>&1; then
        gh pr create --base SignalGrid_Alpha --head "$TICK_BRANCH" --fill >/dev/null 2>&1 && say "opened the PR for $TICK_BRANCH"
      fi
    else
      RESULT="failed: $SIM_RESULT; the ${TICK_BRANCH#mac\/} commit and push chain broke — the cloud lane CANNOT see the changes; they are still in this checkout"
      say "$RESULT"
      # The loop's own writes are put back so the next tick does not find a dirty
      # worktree and skip forever (a latched-off executor is the silent stall DR-054
      # forbids). Sim RESULTS are deliberately left: they are evidence, not derivable.
      # Reset the INDEX first: `git checkout -- <path>` restores from the index, and `git clean`
      # skips a path the index holds, so after a failed `git commit` both would be no-ops.
      git reset -q -- docs/agent/objective-state.json artifacts/sim-requests >/dev/null 2>&1 || true
      if git ls-files --error-unmatch docs/agent/objective-state.json >/dev/null 2>&1; then
        git checkout -q -- docs/agent/objective-state.json 2>/dev/null || true
      else
        rm -f docs/agent/objective-state.json
      fi
      git clean -fq -- "artifacts/sim-requests/objective-loop-*.json" >/dev/null 2>&1 || true
      # ...and re-derive the decision next tick. Independent per-escalation attempt
      # records remain intact: forgetting this stamp never permits re-submission.
      rm -f node_modules/.sg-objective-loop-last.json
    fi
    if [ "$IN_TICK_WT" = "1" ]; then
      git checkout -q --detach origin/SignalGrid_Alpha || say "WARN could not return the tick worktree to origin/SignalGrid_Alpha"
    else
      git checkout -q SignalGrid_Alpha || say "WARN could not return the checkout to SignalGrid_Alpha"
    fi
  fi
elif [ "$PENDING" != "0" ] && [ "$DRY" = "0" ]; then
  RESULT="$SIM_RESULT; no new result files (see the run log)"
fi

# Unread mail reaches RESULT through append_unread_state (check-lane-messages.mjs
# --unread-summary), called by heartbeat below. A block here once grepped
# `lane-message.mjs inbox` for '→ mac', an arrow that CLI never prints, so it could
# not fire; scripts/check-sim-scripts-selfcheck.mjs rule (i) keeps it from returning.

RESULT="$RESULT; objective: $LOOP_VERDICT"
fi # sim/objective host admitted (or dry run)

# ── d2. the estate queue, at most hourly ─────────────────────────────────────
# The owner gave the Mac brain the estate (2026-10-23; #1546, 2026-10-29). The queue
# is scripts/mac/estate-queue.mjs: it closes a PR whose head is already on mainline
# and merges mainline into a PR that is behind without conflict, at most ESTATE_MAX
# per run, and only reports everything else (it never merges a PR). Hourly, so a
# 5-minute tick does not re-run CI on the same PRs every few minutes; the stamp lives
# in the shared private store, like the heartbeat's.
ESTATE_STAMP="$RECORD_DIR/.sg-estate-last"
ESTATE_MAX="${SIGNALGRID_ESTATE_MAX:-3}"
if [ "${SIM_HOST_DEFERRED:-0}" = "0" ] && [ -f scripts/mac/estate-queue.mjs ] && command -v gh >/dev/null 2>&1; then
  if [ -z "$(find "$ESTATE_STAMP" -mmin -60 2>/dev/null)" ]; then
    if [ "$DRY" = "1" ]; then
      _est="$(node scripts/mac/estate-queue.mjs plan 2>&1 | tail -1)"
      say "dry-run: would execute the estate queue (max $ESTATE_MAX); plan: $_est"
    else
      _est="$(node scripts/mac/estate-queue.mjs execute --max "$ESTATE_MAX" --cursor-file "$RECORD_DIR/.sg-estate-cursor" 2>&1)"
      _est_rc=$?
      printf '%s\n' "$_est" | while IFS= read -r _l; do say "  $_l"; done
      # Without the stamp the hourly throttle is gone and the queue runs every tick.
      touch "$ESTATE_STAMP" 2>/dev/null || say "WARN could not write $ESTATE_STAMP; the estate queue will re-run next tick"
      if ! tick_record estate "$ESTATE_RESULT" "$_est_rc"; then RESULT="$RESULT; estate outcome could not be retained"; fi
    fi
  fi
else
  say "estate queue not run: host deferred, scripts/mac/estate-queue.mjs missing, or gh missing"
fi

# Privileged source and relative imports return to the exact execution bundle.
cd "$EXECUTION_ROOT" || { say "execution root unavailable; publication held"; exit 1; }

# ── d3. publish local-brain builds that reached review ───────────────────────
# Explicit activation, custody and original attempts live outside Git/node_modules.
# Missing/corrupt/lost custody stops; a failed or unknown attempt is consumed.
# Metadata runs without the heavy host. Each new CLI has its own ordinary admission.
PUBLISH_MAX="${SIGNALGRID_PUBLISH_MAX:-1}"
# The two publication acquisitions wait a bounded time for ordinary admission, then defer as before.
# Fixed, not configurable, like the sim/objective admission bound (SIM_ADMISSION_WAIT_SEC) above.
PUBLISH_ADMISSION_WAIT_SEC=90
_pub_state="${SIGNALGRID_BRAIN_PUBLICATION_STATE:-$HOME/.local/state/signalgrid/brain-publications}"
brain_publication_step() {
  /usr/bin/python3 -I - "$1" "$_pub_state" "${2:-}" "$PUBLISH_MAX" "${REPO_ROOT:-.}/scripts/mac/lane-tick.sh" "${3:-}" <<'PY_BRAIN_PUBLICATION'
import datetime as dt
import hashlib
import json
import os
import pwd
from pathlib import Path
import re
import selectors
import signal
import stat
import subprocess
import sys
import time

MODE, RAW_STATE, JOB, CAP, RAW_TICK, PREFLIGHT_SHA = sys.argv[1:]
UID = os.getuid()
BASE = 'SignalGrid_Alpha'
GITHUB_REPO = 'DanFashauer/SignalGrid-Review-Hub'
GITLAB_REPO = 'DanFashauer/signalgrid-review-hub'
FORGE_TARGETS = {'github': (GITHUB_REPO, 'git@github.com:' + GITHUB_REPO + '.git'),
                 'gitlab': (GITLAB_REPO, 'git@gitlab.com:' + GITLAB_REPO + '.git')}
JOB_RE = re.compile(r'[A-Za-z0-9][A-Za-z0-9_-]{0,127}')
OID_RE = re.compile(r'[0-9a-f]{40}')
PUBLISHER = Path('scripts/mac/brain-proposal-pr.mjs')
TICK_SOURCE = Path(RAW_TICK).resolve(strict=True)
SIGNALS = []
PUBLICATION_TIMEOUT_SEC = 600
# A plain literal: the publisher's handoff fixture reads this one list with ast.literal_eval.
DEPENDENCIES = ('scripts/check-owner-gated-surfaces.mjs', 'scripts/lib/is-main.mjs',
                'scripts/lib/scratch-git.mjs', 'scripts/lib/tick-runtime.mjs', '.githooks/pre-push',
                'scripts/mac/host-verification-lock.sh')
HOST_HELPER = DEPENDENCIES[-1]

class Refusal(Exception):
    pass

def need(ok):
    if not ok:
        raise Refusal()

def same_identity(stored, live):
    # A STORED identity against a FRESH stat. macOS assigns st_dev when a volume is mounted, so it
    # can change across a reboot while the file is unchanged (same path, same inode). Records keep
    # 'dev', but a stored-vs-live comparison ignores it and compares every other field exactly:
    # path, ino, sha256, bytes, mode, uid. The key sets must still match, and nested reference maps
    # (dependency_refs) follow the same rule. Never used for same-run comparisons of one open file.
    if isinstance(stored, dict) and isinstance(live, dict):
        if set(stored) != set(live):
            return False
        if 'dev' in stored and any(type(value) is not int or value < 0
                                   for value in (stored['dev'], live['dev'])):
            return False
        return all(same_identity(stored[key], live[key]) for key in stored if key != 'dev')
    return type(stored) is type(live) and stored == live

def account_home():
    return Path(pwd.getpwuid(UID).pw_dir)

def trusted_client(name):
    paths = {
        'git': ('/Applications/Xcode.app/Contents/Developer/usr/bin/git',) if sys.platform == 'darwin' else ('/usr/bin/git',),
        'node': ('/usr/local/bin/node', '/opt/homebrew/bin/node', '/usr/bin/node'),
        'gh': ('/opt/homebrew/bin/gh', '/usr/local/bin/gh', '/usr/bin/gh'),
    }
    for value in paths[name]:
        candidate = Path(value)
        if not candidate.exists():
            continue
        path = candidate.resolve(strict=True)
        st = path.lstat()
        need(stat.S_ISREG(st.st_mode) and st.st_uid in (0, UID) and st.st_nlink == 1
             and stat.S_IMODE(st.st_mode) & 0o111 and not stat.S_IMODE(st.st_mode) & 0o022)
        return str(path)
    raise Refusal()

def client_env():
    # Preserve normal account credentials and locale/temp data, never caller
    # executable startup channels, imported functions or client configuration.
    allowed = ('SSH_AUTH_SOCK', 'SSH_AGENT_PID',
               'LANG', 'LC_ALL', 'LC_CTYPE', 'LC_MESSAGES', 'TZ', 'TMPDIR', 'TMP', 'TEMP',
               '__CF_USER_TEXT_ENCODING', 'SYSTEMROOT', 'WINDIR')
    env = {key: os.environ[key] for key in allowed
           if key in os.environ and not re.match(r'^\(\)\s*\{', os.environ[key])}
    home = account_home()
    env.update(HOME=str(home), USERPROFILE=str(home), XDG_CONFIG_HOME=str(home / '.config'),
               PATH='/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin',
               GIT_NO_LAZY_FETCH='1', GIT_TERMINAL_PROMPT='0', SSH_ASKPASS_REQUIRE='never')
    return env

def github_env(repo):
    need(repo == GITHUB_REPO)
    env = client_env()
    env.update(GH_HOST='github.com', GH_REPO='github.com/' + repo,
               GH_CONFIG_DIR=str(account_home() / '.config/gh'), GH_PROMPT_DISABLED='1')
    return env

def publisher_argv(job, activation_ref, *, publish):
    argv = [trusted_client('node'), 'scripts/mac/brain-proposal-pr.mjs', '--job', job]
    if publish:
        argv.append('--publish')
    return argv + ['--activation-sha256', activation_ref['sha256']]

def utc():
    return dt.datetime.now(dt.timezone.utc).isoformat()

def directory(path, private=True):
    st = path.lstat()
    need(stat.S_ISDIR(st.st_mode) and not path.is_symlink() and st.st_uid == UID)
    need(stat.S_IMODE(st.st_mode) == 0o700 if private else not (stat.S_IMODE(st.st_mode) & 0o022))
    return st

def canonical_directory(raw, private=True):
    raw = Path(raw)
    need(raw.is_absolute() and '..' not in raw.parts)
    # Only stock macOS system aliases, never a private-state symlink.
    for part in (raw, *raw.parents):
        if part.is_symlink():
            need(str(part) in ('/var', '/tmp') and str(part.resolve()) in ('/private/var', '/private/tmp'))
    path = raw.resolve(strict=True)
    directory(path, private=private)
    return path

def read_file(path, private=True):
    before = path.lstat()
    need(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and before.st_uid == UID)
    if private:
        need(stat.S_IMODE(before.st_mode) in (0o400, 0o600))
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        opened = os.fstat(fd)
        need((before.st_dev, before.st_ino) == (opened.st_dev, opened.st_ino))
        chunks = []
        while True:
            block = os.read(fd, 1024 * 1024)
            if not block:
                break
            chunks.append(block)
        after = os.fstat(fd)
    finally:
        os.close(fd)
    end = path.lstat()
    key = lambda s: (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns,
                     stat.S_IMODE(s.st_mode), s.st_uid, s.st_nlink)
    need(key(before) == key(opened) == key(after) == key(end))
    data = b''.join(chunks)
    return data, {'path': str(path), 'sha256': hashlib.sha256(data).hexdigest(),
                  'mode': stat.S_IMODE(end.st_mode), 'uid': end.st_uid,
                  'bytes': len(data), 'dev': end.st_dev, 'ino': end.st_ino}

def sync_dir(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)

def write_new(path, value):
    data = (json.dumps(value, sort_keys=True, indent=2) + '\n').encode()
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(fd, 'wb', closefd=False) as stream:
            stream.write(data)
            stream.flush()
            os.fchmod(fd, 0o400)
            os.fsync(fd)
    finally:
        os.close(fd)
    sync_dir(path.parent)
    return read_file(path)[1]

def read_json(path):
    data, ref = read_file(path)
    value = json.loads(data)
    need(isinstance(value, dict))
    return value, ref

def dependency_refs():
    source_repo = PUBLISHER.resolve(strict=True).parents[2]
    return {name: read_file(source_repo / name, private=False)[1] for name in DEPENDENCIES}

def need_sourced_host_helper():
    # The helper that granted this admission is the one bound with the other dependencies, byte for byte.
    sourced = os.environ.get('SG_VERIFY_HELPER_SHA256')
    need(isinstance(sourced, str) and re.fullmatch(r'[0-9a-f]{64}', sourced)
         and sourced == dependency_refs()[HOST_HELPER]['sha256'])

def need_source_pins(intent):
    # The publisher, this tick and every declared dependency are still the bytes the intent recorded.
    need(same_identity(intent['publisher_ref'], read_file(PUBLISHER.resolve(strict=True), private=False)[1]))
    need(same_identity(intent['tick_ref'], read_file(TICK_SOURCE, private=False)[1]))
    need(same_identity(intent['dependency_refs'], dependency_refs()))

def activation():
    state = canonical_directory(RAW_STATE)
    cwd = Path.cwd().resolve()
    source_repo = PUBLISHER.resolve(strict=True).parents[2]
    need(not state.is_relative_to(cwd) and not state.is_relative_to(source_repo)
         and 'node_modules' not in state.parts and '.git' not in state.parts)
    active, ref = read_json(state / 'activation.json')
    need(active.get('format') == 'signalgrid-brain-publication-activation/v1'
         and active.get('enabled') is True)
    need(isinstance(active.get('activation_id'), str) and JOB_RE.fullmatch(active['activation_id']))
    cutover = active.get('not_before')
    need(isinstance(cutover, str) and re.fullmatch(r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)', cutover))
    parsed = dt.datetime.fromisoformat(cutover.replace('Z', '+00:00'))
    need(parsed.tzinfo is not None and parsed <= dt.datetime.now(dt.timezone.utc))
    _, source_ref = read_file(PUBLISHER.resolve(strict=True), private=False)
    _, tick_ref = read_file(TICK_SOURCE, private=False)
    need(active.get('publisher_sha256') == source_ref['sha256']
         and active.get('tick_sha256') == tick_ref['sha256'])
    need(active.get('dependency_sha256') == {name: ref['sha256'] for name, ref in dependency_refs().items()})
    return state, active, ref, source_ref, tick_ref

def custody(state, active_ref):
    # Root's explicit activation prepares these private identities. The tick
    # never initializes, repairs, overwrites or recreates control/custody files.
    parent = canonical_directory(account_home() / '.local/state/signalgrid', private=False)
    need(not parent.is_relative_to(Path.cwd().resolve())
         and not parent.is_relative_to(PUBLISHER.resolve(strict=True).parents[2])
         and 'node_modules' not in parent.parts and '.git' not in parent.parts)
    mirror = parent / 'brain-publication-custody'
    attempts = state / 'attempts'
    anchor, _ = read_json(parent / 'brain-publication-custody.json')
    need(anchor.get('format') == 'signalgrid-brain-publication-custody/v1'
         and anchor.get('activation_sha256') == active_ref['sha256'])
    for name, path in (('state', state), ('mirror', mirror), ('attempts', attempts)):
        st = directory(path)
        need(same_identity(anchor.get(name), {'path': str(path), 'dev': st.st_dev, 'ino': st.st_ino}))
    return mirror, attempts

def need_inert_worktree_config(prefix, env):
    # Validate THIS checkout's physical file. A linked runtime joins Git's own
    # admin/common/top-level answer to both regular pointer files, without an
    # extension override or a caller-provided administrative path.
    try:
        cwd = Path.cwd().resolve()
        pointer = cwd / '.git'
        entry = pointer.lstat()
        if stat.S_ISDIR(entry.st_mode):
            admin = canonical_directory(pointer, private=False)
        else:
            need(stat.S_ISREG(entry.st_mode) and entry.st_uid == UID and entry.st_nlink == 1
                 and not (entry.st_mode & 0o022) and entry.st_size <= 4096)
            raw, pointer_ref = read_file(pointer, private=False)
            result = subprocess.run(prefix + ['rev-parse', '--path-format=absolute', '--show-toplevel',
                                              '--absolute-git-dir', '--git-common-dir'],
                                    env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=30)
            need(result.returncode == 0 and len(result.stdout) <= 16384)
            locations = result.stdout.decode('utf-8', errors='strict').splitlines()
            need(len(locations) == 3)
            top, admin, common = [canonical_directory(value, private=False) for value in locations]
            need(top == cwd and admin.parent == common / 'worktrees' and admin != common
                 and raw == ('gitdir: ' + str(admin) + '\n').encode())
            backlink = admin / 'gitdir'
            info = backlink.lstat()
            need(stat.S_ISREG(info.st_mode) and info.st_uid == UID and info.st_nlink == 1
                 and not (info.st_mode & 0o022) and info.st_size <= 4096)
            back, _ = read_file(backlink, private=False)
            need(back == (str(pointer) + '\n').encode())
            # Strict fresh equality, including dev: no persisted-identity waiver.
            need(read_file(pointer, private=False)[1] == pointer_ref)
        path = admin / 'config.worktree'
        try:
            before = path.lstat()
        except FileNotFoundError:
            return
        mode = stat.S_IMODE(before.st_mode)
        need(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and before.st_uid == UID
             and not (mode & 0o022) and bool(mode & 0o400) and before.st_size <= 4096)
        result = subprocess.run(prefix + ['config', '--file', str(path), '--no-includes', '--null', '--list'],
                                cwd='/', env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=30)
        after = path.lstat()
    except (OSError, subprocess.SubprocessError):
        raise Refusal()
    identity = lambda st: (st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns, st.st_mode, st.st_uid, st.st_nlink)
    need(result.returncode == 0 and identity(after) == identity(before)
         and result.stdout == b'codex.localenvironmentconfigpath\n__none__\0')

def git(*args):
    binary = trusted_client('git')
    prefix = [binary, '--no-replace-objects', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null']
    config_env = client_env()
    config_env.update(GIT_CONFIG_GLOBAL='/dev/null', GIT_CONFIG_NOSYSTEM='1', GIT_ALLOW_PROTOCOL='')
    result = subprocess.run(prefix + ['config', '--null', '--local', '--no-includes', '--list'],
                            env=config_env, stdin=subprocess.DEVNULL, capture_output=True, timeout=30)
    need(result.returncode == 0 and len(result.stdout) <= 1048576)
    rows = result.stdout.decode('utf-8', errors='strict').split('\0')
    origin = []
    per_worktree = False
    for row in filter(None, rows):
        key, _, value = row.partition('\n')
        # A local listing cannot see config.worktree, so the extension is never accepted on trust:
        # its presence, whatever its value, makes the physical file mandatory to validate below.
        if key.lower() == 'extensions.worktreeconfig':
            per_worktree = True
            continue
        need(not re.search(r'^(?:filter\.|diff\..*\.(?:command|textconv)$|include(?:if)?\.|credential\.|protocol\.|url\..*\.(?:insteadof|pushinsteadof)$|remote\..*\.(?:promisor|partialclonefilter|uploadpack|receivepack|vcs)$|core\.(?:fsmonitor|sshcommand|gitproxy|askpass|alternaterefscommand)$|extensions\.partialclone$)', key, re.I))
        if key.lower() == 'remote.origin.url':
            origin.append(value)
        if key.lower() == 'remote.origin.pushurl':
            need(value == ORIGIN)
    need(origin == [ORIGIN])
    if per_worktree:
        need_inert_worktree_config(prefix, config_env)
    env = client_env()
    env['GIT_ALLOW_PROTOCOL'] = 'ssh'
    for options in (['--all'], ['--push', '--all']):
        effective = subprocess.run(prefix + ['remote', 'get-url'] + options + ['origin'],
                                   env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=30)
        need(effective.returncode == 0 and len(effective.stdout) <= 1048576)
        need(effective.stdout.decode('utf-8', errors='strict').splitlines() == [ORIGIN])
    return subprocess.run(prefix + list(args), env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=30)

def listed_jobs(active, flag):
    # The publisher's two listings share one bounded read; the flag is never caller text.
    need(flag in ('--list-review', '--list-prepare'))
    argv = [trusted_client('node'), 'scripts/mac/brain-proposal-pr.mjs', flag,
            '--not-before', active['not_before']]
    if flag == '--list-review':
        argv.append('--list-status-json')
    result = subprocess.run(argv, env=client_env(),
                            stdin=subprocess.DEVNULL, capture_output=True, timeout=30)
    need(result.returncode == 0 and len(result.stdout) <= 128000)
    text = result.stdout.decode('utf-8', errors='strict')
    withheld = 0
    if flag == '--list-review':
        listing = json.loads(text)
        need(isinstance(listing, dict) and set(listing) == {'format', 'jobs', 'withheldCount'}
             and listing['format'] == 'signalgrid-brain-job-list/v1'
             and type(listing['withheldCount']) is int and 0 <= listing['withheldCount'] <= 9007199254740991
             and isinstance(listing['jobs'], list))
        jobs, withheld = listing['jobs'], listing['withheldCount']
    else:
        jobs = text.splitlines()
    need(len(jobs) <= 1000 and len(jobs) == len(set(jobs)) and all(JOB_RE.fullmatch(job) for job in jobs))
    return jobs, withheld

def review_jobs(active, *, include_status=False):
    listing = listed_jobs(active, '--list-review')
    return listing if include_status else listing[0]


def preparation_custody(state, active, active_ref):
    need(active.get('privacy_preparation_enabled') is True)
    mirror, _ = custody(state, active_ref)
    anchor, _ = read_json(account_home() / '.local/state/signalgrid/brain-publication-custody.json')
    paths = {'preparations': state / 'preparations', 'preparation_mirror': mirror / 'preparations'}
    for name, path in paths.items():
        st = directory(path)
        need(same_identity(anchor.get(name), {'path': str(path), 'dev': st.st_dev, 'ino': st.st_ino}))
    return paths['preparation_mirror'], paths['preparations']

def preparation_jobs(active):
    return listed_jobs(active, '--list-prepare')[0]

def preparation_intent(state, active, job, active_ref):
    mirror, preparations = preparation_custody(state, active, active_ref)
    st = directory(preparations / job)
    item, _ = read_json(mirror / (job + '.json'))
    intent, _ = read_json(preparations / job / 'intent.json')
    need(item == intent and intent.get('format') == 'signalgrid-brain-privacy-preparation-intent/v1'
         and intent.get('forge') == FORGE
         and intent.get('job_id') == job and intent.get('activation_ref', {}).get('sha256') == active_ref['sha256']
         and same_identity(intent.get('attempt_identity'), {'dev': st.st_dev, 'ino': st.st_ino}))
    return preparations / job, intent

def consumed_claim(mirror_file, attempt, job, *, preparation):
    # PREFLIGHT ONLY: is this job's existing claim coherent custody, whichever activation bytes it
    # was made under? A coherent claim is consumed and passed over, never run again. This grants
    # nothing: claim, run, finish and handoff still load an intent only through preparation_intent /
    # job_intent, which require the CURRENT activation. Lost, partial, mismatched or malformed
    # custody still refuses here, so the caller reports it incomplete.
    st = directory(attempt)
    item, _ = read_json(mirror_file)
    intent, _ = read_json(attempt / 'intent.json')
    need(isinstance(intent, dict) and item == intent and intent.get('job_id') == job)
    ref = intent.get('activation_ref')
    need(isinstance(ref, dict) and isinstance(ref.get('sha256'), str)
         and re.fullmatch(r'[0-9a-f]{64}', ref['sha256']) is not None)
    if preparation:
        need(intent.get('format') == 'signalgrid-brain-privacy-preparation-intent/v1'
             and same_identity(intent.get('attempt_identity'), {'dev': st.st_dev, 'ino': st.st_ino}))
    else:
        need(intent.get('format') == 'signalgrid-brain-publication-intent/v1')

def strict_prepared_json(text):
    def pairs(rows):
        value = {}
        for key, item in rows:
            need(key not in value)
            value[key] = item
        return value
    def invalid(_):
        raise Refusal()
    return json.loads(text, object_pairs_hook=pairs, parse_constant=invalid)

def prepared_request(attempt, intent):
    terminal, _ = read_json(attempt / 'terminal.json')
    need(terminal.get('returncode') == 0 and terminal.get('normal_exit') is True
         and terminal.get('timed_out') is False and not terminal.get('interruptions')
         and terminal.get('original_wait_completed') is True
         and 'started_receipt_error' in terminal and terminal['started_receipt_error'] is None)
    raw, raw_ref = read_file(attempt / 'stdout.raw')
    _, err_ref = read_file(attempt / 'stderr.raw')
    need(len(raw) <= 1048576 and same_identity(terminal.get('stdout_ref'), raw_ref) and same_identity(terminal.get('stderr_ref'), err_ref))
    need_source_pins(intent)
    lines = raw.decode('utf-8', errors='strict').splitlines()
    values = []
    for marker in ('SIGNALGRID_PUBLICATION_PRIVACY_REQUEST ', 'SIGNALGRID_PUBLICATION_PREPARED_METADATA '):
        found = [line[len(marker):] for line in lines if line.startswith(marker)]
        need(len(found) == 1)
        values.append(strict_prepared_json(found[0]))
    request, metadata = values
    need(isinstance(request, dict) and set(request) == {'format', 'job', 'job_sha256', 'publisher_sha256',
         'worker_head', 'worker_uid', 'patch_sha256', 'replay_base', 'head', 'tree', 'exports'})
    need(request['format'] == 'signalgrid-publication-privacy-request/v1' and request['job'] == intent['job_id']
         and request['publisher_sha256'] == intent['publisher_ref']['sha256'])
    for key in ('worker_head', 'replay_base', 'head', 'tree'):
        need(isinstance(request[key], str) and OID_RE.fullmatch(request[key]))
    for key in ('job_sha256', 'publisher_sha256', 'patch_sha256'):
        need(isinstance(request[key], str) and re.fullmatch(r'[0-9a-f]{64}', request[key]))
    need(type(request['worker_uid']) is int and 0 <= request['worker_uid'] <= 0xffffffff)
    need(isinstance(metadata, dict) and set(metadata) == {'format', 'request_sha256', 'title', 'body'}
         and metadata['format'] == 'signalgrid-publication-prepared-metadata/v1')
    exports = request['exports']
    need(isinstance(exports, list) and 5 <= len(exports) <= 1000)
    names, total = {}, 0
    for row in exports:
        need(isinstance(row, dict) and set(row) == {'source', 'sha256', 'bytes'})
        name = row['source']
        need(isinstance(name, str) and name not in names and not name.startswith('/')
             and not any(part in ('', '.', '..') for part in name.split('/'))
             and not any(ord(c) < 32 for c in name) and '\\' not in name
             and (name in ('metadata/title.txt', 'metadata/body.md', 'metadata/commit.txt', 'metadata/paths.json')
                  or name.startswith('files/')
                  or (name.startswith('deleted/') and name.endswith('.txt') and len(name) > len('deleted/.txt'))))
        need(type(row['bytes']) is int and 0 <= row['bytes'] <= 1048576
             and isinstance(row['sha256'], str) and re.fullmatch(r'[0-9a-f]{64}', row['sha256']))
        if name.startswith('deleted/'):
            marker = ('Deleted public path: ' + name[len('deleted/'):-len('.txt')] + '\n').encode('utf-8')
            need(row['bytes'] == len(marker) and row['sha256'] == hashlib.sha256(marker).hexdigest())
        names[name] = row
        total += row['bytes']
    # Keep the inventory aligned with committedExport(), including deletion-only changes.
    need(total <= 16 * 1048576 and all(source in names for source in
         ('metadata/title.txt', 'metadata/body.md', 'metadata/commit.txt', 'metadata/paths.json')))
    for label, source in (('title', 'metadata/title.txt'), ('body', 'metadata/body.md')):
        need(isinstance(metadata[label], str) and source in names)
        encoded = metadata[label].encode('utf-8', errors='strict')
        need(names[source]['bytes'] == len(encoded) and names[source]['sha256'] == hashlib.sha256(encoded).hexdigest())
    # This is the publisher's sorted-key JSON identity over the strictly typed
    # request above. It binds transport, never source/privacy approval.
    encoded = json.dumps(request, sort_keys=True, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode('utf-8')
    request_sha = hashlib.sha256(encoded).hexdigest()
    need(metadata['request_sha256'] == request_sha)
    return {'format': 'signalgrid-brain-privacy-handoff/v1', 'job_id': intent['job_id'],
            'created_at': utc(), 'request_sha256': request_sha, 'request': request, 'metadata': metadata,
            'prepared_stdout_ref': raw_ref, 'intent_ref': read_file(attempt / 'intent.json')[1],
            'source_review_required': True, 'artifact_review_required': True,
            'privacy_clearance': False, 'public_egress_allowed': False}

def preparation_step(state, active, active_ref, source_ref, tick_ref):
    mirror, preparations = preparation_custody(state, active, active_ref)
    if MODE == 'prepare-inspect':
        need(re.fullmatch(r'[1-3]', CAP) is not None)
        jobs = preparation_jobs(active)
        print('ACTIVE')
        for job in jobs:
            print(job)
        return
    need(JOB_RE.fullmatch(JOB) is not None)
    if MODE == 'prepare-preflight':
        if (mirror / (JOB + '.json')).exists() or (preparations / JOB).exists():
            try:
                consumed_claim(mirror / (JOB + '.json'), preparations / JOB, JOB, preparation=True)
            except (OSError, Refusal, ValueError, TypeError):
                print('CUSTODY_INCOMPLETE_READBACK_ONLY')
            else:
                print('CONSUMED')
            return
        publish_mirror, publish_attempts = custody(state, active_ref)
        if (publish_mirror / (JOB + '.json')).exists() or (publish_attempts / JOB).exists():
            # The same preflight-only reader as the publication side: damaged publication
            # custody is reported here too, never passed over as if it were a clean claim.
            try:
                consumed_claim(publish_mirror / (JOB + '.json'), publish_attempts / JOB, JOB, preparation=False)
            except (OSError, Refusal, ValueError, TypeError):
                print('CUSTODY_INCOMPLETE_READBACK_ONLY')
            else:
                print('CONSUMED')
            return
        need(JOB in preparation_jobs(active))
        head, _ = remote_branch(JOB)
        values = github_prs(REPO, JOB, []) if FORGE == 'github' else merge_requests(head)[0]
        print('EXISTS_READBACK_ONLY' if head is not None or values else 'ABSENT ' + active_ref['sha256'])
    elif MODE == 'prepare-claim':
        need(PREFLIGHT_SHA == active_ref['sha256'])
        need_sourced_host_helper()
        need(JOB in preparation_jobs(active))
        publish_mirror, publish_attempts = custody(state, active_ref)
        need(not (publish_mirror / (JOB + '.json')).exists() and not (publish_attempts / JOB).exists()
             and not (mirror / (JOB + '.json')).exists() and not (preparations / JOB).exists())
        attempt = preparations / JOB
        attempt.mkdir(mode=0o700)
        st = directory(attempt)
        sync_dir(preparations)
        intent = {'format': 'signalgrid-brain-privacy-preparation-intent/v1', 'forge': FORGE, 'job_id': JOB, 'at': utc(),
                  'activation_id': active['activation_id'], 'not_before': active['not_before'],
                  'activation_ref': active_ref, 'publisher_ref': source_ref, 'tick_ref': tick_ref,
                  'dependency_refs': dependency_refs(), 'attempt_identity': {'dev': st.st_dev, 'ino': st.st_ino},
                  'argv': publisher_argv(JOB, active_ref, publish=False),
                  'normal_host_admission_owned_by_parent': True, 'retry_forbidden': True,
                  'public_egress_allowed': False, 'privacy_clearance': False}
        write_new(mirror / (JOB + '.json'), intent)
        write_new(attempt / 'intent.json', intent)
        print('CLAIMED')
    elif MODE == 'prepare-run':
        attempt, intent = preparation_intent(state, active, JOB, active_ref)
        run_original(attempt, intent, prepare=True)
        print('CHILD_DONE')
    else:
        attempt, intent = preparation_intent(state, active, JOB, active_ref)
        # Even a known failed preparation is consumed. No follow-up tick retries
        # the CLI, regenerates the request or turns it into an approval.
        try:
            handoff = prepared_request(attempt, intent)
        except Exception:
            write_new(attempt / 'preparation-outcome.json', {'at': utc(), 'outcome': 'readback-only', 'retry_forbidden': True})
            print('UNVERIFIED_READBACK_ONLY')
        else:
            write_new(attempt / 'request.json', handoff)
            write_new(attempt / 'preparation-outcome.json', {'at': utc(), 'outcome': 'private-review-request-prepared',
                       'request_sha256': handoff['request_sha256'], 'privacy_clearance': False})
            print('PREPARED_PRIVATE_REQUEST')

def remote_branch(job):
    branch = 'brain/job-' + job
    result = git('ls-remote', 'origin', 'refs/heads/' + branch)
    need(result.returncode == 0)
    lines = result.stdout.decode('utf-8', errors='strict').splitlines()
    need(len(lines) <= 1)
    if lines:
        fields = lines[0].split()
        need(len(fields) == 2 and OID_RE.fullmatch(fields[0]) and fields[1] == 'refs/heads/' + branch)
        return fields[0], result
    return None, result

def merge_requests(head):
    # GitLab keeps refs/merge-requests/<n>/head for every request. The requests at this exact commit
    # are this job's; a branch that does not exist has none. Git refs only: no API and no token here.
    # Known limit of a refs-only read: it cannot see a request's state or target branch. The head is a
    # commit this publication created and pushed with the request's target set in the same push, and
    # custody refuses a second attempt for the job, so a closed or retargeted request at this exact
    # commit is not a case the tick can reach; the landing step reads the request itself.
    if head is None:
        return [], None
    result = git('ls-remote', 'origin', 'refs/merge-requests/*/head')
    need(result.returncode == 0 and len(result.stdout) <= 4194304)
    found = []
    for line in result.stdout.decode('utf-8', errors='strict').splitlines():
        fields = line.split()
        need(len(fields) == 2 and OID_RE.fullmatch(fields[0]))
        if not fields[1].startswith('refs/merge-requests/'):
            continue  # ls-remote patterns match a tail: refs/heads/refs/merge-requests/1/head is a branch.
        match = re.fullmatch(r'refs/merge-requests/([1-9][0-9]{0,9})/head', fields[1])
        need(match is not None)
        if fields[0] == head:
            found.append({'number': int(match.group(1))})
    return found, result

def github_get(repo, endpoint, observations):
    need(repo == GITHUB_REPO and endpoint.startswith('repos/' + repo + '/'))
    argv = [trusted_client('gh'), 'api', '--hostname', 'github.com', '--method', 'GET', endpoint]
    stdout, stderr = bytearray(), bytearray()
    deadline = time.monotonic() + 30
    with subprocess.Popen(argv, env=github_env(repo), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE) as child:
        try:
            with selectors.DefaultSelector() as reader:
                reader.register(child.stdout, selectors.EVENT_READ, (stdout, 4 * 1048576))
                reader.register(child.stderr, selectors.EVENT_READ, (stderr, 65536))
                while reader.get_map():
                    left = deadline - time.monotonic()
                    need(left > 0)
                    for event, _ in reader.select(left):
                        chunk = os.read(event.fd, 65536)
                        if chunk:
                            output, limit = event.data
                            need(len(output) + len(chunk) <= limit)
                            output.extend(chunk)
                        else:
                            reader.unregister(event.fileobj)
            code = child.wait(timeout=max(0, deadline - time.monotonic()))
        finally:
            if child.poll() is None:
                child.kill()
    observations.append({'endpoint': endpoint, 'returncode': code,
                         'stdout_bytes': len(stdout), 'stdout_sha256': hashlib.sha256(stdout).hexdigest(),
                         'stderr_bytes': len(stderr), 'stderr_sha256': hashlib.sha256(stderr).hexdigest()})
    need(code == 0)
    return strict_prepared_json(stdout.decode('utf-8', errors='strict'))

def github_prs(repo, job, observations):
    need(repo == GITHUB_REPO and JOB_RE.fullmatch(job) is not None)
    owner = repo.split('/', 1)[0]
    values = github_get(repo, 'repos/' + repo + '/pulls?state=all&head=' + owner
                        + ':brain/job-' + job + '&per_page=100', observations)
    need(isinstance(values, list) and len(values) < 100 and all(isinstance(row, dict) for row in values))
    return values

def github_publication_readback(repo, base, job, head, fact, observations):
    def valid_path(value):
        return (isinstance(value, str) and '\0' not in value
                and all(part not in ('', '.', '..') for part in value.split('/')))

    need(repo == GITHUB_REPO and base == BASE and JOB_RE.fullmatch(job) is not None)
    branch = 'brain/job-' + job
    need(isinstance(fact, dict) and fact.get('format') == 'signalgrid-publication-facts/v1'
         and fact.get('job') == job and fact.get('branch') == branch and fact.get('base') == base
         and fact.get('pushed') is True and fact.get('publishedHead') == head)
    for oid in (head, fact.get('publishedTree'), fact.get('replayBase')):
        need(isinstance(oid, str) and OID_RE.fullmatch(oid) is not None)
    expected = fact.get('files')
    need(isinstance(expected, list) and 0 < len(expected) <= 1000
         and all(valid_path(p) for p in expected) and len(set(expected)) == len(expected))

    values = github_prs(repo, job, observations)
    need(len(values) == 1)
    number = values[0].get('number')
    need(type(number) is int and 0 < number <= 9007199254740991)
    url = 'https://github.com/' + repo + '/pull/' + str(number)
    need(fact.get('prUrl') == url)
    prefix = 'repos/' + repo + '/'

    def pr_snapshot():
        pr = github_get(repo, prefix + 'pulls/' + str(number), observations)
        need(isinstance(pr, dict) and type(pr.get('number')) is int and pr['number'] == number
             and pr.get('html_url') == url and pr.get('state') == 'open' and pr.get('merged') is False)
        pr_head, pr_base = pr.get('head'), pr.get('base')
        need(isinstance(pr_head, dict) and isinstance(pr_base, dict)
             and pr_head.get('ref') == branch and pr_head.get('sha') == head and pr_base.get('ref') == base)
        for side in (pr_head, pr_base):
            project = side.get('repo')
            need(isinstance(project, dict) and project.get('full_name') == repo)
        base_sha, changed_files = pr_base.get('sha'), pr.get('changed_files')
        need(isinstance(base_sha, str) and OID_RE.fullmatch(base_sha) is not None
             and type(changed_files) is int and 0 < changed_files <= len(expected))
        return base_sha, changed_files

    initial = pr_snapshot()
    files = []
    count = 0
    for page in range(1, 12):
        current = github_get(repo, prefix + 'pulls/' + str(number) + '/files?per_page=100&page=' + str(page), observations)
        need(isinstance(current, list) and len(current) <= 100)
        count += len(current)
        for row in current:
            need(isinstance(row, dict) and valid_path(row.get('filename')))
            status = row.get('status')
            need(status in ('added', 'removed', 'modified', 'renamed', 'copied', 'changed'))
            if status == 'renamed':
                previous = row.get('previous_filename')
                need(valid_path(previous) and previous != row['filename'])
                files.append(previous)
            files.append(row['filename'])
        need(len(files) <= len(expected))
        if len(current) < 100:
            break
    else:
        raise Refusal()
    need(count == initial[1] and sorted(files) == sorted(expected))
    commit = github_get(repo, prefix + 'git/commits/' + head, observations)
    need(isinstance(commit, dict) and commit.get('sha') == head and isinstance(commit.get('tree'), dict)
         and commit['tree'].get('sha') == fact['publishedTree'])
    parents = commit.get('parents')
    need(isinstance(parents, list) and len(parents) == 1 and isinstance(parents[0], dict)
         and parents[0].get('sha') == fact['replayBase'])
    remote = github_get(repo, prefix + 'git/ref/heads/' + branch, observations)
    need(isinstance(remote, dict) and remote.get('ref') == 'refs/heads/' + branch
         and isinstance(remote.get('object'), dict) and remote['object'].get('type') == 'commit'
         and remote['object'].get('sha') == head)
    need(pr_snapshot() == initial)
    return url

def job_intent(state, job, active_ref):
    mirror, attempts = custody(state, active_ref)
    directory(attempts / job)
    item, _ = read_json(mirror / (job + '.json'))
    intent, _ = read_json(attempts / job / 'intent.json')
    need(item == intent and intent.get('job_id') == job and intent.get('forge') == FORGE
         and intent.get('format') == 'signalgrid-brain-publication-intent/v1'
         and intent.get('repo') == REPO and intent.get('base') == BASE and intent.get('branch') == 'brain/job-' + job
         and intent.get('activation_ref', {}).get('sha256') == active_ref['sha256'])
    return attempts / job, intent

def run_original(attempt, intent, *, prepare=False):
    need_source_pins(intent)
    argv = publisher_argv(JOB, intent['activation_ref'], publish=not prepare)
    need(intent.get('argv') == argv)
    write_new(attempt / 'execution-intent.json', {'job_id': JOB, 'at': utc(), 'argv': argv,
              'intent_sha256': read_file(attempt / 'intent.json')[1]['sha256'], 'retry_forbidden': True})
    stdout, stderr = attempt / 'stdout.raw', attempt / 'stderr.raw'
    out_fd = os.open(stdout, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    err_fd = os.open(stderr, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    handlers = {s: signal.signal(s, lambda n, _f: SIGNALS.append({'signal': n, 'at': utc()}))
                for s in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)}
    child, code, receipt_error, timed_out = None, None, None, False
    try:
        sync_dir(attempt)
        child = subprocess.Popen(argv, env=client_env(), stdin=subprocess.DEVNULL, stdout=out_fd, stderr=err_fd,
                                 close_fds=True, start_new_session=True)
        try:
            write_new(attempt / 'started.json', {'job_id': JOB, 'pid': child.pid, 'at': utc(), 'argv': argv})
        except Exception as exc:
            receipt_error = type(exc).__name__
        finally:
            try:
                code = child.wait(timeout=PUBLICATION_TIMEOUT_SEC)
            except subprocess.TimeoutExpired:
                timed_out = True
                # start_new_session created this exact owned process group. The
                # live, unreaped child reserves its pid while it is terminated.
                try: os.killpg(child.pid, signal.SIGTERM)
                except ProcessLookupError: pass
                try: code = child.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    try: os.killpg(child.pid, signal.SIGKILL)
                    except ProcessLookupError: pass
                    code = child.wait()
    finally:
        for fd in (out_fd, err_fd):
            os.fchmod(fd, 0o400)
            os.fsync(fd)
            os.close(fd)
        sync_dir(attempt)
        for signum, handler in handlers.items():
            signal.signal(signum, handler)
        write_new(attempt / 'terminal.json', {'job_id': JOB, 'at': utc(),
                  'pid': child.pid if child is not None else None, 'returncode': code,
                  'normal_exit': not timed_out and isinstance(code, int) and code >= 0,
                  'timed_out': timed_out,
                  'original_wait_completed': child is not None and code is not None,
                  'started_receipt_error': receipt_error, 'interruptions': SIGNALS,
                  'stdout_ref': read_file(stdout)[1], 'stderr_ref': read_file(stderr)[1],
                  'retry_forbidden': True})

def gitlab_publication_readback(head, values, fact, expected, observations):
    need(len(values) == 1 and isinstance(values[0], dict))
    number = values[0].get('number')
    need(isinstance(number, int) and not isinstance(number, bool) and number > 0)
    url = 'https://gitlab.com/' + REPO + '/-/merge_requests/' + str(number)
    need(fact.get('prUrl') == url)
    # The published commit itself is the evidence: fetch the exact branch and check its head,
    # single parent, tree and changed paths against what the publisher recorded.
    tracking = 'refs/remotes/origin/' + fact['branch']
    def observed(label, *args):
        result = git(*args)
        observations.append({'command': label, 'returncode': result.returncode,
                             'stdout': result.stdout.decode('utf-8', errors='replace')[:65536],
                             'stderr': result.stderr.decode('utf-8', errors='replace')[:65536]})
        need(result.returncode == 0 and len(result.stdout) <= 4194304)
        return result.stdout.decode('utf-8', errors='strict')
    observed('git fetch exact published branch', 'fetch', '-q', '--no-tags', '--no-recurse-submodules',
             '--no-auto-maintenance', '--no-write-fetch-head', 'origin',
             '+refs/heads/' + fact['branch'] + ':' + tracking)
    need(observed('git rev-parse fetched branch', 'rev-parse', '--verify', tracking + '^{commit}').split() == [head])
    need(observed('git rev-list parents of published commit', 'rev-list', '--parents', '-n', '1', head).split()
         == [head, fact['replayBase']])
    need(observed('git rev-parse published tree', 'rev-parse', '--verify', head + '^{tree}').split()
         == [fact['publishedTree']])
    changed = observed('git diff-tree changed paths', 'diff-tree', '-r', '--no-renames', '--name-only', '-z',
                       fact['replayBase'], head).split('\0')
    need(changed and changed[-1] == '' and sorted(changed[:-1]) == sorted(expected))
    return url

def verify_publication(attempt, intent):
    terminal, _ = read_json(attempt / 'terminal.json')
    observations, outcome, url = [], 'unknown-readback-only', None
    try:
        head, remote = remote_branch(JOB)
        observations.append({'command': 'git ls-remote exact deterministic branch',
                             'returncode': remote.returncode,
                             'stdout': remote.stdout.decode('utf-8', errors='replace'),
                             'stderr': remote.stderr.decode('utf-8', errors='replace')})
        if FORGE == 'gitlab':
            values, pr_result = merge_requests(head)
            if pr_result is not None:
                observations.append({'command': 'git ls-remote merge-request heads at the exact published commit',
                                     'returncode': pr_result.returncode, 'matched': values,
                                     'stderr': pr_result.stderr.decode('utf-8', errors='replace')})
        need(terminal.get('normal_exit') is True and terminal.get('returncode') == 0
             and terminal.get('original_wait_completed') is True and not terminal.get('interruptions')
             and terminal.get('started_receipt_error') is None)
        stdout_bytes, stdout_ref = read_file(attempt / 'stdout.raw')
        _, stderr_ref = read_file(attempt / 'stderr.raw')
        need(same_identity(terminal.get('stdout_ref'), stdout_ref) and same_identity(terminal.get('stderr_ref'), stderr_ref))
        lines = stdout_bytes.decode('utf-8', errors='strict').splitlines()
        marker = 'SIGNALGRID_PUBLICATION_FACTS '
        facts = [json.loads(line[len(marker):]) for line in lines if line.startswith(marker)]
        need(len(facts) == 1)
        fact = facts[0]
        need(isinstance(fact, dict) and fact.get('format') == 'signalgrid-publication-facts/v1'
             and fact.get('job') == JOB and fact.get('branch') == 'brain/job-' + JOB
             and fact.get('base') == BASE and fact.get('pushed') is True)
        for key in ('replayBase', 'publishedHead', 'publishedTree'):
            need(isinstance(fact.get(key), str) and OID_RE.fullmatch(fact[key]))
        need(head == fact['publishedHead'])
        expected = fact.get('files')
        need(isinstance(expected, list) and 0 < len(expected) <= 1000
             and all(isinstance(p, str) and p and not p.startswith('/') and '..' not in Path(p).parts for p in expected)
             and len(expected) == len(set(expected)))
        if FORGE == 'github':
            url = github_publication_readback(REPO, BASE, JOB, head, fact, observations)
        else:
            url = gitlab_publication_readback(head, values, fact, expected, observations)
        need_source_pins(intent)
        outcome = 'verified-publication'
    except Exception:
        url = None
    write_new(attempt / 'readback.json', {'job_id': JOB, 'at': utc(), 'outcome': outcome,
              'public_url': url, 'observations': observations, 'no_cli_replay': True,
              'not_review_approval_or_landing': True})
    return outcome, url

try:
    need(MODE in ('inspect', 'preflight', 'claim', 'run', 'finish', 'prepare-inspect', 'prepare-preflight', 'prepare-claim', 'prepare-run', 'prepare-finish'))
    state, active, active_ref, source_ref, tick_ref = activation()
    mirror, attempts = custody(state, active_ref)
    FORGE = active.get('forge')
    need(isinstance(FORGE, str) and FORGE in FORGE_TARGETS)
    REPO, ORIGIN = FORGE_TARGETS[FORGE]
    if MODE.startswith('prepare-'):
        preparation_step(state, active, active_ref, source_ref, tick_ref)
    elif MODE == 'inspect':
        need(re.fullmatch(r'[1-3]', CAP) is not None)
        jobs, withheld = review_jobs(active, include_status=True)
        print('ACTIVE_WITHHELD ' + str(withheld) if withheld else 'ACTIVE')
        for job in jobs:
            print(job)
    else:
        need(JOB_RE.fullmatch(JOB) is not None)
        if MODE == 'preflight':
            if (mirror / (JOB + '.json')).exists() or (attempts / JOB).exists():
                try:
                    consumed_claim(mirror / (JOB + '.json'), attempts / JOB, JOB, preparation=False)
                except (OSError, Refusal, ValueError, TypeError):
                    print('CUSTODY_INCOMPLETE_READBACK_ONLY')
                else:
                    print('CONSUMED')
            else:
                # Listing validates the current worker head and patch against
                # the external clearance again, immediately before any remote
                # inspection. A stale initial selection grants no authority.
                need(JOB in review_jobs(active))
                head, _ = remote_branch(JOB)
                values = github_prs(REPO, JOB, []) if FORGE == 'github' else merge_requests(head)[0]
                print('EXISTS_READBACK_ONLY' if head is not None or values else 'ABSENT ' + active_ref['sha256'])
        elif MODE == 'claim':
            need(PREFLIGHT_SHA == active_ref['sha256'])
            need_sourced_host_helper()
            need(JOB in review_jobs(active))
            need(not (mirror / (JOB + '.json')).exists() and not (attempts / JOB).exists())
            attempt = attempts / JOB
            attempt.mkdir(mode=0o700)
            directory(attempt)
            sync_dir(attempts)
            intent = {'format': 'signalgrid-brain-publication-intent/v1', 'forge': FORGE, 'job_id': JOB, 'at': utc(),
                      'activation_id': active['activation_id'], 'not_before': active['not_before'],
                      'activation_ref': active_ref, 'publisher_ref': source_ref, 'tick_ref': tick_ref,
                      'dependency_refs': dependency_refs(),
                      'argv': publisher_argv(JOB, active_ref, publish=True),
                      'branch': 'brain/job-' + JOB, 'base': BASE, 'repo': REPO,
                      'preflight': ('exact remote branch and matching pull requests absent' if FORGE == 'github'
                                    else 'exact remote branch and merge requests at its head absent'),
                      'normal_host_admission_owned_by_parent': True, 'retry_forbidden': True}
            write_new(mirror / (JOB + '.json'), intent)
            write_new(attempt / 'intent.json', intent)
            print('CLAIMED')
        elif MODE == 'run':
            attempt, intent = job_intent(state, JOB, active_ref)
            run_original(attempt, intent)
            print('CHILD_DONE')
        else:
            attempt, intent = job_intent(state, JOB, active_ref)
            outcome, url = verify_publication(attempt, intent)
            print('VERIFIED ' + url if outcome == 'verified-publication' else 'UNVERIFIED_READBACK_ONLY')
except Exception:
    # Never expose private paths, raw errors or unaccepted worker text in RESULT.
    print('UNAVAILABLE')
PY_BRAIN_PUBLICATION
}

# Do not borrow the earlier sim/objective reservation for publication metadata.
if [ "${SG_VERIFY_LOCK_HELD:-0}" = "1" ]; then sg_host_verify_release; fi
_pub_n=0
if [ -f scripts/mac/brain-proposal-pr.mjs ] && command -v python3 >/dev/null 2>&1; then
  _pub_selection="$(brain_publication_step inspect 2>/dev/null)"
  case "$_pub_selection" in
    ACTIVE|ACTIVE$'\n'*|ACTIVE_WITHHELD\ *)
      _pub_status="${_pub_selection%%$'\n'*}"
      case "$_pub_status" in
        ACTIVE_WITHHELD\ *) RESULT="$RESULT; brain publication withheld: ${_pub_status#ACTIVE_WITHHELD } job(s)" ;;
      esac
      _pub_jobs="$(printf '%s\n' "$_pub_selection" | tail -n +2)"
      for _job in $_pub_jobs; do
        [ "$_pub_n" -lt "$PUBLISH_MAX" ] || break
        _pub_preflight="$(brain_publication_step preflight "$_job" 2>/dev/null)"
        case "$_pub_preflight" in
          CONSUMED) continue ;;
          CUSTODY_INCOMPLETE_READBACK_ONLY) RESULT="$RESULT; brain publication custody incomplete; manual recovery required"; break ;;
          EXISTS_READBACK_ONLY) RESULT="$RESULT; brain publication requires readback only"; continue ;;
          ABSENT\ *) _pub_activation_sha="${_pub_preflight#ABSENT }" ;;
          *) RESULT="$RESULT; brain publication unavailable"; break ;;
        esac
        if [ "$DRY" = "1" ]; then say "dry-run: would publish an eligible brain job"; continue; fi
        if ! declare -F sg_host_verify_acquire_bounded >/dev/null || ! sg_host_verify_acquire_bounded "$HOME/Library/Caches/signalgrid/host-verification.lock" "$PUBLISH_ADMISSION_WAIT_SEC"; then
          RESULT="$RESULT; brain publication deferred: host busy or unavailable"
          break
        fi
        _pub_claim="$(brain_publication_step claim "$_job" "$_pub_activation_sha" 2>/dev/null)"
        if [ "$_pub_claim" != "CLAIMED" ]; then
          sg_host_verify_release
          RESULT="$RESULT; brain publication unavailable"
          break
        fi
        _pub_n=$((_pub_n + 1))
        brain_publication_step run "$_job" >/dev/null 2>&1
        # Original wait ends before release, readback, heartbeat or another job.
        sg_host_verify_release
        _pub_readback="$(brain_publication_step finish "$_job" 2>/dev/null)"
        case "$_pub_readback" in
          VERIFIED\ https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/[0-9]*|VERIFIED\ https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/[0-9]*)
            RESULT="$RESULT; verified brain publication: ${_pub_readback#VERIFIED }" ;;
          *) RESULT="$RESULT; brain publication attempted once; readback required" ;;
        esac
      done
      ;;
    *) RESULT="$RESULT; brain publication disabled or unavailable" ;;
  esac
else
  RESULT="$RESULT; brain publication unavailable"
fi

# Prepare at most the remaining per-tick CLI budget, after cleared jobs had
# their publication opportunity. The preparer never creates reviewer evidence.
if [ -f scripts/mac/brain-proposal-pr.mjs ] && command -v python3 >/dev/null 2>&1; then
  _prep_selection="$(brain_publication_step prepare-inspect 2>/dev/null)"
  case "$_prep_selection" in
    ACTIVE|ACTIVE$'\n'*)
      _prep_jobs="$(printf '%s\n' "$_prep_selection" | tail -n +2)"
      for _job in $_prep_jobs; do
        [ "$_pub_n" -lt "$PUBLISH_MAX" ] || break
        _prep_preflight="$(brain_publication_step prepare-preflight "$_job" 2>/dev/null)"
        case "$_prep_preflight" in
          CONSUMED|EXISTS_READBACK_ONLY) continue ;;
          CUSTODY_INCOMPLETE_READBACK_ONLY) RESULT="$RESULT; privacy request custody incomplete; readback required"; break ;;
          ABSENT\ *) _prep_activation_sha="${_prep_preflight#ABSENT }" ;;
          *) RESULT="$RESULT; privacy request preparation unavailable"; break ;;
        esac
        if [ "$DRY" = "1" ]; then say "dry-run: would prepare a private review request"; continue; fi
        if ! declare -F sg_host_verify_acquire_bounded >/dev/null || ! sg_host_verify_acquire_bounded "$HOME/Library/Caches/signalgrid/host-verification.lock" "$PUBLISH_ADMISSION_WAIT_SEC"; then
          RESULT="$RESULT; privacy request preparation deferred: host busy or unavailable"
          break
        fi
        _prep_claim="$(brain_publication_step prepare-claim "$_job" "$_prep_activation_sha" 2>/dev/null)"
        if [ "$_prep_claim" != "CLAIMED" ]; then
          sg_host_verify_release
          RESULT="$RESULT; privacy request preparation unavailable"
          break
        fi
        _pub_n=$((_pub_n + 1))
        brain_publication_step prepare-run "$_job" >/dev/null 2>&1
        sg_host_verify_release
        _prep_readback="$(brain_publication_step prepare-finish "$_job" 2>/dev/null)"
        case "$_prep_readback" in
          PREPARED_PRIVATE_REQUEST) RESULT="$RESULT; private privacy-review request prepared" ;;
          *) RESULT="$RESULT; privacy request is readback only" ;;
        esac
      done ;;
    *) RESULT="$RESULT; privacy request preparation unavailable" ;;
  esac
else
  RESULT="$RESULT; privacy request preparation unavailable"
fi

# ── e. heartbeat, always ─────────────────────────────────────────────────────
heartbeat
exit 0
