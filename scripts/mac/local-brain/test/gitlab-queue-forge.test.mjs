import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scratchGit, scratchGitOk } from '../../../lib/scratch-git.mjs';
import { claim, move, review, readQueue, refName } from '../../../work-queue.mjs';
import * as queue from '../../../work-queue.mjs';

// External GitLab primitives are deliberately in memory. In particular this fixture
// clock is NOT evidence that GitLab supplies the required server-assigned clock.
let implementation;
try { implementation = await import('../../../lib/gitlab-queue-forge.mjs'); }
catch (error) { if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error; }
const PROJECT = Object.freeze({ id: 101, url: 'https://gitlab.com/queue-fixtures/group/hub' });
const H = 'a'.repeat(40), TREE = 'b'.repeat(40);
const TASK = { id: 'gitlab-issue:101:7', kind: 'fixture', priority: 1 };

function fixture(base = 'main') {
  const commits = new Map([[H, { sha: H, tree: TREE, parents: [], message: 'fixture base',
    date: '2026-11-30T12:00:00.000Z', clock: 'client' }]]);
  const refs = new Map([['refs/heads/' + base, H]]), calls = [];
  let serial = 0, time = Date.parse('2026-12-01T12:00:00Z');
  const f = { commits, refs, calls, fault: null, transform: null, beforeWrite: null,
    now: () => time, advance: (ms) => { time += ms; } };
  const reply = (method, request, value) => {
    const row = { project: { ...PROJECT }, ...value };
    return f.transform ? f.transform(method, request, row) : row;
  };
  const enter = (method, request) => {
    calls.push([method, structuredClone(request)]);
    assert.deepEqual(request.project, PROJECT);
    if (f.fault === method) throw Object.assign(new Error('PRIVATE_TOKEN_CANARY'), { status: 422 });
  };
  const primitives = {
    readRef(request) {
      enter('readRef', request);
      const sha = refs.get(request.ref);
      return reply('readRef', request, sha ? { ref: request.ref, state: 'present', sha }
        : { ref: request.ref, state: 'absent' });
    },
    readCommit(request) {
      enter('readCommit', request);
      const row = commits.get(request.sha);
      if (!row) throw Error('missing fixture commit');
      return reply('readCommit', request, structuredClone(row));
    },
    createCommit(request) {
      enter('createCommit', request);
      if (f.parentTreeOnly && request.tree !== commits.get(request.parents[0])?.tree) {
        throw Error('fixture empty commit must preserve its parent tree');
      }
      const sha = (++serial).toString(16).padStart(40, '0');
      const row = { sha, tree: request.tree, parents: [...request.parents], message: request.message,
        date: new Date(time).toISOString(), clock: 'server' };
      commits.set(sha, row);
      return reply('createCommit', request, structuredClone(row));
    },
    createRef(request) { return write('createRef', request); },
    compareAndSwapRef(request) { return write('compareAndSwapRef', request); },
  };
  function write(method, request) {
    enter(method, request);
    f.beforeWrite?.(method, request);
    const expectedSha = method === 'createRef' ? null : request.expectedSha;
    const actualSha = refs.get(request.ref) ?? null;
    if (actualSha !== expectedSha) return reply(method, request,
      { outcome: 'conflict', ref: request.ref, expectedSha, actualSha });
    refs.set(request.ref, request.sha);
    if (f.loseWrite) {
      f.loseWrite = false;
      if (f.loseRead) f.fault = 'readRef';
      throw Error('PRIVATE_TOKEN_CANARY');
    }
    return reply(method, request, { outcome: 'applied', ref: request.ref, expectedSha, sha: request.sha });
  }
  f.primitives = primitives;
  f.forge = () => {
    assert.equal(typeof implementation?.createGitLabQueueForge, 'function', 'new adapter must exist');
    return implementation.createGitLabQueueForge({ project: PROJECT, base, primitives });
  };
  return f;
}
const own = (f, forge, result, taskId = TASK.id) => ({ forge, taskId, lane: 'mac-brain', token: result.token, now: f.now() });

function seededFixture(prepare = () => {}) {
  const f = fixture('SignalGrid_Alpha'), sha = 'c'.repeat(40), tree = 'd'.repeat(40);
  const digest = value => createHash('sha256').update(value).digest('hex');
  const manifest = {
    schema: 'signalgrid-claim-slot-reference/v1', project: PROJECT, namespace: 'signalgrid-claim-slots',
    generation: 'g1', workId: TASK.id, attemptId: 'fixture-first-attempt', sourceSha: H, state: 'vacant',
  };
  const raw = Buffer.from(JSON.stringify(manifest));
  const slot = { namespace: manifest.namespace, generation: manifest.generation, workId: TASK.id,
    attemptId: manifest.attemptId, sourceSha: H, seedSha: sha, seedTree: tree, manifestSha256: digest(raw),
    taskSha256: digest(JSON.stringify(TASK)), historySha256: 'e'.repeat(64), writerId: 'fixture-writer' };
  const ref = `refs/heads/${slot.namespace}/${slot.generation}/${refName(TASK.id).split('/').at(-1)}`;
  const legacyRef = `refs/${refName(TASK.id)}`;
  f.refs.set(ref, sha);
  f.commits.set(sha, { sha, tree, parents: [], message: 'initialize claim slot',
    date: '2001-01-01T00:00:00Z', clock: 'client' });
  f.parentTreeOnly = true;
  f.primitives.observeClaimSlot = request => {
    f.calls.push(['observeClaimSlot', structuredClone(request)]);
    const branch = { status: 200, ref, sha: f.refs.get(ref), protected: true };
    const evidence = {
      project: PROJECT, status: 200, visibility: 'private', branchBefore: { ...branch }, branchAfter: { ...branch },
      manifest: { status: 200, commitSha: sha, path: 'claim-slot.json', raw: Buffer.from(raw) },
      policy: { complete: true, ref, allEffectiveMatchingRules: [{ allowForcePush: false, writerIds: [slot.writerId] }] },
      history: { state: 'fresh', digest: slot.historySha256, workId: TASK.id, attemptId: slot.attemptId, legacyRef, ref },
    };
    return f.changeEvidence?.(evidence, request) ?? evidence;
  };
  prepare(f);
  const forge = implementation.createGitLabQueueForge({ project: PROJECT, base: 'SignalGrid_Alpha', primitives: f.primitives, seededSlot: slot });
  const take = (task = TASK) => claim({ tasks: [task], lane: 'mac-brain', token: 'fixture-token', forge, now: f.now() });
  return { f, sha, tree, ref, legacyRef, slot, forge, take };
}

test('a verified seed advances by one expected-tip update and requires the guarded build path', () => {
  const { f, sha, tree, ref, legacyRef, forge, take } = seededFixture();
  const before = readQueue([TASK], forge, f.now())[0];
  assert.equal(before.slotState, 'vacant');
  assert.equal(before.claimSha, sha);
  assert.equal(before.claimedAt, null);
  const first = take();
  assert.equal(first.ok, true);
  assert.equal(f.refs.get(ref), first.claimSha);
  assert.equal(f.refs.has(legacyRef), false);
  assert.deepEqual(f.commits.get(first.claimSha).parents, [sha]);
  assert.equal(f.commits.get(first.claimSha).tree, tree);
  assert.deepEqual(f.calls.filter(([name]) => name === 'compareAndSwapRef').map(([, request]) => request.expectedSha), [sha]);
  assert.equal(f.calls.some(([name]) => name === 'createRef'), false);
  assert.equal(take().ok, false);
  assert.equal(move({ ...own(f, forge, first), state: 'built' }).reasonCode, 'guarded_gitlab_transition_required');
  const retained = readQueue([TASK], forge, f.now())[0];
  assert.equal(retained.slotState, undefined);
  assert.equal(retained.claimSha, first.claimSha);
  assert.equal(retained.claim.state, 'claimed');
});

test('an active seeded claim retains its registered slot binding and an ordinary forge has none', () => {
  assert.equal(typeof implementation.gitLabSelectedSeededClaimSlot, 'function');
  const { forge, slot, ref, legacyRef, take } = seededFixture();
  const selected = implementation.gitLabSelectedSeededClaimSlot(forge);
  assert.deepEqual(selected, { ...slot, ref, legacyRef });
  assert.ok(Object.isFrozen(selected));
  assert.equal(take().ok, true);
  assert.equal(implementation.gitLabSelectedSeededClaimSlot(forge), selected);
  assert.equal(implementation.gitLabSelectedSeededClaimSlot(fixture().forge()), null);
  assert.equal(implementation.gitLabSelectedSeededClaimSlot({ ...forge }), null);
});

test('a selected first claim cannot reclaim a slot another holder claimed and released', () => {
  const { f, ref, forge, take } = seededFixture();
  const name = refName(TASK.id);
  const expectedVacantSlot = implementation.gitLabVacantClaimSlot(forge.read(name), forge, name);
  assert.ok(expectedVacantSlot);
  const winner = take();
  assert.equal(winner.ok, true);
  const released = move({ ...own(f, forge, winner), state: 'released' });
  assert.equal(released.ok, true);
  const writesBefore = f.calls.filter(([method]) => method === 'createCommit').length;

  const result = claim({ tasks: [TASK], taskId: TASK.id, lane: 'mac-brain', forge,
    token: 'later-holder', now: f.now(), expectedBase: H, expectedVacantSlot });
  assert.equal(result.ok, false, 'the intended first claim may not replace a released original');
  assert.equal(result.reasonCode, 'claim_vacancy_changed');
  assert.equal(f.refs.get(ref), released.claimSha);
  assert.equal(f.calls.filter(([method]) => method === 'createCommit').length, writesBefore);
  assert.equal(take().ok, true, 'ordinary callers retain their existing released-claim behavior');
});

test('a copied vacancy cannot authorize first claim against the still-present seed', () => {
  const { f, ref, forge, sha } = seededFixture();
  const name = refName(TASK.id);
  const brandedVacancy = implementation.gitLabVacantClaimSlot(forge.read(name), forge, name);
  const result = claim({ tasks: [TASK], taskId: TASK.id, lane: 'mac-brain', forge, now: f.now(),
    expectedBase: H, expectedVacantSlot: { ...brandedVacancy } });
  assert.equal(result.ok, false);
  assert.equal(result.reasonCode, 'claim_vacancy_changed');
  assert.equal(f.refs.get(ref), sha);
  assert.equal(f.calls.some(([method]) => method === 'createCommit'), false);
});

test('an unavailable, changed or unqualified seed never reaches commit creation', () => {
  const changes = [
    evidence => ({ ...evidence, visibility: 'public' }),
    evidence => ({ ...evidence, branchAfter: { ...evidence.branchAfter, sha: H } }),
    evidence => ({ ...evidence, branchBefore: { ...evidence.branchBefore, protected: false } }),
    evidence => ({ ...evidence, manifest: { ...evidence.manifest, raw: Buffer.from('{}') } }),
    evidence => ({ ...evidence, history: { ...evidence.history, state: 'unknown' } }),
    evidence => ({ ...evidence, history: { ...evidence.history, attemptId: 'different' } }),
    evidence => ({ ...evidence, policy: { ...evidence.policy, complete: false } }),
    evidence => ({ ...evidence, policy: { ...evidence.policy, allEffectiveMatchingRules: [
      ...evidence.policy.allEffectiveMatchingRules, { allowForcePush: false, writerIds: ['another-writer'] },
    ] } }),
    evidence => ({ ...evidence, policy: { ...evidence.policy, allEffectiveMatchingRules: [
      { allowForcePush: true, writerIds: [] }, ...evidence.policy.allEffectiveMatchingRules,
    ] } }),
  ];
  for (const change of changes) {
    const { f, take } = seededFixture();
    f.changeEvidence = change;
    assert.equal(take().ok, false);
    assert.equal(f.calls.some(([name]) => name === 'createCommit'), false);
  }
  const { f, ref, take } = seededFixture();
  f.refs.delete(ref);
  assert.equal(take().ok, false);
  assert.equal(f.calls.some(([name]) => ['createCommit', 'createRef'].includes(name)), false);
});

test('a slot binds the exact task, pinned source and brand even with an unchanged seed', () => {
  const { f, take, forge, sha } = seededFixture();
  const genuine = forge.read(refName(TASK.id));
  const imitation = { ...forge, read: () => genuine };
  assert.equal(readQueue([TASK], imitation, f.now())[0].held, true);
  assert.equal(take({ ...TASK, priority: 5 }).ok, false);
  assert.equal(take({ ...TASK, id: 'gitlab-issue:101:8' }).ok, false);
  f.refs.set('refs/heads/SignalGrid_Alpha', sha);
  assert.equal(take().ok, false);
  assert.equal(f.calls.some(([name]) => name === 'createCommit'), false);
});

test('an unread selected base reports a held claim before first issuance', () => {
  const { f, forge } = seededFixture();
  f.transform = (name, request, row) => name === 'readCommit' && request.sha === H ? null : row;
  const result = claim({ tasks: [TASK], lane: 'mac-brain', expectedBase: H, forge, now: f.now() });
  assert.equal(result.ok, false);
  assert.equal(result.reasonCode, 'route_base_unverified');
  assert.equal(f.calls.some(([name]) => name === 'createCommit'), false);
});

test('a competing first writer does not overwrite a moved seed or create another branch', () => {
  const { f, ref, forge, take } = seededFixture();
  f.beforeWrite = () => f.refs.set(ref, H);
  assert.equal(take().ok, false);
  assert.equal(f.refs.get(ref), H);
  assert.equal(take().ok, false);
  assert.equal(f.calls.filter(([name]) => name === 'createCommit').length, 1);
  assert.throws(() => forge.createRef(refName(TASK.id), H));
  assert.equal(f.calls.some(([name]) => name === 'createRef'), false);
});

test('a lost first update response settles only the exact original or holds an unread outcome', () => {
  for (const loseRead of [false, true]) {
    const { f, ref, sha, take } = seededFixture();
    f.loseWrite = true;
    f.loseRead = loseRead;
    assert.equal(take().ok, !loseRead);
    const applied = f.refs.get(ref);
    assert.notEqual(applied, sha);
    assert.equal(take().ok, false);
    f.fault = null;
    f.refs.set(ref, sha);
    assert.equal(take().ok, false);
    assert.equal(f.calls.filter(([name]) => name === 'createCommit').length, 1);
  }
});

test('a failed first commit issuance is held, even while the branch still points at the seed', () => {
  const { f, ref, sha, take } = seededFixture();
  f.fault = 'createCommit';
  assert.equal(take().ok, false);
  f.fault = null;
  assert.equal(take().ok, false);
  assert.equal(f.calls.filter(([name]) => name === 'createCommit').length, 1);
  assert.equal(f.refs.get(ref), sha);
});

test('an advanced tip with an unrelated claim lineage cannot borrow the selected seed tree', () => {
  const { f, ref, sha, tree, take, forge } = seededFixture();
  const completed = take();
  assert.equal(completed.ok, true);
  const foreign = 'f'.repeat(40);
  f.commits.set(foreign, { ...f.commits.get(completed.claimSha), sha: foreign, tree, parents: [H] });
  f.refs.set(ref, foreign);
  assert.equal(readQueue([TASK], forge, f.now()), null);
  f.refs.set(ref, sha);
  assert.equal(take().ok, false);
});

test('ordinary Git claim pushes require the advertised old tip and a direct child', () => {
  const root = mkdtempSync(join(tmpdir(), 'sg-claim-push-'));
  try {
    const repo = join(root, 'source'), remote = join(root, 'origin.git');
    const bin = join(root, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'pnpm'), `#!/bin/sh
[ "$*" = "install --frozen-lockfile --lockfile-only" ] || exit 1
[ "$SG_FIXTURE_LOCKFILE_FAILURE" = 0 ] || exit 1
if [ -n "$SG_FIXTURE_REWIND" ]; then
  git --git-dir="$SG_FIXTURE_REMOTE" update-ref "$SG_FIXTURE_REF" "$SG_FIXTURE_REWIND" "$SG_FIXTURE_PREVIOUS"
fi
`, { mode: 0o700 });
    scratchGitOk(root, ['init', '-q', repo]);
    scratchGitOk(root, ['init', '--bare', '-q', remote]);
    const commit = (title) => {
      scratchGitOk(repo, ['commit', '-q', '--allow-empty', '-m', title]);
      return scratchGitOk(repo, ['rev-parse', 'HEAD']);
    };
    const first = commit('initial claim'), second = commit('claim update'), third = commit('later claim update');
    const ref = `refs/${refName(TASK.id)}`;
    const hooks = fileURLToPath(new URL('../../../../.githooks/', import.meta.url));
    const zero = '0'.repeat(40);
    const send = (old, sha, {
      expectedRemote = remote, expectedRef = ref, refs = [`${sha}:${ref}`], rewind = '', lockfileFailure = false,
    } = {}) => scratchGit(repo, [
      '-c', `core.hooksPath=${hooks}`, 'push', '--porcelain', '--', remote, ...refs,
    ], { env: {
      PATH: [bin, process.env.PATH].join(delimiter),
      TMPDIR: root,
      SG_QUEUE_CLAIM_PUSH_EXPECTED: `${expectedRef} ${old} ${sha}`,
      SG_QUEUE_CLAIM_PUSH_REMOTE: expectedRemote,
      SG_FIXTURE_REMOTE: remote, SG_FIXTURE_REF: ref, SG_FIXTURE_PREVIOUS: old, SG_FIXTURE_REWIND: rewind,
      SG_FIXTURE_LOCKFILE_FAILURE: lockfileFailure ? '1' : '0',
    } });
    const tip = () => scratchGit(remote, ['rev-parse', '--verify', ref]).stdout.trim();
    assert.notEqual(send(first, second).status, 0, 'missing remote ref cannot be recreated by an update');
    assert.equal(tip(), '');
    assert.notEqual(send(zero, first, { expectedRemote: join(root, 'different.git') }).status, 0);
    assert.notEqual(send(zero, first, { expectedRef: 'refs/heads/main' }).status, 0);
    assert.notEqual(send(zero, first, { refs: [`${first}:${ref}`, `${first}:refs/heads/injected`] }).status, 0);
    assert.notEqual(send(zero, first, { lockfileFailure: true }).status, 0, 'the existing lockfile check still gates the write');
    assert.equal(tip(), '');
    assert.equal(send(zero, first).status, 0);
    assert.equal(tip(), first);
    assert.notEqual(send(zero, second).status, 0, 'a second creator cannot overwrite the first');
    assert.notEqual(send(first, third).status, 0, 'no skipped journal parent');
    assert.equal(tip(), first);
    assert.equal(send(first, second).status, 0);
    assert.equal(tip(), second);
    assert.notEqual(send(first, third).status, 0, 'a stale writer cannot append to a newer tip');
    assert.notEqual(send(first, second).status, 0, 'up-to-date output cannot authorize another write');
    assert.equal(tip(), second);
    assert.notEqual(send(second, third, { rewind: first }).status, 0, 'receive-pack checks the old tip after the hook');
    assert.equal(tip(), first, 'the concurrent fixture update remains intact');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the managed Git hook updates an initialized slot only from its advertised exact tip', () => {
  const root = mkdtempSync(join(tmpdir(), 'sg-seeded-claim-push-'));
  try {
    const repo = join(root, 'source'), remote = join(root, 'origin.git'), bin = join(root, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'pnpm'), '#!/bin/sh\n[ "$*" = "install --frozen-lockfile --lockfile-only" ]\n', { mode: 0o700 });
    scratchGitOk(root, ['init', '-q', repo]);
    scratchGitOk(root, ['init', '--bare', '-q', remote]);
    const commit = title => {
      scratchGitOk(repo, ['commit', '-q', '--allow-empty', '-m', title]);
      return scratchGitOk(repo, ['rev-parse', 'HEAD']);
    };
    const ancestor = commit('prior history'), seed = commit('empty claim slot'), next = commit('first claim');
    const key = refName(TASK.id).split('/').at(-1);
    const ref = `refs/heads/signalgrid-claim-slots/g1/${key}`;
    const zero = '0'.repeat(40);
    const hooks = fileURLToPath(new URL('../../../../.githooks/', import.meta.url));
    const send = (expected, desired, target = ref) => scratchGit(repo, ['-c', `core.hooksPath=${hooks}`,
      'push', '--porcelain', '--', remote, `${desired}:${target}`], { env: {
      PATH: [bin, process.env.PATH].join(delimiter), TMPDIR: root,
      SG_QUEUE_CLAIM_PUSH_EXPECTED: `${target} ${expected} ${desired}`,
      SG_QUEUE_CLAIM_PUSH_REMOTE: remote,
    } });
    const tip = () => scratchGit(remote, ['rev-parse', '--verify', ref]).stdout.trim();
    const provisionFixture = () => scratchGitOk(repo, ['push', '--', remote, `${seed}:${ref}`]);
    assert.notEqual(send(zero, seed).status, 0, 'the claim writer cannot initialize a slot');
    assert.notEqual(send(seed, next).status, 0, 'an unobserved seed is not vacancy');
    provisionFixture();
    assert.equal(send(seed, next).status, 0, 'one existing seeded slot can advance');
    assert.equal(tip(), next);
    scratchGitOk(remote, ['update-ref', ref, ancestor, next]);
    assert.notEqual(send(seed, next).status, 0, 'an ordinary fast-forward from the wrong ancestor must fail');
    assert.equal(tip(), ancestor);
    assert.notEqual(send(zero, seed, 'refs/heads/another/' + key).status, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('no default live driver is selected, and project or branch ambiguity fails before any primitive', () => {
  const f = fixture(); f.forge();
  assert.throws(() => implementation.createGitLabQueueForge({ project: PROJECT }), /unsupported|primitive/i);
  for (const project of [{ ...PROJECT, id: 0 }, { ...PROJECT, url: 'https://user@gitlab.com/group/hub' },
    { ...PROJECT, url: PROJECT.url + '?token=PRIVATE_TOKEN_CANARY' }]) {
    assert.throws(() => implementation.createGitLabQueueForge({ project, primitives: f.primitives }), /project/i);
  }
  for (const base of ['../main', 'refs/heads/main', 'main.lock', 'a//b']) {
    assert.throws(() => implementation.createGitLabQueueForge({ project: PROJECT, base, primitives: f.primitives }), /base|branch/i);
  }
  assert.equal(f.calls.length, 0);
});

test('opaque adapter identity binds project and base; copies and unrelated forges never qualify', () => {
  const f = fixture(), forge = f.forge();
  const expected = { ...PROJECT, base: 'main' };
  assert.equal(implementation.isGitLabQueueForge(forge, expected), true);
  for (const other of [{ ...forge }, Object.create(forge), {}, null]) {
    assert.equal(implementation.isGitLabQueueForge(other, expected), false);
  }
  assert.equal(implementation.isGitLabQueueForge(forge, { ...expected, id: 102 }), false);
  assert.equal(implementation.isGitLabQueueForge(forge, { ...expected, base: 'other' }), false);
  assert.equal(implementation.isGitLabQueueForge(forge, { ...expected, url: 'https://gitlab.com/other/hub' }), false);
});

test('the existing queue claims, records reviews and completes with exact project and claim refs', () => {
  const f = fixture(), forge = f.forge();
  const result = claim({ tasks: [TASK], lane: 'mac-brain', token: 'OWN_TOKEN_CANARY', forge, now: f.now() });
  assert.equal(result.ok, true);
  assert.equal(move({ ...own(f, forge, result), state: 'pr', pr: 7, headSha: H }).ok, true);
  for (const lane of ['codex', 'cloud-claude']) assert.equal(review({ forge, taskId: TASK.id, lane, pr: 7, headSha: H }).ok, true);
  assert.equal(move({ ...own(f, forge, result), state: 'merged' }).ok, true);
  assert.equal(move({ ...own(f, forge, result), state: 'done' }).ok, true);
  assert.equal(readQueue([TASK], forge, f.now())[0].free, false);
  assert.equal(JSON.stringify([...f.commits.values()]).includes('OWN_TOKEN_CANARY'), false);
  assert.ok(f.calls.filter(([method]) => /Ref$/.test(method)).every(([, r]) =>
    r.ref === 'refs/heads/main' || r.ref === 'refs/' + refName(TASK.id)));
});

test('a normal claim accepts an octopus-merge base but creates a single-parent claim commit', () => {
  const f = fixture(), forge = f.forge();
  f.commits.get(H).parents = ['c', 'd', 'e'].map(value => value.repeat(40));
  const result = claim({ tasks: [TASK], lane: 'mac-brain', forge, now: f.now() });
  assert.equal(result.ok, true, result.why);
  const stored = f.commits.get(result.claimSha);
  assert.deepEqual(stored.parents, [H]);
  assert.equal(stored.tree, TREE);
  assert.equal(f.refs.get('refs/' + refName(TASK.id)), result.claimSha);
  assert.equal(f.calls.filter(([method]) => method === 'createRef').length, 1);
  assert.equal(forge.read(refName(TASK.id)).sha, result.claimSha);
});

test('mainline reads still reject malformed parent collections or parent IDs', () => {
  for (const parents of [null, H, { 0: H, length: 1 }, [H, 'c'.repeat(40), 'not-an-object-id']]) {
    const f = fixture(), forge = f.forge();
    f.commits.get(H).parents = parents;
    assert.throws(() => forge.mainline(), /invalid commit response/);
    assert.deepEqual(f.calls.map(([method]) => method), ['readRef', 'readCommit']);
  }
});

test('GitLab records and reclaims an existing claim without copying the new mainline tree', () => {
  const f = fixture();
  f.parentTreeOnly = true;
  const forge = f.forge();
  const first = claim({ tasks: [TASK], lane: 'mac-brain', forge, now: f.now() });
  assert.equal(first.ok, true);
  const newBase = 'd'.repeat(40);
  const newTree = 'e'.repeat(40);
  f.commits.set(newBase, { ...f.commits.get(H), sha: newBase, tree: newTree, parents: [H] });
  f.refs.set('refs/heads/main', newBase);
  const built = move({ ...own(f, forge, first), state: 'built' });
  assert.equal(built.ok, true, built.why);
  assert.equal(f.commits.get(built.claimSha).tree, TREE);
  assert.deepEqual(f.commits.get(built.claimSha).parents, [first.claimSha]);
  f.transform = (method, request, reply) => method === 'readRef' && request.ref === 'refs/heads/main'
    ? { ...reply, state: 'unknown' } : reply;
  const released = move({ ...own(f, forge, first), state: 'released' });
  assert.equal(released.ok, true, released.why);
  const reclaimed = claim({ tasks: [TASK], lane: 'codex', forge, now: f.now() });
  assert.equal(reclaimed.ok, true, reclaimed.why);
  assert.equal(f.commits.get(reclaimed.claimSha).tree, TREE);
  assert.deepEqual(f.commits.get(reclaimed.claimSha).parents, [released.claimSha]);
});

test('only explicit ref absence is free; unknown reads stop the real queue before a write', () => {
  const f = fixture(), forge = f.forge();
  assert.equal(forge.read(refName(TASK.id)), null);
  f.fault = 'readRef';
  const result = claim({ tasks: [TASK], lane: 'mac-brain', forge });
  assert.equal(result.ok, false);
  assert.equal(f.calls.filter(([m]) => m === 'createCommit').length, 0);
});

test('a rejected asynchronous claim read stops without escaping the queue or writing', async () => {
  const f = fixture(), forge = f.forge();
  f.transform = (method, _request, reply) => method === 'readRef'
    ? Promise.reject(new Error('PRIVATE_TOKEN_CANARY')) : reply;

  const result = claim({ tasks: [TASK], lane: 'mac-brain', forge });
  assert.equal(result.ok, false);
  assert.equal(result.why, "could not read the claims; not claiming (an unread claim may be someone else's)");
  assert.deepEqual(f.calls.map(([method]) => method), ['readRef']);
  // Let Node report any unhandled rejection before this case ends.
  await new Promise(resolve => setImmediate(resolve));
});

for (const method of ['readRef', 'createCommit']) {
  for (const rejected of [false, true]) {
    test(`${rejected ? 'rejected' : 'resolved'} asynchronous ${method} refuses without a crash, retry or ref write`, () => {
      const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
        import { createGitLabQueueForge } from ${JSON.stringify(new URL('../../../lib/gitlab-queue-forge.mjs', import.meta.url).href)};
        import { claim } from ${JSON.stringify(new URL('../../../work-queue.mjs', import.meta.url).href)};
        const project = ${JSON.stringify(PROJECT)}, head = ${JSON.stringify(H)}, tree = ${JSON.stringify(TREE)};
        const calls = [], refWrites = [];
        const reply = (method, value) => {
          calls.push(method);
          if (method === ${JSON.stringify(method)}) return ${rejected
            ? "Promise.reject(new Error('PRIVATE_ASYNC_REJECTION_CANARY'))" : 'Promise.resolve({ project, ...value })'};
          return { project, ...value };
        };
        const forge = createGitLabQueueForge({ project, primitives: {
          readRef: ({ ref }) => reply('readRef', ref === 'refs/heads/main'
            ? { ref, state: 'present', sha: head } : { ref, state: 'absent' }),
          readCommit: ({ sha }) => reply('readCommit', { sha, tree, parents: [], message: 'fixture base',
            date: '2026-12-01T12:00:00.000Z', clock: 'client' }),
          createCommit: ({ tree, parents, message }) => reply('createCommit', { sha: '1'.repeat(40), tree, parents, message,
            date: '2026-12-01T12:00:00.000Z', clock: 'server' }),
          createRef: (request) => { refWrites.push(request); throw new Error('unexpected fixture write'); },
          compareAndSwapRef: (request) => { refWrites.push(request); throw new Error('unexpected fixture write'); },
        } });
        const result = claim({ tasks: [${JSON.stringify(TASK)}], lane: 'mac-brain', forge });
        console.log(JSON.stringify({ result, calls, refWrites }));
        await new Promise(setImmediate);
      `], { encoding: 'utf8', timeout: 5000, maxBuffer: 64 * 1024 });
      assert.equal(child.status, 0, child.stderr);
      assert.equal(child.signal, null);
      assert.equal(child.error, undefined);
      assert.equal(child.stderr.includes('PRIVATE_ASYNC_REJECTION_CANARY'), false);
      const report = JSON.parse(child.stdout);
      assert.equal(report.result.ok, false);
      assert.equal(report.calls.filter(call => call === method).length, 1);
      assert.deepEqual(report.refWrites, []);
    });
  }
}

test('an asynchronous primitive result raises a fixed typed error without race authority', () => {
  const f = fixture();
  f.primitives.readRef = () => Promise.resolve({});
  const forge = f.forge();
  assert.throws(() => forge.read(refName(TASK.id)), error => error instanceof implementation.GitLabQueueForgeError
    && error.code === 'asynchronous primitive response unsupported' && error.status === undefined && error.cause === undefined);
});

test('foreign project, wrong ref, unknown state and incomplete commit reads cannot become absence', () => {
  for (const change of [r => ({ ...r, project: { ...PROJECT, id: 102 } }),
    r => ({ ...r, ref: 'refs/heads/main' }), r => ({ ...r, state: 'unknown' }),
    r => ({ ...r, state: 'absent', sha: H })]) {
    const f = fixture(), forge = f.forge(); f.transform = (_m, _q, r) => change(r);
    assert.throws(() => forge.read(refName(TASK.id)));
  }
  const f = fixture(), forge = f.forge();
  f.refs.set('refs/' + refName(TASK.id), H);
  f.transform = (m, _q, r) => m === 'readCommit' ? { ...r, message: undefined } : r;
  assert.throws(() => forge.read(refName(TASK.id)));
});

test('claim dates require server-assigned time; ordinary client commit timestamps do not qualify', () => {
  const f = fixture(), forge = f.forge();
  assert.deepEqual(forge.mainline(), { sha: H, tree: TREE });
  assert.throws(() => forge.commitDate(H), /clock|server/i);
  f.refs.set('refs/' + refName(TASK.id), H);
  assert.throws(() => forge.read(refName(TASK.id)), /clock|server/i);
  f.transform = (m, _q, r) => m === 'createCommit' ? { ...r, clock: 'client' } : r;
  assert.throws(() => forge.commit('{}', TREE, H), /clock|server/i);
});

test('unknown clock or malformed commit time refuses without claiming the ref', () => {
  for (const fields of [{ clock: 'unknown' }, { date: 'not a date' }, { date: null },
    { date: '2026-02-30T06:30:00.000-05:30' }, { date: '2026-12-01T12:00:00.000' }]) {
    const f = fixture(), forge = f.forge();
    f.transform = (m, _q, r) => m === 'createCommit' ? { ...r, ...fields } : r;
    assert.equal(claim({ tasks: [TASK], lane: 'mac-brain', forge }).ok, false);
    assert.equal(f.refs.has('refs/' + refName(TASK.id)), false);
  }
});

test('GitLab claim dates accept an explicit offset without losing the lease instant', () => {
  const f = fixture(), forge = f.forge();
  const offsetTime = '2026-12-01T06:30:00.000-05:30';
  f.transform = (_method, _request, row) => row.clock === 'server'
    ? { ...row, date: offsetTime } : row;
  const result = claim({ tasks: [TASK], lane: 'mac-brain', forge, now: f.now() });
  assert.equal(result.ok, true, result.why);
  assert.equal(forge.commitDate(result.claimSha), offsetTime);
  assert.equal(Date.parse(forge.commitDate(result.claimSha)), f.now());
});

test('create races never overwrite the winner and only a genuine conflict maps to queue status 422', () => {
  const f = fixture(), a = f.forge(), b = f.forge();
  assert.equal(a.read(refName(TASK.id)), null); assert.equal(b.read(refName(TASK.id)), null);
  const one = a.commit(JSON.stringify({ task: TASK.id, holder: 'first' }), TREE, H);
  const two = b.commit(JSON.stringify({ task: TASK.id, holder: 'second' }), TREE, H);
  a.createRef(refName(TASK.id), one);
  assert.throws(() => b.createRef(refName(TASK.id), two), e => e.status === 422);
  assert.equal(a.read(refName(TASK.id)).sha, one);
});

test('claim creation refuses an issued commit for a different task before writing a ref', () => {
  const f = fixture(), forge = f.forge();
  const issued = forge.commit(JSON.stringify({ task: TASK.id }), TREE, H);
  const otherRef = refName('gitlab-issue:101:8');
  assert.throws(() => forge.createRef(otherRef, issued), /claim task differs/i);
  assert.equal(f.calls.some(([method]) => method === 'createRef'), false);
  assert.equal(f.refs.has('refs/' + otherRef), false);
});

test('claim updates refuse a mismatched task even when the destination parent matches', () => {
  const f = fixture(), forge = f.forge();
  const ref = refName(TASK.id);
  const initial = forge.commit(JSON.stringify({ task: TASK.id }), TREE, H);
  forge.createRef(ref, initial);
  const issued = forge.commit(JSON.stringify({ task: 'gitlab-issue:101:8' }), TREE, initial);
  assert.throws(() => forge.fastForward(ref, issued), /claim task differs/i);
  assert.equal(f.calls.some(([method]) => method === 'compareAndSwapRef'), false);
  assert.equal(f.refs.get('refs/' + ref), initial);
});

test('malformed or missing issued task data cannot reach a primitive write', () => {
  for (const message of ['{', '{}', 'null', '{"task":null}', '{"task":7}']) {
    const f = fixture(), forge = f.forge();
    const issued = forge.commit(message, TREE, H);
    assert.throws(() => forge.createRef(refName(TASK.id), issued), /issued claim|claim task/i);
    assert.equal(f.calls.some(([method]) => method === 'createRef'), false);
    assert.equal(f.refs.has('refs/' + refName(TASK.id)), false);
  }
});

test('a stale-parent update loses even if the adapter can read a newer current ref', () => {
  const f = fixture(), a = f.forge(), b = f.forge();
  const first = a.commit(JSON.stringify({ task: TASK.id }), TREE, H);
  a.createRef(refName(TASK.id), first);
  const winner = a.commit(JSON.stringify({ task: TASK.id, next: 1 }), TREE, first);
  const loser = b.commit(JSON.stringify({ task: TASK.id, next: 2 }), TREE, first);
  a.fastForward(refName(TASK.id), winner);
  assert.throws(() => b.fastForward(refName(TASK.id), loser), e => e.status === 422);
  const request = f.calls.filter(([m]) => m === 'compareAndSwapRef').at(-1)[1];
  assert.equal(request.expectedSha, first);
  assert.equal(f.refs.get('refs/' + refName(TASK.id)), winner);
});

test('two real queue callers racing one create cannot both own the same task', () => {
  const f = fixture(), first = f.forge(), contender = f.forge();
  let winner;
  f.beforeWrite = method => {
    if (method !== 'createRef') return;
    f.beforeWrite = null;
    winner = claim({ tasks: [TASK], lane: 'codex', forge: contender, now: f.now() });
  };
  const loser = claim({ tasks: [TASK], lane: 'mac-brain', forge: first, now: f.now() });
  assert.equal(winner.ok, true); assert.equal(loser.ok, false);
  assert.equal(readQueue([TASK], first, f.now())[0].claim.lane, 'codex');
});

test('an optimistic applied response without its exact remote ref never becomes a successful claim', () => {
  const f = fixture(), forge = f.forge();
  f.transform = (method, request, row) => {
    if (method === 'createRef') f.refs.delete(request.ref);
    return row;
  };
  const result = claim({ tasks: [TASK], lane: 'mac-brain', forge });
  assert.equal(result.ok, false);
  assert.equal(f.calls.filter(([m]) => m === 'createRef').length, 1);
});

test('a lost successful create response is settled once by the existing queue readback', () => {
  const f = fixture(), forge = f.forge(); f.loseWrite = true;
  const result = claim({ tasks: [TASK], lane: 'mac-brain', forge, now: f.now() });
  assert.equal(result.ok, true);
  assert.equal(f.calls.filter(([m]) => m === 'createRef').length, 1);
  assert.equal(readQueue([TASK], forge, f.now())[0].claimSha, result.claimSha);
});

test('a lost successful update response settles the same commit without replaying the move', () => {
  const f = fixture(), forge = f.forge();
  const result = claim({ tasks: [TASK], lane: 'mac-brain', forge, now: f.now() }); f.loseWrite = true;
  assert.equal(move({ ...own(f, forge, result), state: 'built' }).ok, true);
  assert.equal(f.calls.filter(([m]) => m === 'compareAndSwapRef').length, 1);
});

test('a lost write plus unreadable readback stays unknown and does not move on to another task', () => {
  const f = fixture(), forge = f.forge(); f.loseWrite = true; f.loseRead = true;
  const result = claim({ tasks: [TASK, { ...TASK, id: 'gitlab-issue:101:8' }], lane: 'mac-brain', forge });
  assert.equal(result.ok, false);
  assert.equal(f.calls.filter(([m]) => m === 'createRef').length, 1);
  assert.equal(result.why.includes('PRIVATE_TOKEN_CANARY'), false);
  f.fault = null;
  assert.equal(readQueue([TASK], forge, f.now())[0].free, false);
});

test('an exception carrying status 422 is unknown, not a trusted ref conflict or permission to retry', () => {
  const f = fixture(), forge = f.forge(); f.fault = 'createRef';
  const result = claim({ tasks: [TASK, { ...TASK, id: 'gitlab-issue:101:8' }], lane: 'mac-brain', forge });
  assert.equal(result.ok, false); assert.match(result.why, /forge error/);
  assert.equal(f.calls.filter(([m]) => m === 'createRef').length, 1);
  assert.equal(result.why.includes('PRIVATE_TOKEN_CANARY'), false);
});

test('a stale claim stays held and a reviewer cannot renew its holder lease', () => {
  const f = fixture(), forge = f.forge();
  const result = claim({ tasks: [TASK], lane: 'mac-brain', forge, leaseMin: 5, now: f.now() });
  move({ ...own(f, forge, result), state: 'pr', pr: 7, headSha: H });
  f.advance(6 * 60_000);
  review({ forge, taskId: TASK.id, lane: 'codex', pr: 7, headSha: H });
  const row = readQueue([TASK], forge, f.now())[0];
  assert.equal(row.stale, true); assert.equal(row.free, false);
  assert.equal(claim({ tasks: [TASK], lane: 'codex', forge, now: f.now() }).ok, false);
});

test('arbitrary refs, unissued commits and malformed object IDs never reach a primitive write', () => {
  const f = fixture(), forge = f.forge();
  for (const ref of ['heads/main', 'refs/queue/claims/aa', 'queue/claims/zz', 'queue/claims/aa/other']) {
    assert.throws(() => forge.createRef(ref, H));
    assert.throws(() => forge.read(ref));
  }
  assert.throws(() => forge.fastForward(refName(TASK.id), H));
  assert.throws(() => forge.commit('{}', 'branch', H));
  assert.equal(f.calls.length, 0);
});

test('a zero present-ref identity is refused before any commit read', () => {
  const f = fixture(), forge = f.forge(), zero = '0'.repeat(40);
  f.refs.set('refs/' + refName(TASK.id), zero);
  f.commits.set(zero, { sha: zero, tree: TREE, parents: [H], message: '{}',
    date: new Date(f.now()).toISOString(), clock: 'server' });
  assert.throws(() => forge.read(refName(TASK.id)), /unknown ref state/);
  assert.deepEqual(f.calls.map(([method]) => method), ['readRef']);
});

for (const field of ['tree', 'parent']) {
  test(`a zero ${field} input cannot reach commit creation`, () => {
    const f = fixture(), forge = f.forge(), zero = '0'.repeat(40);
    assert.throws(() => forge.commit('{}', field === 'tree' ? zero : TREE,
      field === 'parent' ? zero : H), /invalid claim commit input/);
    assert.equal(f.calls.length, 0);
  });
}

test('a zero created-commit identity cannot be issued or read back', () => {
  const f = fixture(), forge = f.forge(), zero = '0'.repeat(40);
  f.transform = (method, _request, row) => {
    if (method !== 'createCommit') return row;
    const malformed = { ...row, sha: zero };
    f.commits.set(zero, malformed);
    return malformed;
  };
  assert.throws(() => forge.commit('{}', TREE, H), /invalid commit response/);
  assert.deepEqual(f.calls.map(([method]) => method), ['createCommit']);
});

for (const field of ['tree', 'parents']) {
  test(`a zero ${field} in a read commit cannot become a usable mainline`, () => {
    const f = fixture(), forge = f.forge(), zero = '0'.repeat(40);
    f.commits.set(H, { ...f.commits.get(H), [field]: field === 'tree' ? zero : [zero] });
    assert.throws(() => forge.mainline(), /invalid commit response/);
    assert.deepEqual(f.calls.map(([method]) => method), ['readRef', 'readCommit']);
  });
}

test('a zero conflict identity is unknown while explicit absence remains a conflict', () => {
  for (const actual of ['0'.repeat(40), null]) {
    const f = fixture(), forge = f.forge();
    const first = forge.commit(JSON.stringify({ task: TASK.id }), TREE, H);
    forge.createRef(refName(TASK.id), first);
    const next = forge.commit(JSON.stringify({ task: TASK.id, next: 1 }), TREE, first);
    if (actual === null) f.refs.delete('refs/' + refName(TASK.id));
    else f.refs.set('refs/' + refName(TASK.id), actual);
    assert.throws(() => forge.fastForward(refName(TASK.id), next), error => actual === null
      ? error.code === 'atomic ref conflict' && error.status === 422
      : error.code === 'ambiguous ref conflict' && error.status === undefined);
    assert.equal(f.refs.get('refs/' + refName(TASK.id)) ?? null, actual);
  }
});

test('commit reply cannot substitute project, message, tree or parent', () => {
  for (const change of [r => ({ ...r, project: { ...PROJECT, id: 102 } }), r => ({ ...r, message: 'different' }),
    r => ({ ...r, tree: 'c'.repeat(40) }), r => ({ ...r, parents: ['d'.repeat(40)] }),
    r => ({ ...r, parents: [] }), r => ({ ...r, parents: [H, 'c'.repeat(40)] }),
    r => ({ ...r, parents: [H, 'c'.repeat(40), 'd'.repeat(40)] })]) {
    const f = fixture(), forge = f.forge();
    f.transform = (m, _q, r) => m === 'createCommit' ? change(r) : r;
    assert.equal(claim({ tasks: [TASK], lane: 'mac-brain', forge }).ok, false);
    assert.equal(f.calls.filter(([m]) => m === 'createRef').length, 0);
  }
});


function registerDraftFixtureWriter(f) {
  f.primitives.compareAndSwapRefGuarded = ({ beforeWrite, ...request }) => {
    f.beforeDraftWrite?.();
    if (beforeWrite() !== true) throw Error('fixture holds before ref mutation');
    try {
      return f.primitives.compareAndSwapRef(request);
    } catch (error) {
      const observed = f.primitives.readRef({ project: request.project, ref: request.ref });
      if (observed.state !== 'present' || observed.sha !== request.sha) throw error;
      const commit = f.primitives.readCommit({ project: request.project, sha: request.sha });
      assert.deepEqual(commit.parents, [request.expectedSha]);
      return { outcome: 'applied', ...request };
    }
  };
}

function builtDraftFixture({ guarded = true, seed = false, exactBuild = false } = {}) {
  const target = 'SignalGrid_Alpha';
  const seeded = seed ? seededFixture(guarded ? registerDraftFixtureWriter : undefined) : null;
  const f = seeded?.f ?? fixture(target);
  if (!seeded && guarded) registerDraftFixtureWriter(f);
  const forge = seeded?.forge ?? f.forge();
  const queued = seeded ? seeded.take() : claim({ tasks: [TASK], lane: 'mac-brain', forge, expectedBase: H });
  assert.equal(queued.ok, true);
  const owner = own(f, forge, queued);
  f.advance(60_000);
  const expectedBuild = exactBuild ? {
    schema: 'signalgrid-gitlab-built-selection/v1', projectId: PROJECT.id, repositoryUrl: PROJECT.url,
    workId: TASK.id, baseSha: H, generation: seeded.slot.generation, attemptId: seeded.slot.attemptId,
    claimSha: queued.claimSha, holderSha256: createHash('sha256').update(owner.token).digest('hex'),
    checkpointSha256: '1'.repeat(64), intakeBindingSha256: '2'.repeat(64),
  } : null;
  let built;
  if (exactBuild) {
    built = queue.recordGitLabBuildCompletion({ expected: expectedBuild, token: owner.token, forge,
      verify: selection => ({ ...selection }), now: f.now });
  } else if (seeded) {
    // Recreate the historical on-disk shape, independent of today's move rules.
    const retained = queue.parseClaim(forge.read(refName(TASK.id)).message, TASK.id);
    const claimSha = forge.commit(JSON.stringify({ ...retained, state: 'built' }), seeded.tree, queued.claimSha);
    forge.fastForward(refName(TASK.id), claimSha);
    built = { ok: true, claimSha };
  } else {
    built = move({ ...owner, state: 'built' });
  }
  assert.equal(built.ok, true);
  const attemptId = 'd'.repeat(32), source = 'brain/gitlab-issue-7-' + attemptId, headSha = 'c'.repeat(40);
  const title = 'Draft: Verified artifact fixture';
  const description = 'Verified artifact fixture\n<!-- signalgrid-gitlab-draft:' + attemptId + ' -->';
  const mr = {
    id: 214, iid: 9, project_id: PROJECT.id, source_project_id: PROJECT.id, target_project_id: PROJECT.id,
    source_branch: source, target_branch: target, sha: headSha, diff_refs: { head_sha: headSha },
    author: { id: 15 }, title, description, draft: true, state: 'opened',
    web_url: PROJECT.url + '/-/merge_requests/9',
  };
  const selection = {
    projectId: PROJECT.id, repositoryUrl: PROJECT.url, issueIid: 7, targetSha: H, headSha, attemptId,
    authorId: 15, claimSha: built.claimSha, mergeRequestIid: null,
    descriptionSha256: createHash('sha256').update(description).digest('hex'),
    titleSha256: createHash('sha256').update(title).digest('hex'),
  };
  const api = 'https://gitlab.com/api/v4/projects/' + PROJECT.id;
  const branch = (name, sha, protectedBranch) => ({
    name, protected: protectedBranch, commit: { id: sha }, web_url: PROJECT.url + '/-/tree/' + name,
  });
  const get = ({ method, url, redirect }) => {
    assert.equal(method, 'GET');
    assert.equal(redirect, 'error');
    const list = api + '/merge_requests?scope=all&state=all&source_branch=' + encodeURIComponent(source)
      + '&target_branch=SignalGrid_Alpha&per_page=100&page=1';
    const records = new Map([
      [api, { id: PROJECT.id, web_url: PROJECT.url, path_with_namespace: PROJECT.url.slice('https://gitlab.com/'.length), visibility: 'private' }],
      [api + '/repository/branches/' + encodeURIComponent(source), branch(source, f.draftHead ?? headSha, false)],
      [api + '/repository/branches/' + target, branch(target, H, true)],
      [list, [mr]], [api + '/merge_requests/9', mr],
    ]);
    assert.equal(records.has(url), true, url);
    return { status: 200, url, body: JSON.stringify(records.get(url)),
      ...(url === list ? { pagination: { page: 1, nextPage: null, total: 1 } } : {}) };
  };
  const deliver = (read = get, now = f.now) => queue.recordGitLabDraftProposal({ expected: selection, get: read, forge, token: owner.token, now });
  return { f, forge, owner, queued, mr, selection, built, get, deliver };
}

test('private proposal records only the confirmed GitLab draft at the built claim tip', () => {
  const fixture = builtDraftFixture();
  const result = fixture.deliver();
  assert.equal(result.ok, true);
  assert.equal(result.proposal.mergeRequestIid, 9);
  const record = fixture.forge.read(refName(TASK.id));
  assert.equal(record.sha, result.claimSha);
  assert.equal(JSON.parse(record.message).headSha, fixture.selection.headSha);
  assert.equal(JSON.parse(record.message).state, 'pr');
  assert.deepEqual(fixture.f.commits.get(record.sha).parents, [fixture.built.claimSha]);
  assert.doesNotMatch(record.message, /Verified artifact fixture|signalgrid-gitlab-draft/);
  assert.equal(move({ ...fixture.owner, state: 'merged' }).ok, false);
});

test('a selected seeded claim cannot record merge or completion from an open MR and two queue reviews', () => {
  const fixture = builtDraftFixture({ seed: true, exactBuild: true });
  assert.equal(fixture.deliver().ok, true);
  for (const lane of ['codex', 'cloud-claude']) {
    assert.equal(review({ forge: fixture.forge, taskId: TASK.id, lane, pr: fixture.mr.iid,
      headSha: fixture.selection.headSha }).ok, true);
  }
  assert.equal(fixture.mr.state, 'opened');
  const before = fixture.forge.read(refName(TASK.id));
  for (const state of ['merged', 'done']) {
    const result = move({ ...fixture.owner, state });
    assert.equal(result.ok, false, 'an opened MR cannot be recorded as settled');
    assert.equal(result.reasonCode, 'guarded_gitlab_transition_required');
    assert.deepEqual(fixture.forge.read(refName(TASK.id)), before);
  }
});

function reviewedLineageFixture() {
  const fixture = builtDraftFixture({ seed: true, exactBuild: true });
  const { f, forge, mr, queued, built, selection: draft } = fixture;
  const recorded = fixture.deliver();
  assert.equal(recorded.ok, true);
  const reviewLane = lane => {
    const result = review({ forge, taskId: TASK.id, lane, pr: mr.iid, headSha: draft.headSha });
    assert.equal(result.ok, true);
    return result.claimSha;
  };
  reviewLane('codex');
  const expectedClaimSha = reviewLane('cloud-claude');
  const binding = implementation.gitLabSelectedSeededClaimSlot(forge);
  const selection = {
    schema: 'signalgrid-gitlab-reviewed-claim-selection/v1', projectId: PROJECT.id, repositoryUrl: PROJECT.url,
    workId: TASK.id, generation: binding.generation, buildAttemptId: binding.attemptId, originalTargetSha: H,
    originalClaimSha: queued.claimSha, buildClaimSha: built.claimSha, draftClaimSha: recorded.claimSha, expectedClaimSha,
    holderSha256: createHash('sha256').update(fixture.owner.token).digest('hex'),
    buildBindingSha256: built.buildBindingSha256, mergeRequestIid: mr.iid, headSha: draft.headSha,
  };
  const inspect = (overrides = {}, reader = forge) =>
    implementation.inspectGitLabSeededReviewedClaim(reader, { ...selection, ...overrides });
  return { f, forge, selection, inspect, reviewLane };
}

test('the branded seeded reader joins both exact reviews to the retained draft and original lease', () => {
  const { f, inspect, selection } = reviewedLineageFixture();
  const original = f.commits.get(selection.originalClaimSha);
  const from = f.calls.length;
  const result = inspect();
  assert.equal(result.status, 'observed', result.reasonCode);
  assert.equal(result.authority, false);
  assert.equal(result.evidence.draftClaimSha, selection.draftClaimSha);
  assert.equal(result.evidence.expectedClaimSha, selection.expectedClaimSha);
  assert.equal(result.evidence.leaseDate, original.date);
  assert.equal(result.evidence.leaseMin, JSON.parse(original.message).leaseMin);
  assert.equal(result.evidence.reviewCommitCount, 2);
  assert.ok(f.calls.slice(from).every(([method]) => ['readRef', 'readCommit', 'observeClaimSlot'].includes(method)));
});

test('a valid-looking tip does not cover a removed review or rewritten original lease', () => {
  const { f, forge, inspect, reviewLane, selection } = reviewedLineageFixture();
  const prior = forge.read(refName(TASK.id));
  const parsed = JSON.parse(prior.message);
  const reduced = { ...parsed, reviews: { codex: parsed.reviews.codex } };
  const removed = forge.commit(JSON.stringify(reduced), prior.appendTree, prior.sha);
  forge.fastForward(refName(TASK.id), removed);
  const expectedClaimSha = reviewLane('cloud-claude');
  assert.equal(inspect({ expectedClaimSha }).status, 'held');
  assert.equal(inspect({ expectedClaimSha: selection.expectedClaimSha }).status, 'held');

  const next = reviewedLineageFixture();
  const build = next.f.commits.get(next.selection.buildClaimSha);
  build.message = JSON.stringify({ ...JSON.parse(build.message), leaseFrom: 'f'.repeat(40) });
  assert.equal(next.inspect().status, 'held');
});

test('the selected reviewed read withholds on wrong forge, wrong receipt or changed protected custody', () => {
  const { f, forge, inspect, selection } = reviewedLineageFixture();
  const from = f.calls.length;
  assert.equal(inspect({}, { ...forge }).status, 'held');
  assert.equal(inspect({ originalTargetSha: 'f'.repeat(40) }).status, 'held');
  assert.equal(f.calls.length, from);
  assert.equal(inspect({ draftClaimSha: selection.buildClaimSha }).status, 'held');
  let reads = 0;
  f.changeEvidence = evidence => {
    if (++reads === 2) evidence.branchAfter.protected = false;
    return evidence;
  };
  assert.equal(inspect().status, 'held');
});

test('the reviewed claim reader reopens the original issuer date after its lineage walk', () => {
  const { f, inspect, selection } = reviewedLineageFixture();
  let originalReads = 0;
  f.transform = (method, request, value) => method === 'readCommit' && request.sha === selection.originalClaimSha
    && ++originalReads === 2 ? { ...value, date: '2026-12-01T12:00:01.000Z' } : value;
  assert.equal(inspect().reasonCode, 'reviewed_claim_tip_changed');
});

test('a direct guarded proposal requires its selected title before any read or claim mutation', () => {
  const fixture = builtDraftFixture({ seed: true, exactBuild: true });
  delete fixture.selection.titleSha256;
  const prior = claimMutations(fixture.f);
  let reads = 0;
  const outcome = fixture.deliver(request => {
    reads++;
    return fixture.get(request);
  });
  assert.equal(outcome.reasonCode, 'draft_selection_invalid');
  assert.equal(reads, 0);
  assert.equal(fixture.forge.read(refName(TASK.id)).sha, fixture.built.claimSha);
  assert.deepEqual(claimMutations(fixture.f), prior);
});

test('private proposal refusal leaves the exact built claim untouched', () => {
  const fixture = builtDraftFixture();
  fixture.mr.author.id = 16;
  assert.equal(fixture.deliver().ok, false);
  assert.equal(fixture.forge.read(refName(TASK.id)).sha, fixture.built.claimSha);
  assert.equal(fixture.f.calls.filter(([name]) => name === 'createCommit').length, 2);
});

test('private proposal never applies against a claim tip that changed during GitLab readback', () => {
  const fixture = builtDraftFixture();
  let renewed = null;
  const observed = fixture.deliver((request) => {
    if (renewed === null) renewed = move({ ...fixture.owner, state: 'built' });
    return fixture.get(request);
  });
  assert.ok(renewed?.ok);
  assert.equal(observed.ok, false);
  assert.equal(fixture.forge.read(refName(TASK.id)).sha, renewed.claimSha);
  assert.equal(fixture.f.calls.filter(([name]) => name === 'createCommit').length, 3);
});


test('private proposal settles a lost claim-update response by exact readback', () => {
  const fixture = builtDraftFixture();
  fixture.f.loseWrite = true;
  const result = fixture.deliver();
  assert.equal(result.ok, true);
  assert.equal(fixture.forge.read(refName(TASK.id)).sha, result.claimSha);
  assert.equal(fixture.f.calls.filter(([name]) => name === 'createCommit').length, 3);
  assert.equal(fixture.deliver().ok, false);
  assert.equal(fixture.f.calls.filter(([name]) => name === 'createCommit').length, 3);
});

test('private proposal holds an unknown claim update without resubmitting its original', () => {
  const fixture = builtDraftFixture();
  fixture.f.loseWrite = true;
  fixture.f.loseRead = true;
  const result = fixture.deliver();
  assert.equal(result.ok, false);
  assert.equal(result.reasonCode, 'draft_claim_update_unconfirmed');
  assert.equal(fixture.deliver().ok, false);
  assert.equal(fixture.f.calls.filter(([name]) => name === 'createCommit').length, 3);
});

function claimMutations(f) {
  return f.calls.map(([method]) => method).filter(method => method === 'createCommit' || method === 'compareAndSwapRef');
}

test('private proposal recording retains the original holder lease', () => {
  const fixture = builtDraftFixture();
  const admittedAt = fixture.f.now();
  const original = queue.parseClaim(fixture.forge.read(refName(TASK.id)).message, TASK.id);
  fixture.f.advance(60_000);
  const published = fixture.deliver();
  assert.equal(published.ok, true);
  const [readback] = readQueue([TASK], fixture.forge, admittedAt + original.leaseMin * 60_000);
  assert.equal(readback.claim.leaseFrom, fixture.built.claimSha);
  assert.equal(readback.stale, true);
});

test('an expired private proposal reaches no hosted draft read or claim mutation', () => {
  const fixture = builtDraftFixture();
  const before = claimMutations(fixture.f);
  fixture.f.advance(720 * 60_000);
  let observed = 0;
  const result = fixture.deliver(request => { observed++; return fixture.get(request); });
  assert.equal(result.status, 'held');
  assert.equal(observed, 0);
  assert.deepEqual(claimMutations(fixture.f), before);
  assert.equal(fixture.forge.read(refName(TASK.id)).sha, fixture.built.claimSha);
});

test('private proposal cannot use a lease that expired during draft readback', () => {
  const fixture = builtDraftFixture();
  const before = claimMutations(fixture.f);
  const result = fixture.deliver(request => {
    fixture.f.advance(720 * 60_000);
    return fixture.get(request);
  });
  assert.equal(result.status, 'held');
  assert.deepEqual(claimMutations(fixture.f), before);
  assert.equal(fixture.forge.read(refName(TASK.id)).sha, fixture.built.claimSha);
});

test('expiry during private proposal commit issuance leaves the existing claim tip untouched', () => {
  const fixture = builtDraftFixture();
  const before = claimMutations(fixture.f);
  fixture.f.transform = (method, _request, response) => {
    if (method === 'createCommit') fixture.f.advance(720 * 60_000);
    return response;
  };
  assert.equal(fixture.deliver().status, 'held');
  assert.deepEqual(claimMutations(fixture.f), [...before, 'createCommit']);
  assert.equal(fixture.forge.read(refName(TASK.id)).sha, fixture.built.claimSha);
});

test('a moved target during private proposal issuance leaves its claim untouched', () => {
  const fixture = builtDraftFixture();
  const before = claimMutations(fixture.f);
  fixture.f.transform = (method, _request, response) => {
    if (method === 'createCommit') {
      const advanced = 'e'.repeat(40);
      fixture.f.commits.set(advanced, { ...fixture.f.commits.get(H), sha: advanced });
      fixture.f.refs.set('refs/heads/SignalGrid_Alpha', advanced);
    }
    return response;
  };
  assert.equal(fixture.deliver().status, 'held');
  assert.deepEqual(claimMutations(fixture.f), [...before, 'createCommit']);
  assert.equal(fixture.forge.read(refName(TASK.id)).sha, fixture.built.claimSha);
});

test('the private proposal write fence rejects expiry at the CAS transport boundary', () => {
  const fixture = builtDraftFixture();
  const before = claimMutations(fixture.f);
  let fencedCalls = 0;
  fixture.f.beforeDraftWrite = () => { fencedCalls++; fixture.f.advance(720 * 60_000); };
  assert.equal(fixture.deliver().status, 'held');
  assert.equal(fencedCalls, 1);
  assert.deepEqual(claimMutations(fixture.f), [...before, 'createCommit']);
  assert.equal(fixture.forge.read(refName(TASK.id)).sha, fixture.built.claimSha);
});

for (const [description, change] of [
  ['the confirmed draft closes', fixture => { fixture.mr.state = 'closed'; }],
  ['its source moves', fixture => { fixture.f.draftHead = 'e'.repeat(40); }],
]) {
  test('the final proposal fence holds when ' + description, () => {
    const fixture = builtDraftFixture({ seed: true, exactBuild: true });
    const before = claimMutations(fixture.f);
    fixture.f.beforeDraftWrite = () => change(fixture);
    assert.equal(fixture.deliver().status, 'held');
    assert.deepEqual(claimMutations(fixture.f), [...before, 'createCommit']);
    const { ref } = implementation.gitLabSelectedSeededClaimSlot(fixture.forge);
    assert.equal(fixture.f.refs.get(ref), fixture.built.claimSha);
    assert.throws(() => fixture.forge.read(refName(TASK.id)), /previous claim slot outcome remains held/);
  });
}

test('a private GitLab proposal cannot fall back to an unguarded claim writer', () => {
  const fixture = builtDraftFixture({ guarded: false });
  const before = claimMutations(fixture.f);
  assert.equal(fixture.deliver().status, 'held');
  assert.deepEqual(claimMutations(fixture.f), before);
});

test('a seeded proposal refuses a legacy built marker without an independently bound build', () => {
  const fixture = builtDraftFixture({ seed: true });
  const before = claimMutations(fixture.f);
  let observed = 0;
  assert.equal(fixture.deliver(request => { observed++; return fixture.get(request); }).reasonCode, 'draft_build_binding_missing');
  assert.equal(observed, 0);
  assert.deepEqual(claimMutations(fixture.f), before);
});

test('a seeded claim preserves its first lease and verified build from claim through draft readback', () => {
  const fixture = builtDraftFixture({ seed: true, exactBuild: true });
  const before = fixture.forge.read(refName(TASK.id));
  const build = queue.parseClaim(before.message, TASK.id);
  const originalLease = Date.parse(fixture.forge.commitDate(fixture.queued.claimSha));
  fixture.f.advance(60_000);
  const result = fixture.deliver();
  assert.equal(result.status, 'recorded');
  const [item] = readQueue([TASK], fixture.forge, originalLease + build.leaseMin * 60_000);
  assert.equal(item.claimSha, result.claimSha);
  assert.equal(item.claim.state, 'pr');
  assert.equal(item.claim.leaseFrom, fixture.queued.claimSha);
  assert.match(build.buildBindingSha256, /^[a-f0-9]{64}$/);
  assert.equal(item.claim.buildBindingSha256, build.buildBindingSha256);
  assert.equal(item.stale, true);
});

test('a new target tip cannot replace the source selected by the existing seeded build', () => {
  const fixture = builtDraftFixture({ seed: true, exactBuild: true });
  const advanced = 'e'.repeat(40);
  fixture.f.commits.set(advanced, { ...fixture.f.commits.get(H), sha: advanced });
  fixture.f.refs.set('refs/heads/SignalGrid_Alpha', advanced);
  fixture.selection.targetSha = advanced;
  let observed = 0;
  const before = claimMutations(fixture.f);
  assert.equal(fixture.deliver(request => { observed++; return fixture.get(request); }).reasonCode, 'draft_seed_binding_mismatch');
  assert.equal(observed, 0);
  assert.deepEqual(claimMutations(fixture.f), before);
});
