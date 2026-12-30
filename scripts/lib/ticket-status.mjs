/**
 * The status of a ticket: who has it, how far it is, and what comes next.
 *
 * A block is an issue comment that its holder edits in place. GitHub has no conditional comment
 * write, so no session ever writes to another session's block: an edit could erase a report that
 * landed a moment earlier, and no read before it closes that gap. A TAKE posts a new block with
 * the next turn number and reads back. The highest turn holds the ticket; on equal turns the
 * lowest comment id does, because the server hands ids out in order. The loser of a take retires
 * its own comment.
 *
 * A holder can report between the read and the post of a takeover. The takeover then finds the
 * block changed on readback and gives way. A report that lands after that readback stays in the
 * old holder's block, whose lower turn no longer counts, and is shown as the block before this one.
 *
 * Several live blocks of the highest turn are free only when every one of them is.
 * Anything that carries the marker and cannot be read in full is an error, never "free".
 */
export const MARKER = '<!-- sg-ticket-status v1 -->';
export const RETIRED = '<!-- sg-ticket-status v1 retired -->';
export const STATES = Object.freeze(['working', 'waiting', 'stuck', 'released', 'done']);
export const MAX_HOURS = 24;
const TITLE = '**Ticket status** (the block with the highest turn counts; written by `scripts/ticket-status.mjs`)';
const FIELDS = [
  ['who', 'Who'], ['state', 'State'], ['turn', 'Turn'], ['since', 'Since'], ['reported', 'Last report'],
  ['until', 'Until'], ['branch', 'Branch'], ['commit', 'Commit'], ['done', 'Done'], ['next', 'Next'],
  ['waitsFor', 'Waits for'], ['from', 'Taken over from'],
];
const NONE = 'none';
const TEXT_LIMIT = 600;
const WHO = /^[a-z][a-z0-9-]{1,39}\/[A-Za-z0-9][A-Za-z0-9_.-]{5,79}$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;
const SHA = /^[0-9a-f]{40}$/;
const KEY_SHAPES = [
  /\bgl[a-z]{1,8}-[A-Za-z0-9_-]{10,}/, /\bgh[a-z]_[A-Za-z0-9]{10,}/, /\bgithub_pat_/, /\bsk-[A-Za-z0-9_-]{10,}/,
  /\bxox[a-z]-/, /\bA(?:KI|SI)A[A-Z0-9]{12,}/, /\beyJ[A-Za-z0-9_-]{10,}\./, /PRIVATE KEY/, /\bBearer\s+\S{8,}/i,
  /\b(?:password|passwd|secret|token|api[_-]?key)\s*[:=]\s*\S+/i,
];

export class TicketStatusError extends Error {
  constructor(code, message) { super(message); this.name = 'TicketStatusError'; this.code = code; }
}
const need = (ok, code, message) => { if (!ok) throw new TicketStatusError(code, message); };
const isTime = value => TIME.test(value) && new Date(value).toISOString() === value.replace('Z', '.000Z');
const stamp = ms => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z');

export function looksLikeKey(text) {
  if (KEY_SHAPES.some(shape => shape.test(text))) return true;
  return (text.match(/[A-Za-z0-9+_=-]{32,}/g) ?? [])
    .some(run => /[a-z]/.test(run) && /[A-Z]/.test(run) && /\d/.test(run));
}

function checkBlock(block) {
  const bad = (ok, what) => need(ok, 'invalid', `${what} is not valid`);
  bad(WHO.test(block.who), 'who (write lane/session-id)');
  bad(STATES.includes(block.state), `state (one of ${STATES.join(', ')})`);
  bad(Number.isSafeInteger(block.turn) && block.turn > 0, 'turn');
  for (const key of ['since', 'reported', 'until']) bad(typeof block[key] === 'string' && isTime(block[key]), key);
  bad(block.branch === null || (BRANCH.test(block.branch) && !block.branch.includes('..')), 'branch');
  bad(block.commit === null || SHA.test(block.commit), 'commit (write the full 40-character id)');
  bad(block.from === null || WHO.test(block.from), 'taken over from');
  for (const key of ['done', 'next', 'waitsFor']) {
    const value = block[key];
    if (value === null) continue;
    bad(typeof value === 'string' && value.length > 0 && value.length <= TEXT_LIMIT && value === value.trim()
      && value !== NONE && !/[\p{Cc}\u2028\u2029]/u.test(value) && !value.includes('<!--'), `${key} (one line, at most ${TEXT_LIMIT} characters)`);
    // A mention would notify a real account.
    need(!/(?:^|[^\w/])@[A-Za-z]/.test(value), 'invalid', `${key} holds an @name; write it without the @`);
  }
  // The session id in who/from is an identifier, not free text, and is bounded by WHO.
  for (const key of ['branch', 'done', 'next', 'waitsFor'])
    need(block[key] === null || !looksLikeKey(block[key]), 'key', `${key} holds text that looks like a key; nothing was written`);
  need(!KEY_SHAPES.some(shape => shape.test(block.who)), 'key', 'who holds text that looks like a key; nothing was written');
  need(block.state !== 'stuck' || block.waitsFor !== null, 'invalid', 'a stuck ticket must say what it waits for');
  return block;
}

export function renderBlock(block) {
  checkBlock(block);
  return [MARKER, TITLE, '', ...FIELDS.map(([key, label]) => `- **${label}:** ${block[key] ?? NONE}`)].join('\n');
}

/** null: not a status note. Throws when it is one and cannot be read in full. */
export function parseBlock(body) {
  if (typeof body !== 'string') throw new TicketStatusError('unreadable', 'a note without text was returned');
  const text = body.replace(/\r\n/g, '\n').trim();
  if (text.startsWith(RETIRED) || !text.includes('<!-- sg-ticket-status')) return null;
  const unreadable = () => new TicketStatusError('unreadable', 'a status block on this ticket cannot be read; it does not count as free');
  const lines = text.split('\n');
  if (lines[0] !== MARKER || lines[1] !== TITLE || lines[2] !== '' || lines.length !== FIELDS.length + 3) throw unreadable();
  const block = {};
  FIELDS.forEach(([key, label], i) => {
    const prefix = `- **${label}:** `;
    if (!lines[i + 3].startsWith(prefix)) throw unreadable();
    const value = lines[i + 3].slice(prefix.length);
    block[key] = value === NONE ? null : value;
  });
  if (!/^[1-9]\d{0,8}$/.test(block.turn ?? '')) throw unreadable();
  block.turn = Number(block.turn);
  try { return checkBlock(block); } catch { throw unreadable(); }
}

/** The block that holds the ticket, its rivals of the same turn, and every live block but the first. */
export function currentBlock(notes) {
  const live = [];
  for (const note of notes) {
    if (note.system) continue;
    const block = parseBlock(note.body);
    if (block) live.push({ id: note.id, block });
  }
  live.sort((a, b) => b.block.turn - a.block.turn || a.id - b.id);
  const extra = live.slice(1);
  const rivals = extra.filter(({ block }) => block.turn === live[0].block.turn);
  // The last word of the holder before this one, which may have come after the takeover.
  return { current: live[0] ?? null, rivals, extra, before: extra[rivals.length] ?? null };
}

/** May another session take it now? Only a positive reason answers yes. */
export function pickUp(block, nowMs) {
  if (block.state === 'done') return { free: false, reason: 'done' };
  if (block.state === 'released') return { free: true, reason: 'released' };
  if (block.state === 'stuck') return { free: true, reason: 'stuck' };
  if (Number.isFinite(nowMs) && nowMs > Date.parse(block.until)) return { free: true, reason: 'no report in time' };
  return { free: false, reason: `held until ${block.until}` };
}

/** The first of these blocks that keeps other sessions out, or null. */
export const keeper = (live, nowMs) => live.find(({ block }) => !pickUp(block, nowMs).free) ?? null;

const held = (block, more = '') => new TicketStatusError('held', `${block.who} has this ticket (${block.state}, until ${block.until})${more}`);
const hoursOk = hours => need(Number.isFinite(hours) && hours > 0 && hours <= MAX_HOURS, 'invalid', `hours must be above 0 and at most ${MAX_HOURS}`);
const pick = changes => Object.fromEntries(['branch', 'commit', 'done', 'next', 'waitsFor']
  .filter(key => changes[key] !== undefined).map(key => [key, changes[key]]));

/**
 * api: { read(ticket) -> {open, nowMs, notes:[{id, body, system}]}, post(ticket, body) -> id, edit(ticket, id, body) }
 * nowMs is the server's clock, so two machines with different clocks agree on "until".
 */
export function ticketStatus(api) {
  async function look(ticket) {
    const seen = await api.read(ticket);
    need(Number.isFinite(seen.nowMs), 'unreadable', 'the server time is unknown');
    return { ...seen, ...currentBlock(seen.notes) };
  }
  /** Only for a block that this call posted itself. */
  const retireOwn = (ticket, id, by) => api.edit(ticket, id, `${RETIRED}\nStatus block retired. The current one is comment ${by}.`);

  /** basis: the blocks a take was decided on; none for a report. */
  async function settle(ticket, mine, who, basis = null) {
    const { current, extra, before } = await look(ticket);
    need(current, 'unreadable', 'the block is not on the ticket after the write');
    if (current.block.who !== who) {
      if (basis) await retireOwn(ticket, mine, current.id);
      throw held(current.block, basis ? '' : `; your report stays in your own block, comment ${mine}`);
    }
    const changed = current.id === mine && basis?.find(({ id, block }) => {
      const now = extra.find(other => other.id === id);
      return now && renderBlock(now.block) !== renderBlock(block);
    });
    if (changed) {
      await retireOwn(ticket, mine, changed.id);
      throw new TicketStatusError('held', `${changed.block.who} reported on this ticket while you took it; look with "show" and decide again`);
    }
    return { ...current, before };
  }

  return {
    look,
    async take(ticket, { who, hours, reopen = false, ...changes }) {
      hoursOk(hours);
      const { open, nowMs, current, rivals } = await look(ticket);
      need(open, 'closed', 'this ticket is closed');
      const old = current?.block ?? null;
      if (old && old.who === who && old.state !== 'done') return this.report(ticket, { ...changes, who, hours, state: 'working' });
      const basis = current ? [current, ...rivals] : [];
      const other = keeper(basis.filter(({ block }) => block.who !== who && !(block.state === 'done' && reopen)), nowMs);
      if (other) throw held(other.block);
      need(!old || old.state !== 'done' || reopen, 'held', 'this ticket is marked done; use --reopen to take it again');
      const now = stamp(nowMs);
      const block = {
        who, state: 'working', turn: (old?.turn ?? 0) + 1, since: now, reported: now, until: stamp(nowMs + hours * 3600000),
        branch: old?.branch ?? null, commit: old?.commit ?? null, done: old?.done ?? null, next: old?.next ?? null,
        waitsFor: null, from: old && old.who !== who ? old.who : null, ...pick(changes),
      };
      return settle(ticket, await api.post(ticket, renderBlock(block)), who, basis);
    },
    async report(ticket, { who, hours, state, ...changes }) {
      hoursOk(hours);
      const { nowMs, current } = await look(ticket);
      need(current, 'none', 'nobody has taken this ticket yet; take it first');
      if (current.block.who !== who) throw held(current.block);
      const next = state ?? current.block.state;
      const block = {
        ...current.block, state: next, reported: stamp(nowMs), until: stamp(nowMs + hours * 3600000),
        ...(next === 'working' ? { waitsFor: null } : {}), ...pick(changes),
      };
      await api.edit(ticket, current.id, renderBlock(block));
      return settle(ticket, current.id, who);
    },
  };
}
