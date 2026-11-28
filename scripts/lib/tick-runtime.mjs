// Source location is not authority. These roots only restrict where the tick may
// update files; existing activation, privacy and original-attempt checks decide work.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, realpathSync, openSync, closeSync, fstatSync, readSync, constants } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { SCRATCH_GIT_SCRUB } from "./scratch-git.mjs";
import { isMainModule } from "./is-main.mjs";

const GIT = process.platform === "darwin" ? "/Applications/Xcode.app/Contents/Developer/usr/bin/git" : "/usr/bin/git";
function git(root, args) {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" };
  for (const key of SCRATCH_GIT_SCRUB) delete env[key];
  // These are set after scrubbing, rather than inherited from the caller.
  env.GIT_CONFIG_GLOBAL = "/dev/null"; env.GIT_CONFIG_NOSYSTEM = "1";
  const r = spawnSync(GIT, ["--no-replace-objects", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-C", root, ...args],
    { env, encoding: "utf8", timeout: 10_000, maxBuffer: 1024 * 1024 });
  if (r.error || r.signal || r.status !== 0) throw Error("tick runtime Git identity/action refused");
  return r.stdout.replace(/\n$/, "");
}
function physical(path, absent = false) {
  if (typeof path !== "string" || !isAbsolute(path) || /[\r\n\0]/.test(path) || resolve(path) !== path) throw Error("tick runtime requires an absolute physical root");
  let info;
  try { info = lstatSync(path); } catch (e) { if (e.code !== "ENOENT") throw e; }
  if (absent && !info) {
    if (realpathSync(dirname(path)) !== dirname(path)) throw Error("tick runtime parent is aliased");
    return path;
  }
  if (!info?.isDirectory() || realpathSync(path) !== path) throw Error("tick runtime root is aliased or not a directory");
  return path;
}
function gitIdentity(root) {
  physical(root);
  const lines = git(root, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"]).split("\n");
  if (lines.length !== 2 || physical(lines[0]) !== root) throw Error("tick runtime is not a checkout root");
  return { common: physical(lines[1]), head: git(root, ["rev-parse", "--verify", "HEAD"]) };
}
// Identity checks must not execute filters while inspecting source dirtiness.
// Keep the publisher's local-config refusal vocabulary and exact inert setting.
function requireReadOnlyGitConfig(root) {
  const rows = git(root, ["config", "--local", "--no-includes", "--null", "--list"]).split("\0").filter(Boolean);
  let worktree = false;
  for (const row of rows) {
    const key = row.split("\n", 1)[0];
    if (/^extensions\.worktreeconfig$/i.test(key)) { worktree = true; continue; }
    if (/^(?:filter\.|diff\..*\.(?:command|textconv)$|include(?:if)?\.|credential\.|protocol\.|url\..*\.(?:insteadof|pushinsteadof)$|remote\..*\.(?:promisor|partialclonefilter|uploadpack|receivepack|vcs)$|core\.(?:fsmonitor|sshcommand|gitproxy|askpass|alternaterefscommand)$|extensions\.partialclone$)/i.test(key)) throw Error("tick runtime Git execution configuration refused");
  }
  if (!worktree) return;
  const admin = physical(git(root, ["rev-parse", "--absolute-git-dir"]));
  const file = join(admin, "config.worktree");
  let before;
  try { before = lstatSync(file); } catch (error) { if (error.code === "ENOENT") return; throw error; }
  if (!before.isFile() || before.uid !== process.getuid() || before.nlink !== 1 || (before.mode & 0o022) || !(before.mode & 0o400) || before.size > 4096) throw Error("tick runtime worktree configuration refused");
  const identity = st => [st.dev, st.ino, st.size, st.mtimeMs, st.ctimeMs, st.mode, st.uid, st.nlink].join(":");
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (identity(fstatSync(fd)) !== identity(before)) throw Error("tick runtime worktree configuration changed");
    const bytes = readSync(fd, Buffer.alloc(4097), 0, 4097, 0);
    if (bytes !== before.size || identity(fstatSync(fd)) !== identity(before)) throw Error("tick runtime worktree configuration changed");
  } finally { closeSync(fd); }
  const parsed = git("/", ["config", "--file", file, "--no-includes", "--null", "--list"]);
  if (identity(lstatSync(file)) !== identity(before) || parsed !== "codex.localenvironmentconfigpath\n__none__\0") throw Error("tick runtime worktree configuration is not the permitted inert setting");
}
const inside = (a, b) => a === b || relative(a, b).split(sep)[0] !== ".." && !isAbsolute(relative(a, b));

/** Linked checkouts retain ONE existing store. Never use an independent clone. */
export function runtimeContext(executionRoot, workOverride = "") {
  const execution = physical(executionRoot), id = gitIdentity(execution);
  requireReadOnlyGitConfig(execution);
  if (!/^[0-9a-f]{40}$/.test(id.head)) throw Error("tick runtime HEAD is not an exact commit");
  const listing = git(execution, ["worktree", "list", "--porcelain", "-z"]).split("\0");
  const first = listing[0];
  if (!first?.startsWith("worktree ")) throw Error("canonical main worktree is unavailable");
  const canonicalRoot = physical(first.slice(9));
  if (gitIdentity(canonicalRoot).common !== id.common) throw Error("canonical repository identity differs");
  const versions = canonicalRoot + ".tick-runtimes";
  const versioned = inside(versions, execution);
  // A copied/cloned version directory must not silently become a new canonical
  // checkout with a fresh journal namespace.
  if (!versioned && dirname(execution).endsWith(".tick-runtimes")) throw Error("versioned tick source must be linked to its original canonical repository");
  if (versioned) {
    if (execution !== join(versions, id.head) || git(execution, ["rev-parse", "--abbrev-ref", "HEAD"]) !== "HEAD" ||
        git(execution, ["status", "--porcelain", "--untracked-files=all"]) !== "") throw Error("versioned tick runtime source changed or is not detached");
  }
  const workRoot = physical(workOverride || canonicalRoot + ".tick", true);
  if (inside(execution, workRoot) || inside(workRoot, execution) || workRoot === canonicalRoot || inside(versions, workRoot)) throw Error("tick work root collides with executable source");
  if (existsSync(workRoot)) {
    if (gitIdentity(workRoot).common !== id.common) throw Error("tick work root is an independent repository");
    requireReadOnlyGitConfig(workRoot);
  }
  return { executionRoot: execution, canonicalRoot, workRoot, commonDir: id.common, versioned, head: id.head };
}

/** Reading current data requires the exact existing linked checkout, never the
 *  absent location that context deliberately permits before worktree creation. */
export function existingWorkRoot(executionRoot, workRoot) {
  if (typeof workRoot !== "string" || !workRoot) throw Error("existing tick work root required");
  const context = runtimeContext(executionRoot, workRoot);
  const existing = physical(context.workRoot);
  if (gitIdentity(existing).common !== context.commonDir) throw Error("existing tick work root repository differs");
  return existing;
}

/** Explicit installer preparation only. No state creation, approval, service or tick. */
export function prepareRuntime(root) {
  const context = runtimeContext(root);
  if (git(root, ["status", "--porcelain", "--untracked-files=all"]) !== "") throw Error("commit the exact runtime source before installation");
  const versions = context.canonicalRoot + ".tick-runtimes";
  if (!existsSync(versions)) mkdirSync(versions, { mode: 0o700 });
  physical(versions);
  const target = join(versions, context.head);
  if (!existsSync(target)) git(root, ["worktree", "add", "--detach", target, context.head]);
  const prepared = runtimeContext(target);
  if (!prepared.versioned || prepared.commonDir !== context.commonDir) throw Error("prepared runtime is not the original linked repository");
  return target;
}

if (isMainModule(process.argv[1], import.meta.url)) {
  try {
    const [mode, root, work = "", ...extra] = process.argv.slice(2);
    if (extra.length || !root) throw Error("usage: tick-runtime context|prepare|mutable|existing-work <root> [work-root]");
    if (mode === "prepare") { if (work) throw Error("prepare takes only its source root"); console.log(prepareRuntime(root)); }
    else if (mode === "context") {
      const c = runtimeContext(root, work);
      console.log([c.executionRoot, c.canonicalRoot, c.workRoot, c.versioned ? "versioned" : "mutable"].join("\n"));
    } else if (mode === "existing-work") {
      console.log(existingWorkRoot(root, work));
    } else if (mode === "mutable") {
      const c = runtimeContext(root);
      if (c.versioned) throw Error("versioned tick runtime is immutable; update the separate canonical or .tick worktree");
    } else throw Error("unknown tick runtime mode");
  } catch (e) { console.error(`tick-runtime: REFUSED: ${e.message}`); process.exitCode = 1; }
}
