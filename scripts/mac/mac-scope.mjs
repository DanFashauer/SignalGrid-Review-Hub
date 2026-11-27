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
//                      script runs in). `pnpm run X` is followed to the root script, then through every
//                      `pnpm --filter/-r … run Y` into that workspace package's OWN script; every package
//                      a step can execute (and its workspace dependencies, transitively) is sensitive
//                      whole. A step that cannot be resolved THROWS, which decide() reads as sensitive.
//   build inputs       tsconfig*.json anywhere, patches/**, every .github/workflows/*.y(a)ml and .github/actions/**,
//                      the root package.json install hooks (scripts/enforce-pnpm.cjs)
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
//   - a path differs only by case from a tracked path or another path in the PR (one file on the Mac), or
//     the tracked-path list (git ls-files of the base checkout) is unavailable or EMPTY. The collision key is
//     NFC + lower-case, so an NFC and an NFD spelling of one name collide too.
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
  if (path.startsWith(".github/workflows/") && /\.ya?ml$/.test(path)) return ".github/workflows/*.yml";
  if (path.startsWith(".github/actions/")) return ".github/actions/**";
  if (path.startsWith("patches/")) return "patches/** (applied at install)";
  if (path === "scripts/preflight.mjs") return "scripts/preflight.mjs";
  if (path.startsWith("scripts/lib/")) return "scripts/lib/**";
  if (path.startsWith(".githooks/")) return ".githooks/**";
  const base = path.slice(path.lastIndexOf("/") + 1);
  if (INSTALL_FILES.has(base)) return "install/runtime input";
  if (/^tsconfig.*\.json$/.test(base)) return "tsconfig (build input)";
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
 *   tracked      every path in the base checkout (git ls-files), for the case-collision check; absent = unreadable
 * Returns { sensitive: boolean, reason: string, matched: string[] }.
 * sensitive === false only when the list is complete, readable, and no path matches.
 */
export function classifyMacScope(input) {
  const closed = (reason) => ({ sensitive: true, reason, matched: [] });
  if (input === null || typeof input !== "object") return closed("unreadable input: no file list");
  const { files, changedFiles } = input;
  const ex = input.executed;
  if (!ex || !Array.isArray(ex.files) || ex.files.length === 0 || !Array.isArray(ex.dirs)) return closed("unreadable input: the set of files preflight executes is unavailable");
  const executed = { files: new Set(ex.files.map((f) => String(f).normalize("NFC").toLowerCase())), dirs: ex.dirs.map((d) => String(d).normalize("NFC").toLowerCase()) };
  if (!Array.isArray(files)) return closed("unreadable input: the changed-file list is not an array");
  if (!Number.isInteger(changedFiles) || changedFiles < 0) return closed("unreadable input: the PR's changed-file count is missing or not a count");
  if (files.length !== changedFiles) return closed(`incomplete list: ${files.length} entries for a PR that changed ${changedFiles}`);
  if (files.length >= PAGE_SIZE) return closed(`list too long to trust: ${files.length} entries fills a ${PAGE_SIZE}-entry page`);
  if (files.length === 0) return closed("empty diff: nothing to judge, so the check runs");
  // CASE COLLISIONS. A path that differs only by case from a tracked path (or another path in this PR) is ONE path
  // on the Mac's filesystem, and checking it out there fails or overwrites. Needs the tracked list: absent = unreadable.
  // The key is NFC + lower-case: an NFC and an NFD spelling are one file on a normalization-insensitive volume too.
  // An EMPTY list is not proof of "no collision" (a real checkout always tracks files): refuse it.
  if (!Array.isArray(input.tracked) || input.tracked.length === 0) return closed("unreadable input: the tracked-path list is unavailable or empty");
  const spellings = new Map();
  const key = (p) => String(p).normalize("NFC").toLowerCase();
  const note = (p) => { const k = key(p); if (!spellings.has(k)) spellings.set(k, new Set()); spellings.get(k).add(String(p)); };
  for (const p of input.tracked) note(p);
  for (const e of files) if (e && typeof e === "object") { if (typeof e.filename === "string") note(e.filename); if (typeof e.previous_filename === "string") note(e.previous_filename); }
  for (const e of files) {
    const name = e && typeof e === "object" ? e.filename : null;
    if (typeof name === "string" && spellings.get(key(name))?.size > 1) return closed(`case-colliding path: ${name} differs only by case from another path (one file on a macOS filesystem)`);
  }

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
      const hit = sensitivePattern(key(p), executed);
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
  const readJson = (rel) => JSON.parse(readFileSync(join(root, rel), "utf8"));
  const rootPkg = readJson("package.json");
  // Every workspace package: name -> { dir, pkg }. A package.json that exists but cannot be read throws (fail closed).
  const workspaces = new Map();
  const scan = (group) => {
    let names = [];
    try { names = readdirSync(join(root, group)); } catch { return; }
    for (const n of names) {
      const rel = `${group}/${n}/package.json`;
      if (!existsSync(join(root, rel))) continue;
      const pkg = readJson(rel);
      if (pkg.name) workspaces.set(pkg.name, { dir: `${group}/${n}/`, pkg });
    }
  };
  for (const g of ["lib", "artifacts"]) scan(g);
  if (existsSync(join(root, "scripts", "package.json"))) { const pkg = readJson("scripts/package.json"); if (pkg.name) workspaces.set(pkg.name, { dir: "scripts/", pkg }); }
  if (workspaces.size === 0) throw new Error("no workspace packages found");

  const files = new Set(), dirs = new Set(), queue = [];
  const addFile = (rel) => { const n = normalize(rel).replace(/\\/g, "/"); if (!n.startsWith("..") && !files.has(n) && existsSync(join(root, n)) && statSync(join(root, n)).isFile()) { files.add(n); queue.push(n); } };
  const FILE_TOKEN = /^(?:\.\/)?[\w@.-]+(?:\/[\w@.-]+)*\.(?:mjs|cjs|js|ts|tsx|sh|json|py)$/;
  const fileTokens = (text) => text.split(/[\s;&|()<>"'=]+/).filter((t) => FILE_TOKEN.test(t)).map((t) => t.replace(/^\.\//, ""));
  const addTokens = (text, cwdRel = "") => { for (const t of fileTokens(text)) { addFile(cwdRel ? join(cwdRel, t) : t); if (cwdRel) addFile(t); } };

  // `--filter` selector -> workspace entries. A selector that matches nothing is unresolvable: throw.
  const select = (sel) => {
    const withDependents = sel.startsWith("...");
    let q = sel.replace(/^\.\.\./, "").replace(/\.\.\.$/, "");
    if (q.length === 0 || /[!{}[\]^]/.test(q)) throw new Error(`unresolvable pnpm filter ${JSON.stringify(sel)}`);
    const out = [];
    if (q.startsWith("./") || q.startsWith("../")) {
      q = q.replace(/^\.\//, "").replace(/\/$/, "");
      const re = new RegExp(`^${q.replace(/[.+?^${}()|\\]/g, "\\$&").replace(/\/\*\*$/, "(?:/.*)?").replace(/\*\*/g, ".*").replace(/\*/g, "[^/]*")}$`);
      for (const w of workspaces.values()) if (re.test(w.dir.replace(/\/$/, ""))) out.push(w);
    } else {
      const re = new RegExp(`^${q.replace(/[.+?^${}()|\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
      for (const [name, w] of workspaces) if (re.test(name)) out.push(w);
    }
    if (out.length === 0) throw new Error(`pnpm filter ${JSON.stringify(sel)} matches no workspace package`);
    if (withDependents) {
      // `...pkg`: pkg AND everything that depends on it, transitively.
      const names = new Set(out.map((w) => w.pkg.name));
      for (let grew = true; grew;) {
        grew = false;
        for (const w of workspaces.values()) {
          if (names.has(w.pkg.name)) continue;
          if (["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"].some((f) => Object.keys(w.pkg[f] ?? {}).some((d) => names.has(d)))) { names.add(w.pkg.name); out.push(w); grew = true; }
        }
      }
    }
    return out;
  };

  const seen = new Set();
  const NO_SCRIPT = new Set(["install", "i", "add", "remove", "rm", "update", "up", "dedupe", "fetch", "store", "prune", "rebuild", "rb", "audit", "outdated", "list", "ls", "why", "licenses"]);
  const VALUE_FLAGS = new Set(["--workspace-concurrency", "--reporter", "--loglevel", "--test-pattern", "--changed-files-ignore-pattern"]);
  // Package runners this derivation does not follow: a step or script that uses one THROWS (applicable), never silently drops.
  const OTHER_RUNNERS = /(?:^|[^\w./@-])(npm|yarn|npx|pnpx|bun|bunx)(?=\s|$)/;
  const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);
  const INTERPRETERS = new Set(["node", "tsx", "ts-node", "python", "python3", "bash", "sh", "zsh", "dash", "ruby", "perl", "swift"]);
  const base = (w) => w.slice(w.lastIndexOf("/") + 1);
  // The workspace package whose directory contains `cwdRel` (longest prefix), else null (the root package).
  const packageAt = (cwdRel) => { let best = null; for (const w of workspaces.values()) if ((cwdRel + "/").startsWith(w.dir) && (!best || w.dir.length > best.dir.length)) best = w; return best; };
  // `segment` is the argv of one `pnpm …` command. `cwdRel` is the directory the command runs in ("" = root).
  const resolvePnpm = (argv, cwdRel, label) => {
    if (cwdRel === null) throw new Error(`${label}: pnpm runs in a directory that cannot be resolved`);
    // Every flag up to `--` counts, wherever it stands (`pnpm test -r`, `pnpm run x --filter y`): over-approximating is the safe side.
    const filters = [], pos = [];
    let recursive = false;
    for (let i = 1; i < argv.length; i++) {
      const a = argv[i];
      if (a === "--") break;
      if (!a.startsWith("-") || a === "-") { pos.push(a); continue; }
      if (a === "--filter" || a === "-F" || a === "--filter-prod") { if (!argv[i + 1]) throw new Error(`${label}: --filter without a selector`); filters.push(argv[++i]); }
      else if (a.startsWith("--filter=") || a.startsWith("--filter-prod=")) filters.push(a.slice(a.indexOf("=") + 1));
      else if (a === "-r" || a === "--recursive") recursive = true;
      else if (a === "--dir" || a === "-C" || a === "--workspace-root" || a === "-w" || a.startsWith("--dir=")) throw new Error(`${label}: unresolvable pnpm option ${a}`);
      else if (VALUE_FLAGS.has(a)) i++;
    }
    const sub = pos[0];
    if (!sub) return;
    if (["exec", "dlx", "recursive", "multi", "m", "create", "init"].includes(sub)) throw new Error(`${label}: unresolvable pnpm ${sub}`);
    let script;
    if (sub === "run" || sub === "run-script") script = pos[1];
    else if (NO_SCRIPT.has(sub)) return;
    else script = sub; // `pnpm test`, `pnpm build`: a script name
    if (!script) throw new Error(`${label}: pnpm run without a script`);
    const targets = recursive && filters.length === 0 ? [...workspaces.values()] : filters.flatMap(select);
    if (targets.length === 0) {
      // runs in the current package: the one at cwd, else the root
      const here = packageAt(cwdRel);
      const scripts = here ? here.pkg.scripts : rootPkg.scripts;
      if (here) dirs.add(here.dir);
      const text = scripts && typeof scripts[script] === "string" ? scripts[script] : null;
      if (text === null) throw new Error(`${label}: script ${JSON.stringify(script)} is not defined where it runs`);
      const key = `${cwdRel}|${script}`;
      if (seen.has(key)) return;
      seen.add(key);
      resolveScriptText(text, here ? here.dir.replace(/\/$/, "") : "", `${label} > ${script}`);
      return;
    }
    for (const w of targets) {
      dirs.add(w.dir);
      const text = w.pkg.scripts && typeof w.pkg.scripts[script] === "string" ? w.pkg.scripts[script] : null;
      if (text === null && !argv.includes("--if-present") && !recursive) throw new Error(`${label}: ${w.pkg.name} has no script ${JSON.stringify(script)}`);
      if (text === null) continue;
      const key = `${w.dir}|${script}`;
      if (seen.has(key)) continue;
      seen.add(key);
      resolveScriptText(text, w.dir.replace(/\/$/, ""), `${label} > ${w.pkg.name}:${script}`);
    }
  };
  // The file a word names, tried in the command's directory, then the script's own, then the root; null when none exists.
  const resolveWord = (t, dirsToTry) => {
    for (const d of dirsToTry) { if (d === null) continue; const n = normalize(d ? join(d, t) : t).replace(/\\/g, "/"); if (!n.startsWith("..") && existsSync(join(root, n)) && statSync(join(root, n)).isFile()) return n; }
    return null;
  };
  // A file a command EXECUTES (the argument after an interpreter, or a path used as the command): it must resolve, or this throws.
  const mustResolve = (t, dirsToTry, label) => {
    const n = resolveWord(t.replace(/^\.\//, ""), dirsToTry);
    if (n === null) throw new Error(`${label}: ${JSON.stringify(t)} does not resolve to a file`);
    addFile(n);
  };
  // Words of one simple command -> the executed file (strict) and the other file-like words (lenient).
  const resolveWords = (words, cwd, home, label) => {
    const tryDirs = [cwd, home, ""];
    const cmd = words.findIndex((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w));
    if (cmd < 0) return;
    const head = words[cmd];
    if (OTHER_RUNNERS.test(` ${head} `)) throw new Error(`${label}: ${head} is not followed`);
    if (INTERPRETERS.has(base(head))) {
      const shellC = SHELLS.has(base(head)) && words.slice(cmd + 1).some((w) => /^-[a-z]*c$/.test(w));
      if (!shellC) {
        const i = words.findIndex((w, k) => k > cmd && FILE_TOKEN.test(w));
        if (i > 0) mustResolve(words[i], tryDirs, label);
      }
    } else if (/\//.test(head) && FILE_TOKEN.test(head)) mustResolve(head, tryDirs, label);
    for (const t of words.slice(cmd + 1)) if (FILE_TOKEN.test(t)) { const n = resolveWord(t.replace(/^\.\//, ""), tryDirs); if (n) addFile(n); }
  };
  // One shell string -> files named, `cd` tracked, and every `pnpm …` command inside it followed.
  // `cwdRel` is the directory it runs in; an unresolvable `cd` makes the directory unknown (null), and any pnpm call or executed file after it throws.
  const resolveScriptText = (text, cwdRel, label) => {
    let cwd = cwdRel;
    for (const raw of text.split(/&&|\|\||;|\||\r?\n/)) {
      const seg = raw.trim();
      if (seg === "" || seg.startsWith("#")) continue;
      const words = (seg.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((t) => t.replace(/^[("'`{]+|[)"'`}]+$/g, "")).filter((t) => t !== "");
      if (words.length === 0) continue;
      const first = words.findIndex((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w));
      if (first >= 0 && (words[first] === "pushd" || words[first] === "popd")) { cwd = null; continue; }
      if (first >= 0 && words[first] === "cd") {
        const target = words[first + 1];
        if (!target || target === "-" || /[$`*?~]/.test(target)) { cwd = null; continue; }
        const next = normalize(join(cwd ?? "", target)).replace(/\\/g, "/").replace(/\/$/, "");
        if (cwd === null || next.startsWith("..") || !existsSync(join(root, next === "." ? "" : next))) { cwd = null; continue; }
        cwd = next === "." ? "" : next;
        continue;
      }
      // pnpm: anywhere in the segment, also inside `bash -c '…'`, `$(…)` and backticks
      const at = words.findIndex((w) => w === "pnpm" || /^pnpm$/.test(base(w)));
      if (at >= 0) { resolvePnpm(["pnpm", ...words.slice(at + 1)], cwd, label); continue; }
      const inline = seg.match(/(?:^|[^\w./@-])pnpm\s+(.*)$/);
      if (inline) { resolvePnpm(["pnpm", ...(inline[1].match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((t) => t.replace(/^["'`]+|["'`)]+$/g, ""))], cwd, label); continue; }
      if (OTHER_RUNNERS.test(` ${seg} `)) throw new Error(`${label}: a package runner other than pnpm is not followed (${seg.slice(0, 60)})`);
      resolveWords(words, cwd, cwdRel, label);
    }
  };

  for (const step of steps) {
    if (!Array.isArray(step.cmd) || step.cmd.length === 0 || step.cmd.some((a) => typeof a !== "string")) throw new Error("a preflight step has no cmd");
    const label = `step ${step.cmd.join(" ").slice(0, 80)}`;
    const head = base(step.cmd[0]);
    if (["npm", "yarn", "npx", "pnpx", "bun", "bunx"].includes(head)) throw new Error(`${label}: ${head} is not followed`);
    if (head === "pnpm") { resolvePnpm(step.cmd, "", label); continue; }
    if (SHELLS.has(head) && step.cmd.slice(1, 3).some((w) => /^-[a-z]*c$/.test(w)) && typeof step.cmd[step.cmd.findIndex((w) => /^-[a-z]*c$/.test(w)) + 1] === "string") {
      resolveScriptText(step.cmd[step.cmd.findIndex((w) => /^-[a-z]*c$/.test(w)) + 1], "", label);
      continue;
    }
    resolveWords(step.cmd, "", "", label);
    for (const arg of step.cmd.slice(1)) addTokens(arg);
  }
  // Install-time hooks run before ANY step: whatever the root package's lifecycle scripts name.
  for (const hook of ["preinstall", "install", "postinstall", "prepare", "prepublish", "prepack", "preprepare", "postprepare"]) if (typeof rootPkg.scripts?.[hook] === "string") addTokens(rootPkg.scripts[hook]);
  addFile("scripts/preflight.mjs");
  addFile("scripts/enforce-pnpm.cjs");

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
    if (/\.(sh|bash|zsh|command)$/.test(f)) {
      // A shell script a step runs: its pnpm calls and the files it executes are followed too.
      resolveScriptText(readFileSync(join(root, f), "utf8"), "", `shell script ${f}`);
      continue;
    }
    if (!/\.(mjs|cjs|js|ts|tsx)$/.test(f)) continue;
    const text = readFileSync(join(root, f), "utf8");
    for (const m of text.matchAll(IMPORT)) {
      const spec = m[1];
      if (spec.startsWith(".")) { const r = resolveRel(f, spec); if (r) addFile(r); }
      else { const name = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]; if (workspaces.has(name)) dirs.add(workspaces.get(name).dir); }
    }
  }
  // A package an executed step uses brings its WORKSPACE DEPENDENCIES with it, transitively.
  const byDir = new Map([...workspaces.values()].map((w) => [w.dir, w]));
  const todo = [...dirs];
  while (todo.length) {
    const w = byDir.get(todo.pop());
    if (!w) continue;
    for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
      for (const dep of Object.keys(w.pkg[field] ?? {})) {
        const d = workspaces.get(dep);
        if (d && !dirs.has(d.dir)) { dirs.add(d.dir); todo.push(d.dir); }
      }
    }
  }
  return { files: [...files].sort(), dirs: [...dirs].sort() };
}

/**
 * The CLI decision, with the network and the derivation injected. `fetchFiles()` returns the parsed first
 * page of the PR's files and `derive()` the executed set; either may throw. Never throws itself and never
 * returns anything but a verdict.
 */
export function decide({ fetchFiles, changedFiles, derive, listTracked }) {
  const count = typeof changedFiles === "string" && /^\d+$/.test(changedFiles) ? Number(changedFiles) : changedFiles;
  let files = null, executed = null, tracked = null;
  try { files = fetchFiles(); } catch { files = null; }
  try { executed = derive(); } catch { executed = null; }
  try { tracked = listTracked(); } catch { tracked = null; }
  try { return classifyMacScope({ files, changedFiles: count, executed, tracked }); } catch { return { sensitive: true, reason: "classifier error", matched: [] }; }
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
    listTracked: () => execFileSync("git", ["ls-files", "-z"], { cwd: process.cwd(), encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 60000 }).split("\0").filter(Boolean),
    fetchFiles: () => {
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? "") || !/^\d+$/.test(pr ?? "")) throw new Error("bad --repo/--pr");
      return JSON.parse(execFileSync("gh", ["api", "-X", "GET", `repos/${repo}/pulls/${pr}/files`, "-f", `per_page=${PAGE_SIZE}`, "-f", "page=1"], { encoding: "utf8", timeout: 60000, stdio: ["ignore", "pipe", "ignore"] }));
    },
  });
  process.stdout.write(outputLines(verdict));
  process.exit(0);
}

if (isMainModule(process.argv[1], import.meta.url)) main(process.argv.slice(2));
