import test from 'node:test';
import assert from 'node:assert/strict';
import { JobState } from '../job-state.mjs';

const TS = '2026-01-01T00:00:00.000Z';
const INCONSISTENT = /pending state is inconsistent/i;

function pending(overrides) {
  return {
    jobId: 'j', repository: 'r', assignedWorkerId: 'w', startingCommit: 'c',
    status: 'PENDING', stateVersion: 1, checkpoints: [], ...overrides,
  };
}

const verification = {
  id: 1, type: 'verification', workerId: 'w', timestamp: TS,
  details: { command: 'node --test', exitCode: 0, passed: 3 },
};

test('restore refuses PENDING that carries a pre-claim verification and version 2', () => {
  assert.throws(
    () => JobState.restore(pending({ stateVersion: 2, checkpoints: [verification] })),
    INCONSISTENT,
  );
});

test('restore refuses PENDING with no checkpoints but version 2', () => {
  assert.throws(() => JobState.restore(pending({ stateVersion: 2 })), INCONSISTENT);
});

test('restore refuses PENDING with one non-verification checkpoint and version 2', () => {
  const note = { id: 1, type: 'note', workerId: 'w', timestamp: TS, details: {} };
  assert.throws(
    () => JobState.restore(pending({ stateVersion: 2, checkpoints: [note] })),
    INCONSISTENT,
  );
});

test('a fresh snapshot restores and can be claimed at version 1', () => {
  const job = JobState.restore(new JobState('j', 'r', 'w', 'c').snapshot());
  assert.equal(job.getVersion(), 1);
  assert.equal(job.claim('w', 1).status, 'ASSIGNED');
});

test('a post-claim snapshot with a verification checkpoint restores and completes', () => {
  const live = new JobState('j', 'r', 'w', 'c');
  live.claim('w', 1);
  live.checkpoint({ type: 'verification', details: { command: 'node --test', exitCode: 0, passed: 3 } }, 2, 'w');
  const job = JobState.restore(live.snapshot());
  assert.equal(job.complete(true, 3, 'w').status, 'COMPLETED');
});
