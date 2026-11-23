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
