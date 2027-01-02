#!/usr/bin/env node
// check-agent-raise-hand — every subagent definition must carry the "raise your hand"
// contract, so an agent that gets stuck SURFACES the blocker instead of failing
// silently, dropping a step, or handing back an empty/partial result as if complete.
//
//   node scripts/check-agent-raise-hand.mjs             the guard
//   node scripts/check-agent-raise-hand.mjs --self-test prove the guard can fail
//
// WHY THIS EXISTS
// --------------
// The owner's words, 2026-09-23: "All agents will never raise their hand when they get
// stuck." Measured that day: of 13 `.claude/agents/*.md`, only 5 had ANY escalation
// language and it was ad-hoc. A subagent that hits a wall — a tool it lacks, a
// dependency it cannot reach, a contradictory input, an owner-only decision, a usage
// limit, a refusal — and then returns its best guess as if it finished is the quietest
// failure in the system: the coordinator reads a confident answer and builds on sand.
//
// This is the fail-closed rule (CLAUDE.md golden rule 2) applied to an agent's OWN
// PROGRESS: an unknown/blocked STATE must tighten (surface, stop) not loosen (guess,
// proceed). It is gated the same way the code is.
//
// WHAT IS GATED
// -------------
// Every `.claude/agents/*.md` (the units the Agent tool spawns) must contain the
// canonical section — the heading and the sentinel sentence below — verbatim, so the
// contract is uniform and cannot drift into a softer paraphrase. A file missing either
// marker fails, with the exact text to paste.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isMainModule } from "./lib/is-main.mjs";
import { raiseHandCases } from "./lib/raise-hand-cases.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const AGENTS_DIR = join(repo, ".claude/agents");

// A floor: an empty or misdirected walk can never pass as "all compliant".
const FILE_FLOOR = 10;

export const HEADING = "## When you're stuck, raise your hand";
// A distinctive sentinel sentence so a reworded, weaker section cannot pass the heading
// check alone. Both must be present.
export const SENTINEL = "A raised hand is the job done right";

// The canonical clause, so the gate can PRINT exactly what a failing file must contain.
export const CLAUSE = `${HEADING}

Be fail-closed about your own progress, not only the code you inspect. If you hit a wall
you cannot clear alone — a tool or permission you lack, a dependency you cannot reach, an
input that is missing or self-contradictory, an ambiguous call that is the owner's to
make, a usage limit, or a refusal — STOP and say so plainly. Report it the way you report
a finding: what you were doing, what blocked you, exactly what you need to continue, and
who can unblock it (the owner, the other lane, a named tool). Never hand back an empty,
partial, or best-guess result as if it were complete; never silently drop a step; never
narrate past the blocker. ${SENTINEL} — a silent stall is the one failure this system
will not tolerate.`;

// Text a rendered page does not show as ordinary prose cannot satisfy the instruction contract.
// This is NOT CommonMark; it is the set of containers an author can hide a marker in, measured
// against markdown-it@14.3.3 (html:true) and checked against a token oracle (lib/raise-hand-oracle.mjs,
// run by --self-test and by the test file): fenced blocks (4+ space or tab closers do not close; a
// backtick opener whose info string has a backtick is inline code), indented code, HTML blocks
// (<script>/<pre>/<style>/<textarea>, block-level tags, lone tags, and a line-start comment, whose
// WHOLE closing line is raw HTML), blockquotes and list items (with lazy continuation; a list that
// starts at a number other than 1, or is empty, cannot interrupt a paragraph), link-reference
// definitions (a title may sit on the next line and may span lines), inline code spans (a backslash
// escapes a backtick), and inline raw HTML: comments, open/close tags with their attributes, processing
// instructions, declarations, CDATA, the text inside <script>/<style>/<textarea>/<template>, image
// alt text and an inline link title.
// Limits (kept deliberately small; each is a way to hide a sentinel this parser does NOT catch):
//   - CSS/attribute visibility of a correctly parsed paragraph: <span hidden>, style="display:none",
//     <details> collapsed, <noscript>, other raw-text-like elements not listed above.
//   - a link title that spans lines, and reference-style image alt text.
//   - a list item's content offset is approximated as "any indent", and a link-reference destination
//     on its own line is not followed.
//   - a table is recognised only by a delimiter row with the header's column count; setext headings by an underline
//     directly under a paragraph. Only an ATX heading satisfies the heading marker.
//   - a link-reference label spanning lines is followed only up to the paragraph's end.
// Nothing here claims the sentinel is outside "every container": it is outside the ones named above.

const ATX = /^#{1,6}(?:[ \t]|$)/;
const LIST = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const T1 = /^<(?:script|pre|style|textarea)(?:[ \t>]|$)/i;
const T1_END = /<\/(?:script|pre|style|textarea)>/i;
const T6 = /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[ \t]|\/?>|$)/i;
const T7 = /^(?:<[A-Za-z][A-Za-z0-9-]*(?:[ \t]+[A-Za-z_:][\w:.-]*(?:[ \t]*=[ \t]*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*[ \t]*\/?>|<\/[A-Za-z][A-Za-z0-9-]*[ \t]*>)[ \t]*$/;
// HTML block types 2-5 (comment, processing instruction, declaration, CDATA): each ends only on the line
// holding its terminator ("-->", "?>", ">", "]]>"), never at a blank line, and an unterminated one swallows
// the rest of the document. Plain substring tests, not regexps: this models markdown-it, it is not a sanitizer.
const OTHER_BLOCKS = [[/^<!--/, "-->"], [/^<\?/, "?>"], [/^<!\[CDATA\[/, "]]>"], [/^<![A-Z]/, ">"]];
// `<!x` with a small letter: markdown-it@14.3.3 opens a declaration block on it, GitHub's renderer does not. Neither
// reading is the strict one: such a block hides what stands in it, and also swallows an opener that would have hidden
// what comes after it. So isCompliant reads the body both ways, and the markers count only when both show them.
const SMALL_DECLARATION = [/^<![a-z]/, ">"];
let smallDeclarations = false;
const otherBlock = (rest) => OTHER_BLOCKS.find(([re]) => re.test(rest)) ??
  (smallDeclarations && SMALL_DECLARATION[0].test(rest) ? SMALL_DECLARATION : undefined);
const THEMATIC = /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const SETEXT = /^(?:=+|-+)[ \t]*$/;
const DELIM_ROW = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const tableCells = (l) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").length;
const TITLE_CLOSE = { '"': '"', "'": "'", "(": ")" };
// A list item that cannot interrupt a paragraph: empty, or an ordered list starting at a number other than 1.
const cannotInterrupt = (rest) => { const m = rest.match(/^(?:[-*+]|(\d{1,9})[.)])[ \t]*(.*)$/); return m[2] === "" || (m[1] !== undefined && Number(m[1]) !== 1); };
const LINKDEF = /^\[(?:[^\]\\]|\\.)+\]:[ \t]*(?:<[^<>\n]*>|\S+)(.*)$/;

// Leading columns (a tab advances to the next multiple of 4) and the text after them.
function indentOf(line) {
  let cols = 0, i = 0;
  for (; i < line.length; i++) {
    if (line[i] === " ") cols++;
    else if (line[i] === "\t") cols += 4 - (cols % 4);
    else break;
  }
  return { cols, rest: line.slice(i) };
}

function fenceOpener(rest, cols) {
  if (cols > 3) return null;
  const m = rest.match(/^(`{3,}|~{3,})(.*)$/);
  if (!m || (m[1][0] === "`" && m[2].includes("`"))) return null;
  return m[1];
}

function fenceCloses(fence, rest, cols) {
  const m = rest.match(/^(`{3,}|~{3,})[ \t]*$/);
  return cols <= 3 && m !== null && m[1][0] === fence[0] && m[1].length >= fence.length;
}

function stripContainers(rest) {
  let s = rest;
  for (;;) {
    if (s[0] === ">") s = s.slice(1).replace(/^[ \t]?/, "");
    else { const m = s.match(LIST); if (!m) return s.trim(); s = s.slice(m[0].length).trimStart(); }
  }
}

function findRun(line, from, len) {
  for (let i = from; (i = line.indexOf("`", i)) >= 0;) {
    let k = i;
    while (line[k] === "`") k++;
    if (k - i === len) return i;
    i = k;
  }
  return -1;
}

// Next `ch` at or after `from` that a backslash does not escape (an odd run of backslashes before it).
function nextUnescaped(line, ch, from) {
  for (let i = from; (i = line.indexOf(ch, i)) >= 0; i++) {
    let k = i;
    while (k > 0 && line[k - 1] === "\\") k--;
    if ((i - k) % 2 === 0) return i;
  }
  return -1;
}

// Does this line end the paragraph above it? A blank line, a fence, a heading, a blockquote, a thematic break,
// an HTML block of types 1-6, or a list item that may interrupt a paragraph.
function endsParagraph(line) {
  const { cols, rest } = indentOf(line);
  if (rest === "" || fenceOpener(rest, cols)) return true;
  if (cols >= 4) return false;
  return ATX.test(rest) || SETEXT.test(rest) || rest[0] === ">" || THEMATIC.test(rest) || T1.test(rest) || T6.test(rest) || otherBlock(rest) !== undefined ||
    (LIST.test(rest) && !cannotInterrupt(rest));
}

// Index of the last line of the paragraph that starts at line n.
function paragraphEnd(lines, n) {
  let m = n;
  while (m + 1 < lines.length && !endsParagraph(lines[m + 1])) m++;
  return m;
}

// Does `find` match on line n from `from`, or on a later line of the same paragraph?
function closerAhead(lines, n, from, find) {
  if (find(lines[n], from)) return true;
  for (let m = n + 1; m < lines.length; m++) {
    if (endsParagraph(lines[m])) return false;
    if (find(lines[m], 0)) return true;
  }
  return false;
}

// Inline raw HTML, as markdown-it@14.3.3 lib/common/html_re.mjs matches it at the start of the text:
// open tag (with attributes), close tag, comment (including the empty <!--> and <!--->), processing
// instruction, declaration, CDATA. \s spans lines inside a paragraph.
const ATTR = "(?:\\s+[a-zA-Z_:][a-zA-Z0-9:._-]*(?:\\s*=\\s*(?:[^\"'=<>`\\x00-\\x20]+|'[^']*'|\"[^\"]*\"))?)";
const INLINE_HTML = new RegExp(
  "^(?:<[A-Za-z][A-Za-z0-9\\-]*" + ATTR + "*\\s*\\/?>|<\\/[A-Za-z][A-Za-z0-9\\-]*\\s*>|<!---?>|<!--(?:[^-]|-[^-]|--[^>])*-->" +
  "|<[?][\\s\\S]*?[?]>|<![A-Za-z][^>]*>|<!\\[CDATA\\[[\\s\\S]*?\\]\\]>)");
const RAWTEXT_OPEN = /^<(script|style|textarea|template)(?=[\s>/])/i;

// Where inline HTML at lines[n][from] ends, if there is any: { line, col, text } (text is the raw HTML).
function inlineHtmlAt(lines, n, from) {
  const m = paragraphEnd(lines, n);
  const tail = [lines[n].slice(from), ...lines.slice(n + 1, m + 1)].join("\n");
  const hit = tail.match(INLINE_HTML);
  if (!hit) return null;
  const nl = hit[0].split("\n").length - 1;
  return { text: hit[0], line: n + nl, col: nl ? hit[0].length - hit[0].lastIndexOf("\n") - 1 : from + hit[0].length };
}

// Where a raw-text element's content ends: just past its closing tag, or never (it swallows the rest).
function rawTextEnd(lines, n, col, name) {
  const close = new RegExp("</" + name + "\\s*>", "i");
  for (let m = n; m < lines.length; m++) {
    const f = m === n ? col : 0;
    const hit = close.exec(lines[m].slice(f));
    if (hit) return { line: m, col: f + hit.index + hit[0].length };
    if (m > n && lines[m].trim() === "") return { line: Infinity, col: 0 };
  }
  return { line: Infinity, col: 0 };
}

// Hide image alt text (also across lines: an unclosed "![" hides text up to its "]", or to the paragraph's end,
// and only when a "]" follows in the paragraph) and a one-line inline link title: neither is shown as prose.
function hideInlineAttrs(text, st, closes) {
  if (st.alt) {
    const e = text.search(/(?<!\\)\]/);
    if (e < 0) return "";
    text = "\0" + text.slice(e + 1);
    st.alt = false;
  }
  text = text
    .replace(/!\[(?:[^\]\\]|\\.)*\]/g, "\0")
    .replace(/\]\([^()\n]*?[ \t]+(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^()\\]|\\.)*\))[ \t]*\)/g, "](\0)");
  const open = text.indexOf("![");
  if (open >= 0 && closes()) { st.alt = true; text = text.slice(0, open) + "\0"; }
  return text;
}

// One line's visible text. st.skip is { line, col } the scan resumes from (a multi-line inline HTML
// construct or raw-text element); st.code is the length of an open code span. Inline comments join
// their neighbours with NOTHING (a page shows `done<!--x-->right` as "doneright"); every other
// construct (code span, tag, PI, ...) leaves a NUL so text either side cannot run together into a marker.
function scan(lines, n, line, st) {
  const closes = () => { for (let m = n + 1; m < lines.length && !endsParagraph(lines[m]); m++) if (lines[m].includes("]")) return true; return false; };
  let out = "";
  let i = 0;
  if (st.skip) {
    if (st.skip.line > n) return out;
    i = st.skip.col;
    st.skip = null;
  }
  while (i < line.length) {
    if (st.code) {
      const j = findRun(line, i, st.code);
      if (j < 0) return hideInlineAttrs(out, st, closes);
      i = j + st.code;
      st.code = 0;
      out += "\0";
      continue;
    }
    const c = nextUnescaped(line, "<", i);
    const b = nextUnescaped(line, "`", i);
    if (c < 0 && b < 0) { out += line.slice(i); break; }
    if (b < 0 || (c >= 0 && c < b)) {
      out += line.slice(i, c);
      const h = inlineHtmlAt(lines, n, c);
      if (!h) { out += "<"; i = c + 1; continue; }
      out += h.text.startsWith("<!--") ? "" : "\0";
      const raw = h.text.match(RAWTEXT_OPEN);
      const end = raw ? rawTextEnd(lines, h.line, h.col, raw[1].toLowerCase()) : h;
      if (end.line === n) { i = end.col; continue; }
      st.skip = { line: end.line, col: end.col };
      return hideInlineAttrs(out, st, closes);
    }
    out += line.slice(i, b);
    let k = b;
    while (line[k] === "`") k++;
    if (closerAhead(lines, n, k, (l, f) => findRun(l, f, k - b) >= 0)) { st.code = k - b; } else out += line.slice(b, k);
    i = k;
  }
  return hideInlineAttrs(out, st, closes);
}

// The lines a reader sees as top-level prose. head: the line is an unindented line-start heading.
function visibleLines(body) {
  const lines = body.split(/\r\n|\n|\r/);
  const out = [];
  const st = { skip: null, code: 0, alt: false };
  let fence = "", html = null, title = "", defNext = false, container = null, lazy = false, inPara = false, table = false, paraFrom = 0, lastPush = null;
  const push = (n, line, head) => out.push({ head, text: scan(lines, n, line, st) });

  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    const { cols, rest } = indentOf(line);
    const blank = rest === "";
    // Blocks are parsed before inline text: a setext underline turns the paragraph above it into a heading, whatever
    // inline construct (code span, tag, raw-text element) was open inside it.
    if (inPara && cols < 4 && SETEXT.test(rest)) {
      for (let k = paraFrom; k < out.length; k++) out[k].text = "";
      inPara = false; st.skip = null; st.code = 0; st.alt = false;
      continue;
    }
    if (st.skip || st.code) { push(n, line, false); continue; }
    if (fence) { if (fenceCloses(fence, rest, cols)) fence = ""; continue; }
    if (html) {
      if (html.end) { if (html.end.test(line)) html = null; continue; }
      if (!blank) continue;
      html = null;
    }
    if (title) {
      if (!blank) { if (line.includes(title)) title = ""; continue; }
      title = "";
    }
    if (defNext) {
      // A link-reference title may sit on the line after the destination ("t", 't' or (t); it may span lines).
      defNext = false;
      const r = rest.trim(), closer = cols < 4 ? TITLE_CLOSE[r[0]] : undefined;
      if (closer) {
        const e = r.indexOf(closer, 1);
        if (e < 0) { title = closer; continue; }
        if (r.slice(e + 1).trim() === "") continue;
      }
    }
    if (blank) { if (container === "quote") container = null; lazy = false; inPara = false; table = false; st.alt = false; continue; }
    if (table) continue; // table body rows: cell text is never a top-level paragraph
    // A delimiter row turns the line above it
    // into a table header. Neither is a top-level paragraph, so what they swallow is hidden.
    if (cols < 4 && THEMATIC.test(rest)) { container = null; lazy = false; inPara = false; continue; }
    if (inPara && cols < 4 && lastPush?.line === n - 1 && rest.includes("|") && DELIM_ROW.test(rest) && lines[n - 1].includes("|") && tableCells(lines[n - 1]) === tableCells(rest)) {
      out[lastPush.idx].text = ""; table = true; inPara = false; continue;
    }

    const opener = fenceOpener(rest, cols);
    if (cols <= 3 && (rest[0] === ">" || (LIST.test(rest) && !(inPara && cannotInterrupt(rest))))) {
      container = rest[0] === ">" ? "quote" : "list";
      const inner = stripContainers(rest);
      lazy = inner !== "" && !fenceOpener(inner, 0) && !ATX.test(inner);
      inPara = false;
      continue;
    }
    if (container) {
      const interrupts = opener !== null || (cols < 4 && (ATX.test(rest) || T1.test(rest) || T6.test(rest) || otherBlock(rest) !== undefined));
      // A list item whose content starts on a later line makes that line a paragraph a plain line can lazily continue.
      if (container === "list" && cols >= 1) { lazy = !fenceOpener(rest, cols) && !ATX.test(rest); continue; }
      if (lazy && !interrupts) continue;
      container = null;
      lazy = false;
    }
    if (cols >= 4) { if (inPara) push(n, line, false); continue; }
    if (opener) { fence = opener; inPara = false; continue; }
    if (ATX.test(rest)) { push(n, line, cols === 0); inPara = false; continue; }
    // A line-start comment, <?, <!X or <![CDATA[ opens an HTML block that ends on the line holding its terminator;
    // the WHOLE of that line is raw HTML.
    const other = otherBlock(rest);
    if (other) { if (!rest.includes(other[1])) html = { end: { test: (l) => l.includes(other[1]) } }; inPara = false; continue; }
    if (T1.test(rest)) { if (!T1_END.test(rest.slice(1))) html = { end: T1_END }; inPara = false; continue; }
    if (T6.test(rest) || (!inPara && T7.test(rest))) { html = { end: null }; inPara = false; continue; }
    let def = !inPara && rest.match(LINKDEF), defEnd = n;
    if (!def && !inPara && rest[0] === "[" && !/(?:^|[^\\])\]/.test(rest)) {
      // A link-reference label may span lines (up to the paragraph's end): "[a" then "b]: /u ...".
      for (let m = n + 1, last = paragraphEnd(lines, n); m <= last; m++) {
        const hit = lines[m].trim().match(/^(?:[^\]\\]|\\.)*\]:[ \t]*(?:<[^<>\n]*>|\S+)(.*)$/);
        if (hit) { def = hit; defEnd = m; break; }
        if (/(?:^|[^\\])\]/.test(lines[m])) break;
      }
    }
    if (def) {
      const r = def[1].trim();
      const closer = TITLE_CLOSE[r[0]];
      if (r === "") { n = defEnd; defNext = true; inPara = false; continue; }
      if (closer) {
        const e = r.indexOf(closer, 1);
        if (e < 0) { n = defEnd; title = closer; inPara = false; continue; }
        if (r.slice(e + 1).trim() === "") { n = defEnd; inPara = false; continue; }
      }
    }
    if (!inPara) paraFrom = out.length;
    push(n, line, false);
    lastPush = { line: n, idx: out.length - 1 };
    inPara = true;
  }
  return out;
}

// The HEADING must be an unindented line-start heading and the SENTINEL must sit on a line that is
// top-level prose; text in the containers named above, fragments joined across a comment, and inline
// code do not count. (Not "outside every container": see Limits.)
export function isCompliant(body) {
  return [false, true].every((small) => {
    smallDeclarations = small;
    return showsMarkers(visibleLines(body));
  });
}
function showsMarkers(lines) {
  return lines.some((l) => l.head && l.text.replace(/[ \t]+#+[ \t]*$/, "").trimEnd() === HEADING) &&
    lines.some((l) => l.text.includes(SENTINEL));
}

// VENDORED agents (docs/agent/agent-tiers.json provenance "vendored") stay byte-identical
// to third_party/everything-claude-code/agents/ — check-agent-roster.mjs rule 5 — so the
// clause cannot be pasted into them. They inherit DR-054 from CLAUDE.md, which every
// subagent loads; this gate asserts CLAUDE.md still carries it. An agent the registry does
// not mark vendored (including an UNREGISTERED one) must carry the clause: unknown
// provenance tightens, never loosens.
function vendoredIds() {
  try {
    const reg = JSON.parse(readFileSync(join(repo, "docs/agent/agent-tiers.json"), "utf8"));
    return new Set((reg.agents ?? []).filter((a) => a.provenance === "vendored").map((a) => a.id));
  } catch { return new Set(); } // an unreadable registry exempts nobody
}
export function needsClause(file, vendored) {
  return !vendored.has(file.replace(/^.*[\\/]/, "").replace(/\.md$/, ""));
}

function agentFiles() {
  return readdirSync(AGENTS_DIR)
    .filter((f) => f.endsWith(".md"))
    .map((f) => join(AGENTS_DIR, f));
}

async function selfTest() {
  const fail = [];
  const t = (name, ok) => { if (!ok) fail.push(name); };
  t("the canonical clause is compliant", isCompliant(CLAUSE));
  t("a file with the heading but no sentinel FAILS (a reworded, weaker section)",
    isCompliant(`${HEADING}\n\nplease speak up if you feel like it.`) === false);
  t("a file with the sentinel but no heading FAILS",
    isCompliant(`## Escalation\n\n${SENTINEL}.`) === false);
  t("an empty body fails", isCompliant("") === false);
  // Hidden text never satisfies the contract (removing visibleProse, or joining comment fragments with a space, fails these).
  t("the clause inside an HTML comment FAILS", isCompliant(`<!--\n${CLAUSE}\n-->\n`) === false);
  t("the clause inside a fenced block FAILS", isCompliant("```markdown\n" + CLAUSE + "\n```\n") === false);
  t("a sentinel spliced by a comment FAILS (a rendered page shows the words run together)",
    isCompliant(`${HEADING}\n\n${SENTINEL.replace(/ (\S+)$/, "<!--x-->$1")}\n`) === false);
  t("ordinary prose after a closed comment and fence passes", isCompliant("<!-- x -->\n```\nx\n```\n" + CLAUSE + "\n") === true);
  // One case per hidden-container class (each must be false) and a visible control for each (must be true).
  const { hidden, visible } = raiseHandCases({ HEADING, SENTINEL });
  for (const [name, body] of hidden) t(`hidden: ${name}`, isCompliant(body) === false);
  for (const [name, body] of visible) t(`visible: ${name}`, isCompliant(body) === true);
  // Differential: every case, and the real clause, must get the same verdict from the markdown-it token oracle.
  const { oracleCompliant } = await import("./lib/raise-hand-oracle.mjs");
  for (const [name, body] of [...hidden, ...visible, ["the canonical clause", CLAUSE]]) {
    t(`oracle agrees: ${name}`, isCompliant(body) === oracleCompliant(body, { HEADING, SENTINEL }));
  }
  // Wide fuzz: no body the oracle calls hidden may be called compliant (fail-open). Over-rejection is allowed.
  const { fuzzBodies } = await import("./lib/raise-hand-fuzz.mjs");
  const open = fuzzBodies({ HEADING, SENTINEL }, 60000).filter((b) => isCompliant(b) && !oracleCompliant(b, { HEADING, SENTINEL }));
  t(`fuzz: no fail-open body in 60000 draws (found ${open.length}${open.length ? `, e.g. ${JSON.stringify(open[0])}` : ""})`, open.length === 0);
  // Coverage honesty: the real tree must have enough agent files to be worth gating.
  const n = agentFiles().length;
  t(`at least ${FILE_FLOOR} agent files are present (found ${n})`, n >= FILE_FLOOR);
  t("a vendored agent is exempt from pasting the clause", needsClause("/x/.claude/agents/planner.md", new Set(["planner"])) === false);
  t("an agent the registry does not mark vendored MUST carry it (unknown provenance tightens)", needsClause("/x/.claude/agents/new-hire.md", new Set(["planner"])) === true);
  t("an unreadable registry exempts nobody", needsClause("/x/.claude/agents/planner.md", new Set()) === true);
  if (fail.length) { for (const f of fail) console.error(`self-test FAIL: ${f}`); process.exit(1); }
  console.log("check-agent-raise-hand self-test: ok");
  return 0;
}

async function main() {
  if (process.argv.includes("--self-test")) process.exit(await selfTest());
  const files = agentFiles();
  if (files.length < FILE_FLOOR) {
    console.error(`check-agent-raise-hand FAIL — only ${files.length} agent file(s) found under .claude/agents (floor ${FILE_FLOOR}); the walk is wrong or the plane shrank.`);
    process.exit(1);
  }
  const vendored = vendoredIds();
  if (!readFileSync(join(repo, "CLAUDE.md"), "utf8").includes("Raise your hand when stuck (DR-054)")) {
    console.error("check-agent-raise-hand FAIL — CLAUDE.md no longer carries the DR-054 'Raise your hand when stuck' rule, so the vendored agents inherit nothing.");
    process.exit(1);
  }
  const missing = files.filter((f) => needsClause(f, vendored) && !isCompliant(readFileSync(f, "utf8"))).map((f) => f.slice(repo.length + 1));
  if (missing.length) {
    console.error(`check-agent-raise-hand FAIL — ${missing.length} agent definition(s) lack the raise-your-hand contract:\n`);
    for (const m of missing) console.error(`  ${m}`);
    console.error(`\nPaste this section (verbatim) into each:\n\n${CLAUSE}\n`);
    process.exit(1);
  }
  const own = files.filter((f) => needsClause(f, vendored)).length;
  console.log(`check-agent-raise-hand: ok — ${own} first-party agent definition(s) carry the raise-your-hand contract; ${files.length - own} vendored inherit it from CLAUDE.md (DR-054)`);
}

if (isMainModule(process.argv[1], import.meta.url)) await main();
