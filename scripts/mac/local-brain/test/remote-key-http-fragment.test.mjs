import test from 'node:test';
import assert from 'node:assert/strict';
import {repoKeyFromRemote} from '../../../lib/remote-key.mjs';

const unverified = (url, key) => assert.deepEqual(repoKeyFromRemote(url), {key, hasOwner: false}, url);

test('an http(s) fragment never yields a hosted owner/repository identity', () => {
  // The observed case: git requests owner/repo and ignores the fragment, never trusted/repo.
  unverified('http://127.0.0.1:8080/owner/repo.git#ignored/trusted/repo', 'http://127.0.0.1:8080/owner/repo.git#ignored/trusted/repo');
  unverified('https://github.com/owner/repo#frag', 'https://github.com/owner/repo#frag');
  unverified('https://github.com/owner/repo#a/b/c/d', 'https://github.com/owner/repo#a/b/c/d');
});

test('an empty fragment is still a fragment', () => {
  unverified('https://github.com/owner/repo#', 'https://github.com/owner/repo#');
  unverified('http://host/owner/repo.git#', 'http://host/owner/repo.git#');
});

test('the scheme is matched case-insensitively', () => {
  unverified('HTTP://host/owner/repo#x/y', 'HTTP://host/owner/repo#x/y');
  unverified('HtTpS://host/owner/repo#x/y', 'HtTpS://host/owner/repo#x/y');
});

test('the existing trimming rules still apply to the preserved transport string', () => {
  unverified('  https://host/owner/repo#x/  ', 'https://host/owner/repo#x');
  unverified('https://host/owner/repo.git#x///', 'https://host/owner/repo.git#x');
});

test('an encoded %23 is path text, not a fragment', () => {
  assert.deepEqual(repoKeyFromRemote('https://host/owner/repo%23x'), {key: 'owner/repo%23x', hasOwner: true, host: 'host', depth: 2});
});

test('ordinary hosted http(s) URLs keep their identity', () => {
  const want = {key: 'owner/repo', hasOwner: true, host: 'github.com', depth: 2};
  for (const url of ['https://github.com/owner/repo', 'https://github.com/owner/repo.git', 'https://github.com/owner/repo/', 'https://github.com/owner/repo.git/', 'HTTP://GitHub.com/owner/repo']) {
    assert.deepEqual(repoKeyFromRemote(url), want, url);
  }
  assert.deepEqual(repoKeyFromRemote('http://127.0.0.1:8080/owner/repo.git'), {key: 'owner/repo', hasOwner: true, host: '127.0.0.1', depth: 2});
  assert.deepEqual(repoKeyFromRemote('http://user:pw@127.0.0.1:9/git/owner/repo'), {key: 'owner/repo', hasOwner: true, host: '127.0.0.1', depth: 3});
});

test('non-http remotes are unchanged', () => {
  assert.deepEqual(repoKeyFromRemote('git@github.com:owner/repo.git'), {key: 'owner/repo', hasOwner: true, host: 'github.com', depth: 2});
  assert.deepEqual(repoKeyFromRemote('ssh://git@github.com/owner/repo.git'), {key: 'owner/repo', hasOwner: true, host: 'github.com', depth: 2});
  assert.deepEqual(repoKeyFromRemote('file:///srv/git/Repo'), {key: 'Repo', hasOwner: false});
  assert.deepEqual(repoKeyFromRemote('/home/user/Repo'), {key: 'Repo', hasOwner: false});
  assert.deepEqual(repoKeyFromRemote('owner/repo'), {key: 'repo', hasOwner: false});
  // Authority spoof protection is untouched: the host is evil.invalid, so no identity is claimed.
  unverified('https://evil.invalid#@github.com/o/r', 'https://evil.invalid#@github.com/o/r');
  assert.equal(repoKeyFromRemote(''), undefined);
  assert.equal(repoKeyFromRemote(undefined), undefined);
});
