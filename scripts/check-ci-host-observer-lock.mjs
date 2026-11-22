// check-ci-host-observer-lock — the CI host wrapper may not decide on a brain observation it took
// while it held (or after it lost) the host reservation.
//
//   node scripts/check-ci-host-observer-lock.mjs             run the REAL wrapper against fakes
//   node scripts/check-ci-host-observer-lock.mjs --self-test prove it fails on the pre-fix wrapper and
//                                                            on three single-fault mutants
//
// WHY THIS EXISTS
// ---------------
// scripts/mac/ci-host-verification.sh shares the Mac host lock (fd 9) with the local brain. Once CI
// acquired the lock it probed the brain's status URL (`sg_brain_wants_host`) WHILE STILL HOLDING the
// reservation. Two defects followed: the probe's subshell inherited fd 9, so a probe that outlived
// the wrapper kept the host reserved; and the decision rested on an observation that a competitor
// could make stale by winning the lock afterward. The fix: release the tentative reservation BEFORE
// observing, close fd 9 in the observer, let only a FRESH acquisition after the observation authorize
// work (BRAIN_PROBE_FRESH), and discard the observation when a competitor wins after it.
//
// WHAT IS RUN. The real, unmodified wrapper and the real lock helper, in a scratch git repo (the
// wrapper reads the helper with `git show`), with a temp HOME and its own temp lock. `curl` is a
// shell fake that, at the moment of each observation, records whether fd 9 is open in it and whether
// an independent process could take the lock right then. Nothing touches the real host lock, the
// network or the brain.
//
// CASES (ported from the seven-case regression harness that found the race):
//   quiet / malformed / unavailable  the brain says "not starved" / garbage / HTTP error
//   competitor                       another chain takes the lock during the observation
//   yield                            the brain is starved on the first probe
//   disabled                         SG_CI_BRAIN_YIELD_SECONDS=0 observes nothing
// DROPPED: the harness's `slow` case (the observer lingers 0.2 s, then the lock is re-tried). It
// asserts the same property as the lock-free-at-observation check, only with a delay, and a
// time-sensitive case on a shared runner is the flaky gate the repo already refuses to keep. The
// harness's scratch-removed and reservation-free-after-teardown checks are dropped too: they test
// cleanup(), which scripts/mac/local-brain/test/ci-host-custody.test.mjs already owns.

import { spawnSync } from "node:child_process";
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { scratchGitOk } from "./lib/scratch-git.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WRAPPER_PATH = join(ROOT, "scripts/mac/ci-host-verification.sh");
const HELPER_PATH = join(ROOT, "scripts/mac/host-verification-lock.sh");
const ALL_CASES = ["quiet", "malformed", "unavailable", "competitor", "yield", "disabled"];

// The fake `curl`: record fd 9 and lock state at the instant of observation, then answer.
const CURL_FAKE = `#!/bin/bash
n=$(( $(ls "$FIX_DIR"/probe-* 2>/dev/null | wc -l) + 1 ))
: > "$FIX_DIR/probe-$n"
if { : >&9; } 2>/dev/null; then fd=open; else fd=closed; fi
( exec 9>&-; . "$FIX_HELPER"; sg_host_verify_acquire "$FIX_LOCK"; rc=$?; sg_host_verify_release; exit "$rc" )
echo "observe $n fd9=$fd lock=$?" >> "$FIX_EV"
if [ "$FIX_MODE" = competitor ] && [ "$n" = 1 ]; then
  ( exec 9>&-; . "$FIX_HELPER"; sg_host_verify_acquire "$FIX_LOCK" || exit 1
    : > "$FIX_DIR/competitor-held"
    i=0; while [ "$i" -lt 300 ]; do grep -q 'waiting for the active host chain' "$FIX_DIR/stdout" 2>/dev/null && break; sleep 0.1; i=$((i + 1)); done
    echo "competitor-release" >> "$FIX_EV"; sg_host_verify_release ) </dev/null >/dev/null 2>&1 &
  i=0; while [ ! -e "$FIX_DIR/competitor-held" ] && [ "$i" -lt 20 ]; do sleep 0.1; i=$((i + 1)); done
  if [ -e "$FIX_DIR/competitor-held" ]; then echo "competitor acquired=yes" >> "$FIX_EV"; else echo "competitor acquired=no" >> "$FIX_EV"; fi
fi
case "$FIX_MODE" in
  malformed) echo '{malformed'; exit 0;;
  unavailable) exit 22;;
  yield) if [ "$n" = 1 ]; then echo '{"coordinator":{"counts":{"queued":1},"blocked_reason":"Host resources are reserved by fixture"}}'; exit 0; fi;;
esac
echo '{"coordinator":{"counts":{"queued":0},"blocked_reason":""}}'
`;
const PAYLOAD = `( exec 9>&-; . "$FIX_HELPER"; sg_host_verify_acquire "$FIX_LOCK"; rc=$?; sg_host_verify_release; exit "$rc" )
echo "payload lock=$? probes=$(ls "$FIX_DIR"/probe-* 2>/dev/null | wc -l | tr -d ' ')" >> "$FIX_EV"
`;
const TEARDOWN = `( exec 9>&-; . "$FIX_HELPER"; sg_host_verify_acquire "$FIX_LOCK"; rc=$?; sg_host_verify_release; exit "$rc" )
echo "teardown lock=$?" >> "$FIX_EV"
`;

function scratchRepo(base) {
  const repo = join(base, "repo");
  mkdirSync(join(repo, "scripts/mac"), { recursive: true });
  copyFileSync(HELPER_PATH, join(repo, "scripts/mac/host-verification-lock.sh"));
  writeFileSync(join(repo, "scripts/mac/free-test-port.sh"), TEARDOWN);
  scratchGitOk(repo, ["init", "-q", "-b", "SignalGrid_Alpha"]);
  scratchGitOk(repo, ["add", "-A"]);
  scratchGitOk(repo, ["commit", "-q", "-m", "trusted helper fixture"]);
  return { repo, sha: scratchGitOk(repo, ["rev-parse", "HEAD"]) };
}

/** Run one case against a wrapper script; return the list of failed check names. */
function runCase(base, fixture, wrapperFile, mode) {
  const dir = mkdtempSync(join(base, `${mode}-`));
  const home = join(dir, "home"), bins = join(dir, "bin"), temp = join(dir, "tmp");
  for (const d of [home, bins, temp]) mkdirSync(d, { recursive: true });
  writeFileSync(join(bins, "curl"), CURL_FAKE);
  chmodSync(join(bins, "curl"), 0o700);
  const events = join(dir, "events");
  writeFileSync(events, "");
  const env = {
    PATH: `${bins}:${process.env.PATH}`, HOME: home, RUNNER_TEMP: temp, TMPDIR: temp,
    FIX_DIR: dir, FIX_EV: events, FIX_MODE: mode, FIX_HELPER: join(fixture.repo, "scripts/mac/host-verification-lock.sh"),
    FIX_LOCK: join(home, "Library/Caches/signalgrid/host-verification.lock"),
    SG_CI_BRAIN_URL: "fixture://status", SG_CI_BRAIN_YIELD_SECONDS: mode === "disabled" ? "0" : mode === "yield" ? "1" : "30",
  };
  const out = openSync(join(dir, "stdout"), "w"), err = openSync(join(dir, "stderr"), "w");
  let r;
  try {
    r = spawnSync("/bin/bash", ["--noprofile", "--norc", wrapperFile, fixture.sha, "20", "5"],
      { cwd: fixture.repo, env, input: PAYLOAD, stdio: ["pipe", out, err], timeout: 60000 });
  } finally { closeSync(out); closeSync(err); }
  const lines = readFileSync(events, "utf8").split("\n").filter(Boolean);
  const stdout = readFileSync(join(dir, "stdout"), "utf8");
  const failed = [];
  const check = (name, ok) => { if (!ok) failed.push(`${mode}: ${name}`); };
  const observes = lines.filter((l) => l.startsWith("observe "));
  const payload = lines.filter((l) => l.startsWith("payload "));
  const teardown = lines.filter((l) => l.startsWith("teardown "));
  check(`wrapper exits 0 (got ${r.status}${r.error ? " " + r.error.message : ""})`, r.status === 0);
  check("payload ran exactly once holding the reservation (an independent process is refused)", payload.length === 1 && /lock=75 /.test(payload[0]));
  check("teardown ran exactly once still holding the reservation", teardown.length === 1 && teardown[0] === "teardown lock=75");
  if (mode === "disabled") {
    check("disabled fairness performs no status observation", observes.length === 0);
  } else {
    check("the brain was observed", observes.length >= 1);
    check("the observer holds NO fd 9 (it must not inherit the reservation)", observes.every((l) => / fd9=closed /.test(l)));
    check("the observation was taken WITHOUT the reservation (an independent process could take the lock)", observes.every((l) => / lock=0$/.test(l)));
  }
  if (mode === "competitor") {
    check("the competitor really won the lock during the observation", lines.includes("competitor acquired=yes"));
    const rel = lines.indexOf("competitor-release"), pay = lines.findIndex((l) => l.startsWith("payload "));
    check("no work started while the competitor held the lock", rel !== -1 && pay > rel);
    check("the lost race discarded the observation and re-probed", observes.length >= 2 && payload.length === 1 && /probes=[2-9]/.test(payload[0]));
  }
  if (mode === "yield") check("a starved brain still gets the host yielded to it", /yielding the host to the queued local brain/.test(stdout));
  return failed;
}

function runAll(wrapperText, cases) {
  const base = mkdtempSync(join(tmpdir(), "ci-host-observer-lock-"));
  try {
    const fixture = scratchRepo(base);
    const file = join(base, "wrapper.sh");
    writeFileSync(file, wrapperText);
    return cases.flatMap((m) => runCase(base, fixture, file, m));
  } finally { rmSync(base, { recursive: true, force: true }); }
}

// ---- mutants: substitutions that each must occur exactly once in the real wrapper ----
const sub = (text, from, to) => {
  const parts = text.split(from);
  if (parts.length !== 2) throw new Error(`mutant anchor must occur exactly once (found ${parts.length - 1}): ${from.slice(0, 60)}`);
  return parts.join(to);
};
const FIXED_LOOP_HEAD = `    if [ "$BRAIN_PROBE_FRESH" = 0 ] && sg_brain_yield_left; then`;
const FIXED_LOOP = /    if \[ "\$BRAIN_PROBE_FRESH" = 0 \] && sg_brain_yield_left; then[\s\S]*?\n      continue\n    fi\n/;
const OLD_LOOP = `    if sg_brain_yield_left && sg_brain_wants_host; then
      sg_host_verify_release
      if [ -z "$BRAIN_YIELD_START" ]; then
        BRAIN_YIELD_START=$SECONDS
        echo 'ci-host-verification: yielding the host to the queued local brain'
      fi
      sleep 3; continue
    fi
`;
const MUTANTS = [
  { name: "the pre-fix wrapper (observe while holding the reservation, observer inherits fd 9)",
    make: (t) => { const m = sub(t, FIXED_LOOP_HEAD, FIXED_LOOP_HEAD); return m.replace(FIXED_LOOP, OLD_LOOP).replace(`    exec 9>&- # Observers never inherit a host reservation.\n`, ""); } },
  { name: "observe while still holding the reservation (release removed before the probe)",
    make: (t) => sub(t, `      sg_host_verify_release\n      if sg_brain_wants_host; then`, `      if sg_brain_wants_host; then`) },
  { name: "a competitor's win does not discard the observation (BRAIN_PROBE_FRESH not reset)",
    make: (t) => sub(t, `  BRAIN_PROBE_FRESH=0 SG_BRAIN_PROBE=""\n`, ``) },
];

function selfTest(wrapperText) {
  let bad = 0;
  const green = runAll(wrapperText, ["quiet", "competitor"]);
  if (green.length) { console.log("SELF-TEST FAIL: the real wrapper is not green:\n  " + green.join("\n  ")); bad++; }
  else console.log("self-test: real wrapper green on quiet+competitor");
  for (const m of MUTANTS) {
    const text = m.make(wrapperText);
    if (text === wrapperText) { console.log(`SELF-TEST FAIL: mutant "${m.name}" did not change the wrapper`); bad++; continue; }
    const failed = runAll(text, ["quiet", "competitor"]);
    if (failed.length === 0) { console.log(`SELF-TEST FAIL: mutant survived (check stayed green): ${m.name}`); bad++; }
    else console.log(`self-test: mutant caught (${failed.length} failed check(s)): ${m.name}\n    e.g. ${failed[0]}`);
  }
  return bad;
}

// `--wrapper=<file>` points the check at another copy of the wrapper (e.g. the pre-fix text from history).
const wrapperArg = process.argv.find((a) => a.startsWith("--wrapper="));
const wrapperText = readFileSync(wrapperArg ? wrapperArg.slice("--wrapper=".length) : WRAPPER_PATH, "utf8");
if (!existsSync(HELPER_PATH)) { console.error("host-verification-lock.sh missing"); process.exit(2); }
if (process.argv.includes("--self-test")) {
  const bad = selfTest(wrapperText);
  console.log(bad ? `FAIL: ${bad} self-test problem(s)` : "PASS: check-ci-host-observer-lock self-test (the gate can fail)");
  process.exit(bad ? 1 : 0);
}
const failed = runAll(wrapperText, ALL_CASES);
if (failed.length) { console.log("FAIL: check-ci-host-observer-lock\n  " + failed.join("\n  ")); process.exit(1); }
console.log(`PASS: check-ci-host-observer-lock (${ALL_CASES.length} cases: the observer holds no fd 9, observes without the reservation, and a lost race re-probes)`);
