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

// Hidden comments and fenced examples cannot satisfy the instruction contract.
function visibleProse(body) {
  const visible = [];
  let inComment = false;
  let fence = "";

  for (const line of body.split(/\r\n|\n|\r/)) {
    const marker = line.match(/^[ \t]*(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (marker && marker[1][0] === fence[0] &&
          marker[1].length >= fence.length && marker[2].trim() === "") {
        fence = "";
      }
      continue;
    }
    if (!inComment && marker) {
      fence = marker[1];
      continue;
    }

    let prose = "";
    let cursor = 0;
    while (cursor < line.length) {
      if (inComment) {
        const end = line.indexOf("-->", cursor);
        if (end === -1) break;
        cursor = end + 3;
        inComment = false;
      } else {
        const start = line.indexOf("<!--", cursor);
        if (start === -1) {
          prose += line.slice(cursor);
          break;
        }
        // Join the fragments either side of a comment with NOTHING. A rendered page shows `done<!--x-->right` as
        // "doneright", so a space here would let a comment manufacture a marker no reader can see (head accepted
        // "the job done<!--x-->right" while the base rejected it). An empty join never creates a word boundary.
        prose += line.slice(cursor, start);
        cursor = start + 4;
        inComment = true;
      }
    }
    visible.push(prose);
  }
  return visible.join("\n");
}

export function isCompliant(body) {
  const prose = visibleProse(body);
  return prose.includes(HEADING) && prose.includes(SENTINEL);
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
