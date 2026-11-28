// Two read-only observations the Mac tick's heartbeat could not make, folded into the one line
// scripts/check-raised-hands.mjs --tick-summary already hands the tick:
//
//   publication=<current|stale:<file>|not-activated|switched-off|unknown>
//       whether the private brain-publication activation still matches the files it pins
//       (scripts/lib/brain-activation-check.mjs). The tick itself only says "brain publication
//       disabled or unavailable", and it cannot be taught more without changing a pinned file.
//   hostlock=<free|held<10m:<prog>|held<1h:<prog>|held<6h:<prog>|held>6h:<prog>|unknown>
//       who else has the host-verification lock open, and for how long. The tick only says
//       "another SignalGrid verification chain holds the host lock"; a holder that has been alive
//       for hours is a stuck chain, a young one is ordinary contention.
//
// Both are COARSE on purpose: the tick throttles an identical heartbeat, so nothing here may move
// from run to run (no pid, no seconds, no figure). Both are fixed words plus a repository file
// basename or a program name from a short allowlist; a program outside it reads "other". Nothing
// private is printed: no path, hash, argument or state directory. Unknown is never folded into a
// good answer: anything unreadable reads "unknown".
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { assess } from "./brain-activation-check.mjs";

export const KNOWN_PROGRAMS = Object.freeze(["node", "bash", "sh", "zsh", "perl", "python", "python3", "git", "pnpm", "xcodebuild", "swift"]);

/** ps etime ("[[dd-]hh:]mm:ss") in seconds, or null. */
export function parseEtime(text) {
  const m = /^(?:(?:(\d+)-)?(\d{1,2}):)?(\d{1,2}):(\d{2})$/.exec(String(text).trim());
  if (!m) return null;
  const [d, h, min, s] = [m[1] ?? "0", m[2] ?? "0", m[3], m[4]].map(Number);
  if (h > 23 || min > 59 || s > 59) return null;
  return ((d * 24 + h) * 60 + min) * 60 + s;
}

export function ageBucket(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  if (seconds < 600) return "<10m";
  if (seconds < 3600) return "<1h";
  if (seconds < 21600) return "<6h";
  return ">6h";
}

export function programName(comm) {
  const name = basename(String(comm).trim()).replace(/^-/, "");
  return KNOWN_PROGRAMS.includes(name) ? name : "other";
}

/**
 * rows: [{ pid, ppid, etime, comm }] for every process that has the lock file open.
 * own: pids that are this check and its ancestors (the tick that asked), never a foreign holder.
 * The OLDEST foreign process speaks for the chain: it is the one that took the lock.
 */
export function hostLockToken(rows, own) {
  if (!Array.isArray(rows)) return "hostlock=unknown";
  let oldest = null;
  for (const r of rows) {
    if (!r || !Number.isInteger(r.pid) || r.pid <= 0) return "hostlock=unknown";
    if (own.has(r.pid)) continue;
    const age = parseEtime(r.etime);
    if (age === null) return "hostlock=unknown";
    if (oldest === null || age > oldest.age) oldest = { age, comm: r.comm };
  }
  if (oldest === null) return "hostlock=free";
  return `hostlock=held${ageBucket(oldest.age)}:${programName(oldest.comm)}`;
}

export function publicationToken(result) {
  if (!result || typeof result.verdict !== "string") return "publication=unknown";
  if (result.verdict === "current" || result.verdict === "not-activated" || result.verdict === "switched-off") return `publication=${result.verdict}`;
  if (result.verdict === "stale") {
    const first = (result.pins ?? []).find((p) => p.state === "stale");
    const file = first ? basename(first.path) : "";
    return /^[A-Za-z0-9._-]{1,64}$/.test(file) ? `publication=stale:${file}` : "publication=unknown";
  }
  return "publication=unknown";
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 5000, maxBuffer: 1024 * 1024 });
  return { ok: !r.error && r.signal === null, status: r.status, stdout: r.stdout ?? "" };
}

/** Every process with the lock file open, or null when that cannot be established. */
export function readLockHolders(lockPath, runner = run) {
  // lsof exits 1 with no output when nothing has the file open; that is "free", not a failure.
  const l = runner("lsof", ["-t", "--", lockPath]);
  if (!l.ok || (l.status !== 0 && !(l.status === 1 && l.stdout.trim() === ""))) return null;
  const pids = [...new Set(l.stdout.split("\n").map((x) => x.trim()).filter(Boolean))];
  if (pids.some((p) => !/^\d{1,10}$/.test(p))) return null;
  if (pids.length === 0) return [];
  const p = runner("ps", ["-o", "pid=,ppid=,etime=,comm=", "-p", pids.join(",")]);
  if (!p.ok) return null;
  const rows = [];
  for (const line of p.stdout.split("\n")) {
    if (!line.trim()) continue;
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/.exec(line);
    if (!m) return null;
    rows.push({ pid: Number(m[1]), ppid: Number(m[2]), etime: m[3], comm: m[4] });
  }
  // A pid lsof named that ps no longer shows has exited: it holds nothing now.
  return rows;
}

/** This process and its ancestors. null when the chain cannot be read. */
export function ownChain(pid = process.pid, runner = run) {
  const own = new Set();
  let cur = pid;
  for (let i = 0; i < 64 && cur > 1; i++) {
    own.add(cur);
    const r = runner("ps", ["-o", "ppid=", "-p", String(cur)]);
    if (!r.ok || r.status !== 0 || !/^\s*\d+\s*$/.test(r.stdout)) return null;
    cur = Number(r.stdout.trim());
  }
  return own;
}

/** The suffix for the tick line. Never throws; each part degrades to its own "unknown". */
export function tickStallTokens({ repoRoot, home = homedir(), env = process.env, now, runner = run } = {}) {
  let publication = "publication=unknown";
  try {
    const stateDir = env.SIGNALGRID_BRAIN_PUBLICATION_STATE || join(home, ".local/state/signalgrid/brain-publications");
    publication = publicationToken(assess({ stateDir, repoRoot, now }));
  } catch { /* unknown */ }
  let hostlock = "hostlock=unknown";
  try {
    const rows = readLockHolders(join(home, "Library/Caches/signalgrid/host-verification.lock"), runner);
    const own = rows === null ? null : ownChain(process.pid, runner);
    if (rows !== null && own !== null) hostlock = hostLockToken(rows, own);
  } catch { /* unknown */ }
  return `${publication} ${hostlock}`;
}
