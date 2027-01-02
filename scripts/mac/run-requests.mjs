// run-requests.mjs — execute the simulation runs the cloud lane asked for.
//
//   pnpm run sim:run-requests              # run every PENDING request
//   pnpm run sim:run-requests --id <id>    # run one request by id
//   pnpm run sim:run-requests --plan       # print what would run, run nothing
//   pnpm run sim:run-requests --rerun      # include requests that already have a result
//   node scripts/mac/run-requests.mjs --self-test   # the awaiting-landing classifier and the host deferral, both directions
//
// THE LOOP THIS CLOSES. The cloud lane cannot execute anything on the owner's
// Mac, and the Mac lane cannot be reached by CI. Before this, the coordination
// bus was prose: a message saying "please run the harness", and a human
// remembering to. Prose leaves no artifact, so an unrun simulation and a passing
// one looked identical from the cloud side — the unearned affirmative, one layer
// out from the code it usually describes.
//
// Now the cloud writes a REQUEST (artifacts/sim-requests/<id>.json) naming
// operations from a fixed allowlist, and this runner writes a RESULT
// (artifacts/sim-results/<id>.json) recording what actually executed, on what
// machine, at what commit. A request with no result is PENDING and the gate says
// so on every run; it never reads as green.
//
// SAFETY. A request names KEYS, never commands. `scripts/lib/sim-operations.mjs`
// maps a key to argv, and nothing outside that map can be executed here. An
// operation this machine cannot honestly run is REFUSED and recorded as refused
// — never silently downgraded to a weaker run reported under the stronger name.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SIM_OPERATIONS, OPERATION_KEYS, EXECUTED_STATUSES, isExecutedSimResult } from "../lib/sim-operations.mjs";
import { measure as measureHost, judge as judgeHost, tickSummary } from "./host-health.mjs";
import { isMainModule } from "../lib/is-main.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
// SIGNALGRID_SIM_REQUEST_DIR: proof-harness override so the platform-refusal
// property can be observed against a SYNTHETIC request. proof:sim-requests
// used to assert refusals against whatever real requests happened to be
// pending — which went vacuous-then-red the moment the Mac completed the last
// pending request that contained a macOS-only operation (2026-08-18). The
// property under test is the runner's behavior, not the queue's contents, so
// the proof supplies its own fixture queue. Results still land in the real
// RES_DIR only on a real run; --plan writes nothing either way.
const REQ_DIR = process.env.SIGNALGRID_SIM_REQUEST_DIR
  ? resolve(process.env.SIGNALGRID_SIM_REQUEST_DIR)
  : join(repo, "artifacts/sim-requests");
const RES_DIR = join(repo, "artifacts/sim-results");

const argv = process.argv.slice(2);
const plan = argv.includes("--plan");
const rerun = argv.includes("--rerun");
const idFlag = argv.indexOf("--id");
const onlyId = idFlag >= 0 ? argv[idFlag + 1] : null;
// `--id` with no value silently disabled every filter and ran EVERYTHING —
// including the container and credential-backed lanes. A typo must not widen
// the blast radius of a command meant to narrow it.
if (idFlag >= 0 && (onlyId === undefined || onlyId.startsWith("--"))) {
  console.error("--id needs a request id, e.g. --id 2026-08-12-post-merge-baseline");
  process.exit(2);
}

function readJson(path, expectedRequestId) {
  const value = JSON.parse(readFileSync(path, "utf8"));
  if (expectedRequestId !== undefined && value?.id !== expectedRequestId) {
    throw new Error("request id does not match its filename");
  }
  return value;
}
const listJson = (dir) =>
  existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")).sort() : [];

/** A result that already exists on an UNLANDED origin/mac/tick-* branch is not pending —
 *  it is AWAITING LANDING, and the request must not run again. (2026-09-25: the loop's
 *  evidence request was re-run on three consecutive ticks, ~20 min of Mac each, while its
 *  passing result sat on mac/tick-…193946Z waiting for the cloud to land it; the third
 *  re-run FAILED and would have replaced the passing result under the same file name.)
 *  Same lookup objective-loop.mjs uses for queued requests. Pure: every git read is
 *  injected. Fail-safe direction: unreadable refs or an unparseable branch result mark
 *  nothing awaiting, so the request runs as before — a re-run wastes a machine; a false
 *  "awaiting" hides work. Returns Map<id, ref>. */
/*  A FAILED result stops counting after FAILED_AWAIT_DAYS (gap found 2026-12-13): on GitLab
 *  nothing lands mac/tick-* branches, so a failed evidence run from 12-04 held its request
 *  "awaiting" for nine days and readiness read 0. A missing or unparseable completedAt on a
 *  failed result reads as stale, so the request runs (the fail-safe direction above). */
export const FAILED_AWAIT_DAYS = 3;
export function awaitingOnBranches({ requestFiles, settledIds, listRefs, showResult, readRequest, nowMs = Date.now() }) {
  const awaiting = new Map();
  let refs = [];
  try { refs = listRefs().filter(Boolean); } catch { return awaiting; }
  for (const ref of refs) {
    for (const file of requestFiles) {
      const id = file.replace(/\.json$/, "");
      if (settledIds.has(id) || awaiting.has(id)) continue;
      let res, req;
      try { res = JSON.parse(showResult(ref, file)); req = readRequest(file); } catch { continue; }
      if (!isExecutedSimResult(id, req, res)) continue;
      const failed = res.runs.some((row) => row.status === "failed");
      const ageMs = nowMs - Date.parse(res.completedAt);
      if (failed && !(ageMs <= FAILED_AWAIT_DAYS * 86_400_000)) continue;
      awaiting.set(id, ref);
    }
  }
  return awaiting;
}

/** Operations whose verdict a starved host can turn into a failure: they run the
 *  host-sensitive benches (the decision-throughput saturation gate inside verify-all's
 *  preflight) and take ~40 minutes doing it. 2026-11-23: `evidence` ran twice on a Mac
 *  swapping 8427 of 9216 MB, failed both times only because the bench was INCONCLUSIVE
 *  ("P3 never measured clean after 3 of 3 re-measures"), and the objective loop queued a
 *  third identical attempt. Running it on that host buys nothing but a red result. */
export const ISOLATED_HOST_OPERATIONS = Object.freeze(["evidence"]);
/** The ONE host-health verdict that admits an isolated-host operation. Pressure, critical,
 *  unknown and anything unrecognised all defer (golden rule 2: unknown never loosens). */
export const HOST_HEALTHY = "ok";

/** The live host reading. Never throws: a probe that fails reads "unknown", which defers. */
export function readHostVerdict({ measure = measureHost, judge = judgeHost } = {}) {
  try {
    const reading = judge(measure());
    return { verdict: reading?.verdict ?? "unknown", summary: tickSummary(reading ?? { verdict: "unknown", reasons: [] }) };
  } catch (e) {
    return { verdict: "unknown", summary: `host=unknown (host-health threw: ${e.message})` };
  }
}

/** HOST-STARVED COOLDOWN (2026-11-24). The host reading is ONE sample taken at launch;
 *  `evidence` then runs ~35 minutes. On 2026-11-23 the host read "ok" at 23:31Z, memory
 *  pressure returned a minute later, and the bench inside the run came back INCONCLUSIVE
 *  ("host-starved"), recorded as a failure — the third such run that day. The objective
 *  loop re-queues at once, so every tick that catches a momentary "ok" spends another ~35
 *  minutes of a starved Mac and cannot pass. After a host-starved result for an isolated
 *  operation, wait this long before trying again. It only ever DEFERS: a request it holds
 *  stays PENDING with no result, exactly like a host deferral. */
export const HOST_STARVED_COOLDOWN_HOURS = 6;
/** Extra hours of tick branches read for the cooldown: a branch is stamped at the tick's START. */
export const TICK_BRANCH_RUN_ALLOWANCE_HOURS = 6;
/** True when a mac/tick-* ref may carry a result still inside the cooldown. An unparseable name is read
 *  (more input, never less): its results are judged by their own completedAt. */
export function tickBranchInCooldownWindow(ref, nowIso) {
  const m = /tick-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/.exec(ref);
  if (!m) return true;
  const started = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`);
  const now = Date.parse(nowIso);
  if (!Number.isFinite(started) || !Number.isFinite(now)) return true;
  return started >= now - (HOST_STARVED_COOLDOWN_HOURS + TICK_BRANCH_RUN_ALLOWANCE_HOURS) * 3600e3;
}
const HOST_STARVED_MARK = /host-starved/i;

/** Pure. `results` is [{ source, json }] where json is the parsed result, or null when the
 *  file could not be read or parsed. Returns null to allow, or { until, summary } to defer.
 *  Fail-closed: an unreadable result, an unparseable clock, or a host-starved result with
 *  an unparseable completedAt all defer — an unknown never admits a 35-minute run. */
export function hostStarvedCooldown({ results, nowIso, hours = HOST_STARVED_COOLDOWN_HOURS }) {
  const now = Date.parse(nowIso ?? "");
  if (!Number.isFinite(now)) return { until: null, summary: "cooldown: clock unreadable" };
  let latest = null;
  for (const r of results ?? []) {
    if (!r || r.json === null || typeof r.json !== "object") return { until: null, summary: `cooldown: result ${r?.source ?? "?"} unreadable` };
    // Only rows that actually EXECUTED can start or clear a cooldown: a refused or skipped row (e.g. a Linux
    // refused_platform for evidence) ran nothing and says nothing about the Mac's host.
    const rows = Array.isArray(r.json.runs)
      ? r.json.runs.filter((x) => ISOLATED_HOST_OPERATIONS.includes(x?.operation) && EXECUTED_STATUSES.includes(x?.status))
      : [];
    if (rows.length === 0) continue;
    const starved = rows.some((x) => x.status === "failed" && HOST_STARVED_MARK.test((Array.isArray(x.tail) ? x.tail : []).join("\n")));
    const at = Date.parse(r.json.completedAt ?? "");
    if (!Number.isFinite(at)) {
      if (starved) return { until: null, summary: `cooldown: host-starved result ${r.source} has no readable completedAt` };
      continue;
    }
    if (!latest || at > latest.at) latest = { at, starved, source: r.source };
  }
  if (!latest || !latest.starved) return null;
  const until = latest.at + hours * 3600e3;
  if (now >= until) return null;
  return { until: new Date(until).toISOString(), summary: `cooldown: ${latest.source} was host-starved; isolated-host runs wait until ${new Date(until).toISOString()}` };
}

/** Adds a result this invocation just wrote to the cooldown input and recomputes. Mutates `results`. */
export function refreshCooldown(results, written, nowIso) {
  results.push(written);
  return hostStarvedCooldown({ results, nowIso });
}

/** Should this request wait for a healthy host? Pure apart from the injected `readHost`,
 *  which is only called when the request names an isolated-host operation this platform
 *  would actually run (on Linux `evidence` is refused_platform before any host question,
 *  exactly as before). Returns null to run, or { verdict, summary, ops } to defer.
 *  Strict equality with HOST_HEALTHY: a missing, malformed or thrown reading defers. */
export function hostDeferral({ runs, platform, readHost, cooldown = null }) {
  const ops = (runs ?? []).filter((k) =>
    ISOLATED_HOST_OPERATIONS.includes(k) && !(SIM_OPERATIONS[k]?.platform === "macos" && platform !== "darwin"));
  if (ops.length === 0) return null;
  if (cooldown) return { verdict: "cooldown", summary: cooldown.summary, ops };
  let reading;
  try { reading = readHost(); } catch (e) { reading = { verdict: "unknown", summary: `host=unknown (host reading threw: ${e.message})` }; }
  if (reading && reading.verdict === HOST_HEALTHY) return null;
  const verdict = typeof reading?.verdict === "string" ? reading.verdict : "unknown";
  return { verdict, summary: reading?.summary ?? `host=${verdict}`, ops };
}

/** One request, start to finish: defer, or run every operation and write the result.
 *  Every side effect is injected so the self-test drives this exact path with stubs.
 *  A DEFERRAL runs nothing and writes nothing: no result is what keeps the request
 *  PENDING (the gate and objective-loop both read pending as "no result file"), so a
 *  later tick retries it, and it is never a pass, a failure, or a closed request. */
export function executeRequest({ id, req, platform, readHost, cooldown = null, runOp, provenance: prov, writeResult, plan: isPlan, log = console.log, now = () => new Date().toISOString() }) {
  const deferral = hostDeferral({ runs: req.runs, platform, readHost, cooldown });
  if (deferral) {
    log(`   deferred: host ${deferral.verdict} (${deferral.summary}); ${deferral.ops.join(", ")} needs an isolated host — not run, no result written, still PENDING`);
    return { deferred: deferral, runs: [], anyFailed: false, wrote: false };
  }
  // Sampled BEFORE the first operation runs, and deliberately so. An operation
  // is EXPECTED to write into the tree — the iOS phase of `everything` drops
  // native/ios/build/, `evidence` mints artifacts/live-evidence/mac-run.json —
  // so sampling afterwards measured the runner's own output and stamped
  // workingTreeClean:false on a tree that was clean when the work started.
  // The field answers "what code produced this result", which is the state at
  // launch; reading it after the runs answered a question nobody asked.
  const sampled = prov();

  const runs = [];
  let anyFailed = false;
  for (const key of req.runs) {
    const op = SIM_OPERATIONS[key];
    log(`\n-- ${key}${op ? ` — ${op.what}` : ""}`);
    const row = runOp(key);
    const mark = row.status === "passed" ? "PASS" : row.status === "failed" ? "FAIL" : row.status.toUpperCase();
    log(`   ${mark}${row.durationMs != null ? ` (${Math.round(row.durationMs / 1000)}s)` : ""}${row.detail ? ` — ${row.detail}` : ""}`);
    if (row.status === "failed") anyFailed = true;
    runs.push(row);
  }

  if (isPlan) {
    log("\n--plan: no result written.");
    return { deferred: null, runs, anyFailed, wrote: false };
  }

  writeResult(id, {
    schemaVersion: 1,
    requestId: id,
    // Supplied by the RUNNER as data. Nothing in the gate or the proof reads a
    // clock — the same rule the decision core lives under.
    completedAt: now(),
    provenance: sampled,
    runs,
  });
  return { deferred: null, runs, anyFailed, wrote: true };
}

/** The requests whose result already answers every asked-for run. Everything else
 *  (no result, or a result of refusals/skips) is PENDING and will be picked up. */
export function settledIdsIn(reqDir, resDir) {
  const settledIds = new Set();
  for (const f of listJson(resDir)) {
    const id = f.replace(/\.json$/, "");
    try {
      const res = readJson(join(resDir, f));
      const req = readJson(join(reqDir, f));
      if (isExecutedSimResult(id, req, res)) settledIds.add(id);
    } catch {
      // An unreadable or orphaned result is not evidence of anything; the gate
      // reports it separately. Treat it as unsettled so the work can be redone.
    }
  }
  return settledIds;
}

/** Capture the machine this ran on. Provenance is the whole point of a result:
 *  "the proofs passed" means nothing without "on what, at which commit". */
function provenance() {
  const git = (args) => {
    const r = spawnSync("git", args, { cwd: repo, encoding: "utf8" });
    return r.status === 0 ? r.stdout.trim() : null;
  };
  const sw = spawnSync("sw_vers", ["-productVersion"], { encoding: "utf8" });
  return {
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    macosVersion: sw.status === 0 ? sw.stdout.trim() : null,
    commit: git(["rev-parse", "HEAD"]),
    branch: git(["rev-parse", "--abbrev-ref", "HEAD"]),
    // A dirty tree is not a failure, but a result minted from uncommitted code
    // cannot be reproduced from the commit it names — so it is recorded.
    workingTreeClean: git(["status", "--porcelain"]) === "",
  };
}

/** Strip anything machine- or credential-shaped from captured output BEFORE it is
 *  written to a file the owner is told to commit to a PUBLIC repository.
 *
 *  The tail of a failing command is the most useful thing in a result and the most
 *  dangerous: it carries home directories, usernames, configured endpoint URLs,
 *  and occasionally a token a tool echoed back. AGENTS.md forbids exactly that
 *  ("no secrets, credentials, tenant IDs, customer data, PHI, PII, or
 *  environment-specific private values"), and a diagnostic tail is not an
 *  exception to it. Redaction is deliberately BLUNT — over-redacting costs a
 *  round trip, under-redacting is permanent once pushed. */
function redactLine(line) {
  return line
    .replace(/\/(?:Users|home)\/[^/\s:]+/g, "/$&/".slice(1, 2) === "" ? "<HOME>" : "<HOME>")
    .replace(/[a-z][a-z0-9+.-]*:\/\/[^\s"']+/gi, "<URL>")
    .replace(/\b(?:(?:sk|pk|gh[pousr]|github_pat|glpat|sgk|xox[abpr])[-_][A-Za-z0-9_-]{8,}|(?:AKIA|ASIA)[A-Z0-9]{16})/g, "<REDACTED-TOKEN>")
    .replace(/\b(authorization["']?\s*[:=]\s*["']?)(?:(?:bearer|basic|token)\s+)?[^\s"',]+/gi, "$1<REDACTED>")
    .replace(/\bbearer\s+[A-Za-z0-9._~+\/=-]{8,}/gi, "Bearer <REDACTED>")
    // Mail addresses and name@machine. A digit after "@" stays (pkg@1.2.3, icon@2x.png), an IP address does not.
    .replace(/[A-Za-z0-9._%+-]+@(?:\d{1,3}(?:\.\d{1,3}){3}|[A-Za-z][A-Za-z0-9.-]*)/g, "<ADDRESS>")
    // Account and group names in the output of `id`.
    .replace(/(?<=(?:[ug]id=|groups=|,)\d+)\([^)]*\)/g, "(<NAME>)")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/g, "<REDACTED-JWT>")
    .replace(/\b(?:[A-Za-z0-9+/]{40,}={0,2})\b/g, "<REDACTED-BLOB>")
    .replace(/\b(\w*(?:secret|password|token|api[_-]?key|credential)\w*)["']?\s*[:=]\s*\S+/gi, "$1=<REDACTED>");
}

/** Run one allowlisted operation. Returns a result row; never throws. */
function runOperation(key) {
  const op = SIM_OPERATIONS[key];
  if (!op) {
    // Unreachable via a gated request, kept because the runner must not depend
    // on the gate having run first.
    return { operation: key, status: "refused_missing_prerequisite", detail: `unknown operation key (known: ${OPERATION_KEYS.join(", ")})` };
  }
  if (op.platform === "macos" && process.platform !== "darwin") {
    return {
      operation: key,
      status: "refused_platform",
      detail: `requires macOS; this machine is ${process.platform}. NOT substituted with a weaker run.`,
    };
  }
  if (plan) return { operation: key, status: "skipped_by_operator", detail: "--plan: not executed" };

  const started = Date.now();
  const r = spawnSync(op.argv[0], op.argv.slice(1), {
    cwd: repo,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: process.env,
  });
  const durationMs = Date.now() - started;

  if (r.error) {
    return {
      operation: key,
      status: "refused_missing_prerequisite",
      detail: `could not launch: ${r.error.message}${op.needs ? ` (needs: ${op.needs})` : ""}`,
      durationMs,
    };
  }
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  // Keep the tail rather than the whole log: enough to diagnose, small enough to
  // commit. The summary lines every harness here prints live at the end.
  const tail = out.trimEnd().split("\n").slice(-25).map(redactLine);
  // Exit 3 is this repo's "nothing failed, but something did not run" code
  // (scripts/run-live-lanes.sh). Mapping it to `failed` would cry wolf; mapping
  // it to `passed` — which is what happened before — closes a request green over
  // lanes that never started.
  const status = r.status === 0 ? "passed" : r.status === 3 ? "refused_missing_prerequisite" : "failed";
  return {
    operation: key,
    status,
    detail: r.status === 3 ? "the command reported SKIPPED lanes: nothing failed, but something did not run" : undefined,
    exitCode: r.status,
    durationMs,
    tail,
  };
}

/** Host-starved cooldown input: local results plus the results each recent mac/tick-* branch adds (a tick
 *  pushes its result to its own branch before mainline carries it). Outside main() so main's callers can
 *  drive it without a real git. Fail-closed: refs that cannot be listed, a branch that cannot be diffed, or a
 *  result that cannot be read each enter as an unreadable entry, which defers. */
export function collectCooldownResults(nowIso) {
  const cooldownResults = listJson(RES_DIR).map((f) => {
    try { return { source: f, json: JSON.parse(readFileSync(join(RES_DIR, f), "utf8")) }; } catch { return { source: f, json: null }; }
  });
  const refs = spawnSync("git", ["for-each-ref", "--format=%(refname)", "refs/remotes/origin/mac/tick-*"], { cwd: repo, encoding: "utf8" });
  if (refs.status !== 0) { cooldownResults.push({ source: "refs/remotes/origin/mac/tick-*", json: null }); return cooldownResults; }
  // A branch is named for its tick's START; its result completes later (an evidence run alone is ~35 min).
  // tickBranchInCooldownWindow reads every branch that began within the cooldown plus a run allowance, and
  // each result's own completedAt decides inside hostStarvedCooldown. Reading more only adds input.
  for (const ref of refs.stdout.split("\n").filter(Boolean)) {
    if (!tickBranchInCooldownWindow(ref, nowIso)) continue;
    const d = spawnSync("git", ["diff", "--name-only", "--diff-filter=AM", `HEAD...${ref}`, "--", "artifacts/sim-results/"], { cwd: repo, encoding: "utf8" });
    if (d.status !== 0) { cooldownResults.push({ source: ref, json: null }); continue; }
    for (const path of d.stdout.split("\n").filter(Boolean)) {
      const sh = spawnSync("git", ["show", `${ref}:${path}`], { cwd: repo, encoding: "utf8" });
      let json = null; try { json = sh.status === 0 ? JSON.parse(sh.stdout) : null; } catch { json = null; }
      cooldownResults.push({ source: `${ref}:${path}`, json });
    }
  }
  return cooldownResults;
}

// Request-level observations from the actual execution path, never from --plan.
// "executed" means at least one operation returned passed/failed; a result file
// containing only refusals is not execution. The footer is ephemeral CLI output.
export function outcomeSummary(outcomes) {
  return {
    schema: "signalgrid-sim-request-outcomes/v1",
    considered: outcomes.length,
    executed: outcomes.filter((o) => !o.deferred && o.runs.some((r) => EXECUTED_STATUSES.includes(r.status))).length,
    deferred: outcomes.filter((o) => o.deferred).length,
    notRun: outcomes.filter((o) => !o.deferred && !o.runs.some((r) => EXECUTED_STATUSES.includes(r.status))).length,
    failed: outcomes.filter((o) => o.anyFailed).length,
  };
}

function main() {
  const requestFiles = listJson(REQ_DIR);
  if (requestFiles.length === 0) {
    console.log("No requests in artifacts/sim-requests — nothing to run.");
    if (!plan) console.log(`--outcomes: ${JSON.stringify(outcomeSummary([]))}`);
    return 0;
  }

  // "Has a result file" is NOT "is finished". A result whose rows are refusals or
  // skips leaves the work owed — the gate says so on every run — so the runner
  // must be willing to pick it up again, or the documented command can never
  // complete work the checker keeps reporting as pending.
  const settledIds = settledIdsIn(REQ_DIR, RES_DIR);
  const doneIds = settledIds;
  const awaiting = awaitingOnBranches({
    requestFiles,
    settledIds,
    listRefs: () => {
      const r = spawnSync("git", ["for-each-ref", "--format=%(refname)", "refs/remotes/origin/mac/tick-*"], { cwd: repo, encoding: "utf8" });
      return r.status === 0 ? r.stdout.split("\n") : [];
    },
    showResult: (ref, file) => {
      const r = spawnSync("git", ["show", `${ref}:artifacts/sim-results/${file}`], { cwd: repo, encoding: "utf8" });
      return r.status === 0 ? r.stdout : null;
    },
    readRequest: (file) => readJson(join(REQ_DIR, file)),
  });
  const nowIso = new Date().toISOString();
  const cooldownResults = collectCooldownResults(nowIso);
  // Recomputed after every result this invocation writes, so a host-starved failure in one request
  // defers the isolated-host runs of every request after it in the same run.
  let cooldown = hostStarvedCooldown({ results: cooldownResults, nowIso });
  if (cooldown) console.log(`\n${cooldown.summary}`);
  const awaitingRoster = [];
  let ran = 0;
  const outcomes = [];
  const deferredRoster = [];
  let considered = 0;
  let anyFailed = false;
  // The roster --plan prints at the end. See the PENDING block below for why it is
  // not optional.
  const pendingRoster = [];

  for (const file of requestFiles) {
    const id = file.replace(/\.json$/, "");
    if (onlyId && id !== onlyId) continue;
    if (!rerun && !onlyId && doneIds.has(id)) continue;
    if (!rerun && !onlyId && awaiting.has(id)) { awaitingRoster.push({ id, ref: awaiting.get(id) }); continue; }

    let req;
    try {
      req = readJson(join(REQ_DIR, file), id);
    } catch (e) {
      // DR-054: a single malformed request file must not throw out of the loop and
      // silently drop every sibling request queued after it — in the unattended tick
      // the trace is discarded, so the cloud lane's other work just never ran with
      // nothing naming the culprit. Name it, keep it PENDING (write NO result), and
      // fail the run so the exit code and the launchd log both show it.
      console.error(`\n== request ${id} == invalid: ${e.message} — skipped, still PENDING`);
      anyFailed = true;
      considered += 1;
      outcomes.push({ deferred: null, runs: [], anyFailed: true });
      continue;
    }
    // A superseded request is retired work — but only a VALIDATED retirement
    // skips: the successor must exist, name this request back, and itself be
    // active. Skipping on the field's mere presence let a dangling pointer
    // park work in a state the checker reports pending while the documented
    // command refused to pick it up.
    if (req.supersededBy && !onlyId) {
      let successor = null;
      try { successor = readJson(join(REQ_DIR, `${req.supersededBy}.json`)); } catch { /* missing */ }
      const valid = successor && successor.id === req.supersededBy && successor.supersedes === id && !successor.supersededBy;
      if (valid) {
        console.log(`\n== request ${id} == superseded by ${req.supersededBy} — not run`);
        continue;
      }
      console.log(`\n== request ${id} == supersededBy "${req.supersededBy}" does NOT validate (missing, non-reciprocal, or itself superseded) — running the request; fix the link (check-sim-requests names the problem)`);
    }
    considered += 1;
    console.log(`\n== request ${id} ==`);
    console.log(`   ${req.reason ?? "(no reason recorded)"}`);
    console.log(`   runs: ${req.runs.join(", ")}`);

    const out = executeRequest({
      id,
      req,
      platform: process.platform,
      readHost: () => readHostVerdict(),
      cooldown,
      runOp: runOperation,
      provenance,
      writeResult: (rid, result) => {
        mkdirSync(RES_DIR, { recursive: true });
        writeFileSync(join(RES_DIR, `${rid}.json`), `${JSON.stringify(result, null, 2)}\n`, "utf8");
        console.log(`\nwrote artifacts/sim-results/${rid}.json`);
        const before = cooldown;
        cooldown = refreshCooldown(cooldownResults, { source: `${rid}.json`, json: result }, new Date().toISOString());
        if (cooldown && !before) console.log(`\n${cooldown.summary}`);
      },
      plan,
    });
    outcomes.push(out);
    if (out.deferred) deferredRoster.push({ id, ...out.deferred });
    if (plan) pendingRoster.push({ id, runs: req.runs ?? [], deferred: out.deferred });
    if (out.anyFailed) anyFailed = true;
    if (out.runs.some((r) => EXECUTED_STATUSES.includes(r.status))) ran += 1;
  }

  if (plan) {
    // THE MACHINE-READABLE ROSTER, and the reason it exists (2026-09-06).
    // scripts/mac/lane-tick.sh — the unattended 5-minute tick — counts pending work
    // with `run-requests.mjs --plan … | grep -c '^  PENDING'`. Nothing in this file
    // could ever print that: the only occurrences of the word were in `//` comments.
    // The count was therefore 0 on every tick, the tick logged "no pending sim
    // requests" forever, and step (c) — the single thing the unattended tick exists
    // to do — never fired once. A grep that cannot match is indistinguishable from
    // an empty queue, which is the fail-open shape this repo keeps finding.
    //
    // One line per request, anchored `^  PENDING <id>`, so `grep -c` counts requests
    // and nothing else. `scripts/check-sim-scripts-selfcheck.mjs` rule (f) now fails
    // if a scripts/mac/*.sh anchors a grep at a marker its target cannot print.
    console.log("");
    // A deferred request IS still pending (no result), so it keeps its `^  PENDING` line;
    // the suffix says the next real run will defer it unless the host recovers.
    for (const p of pendingRoster) console.log(`  PENDING ${p.id} — runs: ${p.runs.join(", ")}${p.deferred ? ` — DEFERRED: host ${p.deferred.verdict} (${p.deferred.summary}); needs an isolated host` : ""}`);
    console.log(`--plan: ${pendingRoster.length} request(s) PENDING of ${requestFiles.length} on disk; no result written.`);
  }
  // Not anchored `^  PENDING`, deliberately: the tick counts PENDING and must not count these.
  for (const a of awaitingRoster) {
    const branch = a.ref.replace(/^refs\/remotes\//, "");
    console.log(`  AWAITING ${a.id} — result already on ${branch}, not yet landed; not re-run (the cloud lands it)`);
  }

  if (considered === 0) {
    // Never exit silently. The first version printed nothing at all when every
    // request already had a result AND --plan was set, so a caller capturing the
    // output could not tell "nothing to do" from "the runner never started".
    console.log(
      `\nNothing to do: ${requestFiles.length} request(s), all already have a result.` +
      "\n  --rerun    run them again" +
      "\n  --id <id>  run one regardless",
    );
  }
  if (deferredRoster.length > 0 && !plan) {
    // Not a pass and not a failure: the exit code is untouched, nothing is written, and
    // each request stays PENDING for a later tick. Named, so the launchd log says why.
    console.log(`\nDeferred ${deferredRoster.length} request(s), still PENDING — the host is not fit for an isolated-host run:`);
    for (const d of deferredRoster) console.log(`  DEFERRED ${d.id} — host ${d.verdict} (${d.summary})`);
  }
  if (considered === 0 || plan) {
    // Reported above.
  } else if (ran === 0 && deferredRoster.length === considered) {
    // Every considered request deferred; the DEFERRED lines above say why.
  } else if (ran === 0) {
    console.log("\nNo request operations executed; refusals or invalid requests remain pending (see above).");
  } else {
    console.log(`\nExecuted operations in ${ran} request(s). Commit artifacts/sim-results/ and push so the cloud lane can read them:`);
    console.log("  git add artifacts/sim-results && git commit -m 'sim results' && git push");
  }
  // A failing simulation is a real signal, and this exits non-zero on it — but
  // the RESULT is still written first, because a failure the cloud lane can read
  // is worth more than a clean exit code.
  if (!plan) console.log(`--outcomes: ${JSON.stringify(outcomeSummary(outcomes))}`);
  return anyFailed ? 1 : 0;
}

// `process.exitCode`, NOT `process.exit()`. Node's stdout is asynchronous when it
// is a pipe rather than a TTY, and `process.exit()` tears the process down before
// the buffer drains — so running this by hand printed a full report while any
// caller that CAPTURED its output got silence. Every refusal this runner exists to
// announce was in that dropped buffer. Setting the code and returning lets Node
// flush and exit on its own.
function selfTest() {
  const ok = [];
  const t = (name, pass) => { ok.push(pass); console.log(`  ${pass ? "ok" : "FAIL"} — self-test: ${name}`); };
  const files = ["r1.json", "r2.json", "r3.json"];
  const req = (file) => ({ id: file.slice(0, -5), runs: ["evidence"] });
  const receipt = (file, status, completedAt) => JSON.stringify({
    requestId: file.slice(0, -5), completedAt, runs: [{ operation: "evidence", status }],
  });
  const passed = (_ref, file) => receipt(file, "passed");
  const refused = (_ref, file) => receipt(file, "refused_platform");
  const base = { requestFiles: files, settledIds: new Set(), listRefs: () => ["origin/mac/tick-A"], readRequest: req };
  t("a passing result on an unlanded tick branch is AWAITING, not pending",
    awaitingOnBranches({ ...base, showResult: (ref, f) => (f === "r1.json" ? passed(ref, f) : null) }).get("r1") === "origin/mac/tick-A");
  const NOW = Date.parse("2026-12-13T12:00:00Z");
  const failedAt = (iso) => (_ref, file) => receipt(file, "failed", iso);
  t("…a failed result counts too while it is fresh (executed is executed; the cloud reads it)",
    awaitingOnBranches({ ...base, nowMs: NOW, showResult: failedAt("2026-12-11T12:00:00Z") }).size === 3);
  t("a failed result older than FAILED_AWAIT_DAYS stops counting — the request runs again (12-04 evidence, 2026-12-13)",
    awaitingOnBranches({ ...base, nowMs: NOW, showResult: failedAt("2026-12-04T18:23:29Z") }).size === 0);
  t("a failed result with no completedAt reads as stale (fail-safe: the request runs)",
    awaitingOnBranches({ ...base, nowMs: NOW, showResult: failedAt(undefined) }).size === 0);
  t("a PASSED result keeps counting however old it is",
    awaitingOnBranches({ ...base, nowMs: NOW, showResult: (_ref, file) => receipt(file, "passed", "2026-11-01T00:00:00Z") }).size === 3);
  t("a REFUSED result on a branch does not close the request — it stays pending",
    awaitingOnBranches({ ...base, showResult: refused }).size === 0);
  t("a request already settled locally is not reported awaiting",
    !awaitingOnBranches({ ...base, settledIds: new Set(["r1"]), showResult: passed }).has("r1"));
  t("an unparseable branch result marks nothing (fail-safe: the request runs)",
    awaitingOnBranches({ ...base, showResult: () => "{not json" }).size === 0);
  t("unreadable refs mark nothing (fail-safe: the request runs)",
    awaitingOnBranches({ ...base, listRefs: () => { throw new Error("no remote"); }, showResult: passed }).size === 0);
  t("a result answering only SOME of the request's runs is not awaiting",
    awaitingOnBranches({ ...base, readRequest: (file) => ({ ...req(file), runs: ["evidence", "proofs-full"] }), showResult: passed }).size === 0);
  t("a result for a different request cannot mark a branch result awaiting",
    awaitingOnBranches({ ...base, showResult: () => receipt("unrelated.json", "passed") }).size === 0);
  const repeatedRequest = { ...base, nowMs: NOW, readRequest: (file) => ({ ...req(file), runs: ["evidence", "evidence"] }) };
  t("one result cannot settle two occurrences of the same operation",
    awaitingOnBranches({ ...repeatedRequest, showResult: passed }).size === 0);
  t("matching executed results for both occurrences settle the request",
    awaitingOnBranches({
      ...repeatedRequest,
      showResult: (_ref, file) => JSON.stringify({
        requestId: req(file).id,
        completedAt: "2026-12-13T11:00:00Z",
        runs: [{ operation: "evidence", status: "passed" }, { operation: "evidence", status: "failed" }],
      }),
    }).size === 3);

  // HOST DEFERRAL (2026-11-23). Driven through executeRequest — the exact path main()
  // takes — with a stub operation runner (never the real verify-all) and results written
  // to a throwaway directory, then read back with the runner's own settled classifier.
  const drive = (reading, runs = ["evidence"], platform = "darwin") => {
    const dir = mkdtempSync(join(tmpdir(), "sg-run-requests-"));
    const reqDir = join(dir, "req"); const resDir = join(dir, "res");
    mkdirSync(reqDir); mkdirSync(resDir);
    const req = { id: "q", runs };
    writeFileSync(join(reqDir, "q.json"), JSON.stringify(req));
    const executed = [];
    let hostReads = 0;
    try {
      const out = executeRequest({
        id: "q", req, platform, plan: false, log: () => {},
        readHost: () => { hostReads += 1; if (reading instanceof Error) throw reading; return reading; },
        runOp: (key) => { executed.push(key); return { operation: key, status: "passed", exitCode: 0, durationMs: 1, tail: [] }; },
        provenance: () => ({ platform, commit: "stub" }),
        writeResult: (rid, result) => writeFileSync(join(resDir, `${rid}.json`), JSON.stringify(result)),
        now: () => "2026-11-23T00:00:00.000Z",
      });
      return { out, executed, hostReads, wrote: existsSync(join(resDir, "q.json")), pending: !settledIdsIn(reqDir, resDir).has("q") };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  const deferredClean = (r) => r.out.deferred && r.executed.length === 0 && !r.wrote && r.pending && !r.out.anyFailed;
  t("host PRESSURE: evidence is not executed, no result is written, the request stays PENDING, not a failure",
    deferredClean(drive({ verdict: "pressure", summary: "host=pressure (swap)" })));
  t("host CRITICAL: the same — deferred, nothing run or written, still pending",
    deferredClean(drive({ verdict: "critical", summary: "host=critical (swap>80%)" })));
  t("host UNKNOWN: deferred (unknown never reads healthy)",
    deferredClean(drive({ verdict: "unknown", summary: "host=unknown (memory-unreadable)" })));
  t("host reading that THROWS, is missing, or names an unrecognised verdict: deferred",
    deferredClean(drive(new Error("probe died"))) && deferredClean(drive(null)) && deferredClean(drive({ verdict: "OK" })) && deferredClean(drive({})));
  t("a deferred request defers WHOLE: its other runs do not execute either, so no partial result is written",
    deferredClean(drive({ verdict: "pressure", summary: "x" }, ["simulator", "evidence"])));
  t("host OK: evidence executes exactly once through the op runner, the result is written, and it settles",
    (() => { const r = drive({ verdict: "ok", summary: "host=ok" }); return !r.out.deferred && r.executed.join() === "evidence" && r.wrote && !r.pending; })());
  t("a request with no isolated-host operation never reads the host and runs even under pressure",
    (() => { const r = drive({ verdict: "critical", summary: "x" }, ["simulator"]); return r.hostReads === 0 && r.executed.join() === "simulator" && r.wrote; })());
  t("off macOS, evidence is not deferred (no host question): the op runner records its platform refusal as before",
    (() => { const r = drive({ verdict: "unknown", summary: "x" }, ["evidence"], "linux"); return r.hostReads === 0 && r.executed.join() === "evidence" && r.wrote; })());
  // HOST-STARVED COOLDOWN (2026-11-24): the real 23:31Z failure shape, driven through
  // executeRequest with a healthy host reading — the cooldown, not the host, defers it.
  const STARVED = { completedAt: "2026-11-24T00:06:39.997Z", runs: [{ operation: "evidence", status: "failed", exitCode: 1,
    tail: ["Preflight NOT PASSED — 1 step(s) INCONCLUSIVE", "      INCONCLUSIVE — host-starved (shared host, not judged): P1, P2, P3 never measured clean"] }] };
  const cd = (results, nowIso) => hostStarvedCooldown({ results, nowIso });
  const driveCd = (cooldown) => {
    const executed = []; let reads = 0;
    const out = executeRequest({ id: "q", req: { id: "q", runs: ["evidence"] }, platform: "darwin", plan: false, log: () => {}, cooldown,
      readHost: () => { reads += 1; return { verdict: "ok", summary: "host=ok" }; },
      runOp: (key) => { executed.push(key); return { operation: key, status: "passed", exitCode: 0, durationMs: 1, tail: [] }; },
      provenance: () => ({}), writeResult: () => { executed.push("WROTE"); }, now: () => "x" });
    return { out, executed, reads };
  };
  t("cooldown: a host-starved evidence result 1h old defers the next evidence run even though the host reads ok — nothing run, nothing written",
    (() => { const c = cd([{ source: "a", json: STARVED }], "2026-11-24T01:06:00Z"); const r = driveCd(c); return c && r.out.deferred?.verdict === "cooldown" && r.executed.length === 0 && r.reads === 0; })());
  t("cooldown: the same result 6h+ old no longer defers, and the run proceeds on a healthy host",
    cd([{ source: "a", json: STARVED }], "2026-11-24T06:07:00Z") === null && driveCd(null).executed.join() === "evidence,WROTE");
  t("cooldown: a LATER passing evidence result clears it; a failure that was NOT host-starved never starts one",
    cd([{ source: "a", json: STARVED }, { source: "b", json: { completedAt: "2026-11-24T00:30:00Z", runs: [{ operation: "evidence", status: "passed", tail: [] }] } }], "2026-11-24T01:00:00Z") === null
    && cd([{ source: "a", json: { ...STARVED, runs: [{ operation: "evidence", status: "failed", tail: ["gate X failed"] }] } }], "2026-11-24T01:00:00Z") === null);
  t("cooldown: results without an isolated-host operation are ignored",
    cd([{ source: "a", json: { completedAt: "2026-11-24T00:00:00Z", runs: [{ operation: "simulator", status: "failed", tail: ["host-starved"] }] } }], "2026-11-24T01:00:00Z") === null);
  t("cooldown: a refused or skipped evidence row is not an execution and never clears a host-starved cooldown",
    cd([{ source: "a", json: STARVED }, { source: "b", json: { completedAt: "2026-11-24T01:00:00Z", runs: [{ operation: "evidence", status: "refused_platform", tail: [] }] } }], "2026-11-24T02:00:00Z") !== null
    && cd([{ source: "a", json: STARVED }, { source: "b", json: { completedAt: "2026-11-24T01:00:00Z", runs: [{ operation: "evidence", status: "skipped_by_operator", tail: [] }] } }], "2026-11-24T02:00:00Z") !== null);
  t("cooldown: a host-starved result written mid-invocation defers the next request in the same run (refreshCooldown)",
    (() => { const acc = []; const first = hostStarvedCooldown({ results: acc, nowIso: "2026-11-24T00:10:00Z" });
      const next = refreshCooldown(acc, { source: "r1.json", json: STARVED }, "2026-11-24T00:10:00Z");
      return first === null && next !== null && acc.length === 1; })());
  t("cooldown branch window: a tick branch is kept until its result's cooldown can have ended (stamp is the tick START)",
    tickBranchInCooldownWindow("origin/mac/tick-20261123T233138Z", "2026-11-24T05:45:00Z") === true
    && tickBranchInCooldownWindow("origin/mac/tick-20261123T233138Z", "2026-11-24T11:31:37Z") === true
    && tickBranchInCooldownWindow("origin/mac/tick-20261123T233138Z", "2026-11-24T11:31:39Z") === false
    && tickBranchInCooldownWindow("origin/mac/tick-unparseable", "2026-11-24T05:45:00Z") === true);
  t("cooldown fail-closed: an unreadable result, an unreadable clock, or a host-starved result with no readable completedAt all defer",
    cd([{ source: "a", json: null }], "2026-11-24T01:00:00Z") !== null && cd([], "not a time") !== null
    && cd([{ source: "a", json: { ...STARVED, completedAt: "garbage" } }], "2026-11-24T01:00:00Z") !== null);
  t("cooldown never touches a request with no isolated-host operation",
    hostDeferral({ runs: ["simulator"], platform: "darwin", readHost: () => ({ verdict: "ok" }), cooldown: { summary: "x" } }) === null);

  t("readHostVerdict: a measure that throws reads unknown, never ok",
    readHostVerdict({ measure: () => { throw new Error("no memory_pressure"); } }).verdict === "unknown");
  t("readHostVerdict: the real judge on a non-macOS reading is unknown, never ok",
    readHostVerdict({ measure: () => ({ platform: "linux", freePct: 90, swap: null, chrome: null, memBytes: null }) }).verdict === "unknown");

  // Every shape is put together here, so no scanner reads this file as holding a key.
  const key = "Ab3".repeat(8);
  for (const [name, line, secret] of [
    ["GitHub fine-grained key", `x ${"github_" + "pat_"}${key}`, key],
    ["GitHub workflow key", `x ${"gh" + "s_"}${key}`, key],
    ["GitLab key", `x ${"glp" + "at-"}${key}`, key],
    ["AWS key number", `x ${"AK" + "IA"}${"Q7".repeat(8)}`, "Q7Q7"],
    ["bearer header", `authorization: Bearer ${key}`, key],
    ["quoted access_token", `{"access_token":"${key}"}`, key],
    ["mail address", "by jane.doe@example.com", "jane"],
    ["name@computer", "ssh jane@janes-mac failed", "jane"],
    ["id output", "uid=501(jane) gid=20(staff) groups=20(staff),12(everyone)", "jane"],
  ]) t(`redactLine removes: ${name}`, !redactLine(line).includes(secret));
  t("redactLine keeps package versions and image names", redactLine("pnpm@9.1.0 icon@2x.png") === "pnpm@9.1.0 icon@2x.png");

  const failed = ok.filter((x) => !x).length;
  console.log(`\nself-test ${failed ? "FAILED" : "passed"} (${ok.length - failed}/${ok.length})`);
  return failed ? 1 : 0;
}

if (isMainModule(process.argv[1], import.meta.url)) process.exitCode = argv.includes("--self-test") ? selfTest() : main();
