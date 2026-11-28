// dev-dispatch: a standalone `.env` token (start of task or after whitespace) is the existing
// "touches local secrets" LOCAL signal, `.env.local`-style names included. `config.env` keeps matching.
// Deterministic: runs the script as a child process and reads its output.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../../../dev-dispatch.mjs', import.meta.url));
const SECRETS = 'touches local secrets';

function dispatch(...args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { status: r.status, lines: r.stdout.split('\n') };
}

test('"update .env and open a pr" splits: secrets (LOCAL) ties with PR work (CLOUD)', () => {
  const r = dispatch('update .env and open a pr');
  assert.equal(r.status, 0);
  assert.equal(r.lines[0], '→ EITHER (split it)');
  assert.ok(r.lines.includes(`  · LOCAL for: ${SECRETS}`), r.lines.join('\n'));
  assert.ok(r.lines.includes('  · CLOUD for: PR / CI / review work'), r.lines.join('\n'));
});

test('"edit the .env file" routes LOCAL with the secrets reason', () => {
  const r = dispatch('edit the .env file');
  assert.equal(r.status, 0);
  assert.equal(r.lines[0], '→ LOCAL');
  assert.equal(r.lines[1], `  · ${SECRETS}`);
});

test('a .env at the very start of the task matches', () => {
  const r = dispatch('.env needs a new value');
  assert.equal(r.lines[0], '→ LOCAL');
  assert.equal(r.lines[1], `  · ${SECRETS}`);
});

test('.env.local-style names match', () => {
  const r = dispatch('rotate the key in .env.local');
  assert.equal(r.lines[0], '→ LOCAL');
  assert.equal(r.lines[1], `  · ${SECRETS}`);
});

// A `.env` named by path or in quotes is the same file: `apps/api/.env` is how it is usually written.
for (const task of ['edit apps/api/.env', 'update ./.env', 'change ".env" now', "change '.env' now", 'the file (.env) changed']) {
  test(`${JSON.stringify(task)} routes LOCAL with the secrets reason`, () => {
    const r = dispatch(task);
    assert.equal(r.lines[0], '→ LOCAL');
    assert.equal(r.lines[1], `  · ${SECRETS}`);
  });
}

// Words that merely contain "env" after a dot are not the file.
for (const task of ['tune the foo.envelope shape', 'configure .envoy sidecar']) {
  test(`${JSON.stringify(task)} is not a secrets signal`, () => {
    const r = dispatch(task);
    assert.ok(!r.lines.some((l) => l.includes(SECRETS)), r.lines.join('\n'));
  });
}

test('config.env keeps matching', () => {
  const r = dispatch('change config.env');
  assert.equal(r.lines[0], '→ LOCAL');
  assert.equal(r.lines[1], `  · ${SECRETS}`);
});

test('a task with no signal keeps the no-signal default', () => {
  const r = dispatch('refactor the helper module');
  assert.equal(r.status, 0);
  assert.equal(r.lines[0], '→ LOCAL');
  assert.match(r.lines[1], /no strong signal/);
});

test('an empty task prints usage and exits 2', () => {
  const r = dispatch();
  assert.equal(r.status, 2);
  assert.equal(r.lines[0], 'Usage: pnpm run dispatch "<what you want to do>"');
});
