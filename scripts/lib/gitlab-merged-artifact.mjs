import { spawnSync } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const TARGET = "refs/heads/SignalGrid_Alpha";
const MAX_DIFF_BYTES = 1 << 20;
const MAX_GIT_STDERR_BYTES = 4096;
const MAX_FIRST_PARENT_COMMITS = 4096;
const oid = value => typeof value === "string" && /^(?!0{40}$)[0-9a-f]{40}$/.test(value);

function named(path) {
  try { return lstatSync(path, { bigint: true }); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

function directory(path) {
  const stat = named(path);
  return stat?.isDirectory() && stat.uid === BigInt(process.getuid())
    && (stat.mode & 0o022n) === 0n && realpathSync(path) === path
    ? [stat.dev, stat.ino, stat.uid, stat.mode] : null;
}

/** Verify the ordinary two-parent merge and retain a final local currentness check. */
export function verifyGitLabMergedArtifact({ root, base, head, tree, merge, tip, deadline }) {
  const held = reasonCode => ({ reasonCode });
  if (typeof root !== "string" || !isAbsolute(root) || root.length > 4096
    || ![base, head, tree, merge, tip].every(oid) || !Number.isFinite(deadline)) return held("merge_object_store_unverified");
  try {
    if (!directory(root)) return held("merge_object_store_unverified");
    const child = join(root, ".git");
    const gitDir = named(child) ? child : root;
    const identities = () => {
      const dirs = [root, gitDir, join(gitDir, "objects")].map(directory);
      const redirects = ["commondir", "info/grafts", "objects/info/alternates", "objects/info/http-alternates"];
      return dirs.every(Boolean) && redirects.every(path => named(join(gitDir, path)) === null) ? dirs : null;
    };
    const identity = identities();
    if (!identity) return held("merge_object_store_unverified");
    const custodyCurrent = () => isDeepStrictEqual(identity, identities());

    function read(args, stdoutLimit = 16384) {
      const remaining = Math.floor(deadline - performance.now());
      if (remaining < 1 || !custodyCurrent()) return null;
      const result = spawnSync("/usr/bin/git", ["--no-replace-objects", "--no-optional-locks",
        "--literal-pathspecs", "--git-dir=" + gitDir, "-c", "core.fsmonitor=false", ...args], {
        cwd: root, timeout: Math.min(2000, remaining),
        // spawnSync shares this limit across stdout and Git's stderr diagnostics.
        maxBuffer: stdoutLimit + MAX_GIT_STDERR_BYTES,
        env: { PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_GRAFT_FILE: "/dev/null", GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "", GIT_TERMINAL_PROMPT: "0" },
      });
      return result.status === 0 && result.signal === null && !result.error && performance.now() < deadline
        && Buffer.isBuffer(result.stdout) && result.stdout.length <= stdoutLimit
        && Buffer.isBuffer(result.stderr) && result.stderr.length <= MAX_GIT_STDERR_BYTES
        && custodyCurrent() ? result.stdout : null;
    }
    const text = args => read(args)?.toString("utf8");
    const current = () => text(["rev-parse", "--verify", TARGET]) === tip + "\n";
    if (text(["rev-parse", "--is-bare-repository"]) !== (gitDir === root ? "true\n" : "false\n")
      || text(["rev-parse", "--is-shallow-repository"]) !== "false\n"
      || read(["for-each-ref", "--count=1", "--format=%(refname)", "refs/replace/"])?.length !== 0) {
      return held("merge_object_store_unverified");
    }
    const firstParent = read(["rev-list", "--first-parent", "--max-count=" + MAX_FIRST_PARENT_COMMITS, tip],
      MAX_FIRST_PARENT_COMMITS * 41)?.toString("utf8");
    const alpha = firstParent?.endsWith("\n") ? firstParent.slice(0, -1).split("\n") : [];
    const mergeIndex = alpha.indexOf(merge);
    const parents = text(["rev-list", "--max-count=1", "--parents", merge])?.trimEnd().split(" ");
    if (!current() || alpha[0] !== tip || !alpha.every(oid) || mergeIndex < 0
      || alpha.indexOf(base) <= mergeIndex || parents?.length !== 3 || parents[0] !== merge
      || parents[1] !== alpha[mergeIndex + 1] || parents[2] !== head
      || read(["merge-base", "--is-ancestor", base, head])?.length !== 0) return held("merge_lineage_unverified");
    if (text(["rev-parse", "--verify", head + "^{tree}"]) !== tree + "\n") return held("merge_artifact_unverified");
    function changes(from, to) {
      return read(["diff-tree", "--no-commit-id", "--raw", "--no-abbrev", "--no-renames", "--no-ext-diff",
        "--no-textconv", "--ignore-submodules=none", "-r", "-z", from, to], MAX_DIFF_BYTES);
    }
    const expectedDiff = changes(base, head), appliedDiff = changes(parents[1], merge);
    if (!expectedDiff?.length || !appliedDiff?.equals(expectedDiff)) return held("merge_artifact_unverified");
    return { current, custodyCurrent };
  } catch {
    return held("merge_object_store_unverified");
  }
}
