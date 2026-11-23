// Bonsai DECISION workload fit (owner, 2026-11-23; #2581 carried decisions-only under the owner rule of
// #2605): the Bonsai decision runs only when the task FITS it: a known token estimate inside the decision
// budget, a tier the budget lists, quota for its calls, and a fit host. A decision that does not fit stops
// with a named hand before anything runs. It never routes implementation to a local model, never skips
// the decision, and never bypasses into Cloud coding.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runNext, decisionFit, sizesFromCheckout, parseRemainingCalls, checkoutFit } from '../route-runner.mjs';
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { estimateTokens, OUTPUT_ALLOWANCE_TOKENS } from '../../../lib/workload-estimate.mjs';
import { loadRoutingTable } from '../../../lib/task-route.mjs';

const table = loadRoutingTable();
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
const task = (over = {}) => ({ id: 't', status: 'queued', priority: 1, scope: 'scripts/mac', dependencies: [], kind: 'gate-or-proof', privacy: 'public', body: 'x'.repeat(400), files: ['scripts/mac/x.mjs'], tests: [], ...over });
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
  const rec = r.job.checkpoints.find((c) => c.type === 'decision').details;
  assert.equal(rec.fit.fits, true);
  assert.deepEqual(rec.changedFiles, []);
  assert.match(rec.fit.why, /fits/);
  assert.equal(rec.fit.authority, false, 'the recorded verdict is advisory');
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
  const rec = r.job.checkpoints.find((c) => c.type === 'decision').details;
  assert.equal(rec.fit.fits, null, 'the decision record says the fit was unknown');
  assert.equal(rec.fit.authority, false);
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
  assert.equal(withFit.job.checkpoints.find((c) => c.type === 'decision').details.fit.authority, false);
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
  const measured = { ...table, lanes: { ...table.lanes, 'local-llm': { ...table.lanes['local-llm'], budget: { ...BUDGET, measured: true } } } };
  const m = runNext({ tasks: [task()], scope: 'scripts', table: measured, repo: 'org/repo', head: H0, executors: executors([]), fit: fitFor() });
  assert.equal(m.fit.fits, true);
  assert.equal(m.fit.authority, false, 'a measured window alone does not bind the request, source, quota and resource producers');
  assert.doesNotMatch(m.fit.authorityWhy, /unmeasured/);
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
