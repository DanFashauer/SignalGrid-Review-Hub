#!/usr/bin/env node
// migrate-forge-state.mjs — convert the GitHub-era data on the owner's Mac for the GitLab forge,
// and ONLY what the repo can prove is safe to convert mechanically. Run by the Mac, never by CI.
// THE MOVE IS OVER: GitHub is the main copy, so the command refuses --apply with exit 1. The dry run, --restore and
// --self-test stay; the self-test still exercises the apply code on its own fixtures.
//
//   node scripts/mac/migrate-forge-state.mjs [--checkout <dir>]... [--lane-records <dir>] [--state-dir <dir>]
//        [--brain-state <dir>] [--rules <file>]... [--map <file>]            DRY RUN (default): prints a plan, changes nothing
//   ... --apply --backup-dir <dir outside every git tree> --stamp <UTC stamp> [--no-strict]   REFUSED (see above)
//   node scripts/mac/migrate-forge-state.mjs --restore <restore-manifest.json>
//   node scripts/mac/migrate-forge-state.mjs --self-test
//
// What is CONVERTED (rule git-origin/v1): `remote.origin.url` of each --checkout, from a GitHub form of this project to the
// canonical GitLab SSH URL the publisher demands, and any GitHub `pushurl` removed. Rule json-issue-fields/v1 converts a JSON
// store ONLY when the caller supplies a descriptor for it (shape declared explicitly, never inferred), issue numbers go
// through docs/agent/forge-issue-map.json and an unmapped number leaves the whole record untouched and is reported.
// The brain's own stores (public-ready-issue-intake, public-ready-issue-refile, autonomous-intake, any ledger.json,
// brain-memory) are keyed by file name: a descriptor aimed at one refuses the whole run, and no flag overrides that.
// What is NEVER rewritten: evidence of past GitHub events (lane receipts and records, brain publication attempts and
// readbacks, custody, clearances, journals, the estate ledger, the brain's autonomy database). They are reported and left.
// There are no clock reads here: the stamp is an argument. Secrets are never opened, printed, moved or copied.
import { createHash } from "node:crypto";
import { chmodSync, closeSync, constants as fsConstants, copyFileSync, existsSync, fstatSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { isMainModule } from "../lib/is-main.mjs";
import { scratchGitOk } from "../lib/scratch-git.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..", "..");
export const CANONICAL_REMOTE = "git@gitlab.com:DanFashauer/signalgrid-review-hub.git";
const GITHUB_SLUG = "DanFashauer/SignalGrid-Review-Hub";
const GITLAB_SLUG = "DanFashauer/signalgrid-review-hub";
const GITHUB_URL = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)DanFashauer\/SignalGrid-Review-Hub(?:\.git)?\/?$/i;
const GITLAB_URLS = new Set([
  "https://gitlab.com/DanFashauer/signalgrid-review-hub", "https://gitlab.com/DanFashauer/signalgrid-review-hub.git",
  CANONICAL_REMOTE, "ssh://git@gitlab.com/DanFashauer/signalgrid-review-hub.git",
]);
const STAMP = /^[0-9]{8}T[0-9]{6}Z$/;
// Anything whose name or place says secret is skipped by name only, never opened.
const SECRET_PATH = /(?:token|secret|credential|passw|\.pem$|\.p12$|id_rsa|id_ed25519|keychain|\.netrc|(?:^|[\/\\])\.ssh[\/\\]|[\/\\]\.config[\/\\](?:gh|signalgrid)[\/\\]|[\/\\]Keychains?[\/\\])/i;
const SECRET_BODY = /(?:gh[pousr]_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|xox[abp]-[A-Za-z0-9-]{10,}|sk-[A-Za-z0-9]{20,})/;
// Receipts, journals and other evidence of a past GitHub event: no descriptor may point a conversion at these.
const EVIDENCE_PATH = /(?:lane-records|submission|brain-publications|[\/\\]attempts[\/\\]|attempts$|readback|receipt|journal|terminal|\.sg-|custody|clearance|stdout\.raw|estate-attempts|autonomy\.sqlite)/i;
// The brain's own stores. It derives the issue number from the FILE NAME and refuses a receipt whose inner issue_number
// differs; the old `<n>-intent.json` is what stops an old issue being taken in again; GitLab-era records already carry a
// `gitlab-` name prefix, so old and new never collide. Not converted, not archived, and no flag overrides this.
const PROTECTED_NAMES = ["public-ready-issue-intake", "public-ready-issue-refile", "autonomous-intake", "ledger.json", "brain-memory"];
const isProtectedName = (n) => PROTECTED_NAMES.includes(n.toLowerCase()) || n.toLowerCase().startsWith("brain-memory.");
function refuseProtected(...paths) {
  for (const p of paths) for (const seg of String(p).split(/[\/\\]/)) {
    if (isProtectedName(seg)) throw new Refusal(`descriptor refused: it targets a protected brain store (${seg.toLowerCase()}). These stores are keyed by file name and must stay as they are: never converted, never archived, and no flag overrides this`);
  }
}
const ROOT_ARGS = ["brain-state", "state-dir", "lane-records", "home"];
const sha = (b) => createHash("sha256").update(b).digest("hex");

class Refusal extends Error { constructor(m, code = 2) { super(m); this.code = code; } }

// ---------- output: no absolute paths, no user name ----------
// Every printed line passes through scrub(): a path under a directory the caller passed is shown relative to that
// argument's label, and whatever is left of the home directory or the user name is masked.
const LABELS = new Map();
function label(path, name) { for (const p of new Set([resolve(path), nearestReal(path)])) if (!LABELS.has(p)) LABELS.set(p, name); }
export function scrub(line) {
  let t = String(line);
  for (const [p, name] of [...LABELS].sort((a, b) => b[0].length - a[0].length)) t = t.split(p).join(name);
  for (const h of new Set([homedir(), nearestReal(homedir())])) if (h.length > 1) t = t.split(h).join("<home>");
  let user = ""; try { user = userInfo().username; } catch { /* no passwd entry */ }
  return user ? t.split(`/${user}/`).join("/<user>/") : t;
}

// ---------- path safety ----------
function realUnder(root, p) {
  const r = realpathSync(root), rp = realpathSync(p);
  return rp === r || rp.startsWith(r + sep);
}
// lstat-based read: a symlink anywhere (leaf or parent chain below root) is refused, never followed.
function refuseSymlinks(root, p, opts) {
  if (opts.mutant === "follow-symlink") return;
  const rel = relative(root, p);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Refusal(`path ${p} is outside ${root}`);
  let cur = root;
  if (lstatSync(cur).isSymbolicLink()) throw new Refusal(`root ${root} is a symlink; refusing to follow`);
  for (const part of rel.split(sep).filter(Boolean)) {
    cur = join(cur, part);
    if (lstatSync(cur).isSymbolicLink()) throw new Refusal(`symlink ${cur}; refusing to follow it out of ${root}`);
  }
  if (!realUnder(root, p)) throw new Refusal(`${p} resolves outside ${root}`);
}
function readSafe(root, p, opts, maxBytes = 4 * 1024 * 1024) {
  refuseSymlinks(root, p, opts);
  // One descriptor for the checks and the read (no stat-then-read race): O_NOFOLLOW refuses a final symlink at open,
  // O_NONBLOCK keeps a swapped-in FIFO from hanging the open, and the checks are made on the opened file.
  let fd;
  try { fd = openSync(p, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK); }
  catch (e) { if (["ELOOP", "ENXIO", "EOPNOTSUPP"].includes(e?.code)) throw new Refusal(`${p} is not a regular file`); throw e; }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Refusal(`${p} is not a regular file`);
    if (st.size > maxBytes) throw new Refusal(`${p} exceeds ${maxBytes} bytes`);
    return { raw: readFileSync(fd), mode: st.mode & 0o777 };
  } finally { closeSync(fd); }
}
function nearestReal(p) {
  let cur = resolve(p), tail = [];
  while (!existsSync(cur)) { tail.unshift(basename(cur)); const up = dirname(cur); if (up === cur) break; cur = up; }
  return join(realpathSync(cur), ...tail);
}
// The hosts of every URL in a text, parsed (never matched as a substring): scheme URLs through `new URL`, and the
// scp form `user@host:path` git uses. Lower-cased; an unparsable candidate contributes nothing.
export function urlHosts(text) {
  const hosts = [];
  for (const m of String(text).matchAll(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>\\]+/gi)) {
    try { hosts.push(new URL(m[0]).hostname.toLowerCase()); } catch { /* not a URL */ }
  }
  for (const m of String(text).matchAll(/(?:^|[\s"'=])[A-Za-z0-9._-]+@([A-Za-z0-9.-]+):(?!\/\/)/g)) hosts.push(m[1].toLowerCase());
  return hosts;
}
export const namesGitHubHost = (text) => urlHosts(text).includes("github.com");
// git is asked, never .git parsed by hand: in a worktree `.git` is a file and the configuration lives in the common directory.
function git(dir, args) {
  const env = { ...process.env };
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"]) delete env[k];
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env, timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
}
// Values of a configuration query. git exits 1 for "no such key": that is []. Anything else (timeout included) throws.
function gitConfig(dir, args) {
  try { return git(dir, ["config", ...args]).split("\n").filter(Boolean); } catch (e) { if (e.status === 1) return []; throw e; }
}
function gitTopLevels(dirs) {
  const tops = new Set();
  for (const d of dirs) {
    try { tops.add(realpathSync(git(d, ["rev-parse", "--show-toplevel"]).trim())); } catch { /* not in a git tree */ }
  }
  return tops;
}

// ---------- the issue map ----------
export function loadMap(path) {
  const m = JSON.parse(readFileSync(path, "utf8"));
  if (m.version !== 1 || !Array.isArray(m.entries)) throw new Refusal("issue map: unknown version or shape");
  const byGithub = new Map();
  for (const e of m.entries) {
    if (!Number.isSafeInteger(e.github) || !Number.isSafeInteger(e.gitlab) || e.github < 1 || e.gitlab < 1) throw new Refusal("issue map: bad entry");
    if (byGithub.has(e.github)) throw new Refusal(`issue map: duplicate GitHub number ${e.github}`);
    byGithub.set(e.github, e.gitlab);
  }
  return byGithub;
}

// ---------- rule git-origin/v1 ----------
// Convert [remote "origin"] url (GitHub forms of this project, or non-canonical GitLab forms) to the canonical SSH URL,
// and drop a GitHub pushurl. Anything else is UNRECOGNISED and left alone.
export function planGitOrigin(checkout, opts) {
  const store = `git-origin ${checkout}`;
  // What git itself resolves (worktrees, includes and the user's own configuration included) decides; the file is
  // read only to build the byte-exact edit, and must agree with git or nothing is planned.
  let gitUrls, gitPush, insteadOf, common;
  try {
    if (realpathSync(git(checkout, ["rev-parse", "--show-toplevel"]).trim()) !== realpathSync(checkout)) return { store, notes: ["UNRECOGNISED | not the top of a git work tree"], unrecognised: 1, edits: [] };
    gitUrls = gitConfig(checkout, ["--get-all", "remote.origin.url"]);
    gitPush = gitConfig(checkout, ["--get-all", "remote.origin.pushurl"]);
    insteadOf = gitConfig(checkout, ["--get-regexp", "^url\\..*\\.(push)?insteadof$"]).length;
    common = realpathSync(git(checkout, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim());
  } catch { return { store, notes: ["UNRECOGNISED | git could not read this checkout's configuration (not a git work tree, or git timed out)"], unrecognised: 1, edits: [] }; }
  if (insteadOf) return { store, notes: ["UNRECOGNISED | url insteadOf rewrite present; not touched"], unrecognised: 1, edits: [] };
  const cfgPath = join(common, "config");
  let raw;
  try { ({ raw } = readSafe(common, cfgPath, opts, 256 * 1024)); } catch { return { store, notes: ["UNRECOGNISED | git config file unreadable, a symlink or not a plain file"], unrecognised: 1, edits: [] }; }
  const text = raw.toString("utf8");
  if (text.includes("\r")) return { store, notes: ["UNRECOGNISED | git config file has CR line endings"], unrecognised: 1, edits: [] };
  const lines = text.split("\n");
  const sections = [];
  lines.forEach((l, i) => { const m = /^\s*\[remote "([^"]+)"\]\s*$/.exec(l); if (m) sections.push({ name: m[1], at: i }); });
  const origins = sections.filter((s) => s.name === "origin");
  if (origins.length !== 1) return { store, notes: [`UNRECOGNISED | ${origins.length} [remote "origin"] sections`], unrecognised: 1, edits: [] };
  const start = origins[0].at, end = lines.findIndex((l, i) => i > start && /^\s*\[/.test(l));
  const stop = end === -1 ? lines.length : end;
  const urlIdx = [], pushIdx = [];
  for (let i = start + 1; i < stop; i++) {
    const m = /^(\s*)(url|pushurl)\s*=\s*(.*?)\s*$/i.exec(lines[i]);
    if (m) (m[2].toLowerCase() === "url" ? urlIdx : pushIdx).push({ i, indent: m[1], value: m[3] });
  }
  if (urlIdx.length !== 1) return { store, notes: [`UNRECOGNISED | ${urlIdx.length} url lines in origin`], unrecognised: 1, edits: [] };
  const url = urlIdx[0].value;
  if (gitUrls.join("\n") !== url || gitPush.join("\n") !== pushIdx.map((p) => p.value).join("\n")) return { store, notes: ["UNRECOGNISED | the origin url or pushurl git resolves is not the one written in the git config file (include, quoting or another configuration file)"], unrecognised: 1, edits: [] };
  const urlKnown = GITHUB_URL.test(url) || GITLAB_URLS.has(url);
  if (!urlKnown) return { store, notes: ["UNRECOGNISED | origin url is not a known form of this project (another repository?)"], unrecognised: 1, edits: [] };
  const badPush = pushIdx.filter((p) => GITHUB_URL.test(p.value));
  const otherPush = pushIdx.filter((p) => !GITHUB_URL.test(p.value) && p.value !== CANONICAL_REMOTE);
  if (otherPush.length) return { store, notes: ["UNRECOGNISED | pushurl is not a known form of this project"], unrecognised: 1, edits: [] };
  if (url === CANONICAL_REMOTE && !badPush.length) return { store, notes: ["NO-OP | origin already canonical GitLab (already converted)"], unrecognised: 0, edits: [] };
  const drop = new Set(badPush.map((p) => p.i));
  const out = [];
  lines.forEach((l, i) => { if (drop.has(i)) return; out.push(i === urlIdx[0].i ? `${urlIdx[0].indent}url = ${CANONICAL_REMOTE}` : l); });
  const after = Buffer.from(out.join("\n"));
  const kind = GITHUB_URL.test(url) ? "GitHub" : "non-canonical GitLab";
  return { store, notes: [`CONVERT | origin url (${kind} form) -> canonical GitLab SSH${badPush.length ? `; ${badPush.length} GitHub pushurl line(s) removed` : ""}`], unrecognised: 0,
    edits: [{ kind: "edit", root: common, path: cfgPath, before: raw, after, rule: "git-origin/v1" }] };
}

// ---------- evidence stores: inventory only, never rewritten ----------
function listNames(dir) { try { return readdirSync(dir); } catch { return null; } }
export function planLaneRecords(dir, opts) {
  const store = `lane-records ${dir}`;
  const names = listNames(dir);
  if (!names) return { store, notes: ["ABSENT | directory not present"], unrecognised: 0, edits: [] };
  const subs = names.filter((n) => /\.submission\.json$/.test(n) || /^\.sg-heartbeat-.*submission\.json$/.test(n));
  let github = 0, other = 0, secrets = 0;
  const edits = [];
  for (const n of subs) {
    const p = join(dir, n);
    if (SECRET_PATH.test(p)) { secrets++; continue; }
    try {
      const { raw } = readSafe(dir, p, opts, 1024 * 1024);
      const j = JSON.parse(raw.toString("utf8"));
      if (typeof j.repository === "string" && j.repository.toLowerCase() === GITHUB_SLUG.toLowerCase()) {
        github++;
        // Deliberately NOT converted. (The rewrite-receipt mutant proves the self-test catches a converter that does.)
        if (opts.mutant === "rewrite-receipt") edits.push({ kind: "edit", root: dir, path: p, before: raw, after: Buffer.from(raw.toString("utf8").replace(GITHUB_SLUG, GITLAB_SLUG)), rule: "MUTANT" });
      } else other++;
    } catch { other++; }
  }
  return { store, unrecognised: 0, edits, notes: [`LEAVE | ${names.length} entries; ${github} submission(s) naming the GitHub repository, ${other} other; ${secrets} secret-named skipped. Evidence of past GitHub events, hash-bound and dev/ino-bound: never rewritten, never moved (a pending attempt keeps the GitLab tick in a deliberate READBACK-ONLY hold until the owner registers GitLab delivery)`] };
}
export function planStateDir(dir, opts) {
  const store = `state-dir ${dir}`;
  const notes = []; let present = false;
  const pub = join(dir, "brain-publications");
  if (listNames(pub)) {
    present = true;
    const attempts = listNames(join(pub, "attempts")) ?? [];
    let gh = 0;
    for (const a of attempts) {
      const f = join(pub, "attempts", a, "readback.json");
      try { const { raw } = readSafe(pub, f, opts, 1024 * 1024); if (namesGitHubHost(raw.toString("utf8"))) gh++; } catch { /* absent or refused: not counted */ }
    }
    notes.push(`LEAVE | brain-publications: ${attempts.length} attempt dir(s), ${gh} readback(s) naming github.com; the custody anchor pins their dev/ino and the tick reads them as CONSUMED; activation.json is owner-reissued (print, write, re-seal)`);
  }
  const ledger = join(dir, "estate-attempts.jsonl");
  if (existsSync(ledger)) {
    present = true;
    try {
      const { raw } = readSafe(dir, ledger, opts, 64 * 1024 * 1024);
      const first = raw.toString("utf8").split("\n", 1)[0];
      const h = JSON.parse(first);
      notes.push(`LEAVE | estate-attempts.jsonl: header repo=${h.repo === GITHUB_SLUG ? "GitHub slug" : "other"}, ${raw.toString("utf8").split("\n").filter(Boolean).length - 1} record(s); PR numbers are GitHub numbers; estate-queue.mjs still checks this header against its GitHub slug`);
    } catch { notes.push("NOT-COVERED | estate-attempts.jsonl present but header unreadable"); }
  }
  if (!present) notes.push("ABSENT | no brain-publications or estate ledger");
  return { store, notes, unrecognised: 0, edits: [] };
}
const BRAIN_COVERAGE = [
  ["public-ready-issue-intake", "LEAVE | keyed by file name (the brain reads the issue number from the name); GitLab-era records already use a gitlab- prefix; a --rules descriptor aimed here is refused"],
  ["public-ready-issue-refile", "LEAVE | keyed by file name; a --rules descriptor aimed here is refused"],
  ["autonomous-intake", "LEAVE | holds private notes: never read; a --rules descriptor aimed here is refused"],
  ["merge-queue.json", "NOT-COVERED | GitHub snapshot of 2026-11-28 per the Mac; shape not provable; point-in-time, ARCHIVE by the owner"],
  ["github-workbench", "NOT-COVERED | GitHub-era by name; shape not provable"],
  ["autonomy.sqlite3", "LEAVE | the publisher filters repo='SignalGrid-Review-Hub' (brain-proposal-pr.mjs:225,1193): rewriting the column to the GitLab spelling makes it refuse every job"],
];
export function planBrainState(dir) {
  const store = `brain-state ${dir}`;
  const names = listNames(dir);
  if (!names) return { store, notes: ["ABSENT | directory not present"], unrecognised: 0, edits: [] };
  const notes = [];
  for (const [n, why] of BRAIN_COVERAGE) if (names.includes(n)) notes.push(`${n}: ${why} (name only, contents not read)`);
  return { store, notes: notes.length ? notes : ["NOT-COVERED | none of the known brain stores present"], unrecognised: 0, edits: [] };
}

// ---------- rule json-issue-fields/v1 (descriptor supplied by the Mac, shape declared, never inferred) ----------
function ptrGet(o, ptr) { let c = o; for (const k of ptr.split("/").slice(1)) { if (c === null || typeof c !== "object" || Array.isArray(c) || !Object.hasOwn(c, k)) return { ok: false }; c = c[k]; } return { ok: true, value: c }; }
function ptrSet(o, ptr, v) { const ks = ptr.split("/").slice(1); let c = o; for (const k of ks.slice(0, -1)) c = c[k]; c[ks.at(-1)] = v; }
const PTR = /^(?:\/[A-Za-z0-9_-]+)+$/;
export function validateDescriptor(d) {
  const bad = (m) => { throw new Refusal(`descriptor refused: ${m}`); };
  if (d?.version !== 1 || d.rule !== "json-issue-fields/v1") bad("unknown version or rule");
  if (!ROOT_ARGS.includes(d.rootArg)) bad("rootArg must be one of " + ROOT_ARGS.join(", "));
  if (typeof d.dir !== "string" || d.dir.split(/[\/\\]/).includes("..") || isAbsolute(d.dir)) bad("dir must be relative with no ..");
  if (typeof d.filePattern !== "string") bad("filePattern missing");
  let re; try { re = new RegExp(d.filePattern); } catch { bad("filePattern is not a regular expression"); }
  refuseProtected(d.dir);
  const literal = d.filePattern.replace(/\\(.)/g, "$1").toLowerCase();
  for (const n of PROTECTED_NAMES) if (literal.includes(n) || re.test(n)) refuseProtected(n);
  if (!["convert", "archive"].includes(d.action)) bad("action must be convert or archive");
  const m = d.marker;
  if (!m || !PTR.test(m.pointer ?? "") || typeof m.github !== "string" || typeof m.gitlab !== "string") bad("marker needs pointer, github and gitlab values");
  if (d.action === "convert") { if (!Array.isArray(d.issueFields) || !d.issueFields.length || !d.issueFields.every((p) => PTR.test(p))) bad("convert needs issueFields pointers"); }
  if (d.rootArg === "lane-records" || EVIDENCE_PATH.test(`${d.dir}/${d.filePattern}`) || EVIDENCE_PATH.test(d.dir)) bad("descriptor points at an evidence store (receipt, journal, attempt, readback, custody, clearance, ledger); those are never rewritten or moved");
  if (SECRET_PATH.test(`${d.dir}/${d.filePattern}`)) bad("descriptor points at a secret-named path");
  return re;
}
export function planDescriptor(d, roots, map, opts) {
  const re = validateDescriptor(d);
  const store = `rule ${d.store ?? d.dir} (${d.rootArg}/${d.dir}, ${d.action})`;
  const root = roots[d.rootArg];
  if (!root) return { store, notes: [`ABSENT | --${d.rootArg} not given`], unrecognised: 0, edits: [] };
  const dir = join(root, d.dir);
  refuseProtected(dir, nearestReal(dir));
  const names = listNames(dir);
  if (!names) return { store, notes: ["ABSENT | directory not present"], unrecognised: 0, edits: [] };
  const edits = [], notes = [];
  const tally = { convert: 0, archive: 0, already: 0, unmapped: 0, unrecognised: 0, secret: 0, unmatched: 0 };
  const unmappedList = [];
  for (const n of names.sort()) {
    const p = join(dir, n);
    if (SECRET_PATH.test(p)) { tally.secret++; notes.push(`SKIPPED-SECRET | ${n} (name only)`); continue; }
    if (!re.test(n)) { tally.unmatched++; continue; }
    refuseProtected(n);
    let raw, mode;
    try { ({ raw, mode } = readSafe(root, p, opts, 2 * 1024 * 1024)); } catch (e) { tally.unrecognised++; notes.push(`UNRECOGNISED | ${n}: ${e.message}`); continue; }
    if (opts.mutant !== "read-secret" && SECRET_BODY.test(raw.toString("utf8"))) { tally.secret++; notes.push(`SKIPPED-SECRET | ${n} (content matched a credential pattern; not parsed, not copied)`); continue; }
    let j, text = raw.toString("utf8");
    try { j = JSON.parse(text); } catch { tally.unrecognised++; notes.push(`UNRECOGNISED | ${n}: not JSON`); continue; }
    const indent = text.startsWith("{\n") ? 2 : text.startsWith("{") ? 0 : -1;
    const nl = text.endsWith("\n") ? "\n" : "";
    if (indent < 0 || JSON.stringify(j, null, indent || undefined) + nl !== text) { tally.unrecognised++; notes.push(`UNRECOGNISED | ${n}: bytes would not round-trip (format not recognised)`); continue; }
    const mk = ptrGet(j, d.marker.pointer);
    if (!mk.ok || typeof mk.value !== "string") { tally.unrecognised++; notes.push(`UNRECOGNISED | ${n}: marker ${d.marker.pointer} absent`); continue; }
    if (mk.value === d.marker.gitlab) { tally.already++; continue; }
    if (mk.value.toLowerCase() !== d.marker.github.toLowerCase()) { tally.unrecognised++; notes.push(`UNRECOGNISED | ${n}: marker value is neither the GitHub nor the GitLab repository`); continue; }
    if (d.action === "archive") { tally.archive++; edits.push({ kind: "archive", root, path: p, before: raw, after: null, rule: "json-issue-fields/v1" }); continue; }
    const next = structuredClone(j); let allMapped = true; const miss = [];
    for (const f of d.issueFields) {
      const v = ptrGet(j, f);
      if (!v.ok || !Number.isSafeInteger(v.value)) { allMapped = false; miss.push(`${f}=absent-or-non-integer`); continue; }
      let to = map.get(v.value);
      if (to === undefined && opts.mutant === "guess-unmapped") to = v.value; // MUTANT: guess
      if (to === undefined) { allMapped = false; miss.push(`${f}=${v.value}`); continue; }
      ptrSet(next, f, to);
    }
    if (!allMapped) { tally.unmapped++; unmappedList.push(`${n} (${miss.join(", ")})`); continue; }
    ptrSet(next, d.marker.pointer, d.marker.gitlab);
    tally.convert++;
    edits.push({ kind: "edit", root, path: p, before: raw, after: Buffer.from(JSON.stringify(next, null, indent || undefined) + nl), rule: "json-issue-fields/v1", mode });
  }
  notes.unshift(`${d.action.toUpperCase()} | ${tally.convert + tally.archive} record(s) planned, ${tally.already} already GitLab (no-op), ${tally.unmapped} UNMAPPED (left untouched), ${tally.unrecognised} UNRECOGNISED, ${tally.secret} secret skipped, ${tally.unmatched} not matched by the rule`);
  for (const u of unmappedList) notes.push(`UNMAPPED | ${u}: no entry in the issue map; never guessed`);
  return { store, notes, unrecognised: tally.unrecognised + tally.unmapped, edits };
}

// ---------- backup / apply / restore ----------
function writeNew(path, data, mode = 0o600) { writeFileSync(path, data, { flag: "wx", mode }); const fd = openSync(path, "r"); try { fsyncSync(fd); } finally { closeSync(fd); } }
export function makeBackup(edits, backupDir, stamp, refuseInside, opts) {
  if (!backupDir || !STAMP.test(stamp ?? "")) throw new Refusal("--apply needs --backup-dir and --stamp YYYYMMDDTHHMMSSZ");
  const target = nearestReal(backupDir);
  for (const top of refuseInside) if (target === top || target.startsWith(top + sep)) throw new Refusal(`backup directory ${backupDir} is inside ${top}; it must be outside every git tree and every converted root`, 4);
  const dir = join(target, stamp);
  const manifest = { version: 1, stamp, entries: [] };
  if (opts.mutant === "no-backup") return { dir, manifestPath: join(dir, "restore-manifest.json"), manifest: { ...manifest, entries: edits.map((e, i) => ({ id: i, path: e.path, kind: e.kind, backup: null, beforeSha256: sha(e.before), afterSha256: e.after ? sha(e.after) : null })) } };
  mkdirSync(join(dir, "files"), { recursive: true, mode: 0o700 });
  edits.forEach((e, i) => {
    const id = String(i).padStart(4, "0");
    const bpath = join(dir, "files", id);
    writeNew(bpath, e.before);
    if (!readFileSync(bpath).equals(e.before) || !readFileSync(e.path).equals(e.before)) throw new Refusal(`backup of ${e.path} did not read back identically; nothing changed`, 4);
    manifest.entries.push({ id: i, path: e.path, display: scrub(e.path), kind: e.kind, backup: `files/${id}`, beforeSha256: sha(e.before), afterSha256: e.after ? sha(e.after) : null, mode: lstatSync(e.path).mode & 0o777, rule: e.rule });
  });
  const mp = join(dir, "restore-manifest.json");
  writeNew(mp, JSON.stringify(manifest, null, 2) + "\n");
  if (JSON.parse(readFileSync(mp, "utf8")).entries.length !== edits.length) throw new Refusal("manifest did not read back", 4);
  return { dir, manifestPath: mp, manifest };
}
function replaceFile(path, data, mode) {
  const tmp = join(dirname(path), `.${basename(path)}.migrate-${sha(data).slice(0, 12)}.tmp`);
  writeNew(tmp, data, mode);
  renameSync(tmp, path);
}
export function applyEdits(edits, opts) {
  for (const e of edits) {
    refuseSymlinks(e.root, e.path, opts);
    if (!readFileSync(e.path).equals(e.before)) throw new Refusal(`${e.path} changed since the plan; nothing further applied`, 5);
    if (e.kind === "archive") unlinkSync(e.path);
    else replaceFile(e.path, e.after, lstatSync(e.path).mode & 0o777);
  }
  for (const e of edits) {
    if (e.kind === "archive" ? existsSync(e.path) : !readFileSync(e.path).equals(e.after)) throw new Refusal(`post-apply check failed for ${e.path}`, 5);
  }
}
export function restore(manifestPath, say) {
  const mdir = dirname(resolve(manifestPath));
  label(mdir, "<backup>");
  const out = (l) => say(scrub(l));
  const m = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (m.version !== 1 || !Array.isArray(m.entries)) throw new Refusal("restore manifest: unknown version", 4);
  const todo = [];
  const name = (e) => e.display ?? `entry ${e.id}`;
  for (const e of m.entries) {
    if (!e.backup) throw new Refusal(`entry ${e.id} has no backup copy; cannot restore`, 4);
    const b = readFileSync(join(mdir, e.backup));
    if (sha(b) !== e.beforeSha256) throw new Refusal(`backup copy ${e.backup} fails its hash`, 4);
    let cur = null; try { cur = readFileSync(e.path); } catch { /* removed (archived) */ }
    const now = cur ? sha(cur) : null;
    if (now === e.beforeSha256) { out(`restore | ${name(e)} already original (no-op)`); continue; }
    if (now !== e.afterSha256) throw new Refusal(`${name(e)} is neither the original nor the converted bytes; refusing to overwrite later changes`, 4);
    todo.push([e, b]);
  }
  for (const [e, b] of todo) { replaceFile(e.path, b, e.mode ?? 0o600); out(`restore | ${name(e)} restored`); }
  return 0;
}

// ---------- orchestration ----------
export function execute(a, say, mutant = null) {
  const opts = { mutant };
  const out = (l) => say(scrub(l));
  LABELS.clear();
  label(REPO_ROOT, "<repo>");
  a.checkouts.forEach((c, i) => label(c, `<checkout ${i + 1}>`));
  a.rules.forEach((r, i) => label(r, `<rules ${i + 1}>`));
  for (const k of [...ROOT_ARGS, "map", "backup-dir"]) if (a[k]) label(a[k], `<${k}>`);
  const map = loadMap(a.map ?? join(REPO_ROOT, "docs", "agent", "forge-issue-map.json"));
  const roots = {};
  for (const r of ROOT_ARGS) if (a[r]) roots[r] = resolve(a[r]);
  roots["state-dir"] ??= undefined;
  const plans = [];
  a.checkouts.forEach((c, i) => { const p = planGitOrigin(resolve(c), opts); for (const e of p.edits) label(e.root, `<checkout ${i + 1} git dir>`); plans.push(p); });
  if (a["lane-records"]) plans.push(planLaneRecords(resolve(a["lane-records"]), opts));
  if (a["state-dir"]) plans.push(planStateDir(resolve(a["state-dir"]), opts));
  if (a["brain-state"]) plans.push(planBrainState(resolve(a["brain-state"])));
  for (const f of a.rules) plans.push(planDescriptor(JSON.parse(readFileSync(f, "utf8")), roots, map, opts));
  if (!plans.length) throw new Refusal("nothing to plan: give --checkout, --lane-records, --state-dir, --brain-state or --rules");
  const edits = plans.flatMap((p) => p.edits);
  const unrecognised = plans.reduce((n, p) => n + p.unrecognised, 0);
  out(`forge-state migration plan (${a.apply ? "APPLY" : "DRY RUN"}), issue map ${map.size} entries`);
  for (const p of plans) for (const n of p.notes) out(`${p.store} | ${n}`);
  out(`summary | ${edits.length} change(s) planned, ${unrecognised} UNRECOGNISED/UNMAPPED. Evidence stores (receipts, journals, attempts, ledgers) are reported and left, never rewritten to look like GitLab events.`);
  if (!a.apply && mutant !== "dry-run-writes") { out("dry run: nothing was changed"); return 0; }
  if (a.strict && unrecognised > 0) { out(`refused | strict: ${unrecognised} UNRECOGNISED/UNMAPPED record(s); nothing changed (--no-strict applies only the recognised subset)`); return 3; }
  if (!edits.length) { out("no-op | nothing to change; already converted"); return 0; }
  const inside = new Set([...gitTopLevels([REPO_ROOT, ...a.checkouts.map((c) => resolve(c)), ...edits.map((e) => dirname(e.root))])]);
  for (const e of edits) inside.add(nearestReal(e.root));
  for (const r of Object.values(roots)) if (r) inside.add(nearestReal(r));
  for (const c of a.checkouts) inside.add(nearestReal(resolve(c)));
  const bk = makeBackup(edits, a["backup-dir"], a.stamp, inside, opts);
  out(`backup | ${edits.length} file(s) copied and read back byte-for-byte to ${bk.dir}; restore manifest ${bk.manifestPath}`);
  applyEdits(edits, opts);
  out(`applied | ${edits.length} change(s); verify with a second dry run (must say nothing to change); undo with --restore ${bk.manifestPath}`);
  return 0;
}

export function parseArgs(argv) {
  const a = { checkouts: [], rules: [], strict: true, apply: false };
  const valued = new Set(["lane-records", "state-dir", "brain-state", "home", "map", "backup-dir", "stamp", "restore"]);
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--apply") a.apply = true;
    else if (k === "--strict") a.strict = true;
    else if (k === "--no-strict") a.strict = false;
    else if (k === "--self-test") a.selfTest = true;
    else if (k === "--checkout" || k === "--rules") { if (i + 1 >= argv.length) throw new Refusal(`${k} needs a value`); a[k === "--checkout" ? "checkouts" : "rules"].push(argv[++i]); }
    else if (k.startsWith("--") && valued.has(k.slice(2))) { if (i + 1 >= argv.length) throw new Refusal(`${k} needs a value`); a[k.slice(2)] = argv[++i]; }
    else throw new Refusal(`unknown argument ${k}`);
  }
  return a;
}

// ---------- self-test ----------
// Every directory the self-test makes is recorded here and removed by runScenarios; selfTest checks none is left.
const MADE = [];
// Fixtures live outside every git tree (the backup refusal would otherwise fire on the fixture itself): the system
// temp directory, or /private/tmp or /tmp when TMPDIR is inside a work tree.
function scratchBase() {
  for (const d of [tmpdir(), "/private/tmp", "/tmp"]) {
    let base; try { base = mkdtempSync(join(realpathSync(d), "forge-migrate-")); } catch { continue; }
    if (!gitTopLevels([base]).size) { MADE.push(base); return base; }
    rmSync(base, { recursive: true, force: true });
  }
  throw new Refusal("self-test: no temporary directory outside a git tree");
}
function fixture() {
  const base = scratchBase();
  const mk = (p, c) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, c); return p; };
  const repo = (dir, config) => { scratchGitOk(base, ["init", "-q", dir]); return mk(join(dir, ".git", "config"), config); };
  const checkout = join(base, "co"); const cfg = (url, extra = "") => `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n${extra}[branch "main"]\n\tremote = origin\n`;
  repo(checkout, cfg("git@github.com:DanFashauer/SignalGrid-Review-Hub.git", "\tpushurl = https://github.com/DanFashauer/SignalGrid-Review-Hub.git\n"));
  const other = join(base, "other"); repo(other, cfg("git@github.com:DanFashauer/DEV.git"));
  const done = join(base, "done"); repo(done, cfg(CANONICAL_REMOTE));
  const inst = join(base, "inst"); const instCfg = repo(inst, cfg("git@github.com:DanFashauer/SignalGrid-Review-Hub.git") + `[url "git@github.com:"]\n\tinsteadOf = gh:\n`);
  // a linked worktree: `.git` is a file there and the configuration lives in the main repository
  const main = join(base, "main"), wt = join(base, "wt"); const mainCfg = repo(main, cfg("https://github.com/DanFashauer/SignalGrid-Review-Hub.git"));
  git(main, ["-c", "user.name=self-test", "-c", "user.email=self-test@example.invalid", "commit", "-q", "--allow-empty", "-m", "fixture"]);
  git(main, ["worktree", "add", "-q", "-b", "wt", wt]);
  const lane = join(base, "lane"); const receipt = mk(join(lane, ".sg-heartbeat-1.submission.json"), JSON.stringify({ version: 1, repository: GITHUB_SLUG, pr_number: 2536 }, null, 2) + "\n");
  const brain = join(base, "brain");
  const rec = (o) => JSON.stringify(o, null, 2) + "\n";
  mk(join(brain, "intake", "1-observed.json"), rec({ repository: GITHUB_SLUG, number: 2065, title: "t" }));
  mk(join(brain, "intake", "2-observed.json"), rec({ repository: GITHUB_SLUG, number: 9999, title: "unmapped" }));
  mk(join(brain, "intake", "3-observed.json"), rec({ repository: GITLAB_SLUG, number: 3 }));
  mk(join(brain, "intake", "4-observed.json"), rec({ repository: "someone/else", number: 1 }));
  mk(join(brain, "intake", "5-observed.json"), "{ not json");
  mk(join(brain, "intake", "6-observed.json"), rec({ repository: GITHUB_SLUG, number: 2095, note: "ghp_" + "a".repeat(30) }));
  mk(join(brain, "intake", "api-token.json"), rec({ repository: GITHUB_SLUG, number: 2065 }));
  const odd = mk(join(brain, "intake", "8-observed.json"), JSON.stringify({ repository: GITHUB_SLUG, number: 2065 }, null, 4) + "\n");
  const big = mk(join(brain, "intake", "9-observed.json"), rec({ repository: GITHUB_SLUG, number: 2065, pad: "x".repeat(3 * 1024 * 1024) }));
  const unmatched = mk(join(brain, "intake", "notes.json"), rec({ repository: GITHUB_SLUG, number: 2065 }));
  const guarded = ["public-ready-issue-intake/2065-intent.json", "public-ready-issue-refile/2065-intent.json", "autonomous-intake/ledger.json", "autonomous-intake/1.json", "notes/ledger.json", "caps/Ledger.json", "brain-memory/1.json"]
    .map((n) => mk(join(brain, n), rec({ repository: GITHUB_SLUG, issue_number: 2065 })));
  mk(join(brain, "old", "1.json"), rec({ repository: GITHUB_SLUG, number: 5 }));
  mk(join(brain, "autonomy.sqlite3"), "x");
  const rules = join(base, "rules.json");
  mk(rules, JSON.stringify({ version: 1, rule: "json-issue-fields/v1", store: "intake", rootArg: "brain-state", dir: "intake", filePattern: "^[0-9]+-observed\\.json$", marker: { pointer: "/repository", github: GITHUB_SLUG, gitlab: GITLAB_SLUG }, issueFields: ["/number"], action: "convert" }));
  const arch = join(base, "arch.json");
  mk(arch, JSON.stringify({ version: 1, rule: "json-issue-fields/v1", store: "old", rootArg: "brain-state", dir: "old", filePattern: "^[0-9]+\\.json$", marker: { pointer: "/repository", github: GITHUB_SLUG, gitlab: GITLAB_SLUG }, action: "archive" }));
  const map = join(base, "map.json"); mk(map, JSON.stringify({ version: 1, entries: [{ github: 2065, gitlab: 3 }, { github: 2095, gitlab: 4 }] }));
  return { base, checkout, other, done, inst, instCfg, main, mainCfg, wt, odd, big, unmatched, guarded, lane, receipt, brain, rules, arch, map, cfg: join(checkout, ".git", "config"), backup: join(base, "backups") };
}
const readText = (p) => readFileSync(p, "utf8");

// Hermetic: the user's own and the system git configuration are not read, and every fixture directory is removed.
export function runScenarios(mutant) {
  // Every way the environment can inject git configuration: the global/system files, and the GIT_CONFIG_COUNT /
  // GIT_CONFIG_KEY_n / GIT_CONFIG_VALUE_n (and legacy GIT_CONFIG_PARAMETERS) variables an outer harness may set,
  // e.g. a url.*.insteadOf rule, which would make every fixture checkout read as rewritten.
  const injected = Object.keys(process.env).filter((k) => /^GIT_CONFIG_(?:COUNT|KEY_\d+|VALUE_\d+|PARAMETERS)$/.test(k));
  const saved = Object.fromEntries([...injected, "GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM"].map((k) => [k, process.env[k]]));
  for (const k of injected) delete process.env[k];
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
  const made = MADE.length;
  try { return scenarios(mutant); } finally {
    for (const d of MADE.slice(made)) rmSync(d, { recursive: true, force: true });
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}
function scenarios(mutant) {
  const results = []; const check = (name, ok) => results.push({ name, ok: Boolean(ok) });
  const said = [];
  const f = fixture();
  const base = { checkouts: [f.checkout], rules: [f.rules, f.arch], strict: false, apply: false, map: f.map, "lane-records": f.lane, "brain-state": f.brain };
  const run = (a, m = mutant) => { const lines = []; let code; try { code = execute(a, (l) => lines.push(l), m); } catch (e) { code = e.code ?? 99; lines.push(scrub(`ERR ${e.message}`)); } said.push(...lines); return { code, lines, text: lines.join("\n") }; };
  const snap = () => [f.cfg, f.receipt, join(f.brain, "intake", "1-observed.json"), join(f.brain, "old", "1.json")].map((p) => existsSync(p) ? sha(readFileSync(p)) : "gone").join();
  const before = snap();
  const left = [f.odd, f.big, f.unmatched, f.instCfg, ...f.guarded]; const leftSnap = () => left.map((p) => sha(readFileSync(p))).join();
  const leftBefore = leftSnap();
  // dry run changes nothing and says what it would do
  const d = run(base);
  check("dry run exits 0", d.code === 0);
  check("dry run changes nothing", snap() === before);
  check("dry run names every store", /git-origin/.test(d.text) && /lane-records/.test(d.text) && /brain-state/.test(d.text) && /rule intake/.test(d.text));
  check("dry run reports UNMAPPED without guessing", /UNMAPPED \| 2-observed\.json/.test(d.text));
  check("dry run reports UNRECOGNISED shapes", /UNRECOGNISED \| 4-observed/.test(d.text) && /UNRECOGNISED \| 5-observed/.test(d.text));
  check("secret-named and secret-content records are skipped by name only", /SKIPPED-SECRET \| api-token\.json/.test(d.text) && /SKIPPED-SECRET \| 6-observed/.test(d.text) && !/ghp_/.test(d.text));
  check("a record whose bytes would not round-trip is UNRECOGNISED", /UNRECOGNISED \| 8-observed\.json: bytes would not round-trip/.test(d.text));
  check("a record over the size limit is UNRECOGNISED, not read", /UNRECOGNISED \| 9-observed\.json: .*exceeds/.test(d.text));
  check("other-repository checkout is UNRECOGNISED, not converted", /UNRECOGNISED \| origin url is not a known form/.test(run({ ...base, checkouts: [f.other] }).text));
  // strict refuses and changes nothing
  const s = run({ ...base, strict: true, apply: true, "backup-dir": f.backup, stamp: "20261204T220000Z" });
  check("strict apply with UNRECOGNISED exits 3 and changes nothing", s.code === 3 && snap() === before && !existsSync(f.backup));
  // backup refusals
  check("backup inside the git tree/checkout is refused", run({ ...base, apply: true, "backup-dir": join(f.checkout, "bk"), stamp: "20261204T220000Z" }).code === 4 && snap() === before);
  check("apply without stamp is refused", run({ ...base, apply: true, "backup-dir": f.backup }).code === 2 && snap() === before);
  // apply
  const ap = run({ ...base, apply: true, "backup-dir": f.backup, stamp: "20261204T220000Z" });
  check("apply exits 0", ap.code === 0);
  const mpath = join(f.backup, "20261204T220000Z", "restore-manifest.json");
  let man = null; try { man = JSON.parse(readText(mpath)); } catch { /* no manifest */ }
  check("restore manifest written", man && man.entries.length >= 3);
  check("every touched file has a byte-identical backup", man && man.entries.every((e) => e.backup && sha(readFileSync(join(dirname(mpath), e.backup))) === e.beforeSha256));
  check("git origin converted to the canonical SSH URL, GitHub pushurl removed", /url = git@gitlab\.com:DanFashauer\/signalgrid-review-hub\.git/.test(readText(f.cfg)) && !namesGitHubHost(readText(f.cfg)) && /\[branch "main"\]/.test(readText(f.cfg)));
  const c1 = JSON.parse(readText(join(f.brain, "intake", "1-observed.json")));
  check("mapped issue number and marker converted through the map", c1.number === 3 && c1.repository === GITLAB_SLUG);
  check("unmapped record untouched", JSON.parse(readText(join(f.brain, "intake", "2-observed.json"))).number === 9999);
  check("already-GitLab record untouched", JSON.parse(readText(join(f.brain, "intake", "3-observed.json"))).number === 3);
  check("secret-content record untouched and not rewritten", JSON.parse(readText(join(f.brain, "intake", "6-observed.json"))).number === 2095);
  check("archive rule removes the original only after its backup exists", !existsSync(join(f.brain, "old", "1.json")) && man && man.entries.some((e) => e.kind === "archive" && e.backup));
  check("receipts are evidence: lane receipt bytes unchanged", JSON.parse(readText(f.receipt)).repository === GITHUB_SLUG);
  check("apply leaves alone: the non-round-trip record, the oversize record, the file the pattern does not match", leftSnap() === leftBefore);
  // idempotence
  const afterApply = snap();
  const again = run({ ...base, apply: true, "backup-dir": f.backup, stamp: "20261204T220100Z" });
  check("second run is a no-op and says so", again.code === 0 && /no-op/.test(again.text) && snap() === afterApply);
  // restore round trip
  const rl = []; let rcode = 99; try { rcode = restore(mpath, (l) => rl.push(l)); } catch (e) { rl.push(scrub(e.message)); }
  said.push(...rl);
  check("restore returns every file to its original bytes", rcode === 0 && snap() === before);
  const rl2 = []; try { restore(mpath, (l) => rl2.push(l)); } catch { /* ignore */ }
  check("restore is idempotent", rl2.every((l) => /already original/.test(l)));
  // tampered later change is not overwritten
  run({ ...base, apply: true, "backup-dir": f.backup, stamp: "20261204T220200Z" });
  writeFileSync(f.cfg, readText(f.cfg) + "# later edit\n");
  let refused = false; try { restore(join(f.backup, "20261204T220200Z", "restore-manifest.json"), () => {}); } catch { refused = true; }
  check("restore refuses to overwrite a later change", refused);
  // symlink refusal
  const g = fixture();
  const outside = join(g.base, "outside.json"); writeFileSync(outside, JSON.stringify({ repository: GITHUB_SLUG, number: 2065 }, null, 2) + "\n");
  symlinkSync(outside, join(g.brain, "intake", "7-observed.json"));
  const lk = []; try { execute({ ...base, checkouts: [], "lane-records": undefined, "brain-state": g.brain, map: g.map, rules: [g.rules] }, (l) => lk.push(l), mutant); } catch { /* ignore */ }
  check("symlink in a store is refused, not followed", /UNRECOGNISED \| 7-observed\.json: symlink/.test(lk.join("\n")));
  // descriptor refusals
  const ev = join(f.base, "ev.json"); writeFileSync(ev, JSON.stringify({ version: 1, rule: "json-issue-fields/v1", rootArg: "lane-records", dir: ".", filePattern: "^x\\.submission\\.json$", marker: { pointer: "/repository", github: "a", gitlab: "b" }, issueFields: ["/pr_number"], action: "convert" }));
  const evRun = run({ ...base, rules: [ev] });
  check("a descriptor aimed at evidence is refused", evRun.code === 2 && /evidence store/.test(evRun.text));
  // each half of the evidence refusal on its own: the root, the directory, the directory plus file pattern, every name
  const desc = (over) => ({ version: 1, rule: "json-issue-fields/v1", rootArg: "state-dir", dir: "plain", filePattern: "^[0-9]+\\.json$", marker: { pointer: "/repository", github: GITHUB_SLUG, gitlab: GITLAB_SLUG }, issueFields: ["/number"], action: "convert", ...over });
  const refusedAs = (d, re) => { try { validateDescriptor(d); return false; } catch (e) { return e.code === 2 && re.test(e.message); } };
  check("a plain descriptor is accepted (the refusals below are not vacuous)", (() => { try { validateDescriptor(desc({})); return true; } catch { return false; } })());
  check("evidence refusal: the lane-records root alone", refusedAs(desc({ rootArg: "lane-records" }), /evidence store/));
  check("evidence refusal: the directory alone", refusedAs(desc({ dir: "attempts" }), /evidence store/));
  check("evidence refusal: the file pattern alone", refusedAs(desc({ filePattern: "^[0-9]+-readback\\.json$" }), /evidence store/));
  const EVIDENCE_NAMES = ["lane-records", "submission", "brain-publications", "x/attempts/y", "attempts", "readback", "receipt", "journal", "terminal", ".sg-heartbeat", "custody", "clearance", "stdout.raw", "estate-attempts", "autonomy.sqlite"];
  check("evidence refusal: every evidence name, as a directory and as an archive", EVIDENCE_NAMES.every((n) => refusedAs(desc({ dir: n }), /evidence store/) && refusedAs(desc({ dir: n, action: "archive" }), /evidence store/)));
  // the brain's own stores: refused whole, for convert and archive, with --apply and --no-strict, nothing written
  const PROTECTED_CASES = [
    ["public-ready-issue-intake", "public-ready-issue-intake", "^[0-9]+-intent\\.json$"], ["public-ready-issue-refile", "public-ready-issue-refile", "^[0-9]+-intent\\.json$"],
    ["autonomous-intake", "autonomous-intake", "^[0-9]+\\.json$"], ["ledger.json", "notes", "^ledger\\.json$"], ["brain-memory", "brain-memory", "^[0-9]+\\.json$"],
    ["a nested protected directory", "x/Autonomous-Intake/y", "^[0-9]+\\.json$"], ["a broad pattern that would match ledger.json", "notes", "^[a-z]+\\.json$"], ["a matched file named Ledger.json", "caps", "^L[a-z]+\\.json$"],
  ];
  check("protected brain stores are refused from the descriptor alone, before any directory is looked at", PROTECTED_CASES.slice(0, 7).every(([, dir, filePattern]) => ["convert", "archive"].every((action) => refusedAs(desc({ dir, filePattern, action }), /keyed by file name/))));
  for (const [what, dir, filePattern] of PROTECTED_CASES) for (const action of ["convert", "archive"]) {
    const pf = join(f.base, "protected.json"); writeFileSync(pf, JSON.stringify(desc({ rootArg: "brain-state", dir, filePattern, issueFields: ["/issue_number"], action })));
    const r = run({ ...base, checkouts: [], rules: [f.rules, pf], strict: false, apply: true, "backup-dir": f.backup, stamp: "20261204T230000Z" });
    check(`protected brain store refused whole, nothing written: ${what} (${action})`, r.code === 2 && /keyed by file name/.test(r.text) && leftSnap() === leftBefore && !existsSync(join(f.backup, "20261204T230000Z")));
  }
  const rootAimed = run({ ...base, checkouts: [], "brain-state": join(f.brain, "autonomous-intake"), rules: [f.rules], strict: false, apply: true, "backup-dir": f.backup, stamp: "20261204T230000Z" });
  check("protected brain store refused when the root itself is the store", rootAimed.code === 2 && /keyed by file name/.test(rootAimed.text) && leftSnap() === leftBefore);
  // git is asked, not .git/config read: insteadOf is refused, a linked worktree is recognised and converted
  const io = run({ ...base, checkouts: [f.inst], rules: [], "lane-records": undefined, "brain-state": undefined, apply: true, "backup-dir": f.backup, stamp: "20261204T230100Z" });
  check("a checkout with a url insteadOf rewrite is UNRECOGNISED and untouched", /UNRECOGNISED \| url insteadOf rewrite present/.test(io.text) && leftSnap() === leftBefore);
  const wtArgs = { ...base, checkouts: [f.wt], rules: [], "lane-records": undefined, "brain-state": undefined };
  check("a linked worktree (.git is a file) is recognised", lstatSync(join(f.wt, ".git")).isFile() && /CONVERT \| origin url \(GitHub form\)/.test(run(wtArgs).text));
  const wtApply = run({ ...wtArgs, apply: true, "backup-dir": f.backup, stamp: "20261204T230200Z" });
  let wtUrl = ""; try { wtUrl = git(f.wt, ["config", "--get", "remote.origin.url"]).trim(); } catch { /* unreadable */ }
  check("a linked worktree's origin is converted in the main repository's configuration", wtApply.code === 0 && wtUrl === CANONICAL_REMOTE && readText(f.mainCfg).includes(`url = ${CANONICAL_REMOTE}`));
  check("a directory that is not the top of a git work tree is UNRECOGNISED", (mkdirSync(join(f.checkout, "sub")), /UNRECOGNISED \| not the top of a git work tree/.test(run({ ...wtArgs, checkouts: [join(f.checkout, "sub")] }).text)));
  // the apply and backup guards, called directly
  const codeOf = (fn) => { try { fn(); return 0; } catch (e) { return e.code ?? 99; } };
  const A = Buffer.from("A\n"), B = Buffer.from("B\n"), C = Buffer.from("C\n");
  const tf = join(f.brain, "direct.txt"); writeFileSync(tf, A);
  check("apply refuses a file that changed since the plan, and leaves it", codeOf(() => applyEdits([{ kind: "edit", root: f.brain, path: tf, before: B, after: C }], {})) === 5 && readFileSync(tf).equals(A));
  check("backup refuses when the file no longer holds the planned bytes", codeOf(() => makeBackup([{ kind: "edit", root: f.brain, path: tf, before: B, after: C }], f.backup, "20261204T230300Z", new Set(), {})) === 4 && readFileSync(tf).equals(A));
  check("post-apply verification catches a file that does not hold its planned bytes", codeOf(() => applyEdits([{ kind: "edit", root: f.brain, path: tf, before: A, after: B }, { kind: "edit", root: f.brain, path: tf, before: B, after: C }], {})) === 5);
  // nothing printed names an absolute path or the home directory
  const all = said.join("\n");
  check("output carries no absolute path and no home directory", !all.includes(f.base) && !all.includes(g.base) && !all.includes(homedir()) && !/(?:^|[\s'"(=])\/(?:Users|home|private|var|tmp|Volumes)\//m.test(all));
  return results;
}
export function selfTest() {
  const MUTANTS = ["no-backup", "guess-unmapped", "rewrite-receipt", "follow-symlink", "read-secret", "dry-run-writes"];
  const lines = []; let failed = 0;
  const base = runScenarios(null);
  for (const r of base) { lines.push(`${r.ok ? "ok  " : "FAIL"} ${r.name}`); if (!r.ok) failed++; }
  for (const m of MUTANTS) {
    const caught = runScenarios(m).filter((r) => !r.ok).map((r) => r.name);
    lines.push(`${caught.length ? "ok  " : "FAIL"} mutant ${m} ${caught.length ? `caught by: ${caught[0]}` : "NOT CAUGHT"}`);
    if (!caught.length) failed++;
  }
  // Injected git configuration (GIT_CONFIG_COUNT/KEY_n/VALUE_n) must not leak into the fixtures, and must be put back.
  {
    const keys = ["GIT_CONFIG_COUNT", "GIT_CONFIG_KEY_0", "GIT_CONFIG_VALUE_0"];
    const before = keys.map((k) => process.env[k]);
    Object.assign(process.env, { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "url.https://github.com/.insteadOf", GIT_CONFIG_VALUE_0: "git@github.com:" });
    let leaked = -1; let restored = false;
    try { leaked = runScenarios(null).filter((r) => !r.ok).length; } finally {
      restored = process.env.GIT_CONFIG_COUNT === "1" && process.env.GIT_CONFIG_KEY_0 === "url.https://github.com/.insteadOf" && process.env.GIT_CONFIG_VALUE_0 === "git@github.com:";
      keys.forEach((k, i) => { if (before[i] === undefined) delete process.env[k]; else process.env[k] = before[i]; });
    }
    const ok = leaked === 0 && restored;
    lines.push(`${ok ? "ok  " : "FAIL"} an injected GIT_CONFIG_COUNT/KEY/VALUE insteadOf rule changes no scenario result and is restored`); if (!ok) failed++;
  }
  // the canonical remote must match the publisher's own constant
  const pub = join(REPO_ROOT, "scripts", "mac", "brain-proposal-pr.mjs");
  const drift = existsSync(pub) && !readFileSync(pub, "utf8").includes(`CANONICAL_REMOTE = "${CANONICAL_REMOTE}"`);
  lines.push(`${drift ? "FAIL" : "ok  "} canonical remote equals the publisher's CANONICAL_REMOTE`); if (drift) failed++;
  // the checked-in issue map is well formed
  let mapOk = false; try { const m = loadMap(join(REPO_ROOT, "docs", "agent", "forge-issue-map.json")); mapOk = m.size > 0; } catch { /* bad */ }
  lines.push(`${mapOk ? "ok  " : "FAIL"} checked-in issue map loads, no duplicate GitHub numbers`); if (!mapOk) failed++;
  const leftBehind = MADE.filter((d) => existsSync(d)).length;
  lines.push(`${leftBehind ? "FAIL" : "ok  "} self-test removed every temporary directory it made (${MADE.length})`); if (leftBehind) failed++;
  lines.push(`${failed ? "FAIL" : "PASS"} forge-state migration self-test: ${base.length} scenario checks, ${MUTANTS.length} mutants, ${failed} failure(s)`);
  return { failed, lines };
}

export const APPLY_IS_OVER = "GitHub is the main copy, so this move to GitLab is over and --apply changes nothing.";

function main() {
  const out = (l) => process.stdout.write(l + "\n");
  try {
    const a = parseArgs(process.argv.slice(2));
    if (a.selfTest) { const r = selfTest(); r.lines.forEach(out); process.exit(r.failed ? 1 : 0); }
    if (a.restore) process.exit(restore(a.restore, out));
    if (a.apply) throw new Refusal(APPLY_IS_OVER, 1);
    process.exit(execute(a, out));
  } catch (e) {
    process.stderr.write(scrub(`refused: ${e.message}`) + "\n");
    process.exit(e instanceof Refusal ? e.code : 2);
  }
}
if (isMainModule(process.argv[1], import.meta.url)) main();
