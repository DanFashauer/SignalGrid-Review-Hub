// Deterministic fuzz bodies for check-agent-raise-hand's parser. A fixed-seed LCG picks 1-5 lines from a wide
// fragment set (block starters, terminators, table/setext/list/quote shapes, inline HTML, links, code spans),
// so the differential against the markdown-it oracle does not only cover the fragments its author thought of.
// Every body starts with the HEADING; bodies with no sentinel line are skipped.

export function fuzzBodies({ HEADING, SENTINEL }, iterations, seed = 12345) {
  const F = ["", "", "", "intro", "text", SENTINEL, SENTINEL, SENTINEL, `x ${SENTINEL}`, `${SENTINEL} y`,
    "<?php", "<?", "<?-- c", "?>", "<!DOCTYPE html", "<!A", ">", "<![CDATA[", "]]>", "<[CDATA[", "<!-- c", "-->", "<!-- c -->", "<!-->", "<!--->", "--!>",
    "[a", "b]: /u", "[a]: /u", '[x]: /u "t"', '"t"', "'t'", "(t)", '"t', 't"', "![a", "](x.png)", "![a](x.png)", "[l](/u)", '[l](/u "t")',
    "---", "===", "-", "- a", "* a", "1. a", "2. a", "> q", ">", "    code", "\tcode", "```", "~~~", "````", "`", "``", "\\`", "a`b", "`c`",
    "| h | i |", "|---|---|", "| a | b |", "a|b", "-|-", ":-:|-:", "<div>", "</div>", "<br>", "<br/>", "<p>", "</p>", "<b>", "</b>",
    "<span hidden>", "</span>", "<script>", "</script>", "<style>", "</style>", "<pre>", "</pre>", "<textarea>", "</textarea>", "<template>",
    "<details>", "</details>", "<a href=x>", '<a title="t">', "<a", 'title="t">', "<x y", "# h", "## h", "## h ##", "***", "* * *", "- - -",
    "<hr>", "&amp;", "\\<b>", "<!x>", "<!1>", "<? ?>", "<h1>t</h1>", "[^1]: n", "[^1]", "{{x}}", "$$"];
  let s = seed;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
  const bodies = [];
  for (let i = 0; i < iterations; i++) {
    const lines = Array.from({ length: 1 + Math.floor(rnd() * 5) }, () => F[Math.floor(rnd() * F.length)]);
    if (lines.some((l) => l.includes(SENTINEL))) bodies.push(`${HEADING}\n${lines.join("\n")}\n`);
  }
  return bodies;
}
