import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {nativeBuildExclusion} from '../../../lib/platform-native-build.mjs';

// Issue #301 matched the probe to the override names. Since 2026-12-15 (owner: "Intel (amd64) is no more it's all
// silicon based now", !269) the linux-arm64-gnu build tools are kept so CI runs in native arm64 Linux VMs: nothing is
// stripped for linux-arm64, and the probe must say so (a stale exclusion would skip the build there).
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const workspace = readFileSync(resolve(repo, 'pnpm-workspace.yaml'), 'utf8');
const nowhere = resolve(repo, 'scripts/mac/local-brain/test/__no_such_root__');
const kept = [
  '@rolldown/binding-linux-arm64-gnu',
  '@esbuild/linux-arm64',
  'lightningcss-linux-arm64-gnu',
  '@tailwindcss/oxide-linux-arm64-gnu',
];

test('linux-arm64 keeps its gnu build tools: no override strips them, the build is mandatory', () => {
  for (const name of kept) {
    assert.doesNotMatch(workspace, new RegExp(`>${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}": ['"]-['"]`), `not stripped: ${name}`);
  }
  assert.deepEqual(nativeBuildExclusion(repo, {platform: 'linux', arch: 'arm64'}),
    {excluded: false, target: 'linux-arm64', packages: [], reason: null});
});

test('linux-x64 stays unchanged: nothing is stripped, the build is mandatory', () => {
  assert.deepEqual(nativeBuildExclusion(repo, {platform: 'linux', arch: 'x64'}),
    {excluded: false, target: 'linux-x64', packages: [], reason: null});
});

test('missing workspace file still fails toward running the build', () => {
  assert.equal(nativeBuildExclusion(nowhere, {platform: 'linux', arch: 'arm64'}).excluded, false);
});
