import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readCiWorkflows} from '../../../lib/ci-jobs.mjs';

const read = (files) => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-jobs-end-'));
  for (const [f, t] of Object.entries(files)) writeFileSync(join(dir, f), t);
  return readCiWorkflows(dir).jobs.map((j) => [j.id, j.label]);
};

test('keys under a later defaults: section are not jobs', () => {
  assert.deepEqual(read({'a.yml': `jobs:\n  build:\n    runs-on: u\ndefaults:\n  run:\n    shell: bash\nenv:\n  X: 1\n`}),
    [['a.yml:build', 'build']]);
});

test('keys under a later env: section are not jobs', () => {
  assert.deepEqual(read({'a.yml': `jobs:\n  build:\n    runs-on: u\nenv:\n  foo:\n    bar: 1\n`}),
    [['a.yml:build', 'build']]);
});

test('jobs: as the last section still reads every job', () => {
  assert.deepEqual(read({'a.yml': `name: x\nenv:\n  other:\n    a: 1\njobs:\n  one:\n    runs-on: u\n  two:\n    runs-on: u\n`}),
    [['a.yml:one', 'one'], ['a.yml:two', 'two']]);
});

test('a column-one comment inside the section does not end it', () => {
  assert.deepEqual(read({'a.yml': `jobs:\n  one:\n    runs-on: u\n# a comment at column one\n\n  two:\n    runs-on: u\ndefaults:\n  run:\n    shell: bash\n`}),
    [['a.yml:one', 'one'], ['a.yml:two', 'two']]);
});

test('two jobs keep their own name: labels and a later section does not leak in', () => {
  assert.deepEqual(read({'a.yml': `jobs:\n  one:\n    name: First\n    runs-on: u\n  two:\n    name: "Second"\n    runs-on: u\ndefaults:\n  run:\n    name: Leak\n`}),
    [['a.yml:one', 'First'], ['a.yml:two', 'Second']]);
});
