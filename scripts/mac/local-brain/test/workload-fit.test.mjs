// Bonsai DECISION workload fit (owner, 2026-11-23; #2581 carried decisions-only under the owner rule of
// #2605): the Bonsai decision runs only when the task FITS it: a known token estimate inside the decision
// budget, a tier the budget lists, quota for its calls, and a fit host. A decision that does not fit stops
// with a named hand before anything runs. It never routes implementation to a local model, never skips
// the decision, and never bypasses into Cloud coding.
import test from 'node:test';
import assert from 'node:assert/strict';
//
// Re-ported from #2617 onto the RESUMABLE route runner (selectTask/selectRoute, saved claims re-verified
// on restore). Design: the fit verdict is ADVISORY OUTPUT, recomputed on every call and never persisted in
// the claim, binding or any checkpoint. Every run goes through the managed fixture (route-runner-fixture.mjs):
// a real claim on a fixture forge, qualified admission observations and parent terminals.
import { runNext as runManaged, decisionFit, sizesFromCheckout, parseRemainingCalls, checkoutFit } from '../route-runner.mjs';
import { controlledRoute } from './route-runner-fixture.mjs';
import { readRouteClaim, refName } from '../../../work-queue.mjs';
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { estimateTokens, OUTPUT_ALLOWANCE_TOKENS, MAX_CONTEXT_TOKENS, budgetProblems } from '../../../lib/workload-estimate.mjs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRoutingTable } from '../../../lib/task-route.mjs';

const table = loadRoutingTable();
// Every call runs under the managed fixture; `lastForge` is the claim store of the most recent call, so a
// test can prove a refusal left no claim behind.
let lastForge = null;
function runNext(args) {
  const opts = controlledRoute(args);
  lastForge = opts.continuation.forge;
  return runManaged(opts);
}
const BUDGET = table.lanes['local-llm'].budget;
const H0 = 'a'.repeat(40), H1 = 'b'.repeat(40);

// Executors in the #2605 shape: Bonsai returns a decision-only receipt; Cloud implements pass 1.
function executors(calls) {
  return {
    'local-llm': (r) => { calls.push(['local-llm', r]); return { ok: true, head: r.head, model: 'bonsai', effort: 'max', source: { ...r.source }, plan: 'Implement the scoped fix, then validate.', changedFiles: [] }; },
    'cloud-build': (r) => { calls.push(['cloud-build', r]); return { ok: true, head: H1, provider: 'claude', model: 'sonnet', effort: r.pass.effort }; },
    'local-claude': (r) => { calls.push(['local-claude', r]); return { ok: true, head: r.head, model: 'opus', effort: 'max', findings: [] }; },
    'local-codex': (r) => { calls.push(['local-codex', r]); return { ok: true, head: r.head, effort: 'high', findingsAnswered: [], openFindings: [], proof: { command: 'fixture check', exitCode: 0, tests: 1, pass: 1, fail: 0, skipped: 0, changedFiles: ['scripts/mac/x.mjs'] } }; },
    'cloud-final': (r) => { calls.push(['cloud-final', r]); return { ok: true, head: r.head, provider: 'claude', model: 'opus', effort: 'max', deliveredRef: 'ref@' + r.head }; },
  };
}
const task = (over = {}) => ({ id: 'job:t', status: 'queued', priority: 1, scope: 'scripts/mac', dependencies: [], kind: 'gate-or-proof', privacy: 'public', body: 'x'.repeat(400), files: ['scripts/mac/x.mjs'], tests: [], ...over });
const SMALL = estimateTokens({ body: 'x'.repeat(400), files: [{ path: 'a', bytes: 4000 }], tests: [] });
const BIG = estimateTokens({ body: 'x'.repeat(400), files: [{ path: 'a', bytes: 400000 }], tests: [] });
const args = (over = {}) => ({ estimate: SMALL, tier: 'build', budget: BUDGET, quota: { remainingCalls: 10 }, hostVerdict: 'ok', ...over });

// The fit contract, as a list of [label, args, expectFits]. Run against decisionFit, and against a mutant.
const CONTRACT = [
  ['a small build task on a fit host with quota', args(), true],
  ['a mechanical task', args({ tier: 'mechanical' }), true],
  ['a judgment task (Bonsai decides every listed tier; Cloud still codes it at judgment)', args({ tier: 'judgment' }), true],
  ['too big for the budget', args({ estimate: BIG }), false],
  ['a tier the budget does not list', args({ tier: 'judgment', budget: { ...BUDGET, tiers: ['mechanical', 'build'] } }), false],
  ['an unknown tier', args({ tier: 'bargain' }), false],
  ['no tier', args({ tier: undefined }), false],
  ['quota 0', args({ quota: { remainingCalls: 0 } }), false],
  ['quota unknown', args({ quota: undefined }), false],
  ['quota malformed', args({ quota: { remainingCalls: '5' } }), false],
  ['an unknown size', args({ estimate: estimateTokens({ body: 'x', files: [{ path: 'a' }], tests: [] }) }), false],
  ['no file list stated', args({ estimate: estimateTokens({ body: 'x' }) }), false],
  ['no estimate at all', args({ estimate: undefined }), false],
  ['host pressure', args({ hostVerdict: 'pressure' }), false],
  ['host unknown', args({ hostVerdict: undefined }), false],
  ['no budget', args({ budget: undefined }), false],
  ['a malformed budget', args({ budget: { ...BUDGET, contextTokens: '8192' } }), false],
  ['a safety above 1', args({ budget: { ...BUDGET, safety: 2 } }), false],
];
function contractFailures(fit) {
  const out = [];
  for (const [label, a, want] of CONTRACT) {
    let v;
    try { v = fit(a); } catch (e) { out.push(`${label}: threw ${e.message}`); continue; }
    if (!v || v.fits !== want) out.push(`${label}: fits ${JSON.stringify(v?.fits)}, want ${want}`);
    else if (typeof v.why !== 'string' || !v.why.trim()) out.push(`${label}: no reason named`);
  }
  return out;
}

test('estimateTokens: chars/4 for the body, bytes/4 for files and tests, plus the fixed output allowance', () => {
  const e = estimateTokens({ body: 'x'.repeat(401), files: [{ path: 'a', bytes: 4000 }], tests: [{ path: 't', bytes: 9 }] });
  assert.deepEqual(e, { known: true, tokens: 101 + 1000 + 3 + OUTPUT_ALLOWANCE_TOKENS, parts: { body: 101, files: 1000, tests: 3, output: OUTPUT_ALLOWANCE_TOKENS } });
  assert.deepEqual(estimateTokens({ body: 'abc', files: [], tests: [] }), estimateTokens({ body: 'abc', files: [], tests: [] }), 'deterministic');
  assert.equal(estimateTokens({ body: 'abc', files: [], tests: [] }).known, true, 'an explicit [] names none');
});

test('estimateTokens: an unknown size or malformed input is { known: false }, never a small number', () => {
  for (const input of [undefined, null, [], 'text', {}, { body: 42 }, { body: 'x' }, { body: 'x', files: [] }, { body: 'x', tests: [] }, { body: 'x', files: null, tests: [] }, { body: 'x', files: 'a' }, { body: 'x', files: [{ path: 'a' }] },
    { body: 'x', files: [{ path: 'a', bytes: -1 }] }, { body: 'x', files: [{ path: 'a', bytes: 1.5 }] }, { body: 'x', files: [{ path: '', bytes: 1 }] },
    { body: 'x', files: [{ bytes: 1 }] }, { body: 'x', files: [null] }, { body: 'x', tests: [{ path: 't', bytes: NaN }] }]) {
    const e = estimateTokens(input);
    assert.equal(e.known, false, JSON.stringify(input));
    assert.equal(e.tokens, undefined, 'no token figure when the size is unknown');
  }
});

test('decisionFit holds the whole contract: fits -> Bonsai decides; too big, unlisted tier, no quota, unknown size, host pressure, no budget -> no fit, each with a reason', () => {
  assert.deepEqual(contractFailures(decisionFit), []);
  assert.match(decisionFit(args({ estimate: BIG })).why, /over the Bonsai decision budget/);
  assert.match(decisionFit(args({ tier: 'bargain' })).why, /tier bargain/);
  assert.match(decisionFit(args({ quota: { remainingCalls: 0 } })).why, /quota/);
  assert.match(decisionFit(args({ hostVerdict: 'pressure' })).why, /host/);
});

test('a mutant that counts an unknown size as a fit is caught by the contract', () => {
  const mutant = (a) => (a.estimate && a.estimate.known === false ? { fits: true, why: 'mutant: unknown counted as fit' } : decisionFit(a));
  const found = contractFailures(mutant);
  assert.ok(found.some((f) => f.startsWith('an unknown size')), `the contract must refuse the mutant, got ${JSON.stringify(found)}`);
});

const run = (t, fit, extra = {}) => runNext({ tasks: [t], scope: 'scripts', table, repo: 'org/repo', head: H0, executors: executors(extra.calls ?? []), fit, ...extra.opts });
const fitFor = (over = {}) => ({ tier }) => decisionFit(args({ ...over, tier }));

test('fits (advisory): Bonsai decides (no edits), Cloud implements pass 1, and the records carry the estimate, the reason and authority false', () => {
  const calls = [];
  const r = run(task(), fitFor(), { calls });
  assert.equal(r.status, 'handed-to-cloud');
  assert.deepEqual(calls.map(([l]) => l), ['local-llm', 'cloud-build', 'local-claude', 'local-codex', 'cloud-final']);
  assert.equal(r.route.passes[0].lane, 'cloud-build', 'pass 1 is Cloud implementation whatever the fit says');
  assert.equal(r.fit.fits, true);
  assert.equal(r.fit.estimate.tokens, SMALL.tokens);
  assert.match(r.fit.why, /fits/);
  assert.equal(r.fit.authority, false, 'the reported verdict is advisory');
  // Resumable route: the verdict is advisory output, never part of the saved, re-verified evidence.
  const rec = r.job.checkpoints.find((c) => c.type === 'decision').details;
  assert.deepEqual(rec.changedFiles, []);
  assert.equal(Object.hasOwn(rec, 'fit'), false, 'the decision checkpoint is the bare Bonsai receipt');
  assert.doesNotMatch(JSON.stringify(lastForge.commits.get(lastForge.refs.get(refName('job:t'))).message), /"fit"|authorityWhy/, 'no fit in the saved claim');
});

// The owner rule: a non-fit is a hand. Never a local implementation, never a skipped decision, never a
// Cloud bypass. Removing the runner's fit hand lets these tasks run, so this test fails without the fix.
test('does not fit (too big, quota 0, unknown size, host pressure, unlisted tier): stops with a named hand and nothing runs, public or private', () => {
  for (const [label, over, kind] of [
    ['too big', { estimate: BIG }], ['quota 0', { quota: { remainingCalls: 0 } }],
    ['unknown size', { estimate: { known: false, why: 'a named file has no known size' } }], ['host pressure', { hostVerdict: 'pressure' }],
    ['unlisted tier', { budget: { ...BUDGET, tiers: ['mechanical'] } }, 'gate-or-proof'],
  ]) {
    for (const privacy of ['public', 'private']) {
      const calls = [];
      const r = run(task({ privacy, ...(kind ? { kind } : {}) }), fitFor(over), { calls });
      assert.equal(r.status, 'hand', `${label}/${privacy}`);
      assert.equal(calls.length, 0, `${label}/${privacy}: no decision, no local coding, no Cloud coding`);
      assert.equal(lastForge.refs.size, 0, `${label}/${privacy}: no claim was written`);
      assert.equal(r.fit.fits, false, label);
      if (privacy === 'public') assert.match(r.why, /^decision does not fit Bonsai budget: /, label);
    }
  }
});

test('a fit verdict that is malformed, inherited, or from a fit function that throws, is not a fit', () => {
  for (const fit of [{}, { fits: 'yes' }, { local: true }, null, () => null, () => ({ fits: 1 }), () => { throw new Error('boom'); }, Object.create({ fits: true, why: 'from the prototype' })]) {
    const calls = [];
    const r = run(task(), fit, { calls });
    assert.equal(r.status, 'hand', String(fit));
    assert.match(r.why, /^decision does not fit Bonsai budget/);
    assert.equal(calls.length, 0);
  }
});

test('the runner refuses a fit it cannot stand behind: Bonsai unavailable overrides a fits:true verdict', () => {
  const calls = [];
  const off = run(task(), { fits: true, why: 'trust me' }, { calls, opts: { localLlmAvailable: false } });
  assert.equal(off.status, 'hand');
  assert.equal(off.fit.fits, false, 'the record agrees with whether the decision could run');
  assert.equal(calls.length, 0);
});

test('no fit input: the gates of #2605 still admit (Bonsai decides, Cloud codes pass 1), and the fit is RECORDED as unknown, never skipped as passed', () => {
  const calls = [];
  const r = run(task(), undefined, { calls });
  assert.equal(r.status, 'handed-to-cloud');
  assert.deepEqual(calls.slice(0, 2).map(([l]) => l), ['local-llm', 'cloud-build']);
  assert.equal(r.fit.fits, null, 'an omitted fit is unknown, not true');
  assert.equal(r.fit.measured, false);
  assert.equal(r.fit.authority, false);
  assert.match(r.fit.why, /unknown \(unmeasured\), not passed/);
  assert.match(r.fit.authorityWhy, /no fit verdict was supplied/);
  assert.equal(Object.hasOwn(r.job.checkpoints.find((c) => c.type === 'decision').details, 'fit'), false, 'the unknown fit is reported, not persisted');
  const bad = runNext({ tasks: [task()], scope: 'scripts', table, repo: 'org/repo', head: 'short', executors: executors([]) });
  assert.equal(bad.status, 'hand');
  assert.equal(bad.fit.fits, null, 'a hand with no fit input also names the fit as unknown');
});

// Review of #2617: the fit is a planning estimate, not admission evidence. A positive verdict is ADVISORY:
// recorded with authority: false and the unbound/unmeasured reason, and it admits nothing the same run
// without a fit would not admit. A refusal still stops (the test above).
test('a positive fit verdict is advisory: authority false with the unmeasured/unbound reason, and it admits nothing a fit-less run would not', () => {
  const callsFit = [], callsNone = [];
  const withFit = run(task(), fitFor(), { calls: callsFit });
  const without = run(task(), undefined, { calls: callsNone });
  assert.equal(withFit.fit.fits, true);
  assert.equal(withFit.fit.authority, false, 'a positive verdict never carries authority');
  assert.match(withFit.fit.authorityWhy, /advisory only: a positive verdict does not admit the decision/);
  assert.match(withFit.fit.authorityWhy, /decision budget is unmeasured/);
  assert.match(withFit.fit.authorityWhy, /no fit producer is bound to the complete request/);
  // JobState stamps wall-clock timestamps on checkpoints; everything else must be identical.
  const evidence = (r) => r.job.checkpoints.map(({ timestamp, ...rest }) => rest);
  assert.deepEqual(evidence(withFit), evidence(without), 'a positive verdict changes no saved evidence');
  assert.deepEqual(callsFit.map(([l]) => l), callsNone.map(([l]) => l), 'same lanes run with or without the positive verdict');
  assert.equal(withFit.status, without.status);
  // Where the fit-less gates refuse, a positive verdict cannot open them: no cloud-build, a private task, Bonsai off.
  for (const [label, t, opts, ex] of [
    ['private task', task({ privacy: 'private' }), {}, undefined],
    ['no cloud-build executor', task(), {}, (calls) => { const e = executors(calls); delete e['cloud-build']; return e; }],
    ['no decision executor', task(), {}, (calls) => { const e = executors(calls); delete e['local-llm']; return e; }],
  ]) {
    const calls = [];
    const r = runNext({ tasks: [t], scope: 'scripts', table, repo: 'org/repo', head: H0, executors: ex ? ex(calls) : executors(calls), fit: { fits: true, why: 'trust me', estimate: SMALL }, ...opts });
    assert.equal(lastForge.refs.size, 0, `${label}: no claim`);
    assert.equal(r.status, 'hand', label);
    assert.equal(r.fit.authority, false, label);
    assert.equal(calls.filter(([l]) => l !== 'local-llm').length, 0, `${label}: no coding on a positive verdict`);
  }
});

test('a caller-supplied { fits: true } with no estimate is never admission, and even a measured budget does not bind authority', () => {
  const r = run(task(), { fits: true, why: 'trust me' });
  assert.equal(r.fit.authority, false);
  assert.equal(r.fit.estimate, null);
  assert.match(r.fit.authorityWhy, /the positive verdict carries no estimate/);
  const measured = { ...table, lanes: { ...table.lanes, 'local-llm': { ...table.lanes['local-llm'], budget: { ...BUDGET, measured: true, measurement: 'artifacts/bonsai-window/fixture.json' } } } };
  const m = runNext({ tasks: [task()], scope: 'scripts', table: measured, repo: 'org/repo', head: H0, executors: executors([]), fit: fitFor() });
  assert.equal(m.fit.fits, true);
  assert.equal(m.fit.authority, false, 'a measured window alone does not bind the request, source, quota and resource producers');
  assert.doesNotMatch(m.fit.authorityWhy, /decision budget is unmeasured/, 'a cited measurement drops the unmeasured-budget gap');
  assert.match(m.fit.authorityWhy, /cites measurement/);
  assert.match(m.fit.authorityWhy, /no fit producer is bound/);
});

test('a supplied fit verdict is read once as plain data: a changing accessor or proxy cannot pass validation and then slip past the veto (no job, no decision, no coding)', () => {
  // A getter that answers true on the first read (validation) and null afterwards (the recorded row).
  const flipping = () => { let n = 0; return Object.defineProperty({ why: 'trust me', estimate: SMALL }, 'fits', { enumerable: true, get: () => (n++ === 0 ? true : null) }); };
  // A proxy whose descriptor trap answers differently on each call.
  const proxied = () => { let n = 0; return new Proxy({ fits: true, why: 'trust me', estimate: SMALL }, { get: (t, k) => (k === 'fits' ? (n++ === 0 ? true : null) : t[k]) }); };
  for (const [label, make] of [['accessor on fits', flipping], ['proxy that changes fits', proxied], ['accessor from a fit function', () => () => flipping()]]) {
    const calls = [];
    const r = runNext({ tasks: [task()], scope: 'scripts', table, repo: 'org/repo', head: H0, executors: executors(calls), fit: make() });
    assert.equal(r.status, 'hand', `${label}: refused`);
    assert.match(r.why, /decision does not fit Bonsai budget/, label);
    assert.notEqual(r.fit.fits, true, `${label}: never recorded as a fit`);
    assert.equal(r.fit.authority, false, label);
    assert.equal(calls.length, 0, `${label}: no decision and no coding ran`);
    assert.equal(r.job, undefined, `${label}: no job was created`);
    assert.equal(lastForge.refs.size, 0, `${label}: no claim was written`);
  }
  // A supplied verdict that is anything but a boolean fits is refused, never read as "omitted, unknown".
  for (const bad of [{ fits: null }, { fits: 'true' }, { fits: 1 }]) {
    const calls = [];
    const r = runNext({ tasks: [task()], scope: 'scripts', table, repo: 'org/repo', head: H0, executors: executors(calls), fit: bad });
    assert.equal(r.status, 'hand', JSON.stringify(bad));
    assert.equal(calls.length, 0, JSON.stringify(bad));
  }
});

test('the CLI inputs: sizes come from the checkout, and a missing, unsafe or non-file path has no size; quota parses or is unknown', () => {
  const root = mkdtempSync(join(tmpdir(), 'fit-'));
  mkdirSync(join(root, 'scripts'));
  writeFileSync(join(root, 'scripts', 'a.mjs'), 'x'.repeat(123));
  assert.deepEqual(sizesFromCheckout(root, ['scripts/a.mjs']), [{ path: 'scripts/a.mjs', bytes: 123 }]);
  symlinkSync(join(root, 'scripts', 'a.mjs'), join(root, 'scripts', 'link.mjs'));
  symlinkSync(join(root, 'scripts'), join(root, 'dirlink'));
  for (const p of ['scripts/missing.mjs', 'scripts', '../../../../../../etc/hostname', '/etc/hostname', 'scripts/../scripts/a.mjs', 'scripts/link.mjs', 'dirlink/a.mjs', '', 42]) {
    const [row] = sizesFromCheckout(root, [p]);
    assert.equal(row.bytes, undefined, `path ${JSON.stringify(p)} must have no size`);
  }
  assert.equal(sizesFromCheckout(root, undefined), undefined);
  assert.equal(estimateTokens({ body: 'x', files: sizesFromCheckout(root, 'scripts/a.mjs') }).known, false, 'a non-list of files is unknown');
  assert.equal(estimateTokens({ body: 'x', files: sizesFromCheckout(root, ['scripts/missing.mjs']), tests: [] }).known, false);
  assert.equal(parseRemainingCalls('5'), 5);
  assert.equal(parseRemainingCalls('0'), 0);
  for (const raw of [undefined, '', '-1', '1.5', 'many', '5x']) assert.equal(parseRemainingCalls(raw), undefined, `quota ${JSON.stringify(raw)} is unknown`);
});

test('the CLI fit end to end (checkoutFit): only stated, sized files avoid the refusal (advisory, never admission); anything else is a hand with nothing run', () => {
  const root = mkdtempSync(join(tmpdir(), 'fit-'));
  mkdirSync(join(root, 'scripts'));
  writeFileSync(join(root, 'scripts', 'small.mjs'), 'x'.repeat(2000));
  writeFileSync(join(root, 'scripts', 'huge.mjs'), 'x'.repeat(400000));
  const fit = checkoutFit({ root, table, remainingCalls: 5, hostVerdict: 'ok' });
  const go = (over) => { const calls = []; const r = runNext({ tasks: [task(over)], scope: 'scripts', table, repo: 'org/repo', head: H0, executors: executors(calls), fit }); return { r, calls }; };
  const small = go({ files: ['scripts/small.mjs'] });
  assert.equal(small.r.fit.fits, true, small.r.fit.why);
  assert.deepEqual(small.calls.slice(0, 2).map(([l]) => l), ['local-llm', 'cloud-build']);
  const judged = go({ kind: 'architecture', files: ['scripts/small.mjs'] });
  assert.equal(judged.r.fit.fits, true, 'a judgment kind is decided by Bonsai and coded by Cloud at judgment');
  assert.equal(judged.calls[1][0], 'cloud-build');
  assert.equal(judged.calls[1][1].pass.tier, 'judgment');
  const fileless = go({ files: [] });
  assert.equal(fileless.r.fit.fits, true, 'an explicit [] is a stated, empty list');
  for (const [label, over] of [['no files field', { files: undefined }], ['no tests field', { tests: undefined }], ['no body', { body: undefined }], ['a missing file', { files: ['scripts/nope.mjs'] }],
    ['the object shape', { files: [{ path: 'scripts/small.mjs', bytes: 10 }] }], ['a huge file', { files: ['scripts/huge.mjs'] }]]) {
    const { r, calls } = go(over);
    assert.equal(r.status, 'hand', label);
    assert.equal(r.fit.fits, false, label);
    assert.match(r.why, /^decision does not fit Bonsai budget/, label);
    assert.equal(calls.length, 0, `${label}: a decision that does not fit runs nothing`);
  }
  const noQuota = runNext({ tasks: [task({ files: ['scripts/small.mjs'] })], scope: 'scripts', table, repo: 'org/repo', head: H0, executors: executors([]), fit: checkoutFit({ root, table, remainingCalls: undefined, hostVerdict: 'ok' }) });
  assert.match(noQuota.fit.why, /quota unknown/);
});

test('every result carries the verdict, the bad-head hand included', () => {
  const r = runNext({ tasks: [task()], scope: 'scripts', table, repo: 'org/repo', head: 'short', executors: executors([]), fit: fitFor() });
  assert.equal(r.status, 'hand');
  assert.match(r.why, /no full starting head/);
  assert.equal(r.fit.fits, true);
});

// ── Restore (the resumable route) ────────────────────────────────────────────────────────────────
// Design: the verdict is advisory output recomputed on every call, never part of the saved claim. So a
// restore compares ONLY the saved evidence (binding, checkpoints, attempt); the LIVE verdict then acts only
// on a decision that has not completed. These cases hold that both ways: same verdict and different verdict.
const resume = (opts, tip, fit) => ({ ...opts, fit, continuation: { ...opts.continuation, taskId: 'job:t', expectedClaimSha: tip.claimSha } });
const readOwned = (opts) => readRouteClaim({ ...opts.continuation, taskId: 'job:t', expectedClaimSha: opts.continuation.forge.refs.get(refName('job:t')) });
const FITS = { fits: true, why: 'fits: fixture', estimate: SMALL };
const NOFIT = { fits: false, why: 'about 102548 tokens is over the Bonsai decision budget of 4915 (8192 x 0.6)', estimate: BIG };
// Save a route held at `unit` (the first non-planning admission for it is refused once), under `fit`.
function heldAt(unit, calls, fit) {
  let defer = true;
  const opts = controlledRoute({ tasks: [task()], scope: 'scripts', table, repo: 'org/repo', head: H0, executors: executors(calls), fit },
    { beforeUnit: (request, observed) => defer && !request.planning && request.unit === unit ? { ...observed, state: 'unknown', executorRef: null } : observed });
  const first = runManaged(opts);
  assert.equal(first.pending, true, `held at ${unit}`);
  defer = false;
  return { opts, first };
}

test('restore before the decision completed: the same positive verdict resumes; a different, negative live verdict refuses before any write or executor', () => {
  // Same verdict.
  {
    const calls = [];
    const { opts, first } = heldAt('decision', calls, FITS);
    assert.equal(readOwned(opts).route.job.status, 'PENDING');
    assert.doesNotMatch(JSON.stringify(readOwned(opts).route), /"fit"|authorityWhy/, 'the saved claim holds no verdict');
    const done = runManaged(resume(opts, first, FITS));
    assert.equal(done.status, 'handed-to-cloud');
    assert.equal(done.fit.fits, true);
    assert.deepEqual(calls.map(([l]) => l), ['local-llm', 'cloud-build', 'local-claude', 'local-codex', 'cloud-final']);
  }
  // Different verdict: saved under a fit, restored under a refusal (and the malformed / throwing forms).
  for (const live of [NOFIT, { fits: 'yes' }, () => { throw new Error('boom'); }, () => NOFIT]) {
    const calls = [];
    const { opts, first } = heldAt('decision', calls, FITS);
    const before = readOwned(opts);
    const held = runManaged(resume(opts, first, live));
    assert.equal(held.status, 'hand');
    assert.match(held.why, /^pass 1 decision on local-llm does not fit Bonsai budget: /);
    assert.equal(held.fit.fits, false);
    assert.equal(calls.length, 0, 'no decision executor ran on the refused restore');
    assert.deepEqual(readOwned(opts), before, 'the refusal wrote nothing: the claim is exactly as saved');
    // Control: the SAME saved claim resumes under a positive verdict, so the refusal was the live verdict's
    // and not a rejection of the saved evidence.
    const done = runManaged(resume(opts, first, FITS));
    assert.equal(done.status, 'handed-to-cloud');
    assert.equal(calls[0][0], 'local-llm');
  }
  // Saved under a refusal is impossible (a fresh refusal writes no claim); saved with NO fit and restored
  // under a refusal also refuses: an omitted verdict at save time never pre-approves the decision.
  const calls = [];
  const { opts, first } = heldAt('decision', calls, undefined);
  const held = runManaged(resume(opts, first, NOFIT));
  assert.equal(held.status, 'hand');
  assert.match(held.why, /does not fit Bonsai budget/);
  assert.equal(calls.length, 0);
});

test('restore after the decision completed: same or different live verdict, the saved prefix is accepted as the same evidence and later units resume', () => {
  for (const live of [FITS, NOFIT, undefined]) {
    const calls = [];
    const { opts, first } = heldAt('pass:1', calls, FITS);
    const prefix = readOwned(opts).route.job.checkpoints;
    assert.deepEqual(prefix.map((c) => c.type), ['decision']);
    assert.equal(Object.hasOwn(prefix[0].details, 'fit'), false, 'the decision checkpoint is the bare receipt, re-verified by checkDecisionReceipt');
    const done = runManaged(resume(opts, first, live));
    assert.equal(done.status, 'handed-to-cloud', `live verdict ${JSON.stringify(live?.fits)}: a completed decision is not re-judged`);
    assert.deepEqual(done.job.checkpoints.slice(0, prefix.length), prefix, 'the saved prefix is kept exactly');
    assert.deepEqual(calls.map(([l]) => l), ['local-llm', 'cloud-build', 'local-claude', 'local-codex', 'cloud-final'], 'the decision ran once, before the save');
    assert.equal(done.fit.fits, live === undefined ? null : live.fits, 'the result reports the LIVE verdict, not a saved one');
  }
});

// Same-in, same-out only. The no-clock / no-randomness claim is held by review 5a (trapped clock + planted mutants).
test('the same inputs give the same fit record', () => {
  const a = run(task(), fitFor());
  const b = run(task(), fitFor());
  assert.deepEqual(a.fit, b.fit);
  assert.deepEqual(decisionFit(args()), decisionFit(args()));
});

// ── Landing-lane review of #2655 (head 4c8690a4) ────────────────────────────────────────────────────
// Each test below was run against that head first and failed for its stated reason.

test('review 1: an absurd or hand-flipped budget is refused at run time, not read as a fit or a measurement', () => {
  const huge = estimateTokens({ body: 'x', files: [{ path: 'a', bytes: 400 * 1024 * 1024 }], tests: [] });
  for (const budget of [{ ...BUDGET, contextTokens: Number.MAX_SAFE_INTEGER }, { ...BUDGET, contextTokens: MAX_CONTEXT_TOKENS + 1 }]) {
    const v = decisionFit(args({ estimate: huge, budget }));
    assert.equal(v.fits, false, `contextTokens ${budget.contextTokens}`);
    assert.match(v.why, /decision budget unusable: contextTokens/);
  }
  assert.equal(decisionFit(args({ budget: { ...BUDGET, contextTokens: MAX_CONTEXT_TOKENS } })).fits, true, 'control: the ceiling itself is allowed');
  // measured: true is a claim that needs a cited measurement, not a flag.
  for (const measurement of [undefined, '', '/abs/path.json', '../x.json', 'a//b.json', 'a\\b.json', 42]) {
    const budget = { ...BUDGET, measured: true, ...(measurement === undefined ? {} : { measurement }) };
    assert.ok(budgetProblems(budget).some((p) => /measurement/.test(p)), `measured true with measurement ${JSON.stringify(measurement)} must be a problem`);
    const r = run(task(), fitFor({ budget }), {});
    assert.equal(r.status, 'hand', `measurement ${JSON.stringify(measurement)}`);
    assert.match(r.fit.why, /measurement/);
  }
  assert.deepEqual(budgetProblems({ ...BUDGET, measured: true, measurement: 'artifacts/bonsai-window/run.json' }), [], 'control: a cited relative path is well-formed');
});

test('review 2: a fit check that throws an unprintable value is a hand that says it threw, never an exception out of runNext', () => {
  const nasty = [
    () => { throw Object.create(null); },
    () => { throw Object.defineProperty(new Error('x'), 'message', { get() { throw new Error('getter'); } }); },
    () => { throw { get message() { throw new Error('getter'); }, toString() { throw new Error('toString'); } }; },
    () => { throw Symbol('s'); },
  ];
  for (const fit of nasty) {
    const calls = [];
    let r;
    assert.doesNotThrow(() => { r = run(task(), fit, { calls }); });
    assert.equal(r.status, 'hand');
    assert.match(r.why, /^decision does not fit Bonsai budget: fit check threw/);
    assert.equal(calls.length, 0);
    assert.equal(lastForge.refs.size, 0);
  }
});

const RUNNER = fileURLToPath(new URL('../route-runner.mjs', import.meta.url));
test('review 3: the CLI refuses a blank or missing --root value instead of reading the working directory', () => {
  const common = ['--tasks', 'no-such.json', '--scope', 'scripts', '--repo', 'org/repo', '--head', H0, '--config', 'no-such.json'];
  for (const tail of [['--root', ''], ['--root'], ['--root', '   '], ['--root', '--remaining-calls']]) {
    const r = spawnSync(process.execPath, [RUNNER, ...common, ...tail], { encoding: 'utf8' });
    assert.equal(r.status, 2, `${JSON.stringify(tail)}: exit ${r.status}, stderr ${r.stderr}`);
    assert.match(r.stderr, /--root needs a checkout path/);
  }
  // Control: a real --root gets past the root check (and then fails on the missing task file, not on --root).
  const ok = spawnSync(process.execPath, [RUNNER, ...common, '--root', '.', '--remaining-calls', '5'], { encoding: 'utf8' });
  assert.doesNotMatch(ok.stderr, /--root needs a checkout path|--root is only read by the decision fit/);
});

test('review 4: the task text is counted in UTF-8 bytes like files, so non-ASCII text is not undercounted; the verdict says the estimate is no upper bound', () => {
  const cjk = '中'.repeat(10000);
  const e = estimateTokens({ body: cjk, files: [], tests: [] });
  assert.equal(e.parts.body, 7500, '10,000 CJK characters are 30,000 UTF-8 bytes, 7,500 at bytes/4');
  const v = decisionFit(args({ estimate: e }));
  assert.equal(v.fits, false, 'this text no longer fits under the 4915-token ceiling');
  assert.equal(estimateTokens({ body: 'x'.repeat(401), files: [], tests: [] }).parts.body, 101, 'ASCII is unchanged');
  const r = run(task(), fitFor());
  assert.match(r.fit.authorityWhy, /not an upper bound/);
  assert.match(r.fit.authorityWhy, /tokenizer is unmeasured/);
});

test('review 5a: the verdict reads no clock and no randomness: every pure fit function runs with the clock and RNG trapped, and a planted clock read is caught', () => {
  const trapped = (fn) => {
    const saved = { now: Date.now, random: Math.random, perf: globalThis.performance, D: globalThis.Date };
    const boom = () => { throw new Error('clock or randomness read'); };
    Date.now = boom; Math.random = boom;
    Object.defineProperty(globalThis, 'performance', { value: { now: boom }, configurable: true, writable: true });
    globalThis.Date = new Proxy(saved.D, { construct: boom, apply: boom });
    try { return fn(); } finally {
      Date.now = saved.now; Math.random = saved.random; globalThis.Date = saved.D;
      Object.defineProperty(globalThis, 'performance', { value: saved.perf, configurable: true, writable: true });
    }
  };
  const a = trapped(() => decisionFit(args()));
  const b = trapped(() => decisionFit(args({ estimate: BIG })));
  assert.equal(a.fits, true); assert.equal(b.fits, false);
  assert.deepEqual(trapped(() => estimateTokens({ body: 'abc', files: [{ path: 'a', bytes: 9 }], tests: [] })), estimateTokens({ body: 'abc', files: [{ path: 'a', bytes: 9 }], tests: [] }));
  // The fresh refusal path (verdict, authority record, hand) runs no clock either: it stops before JobState.
  const refused = trapped(() => runManaged(controlledRoute({ tasks: [task()], scope: 'scripts', table, repo: 'org/repo', head: H0, executors: executors([]), fit: { fits: false, why: 'too big' } })));
  assert.equal(refused.status, 'hand');
  // The planted defect: a fit that reads the clock is caught by the trap, so the trap can fail.
  const mutant = (x) => ({ ...decisionFit(x), checkedAt: Date.now() });
  assert.throws(() => trapped(() => mutant(args())), /clock or randomness read/);
  const mutantRandom = (x) => (Math.random() < 2 ? decisionFit(x) : null);
  assert.throws(() => trapped(() => mutantRandom(args())), /clock or randomness read/);
});

test('review 5b: an accessor on estimate or why beside a plain-data fits:true is refused (the case the accessor check exists for)', () => {
  const withGetter = (key) => {
    const v = { fits: true };
    if (key !== 'estimate') v.estimate = SMALL;
    if (key !== 'why') v.why = 'trust me';
    return Object.defineProperty(v, key, { enumerable: true, get: () => (key === 'estimate' ? SMALL : 'trust me') });
  };
  for (const key of ['estimate', 'why']) {
    for (const fit of [withGetter(key), () => withGetter(key)]) {
      const calls = [];
      const r = run(task(), fit, { calls });
      assert.equal(r.status, 'hand', `${key}: refused`);
      assert.match(r.why, /accessor field/, key);
      assert.equal(calls.length, 0);
      assert.equal(lastForge.refs.size, 0);
    }
  }
});

// Landing hazard (review item 6 of #2655): the brain's private caller is not in this tree, so a CLI
// that ALWAYS built a fit would refuse every Bonsai decision for a caller that predates the flag.
// The CLI fit is therefore opt-in by --remaining-calls. Absent: no verdict is supplied, the result
// records the fit as unknown (never as passed) and the run is admitted exactly as on mainline.
// Present but unreadable: a supplied verdict with unknown quota, which refuses.
test('review 6: the CLI evaluates the fit only when --remaining-calls is given; without it the fit is recorded unknown and nothing new is refused', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fit-cli-'));
  writeFileSync(join(dir, 'tasks.json'), JSON.stringify([task({ files: [] })]));
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ 'local-llm': ['true'], 'cloud-build': ['true'] }));
  const cli = (...extra) => {
    const r = spawnSync(process.execPath, [RUNNER, '--tasks', join(dir, 'tasks.json'), '--scope', 'scripts', '--repo', 'org/repo', '--head', H0, '--config', join(dir, 'config.json'), ...extra], { encoding: 'utf8' });
    return { ...r, json: r.stdout ? JSON.parse(r.stdout) : null };
  };
  // (c) --root without --remaining-calls is a caller error: a root only matters to the fit.
  const rootOnly = cli('--root', dir);
  assert.equal(rootOnly.status, 2, `--root without the flag: exit ${rootOnly.status}`);
  assert.match(rootOnly.stderr, /--root is only read by the decision fit/);
  assert.equal(rootOnly.stdout, '', 'the runner was not reached');
  // (a) no flag at all: the runner is reached with the fit omitted.
  const legacy = cli();
  assert.equal(legacy.json.fit.fits, null, 'a caller without the flag supplies no verdict: unknown, not refused and not passed');
  assert.equal(legacy.json.fit.authority, false);
  assert.doesNotMatch(legacy.json.why ?? '', /does not fit Bonsai budget/);
  assert.match(legacy.stderr, /decision fit not evaluated: --remaining-calls was not given/);
  // Given, the fit IS evaluated: a boolean verdict with the checkout's estimate.
  // (d) control: the flag with a valid value still enforces, on the checkout under --root.
  const given = cli('--remaining-calls', '5', '--root', dir);
  assert.equal(typeof given.json.fit.fits, 'boolean');
  assert.equal(given.json.fit.estimate.known, true, 'the estimate was computed from the checkout');
  assert.doesNotMatch(given.stderr, /decision fit not evaluated/);
  writeFileSync(join(dir, 'huge.mjs'), 'x'.repeat(400000));
  writeFileSync(join(dir, 'tasks.json'), JSON.stringify([task({ files: ['huge.mjs'] })]));
  const tooBig = cli('--remaining-calls', '5', '--root', dir);
  assert.equal(tooBig.json.fit.fits, false);
  assert.match(tooBig.json.fit.why, /over the Bonsai decision budget/);
  assert.equal(tooBig.status, 3, 'with the flag, a task that does not fit ends as a hand (the hand text depends on this host; the in-process tests pin it)');
  // A task without its lists still refuses when the check was asked for.
  writeFileSync(join(dir, 'tasks.json'), JSON.stringify([task({ files: undefined })]));
  assert.match(cli('--remaining-calls', '5', '--root', dir).json.fit.why, /token estimate unknown/);
  writeFileSync(join(dir, 'tasks.json'), JSON.stringify([task({ files: [] })]));
  // Given but unreadable (blank, garbage, or the flag last): quota unknown, which is a refusal, never "omitted".
  // (b) asked for but unreadable: never falls back to the omitted path.
  for (const bad of [['--remaining-calls', ''], ['--remaining-calls', 'many'], ['--remaining-calls']]) {
    const r = cli('--root', dir, ...bad);
    assert.equal(r.json.fit.fits, false, JSON.stringify(bad));
    assert.match(r.json.fit.why, /quota unknown/, JSON.stringify(bad));
    assert.equal(r.status, 3);
  }
});
