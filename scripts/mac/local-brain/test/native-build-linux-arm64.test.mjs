import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {nativeBuildExclusion} from '../../../lib/platform-native-build.mjs';

// Issue #301: the committed pnpm-workspace.yaml strips linux-arm64 as
// `lightningcss-linux-arm64-gnu`, `@rollup/rollup-linux-arm64-gnu`, ... but the
// probe built the bare `-linux-arm64` name, so only `@esbuild/linux-arm64` matched.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const workspace = readFileSync(resolve(repo, 'pnpm-workspace.yaml'), 'utf8');
const nowhere = resolve(repo, 'scripts/mac/local-brain/test/__no_such_root__');

test('linux-arm64 exclusion lists every stripped native family, matched to the override names', () => {
  const r = nativeBuildExclusion(repo, {platform: 'linux', arch: 'arm64'});
  assert.equal(r.excluded, true);
  assert.equal(r.target, 'linux-arm64');
  const expected = [
    '@rollup/rollup-linux-arm64-gnu',
    '@rolldown/binding-linux-arm64-gnu',
    '@esbuild/linux-arm64',
    'lightningcss-linux-arm64-gnu',
    '@tailwindcss/oxide-linux-arm64-gnu',
  ];
  for (const name of expected) {
    assert.match(workspace, new RegExp(`>${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}": "-"`), `override exists: ${name}`);
  }
  // rollup may be waived by a lockfile without rollup; the other four must be present.
  for (const name of expected.slice(1)) assert.ok(r.packages.includes(name), `${name} reported`);
});

test('linux-x64 stays unchanged: nothing is stripped, the build is mandatory', () => {
  assert.deepEqual(nativeBuildExclusion(repo, {platform: 'linux', arch: 'x64'}),
    {excluded: false, target: 'linux-x64', packages: [], reason: null});
});

test('missing workspace file still fails toward running the build', () => {
  assert.equal(nativeBuildExclusion(nowhere, {platform: 'linux', arch: 'arm64'}).excluded, false);
});
