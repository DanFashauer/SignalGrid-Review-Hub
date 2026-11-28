#!/usr/bin/env node
// =============================================================================
// check-keep-awake-installer.mjs — scripts/mac/install-keep-awake.sh never claims an
// uninstall it did not verify.
//
// Codex review of #2550 (split out as its own PR, review 6014937235): `--uninstall` discarded a failed `launchctl bootout`, deleted the
// plist and printed "the Mac sleeps normally again" with exit 0, while the KeepAlive
// caffeinate job could still be loaded. The fix reads the loaded state back; this proves it.
//
// Two further findings are held here: `--status` reports ABSENCE only on launchctl's exact
// not-found answer (anything else is UNKNOWN, non-zero, no install advice), and an install
// writes a staged plist with every step checked before any launchctl call.
//
// It runs the REAL installer under bash with `uname`, `id` and `launchctl` replaced by
// exported shell functions, and HOME pointed at a temporary directory. No launchd state is
// read or changed, and nothing outside the temporary directory is written.
//
//   node scripts/check-keep-awake-installer.mjs            the three scenarios against the real script
//   node scripts/check-keep-awake-installer.mjs --self-test   the same, plus a mutant that must fail
// =============================================================================
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = process.env.KEEP_AWAKE_SCRIPT || join(repo, "scripts/mac/install-keep-awake.sh");
const LABEL = "com.signalgrid.keep-awake";

/** Run `script --uninstall` in a scenario. stuck: bootout fails and the agent stays loaded. */
function uninstall(scriptText, scenario) {
  const home = mkdtempSync(join(tmpdir(), "keep-awake-"));
  try {
    mkdirSync(join(home, "Library/LaunchAgents"), { recursive: true });
    const plist = join(home, "Library/LaunchAgents", `${LABEL}.plist`);
    if (scenario !== "absent") writeFileSync(plist, "<plist/>");
    const script = join(home, "installer.sh");
    writeFileSync(script, scriptText);
    const prelude = [
      'uname(){ echo Darwin; }',
      'id(){ echo 501; }',
      // The not-found dialect is the retained macOS absence read (#2550 7085676769).
      'nf(){ printf \'Bad request.\\nCould not find service "%s" in domain for user gui: %s\\n\' "$1" "$2" >&2; }',
      'rm(){ [ "$SCEN" = rmfailure ] && return 5; command rm "$@"; }',
      'launchctl(){ case "$1" in bootout) case "$SCEN" in stuck|unreadable) return 5;; esac; return 0;; print) case "$SCEN" in stuck) return 0;; unreadable) echo "launchctl: command not found" >&2; return 127;; permission) echo "Operation not permitted" >&2; return 1;; silent113) return 113;; foreignlabel) nf com.other.agent 501; return 113;; foreignuid) nf com.signalgrid.keep-awake 502; return 113;; extraerror) nf com.signalgrid.keep-awake 501; echo "additional unknown failure" >&2; return 113;; *) nf com.signalgrid.keep-awake 501; return 113;; esac;; esac; return 0; }',
      "export -f uname id launchctl nf rm",
      `bash ${JSON.stringify(script)} --uninstall`,
    ].join("\n");
    const r = spawnSync("bash", ["-c", prelude], { encoding: "utf8", env: { ...process.env, HOME: home, SCEN: scenario }, timeout: 20000 });
    return { status: r.status, plistKept: existsSync(plist), out: `${r.stdout}${r.stderr}` };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

function judge(scriptText) {
  const failures = [];
  const stuck = uninstall(scriptText, "stuck");
  if (stuck.status === 0) failures.push(`bootout failed and the agent stayed loaded, yet --uninstall exited 0 (${stuck.out.trim().slice(0, 120)})`);
  if (!stuck.plistKept) failures.push("bootout failed and the agent stayed loaded, yet the plist was deleted (no retry possible)");
  // Codex Cloud follow-up on #2550: bootout failed and the readback itself is unavailable (127).
  const unreadable = uninstall(scriptText, "unreadable");
  if (unreadable.status === 0) failures.push(`bootout failed and the readback was unavailable, yet --uninstall exited 0 (${unreadable.out.trim().slice(0, 120)})`);
  if (!unreadable.plistKept) failures.push("bootout failed and the readback was unavailable, yet the plist was deleted");
  for (const scen of ["permission", "silent113", "foreignlabel", "foreignuid", "extraerror", "rmfailure"]) {
    const r = uninstall(scriptText, scen);
    if (r.status === 0) failures.push(`a ${scen} readback is not proof of removal, yet --uninstall exited 0 (${r.out.trim().slice(0, 120)})`);
    if (scen !== "rmfailure" && !r.plistKept) failures.push(`a ${scen} readback is not proof of removal, yet the plist was deleted`);
  }
  const gone = uninstall(scriptText, "gone");
  if (gone.status !== 0 || gone.plistKept) failures.push(`a successful bootout must remove the plist and exit 0 (status ${gone.status}, plist kept ${gone.plistKept})`);
  const absent = uninstall(scriptText, "absent");
  if (absent.status !== 0) failures.push(`an agent that was never installed must uninstall cleanly (status ${absent.status})`);
  return failures;
}

const NF = 'nf(){ printf \'Bad request.\\nCould not find service "%s" in domain for user gui: %s\\n\' "$1" "$2" >&2; }';

/** Run `script --status` with `launchctl print` answering as the scenario says. */
function status(scriptText, scenario) {
  const home = mkdtempSync(join(tmpdir(), "keep-awake-"));
  try {
    const script = join(home, "installer.sh");
    writeFileSync(script, scriptText);
    const prelude = [
      "uname(){ echo Darwin; }",
      "id(){ echo 501; }",
      NF,
      'pgrep(){ return 1; }',
      'launchctl(){ case "$SCEN" in loaded) return 0;; absent) nf com.signalgrid.keep-awake 501; return 113;; unavailable) echo "launchctl: command not found" >&2; return 127;; permission) echo "Operation not permitted" >&2; return 1;; silent113) return 113;; esac; }',
      "export -f uname id launchctl nf pgrep",
      `bash ${JSON.stringify(script)} --status`,
    ].join("\n");
    const r = spawnSync("bash", ["-c", prelude], { encoding: "utf8", env: { ...process.env, HOME: home, SCEN: scenario }, timeout: 20000 });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

const OLD_PLIST = "<plist>OLD-VALID-CONTENT</plist>\n";

/**
 * Run a plain install. launchctl is a recorder: every call is appended to $LOG.
 * scenario: writable | blocked (existing 0444 plist in a 0555 dir) | tmpfail | mvfail | mkdirfail.
 * As root, chmod blocks nothing, so `blocked` also fails mktemp by mock there; `enforced` says which.
 */
function install(scriptText, scenario) {
  const home = mkdtempSync(join(tmpdir(), "keep-awake-"));
  const dir = join(home, "Library/LaunchAgents");
  const plist = join(dir, `${LABEL}.plist`);
  try {
    if (scenario !== "mkdirfail") {
      mkdirSync(dir, { recursive: true });
      if (scenario !== "fresh") writeFileSync(plist, OLD_PLIST);
    } else {
      // Library exists as a plain FILE, so `mkdir -p` cannot succeed on any user.
      mkdirSync(join(home, "Library"));
      writeFileSync(dir, "not a directory");
    }
    const log = join(home, "launchctl.log");
    writeFileSync(log, "");
    const script = join(home, "installer.sh");
    writeFileSync(script, scriptText);
    let enforced = "real";
    if (scenario === "blocked") {
      chmodSync(plist, 0o444);
      chmodSync(dir, 0o555);
      if (process.getuid && process.getuid() === 0) enforced = "mock";
    }
    const prelude = [
      "uname(){ echo Darwin; }",
      "id(){ echo 501; }",
      'launchctl(){ echo "launchctl $*" >> "$LOG"; return 0; }',
      'mktemp(){ case "$SCEN$ROOTMOCK" in tmpfail|blockedmock) return 1;; esac; command mktemp "$@"; }',
      'mv(){ [ "$SCEN" = mvfail ] && return 1; command mv "$@"; }',
      "export -f uname id launchctl mktemp mv",
      `bash ${JSON.stringify(script)}`,
    ].join("\n");
    const r = spawnSync("bash", ["-c", prelude], {
      encoding: "utf8",
      env: { ...process.env, HOME: home, SCEN: scenario, LOG: log, ROOTMOCK: enforced === "mock" ? "mock" : "" },
      timeout: 20000,
    });
    if (scenario === "blocked") { chmodSync(dir, 0o755); chmodSync(plist, 0o644); }
    const content = existsSync(plist) ? readFileSync(plist, "utf8") : null;
    return { status: r.status, calls: readFileSync(log, "utf8").split("\n").filter(Boolean), content, out: `${r.stdout}${r.stderr}`, enforced, plist };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

function judgeStatus(scriptText) {
  const failures = [];
  const loaded = status(scriptText, "loaded");
  if (loaded.status !== 0 || !/is loaded/.test(loaded.out)) failures.push(`--status with a loaded agent must say loaded and exit 0 (status ${loaded.status}: ${loaded.out.trim().slice(0, 100)})`);
  const absent = status(scriptText, "absent");
  if (absent.status !== 1 || !/NOT loaded/.test(absent.out)) failures.push(`--status with launchctl's exact not-found answer must say NOT loaded and exit 1 (status ${absent.status}: ${absent.out.trim().slice(0, 100)})`);
  for (const scen of ["unavailable", "permission", "silent113"]) {
    const r = status(scriptText, scen);
    if (r.status === 0) failures.push(`--status on a ${scen} launchctl answer exited 0`);
    if (!/UNKNOWN/.test(r.out)) failures.push(`--status on a ${scen} launchctl answer did not report UNKNOWN (${r.out.trim().slice(0, 100)})`);
    if (/run:|NOT loaded|install/i.test(r.out)) failures.push(`--status on a ${scen} launchctl answer claimed absence or recommended an install (${r.out.trim().slice(0, 100)})`);
  }
  return failures;
}

function judgeInstall(scriptText) {
  const failures = [];
  for (const scen of ["blocked", "tmpfail", "mvfail", "mkdirfail"]) {
    const r = install(scriptText, scen);
    if (r.status !== 1) failures.push(`install with a ${scen} write must exit 1 (status ${r.status}: ${r.out.trim().slice(0, 100)})`);
    if (r.calls.length > 0) failures.push(`install with a ${scen} write still called launchctl: ${r.calls.join(" | ")}`);
    if (scen !== "mkdirfail" && r.content !== OLD_PLIST) failures.push(`install with a ${scen} write changed the existing plist (${JSON.stringify(r.content)})`);
    if (/^installed /m.test(r.out)) failures.push(`install with a ${scen} write claimed it installed`);
  }
  const ok = install(scriptText, "writable");
  if (ok.status !== 0) failures.push(`install into a writable home must exit 0 (status ${ok.status}: ${ok.out.trim().slice(0, 100)})`);
  if (!ok.calls.some((c) => c.startsWith("launchctl bootstrap ") && c.endsWith(ok.plist))) failures.push(`a writable install must bootstrap the new plist (calls: ${ok.calls.join(" | ")})`);
  if (ok.content === null || !ok.content.includes("caffeinate") || ok.content === OLD_PLIST) failures.push("a writable install must replace the plist with the new content");
  return failures;
}

const real = readFileSync(SCRIPT, "utf8");
const failures = [...judge(real), ...judgeStatus(real), ...judgeInstall(real)];
if (process.argv.includes("--self-test")) {
  // The pre-fix behaviour: discard the bootout result, delete, claim success.
  const mutant = real.replace(/    # The not-found answer[\s\S]*?\n    fi\n    echo "removed/, '    rm -f "$PLIST"\n    echo "removed');
  if (mutant === real) failures.push("self-test could not build the unverified-uninstall mutant: the readback block was not found");
  else if (judge(mutant).length === 0) failures.push("the unverified-uninstall mutant passed: this check cannot fail");
  // The pre-fix --status: any non-zero launchctl print means "NOT loaded".
  const statusMutant = real.replace(/  --status\)[\s\S]*?\n    ;;\n/, '  --status)\n    if launchctl print "gui/$UID_NUM/$LABEL" >/dev/null 2>&1; then\n      echo "$LABEL is loaded"\n      exit 0\n    else\n      echo "$LABEL is NOT loaded — run: bash scripts/mac/install-keep-awake.sh"\n      exit 1\n    fi\n    ;;\n');
  if (statusMutant === real) failures.push("self-test could not build the old --status mutant");
  else if (judgeStatus(statusMutant).length === 0) failures.push("the old --status mutant passed: this check cannot fail");
  // The pre-fix install: unchecked mkdir and unchecked direct heredoc write, then launchctl anyway.
  const xml = real.match(/<\?xml[\s\S]*?<\/plist>\n/);
  const writeMutant = xml && real.replace(/# Stage the plist[\s\S]*?\n_tmp=""\n/, `mkdir -p "$HOME/Library/LaunchAgents"\ncat > "$PLIST" <<PLIST_EOF\n${xml[0]}PLIST_EOF\n`);
  if (!writeMutant || writeMutant === real) failures.push("self-test could not build the unchecked-write mutant");
  else if (judgeInstall(writeMutant).length === 0) failures.push("the unchecked-write mutant passed: this check cannot fail");
}
for (const f of failures) console.error(`FAIL ${f}`);
console.log(failures.length === 0
  ? `keep-awake installer check passed: --status reports loaded, absent or UNKNOWN truthfully; a failed plist write never reaches launchctl and leaves the old plist; a stuck agent, and one whose readback is unavailable, fail --uninstall and keep their plist; removed and never-installed agents uninstall cleanly${process.argv.includes("--self-test") ? "; the unverified-uninstall, old --status and unchecked-write mutants fail" : ""}.`
  : `keep-awake installer check FAILED: ${failures.length} problem(s).`);
process.exit(failures.length === 0 ? 0 : 1);
