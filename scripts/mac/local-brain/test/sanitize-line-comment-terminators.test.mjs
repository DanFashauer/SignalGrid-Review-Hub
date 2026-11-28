import test from 'node:test';
import assert from 'node:assert/strict';
import {sanitize} from '../../../lib/sanitize.mjs';

// A JavaScript `//` comment ends at the first line terminator: LF, CR, U+2028 or U+2029. sanitize must mask the
// comment, keep the terminator at its original offset, and leave the live statement after it visible. Synthetic only.
const COMMENT = '// note: hidden text';
const LIVE = 'const live = 1;';
const CASES = {
  LF: '\n',
  CRLF: '\r\n',
  CR: '\r',
  'U+2028': ' ',
  'U+2029': ' ',
};

for (const [name, sep] of Object.entries(CASES)) {
  const src = `const before = 0; ${COMMENT}${sep}${LIVE}\nconst tail = 2;\n`;
  const commentStart = src.indexOf('//');
  const sepStart = src.indexOf(sep, commentStart);
  test(`${name}: length unchanged and terminator kept at its original offset`, () => {
    const out = sanitize(src);
    assert.equal(out.length, src.length);
    assert.equal(out.slice(sepStart, sepStart + sep.length), sep);
  });
  test(`${name}: live statement after the terminator is preserved at the same offset`, () => {
    const out = sanitize(src);
    const liveStart = sepStart + sep.length;
    assert.equal(out.slice(liveStart), src.slice(liveStart));
    assert.ok(out.includes(LIVE));
  });
  test(`${name}: the comment itself is masked`, () => {
    const out = sanitize(src);
    assert.equal(out.slice(commentStart, sepStart), ' '.repeat(sepStart - commentStart));
    assert.ok(!out.includes('hidden'));
  });
}

test('comment at EOF with no terminator is fully masked', () => {
  const src = `${LIVE} // trailing`;
  const out = sanitize(src);
  assert.equal(out.length, src.length);
  assert.equal(out, `${LIVE}${' '.repeat(src.length - LIVE.length)}`);
});
