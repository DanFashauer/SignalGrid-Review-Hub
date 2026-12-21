import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const source = readFileSync(new URL('../../../../validate-sim-macos.sh', import.meta.url), 'utf8');
const start = source.indexOf('SGVAL_REDIS_URL=""');
const end = source.indexOf('echo; echo "== real-life simulator scenarios =="', start);
assert.ok(start >= 0 && end > start, 'select the actual Redis setup block');
const ID = 'a'.repeat(64);

async function fixture(t, { mode = '', simOnly = '', providedUrl = '' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'sg-redis-setup-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const server = createServer(socket => socket.end());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));

  const trace = join(root, 'trace');
  const lib = join(root, 'scripts', 'lib');
  mkdirSync(lib, { recursive: true });
  writeFileSync(trace, '');
  writeFileSync(join(lib, 'container-engine.sh'), 'SG_IMAGE_REDIS=fixture-redis:7\nsg_resolve_engine() { SG_ENGINE="$FIXTURE_ENGINE"; }\n');
  const engine = join(root, 'engine');
  writeFileSync(engine, `#!/bin/sh
printf '%s\\n' "$*" >> "$FIXTURE_TRACE"
case "$1" in
  create) [ "$FIXTURE_MODE" != create-failed ] || exit 12; printf '%s\\n' "$FIXTURE_ID" ;;
  start) [ "$FIXTURE_MODE" != start-failed ] ;;
  port) [ "$FIXTURE_MODE" != foreign-port ] || { echo "0.0.0.0:$FIXTURE_PORT"; exit; }
        echo "127.0.0.1:$FIXTURE_PORT" ;;
  exec) echo PONG ;;
  rm) [ "$FIXTURE_MODE" != cleanup-failed ] ;;
  *) exit 11 ;;
esac
`);
  chmodSync(engine, 0o700);
  const script = join(root, 'fixture.sh');
  writeFileSync(script, `set -uo pipefail
SIM_ONLY="$FIXTURE_SIM_ONLY"
${(source.match(/^REDIS_(?:CONTAINER|PORT)=.*$/gm) ?? []).join('\n')}
${source.slice(start, end)}
printf 'url=%s\\nambient=%s\\n' "$SGVAL_REDIS_URL" "\${REDIS_URL-unset}"
`);
  const child = spawn('/bin/bash', [script], { cwd: root, env: {
    PATH: '/usr/bin:/bin', FIXTURE_ENGINE: engine, FIXTURE_TRACE: trace, FIXTURE_MODE: mode,
    FIXTURE_ID: ID, FIXTURE_PORT: String(server.address().port), FIXTURE_SIM_ONLY: simOnly,
    ...(providedUrl && { REDIS_URL: providedUrl }),
  }, timeout: 5000 });
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const [status, signal] = await once(child, 'close');
  assert.equal(signal, null, stderr);
  const calls = readFileSync(trace, 'utf8').split('\n').filter(Boolean);
  return { status, stdout, stderr, calls, url: `redis://127.0.0.1:${server.address().port}` };
}

test('Redis setup owns a loopback-only, engine-assigned port and cleans up the exact container ID', async t => {
  const result = await fixture(t);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.calls, [
    'create --publish 127.0.0.1::6379 fixture-redis:7', `start ${ID}`, `port ${ID} 6379/tcp`,
    `exec ${ID} redis-cli ping`, `rm -f -v ${ID}`,
  ]);
  assert.ok(result.stdout.includes(`url=${result.url}\nambient=unset\n`));
});

for (const mode of ['create-failed', 'start-failed', 'foreign-port']) {
  test(`Redis setup leaves the proof URL unset after ${mode} and never removes a foreign container`, async t => {
    const result = await fixture(t, { mode });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes('url=\nambient=unset\n'));
    assert.deepEqual(result.calls.filter(call => call.startsWith('rm ')), mode === 'create-failed' ? [] : [`rm -f -v ${ID}`]);
    assert.equal(result.calls.some(call => call.startsWith('exec ')), false);
  });
}

test('Redis cleanup failure makes the run fail and identifies the owned container', async t => {
  const result = await fixture(t, { mode: 'cleanup-failed' });
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes(ID));
});

test('a caller-provided URL is confined to the enrollment proof without managing containers', async t => {
  const result = await fixture(t, { providedUrl: 'redis://127.0.0.1:1234' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.calls, []);
  assert.ok(result.stdout.includes('url=redis://127.0.0.1:1234\nambient=unset\n'));
});

test('sim-only runs do not provision Redis', async t => {
  const result = await fixture(t, { simOnly: '--sim-only' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.calls, []);
  assert.ok(result.stdout.includes('url=\nambient=unset\n'));
});
