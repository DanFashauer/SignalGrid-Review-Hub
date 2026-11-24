import test from 'node:test';
import assert from 'node:assert/strict';
import { runNext, commandExecutor, executorsFromConfig, localLlmAvailableFor } from '../route-runner.mjs';
import { loadRoutingTable } from '../../../lib/task-route.mjs';

const table = loadRoutingTable();
const H0 = 'a'.repeat(40), H1 = 'b'.repeat(40), H2 = 'c'.repeat(40), H3 = 'd'.repeat(40);
// Passes 1 and 2 may produce a new head; pass 3 validates, and pass 4 hands off, the head it was given.
const queue = (over = {}) => [
  { id: 'low', status: 'queued', priority: 1, scope: 'scripts', dependencies: [], kind: 'docs-restamp', privacy: 'public' },
  { id: 'top', status: 'queued', priority: 9, scope: 'scripts/mac', dependencies: [], kind: 'gate-or-proof', privacy: 'public', ...over },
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
  assert.equal(r.task, 'top');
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
  const r = runNext(base(ex, { tasks: [{ id: 'skill', status: 'queued', priority: 5, scope: '.claude', dependencies: [], kind: 'agent-or-skill', privacy: 'public' }], scope: '.claude' }));
  assert.equal(r.status, 'hand');
  assert.match(r.why, /did not pass the brain's proof policy/);
});

test('a Codex cloud reviewer keeps its own model choice at the review effort, and the hand-off records the provider', () => {
  const ex = honest();
  const f = ex['cloud-final'];
  ex['cloud-final'] = (r) => ({ ...f(r), provider: 'codex', model: 'codex-own-choice', effort: r.pass.effort });
  const r = runNext(base(ex));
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
  ['an executor that throws', (e) => { e['local-llm'] = () => { throw new Error('model not loaded'); }; }, /pass 1 decision on local-llm threw: model not loaded/],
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
  const codex = runNext(base(withCloudBuild([], { provider: 'codex', model: 'codex-own-choice' }), { tasks: queue({ privacy: 'public' }) }));
  assert.equal(codex.status, 'handed-to-cloud', 'a Codex cloud worker keeps its own model choice at the routed effort');
});

test('a Cloud Codex implementation may choose its own model but must name it: missing, blank or non-string is refused', () => {
  for (const model of [undefined, null, '', '   ', 42]) {
    const calls = [];
    const r = runNext(base(withCloudBuild(calls, { provider: 'codex', model }), { tasks: queue({ privacy: 'public' }) }));
    assert.equal(r.status, 'hand', `model ${JSON.stringify(model)} must be refused`);
    assert.match(r.why, /offloaded pass named no model/);
    assert.equal(calls.length, 2, 'only the decision and refused implementation ran');
  }
  const r = runNext(base(withCloudBuild([], { provider: 'codex', model: 'codex-own-choice' }), { tasks: queue({ privacy: 'public' }) }));
  const rec = r.job.checkpoints.find((c) => c.type === 'pass' && c.details.pass === 1).details;
  assert.equal(rec.provider, 'codex');
  assert.equal(rec.model, 'codex-own-choice', 'the receipt records the model the worker named');
});


// Carry #2553 strict host predicate coverage. Its older public-coding fallback
// expectation is superseded by the bound Bonsai-decision prerequisite.
// Host fitness (owner, 2026-11-22: the Mac ran at 91-95% swap while builds stopped as "model call failed").
test('local LLM is available only on a fit host with no operator opt-out: pressure, critical, unknown and a missing verdict all read unavailable', () => {
  assert.equal(localLlmAvailableFor({ hostVerdict: 'ok' }), true);
  assert.equal(localLlmAvailableFor({ hostVerdict: 'ok', operatorDisabled: true }), false);
  for (const v of ['pressure', 'critical', 'unknown', undefined, null, '', 'OK']) assert.equal(localLlmAvailableFor({ hostVerdict: v }), false, `verdict ${JSON.stringify(v)} must read unavailable`);
  assert.equal(localLlmAvailableFor(), false);
});

// #2553 reworked for the owner rule (#2605): a starved host means NO Bonsai decision, so the run stops
// with a hand for public and private work alike. It is never a reason to implement locally, and never a
// reason to skip the decision and code in the cloud. The control run proves the same queue DOES proceed on
// an "ok" host, so the hand below is caused by the host verdict and nothing else.
test('a starved host gives no Bonsai decision: public and private tasks both stop with a hand, nothing executes (owner rule)', () => {
  const ctlCalls = [];
  const ctl = runNext(base(withCloudBuild(ctlCalls), { tasks: queue({ privacy: 'public' }), localLlmAvailable: localLlmAvailableFor({ hostVerdict: 'ok' }) }));
  assert.notEqual(ctl.status, 'hand', 'control: an ok host lets the public task proceed');
  assert.ok(ctlCalls.length > 0, 'control: executors ran on an ok host');
  for (const hostVerdict of ['pressure', 'critical', 'unknown', undefined]) {
    const avail = localLlmAvailableFor({ hostVerdict });
    for (const privacy of ['public', 'private']) {
      const calls = [];
      const r = runNext(base(withCloudBuild(calls), { tasks: queue({ privacy }), localLlmAvailable: avail }));
      assert.equal(r.status, 'hand', `host=${hostVerdict} privacy=${privacy} must stop with a hand`);
      assert.ok(!calls.some(([lane]) => lane === 'local-llm'), 'the local LLM is never called on a starved host');
      assert.ok(!calls.some(([lane]) => lane === 'cloud-build'), 'no decision means no Cloud coding either');
    }
  }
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
