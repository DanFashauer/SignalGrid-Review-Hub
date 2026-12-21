import { spawnSync } from "node:child_process";
import { isAbsolute } from "node:path";
import { tmpdir } from "node:os";
import { refName, validTaskId } from "../work-queue.mjs";
import { isGitLabSeededClaimRef } from "./gitlab-queue-forge.mjs";

const projectPath = /^https:\/\/gitlab\.com((?:\/[\w][\w.-]*){2,})$/;
const oid = /^(?!0{40}$)[0-9a-f]{40}$/;
const safePath = (value) => typeof value === "string" && value.length <= 4096
  && isAbsolute(value) && !/[\x00-\x1f\x7f%]/.test(value) && !value.includes("${");
const branchName = (value) => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/.test(value)
  && !value.startsWith("refs/") && !value.includes("..")
  && value.split("/").every(part => part && !part.startsWith(".") && !part.endsWith(".") && !part.endsWith(".lock"));
const shellArg = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
const unverified = (reason) => ({ ok: false, reason });

function readSelectedGitRefs({ projectUrl, identityFile, knownHostsFile, run = spawnSync }, refs, incomplete) {
  const match = typeof projectUrl === "string" && !projectUrl.includes("..") && projectPath.exec(projectUrl);
  if (!match || !safePath(identityFile) || !safePath(knownHostsFile) || typeof run !== "function") return unverified("invalid_selection");

  // SSH parses the -o value as config syntax after the shell has split its arguments.
  const knownHosts = '"' + knownHostsFile.replaceAll("\\", "\\\\").replaceAll('"', '\\"') + '"';
  const ssh = ["/usr/bin/ssh", "-F", "/dev/null", "-o", "BatchMode=yes", "-o", "ConnectTimeout=6", "-o", "StrictHostKeyChecking=yes",
    "-o", "IdentitiesOnly=yes", "-o", "IdentityAgent=none", "-o", "GlobalKnownHostsFile=/dev/null",
    "-o", `UserKnownHostsFile=${knownHosts}`, "-i", identityFile];
  let result;
  try {
    result = run("/usr/bin/git", ["--git-dir=/dev/null", "ls-remote", "--refs", "--exit-code", `git@gitlab.com:${match[1].slice(1)}.git`, ...refs],
      { cwd: tmpdir(), encoding: "utf8", timeout: 12000, maxBuffer: 64 * 1024, env: {
        PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0",
        GIT_SSH_VARIANT: "ssh", GIT_SSH_COMMAND: ssh.map(shellArg).join(" "),
      } });
  } catch { return unverified("git_read_unverified"); }
  if (!result || result.status !== 0 || result.signal !== null || result.error
    || typeof result.stdout !== "string") return unverified("git_read_unverified");

  const found = new Map();
  for (const line of result.stdout.replace(/\n$/, "").split("\n")) {
    const [sha, ref, extra] = line.split("\t");
    if (!oid.test(sha) || extra !== undefined || !refs.includes(ref) || found.has(ref)) return unverified(incomplete);
    found.set(ref, sha);
  }
  if (found.size !== refs.length) return unverified(incomplete);
  return { ok: true, refs: found };
}

/** Read exact advertised branch tips using the project deploy key and trusted known hosts. */
export function readGitLabGitHeads(options = {}) {
  const { branches } = options;
  if (!Array.isArray(branches) || branches.length < 1 || branches.length > 32) return unverified("invalid_selection");
  const selected = [...branches];
  if (!selected.every(branchName) || new Set(selected).size !== selected.length) return unverified("invalid_selection");
  const names = selected.map(branch => `refs/heads/${branch}`);
  const result = readSelectedGitRefs(options, names, "incomplete_heads");
  if (!result.ok) return result;
  return { ok: true, heads: Object.fromEntries(selected.map((branch, index) => [branch, result.refs.get(names[index])])) };
}

/**
 * Read an advertised claim tip for one task. A hidden, missing or unreadable ref
 * is unresolved. The advertised SHA alone does not establish the claim clock or
 * its provenance, and this reader never grants admission or writes refs.
 */
export function readGitLabGitClaim(options = {}) {
  const { taskId, seededRef } = options;
  if (!validTaskId(taskId) || (seededRef !== undefined && !isGitLabSeededClaimRef(seededRef, taskId))) {
    return unverified("invalid_selection");
  }
  const ref = seededRef ?? `refs/${refName(taskId)}`;
  const result = readSelectedGitRefs(options, [ref], "incomplete_claim");
  if (!result.ok) return result;
  return { ok: true, ref, sha: result.refs.get(ref) };
}
