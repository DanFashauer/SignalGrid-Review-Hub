// Admission check — should the local brain even START this ready issue?
//
// WHY. Each brain attempt burns a whole merge window. In 24 h, 13 of 16 attempts stopped, and a
// public audit (mailbox PR #2536) found the causes were knowable BEFORE the attempt: tasks already
// done on mainline, tasks whose planned test sits where no runner reaches it while the scope forbids
// registering it, a "task" that was a pull request, a pass that only exists through a false gate
// credit. This is a pure decision over the issue JSON and a git checkout at --base. It writes
// nothing to GitHub and nothing to the checkout.
//
//   node scripts/mac/local-brain/admission-check.mjs --issue <issue.json> --base <40-hex sha>
//        [--open-issues <list.json>] [--repo <path>]
//
// Output (stdout, JSON): { issue, base, verdict: "admit"|"refuse"|"defer", rules: [{id, level, reason, evidence}] }
// Exit: 0 admit · 3 refuse · 4 defer · 1 usage error or unreadable/invalid input (FAIL-CLOSED: never admit).
// An unknown never admits: an unparseable scope refuses (R1), a reachability answer that cannot be
// obtained defers (R2). No clock, no randomness: the same issue and the same base give the same verdict.
//
// Rules (every fired rule is reported; precedence refuse > defer > admit):
//   R0  a pull request, or an issue that is not open                      -> refuse
//   R1  no write set or no planned test can be parsed from the body       -> refuse "unparseable scope"
//   R2  a planned NEW test that no persistent runner reaches, and the write set lacks the registrar
//       (scripts/** : scripts/preflight.mjs AND .github/workflows/review-hub-ci.yml; artifacts|lib/<pkg>:
//       that package's package.json; anywhere else: nothing can register it)                -> refuse
//       Reachability is answered by `scripts/check-test-execution.mjs --reach-json` (ONE rule, not two).
//   R3  already done: (a) a commit or source line at base cites this issue, or one it supersedes (a
//       `brain:supersedes-<N>` label or a legacy first-line "Supersedes #N"), as fixed (`fix(#N)`, `Closes #N`, ...); (b) a test the task says to CREATE already exists at base -> refuse.
//       (c) a pinned blob URL whose file at base differs from the pinned one -> WARN only.
//   R5  contradiction: a write-set path sits inside a prohibition clause, or R2 fails and the body
//       forbids gate/workflow/registration edits                           -> refuse
//   G0  a git read failed (base not a commit, not a repository, `git log`/`git grep` errored) -> defer
//       with a fixed token; never "nothing found". `runGit` is the injectable runner (default: real git).
//   R7  another open issue carrying an in-flight label shares a write-set file -> defer
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainModule } from "../../lib/is-main.mjs";
import { SCRATCH_GIT_SCRUB, scratchGit } from "../../lib/scratch-git.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO = resolve(HERE, "..", "..", "..");
const SHA_RE = /^[0-9a-f]{40}$/;

// The brain's own labels today are `brain:ready` and `brain:attempt-N`; neither means "somebody is
// working on it". These are the shapes an in-flight label would take; none is in use on the tracker yet.
const IN_FLIGHT_LABEL = /^(?:brain:)?(?:in[-_ ]?progress|in[-_ ]?flight|claimed|building|working)$/i;

const TRIGGER = /Change only|Write only|Change ONLY|may (?:change|edit) only|add only|create (?:only|the new regression)/i;
const PROHIBITION = /\b(?:do not|don't|never|must not|may not|cannot|can't)\b/i;
const FORBIDS_REGISTRATION = /\b(?:do not|don't|never|must not|may not|no)\b[^.]*\b(?:gates?|workflows?|registration|register|preflight|CI)\b/i;
const CREATION_CONTEXT = /\b(?:create|creates|created|add|adds|new)\b/i;
const PATH_TOKEN = /^(?:[A-Za-z0-9_.@-]+\/)+[A-Za-z0-9_.@-]+\.[A-Za-z0-9]+$/;
const TEST_PATH = /\.(?:test|spec)\.[A-Za-z0-9]+$/;
// The shape the task issues use now: a "## Declared paths" heading followed by the paths the task may touch.
const DECLARED_HEADING = /^\s{0,3}#{1,6}\s*declared paths?\s*:?\s*$/i;
const ANY_HEADING = /^\s{0,3}#{1,6}\s+\S/;
// "#N not followed by a word character", spelled without `\\b`: git's -E is the platform's POSIX ERE, and on macOS
// (where the brain runs) `\\b` is not a word boundary there, so `#2120\\b` matched nothing and an already-done task
// looked new. A bracket expression and an end anchor mean the same on every platform.
export const issueRefPattern = (n) => `#${n}([^0-9A-Za-z_]|$)`;
const SRC_EXT = ["*.ts", "*.tsx", "*.mjs", "*.js", "*.swift", "*.py", "*.sh"];
// This check cites real issue numbers in its own fixtures and tests; those are not "done" evidence.
const SELF_PATHS = [
  "scripts/mac/local-brain/admission-check.mjs",
  "scripts/mac/local-brain/test/admission-check.test.mjs",
  "scripts/mac/local-brain/test/admission-fixtures/",
];

const gitEnv = () => {
  const env = { ...process.env };
  for (const k of SCRATCH_GIT_SCRUB) delete env[k];
  return env;
};
const git = (repo, args) => {
  const r = spawnSync("git", args, { cwd: repo, env: gitEnv(), shell: false, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return { ok: r.status === 0 && !r.error, out: r.stdout ?? "", status: r.status };
};

// ── parsing ──────────────────────────────────────────────────────────────────
// HTML comments are removed until none is left, and an UNCLOSED `<!--` drops the rest of the text: a
// single pass leaves `<!<!---->--` re-formed, and a half-open comment hides nothing from a parser that
// ignores it. Dropping more can only make a scope unparseable (R1 refuses), never admit a task.
const stripComments = (text) => {
  let prev;
  let out = text;
  do { prev = out; out = out.replace(/<!--[\s\S]*?-->/g, ""); } while (out !== prev);
  return out.replace(/<!--[\s\S]*$/, "");
};
const stripNoise = (body) => stripComments(String(body ?? "").replace(/```[\s\S]*?```/g, "\n")).replace(/\r/g, "");

const pathsIn = (text) => {
  const plain = text.replace(/\bhttps?:\/\/[^\s)>\]]+/g, " ");
  const found = new Set();
  for (const m of plain.matchAll(/`([^`\n]+)`/g)) if (PATH_TOKEN.test(m[1].trim())) found.add(m[1].trim());
  for (const m of plain.replace(/`[^`\n]*`/g, " ").matchAll(/(?<![\w./@-])((?:[A-Za-z0-9_.@-]+\/)+[A-Za-z0-9_.@-]+\.[A-Za-z0-9]+)(?![\w/-])/g)) {
    if (PATH_TOKEN.test(m[1])) found.add(m[1]);
  }
  return [...found];
};

const sentencesOf = (cleaned) => {
  const out = [];
  const lines = cleaned.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    const bullet = /^(?:[-*+]|\d+\.)\s+/.test(line);
    const parts = line.split(/(?<=[.!?])\s+(?=[A-Z`])/).map((s) => s.trim()).filter(Boolean);
    for (let j = 0; j < parts.length; j += 1) {
      out.push({ text: parts[j].replace(/^(?:[-*+]|\d+\.)\s+/, ""), line: i, bullet, last: j === parts.length - 1 });
    }
  }
  return out;
};

/** Parse { writeSet, plannedTests, createdTests, prohibited, supersedes, pinned } from an issue body. */
export function parseScope(body) {
  const cleaned = stripNoise(body);
  const sentences = sentencesOf(cleaned);
  const lines = cleaned.split("\n");

  const writeSet = new Set();
  let triggerSeen = false;
  for (const s of sentences) {
    if (!TRIGGER.test(s.text)) continue;
    triggerSeen = true;
    for (const p of pathsIn(s.text)) writeSet.add(p);
    // "plus their bullet lists": a trigger sentence ending in ":" owns the bullets that follow it
    if (/:\s*$/.test(s.text) && s.last) {
      for (let i = s.line + 1; i < lines.length; i += 1) {
        const l = lines[i].trim();
        if (!l) { if (i === s.line + 1) continue; break; }
        if (!/^(?:[-*+]|\d+\.)\s+/.test(l)) break;
        for (const p of pathsIn(l)) writeSet.add(p);
      }
    }
  }

  // A "Declared paths" section lists the write set directly (the issue shape that has no "Change only ..." sentence).
  // Without this an issue in that shape parsed as "unparseable scope", so nothing here ever reached R2 for it.
  const declared = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!DECLARED_HEADING.test(lines[i])) continue;
    for (let j = i + 1; j < lines.length && !ANY_HEADING.test(lines[j]); j += 1) {
      for (const p of pathsIn(lines[j])) if (!declared.includes(p)) declared.push(p);
    }
  }
  if (declared.length > 0) triggerSeen = true;
  for (const p of declared) writeSet.add(p);

  // A test path the task says to CREATE (a created `*.test.*` path).
  const createdTests = new Set();
  const plannedTests = new Set();
  for (const s of sentences) {
    if (PROHIBITION.test(s.text) && !TRIGGER.test(s.text)) continue;
    if (CREATION_CONTEXT.test(s.text)) for (const p of pathsIn(s.text)) if (TEST_PATH.test(p)) { createdTests.add(p); plannedTests.add(p); }
  }
  const flat = cleaned.replace(/`/g, "");
  for (const m of flat.matchAll(/node-test:([A-Za-z0-9_.@/-]+)/g)) if (TEST_PATH.test(m[1])) plannedTests.add(m[1]);
  for (const m of flat.matchAll(/node\s+--test\s+((?:[A-Za-z0-9_.@/*-]+[ \t]*)+)/g)) {
    for (const t of m[1].trim().split(/\s+/)) if (TEST_PATH.test(t)) plannedTests.add(t);
  }

  for (const t of createdTests) writeSet.add(t);
  // A declared test path is a planned test: R2 asks whether a runner reaches it when it is new at base. An
  // acceptance line such as `node --test src/lib/x.test.ts` names the same file relative to its package, which is
  // not a repository path and has no registrar, so it is dropped when a declared path says where the file lives.
  for (const p of declared) if (TEST_PATH.test(p)) plannedTests.add(p);
  for (const t of [...plannedTests]) if (declared.some((p) => p !== t && p.endsWith(`/${t}`))) plannedTests.delete(t);

  // "change only these two existing files": the files are named by the pinned source links.
  const pinned = [];
  for (const m of String(body ?? "").matchAll(/blob\/([0-9a-f]{40})\/([^\s)#`'"]+)/g)) pinned.push({ sha: m[1], path: m[2] });
  if (triggerSeen && writeSet.size === 0) for (const p of pinned) writeSet.add(p.path);

  const prohibited = sentences.filter((s) => PROHIBITION.test(s.text) && !TRIGGER.test(s.text)).map((s) => s.text);
  const forbidsRegistration = sentences.find((s) => !TRIGGER.test(s.text) && FORBIDS_REGISTRATION.test(s.text))?.text ?? null;

  const first = String(body ?? "").split("\n")[0] ?? "";
  const supersedes = [];
  const sup = /^\s*Supersedes\s+((?:#\d+[\s,&]*(?:and\s+)?)+)/i.exec(first);
  if (sup) for (const m of sup[1].matchAll(/#(\d+)/g)) supersedes.push(Number(m[1]));

  return { writeSet: [...writeSet], plannedTests: [...plannedTests], createdTests: [...createdTests], prohibited, forbidsRegistration, supersedes, pinned };
}

// Only the exact form `brain:supersedes-<digits>` names a superseded issue; any other spelling is ignored (L80).
const SUPERSEDES_LABEL = /^brain:supersedes-([0-9]+)$/;

/** Superseded issue numbers from the issue's labels (GitLab strings or GitHub `{ name }` objects), in label order. */
export function supersedesFromLabels(labels) {
  const out = [];
  for (const l of Array.isArray(labels) ? labels : []) {
    const name = typeof l === "string" ? l : l?.name;
    if (typeof name !== "string") continue;
    const m = SUPERSEDES_LABEL.exec(name);
    const n = m ? Number(m[1]) : 0;
    if (n > 0 && !out.includes(n)) out.push(n);
  }
  return out;
}

// ── reachability: the checker's own answer ───────────────────────────────────
/** @returns {Record<string, string|null> | null} path -> how it is reached (null = unreached); null = unanswerable */
export function reachViaChecker(repo, paths, base) {
  // #162: with a base, answer from the tree AT that base, not whatever `repo` has checked out. A shared clone
  // (objects borrowed, nothing written to `repo`) is checked out at base in a temp dir and the checker runs
  // there; the installed node_modules are linked in so the checker's imports resolve. Any failure is null
  // (unanswerable), which the caller turns into a defer.
  if (base !== undefined) {
    if (typeof base !== "string" || !SHA_RE.test(base)) return null;
    const tree = mkdtempSync(join(tmpdir(), "admission-reach-"));
    try {
      // #222: the temp clone goes through scratchGit (scrubbed GIT_* env, no signing, no hooks, a timeout).
      const ok = (dir, args) => { const r = scratchGit(dir, args, { timeout: 120_000 }); return r.status === 0 && !r.error; };
      if (!ok(repo, ["clone", "--quiet", "--shared", "--no-checkout", repo, tree])) return null;
      if (!ok(tree, ["checkout", "--quiet", "--detach", base])) return null;
      for (const nm of ["node_modules", "scripts/node_modules"]) {
        if (existsSync(join(repo, nm)) && !existsSync(join(tree, nm))) symlinkSync(join(repo, nm), join(tree, nm));
      }
      return reachViaChecker(tree, paths);
    } finally {
      rmSync(tree, { recursive: true, force: true });
    }
  }
  const checker = join(repo, "scripts", "check-test-execution.mjs");
  if (!existsSync(checker)) return null;
  const r = spawnSync(process.execPath, [checker, "--reach-json", ...paths], { cwd: repo, env: gitEnv(), shell: false, encoding: "utf8", timeout: 120_000, killSignal: "SIGKILL", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0 || r.error) return null;
  const last = (r.stdout ?? "").split("\n").filter((l) => l.trim()).pop() ?? "";
  try {
    const parsed = JSON.parse(last);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return paths.every((p) => p in parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const registrarFor = (testPath) => {
  if (testPath.startsWith("scripts/")) return ["scripts/preflight.mjs", ".github/workflows/review-hub-ci.yml"];
  const m = /^((?:artifacts|lib)\/[^/]+)\//.exec(testPath);
  return m ? [`${m[1]}/package.json`] : null;
};

const citesAsDone = (commit, n) => {
  const subject = commit.subject;
  const scope = new RegExp(`^[a-z]+\\([^)]*#${n}\\b`, "i");
  const closes = new RegExp(`\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\s+#${n}\\b`, "i");
  return scope.test(subject) || closes.test(subject) || closes.test(commit.body);
};

function citesIssueInSource(line, base, issuePattern) {
  // An explicitly named pull request can share an issue number. Keep other mentions
  // on the same line, and retain evidence if the grep output cannot be parsed.
  const source = line.startsWith(`${base}:`) ? /^[^:]+:\d+:(.*)$/.exec(line.slice(base.length + 1))?.[1] : undefined;
  if (source === undefined) return true;
  const withoutPullRequests = source.replace(/\b(?:PR|pull[ \t]+request)[ \t]+#\d+(?![0-9A-Za-z_])/gi, " ");
  return issuePattern.test(withoutPullRequests);
}

// ── the decision ─────────────────────────────────────────────────────────────
/**
 * @param {{issue: object, base: string, repo?: string, openIssues?: object[], reach?: (repo: string, paths: string[]) => (object|null)}} input
 */
export function admitIssue({ issue, base, repo = DEFAULT_REPO, openIssues = [], reach = reachViaChecker, runGit = git }) {
  const rules = [];
  const add = (id, level, reason, evidence) => rules.push({ id, level, reason, evidence });
  // A git read that FAILED is not "nothing found": it defers once per distinct fixed token. The reason
  // and evidence carry the token only, never git's stderr or a path (an unknown never loosens an answer).
  const deferred = new Set();
  const deferGit = (token) => {
    if (deferred.has(token)) return;
    deferred.add(token);
    add("G0", "defer", token, {});
  };
  const done = () => {
    const verdict = rules.some((r) => r.level === "refuse") ? "refuse" : rules.some((r) => r.level === "defer") ? "defer" : "admit";
    return { issue: issue.number, base, verdict, rules };
  };

  // R0
  if (issue.pull_request) add("R0", "refuse", "this is a pull request, not a task", { pull_request: true });
  if (issue.state !== "open") add("R0", "refuse", "the issue is not open", { state: issue.state ?? null });
  if (rules.length > 0) return done();

  const scope = parseScope(issue.body);

  // R1
  if (scope.writeSet.length === 0 || scope.plannedTests.length === 0) {
    add("R1", "refuse", "unparseable scope", { writeSet: scope.writeSet, plannedTests: scope.plannedTests });
    return done();
  }

  // Pure parsing is done; everything below reads git. A base that is not a commit in a readable
  // repository answers nothing, so it defers (R0/R1 above are decided without git and still refuse first).
  const baseOk = typeof base === "string" && SHA_RE.test(base) && runGit(repo, ["cat-file", "-e", `${base}^{commit}`]).ok;
  if (!baseOk) {
    deferGit("git-base-unverifiable");
    return done();
  }

  // present / absent / unreadable: `rev-parse --verify --quiet` exits 1 for a missing path and 128 for a broken repo.
  const atBase = (p) => {
    const r = runGit(repo, ["rev-parse", "--verify", "--quiet", `${base}:${p}`]);
    if (r.status === 0 && r.ok) return true;
    if (r.status === 1) return false;
    deferGit("git-read-failed");
    return false;
  };

  // R2
  const newTests = scope.plannedTests.filter((t) => !atBase(t));
  let r2Failed = false;
  if (newTests.length > 0) {
    let reached = null;
    try { reached = reach(repo, newTests, base); } catch { reached = null; }
    if (reached === null) {
      add("R2", "defer", "reachability of the planned new test could not be determined at this base", { tests: newTests });
    } else {
      for (const t of newTests) {
        if (reached[t] !== null && reached[t] !== undefined) continue;
        const registrar = registrarFor(t);
        const missing = registrar === null ? null : registrar.filter((p) => !scope.writeSet.includes(p));
        if (registrar === null) {
          r2Failed = true;
          add("R2", "refuse", "no persistent runner reaches the planned new test and nothing in the repository can register a test at that location", { test: t });
        } else if (missing.length > 0) {
          r2Failed = true;
          add("R2", "refuse", "no persistent runner reaches the planned new test and the write set lacks its registrar", { test: t, registrarNeeded: registrar, missingFromWriteSet: missing });
        }
      }
    }
  }

  // R3
  // A re-filed issue names its original either by a `brain:supersedes-<N>` label (the form after c169, #594/#597)
  // or by the legacy first body line "Supersedes #N"; both are read, and a number named twice is checked once.
  const numbers = [...new Set([issue.number, ...scope.supersedes, ...supersedesFromLabels(issue.labels)])];
  for (const n of numbers) {
    const issueReference = issueRefPattern(n);
    const log = runGit(repo, ["log", base, "-E", `--grep=${issueReference}`, "--format=%H%x1f%s%x1f%b%x1e"]);
    if (log.ok) {
      for (const rec of log.out.split("\x1e")) {
        const [sha, subject = "", body = ""] = rec.replace(/^\n/, "").split("\x1f");
        if (sha && citesAsDone({ subject, body }, n)) {
          add("R3", "refuse", `already done: commit ${sha.slice(0, 12)} cites #${n} as a fix`, { issue: n, commit: sha, subject });
          break;
        }
      }
    }
    if (!log.ok) deferGit("git-read-failed");
    const hit = runGit(repo, ["grep", "-n", "-I", "-E", issueReference, base, "--", ...SRC_EXT]);
    // exit 0 = match, 1 = no match; anything else (128 fatal, a spawn error) is a failed read, not "no match"
    if (hit.status !== 0 && hit.status !== 1) deferGit("git-read-failed");
    // Filtered here, not by a pathspec exclusion: a gate's exclusions are registered subjects it cannot see.
    const issuePattern = new RegExp(issueReference);
    const cited = hit.ok ? hit.out.split("\n").filter((line) => line.trim()
      && !SELF_PATHS.some((path) => line.slice(base.length + 1).startsWith(path))
      && citesIssueInSource(line, base, issuePattern)) : [];
    if (cited.length > 0) add("R3", "refuse", `already done: source at base cites #${n}`, { issue: n, firstMatch: cited[0] });
  }
  for (const t of scope.createdTests) {
    if (atBase(t)) add("R3", "refuse", "already done: the test the task says to create already exists at base", { test: t });
  }
  for (const { sha, path } of scope.pinned) {
    const pinnedBlob = runGit(repo, ["rev-parse", "--verify", "--quiet", `${sha}:${path}`]);
    const baseBlob = runGit(repo, ["rev-parse", "--verify", "--quiet", `${base}:${path}`]);
    if (pinnedBlob.ok && baseBlob.ok && pinnedBlob.out.trim() !== baseBlob.out.trim()) {
      add("R3", "warn", "the pinned source differs from the file at base", { path, pinned: sha, pinnedBlob: pinnedBlob.out.trim(), baseBlob: baseBlob.out.trim() });
    }
  }

  // R5
  for (const p of scope.writeSet) {
    const clause = scope.prohibited.find((s) => s.includes(p));
    if (clause) add("R5", "refuse", "a write-set path appears in a prohibition clause", { path: p, clause });
  }
  if (r2Failed && scope.forbidsRegistration) {
    add("R5", "refuse", "the planned test is unreachable and the body forbids the gate/workflow/registration edit that would reach it", { clause: scope.forbidsRegistration });
  }

  // R7
  const mine = new Set(scope.writeSet);
  for (const other of Array.isArray(openIssues) ? openIssues : []) {
    if (!other || typeof other !== "object" || other.number === issue.number || other.state === "closed") continue;
    const labels = (other.labels ?? []).map((l) => (typeof l === "string" ? l : l?.name)).filter((x) => typeof x === "string");
    const inFlight = labels.find((l) => IN_FLIGHT_LABEL.test(l));
    if (!inFlight) continue;
    const shared = parseScope(other.body).writeSet.filter((p) => mine.has(p));
    if (shared.length > 0) add("R7", "defer", `open issue #${other.number} (${inFlight}) shares a write-set file`, { other: other.number, files: shared });
  }

  return done();
}

// ── CLI ──────────────────────────────────────────────────────────────────────
const fail = (msg) => {
  console.error(`admission-check: ${msg}`);
  process.exit(1);
};

if (isMainModule(process.argv[1], import.meta.url)) {
  const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
  const issuePath = arg("--issue");
  const base = arg("--base");
  if (!issuePath) fail("missing --issue <issue.json>");
  if (!base || !SHA_RE.test(base)) fail("--base must be a full 40-hex commit sha");
  const repo = resolve(arg("--repo") ?? DEFAULT_REPO);
  const readJson = (p, what) => {
    try { return JSON.parse(readFileSync(p, "utf8")); } catch (e) { return fail(`${what} unreadable or not JSON: ${e.message}`); }
  };
  const issue = readJson(issuePath, "--issue");
  if (!issue || typeof issue !== "object" || Array.isArray(issue) || !Number.isInteger(issue.number)) fail("--issue is not a GitHub issue object (no integer number)");
  let openIssues = [];
  if (arg("--open-issues") !== undefined) {
    openIssues = readJson(arg("--open-issues"), "--open-issues");
    if (!Array.isArray(openIssues)) fail("--open-issues must be a JSON array of issue objects");
  }
  if (!git(repo, ["cat-file", "-e", `${base}^{commit}`]).ok) fail(`--base ${base} is not a commit in ${repo}`);
  const result = admitIssue({ issue, base, repo, openIssues });
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.verdict === "admit" ? 0 : result.verdict === "refuse" ? 3 : 4);
}
