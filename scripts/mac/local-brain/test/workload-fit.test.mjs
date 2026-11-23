// Bonsai workload fit (owner, 2026-11-23): pass 1 goes to the local model only when the task FITS it:
// a known token estimate inside the budget, a tier the local model takes, quota for its calls, and a
// fit host. Anything else is handed off (public) or stopped with a named hand (private).
import test from 'node:test';
import assert from 'node:assert/strict';
import { runNext, localFit, sizesFromCheckout, parseRemainingCalls, checkoutFit } from '../route-runner.mjs';
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { estimateTokens, OUTPUT_ALLOWANCE_TOKENS } from '../../../lib/workload-estimate.mjs';
import { loadRoutingTable } from '../../../lib/task-route.mjs';

const table = loadRoutingTable();
const BUDGET = table.lanes['local-llm'].budget;
const H0 = 'a'.repeat(40), H1 = 'b'.repeat(40), H2 = 'c'.repeat(40);
const PROOF = { command: 'node scripts/preflight.mjs', exitCode: 0, tests: 10, pass: 10, fail: 0, skipped: 0, changedFiles: ['scripts/mac/x.mjs'] };

function session(lane, calls) {
  return (r) => {
    calls.push([lane, r]);
    const b = { ok: true, head: r.pass.pass === 2 ? H2 : r.head, effort: r.pass.effort, ...(r.pass.model ? { model: r.pass.model } : {}) };
    if (r.pass.pass === 2) return { ...b, findings: [] };
    return { ...b, proof: { ...PROOF }, findingsAnswered: [], openFindings: [] };
  };
}
function executors(calls) {
  return {
    'local-llm': (r) => { calls.push(['local-llm', r]); return { ok: true, head: H1, effort: r.pass.effort }; },
    'local-claude': session('local-claude', calls),
    'local-codex': session('local-codex', calls),
    'cloud-build': (r) => { calls.push(['cloud-build', r]); return { ok: true, head: H1, provider: 'claude', model: r.pass.claudeModel, effort: r.pass.effort }; },
    'cloud-final': (r) => { calls.push(['cloud-final', r]); return { ok: true, head: r.head, provider: 'claude', model: r.pass.claudeModel, effort: r.pass.effort, deliveredRef: 'ref@' + r.head }; },
  };
}
const task = (over = {}) => ({ id: 't', status: 'queued', priority: 1, scope: 'scripts/mac', dependencies: [], kind: 'gate-or-proof', body: 'x'.repeat(400), files: ['scripts/mac/x.mjs'], tests: [], ...over });
const SMALL = estimateTokens({ body: 'x'.repeat(400), files: [{ path: 'a', bytes: 4000 }], tests: [] });
const BIG = estimateTokens({ body: 'x'.repeat(400), files: [{ path: 'a', bytes: 400000 }], tests: [] });
const args = (over = {}) => ({ estimate: SMALL, tier: 'build', budget: BUDGET, quota: { remainingCalls: 10 }, hostVerdict: 'ok', ...over });

// The fit contract, as a list of [label, args, expectLocal]. Run against localFit, and against a mutant.
const CONTRACT = [
  ['a small build task on a fit host with quota', args(), true],
  ['a mechanical task', args({ tier: 'mechanical' }), true],
  ['too big for the budget', args({ estimate: BIG }), false],
  ['a judgment tier', args({ tier: 'judgment' }), false],
  ['quota 0', args({ quota: { remainingCalls: 0 } }), false],
  ['quota unknown', args({ quota: undefined }), false],
  ['quota malformed', args({ quota: { remainingCalls: '5' } }), false],
  ['an unknown size', args({ estimate: estimateTokens({ body: 'x', files: [{ path: 'a' }], tests: [] }) }), false],
  ['no file list stated', args({ estimate: estimateTokens({ body: 'x' }) }), false],
  ['a judgment tier even when the budget lists it', args({ tier: 'judgment', budget: { ...BUDGET, tiers: ['mechanical', 'build', 'judgment'] } }), false],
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
    if (!v || v.local !== want) out.push(`${label}: local ${JSON.stringify(v?.local)}, want ${want}`);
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

test('localFit holds the whole contract: fits -> local; too big, judgment, no quota, unknown size, host pressure, no budget -> not local, each with a reason', () => {
  assert.deepEqual(contractFailures(localFit), []);
  assert.match(localFit(args({ estimate: BIG })).why, /over the local budget/);
  assert.match(localFit(args({ tier: 'judgment' })).why, /tier judgment/);
  assert.match(localFit(args({ quota: { remainingCalls: 0 } })).why, /quota/);
  assert.match(localFit(args({ hostVerdict: 'pressure' })).why, /host/);
});

test('a mutant that counts an unknown size as a fit is caught by the contract', () => {
  const mutant = (a) => (a.estimate && a.estimate.known === false ? { local: true, why: 'mutant: unknown counted as fit' } : localFit(a));
  const found = contractFailures(mutant);
  assert.ok(found.some((f) => f.startsWith('an unknown size')), `the contract must refuse the mutant, got ${JSON.stringify(found)}`);
});

const run = (t, fit, extra = {}) => runNext({ tasks: [t], scope: 'scripts', table, repo: 'org/repo', head: H0, executors: executors(extra.calls ?? []), fit, ...extra.opts });
const fitFor = (over = {}) => ({ task: t, tier }) => localFit(args({ ...over, tier }));

test('fits: pass 1 runs on the local LLM, and the record carries the estimate and the reason', () => {
  const calls = [];
  const r = run(task({ privacy: 'public' }), fitFor(), { calls });
  assert.equal(r.status, 'handed-to-cloud');
  assert.equal(calls[0][0], 'local-llm');
  assert.equal(r.fit.local, true);
  assert.equal(r.fit.estimate.tokens, SMALL.tokens);
  const p1 = r.job.checkpoints.find((c) => c.type === 'pass' && c.details.pass === 1).details;
  assert.equal(p1.fit.local, true);
  assert.match(p1.fit.why, /fits/);
});

test('too big: a public task goes to cloud-build at its own tier; a private task stops with a named hand and never leaves the Mac', () => {
  const calls = [];
  const pub = run(task({ privacy: 'public' }), fitFor({ estimate: BIG }), { calls });
  assert.equal(pub.status, 'handed-to-cloud');
  assert.equal(calls[0][0], 'cloud-build');
  assert.equal(calls[0][1].pass.tier, 'build');
  assert.ok(!calls.some(([l]) => l === 'local-llm'));
  assert.equal(pub.fit.local, false);
  assert.match(pub.fit.why, /over the local budget/);
  assert.equal(pub.job.checkpoints.find((c) => c.type === 'pass' && c.details.pass === 1).details.fit.estimate.tokens, BIG.tokens);
  const calls2 = [];
  const priv = run(task({ privacy: 'private' }), fitFor({ estimate: BIG }), { calls: calls2 });
  assert.equal(priv.status, 'hand');
  assert.match(priv.why, /^does not fit local budget: .*over the local budget/);
  assert.equal(priv.fit.local, false);
  assert.equal(calls2.length, 0, 'nothing runs, locally or in the cloud');
  const noPrivacy = run(task(), fitFor({ estimate: BIG }), { calls: [] });
  assert.match(noPrivacy.why, /^does not fit local budget/, 'a missing privacy value is private');
});

test('judgment tier: never local; a public judgment task goes to cloud-build at the judgment tier', () => {
  const calls = [];
  const r = run(task({ kind: 'architecture', privacy: 'public' }), fitFor(), { calls });
  assert.equal(r.status, 'handed-to-cloud');
  assert.equal(calls[0][0], 'cloud-build');
  assert.equal(calls[0][1].pass.tier, 'judgment');
  assert.match(r.fit.why, /tier judgment/);
});

test('quota 0, unknown size, or host pressure: not local', () => {
  for (const [label, over] of [['quota 0', { quota: { remainingCalls: 0 } }], ['unknown size', { estimate: { known: false, why: 'a named file has no known size' } }], ['host pressure', { hostVerdict: 'pressure' }]]) {
    const calls = [];
    const r = run(task({ privacy: 'public' }), fitFor(over), { calls });
    assert.equal(calls[0][0], 'cloud-build', label);
    assert.equal(r.fit.local, false, label);
    const priv = run(task({ privacy: 'private' }), fitFor(over), { calls: [] });
    assert.equal(priv.status, 'hand', label);
    assert.match(priv.why, /^does not fit local budget/, label);
  }
});

test('a fit verdict that is malformed, or a fit function that throws, is not a fit', () => {
  for (const fit of [{}, { local: 'yes' }, null, () => null, () => ({ local: 1 }), () => { throw new Error('boom'); }]) {
    const r = run(task({ privacy: 'private' }), fit, { calls: [] });
    assert.equal(r.status, 'hand', String(fit));
    assert.match(r.why, /^does not fit local budget/);
  }
});

test('no fit input: the runner behaves as before (pass 1 local when the local LLM is available)', () => {
  const calls = [];
  const r = run(task(), undefined, { calls });
  assert.equal(r.status, 'handed-to-cloud');
  assert.equal(calls[0][0], 'local-llm');
  assert.equal(r.fit, undefined);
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

test('the CLI fit end to end (checkoutFit): only stated, sized files can come out local; a judgment tier never does', () => {
  const root = mkdtempSync(join(tmpdir(), 'fit-'));
  mkdirSync(join(root, 'scripts'));
  writeFileSync(join(root, 'scripts', 'small.mjs'), 'x'.repeat(2000));
  writeFileSync(join(root, 'scripts', 'huge.mjs'), 'x'.repeat(400000));
  const fit = checkoutFit({ root, table, remainingCalls: 5, hostVerdict: 'ok' });
  const go = (over) => { const calls = []; const r = runNext({ tasks: [task({ privacy: 'private', ...over })], scope: 'scripts', table, repo: 'org/repo', head: H0, executors: executors(calls), fit }); return { r, calls }; };
  const small = go({ files: ['scripts/small.mjs'] });
  assert.equal(small.r.fit.local, true, small.r.fit.why);
  assert.equal(small.calls[0][0], 'local-llm');
  const fileless = go({ files: [] });
  assert.equal(fileless.r.fit.local, true, 'an explicit [] is a stated, empty list');
  for (const [label, over] of [['no files field', { files: undefined }], ['no tests field', { tests: undefined }], ['no body', { body: undefined }], ['a missing file', { files: ['scripts/nope.mjs'] }],
    ['the object shape', { files: [{ path: 'scripts/small.mjs', bytes: 10 }] }], ['a huge file', { files: ['scripts/huge.mjs'] }], ['a judgment kind', { kind: 'architecture', files: ['scripts/small.mjs'] }]]) {
    const { r, calls } = go(over);
    assert.equal(r.status, 'hand', label);
    assert.equal(r.fit.local, false, label);
    assert.match(r.why, /^does not fit local budget/, label);
    assert.equal(calls.length, 0, `${label}: a private task that does not fit runs nothing`);
  }
  const noQuota = runNext({ tasks: [task({ privacy: 'private', files: ['scripts/small.mjs'] })], scope: 'scripts', table, repo: 'org/repo', head: H0, executors: executors([]), fit: checkoutFit({ root, table, remainingCalls: undefined, hostVerdict: 'ok' }) });
  assert.match(noQuota.fit.why, /quota unknown/);
});

test('the runner refuses a local verdict it cannot stand behind: a judgment tier, an unavailable local LLM, an inherited local:true', () => {
  const calls = [];
  const judged = run(task({ kind: 'architecture', privacy: 'private' }), { local: true, why: 'trust me' }, { calls });
  assert.equal(judged.status, 'hand');
  assert.match(judged.why, /^does not fit local budget: tier judgment is never local/);
  assert.equal(calls.length, 0);
  const calls2 = [];
  const off = run(task({ privacy: 'public' }), fitFor(), { calls: calls2, opts: { localLlmAvailable: false } });
  assert.equal(calls2[0][0], 'cloud-build');
  assert.equal(off.fit.local, false, 'the record agrees with the lane pass 1 ran on');
  assert.equal(off.job.checkpoints.find((c) => c.type === 'pass' && c.details.pass === 1).details.fit.local, false);
  const inherited = run(task({ privacy: 'private' }), Object.create({ local: true, why: 'from the prototype' }), { calls: [] });
  assert.equal(inherited.status, 'hand');
  assert.match(inherited.why, /fit verdict malformed/);
});

test('every result carries the verdict, the bad-head hand included', () => {
  const r = runNext({ tasks: [task()], scope: 'scripts', table, repo: 'org/repo', head: 'short', executors: executors([]), fit: fitFor() });
  assert.equal(r.status, 'hand');
  assert.match(r.why, /no full starting head/);
  assert.equal(r.fit.local, true);
});
