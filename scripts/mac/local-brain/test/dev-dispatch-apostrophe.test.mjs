import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const script = fileURLToPath(new URL('../../../dev-dispatch.mjs', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [script, ...args], {encoding: 'utf8'});
const CLOUD_REASON = "  · long autonomous build; runs while you're away";

test('a typographic apostrophe in "while I’m away" routes to CLOUD with the existing reason', () => {
  const r = run('tidy the docs while I’m away');
  assert.equal(r.status, 0);
  assert.equal(r.stdout, `→ CLOUD\n${CLOUD_REASON}\n`);
});

test('the straight apostrophe and no apostrophe give the same answer', () => {
  for (const task of ["tidy the docs while I'm away", 'tidy the docs while Im away']) {
    const r = run(task);
    assert.equal(r.status, 0, task);
    assert.equal(r.stdout, `→ CLOUD\n${CLOUD_REASON}\n`, task);
  }
});

test('"while I’m out" and "while I’m gone" also route to CLOUD', () => {
  for (const word of ['out', 'gone']) {
    const r = run(`tidy the docs while I’m ${word}`);
    assert.equal(r.stdout, `→ CLOUD\n${CLOUD_REASON}\n`, word);
  }
});

test('a task with no signal still defaults to LOCAL', () => {
  const r = run('rename a variable');
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^→ LOCAL\n  · no strong signal/);
});

test('an empty task prints usage and exits 2', () => {
  for (const args of [[], ['   ']]) {
    const r = run(...args);
    assert.equal(r.status, 2);
    assert.match(r.stdout, /^Usage: pnpm run dispatch /);
  }
});
