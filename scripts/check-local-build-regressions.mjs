// check-local-build-regressions.mjs — ONE reviewed, shared regression runner for build candidates.
//
//   node scripts/check-local-build-regressions.mjs --target <path> --sha256 <64hex> --cases <N>
//   node scripts/check-local-build-regressions.mjs --changed [--base <rev>] [--head <rev>] [--base-optional]
//   node scripts/check-local-build-regressions.mjs --suite <dir under scripts/ or lib/>
//   node scripts/check-local-build-regressions.mjs --self-test
//
// WHY: a publication candidate used to carry its own newly generated runner, CI rows and journal
// entries. This file is the runner, reviewed once; a candidate now carries only its source and test.
//
// WHAT IT MEASURES (GATED):
//   * FROZEN mode: the named test file is regular, inside the allowlist, free of symlinks on every
//     path component, byte-identical (SHA-256) before and after the run, exits 0 under plain
//     `node --test --test-reporter=tap`, and its TAP summary says tests === pass === N, with
//     fail/cancelled/skipped/todo all 0, every counter present exactly once, no `not ok` line.
//   * CHANGED mode: every ADDED/MODIFIED/RENAMED-to/TYPE-CHANGED allowlisted test file between base
//     and head passes the same way with no expected count (tests > 0 instead). Deleted files are
//     reported, never executed.
// WHAT IT DOES NOT MEASURE (said plainly, per DR-015):
//   * An empty diff is NOT proof that any specific build's regression ran: it only says no
//     allowlisted test file changed in that range. Frozen mode is the only proof for one build.
//   * Discovery records carry the ACTUAL path, hash and count found now. They are not an attestation
//     of any original build, and none is fabricated.
//   * Test quality is not judged; a test that asserts nothing but passes, passes.
//
// ALLOWLIST (explicit, derived from where Node tests live in this repo; .ts is excluded because
// plain `node --test` cannot run it, and artifacts/** tests are excluded because they need a built
// server or a fixture runner of their own):
//   scripts/**/<name>.test.{mjs,cjs,js}      lib/**/<name>.test.{mjs,cjs,js}
// Every path segment must match [A-Za-z0-9_][A-Za-z0-9._-]* (no dot-leading segment, so no `..`, no
// glob metacharacter, no leading `-`), the path is relative, and no `node_modules` segment is allowed.
//
// EXIT: 0 pass; 1 a regression/contract failure (one-line reason on stderr); 2 usage/refusal.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync, constants as fsConstants, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync,
  readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync, writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainModule } from "./lib/is-main.mjs";
import { SCRATCH_GIT_SCRUB, scratchGit } from "./lib/scratch-git.mjs";

export const DEFAULT_TIMEOUT_MS = 120_000;
export const MAX_TIMEOUT_MS = 600_000;
export const DEFAULT_MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
export const MAX_MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
export const DEFAULT_MIN_ALLOWLISTED = 5;
// Bounds for every blocking call that is not a supervised target run (2026-11-24). Source-backed, not new
// numbers: one git probe gets the 60 s scripts/lib/scratch-git.mjs already gives every scratch git call,
// and the WHOLE self-test must fit inside one target's default budget (measured 18.5 s for 101 cases).
export const GIT_PROBE_TIMEOUT_MS = 60_000;
export const SELF_TEST_BUDGET_MS = DEFAULT_TIMEOUT_MS;
const CASE_LABEL_MAX = 160;
const SELF_TEST_MIN_CASES = 40;
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const SEG = "[A-Za-z0-9_][A-Za-z0-9._-]*";
const ALLOW_RE = new RegExp(`^(?:scripts|lib)/(?:${SEG}/)*${SEG}\\.test\\.(?:mjs|cjs|js)$`);

/** @returns {string|null} null when allowed, else the reason it is not. */
export function allowlistRefusal(rel) {
  if (typeof rel !== "string" || rel.length === 0) return "path is empty or not a string";
  if (rel.includes("\0")) return "path contains a NUL byte";
  if (rel.startsWith("/") || /^[A-Za-z]:/.test(rel) || rel.includes("\\")) return "path must be relative with forward slashes";
  if (rel.split("/").some((s) => s === ".." || s === "." || s === "")) return "path contains an empty, '.' or '..' segment";
  if (rel.split("/").includes("node_modules")) return "path passes through node_modules";
  if (!ALLOW_RE.test(rel)) return "path is outside the allowlist (scripts/** or lib/** files named *.test.mjs|cjs|js)";
  return null;
}

const sha256Hex = (buf) => createHash("sha256").update(buf).digest("hex");

/** Refuse a symlink at ANY component, and require a regular file at the end. */
function componentRefusal(root, rel) {
  let cur = root;
  const parts = rel.split("/");
  for (let i = 0; i < parts.length; i++) {
    cur = join(cur, parts[i]);
    let st;
    try { st = lstatSync(cur); } catch (e) { return `cannot stat ${parts.slice(0, i + 1).join("/")}: ${e.code ?? e.message}`; }
    if (st.isSymbolicLink()) return `symlink at path component ${parts.slice(0, i + 1).join("/")}`;
    if (i < parts.length - 1 && !st.isDirectory()) return `path component ${parts.slice(0, i + 1).join("/")} is not a directory`;
    if (i === parts.length - 1 && !st.isFile()) return "target is not a regular file";
  }
  return null;
}

/** Read the file without following a final symlink; returns {sha} or {refusal}. */
function hashTarget(root, rel) {
  const abs = join(root, rel);
  let fd;
  try {
    // O_NONBLOCK: a path swapped for a FIFO after the component check must not block this open.
    fd = openSync(abs, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK);
    if (!fstatSync(fd).isFile()) return { refusal: "target is not a regular file" };
    return { sha: sha256Hex(readFileSync(fd)) };
  } catch (e) {
    return { refusal: `cannot read target: ${e.code ?? e.message}` };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

const COUNTERS = ["tests", "suites", "pass", "fail", "cancelled", "skipped", "todo"];
const REQUIRED = ["tests", "pass", "fail", "cancelled", "skipped", "todo"];

/** Parse TAP text. Every required counter must appear exactly once; fail-closed on anything odd. */
export function parseTap(text) {
  const seen = Object.fromEntries(COUNTERS.map((c) => [c, []]));
  let okLines = 0;
  let allOk = 0;
  let notOk = 0;
  const okNames = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^# (tests|suites|pass|fail|cancelled|skipped|todo) (\d+)$/.exec(line);
    if (m) seen[m[1]].push(Number(m[2]));
    const ok = /^ok \d+(?: - (.*))?$/.exec(line);
    if (ok) { okLines++; okNames.push(ok[1] ?? ""); }
    // Nested subtests and suite members are indented; Node counts them in # tests / # suites.
    if (/^\s*ok \d+\b/.test(line)) allOk++;
    if (/^\s*not ok\b/.test(line)) notOk++;
  }
  const counters = {};
  for (const c of COUNTERS) {
    if (seen[c].length > 1) return { reason: `duplicate '# ${c}' counter (${seen[c].length} lines)` };
    if (seen[c].length === 1) counters[c] = seen[c][0];
    else if (REQUIRED.includes(c)) return { reason: `missing '# ${c}' counter` };
  }
  for (const c of Object.keys(counters)) {
    if (!Number.isSafeInteger(counters[c])) return { reason: `counter '${c}' is not a safe integer` };
  }
  return { counters, okLines, allOk, notOk, okNames };
}

/** At most this many failed case ordinals are named in one reason; the rest are counted (#316). */
export const MAX_TAP_FAILED_CASES = 5;

/**
 * Pure (#316): the top-level `not ok` ordinals of a failed run's TAP, each with the source line of its
 * `location:` when that location is the admitted target itself (`targetPath`, absolute), else null.
 * Numbers only: no case name, message, value, stack or other path is ever returned. Returns null when
 * the TAP is absent or malformed (no single `1..N` plan, an ordinal outside 1..N or repeated, or no
 * top-level `not ok` line), so the caller keeps its old diagnostic. Nested (indented) results are not
 * counted; their failure already fails the top-level case that holds them.
 */
export function failedTapCases(text, targetPath) {
  const lines = String(text ?? "").split(/\r?\n/);
  const plans = lines.map((l) => /^1\.\.(\d+)$/.exec(l)).filter(Boolean);
  if (plans.length !== 1) return null;
  const planned = Number(plans[0][1]);
  if (!Number.isSafeInteger(planned) || planned < 1) return null;
  const cases = [];
  const seen = new Set();
  let current = null;
  for (const line of lines) {
    const top = /^(not ok|ok) (\d+)\b/.exec(line);
    if (top) {
      current = null;
      if (top[1] === "not ok") {
        const ordinal = Number(top[2]);
        if (!Number.isSafeInteger(ordinal) || ordinal < 1 || ordinal > planned || seen.has(ordinal)) return null;
        seen.add(ordinal);
        current = { ordinal, line: null };
        cases.push(current);
      }
      continue;
    }
    if (current === null || current.line !== null) continue;
    if (line !== "" && !line.startsWith(" ")) { current = null; continue; }
    const loc = /^ {2}location: '(.*):(\d+):(\d+)'$/.exec(line);
    if (loc && typeof targetPath === "string" && loc[1] === targetPath) {
      const n = Number(loc[2]);
      if (Number.isSafeInteger(n) && n >= 1) current.line = n;
    }
  }
  if (cases.length === 0) return null;
  return { total: cases.length, cases: cases.slice(0, MAX_TAP_FAILED_CASES) };
}

/** The bounded, numeric-only suffix for a failed run's reason, or "" when the TAP gives nothing usable. */
export function tapFailureSuffix(failed) {
  if (!failed || !Array.isArray(failed.cases) || failed.cases.length === 0) return "";
  const named = failed.cases.map((c) => (c.line === null ? `case ${c.ordinal}` : `case ${c.ordinal} (line ${c.line})`));
  const more = failed.total > failed.cases.length ? `, +${failed.total - failed.cases.length} more` : "";
  return `; reported TAP diagnostics: failed ${named.join(", ")}${more}`;
}

/** Validate parsed TAP. expectedCases === undefined means discovery mode (tests > 0). */
function judge(parsed, expectedCases, rel) {
  if (parsed.reason) return parsed.reason;
  const { counters: c, okLines, allOk, notOk } = parsed;
  if (notOk > 0) return `${notOk} 'not ok' line(s) in TAP output`;
  if (c.tests < 1) return "empty run: 0 tests executed";
  // Node reports a file that registers no test() as ONE passing test named after the file itself.
  if (rel !== undefined && parsed.okNames.some((n) => n === rel || n.endsWith(`/${rel}`))) return "file registered no test cases (node reports the file itself as the single 'test')";
  if (c.tests !== c.pass) return `tests (${c.tests}) !== pass (${c.pass})`;
  for (const k of ["fail", "cancelled", "skipped", "todo"]) if (c[k] !== 0) return `${k} counter is ${c[k]}, must be 0`;
  if (expectedCases !== undefined && c.tests !== expectedCases) return `case count ${c.tests} !== expected ${expectedCases}`;
  if (okLines < 1) return "no top-level 'ok' line in TAP output";
  // Every passing test and every passing suite prints one ok line at its own depth.
  const expectedOk = c.tests + (c.suites ?? 0);
  if (allOk !== expectedOk) return `ok lines at all depths (${allOk}) !== tests + suites (${expectedOk})`;
  return null;
}

/**
 * State of an owned process group: "empty" | "alive" | "unknown:<why>". Shared verbatim by the
 * supervisor (injected as source) and by runTarget's outer check, so both read a group the same way.
 * Linux: kill(-pgid, 0) also succeeds for a group holding only zombies, and a container PID 1 that
 * never reaps leaves them forever (Codex P2 on #2326, reproduced as PID 1 of a new PID namespace:
 * 67/72). Zombies run nothing, so only members not in state Z/X count as alive. A group that answers
 * kill but shows no member in /proc needs a fresh ESRCH; otherwise it stays alive/unknown.
 */
export function groupState(pgid, fs, platform) {
  if (!(Number.isSafeInteger(pgid) && pgid > 1)) return "unknown:no-group-id";
  try { process.kill(-pgid, 0); } catch (e) { return e && e.code === "ESRCH" ? "empty" : "unknown:" + (e && e.code); }
  if (platform !== "linux") return "alive";
  let names;
  try { names = fs.readdirSync("/proc"); } catch { return "unknown:proc-unreadable"; }
  let live = 0;
  let seen = 0;
  let unreadable = null;
  for (const n of names) {
    if (!/^[0-9]+$/.test(n)) continue;
    let st;
    try { st = fs.readFileSync("/proc/" + n + "/stat", "utf8"); }
    catch (e) {
      // A process that exited between readdir and read is gone (ENOENT/ESRCH). Any other failure
      // (EACCES, EIO, ...) leaves that entry's group and liveness unknown, so "empty" is unprovable.
      const code = e && e.code;
      if (code === "ENOENT" || code === "ESRCH") continue;
      unreadable = unreadable || String(code || "error");
      continue;
    }
    const rest = st.slice(st.lastIndexOf(")") + 2).split(" ");
    if (Number(rest[2]) !== pgid) continue;
    seen++;
    if (rest[0] !== "Z" && rest[0] !== "X") live++;
  }
  if (live > 0) return "alive";
  if (unreadable) return "unknown:proc-stat-" + unreadable;
  if (seen === 0) {
    // The final member may be reaped after the first probe but before /proc.
    // A fresh ESRCH proves quiet; an empty scan alone still proves nothing.
    try { process.kill(-pgid, 0); }
    catch (e) { return e && e.code === "ESRCH" ? "empty" : "unknown:" + (e && e.code); }
    return "alive";
  }
  return "empty";
}

const SUPERVISOR_GRACE_MS = 10_000;
// Exit codes the supervisor owns. `node --test` itself exits 0 or 1.
const SUP_EXIT = { timeout: 124, overflow: 125, signal: 126, spawn: 127, survivor: 128, unverified: 129 };
// Runs as `node -e`: argv = [timeoutMs, maxBytes, rel, ...cmd]. Stdout is forwarded byte for byte (it is the TAP).
// With no cmd it runs `node --test --test-reporter=tap rel` (every target run). The self-test passes a cmd
// to run its nested CLI probes under the same owned group, timeout, output cap and cleanup.
// The target runs in a process group the supervisor owns (pgid = the coordinator's pid). On EVERY exit
// path the supervisor proves that group is empty with kill(-pgid, 0) === ESRCH:
//   - after a normal finish, any member still alive is a SURVIVOR: it is killed, and the run FAILS
//     (a passing test that leaves a process behind is not a clean pass, and nothing is hidden);
//   - after a timeout or an output overflow, the whole group is SIGKILLed and must reach empty;
//   - a probe that answers anything but ESRCH/alive (EPERM, no group support) is UNVERIFIED and fails.
// Only the group it created is ever signalled, and never pid 0 (its own group). A descendant that
// leaves the group on purpose (setsid / detached) is outside what a group probe can see; that limit
// is stated here, not papered over.
const SUPERVISOR_SRC = `
"use strict";
const { spawn } = require("node:child_process");
const [t, m, rel, ...cmd] = process.argv.slice(1);
const timeoutMs = Number(t), maxBytes = Number(m);
const QUIESCE_MS = 3000;
const say = (tag, detail) => process.stderr.write("SG_LBR_" + tag + (detail ? " " + detail : "") + "\\n");
if (process.platform === "win32") { say("UNVERIFIED", "no process-group probe on win32"); process.exit(129); }
let bytes = 0, verdict = null;
// Optional ownership ledger (self-test nesting only). INTENT is written before the spawn and GROUP after it,
// both synchronously, so a supervisor killed between them leaves an intent with no group, which the reader
// treats as UNKNOWN ownership, never as clean. An intent that cannot be written refuses the spawn; a group
// line that cannot be written kills the group it just made and fails.
const LEDGER = process.env.SG_LBR_GROUP_LEDGER;
const ledger = (line) => require("node:fs").appendFileSync(LEDGER, line + "\\n");
if (LEDGER) { try { ledger("intent " + process.pid); } catch (e) { say("UNVERIFIED", "ownership ledger unwritable before spawn (" + (e && e.code) + "); nothing started"); process.exit(129); } }
const child = spawn(process.execPath, cmd.length ? cmd : ["--test", "--test-reporter=tap", rel], {
  detached: true, stdio: ["ignore", "pipe", "pipe"], env: process.env,
});
const pgid = child.pid;
// First stderr line, written synchronously before any test output can be forwarded: the outer runner
// reads only a PGID line at offset 0, so a test cannot forge the group it will clean.
if (pgid > 0) require("node:fs").writeSync(2, "SG_LBR_PGID " + pgid + "\\n");
let ledgerFailed = null;
if (LEDGER) {
  try { ledger(pgid > 0 ? "group " + pgid + " " + process.pid : "nogroup " + process.pid); }
  catch (e) { ledgerFailed = "ownership ledger unwritable after spawn (" + (e && e.code) + ")"; }
}
${groupState.toString()}
const probe = () => groupState(pgid, require("node:fs"), process.platform);
const killGroup = () => { if (pgid > 0) { try { process.kill(-pgid, "SIGKILL"); } catch {} } };
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const quiesce = () => {
  for (let waited = 0; ; waited += 25) {
    const s = probe();
    if (s !== "alive") return s;
    if (waited >= QUIESCE_MS) return "alive";
    killGroup();
    sleep(25);
  }
};
if (ledgerFailed) {
  killGroup();
  const s = quiesce();
  say("UNVERIFIED", ledgerFailed + "; group " + pgid + " killed and is " + s);
  process.exit(129);
}
const fwd = (out) => (d) => {
  if (verdict) return;
  bytes += d.length;
  if (bytes > maxBytes) { verdict = 125; killGroup(); return; }
  out.write(d);
};
child.stdout.on("data", fwd(process.stdout));
child.stderr.on("data", fwd(process.stderr));
const timer = setTimeout(() => { if (!verdict) verdict = 124; killGroup(); }, timeoutMs);
child.on("error", (e) => { verdict = verdict || 127; say("SPAWN", e && e.code); killGroup(); });
// The target group is detached, so a TERM/INT/HUP sent to the caller's group no longer reaches it. The
// supervisor does receive it: close the owned group first, then die by the same signal (default action).
for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.once(sig, () => { killGroup(); quiesce(); process.kill(process.pid, sig); });
child.on("close", (code, sig) => {
  clearTimeout(timer);
  let s = probe();
  if (s === "alive") {
    if (!verdict) { verdict = 128; say("SURVIVOR", "process group " + pgid + " still had members after the test finished; killed"); }
    s = quiesce();
  }
  if (s !== "empty") { say("UNVERIFIED", "process group " + pgid + " is " + s + " after cleanup"); process.exit(129); }
  if (verdict) process.exit(verdict);
  if (sig) { say("SIGNAL", sig); process.exit(126); }
  process.exit(code === null ? 1 : code);
});
`;

/** After ANY supervisor exit, its owned group must be empty. Returns null when it is, else the reason.
 *  If the supervisor died (backstop timeout, buffer cap, a signal, a crash) its own cleanup never ran,
 *  so the group is closed here. Shared by target runs and the self-test's nested CLI probes. */
function settleSupervisedGroup(r) {
  const pg = /^SG_LBR_PGID ([0-9]+)\n/.exec(r.stderr ?? "");
  const spawnFailed = r.status === SUP_EXIT.spawn || (r.status === SUP_EXIT.unverified && /^SG_LBR_UNVERIFIED no process-group probe/.test(r.stderr ?? ""));
  if (!pg && !spawnFailed) {
    return (`supervisor ended without naming its target process group (status ${r.status}, signal ${r.signal ?? "none"}): cleanup debt, nothing verified`);
  }
  if (pg) {
    const pgid = Number(pg[1]);
    const fsApi = { readdirSync, readFileSync };
    let st = groupState(pgid, fsApi, process.platform);
    if (st === "alive") {
      for (let waited = 0; st === "alive" && waited < 3000; waited += 25) {
        try { process.kill(-pgid, "SIGKILL"); } catch {}
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
        st = groupState(pgid, fsApi, process.platform);
      }
      if (st === "empty") return (`target process group ${pgid} outlived its supervisor (status ${r.status}, signal ${r.signal ?? "none"}); the group was killed and is now empty`);
    }
    if (st !== "empty") return (`process cleanup could not be verified after the supervisor ended (group ${pgid} is ${st})`);
  }
  return null;
}

/**
 * Run one target. Returns {ok:true, record} or {ok:false, reason}.
 * opts: root, rel, sha256 (required), cases (optional), mode label, timeoutMs, maxBytes.
 */
export function runTarget(opts) {
  const { root, rel, sha256, cases, mode = "target" } = opts;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  const bad = (reason) => ({ ok: false, reason: `${rel}: ${reason}` });
  const refusal = allowlistRefusal(rel);
  if (refusal) return bad(refusal);
  const comp = componentRefusal(root, rel);
  if (comp) return bad(comp);
  if (sha256 !== undefined && !/^[0-9a-f]{64}$/.test(sha256)) return bad("--sha256 must be 64 lowercase hex characters");
  if (cases !== undefined && !(Number.isSafeInteger(cases) && cases >= 1)) return bad("--cases must be a positive integer");
  const before = hashTarget(root, rel);
  if (before.refusal) return bad(before.refusal);
  if (sha256 !== undefined && before.sha !== sha256) return bad(`sha256 mismatch before run (actual ${before.sha})`);

  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // an outer `node --test` would otherwise change the child's reporter
  // `node --test` runs each file in a grandchild. Killing only the coordinator on a timeout left that
  // grandchild running and free to write into the tree after the FAIL was printed. The supervisor puts
  // the run in its own process group, enforces the timeout and the output cap itself, and kills the
  // whole group on every exit path. The outer spawnSync timeout is only a backstop for the supervisor.
  const r = spawnSync(process.execPath, ["-e", SUPERVISOR_SRC, "--", String(timeoutMs), String(maxBytes), rel], {
    cwd: root, env, shell: false, encoding: "utf8", timeout: timeoutMs + SUPERVISOR_GRACE_MS, killSignal: "SIGKILL",
    maxBuffer: maxBytes + 4096, stdio: ["ignore", "pipe", "pipe"],
  });
  // Whatever happened to the supervisor, its target group must be empty now. If the supervisor died
  // (backstop timeout, buffer cap, a signal, a crash) its own cleanup never ran: close the group here.
  const settled = settleSupervisedGroup(r);
  if (settled) return bad(settled);
  if (r.error) {
    if (r.error.code === "ETIMEDOUT") return bad(`supervisor timed out after ${timeoutMs + SUPERVISOR_GRACE_MS} ms`);
    if (r.error.code === "ENOBUFS") return bad(`output exceeded the ${maxBytes}-byte cap`);
    return bad(`spawn error: ${r.error.code ?? r.error.message}`);
  }
  if (r.signal) return bad(`supervisor terminated by signal ${r.signal}`);
  if (r.status === SUP_EXIT.timeout) return bad(`timed out after ${timeoutMs} ms`);
  if (r.status === SUP_EXIT.overflow) return bad(`output exceeded the ${maxBytes}-byte cap`);
  const tag = (name) => (new RegExp(`SG_LBR_${name} ?([^\\n]*)`).exec(r.stderr ?? "") ?? [])[1] || "unknown";
  if (r.status === SUP_EXIT.signal) return bad(`terminated by signal ${tag("SIGNAL")}`);
  if (r.status === SUP_EXIT.spawn) return bad(`spawn error: ${tag("SPAWN")}`);
  if (r.status === SUP_EXIT.survivor) return bad(`left a process running after the test finished (${tag("SURVIVOR")})`);
  if (r.status === SUP_EXIT.unverified) return bad(`process cleanup could not be verified (${tag("UNVERIFIED")})`);
  // An ordinary failed child: its group is verified closed above, so its TAP is complete. Name the failed
  // top-level case ordinals and target-file lines it reports (numbers only), else the old phrase alone.
  if (r.status !== 0) return bad(`exit status ${r.status}${tapFailureSuffix(failedTapCases(r.stdout, (() => { const p = resolve(root, rel); try { return realpathSync(p); } catch { return p; } })()))}`);

  const after = hashTarget(root, rel);
  if (after.refusal) return bad(`after run: ${after.refusal}`);
  if (after.sha !== before.sha) return bad("source changed during the run (sha256 differs after)");
  const verdict = judge(parseTap(r.stdout), cases, rel);
  if (verdict) return bad(verdict);
  const n = parseTap(r.stdout).counters.tests;
  return { ok: true, record: { mode, path: rel, sha256: before.sha, cases: n, result: "pass" } };
}

// ---------- discovery ----------

function git(root, args, timeoutMs = GIT_PROBE_TIMEOUT_MS) {
  // cwd decides the repository; an inherited GIT_DIR/GIT_WORK_TREE (a hook, a worktree helper) must not.
  const env = { ...process.env };
  for (const k of SCRATCH_GIT_SCRUB) delete env[k];
  const r = spawnSync("git", args, { cwd: root, env, shell: false, encoding: "buffer", maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs, killSignal: "SIGKILL" });
  if (r.error?.code === "ETIMEDOUT" || (r.status === null && r.signal)) return { ok: false, err: `git ${String(args[0])} did not finish within ${timeoutMs} ms (signal ${r.signal ?? "none"})` };
  if (r.error || r.status !== 0) return { ok: false, err: (r.error?.message ?? String(r.stderr ?? "")).trim() };
  return { ok: true, out: r.stdout };
}

function resolveRev(root, rev, bound = (ms) => ms) {
  if (typeof rev !== "string" || rev === "" || rev.startsWith("-") || rev.includes("\0")) return null;
  const g = git(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${rev}^{commit}`], bound(GIT_PROBE_TIMEOUT_MS));
  return g.ok ? g.out.toString("utf8").trim() : null;
}

/** Parse `git diff --name-status -z` output into [{status, path, from?}]. Returns {reason} on junk. */
export function parseNameStatusZ(buf) {
  const toks = buf.toString("utf8").split("\0");
  if (toks.length && toks[toks.length - 1] === "") toks.pop();
  const out = [];
  for (let i = 0; i < toks.length;) {
    const st = toks[i++];
    const k = st[0];
    if (!/^[ACDMRTUX]\d*$/.test(st)) return { reason: `unrecognised name-status token ${JSON.stringify(st)}` };
    if (k === "R" || k === "C") {
      if (toks[i] === undefined || toks[i + 1] === undefined) return { reason: "truncated rename/copy record" };
      out.push({ status: k, from: toks[i], path: toks[i + 1] });
      i += 2;
    } else {
      if (toks[i] === undefined) return { reason: "truncated name-status record" };
      out.push({ status: k, path: toks[i++] });
    }
  }
  return { entries: out };
}

/** Pure classification of diff entries into targets / deleted / ignored. */
export function classify(entries) {
  const targets = [], deleted = [], ignored = [];
  for (const e of entries) {
    if (e.status === "D") { deleted.push(e.path); continue; }
    if (e.status === "R" && e.from && allowlistRefusal(e.from) === null) deleted.push(e.from); // renamed away
    if (e.status === "U" || e.status === "X") { ignored.push({ path: e.path, why: `unmerged/unknown status ${e.status}` }); continue; }
    const why = allowlistRefusal(e.path);
    if (why) ignored.push({ path: e.path, why }); else targets.push(e.path);
  }
  return { targets, deleted, ignored };
}

const EMPTY_DIFF_NOTE = "an empty diff is NOT proof that any specific build's regression ran; frozen mode (--target/--sha256/--cases) is";

/** Discovery. base/head are revs; head undefined = working tree (incl. untracked) vs base. */
// `opts.bound(ms)` (optional) caps every internal blocking call — each git probe and each target run — to
// what remains of a caller's budget; it never raises a bound. Without it every call keeps its own bound.
export function discover(opts) {
  const bound = typeof opts.bound === "function" ? opts.bound : (ms) => ms;
  const { root, base, head, baseOptional = false } = opts;
  const out = (s) => process.stdout.write(`${s}\n`);
  let baseRev = base === undefined ? null : resolveRev(root, base, bound);
  if (base === undefined) {
    const mb = git(root, ["merge-base", "HEAD", "origin/SignalGrid_Alpha"], bound(GIT_PROBE_TIMEOUT_MS));
    baseRev = mb.ok ? mb.out.toString("utf8").trim() : null;
  }
  if (!baseRev) {
    if (baseOptional) {
      out(`SKIPPED: base revision unavailable${base ? ` (${base})` : " (no merge-base with origin/SignalGrid_Alpha)"}; nothing was discovered or run. ${EMPTY_DIFF_NOTE}.`);
      out(JSON.stringify({ mode: "discover", result: "skipped", reason: "base-unavailable" }));
      return { code: 0 };
    }
    return { code: 2, reason: `cannot resolve a base revision${base ? ` '${base}'` : " (no merge-base with origin/SignalGrid_Alpha)"}; pass --base <rev> or --base-optional (refusing rather than passing silently)` };
  }
  let headRev = null;
  if (head !== undefined) {
    headRev = resolveRev(root, head, bound);
    if (!headRev) return { code: 2, reason: `cannot resolve head revision '${head}'` };
  }
  const d = git(root, ["diff", "--name-status", "-z", "--find-renames", baseRev, ...(headRev ? [headRev] : []), "--"], bound(GIT_PROBE_TIMEOUT_MS));
  if (!d.ok) return { code: 2, reason: `git diff failed: ${d.err}` };
  const parsed = parseNameStatusZ(d.out);
  if (parsed.reason) return { code: 2, reason: parsed.reason };
  const entries = parsed.entries;
  if (!headRev) {
    const u = git(root, ["ls-files", "--others", "--exclude-standard", "-z"], bound(GIT_PROBE_TIMEOUT_MS));
    if (!u.ok) return { code: 2, reason: `git ls-files failed: ${u.err}` };
    for (const p of u.out.toString("utf8").split("\0")) if (p) entries.push({ status: "A", path: p });
  }
  const { targets, deleted, ignored } = classify(entries);
  const failures = [];
  for (const rel of targets) {
    // No parent-side read before runTarget: it applies the allowlist, the per-component symlink and
    // regular-file refusal, and only then hashes (a FIFO or an intermediate symlink is refused unread).
    const r = runTarget({ root, rel, mode: "changed-target", timeoutMs: bound(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS), maxBytes: opts.maxBytes });
    if (r.ok) out(JSON.stringify(r.record)); else failures.push(r.reason);
  }
  for (const p of deleted) out(JSON.stringify({ mode: "changed-deleted", path: p, result: "reported-not-executed" }));
  out(`${targets.length} changed regression targets (${deleted.length} deleted/renamed-away reported, ${ignored.length} changed paths outside the allowlist ignored); ${EMPTY_DIFF_NOTE}.`);
  out(JSON.stringify({ mode: "discover", base: baseRev, head: headRev ?? "working-tree", targets: targets.length, deleted: deleted.length, ignored: ignored.length, failed: failures.length, result: failures.length ? "fail" : "pass" }));
  if (failures.length) return { code: 1, reason: failures.join(" | ") };
  return { code: 0 };
}

/**
 * Suite mode: run EVERY tracked allowlisted test under one directory, every time. This is what keeps
 * a landed build regression running after its PR: --changed only sees a test while it is in a diff.
 * Fail-closed: a directory outside scripts/** or lib/**, a git failure, or a directory with no
 * tracked allowlisted test is a refusal, never a pass over nothing.
 */
export function runSuite(opts) {
  const bound = typeof opts.bound === "function" ? opts.bound : (ms) => ms;
  const { root, dir } = opts;
  const out = (s) => process.stdout.write(`${s}\n`);
  if (typeof dir !== "string" || !/^(?:scripts|lib)(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/.test(dir) || dir.split("/").some((s) => s === ".." || s === ".")) {
    return { code: 2, reason: `--suite needs a relative directory under scripts/ or lib/ (got ${JSON.stringify(dir)})` };
  }
  const g = git(root, ["ls-files", "-z", "--", `${dir}/`], bound(GIT_PROBE_TIMEOUT_MS));
  if (!g.ok) return { code: 2, reason: `git ls-files failed: ${g.err}` };
  const targets = g.out.toString("utf8").split("\0").filter((p) => p && allowlistRefusal(p) === null).sort();
  if (targets.length === 0) return { code: 1, reason: `suite ${dir}: no tracked allowlisted test found (refusing rather than passing over nothing)` };
  const failures = [];
  for (const rel of targets) {
    const r = runTarget({ root, rel, mode: "suite-target", timeoutMs: bound(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS), maxBytes: opts.maxBytes });
    if (r.ok) out(JSON.stringify(r.record)); else failures.push(r.reason);
  }
  out(JSON.stringify({ mode: "suite", dir, targets: targets.length, failed: failures.length, result: failures.length ? "fail" : "pass" }));
  if (failures.length) return { code: 1, reason: failures.join(" | ") };
  return { code: 0 };
}

/** How many tracked files the allowlist matches in a git tree (derived, never listed). */
export function countAllowlisted(root, timeoutMs = GIT_PROBE_TIMEOUT_MS) {
  const g = git(root, ["ls-files", "-z"], timeoutMs);
  if (!g.ok) return -1;
  return g.out.toString("utf8").split("\0").filter((p) => p && allowlistRefusal(p) === null).length;
}

// ---------- bounded probes and self-test progress (2026-11-24) ----------

/** Run `node <cmd...>` under the SAME supervisor a target run uses: its own process group, a finite
 *  timeout, the output cap, and the group proven empty on every exit path (settleSupervisedGroup).
 *  Returns { status, signal, stdout, stderr, settled } with the supervisor's PGID line removed. */
export function runSupervisedCommand(cmd, { cwd, env, timeoutMs, maxBytes = DEFAULT_MAX_OUTPUT_BYTES }) {
  const r = spawnSync(process.execPath, ["-e", SUPERVISOR_SRC, "--", String(timeoutMs), String(maxBytes), "-", ...cmd], {
    cwd, env, shell: false, encoding: "utf8", timeout: timeoutMs + SUPERVISOR_GRACE_MS, killSignal: "SIGKILL",
    maxBuffer: maxBytes + 4096, stdio: ["ignore", "pipe", "pipe"],
  });
  const settled = settleSupervisedGroup(r);
  return { status: r.status, signal: r.signal, error: r.error ?? null, stdout: r.stdout ?? "", stderr: String(r.stderr ?? "").replace(/^SG_LBR_PGID [0-9]+\n/, ""), settled };
}

/** Close every group a supervisor recorded in `ledger` (SG_LBR_GROUP_LEDGER) and require each to be empty.
 *  Fail-closed on ownership metadata: a missing or unreadable ledger, a malformed line, or an INTENT with no
 *  matching GROUP/NOGROUP line (a supervisor killed between spawn and record) is reported as unknown
 *  ownership, never as clean. Only groups this run's own supervisors recorded are ever signalled. A group
 *  still alive is killed and named, since it outlived the probe that owned it. Returns problems. */
// A process or process-group id this ledger may name: canonical decimal, 2..0x7fffffff (POSIX pid_t range,
// excluding 0 and 1). Anything else cannot be a supervisor or group this run created.
const MAX_PID = 0x7fffffff;
const validPid = (tok) => { const n = Number(tok); return Number.isSafeInteger(n) && n >= 2 && n <= MAX_PID && String(n) === tok; };

export function settleGroupLedger(ledger, fs = { readdirSync, readFileSync }) {
  let text;
  try { text = readFileSync(ledger, "utf8"); } catch (e) { return [`ownership ledger ${e?.code === "ENOENT" ? "missing" : `unreadable (${e?.code})`}: ownership unknown`]; }
  const problems = [];
  const intents = new Map(), completions = new Map(); // supervisor pid -> count / [completion...]
  const lines = text.split("\n").filter(Boolean);
  if (lines.length === 0) problems.push("ownership ledger empty: ownership unknown");
  for (const line of lines) {
    const m = /^(intent|group|nogroup) ([0-9]+)(?: ([0-9]+))?$/.exec(line);
    if (!m) { problems.push(`ownership ledger line malformed: ${line.slice(0, 40).replace(/[^ -~]/g, "?")}`); continue; }
    // The supervisor token must be a real process id (a safe integer above 1); 0, 1 or an unsafe number
    // cannot be the supervisor that wrote the line, so the whole line is ownership UNKNOWN and nothing it
    // names is paired, admitted or signalled.
    const supTok = m[1] === "group" ? m[3] : m[2];
    if (!validPid(supTok)) {
      problems.push(`ownership ledger supervisor id invalid (${String(supTok).slice(0, 20)}): ownership unknown, nothing signalled`);
      continue;
    }
    if (m[1] === "group" && !validPid(m[2])) {
      problems.push(`ownership ledger group id invalid (${String(m[2]).slice(0, 20)}): ownership unknown, nothing signalled`);
      continue;
    }
    if (m[1] === "intent" && m[3] === undefined) intents.set(m[2], (intents.get(m[2]) ?? 0) + 1);
    else if (m[1] === "nogroup" && m[3] === undefined) completions.set(m[2], [...(completions.get(m[2]) ?? []), { kind: "nogroup" }]);
    else if (m[1] === "group" && m[3] !== undefined) completions.set(m[3], [...(completions.get(m[3]) ?? []), { kind: "group", pgid: Number(m[2]) }]);
    else problems.push(`ownership ledger line malformed: ${line.slice(0, 40)}`);
  }
  // A group is OWNED only when exactly one intent and exactly one completion name the same supervisor. Every
  // other shape (an intent with no completion, a completion with no intent, duplicate intents, or two
  // completions for one supervisor) is ownership UNKNOWN: reported, and nothing it names is signalled.
  const groups = [];
  for (const [sup, n] of intents) {
    const done = completions.get(sup) ?? [];
    if (done.length === 0) problems.push(`supervisor ${sup} recorded intent but no group: ownership unknown`);
    else if (n !== 1 || done.length !== 1) problems.push(`supervisor ${sup} has ${n} intent(s) and ${done.length} completion(s): ownership unknown, nothing signalled`);
    else if (done[0].kind === "group") groups.push(done[0].pgid);
  }
  for (const [sup, done] of completions) {
    if (!intents.has(sup)) problems.push(`${done.map((d) => (d.kind === "group" ? `group ${d.pgid}` : "nogroup")).join(", ")} recorded by supervisor ${sup} with no intent: ownership unknown, nothing signalled`);
  }
  for (const pgid of groups) {
    if (!validPid(String(pgid))) { problems.push(`ownership ledger group id invalid: ${pgid}`); continue; }
    let st = groupState(pgid, fs, process.platform);
    if (st === "alive") {
      for (let waited = 0; st === "alive" && waited < 3000; waited += 25) {
        try { process.kill(-pgid, "SIGKILL"); } catch {}
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
        st = groupState(pgid, fs, process.platform);
      }
      problems.push(st === "empty" ? `group ${pgid} outlived its probe; killed and now empty` : `group ${pgid} is ${st} after cleanup`);
    } else if (st !== "empty") problems.push(`group ${pgid} is ${st}`);
  }
  return problems;
}

export class BudgetExhausted extends Error {
  constructor(message, { totalMs, caseId }) {
    super(message);
    this.totalMs = totalMs;
    this.caseId = caseId;
  }
}

/** A finite budget plus progress lines. `stage(label)` refuses once the budget is spent, and otherwise
 *  writes `SG_LBR_CASE <n> <label>` BEFORE the blocking call it names, so a run that is later killed
 *  still says which case it was in. Labels are bounded and reduced to a safe character set. */
export function makeBudget({ totalMs, now, write, nextCase }) {
  const start = now();
  const remaining = () => totalMs - (now() - start);
  const safe = (label) => String(label).replace(/[^A-Za-z0-9._\/:= -]/g, "?").slice(0, CASE_LABEL_MAX);
  const stage = (label) => {
    if (remaining() <= 0) throw new BudgetExhausted(`budget of ${totalMs} ms exhausted before case ${nextCase()}: ${safe(label)}`, { totalMs, caseId: nextCase() });
    write(`SG_LBR_CASE ${nextCase()} ${safe(label)}\n`);
  };
  // Refuses at expiry instead of handing out a nominal 1 ms: every caller applies it immediately before the
  // blocking call it bounds, so nothing starts once the budget is spent.
  const clamp = (ms) => {
    const left = Math.floor(remaining());
    if (left <= 0) throw new BudgetExhausted(`budget of ${totalMs} ms exhausted before a bounded call (case ${nextCase()})`, { totalMs, caseId: nextCase() });
    return Math.min(ms, left);
  };
  return { stage, remaining, clamp, elapsed: () => now() - start, safe };
}

// ---------- self-test ----------

/** What a finished self-test prints and whether it passed. `exhausted` is the BudgetExhausted that stopped it,
 *  or null. A spent budget never passes. When nothing else failed, the summary says INCONCLUSIVE: a starved
 *  host stopped the run and no defect was found (#427). A real miss is always reported as a miss. */
export function selfTestVerdict(results, exhausted) {
  const all = exhausted ? [...results, { name: `self-test ${exhausted.message}`, ok: false, detail: "" }] : results;
  const failed = all.filter((x) => !x.ok);
  const count = `check-local-build-regressions self-test: ${all.length - failed.length}/${all.length} passed\n`;
  if (exhausted && failed.length === 1) {
    return { ok: false, err: "", out: `${count}INCONCLUSIVE: budget of ${exhausted.totalMs} ms spent before case ${exhausted.caseId}\n` };
  }
  return {
    ok: failed.length === 0 && all.length >= SELF_TEST_MIN_CASES,
    err: failed.map((f) => `SELF-TEST MISS: ${f.name}${f.detail ? ` -- ${String(f.detail).slice(0, 300)}` : ""}\n`).join(""),
    out: count,
  };
}

// `now`, `out` and `err` are injectable only so the self-test can drive itself with an already-spent clock.
function selfTest({
  minAllowlisted,
  now = () => Number(process.hrtime.bigint() / 1_000_000n),
  out = (text) => process.stdout.write(text),
  err = (text) => process.stderr.write(text),
}) {
  const results = [];
  const check = (name, cond, detail = "") => results.push({ name, ok: !!cond, detail });
  const nowMs = now;
  let budgetStop = null;
  const budget = makeBudget({ totalMs: SELF_TEST_BUDGET_MS, now: nowMs, write: (line) => writeSync(2, line), nextCase: () => results.length + 1 });
  const { stage, clamp } = budget;
  const tmp = mkdtempSync(join(tmpdir(), "sg-lbr-"));
  try {
    const mk = (root, rel, body) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), body); return sha256Hex(Buffer.from(body)); };
    const root = join(tmp, "tree");
    mkdirSync(root);
    const HEAD = `import test from "node:test";\nimport assert from "node:assert/strict";\n`;
    const body3 = `${HEAD}test("a",()=>assert.ok(true));test("b",()=>assert.ok(true));test("c",()=>assert.ok(true));\n`;
    const rel = "scripts/ok.test.mjs";
    const sha = mk(root, rel, body3);
    const run = (o) => { stage(`runTarget ${o.rel}`); return runTarget({ root, ...o, timeoutMs: clamp(o.timeoutMs ?? DEFAULT_TIMEOUT_MS) }); };

    // 1 passing target
    let r = run({ rel, sha256: sha, cases: 3 });
    check("passing target passes", r.ok && r.record.cases === 3 && r.record.sha256 === sha && r.record.result === "pass", r.reason);
    // 2 wrong hash
    r = run({ rel, sha256: "0".repeat(64), cases: 3 });
    check("wrong hash fails", !r.ok && /sha256 mismatch/.test(r.reason), r.reason);
    r = run({ rel, sha256: "ABC", cases: 3 });
    check("malformed hash fails", !r.ok && /64 lowercase hex/.test(r.reason), r.reason);
    // 3 reduced case count (file now has 2 cases, original claimed 3)
    const body2 = `${HEAD}test("a",()=>assert.ok(true));test("b",()=>assert.ok(true));\n`;
    const sha2 = mk(root, "scripts/two.test.mjs", body2);
    r = run({ rel: "scripts/two.test.mjs", sha256: sha2, cases: 3 });
    check("reduced case count fails", !r.ok && /case count 2 !== expected 3/.test(r.reason), r.reason);
    // 4 skipped, 5 todo, 6 failing, empty
    const shaS = mk(root, "scripts/skip.test.mjs", `${HEAD}test("a",()=>{});test("b",{skip:true},()=>{});\n`);
    r = run({ rel: "scripts/skip.test.mjs", sha256: shaS, cases: 2 });
    check("skipped test fails", !r.ok && /tests \(2\) !== pass \(1\)|skipped/.test(r.reason), r.reason);
    const shaT = mk(root, "scripts/todo.test.mjs", `${HEAD}test("a",()=>{});test("b",{todo:true},()=>{});\n`);
    r = run({ rel: "scripts/todo.test.mjs", sha256: shaT });
    check("todo test fails", !r.ok, r.reason);
    const shaF = mk(root, "scripts/fail.test.mjs", `${HEAD}test("a",()=>{});test("b",()=>assert.equal(1,2));\n`);
    r = run({ rel: "scripts/fail.test.mjs", sha256: shaF, cases: 2 });
    check("failing test fails", !r.ok && /exit status 1/.test(r.reason), r.reason);
    // #316: the real failing child's reason names its failed case ordinal and target line, numbers only.
    check("failing test: reason names the failed case and its target line", !r.ok && /: exit status 1; reported TAP diagnostics: failed case 2 \(line 3\)$/.test(r.reason ?? ""), r.reason);
    check("failing test: reason carries no case name, value or stack", !/assert|Expected|1 !== 2|- b\b|at |node:/.test(r.reason ?? ""), r.reason);
    {
      const T = "/r/scripts/x.test.mjs";
      const yaml = (n, path, line) => `not ok ${n} - secret-name\n  ---\n  duration_ms: 1\n  location: '${path}:${line}:1'\n  failureType: 'testCodeFailure'\n  error: 'leaked-value'\n  ...\n`;
      const plan = (n) => `1..${n}\n# tests ${n}\n`;
      const f = failedTapCases(`ok 1 - a\n${yaml(2, T, 7)}${plan(2)}`, T);
      check("tap diag: one failed case with its line", f && f.total === 1 && f.cases.length === 1 && f.cases[0].ordinal === 2 && f.cases[0].line === 7, JSON.stringify(f));
      check("tap diag: suffix is numeric only", tapFailureSuffix(f) === "; reported TAP diagnostics: failed case 2 (line 7)", tapFailureSuffix(f));
      const other = failedTapCases(`${yaml(1, "/elsewhere/helper.mjs", 9)}${plan(1)}`, T);
      check("tap diag: a location in another file gives no line", other && other.cases[0].line === null && tapFailureSuffix(other) === "; reported TAP diagnostics: failed case 1", JSON.stringify(other));
      const many = failedTapCases(Array.from({ length: 8 }, (_, i) => yaml(i + 1, T, i + 10)).join("") + plan(8), T);
      check("tap diag: bounded to MAX_TAP_FAILED_CASES with the rest counted", many && many.total === 8 && many.cases.length === MAX_TAP_FAILED_CASES && /case 5 \(line 14\), \+3 more$/.test(tapFailureSuffix(many)), tapFailureSuffix(many));
      const nested = failedTapCases(`    not ok 1 - inner\n      ---\n      location: '${T}:4:3'\n      ...\n${yaml(1, T, 3)}${plan(1)}`, T);
      check("tap diag: nested not ok lines are not counted", nested && nested.total === 1 && nested.cases[0].line === 3, JSON.stringify(nested));
      check("tap diag: absent TAP falls back (null)", failedTapCases("", T) === null && failedTapCases("boom\n", T) === null && tapFailureSuffix(null) === "");
      check("tap diag: no plan line falls back (null)", failedTapCases(yaml(1, T, 3), T) === null);
      check("tap diag: two plan lines fall back (null)", failedTapCases(`${yaml(1, T, 3)}${plan(1)}1..1\n`, T) === null);
      check("tap diag: an ordinal beyond the plan falls back (null)", failedTapCases(`${yaml(3, T, 3)}${plan(2)}`, T) === null);
      check("tap diag: a repeated ordinal falls back (null)", failedTapCases(`${yaml(1, T, 3)}${yaml(1, T, 4)}${plan(2)}`, T) === null);
      check("tap diag: all-ok TAP has no failed case (null)", failedTapCases(`ok 1 - a\n${plan(1)}`, T) === null);
    }
    const shaE = mk(root, "scripts/empty.test.mjs", `${HEAD}\n`);
    r = run({ rel: "scripts/empty.test.mjs", sha256: shaE });
    check("empty run (no tests) fails", !r.ok, r.reason);
    // 7 parser: forged / duplicate / missing counters
    const good = "ok 1 - a\n1..1\n# tests 1\n# suites 0\n# pass 1\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n";
    check("parser accepts coherent TAP", judge(parseTap(good), 1) === null);
    check("parser: duplicate pass counter fails", /duplicate/.test(judge(parseTap(good + "# pass 1\n"), 1) ?? ""));
    check("parser: forged extra tests counter fails", /duplicate/.test(judge(parseTap(good + "# tests 9\n"), 1) ?? ""));
    check("parser: missing fail counter fails", /missing '# fail'/.test(judge(parseTap(good.replace("# fail 0\n", "")), 1) ?? ""));
    check("parser: missing all counters fails", /missing/.test(judge(parseTap("ok 1 - a\n1..1\n"), 1) ?? ""));
    check("parser: tests !== pass fails", /!== pass/.test(judge(parseTap(good.replace("# pass 1", "# pass 0")), 1) ?? ""));
    check("parser: forged pass inflation fails", judge(parseTap(good.replace("# tests 1", "# tests 5").replace("# pass 1", "# pass 5")), 1) !== null);
    check("parser: ok-line count mismatch fails", judge(parseTap(good.replace("ok 1 - a\n", "ok 1 - a\nok 2 - b\n")), 1) !== null);
    check("parser: no ok line but counters claim pass fails", judge(parseTap(good.replace("ok 1 - a\n", "")), 1) !== null);
    check("parser: stray not ok fails", /not ok/.test(judge(parseTap("not ok 2 - x\n" + good), 1) ?? ""));
    check("parser: nonzero skipped fails", judge(parseTap(good.replace("# skipped 0", "# skipped 1")), 1) !== null);
    check("parser: nonzero cancelled fails", judge(parseTap(good.replace("# cancelled 0", "# cancelled 1")), 1) !== null);
    check("parser: nonzero todo fails", judge(parseTap(good.replace("# todo 0", "# todo 1")), 1) !== null);
    const nested = "    ok 1 - child\nok 1 - parent\n1..1\n# tests 2\n# suites 0\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n";
    check("parser: nested subtests (await t.test) accepted", judge(parseTap(nested), 2) === null, String(judge(parseTap(nested), 2)));
    const suite = "    ok 1 - a\n    ok 2 - b\n        ok 1 - c\n    ok 3 - inner\nok 1 - s\n1..1\n# tests 3\n# suites 2\n# pass 3\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n";
    check("parser: describe/it suites accepted", judge(parseTap(suite), 3) === null, String(judge(parseTap(suite), 3)));
    check("parser: nested run with a missing child ok line fails", judge(parseTap(nested.replace("    ok 1 - child\n", "")), 2) !== null);
    check("parser: forged extra nested ok line fails", judge(parseTap("    ok 2 - ghost\n" + nested), 2) !== null);
    check("parser: discovery mode (no expected count) accepts", judge(parseTap(good), undefined) === null);
    check("parser: huge counter rejected as unsafe", judge(parseTap(good.replace("# fail 0", "# fail 99999999999999999999")), 1) !== null);
    // 8 path safety
    r = run({ rel: "scripts/../scripts/ok.test.mjs", sha256: sha, cases: 3 });
    check("path traversal refused", !r.ok && /'\.\.'/.test(r.reason), r.reason);
    r = run({ rel: join(root, rel), sha256: sha, cases: 3 });
    check("absolute path refused", !r.ok && /relative/.test(r.reason), r.reason);
    r = run({ rel: "scripts/ok.mjs", sha256: sha, cases: 3 });
    check("non-.test name refused", !r.ok && /allowlist/.test(r.reason), r.reason);
    r = run({ rel: "docs/x.test.mjs", sha256: sha, cases: 3 });
    check("outside-root path refused", !r.ok && /allowlist/.test(r.reason), r.reason);
    r = run({ rel: "scripts/ok.test.ts", sha256: sha, cases: 3 });
    check(".ts refused", !r.ok && /allowlist/.test(r.reason), r.reason);
    r = run({ rel: "scripts/node_modules/x.test.mjs", sha256: sha, cases: 3 });
    check("node_modules refused", !r.ok && /node_modules/.test(r.reason), r.reason);
    r = run({ rel: "scripts/missing.test.mjs", sha256: sha, cases: 3 });
    check("missing file refused", !r.ok && /cannot stat/.test(r.reason), r.reason);
    // symlinks
    symlinkSync(join(root, rel), join(root, "scripts/link.test.mjs"));
    r = run({ rel: "scripts/link.test.mjs", sha256: sha, cases: 3 });
    check("symlinked file refused", !r.ok && /symlink/.test(r.reason), r.reason);
    mkdirSync(join(root, "elsewhere"));
    mk(root, "elsewhere/in.test.mjs", body3);
    symlinkSync(join(root, "elsewhere"), join(root, "scripts/linkdir"));
    r = run({ rel: "scripts/linkdir/in.test.mjs", sha256: sha, cases: 3 });
    check("symlinked directory component refused", !r.ok && /symlink/.test(r.reason), r.reason);
    mkdirSync(join(root, "scripts/adir.test.mjs"));
    r = run({ rel: "scripts/adir.test.mjs", sha256: sha, cases: 3 });
    check("directory named like a test refused", !r.ok && /regular file/.test(r.reason), r.reason);
    // 9 source modified during the run
    const selfRewrite = `import test from "node:test";import {appendFileSync} from "node:fs";import {fileURLToPath} from "node:url";\ntest("a",()=>{appendFileSync(fileURLToPath(import.meta.url),"// tamper\\n");});\n`;
    const shaR = mk(root, "scripts/rewrite.test.mjs", selfRewrite);
    r = run({ rel: "scripts/rewrite.test.mjs", sha256: shaR, cases: 1 });
    check("source modified during run fails", !r.ok && /changed during the run/.test(r.reason), r.reason);
    // 10 timeout / oversized output
    const shaH = mk(root, "scripts/hang.test.mjs", `import test from "node:test";\ntest("a",async()=>{await new Promise(()=>setInterval(()=>{},1000));});\n`);
    r = run({ rel: "scripts/hang.test.mjs", sha256: shaH, cases: 1, timeoutMs: 1500 });
    check("timeout fails", !r.ok && /timed out/.test(r.reason), r.reason);
    // 10b the timed-out test process itself is gone: it would write the marker 2 s after the kill
    const mark = join(tmp, "orphan-mark");
    // Fixture source is constant: no path is ever spliced into code. Each fixture finds its marker
    // from its own location (<tmp>/tree/scripts/x.test.mjs -> <tmp>/<name>-mark).
    const MARK_AT = (name) => `const MARK=new URL("../../${name}-mark",import.meta.url);`;
    const shaO = mk(root, "scripts/orphan.test.mjs", `import test from "node:test";import {writeFileSync} from "node:fs";${MARK_AT("orphan")}\ntest("a",async()=>{setTimeout(()=>writeFileSync(MARK,"alive"),3500);await new Promise(()=>setInterval(()=>{},1000));});\n`);
    r = run({ rel: "scripts/orphan.test.mjs", sha256: shaO, cases: 1, timeoutMs: 1500 });
    check("orphan run times out", !r.ok && /timed out after 1500 ms/.test(r.reason), r.reason);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000);
    check("timed-out test process does not survive the kill", !existsSync(mark), "marker written after the timeout");
    // 10c a PASSING test that leaves a descendant behind fails, and the descendant is gone afterwards
    // The descendant's code is a constant; the marker path reaches it as an argument, never as code.
    const LATE = `spawn(process.execPath,["-e",'setTimeout(()=>require("node:fs").writeFileSync(process.argv[1],"alive"),3500);setInterval(()=>{},1000)',fileURLToPath(MARK)],{stdio:"ignore"}).unref();`;
    const LATE_IMPORTS = `import test from "node:test";import {spawn} from "node:child_process";import {fileURLToPath} from "node:url";`;
    const mark2 = join(tmp, "survivor-mark");
    const shaSv = mk(root, "scripts/survivor.test.mjs", `${LATE_IMPORTS}${MARK_AT("survivor")}\ntest("a",()=>{${LATE}});\n`);
    r = run({ rel: "scripts/survivor.test.mjs", sha256: shaSv, cases: 1 });
    check("passing test that leaves a process running fails", !r.ok && /left a process running/.test(r.reason), r.reason);
    // 10d output overflow also closes the owned tree
    const mark3 = join(tmp, "overflow-mark");
    const shaV = mk(root, "scripts/overflow.test.mjs", `${LATE_IMPORTS}${MARK_AT("overflow")}\ntest("a",async()=>{${LATE}process.stdout.write("x".repeat(400000)+"\\n");await new Promise(()=>setInterval(()=>{},1000));});\n`);
    r = run({ rel: "scripts/overflow.test.mjs", sha256: shaV, cases: 1, maxBytes: 65536 });
    check("overflow with a live descendant fails as overflow", !r.ok && /output exceeded/.test(r.reason), r.reason);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4000);
    check("no descendant survives a passing-test cleanup", !existsSync(mark2), "survivor marker written");
    check("no descendant survives an overflow kill", !existsSync(mark3), "overflow marker written");
    // 10f groupState reads /proc the zombie-aware way, deterministically on any host: a real detached
    // group (so kill(-pgid, 0) answers) and a fake /proc that says what its members are.
    {
      const g = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { detached: true, stdio: "ignore" });
      const pgid = g.pid;
      const fake = (lines) => ({
        readdirSync: () => Object.keys(lines),
        readFileSync: (f) => { const k = f.split("/")[2]; if (!(k in lines)) throw new Error("gone"); return lines[k]; },
      });
      const stat = (pid, comm, state, grp) => `${pid} (${comm}) ${state} 1 ${grp} ${grp} 0 -1`;
      check("groupState: zombie-only group reads empty", groupState(pgid, fake({ [pgid]: stat(pgid, "node", "Z", pgid), 77: stat(77, "x", "R", 5) }), "linux") === "empty");
      check("groupState: a live member reads alive", groupState(pgid, fake({ [pgid]: stat(pgid, "node", "Z", pgid), 88: stat(88, "a) S 1 2 (b", "S", pgid) }), "linux") === "alive");
      check("groupState: comm with ') ' cannot spoof the group field", groupState(pgid, fake({ 99: stat(99, `x) Z 1 ${pgid} (y`, "R", 5) }), "linux") === "alive");
      check("groupState: unreadable /proc is unknown, never empty", groupState(pgid, { readdirSync: () => { throw new Error("EACCES"); }, readFileSync: () => "" }, "linux").startsWith("unknown"));
      check("groupState: kill answers but /proc shows no member reads alive (fail closed)", groupState(pgid, fake({}), "linux") === "alive");
      check("groupState: no group id is unknown", groupState(0, fake({}), "linux").startsWith("unknown"));
      // Compile the same production function body used by both real callers.
      // Controlled observations keep these Linux-branch controls portable;
      // they never signal a process or treat an empty scan as evidence alone.
      for (const [label, second, shape, expected, probes] of [
        ["fresh ESRCH confirms an emptied scan", "ESRCH", {}, "empty", 2],
        ["a still-present group with no observed member stays alive", null, {}, "alive", 2],
        ["fresh EPERM stays unknown", "EPERM", {}, "unknown:EPERM", 2],
        ["another fresh probe error stays unknown", "EIO", {}, "unknown:EIO", 2],
        ["unreadable proc evidence wins over later ESRCH", "ESRCH", { unreadable: true }, "unknown:proc-unreadable", 1],
        ["an observed live member wins over later ESRCH", "ESRCH", { live: true }, "alive", 1],
      ]) {
        const events = [];
        const observedProcess = { kill(pid, signal) {
          events.push(["kill", pid, signal]);
          if (events.filter((row) => row[0] === "kill").length === 2 && second) { const e = Error(second); e.code = second; throw e; }
        } };
        const actual = new Function("process", "return (" + groupState.toString() + ");")(observedProcess);
        const observed = actual(4242, {
          readdirSync(path) { events.push(["proc", path]); if (shape.unreadable) throw Error("EACCES"); return shape.live ? ["4242"] : []; },
          readFileSync(path) { events.push(["stat", path]); return stat(4242, "owned-control", "S", 4242); },
        }, "linux");
        const signals = events.filter((row) => row[0] === "kill");
        const order = probes === 2 ? "kill,proc,kill" : shape.live ? "kill,proc,stat" : "kill,proc";
        check("groupState: " + label, observed === expected && signals.length === probes &&
          signals.every((row) => row[1] === -4242 && row[2] === 0) && events.map((row) => row[0]).join() === order,
          JSON.stringify({ observed, events }));
      }
      // a partial /proc read: one readable zombie of the group plus one entry that cannot be read
      const failing = (lines, bad, code) => ({
        readdirSync: () => [...Object.keys(lines), bad],
        readFileSync: (f) => { const k = f.split("/")[2]; if (k === bad) { const e = new Error(code); e.code = code; throw e; } return lines[k]; },
      });
      const zOnly = { [pgid]: stat(pgid, "node", "Z", pgid) };
      for (const code of ["EACCES", "EIO", "EPERM"]) {
        check(`groupState: zombie + unreadable stat (${code}) is unknown, never empty`, groupState(pgid, failing(zOnly, "4242", code), "linux").startsWith("unknown"));
      }
      for (const code of ["ENOENT", "ESRCH"]) {
        check(`groupState: zombie + a process that vanished (${code}) still reads empty`, groupState(pgid, failing(zOnly, "4242", code), "linux") === "empty");
      }
      check("groupState: a live member wins over an unreadable entry (alive)", groupState(pgid, failing({ [pgid]: stat(pgid, "node", "S", pgid) }, "4242", "EACCES"), "linux") === "alive");
      try { process.kill(-pgid, "SIGKILL"); } catch {}
    }
    // 10e the supervisor itself dies after creating the target group: the runner must still close
    // that group. The fixture kills ONLY its own supervisor, positively identified as the parent of
    // its node --test coordinator whose command line carries the supervisor's SG_LBR_ marker.
    const mark4 = join(tmp, "supdeath-mark");
    const shaD = mk(root, "scripts/supdeath.test.mjs", `import test from "node:test";import {execFileSync} from "node:child_process";import {writeFileSync} from "node:fs";${MARK_AT("supdeath")}
const ps=(f,p)=>execFileSync("ps",["-ww","-o",f+"=","-p",String(p)],{encoding:"utf8"}).trim();
test("a",async()=>{const sup=Number(ps("ppid",process.ppid));if(!(sup>1)||!ps("args",sup).includes("SG_LBR_"))throw new Error("supervisor not positively identified");setTimeout(()=>writeFileSync(MARK,"alive"),3500);process.kill(sup,"SIGKILL");await new Promise(()=>setInterval(()=>{},1000));});
`);
    r = run({ rel: "scripts/supdeath.test.mjs", sha256: shaD, cases: 1, timeoutMs: 20000 });
    check("supervisor death fails the run", !r.ok && /supervisor/.test(r.reason ?? ""), r.reason);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4000);
    check("no target process survives its supervisor's death", !existsSync(mark4), "supervisor-death marker written");
    const shaB = mk(root, "scripts/big.test.mjs", `import test from "node:test";\ntest("a",()=>{process.stdout.write("x".repeat(400000)+"\\n");});\n`);
    r = run({ rel: "scripts/big.test.mjs", sha256: shaB, cases: 1, maxBytes: 65536 });
    check("oversized output fails", !r.ok && /output exceeded/.test(r.reason), r.reason);
    r = run({ rel: "scripts/big.test.mjs", sha256: shaB, cases: 1 });
    check("same output under the default cap is not refused for size", !/output exceeded/.test(r.reason ?? ""), r.reason);
    const shaX = mk(root, "scripts/kill.test.mjs", `import test from "node:test";\ntest("a",()=>{process.kill(process.pid,"SIGKILL");});\n`);
    r = run({ rel: "scripts/kill.test.mjs", sha256: shaX, cases: 1 });
    check("killed run fails", !r.ok, r.reason);
    check("cases 0 refused", !run({ rel, sha256: sha, cases: 0 }).ok);

    // 11 name-status parser + classification
    const nz = (...t) => Buffer.from(t.join("\0") + "\0");
    const p = parseNameStatusZ(nz("A", "scripts/a.test.mjs", "M", "lib/x/b.test.js", "D", "scripts/gone.test.mjs", "R100", "scripts/old.test.mjs", "scripts/new.test.mjs", "M", "docs/readme.md", "A", "scripts/../evil.test.mjs", "A", "/abs/x.test.mjs", "A", "scripts/we ird$(x).test.mjs"));
    const cl = p.entries ? classify(p.entries) : null;
    check("name-status parse + classify", cl && cl.targets.join() === "scripts/a.test.mjs,lib/x/b.test.js,scripts/new.test.mjs" && cl.deleted.join() === "scripts/gone.test.mjs,scripts/old.test.mjs" && cl.ignored.length === 4, JSON.stringify(cl));
    check("name-status: junk token refused", !!parseNameStatusZ(nz("Q", "a")).reason);
    check("name-status: truncated record refused", !!parseNameStatusZ(Buffer.from("A\0")).reason && !!parseNameStatusZ(nz("R100", "only-one")).reason);
    check("name-status: path with a newline is ignored, not run", classify([{ status: "A", path: "scripts/a\nb.test.mjs" }]).targets.length === 0);

    // 12 discovery on a real throwaway git repo
    const repo = join(tmp, "repo");
    mkdirSync(repo);
    const G = (...a) => { stage(`git ${a[0]}`); return scratchGit(repo, a, { timeout: clamp(GIT_PROBE_TIMEOUT_MS) }); };
    G("init", "-q");
    const T = (n) => `${HEAD}${Array.from({ length: n }, (_, i) => `test("t${i}",()=>assert.ok(true));`).join("")}\n`;
    mk(repo, "scripts/mod.test.mjs", T(1));
    mk(repo, "scripts/del.test.mjs", T(1));
    mk(repo, "scripts/ren.test.mjs", T(2) + "// padding so rename similarity is unambiguous\n".repeat(5));
    mk(repo, "docs/note.md", "a\n");
    G("add", "-A"); G("commit", "-q", "-m", "base");
    const c1 = G("rev-parse", "HEAD").stdout.trim();
    mk(repo, "scripts/mod.test.mjs", T(2));
    mk(repo, "scripts/add.test.mjs", T(3));
    G("rm", "-q", "scripts/del.test.mjs");
    G("mv", "scripts/ren.test.mjs", "scripts/ren2.test.mjs");
    mk(repo, "docs/note.md", "b\n");
    mk(repo, "scripts/helper.mjs", "export const x = 1;\n");
    G("add", "-A"); G("commit", "-q", "-m", "change");
    const c2 = G("rev-parse", "HEAD").stdout.trim();
    const captured = [];
    const realWrite = process.stdout.write.bind(process.stdout);
    const capture = (label, fn) => { stage(label); captured.length = 0; process.stdout.write = (s) => { captured.push(String(s)); return true; }; try { return fn(); } finally { process.stdout.write = realWrite; } };
    let d = capture("discover", () => discover({ bound: clamp, root: repo, base: c1, head: c2 }));
    let text = captured.join("");
    check("discovery: A/M/R run, D reported, others ignored", d.code === 0 && /"path":"scripts\/add\.test\.mjs","sha256":"[0-9a-f]{64}","cases":3/.test(text) && /"path":"scripts\/mod\.test\.mjs"[^}]*"cases":2/.test(text) && /"path":"scripts\/ren2\.test\.mjs"[^}]*"cases":2/.test(text) && /"mode":"changed-deleted","path":"scripts\/del\.test\.mjs"/.test(text) && !/helper/.test(text.replace(/ignored/g, "")) && /3 changed regression targets \(2 deleted\/renamed-away reported, 2 changed paths/.test(text), `${d.code} ${d.reason ?? ""} ${text}`);
    check("discovery: deleted file is not executed", !/"mode":"changed-target","path":"scripts\/del\.test\.mjs"/.test(text));
    d = capture("discover", () => discover({ bound: clamp, root: repo, base: c2, head: c2 }));
    text = captured.join("");
    check("discovery: empty diff exits 0 and says it is not proof", d.code === 0 && /0 changed regression targets/.test(text) && /NOT proof that any specific build's regression ran/.test(text), text);
    // working tree: modified + untracked + failing
    mk(repo, "scripts/untracked.test.mjs", T(1));
    d = capture("discover", () => discover({ bound: clamp, root: repo, base: c2 }));
    text = captured.join("");
    check("discovery: untracked test in working tree is picked up", d.code === 0 && /"path":"scripts\/untracked\.test\.mjs"/.test(text), text);
    mk(repo, "scripts/bad.test.mjs", `${HEAD}test("x",()=>assert.equal(1,2));\n`);
    d = capture("discover", () => discover({ bound: clamp, root: repo, base: c2 }));
    check("discovery: a failing changed test fails the run", d.code === 1 && /bad\.test\.mjs/.test(d.reason ?? ""), d.reason);
    rmSync(join(repo, "scripts/bad.test.mjs"));
    symlinkSync(join(root, rel), join(repo, "scripts/sym.test.mjs"));
    d = capture("discover", () => discover({ bound: clamp, root: repo, base: c2 }));
    check("discovery: a changed symlink test is refused, not followed", d.code === 1 && /symlink|regular|cannot read/.test(d.reason ?? ""), d.reason);
    rmSync(join(repo, "scripts/sym.test.mjs"));
    d = capture("discover", () => discover({ bound: clamp, root: repo, base: "no-such-rev" }));
    check("discovery: unresolvable base refuses (exit 2) without --base-optional", d.code === 2, JSON.stringify(d));
    d = capture("discover", () => discover({ bound: clamp, root: repo, base: "no-such-rev", baseOptional: true }));
    text = captured.join("");
    check("discovery: --base-optional skips loudly with exit 0", d.code === 0 && /SKIPPED/.test(text) && /"result":"skipped"/.test(text), text);
    d = capture("discover", () => discover({ bound: clamp, root: repo, base: "--output=/tmp/x" }));
    check("discovery: option-shaped base refused", d.code === 2);
    d = capture("discover", () => discover({ bound: clamp, root: repo }));
    check("discovery: no origin/SignalGrid_Alpha and no --base refuses (exit 2)", d.code === 2 && /pass --base/.test(d.reason ?? ""), JSON.stringify(d));

    // 12b suite mode on the same repo: every TRACKED allowlisted test under the directory, every time
    rmSync(join(repo, "scripts/untracked.test.mjs"));
    let sres = capture("runSuite", () => runSuite({ bound: clamp, root: repo, dir: "scripts" }));
    text = captured.join("");
    check("suite: runs every tracked test under the directory and passes", sres.code === 0 && /"mode":"suite","dir":"scripts","targets":3,"failed":0,"result":"pass"/.test(text) && /"mode":"suite-target","path":"scripts\/add\.test\.mjs"/.test(text), `${sres.code} ${sres.reason ?? ""} ${text}`);
    mk(repo, "scripts/bad.test.mjs", `${HEAD}test("x",()=>assert.equal(1,2));\n`);
    G("add", "scripts/bad.test.mjs");
    sres = capture("runSuite", () => runSuite({ bound: clamp, root: repo, dir: "scripts" }));
    check("suite: one failing tracked test fails the suite", sres.code === 1 && /bad\.test\.mjs/.test(sres.reason ?? ""), sres.reason);
    G("rm", "-q", "-f", "scripts/bad.test.mjs");
    mk(repo, "scripts/empty/README.md", "x\n"); G("add", "-A");
    sres = capture("runSuite", () => runSuite({ bound: clamp, root: repo, dir: "scripts/empty" }));
    check("suite: a directory with no tracked test refuses (exit 1), never passes over nothing", sres.code === 1 && /no tracked allowlisted test/.test(sres.reason ?? ""), JSON.stringify(sres));
    sres = capture("runSuite", () => runSuite({ bound: clamp, root: repo, dir: "../etc" }));
    check("suite: a directory outside scripts/ or lib/ is refused (exit 2)", sres.code === 2, JSON.stringify(sres));
    sres = capture("runSuite", () => runSuite({ bound: clamp, root: repo, dir: "scripts/../docs" }));
    check("suite: a '..' segment is refused (exit 2)", sres.code === 2, JSON.stringify(sres));
    // A tracked target swapped for a FIFO, or reached through an intermediate symlink, is refused by
    // runTarget's component check with no parent-side read first; both runs return promptly.
    mkdirSync(join(repo, "scripts/sub"), { recursive: true });
    mk(repo, "scripts/sub/fifo.test.mjs", T(1));
    mk(repo, "scripts/sub2/via.test.mjs", T(1));
    G("add", "-A"); G("commit", "-q", "-m", "subs");
    rmSync(join(repo, "scripts/sub/fifo.test.mjs"));
    stage("mkfifo");
    const mf = spawnSync("mkfifo", [join(repo, "scripts/sub/fifo.test.mjs")], { timeout: clamp(GIT_PROBE_TIMEOUT_MS), killSignal: "SIGKILL" });
    if (mf.status === 0) {
      const t0 = process.hrtime.bigint();
      sres = capture("runSuite", () => runSuite({ bound: clamp, root: repo, dir: "scripts/sub", timeoutMs: 5000 }));
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      check("suite: a tracked target swapped for a FIFO is refused unread, promptly", sres.code === 1 && /not a regular file/.test(sres.reason ?? "") && ms < 4000, `${ms}ms ${JSON.stringify(sres)}`);
      d = capture("discover", () => discover({ bound: clamp, root: repo, base: c2 }));
      check("discovery: a changed target that is a FIFO is refused unread", d.code === 1 && /fifo\.test\.mjs[^|]*not a regular file/.test(d.reason ?? ""), JSON.stringify(d));
      rmSync(join(repo, "scripts/sub/fifo.test.mjs"));
    } else {
      check("suite: mkfifo available for the FIFO control", false, String(mf.stderr ?? mf.error));
    }
    const outside = join(tmp, "outside-sub2");
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, "via.test.mjs"), T(1));
    rmSync(join(repo, "scripts/sub2"), { recursive: true, force: true });
    symlinkSync(outside, join(repo, "scripts/sub2"));
    sres = capture("runSuite", () => runSuite({ bound: clamp, root: repo, dir: "scripts/sub2" }));
    check("suite: a tracked target behind an intermediate symlink is refused, never read", sres.code === 1 && /symlink at path component scripts\/sub2/.test(sres.reason ?? ""), JSON.stringify(sres));
    rmSync(join(repo, "scripts/sub2"));
    G("checkout", "-q", "--", "scripts/sub", "scripts/sub2");
    // Structural: the only parent-side reads of a target are runTarget's before/after hashes, which run
    // after its component check. A FIFO/symlink control cannot observe a read that has no effect, so the
    // source itself is held: exactly two hashTarget(root, rel) call sites, both inside runTarget.
    {
      const src = readFileSync(fileURLToPath(import.meta.url), "utf8");
      const body = (name) => { const i = src.indexOf(`export function ${name}(`); const j = src.indexOf("\n}\n", i); return i < 0 || j < 0 ? "" : src.slice(i, j); };
      const needle = "hashTarget(" + "root, rel);";
      const total = src.split(needle).length - 1;
      const inRunTarget = body("runTarget").split(needle).length - 1;
      check("structure: targets are hashed only inside runTarget, after its component check", total === 2 && inRunTarget === 2 && !body("runSuite").includes("hashTarget(") && !body("discover").includes("hashTarget("), `total=${total} inRunTarget=${inRunTarget}`);
    }

    // 13 CLI exit codes through a real child process
    const cliProblems = [];
    // The nested control's permitted outcome is exactly ONE survivor ("group N outlived its probe; killed and
    // now empty"). Everything else it produced is returned as unexpected debt, never dropped.
    const splitNestedDebt = (added) => {
      const parts = added.map(String);
      const survivors = parts.filter((x) => /^group [0-9]+ outlived its probe; killed and now empty$/.test(x));
      const survivorOnly = survivors.length === 1 ? survivors : [];
      return { survivorOnly, unexpected: parts.filter((x) => !survivorOnly.includes(x)) };
    };
    let probeN = 0;
    const probe = (cmd, timeoutMs) => {
      const ledger = join(tmp, `ledger-${++probeN}`);
      const r = runSupervisedCommand(cmd, { cwd: root, env: { ...process.env, NODE_TEST_CONTEXT: "", SG_LBR_GROUP_LEDGER: ledger }, timeoutMs });
      const leftover = settleGroupLedger(ledger);
      const list = [r.settled, ...leftover].filter(Boolean);
      cliProblems.push(...list); // one entry per problem, never joined, so no problem text is ever split
      const settled = list.join(" | ") || null;
      return { ...r, settled };
    };
    const cli = (args) => {
      stage(`cli ${args.join(" ")}`);
      return probe([fileURLToPath(import.meta.url), "--root", root, ...args], clamp(DEFAULT_TIMEOUT_MS));
    };
    let c = cli(["--target", rel, "--sha256", sha, "--cases", "3"]);
    check("CLI frozen pass: exit 0 and one JSON record", c.status === 0 && JSON.parse(c.stdout.trim()).result === "pass", c.stderr);
    c = cli(["--target", rel, "--sha256", sha, "--cases", "4"]);
    check("CLI frozen reduced domain: exit 1 with one-line reason", c.status === 1 && c.stderr.trim().split("\n").length === 1, c.stderr);
    c = cli(["--target", rel]);
    check("CLI frozen without --sha256/--cases: exit 2", c.status === 2, c.stderr);
    c = cli(["--target", rel, "--sha256", sha, "--cases", "3", "--changed"]);
    check("CLI mixing modes: exit 2", c.status === 2, c.stderr);
    c = cli(["--nonsense"]);
    check("CLI unknown flag: exit 2", c.status === 2, c.stderr);
    c = cli(["--target", rel, "--sha256", sha, "--cases", "3x"]);
    check("CLI non-numeric --cases: exit 2", c.status === 2, c.stderr);
    c = cli(["--min-allowlisted", "0", "--self-test"]);
    check("CLI --min-allowlisted 0 refused (a floor of 0 is a gate scanning nothing)", c.status === 2 && /floor/.test(c.stderr), c.stderr);
    check("CLI probes: every owned group, outer and nested, settled empty", cliProblems.length === 0, cliProblems.join(" | "));

    // 13b bounded probes (2026-11-24): each control fails on the pre-change helper.
    {
      // git probe deadline: a `git` that never returns is cut at the bound, not waited on.
      const fake = join(tmp, "fakebin");
      mkdirSync(fake);
      writeFileSync(join(fake, "git"), "#!/bin/sh\nexec sleep 30\n", { mode: 0o755 });
      const savedPath = process.env.PATH;
      process.env.PATH = `${fake}:${savedPath}`;
      stage("git probe deadline control");
      const t0 = nowMs();
      let g;
      try { g = git(root, ["status"], 400); } finally { process.env.PATH = savedPath; }
      const ms = nowMs() - t0;
      check("bounded: a hung git probe is cut at its deadline and named", g && !g.ok && /did not finish within 400 ms/.test(g.err) && ms < 5000, `${ms}ms ${JSON.stringify(g)}`);
      // nested CLI probe deadline: a hung command and its descendant are killed and the group is empty.
      // The marker path reaches the fixture as an argument, never spliced into the code it runs.
      const mark = join(tmp, "probe-survivor");
      const hang = `require("node:child_process").spawn(process.execPath,["-e",'setTimeout(()=>require("node:fs").writeFileSync(process.argv[1],"alive"),2500);setInterval(()=>{},1000)',process.argv[1]],{stdio:"ignore"});setInterval(()=>{},1000);`;
      stage("supervised probe deadline control");
      const t1 = nowMs();
      const h = runSupervisedCommand(["-e", hang, mark], { cwd: tmp, env: process.env, timeoutMs: 500 });
      const ms1 = nowMs() - t1;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000);
      check("bounded: a hung nested probe exits at its deadline with its whole group closed", h.status === SUP_EXIT.timeout && h.settled === null && ms1 < 8000 && !existsSync(mark), `${ms1}ms status=${h.status} settled=${h.settled} survivor=${existsSync(mark)}`);
      // nested topology: an outer CLI probe killed at its deadline while its own runTarget's supervisor is
      // running a detached target group. The ledger finds and closes that inner group.
      const nmark = join(tmp, "nested-survivor");
      const shaN = mk(root, "scripts/nesthang.test.mjs", `import test from "node:test";import {spawn} from "node:child_process";
test("hang",async()=>{spawn(process.execPath,["-e",'setTimeout(()=>require("node:fs").writeFileSync(process.argv[1],"alive"),3500);setInterval(()=>{},1000)',${JSON.stringify(nmark)}],{stdio:"ignore"});await new Promise(()=>{});});\n`);
      stage("nested CLI probe deadline control");
      const before = cliProblems.length;
      const nested = probe([fileURLToPath(import.meta.url), "--root", root, "--target", "scripts/nesthang.test.mjs", "--sha256", shaN, "--cases", "1", "--timeout-ms", "60000"], 2500);
      // This control EXPECTS exactly one problem: the inner target group outliving its killed probe. Only that
      // one entry is taken out of the shared debt; anything else (another survivor, an ownership-unknown
      // entry) stays in cliProblems and fails the aggregate check below.
      const { survivorOnly, unexpected } = splitNestedDebt(cliProblems.splice(before));
      cliProblems.push(...unexpected);
      const nestedNamed = survivorOnly.join(" | ");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4000);
      check("nested: a killed CLI probe's inner target group is found through the ledger, closed and named; nothing survives",
        nested.status === SUP_EXIT.timeout && survivorOnly.length === 1 && unexpected.length === 0 && !existsSync(nmark), `status=${nested.status} named=${nestedNamed} unexpected=${unexpected.join(" | ")} survivor=${existsSync(nmark)}`);
      // ownership metadata fails closed. (a) an unwritable ledger: the supervisor refuses before spawning, so
      // nothing starts, and the missing ledger reads as unknown ownership, not clean.
      const fmark = join(tmp, "ledger-refused-ran");
      const writer = `require("node:fs").writeFileSync(${JSON.stringify(fmark)},"ran")`;
      stage("failed ledger control");
      const badLedger = join(tmp, "no-such-dir", "ledger");
      const fr = runSupervisedCommand(["-e", writer], { cwd: root, env: { ...process.env, SG_LBR_GROUP_LEDGER: badLedger }, timeoutMs: clamp(10_000) });
      const fp = settleGroupLedger(badLedger);
      check("ledger: an unwritable ledger refuses the spawn (nothing runs) and never settles clean",
        fr.status === SUP_EXIT.unverified && /ownership ledger unwritable before spawn/.test(fr.stderr) && !existsSync(fmark) && fp.length > 0 && /missing: ownership unknown/.test(fp.join(" ")), `status=${fr.status} stderr=${fr.stderr.trim().slice(0, 160)} ran=${existsSync(fmark)} settle=${fp.join("|")}`);
      // (b) partial metadata: a real probe's ledger also holds an intent with no group (a supervisor killed
      // between spawn and record). The real groups are still closed; the orphan intent is named, not ignored.
      const pLedger = join(tmp, "ledger-partial");
      writeFileSync(pLedger, "intent 424242\n");
      stage("partial ledger control");
      const pr = runSupervisedCommand(["-e", "setTimeout(()=>{},50)"], { cwd: root, env: { ...process.env, SG_LBR_GROUP_LEDGER: pLedger }, timeoutMs: clamp(10_000) });
      const pp = settleGroupLedger(pLedger);
      const realGroup = /^group ([0-9]+) [0-9]+$/m.exec(readFileSync(pLedger, "utf8"));
      check("ledger: an intent with no group is unknown ownership while the real recorded group is still settled empty",
        pr.status === 0 && pr.settled === null && realGroup && groupState(Number(realGroup[1]), { readdirSync, readFileSync }, process.platform) === "empty"
          && pp.length === 1 && /supervisor 424242 recorded intent but no group: ownership unknown/.test(pp[0]), `status=${pr.status} settled=${pr.settled} settle=${pp.join("|")}`);
      // (c) missing metadata: a ledger removed before settlement is unknown ownership, never a clean closure;
      //     a malformed line is named too.
      stage("missing ledger control");
      const mLedger = join(tmp, "ledger-missing");
      const mr = runSupervisedCommand(["-e", "setTimeout(()=>{},50)"], { cwd: root, env: { ...process.env, SG_LBR_GROUP_LEDGER: mLedger }, timeoutMs: clamp(10_000) });
      rmSync(mLedger, { force: true });
      const mp = settleGroupLedger(mLedger);
      writeFileSync(join(tmp, "ledger-junk"), "group 12x\n");
      check("ledger: a missing ledger or a malformed line is reported, never read as clean",
        mr.status === 0 && mp.length === 1 && /missing: ownership unknown/.test(mp[0]) && /malformed/.test(settleGroupLedger(join(tmp, "ledger-junk")).join(" ")), `status=${mr.status} settle=${mp.join("|")}`);
      // (d) completions without intent and conflicting entries are UNKNOWN and are never signalled: a live group
      //     this test owns, recorded with no intent, must still be alive after settlement (the test then closes it).
      const orphan = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { detached: true, stdio: "ignore" });
      const oLedger = join(tmp, "ledger-orphans");
      writeFileSync(oLedger, `group ${orphan.pid} 515151\nnogroup 616161\nintent 717171\ngroup ${orphan.pid} 717171\nnogroup 717171\n`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
      const op = settleGroupLedger(oLedger);
      const orphanAlive = groupState(orphan.pid, { readdirSync, readFileSync }, process.platform) === "alive";
      try { process.kill(-orphan.pid, "SIGKILL"); } catch {}
      check("ledger: GROUP or NOGROUP without intent, and an intent with two completions, are unknown and nothing they name is signalled",
        orphanAlive && op.length === 3 && op.some((p) => /group [0-9]+ recorded by supervisor 515151 with no intent/.test(p))
          && op.some((p) => /nogroup recorded by supervisor 616161 with no intent/.test(p)) && op.some((p) => /supervisor 717171 has 1 intent\(s\) and 2 completion\(s\)/.test(p)),
        `alive=${orphanAlive} settle=${op.join(" | ")}`);
      // (d2) an invalid supervisor id (0, 1, a leading zero, an unsafe number) never pairs or admits cleanup:
      //      a live group this test owns, named under supervisor 0, is still alive afterwards.
      const zero = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { detached: true, stdio: "ignore" });
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
      const zLedger = join(tmp, "ledger-zero");
      writeFileSync(zLedger, `intent 0\ngroup ${zero.pid} 0\n`);
      const zp = settleGroupLedger(zLedger);
      const zeroAlive = groupState(zero.pid, { readdirSync, readFileSync }, process.platform) === "alive";
      try { process.kill(-zero.pid, "SIGKILL"); } catch {}
      const nLedger = join(tmp, "ledger-zero-nogroup");
      writeFileSync(nLedger, "intent 0\nnogroup 0\nintent 1\nnogroup 1\nintent 0123\nnogroup 0123\nintent 99999999999999999999\nnogroup 99999999999999999999\nintent 2147483648\nnogroup 2147483648\n");
      const np = settleGroupLedger(nLedger);
      // range edges: 2147483647 (0x7fffffff) is a valid id and pairs; a group id of 2147483648 under a valid
      // supervisor is refused before admission (that supervisor's intent is then left unmatched).
      const eLedger = join(tmp, "ledger-range-edges");
      writeFileSync(eLedger, "intent 2147483647\nnogroup 2147483647\nintent 4242\ngroup 2147483648 4242\n");
      const ep = settleGroupLedger(eLedger);
      check("ledger: ids outside 2..0x7fffffff (0, 1, 2147483648), leading-zero or unsafe never pair or admit cleanup; an own live group named under 0 is untouched",
        zeroAlive && zp.length === 2 && zp.every((x) => /supervisor id invalid/.test(x)) && np.length === 10 && np.every((x) => /supervisor id invalid/.test(x))
          && ep.length === 2 && ep.some((x) => /group id invalid \(2147483648\)/.test(x)) && ep.some((x) => /supervisor 4242 recorded intent but no group/.test(x)),
        `alive=${zeroAlive} zero=${zp.join(" | ")} n=${np.length} edges=${ep.join(" | ")}`);
      // (e) mixed debt: the nested control's splitter keeps any entry beyond the one permitted survivor.
      const mixed = splitNestedDebt(["group 4242 outlived its probe; killed and now empty", "supervisor 818181 recorded intent but no group: ownership unknown"]);
      const twoSurvivors = splitNestedDebt(["group 1 outlived its probe; killed and now empty", "group 2 outlived its probe; killed and now empty"]);
      check("nested: one permitted survivor is taken; any other debt (an ownership-unknown entry, a second survivor) is kept",
        mixed.survivorOnly.length === 1 && mixed.unexpected.length === 1 && /818181/.test(mixed.unexpected[0])
          && twoSurvivors.survivorOnly.length === 0 && twoSurvivors.unexpected.length === 2, JSON.stringify({ mixed, twoSurvivors }));
      // multi-target budget: two targets of ~1.2 s under a 2 s budget; the SECOND must get only what remains.
      const mrepo = join(tmp, "mrepo");
      mkdirSync(mrepo);
      const slow = `${HEAD}test("s",async()=>{await new Promise((r)=>setTimeout(r,1200));});\n`;
      mk(mrepo, "scripts/m/a.test.mjs", slow); mk(mrepo, "scripts/m/b.test.mjs", slow);
      scratchGit(mrepo, ["init", "-q"], { timeout: clamp(GIT_PROBE_TIMEOUT_MS) });
      scratchGit(mrepo, ["add", "-A"], { timeout: clamp(GIT_PROBE_TIMEOUT_MS) });
      stage("multi-target budget control");
      const mb = makeBudget({ totalMs: 2000, now: nowMs, write: () => {}, nextCase: () => 0 });
      const rw = process.stdout.write.bind(process.stdout);
      process.stdout.write = () => true;
      let ms2, exhausted = null;
      // On a slow host the first target can spend the whole 2 s; runSuite then refuses the second outright
      // (BudgetExhausted). That is the other bounded outcome, not a failure of the control.
      try { ms2 = runSuite({ root: mrepo, dir: "scripts/m", bound: mb.clamp }); }
      catch (e) { if (!(e instanceof BudgetExhausted)) throw e; exhausted = e; }
      finally { process.stdout.write = rw; }
      check("budget reaches inside runSuite: the second target is cut to what remains, or refused once it is spent, never run past the budget",
        (exhausted ? true : ms2.code === 1 && /timed out after [0-9]+ ms/.test(ms2.reason ?? "")) && mb.elapsed() < 2000 + 4000,
        `${mb.elapsed()}ms ${exhausted ? `refused: ${exhausted.message}` : JSON.stringify(ms2)}`);
      // budget + progress: the case line is written before the call, labels are bounded, a spent budget refuses.
      const lines = [];
      let clock = 0;
      const b = makeBudget({ totalMs: 100, now: () => clock, write: (l) => lines.push(l), nextCase: () => 7 });
      b.stage("cli --target scripts/a.test.mjs\n\u0007" + "x".repeat(400));
      check("progress: the case id and a bounded, safe label are written before the blocking call", lines.length === 1 && /^SG_LBR_CASE 7 cli --target scripts\/a\.test\.mjs\?\?x+\n$/.test(lines[0]) && lines[0].length <= "SG_LBR_CASE 7 ".length + CASE_LABEL_MAX + 1, JSON.stringify(lines[0]?.slice(0, 80)));
      let clampRefused = null;
      try { clock = 100; b.clamp(10_000); } catch (e) { clampRefused = e; }
      clock = 0;
      check("budget: clamp never raises a bound, gives exactly what remains, and REFUSES at expiry (no nominal 1 ms)", b.clamp(50) === 50 && b.clamp(10_000) === 100 && (clock = 99, b.clamp(10_000)) === 1 && clampRefused instanceof BudgetExhausted);
      clock = 100;
      let refused = null;
      try { b.stage("late call"); } catch (e) { refused = e; }
      check("budget: once spent, the next stage refuses (BudgetExhausted) and writes nothing", refused instanceof BudgetExhausted && /exhausted before case 7: late call/.test(refused.message) && lines.length === 1, String(refused));
      // The whole self-test on a clock that is already spent (#427): the budget starts at 0 and every later
      // read is past it, so the first stage refuses. It must say INCONCLUSIVE and must still not pass.
      let reads = 0, spentOut = "", spentErr = "";
      const spentOk = selfTest({
        minAllowlisted,
        now: () => (reads++ === 0 ? 0 : SELF_TEST_BUDGET_MS),
        out: (t) => { spentOut += t; },
        err: (t) => { spentErr += t; },
      });
      check("budget: a self-test whose budget is already spent ends with the INCONCLUSIVE summary and does not pass",
        spentOk === false && spentOut.endsWith(`\nINCONCLUSIVE: budget of ${SELF_TEST_BUDGET_MS} ms spent before case 1\n`) && !/SELF-TEST MISS/.test(spentErr),
        JSON.stringify({ spentOk, spentOut, spentErr }));
      // INCONCLUSIVE never hides a real miss, and never appears when the budget held.
      const many = (n) => Array.from({ length: n }, (_, i) => ({ name: `case ${i + 1}`, ok: true, detail: "" }));
      const miss = { name: "a real miss", ok: false, detail: "" };
      const missAndSpent = selfTestVerdict([...many(SELF_TEST_MIN_CASES), miss], refused);
      check("budget: a real miss before the budget ran out is reported as a miss, not as INCONCLUSIVE",
        !missAndSpent.ok && /SELF-TEST MISS: a real miss/.test(missAndSpent.err) && /SELF-TEST MISS: self-test budget of 100 ms/.test(missAndSpent.err) && !/INCONCLUSIVE/.test(missAndSpent.out), JSON.stringify(missAndSpent));
      const spentLate = selfTestVerdict(many(SELF_TEST_MIN_CASES), refused);
      check("budget: a spent budget never passes, even when every case that ran passed and the case floor is met",
        !spentLate.ok && /\nINCONCLUSIVE: budget of 100 ms spent before case 7\n$/.test(spentLate.out), JSON.stringify(spentLate));
      const clean = selfTestVerdict(many(SELF_TEST_MIN_CASES), null);
      check("budget: a run inside its budget passes and prints no INCONCLUSIVE line", clean.ok && clean.err === "" && !/INCONCLUSIVE/.test(clean.out), JSON.stringify(clean));
    }

    // 14 derived floors on the REAL tree: the allowlist must still match real tests
    stage("countAllowlisted real tree");
    const found = countAllowlisted(REPO_ROOT, clamp(GIT_PROBE_TIMEOUT_MS));
    check(`real tree: allowlist matches >= ${minAllowlisted} tracked test files (found ${found})`, found >= minAllowlisted);
    check(`self-test ran >= ${SELF_TEST_MIN_CASES} cases`, results.length + 1 >= SELF_TEST_MIN_CASES);
    check(`self-test finished inside its ${SELF_TEST_BUDGET_MS} ms budget (${budget.elapsed()} ms)`, budget.remaining() > 0);
  } catch (e) {
    if (!(e instanceof BudgetExhausted)) throw e;
    budgetStop = e;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  const verdict = selfTestVerdict(results, budgetStop);
  err(verdict.err);
  out(verdict.out);
  return verdict.ok;
}

// ---------- CLI ----------

const VALUE_FLAGS = new Set(["--suite", "--target", "--sha256", "--cases", "--base", "--head", "--root", "--timeout-ms", "--max-output-bytes", "--min-allowlisted"]);
const BOOL_FLAGS = new Set(["--changed", "--base-optional", "--self-test"]);

function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    const f = argv[i];
    if (BOOL_FLAGS.has(f)) { a[f] = true; continue; }
    if (!VALUE_FLAGS.has(f)) return { error: `unknown argument ${JSON.stringify(f)}` };
    if (f in a) return { error: `${f} given twice` };
    if (i + 1 >= argv.length) return { error: `${f} needs a value` };
    a[f] = argv[++i];
  }
  return { a };
}

const intArg = (v, name, lo, hi) => {
  if (!/^\d+$/.test(String(v))) throw new Error(`${name} must be a non-negative integer`);
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < lo || n > hi) throw new Error(`${name} must be between ${lo} and ${hi}`);
  return n;
};

function main(argv) {
  const usage = (m) => { process.stderr.write(`check-local-build-regressions: ${m}\n`); return 2; };
  const { a, error } = parseArgs(argv);
  if (error) return usage(error);
  let timeoutMs, maxBytes, minAllow, cases;
  try {
    timeoutMs = a["--timeout-ms"] === undefined ? DEFAULT_TIMEOUT_MS : intArg(a["--timeout-ms"], "--timeout-ms", 100, MAX_TIMEOUT_MS);
    maxBytes = a["--max-output-bytes"] === undefined ? DEFAULT_MAX_OUTPUT_BYTES : intArg(a["--max-output-bytes"], "--max-output-bytes", 1024, MAX_MAX_OUTPUT_BYTES);
    minAllow = a["--min-allowlisted"] === undefined ? DEFAULT_MIN_ALLOWLISTED : intArg(a["--min-allowlisted"], "--min-allowlisted", 0, 1_000_000);
    if (a["--cases"] !== undefined) cases = intArg(a["--cases"], "--cases", 1, 1_000_000);
  } catch (e) { return usage(e.message); }
  if (minAllow < 1) return usage("--min-allowlisted floor must be >= 1 (a floor of 0 would let a scan that finds nothing pass)");
  const modes = ["--self-test", "--changed", "--target", "--suite"].filter((m) => a[m] !== undefined);
  if (modes.length !== 1) return usage("choose exactly one of --target, --changed, --suite, --self-test");
  const root = a["--root"] ? resolve(a["--root"]) : REPO_ROOT;
  try { realpathSync(root); } catch { return usage("repository root unreadable"); }

  if (a["--self-test"]) return selfTest({ minAllowlisted: minAllow }) ? 0 : 1;
  if (a["--changed"]) {
    if (a["--sha256"] || a["--cases"] || a["--target"]) return usage("--changed takes no --target/--sha256/--cases");
    const d = discover({ root, base: a["--base"], head: a["--head"], baseOptional: !!a["--base-optional"], timeoutMs, maxBytes });
    if (d.code !== 0) process.stderr.write(`FAIL: ${d.reason}\n`);
    return d.code;
  }
  if (a["--suite"] !== undefined) {
    if (a["--sha256"] || a["--cases"] || a["--base"] || a["--head"] || a["--base-optional"]) return usage("--suite takes no --sha256/--cases/--base/--head/--base-optional");
    const r = runSuite({ root, dir: a["--suite"], timeoutMs, maxBytes });
    if (r.code !== 0) process.stderr.write(`FAIL: ${r.reason}\n`);
    return r.code;
  }
  if (a["--sha256"] === undefined || cases === undefined) return usage("--target needs --sha256 and --cases");
  if (a["--base"] || a["--head"] || a["--base-optional"]) return usage("--target takes no --base/--head/--base-optional");
  const r = runTarget({ root, rel: a["--target"], sha256: a["--sha256"], cases, timeoutMs, maxBytes });
  if (!r.ok) { process.stderr.write(`FAIL: ${r.reason}\n`); return 1; }
  process.stdout.write(`${JSON.stringify(r.record)}\n`);
  return 0;
}

if (isMainModule(process.argv[1], import.meta.url)) process.exitCode = main(process.argv.slice(2));
