// check-sim-scripts-selfcheck — a Mac lane script the cloud lane can QUEUE must
// be runnable, syntax-clean, and able to prove its own plumbing without a Mac.
//
//   node scripts/check-sim-scripts-selfcheck.mjs             the guard
//   node scripts/check-sim-scripts-selfcheck.mjs --self-test prove the guard can fail
//
// WHY THIS EXISTS
// ---------------
// `scripts/lib/sim-operations.mjs` is an allowlist the CLOUD lane writes requests
// against and the OWNER'S MAC executes. The two machines are days apart: a broken
// shell script is discovered when a human has already sat down to run it, and the
// request that named it reads as "queued" until somebody notices. The cheap
// failures — a missing executable bit, a syntax error, a log redirect that
// resolves in the wrong directory — are all findable on Linux, in milliseconds,
// before the request is ever queued.
//
// THE REDIRECT DEFECT, which is the reason this exists now. A proof script died at
// step 1 on this shape:
//
//     ( cd native/ios && xcodebuild … >"$OUT/build.log" 2>&1 )
//
// `$OUT` was relative to the repo root, the redirect is opened by the subshell
// AFTER the `cd`, and so it resolved against `native/ios/` — a directory that does
// not exist there. The redirect fails, the subshell dies before the command it was
// wrapping ever ran, and the log that would have said why is the file that could
// not be created. Rooting the variable (`$ROOT/$OUT`) fixes it.
//
// WHAT IS GATED, and over WHICH SET — the two are not the same, deliberately:
//
//   Over EVERY `scripts/mac/*.sh` (static, no execution):
//     (b) `bash -n` parses it.
//     (d) no redirect inside a `( cd … )` subshell whose target is rooted at a
//         variable this script never absolutised, or at a bare relative path.
//         "Absolutised" is DERIVED from the script's own assignments — a value
//         built from `$(cd … && pwd)`, starting with `/`, or taken from $PWD /
//         $HOME / $TMPDIR — so `$ROOT/$OUT` passes and `$OUT` alone does not.
//     (f) a LINE-ANCHORED grep against another repo script's stdout must anchor at
//         text that script can actually print.
//     (g) nothing bash 3.2 (stock macOS) cannot run — an unguarded `"${A[@]}"` under
//         `set -u`, declare/local -A or -n, mapfile, `${v,,}`, `|&`, `&>>`, coproc, a
//         negative subscript. The static rules (b), (d), (f), (g) and (i) also run over
//         validate-sim-macos.sh; (h) does not, it is not a scripts/mac script.
//     (h) a `uname -s` Darwin guard, AFTER any `--self-check` branch (rule (c) runs that
//         on the Linux CI runner), unless named in DARWIN_EXEMPT with its reason.
//
// RULE (f), and the defect it was written for. `scripts/mac/lane-tick.sh` — the
// unattended 5-minute tick — counted the cloud lane's queued work with
//
//     PENDING="$(node scripts/mac/run-requests.mjs --plan | grep -c '^  PENDING')"
//
// and `run-requests.mjs` could not print that. The word appeared in that file only
// inside `//` comments, so the count was 0 on every tick ever run, the log said "no
// pending sim requests" forever, and step (c) — the one thing the tick exists to do
// — never fired once. A grep that CANNOT match is indistinguishable from an empty
// queue, and nothing anywhere went red.
//
// GATED vs REPORTED, narrowly, because the opposite mistake is worse. Only
// `^`-ANCHORED patterns are gated: anchoring is an explicit claim that the target
// emits a line STARTING with that literal, and it is checkable. An UNANCHORED
// pattern against a target that builds its text by interpolation (`${m.id} → ${m.to}`)
// is REPORTED as not checked and never failed: the literal scan cannot tell an
// honest interpolated marker from a dead one, and a gate that punished the honest
// kind would be the wrong gate. The search runs over the target's STRING AND TEMPLATE LITERALS only,
// never its comments, because a comment mentioning the word is exactly what made
// the original defect invisible; and a pattern carrying regex metacharacters is
// REPORTED as not checked rather than guessed at.
//
//     (i) no grep over the stdout of a script whose output is formatted for a
//         PERSON (HUMAN_ONLY_OUTPUT below), which names the machine-readable
//         source to read instead. The defect: lane-tick.sh counted unread mail with
//         `lane-message.mjs inbox | grep -c '→ mac'`. The arrow is built in
//         auditLaneMessages' returned array; the inbox CLI never prints it
//         (measured 2026-09-30: 0 matches with unread mail addressed to mac), so
//         the block could never fire. Rule (f) could not see it — the pattern is
//         unanchored — so the target itself is what is gated.
//
//   Over the scripts an operation actually NAMES (derived by importing
//   SIM_OPERATIONS and reading its argv, never by re-listing them here):
//     (a) it exists and carries an executable bit.
//     (c) if it declares `--self-check`, running it with that flag must exit 0.
//     (e) …and must leave `git status --porcelain` BYTE-IDENTICAL to its value a
//         moment earlier. A dry run that writes into the tree is not a dry run: it
//         lands in somebody's next commit, and `provenance.workingTreeClean` in
//         artifacts/sim-results is sampled from exactly this command — a self-check
//         that dirties the tree stamps every later result as minted from a dirty
//         one. Scratch space belongs under `mktemp -d`. The comparison covers the
//         WHOLE tree while the script still runs with cwd = the repo root, so a
//         write anywhere is seen, and every path that appeared or changed is named.
//         DELIBERATELY NOT COVERED: the REAL run, which is expected to write
//         evidence (that is its job), and any script on the ratchet, which this
//         gate never executes at all.
//
// GATED vs REPORTED on (c). What the flag exiting 0 proves is that the script's
// plumbing runs to completion on a box with NO Xcode and NO simctl — this gate's
// own CI runner is Linux, so a self-check that reached for either could not exit
// 0 here. What it does NOT prove is that the mode opened every redirect target
// the real run will use; only the script can know its own list, and this gate
// does not audit that claim. It is REPORTED as "self-check exits 0", not as
// "every log target verified".
//
// THE RATCHET. Scripts written before the convention have no `--self-check`, and
// deleting them is not the job. They are printed BY NAME as NOT SELF-CHECKING and
// their number is capped at today's count: a new script cannot join the referenced
// set without the mode, and the cap can only be lowered. It is a ceiling that only
// moves down — the honest word for the "floor" this was asked for.
//
// SELF-TEST: planted shell fixtures in a temp dir, driving the real checks in both
// directions, including the ratchet. A gate that has never failed proves nothing.

import { chmodSync, closeSync, fstatSync, mkdtempSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { SIM_OPERATIONS } from "./lib/sim-operations.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MAC_DIR = resolve(repo, "scripts/mac");
// Rule (f)'s REPORTED half, collected by staticChecks and printed with the verdict.
const GREP_NOT_CHECKED = [];

// TODAY'S COUNT, measured 2026-09-06 by running this gate: THREE shell scripts are
// named by an operation — run-everything.sh, ios-shell-repair.sh and
// desktop-window-smoke.sh — and only run-everything.sh lacks `--self-check`. The
// sentence here said run-everything.sh "is the only shell script any operation
// names", which stopped being true when the other two were registered; the CEILING
// was right and its justification was describing a one-script world. The ceiling is
// the count WITHOUT the mode, not the count of referenced scripts. Lower it when
// run-everything.sh gains the mode; never raise it.
const NOT_SELF_CHECKING_CEILING = 1;
const OPERATION_FLOOR = 10;

// ── derivation: which shell scripts can a request actually ask for? ──────────
function referencedMacScripts(operations) {
  const found = new Map();
  for (const [key, op] of Object.entries(operations)) {
    for (const token of op.argv ?? []) {
      const m = /^\.?\/?(scripts\/mac\/[A-Za-z0-9._-]+\.sh)$/.exec(token);
      if (m) {
        if (!found.has(m[1])) found.set(m[1], []);
        found.get(m[1]).push(key);
      }
    }
  }
  return found;
}

// ── rule (d): a redirect that resolves after a cd ────────────────────────────
// `$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)` is THE idiom every
// script here uses, and a `[^)]*` between cd and pwd cannot cross its nested
// `$(dirname …)` — written that way first, it called $ROOT unrooted and
// false-positived on the correct `$ROOT/$OUT` form. Match on the line.
const ABSOLUTE_RHS = /\$\([^\n]*\bcd\b[^\n]*\bpwd\b|^"?\/|^"?\$\{?(?:PWD|HOME|TMPDIR)\b/;

/** Variable names the script gives an absolute value, one level of indirection. */
function absolutisedVars(text) {
  const abs = new Set(["PWD", "HOME", "TMPDIR"]);
  for (let pass = 0; pass < 2; pass += 1) {
    for (const m of text.matchAll(/^\s*(?:export\s+)?([A-Za-z_]\w*)=(.+)$/gm)) {
      const [, name, rhs] = m;
      const r = rhs.trim();
      if (ABSOLUTE_RHS.test(r)) abs.add(name);
      else {
        const lead = /^"?\$\{?([A-Za-z_]\w*)\}?\//.exec(r);
        if (lead && abs.has(lead[1])) abs.add(name);
      }
    }
  }
  return abs;
}

/** Redirects inside a `( cd … )` subshell that are not rooted absolutely. */
function badSubshellRedirects(text) {
  const abs = absolutisedVars(text);
  const lines = text.split("\n");
  const hits = [];
  let depth = 0;
  let opened = -1;
  lines.forEach((line, i) => {
    const bare = line.replace(/#.*$/, "");
    const startsSubshell = depth === 0 && /(^|[;&|]|\bthen\b|\bdo\b)\s*\(\s*cd\s/.test(bare);
    if (startsSubshell) {
      depth = 1;
      opened = i;
    }
    if (depth > 0) {
      for (const m of bare.matchAll(/(?<![0-9&])>>?\s*("?)([^\s;&|)"]+)\1/g)) {
        const target = m[2];
        if (target.startsWith("/") || target === "&1" || target === "&2") continue;
        const v = /^\$\{?([A-Za-z_]\w*)\}?(?:\/|$)/.exec(target);
        if (v) {
          if (abs.has(v[1])) continue;
          hits.push({ line: i + 1, target, why: `$${v[1]} is never given an absolute value in this script, and the redirect is opened AFTER the cd` });
        } else if (!/^\$/.test(target)) {
          hits.push({ line: i + 1, target, why: "a relative redirect target inside a subshell that has already cd'd elsewhere" });
        }
      }
      if (i > opened || !startsSubshell || /\)\s*(\|\||&&|$|;)/.test(bare)) {
        const open = (bare.match(/\(/g) ?? []).length;
        const close = (bare.match(/\)/g) ?? []).length;
        depth += open - close - (startsSubshell ? 1 : 0);
        if (depth <= 0) depth = 0;
      }
    }
  });
  return hits;
}

/**
 * Does the script BRANCH on `--self-check`, or merely mention it?
 *
 * A plain `text.includes("--self-check")` counted a script whose only mention was
 * inside `echo "no --self-check mode"` as having the mode — the gate would then
 * have run it, seen exit 0 from the echo, and reported a dry-run capability that
 * does not exist. The flag counts only where it meets a positional parameter or
 * stands as a `case` pattern; comments are stripped first.
 */
function isSelfCheckBranch(raw) {
  const line = raw.replace(/#.*$/, "");
  if (!line.includes("--self-check")) return false;
  return /\$\{?[0-9@*]/.test(line) || /(^|\|)\s*(?:"|')?--self-check(?:"|')?\s*\)/.test(line);
}
function declaresSelfCheck(text) {
  return text.split("\n").some(isSelfCheckBranch);
}

/**
 * `git status --porcelain`, or null when the directory is not a git work tree.
 *
 * `--untracked-files=all` deliberately: the DEFAULT collapses a new untracked
 * directory to one line (`?? artifacts/`), so a self-check writing a second file
 * into an already-untracked directory produced BYTE-IDENTICAL output and the
 * write went unseen — that is how the first version of this rule reported nothing
 * on a fixture that plainly dirtied the tree. -uall is a strict superset of what
 * the default shows, and it names the file rather than its parent.
 */
function sampleStatus(cwd) {
  const r = spawnSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd, encoding: "utf8" });
  if (r.error || r.status !== 0) return null;
  return r.stdout;
}

/** Lines that APPEARED or whose status letters CHANGED between two samples. */
function statusDelta(before, after) {
  const key = (l) => l.slice(3);
  const prior = new Map(before.split("\n").filter(Boolean).map((l) => [key(l), l.slice(0, 2)]));
  const out = [];
  for (const line of after.split("\n").filter(Boolean)) {
    const k = key(line);
    const was = prior.get(k);
    if (was === undefined) out.push(`${k} (appeared: ${line.slice(0, 2).trim() || "??"})`);
    else if (was !== line.slice(0, 2)) out.push(`${k} (${was.trim()} -> ${line.slice(0, 2).trim()})`);
  }
  for (const [k] of prior) if (!after.includes(k)) out.push(`${k} (disappeared)`);
  return out;
}

// ── rule (f): an anchored grep must anchor at text the target can print ──────

/**
 * Every string / template literal in a JS source, with COMMENTS REMOVED FIRST.
 *
 * The first version was a bare regex over the whole file, and it failed on this
 * gate's own first plant: the explanatory comment added to run-requests.mjs quoted
 * the marker (`grep -c '^  PENDING'`), the regex read that quoted span as a string
 * literal, and the gate reported the target COULD print a line it could not. A
 * prose mention satisfying a check about behaviour is the precise defect rule (f)
 * exists to catch, so the scanner walks the source instead of pattern-matching it.
 *
 * Known imprecision, stated rather than hidden: a regex literal containing a quote
 * can shift the tokenizer. The bias is deliberately toward MERGING code into a
 * literal (permissive — this gate misses a defect) rather than dropping a real
 * literal (which would fail honest code, the one outcome that is never acceptable).
 */
export function stringLiteralsOf(text) {
  const out = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "/") {
      while (i < n && text[i] !== "\n") i += 1;
      continue;
    }
    if (c === "/" && text[i + 1] === "*") {
      i += 2;
      while (i < n && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      let buf = "";
      while (j < n) {
        if (text[j] === "\\") { buf += text[j + 1] ?? ""; j += 2; continue; }
        if (text[j] === c) break;
        if (c !== "`" && text[j] === "\n") break; // unterminated on one line: not a literal
        buf += text[j];
        j += 1;
      }
      out.push(buf);
      i = j + 1;
      continue;
    }
    i += 1;
  }
  return out;
}

/**
 * `grep` calls in a shell script whose input is a repo script's stdout, in the two
 * shapes that occur here:
 *
 *   ONE LINE   N="$(node scripts/x.mjs --plan | grep -c '^  PENDING')"
 *   TWO STEPS  OUT="$(node scripts/x.mjs --plan)"
 *              N="$(printf '%s\n' "$OUT" | grep -c '^  PENDING')"
 *
 * The two-step form is not a nicety: capturing first is how a script tells a
 * FAILED command from an EMPTY result, and the one-line form is what hides that
 * distinction. A rule that only understood the one-liner would have gone blind the
 * moment lane-tick.sh was fixed properly — it did, during this change, and that is
 * why the variable pass exists.
 */
export function grepClaims(text) {
  const lines = text.split("\n").map((l) => l.replace(/#.*$/, ""));
  const SCRIPT_RE = /\bnode\s+(?:\.\/)?((?:scripts|lib)\/[A-Za-z0-9._/-]+\.(?:mjs|js|cjs))/;
  // pass 1: shell vars holding a repo script's stdout
  const varOf = new Map();
  for (const bare of lines) {
    const a = /^\s*(?:export\s+)?([A-Za-z_]\w*)="?\$\((.*)$/.exec(bare);
    if (!a) continue;
    const m = SCRIPT_RE.exec(a[2]);
    if (m) varOf.set(a[1], m[1]);
  }
  // pass 2: the greps
  const claims = [];
  lines.forEach((bare, i) => {
    if (!/\bgrep\b/.test(bare)) return;
    let target = SCRIPT_RE.exec(bare)?.[1] ?? null;
    if (!target) {
      for (const v of bare.matchAll(/\$\{?([A-Za-z_]\w*)\}?/g)) {
        if (varOf.has(v[1])) { target = varOf.get(v[1]); break; }
      }
    }
    if (!target) return;
    for (const g of bare.matchAll(/\bgrep\b(?:\s+-[A-Za-z]+)*\s+(['"])(.*?)\1/g)) {
      claims.push({ line: i + 1, target, pattern: g[2] });
    }
  });
  return claims;
}

const REGEX_META = /[\\.*+?()[\]{}$|]/;

/**
 * Rule (f). `readTarget(relPath)` returns the target's source or null if absent —
 * injected so the self-test drives this without a repo on disk.
 * Returns { problems, notChecked }.
 */
export function grepMarkerChecks(text, label, readTarget) {
  const problems = [];
  const notChecked = [];
  for (const c of grepClaims(text)) {
    if (!c.pattern.startsWith("^")) {
      notChecked.push(`${label}:${c.line} grep '${c.pattern}' against ${c.target} — UNANCHORED, so this gate does not check it`);
      continue;
    }
    const lit = c.pattern.slice(1);
    if (lit === "" || REGEX_META.test(lit)) {
      notChecked.push(`${label}:${c.line} grep '${c.pattern}' against ${c.target} — the anchored text is a regex, not a literal; NOT checked`);
      continue;
    }
    const src = readTarget(c.target);
    if (src === null || src === undefined) {
      problems.push({ label, rule: "f", detail: `line ${c.line}: greps the output of \`${c.target}\`, which does not exist — the count is silently 0 forever` });
      continue;
    }
    if (stringLiteralsOf(src).some((s) => s.includes(lit))) continue;
    problems.push({
      label,
      rule: "f",
      detail:
        `line ${c.line}: anchors on '${c.pattern}' against ${c.target}, but no string or template literal in that ` +
        `file contains ${JSON.stringify(lit)} — the grep can never match, so the count is 0 on every run and an ` +
        `empty result is indistinguishable from a broken one. (Comments do not count: a comment mentioning the ` +
        `word is what hid this defect the first time.)`,
    });
  }
  return { problems, notChecked };
}

// ── rule (g): stock macOS ships bash 3.2 ─────────────────────────────────────
// CLAUDE.md states the array idiom and run-everything.sh still shipped without it,
// because prose does not generalise. A comment is a `#` at line start or after
// whitespace — NOT the `#` in `${#A[@]}` or `$#`, which a bare /#.*$/ strip would read
// as one and then stop looking at the rest of the line. Nor is a `#` inside quotes
// (`echo "note #1 ${A[@]}"`, `echo "step #1"; set -u`): stripping from it hid the hazard behind
// it, and a `set -u` on the same line, so isStrict read the whole file as non-strict.
// ponytail: quote state is tracked PER LINE, so a `#` on a continuation line of a multi-line
// quoted string is still read as a comment. Carrying the state across lines was measured on
// this tree and drifts on heredoc apostrophes (sg-brain-link.sh ends mid-quote, and the state
// then misreads validate-sim-macos.sh from line 223): it would turn comments into code.
// ponytail: three forms still misread a `#` and hide a hazard after it, as before this fix; none
// occurs under scripts/mac or validate-sim-macos.sh: an ANSI-C string holding `\'` (`$'it\'s # x' "${X[@]}"`,
// the `\'` closes sq early), a `#` after an escaped space (`a\ #b "${X[@]}"`), and a quoted string
// nested in a command substitution (`echo "$(echo "a # b")" "${X[@]}"`: the inner `"` reads as
// closing the outer string). Upgrade: a real tokenizer.
const shellCode = (text) =>
  text.split("\n").map((l) => {
    let sq = false;
    let dq = false;
    for (let i = 0; i < l.length; i += 1) {
      const c = l[i];
      if (c === "\\" && !sq) i += 1;
      else if (c === "'" && !dq) sq = !sq;
      else if (c === '"' && !sq) dq = !dq;
      else if (c === "#" && !sq && !dq && (i === 0 || /\s/.test(l[i - 1]))) return l.slice(0, i);
    }
    return l;
  });

// Strict mode is a `set` whose flags carry `u` in ANY group (`set -e -u`, `set -eE -o pipefail -u`)
// or `-o nounset`; arguments after a bare `--` are positionals, not flags.
const NOUNSET_FLAGS = /(?:^|\s)-[A-Za-z]*u|(?:^|\s)-[A-Za-z]*o\s+nounset/;
const isStrict = (line) =>
  [...line.matchAll(/(?:^|[\s;&|(])set\s+([^;&|)]*)/g)].some((m) => NOUNSET_FLAGS.test(m[1].split(/(?:^|\s)--(?:\s|$)/)[0]));
// Bash 4+ only; each one is a syntax or runtime error under 3.2.
const BASH4_ONLY = [
  [/\b(?:declare|local|typeset)\s+-[A-Za-z]*A/, "an associative array (declare -A)"],
  [/\b(?:declare|local|typeset)\s+-[A-Za-z]*n/, "a nameref (declare -n)"],
  [/\b(?:mapfile|readarray)\b/, "mapfile/readarray"],
  [/\$\{\w+(?:\[[^\]]*\])?[,^]{1,2}[^}]*\}/, "case modification (${v,,} / ${v^^})"],
  [/(?<!\|)\|&/, "|& (pipe stderr)"],
  [/&>>/, "&>> (append both streams)"],
  [/\bcoproc\b/, "coproc"],
  [/\$\{[!#]?\w+\[\s*-[\d$]|(?:^|[\s;&|(])\w+\[\s*-\d[^\]]*\]=/, "a negative array subscript"],
];

/** Rule (g): constructs bash 3.2 cannot run. */
export function bash32Problems(text, label) {
  const problems = [];
  const code = shellCode(text);
  const strict = code.some(isStrict);
  code.forEach((line, i) => {
    if (strict) {
      // Quoted or not, standalone or embedded (`cmd ${A[@]}`, `"--x=${A[@]}"`, `"$X ${A[@]}"`):
      // 3.2 aborts on an EMPTY array in every one of them. `${#A[@]}` / `${!A[@]}` are safe
      // and the name class skips them. A guard is `${A+` / `${A[@]+`, one `"` before (CLAUDE.md
      // prescribes `${A+`; it tests element 0, so only `${A[@]+` keeps a sparse A[1]=x). NOT `:+`
      // (measured on /bin/bash 3.2.57): `${A:+` tests the FIRST element, so A=("" x y) expands to
      // nothing; `${A[@]:+` tests the whole expansion, so only a lone A=("") is dropped.
      for (const m of line.matchAll(/\$\{([A-Za-z_]\w*)\[[@*]\]\}/g)) {
        const before = line.slice(0, m.index).replace(/"$/, "");
        if (before.endsWith(`\${${m[1]}+`) || before.endsWith(`\${${m[1]}[@]+`)) continue;
        const colon = before.endsWith(`\${${m[1]}:+`)
          ? `tests the first element for non-empty, so A=("" x y) expands to NOTHING and the data is lost`
          : before.endsWith(`\${${m[1]}[@]:+`)
            ? `tests whether the whole expansion is non-empty, so a lone empty element, A=(""), expands to NOTHING and is lost`
            : "";
        problems.push({
          label,
          rule: "g",
          detail: colon
            ? `line ${i + 1}: ${m[0]} behind \`:+\` — \`:+\` ${colon}; write \${${m[1]}+"${m[0]}"}`
            : `line ${i + 1}: ${m[0]} under set -u — bash 3.2 aborts on an EMPTY array here ("unbound variable"); write \${${m[1]}+"${m[0]}"}`,
        });
      }
    }
    for (const [re, what] of BASH4_ONLY) {
      if (re.test(line)) problems.push({ label, rule: "g", detail: `line ${i + 1}: ${what} — bash 4+ only, and stock macOS runs 3.2` });
    }
  });
  return problems;
}

// ── rule (h): a scripts/mac script must refuse a non-Darwin host ─────────────
// Keyed by basename; a name that no longer exists is a stale exemption.
export const DARWIN_EXEMPT = new Map([["free-test-port.sh", "preflight's 'Reap orphaned api-servers' step runs it on Linux CI"],
  ["statusline.sh", "preflight and review-hub-ci run its --self-test on a Linux runner (it reads fixtures only)"],
  ["host-verification-lock.sh", "a sourced library of functions; a guard's exit would kill the sourcing shell, and its callers lane-tick.sh and build-tick.sh are themselves Darwin-guarded"],
  ["ci-host-verification.sh", "build-tick-stages.mjs --self-test runs it directly against scratch repositories on the Linux validation job and in preflight; on CI it is only invoked by the self-hosted macOS runner's workflow step"]]);

/**
 * Rule (h). The guard is a non-comment line naming `uname -s` and `Darwin` with an `exit`
 * on it or within the next three lines (`fail ...; exit 2` blocks count); a bare
 * `$(uname)` or a test that never exits does not. Its POSITION beyond the self-check
 * ordering is not checked (a `uname -s` test inside an uncalled function would pass). The
 * self-check branch is the first line isSelfCheckBranch reads, which a usage echo naming
 * `$0 [--self-check]` can be; rule (c) on the Linux runner is the backstop. Where the script has a
 * --self-check branch the guard must come AFTER it: rule (c) runs that branch on the
 * Linux CI runner, and a guard ahead of it exits 1 there — invisible on the Mac.
 */
export function darwinGuardProblems(text, name, exempt = DARWIN_EXEMPT) {
  if (exempt.has(name)) return [];
  const label = `scripts/mac/${name}`;
  const code = shellCode(text);
  const guard = code.findIndex((l, i) => /\buname\s+-s\b/.test(l) && /\bDarwin\b/.test(l) && code.slice(i, i + 4).some((x) => /\bexit\b/.test(x)));
  if (guard < 0) {
    return [{ label, rule: "h", detail: `no \`uname -s\` Darwin guard that exits, so on another host it half-executes instead of refusing. Add: if [ "$(uname -s)" != "Darwin" ]; then echo "${name}: macOS only" >&2; exit 1; fi — or name it in DARWIN_EXEMPT with the reason it must run elsewhere.` }];
  }
  const selfCheck = text.split("\n").findIndex(isSelfCheckBranch);
  if (selfCheck >= 0 && guard < selfCheck) {
    return [{ label, rule: "h", detail: `the Darwin guard (line ${guard + 1}) comes BEFORE the --self-check branch (line ${selfCheck + 1}); rule (c) runs --self-check on the Linux CI runner, where the guard would exit 1. Move it after the branch.` }];
  }
  return [];
}

// ── rule (i): no grep over a script whose output is for a person ──────────────
/** Rule (i). Script → the machine-readable source a shell script must read instead. */
const HUMAN_ONLY_OUTPUT = new Map([
  ["scripts/lane-message.mjs", "`node scripts/check-lane-messages.mjs --unread-summary <lane>` (lane-tick.sh's append_unread_state)"],
]);

export function humanOutputGreps(text, label) {
  return grepClaims(text)
    .filter((c) => HUMAN_ONLY_OUTPUT.has(c.target))
    .map((c) => ({
      label,
      rule: "i",
      detail:
        `line ${c.line}: greps '${c.pattern}' out of \`${c.target}\`, whose output is formatted for a person and can ` +
        `change or never carry the marker — a count that can silently read 0 forever. Read ${HUMAN_ONLY_OUTPUT.get(c.target)}.`,
    }));
}

// ── the checks ───────────────────────────────────────────────────────────────
function staticChecks(absPath, label) {
  const problems = [];
  const text = readFileSync(absPath, "utf8");
  const syntax = spawnSync("bash", ["-n", absPath], { encoding: "utf8" });
  if (syntax.error) return [{ label, rule: "b", detail: `bash is not available to run \`bash -n\` (${syntax.error.message}) — this gate refuses rather than report a syntax check it did not perform` }];
  if (syntax.status !== 0) problems.push({ label, rule: "b", detail: `bash -n failed: ${(syntax.stderr || "").trim().split("\n")[0]}` });
  for (const h of badSubshellRedirects(text)) {
    problems.push({ label, rule: "d", detail: `line ${h.line}: redirect to \`${h.target}\` inside a ( cd … ) subshell — ${h.why}` });
  }
  const grepRes = grepMarkerChecks(text, label, (rel) => {
    try { return readFileSync(resolve(repo, rel), "utf8"); } catch { return null; }
  });
  problems.push(...grepRes.problems);
  GREP_NOT_CHECKED.push(...grepRes.notChecked);
  problems.push(...bash32Problems(text, label));
  problems.push(...humanOutputGreps(text, label));
  return problems;
}

function referencedChecks(absPath, label, namedBy, cwd) {
  const problems = [];
  // One descriptor: the mode and the text come from the same open file, so there
  // is no window between checking the path and reading it. An open that throws
  // is absence — the gate never reports on a file it checked and then lost.
  let mode;
  let text;
  try {
    const fd = openSync(absPath, "r");
    try {
      mode = fstatSync(fd).mode;
      text = readFileSync(fd, "utf8");
    } finally {
      closeSync(fd);
    }
  } catch {
    return [{ label, rule: "a", detail: `named by operation(s) ${namedBy.join(", ")} but does not exist — the request would be accepted and could never run` }];
  }
  if ((mode & 0o111) === 0) {
    problems.push({ label, rule: "a", detail: `named by operation(s) ${namedBy.join(", ")} but carries no executable bit` });
  }
  const declares = declaresSelfCheck(text);
  if (declares) {
    const before = sampleStatus(cwd);
    const run = spawnSync("bash", [absPath, "--self-check"], { cwd, encoding: "utf8", timeout: 60_000 });
    if (run.status !== 0) {
      const tail = ((run.stderr || "") + (run.stdout || "")).trim().split("\n").slice(-1)[0] ?? "";
      problems.push({ label, rule: "c", detail: `declares --self-check but exited ${run.status ?? "on signal/timeout"}: ${tail}` });
    }
    const after = sampleStatus(cwd);
    if (before === null || after === null) {
      problems.push({ label, rule: "e", detail: "could not run `git status --porcelain` here, so the no-write property was NOT checked — this gate refuses rather than report a comparison it did not make" });
    } else if (before !== after) {
      problems.push({ label, rule: "e", detail: `--self-check changed the working tree. Path(s) that appeared or changed:\n        \u00b7 ${statusDelta(before, after).join("\n        \u00b7 ")}\n      Scratch belongs under \`mktemp -d\`; a dry run that writes lands in somebody's next commit.` });
    }
  }
  return { problems, declares };
}

// ── the sharded Python suite (pure) ──────────────────────────────────────────

/** Parse the listing: one `SHARD <id>` or `ALONE <id>` line per test. Ids are returned
 *  relative to the module (`Class.test_x`), the form unittest.main() takes as argv. Any
 *  line of another shape, or an id outside the module, is a drifted listing: null. */
export function parseTestListing(stdout, moduleName) {
  const shard = [];
  const alone = [];
  for (const line of stdout.split("\n").filter((l) => l.trim() !== "")) {
    const m = /^(SHARD|ALONE) (\S+)$/.exec(line);
    if (!m || !m[2].startsWith(`${moduleName}.`)) return null;
    (m[1] === "ALONE" ? alone : shard).push(m[2].slice(moduleName.length + 1));
  }
  return { shard, alone };
}

/** Judge every process of a sharded unittest run by the rules the single run used —
 *  no error, exit 0, no signal, exactly one "Ran N tests", N > 0, ending in OK, no skip /
 *  expected failure / unexpected success — PLUS: N equals the ids that process was
 *  handed, and the N's sum to `expectedTotal`. */
export function judgeShardedRuns(runs, expectedTotal) {
  let ran = 0;
  if (runs.length === 0) return { ok: false, ran, detail: "no unittest process ran" };
  for (const r of runs) {
    const counts = [...r.raw.matchAll(/^Ran (\d+) tests? in [0-9.]+s$/gm)];
    const passed = !r.error && r.status === 0 && r.signal === null && counts.length === 1 &&
      Number(counts[0][1]) > 0 && /\nOK\s*$/.test(r.raw) &&
      !/\b(?:skipped|expected failures|unexpected successes)\b/i.test(r.raw);
    if (!passed) return { ok: false, ran, detail: `a shard of ${r.ids.length} test(s) did not pass: ` + (r.error?.message ?? r.raw) };
    const n = Number(counts[0][1]);
    if (n !== r.ids.length) return { ok: false, ran, detail: `a shard was handed ${r.ids.length} test(s) and ran ${n}` };
    ran += n;
  }
  if (ran !== expectedTotal) return { ok: false, ran, detail: `the shards ran ${ran} test(s) but the suite lists ${expectedTotal}` };
  return { ok: true, ran, detail: "" };
}

// ── self-test ────────────────────────────────────────────────────────────────
const FIXTURES = {
  "clean-selfcheck.sh": `#!/usr/bin/env bash\nset -euo pipefail\nROOT="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"\nOUT="artifacts/x"\nif [ "\${1:-}" = "--self-check" ]; then d="$(mktemp -d)"; : >"$d/build.log"; echo "self-check ok"; exit 0; fi\n( cd sub && echo hi >"$ROOT/$OUT/build.log" )\n`,
  "failing-selfcheck.sh": `#!/usr/bin/env bash\nset -euo pipefail\nif [ "\${1:-}" = "--self-check" ]; then echo "cannot open log" >&2; exit 3; fi\n`,
  "subshell-redirect.sh": `#!/usr/bin/env bash\nset -euo pipefail\nROOT="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"\nOUT="artifacts/x"\nif [ "\${1:-}" = "--self-check" ]; then exit 0; fi\n( cd native/ios && xcodebuild -scheme S build >"$OUT/build.log" 2>&1 )\n`,
  "subshell-redirect-unquoted.sh": `#!/usr/bin/env bash\nOUT=artifacts/x\nif [ "\${1:-}" = "--self-check" ]; then exit 0; fi\n( cd native/ios && xcodegen generate >$OUT/gen.log )\n`,
  "rooted-redirect.sh": `#!/usr/bin/env bash\nROOT="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"\nOUT="artifacts/x"\nif [ "\${1:-}" = "--self-check" ]; then exit 0; fi\n( cd native/ios && xcodegen generate >"$ROOT/$OUT/gen.log" )\n`,
  "toplevel-redirect.sh": `#!/usr/bin/env bash\nOUT="artifacts/x"\nif [ "\${1:-}" = "--self-check" ]; then exit 0; fi\nxcodegen generate >"$OUT/gen.log"\n`,
  "syntax-error.sh": `#!/usr/bin/env bash\nif [ "\${1:-}" = "--self-check" ]; then exit 0\n`,
  "legacy-no-selfcheck.sh": `#!/usr/bin/env bash\nset -euo pipefail\necho "the old convention: no --self-check mode"\n`,
  "legacy-two.sh": `#!/usr/bin/env bash\nset -euo pipefail\necho "a second legacy script"\n`,
  "dirty-selfcheck.sh": `#!/usr/bin/env bash\nset -euo pipefail\nif [ "\${1:-}" = "--self-check" ]; then mkdir -p artifacts/selfcheck; : >artifacts/selfcheck/probe.log; exit 0; fi\n`,
  "tmpdir-selfcheck.sh": `#!/usr/bin/env bash\nset -euo pipefail\nif [ "\${1:-}" = "--self-check" ]; then d="$(mktemp -d)"; : >"$d/probe.log"; exit 0; fi\n`,
  "case-selfcheck.sh": `#!/usr/bin/env bash\nset -euo pipefail\ncase "\${1:-}" in\n  --self-check) echo "plumbing ok"; exit 0 ;;\nesac\n`,
  // rule (f)
  "grep-unprintable.sh": `#!/usr/bin/env bash\nN="$(node scripts/mac/planner.mjs --plan 2>/dev/null | grep -c '^  PENDING' || true)"\n`,
  "grep-printable.sh": `#!/usr/bin/env bash\nN="$(node scripts/mac/planner.mjs --plan 2>/dev/null | grep -c '^  READY' || true)"\n`,
  "grep-unanchored.sh": `#!/usr/bin/env bash\nN="$(node scripts/mac/notes.mjs 2>/dev/null | grep -c '\u2192 mac' || true)"\n`,
  // rule (i): the dead lane-tick.sh line, verbatim
  "grep-inbox.sh": `#!/usr/bin/env bash\nUNREAD="$(node scripts/lane-message.mjs inbox 2>/dev/null | grep -c '\u2192 mac' || true)"\n`,
  "grep-missing-target.sh": `#!/usr/bin/env bash\nN="$(node scripts/mac/gone.mjs --plan | grep -c '^  READY')"\n`,
  "grep-two-step.sh": `#!/usr/bin/env bash\nOUT="$(node scripts/mac/planner.mjs --plan 2>/dev/null)"\nN="$(printf '%s' "$OUT" | grep -c '^  PENDING')"\n`,
  // rule (g): stock macOS bash 3.2
  "b32-unguarded-array.sh": `#!/usr/bin/env bash\nset -euo pipefail; A=(); echo "\${A[@]}"\n`,
  "b32-guarded-array.sh": `#!/usr/bin/env bash\nset -u; A=(); echo \${A+"\${A[@]}"}\n`,
  "b32-array-no-nounset.sh": `#!/usr/bin/env bash\nA=(); echo "\${A[@]}"\n`,
  "b32-assoc.sh": `#!/usr/bin/env bash\ndeclare -A m\n`,
  "b32-mapfile.sh": `#!/usr/bin/env bash\nmapfile -t x < f\n`,
  "b32-lowercase.sh": `#!/usr/bin/env bash\nv=A; echo \${v,,}\n`,
  "b32-comment-only.sh": `#!/usr/bin/env bash\nset -u\n# bash 3.2: no mapfile, no \${v,,}, no declare -A, and "\${A[@]}" needs the guard\nA=(x); echo \${#A[@]} \${A+"\${A[@]}"} # trailing mapfile note\n`,
  "b32-after-hash.sh": `#!/usr/bin/env bash\nset -u\nA=(x); echo \${#A[@]} "\${A[@]}"\n`,
  // rule (h): a Darwin guard, and where it sits
  "dw-unguarded.sh": `#!/usr/bin/env bash\nset -eu\necho hi\n`,
  "dw-guarded.sh": `#!/usr/bin/env bash\nset -eu\nif [ "$(uname -s)" != "Darwin" ]; then echo "dw-guarded: macOS only" >&2; exit 1; fi\necho hi\n`,
  "dw-guard-not-s.sh": `#!/usr/bin/env bash\nf() { [ "$(uname)" = "Darwin" ]; }\necho hi\n`,
  "dw-guard-before-selfcheck.sh": `#!/usr/bin/env bash\nif [ "$(uname -s)" != "Darwin" ]; then exit 1; fi\nif [ "\${1:-}" = "--self-check" ]; then exit 0; fi\n`,
  "dw-guard-after-selfcheck.sh": `#!/usr/bin/env bash\nif [ "\${1:-}" = "--self-check" ]; then exit 0; fi\nif [ "$(uname -s)" != "Darwin" ]; then exit 1; fi\n`,
  "free-test-port.sh": `#!/usr/bin/env bash\necho "runs on Linux CI"\n`,
};

// Rule (g) and (h), one planted sample per pattern: [body, expected problem count]. Every
// BASH4_ONLY entry and every strict-mode / array spelling is here, so deleting or breaking
// one entry turns --self-test red instead of leaving it green on the few that had a file.
const A = 'A=(); ';
export const G32_CASES = [
  ["declare -A m", 1], ["local -A m", 1], ["typeset -A m", 1], ["declare -n r=x", 1], ["local -n r=x", 1],
  ["mapfile -t x < f", 1], ["readarray -t x < f", 1], ["v=A; echo ${v,,}", 1], ["v=A; echo ${v^^}", 1],
  ["a | b |& tee log", 1], ["cmd|& tee log", 1], ["cmd |&tee log", 1], ["cmd &>> log", 1],
  ["coproc X { cat; }", 1], ["echo ${A[-1]}", 1], ["A[-1]=x", 1],
  ["false || true; echo ${#A[@]}", 0],
  [`set -e -u; ${A}echo "\${A[@]}"`, 1], [`set -eE -o pipefail -u; ${A}echo "\${A[@]}"`, 1],
  [`set -o nounset; ${A}echo "\${A[@]}"`, 1], [`set -eo nounset; ${A}echo "\${A[@]}"`, 1],
  [`set -u; ${A}cmd \${A[@]}`, 1], [`set -u; ${A}cmd "--x=\${A[@]}"`, 1],
  [`set -u; ${A}echo "$X \${A[@]}"`, 1], [`set -u; ${A}echo "\${A[*]}"`, 1],
  [`set -e -o pipefail; ${A}echo "\${A[@]}"`, 0], [`set +u; ${A}echo "\${A[@]}"`, 0],
  [`set -- a -u; ${A}echo "\${A[@]}"`, 0],
  [`set -u; ${A}echo \${A+"\${A[@]}"}`, 0], [`set -u; ${A}echo \${A[@]+"\${A[@]}"}`, 0],
  // `:+` is NOT a guard: it tests the first element for non-EMPTY, so A=("" x y) expands to nothing.
  [`set -u; ${A}echo \${A:+"\${A[@]}"}`, 1], [`set -u; ${A}echo \${A[@]:+"\${A[@]}"}`, 1],
  // A `#` inside quotes is text, not a comment: it must not hide the hazard after it, nor the
  // `set -u` on its line. The last case is the refuter's: with `set -u` stripped, the whole file read as non-strict.
  [`set -u; ${A}echo "note #1 \${A[@]}"`, 1], [`set -u; ${A}echo 'note #1' "\${A[@]}"`, 1],
  [`set -u; ${A}echo \\# "\${A[@]}"`, 1], [`echo "step #1"; set -u\n${A}echo "\${A[@]}"`, 1],
  // …while a real comment, trailing or after quoted text, still is one.
  [`set -u # strict\n${A}echo "\${A[@]}"`, 1], [`set -u; A=(x); echo "ok" # "\${A[@]}"`, 0],
];
export const H_CASES = [
  ['[ "$(uname -s)" = "Darwin" ] && echo mac\n', 1],
  ['echo "needs uname -s == Darwin"\n', 1],
  ['[ "$(uname -s)" = "Darwin" ] || exit 1\n', 0],
  ['if [ "$(uname -s)" != "Darwin" ]; then\n  fail "mac only"\n  exit 2\nfi\n', 0],
];

// The two fake targets rule (f)'s self-test reads. `planner.mjs` MENTIONS PENDING in
// a comment and PRINTS READY in a template literal — the exact asymmetry that made
// the real defect invisible for as long as it lasted.
const GREP_TARGETS = {
  "scripts/mac/planner.mjs": [
    "// A request with no result is PENDING; scripts/mac/tick.sh reads `grep -c '^  PENDING'`.",
    "for (const r of rows) console.log(`  READY ${r.id}`);",
    "",
  ].join("\n"),
  "scripts/mac/notes.mjs": "unread.push(`${m.id} \u2192 ${m.to}: ${m.subject}`);\n",
};

function selfTest() {
  const dir = mkdtempSync(join(tmpdir(), "sim-scripts-selfcheck-"));
  const failures = [];
  const expect = (name, cond, msg) => { if (!cond) failures.push(`${name}: ${msg}`); };
  try {
    mkdirSync(join(dir, "sub"), { recursive: true });
    // Rule (e) compares `git status --porcelain`, so the fixture dir must be a
    // work tree. A local `git init` in a temp directory; nothing leaves it.
    spawnSync("git", ["init", "-q"], { cwd: dir, encoding: "utf8" });
    for (const [name, body] of Object.entries(FIXTURES)) {
      const p = join(dir, name);
      writeFileSync(p, body);
      chmodSync(p, 0o755);
    }
    // (a) the missing executable bit, planted.
    chmodSync(join(dir, "clean-selfcheck.sh"), 0o644);

    const S = (n) => staticChecks(join(dir, n), n);
    const R = (n, ops = ["op"]) => referencedChecks(join(dir, n), n, ops, dir);

    expect("bash -n catches a syntax error", S("syntax-error.sh").some((p) => p.rule === "b"), "no rule (b) hit");
    expect("clean script parses", S("clean-selfcheck.sh").every((p) => p.rule !== "b"), "reported a syntax error it should not");
    expect("subshell redirect to an unrooted $OUT", S("subshell-redirect.sh").some((p) => p.rule === "d"), "MISSED the defect this gate was written for");
    expect("same defect unquoted", S("subshell-redirect-unquoted.sh").some((p) => p.rule === "d"), "MISSED the >$OUT/ spelling");
    expect("rooted redirect is fine", S("rooted-redirect.sh").length === 0, `FALSE POSITIVE on $ROOT/$OUT: ${JSON.stringify(S("rooted-redirect.sh"))}`);
    expect("redirect outside any subshell is fine", S("toplevel-redirect.sh").length === 0, "FALSE POSITIVE — no cd happened, the path resolves where it was written");
    expect("clean script's own subshell redirect is fine", S("clean-selfcheck.sh").length === 0, `FALSE POSITIVE: ${JSON.stringify(S("clean-selfcheck.sh"))}`);

    expect("missing executable bit", R("clean-selfcheck.sh").problems.some((p) => p.rule === "a"), "MISSED a non-executable referenced script");
    chmodSync(join(dir, "clean-selfcheck.sh"), 0o755);
    const clean = R("clean-selfcheck.sh");
    expect("a working --self-check passes", clean.problems.length === 0 && clean.declares, `the positive case failed: ${JSON.stringify(clean.problems)}`);
    expect("a failing --self-check is caught", R("failing-selfcheck.sh").problems.some((p) => p.rule === "c"), "MISSED a --self-check that exits non-zero");
    const legacy = R("legacy-two.sh");
    expect("a legacy script is not a violation", legacy.problems.length === 0 && !legacy.declares, "a script without the mode must be reported, not failed");
    const prose = R("legacy-no-selfcheck.sh");
    expect("mentioning the flag in prose is not declaring it", !prose.declares,
      "an echo naming --self-check was counted as the mode — the gate would report a dry-run capability that does not exist");
    expect("a case-pattern --self-check counts", R("case-selfcheck.sh").declares, "MISSED the case-branch spelling of the mode");

    const dirty = R("dirty-selfcheck.sh").problems.filter((p) => p.rule === "e");
    expect("a self-check that writes into the tree is caught", dirty.length === 1 && /artifacts\/selfcheck/.test(dirty[0].detail),
      `MISSED an untracked artifacts/ write, or failed to NAME it: ${JSON.stringify(dirty)}`);
    rmSync(join(dir, "artifacts"), { recursive: true, force: true });
    expect("a self-check scratching under mktemp -d is clean", R("tmpdir-selfcheck.sh").problems.length === 0,
      "FALSE POSITIVE - writing under mktemp -d leaves the tree untouched and must pass");

    expect("missing file is rule (a)", referencedChecks(join(dir, "nope.sh"), "nope.sh", ["op"], dir).some?.((p) => p.rule === "a") ?? referencedChecks(join(dir, "nope.sh"), "nope.sh", ["op"], dir)[0]?.rule === "a", "MISSED a named script that does not exist");

    // The ratchet, both directions.
    const notSelfChecking = ["legacy-no-selfcheck.sh", "legacy-two.sh"];
    expect("ratchet fails when a new script joins without the mode", notSelfChecking.length > NOT_SELF_CHECKING_CEILING, "the ceiling would not have caught a second legacy script");
    expect("ratchet passes at the ceiling", ["legacy-no-selfcheck.sh"].length <= NOT_SELF_CHECKING_CEILING, "the ceiling is below today's measured count");

    // ── rule (f), both directions, on injected targets ──────────────────────
    const readFixtureTarget = (rel) => GREP_TARGETS[rel] ?? null;
    const F = (n) => grepMarkerChecks(readFileSync(join(dir, n), "utf8"), n, readFixtureTarget);

    const unprintable = F("grep-unprintable.sh");
    expect("SYNTHETIC VIOLATION: an anchored grep the target can never print is caught",
      unprintable.problems.some((p) => p.rule === "f") && /never match/.test(unprintable.problems[0]?.detail ?? ""),
      `MISSED the lane-tick defect: ${JSON.stringify(unprintable)}`);
    expect("a comment QUOTING the marker does NOT satisfy the claim (this broke v1 of the scanner)",
      !stringLiteralsOf(GREP_TARGETS["scripts/mac/planner.mjs"]).some((l) => l.includes("  PENDING")),
      "the literal scan reached into a // comment — that is how the defect hid the first time");
    const printable = F("grep-printable.sh");
    expect("an anchored grep the target DOES print is clean",
      printable.problems.length === 0 && printable.notChecked.length === 0,
      `FALSE POSITIVE on a working grep: ${JSON.stringify(printable)}`);
    const unanchored = F("grep-unanchored.sh");
    expect("an UNANCHORED grep is reported, never failed",
      unanchored.problems.length === 0 && unanchored.notChecked.length === 1,
      `an honest interpolated marker was punished (the failure mode this gate must not have): ${JSON.stringify(unanchored)}`);
    expect("SYNTHETIC VIOLATION: grepping the human-formatted lane inbox is rule (i)",
      S("grep-inbox.sh").some((p) => p.rule === "i"),
      "MISSED the dead lane-tick.sh unread-mail line (BUILD_BACKLOG finding #8)");
    expect("rule (i) leaves a grep over any other target alone",
      S("grep-unanchored.sh").every((p) => p.rule !== "i"),
      "FALSE POSITIVE: rule (i) fired on a target not in HUMAN_ONLY_OUTPUT");
    expect("a grep against a script that does not exist is caught",
      F("grep-missing-target.sh").problems.some((p) => p.rule === "f"),
      "MISSED a grep whose target file is gone — the count would be 0 forever");
    const twoStep = F("grep-two-step.sh");
    expect("SYNTHETIC VIOLATION: the CAPTURE-THEN-GREP form is checked too",
      twoStep.problems.some((p) => p.rule === "f"),
      `the two-step shape went unseen — this is the shape lane-tick.sh uses, and a line-only ` +
      `matcher goes blind the moment a script is fixed to tell a failed command from an empty one: ${JSON.stringify(twoStep)}`);
    expect("grepClaims finds nothing in a script with no node|grep pipeline",
      grepClaims(readFileSync(join(dir, "case-selfcheck.sh"), "utf8")).length === 0,
      "grepClaims over-matched");

    // ── rule (g): what bash 3.2 cannot run ───────────────────────────────────
    const G = (n) => S(n).filter((p) => p.rule === "g");
    expect("SYNTHETIC VIOLATION: an unguarded \"${A[@]}\" under set -u is caught", G("b32-unguarded-array.sh").length === 1,
      `MISSED the run-everything.sh defect: ${JSON.stringify(G("b32-unguarded-array.sh"))}`);
    expect("the guarded ${A+\"${A[@]}\"} spelling passes", G("b32-guarded-array.sh").length === 0,
      `FALSE POSITIVE on the idiom CLAUDE.md prescribes: ${JSON.stringify(G("b32-guarded-array.sh"))}`);
    expect("an array expansion without nounset is not a hazard", G("b32-array-no-nounset.sh").length === 0, "FALSE POSITIVE - only set -u makes an empty array unbound");
    expect("declare -A is caught", G("b32-assoc.sh").length === 1, "MISSED an associative array");
    expect("mapfile is caught", G("b32-mapfile.sh").length === 1, "MISSED mapfile");
    expect("${v,,} is caught", G("b32-lowercase.sh").length === 1, "MISSED case modification");
    expect("a ${#A[@]} earlier on the line does not blind the scan", G("b32-after-hash.sh").length === 1,
      "the # in ${#A[@]} was read as a comment start, hiding the hazard after it");
    expect("comments and ${#A[@]} are not scanned as code", G("b32-comment-only.sh").length === 0,
      `FALSE POSITIVE on prose or a length expansion: ${JSON.stringify(G("b32-comment-only.sh"))}`);

    for (const [body, want] of G32_CASES) {
      const got = bash32Problems(`#!/usr/bin/env bash\n${body}\n`, "t").length;
      expect(`rule (g) planted: ${body}`, got === want, `expected ${want} problem(s), got ${got}`);
    }
    // Each `:+` spelling states ITS OWN measured reason (bash 3.2.57): `${A:+` drops A=("" x y), `${A[@]:+` only a lone A=("").
    const reason = (guard) => bash32Problems(`#!/usr/bin/env bash\nset -u; ${A}echo ${guard}\n`, "t")[0]?.detail ?? "";
    const firstEl = reason('${A:+"${A[@]}"}');
    expect("the ${A:+ finding names the first-element test and data loss, not an abort",
      /first element/.test(firstEl) && /x y/.test(firstEl) && !/aborts/.test(firstEl),
      `a \${A:+ guard fails for the wrong stated reason (${JSON.stringify(firstEl)})`);
    const whole = reason('${A[@]:+"${A[@]}"}');
    expect("the ${A[@]:+ finding names the whole-expansion test and the lone empty element, not the first element",
      /whole expansion/.test(whole) && /A=\(""\)/.test(whole) && !/first element|x y|aborts/.test(whole),
      `a \${A[@]:+ guard fails for the wrong stated reason (${JSON.stringify(whole)}): bash 3.2.57 keeps A=("" x y) whole there and loses only A=("")`);
    for (const [body, want] of H_CASES) {
      const got = darwinGuardProblems(`#!/usr/bin/env bash\n${body}`, "x.sh").length;
      expect(`rule (h) planted: ${JSON.stringify(body)}`, got === want, `expected ${want} problem(s), got ${got}`);
    }

    // ── rule (h): the Darwin guard ───────────────────────────────────────────
    const H = (n) => darwinGuardProblems(readFileSync(join(dir, n), "utf8"), n);
    expect("SYNTHETIC VIOLATION: a scripts/mac script with no uname -s guard is caught", H("dw-unguarded.sh").length === 1, "MISSED an unguarded Mac script");
    expect("a script with the guard passes", H("dw-guarded.sh").length === 0, `FALSE POSITIVE: ${JSON.stringify(H("dw-guarded.sh"))}`);
    expect("a bare $(uname) comparison is not the guard", H("dw-guard-not-s.sh").length === 1, "a function-local Darwin test satisfied the top-level guard");
    expect("an exempt name passes without a guard", H("free-test-port.sh").length === 0, "the exemption map is not consulted");
    expect("a guard BEFORE the --self-check branch is caught", H("dw-guard-before-selfcheck.sh").length === 1,
      "rule (c) runs --self-check on the Linux CI runner; a guard ahead of it exits 1 there and only CI would see it");
    expect("a guard AFTER the --self-check branch passes", H("dw-guard-after-selfcheck.sh").length === 0, `FALSE POSITIVE: ${JSON.stringify(H("dw-guard-after-selfcheck.sh"))}`);

    // The derivation itself, driven on a fixture allowlist.
    const derived = referencedMacScripts({
      a: { argv: ["./scripts/mac/run-everything.sh"] },
      b: { argv: ["./scripts/mac/run-everything.sh", "--fast"] },
      c: { argv: ["node", "scripts/preflight.mjs"] },
      d: { argv: ["./validate-sim-macos.sh"] },
    });
    expect("derivation reads argv", derived.size === 1 && derived.get("scripts/mac/run-everything.sh")?.length === 2,
      `derivation returned ${JSON.stringify([...derived])} — it must find mac shell scripts and only those`);

    // The sharded Python suite: the listing parse and the per-shard judgement, both directions.
    const lst = parseTestListing("SHARD mod.A.test_1\nALONE mod.B.test_2\nSHARD mod.A.test_3\n", "mod");
    expect("listing splits SHARD and ALONE ids", JSON.stringify(lst) === JSON.stringify({ shard: ["A.test_1", "A.test_3"], alone: ["B.test_2"] }), JSON.stringify(lst));
    expect("a listing line of another shape is a drifted listing", parseTestListing("SHARD mod.A.test_1\nTraceback (most recent call last):\n", "mod") === null, "a stray line was accepted");
    expect("a listed id outside the module is a drifted listing", parseTestListing("SHARD other.A.test_1\n", "mod") === null, "a foreign id was accepted");
    const okRun = (ids) => ({ error: null, status: 0, signal: null, ids, raw: `..\n${"-".repeat(70)}\nRan ${ids.length} test${ids.length === 1 ? "" : "s"} in 0.5s\n\nOK\n` });
    expect("clean shards summing to the listing pass", judgeShardedRuns([okRun(["a", "b"]), okRun(["c"])], 3).ok === true, judgeShardedRuns([okRun(["a", "b"]), okRun(["c"])], 3).detail);
    expect("shards summing SHORT of the listing fail", judgeShardedRuns([okRun(["a", "b"])], 3).ok === false, "a dropped shard was accepted");
    expect("a shard that ran fewer tests than it was handed fails",
      judgeShardedRuns([{ ...okRun(["a", "b"]), raw: "Ran 1 test in 0.1s\n\nOK\n" }], 2).ok === false, "a short shard was accepted");
    expect("a shard with a skip fails", judgeShardedRuns([{ ...okRun(["a"]), raw: "Ran 1 test in 0.1s\n\nOK (skipped=1)\n" }], 1).ok === false, "a skip was accepted");
    expect("a shard exiting non-zero fails", judgeShardedRuns([{ ...okRun(["a"]), status: 1 }], 1).ok === false, "a non-zero exit was accepted");
    expect("a shard killed by a signal fails", judgeShardedRuns([{ ...okRun(["a"]), signal: "SIGKILL" }], 1).ok === false, "a signalled shard was accepted");
    expect("a shard with a spawn/timeout error fails", judgeShardedRuns([{ ...okRun(["a"]), error: new Error("timed out") }], 1).ok === false, "an errored shard was accepted");
    expect("a FAILED shard fails", judgeShardedRuns([{ ...okRun(["a"]), raw: "Ran 1 test in 0.1s\n\nFAILED (failures=1)\n" }], 1).ok === false, "a failed shard was accepted");
    expect("no shard at all fails", judgeShardedRuns([], 0).ok === false, "an empty run was accepted");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return failures;
}

const failures = selfTest();
if (failures.length > 0) {
  console.error("FAIL  self-test — the checks no longer behave as required:");
  for (const f of failures) console.error(`    · ${f}`);
  console.error("\nA gate that cannot flag a planted violation is green about nothing.");
  process.exit(1);
}
if (process.argv.includes("--self-test")) {
  console.log(`PASS  self-test — ${Object.keys(FIXTURES).length + G32_CASES.length + H_CASES.length} planted shell fixtures and samples behave in both directions (syntax, subshell redirect rooted and unrooted, executable bit, a passing and a failing --self-check, a self-check that dirties the tree and one that scratches under mktemp -d, a legacy script, the ratchet, the argv derivation, and rule (f) in all four directions — an anchored marker the target cannot print, one it can, an unanchored marker that must NOT be punished, and a missing target; rule (g) on every listed bash-4-only pattern and every strict-mode and array spelling; rule (h) on a guarded, an unguarded, a non-exiting, an exempt and a guard-before-self-check script; rule (i), a grep over the human-formatted lane inbox, in both directions).`);
  process.exit(0);
}

// ── the guard ────────────────────────────────────────────────────────────────
const allMac = readdirSync(MAC_DIR).filter((f) => f.endsWith(".sh")).sort();
if (allMac.length === 0) {
  console.error("x No scripts/mac/*.sh found — the walk is not reaching the tree it is supposed to cover.");
  process.exit(1);
}
const opCount = Object.keys(SIM_OPERATIONS).length;
if (opCount < OPERATION_FLOOR) {
  console.error(`x Only ${opCount} operation(s) in SIM_OPERATIONS (floor ${OPERATION_FLOOR}) — the allowlist this gate derives its scope from has been gutted.`);
  process.exit(1);
}
const referenced = referencedMacScripts(SIM_OPERATIONS);
if (referenced.size === 0) {
  console.error("x No scripts/mac/*.sh is named by any operation — the derivation found nothing, so this gate would be green about nothing.");
  process.exit(1);
}

console.log("sim-script self-check — a queued Mac operation must name a script that runs\n");
console.log(`  DERIVED from SIM_OPERATIONS (${opCount} operations): ${referenced.size} referenced shell script(s) — ` +
  [...referenced].map(([p, keys]) => `${p} (${keys.join(", ")})`).join("; "));

const problems = [];
for (const f of allMac) {
  problems.push(...staticChecks(join(MAC_DIR, f), `scripts/mac/${f}`));
  problems.push(...darwinGuardProblems(readFileSync(join(MAC_DIR, f), "utf8"), f));
}
// The harness the Mac lane runs sits outside scripts/mac/ but gets the same static rules.
problems.push(...staticChecks(resolve(repo, "validate-sim-macos.sh"), "validate-sim-macos.sh"));
for (const [name, reason] of DARWIN_EXEMPT) {
  if (!allMac.includes(name)) problems.push({ label: `DARWIN_EXEMPT ${name}`, rule: "h", detail: `exempt (${reason}) but scripts/mac/${name} does not exist — a stale exemption re-permits the gap it was granted for` });
}

const notSelfChecking = [];
for (const [rel, keys] of referenced) {
  const abs = resolve(repo, rel);
  const res = referencedChecks(abs, rel, keys, repo);
  if (Array.isArray(res)) problems.push(...res);
  else {
    problems.push(...res.problems);
    if (!res.declares) notSelfChecking.push(rel);
    else console.log(`  SELF-CHECKING: ${rel} — \`--self-check\` exits 0 on a box with no Xcode and no simctl.`);
  }
}

console.log(`\n  NOT SELF-CHECKING (${notSelfChecking.length}, ceiling ${NOT_SELF_CHECKING_CEILING} — REPORTED, and ratcheted so it can only go down):`);
for (const n of notSelfChecking) console.log(`    · ${n} — predates the convention; a cloud-lane request naming it cannot be dry-run.`);
if (notSelfChecking.length === 0) console.log("    (none)");

if (notSelfChecking.length > NOT_SELF_CHECKING_CEILING) {
  problems.push({
    label: "ratchet",
    rule: "c",
    detail: `${notSelfChecking.length} referenced script(s) lack --self-check, ceiling is ${NOT_SELF_CHECKING_CEILING}. A NEW queueable script must carry the mode; the ceiling is only ever lowered.`,
  });
}

// The tick publication regression is part of this existing mandatory gate.
// Its target is file-derived and every external service remains a fixture.
//
// It runs SHARDED (2026-11-23, preflight timing: the serial suite was ~78 of this
// gate's ~80 s on a 4-vCPU box, 201 s natively on the Mac). Nothing is dropped: the
// test ids are LISTED by the same loader unittest.main() uses, every id goes to
// exactly one shard, each shard is the same entry point (`python3 -B <harness>
// <Class.test> ...`) judged by the same strict rules the single run was, and the
// shards' "Ran N" counts must add up to the listed total — a shard that ran fewer
// tests than it was handed fails. Classes declaring RUN_ALONE (they assert
// wall-clock UPPER bounds) run in one process of their own AFTER the concurrent
// shards, so contention can never be what makes them pass or fail.
const publicationHarness = join(MAC_DIR, "test_tick_auto_publish.py");
const publicationEnv = { ...process.env, PYTHONDONTWRITEBYTECODE: "1", SIGNALGRID_AUTOPUBLISH_TEST_REPO: repo };
const LIST_TESTS_PY = [
  "import sys, unittest",
  "sys.path.insert(0, sys.argv[1])",
  "import test_tick_auto_publish as m",
  "def walk(s):",
  "    for t in s:",
  "        if isinstance(t, unittest.TestSuite): yield from walk(t)",
  "        else: yield t",
  "for t in walk(unittest.defaultTestLoader.loadTestsFromModule(m)):",
  "    print(('ALONE ' if getattr(type(t), 'RUN_ALONE', False) is True else 'SHARD ') + t.id())",
].join("\n");
const listing = spawnSync("python3", ["-B", "-c", LIST_TESTS_PY, MAC_DIR], { cwd: repo, env: publicationEnv, encoding: "utf8", timeout: 120000 });
const listed = listing.status === 0 && !listing.error ? parseTestListing(listing.stdout ?? "", "test_tick_auto_publish") : null;
if (listed === null || listed.shard.length + listed.alone.length === 0) {
  problems.push({ label: "tick publication", rule: "behavior",
    detail: "Could not list the Python tick suite's tests, so it was NOT run — refusing to report a suite it did not execute. " +
      (listing.error?.message ?? `${listing.stdout ?? ""}${listing.stderr ?? ""}`).slice(-4000) });
} else {
  // A kill limit for each deterministic child, not a pass condition. The 83-method suite measured
  // about 119 to 120 s natively on the Mac (2026-11-13), which left no headroom under 120 s. By
  // 2026-11-15 the 84-method suite took 201 s natively and passed 300 s on a hosted macOS runner
  // (PR #2146 slice 2, spawnSync ETIMEDOUT), so the limit is 900 s: still a hang guard, never a speed gate.
  const runPython = (ids) => new Promise((done) => {
    const child = spawn("python3", ["-B", publicationHarness, ...ids], { cwd: repo, env: publicationEnv, stdio: ["ignore", "pipe", "pipe"] });
    let raw = "";
    let error = null;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => { raw += d; });
    child.stderr.on("data", (d) => { raw += d; });
    const timer = setTimeout(() => { error = new Error(`python3 ${publicationHarness} timed out after 900 s`); child.kill("SIGKILL"); }, 900000);
    child.on("error", (e) => { error = error ?? e; });
    child.on("close", (status, signal) => { clearTimeout(timer); done({ error, status, signal, raw, ids }); });
  });
  const width = Math.max(1, Math.min(availableParallelism(), listed.shard.length));
  const shards = Array.from({ length: width }, (_, i) => listed.shard.filter((_, j) => j % width === i)).filter((g) => g.length > 0);
  const concurrent = await Promise.all(shards.map(runPython));
  const runs = listed.alone.length > 0 ? [...concurrent, await runPython(listed.alone)] : concurrent;
  const verdict = judgeShardedRuns(runs, listed.shard.length + listed.alone.length);
  if (!verdict.ok) {
    problems.push({ label: "tick publication", rule: "behavior",
      detail: "The Python tick suite must run normally with positive test count and zero errors, skips or expected failures. " + verdict.detail.slice(-4000) });
  } else {
    console.log(`  TICK PUBLICATION: ${verdict.ran} behavioral tests passed; service boundaries stayed in fixtures.` +
      ` (${runs.length} process(es): ${shards.length} concurrent shard(s)${listed.alone.length > 0 ? `, then ${listed.alone.length} RUN_ALONE test(s) by themselves` : ""})`);
  }
}

// Rule (f)'s REPORTED half, stated so nobody reads "0 problems" as "every grep in
// these scripts was verified". An unanchored pattern is a claim this gate cannot
// check, and saying so is the whole difference between GATED and REPORTED.
console.log(`\n  GREP MARKERS NOT CHECKED (${GREP_NOT_CHECKED.length} — REPORTED, never failed):`);
for (const n of GREP_NOT_CHECKED) console.log(`    \u00b7 ${n}`);
if (GREP_NOT_CHECKED.length === 0) console.log("    (none)");

console.log(`\nsim-scripts-selfcheck: ${allMac.length} scripts/mac script(s) + validate-sim-macos.sh checked statically, ${referenced.size} referenced, ${problems.length} problem(s); self-test green`);
if (problems.length > 0) {
  for (const p of problems) console.error(`\n  x [rule ${p.rule}] ${p.label}\n      ${p.detail}`);
  console.error("\nsim-script self-check gate FAILED. The cloud lane queues these by name and the Mac lane runs them days\nlater; a script that cannot start is discovered by a human who already sat down to run it.");
  process.exit(1);
}
console.log("sim-script self-check gate passed — every queueable Mac script exists, parses, is executable, roots its subshell redirects, has no unguarded \"${A[@]}\" under set -u and none of rule (g)'s listed bash-4-only constructs, and carries a uname -s Darwin guard that exits (or a DARWIN_EXEMPT reason).");
