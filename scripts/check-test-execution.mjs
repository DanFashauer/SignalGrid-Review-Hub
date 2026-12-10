// Test-execution gate — a test file that no runner reaches is not coverage.
//
// WHY THIS EXISTS. The org sweep found ten test-shaped files in this repository
// that nothing executes. Eight of them (`tests/security-reference/*.test.ts`)
// encoded real security invariants — replay, rate limiting, secret redaction,
// webhook signing, admin-auth hardening, fail-closed fallbacks, step-up,
// WebAuthn request identity — and never ran once here. They were Vitest specs,
// no Vitest is installed, `tests/` sits outside the pnpm workspace, and they
// addressed a DEV Next.js server (`/api/session/start`, `/api/health`, started
// with `bun`) whose endpoints do not exist in this monorepo.
//
// THAT DIRECTORY IS GONE (2026-09-02) — retired the way this gate always said it
// should be, by porting rather than deleting. Seven of the eight invariants are
// now held and EXECUTED on the live surface: the auth boundary, wire-level secret
// redaction, replay/idempotency, rate limiting and step-up/WebAuthn fail-closed in
// `artifacts/api-server/test/api.test.mjs`; webhook signing and the missing-secret
// refusal in `scripts/src/webhooks-proof.ts`. The eighth (`checkApiKey` /
// `ADMIN_API_KEY`) was unportable — neither symbol exists anywhere in this tree —
// so it was deleted rather than carried as a debt.
//
// The disclaimer being honest is exactly why a gate is needed. An unexecuted
// test is the most expensive kind of false assurance: it looks like coverage in
// a directory listing, it gets counted in a plan row, and it reports nothing.
// The README that tells the truth today is prose, and prose does not fail a
// build. Nothing prevented those eight from being written and never run, and
// nothing prevents the eleventh.
//
// WHAT IS GATED. Every test-shaped file is either REACHED by a runner this
// repository actually invokes, or carries a DECLARED entry below with a reason.
// The declaration is the point: an unexecuted test is allowed to exist, but only
// as a deliberate, written-down decision that a reader can audit — never as an
// accident nobody noticed.
//
// REACHABILITY IS DERIVED, NOT LISTED. The runner set is computed transitively
// from the three entry points that actually run — `scripts/preflight.mjs`, the
// CI workflows, and `validate-sim-macos.sh` — by expanding the package scripts
// they invoke, then the scripts those invoke. A hand-maintained list of "things
// that run" would be a fossil the day someone renames a script, and the failure
// mode of that fossil is the gate going quietly green about nothing.
//
// FAIL-CLOSED. A test file whose reachability cannot be resolved is reported as
// a PROBLEM, not waved through. Unknown never means fine here, the same way an
// unknown signal never lowers assurance in the decision core.
//
// WHAT THIS DELIBERATELY DOES NOT COVER, said out loud rather than left to be
// discovered: the k6 scripts in `tests/load/` are also invoked by nothing, and
// they do not match TEST_FILE because they are not named `*.test.js`. They are
// load drivers pointed at a running URL, not assertions about this codebase, and
// widening the pattern to catch them would pull in every `.js` under a directory
// called tests. They are recorded as open in docs/COMPANY_BUILD_PLAN.md row 43
// instead. A gate that quietly skips something is worse than one that says so.
//
// SELF-TEST: the corpus must be non-trivial, a known-reached file must resolve
// as reached, and a synthetic unreached file must be flagged. A gate that cannot
// fail proves nothing.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { parseDocument } from "yaml";
import { allowlistRefusal } from "./check-local-build-regressions.mjs";
import { SCRATCH_GIT_SCRUB } from "./lib/scratch-git.mjs";
import { SEP, ENV, maskQuoted, runCommands, stripYamlComments } from "./lib/workflow-invocation.mjs";
import { runnerShapeOk } from "./check-gate-self-tests-run.mjs";

const ENTRY_FILES = ["scripts/preflight.mjs", "validate-sim-macos.sh"];
const WORKFLOW_DIR = ".github/workflows";
const GITLAB_WORKFLOW = ".gitlab-ci.yml";
const TEST_FILE = /\.(test|spec)\.(ts|mts|mjs|js|tsx)$/;
const SUITE_RUNNER = "scripts/check-local-build-regressions.mjs";
// .claude/worktrees holds agent checkouts that git excludes (.git/info/exclude);
// a spec found there belongs to another commit and reached this walk only
// because the walk reads the filesystem, not the index.
const SKIP_DIR = /(^|\/)(node_modules|dist|build|\.git|coverage|\.claude\/worktrees)(\/|$)/;

// An unexecuted test file may exist ONLY with a reason and a named disposition.
// Empty is the goal state — and it is empty now: the one prior entry,
// artifacts/mcp-server/test/server.test.ts, was WIRED UP (preflight +
// review-hub-ci.yml, `pnpm --filter @workspace/mcp-server run test`) rather than
// folded-and-deleted, so it is reached by a runner and no longer needs a
// declaration. The disposition it named ("fold the unique assertions into the
// proof, then delete the orphan") is superseded: the test carries wire-visible
// annotation coverage the proofs do not, so it earns its keep as an executed test.
const DECLARED_UNEXECUTED = new Map([
  [
    ".claude/skills/node/rules/assets/graceful-server.test.ts",
    "VENDORED EXAMPLE, not a test of this repository. mcollina/skills@856efd26, MIT © 2026 " +
      "Matteo Collina, byte-identical (.claude/skills/VENDORED.md). It is an ASSET the `node` " +
      "skill quotes to show what a graceful-shutdown test looks like — the skill's rules " +
      "reference it as sample text, nothing imports it, and it exercises node:http rather than " +
      "anything in this tree. It is not wired to a runner because running it would assert " +
      "nothing about SignalGrid; it is not deleted because a vendored directory is held " +
      "byte-identical and editing one to satisfy a gate is the move this repository does not " +
      "make. DISPOSITION: it retires with the skill — a re-vendor that drops `node/` or an " +
      "upstream that moves the asset removes this key, and the stale-declaration check below " +
      "then fails until it is deleted.",
  ],
]);

// ── build the corpus of everything the repository actually runs ──────────────
function readIfExists(p) {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return "";
  }
}

// Count only commands of a top-level job with a known executable pipeline
// source. Includes, inheritance and arbitrary rule expressions need the
// resolved CI configuration before they can supply reachability evidence.
const gitLabSources = ["api", "merge_request_event", "parent_pipeline", "pipeline", "push", "schedule", "trigger", "web"];
const gitLabGlobalKeys = new Set(["after_script", "before_script", "cache", "default", "image",
  "include", "services", "spec", "stages", "types", "variables", "workflow"]);
const gitLabMap = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const sourceCondition = /^\$CI_PIPELINE_SOURCE[ \t]*==[ \t]*(["'])([a-z_]+)\1$/;
const gitLabNode = new RegExp(`^${ENV}node[ \t]+(\\S+)`);
const gitLabPackage = new RegExp(`^${ENV}((?:(?:pnpm|npm)[ \t]+|pnpm[ \t]+(?:--filter[ \t]+\\S+[ \t]+|-r[ \t]+))run[ \t]+[a-z0-9:_-]+)(?=[ \t]|$)`, "i");
// #167 "Trust cloud checks": cloud-built MRs with quoted gate evidence skip the heavy jobs; that evidence (same
// commands, exact head, enforced by merge-tick) stands in for the run, so ONLY this exact rule is passed over.
const CLOUD_EVIDENCE_IF = "$CI_MERGE_REQUEST_SOURCE_BRANCH_NAME =~ /^claude\\// && $CI_MERGE_REQUEST_DESCRIPTION =~ /Cloud gate evidence: head [0-9a-f]{40} \\| preflight exit 0 \\| verify:breadth exit 0/";
// #194: draft MRs run no pipeline (single Mac runner); like the rule above, ONLY this exact string is passed over.
const DRAFT_MR_IF = '$CI_MERGE_REQUEST_DRAFT == "true"';
function gitLabRulesRun(rules, source) {
  if (rules === undefined) return true;
  if (!Array.isArray(rules)) return false;
  for (const rule of rules) {
    if (!gitLabMap(rule) || Object.keys(rule).some((key) => key !== "if" && key !== "when")) return false;
    if ((rule.if === CLOUD_EVIDENCE_IF || rule.if === DRAFT_MR_IF) && rule.when === "never") continue;
    if (Object.hasOwn(rule, "if")) {
      // One source comparison, or several joined by `||` (review-hub-smoke's rule, #177). Every part must be a
      // source comparison: `&&`, another variable or a regex match still fails closed.
      const parts = typeof rule.if === "string" ? rule.if.split("||").map((part) => sourceCondition.exec(part.trim())) : [null];
      if (parts.some((part) => !part)) return false;
      if (!parts.some((part) => part[2] === source)) continue;
    }
    return rule.when === undefined || rule.when === "on_success" || rule.when === "always";
  }
  return false;
}

function gitLabTestCommands(text) {
  let config;
  try {
    const document = parseDocument(text);
    if (document.errors.length || document.warnings.length) return [];
    config = document.toJS({ maxAliasCount: 0 });
  } catch { return []; }
  if (!gitLabMap(config) || Object.hasOwn(config, "include")
    || (config.workflow !== undefined && !gitLabMap(config.workflow))) return [];
  const sources = gitLabSources.filter((source) => gitLabRulesRun(config.workflow?.rules, source));
  const commands = [];
  for (const [name, job] of Object.entries(config)) {
    if (name.startsWith(".") || gitLabGlobalKeys.has(name) || !gitLabMap(job)
      || ["extends", "only", "except", "trigger"].some((key) => Object.hasOwn(job, key))
      || (job.when !== undefined && job.when !== "on_success" && job.when !== "always")
      || (job.allow_failure !== undefined && job.allow_failure !== false)
      || !sources.some((source) => gitLabRulesRun(job.rules, source))) continue;
    const script = Array.isArray(job.script) ? job.script : [job.script];
    for (const entry of script) {
      if (typeof entry !== "string") continue;
      const command = stripYamlComments(maskQuoted(entry)).trim();
      if (/[\r\n;&|<>()$`]/.test(command)) continue;
      const node = gitLabNode.exec(command);
      if (node?.[1] === "--test") {
        const files = command.slice(node[0].length).trim().split(/[ \t]+/);
        if (files.every((file) => !file.startsWith("-") && TEST_FILE.test(file))) commands.push(command);
      } else if (node?.[1] === SUITE_RUNNER) commands.push(command);
      else if (node && TEST_FILE.test(node[1])) commands.push(node[0]);
      else {
        const pkg = gitLabPackage.exec(command);
        if (pkg) commands.push(pkg[1]);
      }
    }
  }
  return commands;
}

const packageJsons = [];
const walkPkgs = (d) => {
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    if (SKIP_DIR.test(p)) continue;
    if (statSync(p).isDirectory()) walkPkgs(p);
    else if (e === "package.json") packageJsons.push(p);
  }
};
walkPkgs(".");

// A package `test` script of the form `node --test "src/**/*.test.ts"` reaches every file under that package
// the quoted glob matches, so a NEW test file there needs no package.json edit. Only a literal, quoted,
// repo-relative glob made of [A-Za-z0-9_./*-] counts; `**` is any depth (incl. none), `*` stays in one segment.
// Matching is pure path logic, so a test a task only PLANS to create is answered the same way.
export const globToRe = (g) =>
  new RegExp(`^${g.split("**/").map((p) => p.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")).join("(?:.*/)?")}$`);
export const scriptGlobs = (dir, body) =>
  [...body.matchAll(/(?:^|[\s&;])node\s+--test\s+"([A-Za-z0-9_./*-]+)"/g)]
    .map((m) => m[1])
    .filter((g) => /[*]/.test(g) && !g.startsWith("/") && !g.split("/").includes(".."))
    .map((g) => ({ dir, pattern: g, re: globToRe(g) }));
export const globReach = (file, rules) => {
  for (const { dir, pattern, re } of rules) {
    const prefix = dir ? `${dir}/` : "";
    if (file.startsWith(prefix) && re.test(file.slice(prefix.length))) return `package test glob (${dir ? `${dir}: ` : ""}${pattern})`;
  }
  return null;
};
const globsByName = new Map(); // script name -> [{dir, pattern, re}]
const scriptsByName = new Map(); // "name" -> [body, …] across all packages
for (const pj of packageJsons) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(pj, "utf8"));
  } catch {
    continue;
  }
  for (const [name, body] of Object.entries(parsed.scripts ?? {})) {
    if (!scriptsByName.has(name)) scriptsByName.set(name, []);
    scriptsByName.get(name).push(String(body));
    for (const g of scriptGlobs(dirname(pj).replace(/^\.$/, ""), String(body))) {
      if (!globsByName.has(name)) globsByName.set(name, []);
      globsByName.get(name).push(g);
    }
  }
}

const seedTexts = [];
for (const f of ENTRY_FILES) seedTexts.push(readIfExists(f));
const gitLabCommands = gitLabTestCommands(readIfExists(GITLAB_WORKFLOW));
seedTexts.push(...gitLabCommands);
if (existsSync(WORKFLOW_DIR)) {
  for (const e of readdirSync(WORKFLOW_DIR)) {
    if (/\.ya?ml$/.test(e)) seedTexts.push(readIfExists(join(WORKFLOW_DIR, e)));
  }
}

// Transitively expand: a reached text invokes script names; those bodies are
// themselves reached and may invoke more. Bounded by the script set, so it
// terminates.
const reachedScriptNames = new Set();
const corpusParts = [...seedTexts];
const invocationsIn = (text) => {
  const names = new Set();
  const pats = [
    /pnpm\s+(?:run\s+)?([a-z0-9:_-]+)/gi,
    /pnpm\s+--filter\s+\S+\s+run\s+([a-z0-9:_-]+)/gi,
    /npm\s+run\s+([a-z0-9:_-]+)/gi,
    /pnpm\s+-r\s+run\s+([a-z0-9:_-]+)/gi,
  ];
  for (const re of pats) for (const m of text.matchAll(re)) names.add(m[1]);
  return names;
};
let frontier = new Set();
for (const t of seedTexts) for (const n of invocationsIn(t)) frontier.add(n);
while (frontier.size > 0) {
  const next = new Set();
  for (const name of frontier) {
    if (reachedScriptNames.has(name)) continue;
    reachedScriptNames.add(name);
    for (const body of scriptsByName.get(name) ?? []) {
      corpusParts.push(body);
      for (const n of invocationsIn(body)) if (!reachedScriptNames.has(n)) next.add(n);
    }
  }
  frontier = next;
}
const CORPUS = corpusParts.join("\n");
const globRules = [...reachedScriptNames].flatMap((n) => globsByName.get(n) ?? []);

// Playwright contributes a whole directory rather than named files.
let playwrightDirs = [];
for (const cfg of ["playwright.config.ts", "scripts/playwright.config.ts"]) {
  const body = readIfExists(cfg);
  if (!body) continue;
  const reachesPlaywright = /playwright/i.test(CORPUS);
  for (const m of body.matchAll(/testDir:\s*["'`]([^"'`]+)["'`]/g)) {
    if (reachesPlaywright) {
      playwrightDirs.push(join(cfg.includes("/") ? cfg.split("/")[0] : ".", m[1].replace(/^\.\//, "")));
    }
  }
}

// The shared build-regression runner's --suite mode runs EVERY tracked allowlisted test under one
// directory on every invocation (scripts/check-local-build-regressions.mjs). A directory contributes
// its allowlisted files ONLY through an actual executable registration, never through prose:
//   * a step in the list `scripts/preflight.mjs` ITERATES whose cmd array is exactly
//     ["node", "scripts/check-local-build-regressions.mjs", "--suite", "<dir>"]. The list is read
//     from the runner (`--list-steps`), never parsed out of its source, so a block comment, a
//     template string or an unused array that merely looks like a step credits nothing — the same
//     rule, and the same structural guard (runnerShapeOk), as scripts/check-gate-self-tests-run.mjs.
//     A runner that fails that guard, does not answer, or prints anything but a non-empty JSON array
//     of { cmd: string[] } steps credits nothing (fail-closed). A heavy or needsNativeBuild step is
//     skippable by preflight and credits nothing;
//   * a GitHub workflow `run:` or active GitLab `script:` command, judged by the SAME matcher the parity gates use
//     (lib/workflow-invocation.mjs: comments stripped, quotes masked, command position only, so a
//     `# comment`, an `echo node …`, a `name:` label or a continue-on-error step credits nothing),
//     whose argument list is exactly `--suite <dir>`.
// The operand must be one well-formed directory under scripts/ or lib/; a missing, extra, quoted or
// malformed operand credits nothing. Only files the runner would execute count: its own allowlist
// decides, imported rather than restated.
const SUITE_DIR_RE = /^(?:scripts|lib)(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;
const suiteDirsFromListing = (stdout) => {
  const dirs = new Set();
  const line = String(stdout ?? "").split("\n").filter((l) => l.trim() !== "").pop() ?? "";
  let list;
  try { list = JSON.parse(line); } catch { return []; }
  if (!Array.isArray(list) || list.length === 0 ||
      !list.every((st) => st && typeof st === "object" && Array.isArray(st.cmd) && st.cmd.every((x) => typeof x === "string"))) return [];
  for (const st of list) {
    if (st.heavy === true || st.needsNativeBuild === true) continue;
    const c = st.cmd;
    if (c.length === 4 && c[0] === "node" && c[1] === SUITE_RUNNER && c[2] === "--suite" && SUITE_DIR_RE.test(c[3])) dirs.add(c[3]);
  }
  return [...dirs];
};
// The runner's own listing, under the shape guard. `runnerPath` is a preflight-shaped file; its
// source must pass runnerShapeOk or nothing is listed.
const listRunner = (runnerPath, cwd) => {
  let source;
  try { source = readFileSync(runnerPath, "utf8"); } catch { return ""; }
  if (!runnerShapeOk(source)) return "";
  const r = spawnSync(process.execPath, [runnerPath, "--list-steps"], { cwd, encoding: "utf8", timeout: 60_000, killSignal: "SIGKILL", maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 && !r.error ? r.stdout ?? "" : "";
};
const suiteDirsFromCommands = (commands) => {
  const dirs = new Set();
  const re = new RegExp(`${SEP}${ENV}node[ \\t]+${SUITE_RUNNER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}((?:[ \\t]+[^\\s;&|()]+)*)`, "gm");
  for (const m of commands.join("\n").matchAll(re)) {
    const args = m[1].split(/\s+/).filter(Boolean);
    if (args.length === 2 && args[0] === "--suite" && SUITE_DIR_RE.test(args[1])) dirs.add(args[1]);
  }
  return [...dirs];
};
const suiteDirsFromWorkflow = (rawText) =>
  suiteDirsFromCommands(runCommands(stripYamlComments(rawText)).map(maskQuoted));
const suiteDirsFrom = ({ listing = "", workflows = [], commands = [] }) =>
  [...new Set([...suiteDirsFromListing(listing), ...workflows.flatMap(suiteDirsFromWorkflow), ...suiteDirsFromCommands(commands)])];
// The suite runs TRACKED files only, enumerated by the runner's own git(root, args): cwd = the repo
// root, every SCRATCH_GIT_SCRUB key removed. This checker enumerates under the SAME custody, so an
// inherited GIT_DIR / GIT_INDEX_FILE / GIT_WORK_TREE cannot credit a file from another repository or
// index that the real suite would never run. If git cannot answer, nothing is credited through
// --suite (fail-closed: unknown never means reached).
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const trackedFilesIn = (root, baseEnv = process.env) => {
  const env = { ...baseEnv };
  for (const k of SCRATCH_GIT_SCRUB) delete env[k];
  const r = spawnSync("git", ["ls-files", "-z"], { cwd: root, env, shell: false, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 && !r.error ? new Set(r.stdout.split("\0").filter(Boolean)) : new Set();
};
const trackedFiles = trackedFilesIn(REPO_ROOT);
const suiteReaches = (file, dirs, tracked = trackedFiles) =>
  dirs.some((d) => file.startsWith(`${d}/`)) && allowlistRefusal(file) === null && tracked.has(file);
const workflowTexts = existsSync(WORKFLOW_DIR)
  ? readdirSync(WORKFLOW_DIR).filter((e) => /\.ya?ml$/.test(e)).map((e) => readIfExists(join(WORKFLOW_DIR, e)))
  : [];
const preflightListing = listRunner(join(REPO_ROOT, "scripts/preflight.mjs"), REPO_ROOT);
const suiteDirs = suiteDirsFrom({ listing: preflightListing, workflows: workflowTexts, commands: gitLabCommands });

// ── enumerate test-shaped files ──────────────────────────────────────────────
const testFiles = [];
const walkTests = (d) => {
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    if (SKIP_DIR.test(p)) continue;
    if (statSync(p).isDirectory()) walkTests(p);
    else if (TEST_FILE.test(e)) testFiles.push(p.replace(/^\.\//, ""));
  }
};
walkTests(".");

// A path is named by a runner only when it appears as a whole token: not as the tail of a longer
// file name (`latency-format.test.ts` must never credit `format.test.ts`) and not as the suffix of a
// longer directory path. The characters that may NOT sit directly before or after it are the ones a
// path or file name is made of. Pure over its corpus so the self-test can run it on a synthetic one.
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const namedInCorpus = (corpus, path) =>
  new RegExp(`(?:(?<![A-Za-z0-9_./-])|(?<=(?:^|[\\s"'=:])\\./))${escapeRe(path)}(?![A-Za-z0-9_-])`).test(corpus);

// The corpus-only part of `reaches`: exact path, then the path relative to each owning package
// directory (scripts run with that cwd). There is NO basename credit: that was a substring match
// on `file.split("/").pop()` and credited a file because a different file with the same tail was
// named (format.test.ts credited by latency-format.test.ts).
export function corpusReach(file, corpus) {
  if (namedInCorpus(corpus, file)) return "path named by a runner";
  const parts = file.split("/");
  const base = parts[parts.length - 1];
  for (let i = 1; i < parts.length; i += 1) {
    const rel = parts.slice(i).join("/");
    if (rel !== base && namedInCorpus(corpus, rel)) return `package-relative path (${rel})`;
  }
  return null;
}

function reaches(file) {
  const named = corpusReach(file, CORPUS) ?? globReach(file, globRules);
  if (named) return named;
  for (const dir of playwrightDirs) if (file.startsWith(dir.replace(/^\.\//, ""))) return "playwright testDir";
  if (suiteReaches(file, suiteDirs)) return "shared runner --suite directory";
  return null;
}

const declarationFor = (file) => {
  for (const [key, reason] of DECLARED_UNEXECUTED) {
    if (key.endsWith("/") ? file.startsWith(key) : file === key) return { key, reason };
  }
  return null;
};

// Which declared keys match NOTHING in a given corpus — the reverse of
// `declarationFor`, and the direction this gate never checked.
//
// The header above has always said a stale declaration is fatal, and the
// security-reference entry said porting the last spec "deletes this entry, which
// this gate then enforces because a stale exemption fails". NEITHER WAS TRUE until
// now: resolution only ever ran file → declaration, so a key pointing at a
// directory that had been emptied or renamed was never looked at again. Measured on
// 2026-09-02 by removing tests/security-reference/ and re-running: the gate printed
// `0 problem(s)` and exited 0 over a dead exemption.
//
// That is this file's own defect class, one level up. An unexecuted test is false
// assurance about code; a stale exemption is false assurance about the gate — it
// reads as "someone decided this deliberately" long after the thing decided about is
// gone, and it is the line a reader trusts INSTEAD of looking.
//
// Takes its corpus and its declarations as arguments so the self-test below can run
// it against a synthetic pair. First key wins, exactly as `declarationFor` resolves,
// so a key is never called stale for a file another key absorbed.
const staleKeys = (files, decls) => {
  const matched = new Set();
  for (const file of files) {
    for (const [key] of decls) {
      if (key.endsWith("/") ? file.startsWith(key) : file === key) {
        matched.add(key);
        break;
      }
    }
  }
  return [...decls.keys()].filter((k) => !matched.has(k));
};

// ── self-test ────────────────────────────────────────────────────────────────
{
  const FILE_FLOOR = 5;
  const SCRIPT_FLOOR = 10;
  const knownReached = testFiles.find((f) => f.includes("api-server/test/api.test.mjs"));
  const positive = knownReached ? reaches(knownReached) !== null : false;
  const negative = reaches("nowhere/definitely-not-invoked.test.ts") === null;
  // The stale-exemption detector, driven both ways against a synthetic corpus. A
  // detector that cannot fire would let every dead key through in silence, which is
  // precisely the state this check was added to end.
  const stalePositive = staleKeys(["a/b.test.ts"], new Map([["gone/", "r"]])).join() === "gone/";
  const staleNegative = staleKeys(["a/b.test.ts"], new Map([["a/", "r"]])).length === 0;
  // The --suite contribution, both ways. Positive: a step the runner ITERATES and a workflow `run:`
  // each register their directory, and a tracked allowlisted file under it is reached. Negative:
  // nothing that does not EXECUTE the suite registers anything (comment, echo, name label, other
  // script; in a preflight-shaped runner: a line inside a multiline block comment, a multiline
  // template string, an unused array, a heavy or native-build step, a runner failing the shape
  // guard), a missing/extra/quoted/malformed operand registers nothing, and inside a registered
  // directory a sibling, a .ts file, a non-boundary prefix and an untracked file stay unreached.
  // The synthetic runners are real files run with `--list-steps`, outside the checkout.
  const SUITE_STEP = '  { name: "s", cmd: ["node", "scripts/check-local-build-regressions.mjs", "--suite", "scripts/x/test"] },';
  const OTHER_STEP = '  { name: "o", cmd: ["node", "scripts/other.mjs"] },';
  const LIST_BLOCK_SRC =
    'if (process.argv.includes("--list-steps")) {\n' +
    '  await new Promise((done) => process.stdout.write(JSON.stringify(STEPS.map((s) => ({ name: s.name, cmd: s.cmd, heavy: s.heavy === true, needsNativeBuild: s.needsNativeBuild === true }))) + "\\n", done));\n' +
    '  process.exit(0);\n}\n';
  const runnerSrc = (steps, extra = "", block = LIST_BLOCK_SRC, between = "") =>
    `const STEPS = [\n${steps.join("\n")}\n];\n${extra}\n${block}${between}for (const step of STEPS) { void step; }\n`;
  const scratch = mkdtempSync(join(tmpdir(), "test-execution-runner-"));
  let runnerN = 0;
  const listingOf = (source) => {
    const f = join(scratch, `runner-${(runnerN += 1)}.mjs`);
    writeFileSync(f, source);
    return listRunner(f, scratch);
  };
  const dirsOfRunner = (source) => suiteDirsFrom({ listing: listingOf(source) });
  const BT = "`";
  const DEAD = {
    blockComment: runnerSrc([OTHER_STEP], `/*\n${SUITE_STEP}\n*/`),
    template: runnerSrc([OTHER_STEP], `const T = ${BT}\n${SUITE_STEP}\n${BT};\nvoid T;`),
    unusedArray: runnerSrc([OTHER_STEP], `const UNUSED = [\n${SUITE_STEP}\n];\nvoid UNUSED;`),
  };
  // Each dead-source control must carry the exact live-looking line on its own and pass the shape
  // guard, so the refusal is the listing's, not an accident of the fixture. Every runner is listed
  // inside the try; the finally removes ONLY the directory this invocation's mkdtemp returned.
  let deadControlsBite = false;
  let PF = "";
  let runnerNegative = false;
  let exitControlBites = false;
  try {
    // Exit status: the listing is valid JSON naming the suite step, but the runner exits 3 from an
    // exit handler (the same negative control scripts/check-gate-self-tests-run.mjs uses). The raw
    // spawn proves the output alone would credit it, so the refusal is the status check's.
    const EXIT3 = runnerSrc([OTHER_STEP, SUITE_STEP], 'process.on("exit", () => { process.exitCode = 3; });');
    const exitFile = join(scratch, "runner-exit3.mjs");
    writeFileSync(exitFile, EXIT3);
    const raw = spawnSync(process.execPath, [exitFile, "--list-steps"], { cwd: scratch, encoding: "utf8", timeout: 60_000, killSignal: "SIGKILL" });
    exitControlBites =
      runnerShapeOk(EXIT3) && raw.status === 3 &&
      suiteDirsFromListing(raw.stdout).join() === "scripts/x/test" &&
      listRunner(exitFile, scratch) === "";
    deadControlsBite = Object.values(DEAD).every((src) => src.split("\n").includes(SUITE_STEP) && runnerShapeOk(src));
    PF = listingOf(runnerSrc([OTHER_STEP, SUITE_STEP]));
    runnerNegative =
      dirsOfRunner(DEAD.blockComment).length === 0 &&
      dirsOfRunner(DEAD.template).length === 0 &&
      dirsOfRunner(DEAD.unusedArray).length === 0 &&
      dirsOfRunner(runnerSrc([OTHER_STEP, `  // ${SUITE_STEP.trim()}`])).length === 0 &&
      dirsOfRunner(runnerSrc([OTHER_STEP, '  { name: "s", cmd: ["node", "scripts/check-local-build-regressions.mjs", "--suite", "scripts/x/test", "x"] },'])).length === 0 &&
      dirsOfRunner(runnerSrc([OTHER_STEP, '  { name: "s", cmd: ["node", "scripts/check-local-build-regressions.mjs", "--suite", "../etc"] },'])).length === 0 &&
      dirsOfRunner(runnerSrc([OTHER_STEP, '  { name: "s", cmd: ["node", "scripts/check-local-build-regressions.mjs", "--suite"] },'])).length === 0 &&
      dirsOfRunner(runnerSrc([OTHER_STEP, '  { name: "s", heavy: true, cmd: ["node", "scripts/check-local-build-regressions.mjs", "--suite", "scripts/x/test"] },'])).length === 0 &&
      dirsOfRunner(runnerSrc([OTHER_STEP, '  { name: "s", needsNativeBuild: true, cmd: ["node", "scripts/check-local-build-regressions.mjs", "--suite", "scripts/x/test"] },'])).length === 0 &&
      // shape guard: the step is live but the runner has no listing block before its loop
      dirsOfRunner(runnerSrc([OTHER_STEP, SUITE_STEP], "", "")).length === 0 &&
      // shape guard: the listing names the step, but the loop then runs a different list
      dirsOfRunner(runnerSrc([OTHER_STEP, SUITE_STEP], "", LIST_BLOCK_SRC, "STEPS.length = 0;\n")).length === 0 &&
      // a runner that prints something other than one JSON array of steps
      dirsOfRunner(runnerSrc([OTHER_STEP, SUITE_STEP], "", LIST_BLOCK_SRC.replace("JSON.stringify(STEPS.map", "String(STEPS.map"))).length === 0;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  const WF = "jobs:\n  a:\n    steps:\n      - name: s\n        run: node scripts/check-local-build-regressions.mjs --suite scripts/y/test\n";
  const wf = (line) => `jobs:\n  a:\n    steps:\n      - name: s\n        ${line}\n`;
  const sd = suiteDirsFrom({ listing: PF, workflows: [WF] });
  const tr = new Set(["scripts/x/test/a.test.mjs", "scripts/y/test/b.test.mjs", "scripts/x/other/a.test.mjs", "scripts/x/test/a.test.ts", "scripts/x/testing/a.test.mjs"]);
  const suitePositive =
    sd.slice().sort().join() === "scripts/x/test,scripts/y/test" &&
    suiteReaches("scripts/x/test/a.test.mjs", sd, tr) &&
    suiteReaches("scripts/y/test/b.test.mjs", sd, tr);
  const none = (o) => suiteDirsFrom(o).length === 0;
  const suiteNegative =
    none({ workflows: [wf("# run: node scripts/check-local-build-regressions.mjs --suite scripts/x/test")] }) &&
    none({ workflows: [wf("run: echo node scripts/check-local-build-regressions.mjs --suite scripts/x/test")] }) &&
    none({ workflows: [wf("run: true # node scripts/check-local-build-regressions.mjs --suite scripts/x/test")] }) &&
    none({ workflows: ["jobs:\n  a:\n    steps:\n      - name: node scripts/check-local-build-regressions.mjs --suite scripts/x/test\n        run: true\n"] }) &&
    none({ workflows: [wf("run: node scripts/check-local-build-regressions.mjs --suite")] }) &&
    none({ workflows: [wf("run: node scripts/check-local-build-regressions.mjs --suite scripts/x/test extra")] }) &&
    none({ workflows: [wf("run: node scripts/check-local-build-regressions.mjs --suite ../x/test")] }) &&
    none({ workflows: [wf('run: node scripts/check-local-build-regressions.mjs --suite "scripts/x/test"')] }) &&
    none({ workflows: [wf("run: node scripts/other.mjs --suite scripts/x/test")] }) &&
    deadControlsBite &&
    exitControlBites &&
    runnerNegative &&
    suiteDirsFrom({ listing: "not json" }).length === 0 &&
    suiteDirsFrom({ listing: "[]" }).length === 0 &&
    none({}) &&
    !suiteReaches("scripts/x/test/untracked.test.mjs", sd, tr) &&
    !suiteReaches("scripts/x/other/a.test.mjs", sd, tr) &&
    !suiteReaches("scripts/x/test/a.test.ts", sd, tr) &&
    !suiteReaches("scripts/x/testing/a.test.mjs", sd, tr);
  // Exact matching, driven both ways. The corpus names `src/lib/latency-format.test.ts` only; a
  // DIFFERENT file `format.test.ts` shares its tail and must not be credited (the old rule was
  // `CORPUS.includes(basename)`). `oldBasenameRule` replays that rule so the control proves the
  // fixture would have been credited by it: a case that cannot fail on the old matching proves nothing.
  const NAMED = "pnpm exec node --test src/lib/latency-format.test.ts ./test/api.test.mjs";
  const oldBasenameRule = (f) => NAMED.includes(f.split("/").pop());
  const exactNegative =
    oldBasenameRule("artifacts/x/src/lib/format.test.ts") === true &&
    corpusReach("artifacts/x/src/lib/format.test.ts", NAMED) === null &&
    corpusReach("artifacts/x/src/other/api.test.mjs", NAMED) === null &&
    corpusReach("artifacts/x/xtest/api.test.mjs", NAMED) === null;
  const exactPositive =
    corpusReach("artifacts/x/src/lib/latency-format.test.ts", NAMED) === "package-relative path (src/lib/latency-format.test.ts)" &&
    corpusReach("artifacts/x/test/api.test.mjs", NAMED) === "package-relative path (test/api.test.mjs)" &&
    corpusReach("src/lib/latency-format.test.ts", NAMED) === "path named by a runner";
  const GB = scriptGlobs("artifacts/p", 'node --test "src/**/*.test.ts"');
  const globPositive =
    GB.length === 1 &&
    globReach("artifacts/p/src/lib/zz.test.ts", GB) !== null &&
    globReach("artifacts/p/src/zz.test.ts", GB) !== null &&
    globReach("artifacts/p/src/a/b/c/zz.test.ts", GB) !== null;
  const globNegative =
    globReach("artifacts/p/test/zz.test.ts", GB) === null &&
    globReach("artifacts/p/zz.test.ts", GB) === null &&
    globReach("artifacts/p/src/lib/zz.test.mjs", GB) === null &&
    globReach("artifacts/q/src/lib/zz.test.ts", GB) === null &&
    globReach("artifacts/pp/src/lib/zz.test.ts", GB) === null &&
    scriptGlobs("a", "node --test src/lib/a.test.ts").length === 0 &&
    scriptGlobs("a", 'node --test "../x/*.test.ts"').length === 0;
  const gitLabFixture = `
workflow:
  rules:
    - if: '$CI_PIPELINE_SOURCE == "merge_request_event"'
    - when: never
variables:
  script: node --test fixtures/gitlab/variable.test.mjs
.hidden:
  script: node --test fixtures/gitlab/hidden.test.mjs
disabled:
  rules:
    - when: never
  script: node --test fixtures/gitlab/disabled.test.mjs
cloud-evidence:
  rules:
    - if: '${CLOUD_EVIDENCE_IF}'
      when: never
    - if: '$CI_PIPELINE_SOURCE == "merge_request_event"'
  script: node --test fixtures/gitlab/cloud.test.mjs
cloud-lookalike:
  rules:
    - if: '$CI_MERGE_REQUEST_SOURCE_BRANCH_NAME =~ /^claude\\//'
      when: never
    - if: '$CI_PIPELINE_SOURCE == "merge_request_event"'
  script: node --test fixtures/gitlab/lookalike.test.mjs
push-only:
  rules:
    - if: '$CI_PIPELINE_SOURCE == "push"'
  script: node --test fixtures/gitlab/push.test.mjs
or-sources:
  rules:
    - if: '$CI_PIPELINE_SOURCE == "web" || $CI_PIPELINE_SOURCE == "merge_request_event"'
  script: node --test fixtures/gitlab/or-sources.test.mjs
and-mixed:
  rules:
    - if: '$CI_PIPELINE_SOURCE == "merge_request_event" && $CI_COMMIT_BRANCH == "main"'
  script: node --test fixtures/gitlab/and-mixed.test.mjs
or-other-variable:
  rules:
    - if: '$CI_PIPELINE_SOURCE == "merge_request_event" || $FORCE == "1"'
  script: node --test fixtures/gitlab/or-other-variable.test.mjs
active:
  before_script:
    - node --test fixtures/gitlab/helper.test.mjs
  script:
    - node --test fixtures/gitlab/only.test.mjs
    - echo node --test fixtures/gitlab/echo.test.mjs
    - node --help fixtures/gitlab/help.test.mjs
    - node --test --help fixtures/gitlab/test-help.test.mjs
    - node helper.mjs fixtures/gitlab/argument.test.mjs
    - pnpm --version fixtures/gitlab/version.test.mjs
    - 'node --test fixtures/gitlab/other.test.mjs # fixtures/gitlab/comment.test.mjs'
    - pnpm run fixture:test fixtures/gitlab/package-argument.test.mjs
    - node scripts/check-local-build-regressions.mjs --suite scripts/gitlab/test
`;
  const fixtureCommands = gitLabTestCommands(gitLabFixture);
  const gitLabCorpus = fixtureCommands.join("\n");
  const gitLabReach =
    corpusReach("fixtures/gitlab/only.test.mjs", gitLabCorpus) !== null &&
    corpusReach("fixtures/gitlab/other.test.mjs", gitLabCorpus) !== null &&
    corpusReach("fixtures/gitlab/cloud.test.mjs", gitLabCorpus) !== null &&
    corpusReach("fixtures/gitlab/or-sources.test.mjs", gitLabCorpus) !== null &&
    invocationsIn(gitLabCorpus).has("fixture:test") &&
    suiteDirsFrom({ commands: fixtureCommands }).includes("scripts/gitlab/test") &&
    ["variable", "hidden", "disabled", "lookalike", "push", "and-mixed", "or-other-variable", "helper", "echo", "help", "test-help", "argument", "version", "comment", "package-argument"]
      .every((name) => corpusReach(`fixtures/gitlab/${name}.test.mjs`, gitLabCorpus) === null);
  // #194: the exact draft-MR workflow rule is passed over (tests stay reached); a lookalike fails closed.
  const draftWorkflow = (cond) => `workflow:
  rules:
    - if: '${cond}'
      when: never
    - if: '$CI_PIPELINE_SOURCE == "merge_request_event"'
    - when: never
j:
  script: node --test fixtures/gitlab/draft.test.mjs
`;
  const draftReach = (cond) => corpusReach("fixtures/gitlab/draft.test.mjs", gitLabTestCommands(draftWorkflow(cond)).join("\n")) !== null;
  const draftRule = draftReach(DRAFT_MR_IF) && !draftReach('$CI_MERGE_REQUEST_DRAFT == "false"');
  // Same custody as the runner: inherited repository/index overrides change nothing.
  const overridden = trackedFilesIn(REPO_ROOT, {
    ...process.env,
    GIT_DIR: join(REPO_ROOT, "nonexistent-git-dir"),
    GIT_INDEX_FILE: join(REPO_ROOT, "nonexistent-index"),
    GIT_WORK_TREE: join(REPO_ROOT, "nonexistent-tree"),
  });
  // the real preflight registration is read from the real runner (not only from the workflow)
  const suiteLive = suiteDirsFromListing(preflightListing).includes("scripts/mac/local-brain/test");
  // scripts/lib is a registered suite too: a NEW tracked scripts/lib/**/*.test.{mjs,cjs,js} is persistently
  // covered with no per-test edit. Live = the real preflight lists the step AND the CI workflow runs it
  // (a preflight-only registration would leave CI blind). Fail-closed both ways: an untracked file and a
  // non-allowlisted extension are NOT reached, and a dir the suite is not registered for credits nothing.
  const libSuiteLive =
    suiteDirsFromListing(preflightListing).includes("scripts/lib") &&
    workflowTexts.some((t) => suiteDirsFromWorkflow(t).includes("scripts/lib"));
  const libTracked = new Set(["scripts/lib/x.test.mjs", "scripts/lib/deep/y.test.cjs", "scripts/lib/z.test.ts"]);
  const libReach =
    suiteReaches("scripts/lib/x.test.mjs", suiteDirs, libTracked) &&
    suiteReaches("scripts/lib/deep/y.test.cjs", suiteDirs, libTracked) &&
    !suiteReaches("scripts/lib/untracked.test.mjs", suiteDirs, libTracked) &&
    !suiteReaches("scripts/lib/z.test.ts", suiteDirs, libTracked) &&
    !suiteReaches("scripts/other/x.test.mjs", suiteDirs, new Set(["scripts/other/x.test.mjs"]));
  const suiteCustody =
    trackedFiles.size > 0 &&
    overridden.size === trackedFiles.size &&
    [...trackedFiles].every((f) => overridden.has(f));
  if (
    testFiles.length < FILE_FLOOR ||
    reachedScriptNames.size < SCRIPT_FLOOR ||
    !knownReached ||
    !positive ||
    !negative ||
    !stalePositive ||
    !staleNegative ||
    !suitePositive ||
    !suiteNegative ||
    !suiteLive ||
    !libSuiteLive ||
    !libReach ||
    !suiteCustody ||
    !exactNegative ||
    !exactPositive ||
    !globPositive ||
    !globNegative ||
    !gitLabReach ||
    !draftRule
  ) {
    console.error(
      "✗ SELF-TEST FAILED — " +
        `testFiles=${testFiles.length} (floor ${FILE_FLOOR}), reachedScripts=${reachedScriptNames.size} ` +
        `(floor ${SCRIPT_FLOOR}), knownReached=${knownReached ?? "(none found)"}, positive=${positive}, ` +
        `negative=${negative}, stalePositive=${stalePositive}, staleNegative=${staleNegative}, ` +
        `suitePositive=${suitePositive}, suiteNegative=${suiteNegative}, suiteLive=${suiteLive}, libSuiteLive=${libSuiteLive}, libReach=${libReach}, suiteCustody=${suiteCustody}, gitLabReach=${gitLabReach}, draftRule=${draftRule}, globPositive=${globPositive}, globNegative=${globNegative}. ` +
        "The reachability derivation has drifted from how this repo invokes tests; " +
        "a gate that resolves nothing is green about nothing.",
    );
    process.exit(1);
  }
}

// `--reach-json [path ...]` — answer "would a runner reach this path?" for the given paths (or, with
// none, every enumerated test file) as one JSON object { path: how | null } and exit 0, AFTER the
// self-test above, so a drifted derivation never answers. A named path is judged as if it were a
// tracked file (it may not exist yet: the admission check asks about tests a task PLANS to create);
// the runner's own allowlist and --suite directories still decide. Used by
// scripts/mac/local-brain/admission-check.mjs so there is ONE reachability rule, not two.
if (process.argv.includes("--reach-json")) {
  const named = process.argv.slice(process.argv.indexOf("--reach-json") + 1).filter((a) => !a.startsWith("--"));
  const answer = {};
  for (const f of named.length > 0 ? named : testFiles.slice().sort()) {
    const how = corpusReach(f, CORPUS) ?? globReach(f, globRules) ??
      (playwrightDirs.some((d) => f.startsWith(d.replace(/^\.\//, ""))) ? "playwright testDir" : null) ??
      (suiteReaches(f, suiteDirs, new Set([f])) ? "shared runner --suite directory" : null);
    answer[f] = how;
  }
  process.stdout.write(`${JSON.stringify(answer)}\n`);
  process.exit(0);
}

console.log("Test execution — a test no runner reaches is not coverage\n");
let problems = 0;
let reachedCount = 0;
let declaredCount = 0;

for (const file of testFiles.sort()) {
  const how = reaches(file);
  const declared = declarationFor(file);
  if (how) {
    reachedCount += 1;
    if (declared) {
      console.error(
        `  ✗ ${file}: now REACHED by a runner (${how}), but still carries a declared-unexecuted entry ` +
          `"${declared.key}" — remove the exemption, it has outlived its reason`,
      );
      problems += 1;
    }
    continue;
  }
  if (declared) {
    declaredCount += 1;
    console.log(`  · ${file}: DECLARED unexecuted — ${declared.reason.slice(0, 80)}…`);
    continue;
  }
  console.error(
    `  ✗ ${file}: NO runner reaches this file. It is not coverage, and a directory listing cannot tell.\n` +
      "      Wire it to a script preflight or CI runs, delete it, or declare it in\n" +
      "      DECLARED_UNEXECUTED with the reason and the disposition that retires it.",
  );
  problems += 1;
}

for (const key of staleKeys(testFiles, DECLARED_UNEXECUTED)) {
  console.error(
    `  ✗ DECLARED_UNEXECUTED key "${key}" matches no test file in the corpus. The exemption has\n` +
      "      outlived the thing it exempted — delete the entry. A declaration nobody can reach is a\n" +
      "      reason a reader trusts instead of looking.",
  );
  problems += 1;
}

console.log(
  `\ntest-execution: ${testFiles.length} test files, ${reachedCount} reached, ${declaredCount} declared unexecuted, ` +
    `${problems} problem(s); ${reachedScriptNames.size} scripts reached transitively from ${ENTRY_FILES.length} entry ` +
    "points + the CI workflows; self-test green",
);
if (problems > 0) {
  console.error("\nTest-execution gate FAILED — an unexecuted test is false assurance wearing a test's name.");
  process.exit(1);
}
console.log("Test-execution gate passed — every test file is run, or declared with a reason.");
