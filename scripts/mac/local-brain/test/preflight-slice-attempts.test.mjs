import test from 'node:test';
import assert from 'node:assert/strict';
import {aggregate, expectedSequence, planOf, planHash, sliceRecord, attemptOf, sameRunNotLater} from '../../../lib/preflight-slice.mjs';

const repo = '/tmp/fx-repo';
const plan = planOf(['a', 'b', 'c', 'd'].map((n) => ({name: `step ${n}`, cmd: ['true']})), repo);
const SHA = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
const COUNT = 2;
// A passing record for slice k, written by run attempt `attempt`; `fail` makes its first owned step fail.
function record(k, attempt, {fail = false, head = HEAD} = {}) {
  const steps = expectedSequence(plan, {index: k, count: COUNT}).map(([i, role], n) => [i, role, fail && n === 0 ? 'failed' : 'ok', fail && n === 0 ? 1 : 0]);
  return sliceRecord({slice: {index: k, count: COUNT}, checkout: SHA, prHead: head, attempt, plan, steps});
}
const judge = (records, attempt, jobResult = 'success') => aggregate({records, plan, count: COUNT, checkout: SHA, prHead: HEAD, attempt, jobResult});

test('a full single attempt still passes', () => {
  assert.equal(judge([record(1, '77.1'), record(2, '77.1')], '77.1').ok, true);
});
test('a partial re-run passes: slice 2 keeps attempt 1, slice 1 was re-run in attempt 2', () => {
  const v = judge([record(1, '77.1'), record(1, '77.2'), record(2, '77.1')], '77.2');
  assert.equal(v.ok, true, v.problems.join('; '));
});
test('the latest attempt wins: a slice that failed in attempt 1 and passed in attempt 2 passes', () => {
  assert.equal(judge([record(1, '77.1', {fail: true}), record(1, '77.2'), record(2, '77.1')], '77.2').ok, true);
});
test('the latest attempt wins the other way: passed then failed on re-run is a failure', () => {
  const v = judge([record(1, '77.1'), record(1, '77.2', {fail: true}), record(2, '77.1')], '77.2');
  assert.equal(v.ok, false);
  assert.match(v.problems.join('\n'), /FAILED/);
});
test('a failed slice that was not re-run still fails', () => {
  assert.equal(judge([record(1, '77.1', {fail: true}), record(2, '77.2')], '77.2').ok, false);
});
test('a slice with no record in any attempt is still refused', () => {
  const v = judge([record(2, '77.1')], '77.2');
  assert.equal(v.ok, false);
  assert.match(v.problems.join('\n'), /slice 1\/2 left no record/);
});
test('a record from another run is refused', () => {
  const v = judge([record(1, '77.2'), record(2, '99.1')], '77.2');
  assert.equal(v.ok, false);
  assert.match(v.problems.join('\n'), /never combined/);
});
test('a record from a LATER attempt is refused', () => {
  const v = judge([record(1, '77.1'), record(2, '77.3')], '77.2');
  assert.equal(v.ok, false);
  assert.match(v.problems.join('\n'), /never combined/);
});
test('an earlier-attempt record for another PR head is still refused', () => {
  const v = judge([record(1, '77.2'), record(2, '77.1', {head: 'c'.repeat(40)})], '77.2');
  assert.equal(v.ok, false);
  assert.match(v.problems.join('\n'), /names PR head/);
});
test('the same slice twice in the same attempt is still refused', () => {
  const v = judge([record(1, '77.2'), record(1, '77.2'), record(2, '77.2')], '77.2');
  assert.equal(v.ok, false);
  assert.match(v.problems.join('\n'), /recorded twice/);
});
test('a cancelled or failed slice job is still not a pass, even with every record present', () => {
  assert.equal(judge([record(1, '77.1'), record(2, '77.1')], '77.1', 'cancelled').ok, false);
});
test('no CI on either side combines nothing and a record without an attempt is refused in CI', () => {
  assert.equal(judge([record(1, null), record(2, null)], null).ok, true);
  assert.equal(judge([record(1, null), record(2, '77.1')], '77.1').ok, false);
  assert.equal(sameRunNotLater(attemptOf('77.1'), attemptOf('77.1')), true);
  assert.equal(sameRunNotLater(attemptOf('garbage'), attemptOf('77.1')), false);
  assert.ok(planHash(plan));
});
