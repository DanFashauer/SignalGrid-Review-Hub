#!/usr/bin/env node
// mac-scope.mjs — is the PR Mac check applicable to this PR? (#2635)
//
// The PR Mac check (mac-runner-auto.yml) runs four hosted macOS slices. When a PR changes only
// prose and lane records, the slices only queue behind a runner pool of one. This file holds the
// ONE decision, as a pure function, and a thin CLI that the workflow's scope job runs.
//
// AN ALLOWLIST, NOT A BLOCKLIST. A PR is "not applicable" only when EVERY changed path (and every
// previous path of a rename or copy) matches an entry of EXEMPT below. Any other path is applicable,
// whatever it is: code no preflight step reaches today, a file type nobody thought of, a new top-level
// directory. Nothing here works out what a macOS preflight run executes. (Four review rounds of #2671
// showed that listing what runs, by parsing shell, cannot be made complete; the landing-lane fourth
// review asked for this direction instead.) The resolver that lists what runs survives only as a
// TEST-ONLY cross-check (scripts/mac/local-brain/test/support/derive-executed.mjs): the test asserts
// no EXEMPT entry matches anything it derives, any native/** path, or any Swift/plist/Xcode file.
//
// THE CLASSIFIER MUST NOT GRADE ITSELF. The workflow runs this file from the PR's BASE commit, and a
// PR that edits it (scripts/mac/**) is not on the exempt list, so it is applicable.
//
// FAIL CLOSED. "Could not tell" is never "not applicable". Every input the function cannot fully
// trust returns sensitive=true (applicable) with a reason:
//   - the file list is not an array, or an entry is not an object with a non-empty string path;
//   - the count GitHub reported for the PR is missing, not a non-negative integer, or differs from the
//     number of entries received (a truncated or stale list); an empty list;
//   - the list is as long as one page (the listing endpoint pages at 100; a full page may have a
//     second one behind it);
//   - an entry says `renamed`/`copied` without a previous path;
//   - a path collides with a tracked path or another path in the PR under NFC + lower-case (one file
//     on a case- and normalization-insensitive Mac volume), or the tracked-path list (git ls-files of
//     the base checkout) is unavailable or EMPTY.
// Exempt matching is exact and case-SENSITIVE on purpose: `Docs/x.md` or `docs/x.MD` is not on the
// list, so it is applicable. A path with an empty, `.` or `..` segment, a leading `/`, a backslash,
// whitespace or a control character is not on the list either.
//
// FILE LIST FROM LOCAL GIT. With a base and a head sha (--base/--head, else the GitLab CI variables
// CI_MERGE_REQUEST_DIFF_BASE_SHA and CI_COMMIT_SHA) the list is `git diff --name-status -z -M base head`,
// read from the checkout. No forge API is called. A missing or unresolvable sha, a failing git, or output
// that cannot be parsed throws, and decide() turns that into the restrictive answer (sensitive=true).
// The legacy `--repo/--pr` GitHub path stays only when no base/head is given at all.
//
// Usage (GitLab): node scripts/mac/mac-scope.mjs [--base SHA] [--head SHA] [--changed-files K]
// Usage (legacy workflow): node scripts/mac/mac-scope.mjs --repo OWNER/NAME --pr N --changed-files K
//   prints `sensitive=true|false` and `reason=...` lines for $GITHUB_OUTPUT; always exits 0
//   (an error is printed as sensitive=true). Tests: scripts/mac/local-brain/test/mac-scope.test.mjs
import { execFileSync } from "node:child_process";
import { isMainModule } from "../lib/is-main.mjs";

/** The listing endpoint's page size. A list this long may be only the first page. */
export const PAGE_SIZE = 100;

/** The change kinds the listing documents. An entry with any other status, or none, is unreadable. */
const KNOWN_STATUS = new Set(["added", "modified", "removed", "renamed", "copied", "changed"]);

/** Text the aggregate prints for the not-applicable verdict (the workflow echoes the same words). */
export const NOT_APPLICABLE_TEXT = "not applicable: no macOS-sensitive path";

// One path segment (file or directory): not a dot-name, any characters but `/`. Segment and character hygiene is checked first.
const NAME = String.raw`[^/.][^/]*`;
/**
 * THE EXEMPT ALLOWLIST. Each entry is prose or a lane record: nothing on macOS executes, installs,
 * bundles or compiles it. Preflight gates do READ some of these files as data (docs figures, the
 * mailbox, the hand ledger); they read them with node, and their verdict does not depend on how deep
 * the clone is, so the Linux CI that judges every PR gives the same answer. Chosen from what the last 100 first-parent merges changed. Left OUT on
 * purpose, so applicable: `.claude/**` (a gate pipes .claude/skills/**\/*.md into
 * `bash .claude/hooks/block-dangerous.sh` on the Mac's bash 3.2), every other file type under docs/
 * (json, html, sh), ALL of artifacts/sim-results and artifacts/sim-requests (their provenance gates,
 * check-sim-requests.mjs and check-sim-result-provenance.mjs, are fatal only on a FULL clone, and the
 * Mac job is the only one that has one: a wrong provenance commit passes Linux CI's depth-1 clone),
 * artifacts/live-evidence, every JSON a build
 * imports (fixtures/connectors/emulator/*.json, artifacts/connector-emulator/results.json), build
 * templates (tools/*\/shell.html), and everything under native/, scripts/, lib/, .github/ and the root.
 */
export const EXEMPT = Object.freeze([
  { pattern: "docs/**/*.md", re: new RegExp(`^docs/(?:${NAME}/)*${NAME}\\.md$`), why: "Markdown prose" },
  { pattern: "artifacts/lane-messages/**/*.{json,md}", re: new RegExp(`^artifacts/lane-messages/(?:${NAME}/)*${NAME}\\.(?:json|md)$`), why: "lane mail records" },
  { pattern: "artifacts/raised-hands/*.{json,md}", re: new RegExp(`^artifacts/raised-hands/${NAME}\\.(?:json|md)$`), why: "raised-hand records" },
  { pattern: "artifacts/agent-heartbeats/*.{json,md}", re: new RegExp(`^artifacts/agent-heartbeats/${NAME}\\.(?:json|md)$`), why: "routine heartbeat records" },
].map(Object.freeze));

/** The EXEMPT entry `path` matches, as its pattern text, or null. `list` is injectable for the test's planted controls only. */
export function exemptPattern(path, list = EXEMPT) {
  if (typeof path !== "string" || path.length === 0) return null;
  if (/[\u0000- \u007f\\]/.test(path)) return null; // control, whitespace, backslash
  if (path.split("/").some((s) => s === "" || s === "." || s === "..")) return null; // leading `/`, `//`, `.`, `..`
  for (const e of list) if (e.re.test(path)) return e.pattern;
  return null;
}

/**
 * Pure. input: { files, changedFiles, tracked }
 *   files        the PR's changed-file entries as the GitHub listing returns them:
 *                [{ filename, status?, previous_filename? }, ...]
 *   changedFiles the PR's own changed_files count
 *   tracked      every path in the base checkout (git ls-files), for the collision check; absent or empty = unreadable
 * Returns { sensitive: boolean, reason: string, matched: string[] } — matched lists the paths NOT on the exempt list.
 * sensitive === false only when the list is complete and readable and every path is exempt.
 */
export function classifyMacScope(input) {
  const closed = (reason) => ({ sensitive: true, reason, matched: [] });
  if (input === null || typeof input !== "object") return closed("unreadable input: no file list");
  const { files, changedFiles } = input;
  if (!Array.isArray(files)) return closed("unreadable input: the changed-file list is not an array");
  if (!Number.isInteger(changedFiles) || changedFiles < 0) return closed("unreadable input: the PR's changed-file count is missing or not a count");
  if (files.length !== changedFiles) return closed(`incomplete list: ${files.length} entries for a PR that changed ${changedFiles}`);
  if (files.length >= PAGE_SIZE) return closed(`list too long to trust: ${files.length} entries fills a ${PAGE_SIZE}-entry page`);
  if (files.length === 0) return closed("empty diff: nothing to judge, so the check runs");
  if (!Array.isArray(input.tracked) || input.tracked.length === 0) return closed("unreadable input: the tracked-path list is unavailable or empty");
  if (input.tracked.some((t) => typeof t !== "string" || t.length === 0)) return closed("unreadable input: the tracked-path list holds an entry that is not a path");

  // Every path the PR names: the new path and, for a rename or copy, the previous one.
  const paths = [];
  const seen = new Set();
  for (const entry of files) {
    if (entry === null || typeof entry !== "object") return closed("unreadable input: a list entry is not an object");
    const { filename, status, previous_filename: previous } = entry;
    if (typeof filename !== "string" || filename.length === 0) return closed("unreadable input: an entry has no path");
    if (!KNOWN_STATUS.has(status)) return closed(`unreadable input: ${JSON.stringify(filename)} has a status this check does not know`);
    if (seen.has(filename)) return closed(`ambiguous input: ${JSON.stringify(filename)} is listed twice`);
    seen.add(filename);
    paths.push(filename);
    if (previous !== undefined && previous !== null) {
      if (typeof previous !== "string" || previous.length === 0) return closed("unreadable input: an entry's previous path is not a path");
      paths.push(previous);
    } else if (status === "renamed" || status === "copied") {
      return closed(`ambiguous input: ${JSON.stringify(filename)} is ${status} with no previous path`);
    }
  }

  // COLLISIONS. Paths that differ only by case or Unicode normalization are ONE file on the Mac's
  // filesystem; checking them out there fails or overwrites. The key is NFC + lower-case.
  const key = (p) => String(p).normalize("NFC").toLowerCase();
  const spellings = new Map();
  for (const p of [...input.tracked, ...paths]) { const k = key(p); if (!spellings.has(k)) spellings.set(k, new Set()); spellings.get(k).add(String(p)); }
  for (const p of paths) if (spellings.get(key(p)).size > 1) return closed(`colliding path: ${p} differs only by case or normalization from another path (one file on a macOS filesystem)`);

  const matched = paths.filter((p) => exemptPattern(p) === null);
  if (matched.length > 0) return { sensitive: true, reason: `applicable: ${matched[0]} is not on the exempt list${matched.length > 1 ? ` (and ${matched.length - 1} more)` : ""}`, matched };
  return { sensitive: false, reason: NOT_APPLICABLE_TEXT, matched: [] };
}

/**
 * The CLI decision, with the network and git injected. `fetchFiles()` returns the parsed first page of
 * the PR's files and `listTracked()` the base checkout's tracked paths; either may throw. Never throws
 * itself and never returns anything but a verdict.
 */
export function decide({ fetchFiles, changedFiles, listTracked }) {
  const count = typeof changedFiles === "string" && /^\d+$/.test(changedFiles) ? Number(changedFiles) : changedFiles;
  let files = null, tracked = null;
  try { files = fetchFiles(); } catch { files = null; }
  try { tracked = listTracked(); } catch { tracked = null; }
  try { return classifyMacScope({ files, changedFiles: count, tracked }); } catch { return { sensitive: true, reason: "classifier error", matched: [] }; }
}

/** Output lines for $GITHUB_OUTPUT. The reason is one line: no newline can reach the file. */
export function outputLines(verdict) {
  return `sensitive=${verdict.sensitive ? "true" : "false"}\nreason=${String(verdict.reason).replace(/[\r\n]+/g, " ")}\n`;
}

const SHA = /^[0-9a-f]{40}$/;
const GIT_STATUS = { A: "added", M: "modified", D: "removed", R: "renamed", C: "copied", T: "changed" };

/**
 * Pure. Parses `git diff --name-status -z -M` output into listing entries. Throws on anything it cannot
 * read (an unknown status letter, a truncated record), so the caller fails closed.
 */
export function parseNameStatus(out) {
  const parts = String(out).split("\0");
  if (parts[parts.length - 1] === "") parts.pop();
  const files = [];
  for (let i = 0; i < parts.length;) {
    const code = parts[i++];
    const status = GIT_STATUS[code?.[0]];
    if (!status) throw new Error(`unknown git status ${JSON.stringify(code)}`);
    if (status === "renamed" || status === "copied") {
      const previous = parts[i++], filename = parts[i++];
      if (!previous || !filename) throw new Error("truncated rename record");
      files.push({ filename, status, previous_filename: previous });
    } else {
      const filename = parts[i++];
      if (!filename) throw new Error("truncated record");
      files.push({ filename, status });
    }
  }
  return files;
}

/** The changed files between two shas from the local checkout. Throws when git cannot say. */
export function gitChangedFiles(base, head, cwd = process.cwd()) {
  if (!SHA.test(base ?? "") || !SHA.test(head ?? "")) throw new Error("base and head must be full 40-hex shas");
  const out = execFileSync("git", ["diff", "--name-status", "-z", "-M", "--no-ext-diff", base, head, "--"], { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 60000, stdio: ["ignore", "pipe", "ignore"] });
  return parseNameStatus(out);
}

function main(argv) {
  const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const repo = arg("--repo"), pr = arg("--pr");
  const base = arg("--base") ?? process.env.CI_MERGE_REQUEST_DIFF_BASE_SHA, head = arg("--head") ?? process.env.CI_COMMIT_SHA;
  const local = base !== undefined || head !== undefined || (repo === undefined && pr === undefined);
  // Local git: the count is the list's own length, unless the caller passes one to cross-check.
  let localFiles = null;
  const fetchLocal = () => (localFiles ??= gitChangedFiles(base, head));
  const verdict = decide({
    changedFiles: arg("--changed-files") ?? (local ? (() => { try { return String(fetchLocal().length); } catch { return undefined; } })() : undefined),
    listTracked: () => execFileSync("git", ["ls-files", "-z"], { cwd: process.cwd(), encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 60000 }).split("\0").filter(Boolean),
    fetchFiles: () => {
      if (local) return fetchLocal();
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? "") || !/^\d+$/.test(pr ?? "")) throw new Error("bad --repo/--pr");
      return JSON.parse(execFileSync("gh", ["api", "-X", "GET", `repos/${repo}/pulls/${pr}/files`, "-f", `per_page=${PAGE_SIZE}`, "-f", "page=1"], { encoding: "utf8", timeout: 60000, stdio: ["ignore", "pipe", "ignore"] }));
    },
  });
  process.stdout.write(outputLines(verdict));
  process.exit(0);
}

if (isMainModule(process.argv[1], import.meta.url)) main(process.argv.slice(2));
