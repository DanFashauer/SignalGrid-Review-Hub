// #205: pure planner for the GitLab raised-hands issue. Injected data only: no network, no token, no file reads.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {planRaisedHandsRefresh} from '../../../lib/raised-hands-gitlab.mjs';

const md = (ids) => `# Raised hands\n\nbody\n\n<!-- hand-ids: ${ids.join(',')} -->\n`;
const issue = (iid, ids, extra = {}) => ({iid, state: 'opened', labels: ['raised-hands'], description: ids === null ? 'no marker' : md(ids), ...extra});

test('no open issue gives create', () => {
  const p = planRaisedHandsRefresh({markdown: md(['a', 'b']), issues: []});
  assert.deepEqual(p, {action: 'create', body: md(['a', 'b']), commentOn: ['a', 'b']});
});

test('closed or unlabelled issues are ignored', () => {
  const issues = [issue(1, ['a'], {state: 'closed'}), issue(2, ['a'], {labels: ['other']})];
  assert.equal(planRaisedHandsRefresh({markdown: md(['a']), issues}).action, 'create');
});

test('one open issue gives update with its iid', () => {
  const p = planRaisedHandsRefresh({markdown: md(['a']), issues: [issue(7, ['a'])]});
  assert.equal(p.action, 'update');
  assert.equal(p.iid, 7);
  assert.equal(p.body, md(['a']));
});

test('two open issues throws', () => {
  assert.throws(() => planRaisedHandsRefresh({markdown: md(['a']), issues: [issue(1, ['a']), issue(2, ['a'])]}), /more than one/);
});

test('same ids gives no comment', () => {
  assert.deepEqual(planRaisedHandsRefresh({markdown: md(['a', 'b']), issues: [issue(3, ['b', 'a'])]}).commentOn, []);
});

test('one new id gives exactly that id', () => {
  assert.deepEqual(planRaisedHandsRefresh({markdown: md(['a', 'b', 'c']), issues: [issue(3, ['a', 'b'])]}).commentOn, ['c']);
});

test('missing marker in the old body treats every id as new', () => {
  assert.deepEqual(planRaisedHandsRefresh({markdown: md(['a', 'b']), issues: [issue(3, null)]}).commentOn, ['a', 'b']);
});
