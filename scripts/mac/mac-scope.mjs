#!/usr/bin/env node
// mac-scope.mjs — does this PR touch a macOS-sensitive path? (#2635)
//
// The PR Mac check (mac-runner-auto.yml) runs four hosted macOS slices. When a PR changes
// nothing a Mac can answer differently from Linux CI, the slices only queue behind a runner
// pool of one. This file holds the ONE decision, as a pure function, and a thin CLI that the
// workflow's scope job runs.
//
// SENSITIVE PATHS (any one makes the PR macOS-sensitive):
//   native/**                      scripts/mac/**
//   validate-sim-macos.sh          any *.sh, in any directory
//   .github/workflows/mac-*.yml    (and mac-*.yaml: a spelling difference is not a safe harbour)
//
// FAIL CLOSED. "Could not tell" is never "not applicable". Every input the function cannot
// fully trust returns sensitive=true with a reason:
//   - the file list is not an array, or an entry is not an object with a non-empty string path;
//   - the count GitHub reported for the PR is missing, not a non-negative integer, or differs
//     from the number of entries received (a truncated or stale list);
//   - the list is as long as one page (the listing endpoint pages at 100; a full page may have
//     a second one behind it);
//   - an entry says `renamed`/`copied` without a previous path.
// A rename is judged on BOTH paths (a file moved OUT of scripts/mac/ is still a change to it),
// and a deletion is judged on the path it removed.
//
// Matching is case-insensitive on purpose: the Mac's default filesystem is, so `Native/x` and
// `native/x` are one path there.
//
// Usage (workflow): node scripts/mac/mac-scope.mjs --repo OWNER/NAME --pr N --changed-files K
//   prints `sensitive=true|false` and `reason=...` lines for $GITHUB_OUTPUT; always exits 0
//   (an error is printed as sensitive=true). Tests: scripts/mac/local-brain/test/mac-scope.test.mjs
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** The listing endpoint's page size. A list this long may be only the first page. */
export const PAGE_SIZE = 100;

/** Text the aggregate prints for the not-applicable verdict (the workflow echoes the same words). */
export const NOT_APPLICABLE_TEXT = "not applicable: no macOS-sensitive path";

/** The pattern a path matched, or null. `path` is already lower-cased. */
function sensitivePattern(path) {
  if (path.startsWith("native/")) return "native/**";
  if (path.startsWith("scripts/mac/")) return "scripts/mac/**";
  if (path === "validate-sim-macos.sh") return "validate-sim-macos.sh";
  if (path.endsWith(".sh")) return "*.sh";
  if (path.startsWith(".github/workflows/mac-") && !path.slice(".github/workflows/".length).includes("/") && /\.ya?ml$/.test(path)) return ".github/workflows/mac-*.yml";
  return null;
}

/**
 * Pure. input: { files, changedFiles }
 *   files        the PR's changed-file entries as the GitHub listing returns them:
 *                [{ filename, status?, previous_filename? }, ...]
 *   changedFiles the PR's own changed_files count
 * Returns { sensitive: boolean, reason: string, matched: string[] }.
 * sensitive === false only when the list is complete, readable, and no path matches.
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

  const matched = [];
  for (const entry of files) {
    if (entry === null || typeof entry !== "object") return closed("unreadable input: a list entry is not an object");
    const { filename, status, previous_filename: previous } = entry;
    if (typeof filename !== "string" || filename.length === 0) return closed("unreadable input: an entry has no path");
    const paths = [filename];
    if (previous !== undefined && previous !== null) {
      if (typeof previous !== "string" || previous.length === 0) return closed("unreadable input: an entry's previous path is not a path");
      paths.push(previous);
    } else if (status === "renamed" || status === "copied") {
      return closed(`ambiguous input: ${JSON.stringify(filename)} is ${status} with no previous path`);
    }
    for (const p of paths) {
      const hit = sensitivePattern(p.toLowerCase());
      if (hit) matched.push(`${p} (${hit})`);
    }
  }
  if (matched.length > 0) return { sensitive: true, reason: `macOS-sensitive path changed: ${matched[0]}${matched.length > 1 ? ` and ${matched.length - 1} more` : ""}`, matched };
  return { sensitive: false, reason: NOT_APPLICABLE_TEXT, matched: [] };
}

/**
 * The CLI decision, with the network injected. `fetchFiles()` returns the parsed first page of
 * the PR's files; it may throw. Never throws itself and never returns anything but a verdict.
 */
export function decide({ fetchFiles, changedFiles }) {
  const count = typeof changedFiles === "string" && /^\d+$/.test(changedFiles) ? Number(changedFiles) : changedFiles;
  let files = null;
  try { files = fetchFiles(); } catch { files = null; }
  try { return classifyMacScope({ files, changedFiles: count }); } catch { return { sensitive: true, reason: "classifier error", matched: [] }; }
}

/** Output lines for $GITHUB_OUTPUT. The reason is one line: no newline can reach the file. */
export function outputLines(verdict) {
  return `sensitive=${verdict.sensitive ? "true" : "false"}\nreason=${String(verdict.reason).replace(/[\r\n]+/g, " ")}\n`;
}

function main(argv) {
  const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const repo = arg("--repo"), pr = arg("--pr");
  const verdict = decide({
    changedFiles: arg("--changed-files"),
    fetchFiles: () => {
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? "") || !/^\d+$/.test(pr ?? "")) throw new Error("bad --repo/--pr");
      return JSON.parse(execFileSync("gh", ["api", "-X", "GET", `repos/${repo}/pulls/${pr}/files`, "-f", `per_page=${PAGE_SIZE}`, "-f", "page=1"], { encoding: "utf8", timeout: 60000, stdio: ["ignore", "pipe", "ignore"] }));
    },
  });
  process.stdout.write(outputLines(verdict));
  process.exit(0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
