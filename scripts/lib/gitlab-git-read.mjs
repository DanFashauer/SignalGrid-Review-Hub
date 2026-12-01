import { spawnSync } from "node:child_process";
import { isAbsolute } from "node:path";
import { tmpdir } from "node:os";

const projectPath = /^https:\/\/gitlab\.com((?:\/[\w][\w.-]*){2,})$/;
const oid = /^(?!0{40}$)[0-9a-f]{40}$/;
const safePath = (value) => typeof value === "string" && value.length <= 4096
  && isAbsolute(value) && !/[\x00-\x1f\x7f%]/.test(value) && !value.includes("${");
const branchName = (value) => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/.test(value)
  && !value.startsWith("refs/") && !value.includes("..")
  && value.split("/").every(part => part && !part.startsWith(".") && !part.endsWith(".") && !part.endsWith(".lock"));
const shellArg = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
const unverified = (reason) => ({ ok: false, reason });

/**
 * Read selected named heads using the Mac's project deploy key. Callers supply a
 * trusted known-hosts file. This verifies advertised Git SHAs, not project ID,
 * protection, hidden claim refs, server claim time, or execution admission.
 */
export function readGitLabGitHeads({ projectUrl, branches, identityFile, knownHostsFile, run = spawnSync } = {}) {
  const match = typeof projectUrl === "string" && !projectUrl.includes("..") && projectPath.exec(projectUrl);
  if (!match || !safePath(identityFile) || !safePath(knownHostsFile) || typeof run !== "function"
    || !Array.isArray(branches) || branches.length < 1 || branches.length > 32
    || ![...branches].every(branchName) || new Set(branches).size !== branches.length) return unverified("invalid_selection");

  const names = new Map(branches.map(branch => [`refs/heads/${branch}`, branch]));
  // SSH parses the -o value as config syntax after the shell has split its arguments.
  const knownHosts = '"' + knownHostsFile.replaceAll("\\", "\\\\").replaceAll('"', '\\"') + '"';
  const ssh = ["/usr/bin/ssh", "-F", "/dev/null", "-o", "BatchMode=yes", "-o", "ConnectTimeout=6", "-o", "StrictHostKeyChecking=yes",
    "-o", "IdentitiesOnly=yes", "-o", "IdentityAgent=none", "-o", "GlobalKnownHostsFile=/dev/null",
    "-o", `UserKnownHostsFile=${knownHosts}`, "-i", identityFile];
  let result;
  try {
    result = run("/usr/bin/git", ["--git-dir=/dev/null", "ls-remote", "--refs", "--exit-code", `git@gitlab.com:${match[1].slice(1)}.git`, ...names.keys()],
      { cwd: tmpdir(), encoding: "utf8", timeout: 12000, maxBuffer: 64 * 1024, env: {
        PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0",
        GIT_SSH_VARIANT: "ssh", GIT_SSH_COMMAND: ssh.map(shellArg).join(" "),
      } });
  } catch { return unverified("git_read_unverified"); }
  if (!result || result.status !== 0 || result.signal !== null || result.error
    || typeof result.stdout !== "string") return unverified("git_read_unverified");

  const heads = new Map();
  for (const line of result.stdout.replace(/\n$/, "").split("\n")) {
    const [sha, ref, extra] = line.split("\t");
    if (!oid.test(sha) || extra !== undefined || !names.has(ref) || heads.has(ref)) return unverified("incomplete_heads");
    heads.set(ref, sha);
  }
  if (heads.size !== names.size) return unverified("incomplete_heads");
  return { ok: true, heads: Object.fromEntries([...names].map(([ref, branch]) => [branch, heads.get(ref)])) };
}
