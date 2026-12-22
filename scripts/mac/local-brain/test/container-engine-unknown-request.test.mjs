import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, writeFileSync, chmodSync, rmSync} from 'node:fs';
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

test('unset, empty and whitespace requests select the detected fixture engine', () => {
  // A real rootless engine can leave a pause process running after a version probe.
  // The hosted qualification lease holds until all of its child processes exit.
  const dir = mkdtempSync(join(tmpdir(), 'engine-probe-'));
  const priorPath = process.env.PATH;
  try {
    writeFileSync(join(dir, 'podman'), `#!/bin/sh
[ "$#" = 3 ] && [ "$1" = version ] && [ "$2" = --format ] && [ "$3" = '{{.Server.Version}}' ] || exit 1
printf '%s\\n' '1.2.3'
`, {mode: 0o700});
    process.env.PATH = dir;
    for (const value of [undefined, '', '   ']) {
      const result = withEngine(value, resolveContainerEngine);
      assert.deepEqual(result, {ok: true, engine: 'podman', version: '1.2.3', source: 'auto-detected', daemonless: true},
        `value ${JSON.stringify(value)}`);
    }
  } finally {
    if (priorPath === undefined) delete process.env.PATH;
    else process.env.PATH = priorPath;
    rmSync(dir, {recursive: true, force: true});
  }
});
