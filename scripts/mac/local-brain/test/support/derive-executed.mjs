// derive-executed.mjs — TEST-ONLY. The cross-check instrument for scripts/mac/mac-scope.mjs (#2635).
//
// The required check's decision does NOT use this file. mac-scope.mjs decides "not applicable" only
// when every changed path is on its explicit EXEMPT allowlist; anything else is applicable, with no
// derivation. This resolver lists (an UNDER-approximation of) the files a macOS preflight run
// executes, by reading preflight's STEPS, following `pnpm run` into workspace packages, and walking
// static imports. The landing-lane fourth review of #2671 listed shell shapes it does not follow
// (`bash -euo pipefail -c`, `concurrently`, `node -e "import(...)"`, turbo/make/xargs, run-time
// spawns, ...). That is why it is only a cross-check: mac-scope.test.mjs asserts no EXEMPT pattern
// matches anything in this set, so a gap here weakens a test, never the required check.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize } from "node:path";

/**
 * `preflight.mjs --list-steps` output -> the step array. The list is ONE JSON line, but it is not always
 * the only line: off linux-x64 (so on every Mac) preflight first prints "ℹ native web build unavailable
 * on <target> …". Parsing the whole output crashed this suite on the hosted macOS slices and nowhere
 * else. The list is the LAST line that starts with "["; no such line, or one that is not an array of
 * steps, throws.
 */
export function parseStepListing(text) {
  const line = String(text ?? "").split("\n").map((l) => l.trim()).filter((l) => l.startsWith("[")).pop();
  if (line === undefined) throw new Error("preflight --list-steps printed no step list");
  const steps = JSON.parse(line);
  if (!Array.isArray(steps)) throw new Error("preflight --list-steps did not print an array");
  return steps;
}

/**
 * STEPS `cmd` (from `node scripts/preflight.mjs --list-steps`), the scripts a `pnpm run` step names in
 * package.json, and their static imports, transitively. A workspace package that is imported, or named
 * by `pnpm --filter`, is returned whole as a `dirs` prefix. Throws on any failure: the caller fails closed.
 */
export function deriveExecuted(root) {
  const steps = parseStepListing(execFileSync(process.execPath, ["scripts/preflight.mjs", "--list-steps"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 120000 }));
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

