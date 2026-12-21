import {
  closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync,
  statSync, type Stats,
} from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

/** Inputs are canonical absolute paths; a sibling prefix is not containment. */
export function isWithinCollection(root: string, target: string): boolean {
  const child = relative(root, target);
  return child !== "" && child !== ".." && !child.startsWith(`..${sep}`) && !isAbsolute(child);
}

function sameFile(a: Stats, b: Stats): boolean {
  return a.isFile() && b.isFile() && a.dev === b.dev && a.ino === b.ino &&
    a.mode === b.mode && a.nlink === b.nlink && a.size === b.size &&
    a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

/** Read one stable request file, never a lexical alias outside the collection. */
export function readBrunoRequest(collectionRoot: string, requestPath: string): string {
  const requested = resolve(collectionRoot, requestPath);
  if (!isWithinCollection(resolve(collectionRoot), requested)) {
    throw new Error("Request path resolves outside artifacts/api-collection — refused.");
  }
  if (!requested.endsWith(".bru")) throw new Error("Only .bru request files are served by this tool.");

  try {
    const root = realpathSync(collectionRoot);
    if (root !== resolve(collectionRoot)) throw new Error("Collection root is not canonical.");
    const rootInfo = statSync(root);
    const target = realpathSync(requested);
    if (!isWithinCollection(root, target) || !target.endsWith(".bru")) throw new Error("Invalid request file.");
    const namedFileAgrees = (info: Stats): boolean => {
      const currentRoot = lstatSync(root);
      return rootInfo.isDirectory() && currentRoot.isDirectory() &&
        realpathSync(collectionRoot) === root && rootInfo.dev === currentRoot.dev &&
        rootInfo.ino === currentRoot.ino && realpathSync(requested) === target &&
        sameFile(info, lstatSync(target));
    };
    const fd = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const before = fstatSync(fd);
      if (!namedFileAgrees(before)) throw new Error("Request file changed before read.");
      const content = readFileSync(fd, "utf8");
      const after = fstatSync(fd);
      if (!sameFile(before, after) || !namedFileAgrees(after)) throw new Error("Request file changed during read.");
      return content;
    } finally {
      closeSync(fd);
    }
  } catch {
    // File errors can include resolved filesystem paths; none belongs on the wire.
    throw new Error("Bruno request file is unavailable or changed during read — refused.");
  }
}
