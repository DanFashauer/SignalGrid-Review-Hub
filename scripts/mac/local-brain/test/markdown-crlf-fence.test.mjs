import test from 'node:test';
import assert from 'node:assert/strict';
import {fenceRanges, fencedLineFlags, maskNonProse} from '../../../lib/markdown-scope.mjs';

// #2588: fenceRanges split on LF left a terminal CR on each CRLF line, so a backtick or tilde fence was never
// recognised and an example link inside a CRLF code block was read as prose. CommonMark 0.31.2 §2.1: CR LF is a
// line ending, not line content. LF behaviour, ranges, line numbers, text length and LF offsets must not change.
const lfOffsets = (s) => [...s].flatMap((ch, i) => (ch === '\n' ? [i] : []));
const shape = (input, out) => {
  assert.equal(out.length, input.length, 'length changed');
  assert.deepEqual(lfOffsets(out), lfOffsets(input), 'an LF moved');
};
const crlf = (s) => s.replace(/\n/g, '\r\n');

for (const fence of ['```', '~~~', '````', '~~~~']) {
  const lf = `before\n${fence}\n[example](docs/HIDDEN.md)\n${fence}\nafter [real](docs/REAL.md)\n`;
  const cr = crlf(lf);

  test(`CRLF ${fence} fence: fenceRanges matches the LF ranges`, () => {
    assert.deepEqual(fenceRanges(cr.split('\n')), fenceRanges(lf.split('\n')));
    assert.deepEqual(fenceRanges(cr.split('\n')), [{start: 1, end: 3, closed: true}]);
  });

  test(`CRLF ${fence} fence: fencedLineFlags matches LF`, () => {
    assert.deepEqual(fencedLineFlags(cr.split('\n')), fencedLineFlags(lf.split('\n')));
  });

  test(`CRLF ${fence} fence: the example link is masked, the real link stays prose`, () => {
    const out = maskNonProse(cr);
    shape(cr, out);
    assert.ok(!out.includes('docs/HIDDEN.md'), `hidden link leaked: ${JSON.stringify(out)}`);
    assert.ok(out.includes('[real](docs/REAL.md)'), `real link lost: ${JSON.stringify(out)}`);
  });

  test(`LF ${fence} control: unchanged behaviour`, () => {
    const out = maskNonProse(lf);
    shape(lf, out);
    assert.ok(!out.includes('docs/HIDDEN.md'));
    assert.ok(out.includes('[real](docs/REAL.md)'));
  });
}

test('CRLF unclosed fence: treatUnclosedAsFence is honoured exactly as for LF', () => {
  const lf = 'a\n```\n[x](docs/X.md)\n';
  const cr = crlf(lf);
  assert.deepEqual(fenceRanges(cr.split('\n')), fenceRanges(lf.split('\n')));
  assert.deepEqual(fencedLineFlags(cr.split('\n'), {treatUnclosedAsFence: false}), fencedLineFlags(lf.split('\n'), {treatUnclosedAsFence: false}));
  assert.ok(!maskNonProse(cr).includes('docs/X.md'));
  assert.ok(maskNonProse(cr, {treatUnclosedAsFence: false}).includes('docs/X.md') === maskNonProse(lf, {treatUnclosedAsFence: false}).includes('docs/X.md'));
});

test('CRLF closer with trailing text does not close the fence (same as LF)', () => {
  const lf = '```\n```x\n[x](docs/X.md)\n```\n';
  assert.deepEqual(fenceRanges(crlf(lf).split('\n')), fenceRanges(lf.split('\n')));
});

test('a backtick fence info string with a backtick is still not a fence under CRLF', () => {
  const lf = '```a`b\n[x](docs/X.md)\n';
  assert.deepEqual(fenceRanges(crlf(lf).split('\n')), fenceRanges(lf.split('\n')));
  assert.deepEqual(fenceRanges(crlf(lf).split('\n')), []);
});
