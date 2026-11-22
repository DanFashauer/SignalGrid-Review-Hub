// Cases for check-agent-raise-hand's visible-prose parser, shared by its --self-test and by
// scripts/mac/local-brain/test/raise-hand-visible-clause.test.mjs so the two cannot drift.
//
// HIDDEN: text a rendered page does not show as ordinary prose; isCompliant must say false.
// VISIBLE: the same text genuinely shown; isCompliant must say true. Every hidden class has a
// visible control, because a parser that rejects everything also "passes" the hidden cases.
// Each case was measured against markdown-it@14.3.0 (html:true) as the renderer, and the token oracle
// in raise-hand-oracle.mjs re-checks every one on each run, with one stated
// exception: markdown-it prints the text of an HTML block (<div>, <pre>) raw, so those hidden cases
// are the backlog row's fail-closed choice, not a rendering fact.

export function raiseHandCases({ HEADING, SENTINEL }) {
  const H = `${HEADING}\n\n`;
  const S = `${SENTINEL} — a silent stall is the one failure this system will not tolerate.`;
  const hidden = [
    ["closing fence indented 4 spaces does not close a real fence", `${H}\`\`\`\nx\n    \`\`\`\n${S}\n\`\`\`\n`],
    ["closing fence preceded by a tab does not close a real fence", `${H}\`\`\`\nx\n\t\`\`\`\n${S}\n\`\`\`\n`],
    ["mid-line <!-- does not swallow the next fence", `${H}a <!-- b\n\`\`\`\nx --> ${S}\n\`\`\`\n`],
    ["<!-- inside inline code does not swallow the next fence", `${H}see \`<!--\` here\n\`\`\`\nx --> ${S}\n\`\`\`\n`],
    ["sentinel inside a fenced block in a blockquote", `${H}> \`\`\`\n> ${S}\n> \`\`\`\n`],
    ["sentinel in a blockquote", `${H}> ${S}\n`],
    ["sentinel lazily continuing a blockquote", `${H}> quoted\n${S}\n`],
    ["sentinel inside a fenced block in a list item", `${H}- \`\`\`\n  ${S}\n  \`\`\`\n`],
    ["sentinel in a list item", `${H}- ${S}\n`],
    ["sentinel in a <script> block", `${H}<script>\n${S}\n</script>\n`],
    ["sentinel in a <pre> block", `${H}<pre>\n${S}\n</pre>\n`],
    ["sentinel in an HTML block (<div>)", `${H}<div>\n${S}\n</div>\n`],
    ["both markers in inline code", `\`${HEADING}\` \`${SENTINEL}\`\n`],
    ["sentinel in inline code", `${H}\`${SENTINEL}\`\n`],
    ["sentinel in a multi-line inline code span", `${H}\`one\n${S}\ntwo\`\n`],
    ["sentinel in a link-reference title", `${H}[x]: /u "\n${S}\n"\n`],
    ["sentinel in a one-line link-reference title", `${H}[x]: /u "${SENTINEL}"\n`],
    ["sentinel indented 4 spaces (indented code)", `${H}    ${S}\n`],
    ["sentinel indented by a tab (indented code)", `${H}\t${S}\n`],
    ["heading indented 4 spaces", `    ${HEADING}\n\n${S}\n`],
    ["heading mid-line is not a heading", `text ${HEADING}\n\n${S}\n`],
    ["heading inside a blockquote", `> ${HEADING}\n\n${S}\n`],
    ["heading inside a list item", `- ${HEADING}\n\n${S}\n`],
    ["heading inside a fence", `\`\`\`\n${HEADING}\n\`\`\`\n\n${S}\n`],
    ["heading inside a <pre> block", `<pre>\n${HEADING}\n</pre>\n\n${S}\n`],
    ["sentinel in a link-reference title on the line after the destination", `${H}[x]: /u\n"${SENTINEL}"\n`],
    ["sentinel in a single-quoted title on the next line", `${H}[x]: /u\n'${SENTINEL}'\n`],
    ["sentinel in a parenthesised title on the next line", `${H}[x]: /u\n(${SENTINEL})\n`],
    ["sentinel in a multi-line title on the next line", `${H}[x]: /u\n"t\n${S}"\n`],
    ["text after --> on the line closing a line-start comment", `${H}<!-- x --> ${S}\n`],
    ["a hidden span after a one-line line-start comment", `${H}<!-- x --><span hidden>${SENTINEL}</span>\n`],
    ["text after --> closing a multi-line line-start comment", `${H}<!--\nx\n--> ${S}\n`],
    ["sentinel inside a tag attribute", `${H}<span title="${SENTINEL}">x</span>\n`],
    ["sentinel inside <...> as attribute names", `${H}a <${SENTINEL}> b\n`],
    ["sentinel inside a tag attribute spanning lines", `${H}a <span\ntitle="${S}">x</span>\n`],
    ["sentinel in image alt text", `${H}![${SENTINEL}](x.png)\n`],
    ["sentinel in an inline link title", `${H}[a](/u "${SENTINEL}")\n`],
    ["sentinel in a mid-line <script>", `${H}a <script>${S}</script>\n`],
    ["sentinel in an unterminated mid-line <script>", `${H}a <script>\n${S}\n`],
    ["sentinel in a mid-line <style>", `${H}a <style>${S}</style>\n`],
    ["sentinel in inline CDATA", `${H}a <![CDATA[${S}]]>\n`],
    ["sentinel in a processing instruction", `${H}a <?x ${S}?>\n`],
    ["sentinel in a declaration", `${H}a <!X ${S}>\n`],
  ];
  const visible = [
    ["closing fence indented 3 spaces closes the fence", `${H}\`\`\`\nx\n   \`\`\`\n${S}\n`],
    ["backtick opener whose info string has a backtick is not a fence, so the text after it stays visible", `${H}\`\`\`a\`b\n${S}\n`],
    ["tilde opener whose info string has a backtick is a real fence", `${H}~~~ a\`b\nx\n~~~\n${S}\n`],
    ["a 4-space-indented fence marker is code, so prose after it stays visible", `${H}    \`\`\`\n\n${S}\n`],
    ["comment closed on its own line before a fence", `${H}a <!-- b --> c\n\`\`\`\nx\n\`\`\`\n${S}\n`],
    ["inline-code <!-- then a closed fence, sentinel after", `${H}see \`<!--\` here\n\`\`\`\nx\n\`\`\`\n${S}\n`],
    ["a lone <!-- with no closer is literal text", `${H}a <!-- b\n${S}\n`],
    ["blockquote then a blank line then the sentinel", `${H}> quoted\n\n${S}\n`],
    ["fenced block in a blockquote, sentinel after the quote", `${H}> \`\`\`\n> x\n> \`\`\`\n\n${S}\n`],
    ["list item then a blank line then the sentinel", `${H}- item\n\n${S}\n`],
    ["list item then a blank line then a fenced list block, sentinel after", `${H}- \`\`\`\n  x\n  \`\`\`\n\n${S}\n`],
    ["<script> block then a blank line then the sentinel", `${H}<script>\nx\n</script>\n\n${S}\n`],
    ["<pre> block then a blank line then the sentinel", `${H}<pre>\nx\n</pre>\n\n${S}\n`],
    ["HTML block then a blank line then the sentinel", `${H}<div>\nx\n</div>\n\n${S}\n`],
    ["inline code elsewhere on the line", `${H}\`x\` ${S}\n`],
    ["a lone backtick is literal", `${H}it\`s here\n${S}\n`],
    ["inline HTML tag in prose is not an HTML block", `${H}<b>x</b> ${S}\n`],
    ["closed link-reference definition then the sentinel", `${H}[x]: /u "t"\n\n${S}\n`],
    ["bracketed text that is not a link definition stays prose", `${H}[x]: ${S}\n`],
    ["sentinel indented 3 spaces", `${H}   ${S}\n`],
    ["sentinel continuing a paragraph indented 4 spaces", `${H}intro\n    ${S}\n`],
    ["heading with a closing hash run", `## ${HEADING.slice(3)} ##\n\n${S}\n`],
    ["a blank line after the destination ends the definition, sentinel after", `${H}[x]: /u\n\n${S}\n`],
    ["escaped backtick is not a code-span opener", `${H}Use \\\` here ${SENTINEL} and \`x\`\n`],
    ["two escaped backticks around the sentinel", `${H}\\\`${SENTINEL}\\\`\n`],
    ["an ordered list starting at 2 cannot interrupt a paragraph", `${H}para\n2. ${S}\n`],
    ["an empty list item cannot interrupt a paragraph", `${H}para\n-\n${S}\n`],
    ["empty comment <!--> at line start", `${H}<!-->\n${S}\n`],
    ["empty comment <!---> at line start", `${H}<!--->\n${S}\n`],
    ["empty comment <!--> mid-line", `${H}x <!--> ${S}\n`],
    ["empty comment <!---> mid-line", `${H}x <!---> ${S}\n`],
    ["a lone <br> line after a paragraph line", `${H}intro\n<br>\n${S}\n`],
    ["a lone <br> line, then a blank line", `${H}<br>\n\n${S}\n`],
    ["inline tag around visible text", `${H}<b>${SENTINEL}</b>\n`],
    ["an inline tag with attributes before the sentinel", `${H}<a href="/u" title="t">x</a> ${S}\n`],
    ["a less-than that opens no tag is literal", `${H}1 < 2 and ${S}\n`],
    ["an escaped less-than opens no tag", `${H}\\<b ${S}\n`],
    ["image alt and link title elsewhere on the line", `${H}![alt](x.png) [a](/u "t") ${S}\n`],
    ["a closed script in a later paragraph does not hide this one", `${H}${S}\n\n<p>x</p>\n`],
  ];
  return { hidden, visible };
}
