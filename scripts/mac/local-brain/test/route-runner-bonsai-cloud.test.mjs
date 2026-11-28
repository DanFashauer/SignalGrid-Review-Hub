import test from 'node:test';
import assert from 'node:assert/strict';
import * as runner from '../route-runner.mjs';
import { loadRoutingTable, resolveRoute } from '../../../lib/task-route.mjs';
import { runFixture as runNext } from './route-runner-fixture.mjs';

const { localLlmAvailableFor } = runner;

const table = loadRoutingTable();
const H0 = 'a'.repeat(40), H1 = 'b'.repeat(40);
const task = { id: 'job:public-one', status: 'queued', priority: 1, scope: 'scripts/mac', dependencies: [], kind: 'build-failure', privacy: 'public' };
function fixture({ decision = {}, cloud = {}, omit = [], extra = {} } = {}) {
  const calls = [];
  const executors = {
    'local-llm': (r) => {
      calls.push(['decision', r]);
      return { ok: true, head: r.head, model: 'bonsai', effort: 'max', source: { ...r.source }, plan: 'Implement the assigned public regression and fix, then validate.', changedFiles: [], ...decision };
    },
    'cloud-build': (r) => { calls.push(['coding', r]); return { ok: true, head: H1, provider: 'claude', model: 'sonnet', effort: 'high', ...cloud }; },
    'local-claude': (r) => { calls.push(['review', r]); return { ok: true, head: r.head, model: 'opus', effort: 'max', findings: [] }; },
    'local-codex': (r) => { calls.push(['validation', r]); return { ok: true, head: r.head, effort: 'high', findingsAnswered: [], openFindings: [], proof: { command: 'fixture check', exitCode: 0, tests: 1, pass: 1, fail: 0, skipped: 0, changedFiles: ['scripts/mac/fix.mjs'] } }; },
    'cloud-final': (r) => { calls.push(['final', r]); return { ok: true, head: r.head, provider: 'claude', model: 'opus', effort: 'max', deliveredRef: 'fixture/ref@' + r.head }; },
  };
  for (const lane of omit) delete executors[lane];
  return { calls, args: { tasks: [{ ...task }], scope: 'scripts', table, repo: 'example/public-fixture', head: H0, executors, ...extra } };
}

// Removing the cloud-only implementation branch must fail this real resolver/runner consumer case.
test('Bonsai decisions precede Cloud implementation even while Bonsai is available, with four numbered gates preserved', () => {
  const f = fixture();
  const r = runNext(f.args);
  assert.equal(r.status, 'handed-to-cloud');
  assert.deepEqual(f.calls.map(([phase]) => phase), ['decision', 'coding', 'review', 'validation', 'final']);
  assert.deepEqual(r.route.passes.map((p) => [p.pass, p.lane]), [[1, 'cloud-build'], [2, 'local-claude'], [3, 'local-codex'], [4, 'cloud-final']]);
  assert.equal(f.calls[0][1].head, H0);
  assert.equal(f.calls[1][1].head, H0, 'decisions must not produce implementation');
  assert.equal(f.calls[2][1].head, H1, 'source review receives Cloud implementation');
  assert.equal(f.calls[1][1].decision.source.taskId, task.id);
  assert.equal(f.calls[1][1].decision.source.repository, 'example/public-fixture');
  assert.equal(f.calls[1][1].decision.source.scope, task.scope);
  assert.equal(f.calls[1][1].decision.source.head, H0);
  assert.equal(f.calls[1][1].decision.source.taskSha256, 'cd27907b23a1c77f68a59dfe05debd5bc6a64d79ff6e9a330d5a15fb510de358');
  const rec = r.job.checkpoints.find((c) => c.type === 'decision');
  assert.deepEqual(rec.details.changedFiles, []);
  assert.equal(rec.details.head, H0);
  assert.equal(rec.workerId, 'local-llm');
  assert.equal(r.job.checkpoints.find((c) => c.type === 'pass' && c.details.pass === 1).details.lane, 'cloud-build');
  assert.equal(r.job.checkpoints.find((c) => c.type === 'cloud-handoff').details.headOut, H1);
});

test('Cloud missing or task not explicitly public never falls back to local implementation', () => {
  for (const privacy of [undefined, 'private', 'Public', true]) {
    const f = fixture({ extra: { tasks: [{ ...task, privacy }] } });
    const r = runNext(f.args);
    assert.equal(r.status, 'hand');
    assert.equal(f.calls.length, 0, `no execution for privacy=${JSON.stringify(privacy)}`);
  }
  const f = fixture({ omit: ['cloud-build'] });
  assert.equal(runNext(f.args).status, 'hand');
  assert.equal(f.calls.length, 0);
});

test('missing or unavailable local decision prerequisite never bypasses into Cloud coding', () => {
  for (const over of [{ omit: ['local-llm'] }, { extra: { localLlmAvailable: false } }]) {
    const f = fixture(over);
    assert.equal(runNext(f.args).status, 'hand');
    assert.equal(f.calls.length, 0);
  }
});

test('failed, foreign, malformed and edit-bearing Bonsai receipts stop before coding', () => {
  for (const decision of [
    { ok: false }, { model: 'other-local-model' }, { effort: 'high' }, { head: H1 },
    { plan: '' }, { changedFiles: ['scripts/mac/fix.mjs'] }, { patch: 'unapproved edit' },
    { source: { repository: 'foreign/repo', head: H0, taskId: task.id, scope: task.scope, taskSha256: '0'.repeat(64) } },
  ]) {
    const f = fixture({ decision });
    const r = runNext(f.args);
    assert.equal(r.status, 'hand', JSON.stringify(decision));
    assert.equal(r.job.status, 'INTERRUPTED');
    assert.deepEqual(f.calls.map(([phase]) => phase), ['decision']);
  }
});

test('each original task/source binding is checked rather than accepting a caller success label', () => {
  for (const key of ['repository', 'head', 'taskId', 'scope', 'taskSha256']) {
    const f = fixture();
    const original = f.args.executors['local-llm'];
    f.args.executors['local-llm'] = (r) => { const result = original(r); result.source[key] = 'foreign'; return result; };
    assert.equal(runNext(f.args).status, 'hand', key);
    assert.equal(f.calls.filter(([phase]) => phase === 'coding').length, 0);
  }
});

test('a decision executor cannot mutate the original queued task passed onward to Cloud', () => {
  const f = fixture();
  const original = f.args.executors['local-llm'];
  f.args.executors['local-llm'] = (r) => { const result = original(r); r.task.scope = 'outside-scope'; r.source.scope = 'outside-scope'; return result; };
  const r = runNext(f.args);
  assert.equal(r.status, 'handed-to-cloud');
  assert.equal(f.args.tasks[0].scope, task.scope);
  assert.equal(f.calls.find(([phase]) => phase === 'coding')[1].task.scope, task.scope);
});

test('a receipt for an earlier task body cannot authorize coding for a changed body at the same id and head', () => {
  const first = fixture();
  let oldReceipt;
  const original = first.args.executors['local-llm'];
  first.args.executors['local-llm'] = (r) => { oldReceipt = original(r); return oldReceipt; };
  assert.equal(runNext(first.args).status, 'handed-to-cloud');
  const next = fixture({ extra: { tasks: [{ ...task, body: 'A different public task body.' }] } });
  next.args.executors['local-llm'] = (r) => { next.calls.push(['decision', r]); return oldReceipt; };
  assert.equal(runNext(next.args).status, 'hand');
  assert.deepEqual(next.calls.map(([phase]) => phase), ['decision']);
});

test('unsupported Cloud providers or failed Cloud work stop after the decision without invoking review', () => {
  for (const cloud of [{ provider: 'unsupported' }, { ok: false }]) {
    const f = fixture({ cloud });
    assert.equal(runNext(f.args).status, 'hand');
    assert.deepEqual(f.calls.map(([phase]) => phase), ['decision', 'coding']);
  }
});

test('resolver keeps task tiers, independent review and owner-gated decision kinds without a local implementation fallback', () => {
  // decision-record moved off this example when it became localPublishable: false; architecture is the same
  // tier (judgment) and stays local, marked owner-gated in a copy of the table.
  const gatedTable = structuredClone(table); gatedTable.kinds.architecture.ownerGated = true;
  const r = resolveRoute(gatedTable, 'architecture', { cloudBuildAvailable: true });
  assert.equal(r.complete, true);
  assert.equal(r.ownerGated, true);
  assert.equal(r.decision?.lane, 'local-llm');
  assert.equal(r.decision?.model, 'bonsai');
  assert.equal(r.decision?.effort, 'max');
  assert.equal(r.passes[0].lane, 'cloud-build');
  assert.equal(r.passes[0].tier, 'judgment');
  assert.equal(r.passes[3].lane, 'cloud-final');
  for (const cloudBuildAvailable of [false, 'true', 1]) {
    assert.equal(resolveRoute(table, 'build-failure', { cloudBuildAvailable }).complete, false);
  }
});

test('the existing strict host predicate admits Bonsai decisions only for known ok, never unknown or pressure', () => {
  assert.equal(typeof localLlmAvailableFor, 'function', 'the separately authored host-availability transport must be present');
  assert.equal(localLlmAvailableFor({ hostVerdict: 'ok' }), true);
  for (const hostVerdict of [undefined, 'unknown', 'pressure', 'critical', 'OK', true]) {
    const f = fixture({ extra: { localLlmAvailable: localLlmAvailableFor({ hostVerdict }) } });
    assert.equal(runNext(f.args).status, 'hand');
    assert.equal(f.calls.length, 0);
  }
  assert.equal(localLlmAvailableFor({ hostVerdict: 'ok', operatorDisabled: true }), false);
});
