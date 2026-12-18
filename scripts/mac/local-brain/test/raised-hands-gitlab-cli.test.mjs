// #206: the CLI applies planRaisedHandsRefresh through an injected transport. Dry-run by default, zero calls.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {run} from '../../../raised-hands-gitlab.mjs';

const SECRET = 'glpat-' + 'SECRETSECRETSECRET0123';
const md = (ids) => `# Raised hands\n\n<!-- hand-ids: ${ids.join(',')} -->\n`;
const API = 'https://gitlab.com/api/v4/projects/89699548';

function harness({issues, argv = [], markdown = md(['a', 'b'])}) {
  const calls = [];
  const lines = [];
  const transport = async (req) => {
    calls.push(req);
    const url = new URL(req.url);
    if (req.method === 'GET') return {status: 200, url: req.url, text: JSON.stringify(issues)};
    if (req.method === 'POST' && url.pathname.endsWith('/issues')) return {status: 201, url: req.url, text: JSON.stringify({iid: 99})};
    return {status: req.method === 'POST' ? 201 : 200, url: req.url, text: '{}'};
  };
  const go = () => run({argv, readMarkdown: () => markdown, transport, token: () => SECRET, out: (s) => lines.push(s)});
  return {calls, lines, go};
}

const open = (ids) => ({iid: 7, state: 'opened', labels: ['raised-hands'], description: md(ids)});

test('dry-run is the default and makes zero calls', async () => {
  const h = harness({issues: [open(['a'])]});
  assert.equal(await h.go(), 0);
  assert.equal(h.calls.length, 0);
  assert.match(h.lines.join('\n'), /dry-run/);
  assert.match(h.lines.join("\n"), /"commentOn"/);
});

test('--apply update: one GET, one PUT with the new body, one POST note per new id', async () => {
  const h = harness({issues: [open(['a'])], argv: ['--apply'], markdown: md(['a', 'b', 'c'])});
  assert.equal(await h.go(), 0);
  const by = (m) => h.calls.filter((c) => c.method === m);
  assert.equal(by('GET').length, 1);
  assert.equal(by('PUT').length, 1);
  assert.equal(by('PUT')[0].url, `${API}/issues/7`);
  assert.equal(JSON.parse(by('PUT')[0].body).description, md(['a', 'b', 'c']));
  assert.equal(by('POST').length, 2);
  for (const p of by('POST')) assert.equal(p.url, `${API}/issues/7/notes`);
  assert.deepEqual(by('POST').map((p) => JSON.parse(p.body).body.includes('b') || JSON.parse(p.body).body.includes('c')), [true, true]);
});

test('--apply create posts the issue with the label', async () => {
  const h = harness({issues: [], argv: ['--apply']});
  assert.equal(await h.go(), 0);
  const post = h.calls.find((c) => c.method === 'POST' && c.url === `${API}/issues`);
  assert.ok(post);
  assert.equal(JSON.parse(post.body).labels, 'raised-hands');
});

test('token only in the PRIVATE-TOKEN header: never in a URL, body or printed output', async () => {
  const h = harness({issues: [open(['a'])], argv: ['--apply'], markdown: md(['a', 'b'])});
  await h.go();
  for (const c of h.calls) {
    assert.equal(c.headers['PRIVATE-TOKEN'], SECRET);
    assert.ok(!c.url.includes(SECRET));
    assert.ok(!(c.body ?? '').includes(SECRET));
  }
  assert.ok(!h.lines.join('\n').includes(SECRET));
});

test('every URL stays on the gitlab.com project API', async () => {
  const h = harness({issues: [open(['a'])], argv: ['--apply'], markdown: md(['a', 'b'])});
  await h.go();
  for (const c of h.calls) assert.ok(c.url.startsWith(`${API}/`), c.url);
});

test('an HTTP failure surfaces as a non-zero exit without the token', async () => {
  const lines = [];
  const code = await run({argv: ['--apply'], readMarkdown: () => md(['a']), token: () => SECRET, out: (s) => lines.push(s),
    transport: async (r) => ({status: 500, url: r.url, text: SECRET})});
  assert.notEqual(code, 0);
  assert.ok(!lines.join('\n').includes(SECRET));
});
