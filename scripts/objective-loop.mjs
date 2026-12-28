// objective-loop — the owner's agentic loop, over ONE declared objective (DR-056).
//
//   node scripts/objective-loop.mjs --json               derive and print; write nothing
//   node scripts/objective-loop.mjs --write              derive; rewrite docs/agent/objective-state.json
//                                                        ONLY when the decision changed; queue at most one
//                                                        sim request the tick can actually run
//   node scripts/objective-loop.mjs --write --deliver    …and mail the cloud ONCE per NEW escalation id
//   node scripts/objective-loop.mjs --check              the contract gate over the committed state
//   node scripts/objective-loop.mjs --self-test          prove every clause can fail (both directions)
//
// THE DIAGRAM, IN THIS TREE (owner-directed 2026-09-24):
//   Objective ........... docs/agent/objective.json — declared, one at a time (values only; the
//                         criterion ID SET, each SCOPE and the owner-attestation TOKEN live HERE,
//                         in scripts/** = SAFETY_MACHINERY, so weakening the json reads `broken`).
//   Orchestration ....... this file: probes → evaluate() → rank() → state + (maybe) one request.
//   Shared task state ... docs/agent/objective-state.json — ONE file, generated, rewritten whole
//                         only when the DECISION changes (content-addressed on the decision alone).
//   Agents + tools ...... the Mac tick (scripts/mac/lane-tick.sh) runs a queued request through
//                         scripts/mac/run-requests.mjs; role tasks are consumed by the cloud's
//                         forward-build-cycle (docs/agent/scheduled-routines.json).
//   Evaluate ............ evaluate(): each criterion met | unmet | unknown; unknown is NEVER met.
//   Replan .............. rank(): the ranked queue a human already committed to, resolved to real
//                         executors; an unmet machine criterion becomes ONE runnable request.
//   Goal met → Outcome .. only when EVERY criterion is met — and one is the owner's to attest.
//
// FAIL-CLOSED (golden rule 2), applied to the loop's own decision path:
//   · the verdict is an enum with TIGHTENING checked first: broken > escalate > replan > goal_met;
//     a green can never be reached by falling through;
//   · a probe that could not run, a file that is absent, a parse that failed → `unknown` → escalate;
//   · goal_met is unreachable from data alone: `owner-real-in-hand` needs a decision record whose
//     own section text carries ATTESTATION_TOKEN (declared here), and docs/DECISION_RECORDS.md is
//     SAFETY_MACHINERY by name — no lane can type its way to "goal met";
//   · a task nobody can run is unrepresentable: a row whose roles all resolve to `lane` (nobody)
//     goes to needsExecutor[], never tasks[]; a request the unattended tick cannot satisfy
//     (a declared env var it does not carry) ESCALATES with the fix named and is never queued;
//   · no clock on the decision path: `nowIso` is an argument; the ONE sampling line is marked and
//     --self-test greps this file to prove nothing else samples a clock;
//   · no silent stall (DR-054): escalate/broken must name what it is stalled on, and a NEW
//     escalation id is mailed to the cloud once (--deliver), not every tick and not never.
//
// PARKING A ROW THE LOOP CANNOT BUILD (the AWAITING marker):
//   · a plan row only the owner or a lab can unblock carries, in its STATUS SLOT — the first sentence after
//     the role/size clause of the row's HEAD PARAGRAPH ("17. **Title** — roles, days. <marker>"; the plan
//     is hard-wrapped, so the title and the slot often continue on an indented second line, which the read
//     joins) —
//       AWAITING OWNER (<blocker>, YYYY-MM-DD)     or     BLOCKED ON LAB (<blocker>, YYYY-MM-DD)
//     upper-case, the blocker in the parentheses (no nested parentheses), the date the blocker was last
//     checked. ONLY the slot counts: the same words in history ("no longer AWAITING OWNER", "was … until"),
//     negated, naming another row, or in a later paragraph describe a blocker, they do not assert one. A
//     marker with no date or an empty blocker is not a marker; a quoted or code-span marker is being
//     discussed, not asserted (statusText's spans, blanked with a sentinel so a span between the full stop and
//     the marker cannot be read through either). Anything the slot does not read plainly is NOT parked.
//     WRITER CONTRACT: put the marker IN the slot — right after the first full stop that follows the title's
//     " — " (the role/size clause; a few rows open with a bare status word there) — never appended to the end
//     of the line, and prove the edit with `rowAwaiting(newRow.text) !== null`. The slot may sit on a later
//     physical line than the title, so edit the line that holds that full stop.
//   · a marker dated 0–14 days back (MEASURE_WINDOW_DAYS) PARKS the row: it goes to awaiting[], is never
//     ranked, and raises its OWN `awaiting-owner-row-<id>` escalation (one per parked row, so a row parked
//     after the first mail is a new id and is mailed, and each row keeps its own `since`). Checked BEFORE
//     the re-measured stamp, so a parked row need not be restamped to stay parked.
//   · a marker older than 14 days, or dated in the future, is an unknown input: the row goes to
//     unmeasured[] (reason "…re-check the blocker"), not ranked. The blocker must be re-dated to stay parked.
//   · HALF DONE rows carry work too: derive() ranks plan.partial as well as plan.open.
//
// WHAT THIS IS NOT: not a second readiness figure (DR-036's stays what it is, read as a permission),
// not a model (no LLM is called; a model may propose by editing the prose the ranker reads), not
// a second Mac routine (it is a step inside the pulse that already fires), not a merger (its output
// rides the tick PR; DR-037 decides), and not the decision core (lib/*, /v1, native ports untouched).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { deliveryRecordDirectory, retryHead, setAsideRefusedAttempt } from "./lib/lane-attempt-store.mjs";
import { existsSync, lstatSync, readFileSync, readdirSync, writeFileSync, mkdirSync, mkdtempSync, copyFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { auditBacklogOwnership, parseRows, rosterIds, statusText } from "./check-backlog-ownership.mjs";
import { SIM_OPERATIONS, isExecutedSimResult } from "./lib/sim-operations.mjs";
import { SOFT_LIMIT_H } from "./lib/raised-hand-kinds.mjs";
import { isMainModule } from "./lib/is-main.mjs";
import { scratchGitOk, scratchGitEnv } from "./lib/scratch-git.mjs";
import { runtimeContext } from "./lib/tick-runtime.mjs";

const HERE = fileURLToPath(import.meta.url);
const SOURCE_ROOT = resolve(dirname(HERE), "..");
let ROOT = SOURCE_ROOT; // only data/results follow the validated linked work root
const OBJECTIVE_REL = "docs/agent/objective.json";
const STATE_REL = "docs/agent/objective-state.json";
const PLAN_REL = "docs/COMPANY_BUILD_PLAN.md";
const ROSTER_REL = "docs/agent/org-roster.json";
const RECORDS_REL = "docs/DECISION_RECORDS.md";
const ROUTINES_REL = "docs/agent/scheduled-routines.json";
const REQ_DIR_REL = "artifacts/sim-requests";
const REQUEST_MAINLINE_REF = "refs/remotes/origin/SignalGrid_Alpha";
const RES_DIR_REL = "artifacts/sim-results";
const EVIDENCE_REL = "artifacts/live-evidence/mac-run.json";
/** The tick's liveness record, submitted through a protected mail PR on a changed
 *  outcome or a two-hour keepalive (canonical freshness depends on that PR merging):
 *  the FRESHNESS WITNESS every reader bounds on (the state itself is rewritten only on a decision). */
const HEARTBEAT_REL = "artifacts/agent-heartbeats/mac-lane-tick.json";
/** What this machine last SUBMITTED (decision address + pending escalation ids). Lives under the
 *  gitignored node_modules/ like the tick's own heartbeat stamps, so it survives the tick returning
 *  its worktree to origin/SignalGrid_Alpha — the tracked state file does not. The tick's failure arm
 *  may remove it to re-derive state. Independent immutable escalation attempts survive that removal;
 *  neither this stamp nor an exit 0 is proof of canonical delivery. */
const STAMP_REL = "node_modules/.sg-objective-loop-last.json";

// ── Declared in CODE, on purpose (scripts/** is SAFETY_MACHINERY) ────────────────────────
/** The one objective this loop evaluates. Swapping it is a decision record + a PR to this line. */
export const OBJECTIVE_ID = "dr-033-core-product";
/** The criterion id set and scopes. objective.json must carry EXACTLY these, or the verdict is `broken`. */
export const CRITERIA = Object.freeze([
  { id: "readiness-floor", scope: "machine" },
  { id: "evidence-fresh", scope: "machine" },
  { id: "plan-owned", scope: "machine" },
  { id: "owner-real-in-hand", scope: "owner" },
]);
/** The literal the attesting decision record's OWN section text must carry. "DR-033" is not it —
 *  DR-033's text already contains "DR-033", so a bare id check would be satisfiable by pointing at it. */
export const ATTESTATION_TOKEN = `attests: ${OBJECTIVE_ID} is real in hand`;
/** Unmet machine criterion → the ONE sim-operation that clears it, and the artifact that operation
 *  writes and the criterion reads. --self-test proves the op exists and its argv is the writer. */
export const TASK_TABLE = Object.freeze({
  "evidence-fresh": { op: "evidence", clears: EVIDENCE_REL },
});
export const TOP_N = 3;
export const STALLED_TOP_DAYS = 7;
/** An operation whose newest result PASSED is asked for again only after this many hours, even when a merge has made its
 *  evidence stale since. The evidence run takes about 52 minutes on the one machine that can do it, and every merge to a web
 *  app stales it (2026-12-22). The criterion stays unmet meanwhile: old evidence is never read as current. */
export const RERUN_GAP_H = 24;
/** An OPEN plan row is ranked only while its latest `re-measured YYYY-MM-DD` stamp is at most this
 *  old. Six of the six rows the loop ranked on 2026-09-25 turned out to be finished work still
 *  reading open (BUILD_BACKLOG, "Stamp every open Global-backlog row"): a row nobody has measured
 *  against the tree recently is an UNKNOWN input, and unknown tightens — ranked from nothing, named. */
export const MEASURE_WINDOW_DAYS = 14;
export const REQUEST_PREFIX = "objective-loop-";
/** The first id in `base`, `base-2`, `base-3`, … that `taken(id)` does not claim. A day-keyed id
 *  whose request already has a result is DONE; re-writing it only moves `requestedAt`, the runner
 *  skips an id that already has a result, and the tick cut a branch every five minutes (2026-09-30,
 *  PRs #1269–#1284). A second decay on the same day gets the next free id instead. */
export function nextFreeRequestId(base, taken) {
  if (!taken(base)) return base;
  for (let n = 2; n < 1000; n++) if (!taken(`${base}-${n}`)) return `${base}-${n}`;
  throw new Error(`no free request id under ${base}`);
}
export const VERDICTS = Object.freeze(["broken", "escalate", "replan", "goal_met"]);

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const canonical = (v) => JSON.stringify(sortKeys(v));
function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  return v;
}
/** Age in hours — and an instant that cannot be parsed is INFINITELY old, never fresh (NaN would
 *  compare false against every bound and read as "not yet stale": the fail-open the NaN gate hunts). */
const hoursBetween = (a, b) => {
  const from = Date.parse(a), to = Date.parse(b);
  return Number.isFinite(from) && Number.isFinite(to) ? (to - from) / 36e5 : Infinity;
};
const isIso = (s) => typeof s === "string" && !Number.isNaN(Date.parse(s));
/** Same shape as check-backlog-ownership.mjs's private matcher — a role id as a whole word. */
/** The latest `re-measured YYYY-MM-DD` stamp in a row (case-insensitive, `remeasured` accepted), read
 *  with quoted and code spans removed — a quoted stamp is being discussed, not asserted, which is
 *  statusText's rule for status markers. null when the row carries none. Pure. */
export function rowMeasuredAt(text) {
  const dates = [...statusText(text ?? "").matchAll(/re-?measured\s+(\d{4}-\d{2}-\d{2})/gi)].map((m) => m[1]);
  return dates.length > 0 ? dates.sort().pop() : null;
}
/** A row's HEAD PARAGRAPH (up to the first blank line) joined onto one line. The plan is hard-wrapped: most open rows
 *  wrap their bold title, so the " — role" clause and the status slot start on an indented second line. */
const headParagraph = (text) => (text ?? "").split(/\n\s*\n/)[0].replace(/\s*\n\s*/g, " ");
/** The row's STATUS SLOT: head paragraph, title (the first bold span), " — ", the role/size clause (no full stop
 *  inside), a full stop, then the marker `AWAITING OWNER (<blocker>, YYYY-MM-DD)` or `BLOCKED ON LAB (<blocker>,
 *  YYYY-MM-DD)`. The slot is where every real row carries it. Anywhere else the words DESCRIBE a blocker ("no
 *  longer AWAITING OWNER", "was … until", "NOT", another row's marker, a later paragraph) and parking on them hides
 *  buildable work. */
const AWAITING_SLOT = /^\d[\w-]*\.\s+\*\*(?:(?!\*\*).)+\*\*\s+—\s+[^.]*\.\s+(AWAITING OWNER|BLOCKED ON LAB)\s*\(([^()]*?),\s*(\d{4}-\d{2}-\d{2})\)/;
/** Quoted and code spans become ONE non-space sentinel, not statusText's space: `\.\s+` reads straight through a space,
 *  so `days. "No longer" AWAITING OWNER (...)` or `days. \`NOT\` AWAITING OWNER (...)` still parked the row. A span is
 *  never a marker and never the gap before one. A private-use code point, so no real prose carries it. Same spans, same
 *  order as statusText — which marks() and the stamp reader share, so it is not changed here. */
const SPAN = "\uE000";
const stripSpans = (s) => s.replace(/`[^`]*`/g, SPAN).replace(/"[^"]*"/g, SPAN).replace(/\u201c[^\u201d]*\u201d/g, SPAN);
/** The marker in a row's status slot, read with quoted and code spans removed like the stamp — {kind:"owner"|"lab",
 *  blocker, markedAt} or null. A marker outside the slot, with no date or with an empty blocker is not a marker:
 *  unknown tightens to "not parked" (the row stays visible and ranked). Pure. */
export function rowAwaiting(text) {
  const m = AWAITING_SLOT.exec(stripSpans(headParagraph(text)));
  const blocker = m?.[2].replaceAll(SPAN, " ").trim();
  return blocker ? { kind: m[1] === "AWAITING OWNER" ? "owner" : "lab", blocker, markedAt: m[3] } : null;
}
export const roleNameRe = (id) => new RegExp(`(?<![\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`);

// ── The pure core ─────────────────────────────────────────────────────────────────────────

/**
 * Validate the declared objective against what this file declares. Returns a list of problems;
 * empty means the objective is usable. Pure.
 */
export function objectiveProblems(objective) {
  const p = [];
  if (!objective || typeof objective !== "object") return ["objective.json is absent or not an object"];
  if (objective.schemaVersion !== 1) p.push(`objective.schemaVersion must be 1 (got ${JSON.stringify(objective.schemaVersion)})`);
  if (objective.id !== OBJECTIVE_ID) p.push(`objective.id must be "${OBJECTIVE_ID}" (the loop is declared for that objective; got ${JSON.stringify(objective.id)})`);
  const crit = Array.isArray(objective.criteria) ? objective.criteria : [];
  const want = CRITERIA.map((c) => `${c.id}:${c.scope}`).join(",");
  const got = crit.map((c) => `${c?.id}:${c?.scope}`).join(",");
  if (want !== got) p.push(`objective.criteria must be exactly [${want}] in that order (got [${got}]) — the id set and scopes are declared in scripts/objective-loop.mjs, not in the json`);
  if (!CRITERIA.some((c) => c.scope === "owner")) p.push("the declared CRITERIA carry no owner-scoped criterion — goal_met would be reachable from data alone");
  if (objective.attestedIn !== null && typeof objective.attestedIn !== "string") p.push("objective.attestedIn must be null or a decision-record id string");
  for (const c of crit) if (c && typeof c.escalationAsk !== "string") p.push(`criterion ${c?.id}: escalationAsk must be a string`);
  return p;
}

/** The section of DECISION_RECORDS.md headed `## <id> `, or null. Pure over the text. */
export function recordSection(text, id) {
  if (typeof text !== "string" || typeof id !== "string" || !/^DR-\d+$/.test(id)) return null;
  const parts = text.split(/\n## (?=DR-\d+)/);
  for (const chunk of parts.slice(1)) if (chunk.startsWith(`${id} `) || chunk.startsWith(`${id}\n`)) return chunk;
  return null;
}

/**
 * evaluate({objective, probes, nowIso}) → { criteria[], unmet[], unknown[], verdict, probeErrors[] }
 * probes: { readiness: object|null, plan: {problems[],open[],partial[],closed[]}|null,
 *           decisionRecords: string|null, errors: string[] }
 * Pure: no clock (nowIso unused here but declared for symmetry with rank), no I/O, no model.
 */
export function evaluate({ objective, probes }) {
  const problems = objectiveProblems(objective);
  const probeErrors = [...(probes?.errors ?? [])];
  const out = { criteria: [], unmet: [], unknown: [], verdict: "broken", probeErrors, objectiveProblems: problems };
  if (problems.length > 0) return out;

  const r = probes?.readiness ?? null;
  const plan = probes?.plan ?? null;
  const records = probes?.decisionRecords ?? null;
  for (const decl of CRITERIA) {
    const c = { id: decl.id, scope: decl.scope, state: "unknown", measured: null, source: null };
    if (decl.id === "readiness-floor") {
      c.source = "scripts/check-readiness-figure.mjs --json (headline, floor)";
      if (r && Number.isFinite(r.headline) && Number.isFinite(r.floor)) {
        c.measured = { headline: r.headline, floor: r.floor };
        c.state = r.headline >= r.floor ? "met" : "unmet";
      }
    } else if (decl.id === "evidence-fresh") {
      c.source = "scripts/check-readiness-figure.mjs --json (.details.evidence)";
      const e = r?.details?.evidence;
      if (e && Number.isFinite(e.pct)) {
        c.measured = { pct: e.pct, reason: typeof e.reason === "string" ? e.reason : null };
        c.state = e.pct === 100 ? "met" : "unmet";
      }
    } else if (decl.id === "plan-owned") {
      c.source = `auditBacklogOwnership(${PLAN_REL}, org-roster ids)`;
      if (plan && Array.isArray(plan.problems) && Array.isArray(plan.open)) {
        c.measured = { problems: plan.problems.length, open: plan.open.length, partial: plan.partial?.length ?? 0, closed: plan.closed?.length ?? 0 };
        c.state = plan.problems.length === 0 ? "met" : "unmet";
      }
    } else if (decl.id === "owner-real-in-hand") {
      c.source = `${RECORDS_REL} section named by objective.attestedIn, carrying the attestation token`;
      const at = objective.attestedIn;
      if (at === null) {
        c.measured = { attestedIn: null };
        c.state = "unmet";
      } else if (typeof records === "string") {
        const section = recordSection(records, at);
        c.measured = { attestedIn: at, sectionFound: section !== null, tokenFound: section !== null && section.includes(ATTESTATION_TOKEN) };
        // A pointer at a record that does not carry the token is UNKNOWN, not met and not
        // silently unmet: someone typed an attestation the record does not make.
        c.state = c.measured.tokenFound ? "met" : "unknown";
      }
    }
    if (c.state === "unknown") probeErrors.push(`criterion ${c.id}: its probe returned nothing usable — UNKNOWN, counted unmet`);
    out.criteria.push(c);
    if (c.state === "unmet") out.unmet.push(c.id);
    if (c.state === "unknown") out.unknown.push(c.id);
  }
  const ownerUnmet = out.criteria.some((c) => c.scope === "owner" && c.state !== "met");
  const machineUnmet = out.criteria.some((c) => c.scope === "machine" && c.state === "unmet");
  // Tightening first. A green is never reached by falling through.
  out.verdict = out.unknown.length > 0 || ownerUnmet ? "escalate" : machineUnmet ? "replan" : "goal_met";
  return out;
}

/** Parse one ranked-queue row into { id, title, roles[] } — head line first, whole text as fallback. Pure. */
export function parseQueueRow(row, roleIds) {
  const head = (row.text ?? "").split("\n")[0];
  const title = (headParagraph(row.text).match(/^\d[\w-]*\.\s+\*\*(.+?)\*\*/) || [, ""])[1].trim(); // a wrapped title ends on line 2
  const inHead = roleIds.filter((id) => roleNameRe(id).test(head));
  const positioned = (inHead.length > 0 ? inHead : roleIds.filter((id) => roleNameRe(id).test(row.text ?? "")))
    .map((id) => ({ id, at: (inHead.length > 0 ? head : row.text).search(roleNameRe(id)) }))
    .sort((a, b) => a.at - b.at)
    .map((x) => x.id);
  return { id: row.id, title, roles: positioned };
}

/** The newest result per operation: { completedAt, passed }. A pass whose instant does not parse is ignored, so it can
 *  never hold a request back; a failure whose instant does not parse may be the latest, so it counts as that. Runs of one result are in execution order, so the last run of an operation counts. Pure. */
export function newestResults(results = []) {
  const newest = new Map(), undatedFailure = new Set();
  for (const res of results) {
    if (!res || res.__bad) continue;
    if (!isIso(res.completedAt)) {
      for (const run of Array.isArray(res.runs) ? res.runs : []) if (typeof run?.operation === "string" && run.status !== "passed") undatedFailure.add(run.operation);
      continue;
    }
    for (const run of Array.isArray(res.runs) ? res.runs : []) {
      const seen = newest.get(run?.operation);
      if (typeof run?.operation === "string" && (!seen || Date.parse(res.completedAt) >= Date.parse(seen.completedAt))) newest.set(run.operation, { completedAt: res.completedAt, passed: run.status === "passed" });
    }
  }
  for (const operation of undatedFailure) newest.set(operation, { completedAt: null, passed: false });
  return newest;
}

/**
 * rank({rows, openIds, roster, roleIds, evaluation, priorState, envKeys, nowIso})
 *   → { tasks[], needsExecutor[], unmeasured[], awaiting[], escalations[], queue[], deferred[] }
 * Pure. Document order IS the ranking (the human-committed "Blocking items first" order); this
 * function resolves executors and closes the code edge, it never re-judges priority.
 */
export function rank({ rows = [], openIds = [], roster = {}, roleIds = [], evaluation, priorState = null, envKeys = new Set(), nowIso, newest = new Map(), simOps = SIM_OPERATIONS, table = TASK_TABLE, objective = null }) {
  const tasks = [], needsExecutor = [], unmeasured = [], awaiting = [], escalations = [], queue = [], deferred = [];
  const priorSince = new Map((priorState?.escalations ?? []).map((e) => [e.id, e.since]));
  const priorFirst = new Map((priorState?.tasks ?? []).map((t) => [t.rowId, t.firstRankedAt]));
  const esc = (id, clears, asks) => escalations.push({ id, clears, asks, since: isIso(priorSince.get(id)) ? priorSince.get(id) : nowIso });

  const open = new Set(openIds);
  for (const row of rows) {
    if (!open.has(row.id)) continue;
    const q = parseQueueRow(row, roleIds);
    // Marker first: a row only the owner or a lab can unblock is parked and named, never ranked — the
    // loop cannot build it, so ranking it stalls the brain on it. A marker nobody re-checked in the
    // window (or dated in the future) is an UNKNOWN input, and unknown tightens: named, not ranked.
    const mark = rowAwaiting(row.text);
    if (mark !== null) {
      const markH = hoursBetween(mark.markedAt, nowIso);
      if (markH < 0 || markH > MEASURE_WINDOW_DAYS * 24) unmeasured.push({ rowId: q.id, title: q.title, measuredAt: rowMeasuredAt(row.text), reason: markH < 0 ? `${mark.kind} marker ${mark.markedAt} is in the future` : `${mark.kind} marker ${mark.markedAt} is older than ${MEASURE_WINDOW_DAYS} days - re-check the blocker` });
      else awaiting.push({ rowId: q.id, title: q.title, kind: mark.kind, blocker: mark.blocker, markedAt: mark.markedAt });
      continue;
    }
    // Stamp next: a row nobody measured against the tree within the window is not ranked, whoever owns it.
    const measuredAt = rowMeasuredAt(row.text);
    const ageH = measuredAt === null ? Infinity : hoursBetween(measuredAt, nowIso);
    if (measuredAt === null || ageH < 0 || ageH > MEASURE_WINDOW_DAYS * 24) {
      unmeasured.push({ rowId: q.id, title: q.title, measuredAt, reason: measuredAt === null ? "no re-measured stamp" : ageH < 0 ? `stamp ${measuredAt} is in the future` : `stamp ${measuredAt} is older than ${MEASURE_WINDOW_DAYS} days` });
      continue;
    }
    const resolved = q.roles.map((id) => ({ role: id, executor: roster[id] ?? null }));
    const real = resolved.find((x) => typeof x.executor === "string" && x.executor !== "lane" && x.executor.length > 0);
    if (!real) {
      needsExecutor.push({ rowId: q.id, title: q.title, roles: q.roles, reason: q.roles.length === 0 ? "the row names no roster role" : `every named role resolves to "lane" (nothing dedicated) or dangles: ${resolved.map((x) => `${x.role}→${x.executor ?? "∅"}`).join(", ")}` });
      continue;
    }
    if (tasks.length < TOP_N) {
      tasks.push({ rank: tasks.length + 1, rowId: q.id, title: q.title, role: real.role, executor: real.executor, kind: "role", source: { path: PLAN_REL, section: "Global backlog" }, firstRankedAt: isIso(priorFirst.get(q.id)) ? priorFirst.get(q.id) : nowIso });
    }
  }
  if (unmeasured.length > 0) {
    esc("plan-rows-unmeasured", "cloud", `${unmeasured.length} open row(s) in ${PLAN_REL} carry no \`re-measured YYYY-MM-DD\` stamp within ${MEASURE_WINDOW_DAYS} days and were ranked from nothing — a row nobody measured against the tree is an unknown input: ${unmeasured.map((u) => u.rowId).join(", ")}. Measure each against the tree; close it, or restamp it with what was measured (a row whose AWAITING OWNER / BLOCKED ON LAB marker is expired or future-dated needs the blocker re-checked and the marker re-dated or removed — restamping alone does not rank it)`);
  }
  // One escalation PER parked row: the mail-once ledger and the owner hand's `since` both key on the id, so a
  // constant id mailed only the first parked row and a set-keyed id would reset every older row's age.
  for (const a of awaiting) {
    esc(`awaiting-owner-row-${a.rowId}`, "owner", `row ${a.rowId} ("${a.title}") in ${PLAN_REL} is parked, not ranked, because only the owner or a lab can unblock it: ${a.kind} (${a.blocker}), checked ${a.markedAt}. Clear the blocker, or remove its marker once cleared`);
  }
  if (tasks[0] && priorState?.tasks?.[0]?.rowId === tasks[0].rowId && hoursBetween(tasks[0].firstRankedAt, nowIso) > STALLED_TOP_DAYS * 24) {
    esc("stalled-top-task", "cloud", `row ${tasks[0].rowId} ("${tasks[0].title}") has been ranked #1 for over ${STALLED_TOP_DAYS} days with no change in ${PLAN_REL} — build it, re-rank it, or record why it waits`);
  }

  // Unmet MACHINE criteria → at most ONE runnable request; anything the tick cannot run escalates.
  for (const c of evaluation?.criteria ?? []) {
    if (c.scope === "owner") { if (c.state !== "met") esc(c.id, "owner", objective?.criteria?.find((x) => x?.id === c.id)?.escalationAsk ?? `owner decision needed on ${c.id}`); continue; }
    if (c.state === "unknown") { esc(`probe-${c.id}-unknown`, "mac", `the probe behind ${c.id} returned nothing usable — fix the probe or its input on the Mac`); continue; }
    if (c.state !== "unmet") continue;
    const entry = table[c.id];
    if (!entry) { esc(`${c.id}-no-clearing-op`, "mac", objective?.criteria?.find((x) => x?.id === c.id)?.escalationAsk ?? `${c.id} is unmet and no sim-operation clears it`); continue; }
    const op = simOps[entry.op];
    if (!op) { esc(`${c.id}-op-missing`, "mac", `TASK_TABLE names sim-operation "${entry.op}" which scripts/lib/sim-operations.mjs does not declare`); continue; }
    if (op.needs !== undefined && !Array.isArray(op.needsEnv)) { esc(`${c.id}-op-needs-unstructured`, "mac", `sim-operation "${entry.op}" declares a prose \`needs\` with no structured \`needsEnv\` — the loop cannot tell whether the tick can run it, so it does not queue it (fail-closed)`); continue; }
    const missing = (op.needsEnv ?? []).filter((k) => !envKeys.has(k));
    if (missing.length > 0) { esc(`${c.id}-op-unrunnable`, "mac", `sim-operation "${entry.op}" needs ${missing.join(", ")} in the tick's environment and the tick does not carry it — export it in scripts/mac/lane-tick.sh (guarded on the sibling checkout existing); not queued, because a request nobody can service sits PENDING forever`); continue; }
    const last = newest.get(entry.op), sinceH = last?.passed ? hoursBetween(last.completedAt, nowIso) : Infinity;
    if (sinceH >= 0 && sinceH < RERUN_GAP_H) {
      deferred.push({ criterionId: c.id, op: entry.op, lastPassedAt: last.completedAt, nextRequestAt: new Date(Date.parse(last.completedAt) + RERUN_GAP_H * 3.6e6).toISOString() });
      continue;
    }
    if (queue.length === 0) queue.push({ criterionId: c.id, op: entry.op, clears: entry.clears, id: `${REQUEST_PREFIX}${c.id}-${String(nowIso).slice(0, 10)}` });
  }
  return { tasks, needsExecutor, unmeasured, awaiting, escalations, queue, deferred };
}

/** The decision, and nothing else — what the content address covers. Pure. */
export function decisionAddress(state) {
  return sha256(canonical({
    objectiveId: state.objectiveId, objectiveSha: state.objectiveSha, verdict: state.verdict, staleAfterHours: state.staleAfterHours,
    criteria: (state.criteria ?? []).map((c) => ({ id: c.id, state: c.state })),
    unmet: state.unmet ?? [], tasks: (state.tasks ?? []).map((t) => ({ rowId: t.rowId, role: t.role, executor: t.executor })),
    needsExecutor: (state.needsExecutor ?? []).map((n) => n.rowId),
    // Only when present: a state derived before the field existed keeps the address it was written with.
    ...(Array.isArray(state.unmeasured) && state.unmeasured.length > 0 ? { unmeasured: state.unmeasured.map((u) => u.rowId) } : {}),
    ...(Array.isArray(state.awaiting) && state.awaiting.length > 0 ? { awaiting: state.awaiting.map((a) => a.rowId) } : {}),
    escalations: (state.escalations ?? []).map((e) => ({ id: e.id, clears: e.clears })),
    queue: (state.queue ?? []).map((q) => q.id),
    ...(Array.isArray(state.deferred) && state.deferred.length > 0 ? { deferred: state.deferred.map((d) => [d.criterionId, d.lastPassedAt]) } : {}),
  }));
}

/** Finalize: the non-vacuity and no-silent-stall rules, applied AFTER rank. Pure. */
export function finalize(evaluation, ranked) {
  let verdict = evaluation.verdict;
  const reasons = [];
  if (verdict !== "goal_met" && ranked.tasks.length === 0 && ranked.needsExecutor.length === 0 && (ranked.unmeasured?.length ?? 0) === 0 && (ranked.awaiting?.length ?? 0) === 0 && (ranked.deferred?.length ?? 0) === 0 && evaluation.probeErrors.length === 0) {
    reasons.push("no task, no unresolvable row, no unmeasured row, no awaiting row and no probe error — an evaluator that produced no work and no reason is broken, whatever the plan said");
    verdict = "broken";
  }
  if ((verdict === "escalate" || verdict === "broken") && ranked.escalations.length === 0 && (ranked.deferred?.length ?? 0) === 0 && evaluation.probeErrors.length === 0 && reasons.length === 0) {
    reasons.push("escalate with nothing to escalate — a stall must name what it is stalled on (DR-054)");
    verdict = "broken";
  }
  if (verdict === "replan" && ranked.tasks.length === 0) {
    reasons.push("replan with no ranked task is a contradiction");
    verdict = "broken";
  }
  return { verdict, brokenReasons: [...evaluation.objectiveProblems, ...reasons] };
}

/**
 * How a READER must treat a committed state. The state file is rewritten only when the DECISION
 * changes (quiet by design), so its own instant cannot say whether the Mac is still deriving it.
 * The FRESHNESS WITNESS is the tick's canonical heartbeat — submitted on changed outcomes or a
 * two-hour keepalive, subject to its protected PR landing. Its result string carries the loop's
 * verdict since DR-056. A state is
 * current only when that witness is within the state's bound AND names the same verdict; anything
 * else (no heartbeat, a stale or future-dated one, one naming a different verdict, an unparseable
 * instant) reads `unknown` — never the recorded verdict. Pure.
 */
export function readVerdict(state, { heartbeat = null, nowIso } = {}) {
  if (!state || typeof state !== "object" || !VERDICTS.includes(state.verdict)) return { verdict: "unknown", reason: "state absent or malformed" };
  if (!Number.isFinite(state.staleAfterHours) || state.staleAfterHours <= 0) return { verdict: "unknown", reason: "state carries no usable staleAfterHours" };
  if (!heartbeat || typeof heartbeat !== "object") return { verdict: "unknown", reason: "no tick heartbeat to witness the state — the Mac may not be deriving it" };
  const age = hoursBetween(heartbeat.firedAt, nowIso);
  if (age < 0) return { verdict: "unknown", reason: "the tick heartbeat is dated in the future relative to the reader clock" };
  if (age > state.staleAfterHours) return { verdict: "unknown", reason: `the tick heartbeat is ${Number.isFinite(age) ? age.toFixed(1) + "h" : "unparseably"} old, past the ${state.staleAfterHours}h bound — treat as unknown` };
  if (typeof heartbeat.result !== "string" || !heartbeat.result.includes(`objective: ${state.verdict}`)) return { verdict: "unknown", reason: `the tick heartbeat does not name verdict "${state.verdict}" — this state is not what the Mac is deriving` };
  return { verdict: state.verdict, reason: null };
}

// ── The impure collector ──────────────────────────────────────────────────────────────────
function readJson(rel, errors, what) {
  try { return JSON.parse(readFileSync(join(ROOT, rel), "utf8")); }
  catch (e) { errors.push(`${what}: ${rel} unreadable/unparseable (${e.message.split("\n")[0]}) — UNKNOWN`); return null; }
}
function readText(rel, errors, what) {
  try { return readFileSync(join(ROOT, rel), "utf8"); }
  catch (e) { errors.push(`${what}: ${rel} unreadable (${e.message.split("\n")[0]}) — UNKNOWN`); return null; }
}
function git(args) {
  const r = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  return { status: r.status, out: (r.stdout ?? "").trim() };
}
function loadDir(rel) {
  const dir = join(ROOT, rel);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => {
    try { return { ...JSON.parse(readFileSync(join(dir, f), "utf8")), __file: f }; } catch { return { __file: f, __bad: true }; }
  });
}

function settledResultIds(requests, results) {
  const byFile = new Map(results.map((row) => [row.__file, row]));
  return new Set(requests.filter((row) => isExecutedSimResult(row.__file.slice(0, -5), row, byFile.get(row.__file)))
    .map((row) => row.id));
}

export function collect() {
  const errors = [];
  const objective = readJson(OBJECTIVE_REL, errors, "objective");
  const objectiveSha = existsSync(join(ROOT, OBJECTIVE_REL)) ? sha256(readFileSync(join(ROOT, OBJECTIVE_REL))) : null;
  let readiness = null;
  try {
    const out = execFileSync(process.execPath, [join(ROOT, "scripts/check-readiness-figure.mjs"), "--json"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const last = out.split("\n").filter((l) => l.trim()).pop();
    readiness = JSON.parse(last);
  } catch (e) { errors.push(`readiness: check-readiness-figure.mjs --json did not yield JSON (${e.message.split("\n")[0]}) — UNKNOWN`); }
  const roleIds = rosterIds(ROOT);
  const rosterJson = readJson(ROSTER_REL, errors, "roster");
  const roster = Object.fromEntries((rosterJson?.roles ?? []).map((r) => [r?.id, r?.executor]));
  const rosterSha = existsSync(join(ROOT, ROSTER_REL)) ? sha256(readFileSync(join(ROOT, ROSTER_REL))) : null;
  const planText = readText(PLAN_REL, errors, "plan");
  let plan = null, rows = [];
  if (planText !== null) {
    if (roleIds.length === 0) errors.push("roster: zero role ids — ownership cannot be audited — UNKNOWN");
    else { plan = auditBacklogOwnership(planText, roleIds); rows = parseRows(planText); }
  }
  const decisionRecords = readText(RECORDS_REL, errors, "decision records");
  const requests = loadDir(REQ_DIR_REL), results = loadDir(RES_DIR_REL);
  const resultIds = settledResultIds(requests, results);
  const pending = requests.filter((r) => !r.__bad && r.id && !resultIds.has(r.id)).map((r) => r.id);
  const routines = readJson(ROUTINES_REL, [], "routines");
  const tickRow = routines?.routines?.find?.((r) => r?.id === "mac-lane-tick");
  const staleAfterHours = Number.isFinite(tickRow?.cadenceToleranceHours) ? tickRow.cadenceToleranceHours : 3;
  const heartbeat = readJson(HEARTBEAT_REL, [], "heartbeat");
  let priorState = null;
  try { priorState = JSON.parse(readFileSync(join(ROOT, STATE_REL), "utf8")); } catch { priorState = null; }
  const head = git(["rev-parse", "HEAD"]);
  const status = git(["status", "--porcelain"]);
  const nowIso = new Date().toISOString(); // clock: the ONE sampling line (--self-test greps for it)
  return {
    objective, objectiveSha, roster, rosterSha, roleIds, rows, priorState, nowIso, staleAfterHours, heartbeat,
    probes: { readiness, plan, decisionRecords, errors },
    report: { pendingSimRequests: pending, badRequestFiles: requests.filter((r) => r.__bad).map((r) => r.__file) },
    git: { head: head.status === 0 ? head.out : null, workingTreeCleanAtEntry: status.status === 0 ? status.out === "" : null },
    envKeys: new Set(Object.keys(process.env)),
    newest: newestResults(results),
  };
}

/** One full derivation over collected inputs. Deterministic given `c`. */
export function derive(c) {
  const evaluation = evaluate({ objective: c.objective, probes: c.probes });
  const ranked = evaluation.verdict === "broken"
    ? { tasks: [], needsExecutor: [], unmeasured: [], awaiting: [], escalations: [], queue: [] }
    : rank({ rows: c.rows, openIds: [...(c.probes.plan?.open ?? []), ...(c.probes.plan?.partial ?? [])], roster: c.roster, roleIds: c.roleIds, evaluation, priorState: c.priorState, envKeys: c.envKeys, nowIso: c.nowIso, newest: c.newest, objective: c.objective });
  const fin = finalize(evaluation, ranked);
  const state = {
    schemaVersion: 1,
    $comment: `GENERATED by scripts/objective-loop.mjs --write (DR-056). Never hand-edit; the loop rewrites it whole when the DECISION changes. This is the company's shared task state — not docs/agent/LOOP.md (the session ritual) and not \`pnpm run loop:state\` (the tool seams). A reader older than staleAfterHours must treat verdict as unknown.`,
    objectiveId: c.objective?.id ?? null, objectiveSha: c.objectiveSha, rosterSha: c.rosterSha,
    verdict: fin.verdict, brokenReasons: fin.brokenReasons,
    criteria: evaluation.criteria, unmet: evaluation.unmet, unknown: evaluation.unknown,
    tasks: ranked.tasks, needsExecutor: ranked.needsExecutor, unmeasured: ranked.unmeasured, awaiting: ranked.awaiting, escalations: ranked.escalations, queue: ranked.queue,
    ...((ranked.deferred?.length ?? 0) > 0 ? { deferred: ranked.deferred } : {}),
    probeErrors: evaluation.probeErrors,
    report: { ...c.report, needsExecutorCount: ranked.needsExecutor.length, unmeasuredCount: ranked.unmeasured.length, awaitingCount: ranked.awaiting.length, openRows: c.probes.plan?.open?.length ?? null, partialRows: c.probes.plan?.partial?.length ?? null },
    staleAfterHours: c.staleAfterHours,
    derivedAt: c.nowIso, derivedAtCommit: c.git.head, workingTreeCleanAtEntry: c.git.workingTreeCleanAtEntry,
  };
  state.decisionAddress = decisionAddress(state);
  return state;
}

// ── Emit: content-addressed write, one request, one mail per NEW escalation ───────────────
/** Does a request sitting on an unmerged mac/tick-* ref still count as outstanding? PURE: no clock
 *  (`nowIso` is an argument), no I/O, no PR API. A request on a tick ref cannot run until the cloud
 *  lane LANDS that tick PR, so its age measures landing latency, not the Mac heartbeat; the bound is
 *  therefore the system's own definition of a stalled sim request (SOFT_LIMIT_H.sim), NOT
 *  staleAfterHours (the heartbeat tolerance, which serves readVerdict alone). A tick ref whose tip is
 *  older than `maxAgeHours` stops suppressing a new request, as does one whose PR is closed, merged or
 *  conflicted. `prState` is an INJECTED input (gitReader.prState reads "open" or "closed" from
 *  GitHub, never "merged" or "conflicted"): absent → the age leg alone decides. Fail-closed: an unparseable tip or instant, an unusable bound, or an unrecognised prState
 *  keeps the ref outstanding (the pre-change answer) — unknown never loosens the dedup. */
export function tickRefOutstanding({ tipIso, nowIso, maxAgeHours, prState } = {}) {
  if (prState === "closed" || prState === "merged" || prState === "conflicted") return false;
  if (prState !== undefined && prState !== null && prState !== "open") return true;
  const tip = Date.parse(tipIso), now = Date.parse(nowIso);
  if (!Number.isFinite(tip) || !Number.isFinite(now) || !Number.isFinite(maxAgeHours) || maxAgeHours <= 0) return true;
  return (now - tip) / 3.6e6 <= maxAgeHours;
}

/** The first outstanding request for `prefix`, or null. PURE over `refs`: [{ ref, tipIso?, prState?,
 *  requests: [filename], resultIds: Set<id> }]. A ref with a `tipIso` is a tick ref and is judged by
 *  tickRefOutstanding; mainline is passed without one and always counts. */
export function findOutstandingRequest({ prefix, localRequests = [], localResults = new Set(), refs = [], nowIso, maxAgeHours }) {
  for (const f of localRequests) {
    if (f.startsWith(prefix) && f.endsWith(".json") && !localResults.has(f.slice(0, -5))) return `working tree (${f})`;
  }
  for (const r of refs) {
    if (r.tipIso !== undefined && !tickRefOutstanding({ tipIso: r.tipIso, nowIso, maxAgeHours, prState: r.prState })) continue;
    for (const f of r.requests) {
      if (!f.startsWith(prefix) || !f.endsWith(".json")) continue;
      const id = f.slice(0, -5);
      if (!r.resultIds.has(id)) return `${r.ref} (${f})`;
    }
  }
  return null;
}

function readGitJson(oid, path) {
  const blob = git(["show", `${oid}:${path}`]);
  if (blob.status !== 0) return null;
  try { return JSON.parse(blob.out); } catch { return null; }
}

function listGitFiles(oid, dir) {
  const files = git(["ls-tree", "--name-only", oid, `${dir}/`]);
  return files.status === 0 ? files.out.split("\n").map((l) => l.split("/").pop()).filter(Boolean) : null;
}

/** The real git reader behind requestAlreadyQueued; the self-test injects a stub in its place. */
const gitReader = {
  localRequests: () => (existsSync(join(ROOT, REQ_DIR_REL)) ? readdirSync(join(ROOT, REQ_DIR_REL)) : []),
  localResults: () => settledResultIds(loadDir(REQ_DIR_REL), loadDir(RES_DIR_REL)),
  tickRefs: () => {
    const refs = git(["for-each-ref", "--format=%(refname)", "refs/remotes/origin/mac/tick-*"]);
    return refs.status === 0 ? refs.out.split("\n").filter(Boolean) : null;
  },
  resolveRef: (ref) => {
    const target = git(["rev-parse", "--verify", `${ref}^{commit}`]);
    return target.status === 0 && /^[0-9a-f]{40}$/.test(target.out) ? target.out : null;
  },
  requestFiles: (oid) => listGitFiles(oid, REQ_DIR_REL),
  resultFiles: (oid) => listGitFiles(oid, RES_DIR_REL),
  hasResult: (oid, id, checkLocal) => {
    const req = readGitJson(oid, `${REQ_DIR_REL}/${id}.json`);
    const path = `${RES_DIR_REL}/${id}.json`;
    return isExecutedSimResult(id, req, readGitJson(oid, path))
      || (checkLocal && isExecutedSimResult(id, req, readJson(path, [], "result")));
  },
  // A tip time that cannot be read is "" → unparseable → the ref stays outstanding.
  tipIso: (ref) => git(["log", "-1", "--format=%cI", ref]).out.trim(),
  // Asked only about a tick ref that still holds an open request and is not past the age bound.
  prState: (ref) => readPrState(ref, gitReader.originUrl(), gitReader.gh),
  originUrl: () => git(["remote", "get-url", "origin"]).out.trim(),
  gh: (args) => spawnSync("gh", args, { encoding: "utf8", timeout: 20000 }),
};

/** The state of a tick branch's pull request on GitHub, or undefined when anything about the answer is
 *  missing or unexpected: then age alone decides, as before. `run` is injected by the self-test. */
export function readPrState(ref, originUrl, run) {
  const slug = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?$/.exec(originUrl);
  if (!slug) return undefined;
  const branch = ref.replace(/^refs\/remotes\/origin\//, "");
  const r = run(["api", `repos/${slug[1]}/${slug[2]}/pulls?state=all&per_page=100&head=${slug[1]}:${encodeURIComponent(branch)}`]);
  if (r.status !== 0) return undefined;
  try { return prStateOf(JSON.parse(r.stdout), branch); } catch { return undefined; }
}

/** One state for a branch from its pull requests. PURE. "closed" only when every one was closed without a
 *  merge. A merged one is undefined on purpose: the local copy of mainline may not have its request yet, so
 *  releasing it here would queue the same work twice. */
export function prStateOf(pulls, branch) {
  if (!Array.isArray(pulls) || pulls.length === 0 || pulls.some((p) => p?.head?.ref !== branch)) return undefined;
  if (pulls.some((p) => p.state === "open")) return "open";
  return pulls.every((p) => p.state === "closed" && p.merged_at === null) ? "closed" : undefined;
}

function requestAlreadyQueued(criterionId, { nowIso, maxAgeHours }, reader = gitReader) {
  // Dedup against work that is OUTSTANDING, never against history: a request whose operations all
  // executed is done, and the criterion may decay again next week. The mark must survive the tick
  // worktree returning to origin/SignalGrid_Alpha, so look in the working tree, on mainline, and
  // on every unmerged mac/tick-* head — except a tick head older than maxAgeHours (see
  // tickRefOutstanding). Any outstanding request for this criterion = already queued.
  const prefix = `${REQUEST_PREFIX}${criterionId}-`;
  const localResults = reader.localResults();
  const ticks = reader.tickRefs();
  if (ticks === null) return "tick request refs unreadable";
  const refs = [];
  for (const ref of [REQUEST_MAINLINE_REF, ...ticks]) {
    const oid = reader.resolveRef(ref);
    if (oid === null) return `request ref ${ref} unreadable`;
    const tipIso = ref === REQUEST_MAINLINE_REF ? undefined : reader.tipIso(oid);
    if (tipIso !== undefined && !tickRefOutstanding({ tipIso, nowIso, maxAgeHours })) continue;
    const requests = reader.requestFiles(oid);
    if (requests === null) return `request listing for ${ref} unreadable`;
    // Only inspect matching requests, using the same immutable commit for both blobs.
    const resultIds = new Set(requests.filter((f) => f.startsWith(prefix) && f.endsWith(".json"))
      .map((f) => f.slice(0, -5)).filter((id) => reader.hasResult(oid, id, localResults.has(id))));
    const holdsOpenRequest = requests.some((f) => f.startsWith(prefix) && f.endsWith(".json") && !resultIds.has(f.slice(0, -5)));
    const prState = tipIso !== undefined && holdsOpenRequest ? reader.prState?.(ref) : undefined;
    refs.push({ ref: ref.replace(/^refs\/remotes\//, ""), tipIso, prState, requests, resultIds });
  }
  return findOutstandingRequest({ prefix, localRequests: reader.localRequests(), localResults, refs, nowIso, maxAgeHours });
}

/** The ONE call site emit() uses: derives the tick-ref age bound from SOFT_LIMIT_H.sim (never a typed
 *  number, never staleAfterHours). An unusable value is passed through and fails closed (never stale). */
export function queuedWhere(criterionId, state, reader = gitReader) {
  return requestAlreadyQueued(criterionId, { nowIso: state.derivedAt, maxAgeHours: SOFT_LIMIT_H.sim }, reader);
}

/** An id is taken when a request or a result for it exists locally, on mainline, or on any
 *  unmerged mac/tick-* head. Only reached after requestAlreadyQueued() found nothing OUTSTANDING,
 *  so a taken id here is completed, or was given up on: too old, or its pull request was closed. */
function requestIdTaken(id) {
  if (existsSync(join(ROOT, REQ_DIR_REL, `${id}.json`)) || existsSync(join(ROOT, RES_DIR_REL, `${id}.json`))) return true;
  const ticks = gitReader.tickRefs();
  if (ticks === null) throw new Error("Cannot reserve request ID: tick request refs unreadable");
  for (const ref of [REQUEST_MAINLINE_REF, ...ticks]) {
    const oid = gitReader.resolveRef(ref);
    if (oid === null) throw new Error(`Cannot reserve request ID: request ref ${ref} unreadable`);
    const requests = gitReader.requestFiles(oid), results = gitReader.resultFiles(oid);
    if (requests === null || results === null) throw new Error(`Cannot reserve request ID: listing for ${ref} unreadable`);
    if (requests.includes(`${id}.json`) || results.includes(`${id}.json`)) return true;
  }
  return false;
}

/** Gives each request this tick queues its first free id (nextFreeRequestId) and marks one already queued
 *  elsewhere with where it is. The decision address covers queue ids, so a rename re-addresses the state:
 *  writing a renamed id with the address derived before the rename produced a state file the loop's own
 *  --check rejects (Mac tick PR #2113, 2026-11-15). Pure: `where` and `taken` are injected. Returns whether
 *  any id was renamed. */
export function assignFreeRequestIds(state, { where, taken }) {
  let renamed = false;
  for (const q of state.queue) {
    const queuedAt = where(q.criterionId, state);
    if (queuedAt) { q.queuedAs = queuedAt; continue; }
    const id = nextFreeRequestId(q.id, taken);
    if (id !== q.id) { q.id = id; renamed = true; }
  }
  if (renamed) state.decisionAddress = decisionAddress(state);
  return renamed;
}

function emit(state, { write, deliver }) {
  // The decision AS DERIVED: the delivery stamp keeps it, because the next tick re-derives the day id
  // again and must read as unchanged against what this machine already pushed.
  const derivedAddress = state.decisionAddress;
  const prior = (() => { try { return JSON.parse(readFileSync(join(ROOT, STATE_REL), "utf8")); } catch { return null; } })();
  const stamp = (() => { try { return JSON.parse(readFileSync(join(ROOT, STAMP_REL), "utf8")); } catch { return null; } })();
  // "Changed" against BOTH the tracked state (what mainline knows) and the delivery stamp (what this
  // machine already pushed on an unmerged tick branch): the tick returns its worktree to mainline
  // after every push, so the tracked copy alone would re-cut a branch every five minutes.
  const changed = prior?.decisionAddress !== state.decisionAddress && stamp?.decisionAddress !== state.decisionAddress;
  const submitted = new Set([...(prior?.escalations ?? []).map((e) => e.id), ...(stamp?.submittedEscalations ?? stamp?.deliveredEscalations ?? [])]);
  const lines = [];
  const wrote = [];
  if (write && changed) {
    writeFileSync(join(ROOT, STATE_REL), JSON.stringify(state, null, 2) + "\n");
    wrote.push(STATE_REL);
  }
  if (write) {
    const renamed = assignFreeRequestIds(state, { where: queuedWhere, taken: requestIdTaken });
    for (const q of state.queue) {
      if (q.queuedAs) { lines.push(`request ${q.id} already queued (${q.queuedAs}) — not re-queued`); continue; }
      const rel = `${REQ_DIR_REL}/${q.id}.json`;
      mkdirSync(join(ROOT, REQ_DIR_REL), { recursive: true });
      writeFileSync(join(ROOT, rel), JSON.stringify({
        schemaVersion: 1, id: q.id, requestedAt: state.derivedAt, requestedBy: "objective-loop (Mac tick, DR-056)",
        reason: `Criterion ${q.criterionId} is unmet; sim-operation "${q.op}" writes ${q.clears}, which that criterion reads. Queued by scripts/objective-loop.mjs, not by a person.`,
        runs: [q.op],
        notes: ["A refusal or a skip never closes this request; the loop re-derives after the result lands."],
      }, null, 2) + "\n");
      q.queuedAs = "this tick";
      wrote.push(rel);
      lines.push(`queued ${rel}`);
    }
    // A rename is itself a reason to write: the queued request carries a new id, so the tracked state must name
    // it (with its re-addressed decision) even when the decision was otherwise unchanged against prior or stamp.
    if (renamed || (state.queue.some((q) => q.queuedAs) && changed)) {
      writeFileSync(join(ROOT, STATE_REL), JSON.stringify(state, null, 2) + "\n");
      if (!wrote.includes(STATE_REL)) wrote.push(STATE_REL);
    }
  }
  if (deliver) {
    const queueRepair = attempt => {
      // This producer records DATA only. The actual lane-tick FD8 consumer owns
      // any different uncertainty notice; the original escalation stays consumed.
      const status = spawnSync(process.execPath, [join(SOURCE_ROOT, "scripts/lib/lane-repair.mjs"),
        "repair-status", SOURCE_ROOT, "objective", attempt], { cwd: SOURCE_ROOT, encoding: "utf8" });
      if (!status.error && !status.signal && status.status === 2) {
        lines.push("Original escalation parent and source-bound push completed normally; no uncertainty repair DATA needed. Canonical landing remains unverified");
        return false;
      }
      const repair = spawnSync(process.execPath, [join(SOURCE_ROOT, "scripts/lib/lane-repair.mjs"),
        "request", SOURCE_ROOT, "objective", attempt], { cwd: SOURCE_ROOT, encoding: "utf8" });
      if (repair.error || repair.signal || repair.status !== 0) {
        lines.push("RAISED HAND: escalation repair DATA request is unconfirmed; original remains READBACK ONLY");
      } else lines.push("Escalation repair DATA recorded; original delivery remains unverified");
      return true;
    };
    for (const e of state.escalations) {
      let attempt;
      try {
        const records = deliveryRecordDirectory(ROOT);
        // A refused original stays in place; follow its retry chain to the current attempt.
        const rootName = "objective-" + createHash("sha256").update(e.id).digest("hex");
        let name = retryHead(records, rootName);
        attempt = join(records, name);
        // A tracked/stamp id is not proof of a known child terminal or landing.
        // Inspect the preserved attempt even when older state calls it submitted.
        let hasEvidence = readdirSync(records).some(file => file.startsWith(name + "."));
        let prior = null;
        try { prior = JSON.parse(readFileSync(attempt + ".terminal.json", "utf8")); } catch { /* unknown stays held below */ }
        let retryOf = null;
        // A marker-backed successor with no evidence is a retry that never started
        // (interrupted after its marker): start it now, whatever the tracked state says.
        if (name !== rootName && !hasEvidence) { retryOf = { successor: name, resumed: true, stamp: state.derivedAt }; submitted.delete(e.id); }
        // Exit 1/2 is retried only when a readback proves nothing was published
        // (shared rule; deterministic successor prefix, no clock or randomness here).
        const retry = hasEvidence && prior && !prior.signal && !prior.error && (prior.status === 1 || prior.status === 2) ?
          setAsideRefusedAttempt(ROOT, records, name, prior.status, "derive") : null;
        if (retry?.successor) {
          retryOf = { ...retry, stamp: state.derivedAt }; name = retry.successor; attempt = join(records, name);
          hasEvidence = false; submitted.delete(e.id);
        }
        if (submitted.has(e.id) || hasEvidence) {
          if (queueRepair(attempt)) lines.push(`RAISED HAND: escalation ${e.id} original attempt retained; READBACK ONLY`);
          continue;
        }
        writeFileSync(attempt + ".attempt.json", JSON.stringify({ at: state.derivedAt, escalation: e.id,
          state: "attempted; pending exact readback", receipt: attempt + ".submission.json", ...(retryOf ? { retryOf } : {}) }) + "\n", { flag: "wx", mode: 0o600, flush: true });
      } catch {
        if (attempt) queueRepair(attempt);
        lines.push(`RAISED HAND: escalation ${e.id} already attempted or its intent cannot be preserved; READBACK ONLY (${attempt ? attempt + ".submission.json" : "shared record store unavailable"})`);
        continue;
      }
      const r = spawnSync(process.execPath, [join(SOURCE_ROOT, "scripts/lane-deliver.mjs"), "send", `objective-loop: ${e.id} — needs ${e.clears}`, `${e.asks}\n\n(Raised by scripts/objective-loop.mjs on the Mac tick, DR-056. Verdict ${state.verdict}; state ${STATE_REL} @ ${state.derivedAtCommit ?? "?"}. Sent once, on the first tick this escalation appeared; it stays in the state file until cleared.)`, "--receipt", attempt + ".submission.json"], { cwd: SOURCE_ROOT, encoding: "utf8" });
      // Sync the actual independent parent terminal before requesting repair DATA.
      let terminalRecorded = false;
      try {
        writeFileSync(attempt + ".terminal.json", JSON.stringify({ status: r.status, signal: r.signal ?? null,
          error: r.error?.message ?? null, stdout: r.stdout ?? "", stderr: r.stderr ?? "" }) + "\n", { flag: "wx", mode: 0o600, flush: true });
        terminalRecorded = true;
      } catch { lines.push(`RAISED HAND: escalation ${e.id} terminal recording failed; READBACK ONLY`); }
      const accepted = terminalRecorded && !r.error && !r.signal && r.status === 0;
      // Only a proven prepublication refusal (no receipt) skips repair DATA; it is retried next tick.
      let receiptAbsent = false;
      try { lstatSync(attempt + ".submission.json"); } catch (error) { receiptAbsent = error.code === "ENOENT"; }
      const refused = !r.error && !r.signal && (r.status === 1 || r.status === 2) && receiptAbsent;
      if (terminalRecorded && !accepted && !refused) queueRepair(attempt);
      lines.push(accepted ? `escalation ${e.id} submitted for protected PR merge` : `WARN escalation ${e.id} submission unconfirmed (lane-deliver exit ${r.status}); read back its original attempt`);
      if (accepted) submitted.add(e.id);
    }
  }
  if (write) {
    try {
      mkdirSync(dirname(join(ROOT, STAMP_REL)), { recursive: true });
      writeFileSync(join(ROOT, STAMP_REL), JSON.stringify({ decisionAddress: derivedAddress, submittedEscalations: [...submitted], at: state.derivedAt }) + "\n");
    } catch (e) { lines.push(`WARN could not write the delivery stamp ${STAMP_REL} (${e.message.split("\n")[0]}) — independent attempt records keep consumed escalations held`); }
  }
  const met = state.criteria.filter((c) => c.state === "met").length;
  lines.unshift(`objective-loop: ${state.verdict} — ${met}/${state.criteria.length} criteria met; next: ${state.tasks[0]?.title ?? "none"}; escalations: ${state.escalations.map((e) => e.id).join(", ") || "none"}; ${write ? (changed ? "state written" : "quiet (decision unchanged)") : "dry run"}`);
  return { lines, wrote, changed };
}

// ── --check: the contract gate over the committed state (three-state provenance) ──────────
export function checkState(state, { objectiveShaNow, rosterShaNow, headIsAncestor, nowIso, registryToleranceNow = null, heartbeat = null }) {
  const fatal = [], reported = [];
  if (!state || typeof state !== "object") return { fatal: [`${STATE_REL} absent or unparseable`], reported };
  if (state.schemaVersion !== 1) fatal.push("schemaVersion must be 1");
  if (!VERDICTS.includes(state.verdict)) fatal.push(`verdict must be one of ${VERDICTS.join("|")}`);
  for (const k of ["criteria", "unmet", "tasks", "needsExecutor", "escalations", "queue", "probeErrors"]) if (!Array.isArray(state[k])) fatal.push(`${k} must be an array`);
  if (fatal.length) return { fatal, reported };
  const ids = state.criteria.map((c) => c.id).join(",");
  if (ids !== CRITERIA.map((c) => c.id).join(",")) fatal.push(`criteria ids [${ids}] differ from the declared set — state derived against another objective`);
  for (const c of state.criteria) if (!["met", "unmet", "unknown"].includes(c.state)) fatal.push(`criterion ${c.id}: state ${JSON.stringify(c.state)} is not met|unmet|unknown`);
  for (const e of state.escalations) if (!["mac", "cloud", "owner"].includes(e.clears)) fatal.push(`escalation ${e.id}: clears must be mac|cloud|owner`);
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(nowMs)) fatal.push(`the gate's own instant ${JSON.stringify(nowIso)} is unparseable — no date can be judged`);
  for (const d of [state.derivedAt, ...state.escalations.map((e) => e.since), ...state.tasks.map((t) => t.firstRankedAt)]) {
    const ms = Date.parse(d);
    if (!Number.isFinite(ms)) fatal.push(`date ${JSON.stringify(d)} is not parseable ISO`);
    else if (Number.isFinite(nowMs) && ms > nowMs + 5 * 60e3) fatal.push(`date ${d} is in the future`);
  }
  const unmeasured = Array.isArray(state.unmeasured) ? state.unmeasured : []; // absent on a state derived before the field existed
  const awaiting = Array.isArray(state.awaiting) ? state.awaiting : []; // likewise
  const deferred = Array.isArray(state.deferred) ? state.deferred : []; // likewise
  if (state.verdict === "replan" && state.tasks.length === 0) fatal.push("verdict replan with no task is a contradiction");
  if (state.verdict !== "goal_met" && state.tasks.length === 0 && state.needsExecutor.length === 0 && unmeasured.length === 0 && awaiting.length === 0 && deferred.length === 0 && state.probeErrors.length === 0) fatal.push("no task, no unresolvable row, no unmeasured row, no awaiting row, no probe error — a broken resolver, never a finished company");
  if (unmeasured.length > 0) reported.push(`${unmeasured.length} open plan row(s) not ranked — stamp or marker missing, older than ${MEASURE_WINDOW_DAYS} days or future-dated: ${unmeasured.map((u) => u.rowId).join(", ")}`);
  if ((state.verdict === "escalate" || state.verdict === "broken") && state.escalations.length === 0 && deferred.length === 0 && state.probeErrors.length === 0 && !(state.brokenReasons?.length > 0)) fatal.push("a stall that names nothing it is stalled on (DR-054)");
  if (decisionAddress(state) !== state.decisionAddress) fatal.push("decisionAddress does not match the decision content — the file was hand-edited");
  const objectiveMoved = objectiveShaNow !== state.objectiveSha;
  const rosterMoved = rosterShaNow !== state.rosterSha;
  if (objectiveMoved) reported.push("objective.json changed since this state was derived — STALE, a reader treats the verdict as unknown until the Mac re-derives");
  if (rosterMoved) reported.push("org-roster.json changed since this state was derived — executor claims are STALE (reported, not fatal)");
  else for (const t of state.tasks) if (!t.executor || t.executor === "lane") fatal.push(`ranked task row ${t.rowId} has no real executor (${t.executor ?? "∅"})`);
  if (headIsAncestor === null) reported.push("provenance: shallow clone or no git — derivedAtCommit ancestry cannot be judged (REPORTED, not fatal; fatal on a full clone)");
  else if (headIsAncestor === false) fatal.push(`derivedAtCommit ${state.derivedAtCommit} is not an ancestor of HEAD`);
  if (!Number.isFinite(state.staleAfterHours) || state.staleAfterHours <= 0) fatal.push("staleAfterHours must be a positive number");
  else if (Number.isFinite(registryToleranceNow) && registryToleranceNow !== state.staleAfterHours) reported.push(`staleAfterHours ${state.staleAfterHours} differs from the mac-lane-tick row's cadenceToleranceHours ${registryToleranceNow} — STALE, re-derive`);
  const rv = readVerdict(state, { heartbeat, nowIso });
  if (rv.verdict === "unknown") reported.push(`STALE: ${rv.reason}`);
  return { fatal, reported };
}

function runCheck() {
  let state = null;
  try { state = JSON.parse(readFileSync(join(ROOT, STATE_REL), "utf8")); } catch { state = null; }
  const objectiveShaNow = existsSync(join(ROOT, OBJECTIVE_REL)) ? sha256(readFileSync(join(ROOT, OBJECTIVE_REL))) : null;
  const rosterShaNow = existsSync(join(ROOT, ROSTER_REL)) ? sha256(readFileSync(join(ROOT, ROSTER_REL))) : null;
  const hasGit = git(["rev-parse", "--git-dir"]).status === 0;
  const shallow = git(["rev-parse", "--is-shallow-repository"]).out === "true";
  let headIsAncestor = null;
  if (hasGit && !shallow && state?.derivedAtCommit) headIsAncestor = git(["merge-base", "--is-ancestor", state.derivedAtCommit, "HEAD"]).status === 0;
  const nowIso = new Date().toISOString(); // clock: the gate's own instant (age reporting), not the decision path
  const routines = readJson(ROUTINES_REL, [], "routines");
  const registryToleranceNow = routines?.routines?.find?.((r) => r?.id === "mac-lane-tick")?.cadenceToleranceHours ?? null;
  const heartbeat = readJson(HEARTBEAT_REL, [], "heartbeat");
  const { fatal, reported } = checkState(state, { objectiveShaNow, rosterShaNow, headIsAncestor, nowIso, registryToleranceNow, heartbeat });
  console.log(`objective-loop --check over ${STATE_REL}`);
  for (const r of reported) console.log(`  REPORTED — ${r}`);
  for (const f of fatal) console.log(`  ✗ ${f}`);
  if (state) console.log(`  verdict ${state.verdict}; ${state.tasks.length} task(s), ${state.needsExecutor.length} need an executor, ${(state.unmeasured ?? []).length} unmeasured, ${(state.awaiting ?? []).length} awaiting, ${state.escalations.length} escalation(s); decided ${hoursBetween(state.derivedAt, nowIso).toFixed(1)}h ago; reader verdict: ${readVerdict(state, { heartbeat, nowIso }).verdict}`);
  console.log(fatal.length ? `objective-loop --check FAILED: ${fatal.length} problem(s).` : "objective-loop --check passed — the committed state is well-formed, derived against the declared objective, every ranked task has a real executor, and nothing stalls silently.");
  return fatal.length ? 1 : 0;
}

// ── --self-test: every clause driven from the FAILING side ────────────────────────────────
function selfTest() {
  const checks = [];
  const t = (name, ok) => checks.push([name, !!ok]);
  const T0 = "2026-09-24T12:00:00.000Z", T1 = "2026-09-25T12:00:00.000Z";
  const goodObjective = () => ({ schemaVersion: 1, id: OBJECTIVE_ID, attestedIn: null, criteria: CRITERIA.map((c) => ({ ...c, escalationAsk: `ask ${c.id}` })) });
  const greenReadiness = { headline: 100, floor: 80, details: { evidence: { pct: 100, reason: "fresh" } } };
  const plan = { problems: [], open: ["5", "6", "12", "7", "8", "9", "10"], partial: [], closed: [] };
  const records = `# Records\n\n## DR-033 — the objective (owner-directed 2026-09-10)\n\nDR-033 says build the core product.\n\n## DR-099 — an attestation (owner, 2026-10-01)\n\nThe owner ${ATTESTATION_TOKEN}.\n`;
  const probes = (o = {}) => ({ readiness: greenReadiness, plan, decisionRecords: records, errors: [], ...o });
  const roleIds = ["mobile-native-engineer", "product-manager", "web-engineer"];
  const roster = { "mobile-native-engineer": "skill:signalgrid-native", "product-manager": "lane", "web-engineer": "skill:signalgrid-core" };
  const rows = [
    { id: "5", text: "5. **Point the badge lane at the real backend** — mobile-native-engineer, days. body. Re-measured 2026-09-20." },
    { id: "6", text: "6. **Groom the queue** — product-manager, days. body re-measured 2026-09-21" },
    { id: "12", text: "12. **Rewrite the site** — product-manager + web-engineer, days. re-measured 2026-08-01, then RE-MEASURED 2026-09-22 body" },
    { id: "7", text: "7. **Old stamp** — web-engineer, days. Re-measured 2026-09-09." },
    { id: "8", text: "8. **No stamp** — web-engineer, days. body" },
    { id: "9", text: "9. **Quoted stamp** — web-engineer, days. \"re-measured 2026-09-23\" is only quoted, and `re-measured 2026-09-23` is code" },
    { id: "10", text: "10. **Future stamp** — web-engineer, days. re-measured 2026-10-01" },
  ];
  const ops = { evidence: { argv: ["node", "scripts/verify-all.mjs", "--require-mcp", "--emit-evidence"], needs: "SIGNALGRID_MCP_PATH pointing at the signalgrid-mcp checkout", needsEnv: ["SIGNALGRID_MCP_PATH"] } };

  // (a) determinism — same inputs, same answer; and the source carries exactly one clock line on the decision path
  const e1 = evaluate({ objective: goodObjective(), probes: probes() }), e2 = evaluate({ objective: goodObjective(), probes: probes() });
  t("determinism: evaluate() is identical across two calls", canonical(e1) === canonical(e2));
  // CODE lines only: comments and the two marked sampling lines are excluded; this line and the
  // next carry the marker too, because a scan that reads its own label is a scan that never fails.
  const src = readFileSync(HERE, "utf8").split("\n") // clock-check
    .filter((l) => !/clock: the ONE sampling line|clock: the gate's own instant|clock-check/.test(l) && !/^\s*\/\//.test(l)) // clock-check
    .map((l) => l.replace(/\/\/.*$/, "")).join("\n"); // clock-check
  t("determinism: no clock or randomness call in any code line outside the two marked sampling lines", !/Date\.now\(|Math\.random\(|new Date\(\)/.test(src)); // clock-check
  const r1 = rank({ rows, openIds: plan.open, roster, roleIds, evaluation: e1, envKeys: new Set(), nowIso: T0, simOps: ops, objective: goodObjective() });
  const r2 = rank({ rows, openIds: plan.open, roster, roleIds, evaluation: e1, envKeys: new Set(), nowIso: T0, simOps: ops, objective: goodObjective() });
  t("determinism: rank() is identical across two calls", canonical(r1) === canonical(r2));
  // (a2) a same-day second decay never re-writes a completed request (the 2026-09-30 five-minute tick branches)
  t("request id: an untaken day id is used as-is", nextFreeRequestId("objective-loop-evidence-fresh-2026-09-30", () => false) === "objective-loop-evidence-fresh-2026-09-30");
  t("request id: a day id that already has a result gets -2, never itself", nextFreeRequestId("objective-loop-evidence-fresh-2026-09-30", (id) => id === "objective-loop-evidence-fresh-2026-09-30") === "objective-loop-evidence-fresh-2026-09-30-2");
  t("request id: -2 taken too → -3", nextFreeRequestId("x", (id) => id === "x" || id === "x-2") === "x-3");

  // (b) saturation is NOT goal-met; the owner's attestation is
  t("saturation: every machine criterion met + owner unattested → escalate, never goal_met", e1.verdict === "escalate" && e1.unmet.includes("owner-real-in-hand"));
  const attested = evaluate({ objective: { ...goodObjective(), attestedIn: "DR-099" }, probes: probes() });
  t("attestation: a record whose section carries the token → goal_met", attested.verdict === "goal_met");
  // (c) attestation cannot be typed: pointing at DR-033 (whose text contains "DR-033" but not the token) is unknown, not met
  const typed = evaluate({ objective: { ...goodObjective(), attestedIn: "DR-033" }, probes: probes() });
  t("attestation: a pointer at a record without the token → unknown → escalate (never met)", typed.verdict === "escalate" && typed.unknown.includes("owner-real-in-hand"));
  t("attestation: with the records file unreadable the owner criterion is unknown", evaluate({ objective: { ...goodObjective(), attestedIn: "DR-099" }, probes: probes({ decisionRecords: null }) }).unknown.includes("owner-real-in-hand"));
  // (d) unknown tightens
  const nullR = evaluate({ objective: goodObjective(), probes: probes({ readiness: null }) });
  t("unknown tightens: readiness null → readiness-floor and evidence-fresh unknown → escalate", nullR.verdict === "escalate" && nullR.unknown.includes("readiness-floor") && nullR.unknown.includes("evidence-fresh"));
  t("unknown tightens: a probe error is carried, never dropped", nullR.probeErrors.length >= 2);
  // (e) non-vacuity through the reused audit: a plan with zero rows is a problem, not a met criterion
  const zero = auditBacklogOwnership("# nothing here\n", roleIds);
  t("non-vacuity: auditBacklogOwnership over a plan with no '## Global backlog' reports a problem", zero.problems.some((p) => /ZERO backlog rows/.test(p)));
  t("non-vacuity: that problem makes plan-owned unmet → replan/escalate, never met", evaluate({ objective: goodObjective(), probes: probes({ plan: zero }) }).unmet.includes("plan-owned"));
  // (k) objective validity is declared in code
  t("objective: an EMPTY criteria set is broken, never goal_met", evaluate({ objective: { ...goodObjective(), criteria: [] }, probes: probes() }).verdict === "broken");
  t("objective: the owner criterion re-scoped to machine is broken", evaluate({ objective: { ...goodObjective(), criteria: CRITERIA.map((c) => ({ ...c, scope: "machine", escalationAsk: "x" })) }, probes: probes() }).verdict === "broken");
  t("objective: a different objective id is broken", evaluate({ objective: { ...goodObjective(), id: "something-else" }, probes: probes() }).verdict === "broken");
  t("objective: a missing objective is broken", evaluate({ objective: null, probes: probes() }).verdict === "broken");
  // (f) every task has a real executor; multi-role tiebreak = first real role in the head line
  t("executor: a row whose only role resolves to lane goes to needsExecutor, never tasks", r1.needsExecutor.some((n) => n.rowId === "6") && !r1.tasks.some((x) => x.rowId === "6"));
  t("executor: a row with a real executor is ranked", r1.tasks.some((x) => x.rowId === "5" && x.executor === "skill:signalgrid-native"));
  t("executor: multi-role row — the first REAL role wins (product-manager=lane skipped, web-engineer taken)", r1.tasks.some((x) => x.rowId === "12" && x.role === "web-engineer"));
  const repointed = rank({ rows, openIds: plan.open, roster: { ...roster, "product-manager": "agent:project-manager" }, roleIds, evaluation: e1, envKeys: new Set(), nowIso: T0, simOps: ops, objective: goodObjective() });
  t("executor: the same lane row re-pointed at a real executor is ranked", repointed.tasks.some((x) => x.rowId === "6"));
  t("order: document order is preserved (5 before 12)", r1.tasks.findIndex((x) => x.rowId === "5") < r1.tasks.findIndex((x) => x.rowId === "12"));
  // (f2) the re-measured stamp: an open row nobody measured within the window is ranked from nothing, and named
  const um = (id) => r1.unmeasured.find((u) => u.rowId === id);
  t("stamp: rowMeasuredAt takes the LATEST of several stamps, whatever the case", rowMeasuredAt(rows[2].text) === "2026-09-22");
  t("stamp: a row stamped 4 days before the instant is ranked", r1.tasks.some((x) => x.rowId === "5") && !um("5"));
  t("stamp: a row stamped 15 days before the instant is NOT ranked and is named with its reason", !r1.tasks.some((x) => x.rowId === "7") && /older than 14 days/.test(um("7")?.reason ?? ""));
  t("stamp: an unstamped open row is NOT ranked and is named", !r1.tasks.some((x) => x.rowId === "8") && um("8")?.reason === "no re-measured stamp" && um("8")?.measuredAt === null);
  t("stamp: a QUOTED or code-span stamp is not a stamp", rowMeasuredAt(rows[5].text) === null && !!um("9"));
  t("stamp: a future-dated stamp is not a stamp", !r1.tasks.some((x) => x.rowId === "10") && /future/.test(um("10")?.reason ?? ""));
  t("stamp: the refused rows raise ONE plan-rows-unmeasured escalation for the cloud naming every refused id", r1.escalations.filter((e) => e.id === "plan-rows-unmeasured").length === 1 && r1.escalations.some((e) => e.id === "plan-rows-unmeasured" && e.clears === "cloud" && ["7", "8", "9", "10"].every((id) => new RegExp(`(?<![\\w-])${id}(?![\\w-])`).test(e.asks))));
  t("stamp: a stamp older than the window is excluded even with a real executor — the stamp is checked before the roster", um("7")?.rowId === "7" && roster["web-engineer"] !== "lane");
  const allStale = rank({ rows, openIds: ["7", "8"], roster, roleIds, evaluation: e1, envKeys: new Set(), nowIso: T0, simOps: ops, objective: goodObjective() });
  t("stamp: with EVERY open row refused, tasks is empty and finalize is not broken — the refused rows are the named reason", allStale.tasks.length === 0 && allStale.unmeasured.length === 2 && finalize({ ...e1, probeErrors: [] }, allStale).verdict === "escalate");
  t("stamp: with no open row at all, finalize is still broken (the unmeasured list does not excuse a vacuous plan)", finalize({ ...e1, probeErrors: [] }, { tasks: [], needsExecutor: [], unmeasured: [], escalations: [], queue: [] }).verdict === "broken");
  t("stamp: the window is declared in code, not read from anywhere", MEASURE_WINDOW_DAYS === 14);
  // (f3) the AWAITING marker: a row only the owner or a lab can unblock is PARKED, named, and never ranked
  const arow = (id, marker) => ({ id, text: `${id}. **Parked** — web-engineer, days. ${marker} re-measured 2026-09-22.` }); // marker in the status slot
  const rk = (rs) => rank({ rows: rs, openIds: rs.map((r) => r.id), roster, roleIds, evaluation: e1, envKeys: new Set(), nowIso: T0, simOps: ops, objective: goodObjective() });
  const escAsks = (r) => r.escalations.filter((e) => /^awaiting-owner-row-/.test(e.id));
  const named = (s, id) => new RegExp(`(?<![\\w#-])${id}(?![\\w-])`).test(s);
  const aOwner = rk([arow("9", "AWAITING OWNER (#9, 2026-09-22)")]);
  t("awaiting: a fresh-stamped, real-executor row marked AWAITING OWNER is parked, not ranked", !aOwner.tasks.some((x) => x.rowId === "9") && (aOwner.awaiting ?? []).some((x) => x.rowId === "9" && x.kind === "owner" && x.blocker === "#9" && x.markedAt === "2026-09-22"));
  t("awaiting: a parked row raises its own awaiting-owner-row-<id> escalation, clearing owner, whose ask names the row and the blocker", escAsks(aOwner).length === 1 && escAsks(aOwner)[0].id === "awaiting-owner-row-9" && escAsks(aOwner)[0].clears === "owner" && named(escAsks(aOwner)[0].asks, "9") && escAsks(aOwner)[0].asks.includes("#9"));
  const aLab = rk([arow("9", "BLOCKED ON LAB (ITSM lab, 2026-09-22)")]);
  t("awaiting: BLOCKED ON LAB gives kind lab, and still escalates once to the owner", (aLab.awaiting ?? []).some((x) => x.rowId === "9" && x.kind === "lab" && x.blocker === "ITSM lab") && escAsks(aLab).length === 1 && escAsks(aLab)[0].clears === "owner");
  const aOld = rk([arow("9", "AWAITING OWNER (#9, 2026-09-09)")]);
  t("awaiting: a marker dated 15 days before the instant is NOT ranked and is named unmeasured, with its reason", !aOld.tasks.some((x) => x.rowId === "9") && (aOld.awaiting ?? []).length === 0 && aOld.unmeasured.some((u) => u.rowId === "9" && /marker .* older than 14 days/.test(u.reason)));
  const bare = (extra) => ({ id: "9", text: `9. **Parked** — web-engineer, days. AWAITING OWNER (#9, 2026-09-22).${extra}` }); // no fresh stamp: the marker alone must park it
  t("awaiting: the marker is checked BEFORE the stamp — a parked row with NO stamp is awaiting, not unmeasured", (rk([bare("")]).awaiting ?? []).some((x) => x.rowId === "9") && rk([bare("")]).unmeasured.length === 0);
  t("awaiting: the marker is checked BEFORE the stamp — a parked row with a STALE stamp stays awaiting, not unmeasured", (rk([bare(" re-measured 2026-08-01.")]).awaiting ?? []).some((x) => x.rowId === "9") && rk([bare(" re-measured 2026-08-01.")]).unmeasured.length === 0);
  const aFuture = rk([arow("9", "AWAITING OWNER (#9, 2026-10-01)")]);
  t("awaiting: a future-dated marker is NOT ranked and is named unmeasured as future", !aFuture.tasks.some((x) => x.rowId === "9") && (aFuture.awaiting ?? []).length === 0 && aFuture.unmeasured.some((u) => u.rowId === "9" && /future/.test(u.reason)));
  t("awaiting: a marker inside backticks or quotes is being discussed, not asserted — the row is ranked", ["`AWAITING OWNER (#9, 2026-09-22)`", "\"AWAITING OWNER (#9, 2026-09-22)\""].every((m) => { const r = rk([arow("9", m)]); return r.tasks.some((x) => x.rowId === "9") && (r.awaiting ?? []).length === 0; }));
  t("awaiting: a marker with no date, or an empty blocker, is not a marker — the row is ranked", ["AWAITING OWNER (#9)", "AWAITING OWNER (, 2026-09-22)", "AWAITING OWNER (2026-09-22)"].every((m) => { const r = rk([arow("9", m)]); return r.tasks.some((x) => x.rowId === "9") && (r.awaiting ?? []).length === 0; }));
  const aAll = rk([arow("9", "AWAITING OWNER (#9, 2026-09-22)"), arow("10", "BLOCKED ON LAB (Keycloak lab, 2026-09-21)")]);
  t("awaiting: EVERY parked row is escalated, each under its own id with its kind and blocker", escAsks(aAll).length === 2 && escAsks(aAll).some((e) => e.id === "awaiting-owner-row-9" && e.asks.includes("owner (#9)")) && escAsks(aAll).some((e) => e.id === "awaiting-owner-row-10" && e.asks.includes("lab (Keycloak lab)")));
  t("awaiting: with EVERY open row awaiting, tasks is empty and the verdict is escalate, not broken — the parked rows are the named reason", aAll.tasks.length === 0 && (aAll.awaiting ?? []).length === 2 && finalize({ ...e1, probeErrors: [] }, aAll).verdict === "escalate");
  t("awaiting: an awaiting row is not double-counted as unmeasured or needsExecutor", aAll.unmeasured.length === 0 && aAll.needsExecutor.length === 0);
  const head = (s) => `9. **Parked** — web-engineer, days. ${s}`;
  t("awaiting: rowAwaiting reads the status slot only — a second marker after it never overrides it, whatever the kind or date", rowAwaiting(head("AWAITING OWNER (a, 2026-09-01). BLOCKED ON LAB (b, 2026-09-20)"))?.kind === "owner" && rowAwaiting(head("BLOCKED ON LAB (b, 2026-09-20). AWAITING OWNER (a, 2026-09-01)"))?.markedAt === "2026-09-20");
  t("awaiting: rowAwaiting is a whole upper-case token in the slot, and absent text reads null (control: the same slot with the real marker reads)", !!rowAwaiting(head("AWAITING OWNER (x, 2026-09-22)")) && rowAwaiting(head("UNAWAITING OWNER (x, 2026-09-22)")) === null && rowAwaiting(head("awaiting owner (x, 2026-09-22)")) === null && rowAwaiting(undefined) === null);
  t("awaiting: a marker with no row head to anchor it is not a marker", rowAwaiting("AWAITING OWNER (x, 2026-09-22)") === null);
  // (f3b) the marker is a row ATTRIBUTE read from the status slot (the first sentence after the role/size clause on the
  // head line), not a phrase found anywhere in the row's prose: history, negation, another row's marker and a later
  // paragraph all describe something other than THIS row's blocker, and parking on them hides buildable work.
  const stamped = " re-measured 2026-09-22.";
  const slot = (s) => ({ id: "9", text: `9. **Parked** — web-engineer, days. ${s}${stamped}` });
  const ranked9 = (r) => r.tasks.some((x) => x.rowId === "9") && (r.awaiting ?? []).length === 0 && r.unmeasured.length === 0;
  t("awaiting: history prose is not a marker — \"no longer\", \"was … until\" and \"never\" leave the row ranked", [
    "It is no longer AWAITING OWNER (#9, 2026-09-22), the owner ruled.", "No longer AWAITING OWNER (#9, 2026-09-22).",
    "Was AWAITING OWNER (#9, 2026-09-22) until 2026-09-25.", "It never was AWAITING OWNER (#9, 2026-09-22).",
  ].every((m) => ranked9(rk([slot(m)]))));
  t("awaiting: a negated marker is not a marker — NOT AWAITING OWNER leaves the row ranked", ["NOT AWAITING OWNER (#9, 2026-09-22).", "Row 9 is NOT BLOCKED ON LAB (Keycloak lab, 2026-09-22)."].every((m) => ranked9(rk([slot(m)]))));
  t("awaiting: ANOTHER row's marker named in this row's prose does not park this row", ["Row 18 is AWAITING OWNER (#1118, 2026-09-22).", "Unlike row 18, which is AWAITING OWNER (#1118, 2026-09-22), this one is buildable."].every((m) => ranked9(rk([slot(m)]))));
  t("awaiting: a marker in a LATER paragraph or a bullet (not the slot) does not park the row", [
    { id: "9", text: `9. **Parked** — web-engineer, days.${stamped}\n\nAWAITING OWNER (#9, 2026-09-22)` },
    { id: "9", text: `9. **Parked** — web-engineer, days.\n\nAWAITING OWNER (#9, 2026-09-22)${stamped}` },
    { id: "9", text: `9. **Parked** — web-engineer, days.${stamped}\n    - AWAITING OWNER (#9, 2026-09-22)` },
    { id: "9", text: `9. **Parked** — web-engineer, days.\n    - AWAITING OWNER (#9, 2026-09-22)${stamped}` },
  ].every((row) => ranked9(rk([row]))));
  // The plan is hard-wrapped: the head paragraph is several physical lines, and the slot is wherever the role clause ends.
  const wrapped = (tail) => ({ id: "9", text: `9. **iOS: \`AppWorkflows.swift\` is missing the scoped step-up release the TS planner\n    has, so one gesture releases every held action.** — OPEN, web-engineer. ${tail}${stamped}\n    Body prose on a later line.` });
  const wrappedPark = rk([wrapped("AWAITING OWNER (#1121 ruling, 2026-09-22).")]);
  t("awaiting: a row whose bold title WRAPS onto a second line parks from the slot there (row 101's shape), and its escalation names the whole title", (wrappedPark.awaiting ?? []).some((x) => x.rowId === "9" && x.kind === "owner" && x.blocker === "#1121 ruling" && x.title.startsWith("iOS:") && x.title.endsWith("every held action.")) && !wrappedPark.tasks.some((x) => x.rowId === "9") && (wrappedPark.escalations.find((e) => e.id === "awaiting-owner-row-9")?.asks ?? "").includes("every held action."));
  t("awaiting: the slot may begin the SECOND physical line of an unwrapped title (the role clause ends line 1)", (rk([{ id: "9", text: `9. **Parked** — web-engineer, days.\n    AWAITING OWNER (#9, 2026-09-22)${stamped}` }]).awaiting ?? []).some((x) => x.rowId === "9"));
  t("awaiting: a wrapped-title row is not parked by history, negation or a later-line marker either (control: the same shape parks above)", ["It is no longer AWAITING OWNER (#9, 2026-09-22).", "NOT AWAITING OWNER (#9, 2026-09-22).", "Row 18 is AWAITING OWNER (#1118, 2026-09-22)."].every((m) => ranked9(rk([wrapped(m)]))) && ranked9(rk([{ ...wrapped(""), text: `${wrapped("").text}\n    AWAITING OWNER (#9, 2026-09-22)` }])));
  t("awaiting: a wrapped title keeps a title in the ranked tasks too (it was \"\" for every wrapped row)", rk([wrapped("")]).tasks.some((x) => x.rowId === "9" && x.title.startsWith("iOS:")));
  t("awaiting: a marker later on the head line (not in the status slot) does not park the row", ranked9(rk([{ id: "9", text: `9. **Parked** — web-engineer, days.${stamped} Body prose. AWAITING OWNER (#9, 2026-09-22)` }])));
  // A quoted or code span is blanked to a SENTINEL, not a space: `\.\s+` reads straight through a space, so a span between
  // the slot's full stop and the marker (a negation or history word, quoted) used to leave the marker looking like the slot.
  t("awaiting: a quoted or code-span word between the full stop and the marker does not open the slot — 'No longer', `NOT` and a smart-quoted span leave the row ranked", [
    '"No longer" AWAITING OWNER (x, 2026-09-22).', "`NOT` AWAITING OWNER (x, 2026-09-22).", "“No longer” AWAITING OWNER (x, 2026-09-22).",
  ].every((m) => rowAwaiting(head(m)) === null && ranked9(rk([slot(m)]))));
  // The control: the same stripping must still let a span sit INSIDE the role clause (a full stop in it) without moving the slot.
  const spanClause = { id: "9", text: `9. **T** — web-engineer (\`a.b\`), days. AWAITING OWNER (x, 2026-09-22).${stamped}` };
  t("awaiting: a code span with a full stop INSIDE the role clause does not move the slot — the marker after the clause still parks (fails if the stripping is removed)", rowAwaiting(spanClause.text)?.blocker === "x" && (rk([spanClause]).awaiting ?? []).some((x) => x.rowId === "9"));
  t("awaiting: a span inside the blocker is blanked in the owner-facing blocker, never shown as the sentinel; a blocker that is only a span is not a marker", /^the\s+ruling$/.test(rowAwaiting(head("AWAITING OWNER (the `foo` ruling, 2026-09-22).")).blocker) && rowAwaiting(head("AWAITING OWNER (`foo`, 2026-09-22).")) === null);
  const realShape = rk([{ id: "17", text: "17. **Run the three shifts** — itsm-ops-domain, web-engineer, days. BLOCKED ON LAB (ITSM lab for the seven vendor adapters; shift-context live source, 2026-09-22). RE-MEASURED 2026-09-26 (still open): the offline half landed. Also: more." }]);
  t("awaiting: the real plan shape (many roles, marker first, a long RE-MEASURED paragraph after it) parks", (realShape.awaiting ?? []).some((x) => x.rowId === "17" && x.kind === "lab" && x.blocker === "ITSM lab for the seven vendor adapters; shift-context live source") && realShape.tasks.length === 0);
  const awaitingId = (r, id) => r.escalations.find((e) => e.id === `awaiting-owner-row-${id}`);
  const aNow = rk([arow("9", "AWAITING OWNER (#9, 2026-09-22)")]);
  const aLater = rank({ rows: [arow("9", "AWAITING OWNER (#9, 2026-09-22)"), arow("10", "BLOCKED ON LAB (Keycloak lab, 2026-09-21)")], openIds: ["9", "10"], roster, roleIds, evaluation: e1, priorState: { escalations: aNow.escalations, tasks: [] }, envKeys: new Set(), nowIso: T1, simOps: ops, objective: goodObjective() });
  t("awaiting: each parked row has its OWN escalation id (awaiting-owner-row-<id>), so a row parked after the first mail is a NEW id and is mailed", !!awaitingId(aNow, "9") && !!awaitingId(aLater, "10") && awaitingId(aNow, "10") === undefined && aLater.escalations.filter((e) => /^awaiting-owner-row-/.test(e.id)).length === 2);
  t("awaiting: a row parked earlier keeps its own `since` when a later row parks (the 3×48h clock is per row, not reset by the set changing)", awaitingId(aLater, "9")?.since === T0 && awaitingId(aLater, "10")?.since === T1);
  t("awaiting: each row's ask names ITS row, kind and blocker and no other parked row", named(awaitingId(aLater, "10")?.asks ?? "", "10") && (awaitingId(aLater, "10")?.asks ?? "").includes("Keycloak lab") && !named(awaitingId(aLater, "10")?.asks ?? "", "9") && awaitingId(aLater, "10")?.clears === "owner");
  // (f4) PARTIAL rows still carry work: derive() must rank them, not only the OPEN bucket
  const derivable = (p) => ({ objective: goodObjective(), objectiveSha: "o", rosterSha: "r", roster, roleIds, rows: [{ id: "11", text: "11. **Half built** — web-engineer, days. HALF DONE. re-measured 2026-09-22." }], priorState: null, nowIso: T0, staleAfterHours: 3, heartbeat: null, probes: probes({ plan: { problems: [], open: [], partial: [], closed: [], ...p } }), report: {}, git: { head: null, workingTreeCleanAtEntry: true }, envKeys: new Set() });
  t("partial: a HALF DONE row with a fresh stamp and a real executor is ranked by derive()", derive(derivable({ partial: ["11"] })).tasks.some((x) => x.rowId === "11"));
  t("derive: a null objective reads broken and does not throw (the broken branch carries every list finalize reads)", (() => { try { return derive({ ...derivable({}), objective: null }).verdict === "broken"; } catch { return false; } })());
  t("partial: a CLOSED row is still not ranked (only open and partial carry work)", !derive(derivable({ closed: ["11"] })).tasks.some((x) => x.rowId === "11"));
  // (g) TASK_TABLE ops exist and their argv writes what the criterion reads
  for (const [cid, entry] of Object.entries(TASK_TABLE)) {
    const op = SIM_OPERATIONS[entry.op];
    t(`task-table: ${cid} → op "${entry.op}" exists in SIM_OPERATIONS`, !!op);
    t(`task-table: op "${entry.op}" declares structured needsEnv (or no needs)`, !op || op.needs === undefined || Array.isArray(op.needsEnv));
    t(`task-table: op "${entry.op}" argv is the writer of ${entry.clears}`, !!op && op.argv.includes("--emit-evidence") && entry.clears === EVIDENCE_REL);
  }
  t("task-table: is not empty", Object.keys(TASK_TABLE).length > 0);
  // (h) needs blocks the queue; satisfied env queues exactly one
  const staleR = { headline: 0, floor: 80, details: { evidence: { pct: 0, reason: "stale" } } };
  const eStale = evaluate({ objective: goodObjective(), probes: probes({ readiness: staleR }) });
  const noEnv = rank({ rows, openIds: plan.open, roster, roleIds, evaluation: eStale, envKeys: new Set(), nowIso: T0, simOps: ops, objective: goodObjective() });
  t("needs: evidence unmet + SIGNALGRID_MCP_PATH absent → escalation, NO request queued", noEnv.queue.length === 0 && noEnv.escalations.some((e) => e.id === "evidence-fresh-op-unrunnable" && e.clears === "mac"));
  const withEnv = rank({ rows, openIds: plan.open, roster, roleIds, evaluation: eStale, envKeys: new Set(["SIGNALGRID_MCP_PATH"]), nowIso: T0, simOps: ops, objective: goodObjective() });
  t("needs: with the env present exactly ONE request is queued for evidence-fresh, its id carrying the decision day", withEnv.queue.length === 1 && withEnv.queue[0].op === "evidence" && withEnv.queue[0].id === `${REQUEST_PREFIX}evidence-fresh-${T0.slice(0, 10)}`);
  t("needs: a later decay (a different day) mints a DIFFERENT request id — the edge is not single-shot", rank({ rows, openIds: plan.open, roster, roleIds, evaluation: eStale, envKeys: new Set(["SIGNALGRID_MCP_PATH"]), nowIso: T1, simOps: ops, objective: goodObjective() }).queue[0].id !== withEnv.queue[0].id);
  {
    // (h2) a passing run less than RERUN_GAP_H old holds the next request back; it never makes the criterion met
    const at = (h) => new Date(Date.parse(T0) - h * 3.6e6).toISOString();
    const res = (h, status = "passed", more = {}) => ({ completedAt: typeof h === "number" ? at(h) : h, runs: [{ operation: "evidence", status }], ...more });
    const gap = (...results) => rank({ rows, openIds: plan.open, roster, roleIds, evaluation: eStale, envKeys: new Set(["SIGNALGRID_MCP_PATH"]), nowIso: T0, newest: newestResults(results), simOps: ops, objective: goodObjective() });
    const held = gap(res(2));
    t("gap: stale evidence 2 h after a passing run queues nothing and says when it may", held.queue.length === 0 && held.deferred.length === 1 && held.deferred[0].lastPassedAt === at(2) && held.deferred[0].nextRequestAt === at(2 - RERUN_GAP_H));
    t("gap: the criterion stays unmet while the request waits", eStale.criteria.find((c) => c.id === "evidence-fresh")?.state === "unmet");
    t("gap: 25 h after the run exactly one request is queued", gap(res(25)).queue.length === 1 && gap(res(25)).deferred.length === 0);
    t("gap: no result, a failed one, or a failed one after a passing one queues at once", gap().queue.length === 1 && gap(res(1, "failed")).queue.length === 1 && gap(res(5), res(1, "failed")).queue.length === 1);
    t("gap: a passing run after a failed one holds, whatever the file order", gap(res(1), res(5, "failed")).queue.length === 0 && gap(res(5, "failed"), res(1)).queue.length === 0);
    const twice = (...st) => gap({ completedAt: at(1), runs: st.map((status) => ({ operation: "evidence", status })) }).queue.length;
    t("gap: when one result ran the operation twice, its last run counts", twice("passed", "failed") === 1 && twice("failed", "passed") === 0);
    t("gap: an unreadable or future finish time never holds a request back", gap(res("soon")).queue.length === 1 && gap(res(undefined)).queue.length === 1 && gap(res(-3)).queue.length === 1);
    t("gap: a failure without a usable finish time cancels an older pass, whatever the order; an undated pass changes nothing", gap(res(1), res("soon", "failed")).queue.length === 1 && gap(res(undefined, "failed"), res(1)).queue.length === 1 && gap(res(1), res("soon")).queue.length === 0);
    t("gap: another operation's run, a bad file or a result without runs does not hold it back", gap({ completedAt: at(1), runs: [{ operation: "other", status: "passed" }] }, { __bad: true }, { completedAt: at(1) }).queue.length === 1);
    const quietEval = { ...eStale, verdict: "escalate", probeErrors: [], objectiveProblems: [] }, bare = { tasks: [], needsExecutor: [], unmeasured: [], awaiting: [], escalations: [], queue: [] };
    t("gap: a waiting request is a named reason, so the state is not broken; without it, it is", finalize(quietEval, { ...bare, deferred: held.deferred }).verdict === "escalate" && finalize(quietEval, bare).verdict === "broken");
    const base = { objectiveId: "o", verdict: "escalate" };
    t("gap: the address covers the wait, and a state without one keeps its old address", decisionAddress({ ...base, deferred: held.deferred }) !== decisionAddress(base) && decisionAddress({ ...base, deferred: [] }) === decisionAddress(base));
  }
  const proseOnly = rank({ rows, openIds: plan.open, roster, roleIds, evaluation: eStale, envKeys: new Set(["SIGNALGRID_MCP_PATH"]), nowIso: T0, simOps: { evidence: { argv: ops.evidence.argv, needs: "some prose" } }, objective: goodObjective() });
  t("needs: a prose-only `needs` with no needsEnv → escalation, NO request (fail-closed on the unparseable case)", proseOnly.queue.length === 0 && proseOnly.escalations.some((e) => e.id === "evidence-fresh-op-needs-unstructured"));
  t("needs: a TASK_TABLE op missing from SIM_OPERATIONS → escalation", rank({ rows, openIds: plan.open, roster, roleIds, evaluation: eStale, envKeys: new Set(), nowIso: T0, simOps: {}, objective: goodObjective() }).escalations.some((e) => e.id === "evidence-fresh-op-missing"));
  // (j) content-addressing covers the DECISION only
  const mk = (over) => ({ objectiveId: OBJECTIVE_ID, objectiveSha: "o", verdict: "escalate", staleAfterHours: 3, criteria: e1.criteria, unmet: e1.unmet, tasks: r1.tasks, needsExecutor: r1.needsExecutor, escalations: r1.escalations, queue: [], derivedAt: T0, derivedAtCommit: "aaa", workingTreeCleanAtEntry: true, ...over });
  t("address: a moved HEAD, a later derivedAt and a dirty tree do NOT change the decision address", decisionAddress(mk({})) === decisionAddress(mk({ derivedAt: T1, derivedAtCommit: "bbb", workingTreeCleanAtEntry: false })));
  t("address: escalation `since` and task `firstRankedAt` do NOT change the address", decisionAddress(mk({})) === decisionAddress(mk({ escalations: r1.escalations.map((e) => ({ ...e, since: T1 })), tasks: r1.tasks.map((x) => ({ ...x, firstRankedAt: T1 })) })));
  t("address: a changed verdict DOES change the address", decisionAddress(mk({})) !== decisionAddress(mk({ verdict: "replan" })));
  t("address: a changed top task DOES change the address", decisionAddress(mk({})) !== decisionAddress(mk({ tasks: r1.tasks.slice(1) })));
  t("address: a changed staleAfterHours DOES change the address (it is a decision about the decision's lifetime)", decisionAddress(mk({})) !== decisionAddress(mk({ staleAfterHours: 1e9 })));
  t("address: an absent or EMPTY unmeasured list leaves the address as it was (a state derived before the field passes unchanged)", decisionAddress(mk({})) === decisionAddress(mk({ unmeasured: [] })));
  t("address: a changed unmeasured set DOES change the address", decisionAddress(mk({})) !== decisionAddress(mk({ unmeasured: [{ rowId: "8" }] })));
  t("address: an absent or EMPTY awaiting list leaves the address as it was (a state derived before the field passes unchanged)", decisionAddress(mk({})) === decisionAddress(mk({ awaiting: [] })));
  t("address: a non-empty awaiting set DOES change the address", decisionAddress(mk({})) !== decisionAddress(mk({ awaiting: [{ rowId: "9" }] })));
  // (l)/(m) finalize: non-vacuity and no silent stall
  t("finalize: escalate with no task, no needsExecutor and no probe error → broken", finalize({ ...e1, probeErrors: [] }, { tasks: [], needsExecutor: [], escalations: [], queue: [] }).verdict === "broken");
  t("finalize: escalate with nothing to escalate and no probe error → broken", finalize({ ...e1, probeErrors: [] }, { tasks: r1.tasks, needsExecutor: [], escalations: [], queue: [] }).verdict === "broken");
  t("finalize: replan with no task → broken", finalize({ ...eStale, verdict: "replan", probeErrors: [] }, { tasks: [], needsExecutor: r1.needsExecutor, escalations: [], queue: [] }).verdict === "broken");
  t("finalize: a well-formed escalate keeps its verdict", finalize({ ...e1, probeErrors: [] }, r1).verdict === "escalate");
  // (n) stale state tightens for readers
  const st = { verdict: "replan", derivedAt: T0, staleAfterHours: 3 };
  const hbFresh = { firedAt: "2026-09-24T12:30:00.000Z", result: "quiet; objective: replan" };
  const T0h = "2026-09-24T13:00:00.000Z";
  t("reader: a fresh heartbeat naming the same verdict → the recorded verdict", readVerdict(st, { heartbeat: hbFresh, nowIso: T0h }).verdict === "replan");
  t("reader: a matching heartbeat fired at the reader instant is fresh", readVerdict(st, {
    heartbeat: { ...hbFresh, firedAt: T0h }, nowIso: T0h,
  }).verdict === "replan");
  const futureWitness = readVerdict(st, {
    heartbeat: { ...hbFresh, firedAt: "2026-09-24T13:00:01.000Z" }, nowIso: T0h,
  });
  t("reader: a matching heartbeat from the future → unknown", futureWitness.verdict === "unknown" && /future/.test(futureWitness.reason ?? ""));
  t("reader: a heartbeat older than staleAfterHours → unknown, even though the state file is untouched", readVerdict(st, { heartbeat: hbFresh, nowIso: T1 }).verdict === "unknown");
  t("reader: NO heartbeat → unknown", readVerdict(st, { heartbeat: null, nowIso: T0h }).verdict === "unknown");
  t("reader: a fresh heartbeat naming a DIFFERENT verdict → unknown (this state is not what the Mac derives)", readVerdict(st, { heartbeat: { ...hbFresh, result: "quiet; objective: escalate" }, nowIso: T0h }).verdict === "unknown");
  t("reader: an UNPARSEABLE heartbeat instant reads as infinitely old → unknown", readVerdict(st, { heartbeat: { ...hbFresh, firedAt: "not-a-date" }, nowIso: T0h }).verdict === "unknown");
  t("reader: a malformed state reads as unknown", readVerdict({ verdict: "nope" }, { heartbeat: hbFresh, nowIso: T0h }).verdict === "unknown");
  t("reader: a state with no usable staleAfterHours reads as unknown", readVerdict({ verdict: "replan", derivedAt: T0 }, { heartbeat: hbFresh, nowIso: T0h }).verdict === "unknown");
  // stalled top task escalates
  const prior = { tasks: [{ rowId: "5", firstRankedAt: "2026-09-01T00:00:00.000Z" }], escalations: [] };
  t("stall: the same top task for > STALLED_TOP_DAYS raises stalled-top-task", rank({ rows, openIds: plan.open, roster, roleIds, evaluation: e1, priorState: prior, envKeys: new Set(), nowIso: T0, simOps: ops, objective: goodObjective() }).escalations.some((e) => e.id === "stalled-top-task"));
  t("stall: escalation `since` is carried from the prior state, not re-stamped", rank({ rows, openIds: plan.open, roster, roleIds, evaluation: e1, priorState: { tasks: [], escalations: [{ id: "owner-real-in-hand", since: "2026-09-20T00:00:00.000Z" }] }, envKeys: new Set(), nowIso: T0, simOps: ops, objective: goodObjective() }).escalations.find((e) => e.id === "owner-real-in-hand")?.since === "2026-09-20T00:00:00.000Z");
  // --check gate, both directions
  const good = { schemaVersion: 1, objectiveId: OBJECTIVE_ID, objectiveSha: "o", rosterSha: "r", verdict: "escalate", criteria: e1.criteria, unmet: e1.unmet, unknown: [], tasks: r1.tasks, needsExecutor: r1.needsExecutor, escalations: r1.escalations, queue: [], probeErrors: [], brokenReasons: [], staleAfterHours: 3, derivedAt: T0, derivedAtCommit: "abc" };
  good.decisionAddress = decisionAddress(good);
  const hbGood = { firedAt: "2026-09-24T12:50:00.000Z", result: "quiet; objective: escalate" };
  const chk = (s, o = {}) => checkState(s, { objectiveShaNow: "o", rosterShaNow: "r", headIsAncestor: true, nowIso: "2026-09-24T13:00:00.000Z", registryToleranceNow: 3, heartbeat: hbGood, ...o });
  t("check: a well-formed state passes", chk(good).fatal.length === 0);
  t("check: a hand-edited decision (address mismatch) fails", chk({ ...good, verdict: "goal_met" }).fatal.some((f) => /hand-edited/.test(f)));
  t("check: a ranked task whose executor is lane fails when the roster is unchanged", chk({ ...good, tasks: [{ ...r1.tasks[0], executor: "lane" }], decisionAddress: decisionAddress({ ...good, tasks: [{ ...r1.tasks[0], executor: "lane" }] }) }).fatal.some((f) => /no real executor/.test(f)));
  t("check: the same defect is REPORTED, not fatal, when the roster moved", chk({ ...good, tasks: [{ ...r1.tasks[0], executor: "lane" }], decisionAddress: decisionAddress({ ...good, tasks: [{ ...r1.tasks[0], executor: "lane" }] }) }, { rosterShaNow: "moved" }).fatal.length === 0);
  t("check: ancestry is fatal on a full clone", chk(good, { headIsAncestor: false }).fatal.some((f) => /ancestor/.test(f)));
  t("check: ancestry is REPORTED on a shallow clone", chk(good, { headIsAncestor: null }).fatal.length === 0 && chk(good, { headIsAncestor: null }).reported.some((r) => /shallow/.test(r)));
  t("check: a stale heartbeat is REPORTED as STALE, never fatal (CI cannot re-derive)", chk(good, { nowIso: T1 }).reported.some((r) => /STALE/.test(r)) && chk(good, { nowIso: T1 }).fatal.length === 0);
  t("check: a hand-edited staleAfterHours changes the address → FATAL", chk({ ...good, staleAfterHours: 1e9 }).fatal.some((f) => /hand-edited/.test(f)));
  t("check: staleAfterHours drifting from the registry row is REPORTED", chk(good, { registryToleranceNow: 5 }).reported.some((r) => /cadenceToleranceHours/.test(r)));
  const onlyUnmeasured = { ...good, tasks: [], needsExecutor: [], unmeasured: [{ rowId: "8", title: "No stamp", measuredAt: null, reason: "no re-measured stamp" }] };
  onlyUnmeasured.decisionAddress = decisionAddress(onlyUnmeasured);
  t("check: a state whose only work is refused rows passes, and the refusal is REPORTED with the row ids", chk(onlyUnmeasured).fatal.length === 0 && chk(onlyUnmeasured).reported.some((r) => /not ranked.*\b8\b/.test(r)));
  t("check: the same state with the unmeasured list emptied is FATAL (no task, no row, no reason)", chk({ ...onlyUnmeasured, unmeasured: [], decisionAddress: decisionAddress({ ...onlyUnmeasured, unmeasured: [] }) }).fatal.some((f) => /broken resolver/.test(f)));
  const onlyAwaiting = { ...good, tasks: [], needsExecutor: [], unmeasured: [], awaiting: aAll.awaiting ?? [{ rowId: "9" }], escalations: aAll.escalations };
  onlyAwaiting.decisionAddress = decisionAddress(onlyAwaiting);
  t("check: a state with NO awaiting field is still clean (derived before the field existed)", chk(good).fatal.length === 0 && !("awaiting" in good));
  t("check: a state whose only work is parked awaiting rows passes", chk(onlyAwaiting).fatal.length === 0);
  t("check: the same state with the awaiting list emptied is FATAL (no task, no row, no reason)", chk({ ...onlyAwaiting, awaiting: [], decisionAddress: decisionAddress({ ...onlyAwaiting, awaiting: [] }) }).fatal.some((f) => /broken resolver/.test(f)));
  const onlyDeferred = { ...good, verdict: "escalate", tasks: [], needsExecutor: [], unmeasured: [], escalations: [], queue: [], deferred: [{ criterionId: "evidence-fresh", op: "evidence", lastPassedAt: T0, nextRequestAt: T1 }] };
  onlyDeferred.decisionAddress = decisionAddress(onlyDeferred);
  t("check: a state whose only reason is a waiting request passes, as finalize lets it be written", chk(onlyDeferred).fatal.length === 0);
  t("check: the same state with the waiting request removed is FATAL on both rules", ((f) => f.some((x) => /broken resolver/.test(x)) && f.some((x) => /names nothing/.test(x)))(chk({ ...onlyDeferred, deferred: [], decisionAddress: decisionAddress({ ...onlyDeferred, deferred: [] }) }).fatal));
  t("check: a non-positive staleAfterHours is FATAL", chk({ ...good, staleAfterHours: 0, decisionAddress: decisionAddress({ ...good, staleAfterHours: 0 }) }).fatal.some((f) => /positive/.test(f)));
  // The attestation token must not be reachable by documentation: no decision-record section on
  // disk may carry it unless objective.json names that section. A record that QUOTES the token to
  // explain the mechanism would satisfy the check — the defect the security lens found on this branch.
  const recordsOnDisk = (() => { try { return readFileSync(join(ROOT, RECORDS_REL), "utf8"); } catch { return null; } })();
  const objOnDisk = (() => { try { return JSON.parse(readFileSync(join(ROOT, OBJECTIVE_REL), "utf8")); } catch { return null; } })();
  const carriers = recordsOnDisk === null ? null : recordsOnDisk.split(/\n## (?=DR-\d+)/).slice(1).filter((c) => c.includes(ATTESTATION_TOKEN)).map((c) => c.split(" ", 1)[0]);
  t("attestation: the token appears in NO decision-record section other than the one objective.attestedIn names (a record that quotes it would satisfy the check)", carriers !== null && carriers.every((id) => id === objOnDisk?.attestedIn));
  t("check: a future date fails", chk({ ...good, derivedAt: "2099-01-01T00:00:00.000Z" }).fatal.some((f) => /future/.test(f)));
  t("check: an escalate that names nothing fails", chk({ ...good, escalations: [], probeErrors: [], decisionAddress: decisionAddress({ ...good, escalations: [] }) }).fatal.some((f) => /DR-054/.test(f)));
  t("check: an unparseable date is fatal, and an unparseable gate instant is fatal too", chk({ ...good, derivedAt: "nope" }).fatal.some((f) => /not parseable/.test(f)) && chk(good, { nowIso: "nope" }).fatal.some((f) => /own instant/.test(f)));
  // stale tick ref (backlog row 2638): a tick head past the sim-request stall bound no longer suppresses a new request
  const LIVE_REQ = "objective-loop-evidence-fresh-2026-09-30-4.json", PFX = "objective-loop-evidence-fresh-";
  const NOW = "2026-10-17T12:00:00.000Z", TICK = "origin/mac/tick-20260930T204503Z", BOUND = SOFT_LIMIT_H.sim;
  const ago = (h) => new Date(Date.parse(NOW) - h * 3.6e6).toISOString();
  const find = (over, extra = {}) => findOutstandingRequest({ prefix: PFX, refs: [{ ref: TICK, tipIso: "2026-09-30T16:45:09-04:00", requests: [LIVE_REQ], resultIds: new Set(), ...over }], nowIso: NOW, maxAgeHours: BOUND, ...extra });
  t("tick ref: the bound is SOFT_LIMIT_H.sim, a finite positive number, and is not the 3h heartbeat tolerance", Number.isFinite(BOUND) && BOUND > 0 && BOUND > 3);
  t("tick ref: the live inputs (tip 2026-09-30, no result) are NOT outstanding", find({}) === null);
  t("tick ref: with no age bound applied (Infinity) the same inputs ARE outstanding — the pre-change answer", find({}, { maxAgeHours: Infinity }) === `${TICK} (${LIVE_REQ})`);
  t("tick ref: a ref past the 3h heartbeat tolerance but inside the stall bound still counts (landing latency, not the Mac tick)", find({ tipIso: ago(10) }) === `${TICK} (${LIVE_REQ})`);
  t("tick ref: BOUNDARY — a tip exactly at the bound counts, one millisecond past it does not", find({ tipIso: ago(BOUND) }) !== null && find({ tipIso: new Date(Date.parse(ago(BOUND)) - 1).toISOString() }) === null);
  t("tick ref: a young ref with an injected closed / merged / conflicted PR does not count", ["closed", "merged", "conflicted"].every((prState) => find({ tipIso: ago(1), prState }) === null));
  t("tick ref: a young ref with no PR state, or an open one, still counts", find({ tipIso: ago(1), prState: undefined }) !== null && find({ tipIso: ago(1), prState: "open" }) !== null);
  t("tick ref: a stale ref with an open PR is judged by age alone → not outstanding", find({ prState: "open" }) === null);
  t("tick ref: unparseable tip, unparseable now, or an unusable bound keeps it outstanding (fail-closed)", find({ tipIso: "" }) !== null && find({ tipIso: "x" }) !== null && find({}, { nowIso: "nope" }) !== null && [0, -1, NaN, undefined, null].every((b) => find({}, { maxAgeHours: b }) !== null));
  t("tick ref: an unrecognised PR state keeps it outstanding", find({ prState: "weird" }) !== null);
  t("tick ref: a result on the ref closes it regardless of age", find({ tipIso: ago(1), resultIds: new Set([LIVE_REQ.slice(0, -5)]) }) === null);
  t("mainline (no tipIso) always counts, however old; the working tree counts too", findOutstandingRequest({ prefix: PFX, refs: [{ ref: "origin/SignalGrid_Alpha", requests: [LIVE_REQ], resultIds: new Set() }], nowIso: NOW, maxAgeHours: BOUND }) !== null && findOutstandingRequest({ prefix: PFX, localRequests: [LIVE_REQ], nowIso: NOW, maxAgeHours: BOUND }) === `working tree (${LIVE_REQ})`);
  // WIRING: the same decision driven through queuedWhere() (the one call site emit() uses) over a stub git reader.
  const stubReader = (tips, extra = {}) => {
    const calls = { hasResult: 0 };
    const rd = {
      localRequests: () => [], localResults: () => new Set(), tickRefs: () => Object.keys(tips).map((ref) => `refs/remotes/${ref}`),
      resolveRef: (ref) => ref,
      requestFiles: (ref) => (ref === REQUEST_MAINLINE_REF ? [] : [LIVE_REQ, "unrelated-request-a.json", "unrelated-request-b.json"]),
      hasResult: () => { calls.hasResult++; return false; }, tipIso: (ref) => tips[ref.replace(/^refs\/remotes\//, "")], ...extra,
    };
    return { rd, calls };
  };
  const wst = { derivedAt: NOW, staleAfterHours: 3 };
  t("wiring: a tick ref 17 days old does not suppress (queuedWhere → null)", queuedWhere("evidence-fresh", wst, stubReader({ [TICK]: "2026-09-30T16:45:09-04:00" }).rd) === null);
  t("wiring: a tick ref 10h old (past staleAfterHours 3, inside the 48h stall bound) STILL suppresses — the bound is not staleAfterHours", queuedWhere("evidence-fresh", wst, stubReader({ [TICK]: ago(10) }).rd) === `${TICK} (${LIVE_REQ})`);
  t("wiring: a tick ref younger than the bound suppresses, and an unreadable tip suppresses (fail-closed)", queuedWhere("evidence-fresh", wst, stubReader({ [TICK]: ago(1) }).rd) !== null && queuedWhere("evidence-fresh", wst, stubReader({ [TICK]: "" }).rd) !== null);
  t("wiring: the bound follows state.derivedAt (the one sampled instant), not a fresh clock read", queuedWhere("evidence-fresh", { ...wst, derivedAt: "2026-09-30T20:00:00.000Z" }, stubReader({ [TICK]: "2026-09-30T16:45:09-04:00" }).rd) !== null);
  const young = (prState) => queuedWhere("evidence-fresh", wst, stubReader({ [TICK]: ago(1) }, { prState }).rd);
  t("wiring: a young tick ref whose pull request was closed without a merge no longer suppresses", young(() => "closed") === null);
  t("wiring: a young tick ref still suppresses while its pull request is open or cannot be read", young(() => "open") !== null && young(() => undefined) !== null);
  t("wiring: the pull request is read once for a ref with an open request, never for mainline, an old ref or an answered one", (() => {
    const asked = [];
    const run = (tips, extra) => queuedWhere("evidence-fresh", wst, stubReader(tips, { prState: (ref) => { asked.push(ref); return "open"; }, ...extra }).rd);
    run({ [TICK]: ago(1) }); run({ [TICK]: "2026-09-30T16:45:09-04:00" }); run({ [TICK]: ago(1) }, { hasResult: () => true });
    run({}, { requestFiles: () => [LIVE_REQ] }); // mainline itself holds an open request
    return asked.length === 1 && asked[0] === `refs/remotes/${TICK}`;
  })());
  const pull = (state, merged_at = null, ref = "mac/tick-1") => ({ state, merged_at, head: { ref } });
  t("pull request state: open wins, and closed needs every one closed without a merge",
    prStateOf([pull("closed"), pull("open")], "mac/tick-1") === "open" && prStateOf([pull("closed"), pull("closed")], "mac/tick-1") === "closed");
  t("pull request state: merged is unknown, because the local mainline may not have the request yet",
    prStateOf([pull("closed", NOW)], "mac/tick-1") === undefined && prStateOf([pull("closed"), pull("closed", NOW)], "mac/tick-1") === undefined);
  t("pull request state: no answer, another branch, or a missing field is unknown",
    [[], null, {}, [pull("closed", null, "other")], [pull(undefined)], [{ state: "closed", head: { ref: "mac/tick-1" } }]].every((x) => prStateOf(x, "mac/tick-1") === undefined));
  const REF = "refs/remotes/origin/mac/tick-1", HUB = "https://github.com/acme/hub.git";
  const reply = (r) => readPrState(REF, HUB, () => r);
  t("pull request read: a closed answer is read, and the question names the branch", (() => {
    let asked = null;
    const got = readPrState(REF, "git@github.com:acme/hub.git", (args) => { asked = args; return { status: 0, stdout: JSON.stringify([pull("closed")]) }; });
    return got === "closed" && asked[0] === "api" && asked[1] === "repos/acme/hub/pulls?state=all&per_page=100&head=acme:mac%2Ftick-1";
  })());
  t("pull request read: gh missing, failing, timed out or unparseable is unknown, whatever it printed", [
    { status: null, error: new Error("ENOENT") }, { status: 4, stdout: JSON.stringify([pull("closed")]) },
    { status: null, signal: "SIGTERM", stdout: JSON.stringify([pull("closed")]) }, { status: 0, stdout: "<html>" }].every((r) => reply(r) === undefined));
  t("pull request read: an origin that is not GitHub is never asked about", (() => {
    let calls = 0;
    const got = readPrState(REF, "https://gitlab.com/acme/hub.git", () => { calls++; return { status: 0, stdout: JSON.stringify([pull("closed")]) }; });
    return got === undefined && calls === 0;
  })());
  t("pull request read: the real call has a time limit", /^ => spawnSync\("gh", args, \{[^}\n]*timeout: \d+/.test(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n  gh: (args)")[1] ?? ""));
  t("pull request read: the live reader asks gh about the origin remote and returns its answer", (() => {
    const original = { ...gitReader };
    const origin = git(["remote", "get-url", "origin"]).out.trim();
    if (gitReader.originUrl() !== origin) return false;
    Object.assign(gitReader, { originUrl: () => HUB, gh: () => ({ status: 0, stdout: JSON.stringify([pull("closed")]) }) });
    try { return gitReader.prState(REF) === "closed"; } finally { Object.assign(gitReader, original); }
  })());
  t("perf: the reader checks only matching request/result pairs — one of three tick requests and none on mainline", (() => { const { rd, calls } = stubReader({ [TICK]: ago(1) }); queuedWhere("evidence-fresh", wst, rd); return calls.hasResult === 1; })());
  t("wiring: unknown ref identity or files holds a new request", queuedWhere("evidence-fresh", wst, stubReader({}, { resolveRef: () => null }).rd) !== null
    && queuedWhere("evidence-fresh", wst, stubReader({}, { requestFiles: () => null }).rd) !== null
    && queuedWhere("evidence-fresh", wst, stubReader({}, { tickRefs: () => null }).rd) !== null);
  // QUEUE IDS AND THE ADDRESS (2026-11-15, Mac tick PR #2113): emit() renamed a queued request whose day id was
  // taken (…-2026-11-15 → …-2026-11-15-2) AFTER the decision address was computed, then rewrote the state with
  // the new id and the OLD address — a state file the loop's own --check rejects as "hand-edited". The address
  // covers queue ids, so a rename must re-address the written state; the delivery stamp keeps the address AS
  // DERIVED, which is what the next tick (naming the day id again) compares against.
  const assign = typeof assignFreeRequestIds === "function" ? assignFreeRequestIds : null;
  const DAY_ID = "objective-loop-evidence-fresh-2026-11-15";
  const qState = (id = DAY_ID) => { const s = mk({ queue: [{ criterionId: "evidence-fresh", op: "evidence", clears: EVIDENCE_REL, id }] }); s.decisionAddress = decisionAddress(s); return s; };
  const withGitReader = (reader, run) => {
    const original = { ...gitReader };
    Object.assign(gitReader, reader);
    try { run(); return true; } finally { Object.assign(gitReader, original); }
  };
  t("queue ids: a listing failure after a completed branch result cannot release its request id", (() => {
    let listings = 0;
    const { rd } = stubReader({ [TICK]: ago(1) }, {
      hasResult: () => true,
      tickRefs: () => ++listings === 1 ? [`refs/remotes/${TICK}`] : null,
    });
    try {
      return withGitReader(rd, () => assert.throws(() => assign(qState(), {
        where: (criterion) => queuedWhere(criterion, wst), taken: requestIdTaken,
      }), /Cannot reserve request ID/));
    } catch { return false; }
  })());
  t("queue ids: an unresolved reservation ref cannot authorize a free id", (() => {
    try { return withGitReader({ tickRefs: () => [], resolveRef: () => null },
      () => assert.throws(() => nextFreeRequestId(DAY_ID, requestIdTaken), /Cannot reserve request ID/)); }
    catch { return false; }
  })());
  t("queue ids: an unreadable reservation listing cannot authorize a free id", (() => {
    try { return withGitReader({ tickRefs: () => [], resolveRef: () => "a".repeat(40), requestFiles: () => null },
      () => assert.throws(() => nextFreeRequestId(DAY_ID, requestIdTaken), /Cannot reserve request ID/)); }
    catch { return false; }
  })());
  t("queue ids: a request renamed to its first free id re-addresses the state, so the written file passes its own address check", (() => {
    if (!assign) return false;
    const s = qState(), before = s.decisionAddress;
    const renamed = assign(s, { where: () => null, taken: (id) => id === DAY_ID });
    return renamed === true && s.queue[0].id === `${DAY_ID}-2` && s.queue[0].queuedAs === undefined && decisionAddress(s) === s.decisionAddress && s.decisionAddress !== before;
  })());
  t("queue ids: an untaken day id keeps its id and the address it was derived with", (() => {
    if (!assign) return false;
    const s = qState(), before = s.decisionAddress;
    return assign(s, { where: () => null, taken: () => false }) === false && s.queue[0].id === DAY_ID && s.decisionAddress === before;
  })());
  t("queue ids: a request already queued elsewhere is marked where, never renamed, and the address is unchanged", (() => {
    if (!assign) return false;
    const s = qState(), before = s.decisionAddress;
    const renamed = assign(s, { where: () => "mac/tick-x (r.json)", taken: () => { throw new Error("taken() must not be asked for a queued request"); } });
    return renamed === false && s.queue[0].id === DAY_ID && s.queue[0].queuedAs === "mac/tick-x (r.json)" && s.decisionAddress === before;
  })());
  t("queue ids: emit() assigns ids through assignFreeRequestIds and stamps the address AS DERIVED, not the re-addressed one", (() => {
    const src = readFileSync(HERE, "utf8"), body = src.slice(src.indexOf("function emit("), src.indexOf("// ── --check:"));
    return /assignFreeRequestIds\(state, \{ where: queuedWhere, taken: requestIdTaken \}\)/.test(body) && /decisionAddress: derivedAddress/.test(body) && !/nextFreeRequestId\(/.test(body);
  })());
  // EMIT WRITE PATH, end to end (Root review of 671dc086, 2026-11-15): the real emit() run against a disposable root
  // — a copy of this script and its import closure under the temp dir, its own git repository, never the live tree,
  // write=true and deliver=false. A test-only shim exports emit() from the COPY when the file under test does not.
  const emitRuns = (() => {
    const fixtureRoot = mkdtempSync(join(tmpdir(), "objective-loop-emit-"));
    try {
      const closure = ["scripts/objective-loop.mjs", "scripts/lib/is-main.mjs", "scripts/lib/raised-hand-kinds.mjs", "scripts/lib/sim-operations.mjs", "scripts/check-backlog-ownership.mjs", "scripts/lib/lane-attempt-store.mjs", "scripts/lib/scratch-git.mjs", "scripts/lib/tick-runtime.mjs"];
      for (const rel of closure) { mkdirSync(dirname(join(fixtureRoot, rel)), { recursive: true }); copyFileSync(join(ROOT, rel), join(fixtureRoot, rel)); }
      const copied = join(fixtureRoot, "scripts/objective-loop.mjs");
      if (!/^export function emit\(/m.test(readFileSync(copied, "utf8"))) writeFileSync(copied, readFileSync(copied, "utf8") + "\nexport { emit };\n");
      scratchGitOk(fixtureRoot, ["init", "-q"]);
      scratchGitOk(fixtureRoot, ["commit", "--allow-empty", "-qm", "empty mainline"]);
      scratchGitOk(fixtureRoot, ["update-ref", "refs/remotes/origin/SignalGrid_Alpha", "HEAD"]);
      const driver = join(fixtureRoot, "drive-emit.mjs");
      writeFileSync(driver, `
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const root = process.argv[2];
mkdirSync(join(root, "docs/agent"), { recursive: true }); // the tracked state's directory, as in any checkout
const m = await import(pathToFileURL(join(root, "scripts/objective-loop.mjs")).href);
const DAY = "objective-loop-evidence-fresh-2026-11-15";
const STATE = "docs/agent/objective-state.json", STAMP = "node_modules/.sg-objective-loop-last.json";
const derive = () => { const s = { schemaVersion: 1, objectiveId: "o", objectiveSha: "s", verdict: "escalate", staleAfterHours: 3, criteria: [{ id: "evidence-fresh", state: "unmet" }], unmet: ["evidence-fresh"], tasks: [], needsExecutor: [], escalations: [], queue: [{ criterionId: "evidence-fresh", op: "evidence", clears: "artifacts/live-evidence/mac-run.json", id: DAY }], derivedAt: "2026-11-15T05:00:00.000Z", derivedAtCommit: "f", workingTreeCleanAtEntry: true }; s.decisionAddress = m.decisionAddress(s); return s; };
const put = (rel, obj) => { mkdirSync(join(root, rel, ".."), { recursive: true }); writeFileSync(join(root, rel), JSON.stringify(obj, null, 2) + "\\n"); };
const read = (rel) => { try { return JSON.parse(readFileSync(join(root, rel), "utf8")); } catch { return null; } };
const wipe = () => { for (const rel of [STATE, STAMP]) if (existsSync(join(root, rel))) unlinkSync(join(root, rel)); for (const d of ["artifacts/sim-requests", "artifacts/sim-results"]) { mkdirSync(join(root, d), { recursive: true }); for (const f of readdirSync(join(root, d))) unlinkSync(join(root, d, f)); } };
const dayDone = ({ requested = ["evidence"], rows = [{ operation: "evidence", status: "passed" }], resultId = DAY } = {}) => {
  put("artifacts/sim-requests/" + DAY + ".json", { schemaVersion: 1, id: DAY, runs: requested });
  put("artifacts/sim-results/" + DAY + ".json", { schemaVersion: 1, requestId: resultId, runs: rows });
};
const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
const publishPair = (message) => {
  git("add", "artifacts/sim-requests", "artifacts/sim-results");
  git("commit", "-qm", message);
  git("update-ref", "refs/remotes/origin/SignalGrid_Alpha", "HEAD");
};
const view = (out) => { const st = read(STATE), sp = read(STAMP); return { wrote: out.wrote, changed: out.changed, stateQueueId: st?.queue?.[0]?.id, queuedAs: st?.queue?.[0]?.queuedAs, stateAddrOk: !!st && m.decisionAddress(st) === st.decisionAddress, stateAddr: st && st.decisionAddress, stampAddr: sp && sp.decisionAddress, requests: readdirSync(join(root, "artifacts/sim-requests")).sort() }; };
const res = {};
// A local tag with the remote's short name must not pick the request snapshot.
git("tag", "origin/SignalGrid_Alpha");
// A: changed=true (no prior state, no stamp), the day id already has a result
wipe(); dayDone();
let d = derive(); res.A = { derived: d.decisionAddress, ...view(m.emit(d, { write: true, deliver: false })) };
// C: the next tick re-derives the day id; its renamed request is outstanding — quiet, no third id
d = derive(); res.C = { derived: d.decisionAddress, ...view(m.emit(d, { write: true, deliver: false })) };
// B: changed=false (the tracked state already carries the derived decision), the day id already has a result
wipe(); dayDone(); put(STATE, derive());
d = derive(); res.B = { derived: d.decisionAddress, ...view(m.emit(d, { write: true, deliver: false })) };
// A local attempt that did not execute everything leaves the original request outstanding.
wipe(); dayDone({ rows: [{ operation: "evidence", status: "refused_platform" }] });
res.D = view(m.emit(derive(), { write: true, deliver: false }));
wipe(); dayDone({ requested: ["evidence", "proofs-full"] });
res.E = view(m.emit(derive(), { write: true, deliver: false }));
// The expected filename cannot substitute for the exact request identity on a ref.
wipe(); dayDone({ resultId: "another-request" });
publishPair("unmatched result on mainline");
wipe();
res.F = view(m.emit(derive(), { write: true, deliver: false }));
// An executed failed local result can settle the same request on a ref.
wipe(); dayDone({ rows: [{ operation: "evidence", status: "failed" }] });
res.G = view(m.emit(derive(), { write: true, deliver: false }));
// But a locally executed result cannot settle different operations on the ref.
wipe(); dayDone({ requested: ["evidence", "proofs-full"] });
publishPair("ref still owes another operation");
wipe(); dayDone();
res.H = view(m.emit(derive(), { write: true, deliver: false }));
// An executed failure on the exact remote ref settles its own request.
wipe(); dayDone({ rows: [{ operation: "evidence", status: "failed" }] });
publishPair("matching executed failure on mainline");
wipe();
res.I = view(m.emit(derive(), { write: true, deliver: false }));
console.log(JSON.stringify(res));
`);
      const r = spawnSync(process.execPath, [driver, fixtureRoot], { cwd: fixtureRoot, env: scratchGitEnv(), encoding: "utf8", timeout: 120000 });
      try { return { ok: r.status === 0, ...JSON.parse(String(r.stdout).trim().split("\n").pop()) }; } catch { return { ok: false, status: r.status, stderr: String(r.stderr).slice(-400) }; }
    } finally { rmSync(fixtureRoot, { recursive: true, force: true }); }
  })();
  const DAY2 = "objective-loop-evidence-fresh-2026-11-15-2";
  t("emit (changed=true): a taken day id is written as -2, the written state passes its own address check, STATE is in wrote, and the stamp keeps the address AS DERIVED", emitRuns.ok && emitRuns.A.stateQueueId === DAY2 && emitRuns.A.stateAddrOk && emitRuns.A.wrote.includes(STATE_REL) && emitRuns.A.wrote.includes(`${REQ_DIR_REL}/${DAY2}.json`) && emitRuns.A.stampAddr === emitRuns.A.derived && emitRuns.A.stateAddr !== emitRuns.A.derived);
  t("emit (changed=false): a rename alone still rewrites the tracked state — -2 in the state, self-consistent address, STATE in wrote — while the stamp keeps the derived address", emitRuns.ok && emitRuns.B.changed === false && emitRuns.B.stateQueueId === DAY2 && emitRuns.B.stateAddrOk && emitRuns.B.wrote.includes(STATE_REL) && emitRuns.B.wrote.includes(`${REQ_DIR_REL}/${DAY2}.json`) && emitRuns.B.stampAddr === emitRuns.B.derived);
  t("emit (next tick): after a rename the re-derived day id reads unchanged — no state write, no third id, the -2 request stays the queued one", emitRuns.ok && emitRuns.C.changed === false && !emitRuns.C.wrote.includes(STATE_REL) && emitRuns.C.stateQueueId === DAY2 && emitRuns.C.stateAddrOk && !emitRuns.C.requests.some((f) => /-3\.json$/.test(f)) && emitRuns.C.requests.includes(`${DAY2}.json`));
  t("emit: a refusal leaves only the original local request outstanding", emitRuns.ok && emitRuns.D.requests.length === 1 && !emitRuns.D.requests.includes(`${DAY2}.json`));
  t("emit: a partial local result leaves only the original request outstanding", emitRuns.ok && emitRuns.E.requests.length === 1 && !emitRuns.E.requests.includes(`${DAY2}.json`));
  t("emit: the exact remote ref stays outstanding with a mismatched result, even with a shadowing local tag",
    emitRuns.ok && emitRuns.F.requests.length === 0 && emitRuns.F.queuedAs === "origin/SignalGrid_Alpha (objective-loop-evidence-fresh-2026-11-15.json)");
  t("emit: an executed local failure settles the same request on a ref", emitRuns.ok && emitRuns.G.requests.includes(`${DAY2}.json`));
  t("emit: a local result cannot settle a ref request for different operations", emitRuns.ok && emitRuns.H.requests.length === 1);
  t("emit: a matching executed failure on the exact ref permits a distinct request", emitRuns.ok && emitRuns.I.requests.includes(`${DAY2}.json`));
  // floor
  t("self-test floor: at least 40 assertions ran", checks.length >= 40);

  const failed = checks.filter(([, ok]) => !ok);
  for (const [name, ok] of checks) console.log(`  ${ok ? "ok" : "FAIL"} — self-test: ${name}`);
  console.log(`\nobjective-loop self-test ${failed.length === 0 ? "passed" : "FAILED"} (${checks.length - failed.length}/${checks.length})`);
  return failed.length === 0 ? 0 : 1;
}

function main() {
  const argv = process.argv.slice(2);
  const workIndex = argv.indexOf("--work-root");
  if (workIndex !== -1) {
    try {
      if (argv.lastIndexOf("--work-root") !== workIndex || !argv[workIndex + 1] || argv[workIndex + 1].startsWith("--")) throw Error("--work-root needs one linked directory");
      ROOT = runtimeContext(SOURCE_ROOT, argv[workIndex + 1]).workRoot;
    } catch (error) { console.error(`objective-loop: REFUSED: ${error.message}`); return process.exit(2); }
  }
  if (argv.includes("--self-test")) return process.exit(selfTest());
  if (argv.includes("--check")) return process.exit(runCheck());
  const write = argv.includes("--write");
  const deliver = argv.includes("--deliver");
  if (!write && !argv.includes("--json")) {
    console.log("usage: node scripts/objective-loop.mjs --json | --write [--deliver] | --check | --self-test");
    return process.exit(2);
  }
  const c = collect();
  const state = derive(c);
  if (argv.includes("--json") && !write) { console.log(JSON.stringify(state, null, 2)); return process.exit(state.verdict === "broken" ? 1 : 0); }
  const { lines } = emit(state, { write, deliver });
  for (const l of lines) console.log(l);
  if (state.verdict === "broken") for (const r of state.brokenReasons) console.log(`  broken: ${r}`);
  process.exit(state.verdict === "broken" ? 1 : 0);
}

if (isMainModule(process.argv[1], import.meta.url)) main();
