#!/bin/bash
# PreToolUse hook on Bash — the deny list, enforced before execution
# (2026-08-28 handoff, installed under DR-021). Matches whole commands, so a
# doc edit MENTIONING a forbidden pattern is untouched; only Bash tool calls
# pass through here.
#
#   bash .claude/hooks/block-dangerous.sh --self-test   # prove it can fail
#
# THREE HOLES CLOSED 2026-09-05 (sixth audit round, each reproduced against
# the previous version of this file):
#   1. Quoted spans were stripped before matching so a commit message naming
#      a forbidden command would not trip the guard — correct — but a WRAPPED
#      command lives in a quoted span too: `bash -c 'rm -rf /tmp/x'` was
#      allowed, and so was every other pattern behind `sh -c`. The `-c`
#      payload of sh/bash/zsh/dash is now unwrapped (to a fixpoint, so a
#      wrapper inside a wrapper is unwrapped too) BEFORE quotes are stripped.
#   2. Whitespace was matched literally, so `git push  --force` (two spaces)
#      or a tab was allowed. Whitespace is collapsed first.
#   3. Unreadable stdin (not JSON) made `cmd` empty and the loop matched
#      nothing — the hook ALLOWED whatever it could not read. Unreadable input
#      is now a deny, with the reason. Unknown must never loosen the answer.
# TWO MORE CLOSED 2026-09-05 (eighth round, both reproduced):
#   4. Valid JSON whose command field was ABSENT or renamed (`{"tool_input":
#      {"cmd":…}}`, `{"toolInput":{"command":…}}`) read as an empty command and
#      was allowed — hole 3 covered invalid JSON only. Absent is now a deny.
#   5. `deny()` was itself jq, so with jq off PATH the deny could not be
#      emitted and the hook exited 0 = allow. jq's absence is now a deny
#      printed WITHOUT jq, and stdin is read with a builtin so the check runs
#      even when no external command can be found.
# And the pattern list now matches .claude/settings.json's Bash deny list
# exactly (`sudo` and `git branch -D` were in settings and not here) —
# `scripts/check-hook-denylist.mjs` holds the two lists to each other.
# ONE MORE CLOSED 2026-09-26 (lesson L10, docs/agent/LESSONS.md): a worker's
# `git fetch --depth=1 origin <ref>` inside a worktree of THIS shared repo
# wrote `.git/shallow` with the current mainline head as a boundary commit,
# so every history-based check (loop:state, `git branch -vv`, ahead/behind)
# read the tree as diverged that was not. `git fetch --unshallow origin` fixed
# it, but the fetch that caused it should never have run. `--depth`,
# `--deepen`, `--shallow-since` and `--shallow-exclude` on `git fetch` or
# `git pull` are now denied by ONE regex, wherever the flag sits and whatever
# global options come first (`git -C <wt> fetch origin x --depth=1` is the
# worktree shape a worker actually types; a literal `git fetch --depth` token
# let it through). `git fetch --unshallow` (the repair) is allowed, and so is
# `git clone --depth`: a shallow clone into a brand-new directory (e.g. the
# ponytail installer) never shallows a repo anyone else shares.
# ONE MORE CLOSED 2026-12-25 (GitLab #1033, each form tried and found to pass):
# the list matched the exact words, so `rm -fr`, `rm -r -f`, `git push origin
# HEAD --force`, `git push origin +HEAD:main`, `--force-with-lease`, `git commit
# -n` and every `git -C <dir> push --force|stash|reset --hard` were allowed.
# The FORMS below match the command and the flag wherever it stands, inside ONE
# command: a line break now ends a command, as `;` does.
# Still NOT caught, said plainly: a pattern assembled from a variable
# (`F=--force; git push $F`), from `eval "…"`, backticks or `git -C $(…)`, a quoted
# `"+HEAD:main"`, `git push --mirror` or `--delete`, `git -C r stash>log`, or split across a here-doc, and any command a
# SCRIPT runs — this hook sees the Bash line, not what `pnpm run x` spawns.
# (scripts/src/phase-pr-report.ts fetched `--depth=1` whenever PHASE_BASE_REF
# was set, so a local run in the shared checkout repeated L10; it is now
# CI-only, like phase-gate.ts.) This is a nudge layer, not a security
# boundary; the permission classifier is the boundary.

deny() {
  jq -nc --arg r "$1" '{hookSpecificOutput:{hookEventName:"PreToolUse", permissionDecision:"deny", permissionDecisionReason:$r}}'
}

# git with any global options before the subcommand; any words of the same command
G='(^|[^A-Za-z0-9_-])git( +-[Cc] +[^ ;&|-][^ ;&|]*| +--?[A-Za-z][A-Za-z0-9-]*(=[^ ;&|]*)?)* +'
A='( +[^ ;&|]+)*'
E='([ =;&|)]|$)'
RM='(^|[^A-Za-z0-9_-])rm'
R='(-[A-Za-z]*[rR][A-Za-z]*|--recursive)'
F='(-[A-Za-z]*f[A-Za-z]*|--force)'
FORMS="rm -rf	${RM}${A} +(-[A-Za-z]*([rR][A-Za-z]*f|f[A-Za-z]*[rR])[A-Za-z]*|${R}${A} +${F}|${F}${A} +${R})${E}
git push --force	${G}push${A} +(--force(-with-lease|-if-includes)?|-[A-Za-z]*f[A-Za-z]*|[+][^ ;&|]+)${E}
--no-verify	${G}commit${A} +-[aqsve]*n[aqsvem]*${E}
git stash	${G}stash${E}
git reset --hard	${G}reset${A} +--hard${E}
git branch -D	${G}branch${A} +(-[A-Za-z]*D[A-Za-z]*|-[A-Za-z]*(d[A-Za-z]*f|f[A-Za-z]*d)[A-Za-z]*|(-d|--delete)${A} +(-f|--force)|(-f|--force)${A} +(-d|--delete))${E}"

ANY_FORM=""  # built by the shell itself: this runs before the check that external commands can be found
while IFS='	' read -r _ form; do ANY_FORM="${ANY_FORM:+$ANY_FORM|}$form"; done <<FORMS_END
$FORMS
FORMS_END
SHALLOW_PATTERN='git fetch/pull --depth|--deepen|--shallow-*'

# Print the first forbidden pattern found in $1, or nothing (exit 1) if none.
judge() {
  cmd=$1
  # A line break ends a command like `;` does; a backslash before it joins the lines.
  norm=$(printf '%s' "$cmd" | tr '\n\t' '\001 ' | sed -E "s/\\\\$(printf '\001')/ /g; s/$(printf '\001')/ ; /g; s/ +/ /g")
  unwrapped=$norm
  i=0
  while [ "$i" -lt 4 ]; do
    # `-c`, `-lc`, `-ec`, `-x -c` … any flag cluster ending in c introduces the payload.
    # The leading `-` is factored OUT of the flag-run star so the run is `-([A-Za-z]+ -)*`
    # — each iteration ends in the ` -` delimiter, giving a flag run exactly ONE parse.
    # The old form `(-[A-Za-z]+ )*-[A-Za-z]*c` had two quantifiers that could both claim a
    # c-ending flag token (adjacent ambiguous quantifiers), which catastrophically
    # backtracks on BSD sed (Mac) for a long flag run with no closing quote — GNU sed's DFA
    # hides it, so only the Mac hung. Matches the SAME language (proven by differential test
    # old≡new over a wrapped/pathological corpus); only the backtracking cost changed.
    next=$(printf '%s' "$unwrapped" | sed -E "s/(^|[^A-Za-z0-9_-])(sh|bash|zsh|dash) -([A-Za-z]+ -)*[A-Za-z]*c '([^']*)'/\1\2 -c \4/g; s/(^|[^A-Za-z0-9_-])(sh|bash|zsh|dash) -([A-Za-z]+ -)*[A-Za-z]*c \"([^\"]*)\"/\1\2 -c \4/g")
    [ "$next" = "$unwrapped" ] && break
    unwrapped=$next
    i=$((i + 1))
  done
  # Match INVOCATIONS, not mentions: strip the remaining quoted spans, so a
  # commit message or doc text that NAMES a forbidden command does not trip the
  # guard. (The first version blocked its own installing commit — the message
  # quoted the pattern it denies.)
  # The old list sees the text without the quoted parts, as before, so `git stash""` stays refused; the FORMS see a Q
  # in their place, so that `git -C "a b" push` keeps its folder.
  stripped=$(printf '%s' "$unwrapped" | sed "s/'[^']*'//g; s/\"[^\"]*\"//g")
  marked=$(printf '%s' "$unwrapped" | sed "s/'[^']*'/Q/g; s/\"[^\"]*\"/Q/g")
  # Whole-token matches: `git stash` must not fire on `git stash-list-helper`,
  # so each pattern is bounded by non-word characters (or the ends of the line).
  # Case-SENSITIVE: `git branch -d` (safe, merged-only) is not `git branch -D`.
  printf '%s' "$stripped" | grep -qE -- 'rm -rf|git push -|--no-verify|git stash|git reset --hard|git branch -D|sudo' &&
  for p in "rm -rf" "git push --force" "git push -f" "--no-verify" "git stash" "git reset --hard" "git branch -D" "sudo"; do
    if printf '%s' "$stripped" | grep -qE -- "(^|[^A-Za-z0-9_-])${p}([^A-Za-z0-9_-]|$)"; then
      printf '%s' "$p"
      return 0
    fi
  done
  # One question for all forms first: almost every command ends here, and the self-test stays quick.
  printf '%s' "$marked" | grep -qE -- "$ANY_FORM" && while IFS='	' read -r p form; do
    if printf '%s' "$marked" | grep -qE -- "$form"; then
      printf '%s' "$p"
      return 0
    fi
  done <<FORMS_END
$FORMS
FORMS_END
  # L10: a shallowing flag anywhere in a fetch/pull, after any `-C <dir>`/`-c k=v`/
  # `--opt[=v]` global options, never across `;`, `&` or `|` (so `git fetch origin &&
  # git clone --depth 1 x` stays allowed). The `-C`/`-c` value may not start with `-`,
  # so a run of `-c` tokens has ONE parse (the ReDoS lesson above: no two quantifiers
  # may claim the same token).
  if printf '%s' "$stripped" | grep -qE -- '(^|[^A-Za-z0-9_-])git( +-[Cc] +[^ ;&|-][^ ;&|]*| +--?[A-Za-z][A-Za-z0-9-]*(=[^ ;&|]*)?)* +(fetch|pull)( +[^;&|]*)? +--(depth|deepen|shallow-since|shallow-exclude)([= ]|$)'; then
    printf '%s' "$SHALLOW_PATTERN"
    return 0
  fi
  return 1
}

if [ "${1:-}" = "--self-test" ]; then
  pass=0
  fail=0
  expect_deny() {
    if judge "$1" >/dev/null; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "  ✗ should DENY:  $1"; fi
  }
  expect_allow() {
    if judge "$1" >/dev/null; then fail=$((fail + 1)); echo "  ✗ should ALLOW: $1"; else pass=$((pass + 1)); fi
  }
  expect_deny "rm -rf /tmp/x"
  expect_deny "bash -c 'rm -rf /tmp/x'"
  expect_deny "sh -c \"git push --force origin HEAD\""
  expect_deny "bash -lc 'git stash'"
  expect_deny "bash -c 'sh -c \"git reset --hard\"'"
  expect_deny "git push  --force origin HEAD"
  expect_deny "git push -f origin HEAD"
  expect_deny "git commit --no-verify -m x"
  expect_allow "git commit -m 'never run rm -rf here'"
  expect_allow "echo \"git push --force is banned\""
  expect_allow "git push -u origin HEAD"
  expect_allow "rm -r build"
  expect_allow "git stash-list-helper"
  expect_deny "sudo rm /etc/passwd"
  expect_deny "git branch -D main"
  expect_allow "git branch -d merged-topic"
  expect_allow "echo 'sudo is not available here'"
  # L10 (2026-09-26): a shallow fetch/pull against the shared repo wrote
  # .git/shallow and broke every history seam. Deny the flags; clone stays
  # allowed since it only shallows a brand-new directory.
  expect_deny "git fetch --depth=1 origin SignalGrid_Alpha"
  expect_deny "git fetch --depth 1 origin abc1234"
  expect_deny "git pull --depth 1"
  expect_deny "git fetch --deepen=5"
  expect_deny "git fetch --shallow-since=2026-09-01"
  expect_deny "git fetch --shallow-exclude=main"
  expect_deny "git -C /tmp/wt fetch --depth=1 origin x"
  expect_deny "git -c a=b fetch --depth=1 origin"
  expect_deny "git fetch origin --depth=1"
  expect_deny "git fetch -q --depth=1 origin x"
  expect_deny "git pull --deepen=5"
  expect_deny "git pull --shallow-since=2026-01-01"
  expect_allow "git commit -m 'never run git fetch --depth here'"
  expect_allow "echo \"git pull --depth is banned\""
  expect_allow "git clone --depth 1 https://example.invalid/x.git"
  expect_allow "git fetch origin"
  expect_allow "git fetch origin && git clone --depth 1 x"
  expect_allow "git fetch --unshallow origin"
  # 2026-12-25 (#1033): the same commands in another spelling, and what must stay allowed.
  for c in "rm -fr /x" "rm -r -f /x" "rm -f -R /x" "rm -rfv /x" "rm --recursive --force /x" "rm /x -r -f" "(rm -fr x)" \
    "git push origin HEAD --force" "git push origin HEAD -f" "git push -uf origin x" "git push origin +HEAD:main" \
    "git push --force-with-lease origin x" "git push --force-with-lease=a:b origin x" "git -C /r push --force" \
    "git -C \"/a b\" push origin x --force" "git -c a=b -C /r push -f" "git --no-pager push --force" \
    "git -C /r stash" "git -C /r stash pop" "git -C /r reset --hard HEAD~1" "git reset -q --hard" "git -C /r branch -D x" \
    "git branch -d -f x" "git branch --delete --force x" "git commit -n -m x" "git commit -anm x" "bash -c 'rm -fr /x'" \
    'git stash""' 'sudo"" x' 'git push --force"" x' '/bin/bash -c "rm -rf /x"' '/bin/zsh -lc "git stash"' '(bash -c "git push -f")' 'x;bash -c "sudo x"' \
    "ls
git -C /r push origin x \\
  --force"; do
    expect_deny "$c"
  done
  for c in "rm -r build" "rm -f a.txt" "rm a-rf.txt" "rm -r a && cp -f b c" "git push origin main" "git push -u origin fix-f" \
    "git push -n origin x" "git push origin x
grep -f words y" "git push origin x; ls --force" "git reset --soft HEAD~1" "git branch -d x" "git branch --show-current" \
    "git commit -m x" "git commit -am x" "git commit -uno -m x" "git -C /r commit -F msg.txt" "git log -n 3" "git -C /r status" \
    "git worktree remove --force /x" "git clean -n" "podman rm -f x" "git push origin a+b" "rg 'git stash' docs" \
    "git -C /r log --grep=stash" "npm install --force"; do
    expect_allow "$c"
  done
  # ReDoS regression (Mac lane, 2026-09-13): a long flag run with no closing quote
  # and no forbidden pattern must judge quickly and ALLOW. The old adjacent-ambiguous
  # unwrap quantifiers hung BSD sed here; the linear form returns instantly. On a
  # reintroduced ReDoS this whole self-test would hang, which is the signal.
  redos_input="bash"
  for _ in $(seq 1 200); do redos_input="$redos_input -x"; done
  redos_input="$redos_input 'no closing quote and nothing forbidden"
  expect_allow "$redos_input"
  # The same probe for the L10 fetch/pull regex: 200 global `-c` flags, nothing forbidden.
  redos_input="git"
  for _ in $(seq 1 200); do redos_input="$redos_input -c"; done
  expect_allow "$redos_input fetch origin"
  # The input path: unreadable stdin must DENY, and a well-formed harmless call must ALLOW.
  if printf 'not json' | bash "$0" | grep -q '"deny"'; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "  ✗ unreadable stdin should DENY"; fi
  if [ -z "$(printf '{"tool_input":{"command":"ls -la"}}' | bash "$0")" ]; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "  ✗ a harmless command should ALLOW"; fi
  if printf '{"tool_input":{"command":"bash -c '"'"'rm -rf /tmp/x'"'"'"}}' | bash "$0" | grep -q '"deny"'; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "  ✗ a wrapped rm -rf through stdin should DENY"; fi
  # L10: the shallow-fetch refusal names the incident and the repair, not the generic line.
  if printf '{"tool_input":{"command":"git fetch --depth=1 origin x"}}' | bash "$0" | grep -q -- '--unshallow'; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "  ✗ a shallow fetch through stdin should DENY naming git fetch --unshallow"; fi
  # Hole 4: valid JSON with the command field absent or renamed must DENY.
  if printf '{"tool_input":{"cmd":"rm -rf /"}}' | bash "$0" | grep -q '"deny"'; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "  ✗ valid JSON with NO command field should DENY"; fi
  if printf '{"toolInput":{"command":"rm -rf /"}}' | bash "$0" | grep -q '"deny"'; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "  ✗ valid JSON with a renamed wrapper should DENY"; fi
  # Hole 5: with jq unreachable the hook must still DENY, and say why.
  if printf '{"tool_input":{"command":"ls"}}' | PATH=/nonexistent /bin/bash "$0" | grep -q 'jq'; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "  ✗ jq missing from PATH should DENY with a reason naming jq"; fi
  echo "block-dangerous self-test: ${pass} passed, ${fail} failed"
  [ "$fail" -eq 0 ] || exit 1
  exit 0
fi

# Read stdin with a BUILTIN so this runs even when no external command resolves.
input=""
while IFS= read -r line || [ -n "$line" ]; do
  input="${input}${line}
"
done
if ! command -v jq >/dev/null 2>&1; then
  # Emitted without jq on purpose — jq being absent is the case being handled.
  printf '%s\n' '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"Blocked: jq is not on PATH, so the deny list cannot read its input. Install jq; an unreadable input is never allowed."}}'
  exit 0
fi
if ! printf '%s' "$input" | jq -e . >/dev/null 2>&1; then
  deny "Blocked: the hook could not read its input as JSON, so it cannot judge the command. Unreadable is not allowed; report the problem."
  exit 0
fi
# The command field must EXIST as a string. Absent or renamed is not "empty command"
# — it is input this hook cannot judge, and unknown never loosens the answer.
present=$(printf '%s' "$input" | jq -r 'if (.tool_input|type)=="object" and (.tool_input|has("command")) and (.tool_input.command|type)=="string" then "yes" else "no" end')
if [ "$present" != "yes" ]; then
  deny "Blocked: the hook input carries no tool_input.command string, so it cannot judge the command. Report the problem."
  exit 0
fi
cmd=$(printf '%s' "$input" | jq -r '.tool_input.command')
[ -z "$cmd" ] && exit 0
if p=$(judge "$cmd"); then
  if [ "$p" = "$SHALLOW_PATTERN" ]; then
    deny "Blocked: ${p} makes the SHARED repository shallow (.git/shallow in the common git dir) and breaks every history seam (lesson L10, docs/agent/LESSONS.md, 2026-09-26 05:59Z). Do not run it here; if the repo is already shallow (git rev-parse --is-shallow-repository prints true), git fetch --unshallow origin repairs it."
  else
    deny "Blocked: matches forbidden pattern ${p}. Report the problem instead of working around it."
  fi
  exit 0
fi
exit 0
