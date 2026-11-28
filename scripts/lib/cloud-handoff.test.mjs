import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  buildHandoff, validateHandoff, offerFor, issueTaskSha256, formatClaimComment, formatResult, formatRelease,
  parseResult, parseRelease, parseClaimComment, parseHandoffText, handoffText, handoffSubject, escapeControls, handoffIdOf, REASONS,
} from "./cloud-handoff.mjs";
import { inspectCloudIssueIntake, loadMainlineHandoffs, resolveIssueTask, claim } from "../work-queue.mjs";
import { planEmit } from "../cloud-handoff-emit.mjs";

const REPO = "DanFashauer/SignalGrid-Review-Hub";
const C = "c".repeat(40), H64 = "a".repeat(64), R64 = "b".repeat(64);
const issueRow = (n, labels = [], extra = {}) => ({
  number: n, state: "open", title: `t${n}`, body: `b${n}`, labels: labels.map((name) => ({ name })),
  repository_url: `https://api.github.com/repos/${REPO}`, url: `https://api.github.com/repos/${REPO}/issues/${n}`, ...extra,
});
const rev = (n) => issueTaskSha256(issueRow(n));
const RELEASED = { disposition: "released", privacyReject: false, retryForbidden: false, readbackOnly: false };
const mk = (over = {}, n = 7) => buildHandoff({ attempt: RELEASED, repository: REPO, taskId: `issue:${n}`, taskSha256: rev(n), startingCommit: C, routeSha256: R64, reason: "not-local-publishable", ...over });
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
  assert.equal(offerFor({ state: "needs-qualified-handoff", handoffs: [{ record: mk() }], ctx: ctx() }).offered, true);
  assert.deepEqual(offerFor({ state: "needs-qualified-handoff", handoffs: [], ctx: ctx() }), { offered: false, token: "no-handoff" });
  assert.deepEqual(offerFor({ state: "needs-qualified-handoff", handoffs: [{ unreadable: true }], ctx: ctx() }), { offered: false, token: "handoff-unreadable" });
  assert.deepEqual(offerFor({ state: "needs-qualified-handoff", handoffs: [{}], ctx: ctx() }), { offered: false, token: "handoff-unreadable" });
  assert.equal(offerFor({ state: "held", handoffs: [{ record: mk() }], ctx: ctx() }).token, "claim-held");
  assert.equal(offerFor({ state: "completed", handoffs: [{ record: mk() }], ctx: ctx() }).token, "already-completed");
  assert.equal(offerFor({ state: "existing-pr", handoffs: [{ record: mk() }], ctx: ctx() }).token, "pr-exists");
  // property: any single mutation of a valid record, by adding an unknown key anywhere or breaking any field, is never offered
  const base = mk();
  const mutants = [];
  for (const path of [[], ["binding"], ["originalAttempt"]]) {
    const m = structuredClone(base); (path.length ? m[path[0]] : m).mystery = "yes"; mutants.push(m);
  }
  for (const k of Object.keys(base)) { const m = structuredClone(base); m[k] = k === "binding" || k === "originalAttempt" ? {} : null; mutants.push(m); }
  for (const k of Object.keys(base.binding)) { const m = structuredClone(base); m.binding[k] = 42; mutants.push(m); }
  for (const k of Object.keys(base.originalAttempt)) { const m = structuredClone(base); m.originalAttempt[k] = "released!"; mutants.push(m); }
  for (const m of mutants) assert.equal(offerFor({ state: "needs-qualified-handoff", handoffs: [{ record: m }], ctx: ctx() }).offered, false);
});

// ── the consumer: work-queue cloud-intake ────────────────────────────────────
const fakeForge = () => ({ read: () => null, mainline: () => ({ sha: "m".repeat(40), tree: "t".repeat(40) }), list: () => [] });
const intake = (issues, byIssue, mainlineHas = () => true) =>
  // byIssue entries are [issue, entry] pairs; each becomes a one-entry list
  
  inspectCloudIssueIntake({ repository: REPO, issues }, fakeForge(), 0, byIssue === undefined ? undefined : { byIssue: new Map(byIssue.map(([n, e]) => [n, Array.isArray(e) ? e : [e]])), mainlineHas });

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

// ── provenance: handoffs come from mainline lane mail only ───────────────────
const MAIN = "refs/remotes/origin/SignalGrid_Alpha";
const message = (n, rec, over = {}) => JSON.stringify({ schemaVersion: 2, id: `mac-cloud-handoff-issue-${n}`, from: "mac", to: "cloud", subject: handoffSubject(rec), body: handoffText(rec), sentAt: "2026-11-28T00:00:00.000Z", ...over });
const MAC_COMMIT = "Lane mail (mac): send mac-cloud-handoff-issue-7\x1fSubmitted by scripts/lane-deliver.mjs from a worktree at origin/SignalGrid_Alpha abc.\x1e";
// a fake git over a mainline tree: files = { name: text }, adds = { name: log text }, ancestors = Set of shas
function fakeGit({ files = {}, adds = {}, ancestors = new Set([C]), treeStatus = 0 } = {}) {
  return (args) => {
    if (args[0] === "ls-tree") return { status: treeStatus, stdout: Object.keys(files).map((f) => `artifacts/lane-messages/${f}`).join("\n") };
    if (args[0] === "show") { const f = args[1].replace(`${MAIN}:artifacts/lane-messages/`, ""); return f in files ? { status: 0, stdout: files[f] } : { status: 128, stdout: "" }; }
    if (args[0] === "log") { const f = args.at(-1).replace("artifacts/lane-messages/", ""); return { status: 0, stdout: adds[f] ?? "" }; }
    if (args[0] === "merge-base") return { status: ancestors.has(args[2]) ? 0 : 1, stdout: "" };
    return { status: 128, stdout: "" };
  };
}
const FILE7 = "mac-cloud-handoff-issue-7.json";

test("provenance: a handoff added by a Mac-lane delivery commit on mainline is read and offered", () => {
  const h = loadMainlineHandoffs({ git: fakeGit({ files: { [FILE7]: message(7, mk()) }, adds: { [FILE7]: MAC_COMMIT } }) });
  assert.equal(h.byIssue.get(7)[0].record.binding.taskId, "issue:7");
  assert.equal(h.mainlineHas(C), true);
  assert.equal(intake([issueRow(7)], [...h.byIssue]).offers.length, 0 + (intake([issueRow(7)], [...h.byIssue], h.mainlineHas).offers.length));
  assert.equal(intake([issueRow(7)], [...h.byIssue], h.mainlineHas).offers.length, 1);
});

test("provenance: a file added by a cloud-lane commit, or by an unknown commit, is not offered", () => {
  for (const log of ["Lane mail (cloud): send x\x1fSubmitted by scripts/lane-deliver.mjs\x1e", "Add file\x1fbody\x1e", "", MAC_COMMIT + MAC_COMMIT]) {
    const h = loadMainlineHandoffs({ git: fakeGit({ files: { [FILE7]: message(7, mk()) }, adds: { [FILE7]: log } }) });
    const r = intake([issueRow(7)], [...h.byIssue], h.mainlineHas);
    assert.deepEqual(r.offers, [], JSON.stringify(log));
    assert.deepEqual(r.notOffered.map((x) => x.token), ["handoff-not-from-mac-lane"]);
  }
});

test("provenance: an untracked file or a file only on another branch is not in mainline's tree, so there is nothing to read", () => {
  const h = loadMainlineHandoffs({ git: fakeGit({ files: {} }) });
  assert.equal(h.byIssue.size, 0);
  assert.deepEqual(intake([issueRow(7, ["cloud:build"])], [...h.byIssue], h.mainlineHas).offers, []);
  assert.equal(loadMainlineHandoffs({ git: fakeGit({ treeStatus: 128 }) }), null);
});

test("provenance: wrong sender, wrong addressee, wrong subject, bad body, duplicate key and oversize are unreadable", () => {
  const rec = mk();
  const dup = handoffText(rec).replace('"disposition":"released"', '"disposition":"rejected","disposition":"released"');
  for (const m of [message(7, rec, { from: "cloud" }), message(7, rec, { to: "mac" }), message(7, rec, { subject: "ok to build" }), message(7, rec, { body: `${handoffText(rec)} ` }),
    message(7, rec, { body: dup }), message(7, rec, { body: "x".repeat(70000) }), "{not json"]) {
    const h = loadMainlineHandoffs({ git: fakeGit({ files: { [FILE7]: m }, adds: { [FILE7]: MAC_COMMIT } }) });
    assert.deepEqual(h.byIssue.get(7), [{ unreadable: true }]);
  }
  assert.equal(parseHandoffText(dup), null);
  assert.deepEqual(parseHandoffText(handoffText(rec)), rec);
});

test("provenance: two valid handoffs for one issue are ambiguous and offer nothing", () => {
  const a = mk(), b = mk({ reason: "third-attempt" });
  const r = intake([issueRow(7)], [[7, [{ record: a }, { record: b }]]]);
  assert.deepEqual(r.notOffered.map((x) => x.token), ["handoff-ambiguous"]);
  assert.equal(intake([issueRow(7)], [[7, [{ record: a }, { record: mk({ taskSha256: H64 }) }]]]).offers.length, 1);
});

// ── B2: the real claim ───────────────────────────────────────────────────────
function claimForge() {
  const commits = new Map(), refs = new Map(); let n = 0;
  return {
    mainline: () => ({ sha: "m".repeat(40), tree: "t".repeat(40) }),
    read: (name) => { const sha = refs.get(name); return sha ? { sha, message: commits.get(sha).message, date: new Date(commits.get(sha).at).toISOString() } : null; },
    commit: (message, tree, parent) => { const sha = String(++n).padStart(40, "0"); commits.set(sha, { message, parent, at: 0 }); return sha; },
    commitDate: (sha) => new Date(commits.get(sha).at).toISOString(),
    createRef: (name, sha) => { if (refs.has(name)) throw Object.assign(new Error("422"), { status: 422 }); refs.set(name, sha); },
    fastForward: (name, sha) => { refs.set(name, sha); },
  };
}
test("claim: issue:N is claimable only through a handoff that validates at claim time, and the real claim succeeds", () => {
  const row = issueRow(7, ["cloud:build"]);
  const good = { byIssue: new Map([[7, [{ record: mk() }]]]), mainlineHas: () => true };
  const r = resolveIssueTask({ issue: 7, getIssue: () => row, handoffs: good });
  assert.equal(r.ok, true);
  const c = claim({ tasks: [r.task], lane: "cloud-claude", taskId: "issue:7", forge: claimForge() });
  assert.equal(c.ok, true);
  assert.equal(c.task.id, "issue:7");
  // refusals
  const no = (over) => resolveIssueTask({ issue: 7, getIssue: () => row, handoffs: good, ...over });
  assert.equal(no({ handoffs: null }).ok, false);
  assert.equal(no({ handoffs: { byIssue: new Map(), mainlineHas: () => true } }).ok, false);
  assert.equal(no({ getIssue: () => issueRow(7, [], { body: "edited since" }) }).ok, false);   // revision moved after intake
  assert.equal(no({ getIssue: () => issueRow(7, [], { state: "closed" }) }).ok, false);
  assert.equal(no({ getIssue: () => issueRow(7, [], { pull_request: {} }) }).ok, false);
  assert.equal(no({ getIssue: () => { throw new Error("502"); } }).ok, false);
  assert.equal(no({ getIssue: () => issueRow(8) }).ok, false);
  assert.equal(no({ handoffs: { ...good, mainlineHas: () => false } }).ok, false);
});

// ── survivors from review: intake must not fall back to the record ───────────
test("intake: an unreadable issue revision never falls back to the record's own taskSha256, and the repository is never taken from the record", () => {
  const noTitle = issueRow(7, [], { title: undefined });
  const r = intake([noTitle], [[7, { record: mk() }]]);
  assert.deepEqual(r.notOffered.map((x) => x.token), ["handoff-refused:task-revision-mismatch"]);
  const foreign = mk({ repository: "other/forge" });
  assert.deepEqual(intake([issueRow(7)], [[7, { record: foreign }]]).notOffered.map((x) => x.token), ["handoff-refused:repository-mismatch"]);
});

test("offerFor: only the allow-listed states can be offered; unknown states are not", () => {
  for (const st of [undefined, "weird", "released", null, ""]) assert.equal(offerFor({ state: st, handoffs: [{ record: mk() }], ctx: ctx() }).token, "state-not-claimable");
  for (const st of ["needs-qualified-handoff", "needs-explicit-handoff"]) assert.equal(offerFor({ state: st, handoffs: [{ record: mk() }], ctx: ctx() }).offered, true);
});

test("validator refuses instead of throwing on a hostile object", () => {
  const proxy = new Proxy({}, { ownKeys() { throw new Error("boom"); }, getPrototypeOf() { throw new Error("boom"); } });
  assert.doesNotThrow(() => validateHandoff(proxy, ctx()));
  assert.equal(validateHandoff(proxy, ctx()).ok, false);
  assert.equal(validateHandoff(mk(), { ...ctx(), issue: new Proxy({}, { get() { throw new Error("boom"); } }) }).ok, false);
});

test("the original attempt is read from the record, never assumed", () => {
  for (const [a, token] of [
    [{ ...RELEASED, privacyReject: true }, "attempt-privacy-reject"], [{ ...RELEASED, retryForbidden: true }, "attempt-retry-forbidden"],
    [{ ...RELEASED, readbackOnly: true }, "attempt-readback-only"], [{ ...RELEASED, disposition: "failed" }, "attempt-not-released"],
    [undefined, "bad-attempt"], [{}, "bad-attempt"],
  ]) refused(mk({ attempt: a }), token);
});

// ── the producer ─────────────────────────────────────────────────────────────
test("planEmit: builds a validating record, prints commands, and refuses what the validator refuses", () => {
  const binding = { repository: REPO, taskId: "issue:7", taskSha256: rev(7), startingCommit: C, routeSha256: R64 };
  const ok = planEmit({ binding, attempt: RELEASED, reason: "third-attempt", dir: "out", repository: REPO, mainlineHas: () => true });
  assert.equal(ok.ok, true);
  assert.equal(ok.file, join("out", "issue-7.json"));
  assert.ok(ok.commands.every((c) => typeof c === "string" && c.includes("lane:deliver send")));
  for (const a of [{ ...RELEASED, privacyReject: true }, { ...RELEASED, disposition: "retry-forbidden" }, undefined]) assert.equal(planEmit({ binding, attempt: a, reason: "third-attempt", dir: "out", repository: REPO, mainlineHas: () => true }).ok, false);
  assert.equal(validateHandoff(ok.record, ctx()).ok, true);
  for (const [b, reason, mh, tok] of [
    [binding, "ok to build", () => true, "bad-reason"],
    [{ ...binding, extra: 1 }, "third-attempt", () => true, "bad-binding-keys"],
    [{ ...binding, privacy: "reject" }, "third-attempt", () => true, "bad-binding-keys"],
    [{ ...binding, startingCommit: "x" }, "third-attempt", () => true, "bad-starting-commit"],
    [binding, "third-attempt", () => false, "starting-commit-not-on-mainline"],
    [null, "third-attempt", () => true, "bad-binding"],
  ]) {
    const p = planEmit({ binding: b, attempt: RELEASED, reason, dir: "out", repository: REPO, mainlineHas: mh });
    assert.deepEqual([p.ok, p.token], [false, tok]);
  }
});

test("emit CLI: needs every flag, refuses unreachable ancestry, and never overwrites", () => {
  const dir = mkdtempSync(join(tmpdir(), "emit-"));
  const out = join(dir, "out");
  writeFileSync(join(dir, "b.json"), JSON.stringify({ repository: REPO, taskId: "issue:7", taskSha256: rev(7), startingCommit: C, routeSha256: R64 }));
  writeFileSync(join(dir, "a.json"), JSON.stringify(RELEASED));
  const run = (...a) => spawnSync(process.execPath, ["scripts/cloud-handoff-emit.mjs", ...a], { encoding: "utf8" });
  assert.equal(run("--binding", join(dir, "b.json"), "--reason", "third-attempt").status, 2);   // no --attempt / --emit-handoff
  assert.equal(existsSync(out), false);
  const r = run("--binding", join(dir, "b.json"), "--attempt", join(dir, "a.json"), "--reason", "third-attempt", "--emit-handoff", out);
  assert.equal(r.status, 3); // C is not on this repo's mainline: fail closed, nothing written
  assert.equal(existsSync(join(out, "issue-7.json")), false);
  assert.doesNotMatch(r.stderr, /\n\s+at /); // a refusal, not a stack trace
});

// ── formatters ───────────────────────────────────────────────────────────────
test("claim comment mirror, RESULT and release lines are exact and refuse bad input", () => {
  const f = { issue: 7, claimSha: "e".repeat(40), handoffId: H64, taskSha256: R64, base: C, session: "https://claude.ai/code/session_01ABC", leaseEnd: "2026-11-28T12:00:00Z" };
  assert.equal(formatClaimComment(f), `CLOUD-CLAIM issue:7 claim=${"e".repeat(40)} handoff=${H64} task=${R64} base=${C} session=https://claude.ai/code/session_01ABC lease-end=2026-11-28T12:00:00Z`);
  for (const bad of [{ issue: 0 }, { claimSha: "e".repeat(39) }, { handoffId: "x" }, { taskSha256: "x" }, { base: "G".repeat(40) }, { session: "https://evil.example/s" }, { session: "https://claude.ai/code/session_x\n" }, { leaseEnd: "tomorrow" }]) {
    assert.throws(() => formatClaimComment({ ...f, ...bad }), TypeError);
  }
  assert.deepEqual(parseClaimComment(formatClaimComment(f)), { issue: 7, claimSha: f.claimSha, handoffId: H64, taskSha256: R64, base: C, session: f.session, leaseEnd: f.leaseEnd });
  assert.equal(parseClaimComment(`${formatClaimComment(f)} extra`), null);
  for (const bad of [{ leaseEnd: "2026-02-31T00:00:00Z" }, { leaseEnd: "2026-13-01T00:00:00Z" }, { claimSha: ["e".repeat(40)] }, { base: { toString: () => C } }]) assert.throws(() => formatClaimComment({ ...f, ...bad }), TypeError);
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
