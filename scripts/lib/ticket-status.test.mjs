import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { main } from '../ticket-status.mjs';
import { currentBlock, looksLikeKey, MARKER, parseBlock, pickUp, renderBlock, RETIRED, ticketStatus } from './ticket-status.mjs';

const T0 = Date.parse('2026-01-01T10:00:00Z');
const HOUR = 3600000;
const A = 'cloud/session-aaaa', B = 'codex/session-bbbb';
const SHA = 'ab'.repeat(20);

/** A board in memory. beforePost/beforeEdit let another session act between a read and a write. */
function board({ open = true } = {}) {
  const notes = [{ id: 1, body: 'an ordinary note', system: false }];
  const b = {
    notes, now: T0, open, posts: 0, edits: 0, beforePost: null, beforeEdit: null,
    api: {
      read: async () => ({ open: b.open, nowMs: b.now, notes: notes.map(n => ({ ...n })) }),
      post: async (_, body) => {
        const hook = b.beforePost; b.beforePost = null; if (hook) await hook();
        b.posts += 1; const id = notes.length + 1; notes.push({ id, body, system: false }); return id;
      },
      edit: async (_, id, body) => {
        const hook = b.beforeEdit; b.beforeEdit = null; if (hook) await hook();
        b.edits += 1; notes.find(n => n.id === id).body = body;
      },
    },
    live: () => notes.filter(n => n.body.startsWith(MARKER)).length,
  };
  b.status = ticketStatus(b.api);
  return b;
}
const code = expected => error => error.code === expected;

test('a second write changes the same note and adds none', async () => {
  const b = board();
  const first = await b.status.take(7, { who: A, hours: 2, next: 'write the test' });
  b.now += HOUR;
  const second = await b.status.report(7, { who: A, hours: 2, branch: 'claude/x', commit: SHA, done: 'test written' });
  assert.equal(second.id, first.id);
  assert.equal(b.posts, 1);
  assert.equal(second.block.since, '2026-01-01T10:00:00Z');
  assert.equal(second.block.until, '2026-01-01T13:00:00Z');
  assert.equal(second.block.next, 'write the test');
  assert.deepEqual(parseBlock(b.notes[1].body), second.block);
});

test('taking a ticket one already has reports instead of adding a block', async () => {
  const b = board();
  await b.status.take(7, { who: A, hours: 2 });
  await b.status.take(7, { who: A, hours: 2 });
  assert.equal(b.posts, 1);
});

test('nobody overwrites a block inside its time', async () => {
  const b = board();
  await b.status.take(7, { who: A, hours: 2 });
  const before = b.notes[1].body;
  b.now += 2 * HOUR; // exactly at "until" it still holds
  await assert.rejects(b.status.take(7, { who: B, hours: 2 }), code('held'));
  await assert.rejects(b.status.report(7, { who: B, hours: 2 }), code('held'));
  assert.equal(b.notes[1].body, before);
  assert.equal(b.notes.length, 2);
});

for (const [name, act] of [
  ['past its time', async b => { b.now += 2 * HOUR + 1000; }],
  ['stuck', b => b.status.report(7, { who: A, hours: 2, state: 'stuck', waitsFor: 'a Mac' })],
  ['released', b => b.status.report(7, { who: A, hours: 2, state: 'released' })],
]) test(`another session takes over when it is ${name}, and keeps branch, commit and progress`, async () => {
  const b = board();
  await b.status.take(7, { who: A, hours: 2, branch: 'claude/x', commit: SHA, done: 'half', next: 'other half' });
  await act(b);
  const old = b.notes[1].body;
  const { block } = await b.status.take(7, { who: B, hours: 2 });
  assert.deepEqual([block.who, block.turn, block.branch, block.commit, block.done, block.next, block.from, block.waitsFor],
    [B, 2, 'claude/x', SHA, 'half', 'other half', A, null]);
  assert.equal(b.notes[1].body, old);
});

test('waiting keeps the ticket until its time is over', async () => {
  const b = board();
  await b.status.take(7, { who: A, hours: 2 });
  await b.status.report(7, { who: A, hours: 1, state: 'waiting', waitsFor: 'the checks' });
  await assert.rejects(b.status.take(7, { who: B, hours: 2 }), code('held'));
});

test('two sessions take a new ticket at once: the first note wins, the other is told', async () => {
  const b = board();
  b.beforePost = () => b.status.take(7, { who: B, hours: 2 });
  await assert.rejects(b.status.take(7, { who: A, hours: 2 }), error => error.code === 'held' && error.message.includes(B));
  assert.equal(b.live(), 1);
  assert.equal(currentBlock(b.notes).current.block.who, B);
});

test('two sessions take over an expired ticket at once: one wins', async () => {
  const b = board();
  await b.status.take(7, { who: 'mac/session-cccc', hours: 1 });
  b.now += 2 * HOUR;
  b.beforePost = () => b.status.take(7, { who: B, hours: 2 });
  await assert.rejects(b.status.take(7, { who: A, hours: 2 }), code('held'));
  assert.ok(b.notes[3].body.startsWith(RETIRED), 'the loser retires its own note');
  assert.equal(currentBlock(b.notes).current.block.who, B);
});

test('a late holder that reports during a takeover is told and does not win it back', async () => {
  const b = board();
  await b.status.take(7, { who: A, hours: 1 });
  b.now += 2 * HOUR;
  b.beforeEdit = () => b.status.take(7, { who: B, hours: 2 });
  await assert.rejects(b.status.report(7, { who: A, hours: 1, state: 'done', commit: SHA }),
    error => error.code === 'held' && error.message.includes('stays in your own block, comment 2'));
  assert.equal(currentBlock(b.notes).current.block.who, B);
  const { before } = await b.status.report(7, { who: B, hours: 2 }); // the new holder sees it with its next write
  assert.deepEqual([before.id, before.block.state, before.block.commit], [2, 'done', SHA]);
});

test('a final report that lands after the readback of a takeover is kept', async () => {
  const b = board();
  await b.status.take(7, { who: A, hours: 1 });
  b.now += 2 * HOUR;
  // A has read its own block and is about to write "done". B posts, reads back and goes on; then A's write lands,
  // and every write B still had open comes after it.
  const { edit, read, post } = b.api;
  let write, atWrite;
  const go = new Promise(resolve => { write = resolve; }), ready = new Promise(resolve => { atWrite = resolve; });
  b.api.edit = async (...args) => { b.api.edit = edit; atWrite(); await go; await edit(...args); };
  const late = b.status.report(7, { who: A, hours: 1, state: 'done', commit: SHA, done: 'all of it' }).then(() => null, error => error);
  await ready;
  b.api.post = async (...args) => {
    const id = await post(...args);
    b.api.read = async ticket => { b.api.read = read; const seen = await read(ticket); write(); await late; return seen; };
    return id;
  };
  assert.equal((await b.status.take(7, { who: B, hours: 2 })).block.who, B);
  assert.equal((await late).code, 'held');
  const kept = parseBlock(b.notes[1].body);
  assert.deepEqual([kept.who, kept.state, kept.commit, kept.done], [A, 'done', SHA, 'all of it']);
  const { current, before } = await b.status.look(7);
  assert.equal(current.block.who, B);
  assert.deepEqual(before, { id: 2, block: kept });
});

test('no session ever writes to a note of another session', async () => {
  const b = board(), author = new Map(), { edit } = b.api;
  let who;
  b.api.edit = async (ticket, id, body) => { assert.equal(author.get(id), who, `comment ${id}`); await edit(ticket, id, body); };
  const act = async (name, command, options) => {
    who = name;
    const from = b.notes.length;
    try { await b.status[command](7, { who: name, hours: 1, ...options }); } catch (error) { assert.equal(error.code, 'held'); }
    for (const note of b.notes.slice(from)) author.set(note.id, name);
  };
  for (const name of [A, B, 'mac/session-cccc', A]) {
    await act(name, 'take');
    await act(name, 'report', { done: `part of ${name}` });
    await act(name, 'report', { state: 'released' });
  }
  for (const name of [B, 'mac/session-cccc']) await act(name, 'report', { state: 'done' });
  assert.equal(b.notes.length, 5);
  assert.equal(currentBlock(b.notes).before.block.who, 'mac/session-cccc');
});

for (const [name, change] of [['finishes', { state: 'done', commit: SHA, done: 'all of it' }], ['renews its time', {}]])
  test(`a takeover gives way when the late holder ${name} before the new note is up`, async () => {
    const b = board();
    await b.status.take(7, { who: A, hours: 1 });
    b.now += 2 * HOUR;
    let reported;
    b.beforePost = async () => { reported = await b.status.report(7, { who: A, hours: 1, ...change }); };
    await assert.rejects(b.status.take(7, { who: B, hours: 2 }), error => error.code === 'held' && error.message.includes(A));
    const { current } = currentBlock(b.notes);
    assert.deepEqual(current.block, reported.block);
    assert.equal(b.live(), 1);
  });

test('a report that lands on both sides of a takeover is never lost, even when both are told no', async () => {
  const b = board();
  await b.status.take(7, { who: A, hours: 1 });
  b.now += 2 * HOUR;
  // B has read the expired block. A writes "done", B's note goes up, and only then A reads back.
  let late;
  const { edit, read } = b.api;
  b.beforePost = async () => {
    let up; const posted = new Promise(resolve => { up = resolve; });
    b.api.edit = async (...args) => { b.api.edit = edit; await edit(...args); written(); await posted; };
    let written; const wrote = new Promise(resolve => { written = resolve; });
    late = b.status.report(7, { who: A, hours: 1, state: 'done', commit: SHA }).then(() => null, error => error);
    await wrote;
    b.api.read = async ticket => { b.api.read = read; const seen = await read(ticket); up(); await late; return seen; };
  };
  await assert.rejects(b.status.take(7, { who: B, hours: 2 }), code('held'));
  assert.equal((await late).code, 'held');
  const { current } = currentBlock(b.notes);
  assert.deepEqual([current.block.who, current.block.state, current.block.commit], [A, 'done', SHA]);
});

test('two live notes of the same turn are free only when both are', async () => {
  const note = change => renderBlock({
    who: A, state: 'released', turn: 1, since: '2026-01-01T10:00:00Z', reported: '2026-01-01T10:00:00Z',
    until: '2026-01-01T12:00:00Z', branch: null, commit: null, done: null, next: null, waitsFor: null, from: null, ...change,
  });
  for (const state of ['working', 'done']) {
    const b = board();
    b.notes.push({ id: 2, body: note({}), system: false }, { id: 3, body: note({ who: B, state }), system: false });
    await assert.rejects(b.status.take(7, { who: 'mac/session-cccc', hours: 1 }), error => error.code === 'held' && error.message.includes(B), state);
    assert.equal(b.posts, 0);
  }
  const b = board();
  b.notes.push({ id: 2, body: note({}), system: false }, { id: 3, body: note({ who: B }), system: false });
  assert.equal((await b.status.take(7, { who: 'mac/session-cccc', hours: 1 })).block.turn, 2);

  const fake = fakeGitHub();
  fake.notes.push({ id: 3, body: note({}) }, { id: 4, body: note({ who: B, state: 'working' }) });
  const { out } = await run(['show', '7'], fake);
  assert.match(out, /may take it: no \(held until/);
  assert.match(out, /same turn \(codex\/session-bbbb, working\)/);
});

test('of several older blocks, the one just before the holder is shown', async () => {
  const b = board();
  for (const who of [A, B, 'mac/session-cccc']) {
    await b.status.take(7, { who, hours: 1 });
    b.now += 2 * HOUR;
  }
  const { current, before, extra } = await b.status.look(7);
  assert.deepEqual([current.block.who, before.block.who, extra.length], ['mac/session-cccc', B, 2]);
  assert.equal(currentBlock([]).before, null);
  assert.equal(currentBlock(b.notes.slice(0, 2)).before, null);
});

test('an unreadable block is an error and never free', async () => {
  const good = renderBlock({
    who: A, state: 'working', turn: 1, since: '2026-01-01T10:00:00Z', reported: '2026-01-01T10:00:00Z',
    until: '2026-01-01T12:00:00Z', branch: null, commit: null, done: null, next: null, waitsFor: null, from: null,
  });
  const broken = {
    'a line is gone': good.replace(/- \*\*Until.*\n/, ''),
    'a line is doubled': good.replace('- **Next:** none', '- **Next:** none\n- **Next:** x'),
    'a state nobody knows': good.replace('working', 'free'),
    'a date that does not exist': good.replace('2026-01-01T12', '2026-02-31T12'),
    'a turn that is no number': good.replace('**Turn:** 1', '**Turn:** x'),
    'another version': good.replace('v1 -->', 'v2 -->'),
    'text in front': `hello\n${good}`,
    'text behind': `${good}\nhello`,
  };
  assert.equal(parseBlock(good).who, A);
  for (const [name, body] of Object.entries(broken)) {
    const b = board();
    b.notes.push({ id: 2, body, system: false });
    await assert.rejects(b.status.take(7, { who: B, hours: 2 }), code('unreadable'), name);
    assert.equal(b.notes.length, 2, name);
  }
});

test('an unknown server time is an error', async () => {
  const b = board();
  b.now = NaN;
  await assert.rejects(b.status.take(7, { who: A, hours: 2 }), code('unreadable'));
  assert.equal(pickUp({ state: 'working', until: '2026-01-01T10:00:00Z' }, NaN).free, false);
});

test('done is not free, and only --reopen takes it again', async () => {
  const b = board();
  await b.status.take(7, { who: A, hours: 1 });
  await b.status.report(7, { who: A, hours: 1, state: 'done' });
  b.now += 48 * HOUR;
  await assert.rejects(b.status.take(7, { who: B, hours: 1 }), code('held'));
  await assert.rejects(b.status.take(7, { who: A, hours: 1 }), code('held'));
  assert.equal((await b.status.take(7, { who: B, hours: 1, reopen: true })).block.turn, 2);
});

test('--reopen does not take a ticket that somebody works on', async () => {
  const b = board();
  await b.status.take(7, { who: A, hours: 1 });
  await assert.rejects(b.status.take(7, { who: B, hours: 1, reopen: true }), code('held'));
});

test('a closed ticket cannot be taken', async () => {
  await assert.rejects(board({ open: false }).status.take(7, { who: A, hours: 1 }), code('closed'));
});

test('nothing that looks like a key is written', async () => {
  const samples = [`gl${'pat'}-${'x'.repeat(20)}`, `gh${'p'}_${'a1'.repeat(12)}`, `token: ${'abc'}`, `${'aB3'.repeat(12)}`,
    `-----BEGIN ${'PRIVATE'} KEY-----`];
  for (const sample of samples) {
    const b = board();
    await assert.rejects(b.status.take(7, { who: A, hours: 1, next: `use ${sample}` }), code('key'), sample.slice(0, 6));
    assert.equal(b.posts, 0);
  }
  assert.equal(looksLikeKey(`commit ${SHA} on claude/ticket-status-1151`), false);
});

test('bad input writes nothing', async () => {
  for (const change of [{ who: 'me' }, { hours: 0 }, { hours: 25 }, { hours: NaN }, { commit: 'abc123' }, { branch: '../x' },
    { next: 'two\nlines' }, { next: 'ask @someone' }, { next: '' }, { next: 'x'.repeat(601) }, { next: 'a <!-- b' }]) {
    const b = board();
    await assert.rejects(b.status.take(7, { who: A, hours: 1, ...change }), code('invalid'), JSON.stringify(change).slice(0, 60));
    assert.equal(b.posts, 0);
  }
  const b = board();
  await b.status.take(7, { who: A, hours: 1 });
  await assert.rejects(b.status.report(7, { who: A, hours: 1, state: 'stuck' }), code('invalid'));
});

/** GitHub's REST answers as `gh api -i` prints them, two comments to a page. */
function fakeGitHub(overrides = {}) {
  const notes = [{ id: 1, body: 'one' }, { id: 2, body: 'two' }], calls = [];
  const reply = (data, { status = '200 OK', headers = {} } = {}) => [`HTTP/2.0 ${status}`,
    ...Object.entries({ Date: new Date(T0).toUTCString(), ...headers }).map(([k, v]) => `${k}: ${v}`), '', JSON.stringify(data)].join('\r\n');
  const gh = (args, input) => {
    assert.deepEqual(args.slice(0, 3), ['api', '-i', '-X']);
    const method = args[3], url = new URL(`https://api.github.com/${args[4]}`), path = url.pathname.replace('/repos/acme/board', '');
    calls.push(`${method} ${path}`);
    const own = overrides[`${method} ${path.replace(/\d+/, 'N')}`];
    if (own) return own(reply);
    if (method === 'POST') { const note = { id: notes.length + 1, body: JSON.parse(input).body }; notes.push(note); return reply(note, { status: '201 Created' }); }
    if (method === 'PATCH') { notes.find(n => n.id === Number(path.split('/').pop())).body = JSON.parse(input).body; return reply({}); }
    if (path === '') return reply({ full_name: 'Acme/board', private: true, visibility: 'private' });
    if (!path.endsWith('/comments')) return reply({ number: 7, state: 'open', comments: notes.length });
    const page = Number(url.searchParams.get('page'));
    return reply(notes.slice(page * 2 - 2, page * 2), notes.length > page * 2 ? { headers: { Link: `<https://api.github.com/x?page=${page + 1}>; rel="next"` } } : {});
  };
  return { notes, calls, gh };
}
async function run(argv, fake, env = { SIGNALGRID_TICKET_REPO: 'acme/board' }) {
  const out = [];
  const exit = await main(argv, { env, gh: fake.gh, print: line => out.push(line) });
  return { exit, out: out.join('\n') };
}
const writes = fake => fake.calls.filter(c => !c.startsWith('GET')).length;

test('the command takes, reports, shows, and finds a block on a later page', async () => {
  const fake = fakeGitHub();
  assert.equal((await run(['take', '7', '--who', A, '--next', 'start'], fake)).exit, 0);
  assert.equal((await run(['report', '7', '--who', A, '--state', 'stuck', '--waits-for', 'a Mac'], fake)).exit, 0);
  assert.equal(fake.notes.length, 3);
  const shown = await run(['show', '7'], fake);
  assert.match(shown.out, /Another session may take it: yes \(stuck\)/);
  assert.doesNotMatch(shown.out, /Before:/);
  const before = /Before: cloud\/session-aaaa, stuck, last report 2026-01-01T10:00:00Z, commit none, done: none \(comment 3\)/;
  const taken = await run(['take', '7', '--who', B], fake);
  assert.equal(taken.exit, 0);
  assert.match(taken.out, before);
  assert.match((await run(['show', '7'], fake)).out, before);
  assert.equal((await run(['take', '7', '--who', A], fake)).exit, 3);
});

test('taking an own stuck or released ticket again through the command makes it working', async () => {
  for (const state of [['stuck', '--waits-for', 'a Mac'], ['released']]) {
    const fake = fakeGitHub();
    await run(['take', '7', '--who', A], fake);
    await run(['report', '7', '--who', A, '--state', ...state], fake);
    const again = await run(['take', '7', '--who', A], fake);
    assert.match(again.out, /^#7: working,/, state[0]);
    assert.equal((await run(['take', '7', '--who', B], fake)).exit, 3, state[0]);
  }
});

test('a board that is not confirmed as private is refused before a ticket is read or written', async () => {
  for (const answer of [{ full_name: 'acme/board', private: false, visibility: 'public' }, { full_name: 'acme/board' },
    { full_name: 'acme/board', private: true, visibility: 'public' }, { full_name: 'acme/other', private: true, visibility: 'private' }]) {
    const fake = fakeGitHub({ 'GET ': reply => reply(answer) });
    const { exit, out } = await run(['take', '7', '--who', A], fake);
    assert.equal(exit, 1);
    assert.match(out, /not confirmed as private/);
    assert.deepEqual(fake.calls, ['GET ']);
  }
});

test('the command refuses wrong use, a missing board and every incomplete answer', async () => {
  const take = ['take', '7', '--who', A];
  for (const argv of [[], ['take'], ['take', '0', '--who', A], ['take', '7'], ['take', '7', '--who', A, '--state', 'done'], ['drop', '7'], ['show', '7', '--nope']]) {
    const fake = fakeGitHub();
    assert.equal((await run(argv, fake)).exit, 1, argv.join(' '));
    assert.equal(fake.calls.length, 0);
  }
  for (const env of [{}, { SIGNALGRID_TICKET_REPO: 'board' }, { SIGNALGRID_TICKET_REPO: 'acme/board/../x' }])
    assert.equal((await run(take, fakeGitHub(), env)).exit, 1);
  const issue = 'GET /issues/N', list = 'GET /issues/N/comments';
  const answers = {
    'fewer comments than the ticket counts': { [list]: reply => reply([]) },
    'a ticket without a count': { [issue]: reply => reply({ number: 7, state: 'open' }) },
    'not a list': { [list]: reply => reply({}) },
    'endless pages': { [list]: reply => reply([], { headers: { Link: '<x>; rel="next"' } }) },
    'no server time': { [list]: reply => reply([{ id: 1, body: 'a' }, { id: 2, body: 'b' }], { headers: { Date: '' } }) },
    'another ticket': { [issue]: reply => reply({ number: 8, state: 'open', comments: 2 }) },
    'a pull request': { [issue]: reply => reply({ number: 7, state: 'open', comments: 2, pull_request: {} }) },
    'not allowed': { [issue]: reply => reply({}, { status: '403 Forbidden' }) },
    'no answer': { [issue]: () => null },
    'text that is no answer': { [issue]: () => 'gh: not signed in' },
  };
  for (const [name, overrides] of Object.entries(answers)) {
    const fake = fakeGitHub(overrides);
    assert.equal((await run(take, fake)).exit, 1, name);
    assert.equal(writes(fake), 0, name);
  }
  const lost = await run(take, fakeGitHub({ 'POST /issues/N/comments': () => null }));
  assert.equal(lost.exit, 1);
  assert.match(lost.out, /may have happened/);
});

test('started through a symlink, the command still runs', () => {
  const link = join(mkdtempSync(join(tmpdir(), 'ticket-status-')), 'linked.mjs');
  symlinkSync(fileURLToPath(new URL('../ticket-status.mjs', import.meta.url)), link);
  const { status, stdout } = spawnSync(process.execPath, [link], { encoding: 'utf8' });
  assert.equal(status, 1);
  assert.match(stdout, /show\|take\|report/);
});
