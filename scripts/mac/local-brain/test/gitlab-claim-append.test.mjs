import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { scratchGit, scratchGitOk } from '../../../lib/scratch-git.mjs';
import { readGitLabGitClaim } from '../../../lib/gitlab-git-read.mjs';
import { refName } from '../../../work-queue.mjs';

let implementation;
try { implementation = await import('../../../lib/gitlab-claim-append.mjs'); }
catch (error) { if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error; }
const projectUrl = 'https://gitlab.com/group/queue-fixtures';
const taskId = 'gitlab-issue:101:7';
const ref = `refs/${refName(taskId)}`;
const old = 'a'.repeat(40), next = 'b'.repeat(40), other = 'c'.repeat(40);
const append = (options) => {
  assert.equal(typeof implementation?.appendGitLabGitClaim, 'function');
  return implementation.appendGitLabGitClaim(options);
};
const present = (sha) => ({ ok: true, ref, sha });
function fixture(replies = [present(old), present(next)], failure = false) {
  const calls = [];
  return {
    calls,
    options: {
      projectUrl, taskId, expectedSha: old, sha: next,
      readClaim(selection) {
        calls.push(['read', selection]);
        assert.deepEqual(selection, { projectUrl, taskId });
        assert.equal(Object.isFrozen(selection), true);
        const reply = replies.shift();
        if (reply instanceof Error) throw reply;
        return reply;
      },
      pushExactTip(request) {
        calls.push(['push', request]);
        assert.deepEqual(request, { projectUrl, taskId, ref, expectedSha: old, sha: next });
        assert.equal(Object.isFrozen(request), true);
        if (failure) throw Error('PRIVATE_TRANSPORT_CANARY');
      },
    },
  };
}

test('one exact-prior push succeeds only with an independent candidate readback', () => {
  const f = fixture();
  assert.deepEqual(append(f.options), { ok: true, ref, sha: next });
  assert.deepEqual(f.calls.map(([operation]) => operation), ['read', 'push', 'read']);
});

test('a thrown lost response settles only from the separately advertised candidate', () => {
  const f = fixture(undefined, true);
  assert.deepEqual(append(f.options), { ok: true, ref, sha: next });
  assert.equal(f.calls.filter(([operation]) => operation === 'push').length, 1);
});

test('hidden, missing, wrong or partial prior advertisements cannot reach a push', () => {
  for (const prior of [
    { ok: false, reason: 'git_read_unverified' }, present(other), present(next),
    { ...present(old), ref: `refs/${refName('gitlab-issue:101:8')}` },
    { ok: true, ref }, { ...present(old), absent: false },
    new Error('PRIVATE_READ_CANARY'), null,
  ]) {
    const f = fixture([prior]);
    const result = append(f.options);
    assert.equal(result.ok, false);
    assert.equal(Object.hasOwn(result, 'status'), false);
    assert.equal(JSON.stringify(result).includes('PRIVATE_'), false);
    assert.equal(f.calls.filter(([operation]) => operation === 'push').length, 0);
  }
});

test('uncertain readback never becomes applied, absence or a trusted conflict', () => {
  for (const reply of [present(old), present(other), { ok: false, reason: 'git_read_unverified' },
    { ...present(next), ref: 'refs/heads/main' }, { ...present(next), absent: false },
    new Error('PRIVATE_READ_CANARY'), null]) {
    const f = fixture([present(old), reply], true);
    const result = append(f.options);
    assert.equal(result.ok, false);
    assert.equal(Object.hasOwn(result, 'status'), false);
    assert.equal(JSON.stringify(result).includes('PRIVATE_'), false);
    assert.equal(f.calls.filter(([operation]) => operation === 'push').length, 1);
  }
});

test('optimistic acknowledgments and errors carrying 422 cannot replace readback or authorize a retry', () => {
  for (const response of [{ ok: true }, { status: 0 }, { status: 422 }, new Error('PRIVATE_PUSH_CANARY')]) {
    const f = fixture([present(old), present(old)]);
    f.options.pushExactTip = (request) => {
      f.calls.push(['push', request]);
      if (response instanceof Error) throw Object.assign(response, { status: 422 });
      return response;
    };
    const result = append(f.options);
    assert.equal(result.ok, false);
    assert.equal(Object.hasOwn(result, 'status'), false);
    assert.equal(JSON.stringify(result).includes('PRIVATE_'), false);
    assert.deepEqual(f.calls.map(([operation]) => operation), ['read', 'push', 'read']);
  }
});

test('zero, unchanged, malformed and unbound selections cannot call either primitive', () => {
  for (const change of [
    { expectedSha: '0'.repeat(40) }, { sha: '0'.repeat(40) }, { sha: old },
    { expectedSha: 'main' }, { sha: `${next}\n` }, { taskId: 'refs/queue/claims/aa' },
    { projectUrl: `${projectUrl}\n` }, { projectUrl: 'https://user@gitlab.com/group/hub' },
    { readClaim: null }, { pushExactTip: null },
  ]) {
    const f = fixture();
    assert.equal(append({ ...f.options, ...change }).ok, false);
    assert.equal(f.calls.length, 0);
  }
});

test('asynchronous primitive replies stay unknown without leaking a rejected Promise', async () => {
  for (const operation of ['readClaim', 'pushExactTip']) {
    const f = fixture();
    f.options[operation] = () => Promise.reject(Error('PRIVATE_ASYNC_CANARY'));
    const result = append(f.options);
    assert.equal(result.ok, false);
    assert.equal(Object.hasOwn(result, 'status'), false);
    assert.equal(JSON.stringify(result).includes('PRIVATE_'), false);
  }
  await new Promise(resolve => setImmediate(resolve));
});

test('real bare Git uses the unchanged canonical hook for append, loss and stale-tip refusal', () => {
  const root = mkdtempSync(join(tmpdir(), 'sg-claim-append-'));
  try {
    const repo = join(root, 'source'), remote = join(root, 'remote.git'), bin = join(root, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'pnpm'), '#!/bin/sh\n[ "$*" = "install --frozen-lockfile --lockfile-only" ]\n', { mode: 0o700 });
    scratchGitOk(root, ['init', '-q', repo]);
    const commit = (title) => {
      scratchGitOk(repo, ['commit', '-q', '--allow-empty', '-m', title]);
      return scratchGitOk(repo, ['rev-parse', 'HEAD']);
    };
    const first = commit('fixture initial claim'), second = commit('fixture next claim'), third = commit('fixture competing claim');
    scratchGitOk(root, ['clone', '--bare', '-q', repo, remote]);
    const hooks = fileURLToPath(new URL('../../../../.githooks/', import.meta.url));
    const tip = () => scratchGitOk(remote, ['rev-parse', '--verify', ref]);
    scratchGitOk(remote, ['update-ref', ref, first]);
    let pushes = 0, loseResponse = false, advanceBeforePush = false;
    const options = {
      projectUrl, taskId, expectedSha: first, sha: second,
      readClaim(selection) {
        return readGitLabGitClaim({ ...selection, identityFile: '/fixture/key', knownHostsFile: '/fixture/hosts',
          run(binary, args, spawnOptions) {
            return spawnSync(binary, [...args.slice(0, 4), remote, ...args.slice(5)], spawnOptions);
          } });
      },
      pushExactTip(request) {
        pushes++;
        assert.deepEqual(request, { projectUrl, taskId, ref, expectedSha: first, sha: second });
        if (advanceBeforePush) scratchGitOk(remote, ['update-ref', ref, third, first]);
        const result = scratchGit(repo, ['-c', `core.hooksPath=${hooks}`, 'push', '--porcelain', '--', remote,
          `${request.sha}:${request.ref}`], { timeout: 12000, env: {
          PATH: [bin, process.env.PATH].join(delimiter), TMPDIR: root,
          SG_QUEUE_CLAIM_PUSH_EXPECTED: `${request.ref} ${request.expectedSha} ${request.sha}`,
          SG_QUEUE_CLAIM_PUSH_REMOTE: remote,
        } });
        if (result.status !== 0 || loseResponse) throw Error('PRIVATE_PUSH_CANARY');
      },
    };
    assert.deepEqual(append(options), { ok: true, ref, sha: second });
    assert.equal(pushes, 1); assert.equal(tip(), second);
    scratchGitOk(remote, ['update-ref', ref, first, second]);
    loseResponse = true;
    assert.deepEqual(append(options), { ok: true, ref, sha: second });
    assert.equal(pushes, 2); assert.equal(tip(), second);
    scratchGitOk(remote, ['update-ref', ref, first, second]);
    loseResponse = false; advanceBeforePush = true;
    const stale = append(options);
    assert.equal(stale.ok, false); assert.equal(Object.hasOwn(stale, 'status'), false);
    assert.equal(pushes, 3); assert.equal(tip(), third);
    scratchGitOk(remote, ['config', 'uploadpack.hideRefs', 'refs/queue/claims/']);
    assert.equal(append({ ...options, expectedSha: third }).ok, false);
    assert.equal(pushes, 3, 'a hidden claim never authorizes another push');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
