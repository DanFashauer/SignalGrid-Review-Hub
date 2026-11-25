import test from 'node:test';
import assert from 'node:assert/strict';
import { runNext } from '../route-runner.mjs';
import { loadRoutingTable } from '../../../lib/task-route.mjs';
import { reduceAvailability } from '../../../lib/usage-availability.mjs';
import { refName } from '../../../work-queue.mjs';
import { controlledRoute, fixtureForge } from './route-runner-fixture.mjs';

const H0 = 'a'.repeat(40), H1 = 'b'.repeat(40);
const POLICY = { mode: 'local-first', preferredLane: 'local-codex', cloudEscalation: 'explicit' };
const legacyTable = () => { const table = loadRoutingTable(); delete table.implementationPolicy; return table; };
const localTable = () => ({ ...legacyTable(), implementationPolicy: { ...POLICY } });
const task = { id: 'issue:fixture-local-first', status: 'queued', priority: 1, scope: 'scripts', dependencies: [], kind: 'gate-or-proof', privacy: 'public' };

function fixture({ table = localTable(), implementationLane, reviewLane, beforeUnit, terminal, result, omit = [], forge = fixtureForge(), taskRow = task } = {}) {
  const calls = [];
  const actor = lane => request => {
    calls.push([lane, request.pass.phase ?? request.pass.pass, request.task.id]);
    const pass = request.pass;
    if (pass.phase === 'decision') return { ok: true, head: request.head, model: 'bonsai', effort: 'max', source: { ...request.source }, plan: 'Implement and verify the exact public task.', changedFiles: [] };
    const provider = lane === 'local-codex' ? 'codex' : 'claude';
    const model = provider === 'codex' ? 'codex-own-choice' : pass.model ?? pass.claudeModel;
    const receipt = { ok: true, head: pass.pass === 1 ? H1 : request.head, provider, model, effort: pass.effort };
    if (pass.pass === 1) return result ? result(receipt) : receipt;
    if (pass.pass === 2) return { ...receipt, findings: [] };
    if (pass.pass === 3) return { ...receipt, proof: { command: 'fixture owned checks', exitCode: 0, tests: 2, pass: 2, fail: 0, skipped: 0, changedFiles: ['scripts/fixture.mjs'] }, findingsAnswered: [], openFindings: [] };
    return { ...receipt, deliveredRef: `fixture-verified@${request.head}` };
  };
  const executors = Object.fromEntries(['local-llm', 'local-codex', 'local-claude', 'cloud-build', 'cloud-final'].filter(lane => !omit.includes(lane)).map(lane => [lane, actor(lane)]));
  const args = controlledRoute({ tasks: [taskRow], scope: 'scripts', table, repo: 'fixture/repo', head: H0, executors, implementationLane, reviewLane }, { forge, beforeUnit, terminal });
  return { calls, args, forge, run: () => runNext(args) };
}

for (const [implementationLane, reviewLane] of [['local-codex', 'local-claude'], ['local-claude', 'local-codex']]) {
  test(`local-first causal: ${implementationLane} implements without a Cloud build`, () => {
    const f = fixture({ implementationLane, reviewLane });
    const result = f.run();
    assert.equal(result.status, 'handed-to-cloud');
    assert.equal(result.route.passes[0].lane, implementationLane, 'the admitted local implementation must be selected instead of Cloud');
    assert.deepEqual(f.calls.map(([lane, phase]) => [lane, phase]), [['local-llm', 'decision'], [implementationLane, 1], [reviewLane, 2], [implementationLane, 3], ['cloud-final', 4]]);
    assert.ok(f.calls.every(([, , id]) => id === task.id), 'one work ID survives every handoff');
    const build = result.job.checkpoints.find(row => row.type === 'pass' && row.details.pass === 1).details;
    assert.equal(build.provider, implementationLane === 'local-codex' ? 'codex' : 'claude');
    assert.equal(build.model, implementationLane === 'local-codex' ? 'codex-own-choice' : 'sonnet');
    assert.equal(f.calls.filter(([lane]) => lane === 'cloud-build').length, 0);
  });
}

test('local-first causal: unknown local admission cannot silently invoke the configured Cloud coder', () => {
  const f = fixture({ beforeUnit: (request, result) => request.unit === 'pass:1' && request.lane === 'local-codex'
    ? { ...result, state: 'unknown', reasonCode: 'usage_observation_unknown', executorRef: null } : result });
  const result = f.run();
  assert.equal(result.status, 'hand');
  assert.equal(result.pending, true);
  assert.deepEqual(f.calls, [], 'planning uncertainty must precede every claim and executor');
  assert.equal(f.forge.refs.size, 0);
});

for (const [implementationLane, reviewLane] of [['local-codex', 'local-claude'], ['local-claude', 'local-codex']]) {
  test(`local-first keeps completed local work while final Cloud review is unavailable (${implementationLane})`, () => {
    let finalAvailable = false;
    const finalRequests = [];
    const f = fixture({ implementationLane, reviewLane, beforeUnit: (request, result) => {
      if (request.unit !== 'pass:4') return result;
      finalRequests.push({ planning: request.planning, claimSha: request.claimSha, head: request.head });
      return finalAvailable ? result
        : { ...result, state: 'unknown', reasonCode: 'usage_observation_unknown', executorRef: null };
    } });

    const first = f.run();
    assert.equal(first.status, 'hand');
    assert.equal(first.pending, true);
    assert.deepEqual(f.calls.map(([lane, phase]) => [lane, phase]), [
      ['local-llm', 'decision'], [implementationLane, 1], [reviewLane, 2], [implementationLane, 3],
    ], 'local work should finish before checking the remote final stage');
    const tip = f.forge.read(refName(task.id));
    const held = JSON.parse(tip.message).route;
    assert.equal(held.pending.unit, 'pass:4');
    assert.equal(held.attempt.unit, 'pass:3');
    assert.equal(held.attempt.disposition, 'completed');
    assert.deepEqual(finalRequests.map(({ planning, head }) => [planning, head]), [[false, H1]]);
    assert.match(finalRequests[0].claimSha, /^[0-9a-f]{40}$/);

    finalAvailable = true;
    const result = runNext({ ...f.args, continuation: {
      ...f.args.continuation, taskId: task.id, expectedClaimSha: tip.sha,
    } });
    assert.equal(result.status, 'handed-to-cloud');
    assert.deepEqual(f.calls.map(([lane, phase, id]) => [lane, phase, id]), [
      ['local-llm', 'decision', task.id], [implementationLane, 1, task.id],
      [reviewLane, 2, task.id], [implementationLane, 3, task.id], ['cloud-final', 4, task.id],
    ]);
    assert.deepEqual(result.job.checkpoints.slice(0, held.job.checkpoints.length), held.job.checkpoints);
    assert.deepEqual(finalRequests.at(-1), { planning: false, claimSha: tip.sha, head: H1 });
  });
}

for (const [label, options] of [['explicit', { implementationLane: 'cloud-build' }], ['legacy', { table: legacyTable() }]]) {
  test(`a ${label} Cloud build still checks final review availability before claiming work`, () => {
    const f = fixture({ ...options, beforeUnit: (request, result) => request.unit === 'pass:4'
      ? { ...result, state: 'unknown', reasonCode: 'usage_observation_unknown', executorRef: null } : result });
    assert.equal(f.run().status, 'hand');
    assert.deepEqual(f.calls, []);
    assert.equal(f.forge.refs.size, 0);
  });
}

test('local-first causal: current bound ordinary usage admits a local implementation unit', () => {
  const now = 1_800_000_000_000;
  const binding = { binding: { repository: 'fixture/repo', taskId: task.id, taskSha256: '4'.repeat(64), startingCommit: H0, routeSha256: '6'.repeat(64) }, unit: 'pass:1', lane: 'local-codex', head: H0, claimSha: '8'.repeat(40), planning: false };
  const policy = { policySha256: '1'.repeat(64), maxAgeMs: 1000, rateLimitReachedTypes: [] };
  const producer = { id: 'fixture-reader', version: '1', sourceSha256: '2'.repeat(64) };
  const executorRef = { issuerKind: 'subscription', client: 'codex-cli', provider: 'codex', model: 'fixture-upstream-model', accountScope: 'fixture-account', limitId: 'fixture-shared-bucket', policySha256: policy.policySha256 };
  const observation = { producer: { ...producer, observationSha256: '3'.repeat(64) }, accountScope: executorRef.accountScope, limitId: executorRef.limitId, normalModelSlug: null, fullReadAtMs: now, observedAtMs: now, ordinaryUsageAllowed: true, spendControlReached: false, rateLimitReachedType: null, primary: null, secondary: null, credits: { hasCredits: false, unlimited: false, balance: 0 } };
  const result = reduceAvailability({ binding, executorRef, observation }, { binding, producer, executorRef, normalModelSlug: null }, now, policy);
  assert.equal(result.state, 'available');
  assert.deepEqual(result.executorRef, executorRef);
  assert.deepEqual(result.binding, binding);
});

test('local-first needs the selected local executor and does not infer escalation from its absence', () => {
  const f = fixture({ omit: ['local-codex'] });
  const result = f.run();
  assert.equal(result.status, 'hand');
  assert.deepEqual(f.calls, []);
  assert.equal(f.forge.refs.size, 0);
});

test('an explicitly selected public Cloud implementation retains the four original gates', () => {
  const f = fixture({ implementationLane: 'cloud-build' });
  const result = f.run();
  assert.equal(result.status, 'handed-to-cloud');
  assert.deepEqual(f.calls.map(([lane, phase]) => [lane, phase]), [['local-llm', 'decision'], ['cloud-build', 1], ['local-claude', 2], ['local-codex', 3], ['cloud-final', 4]]);
});

test('local implementation cannot send a private task into public claims and Cloud final', () => {
  const f = fixture({ taskRow: { ...task, privacy: 'private' } });
  assert.equal(f.run().status, 'hand');
  assert.deepEqual(f.calls, []);
  assert.equal(f.forge.refs.size, 0);
});

for (const implementationLane of ['local-llm', 'cloud-final', '', null, true]) {
  test(`an unsupported implementation selection ${JSON.stringify(implementationLane)} never starts work`, () => {
    const f = fixture({ implementationLane });
    assert.equal(f.run().status, 'hand');
    assert.deepEqual(f.calls, []);
    assert.equal(f.forge.refs.size, 0);
  });
}

test('the local writer cannot select its own lane as the independent reviewer', () => {
  const f = fixture({ implementationLane: 'local-codex', reviewLane: 'local-codex' });
  assert.equal(f.run().status, 'hand');
  assert.deepEqual(f.calls, []);
});

for (const [label, result] of [['provider', r => ({ ...r, provider: 'claude' })], ['model', r => ({ ...r, model: 'different-model' })], ['missing model', r => { const { model, ...rest } = r; return rest; }]]) {
  test(`a local build with a mismatched ${label} remains held and never tries Cloud`, () => {
    const f = fixture({ result });
    const first = f.run();
    assert.equal(first.status, 'hand');
    assert.equal(f.calls.filter(([lane]) => lane === 'cloud-build').length, 0);
    const tip = f.forge.read(refName(task.id));
    const second = runNext({ ...f.args, implementationLane: 'cloud-build', continuation: { ...f.args.continuation, taskId: task.id, expectedClaimSha: tip.sha } });
    assert.equal(second.status, 'hand');
    assert.equal(f.calls.filter(([, phase]) => phase === 1).length, 1);
  });
}

test('a pending local claim resumes its pinned lane despite a new Cloud preference', () => {
  let pause = true;
  const f = fixture({ beforeUnit: (request, result) => !request.planning && request.unit === 'pass:1' && pause
    ? { ...result, state: 'unknown', reasonCode: 'usage_observation_unknown', executorRef: null } : result });
  const first = f.run();
  assert.equal(first.status, 'hand');
  assert.deepEqual(f.calls.map(([lane]) => lane), ['local-llm']);
  const tip = f.forge.read(refName(task.id));
  pause = false;
  const next = runNext({ ...f.args, implementationLane: 'cloud-build', continuation: { ...f.args.continuation, taskId: task.id, expectedClaimSha: tip.sha } });
  assert.equal(next.status, 'handed-to-cloud');
  assert.equal(f.calls.filter(([lane]) => lane === 'local-llm').length, 1);
  assert.equal(f.calls.filter(([lane, phase]) => lane === 'local-codex' && phase === 1).length, 1);
  assert.equal(f.calls.filter(([lane]) => lane === 'cloud-build').length, 0);
});

test('an existing exact legacy Cloud prefix remains resumable after adding local-first policy', () => {
  let pause = true;
  const f = fixture({ table: legacyTable(), beforeUnit: (request, result) => !request.planning && request.unit === 'pass:2' && pause
    ? { ...result, state: 'unknown', reasonCode: 'usage_observation_unknown', executorRef: null } : result });
  assert.equal(f.run().status, 'hand');
  assert.deepEqual(f.calls.map(([lane]) => lane), ['local-llm', 'cloud-build']);
  const tip = f.forge.read(refName(task.id));
  pause = false;
  const result = runNext({ ...f.args, table: localTable(), continuation: { ...f.args.continuation, taskId: task.id, expectedClaimSha: tip.sha } });
  assert.equal(result.status, 'handed-to-cloud');
  assert.equal(f.calls.filter(([lane]) => lane === 'cloud-build').length, 1, 'the original completed implementation must never replay');
  assert.ok(f.calls.every(([, , id]) => id === task.id));
});
