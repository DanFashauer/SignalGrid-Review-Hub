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
// `sysctl -n hw.memsize`, and `ps -axo rss=,comm=`. Writes nothing.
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
/** Free memory below this share, or swap above SWAP_CRITICAL_SHARE of its total, is critical. */
export const CRITICAL_FREE_PCT = 10;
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
 * Pure verdict. Unknown free memory is "unknown" (refuse), never "ok". Swap and Chrome
 * only ever raise the verdict; an unreadable swap line is reported, and the verdict is
 * then decided by free memory alone.
 */
/**
 * `ps -axo rss=,comm=` → the top `n` process NAMES by summed RSS, as `name:NNNNMB,…`, or null.
 * Names only: `comm=` carries a full path (which can hold the home directory), so only the text
 * after the last "/" is kept, and the delimiters this field and the heartbeat use (`, ; : =`) are
 * defanged. MB is rounded to 100 so a figure that wobbles by a few MB does not defeat the tick's
 * identical-result throttle. Any unparseable row, or no usable row, gives null: never a fabricated field.
 */
export function topConsumers(listing, n = 3) {
  if (listing === null || listing === undefined) return null;
  const byName = new Map();
  for (const line of String(listing).split("\n")) {
    if (line.trim() === "") continue;
    const m = /^\s*(\d+)\s+(\S.*)$/.exec(line);
    if (!m) return null;
    const kib = Number(m[1]);
    if (!Number.isSafeInteger(kib * 1024)) return null;
    const name = m[2].trim().split(/\s-/)[0].split("/").pop().replace(/[^\x20-\x7e]|[,;:=]/g, "_").trim().slice(0, 40);
    if (name === "") continue;
    byName.set(name, (byName.get(name) ?? 0) + kib);
  }
  const ranked = [...byName].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, n);
  if (ranked.length === 0) return null;
  return ranked.map(([name, kib]) => `${name}:${Math.max(100, Math.round(kib / 1024 / 100) * 100)}MB`).join(",");
}

export function judge({ platform, freePct, swap, chrome, memBytes }) {
  const reasons = [];
  if (platform !== "darwin") return { verdict: "unknown", reasons: [`not macOS (${platform}): host memory not measured`] };
  if (freePct === null || freePct === undefined) return { verdict: "unknown", reasons: ["memory_pressure unreadable: free memory unknown"] };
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
    raise("critical", `swap ${(swap.usedBytes / GiB).toFixed(1)}G of ${(swap.totalBytes / GiB).toFixed(1)}G used`);
  }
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

export function summary(reading, { freePct, swap, chrome, top }) {
  const sw = swap ? `${(swap.usedBytes / GiB).toFixed(1)}/${(swap.totalBytes / GiB).toFixed(1)}G` : "?";
  const ch = chrome ? `${chrome.procs}p/${(chrome.rssBytes / GiB).toFixed(1)}G` : "?";
  const why = reading.reasons.length ? ` (${reading.reasons.join("; ")})` : "";
  const tp = top ? ` top=${top}` : "";
  return `host=${reading.verdict} free=${freePct ?? "?"}% swap=${sw} chrome=${ch}${tp}${why}`;
}

/**
 * The tick heartbeat line: the verdict and COARSE causes only. The tick throttles an
 * identical result (lane-tick.sh, QUIET_HEARTBEAT_MIN), so a figure that moves every run
 * (free 42% → 41%) would push a heartbeat commit to Alpha every five minutes. Causes are
 * named, never measured, here; --json and the plain line carry the numbers.
 */
export function tickSummary(reading, top = null) {
  const tags = [];
  for (const r of reading.reasons) {
    if (/^free memory .*< 10%/.test(r)) tags.push("free<10%");
    else if (/^free memory /.test(r)) tags.push("free<20%");
    else if (/^swap .* used$/.test(r)) tags.push("swap>=80%");
    else if (/^Chrome holds /.test(r)) tags.push("chrome-runaway");
    else if (/^swap unreadable$/.test(r)) tags.push("swap-unreadable");
    else if (/memory_pressure unreadable/.test(r)) tags.push("memory-unreadable");
    else if (/^not macOS/.test(r)) tags.push("not-macos");
    else if (/unreadable \(ps failed\)|Chrome and physical memory unreadable/.test(r)) tags.push("chrome-unreadable");
    else if (/physical memory unreadable/.test(r)) tags.push("memsize-unreadable");
    else tags.push("other");
  }
  // top= only on a host that is NOT ok: a healthy tick stays exactly "host=ok" (build-tick.sh compares to that
  // string, and a healthy host's top names would otherwise change the heartbeat every tick).
  const tp = top && reading.verdict !== "ok" ? ` top=${top}` : "";
  return `host=${reading.verdict}${tags.length ? ` (${tags.join(",")})` : ""}${tp}`;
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
  if (platform !== "darwin") return { platform, freePct: null, swap: null, chrome: null, memBytes: null, top: null };
  const psText = runner("ps", ["-axo", "rss=,comm="]); // one ps call feeds both readings
  return {
    platform,
    freePct: parseFreePct(runner("memory_pressure", ["-Q"])),
    swap: parseSwap(runner("sysctl", ["-n", "vm.swapusage"])),
    chrome: parseChrome(psText),
    top: topConsumers(psText),
    memBytes: parseMemBytes(runner("sysctl", ["-n", "hw.memsize"])),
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
    ["swap at 80% of total is critical even with free memory showing", judge({ platform: "darwin", freePct: 40, swap: { totalBytes: 4 * GiB, usedBytes: 3.5 * GiB }, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8 }).verdict === "critical"],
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
    ...(() => {
      // topConsumers: the NAMES holding the memory, so a stall can be acted on without sitting at the Mac.
      const L = [
        "1075200 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "1075200 /Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome",
        " 1843200 /Users/someone/bin/bonsai --secret-flag=hunter2", // args cannot appear in comm=, but must never leak if they did
        "  921600 /Applications/Claude.app/Contents/MacOS/Claude",
        "    2048 /usr/sbin/cfprefsd",
      ].join("\n");
      const t = topConsumers(L);
      const leak = topConsumers("2048000 /Users/someone/Library/bin/leakyd\n 1024 /sbin/launchd\n");
      return [
        ["topConsumers groups rows by basename and sums RSS (two Chrome rows become one 2100MB entry)", typeof t === "string" && t.startsWith("Google Chrome:2100MB,")],
        ["topConsumers orders descending and keeps N=3: Chrome, bonsai, Claude; cfprefsd cut", t === "Google Chrome:2100MB,bonsai:1800MB,Claude:900MB"],
        ["topConsumers honours n", topConsumers(L, 1) === "Google Chrome:2100MB" && topConsumers(L, 2) === "Google Chrome:2100MB,bonsai:1800MB"],
        ["topConsumers is basename-only: no path, home directory or slash in the output", typeof leak === "string" && leak === "leakyd:2000MB,launchd:100MB" && !/\/|someone|Users|Library/.test(leak) && !/\/Users\/|someone/.test(t)],
        ["topConsumers: empty, whitespace and null input give no field", topConsumers("") === null && topConsumers("\n  \n") === null && topConsumers(null) === null && topConsumers(undefined) === null],
        ["topConsumers: garbled input gives no field, never a fabricated one", topConsumers("garbled process output") === null && topConsumers("  2048 /usr/sbin/cfprefsd\nnot a row") === null && topConsumers("2048   \n") === null],
        ["topConsumers: delimiters in a name cannot forge the field or the heartbeat's '; ' separator", (() => { const x = topConsumers("1048576 /tmp/a,b;c=d:e"); return typeof x === "string" && /^[^,;=]+:\d+MB$/.test(x); })()],
        ["tick summary carries top= beside host= on a non-ok host, and stays exactly host=ok on a healthy one (build-tick compares to that string)", (() => {
          const bad = judge({ platform: "darwin", freePct: 15, swap: { totalBytes: 2 * GiB, usedBytes: 0 }, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8 });
          const ok = judge({ platform: "darwin", freePct: 60, swap: { totalBytes: 2 * GiB, usedBytes: 0 }, chrome: { procs: 0, rssBytes: 0 }, memBytes: G8 });
          return typeof t === "string" && tickSummary(bad, t) === "host=pressure (free<20%) top=" + t && tickSummary(bad, null) === "host=pressure (free<20%)" && tickSummary(ok, t) === "host=ok";
        })()],
        ["measure→judge→tickSummary: the real path surfaces top= from one ps listing, and a path never reaches the line", (() => {
          const runner = (cmd, args) => cmd === "ps" ? "4194304 /Users/someone/Applications/bonsai\n 1024 /sbin/launchd\n" : cmd === "memory_pressure" ? "System-wide memory free percentage: 12%" : `${cmd} ${args.join(" ")}` === "sysctl -n vm.swapusage" ? "total = 2048.00M  used = 100.00M  free = 1948.00M" : `${cmd} ${args.join(" ")}` === "sysctl -n hw.memsize" ? String(G8) : null;
          const m = measure({ platform: "darwin", runner });
          const line = tickSummary(judge(m), m.top);
          return line === "host=pressure (free<20%) top=bonsai:4100MB,launchd:100MB" && !/Users|someone/.test(line) && /top=bonsai:4100MB,launchd:100MB/.test(summary(judge(m), m));
        })()],
        // MUTANT: a grouper that keeps the path (what a leaking implementation would emit) must fail the basename-only assertion.
        ["mutant: a path-keeping grouper is rejected by the same basename-only predicate", (() => { const mutant = (txt) => `${String(txt).split("\n")[0].replace(/^\s*\d+\s+/, "")}:2000MB`; const out = mutant("2048000 /Users/someone/Library/bin/leakyd"); const passesBasenameOnly = out === "leakyd:2000MB,launchd:100MB" && !/\/|someone|Users|Library/.test(out); return passesBasenameOnly === false; })()],
      ];
    })(),
    ["control: ps answered with no Chrome at all is a real zero, and the host stays ok", (() => { const c = parseChrome("  2048 /usr/sbin/cfprefsd\n"); const r = judge({ platform: "darwin", freePct: 45, swap: { totalBytes: 2 * GiB, usedBytes: 0 }, chrome: c, memBytes: G8 }); return c.procs === 0 && r.verdict === "ok"; })()],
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
  else if (argv.includes("--tick-summary")) console.log(tickSummary(reading, m.top));
  else console.log(summary(reading, m));
  process.exit(EXIT[reading.verdict]);
}
