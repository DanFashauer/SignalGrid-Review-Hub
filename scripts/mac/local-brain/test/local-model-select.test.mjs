// The Bonsai model selector and the escalation chain (owner direction: the brain picks the local model from the
// repository's task size, tier and the host's memory, and hands the rest up a chain: local-llm -> omniroute ->
// cloud-build). Pure and fail-closed: a number it cannot justify is never returned as a fit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { selectLocalModel, nextLane, catalogProblems, hostMemoryFrom } from '../../../lib/local-model-select.mjs';
import { estimateTokens, MAX_CONTEXT_TOKENS } from '../../../lib/workload-estimate.mjs';
import { decisionFit, checkoutFit } from '../route-runner.mjs';
import { resolveRoute, loadRoutingTable } from '../../../lib/task-route.mjs';

const GiB = 1024 ** 3;
const table = loadRoutingTable();
const est = (bytes) => estimateTokens({ body: 'x'.repeat(400), files: [{ path: 'a', bytes }], tests: [] });
const SMALL = est(4000);       // 100 + 1000 + 2048 = 3148 tokens
const MID = est(40000);        // 12148 tokens
const HUGE = est(4000000);     // far over any window
const HOST = { totalBytes: 32 * GiB, availableBytes: 24 * GiB, verdict: 'ok' };
const m = (id, contextTokens, residentBytes, measured = true, extra = {}) => ({ id, contextTokens, residentBytes, measured, ...(measured ? { measurement: 'docs/agent/task-routing.json' } : {}), ...extra });
const CATALOG = [m('big', 32768, 6 * GiB), m('small', 8192, 2 * GiB), m('mid', 16384, 4 * GiB)];
const sel = (over = {}) => selectLocalModel({ estimate: SMALL, tier: 'build', models: CATALOG, safety: 0.6, host: HOST, ...over });
const chain = ['local-llm', 'omniroute', 'cloud-build'];
const lanes = () => ({
  'local-llm': { leavesMac: false },
  omniroute: { enabled: false, leavesMac: true },
  'cloud-build': { leavesMac: true },
});

test('the smallest window that fits is picked; the others are listed with their reasons', () => {
  const r = sel();
  assert.equal(r.model, 'small');
  assert.deepEqual(r.candidates.map((c) => [c.id, c.fits]), [['big', true], ['small', true], ['mid', true]]);
  assert.equal(sel({ estimate: MID }).model, 'big', 'a task over the small windows moves up to the one that holds it');
  assert.equal(sel({ estimate: est(20000) }).model, 'mid');
});

test('ties on contextTokens break by id with a plain <, whatever the catalog order', () => {
  const a = [m('zeta', 8192, GiB), m('alpha', 8192, GiB)];
  assert.equal(sel({ models: a }).model, 'alpha');
  assert.equal(sel({ models: [...a].reverse() }).model, 'alpha');
});

test('too big for every entry: no model, every candidate named, no silent pick', () => {
  const r = sel({ estimate: HUGE });
  assert.equal(r.model, null);
  assert.equal(r.candidates.length, 3);
  assert.ok(r.candidates.every((c) => c.fits === false && /tokens/.test(c.why)));
  assert.match(r.why, /no catalog model fits/);
});

test('the safety share applies: tokens at the ceiling fit, one over does not', () => {
  const at = { known: true, tokens: Math.floor(8192 * 0.6) };
  assert.equal(sel({ estimate: at, models: [m('small', 8192, GiB)] }).model, 'small');
  assert.equal(sel({ estimate: { ...at, tokens: at.tokens + 1 }, models: [m('small', 8192, GiB)] }).model, null);
});

test('a host that is critical, pressured, unknown or unreadable holds no local model', () => {
  for (const verdict of ['critical', 'pressure', 'unknown', undefined, 'OK', null]) {
    const r = sel({ host: { ...HOST, verdict } });
    assert.equal(r.model, null, String(verdict));
    assert.ok(r.candidates.every((c) => !c.fits && /host/.test(c.why)));
  }
  for (const host of [undefined, null, {}, 'ok', { verdict: 'ok' }, { ...HOST, totalBytes: NaN }, { ...HOST, availableBytes: -1 }, { ...HOST, availableBytes: Infinity }, { ...HOST, availableBytes: 64 * GiB }]) {
    assert.equal(sel({ host }).model, null, JSON.stringify(host));
  }
});

test('memory headroom: a model must leave the host above the pressure threshold (20% of total), not just fit', () => {
  const host = { totalBytes: 10 * GiB, availableBytes: 5 * GiB, verdict: 'ok' }; // 5 GiB free - 2 GiB headroom = 3 GiB usable
  assert.equal(sel({ host, models: [m('a', 8192, 3 * GiB)] }).model, 'a');
  assert.equal(sel({ host, models: [m('a', 8192, 3 * GiB + 1)] }).model, null);
});

test('an unknown or malformed resident size never fits', () => {
  for (const residentBytes of [null, undefined, 0, -1, NaN, Infinity, '2147483648', 1.5, {}]) {
    const r = sel({ models: [m('a', 8192, residentBytes)] });
    assert.equal(r.model, null, String(residentBytes));
    assert.match(r.candidates[0].why, /resident/);
  }
});

test('malformed entries and catalogs fail closed, each with a reason', () => {
  const bad = [null, 7, [], {}, { id: '', contextTokens: 8192, residentBytes: GiB, measured: true, measurement: 'a/b' },
    m('a', '8192', GiB), m('a', 0, GiB), m('a', MAX_CONTEXT_TOKENS + 1, GiB), m('a', Number.MAX_SAFE_INTEGER, GiB), m('a', NaN, GiB),
    { id: 'a', contextTokens: 8192, residentBytes: GiB, measured: 'yes' }, { id: 'a', contextTokens: 8192, residentBytes: GiB, measured: true },
    { id: 'a', contextTokens: 8192, residentBytes: GiB, measured: true, measurement: '../etc/hostname' }];
  for (const entry of bad) {
    const r = sel({ models: [entry] });
    assert.equal(r.model, null, JSON.stringify(entry));
    assert.equal(r.candidates.length, 1);
    assert.ok(typeof r.candidates[0].why === 'string' && r.candidates[0].why.length > 0);
  }
  for (const models of [undefined, null, [], 'bonsai', {}]) {
    const r = sel({ models });
    assert.equal(r.model, null, JSON.stringify(models));
    assert.ok(r.why.length > 0);
  }
  const dup = sel({ models: [m('a', 8192, GiB), m('a', 16384, GiB)] });
  assert.equal(dup.model, null, 'a duplicate id makes the catalog ambiguous');
  assert.ok(dup.candidates.every((c) => !c.fits && /duplicate/.test(c.why)));
  const good = sel({ models: [m('ok', 8192, GiB), null] });
  assert.equal(good.model, 'ok', 'a malformed neighbour does not poison a sound entry');
});

test('unknown inputs fail closed: estimate, tier, safety', () => {
  for (const estimate of [undefined, null, { known: false, why: 'no size' }, { known: true, tokens: NaN }, { known: true, tokens: -1 }, { known: true, tokens: 1.5 }, { known: true }]) {
    assert.equal(sel({ estimate }).model, null, JSON.stringify(estimate));
  }
  for (const tier of [undefined, 'bargain', '', 7]) assert.equal(sel({ tier }).model, null, String(tier));
  for (const safety of [0, -1, 1.5, NaN, '0.6', null]) assert.equal(sel({ safety }).model, null, String(safety));
  assert.equal(sel({ safety: undefined }).model, 'small', 'an absent safety falls back to the default, as decisionFit does');
});

test('a per-entry tiers list narrows the tiers that entry may decide', () => {
  const r = sel({ tier: 'judgment', models: [m('a', 8192, GiB, true, { tiers: ['mechanical', 'build'] }), m('b', 16384, 2 * GiB, true, { tiers: ['judgment'] })] });
  assert.equal(r.model, 'b');
  assert.match(r.candidates[0].why, /tier/);
});

test('an unmeasured entry is advisory: it can be named, never authoritative', () => {
  const r = sel({ models: [m('placeholder', 8192, 2 * GiB, false)] });
  assert.equal(r.model, 'placeholder');
  assert.equal(r.measured, false);
  assert.equal(r.authority, false);
  assert.equal(sel().measured, true);
  assert.equal(sel().authority, false, 'even a measured pick is a planning figure here, as for the budget');
  const mixed = sel({ models: [m('guess', 8192, GiB, false), m('real', 16384, 2 * GiB, true)] });
  assert.equal(mixed.model, 'guess', 'smallest still wins, and it says it is advisory');
  assert.equal(mixed.measured, false);
});

test('the selector is pure: same input, same answer, and it does not mutate its input', () => {
  const models = JSON.parse(JSON.stringify(CATALOG));
  const a = sel({ models }), b = sel({ models });
  assert.deepEqual(a, b);
  assert.deepEqual(models, CATALOG);
});

test('hostMemoryFrom turns a host reading into bytes, or null when either figure is unreadable', () => {
  assert.deepEqual(hostMemoryFrom({ freePct: 25, memBytes: 16 * GiB }), { totalBytes: 16 * GiB, availableBytes: 4 * GiB });
  for (const r of [undefined, null, {}, { freePct: null, memBytes: GiB }, { freePct: 25, memBytes: null }, { freePct: 140, memBytes: GiB }, { freePct: -1, memBytes: GiB }, { freePct: NaN, memBytes: GiB }]) assert.equal(hostMemoryFrom(r), null);
});

// ---- the escalation chain ----

test('nextLane: the next ENABLED lane after the one asked; a disabled lane is skipped to the cloud', () => {
  assert.deepEqual(nextLane({ chain, lanes: lanes(), after: 'local-llm', private: false }), { next: 'cloud-build', stop: false, why: 'omniroute is disabled; next enabled lane is cloud-build' });
  const on = lanes(); on.omniroute.enabled = true;
  assert.equal(nextLane({ chain, lanes: on, after: 'local-llm', private: false }).next, 'omniroute');
  assert.equal(nextLane({ chain, lanes: on, after: 'omniroute', private: false }).next, 'cloud-build');
});

test('nextLane: the end of the chain stops with a named reason', () => {
  const r = nextLane({ chain, lanes: lanes(), after: 'cloud-build', private: false });
  assert.equal(r.next, null); assert.equal(r.stop, true); assert.match(r.why, /no enabled lane after cloud-build/);
});

test('nextLane: a private task is never handed to a lane that leaves the Mac', () => {
  const r = nextLane({ chain, lanes: lanes(), after: 'local-llm', private: true });
  assert.equal(r.next, null); assert.equal(r.stop, true); assert.match(r.why, /private/);
  const on = lanes(); on.omniroute.enabled = true;
  assert.equal(nextLane({ chain, lanes: on, after: 'local-llm', private: true }).stop, true, 'an enabled omniroute still leaves the Mac');
  const local = lanes(); local['cloud-build'].leavesMac = false;
  assert.equal(nextLane({ chain, lanes: local, after: 'local-llm', private: true }).next, 'cloud-build', 'a lane that stays on the Mac may take it');
  for (const flag of [undefined, null, 'false', 0, 'no']) {
    const l = lanes(); l['cloud-build'].leavesMac = flag; if (flag === undefined) delete l['cloud-build'].leavesMac;
    assert.equal(nextLane({ chain, lanes: l, after: 'local-llm', private: true }).stop, true, `leavesMac ${String(flag)} is read as leaving`);
  }
  for (const p of [undefined, null, 'false', 0]) assert.equal(nextLane({ chain, lanes: lanes(), after: 'local-llm', private: p }).stop, true, `private ${String(p)} is treated as private`);
});

test('nextLane: a malformed chain, unknown lane, cycle or bad lane table stops with a reason, never a default', () => {
  const cases = [
    [{ chain: 'local-llm,cloud-build', lanes: lanes(), after: 'local-llm' }, /chain/],
    [{ chain: undefined, lanes: lanes(), after: 'local-llm' }, /chain/],
    [{ chain: [], lanes: lanes(), after: 'local-llm' }, /chain/],
    [{ chain: ['local-llm', 'nowhere', 'cloud-build'], lanes: lanes(), after: 'local-llm' }, /unknown lane/],
    [{ chain: ['local-llm', 'cloud-build', 'local-llm'], lanes: lanes(), after: 'local-llm' }, /twice|cycle/],
    [{ chain: ['local-llm', 7], lanes: lanes(), after: 'local-llm' }, /chain/],
    [{ chain, lanes: lanes(), after: 'nowhere' }, /after/],
    [{ chain, lanes: lanes(), after: undefined }, /after/],
    [{ chain, lanes: null, after: 'local-llm' }, /lanes/],
    [{ chain, lanes: [], after: 'local-llm' }, /lanes/],
    [{ chain: ['__proto__', 'local-llm'], lanes: lanes(), after: 'local-llm' }, /unknown lane/],
  ];
  for (const [args, re] of cases) {
    const r = nextLane({ private: false, ...args });
    assert.equal(r.next, null, JSON.stringify(args));
    assert.equal(r.stop, true);
    assert.match(r.why, re, JSON.stringify(args));
  }
  const odd = lanes(); odd.omniroute.enabled = 'yes';
  assert.equal(nextLane({ chain, lanes: odd, after: 'local-llm', private: false }).next, 'cloud-build', 'a non-boolean enabled is read as disabled');
  assert.equal(nextLane(undefined).stop, true);
});

// ---- the committed table ----

test('the committed table carries the catalog and the chain, with omniroute named and disabled', () => {
  const llm = table.lanes['local-llm'];
  assert.equal(llm.models.length, 1);
  const { $comment, ...entry } = llm.models[0];
  assert.match($comment, /Mac lane/);
  assert.deepEqual(entry, { id: 'bonsai-default', contextTokens: llm.budget.contextTokens, residentBytes: null, measured: false });
  assert.deepEqual(table.escalation, ['local-llm', 'omniroute', 'cloud-build']);
  assert.equal(table.lanes.omniroute.enabled, false);
  assert.deepEqual(catalogProblems(llm.models), []);
  assert.deepEqual(nextLane({ chain: table.escalation, lanes: table.lanes, after: 'local-llm', private: false }).next, 'cloud-build');
  assert.equal(nextLane({ chain: table.escalation, lanes: table.lanes, after: 'local-llm', private: true }).stop, true);
});

test('catalogProblems names each shape fault; a measured entry must cite an existing file when the gate supplies the check', () => {
  assert.deepEqual(catalogProblems([m('a', 8192, GiB)]), []);
  assert.ok(catalogProblems(undefined).length && catalogProblems([]).length && catalogProblems('x').length);
  assert.ok(catalogProblems([m('a', 8192, GiB), m('a', 4096, GiB)]).some((p) => /duplicate/.test(p)));
  assert.ok(catalogProblems([m('a', MAX_CONTEXT_TOKENS + 1, GiB)]).some((p) => /ceiling/.test(p)));
  assert.ok(catalogProblems([{ id: 'a', contextTokens: 8192, residentBytes: GiB, measured: true }]).some((p) => /measurement/.test(p)));
  assert.ok(catalogProblems([m('a', 8192, GiB)], { measurementExists: () => false }).some((p) => /not a file/.test(p)));
  assert.ok(catalogProblems([m('a', 8192, 0.5)]).some((p) => /residentBytes/.test(p)));
});

// ---- the wiring: decisionFit, checkoutFit, resolveRoute ----

const budget = table.lanes['local-llm'].budget;
const base = { estimate: SMALL, tier: 'build', budget, quota: { remainingCalls: 10 }, hostVerdict: 'ok' };
const wired = (over = {}) => decisionFit({ ...base, models: table.lanes['local-llm'].models, chain: table.escalation, lanes: table.lanes, hostMemory: { totalBytes: 32 * GiB, availableBytes: 24 * GiB }, isPrivate: false, ...over });

test('with only the unmeasured placeholder the fit outcome is unchanged; the selection is recorded as advisory', () => {
  const plain = decisionFit(base);
  const w = wired();
  assert.equal(w.fits, plain.fits);
  assert.equal(w.why, plain.why);
  assert.equal(w.selection.model, null, 'the placeholder has no resident size, so it is never named a fit');
  assert.match(w.selection.why, /no catalog model fits/);
  assert.equal(w.selection.authority, false);
  const big = decisionFit({ ...base, estimate: HUGE });
  const wb = wired({ estimate: HUGE });
  assert.equal(wb.fits, false); assert.equal(wb.why, big.why);
  assert.equal(wb.escalation.next, 'cloud-build', 'a decision too big for the local model names the next enabled lane');
});

test('a no-fit for a private task names a stop, never a lane that leaves the Mac', () => {
  const w = wired({ estimate: HUGE, isPrivate: true });
  assert.equal(w.fits, false);
  assert.equal(w.escalation.stop, true);
  assert.equal(w.escalation.next, null);
});

test('once the catalog holds a MEASURED entry its selection gates: no catalog fit -> no decision fit, with the reason', () => {
  const models = [m('measured-a', 8192, 2 * GiB)];
  const ok = wired({ models });
  assert.equal(ok.fits, true); assert.equal(ok.selection.model, 'measured-a');
  const tight = wired({ models, hostMemory: { totalBytes: 8 * GiB, availableBytes: 3 * GiB } });
  assert.equal(tight.fits, false); assert.match(tight.why, /no catalog model fits/);
  assert.equal(tight.escalation.next, 'cloud-build');
  assert.equal(wired({ models, hostMemory: undefined }).fits, false, 'host memory unknown with a measured catalog does not fit');
  assert.equal(wired({ models, hostVerdict: 'pressure' }).fits, false);
  const unmeasuredOnly = wired({ models: [m('guess', 8192, 2 * GiB, false)], hostMemory: undefined });
  assert.equal(unmeasuredOnly.fits, true, 'an unmeasured catalog never gates, exactly as the unmeasured budget only advises');
});

test('checkoutFit passes the catalog, chain and host memory from the table', () => {
  const fit = checkoutFit({ root: '.', table, remainingCalls: 5, hostVerdict: 'ok', hostMemory: { totalBytes: 32 * GiB, availableBytes: 24 * GiB } });
  const v = fit({ task: { body: 'x', files: [], tests: [], privacy: 'private' }, tier: 'build' });
  assert.equal(v.fits, true);
  assert.equal(v.selection.model, null);
  const pub = checkoutFit({ root: '.', table, remainingCalls: 0, hostVerdict: 'ok' })({ task: { body: 'x', files: [], tests: [], privacy: 'public' }, tier: 'build' });
  assert.equal(pub.fits, false);
  assert.equal(pub.escalation.next, 'cloud-build');
  const priv = checkoutFit({ root: '.', table, remainingCalls: 0, hostVerdict: 'ok' })({ task: { body: 'x', files: [], tests: [], privacy: undefined }, tier: 'build' });
  assert.equal(priv.escalation.stop, true, 'a task that is not explicitly public is private');
});

test('resolveRoute carries the catalog ids and the chain on the decision, and nothing else about the route changes', () => {
  const r = resolveRoute(table, 'build-failure', { cloudBuildAvailable: true });
  assert.deepEqual(r.decision.catalog, ['bonsai-default']);
  assert.deepEqual(r.decision.escalation, ['local-llm', 'omniroute', 'cloud-build']);
  const noModels = JSON.parse(JSON.stringify(table)); delete noModels.lanes['local-llm'].models; delete noModels.escalation;
  const r0 = resolveRoute(noModels, 'build-failure', { cloudBuildAvailable: true });
  assert.equal(r0.decision.catalog, undefined);
  const { catalog, escalation, ...rest } = r.decision;
  assert.deepEqual(rest, r0.decision);
  assert.deepEqual({ ...r, decision: 0 }, { ...r0, decision: 0 });
});

test('only OWN properties of a catalog entry are read: a prototype-only entry is never picked and is reported malformed', () => {
  const inherited = Object.create(m('ghost', 4096, 1 * GiB));   // every field lives on the prototype
  const r = selectLocalModel({ estimate: SMALL, tier: 'build', models: [inherited], safety: 0.6, host: HOST });
  assert.equal(r.model, null);
  assert.match(r.candidates[0].why, /entry malformed/);
  // a mixed catalog still picks the real entry, and the inherited one never wins by being smaller
  const mixed = selectLocalModel({ estimate: SMALL, tier: 'build', models: [inherited, ...CATALOG], safety: 0.6, host: HOST });
  assert.equal(mixed.model, 'small');
  // an inherited residentBytes or measured flag on an otherwise own entry is not read either
  const partial = Object.assign(Object.create({ residentBytes: 1 * GiB }), { id: 'p', contextTokens: 8192, measured: false });
  assert.equal(selectLocalModel({ estimate: SMALL, tier: 'build', models: [partial], safety: 0.6, host: HOST }).model, null);
  assert.ok(catalogProblems([inherited]).length > 0, 'the catalog shape check also refuses a prototype-only entry');
});

// A field the entry does not state must not arrive from a polluted Object.prototype.
test('a polluted Object.prototype cannot supply a missing residentBytes', () => {
  const picked = CATALOG.find((e) => sel({ models: [e] }).model === e.id);
  assert.ok(picked, 'control: the fixture catalog has an entry that fits on its own');
  const { residentBytes, ...withoutResident } = picked;
  assert.equal(sel({ models: [withoutResident] }).model, null, 'control: without residentBytes it never fits');
  Object.prototype.residentBytes = residentBytes;
  try {
    assert.equal(sel({ models: [withoutResident] }).model, null);
  } finally {
    delete Object.prototype.residentBytes;
  }
});

// ---- a LOADED model's memory is already outside "free": it is not charged again (issue 2695) ----

const TIGHT = { totalBytes: 16 * GiB, availableBytes: 1 * GiB, verdict: 'ok' }; // usable is negative once headroom is taken
const fitsOf = (r, id) => r.candidates.find((c) => c.id === id);

test('loadedId: the loaded entry fits whatever availableBytes is while the host verdict is ok; any other verdict does not', () => {
  for (const availableBytes of [0, 1, GiB, 16 * GiB]) {
    const r = sel({ models: [m('bonsai-large', 8192, 6 * GiB)], loadedId: 'bonsai-large', host: { totalBytes: 16 * GiB, availableBytes, verdict: 'ok' } });
    assert.equal(r.model, 'bonsai-large', `available ${availableBytes}`);
    assert.match(fitsOf(r, 'bonsai-large').why, /loaded: resident memory not charged again/);
  }
  for (const verdict of ['critical', 'pressure', 'unknown', undefined, 'OK', null]) {
    const r = sel({ models: [m('bonsai-large', 8192, 6 * GiB)], loadedId: 'bonsai-large', host: { ...TIGHT, verdict } });
    assert.equal(r.model, null, String(verdict));
    assert.match(fitsOf(r, 'bonsai-large').why, /host/);
  }
  assert.equal(sel({ models: [m('bonsai-large', 8192, 6 * GiB)], loadedId: 'bonsai-large', host: undefined }).model, null, 'no host reading at all never fits');
});

test('loadedId skips ONLY the memory test: window, tier, shape and duplicate-id still bind the loaded entry', () => {
  const loaded = (e, over = {}) => sel({ models: [e], loadedId: e.id, host: TIGHT, ...over });
  assert.equal(loaded(m('bonsai-large', 8192, 6 * GiB), { estimate: HUGE }).model, null, 'over the context window');
  assert.match(fitsOf(loaded(m('bonsai-large', 8192, 6 * GiB), { estimate: HUGE }), 'bonsai-large').why, /tokens/);
  assert.equal(loaded(m('bonsai-large', 8192, 6 * GiB, true, { tiers: ['plan'] })).model, null, 'tier it does not list');
  assert.equal(loaded(m('bonsai-large', 8192, 6 * GiB), { tier: undefined }).model, null);
  assert.equal(loaded(m('bonsai-large', 8192, 6 * GiB), { estimate: { known: false, why: 'x' } }).model, null);
  assert.equal(loaded(m('bonsai-large', 0, 6 * GiB)).model, null, 'malformed entry');
  assert.equal(loaded(m('bonsai-large', 8192, -1)).model, null, 'malformed residentBytes');
  assert.equal(sel({ models: [m('bonsai-large', 8192, 6 * GiB), m('bonsai-large', 8192, 6 * GiB)], loadedId: 'bonsai-large', host: TIGHT }).model, null, 'ambiguous catalog');
});

test('loadedId: a loaded entry whose resident size is unknown still fits (it is demonstrably resident); an unloaded one never does', () => {
  const unknown = m('bonsai-large', 8192, null);
  const r = sel({ models: [unknown], loadedId: 'bonsai-large', host: TIGHT });
  assert.equal(r.model, 'bonsai-large');
  assert.equal(sel({ models: [unknown], host: HOST }).model, null, 'control: not loaded, unknown stays a non-fit');
  assert.equal(sel({ models: [unknown], loadedId: 'other', host: HOST }).model, null);
});

test('loadedId: with host memory unreadable the loaded entry does NOT fit (the host must still be readable); neither does an unloaded one', () => {
  const models = [m('bonsai-large', 8192, 6 * GiB), m('bonsai-small', 8192, 1 * GiB)];
  const host = { totalBytes: null, availableBytes: null, verdict: 'ok' };
  const r = sel({ models, loadedId: 'bonsai-large', host });
  assert.equal(r.model, null);
  assert.equal(fitsOf(r, 'bonsai-large').fits, false);
  assert.match(fitsOf(r, 'bonsai-large').why, /host memory unknown/);
  assert.match(fitsOf(r, 'bonsai-small').why, /host memory unknown/);
});

test('loadedId: an absurd resident size (above the host total) is refused even for the loaded entry; null still fits on a readable host', () => {
  const r = sel({ models: [m('bonsai-large', 8192, 100 * GiB)], loadedId: 'bonsai-large', host: { totalBytes: 16 * GiB, availableBytes: 8 * GiB, verdict: 'ok' } });
  assert.equal(r.model, null);
  assert.match(fitsOf(r, 'bonsai-large').why, /over the host's total/);
  assert.equal(sel({ models: [m('bonsai-large', 8192, 16 * GiB)], loadedId: 'bonsai-large', host: { totalBytes: 16 * GiB, availableBytes: 1 * GiB, verdict: 'ok' } }).model, 'bonsai-large', 'exactly the host total is not above it');
});

test('host verdict is read as an own property only', () => {
  const inherited = Object.create({ verdict: 'ok' });
  Object.assign(inherited, { totalBytes: 32 * GiB, availableBytes: 24 * GiB });
  assert.equal(sel({ models: [m('bonsai-large', 8192, GiB)], host: inherited }).model, null);
  assert.equal(sel({ models: [m('bonsai-large', 8192, GiB)], loadedId: 'bonsai-large', host: inherited }).model, null);
});

test('loadedId that is not a string, is empty, or names no entry is ignored: the answer is identical to no loadedId', () => {
  const models = [m('bonsai-large', 8192, 6 * GiB), m('bonsai-small', 8192, 1 * GiB)];
  const want = sel({ models, host: TIGHT });
  assert.equal(want.model, null);
  for (const loadedId of [undefined, null, 0, 1, true, {}, [], ['bonsai-large'], '', 'nope', 'bonsai', 'BONSAI-LARGE', 'bonsai-large ', 'bonsai-larg', { id: 'bonsai-large' }]) {
    assert.deepEqual(sel({ models, host: TIGHT, loadedId }), want, JSON.stringify(loadedId) ?? String(loadedId));
  }
  const toString = { toString: () => 'bonsai-large' };
  assert.deepEqual(sel({ models, host: TIGHT, loadedId: toString }), want, 'no coercion');
});

test('loadedId: a not-loaded sibling is still charged its memory, and only the loaded entry is marked', () => {
  const models = [m('bonsai-large', 8192, 6 * GiB), m('bonsai-small', 8192, 6 * GiB)];
  const r = sel({ models, loadedId: 'bonsai-large', host: TIGHT });
  assert.equal(r.model, 'bonsai-large');
  assert.equal(fitsOf(r, 'bonsai-small').fits, false);
  assert.match(fitsOf(r, 'bonsai-small').why, /resident/);
  assert.doesNotMatch(fitsOf(r, 'bonsai-small').why, /loaded/);
  // the loaded entry competes by the usual rule: the smaller loaded window wins over a larger unloaded fit
  const r2 = sel({ models: [m('bonsai-large', 16384, GiB), m('bonsai-small', 8192, 6 * GiB)], loadedId: 'bonsai-small', host: { ...HOST, availableBytes: 8 * GiB } });
  assert.equal(r2.model, 'bonsai-small');
});

test('loadedId: the measured 16 GB readings: the 4.17 GB entry fits on 1 of 5 when charged again, and on every ok reading when loaded', () => {
  const total = 16e9;
  const readings = [[25, 'pressure'], [32, 'ok'], [42, 'ok'], [43, 'ok'], [66, 'ok']];
  const models = [m('bonsai-9b-class', 32768, 4.17e9)];
  const hostAt = (freePct, verdict) => ({ ...hostMemoryFrom({ freePct, memBytes: total }), verdict });
  const without = readings.map(([p, v]) => sel({ models, host: hostAt(p, v) }).model !== null);
  assert.deepEqual(without, [false, false, false, false, true], 'charged again: fits on 1 of 5');
  const withLoaded = readings.map(([p, v]) => sel({ models, loadedId: 'bonsai-9b-class', host: hostAt(p, v) }).model !== null);
  assert.deepEqual(withLoaded, [false, true, true, true, true], 'loaded: fits wherever the verdict is ok');
});

test('loadedId is wired through decisionFit and checkoutFit as loadedModelId; absent changes nothing', () => {
  const models = [m('bonsai-large', 8192, 6 * GiB)];
  const hostMemory = { totalBytes: 16 * GiB, availableBytes: 1 * GiB };
  assert.equal(wired({ models, hostMemory }).fits, false);
  const on = wired({ models, hostMemory, loadedModelId: 'bonsai-large' });
  assert.equal(on.fits, true); assert.equal(on.selection.model, 'bonsai-large');
  assert.equal(wired({ models, hostMemory, loadedModelId: 'nope' }).fits, false);
  assert.equal(wired({ models, hostMemory, loadedModelId: 'bonsai-large', hostVerdict: 'pressure' }).fits, false);
  const tbl = { ...table, lanes: { ...table.lanes, 'local-llm': { ...table.lanes['local-llm'], models } } };
  const ask = { task: { body: 'x', files: [], tests: [], privacy: 'private' }, tier: 'build' };
  assert.equal(checkoutFit({ root: '.', table: tbl, remainingCalls: 5, hostVerdict: 'ok', hostMemory })(ask).fits, false);
  assert.equal(checkoutFit({ root: '.', table: tbl, remainingCalls: 5, hostVerdict: 'ok', hostMemory, loadedModelId: 'bonsai-large' })(ask).fits, true);
});

test('with the committed table (one unmeasured placeholder) a loadedId changes no routing outcome', () => {
  const [only] = table.lanes['local-llm'].models;
  for (const loadedModelId of [undefined, only.id, 'nope']) {
    for (const hostMemory of [undefined, { totalBytes: 32 * GiB, availableBytes: 24 * GiB }, { totalBytes: 16 * GiB, availableBytes: GiB }]) {
      for (const hostVerdict of ['ok', 'pressure']) {
        for (const e of [SMALL, HUGE]) {
          const a = wired({ estimate: e, hostMemory, hostVerdict });
          const b = wired({ estimate: e, hostMemory, hostVerdict, loadedModelId });
          assert.equal(b.fits, a.fits);
          assert.equal(b.why, a.why);
          assert.deepEqual(b.escalation, a.escalation);
        }
      }
    }
  }
});
