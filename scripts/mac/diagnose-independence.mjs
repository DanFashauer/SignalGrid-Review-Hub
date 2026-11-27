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
//   brain          the local brain's own status: reachable or not, its coordinator's counts, and
//                  the first 60 characters of the reason it gives for being blocked
//   host-numbers   the free-memory percent, swap and Chrome figures behind the host verdict (numbers only)
//   window=        the last code window (HOLD or RELEASE), its issue number and age in minutes
//   window-job     the window's own job record from the brain's status reply, coarse by the printing rule
//   brain-state    the brain's fixed state objects, same rule (see "The printing rule" above windowJobLines)
//
// The printing rule, restated: a string prints only if it is a lowercase state word, an ISO timestamp or the
// window id; a credential-prefixed value, an identity/place/secret/free-text key, or a long hex run never
// prints; a reason-like key shows at most 80 characters with every token that is not a lowercase word or a
// number replaced by <x>, and only for the window's job, active_job, background, integration and the last
// eight background events; anything else is <text N>.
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

/**
 * The local brain's own status, as coarse as the line scripts/mac/ci-host-verification.sh already
 * prints into CI logs for the same endpoint: whether it answers, its coordinator's integer counts,
 * and the first 60 printable characters of its blocked reason. Nothing else from the reply (job
 * text, paths, model output) is printed. No reply and an unparseable reply are stated, never
 * read as "idle".
 */
/** host-health's plain line → its three measurements only (percent, GiB figures, a process count). No slash survives. */
export function hostNumbersLine(text) {
  const m = /^host=[a-z]+ free=(\d{1,3}|\?)% swap=(?:(\d{1,4}\.\d)\/(\d{1,4}\.\d)G|\?) chrome=(?:(\d{1,5})p\/(\d{1,4}\.\d)G|\?)(?: \(|$)/.exec(String(text ?? "").split("\n")[0]);
  if (!m) return "host-numbers=unreadable";
  const swap = m[2] === undefined ? "unreadable" : `${m[2]}G-used-of-${m[3]}G`;
  const chrome = m[4] === undefined ? "unreadable" : `${m[4]}-processes-${m[5]}G`;
  return `host-numbers free=${m[1] === "?" ? "unreadable" : m[1] + "%"} swap=${swap} chrome=${chrome}`;
}

export function brainLine(reply) {
  if (reply === null || reply === "") return "brain=no-reply (nothing answered on the local brain status address)";
  let b;
  try { b = JSON.parse(String(reply).replace(/[\u0000-\u001f]/g, " ")); } catch { return "brain=unparseable-reply"; }
  const c = b !== null && typeof b === "object" && !Array.isArray(b) ? b.coordinator : null;
  if (c === null || typeof c !== "object" || Array.isArray(c)) return "brain=reachable coordinator=absent";
  const counts = c.counts !== null && typeof c.counts === "object" && !Array.isArray(c.counts)
    ? Object.keys(c.counts).filter((k) => /^[a-z_]{1,24}$/.test(k) && Number.isInteger(c.counts[k]) && c.counts[k] >= 0 && c.counts[k] < 1e6).sort().map((k) => `${k}=${c.counts[k]}`).join(",")
    : "";
  const reason = typeof c.blocked_reason === "string" && c.blocked_reason.trim() ? c.blocked_reason.slice(0, 60).replace(/[^ -~]/g, "?").replace(/[\/\\]/g, "?") : "none";
  return `brain=reachable counts=${counts || "unreadable"} blocked_reason=${reason}`;
}

// The printing rule for everything below (the output goes into a PUBLIC CI log):
//  - A string prints verbatim ONLY if it is a lowercase state word, an ISO-8601 timestamp, or exactly the
//    window id read from the hold subject. Everything else prints as <text N> (N = its length).
//  - Refused first, before anything else: a value that starts with a credential prefix, and any value whose
//    KEY looks like an identity, a place, a secret or free text. A hex run of 16+ characters never prints
//    (except the window id).
//  - A reason-like key (reason, error, status, state, stage, phase, verdict, outcome, step, with an optional
//    prefix) may show its first 80 characters, each whitespace-separated token replaced by <x> unless it is a
//    lowercase word or a number; and only in the window's own job record, coordinator.active_job, background,
//    integration and (as an explicit exception, for `message`) the last 8 background_events.
//  - Key names print only if they are lowercase identifiers; any other key prints as <key>.
//  - Numbers print only if finite and either a safe integer or short decimals of modest size.
const CRED = /^(gh[pousr]_|github_pat_|sk-|xox[abprs]-|AKIA|ASIA|eyJ|glpat-|npm_)/;
const STATE_WORD = /^[a-z][a-z0-9_-]{0,23}$/;
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,6})?)?(?:Z|[+-]\d\d:\d\d)$/;
const HEX_RUN = /^[0-9a-f]{16,}$/;
const KEY_OK = /^[a-z][a-z0-9_]{0,31}$/;
const SENSITIVE_KEY = /user|owner|email|host|account|login|name|path|dir|repo|token|key|secret|prompt|title|message|note|sha|hash|digest|grant|url|uri/i;
const REASON_KEY = /^(?:[a-z_]*_)?(?:reason|error|status|state|stage|phase|verdict|outcome|step)$/;
const WORD_TOKEN = /^[a-z][a-z-]{0,23}$/;
const NUM_TOKEN = /^\d{1,9}(?:\.\d{1,3})?%?$/;

const narrow = (s) => String(s).slice(0, 80).split(/\s+/).filter(Boolean).map((t) => (!CRED.test(t) && (WORD_TOKEN.test(t) || NUM_TOKEN.test(t)) ? t : "<x>")).join(" ");
const keyName = (k) => (KEY_OK.test(k) ? k : "<key>");
/** Key names for a listing: the lowercase identifiers, plus a count of the rest. */
function keyList(o) {
  const all = Object.keys(o), ok = all.filter((k) => KEY_OK.test(k)).sort().slice(0, 40);
  const rest = all.length - all.filter((k) => KEY_OK.test(k)).length;
  return ok.join(",") + (rest ? `${ok.length ? "," : ""}<key>x${rest}` : "");
}
const num = (v) => (Number.isFinite(v) && (Number.isSafeInteger(v) || (Math.abs(v) < 1e12 && Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6)) ? String(v) : "<number>");

/** The text of one string value under the rule above. ctx = { windowId, reason }. */
function text(k, v, ctx) {
  const blank = `<text ${v.length}>`;
  if (CRED.test(v) || SENSITIVE_KEY.test(k)) return blank;
  if (HEX_RUN.test(v)) return ctx.windowId && v === ctx.windowId ? v : blank;
  if (STATE_WORD.test(v) || ISO.test(v) || (ctx.windowId && v === ctx.windowId)) return v;
  if (ctx.reason && REASON_KEY.test(k)) return `"${narrow(v)}"`;
  return blank;
}
function scalar(label, k, v, ctx) {
  if (typeof v === "number") return `${label}=${num(v)}`;
  if (typeof v === "boolean" || v === null) return `${label}=${v}`;
  if (typeof v === "string") return `${label}=${text(k, v, ctx)}`;
  if (Array.isArray(v)) return `${label}=<array ${v.length}>`;
  return null;
}
/** One object as `key=value` parts; nested objects are expanded to a depth of three, deeper ones are only named. */
function flatten(o, ctx, prefix = "", depth = 0, parts = []) {
  for (const k of Object.keys(o).sort().slice(0, 40)) {
    if (parts.length >= 60) break;
    const label = prefix + keyName(k), v = o[k], one = scalar(label, k, v, ctx);
    if (one !== null) parts.push(one);
    else if (v !== null && typeof v === "object") { if (depth >= 2) parts.push(`${label}=<object>`); else flatten(v, ctx, `${label}.`, depth + 1, parts); }
  }
  return parts;
}
const coarseObject = (o, ctx) => flatten(o, ctx).join(" ");

/**
 * Why a code window is still open, read from the brain's own status reply (GET /api/brain only). Every line
 * obeys the printing rule above. `windowId` is the 24-hex id in the hold subject; an object is reported as the
 * window's job only if one of its own string values contains that id, or it carries the window's issue number.
 * Lines: `brain-endpoint` (key names), `window-job in <endpoint>` (the window's own record, reason text allowed
 * under the narrow rule) and `brain-state <endpoint>.<path>` (fixed sub-objects; numbers, booleans and state
 * words only, except background, integration and coordinator.active_job, which may show a narrowed reason).
 */
export function windowJobLines(replies, { windowId = null, issue = null } = {}) {
  const out = [];
  const fixed = { windowId, reason: false }, withReason = { windowId, reason: true };
  const issueRe = issue !== null ? new RegExp(`(#|/issues/|issue[- ])${issue}\\b`) : null;
  for (const [name, reply] of replies) {
    if (reply === null || reply === "") { out.push(`brain-endpoint ${name}=no-reply`); continue; }
    let b;
    try { b = JSON.parse(String(reply).replace(/[\u0000-\u001f]/g, " ")); } catch { out.push(`brain-endpoint ${name}=unparseable`); continue; }
    if (b === null || typeof b !== "object") { out.push(`brain-endpoint ${name}=scalar`); continue; }
    out.push(`brain-endpoint ${name} ${Array.isArray(b) ? `array(${b.length})` : `keys=${keyList(b)}`}`);
    if (!Array.isArray(b)) for (const k of Object.keys(b).filter((k) => KEY_OK.test(k)).sort().slice(0, 12)) {
      const v = b[k];
      if (v !== null && typeof v === "object") out.push(`brain-endpoint ${name}.${k} ${Array.isArray(v) ? `array(${v.length})` : `keys=${keyList(v)}`}`);
    }
    const hits = [];
    const walk = (o, depth) => {
      if (o === null || typeof o !== "object" || depth > 8 || hits.length >= 8) return;
      if (!Array.isArray(o)) {
        const vals = Object.values(o);
        const byId = windowId !== null && vals.some((v) => typeof v === "string" && v.includes(windowId));
        const byIssue = issue !== null && Object.entries(o).some(([k, v]) => /issue|number/i.test(k) && (v === issue || v === String(issue)));
        const byText = issueRe !== null && vals.some((v) => typeof v === "string" && issueRe.test(v));
        if (byId || byIssue || byText) hits.push(o);
      }
      for (const v of Array.isArray(o) ? o.slice(0, 2000) : Object.values(o)) walk(v, depth + 1);
    };
    walk(b, 0);
    for (const h of hits) out.push(`window-job in ${name}: ${coarseObject(h, withReason)}`.slice(0, 1800));
    if (!Array.isArray(b)) {
      const at = (path) => path.reduce((o, k) => (o !== null && typeof o === "object" && !Array.isArray(o) && Object.hasOwn(o, k) ? o[k] : undefined), b);
      const state = (path, v, ctx) => `brain-state ${name}.${path.join(".")}: ${v !== null && typeof v === "object" && !Array.isArray(v) ? coarseObject(v, ctx) : scalar("value", "value", v, ctx)}`.slice(0, 1500);
      for (const path of [["background"], ["integration"], ["coordinator", "active_job"]]) {
        const v = at(path);
        if (v !== undefined) out.push(state(path, v, withReason));
      }
      for (const path of [["model"], ["cloud"], ["intake"], ["operations"], ["task_board"], ["repository_dispatch"], ["engine"], ["new_build_publication"], ["pr_continuation"], ["local_slots"]]) {
        const v = at(path);
        if (v !== undefined) out.push(state(path, v, fixed));
      }
      const ev = at(["background_events"]);
      if (Array.isArray(ev)) for (const e of ev.slice(-8)) {
        if (e === null || typeof e !== "object" || Array.isArray(e)) continue;
        const parts = [scalar("at", "at", e.at, fixed), scalar("kind", "kind", e.kind, fixed)].filter((x) => x !== null && !x.endsWith("=undefined"));
        if (typeof e.message === "string") parts.push(CRED.test(e.message) || HEX_RUN.test(e.message) ? `message=<text ${e.message.length}>` : `message="${narrow(e.message)}"`);
        out.push(`brain-state ${name}.background_events[]: ${parts.join(" ")}`.slice(0, 600));
      }
      for (const path of [["new_build_publication", "items"], ["legacy_jobs"]]) {
        const v = at(path);
        if (Array.isArray(v)) for (const e of v.slice(-3)) out.push(`brain-state ${name}.${path.join(".")}[]: ${e !== null && typeof e === "object" && !Array.isArray(e) ? coarseObject(e, fixed) : scalar("value", "value", e, fixed)}`.slice(0, 1200));
      }
    }
    if (!hits.length) out.push(`window-job in ${name}: not found`);
  }
  return out;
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
  lines.push(/^host=[a-z]+( \([a-z0-9<>=%,-]+\))?$/.test(hhLine) ? `${hhLine}${hhLine === "host=ok" ? "" : " -> build-tick.sh skips every build until this reads host=ok"}` : "host=unknown (host-health.mjs gave no reading)");
  // 6. the local brain's own account of why it is or is not working (read-only GET, loopback only)
  try {
    const reply = runner("curl", ["-q", "-s", "-f", "--noproxy", "*", "--max-filesize", "4000000", "-m", "3", "http://127.0.0.1:8765/api/brain"]);
    lines.push(brainLine(reply.ok && reply.status === 0 ? reply.stdout : null));
  } catch { lines.push("brain=unknown"); }
  // 7. the measurements behind line 5, so a "critical" can be told apart from a rule that misreads a healthy host
  const hn = runner(process.execPath, [join(repoRoot, "scripts/mac/host-health.mjs")]);
  lines.push(hostNumbersLine(hn.ok ? hn.stdout : ""));
  // 8. the last code window (held or released) and what the brain says about its job and its own state (read-only GETs, loopback only)
  try {
    const subj = runner("git", ["-C", repoRoot, "log", "-1", "--format=%ct %s", "origin/lane/merge-hold"]);
    const m = subj.ok && subj.status === 0 ? /^(\d{9,11}) (HOLD|RELEASE)\b.*?#(\d{1,7}) ([0-9a-f]{24})\b/.exec(subj.stdout.trim()) : null;
    if (!m) lines.push("window=unreadable (no hold subject with an issue number and a window id)");
    else {
      lines.push(`window=${m[2]} issue=${m[3]} age-minutes=${Math.round((now / 1000 - Number(m[1])) / 60)}`);
      {
        const r = runner("curl", ["-q", "-s", "-f", "--noproxy", "*", "--max-filesize", "4000000", "-m", "3", "http://127.0.0.1:8765/api/brain"]);
        const replies = [["-api-brain", r.ok && r.status === 0 ? r.stdout : null]];
        for (const l of windowJobLines(replies, { windowId: m[4], issue: Number(m[3]) })) lines.push(l);
      }
    }
  } catch { lines.push("window=unknown"); }
  return lines;
}

if (isMainModule(process.argv[1], import.meta.url)) {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  for (const line of diagnose({ repoRoot })) console.log(line);
}
