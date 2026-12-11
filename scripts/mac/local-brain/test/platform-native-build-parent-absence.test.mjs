import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {nativeBuildExclusion} from '../../../lib/platform-native-build.mjs';

const target = process.platform + '-' + process.arch;
const rollup = '@rollup/rollup-' + target;
const rolldown = '@rolldown/binding-' + target;
const withoutRollup = [
  "lockfileVersion: '9.0'",
  'importers:',
  '  .:',
  '    dependencies:',
  "      vite: {specifier: '^8.3.5', version: '8.3.5'}",
  'packages:',
  '  vite@8.3.5: {}',
  '  rolldown@1.2.16: {}',
  'snapshots:',
  '  vite@8.3.5:',
  '    dependencies:',
  '      rolldown: 1.2.16',
  '  rolldown@1.2.16: {}',
  '',
].join('\n');
const withRollup = withoutRollup
  .replace('packages:\n', 'packages:\n  rollup@4.54.0: {}\n')
  .replace('snapshots:\n', 'snapshots:\n  rollup@4.54.0: {}\n')
  .replace('      rolldown: 1.2.16\n', '      rollup: 4.54.0\n      rolldown: 1.2.16\n');

function check({lock = withoutRollup, alsoStripRolldown = false, installedRollup = false} = {}) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'sg-native-lock-'));
  const put = (rel, contents) => writeFileSync(join(root, rel), contents);
  try {
    put('package.json', '{"name":"native-lock-fixture","private":true}');
    put('pnpm-workspace.yaml', 'overrides:\n  "rollup>' + rollup + '": "-"\n'
      + (alsoStripRolldown ? '  "rolldown>' + rolldown + '": "-"\n' : ''));
    if (lock !== null) put('pnpm-lock.yaml', lock);
    if (installedRollup) {
      mkdirSync(join(root, 'node_modules/rollup'), {recursive: true});
      put('node_modules/rollup/package.json', '{"name":"rollup","main":"index.cjs"}');
      put('node_modules/rollup/index.cjs', 'module.exports = {};');
    }
    return nativeBuildExclusion(root);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
}

test('a valid Rollup-free lock releases the stale Rollup override', () => {
  assert.deepEqual(check(), {excluded: false, target, packages: [], reason: null});
});

test('a missing required Rolldown binary still blocks the native build', () => {
  const result = check({alsoStripRolldown: true});
  assert.equal(result.excluded, true);
  assert.deepEqual(result.packages, [rolldown]);
});

test('retains strict Rollup checks for a locked transitive parent or installed parent', () => {
  for (const options of [{lock: withRollup}, {installedRollup: true}]) {
    const result = check(options);
    assert.equal(result.excluded, true);
    assert.deepEqual(result.packages, [rollup]);
  }
});

test('retains the Rollup check without valid, coherent package and snapshot indexes', () => {
  const locks = [
    null,
    'lockfileVersion: [',
    withoutRollup.replace("'9.0'", "'8.0'"),
    withoutRollup.replace('  rolldown@1.2.16: {}\nsnapshots:', 'snapshots:'),
    withoutRollup.slice(0, withoutRollup.indexOf('snapshots:')),
    withoutRollup.replace('  vite@8.3.5: {}', '  vite@8.3.5: []'),
    withoutRollup.replace('      rolldown: 1.2.16\n', '      rollup: 4.54.0\n'),
  ];
  for (const lock of locks) {
    const result = check({lock});
    assert.equal(result.excluded, true);
    assert.deepEqual(result.packages, [rollup]);
  }
});
