import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {nativeBuildExclusion} from '../../../lib/platform-native-build.mjs';

// The target triple comes from the function itself, so the fixtures are the
// same on every platform. Nothing is installed in the fixture directory, so a
// live override is unresolvable and therefore a blocker.
const emptyRoot = mkdtempSync(join(tmpdir(), 'native-comment-'));
const {target} = nativeBuildExclusion(emptyRoot);
rmSync(emptyRoot, {recursive: true, force: true});
const pkg = `@rollup/rollup-${target}`;
const key = `rollup>${pkg}`;

function run(yaml) {
  const root = mkdtempSync(join(tmpdir(), 'native-comment-'));
  try {
    writeFileSync(join(root, 'package.json'), '{"name":"fx","private":true}');
    if (yaml !== null) writeFileSync(join(root, 'pnpm-workspace.yaml'), yaml);
    return nativeBuildExclusion(root);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
}

const notExcluded = (r) => {
  assert.equal(r.excluded, false);
  assert.deepEqual(r.packages, []);
  assert.equal(r.reason, null);
  assert.equal(r.target, target);
};
const excluded = (r) => {
  assert.equal(r.excluded, true);
  assert.deepEqual(r.packages, [pkg]);
  assert.equal(r.target, target);
  assert.ok(r.reason && r.reason.includes(pkg));
};

test('a fully commented override is not an exclusion', () => {
  notExcluded(run(`overrides:\n  # "${key}": "-"\n`));
});

test('override text after a # on another entry line is not an exclusion', () => {
  notExcluded(run(`overrides:\n  "foo>bar": "1.0.0" # "${key}": "-"\n`));
});

test('a live double-quoted override is excluded', () => {
  excluded(run(`overrides:\n  "${key}": "-"\n`));
});

test('a live override with a trailing comment is excluded', () => {
  excluded(run(`overrides:\n  "${key}": "-" # stripped on purpose\n`));
});

test('a live single-quoted key is excluded', () => {
  excluded(run(`overrides:\n  '${key}': '-'\n`));
});

test('a live unquoted key is excluded', () => {
  excluded(run(`overrides:\n  ${key}: "-"\n`));
});

test('a commented line does not hide a live one', () => {
  excluded(run(`overrides:\n  # "${key}": "-"\n  "${key}": "-"\n`));
});

test('a missing workspace file is not an exclusion', () => {
  notExcluded(run(null));
});
