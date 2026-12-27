import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, writeFileSync, chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {resolveContainerEngine} from '../../../lib/container-engine.mjs';

const withEngine = (value, fn) => {
  const prior = process.env.CONTAINER_ENGINE;
  if (value === undefined) delete process.env.CONTAINER_ENGINE;
  else process.env.CONTAINER_ENGINE = value;
  try {
    return fn();
  } finally {
    if (prior === undefined) delete process.env.CONTAINER_ENGINE;
    else process.env.CONTAINER_ENGINE = prior;
  }
};

const assertRefused = (requested, result) => {
  assert.equal(result.ok, false);
  assert.equal(result.source, 'CONTAINER_ENGINE');
  assert.equal(result.engine, requested.trim());
  assert.match(result.detail, /not one of the engines this repo knows about/);
};

test('an unknown engine such as echo is refused', () => {
  assertRefused('echo', withEngine('echo', resolveContainerEngine));
});

test('an unknown engine with surrounding whitespace is refused after trimming', () => {
  assertRefused('  echo  ', withEngine('  echo  ', resolveContainerEngine));
});

test('a name differing from a known engine only by case is refused', () => {
  assertRefused('Docker', withEngine('Docker', resolveContainerEngine));
  assertRefused('PODMAN', withEngine('PODMAN', resolveContainerEngine));
});

test('an unknown engine is refused without being executed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'engine-unknown-'));
  const marker = join(dir, 'ran');
  const script = join(dir, 'fake-engine');
  writeFileSync(script, `#!/bin/sh\ntouch '${marker}'\necho 1.2.3\n`);
  chmodSync(script, 0o755);
  assertRefused(script, withEngine(script, resolveContainerEngine));
  assert.equal(existsSync(marker), false, 'the named program must not run');
});

// A stand-in engine, never the machine's own: rootless podman answers even `version` by starting a helper
// that outlives it, and the daily full check then waited for that helper until its job was cancelled.
test('unset and empty requests are not treated as an explicit request', () => {
  const dir = mkdtempSync(join(tmpdir(), 'engine-detected-'));
  const engine = join(dir, 'podman');
  writeFileSync(engine, '#!/bin/sh\necho stand-in\n');
  chmodSync(engine, 0o755);
  const priorPath = process.env.PATH;
  process.env.PATH = dir;
  try {
    for (const value of [undefined, '', '   ']) {
      const result = withEngine(value, resolveContainerEngine);
      assert.deepEqual([result.source, result.engine, result.version], ['auto-detected', 'podman', 'stand-in'], `value ${JSON.stringify(value)}`);
    }
  } finally {
    if (priorPath === undefined) delete process.env.PATH; else process.env.PATH = priorPath;
  }
});
