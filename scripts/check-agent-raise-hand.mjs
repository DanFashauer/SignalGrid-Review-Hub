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
// This is NOT CommonMark; it is the small set of containers an author can hide a marker in,
// measured against markdown-it@14.3.0 (html:true): fenced blocks (4+ space or tab closers do not
// close; a backtick opener whose info string has a backtick is inline code), indented code, HTML
// comments (line-start = block, mid-line = inline, neither inside inline code), blockquotes and list
// items (with lazy continuation), HTML blocks (<script>/<pre>/<style>/<textarea>, block-level tags,
// lone tags), link-reference definitions (a title may span lines) and inline code spans.
// Limits (kept deliberately small): a list item's content offset is approximated as "any indent",
// and a link-reference destination on its own line is not followed.

const ATX = /^#{1,6}(?:[ \t]|$)/;
const LIST = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const T1 = /^<(?:script|pre|style|textarea)(?:[ \t>]|$)/i;
const T1_END = /<\/(?:script|pre|style|textarea)>/i;
const T6 = /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[ \t]|\/?>|$)/i;
const T7 = /^(?:<[A-Za-z][A-Za-z0-9-]*(?:[ \t]+[A-Za-z_:][\w:.-]*(?:[ \t]*=[ \t]*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*[ \t]*\/?>|<\/[A-Za-z][A-Za-z0-9-]*[ \t]*>)[ \t]*$/;
const T_OTHER = /^<[?!](?!--)/;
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

// Does `find` match on line n from `from`, or on a later line of the same paragraph?
function closerAhead(lines, n, from, find) {
  if (find(lines[n], from)) return true;
  for (let m = n + 1; m < lines.length; m++) {
    const { cols, rest } = indentOf(lines[m]);
    if (rest === "" || fenceOpener(rest, cols) || (cols < 4 && ATX.test(rest))) return false;
    if (find(lines[m], 0)) return true;
  }
  return false;
}

// One line's visible text. st.comment is "hard" (line-start block, ends only at -->) or "soft"
// (inline, entered only if a --> follows in the paragraph); st.code is the length of an open code span.
// A comment fragment joins to its neighbours with NOTHING (a page shows `done<!--x-->right` as
// "doneright"); a code span leaves a NUL so text either side cannot run together into a marker.
function scan(lines, n, line, st, blockStart) {
  let out = "";
  let i = 0;
  while (i < line.length) {
    if (st.comment) {
      const e = line.indexOf("-->", i);
      if (e < 0) return out;
      i = e + 3;
      st.comment = null;
      continue;
    }
    if (st.code) {
      const j = findRun(line, i, st.code);
      if (j < 0) return out;
      i = j + st.code;
      st.code = 0;
      out += "\0";
      continue;
    }
    const c = line.indexOf("<!--", i);
    const b = line.indexOf("`", i);
    if (c < 0 && b < 0) { out += line.slice(i); break; }
    if (b < 0 || (c >= 0 && c < b)) {
      out += line.slice(i, c);
      if (c === blockStart || closerAhead(lines, n, c + 4, (l, f) => l.indexOf("-->", f) >= 0)) {
        st.comment = c === blockStart ? "hard" : "soft";
        i = c + 4;
      } else { out += "<!--"; i = c + 4; }
      continue;
    }
    out += line.slice(i, b);
    let k = b;
    while (line[k] === "`") k++;
    if (closerAhead(lines, n, k, (l, f) => findRun(l, f, k - b) >= 0)) { st.code = k - b; } else out += line.slice(b, k);
    i = k;
  }
  return out;
}

// The lines a reader sees as top-level prose. head: the line is an unindented line-start heading.
function visibleLines(body) {
  const lines = body.split(/\r\n|\n|\r/);
  const out = [];
  const st = { comment: null, code: 0 };
  let fence = "", html = null, title = "", container = null, lazy = false, inPara = false;
  const push = (n, line, head, blockStart = -1) => out.push({ head, text: scan(lines, n, line, st, blockStart) });

  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    const { cols, rest } = indentOf(line);
    const blank = rest === "";
    if (st.comment || st.code) { push(n, line, false); continue; }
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
    if (blank) { if (container === "quote") container = null; lazy = false; inPara = false; continue; }

    const opener = fenceOpener(rest, cols);
    if (cols <= 3 && (rest[0] === ">" || LIST.test(rest))) {
      container = rest[0] === ">" ? "quote" : "list";
      const inner = stripContainers(rest);
      lazy = inner !== "" && !fenceOpener(inner, 0) && !ATX.test(inner);
      inPara = false;
      continue;
    }
    if (container) {
      const interrupts = opener !== null || (cols < 4 && (ATX.test(rest) || T1.test(rest) || T6.test(rest)));
      if (container === "list" && cols >= 1) continue;
      if (lazy && !interrupts) continue;
      container = null;
      lazy = false;
    }
    if (cols >= 4) { if (inPara) push(n, line, false); continue; }
    if (opener) { fence = opener; inPara = false; continue; }
    if (ATX.test(rest)) { push(n, line, cols === 0); inPara = false; continue; }
    if (rest.startsWith("<!--")) { push(n, line, false, line.length - rest.length); inPara = false; continue; }
    if (T1.test(rest)) { if (!T1_END.test(rest.slice(1))) html = { end: T1_END }; inPara = false; continue; }
    if (T6.test(rest) || T_OTHER.test(rest) || (!inPara && T7.test(rest))) { html = { end: null }; inPara = false; continue; }
    const def = !inPara && rest.match(LINKDEF);
    if (def) {
      const r = def[1].trim();
      const closer = { '"': '"', "'": "'", "(": ")" }[r[0]];
      if (r === "") { inPara = false; continue; }
      if (closer) {
        const e = r.indexOf(closer, 1);
        if (e < 0) { title = closer; inPara = false; continue; }
        if (r.slice(e + 1).trim() === "") { inPara = false; continue; }
      }
    }
    push(n, line, false);
    inPara = true;
  }
  return out;
}

// The HEADING must be an unindented line-start heading and the SENTINEL must sit on a line outside
// every container; hidden text, fragments joined across a comment, and inline code do not count.
export function isCompliant(body) {
  const lines = visibleLines(body);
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

function selfTest() {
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

function main() {
  if (process.argv.includes("--self-test")) process.exit(selfTest());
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

if (isMainModule(process.argv[1], import.meta.url)) main();
