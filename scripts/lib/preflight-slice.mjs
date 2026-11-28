// preflight-slice.mjs — the pure half of running preflight as N slices on N machines.
//
// WHY. One hosted macOS runner needs about 41 minutes for the whole registry and the PR Mac
// check's work bound is 40 (run 43163039070 and run 43211433896 both ended at the deadline with
// no gate failed). The registry is not cut down and the bound is not raised: the SAME ordered
// STEPS list is run once, split across slices, and one aggregate judges the union.
//
// WHAT IS HERE. No process, clock, filesystem or network: only the plan, who owns which step,
// what a slice must run first, the record a slice hands over, and the judgement of a set of
// records. scripts/preflight.mjs does the running; scripts/mac/build-tick-stages.mjs --self-test
// holds the regressions.
//
// FAIL-CLOSED. A step field this file does not know, a value it cannot bind into the hash, a
// record it cannot read, a slice that is absent, a step nobody ran, a step two slices ran, a
// step recorded out of order or under another role: each is a refusal, never a pass.
import { createHash } from "node:crypto";

export const RECORD_VERSION = 1;
/** Every field a STEPS entry may carry. An unknown field is refused, not silently left out of
 *  the hash: a field that changes what runs or how it is judged must change the plan. */
const STEP_FIELDS = new Set(["name", "cmd", "env", "heavy", "needsNativeBuild", "selfSkipsWithout", "surface", "prerequisiteForLater", "freeE2ePorts", "inconclusiveExit"]);
/** A non-pass is accepted only where the STEP'S OWN DECLARATION allows it, exactly as plain
 *  preflight can only produce it there (scripts/lib/preflight-verdict.mjs and the runner's two
 *  skips). A record cannot talk an ordinary gate into "unavailable" or "self-skipped".
 *    ok          — any step;
 *    reported / unverified — only a step that declares a `surface`;
 *    skipped-db  — only a step that declares `selfSkipsWithout`;
 *    unavailable — only a step that declares `needsNativeBuild`;
 *    skipped     — never: it exists only under --quick, and a slice refuses --quick. */
export function statusAllowed(status, step) {
  if (status === "ok") return true;
  if (status === "reported" || status === "unverified") return step.surface !== null;
  if (status === "skipped-db") return step.selfSkipsWithout !== null;
  if (status === "unavailable") return step.needsNativeBuild === true;
  // INCONCLUSIVE (owner ruling 2026-11-23, PR #2604): a step that declares an `inconclusiveExit` code
  // may end with exactly that code; it is never a pass, and the aggregate says NOT PASSED for it.
  if (status === "inconclusive") return Number.isInteger(step.inconclusiveExit);
  return false;
}

const refuse = (message) => { throw new Error(`preflight-slice: ${message}`); };

/** `--slice k/n` → { index: k, count: n }. 2..8 slices; k in 1..n. */
export function parseSlice(text) {
  const m = /^([1-9])\/([2-8])$/.exec(String(text ?? ""));
  if (!m || Number(m[1]) > Number(m[2])) refuse(`--slice wants k/n with 2 <= n <= 8 and 1 <= k <= n, got ${JSON.stringify(text)}`);
  return { index: Number(m[1]), count: Number(m[2]) };
}

/** The complete, ordered, checkout-independent plan: every field of every step. `repo` is the
 *  absolute checkout path; where a step's env embeds it, the plan says "<repo>" so two checkouts
 *  of one commit agree. */
export function planOf(steps, repo) {
  if (!Array.isArray(steps) || steps.length === 0) refuse("the step registry is empty");
  if (typeof repo !== "string" || repo.length < 2) refuse("the checkout path is not known");
  const text = (value, where) => {
    if (typeof value !== "string") refuse(`${where} is not a string`);
    return value.split(repo).join("<repo>");
  };
  const seen = new Set();
  return steps.map((step, index) => {
    if (!step || typeof step !== "object") refuse(`step ${index} is not an object`);
    for (const key of Object.keys(step)) if (!STEP_FIELDS.has(key)) refuse(`step ${index} carries a field this plan does not bind: ${key}`);
    const name = text(step.name, `step ${index} name`);
    if (seen.has(name)) refuse(`two steps are named ${JSON.stringify(name)}`);
    seen.add(name);
    if (!Array.isArray(step.cmd) || step.cmd.length === 0) refuse(`step ${index} has no argv`);
    const flag = (key) => {
      if (step[key] !== undefined && typeof step[key] !== "boolean") refuse(`step ${index} ${key} is not a boolean`);
      return step[key] === true;
    };
    let surface = null;
    if (step.surface !== undefined) {
      if (!(step.surface instanceof RegExp)) refuse(`step ${index} surface is not a RegExp`);
      surface = { source: step.surface.source, flags: step.surface.flags };
    }
    const env = {};
    if (step.env !== undefined) {
      if (!step.env || typeof step.env !== "object" || Array.isArray(step.env)) refuse(`step ${index} env is not an object`);
      for (const key of Object.keys(step.env).sort()) env[key] = text(step.env[key], `step ${index} env.${key}`);
    }
    return {
      index, name, cmd: step.cmd.map((part, i) => text(part, `step ${index} argv[${i}]`)), env,
      heavy: flag("heavy"), needsNativeBuild: flag("needsNativeBuild"), prerequisiteForLater: flag("prerequisiteForLater"), freeE2ePorts: flag("freeE2ePorts"),
      selfSkipsWithout: step.selfSkipsWithout === undefined ? null : text(step.selfSkipsWithout, `step ${index} selfSkipsWithout`),
      surface,
      ...(step.inconclusiveExit === undefined ? {} : { inconclusiveExit: inconclusiveCode(step.inconclusiveExit, index) }),
    };
  });
}

/** An `inconclusiveExit` is a single non-zero code other than 1 (1 is FAILED); anything else is refused. */
function inconclusiveCode(value, index) {
  if (!Number.isInteger(value) || value <= 1 || value > 125) refuse(`step ${index} inconclusiveExit must be an integer 2..125`);
  return value;
}

export const planHash = (plan) => createHash("sha256").update(JSON.stringify(plan)).digest("hex");

/** Contiguous, equal-count ownership: no boundary is kept by hand. 1-based slice number. */
export function ownerOf(index, total, count) {
  if (!Number.isInteger(index) || index < 0 || index >= total) refuse(`step index ${index} is outside 0..${total - 1}`);
  return Math.floor((index * count) / total) + 1;
}

/** What slice `slice.index` does with step `index`:
 *    "owned"   — it is this slice's step: run, judged and counted once;
 *    "prelude" — an earlier slice owns it, but it is declared a prerequisite for later steps
 *                and this slice owns a later one: run first, never counted as this slice's pass;
 *    "other"   — not this slice's business. */
export function roleOf(index, plan, slice) {
  const owner = ownerOf(index, plan.length, slice.count);
  if (owner === slice.index) return "owned";
  return owner < slice.index && plan[index].prerequisiteForLater ? "prelude" : "other";
}

/** The exact (index, role) sequence a complete slice record must carry, in registry order. */
export function expectedSequence(plan, slice) {
  const out = [];
  for (let index = 0; index < plan.length; index += 1) {
    const role = roleOf(index, plan, slice);
    if (role !== "other") out.push([index, role]);
  }
  return out;
}

/** What a slice hands the aggregate. `steps` is [[index, role, status, exit, seconds], …] in REGISTRY order
 *  (`seconds` = wall seconds of that step, a finite number >= 0 rounded to 0.1; REPORTED for time-balancing,
 *  never judged — but a present, malformed value is a problem, and a row without it is still a v1 row):
 *  the runner sorts the rows by index before writing, so a record says what ran and how it
 *  ended, not the order it ran in (the one loop walks the list in order). */
export function sliceRecord({ slice, checkout, prHead, attempt, plan, steps, remeasures }) {
  if (remeasures !== undefined) {
    const problem = remeasureRefusal(remeasures, plan, steps);
    if (problem) refuse(problem);
  }
  // Absence is legacy/unrecorded history, not evidence of a first-attempt pass.
  return { v: RECORD_VERSION, slice: slice.index, count: slice.count, checkout, prHead, attempt: attempt ?? null, plan: planHash(plan), total: plan.length, steps,
    ...(remeasures === undefined ? {} : { remeasures }) };
}

/** Two actual terminal observations of one owned, declared step. The enclosing
 * record binds these to its unchanged checkout, PR head, plan and run attempt. */
function remeasureRefusal(entries, plan, steps) {
  if (!Array.isArray(entries)) return "re-measure history is not an array";
  const seen = new Set();
  const keys = (value, expected) => value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).sort().join() === expected;
  for (const entry of entries) {
    if (!keys(entry, "attempts,index") || !Number.isInteger(entry.index) || entry.index < 0 || entry.index >= plan.length || seen.has(entry.index)) return "re-measure history has an invalid or duplicate step";
    seen.add(entry.index);
    const step = plan[entry.index], row = Array.isArray(steps) && steps.find((r) => Array.isArray(r) && r[0] === entry.index && r[1] === "owned");
    if (!row || (row.length !== 4 && row.length !== 5) || !Number.isInteger(step.inconclusiveExit)) return "re-measure history names an unowned or undeclared step";
    if (!Array.isArray(entry.attempts) || entry.attempts.length !== 2) return "re-measure history must retain exactly two attempts";
    for (const a of entry.attempts) {
      if (!keys(a, "error,exit,line,signal") || !(a.exit === null || (Number.isInteger(a.exit) && a.exit >= 0 && a.exit <= 255)) ||
          !(a.signal === null || (typeof a.signal === "string" && /^SIG[A-Z0-9]{1,24}$/.test(a.signal))) ||
          !(a.error === null || (typeof a.error === "string" && /^[A-Z0-9_]{1,64}$/.test(a.error))) ||
          typeof a.line !== "string" || a.line.length < 1 || a.line.length > 4096 || /[\r\n]/.test(a.line)) return "re-measure history has a malformed terminal or marker excerpt";
    }
    const [first, second] = entry.attempts;
    if (first.exit !== step.inconclusiveExit || first.signal !== null || first.error !== null) return "re-measure history did not start with the declared inconclusive exit";
    const known = second.exit !== null && second.signal === null && second.error === null;
    const expectedExit = second.exit ?? 1;
    const statuses = known && second.exit === step.inconclusiveExit ? ["inconclusive"] : known && second.exit === 0 ? ["ok", "reported", "unverified", "failed"] : ["failed"];
    if (row[3] !== expectedExit || !statuses.includes(row[2])) return "re-measure history contradicts the final step outcome";
  }
  // A stopped run can retain an initial inconclusive row without reaching the
  // post-run phase. A complete new record must retain its second observation.
  if (Array.isArray(steps) && !steps.some((r) => Array.isArray(r) && r[2] === "failed") &&
      steps.some((r) => Array.isArray(r) && r[1] === "owned" && r[2] === "inconclusive" && !seen.has(r[0]))) return "missing re-measure history for a final inconclusive step";
  return null;
}

/** "<run id>.<attempt>" -> { run, attemptNo }, or null where there is no CI (a local run). */
export function attemptOf(value) {
  if (value === null || value === undefined) return null;
  const m = /^(\d+)\.(\d+)$/.exec(String(value));
  return m ? { run: m[1], attemptNo: Number(m[2]) } : { run: null, attemptNo: NaN };
}

/** A record may be combined with this attempt only when both name the same run and the record's
 *  attempt is not later than this one; with no CI on either side (null, null) there is nothing to combine. */
export function sameRunNotLater(theirs, mine) {
  if (theirs === null || mine === null) return theirs === mine;
  if (theirs.run === null || mine.run === null) return false;
  return theirs.run === mine.run && theirs.attemptNo <= mine.attemptNo;
}

const SHA = /^[0-9a-f]{40}$/;

/** Judge a set of slice records against THIS checkout's plan. Returns { ok, problems, counts }.
 *  `records` is what was found (any shape: it is checked); `jobResult` is the CI result of the
 *  slice jobs ("success" is the only acceptable one; pass null where there is no CI). */
export function aggregate({ records, plan, count, checkout, prHead, attempt, jobResult = "success" }) {
  const problems = [];
  const hash = planHash(plan);
  if (jobResult !== null && jobResult !== "success") problems.push(`the slice jobs ended ${JSON.stringify(jobResult)}, not "success" — a failed, cancelled or skipped slice is not a pass`);
  if (!Number.isInteger(count) || count < 2 || count > 8) problems.push(`slice count ${JSON.stringify(count)} is not 2..8`);
  if (!SHA.test(checkout ?? "")) problems.push("this checkout's commit is not known");
  if (!Array.isArray(records)) return { ok: false, problems: [...problems, "no slice records were read"], counts: {} };
  const bySlice = new Map();
  for (const record of records) {
    if (!record || typeof record !== "object" || record.v !== RECORD_VERSION) { problems.push(`a record is not a version-${RECORD_VERSION} slice record`); continue; }
    if (!Number.isInteger(record.slice) || record.slice < 1 || record.slice > count || record.count !== count) { problems.push(`a record names slice ${JSON.stringify(record.slice)} of ${JSON.stringify(record.count)}, not one of ${count}`); continue; }
    // One workflow RUN, any of its attempts up to this one. A partial re-run ("Re-run failed jobs")
    // leaves the slices that passed with their earlier attempt's record, and that record IS their
    // result: the same run is one head commit, and the plan, checkout and PR head are still checked
    // below. A record from another run, from a LATER attempt, or with no attempt in CI is refused.
    const theirs = attemptOf(record.attempt), mine = attemptOf(attempt);
    if (!sameRunNotLater(theirs, mine)) { problems.push(`slice ${record.slice} belongs to run attempt ${JSON.stringify(record.attempt ?? null)}, which is not this run (${JSON.stringify(attempt ?? null)}) or an earlier attempt of it — records of different runs are never combined`); continue; }
    const no = theirs === null ? 0 : theirs.attemptNo; // no CI on either side: one attempt, numbered 0
    const held = bySlice.get(record.slice);
    if (held && held.attemptNo === no) { problems.push(`slice ${record.slice} was recorded twice`); continue; }
    // The latest attempt's record per slice is the one judged: a slice re-run after a failure is judged on the re-run.
    if (!held || no > held.attemptNo) bySlice.set(record.slice, { ...record, attemptNo: no });
  }
  const ran = new Map(); // index -> owning slice that recorded it
  const counts = {};
  const remeasures = [], historyUnrecorded = [];
  const timings = { perSlice: [], slowest: [] }; // reported only, never judged
  const timed = [];
  for (let k = 1; k <= count; k += 1) {
    const record = bySlice.get(k);
    if (!record) { problems.push(`slice ${k}/${count} left no record — missing, cancelled or skipped`); continue; }
    if (record.plan !== hash || record.total !== plan.length) { problems.push(`slice ${k} ran another plan (${String(record.plan).slice(0, 12)}…, ${record.total} steps) than this checkout's (${hash.slice(0, 12)}…, ${plan.length} steps)`); continue; }
    if (record.checkout !== checkout) { problems.push(`slice ${k} ran checkout ${String(record.checkout).slice(0, 12)}, not ${String(checkout).slice(0, 12)}`); continue; }
    if ((record.prHead ?? null) !== (prHead ?? null)) { problems.push(`slice ${k} names PR head ${String(record.prHead).slice(0, 12)}, not ${String(prHead).slice(0, 12)}`); continue; }
    if (record.remeasures === undefined) historyUnrecorded.push(k);
    else {
      const problem = remeasureRefusal(record.remeasures, plan, record.steps);
      if (problem) { problems.push(`slice ${k}: ${problem}`); continue; }
      remeasures.push(...record.remeasures.map((r) => ({ index: r.index, slice: k, attempts: r.attempts })));
    }
    const expected = expectedSequence(plan, { index: k, count });
    const steps = Array.isArray(record.steps) ? record.steps : [];
    for (let i = 0; i < Math.max(expected.length, steps.length); i += 1) {
      const want = expected[i], got = steps[i];
      if (!want) { problems.push(`slice ${k} recorded a step it does not own: ${JSON.stringify(got)}`); break; }
      const label = `slice ${k} step ${want[0]} (${plan[want[0]].name})`;
      if (!Array.isArray(got) || (got.length !== 4 && got.length !== 5)) { problems.push(`${label} was not run — the slice stopped or its record is partial`); break; }
      const [index, role, status, exit, seconds] = got;
      if (index !== want[0] || role !== want[1]) { problems.push(`${label} is missing or out of order: the record has ${JSON.stringify([index, role])} there`); break; }
      if (got.length === 5) {
        if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) { problems.push(`${label} carries a malformed duration ${JSON.stringify(seconds)} — seconds must be a finite number >= 0`); break; }
        timings.perSlice[k - 1] = (timings.perSlice[k - 1] ?? 0) + seconds;
        timed.push({ seconds, name: plan[index].name, slice: k, role });
      }
      if (role === "prelude") {
        if (status !== "ok" || exit !== 0) { problems.push(`${label} is a prerequisite that did not pass (${status}, exit ${exit}) — what it sets up for this slice is absent`); break; }
        continue;
      }
      if (ran.has(index)) { problems.push(`${label} was also run by slice ${ran.get(index)}`); break; }
      ran.set(index, k);
      if (status === "failed") { problems.push(`${label} FAILED (exit ${exit})`); break; }
      if (!["ok", "reported", "unverified", "skipped-db", "unavailable", "skipped", "inconclusive"].includes(status)) { problems.push(`${label} has an unknown status ${JSON.stringify(status)} (exit ${exit})`); break; }
      if (!statusAllowed(status, plan[index])) { problems.push(`${label} is recorded ${status}, which this step does not declare it can be — an ordinary gate is run and passes, or the slice fails`); break; }
      if (status === "inconclusive" ? exit !== plan[index].inconclusiveExit : exit !== 0) { problems.push(`${label} is recorded ${status} with exit ${exit}`); break; }
      counts[status] = (counts[status] ?? 0) + 1;
    }
  }
  for (let k = 0; k < count; k += 1) timings.perSlice[k] = timings.perSlice[k] ?? 0;
  timings.slowest = timed.sort((a, b) => b.seconds - a.seconds || a.slice - b.slice || a.name.localeCompare(b.name)).slice(0, 10);
  for (let index = 0; index < plan.length; index += 1) {
    if (!ran.has(index) && problems.length === 0) problems.push(`step ${index} (${plan[index].name}) was run by no slice`);
  }
  return { ok: problems.length === 0, problems, counts, timings, ran: ran.size, total: plan.length, hash, remeasures, historyUnrecorded };
}
