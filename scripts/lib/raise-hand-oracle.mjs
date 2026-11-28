// Token oracle for check-agent-raise-hand's visible-prose parser. It renders a body with the real
// markdown-it (14, html:true — already a workspace dependency of scripts/) and answers the same
// question isCompliant asks, from the token stream instead of from a hand-written line scanner:
//   * the HEADING is an ATX h2 at level 0 whose inline text is the heading text;
//   * the SENTINEL sits in the text tokens of a top-level paragraph's inline (level 1) — never in
//     html_inline, html_block, an attribute, an image alt, a link title or code.
// Not modelled (and so out of scope for the differential): CSS visibility of a correctly parsed
// paragraph (`<span hidden>`, `<details>` collapsed, ...).
import MarkdownIt from "markdown-it";

const md = new MarkdownIt({ html: true });
const RAW = /^<(script|style|textarea|template)(?=[\s>/])/i;
const RAW_CLOSE = /^<\/(script|style|textarea|template)\s*>/i;

// Visible text of one inline token's children. A comment joins its neighbours with nothing; every
// other non-text child leaves a NUL so text either side cannot run together into a marker.
export function inlineText(children) {
  let out = "";
  let raw = false;
  for (const t of children) {
    if (t.type === "html_inline") {
      if (RAW.test(t.content)) raw = true;
      else if (RAW_CLOSE.test(t.content)) raw = false;
      out += t.content.startsWith("<!--") ? "" : "\0";
    } else if (raw) continue;
    else if (t.type === "text") out += t.content;
    else if (t.type === "softbreak" || t.type === "hardbreak") out += "\n";
    else if (t.type === "code_inline" || t.type === "image") out += "\0";
  }
  return out;
}

export function oracleCompliant(body, { HEADING, SENTINEL }) {
  const tokens = md.parse(body, {});
  const headText = HEADING.replace(/^## /, "");
  let head = false;
  let sent = false;
  for (let i = 0; i < tokens.length - 1; i++) {
    const t = tokens[i], next = tokens[i + 1];
    if (t.level !== 0 || next.type !== "inline" || next.level !== 1) continue;
    const text = inlineText(next.children);
    if (t.type === "heading_open" && t.tag === "h2" && t.markup === "##" && text === headText) head = true;
    if (t.type === "paragraph_open" && text.includes(SENTINEL)) sent = true;
  }
  return head && sent;
}
