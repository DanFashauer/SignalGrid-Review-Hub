import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { runNext as runManaged, commandExecutor, executorsFromConfig, localLlmAvailableFor } from '../route-runner.mjs';
import { loadRoutingTable, resolveRoute, legacyRoutingTable } from '../../../lib/task-route.mjs';
import JobState from '../job-state.mjs';
import { claim, readRouteClaim, refName, saveRouteClaim } from '../../../work-queue.mjs';
import { controlledRoute, fixtureForge, runFixture as runNext } from './route-runner-fixture.mjs';
import './route-runner-local-first.test.mjs';

// Preserve every original Cloud-first assertion against its exact historical policy.
const table = legacyRoutingTable(loadRoutingTable());
const H0 = 'a'.repeat(40), H1 = 'b'.repeat(40), H2 = 'c'.repeat(40), H3 = 'd'.repeat(40);
// Passes 1 and 2 may produce a new head; pass 3 validates, and pass 4 hands off, the head it was given.
const queue = (over = {}) => [
  { id: 'job:low', status: 'queued', priority: 1, scope: 'scripts', dependencies: [], kind: 'docs-restamp', privacy: 'public' },
  { id: 'job:top', status: 'queued', priority: 9, scope: 'scripts/mac', dependencies: [], kind: 'gate-or-proof', privacy: 'public', ...over },
];
const base = (executors, extra = {}) => ({ tasks: queue(), scope: 'scripts', table, repo: 'org/repo', head: H0, executors, ...extra });

// Honest executors: each reports exactly what its route pass asked for.
const FINDINGS = [{ id: 'F1', severity: 'P2', text: 'missing refusal test' }];
const PROOF = { command: 'node scripts/preflight.mjs', exitCode: 0, tests: 436, pass: 436, fail: 0, skipped: 0, changedFiles: ['scripts/mac/local-brain/route-runner.mjs'] };
// A local session answers as reviewer on pass 2 and as validator on pass 3.
function session(lane, calls) {
  return (r) => {
    calls.push([lane, r]);
    const base = { ok: true, head: r.pass.pass === 2 ? H2 : r.head, effort: r.pass.effort, ...(r.pass.model ? { model: r.pass.model } : {}) };
    if (r.pass.pass === 2) return { ...base, findings: FINDINGS.map((f) => ({ ...f })) };
    return { ...base, proof: { ...PROOF }, findingsAnswered: (r.reviewFindings ?? []).map((f) => ({ id: f.id, disposition: 'fixed' })), openFindings: [] };
  };
}
function honest(calls = []) {
  return {
    'local-llm': (r) => { calls.push(['local-llm', r]); return { ok: true, head: r.head, model: 'bonsai', effort: r.pass.effort, source: { ...r.source }, plan: 'Implement the assigned public fix, then validate it.', changedFiles: [] }; },
    'cloud-build': (r) => { calls.push(['cloud-build', r]); return { ok: true, head: H1, provider: 'claude', model: r.pass.claudeModel, effort: r.pass.effort }; },
    'local-claude': session('local-claude', calls),
    'local-codex': session('local-codex', calls),
    'cloud-final': (r) => { calls.push(['cloud-final', r]); return { ok: true, head: r.head, provider: 'claude', model: r.pass.claudeModel, effort: r.pass.effort, deliveredRef: 'lane/local-mail-x@' + r.head }; },
  };
}

test('an empty or out-of-scope queue is idle, and nothing runs', () => {
  const calls = [];
  assert.deepEqual(runNext(base(honest(calls), { tasks: [] })), { status: 'idle' });
  assert.deepEqual(runNext(base(honest(calls), { scope: 'docs' })), { status: 'idle' });
  assert.equal(calls.length, 0);
});

test('the top-priority task runs Bonsai decisions -> Cloud implementation -> local review -> independent checks -> Cloud final', () => {
  const calls = [];
  const r = runNext(base(honest(calls)));
  assert.equal(r.status, 'handed-to-cloud');
  assert.equal(r.task, 'job:top');
  assert.deepEqual(calls.map(([lane, req]) => [lane, req.pass.pass]), [['local-llm', 1], ['cloud-build', 1], ['local-claude', 2], ['local-codex', 3], ['cloud-final', 4]]);
  assert.deepEqual(calls.map(([, req]) => req.head), [H0, H0, H1, H2, H2]);
  assert.equal(r.job.checkpoints.find((c) => c.type === 'cloud-handoff').details.headOut, H2, 'the handed-off artifact is the validated one');
  assert.equal(calls[0][1].role, 'devex-tooling-engineer');
  assert.equal(r.job.status, 'ASSIGNED', 'the cloud completes the job after its final review, not the runner');
  assert.equal(r.job.assignedWorkerId, 'cloud-final');
  const types = r.job.checkpoints.map((c) => c.type);
  assert.deepEqual(types.filter((t) => t !== 'handoff'), ['decision', 'pass', 'pass', 'pass', 'verification', 'cloud-handoff']);
  const handoffs = r.job.checkpoints.filter((c) => c.type === 'handoff').map((c) => c.details.to);
  assert.deepEqual(handoffs, ['cloud-build', 'local-claude', 'local-codex', 'cloud-final']);
});

test('the review findings reach pass 3 and the cloud hand-off, with pass 3 answers and open findings recorded', () => {
  const calls = [];
  const ex = honest(calls);
  const f3 = ex['local-codex'];
  ex['local-codex'] = (r) => ({ ...f3(r), openFindings: [{ id: 'F2', text: 'follow-up for cloud' }] });
  const r = runNext(base(ex));
  assert.equal(r.status, 'handed-to-cloud');
  const p3 = calls.find(([, req]) => req.pass.pass === 3)[1];
  assert.deepEqual(p3.reviewFindings.map((f) => f.id), ['F1']);
  const p4 = calls.find(([, req]) => req.pass.pass === 4)[1];
  assert.deepEqual(p4.reviewFindings.map((f) => f.id), ['F1']);
  assert.deepEqual(p4.findingsAnswered, [{ id: 'F1', disposition: 'fixed' }]);
  assert.deepEqual(p4.openFindings.map((f) => f.id), ['F2']);
  const hand = r.job.checkpoints.find((c) => c.type === 'cloud-handoff').details;
  assert.deepEqual(hand.reviewFindings.map((f) => f.id), ['F1']);
  assert.deepEqual(hand.openFindings.map((f) => f.id), ['F2']);
  const v = r.job.checkpoints.find((c) => c.type === 'verification').details;
  assert.deepEqual(v, { command: PROOF.command, exitCode: 0, passed: 436, tests: 436, pass: 436, fail: 0, skipped: 0 });
});

test('a review with no findings and an empty answers list still hands to cloud (the clean empty control)', () => {
  const ex = honest();
  const r2 = ex['local-claude'];
  ex['local-claude'] = (r) => { const x = r2(r); return r.pass.pass === 2 ? { ...x, findings: [] } : x; };
  const r = runNext(base(ex));
  assert.equal(r.status, 'handed-to-cloud');
  const hand = r.job.checkpoints.find((c) => c.type === 'cloud-handoff').details;
  assert.deepEqual(hand.reviewFindings, []);
  assert.deepEqual(hand.findingsAnswered, []);
});

test('zero optional counters remain admissible and survive in the verification receipt', () => {
  const ex = honest();
  const f3 = ex['local-codex'];
  ex['local-codex'] = (r) => ({ ...f3(r), proof: { ...PROOF, failed: 0, errors: 0, cancelled: 0, todo: 0 } });
  const r = runNext(base(ex));
  assert.equal(r.status, 'handed-to-cloud');
  const v = r.job.checkpoints.find((c) => c.type === 'verification').details;
  assert.deepEqual(v, {
    command: PROOF.command, exitCode: 0, passed: 436,
    tests: 436, pass: 436, fail: 0, skipped: 0,
    failed: 0, errors: 0, cancelled: 0, todo: 0,
  });
});

test('a task scoped under a dot-directory (.claude) is blocked by the proof policy, not bypassed', () => {
  const ex = honest();
  const f3 = ex['local-codex'];
  ex['local-codex'] = (r) => ({ ...f3(r), proof: { ...PROOF, changedFiles: ['.claude/skills/x/SKILL.md'] } });
  const r = runNext(base(ex, { tasks: [{ id: 'job:skill', status: 'queued', priority: 5, scope: '.claude', dependencies: [], kind: 'agent-or-skill', privacy: 'public' }], scope: '.claude' }));
  assert.equal(r.status, 'hand');
  assert.match(r.why, /did not pass the brain's proof policy/);
});

test('a Codex cloud reviewer keeps its own model choice at the review effort, and the hand-off records the provider', () => {
  const ex = honest();
  const f = ex['cloud-final'];
  ex['cloud-final'] = (r) => ({ ...f(r), provider: 'codex', model: 'codex-own-choice', effort: r.pass.effort });
  const r = runNext(base(ex, { fixtureProviders: { 'cloud-final': 'codex' } }));
  assert.equal(r.status, 'handed-to-cloud');
  const hand = r.job.checkpoints.find((c) => c.type === 'cloud-handoff').details;
  assert.equal(hand.provider, 'codex');
});

test('reviewLane local-codex swaps the two local sessions', () => {
  const calls = [];
  const r = runNext(base(honest(calls), { reviewLane: 'local-codex' }));
  assert.equal(r.status, 'handed-to-cloud');
  assert.deepEqual(calls.map(([lane]) => lane), ['local-llm', 'cloud-build', 'local-codex', 'local-claude', 'cloud-final']);
});

test('the review pass runs on the review tier (opus, max) even for a mechanical kind', () => {
  const calls = [];
  const r = runNext(base(honest(calls), { tasks: [queue()[0]] }));
  assert.equal(r.status, 'handed-to-cloud');
  const review = calls.find(([, req]) => req.pass.pass === 2)[1].pass;
  assert.equal(review.model, 'opus'); assert.equal(review.effort, 'max');
});

for (const [label, mutate, why] of [
  ['a missing executor for a lane', (e) => { delete e['local-codex']; }, /pass 3 on local-codex has no executor configured/],
  ['a pass that silently ran on a lower effort', (e) => { const f = e['local-claude']; e['local-claude'] = (r) => ({ ...f(r), effort: 'high' }); }, /ran at effort "high", route asked for max/],
  ['a review that silently ran on a smaller model', (e) => { const f = e['local-claude']; e['local-claude'] = (r) => ({ ...f(r), model: 'sonnet' }); }, /ran on "sonnet", route asked for opus/],
  ['pass 3 whose proof exits non-zero', (e) => { const f = e['local-codex']; e['local-codex'] = (r) => ({ ...f(r), proof: { ...PROOF, exitCode: 1 } }); }, /did not pass the brain's proof policy/],
  ['pass 3 whose proof reports a failed test despite exit 0 (Codex #2142 example: tests 2, pass 1, fail 1)', (e) => { const f = e['local-codex']; e['local-codex'] = (r) => ({ ...f(r), proof: { ...PROOF, tests: 2, pass: 1, fail: 1, skipped: 0 } }); }, /did not pass the brain's proof policy/],
  ['pass 3 whose proof reports failed despite all primary counters passing', (e) => { const f = e['local-codex']; e['local-codex'] = (r) => ({ ...f(r), proof: { ...PROOF, failed: 1 } }); }, /did not pass the brain's proof policy/],
  ['pass 3 whose proof reports errors despite all primary counters passing', (e) => { const f = e['local-codex']; e['local-codex'] = (r) => ({ ...f(r), proof: { ...PROOF, errors: 1 } }); }, /did not pass the brain's proof policy/],
  ['pass 3 whose proof reports cancelled despite all primary counters passing', (e) => { const f = e['local-codex']; e['local-codex'] = (r) => ({ ...f(r), proof: { ...PROOF, cancelled: 1 } }); }, /did not pass the brain's proof policy/],
  ['pass 3 whose proof reports todo despite all primary counters passing', (e) => { const f = e['local-codex']; e['local-codex'] = (r) => ({ ...f(r), proof: { ...PROOF, todo: 1 } }); }, /did not pass the brain's proof policy/],
  ['pass 3 whose proof skipped a test', (e) => { const f = e['local-codex']; e['local-codex'] = (r) => ({ ...f(r), proof: { ...PROOF, tests: 437, pass: 436, skipped: 1 } }); }, /did not pass the brain's proof policy/],
  ['pass 3 whose proof changed a file outside the task scope', (e) => { const f = e['local-codex']; e['local-codex'] = (r) => ({ ...f(r), proof: { ...PROOF, changedFiles: ['lib/signalgrid-core/x.ts'] } }); }, /did not pass the brain's proof policy/],
  ['pass 3 that does not answer a review finding', (e) => { const f = e['local-codex']; e['local-codex'] = (r) => ({ ...f(r), findingsAnswered: [] }); }, /did not answer review finding\(s\) F1/],
  ['pass 3 that validates a different head than it was given (Root #439/6896085944)', (e) => { const f = e['local-codex']; e['local-codex'] = (r) => ({ ...f(r), head: H3 }); }, /pass 3 on local-codex reported head d{40}, but was given c{40}/],
  ['a cloud hand-off that names a different artifact than the validated one', (e) => { const f = e['cloud-final']; e['cloud-final'] = (r) => ({ ...f(r), head: H3 }); }, /pass 4 on cloud-final reported head d{40}, but was given c{40}/],
  ['pass 3 answers with a null row beside a valid one (Codex #2142/4578862888)', (e) => { const f = e['local-codex']; e['local-codex'] = (r) => ({ ...f(r), findingsAnswered: [{ id: 'F1', disposition: 'fixed' }, null] }); }, /findingsAnswered must be a list of \{id, disposition\} rows/],
  ['pass 3 answers with an object instead of a list after a review with no findings (Codex #2142/4578862888)', (e) => {
    const r2 = e['local-claude']; e['local-claude'] = (r) => { const x = r2(r); return r.pass.pass === 2 ? { ...x, findings: [] } : x; };
    const f = e['local-codex']; e['local-codex'] = (r) => ({ ...f(r), findingsAnswered: {} });
  }, /findingsAnswered must be a list of \{id, disposition\} rows/],
  ['pass 3 answers a finding with a blank disposition', (e) => { const f = e['local-codex']; e['local-codex'] = (r) => ({ ...f(r), findingsAnswered: [{ id: 'F1', disposition: ' ' }] }); }, /findingsAnswered must be a list/],
  ['pass 3 open findings with a null row', (e) => { const f = e['local-codex']; e['local-codex'] = (r) => ({ ...f(r), openFindings: [null] }); }, /openFindings must be a list of \{id\} rows/],
  ['pass 3 proof that changed no files (a read-only kind has no policy path yet; Codex #2142/4578862890)', (e) => { const f = e['local-codex']; e['local-codex'] = (r) => ({ ...f(r), proof: { ...PROOF, changedFiles: [] } }); }, /changed no files: a read-only kind has no proof-policy path yet/],
  ['a review that returns no findings list', (e) => { const f = e['local-claude']; e['local-claude'] = (r) => { const x = f(r); if (r.pass.pass === 2) delete x.findings; return x; }; }, /returned no findings list/],
  ['an executor that throws', (e) => { e['local-llm'] = () => { throw new Error('model not loaded'); }; }, /pass 1 decision on local-llm has no proved original terminal and owned closure/],
  ['an executor that reports failure', (e) => { e['local-llm'] = () => ({ ok: false, why: 'out of memory' }); }, /reported failure: out of memory/],
  ['an executor that answers no head', (e) => { const f = e['local-llm']; e['local-llm'] = (r) => ({ ...f(r), head: 'abc' }); }, /changed the original head/],
  ['a Claude cloud reviewer reporting a smaller model (Root #2142/6896173894: provider claude, model haiku, effort max)', (e) => { const f = e['cloud-final']; e['cloud-final'] = (r) => ({ ...f(r), provider: 'claude', model: 'haiku', effort: 'max' }); }, /ran on "haiku", route asked for opus/],
  ['a cloud reviewer naming no provider', (e) => { const f = e['cloud-final']; e['cloud-final'] = (r) => { const x = f(r); delete x.provider; return x; }; }, /named no known cloud provider/],
  ['a cloud reviewer naming an unknown provider', (e) => { const f = e['cloud-final']; e['cloud-final'] = (r) => ({ ...f(r), provider: 'mystery' }); }, /named no known cloud provider/],
  ['a Codex cloud reviewer below the review effort', (e) => { const f = e['cloud-final']; e['cloud-final'] = (r) => ({ ...f(r), provider: 'codex', model: 'any', effort: 'high' }); }, /ran at effort "high", route asked for max/],
  ['a cloud hand-off with no delivered ref', (e) => { const f = e['cloud-final']; e['cloud-final'] = (r) => ({ ...f(r), deliveredRef: '' }); }, /named no delivered ref/],
]) {
  test(`refuses ${label}: a hand, the job INTERRUPTED with the reason, no later pass runs`, () => {
    const calls = [];
    const ex = honest(calls); mutate(ex);
    const r = runNext(base(ex));
    assert.equal(r.status, 'hand');
    assert.match(r.why, why);
    assert.equal(r.job.status, 'INTERRUPTED');
    assert.match(r.job.checkpoints.at(-1).details.reason, why);
    const stoppedAt = Number(r.why.match(/^pass (\d)/)[1]);
    assert.ok(calls.every(([, req]) => req.pass.pass <= stoppedAt), 'nothing after the failed pass ran');
  });
}

test('no Bonsai decision availability: a hand before anything runs (the prerequisite is never skipped)', () => {
  const calls = [];
  const r = runNext(base(honest(calls), { localLlmAvailable: false }));
  assert.equal(r.status, 'hand'); assert.match(r.why, /pass 1 is missing/); assert.equal(calls.length, 0);
});

test('an unknown kind: the capability-gap hand, routed to the cloud lane; nothing runs', () => {
  const calls = [];
  const r = runNext(base(honest(calls), { tasks: queue({ kind: 'no-such-kind' }) }));
  assert.equal(r.status, 'hand'); assert.match(r.why, /no route for kind/); assert.equal(r.whoCanUnblock, 'cloud lane'); assert.equal(calls.length, 0);
});

test('the review tier unavailable: pending, never run on a lower tier', () => {
  const calls = [];
  const r = runNext(base(honest(calls), { unavailableTiers: ['judgment'] }));
  assert.equal(r.status, 'hand'); assert.match(r.why, /pending/); assert.equal(calls.length, 0);
});

test('an unsupported review lane is refused', () => {
  const r = runNext(base(honest(), { reviewLane: 'cloud-final' }));
  assert.equal(r.status, 'hand'); assert.match(r.why, /refused/);
});

test('a starting head that is not a full sha is refused before anything runs', () => {
  const calls = [];
  const r = runNext(base(honest(calls), { head: 'HEAD' }));
  assert.equal(r.status, 'hand'); assert.equal(calls.length, 0);
});

test('an owner-gated kind still hands to cloud, and the hand-off records ownerGated', () => {
  const r = runNext(base(honest(), { tasks: queue({ kind: 'decision-record' }) }));
  assert.equal(r.status, 'handed-to-cloud');
  assert.equal(r.job.checkpoints.find((c) => c.type === 'cloud-handoff').details.ownerGated, true);
});

test('commandExecutor: JSON in on stdin, JSON out; a non-zero exit or non-JSON output is a failure, never a pass', () => {
  const echo = commandExecutor([process.execPath, '-e', 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log(JSON.stringify({ok:true,head:"' + H1 + '",effort:r.pass.effort}))})']);
  assert.deepEqual(echo({ pass: { effort: 'max' } }), { ok: true, head: H1, effort: 'max' });
  assert.equal(commandExecutor([process.execPath, '-e', 'process.exit(4)'])({}).ok, false);
  assert.equal(commandExecutor([process.execPath, '-e', 'console.log("not json")'])({}).ok, false);
  assert.throws(() => commandExecutor([]), /non-empty array/);
  assert.throws(() => executorsFromConfig(null), /object of lane/);
});

// Placement migration: Cloud implementation is required even when Bonsai decisions are available.
// These retain the existing public/private, provider/model/effort and named-model assertions.
function withCloudBuild(calls = [], over = {}) {
  const ex = honest(calls);
  ex['cloud-build'] = (r) => { calls.push(['cloud-build', r]); return { ok: true, head: H1, provider: 'claude', model: r.pass.claudeModel, effort: r.pass.effort, ...over }; };
  return ex;
}

test('a public task implements on cloud-build at its own tier after Bonsai decisions, then runs passes 2-4 unchanged', () => {
  const calls = [];
  const r = runNext(base(withCloudBuild(calls), { tasks: queue({ privacy: 'public' }) }));
  assert.equal(r.status, 'handed-to-cloud');
  assert.equal(r.route.offloaded, true);
  assert.deepEqual(calls.map(([lane, req]) => [lane, req.pass.pass]), [['local-llm', 1], ['cloud-build', 1], ['local-claude', 2], ['local-codex', 3], ['cloud-final', 4]]);
  const p1 = calls[1][1].pass;
  assert.equal(p1.tier, 'build', 'gate-or-proof implementation retains the task tier');
  assert.equal(p1.claudeModel, table.tiers.build.model);
  assert.equal(p1.effort, table.tiers.build.effort);
  const rec = r.job.checkpoints.find((c) => c.type === 'pass' && c.details.pass === 1).details;
  assert.equal(rec.lane, 'cloud-build');
  assert.equal(rec.provider, 'claude');
});

test('a mechanical kind implements at the mechanical tier, not the review tier', () => {
  const calls = [];
  const r = runNext(base(withCloudBuild(calls), { tasks: queue({ kind: 'docs-restamp', privacy: 'public' }) }));
  assert.equal(r.status, 'handed-to-cloud');
  assert.equal(calls[1][1].pass.tier, 'mechanical');
  assert.equal(calls[1][1].pass.claudeModel, table.tiers.mechanical.model);
});

test('privacy fails closed: a missing, private or unknown privacy value never invokes Cloud or local implementation', () => {
  for (const privacy of [undefined, 'private', 'Public', 'unknown', true]) {
    const calls = [];
    const r = runNext(base(withCloudBuild(calls), { tasks: queue({ privacy }) }));
    assert.equal(r.status, 'hand', `privacy ${JSON.stringify(privacy)} must not invoke coding`);
    assert.match(r.why, /pass 1 is missing/);
    assert.equal(calls.length, 0, `no executor runs for privacy ${JSON.stringify(privacy)}`);
  }
});

test('no cloud-build executor configured: even available Bonsai cannot implement the public task', () => {
  const calls = [];
  const ex = honest(calls); delete ex['cloud-build'];
  const r = runNext(base(ex, { tasks: queue({ privacy: 'public' }) }));
  assert.equal(r.status, 'hand');
  assert.match(r.why, /pass 1 is missing/);
  assert.equal(calls.length, 0);
});

test('Bonsai availability admits decisions only; first implementation is always Cloud', () => {
  const calls = [];
  const r = runNext(base(withCloudBuild(calls), { tasks: queue({ privacy: 'public' }) }));
  assert.equal(r.status, 'handed-to-cloud');
  assert.equal(r.route.offloaded, true);
  assert.equal(calls[0][0], 'local-llm');
  assert.equal(calls[1][0], 'cloud-build');
  assert.equal(calls[0][1].head, calls[1][1].head, 'the decision head did not change');
});

test('Cloud implementation must name a known provider and the routed model and effort', () => {
  for (const [over, re] of [
    [{ provider: undefined }, /named no known cloud provider/],
    [{ provider: 'other' }, /named no known cloud provider/],
    [{ model: 'wrong-model' }, /route asked for/],
    [{ effort: 'low' }, /route asked for high/],
  ]) {
    const calls = [];
    const r = runNext(base(withCloudBuild(calls, over), { tasks: queue({ privacy: 'public' }) }));
    assert.equal(r.status, 'hand', JSON.stringify(over));
    assert.match(r.why, re);
    assert.equal(calls.length, 2, 'only the decision and refused implementation ran');
  }
  const codex = runNext(base(withCloudBuild([], { provider: 'codex', model: 'codex-own-choice' }), { tasks: queue({ privacy: 'public' }), fixtureProviders: { 'cloud-build': 'codex' } }));
  assert.equal(codex.status, 'handed-to-cloud', 'a Codex cloud worker keeps its own model choice at the routed effort');
});

test('a Cloud Codex implementation may choose its own model but must name it: missing, blank or non-string is refused', () => {
  for (const model of [undefined, null, '', '   ', 42]) {
    const calls = [];
    const r = runNext(base(withCloudBuild(calls, { provider: 'codex', model }), { tasks: queue({ privacy: 'public' }), fixtureProviders: { 'cloud-build': 'codex' } }));
    assert.equal(r.status, 'hand', `model ${JSON.stringify(model)} must be refused`);
    assert.match(r.why, /offloaded pass named no model/);
    assert.equal(calls.length, 2, 'only the decision and refused implementation ran');
  }
  const r = runNext(base(withCloudBuild([], { provider: 'codex', model: 'codex-own-choice' }), { tasks: queue({ privacy: 'public' }), fixtureProviders: { 'cloud-build': 'codex' } }));
  const rec = r.job.checkpoints.find((c) => c.type === 'pass' && c.details.pass === 1).details;
  assert.equal(rec.provider, 'codex');
  assert.equal(rec.model, 'codex-own-choice', 'the receipt records the model the worker named');
});


// Carry #2553 strict host predicate coverage. Its older public-coding fallback
// expectation is superseded by the bound Bonsai-decision prerequisite.
test('local LLM is available only on a fit host with no operator opt-out: pressure, critical, unknown and a missing verdict all read unavailable', () => {
  assert.equal(localLlmAvailableFor({ hostVerdict: 'ok' }), true);
  assert.equal(localLlmAvailableFor({ hostVerdict: 'ok', operatorDisabled: true }), false);
  for (const v of ['pressure', 'critical', 'unknown', undefined, null, '', 'OK']) assert.equal(localLlmAvailableFor({ hostVerdict: v }), false, `verdict ${JSON.stringify(v)} must read unavailable`);
  assert.equal(localLlmAvailableFor(), false);
});

test('a starved host refuses required Bonsai decisions and starts no public or private coding', () => {
  const avail = localLlmAvailableFor({ hostVerdict: 'pressure' });
  const calls = [];
  const pub = runNext(base(withCloudBuild(calls), { tasks: queue({ privacy: 'public' }), localLlmAvailable: avail }));
  assert.equal(pub.status, 'hand');
  assert.match(pub.why, /Bonsai decision/);
  assert.ok(!calls.some(([lane]) => lane === 'local-llm'), 'the local LLM is never called on a starved host');
  assert.equal(calls.length, 0, 'Cloud coding never bypasses the required unavailable decision');
  const calls2 = [];
  const priv = runNext(base(withCloudBuild(calls2), { tasks: queue({ privacy: 'private' }), localLlmAvailable: avail }));
  assert.equal(priv.status, 'hand');
  assert.ok(!calls2.some(([lane]) => lane === 'local-llm' || lane === 'cloud-build'), 'a private task neither runs locally nor leaves the Mac');
  assert.equal(calls2.length, 0);
  const healthy = [];
  const admitted = runNext(base(withCloudBuild(healthy), { tasks: queue({ privacy: 'public' }), localLlmAvailable: localLlmAvailableFor({ hostVerdict: 'ok' }) }));
  assert.equal(admitted.status, 'handed-to-cloud');
  assert.deepEqual(healthy.slice(0, 2).map(([lane]) => lane), ['local-llm', 'cloud-build'], 'a healthy host permits decisions, then Cloud implementation');
});

const resume = (args, tip, taskId = 'job:top', over = {}) => ({ ...args,
  continuation: { ...args.continuation, taskId, expectedClaimSha: tip.claimSha, ...over } });
const readOwned = (args) => readRouteClaim({ ...args.continuation, taskId: 'job:top', expectedClaimSha: args.continuation.forge.refs.get(refName('job:top')) });

test('a newer higher-priority task cannot restart a claimed route with two completed units', () => {
  const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const calls = [];
  const [low, task] = queue();
  const urgent = { ...task, id: 'job:urgent', priority: 100 };
  const opts = controlledRoute(base(honest(calls), { tasks: [urgent, low, task] }));
  const owned = { ...opts.continuation, taskId: task.id };
  const route = resolveRoute(table, task.kind, { cloudBuildAvailable: true });
  const source = { repository: opts.repo, head: H0, taskId: task.id, scope: task.scope, taskSha256: digest(task) };
  const binding = { repository: opts.repo, taskId: task.id, taskSha256: source.taskSha256,
    startingCommit: H0, routeSha256: digest({ table, route }) };
  const job = new JobState(task.id, opts.repo, route.decision.lane, H0);
  let current = { v: 1, binding, job: job.snapshot(), attempt: null };
  let tip = claim({ ...owned, tasks: opts.tasks, route: current });
  assert.equal(tip.ok, true, 'the independent OWN fixture uses a real new bound claim');
  const save = (next) => {
    tip = saveRouteClaim({ ...owned, expectedClaimSha: tip.claimSha, route: next });
    assert.equal(tip.ok, true, tip.why);
    current = tip.route;
  };
  const originals = honest();
  const retain = (unit, id, pass, checkpoint) => {
    const attempt = { id, unit, lane: pass.lane, state: 'intent', disposition: null, parentTerminal: null };
    save({ ...current, attempt });
    const result = originals[pass.lane]({ task, head: H0, source, pass });
    assert.equal(result.ok, true);
    checkpoint(result);
    save({ ...current, job: job.snapshot(), attempt: { ...attempt, state: 'closed', disposition: 'completed', parentTerminal: {
      status: 0, signal: null, spawnError: null, ownedChildrenJoined: true, resultRef: digest(result),
    } } });
  };
  retain('decision', '1'.repeat(32), route.decision, result => {
    job.claim(route.decision.lane, job.getVersion());
    job.checkpoint({ type: 'decision', details: result }, job.getVersion(), route.decision.lane);
  });
  const build = route.passes[0];
  retain('pass:1', '2'.repeat(32), build, result => {
    job.handoff(build.lane, job.getVersion(), route.decision.lane);
    job.checkpoint({ type: 'pass', details: { pass: 1, lane: build.lane, tier: build.tier, provider: result.provider,
      model: result.model, effort: result.effort, headIn: H0, headOut: result.head } }, job.getVersion(), build.lane);
  });
  const saved = current.job.checkpoints;
  const resumed = runManaged(resume(opts, tip, task.id));
  assert.deepEqual(calls.map(([lane, request]) => [lane, request.task.id, request.head]), [
    ['local-claude', task.id, H1], ['local-codex', task.id, H2], ['cloud-final', task.id, H2],
  ], 'only unstarted units of the original claim may execute');
  assert.equal(resumed.status, 'handed-to-cloud');
  assert.equal(resumed.task, task.id);
  assert.deepEqual(resumed.job.checkpoints.slice(0, saved.length), saved);
});

test('a configured executor without qualified admission performs no claim or dispatch', () => {
  const calls = [];
  const opts = controlledRoute(base(honest(calls)));
  for (const beforeUnit of [(binding) => ({ state: 'unknown', reasonCode: 'usage_observation_unknown',
    observationRef: null, wakeAtMs: null, binding, executorRef: null }), undefined]) {
    const r = runManaged({ ...opts, beforeUnit });
    assert.equal(calls.length, 0, 'unqualified availability must not execute the actual decision');
    assert.equal(r.status, 'hand');
    assert.equal(r.pending, true);
    assert.equal(opts.continuation.forge.refs.size, 0);
  }
});

test('missing host adapter services are distinguished before any claim or executor', () => {
  for (const missing of ['beforeUnit', 'continuation', 'forge', 'lane', 'token']) {
    const calls = [];
    const opts = controlledRoute(base(honest(calls)));
    const forge = opts.continuation.forge;
    if (missing === 'beforeUnit' || missing === 'continuation') opts[missing] = undefined;
    else opts.continuation[missing] = undefined;
    const held = runManaged(opts);
    assert.equal(held.status, 'hand');
    assert.equal(held.pending, true);
    assert.equal(held.reasonCode, 'host_adapter_required', missing);
    assert.match(held.why, /host adapter/i);
    assert.equal(Object.hasOwn(held, 'wakeAtMs'), false);
    assert.equal(forge.refs.size, 0);
    assert.equal(forge.commits.size, 0);
    assert.equal(calls.length, 0);
  }
});

test('a held route returns only its recorded reset hint and never treats it as admission', () => {
  const calls = [];
  const opts = controlledRoute(base(honest(calls)), { observation: (request, full) => request.unit === 'pass:2' && !request.planning
    ? { ...full, ordinaryUsageAllowed: false, primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: full.observedAtMs / 1000 + 60 } } : full });
  const first = runManaged(opts);
  const retained = readOwned(opts);
  assert.equal(first.reasonCode, 'provider_unavailable');
  assert.equal(first.wakeAtMs, retained.route.pending.wakeAtMs);
  assert.ok(first.wakeAtMs > 0);
  assert.deepEqual(calls.map(([lane]) => lane), ['local-llm', 'cloud-build']);
  const commits = opts.continuation.forge.commits.size;
  const waiting = runManaged(resume(opts, first));
  assert.equal(waiting.wakeAtMs, first.wakeAtMs);
  assert.equal(waiting.claimSha, first.claimSha);
  assert.equal(opts.continuation.forge.commits.size, commits, 'an equal retained observation needs no new claim write');
  assert.equal(calls.length, 2, 'a hint never admits or retries the blocked unit');
  assert.deepEqual(readOwned(opts).route.job.checkpoints, retained.route.job.checkpoints);
  assert.doesNotMatch(JSON.stringify(waiting), /accountScope|limitId|fixture\.local-claude/);
});

test('a failed pending hint write cannot return a new or stale reset hint', () => {
  const calls = [];
  let resetSeconds = 60;
  const opts = controlledRoute(base(honest(calls)), { observation: (request, full) => request.unit === 'pass:2' && !request.planning
    ? { ...full, ordinaryUsageAllowed: false, primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: full.observedAtMs / 1000 + resetSeconds } } : full });
  const first = runManaged(opts);
  const retained = readOwned(opts);
  assert.ok(retained.route.pending.wakeAtMs > 0);
  resetSeconds = 120;
  const forge = opts.continuation.forge;
  const fastForward = forge.fastForward;
  forge.fastForward = (name, sha) => {
    const next = JSON.parse(forge.commits.get(sha).message);
    if (next.route?.pending) throw Object.assign(new Error('fixture pending-write conflict'), { status: 422 });
    return fastForward(name, sha);
  };
  const held = runManaged(resume(opts, first));
  assert.equal(held.reasonCode, 'provider_unavailable');
  assert.equal(Object.hasOwn(held, 'wakeAtMs'), false, 'an unrecorded observation cannot publish a hint');
  assert.equal(held.claimSha, retained.claimSha);
  assert.deepEqual(readOwned(opts), retained, 'the prior claim and checkpoint prefix stay intact');
  assert.equal(calls.length, 2);
});

test('a planning reset hint is not returned before a claim exists', () => {
  const calls = [];
  const opts = controlledRoute(base(honest(calls)), { observation: (request, full) => request.unit === 'pass:2'
    ? { ...full, ordinaryUsageAllowed: false, primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: full.observedAtMs / 1000 + 60 } } : full });
  const held = runManaged(opts);
  assert.equal(held.status, 'hand');
  assert.equal(held.reasonCode, 'provider_unavailable');
  assert.equal(Object.hasOwn(held, 'wakeAtMs'), false);
  assert.equal(opts.continuation.forge.refs.size, 0);
  assert.equal(calls.length, 0);
});

test('unqualified denied observations cannot expose a subscribed reset hint', () => {
  const cases = [
    { name: 'unknown state', fields: { state: 'unknown', reasonCode: 'usage_observation_unknown' } },
    { name: 'missing evidence', fields: { observationRef: null } },
    { name: 'malformed evidence', fields: { observationRef: { sha256: 'not-a-digest', producerSha256: '3'.repeat(64) } } },
    { name: 'non-null executor reference', fields: { executorRef: { issuerKind: 'subscription' } } },
    { name: 'non-reset exhaustion', fields: { reasonCode: 'spend_control_reached' } },
    { name: 'local decision', unit: 'decision', fields: {} },
    { name: 'invalid timestamp', fields: { wakeAtMs: 0 } },
  ];
  const exposed = [];
  for (const item of cases) {
    const calls = [];
    const opts = controlledRoute(base(honest(calls)), { beforeUnit: (request, observed) => request.planning || request.unit !== (item.unit ?? 'pass:2')
      ? observed : { ...observed, state: 'exhausted', reasonCode: 'rate_limit_reached', executorRef: null,
        wakeAtMs: 1_790_000_060_000, ...item.fields } });
    const held = runManaged(opts);
    assert.equal(held.status, 'hand', item.name);
    assert.equal(held.pending, true, item.name);
    assert.equal(held.reasonCode, 'provider_unavailable', item.name);
    assert.equal(calls.length, item.unit === 'decision' ? 0 : 2, item.name);
    assert.equal(readOwned(opts).route.pending.unit, item.unit ?? 'pass:2', item.name);
    assert.equal(readOwned(opts).route.pending.wakeAtMs, null, `${item.name}: unqualified hint must not be retained`);
    exposed.push([item.name, Object.hasOwn(held, 'wakeAtMs')]);
  }
  assert.deepEqual(exposed, cases.map(({ name }) => [name, false]));
});

test('invalid resume identity is distinct from missing host adapter services', () => {
  const calls = [];
  const opts = controlledRoute(base(honest(calls)));
  let reads = 0;
  const forge = opts.continuation.forge;
  const read = forge.read;
  forge.read = (...args) => { reads++; return read(...args); };
  const held = runManaged({ ...opts, continuation: { ...opts.continuation, taskId: 'job:top', expectedClaimSha: 'not-a-claim-sha' } });
  assert.equal(held.status, 'hand');
  assert.equal(held.pending, true);
  assert.equal(held.reasonCode, 'resume_identity_invalid');
  assert.equal(Object.hasOwn(held, 'wakeAtMs'), false);
  assert.equal(reads, 0);
  assert.equal(forge.refs.size, 0);
  assert.equal(forge.commits.size, 0);
  assert.equal(calls.length, 0);
});

test('a fresh claim rechecks the exact claim tip instead of dispatching from its planning read', () => {
  const calls = [];
  let planning;
  const opts = controlledRoute(base(honest(calls)), { beforeUnit: (request, observed) => {
    if (request.unit !== 'decision') return observed;
    if (request.planning) { planning = observed; return observed; }
    return planning;
  } });
  const blocked = runManaged(opts);
  assert.equal(blocked.pending, true);
  assert.equal(calls.length, 0);
  const saved = readOwned(opts);
  assert.equal(saved.route.attempt, null);
  assert.equal(saved.route.job.status, 'PENDING');
  assert.deepEqual(saved.route.pending, { unit: 'decision', reasonCode: 'provider_unavailable', observationRef: null, wakeAtMs: null });
});

test('a denied review preserves the completed prefix, then resumes the pinned task and hands off once', () => {
  const calls = [];
  let blocked = true;
  const opts = controlledRoute(base(honest(calls)), { observation: (request, full) => blocked && request.unit === 'pass:2' && !request.planning
    ? { ...full, ordinaryUsageAllowed: false, primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: full.observedAtMs / 1000 + 60 } } : full });
  const first = runManaged(opts);
  assert.equal(first.pending, true);
  assert.deepEqual(calls.map(([lane]) => lane), ['local-llm', 'cloud-build']);
  const retained = readOwned(opts).route;
  assert.equal(retained.attempt.unit, 'pass:1');
  assert.equal(retained.pending.unit, 'pass:2');
  assert.ok(retained.pending.wakeAtMs > 0);
  assert.doesNotMatch(JSON.stringify(retained), /accountScope|limitId|fixture\.local-claude/);
  const waiting = runManaged(resume(opts, first));
  assert.equal(waiting.claimSha, first.claimSha, 'same observation does not rewrite the pending claim');
  assert.equal(calls.length, 2);
  blocked = false;
  opts.tasks = [{ ...opts.tasks[1], id: 'job:urgent', priority: 100 }, ...opts.tasks];
  const done = runManaged(resume(opts, waiting));
  assert.equal(done.status, 'handed-to-cloud');
  assert.equal(done.task, 'job:top');
  assert.deepEqual(calls.map(([lane, request]) => [lane, request.head]), [['local-llm', H0], ['cloud-build', H0], ['local-claude', H1], ['local-codex', H2], ['cloud-final', H2]]);
  assert.deepEqual(done.job.checkpoints.slice(0, retained.job.checkpoints.length), retained.job.checkpoints);
  assert.deepEqual(runManaged(resume(opts, done)), done);
  assert.equal(calls.length, 5, 'readback of a completed handoff invokes no unit');
});

test('no matching terminal, a signalled original and a quota result without no-submit evidence stay held', () => {
  for (const variant of ['missing', 'signal', 'quota', 'different-result']) {
    const calls = [];
    const ex = honest(calls);
    if (variant === 'quota') ex['local-llm'] = () => { calls.push(['local-llm']); return { ok: false, why: 'quota 429' }; };
    const opts = controlledRoute(base(ex), { terminal: (parent) => variant === 'missing' ? null
      : variant === 'signal' ? { ...parent, parentTerminal: { ...parent.parentTerminal, status: null, signal: 'SIGTERM' } }
        : variant === 'different-result' ? { ...parent, resultSha256: 'f'.repeat(64) } : { ...parent, submitted: null } });
    const failed = runManaged(opts);
    assert.equal(failed.status, 'hand');
    assert.equal(calls.length, 1);
    const saved = readOwned(opts).route;
    assert.deepEqual(saved.job.checkpoints, []);
    assert.equal(saved.attempt.state, variant === 'signal' ? 'closed' : 'unknown');
    assert.equal(saved.attempt.disposition, variant === 'signal' ? 'failed' : null);
    assert.equal(runManaged(resume(opts, failed)).pending, true);
    assert.equal(calls.length, 1);
  }
});

test('a proved no-submit original can reconsider only the same next unit under fresh admission', () => {
  const calls = [];
  const ex = honest(calls);
  const f = ex['local-llm'];
  let deniedAtParent = true;
  ex['local-llm'] = request => deniedAtParent ? { ok: false, why: 'refused before starting' } : f(request);
  const opts = controlledRoute(base(ex), { terminal: (parent) => deniedAtParent ? { ...parent, submitted: false,
    parentTerminal: { ...parent.parentTerminal, status: 75 } } : parent });
  const first = runManaged(opts);
  assert.equal(first.pending, true);
  assert.equal(readOwned(opts).route.attempt.disposition, 'not_started');
  assert.deepEqual(calls, []);
  deniedAtParent = false;
  assert.equal(runManaged(resume(opts, first)).status, 'handed-to-cloud');
  assert.equal(calls[0][0], 'local-llm');
});

test('a joined no-submit label with an all-null original terminal remains unknown and cannot replay', () => {
  const calls = [];
  const ex = honest(calls);
  ex['local-llm'] = () => {
    calls.push(['local-llm']);
    return { ok: false, why: 'refused without a known original terminal' };
  };
  const opts = controlledRoute(base(ex), { terminal: parent => ({
    ...parent, submitted: false, parentTerminal: { ...parent.parentTerminal, status: null, signal: null, spawnError: null },
  }) });
  const held = runManaged(opts);
  assert.equal(held.status, 'hand');
  const saved = readOwned(opts).route;
  assert.equal(saved.attempt.state, 'unknown');
  assert.equal(saved.attempt.disposition, null);
  assert.deepEqual(saved.job.checkpoints, []);
  assert.deepEqual(saved.attempt.parentTerminal, {
    status: null, signal: null, spawnError: null, ownedChildrenJoined: true,
    resultRef: saved.attempt.parentTerminal.resultRef,
  });
  assert.equal(runManaged(resume(opts, held)).pending, true);
  assert.equal(calls.length, 1);
});

test('a restored pending decision needs exact true host availability while omitted availability retains its default', () => {
  const calls = [];
  let defer = true;
  const opts = controlledRoute(base(honest(calls)), { beforeUnit: (request, observed) =>
    defer && !request.planning && request.unit === 'decision'
      ? { ...observed, state: 'unknown', executorRef: null } : observed });
  const pending = runManaged(opts);
  const before = readOwned(opts);
  assert.equal(pending.pending, true);
  assert.equal(before.route.job.status, 'PENDING');
  defer = false;
  for (const localLlmAvailable of [false, null, 'unknown', 'true', 1, {}, []]) {
    const held = runManaged({ ...resume(opts, pending), localLlmAvailable });
    assert.equal(held.status, 'hand');
    assert.match(held.why, /unavailable on this host/);
    assert.equal(calls.length, 0);
    assert.deepEqual(readOwned(opts), before);
  }
  assert.equal(runManaged(resume(opts, pending)).status, 'handed-to-cloud');
  assert.equal(calls.length, 5);
});

test('a completed decision can resume later units while local host availability is unknown', () => {
  const calls = [];
  let defer = true;
  const opts = controlledRoute(base(honest(calls)), { beforeUnit: (request, observed) =>
    defer && !request.planning && request.unit === 'pass:1'
      ? { ...observed, state: 'unknown', executorRef: null } : observed });
  const pending = runManaged(opts);
  assert.equal(pending.pending, true);
  assert.deepEqual(calls.map(([lane]) => lane), ['local-llm']);
  const prefix = readOwned(opts).route.job.checkpoints;
  defer = false;
  const completed = runManaged({ ...resume(opts, pending), localLlmAvailable: null });
  assert.equal(completed.status, 'handed-to-cloud');
  assert.deepEqual(calls.map(([lane]) => lane), ['local-llm', 'cloud-build', 'local-claude', 'local-codex', 'cloud-final']);
  assert.deepEqual(completed.job.checkpoints.slice(0, prefix.length), prefix);
});

test('competing controllers of one tip cannot both dispatch and an in-flight original refuses readmission', () => {
  const forge = fixtureForge();
  const calls = [];
  let allow = false;
  let contender;
  let original;
  let entered = false;
  const ex = honest(calls);
  const runDecision = ex['local-llm'];
  ex['local-llm'] = request => {
    calls.push(['in-flight readback', runManaged(resume(original, { claimSha: forge.refs.get(refName('job:top')) }))]);
    return runDecision(request);
  };
  const opts = controlledRoute(base(ex), { forge, beforeUnit: (request, observed) => {
    if (!request.planning && request.unit === 'decision' && !allow) return { ...observed, state: 'exhausted', executorRef: null };
    if (!request.planning && request.unit === 'decision' && !entered) {
      entered = true;
      contender = runManaged(resume(opts, held));
    }
    return observed;
  } });
  original = opts;
  const held = runManaged(opts);
  allow = true;
  const losing = runManaged(resume(opts, held));
  assert.equal(losing.pending, true);
  assert.equal(contender.status, 'handed-to-cloud');
  assert.equal(calls[0][1].why, 'original route attempt is held');
  assert.equal(calls.filter(([lane]) => lane === 'local-llm').length, 1);
});

test('only an exact lost intent-write response settlement permits invoking the original', () => {
  for (const mode of ['settled', 'unknown']) {
    const forge = fixtureForge();
    const calls = [];
    const ff = forge.fastForward;
    let simulated = false;
    forge.fastForward = (name, sha) => {
      if (simulated) return ff(name, sha);
      simulated = true;
      if (mode === 'settled') ff(name, sha);
      throw new Error('fixture ambiguous write response');
    };
    const r = runManaged(controlledRoute(base(honest(calls)), { forge }));
    assert.equal(r.status, mode === 'settled' ? 'handed-to-cloud' : 'hand');
    assert.equal(calls.length, mode === 'settled' ? 5 : 0);
  }
});

test('wrong token, task body, repository, starting head and table fail before any resumed unit', () => {
  const calls = [];
  const opts = controlledRoute(base(honest(calls)), { observation: (request, full) => request.unit === 'pass:3' && !request.planning
    ? { ...full, ordinaryUsageAllowed: false } : full });
  const pending = runManaged(opts);
  assert.equal(calls.length, 3);
  const input = resume(opts, pending);
  for (const changed of [resume(opts, pending, 'job:top', { token: 'foreign' }), resume(opts, pending, 'job:low'),
    { ...input, tasks: [opts.tasks[0], { ...opts.tasks[1], revision: 2 }] }, { ...input, head: H3 },
    { ...input, repo: 'foreign/repo' }, { ...input, table: { ...table, unusedRule: 'different exact source' } }]) {
    assert.equal(runManaged(changed).status, 'hand');
  }
  assert.equal(calls.length, 3);
});

test('corrupt and mixed-source saved prefixes refuse even with a separately fresh observation', () => {
  const calls = [];
  const forge = fixtureForge();
  const opts = controlledRoute(base(honest(calls)), { forge, observation: (request, full) => request.unit === 'pass:4' && !request.planning
    ? { ...full, ordinaryUsageAllowed: false } : full });
  const held = runManaged(opts);
  const raw = forge.commits.get(held.claimSha);
  const record = JSON.parse(raw.message);
  const original = readOwned(opts).route;
  for (const corrupt of [
    (rows) => { rows[0].id = 3; },
    (rows) => { rows.splice(3, 1); },
    (rows) => { rows[0].details.source.scope = 'unsupported'; },
    (rows) => { rows.find(r => r.type === 'pass' && r.details.pass === 3).details.headIn = H3; },
    (rows) => { rows.at(-1).details.command = 'different validation'; },
    (rows) => { rows.push({ ...rows.at(-1), id: rows.length + 1 }); },
  ]) {
    const route = structuredClone(original);
    corrupt(route.job.checkpoints);
    raw.message = JSON.stringify({ ...record, route });
    assert.equal(runManaged(resume(opts, held)).status, 'hand');
    assert.equal(calls.length, 4);
  }
});

test('Bonsai and subscription admission must come from distinct issuers', () => {
  for (const kind of ['local', 'account']) {
    const calls = [];
    const opts = controlledRoute(base(honest(calls)), { beforeUnit: (request, observed) => {
      if (kind === 'local' && request.unit === 'decision') return { ...observed, executorRef: { ...observed.executorRef, issuerKind: 'subscription' } };
      if (kind === 'account' && request.unit === 'pass:1') return { ...observed, executorRef: { ...observed.executorRef, issuerKind: 'local-decision' } };
      return observed;
    } });
    assert.equal(runManaged(opts).pending, true);
    assert.deepEqual(calls, []);
    assert.equal(opts.continuation.forge.refs.size, 0);
  }
});


test('an extra private field on a child finding cannot become a public checkpoint', () => {
  const calls = [];
  const ex = honest(calls);
  const review = ex['local-claude'];
  ex['local-claude'] = (request) => ({ ...review(request), findings: [{ id: 'F1', accountScope: 'fixture-private-account' }] });
  const opts = controlledRoute(base(ex));
  const held = runManaged(opts);
  assert.equal(held.status, 'hand');
  assert.deepEqual(calls.map(([lane]) => lane), ['local-llm', 'cloud-build', 'local-claude']);
  const route = readOwned(opts).route;
  assert.equal(route.attempt.state, 'intent');
  assert.equal(route.attempt.unit, 'pass:2');
  assert.doesNotMatch(JSON.stringify(held), /fixture-private-account|accountScope/);
  assert.doesNotMatch(JSON.stringify([...opts.continuation.forge.commits.values()]), /fixture-private-account|accountScope/);
  assert.equal(runManaged(resume(opts, held)).pending, true);
  assert.equal(calls.length, 3);
});

test('the client label cannot substitute for the observed provider, model or local session', () => {
  const positiveCalls = [];
  const routed = controlledRoute(base(honest(positiveCalls)), { client: { 'cloud-build': 'codex-cli' } });
  assert.equal(runManaged(routed).status, 'handed-to-cloud');
  assert.equal(positiveCalls.length, 5, 'a qualified cloud client may use a different independently observed upstream');
  for (const offered of [
    { provider: { 'local-codex': 'claude' } },
    { client: { 'local-claude': 'codex-cli' } },
    { client: { 'local-codex': 'claude-code' } },
    { model: { 'cloud-final': 'haiku' } },
  ]) {
    const calls = [];
    const opts = controlledRoute(base(honest(calls)), offered);
    assert.equal(runManaged(opts).pending, true);
    assert.equal(calls.length, 0);
    assert.equal(opts.continuation.forge.refs.size, 0);
  }
});

test('a post-intent gateway identity change stays held despite an optimistic child result', () => {
  const calls = [];
  const opts = controlledRoute(base(honest(calls)), { terminal: (parent) => parent.unit === 'pass:1'
    ? { ...parent, executorRefSha256: 'a'.repeat(64) } : parent });
  const held = runManaged(opts);
  const saved = readOwned(opts).route;
  assert.equal(held.status, 'hand');
  assert.deepEqual(calls.map(([lane]) => lane), ['local-llm', 'cloud-build']);
  assert.equal(saved.attempt.state, 'unknown');
  assert.deepEqual(saved.job.checkpoints.map(c => c.type), ['decision']);
  assert.equal(runManaged(resume(opts, held)).pending, true);
  assert.equal(calls.length, 2);
});

test('an optional Codex model cannot contradict the qualified parent identity', () => {
  const calls = [];
  const ex = honest(calls);
  const validate = ex['local-codex'];
  ex['local-codex'] = request => ({ ...validate(request), model: 'unapproved-model' });
  const opts = controlledRoute(base(ex));
  const stopped = runManaged(opts);
  assert.match(stopped.why, /different model from the qualified executor/);
  assert.equal(readOwned(opts).route.attempt.disposition, 'failed');
  assert.deepEqual(calls.map(([lane]) => lane), ['local-llm', 'cloud-build', 'local-claude', 'local-codex']);
});

for (const implementationLane of ['local-codex', 'local-claude']) {
  test(`local history causal: ${implementationLane} cannot restore an implementation attributed to the opposite provider`, () => {
    const calls = [];
    const ex = honest(calls);
    const original = ex[implementationLane];
    ex[implementationLane] = request => {
      if (request.pass.pass !== 1) return original(request);
      calls.push([implementationLane, request]);
      return { ok: true, head: H1, provider: implementationLane === 'local-codex' ? 'codex' : 'claude',
        model: implementationLane === 'local-codex' ? 'codex-own-choice' : request.pass.model, effort: request.pass.effort };
    };
    const current = { ...table, implementationPolicy: { mode: 'local-first', preferredLane: 'local-codex', cloudEscalation: 'explicit' } };
    let pause = true;
    const opts = controlledRoute(base(ex, { table: current, implementationLane }), {
      beforeUnit: (request, result) => pause && !request.planning && request.unit === 'pass:2'
        ? { ...result, state: 'unknown', reasonCode: 'usage_observation_unknown', executorRef: null } : result,
    });
    assert.equal(runManaged(opts).status, 'hand');
    assert.equal(calls.length, 2, 'only the genuine decision and local implementation completed');
    const name = refName('job:top');
    const old = opts.continuation.forge.read(name);
    const damaged = JSON.parse(old.message);
    const implementation = damaged.route.job.checkpoints.find(row => row.type === 'pass' && row.details.pass === 1);
    implementation.details.provider = implementationLane === 'local-codex' ? 'claude' : 'codex';
    const mutatedTip = opts.continuation.forge.commit(JSON.stringify(damaged), 'b'.repeat(40), old.sha);
    opts.continuation.forge.fastForward(name, mutatedTip);
    pause = false;
    const held = runManaged({ ...opts, continuation: { ...opts.continuation, taskId: 'job:top', expectedClaimSha: mutatedTip } });
    assert.equal(held.status, 'hand', 'a contradictory stored provider must refuse before review or validation');
    assert.equal(calls.length, 2, 'no later executor may consume contradictory history');
    assert.equal(opts.continuation.forge.read(name).sha, mutatedTip, 'readback must leave the original record unchanged');
  });
}
