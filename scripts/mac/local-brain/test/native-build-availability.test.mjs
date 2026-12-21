import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {nativeBuildExclusion} from '../../../lib/platform-native-build.mjs';

const ARCH = {arm64: 'arm64', x64: 'x64', ia32: 'ia32', arm: 'arm'};
const target = `${process.platform}-${ARCH[process.arch] ?? process.arch}`;
const pkg = `@esbuild/${target}`;

// Source-shape fixtures only: no executable binary is created or run.
function fixture({parent = true, nativeAt = null, nativeMain = false}) {
  const root = mkdtempSync(join(tmpdir(), 'native-avail-'));
  const put = (rel, body) => {
    const p = join(root, rel);
    mkdirSync(join(p, '..'), {recursive: true});
    writeFileSync(p, body);
  };
  put('package.json', '{"name":"fx","private":true}');
  put('pnpm-workspace.yaml', `overrides:\n  "esbuild>${pkg}": "-"\n`);
  if (parent) {
    put('node_modules/esbuild/package.json', '{"name":"esbuild","version":"0.0.0","main":"lib/main.js"}');
    put('node_modules/esbuild/lib/main.js', 'module.exports = {};');
  }
  if (nativeAt) {
    const base = nativeAt === 'root' ? `node_modules/${pkg}` : `node_modules/esbuild/node_modules/${pkg}`;
    put(`${base}/package.json`, JSON.stringify({name: pkg, version: '0.0.0', ...(nativeMain ? {main: 'index.js'} : {})}));
    put(`${base}/bin/esbuild`, 'not an executable');
    if (nativeMain) put(`${base}/index.js`, 'module.exports = {};');
  }
  return root;
}
function check(opts) {
  const root = fixture(opts);
  try { return nativeBuildExclusion(root); } finally { rmSync(root, {recursive: true, force: true}); }
}

test('native package with no bare entry but a bin/esbuild path is not reported missing', () => {
  const r = check({nativeAt: 'root'});
  assert.equal(r.excluded, false);
  assert.deepEqual(r.packages, []);
  assert.equal(r.reason, null);
  assert.equal(r.target, target);
});
test('native package installed only under the esbuild consumer is not reported missing', () => {
  const r = check({nativeAt: 'nested'});
  assert.equal(r.excluded, false);
  assert.deepEqual(r.packages, []);
});
test('bare-resolvable native package stays non-excluded', () => {
  assert.equal(check({nativeAt: 'root', nativeMain: true}).excluded, false);
});
test('esbuild present but native binary absent keeps the original exclusion', () => {
  const r = check({});
  assert.equal(r.excluded, true);
  assert.deepEqual(r.packages, [pkg]);
  assert.match(r.reason, /not installed/);
});
test('missing esbuild parent and missing binary keeps the original exclusion', () => {
  const r = check({parent: false});
  assert.equal(r.excluded, true);
  assert.deepEqual(r.packages, [pkg]);
});

test('a root-visible esbuild binary can resolve without a hoisted esbuild parent', () => {
  const r = check({parent: false, nativeAt: 'root'});
  assert.deepEqual(r, {excluded: false, target, packages: [], reason: null});
});
