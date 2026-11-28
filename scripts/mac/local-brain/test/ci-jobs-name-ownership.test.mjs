import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readCiWorkflows} from '../../../lib/ci-jobs.mjs';

const read = (files) => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-jobs-own-'));
  for (const [f, t] of Object.entries(files)) writeFileSync(join(dir, f), t);
  return readCiWorkflows(dir).jobs.map((j) => [j.id, j.label]);
};

test('#2544: unnamed job with named steps keeps its id', () => {
  assert.deepEqual(read({'a.yml': `name: x\njobs:\n  build:\n    runs-on: ubuntu\n    steps:\n      - name: Checkout\n        uses: x\n        with:\n          name: artifact\n`}),
    [['a.yml:build', 'build']]);
});

test('#2544: unnamed job followed by a named sibling does not borrow its name', () => {
  assert.deepEqual(read({'a.yml': `jobs:\n  one:\n    runs-on: u\n  two:\n    name: Second\n    runs-on: u\n`}),
    [['a.yml:one', 'one'], ['a.yml:two', 'Second']]);
});

test('#2544: explicit names stay, quotes stripped, distinct sibling stays', () => {
  assert.deepEqual(read({'a.yml': `jobs:\n  one:\n    name: "First job"\n    steps:\n      - name: s\n  two:\n    name: 'Second'\n  three:\n    name: Third\n`}),
    [['a.yml:one', 'First job'], ['a.yml:three', 'Third'], ['a.yml:two', 'Second']]);
});

test('#2544: a direct name after more than 400 characters is still found', () => {
  const pad = Array.from({length: 30}, (_, i) => `    # filler line number ${i} of padding`).join('\n');
  assert.ok(pad.length > 400);
  assert.deepEqual(read({'a.yml': `jobs:\n  late:\n${pad}\n    name: Late name\n    runs-on: u\n  next:\n    runs-on: u\n`}),
    [['a.yml:late', 'Late name'], ['a.yml:next', 'next']]);
});
