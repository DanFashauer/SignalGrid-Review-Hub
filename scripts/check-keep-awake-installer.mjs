#!/usr/bin/env node
// =============================================================================
// check-keep-awake-installer.mjs — scripts/mac/install-keep-awake.sh never claims an
// uninstall it did not verify.
//
// Codex review of #2550: `--uninstall` discarded a failed `launchctl bootout`, deleted the
// plist and printed "the Mac sleeps normally again" with exit 0, while the KeepAlive
// caffeinate job could still be loaded. The fix reads the loaded state back; this proves it.
//
// It runs the REAL installer under bash with `uname`, `id` and `launchctl` replaced by
// exported shell functions, and HOME pointed at a temporary directory. No launchd state is
// read or changed, and nothing outside the temporary directory is written.
//
//   node scripts/check-keep-awake-installer.mjs            the three scenarios against the real script
//   node scripts/check-keep-awake-installer.mjs --self-test   the same, plus a mutant that must fail
// =============================================================================
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(repo, "scripts/mac/install-keep-awake.sh");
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

const real = readFileSync(SCRIPT, "utf8");
const failures = judge(real);
if (process.argv.includes("--self-test")) {
  // The pre-fix behaviour: discard the bootout result, delete, claim success.
  const mutant = real.replace(/    # The not-found answer[\s\S]*?\n    fi\n    echo "removed/, '    rm -f "$PLIST"\n    echo "removed');
  if (mutant === real) failures.push("self-test could not build the unverified-uninstall mutant: the readback block was not found");
  else if (judge(mutant).length === 0) failures.push("the unverified-uninstall mutant passed: this check cannot fail");
}
for (const f of failures) console.error(`FAIL ${f}`);
console.log(failures.length === 0
  ? `keep-awake installer check passed: a stuck agent, and one whose readback is unavailable, fail --uninstall and keep their plist; removed and never-installed agents uninstall cleanly${process.argv.includes("--self-test") ? "; the unverified-uninstall mutant fails" : ""}.`
  : `keep-awake installer check FAILED: ${failures.length} problem(s).`);
process.exit(failures.length === 0 ? 0 : 1);
