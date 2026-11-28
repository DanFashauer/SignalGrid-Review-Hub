#!/usr/bin/env node
// =============================================================================
// host-health.mjs — is this Mac fit to run a local-model build right now?
//
// Why (owner, 2026-11-22 ~17:00Z): the Mac locked up, the Claude and Codex apps
// had to be force-quit, and Chrome kept relaunching a dashboard and eating memory.
// The same day, 9 of 12 local builds stopped, several re-filed as "model call
// failed". A model call cannot finish on a host that is out of memory, and nothing
// public recorded host memory, so a starved host read as an unexplained model
// failure. This makes host pressure a measured, stated cause.
//
// Reads (macOS only, no sudo): `memory_pressure -Q`, `sysctl -n vm.swapusage`,
// `sysctl -n hw.memsize`, `sysctl -n kern.memorystatus_vm_pressure_level`,
// and `ps -axo rss=,comm=`. Writes nothing.
//
// Usage:
//   node scripts/mac/host-health.mjs              one status line; exit code below
//   node scripts/mac/host-health.mjs --tick-summary   the same line, prefixed host=…, for the tick heartbeat
//   node scripts/mac/host-health.mjs --json       the full reading
//   node scripts/mac/host-health.mjs --self-test
//
// Exit: 0 ok · 3 pressure (refuse admitting a build) · 4 unknown (refuse too: a host
// whose memory cannot be read is never assumed fit, golden rule 2).
// =============================================================================
import { spawnSync } from "node:child_process";
import { isMainModule } from "../lib/is-main.mjs";

/** Free memory below this share means pressure: do not start a local-model build. */
export const PRESSURE_FREE_PCT = 20;
/** Free memory below this share is critical. */
export const CRITICAL_FREE_PCT = 10;
/**
 * Swap used at or above this share of its total is critical only while the kernel reports memory
 * pressure (kern.memorystatus_vm_pressure_level 2 or 4) or free memory is under PRESSURE_FREE_PCT.
 * macOS does not page swap back in until it is touched, so the used share stays high for hours after
 * the pressure that filled it has gone: on 2026-11-27 the Mac sat at ~90% swap all day with a
 * resident local model (~6.2G, peak 8.4G on 16G). `memory_pressure -Q` free% moved 32 -> 25 -> 43
 * within 20 minutes while the kernel level read 1, 2, 1, so a free% line flaps and the kernel level
 * is the signal (readings posted by the Mac lane on PR #2679). An unreadable level fails closed:
 * swap alone stays critical, with the gap named. The swap figure is always in the plain line and --json.
 */
export const SWAP_CRITICAL_SHARE = 0.8;
/** Chrome holding more than this share of physical memory is a runaway (the relaunch loop). */
export const CHROME_RUNAWAY_SHARE = 0.25;

const GiB = 1024 ** 3;

/** `memory_pressure -Q` → free percentage, or null when the line is absent or unreadable. */
export function parseFreePct(text) {
  const m = /memory free percentage:\s*(\d{1,3})%/i.exec(String(text ?? ""));
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 0 && n <= 100 ? n : null;
}

const SIZE = { K: 1024, M: 1024 ** 2, G: 1024 ** 3 };
/** `sysctl -n vm.swapusage` → { totalBytes, usedBytes }, or null. */
export function parseSwap(text) {
  const t = /total\s*=\s*([\d.]+)([KMG])/i.exec(String(text ?? ""));
  const u = /used\s*=\s*([\d.]+)([KMG])/i.exec(String(text ?? ""));
  if (!t || !u) return null;
  const totalBytes = Number(t[1]) * SIZE[t[2].toUpperCase()];
  const usedBytes = Number(u[1]) * SIZE[u[2].toUpperCase()];
  if (!Number.isFinite(totalBytes) || !Number.isFinite(usedBytes) || totalBytes < 0 || usedBytes < 0) return null;
  return { totalBytes, usedBytes };
}

/**
 * `sysctl -n kern.memorystatus_vm_pressure_level` → 1 (normal), 2 (warn) or 4 (critical), or null
 * when the command failed or printed anything else. Unknown is null, never "normal".
 */
export function parseKernelLevel(text) {
  if (text === null || text === undefined) return null;
  const t = String(text).trim();
  return t === "1" ? 1 : t === "2" ? 2 : t === "4" ? 4 : null;
}

/**
 * `ps -axo rss=,comm=` → Chrome process count and resident bytes (rss is in KiB), or null when
 * the command failed. A failed read is unknown, never "no Chrome" (Codex review of #2550): zero
 * Chrome processes is a real reading only when `ps` actually answered.
 */
export function parseChrome(text) {
  if (text === null || text === undefined) return null;
  // Parse validity is kept, never assumed: every non-blank line must be "<rss KiB> <command>", and a
  // real `ps -ax` always lists at least one process. Garbled or empty output is unknown (null), never
  // a healthy zero (Codex Cloud follow-up on #2550, 7084507020).
  let procs = 0, rssBytes = 0, rows = 0;
  for (const line of String(text).split("\n")) {
    if (line.trim() === "") continue;
    const m = /^\s*(\d+)\s+(\S.*)$/.exec(line);
    if (!m) return null;
    const bytes = Number(m[1]) * 1024;
    if (!Number.isSafeInteger(bytes)) return null; // an rss no real process has is a malformed listing
    rows++;
    if (!/Google Chrome|Chromium/i.test(m[2])) continue;
    procs++;
    rssBytes += bytes;
    if (!Number.isSafeInteger(rssBytes)) return null;
  }
  return rows > 0 ? { procs, rssBytes } : null;
}

/**
 * The ONLY words a consumer may be published under. A raw process name (a path, a home
 * directory, an argument, a customer's tool) never reaches the heartbeat, --json or any
 * committed or uploaded output: every process is mapped to one of these or to "other".
 */
export const CONSUMER_CATEGORIES = ["chrome", "node", "xcode", "ollama", "docker", "simulator", "other"];

/** The category of one `comm=` value. Order matters: the simulator and Xcode live under Xcode/Developer paths. */
export function consumerCategory(comm) {
  const full = String(comm ?? "");
  const base = full.split("/").pop().trim().toLowerCase();
  const low = full.toLowerCase();
  if (/coresimulator|simulator/.test(low)) return "simulator";
  if (/xcode|^(xcodebuild|swift-frontend|swift-driver|swift-build|swift-compile|xcbbuildservice)$|sourcekit/.test(low.includes("/") ? low : base)) return "xcode";
  if (/google chrome|chromium/.test(low)) return "chrome";
  if (/^ollama/.test(base)) return "ollama";
  if (/^(docker|com\.docker|containerd|vpnkit)/.test(base) || /docker desktop|com\.docker/.test(low)) return "docker";
  if (/^(node|pnpm|npm|npx|tsx|esbuild)$/.test(base)) return "node";
  return "other";
}

/**
 * `ps -axo rss=,comm=` → the top `n` allowlisted categories by summed RSS, each
 * `{ category, procs, mb }` (mb rounded to the nearest 100, never under 100, so a figure that
 * wobbles by a few MB does not defeat the tick's identical-result throttle), or null when the
 * command failed or its output is garbled or empty. Unknown is null, never "no consumers".
 * Raw names are discarded here: only CONSUMER_CATEGORIES members leave this function.
 */
export function parseConsumers(text, n = 3) {
  if (text === null || text === undefined) return null;
  const by = new Map();
  let rows = 0;
  for (const line of String(text).split("\n")) {
    if (line.trim() === "") continue;
    const m = /^\s*(\d+)\s+(\S.*)$/.exec(line);
    if (!m) return null;
    const kib = Number(m[1]);
    if (!Number.isSafeInteger(kib * 1024)) return null;
    rows++;
    const c = consumerCategory(m[2]);
    const cur = by.get(c) ?? { procs: 0, kib: 0 };
    cur.procs++;
    cur.kib += kib;
    by.set(c, cur);
  }
  if (rows === 0) return null;
  return [...by]
    .sort((a, b) => b[1].kib - a[1].kib || (a[0] < b[0] ? -1 : 1))
    .slice(0, n)
    .map(([category, v]) => ({ category, procs: v.procs, mb: Math.max(100, Math.round(v.kib / 1024 / 100) * 100) }));
}

/** `[{category,procs,mb}]` → `chrome:12p/2100MB,node:3p/800MB`; null (unreadable) → `unknown`. */
export function formatConsumers(consumers) {
  if (!Array.isArray(consumers) || consumers.length === 0) return "unknown";
  if (!consumers.every((c) => CONSUMER_CATEGORIES.includes(c.category))) return "unknown";
  return consumers.map((c) => `${c.category}:${c.procs}p/${c.mb}MB`).join(",");
}

/**
 * Pure verdict. Unknown free memory is "unknown" (refuse), never "ok". Swap and Chrome
 * only ever raise the verdict; an unreadable swap line is reported, and the verdict is
 * then decided by free memory alone. Kernel level 4 is critical by itself (the kernel says so; never
 * less severe than the swap-only answer it replaced). High swap is critical when level >= 2, or free
 * memory is under PRESSURE_FREE_PCT, or the level is not a known integer (1, 2, 4): unknown never
 * loosens, so an unreadable level keeps the swap-only critical. With swap under the share (or
 * unreadable) the level is not consulted unless it is 4, so an unreadable level changes nothing there.
 */
export function judge({ platform, freePct, swap, chrome, memBytes, level = null }) {
  const reasons = [];
  if (platform !== "darwin") return { verdict: "unknown", reasons: [`not macOS (${platform}): host memory not measured`] };
  // Anything that is not a finite number in 0..100 is unreadable. No live caller can pass one (parseFreePct
  // returns an integer or null), but a NaN would compare false against every threshold below and read ok.
  if (typeof freePct !== "number" || !Number.isFinite(freePct) || freePct < 0 || freePct > 100) return { verdict: "unknown", reasons: ["memory_pressure unreadable: free memory unknown"] };
  let verdict = "ok";
  const raise = (v, why) => {
    const rank = { ok: 0, pressure: 1, critical: 2 };
    if (rank[v] > rank[verdict]) verdict = v;
    reasons.push(why);
  };
  if (freePct < CRITICAL_FREE_PCT) raise("critical", `free memory ${freePct}% < ${CRITICAL_FREE_PCT}%`);
  else if (freePct < PRESSURE_FREE_PCT) raise("pressure", `free memory ${freePct}% < ${PRESSURE_FREE_PCT}%`);
  if (swap === null) reasons.push("swap unreadable");
  else if (swap.totalBytes > 0 && swap.usedBytes / swap.totalBytes >= SWAP_CRITICAL_SHARE) {
    const levelKnown = level === 1 || level === 2 || level === 4;
    const swapWhy = `swap ${(swap.usedBytes / GiB).toFixed(1)}G of ${(swap.totalBytes / GiB).toFixed(1)}G used`;
    if (!levelKnown) {
      raise("critical", swapWhy);
      reasons.push("kernel pressure level unreadable (swap alone decides)");
    } else if (level >= 2 || freePct < PRESSURE_FREE_PCT) raise("critical", swapWhy);
  }
  if (level === 4) raise("critical", "kernel memory pressure level 4 (critical)");
  // The Chrome runaway check needs both readings. If either failed, the check could not run: a
  // host that would otherwise read ok is UNKNOWN (refuse), and a known pressure or critical
  // verdict stands with the gap named. A failed probe never reads as a healthy zero.
  const chromeKnown = chrome !== null && chrome !== undefined;
  const memKnown = Number.isFinite(memBytes) && memBytes > 0;
  if (!chromeKnown || !memKnown) {
    const gap = !chromeKnown && !memKnown ? "Chrome and physical memory unreadable" : !chromeKnown ? "Chrome memory unreadable (ps failed)" : "physical memory unreadable (hw.memsize failed)";
    reasons.push(gap);
    if (verdict === "ok") verdict = "unknown";
  } else if (chrome.rssBytes / memBytes > CHROME_RUNAWAY_SHARE) {
    raise("pressure", `Chrome holds ${(chrome.rssBytes / GiB).toFixed(1)}G in ${chrome.procs} processes (> ${CHROME_RUNAWAY_SHARE * 100}% of RAM)`);
  }
  return { verdict, reasons };
}

export function summary(reading, { freePct, swap, chrome, consumers }) {
  const sw = swap ? `${(swap.usedBytes / GiB).toFixed(1)}/${(swap.totalBytes / GiB).toFixed(1)}G` : "?";
  const ch = chrome ? `${chrome.procs}p/${(chrome.rssBytes / GiB).toFixed(1)}G` : "?";
  const why = reading.reasons.length ? ` (${reading.reasons.join("; ")})` : "";
  const top = consumers === undefined ? "" : ` top=${formatConsumers(consumers)}`;
  return `host=${reading.verdict} free=${freePct ?? "?"}% swap=${sw} chrome=${ch}${top}${why}`;
}

/**
 * The tick heartbeat line: the verdict and COARSE causes only. The tick throttles an
 * identical result (lane-tick.sh, QUIET_HEARTBEAT_MIN), so a figure that moves every run
 * (free 42% → 41%) would push a heartbeat commit to Alpha every five minutes. Causes are
 * named, never measured, here; --json and the plain line carry the numbers.
 */
export function tickSummary(reading, consumers = undefined) {
  const tags = [];
  for (const r of reading.reasons) {
    if (/^free memory .*< 10%/.test(r)) tags.push("free<10%");
    else if (/^free memory /.test(r)) tags.push("free<20%");
    else if (/^swap .* used$/.test(r)) tags.push("swap>=80%");
    else if (/^Chrome holds /.test(r)) tags.push("chrome-runaway");
    else if (/^kernel pressure level unreadable/.test(r)) tags.push("pressure-level-unreadable");
    else if (/^kernel memory pressure level 4/.test(r)) tags.push("kernel-critical");
    else if (/^swap unreadable$/.test(r)) tags.push("swap-unreadable");
    else if (/memory_pressure unreadable/.test(r)) tags.push("memory-unreadable");
    else if (/^not macOS/.test(r)) tags.push("not-macos");
    else if (/unreadable \(ps failed\)|Chrome and physical memory unreadable/.test(r)) tags.push("chrome-unreadable");
    else if (/physical memory unreadable/.test(r)) tags.push("memsize-unreadable");
    else tags.push("other");
  }
  // top= is appended only when the caller passed consumers AND the host is not ok. A healthy tick stays exactly
  // "host=ok" (build-tick.sh compares to that string, and a healthy host's consumers would change the heartbeat
  // every tick). The verdict and the tags above are computed before, and without, the consumers: they cannot move it.
  const top = consumers !== undefined && reading.verdict !== "ok" ? ` top=${formatConsumers(consumers)}` : "";
  return `host=${reading.verdict}${tags.length ? ` (${tags.join(",")})` : ""}${top}`;
}

/** `sysctl -n hw.memsize` → bytes, or null when the command failed or printed no positive integer. */
export function parseMemBytes(text) {
  if (text === null || text === undefined) return null;
  const t = String(text).trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const EXIT = { ok: 0, pressure: 3, critical: 3, unknown: 4 };

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 10000 });
  return r.status === 0 ? r.stdout : null;
}

/** The live probe. `platform` and `runner` are injectable so the self-test drives the real measure → judge path. */
export function measure({ platform = process.platform, runner = run } = {}) {
  if (platform !== "darwin") return { platform, freePct: null, swap: null, chrome: null, memBytes: null, level: null, consumers: null };
  const psText = runner("ps", ["-axo", "rss=,comm="]); // one ps call feeds both readings
  return {
    platform,
    freePct: parseFreePct(runner("memory_pressure", ["-Q"])),
    swap: parseSwap(runner("sysctl", ["-n", "vm.swapusage"])),
    chrome: parseChrome(psText),
    consumers: parseConsumers(psText),
    memBytes: parseMemBytes(runner("sysctl", ["-n", "hw.memsize"])),
    level: parseKernelLevel(runner("sysctl", ["-n", "kern.memorystatus_vm_pressure_level"])),
  };
}

function selfTest() {
  const G8 = 8 * GiB;
  const ps = (n, kib) => Array.from({ length: n }, () => `${kib} /Applications/Google Chrome.app/Contents/MacOS/Google Chrome Helper (Renderer)`).join("\n");
  const cases = [
    ["parses free percentage", parseFreePct("The system has 8589934592 (2097152 pages)\nSystem-wide memory free percentage: 42%") === 42],
    ["unreadable memory_pressure is null", parseFreePct("command not found") === null && parseFreePct(null) === null],
    ["out-of-range percentage is null", parseFreePct("memory free percentage: 140%") === null],
    ["parses swap in M", JSON.stringify(parseSwap("total = 2048.00M  used = 1024.00M  free = 1024.00M  (encrypted)")) === JSON.stringify({ totalBytes: 2048 * 1024 ** 2, usedBytes: 1024 * 1024 ** 2 })],
    ["unreadable swap is null", parseSwap("") === null],
    ["counts Chrome processes and RSS, ignores others", (() => { const c = parseChrome(`${ps(3, 1048576)}\n  2048 /usr/sbin/cfprefsd\n 512 /System/Library/Safari`); return c.procs === 3 && c.rssBytes === 3 * GiB; })()],
    ["healthy host is ok (exit 0)", (() => { const r = judge({ platform: "darwin", freePct: 45, swap: { totalBytes: 2 * GiB, usedBytes: 0.2 * GiB }, chrome: { procs: 10, rssBytes: 0.8 * GiB }, memBytes: G8 }); return r.verdict === "ok" && EXIT[r.verdict] === 0; })()],
    ["low free memory is pressure (refuse, exit 3)", (() => { const r = judge({ platform: "darwin", freePct: 15, swap: { totalBytes: 2 * GiB, usedBytes: 0 }, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8 }); return r.verdict === "pressure" && EXIT[r.verdict] === 3; })()],
    ["very low free memory is critical", judge({ platform: "darwin", freePct: 5, swap: { totalBytes: 2 * GiB, usedBytes: 0 }, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8 }).verdict === "critical"],
    ["swap at 80% of total with kernel level 2 is critical", judge({ platform: "darwin", freePct: 39, swap: { totalBytes: 4 * GiB, usedBytes: 3.5 * GiB }, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8, level: 2 }).verdict === "critical"],
    ["the 2026-11-27 reading (46% free, 6.1 of 7.0G swap, kernel level 1) is ok, and its tick line is exactly host=ok", (() => { const r = judge({ platform: "darwin", freePct: 46, swap: { totalBytes: 7 * GiB, usedBytes: 6.1 * GiB }, chrome: { procs: 12, rssBytes: 0.6 * GiB }, memBytes: 2 * G8, level: 1 }); return r.verdict === "ok" && tickSummary(r) === "host=ok"; })()],
    ["the pressure-line boundary with high swap and level 1: 20% free is not raised, 19% is (pressure line, critical via swap)", judge({ platform: "darwin", freePct: 20, swap: { totalBytes: 4 * GiB, usedBytes: 4 * GiB }, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8, level: 1 }).verdict === "ok" && judge({ platform: "darwin", freePct: 19, swap: { totalBytes: 4 * GiB, usedBytes: 3.2 * GiB }, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8, level: 1 }).verdict === "critical"],
    ["a free-memory value that is not a finite number in 0..100 is unknown, never ok, even with swap full", [NaN, "46", "abc", Infinity, 101, -1].every((f) => judge({ platform: "darwin", freePct: f, swap: { totalBytes: 4 * GiB, usedBytes: 4 * GiB }, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8 }).verdict === "unknown")],
    ["level 1 with high swap and 25% free (above the pressure line) is NOT critical: the flapping free% no longer decides", (() => { const r = judge({ platform: "darwin", freePct: 25, swap: { totalBytes: 4 * GiB, usedBytes: 4 * GiB }, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8, level: 1 }); return r.verdict === "ok" && tickSummary(r) === "host=ok"; })()],
    ["level 2 with high swap is critical even at 46% free", (() => { const r = judge({ platform: "darwin", freePct: 46, swap: { totalBytes: 4 * GiB, usedBytes: 4 * GiB }, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8, level: 2 }); return r.verdict === "critical" && tickSummary(r) === "host=critical (swap>=80%)"; })()],
    ["unreadable kernel level (null or missing) with high swap is critical, never ok, and the gap is named", (() => { const r = judge({ platform: "darwin", freePct: 46, swap: { totalBytes: 4 * GiB, usedBytes: 4 * GiB }, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8 }); const r2 = judge({ platform: "darwin", freePct: 46, swap: { totalBytes: 4 * GiB, usedBytes: 4 * GiB }, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8 , level: null }); return r.verdict === "critical" && r2.verdict === "critical" && tickSummary(r) === "host=critical (swap>=80%,pressure-level-unreadable)" && /kernel pressure level unreadable/.test(r.reasons.join()); })()],
    ["a garbage kernel level (string, NaN, Infinity, 3, 0, 8) with high swap is critical; parseKernelLevel only accepts 1, 2, 4", ["garbage", "2", NaN, Infinity, 3, 0, 8, -1].every((l) => { const r = judge({ platform: "darwin", freePct: 46, swap: { totalBytes: 4 * GiB, usedBytes: 4 * GiB }, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8, level: l }); return r.verdict === "critical"; }) && parseKernelLevel("garbage") === null && parseKernelLevel("") === null && parseKernelLevel(null) === null && parseKernelLevel("3") === null && parseKernelLevel("2.0") === null && parseKernelLevel("1\n") === 1 && parseKernelLevel("2\n") === 2 && parseKernelLevel("4\n") === 4],
    ["low swap is unaffected by an unreadable or normal or warn level (ok stays ok)", [null, "garbage", 1, 2].every((l) => judge({ platform: "darwin", freePct: 46, swap: { totalBytes: 4 * GiB, usedBytes: 0.5 * GiB }, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8, level: l }).verdict === "ok")],
    ["free memory under the pressure line with high swap is critical whatever the level says", [1, 2, 4, null, "garbage"].every((l) => judge({ platform: "darwin", freePct: 15, swap: { totalBytes: 4 * GiB, usedBytes: 4 * GiB }, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8, level: l }).verdict === "critical")],
    ["kernel level 4 with low swap names itself: the tick line is exactly host=critical (kernel-critical)", tickSummary(judge({ platform: "darwin", freePct: 46, swap: { totalBytes: 4 * GiB, usedBytes: 0 }, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8, level: 4 })) === "host=critical (kernel-critical)"],
    ["kernel level 4 is a KNOWN level: with high swap the line carries no pressure-level-unreadable tag", (() => { const r = judge({ platform: "darwin", freePct: 46, swap: { totalBytes: 4 * GiB, usedBytes: 4 * GiB }, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8, level: 4 }); return r.verdict === "critical" && !/pressure-level-unreadable/.test(tickSummary(r)); })()],
    ["kernel level 4 alone is critical (low swap, unreadable swap, 46% free): never less severe than the kernel says", [{ totalBytes: 4 * GiB, usedBytes: 0 }, null].every((sw) => judge({ platform: "darwin", freePct: 46, swap: sw, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8, level: 4 }).verdict === "critical")],
    ["measure reads the kernel level through the runner (level 2 + high swap via scripted runner is critical; failed sysctl level is critical)", (() => { const mk = (lv) => (cmd, args) => cmd === "ps" ? "  2048 /usr/sbin/cfprefsd\n" : cmd === "memory_pressure" ? "System-wide memory free percentage: 46%" : args.join(" ") === "-n vm.swapusage" ? "total = 4096.00M  used = 4000.00M  free = 96.00M" : args.join(" ") === "-n hw.memsize" ? String(8 * GiB) : args.join(" ") === "-n kern.memorystatus_vm_pressure_level" ? lv : null; const v = (lv) => judge(measure({ platform: "darwin", runner: mk(lv) })).verdict; return v("1\n") === "ok" && v("2\n") === "critical" && v(null) === "critical" && v("zzz") === "critical"; })()],
    ["a Chrome relaunch storm (> 25% of RAM) is pressure even with free memory showing", (() => { const c = parseChrome(ps(40, 65536)); const r = judge({ platform: "darwin", freePct: 30, swap: { totalBytes: 2 * GiB, usedBytes: 0 }, chrome: c, memBytes: G8 }); return r.verdict === "pressure" && /Chrome holds 2\.5G in 40 processes/.test(r.reasons.join()); })()],
    ["unreadable free memory is unknown (refuse, exit 4), never ok", (() => { const r = judge({ platform: "darwin", freePct: null, swap: null, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8 }); return r.verdict === "unknown" && EXIT[r.verdict] === 4; })()],
    ["not macOS is unknown, never ok", judge({ platform: "linux", freePct: 90, swap: null, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8 }).verdict === "unknown"],
    ["unreadable swap never lowers a pressure verdict", judge({ platform: "darwin", freePct: 12, swap: null, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8 }).verdict === "pressure"],
    ["summary line names the verdict and the reason", /^host=pressure free=15% swap=0\.0\/2\.0G chrome=0p\/0\.0G \(free memory 15% < 20%\)$/.test(summary(judge({ platform: "darwin", freePct: 15, swap: { totalBytes: 2 * GiB, usedBytes: 0 }, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8 }), { freePct: 15, swap: { totalBytes: 2 * GiB, usedBytes: 0 }, chrome: { procs: 0, rssBytes: 0 } }))],
    ["tick summary is coarse: two readings that differ only in figures give the same line", (() => {
      const a = judge({ platform: "darwin", freePct: 15, swap: { totalBytes: 2 * GiB, usedBytes: 0.1 * GiB }, chrome: { procs: 3, rssBytes: 0.2 * GiB }, memBytes: G8 });
      const b = judge({ platform: "darwin", freePct: 17, swap: { totalBytes: 2 * GiB, usedBytes: 0.4 * GiB }, chrome: { procs: 9, rssBytes: 0.5 * GiB }, memBytes: G8 });
      return tickSummary(a) === "host=pressure (free<20%)" && tickSummary(a) === tickSummary(b);
    })()],
    ["tick summary names a Chrome runaway and an unknown host", tickSummary(judge({ platform: "darwin", freePct: 30, swap: { totalBytes: 2 * GiB, usedBytes: 0 }, chrome: parseChrome(ps(40, 65536)), memBytes: G8 })) === "host=pressure (chrome-runaway)" && tickSummary(judge({ platform: "darwin", freePct: null, swap: null, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8 })) === "host=unknown (memory-unreadable)"],
    ["a healthy host's tick summary is just host=ok", tickSummary(judge({ platform: "darwin", freePct: 60, swap: { totalBytes: 2 * GiB, usedBytes: 0 }, chrome: { procs: 2, rssBytes: 0.1 * GiB }, memBytes: G8 })) === "host=ok"],
    ["a failed ps read is null, never zero Chrome", parseChrome(null) === null],
    ["garbled ps output is null (unknown), never zero Chrome", parseChrome("garbled process output") === null && parseChrome("  2048 /usr/sbin/cfprefsd\nnot a row") === null],
    ["an rss row with no command, or an rss no process can have, is null (unknown)", parseChrome("2048   \n") === null && parseChrome("9".repeat(400) + " /usr/sbin/cfprefsd\n") === null && parseChrome("9".repeat(400) + " /Applications/Google Chrome\n") === null],
    ["empty ps output is null (unknown): a real ps -ax always lists a process", parseChrome("") === null && parseChrome("\n  \n") === null],
    ...(() => {
      // Through the REAL measure → judge path with a scripted runner (review of #2550, 4659957776).
      const healthy = { memory_pressure: "System-wide memory free percentage: 45%", "sysctl -n vm.swapusage": "total = 2048.00M  used = 100.00M  free = 1948.00M", "sysctl -n hw.memsize": String(8 * GiB) };
      const runner = (ps) => (cmd, args) => (cmd === "ps" ? ps : cmd === "memory_pressure" ? healthy.memory_pressure : healthy[`${cmd} ${args.join(" ")}`] ?? null);
      const verdict = (ps) => judge(measure({ platform: "darwin", runner: runner(ps) })).verdict;
      return [
        ["measure→judge: a valid ps listing with no Chrome on a healthy host is ok (control)", verdict("  2048 /usr/sbin/cfprefsd\n  512 /sbin/launchd\n") === "ok"],
        ["measure→judge: ps that SUCCEEDED with garbled output is unknown, never ok", verdict("garbled process output") === "unknown"],
        ["measure→judge: ps that SUCCEEDED with empty output is unknown, never ok", verdict("") === "unknown"],
        ["measure→judge: a failed ps (null) is unknown, never ok", verdict(null) === "unknown"],
      ];
    })(),
    ["garbled ps on an otherwise healthy host is UNKNOWN, never ok", judge({ platform: "darwin", freePct: 45, swap: { totalBytes: 2 * GiB, usedBytes: 0 }, chrome: parseChrome("garbled process output"), memBytes: G8 }).verdict === "unknown"],
    ["a failed or garbled hw.memsize is null", parseMemBytes(null) === null && parseMemBytes("") === null && parseMemBytes("abc") === null && parseMemBytes("0") === null && parseMemBytes("8589934592\n") === G8],
    ["ps failed on an otherwise healthy host is UNKNOWN (exit 4), never ok", (() => { const r = judge({ platform: "darwin", freePct: 45, swap: { totalBytes: 2 * GiB, usedBytes: 0.1 * GiB }, chrome: null, memBytes: G8 }); return r.verdict === "unknown" && EXIT[r.verdict] === 4 && tickSummary(r) === "host=unknown (chrome-unreadable)"; })()],
    ["hw.memsize failed on an otherwise healthy host is UNKNOWN, never ok", (() => { const r = judge({ platform: "darwin", freePct: 45, swap: { totalBytes: 2 * GiB, usedBytes: 0.1 * GiB }, chrome: { procs: 30, rssBytes: 4 * GiB }, memBytes: null }); return r.verdict === "unknown" && tickSummary(r) === "host=unknown (memsize-unreadable)"; })()],
    ["a known critical verdict stands when ps also failed, with the gap named", (() => { const r = judge({ platform: "darwin", freePct: 5, swap: { totalBytes: 2 * GiB, usedBytes: 0 }, chrome: null, memBytes: G8 }); return r.verdict === "critical" && tickSummary(r) === "host=critical (free<10%,chrome-unreadable)"; })()],
    ["control: ps answered with no Chrome at all is a real zero, and the host stays ok", (() => { const c = parseChrome("  2048 /usr/sbin/cfprefsd\n"); const r = judge({ platform: "darwin", freePct: 45, swap: { totalBytes: 2 * GiB, usedBytes: 0 }, chrome: c, memBytes: G8 }); return c.procs === 0 && r.verdict === "ok"; })()],
    ...(() => {
      // Consumers: categories only, never a raw name, and never a lever on the verdict.
      const L = [
        "1075200 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "1075200 /Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper",
        " 1843200 /Users/jane.doe/bin/acme-customer-tool",
        "  921600 /usr/local/bin/node",
        "  409600 /opt/homebrew/bin/ollama",
        "  204800 /Applications/Xcode.app/Contents/SharedFrameworks/SourceKit.framework/XPCServices/SourceKitService",
        "  204800 /Library/Developer/CoreSimulator/Volumes/iOS/RuntimeRoot/usr/libexec/backboardd",
        "  102400 /Applications/Docker.app/Contents/MacOS/com.docker.backend",
        "    2048 /usr/sbin/cfprefsd",
      ].join("\n");
      const c = parseConsumers(L, 7);
      const line = formatConsumers(c);
      const base = { platform: "darwin", freePct: 15, swap: { totalBytes: 2 * GiB, usedBytes: 0 }, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8 };
      const stripped = (o) => JSON.stringify(judge(o));
      return [
        ["consumers: every process maps to an allowlisted category (chrome, node, xcode, ollama, docker, simulator, other)", c.every((x) => CONSUMER_CATEGORIES.includes(x.category)) && ["chrome", "node", "xcode", "ollama", "docker", "simulator", "other"].every((k) => c.some((x) => x.category === k))],
        ["consumers: sums per category, counts processes, rounds MB to 100 (chrome 2 procs, 2100MB), orders descending", c[0].category === "chrome" && c.find((x) => x.category === "other").mb === 1800 && c.find((x) => x.category === "chrome").procs === 2 && c.find((x) => x.category === "chrome").mb === 2100 && parseConsumers(L).length === 3],
        ["consumers: the public line carries no raw name, path, user or binary name", !/acme|jane|Users|\/[A-Za-z]|Applications|Library|homebrew|backboardd|SourceKit|cfprefsd|com\.docker/.test(line) && /^([a-z]+:\d+p\/\d+MB,?)+$/.test(line)],
        ["consumers: a raw name that tries to forge a category or the heartbeat separator stays 'other'", (() => { const x = parseConsumers("1048576 /tmp/chrome;host=ok,\n"); return x.length === 1 && x[0].category === "other" && formatConsumers(x) === "other:1p/1000MB"; })()],
        ["consumers: null, empty, whitespace and garbled ps are unknown, never a fabricated field", parseConsumers(null) === null && parseConsumers(undefined) === null && parseConsumers("") === null && parseConsumers("\n  \n") === null && parseConsumers("garbled process output") === null && parseConsumers("  2048 /usr/sbin/cfprefsd\nnot a row") === null && formatConsumers(null) === "unknown" && formatConsumers([]) === "unknown"],
        ["consumers: a category outside the allowlist is refused at the formatter (unknown), never printed", formatConsumers([{ category: "/Users/jane/secret", procs: 1, mb: 100 }]) === "unknown"],
        ["consumers: tick line on a non-ok host appends top=…; unreadable consumers read top=unknown", tickSummary(judge(base), c.slice(0, 2)) === `host=pressure (free<20%) top=${formatConsumers(c.slice(0, 2))}` && tickSummary(judge(base), null) === "host=pressure (free<20%) top=unknown"],
        ["consumers: a healthy host's tick line stays exactly host=ok, with or without consumers (build-tick compares to that string)", [undefined, null, c].every((x) => tickSummary(judge({ ...base, freePct: 60 }), x) === "host=ok")],
        ["consumers: the verdict and reasons are IDENTICAL with, without, and with unreadable consumer data (judge takes none)", (() => { const v = (m) => stripped(m); return [{}, { consumers: c }, { consumers: null }, { consumers: [{ category: "chrome", procs: 99, mb: 99999 }] }].every((extra) => v({ ...base, ...extra }) === v(base)) && [45, 15, 5].every((f) => stripped({ ...base, freePct: f, consumers: c }) === stripped({ ...base, freePct: f })); })()],
        ["consumers: through measure→judge, a garbled ps changes the consumers part to unknown and nothing else the verdict did not already decide", (() => { const mk = (ps) => (cmd, args) => cmd === "ps" ? ps : cmd === "memory_pressure" ? "System-wide memory free percentage: 45%" : args.join(" ") === "-n vm.swapusage" ? "total = 2048.00M  used = 100.00M  free = 1948.00M" : args.join(" ") === "-n hw.memsize" ? String(G8) : args.join(" ") === "-n kern.memorystatus_vm_pressure_level" ? "1" : null; const good = measure({ platform: "darwin", runner: mk(L) }); const bad = measure({ platform: "darwin", runner: mk("garbled process output") }); return good.consumers !== null && bad.consumers === null && judge(good).verdict === "pressure" && judge(bad).verdict === "unknown" && tickSummary(judge(bad), bad.consumers) === "host=unknown (chrome-unreadable) top=unknown"; })()],
        ["consumers: --json and the plain line carry categories only", (() => { const m = { ...base, consumers: c }; const j = JSON.stringify({ ...m, ...judge(m) }); return !/acme|jane|Users|Applications|homebrew/.test(j) && !/acme|jane|Users|Applications|homebrew/.test(summary(judge(m), m)); })()],
        ["consumers: a non-macOS measure reports consumers null", measure({ platform: "linux" }).consumers === null],
      ];
    })(),
  ];
  let failed = 0;
  for (const [name, ok] of cases) { if (!ok) { failed++; console.error(`FAIL ${name}`); } }
  console.log(failed === 0 ? `host-health self-test: ${cases.length}/${cases.length} cases classified correctly (ok, pressure, critical, Chrome runaway, unknown refuses).` : `host-health self-test FAILED: ${failed} of ${cases.length}.`);
  return failed === 0 ? 0 : 1;
}

if (isMainModule(process.argv[1], import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes("--self-test")) process.exit(selfTest());
  const m = measure();
  const reading = judge(m);
  if (argv.includes("--json")) console.log(JSON.stringify({ ...m, ...reading }, null, 2));
  else if (argv.includes("--tick-summary")) console.log(tickSummary(reading, m.consumers));
  else console.log(summary(reading, m));
  process.exit(EXIT[reading.verdict]);
}
