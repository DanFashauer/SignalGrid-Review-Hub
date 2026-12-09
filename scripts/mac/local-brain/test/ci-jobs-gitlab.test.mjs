// #38 slice 1: the CI job list is read from .gitlab-ci.yml. Fixture texts, no network, no repo state.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readGitLabJobs, readCiWorkflows} from '../../../lib/ci-jobs.mjs';
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

const FIXTURE = `workflow:
  rules:
    - if: '$CI_PIPELINE_SOURCE == "merge_request_event"'
variables:
  FOO: "1"
.template:
  script: echo hidden
review-hub-smoke:   # a job key with a trailing comment
  stage: test
  script:
    - node --test x.test.mjs
Daily mutation sweep:
  script: node sweep.mjs
not-a-job:
  image: node:22
`;

const ids = (jobs) => jobs.map((j) => j.id);

test('reads top-level jobs, including a key with a trailing comment and a name with spaces', () => {
  assert.deepEqual(ids(readGitLabJobs(FIXTURE)), ['gitlab-ci.yml:Daily mutation sweep', 'gitlab-ci.yml:review-hub-smoke']);
});

test('hidden templates, global keywords and keys with no script:/stage: child are not jobs', () => {
  const got = ids(readGitLabJobs(FIXTURE));
  for (const no of ['.template', 'workflow', 'variables', 'not-a-job']) assert.ok(!got.includes(`gitlab-ci.yml:${no}`), no);
});

test('the legacy GitHub reader finds no job in the same GitLab file (why slice 1 exists)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-jobs-gitlab-'));
  try {
    writeFileSync(join(dir, 'gitlab.yml'), FIXTURE);
    assert.equal(readCiWorkflows(dir).jobs.length, 0);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
