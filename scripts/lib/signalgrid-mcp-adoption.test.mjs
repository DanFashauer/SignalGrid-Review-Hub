import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {readGitLabJobs} from './ci-jobs.mjs';
import {selectExecutor} from './task-route.mjs';

const root = new URL('../../', import.meta.url);
const table = JSON.parse(readFileSync(new URL('docs/agent/task-routing.json', root), 'utf8'));
const prefix = 'native/macos/signalgrid-mcp/';
const executor = (...paths) => selectExecutor(table, {paths: paths.map(p => prefix + p)});

for (const path of ['test_parsers.py', 'test_sourcing.py', 'test_posture_contract.py', 'test_inspector_health.py']) {
  test(`portable MCP fixture suite ${path} routes to cloud`, () => {
    const route = executor(`tests/${path}`);
    assert.equal(route.needsMac, false);
    assert.equal(route.lane, 'cloud-build');
  });
}

for (const path of ['tests/test_live_collectors.py', 'tests/test_smoke.py', 'src/signalgrid_mcp/tools/security.py', 'src/signalgrid_mcp/runner.py', 'src/signalgrid_mcp/future_probe.py']) {
  test(`MCP live scope ${path} stays on the Mac, including mixed fixture work`, () => {
    for (const paths of [[path], [path, 'tests/test_parsers.py'], ['tests/test_parsers.py', path]]) {
      const route = executor(...paths);
      assert.equal(route.needsMac, true);
      assert.equal(route.lane, 'local-codex');
    }
  });
}

test('Python MCP CI installs the package and executes pytest for MCP and canonical-contract changes', () => {
  const text = readFileSync(new URL('.gitlab-ci.yml', root), 'utf8');
  assert.ok(readGitLabJobs(text).some(j => j.id === 'gitlab-ci.yml:signalgrid-mcp'));
  const block = text.match(/^signalgrid-mcp:\n(?:[ \t].*\n|\n|#.*\n)*/m)?.[0];
  assert.ok(block, 'signalgrid-mcp job must exist');
  for (const line of ['image: python:3.12-slim-bookworm', 'stage: test', 'merge_request_event', 'native/macos/signalgrid-mcp/**/*', 'lib/integrations/src/integrations/macos-posture/contract/posture-report.contract.json']) {
    assert.ok(block.includes(line), `missing ${line}`);
  }
  let at = -1;
  for (const line of ['- cd native/macos/signalgrid-mcp', '- pip install -e ".[dev]"', '- pytest -q']) {
    const next = block.indexOf(line);
    assert.ok(next > at, `missing/out-of-order ${line}`);
    at = next;
  }
  assert.doesNotMatch(block, /tags:|allow_failure:\s*true|SIGNALGRID_CONTRACT_PATH/);
});
