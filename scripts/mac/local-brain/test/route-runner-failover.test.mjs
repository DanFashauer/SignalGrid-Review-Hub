// Route-runner failover (owner-directed 2026-12-11, DR-072): an availability failure re-issues the SAME unit,
// with the same request, route, scope, grants and checks, on the other provider; a work failure or unknown
// still stops with a HAND; passes 2 and 3 stay on different providers; nothing is silently collapsed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runNext as runManaged } from '../route-runner.mjs';
import { loadRoutingTable } from '../../../lib/task-route.mjs';
import { readRouteClaim, refName } from '../../../work-queue.mjs';
import { controlledRoute } from './route-runner-fixture.mjs';

const table = loadRoutingTable();
const H0 = 'a'.repeat(40), H1 = 'b'.repeat(40), H2 = 'c'.repeat(40);
const T0 = 1_790_000_000_000;
const TASK = { id: 'job:top', status: 'queued', priority: 9, scope: 'scripts/mac', dependencies: [], kind: 'build-failure', privacy: 'public' };
const base = (executors, extra = {}) => ({ tasks: [TASK], scope: 'scripts', table, repo: 'org/repo', head: H0, executors, nowMs: () => T0, ...extra });
const FINDINGS = [{ id: 'F1', severity: 'P2', text: 'missing refusal test' }];
const PROOF = { command: 'node scripts/preflight.mjs', exitCode: 0, tests: 4, pass: 4, fail: 0, skipped: 0, changedFiles: ['scripts/mac/local-brain/route-runner.mjs'] };
const resume = (opts, tip) => ({ ...opts, continuation: { ...opts.continuation, taskId: 'job:top', expectedClaimSha: tip.claimSha } });
const readOwned = (opts) => readRouteClaim({ ...opts.continuation, taskId: 'job:top', expectedClaimSha: opts.continuation.forge.refs.get(refName('job:top')) });

// Each executor answers as the provider the request names (failover.provider), on the model the pass asks for.
function review(lane, calls, over = () => ({})) {
  return (r) => {
    calls.push([lane, r]);
    const provider = r.failover?.provider ?? (lane === 'local-codex' ? 'codex' : 'claude');
    const cloud = lane === 'cloud-review';
    const model = provider === 'codex' ? (cloud ? 'codex-own-choice' : undefined) : (cloud ? r.pass.claudeModel : r.pass.model);
    const out = { ok: true, head: r.pass.pass === 2 ? H2 : r.head, effort: r.pass.effort, ...(model ? { model } : {}), ...(cloud ? { provider } : {}) };
    if (r.pass.pass === 2) Object.assign(out, { findings: FINDINGS.map(f => ({ ...f })) });
    else Object.assign(out, { proof: { ...PROOF }, findingsAnswered: (r.reviewFindings ?? []).map(f => ({ id: f.id, disposition: 'fixed' })), openFindings: [] });
    return { ...out, ...over(r) };
  };
}
function executors(calls = [], { cloudReview = true } = {}) {
  const ex = {
    'local-llm': (r) => { calls.push(['local-llm', r]); return { ok: true, head: r.head, model: 'bonsai', effort: 'max', source: { ...r.source }, plan: 'Scoped plan.', changedFiles: [] }; },
    'cloud-build': (r) => { calls.push(['cloud-build', r]); const p = r.failover?.provider ?? 'claude';
      return { ok: true, head: H1, provider: p, model: p === 'codex' ? 'codex-own-choice' : r.pass.claudeModel, effort: r.pass.effort }; },
    'local-claude': (r) => r.pass.phase === 'decision' ? decide('local-claude', calls)(r) : review('local-claude', calls)(r),
    'local-codex': (r) => r.pass.phase === 'decision' ? decide('local-codex', calls)(r) : review('local-codex', calls)(r),
    'cloud-final': (r) => { calls.push(['cloud-final', r]); const p = r.failover?.provider ?? 'claude';
      return { ok: true, head: r.head, provider: p, model: p === 'codex' ? 'codex-own-choice' : r.pass.claudeModel, effort: r.pass.effort, deliveredRef: `lane/x@${r.head}` }; },
  };
  if (cloudReview) ex['cloud-review'] = review('cloud-review', calls);
  return ex;
}
function decide(lane, calls) {
  return (r) => { calls.push([lane, r]); return { ok: true, head: r.head, ...(r.pass.model ? { model: r.pass.model } : { model: 'codex-own-choice' }), effort: 'max', source: { ...r.source }, plan: 'Scoped plan.', changedFiles: [] }; };
}
// A host observation that says the Mac's Claude account hit its weekly limit (every Claude-account lane on the Mac).
const claudeExhausted = (state) => (binding, full, executorRef) => state.blocked && binding.lane === 'local-claude' && !binding.planning
  ? { ...full, ordinaryUsageAllowed: false } : full;

test('pass 2 on an exhausted Claude account fails over to Codex; pass 3 keeps independence on the cloud lane; one handoff', () => {
  const calls = [];
  const opts = controlledRoute(base(executors(calls)), { observation: claudeExhausted({ blocked: true }) });
  const r = runManaged(opts);
  assert.equal(r.status, 'handed-to-cloud', r.why);
  assert.deepEqual(calls.map(([lane, q]) => [lane, q.pass.pass]), [['local-llm', 1], ['cloud-build', 1], ['local-codex', 2], ['cloud-review', 3], ['cloud-final', 4]]);
  const passes = r.job.checkpoints.filter(c => c.type === 'pass');
  const p2 = passes.find(c => c.details.pass === 2), p3 = passes.find(c => c.details.pass === 3);
  assert.equal(p2.workerId, 'local-claude', 'the route slot keeps its lane');
  assert.equal(p2.details.lane, 'local-claude');
  assert.equal(p2.details.failover.toLane, 'local-codex');
  assert.equal(p2.details.failover.provider, 'codex', 'the pass records which provider actually ran');
  assert.equal(p2.details.failover.reason, 'availability');
  assert.equal(p2.details.failover.diagnosis.cause, 'usage_limit');
  assert.equal(p2.details.failover.diagnosis.atMs, T0, 'the diagnosis time comes from the injected clock');
  assert.equal(p3.details.failover.toLane, 'cloud-review');
  assert.equal(p3.details.failover.provider, 'claude', 'pass 3 never runs on the provider pass 2 used');
  // Pass 3 first left its own lane for independence (local-codex would repeat pass 2's provider), then left
  // local-claude because that account is exhausted: the record names the last hop and its diagnosis.
  assert.equal(p3.details.failover.fromLane, 'local-claude');
  assert.equal(p3.details.failover.reason, 'availability');
  assert.equal(p3.details.failover.diagnosis.lane, 'local-claude');
  assert.equal(p3.details.provider, 'claude');
  const req2 = calls.find(([, q]) => q.pass.pass === 2)[1];
  assert.equal(req2.pass.model, null, 'Codex picks its own model; the effort is the review effort');
  assert.equal(req2.pass.effort, 'max');
  // The claim restores the failover prefix exactly; a readback invokes nothing.
  assert.deepEqual(runManaged(resume(opts, r)), r);
  assert.equal(calls.length, 5);
});

test('the failover request is the SAME request: task, source, head, decision, role, skills, validators and findings unchanged', () => {
  const calls = [];
  const ex = executors(calls);
  let first = true;
  const claude = ex['local-claude'];
  ex['local-claude'] = (r) => { if (r.pass.pass === 2 && first) { first = false; calls.push(['local-claude', r]); return { ok: false, unavailable: 'usage_limit', why: "You've reached your weekly usage limit" }; } return claude(r); };
  const r = runManaged(controlledRoute(base(ex)));
  assert.equal(r.status, 'handed-to-cloud', r.why);
  const [failed, retried] = calls.filter(([, q]) => q.pass.pass === 2).map(([, q]) => q);
  assert.deepEqual(calls.filter(([, q]) => q.pass.pass === 2).map(([lane]) => lane), ['local-claude', 'local-codex']);
  for (const key of ['task', 'repo', 'source', 'head', 'role', 'skills', 'validators', 'ownerGated', 'decision', 'reviewFindings']) {
    assert.deepEqual(retried[key], failed[key], key);
  }
  assert.deepEqual({ ...retried.pass, lane: undefined, model: undefined }, { ...failed.pass, lane: undefined, model: undefined }, 'same pass, tier and effort');
  assert.equal(retried.failover.diagnosis.cause, 'usage_limit');
  assert.equal(retried.failover.fromLane, 'local-claude');
  // Pass 3's slot (local-codex) would now share pass 2's provider: it moves to local-claude, whose account is
  // observed available here (the earlier refusal was an executor answer, not an admission observation).
  const p3 = r.job.checkpoints.find(c => c.type === 'pass' && c.details.pass === 3);
  assert.equal(p3.details.failover.toLane, 'local-claude');
  assert.equal(p3.details.failover.fromLane, 'local-codex');
  assert.equal(p3.details.failover.reason, 'independence');
  assert.equal(p3.details.failover.diagnosis.cause, 'usage_limit', 'it carries the pass 2 diagnosis that caused it');
});

test('a work failure is never retried on another model: a refused proof, a wrong model and a head change all stop with a HAND', () => {
  for (const [label, over, why] of [
    ['refused proof', (r) => r.pass.pass === 3 ? { proof: { ...PROOF, exitCode: 1 } } : {}, /proof policy/],
    ['smaller model', (r) => r.pass.pass === 2 ? { model: 'sonnet' } : {}, /route asked for opus/],
    ['unanswered finding', (r) => r.pass.pass === 3 ? { findingsAnswered: [] } : {}, /did not answer review finding/],
  ]) {
    const calls = [];
    const ex = executors(calls);
    ex['local-claude'] = review('local-claude', calls, over);
    ex['local-codex'] = review('local-codex', calls, over);
    const r = runManaged(controlledRoute(base(ex)));
    assert.equal(r.status, 'hand', label);
    assert.match(r.why, why, label);
    assert.equal(r.diagnosis.cause, 'work_failure', label);
    assert.match(r.why, /diagnosis work_failure/, label);
    const stopped = Number(r.why.match(/^pass (\d)/)[1]);
    assert.equal(calls.filter(([, q]) => q.pass.pass === stopped).length, 1, `${label}: the failed pass ran once, on one model`);
    assert.ok(!calls.some(([lane]) => lane === 'cloud-review'), label);
  }
});

test('an unknown failure stops with a HAND carrying the unknown diagnosis; nothing else runs', () => {
  const calls = [];
  const ex = executors(calls);
  ex['local-claude'] = (r) => { calls.push(['local-claude', r]); return { ok: false, why: 'something odd' }; };
  const r = runManaged(controlledRoute(base(ex)));
  assert.equal(r.status, 'hand');
  assert.equal(r.diagnosis.cause, 'unknown');
  assert.match(r.why, /^pass 2 on local-claude reported failure: something odd/);
  assert.ok(!calls.some(([lane, q]) => q.pass.pass === 2 && lane !== 'local-claude'));
});

test('model-written 429 and rate limit text stops with a HAND without retrying the failed work', () => {
  const calls = [];
  const ex = executors(calls);
  ex['local-claude'] = (r) => { calls.push(['local-claude', r]); return { ok: false, why: 'The 429 and rate limit regression test failed' }; };
  const r = runManaged(controlledRoute(base(ex)));
  assert.equal(r.status, 'hand', r.why);
  assert.equal(r.diagnosis.cause, 'unknown');
  assert.deepEqual(calls.map(([lane]) => lane), ['local-llm', 'cloud-build', 'local-claude']);
});

for (const [lane, pass] of [['cloud-build', 1], ['cloud-final', 4]]) {
  test(`a submitted ${lane} run raises a HAND without failing over or running again on resume`, () => {
    const calls = [];
    const ex = executors(calls);
    const original = ex[lane];
    ex[lane] = (r) => {
      if (r.failover?.provider === 'codex') return original(r);
      calls.push([lane, r]);
      return { ok: false, unavailable: 'rate_limit', why: 'admission observation rate_limit_reached' };
    };
    // The fixture's qualified parent reports submitted:true and a closed original terminal.
    const opts = controlledRoute(base(ex));
    const r = runManaged(opts);
    assert.equal(r.status, 'hand', r.why);
    assert.equal(r.diagnosis.cause, 'rate_limit');
    assert.equal(calls.filter(([calledLane]) => calledLane === lane).length, 1, 'a possible branch push or MR submission is never repeated');
    const saved = readOwned(opts).route;
    assert.equal(saved.attempt.unit, `pass:${pass}`);
    assert.equal(saved.attempt.state, 'closed');
    assert.equal(saved.attempt.disposition, 'failed');
    const count = calls.length;
    assert.equal(runManaged(resume(opts, r)).status, 'hand');
    assert.equal(calls.length, count, 'a held submitted attempt never runs again');
  });
}

test('a spawn ETIMEDOUT raises a work-failure HAND without trying another provider', () => {
  const calls = [];
  const ex = executors(calls);
  ex['local-claude'] = (r) => { calls.push(['local-claude', r]); return undefined; };
  const opts = controlledRoute(base(ex), { terminal: (parent) => parent.unit === 'pass:2'
    ? { ...parent, parentTerminal: { ...parent.parentTerminal, status: null, spawnError: 'ETIMEDOUT' } } : parent });
  const r = runManaged(opts);
  assert.equal(r.status, 'hand', r.why);
  assert.equal(r.diagnosis.cause, 'work_failure');
  assert.deepEqual(calls.map(([lane]) => lane), ['local-llm', 'cloud-build', 'local-claude']);
});

test('no independent provider available: pass 3 is logged pending with the diagnosis, never collapsed onto one reviewer, and re-issued when capacity returns', () => {
  const calls = [];
  const state = { blocked: true };
  const opts = controlledRoute(base(executors(calls, { cloudReview: false })), { observation: claudeExhausted(state) });
  const first = runManaged(opts);
  assert.equal(first.status, 'hand');
  assert.equal(first.pending, true);
  assert.equal(first.diagnosis.cause, 'usage_limit');
  assert.match(first.why, /usage_limit/);
  assert.deepEqual(calls.map(([lane, q]) => [lane, q.pass.pass]), [['local-llm', 1], ['cloud-build', 1], ['local-codex', 2]], 'pass 3 never ran on codex beside a codex review');
  const saved = readOwned(opts).route;
  assert.equal(saved.pending.unit, 'pass:3');
  assert.equal(saved.pending.diagnosis.cause, 'usage_limit', 'the claim says WHY it waits');
  const waiting = runManaged(resume(opts, first));
  assert.equal(waiting.claimSha, first.claimSha, 'the same evidence does not rewrite the pending claim');
  state.blocked = false;
  const done = runManaged(resume(opts, waiting));
  assert.equal(done.status, 'handed-to-cloud', done.why);
  assert.deepEqual(calls.slice(3).map(([lane, q]) => [lane, q.pass.pass]), [['local-claude', 3], ['cloud-final', 4]]);
});

test('pass 1 Cloud implementation rate-limited on Claude fails over to Codex inside the same public grant', () => {
  const calls = [];
  const opts = controlledRoute(base(executors(calls)), { observation: (binding, full, ref) => binding.unit === 'pass:1' && ref.provider === 'claude'
    ? { ...full, rateLimitReachedType: 'usage_limit' } : full });
  const r = runManaged(opts);
  assert.equal(r.status, 'handed-to-cloud', r.why);
  const p1 = r.job.checkpoints.find(c => c.type === 'pass' && c.details.pass === 1);
  assert.equal(p1.details.provider, 'codex');
  assert.equal(p1.details.failover.diagnosis.cause, 'rate_limit');
  assert.equal(calls.filter(([lane]) => lane === 'cloud-build').length, 1, 'the refused provider was never invoked');
});

test('a private task never fails over to a provider its grant does not cover', () => {
  const calls = [];
  const r = runManaged(controlledRoute(base(executors(calls), { tasks: [{ ...TASK, privacy: 'private' }] }), { observation: claudeExhausted({ blocked: true }) }));
  assert.equal(r.status, 'hand');
  assert.equal(calls.length, 0);
});

test('Bonsai on a critical host fails over to a Claude decision at max effort on the review tier; the decision still edits nothing', () => {
  const calls = [];
  const opts = controlledRoute(base(executors(calls), { localLlmAvailable: false, hostVerdict: 'critical' }));
  const r = runManaged(opts);
  assert.equal(r.status, 'handed-to-cloud', r.why);
  assert.deepEqual(calls.map(([lane, q]) => [lane, q.pass.phase ?? q.pass.pass]), [['local-claude', 'decision'], ['cloud-build', 1], ['local-claude', 2], ['local-codex', 3], ['cloud-final', 4]]);
  const d = r.job.checkpoints.find(c => c.type === 'decision');
  assert.equal(d.workerId, 'local-llm', 'the decision slot keeps its lane');
  assert.equal(d.details.model, 'opus');
  assert.equal(d.details.effort, 'max');
  assert.deepEqual(d.details.changedFiles, []);
  assert.equal(d.details.failover.diagnosis.cause, 'host_unhealthy');
  assert.equal(d.details.failover.toLane, 'local-claude');
  assert.deepEqual(runManaged(resume(opts, r)), r, 'the failed-over decision restores');
});

// Owner, 2026-12-11: the handoff "must follow the same brain that local is using for its work". The decision
// Claude makes on an overloaded host is asked from the SAME request the local brain gets on a fit host: same task,
// source, head, role, skills, validators and owner gates, the same plan and scope. Only the model/effort the pass
// names and the failover record differ. The work lands in the same job, under the same decision slot.
test('an overloaded-host handoff asks Claude the same thing the local brain is asked: same task, flow and job', () => {
  const okCalls = [], hotCalls = [];
  runManaged(controlledRoute(base(executors(okCalls), { localLlmAvailable: true, hostVerdict: 'ok' })));
  const r = runManaged(controlledRoute(base(executors(hotCalls), { localLlmAvailable: false, hostVerdict: 'critical' })));
  assert.equal(r.status, 'handed-to-cloud', r.why);
  const [localLane, local] = okCalls[0], [handLane, handed] = hotCalls[0];
  assert.deepEqual([localLane, handLane], ['local-llm', 'local-claude'], 'control: Bonsai on a fit host; Claude on a critical one');
  const { failover, pass: hp, ...handRest } = handed;
  const { pass: lp, ...localRest } = local;
  assert.deepEqual(handRest, localRest, 'task, source, head, role, skills, validators and owner gates are identical');
  assert.equal(hp.phase, lp.phase, 'same phase of the same flow (decision)');
  for (const k of Object.keys(lp)) if (!['lane', 'model', 'claudeModel', 'effort', 'tier'].includes(k)) assert.deepEqual(hp[k], lp[k], `pass.${k} unchanged`);
  assert.equal(failover.diagnosis.cause, 'host_unhealthy');
  assert.deepEqual(hotCalls.slice(1).map(([l, q]) => q.pass.pass), okCalls.slice(1).map(([l, q]) => q.pass.pass), 'the rest of the flow runs the same passes');
  assert.equal(new Set(r.job.checkpoints.map(c => c.jobId ?? r.job.id)).size, 1, 'one job carries all of it');
});

test('Bonsai unavailable without host evidence is unknown: the old HAND, nothing runs', () => {
  const calls = [];
  const r = runManaged(controlledRoute(base(executors(calls), { localLlmAvailable: false })));
  assert.equal(r.status, 'hand');
  assert.equal(calls.length, 0);
});

test('failover: false keeps the pre-failover behaviour (pending on the exhausted lane)', () => {
  const calls = [];
  const r = runManaged(controlledRoute(base(executors(calls), { failover: false }), { observation: claudeExhausted({ blocked: true }) }));
  assert.equal(r.status, 'hand');
  assert.equal(r.pending, true);
  assert.deepEqual(calls.map(([lane]) => lane), ['local-llm', 'cloud-build']);
});

test('a tampered stored failover (a work failure dressed as a failover) is refused on resume', () => {
  const calls = [];
  const opts = controlledRoute(base(executors(calls, { cloudReview: false })), { observation: claudeExhausted({ blocked: true }) });
  const first = runManaged(opts);
  assert.equal(first.pending, true);
  const forge = opts.continuation.forge;
  // Re-commit a claim body onto the tip, as a hostile or corrupt writer would.
  const recommit = (mutate) => {
    const tip = forge.refs.get(refName('job:top'));
    const body = JSON.parse(forge.commits.get(tip).message);
    mutate(body.route);
    const sha = forge.commit(JSON.stringify(body), null, tip);
    forge.refs.set(refName('job:top'), sha);
    return { claimSha: sha };
  };
  // Control: the untouched record re-committed still reads back and waits with its diagnosis.
  const control = runManaged(resume(opts, recommit(() => {})));
  assert.equal(control.pending, true);
  assert.equal(control.diagnosis?.cause, 'usage_limit', 'the re-commit path itself is readable');
  const r = runManaged(resume(opts, recommit((route) => {
    route.job.checkpoints.find(c => c.type === 'pass' && c.details.pass === 2).details.failover.diagnosis.cause = 'work_failure';
  })));
  assert.equal(r.status, 'hand');
  assert.equal(r.diagnosis, undefined, 'the tampered claim is refused before any unit is considered');
  assert.equal(calls.length, 3, 'nothing ran from the tampered claim');
});
