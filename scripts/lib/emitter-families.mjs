// The emitter-family derivation, ONE copy (BUILD_BACKLOG: "deriveEmitterFamilies exists twice").
//
// A directory under the scan root is an emitter family iff its `resolve.ts` imports
// `createEmitterResolver`, the shared fail-closed factory every emitter resolver is built from.
//
// A missing resolve.ts (ENOENT) is a legitimate skip. Any other read error, or an ENOENT on
// something `isPresent` (an lstat in the real call) sees, means a resolver is PRESENT but
// unreadable, so the family list would silently shrink: it is pushed onto `unreadable` for the
// caller to fail on. An entry NAMED `resolve.ts` at the scan root is never a family directory:
// it is reported too, since the per-family read of `resolve.ts/resolve.ts` would skip it as ENOENT.
// A top-level entry that is not a REACHABLE directory (a dangling symlink, or a link to a file) is reported
// too: once such a replacement is in the index, the child read and the child lstat both say ENOENT and git lists
// only the link's own basename, so every view would agree on one family fewer. `isDirectory` follows links
// (a stat in the real call); the gates always pass it, and fixtures that pass none keep the old behaviour.
export function deriveEmitterFamilies(readDir, readFile, unreadable = [], isPresent = () => false, isDirectory = () => true) {
  const families = [];
  for (const entry of readDir()) {
    if (entry === "resolve.ts") {
      unreadable.push("resolve.ts: an entry named resolve.ts sits at the scan root, not inside a family directory");
      continue;
    }
    let src;
    try { src = readFile(`${entry}/resolve.ts`); }
    catch (e) {
      if (e.code !== "ENOENT") unreadable.push(`${entry}/resolve.ts: ${e.message}`);
      else if (isPresent(`${entry}/resolve.ts`)) unreadable.push(`${entry}/resolve.ts: present but unreadable (${e.message})`);
      else if (!isDirectory(entry)) unreadable.push(`${entry}: a top-level entry that is not a reachable directory (a dangling symlink or a link to a file), so a family there could not be read`);
      continue;
    }
    if (/createEmitterResolver/.test(src)) families.push(entry);
  }
  return families.sort();
}

// The cross-check's two further views of "which directories are emitter families". NEITHER goes
// through readDir (the top-level directory listing the derivation above uses), so a family moved
// one level down, nested, or reached through a symlink the listing drops is still seen. Both walk
// `listFiles()`: every path under the scan root, relative to it, tracked or untracked (the real
// call is `git ls-files -co --exclude-standard`).
//   · RESOLVERS — a `resolve.ts` ANYWHERE under the root that imports createEmitterResolver.
//   · BARRELS   — an `index.ts` ANYWHERE under the root that does `export * from "./resolve"`.
// The barrel is read from index.ts, never resolve.ts, so a resolve.ts that is deleted, renamed or
// stripped of the factory import leaves the barrel still naming the family.
// (adapters/emit-gate.ts lists families only in prose, so it cannot be a machine source, and a
// directory holding a *-connector.ts is no family signal: ~45 such directories are not emitters.)
const BARREL_EXPORTS_RESOLVE = /export\s*\*\s*from\s*["']\.\/resolve(?:\.js|\.ts)?["']/;
const dirOf = (p) => p.split("/").slice(0, -1).join("/") || ".";

export function listedFamilies(listFiles, readFile, unreadable = []) {
  const resolvers = new Set();
  const barrels = new Set();
  const files = listFiles();
  for (const p of files) {
    const base = p.split("/").pop();
    if (base !== "resolve.ts" && base !== "index.ts") continue;
    let src;
    try { src = readFile(p); }
    catch (e) { unreadable.push(`${p}: listed by git but cannot be read (${e.message})`); continue; }
    if (base === "resolve.ts" && /createEmitterResolver/.test(src)) resolvers.add(dirOf(p));
    if (base === "index.ts" && BARREL_EXPORTS_RESOLVE.test(src)) barrels.add(dirOf(p));
  }
  return { resolvers: [...resolvers].sort(), barrels: [...barrels].sort() };
}

// Every family seen by one source and not all three, named with who saw it. Empty = agreement.
// Zero families in all three is a broken derivation, not agreement.
export function crossCheckEmitterFamilies(derived, listed) {
  const views = [["the top-level resolve.ts derivation", derived], ["a resolve.ts importing createEmitterResolver (git-listed, any depth)", listed.resolvers], ["an index.ts exporting ./resolve (git-listed, any depth)", listed.barrels]];
  const all = [...new Set(views.flatMap(([, v]) => v))].sort();
  const problems = [];
  for (const f of all) {
    const seen = views.filter(([, v]) => v.includes(f)).map(([n]) => n);
    const missing = views.filter(([, v]) => !v.includes(f)).map(([n]) => n);
    if (missing.length > 0) problems.push(`${f}: seen by ${seen.join("; ")} — NOT seen by ${missing.join("; ")}`);
  }
  if (all.length === 0) problems.push("no emitter family derived from any source");
  return problems;
}

// The gates call this. `listFiles` throwing (not a git repo, git missing) is itself reported, never skipped.
export function emitterFamilyScan(readDir, readFile, isPresent, listFiles, isDirectory = () => true) {
  const unreadable = [];
  const families = deriveEmitterFamilies(readDir, readFile, unreadable, isPresent, isDirectory);
  let listed = { resolvers: [], barrels: [] };
  try { listed = listedFamilies(listFiles, readFile, unreadable); }
  catch (e) { unreadable.push(`file listing failed: ${e.message}`); }
  return { families, unreadable, disagreements: crossCheckEmitterFamilies(families, listed) };
}

// Top-level directory names for the real tree: real directories AND symlinks, so a symlinked
// family directory is not silently dropped by a Dirent that says "not a directory".
export function topLevelEntries(dirents) {
  return dirents.filter((d) => d.isDirectory() || d.isSymbolicLink()).map((d) => d.name);
}
