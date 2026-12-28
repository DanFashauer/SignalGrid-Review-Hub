// Tests for the cloud handoff (#2735; ported from GitHub PR #2745 to GitLab mainline by #293): the pure record, the
// mainline-only Mac-delivery reader, the intake, the issue claim and the producer. Every git read runs against a
// TEMPORARY repository standing in for mainline, with commits shaped exactly as lane-deliver writes them and as
// GitLab's merge-request merge commit writes them (`Merge branch '<source>' into 'SignalGrid_Alpha'`, ending
// `See merge request <project>!N`) and as GitHub's pull-request merge commit writes them (`Merge pull request #N from
// <owner>/<branch>`); message files are written by the real
// scripts/lane-message.mjs, and the producer is fed route-runner's real output.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  validateHandoff, offerFor, issueTaskSha256, formatClaimComment, formatResult, formatRelease, parseClaimComment,
  parseResult, parseRelease, escapeControls, handoffIdOf, bindingFor, digest, handoffFromRoute, handoffEnvelope,
  parseHandoffMessage, readAttemptRecord, validInstant, REASONS, SCHEMA_VERSION,
} from "./cloud-handoff.mjs";
import { gitMainline, readHandoffFor, handoffSource, MAX_HANDOFF_BYTES } from "./cloud-handoff-source.mjs";
import { scratchGit, scratchGitEnv } from "./scratch-git.mjs";
import { inspectCloudIssueIntake, claimCloudIssue, readQueue, refName, parseClaim, main as queueMain } from "../work-queue.mjs";
import { createGitLabQueueForge } from "./gitlab-queue-forge.mjs";
import { planEmit, main as emitMain, shellQuote, deliveryCommand } from "../cloud-handoff-emit.mjs";
import { loadRoutingTable, resolveRoute } from "./task-route.mjs";
import { controlledRoute, fixtureForge } from "../mac/local-brain/test/route-runner-fixture.mjs";
import { runNext } from "../mac/local-brain/route-runner.mjs";
import { GITLAB } from "./forge.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const REPO = GITLAB.path;
const C40 = "c".repeat(40), R64 = "b".repeat(64);
const table = loadRoutingTable();

// ── pure fixtures ────────────────────────────────────────────────────────────
const issueRow = (n, labels = [], extra = {}) => ({
  project_id: GITLAB.projectId, iid: n, state: "opened", title: `t${n}`, description: `b${n}`, labels,
  web_url: `${GITLAB.web}/-/issues/${n}`, issue_type: "issue", confidential: false, ...extra,
});
const ineligibleIssueFields = [
  { confidential: true },
  { confidential: undefined },
  { confidential: "false" },
  { moved_to_id: 700001 },
  { issue_type: "incident" },
  { issue_type: undefined },
];
const taskRow = (n, over = {}) => ({ id: `issue:${n}`, status: "queued", priority: 5, scope: "scripts", dependencies: [], kind: "gate-or-proof", privacy: "public", ...over });
const released = (n) => ({ schemaVersion: 1, taskId: `issue:${n}`, disposition: "released", privacyReject: false, retryForbidden: false, readbackOnly: false });
const routeOf = (kind) => resolveRoute(table, kind, { reviewLane: "local-claude", localLlmAvailable: true, unavailableTiers: [], cloudBuildAvailable: true });
function produce(n = 7, over = {}) {
  const task = over.task ?? taskRow(n);
  const r = handoffFromRoute({ task, table, route: routeOf(task.kind), repository: REPO, head: C40, reason: "not-local-publishable",
    attempt: released(n), issue: issueRow(n), mainlineHas: () => true, ...over });
  assert.equal(r.ok, true, r.token);
  return r;
}
const mk = (n = 7, over) => structuredClone(produce(n, over).record);
const ctx = (over = {}, n = 7) => ({ repository: REPO, issue: { number: n, revisionSha256: issueTaskSha256(issueRow(n)) }, mainlineHas: () => true, ...over });
const refused = (rec, token, c = ctx()) => { const v = validateHandoff(rec, c); assert.equal(v.ok, false, `expected ${token}`); assert.equal(v.token, token); };
// re-seal: a hand-edited record with a recomputed id, so the test hits the intended check and not the id check
const seal = (rec) => ({ ...rec, handoffId: handoffIdOf(rec) });

for (const [change, fields, token] of [
  ["closed", { state: "closed" }, "issue-ineligible"],
  ["non-ordinary", { issue_type: "task" }, "issue-ineligible"],
  ["confidential", { confidential: true }, "issue-ineligible"],
  ["no visibility", { confidential: undefined }, "issue-ineligible"],
  ["moved", { moved_to_id: 8 }, "issue-ineligible"],
  ["different project", { project_id: 1 }, "issue-mismatch"],
  ["different URL", { web_url: `${GITLAB.web}/-/work_items/8` }, "issue-mismatch"],
]) {
  test(`producer eligibility refuses unchanged issue content with ${change} metadata`, () => {
    const issue = issueRow(7, [], fields);
    assert.equal(issueTaskSha256(issue), issueTaskSha256(issueRow(7)));
    const result = handoffFromRoute({
      task: taskRow(7), table, route: routeOf("gate-or-proof"), repository: REPO, head: C40,
      reason: "not-local-publishable", attempt: released(7), issue, mainlineHas: () => true,
    });
    assert.deepEqual({ ok: result.ok, token: result.token }, { ok: false, token });
  });
}

test("producer eligibility preserves the record across native issue URL aliases", () => {
  const standard = produce();
  const workItem = produce(7, { issue: issueRow(7, [], { web_url: `${GITLAB.web}/-/work_items/7`, moved_to_id: null }) });
  assert.equal(workItem.body, standard.body);
});

// ── git fixtures: a temporary repository standing in for mainline ───────────
const git = (dir, args) => { const r = scratchGit(dir, args); assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`); return r.stdout.trim(); };
const scrubbedGit = (cwd) => (args, { maxBuffer = 64 << 20 } = {}) => spawnSync("git", ["--no-replace-objects", ...args], { cwd, encoding: "buffer", maxBuffer, env: scratchGitEnv() });
const reader = (fx) => gitMainline({ cwd: fx.dir, git: scrubbedGit(fx.dir) });
let stampSerial = 0;
function repo() {
  const dir = mkdtempSync(join(tmpdir(), "sg-handoff-"));
  git(dir, ["init", "-q", "-b", "SignalGrid_Alpha"]);
  writeFileSync(join(dir, "README"), "base\n");
  git(dir, ["add", "README"]); git(dir, ["commit", "-q", "-m", "base"]);
  const fx = { dir, publish: () => git(dir, ["update-ref", "refs/remotes/origin/SignalGrid_Alpha", git(dir, ["rev-parse", "SignalGrid_Alpha"])]) };
  fx.publish();
  return fx;
}
/** The message file exactly as scripts/lane-message.mjs writes it, into `dir`. */
function laneSend(dir, subject, body, lane = "mac") {
  const r = spawnSync(process.execPath, [join(ROOT, "scripts/lane-message.mjs"), "send", subject, body], { cwd: dir, encoding: "utf8", env: { ...scratchGitEnv(), SIGNALGRID_LANE_REPO: dir, SIGNALGRID_LANE: lane } });
  assert.equal(r.status, 0, r.stderr);
  const id = /wrote .*[\\/]([^\\/]+)\.json/.exec(r.stdout)[1];
  return `artifacts/lane-messages/${id}.json`;
}
/**
 * One delivery shaped as lane-deliver + GitLab write it: a topic branch lane/<lane>-mail-<stamp>-<hex> from mainline,
 * ONE commit titled "Lane mail (<lane>): send <id>" whose body lists the staged files, optional steward refreshes
 * ("Merge branch 'SignalGrid_Alpha' into <branch>"), then GitLab's merge-request merge commit on mainline:
 * "Merge branch '<branch>' into 'SignalGrid_Alpha'" ... "See merge request DanFashauer/signalgrid-review-hub!N".
 */
const mrMerge = (branch, n) => [`Merge branch '${branch}' into 'SignalGrid_Alpha'`, `See merge request DanFashauer/signalgrid-review-hub!${n}`];
/** GitHub's merge commit for the same pull request: the subject names the head's owner and branch, the body is the PR title. */
const prMerge = (owner, branch, n) => [`Merge pull request #${n} from ${owner}/${branch}`, "Lane mail (mac): a delivery"];
function deliver(fx, { files, lane = "mac", refresh = 0, mergeTitle, mergeTrailer, subject, bodyHead, extraInMerge, extraCommit = false, directToMain = false, publish = true, prFrom }) {
  const { dir } = fx;
  const branch = `lane/${lane}-mail-20261128-0000${String(stampSerial).padStart(2, "0")}Z-${(++stampSerial).toString(16).padStart(12, "0")}`;
  const base = git(dir, ["rev-parse", "SignalGrid_Alpha"]);
  if (!directToMain) git(dir, ["checkout", "-q", "-b", branch]);
  const paths = files(dir);
  git(dir, ["add", "--", ...paths]);
  const ids = paths.filter((p) => p.startsWith("artifacts/lane-messages/")).map((p) => p.split("/").pop().replace(/\.json$/, ""));
  const title = subject ?? `Lane mail (${lane}): ${ids.map((i) => `send ${i}`).join(", ")}`;
  const body = [bodyHead ?? `Submitted by scripts/lane-deliver.mjs from a worktree at origin/SignalGrid_Alpha ${base}.`, ...paths.map((p) => `  ${p}`)].join("\n");
  git(dir, ["commit", "-q", "-m", title, "-m", body]);
  if (extraCommit) { writeFileSync(join(dir, "after-delivery.txt"), "x\n"); git(dir, ["add", "after-delivery.txt"]); git(dir, ["commit", "-q", "-m", "a later commit on the topic branch"]); }
  if (!directToMain) {
    for (let i = 0; i < refresh; i++) {
      git(dir, ["checkout", "-q", "SignalGrid_Alpha"]);
      writeFileSync(join(dir, `unrelated-${stampSerial}-${i}.txt`), `${i}\n`);
      git(dir, ["add", "."]); git(dir, ["commit", "-q", "-m", `unrelated mainline work ${i}`]);
      git(dir, ["checkout", "-q", branch]);
      git(dir, ["merge", "-q", "--no-ff", "-m", `Merge branch 'SignalGrid_Alpha' into ${branch}`, "SignalGrid_Alpha"]);
    }
    git(dir, ["checkout", "-q", "SignalGrid_Alpha"]);
    const [defTitle, defTrailer] = prFrom === undefined ? mrMerge(branch, 100 + stampSerial) : prMerge(prFrom, branch, 100 + stampSerial);
    const msg = ["-m", mergeTitle ?? defTitle, ...(mergeTrailer === null ? [] : ["-m", mergeTrailer ?? defTrailer])];
    if (extraInMerge) {
      git(dir, ["merge", "-q", "--no-ff", "--no-commit", branch]);
      writeFileSync(join(dir, extraInMerge), "smuggled\n");
      git(dir, ["add", extraInMerge]);
      git(dir, ["commit", "-q", ...msg]);
    } else git(dir, ["merge", "-q", "--no-ff", ...msg, branch]);
  }
  if (publish) fx.publish();
  return { branch, paths };
}
/** The full Mac path: produce a handoff, write it with lane-message.mjs, deliver it, publish mainline. */
function macHandoff(fx, n = 7, over = {}, how = {}) {
  const p = produce(n, { head: git(fx.dir, ["rev-parse", "SignalGrid_Alpha"]), ...over });
  const { paths } = deliver(fx, { files: (dir) => [laneSend(dir, p.subject, p.body)], ...how });
  return { ...p, path: paths[0] };
}
const noClaims = { read: () => null };

// ── the record ───────────────────────────────────────────────────────────────
test("a produced handoff validates, and its id, subject and message id are fixed by its content", () => {
  const p = produce();
  const v = validateHandoff(p.record, ctx());
  assert.equal(v.ok, true, v.token);
  assert.equal(v.handoff.issue, 7);
  assert.equal(v.handoff.scope, "scripts");
  assert.equal(p.record.schemaVersion, SCHEMA_VERSION);
  assert.equal(p.subject, `cloud handoff issue:7 rev:${p.record.handoffId.slice(0, 12)}`);
  assert.equal(p.messageId, `mac-cloud-handoff-issue-7-rev-${p.record.handoffId.slice(0, 12)}`);
  assert.equal(p.body, JSON.stringify(p.record));
});

test("every reason in the closed vocabulary validates, anything else refuses", () => {
  for (const r of REASONS) assert.equal(validateHandoff(seal({ ...mk(), reason: r }), ctx()).ok, true, r);
  for (const r of ["ok to build", "", null, 3, "Not-Local-Publishable", "third-attempt "]) refused(seal({ ...mk(), reason: r }), "bad-reason");
});

test("attempt: anything but a clean released attempt refuses", () => {
  for (const d of ["privacy-reject", "retry-forbidden", "readback-only", "pending", "", "Released", "completed"]) {
    const rec = mk(); rec.originalAttempt.disposition = d; refused(seal(rec), "attempt-not-released");
  }
  const rec = mk(); rec.originalAttempt.disposition = 1; refused(seal(rec), "bad-attempt");
  for (const [flag, token] of [["privacyReject", "attempt-privacy-reject"], ["retryForbidden", "attempt-retry-forbidden"], ["readbackOnly", "attempt-readback-only"]]) {
    const r = mk(); r.originalAttempt[flag] = true; refused(seal(r), token);
    const s = mk(); s.originalAttempt[flag] = "false"; refused(seal(s), "bad-attempt");
  }
});

test("missing, extra and mistyped fields refuse at every level (unknown binding keys included)", () => {
  for (const k of ["schemaVersion", "handoffId", "binding", "task", "issueRevisionSha256", "reason", "originalAttempt"]) { const r = mk(); delete r[k]; refused(r, "missing-field"); }
  for (const k of ["repository", "taskId", "taskSha256", "startingCommit", "routeSha256"]) { const r = mk(); delete r.binding[k]; refused(r, "missing-field"); }
  for (const k of ["disposition", "privacyReject", "retryForbidden", "readbackOnly"]) { const r = mk(); delete r.originalAttempt[k]; refused(r, "missing-field"); }
  refused({ ...mk(), note: "ok to build" }, "extra-field");
  refused(seal({ ...mk(), binding: { ...mk().binding, privacy: "reject" } }), "extra-field");
  refused(seal({ ...mk(), originalAttempt: { ...mk().originalAttempt, why: "x" } }), "extra-field");
  refused(seal({ ...mk(), schemaVersion: 1 }), "bad-schema-version");
  refused(seal({ ...mk(), schemaVersion: "2" }), "bad-schema-version");
  for (const [k, v, t] of [["repository", "nope", "bad-repository"], ["repository", 5, "bad-repository"], ["taskId", "issue:0", "bad-task-id"], ["taskId", "pr:7", "bad-task-id"],
    ["taskId", "issue:1234567", "bad-task-id"], ["taskSha256", "A".repeat(64), "bad-task-sha256"], ["startingCommit", "c".repeat(39), "bad-starting-commit"],
    ["startingCommit", "C".repeat(40), "bad-starting-commit"], ["routeSha256", "z".repeat(64), "bad-route-sha256"]]) {
    const r = mk(); r.binding[k] = v; refused(seal(r), t);
  }
  for (const nonRecord of [null, undefined, "x", 3, [], [mk()]]) refused(nonRecord, "not-a-record");
  const proto = mk(); Object.setPrototypeOf(proto, { inherited: true }); refused(proto, "not-a-record");
  const acc = mk(); Object.defineProperty(acc, "reason", { get: () => "third-attempt", enumerable: true }); refused(acc, "not-a-record");
});

test("the task row: route-runner's digest must match, the row must be public, and its keys are closed", () => {
  const r = mk(); r.task.priority = 6; refused(seal(r), "task-sha256-mismatch");
  refused(seal({ ...mk(), task: { ...mk().task, note: "x" } }), "extra-field");
  const missing = mk(); delete missing.task.privacy; refused(seal(missing), "missing-field");
  const other = mk(); other.task.id = "issue:8"; refused(seal(other), "task-id-mismatch");
  for (const privacy of ["private", "unknown", null]) {
    const t = taskRow(7, { privacy });
    const rec = mk(); rec.task = t; rec.binding.taskSha256 = digest(t); refused(seal(rec), "task-not-public");
  }
  for (const scope of ["/abs", "../up", "a//b", ""]) {
    const t = taskRow(7, { scope }); const rec = mk(); rec.task = t; rec.binding.taskSha256 = digest(t); refused(seal(rec), "bad-task");
  }
  const withBody = taskRow(7, { body: "do the thing", files: ["scripts/x.mjs"], tests: [] });
  assert.equal(validateHandoff(produce(7, { task: withBody }).record, ctx()).ok, true, "body, files and tests are allowed task fields");
});

test("a handoff id that does not match the content refuses", () => {
  const r = mk(); r.reason = "third-attempt"; refused(r, "handoff-id-mismatch");
  refused({ ...mk(), handoffId: "d".repeat(64) }, "handoff-id-mismatch");
});

test("the issue revision: a stale, missing or unreadable revision refuses (a new revision needs a new handoff)", () => {
  refused(mk(), "issue-revision-mismatch", ctx({ issue: { number: 7, revisionSha256: issueTaskSha256(issueRow(7, [], { description: "edited" })) } }));
  for (const revisionSha256 of [null, undefined, "", "x"]) refused(mk(), "issue-revision-mismatch", ctx({ issue: { number: 7, revisionSha256 } }));
  assert.equal(issueTaskSha256({ ...issueRow(7), title: 5 }), null);
  assert.equal(issueTaskSha256({ ...issueRow(7), description: {} }), null);
});

test("a handoff for another issue or repository refuses; the context is the caller's", () => {
  refused(mk(), "issue-mismatch", ctx({ issue: { number: 8, revisionSha256: issueTaskSha256(issueRow(8)) } }));
  refused(mk(), "repository-mismatch", ctx({ repository: "other/repo" }));
  refused(mk(), "repository-mismatch", ctx({ repository: undefined }));
});

test("A: the handoff binds only the canonical GitLab project, even when caller and environment name another", () => {
  const record = mk();
  assert.equal(record.binding.repository, GITLAB.path);
  assert.equal(issueTaskSha256(issueRow(7)), digest({ number: 7, title: "t7", body: "b7" }));
  for (const repository of ["someone/else", "DanFashauer/SignalGrid-Review-Hub", `${GITLAB.path}/child`]) {
    const foreign = seal({ ...record, binding: { ...record.binding, repository } });
    refused(foreign, "bad-repository", ctx({ repository }));
    assert.deepEqual(handoffFromRoute({ task: taskRow(7), table, route: routeOf("gate-or-proof"), repository,
      head: C40, reason: "not-local-publishable", attempt: released(7), issue: issueRow(7), mainlineHas: () => true }),
    { ok: false, token: "bad-repository" });
  }
  const out = spawnSync(process.execPath, ["--input-type=module", "-e", `
    const { validateHandoff } = await import(${JSON.stringify(new URL("./cloud-handoff.mjs", import.meta.url).href)});
    const { inspectCloudIssueIntake } = await import(${JSON.stringify(new URL("../work-queue.mjs", import.meta.url).href)});
    const record = ${JSON.stringify(record)};
    const context = ${JSON.stringify(ctx({ mainlineHas: undefined }))};
    context.mainlineHas = () => true;
    console.log(JSON.stringify({ handoff: validateHandoff(record, context),
      intake: inspectCloudIssueIntake({ repository: ${JSON.stringify(REPO)}, issues: [${JSON.stringify(issueRow(7, ["cloud:build"]))}] }, { read: () => null }) }));
  `], { encoding: "utf8", env: { ...process.env, SIGNALGRID_REPO: "someone/else" } });
  assert.equal(out.status, 0, out.stderr);
  const result = JSON.parse(out.stdout);
  assert.equal(result.handoff.ok, true);
  assert.equal(result.intake.ok, true, result.intake.why);
});

test("a startingCommit that is not an ancestor of mainline refuses; an unverifiable answer refuses too", () => {
  refused(mk(), "starting-commit-not-on-mainline", ctx({ mainlineHas: () => false }));
  for (const has of [() => undefined, () => 1, () => "true", () => { throw new Error("x"); }, undefined]) refused(mk(), "mainline-unverifiable", ctx({ mainlineHas: has }));
});

test("control characters anywhere refuse, in values and in keys", () => {
  const r = mk(); r.task.body = "fine\u202etxt"; refused(seal(r), "control-characters-or-non-data");
  refused({ ...mk(), ["x\u0000"]: 1 }, "control-characters-or-non-data");
  const n = mk(); n.task.priority = Infinity; refused(n, "control-characters-or-non-data");
});

test("a throwing proxy, a cyclic value or a hostile getter makes the validator refuse, never throw", () => {
  const throwing = new Proxy(mk(), { getPrototypeOf() { throw new Error("boom"); }, ownKeys() { throw new Error("boom"); } });
  assert.doesNotThrow(() => validateHandoff(throwing, ctx()));
  assert.equal(validateHandoff(throwing, ctx()).ok, false);
  const inner = mk(); inner.task = new Proxy(inner.task, { ownKeys() { throw new Error("boom"); } });
  assert.equal(validateHandoff(inner, ctx()).ok, false);
  const cyc = mk(); cyc.task.dependencies = []; cyc.task.dependencies.push(cyc.task.dependencies);
  assert.equal(validateHandoff(cyc, ctx()).ok, false);
  const hostileCtx = { get repository() { throw new Error("boom"); } };
  assert.deepEqual(validateHandoff(mk(), hostileCtx), { ok: false, token: "unreadable-record" });
});

test("the validator is pure: same input, same answer, no mutation of the record", () => {
  const r = mk(); const before = JSON.stringify(r);
  const a = validateHandoff(r, ctx()), b = validateHandoff(r, ctx());
  assert.deepEqual(a, b); assert.equal(JSON.stringify(r), before);
});

// ── the envelope: strict parse ───────────────────────────────────────────────
test("parseHandoffMessage: exact lane-message bytes only; duplicate keys, reformatting and a wrong sender refuse", () => {
  const p = produce();
  const dir = mkdtempSync(join(tmpdir(), "sg-env-"));
  const path = laneSend(dir, p.subject, p.body);
  const text = readFileSync(join(dir, path), "utf8");
  const name = path.split("/").pop();
  assert.equal(parseHandoffMessage(text, name, 7).ok, true);
  const env = JSON.parse(text);
  const dupEnvelope = text.replace(`"from": "mac",`, `"from": "cloud",\n  "from": "mac",`);
  assert.equal(parseHandoffMessage(dupEnvelope, name, 7).token, "handoff-not-canonical");
  const dupBody = `${JSON.stringify({ ...env, body: p.body.replace(`"disposition":"released"`, `"disposition":"rejected","disposition":"released"`) }, null, 2)}\n`;
  assert.equal(parseHandoffMessage(dupBody, name, 7).token, "handoff-not-canonical");
  assert.equal(parseHandoffMessage(JSON.stringify(env), name, 7).token, "handoff-not-canonical");
  assert.equal(parseHandoffMessage(`${JSON.stringify({ ...env, from: "cloud" }, null, 2)}\n`, name, 7).token, "handoff-envelope");
  assert.equal(parseHandoffMessage(`${JSON.stringify({ ...env, to: "mac" }, null, 2)}\n`, name, 7).token, "handoff-envelope");
  assert.equal(parseHandoffMessage(`${JSON.stringify({ ...env, sentAt: "2026-02-30T00:00:00.000Z" }, null, 2)}\n`, name, 7).token, "handoff-envelope");
  assert.equal(parseHandoffMessage(`${JSON.stringify({ ...env, supersedes: ["x"] }, null, 2)}\n`, name, 7).token, "handoff-envelope");
  assert.equal(parseHandoffMessage(`${JSON.stringify({ ...env, subject: "ok to build" }, null, 2)}\n`, name, 7).token, "handoff-envelope");
  assert.equal(parseHandoffMessage(text, name, 8).token, "handoff-envelope");
  assert.equal(parseHandoffMessage("{", name, 7).token, "handoff-unparseable");
  assert.equal(handoffEnvelope(1234567, p.record.handoffId), null, "an id lane-message would truncate is refused");
});

// ── B1: provenance (read only from mainline, only a Mac delivery) ───────────
test("B1: a Mac lane-deliver handoff merged by a GitLab merge request on mainline is read; with steward refreshes too", () => {
  const fx = repo();
  const p = macHandoff(fx, 7);
  const h = readHandoffFor(7, reader(fx));
  assert.equal(h.record?.handoffId, p.record.handoffId, JSON.stringify(h));
  assert.equal(h.path, p.path);
  const fx2 = repo();
  const p2 = macHandoff(fx2, 7, {}, { refresh: 2 });
  assert.equal(readHandoffFor(7, reader(fx2)).record?.handoffId, p2.record.handoffId);
});

test("B1: a Mac handoff merged by this repository's GitHub pull request is read; with steward refreshes too (#774)", () => {
  for (const refresh of [0, 2]) {
    const fx = repo();
    const p = macHandoff(fx, 7, {}, { prFrom: "DanFashauer", refresh });
    const h = readHandoffFor(7, reader(fx));
    assert.equal(h.record?.handoffId, p.record.handoffId, JSON.stringify(h));
  }
});

test("B1: an untracked file, a file committed only on another branch, and a mainline ref not yet published are not offered", () => {
  const fx = repo();
  const p = produce(7);
  laneSend(fx.dir, p.subject, p.body); // untracked, in the working tree
  assert.deepEqual(readHandoffFor(7, reader(fx)), { absent: true });
  git(fx.dir, ["checkout", "-q", "-b", "claude/elsewhere"]);
  git(fx.dir, ["add", "."]); git(fx.dir, ["commit", "-q", "-m", "Lane mail (mac): send x"]);
  git(fx.dir, ["checkout", "-q", "SignalGrid_Alpha"]);
  assert.deepEqual(readHandoffFor(7, reader(fx)), { absent: true }, "committed on a non-mainline branch");
  const fx2 = repo();
  macHandoff(fx2, 7, {}, { publish: false }); // merged on the local branch, but origin/SignalGrid_Alpha not moved
  assert.deepEqual(readHandoffFor(7, reader(fx2)), { absent: true });
  const missing = gitMainline({ cwd: fx.dir, ref: "refs/remotes/origin/nope", git: scrubbedGit(fx.dir) });
  assert.deepEqual(readHandoffFor(7, missing), { unreadable: true, token: "mainline-unreadable" });
});

test("B1: a file added by a cloud-lane delivery, a direct mainline commit, or a mislabelled merge is not a Mac delivery", () => {
  const cases = [
    ["cloud lane topic and subject", { lane: "cloud" }],
    ["mac subject on a cloud topic", { mergeTitle: "Merge branch 'lane/cloud-mail-20261128-000000Z-0123456789ab' into 'SignalGrid_Alpha'" }],
    ["cloud subject on a mac topic", { subject: "Lane mail (cloud): send x" }],
    ["subject that does not list the file", { subject: "Lane mail (mac): send something-else" }],
    ["not lane-deliver's body", { bodyHead: "Hand-written." }],
    ["pushed straight to mainline", { directToMain: true }],
    ["a claude/* branch merged", { mergeTitle: "Merge branch 'claude/cloud-handoff-2735' into 'SignalGrid_Alpha'" }],
    // GitLab-specific (#293): the merge must be a merge request INTO mainline, carrying GitLab's trailer.
    ["merged into another target", { mergeTitle: "Merge branch 'lane/mac-mail-20261128-000000Z-0123456789ab' into 'release'" }],
    ["no merge-request trailer (a local merge pushed up)", { mergeTrailer: null }],
    ["a trailer that is not GitLab's", { mergeTrailer: "See pull request DanFashauer/signalgrid-review-hub#9" }],
    // GitHub's form (#774): only this repository's owner, only a mac lane-deliver topic, and nothing added to the title.
    ["a pull request from another owner's repository", { prFrom: "someone-else" }],
    ["an owner that only starts like this one", { prFrom: "DanFashauer-evil" }],
    ["this owner in another case", { prFrom: "danfashauer" }],
    ["a pull request with no owner", { mergeTitle: "Merge pull request #9 from lane/mac-mail-20261128-000000Z-0123456789ab" }],
    ["a pull request of a cloud topic", { mergeTitle: "Merge pull request #9 from DanFashauer/lane/cloud-mail-20261128-000000Z-0123456789ab" }],
    ["a pull request of a claude/* branch", { mergeTitle: "Merge pull request #9 from DanFashauer/claude/cloud-handoff-2735" }],
    ["text after the branch name", { mergeTitle: "Merge pull request #9 from DanFashauer/lane/mac-mail-20261128-000000Z-0123456789ab and more" }],
  ];
  for (const [label, how] of cases) {
    const fx = repo();
    macHandoff(fx, 7, {}, how);
    assert.deepEqual(readHandoffFor(7, reader(fx)), { unreadable: true, token: "provenance-not-mac-delivery" }, label);
  }
});

test("B1: foreign files in the delivery or the merge, a later rewrite, a second add and a refresh from elsewhere refuse", () => {
  let fx = repo();
  const p = produce(7);
  deliver(fx, { files: (dir) => { const m = laneSend(dir, p.subject, p.body); mkdirSync(join(dir, "scripts"), { recursive: true }); writeFileSync(join(dir, "scripts/evil.mjs"), "x\n"); return [m, "scripts/evil.mjs"]; } });
  assert.equal(readHandoffFor(7, reader(fx)).token, "provenance-foreign-files");
  fx = repo();
  macHandoff(fx, 7, {}, { extraInMerge: "smuggled.txt" });
  assert.equal(readHandoffFor(7, reader(fx)).token, "provenance-foreign-files");
  fx = repo();
  const q = macHandoff(fx, 7);
  const file = join(fx.dir, q.path);
  const env = JSON.parse(readFileSync(file, "utf8")); env.sentAt = "2026-11-28T00:00:00.000Z";
  writeFileSync(file, `${JSON.stringify(env, null, 2)}\n`);
  git(fx.dir, ["add", "."]); git(fx.dir, ["commit", "-q", "-m", "rewrite"]); fx.publish();
  assert.equal(readHandoffFor(7, reader(fx)).token, "provenance-modified");
  fx = repo();
  const r = macHandoff(fx, 7);
  git(fx.dir, ["rm", "-q", r.path]); git(fx.dir, ["commit", "-q", "-m", "drop"]);
  deliver(fx, { files: (dir) => [laneSend(dir, r.subject, r.body)] });
  assert.equal(readHandoffFor(7, reader(fx)).token, "provenance-ambiguous");
});

test("B1: a symlink (dangling or not), an oversize file and two handoffs for one issue are unreadable", () => {
  let fx = repo();
  const p = produce(7);
  deliver(fx, { files: (dir) => { mkdirSync(join(dir, "artifacts/lane-messages"), { recursive: true }); const rel = `artifacts/lane-messages/${p.messageId}.json`; symlinkSync("../../nowhere.json", join(dir, rel)); return [rel]; } });
  assert.deepEqual(readHandoffFor(7, reader(fx)), { unreadable: true, token: "handoff-not-a-file" });
  fx = repo();
  deliver(fx, { files: (dir) => { mkdirSync(join(dir, "artifacts/lane-messages"), { recursive: true }); const rel = `artifacts/lane-messages/${p.messageId}.json`; writeFileSync(join(dir, rel), " ".repeat(MAX_HANDOFF_BYTES + 1)); return [rel]; } });
  assert.deepEqual(readHandoffFor(7, reader(fx)), { unreadable: true, token: "handoff-oversize" });
  fx = repo();
  macHandoff(fx, 7);
  macHandoff(fx, 7, { head: "d".repeat(40) });
  assert.deepEqual(readHandoffFor(7, reader(fx)), { unreadable: true, token: "handoff-ambiguous" });
});

test("B1: an absent message directory on mainline is 'no handoffs', not an error", () => {
  const fx = repo();
  const r = reader(fx);
  assert.deepEqual(r.list(), []);
  const out = inspectCloudIssueIntake({ repository: REPO, issues: [issueRow(7, ["cloud:build"])] }, noClaims, 0, handoffSource(r));
  assert.equal(out.ok, true);
  assert.deepEqual(out.offers, []);
  assert.deepEqual(out.notOffered, [{ id: "issue:7", issue: 7, token: "no-handoff" }]);
});

// ── intake ───────────────────────────────────────────────────────────────────
test("intake: only a Mac handoff on mainline is offered; a label or free text alone offers nothing", () => {
  const fx = repo();
  const p = macHandoff(fx, 7);
  const snapshot = { repository: REPO, issues: [issueRow(7), issueRow(8, ["cloud:build"]), issueRow(9, [], { description: "ok to build, no stop" }), issueRow(10, ["brain:ready", "brain:attempt-3"])] };
  const out = inspectCloudIssueIntake(snapshot, noClaims, 0, handoffSource(reader(fx)));
  assert.equal(out.ok, true);
  assert.deepEqual(out.offers, [{ id: "issue:7", issue: 7, handoffId: p.record.handoffId, reason: "not-local-publishable", claim: "node scripts/work-queue.mjs claim --lane cloud-claude --task issue:7" }]);
  assert.deepEqual(out.notOffered.map((x) => [x.id, x.token]), [["issue:8", "no-handoff"], ["issue:10", "no-handoff"]]);
  assert.equal(out.mainline, reader(fx).tip);
  assert.deepEqual(Object.keys(out.candidates[0]).sort(), ["id", "issue", "pr", "signal", "stale", "state"]);
});

test("intake skips newly ineligible issues with old handoffs before any lookup and still offers an ordinary sibling", () => {
  const fx = repo();
  macHandoff(fx, 7);
  macHandoff(fx, 8);
  const source = handoffSource(reader(fx));
  for (const fields of ineligibleIssueFields) {
    const handoffReads = [], claimReads = [];
    const issues = [issueRow(7, ["cloud:build"], fields), issueRow(8, [], { moved_to_id: null })];
    const out = inspectCloudIssueIntake({ repository: REPO, issues }, {
      read: (ref) => { claimReads.push(ref); return null; },
    }, 0, {
      ...source, readFor: (n, revision) => { handoffReads.push(n); return source.readFor(n, revision); },
    });
    assert.equal(out.ok, true, out.why);
    assert.deepEqual(out.candidates.map((x) => x.issue), [8]);
    assert.deepEqual(out.offers.map((x) => x.issue), [8]);
    assert.deepEqual(handoffReads, [8]);
    assert.deepEqual(claimReads, [refName("issue:8")]);
  }
});

function intakeClaimForge(replyOverrides = {}) {
  const project = { id: GITLAB.projectId, url: GITLAB.web };
  const firstRef = `refs/${refName("issue:6")}`;
  const firstSha = "a".repeat(40);
  const reads = [];
  let writes = 0;
  const unexpectedWrite = () => { writes++; throw new Error("intake must never write"); };
  const forge = createGitLabQueueForge({ project, base: "SignalGrid_Alpha", primitives: {
    readRef({ ref }) {
      reads.push(ref);
      return ref === firstRef ? { project, ref, state: "present", sha: firstSha } : { project, ref, state: "absent" };
    },
    readCommit({ sha }) {
      assert.equal(sha, firstSha);
      return { project, sha, parents: [], message: "fixture claim", tree: "invalid tree",
        date: "2026-12-13T20:00:00Z", clock: "server", ...replyOverrides };
    },
    createCommit: unexpectedWrite,
    createRef: unexpectedWrite,
    compareAndSwapRef: unexpectedWrite,
  } });
  return { forge, reads, writeCount: () => writes };
}

test("intake: one bound unreadable claim tree does not hide an independently qualified sibling", () => {
  const fx = repo();
  const handoff = macHandoff(fx, 7);
  macHandoff(fx, 6);
  const snapshot = { repository: REPO, issues: [issueRow(6), issueRow(7)] };
  const { forge, reads, writeCount } = intakeClaimForge();
  const out = inspectCloudIssueIntake(snapshot, forge, 0, handoffSource(reader(fx)));
  assert.equal(out.ok, true, out.why);
  assert.equal(out.claimStatus, "partial");
  assert.deepEqual(reads, [`refs/${refName("issue:6")}`, `refs/${refName("issue:7")}`]);
  assert.equal(out.candidates[0].state, "claim-state-unknown");
  assert.deepEqual(out.notOffered, [{ id: "issue:6", issue: 6, token: "claim-state-unknown" }]);
  assert.deepEqual(out.offers.map(({ id, handoffId }) => ({ id, handoffId })), [
    { id: "issue:7", handoffId: handoff.record.handoffId },
  ]);
  assert.throws(() => forge.read(refName("issue:6")), /invalid commit response/);
  assert.equal(readQueue([{ id: "issue:6" }, { id: "issue:7" }], forge, 0), null,
    "ordinary queue reads still require every claim to be readable");
  assert.equal(writeCount(), 0);
});

test("intake: an unbound commit or forge read failure does not publish partial offers", () => {
  const fx = repo();
  macHandoff(fx, 7);
  const snapshot = { repository: REPO, issues: [issueRow(6, ["cloud:build"]), issueRow(7)] };
  const source = handoffSource(reader(fx));
  for (const response of [
    { sha: "b".repeat(40) },
    { project: { id: GITLAB.projectId + 1, url: GITLAB.web } },
    { clock: "client" },
  ]) {
    const { forge, reads, writeCount } = intakeClaimForge(response);
    assert.deepEqual(inspectCloudIssueIntake(snapshot, forge, 0, source),
      { ok: false, why: "could not read the existing issue claims" });
    assert.deepEqual(reads, [`refs/${refName("issue:6")}`]);
    assert.equal(writeCount(), 0);
  }
  const forge = {
    read(ref) {
      if (ref === refName("issue:7")) throw new Error("claim parent tree is unreadable");
      return null;
    },
  };
  assert.deepEqual(inspectCloudIssueIntake(snapshot, forge, 0, source),
    { ok: false, why: "could not read the existing issue claims" });
});

test("intake (surviving mutant 1): an unreadable issue revision is not offered and never falls back to the record's hash", () => {
  const fx = repo();
  macHandoff(fx, 7);
  for (const bad of [{ title: 5 }, { description: { text: "x" } }]) {
    const out = inspectCloudIssueIntake({ repository: REPO, issues: [issueRow(7, [], bad)] }, noClaims, 0, handoffSource(reader(fx)));
    assert.deepEqual(out.offers, []);
    assert.deepEqual(out.notOffered, [{ id: "issue:7", issue: 7, token: "handoff-refused:issue-revision-mismatch" }]);
  }
  const edited = inspectCloudIssueIntake({ repository: REPO, issues: [issueRow(7, [], { description: "edited" })] }, noClaims, 0, handoffSource(reader(fx)));
  assert.equal(edited.notOffered[0].token, "handoff-refused:issue-revision-mismatch");
});

test("intake (surviving mutant 2): the repository is this checkout's, never the record's", () => {
  const fx = repo();
  const record = mk();
  record.binding.repository = "someone/else";
  const foreign = seal(record);
  const envelope = handoffEnvelope(7, foreign.handoffId);
  deliver(fx, { files: (dir) => [laneSend(dir, envelope.subject, JSON.stringify(foreign))] });
  const out = inspectCloudIssueIntake({ repository: REPO, issues: [issueRow(7)] }, noClaims, 0, handoffSource(reader(fx)));
  assert.deepEqual(out.offers, []);
  assert.deepEqual(out.notOffered, [{ id: "issue:7", issue: 7, token: "handoff-refused:bad-repository" }]);
});

test("A: intake accepts only numeric canonical GitLab project rows and refuses GitHub-shaped rows", () => {
  const inspect = (issue, repository = REPO) => inspectCloudIssueIntake({ repository, issues: [issue] }, noClaims, 0);
  const valid = inspect(issueRow(7, ["cloud:build"]));
  assert.equal(valid.ok, true, valid.why);
  assert.equal(valid.candidates[0].id, "issue:7");
  for (const extra of [
    { project_id: String(GITLAB.projectId) }, { project_id: GITLAB.projectId + 1 }, { project_id: undefined },
    { web_url: "https://gitlab.com/someone/else/-/issues/7" }, { web_url: `${GITLAB.web}-other/-/issues/7` },
    { web_url: `${GITLAB.web}/-/issues/8` }, { state: "open" }, { iid: "7" },
  ]) assert.equal(inspect(issueRow(7, ["cloud:build"], extra)).ok, false, JSON.stringify(extra));
  assert.equal(inspect({ number: 7, title: "t7", body: "b7", state: "open", labels: [],
    repository_url: "https://api.github.com/repos/DanFashauer/SignalGrid-Review-Hub",
    url: "https://api.github.com/repos/DanFashauer/SignalGrid-Review-Hub/issues/7" }).ok, false);
  assert.equal(inspect(issueRow(7), "someone/else").ok, false);
  const closed = inspect(issueRow(7, ["cloud:build"], { state: "closed" }));
  assert.equal(closed.ok, true, closed.why);
  assert.deepEqual(closed.candidates, []);
});

test("offerFor: only an allow-listed unclaimed state is offered; unknown states are never free", () => {
  const h = { record: mk() };
  for (const state of ["needs-qualified-handoff", "needs-explicit-handoff"]) assert.equal(offerFor({ state, handoff: h, ctx: ctx() }).offered, true, state);
  for (const [state, token] of [["held", "claim-held"], ["completed", "already-completed"], ["existing-pr", "pr-exists"], [undefined, "claim-state-unknown"], ["weird", "claim-state-unknown"], [null, "claim-state-unknown"]]) {
    assert.deepEqual(offerFor({ state, handoff: h, ctx: ctx() }), { offered: false, token });
  }
  assert.deepEqual(offerFor({ state: "needs-explicit-handoff", handoff: { absent: true }, ctx: ctx() }), { offered: false, token: "no-handoff" });
  assert.deepEqual(offerFor({ state: "needs-explicit-handoff", handoff: { unreadable: true, token: "handoff-oversize" }, ctx: ctx() }), { offered: false, token: "handoff-unreadable:handoff-oversize" });
  assert.deepEqual(offerFor({ state: "needs-explicit-handoff", handoff: { unreadable: true, token: "Free Text!" }, ctx: ctx() }), { offered: false, token: "handoff-unreadable" });
});

// ── B2: the claim, end to end ────────────────────────────────────────────────
function claimForge(tip) {
  const f = fixtureForge();
  return { ...f, mainline: () => ({ sha: tip, tree: "e".repeat(40) }), commitDate: () => null };
}
test("B2: claim --task issue:N succeeds only with a validating Mac handoff, re-read from mainline at claim time", () => {
  const fx = repo();
  const p = macHandoff(fx, 7);
  const r = reader(fx);
  const forge = claimForge(r.tip);
  const got = claimCloudIssue({ taskId: "issue:7", lane: "cloud-claude", issue: issueRow(7), source: handoffSource(r), forge, token: "t".repeat(32) });
  assert.equal(got.ok, true, got.why);
  assert.equal(got.handoff.handoffId, p.record.handoffId);
  const stored = parseClaim(forge.read(refName("issue:7")).message, "issue:7");
  assert.equal(stored.state, "claimed"); assert.equal(stored.lane, "cloud-claude");
  const again = claimCloudIssue({ taskId: "issue:7", lane: "cloud-claude", issue: issueRow(7), source: handoffSource(r), forge });
  assert.deepEqual([again.ok, again.why], [false, "task issue:7 is held"], "the git ref is the lock");
});

test("B: CLI issue claims use the verified handoff path before loading generic tasks", async () => {
  const fx = repo();
  macHandoff(fx, 7);
  const r = reader(fx);
  const argv = ["claim", "--lane", "cloud-claude", "--task", "issue:7"];
  let loads = 0, reads = 0;
  const lines = [], errors = [];
  const forge = claimForge(r.tip);
  const options = {
    forge, readIssue: (iid) => { reads++; return issueRow(iid); }, readMainline: () => r,
    load: async () => { loads++; return []; }, out: (line) => lines.push(line), err: (line) => errors.push(line),
  };
  assert.equal(await queueMain(argv, options), 0, [...lines, ...errors].join("\n"));
  assert.equal(JSON.parse(lines.at(-1)).task, "issue:7");
  assert.equal(parseClaim(forge.read(refName("issue:7")).message, "issue:7").state, "claimed");
  assert.equal(reads, 1);
  assert.equal(loads, 0, "issue claims never fall through to loadTasks/generic claim");
  for (const [over, token] of [
    [{ readIssue: () => issueRow(7, [], { description: "edited after offer" }) }, "issue-claim-refused:issue-revision-mismatch"],
    [{ readMainline: () => ({ ...r, list: () => [] }) }, "issue-claim-refused:no-handoff"],
    [{ forge: undefined }, "issue-claim-mainline-unreadable"],
  ]) {
    const fresh = claimForge(r.tip);
    lines.length = 0;
    assert.equal(await queueMain(argv, { ...options, forge: fresh, ...over }), 3, token);
    assert.equal(JSON.parse(lines.at(-1)).why, token);
    assert.equal(fresh.refs.size, 0, `${token}: no claim written`);
  }
  assert.equal(loads, 0);
});

test("claim rechecks native eligibility in the fresh row before reading an existing handoff or claim", async () => {
  const fx = repo();
  macHandoff(fx, 7);
  const r = reader(fx);
  const argv = ["claim", "--lane", "cloud-claude", "--task", "issue:7"];
  for (const fields of ineligibleIssueFields) {
    let issueReads = 0, handoffReads = 0, claimReads = 0;
    const forge = claimForge(r.tip);
    const lines = [];
    const code = await queueMain(argv, {
      forge: { ...forge, read: () => { claimReads++; return null; } },
      readIssue(iid) { issueReads++; return issueRow(iid, [], fields); },
      readMainline: () => ({ ...r, list() { handoffReads++; return []; } }),
      load: async () => { assert.fail("issue claims cannot load generic tasks"); },
      out: (line) => lines.push(JSON.parse(line)),
    });
    assert.equal(code, 3);
    assert.deepEqual(lines, [{ ok: false, why: "issue-claim-issue-ineligible", token: "issue-claim-issue-ineligible" }]);
    assert.deepEqual([issueReads, handoffReads, claimReads, forge.refs.size], [1, 0, 0, 0]);
  }
});

test("B2: every other issue claim refuses with a fixed token and writes nothing", () => {
  const fx = repo();
  macHandoff(fx, 7);
  const r = reader(fx);
  const src = handoffSource(r);
  const cases = [
    [{ lane: "mac-brain" }, "issue-claim-wrong-lane"],
    [{ lane: "codex" }, "issue-claim-wrong-lane"],
    [{ taskId: "issue:x" }, "issue-claim-bad-task"],
    [{ forge: claimForge("f".repeat(40)) }, "issue-claim-mainline-stale"],
    [{ forge: { ...claimForge(r.tip), mainline: () => { throw new Error("down"); } } }, "issue-claim-mainline-unreadable"],
    [{ source: handoffSource(gitMainline({ cwd: fx.dir, ref: "refs/remotes/origin/none", git: scrubbedGit(fx.dir) })) }, "issue-claim-mainline-unreadable"],
    [{ issue: null }, "issue-claim-issue-unreadable"],
    [{ issue: issueRow(8) }, "issue-claim-issue-unreadable"],
    [{ issue: issueRow(7, [], { project_id: GITLAB.projectId + 1 }) }, "issue-claim-issue-unreadable"],
    [{ issue: issueRow(7, [], { project_id: String(GITLAB.projectId) }) }, "issue-claim-issue-unreadable"],
    [{ issue: issueRow(7, [], { web_url: "https://gitlab.com/someone/else/-/issues/7" }) }, "issue-claim-issue-unreadable"],
    [{ issue: issueRow(7, [], { web_url: `${GITLAB.web}/-/issues/8` }) }, "issue-claim-issue-unreadable"],
    [{ issue: { number: 7, state: "open", title: "t7", body: "b7", repository_url: "https://api.github.com/repos/DanFashauer/SignalGrid-Review-Hub" } }, "issue-claim-issue-unreadable"],
    [{ issue: issueRow(7, [], { state: "open" }) }, "issue-claim-issue-not-open"],
    [{ issue: issueRow(7, [], { state: "closed" }) }, "issue-claim-issue-not-open"],
    [{ issue: issueRow(7, [], { description: "edited after the handoff" }) }, "issue-claim-refused:issue-revision-mismatch"],
    [{ taskId: "issue:8", issue: issueRow(8) }, "issue-claim-refused:no-handoff"],
    [{ source: { ...src, mainlineHas: () => false } }, "issue-claim-refused:starting-commit-not-on-mainline"],
  ];
  for (const [over, token] of cases) {
    const forge = over.forge ?? claimForge(r.tip);
    const got = claimCloudIssue({ taskId: "issue:7", lane: "cloud-claude", issue: issueRow(7), source: src, ...over, forge });
    assert.deepEqual([got.ok, got.why], [false, token], token);
    assert.equal(forge.refs?.size ?? 0, 0, `${token}: nothing written`);
  }
});

test("B2: a handoff from a cloud-lane delivery cannot be claimed (provenance is re-checked at claim time)", () => {
  const fx = repo();
  macHandoff(fx, 7, {}, { lane: "cloud" });
  const r = reader(fx);
  const forge = claimForge(r.tip);
  const got = claimCloudIssue({ taskId: "issue:7", lane: "cloud-claude", issue: issueRow(7), source: handoffSource(r), forge });
  assert.deepEqual([got.ok, got.why], [false, "issue-claim-refused:handoff-unreadable:provenance-not-mac-delivery"]);
  assert.equal(forge.refs.size, 0);
});

// ── B3: one binding definition, both ends, one fixture ───────────────────────
const H0 = "a".repeat(40);
const decisionAndBuild = {
  "local-llm": (r) => ({ ok: true, head: r.head, model: "bonsai", effort: r.pass.effort, source: { ...r.source }, plan: "Implement the assigned public fix.", changedFiles: [] }),
  "cloud-build": (r) => ({ ok: true, head: "b".repeat(40), provider: "claude", model: r.pass.claudeModel, effort: r.pass.effort }),
};
/** route-runner run on the fixture forge; returns its result and the binding of the FIRST claim commit it wrote. */
function routeRunner(tasks, forge = fixtureForge()) {
  const result = runNext(controlledRoute({ tasks, scope: "scripts", table, repo: REPO, head: H0, executors: decisionAndBuild }, { forge }));
  const bindings = [...forge.refs.values()].map((sha) => {
    let c = forge.commits.get(sha);
    while (c.parent && forge.commits.has(c.parent)) c = forge.commits.get(c.parent);
    return JSON.parse(c.message).route?.binding;
  });
  return { result, bindings };
}

test("B3: bindingFor is route-runner's binding, byte for byte (read from the claim route-runner itself writes)", () => {
  const task = { id: "hand:fixture40", status: "queued", priority: 9, scope: "scripts", dependencies: [], kind: "build-failure", privacy: "public", body: "fix it" };
  const { bindings } = routeRunner([task]);
  assert.equal(bindings.length, 1, "route-runner wrote one bound claim");
  const route = resolveRoute(table, task.kind, { reviewLane: "local-claude", localLlmAvailable: true, unavailableTiers: [], cloudBuildAvailable: true });
  assert.deepEqual(bindingFor({ repository: REPO, task, head: H0, table, route }), bindings[0]);
  assert.equal(JSON.stringify(bindingFor({ repository: REPO, task, head: H0, table, route })), JSON.stringify(bindings[0]), "same key order, same bytes");
});

test("B3: route-runner's real hand-off for a kind it cannot publish -> producer -> lane message -> Mac delivery -> intake offer -> claim", () => {
  const task = taskRow(41, { body: "add the missing refusal" });
  const { result } = routeRunner([task]);
  assert.equal(result.status, "hand"); assert.equal(result.task, "issue:41"); assert.equal(result.route.localPublishable, false);
  const routeHand = JSON.parse(JSON.stringify(result)); // as route-runner's CLI prints it
  const plan = planEmit({ tasks: [task], routeHand, repository: REPO, head: H0, attempt: released(41), issue: issueRow(41), reason: "not-local-publishable", table, mainlineHas: () => true });
  assert.equal(plan.ok, true, plan.token);
  assert.deepEqual(plan.record.binding, bindingFor({ repository: REPO, task, head: H0, table, route: routeHand.route }));
  const fx = repo();
  git(fx.dir, ["commit", "-q", "--allow-empty", "-m", "the starting commit"]);
  const head = git(fx.dir, ["rev-parse", "HEAD"]);
  const plan2 = planEmit({ tasks: [task], routeHand, repository: REPO, head, attempt: released(41), issue: issueRow(41), reason: "not-local-publishable", table, mainlineHas: () => true });
  deliver(fx, { files: (dir) => [laneSend(dir, plan2.subject, plan2.body)] });
  const r = reader(fx);
  const out = inspectCloudIssueIntake({ repository: REPO, issues: [issueRow(41)] }, noClaims, 0, handoffSource(r));
  assert.deepEqual(out.offers.map((o) => o.id), ["issue:41"], JSON.stringify(out.notOffered));
  const got = claimCloudIssue({ taskId: "issue:41", lane: "cloud-claude", issue: issueRow(41), source: handoffSource(r), forge: claimForge(r.tip) });
  assert.equal(got.ok, true, got.why);
  assert.equal(got.handoff.scope, "scripts");
  assert.equal(got.handoff.binding.startingCommit, head);
});

test("B3: the attempt facts are inputs: missing, unreadable, foreign or refusing attempt records emit nothing", () => {
  const base = { task: taskRow(7), table, route: routeOf("gate-or-proof"), repository: REPO, head: C40, reason: "not-local-publishable", issue: issueRow(7), mainlineHas: () => true };
  assert.deepEqual(handoffFromRoute({ ...base, attempt: undefined }), { ok: false, token: "attempt-record-missing" });
  assert.deepEqual(handoffFromRoute({ ...base, attempt: null }), { ok: false, token: "attempt-record-missing" });
  for (const bad of ["x", [], { ...released(7), extra: 1 }, { ...released(7), schemaVersion: 2 }, { ...released(7), privacyReject: "no" }]) {
    assert.deepEqual(handoffFromRoute({ ...base, attempt: bad }), { ok: false, token: "attempt-record-unreadable" });
  }
  assert.deepEqual(handoffFromRoute({ ...base, attempt: released(8) }), { ok: false, token: "attempt-record-other-task" });
  for (const [over, token] of [[{ privacyReject: true }, "attempt-privacy-reject"], [{ retryForbidden: true }, "attempt-retry-forbidden"], [{ readbackOnly: true }, "attempt-readback-only"], [{ disposition: "failed" }, "attempt-not-released"]]) {
    assert.deepEqual(handoffFromRoute({ ...base, attempt: { ...released(7), ...over } }), { ok: false, token }, token);
  }
  // the record copies what the attempt record says (not a constant): a released record yields exactly those facts
  assert.deepEqual(readAttemptRecord(released(7), "issue:7"), { ok: true, attempt: { disposition: "released", privacyReject: false, retryForbidden: false, readbackOnly: false } });
  assert.deepEqual(handoffFromRoute({ ...base, attempt: released(7), route: routeOf("build-failure") }), { ok: false, token: "reason-contradicts-route" });
  assert.deepEqual(handoffFromRoute({ ...base, attempt: released(7), task: taskRow(7, { privacy: "private" }) }), { ok: false, token: "task-not-public" });
  assert.deepEqual(handoffFromRoute({ ...base, attempt: released(7), issue: issueRow(8) }), { ok: false, token: "issue-mismatch" });
});

test("B3: emit CLI writes only with --emit-handoff, only to that path, never overwrites, and prints a runnable quoted command", () => {
  const dir = mkdtempSync(join(tmpdir(), "sg-emit-"));
  const task = taskRow(7);
  const files = { tasks: [task], hand: { status: "hand", whoCanUnblock: "cloud lane", task: "issue:7", route: routeOf("gate-or-proof") }, attempt: released(7), issue: issueRow(7) };
  for (const [k, v] of Object.entries(files)) writeFileSync(join(dir, `${k}.json`), JSON.stringify(v));
  const fx = repo();
  const head = git(fx.dir, ["rev-parse", "SignalGrid_Alpha"]);
  const out = join(dir, "it's here", "handoff body.json");
  mkdirSync(dirname(out));
  const argv = ["--tasks", join(dir, "tasks.json"), "--route-hand", join(dir, "hand.json"), "--repo", REPO, "--head", head, "--attempt", join(dir, "attempt.json"), "--issue", join(dir, "issue.json"), "--reason", "not-local-publishable"];
  const lines = [], errs = [];
  const io = { out: (l) => lines.push(l), err: (l) => errs.push(l), table, cwd: fx.dir };
  assert.equal(emitMain(argv, io), 2, "no --emit-handoff, nothing written");
  assert.equal(existsSync(out), false);
  const code = emitMain([...argv, "--emit-handoff", out], io);
  assert.equal(code, 0, errs.join("\n"));
  const body = readFileSync(out, "utf8");
  assert.equal(body.endsWith("\n"), true);
  const record = JSON.parse(body);
  assert.equal(validateHandoff(record, ctx({ mainlineHas: () => true })).ok, true);
  const cmd = lines.at(-1).trim();
  assert.equal(cmd, deliveryCommand(handoffEnvelope(7, record.handoffId).subject, out));
  // the quoted $(cat …) part yields exactly the record, whatever the path holds
  const sh = spawnSync("bash", ["-c", `printf %s "$(cat ${shellQuote(out)})"`], { encoding: "utf8" });
  assert.equal(sh.stdout, JSON.stringify(record));
  assert.equal(emitMain([...argv, "--emit-handoff", out], io), 3);
  assert.match(errs.at(-1), /refused \(output-exists\); nothing written/);
  assert.equal(emitMain([...argv, "--emit-handoff", join(dir, "no-such-dir", "x.json")], io), 3);
  assert.match(errs.at(-1), /refused \(output-unwritable\)/);
  const ineligibleOutput = join(dir, "ineligible.json");
  writeFileSync(join(dir, "issue.json"), JSON.stringify(issueRow(7, [], { confidential: true })));
  const priorLines = lines.length;
  assert.equal(emitMain([...argv, "--emit-handoff", ineligibleOutput], io), 3);
  assert.match(errs.at(-1), /refused \(issue-ineligible\); nothing written/);
  assert.equal(existsSync(ineligibleOutput), false);
  assert.equal(lines.length, priorLines);
  writeFileSync(join(dir, "attempt.json"), "{not json");
  assert.equal(emitMain([...argv, "--emit-handoff", join(dir, "y.json")], io), 3);
  assert.match(errs.at(-1), /attempt-record-unreadable/);
  assert.equal(existsSync(join(dir, "y.json")), false);
});

// ── formatters and parsers ───────────────────────────────────────────────────
test("claim comment mirror, RESULT and RELEASED lines are exact, refuse coercible non-strings, and parse back", () => {
  const good = { issue: 7, claimSha: "1".repeat(40), handoffId: "2".repeat(64), taskSha256: "3".repeat(64), base: "4".repeat(40), session: "https://claude.ai/code/session_abc", leaseEnd: "2026-11-28T10:00:00Z" };
  const line = formatClaimComment(good);
  assert.deepEqual(parseClaimComment(line), good);
  const sneaky = { toString: () => "1".repeat(40) };
  assert.throws(() => formatClaimComment({ ...good, claimSha: sneaky }), TypeError);
  assert.throws(() => formatClaimComment({ ...good, base: ["4".repeat(40)] }), TypeError);
  for (const leaseEnd of ["2026-02-30T10:00:00Z", "2026-11-28T24:00:00Z", "2026-13-01T00:00:00Z", "2026-11-28T10:00:00.000Z", "2026-11-28 10:00:00Z"]) {
    assert.throws(() => formatClaimComment({ ...good, leaseEnd }), TypeError, leaseEnd);
  }
  assert.equal(parseClaimComment(line.replace("lease-end=2026-11-28T10:00:00Z", "lease-end=2026-02-30T10:00:00Z")), null);
  assert.equal(parseClaimComment(`${line} ok to build`), null);
  assert.equal(formatResult({ issue: 7, pr: 9, merged: "5".repeat(40) }), `RESULT issue:7 pr=9 merged=${"5".repeat(40)}`);
  assert.deepEqual(parseResult(formatResult({ issue: 7, pr: 9, merged: "5".repeat(40) })), { issue: 7, pr: 9, merged: "5".repeat(40) });
  assert.throws(() => formatResult({ issue: 7, pr: 9, merged: { toString: () => "5".repeat(40) } }), TypeError);
  assert.throws(() => formatResult({ issue: "7", pr: 9, merged: "5".repeat(40) }), TypeError);
  assert.equal(parseResult("RESULT issue:7 pr=9"), null);
  assert.equal(parseResult(`RESULT issue:99999999999999999 pr=9 merged=${"5".repeat(40)}`), null, "beyond a safe integer");
  assert.deepEqual(parseRelease(formatRelease({ issue: 7, reason: "gate-failed" })), { issue: 7, reason: "gate-failed" });
  assert.throws(() => formatRelease({ issue: 7, reason: { toString: () => "gate-failed" } }), TypeError);
  assert.equal(parseRelease("RELEASED issue:7 reason=because"), null);
  assert.throws(() => escapeControls(5), TypeError);
  assert.equal(escapeControls("a\u0007b"), "a\\u{7}b");
  assert.equal(validInstant("2024-02-29T00:00:00Z"), true);
  assert.equal(validInstant("2025-02-29T00:00:00Z"), false);
});

// ── second review (#2745) ────────────────────────────────────────────────────
test("review 2 item 2: the producer emits only for route-runner's cloud hand-off", () => {
  const task = taskRow(7);
  const base = { tasks: [task], repository: REPO, head: C40, attempt: released(7), issue: issueRow(7), table, mainlineHas: () => true };
  const route = routeOf("gate-or-proof");
  const good = { status: "hand", whoCanUnblock: "cloud lane", task: "issue:7", route };
  assert.equal(planEmit({ ...base, routeHand: good, reason: "not-local-publishable" }).ok, true);
  // reproductions: a refused route with reason no-capacity, and a locally publishable route with reason source-over-limit
  const refusedRoute = { status: "hand", whoCanUnblock: "mac lane", why: "route refused: x", need: "a supported lane configuration", task: "issue:7", route: { ...route, refused: true } };
  assert.deepEqual(planEmit({ ...base, routeHand: refusedRoute, reason: "no-capacity" }), { ok: false, token: "route-refused" });
  const localHand = { status: "hand", whoCanUnblock: "mac lane", task: "issue:7", route: { ...route, localPublishable: true } };
  assert.deepEqual(planEmit({ ...base, routeHand: localHand, reason: "source-over-limit" }), { ok: false, token: "hand-not-for-cloud" });
  assert.deepEqual(planEmit({ ...base, routeHand: { ...good, pending: true }, reason: "third-attempt" }), { ok: false, token: "route-pending" });
  assert.deepEqual(planEmit({ ...base, routeHand: { ...good, route: { ...route, gap: true } }, reason: "third-attempt" }), { ok: false, token: "route-refused" });
  for (const who of [undefined, "owner", "Cloud lane", ["cloud lane"]]) assert.deepEqual(planEmit({ ...base, routeHand: { ...good, whoCanUnblock: who }, reason: "third-attempt" }), { ok: false, token: "hand-not-for-cloud" }, String(who));
});

test("review 2 item 3: an extra commit on the topic branch after the delivery is refused (the refresh-chain walk)", () => {
  const fx = repo();
  macHandoff(fx, 7, {}, { extraCommit: true });
  assert.deepEqual(readHandoffFor(7, reader(fx)), { unreadable: true, token: "provenance-not-mac-delivery" });
  const ok = repo();
  macHandoff(ok, 7, {}, { refresh: 1 });
  assert.equal(readHandoffFor(7, reader(ok)).record?.binding.taskId, "issue:7");
});

test("review 2 item 4: a missing remote ref never falls back to a look-alike local branch or tag", () => {
  const fx = repo();
  macHandoff(fx, 7);
  const tip = git(fx.dir, ["rev-parse", "SignalGrid_Alpha"]);
  git(fx.dir, ["update-ref", "-d", "refs/remotes/origin/SignalGrid_Alpha"]);
  assert.equal(reader(fx).tip, null);
  git(fx.dir, ["tag", "refs/remotes/origin/SignalGrid_Alpha", tip]);          // refs/tags/refs/remotes/origin/SignalGrid_Alpha
  git(fx.dir, ["branch", "refs/remotes/origin/SignalGrid_Alpha", tip]);       // refs/heads/refs/remotes/origin/SignalGrid_Alpha
  assert.equal(reader(fx).tip, null, "look-alikes are not the remote ref");
  assert.deepEqual(readHandoffFor(7, reader(fx)), { unreadable: true, token: "mainline-unreadable" });
  fx.publish();
  assert.equal(reader(fx).tip, tip);
});

test("review 2 item 5: after an issue edit and a new handoff, the old file is stale, not ambiguous", () => {
  const fx = repo();
  const oldIssue = issueRow(7);
  const newIssue = issueRow(7, [], { description: "edited scope" });
  const a = macHandoff(fx, 7, { issue: oldIssue });
  const b = macHandoff(fx, 7, { issue: newIssue });
  const rev = issueTaskSha256(newIssue);
  assert.equal(readHandoffFor(7, reader(fx)).token, "handoff-ambiguous", "no revision given: ambiguous, as before");
  const got = readHandoffFor(7, reader(fx), rev);
  assert.equal(got.record?.handoffId, b.record.handoffId, JSON.stringify(got));
  assert.notEqual(a.record.handoffId, b.record.handoffId);
  assert.deepEqual(readHandoffFor(7, reader(fx), issueTaskSha256(issueRow(7, [], { description: "a third edit" }))), { unreadable: true, token: "handoff-stale" });
  // end to end through intake and the real claim
  const out = inspectCloudIssueIntake({ repository: REPO, issues: [newIssue] }, noClaims, 0, handoffSource(reader(fx)));
  assert.deepEqual(out.offers.map((o) => o.handoffId), [b.record.handoffId], JSON.stringify(out.notOffered));
  const r = reader(fx);
  const claimed = claimCloudIssue({ taskId: "issue:7", lane: "cloud-claude", issue: newIssue, source: handoffSource(r), forge: claimForge(r.tip) });
  assert.equal(claimed.ok, true, claimed.why);
  assert.equal(claimed.handoff.handoffId, b.record.handoffId);
});
