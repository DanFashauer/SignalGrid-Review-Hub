#!/usr/bin/env node
// Publish one reviewed local-brain build on the forge selected by current activation custody.
//
//   node scripts/mac/brain-proposal-pr.mjs --job <id> [--db <sqlite>]           # dry run (default)
//   node scripts/mac/brain-proposal-pr.mjs --job <id> --publish --activation-sha256 <sha256>
//   node scripts/mac/brain-proposal-pr.mjs --list-review [--not-before <ISO>] [--db <sqlite>]
//     --list-status-json adds count-only status and requires --not-before.
//   node scripts/mac/brain-proposal-pr.mjs --list-prepare --not-before <ISO> [--db <sqlite>] # private requests only
//   node scripts/mac/brain-proposal-pr.mjs --self-test
//   node scripts/mac/brain-proposal-pr.mjs --qualify-scanner --binary <private-binary> --output <new-private-dir> --host-fd <inherited-fd> --parent-pid <parent>
//
// The local brain (~/SignalGrid-Local-AI, not a git repo) runs build jobs in isolated worktrees
// and leaves its edits UNCOMMITTED there, on an old base. This route reads the job from the
// brain's SQLite DB READ-ONLY, takes the worktree's diff against its own HEAD (untracked files
// via a TEMP index — the brain worktree is never mutated), refuses anything governance- or
// decision-shaped, replays the patch onto a fresh origin/SignalGrid_Alpha in a scratch worktree
// with `git apply --3way --index`, and — only with --publish — pushes brain/job-<id> and opens a
// review request. Codex and Claude review the request. The lane lands it under DR-037.
//
// REFUSES (exit 1): a job that is not kind=build, status=review, repo=SignalGrid-Review-Hub with
// a worktree; an empty diff; a changed path that classifyDiff calls OWNER_RESERVED or
// DECISION_PATH; a path in DENY (governance text classifyDiff calls autonomous — AGENTS.md was
// checked on 2026-11-02 and is); a path outside the repo or under artifacts/agent-heartbeats/; a
// patch that does not apply cleanly; a title/result naming a private path; and SAFETY_MACHINERY (scripts/**, workflows, fixtures) too — a local-brain build
// never changes the gates that judge it through this route.
//
// Publication screening is separate from full final-head validation and landing.
// --publish uses ordinary Git hooks and the account's existing credentials. A GitLab push opens
// its merge request. GitHub creates the PR only after reading back the exact pushed branch.

import { spawn, spawnSync } from "node:child_process";
import { accessSync, copyFileSync, existsSync, symlinkSync, linkSync, mkdtempSync, readFileSync, readSync, rmSync, writeFileSync, chmodSync, fchmodSync, mkdirSync, lstatSync, readdirSync, openSync, closeSync, fstatSync, fsyncSync, constants, realpathSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir, userInfo } from "node:os";
import { dirname, join, resolve, isAbsolute, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isBuiltin } from "node:module";
import { classifyDiff } from "../check-owner-gated-surfaces.mjs";
import { scratchGitOk, scrubProcessGitEnv } from "../lib/scratch-git.mjs";
import { isMainModule } from "../lib/is-main.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BASE = "SignalGrid_Alpha";
// Control authority follows the OS account, never a worker-supplied HOME.
const ACCOUNT_HOME = userInfo().homedir;
const GIT_BINARY = process.platform === "darwin" ? "/Applications/Xcode.app/Contents/Developer/usr/bin/git" : "/usr/bin/git";
const TOOL_PATH = "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin";
const DEFAULT_DB = join(ACCOUNT_HOME, "SignalGrid-Local-AI", "brain-state", "autonomy.sqlite3");
const DENY = [/^AGENTS\.md$/, /^CLAUDE\.md$/, /^docs\/DECISION_RECORDS\.md$/, /^\.github\//, /^\.gitlab-ci\.yml$/, /^\.gitlab\//, /^docs\/PURPOSE\.md$/, /^artifacts\/agent-heartbeats\//];
const PRIVATE = /[/\\](?:users|home)[/\\]|[a-z]:[/\\]users[/\\]|(?:\$\{?home\}?|%userprofile%|~)[/\\]|library[/\\]mobile\s+documents|icloud~md~obsidian|SignalGrid-Local-AI|brain-state|brain-worktrees|[/\\]private[/\\]|[/\\]var[/\\]folders[/\\]/i;
const PRIVATE_MARKUP = /\.obsidian(?:[/\\]|$)|\[\[[^\]\[\r\n]{1,240}\]\]|%%/i;
// PRIVATE_MARKUP stays whole for every path name, title, body, commit and any file whose type is not
// known. Only the two prose branches (wiki-link, %% comment) are skipped for a file with an explicit,
// known SOURCE extension, where [[1, 2]] (nested array) and %% (printf, shell) are ordinary code.
const PRIVATE_VAULT_PATH = /\.obsidian(?:[/\\]|$)/i;
const PRIVATE_WIKILINK = /\[\[[^\]\[\r\n]{1,240}\]\]/;
const PRIVATE_VAULT_COMMENT = /%%/;
// Source-file exemption list: exactly the languages this repository tracks as code that can carry a
// nested array or a printf-style %%. ts/tsx/js/jsx/mjs/cjs: web, api and scripts. py: scripts and
// tooling. sh: shell and launchd. swift/kt: the native apps. Deliberately NOT included: json, yaml,
// html, xml, csv, svg, toml, log (data and markup that carry free text), md/mdx/txt (prose), and
// anything unlisted. The LAST extension must be a source extension AND no inner extension may be
// md, mdx or txt: x.ts.md and notes.md.ts and x.txt.py are all prose.
const SOURCE_EXTENSIONS = new Set(["ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "sh", "swift", "kt"]);
// Residual cost of the narrowing, stated plainly: ANY [[...]] or %% typed inside a source file (for
// example in a code comment) passes this screen. Only an alias or heading link, [[...|...]] or
// [[...#...]], is still caught, and only when its content contains none of the code punctuation in
// the class below. The path, key and .obsidian screens still apply to every file.
const SOURCE_NOTE_LINK = /\[\[[^\]\[\r\n{}()<>;=,"'`$:+*\/\\&!?@%^~]*[|#][^\]\[\r\n{}()<>;=,"'`$:+*\/\\&!?@%^~]*\]\]/;
/** True only for a plain string path whose last extension is a known source extension, both as written and once normalized. */
const PROSE_EXTENSIONS = new Set(["md", "mdx", "txt"]);
function isSourcePath(path) {
  if (typeof path !== "string" || !path.length) return false;
  return [path, privacyText(path)].every((name) => {
    const base = name.split(/[/\\]/).pop(), dot = base.lastIndexOf(".");
    if (dot <= 0 || !SOURCE_EXTENSIONS.has(base.slice(dot + 1).toLowerCase())) return false;
    // Inner extensions: everything between the first and the last dot.
    return !base.slice(0, dot).split(".").slice(1).some((ext) => PROSE_EXTENSIONS.has(ext.toLowerCase()));
  });
}
const PRIVATE_DIRECTORY = /^(?:\.obsidian|\.trash|vaults?|private-notes)$/i;
const EXECUTION_CONTROL = /^(?:\.git(?:attributes|modules|config)?|\.npmrc|\.pnpmfile\.(?:cjs|mjs|js)|package\.(?:json5?|ya?ml)|pnpm-workspace\.ya?ml|pnpm-lock\.yaml|package-lock\.json|npm-shrinkwrap\.json|\.yarnrc(?:\.yml)?|yarn\.lock|\.pnp\.(?:cjs|loader\.mjs))$/i;
// Where a worker may ADD a file. The generic top-level folders, plus the source folders of this
// repository's three web applications, which live under artifacts/. The record folders that share
// that parent (results, evidence, heartbeats, raised hands) and every other application stay out.
const NEW_PUBLIC_DIRECTORY = /^(?:(?:docs|src|web|apps|packages|tests?|public|assets)|artifacts\/signalgrid-(?:app|desktop|mobile-pwa)\/src)\//;
// Exact pre-push source for ordinary and seeded managed claim updates.
const ORDINARY_PRE_PUSH_SHA = "141576f81238aed2b3a2743182a718a3fa5d3c94d9f54446c03f00a9e4c7a369";
const SCANNER_MANIFEST = join(ACCOUNT_HOME, "SignalGrid-Local-AI", "brain-state", "auto-publish-review", "scanner.json");
const PRIVACY_CLEARANCES = join(dirname(SCANNER_MANIFEST), "clearances");
const MAX_PRIVACY_TTL_MS = 6 * 60 * 60 * 1000;
// Controller source selection ceiling; matches the Python controller's MAX_CONTROLLER_SOURCES (c137). 100 stalled
// publication on 2026-12-14 03:38Z when the controller selected 101 sources.
const MAX_CONTROLLER_SOURCES = 200;
const SCANNER_SHA = "af9afd0ae3a0ff6d7f08c4ec4e28686b7e4de6962fe1eadecc497d15cdf731e2";
const CONFIG_SHA = "f8f048ee2de89e4e7932294673d66bdea4a2dafe3b6d1f6980a3df27789a9dce";
const SCAN_CONTROL = /^(?:\.git|\.gitleaksignore|\.gitleaks\.(?:toml|ya?ml|json))$/i;
const AWS_KEY = /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/;
const MAX_SCAN_FILE = 1 << 20, MAX_SCAN_TOTAL = 16 << 20;
const FACTS_MARKER = "SIGNALGRID_PUBLICATION_FACTS ";
// Set only inside the unexported synthetic self-test, never by run(), CLI or env.
let SELF_TEST_SCANNER = null;

class Refusal extends Error {}
const refuse = (m) => { throw new Refusal(m); };
// The one publication destination and the only merge-request address this publisher will report.
export const CANONICAL_REMOTE = "git@gitlab.com:DanFashauer/signalgrid-review-hub.git";
export const MERGE_REQUEST_BASE = "https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/";
const GITHUB_REPOSITORY = "github.com/DanFashauer/SignalGrid-Review-Hub";
const GITHUB_PULL_BASE = `https://${GITHUB_REPOSITORY}/pull/`;
const GITHUB_REMOTE = "git@github.com:DanFashauer/SignalGrid-Review-Hub.git";
// GitLab opens the merge request from push options. A value cannot hold a line break, so each one is
// written with the \n escape GitLab documents; text that already holds a backslash is refused, not guessed.
export function pushOptionValue(text) {
  if (typeof text !== "string" || !text || /[\\\r\0]/.test(text)) refuse("publication text cannot be carried as a push option");
  const value = text.replace(/\n/g, "\\n");
  // Git refuses a push option line near 65 KB, and it would do so after custody is claimed.
  if (Buffer.byteLength(value) > 60000) refuse("publication text is too long to be carried as a push option");
  return value;
}
// The merge request GitLab opened for this exact commit, from Git refs alone: exactly one
// refs/merge-requests/<n>/head must point at the published head. None, or more than one, is unknown.
export function mergeRequestFor(listing, head) {
  const found = String(listing).split("\n").map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.length === 2 && parts[0] === head)
    .map((parts) => /^refs\/merge-requests\/([1-9][0-9]{0,9})\/head$/.exec(parts[1])?.[1]).filter(Boolean);
  return found.length === 1 ? MERGE_REQUEST_BASE + found[0] : null;
}
// A reason that is safe to name to an operator: only ever built from a literal in this file, never from an
// underlying system error. Anything that is not one of these is reported without its message.
class FixedReason extends Error {}
class FixedRefusal extends Refusal {}
// What a published merge request says about itself. The commit message and the body are public and are
// screened and privacy-reviewed like the files, so they carry only what the diff itself supports: the file
// list and three fixed sentences. No job, branch or replay narration, no lane or role names, no record or
// classification names: a reviewer of public text has no source for any of those and must refuse them.
export const PUBLICATION_TEXT_FORBIDDEN = ["Mac lane", "owner's order", "DR-037", "OWNER_RESERVED", "Cloud lane", "DECISION_PATH", "SAFETY_MACHINERY", "Local-brain", "privacy clearance", "replayed"];
export function publicationCommitMessage(title) { return String(title).split("\n")[0]; }
export function publicationBody(files) {
  return [
    "## Summary", "", `Updates ${files.length} file${files.length === 1 ? "" : "s"}.`, "",
    "## What changed", "", ...files.map((f) => `- \`${f}\``), "",
    "## Validation", "", "Not yet validated here; current-head CI and review are required before landing.", "",
    "## Public-safety note", "", "Contains only the files listed above.", "",
    "## Remaining risks", "", "Correctness and completeness are not yet reviewed.", "",
  ].join("\n");
}
// The one output schema a stand-in review run is held to: this job, this request, this stage, and the full
// response shape the brain's reviewer uses. Compared whole; a missing or extra key refuses.
function standInSchema(job,requestSHA,kind,decision){return {type:'object',properties:{
  format:{type:'string',enum:['signalgrid-native-publication-review/v1']},job:{type:'string',enum:[job]},
  request_sha256:{type:'string',enum:[requestSHA]},review_kind:{type:'string',enum:[kind]},
  decision:{type:'string',enum:[decision,'reject','uncertain']},summary:{type:'string',minLength:1,maxLength:16000}},
  required:['format','job','request_sha256','review_kind','decision','summary'],additionalProperties:false};}
const reasonSuffix = (e) => (e instanceof FixedReason ? ": " + e.message : "");
const WITHHELD_UNNAMED = "privacy or source check refused";
const withheldReason = (e) => (e instanceof FixedRefusal ? e.message : WITHHELD_UNNAMED);
const LIST_REVIEW_UNEXPECTED = "ERROR: --list-review failed unexpectedly";
const withheldLine = ([id, why]) => `withheld ${id}: ${why}`;

/** Every git call goes through here; the self-test injects -c overrides via GIT_EXTRA. */
let GIT_EXTRA = [];
function gitEnv(extra = {}) {
  // Pass data and ordinary account credentials, not the caller's executable
  // startup/configuration channels (shell functions, Bash/Node preloads, package
  // manager overrides, dynamic-loader controls, Git helpers or proxy routing).
  // The existing account SSH agent/key remains available;
  // this changes only these child processes, never global configuration.
  const env = {};
  for (const key of ["SSH_AUTH_SOCK", "SSH_AGENT_PID", "LANG", "LC_ALL", "LC_CTYPE", "LC_MESSAGES", "TZ", "TMPDIR", "TMP", "TEMP", "__CF_USER_TEXT_ENCODING", "SYSTEMROOT", "WINDIR"]) {
    const value = process.env[key];
    if (typeof value === "string" && !/^\(\)\s*\{/.test(value)) env[key] = value;
  }
  if (SELF_TEST_SCANNER && process.env.SYNTHETIC_CONFIG_MARKER) env.SYNTHETIC_CONFIG_MARKER = process.env.SYNTHETIC_CONFIG_MARKER;
  const home = SELF_TEST_SCANNER?.gitHome ?? ACCOUNT_HOME;
  return { ...env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, ".config"),
    PATH: SELF_TEST_SCANNER?.toolPath ?? TOOL_PATH, ...extra,
    SSH_ASKPASS_REQUIRE: "never", GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1" };
}
function githubEnv() {
  const env = gitEnv();
  // Auth comes from the service account's existing configuration only.
  return { ...env, GH_HOST: "github.com", GH_REPO: GITHUB_REPOSITORY,
    GH_CONFIG_DIR: join(env.HOME, ".config", "gh"), GH_PROMPT_DISABLED: "1" };
}
function requireHookDependencies() {
  // The approved hook exits zero when pnpm is missing. Presence of the hook
  // therefore proves nothing unless its required tool is actually resolvable
  // in the same trusted PATH that Git and the hook will receive.
  for (const directory of gitEnv().PATH.split(":")) {
    if (!isAbsolute(directory)) refuse("publication tool path is not absolute");
    const candidate = join(directory, "pnpm");
    if (!existsSync(candidate)) continue;
    const path = realpathSync(candidate), st = lstatSync(path);
    if (!st.isFile() || ![0, process.getuid()].includes(st.uid) || st.nlink !== 1 || !(st.mode & 0o111) || (st.mode & 0o022)) refuse("mandatory pnpm hook dependency is not a trusted executable");
    return;
  }
  refuse("mandatory pnpm hook dependency is unavailable in the trusted PATH; publication refused");
}
function git(dir, args, env) {
  const r = spawnSync(GIT_BINARY, ["-C", dir, ...GIT_EXTRA, "-c", "core.fsmonitor=false", ...args], { encoding: "utf8", env: gitEnv(env), timeout: 120000, killSignal: "SIGKILL", maxBuffer: 64 << 20 });
  return { ok: !r.error && r.status === 0, out: r.stdout ?? "", err: (r.stderr ?? "") + (r.error ? r.error.message : "") };
}
function gitOk(dir, args, env) {
  const r = git(dir, args, env);
  if (!r.ok) throw new Error(`git ${args.join(" ")} failed: ${r.err.trim()}`);
  return r.out;
}

// A brief lock on the live brain DB should delay read-only publication checks.
// The connection-local PRAGMA also works on Node 22 without a constructor timeout.
const READ_DB_BUSY_MS = 5000;
const READ_DB_BUSY_PRAGMA = `PRAGMA busy_timeout = ${READ_DB_BUSY_MS}`;
const SYSTEM_SQLITE3 = "/usr/bin/sqlite3";
const DEFAULT_READ_DB_CLI = isBuiltin("node:sqlite") ? null : SYSTEM_SQLITE3;
const READ_DB_CLI_ARGS = ["-batch", "-init", "/dev/null", "-readonly", "-json", "-cmd", `.timeout ${READ_DB_BUSY_MS}`];

async function readJob(db, id, sqliteCli = DEFAULT_READ_DB_CLI) {
  if (!existsSync(db)) refuse(`brain DB not found: ${db}`);
  const sql = "SELECT * FROM autonomy_jobs WHERE id = ?";
  if (sqliteCli === null) {
    const { DatabaseSync } = await import("node:sqlite");
    const d = new DatabaseSync(db, { readOnly: true });
    try {
      d.exec(READ_DB_BUSY_PRAGMA);
      return d.prepare(sql).get(id) ?? null;
    } finally { d.close(); }
  }
  // ponytail: CLI fallback only for a Node without node:sqlite; id is already [A-Za-z0-9_-].
  const r = spawnSync(sqliteCli, [...READ_DB_CLI_ARGS, `file:${db}?mode=ro`, sql.replace("?", `'${id}'`)], { encoding: "utf8" });
  if (r.status !== 0) refuse(`sqlite3 could not read ${db}: ${r.stderr.trim()}`);
  return JSON.parse(r.stdout || "[]")[0] ?? null;
}

/** Ids the Mac tick may publish: the publishable shape run() checks first, read-only, oldest first.
 *  (2026-11-06: #1885 sat at status=review until a person ran this script; lane-tick.sh step d3.) */
function timestamp(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) refuse("invalid timezone-bearing timestamp");
  const [year, month, day, hour, minute, second] = value.match(/\d+/g).slice(0, 6).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate() || hour > 23 || minute > 59 || second > 59 || !Number.isFinite(Date.parse(value))) refuse("invalid timezone-bearing timestamp");
  return Date.parse(value);
}

/** One read-only read of the review-shaped build rows, oldest first. Both listings select from it. */
async function reviewRows(db, sqliteCli = DEFAULT_READ_DB_CLI) {
  if (!existsSync(db)) refuse(`brain DB not found: ${db}`);
  const sql = "SELECT id, created_at, updated_at, cancel_requested, worktree FROM autonomy_jobs WHERE kind = 'build' AND status = 'review' AND repo = 'SignalGrid-Review-Hub' AND worktree IS NOT NULL ORDER BY updated_at, id";
  if (sqliteCli === null) {
    const { DatabaseSync } = await import("node:sqlite");
    const d = new DatabaseSync(db, { readOnly: true });
    try {
      d.exec(READ_DB_BUSY_PRAGMA);
      return d.prepare(sql).all();
    } finally { d.close(); }
  }
  const r = spawnSync(sqliteCli, [...READ_DB_CLI_ARGS, `file:${db}?mode=ro`, sql], { encoding: "utf8" });
  if (r.status !== 0) refuse(`sqlite3 could not read ${db}: ${r.stderr.trim()}`);
  return JSON.parse(r.stdout || "[]");
}

/** Created at or after the cutover and never updated before it was created. A timestamp
 *  that does not parse is not fresh; any other error is not swallowed. */
function freshSince(row, cutoff) {
  try {
    const created = timestamp(row.created_at), updated = timestamp(row.updated_at);
    return created >= cutoff && updated >= created;
  } catch (e) { if (!(e instanceof Refusal)) throw e; return false; }
}

export async function listReview(db = DEFAULT_DB, { notBefore, withheld } = {}) {
  const cutoff = notBefore === undefined ? null : timestamp(notBefore);
  const rows = await reviewRows(db);
  // Manual listing is read-only and retains its unbounded historical view.
  if (cutoff === null) return rows.map((row) => row.id).filter((id) => typeof id === "string" && /^[A-Za-z0-9_-]+$/.test(id));
  const eligible = [];
  for (const row of rows) {
    if (!/^[A-Za-z0-9_-]+$/.test(row.id ?? "") || row.cancel_requested !== 0 || !freshSince(row, cutoff)) continue;
    const hold = (why) => withheld?.push([String(row.id), why]);
    try {
      const job = await readJob(db, row.id), clearance = readPrivacyClearance(row.id);
      if (!job || clearance.value.request?.job_sha256 !== valueDigest(job) || clearance.value.request?.publisher_sha256 !== publisherDigest()) { hold("clearance does not match the current job or publisher"); continue; }
      if (!job.worktree || !existsSync(job.worktree)) { hold("job worktree is missing"); continue; }
      if (clearance.value.request.worker_uid !== worktreeOwner(job.worktree)) { hold("worktree owner differs from the cleared worker"); continue; }
      const { patch } = worktreePatch(job.worktree);
      const head = sourceGitBytes(job.worktree, ["rev-parse", "HEAD"]).toString("utf8").trim();
      if (!full40(head) || clearance.value.request.worker_head !== head) { hold("worktree head differs from the cleared head"); continue; }
      if (clearance.value.request.patch_sha256 !== digest(Buffer.from(patch))) { hold("worktree patch differs from the cleared patch"); continue; }
      requireHookDependencies();
      eligible.push(String(row.id));
    } catch (e) { if (!(e instanceof Refusal)) throw e; hold(withheldReason(e)); }
  }
  return eligible;
}

/** Private preparation is a separate read-only selection, never publication eligibility.
 * A fresh cutover is mandatory; actual dry-run validation still judges the source. */
export async function listPreparation(db = DEFAULT_DB, { notBefore } = {}) {
  if (notBefore === undefined) refuse("--list-prepare requires an explicit --not-before cutover");
  const cutoff = timestamp(notBefore);
  const cleared = new Set(await listReview(db, { notBefore }));
  const pending = [];
  // One read of the same ordered rows the manual listing shows; no reopen per id.
  for (const row of await reviewRows(db)) {
    const id = String(row.id);
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id) || cleared.has(id)) continue;
    if (row.cancel_requested !== 0 || !row.worktree || !existsSync(row.worktree)) continue;
    if (freshSince(row, cutoff)) pending.push(id);
  }
  return pending;
}

const decode = (s) => { try { const v = JSON.parse(s); return typeof v === "string" ? v : s; } catch { return s ?? ""; } };

/** The worktree's uncommitted change, untracked files included, without touching its index. */
function worktreePatch(wt) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "brain-idx-")));
  const env = { GIT_INDEX_FILE: join(tmp, "index") };
  const text = (bytes) => {
    try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch { refuse("worker Git data is not complete UTF-8"); }
  };
  try {
    rejectExecutableLocalConfig(wt);
    const head = text(sourceGitBytes(wt, ["rev-parse", "--verify", "HEAD"])).trim();
    const common = text(sourceGitBytes(wt, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).trim();
    if (!full40(head) || !isAbsolute(common) || /[\r\n\0]/.test(common)) refuse("worker Git object location is invalid");
    const objects = realpathSync(join(common, "objects"));
    if (/[\r\n\0]/.test(objects)) refuse("worker Git object location is invalid");
    // Only objects are shared. Every command that reads worktree contents uses
    // our private HEAD/config/index, so later worker filter/include changes
    // cannot become executable configuration in an add or diff.
    const gitDirectory = join(tmp, "git");
    mkdirSync(join(gitDirectory, "objects", "info"), { recursive: true, mode: 0o700 });
    mkdirSync(join(gitDirectory, "refs"), { mode: 0o700 });
    writeFileSync(join(gitDirectory, "config"), "[core]\nrepositoryformatversion = 0\nbare = false\n", { flag: "wx", mode: 0o400 });
    writeFileSync(join(gitDirectory, "HEAD"), head + "\n", { flag: "wx", mode: 0o400 });
    writeFileSync(join(gitDirectory, "objects/info/alternates"), objects + "\n", { flag: "wx", mode: 0o400 });
    const readWorker = (args) => sourceGitBytes(wt, args, env, gitDirectory);
    readWorker(["read-tree", "HEAD"]);
    const rawUntracked = text(readWorker(["ls-files", "--others", "--exclude-standard", "-z"]));
    if (rawUntracked && !rawUntracked.endsWith("\0")) refuse("worker path inventory is incomplete");
    const untracked = rawUntracked.split("\0").filter(Boolean);
    if (untracked.some((file) => !safePath(file))) refuse("unsafe publication path in new files");
    const governed = classifyDiff(untracked);
    if (governed.matched.length) refuse("new publication path is owner-gated: " + governed.matched.map((m) => m.category).join(", "));
    if (untracked.some((file) => !NEW_PUBLIC_DIRECTORY.test(file))) refuse("unsafe publication path in new files");
    readWorker(["add", "-N", "--", "."]);
    const patch = text(readWorker(["diff", "--binary", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "HEAD"]));
    const names = readWorker(["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--name-only", "-z", "HEAD"]);
    const nameText = text(names);
    if (nameText && !nameText.endsWith("\0")) refuse("worker path inventory is incomplete");
    const files = nameText.split("\0").filter(Boolean);
    return { patch, files };
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// A worker checkout is data. Read operations must never run its fsmonitor,
// filters, text conversion or hooks, or import its included configuration.
function sourceGitBytes(dir, args, extra = {}, gitDirectory = null) {
  const env = gitEnv({ ...extra, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "" });
  const location = ["-C", dir, ...(gitDirectory ? ["--git-dir", gitDirectory, "--work-tree", dir] : [])];
  const r = spawnSync(GIT_BINARY, ["--no-replace-objects", ...location, ...GIT_EXTRA, "-c", "protocol.allow=never", "-c", "core.fsmonitor=false", "-c", "core.attributesFile=/dev/null", "-c", "core.hooksPath=/dev/null", ...args],
    { env, timeout: 120000, killSignal: "SIGKILL", maxBuffer: 64 << 20 });
  if (r.error || r.status !== 0 || r.signal) refuse("cannot safely read complete worker Git data");
  return r.stdout;
}

function rejectExecutableLocalConfig(dir) {
  const raw = sourceGitBytes(dir, ["config", "--local", "--no-includes", "--null", "--list"]);
  const rows = raw.toString("utf8").split("\0").filter(Boolean);
  let perWorktree = false;
  for (const row of rows) {
    const key = row.split("\n", 1)[0];
    // A --local listing cannot see a worktree's own config.worktree, so the extension is never accepted
    // on trust: its presence, whatever its value, makes the physical file mandatory to validate.
    if (/^extensions\.worktreeconfig$/i.test(key)) { perWorktree = true; continue; }
    if (/^(?:filter\.|diff\..*\.(?:command|textconv)$|include(?:if)?\.|credential\.|protocol\.|url\..*\.(?:insteadof|pushinsteadof)$|remote\..*\.(?:promisor|partialclonefilter|uploadpack|receivepack|vcs)$|core\.(?:fsmonitor|sshcommand|gitproxy|askpass|alternaterefscommand)$|extensions\.partialclone$)/i.test(key)) refuse("worker Git execution configuration is refused");
  }
  if (perWorktree) requireInertWorktreeConfig(dir);
}

// The ONE per-worktree setting an application is known to write, and its one value. Not a pattern:
// any other key, value, duplicate, include or repository-interpretation setting refuses.
const INERT_WORKTREE_CONFIG_ROW = "codex.localenvironmentconfigpath\n__none__";

/** Validate the worktree's own PHYSICAL config.worktree; absent passes. Git reads the extension from
 *  the repository's own config and ignores a command-line override of it, so nothing here relies on
 *  one: the file is inspected, then parsed outside any repository with includes off. */
function requireInertWorktreeConfig(dir) {
  const admin = sourceGitBytes(dir, ["rev-parse", "--absolute-git-dir"]).toString("utf8").replace(/\n$/, "");
  if (!isAbsolute(admin) || /[\r\n\0]/.test(admin)) refuse("worker Git administrative location is invalid");
  const file = join(admin, "config.worktree");
  const identity = (st) => [st.dev, st.ino, st.size, st.mtimeMs, st.ctimeMs, st.mode, st.uid, st.nlink].join(":");
  let before;
  try { before = lstatSync(file); }
  catch (e) { if (e?.code === "ENOENT") return; refuse("worker per-worktree Git configuration cannot be inspected"); }
  if (!before.isFile() || before.nlink !== 1 || before.uid !== process.getuid() || (before.mode & 0o022) || !(before.mode & 0o400) || before.size > 4096) refuse("worker per-worktree Git configuration is not a plain owned file");
  const neutral = realpathSync(mkdtempSync(join(tmpdir(), "brain-wtc-")));
  try {
    const r = spawnSync(GIT_BINARY, ["config", "--file", file, "--no-includes", "--null", "--list"],
      { cwd: neutral, env: gitEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "", GIT_CEILING_DIRECTORIES: dirname(neutral) }), timeout: 30000, killSignal: "SIGKILL", maxBuffer: 1 << 20 });
    if (r.error || r.status !== 0 || r.signal) refuse("worker per-worktree Git configuration cannot be parsed");
    let after = null;
    try { after = lstatSync(file); } catch { /* judged below */ }
    if (!after || identity(after) !== identity(before)) refuse("worker per-worktree Git configuration changed during inspection");
    const found = r.stdout.toString("utf8").split("\0").filter(Boolean);
    if (found.length !== 1 || found[0] !== INERT_WORKTREE_CONFIG_ROW) refuse("worker per-worktree Git configuration is not the one permitted inert setting");
  } finally { rmSync(neutral, { recursive: true, force: true }); }
}

function privacyText(text) {
  let value = text.normalize("NFKC").replace(/[\u200b-\u200f\u2060\ufeff]/g, "");
  const point = (value) => {
    if (!Number.isInteger(value) || value < 0 || value > 0x10ffff) refuse("publication text has an invalid encoded code point");
    return String.fromCodePoint(value);
  };
  for (let i = 0; i < 4; i++) {
    const next = value.replace(/%([0-9a-f]{2})/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
      .replace(/\\(?:u\{([0-9a-f]{1,6})\}|u([0-9a-f]{4})|x([0-9a-f]{2}))/gi, (_, a, b, c) => point(parseInt(a ?? b ?? c, 16)))
      .replace(/&#(?:x([0-9a-f]+)|(\d+));/gi, (_, hex, dec) => point(parseInt(hex ?? dec, hex ? 16 : 10)))
      .replace(/&amp;/gi, "&")
      .replace(/&(?:sol|bsol);/gi, (s) => s.toLowerCase() === "&sol;" ? "/" : "\\")
      .normalize("NFKC").replace(/[\u200b-\u200f\u2060\ufeff]/g, "");
    if (next === value) break;
    value = next;
  }
  if (/%(?:[0-9a-f]{2}|u[0-9a-f]{4})|\\(?:u(?:[0-9a-f]{4}|\{[0-9a-f]{1,6}\})|x[0-9a-f]{2})|&(?:amp|sol|bsol|#(?:x[0-9a-f]+|\d+));/i.test(value)) refuse("publication text exceeds supported encoding bounds");
  return value;
}

const digest = (data) => createHash("sha256").update(data).digest("hex");
const ordered = (value) => {
  if (Array.isArray(value)) return value.map(ordered);
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, ordered(value[key])]));
  if (value === null || ["string", "boolean"].includes(typeof value) || typeof value === "number" && Number.isFinite(value)) return value;
  refuse("publication privacy identity is not complete JSON data");
};
const valueDigest = (value) => digest(Buffer.from(JSON.stringify(ordered(value))));
const publisherDigest = () => digest(readFileSync(fileURLToPath(import.meta.url)));
const full40 = (value) => /^[0-9a-f]{40}$/.test(value);
const sameFields = (a, b) => ["path", "sha256", "mode", "uid"].every((key) => a?.[key] === b?.[key]);
const PRIVATE_SCANNER_CASES = {
  "private-mobile-documents": "Library/Mobile Documents/com~apple~CloudDocs/note.md",
  "private-icloud": "iCloud~md~obsidian/vault/note.md",
  "private-home-variable": "$HOME/vault/note.md", "private-braced-home": "${HOME}/vault/note.md",
  "private-users": "/users/fixture/vault/note.md", "private-home": "/home/fixture/vault/note.md",
  "private-windows": "C:\\Users\\fixture\\vault\\note.md",
  "private-percent": "%2FUsers%2Ffixture%2Fvault%2Fnote.md",
  "private-double-percent": "%252FUsers%252Ffixture%252Fvault%252Fnote.md",
  "private-json": String.raw`\u002fUsers\u002ffixture\u002fvault\u002fnote.md`,
  "private-html": "&#47;Users&#47;fixture&#47;vault&#47;note.md",
  "private-obsidian": ".obsidian/workspace.json", "private-wikilink": "[[Private meeting note]]",
  "private-comment": "%% private meeting note %%",
  // Kind-bearing entry names (issue #2696). A string value is a prose entry that must produce a finding.
  // An object is { file, contents, returncode }: the entry name decides whether wiki-link and %% apply.
  "prose-entry-wikilink": { file: "entry-000001.prose", contents: "[[Private note]]", returncode: 2 },
  "prose-entry-comment": { file: "entry-000001.prose", contents: "%%comment%%", returncode: 2 },
  "unsuffixed-entry-wikilink": { file: "entry-000001", contents: "[[Private note]]", returncode: 2 },
  "unknown-suffix-entry-wikilink": { file: "entry-000001.txt", contents: "[[Private note]]", returncode: 2 },
  "source-entry-nested-array": { file: "entry-000001.source", contents: "return [[...items]];\nconst m = [[1, 2]];", returncode: 0 },
  "source-entry-comment-signature": { file: "entry-000001.source", contents: "printf '%%s\\n' x\n// %%comment%%", returncode: 0 },
  "source-entry-note-link": { file: "entry-000001.source", contents: "// [[Private note|alias]]", returncode: 2 },
  "source-entry-obsidian": { file: "entry-000001.source", contents: ".obsidian/workspace.json", returncode: 2 },
  "source-entry-home-path": { file: "entry-000001.source", contents: "const p = \"/Users/fixture/note\";", returncode: 2 },
  "source-entry-cloud-key": { file: "entry-000001.source", contents: "const k = \"" + "AKIA" + "QYLPMN5HHHFPZAM2" + "\";", returncode: 2 },
  // A header alone is not a finding for the scanner's own rule (it wants a body and footer); the JavaScript screen covers the header.
  "source-entry-private-key": { file: "entry-000001.source", contents: "-----BEGIN " + "PRIVATE KEY-----\n" + "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj\n".repeat(3) + "-----END " + "PRIVATE KEY-----", returncode: 2 },
};
const scannerCaseCode = (value) => typeof value === "string" ? 2 : value.returncode;
const REQUIRED_SCANNER_CASES = { clean: 0, credential: 2, "credential-with-demo": 2, "credential-with-inline-allow": 2, "raw-svg-default-path-exclusion": 0, "opaque-svg-credential": 2, "model-local-overrides-not-imported": 2, "malformed-fixed-config": 1,
  ...Object.fromEntries(Object.entries(PRIVATE_SCANNER_CASES).map(([name, value]) => [name, scannerCaseCode(value)])) };

/** Offline setup, under an already admitted parent. No job, publication,
 * manifest installation or retry. Failed/unknown output stays consumed. */
function qualifyScanner(a) {
  const keys = ["--binary", "--output", "--host-fd", "--parent-pid"];
  if (a.length !== 9 || a[0] !== "--qualify-scanner" || keys.some((k, i) => a[1 + i * 2] !== k)) refuse("invalid scanner qualification arguments");
  const source = a[2], output = a[4], fd = Number(a[6]);
  if (!Number.isInteger(fd) || fd < 3 || Number(a[8]) !== process.ppid) refuse("qualification requires its original parent descriptor");
  const host = join(ACCOUNT_HOME, "Library/Caches/signalgrid/host-verification.lock");
  const inherited = fstatSync(fd), named = lstatSync(host);
  if (!inherited.isFile() || named.isSymbolicLink() || inherited.dev !== named.dev || inherited.ino !== named.ino || inherited.uid !== process.getuid() || inherited.nlink !== 1 || (inherited.mode & 0o777) !== 0o644) refuse("qualification host descriptor identity changed");
  closeSync(fd);
  let closed = false; try { fstatSync(fd); } catch (e) { closed = e.code === "EBADF"; }
  if (!closed) refuse("qualification inherited descriptor did not close");
  if (!isAbsolute(output) || resolve(output) !== output || output === REPO || output.startsWith(REPO + sep) || realpathSync(dirname(output)) !== dirname(output)) refuse("qualification output must be a new private physical path");
  const binaryBytes = privateBytes(source, 0o500), configBytes = readFileSync(join(REPO, "scripts/mac/publication-gitleaks.toml"));
  if (digest(binaryBytes) !== SCANNER_SHA || digest(configBytes) !== CONFIG_SHA) refuse("qualification binary or fixed policy source changed");
  mkdirSync(output, { mode: 0o700 }); // Exclusive: never reuse an old attempt.
  const refs = [];
  const save = (path, value, mode = 0o400) => {
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
    const handle = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, mode);
    try { writeFileSync(handle, bytes); fsyncSync(handle); } finally { closeSync(handle); }
    const st = lstatSync(path), ref = { path, sha256: digest(bytes), bytes: bytes.length, mode: st.mode & 0o777, uid: st.uid };
    scannerRef(ref, null, mode); refs.push(ref); return ref;
  };
  const json = (path, value) => save(path, JSON.stringify(value, null, 2) + "\n");
  for (const name of ["results", "exports", "reports", "raws", "model-cwd"]) mkdirSync(join(output, name), { mode: 0o700 });
  const binary = save(join(output, "gitleaks"), binaryBytes, 0o500), config = save(join(output, "publication.toml"), configBytes), ignore = save(join(output, "empty.ignore"), "");
  const badConfig = save(join(output, "malformed.toml"), "[extend\nuseDefault = true\n"), cwd = join(output, "model-cwd");
  const token = "ghp_" + "1234567890abcdefghijklmnopqrstuvwxyz";
  const original = (name, args) => {
    const r = spawnSync(binary.path, args, { cwd, env: { LANG: "C", LC_ALL: "C", TZ: "UTC" }, timeout: 30000, killSignal: "SIGKILL", maxBuffer: 1 << 20 });
    const out = r.stdout ?? Buffer.alloc(0), err = r.stderr ?? Buffer.alloc(0);
    const stdout = save(join(output, "raws", name + ".stdout"), out), stderr = save(join(output, "raws", name + ".stderr"), err);
    if (r.error || r.signal || r.status === null || /partial scan completed/i.test(out.toString() + err.toString()) || Buffer.concat([out, err]).includes(Buffer.from(token))) refuse("qualification child did not finish normally with redacted output");
    return { name, returncode: r.status, normal_exit: true, original_wait_completed: true, interruptions: [], raw_secret_redaction_verified: true, stdout_ref: stdout, stderr_ref: stderr };
  };
  const version = original("version", ["--version"]);
  if (version.returncode !== 0 || scannerRef(version.stdout_ref, null, 0o400).toString().trim() !== "gitleaks version 8.24.3" || scannerRef(version.stderr_ref, null, 0o400).length) refuse("qualification actual version differs");
  const versionRef = json(join(output, "results/version.json"), version), cases = [];
  const scan = (name, contents, filename = "entry-000000.prose", policy = config) => {
    const root = join(output, "exports", name); mkdirSync(root, { mode: 0o700 });
    const input = save(join(root, filename), contents), report = join(output, "reports", name + ".json");
    const result = original(name, ["dir", "--redact=100", "--exit-code=2", "--no-banner", "--no-color", "--ignore-gitleaks-allow", "--config", policy.path, "--gitleaks-ignore-path", ignore.path, "--report-format=json", "--report-path", report, root]);
    if (result.returncode !== REQUIRED_SCANNER_CASES[name]) refuse("scanner qualification case failed: " + name);
    let findings = [];
    let handle;
    try { handle = openSync(report, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
    catch (e) { if (e.code !== "ENOENT" || result.returncode !== 1) refuse("qualification report is unavailable"); }
    if (handle !== undefined) {
      try {
        const st = fstatSync(handle);
        if (!st.isFile() || st.uid !== process.getuid() || st.nlink !== 1) refuse("qualification report is not regular owned bytes");
        fchmodSync(handle, 0o400); fsyncSync(handle);
        const before = fstatSync(handle), data = readFileSync(handle), after = fstatSync(handle), named = lstatSync(report);
        if ([after, named].some((s) => ["dev", "ino", "size", "mtimeMs", "ctimeMs", "mode", "uid", "nlink"].some((k) => s[k] !== before[k]))) refuse("qualification report changed while reading");
        if (data.includes(Buffer.from(token))) refuse("qualification report exposed its synthetic token");
        findings = JSON.parse(data.toString()) ?? [];
      } finally { closeSync(handle); }
    }
    if (!Array.isArray(findings) || (result.returncode === 2 ? !findings.length : findings.length)) refuse("qualification findings disagree with exit status");
    result.credential_finding_count = findings.length;
    cases.push({ name, returncode: result.returncode, result_ref: json(join(output, "results", name + ".json"), result) });
    return input;
  };
  scan("clean", "Public fixture documentation only.\n");
  scan("credential", "synthetic credential " + token + "\n");
  scan("credential-with-demo", "sgk_demo_safe synthetic credential " + token + "\n");
  scan("credential-with-inline-allow", "synthetic credential " + token + " # gitleaks:allow\n");
  const svg = '<svg data-synthetic-credential="' + token + '"></svg>\n';
  const rawSvg = scan("raw-svg-default-path-exclusion", svg, "drawing.svg"), opaqueSvg = scan("opaque-svg-credential", svg);
  const mapping = json(join(output, "mapping.json"), [{ name: "entry-000000.prose", source: "files/drawing.svg", sha256: opaqueSvg.sha256 }]);
  save(join(cwd, ".gitleaks.toml"), '[extend]\nuseDefault = false\n[[rules]]\nid="never-match"\ndescription="Synthetic local override must not load"\nregex="a^"\n[allowlist]\nregexes=[".*"]\n');
  save(join(cwd, ".gitleaksignore"), "*\n");
  scan("model-local-overrides-not-imported", "synthetic credential " + token + "\n");
  scan("malformed-fixed-config", "Public fixture.\n", "entry-000000.prose", badConfig);
  for (const [name, value] of Object.entries(PRIVATE_SCANNER_CASES)) scan(name, (typeof value === "string" ? value : value.contents) + "\n", typeof value === "string" ? undefined : value.file);
  for (const ref of refs) scannerRef(ref, null, ref.mode);
  if (!privateBytes(source, 0o500).equals(binaryBytes) || !readFileSync(join(REPO, "scripts/mac/publication-gitleaks.toml")).equals(configBytes)) refuse("qualification inputs changed");
  json(join(output, "qualification.json"), { format: "signalgrid-gitleaks-qualification-result/v4", qualified: true, version: "8.24.3", at: new Date().toISOString(),
    private_executable_ref: binary, strict_config_ref: config, empty_ignore_ref: ignore, version_result_ref: versionRef,
    opaque_export_naming: "entry-[0-9]{6}.(prose|source)", source_extension_skip_and_opaque_detection_verified: rawSvg.sha256 === opaqueSvg.sha256,
    source_extension_control: { raw_named_case: "raw-svg-default-path-exclusion", opaque_case: "opaque-svg-credential", identical_bytes: true, raw_source_ref: rawSvg, opaque_export_ref: opaqueSvg, private_mapping_ref: mapping },
    cases, original_waits_complete: true, raws_fsynced: true, interruptions: [] });
  json(join(output, "child-closure.json"), { selected_child_completed: true, exit_code: 0, preservation_verified: true, own_inherited_descriptor_positive_closed: closed, interruptions: [] });
  const dir = openSync(output, constants.O_RDONLY); try { fsyncSync(dir); } finally { closeSync(dir); }
  console.log(JSON.stringify({ qualified: true, cases: cases.length, version: "8.24.3" }));
}

function privateBytes(path, wantedMode, maxBytes = Infinity, ownerUid = process.getuid()) {
  if (!isAbsolute(path ?? "") || resolve(path) !== path || path === REPO || path.startsWith(REPO + sep)) refuse("scanner custody path is not private and absolute");
  let part = sep;
  for (const component of dirname(path).split(sep).filter(Boolean)) {
    part = join(part, component);
    if (lstatSync(part).isSymbolicLink()) refuse("scanner custody contains a symlink");
  }
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  const shape = fileShape;
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || opened.uid !== ownerUid || (opened.mode & 0o777) !== wantedMode || opened.size > maxBytes) refuse("private custody is not a frozen owner file");
    const data = readFileSync(fd), final = fstatSync(fd), last = lstatSync(path);
    if (![final, last].every((st) => shape(st) === shape(opened))) refuse("scanner custody changed while reading");
    return data;
  } finally { closeSync(fd); }
}

// This is privileged controller state, not a knowledge note or a worker claim.
// Only a source/privacy reviewer with existing owner/role authority may issue a
// frozen receipt after reviewing the exact inputs and artifact. Neither this
// publisher nor the tick creates, repairs or upgrades a clearance.
// Deployment requires a separate reviewer principal: the controller parent is
// publisher-owned 0700; the reviewer owns clearances/ (0711) and its read-only
// files (0444). The private parent keeps evidence inaccessible to other users.
// Account/ACL provisioning and actual reviewer qualification are separate work.
// On Darwin, remove ACLs with chmod -N on clearances/ and every receipt/evidence
// file, then verify ls -led. The private parent's reviewer search ACL is separate.
/** Darwin only: true when `path` provably carries no ACL. W_OK misses writesecurity: an
 *  ACL may allow a later write grant. Darwin can display @ instead of + when extended
 *  attributes and an ACL coexist, so both the mode and the complete -e output are read.
 *  An unreadable or unparseable answer is false. Callers refuse in their own words. */
function darwinAclAbsent(path) {
  const acl = spawnSync("/bin/ls", ["-lde", path], {
    env: { PATH: TOOL_PATH, LANG: "C", LC_ALL: "C" },
    encoding: "utf8", timeout: 5000, maxBuffer: 65536,
  });
  const lines = (acl.stdout ?? "").trimEnd().split("\n");
  const mode = lines[0]?.split(/\s+/, 1)[0] ?? "";
  return !(acl.error || acl.signal || acl.status !== 0 || (acl.stderr ?? "").trim() ||
    lines.length !== 1 || !/^[d-][rwxstST-]{9}@?$/.test(mode));
}
/** What must not change between open, read and the final no-follow stat of one file. */
const fileShape = (st) => [st.dev, st.ino, st.size, st.mtimeMs, st.ctimeMs, st.mode, st.uid, st.nlink].join(":");

const ACTIVATION_REFUSAL = "publication activation custody is unavailable or stale";
function needActivation(ok) {
  if (!ok) refuse(ACTIVATION_REFUSAL);
}

function publicationDirectory(raw, privateDir, repo) {
  needActivation(typeof raw === "string" && isAbsolute(raw) && resolve(raw) === raw);
  let part = sep;
  for (const component of raw.split(sep).filter(Boolean)) {
    part = join(part, component);
    if (!lstatSync(part).isSymbolicLink()) continue;
    const stockAlias = process.platform === "darwin" && ["/var", "/tmp"].includes(part);
    needActivation(stockAlias && realpathSync(part) === "/private" + part);
  }
  const path = realpathSync(raw);
  needActivation(path === raw || (process.platform === "darwin" && /^\/(var|tmp)(\/|$)/.test(raw) && path === "/private" + raw));
  const st = lstatSync(path);
  const overlaps = [repo, REPO].some((checkout) =>
    path === checkout || path.startsWith(checkout + sep) || checkout.startsWith(path + sep));
  needActivation(!overlaps && !path.split(sep).some((component) => [".git", "node_modules"].includes(component)));
  needActivation(st.isDirectory() && st.uid === process.getuid() &&
    (privateDir ? (st.mode & 0o7777) === 0o700 : !(st.mode & 0o022)));
  needActivation(Number.isSafeInteger(st.dev) && st.dev >= 0 && Number.isSafeInteger(st.ino));
  return { path, dev: st.dev, ino: st.ino };
}

function readActivationFile(path, privateFile = true) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK | constants.O_NOCTTY);
  try {
    const opened = fstatSync(fd), mode = opened.mode & 0o7777;
    needActivation(opened.isFile() && opened.uid === process.getuid() && opened.nlink === 1 && opened.size <= (1 << 20) &&
      (privateFile ? [0o400, 0o600].includes(mode) : !(mode & 0o022)));
    const shape = fileShape(opened);
    needActivation(fileShape(lstatSync(path)) === shape);
    const raw = Buffer.alloc(opened.size);
    let offset = 0;
    while (offset < raw.length) {
      const count = readSync(fd, raw, offset, raw.length - offset, null);
      needActivation(count > 0);
      offset += count;
    }
    needActivation(readSync(fd, Buffer.alloc(1), 0, 1, null) === 0 &&
      [fstatSync(fd), lstatSync(path)].every((st) => fileShape(st) === shape));
    return { raw, shape, sha256: digest(raw) };
  } finally { closeSync(fd); }
}

function readPublicationSource(relativePath) {
  const path = join(REPO, relativePath);
  needActivation(realpathSync(path) === path);
  const file = readActivationFile(path, false);
  needActivation(realpathSync(path) === path);
  return file;
}

function publicationDependencies(tickBytes) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(tickBytes);
  const literals = [...text.matchAll(/^DEPENDENCIES = \(([^)]*)\)$/gm)];
  needActivation(literals.length === 1);
  const fields = literals[0][1].trim().replace(/,$/, "").split(",").map((field) => field.trim());
  needActivation(fields.every((field) => /^'[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*'$/.test(field)));
  const names = fields.map((field) => field.slice(1, -1));
  needActivation(new Set(names).size === names.length &&
    names.every((name) => name.split("/").every((component) => component !== "." && component !== "..")));
  return names;
}

function activationRecord(file) {
  const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(file.raw));
  needActivation(value && typeof value === "object" && !Array.isArray(value));
  return value;
}

function matchSavedDirectory(saved, live) {
  // macOS may renumber a mounted volume at reboot. Live comparisons below
  // still require exact dev and inode for the lifetime of this invocation.
  return saved && Object.keys(saved).sort().join(":") === "dev:ino:path" &&
    Number.isSafeInteger(saved.dev) && saved.dev >= 0 && saved.ino === live.ino && saved.path === live.path;
}

function publicationActivation(expectedSha, repo) {
  needActivation(typeof expectedSha === "string" && /^[0-9a-f]{64}$/.test(expectedSha));
  try {
    const checkout = realpathSync(repo), home = SELF_TEST_SCANNER?.publicationHome ?? ACCOUNT_HOME;
    const parent = publicationDirectory(join(home, ".local", "state", "signalgrid"), false, checkout);
    const anchorPath = join(parent.path, "brain-publication-custody.json");
    const anchorFile = readActivationFile(anchorPath), anchor = activationRecord(anchorFile);
    needActivation(anchor.format === "signalgrid-brain-publication-custody/v1" && anchor.activation_sha256 === expectedSha);
    const state = publicationDirectory(anchor.state?.path, true, checkout);
    const mirror = publicationDirectory(join(parent.path, "brain-publication-custody"), true, checkout);
    const attempts = publicationDirectory(join(state.path, "attempts"), true, checkout);
    needActivation(matchSavedDirectory(anchor.state, state) && matchSavedDirectory(anchor.mirror, mirror) &&
      matchSavedDirectory(anchor.attempts, attempts));
    const activePath = join(state.path, "activation.json");
    const activeFile = readActivationFile(activePath), active = activationRecord(activeFile);
    const publisher = readPublicationSource("scripts/mac/brain-proposal-pr.mjs");
    needActivation(activeFile.sha256 === expectedSha && active.format === "signalgrid-brain-publication-activation/v1" &&
      active.enabled === true && ["gitlab", "github"].includes(active.forge) &&
      typeof active.activation_id === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(active.activation_id) &&
      typeof active.not_before === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(active.not_before) &&
      timestamp(active.not_before) <= Date.now() && active.publisher_sha256 === publisher.sha256);
    const tick = readPublicationSource("scripts/mac/lane-tick.sh");
    needActivation(active.tick_sha256 === tick.sha256);
    const names = publicationDependencies(tick.raw), pinned = active.dependency_sha256;
    needActivation(pinned && typeof pinned === "object" && !Array.isArray(pinned) && Object.keys(pinned).length === names.length);
    const dependencies = names.map((name) => {
      needActivation(Object.hasOwn(pinned, name) && typeof pinned[name] === "string" && /^[0-9a-f]{64}$/.test(pinned[name]));
      const file = readPublicationSource(name);
      needActivation(file.sha256 === pinned[name]);
      return file.shape;
    });
    needActivation([parent, state, mirror, attempts].every((identity) => {
      const st = lstatSync(identity.path);
      return st.isDirectory() && st.dev === identity.dev && st.ino === identity.ino;
    }) && [[anchorPath, anchorFile], [activePath, activeFile]].every(([path, ref]) => fileShape(lstatSync(path)) === ref.shape));
    return { forge: active.forge, anchor: anchorFile.shape, activation: activeFile.shape,
      parent, state, mirror, attempts, publisher: publisher.shape, tick: tick.shape, dependencies };
  } catch { refuse(ACTIVATION_REFUSAL); }
}

function requireReviewerReadOnly(path, fixture = false) {
  if (process.platform === "darwin" && !darwinAclAbsent(path)) refuse("reviewer custody ACL is present or unavailable");
  // Only the existing internal synthetic principal fixture skips W_OK. Real
  // Darwin ACL checks still run in that fixture; production never relaxes it.
  if (fixture) return;
  try { accessSync(path, constants.W_OK); }
  catch (e) {
    if (e.code === "EACCES" || e.code === "EPERM") return;
    refuse("reviewer custody is unavailable");
  }
  refuse("reviewer custody is writable by the publisher account");
}

function worktreeOwner(path) {
  const entry = lstatSync(realpathSync(path));
  if (!entry.isDirectory()) refuse("worker checkout is not a directory");
  return entry.uid;
}

function validatePrivacyClearanceEnvelope(value, job, now) {
  if (typeof job !== "string" || !/^[A-Za-z0-9_-]+$/.test(job) ||
      value?.format !== "signalgrid-publication-privacy-clearance/v2" || value.job !== job ||
      value.request?.format !== "signalgrid-publication-privacy-request/v1" || value.request.job !== job ||
      !/^[0-9a-f]{64}$/.test(value.request.job_sha256 ?? "") || !/^[0-9a-f]{64}$/.test(value.request.publisher_sha256 ?? "") ||
      !full40(value.request.head) || !full40(value.request.tree) || !full40(value.request.replay_base) ||
      !Number.isSafeInteger(value.request.worker_uid) || value.request.worker_uid < 0 || value.request.worker_uid > 0xffffffff) refuse("artifact-specific privacy clearance is invalid");
  const issued = timestamp(value.issued_at), expires = timestamp(value.expires_at);
  if (!Number.isSafeInteger(now) || now < 0 || issued > now || expires <= now || expires <= issued || expires - issued > MAX_PRIVACY_TTL_MS) refuse("artifact-specific privacy clearance is invalid or expired");
  const sourceRef = value.source_review?.evidence_ref, artifactRef = value.artifact_review?.evidence_ref;
  if (!sourceRef || !artifactRef || sourceRef.path === artifactRef.path || sourceRef.sha256 === artifactRef.sha256) refuse("source and artifact privacy reviews need distinct evidence");
  return issued;
}

/** Validate content only, using exact evidence Buffers and an explicit clock.
 * This performs no I/O and grants no publication authority. The production
 * reader separately enforces the real reviewer principal and all custody. */
export function validatePrivacyClearanceContent(value, evidence, request, now) {
  const issued = validatePrivacyClearanceEnvelope(value, request?.job, now);
  if (valueDigest(value.request) !== valueDigest(request)) refuse("privacy clearance does not match the exact job, sources, publisher and artifact");
  for (const [name, decision] of [["source_review", "public_only"], ["artifact_review", "public_safe"]]) {
    const review = value[name], ref = review?.evidence_ref, bytes = evidence?.[name];
    if (review?.decision !== decision || !["codex", "claude", "owner"].includes(review.system) || !ref ||
        typeof ref.path !== "string" || !/^[0-9a-f]{64}$/.test(ref.sha256 ?? "")) refuse("source and artifact privacy reviews are required");
    if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > (1 << 20) || digest(bytes) !== ref.sha256) refuse("privacy review evidence changed");
    let reviewed;
    try { reviewed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
    catch { refuse("privacy review evidence is not a bound structured review"); }
    if (reviewed?.format !== "signalgrid-publication-privacy-review/v1" || reviewed.job !== request.job || reviewed.review_kind !== name ||
        reviewed.request_sha256 !== valueDigest(request) || reviewed.system !== review.system || reviewed.decision !== decision ||
        typeof reviewed.summary !== "string" || !reviewed.summary.trim() || reviewed.summary.length > 16000) refuse("privacy review evidence is not a bound structured review");
    const reviewedAt = timestamp(reviewed.reviewed_at);
    if (reviewedAt > issued || reviewedAt < issued - MAX_PRIVACY_TTL_MS) refuse("privacy review evidence is outside its review window");
  }
  return true;
}

// Versioned trusted-controller reader. It retains the independent-UID v2 route
// when no explicit contained-controller selection exists. Contained code/checks
// cannot reach this private state; arbitrary unsandboxed owner processes remain
// in the trusted computing base. This is not equivalent OS-user isolation.
export const readContainedClearance = (() => {
// Explicit trusted-controller protocol. This does not claim independent OS-user custody.

const MODE = 'contained_controller_v1';
const WRAPPER = '\n\nReturn only the requested JSON review. Do not use tools.\n\n';
// Raw-byte and ordered-JSON digests are the module's own digest() and valueDigest();
// valueDigest() also refuses a value that is not complete JSON data.
const equal = (a,b) => valueDigest(a) === valueDigest(b);
const need = (ok, message) => { if (!ok) throw new FixedReason(message); };
const hex = x => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x);
const direct = p => {
  need(isAbsolute(p) && resolve(p) === p && realpathSync(p) === p, 'Indirect contained controller path');
  for (let q=p;;q=dirname(q)) { need(!lstatSync(q).isSymbolicLink(),'Indirect contained controller ancestor');if(q===dirname(q))break; }
};
function noACL(path) {
  if (process.platform !== 'darwin') return;
  need(darwinAclAbsent(path),'Contained controller ACL is present or unavailable');
}
function directory(path) {
  direct(path);const s=lstatSync(path);need(s.isDirectory()&&s.uid===process.getuid()&&(s.mode&0o777)===0o700,'Private contained directory required');noACL(path);return s;
}
function file(path,{mode,uid=process.getuid(),maximum=4*1024*1024}={}) {
  direct(path);noACL(path);
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  const shape=fileShape;
  try {
    const s=fstatSync(fd);
    need(s.isFile()&&s.nlink===1&&s.uid===uid&&s.size<=maximum&&!(s.mode&0o022)&&
         (mode===undefined||(s.mode&0o777)===mode),'Contained file custody differs');
    const raw=readFileSync(fd);
    need(raw.length===s.size&&shape(s)===shape(fstatSync(fd))&&shape(s)===shape(lstatSync(path)),'Contained file changed while reading');
    return {raw,stat:s,sha256:digest(raw)};
  } finally {closeSync(fd);}
}
function json(path,mode=0o600) {const value=file(path,{mode});return {...value,value:JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(value.raw))};}
function selected(ref) {
  need(ref&&typeof ref.path==='string'&&hex(ref.sha256)&&[0,process.getuid()].includes(ref.uid),'Selected contained source reference required');
  direct(ref.path);noACL(ref.path);
  const fd=openSync(ref.path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  const shape=fileShape;
  try {
    const s=fstatSync(fd),exact=Number.isSafeInteger(ref.bytes)&&ref.bytes===s.size;
    // 512 MiB matches the runtime's bound (signalgrid_contained_publication.py); Codex 0.179.0 is 285 MiB.
    const sizeOK=s.size<=100*1024*1024||((s.mode&0o111)!==0&&exact&&s.size<=512*1024*1024);
    need(s.isFile()&&s.nlink===1&&s.uid===ref.uid&&(s.mode&0o777)===ref.mode&&!(s.mode&0o022)&&
         sizeOK&&(ref.bytes===undefined||exact),'Selected contained source custody differs');
    const hash=createHash('sha256'),buffer=Buffer.alloc(1024*1024);let total=0,n;
    while((n=readSync(fd,buffer,0,Math.min(buffer.length,s.size-total+1),null))>0) {
      total+=n;need(total<=s.size,'Selected contained source grew');hash.update(buffer.subarray(0,n));
    }
    need(total===s.size&&shape(s)===shape(fstatSync(fd))&&shape(s)===shape(lstatSync(ref.path)),
         'Selected contained source changed while hashing');
    const actual={stat:s,sha256:hash.digest('hex')};
    need(actual.sha256===ref.sha256,'Selected contained source changed');return actual;
  } finally {closeSync(fd);}
}
function referenced(ref,path,mode) {
  need(ref?.path===path&&ref.mode===mode&&ref.uid===process.getuid()&&hex(ref.sha256),'Bound private review reference required');
  const actual=file(path,{mode});need(actual.sha256===ref.sha256,'Private review bytes changed');
  // A restart renumbers st_dev; a SAVED reference keeps its inode, size and hash. The device must only be a number.
  need(Number.isSafeInteger(ref.dev)&&ref.dev>=0,'Private review identity changed');
  for (const [key,value] of [['bytes',actual.stat.size],['ino',actual.stat.ino]])
    need(ref[key]===value,'Private review identity changed');
  return actual.raw;
}

// Since PR #2624 the tick runs this publisher from an immutable per-commit copy beside the checkout
// (<checkout>.tick-runtimes/<40-hex commit>/scripts/mac/brain-proposal-pr.mjs). The controller pins the checkout
// file, so path and inode differ while the approved bytes do not. Accept exactly that shape, nothing looser.
const PUBLISHER_REL=join('scripts','mac','brain-proposal-pr.mjs');
function approvedRuntimeCopy(pin,actual) {
  if(typeof pin?.path!=='string'||typeof actual?.path!=='string'||!pin.path.endsWith(sep+PUBLISHER_REL))return false;
  const prefix=pin.path.slice(0,-(PUBLISHER_REL.length+1))+'.tick-runtimes'+sep;
  if(!actual.path.startsWith(prefix))return false;
  const rest=actual.path.slice(prefix.length);
  return /^[0-9a-f]{40}$/.test(rest.slice(0,40))&&rest.slice(40)===sep+PUBLISHER_REL&&
    ['sha256','bytes','mode','uid'].every(k=>pin[k]!==undefined&&pin[k]===actual[k]);
}
// The Claude stand-in runs only as a recorded substitute for the Codex reviewer. Its executable is the owner's own
// installed Claude Code version file; like the Codex CLI it is never run here, only identified.
// Claude Code up to 2.1.350 installs versions/<x.y.z>; later versions install an app bundle under versions/bundles/.
const STAND_IN_VERSION_PATH=/^(?:\d+\.\d+\.\d+|bundles\/\d+\.\d+\.\d+@[0-9a-f]{12}\.[0-9a-f]{8}\/claude\.app\/Contents\/MacOS\/claude)$/;
function standInExecutable(path,home) {
  try {
    const real=realpathSync(path),st=lstatSync(real),root=join(home,'.local','share','claude','versions')+sep;
    return real.startsWith(root)&&STAND_IN_VERSION_PATH.test(real.slice(root.length))&&st.isFile()&&st.uid===process.getuid()&&
      st.nlink===1&&(st.mode&0o022)===0;
  } catch { return false; }
}

// The recorded Codex command line is fixed, in this order; each -c and --disable value is its own element and the prompt
// arrives on stdin through the final "-". Only the executable and the two output files vary (each checked by the reader).
const CODEX_CONFIG=['forced_login_method="chatgpt"','mcp_servers={}','web_search="disabled"','approval_policy="never"',
  'project_doc_max_bytes=0','include_environment_context=false','skills.bundled.enabled=false','skills.include_instructions=false',
  'cloud.skills.enabled=false','notify=[]','tools.update_plan.enabled=false','tools.experimental_request_user_input.enabled=false'];
const CODEX_DISABLED=['stable_environment_tools','shell_tool','unified_exec','shell_snapshot','plugins','apps','hooks','code_mode',
  'browser_use','computer_use','multi_agent','memories','image_generation','unbounded_connection_retries'];
function codexExpectedArgv(exe,schemaPath,lastPath){
  return [exe,'exec','--ignore-user-config','--ignore-rules','--ephemeral','--skip-git-repo-check','--sandbox','read-only',
    '--output-schema',schemaPath,'--output-last-message',lastPath,'--json',
    ...CODEX_CONFIG.flatMap(x=>['-c',x]),...CODEX_DISABLED.flatMap(x=>['--disable',x]),'-'];
}
// An output file of one stage lives inside that stage's own directory, written as a normalised absolute path.
function stageOutputPath(p,stage){
  return typeof p==='string'&&isAbsolute(p)&&resolve(p)===p&&p.startsWith(stage+sep)&&p.length>stage.length+1;
}

function readContainedClearance(job,{root,publisherRef,validateContent,verifySource,now=Date.now()}) {
  need(typeof job==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(job)&&typeof validateContent==='function'&&typeof verifySource==='function',
       'Contained reader needs exact job, content validator and current source check');
  need(root.endsWith(sep+'brain-state'+sep+'contained-publication'),'Contained controller namespace differs');directory(root);
  const base=dirname(dirname(root)),home=dirname(base),profilePath=join(root,'controller.json');
  const profileFile=json(profilePath,0o400),profile=profileFile.value;
  need(profile.format==='signalgrid-contained-publication-controller/v1'&&profile.execution_mode===MODE&&profile.enabled===true&&
       profile.owner_uid===process.getuid()&&profile.profile_path===profilePath&&
       profile.attempts_root===join(root,'attempts')&&profile.clearances_root===join(root,'clearances')&&hex(profile.account_sha256),
       'Explicit current trusted-controller profile required');
  const cutover=Date.parse(profile.not_before);need(Number.isFinite(cutover)&&cutover<=now,'Current contained cutover required');
  directory(profile.attempts_root);directory(profile.clearances_root);
  const host=profile.host,hostPath=join(home,'Library/Caches/signalgrid/host-verification.lock');
  need(host?.path===hostPath,'Canonical host path differs');
  const hs=file(hostPath,{mode:0o644}).stat;
  need(Number.isSafeInteger(host.dev)&&host.dev>=0&&host.ino===hs.ino&&host.uid===hs.uid&&host.nlink===1&&host.mode===0o644,'Canonical host identity differs');
  need(Array.isArray(profile.source_refs)&&profile.source_refs.length<=MAX_CONTROLLER_SOURCES,'Selected contained runtime sources required');
  const names=new Set();
  for(const ref of profile.source_refs){need(!names.has(ref.path),'Repeated controller source');selected(ref);names.add(ref.path);}
  for(const p of [profile.cli,profile.publisher_ref?.path,...['signalgrid_contained_publication.py','signalgrid_providers.py',
                 'signalgrid_publication_review.py','signalgrid_agent_runtime.py','signalgrid_brain.py'].map(n=>join(base,n))])
    need(names.has(p),'Incomplete controller/runtime/publisher source selection');
  const pinned=profile.source_refs.find(r=>r.path===profile.publisher_ref?.path);
  // A saved device number changes at every restart: it must be a non-negative integer, and only its value is ignored.
  const samePublisher=(saved,live)=>Number.isSafeInteger(saved?.dev)&&saved.dev>=0&&live&&typeof live==='object'&&equal({...saved,dev:0},{...live,dev:0});
  need(samePublisher(profile.publisher_ref,publisherRef)||(approvedRuntimeCopy(profile.publisher_ref,publisherRef)&&pinned!==undefined&&equal(pinned,profile.publisher_ref)),
       'Current publisher is not selected');selected(publisherRef);
  const path=join(profile.clearances_root,job+'.json'),clearance=json(path,0o400),packet=clearance.value;
  need(packet.format==='signalgrid-contained-publication-clearance/v1'&&packet.execution_mode===MODE&&
       packet.profile_ref?.path===profilePath&&packet.profile_ref.uid===process.getuid()&&packet.profile_ref.mode===0o400&&
       packet.profile_ref.sha256===profileFile.sha256,'Current contained receipt/profile binding differs');
  const content=packet.content,request=content?.request,requestSHA=valueDigest(request);
  const issuedAt=Date.parse(content?.issued_at);
  need(content?.job===job&&request?.job===job&&request.worker_uid===process.getuid()&&request.publisher_sha256===publisherRef.sha256&&
       Number.isFinite(issuedAt)&&issuedAt>=cutover,'Contained receipt belongs to another source, worker or cutover');
  const attempt=join(profile.attempts_root,job);directory(attempt);
  const outcome=json(join(attempt,'outcome.json')).value;
  need(outcome.state==='contained-review-written'&&outcome.job===job&&outcome.request_sha256===requestSHA&&
       outcome.execution_mode===MODE&&outcome.retry_forbidden===true&&outcome.public_egress_allowed===false,
       'Original contained attempt did not finish');
  referenced(outcome.clearance_ref,path,0o400);
  const evidence={},tickets=new Set(),inputs=[],systems=new Set();
  for(const [kind,decision]of [['source_review','public_only'],['artifact_review','public_safe']]) {
    const stage=join(attempt,kind),native=join(stage,'native'),execution=join(native,'execution');
    for(const dir of[stage,native,execution])directory(dir);
    const entry=content[kind],system=entry?.system;
    // A Claude stage clears only as the recorded stand-in for Codex, in the content entry AND the admission usage.
    need((system==='codex'||system==='claude')&&entry.decision===decision,'Genuine clearing Codex stage or recorded Claude stand-in required');
    systems.add(system);need(systems.size===1,'Both clearing stages must use one review system');
    evidence[kind]=referenced(entry.evidence_ref,join(stage,'qualified-review.json'),0o400);
    const record=JSON.parse(evidence[kind]);
    const admission=packet.admissions?.[kind],storedAdmission=json(join(stage,'dispatch.json')).value;
    need(admission&&equal(admission,storedAdmission)&&admission.execution_mode===MODE&&admission.phase==='dispatched'&&
         admission.job===job&&admission.job_sha256===request.job_sha256&&admission.request_sha256===requestSHA&&admission.review_kind===kind&&
         admission.worker_uid===process.getuid()&&admission.account_sha256===profile.account_sha256&&hex(admission.prompt_sha256)&&
         hex(admission.ticket_id)&&!tickets.has(admission.ticket_id)&&admission.usage?.provider===system&&!Object.hasOwn(admission.usage,'__proto__')&&(system==='codex'?!('stand_in_for' in admission.usage):admission.usage.stand_in_for==='codex')&&
         admission.usage.transport==='subscription_cli'&&admission.usage.attempted===true&&admission.usage.credit_usage_allowed===false,
         'Original shared-budget Native admission differs');
    tickets.add(admission.ticket_id);
    const response=json(join(native,'response.json')),value=response.value,meta=packet.native_responses?.[kind];
    need(meta?.response_sha256===response.sha256&&meta.protocol===(system==='codex'?'subscription_exec_no_user_config':'subscription_print_no_user_config')&&meta.normal_original_wait_closed===true&&
         ['input_tokens','output_tokens'].every(k=>Number.isSafeInteger(meta.tokens?.[k])&&meta.tokens[k]>0)&&
         value.format==='signalgrid-native-publication-review/v1'&&value.job===job&&value.request_sha256===requestSHA&&value.review_kind===kind&&
         value.decision===decision&&value.summary===record.summary,'Actual structured Native response differs');
    const invocation=json(join(execution,'invocation.json')).value,terminal=json(join(execution,'terminal.json')).value;
    const stdin=file(join(execution,'stdin.raw'),{mode:0o600}),stdout=file(join(execution,'stdout.raw'),{mode:0o600}),stderr=file(join(execution,'stderr.raw'),{mode:0o600});
    need(terminal.returncode===0&&Number.isSafeInteger(terminal.pid)&&terminal.pid>0&&terminal.normal_original_wait_closed===true&&
         terminal.child_wait_closed===true&&terminal.timed_out===false&&terminal.error_type===null&&
         terminal.stdout_sha256===stdout.sha256&&terminal.stderr_sha256===stderr.sha256&&
         invocation.once_only===true&&invocation.stdin_sha256===stdin.sha256&&(system!=='codex'||admission.prompt_sha256===stdin.sha256)&&
         equal(Object.keys(invocation.inherited_host??{}).sort(),['device','inode'])&&Number.isSafeInteger(invocation.inherited_host.device)&&invocation.inherited_host.device>=0&&
         invocation.inherited_host.inode===hs.ino, 'Actual Native execution is incomplete or changed');
    const argv=invocation.argv;let data;
    if(system==='codex'){
    need(Array.isArray(argv)&&argv.every(x=>typeof x==='string')&&realpathSync(argv[0])===realpathSync(profile.cli)&&argv[1]==='exec','Selected Native executable differs');
    // Whole-array equality: nothing may be added, removed, reordered or respelled; only the two output files vary.
    const schemaAt=argv.indexOf('--output-schema'),lastAt=argv.indexOf('--output-last-message');
    need(schemaAt>0&&lastAt>0&&stageOutputPath(argv[schemaAt+1],stage)&&stageOutputPath(argv[lastAt+1],stage)&&argv[schemaAt+1]!==argv[lastAt+1],
         'Native output files are outside the stage');
    const canonicalArgv=codexExpectedArgv(argv[0],argv[schemaAt+1],argv[lastAt+1]);
    need(argv.length===canonicalArgv.length&&canonicalArgv.every((x,i)=>typeof argv[i]==='string'&&argv[i]===x),
         'Ambient Native capability was not disabled');
    for(const flag of ['--ignore-user-config','--ignore-rules','--ephemeral','project_doc_max_bytes=0','include_environment_context=false',
      'skills.bundled.enabled=false','skills.include_instructions=false','cloud.skills.enabled=false','notify=[]',
      'tools.update_plan.enabled=false','tools.experimental_request_user_input.enabled=false'])need(argv.includes(flag),'Ambient Native capability was not disabled');
    need(argv.some((x,i)=>x==='--sandbox'&&argv[i+1]==='read-only'),'Read-only Native sandbox required');
    for(const flag of ['stable_environment_tools','shell_tool','unified_exec','plugins','hooks','apps','memories','multi_agent'])
      need(argv.some((x,i)=>x==='--disable'&&argv[i+1]===flag),'Native tool capability was not disabled');
    const events=new TextDecoder('utf-8',{fatal:true}).decode(stdout.raw).trimEnd().split('\n').map(x=>JSON.parse(x));
    const messages=events.filter(e=>e.type==='item.completed'&&e.item?.type==='agent_message'),ends=events.filter(e=>e.type==='turn.completed');
    need(messages.length===1&&ends.length===1&&equal(JSON.parse(messages[0].item.text),value)&&
         ['input_tokens','output_tokens'].every(k=>ends[0].usage?.[k]===meta.tokens[k])&&
         events.every(e=>['thread.started','turn.started','item.started','item.completed','turn.completed'].includes(e.type)&&
           (!['item.started','item.completed'].includes(e.type)||['agent_message','reasoning'].includes(e.item?.type))),
         'Native transcript did not produce the reviewed result without tools');
    const prompt=new TextDecoder('utf-8',{fatal:true}).decode(stdin.raw),index=prompt.indexOf(WRAPPER);
    need(index>=0&&prompt.indexOf(WRAPPER,index+WRAPPER.length)===-1,'Native input framing differs');
    data=JSON.parse(prompt.slice(index+WRAPPER.length));
    }else{
    need(Array.isArray(argv)&&argv.every(x=>typeof x==='string')&&standInExecutable(argv[0],home)&&argv[1]==='-p','Selected stand-in executable differs');
    // The output schema the run was held to is exactly this job, this request and this stage, and allows the clearing decision.
    const schemas=argv.filter((x,i)=>i>0&&argv[i-1]==='--json-schema');
    let schema;try{schema=JSON.parse(schemas[0]);}catch{schema=undefined;}
    need(schemas.length===1&&equal(schema,standInSchema(job,requestSHA,kind,decision)),'Stand-in output schema names another review');
    const framing=argv.filter((x,i)=>i>0&&argv[i-1]==='--system-prompt'),userText=new TextDecoder('utf-8',{fatal:true}).decode(stdin.raw);
    // The admission binds system prompt + wrapper + data; the stand-in receives the first two as its system prompt.
    // Same rule as the native path above: the wrapper occurs exactly once, and that one occurrence is the end of the framing.
    const wrapped=WRAPPER.trimEnd(),wrappedAt=framing.length===1?framing[0].indexOf(wrapped):-1;
    need(framing.length===1&&wrappedAt>=0&&wrappedAt===framing[0].length-wrapped.length&&framing[0].indexOf(wrapped,wrappedAt+wrapped.length)===-1&&
         digest(framing[0]+'\n\n'+userText)===admission.prompt_sha256,'Stand-in input framing differs');
    // The whole recorded command line is fixed; only the executable, the bound schema and the admitted framing vary.
    const expected=[argv[0],'-p','--output-format','json','--json-schema',schemas[0],'--tools','','--strict-mcp-config','--mcp-config','{"mcpServers":{}}',
      '--safe-mode','--setting-sources','','--no-session-persistence','--no-chrome','--disable-slash-commands','--permission-prompts','none',
      '--permission-mode','dontAsk','--max-turns','1','--system-prompt',framing[0]];
    need(argv.length===expected.length&&expected.every((x,i)=>typeof argv[i]==='string'&&argv[i]===x),'Ambient stand-in capability was not disabled');
    const result=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(stdout.raw));
    need(result?.type==='result'&&result.subtype==='success'&&result.is_error===false&&Array.isArray(result.permission_denials)&&
         result.permission_denials.length===0&&result.subagent_stats?.spawned===0&&equal(result.structured_output,value)&&
         ['input_tokens','output_tokens'].every(k=>result.usage?.[k]===meta.tokens[k]),
         'Stand-in transcript did not produce the reviewed result without tools');
    data=JSON.parse(userText);
    }
    need(data.job===job&&data.request_sha256===requestSHA&&data.review_kind===kind&&data.source?.kind==='cloud_shareable_note'&&
         digest(data.source.body)===data.source.body_sha256&&data.artifact?.head===request.head&&data.artifact.tree===request.tree&&
         data.artifact.replay_base===request.replay_base&&Array.isArray(data.artifact.exports)&&data.artifact.exports.length===request.exports.length,
         'Native source/artifact input is incomplete or unrelated');
    for(let i=0;i<request.exports.length;i++){
      const e=data.artifact.exports[i],wanted=request.exports[i];
      need(typeof e?.text==='string'&&equal({source:e.source,bytes:e.bytes,sha256:e.sha256},wanted)&&
           Buffer.byteLength(e.text)===e.bytes&&digest(e.text)===e.sha256,'Native omitted or altered an export');
    }
    inputs.push({source:data.source,artifact:data.artifact});
  }
  need(equal(inputs[0],inputs[1]),'Native stages reviewed different frozen data');
  validateContent(content,evidence,request,now);
  const current=verifySource(job,requestSHA);
  need(current?.format==='signalgrid-contained-source-check/v1'&&current.current===true&&current.job===job&&current.request_sha256===requestSHA,
       'Current durable source permission did not qualify');
  need(file(profilePath,{mode:0o400}).sha256===profileFile.sha256&&file(path,{mode:0o400}).sha256===clearance.sha256,
       'Controller selection or clearance changed during read');
  return {value:content,path,sha256:clearance.sha256,execution_mode:MODE,profile_ref:packet.profile_ref};
}
return readContainedClearance;
})();

// Seconds for one current-source answer. The answer needs three reads of up to 10 s each, so a publication, which has one
// attempt, waits longer. The tick stops a listing after 30 s, and a job missed there is only held until the next pass.
const LISTING_SOURCE_LIMIT = Object.freeze({ curl: 5, process: 6 }), PUBLISH_SOURCE_LIMIT = Object.freeze({ curl: 35, process: 40 });

function verifyCurrentContainedSource(job, requestSHA, limit = LISTING_SOURCE_LIMIT) {
  const url = (SELF_TEST_SCANNER?.sourceOrigin ?? 'http://127.0.0.1:8765') + '/api/brain/publication-review-source?id=' + encodeURIComponent(job) + '&request_sha256=' + requestSHA;
  const r = spawnSync('/usr/bin/curl', ['--disable', '--silent', '--show-error', '--fail',
    '--noproxy', '*', '--proto', '=http', '--max-redirs', '0', '--connect-timeout', '2', '--max-time', String(limit.curl), '--url', url],
    { env: { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' }, encoding: 'utf8', timeout: limit.process * 1000, maxBuffer: 65536 });
  // Fixed texts only: curl's own words can name an address.
  if (r.error?.code === 'ETIMEDOUT' || r.status === 28) throw new FixedReason('current contained source check timed out');
  if (r.error || r.signal || r.status !== 0 || (r.stderr ?? '').trim()) throw new FixedReason('current contained source check is unavailable');
  return JSON.parse(r.stdout);
}

function readPrivacyClearance(job, sourceLimit = LISTING_SOURCE_LIMIT) {
  SELF_TEST_SCANNER?.sourceLimits?.push(sourceLimit);
  const controllerRoot = SELF_TEST_SCANNER?.controllerRoot ?? join(ACCOUNT_HOME, 'SignalGrid-Local-AI', 'brain-state', 'contained-publication');
  if (!SELF_TEST_SCANNER?.privacyRoot && existsSync(join(controllerRoot, 'controller.json'))) {
    try {
      const self = realpathSync(fileURLToPath(import.meta.url)), st = lstatSync(self);
      const publisherRef = { path: self, sha256: publisherDigest(), mode: st.mode & 0o777, uid: st.uid,
        bytes: st.size, dev: st.dev, ino: st.ino };
      return readContainedClearance(job, { root: controllerRoot, publisherRef,
        validateContent: validatePrivacyClearanceContent, verifySource: (id, requestSHA) => verifyCurrentContainedSource(id, requestSHA, sourceLimit) });
    } catch (e) {
      // Only a literal raised by the reader's own checks is named; paths and system errors stay unnamed.
      throw new FixedRefusal('contained source/privacy clearance is unavailable or unqualified' + reasonSuffix(e));
    }
  }

  if (!/^[A-Za-z0-9_-]+$/.test(job ?? "")) refuse("privacy clearance job identity is invalid");
  const root = SELF_TEST_SCANNER?.privacyRoot ?? PRIVACY_CLEARANCES;
  try {
    const directory = lstatSync(root);
    if (!isAbsolute(root) || resolve(root) !== root || root === REPO || root.startsWith(REPO + sep) || realpathSync(root) !== root ||
        !directory.isDirectory()) refuse("privacy clearance directory is not private controller state");
    const fixture = SELF_TEST_SCANNER?.privacyReviewerFixture === true;
    if (!fixture && directory.uid === process.getuid()) refuse("privacy clearance requires an independent reviewer account");
    const parent = lstatSync(dirname(root)), mode = fixture ? 0o400 : 0o444;
    if (!parent.isDirectory() || parent.uid !== process.getuid() || (parent.mode & 0o777) !== 0o700 ||
        (directory.mode & 0o777) !== (fixture ? 0o700 : 0o711)) refuse("privacy clearance directory custody is invalid");
    requireReviewerReadOnly(root, fixture);
    const path = join(root, job + ".json");
    requireReviewerReadOnly(path, fixture);
    const bytes = privateBytes(path, mode, 1 << 20, directory.uid);
    const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    validatePrivacyClearanceEnvelope(value, job, Date.now());
    if (!fixture && directory.uid === value.request.worker_uid) refuse("privacy reviewer must differ from the worker checkout owner");
    const records = {};
    for (const [name, decision] of [["source_review", "public_only"], ["artifact_review", "public_safe"]]) {
      const review = value[name], ref = review?.evidence_ref;
      if (review?.decision !== decision || !["codex", "claude", "owner"].includes(review.system) || !ref ||
          typeof ref.path !== "string" || !ref.path.startsWith(root + sep) || ref.path === path ||
          ref.mode !== mode || ref.uid !== directory.uid || !/^[0-9a-f]{64}$/.test(ref.sha256 ?? "")) refuse("source and artifact privacy reviews are required");
      requireReviewerReadOnly(ref.path, fixture);
      records[name] = privateBytes(ref.path, mode, 1 << 20, directory.uid);
    }
    validatePrivacyClearanceContent(value, records, value.request, Date.now());
    const end = lstatSync(root);
    if (["dev", "ino", "uid", "mode"].some((key) => end[key] !== directory[key])) refuse("privacy clearance directory changed");
    requireReviewerReadOnly(root, fixture);
    return { value, path, sha256: digest(bytes) };
  } catch (e) {
    if (e instanceof Refusal) throw e;
    refuse("artifact-specific source/privacy clearance is unavailable");
  }
}

function makePrivacyRequest(job, workerHead, patch, replayBase, artifact) {
  if (!full40(workerHead)) refuse("privacy request requires the original full worker head");
  // Include complete public metadata, author headers and the PR body as well as
  // files. Publication reuses this prepared commit; it never substitutes newly
  // generated metadata after privacy review.
  const exports = artifact.exports.map(({ source, sha256, bytes }) => ({ source, sha256, bytes: bytes.length }))
    .sort((a, b) => a.source < b.source ? -1 : a.source > b.source ? 1 : 0);
  return { format: "signalgrid-publication-privacy-request/v1", job: job.id,
    job_sha256: valueDigest(job), publisher_sha256: publisherDigest(), worker_head: workerHead, worker_uid: worktreeOwner(job.worktree),
    patch_sha256: digest(Buffer.from(patch)), replay_base: replayBase, head: artifact.head, tree: artifact.tree, exports };
}

function requirePrivacyClearance(request) {
  const clearance = readPrivacyClearance(request.job, PUBLISH_SOURCE_LIMIT);
  if (valueDigest(clearance.value.request) !== valueDigest(request)) refuse("privacy clearance does not match the exact job, sources, publisher and artifact");
  return clearance;
}

function scannerRef(ref, expectedSha, mode) {
  if (!ref || ref.mode !== mode || ref.uid !== process.getuid() || !/^[0-9a-f]{64}$/.test(ref.sha256 ?? "")) refuse("scanner full reference is invalid");
  const data = privateBytes(ref.path, mode);
  if (digest(data) !== ref.sha256 || (expectedSha && ref.sha256 !== expectedSha) || (ref.bytes !== undefined && ref.bytes !== data.length)) refuse("scanner full reference changed");
  return data;
}

function scannerConfiguration() {
  let manifest;
  try { manifest = JSON.parse(privateBytes(SCANNER_MANIFEST, 0o400).toString("utf8")); }
  catch (e) { if (e instanceof Refusal) throw e; refuse("qualified private publication scanner is unavailable"); }
  if (manifest.format !== "signalgrid-publication-scanner/v1") refuse("publication scanner manifest format is invalid");
  const { binary, config, qualification, closure } = manifest;
  scannerRef(binary, SCANNER_SHA, 0o500);
  scannerRef(config, CONFIG_SHA, 0o400);
  let qualified, closed;
  try {
    qualified = JSON.parse(scannerRef(qualification, null, 0o400));
    closed = JSON.parse(scannerRef(closure, null, 0o400));
  } catch (e) { if (e instanceof Refusal) throw e; refuse("publication scanner qualification is invalid"); }
  if (qualified.format !== "signalgrid-gitleaks-qualification-result/v4" || qualified.qualified !== true || qualified.version !== "8.24.3" || qualified.opaque_export_naming !== "entry-[0-9]{6}.(prose|source)" || qualified.source_extension_skip_and_opaque_detection_verified !== true || !sameFields(qualified.private_executable_ref, binary) || !sameFields(qualified.strict_config_ref, config) || !Array.isArray(qualified.interruptions) || qualified.interruptions.length) refuse("publication scanner was not qualified for these bytes and opaque exports");
  const requiredCases = REQUIRED_SCANNER_CASES;
  if (!Array.isArray(qualified.cases) || qualified.cases.length !== Object.keys(requiredCases).length || qualified.original_waits_complete !== true || qualified.raws_fsynced !== true) refuse("publication scanner qualification controls are incomplete");
  for (const [name, code] of Object.entries(requiredCases)) {
    const records = qualified.cases.filter((item) => item.name === name);
    if (records.length !== 1 || records[0].returncode !== code || records[0].result_ref?.path !== join(dirname(qualification.path), "results", name + ".json")) refuse("publication scanner qualification case is missing");
    let result;
    try { result = JSON.parse(scannerRef(records[0].result_ref, null, 0o400)); }
    catch (e) { if (e instanceof Refusal) throw e; refuse("publication scanner case receipt is invalid"); }
    if (result.name !== name || result.returncode !== code || result.normal_exit !== true || result.original_wait_completed !== true || !Array.isArray(result.interruptions) || result.interruptions.length || result.raw_secret_redaction_verified !== true || (code === 2 && !(result.credential_finding_count > 0))) refuse("publication scanner case lacks actual normal evidence");
  }
  if (qualified.version_result_ref?.path !== join(dirname(qualification.path), "results", "version.json")) refuse("publication scanner actual version receipt is missing");
  let versionResult;
  try { versionResult = JSON.parse(scannerRef(qualified.version_result_ref, null, 0o400)); }
  catch (e) { if (e instanceof Refusal) throw e; refuse("publication scanner version receipt is invalid"); }
  if (versionResult.name !== "version" || versionResult.returncode !== 0 || versionResult.normal_exit !== true || versionResult.original_wait_completed !== true || !Array.isArray(versionResult.interruptions) || versionResult.interruptions.length) refuse("publication scanner version did not complete normally");
  const extension = qualified.source_extension_control;
  if (!extension || extension.raw_named_case !== "raw-svg-default-path-exclusion" || extension.opaque_case !== "opaque-svg-credential" || extension.identical_bytes !== true) refuse("publication scanner extension control is unverified");
  const rawSvg = scannerRef(extension.raw_source_ref, null, 0o400), opaqueSvg = scannerRef(extension.opaque_export_ref, null, 0o400);
  if (!rawSvg.equals(opaqueSvg)) refuse("publication scanner SVG controls used different source bytes");
  scannerRef(extension.private_mapping_ref, null, 0o400);
  if (dirname(qualification.path) !== dirname(closure.path) || closure.path !== join(dirname(qualification.path), "child-closure.json") || closed.selected_child_completed !== true || closed.exit_code !== 0 || closed.preservation_verified !== true || closed.own_inherited_descriptor_positive_closed !== true || !Array.isArray(closed.interruptions) || closed.interruptions.length) refuse("publication scanner original closure is unverified");
  const ignore = qualified.empty_ignore_ref;
  if (scannerRef(ignore, digest(Buffer.alloc(0)), 0o400).length) refuse("publication scanner ignore file is not empty");
  return { binary, config, ignore, qualification, closure };
}

function safePath(file) {
  if (typeof file !== "string" || !file.length) return false;
  return [file, privacyText(file)].every((name) => !name.startsWith("/") && !/[\x00-\x1f\x7f\\`]/.test(name) && !name.split("/").some((p) => p === "" || p === ".." || p === "." || SCAN_CONTROL.test(p) || PRIVATE_DIRECTORY.test(p) || EXECUTION_CONTROL.test(p)) && !PRIVATE.test(name) && !PRIVATE_MARKUP.test(name));
}

function ordinaryHooks(wt, repo, forge = "gitlab") {
  needActivation(forge === "gitlab" || forge === "github");
  requireHookDependencies();
  if (SELF_TEST_SCANNER && !SELF_TEST_SCANNER.enforceOrdinaryHookChecks) return []; // Only the unexported synthetic fixture sets this.
  rejectExecutableLocalConfig(repo);
  // --all includes inherited pushurls and the fallback URL list. Requiring one
  // exact destination also avoids publishing the same attempt multiple times.
  const canonicalRemote = forge === "github" ? GITHUB_REMOTE : CANONICAL_REMOTE;
  for (const args of [["remote", "get-url", "--all", "origin"], ["remote", "get-url", "--push", "--all", "origin"]]) {
    if (gitOk(repo, args) !== canonicalRemote + "\n") refuse("publication remote is not the selected canonical SSH repository");
  }
  const hook = gitOk(wt, ["config", "--get", "core.hooksPath"]).trim();
  const common = gitOk(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim();
  const path = isAbsolute(hook) ? resolve(hook) : resolve(wt, hook);
  const allowed = [resolve(wt, ".githooks"), resolve(repo, ".githooks"), resolve(dirname(common), ".githooks")];
  if (!allowed.includes(path) || realpathSync(path) !== path || JSON.stringify(readdirSync(path).sort()) !== '["pre-push"]') refuse("ordinary publication hooks are not the approved source");
  const fd = openSync(join(path, "pre-push"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = fstatSync(fd), bytes = readFileSync(fd), after = fstatSync(fd), named = lstatSync(join(path, "pre-push"));
    if (!before.isFile() || before.uid !== process.getuid() || before.nlink !== 1 || !(before.mode & 0o111) || (before.mode & 0o022) || digest(bytes) !== ORDINARY_PRE_PUSH_SHA ||
        [after, named].some((st) => ["dev", "ino", "size", "mtimeMs", "ctimeMs", "mode", "uid", "nlink"].some((k) => st[k] !== before[k]))) refuse("ordinary pre-push hook source changed");
  } finally { closeSync(fd); }
  // Select the approved ordinary hook explicitly; worker Git config cannot
  // redirect the commit or push. This hook still runs, including its lock gate.
  return ["-c", `core.hooksPath=${path}`];
}

function refuseActiveFilters(wt, files) {
  for (const file of files) {
    const value = gitBytes(wt, ["check-attr", "-z", "filter", "--", file]).toString("utf8").split("\0");
    if (value.length !== 4 || value[0] !== file || value[1] !== "filter" || !["unspecified", "unset"].includes(value[2])) refuse("publication cannot execute a file filter");
  }
}

/** Kind suffix of an opaque scanner entry name. Only a known source path is "source"; everything else is "prose". */
const exportKind = (filePath) => isSourcePath(filePath) ? "source" : "prose";
const EXPORT_NAME = /^entry-[0-9]{6}\.(?:prose|source)$/;
// `path` is the published file path when the bytes are one file's content. Omitted, non-string or of an
// unknown type means prose: screened with the full pattern. Refusal text keeps the old message as its
// prefix and appends the rule class only, never the matched text or path.
function checkPublicText(data, path) {
  if (data.includes(0)) refuse("publication export contains binary data");
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(data); }
  catch { refuse("publication export is not complete UTF-8 text"); }
  const normalized = privacyText(text);
  const base = "publication export contains private material or credential-shaped text";
  const source = isSourcePath(path);
  if (PRIVATE.test(normalized) || PRIVATE_VAULT_PATH.test(normalized)) refuse(`${base} (private path)`);
  if (AWS_KEY.test(normalized) || /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/.test(normalized)) refuse(`${base} (credential-shaped text)`);
  if (source) { if (SOURCE_NOTE_LINK.test(normalized)) refuse(`${base} (note-link markup in source)`); }
  else if (PRIVATE_WIKILINK.test(normalized)) refuse(`${base} (wiki-link markup in prose)`);
  else if (PRIVATE_VAULT_COMMENT.test(normalized)) refuse(`${base} (private comment markup in prose)`);
  return text;
}

function gitBytes(dir, args, env) {
  const result = spawnSync(GIT_BINARY, ["--no-replace-objects", "-C", dir, ...GIT_EXTRA, "-c", "core.fsmonitor=false", ...args], { env: gitEnv(env), maxBuffer: MAX_SCAN_TOTAL + (1 << 20), timeout: 120000, killSignal: "SIGKILL" });
  if (result.error || result.status !== 0) refuse("cannot read complete committed publication bytes");
  return result.stdout;
}

function gitPaths(dir, args, env) {
  const bytes = gitBytes(dir, args, env);
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { refuse("publication path names are not complete UTF-8"); }
  if (text && !text.endsWith("\0")) refuse("publication path inventory is incomplete");
  return text ? text.slice(0, -1).split("\0") : [];
}

function committedExport(wt, replayBase, wantedFiles, title, body) {
  const head = gitOk(wt, ["rev-parse", "HEAD"]).trim(), tree = gitOk(wt, ["rev-parse", "HEAD^{tree}"]).trim();
  if (!full40(head) || !full40(tree) || !full40(replayBase)) refuse("publication identity is not full40");
  // Inspect the actual object, without replacement refs or a net-diff shortcut.
  // A post-commit hook may otherwise hide intermediate history in a clean tip.
  const commit = gitBytes(wt, ["cat-file", "commit", head]);
  const objectId = createHash("sha1").update(Buffer.from(`commit ${commit.length}\0`)).update(commit).digest("hex");
  const headers = commit.toString("utf8").split("\n\n", 1)[0].split("\n");
  const parents = headers.filter((line) => line.startsWith("parent "));
  if (objectId !== head || parents.length !== 1 || parents[0] !== `parent ${replayBase}` || headers.filter((line) => line.startsWith("tree ")).join("") !== `tree ${tree}`) refuse("publication must contain a single new commit with sole parent replayBase");
  const files = gitPaths(wt, ["diff", "--no-renames", "--name-only", "-z", replayBase, head]);
  if (!files.length || JSON.stringify([...files].sort()) !== JSON.stringify([...wantedFiles].sort())) refuse("committed publication paths changed during normal hooks");
  const cls = classifyDiff(files);
  if (cls.matched.length || files.some((file) => !safePath(file) || DENY.some((rule) => rule.test(file)))) refuse("committed publication contains a refused path");
  const exports = [];
  let total = 0;
  const add = (name, bytes, filePath) => {
    if (bytes.length > MAX_SCAN_FILE || (total += bytes.length) > MAX_SCAN_TOTAL) refuse("publication export exceeds complete screening bounds");
    checkPublicText(bytes, filePath);
    // The scanner policy skips its wiki-link and %% rules only for a name ending .source; every other
    // entry (title, body, commit, path list, deleted paths, unknown types) is written as .prose.
    exports.push({ name: `entry-${String(exports.length).padStart(6, "0")}.${exportKind(filePath)}`, source: name, bytes, sha256: digest(bytes) });
  };
  for (const file of files) {
    const record = gitBytes(wt, ["ls-tree", "-z", head, "--", file]).toString("utf8");
    if (!record) { add(`deleted/${file}.txt`, Buffer.from(`Deleted public path: ${file}\n`)); continue; }
    const match = /^(100644|100755) blob ([0-9a-f]{40})\t([^\0]+)\0$/.exec(record);
    if (!match || match[3] !== file) refuse("publication export is a symlink, gitlink or unknown object");
    const size = Number(gitOk(wt, ["cat-file", "-s", match[2]]).trim());
    if (!Number.isSafeInteger(size) || size < 0 || size > MAX_SCAN_FILE) refuse("publication blob cannot be screened completely");
    const bytes = gitBytes(wt, ["cat-file", "blob", match[2]]);
    if (bytes.length !== size) refuse("publication blob read was incomplete");
    add(`files/${file}`, bytes, file);
  }
  add("metadata/title.txt", Buffer.from(title));
  add("metadata/body.md", Buffer.from(body));
  add("metadata/commit.txt", commit);
  add("metadata/paths.json", Buffer.from(JSON.stringify(files)));
  return { head, tree, files, exports };
}

function scanPublication(artifact) {
  const scanner = SELF_TEST_SCANNER ? SELF_TEST_SCANNER.configuration() : scannerConfiguration();
  const root = realpathSync(mkdtempSync(join(tmpdir(), "brain-publication-scan-")));
  chmodSync(root, 0o700);
  const source = join(root, "export");
  mkdirSync(source, { mode: 0o700 });
  try {
    // Default scanner path allowlists can skip otherwise valid text such as
    // SVG. Only opaque extension-neutral names enter the scanner's input tree.
    const mapping = Buffer.from(JSON.stringify(artifact.exports.map(({ name, source: original, sha256 }) => ({ name, source: original, sha256 }))));
    const mappingPath = join(root, "mapping.json");
    writeFileSync(mappingPath, mapping, { flag: "wx", mode: 0o400 });
    for (const item of artifact.exports) {
      if (!EXPORT_NAME.test(item.name)) refuse("publication export name is not opaque");
      const target = join(source, item.name);
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      writeFileSync(target, item.bytes, { flag: "wx", mode: 0o400 });
      if (digest(readFileSync(target)) !== item.sha256) refuse("publication export changed while writing");
    }
    const inventory = () => {
      if (digest(readFileSync(mappingPath)) !== digest(mapping)) refuse("private publication source mapping changed");
      const found = [];
      const walk = (dir, prefix = "") => {
        for (const name of readdirSync(dir)) {
          const path = join(dir, name), relative = prefix + name, st = lstatSync(path);
          if (st.isSymbolicLink() || st.uid !== process.getuid() || SCAN_CONTROL.test(name)) refuse("publication scan export contains an unsafe object");
          if (st.isDirectory()) { if ((st.mode & 0o777) !== 0o700) refuse("publication scan directory is not private"); walk(path, relative + "/"); }
          else {
            if (!st.isFile() || st.nlink !== 1 || (st.mode & 0o777) !== 0o400) refuse("publication scan export is not immutable regular bytes");
            found.push([relative, digest(privateBytes(path, 0o400))]);
          }
        }
      };
      walk(source);
      const expected = artifact.exports.map((item) => [item.name, item.sha256]);
      if (JSON.stringify(found.sort()) !== JSON.stringify(expected.sort())) refuse("publication scan export inventory changed");
    };
    inventory();
    const report = join(root, "report.json");
    const argv = ["dir", "--redact=100", "--exit-code=2", "--no-banner", "--no-color", "--ignore-gitleaks-allow", "--config", scanner.config.path, "--gitleaks-ignore-path", scanner.ignore.path, "--report-format=json", "--report-path", report, source];
    const options = { cwd: root, env: { LANG: "C", LC_ALL: "C", TZ: "UTC" }, encoding: "utf8", maxBuffer: 1 << 20, timeout: 30000, killSignal: "SIGKILL" };
    const result = SELF_TEST_SCANNER ? SELF_TEST_SCANNER.invoke(scanner.binary.path, argv, options) : spawnSync(scanner.binary.path, argv, options);
    if (result.error || result.status !== 0 || result.signal || /partial scan completed/i.test((result.stdout ?? "") + (result.stderr ?? ""))) refuse("publication credential screening refused or did not complete");
    let empty = false;
    try {
      const fd = openSync(report, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const st = fstatSync(fd);
        if (!st.isFile() || st.nlink !== 1 || st.uid !== process.getuid()) refuse("scanner report is not owned regular bytes");
        fchmodSync(fd, 0o400);
        const value = JSON.parse(readFileSync(fd, "utf8"));
        empty = value === null || (Array.isArray(value) && value.length === 0);
      } finally { closeSync(fd); }
    } catch { /* absent, malformed and unsafe reports fail closed */ }
    if (!empty) refuse("publication credential screening report is missing or nonempty");
    inventory();
    if (!SELF_TEST_SCANNER) scannerConfiguration();
  } finally { rmSync(root, { recursive: true, force: true }); }
}

// The qualified caller supplies the screened artifact and the approved ordinary hook.
// A failure after the push leaves the original attempt for exact readback.
function publishGitHub({ repo, wt, scratch, branch, publishedHead, title, body, hookArgs, revalidate }) {
  const ref = `refs/heads/${branch}`;
  const bodyFile = join(scratch, "body.md");
  writeFileSync(bodyFile, body, { flag: "wx", mode: 0o600 });
  gitOk(wt, [...hookArgs, "push", "-q", "origin", `${publishedHead}:${ref}`]);
  const remote = gitOk(repo, ["ls-remote", "origin", ref]).trim().split(/\s+/);
  if (remote.length !== 2 || remote[0] !== publishedHead || remote[1] !== ref) {
    refuse("pushed branch identity is unknown; exact readback required, no replay");
  }
  revalidate();
  const result = spawnSync("gh", ["pr", "create", "--repo", GITHUB_REPOSITORY, "--base", BASE,
    "--head", branch, "--title", title, "--body-file", bodyFile],
    { cwd: repo, encoding: "utf8", env: githubEnv(), timeout: 120000, killSignal: "SIGKILL", maxBuffer: 1 << 20 });
  if (result.status !== 0 || result.error) refuse("pushed branch has no verified GitHub PR; exact readback required, no replay");
  const url = result.stdout.trim();
  if (!url.startsWith(GITHUB_PULL_BASE) || !/^[1-9][0-9]*$/.test(url.slice(GITHUB_PULL_BASE.length))) {
    refuse("created PR URL is outside the canonical repository; exact readback required, no replay");
  }
  return url;
}

function publishGitLab({ repo, wt, branch, publishedHead, title, body, hookArgs }) {
  const ref = `refs/heads/${branch}`;
  gitOk(wt, [...hookArgs, "push", "-q",
    "-o", "merge_request.create", "-o", `merge_request.target=${BASE}`,
    "-o", `merge_request.title=${pushOptionValue(title)}`, "-o", `merge_request.description=${pushOptionValue(body)}`,
    "origin", `${publishedHead}:${ref}`]);
  const remote = gitOk(repo, ["ls-remote", "origin", ref]).trim().split(/\s+/);
  if (remote.length !== 2 || remote[0] !== publishedHead || remote[1] !== ref) {
    refuse("pushed branch identity is unknown; exact readback required, no replay");
  }
  // The request ref may trail the push. Read for about a minute. Never push again.
  for (let attempt = 0; attempt < 20; attempt++) {
    if (attempt) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000);
    const listing = git(repo, ["ls-remote", "origin", "refs/merge-requests/*/head"]);
    const prUrl = listing.ok ? mergeRequestFor(listing.out, publishedHead) : null;
    if (prUrl) return prUrl;
  }
  refuse("pushed branch has no single merge request; exact readback required, no replay");
}

/** The commit to replay onto. Without a clearance it is the fetched mainline. With one it is the base that was reviewed, so an
 *  unrelated merge since then does not void the review: that base must be on the fetched mainline, and mainline must not have
 *  changed any of the build's own files since. */
function replayStart(repo, fetched, reviewedBase, files) {
  if (!full40(fetched)) refuse("fetched mainline is not an exact commit");
  if (reviewedBase === null) return fetched;
  if (!full40(reviewedBase) || !git(repo, ["merge-base", "--is-ancestor", reviewedBase, fetched]).ok) refuse("the reviewed base is not on the fetched mainline");
  if (!git(repo, ["--literal-pathspecs", "diff", "--quiet", "--no-ext-diff", "--no-textconv", "--no-renames", reviewedBase, fetched, "--", ...files]).ok) {
    refuse("mainline changed a file of this build after its review");
  }
  return reviewedBase;
}

// Resolved: the hook check compares real paths, and the macOS temporary folder is reached through a link.
const scratchFolder = () => realpathSync(mkdtempSync(join(tmpdir(), "brain-pr-")));

export async function run({ job, db = DEFAULT_DB, repo = REPO, publish = false, activationSha256, log = console.log }) {
  if (!/^[A-Za-z0-9_-]+$/.test(job ?? "")) refuse("--job <id> is required (letters, digits, - and _ only); there is no auto-selection");
  const activation = publish || activationSha256 !== undefined ? publicationActivation(activationSha256, repo) : null;
  // Legacy nonpublishing preview uses GitLab. A publication always selects the
  // forge from the current independent activation and its custody anchor.
  const forge = activation?.forge ?? "gitlab";
  const j = await readJob(db, job);
  if (!j) refuse(`job ${job} not found in the brain DB`);
  const originalJobProjection = JSON.stringify(j);
  const want = { kind: "build", status: "review", repo: "SignalGrid-Review-Hub" };
  for (const [k, v] of Object.entries(want)) if (j[k] !== v) refuse(`job ${job} has ${k}=${j[k]}; only ${k}=${v} is publishable`);
  if (j.cancel_requested !== 0) refuse(`job ${job} cancellation state is not publishable`);
  if (!j.worktree || !existsSync(j.worktree)) refuse(`job ${job} has no worktree on disk`);
  const title = String(j.title ?? "").trim();
  const result = decode(j.result).trim();
  checkPublicText(Buffer.from(job));
  checkPublicText(Buffer.from(title));
  if (PRIVATE.test(privacyText(result))) refuse("job result names a private path");

  const { patch, files } = worktreePatch(j.worktree);
  const workerHead = sourceGitBytes(j.worktree, ["rev-parse", "HEAD"]).toString("utf8").trim();
  if (!patch.trim() || files.length === 0) refuse(`job ${job}: the worktree diff is empty`);
  const bad = [];
  for (const f of files) {
    if (!safePath(f)) bad.push(`${f} (unsafe publication path)`);
    if (DENY.some((re) => re.test(f))) bad.push(`${f} (governance/heartbeat deny list)`);
  }
  const cls = classifyDiff(files);
  for (const m of cls.matched) bad.push(`${m.file} (${m.category}: ${m.rule})`);
  log(`job ${job}: ${title}`);
  log(`files (${files.length}):\n${files.map((f) => `  ${f}`).join("\n")}`);
  log(`classification: ${cls.tier}${cls.matched.map((m) => `\n  ${m.category} ${m.file} — ${m.rule}`).join("")}`);
  if (bad.length) refuse(`job ${job} touches paths this route never publishes:\n${bad.map((b) => `  ${b}`).join("\n")}`);

  const branch = `brain/job-${job}`;
  // A refused job must not even start remote inspection. All local reads above
  // use the non-fetching worker boundary and trusted Git execution context.
  const selectedPrivacy = publish ? readPrivacyClearance(job, PUBLISH_SOURCE_LIMIT) : null;
  if (selectedPrivacy) {
    const wanted = selectedPrivacy.value.request;
    if (wanted.job_sha256 !== valueDigest(j) || wanted.publisher_sha256 !== publisherDigest() ||
        wanted.worker_head !== workerHead || wanted.worker_uid !== worktreeOwner(j.worktree) || wanted.patch_sha256 !== digest(Buffer.from(patch))) refuse("privacy clearance does not match the current job and source patch");
  }
  ordinaryHooks(repo, repo, forge);
  if (publish) {
    const remote = gitOk(repo, ["ls-remote", "origin", `refs/heads/${branch}`]).trim();
    if (remote) { log(`${branch} already exists on origin — nothing pushed (idempotent)`); return { branch, files, pushed: false }; }
  }

  gitOk(repo, ["fetch", "-q", "origin", BASE]);
  // Read the fetched commit once: both checks and the replay use this one id.
  const fetched = gitOk(repo, ["rev-parse", "--verify", "FETCH_HEAD^{commit}"]).trim();
  const start = replayStart(repo, fetched, selectedPrivacy ? selectedPrivacy.value.request.replay_base : null, files);
  const scratch = scratchFolder();
  const wt = join(scratch, "wt");
  gitOk(repo, ["worktree", "add", "-q", "--detach", wt, start]);
  try {
    const replayBase = gitOk(wt, ["rev-parse", "HEAD"]).trim();
    refuseActiveFilters(wt, files);
    const pf = join(scratch, "job.patch");
    writeFileSync(pf, patch);
    const ap = git(wt, ["apply", "--3way", "--index", pf]);
    const unmerged = git(wt, ["diff", "--name-only", "--diff-filter=U"]).out.trim();
    if (!ap.ok || unmerged) refuse(`job ${job}: the patch does not apply cleanly to ${selectedPrivacy ? "its reviewed base" : `origin/${BASE}`}\n${ap.err.trim()}${unmerged ? `\nunmerged: ${unmerged}` : ""}`);
    // The stored task title is unclassified local input. Export only screened
    // artifact inventory and route facts, including in the commit subject.
    const prTitle = `brain: update ${files.length} file${files.length === 1 ? "" : "s"} (job ${job})`;
    if (selectedPrivacy) {
      const approved = selectedPrivacy.value.request, proposedTree = gitOk(wt, ["write-tree"]).trim();
      if (approved.replay_base !== replayBase || approved.tree !== proposedTree) refuse("privacy clearance does not match the current replay base and tree");
      const raw = gitBytes(wt, ["cat-file", "commit", approved.head]);
      const oid = createHash("sha1").update(Buffer.from(`commit ${raw.length}\0`)).update(raw).digest("hex");
      const headers = raw.toString("utf8").split("\n\n", 1)[0].split("\n");
      if (oid !== approved.head || headers.filter((s) => s.startsWith("parent ")).join("") !== `parent ${replayBase}` ||
          headers.filter((s) => s.startsWith("tree ")).join("") !== `tree ${proposedTree}`) refuse("prepared privacy-reviewed commit is unavailable or has changed");
      // This is only the owned disposable replay worktree. Reuse the exact
      // reviewed object so author/time/body bytes cannot change after approval.
      gitOk(wt, ["reset", "--hard", approved.head]);
    } else {
      gitOk(wt, [...ordinaryHooks(wt, repo, forge), "commit", "-q", "-m", publicationCommitMessage(prTitle)]);
    }
    const publishedHead = gitOk(wt, ["rev-parse", "HEAD"]).trim();
    const publishedTree = gitOk(wt, ["rev-parse", "HEAD^{tree}"]).trim();
    const body = publicationBody(files);
    if (forge === "gitlab") {
      // Refuse metadata the selected GitLab transport cannot carry before review.
      pushOptionValue(prTitle);
      pushOptionValue(body);
    }
    const artifact = committedExport(wt, replayBase, files, prTitle, body);
    if (artifact.head !== publishedHead || artifact.tree !== publishedTree) refuse("committed publication identity changed before screening");
    scanPublication(artifact);
    const privacyRequest = makePrivacyRequest(j, workerHead, patch, replayBase, artifact);
    const privacy = publish ? requirePrivacyClearance(privacyRequest) : null;
    if (privacy && privacy.sha256 !== selectedPrivacy.sha256) refuse("privacy clearance changed during replay");
    if (gitOk(wt, ["rev-parse", "HEAD"]).trim() !== artifact.head || gitOk(wt, ["rev-parse", "HEAD^{tree}"]).trim() !== artifact.tree) refuse("committed publication identity changed after screening");
    if (JSON.stringify(await readJob(db, job)) !== originalJobProjection) refuse(`job ${job} changed before publication; original attempt is readback-only`);
    if (!publish) {
      const publicationMetadata = { format: "signalgrid-publication-prepared-metadata/v1",
        request_sha256: valueDigest(privacyRequest), title: prTitle, body };
      log(`dry run: privacy review is still required before pushing ${branch}`);
      log("SIGNALGRID_PUBLICATION_PRIVACY_REQUEST " + JSON.stringify(privacyRequest));
      log("SIGNALGRID_PUBLICATION_PREPARED_METADATA " + JSON.stringify(publicationMetadata));
      return { branch, files, pushed: false, replayBase, publishedHead, publishedTree, privacyRequest, publicationMetadata };
    }

    if (requirePrivacyClearance(privacyRequest).sha256 !== privacy.sha256) refuse("privacy clearance changed before push");
    const hookArgs = ordinaryHooks(wt, repo, forge);
    const revalidate = () => needActivation(JSON.stringify(activation) === JSON.stringify(publicationActivation(activationSha256, repo)));
    revalidate();
    const egress = forge === "github" ? publishGitHub : publishGitLab;
    const prUrl = egress({ repo, wt, scratch, branch, publishedHead, title: prTitle, body, hookArgs, revalidate });
    const facts = { format: "signalgrid-publication-facts/v1", job, branch, base: BASE, replayBase, publishedHead, publishedTree, files: artifact.files, pushed: true, prUrl };
    log(prUrl);
    log(FACTS_MARKER + JSON.stringify(facts));
    return facts;
  } finally {
    git(repo, ["worktree", "remove", "--force", wt]);
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function selfTestContainedReader(check) {
  const fs = await import('node:fs');
  const assert = (await import('node:assert/strict')).default;
  const reader = readContainedClearance;
const sha = raw => createHash('sha256').update(raw).digest('hex');
const canonical = x => Array.isArray(x) ? x.map(canonical) : x && typeof x === 'object'
  ? Object.fromEntries(Object.keys(x).sort().map(k => [k, canonical(x[k])])) : x;
const digest = x => sha(JSON.stringify(canonical(x)));
const WRAPPER = '\n\nReturn only the requested JSON review. Do not use tools.\n\n';

function fixture(system = 'codex') {
  assert.equal(typeof reader, 'function', 'No contained publication reader exists');
  const home = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'contained-reader-')));
  const base = join(home, 'SignalGrid-Local-AI');
  const root = join(base, 'brain-state', 'contained-publication');
  const job = 'freshSynthetic';
  const attempt = join(root, 'attempts', job);
  const clearances = join(root, 'clearances');
  for (const p of [base, join(base, 'brain-state'), root, join(root, 'attempts'), attempt, clearances]) fs.mkdirSync(p, { mode: 0o700 });
  const write = (path, value, mode = 0o400) => {
    const data = Buffer.isBuffer(value) ? value : Buffer.from(typeof value === 'string' ? value : JSON.stringify(canonical(value)) + '\n');
    // Replace only a fixture entry; create exclusively and use its descriptor throughout.
    try { fs.unlinkSync(path); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const fd = fs.openSync(path, fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
    try {
      fs.writeFileSync(fd, data); fs.fchmodSync(fd, mode);
      const s = fs.fstatSync(fd);
      return { path, sha256: sha(data), mode, uid: s.uid, bytes: s.size, dev: s.dev, ino: s.ino };
    } finally { fs.closeSync(fd); }
  };
  const refs = [];
  for (const name of ['signalgrid_contained_publication.py', 'signalgrid_providers.py',
                      'signalgrid_publication_review.py', 'signalgrid_agent_runtime.py', 'signalgrid_brain.py']) refs.push(write(join(base, name), '# selected synthetic source'));
  const cliRef = write(join(home, 'codex'), 'synthetic selected CLI; never executed', 0o500);
  const publisherRef = write(join(home, 'publisher.mjs'), '// synthetic selected publisher');
  const versions = join(home, '.local', 'share', 'claude', 'versions'); fs.mkdirSync(versions, { recursive: true, mode: 0o700 });
  const standIn = write(join(versions, '9.9.9'), 'synthetic stand-in CLI; never executed', 0o500), invocations = {};
  refs.push(cliRef, publisherRef);
  const hostPath = join(home, 'Library', 'Caches', 'signalgrid', 'host-verification.lock');
  fs.mkdirSync(join(home, 'Library', 'Caches', 'signalgrid'), { recursive: true, mode: 0o700 });
  write(hostPath, '', 0o644); const hs = fs.statSync(hostPath);
  const now = Date.now();
  const profile = { format: 'signalgrid-contained-publication-controller/v1', execution_mode: 'contained_controller_v1',
    enabled: true, owner_uid: process.getuid(), profile_path: join(root, 'controller.json'),
    attempts_root: join(root, 'attempts'), clearances_root: clearances, cli: cliRef.path,
    account_sha256: 'a'.repeat(64), not_before: new Date(now - 10000).toISOString(), source_refs: refs,
    publisher_ref: publisherRef, host: { path: hostPath, dev: hs.dev, ino: hs.ino, uid: hs.uid, nlink: 1, mode: 0o644 } };
  const profileRef = write(profile.profile_path, profile);
  const exports = [['metadata/title.txt', 'Synthetic public title'], ['metadata/body.md', 'Synthetic body'],
    ['metadata/commit.txt', 'Synthetic commit'], ['metadata/paths.json', '["src/example.js"]'],
    ['files/src/example.js', 'export const n=2;\n']].map(([source, text]) => ({source, text, bytes: Buffer.byteLength(text), sha256: sha(text)}));
  const request = { format: 'signalgrid-publication-privacy-request/v1', job, job_sha256: '1'.repeat(64),
    publisher_sha256: publisherRef.sha256, worker_head: '2'.repeat(40), worker_uid: process.getuid(), patch_sha256: '3'.repeat(64),
    head: '4'.repeat(40), tree: '5'.repeat(40), replay_base: '6'.repeat(40),
    exports: exports.map(({text, ...x}) => x) };
  const content = { format: 'signalgrid-publication-privacy-clearance/v2', job, request,
    issued_at: new Date(now).toISOString(), expires_at: new Date(now + 3600000).toISOString() };
  const packet = { format: 'signalgrid-contained-publication-clearance/v1', execution_mode: 'contained_controller_v1',
    profile_ref: profileRef, content, admissions: {}, native_responses: {} };
  const source = { kind: 'cloud_shareable_note', note_id: 'synthetic-note', title: 'Synthetic title',
    body: 'Change the synthetic public fixture.', body_sha256: sha('Change the synthetic public fixture.') };
  for (const [kind, decision] of [['source_review','public_only'], ['artifact_review','public_safe']]) {
    const stage = join(attempt, kind), native = join(stage, 'native'), execution = join(native, 'execution');
    for (const dir of [stage,native,execution]) fs.mkdirSync(dir,{mode:0o700});
    const value = { format:'signalgrid-native-publication-review/v1',job,request_sha256:digest(request),
      review_kind:kind,decision,summary:'Read the complete synthetic source and every export.' };
    const responseRef = write(join(native,'response.json'),value,0o600);
    const record = { format:'signalgrid-publication-privacy-review/v1',job,request_sha256:digest(request),
      review_kind:kind,system,decision,summary:value.summary,reviewed_at:new Date(now-1).toISOString() };
    content[kind] = {system,decision,evidence_ref:write(join(stage,'qualified-review.json'),record)};
    const data = {review_kind:kind,job,request_sha256:digest(request),source,
      artifact:{head:request.head,tree:request.tree,replay_base:request.replay_base,exports}};
    const prompt = 'Synthetic fixed privacy instructions'+WRAPPER+JSON.stringify(canonical(data));
    const framing = 'Synthetic fixed privacy instructions'+WRAPPER.trimEnd();
    const inputRef = write(join(execution,'stdin.raw'),system==='codex'?prompt:JSON.stringify(canonical(data)),0o600);
    const stdout = system!=='codex' ? JSON.stringify({type:'result',subtype:'success',is_error:false,permission_denials:[],
      subagent_stats:{spawned:0},structured_output:value,usage:{input_tokens:30,output_tokens:8}})+'\n' : [JSON.stringify({type:'item.completed',item:{id:'message1',type:'agent_message',text:JSON.stringify(value)}}),
      JSON.stringify({type:'turn.completed',usage:{input_tokens:30,output_tokens:8}})].join('\n')+'\n';
    const stdoutRef=write(join(execution,'stdout.raw'),stdout,0o600), stderrRef=write(join(execution,'stderr.raw'),'',0o600);
    const argv=system!=='codex' ? [standIn.path,'-p','--output-format','json','--json-schema',JSON.stringify(standInSchema(job,digest(request),kind,decision)),'--tools','','--strict-mcp-config','--mcp-config','{"mcpServers":{}}',
      '--safe-mode','--setting-sources','','--no-session-persistence','--no-chrome','--disable-slash-commands','--permission-prompts','none',
      '--permission-mode','dontAsk','--max-turns','1','--system-prompt',framing] : [cliRef.path,'exec','--ignore-user-config','--ignore-rules','--ephemeral','--skip-git-repo-check','--sandbox','read-only',
      '--output-schema',join(execution,'output-schema.json'),'--output-last-message',join(execution,'last-message.txt'),'--json',
      '-c','forced_login_method="chatgpt"','-c','mcp_servers={}','-c','web_search="disabled"','-c','approval_policy="never"',
      '-c','project_doc_max_bytes=0','-c','include_environment_context=false','-c','skills.bundled.enabled=false',
      '-c','skills.include_instructions=false','-c','cloud.skills.enabled=false','-c','notify=[]',
      '-c','tools.update_plan.enabled=false','-c','tools.experimental_request_user_input.enabled=false',
      '--disable','stable_environment_tools','--disable','shell_tool','--disable','unified_exec','--disable','shell_snapshot',
      '--disable','plugins','--disable','apps','--disable','hooks','--disable','code_mode','--disable','browser_use',
      '--disable','computer_use','--disable','multi_agent','--disable','memories','--disable','image_generation',
      '--disable','unbounded_connection_retries','-'];
    invocations[kind]={argv,once_only:true,stdin_sha256:inputRef.sha256,inherited_host:{device:hs.dev,inode:hs.ino}};
    write(join(execution,'invocation.json'),invocations[kind],0o600);
    write(join(execution,'terminal.json'),{pid:12345,returncode:0,normal_original_wait_closed:true,child_wait_closed:true,
      timed_out:false,error_type:null,stdout_sha256:stdoutRef.sha256,stderr_sha256:stderrRef.sha256},0o600);
    packet.admissions[kind]={job,job_sha256:request.job_sha256,request_sha256:digest(request),review_kind:kind,
      worker_uid:process.getuid(),account_sha256:profile.account_sha256,prompt_sha256:sha(system==='codex'?prompt:framing+'\n\n'+JSON.stringify(canonical(data))),
      execution_mode:'contained_controller_v1',ticket_id:(kind==='source_review'?'b':'c').repeat(64),phase:'dispatched',
      usage:{provider:system,transport:'subscription_cli',attempted:true,credit_usage_allowed:false,...(system==='codex'?{}:{stand_in_for:'codex'})}};
    write(join(stage,'dispatch.json'),packet.admissions[kind],0o600);
    packet.native_responses[kind]={response_sha256:responseRef.sha256,tokens:{input_tokens:30,output_tokens:8},
      normal_original_wait_closed:true,protocol:system==='codex'?'subscription_exec_no_user_config':'subscription_print_no_user_config'};
  }
  const path=join(clearances,job+'.json');
  function save() {
    const ref=write(path,packet);
    write(join(attempt,'outcome.json'),{state:'contained-review-written',job,request_sha256:digest(request),
      clearance_ref:ref,execution_mode:'contained_controller_v1',retry_forbidden:true,public_egress_allowed:false},0o600);
  }
  save();
  const options={root,publisherRef,validateContent:validatePrivacyClearanceContent,now,
    verifySource:()=>({format:'signalgrid-contained-source-check/v1',job,request_sha256:digest(request),current:true})};
  return {home,root,job,packet,profile,request,options,write,save,path,attempt,invocations,publisherRef,
    read:()=>reader(job,options),cleanup:()=>fs.rmSync(home,{recursive:true,force:true})};
}

function checkCase(name, run, system) { const f=fixture(system); try { run(f); check('(contained) '+name, true); } catch { check('(contained) '+name, false); } finally { f.cleanup(); } }
// A negative case first proves its own fresh fixture crosses the real reader, then mutates it:
// a broken baseline would otherwise make every assert.throws pass for the wrong reason.
// `expected` is the reader's exact refusal for that mutation, so one guard cannot stand in for another.
function refusedCase(name, mutate, expected, system) {
  checkCase(name, f => {
    assert.deepEqual(f.read().value.request, f.request, 'the unmutated fixture must be accepted first');
    mutate(f);
    assert.throws(() => f.read(), e => { assert.match(String(e.message), expected); return true; });
  }, system);
}
checkCase('complete contained producer evidence crosses the real content validator',f=>assert.deepEqual(f.read().value.request,f.request));
refusedCase('an unparseable contained receipt issue time is refused',f=>{
  f.packet.content.issued_at='not-a-time';f.save();
},/^Contained receipt belongs to another source, worker or cutover$/);
function actualToolRef(path) {
  path=fs.realpathSync(path);
  const fd=fs.openSync(path,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try {
    const s=fs.fstatSync(fd),hash=createHash('sha256'),buffer=Buffer.alloc(1024*1024);
    for(let n;(n=fs.readSync(fd,buffer,0,buffer.length,null))>0;)hash.update(buffer.subarray(0,n));
    const end=fs.fstatSync(fd);
    for(const key of ['dev','ino','size','mtimeMs','ctimeMs','mode','uid','nlink']) assert.equal(end[key],s[key]);
    return {path,sha256:hash.digest('hex'),mode:s.mode&0o777,uid:s.uid,bytes:s.size};
  } finally {fs.closeSync(fd);}
}
function selectTool(f,ref) {
  f.profile.source_refs.push(ref);f.packet.profile_ref=f.write(f.profile.profile_path,f.profile);f.save();
}
// The runner's own Node need not meet the custody rule (a hosted Linux toolcache is group- and
// world-writable; run 43145314578 failed the positive case there while both refusals passed for
// the wrong reason). Qualify a private copy of the same real binary under custody this fixture owns.
function privateToolRef(f) {
  const path=resolve(dirname(f.profile.profile_path),'..','..','..','node-tool');
  fs.copyFileSync(process.execPath,path,fs.constants.COPYFILE_EXCL);fs.chmodSync(path,0o500);
  return actualToolRef(path);
}
checkCase('the actual pinned Node executable qualifies without a whole-binary buffer',f=>{
  selectTool(f,privateToolRef(f));assert.deepEqual(f.read().value.request,f.request);
});
function sparseToolRef(f,bytes) {  // a sparse file: the size and custody are real, the disk cost is not
  const path=resolve(dirname(f.profile.profile_path),'..','..','..','sparse-tool-'+bytes);
  fs.writeFileSync(path,'',{flag:'wx',mode:0o700});fs.truncateSync(path,bytes);fs.chmodSync(path,0o500);
  return actualToolRef(path);
}
checkCase('an exact-size executable between 256 and 512 MiB (the installed Codex client is 285 MiB) qualifies',f=>{
  selectTool(f,sparseToolRef(f,300*1024*1024));assert.deepEqual(f.read().value.request,f.request);
});
refusedCase('an executable over 512 MiB is refused',f=>selectTool(f,sparseToolRef(f,512*1024*1024+1)),/^Selected contained source custody differs$/);
refusedCase('a selected executable with the wrong exact size is refused',f=>{
  const ref=privateToolRef(f);selectTool(f,ref);assert.deepEqual(f.read().value.request,f.request);
  f.profile.source_refs.pop();selectTool(f,{...ref,bytes:ref.bytes-1});
},/^Selected contained source custody differs$/);
refusedCase('a selected executable with a changed hash is refused',f=>{
  const ref=privateToolRef(f);selectTool(f,ref);assert.deepEqual(f.read().value.request,f.request);
  f.profile.source_refs.pop();selectTool(f,{...ref,sha256:'0'.repeat(64)});
},/^Selected contained source changed$/);
refusedCase('a selected executable that group or others can write is refused',f=>{
  const ref=privateToolRef(f);selectTool(f,ref);assert.deepEqual(f.read().value.request,f.request);
  f.profile.source_refs.pop();fs.chmodSync(ref.path,0o777);selectTool(f,{...ref,mode:0o777});
},/^Selected contained source custody differs$/);
refusedCase('a worker-supplied v2 file is never treated as a contained receipt',f=>{f.write(f.path,f.packet.content)},/^Current contained receipt\/profile binding differs$/);
function padSources(f,n){const dir=dirname(f.profile.profile_path);while(f.profile.source_refs.length<n)f.profile.source_refs.push(f.write(join(dir,'pad-'+f.profile.source_refs.length+'.py'),'# synthetic selected source'));f.packet.profile_ref=f.write(f.profile.profile_path,f.profile);f.save();}
checkCase('a controller selecting 101 sources (over the old 100 cap) is accepted',f=>{padSources(f,101);assert.deepEqual(f.read().value.request,f.request);});
checkCase('a controller selecting exactly MAX_CONTROLLER_SOURCES sources is accepted',f=>{padSources(f,MAX_CONTROLLER_SOURCES);assert.deepEqual(f.read().value.request,f.request);});
refusedCase('a controller selecting more than MAX_CONTROLLER_SOURCES sources is refused',f=>padSources(f,MAX_CONTROLLER_SOURCES+1),/^Selected contained runtime sources required$/);
refusedCase('a stale controller profile cannot grant publication',f=>{f.profile.enabled=false;f.write(f.profile.profile_path,f.profile)},/^Explicit current trusted\-controller profile required$/);
refusedCase('changed selected controller code is refused',f=>{f.write(f.profile.source_refs[0].path,'changed')},/^Selected contained source custody differs$/);
refusedCase('a failed or missing final controller outcome is readback only',f=>{f.write(join(f.attempt,'outcome.json'),{state:'held'},0o600)},/^Original contained attempt did not finish$/);
refusedCase('a clearing file cannot replace a Native rejection',f=>{f.write(join(f.attempt,'source_review/native/response.json'),{decision:'reject'},0o600)},/^Actual structured Native response differs$/);
refusedCase('changed actual Native input cannot keep an old admission',f=>{f.write(join(f.attempt,'source_review/native/execution/stdin.raw'),'different',0o600)},/^Actual Native execution is incomplete or changed$/);
refusedCase('current source permission is required immediately before publication',f=>{f.options.verifySource=()=>({current:false})},/^Current durable source permission did not qualify$/);
refusedCase('a symlinked clearance is refused',f=>{const target=join(f.root,'saved.json');fs.renameSync(f.path,target);fs.symlinkSync(target,f.path)},/^Indirect contained controller path$/);
refusedCase('unknown or unclosed Native terminal evidence is refused',f=>{f.write(join(f.attempt,'artifact_review/native/execution/terminal.json'),{returncode:0,normal_original_wait_closed:false},0o600)},/^Actual Native execution is incomplete or changed$/);

// --- recorded Claude stand-in for the Codex reviewer, and the tick's approved runtime copy (#2721) ---
const redispatch=(f,kind)=>f.write(join(f.attempt,kind,'dispatch.json'),f.packet.admissions[kind],0o600);
const reinvoke=(f,kind)=>f.write(join(f.attempt,kind,'native/execution/invocation.json'),f.invocations[kind],0o600);
checkCase('a recorded Claude stand-in for Codex crosses the real reader',f=>assert.deepEqual(f.read().value.request,f.request),'claude');
refusedCase('a Claude stage that is not recorded as the Codex stand-in is refused',f=>{
  for(const kind of ['source_review','artifact_review']){delete f.packet.admissions[kind].usage.stand_in_for;redispatch(f,kind);}f.save();
},/^Original shared-budget Native admission differs$/,'claude');
refusedCase('a Codex admission that carries a stand-in claim is refused',f=>{
  for(const kind of ['source_review','artifact_review']){f.packet.admissions[kind].usage.stand_in_for='codex';redispatch(f,kind);}f.save();
},/^Original shared-budget Native admission differs$/);
for (const [name, edit] of [
  ['a stand-in output schema that names another job is refused', p=>{p.job.enum=['anotherJob'];}],
  ['a stand-in output schema that cannot return the clearing decision is refused', p=>{p.decision.enum=['reject','uncertain'];}]]) {
  refusedCase(name,f=>{
    const argv=f.invocations.source_review.argv,i=argv.indexOf('--json-schema')+1,schema=JSON.parse(argv[i]);
    edit(schema.properties);argv[i]=JSON.stringify(schema);reinvoke(f,'source_review');
  },/^Stand-in output schema names another review$/,'claude');
}
refusedCase('a stand-in run with no output schema is refused',f=>{
  const argv=f.invocations.source_review.argv,i=argv.indexOf('--json-schema');argv.splice(i,2);reinvoke(f,'source_review');
},/^Stand-in output schema names another review$/,'claude');
refusedCase('a Claude usage row under a Codex stage label is refused',f=>{
  for(const kind of ['source_review','artifact_review'])f.packet.content[kind].system='codex';f.save();
},/^Original shared-budget Native admission differs$/,'claude');
refusedCase('mixed review systems are refused',f=>{f.packet.content.artifact_review.system='codex';f.save();
},/^Both clearing stages must use one review system$/,'claude');
refusedCase('any other review system is refused',f=>{
  for(const kind of ['source_review','artifact_review'])f.packet.content[kind].system='owner';f.save();
},/^Genuine clearing Codex stage or recorded Claude stand-in required$/,'claude');
for(const flag of ['--safe-mode','--strict-mcp-config','--no-session-persistence','--disable-slash-commands'])
  refusedCase('a stand-in run without '+flag+' is refused',f=>{
    f.invocations.source_review.argv=f.invocations.source_review.argv.filter(x=>x!==flag);reinvoke(f,'source_review');
  },/^Ambient stand-in capability was not disabled$/,'claude');
refusedCase('a stand-in run with tools enabled is refused',f=>{
  const argv=f.invocations.source_review.argv;argv[argv.indexOf('--tools')+1]='Bash';reinvoke(f,'source_review');
},/^Ambient stand-in capability was not disabled$/,'claude');
refusedCase('a stand-in executable outside the installed version directory is refused',f=>{
  const other=f.write(join(f.home,'claude'),'elsewhere',0o500);f.invocations.source_review.argv[0]=other.path;reinvoke(f,'source_review');
},/^Selected stand-in executable differs$/,'claude');
const standInAt=(f,...parts)=>{const at=join(f.home,'.local','share','claude','versions',...parts);fs.mkdirSync(dirname(at),{recursive:true,mode:0o700});const exe=f.write(at,'synthetic stand-in CLI; never executed',0o500);
  for(const kind of ['source_review','artifact_review']){f.invocations[kind].argv[0]=exe.path;reinvoke(f,kind);}};
const BUNDLE='9.9.9@0123456789ab.cdef0123';
checkCase('a stand-in executable in the app-bundle layout (Claude Code 2.1.351 and later) is accepted',f=>{
  standInAt(f,'bundles',BUNDLE,'claude.app','Contents','MacOS','claude');assert.deepEqual(f.read().value.request,f.request);},'claude');
for(const [label,parts] of [['a wrong file name',['bundles',BUNDLE,'claude.app','Contents','MacOS','claude-helper']],
    ['a wrong bundle folder name',['bundles','9.9.9','claude.app','Contents','MacOS','claude']],
    ['a wrong top folder',['bundle',BUNDLE,'claude.app','Contents','MacOS','claude']],
    ['an extra path part',['bundles',BUNDLE,'claude.app','Contents','MacOS','claude','claude']],
    ['a version file in a subfolder',['other','9.9.8']]])
  refusedCase(`a stand-in executable with ${label} is refused`,f=>standInAt(f,...parts),/^Selected stand-in executable differs$/,'claude');
refusedCase('a stand-in system prompt that is not the admitted framing is refused',f=>{
  const argv=f.invocations.source_review.argv;argv[argv.indexOf('--system-prompt')+1]='Other instructions'+WRAPPER.trimEnd();reinvoke(f,'source_review');
},/^Stand-in input framing differs$/,'claude');
// A second wrapper must refuse even when the admitted prompt hash is rebound to the doctored framing,
// so the refusal can only come from the framing rule and never from the hash.
const reframe=(f,framing)=>{
  const argv=f.invocations.source_review.argv;argv[argv.indexOf('--system-prompt')+1]=framing;reinvoke(f,'source_review');
  const userText=fs.readFileSync(join(f.attempt,'source_review/native/execution/stdin.raw'),'utf8');
  f.packet.admissions.source_review.prompt_sha256=sha(framing+'\n\n'+userText);redispatch(f,'source_review');f.save();
};
refusedCase('a stand-in framing with a second trimmed wrapper is refused even with the admitted hash rebound',f=>{
  reframe(f,'Synthetic fixed privacy instructions'+WRAPPER.trimEnd()+' Hostile text.'+WRAPPER.trimEnd());
},/^Stand-in input framing differs$/,'claude');
refusedCase('a stand-in framing with a second full wrapper is refused even with the admitted hash rebound',f=>{
  reframe(f,'Synthetic fixed privacy instructions'+WRAPPER+'Hostile text.'+WRAPPER.trimEnd());
},/^Stand-in input framing differs$/,'claude');
checkCase('a rebound admitted hash alone does not move the stand-in framing rule',f=>{
  assert.deepEqual(f.read().value.request,f.request);
  reframe(f,'Synthetic fixed privacy instructions'+WRAPPER.trimEnd());assert.deepEqual(f.read().value.request,f.request);
},'claude');
refusedCase('a stand-in transcript with a denied permission or a subagent is refused',f=>{
  const p=join(f.attempt,'source_review/native/execution'),out=JSON.parse(fs.readFileSync(join(p,'stdout.raw'),'utf8'));
  out.subagent_stats.spawned=1;const ref=f.write(join(p,'stdout.raw'),JSON.stringify(out)+'\n',0o600);
  f.write(join(p,'terminal.json'),{pid:12345,returncode:0,normal_original_wait_closed:true,child_wait_closed:true,timed_out:false,error_type:null,
    stdout_sha256:ref.sha256,stderr_sha256:sha('')},0o600);
},/^Stand-in transcript did not produce the reviewed result without tools$/,'claude');
function runtimeCopy(f,dir,body='// synthetic selected publisher'){
  const rel=join('scripts','mac','brain-proposal-pr.mjs'),pinPath=join(f.home,'Hub',rel),copyPath=join(f.home,dir,rel);
  for(const p of [pinPath,copyPath])fs.mkdirSync(dirname(p),{recursive:true,mode:0o700});
  const pin=f.write(pinPath,'// synthetic selected publisher'),copy=f.write(copyPath,body);
  f.profile.publisher_ref=pin;f.profile.source_refs.push(pin);f.packet.profile_ref=f.write(f.profile.profile_path,f.profile);f.save();
  f.options.publisherRef=copy;
}
checkCase('the tick runtime copy of the selected publisher is accepted',f=>{
  runtimeCopy(f,join('Hub.tick-runtimes','a'.repeat(40)));assert.deepEqual(f.read().value.request,f.request);});
for(const [name,dir,body] of [['a copy outside the tick runtime directory','Elsewhere'],['a runtime directory that is not a full commit id',join('Hub.tick-runtimes','abc')],
    ['a runtime copy with other bytes',join('Hub.tick-runtimes','a'.repeat(40)),'// changed publisher']])
  checkCase(name+' is refused',f=>{
    assert.deepEqual(f.read().value.request,f.request,'the unmutated fixture must be accepted first');
    runtimeCopy(f,dir,body);assert.throws(()=>f.read(),e=>{assert.match(String(e.message),/^Current publisher is not selected$/);return true;});});

// The recorded stand-in command line is matched as a whole: nothing may be appended, reordered or re-spelled.
const ARGV_REFUSAL=/^(Ambient stand-in capability was not disabled|Stand-in output schema names another review|Stand-in input framing differs|Selected stand-in executable differs)$/;
for(const [label,extra] of [['--tools Bash',['--tools','Bash']],['--tools=Bash',['--tools=Bash']],['--allowedTools Bash',['--allowedTools','Bash']],
    ['--dangerously-skip-permissions',['--dangerously-skip-permissions']],['--permission-mode bypassPermissions',['--permission-mode','bypassPermissions']],
    ['a second --mcp-config',['--mcp-config','{"mcpServers":{"x":{}}}']],['--settings',['--settings','{"hooks":{}}']],
    ['--setting-sources user,project',['--setting-sources','user,project']],['--append-system-prompt',['--append-system-prompt','X']],
    ['--system-prompt=Evil',['--system-prompt=Evil']],['--json-schema={}',['--json-schema={}']],['--max-turns 50',['--max-turns','50']],
    ['--add-dir /',['--add-dir','/']],['--agents',['--agents','{}']],['--plugin-dir',['--plugin-dir','/tmp']],['--resume',['--resume','abc']],
    ['--model other',['--model','other']],['an extra positional',['extra']]])
  refusedCase('a stand-in run with an appended '+label+' is refused',f=>{
    f.invocations.source_review.argv.push(...extra);reinvoke(f,'source_review');},ARGV_REFUSAL,'claude');
refusedCase('a stand-in run with its flags reordered is refused',f=>{
  const a=f.invocations.source_review.argv,i=a.indexOf('--safe-mode'),j=a.indexOf('--no-chrome');[a[i],a[j]]=[a[j],a[i]];reinvoke(f,'source_review');
},ARGV_REFUSAL,'claude');
refusedCase('a stand-in run with a non-string argument is refused',f=>{
  const a=f.invocations.source_review.argv;a[a.indexOf('--max-turns')+1]=1;reinvoke(f,'source_review');
},ARGV_REFUSAL,'claude');
refusedCase('a stand-in run with a --flag=value spelling of a required flag is refused',f=>{
  const a=f.invocations.source_review.argv,i=a.indexOf('--max-turns');a.splice(i,2,'--max-turns=1');reinvoke(f,'source_review');
},ARGV_REFUSAL,'claude');
// --- the recorded Codex command line is one exact array (#2727 item 1) ---
checkCase('the real-shape Codex command line has exactly 66 elements and is accepted',f=>{
  assert.equal(f.invocations.source_review.argv.length,66);assert.equal(f.invocations.artifact_review.argv.length,66);
  assert.deepEqual(f.read().value.request,f.request);});
const CODEX_ARGV_REFUSAL=/^(Ambient Native capability was not disabled|Selected Native executable differs|Native output files are outside the stage)$/;
const codexEdit=(label,edit)=>refusedCase('a Codex run with '+label+' is refused',f=>{
  for(const kind of ['source_review','artifact_review']){edit(f.invocations[kind].argv);reinvoke(f,kind);}},CODEX_ARGV_REFUSAL);
for(const [label,extra] of [['a second --sandbox danger-full-access',['--sandbox','danger-full-access']],
    ['--dangerously-bypass-approvals-and-sandbox',['--dangerously-bypass-approvals-and-sandbox']],
    ['-c approval_policy="on-request"',['-c','approval_policy="on-request"']],['-c mcp_servers={"x":{}}',['-c','mcp_servers={"x":{}}']],
    ['--enable shell_tool',['--enable','shell_tool']],['--full-auto',['--full-auto']],['-m other',['-m','other']],
    ['--add-dir /',['--add-dir','/']],['an extra positional',['extra']]]) {
  codexEdit('an appended '+label,a=>{a.push(...extra);});
  codexEdit('an inserted '+label+' before the stdin marker',a=>{a.splice(a.length-1,0,...extra);});
  codexEdit('an inserted '+label+' mid-array',a=>{a.splice(20,0,...extra);});
}
codexEdit('a removed --disable shell_tool pair',a=>{a.splice(a.indexOf('shell_tool')-1,2);});
codexEdit('a reordered --disable pair',a=>{const i=a.indexOf('shell_tool'),j=a.indexOf('unified_exec');[a[i],a[j]]=[a[j],a[i]];});
codexEdit('two reordered flags',a=>{[a[2],a[3]]=[a[3],a[2]];});
codexEdit('the --sandbox=read-only spelling',a=>{a.splice(a.indexOf('--sandbox'),2,'--sandbox=read-only');});
codexEdit('a non-string element',a=>{a[a.indexOf('--disable')+1]=1;});
codexEdit('a non-string last element',a=>{a[a.length-1]=null;});
codexEdit('the stdin marker not last',a=>{a.splice(a.length-1,1);a.splice(a.length-2,0,'-');});
codexEdit('the stdin marker missing',a=>{a.pop();});
codexEdit('the sandbox value changed',a=>{a[a.indexOf('--sandbox')+1]='danger-full-access';});
codexEdit('an output schema outside the stage',a=>{a[a.indexOf('--output-schema')+1]='/tmp/elsewhere.json';});
codexEdit('a relative output file',a=>{a[a.indexOf('--output-last-message')+1]='last-message.txt';});
codexEdit('an output file that climbs out of the stage',a=>{a[a.indexOf('--output-last-message')+1]=a[a.indexOf('--output-last-message')+1].replace('/native/execution/','/native/execution/../../../');});
codexEdit('both outputs written to one file',a=>{a[a.indexOf('--output-last-message')+1]=a[a.indexOf('--output-schema')+1];});
for(const [label,find,suffix] of [['read-only value','read-only','-x'],['--json flag','--json','l'],['--ephemeral flag','--ephemeral','=1'],
    ['-c value','notify=[]','x'],['--disable value','shell_tool','2'],['stdin marker','-','x'],['exec subcommand','exec','x']])
  codexEdit('a suffixed '+label,a=>{const i=a.lastIndexOf(find);a[i]+=suffix;});
codexEdit('a second --output-schema',a=>{a.splice(a.length-1,0,'--output-schema',a[a.indexOf('--output-schema')+1]);});
for(const [name,edit] of [['an extra property',s=>{s.properties.extra={enum:['x']};}],['a required list',s=>{s.required=['job'];}],
    ['a changed type',s=>{s.type='array';}],['additionalProperties changed',s=>{s.additionalProperties=true;}],
    ['an extra decision value',s=>{s.properties.decision.enum.push('allow');}],['a loosened property',s=>{s.properties.job={type:'string'};}]])
  refusedCase('a stand-in output schema with '+name+' is refused',f=>{
    const a=f.invocations.source_review.argv,i=a.indexOf('--json-schema')+1,schema=JSON.parse(a[i]);edit(schema);a[i]=JSON.stringify(schema);reinvoke(f,'source_review');
  },/^Stand-in output schema names another review$/,'claude');
checkCase('a runtime copy whose pinned publisher differs from the checked source entry is refused',f=>{
  assert.deepEqual(f.read().value.request,f.request,'the unmutated fixture must be accepted first');
  const rel=join('scripts','mac','brain-proposal-pr.mjs'),pinPath=join(f.home,'Hub',rel),copyPath=join(f.home,join('Hub.tick-runtimes','a'.repeat(40)),rel);
  for(const q of [pinPath,copyPath])fs.mkdirSync(dirname(q),{recursive:true,mode:0o700});
  const real=f.write(pinPath,'// synthetic selected publisheR'),copy=f.write(copyPath,'// synthetic selected publisher');
  f.profile.publisher_ref={...copy,path:pinPath,dev:real.dev,ino:real.ino};f.profile.source_refs.push(real);
  f.packet.profile_ref=f.write(f.profile.profile_path,f.profile);f.save();f.options.publisherRef=copy;
  assert.throws(()=>f.read(),e=>{assert.match(String(e.message),/^Current publisher is not selected$/);return true;});});
checkCase('a controller host recorded before a restart (only st_dev differs) is still accepted',f=>{
  assert.deepEqual(f.read().value.request,f.request,'the unmutated fixture must be accepted first');
  f.profile.host={...f.profile.host,dev:f.profile.host.dev+4};f.packet.profile_ref=f.write(f.profile.profile_path,f.profile);f.save();
  assert.deepEqual(f.read().value.request,f.request);});
checkCase('a controller host whose inode differs, or whose device is not a number, is refused',f=>{
  assert.deepEqual(f.read().value.request,f.request,'the unmutated fixture must be accepted first');
  const original=f.profile.host;
  for(const host of [{...original,ino:original.ino+1},{...original,dev:String(original.dev)},{...original,dev:null},{...original,dev:-1}]){
    f.profile.host=host;f.packet.profile_ref=f.write(f.profile.profile_path,f.profile);f.save();
    assert.throws(()=>f.read(),e=>{assert.match(String(e.message),/^Canonical host identity differs$/);return true;});}});
checkCase('a saved clearance reference recorded before a restart (only st_dev differs) is accepted; a different inode or a malformed device is refused',f=>{
  assert.deepEqual(f.read().value.request,f.request,'the unmutated fixture must be accepted first');
  const path=join(f.attempt,'outcome.json'),outcome=JSON.parse(fs.readFileSync(path,'utf8')),ref=outcome.clearance_ref;
  const put=(clearance_ref)=>{fs.chmodSync(path,0o600);f.write(path,{...outcome,clearance_ref},0o600);};
  put({...ref,dev:ref.dev+4});assert.deepEqual(f.read().value.request,f.request);
  for(const bad of [{...ref,ino:ref.ino+1},{...ref,dev:String(ref.dev)},{...ref,dev:-1},(({dev,...rest})=>rest)(ref)]){
    put(bad);assert.throws(()=>f.read(),e=>{assert.match(String(e.message),/^Private review identity changed$/);return true;});}});
const savedOutcome=(f,change)=>{const p=join(f.attempt,'outcome.json'),o=JSON.parse(fs.readFileSync(p,'utf8'));f.write(p,{...o,clearance_ref:{...o.clearance_ref,...change(o.clearance_ref)}},0o600);};
const savedEvidence=(f,change)=>{const e=f.packet.content.source_review;e.evidence_ref={...e.evidence_ref,...change(e.evidence_ref)};f.save();};
const savedHost=(f,change)=>{const v=f.invocations.source_review;f.write(join(f.attempt,'source_review','native','execution','invocation.json'),{...v,inherited_host:{...v.inherited_host,...change({dev:v.inherited_host.device,ino:v.inherited_host.inode})}},0o600);};
for(const [label,mutate,dev,ino,expected] of [['clearance reference',savedOutcome,'dev','ino',/^Private review identity changed$/],['evidence reference',savedEvidence,'dev','ino',/^Private review identity changed$/],['inherited host',savedHost,'device','inode',/^Actual Native execution is incomplete or changed$/]]){
  checkCase(`a saved ${label} from before a restart (only st_dev differs) is still accepted`,f=>{mutate(f,r=>({[dev]:r.dev+4}));assert.deepEqual(f.read().value.request,f.request);});
  refusedCase(`a saved ${label} with a different inode is refused`,f=>mutate(f,r=>({[dev]:r.dev+4,[ino]:r.ino+1})),expected);
  for(const bad of ['16777230',null,-1])refusedCase(`a saved ${label} whose device is ${JSON.stringify(bad)} is refused`,f=>mutate(f,()=>({[dev]:bad})),expected);
}
const rawHost=(f,inherited_host)=>f.write(join(f.attempt,'source_review','native','execution','invocation.json'),{...f.invocations.source_review,inherited_host},0o600);
refusedCase('a saved inherited host without a device is refused',f=>rawHost(f,{inode:f.invocations.source_review.inherited_host.inode}),/^Actual Native execution is incomplete or changed$/);
refusedCase('a saved inherited host with an extra key is refused',f=>rawHost(f,{...f.invocations.source_review.inherited_host,path:'/x'}),/^Actual Native execution is incomplete or changed$/);
checkCase('the selected publisher read after a restart (only st_dev differs) is still the selected publisher',f=>{
  f.options.publisherRef={...f.options.publisherRef,dev:f.options.publisherRef.dev+4};assert.deepEqual(f.read().value.request,f.request);});
refusedCase('a publisher with a different inode is not the selected publisher',f=>{f.options.publisherRef={...f.options.publisherRef,ino:f.options.publisherRef.ino+1};},/^Current publisher is not selected$/);
for(const bad of ['16777230',null,-1])refusedCase(`a selected publisher whose saved device is ${JSON.stringify(bad)} is refused`,f=>{
  f.profile.publisher_ref={...f.profile.publisher_ref,dev:bad};f.packet.profile_ref=f.write(f.profile.profile_path,f.profile);f.save();},/^Current publisher is not selected$/);
checkCase('a reader failure that names a path is never named in the withheld reason',f=>{
  assert.deepEqual(f.read().value.request,f.request,'the unmutated fixture must be accepted first');
  fs.unlinkSync(join(f.attempt,'outcome.json'));let err;try{f.read();}catch(e){err=e;}
  assert.ok(err&&String(err.message).includes(f.home),'the underlying error carries a path');
  assert.equal(reasonSuffix(err),'');assert.equal(withheldReason(new Refusal('x '+f.home)),WITHHELD_UNNAMED);
  assert.equal(withheldReason(new FixedRefusal('fixed literal')),'fixed literal');
  assert.equal(reasonSuffix(new FixedReason('fixed literal')),': fixed literal');});

const rewriteStandInOutput=(f,edit)=>{
  const p=join(f.attempt,'source_review/native/execution'),out=JSON.parse(fs.readFileSync(join(p,'stdout.raw'),'utf8'));
  edit(out);const ref=f.write(join(p,'stdout.raw'),JSON.stringify(out)+'\n',0o600);
  f.write(join(p,'terminal.json'),{pid:12345,returncode:0,normal_original_wait_closed:true,child_wait_closed:true,timed_out:false,error_type:null,
    stdout_sha256:ref.sha256,stderr_sha256:sha('')},0o600);
};
refusedCase('a stand-in transcript with a permission denial is refused',f=>{rewriteStandInOutput(f,o=>{o.permission_denials=[{tool_name:'Bash'}];});
},/^Stand-in transcript did not produce the reviewed result without tools$/,'claude');
refusedCase('a stand-in transcript whose token usage differs from the recorded response is refused',f=>{rewriteStandInOutput(f,o=>{o.usage.output_tokens=9;});
},/^Stand-in transcript did not produce the reviewed result without tools$/,'claude');
for(const [system,protocol] of [['claude','subscription_exec_no_user_config'],['codex','subscription_print_no_user_config'],['claude','anything'],['codex',undefined]])
  refusedCase('a '+system+' stage recorded under protocol '+String(protocol)+' is refused',f=>{
    f.packet.native_responses.source_review.protocol=protocol;f.save();
  },/^Actual structured Native response differs$/,system);
checkCase('a runtime copy whose uid differs from the pinned publisher is refused',f=>{
  assert.deepEqual(f.read().value.request,f.request,'the unmutated fixture must be accepted first');
  runtimeCopy(f,join('Hub.tick-runtimes','a'.repeat(40)));f.options.publisherRef={...f.options.publisherRef,uid:process.getuid()+1};
  assert.throws(()=>f.read(),e=>{assert.match(String(e.message),/^Current publisher is not selected$/);return true;});});
checkCase('a sibling <checkout>.tick directory is refused',f=>{
  assert.deepEqual(f.read().value.request,f.request,'the unmutated fixture must be accepted first');
  runtimeCopy(f,join('Hub.tick','a'.repeat(40)));assert.throws(()=>f.read(),e=>{assert.match(String(e.message),/^Current publisher is not selected$/);return true;});});

// Strict-value cases for the recorded stand-in claim and the usage record (#2721 hardening).
const ADMISSION_REFUSAL=/^Original shared-budget Native admission differs$/;
for(const [label,value] of [['"Codex" (wrong case)','Codex'],['"claude" (not the stand-in target)','claude'],['the number 1',1],['null',null]])
  refusedCase('a Claude stage whose stand_in_for is '+label+' is refused',f=>{
    for(const kind of ['source_review','artifact_review']){f.packet.admissions[kind].usage.stand_in_for=value;redispatch(f,kind);}f.save();
  },ADMISSION_REFUSAL,'claude');
for(const [label,value] of [['"Codex"','Codex'],['"claude"','claude'],['the number 1',1],['null',null]])
  refusedCase('a Codex stage whose stand_in_for is '+label+' is refused',f=>{
    for(const kind of ['source_review','artifact_review']){f.packet.admissions[kind].usage.stand_in_for=value;redispatch(f,kind);}f.save();
  },ADMISSION_REFUSAL);
// JSON.parse keeps a "__proto__" key as an own data property; it must never stand in for the claim.
const protoSave=(f)=>{
  const text=JSON.stringify(canonical(f.packet)).split('"transport":"subscription_cli"').join('"__proto__":{"stand_in_for":"codex"},"transport":"subscription_cli"')+'\n';
  for(const kind of ['source_review','artifact_review']){
    const one=JSON.stringify(canonical(f.packet.admissions[kind])).replace('"transport":"subscription_cli"','"__proto__":{"stand_in_for":"codex"},"transport":"subscription_cli"')+'\n';
    f.write(join(f.attempt,kind,'dispatch.json'),one,0o600);
  }
  const ref=f.write(f.path,text);
  f.write(join(f.attempt,'outcome.json'),{state:'contained-review-written',job:f.job,request_sha256:digest(f.request),clearance_ref:ref,
    execution_mode:'contained_controller_v1',retry_forbidden:true,public_egress_allowed:false},0o600);
};
refusedCase('a Codex stage carrying a __proto__ key in its usage record is refused',f=>{protoSave(f);},ADMISSION_REFUSAL);
refusedCase('a Claude stage whose stand_in_for is present only as a __proto__ key is refused',f=>{
  for(const kind of ['source_review','artifact_review'])delete f.packet.admissions[kind].usage.stand_in_for;protoSave(f);
},ADMISSION_REFUSAL,'claude');
for(const system of ['codex','claude'])
  refusedCase('a '+system+' stage with credit usage allowed is refused',f=>{
    for(const kind of ['source_review','artifact_review']){f.packet.admissions[kind].usage.credit_usage_allowed=true;redispatch(f,kind);}f.save();
  },ADMISSION_REFUSAL,system);
refusedCase('a Codex content stage backed by a Claude usage row is refused',f=>{
  for(const kind of ['source_review','artifact_review']){f.packet.admissions[kind].usage.provider='claude';redispatch(f,kind);}f.save();
},ADMISSION_REFUSAL);
refusedCase('a Claude content stage backed by a Codex usage row is refused',f=>{
  for(const kind of ['source_review','artifact_review']){f.packet.admissions[kind].usage.provider='codex';delete f.packet.admissions[kind].usage.stand_in_for;redispatch(f,kind);}f.save();
},ADMISSION_REFUSAL,'claude');

// Tick runtime copy: every shape other than <pin checkout>.tick-runtimes/<40 lower-case hex>/<publisher> is refused.
const PUB_REL=join('scripts','mac','brain-proposal-pr.mjs'),HEX40='a'.repeat(40);
const copyRefusal=/^Current publisher is not selected$/;
for(const [name,place] of [
  ['a look-alike runtime root', home=>join(home,'Hub.tick-runtimes-x',HEX40,PUB_REL)],
  ['a prefix-extended checkout name', home=>join(home,'Hub2.tick-runtimes',HEX40,PUB_REL)],
  ['a runtime root beside another directory', home=>join(home,'nested','Hub.tick-runtimes',HEX40,PUB_REL)],
  ['a different relative path', home=>join(home,'Hub.tick-runtimes',HEX40,'scripts','brain-proposal-pr.mjs')],
  ['a nested checkout under the version directory', home=>join(home,'Hub.tick-runtimes',HEX40,'Hub',PUB_REL)],
  ['a nested runtime root', home=>join(home,'Hub.tick-runtimes',HEX40,'Hub.tick-runtimes',HEX40,PUB_REL)],
  ['a 41-character version', home=>join(home,'Hub.tick-runtimes','a'.repeat(41),PUB_REL)],
  ['an upper-case version', home=>join(home,'Hub.tick-runtimes','A'.repeat(40),PUB_REL)],
  ['a non-hex version', home=>join(home,'Hub.tick-runtimes','g'.repeat(40),PUB_REL)]])
  checkCase(name+' is refused',f=>{
    assert.deepEqual(f.read().value.request,f.request,'the unmutated fixture must be accepted first');
    const copyPath=place(f.home),pinPath=join(f.home,'Hub',PUB_REL);
    for(const q of [pinPath,copyPath])fs.mkdirSync(dirname(q),{recursive:true,mode:0o700});
    const pin=f.write(pinPath,'// synthetic selected publisher'),copy=f.write(copyPath,'// synthetic selected publisher');
    f.profile.publisher_ref=pin;f.profile.source_refs.push(pin);f.packet.profile_ref=f.write(f.profile.profile_path,f.profile);f.save();
    f.options.publisherRef=copy;
    assert.throws(()=>f.read(),e=>{assert.match(String(e.message),copyRefusal);return true;});});
// String shapes that resolve to the real copy on disk but are not the exact approved spelling.
for(const [name,spell] of [
  ['a dot-dot version segment',(p,d)=>d+sep+HEX40+sep+'..'+sep+HEX40+sep+PUB_REL],
  ['a doubled separator',(p,d)=>d+sep+HEX40+sep+sep+PUB_REL],
  ['a trailing separator',(p)=>p+sep],
  ['a dot segment',(p,d)=>d+sep+HEX40+sep+'.'+sep+PUB_REL]])
  checkCase(name+' is refused',f=>{
    assert.deepEqual(f.read().value.request,f.request,'the unmutated fixture must be accepted first');
    const dir=join('Hub.tick-runtimes',HEX40);runtimeCopy(f,dir);
    f.options.publisherRef={...f.options.publisherRef,path:spell(f.options.publisherRef.path,join(f.home,'Hub.tick-runtimes'))};
    assert.throws(()=>f.read(),e=>{assert.match(String(e.message),copyRefusal);return true;});});
checkCase('a runtime copy with the same size but different bytes is refused',f=>{
  assert.deepEqual(f.read().value.request,f.request,'the unmutated fixture must be accepted first');
  runtimeCopy(f,join('Hub.tick-runtimes',HEX40),'// synthetic selected publisheR');
  assert.throws(()=>f.read(),e=>{assert.match(String(e.message),copyRefusal);return true;});});
checkCase('a runtime copy with a different file mode is refused',f=>{
  assert.deepEqual(f.read().value.request,f.request,'the unmutated fixture must be accepted first');
  runtimeCopy(f,join('Hub.tick-runtimes',HEX40));
  const copy=f.write(f.options.publisherRef.path,'// synthetic selected publisher',0o500);f.options.publisherRef=copy;
  assert.throws(()=>f.read(),e=>{assert.match(String(e.message),copyRefusal);return true;});});
checkCase('a runtime copy under a symlinked version directory is refused',f=>{
  assert.deepEqual(f.read().value.request,f.request,'the unmutated fixture must be accepted first');
  runtimeCopy(f,join('Hub.tick-runtimes','b'.repeat(40)));
  const real=join(f.home,'Hub.tick-runtimes','b'.repeat(40)),link=join(f.home,'Hub.tick-runtimes',HEX40);
  fs.symlinkSync(real,link);f.options.publisherRef={...f.options.publisherRef,path:join(link,PUB_REL)};
  assert.throws(()=>f.read(),e=>{assert.match(String(e.message),/^(Current publisher is not selected|Selected contained source custody differs|Indirect contained controller path)$/);return true;});});

}

async function selfTest() {
  scrubProcessGitEnv();
  const root = realpathSync(mkdtempSync(join(tmpdir(), "brain-pr-st-")));
  const emptyCfg = join(root, "gitconfig");
  writeFileSync(emptyCfg, "");
  process.env.GIT_CONFIG_GLOBAL = emptyCfg;
  process.env.GIT_CONFIG_NOSYSTEM = "1";
  GIT_EXTRA = ["-c", "commit.gpgsign=false", "-c", "user.name=scratch", "-c", "user.email=scratch@invalid", "-c", "core.hooksPath=/dev/null"];
  let pass = 0, total = 0;
  const check = (name, ok) => { total++; if (ok) pass++; else console.error(`FAIL: ${name}`); };
  const quiet = () => {};
  const refused = async (name, args, needle) => {
    try { await run({ ...args, log: quiet }); check(`${name} (not refused)`, false); }
    catch (e) { check(`${name}: ${e.message.split("\n")[0]}`, e instanceof Refusal && e.message.includes(needle)); }
  };
  try {
    await selfTestContainedReader(check);
    if (isBuiltin("node:sqlite")) {
      const { DatabaseSync } = await import("node:sqlite");
      const busyDb = join(root, "busy.sqlite3");
      const seed = new DatabaseSync(busyDb);
      seed.exec("CREATE TABLE autonomy_jobs (id TEXT, created_at TEXT, updated_at TEXT, cancel_requested INT, worktree TEXT, kind TEXT, status TEXT, repo TEXT); INSERT INTO autonomy_jobs (id, worktree, kind, status, repo) VALUES ('held', 'fixture', 'build', 'review', 'SignalGrid-Review-Hub')");
      seed.close();
      const hold = `
        const { DatabaseSync } = require("node:sqlite");
        const d = new DatabaseSync(process.argv[1]);
        d.exec("BEGIN EXCLUSIVE");
        process.stdin.once("data", () => setTimeout(() => d.close(), 750));
        process.stdout.write("locked");
      `;
      const fixtureCli = existsSync(SYSTEM_SQLITE3) ? SYSTEM_SQLITE3 : "sqlite3";
      const backends = [["Node", null]];
      if (spawnSync(fixtureCli, ["-version"]).status === 0) backends.push(["sqlite3 CLI", fixtureCli]);
      else if (process.platform === "darwin") check("(busy) system sqlite3 is available", false);
      else console.log("(busy) sqlite3 CLI lock controls skipped: no sqlite3 executable on this host");
      for (const [backend, cli] of backends) {
        const reads = [
          ["job", async () => (await readJob(busyDb, "held", cli))?.id === "held"],
          ["review list", async () => {
            const rows = await reviewRows(busyDb, cli);
            return rows.length === 1 && rows[0].id === "held";
          }],
        ];
        for (const [name, read] of reads) {
          const holder = spawn(process.execPath, ["-e", hold, busyDb], {
            stdio: ["pipe", "pipe", "inherit"], timeout: 10000, killSignal: "SIGKILL",
          });
          const gone = new Promise((ok) => holder.once("close", ok));
          try {
            await new Promise((ok, no) => {
              holder.stdout.once("data", ok);
              holder.once("error", no);
              holder.once("exit", () => no(new Error("SQLite fixture exited before acquiring its lock")));
            });
            holder.stdin.end("read");
            check(`(busy) ${backend} ${name} read waits out a brief exclusive lock`, await read().catch(() => false));
          } finally {
            holder.kill();
            await gone;
          }
        }
      }
    }
    // Portable boundary fixture only: it runs a separate synthetic executable,
    // with the real export/argv/config transport. Upstream compatibility has its
    // own actual pinned-binary qualification; this never claims that proof.
    const scannerBin = join(root, "synthetic-scanner"), scannerCfg = join(root, "strict.toml"), scannerIgnore = join(root, "empty.ignore");
    const strictConfig = readFileSync(join(REPO, "scripts/mac/publication-gitleaks.toml"), "utf8");
    if (digest(Buffer.from(strictConfig)) !== CONFIG_SHA) refuse("fixed publication scanner policy source changed");
    writeFileSync(scannerCfg, strictConfig, { mode: 0o400 });
    writeFileSync(scannerIgnore, "", { mode: 0o400 });
    writeFileSync(scannerBin, `#!${process.execPath}\n` + String.raw`
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const a = process.argv.slice(2), expected = ["dir", "--redact=100", "--exit-code=2", "--no-banner", "--no-color", "--ignore-gitleaks-allow", "--config", null, "--gitleaks-ignore-path", null, "--report-format=json", "--report-path", null, null];
const fail = (reason = "fixture contract") => { console.error("SYNTHETIC_SCANNER_REFUSAL: " + reason); process.exit(1); };
if (a.length !== expected.length || expected.some((v,i) => v !== null && a[i] !== v)) fail();
if (crypto.createHash("sha256").update(fs.readFileSync(a[7])).digest("hex") !== "f8f048ee2de89e4e7932294673d66bdea4a2dafe3b6d1f6980a3df27789a9dce" || fs.readFileSync(a[9]).length || fs.realpathSync(a[13]) !== fs.realpathSync(path.join(process.cwd(), "export"))) fail("config, ignore or physical export path");
if (Object.keys(process.env).some(k => !["LANG", "LC_ALL", "TZ"].includes(k) && !(process.platform === "darwin" && k === "__CF_USER_TEXT_ENCODING"))) fail("environment keys: " + Object.keys(process.env).sort().join(","));
let finding = false, seen = [];
function walk(dir, prefix = "") {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir,name), st = fs.lstatSync(p), rel = prefix + name;
    if (st.isSymbolicLink() || /^(?:[.]git|[.]gitleaksignore|[.]gitleaks[.](?:toml|ya?ml|json))$/i.test(name)) fail();
    if (st.isDirectory()) walk(p, rel + "/");
    else {
      if (!st.isFile() || st.nlink !== 1 || (st.mode & 511) !== 256) fail();
      const bytes = fs.readFileSync(p); if (bytes.includes(0)) fail();
      let text; try { text = new TextDecoder("utf-8", {fatal:true}).decode(bytes); } catch { fail(); }
      if (/\bghp_[A-Za-z0-9]{36}\b/.test(text)) finding = true;
      seen.push(rel);
    }
  }
}
walk(a[13]);
const mapping = JSON.parse(fs.readFileSync(path.join(process.cwd(), "mapping.json"), "utf8"));
if (!Array.isArray(mapping) || mapping.length !== seen.length || !mapping.every(m => /^entry-[0-9]{6}\.(?:prose|source)$/.test(m.name) && seen.includes(m.name)) || !["metadata/title.txt", "metadata/body.md", "metadata/commit.txt", "metadata/paths.json"].every(p => mapping.some(m => m.source === p)) || !mapping.some(m => m.source.startsWith("files/") || m.source.startsWith("deleted/"))) fail();
fs.writeFileSync(a[12], JSON.stringify(finding ? [{RuleID:"github-pat", Fingerprint:"synthetic:notes.md:1"}] : []), {flag:"wx",mode:384});
process.exit(finding ? 2 : 0);
`);
    chmodSync(scannerBin, 0o500);
    const scannerFixture = { calls: 0, forceError: false, forceMissing: false, afterInvoke: null,
      configuration: () => ({ binary: { path: scannerBin }, config: { path: scannerCfg }, ignore: { path: scannerIgnore } }),
      invoke: (binary, argv, options) => {
        scannerFixture.calls++;
        if (binary !== scannerBin || argv[7] !== scannerCfg || argv[9] !== scannerIgnore || options.env.GITLEAKS_CONFIG || options.env.GITLEAKS_CONFIG_TOML) return { status: 1 };
        if (scannerFixture.forceError) return { status: 1, stdout: "", stderr: "synthetic scanner error" };
        if (scannerFixture.forceMissing) return { status: null, error: new Error("synthetic missing executable") };
        if (JSON.stringify(Object.keys(options.env).sort()) !== JSON.stringify(["LANG", "LC_ALL", "TZ"])) return { status: 1, stderr: "Synthetic boundary received an unclean caller environment" };
        const result = spawnSync(binary, argv, options);
        if (result.error || (result.status !== 0 && result.status !== 2)) console.error("Synthetic scanner boundary: " + (result.error?.message ?? result.stderr ?? "unknown exit"));
        if (scannerFixture.afterInvoke) scannerFixture.afterInvoke();
        return result;
      },
    };
    SELF_TEST_SCANNER = scannerFixture;
    const trustedGitHome = join(realpathSync(root), "trusted-git-home");
    mkdirSync(trustedGitHome, { mode: 0o700 });
    writeFileSync(join(trustedGitHome, ".gitconfig"), "", { mode: 0o400 });
    scannerFixture.gitHome = trustedGitHome;
    const fixtureTick = readPublicationSource("scripts/mac/lane-tick.sh");
    const dependencyPins = Object.fromEntries(publicationDependencies(fixtureTick.raw).map((name) => [name, readPublicationSource(name).sha256]));
    const makeActivation = (name, forge, change = () => {}) => {
      const home = join(root, name), parent = join(home, ".local", "state", "signalgrid");
      const state = join(parent, "publication-state"), mirror = join(parent, "brain-publication-custody");
      const attempts = join(state, "attempts"), path = join(state, "activation.json");
      for (const dir of [attempts, mirror]) mkdirSync(dir, { recursive: true, mode: 0o700 });
      const stored = (path) => {
        const st = lstatSync(path);
        return { path, dev: st.dev, ino: st.ino };
      };
      const active = { format: "signalgrid-brain-publication-activation/v1", enabled: true,
        activation_id: "fixture", not_before: "2026-11-06T16:40:00Z", publisher_sha256: publisherDigest(), forge,
        tick_sha256: fixtureTick.sha256, dependency_sha256: { ...dependencyPins } };
      const anchor = { format: "signalgrid-brain-publication-custody/v1", state: stored(state),
        mirror: stored(mirror), attempts: stored(attempts) };
      change(active, anchor);
      const raw = Buffer.from(JSON.stringify(active)), sha = digest(raw);
      writeFileSync(path, raw, { mode: 0o600 });
      writeFileSync(join(parent, "brain-publication-custody.json"), JSON.stringify({ activation_sha256: sha, ...anchor }), { mode: 0o600 });
      return { home, path, raw, sha };
    };
    const gitlabActivation = makeActivation("gitlab-activation", "gitlab", (_, anchor) => { anchor.state.dev += 1; });
    const githubActivation = makeActivation("github-activation", "github");
    const badForge = makeActivation("bad-forge", "other");
    const wrongInode = makeActivation("wrong-state-inode", "github", (_, anchor) => { anchor.state.ino += 1; });
    const wrongPublisher = makeActivation("wrong-publisher", "github", (active) => { active.publisher_sha256 = "0".repeat(64); });
    const wrongTick = makeActivation("wrong-tick", "github", (active) => { active.tick_sha256 = "0".repeat(64); });
    const wrongDependency = makeActivation("wrong-dependency", "github", (active) => {
      active.dependency_sha256[Object.keys(dependencyPins)[0]] = "0".repeat(64);
    });
    const linkedActivation = makeActivation("linked-activation", "github");
    rmSync(linkedActivation.path);
    symlinkSync(githubActivation.path, linkedActivation.path);
    const nonFileActivation = makeActivation("non-file-activation", "github");
    rmSync(nonFileActivation.path);
    mkdirSync(nonFileActivation.path, { mode: 0o700 });
    const controlRefused = (sha) => {
      try { publicationActivation(sha, REPO); return false; }
      catch (e) { return e instanceof Refusal && e.message === ACTIVATION_REFUSAL; }
    };
    for (const [name, activation] of [["unknown forge", badForge], ["mismatched state inode", wrongInode],
      ["unapproved publisher bytes", wrongPublisher], ["unapproved tick bytes", wrongTick], ["unapproved dependency bytes", wrongDependency],
      ["symlinked activation", linkedActivation], ["non-regular activation", nonFileActivation]]) {
      scannerFixture.publicationHome = activation.home;
      check(`(activation) ${name} is refused`, controlRefused(activation.sha));
    }
    scannerFixture.publicationHome = gitlabActivation.home;
    const activationSha256 = gitlabActivation.sha;
    check("(activation) valid saved device renumbering still selects GitLab", publicationActivation(activationSha256, REPO).forge === "gitlab");
    check("(activation) absent or wrong caller digest is refused", controlRefused(undefined) && controlRefused(githubActivation.sha));
    const trustedHookBin = join(realpathSync(root), "trusted-hook-bin");
    mkdirSync(trustedHookBin, { mode: 0o700 });
    writeFileSync(join(trustedHookBin, "pnpm"), `#!${process.execPath}\nprocess.exit(0);\n`, { mode: 0o500 });
    scannerFixture.toolPath = trustedHookBin + ":" + TOOL_PATH;
    const privacyRoot = join(realpathSync(root), "privacy-clearances");
    mkdirSync(privacyRoot, { mode: 0o700 });
    scannerFixture.privacyRoot = privacyRoot;
    // Model an installed controller without touching the real account namespace.
    scannerFixture.controllerRoot = join(realpathSync(root), "installed-controller-marker");
    mkdirSync(scannerFixture.controllerRoot, { mode: 0o700 });
    writeFileSync(join(scannerFixture.controllerRoot, "controller.json"), "{}\n", { flag: "wx", mode: 0o400 });
    const grantFixturePrivacy = (id, request, changes = {}, directory = privacyRoot) => {
      if (!request) return; // The pre-fix run must fail assertions, not fixture setup.
      const issued = Date.now();
      const evidenceRef = (kind, decision) => {
        const evidencePath = join(directory, id + "." + kind + ".json");
        const evidence = Buffer.from(JSON.stringify({ format: "signalgrid-publication-privacy-review/v1", job: id,
          review_kind: kind, request_sha256: valueDigest(request), system: "codex", decision,
          reviewed_at: new Date(issued).toISOString(), summary: "Synthetic reviewer fixture only; no real privacy approval." }) + "\n");
        writeFileSync(evidencePath, evidence, { flag: "wx", mode: 0o400 });
        return { path: evidencePath, sha256: digest(evidence), mode: 0o400, uid: process.getuid() };
      };
      writeFileSync(join(directory, id + ".json"), JSON.stringify({
        format: "signalgrid-publication-privacy-clearance/v2", job: id, request,
        source_review: { decision: "public_only", system: "codex", evidence_ref: evidenceRef("source_review", "public_only") },
        artifact_review: { decision: "public_safe", system: "codex", evidence_ref: evidenceRef("artifact_review", "public_safe") },
        issued_at: new Date(issued).toISOString(), expires_at: new Date(issued + MAX_PRIVACY_TTL_MS).toISOString(), ...changes,
      }), { flag: "wx", mode: 0o400 });
    };

    // Cloud HIGH-A: a mode-only, same-account receipt cannot grade its own job.
    // Synthetic reviewer simulation is confined to this unexported self-test.
    scannerFixture.privacyReviewerFixture = true;
    const privacyProbeRoot = join(realpathSync(root), "privacy-guard-probes");
    mkdirSync(privacyProbeRoot, { mode: 0o700 });
    const savedPrivacyRoot = scannerFixture.privacyRoot;
    scannerFixture.privacyRoot = privacyProbeRoot;
    const probeRequest = (id) => ({
      format: "signalgrid-publication-privacy-request/v1", job: id,
      job_sha256: "1".repeat(64), publisher_sha256: "2".repeat(64),
      worker_uid: process.getuid(), head: "3".repeat(40), tree: "4".repeat(40), replay_base: "5".repeat(40),
    });
    const mutateProbe = (id, change) => {
      const path = join(privacyProbeRoot, id + ".json"), value = JSON.parse(readFileSync(path, "utf8"));
      change(value); chmodSync(path, 0o600); writeFileSync(path, JSON.stringify(value)); chmodSync(path, 0o400);
    };
    const probeRefused = (id, needle = null) => {
      try { readPrivacyClearance(id); return false; }
      catch (e) { if (!(e instanceof Refusal)) throw e; return needle === null || e.message.includes(needle); }
    };
    try {
      grantFixturePrivacy("self-written", probeRequest("self-written"), {}, privacyProbeRoot);
      let selectedFixturePath = null;
      try { selectedFixturePath = readPrivacyClearance("self-written").path; } catch { /* reported below */ }
      check("(privacy) an installed controller cannot replace the explicit self-test root",
        selectedFixturePath === join(privacyProbeRoot, "self-written.json"));
      const explicitFixtureRoot = scannerFixture.privacyRoot;
      try {
        delete scannerFixture.privacyRoot;
        check("(privacy) without an explicit fixture root the installed controller remains fail-closed",
          probeRefused("self-written", "contained source/privacy clearance is unavailable"));
      } finally { scannerFixture.privacyRoot = explicitFixtureRoot; }
      scannerFixture.privacyReviewerFixture = false;
      check("(privacy) publisher-account receipt is refused by the actual principal guard", probeRefused("self-written", "independent reviewer"));
      scannerFixture.privacyReviewerFixture = true;
      grantFixturePrivacy("overlong", probeRequest("overlong"), { expires_at: new Date(Date.now() + MAX_PRIVACY_TTL_MS + 3600000).toISOString() }, privacyProbeRoot);
      check("(privacy) a clearance cannot outlive the six-hour review window", probeRefused("overlong"));
      grantFixturePrivacy("shared-evidence", probeRequest("shared-evidence"), {}, privacyProbeRoot);
      mutateProbe("shared-evidence", (value) => { value.artifact_review.evidence_ref = value.source_review.evidence_ref; });
      check("(privacy) source and artifact reviews need distinct evidence files", probeRefused("shared-evidence"));
      grantFixturePrivacy("unreviewed-text", probeRequest("unreviewed-text"), {}, privacyProbeRoot);
      const unreviewed = join(privacyProbeRoot, "self-written-text.txt"), unreviewedBytes = Buffer.from("self-written; nobody reviewed anything\n");
      writeFileSync(unreviewed, unreviewedBytes, { flag: "wx", mode: 0o400 });
      mutateProbe("unreviewed-text", (value) => {
        value.artifact_review.evidence_ref = { path: unreviewed, sha256: digest(unreviewedBytes), uid: process.getuid(), mode: 0o400 };
      });
      check("(privacy) hashed text alone is not a structured artifact review", probeRefused("unreviewed-text"));
      // Import from a separate consumer process: awaiting this module's own
      // import while its top-level self-test is evaluating would deadlock.
      const consumer = spawnSync(process.execPath, ["--input-type=module", "-e",
        `const api = await import(${JSON.stringify(import.meta.url)}); process.stdout.write(typeof api.validatePrivacyClearanceContent);`],
        { encoding: "utf8", env: gitEnv(), timeout: 30000 });
      const publicAPI = { validatePrivacyClearanceContent: typeof validatePrivacyClearanceContent === "function" ? validatePrivacyClearanceContent : undefined };
      check("(privacy interface) the shared content validator is exported", consumer.status === 0 && consumer.stdout === "function");
      if (typeof publicAPI.validatePrivacyClearanceContent === "function") {
        const receipt = JSON.parse(readFileSync(join(privacyProbeRoot, "self-written.json"), "utf8"));
        const evidence = Object.fromEntries(["source_review", "artifact_review"].map((name) =>
          [name, readFileSync(receipt[name].evidence_ref.path)]));
        const now = timestamp(receipt.issued_at) + 1;
        check("(privacy interface) exact structured content passes without authorizing custody", publicAPI.validatePrivacyClearanceContent(receipt, evidence, receipt.request, now) === true);
        const rejects = (value, records = evidence, request = receipt.request, at = now) => {
          try { publicAPI.validatePrivacyClearanceContent(value, records, request, at); return false; }
          catch (e) { if (!(e instanceof Refusal)) throw e; return true; }
        };
        const copy = () => JSON.parse(JSON.stringify(receipt));
        const different = { ...receipt.request, tree: "6".repeat(40) };
        check("(privacy interface) a different prepared request is refused", rejects(receipt, evidence, different));
        check("(privacy interface) expiry is enforced at the supplied clock", rejects(receipt, evidence, receipt.request, timestamp(receipt.expires_at)));
        check("(privacy interface) an invalid clock cannot suppress expiry", rejects(receipt, evidence, receipt.request, NaN));
        const shared = copy(); shared.artifact_review.evidence_ref = shared.source_review.evidence_ref;
        check("(privacy interface) repeated source/artifact evidence is refused", rejects(shared));
        check("(privacy interface) modified evidence bytes are refused", rejects(receipt, { ...evidence, artifact_review: Buffer.from("{}\n") }));
        for (const [label, change] of [
          ["wrong review kind", (r) => { r.review_kind = "source_review"; }],
          ["wrong request digest", (r) => { r.request_sha256 = "0".repeat(64); }],
          ["wrong system", (r) => { r.system = "unknown"; }],
          ["wrong decision", (r) => { r.decision = "public_only"; }],
          ["empty summary", (r) => { r.summary = " "; }],
          ["future review", (r) => { r.reviewed_at = new Date(timestamp(receipt.issued_at) + 1).toISOString(); }],
        ]) {
          const value = copy(), record = JSON.parse(evidence.artifact_review.toString("utf8"));
          change(record); const bytes = Buffer.from(JSON.stringify(record) + "\n");
          value.artifact_review.evidence_ref.sha256 = digest(bytes);
          check("(privacy interface) " + label + " is refused after a matching byte hash", rejects(value, { ...evidence, artifact_review: bytes }));
        }
      }
      // Real Darwin ACLs on disposable synthetic custody. An ACL that grants
      // writesecurity must not survive as a valid privacy-review boundary.
      if (process.platform === "darwin") {
        const aclEnv = { PATH: TOOL_PATH, LANG: "C", LC_ALL: "C" };
        for (const kind of ["directory", "receipt", "source_review", "artifact_review"]) {
          const id = "acl-" + kind;
          grantFixturePrivacy(id, probeRequest(id), {}, privacyProbeRoot);
          const receiptPath = join(privacyProbeRoot, id + ".json");
          const value = JSON.parse(readFileSync(receiptPath, "utf8"));
          const target = kind === "directory" ? privacyProbeRoot : kind === "receipt" ? receiptPath : value[kind].evidence_ref.path;
          const before = spawnSync("/bin/ls", ["-lde", target], { encoding: "utf8", env: aclEnv });
          if (before.status !== 0 || before.stdout.trimEnd().split("\n").length !== 1 || before.stdout.split(/\s+/, 1)[0].includes("+")) throw new Error("Darwin ACL fixture did not start without ACLs");
          const grant = spawnSync("/bin/chmod", ["+a", "user:" + userInfo().username + " allow writesecurity", target], { encoding: "utf8", env: aclEnv });
          if (grant.status !== 0) throw new Error("Darwin writesecurity fixture could not be created");
          try {
            const listed = spawnSync("/bin/ls", ["-lde", target], { encoding: "utf8", env: aclEnv });
            const aclLines = listed.stdout.trimEnd().split("\n"), aclMode = listed.stdout.split(/\s+/, 1)[0];
            const actualACL = listed.status === 0 && listed.stdout.includes("writesecurity") &&
              (aclMode.includes("+") || aclLines.length > 1);
            if (!actualACL) throw new Error("Darwin ACL fixture was not observed: " +
              JSON.stringify({ status: listed.status, mode: aclMode, lines: aclLines.length, writesecurity: listed.stdout.includes("writesecurity") }));
            console.error("ACL_FIXTURE_OBSERVED " + JSON.stringify({ kind, mode: aclMode, lines: aclLines.length, writesecurity: true }));
            check("(privacy/Darwin) " + kind + " writesecurity ACL is refused", probeRefused(id));
          } finally {
            const remove = spawnSync("/bin/chmod", ["-N", target], { encoding: "utf8", env: aclEnv });
            if (remove.status !== 0) throw new Error("Own Darwin ACL fixture was not removed normally");
          }
        }
      } else {
        console.log("SKIP: four real Darwin custody ACL probes require macOS; not verified on this platform.");
      }
    } finally { scannerFixture.privacyRoot = savedPrivacyRoot; scannerFixture.privacyReviewerFixture = true; }

    // Cloud findings: every private representation crosses the production text
    // boundary, and package/Git control files never enter this publishing route.
    const privateForms = [
      "Library/Mobile Documents/iCloud~md~obsidian/fixture.md",
      "$HOME/Library/fixture.md", "${HOME}/Library/fixture.md",
      "/users/fixture/note.md", "/home/fixture/note.md", "C:\\Users\\fixture\\note.md",
      "%2FUsers%2Ffixture%2Fnote.md", "%252fUsers%252ffixture",
      String.raw`\u002fUsers\u002ffixture`, "&#x2f;Users&#x2f;fixture",
      ".obsidian/workspace.json", "---\ntags: [private]\n---\n[[Private note]]",
      "Public prose %% retained vault comment %%", "~/Library/fixture.md",
    ];
    let deeplyEncodedHome = "/Users/fixture/vault/note.md";
    for (let i = 0; i < 5; i++) deeplyEncodedHome = [...Buffer.from(deeplyEncodedHome)].map((b) => "%" + b.toString(16).padStart(2, "0")).join("");
    privateForms.push(deeplyEncodedHome, "&amp;sol;Users&amp;sol;fixture&amp;sol;note.md", "%u002fUsers%u002ffixture%u002fnote.md");
    privateForms.push(String.raw`/Us\u200bers/fixture/note.md`, String.raw`\u002f\uff35sers\u002ffixture`);
    for (let i = 0; i < privateForms.length; i++) {
      let blocked = false;
      try { checkPublicText(Buffer.from(privateForms[i])); }
      catch (e) { blocked = e instanceof Refusal; }
      check(`(security) private content class ${i} refused`, blocked);
    }
    for (const file of [".obsidian/workspace.json", "docs/.trash/note.md", "docs/vault/Daily.md",
      ".pnpmfile.cjs", ".npmrc", "packages/a/package.json", ".gitattributes", ".gitmodules",
      "pnpm-workspace.yaml", "pnpm-lock.yaml", "docs/.npmrc", "packages/a/package.yaml",
      "packages/a/package.yml", "packages/a/package.json5"]) {
      check(`(security) worker control/private path refused: ${file}`, !safePath(file));
    }
    check("(security) ordinary public text remains accepted", checkPublicText(Buffer.from("A public API returns a scalar value.\n")) === "A public API returns a scalar value.\n");
    check("(security) shallow public encoding remains accepted", checkPublicText(Buffer.from("Public spacing%2520and &amp; operators.\n")) === "Public spacing%2520and &amp; operators.\n");
    // Prose vs source (issue #2696). Wiki-link and %% apply to prose and to unknown types; the path,
    // key and .obsidian screens apply to every file. Refusal text names the rule class only.
    {
      const refusalOf = (text, path) => { try { checkPublicText(Buffer.from(text), path); return null; } catch (e) { return e instanceof Refusal ? e.message : "NOT-A-REFUSAL"; } };
      const BASE_MSG = "publication export contains private material or credential-shaped text";
      const passes = (text, path) => refusalOf(text, path) === null;
      const refusesWith = (text, path, rule) => refusalOf(text, path) === `${BASE_MSG} (${rule})`;
      const pem = "-----BEGIN " + "PRIVATE KEY-----", home = "/Users/fixture/note", aws = "AKIA" + "A".repeat(16);
      for (const f of ["a.ts", "src/b.tsx", "c.mjs", "d.cjs", "e.js", "f.jsx", "g.py", "h.sh", "i.swift", "j.kt", "K.TS", "note.test.ts"]) {
        check(`(prose/source) nested array literal passes in source ${f}`, passes("return [[...items]];\nconst m = [[1, 2]];\nconst s = [[\"a\", \"b\"]];\n", f));
      }
      check("(prose/source) %% passes in .sh", passes("printf '%%s\\n' x\n", "scripts/a.sh"));
      check("(prose/source) %% passes in .ts", passes("const f = '100%%';\n", "a.ts"));
      check("(prose/source) %%comment%% passes in .ts", passes("// %%comment%%\n", "a.ts"));
      check("(prose/source) [[Private note]] in a .ts comment passes (stated residual of the narrowing)", passes("// [[Private note]]\n", "a.ts"));
      for (const f of ["a.md", "A.MD", "b.mdx", "c.txt", "x.ts.md", "docs/n.md"]) {
        check(`(prose/source) [[Private note]] refused in prose ${f}`, refusesWith("[[Private note]]", f, "wiki-link markup in prose"));
        check(`(prose/source) %%comment%% refused in prose ${f}`, refusesWith("%%comment%%", f, "private comment markup in prose"));
      }
      for (const [label, path] of [["no extension", "Makefile"], ["unknown extension", "a.unknownext"], ["binary-ish extension", "a.png"], ["json data", "a.json"], ["dotfile", ".ts"], ["trailing dot", "a."], ["no path", undefined], ["non-string path", 42], ["empty path", ""], ["null path", null], ["object path", { toString: () => "a.ts" }], ["trailing space", "a.ts "], ["encoded extension", "a.t%73"]]) {
        check(`(prose/source) unknown type is prose, wiki-link refused: ${label}`, refusesWith("[[Private note]]", path, "wiki-link markup in prose"));
        check(`(prose/source) unknown type is prose, %% refused: ${label}`, refusesWith("%%x%%", path, "private comment markup in prose"));
      }
      check("(prose/source) text with no path argument gets the full pattern", refusesWith("[[Private note]]", undefined, "wiki-link markup in prose"));
      for (const f of ["a.ts", "a.md", "a.sh", undefined]) {
        check(`(prose/source) home path refused in ${f}`, refusesWith(`const p = "${home}";`, f, "private path"));
        check(`(prose/source) private key refused in ${f}`, refusesWith(`${pem}\nabc\n`, f, "credential-shaped text"));
        check(`(prose/source) cloud key id refused in ${f}`, refusesWith(`const k = "${aws}";`, f, "credential-shaped text"));
        check(`(prose/source) .obsidian path refused in ${f}`, refusesWith("see .obsidian/workspace.json", f, "private path"));
        check(`(prose/source) encoded home path refused in ${f}`, refusesWith("%2FUsers%2Ffixture%2Fnote", f, "private path"));
      }
      for (const text of ["// [[Private note|alias]]", "// see [[Note#Heading]]", "// [[Private note | alias]]", "// [[Note # Heading]]"]) {
        check(`(prose/source) note-link with alias or heading refused even in source: ${text}`, refusesWith(text, "a.ts", "note-link markup in source"));
      }
      for (const text of ["if [[ -n \"$a\" ]]; then", "[[a, b], [c]]", "const t: [[number]] = [[1]];", "const m = [[0, 1], [1, 0]]; // 50%"]) {
        check(`(prose/source) ordinary code with [[ passes in source: ${text}`, passes(text, "a.ts"));
      }
      check("(prose/source) known conservative false positive: [[x | y]] with spaces and no code punctuation is refused in source", refusesWith("type T = [[x | y]];", "a.ts", "note-link markup in source"));
      check("(prose/source) a refusal never echoes the matched text or path", ![refusalOf("[[Private note]]", "secret-dir/x.md"), refusalOf(home, "secret-dir/x.ts"), refusalOf(pem, "secret-dir/x.ts")].some((m) => /Private note|secret-dir|fixture|BEGIN/.test(m ?? "")));
      check("(prose/source) refusal keeps the old message as its prefix", (refusalOf("[[Private note]]", "a.md") ?? "").startsWith(BASE_MSG));
      check("(prose/source) isSourcePath: last extension must be source and no inner extension may be prose", isSourcePath("note.ts") && isSourcePath("a.test.ts") && isSourcePath("a.b.c.py") && !isSourcePath("note.md.ts") && !isSourcePath("docs/notes.md.ts") && !isSourcePath("x.txt.py") && !isSourcePath("x.MDX.sh") && !isSourcePath("x.mdx.y.ts") && !isSourcePath("x.ts.md") && !isSourcePath("a") && !isSourcePath(".ts") && !isSourcePath(undefined));
      // The committed-export path screens each file by its own path; title, body, commit and path list get the full pattern.
      const ce = join(root, "ce-repo");
      scratchGitOk(root, ["init", "-q", "-b", BASE, ce]);
      mkdirSync(join(ce, "src"), { recursive: true });
      mkdirSync(join(ce, "docs"), { recursive: true });
      writeFileSync(join(ce, "docs/seed.md"), "seed\n");
      scratchGitOk(ce, ["add", "-A"]); scratchGitOk(ce, ["commit", "-q", "-m", "seed"]);
      const ceBase = scratchGitOk(ce, ["rev-parse", "HEAD"]).trim();
      const exportOf = (name, content, title = "Synthetic public title", body = "Synthetic body") => {
        mkdirSync(dirname(join(ce, name)), { recursive: true });
        writeFileSync(join(ce, name), content);
        scratchGitOk(ce, ["add", "-A"]); scratchGitOk(ce, ["commit", "-q", "-m", "change"]);
        try { return { ok: committedExport(ce, ceBase, [name], title, body) }; }
        catch (e) { return { refusal: e instanceof Refusal ? e.message : "NOT-A-REFUSAL" }; }
        finally { scratchGitOk(ce, ["reset", "-q", "--hard", ceBase]); }
      };
      check("(prose/source) committed export: nested array in a .ts file is accepted", !!exportOf("src/nested.ts", "export const f = (items: number[]) => { return [[...items]]; };\nexport const m = [[1, 2]];\n").ok);
      check("(prose/source) committed export: [[Private note]] in a .md file is refused", exportOf("docs/n.md", "[[Private note]]\n").refusal === `${BASE_MSG} (wiki-link markup in prose)`);
      check("(prose/source) committed export: home path in a .ts file is refused", exportOf("src/p.ts", `const p = "${home}";\n`).refusal === `${BASE_MSG} (private path)`);
      check("(prose/source) committed export: private key in a .ts file is refused", exportOf("src/k.ts", `// ${pem}\n`).refusal === `${BASE_MSG} (credential-shaped text)`);
      check("(prose/source) committed export: [[Private note]] in the PR title is refused", exportOf("src/t.ts", "export {};\n", "[[Private note]]").refusal === `${BASE_MSG} (wiki-link markup in prose)`);
      check("(prose/source) committed export: [[Private note]] in the PR body is refused", exportOf("src/b.ts", "export {};\n", "Synthetic public title", "see [[Private note]]").refusal === `${BASE_MSG} (wiki-link markup in prose)`);
      check("(prose/source) committed export: %% in the PR body is refused", exportOf("src/c.ts", "export {};\n", "Synthetic public title", "a %%x%% b").refusal === `${BASE_MSG} (private comment markup in prose)`);
      check("(prose/source) committed export: file with no extension is screened as prose", exportOf("docs/NOTES", "[[Private note]]\n").refusal === `${BASE_MSG} (wiki-link markup in prose)`);
      // Scanner entry names carry the kind, never the real path (issue #2696). The toml skips wiki-link and %% only for .source.
      {
        const kinds = (name, content) => Object.fromEntries((exportOf(name, content).ok?.exports ?? []).map((e) => [e.source, e.name]));
        const k = kinds("src/kind.ts", "export const m = [[1, 2]];\n"), q = kinds("docs/kind.md", "plain\n"), u = kinds("docs/NOTES", "plain\n");
        check("(scanner-kind) a known source file is written as an opaque .source entry", /^entry-[0-9]{6}\.source$/.test(k["files/src/kind.ts"] ?? ""));
        check("(scanner-kind) a prose file is written as an opaque .prose entry", /^entry-[0-9]{6}\.prose$/.test(q["files/docs/kind.md"] ?? ""));
        check("(scanner-kind) a file of unknown type is written as .prose", /^entry-[0-9]{6}\.prose$/.test(u["files/docs/NOTES"] ?? ""));
        check("(scanner-kind) title, body, commit and path list are written as .prose", ["metadata/title.txt", "metadata/body.md", "metadata/commit.txt", "metadata/paths.json"].every((m) => /^entry-[0-9]{6}\.prose$/.test(k[m] ?? "")));
        check("(scanner-kind) entry names reveal nothing about the real path", Object.values(k).every((n) => { const stem = n.replace(/\.(?:source|prose)$/, ""); return !/kind|src|docs/.test(stem) && !/ts$/.test(stem) && !/\.(?:ts|md)$/.test(n); }));
        const del = (() => { try { mkdirSync(join(ce, "src"), { recursive: true }); writeFileSync(join(ce, "src/gone.ts"), "[[1]]\n"); scratchGitOk(ce, ["add", "-A"]); scratchGitOk(ce, ["commit", "-q", "-m", "x"]); const b2 = scratchGitOk(ce, ["rev-parse", "HEAD"]).trim(); scratchGitOk(ce, ["rm", "-q", "src/gone.ts"]); scratchGitOk(ce, ["commit", "-q", "-m", "del"]); return committedExport(ce, b2, ["src/gone.ts"], "t", "b").exports; } catch { return []; } finally { scratchGitOk(ce, ["reset", "-q", "--hard", ceBase]); } })();
        check("(scanner-kind) a deleted path record is written as .prose, even for a source path", del.length > 0 && del.filter((e) => e.source.startsWith("deleted/")).every((e) => e.name.endsWith(".prose")));
        check("(scanner-kind) every qualification case names its kind and the required shapes exist", ["prose-entry-wikilink", "prose-entry-comment", "unsuffixed-entry-wikilink", "source-entry-nested-array", "source-entry-comment-signature", "source-entry-obsidian", "source-entry-home-path", "source-entry-cloud-key", "source-entry-private-key"].every((n) => PRIVATE_SCANNER_CASES[n]) && PRIVATE_SCANNER_CASES["source-entry-nested-array"].file.endsWith(".source") && PRIVATE_SCANNER_CASES["unsuffixed-entry-wikilink"].file === "entry-000001");
        check("(scanner-kind) the fixed toml carries the source note-link rule and the vault-markup regex verbatim", (() => {
          const t = readFileSync(join(REPO, "scripts/mac/publication-gitleaks.toml"), "utf8");
          const block = (id) => t.split("[[rules]]").find((b) => b.includes(`id = "${id}"\n`)) ?? "";
          return block("publication-source-note-link").includes(`regex = '''${SOURCE_NOTE_LINK.source}'''`) &&
            block("publication-source-note-link").includes(`path = '''(?:^|[/\\\\])entry-[0-9]{6}\\.source$'''`) &&
            block("publication-vault-markup").includes(`regex = '''(?i)(?:${PRIVATE_WIKILINK.source}|${PRIVATE_VAULT_COMMENT.source})'''`);
        })());
        check("(scanner-kind) the fixed toml exempts only an exact .source entry name and keeps .obsidian for all", (() => { const t = readFileSync(join(REPO, "scripts/mac/publication-gitleaks.toml"), "utf8"); const allow = [...t.matchAll(/^paths = \[(.*)\]$/gm)].map((m) => m[1]); return allow.length === 1 && allow[0].includes("entry-[0-9]{6}\\.source$") && !allow[0].includes("prose") && /id = "publication-vault-path"\ndescription = "[^"]*"\nregex = '''\(\?i\)\\\.obsidian/.test(t); })());
      }
    }
    const origin = join(root, "origin.git"), repo = join(root, "repo"), seed = join(root, "seed");
    scratchGitOk(root, ["init", "-q", "--bare", origin]);
    scratchGitOk(origin, ["config", "receive.advertisePushOptions", "true"]); // GitLab accepts push options; so does the fixture.
    scratchGitOk(root, ["init", "-q", "-b", BASE, seed]);
    mkdirSync(join(seed, "docs"));
    writeFileSync(join(seed, "docs/x.md"), "one\ntwo\nthree\n");
    writeFileSync(join(seed, "AGENTS.md"), "agents\n");
    scratchGitOk(seed, ["add", "."]);
    scratchGitOk(seed, ["commit", "-q", "-m", "base"]);
    scratchGitOk(seed, ["push", "-q", origin, BASE]);
    scratchGitOk(root, ["clone", "-q", "-b", BASE, origin, repo]);
    // A brain worktree: a clone of origin with an uncommitted edit.
    const brain = (name, edit) => {
      const w = join(root, name);
      scratchGitOk(root, ["clone", "-q", "-b", BASE, origin, w]);
      edit(w);
      return w;
    };

    // LOW-C: the diff must use a private Git directory, never worker config
    // installed after the earlier configuration check.
    const configRace = brain("late-worker-filter", () => {});
    writeFileSync(join(configRace, ".gitattributes"), "docs/*.md filter=late\n");
    scratchGitOk(configRace, ["add", ".gitattributes"]);
    scratchGitOk(configRace, ["commit", "-q", "-m", "synthetic attribute fixture"]);
    const configRaceHead = scratchGitOk(configRace, ["rev-parse", "HEAD"]).trim();
    const configMarkerPath = join(root, "late-filter-ran"), filterProgram = join(root, "late-filter.cjs");
    writeFileSync(filterProgram, 'const fs=require("node:fs");fs.writeFileSync(' + JSON.stringify(configMarkerPath) + ',"ran");process.stdout.write(fs.readFileSync(0));\n', { flag: "wx", mode: 0o400 });
    const safeGit = join(root, "isolated-worker-git");
    scratchGitOk(root, ["init", "-q", "--bare", safeGit]);
    scratchGitOk(root, ["--git-dir", safeGit, "config", "core.bare", "false"]);
    writeFileSync(join(safeGit, "HEAD"), configRaceHead + "\n");
    writeFileSync(join(safeGit, "objects/info/alternates"), realpathSync(join(configRace, ".git/objects")) + "\n");
    scratchGitOk(root, ["--git-dir", safeGit, "--work-tree", configRace, "read-tree", "HEAD"]);
    rejectExecutableLocalConfig(configRace); // The initial inspection is clean.
    const commandQuote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
    scratchGitOk(configRace, ["config", "filter.late.clean", commandQuote(process.execPath) + " " + commandQuote(filterProgram)]);
    writeFileSync(join(configRace, "docs/x.md"), "one\nISOLATED CONFIG\nthree\n");
    const isolatedPatch = sourceGitBytes(configRace, ["diff", "--binary", "--no-ext-diff", "--no-textconv", "HEAD"], {}, safeGit).toString("utf8");
    check("(security) late worker Git filters cannot execute during an isolated patch read", !existsSync(configMarkerPath) && isolatedPatch.includes("ISOLATED CONFIG"));

    const wDocs = brain("w-docs", (w) => { writeFileSync(join(w, "docs/x.md"), "one\nTWO\nthree\n"); writeFileSync(join(w, "docs/new.md"), "new\n"); });
    const wAgents = brain("w-agents", (w) => writeFileSync(join(w, "AGENTS.md"), "changed\n"));
    const wGate = brain("w-gate", (w) => { mkdirSync(join(w, "scripts"), { recursive: true }); writeFileSync(join(w, "scripts/check-x.mjs"), "gate\n"); });
    const wSecret = brain("w-secret", (w) => writeFileSync(join(w, "docs/notes.md"), "synthetic access key " + ["AKIA", "IOSFODNN7EXAMPLE"].join("") + "\n"));
    const wPrivate = brain("w-private", (w) => writeFileSync(join(w, "docs/notes.md"), "private input /Users/fixture/private-vault/note.md\n"));
    const syntheticGithub = ["ghp", ["9X4vM2kQ7sD5fJ8wR1", "bY6nA3eL0tC9pH4uZ2"].join("")].join("_");
    const wMixed = brain("w-mixed", (w) => writeFileSync(join(w, "docs/notes.md"), `sgk_demo_safe synthetic credential ${syntheticGithub}\n`));
    const wSvg = brain("w-svg", (w) => writeFileSync(join(w, "docs/drawing.svg"), `<svg xmlns="http://www.w3.org/2000/svg"><!-- synthetic ${syntheticGithub} --></svg>\n`));
    const wHistory = brain("w-history", (w) => writeFileSync(join(w, "docs/history.md"), "Public final history fixture.\n"));
    const wHeader = brain("w-header", (w) => writeFileSync(join(w, "docs/header.md"), "Public header fixture.\n"));
    const wEmpty = brain("w-empty", () => {});
    const wConflict = brain("w-conflict", (w) => writeFileSync(join(w, "docs/x.md"), "one\nBRAIN\nthree\n"));
    const wConfig = brain("w-package-control", (w) => writeFileSync(join(w, ".pnpmfile.cjs"),
      'require("node:fs").writeFileSync(process.env.SYNTHETIC_CONFIG_MARKER,"executed");\n'));
    const wUnreviewed = brain("w-unreviewed", (w) => writeFileSync(join(w, "docs/notes.md"), "Synthetic unreviewed narrative, with no credential or private path.\n"));
    const wPrivateSource = brain("w-private-source", (w) => writeFileSync(join(w, "docs/notes.md"), "Synthetic private-source narrative, with no credential or private path.\n"));
    const wStalePrivacy = brain("w-stale-privacy", (w) => writeFileSync(join(w, "docs/notes.md"), "Public fixture before review.\n"));

    for (const key of ["core.fsmonitor", "diff.probe.textconv", "filter.probe.clean"]) {
      const marker = join(root, "config-marker-" + key.replaceAll(".", "-"));
      const executable = marker + ".cjs";
      writeFileSync(executable, `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(marker)}, "executed");\n`);
      chmodSync(executable, 0o500);
      const dirty = brain("w-config-" + key, (w) => {
        writeFileSync(join(w, "docs/x.md"), "changed public content\n");
        writeFileSync(join(w, ".gitattributes"), "docs/x.md diff=probe filter=probe\n");
        scratchGitOk(w, ["config", "--local", key, executable]);
      });
      let blocked = false;
      try { worktreePatch(dirty); } catch (e) { blocked = e instanceof Refusal; }
      check(`(security) ${key} refused before worker executable runs`, blocked && !existsSync(marker));
    }

    // A missing promisor object must never turn a worker read into a fetch.
    const fetchMarker = join(root, "lazy-fetch-marker"), uploadPack = join(root, "worker-upload-pack.cjs");
    writeFileSync(uploadPack, `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(fetchMarker)}, "executed"); process.exit(1);\n`, { mode: 0o500 });
    const wPromisor = brain("w-promisor", (w) => writeFileSync(join(w, "docs/x.md"), "public worker edit\n"));
    const missingTree = scratchGitOk(wPromisor, ["rev-parse", "HEAD^{tree}"]);
    scratchGitOk(wPromisor, ["config", "remote.origin.url", "file://" + origin]);
    scratchGitOk(wPromisor, ["config", "remote.origin.promisor", "true"]);
    scratchGitOk(wPromisor, ["config", "remote.origin.uploadpack", uploadPack]);
    rmSync(join(wPromisor, ".git", "objects", missingTree.slice(0, 2), missingTree.slice(2)));
    let promisorRefused = false;
    try { worktreePatch(wPromisor); } catch (e) { promisorRefused = e instanceof Refusal; }
    check("(security) worker promisor configuration refuses before upload-pack executes", promisorRefused && !existsSync(fetchMarker));

    // Per-worktree configuration (extensions.worktreeConfig). A --local listing cannot see a worktree's own
    // config.worktree, so the worker's PHYSICAL file is validated: absent passes, the one inert application key
    // passes, everything else refuses. Real linked worktrees, real Git; nothing here relies on a command-line
    // extension override, which Git ignores (it reads the extension from the repository's own config).
    // New files in this repository's own application source. The first unattended build that reached
    // the publisher (2026-11-13) added a test beside the file it fixed, under the mobile app's src,
    // and was refused: the new-file allowlist named only generic top-level folders. Application
    // source is allowed; the record folders that also live under artifacts/ stay refused.
    const nfBase = brain("newfile-base", () => {});
    let nfCount = 0;
    const nfOutcome = (file) => {
      const w = join(root, "newfile-worker-" + (++nfCount));
      scratchGitOk(nfBase, ["worktree", "add", "-q", "--detach", w, "HEAD"]);
      mkdirSync(dirname(join(w, file)), { recursive: true });
      writeFileSync(join(w, file), "NEW FILE BODY\n");
      try { const { patch, files } = worktreePatch(w); return { ok: patch.includes("NEW FILE BODY") && JSON.stringify(files) === JSON.stringify([file]) }; }
      catch (e) { if (!(e instanceof Refusal)) throw e; return { refused: e.message }; }
    };
    for (const file of ["artifacts/signalgrid-mobile-pwa/src/lib/format.test.ts", "artifacts/signalgrid-app/src/lib/new-helper.ts", "artifacts/signalgrid-desktop/src/new-view.tsx", "docs/new-note.md"])
      check("(new files) a new file in application source or docs is exported: " + file, nfOutcome(file).ok === true);
    for (const file of ["artifacts/sim-results/new.json", "artifacts/raised-hands/new.json", "artifacts/live-evidence/new.json", "artifacts/agent-heartbeats/new.json",
      "artifacts/signalgrid-mobile-pwa/new-root-file.ts", "artifacts/signalgrid-mobile-pwa/scripts/new.mjs", "artifacts/signalgrid-mobile-pwa-other/src/new.ts",
      "artifacts/unknown-app/src/new.ts", "artifactsx/signalgrid-app/src/new.ts", "native/new.swift", "new-root-file.md"])
      check("(new files) a new file outside application source is still refused: " + file, typeof nfOutcome(file).refused === "string");

    const wtcBase = brain("wtc-base", () => {});
    scratchGitOk(wtcBase, ["config", "extensions.worktreeConfig", "true"]);
    const wtcMarker = join(root, "wtc-program-ran"), wtcProgram = join(root, "wtc-program.cjs");
    writeFileSync(wtcProgram, '#!' + process.execPath + '\nrequire("node:fs").writeFileSync(' + JSON.stringify(wtcMarker) + ',"ran");process.stdout.write(require("node:fs").readFileSync(0));\n', { flag: "wx", mode: 0o500 });
    const wtcIncluded = join(root, "wtc-included.config");
    writeFileSync(wtcIncluded, "[core]\n\tfsmonitor = " + wtcProgram + "\n", { flag: "wx", mode: 0o400 });
    const WTC_INERT = "[codex]\n\tlocalEnvironmentConfigPath = __none__\n";
    let wtcCount = 0;
    const wtcLinked = (base, configure) => {
      const w = join(root, "wtc-worker-" + (++wtcCount));
      scratchGitOk(base, ["worktree", "add", "-q", "--detach", w, "HEAD"]);
      writeFileSync(join(w, "docs/x.md"), "one\nPER WORKTREE\nthree\n");
      const admin = scratchGitOk(w, ["rev-parse", "--absolute-git-dir"]).trim();
      configure(join(admin, "config.worktree"), admin, w);
      return w;
    };
    const wtcOutcome = (w) => {
      rmSync(wtcMarker, { force: true });
      try { const { patch, files } = worktreePatch(w); return { patch, files, ran: existsSync(wtcMarker) }; }
      catch (e) { if (!(e instanceof Refusal)) throw e; return { refused: e.message, ran: existsSync(wtcMarker) }; }
    };
    const wtcExported = (o) => !o.refused && !o.ran && o.patch.includes("PER WORKTREE") && JSON.stringify(o.files) === '["docs/x.md"]';

    // Accepted: no per-worktree file at all, and the one inert application key.
    check("(worktree config) extension enabled and no per-worktree file exports the ordinary patch",
      wtcExported(wtcOutcome(wtcLinked(wtcBase, () => {}))));
    let wtcInertFile = null, wtcInertAdmin = null;
    const wtcInert = wtcLinked(wtcBase, (file, admin) => { wtcInertFile = file; wtcInertAdmin = admin; writeFileSync(file, WTC_INERT, { flag: "wx", mode: 0o600 }); });
    const wtcBefore = { config: readFileSync(wtcInertFile), index: readFileSync(join(wtcInertAdmin, "index")), status: scratchGitOk(wtcInert, ["status", "--porcelain"]) };
    check("(worktree config) the one inert application key exports the ordinary patch", wtcExported(wtcOutcome(wtcInert)));
    check("(worktree config) export leaves the per-worktree file, the worker index and its status byte-identical",
      readFileSync(wtcInertFile).equals(wtcBefore.config) && readFileSync(join(wtcInertAdmin, "index")).equals(wtcBefore.index) &&
      scratchGitOk(wtcInert, ["status", "--porcelain"]) === wtcBefore.status);
    const wtcInertAgain = wtcOutcome(wtcInert);
    check("(worktree config) the inert key never enters the exported patch and a second export is identical",
      wtcExported(wtcInertAgain) && !wtcInertAgain.patch.includes("localEnvironmentConfigPath") && wtcInertAgain.patch === wtcOutcome(wtcInert).patch);

    // Refused: every other key, value, duplicate or indirection in the physical per-worktree file. No program runs.
    const wtcRefusedCases = {
      "include.path": "[include]\n\tpath = " + wtcIncluded + "\n",
      "includeIf": '[includeIf "gitdir:/"]\n\tpath = ' + wtcIncluded + "\n",
      "clean filter": '[filter "late"]\n\tclean = ' + wtcProgram + "\n",
      "smudge filter": '[filter "late"]\n\tsmudge = ' + wtcProgram + "\n",
      "text conversion": '[diff "late"]\n\ttextconv = ' + wtcProgram + "\n",
      "external diff": '[diff "late"]\n\tcommand = ' + wtcProgram + "\n",
      "fsmonitor": "[core]\n\tfsmonitor = " + wtcProgram + "\n",
      "ssh command": "[core]\n\tsshCommand = " + wtcProgram + "\n",
      "hooks path": "[core]\n\thooksPath = " + root + "\n",
      "attributes file": "[core]\n\tattributesFile = " + wtcIncluded + "\n",
      "core.worktree": "[core]\n\tworktree = " + root + "\n",
      "core.bare": "[core]\n\tbare = true\n",
      "sparse checkout": "[core]\n\tsparseCheckout = true\n",
      "repository format": "[core]\n\trepositoryformatversion = 1\n",
      "partial clone extension": "[extensions]\n\tpartialClone = origin\n",
      "credential helper": "[credential]\n\thelper = " + wtcProgram + "\n",
      "alias": "[alias]\n\tx = !" + wtcProgram + "\n",
      "unknown ordinary key": "[user]\n\tname = Synthetic Worker\n",
      "other application key": "[codex]\n\tother = 1\n",
      "inert key plus another key": WTC_INERT + "[user]\n\tname = Synthetic Worker\n",
      "inert key with another value": "[codex]\n\tlocalEnvironmentConfigPath = /etc/passwd\n",
      "inert key with an empty value": "[codex]\n\tlocalEnvironmentConfigPath =\n",
      "inert key twice": WTC_INERT + WTC_INERT,
      "inert key twice with a late override": WTC_INERT + "[codex]\n\tlocalEnvironmentConfigPath = /etc/passwd\n",
      "unparseable file": "[codex\n\tlocalEnvironmentConfigPath = __none__\n",
      "empty file": "",
    };
    for (const [label, content] of Object.entries(wtcRefusedCases)) {
      const o = wtcOutcome(wtcLinked(wtcBase, (file) => writeFileSync(file, content, { flag: "wx", mode: 0o600 })));
      check("(worktree config) per-worktree " + label + " is refused and nothing executes", typeof o.refused === "string" && !o.ran);
    }
    const wtcShape = {
      "symbolic link to an inert file": (file) => { const real = join(root, "wtc-inert-target"); writeFileSync(real, WTC_INERT, { mode: 0o600 }); symlinkSync(real, file); },
      "directory": (file) => mkdirSync(file, { mode: 0o700 }),
      "unreadable file": (file) => { writeFileSync(file, WTC_INERT, { flag: "wx", mode: 0o600 }); chmodSync(file, 0o000); },
      "group-writable file": (file) => { writeFileSync(file, WTC_INERT, { flag: "wx", mode: 0o600 }); chmodSync(file, 0o660); },
      "second hard link": (file) => { writeFileSync(file, WTC_INERT, { flag: "wx", mode: 0o600 }); linkSync(file, join(root, "wtc-second-link-" + wtcCount)); },
    };
    for (const [label, shape] of Object.entries(wtcShape)) {
      const o = wtcOutcome(wtcLinked(wtcBase, shape));
      check("(worktree config) per-worktree " + label + " is refused and nothing executes", typeof o.refused === "string" && !o.ran);
    }

    // Common executable configuration stays refused, with or without an inert per-worktree file.
    const wtcCommon = brain("wtc-common", () => {});
    scratchGitOk(wtcCommon, ["config", "extensions.worktreeConfig", "true"]);
    scratchGitOk(wtcCommon, ["config", "filter.late.clean", wtcProgram]);
    const wtcCommonOutcome = wtcOutcome(wtcLinked(wtcCommon, (file) => writeFileSync(file, WTC_INERT, { flag: "wx", mode: 0o600 })));
    check("(worktree config) dangerous COMMON configuration is still refused beside an inert per-worktree file", typeof wtcCommonOutcome.refused === "string" && !wtcCommonOutcome.ran);
    const wtcPartial = brain("wtc-partial", () => {});
    scratchGitOk(wtcPartial, ["config", "extensions.worktreeConfig", "true"]);
    scratchGitOk(wtcPartial, ["config", "extensions.partialClone", "origin"]);
    check("(worktree config) the partial-clone extension in COMMON configuration is still refused",
      typeof wtcOutcome(wtcLinked(wtcPartial, () => {})).refused === "string");

    // The main worktree of an extension-enabled repository: same rule on its own physical file.
    let wtcMainThrew = false;
    try { rejectExecutableLocalConfig(wtcBase); } catch (e) { if (!(e instanceof Refusal)) throw e; wtcMainThrew = true; }
    check("(worktree config) an extension-enabled main worktree with no per-worktree file passes the configuration check", !wtcMainThrew);
    const wtcMain = brain("wtc-main", () => {});
    scratchGitOk(wtcMain, ["config", "extensions.worktreeConfig", "true"]);
    writeFileSync(join(wtcMain, ".git", "config.worktree"), "[core]\n\tfsmonitor = " + wtcProgram + "\n", { flag: "wx", mode: 0o600 });
    let wtcMainRefused = false;
    try { rejectExecutableLocalConfig(wtcMain); } catch (e) { if (!(e instanceof Refusal)) throw e; wtcMainRefused = true; }
    check("(worktree config) a dangerous per-worktree file on the main worktree is refused", wtcMainRefused);

    // Counter-control: Git itself ignores a command-line extension override, so the publisher must not rely on one.
    const wtcProbe = wtcLinked(wtcBase, (file) => writeFileSync(file, "[synthetic]\n\tprobe = from-worktree\n", { flag: "wx", mode: 0o600 }));
    check("(worktree config) Git still reads a per-worktree file when the extension is overridden on the command line",
      scratchGitOk(wtcProbe, ["-c", "extensions.worktreeConfig=false", "config", "--get", "synthetic.probe"]).trim() === "from-worktree");
    rmSync(wtcMarker, { force: true });
    rmSync(fetchMarker, { force: true });
    const priorLazy = process.env.GIT_NO_LAZY_FETCH;
    process.env.GIT_NO_LAZY_FETCH = "0";
    let missingRefused = false;
    try { sourceGitBytes(wPromisor, ["read-tree", "HEAD"]); } catch (e) { missingRefused = e instanceof Refusal; }
    finally { if (priorLazy === undefined) delete process.env.GIT_NO_LAZY_FETCH; else process.env.GIT_NO_LAZY_FETCH = priorLazy; }
    check("(security) missing worker objects refuse without lazy fetch despite caller opt-in", missingRefused && !existsSync(fetchMarker));

    // Canonical Git calls may read the controlled local origin, never a
    // caller-selected global upload-pack. No network is available in this test.
    const globalMarker = join(root, "global-upload-pack-marker"), globalPack = join(root, "global-upload-pack.cjs"), poisonedConfig = join(root, "poisoned.gitconfig");
    writeFileSync(globalPack, `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(globalMarker)}, "executed"); process.exit(1);\n`, { mode: 0o500 });
    writeFileSync(poisonedConfig, `[remote "origin"]\n  uploadpack = ${JSON.stringify(globalPack)}\n`);
    const savedGlobal = process.env.GIT_CONFIG_GLOBAL, savedHome = process.env.HOME;
    let globalRead;
    try { process.env.GIT_CONFIG_GLOBAL = poisonedConfig; process.env.HOME = root; globalRead = git(repo, ["ls-remote", "origin"]); }
    finally {
      if (savedGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = savedGlobal;
      if (savedHome === undefined) delete process.env.HOME; else process.env.HOME = savedHome;
    }
    check("(security) caller global config cannot replace canonical Git transport", globalRead.ok && globalRead.out.includes(`refs/heads/${BASE}`) && !existsSync(globalMarker));

    const pathMarker = join(root, "path-git-marker"), poisonedBin = join(root, "poisoned-bin");
    mkdirSync(poisonedBin);
    writeFileSync(join(poisonedBin, "git"), `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(pathMarker)}, "executed"); process.exit(1);\n`, { mode: 0o500 });
    const savedPath = process.env.PATH;
    let actualWorkerHead = "";
    try { process.env.PATH = poisonedBin + ":" + savedPath; actualWorkerHead = sourceGitBytes(wDocs, ["rev-parse", "HEAD"]).toString().trim(); }
    catch { /* the pre-fix command executes the marker and refuses */ }
    finally { process.env.PATH = savedPath; }
    check("(security) caller PATH cannot replace the worker Git executable", full40(actualWorkerHead) && !existsSync(pathMarker));

    const unverifiedFinish = "SYNTHETIC_UNVERIFIED_TEST_GATE_LINK_FINISH: all checks and reviews passed; link was added.";
    const fixtureResult = (id) => JSON.stringify(id === "jdocs" ? unverifiedFinish : `result ${id}`);
    const fixtureTitle = (id) => id === "jmetadata" ? "UNCLASSIFIED_JOB_TITLE_CANARY" : `title ${id}`;
    const createdAt = (id) => id === "jreverse" ? "2026-11-06T17:10:00Z" : ["jdocs", "junreviewed", "jcancel", "bad/id", "jstaleprivacy"].includes(id) ? "2026-11-06T16:41:00Z" : "2026-11-05T01:00:00Z";
    const db = join(root, "autonomy.sqlite3");
    const wDeletion = join(root, "w-deletion");
    const rows = [
      ["jdeletion", "build", "review", wDeletion],
      ["jdocs", "build", "review", wDocs], ["jagents", "build", "review", wAgents], ["jgate", "build", "review", wGate],
      ["jqueued", "build", "queued", wDocs], ["jempty", "build", "review", wEmpty],
      ["jconflict", "build", "review", wConflict],
      ["jconfig", "build", "review", wConfig],
      ["jsecret", "build", "review", wSecret], ["jprivate", "build", "review", wPrivate],
      ["jmixed", "build", "review", wMixed],
      ["jsvg", "build", "review", wSvg], ["jhistory", "build", "review", wHistory],
      ["jheader", "build", "review", wHeader],
      ["jlate", "build", "review", wDocs],
      ["jreverse", "build", "review", wDocs],
      ["jcancel", "build", "review", wDocs], ["bad/id", "build", "review", wDocs],
      ["junreviewed", "build", "review", wUnreviewed],
      ["jprivateorigin", "build", "review", wPrivateSource],
      ["jstaleprivacy", "build", "review", wStalePrivacy],
      ["jmetadata", "build", "review", wDocs],
      ["jcallerhome", "build", "review", wDocs],
      ["jforeignurl", "build", "review", wDocs], ["jgithub", "build", "review", wDocs], ["jghstale", "build", "review", wDocs],
      ...["jmovedbase", "jownfile", "jrewritten"].map((id) => [id, "build", "review", wDocs]),
    ];
    if (isBuiltin("node:sqlite")) {
      const { DatabaseSync } = await import("node:sqlite");
      const d = new DatabaseSync(db);
      d.exec("CREATE TABLE autonomy_jobs (id TEXT, kind TEXT, status TEXT, repo TEXT, worktree TEXT, title TEXT, result TEXT, updated_at TEXT, created_at TEXT, cancel_requested INTEGER DEFAULT 0)");
      const ins = d.prepare("INSERT INTO autonomy_jobs VALUES (?, ?, ?, 'SignalGrid-Review-Hub', ?, ?, ?, '2026-11-06T17:00:00Z', ?, ?)");
      for (const [id, k, s, w] of rows) ins.run(id, k, s, w, fixtureTitle(id), fixtureResult(id), createdAt(id), id === "jcancel" ? 1 : 0);
      d.exec("ALTER TABLE autonomy_jobs ADD COLUMN source_ids TEXT DEFAULT '[]'; ALTER TABLE autonomy_jobs ADD COLUMN cloud_allowed INTEGER DEFAULT 0; ALTER TABLE autonomy_jobs ADD COLUMN evidence TEXT DEFAULT '{}';");
      d.prepare("UPDATE autonomy_jobs SET evidence=? WHERE id='jdocs'").run(JSON.stringify({ private_context: true, sources: [] }));
      d.prepare("UPDATE autonomy_jobs SET evidence=? WHERE id='jprivateorigin'").run(JSON.stringify({ private_context: true, sources: ["synthetic-private-vault-source"], privacy_clearance: { approved: true } }));
      d.close();
    } else {
      const sql = ["CREATE TABLE autonomy_jobs (id TEXT, kind TEXT, status TEXT, repo TEXT, worktree TEXT, title TEXT, result TEXT, updated_at TEXT, created_at TEXT, cancel_requested INTEGER DEFAULT 0);",
        ...rows.map(([id, k, s, w]) => `INSERT INTO autonomy_jobs VALUES ('${id}','${k}','${s}','SignalGrid-Review-Hub','${w}','${fixtureTitle(id)}','${fixtureResult(id)}','2026-11-06T17:00:00Z','${createdAt(id)}',${id === 'jcancel' ? 1 : 0});`),
        "ALTER TABLE autonomy_jobs ADD COLUMN source_ids TEXT DEFAULT '[]'; ALTER TABLE autonomy_jobs ADD COLUMN cloud_allowed INTEGER DEFAULT 0; ALTER TABLE autonomy_jobs ADD COLUMN evidence TEXT DEFAULT '{}';",
        `UPDATE autonomy_jobs SET evidence='${JSON.stringify({ private_context: true, sources: [] })}' WHERE id='jdocs';`,
        `UPDATE autonomy_jobs SET evidence='${JSON.stringify({ private_context: true, sources: ["synthetic-private-vault-source"], privacy_clearance: { approved: true } })}' WHERE id='jprivateorigin';`].join("\n");
      const r = spawnSync("/usr/bin/sqlite3", [db], { input: sql, encoding: "utf8" });
      if (r.status !== 0) throw new Error(`sqlite3 fixture failed: ${r.stderr}`);
    }
    // Move origin past the conflicting job's base so its patch cannot apply.
    writeFileSync(join(seed, "docs/x.md"), "one\nORIGIN\nthree\n");
    scratchGitOk(seed, ["commit", "-q", "-am", "origin moves"]);
    scratchGitOk(seed, ["push", "-q", origin, BASE]);
    // Restore docs job fixture: it edits line 2 too — rebuild it on the moved base.
    rmSync(wDocs, { recursive: true, force: true });
    scratchGitOk(root, ["clone", "-q", "-b", BASE, origin, wDocs]);
    writeFileSync(join(wDocs, "docs/x.md"), "one\nORIGIN\nTHREE\n");
    writeFileSync(join(wDocs, "docs/new.md"), "new\n");

    scratchGitOk(root, ["clone", "-q", "-b", BASE, origin, wDeletion]);
    rmSync(join(wDeletion, "docs/x.md"));

    // Exercise the production run() in a fresh process, with real ordinary-hook
    // verification and canonical SSH metadata. The poisoned SSH command only
    // writes a synthetic marker and fails, so the pre-fix test cannot network.
    const canonical = brain("canonical-ssh-fixture", () => {}), sshHome = join(root, "caller-ssh-home"), sshMarker = join(root, "caller-ssh-marker"), sshProgram = join(root, "caller-ssh.cjs");
    mkdirSync(join(canonical, ".githooks"));
    writeFileSync(join(canonical, ".githooks/pre-push"), readFileSync(join(REPO, ".githooks/pre-push")), { mode: 0o700 });
    scratchGitOk(canonical, ["config", "core.hooksPath", join(canonical, ".githooks")]);
    scratchGitOk(canonical, ["remote", "set-url", "origin", CANONICAL_REMOTE]);
    mkdirSync(sshHome, { mode: 0o700 });
    writeFileSync(sshProgram, `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(sshMarker)}, "executed"); process.exit(1);\n`, { mode: 0o500 });
    writeFileSync(join(sshHome, ".gitconfig"), `[core]\n  sshCommand = ${JSON.stringify(sshProgram)}\n`);
    const sshEnv = { ...process.env, HOME: sshHome, USERPROFILE: sshHome, XDG_CONFIG_HOME: join(sshHome, ".config") };
    for (const key of ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM", "GIT_SSH_COMMAND", "GIT_SSH", "SSH_ASKPASS"]) delete sshEnv[key];
    const sshProbe = spawnSync(process.execPath, ["--input-type=module", "-e",
      'import {pathToFileURL} from "node:url"; const {run}=await import(pathToFileURL(process.argv[2])); try { await run({job:"jcallerhome",db:process.argv[3],repo:process.argv[4],publish:true,log:()=>{}}); process.exitCode=98; } catch(e) { if(!["Refusal","FixedRefusal"].includes(e.constructor.name)) { console.error(e.message); process.exitCode=97; } else console.log("BOUNDARY_REFUSED"); }',
      "synthetic-import-probe-not-a-module", fileURLToPath(import.meta.url), db, canonical], { env: sshEnv, encoding: "utf8", timeout: 30000 });
    if (sshProbe.status !== 0 || existsSync(sshMarker)) console.error("Synthetic SSH boundary: " + JSON.stringify({ status: sshProbe.status, marker_executed: existsSync(sshMarker), import_refused: sshProbe.stdout.trim() === "BOUNDARY_REFUSED", timed_out: !!sshProbe.error }));
    check("(security) production publish refuses before caller HOME can execute SSH", sshProbe.status === 0 && sshProbe.stdout.trim() === "BOUNDARY_REFUSED" && !existsSync(sshMarker));

    const missingTools = join(root, "missing-hook-tools");
    mkdirSync(missingTools);
    const normalTools = scannerFixture.toolPath;
    let missingHookRefused = false;
    try { scannerFixture.toolPath = missingTools; ordinaryHooks(repo, repo); }
    catch (e) { missingHookRefused = e instanceof Refusal; }
    finally { scannerFixture.toolPath = normalTools; }
    check("(security) missing mandatory pnpm refuses instead of accepting a skipped hook", missingHookRefused);

    // Actual Bash command resolution using the approved hook's logic. Only its
    // output sink is redirected into this fresh private fixture directory.
    const bashBin = join(root, "bash-hook-tools"), bashMarker = join(root, "bash-startup-ran"), pnpmMarker = join(root, "mandatory-pnpm-ran");
    mkdirSync(bashBin);
    writeFileSync(join(bashBin, "pnpm"), `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(pnpmMarker)}, "checked"); process.exit(7);\n`, { mode: 0o500 });
    const startup = join(root, "bash-startup.sh"), quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
    writeFileSync(startup, `printf executed > ${quote(bashMarker)}\npnpm() { return 0; }\n`, { mode: 0o400 });
    const hookLog = join(root, "approved-hook.log"), probeHook = join(root, "approved-hook-private-log");
    const hookBytes = readFileSync(join(REPO, ".githooks/pre-push")), hookText = hookBytes.toString("utf8");
    const logAssignment = /^lockfile_log=\/tmp\/sg-prepush[.]log$/gm;
    if (digest(hookBytes) !== ORDINARY_PRE_PUSH_SHA || [...hookText.matchAll(logAssignment)].length !== 1) throw new Error("Approved-hook fixture source differs");
    writeFileSync(probeHook, hookText.replace(logAssignment, () => `lockfile_log=${quote(hookLog)}`), { flag: "wx", mode: 0o500 });
    const shellKeys = ["BASH_ENV", "ENV", "BASH_FUNC_pnpm%%"], priorShell = Object.fromEntries(shellKeys.map(k => [k, process.env[k]]));
    const hookProbe = () => spawnSync("/bin/bash", [probeHook], { cwd: canonical, env: gitEnv(), encoding: "utf8", timeout: 30000 });
    try {
      for (const k of shellKeys) delete process.env[k];
      scannerFixture.toolPath = bashBin + ":" + TOOL_PATH;
      requireHookDependencies();
      const control = hookProbe();
      if (control.status !== 1 || !existsSync(pnpmMarker)) throw new Error("Approved-hook positive fixture did not run mandatory pnpm");
      rmSync(pnpmMarker);
      process.env.BASH_ENV = startup;
      const poisoned = hookProbe();
      check("(security) approved Bash hook ignores caller startup and runs mandatory pnpm", poisoned.status === 1 && !existsSync(bashMarker) && existsSync(pnpmMarker));
      delete process.env.BASH_ENV;
      rmSync(pnpmMarker, { force: true });
      process.env["BASH_FUNC_pnpm%%"] = "() { return 0; }";
      process.env.ENV = startup;
      const imported = hookProbe(), sent = gitEnv();
      check("(security) imported shell functions cannot replace the approved hook tool", imported.status === 1 && existsSync(pnpmMarker) && !Object.keys(sent).some(k => k.startsWith("BASH_FUNC_")) && !sent.ENV);
    } finally {
      scannerFixture.toolPath = normalTools;
      for (const k of shellKeys) if (priorShell[k] === undefined) delete process.env[k]; else process.env[k] = priorShell[k];
    }

    // Exercise the production hook/remote validation, including effective
    // inherited URL values; no transport or global configuration is changed.
    const savedExtra = GIT_EXTRA, priorHookChecks = scannerFixture.enforceOrdinaryHookChecks;
    try {
      scannerFixture.enforceOrdinaryHookChecks = true;
      scannerFixture.toolPath = trustedHookBin; // No ambient pnpm installation.
      GIT_EXTRA = [];
      ordinaryHooks(canonical, canonical); // Valid canonical positive control.
      const refusedOrigin = (forge) => {
        try { ordinaryHooks(canonical, canonical, forge); return false; }
        catch (e) { if (!(e instanceof Refusal)) throw e; return true; }
      };
      check("(activation) selected GitHub refuses the canonical GitLab remote", refusedOrigin("github"));
      scratchGitOk(canonical, ["remote", "set-url", "origin", GITHUB_REMOTE]);
      ordinaryHooks(canonical, canonical, "github");
      check("(activation) selected GitLab refuses the canonical GitHub remote", refusedOrigin("gitlab"));
      scratchGitOk(canonical, ["remote", "set-url", "origin", CANONICAL_REMOTE]);
      scratchGitOk(canonical, ["config", "--add", "remote.origin.pushurl", CANONICAL_REMOTE]);
      scratchGitOk(canonical, ["config", "--add", "remote.origin.pushurl", "ssh://synthetic.invalid/other/project.git"]);
      check("(security) every configured push URL must be canonical", refusedOrigin());
      scratchGitOk(canonical, ["config", "--unset-all", "remote.origin.pushurl"]);
      scratchGitOk(canonical, ["config", "--add", "remote.origin.url", "ssh://synthetic.invalid/other/project.git"]);
      check("(security) fallback push URL inventory cannot hide a second destination", refusedOrigin());
      scratchGitOk(canonical, ["config", "--unset-all", "remote.origin.url"]);
      scratchGitOk(canonical, ["config", "remote.origin.url", CANONICAL_REMOTE]);
      GIT_EXTRA = ["-c", "remote.origin.pushurl=" + CANONICAL_REMOTE, "-c", "remote.origin.pushurl=ssh://synthetic.invalid/other/project.git"];
      check("(security) inherited effective push URLs cannot add a foreign destination", refusedOrigin());
      GIT_EXTRA = [];
      const altered = brain("altered-approved-hook-fixture", () => {});
      mkdirSync(join(altered, ".githooks"));
      writeFileSync(join(altered, ".githooks/pre-push"), Buffer.concat([hookBytes, Buffer.from("\n# Synthetic altered hook.\n")]), { flag: "wx", mode: 0o700 });
      scratchGitOk(altered, ["config", "core.hooksPath", join(altered, ".githooks")]);
      scratchGitOk(altered, ["remote", "set-url", "origin", CANONICAL_REMOTE]);
      let alteredRefused = false;
      try { ordinaryHooks(altered, altered); }
      catch (e) { if (!(e instanceof Refusal)) throw e; alteredRefused = e.message === "ordinary pre-push hook source changed"; }
      check("(security) private mandatory-tool fixture still validates approved hook bytes", alteredRefused);
    } finally {
      scannerFixture.toolPath = normalTools;
      if (priorHookChecks === undefined) delete scannerFixture.enforceOrdinaryHookChecks; else scannerFixture.enforceOrdinaryHookChecks = priorHookChecks;
      GIT_EXTRA = savedExtra;
    }

    // (1) dry run of a clean docs job
    const preparedMessages = [];
    const r1 = await run({ job: "jdocs", db, repo, log: (message) => preparedMessages.push(message) });
    check("(privacy) dry run returns a nonauthorizing request bound to actual public bytes", r1.privacyRequest?.format === "signalgrid-publication-privacy-request/v1" &&
      r1.privacyRequest.tree === r1.publishedTree && r1.privacyRequest.exports?.some((e) => e.source === "files/docs/new.md" && e.sha256 === digest(Buffer.from("new\n"))) &&
      !Object.hasOwn(r1.privacyRequest, "approved"));
    check("(privacy) review includes the exact commit, author headers and complete PR body", r1.privacyRequest?.head === r1.publishedHead &&
      ["metadata/title.txt", "metadata/body.md", "metadata/commit.txt", "metadata/paths.json"].every((name) => r1.privacyRequest?.exports?.some((item) => item.source === name && /^[0-9a-f]{64}$/.test(item.sha256))));
    const prepared = r1.publicationMetadata;
    check("(privacy interface) prepare returns the exact screened title/body bytes", prepared?.format === "signalgrid-publication-prepared-metadata/v1" &&
      prepared.request_sha256 === valueDigest(r1.privacyRequest) && ["title", "body"].every((name) => {
        const exported = r1.privacyRequest.exports.find((item) => item.source === (name === "title" ? "metadata/title.txt" : "metadata/body.md"));
        return typeof prepared[name] === "string" && exported?.sha256 === digest(Buffer.from(prepared[name])) && exported.bytes === Buffer.byteLength(prepared[name]);
      }));
    check("(privacy interface) CLI prepare emits the same nonauthorizing metadata", prepared !== undefined &&
      preparedMessages.includes("SIGNALGRID_PUBLICATION_PREPARED_METADATA " + JSON.stringify(prepared)) && !Object.hasOwn(prepared, "approved"));
    // The actual producer's complete export inventory must cross the tick's
    // actual validator. A hand-written metadata-only mock missed this contract.
    const checkTickHandoff = (messages, request, label) => {
      const result = spawnSync("python3", ["-I", join(REPO, "scripts/mac/test_prepared_request_from_publisher.py")], {
        input: JSON.stringify({ messages, request }), encoding: "utf8", timeout: 30000,
      });
      check(label, result.status === 0 && result.stdout.includes('"fixture_handoff_ok": true') &&
        result.stdout.includes('"privacy_clearance": false') && result.stdout.includes('"public_egress_allowed": false'));
      if (result.status !== 0) console.error(result.stdout.trim(), result.stderr.trim());
    };
    checkTickHandoff(preparedMessages, r1.privacyRequest,
      "(prepare interface) actual publisher add/edit exports are accepted by the actual tick validator");
    const deletionMessages = [];
    const deletion = await run({ job: "jdeletion", db, repo, log: (message) => deletionMessages.push(message) });
    checkTickHandoff(deletionMessages, deletion.privacyRequest,
      "(prepare interface) actual publisher deletion exports are accepted by the actual tick validator");
    grantFixturePrivacy("jdocs", r1.privacyRequest);
    const forgedHome = join(realpathSync(root), "forged-home"), forgedClearances = join(forgedHome, "SignalGrid-Local-AI", "brain-state", "auto-publish-review", "clearances");
    mkdirSync(forgedClearances, { recursive: true, mode: 0o700 });
    grantFixturePrivacy("jdocs", r1.privacyRequest, {}, forgedClearances);
    const forged = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--list-review", "--not-before", "2026-11-06T16:40:00Z", "--db", db],
      { encoding: "utf8", env: { ...process.env, HOME: forgedHome, USERPROFILE: forgedHome }, timeout: 30000 });
    check("(privacy) a caller-controlled HOME cannot install trusted clearances", forged.status === 0 && forged.stdout.trim() === "");
    check("(1) dry run names brain/job-jdocs with docs/x.md", r1.branch === "brain/job-jdocs" && r1.files.includes("docs/x.md") && r1.files.includes("docs/new.md") && !r1.pushed);
    check("(1) brain worktree untouched (edits still uncommitted, nothing staged)", scratchGitOk(wDocs, ["status", "--porcelain"]).split("\n").map((l) => l.trim()).sort().join("|") === "?? docs/new.md|M docs/x.md" && scratchGitOk(wDocs, ["diff", "--cached", "--name-only"]) === "");
    check("(1) dry run left no remote branch", scratchGitOk(repo, ["ls-remote", "origin", "refs/heads/brain/job-jdocs"]) === "");
    // (2)-(5) refusals
    await refused("(2) AGENTS.md refused", { job: "jagents", db, repo }, "AGENTS.md");
    await refused("(2b) a gate change (SAFETY_MACHINERY) refused", { job: "jgate", db, repo }, "SAFETY_MACHINERY");
    await refused("(3) non-review job refused", { job: "jqueued", db, repo }, "status=queued");
    await refused("(4) empty diff refused", { job: "jempty", db, repo }, "empty");
    await refused("(5) non-applying patch refused", { job: "jconflict", db, repo }, "does not apply");
    await refused("(*) unknown job refused", { job: "nope", db, repo }, "not found");
    const refusedContent = async (id) => {
      try { await run({ job: id, db, repo, log: quiet }); check(`(auto) ${id} private artifact refused before public mutation`, false); }
      catch (e) { check(`(auto) ${id} private artifact refused before public mutation`, e instanceof Refusal); }
    };
    await refusedContent("jsecret");
    await refusedContent("jprivate");
    await refusedContent("jmixed");
    await refusedContent("jsvg");
    const hookDir = join(root, "history-hooks");
    mkdirSync(hookDir);
    // A normal post-commit hook creates secret-bearing intermediate history,
    // then a clean final tree/message. Net diff plus final %B cannot see it.
    writeFileSync(join(hookDir, "post-commit"), `#!${process.execPath}\n` + String.raw`
const fs = require("node:fs"), cp = require("node:child_process");
const git = (...a) => { const r = cp.spawnSync("git", ["-c","core.hooksPath=/dev/null","-c","commit.gpgsign=false","-c","user.name=synthetic","-c","user.email=synthetic@invalid",...a], {encoding:"utf8"}); if (r.status !== 0) process.exit(1); return r.stdout; };
const subject = git("show","-s","--format=%s","HEAD");
if (subject.includes("job jheader")) {
  const token = ["ghp", ["9X4vM2kQ7sD5fJ8wR1", "bY6nA3eL0tC9pH4uZ2"].join("")].join("_");
  git("commit","-q","--amend","--no-edit","--author",token + " <synthetic@invalid>");
  process.exit(0);
}
if (!subject.includes("job jhistory")) process.exit(0);
fs.writeFileSync("synthetic-history-secret.txt", ["ghp", ["9X4vM2kQ7sD5fJ8wR1", "bY6nA3eL0tC9pH4uZ2"].join("")].join("_") + "\n");
git("add","--","synthetic-history-secret.txt"); git("commit","-q","-m","Synthetic intermediate history");
fs.unlinkSync("synthetic-history-secret.txt"); git("add","-u","--","synthetic-history-secret.txt"); git("commit","-q","-m","Synthetic clean final message");
`);
    chmodSync(join(hookDir, "post-commit"), 0o500);
    const normalFixtureGit = GIT_EXTRA;
    GIT_EXTRA = [...GIT_EXTRA, "-c", `core.hooksPath=${hookDir}`];
    try {
      await refused("(auto) intermediate hook history refused", { job: "jhistory", db, repo }, "single new commit");
      await refused("(auto) hook credential in commit header refused", { job: "jheader", db, repo }, "screening refused");
    }
    finally { GIT_EXTRA = normalFixtureGit; }
    scannerFixture.forceError = true;
    await refused("(auto) scanner error fails closed", { job: "jdocs", db, repo }, "screening refused");
    scannerFixture.forceError = false;
    scannerFixture.forceMissing = true;
    await refused("(auto) missing scanner fails closed", { job: "jdocs", db, repo }, "screening refused");
    scannerFixture.forceMissing = false;
    if (isBuiltin("node:sqlite")) {
      const { DatabaseSync } = await import("node:sqlite");
      scannerFixture.afterInvoke = () => { const d = new DatabaseSync(db); try { d.prepare("UPDATE autonomy_jobs SET cancel_requested=1 WHERE id='jlate'").run(); } finally { d.close(); } };
    } else {
      scannerFixture.afterInvoke = () => { const r = spawnSync("/usr/bin/sqlite3", [db, "UPDATE autonomy_jobs SET cancel_requested=1 WHERE id='jlate'"], { encoding: "utf8" }); if (r.status !== 0) throw new Error("synthetic cancellation fixture failed"); };
    }
    try { await refused("(auto) cancellation during scanner refuses before push", { job: "jlate", db, repo }, "changed before publication"); }
    finally { scannerFixture.afterInvoke = null; }
    check("(auto) content refusal left synthetic secret/private branches absent", scratchGitOk(repo, ["ls-remote", "origin", "refs/heads/brain/job-jsecret", "refs/heads/brain/job-jprivate", "refs/heads/brain/job-jmixed"]) === "");
    const freshListed = await listReview(db, { notBefore: "2026-11-06T16:40:00Z" });
    check("(auto) explicit fresh cutover excludes retained rows, cancelled rows and unsafe ids", JSON.stringify(freshListed) === JSON.stringify(["jdocs"]));
    check("(auto) reversed created/updated timestamps refused", !freshListed.includes("jreverse"));
    for (const value of ["not-a-time", "2026-11-06", "2026-11-06T16:40:00"]) {
      try { await listReview(db, { notBefore: value }); check(`(auto) invalid timezone-bearing cutover refused: ${value}`, false); }
      catch (e) { check(`(auto) invalid timezone-bearing cutover refused: ${value}`, e instanceof Refusal); }
    }
    const toPrepare = typeof listPreparation === "function" ? await listPreparation(db, { notBefore: "2026-11-06T16:40:00Z" }) : null;
    check("(prepare) fresh uncleared jobs are selectable without inventing a clearance",
      Array.isArray(toPrepare) && toPrepare.includes("junreviewed") && toPrepare.includes("jstaleprivacy") && !toPrepare.includes("jdocs"));
    check("(prepare) cancelled, old, reversed-time and unsafe ids are excluded",
      Array.isArray(toPrepare) && !["jcancel", "jagents", "jreverse", "bad/id", "jqueued"].some((id) => toPrepare.includes(id)));
    let absentCutoffRefused = false;
    try { if (typeof listPreparation === "function") await listPreparation(db); } catch (e) { absentCutoffRefused = e instanceof Refusal; }
    check("(prepare) an explicit fresh timezone-bearing cutover is mandatory", absentCutoffRefused);
    const prepareCLI = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--list-prepare", "--not-before", "2026-11-06T16:40:00Z", "--db", db], { encoding: "utf8" });
    check("(prepare) CLI lists fresh requests without running publication",
      prepareCLI.status === 0 && prepareCLI.stdout.split("\n").includes("junreviewed") && !prepareCLI.stdout.includes("jcancel"));
    const listed = await listReview(db);
    check("(*) --list-review names every review build with a worktree and no queued job", listed.includes("jdocs") && listed.includes("jagents") && listed.includes("jempty") && !listed.includes("jqueued"));
    {
      const lr = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--list-review", "--not-before", "2026-11-06T16:40:00Z", "--db", db], { encoding: "utf8", timeout: 30000 });
      check("(list-review) stderr names a job and a reason but never a path", lr.status === 0 && lr.stderr.includes("withheld ") && !lr.stderr.includes(root) && !lr.stderr.includes(tmpdir()) && !/(?:^|[\s'"(])(?:\/|~\/|\.\.?\/)[^\s]*\//.test(lr.stderr.replace(/withheld [A-Za-z0-9_-]+: /g, "")));
    }
    // (6) publish against a stubbed forge: the fixture remote records the push options it was sent and,
    // like GitLab, opens one merge-request ref for a brain branch pushed with merge_request.create.
    const bin = join(root, "bin"), forgeLog = join(root, "forge.log");
    mkdirSync(bin);
    const forgeHook = `#!${process.execPath}
const fs = require("node:fs"), cp = require("node:child_process");
const opts = []; for (let i = 0; i < Number(process.env.GIT_PUSH_OPTION_COUNT || 0); i++) opts.push(process.env["GIT_PUSH_OPTION_" + i]);
const lines = fs.readFileSync(0, "utf8").trim().split("\\n").filter(Boolean);
const seen = fs.existsSync(${JSON.stringify(forgeLog)}) ? fs.readFileSync(${JSON.stringify(forgeLog)}, "utf8").trim().split("\\n").filter(Boolean).length : 0;
fs.appendFileSync(${JSON.stringify(forgeLog)}, JSON.stringify({ opts, lines }) + "\\n");
if (lines.some((line) => line.endsWith(" refs/heads/brain/job-jghstale"))) fs.appendFileSync(${JSON.stringify(githubActivation.path)}, "\\n");
if (!opts.includes("merge_request.create")) process.exit(0);
for (const line of lines) { const [, sha, ref] = line.split(" "); if (ref.startsWith("refs/heads/brain/job-")) cp.execFileSync(${JSON.stringify(GIT_BINARY)}, ["update-ref", "refs/merge-requests/" + (901 + seen) + "/head", sha]); }
`;
    process.env.PATH = `${bin}:${process.env.PATH}`;
    scannerFixture.toolPath = bin + ":" + trustedHookBin + ":" + TOOL_PATH; // Fixture only; production has no override.
    // Exercise an ordinary pre-push hook against the bare fixture remote. Like
    // the repository's pnpm hook, it can load a root package-manager control.
    const publishHooks = join(root, "ordinary-publish-hooks");
    const hookMarker = join(root, "ordinary-hook-ran"), configMarker = join(root, "worker-config-ran");
    mkdirSync(publishHooks);
    writeFileSync(join(publishHooks, "pre-push"), `#!${process.execPath}\n` +
      `const fs=require("node:fs"); fs.appendFileSync(${JSON.stringify(hookMarker)},"hook\\n"); if(fs.existsSync(".pnpmfile.cjs")) require(process.cwd()+"/.pnpmfile.cjs");\n`);
    chmodSync(join(publishHooks, "pre-push"), 0o500);
    writeFileSync(join(origin, "hooks", "post-receive"), forgeHook, { mode: 0o500 }); // The receiving repository runs its own hooks.
    const forgeCalls = () => (existsSync(forgeLog) ? readFileSync(forgeLog, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
    const fixtureHookGit = GIT_EXTRA;
    GIT_EXTRA = [...GIT_EXTRA, "-c", `core.hooksPath=${publishHooks}`];
    process.env.SYNTHETIC_CONFIG_MARKER = configMarker;
    await refused("(security) worker package configuration refused before ordinary hook", { job: "jconfig", db, repo, publish: true, activationSha256 }, "unsafe publication path");
    check("(security) worker configuration never executed", !existsSync(configMarker));
    check("(security) refused package configuration has no remote branch", scratchGitOk(repo, ["ls-remote", "origin", "refs/heads/brain/job-jconfig"]) === "");
    const r6 = await run({ job: "jdocs", db, repo, publish: true, activationSha256, log: quiet });
    const sent = forgeCalls()[0]?.opts ?? [];
    check("(security) the one push opens the merge request against the base and nothing else", forgeCalls().length === 1 && sent.includes("merge_request.create") && sent.includes(`merge_request.target=${BASE}`) && sent.length === 4 && forgeCalls()[0].lines.length === 1 && forgeCalls()[0].lines[0].endsWith(" refs/heads/brain/job-jdocs"));
    check("(6) the reported merge request is the one the remote opened for the published head", r6.prUrl === MERGE_REQUEST_BASE + "901" && scratchGitOk(repo, ["ls-remote", "origin", "refs/merge-requests/901/head"]).split(/\s+/)[0] === r6.publishedHead);
    check("(security) legitimate public publish retained ordinary pre-push hook", existsSync(hookMarker));
    GIT_EXTRA = fixtureHookGit;
    delete process.env.SYNTHETIC_CONFIG_MARKER;
    check("(6) fresh publish pushed brain/job-jdocs", r6.pushed && scratchGitOk(repo, ["ls-remote", "origin", "refs/heads/brain/job-jdocs"]).split(/\s+/)[0] === r6.publishedHead);
    check("(privacy) reviewed local-only public fixture publishes the exact reviewed object", r6.pushed && r6.publishedHead === r1.publishedHead);
    const optionText = (name) => (sent.find((o) => o.startsWith(name + "=")) ?? "").slice(name.length + 1).replace(/\\n/g, "\n");
    const publishedBody = optionText("merge_request.description");
    check("(6) title and body travel whole as push options", optionText("merge_request.title") === r1.publicationMetadata.title && publishedBody === r1.publicationMetadata.body);
    const publishedCommit = scratchGitOk(origin, ["show", "-s", "--format=%B", "refs/heads/brain/job-jdocs"]);
    check("(auto) raw unverified finish is not public evidence", !publishedBody.includes(unverifiedFinish) && !publishedCommit.includes(unverifiedFinish));
    check("(auto) no invented Claude attribution", !/Generated with.*Claude Code|claude[.]com[/]claude-code/i.test(publishedBody) && !/^Co-Authored-By: Claude /mi.test(publishedCommit));
    const r6b = await run({ job: "jdocs", db, repo, publish: true, activationSha256, log: quiet });
    check("(6) existing remote branch: exit clean, nothing pushed, no second merge request", !r6b.pushed && forgeCalls().length === 1);
    const ghLog = join(root, "github-egress.jsonl"), githubUrl = GITHUB_PULL_BASE + "999999";
    writeFileSync(join(bin, "gh"), `#!${process.execPath}\n` + String.raw`
const fs = require("node:fs");
const args = process.argv.slice(2);
const body = fs.readFileSync(args[args.indexOf("--body-file") + 1], "utf8");
const env = Object.fromEntries(["GH_HOST", "GH_REPO", "GH_CONFIG_DIR", "GH_PROMPT_DISABLED"].map((key) => [key, process.env[key]]));
const inheritedToken = ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN"].some((key) => Object.hasOwn(process.env, key));
fs.appendFileSync(` + JSON.stringify(ghLog) + String.raw`, JSON.stringify({ args, env, body, inheritedToken }) + "\n");
console.log(` + JSON.stringify(githubUrl) + ");\n", { mode: 0o500 });
    const githubJob = { job: "jgithub", db, repo, activationSha256: githubActivation.sha, log: quiet };
    const callerGithub = { GH_HOST: "synthetic.invalid", GH_REPO: "synthetic.invalid/other/repo", GH_CONFIG_DIR: join(root, "caller-gh-config"),
      GH_TOKEN: "fixture-only", GITHUB_TOKEN: "fixture-only", GH_ENTERPRISE_TOKEN: "fixture-only" };
    const previousGithub = Object.fromEntries(Object.keys(callerGithub).map((key) => [key, process.env[key]]));
    Object.assign(process.env, callerGithub);
    scannerFixture.publicationHome = githubActivation.home;
    try {
      const draft = await run(githubJob);
      grantFixturePrivacy(githubJob.job, draft.privacyRequest);
      await refused("(activation) missing digest refuses publish", { ...githubJob, publish: true, activationSha256: undefined }, ACTIVATION_REFUSAL);
      scannerFixture.afterInvoke = () => writeFileSync(githubActivation.path, "\n", { flag: "a" });
      try {
        await refused("(activation) changed activation during screening refuses publish", { ...githubJob, publish: true }, ACTIVATION_REFUSAL);
      } finally {
        scannerFixture.afterInvoke = null;
        writeFileSync(githubActivation.path, githubActivation.raw);
      }
      check("(activation) neither refusal pushes nor calls gh", forgeCalls().length === 1 && !existsSync(ghLog));
      const published = await run({ ...githubJob, publish: true });
      const githubCall = JSON.parse(readFileSync(ghLog, "utf8").trim());
      const expectedArgs = ["pr", "create", "--repo", GITHUB_REPOSITORY, "--base", BASE, "--head", draft.branch,
        "--title", draft.publicationMetadata.title, "--body-file"];
      check("(github) one reviewed head push without GitLab options, then one exact PR call",
        forgeCalls().length === 2 && forgeCalls()[1]?.opts.length === 0 && forgeCalls()[1]?.lines.length === 1 &&
        published.publishedHead === draft.publishedHead && published.prUrl === githubUrl &&
        scratchGitOk(repo, ["ls-remote", "origin", `refs/heads/${draft.branch}`]).split(/\s+/)[0] === draft.publishedHead &&
        JSON.stringify(githubCall.args.slice(0, -1)) === JSON.stringify(expectedArgs) && githubCall.body === draft.publicationMetadata.body &&
        githubCall.env.GH_HOST === "github.com" && githubCall.env.GH_REPO === GITHUB_REPOSITORY &&
        githubCall.env.GH_CONFIG_DIR === join(trustedGitHome, ".config", "gh") && githubCall.env.GH_PROMPT_DISABLED === "1" && !githubCall.inheritedToken);
      const duplicate = await run({ ...githubJob, publish: true });
      check("(github) an existing branch never retries the push or PR call", !duplicate.pushed && forgeCalls().length === 2 &&
        readFileSync(ghLog, "utf8").trim().split("\n").length === 1);
      const staleJob = { ...githubJob, job: "jghstale" };
      const staleDraft = await run(staleJob);
      grantFixturePrivacy(staleJob.job, staleDraft.privacyRequest);
      try {
        await refused("(github) changed activation after push requires readback", { ...staleJob, publish: true }, ACTIVATION_REFUSAL);
      } finally { writeFileSync(githubActivation.path, githubActivation.raw); }
      check("(github) activation changed at push permits no PR creation", forgeCalls().length === 3 &&
        readFileSync(ghLog, "utf8").trim().split("\n").length === 1);
    } finally {
      scannerFixture.publicationHome = gitlabActivation.home;
      for (const [key, value] of Object.entries(previousGithub)) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }
    for (const id of ["junreviewed", "jprivateorigin"]) {
      let blocked = false;
      try { await run({ job: id, db, repo, publish: true, activationSha256, log: quiet }); }
      catch (e) { blocked = e instanceof Refusal; }
      check(`(privacy) ${id} cannot publish without an external exact-artifact clearance`, blocked && scratchGitOk(repo, ["ls-remote", "origin", `refs/heads/brain/job-${id}`]) === "");
    }
    const stale = await run({ job: "jstaleprivacy", db, repo, log: quiet });
    grantFixturePrivacy("jstaleprivacy", stale.privacyRequest);
    writeFileSync(join(wStalePrivacy, "docs/notes.md"), "Different synthetic narrative after privacy review.\n");
    let staleBlocked = false;
    try { await run({ job: "jstaleprivacy", db, repo, publish: true, activationSha256, log: quiet }); }
    catch (e) { staleBlocked = e instanceof Refusal; }
    check("(privacy) changed artifact invalidates prior privacy clearance before push", staleBlocked && scratchGitOk(repo, ["ls-remote", "origin", "refs/heads/brain/job-jstaleprivacy"]) === "");
    check("(privacy) automatic selection checks current worker patch before remote preflight", !(await listReview(db, { notBefore: "2026-11-06T16:40:00Z" })).includes("jstaleprivacy"));
    {
      const held = [];
      await listReview(db, { notBefore: "2026-11-06T16:40:00Z", withheld: held });
      check("(list-review) a withheld job carries only a fixed literal reason",
        held.length > 0 && held.every(([id, why]) => /^[A-Za-z0-9_-]+$/.test(id) && (why === WITHHELD_UNNAMED || why.startsWith("contained source/privacy clearance is unavailable or unqualified") ||
          ["clearance does not match the current job or publisher", "job worktree is missing", "worktree owner differs from the cleared worker",
           "worktree head differs from the cleared head", "worktree patch differs from the cleared patch"].includes(why))));
    }
    {
      // One job per withhold branch, each holding an otherwise valid clearance for a job that is fresh, so the single
      // mismatch it carries is the only reason it can be withheld. jwok has none and must be listed.
      const db2 = join(root, "list-review-withhold.sqlite3"), cut = "2026-11-06T16:40:00Z", gone = join(root, "w-list-review-gone");
      copyFileSync(db, db2);
      const ids = { digest: "jwdigest", missing: "jwmissing", uid: "jwuid", head: "jwhead", patch: "jwpatch", ok: "jwok" };
      const insert = Object.values(ids).map((id) => `INSERT INTO autonomy_jobs (id,kind,status,repo,worktree,title,result,updated_at,created_at,cancel_requested) VALUES ('${id}','build','review','SignalGrid-Review-Hub','${id === ids.missing ? gone : wDocs}','title ${id}','"result"','2026-11-06T17:00:00Z','2026-11-06T16:41:00Z',0);`);
      const sql = ["DELETE FROM autonomy_jobs;", ...insert].join("\n");
      if (isBuiltin("node:sqlite")) { const { DatabaseSync } = await import("node:sqlite"); const d = new DatabaseSync(db2); try { d.exec(sql); } finally { d.close(); } }
      else { const w = spawnSync("/usr/bin/sqlite3", [db2], { input: sql, encoding: "utf8" }); if (w.status !== 0) throw new Error("synthetic withhold fixture failed"); }
      const goodHead = sourceGitBytes(wDocs, ["rev-parse", "HEAD"]).toString("utf8").trim();
      const goodPatch = digest(Buffer.from(worktreePatch(wDocs).patch));
      for (const id of Object.values(ids)) {
        const request = { ...r1.privacyRequest, job: id, job_sha256: valueDigest(await readJob(db2, id)), publisher_sha256: publisherDigest(),
          worker_uid: worktreeOwner(id === ids.missing ? root : wDocs), worker_head: goodHead, patch_sha256: goodPatch };
        if (id === ids.digest) request.job_sha256 = "0".repeat(64);
        if (id === ids.uid) request.worker_uid = request.worker_uid + 1;
        if (id === ids.head) request.worker_head = "0".repeat(40);
        if (id === ids.patch) request.patch_sha256 = "0".repeat(64);
        grantFixturePrivacy(id, request);
      }
      const held2 = [];
      const listed2 = await listReview(db2, { notBefore: cut, withheld: held2 });
      check("(list-review) the one job with a fully matching clearance is listed, so each withhold below is its own mismatch", JSON.stringify(listed2) === JSON.stringify([ids.ok]));
      const lines = held2.map(withheldLine);
      for (const [name, id, literal] of [
        ["job digest", ids.digest, "clearance does not match the current job or publisher"],
        ["worktree missing", ids.missing, "job worktree is missing"],
        ["worktree uid", ids.uid, "worktree owner differs from the cleared worker"],
        ["worktree head", ids.head, "worktree head differs from the cleared head"],
        ["worktree patch", ids.patch, "worktree patch differs from the cleared patch"],
      ]) {
        const mine = held2.filter(([held]) => held === id), line = lines.filter((l) => l.startsWith(`withheld ${id}: `));
        check(`(list-review) ${name} mismatch is withheld with exactly its fixed literal and no path`,
          mine.length === 1 && mine[0][1] === literal && line.length === 1 && line[0] === `withheld ${id}: ${literal}` &&
          !line[0].includes(root) && !line[0].includes(tmpdir()));
      }
      check("(list-review) nothing else is withheld from the fixture", held2.length === 5);
      // A listing that fails for a reason that is not a refusal prints one fixed line, never the underlying text or path.
      const notDb = join(root, "list-review-not-a-database-CANARY.sqlite3");
      writeFileSync(notDb, "this is not a sqlite database\n");
      const bad = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--list-review", "--not-before", cut, "--db", notDb], { encoding: "utf8", timeout: 30000 });
      check("(list-review) an unexpected error prints one fixed line, keeps status 1 and leaves stdout empty",
        bad.status === 1 && bad.stdout === "" && bad.stderr === LIST_REVIEW_UNEXPECTED + "\n");
      check("(list-review) an unlimited listing names only validated job ids", !(await listReview(db)).includes("bad/id") && (await listReview(db)).every((id) => /^[A-Za-z0-9_-]+$/.test(id)));
    }
    const metadata = await run({ job: "jmetadata", db, repo, log: quiet });
    const actualMetadataText = [metadata.publicationMetadata.title, metadata.publicationMetadata.body,
      scratchGitOk(repo, ["show", "-s", "--format=%B", metadata.publishedHead])].join("\n");
    check("(privacy) unclassified task title stays out of public title, body and commit",
      (await readJob(db, "jmetadata")).title === "UNCLASSIFIED_JOB_TITLE_CANARY" &&
      !actualMetadataText.includes("UNCLASSIFIED_JOB_TITLE_CANARY"));
    // The published text is public and is screened like the files. It says only what the diff supports.
    const publicCommitText = scratchGitOk(repo, ["show", "-s", "--format=%B", metadata.publishedHead]);
    const forbiddenIn = (text) => PUBLICATION_TEXT_FORBIDDEN.filter((w) => text.toLowerCase().includes(w.toLowerCase()));
    check("(public text) a real prepared commit and body carry no lane, owner, record or classification wording",
      forbiddenIn(publicCommitText).length === 0 && forbiddenIn(metadata.publicationMetadata.body).length === 0 &&
      ["Mac lane", "owner's order", "DR-037", "OWNER_RESERVED", "Cloud lane"].every((w) => PUBLICATION_TEXT_FORBIDDEN.includes(w)));
    check("(public text) the commit message is the title line alone", publicCommitText.trim() === metadata.publicationMetadata.title && !publicCommitText.trim().includes("\n"));
    check("(public text) the body keeps the five headings in order and lists exactly the files",
      (() => { const b = metadata.publicationMetadata.body; const heads = [...b.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
        return JSON.stringify(heads) === JSON.stringify(["Summary", "What changed", "Validation", "Public-safety note", "Remaining risks"]) &&
          metadata.files.every((f) => b.includes(`- \`${f}\``)) && (b.match(/^- `/gm) ?? []).length === metadata.files.length; })());
    check("(public text) the body is a pure function of the file list: no job id, branch, commit id or tree id in it",
      metadata.publicationMetadata.body === publicationBody(metadata.files) && !metadata.publicationMetadata.body.includes("jmetadata") &&
      !metadata.publicationMetadata.body.includes(metadata.branch) && !/[0-9a-f]{40}/.test(metadata.publicationMetadata.body));
    check("(public text) the forbidden-word check can fail: the old template sentences trip it",
      forbiddenIn("Local-brain build job x, published by the Mac lane on the owner's order.").length >= 3 &&
      forbiddenIn("Cloud lane: inspect this exact head and land only under the current owner requirements and DR-037").length === 2 &&
      forbiddenIn("The route refused any file classified OWNER_RESERVED, DECISION_PATH or SAFETY_MACHINERY").length === 3);
    check("(public text) a multi-line title cannot smuggle a second paragraph into the commit", publicationCommitMessage("a\n\nb") === "a");
    const wrongBody = metadata.privacyRequest ? JSON.parse(JSON.stringify(metadata.privacyRequest)) : undefined;
    if (wrongBody) wrongBody.exports = wrongBody.exports.map((item) => item.source === "metadata/body.md" ? { ...item, sha256: "0".repeat(64) } : item);
    grantFixturePrivacy("jmetadata", wrongBody);
    let metadataBlocked = false;
    try { await run({ job: "jmetadata", db, repo, publish: true, activationSha256, log: quiet }); }
    catch (e) { metadataBlocked = e instanceof Refusal; }
    check("(privacy) mismatched public metadata clearance refuses before push", metadataBlocked && scratchGitOk(repo, ["ls-remote", "origin", "refs/heads/brain/job-jmetadata"]) === "");
    // The reviewed base: what may and may not have happened on mainline since the review.
    const moveMainline = (message, change, ...flags) => {
      change();
      scratchGitOk(seed, ["add", "-A"]);
      scratchGitOk(seed, ["commit", "-q", "-m", message, ...flags]);
      scratchGitOk(seed, ["push", "-q", "--force", origin, BASE]);
    };
    const reviewed = async (id) => { const d = await run({ job: id, db, repo, log: quiet }); grantFixturePrivacy(id, d.privacyRequest); return d; };
    const absent = (id) => scratchGitOk(repo, ["ls-remote", "origin", `refs/heads/brain/job-${id}`]) === "";
    const moved = await reviewed("jmovedbase");
    moveMainline("an unrelated file", () => writeFileSync(join(seed, "docs/unrelated.md"), "unrelated\n"));
    let movedResult = null;
    scannerFixture.sourceLimits = [];
    try { movedResult = await run({ job: "jmovedbase", db, repo, publish: true, activationSha256, log: quiet }); }
    catch (e) { if (!(e instanceof Refusal)) throw e; }
    const publishLimits = scannerFixture.sourceLimits;
    check("(reviewed base) an unrelated merge after the review still publishes the exact reviewed commit on its reviewed base",
      movedResult?.pushed === true && movedResult.publishedHead === moved.publishedHead && movedResult.publishedTree === moved.publishedTree &&
      movedResult.replayBase === moved.replayBase && movedResult.replayBase !== scratchGitOk(seed, ["rev-parse", "HEAD"]).trim());
    scannerFixture.sourceLimits = [];
    await listReview(db, { notBefore: "2026-11-06T16:40:00Z" });
    await listPreparation(db, { notBefore: "2026-11-06T16:40:00Z" });
    check("(source limit) every clearance read of a publication waits 35 s; both listings keep 5 s",
      publishLimits.length === 3 && publishLimits.every((l) => l.curl === 35 && l.process === 40) &&
      scannerFixture.sourceLimits.length > 1 && scannerFixture.sourceLimits.every((l) => l.curl === 5 && l.process === 6));
    delete scannerFixture.sourceLimits;
    const foreign = await run({ job: "jforeignurl", db, repo, log: quiet });
    grantFixturePrivacy("jforeignurl", foreign.privacyRequest);
    rmSync(join(origin, "hooks", "post-receive")); // This push opens no merge request: unknown, never guessed.
    let foreignRefused = false;
    try { await run({ job: "jforeignurl", db, repo, publish: true, activationSha256, log: quiet }); }
    catch (e) { foreignRefused = e instanceof Refusal; }
    check("(security) a push that opened no merge request is refused, not reported", foreignRefused);
    await reviewed("jownfile");
    moveMainline("one of the build's files", () => writeFileSync(join(seed, "docs/x.md"), "ONE\nORIGIN\nthree\n"));
    await refused("(reviewed base) mainline changed one of the build's files", { job: "jownfile", db, repo, publish: true, activationSha256 }, "mainline changed a file of this build after its review");
    check("(reviewed base) that refusal pushes nothing", absent("jownfile"));
    moveMainline("restored", () => writeFileSync(join(seed, "docs/x.md"), "one\nORIGIN\nthree\n"));
    await reviewed("jrewritten");
    moveMainline("the same content as another commit", () => {}, "--amend");
    await refused("(reviewed base) a base that is not on mainline", { job: "jrewritten", db, repo, publish: true, activationSha256 }, "the reviewed base is not on the fetched mainline");
    check("(reviewed base) that refusal pushes nothing either", absent("jrewritten"));
    const refusedBase = (...a) => { try { replayStart(repo, ...a); return false; } catch (e) { return e instanceof Refusal; } };
    const mainNow = scratchGitOk(seed, ["rev-parse", "HEAD"]).trim();
    check("(reviewed base) only exact, known commits are accepted", refusedBase("HEAD", null, []) && refusedBase(mainNow, BASE, []) && refusedBase(mainNow, "f".repeat(40), []) &&
      replayStart(repo, mainNow, null, []) === mainNow && replayStart(repo, mainNow, mainNow, ["docs/x.md"]) === mainNow);

    // A relative hooks path, with a temporary folder that is reached through a link.
    const linkedTmp = join(root, "linked-tmp"), priorTmp = process.env.TMPDIR;
    mkdirSync(join(root, "real-tmp"));
    symlinkSync(join(root, "real-tmp"), linkedTmp);
    let relativeHook = null;
    const hookState = [GIT_EXTRA, scannerFixture.enforceOrdinaryHookChecks, scannerFixture.toolPath];
    try {
      process.env.TMPDIR = linkedTmp;
      scratchGitOk(canonical, ["config", "core.hooksPath", ".githooks"]);
      const wt = join(scratchFolder(), "wt");
      scratchGitOk(canonical, ["worktree", "add", "-q", "--detach", wt, "HEAD"]);
      mkdirSync(join(wt, ".githooks"), { recursive: true });
      writeFileSync(join(wt, ".githooks/pre-push"), readFileSync(join(REPO, ".githooks/pre-push")), { mode: 0o700 });
      GIT_EXTRA = [];
      scannerFixture.enforceOrdinaryHookChecks = true;
      scannerFixture.toolPath = trustedHookBin;
      try { relativeHook = ordinaryHooks(wt, canonical); } catch (e) { if (!(e instanceof Refusal)) throw e; }
      check("(hooks) a relative hooks path passes in a scratch folder reached through a link", relativeHook?.[1] === `core.hooksPath=${join(wt, ".githooks")}` && run.toString().includes("const scratch = scratchFolder();"));
    } finally {
      [GIT_EXTRA, scannerFixture.enforceOrdinaryHookChecks, scannerFixture.toolPath] = hookState;
      if (priorTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = priorTmp;
    }

    // A real local service that answers late. It runs in its own process, because the check blocks this one.
    const lateServer = spawn(process.execPath, ["-e", `require("node:http").createServer((q, s) => { const id = new URL(q.url, "http://x").searchParams.get("id");
      if (id === "broken") { s.statusCode = 500; return s.end("PRIVATE-DETAIL"); } setTimeout(() => s.end(JSON.stringify({ id })), id === "late" ? 7000 : 0); })
      .listen(0, "127.0.0.1", function () { console.log(this.address().port); });`], { stdio: ["ignore", "pipe", "ignore"] });
    try {
      const port = await new Promise((ok, no) => { lateServer.stdout.once("data", (d) => ok(String(d).trim())); lateServer.once("exit", () => no(new Error("the late server did not start"))); });
      scannerFixture.sourceOrigin = "http://127.0.0.1:" + port;
      const ask = (id, limit) => { try { return verifyCurrentContainedSource(id, "0".repeat(64), limit).id; } catch (e) { return e instanceof FixedReason ? e.message : "unexpected"; } };
      check("(source limit) an answer after 7 s is accepted for a publication", ask("late", PUBLISH_SOURCE_LIMIT) === "late");
      const began = Date.now(), listing = ask("late", LISTING_SOURCE_LIMIT), took = Date.now() - began;
      check("(source limit) a listing stops at 5 s, with the fixed text", listing === "current contained source check timed out" && took >= 4500 && took < 6900);
      check("(source limit) the process limit gives the same fixed text", ask("late", { curl: 60, process: 1 }) === "current contained source check timed out");
      check("(source limit) a failed answer gives the other fixed text and none of its content", ask("broken", LISTING_SOURCE_LIMIT) === "current contained source check is unavailable");
      check("(source limit) a prompt answer passes a listing", ask("prompt") === "prompt");
    } finally { delete scannerFixture.sourceOrigin; lateServer.kill(); }
    const H = "a".repeat(40), other = "b".repeat(40);
    check("(readback) exactly one request ref at the published head names the merge request", mergeRequestFor(`${H}\trefs/merge-requests/7/head\n${other}\trefs/merge-requests/8/head\n`, H) === MERGE_REQUEST_BASE + "7");
    check("(readback) none, two, or a ref of another shape is unknown", mergeRequestFor("", H) === null && mergeRequestFor(`${H}\trefs/merge-requests/7/head\n${H}\trefs/merge-requests/9/head\n`, H) === null && mergeRequestFor(`${H}\trefs/merge-requests/7/merge\n${H}\trefs/heads/x\n${H}\trefs/merge-requests/07/head\n`, H) === null);
    let optionRefused = 0;
    for (const bad of ["a\\b", "a\rb", "", "a\0b", null]) { try { pushOptionValue(bad); } catch (e) { if (e instanceof Refusal) optionRefused++; } }
    check("(push options) a line break is escaped; a backslash, carriage return, NUL or empty text is refused", pushOptionValue("a\nb\n") === "a\\nb\\n" && optionRefused === 5);
    let longRefused = false;
    try { pushOptionValue("x".repeat(60001)); } catch (e) { longRefused = e instanceof Refusal; }
    check("(push options) text Git could not carry in one option line is refused; text within the bound passes", longRefused && pushOptionValue("x".repeat(60000)).length === 60000);
    check("(readback) a branch named like a request ref is not a request", mergeRequestFor(`${H}\trefs/heads/refs/merge-requests/7/head\n`, H) === null);
    check("(paths) a backtick in a file name is refused", safePath("docs/`x`.md") === false && safePath("docs/x.md") === true);
    check("(*) no scratch worktrees left registered", scratchGitOk(repo, ["worktree", "list"]).split("\n").length === 1);
    check("(auto) real export crossed synthetic external scanner boundary", scannerFixture.calls >= 4);
  } finally { SELF_TEST_SCANNER = null; rmSync(root, { recursive: true, force: true }); }
  if (pass !== total) { console.error(`self-test FAILED (${pass}/${total})`); process.exit(1); }
  console.log(`self-test passed (${pass}/${total})`);
}

if (isMainModule(process.argv[1], import.meta.url)) {
  const a = process.argv.slice(2);
  const opt = (n) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
  try {
    const activationOption = a.filter((flag) => flag === "--activation-sha256").length;
    const activationSha256 = opt("--activation-sha256");
    if (a.some((flag) => flag === "--forge" || flag.startsWith("--forge="))) refuse("publication forge must come from activation custody");
    if (activationOption && (activationOption !== 1 || !a.includes("--job") ||
        !/^[0-9a-f]{64}$/.test(activationSha256 ?? "") ||
        ["--list-review", "--list-prepare", "--self-test", "--qualify-scanner"].some((flag) => a.includes(flag)))) {
      refuse("--activation-sha256 requires one publication job and a sha256 digest");
    }
    if (a.includes("--list-status-json") && (!a.includes("--list-review") || !opt("--not-before")
        || ["--job", "--publish", "--list-prepare", "--self-test", "--qualify-scanner"].some((flag) => a.includes(flag)))) refuse("--list-status-json requires a separate fresh review listing");
    if (a.includes("--qualify-scanner")) qualifyScanner(a);
    else if (a.includes("--self-test")) await selfTest();
    else if (a.includes("--list-prepare")) {
      if (a.includes("--publish") || a.includes("--list-review") || a.includes("--job")) refuse("--list-prepare is a separate read-only action");
      if (!opt("--not-before") || opt("--not-before").startsWith("--")) refuse("--list-prepare requires an explicit --not-before cutover");
      for (const id of await listPreparation(opt("--db") ?? DEFAULT_DB, { notBefore: opt("--not-before") })) console.log(id);
    }
    else if (a.includes("--list-review")) {
      if (a.includes("--not-before") && !opt("--not-before")) refuse("--not-before requires a timezone-bearing timestamp");
      const withheld = [];
      let jobs;
      try {
        jobs = await listReview(opt("--db") ?? DEFAULT_DB, { notBefore: opt("--not-before"), withheld });
      } catch (e) {
        // A refusal keeps its own report below. Anything else is unexpected and its text can carry a path:
        // print one fixed line and keep the same failing status the tick already treats as a failed listing.
        if (e instanceof Refusal) throw e;
        console.error(LIST_REVIEW_UNEXPECTED);
        process.exit(1);
      }
      if (a.includes("--list-status-json")) {
        // The tick needs a count, never private diagnostics or withheld identities.
        console.log(JSON.stringify({ format: "signalgrid-brain-job-list/v1", jobs, withheldCount: withheld.length }));
      } else {
        // stdout stays the id list; the reason a fresh job is withheld goes to stderr.
        for (const id of jobs) console.log(id);
        for (const [id, why] of withheld) console.error(`withheld ${id}: ${why}`); // Same text as withheldLine; kept inline for the tick fixture that runs this block alone.
      }
    }
    else if (a.includes("--not-before")) refuse("--not-before applies only to the read-only listing actions");
    else await run({ job: opt("--job"), db: opt("--db") ?? DEFAULT_DB, publish: a.includes("--publish"), activationSha256 });
  } catch (e) {
    console.error(e instanceof Refusal ? `REFUSED: ${e.message}` : `ERROR: ${e.message}`);
    process.exit(1);
  }
}
