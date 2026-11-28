#!/usr/bin/env node
// Read-only: why is this Mac not building and publishing unattended?
//
// Run on the Mac itself (by hand, or by .github/workflows/mac-runner-harness.yml with
// lane=diagnose on the self-hosted runner). It reads four things the cloud lane cannot see and prints one coarse line for each:
//
//   tick-install   is the launchd tick installed, and which commit is its fixed runtime?
//   runtime-age    how many mainline commits that runtime is behind (tick fixes do not reach
//                  the Mac until scripts/mac/install-launchd.sh is run again)
//   publication    does the private activation still match the INSTALLED runtime's pinned
//                  files, and would it match THIS checkout if the tick were re-installed?
//   hostlock       who else holds the host-verification lock, and for how long
//   host           the same verdict build-tick.sh requires to read exactly "host=ok"
//   brain          the local brain's own status: reachable or not, its coordinator's counts for a fixed list
//                  of names, and a fixed token for the reason it gives for being blocked (never the text)
//   host-numbers   the free-memory percent, swap and Chrome figures behind the host verdict (numbers only)
//   window=        the last code window on the hold ref (HOLD or RELEASE), its issue number and age in minutes
//   brain-state    a fixed list of the brain's build and intake fields: words from a closed list this file
//                  owns (anything else prints "other"), small counts, and true/false flags. No text, name,
//                  id, hash or key from the reply is ever copied out.
//
// It writes nothing, starts nothing, stops nothing and changes no setting. The output goes into
// a CI log, so it is fixed words, public commit ids and repository script basenames only: never
// a path, a pid, a hash from the private state, or a process argument that is not a file in
// this repository's scripts/ tree. Unknown is printed as unknown, never as a good answer.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CONSUMER_CATEGORIES } from "./host-health.mjs";
import { assess } from "../lib/brain-activation-check.mjs";
import { isMainModule } from "../lib/is-main.mjs";
import { hostLockToken, ownChain, publicationToken, readLockHolders } from "../lib/tick-stall-probes.mjs";

const LABEL = "com.signalgrid.lane-tick";
const SHA = /^[0-9a-f]{40}$/;

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 10000, maxBuffer: 4 * 1024 * 1024 /* curl --max-filesize is kept below this */, ...opts });
  return { ok: !r.error && r.signal === null, status: r.status, stdout: r.stdout ?? "" };
}

/** The tick runtime root named by the installed plist's WorkingDirectory, or null. */
export function runtimeRootFromPlist(text) {
  const m = /<key>WorkingDirectory<\/key>\s*<string>([^<]+)<\/string>/.exec(String(text));
  if (!m) return null;
  const root = m[1].trim();
  return root.startsWith("/") && !root.includes("\0") ? root : null;
}

/**
 * A repository script named on a process's command line, as a basename, or null. Only a token
 * that ends in scripts/<...>/<name>.(sh|mjs|py) AND whose basename is a file this checkout
 * tracks under scripts/ is printed; anything else is private and stays unnamed.
 */
export function publicScriptOf(args, knownBasenames) {
  for (const token of String(args).split(/\s+/)) {
    const m = /(?:^|\/)scripts\/(?:[A-Za-z0-9._-]+\/)*([A-Za-z0-9._-]+\.(?:sh|mjs|py))$/.exec(token);
    if (m && knownBasenames.has(m[1])) return m[1];
  }
  return null;
}

/** "held>6h:node:preflight.mjs", naming the oldest foreign holder and any public script in its chain. */
export function describeHolders(rows, own, argsByPid, knownBasenames) {
  const token = hostLockToken(rows, own);
  if (!token.startsWith("hostlock=held")) return token;
  const scripts = new Set();
  for (const r of rows) {
    if (own.has(r.pid)) continue;
    const s = publicScriptOf(argsByPid.get(r.pid) ?? "", knownBasenames);
    if (s) scripts.add(s);
  }
  return scripts.size ? `${token} scripts=${[...scripts].sort().join(",")}` : `${token} scripts=none-public`;
}

function trackedScriptBasenames(repoRoot) {
  const r = run("git", ["-C", repoRoot, "ls-files", "scripts"]);
  const out = new Set();
  if (r.ok && r.status === 0) for (const line of r.stdout.split("\n")) if (/\.(sh|mjs|py)$/.test(line)) out.add(basename(line));
  return out;
}

/** host-health's plain line → its three measurements only (percent, GiB figures, a process count). No slash survives. */
// host-health.mjs's optional `top=` consumers field (allowlisted categories, or `unknown`). Both host-health
// lines may carry it, in the position each puts it; the patterns below must accept exactly that shape and nothing wider.
// The category alternation is built from host-health's own CONSUMER_CATEGORIES (the one list it publishes under), so the
// two cannot drift; numbers are bounded and the entry count is capped at the list's size (one entry per category).
const HOST_TOP_ENTRY = `(?:${CONSUMER_CATEGORIES.join("|")}):\\d{1,5}p\\/\\d{1,7}MB`;
export const HOST_TOP = `(?:unknown|${HOST_TOP_ENTRY}(?:,${HOST_TOP_ENTRY}){0,${CONSUMER_CATEGORIES.length - 1}})`;
/** The `--tick-summary` line: verdict, coarse tags, then optional top=. */
export const HOST_TICK_LINE = new RegExp(`^host=[a-z]+( \\([a-z0-9<>=%,-]+\\))?( top=${HOST_TOP})?$`);
export function hostNumbersLine(text) {
  const m = new RegExp(`^host=[a-z]+ free=(\\d{1,3}|\\?)% swap=(?:(\\d{1,4}\\.\\d)\\/(\\d{1,4}\\.\\d)G|\\?) chrome=(?:(\\d{1,5})p\\/(\\d{1,4}\\.\\d)G|\\?)(?: top=${HOST_TOP})?(?: \\(|$)`).exec(String(text ?? "").split("\n")[0]);
  if (!m) return "host-numbers=unreadable";
  const swap = m[2] === undefined ? "unreadable" : `${m[2]}G-used-of-${m[3]}G`;
  const chrome = m[4] === undefined ? "unreadable" : `${m[4]}-processes-${m[5]}G`;
  return `host-numbers free=${m[1] === "?" ? "unreadable" : m[1] + "%"} swap=${swap} chrome=${chrome}`;
}

const BRAIN_COUNT_NAMES = ["blocked", "cancelled", "completed", "failed", "interrupted", "queued", "review", "review_wait", "running", "waiting"];
// The brain's blocked reason is free text, so it is never copied. A reason this file knows word for word is
// named by a fixed token; any other non-empty reason prints as "other".
const BLOCKED_REASONS = new Map([
  ["Host resources are reserved; queued work is deferred", "host-reserved"],
]);
/**
 * The local brain's own status: whether it answers, the coordinator's counts for a fixed list of names
 * (small non-negative integers only), and a fixed token for its blocked reason. No key name and no text is
 * copied from the reply. No reply and an unparseable reply are stated, never read as "idle".
 */
export function brainLine(reply) {
  if (reply === null || reply === "") return "brain=no-reply (nothing answered on the local brain status address)";
  let b;
  try { b = JSON.parse(String(reply).replace(/[\u0000-\u001f]/g, " ")); } catch { return "brain=unparseable-reply"; }
  const c = b !== null && typeof b === "object" && !Array.isArray(b) && Object.hasOwn(b, "coordinator") ? b.coordinator : null;
  if (c === null || typeof c !== "object" || Array.isArray(c)) return "brain=reachable coordinator=absent";
  const raw = Object.hasOwn(c, "counts") && c.counts !== null && typeof c.counts === "object" && !Array.isArray(c.counts) ? c.counts : null;
  const counts = raw === null ? "" : BRAIN_COUNT_NAMES.filter((k) => Object.hasOwn(raw, k) && Number.isInteger(raw[k]) && raw[k] >= 0 && raw[k] < 1e6).map((k) => `${k}=${raw[k]}`).join(",");
  const text = Object.hasOwn(c, "blocked_reason") && typeof c.blocked_reason === "string" ? c.blocked_reason.trim() : "";
  const reason = text === "" ? "none" : BLOCKED_REASONS.get(text) ?? "other";
  return `brain=reachable counts=${counts || "unreadable"} blocked_reason=${reason}`;
}

// The brain-state line (the output goes into a PUBLIC CI log). It is a FIXED list of fields from the brain's
// status reply, nothing generic: no key name, no string and no number from the reply is ever copied out
// unless it is one of the fields named here, and
//  - a word field prints only when its value is one of the words in STATE_WORDS below (a closed list this
//    file owns); any other string, of any shape, prints as "other"; a missing or non-string value as "unknown";
//  - a count field prints only when it is a non-negative integer under 1,000,000, else "unknown";
//  - a flag field prints true or false only for a real boolean, else "unknown".
// Nothing else from the reply reaches the log: no reason text, no message, no name, no id, no hash, no path.
const STATE_WORDS = new Set([
  "ready", "idle", "running", "audit", "build", "review", "publication", "starting", "stopped", "paused", "failed",
  "completed", "succeeded", "blocked", "waiting", "queued", "deferred", "observed", "published", "allowed", "refused",
  "enabled", "disabled", "state_budget", "hold_not_released", "idle_no_eligible", "source_assignment_required",
  "available", "limited", "unregistered", "registered", "none",
]);
const at = (o, path) => path.reduce((v, k) => (v !== null && typeof v === "object" && !Array.isArray(v) && Object.hasOwn(v, k) ? v[k] : undefined), o);
const word = (v) => (typeof v !== "string" ? "unknown" : STATE_WORDS.has(v) ? v : "other");
const count = (v, max = 1e6) => (Number.isInteger(v) && v >= 0 && v < max ? String(v) : "unknown");
const flag = (v) => (v === true ? "true" : v === false ? "false" : "unknown");
const BRAIN_STATE_FIELDS = [
  ["build", word, ["operations", "build", "state"]],
  ["build-result", word, ["operations", "build", "result"]],
  ["activity", word, ["operations", "activity"]],
  ["host-reserved", flag, ["operations", "host_reserved"]],
  ["retry-seconds", (v) => count(v, 86400), ["operations", "next_build_retry_seconds"]],
  ["refile", word, ["intake", "idle_refile", "status"]],
  ["ready-issues", (v) => count(v, 10000), ["intake", "ready_issues", "ready_observed"]],
  ["ready-status", word, ["intake", "ready_issues", "status"]],
  ["audit-active", flag, ["background", "audit_active"]],
  ["review-active", flag, ["background", "review_active"]],
  ["publication-active", flag, ["background", "publication_active"]],
  ["model-ready", flag, ["engine", "model_ready"]],
  ["claude-eligible", flag, ["cloud", "providers", "claude", "eligible"]],
  ["codex-eligible", flag, ["cloud", "providers", "codex", "eligible"]],
];

/** The fixed brain-state line: closed-list words, small counts and booleans from named fields only. */
export function brainStateLine(reply) {
  if (reply === null || reply === "") return "brain-state=no-reply";
  let b;
  try { b = JSON.parse(String(reply).replace(/[\u0000-\u001f]/g, " ")); } catch { return "brain-state=unparseable-reply"; }
  if (b === null || typeof b !== "object" || Array.isArray(b)) return "brain-state=unparseable-reply";
  const job = at(b, ["coordinator", "active_job"]);
  const active = job === null ? "none" : job !== undefined && typeof job === "object" && !Array.isArray(job) ? "present" : "unknown";
  return `brain-state active-job=${active} ${BRAIN_STATE_FIELDS.map(([label, show, path]) => `${label}=${show(at(b, path))}`).join(" ")}`;
}

export function diagnose({ repoRoot, home = homedir(), env = process.env, now = Date.now(), runner = run } = {}) {
  const lines = [];
  // 1. tick install
  let runtimeRoot = null, runtimeHead = null;
  try {
    const plist = join(home, "Library/LaunchAgents", `${LABEL}.plist`);
    if (!existsSync(plist)) lines.push("tick-install=absent (no launchd plist for the lane tick)");
    else {
      runtimeRoot = runtimeRootFromPlist(readFileSync(plist, "utf8"));
      const loaded = runner("launchctl", ["list", LABEL]);
      const state = loaded.ok ? (loaded.status === 0 ? "loaded" : "not-loaded") : "load-state-unknown";
      if (!runtimeRoot || !existsSync(join(runtimeRoot, "scripts/mac/lane-tick.sh"))) { lines.push(`tick-install=present ${state} runtime=unreadable`); runtimeRoot = null; }
      else {
        const head = runner("git", ["-C", runtimeRoot, "rev-parse", "HEAD"]);
        runtimeHead = head.ok && head.status === 0 && SHA.test(head.stdout.trim()) ? head.stdout.trim() : null;
        const kind = /\.tick-runtimes\/[0-9a-f]{40}$/.test(runtimeRoot) ? "versioned" : "mutable-checkout";
        lines.push(`tick-install=present ${state} runtime=${kind} commit=${runtimeHead ?? "unknown"}`);
      }
    }
  } catch { lines.push("tick-install=unknown"); }

  // 2. runtime age against this checkout's mainline
  if (runtimeHead) {
    const known = runner("git", ["-C", repoRoot, "cat-file", "-e", `${runtimeHead}^{commit}`]);
    const behind = known.ok && known.status === 0 ? runner("git", ["-C", repoRoot, "rev-list", "--count", `${runtimeHead}..HEAD`]) : null;
    const date = known.ok && known.status === 0 ? runner("git", ["-C", repoRoot, "log", "-1", "--format=%cI", runtimeHead]) : null;
    const tickChanged = known.ok && known.status === 0 ? runner("git", ["-C", repoRoot, "diff", "--name-only", runtimeHead, "HEAD", "--", "scripts/mac/lane-tick.sh", "scripts/lib/tick-runtime.mjs", "scripts/check-raised-hands.mjs", "scripts/lib/tick-stall-probes.mjs", "scripts/mac/run-requests.mjs", "scripts/mac/host-health.mjs"]) : null;
    if (behind && behind.ok && behind.status === 0 && /^\d+$/.test(behind.stdout.trim())) {
      const changed = tickChanged && tickChanged.ok && tickChanged.status === 0 ? tickChanged.stdout.split("\n").filter(Boolean).map((p) => basename(p)).sort().join(",") || "none" : "unknown";
      lines.push(`runtime-age=behind-this-checkout-by ${behind.stdout.trim()} commits; installed-commit-date=${date?.stdout.trim() || "unknown"}; tick-files-changed-since=${changed}`);
    } else lines.push("runtime-age=unknown (the installed commit is not in this checkout's history)");
  } else lines.push("runtime-age=unknown (no readable installed runtime)");

  // 3. publication activation, against the installed runtime and against this checkout
  const stateDir = env.SIGNALGRID_BRAIN_PUBLICATION_STATE || join(home, ".local/state/signalgrid/brain-publications");
  const pub = (root) => { try { return publicationToken(assess({ stateDir, repoRoot: root, now })).replace("publication=", ""); } catch { return "unknown"; } };
  lines.push(`publication installed-runtime=${runtimeRoot ? pub(runtimeRoot) : "unknown"} this-checkout=${pub(repoRoot)}`);

  // 4. host lock
  try {
    const lock = join(home, "Library/Caches/signalgrid/host-verification.lock");
    const rows = readLockHolders(lock, runner);
    const own = rows === null ? null : ownChain(process.pid, runner);
    if (rows === null || own === null) lines.push("hostlock=unknown");
    else {
      const argsByPid = new Map();
      for (const r of rows) { const a = runner("ps", ["-o", "args=", "-p", String(r.pid)]); if (a.ok && a.status === 0) argsByPid.set(r.pid, a.stdout.trim()); }
      lines.push(describeHolders(rows, own, argsByPid, trackedScriptBasenames(repoRoot)));
    }
  } catch { lines.push("hostlock=unknown"); }

  // 5. host health, exactly the line build-tick.sh compares to "host=ok"
  const hh = runner(process.execPath, [join(repoRoot, "scripts/mac/host-health.mjs"), "--tick-summary"]);
  const hhLine = hh.ok ? hh.stdout.trim().split("\n")[0] : "";
  lines.push(HOST_TICK_LINE.test(hhLine) ? `${hhLine}${hhLine === "host=ok" ? "" : " -> build-tick.sh skips every build until this reads host=ok"}` : "host=unknown (host-health.mjs gave no reading)");
  // 6. the local brain's own account of why it is or is not working (read-only GET, loopback only)
  let brainReply = null;
  try {
    const reply = runner("curl", ["-q", "-s", "-f", "--noproxy", "*", "--max-filesize", "4000000", "-m", "3", "http://127.0.0.1:8765/api/brain"]);
    brainReply = reply.ok && reply.status === 0 ? reply.stdout : null;
    lines.push(brainLine(brainReply));
  } catch { lines.push("brain=unknown"); }
  // 7. the measurements behind line 5, so a "critical" can be told apart from a rule that misreads a healthy host
  const hn = runner(process.execPath, [join(repoRoot, "scripts/mac/host-health.mjs")]);
  lines.push(hostNumbersLine(hn.ok ? hn.stdout : ""));
  // 8. the last code window on the hold ref (held or released), its issue number and age
  try {
    const subj = runner("git", ["-C", repoRoot, "log", "-1", "--format=%ct %s", "origin/lane/merge-hold"]);
    const m = subj.ok && subj.status === 0 ? /^(\d{9,11}) (HOLD|RELEASE)\b.*?#(\d{1,7}) [0-9a-f]{24}\b/.exec(subj.stdout.trim()) : null;
    lines.push(m ? `window=${m[2]} issue=${m[3]} age-minutes=${Math.max(0, Math.round((now / 1000 - Number(m[1])) / 60))}` : "window=unreadable (no hold subject with an issue number and a window id)");
  } catch { lines.push("window=unknown"); }
  // 9. the brain's own build and intake state, as a fixed list of closed-vocabulary fields (same read-only reply as line 6)
  lines.push(brainStateLine(brainReply));
  return lines;
}

if (isMainModule(process.argv[1], import.meta.url)) {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  for (const line of diagnose({ repoRoot })) console.log(line);
}
