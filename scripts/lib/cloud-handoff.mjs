// cloud-handoff.mjs — the structured handoff that lets the Mac brain pass a task to a cloud build lane (#2735).
//
// POLICY (issue #2735, DR-067). Work reaches a cloud build only on a POSITIVE, structured handoff, never on a
// label and never on free text. This module is the pure half: the record's exact schema, its validator, and the
// formatters for the claim-comment mirror and the cloud -> mac result message. It reads no clock, no randomness,
// no file, no git: everything it needs (the issue's current task revision, "is this commit on mainline") is
// INJECTED by the caller, and an injected answer that is not exactly the expected shape refuses.
//
// WHAT #2670 GOT WRONG, and what this must not repeat: "no stop found in free text" was treated as permission.
// Here nothing is interpreted. A record is a closed set of typed fields; an unknown, extra, missing, mistyped or
// unreadable field REFUSES. There is no "ok to build" phrase, no label and no comment that can make a lead
// claimable: absence of a refusal is never an offer, only an exact positive match is.
//
// Salvaged from #2670: UNSAFE_CLASS / escapeControls (control, format, line/paragraph-separator, default-ignorable,
// variation-selector and tag code points are refused in any input and escaped in any output).
import { createHash } from "node:crypto";

export const SCHEMA_VERSION = 1;
/** A handoff text larger than this is refused unread. */
export const MAX_HANDOFF_BYTES = 16 * 1024;
/** The closed vocabulary for why the brain handed the task up. Nothing outside it is a reason. */
export const REASONS = Object.freeze(["not-local-publishable", "source-over-limit", "third-attempt", "no-capacity"]);
/** The closed vocabulary for why a cloud worker released a claim. */
export const RELEASE_REASONS = Object.freeze(["build-failed", "gate-failed", "scope-not-buildable", "base-moved", "superseded"]);

export const UNSAFE_CLASS = "[\\p{C}\\p{Zl}\\p{Zp}\\p{Default_Ignorable_Code_Point}\\p{Variation_Selector}\\u{E0000}-\\u{E007F}]";
const UNSAFE = new RegExp(UNSAFE_CLASS, "gu");
const UNSAFE_TEST = new RegExp(UNSAFE_CLASS, "u");
export const escapeControls = (s) => String(s).replace(UNSAFE, (c) => `\\u{${c.codePointAt(0).toString(16)}}`);

const HEX40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const TASK_ID = /^issue:([1-9][0-9]{0,8})$/;
const SESSION = /^https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]{1,64}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

const TOP_KEYS = ["schemaVersion", "handoffId", "binding", "reason", "originalAttempt"];
const BINDING_KEYS = ["repository", "taskId", "taskSha256", "startingCommit", "routeSha256"];
const ATTEMPT_KEYS = ["disposition", "privacyReject", "retryForbidden", "readbackOnly"];

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const isPlain = (v) => v !== null && typeof v === "object" && !Array.isArray(v)
  && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

/** A plain object's own data fields, read once; an accessor or a symbol key is not data. null when it is not a plain data object. */
function ownData(v) {
  if (!isPlain(v) || Object.getOwnPropertySymbols(v).length > 0) return null;
  const out = Object.create(null);
  for (const k of Object.getOwnPropertyNames(v)) {
    const d = Object.getOwnPropertyDescriptor(v, k);
    if (!d || !Object.hasOwn(d, "value") || d.enumerable !== true) return null;
    out[k] = d.value;
  }
  return out;
}

/** True when any string (key or value) anywhere in the value carries an unsafe code point; unreadable structure counts as unsafe. */
function hasUnsafe(v, depth = 0) {
  if (depth > 4) return true;
  if (typeof v === "string") return UNSAFE_TEST.test(v);
  if (v === null || v === undefined || typeof v === "number" || typeof v === "boolean") return false;
  const d = ownData(v);
  if (d === null) return true;
  return Object.keys(d).some((k) => UNSAFE_TEST.test(k) || hasUnsafe(d[k], depth + 1));
}

const same = (a, b) => a.length === b.length && a.every((k) => b.includes(k));

/** The deterministic id: a digest of every field except the id itself, in a fixed key order. */
export function handoffIdOf({ binding, reason, originalAttempt }) {
  return sha256(JSON.stringify({
    schemaVersion: SCHEMA_VERSION,
    binding: Object.fromEntries(BINDING_KEYS.map((k) => [k, binding[k]])),
    reason,
    originalAttempt: Object.fromEntries(ATTEMPT_KEYS.map((k) => [k, originalAttempt[k]])),
  }));
}

/**
 * The digest of an issue's task revision: title and body at the moment the handoff is for. A handoff whose
 * taskSha256 differs from the issue's CURRENT revision is stale and refuses. Returns null when the issue does not
 * carry a readable title (an unreadable revision is never "matches").
 */
export function issueTaskSha256(issue) {
  if (!issue || typeof issue !== "object" || !Number.isSafeInteger(issue.number) || typeof issue.title !== "string") return null;
  if (issue.body !== null && issue.body !== undefined && typeof issue.body !== "string") return null;
  return sha256(JSON.stringify({ number: issue.number, title: issue.title, body: issue.body ?? "" }));
}

/**
 * buildHandoff({ repository, taskId, taskSha256, startingCommit, routeSha256, reason, attempt })
 * -> the record. `attempt` is the ORIGINAL ATTEMPT RECORD ({ disposition, privacyReject, retryForbidden,
 * readbackOnly }) and is read from the caller, never assumed: a privacy-reject, retry-forbidden or readback-only
 * attempt builds a record that validateHandoff refuses. The builder does not validate; there is one place that decides.
 */
export function buildHandoff({ repository, taskId, taskSha256, startingCommit, routeSha256, reason, attempt } = {}) {
  const binding = { repository, taskId, taskSha256, startingCommit, routeSha256 };
  const a = attempt && typeof attempt === "object" ? attempt : {};
  const originalAttempt = { disposition: a.disposition, privacyReject: a.privacyReject, retryForbidden: a.retryForbidden, readbackOnly: a.readbackOnly };
  return { schemaVersion: SCHEMA_VERSION, handoffId: handoffIdOf({ binding, reason, originalAttempt }), binding, reason, originalAttempt };
}

/** The ONE text form of a record (compact, fixed key order). */
export const handoffText = (record) => JSON.stringify(record);

/**
 * Parse a handoff text strictly: bounded size, valid JSON, and EXACTLY the compact text JSON.stringify would write
 * for what was parsed. A duplicate key (last-wins in JSON.parse), stray whitespace or a re-ordered key does not
 * round-trip and refuses. Returns the parsed value or null.
 */
export function parseHandoffText(text) {
  if (typeof text !== "string" || text.length === 0 || Buffer.byteLength(text, "utf8") > MAX_HANDOFF_BYTES) return null;
  let v;
  try { v = JSON.parse(text); } catch { return null; }
  return JSON.stringify(v) === text ? v : null;
}

/** The lane-message subject the producer sends, and the only subject shape the consumer reads. */
export const handoffSubject = (record) => `cloud-handoff ${record.binding.taskId} rev-${String(record.handoffId).slice(0, 8)}`;

const refuse = (token) => ({ ok: false, token });

/**
 * validateHandoff(record, { repository, issue: { number, taskSha256 }, mainlineHas })
 *   -> { ok: true, handoff } | { ok: false, token }
 * `token` is always one of a fixed set (no record text is ever echoed). Pure: `mainlineHas(sha)` must return the
 * boolean true for an ancestor of mainline; false is a refusal, and anything else (undefined, a throw, a
 * truthy non-boolean) is "unverifiable", also a refusal.
 */
export function validateHandoff(record, ctx = {}) {
  try { return validateInner(record, ctx); } catch { return refuse("unreadable-structure"); }
}

function validateInner(record, ctx) {
  const top = ownData(record);
  if (top === null) return refuse("not-a-record");
  if (hasUnsafe(record)) return refuse("control-characters");
  const topKeys = Object.keys(top);
  if (topKeys.some((k) => !TOP_KEYS.includes(k))) return refuse("extra-field");
  if (!same(topKeys, TOP_KEYS)) return refuse("missing-field");
  if (top.schemaVersion !== SCHEMA_VERSION) return refuse("bad-schema-version");
  const binding = ownData(top.binding);
  if (binding === null) return refuse("bad-binding");
  const bKeys = Object.keys(binding);
  if (bKeys.some((k) => !BINDING_KEYS.includes(k))) return refuse("extra-field");
  if (!same(bKeys, BINDING_KEYS)) return refuse("missing-field");
  const attempt = ownData(top.originalAttempt);
  if (attempt === null) return refuse("bad-attempt");
  const aKeys = Object.keys(attempt);
  if (aKeys.some((k) => !ATTEMPT_KEYS.includes(k))) return refuse("extra-field");
  if (!same(aKeys, ATTEMPT_KEYS)) return refuse("missing-field");

  if (typeof binding.repository !== "string" || !REPO.test(binding.repository)) return refuse("bad-repository");
  const taskMatch = typeof binding.taskId === "string" ? TASK_ID.exec(binding.taskId) : null;
  if (!taskMatch) return refuse("bad-task-id");
  if (typeof binding.taskSha256 !== "string" || !HEX64.test(binding.taskSha256)) return refuse("bad-task-sha256");
  if (typeof binding.startingCommit !== "string" || !HEX40.test(binding.startingCommit)) return refuse("bad-starting-commit");
  if (typeof binding.routeSha256 !== "string" || !HEX64.test(binding.routeSha256)) return refuse("bad-route-sha256");
  if (typeof top.handoffId !== "string" || !HEX64.test(top.handoffId)) return refuse("bad-handoff-id");
  if (typeof top.reason !== "string" || !REASONS.includes(top.reason)) return refuse("bad-reason");

  if (typeof attempt.disposition !== "string") return refuse("bad-attempt");
  for (const k of ["privacyReject", "retryForbidden", "readbackOnly"]) if (typeof attempt[k] !== "boolean") return refuse("bad-attempt");
  if (attempt.privacyReject) return refuse("attempt-privacy-reject");
  if (attempt.retryForbidden) return refuse("attempt-retry-forbidden");
  if (attempt.readbackOnly) return refuse("attempt-readback-only");
  if (attempt.disposition !== "released") return refuse("attempt-not-released");

  if (top.handoffId !== handoffIdOf({ binding, reason: top.reason, originalAttempt: attempt })) return refuse("handoff-id-mismatch");

  const issue = ctx?.issue;
  if (typeof ctx?.repository !== "string" || binding.repository !== ctx.repository) return refuse("repository-mismatch");
  if (!issue || !Number.isSafeInteger(issue.number) || `issue:${issue.number}` !== binding.taskId) return refuse("issue-mismatch");
  if (typeof issue.taskSha256 !== "string" || !HEX64.test(issue.taskSha256) || issue.taskSha256 !== binding.taskSha256) return refuse("task-revision-mismatch");

  let onMainline;
  try { onMainline = typeof ctx.mainlineHas === "function" ? ctx.mainlineHas(binding.startingCommit) : undefined; } catch { onMainline = undefined; }
  if (onMainline === false) return refuse("starting-commit-not-on-mainline");
  if (onMainline !== true) return refuse("mainline-unverifiable");

  return { ok: true, handoff: { handoffId: top.handoffId, reason: top.reason, binding: { ...binding }, issue: issue.number } };
}

/**
 * The fixed tokens a lead can be "not offered" for. A refusal from validateHandoff is carried as
 * `handoff-refused:<token>`; the token set above is closed, so the whole string is.
 */
export const NOT_OFFERED = Object.freeze(["no-handoff", "handoff-unreadable", "handoff-not-from-mac-lane", "handoff-ambiguous", "claim-held", "already-completed", "pr-exists", "state-not-claimable"]);
/** The ONLY lead states that can be offered. Anything else, known or not, is "state-not-claimable". */
export const OFFERABLE_STATES = Object.freeze(["needs-qualified-handoff", "needs-explicit-handoff"]);

/**
 * offerFor({ state, handoffs, ctx }) -> { offered: true, handoffId, reason } | { offered: false, token }
 * `handoffs` is a list of entries for the issue: { record } | { unreadable: true } | { unprovenanced: true }.
 * Offered only when the state is on the allow-list AND exactly one entry validates (two different valid handoffs
 * for one issue are ambiguous and refuse). Labels are not an input here.
 */
export function offerFor({ state, handoffs, handoff, ctx } = {}) {
  if (state === "held") return { offered: false, token: "claim-held" };
  if (state === "completed") return { offered: false, token: "already-completed" };
  if (state === "existing-pr") return { offered: false, token: "pr-exists" };
  if (!OFFERABLE_STATES.includes(state)) return { offered: false, token: "state-not-claimable" };
  const entries = Array.isArray(handoffs) ? handoffs : handoff === undefined || handoff === null ? [] : [handoff];
  if (entries.length === 0) return { offered: false, token: "no-handoff" };
  const valid = [];
  let last = null;
  for (const e of entries) {
    if (!e || typeof e !== "object") { last = { offered: false, token: "handoff-unreadable" }; continue; }
    if (e.unprovenanced === true) { last = { offered: false, token: "handoff-not-from-mac-lane" }; continue; }
    if (e.unreadable === true || !Object.hasOwn(e, "record")) { last = { offered: false, token: "handoff-unreadable" }; continue; }
    const v = validateHandoff(e.record, ctx);
    if (v.ok) valid.push(v.handoff); else last = { offered: false, token: `handoff-refused:${v.token}` };
  }
  if (valid.length > 1) return { offered: false, token: "handoff-ambiguous" };
  if (valid.length === 1) return { offered: true, handoffId: valid[0].handoffId, reason: valid[0].reason };
  return last;
}

// ── formatters (pure; nothing is posted) ─────────────────────────────────────

function fail(msg) { throw new TypeError(msg); }
const str = (v) => (typeof v === "string" ? v : "");
const instantOk = (v) => {
  if (typeof v !== "string" || !INSTANT.test(v)) return false;
  try { return new Date(v).toISOString() === v.replace("Z", ".000Z"); } catch { return false; }
};

/**
 * The claim-comment MIRROR. A comment is a display of the git-ref claim, never authority. Every field is
 * shape-checked before it is written, so the line can be parsed back by an exact pattern and carries no free text.
 */
export function formatClaimComment({ issue, claimSha, handoffId, taskSha256, base, session, leaseEnd } = {}) {
  if (!Number.isSafeInteger(issue) || issue < 1) fail("issue must be a positive integer");
  if (!HEX40.test(str(claimSha))) fail("claimSha must be 40 lowercase hex");
  if (!HEX64.test(str(handoffId))) fail("handoffId must be 64 lowercase hex");
  if (!HEX64.test(str(taskSha256))) fail("taskSha256 must be 64 lowercase hex");
  if (!HEX40.test(str(base))) fail("base must be 40 lowercase hex");
  if (typeof session !== "string" || !SESSION.test(session)) fail("session must be a claude.ai/code session link");
  if (!instantOk(leaseEnd)) fail("leaseEnd must be a real UTC instant, YYYY-MM-DDTHH:MM:SSZ");
  return `CLOUD-CLAIM issue:${issue} claim=${claimSha} handoff=${handoffId} task=${taskSha256} base=${base} session=${session} lease-end=${leaseEnd}`;
}

/** The cloud -> mac result line. pr and merged are both required: a result with no merged sha is not a result. */
export function formatResult({ issue, pr, merged } = {}) {
  if (!Number.isSafeInteger(issue) || issue < 1) fail("issue must be a positive integer");
  if (!Number.isSafeInteger(pr) || pr < 1) fail("pr must be a positive integer");
  if (!HEX40.test(str(merged))) fail("merged must be 40 lowercase hex");
  return `RESULT issue:${issue} pr=${pr} merged=${merged}`;
}

/** The release line sent when a cloud worker gives the task back: a closed reason, never prose. */
export function formatRelease({ issue, reason } = {}) {
  if (!Number.isSafeInteger(issue) || issue < 1) fail("issue must be a positive integer");
  if (!RELEASE_REASONS.includes(reason)) fail(`reason must be one of ${RELEASE_REASONS.join(", ")}`);
  return `RELEASED issue:${issue} reason=${reason}`;
}

/** Exact parsers for the three lines above (the only way a reader may take them back); null on any deviation. */
export function parseResult(line) {
  const m = typeof line === "string" ? /^RESULT issue:([1-9][0-9]{0,8}) pr=([1-9][0-9]{0,8}) merged=([0-9a-f]{40})$/.exec(line) : null;
  return m ? { issue: Number(m[1]), pr: Number(m[2]), merged: m[3] } : null;
}
export function parseRelease(line) {
  const m = typeof line === "string" ? /^RELEASED issue:([1-9][0-9]{0,8}) reason=([a-z-]+)$/.exec(line) : null;
  return m && RELEASE_REASONS.includes(m[2]) ? { issue: Number(m[1]), reason: m[2] } : null;
}
export function parseClaimComment(line) {
  const m = typeof line === "string"
    ? /^CLOUD-CLAIM issue:([1-9][0-9]{0,8}) claim=([0-9a-f]{40}) handoff=([0-9a-f]{64}) task=([0-9a-f]{64}) base=([0-9a-f]{40}) session=(https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]{1,64}) lease-end=(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)$/.exec(line) : null;
  if (!m || !instantOk(m[7])) return null;
  return { issue: Number(m[1]), claimSha: m[2], handoffId: m[3], taskSha256: m[4], base: m[5], session: m[6], leaseEnd: m[7] };
}
