#!/usr/bin/env node
// mac-scope.mjs — does this PR touch a macOS-sensitive path? (#2635)
//
// The PR Mac check (mac-runner-auto.yml) runs four hosted macOS slices. When a PR changes
// nothing a Mac can answer differently from Linux CI, the slices only queue behind a runner
// pool of one. This file holds the ONE decision, as a pure function, and a thin CLI that the
// workflow's scope job runs.
//
// SENSITIVE PATHS. The set is the issue's five patterns, WIDENED to what the slices actually run on
// macOS (landing-lane review of #2671), and part of it is DERIVED, not typed:
//   the issue's five   native/**  scripts/mac/**  validate-sim-macos.sh  any *.sh
//                      .github/workflows/mac-*.yml (and .yaml: a spelling is not a safe harbour)
//   the preflight run  scripts/preflight.mjs, scripts/lib/**, and EVERY file a preflight STEPS `cmd`
//                      names plus its static imports (deriveExecuted(), read from the checkout the
//                      script runs in); a workspace package imported or filtered is sensitive whole
//   install / runtime  package.json, pnpm-lock.yaml, pnpm-workspace.yaml, .nvmrc, .node-version, .npmrc
//   shell, Apple build .githooks/**, *.bash *.zsh *.command, *.swift project.yml *.xcconfig *.plist
//                      *.entitlements anywhere, and any extensionless file outside docs/ and
//                      artifacts/ (it may be a script with a shebang)
// What stays exempt is data that cannot change macOS behaviour: docs/**, artifacts/** records, and
// source no preflight step reaches.
//
// THE CLASSIFIER MUST NOT GRADE ITSELF. The workflow runs this file from the PR's BASE commit, and
// this file lives under scripts/mac/ (sensitive), so a PR that edits it is itself sensitive.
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
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { isMainModule } from "../lib/is-main.mjs";

/** The listing endpoint's page size. A list this long may be only the first page. */
export const PAGE_SIZE = 100;

/** Text the aggregate prints for the not-applicable verdict (the workflow echoes the same words). */
export const NOT_APPLICABLE_TEXT = "not applicable: no macOS-sensitive path";

const INSTALL_FILES = new Set(["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", ".nvmrc", ".node-version", ".npmrc", "project.yml"]);
const SENSITIVE_EXT = /\.(sh|bash|zsh|command|swift|xcconfig|plist|entitlements)$/;

/**
 * The pattern a path matched, or null. `path` is already lower-cased; `executed` is the derived set
 * ({ files: Set of lower-cased paths, dirs: [lower-cased prefixes ending in "/"] }).
 */
function sensitivePattern(path, executed) {
  if (path.startsWith("native/")) return "native/**";
  if (path.startsWith("scripts/mac/")) return "scripts/mac/**";
  if (path === "validate-sim-macos.sh") return "validate-sim-macos.sh";
  if (path.endsWith(".sh")) return "*.sh";
  if (path.startsWith(".github/workflows/mac-") && !path.slice(".github/workflows/".length).includes("/") && /\.ya?ml$/.test(path)) return ".github/workflows/mac-*.yml";
  if (path === "scripts/preflight.mjs") return "scripts/preflight.mjs";
  if (path.startsWith("scripts/lib/")) return "scripts/lib/**";
  if (path.startsWith(".githooks/")) return ".githooks/**";
  const base = path.slice(path.lastIndexOf("/") + 1);
  if (INSTALL_FILES.has(base)) return "install/runtime input";
  if (SENSITIVE_EXT.test(base)) return "shell / Apple build input";
  if (executed.files.has(path)) return "file a preflight step executes";
  if (executed.dirs.some((d) => path.startsWith(d))) return "workspace package a preflight step uses";
  if (!base.includes(".") && !path.startsWith("docs/") && !path.startsWith("artifacts/")) return "extensionless file (may be a script)";
  return null;
}

/**
 * Pure. input: { files, changedFiles, executed }
 *   files        the PR's changed-file entries as the GitHub listing returns them:
 *                [{ filename, status?, previous_filename? }, ...]
 *   changedFiles the PR's own changed_files count
 *   executed     { files: string[], dirs: string[] } from deriveExecuted(); absent or empty files = unavailable
 * Returns { sensitive: boolean, reason: string, matched: string[] }.
 * sensitive === false only when the list is complete, readable, and no path matches.
 */
export function classifyMacScope(input) {
  const closed = (reason) => ({ sensitive: true, reason, matched: [] });
  if (input === null || typeof input !== "object") return closed("unreadable input: no file list");
  const { files, changedFiles } = input;
  const ex = input.executed;
  if (!ex || !Array.isArray(ex.files) || ex.files.length === 0 || !Array.isArray(ex.dirs)) return closed("unreadable input: the set of files preflight executes is unavailable");
  const executed = { files: new Set(ex.files.map((f) => String(f).toLowerCase())), dirs: ex.dirs.map((d) => String(d).toLowerCase()) };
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
      const hit = sensitivePattern(p.toLowerCase(), executed);
      if (hit) matched.push(`${p} (${hit})`);
    }
  }
  if (matched.length > 0) return { sensitive: true, reason: `macOS-sensitive path changed: ${matched[0]}${matched.length > 1 ? ` and ${matched.length - 1} more` : ""}`, matched };
  return { sensitive: false, reason: NOT_APPLICABLE_TEXT, matched: [] };
}

/**
 * The files a macOS preflight run executes, read from the checkout at `root`: every file argument of a
 * STEPS `cmd` (from `node scripts/preflight.mjs --list-steps`), the scripts a `pnpm run` step names in
 * package.json, and their static imports, transitively. A workspace package that is imported, or named
 * by `pnpm --filter`, is returned whole as a `dirs` prefix. Throws on any failure: the caller fails closed.
 */
export function deriveExecuted(root) {
  const steps = JSON.parse(execFileSync(process.execPath, ["scripts/preflight.mjs", "--list-steps"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 120000 }));
  if (!Array.isArray(steps) || steps.length === 0) throw new Error("no preflight steps");
  const rootPkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const workspaces = new Map(); // package name -> dir prefix
  for (const group of ["lib", "artifacts", "scripts"]) {
    let names = [];
    try { names = readdirSync(join(root, group)); } catch { continue; }
    for (const n of names) {
      try { const pj = JSON.parse(readFileSync(join(root, group, n, "package.json"), "utf8")); if (pj.name) workspaces.set(pj.name, `${group}/${n}/`); } catch { /* not a package */ }
    }
  }
  try { const pj = JSON.parse(readFileSync(join(root, "scripts", "package.json"), "utf8")); if (pj.name) workspaces.set(pj.name, "scripts/"); } catch { /* none */ }
  const files = new Set(), dirs = new Set(), queue = [];
  const addFile = (rel) => { const n = normalize(rel).replace(/\\/g, "/"); if (!n.startsWith("..") && !files.has(n) && existsSync(join(root, n)) && statSync(join(root, n)).isFile()) { files.add(n); queue.push(n); } };
  const fileTokens = (text) => text.split(/[\s;&|()<>"'=]+/).filter((t) => /^(?:\.\/)?[\w@.-]+(?:\/[\w@.-]+)*\.(?:mjs|cjs|js|ts|tsx|sh|json)$/.test(t)).map((t) => t.replace(/^\.\//, ""));
  for (const step of steps) {
    if (!Array.isArray(step.cmd)) throw new Error("a preflight step has no cmd");
    for (const arg of step.cmd.slice(1)) for (const t of fileTokens(arg)) addFile(t);
    if (step.cmd[0] === "pnpm") {
      const at = step.cmd.indexOf("--filter");
      if (at >= 0 && workspaces.has(step.cmd[at + 1])) dirs.add(workspaces.get(step.cmd[at + 1]));
      const run = step.cmd.indexOf("run");
      const script = run >= 0 ? step.cmd[run + 1] : null;
      if (script && rootPkg.scripts && typeof rootPkg.scripts[script] === "string") for (const t of fileTokens(rootPkg.scripts[script])) addFile(t);
      if (script && at >= 0 && dirs.size) { /* the package's own scripts run inside the whole-package prefix */ }
    }
  }
  addFile("scripts/preflight.mjs");
  const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"']+)["']/g;
  const resolveRel = (from, spec) => {
    const base = normalize(join(dirname(from), spec)).replace(/\\/g, "/");
    const alt = base.replace(/\.(c|m)?js$/, ".ts");
    for (const c of [base, alt, `${base}.mjs`, `${base}.js`, `${base}.ts`, `${base}/index.ts`, `${base}/index.js`, `${base}/index.mjs`]) {
      if (!c.startsWith("..") && existsSync(join(root, c)) && statSync(join(root, c)).isFile()) return c;
    }
    return null;
  };
  while (queue.length) {
    const f = queue.pop();
    if (!/\.(mjs|cjs|js|ts|tsx)$/.test(f)) continue;
    const text = readFileSync(join(root, f), "utf8");
    for (const m of text.matchAll(IMPORT)) {
      const spec = m[1];
      if (spec.startsWith(".")) { const r = resolveRel(f, spec); if (r) addFile(r); }
      else { const name = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]; if (workspaces.has(name)) dirs.add(workspaces.get(name)); }
    }
  }
  return { files: [...files].sort(), dirs: [...dirs].sort() };
}

/**
 * The CLI decision, with the network and the derivation injected. `fetchFiles()` returns the parsed first
 * page of the PR's files and `derive()` the executed set; either may throw. Never throws itself and never
 * returns anything but a verdict.
 */
export function decide({ fetchFiles, changedFiles, derive }) {
  const count = typeof changedFiles === "string" && /^\d+$/.test(changedFiles) ? Number(changedFiles) : changedFiles;
  let files = null, executed = null;
  try { files = fetchFiles(); } catch { files = null; }
  try { executed = derive(); } catch { executed = null; }
  try { return classifyMacScope({ files, changedFiles: count, executed }); } catch { return { sensitive: true, reason: "classifier error", matched: [] }; }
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
    derive: () => deriveExecuted(process.cwd()),
    fetchFiles: () => {
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? "") || !/^\d+$/.test(pr ?? "")) throw new Error("bad --repo/--pr");
      return JSON.parse(execFileSync("gh", ["api", "-X", "GET", `repos/${repo}/pulls/${pr}/files`, "-f", `per_page=${PAGE_SIZE}`, "-f", "page=1"], { encoding: "utf8", timeout: 60000, stdio: ["ignore", "pipe", "ignore"] }));
    },
  });
  process.stdout.write(outputLines(verdict));
  process.exit(0);
}

if (isMainModule(process.argv[1], import.meta.url)) main(process.argv.slice(2));
