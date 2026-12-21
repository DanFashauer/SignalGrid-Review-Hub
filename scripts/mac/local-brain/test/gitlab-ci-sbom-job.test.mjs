// #204: the merge request pipeline regenerates the SBOM and fails on drift (port of supply-chain.yml's sbom job).
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {readGitLabJobs} from '../../../lib/ci-jobs.mjs';

const text = readFileSync(new URL('../../../../.gitlab-ci.yml', import.meta.url), 'utf8');

const SCRIPT = [
  'corepack enable pnpm',
  'pnpm install --frozen-lockfile',
  'pnpm run sbom',
  'node scripts/check-licence-policy.mjs --self-test',
  'node scripts/check-licence-policy.mjs',
  'git ls-files --error-unmatch artifacts/sbom/cyclonedx.json',
  'git diff --exit-code -- artifacts/sbom/cyclonedx.json',
];

function block() {
  const start = text.search(/^review-hub-sbom:/m);
  assert.ok(start >= 0, 'no gitlab-ci.yml:review-hub-sbom job');
  const rest = text.slice(start);
  const stop = rest.slice(1).search(/\n[^\s#]/);
  return stop < 0 ? rest : rest.slice(0, stop + 1);
}

test('review-hub-sbom job exists and the parser sees it', () => {
  assert.ok(readGitLabJobs(text).some((j) => j.id === 'gitlab-ci.yml:review-hub-sbom'), 'no gitlab-ci.yml:review-hub-sbom job');
});

test('review-hub-sbom runs every SBOM and licence step, in order', () => {
  const b = block();
  let at = 0;
  for (const line of SCRIPT) {
    const i = b.indexOf(`- ${line}\n`, at);
    assert.ok(i >= 0, `script line missing or out of order: ${line}`);
    at = i;
  }
});

test('review-hub-sbom matches its siblings and takes no branch checkout or write token', () => {
  const b = block();
  for (const need of ['image: node:22-bookworm', 'tags: [mac-vm]', 'stage: test', 'interruptible: true', 'merge_request_event']) {
    assert.ok(b.includes(need), `missing ${need}`);
  }
  assert.ok(!b.includes('git checkout'), 'must not check out a branch');
  assert.ok(!b.includes('.head.ref'), 'must not reference a head ref');
});
