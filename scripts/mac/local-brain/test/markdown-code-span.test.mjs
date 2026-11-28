import test from 'node:test';
import assert from 'node:assert/strict';
import {maskNonProse} from '../../../lib/markdown-scope.mjs';

// #2585: a closed inline code span with double-backtick delimiters must mask its content, including an example link
// placed before an interior single backtick (CommonMark 0.31.2 §6.1: a span closes on a backtick string of the SAME
// length). Current mainline already masks these cases (verified before this test was added); this file locks that
// behaviour so a regression in the span pass is caught.
const lfOffsets = (s) => [...s].flatMap((ch, i) => (ch === '\n' ? [i] : []));
const shape = (input, out) => {
  assert.equal(out.length, input.length, 'length changed');
  assert.deepEqual(lfOffsets(out), lfOffsets(input), 'an LF moved');
};

test('double-backtick span masks an example link before a lone interior backtick', () => {
  const input = 'see `` [example](docs/HIDDEN.md) ` tail `` and [real](docs/REAL.md)\n';
  const out = maskNonProse(input);
  shape(input, out);
  assert.ok(!out.includes('docs/HIDDEN.md'), JSON.stringify(out));
  assert.ok(out.includes('[real](docs/REAL.md)'), JSON.stringify(out));
});

test('double-backtick span masks an example link before an interior single pair', () => {
  const input = '`` [example](docs/HIDDEN.md) `x` `` then [real](docs/REAL.md)\n';
  const out = maskNonProse(input);
  shape(input, out);
  assert.ok(!out.includes('docs/HIDDEN.md'), JSON.stringify(out));
  assert.ok(out.includes('[real](docs/REAL.md)'), JSON.stringify(out));
});

test('control: an ordinary single-backtick span is masked', () => {
  const input = 'x `[example](docs/HIDDEN.md)` [real](docs/REAL.md)\n';
  const out = maskNonProse(input);
  shape(input, out);
  assert.ok(!out.includes('docs/HIDDEN.md'));
  assert.ok(out.includes('[real](docs/REAL.md)'));
});

test('control: an ordinary double-backtick span is masked', () => {
  const input = 'x ``[example](docs/HIDDEN.md)`` [real](docs/REAL.md)\n';
  const out = maskNonProse(input);
  shape(input, out);
  assert.ok(!out.includes('docs/HIDDEN.md'));
  assert.ok(out.includes('[real](docs/REAL.md)'));
});

test('control: a real prose link with no code span stays prose', () => {
  const input = 'read [real](docs/REAL.md) now\n';
  assert.equal(maskNonProse(input), input);
});

test('control: an unclosed double-backtick run is literal, so a following link stays prose', () => {
  const input = 'x `` [real](docs/REAL.md)\n';
  const out = maskNonProse(input);
  shape(input, out);
  assert.ok(out.includes('[real](docs/REAL.md)'), JSON.stringify(out));
});

test('control: two spans on one line are each masked and prose between them stays', () => {
  const input = '`[a](docs/A.md)` mid [real](docs/REAL.md) `` [b](docs/B.md) ` ``\n';
  const out = maskNonProse(input);
  shape(input, out);
  assert.ok(!out.includes('docs/A.md') && !out.includes('docs/B.md'), JSON.stringify(out));
  assert.ok(out.includes('[real](docs/REAL.md)'), JSON.stringify(out));
});
