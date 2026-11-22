import assert from "node:assert/strict";
import test from "node:test";
import { CLAUSE, HEADING, SENTINEL, isCompliant } from "../../../check-agent-raise-hand.mjs";
import { raiseHandCases } from "../../../lib/raise-hand-cases.mjs";
import { oracleCompliant } from "../../../lib/raise-hand-oracle.mjs";

// These regressions catch a compliance check that counts hidden clause text.
test("accepts the clause as ordinary prose", () => {
  assert.equal(isCompliant(CLAUSE), true);
});

test("rejects prose without the clause", () => {
  assert.equal(isCompliant("# Agent\n\nPerform the assigned work.\n"), false);
});

test("rejects the clause inside an HTML comment", () => {
  assert.equal(isCompliant(`<!--\n${CLAUSE}\n-->\n`), false);
});

test("rejects the clause after an unterminated HTML comment", () => {
  assert.equal(isCompliant(`# Agent\n\n<!--\n${CLAUSE}\n`), false);
});

test("accepts ordinary prose following a closed HTML comment", () => {
  assert.equal(isCompliant(`<!-- example -->\n\n${CLAUSE}\n`), true);
});

for (const fence of ["```", "~~~", "````", "~~~~"]) {
  test(`rejects the clause inside a ${fence} fence`, () => {
    assert.equal(isCompliant(`${fence}markdown\n${CLAUSE}\n${fence}\n`), false);
  });

  test(`rejects the clause after an unterminated ${fence} fence`, () => {
    assert.equal(isCompliant(`${fence}\n${CLAUSE}\n`), false);
  });

  test(`accepts ordinary prose following a closed ${fence} fence`, () => {
    assert.equal(isCompliant(`${fence}\nexample\n${fence}\n\n${CLAUSE}\n`), true);
  });

  test(`accepts ordinary prose after a closed comment and ${fence} fence`, () => {
    assert.equal(isCompliant(`<!-- example -->\n${fence}\nsample\n${fence}\n${CLAUSE}\n`), true);
  });
}

test("a shorter fence does not end a longer fenced block", () => {
  assert.equal(isCompliant(`\`\`\`\`\nexample\n\`\`\`\n${CLAUSE}\n`), false);
});

test("a fence with a different marker does not end the block", () => {
  assert.equal(isCompliant(`~~~\nexample\n\`\`\`\n${CLAUSE}\n`), false);
});

test("a fence inside an HTML comment does not hide later prose", () => {
  assert.equal(isCompliant(`<!--\n\`\`\`\n-->\n${CLAUSE}\n`), true);
});

test("an HTML comment opener inside a fence does not hide later prose", () => {
  assert.equal(isCompliant(`~~~\n<!--\n~~~\n${CLAUSE}\n`), true);
});

test("a comment between two words never joins them into a marker", () => {
  const spliced = SENTINEL.replace(/ (\S+)$/, "<!--x-->$1");
  assert.notEqual(spliced, SENTINEL);
  assert.equal(isCompliant(`${HEADING}\n\n${spliced}\n`), false);
});

test("a comment that replaces a space keeps the words apart", () => {
  const split = SENTINEL.replace(/ (\S+)$/, " <!--x-->$1");
  assert.equal(isCompliant(`${HEADING}\n\n${split}\n`), true);
});

// One case per hidden-container class (rejected) and a visible control for each (accepted).
const { hidden, visible } = raiseHandCases({ HEADING, SENTINEL });
for (const [name, body] of hidden) {
  test(`rejects: ${name}`, () => assert.equal(isCompliant(body), false));
}
for (const [name, body] of visible) {
  test(`accepts: ${name}`, () => assert.equal(isCompliant(body), true));
}

// Differential: the hand-written scanner must agree with a markdown-it 14 token oracle (an ATX h2 at
// level 0 and the sentinel in the text tokens of a top-level paragraph, never in html_inline,
// html_block, an attribute, an image alt or a link title) on every case and on the clause itself.
for (const [name, body] of [...hidden, ...visible, ["the canonical clause", CLAUSE]]) {
  test(`oracle agrees: ${name}`, () => {
    assert.equal(isCompliant(body), oracleCompliant(body, { HEADING, SENTINEL }));
  });
}

test("the oracle itself labels every case as its list says", () => {
  for (const [name, body] of hidden) assert.equal(oracleCompliant(body, { HEADING, SENTINEL }), false, name);
  for (const [name, body] of visible) assert.equal(oracleCompliant(body, { HEADING, SENTINEL }), true, name);
});
