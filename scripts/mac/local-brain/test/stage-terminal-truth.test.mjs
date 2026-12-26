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
const markerBody = section("function markerPath(", "/** hand.txt,");
const writingBody = section("function stoppedEarly(", "/** On land: the reviews and the cost table");
const requestBody = section("export function stageRequest(", "let LOADED =");
const num = section("const num =", "/**\n * Every git call");
const compile = new Function("own", `
  const { mkdirSync, openSync, closeSync, appendFileSync, readEnvelope,
    render, stageRunner, scrubbedEnv, spawnCapped, claudeArgv,
    resetCloneMeta, loadBriefs, requireBase, rmSync, writeFileSync,
    writeDiff, dirty, handFrom, scopeHand, writeMechanicalCommitMsg,
    existsSync, statSync, commit, console, join, resolve, readFileSync, applyMarker } = own;
  const STAGE_RUNNER_PROTOCOL = 1;
  const oneLine = (s) => String(s).replace(/\\s+/g, " ").trim();
  const findingsText = () => "OWN findings";
  ${bootstrap}\n${schemas}\n${parsers}\n${requestBody}\n${num}
  ${stageBody}\n${triageBody}\n${reviewBody}\n${markerBody}\n${writingBody}
  return { runStage, triageCmd, review, markerPath, buildPath, stoppedEarly,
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
const successfulTerminal = { status: 0, signal: null, spawnError: null };
function harness({ results = {}, envelopes = {}, transport = false } = {}) {
  const files = new Map(), appends = [], calls = [], commits = [];
  let stage = "triage", fd = 10;
  const ctx = { row: "OWN", title: "OWN task", branch: "OWN-branch", cwd: "/OWN/clone",
    runDir: "/OWN/run", cache: "/OWN/cache", today: TODAY, stamp: "OWN-intent",
    base: "a".repeat(40), ledger: [], reviews: [] };
  const api = compile({
    mkdirSync() {}, openSync() { return ++fd; }, closeSync() {},
    appendFileSync(path, text) { appends.push({ path, text }); },
    readEnvelope() { const value = envelopes[stage]; return (Array.isArray(value) ? value.shift() : value) ?? envelope(stage); },
    render(file) { const name = file.match(/build-tick-(\w+)\.md/)[1]; stage = name === "brief" ? "build" : name; return `OWN ${stage}`; },
    stageRunner() { return transport ? { path: "/OWN/pinned-runner" } : null; },
    scrubbedEnv() { return {}; },
    spawnCapped(seconds, cmd, args, opts) { calls.push({ stage, seconds, cmd, args, request: opts.input ? JSON.parse(opts.input) : null }); return results[stage] ?? normal; },
    claudeArgv() { return ["OWN-only"]; }, resetCloneMeta() {},
    loadBriefs() {}, requireBase() {}, rmSync(path) { files.delete(path); },
    writeFileSync(path, text) { files.set(path, text); }, writeDiff() {}, dirty() { return true; },
    readFileSync(path) { assert.ok(files.has(path), `fixture file ${path}`); return files.get(path); },
    applyMarker() { return "OWN marked plan"; },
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

for (const constraint of [undefined, "", "UNRECOGNIZED", null, 7, {}, ["FAIL_OPEN"]]) {
  test(`reject with ${JSON.stringify(constraint) ?? "missing"} constraint remains an invalid rejection`, () => {
    const h = harness();
    const rejected = { verdict: "reject", summary: "bounded change", findings: [],
      ...(constraint === undefined ? {} : { constraint }) };
    const r = h.api.parseReview(envelope("review", { structured_output: rejected }), 0, false, successfulTerminal);
    assert.equal(r.verdict, "reject", "an invalid verdict never grants ship or fix");
    assert.match(r.summary, /^invalid verdict: rejection names no constraint code \(bounded change\)$/);
    assert.equal(r.constraint ?? null, null, "invalid codes must not become trusted metadata");
  });
}

test("malformed summaries cannot throw while an uncoded rejection is diagnosed", () => {
  const h = harness();
  for (const summary of [undefined, null, 7, { toString: null }]) {
    const value = { verdict: "reject", summary, findings: [] };
    const r = h.api.parseReview(envelope("review", { structured_output: value }), 0, false, successfulTerminal);
    assert.equal(r.verdict, "reject");
    assert.match(r.summary, /^invalid verdict:/);
    assert.equal(r.constraint, undefined);
  }
});

for (const constraint of ["SCRIPTS_CHANGE_PROHIBITED", "OUT_OF_DECLARED_PATHS", "MISSING_TEST", "WEAKENS_GATE", "FAIL_OPEN", "OTHER_NAMED"]) {
  test(`coded rejection ${constraint} survives parsing, receipt and first build handoff`, () => {
    const rejected = { verdict: "reject", constraint, summary: "edits scripts/**", findings: [] };
    const h = harness({ envelopes: { review: envelope("review", { structured_output: rejected }) } });
    const r = h.api.parseReview(envelope("review", { structured_output: rejected }), 0, false, successfulTerminal);
    assert.equal(r.verdict, "reject");
    assert.equal(r.constraint, constraint);
    assert.equal(r.summary, "edits scripts/**");
    const outcome = h.api.buildPath(h.ctx, "code", []);
    assert.equal(outcome.outcome, "hand");
    assert.equal(outcome.reason, `review 1 rejected [${constraint}]: edits scripts/**`);
    assert.deepEqual(h.calls.map(c => c.stage), ["build", "review"], "rejections never start a fix");
    assert.deepEqual(JSON.parse(h.files.get("/OWN/run/review-1.json")), rejected);
  });
}

test("coded rejection after a fix retains its code in the second handoff and receipt", () => {
  const fixing = { verdict: "fix", summary: "OWN finding", findings: [{ severity: "major", file: "OWN", note: "OWN" }] };
  const rejected = { verdict: "reject", constraint: "FAIL_OPEN", summary: "unsafe default", findings: [] };
  const h = harness({ envelopes: { review: [envelope("review", { structured_output: fixing }), envelope("review", { structured_output: rejected })] } });
  const outcome = h.api.buildPath(h.ctx, "code", []);
  assert.equal(outcome.outcome, "hand");
  assert.match(outcome.reason, /review 2 said reject \[FAIL_OPEN\]/);
  assert.deepEqual(JSON.parse(h.files.get("/OWN/run/review-2.json")), rejected);
});

test("marker rejection retains its constraint in the handoff", () => {
  const rejected = { verdict: "reject", constraint: "MISSING_TEST", summary: "no evidence", findings: [] };
  const h = harness({ envelopes: { review: envelope("review", { structured_output: rejected }) } });
  h.files.set("/OWN/run/triage.json", JSON.stringify(triage("done")));
  h.files.set("/OWN/clone/docs/COMPANY_BUILD_PLAN.md", "OWN plan");
  const outcome = h.api.markerPath(h.ctx, []);
  assert.equal(outcome.outcome, "hand");
  assert.match(outcome.reason, /review reject \[MISSING_TEST\] the marker/);
});

for (const verdict of ["ship", "fix"]) test(`uncoded ${verdict} verdict remains valid`, () => {
  const h = harness(), value = { verdict, summary: "OWN review", findings: [] };
  const r = h.api.parseReview(envelope("review", { structured_output: value }), 0, false, successfulTerminal);
  assert.equal(r.verdict, verdict);
  assert.equal(r.summary, value.summary);
  assert.equal(r.constraint, undefined);
});

test("uncoded ship with blocking findings still requests a fix", () => {
  const h = harness(), value = { verdict: "ship", summary: "OWN finding", findings: [{ severity: "major", file: "OWN", note: "OWN" }] };
  assert.equal(h.api.parseReview(envelope("review", { structured_output: value }), 0, false, successfulTerminal).verdict, "fix");
});

test("an uncoded rejection keeps the reviewer's findings, in the result and in the receipt", () => {
  const findings = [{ severity: "critical", file: "OWN", note: "OWN reason" }];
  const rejected = { verdict: "reject", summary: "OWN rejection", findings };
  const h = harness({ envelopes: { review: envelope("review", { structured_output: rejected }) } });
  assert.deepEqual(h.api.parseReview(envelope("review", { structured_output: rejected }), 0, false, successfulTerminal).findings, findings);
  assert.equal(h.api.buildPath(h.ctx, "code", []).outcome, "hand");
  assert.deepEqual(JSON.parse(h.files.get("/OWN/run/review-1.json")).findings, findings);
});

test("malformed findings of an uncoded rejection are dropped, and it stays a rejection", () => {
  const h = harness();
  for (const findings of [undefined, null, "OWN", [{ severity: "OWN", file: "OWN", note: "OWN" }], [null]]) {
    const r = h.api.parseReview(envelope("review", { structured_output: { verdict: "reject", summary: "OWN", findings } }), 0, false, successfulTerminal);
    assert.equal(r.verdict, "reject");
    assert.equal(r.findings.length, 0);
  }
});

test("ship beside a constraint code is a contradiction and never lands", () => {
  const value = { verdict: "ship", constraint: "FAIL_OPEN", summary: "OWN review", findings: [] };
  const h = harness({ envelopes: { review: envelope("review", { structured_output: value }) } });
  const r = h.api.parseReview(envelope("review", { structured_output: value }), 0, false, successfulTerminal);
  assert.equal(r.verdict, "reject");
  assert.match(r.summary, /^invalid verdict: ship names a constraint code/);
  assert.equal(h.api.buildPath(h.ctx, "code", []).outcome, "hand");
});

test("caps and abnormal terminals take precedence over coded output", () => {
  const h = harness(), e = envelope("review", { structured_output: { verdict: "reject", constraint: "FAIL_OPEN", summary: "OWN rejection", findings: [] } });
  const capped = h.api.parseReview(e, 0, true, successfulTerminal);
  assert.equal(capped.verdict, "reject");
  assert.match(capped.summary, /^unparseable or capped review:/);
  assert.equal(capped.constraint, undefined);
  assert.equal(h.api.parseReview(e, 0, false, { status: 0, signal: "SIGTERM" }).act, "pause");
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
