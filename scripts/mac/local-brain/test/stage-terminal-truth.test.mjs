import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Compile the adjacent checkout's actual functions. A baseline run copies this
// test and the verified original Source into the same layout in an audit directory.
// Each process result, file and executor below is simulated within this fixture.
const sourcePath = fileURLToPath(new URL("../../build-tick-stages.mjs", import.meta.url));
const source = readFileSync(sourcePath, "utf8");
function section(start, end) {
  const at = source.indexOf(start);
  const to = source.indexOf(end, at + start.length);
  assert.ok(at >= 0 && to > at, `actual Source boundary ${start}`);
  return source.slice(at, to).replace(/^export /gm, "");
}
const bootstrap = section("export const KINDS =", "// ── schemas, tool sets, argv");
const schemas = section("const str =", "// The build and fix stages' reach");
const parsers = section("// ── verdict parsers (pure)", "// ── the marker writer");
const stageBody = section("function runStage(", "// ── triage");
const triageBody = section("export function triageCmd(", "// ── the post-claim pipeline");
const reviewBody = section("function review(", "const findingsText =");
const writingBody = section("function stoppedEarly(", "/** On land: the reviews and the cost table");
const requestBody = section("export function stageRequest(", "let LOADED =");
const num = section("const num =", "/**\n * Every git call");
const compile = new Function("own", `
  const { mkdirSync, openSync, closeSync, appendFileSync, readEnvelope,
    render, stageRunner, scrubbedEnv, spawnCapped, claudeArgv,
    resetCloneMeta, loadBriefs, requireBase, rmSync, writeFileSync,
    writeDiff, dirty, handFrom, scopeHand, writeMechanicalCommitMsg,
    existsSync, statSync, commit, console, join, resolve } = own;
  const STAGE_RUNNER_PROTOCOL = 1;
  const oneLine = (s) => String(s).replace(/\\s+/g, " ").trim();
  const findingsText = () => "OWN findings";
  ${bootstrap}\n${schemas}\n${parsers}\n${requestBody}\n${num}
  ${stageBody}\n${triageBody}\n${reviewBody}\n${writingBody}
  return { runStage, triageCmd, review, buildPath, stoppedEarly,
    parseTriage, parseReview, stageSpec };
`);
const TODAY = "2026-11-24";
const triage = (status = "build") => ({
  status, kind: "code", marker: status === "done" ? `DONE (re-measured ${TODAY})` : "",
  evidence: status === "done" ? "OWN fixture:1" : "", reason: "OWN scoped work",
});
const envelope = (stage, extra = {}) => ({
  type: "result", subtype: "success", is_error: false, api_error_status: null,
  structured_output: stage === "triage" ? triage() : { verdict: "ship", summary: "OWN review", findings: [] },
  ...extra,
});
const normal = { status: 0, signal: null };
function harness({ results = {}, envelopes = {}, transport = false } = {}) {
  const files = new Map(), appends = [], calls = [], commits = [];
  let stage = "triage", fd = 10;
  const ctx = { row: "OWN", title: "OWN task", branch: "OWN-branch", cwd: "/OWN/clone",
    runDir: "/OWN/run", cache: "/OWN/cache", today: TODAY, stamp: "OWN-intent",
    base: "a".repeat(40), ledger: [], reviews: [] };
  const api = compile({
    mkdirSync() {}, openSync() { return ++fd; }, closeSync() {},
    appendFileSync(path, text) { appends.push({ path, text }); },
    readEnvelope() { return envelopes[stage] ?? envelope(stage); },
    render(file) { const name = file.match(/build-tick-(\w+)\.md/)[1]; stage = name === "brief" ? "build" : name; return `OWN ${stage}`; },
    stageRunner() { return transport ? { path: "/OWN/pinned-runner" } : null; },
    scrubbedEnv() { return {}; },
    spawnCapped(seconds, cmd, args, opts) { calls.push({ stage, seconds, cmd, args, request: opts.input ? JSON.parse(opts.input) : null }); return results[stage] ?? normal; },
    claudeArgv() { return ["OWN-only"]; }, resetCloneMeta() {},
    loadBriefs() {}, requireBase() {}, rmSync(path) { files.delete(path); },
    writeFileSync(path, text) { files.set(path, text); }, writeDiff() {}, dirty() { return true; },
    handFrom() { return null; }, scopeHand() { return null; }, writeMechanicalCommitMsg() {},
    existsSync() { return true; }, statSync() { return { size: 1 }; },
    commit() { commits.push(stage); return "b".repeat(40); },
    console: { log() {} }, join, resolve,
  });
  return { api, ctx, files, appends, calls, commits,
    run(s, kind = "code") { return api.runStage(ctx, s, kind, s); },
    reviewFixThenShip() { envelopes.review = { ...envelope("review"), structured_output: { verdict: "fix", summary: "OWN finding", findings: [{ severity: "major", file: "OWN", note: "OWN" }] } }; },
  };
}

for (const [label, result] of [
  ["nonzero exit", { status: 7, signal: null }],
  ["unknown status", { status: null, signal: null }],
  ["signal", { status: null, signal: "SIGTERM" }],
  ["signal beside optimistic zero", { status: 0, signal: "SIGTERM" }],
  ["spawn error beside optimistic zero", { status: 0, signal: null, error: { code: "EACCES", message: "OWN refused spawn" } }],
  ["spawn timeout", { status: null, signal: "SIGKILL", error: { code: "ETIMEDOUT", message: "OWN backstop" } }],
]) {
  for (const status of ["build", "done"]) test(`${label}: actual triage cannot select ${status}`, () => {
    const h = harness({ results: { triage: result }, envelopes: { triage: envelope("triage", { structured_output: triage(status) }) } });
    h.api.triageCmd(h.ctx);
    assert.match(h.files.get("/OWN/run/next"), /^pause /, "abnormal original terminal must pause before claim/marker selection");
  });
  test(`${label}: actual review cannot ship`, () => {
    const h = harness({ results: { review: result } });
    assert.equal(h.api.review(h.ctx, 1).act, "pause", "parseable ship JSON cannot replace a successful original process");
    assert.equal(h.files.has("/OWN/run/review-1.json"), false);
  });
  test(`${label}: actual build path pauses before commit`, () => {
    const h = harness({ results: { build: result } });
    assert.equal(h.api.buildPath(h.ctx, "code", []).outcome, "pause");
    assert.deepEqual(h.commits, [], "partial writing result must not be committed");
  });
  test(`${label}: actual fix path pauses before a second commit`, () => {
    const h = harness({ results: { fix: result } }); h.reviewFixThenShip();
    assert.equal(h.api.buildPath(h.ctx, "code", []).outcome, "pause");
    assert.equal(h.commits.length, 1, "the successful build remains; the abnormal fix must not be committed");
  });
  test(`${label}: both ledgers retain original terminal truth`, () => {
    const h = harness({ results: { triage: result } }); const r = h.run("triage");
    const row = h.ctx.ledger[0];
    assert.equal(row.status, result.status);
    assert.equal(row.signal, result.signal);
    assert.deepEqual(row.spawnError, result.error ?? null);
    assert.equal(row.exit, result.error?.code === "ETIMEDOUT" ? 142 : (result.status ?? 1), "legacy numeric exit stays compatible");
    assert.deepEqual(r.terminal, { status: result.status, signal: result.signal, spawnError: result.error ?? null });
    assert.equal(h.appends.length, 2);
    assert.ok(h.appends.every(x => JSON.stringify(JSON.parse(x.text)) === JSON.stringify(row)));
  });
}

test("normal exit zero retains real successful triage, review and writing behavior", () => {
  const h = harness(); h.api.triageCmd(h.ctx);
  assert.equal(h.files.get("/OWN/run/next"), "build code\n");
  assert.equal(h.api.review(h.ctx, 1).verdict, "ship");
  assert.equal(h.api.buildPath(h.ctx, "code", []).outcome, "land");
});

for (const [label, status, capped] of [["wall-clock", 142, false], ["turn cap exit one", 1, true], ["turn cap exit zero", 0, true]]) {
  test(`${label}: caps stay hand/reject and cannot be cleared by a false capped argument`, () => {
    const extra = capped ? { subtype: "error_max_turns", is_error: true, terminal_reason: "max_turns" } : {};
    const h = harness({ results: { triage: { status, signal: null }, review: { status, signal: null }, build: { status, signal: null } },
      envelopes: { triage: envelope("triage", extra), review: envelope("review", extra), build: envelope("build", extra) } });
    h.api.triageCmd(h.ctx); assert.match(h.files.get("/OWN/run/next"), /^hand /);
    const r = h.run("review");
    assert.equal(h.api.parseReview(r.env, r.exit, false, r.terminal).verdict, "reject");
    assert.equal(h.api.buildPath(h.ctx, "code", []).outcome, "hand");
    assert.deepEqual(h.commits, []);
  });
}

test("explicit abnormal terminal overrides a legacy zero in both parsers", () => {
  const h = harness(), terminal = { status: null, signal: null, spawnError: null };
  assert.equal(h.api.parseTriage(envelope("triage"), 0, TODAY, terminal).act, "pause");
  assert.equal(h.api.parseReview(envelope("review"), 0, false, terminal).act, "pause");
});

for (const [code, category] of [[429, "quota"], [401, "auth"], [403, "auth"], [408, "transient"], [503, "transient"]]) {
  test(`API ${code}: ${category} is reported separately and never clears terminal uncertainty`, () => {
    const h = harness({ results: { triage: { status: null, signal: "SIGTERM" } },
      envelopes: { triage: envelope("triage", { api_error_status: code, terminal_reason: "api_error", is_error: true, subtype: "error_max_turns" }) } });
    const r = h.run("triage"), row = h.ctx.ledger[0];
    assert.equal(r.broken, true);
    assert.equal(row.failureKind, category);
    assert.equal(row.status, null); assert.equal(row.signal, "SIGTERM");
    assert.equal(row.terminal_reason, "api_error");
    assert.equal(row.processTerminalReason, "signal");
    assert.equal(h.api.parseTriage(r.env, r.exit, TODAY, r.terminal).act, "pause");
  });
}

for (const transport of [false, true]) test(`${transport ? "pinned transport" : "native"}: requested model/budget come from parent spec; actual cost may remain unknown`, () => {
  for (const stage of ["triage", "build", "fix", "review"]) {
    const e = envelope(stage, { requested_budget_usd: 999999, tierAsked: "child-forged", modelUsage: { "OWN-reported-model": {} } });
    const h = harness({ transport, envelopes: { [stage]: e } });h.run(stage);
    const row = h.ctx.ledger[0], spec = h.api.stageSpec(stage, "code");
    assert.equal(row.requested_budget_usd, spec.budget, "child-reported requested budget cannot replace the actual request");
    assert.equal(row.tierAsked, spec.model);
    assert.equal(row.costUsd, null); assert.deepEqual(row.models, ["OWN-reported-model"]);
    if (transport) assert.equal(h.calls[0].request.limits.budgetUsd, row.requested_budget_usd);
  }
});
