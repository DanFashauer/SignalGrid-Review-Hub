// Linux Cloud qualification shares the EXISTING host-verification inode. Mac admission
// remains with its pinned host wrappers; this is not a replacement for their custody,
// health, teardown or local-model policy. No CLI/environment override selects a lock.
import { spawnSync } from "node:child_process";
import { fstatSync, readFileSync, statSync } from "node:fs";
import { constants, userInfo } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scripts = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const inheritedStdio = [0, 1, 2, "ignore", "ignore", "ignore", "ignore", "ignore", "ignore", 9];

// A marker never grants admission. Check the canonical inode AND the kernel lock:
// an independent open must be busy while the inherited open description can take
// the same nonblocking lock. Never LOCK_UN an inherited description. Missing,
// unrelated or unlocked FD 9 is not reentrancy. Another holder's FD is never opened.
function inheritedLease(lockPath) {
  let fd, path;
  try { fd = fstatSync(9, { bigint: true }); } catch { return false; }
  try { path = statSync(lockPath, { bigint: true }); } catch { return false; }
  if (!fd.isFile() || fd.dev !== path.dev || fd.ino !== path.ino) return false;
  const probe = spawnSync("perl", ["-MFcntl=:flock", "-e", `
    open(my $owned, "+<&=9") or exit 2;
    open(my $probe, ">>", $ARGV[0]) or exit 2;
    my @a = stat($owned); my @b = stat($probe);
    @a && @b && $a[0] == $b[0] && $a[1] == $b[1] or exit 2;
    if (flock($probe, LOCK_EX|LOCK_NB)) { exit 3; }
    $!{EWOULDBLOCK} || $!{EAGAIN} or exit 2;
    flock($owned, LOCK_EX|LOCK_NB) or exit 2;
    exit 0;
  `, lockPath], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe", ...Array(6).fill("ignore"), 9] });
  if (probe.status === 0) return true;
  if (probe.status === 3) return false;
  throw new Error("inherited host reservation could not be verified");
}

/** Mandatory before a Linux Cloud entrypoint starts work. Options are OWN
 * fixture seams only; production callers supply none. userInfo reads the actual
 * account home, not a scratch HOME/TMPDIR or the checkout. All worktrees share it.
 * A held lease exits 75 without starting work; it is not a green qualification.
 */
export function ensureCloudQualificationLease({
  lockPath = resolve(userInfo().homedir, "Library/Caches/signalgrid/host-verification.lock"),
  helper = resolve(scripts, "mac/host-verification-lock.sh"),
  guardianSource = resolve(scripts, "mac/ci-host-verification.sh"),
  platform = process.platform,
} = {}) {
  if (platform !== "linux") return;
  try {
    const inherited = inheritedLease(lockPath);
    if (inherited && process.env.SG_CLOUD_QUALIFICATION_CHILD === "1") return;
    if (!inherited && process.env.SG_CLOUD_QUALIFICATION_CHILD === "1") {
      throw new Error("qualification child lost its inherited host reservation");
    }
    // Load ONLY the existing guardian function, not the CI entrypoint/admission,
    // brain observer or teardown. Source drift refuses rather than executing more.
    const source = readFileSync(guardianSource, "utf8");
    const functions = [...source.matchAll(/^ci_capped\(\) \{\n[\s\S]*?^\}\n/gm)];
    if (functions.length !== 1) throw new Error("exact existing guardian function unavailable");
    const guardian = functions[0][0];
    // The guardian retains the lease after runner exit and positively joins its
    // OWN descendants. No new work timeout replaces the caller's existing bound.
    const child = spawnSync("/bin/bash", ["--noprofile", "--norc", "-c", `
      . "$1" || exit 2
      if [ "$4" = fresh ]; then
        sg_host_verify_acquire "$2"
        admission=$?
        if [ "$admission" != 0 ]; then
          echo "cloud qualification: $SG_VERIFY_LOCK_REASON (exit $admission); no qualification ran" >&2
          exit "$admission"
        fi
      fi
      eval "$3" || exit 2
      shift 4
      export SG_CLOUD_QUALIFICATION_CHILD=1
      ci_capped 0 --qualification-lease "$@"
    `, "cloud-qualification", helper, lockPath, guardian, inherited ? "inherited" : "fresh", process.execPath, ...process.execArgv, ...process.argv.slice(1)], { stdio: inherited ? inheritedStdio : "inherit" });
    if (child.error) throw child.error;
    process.exit(child.status ?? (child.signal ? 128 + (constants.signals[child.signal] ?? 1) : 1));
  } catch (error) {
    console.error(`cloud qualification: refused: ${error.message}`);
    process.exit(2);
  }
}

// Only the two direct qualification children of verify-all inherit the lease.
// Ordinary proof/observer children keep Node's default closed extra descriptors.
export function qualificationStdio(platform = process.platform) {
  return platform === "linux" ? [...inheritedStdio] : "inherit";
}
