// cloud-handoff.mjs — the structured handoff that lets the Mac brain pass a task to a cloud build lane (#2735).
//
// POLICY (issue #2735, DR-067). Work reaches a cloud build only on a POSITIVE, structured handoff, never on a
// label and never on free text. This module is the pure half: the record's exact schema, its validator, the
// producer that builds a record from route-runner's own inputs, the lane-message envelope it travels in, and the
// formatters (with exact parsers) for the claim-comment mirror and the cloud -> mac result/release lines. It reads
// no clock, no randomness, no file and no git: everything it needs (the issue's current revision, "is this commit
// on mainline") is INJECTED, and an injected answer that is not exactly the expected shape refuses.
//
// ONE BINDING DEFINITION. The binding is route-runner's (scripts/mac/local-brain/route-runner.mjs, selectRoute):
//   { repository, taskId, taskSha256: digest(task), startingCommit: head, routeSha256: digest({ table, route }) }
// with digest = sha256(JSON.stringify(value)). `digest` below is that function, byte for byte, and `bindingFor`
// computes those five fields from the same inputs. The consumer checks taskSha256 by recomputing digest(task) over
// the exact task row the record carries; routeSha256 needs the Mac's routing inputs and is checked for shape only.
// The public issue's text is bound separately (issueRevisionSha256), so an edited issue needs a new handoff.
//
// WHERE AUTHORITY COMES FROM is not this module: a record that validates here is only well formed. It is offered
// only when it was READ FROM MAINLINE as a Mac-lane delivery (scripts/lib/cloud-handoff-source.mjs).
//
// Salvaged from #2670: UNSAFE_CLASS / escapeControls (control, format, line/paragraph-separator, default-ignorable,
// variation-selector and tag code points are refused in any input and escaped in any output).
import { createHash } from "node:crypto";
import { types } from "node:util";
import { GITLAB } from "./forge.mjs";
import { gitLabIssueSource } from "./gitlab-issue-url.mjs";

export const SCHEMA_VERSION = 2;
/** The closed vocabulary for why the brain handed the task up. Nothing outside it is a reason. */
export const REASONS = Object.freeze(["not-local-publishable", "source-over-limit", "third-attempt", "no-capacity"]);
/** The closed vocabulary for why a cloud worker released a claim. */
export const RELEASE_REASONS = Object.freeze(["build-failed", "gate-failed", "scope-not-buildable", "base-moved", "superseded"]);

export const UNSAFE_CLASS = "[\\p{C}\\p{Zl}\\p{Zp}\\p{Default_Ignorable_Code_Point}\\p{Variation_Selector}\\u{E0000}-\\u{E007F}]";
const UNSAFE = new RegExp(UNSAFE_CLASS, "gu");
const UNSAFE_TEST = new RegExp(UNSAFE_CLASS, "u");
export function escapeControls(s) {
  if (typeof s !== "string") throw new TypeError("escapeControls takes a string");
  return s.replace(UNSAFE, (c) => `\\u{${c.codePointAt(0).toString(16)}}`);
}

/** route-runner's digest, byte for byte: sha256 of JSON.stringify(value), hex. */
export const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

const HEX40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
// Six digits at most: the lane-message id the handoff travels under is slugged to 48 characters.
const TASK_ID = /^issue:([1-9][0-9]{0,5})$/;
const SESSION = /^https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]{1,64}$/;
const isStr = (v) => typeof v === "string";
const hex40 = (v) => isStr(v) && HEX40.test(v);
const hex64 = (v) => isStr(v) && HEX64.test(v);
const posInt = (v) => Number.isSafeInteger(v) && v >= 1;

const TOP_KEYS = ["schemaVersion", "handoffId", "binding", "task", "issueRevisionSha256", "reason", "originalAttempt"];
export const BINDING_KEYS = Object.freeze(["repository", "taskId", "taskSha256", "startingCommit", "routeSha256"]);
const TASK_REQUIRED = ["id", "status", "priority", "scope", "dependencies", "kind", "privacy"];
const TASK_OPTIONAL = ["body", "files", "tests"];
const ATTEMPT_KEYS = ["disposition", "privacyReject", "retryForbidden", "readbackOnly"];
const ATTEMPT_RECORD_KEYS = ["schemaVersion", "taskId", ...ATTEMPT_KEYS];

/**
 * A UTC instant that is a real calendar time. `ms` true: YYYY-MM-DDTHH:MM:SS.sssZ (what toISOString writes);
 * false: YYYY-MM-DDTHH:MM:SSZ. 2026-02-30, hour 24 and leap seconds round-trip to a different string and refuse.
 */
export function validInstant(s, { ms = false } = {}) {
  if (!isStr(s)) return false;
  const shape = ms ? /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/ : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
  if (!shape.test(s)) return false;
  const t = Date.parse(s);
  if (!Number.isFinite(t)) return false;
  return new Date(t).toISOString() === (ms ? s : s.replace("Z", ".000Z"));
}

const isPlain = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && !types.isProxy(v)
  && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

/** A plain object's own data fields, read once; an accessor, a symbol key or a proxy is not data. null otherwise. */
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

/** An array of plain data elements (no holes, no extra props, no proxy). null otherwise. */
function ownArray(v) {
  if (!Array.isArray(v) || types.isProxy(v) || Object.getPrototypeOf(v) !== Array.prototype || Object.getOwnPropertySymbols(v).length > 0) return null;
  const names = Object.getOwnPropertyNames(v);
  if (names.length !== v.length + 1) return null; // indices + "length"
  const out = [];
  for (let i = 0; i < v.length; i++) {
    const d = Object.getOwnPropertyDescriptor(v, String(i));
    if (!d || !Object.hasOwn(d, "value")) return null;
    out.push(d.value);
  }
  return out;
}

/** JSON data only (string, finite number, boolean, null, arrays, plain objects), with no unsafe code point anywhere. */
function safeJson(v, depth = 0) {
  if (depth > 6) return false;
  if (isStr(v)) return !UNSAFE_TEST.test(v);
  if (v === null || typeof v === "boolean") return true;
  if (typeof v === "number") return Number.isFinite(v);
  const arr = Array.isArray(v) ? ownArray(v) : null;
  if (arr) return arr.every((x) => safeJson(x, depth + 1));
  const d = ownData(v);
  if (d === null) return false;
  return Object.keys(d).every((k) => !UNSAFE_TEST.test(k) && safeJson(d[k], depth + 1));
}

const same = (a, b) => a.length === b.length && a.every((k) => b.includes(k));
// task-selector.mjs's safePath, so a scope the brain would accept is the only scope a handoff can carry.
const safePath = (p) => isStr(p) && p.length > 0 && !p.startsWith("/") && !p.includes("\\")
  && !/[^ -\u007F -￿]/.test(p) && p.split("/").every((x) => x !== "" && x !== "." && x !== "..");

/** route-runner's binding from route-runner's inputs. Pure; the caller validates the result. */
export function bindingFor({ repository, task, head, table, route }) {
  return { repository, taskId: task?.id, taskSha256: digest(task), startingCommit: head, routeSha256: digest({ table, route }) };
}

/** The deterministic id: a digest of every field except the id itself, in a fixed key order. */
export function handoffIdOf({ binding, task, issueRevisionSha256, reason, originalAttempt }) {
  return digest({
    schemaVersion: SCHEMA_VERSION,
    binding: Object.fromEntries(BINDING_KEYS.map((k) => [k, binding?.[k]])),
    task,
    issueRevisionSha256,
    reason,
    originalAttempt: Object.fromEntries(ATTEMPT_KEYS.map((k) => [k, originalAttempt?.[k]])),
  });
}

/**
 * The digest of a public GitLab issue's revision: iid and description use the binding's existing number/body
 * keys. A handoff whose issueRevisionSha256 differs from the issue's CURRENT revision is stale and refuses.
 * null when the issue is not readable as one (an unreadable revision is never "matches").
 */
export function issueTaskSha256(issue) {
  if (!isPlain(issue) || !posInt(issue.iid) || !isStr(issue.title)) return null;
  if (issue.description !== null && issue.description !== undefined && !isStr(issue.description)) return null;
  return digest({ number: issue.iid, title: issue.title, body: issue.description ?? "" });
}

const refuse = (token) => ({ ok: false, token });

function checkTask(task, binding) {
  const t = ownData(task);
  if (t === null) return "bad-task";
  const keys = Object.keys(t);
  if (keys.some((k) => !TASK_REQUIRED.includes(k) && !TASK_OPTIONAL.includes(k))) return "extra-field";
  if (!TASK_REQUIRED.every((k) => keys.includes(k))) return "missing-field";
  if (!safeJson(task)) return "bad-task";
  if (t.id !== binding.taskId) return "task-id-mismatch";
  if (!isStr(t.status) || !t.status || !Number.isFinite(t.priority) || !safePath(t.scope) || !isStr(t.kind) || !t.kind) return "bad-task";
  const deps = ownArray(t.dependencies);
  if (!deps || !deps.every((x) => isStr(x) && x.length > 0)) return "bad-task";
  if (t.body !== undefined && !isStr(t.body)) return "bad-task";
  for (const k of ["files", "tests"]) if (t[k] !== undefined && !(ownArray(t[k])?.every(safePath))) return "bad-task";
  // route-runner gives a cloud build only to an explicitly public task; the handoff is published on mainline.
  if (t.privacy !== "public") return "task-not-public";
  if (digest(task) !== binding.taskSha256) return "task-sha256-mismatch";
  return null;
}

function validateUnsafe(record, ctx) {
  const top = ownData(record);
  if (top === null) return refuse("not-a-record");
  if (!safeJson(record)) return refuse("control-characters-or-non-data");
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

  if (binding.repository !== GITLAB.path) return refuse("bad-repository");
  const taskMatch = isStr(binding.taskId) ? TASK_ID.exec(binding.taskId) : null;
  if (!taskMatch) return refuse("bad-task-id");
  if (!hex64(binding.taskSha256)) return refuse("bad-task-sha256");
  if (!hex40(binding.startingCommit)) return refuse("bad-starting-commit");
  if (!hex64(binding.routeSha256)) return refuse("bad-route-sha256");
  if (!hex64(top.handoffId)) return refuse("bad-handoff-id");
  if (!hex64(top.issueRevisionSha256)) return refuse("bad-issue-revision");
  if (!isStr(top.reason) || !REASONS.includes(top.reason)) return refuse("bad-reason");
  const taskProblem = checkTask(top.task, binding);
  if (taskProblem) return refuse(taskProblem);

  if (!isStr(attempt.disposition)) return refuse("bad-attempt");
  for (const k of ["privacyReject", "retryForbidden", "readbackOnly"]) if (typeof attempt[k] !== "boolean") return refuse("bad-attempt");
  if (attempt.privacyReject) return refuse("attempt-privacy-reject");
  if (attempt.retryForbidden) return refuse("attempt-retry-forbidden");
  if (attempt.readbackOnly) return refuse("attempt-readback-only");
  if (attempt.disposition !== "released") return refuse("attempt-not-released");

  if (top.handoffId !== handoffIdOf({ binding, task: top.task, issueRevisionSha256: top.issueRevisionSha256, reason: top.reason, originalAttempt: attempt })) return refuse("handoff-id-mismatch");

  // Context is the CALLER's: the repository is the one this checkout serves, the revision is the live issue's.
  // Neither is ever taken from the record, and a missing or unreadable one refuses.
  const issue = ownData(ctx?.issue);
  if (!isStr(ctx?.repository) || binding.repository !== ctx.repository) return refuse("repository-mismatch");
  if (issue === null || !posInt(issue.number) || `issue:${issue.number}` !== binding.taskId) return refuse("issue-mismatch");
  if (!hex64(issue.revisionSha256) || issue.revisionSha256 !== top.issueRevisionSha256) return refuse("issue-revision-mismatch");

  let onMainline;
  try { onMainline = typeof ctx.mainlineHas === "function" ? ctx.mainlineHas(binding.startingCommit) : undefined; } catch { onMainline = undefined; }
  if (onMainline === false) return refuse("starting-commit-not-on-mainline");
  if (onMainline !== true) return refuse("mainline-unverifiable");

  return { ok: true, handoff: { handoffId: top.handoffId, reason: top.reason, binding: { ...binding }, scope: top.task.scope, kind: top.task.kind, issue: issue.number } };
}

/**
 * validateHandoff(record, { repository, issue: { number, revisionSha256 }, mainlineHas })
 *   -> { ok: true, handoff } | { ok: false, token }
 * `token` is always one of a fixed set (no record text is ever echoed). Anything the validator cannot read — a
 * throwing proxy, a getter, a cyclic value — refuses with "unreadable-record"; it never throws.
 */
export function validateHandoff(record, ctx = {}) {
  try { return validateUnsafe(record, ctx); } catch { return refuse("unreadable-record"); }
}

// ── the attempt record (producer input) ──────────────────────────────────────
/**
 * The original attempt's facts are READ from an attempt record, never assumed:
 *   { schemaVersion: 1, taskId, disposition, privacyReject, retryForbidden, readbackOnly }
 * The record is the Mac brain's (its route claim history); this module only checks its exact shape.
 */
export function readAttemptRecord(value, taskId) {
  try {
    const a = ownData(value);
    if (a === null) return refuse("attempt-record-unreadable");
    if (!same(Object.keys(a), ATTEMPT_RECORD_KEYS) || a.schemaVersion !== 1) return refuse("attempt-record-unreadable");
    if (a.taskId !== taskId) return refuse("attempt-record-other-task");
    if (!isStr(a.disposition) || !["privacyReject", "retryForbidden", "readbackOnly"].every((k) => typeof a[k] === "boolean")) return refuse("attempt-record-unreadable");
    return { ok: true, attempt: { disposition: a.disposition, privacyReject: a.privacyReject, retryForbidden: a.retryForbidden, readbackOnly: a.readbackOnly } };
  } catch { return refuse("attempt-record-unreadable"); }
}

// ── the producer ─────────────────────────────────────────────────────────────
/**
 * handoffFromRoute({ task, table, route, repository, head, reason, attempt, issue, mainlineHas })
 *   -> { ok: true, record, messageId, subject, body } | { ok: false, token }
 * `task`, `table`, `route`, `repository` and `head` are exactly what route-runner had when it handed the task up;
 * the binding is computed from them as route-runner computes it. `attempt` is the attempt RECORD (missing or
 * unreadable refuses). `issue` is the producer's native GitLab issue snapshot. Check its eligibility before
 * preparing a public handoff. The consumer still verifies the current issue and its revision before claiming.
 */
export function handoffFromRoute({ task, table, route, repository, head, reason, attempt, issue, mainlineHas } = {}) {
  try {
    if (attempt === undefined || attempt === null) return refuse("attempt-record-missing");
    const taskId = ownData(task)?.id;
    const a = readAttemptRecord(attempt, taskId);
    if (!a.ok) return a;
    const r = ownData(route);
    if (r === null) return refuse("bad-route");
    if (reason === "not-local-publishable" && r.localPublishable === true) return refuse("reason-contradicts-route");
    const m = isStr(taskId) ? TASK_ID.exec(taskId) : null;
    if (!m) return refuse("bad-task-id");
    const number = Number(m[1]);
    const nativeIssue = ownData(issue);
    if (nativeIssue === null || nativeIssue.iid !== number || nativeIssue.project_id !== GITLAB.projectId
      || gitLabIssueSource(GITLAB.web, number, nativeIssue.web_url) === null) return refuse("issue-mismatch");
    if (nativeIssue.state !== "opened" || nativeIssue.issue_type !== "issue"
      || nativeIssue.confidential !== false || nativeIssue.moved_to_id != null) return refuse("issue-ineligible");
    const issueRevisionSha256 = issueTaskSha256(nativeIssue);
    if (issueRevisionSha256 === null) return refuse("issue-unreadable");
    const binding = bindingFor({ repository, task, head, table, route });
    const body = { binding, task, issueRevisionSha256, reason, originalAttempt: a.attempt };
    const record = { schemaVersion: SCHEMA_VERSION, handoffId: handoffIdOf(body), ...body };
    const v = validateHandoff(record, { repository, issue: { number, revisionSha256: issueRevisionSha256 }, mainlineHas });
    if (!v.ok) return v;
    const env = handoffEnvelope(number, record.handoffId);
    if (env === null) return refuse("bad-task-id");
    return { ok: true, record, ...env, body: JSON.stringify(record) };
  } catch { return refuse("unreadable-input"); }
}

// ── the envelope: a lane message from mac to cloud ───────────────────────────
/**
 * The handoff travels as an ordinary lane message (scripts/lane-message.mjs schema 2) from `mac` to `cloud`, sent
 * with `lane:deliver send "<subject>" "<body>"`. The subject is fixed by the issue and the handoff id, so its id
 * (lane-message slugs `mac-<subject>`) and therefore its path are fixed too:
 *   artifacts/lane-messages/mac-cloud-handoff-issue-<N>-rev-<first 12 hex of handoffId>.json
 * The body is the record as JSON.stringify writes it, nothing else.
 */
export function handoffEnvelope(issue, handoffId) {
  if (!posInt(issue) || issue > 999999 || !hex64(handoffId)) return null;
  const rev = handoffId.slice(0, 12);
  return { subject: `cloud handoff issue:${issue} rev:${rev}`, messageId: `mac-cloud-handoff-issue-${issue}-rev-${rev}` };
}
/** The file-name pattern for issue N's handoff messages. */
export const handoffFilePattern = (issue) => new RegExp(`^mac-cloud-handoff-issue-${issue}-rev-[0-9a-f]{12}\\.json$`);

const ENVELOPE_KEYS = ["schemaVersion", "id", "from", "to", "subject", "body", "sentAt"];

/**
 * parseHandoffMessage(text, fileName, issue) -> { ok: true, record, envelope } | { ok: false, token }
 * STRICT: the file must be exactly what lane-message.mjs writes (JSON.stringify(value, null, 2) + "\n"), and the
 * body exactly JSON.stringify(record). Re-serialising and comparing refuses duplicate keys, reordered or extra
 * whitespace, non-canonical numbers and anything a lenient JSON.parse would have quietly resolved.
 */
export function parseHandoffMessage(text, fileName, issue) {
  try {
    if (!isStr(text) || !isStr(fileName) || !handoffFilePattern(issue).test(fileName)) return refuse("handoff-envelope");
    let env;
    try { env = JSON.parse(text); } catch { return refuse("handoff-unparseable"); }
    if (`${JSON.stringify(env, null, 2)}\n` !== text) return refuse("handoff-not-canonical");
    const e = ownData(env);
    if (e === null || !same(Object.keys(e), ENVELOPE_KEYS) || Object.keys(e).some((k, i) => k !== ENVELOPE_KEYS[i])) return refuse("handoff-envelope");
    if (e.schemaVersion !== 2 || e.from !== "mac" || e.to !== "cloud" || e.id !== fileName.slice(0, -".json".length)) return refuse("handoff-envelope");
    if (!validInstant(e.sentAt, { ms: true }) || !isStr(e.subject) || !isStr(e.body)) return refuse("handoff-envelope");
    let record;
    try { record = JSON.parse(e.body); } catch { return refuse("handoff-unparseable"); }
    if (JSON.stringify(record) !== e.body) return refuse("handoff-not-canonical");
    const want = handoffEnvelope(issue, ownData(record)?.handoffId);
    if (want === null || e.subject !== want.subject || e.id !== want.messageId) return refuse("handoff-envelope");
    return { ok: true, record, envelope: { id: e.id, sentAt: e.sentAt } };
  } catch { return refuse("handoff-unparseable"); }
}

/**
 * The fixed tokens a lead can be "not offered" for. A refusal from validateHandoff is carried as
 * `handoff-refused:<token>` and an unreadable handoff as `handoff-unreadable:<token>`; both token sets are closed.
 */
export const NOT_OFFERED = Object.freeze(["no-handoff", "handoff-unreadable", "claim-held", "already-completed", "pr-exists", "claim-state-unknown"]);
/** The intake states of a lead that nobody holds: the only ones that can be offered. */
export const OFFERABLE_STATES = Object.freeze(["needs-qualified-handoff", "needs-explicit-handoff"]);

/**
 * offerFor({ state, handoff, ctx }) -> { offered: true, handoffId, reason } | { offered: false, token }
 * `state` is the lead's claim state from the intake; only an OFFERABLE_STATES value can be offered (an unknown or
 * missing state is "claim-state-unknown", never free). `handoff` is { record } (read from mainline as a Mac
 * delivery), { unreadable: true, token } or { absent: true } / undefined. Labels are not an input here.
 */
export function offerFor({ state, handoff, ctx } = {}) {
  if (state === "held") return { offered: false, token: "claim-held" };
  if (state === "completed") return { offered: false, token: "already-completed" };
  if (state === "existing-pr") return { offered: false, token: "pr-exists" };
  if (!OFFERABLE_STATES.includes(state)) return { offered: false, token: "claim-state-unknown" };
  if (handoff === undefined || handoff === null || handoff.absent === true) return { offered: false, token: "no-handoff" };
  if (handoff.unreadable === true || !Object.hasOwn(handoff, "record")) {
    return { offered: false, token: isStr(handoff.token) && /^[a-z-]{1,40}$/.test(handoff.token) ? `handoff-unreadable:${handoff.token}` : "handoff-unreadable" };
  }
  const v = validateHandoff(handoff.record, ctx);
  if (!v.ok) return { offered: false, token: `handoff-refused:${v.token}` };
  return { offered: true, handoffId: v.handoff.handoffId, reason: v.handoff.reason };
}

// ── formatters (pure; nothing is posted) and their exact parsers ─────────────

function fail(msg) { throw new TypeError(msg); }

/**
 * The claim-comment MIRROR. A comment is a display of the git-ref claim, never authority. Every field is
 * type- and shape-checked (no coercion) before it is written, so parseClaimComment can read it back exactly.
 */
export function formatClaimComment({ issue, claimSha, handoffId, taskSha256, base, session, leaseEnd } = {}) {
  if (!posInt(issue)) fail("issue must be a positive integer");
  if (!hex40(claimSha)) fail("claimSha must be 40 lowercase hex");
  if (!hex64(handoffId)) fail("handoffId must be 64 lowercase hex");
  if (!hex64(taskSha256)) fail("taskSha256 must be 64 lowercase hex");
  if (!hex40(base)) fail("base must be 40 lowercase hex");
  if (!isStr(session) || !SESSION.test(session)) fail("session must be a claude.ai/code session link");
  if (!validInstant(leaseEnd)) fail("leaseEnd must be a real UTC instant, YYYY-MM-DDTHH:MM:SSZ");
  return `CLOUD-CLAIM issue:${issue} claim=${claimSha} handoff=${handoffId} task=${taskSha256} base=${base} session=${session} lease-end=${leaseEnd}`;
}

/** The cloud -> mac result line. pr and merged are both required: a result with no merged sha is not a result. */
export function formatResult({ issue, pr, merged } = {}) {
  if (!posInt(issue)) fail("issue must be a positive integer");
  if (!posInt(pr)) fail("pr must be a positive integer");
  if (!hex40(merged)) fail("merged must be 40 lowercase hex");
  return `RESULT issue:${issue} pr=${pr} merged=${merged}`;
}

/** The release line sent when a cloud worker gives the task back: a closed reason, never prose. */
export function formatRelease({ issue, reason } = {}) {
  if (!posInt(issue)) fail("issue must be a positive integer");
  if (!isStr(reason) || !RELEASE_REASONS.includes(reason)) fail(`reason must be one of ${RELEASE_REASONS.join(", ")}`);
  return `RELEASED issue:${issue} reason=${reason}`;
}

const INT = "([1-9][0-9]{0,15})";
const safeNum = (s) => { const n = Number(s); return Number.isSafeInteger(n) ? n : null; };

/** Exact parsers for the three lines above (the only way a reader may take them back); null on any deviation. */
export function parseClaimComment(line) {
  const m = isStr(line) ? new RegExp(`^CLOUD-CLAIM issue:${INT} claim=([0-9a-f]{40}) handoff=([0-9a-f]{64}) task=([0-9a-f]{64}) base=([0-9a-f]{40}) session=(https://claude\\.ai/code/session_[A-Za-z0-9]{1,64}) lease-end=(\\S+)$`).exec(line) : null;
  if (!m || safeNum(m[1]) === null || !validInstant(m[7])) return null;
  return { issue: safeNum(m[1]), claimSha: m[2], handoffId: m[3], taskSha256: m[4], base: m[5], session: m[6], leaseEnd: m[7] };
}
export function parseResult(line) {
  const m = isStr(line) ? new RegExp(`^RESULT issue:${INT} pr=${INT} merged=([0-9a-f]{40})$`).exec(line) : null;
  if (!m || safeNum(m[1]) === null || safeNum(m[2]) === null) return null;
  return { issue: safeNum(m[1]), pr: safeNum(m[2]), merged: m[3] };
}
export function parseRelease(line) {
  const m = isStr(line) ? new RegExp(`^RELEASED issue:${INT} reason=([a-z-]+)$`).exec(line) : null;
  return m && safeNum(m[1]) !== null && RELEASE_REASONS.includes(m[2]) ? { issue: safeNum(m[1]), reason: m[2] } : null;
}

