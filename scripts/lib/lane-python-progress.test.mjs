import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function fixture({ channel = true, wait = false, fail = false, error = false } = {}) {
  const own = mkdtempSync(join(tmpdir(), "sg-python-progress-"));
  const scripts = join(own, "scripts"), fixtures = join(scripts, "test-fixtures");
  for (const path of [join(scripts, "lib"), join(fixtures, "lane-push"), join(own, "tmp"), join(own, "runner")]) mkdirSync(path, { recursive: true, mode: 0o700 });
  // Execute the unchanged real Node wrapper and selected Python entrypoint.
  // Only the expensive original31 cases are replaced by31 OWN progress fixtures.
  for (const path of ["scripts/check-lane-push.mjs", "scripts/lib/lane-python-regressions.mjs", "scripts/check-lane-push.py", "scripts/test-fixtures/kernel_network_denial.py"]) {
    writeFileSync(join(own, path), readFileSync(join(ROOT, path)));
  }
  writeFileSync(join(fixtures, "lane-push/raw_capture_fixture_adapter.py"), "def install():\n    pass\n");
  writeFileSync(join(fixtures, "lane-push/test_original_push_terminal.py"), `import os, time, unittest
from pathlib import Path
class ProgressFixture(unittest.TestCase):
    def exercise(self):
        if self._testMethodName == 'test_00_case':
            print('OWN raw stdout sentinel, never summary data', flush=True)
        if self._testMethodName == 'test_01_case' and os.environ.get('OWN_WAIT') == '1':
            Path(os.environ['OWN_READY']).write_text('ready')
            while not Path(os.environ['OWN_RELEASE']).exists():
                time.sleep(0.01)
        if self._testMethodName == 'test_02_case' and os.environ.get('OWN_FAIL') == '1':
            self.fail('OWN raw exception sentinel, never summary data')
        if self._testMethodName == 'test_02_case' and os.environ.get('OWN_ERROR') == '1':
            raise RuntimeError('OWN raw test error sentinel, never summary data')
for n in range(31):
    setattr(ProgressFixture, 'test_%02d_case' % n, ProgressFixture.exercise)
`);
  const summary = join(own, "runner/summary.md");
  writeFileSync(summary, "existing job summary\n", { mode: 0o644 });
  const env = { ...process.env, TMPDIR: join(own, "tmp"), GITHUB_ACTIONS: "true", RUNNER_TEMP: join(own, "runner"),
    OWN_WAIT: wait ? "1" : "0", OWN_FAIL: fail ? "1" : "0", OWN_ERROR: error ? "1" : "0", OWN_READY: join(own, "ready"), OWN_RELEASE: join(own, "release") };
  if (channel) env.GITHUB_STEP_SUMMARY = summary;
  else delete env.GITHUB_STEP_SUMMARY;
  let child, terminal, deadline;
  const output = [];
  function start() {
    child = spawn(process.execPath, [join(scripts, "check-lane-push.mjs")], { cwd: own, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", chunk => output.push(chunk));
    child.stderr.on("data", chunk => output.push(chunk));
    terminal = new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => resolve({ code, signal })); });
    deadline = setTimeout(() => { if (alive()) process.kill(-child.pid, "SIGKILL"); }, 12000);
    terminal.finally(() => clearTimeout(deadline));
    return terminal;
  }
  const alive = () => { try { process.kill(-child.pid, 0); return true; } catch (error) { if (error.code === "ESRCH") return false; throw error; } };
  async function quiet() {
    for (let n = 0; n < 300 && alive(); n++) await pause(10);
    assert.equal(alive(), false, "the exact OWN fixture group must close");
  }
  async function ready() {
    for (let n = 0; n < 1000 && !existsSync(env.OWN_READY); n++) await pause(10);
    assert(existsSync(env.OWN_READY), Buffer.concat(output).toString());
  }
  async function stop() {
    if (alive()) process.kill(-child.pid, "SIGTERM");
    const result = await terminal;
    await quiet();
    return result;
  }
  async function close() {
    if (child && alive()) { process.kill(-child.pid, "SIGKILL"); await terminal; await quiet(); }
    clearTimeout(deadline);
    rmSync(own, { recursive: true, force: true });
  }
  return { own, summary, env, start, ready, stop, quiet, close, text: () => Buffer.concat(output).toString() };
}

test("interruption retains the last started case while the real wrapper buffers output", async () => {
  const f = fixture({ wait: true });
  try {
    f.start(); await f.ready();
    const result = await f.stop();
    assert.equal(result.code, null); assert.equal(result.signal, "SIGTERM");
    const summary = readFileSync(f.summary, "utf8");
    assert.match(summary, /lane-push START 1 test_original_push_terminal\.ProgressFixture\.test_00_case/);
    assert.match(summary, /lane-push START 2 test_original_push_terminal\.ProgressFixture\.test_01_case/);
    assert.doesNotMatch(summary, /SUITE_RETURNED|test_02_case|OWN raw/);
    assert.equal(f.text(), "", "normal stdout/stderr must remain buffered until wrapper return");
    const artifacts = join(f.own, "tmp"), directories = readdirSync(artifacts).filter(name => name.startsWith("sg-lane-push-"));
    assert.equal(directories.length, 1);
    const retained = join(artifacts, directories[0]);
    assert.equal(JSON.parse(readFileSync(join(retained, "wrapper-intent.json"), "utf8")).expected_tests, 31);
    assert.match(readFileSync(join(retained, "python.stdout.raw"), "utf8"), /OWN raw stdout sentinel/);
    assert.match(readFileSync(join(retained, "python.stderr.raw"), "utf8"), /test_01_case/);
    for (const name of ["wrapper-original-terminal.json", "wrapper-accepted-result.json", "python-result.json"]) assert.equal(existsSync(join(retained, name)), false, "interruption must not invent " + name);
  } finally { await f.close(); }
});

test("normal completion reports real counts without publishing raw output", async () => {
  const f = fixture();
  try {
    assert.deepEqual(await f.start(), { code: 0, signal: null }); await f.quiet();
    const summary = readFileSync(f.summary, "utf8");
    assert.equal((summary.match(/lane-push START /g) || []).length, 31);
    assert.match(summary, /lane-push SUITE_RETURNED tests=31 failures=0 errors=0 skips=0/);
    assert.doesNotMatch(summary, /OWN raw|\/scripts\/|\/Users\//);
    assert.match(f.text(), /OWN raw stdout sentinel/);
    assert.match(f.text(), /lane-push regression: 31 passed, 0 failed, 0 skipped/);
  } finally { await f.close(); }
});

test("a failing real case stays failed and only its counts enter the summary", async () => {
  const f = fixture({ fail: true });
  try {
    assert.deepEqual(await f.start(), { code: 1, signal: null }); await f.quiet();
    const summary = readFileSync(f.summary, "utf8");
    assert.match(summary, /lane-push SUITE_RETURNED tests=31 failures=1 errors=0 skips=0/);
    assert.doesNotMatch(summary, /OWN raw|AssertionError/);
    assert.match(f.text(), /OWN raw exception sentinel/);
    assert.match(f.text(), /Original fixture evidence retained/);
  } finally { await f.close(); }
});

test("an absent summary channel preserves the existing local result", async () => {
  const f = fixture({ channel: false });
  try {
    assert.deepEqual(await f.start(), { code: 0, signal: null }); await f.quiet();
    assert.equal(readFileSync(f.summary, "utf8"), "existing job summary\n");
  } finally { await f.close(); }
});

for (const shape of ["outside", "symlink", "hardlink", "oversize"]) {
  test(`a supplied ${shape} summary stays untouched without changing the real test verdict`, async () => {
    const f = fixture();
    try {
      const outside = join(f.own, "outside.md"); writeFileSync(outside, "OWN unchanged sentinel\n");
      if (shape === "outside") f.env.GITHUB_STEP_SUMMARY = outside;
      else if (shape === "oversize") writeFileSync(f.summary, "x".repeat(1024 * 1024));
      else { rmSync(f.summary); (shape === "symlink" ? symlinkSync : linkSync)(outside, f.summary); }
      const before = readFileSync(outside), summaryBefore = readFileSync(f.summary);
      assert.deepEqual(await f.start(), { code: 0, signal: null }); await f.quiet();
      assert.deepEqual(readFileSync(outside), before); assert.deepEqual(readFileSync(f.summary), summaryBefore);
      assert.match(f.text(), /31 passed, 0 failed/);
      assert.equal((f.text().match(/lane-push summary unavailable/g) || []).length, 1);
    } finally { await f.close(); }
  });
}

test("replacement after a started case disables progress without changing the real verdict", async () => {
  const f = fixture({ wait: true });
  try {
    const terminal = f.start(); await f.ready();
    const retained = readFileSync(f.summary, "utf8");
    assert.match(retained, /lane-push START 2 /);
    const outside = join(f.own, "outside.md"); writeFileSync(outside, "OWN unchanged sentinel\n");
    rmSync(f.summary); symlinkSync(outside, f.summary); writeFileSync(f.env.OWN_RELEASE, "release");
    // Wait for the same original; never launch another wrapper to interpret it.
    assert.deepEqual(await terminal, { code: 0, signal: null }); await f.quiet();
    assert.equal(readFileSync(outside, "utf8"), "OWN unchanged sentinel\n");
    assert.match(f.text(), /lane-push summary unavailable/);
  } finally { await f.close(); }
});

for (const outcome of ["fail", "error"]) {
  test(`an invalid diagnostic channel cannot swallow an actual unittest ${outcome}`, async () => {
    const f = fixture({ [outcome]: true });
    try {
      const outside = join(f.own, "outside.md"); writeFileSync(outside, "OWN unchanged sentinel\n");
      f.env.GITHUB_STEP_SUMMARY = outside;
      assert.deepEqual(await f.start(), { code: 1, signal: null }); await f.quiet();
      assert.equal(readFileSync(outside, "utf8"), "OWN unchanged sentinel\n");
      assert.match(f.text(), outcome === "fail" ? /OWN raw exception sentinel/ : /OWN raw test error sentinel/);
      assert.match(f.text(), outcome === "fail" ? /FAILED \(failures=1\)/ : /FAILED \(errors=1\)/);
      assert.doesNotMatch(f.text(), /31 passed, 0 failed/);
    } finally { await f.close(); }
  });
}
