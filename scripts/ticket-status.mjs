#!/usr/bin/env node
/**
 * Read or write the status of a ticket on the private GitHub ticket board.
 *
 *   node scripts/ticket-status.mjs show   <ticket>
 *   node scripts/ticket-status.mjs take   <ticket> --who <lane>/<session-id> [--next "..."] [--reopen]
 *   node scripts/ticket-status.mjs report <ticket> --who <lane>/<session-id> [--state working|waiting|stuck|released|done]
 *        [--branch <name>] [--commit <40 characters>] [--done "..."] [--next "..."] [--waits-for "..."] [--hours 2]
 *
 * SIGNALGRID_TICKET_REPO names the board as owner/name. There is no default. A board that
 * GitHub does not positively report as private is refused before anything is read or written,
 * because tickets hold content that must not reach the public code repository.
 *
 * Exit 0: done. 1: error, nothing may be assumed. 3: another session has the ticket.
 * GitHub is reached through `gh api`, which keeps its own sign-in; no key passes through here.
 */
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { isMainModule } from './lib/is-main.mjs';
import { keeper, pickUp, renderBlock, ticketStatus, TicketStatusError } from './lib/ticket-status.mjs';

const MAX_PAGES = 20;
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/;

/** One `gh api` call; returns its raw output with the response headers, or null when gh gave none. */
function runGh(args, input) {
  const result = spawnSync('gh', args, { input, encoding: 'utf8', timeout: 30000, maxBuffer: 64 * 1024 * 1024 });
  return result.error || typeof result.stdout !== 'string' ? null : result.stdout;
}

export function gitHubNotes({ repo, gh = runGh }) {
  if (typeof repo !== 'string' || !REPO.test(repo)) throw new TicketStatusError('setup', 'SIGNALGRID_TICKET_REPO is missing; write owner/name of the private ticket board');
  function call(method, path, body) {
    const raw = gh(['api', '-i', '-X', method, `repos/${repo}${path}`, ...(body === undefined ? [] : ['--input', '-'])],
      body === undefined ? undefined : JSON.stringify({ body }));
    const [, status, rest] = /^HTTP\/[\d.]+ (\d{3})[^\n]*\n([\s\S]*)$/.exec(raw?.replace(/\r\n/g, '\n') ?? '') ?? [];
    if (!status) throw new TicketStatusError('network', `no answer from GitHub${method === 'GET' ? '' : '; the write may have happened, look with "show"'}`);
    if (!status.startsWith('2')) throw new TicketStatusError('refused', `GitHub answered ${status}`);
    const cut = rest.indexOf('\n\n');
    const headers = new Map(rest.slice(0, Math.max(cut, 0)).split('\n').map(line => {
      const colon = line.indexOf(':');
      return [line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim()];
    }));
    try { return { data: JSON.parse(rest.slice(cut + 2)), headers }; } catch {
      throw new TicketStatusError('unreadable', 'the answer from GitHub cannot be read');
    }
  }
  function requirePrivate() {
    const { data } = call('GET', '');
    if (data?.private !== true || data.visibility === 'public' || String(data.full_name).toLowerCase() !== repo.toLowerCase())
      throw new TicketStatusError('public', `${repo} is not confirmed as private; nothing was written`);
  }
  return {
    async read(ticket) {
      requirePrivate();
      const { data: issue } = call('GET', `/issues/${ticket}`);
      if (issue?.number !== ticket) throw new TicketStatusError('unreadable', 'GitHub returned a different ticket');
      if (issue.pull_request) throw new TicketStatusError('invalid', `#${ticket} is a pull request, not a ticket`);
      const notes = [];
      let nowMs = NaN, more = true;
      for (let page = 1; more; page += 1) {
        // A block on an unread page could be the current one, so a cut-off list is an error.
        if (page > MAX_PAGES) throw new TicketStatusError('unreadable', `more than ${MAX_PAGES * 100} comments on this ticket`);
        const { data, headers } = call('GET', `/issues/${ticket}/comments?per_page=100&page=${page}`);
        if (!Array.isArray(data)) throw new TicketStatusError('unreadable', 'the list of comments is incomplete');
        for (const note of data) {
          if (!Number.isSafeInteger(note?.id) || typeof note.body !== 'string') throw new TicketStatusError('unreadable', 'a comment cannot be read');
          notes.push({ id: note.id, body: note.body, system: false });
        }
        nowMs = Date.parse(headers.get('date') ?? '');
        more = /rel="next"/.test(headers.get('link') ?? '');
      }
      // The ticket carries its own count, so a page that was lost on the way does not read as "free".
      if (!Number.isSafeInteger(issue.comments) || notes.length < issue.comments) throw new TicketStatusError('unreadable', 'the list of comments is incomplete');
      return { open: issue.state === 'open', nowMs, notes };
    },
    async post(ticket, body) {
      const { data } = call('POST', `/issues/${ticket}/comments`, body);
      if (!Number.isSafeInteger(data?.id)) throw new TicketStatusError('unreadable', 'GitHub did not confirm the new comment');
      return data.id;
    },
    async edit(_ticket, id, body) { call('PATCH', `/issues/comments/${id}`, body); },
  };
}

const beforeLine = ({ id, block }) => `Before: ${block.who}, ${block.state}, last report ${block.reported}, `
  + `commit ${block.commit ?? 'none'}, done: ${block.done ?? 'none'} (comment ${id})`;

export async function main(argv, { env = process.env, gh, print = console.log } = {}) {
  try {
    const text = { type: 'string' };
    const { values, positionals } = parseArgs({
      args: argv, allowPositionals: true, strict: true,
      options: {
        who: text, state: text, branch: text, commit: text, done: text, next: text, 'waits-for': text, hours: text,
        reopen: { type: 'boolean' },
      },
    });
    const [command, ticket] = positionals;
    if (positionals.length !== 2 || !['show', 'take', 'report'].includes(command) || !/^[1-9]\d{0,8}$/.test(ticket))
      throw new TicketStatusError('usage', 'write: show|take|report <ticket number>; the options are at the top of scripts/ticket-status.mjs');
    if (command === 'take' && values.state) throw new TicketStatusError('usage', 'take always starts as working; use report for another state');
    const number = Number(ticket);
    const board = ticketStatus(gitHubNotes({ repo: env.SIGNALGRID_TICKET_REPO, gh }));
    if (command === 'show') {
      const { open, nowMs, current, rivals, before } = await board.look(number);
      print(`#${number} is ${open ? 'open' : 'closed'}`);
      if (!current) print('No status block. Nobody has taken it with this command.');
      else {
        print(renderBlock(current.block).split('\n').slice(3).join('\n'));
        const other = keeper([current, ...rivals], nowMs);
        const { free, reason } = pickUp((other ?? current).block, nowMs);
        print(`Another session may take it: ${open && free ? 'yes' : 'no'} (${open ? reason : 'closed'})`);
      }
      if (rivals.length) print(`Note: ${rivals.length} more block(s) with the same turn (${rivals.map(({ block }) => `${block.who}, ${block.state}`).join('; ')}).`);
      if (before) print(beforeLine(before));
      return 0;
    }
    if (!values.who) throw new TicketStatusError('usage', '--who <lane>/<session-id> is missing');
    const { id, block, before } = await board[command](number, {
      who: values.who, state: values.state, hours: values.hours === undefined ? 2 : Number(values.hours),
      branch: values.branch, commit: values.commit, done: values.done, next: values.next, waitsFor: values['waits-for'],
      reopen: values.reopen,
    });
    print(`#${number}: ${block.state}, ${block.who}, until ${block.until} (comment ${id})`);
    if (before) print(beforeLine(before));
    return 0;
  } catch (error) {
    const known = error instanceof TicketStatusError || String(error?.code).startsWith('ERR_PARSE_ARGS');
    print(`ticket-status: ${known ? error.message : 'unexpected error'}`);
    return error?.code === 'held' ? 3 : 1;
  }
}

if (isMainModule(process.argv[1], import.meta.url)) process.exitCode = await main(process.argv.slice(2));
