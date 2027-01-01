#!/usr/bin/env bash
# One backup of the pilot server's database, checked before it counts as good.
#
#   DATABASE_URL=... bash scripts/pilot/backup.sh <folder>
#   bash scripts/pilot/backup.sh --self-test     # stand-ins for pnpm, no database
#
# It runs `pnpm run db:backup`, then `pnpm run db:verify-backup` on the new archive
# (docs/BACKUP_AND_RESTORE.md). Only when both ended with 0 does it write the time and the
# archive's name to <folder>/last-good-backup.txt. An old date in that file means: backups
# are failing. It never deletes a backup; the folder grows until a person clears it.
#
# Exit codes: 0 backed up and checked; 1 a step failed; 2 refused, no backup was started.
#
# The output of the two tools is not shown: their errors can carry the database address.
# To see the reason of a failure, run the named command by hand.
#
# signalgrid-backup.service and signalgrid-backup.timer beside this file run it once a day.
set -u
unset CDPATH
umask 077 # an archive holds everything the database holds, in the clear

say() { printf '%s\n' "backup: $*"; }
refuse() {
  printf '%s\n' "backup: refused, no backup was started: $*" >&2
  exit 2
}

# Names every archive in folder $1, one per line. The stamp in a name has no spaces.
archives() {
  local f
  for f in "$1"/signalgrid-*.dump; do
    [ -f "$f" ] && printf '%s\n' "${f##*/}"
  done
  return 0
}

report_folder() {
  local name bytes total=0 count=0
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    if ! bytes=$(wc -c < "$1/$name"); then
      say "could not read the size of $name"
      continue
    fi
    count=$((count + 1))
    total=$((total + bytes))
  done <<EOF
$(archives "$1")
EOF
  say "archives in the folder: $count, together $total bytes ($((total / 1048576)) MiB). None was deleted."
}

# An exclusive kernel lock on descriptor 9. It ends with the processes that hold it, so a
# killed run never blocks the next one. It uses flock(1) where that is installed, else Perl.
take_lock() {
  if command -v flock >/dev/null 2>&1; then
    flock -n 9
  elif command -v perl >/dev/null 2>&1; then
    perl -MFcntl=:flock -e 'open(my $l, ">>&=9") or exit 2; flock($l, LOCK_EX|LOCK_NB) or exit 1;'
  else
    return 2
  fi
}

run_backup() {
  local folder repo before name new="" new_count=0 rc stamp tmp good
  [ -n "${1:-}" ] || refuse "name the folder for the backups: backup.sh <folder>"
  [ -n "${DATABASE_URL:-}" ] || refuse "DATABASE_URL is not set"
  # Not repeated in the message: it may be the database address, given in the wrong place.
  [ -d "$1" ] || refuse "the folder that was named does not exist"
  [ -w "$1" ] || refuse "the folder that was named cannot be written"
  command -v pnpm >/dev/null 2>&1 || refuse "pnpm is not on the PATH"
  # pnpm runs the tools from scripts/, so a relative folder would land there.
  folder=$(cd -- "$1" 2>/dev/null && pwd -P) || refuse "the folder that was named cannot be opened"
  repo=$(cd -- "$(dirname -- "$0")/../.." && pwd -P) || refuse "the repository was not found"

  { exec 9>>"$folder/.backup.lock"; } 2>/dev/null || refuse "the folder $folder cannot be written"
  take_lock
  rc=$?
  [ "$rc" -ne 1 ] || refuse "another backup into $folder is still going"
  [ "$rc" -eq 0 ] || refuse "no lock could be taken, so a second run could not be ruled out"

  failed() {
    printf '%s\n' "backup: FAILED at step $*" >&2
    printf '%s\n' "backup: last-good-backup.txt was not changed." >&2
    report_folder "$folder"
    exit 1
  }

  before=$(archives "$folder")
  (cd -- "$repo" && pnpm run db:backup -- "$folder") >/dev/null 2>&1
  rc=$?
  [ "$rc" -eq 0 ] || failed "1, take the backup (pnpm run db:backup ended with $rc)"

  while IFS= read -r name; do
    [ -n "$name" ] || continue
    case "
$before
" in *"
$name
"*) continue ;; esac
    new=$name
    new_count=$((new_count + 1))
  done <<EOF
$(archives "$folder")
EOF
  [ "$new_count" -ne 0 ] || failed "1, take the backup (it ended with 0, but no new archive is in the folder)"
  [ "$new_count" -eq 1 ] || failed "1, take the backup ($new_count new archives appeared, so it is unclear which one is ours)"

  # The check needs no database, so it does not get the address.
  (unset DATABASE_URL && cd -- "$repo" && pnpm run db:verify-backup -- "$folder/$new") >/dev/null 2>&1
  rc=$?
  [ "$rc" -eq 0 ] || failed "2, check the backup $new (pnpm run db:verify-backup ended with $rc)"

  good=$folder/last-good-backup.txt
  tmp=$good.new # only one run at a time gets here
  # mv would put the record inside a directory of that name and end with 0.
  if [ -e "$good" ] && [ ! -f "$good" ]; then
    failed "3, write last-good-backup.txt (that name is taken by something that is not a file; the backup $new itself is good)"
  fi
  if ! { stamp=$(date -u +%Y-%m-%dT%H:%M:%SZ) && printf '%s %s\n' "$stamp" "$new" > "$tmp" && mv -f -- "$tmp" "$good"; }; then
    failed "3, write last-good-backup.txt (the backup $new itself is good)"
  fi

  say "good: $new, taken and checked at $stamp"
  report_folder "$folder"
}

self_test() {
  local self fx stub dir out rc good_before url n_ok=0 n_fail=0 i first part unit
  case "$0" in /*) self=$0 ;; *) self=$PWD/$0 ;; esac
  fx=$(mktemp -d "${TMPDIR:-/tmp}/sg-backup.XXXXXX") || return 1
  # shellcheck disable=SC2064  # $fx is expanded now on purpose: the trap removes this fixture only
  trap "rm -rf -- '$fx'" EXIT
  stub=$fx/bin
  dir="$fx/the backups"
  mkdir -p "$stub" "$dir" || return 1
  url='postgres://fixture-login:fixture-word@db.fixture.invalid:5432/fixture-base'

  # The stand-in prints the address on both streams, as a real tool's error can.
  cat > "$stub/pnpm" <<'STUB'
#!/usr/bin/env bash
printf '%s|%s|%s|%s\n' "$PWD" "$2" "$4" "${DATABASE_URL:+address}" >> "$FX/calls"
echo "using $FAKE_URL"; echo "error for $FAKE_URL" >&2
case "$2" in
  db:backup)
    if [ "$MODE" = slow ]; then
      : > "$FX/started"
      i=0; while [ ! -e "$FX/go" ] && [ "$i" -lt 200 ]; do sleep 0.05; i=$((i + 1)); done
    fi
    [ "$MODE" = backup-fails ] && exit 3
    [ "$MODE" = no-archive ] && exit 0
    echo x >> "$FX/count"; n=$(wc -l < "$FX/count")
    echo 0123456789 > "$4/signalgrid-stand-in-$((n)).dump" ;;
  db:verify-backup)
    [ -s "$4" ] || exit 8
    [ "$MODE" = check-fails ] && exit 4 ;;
  *) exit 9 ;;
esac
exit 0
STUB
  chmod +x "$stub/pnpm" || return 1

  ok() { # ok <name>, right after the test it reports on
    local result=$?
    if [ "$result" -eq 0 ]; then n_ok=$((n_ok + 1)); echo "  ok   - $1"
    else n_fail=$((n_fail + 1)); echo "  FAIL - $1" >&2; fi
  }
  try() { # try <mode> <database address> [folder]; sets out and rc
    local mode=$1 address=$2
    shift 2
    : > "$fx/calls"
    out=$(cd "$fx" && env PATH="$stub:$PATH" FX="$fx" MODE="$mode" FAKE_URL="$url" DATABASE_URL="$address" \
      bash "$self" ${1+"$@"} 2>&1)
    rc=$?
    printf '%s\n' "$out" >> "$fx/all-output"
  }
  says() { case "$out" in *"$1"*) return 0 ;; esac; return 1; }
  same_good() { [ "$(cat "$dir/last-good-backup.txt")" = "$good_before" ]; }

  try good "$url" "the backups"
  [ "$rc" -eq 0 ] && says "archives in the folder: 1, together 11 bytes"
  ok "all good: ends with 0 and reports the folder (a relative folder with a space)"
  part=$(cd -- "$dir" && pwd -P)
  unit=$(cd -- "$(dirname -- "$self")/../.." && pwd -P)
  [ "$(cat "$fx/calls")" = "$unit|db:backup|$part|address
$unit|db:verify-backup|$part/signalgrid-stand-in-1.dump|" ]
  ok "both tools ran from the repository root, the check on the new archive and without the address"
  good_before=$(cat "$dir/last-good-backup.txt")
  case "$good_before" in 2*Z\ signalgrid-stand-in-1.dump) true ;; *) false ;; esac
  ok "last-good-backup.txt holds the time and the archive's name"

  try backup-fails "$url" "$dir"
  [ "$rc" -eq 1 ] && says "FAILED at step 1" && same_good
  ok "the backup fails: ends with 1, names step 1, last-good-backup.txt is unchanged"
  try no-archive "$url" "$dir"
  [ "$rc" -eq 1 ] && says "no new archive" && same_good
  ok "no new archive appears: ends with 1, last-good-backup.txt is unchanged"
  rm -f -- "$dir"/signalgrid-stand-in-*.dump
  echo older > "$dir/signalgrid-older.dump"
  try check-fails "$url" "$dir"
  [ "$rc" -eq 1 ] && says "FAILED at step 2" && same_good
  ok "the check fails: ends with 1, names step 2, last-good-backup.txt is unchanged"
  [ -f "$dir/signalgrid-older.dump" ] && says "archives in the folder: 2,"
  ok "no archive was deleted, also not the one that failed its check"

  try good "" "$dir"
  [ "$rc" -eq 2 ] && says "DATABASE_URL is not set" && [ ! -s "$fx/calls" ]
  ok "no DATABASE_URL: refused, no tool was started"
  try good "$url"
  [ "$rc" -eq 2 ] && says "name the folder" && [ ! -s "$fx/calls" ]
  ok "no folder named: refused"
  try good "$url" "$fx/none"
  [ "$rc" -eq 2 ] && says "does not exist" && [ ! -e "$fx/none" ]
  ok "a folder that does not exist: refused, and not created"
  try good "$url" "$url"
  [ "$rc" -eq 2 ] && says "does not exist" && ! says "$url" && [ ! -s "$fx/calls" ]
  ok "the database address given as the folder: refused, and not repeated"
  if [ "$(id -u)" -eq 0 ]; then
    # Root may write anywhere; a lock file that cannot be opened stands for a read-only folder.
    mkdir -p "$fx/closed/.backup.lock"
  else
    mkdir "$fx/closed" && chmod 500 "$fx/closed"
  fi
  try good "$url" "$fx/closed"
  [ "$rc" -eq 2 ] && says "cannot be written" && [ ! -s "$fx/calls" ]
  ok "a folder that cannot be written: refused"

  : > "$fx/calls"
  (cd "$fx" && exec env PATH="$stub:$PATH" FX="$fx" MODE=slow FAKE_URL="$url" DATABASE_URL="$url" \
    bash "$self" "$dir") > "$fx/first-output" 2>&1 &
  first=$!
  i=0
  while [ ! -e "$fx/started" ] && [ "$i" -lt 200 ]; do sleep 0.05; i=$((i + 1)); done
  try good "$url" "$dir"
  [ -e "$fx/started" ] && [ "$rc" -eq 2 ] && says "still going" && [ ! -s "$fx/calls" ]
  ok "a second run at the same time: refused, no tool was started"
  : > "$fx/go"
  wait "$first"
  rc=$?
  [ "$rc" -eq 0 ] && ! same_good
  ok "the first run finished undisturbed"
  cat "$fx/first-output" >> "$fx/all-output"
  try good "$url" "$dir"
  [ "$rc" -eq 0 ]
  ok "the next run is not blocked by the one before"

  mkdir -p "$fx/taken/last-good-backup.txt"
  try good "$url" "$fx/taken"
  [ "$rc" -eq 1 ] && says "FAILED at step 3" && ! says "backup: good" && [ ! -e "$fx/taken/last-good-backup.txt/last-good-backup.txt.new" ]
  ok "last-good-backup.txt is a directory: ends with 1, nothing is called good"

  out=$(cat "$fx/all-output")
  rc=0
  for part in "$url" fixture-login fixture-word db.fixture.invalid fixture-base; do
    if says "$part"; then rc=1; fi
  done
  [ -n "$out" ] || rc=1
  [ "$rc" -eq 0 ]
  ok "no part of the database address is in any output"

  echo "backup self-test: $n_ok passed, $n_fail failed"
  [ "$n_fail" -eq 0 ]
}

case "${1:-}" in
  --self-test) self_test ;;
  *) run_backup "${1:-}" ;;
esac
