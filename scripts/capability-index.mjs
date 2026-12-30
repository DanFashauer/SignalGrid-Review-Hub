// Capability index — "does this already exist here?" before anything is built.
// One deterministic, offline tool the local brain, local sessions and cloud
// sessions all call. No clock, no randomness, no network, no model, no vault.
//
//   node scripts/capability-index.mjs --json                 # the whole index
//   node scripts/capability-index.mjs --query "merge hold"   # ranked lookup
//   node scripts/capability-index.mjs --query "..." --top 5 [--json]
//   node scripts/capability-index.mjs --self-test            # prove it can fail
//   pnpm run capability:find "<task words>"                  # same as --query
//
// INDEX. Every entry is {kind, id, path, summary}, sorted by kind, id, path.
//   skill         .claude/skills/*/SKILL.md          front matter name + description
//   agent         .claude/agents/*.md                front matter name + description
//   script        scripts/*.mjs                      first header-comment line
//   script        scripts/mac/**, scripts/second-ops/**  (.mjs .py .sh; no tests or
//                 fixtures)                          first header-comment or docstring line
//   lib-script    scripts/lib/*.mjs                  first header-comment line
//   preflight-step  `node scripts/preflight.mjs --list-steps`   step name
//   npm-script    root package.json "scripts"        script name (proof:* included)
//   task-kind     docs/agent/task-routing.json kinds
//   role          docs/agent/org-roster.json roles
//   doc           docs/*.md, docs/agent/*.md         first "# " title
// A source that cannot be read contributes nothing and is reported on stderr; the
// index never invents an entry. Workspace-package scripts are not indexed (root only).
//
// SCORING (exact, simple). A word is a lowercase [a-z0-9]+ run of 2+ characters that
// is not a stopword; it is stemmed by stripping ONE suffix, tried in this order,
// "ing" "ed" "es" "s" "e", only if 3+ characters remain. Query and entry use the same
// rule. For each DISTINCT query stem, against one entry:
//     +3 if the stem is among the stems of the entry id
//     +1 if it is among the stems of the entry path
//     +2 if it is among the stems of the entry summary
// (so at most 6 per stem); the entry score is the sum over the query's stems.
// Ranking: score descending, then kind, id, path ascending. THRESHOLD = 3: exit 0
// when at least one entry scores >= 3. One summary-only word scores 2 and does NOT
// clear it; an id hit, or two summary hits, does.
//
// EXIT CODES. 0 = at least one entry scored >= THRESHOLD. 2 = nothing did:
// INCONCLUSIVE ("not found in this index"), never "does not exist" — the caller then
// runs `pnpm run check:absence <topic>` and `pnpm run scan:estate`. 1 = usage error
// or a failed self-test. This tool never claims absence.

import { readFileSync, readdirSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainModule } from "./lib/is-main.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const THRESHOLD = 3;
export const KINDS = ["agent", "doc", "lib-script", "npm-script", "preflight-step", "role", "script", "skill", "task-kind"];
const STOP = new Set(["the", "and", "for", "with", "from", "that", "this", "are", "was", "not", "all", "any", "can", "how", "its", "of", "to", "in", "on", "an", "is", "it", "or", "be", "by", "as", "at", "do", "we", "if"]);

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

export function stem(w) {
  for (const suf of ["ing", "ed", "es", "s", "e"]) if (w.endsWith(suf) && w.length - suf.length >= 3) return w.slice(0, -suf.length);
  return w;
}
export function stems(text) {
  const out = new Set();
  for (const w of String(text).toLowerCase().match(/[a-z0-9]+/g) ?? []) if (w.length >= 2 && !STOP.has(w)) out.add(stem(w));
  return out;
}

function frontMatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const lines = m[1].split(/\r?\n/), out = {};
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^(name|description):\s*(.*)$/);
    if (!kv) continue;
    let v = kv[2];
    if (/^[>|][+-]?$/.test(v) || v === "") {
      v = "";
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) v += " " + lines[++i].trim();
    }
    out[kv[1]] = v.replace(/^["']|["']$/g, "");
  }
  return out;
}

function headerLine(text) {
  for (const raw of text.split(/\r?\n/).slice(0, 40)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#!") || /^["']use strict["'];?$/.test(line)) continue;
    if (!/^(\/\/|\/\*|\*)/.test(line)) break;
    const body = line.replace(/^(\/\/+|\/\*+|\*+\/?)\s*/, "").replace(/\*\/\s*$/, "").trim();
    if (/^[-=_*~#\s]*$/.test(body)) continue;
    if ((body.match(/[A-Za-z]{2,}/g) ?? []).length >= 3) return clean(body);
  }
  return "";
}

// The same line for a shell or Python file: "#" comments, or the module docstring.
function hashHeaderLine(text) {
  let doc = false;
  for (const raw of text.split(/\r?\n/).slice(0, 40)) {
    let line = raw.trim();
    if (line === "" || line.startsWith("#!") || /^#\s*shellcheck\s/.test(line)) continue;
    const open = doc ? null : line.match(/^[rRuU]?("""|''')/);
    if (open) { doc = true; line = line.slice(open[0].length); }
    else if (!doc && !line.startsWith("#")) break;
    const ends = doc && /"""|'''/.test(line);
    const body = line.replace(/("""|''').*$/, "").replace(/^#+\s*/, "").trim();
    if ((body.match(/[A-Za-z]{2,}/g) ?? []).length >= 3) return clean(body);
    if (ends) break;
  }
  return "";
}

// Every script below `scripts/<base>`, without tests and fixtures. A missing folder throws,
// so buildIndex reports it.
const TEST_DIRS = new Set(["test", "tests", "fixtures", "__pycache__", "node_modules"]);
const isTestFile = (f) => /\.test\.mjs$|^test_.*\.py$|_test\.py$/.test(f);
export function scriptTree(root, base) {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(join(root, "scripts", dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) { if (!TEST_DIRS.has(e.name)) walk(rel); continue; }
      if (!e.isFile() || !/\.(mjs|py|sh)$/.test(e.name) || isTestFile(e.name)) continue;
      const text = readFileSync(join(root, "scripts", rel), "utf8");
      out.push({ kind: "script", id: rel.replace(/\.[a-z]+$/, ""), path: `scripts/${rel}`, summary: e.name.endsWith(".mjs") ? headerLine(text) : hashHeaderLine(text) });
    }
  };
  walk(base);
  return out;
}

export function agentDocs(root) {
  return readdirSync(join(root, "docs/agent")).filter((f) => f.endsWith(".md")).map((f) => {
    const t = readFileSync(join(root, "docs/agent", f), "utf8").match(/^#\s+(.+)$/m);
    return { kind: "doc", id: `agent/${f.slice(0, -3)}`, path: `docs/agent/${f}`, summary: clean(t ? t[1] : "") };
  });
}

const ls = (rel, ok) => (existsSync(join(ROOT, rel)) ? readdirSync(join(ROOT, rel)).filter(ok).sort(cmp) : []);

// preflight may print an informational notice (macOS: "native web ... excluded") before the one JSON line; read that line, never the whole stream.
export function parseStepsStream(stdout) {
  const json = stdout.split(/\r?\n/).filter((l) => l.startsWith("[")).pop();
  if (!json) throw new Error("preflight --list-steps printed no JSON line");
  return JSON.parse(json);
}

// Each source returns entries or throws; buildIndex turns a throw into a stderr note.
export const SOURCES = {
  skill: () => ls(".claude/skills", (d) => existsSync(join(ROOT, ".claude/skills", d, "SKILL.md"))).map((d) => {
    const p = `.claude/skills/${d}/SKILL.md`, fm = frontMatter(read(p));
    return { kind: "skill", id: fm.name || d, path: p, summary: clean(fm.description) };
  }),
  agent: () => ls(".claude/agents", (f) => f.endsWith(".md")).map((f) => {
    const p = `.claude/agents/${f}`, fm = frontMatter(read(p));
    return { kind: "agent", id: fm.name || f.slice(0, -3), path: p, summary: clean(fm.description) };
  }),
  script: () => ls("scripts", (f) => f.endsWith(".mjs")).map((f) => ({ kind: "script", id: f.slice(0, -4), path: `scripts/${f}`, summary: headerLine(read(`scripts/${f}`)) })),
  "lib-script": () => ls("scripts/lib", (f) => f.endsWith(".mjs")).map((f) => ({ kind: "lib-script", id: `lib/${f.slice(0, -4)}`, path: `scripts/lib/${f}`, summary: headerLine(read(`scripts/lib/${f}`)) })),
  "mac-script": () => scriptTree(ROOT, "mac"),
  "second-ops-script": () => scriptTree(ROOT, "second-ops"),
  "agent-doc": () => agentDocs(ROOT),
  "preflight-step": () => {
    const r = spawnSync(process.execPath, ["scripts/preflight.mjs", "--list-steps"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 });
    if (r.status !== 0) throw new Error(`preflight --list-steps exited ${r.status}`);
    return parseStepsStream(r.stdout).map((s) => ({ kind: "preflight-step", id: s.name, path: "scripts/preflight.mjs", summary: clean(s.cmd.join(" ")) }));
  },
  "npm-script": () => Object.entries(JSON.parse(read("package.json")).scripts ?? {}).map(([k, v]) => ({ kind: "npm-script", id: k, path: "package.json", summary: clean(v) })),
  "task-kind": () => Object.entries(JSON.parse(read("docs/agent/task-routing.json")).kinds ?? {}).map(([k, v]) => ({ kind: "task-kind", id: k, path: "docs/agent/task-routing.json", summary: clean(v.when) })),
  role: () => (JSON.parse(read("docs/agent/org-roster.json")).roles ?? []).map((r) => ({ kind: "role", id: r.id, path: "docs/agent/org-roster.json", summary: clean(`${r.title}. ${r.charter}`) })),
  doc: () => ls("docs", (f) => f.endsWith(".md")).map((f) => {
    const t = read(`docs/${f}`).match(/^#\s+(.+)$/m);
    return { kind: "doc", id: f.slice(0, -3), path: `docs/${f}`, summary: clean(t ? t[1] : "") };
  }),
};

export function buildIndex({ without = [] } = {}) {
  const entries = [], notes = [];
  for (const [name, fn] of Object.entries(SOURCES)) {
    if (without.includes(name)) continue;
    try { entries.push(...fn()); } catch (e) { notes.push(`source ${name} unreadable: ${e.message}`); }
  }
  entries.sort((a, b) => cmp(a.kind, b.kind) || cmp(a.id, b.id) || cmp(a.path, b.path) || cmp(a.summary, b.summary));
  return { entries, notes };
}

export function rank(entries, query, top = 10) {
  const q = [...stems(query)];
  const scored = [];
  for (const e of entries) {
    const id = stems(e.id), path = stems(e.path), sum = stems(e.summary);
    let score = 0;
    for (const t of q) score += (id.has(t) ? 3 : 0) + (path.has(t) ? 1 : 0) + (sum.has(t) ? 2 : 0);
    if (score > 0) scored.push({ score, ...e });
  }
  scored.sort((a, b) => b.score - a.score || cmp(a.kind, b.kind) || cmp(a.id, b.id) || cmp(a.path, b.path));
  return { terms: q, results: scored.slice(0, top), matched: scored.length > 0 && scored[0].score >= THRESHOLD };
}

// Known queries that must hit known entries. Each names the SOURCE it proves, so
// dropping that source in the mutant run must fail at least one of them.
export const CHECKS = [
  { q: "merge hold", kind: "lib-script", id: "lib/merge-hold" },
  { q: "raised hands stuck work", kind: "skill", id: "raised-hands" },
  { q: "raise hand", kind: "script", id: "raise-hand" },
  { q: "blocker dispatcher", kind: "agent", id: "blocker-dispatcher" },
  { q: "lessons ledger", kind: "preflight-step", idIncludes: "Lessons ledger" },
  { q: "loop:state", kind: "npm-script", id: "loop:state" },
  { q: "capability gap fallback docs restamp", kind: "task-kind", id: "docs-restamp" },
  { q: "principal engineer architect", kind: "role", id: "principal-engineer" },
  { q: "lane coordination", kind: "doc", id: "LANE_COORDINATION" },
  { q: "mac lane tick", kind: "script", id: "mac/lane-tick" },
  { q: "duty watch blockers", kind: "script", id: "second-ops/duty_watch", top: 3 },
  { q: "broker rules", kind: "doc", id: "agent/BROKER", top: 3 },
];

export function runChecks(entries, top = 10) {
  const fails = [];
  for (const c of CHECKS) {
    const { results, matched } = rank(entries, c.q, c.top ?? top);
    const hit = results.some((r) => r.kind === c.kind && (c.id ? r.id === c.id : r.id.includes(c.idIncludes)));
    if (!matched || !hit) fails.push(`query ${JSON.stringify(c.q)} did not surface ${c.kind} ${c.id ?? c.idIncludes}`);
  }
  return fails;
}

function cli(args) {
  return spawnSync(process.execPath, [join(ROOT, "scripts/capability-index.mjs"), ...args], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 });
}

// Plants one file per new source in a scratch tree and returns what the sources read there.
function plantedEntries() {
  const root = mkdtempSync(join(tmpdir(), "capability-index-"));
  try {
    const put = (rel, text) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
    put("scripts/mac/deep/zzplanted-one.sh", "#!/usr/bin/env bash\n# ==========\n# Plants the first marker file.\n");
    put("scripts/mac/zzplanted-none.mjs", "export const x = 1;\n");
    put("scripts/mac/deep/test/zzhidden.mjs", "// A test helper that stays out.\n");
    put("scripts/mac/fixtures/zzhidden.sh", "# A fixture that stays out here.\n");
    put("scripts/second-ops/zzplanted_two.py", '#!/usr/bin/env python3\n"""Plants the second marker file.\nMore."""\nimport os\n');
    put("scripts/second-ops/test_zzhidden.py", '"""A test that stays out."""\n');
    put("docs/agent/ZZPLANTED.md", "intro\n\n# Planted agent title\n");
    return [...scriptTree(root, "mac"), ...scriptTree(root, "second-ops"), ...agentDocs(root)].map((e) => `${e.kind}|${e.id}|${e.path}|${e.summary}`).sort(cmp);
  } finally { rmSync(root, { recursive: true, force: true }); }
}

function selfTest() {
  const bad = [], ok = (name, cond, extra = "") => { console.log(`${cond ? "ok  " : "FAIL"} ${name}${cond ? "" : " " + extra}`); if (!cond) bad.push(name); };
  const { entries, notes } = buildIndex();
  ok("every source readable", notes.length === 0, notes.join("; "));
  for (const k of KINDS) ok(`index has ${k} entries`, entries.some((e) => e.kind === k));
  const rows = '[{"name":"a b","cmd":["node","x.mjs"]}]';
  let noJson = false;
  try { parseStepsStream("ℹ native web build excluded on this platform\n"); } catch { noJson = true; }
  ok("a notice line before the JSON line is skipped (macOS regression)", parseStepsStream(`ℹ native web build excluded\n${rows}\n`)[0].name === "a b");
  ok("a stream with no JSON line fails closed", noJson);
  const fails = runChecks(entries);
  ok(`${CHECKS.length} known queries hit their known entries`, fails.length === 0, fails.join("; "));
  const planted = plantedEntries(), wanted = [
    "doc|agent/ZZPLANTED|docs/agent/ZZPLANTED.md|Planted agent title",
    "script|mac/deep/zzplanted-one|scripts/mac/deep/zzplanted-one.sh|Plants the first marker file.",
    "script|mac/zzplanted-none|scripts/mac/zzplanted-none.mjs|",
    "script|second-ops/zzplanted_two|scripts/second-ops/zzplanted_two.py|Plants the second marker file.",
  ];
  ok("a planted file in each new source is found; tests and fixtures are not", JSON.stringify(planted) === JSON.stringify(wanted), planted.join("; "));
  const n = cli(["--query", "zzqx flurbo wibblegrommet"]);
  ok("nonsense query exits 2 (inconclusive, not absence)", n.status === 2 && /check:absence/.test(n.stdout) && /scan:estate/.test(n.stdout) && !/does not exist/i.test(n.stdout.replace(/never "does not exist"/g, "")), `exit ${n.status}`);
  ok("known query exits 0", cli(["--query", "merge hold"]).status === 0);
  const a = cli(["--json"]), b = cli(["--json"]), c = cli(["--query", "merge hold"]), d = cli(["--query", "merge hold"]);
  ok("--json byte-identical across two runs", a.status === 0 && a.stdout === b.stdout && a.stdout.length > 100);
  ok("--query byte-identical across two runs", c.stdout === d.stdout && c.stdout.length > 0);
  for (const k of Object.keys(SOURCES)) {
    const mutant = buildIndex({ without: [k] }).entries;
    ok(`mutant without source "${k}" fails the known-query checks`, runChecks(mutant).length > 0);
  }
  console.log(bad.length ? `capability-index self-test FAILED: ${bad.length} check(s)` : "capability-index self-test passed");
  return bad.length ? 1 : 0;
}

function main(argv) {
  const get = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  if (argv.includes("--self-test")) return selfTest();
  const top = get("--top") === undefined ? 10 : Number(get("--top"));
  if (!Number.isInteger(top) || top < 1) { console.error("--top must be a positive integer"); return 1; }
  const { entries, notes } = buildIndex();
  for (const n of notes) console.error(`capability-index: ${n}`);
  const asJson = argv.includes("--json");
  if (argv.includes("--query")) {
    const query = argv.slice(argv.indexOf("--query") + 1).filter((a, i, all) => !a.startsWith("--") && !(i > 0 && all[i - 1] === "--top")).join(" ");
    if (!query.trim()) { console.error("--query needs words"); return 1; }
    const r = rank(entries, query, top);
    if (asJson) console.log(JSON.stringify({ query, terms: r.terms, threshold: THRESHOLD, matched: r.matched, results: r.results }, null, 2));
    else if (r.matched) for (const e of r.results) console.log(`${e.score}  ${e.kind}  ${e.id}\n    ${e.path}\n    ${e.summary}`);
    else console.log(`INCONCLUSIVE: nothing in this index scored >= ${THRESHOLD} for ${JSON.stringify(query)}. That is "not found here", never "does not exist".\nNext: pnpm run check:absence <topic>, then pnpm run scan:estate. Build a new skill only after both.`);
    return r.matched ? 0 : 2;
  }
  if (asJson) { console.log(JSON.stringify({ count: entries.length, entries }, null, 2)); return notes.length ? 1 : 0; }
  console.error("usage: capability-index.mjs --json | --query <words> [--top N] [--json] | --self-test");
  return 1;
}

if (isMainModule(process.argv[1], import.meta.url)) process.exitCode = main(process.argv.slice(2));
