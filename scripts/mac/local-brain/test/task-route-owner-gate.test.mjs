import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveRoute } from '../../../lib/task-route.mjs';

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

function route(entryExtra, withProp = true) {
  const table = baseTable();
  table.kinds.sample = { tier: 'build', role: 'tester', skills: [], validators: [], ...(withProp ? { ownerGated: entryExtra } : {}) };
  return resolveRoute(table, 'sample');
}

const pass4 = (r) => r.passes.find((p) => p.pass === 4).does;

// Fail closed: a gate that is present but not the boolean false is an unknown and must reserve the work for the owner.
for (const [label, value] of [['"true"', 'true'], ['"yes"', 'yes'], ['1', 1], ['null', null], ['{}', {}], ['boolean true', true]]) {
  test(`ownerGated ${label} resolves as owner-gated`, () => {
    const r = route(value);
    assert.equal(r.refused, false);
    assert.equal(r.ownerGated, true);
    assert.equal(pass4(r), 'final review of the final head; owner merges');
  });
}

test('ownerGated boolean false is not owner-gated', () => {
  const r = route(false);
  assert.equal(r.ownerGated, false);
  assert.equal(pass4(r), 'final review of the final head; DR-037 landing');
});

test('absent ownerGated is not owner-gated', () => {
  const r = route(undefined, false);
  assert.equal(r.ownerGated, false);
  assert.equal(pass4(r), 'final review of the final head; DR-037 landing');
});

// A gate inherited through the prototype is still a gate: reading only own properties would loosen it.
for (const [label, value] of [['true', true], ['"yes"', 'yes']]) {
  test(`inherited ownerGated ${label} resolves as owner-gated`, () => {
    const table = baseTable();
    table.kinds.sample = Object.assign(Object.create({ ownerGated: value }), { tier: 'build', role: 'tester', skills: [], validators: [] });
    const r = resolveRoute(table, 'sample');
    assert.equal(r.ownerGated, true);
    assert.equal(pass4(r), 'final review of the final head; owner merges');
  });
}

test('inherited ownerGated false is not owner-gated', () => {
  const table = baseTable();
  table.kinds.sample = Object.assign(Object.create({ ownerGated: false }), { tier: 'build', role: 'tester', skills: [], validators: [] });
  assert.equal(resolveRoute(table, 'sample').ownerGated, false);
});
