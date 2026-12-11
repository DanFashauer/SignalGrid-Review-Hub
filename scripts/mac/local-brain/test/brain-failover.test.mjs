// Pure proofs for scripts/lib/brain-failover.mjs (owner-directed 2026-12-11, DR-072): the closed diagnosis set,
// the failover candidates, the stored-record validators and the coordinator watchdog.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CAUSES, FAILOVER_CAUSES, causeFromObservation, causeFromRun, causeFromHost, diagnosis, validDiagnosis, validFailover, failsOver,
  failoverCandidates, coordinatorWatchdog, parseHeartbeatAt, isStatusScriptTick, routeIfCoordinatorDark,
} from '../../../lib/brain-failover.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const T0 = Date.UTC(2026, 11, 11, 3, 0, 0);

test('admission observations map to a cause by reason code only; anything else is unknown', () => {
  assert.equal(causeFromObservation({ reasonCode: 'rate_limit_reached' }).cause, 'rate_limit');
  assert.equal(causeFromObservation({ reasonCode: 'ordinary_usage_disallowed' }).cause, 'usage_limit');
  assert.equal(causeFromObservation({ reasonCode: 'spend_control_reached' }).cause, 'usage_limit');
  for (const o of [null, undefined, {}, { reasonCode: 'usage_observation_stale' }, { reasonCode: 'usage_observation_unknown' }, { reasonCode: 'usage_binding_mismatch' }, { reasonCode: 'ordinary_usage_allowed' }]) {
    assert.equal(causeFromObservation(o).cause, 'unknown', JSON.stringify(o));
  }
});

test('a run that did not complete: structured availability is diagnosed; a failed check is work; the rest is unknown', () => {
  assert.equal(causeFromRun({ result: { ok: false, unavailable: 'usage_limit', why: 'x' } }).cause, 'usage_limit');
  assert.equal(causeFromRun({ result: { ok: false, unavailable: 'host_unhealthy' } }).cause, 'host_unhealthy');
  // Host trouble is never read from free text: it may describe the code under test.
  assert.equal(causeFromRun({ result: { ok: false, why: 'out of memory' } }).cause, 'unknown');
  assert.equal(causeFromRun({ result: { ok: false, unavailable: 'work_failure' } }).cause, 'unknown', 'a declared non-availability cause is not trusted as one');
  assert.equal(causeFromRun({ result: { ok: true }, problem: 'pass 3 proof did not pass the brain\'s proof policy' }).cause, 'work_failure');
  assert.equal(causeFromRun({ result: { ok: true, why: 'usage limit' }, problem: 'ran on "sonnet", route asked for opus' }).cause, 'work_failure', 'success text never launders a failed check');
  assert.equal(causeFromRun({ result: 'garbage', problem: 'answered nothing usable', terminal: { status: 0 } }).cause, 'work_failure');
  assert.equal(causeFromRun({}).cause, 'unknown');
});

test('availability words in model-written why text never establish unavailability', () => {
  for (const why of [
    'The test for HTTP 429 and rate limit handling failed',
    "You've reached your weekly usage limit",
    'overloaded; limit reached; quota exceeded; out of credits',
    'connect ECONNREFUSED; ECONNRESET; ENOTFOUND; EAI_AGAIN; ETIMEDOUT; EHOSTUNREACH; ENETUNREACH',
    '503 service unavailable; 502 bad gateway; network is unreachable; could not connect',
    'admission observation rate_limit_reached',
  ]) {
    const found = causeFromRun({ result: { ok: false, why } });
    assert.equal(found.cause, 'unknown', why);
    assert.ok(!found.evidence.includes(why), 'diagnostic evidence does not copy model text');
  }
  assert.equal(causeFromRun({ result: { ok: false, unavailable: 'rate_limit', why: 'provider refused' } }).cause, 'rate_limit');
});

test('a spawn ETIMEDOUT is a work failure even if the answer declares unavailability', () => {
  for (const result of [undefined, { ok: false }, { ok: false, unavailable: 'rate_limit' }]) {
    assert.equal(causeFromRun({ result, terminal: { spawnError: 'ETIMEDOUT' } }).cause, 'work_failure');
  }
});

test('remote executor failures never fail over; structured admission refusals and local availability still can', () => {
  const found = causeFromRun({ result: { ok: false, unavailable: 'rate_limit' } });
  for (const lane of ['cloud-build', 'cloud-final', 'cloud-review', 'unknown']) {
    const d = diagnosis({ unit: 'pass:1', lane, provider: 'claude', ...found });
    assert.equal(d.cause, 'rate_limit', 'diagnosis retains the structured availability cause');
    assert.equal(failsOver(d), false, lane);
  }
  for (const lane of ['local-llm', 'local-claude', 'local-codex']) {
    assert.equal(failsOver(diagnosis({ unit: 'pass:2', lane, ...found })), true, lane);
  }
  for (const [reasonCode, cause] of [['rate_limit_reached', 'rate_limit'], ['ordinary_usage_disallowed', 'usage_limit'], ['spend_control_reached', 'usage_limit']]) {
    const d = diagnosis({ unit: 'pass:1', lane: 'cloud-build', ...causeFromObservation({ reasonCode }) });
    assert.equal(d.cause, cause);
    assert.equal(failsOver(d), true, 'admission refused before a remote run started');
    assert.equal(failsOver(diagnosis({ unit: 'pass:1', lane: 'cloud-build', cause: 'host_unhealthy', evidence: d.evidence })), false, 'the observation must match its cause');
  }
});

test('only a measured pressure or critical host verdict is host_unhealthy', () => {
  assert.equal(causeFromHost('critical').cause, 'host_unhealthy');
  assert.equal(causeFromHost('pressure').cause, 'host_unhealthy');
  for (const v of ['ok', 'unknown', undefined, null, 'CRITICAL']) assert.equal(causeFromHost(v).cause, 'unknown');
});

test('a diagnosis carries cause, evidence, provider and the injected time, with a recomputable id', () => {
  const d = diagnosis({ unit: 'pass:2', lane: 'local-claude', provider: 'claude', cause: 'usage_limit', evidence: 'admission observation ordinary_usage_disallowed', atMs: T0 });
  assert.equal(d.atMs, T0);
  assert.equal(validDiagnosis(d), true);
  assert.equal(validDiagnosis({ ...d, cause: 'rate_limit' }), false, 'an edited cause no longer matches its id');
  assert.equal(diagnosis({ cause: 'nonsense' }).cause, 'unknown');
  assert.equal(diagnosis({ cause: 'usage_limit', atMs: Number.NaN }).atMs, null, 'no clock is never a made-up time');
  assert.deepEqual([...CAUSES].sort(), ['coordinator_stale', 'host_unhealthy', 'provider_unreachable', 'rate_limit', 'unknown', 'usage_limit', 'work_failure']);
  assert.deepEqual([...FAILOVER_CAUSES].sort(), ['host_unhealthy', 'provider_unreachable', 'rate_limit', 'usage_limit']);
});

test('failover candidates: same unit, other provider, never the other independent pass\'s provider, never for a private task', () => {
  const p2 = failoverCandidates({ unitId: 'pass:2', slotLane: 'local-claude', failedLane: 'local-claude', failedProvider: 'claude', cause: 'usage_limit', isPublic: true });
  assert.deepEqual(p2, [{ lane: 'local-codex', provider: 'codex' }, { lane: 'cloud-review', provider: 'codex' }, { lane: 'cloud-review', provider: 'claude' }]);
  const p3 = failoverCandidates({ unitId: 'pass:3', slotLane: 'local-codex', failedLane: 'local-codex', failedProvider: 'codex', cause: 'rate_limit', avoidProvider: 'claude', isPublic: true });
  assert.deepEqual(p3, [{ lane: 'cloud-review', provider: 'codex' }], 'pass 3 never lands on the provider pass 2 used');
  assert.deepEqual(failoverCandidates({ unitId: 'pass:1', slotLane: 'cloud-build', failedLane: 'cloud-build', failedProvider: 'claude', cause: 'rate_limit', isPublic: true }), [{ lane: 'cloud-build', provider: 'codex' }]);
  assert.deepEqual(failoverCandidates({ unitId: 'decision', slotLane: 'local-llm', failedLane: 'local-llm', failedProvider: 'bonsai', cause: 'host_unhealthy', isPublic: true }), [{ lane: 'local-claude', provider: 'claude' }, { lane: 'local-codex', provider: 'codex' }]);
  assert.deepEqual(failoverCandidates({ unitId: 'pass:2', slotLane: 'local-claude', failedLane: 'local-claude', failedProvider: 'claude', cause: 'host_unhealthy', isPublic: true }).map(c => c.lane), ['cloud-review', 'cloud-review'], 'an unhealthy Mac sends review off the Mac');
  for (const cause of ['work_failure', 'unknown', 'coordinator_stale']) {
    assert.deepEqual(failoverCandidates({ unitId: 'pass:2', slotLane: 'local-claude', failedLane: 'local-claude', failedProvider: 'claude', cause, isPublic: true }), [], cause);
  }
  assert.deepEqual(failoverCandidates({ unitId: 'pass:1', slotLane: 'cloud-build', failedLane: 'cloud-build', failedProvider: 'claude', cause: 'usage_limit', isPublic: false }), [], 'a private task never moves');
});

test('a stored failover record must name an availability cause and a lane the unit may use', () => {
  const d = diagnosis({ unit: 'pass:2', lane: 'local-claude', provider: 'claude', cause: 'usage_limit', evidence: 'e', atMs: null });
  const ok = { fromLane: 'local-claude', toLane: 'local-codex', provider: 'codex', reason: 'availability', diagnosis: d };
  assert.equal(validFailover(ok, 'pass:2'), true);
  assert.equal(validFailover(ok, 'pass:1'), false, 'pass 1 never moves to a local lane');
  assert.equal(validFailover({ ...ok, provider: 'claude' }, 'pass:2'), false, 'a local lane runs only its own provider');
  const work = diagnosis({ unit: 'pass:2', lane: 'local-claude', provider: 'claude', cause: 'work_failure', evidence: 'e' });
  assert.equal(validFailover({ ...ok, diagnosis: work }, 'pass:2'), false, 'a work failure is never a failover');
  assert.equal(validFailover({ ...ok, extra: 1 }, 'pass:2'), false);
});

test('coordinator watchdog: a fresh session heartbeat is live', () => {
  const w = coordinatorWatchdog({ heartbeats: [{ name: 'second', at: '2026-12-11T02:50Z', doing: 'routing' }], nowMs: T0 });
  assert.equal(w.live, true); assert.equal(w.cause, null); assert.equal(w.takeover, false);
});

test('coordinator watchdog: the zero-token status script alone is unknown and never authorizes takeover', () => {
  for (const tick of [{ name: 'duty_watch', at: '2026-12-11T03:00Z', writer: 'duty_watch', doing: 'status' },
    { name: 'second', at: '2026-12-11T03:00Z', doing: 'duty_watch: reviews, routing, blocker watch' }]) {
    const w = coordinatorWatchdog({ heartbeats: [tick], nowMs: T0 });
    assert.equal(w.live, false, JSON.stringify(tick));
    assert.equal(w.cause, 'unknown');
    assert.equal(w.takeover, false);
    assert.match(w.evidence, /status script/);
    assert.equal(w.statusScriptAt, '2026-12-11T03:00:00.000Z');
  }
  const stale = coordinatorWatchdog({ heartbeats: [{ name: 'second', at: '2026-12-10T20:00Z', doing: 'routing' }, { name: 'duty_watch', writer: 'duty_watch', at: '2026-12-11T03:00Z' }], nowMs: T0 });
  assert.equal(stale.cause, 'coordinator_stale');
  assert.match(stale.evidence, /420 min old, over the 45 min bound; the status script still ticks/);
});

test('coordinator watchdog: unknown evidence is unknown, never live, and is not a takeover', () => {
  for (const [label, args] of [
    ['missing heartbeat', { heartbeats: [], nowMs: T0 }],
    ['no clock', { heartbeats: [], nowMs: undefined }],
    ['unreadable directory', { heartbeats: null, nowMs: T0 }],
    ['unreadable file', { heartbeats: [{ name: 'second', unreadable: true }], nowMs: T0 }],
    ['bad time', { heartbeats: [{ name: 'second', at: 'yesterday' }], nowMs: T0 }],
    ['future time', { heartbeats: [{ name: 'second', at: '2026-12-11T05:00Z' }], nowMs: T0 }],
  ]) {
    const w = coordinatorWatchdog(args);
    assert.equal(w.live, false, label); assert.equal(w.cause, 'unknown', label); assert.equal(w.takeover, false, label);
  }
  assert.equal(parseHeartbeatAt('2026-02-30T00:00Z'), null);
  assert.equal(isStatusScriptTick({ name: 'second', doing: 'reviewing !12' }), false);
});

test('the cloud lane routes with the same runner only on a proved stale coordinator', () => {
  let ran = 0;
  const run = (o) => { ran++; return { status: 'handed-to-cloud', task: o.task }; };
  assert.equal(routeIfCoordinatorDark({ live: true, cause: null, takeover: false }, { task: 't' }, run).status, 'coordinator-live');
  assert.equal(routeIfCoordinatorDark({ live: false, cause: 'unknown', takeover: false }, { task: 't' }, run).status, 'hand');
  assert.equal(ran, 0);
  const took = routeIfCoordinatorDark({ live: false, cause: 'coordinator_stale', takeover: true }, { task: 't' }, run);
  assert.equal(took.status, 'handed-to-cloud'); assert.equal(took.takenOverBy, 'cloud lane'); assert.equal(ran, 1);
});

test('watchdog CLI: exit 0 live, 4 proved stale, 5 unknown including a missing session; JSON on stdout', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hb-'));
  try {
    const cli = (extra) => spawnSync(process.execPath, [join(ROOT, 'scripts/mac/local-brain/coordinator-watchdog.mjs'), '--dir', dir, '--now-ms', String(T0), ...extra], { encoding: 'utf8' });
    let r = cli([]);
    assert.equal(r.status, 5, r.stderr); assert.equal(JSON.parse(r.stdout).takeover, false);
    writeFileSync(join(dir, 'duty_watch.json'), JSON.stringify({ at: '2026-12-11T03:00Z', writer: 'duty_watch', doing: 'status' }));
    r = cli([]);
    assert.equal(r.status, 5, r.stderr); assert.equal(JSON.parse(r.stdout).cause, 'unknown');
    writeFileSync(join(dir, 'second.json'), JSON.stringify({ at: '2026-12-10T20:00Z', doing: 'routing' }));
    r = cli([]);
    assert.equal(r.status, 4, r.stderr); assert.equal(JSON.parse(r.stdout).cause, 'coordinator_stale');
    writeFileSync(join(dir, 'second.json'), JSON.stringify({ at: '2026-12-11T02:55Z', doing: 'routing' }));
    r = cli([]);
    assert.equal(r.status, 0, r.stderr); assert.equal(JSON.parse(r.stdout).live, true);
    writeFileSync(join(dir, 'second.json'), '{not json');
    r = cli([]);
    assert.equal(r.status, 5, r.stderr); assert.equal(JSON.parse(r.stdout).cause, 'unknown');
    r = spawnSync(process.execPath, [join(ROOT, 'scripts/mac/local-brain/coordinator-watchdog.mjs'), '--dir', join(dir, 'missing'), '--now-ms', String(T0)], { encoding: 'utf8' });
    assert.equal(r.status, 5); assert.equal(JSON.parse(r.stdout).cause, 'unknown');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
