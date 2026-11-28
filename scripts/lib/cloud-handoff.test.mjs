import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  buildHandoff, validateHandoff, offerFor, issueTaskSha256, formatClaimComment, formatResult, formatRelease,
  parseResult, parseRelease, escapeControls, handoffIdOf, REASONS,
} from "./cloud-handoff.mjs";
import { inspectCloudIssueIntake, loadHandoffs } from "../work-queue.mjs";
import { planEmit } from "../cloud-handoff-emit.mjs";

const REPO = "DanFashauer/SignalGrid-Review-Hub";
const C = "c".repeat(40), H64 = "a".repeat(64), R64 = "b".repeat(64);
const issueRow = (n, labels = [], extra = {}) => ({
  number: n, state: "open", title: `t${n}`, body: `b${n}`, labels: labels.map((name) => ({ name })),
  repository_url: `https://api.github.com/repos/${REPO}`, url: `https://api.github.com/repos/${REPO}/issues/${n}`, ...extra,
});
const rev = (n) => issueTaskSha256(issueRow(n));
const mk = (over = {}, n = 7) => buildHandoff({ repository: REPO, taskId: `issue:${n}`, taskSha256: rev(n), startingCommit: C, routeSha256: R64, reason: "not-local-publishable", ...over });
const ctx = (over = {}, n = 7) => ({ repository: REPO, issue: { number: n, taskSha256: rev(n) }, mainlineHas: () => true, ...over });
const refused = (rec, token, c = ctx()) => { const v = validateHandoff(rec, c); assert.equal(v.ok, false); assert.equal(v.token, token); };
// re-seal: a hand-edited record with a recomputed id, so the test hits the intended check and not the id check
const seal = (rec) => ({ ...rec, handoffId: handoffIdOf(rec) });

test("a well-formed handoff validates", () => {
  const v = validateHandoff(mk(), ctx());
  assert.equal(v.ok, true);
  assert.equal(v.handoff.issue, 7);
});

test("every reason in the closed vocabulary validates, anything else refuses", () => {
  for (const r of REASONS) assert.equal(validateHandoff(mk({ reason: r }), ctx()).ok, true, r);
  for (const r of ["ok to build", "", null, 3, "Not-Local-Publishable", "third-attempt "]) refused(mk({ reason: r }), "bad-reason");
});

test("disposition other than released refuses (and privacy / retry / readback flags refuse)", () => {
  for (const d of ["privacy-reject", "retry-forbidden", "readback-only", "pending", "", "Released"]) {
    const rec = mk(); rec.originalAttempt.disposition = d; refused(seal(rec), "attempt-not-released");
  }
  const rec = mk(); rec.originalAttempt.disposition = 1; refused(seal(rec), "bad-attempt");
  for (const [flag, token] of [["privacyReject", "attempt-privacy-reject"], ["retryForbidden", "attempt-retry-forbidden"], ["readbackOnly", "attempt-readback-only"]]) {
    const r = mk(); r.originalAttempt[flag] = true; refused(seal(r), token);
    const s = mk(); s.originalAttempt[flag] = "false"; refused(seal(s), "bad-attempt");
  }
});

test("missing, extra and mistyped fields refuse at every level", () => {
  for (const k of ["schemaVersion", "handoffId", "binding", "reason", "originalAttempt"]) { const r = mk(); delete r[k]; refused(r, "missing-field"); }
  for (const k of ["repository", "taskId", "taskSha256", "startingCommit", "routeSha256"]) { const r = mk(); delete r.binding[k]; refused(r, "missing-field"); }
  for (const k of ["disposition", "privacyReject", "retryForbidden", "readbackOnly"]) { const r = mk(); delete r.originalAttempt[k]; refused(r, "missing-field"); }
  refused({ ...mk(), note: "ok to build" }, "extra-field");
  refused({ ...mk(), binding: { ...mk().binding, extra: 1 } }, "extra-field");
  refused({ ...mk(), originalAttempt: { ...mk().originalAttempt, why: "x" } }, "extra-field");
  refused({ ...mk(), schemaVersion: 2 }, "bad-schema-version");
  refused({ ...mk(), schemaVersion: "1" }, "bad-schema-version");
  for (const [k, v, t] of [["repository", "nope", "bad-repository"], ["repository", 5, "bad-repository"], ["taskId", "issue:0", "bad-task-id"], ["taskId", "pr:7", "bad-task-id"],
    ["taskSha256", "A".repeat(64), "bad-task-sha256"], ["taskSha256", H64.slice(1), "bad-task-sha256"], ["startingCommit", "c".repeat(39), "bad-starting-commit"],
    ["startingCommit", "C".repeat(40), "bad-starting-commit"], ["routeSha256", "z".repeat(64), "bad-route-sha256"]]) {
    const r = mk(); r.binding[k] = v; refused(seal(r), t);
  }
  for (const nonRecord of [null, undefined, "x", 3, [], [mk()]]) refused(nonRecord, "not-a-record");
  const proto = mk(); Object.setPrototypeOf(proto, { inherited: true }); refused(proto, "not-a-record");
  const acc = mk(); Object.defineProperty(acc, "reason", { get: () => "third-attempt", enumerable: true }); refused(acc, "not-a-record");
});

test("a handoff id that does not match the content refuses", () => {
  const r = mk(); r.reason = "third-attempt"; refused(r, "handoff-id-mismatch");
  refused({ ...mk(), handoffId: "d".repeat(64) }, "handoff-id-mismatch");
});

test("a taskSha256 that is not the issue's current revision refuses (a new revision needs a new handoff)", () => {
  const stale = mk({ taskSha256: H64 });
  refused(stale, "task-revision-mismatch");
  refused(mk(), "task-revision-mismatch", ctx({ issue: { number: 7, taskSha256: null } }));
  refused(mk(), "task-revision-mismatch", ctx({ issue: { number: 7, taskSha256: undefined } }));
  assert.equal(issueTaskSha256(issueRow(7, [], { body: "edited" })) === rev(7), false);
});

test("a handoff for another issue or repository refuses", () => {
  refused(mk(), "issue-mismatch", ctx({ issue: { number: 8, taskSha256: rev(7) } }));
  refused(mk(), "repository-mismatch", ctx({ repository: "other/forge" }));
  refused(mk(), "repository-mismatch", ctx({ repository: undefined }));
});

test("a startingCommit that is not an ancestor of mainline refuses; an unverifiable answer refuses too", () => {
  refused(mk(), "starting-commit-not-on-mainline", ctx({ mainlineHas: () => false }));
  for (const bad of [undefined, null, "true", 1, {}]) refused(mk(), "mainline-unverifiable", ctx({ mainlineHas: () => bad }));
  refused(mk(), "mainline-unverifiable", ctx({ mainlineHas: () => { throw new Error("git down"); } }));
  refused(mk(), "mainline-unverifiable", ctx({ mainlineHas: undefined }));
});

test("control characters anywhere refuse, in values and in keys", () => {
  for (const ch of ["\u0000", "\u001b", "\u{202e}", "\u{200b}", "\u{2028}", "\u{fe0f}", "\u{e0041}", "\u{ad}"]) {
    const v = mk(); v.binding.repository = `${REPO}${ch}`; refused(v, "control-characters");
    const k = mk(); k.binding[`x${ch}`] = 1; refused(k, "control-characters");
    const r = mk(); r.reason = `third-attempt${ch}`; refused(r, "control-characters");
  }
  assert.equal(escapeControls("a\u{202e}b\u0000"), "a\\u{202e}b\\u{0}");
});

test("the validator is pure: same input, same answer, no mutation of the record", () => {
  const rec = mk(); const before = JSON.stringify(rec);
  assert.deepEqual(validateHandoff(rec, ctx()), validateHandoff(rec, ctx()));
  assert.equal(JSON.stringify(rec), before);
});

// ── an unknown or unreadable field never makes a lead more claimable ─────────
test("offerFor: nothing but an exact validating handoff on an unclaimed lead is offered", () => {
  assert.equal(offerFor({ state: "needs-qualified-handoff", handoff: { record: mk() }, ctx: ctx() }).offered, true);
  assert.deepEqual(offerFor({ state: "needs-qualified-handoff", handoff: undefined, ctx: ctx() }), { offered: false, token: "no-handoff" });
  assert.deepEqual(offerFor({ state: "needs-qualified-handoff", handoff: { unreadable: true }, ctx: ctx() }), { offered: false, token: "handoff-unreadable" });
  assert.deepEqual(offerFor({ state: "needs-qualified-handoff", handoff: {}, ctx: ctx() }), { offered: false, token: "handoff-unreadable" });
  assert.equal(offerFor({ state: "held", handoff: { record: mk() }, ctx: ctx() }).token, "claim-held");
  assert.equal(offerFor({ state: "completed", handoff: { record: mk() }, ctx: ctx() }).token, "already-completed");
  assert.equal(offerFor({ state: "existing-pr", handoff: { record: mk() }, ctx: ctx() }).token, "pr-exists");
  // property: any single mutation of a valid record, by adding an unknown key anywhere or breaking any field, is never offered
  const base = mk();
  const mutants = [];
  for (const path of [[], ["binding"], ["originalAttempt"]]) {
    const m = structuredClone(base); (path.length ? m[path[0]] : m).mystery = "yes"; mutants.push(m);
  }
  for (const k of Object.keys(base)) { const m = structuredClone(base); m[k] = k === "binding" || k === "originalAttempt" ? {} : null; mutants.push(m); }
  for (const k of Object.keys(base.binding)) { const m = structuredClone(base); m.binding[k] = 42; mutants.push(m); }
  for (const k of Object.keys(base.originalAttempt)) { const m = structuredClone(base); m.originalAttempt[k] = "released!"; mutants.push(m); }
  for (const m of mutants) assert.equal(offerFor({ state: "needs-qualified-handoff", handoff: { record: m }, ctx: ctx() }).offered, false);
});

// ── the consumer: work-queue cloud-intake ────────────────────────────────────
const fakeForge = () => ({ read: () => null, mainline: () => ({ sha: "m".repeat(40), tree: "t".repeat(40) }), list: () => [] });
const intake = (issues, byIssue, mainlineHas = () => true) =>
  inspectCloudIssueIntake({ repository: REPO, issues }, fakeForge(), 0, byIssue === undefined ? undefined : { byIssue: new Map(byIssue), mainlineHas });

test("intake: a label alone offers nothing", () => {
  const r = intake([issueRow(7, ["cloud:build"]), issueRow(8, ["brain:ready", "brain:attempt-3"])], []);
  assert.equal(r.ok, true);
  assert.deepEqual(r.offers, []);
  assert.deepEqual(r.notOffered.map((x) => x.token), ["no-handoff", "no-handoff"]);
  assert.equal(intake([issueRow(7, ["cloud:build"])]).offers.length, 0); // no handoffs argument at all
});

test("intake: free-text 'ok to build' in the body or a comment offers nothing", () => {
  const rows = [issueRow(7, ["cloud:build"], { body: "ok to build, no stop found, cloud may proceed", comments: 3 }), issueRow(9, [], { body: "cloud:build approved" })];
  const r = intake(rows, []);
  assert.deepEqual(r.offers, []);
  assert.deepEqual(r.notOffered.map((x) => x.token), ["no-handoff"]); // 9 is not even a lead
});

test("intake: a valid handoff is offered; with no label at all, and the claim command is the existing one", () => {
  const r = intake([issueRow(7)], [[7, { record: mk() }]]);
  assert.equal(r.offers.length, 1);
  assert.equal(r.offers[0].id, "issue:7");
  assert.equal(r.offers[0].claim, "node scripts/work-queue.mjs claim --lane cloud-claude --task issue:7");
  assert.deepEqual(r.notOffered, []);
});

test("intake: stale revision, bad field, unreadable file and unverifiable ancestry are each not offered with a fixed token", () => {
  const rows = [7, 8, 9, 10].map((n) => issueRow(n));
  const r = intake(rows, [
    [7, { record: mk({ taskSha256: H64 }, 7) }],
    [8, { record: { ...mk({}, 8), mystery: 1 } }],
    [9, { unreadable: true }],
    [10, { record: mk({}, 10) }],
  ], (sha) => { throw new Error("x"); });
  assert.deepEqual(r.offers, []);
  assert.deepEqual(r.notOffered.map((x) => x.token), ["handoff-refused:task-revision-mismatch", "handoff-refused:extra-field", "handoff-unreadable", "handoff-refused:mainline-unverifiable"]);
});

test("intake: an edited issue (new revision) invalidates the old handoff", () => {
  const r = intake([issueRow(7, [], { body: "revised scope" })], [[7, { record: mk() }]]);
  assert.deepEqual(r.notOffered.map((x) => x.token), ["handoff-refused:task-revision-mismatch"]);
});

test("intake: candidates keep their existing shape", () => {
  const r = intake([issueRow(7, ["cloud:build"])], []);
  assert.equal(Object.keys(r.candidates[0]).sort().join(","), "id,issue,pr,signal,stale,state");
});

test("loadHandoffs: reads issue-N.json, marks unparseable as unreadable, and ancestry follows git's exit status", () => {
  const dir = mkdtempSync(join(tmpdir(), "handoffs-"));
  writeFileSync(join(dir, "issue-7.json"), JSON.stringify(mk()));
  writeFileSync(join(dir, "issue-8.json"), "{not json");
  const snap = { issues: [issueRow(7), issueRow(8), issueRow(9)] };
  const status = { v: 0 };
  const h = loadHandoffs(dir, snap, { git: () => ({ status: status.v }) });
  assert.deepEqual([...h.byIssue.keys()], [7, 8]);
  assert.equal(h.byIssue.get(8).unreadable, true);
  assert.equal(h.mainlineHas(C), true);
  status.v = 1; assert.equal(h.mainlineHas(C), false);
  status.v = 128; assert.throws(() => h.mainlineHas(C));
  assert.equal(loadHandoffs(join(dir, "missing"), snap), null);
});

// ── the producer ─────────────────────────────────────────────────────────────
test("planEmit: builds a validating record, prints commands, and refuses what the validator refuses", () => {
  const binding = { repository: REPO, taskId: "issue:7", taskSha256: rev(7), startingCommit: C, routeSha256: R64 };
  const ok = planEmit({ binding, reason: "third-attempt", dir: "out", repository: REPO, mainlineHas: () => true });
  assert.equal(ok.ok, true);
  assert.equal(ok.file, join("out", "issue-7.json"));
  assert.ok(ok.commands.every((c) => typeof c === "string"));
  assert.equal(validateHandoff(ok.record, ctx()).ok, true);
  for (const [b, reason, mh, tok] of [
    [binding, "ok to build", () => true, "bad-reason"],
    [{ ...binding, extra: 1 }, "third-attempt", () => true, null],
    [{ ...binding, startingCommit: "x" }, "third-attempt", () => true, "bad-starting-commit"],
    [binding, "third-attempt", () => false, "starting-commit-not-on-mainline"],
    [null, "third-attempt", () => true, "bad-task-id"],
  ]) {
    const p = planEmit({ binding: b, reason, dir: "out", repository: REPO, mainlineHas: mh });
    if (tok) assert.deepEqual([p.ok, p.token], [false, tok]); else assert.equal(p.ok, true);
  }
});

test("emit CLI: writes only with the flag, never overwrites, and does not touch git", () => {
  const dir = mkdtempSync(join(tmpdir(), "emit-"));
  const out = join(dir, "out");
  writeFileSync(join(dir, "b.json"), JSON.stringify({ repository: REPO, taskId: "issue:7", taskSha256: rev(7), startingCommit: C, routeSha256: R64 }));
  const run = (...a) => spawnSync(process.execPath, ["scripts/cloud-handoff-emit.mjs", ...a], { encoding: "utf8" });
  assert.equal(run("--binding", join(dir, "b.json"), "--reason", "third-attempt").status, 2);   // no --emit-handoff: refused, nothing written
  assert.equal(existsSync(out), false);
  const r = run("--binding", join(dir, "b.json"), "--reason", "third-attempt", "--emit-handoff", out);
  assert.equal(r.status, 3); // C is not a real commit in this repo's mainline: fail closed, nothing written
  assert.equal(existsSync(join(out, "issue-7.json")), false);
});

// ── formatters ───────────────────────────────────────────────────────────────
test("claim comment mirror, RESULT and release lines are exact and refuse bad input", () => {
  const f = { issue: 7, claimSha: "e".repeat(40), handoffId: H64, taskSha256: R64, base: C, session: "https://claude.ai/code/session_01ABC", leaseEnd: "2026-11-28T12:00:00Z" };
  assert.equal(formatClaimComment(f), `CLOUD-CLAIM issue:7 claim=${"e".repeat(40)} handoff=${H64} task=${R64} base=${C} session=https://claude.ai/code/session_01ABC lease-end=2026-11-28T12:00:00Z`);
  for (const bad of [{ issue: 0 }, { claimSha: "e".repeat(39) }, { handoffId: "x" }, { taskSha256: "x" }, { base: "G".repeat(40) }, { session: "https://evil.example/s" }, { session: "https://claude.ai/code/session_x\n" }, { leaseEnd: "tomorrow" }]) {
    assert.throws(() => formatClaimComment({ ...f, ...bad }), TypeError);
  }
  assert.equal(formatResult({ issue: 7, pr: 12, merged: C }), `RESULT issue:7 pr=12 merged=${C}`);
  assert.deepEqual(parseResult(`RESULT issue:7 pr=12 merged=${C}`), { issue: 7, pr: 12, merged: C });
  for (const line of [`RESULT issue:7 pr=12 merged=${C} `, `RESULT issue:7 pr=12`, `result issue:7 pr=12 merged=${C}`, `RESULT issue:7 pr=0 merged=${C}`]) assert.equal(parseResult(line), null);
  assert.throws(() => formatResult({ issue: 7, pr: 12, merged: "abc" }), TypeError);
  assert.throws(() => formatResult({ issue: 7, merged: C }), TypeError);
  assert.equal(formatRelease({ issue: 7, reason: "build-failed" }), "RELEASED issue:7 reason=build-failed");
  assert.deepEqual(parseRelease("RELEASED issue:7 reason=gate-failed"), { issue: 7, reason: "gate-failed" });
  assert.equal(parseRelease("RELEASED issue:7 reason=because"), null);
  assert.throws(() => formatRelease({ issue: 7, reason: "because" }), TypeError);
});
