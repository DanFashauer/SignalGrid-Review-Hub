import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveRoute, loadRoutingTable } from '../../../lib/task-route.mjs';

const baseTable = () => ({
  tiers: {
    judgment: { model: 'judgment-model', effort: 'max' },
    build: { model: 'build-model', effort: 'high' },
  },
  reviewTier: 'judgment',
  unavailableTierResolvesTo: 'judgment',
  lanes: {
    'local-llm': { mode: 'decision-only', effort: 'max' },
    'cloud-build': { pass: 1, required: true },
    'local-validate': { lanes: ['local-claude', 'local-codex'] },
  },
  kinds: {},
});

function route(entryExtra, withProp = true, opts = { cloudBuildAvailable: true }) {
  const table = baseTable();
  table.kinds.sample = { tier: 'build', role: 'tester', skills: [], validators: [], ...(withProp ? { localPublishable: entryExtra } : {}) };
  return resolveRoute(table, 'sample', opts);
}

// Fail closed: a field that is present but not the boolean true is an unknown, so the local route does not build it.
for (const [label, value] of [['false', false], ['"true"', 'true'], ['"yes"', 'yes'], ['1', 1], ['0', 0], ['null', null], ['{}', {}], ['undefined', undefined]]) {
  test(`localPublishable ${label} is not locally publishable: pass 1 stays cloud-build, never complete, handed to the cloud lane`, () => {
    const r = route(value);
    assert.equal(r.refused, false);
    assert.equal(r.localPublishable, false);
    assert.equal(r.complete, false);
    assert.equal(r.handTo, 'cloud lane');
    assert.equal(r.passes[0].lane, 'cloud-build');
    assert.equal(r.passes[0].missing, true);
  });
}

test('cloud coding unavailable and not locally publishable: still blocked and handed to the cloud lane, never local', () => {
  const r = route(false, true, { cloudBuildAvailable: false });
  assert.equal(r.localPublishable, false);
  assert.equal(r.complete, false);
  assert.equal(r.offloaded, false);
  assert.equal(r.handTo, 'cloud lane');
  assert.equal(r.passes[0].lane, 'cloud-build');
  assert.equal(r.passes[0].missing, true);
});

test('boolean true is locally publishable and unchanged', () => {
  const r = route(true);
  assert.equal(r.localPublishable, true);
  assert.equal(r.complete, true);
  assert.equal('handTo' in r, false);
  assert.equal(r.passes[0].missing, false);
});

test('absent localPublishable is unchanged: locally publishable, complete with cloud coding, incomplete without', () => {
  const yes = route(undefined, false);
  assert.equal(yes.localPublishable, true);
  assert.equal(yes.complete, true);
  assert.equal('handTo' in yes, false);
  const no = route(undefined, false, { cloudBuildAvailable: false });
  assert.equal(no.localPublishable, true);
  assert.equal(no.complete, false);
  assert.equal(no.passes[0].missing, true);
});

test('the committed table: the kinds the local publish route refuses (SAFETY_MACHINERY, DECISION_PATH, OWNER_RESERVED) are not locally publishable, every other kind is', () => {
  const table = loadRoutingTable();
  const gated = new Set(['gate-or-proof', 'ci-workflow', 'agent-or-skill', 'decision-core', 'decision-record', 'launch-surface']);
  for (const kind of Object.keys(table.kinds)) {
    const r = resolveRoute(table, kind, { cloudBuildAvailable: true });
    assert.equal(r.localPublishable, !gated.has(kind), kind);
    assert.equal(r.complete, !gated.has(kind), kind);
    assert.equal(r.passes[0].lane, 'cloud-build', kind);
  }
});

// A field inherited through the prototype counts: reading only own properties would make an inherited false publishable.
test('inherited localPublishable false is not locally publishable', () => {
  const table = baseTable();
  table.kinds.sample = Object.assign(Object.create({ localPublishable: false }), { tier: 'build', role: 'tester', skills: [], validators: [] });
  const r = resolveRoute(table, 'sample', { cloudBuildAvailable: true });
  assert.equal(r.localPublishable, false);
  assert.equal(r.handTo, 'cloud lane');
});
