import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const harness = readFileSync(new URL('../../../../validate-sim-macos.sh', import.meta.url), 'utf8');
const start = harness.indexOf('PLAT="$(uname');
const end = harness.indexOf('echo "-- build api-server', start);
assert.ok(start >= 0 && end > start, 'the real native setup block must be selected');
const excerpt = harness.slice(start, end);
const quote = value => `'${value.replaceAll("'", "'\\''")}'`;

test('Mac validation retains separate logs for each run and each gate', t => {
  const root = mkdtempSync(join(tmpdir(), 'sg-validation-logs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const setupStart = harness.indexOf('# perl-based timeout');
  const setupEnd = harness.indexOf('# tsx needs', setupStart);
  assert.ok(setupStart >= 0 && setupEnd > setupStart, 'select the actual logging and install block');
  // Keep the old script's fixed logs inside this fixture when running the regression on the base.
  const setup = harness.slice(setupStart, setupEnd).replaceAll('/tmp/sgval_', '$TMPDIR/sgval_');
  const script = `set -uo pipefail
node() { echo v24; }
run() { echo "$FIXTURE_MARKER dependencies"; }
${setup}
gate 'proof:sample-one' sh -c 'echo "$FIXTURE_MARKER first"; exit 1'
gate 'proof:sample_one' sh -c 'echo "$FIXTURE_MARKER second"; exit 1'
`;
  const run = marker => {
    const result = spawnSync('/bin/bash', ['-c', script], {
      encoding: 'utf8', timeout: 4000,
      env: { PATH: '/usr/bin:/bin', TMPDIR: root, FIXTURE_MARKER: marker },
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr);
    const paths = [...result.stdout.matchAll(/\(log: ([^\n]+)\)/g)].map(match => match[1]);
    assert.equal(paths.length, 2, result.stdout);
    return { paths, stdout: result.stdout };
  };

  const first = run('run-1');
  const second = run('run-2');
  assert.notEqual(first.paths[0], second.paths[0], 'a later invocation must not reuse an earlier log path');
  for (const [prefix, result] of [['run-1', first], ['run-2', second]]) {
    assert.notEqual(result.paths[0], result.paths[1], 'sanitized gate labels must not collide');
    const directory = result.stdout.match(/^Logs: (.+)$/m)?.[1];
    assert.ok(directory, result.stdout);
    assert.equal(readFileSync(join(directory, 'install.log'), 'utf8'), `${prefix} dependencies\n`);
    assert.equal(readFileSync(result.paths[0], 'utf8'), `${prefix} first\n`);
    assert.equal(readFileSync(result.paths[1], 'utf8'), `${prefix} second\n`);
  }
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'sg-native-setup-'));
  const working = join(root, 'work'), shared = join(root, 'temporary'), bin = join(root, 'bin');
  for (const directory of [working, shared, bin]) mkdirSync(directory);
  const original = { 'package.json': '{"name":"fixture"}\n', 'pnpm-lock.yaml': 'lockfileVersion: 9\n' };
  for (const [name, bytes] of Object.entries(original)) writeFileSync(join(working, name), bytes);
  for (const name of ['esbuild@0.28.2', 'rolldown@1.2.16']) {
    mkdirSync(join(working, 'node_modules/.pnpm', name), { recursive: true });
  }
  const script = (name, contents) => writeFileSync(join(bin, name), contents, { mode: 0o700 });
  script('uname', '#!/bin/sh\ncase "$1" in -s) echo Darwin;; -m) echo arm64;; *) exit 1;; esac\n');
  script('cp', `#!/bin/bash
printf '%s\\t%s\\n' "$1" "$2" >> "$FIXTURE_TRACE"
if [ "$FIXTURE_MODE" = snapshot ] && [ "$1" = "$FIXTURE_FILE" ]; then exit 27; fi
if [ "$FIXTURE_MODE" = restore ] && [ "$2" = "$FIXTURE_FILE" ]; then exit 28; fi
/bin/cp "$@" || exit "$?"
if [ "$FIXTURE_MODE" = corrupt ] && [ "$2" = "$FIXTURE_FILE" ]; then printf corrupted > "$2"; fi
`);
  script('pnpm', `#!/bin/bash
[ "$1 $2 $3" = 'add -w --save-optional' ] || exit 91
printf '%s\\n' "$*" >> "$FIXTURE_CALLS"
printf 'changed package\\n' > package.json
printf 'changed lock\\n' > pnpm-lock.yaml
if [ "$FIXTURE_MODE" = interrupt ]; then
  [ "$PPID" = "$FIXTURE_PARENT_PID" ] || exit 92
  kill -TERM "$PPID" || exit 93
  printf 'last child write\\n' > pnpm-lock.yaml
fi
[ "$FIXTURE_MODE" != install ] || exit 23
`);
  // Only fixed temporary paths are normalized. Package-add commands and the
  // complete production snapshot/restore control flow remain unchanged.
  const isolated = excerpt.replace(/\/tmp\/sgval_([A-Za-z0-9_.-]+)/g,
    (_, name) => quote(join(shared, `sgval_${name}`)));
  const program = join(root, 'setup.sh');
  writeFileSync(program, `set -uo pipefail\nexport FIXTURE_PARENT_PID=$$\nSGVAL_LOG_DIR="$TMPDIR"\nrun() { pnpm "$@"; }\n${isolated}\nprintf 'fixture setup completed\\n'\n`);
  const calls = join(root, 'calls'), trace = join(root, 'copies');
  return {
    root, shared, working, original, calls,
    run(mode = 'success', file = '') {
      return spawnSync('/bin/bash', [program], {
        cwd: working, encoding: 'utf8', timeout: 5000,
        env: { PATH: `${bin}:/usr/bin:/bin`, TMPDIR: shared,
          FIXTURE_MODE: mode, FIXTURE_FILE: file, FIXTURE_CALLS: calls, FIXTURE_TRACE: trace },
      });
    },
    restored() {
      for (const [name, bytes] of Object.entries(original)) assert.equal(readFileSync(join(working, name), 'utf8'), bytes);
    },
    copies() {
      return existsSync(trace) ? readFileSync(trace, 'utf8').trim().split('\n').map(line => line.split('\t')) : [];
    },
    cleanup() { rmSync(root, { recursive: true, force: true }); },
  };
}

function useFixture(t) {
  const f = fixture();
  t.after(() => f.cleanup());
  return f;
}

test('successful native add uses exact versions and restores both original manifests', t => {
  const f = useFixture(t), result = f.run();
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  f.restored();
  const calls = readFileSync(f.calls, 'utf8');
  assert.match(calls, /@esbuild\/darwin-arm64@0\.28\.2/);
  assert.match(calls, /@rolldown\/binding-darwin-arm64@1\.2\.16/);
  assert.match(result.stdout, /manifests restored/);
});

for (const file of ['package.json', 'pnpm-lock.yaml']) {
  test(`failed ${file} snapshot prevents optional installation`, t => {
    const f = useFixture(t), result = f.run('snapshot', file);
    assert.equal(result.error, undefined);
    assert.notEqual(result.status, 0);
    assert.equal(existsSync(f.calls), false, 'no add may run without both backups');
    f.restored();
    assert.doesNotMatch(result.stdout, /manifests restored/);
  });

  test(`failed ${file} restore still attempts the other manifest and retains recovery`, t => {
    const f = useFixture(t), result = f.run('restore', file);
    assert.equal(result.error, undefined);
    assert.notEqual(result.status, 0);
    for (const name of Object.keys(f.original)) {
      assert.ok(f.copies().some(([, target]) => target === name), `restore attempted for ${name}`);
    }
    assert.doesNotMatch(result.stdout, /manifests restored/);
    const match = result.stderr.match(/recovery copies retained at (.+)/);
    assert.ok(match, result.stderr);
    for (const [name, bytes] of Object.entries(f.original)) assert.equal(readFileSync(join(match[1], name), 'utf8'), bytes);
  });
}

test('failed optional install restores both manifests and keeps its nonzero exit', t => {
  const f = useFixture(t), result = f.run('install');
  assert.equal(result.error, undefined);
  assert.equal(result.status, 23);
  f.restored();
  assert.doesNotMatch(result.stdout, /manifests restored|fixture setup completed/);
});

test('a successful copy with corrupted contents fails verification and retains backups', t => {
  const f = useFixture(t), result = f.run('corrupt', 'package.json');
  assert.equal(result.error, undefined);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /recovery copies retained at /);
  assert.doesNotMatch(result.stdout, /manifests restored/);
});

test('two executions under the same TMPDIR use distinct snapshot directories', t => {
  const f = useFixture(t);
  assert.equal(f.run().status, 0);
  assert.equal(f.run().status, 0);
  const snapshots = f.copies().filter(([source]) => source === 'package.json').map(([, target]) => target);
  assert.equal(snapshots.length, 2);
  assert.notEqual(snapshots[0], snapshots[1]);
  f.restored();
});

test('TERM during optional add restores after the owned child finishes its writes', t => {
  const f = useFixture(t), result = f.run('interrupt');
  assert.equal(result.error, undefined);
  assert.ok(result.status === 143 || result.signal === 'SIGTERM');
  f.restored();
  assert.doesNotMatch(result.stdout, /fixture setup completed/);
});
