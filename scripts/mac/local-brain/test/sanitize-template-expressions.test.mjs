import test from 'node:test';
import assert from 'node:assert/strict';
import {sanitize} from '../../../lib/sanitize.mjs';

const lfOffsets = (s) => [...s].flatMap((ch, i) => (ch === '\n' ? [i] : []));

test('live NaN-guard interpolation survives, like the same expression outside a template', () => {
  const ordinary = sanitize('const ok = !Number.isNaN(exp) && exp <= now;');
  const templ = sanitize('const rendered = `expiry ${!Number.isNaN(exp) && exp <= now}`;');
  assert.match(ordinary, /!Number\.isNaN\(exp\) && exp <= now/);
  assert.match(templ, /\$\{!Number\.isNaN\(exp\) && exp <= now\}/);
  assert.ok(!/expiry/.test(templ), 'template prose must stay masked');
});

test('plain template prose is inert, offsets preserved', () => {
  const src = 'const t = `Number.isNaN(x) && y`;';
  const out = sanitize(src);
  assert.ok(!/isNaN/.test(out));
  assert.equal(out.length, src.length);
});

test('escaped interpolation stays inert', () => {
  const out = sanitize('const t = `a \\${Number.isNaN(x)} b`;');
  assert.ok(!/isNaN/.test(out), out);
});

test('multiple interpolations keep expressions and mask text between', () => {
  const out = sanitize('x = `aa ${one(1)} bb ${two(2)} cc`;');
  assert.match(out, /\$\{one\(1\)\}/);
  assert.match(out, /\$\{two\(2\)\}/);
  assert.ok(!/aa|bb|cc/.test(out), out);
});

test('nested expression braces do not end the interpolation early', () => {
  const out = sanitize('x = `p ${ {a: f({b: 1})}.a } q ${z}`;');
  assert.match(out, /\{a: f\(\{b: 1\}\)\}\.a/);
  assert.match(out, /\$\{z\}/);
  assert.ok(!/ p | q /.test(out), out);
});

test('nested templates: inner expression visible, inner prose masked', () => {
  const out = sanitize('x = `outer ${ `inner ${deep(1)} words` } tail`;');
  assert.match(out, /deep\(1\)/);
  assert.ok(!/outer|inner|words|tail/.test(out), out);
});

test('quoted strings and comments inside an expression follow ordinary rules', () => {
  const out = sanitize('x = `a ${ f("}secret", /* c } */ g) } b`;\nafter = 1;');
  assert.match(out, /f\(/);
  assert.match(out, /g\)/);
  assert.ok(!/secret|\bc\b/.test(out), out);
  assert.match(out, /after = 1;/);
});

test('offsets and LFs preserved through multiline templates and interpolations', () => {
  const src = 'a = `l1\nl2 ${f(\n1)}\nl3`;\nb = 2;\n';
  const out = sanitize(src);
  assert.equal(out.length, src.length);
  assert.deepEqual(lfOffsets(out), lfOffsets(src));
  assert.match(out, /f\(\n1\)/);
});

test('backslash line continuation in quoted strings still keeps LF and masks (#2219 control)', () => {
  const src = "a = 'one\\\ntwo';\nb = 1;";
  const out = sanitize(src);
  assert.deepEqual(lfOffsets(out), lfOffsets(src));
  assert.ok(!/one|two/.test(out));
  assert.match(out, /b = 1;/);
});

test('malformed EOF: no synthesized closers, length preserved', () => {
  for (const src of ['x = `a ${f(1)', 'x = `a ${f(1) tail', 'x = `unterminated text', 'x = `a ${ `b ${c}']) {
    const out = sanitize(src);
    assert.equal(out.length, src.length, src);
    assert.ok(!out.endsWith('`') || src.endsWith('`'), src);
    assert.ok(!out.endsWith('}') || src.endsWith('}'), src);
  }
});

// #2599 review (Codex P2): a regex literal's `{` inside an interpolation must not count as an
// expression brace, or the interpolation never closes and every later line is masked from the gates.
test('regex literal with a brace inside an interpolation does not mask later code', () => {
  const out = sanitize('const s = `${/[{]/.test(v)}`;\nif (!Number.isNaN(exp) && exp <= now) return null;\n');
  assert.match(out, /if \(!Number\.isNaN\(exp\) && exp <= now\) return null;/);
});

test('regex literals holding quotes or backticks inside an interpolation do not open a string or template', () => {
  const out = sanitize('const m = `${s.replace(/["`\']/g, "")}`;\nif (!Number.isNaN(exp) && exp <= now) return null;\n');
  assert.match(out, /if \(!Number\.isNaN\(exp\) && exp <= now\) return null;/);
  const brace = sanitize('const m = `${(/}/).test(s)}`;\nafter = 1;\n');
  assert.match(brace, /after = 1;/);
});

test('division is not read as a regex literal', () => {
  const src = 'a = b / c; d = (e) / f / g[0] / h;\nlast = 1;\n';
  assert.equal(sanitize(src), src);
  const t = sanitize('x = `${a / b} t ${c / d}`;\ny = 1;\n');
  assert.match(t, /\$\{a \/ b\}/);
  assert.match(t, /\$\{c \/ d\}/);
  assert.match(t, /y = 1;/);
});

// #2599 review (Codex P2, second): division after a postfix ++/-- must not open a regex that then
// swallows a quote and desynchronises every later line.
test('division after a postfix increment or decrement is not a regex', () => {
  const src = 'const ratio = count++ / total; const path = "a/b";\nif (!Number.isNaN(exp) && exp <= now) return null;\n';
  assert.match(sanitize(src), /if \(!Number\.isNaN\(exp\) && exp <= now\) return null;/);
  const dec = sanitize('const r = n-- / d; const s = \'x/y\';\nafter = 1;\n');
  assert.match(dec, /after = 1;/);
});

// #2599 review (Codex P2, third): a slash after a closing object-literal brace is division. Outside a
// template no regex is recognised at all, so the walk is exactly mainline's.
test('division after an object literal is not a regex, inside or outside a template', () => {
  const src = 'const ratio = { valueOf: () => 1 } / total; const path = "a/b";\nif (!Number.isNaN(exp) && exp <= now) return null;\n';
  assert.match(sanitize(src), /if \(!Number\.isNaN\(exp\) && exp <= now\) return null;/);
  const t = sanitize('x = `${ {a: 1}.a / 2 } and ${ ({b: 2}) / c }`; const p = "a/b";\nafter = 1;\n');
  assert.match(t, /after = 1;/);
});

// #2599 review (Codex P2, fourth): a keyword used as a member name is an operand. Keywords no longer
// open a regex at all; only punctuation after which division is invalid JavaScript does.
test('a keyword-named member before a slash is division, not a regex', () => {
  const src = 'const s = `${obj.return / total} a/b`;\nif (!Number.isNaN(exp) && exp <= now) return null;\n';
  assert.match(sanitize(src), /if \(!Number\.isNaN\(exp\) && exp <= now\) return null;/);
  const t = sanitize('x = `${a.typeof / 2} ${b.in / 3} ${c.of / 4}`; const p = "a/b";\nafter = 1;\n');
  assert.match(t, /after = 1;/);
});
