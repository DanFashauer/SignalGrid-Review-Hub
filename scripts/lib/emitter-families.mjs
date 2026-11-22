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
export function deriveEmitterFamilies(readDir, readFile, unreadable = [], isPresent = () => false) {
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
      continue;
    }
    if (/createEmitterResolver/.test(src)) families.push(entry);
  }
  return families.sort();
}

// The SECOND, independent source: a family's barrel (`index.ts`) re-exports its resolver
// (`export * from "./resolve"`). That is read from index.ts, never from resolve.ts, so deleting or
// renaming a resolve.ts leaves the barrel naming the family. (adapters/emit-gate.ts carries its
// family list only in prose, so it cannot be a machine source; a directory holding a
// *-connector.ts is no family signal either, ~45 such directories are not emitters.)
const BARREL_EXPORTS_RESOLVE = /export\s*\*\s*from\s*["']\.\/resolve(?:\.js|\.ts)?["']/;
export function deriveBarrelFamilies(readDir, readFile, unreadable = []) {
  const families = [];
  for (const entry of readDir()) {
    if (entry === "resolve.ts") continue;
    let src;
    try { src = readFile(`${entry}/index.ts`); }
    catch (e) { if (e.code !== "ENOENT") unreadable.push(`${entry}/index.ts: ${e.message}`); continue; }
    if (BARREL_EXPORTS_RESOLVE.test(src)) families.push(entry);
  }
  return families.sort();
}

// Any family in exactly one source, named. Empty = agreement. Zero families in both is a broken
// derivation, not agreement.
export function crossCheckEmitterFamilies(fromResolvers, fromBarrels) {
  const problems = [];
  for (const f of fromResolvers) if (!fromBarrels.includes(f)) problems.push(`${f}: resolve.ts imports createEmitterResolver but ${f}/index.ts does not \`export * from "./resolve"\``);
  for (const f of fromBarrels) if (!fromResolvers.includes(f)) problems.push(`${f}: ${f}/index.ts exports "./resolve" but ${f}/resolve.ts is missing or no longer imports createEmitterResolver`);
  if (fromResolvers.length === 0 && fromBarrels.length === 0) problems.push("no emitter family derived from either source");
  return problems;
}

// Both gates call this: derive from both sources, fail on any disagreement or unreadable input.
export function emitterFamilyScan(readDir, readFile, isPresent = () => false) {
  const unreadable = [];
  const families = deriveEmitterFamilies(readDir, readFile, unreadable, isPresent);
  const barrel = deriveBarrelFamilies(readDir, readFile, unreadable);
  return { families, unreadable, disagreements: crossCheckEmitterFamilies(families, barrel) };
}
