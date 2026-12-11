// Brain failover: diagnose why an executor did not run a unit, and pick where the SAME unit may be
// re-issued (owner-directed 2026-12-11, DR-072).
//
// Owner, 2026-12-11: "Anytime the brain fails it needs to figure out what is causing the problem, and while
// that's happening the work should [not] stop — it should hand off the work to the same brain but using
// Claude or Codex with the same flow that's currently running."
//
// Closed set of causes, read from evidence only:
//   availability: usage_limit, rate_limit, provider_unreachable, host_unhealthy  -> the unit may fail over
//                 coordinator_stale (the watchdog's cause: a takeover, never a pass failover)
//   work:         work_failure (malformed answer, proof refused, head/model/effort mismatch, findings
//                 unanswered)                                                  -> stops with a HAND, as before
//   unknown:      anything else, including missing or unreadable evidence     -> stops with a HAND, as before
// Unknown is never read as available, and a work failure is never retried on another model to get a green.
//
// Pure: no clock, no randomness, no I/O. The caller injects the time (atMs) and every piece of evidence.
import { createHash } from "node:crypto";

export const AVAILABILITY_CAUSES = Object.freeze(["usage_limit", "rate_limit", "provider_unreachable", "host_unhealthy", "coordinator_stale"]);
export const FAILOVER_CAUSES = Object.freeze(["usage_limit", "rate_limit", "provider_unreachable", "host_unhealthy"]);
export const CAUSES = Object.freeze([...AVAILABILITY_CAUSES, "work_failure", "unknown"]);

// The provider each local lane runs on. Cloud lanes name theirs in the qualified executorRef.
export const LANE_PROVIDER = Object.freeze({ "local-llm": "bonsai", "local-claude": "claude", "local-codex": "codex" });
// The cloud lane standing in as an independent provider for pass 2 or pass 3 when the two local sessions
// cannot stay on different providers. A cloud worker, on the cloud account, never the Mac's.
export const CLOUD_REVIEW_LANE = "cloud-review";
const PROVIDERS = ["claude", "codex"];
const other = (provider) => (provider === "claude" ? "codex" : provider === "codex" ? "claude" : null);

// The lanes a unit may be re-issued on. Pass 1 and pass 4 stay on their cloud lane and swap provider.
export const FAILOVER_LANES = Object.freeze({
  decision: Object.freeze(["local-claude", "local-codex"]),
  "pass:1": Object.freeze(["cloud-build"]),
  "pass:2": Object.freeze(["local-claude", "local-codex", CLOUD_REVIEW_LANE]),
  "pass:3": Object.freeze(["local-claude", "local-codex", CLOUD_REVIEW_LANE]),
  "pass:4": Object.freeze(["cloud-final"]),
});

const DIGEST = /^[0-9a-f]{64}$/;
const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

// Usage-availability reason codes (scripts/lib/usage-availability.mjs) mapped to a cause. Anything not
// listed (stale, unknown, binding mismatch, no observation at all) is unknown.
const OBSERVATION_CAUSE = Object.freeze({
  rate_limit_reached: "rate_limit",
  ordinary_usage_disallowed: "usage_limit",
  spend_control_reached: "usage_limit",
});

// A failure text an executor wrapper relays from its provider CLI. Host trouble is deliberately NOT read
// from free text: "out of memory" in a model's answer may describe the code under test, so host_unhealthy
// comes only from the host verdict or an executor's structured `unavailable` field.
const TEXT_PATTERNS = [
  ["usage_limit", /\b(usage limit|weekly limit|limit reached|reached your [a-z0-9 .-]*limit|quota exceeded|out of (usage|credits))\b/i],
  ["rate_limit", /\b(429|rate[ -]?limit(ed)?|too many requests|overloaded)\b/i],
  ["provider_unreachable", /\b(ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|503 service unavailable|502 bad gateway|network (is )?unreachable|could not connect)\b/i],
];
const UNREACHABLE_SPAWN = new Set(["ETIMEDOUT", "ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH"]);

/** The cause behind a refused admission observation, from its reason code alone. */
export function causeFromObservation(observation) {
  const code = observation && typeof observation === "object" ? observation.reasonCode : undefined;
  const cause = typeof code === "string" && Object.hasOwn(OBSERVATION_CAUSE, code) ? OBSERVATION_CAUSE[code] : "unknown";
  return { cause, evidence: typeof code === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(code) ? `admission observation ${code}` : "no qualified admission observation" };
}

/**
 * The cause behind a unit that ran (or was refused at its parent) and did not complete.
 * `problem` is the runner's receipt check; a receipt problem on an answer that claimed success is a work failure.
 */
export function causeFromRun({ result, problem, terminal } = {}) {
  const ok = result && typeof result === "object" && !Array.isArray(result) ? result.ok : undefined;
  if (ok === false) {
    const declared = result.unavailable;
    if (typeof declared === "string" && FAILOVER_CAUSES.includes(declared)) return { cause: declared, evidence: `executor declared unavailable: ${declared}` };
    const why = typeof result.why === "string" ? result.why : "";
    for (const [cause, pattern] of TEXT_PATTERNS) if (pattern.test(why)) return { cause, evidence: `executor failure text matched the ${cause} pattern` };
  }
  const spawn = terminal && typeof terminal === "object" ? terminal.spawnError : null;
  if (typeof spawn === "string" && UNREACHABLE_SPAWN.has(spawn)) return { cause: "provider_unreachable", evidence: `executor spawn error ${spawn}` };
  if (ok === true && typeof problem === "string" && problem) return { cause: "work_failure", evidence: "the answer failed a route check" };
  if (ok !== false && ok !== true && typeof problem === "string" && problem && terminal?.status === 0) return { cause: "work_failure", evidence: "malformed answer" };
  return { cause: "unknown", evidence: ok === false ? "executor reported a failure with no recognised availability cause" : "no availability evidence" };
}

/** The cause when the local decision model cannot run at all. Only a host verdict that is not ok is evidence. */
export function causeFromHost(hostVerdict) {
  // host-health.mjs judge(): ok | pressure | critical | unknown. Only a measured pressure or critical is evidence.
  if (typeof hostVerdict === "string" && ["pressure", "critical"].includes(hostVerdict)) return { cause: "host_unhealthy", evidence: `host verdict ${hostVerdict}` };
  return { cause: "unknown", evidence: `host verdict ${typeof hostVerdict === "string" && /^[a-z]{1,16}$/.test(hostVerdict) ? hostVerdict : "unknown"}` };
}

/**
 * One diagnosis record. `atMs` comes from an injected clock (null when none was injected; never read here).
 * The evidence is a fixed phrase plus a reason code: no raw provider text, account scope or path is copied in.
 */
export function diagnosis({ unit, lane, provider = null, cause, evidence, atMs = null }) {
  const body = {
    cause: CAUSES.includes(cause) ? cause : "unknown",
    unit: typeof unit === "string" ? unit : "unknown",
    lane: typeof lane === "string" ? lane : "unknown",
    provider: typeof provider === "string" && provider ? provider : null,
    atMs: Number.isSafeInteger(atMs) && atMs >= 0 ? atMs : null,
    evidence: typeof evidence === "string" && evidence ? evidence.slice(0, 200) : "no evidence",
  };
  return { id: digest(body), ...body };
}

export const failsOver = (d) => Boolean(d) && FAILOVER_CAUSES.includes(d.cause);

/** A diagnosis as stored in a claim: exact keys, a recomputable id. */
export function validDiagnosis(d) {
  if (!d || typeof d !== "object" || Array.isArray(d)) return false;
  const keys = ["id", "cause", "unit", "lane", "provider", "atMs", "evidence"];
  if (Object.keys(d).length !== keys.length || !keys.every((k) => Object.hasOwn(d, k))) return false;
  if (!DIGEST.test(String(d.id)) || !CAUSES.includes(d.cause) || typeof d.unit !== "string" || typeof d.lane !== "string"
    || !(d.provider === null || (typeof d.provider === "string" && d.provider.length > 0 && d.provider.length <= 32))
    || !(d.atMs === null || (Number.isSafeInteger(d.atMs) && d.atMs >= 0))
    || typeof d.evidence !== "string" || !d.evidence || d.evidence.length > 200) return false;
  const { id, ...body } = d;
  return id === digest(body);
}

/**
 * A failover record as stored on an attempt and on the completed unit's checkpoint. The route slot keeps its
 * lane (the JobState worker); the record names the lane and provider that actually ran, and why.
 */
export function validFailover(f, unitId) {
  if (!f || typeof f !== "object" || Array.isArray(f)) return false;
  const keys = ["fromLane", "toLane", "provider", "reason", "diagnosis"];
  if (Object.keys(f).length !== keys.length || !keys.every((k) => Object.hasOwn(f, k))) return false;
  if (!Object.hasOwn(FAILOVER_LANES, unitId) || !FAILOVER_LANES[unitId].includes(f.toLane)) return false;
  if (typeof f.fromLane !== "string" || !f.fromLane || f.fromLane.length > 80 || !PROVIDERS.includes(f.provider)) return false;
  if (Object.hasOwn(LANE_PROVIDER, f.toLane) && LANE_PROVIDER[f.toLane] !== f.provider) return false;
  if (!["availability", "independence"].includes(f.reason)) return false;
  return validDiagnosis(f.diagnosis) && failsOver(f.diagnosis);
}

/**
 * Where the same unit may run next, in order. Never a lower tier (the caller keeps the pass's tier and effort),
 * never the provider whose account just failed for a local lane, never the provider the other independent pass
 * used (avoidProvider), and never off the Mac for a task that is not explicitly public.
 * @returns {{lane: string, provider: string}[]}
 */
export function failoverCandidates({ unitId, slotLane, failedLane, failedProvider, cause, avoidProvider = null, tried = [], isPublic = false }) {
  if (!FAILOVER_CAUSES.includes(cause) || isPublic !== true) return [];
  const seen = new Set(tried.map((t) => `${t.lane}\t${t.provider}`));
  const out = [];
  const add = (lane, provider) => {
    if (!PROVIDERS.includes(provider) || provider === avoidProvider || seen.has(`${lane}\t${provider}`)) return;
    seen.add(`${lane}\t${provider}`);
    out.push({ lane, provider });
  };
  if (unitId === "decision") {
    for (const lane of ["local-claude", "local-codex"]) if (lane !== failedLane && LANE_PROVIDER[lane] !== failedProvider) add(lane, LANE_PROVIDER[lane]);
  } else if (unitId === "pass:1" || unitId === "pass:4") {
    // A refused admission names no provider: try both, and the host's per-provider observation decides.
    if (PROVIDERS.includes(failedProvider)) add(slotLane, other(failedProvider));
    else for (const provider of PROVIDERS) add(slotLane, provider);
  } else if (unitId === "pass:2" || unitId === "pass:3") {
    if (cause !== "host_unhealthy") {
      for (const lane of ["local-claude", "local-codex"]) {
        if (lane !== failedLane && LANE_PROVIDER[lane] !== failedProvider) add(lane, LANE_PROVIDER[lane]);
      }
    }
    // The cloud account is a different account from the Mac's, so the failed provider is still a candidate
    // there, after the other one.
    const first = other(failedProvider) ?? "claude";
    add(CLOUD_REVIEW_LANE, first);
    add(CLOUD_REVIEW_LANE, other(first));
  }
  return out;
}

// ── Coordinator watchdog ──────────────────────────────────────────────────────────────────────────────────────
// Every session writes <session>.json {at, doing, blocked_on} into the brain-state heartbeats directory. Second's
// duty_watch.py is a zero-token status script: it ticks every 15 minutes whether or not any session is alive,
// so its tick is NOT a live coordinator (2026-12-11: every session was stale while that tick kept the dashboard
// looking alive). It now writes duty_watch.json with writer "duty_watch"; an older second.json whose `doing`
// starts "duty_watch" is the same script and is recognised too.
export const STATUS_SCRIPT_WRITERS = Object.freeze(["duty_watch"]);
const AT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?Z$/;

/** Milliseconds since the epoch for a heartbeat `at` (UTC, minute precision or finer), or null. */
export function parseHeartbeatAt(at) {
  const m = typeof at === "string" ? AT.exec(at) : null;
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map((x) => (x === undefined ? 0 : Number(x)));
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const ms = Date.UTC(y, mo - 1, d, h, mi, s);
  const back = new Date(ms);
  return back.getUTCDate() === d && back.getUTCMonth() === mo - 1 ? ms : null;
}

export function isStatusScriptTick(hb) {
  if (!hb || typeof hb !== "object") return false;
  if (STATUS_SCRIPT_WRITERS.includes(hb.writer) || STATUS_SCRIPT_WRITERS.includes(hb.name)) return true;
  return typeof hb.doing === "string" && STATUS_SCRIPT_WRITERS.some((w) => hb.doing.startsWith(w));
}

/**
 * Is the coordinator alive? heartbeats: [{ name, at, doing?, writer? }] (one per heartbeat file; an unreadable
 * file is { name, unreadable: true }). Live only when the coordinator's own SESSION heartbeat is at most maxAgeMs
 * old. Pure: nowMs is injected.
 * @returns {{ live: boolean, cause: null|"coordinator_stale"|"unknown", coordinator: string, sessionAt: string|null,
 *   ageMs: number|null, statusScriptAt: string|null, evidence: string, takeover: boolean }}
 */
export function coordinatorWatchdog({ heartbeats, nowMs, maxAgeMs = 45 * 60 * 1000, coordinator = "second" } = {}) {
  const out = (live, cause, evidence, extra = {}) => ({ live, cause, coordinator, sessionAt: null, ageMs: null, statusScriptAt: null, evidence,
    takeover: cause === "coordinator_stale", ...extra });
  if (!Number.isSafeInteger(nowMs) || nowMs < 0) return out(false, "unknown", "no clock reading was supplied");
  if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs <= 0) return out(false, "unknown", "no usable staleness bound");
  if (!Array.isArray(heartbeats)) return out(false, "unknown", "the heartbeat directory could not be read");
  const script = heartbeats.filter(isStatusScriptTick).map((hb) => parseHeartbeatAt(hb.at)).filter((ms) => ms !== null);
  const statusScriptAt = script.length ? new Date(Math.max(...script)).toISOString() : null;
  const own = heartbeats.filter((hb) => hb && hb.name === coordinator && !isStatusScriptTick(hb));
  if (own.some((hb) => hb.unreadable === true)) return out(false, "unknown", `the ${coordinator} heartbeat is unreadable`, { statusScriptAt });
  if (own.length === 0) {
    return out(false, "coordinator_stale", `no ${coordinator} session heartbeat${statusScriptAt ? " (only the zero-token status script is ticking)" : ""}`, { statusScriptAt });
  }
  const at = own.map((hb) => parseHeartbeatAt(hb.at));
  if (at.some((ms) => ms === null)) return out(false, "unknown", `the ${coordinator} heartbeat has no readable time`, { statusScriptAt });
  const latest = Math.max(...at);
  const ageMs = nowMs - latest;
  const sessionAt = new Date(latest).toISOString();
  if (ageMs < 0) return out(false, "unknown", `the ${coordinator} heartbeat is in the future (clock skew)`, { sessionAt, statusScriptAt });
  if (ageMs > maxAgeMs) {
    return out(false, "coordinator_stale", `the ${coordinator} session heartbeat is ${Math.floor(ageMs / 60000)} min old, over the ${Math.floor(maxAgeMs / 60000)} min bound${statusScriptAt ? "; the status script still ticks, which is not a live coordinator" : ""}`,
      { sessionAt, ageMs, statusScriptAt });
  }
  return out(true, null, `the ${coordinator} session heartbeat is ${Math.floor(ageMs / 60000)} min old`, { sessionAt, ageMs, statusScriptAt });
}

/**
 * The cloud lane's takeover: route with the SAME task selector and route (runNext) only when the watchdog says the
 * coordinator is dark. Claims are compare-and-swap refs, so a coordinator that comes back cannot double-run a unit.
 */
export function routeIfCoordinatorDark(watch, options, run) {
  if (!watch || watch.takeover !== true) {
    return { status: watch?.live === true ? "coordinator-live" : "hand", why: watch?.live === true ? "the coordinator is live; the cloud lane does not route"
      : `coordinator state ${watch?.cause ?? "unknown"}: not a proved stale coordinator, so no takeover`, watchdog: watch ?? null };
  }
  return { ...run(options), watchdog: watch, takenOverBy: "cloud lane" };
}
