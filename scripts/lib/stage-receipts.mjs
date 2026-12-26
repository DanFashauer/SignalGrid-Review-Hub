// Stage receipts: which steps of one workstream are proven, for one exact revision.
// Pure functions only; the file handling is in scripts/stage-receipts.mjs. Fail-closed: a receipt that is
// missing, unreadable, out of order, for another revision or from the wrong kind of run never passes a stage.
// The idea of explicit stage gates bound to a revision comes from awslabs/aidlc-workflows (MIT-0); no code
// was copied. How to use it: docs/agent/STAGE_RECEIPTS.md.

// `source` is the only kind of run that can prove the stage. A fixture proves code, never a live step.
export const PROFILES = {
  "session-bridge": [
    { stage: "transfer", source: "live" },
    { stage: "checksum", source: "live" },
    { stage: "skill-load", source: "live" },
    { stage: "reconnect-code", source: "fixture" },
    { stage: "approval", source: "owner" },
    { stage: "live-reconnect", source: "live", exactlyOnce: true },
  ],
  "brain-build": [
    { stage: "built", source: "live" },
    { stage: "published", source: "live" },
    { stage: "reviewed", source: "live" },
    { stage: "merged", source: "live" },
    { stage: "closed", source: "live" },
  ],
};
export const RESULTS = ["pass", "fail", "unknown"];
export const SOURCES = ["live", "fixture", "owner"];
export const REVISION = /^([0-9a-f]{40}|[0-9a-f]{64})$/;

const text = (v) => typeof v === "string" && v.trim() !== "" && !/[\r\n]/.test(v);
const count = (v) => Number.isInteger(v) && v >= 0;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** The reason one log entry is unusable, or null. */
export function entryProblem(e, profile) {
  if (e === null || typeof e !== "object" || Array.isArray(e)) return "not an object";
  if (!text(e.at) || Number.isNaN(Date.parse(e.at))) return "no valid time";
  if (typeof e.revision !== "string" || !REVISION.test(e.revision)) return "revision is not a full commit or SHA-256";
  if (e.type === "open") {
    if (!text(e.workstream)) return "no workstream";
    return own(PROFILES, e.profile) ? null : "unknown profile";
  }
  if (e.type !== "receipt") return "unknown entry type";
  const def = PROFILES[profile]?.find((s) => s.stage === e.stage);
  if (!def) return "unknown stage";
  if (!RESULTS.includes(e.result)) return "unknown result";
  if (!SOURCES.includes(e.source)) return "unknown source";
  if (!text(e.id) || !text(e.by)) return "no receipt id or no recorder";
  if ([e.terminal, e.duplicates].some((v) => v !== undefined && !count(v))) return "a count that is given must be a whole number";
  if (def.exactlyOnce && e.source === "live" && e.result !== "unknown" && !(count(e.terminal) && count(e.duplicates))) {
    return "a live run of this stage needs its terminal and duplicate counts";
  }
  return null;
}

function judge(def, receipts, from) {
  const right = receipts.filter((r) => r.source === def.source);
  if (def.exactlyOnce) {
    // Doing it twice cannot be undone by a later clean run on the same revision.
    if (right.some((r) => r.duplicates > 0 || r.terminal > 1)) return { state: "failed", why: "ran more than once" };
    // A failed run that ended is a terminal receipt too.
    if (new Set(right.filter((r) => r.terminal > 0).map((r) => r.id)).size > 1) return { state: "failed", why: "more than one terminal receipt" };
    // One run has one answer: only an uncertain one may be filled in later under the same id.
    const answers = new Map();
    for (const r of right.filter((x) => x.result !== "unknown")) {
      if ((answers.get(r.id) ?? r.result) !== r.result) return { state: "failed", why: `receipt ${r.id} was recorded with two different results` };
      answers.set(r.id, r.result);
    }
  }
  const last = right.at(-1);
  if (!last) return { state: "pending", why: receipts.length ? `only a ${def.source} run can prove this; a ${receipts.at(-1).source} receipt does not` : "no receipt" };
  if (last.result === "fail") return { state: "failed", why: `receipt ${last.id}` };
  // Where a step may happen only once, an uncertain attempt must be settled by its own id, not by a second try.
  const open = def.exactlyOnce && right.find((r, i) => r.result === "unknown" && !right.slice(i + 1).some((l) => l.id === r.id && l.result !== "unknown"));
  if (open) return { state: "pending", why: `outcome of ${open.id} is uncertain: find out before trying again` };
  if (last.result === "unknown") return { state: "pending", why: `outcome of ${last.id} is uncertain: find out before trying again` };
  if (def.exactlyOnce && last.terminal !== 1) return { state: "pending", why: "no terminal receipt yet" };
  if (last.position < from) return { state: "pending", why: "recorded before the step ahead of it passed" };
  return { state: "passed", why: `receipt ${last.id}`, position: last.position };
}

/**
 * The state of a workstream from its append-only log.
 * Returns { ok:false, problems } when any entry is unusable; nothing is judged from a damaged log.
 */
export function evaluate(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return { ok: false, problems: ["empty log"] };
  const problems = [];
  let open = null;
  let openAt = -1;
  const opened = new Set();
  entries.forEach((e, i) => {
    const why = entryProblem(e, open?.profile);
    if (why) problems.push(`entry ${i + 1}: ${why}`);
    else if (e.type === "open") {
      if (open && (open.workstream !== e.workstream || open.profile !== e.profile)) problems.push(`entry ${i + 1}: a log holds one workstream and one profile`);
      else if (opened.has(e.revision)) problems.push(`entry ${i + 1}: this revision was opened before, and its receipts still count`);
      else [open, openAt] = [e, i];
      opened.add(e.revision);
    } else if (e.revision !== open.revision) problems.push(`entry ${i + 1}: receipt is for another revision`);
  });
  if (problems.length) return { ok: false, problems };

  // Only receipts after the newest open entry count: a new revision starts from the first stage.
  const live = entries.map((e, position) => ({ ...e, position })).slice(openAt + 1);
  let from = 0;
  let blocked = false;
  const stages = PROFILES[open.profile].map((def) => {
    const v = judge(def, live.filter((r) => r.stage === def.stage), from);
    if (blocked && v.state === "passed") return { stage: def.stage, state: "pending", why: "an earlier step is not proven" };
    if (v.state === "passed") from = v.position;
    else blocked = true;
    return { stage: def.stage, state: v.state, why: v.why };
  });
  const next = stages.find((s) => s.state !== "passed") ?? null;
  const state = stages.some((s) => s.state === "failed") ? "failed" : next ? "pending" : "passed";
  return { ok: true, workstream: open.workstream, profile: open.profile, revision: open.revision, state, next: next?.stage ?? null, stages };
}
