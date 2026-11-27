import test from 'node:test';
import assert from 'node:assert/strict';
import { JobState } from '../job-state.mjs';

function claimedJob() {
  const job = new JobState('job', 'repository', 'worker', 'commit');
  job.claim('worker', job.getVersion());
  return job;
}

// Removing the reserved-type refusal in JobState.checkpoint must fail these.
for (const type of ['handoff', 'resume', 'interruption']) {
  test(`checkpoint refuses reserved type ${type} without recording or advancing the version`, () => {
    const job = claimedJob();
    const version = job.getVersion();
    const count = job.snapshot().checkpoints.length;

    assert.throws(
      () => job.checkpoint({ type, details: { from: 'worker', to: 'other' } }, version, 'worker'),
      { name: 'Error', message: /reserved/ },
    );
    assert.equal(job.getVersion(), version);
    assert.equal(job.snapshot().checkpoints.length, count);
    assert.equal(job.snapshot().assignedWorkerId, 'worker');
  });
}

test('checkpoint still accepts a free-form note', () => {
  const job = claimedJob();
  const version = job.getVersion();
  const result = job.checkpoint({ type: 'note', details: { anything: true } }, version, 'worker');
  assert.equal(result.newCheckpoint.type, 'note');
  assert.equal(job.getVersion(), version + 1);
  assert.equal(job.snapshot().checkpoints.length, 1);
});

test('a real handoff still records one handoff checkpoint', () => {
  const job = claimedJob();
  const snap = job.handoff('other', job.getVersion(), 'worker');
  assert.equal(snap.assignedWorkerId, 'other');
  assert.equal(snap.checkpoints.length, 1);
  assert.equal(snap.checkpoints[0].type, 'handoff');
});

test('a real interrupt then resume still records interruption then resume', () => {
  const job = claimedJob();
  job.interrupt('pause', job.getVersion(), 'worker');
  const snap = job.resume('worker', job.getVersion());
  assert.deepEqual(snap.checkpoints.map((c) => c.type), ['interruption', 'resume']);
  assert.equal(snap.status, 'ASSIGNED');
});

test('a valid verification checkpoint then complete still completes the job', () => {
  const job = claimedJob();
  job.checkpoint(
    { type: 'verification', details: { command: 'inline fixture verification', exitCode: 0, passed: 1 } },
    job.getVersion(), 'worker',
  );
  const done = job.complete(true, job.getVersion(), 'worker');
  assert.equal(done.status, 'COMPLETED');
});
