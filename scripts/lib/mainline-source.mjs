// Where a checkout gets mainline from: GitHub, and the exact copy on GitLab when GitHub
// does not answer. Any failure of the primary counts, a missing repository included,
// because a suspended account answers "not found" and not "down".
//
// The newest mainline this checkout has ever confirmed is kept in one local ref. Nothing
// older and nothing beside it replaces it, so an old copy is never taken for current.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";

export const BRANCH = "SignalGrid_Alpha";
export const PRIMARY = { name: "GitHub", url: "https://github.com/DanFashauer/SignalGrid-Review-Hub.git", ref: `refs/heads/${BRANCH}` };
export const STANDBY = { name: "GitLab", url: "https://gitlab.com/DanFashauer/signalgrid-review-hub.git", ref: `refs/heads/standby/${BRANCH}` };
export const LOCAL_REF = "refs/signalgrid/mainline";
const SHA = /^[0-9a-f]{40}$/;

export function runGit(cwd, args, timeoutMs = 120_000) {
  const r = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: timeoutMs,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return { ok: r.status === 0 && !r.error, status: r.status, out: (r.stdout ?? "").trim() };
}

function localHead(git) {
  const r = git(["rev-parse", "--verify", "--quiet", `${LOCAL_REF}^{commit}`]);
  return r.ok && SHA.test(r.out) ? r.out : null;
}

/** How `next` stands to `known`: "first", "same", "newer", "older" or "diverged". */
function compare(git, known, next) {
  if (known === null) return "first";
  if (known === next) return "same";
  if (git(["merge-base", "--is-ancestor", known, next]).status === 0) return "newer";
  if (git(["merge-base", "--is-ancestor", next, known]).status === 0) return "older";
  return "diverged";
}

function take(git, source) {
  // One ref per call: linked worktrees share refs, so a second run must not change what this one reads.
  const incoming = `refs/signalgrid/incoming-${randomUUID()}`;
  try {
    if (!git(["fetch", "--quiet", "--no-tags", source.url, `+${source.ref}:${incoming}`]).ok) return null;
    const r = git(["rev-parse", "--verify", "--quiet", `${incoming}^{commit}`]);
    return r.ok && SHA.test(r.out) ? r.out : null;
  } finally {
    git(["update-ref", "-d", incoming]);
  }
}

/**
 * Fetches mainline into LOCAL_REF. `usable` says that LOCAL_REF holds a mainline to work
 * from; `current` is true only when the primary itself confirmed it.
 */
export function fetchMainline({ cwd, primary = PRIMARY, standby = STANDBY, git = (args) => runGit(cwd, args) }) {
  const known = localHead(git);
  for (const source of [primary, standby]) {
    const next = take(git, source);
    if (next === null) continue;
    const relation = compare(git, known, next);
    if (relation === "diverged" || (relation === "older" && source === primary)) {
      return { usable: false, current: false, source: source.name, head: next, known, reason: `${source.name} has ${next}, which does not follow the mainline last confirmed here (${known}). Nothing was changed.` };
    }
    if (relation === "older") {
      return { usable: true, current: false, source: "local", head: known, known, reason: `${primary.name} did not answer and the copy on ${standby.name} is older (${next}). Kept the newer mainline already here.` };
    }
    if (relation !== "same" && !git(["update-ref", LOCAL_REF, next, known ?? "0".repeat(40)]).ok) {
      return { usable: false, current: false, source: source.name, head: next, known, reason: "The local mainline ref could not be written." };
    }
    const current = source === primary;
    return { usable: true, current, source: source.name, head: next, known, reason: current ? `${primary.name} confirmed it.` : `${primary.name} did not answer. This is the copy on ${standby.name}; it may lack the last merges.` };
  }
  return { usable: false, current: false, source: null, head: null, known, reason: `Neither ${primary.name} nor ${standby.name} answered.${known === null ? "" : ` The last confirmed mainline here is ${known}.`}` };
}

function remoteHead(git, source) {
  const r = git(["ls-remote", source.url, source.ref]);
  const sha = r.ok ? r.out.split(/\s/)[0] : "";
  return SHA.test(sha) ? sha : null;
}

/** Compares the two copies without fetching. An unreadable side is never "equal". */
export function checkCopies({ cwd, primary = PRIMARY, standby = STANDBY, git = (args) => runGit(cwd, args) }) {
  const a = remoteHead(git, primary);
  const b = remoteHead(git, standby);
  return { state: a === null || b === null ? "unknown" : a === b ? "equal" : "different", primary: a, standby: b };
}

/**
 * Brings the standby up to the primary. It never forces: a standby with commits of its own
 * is refused by the push. Without a mainline the primary confirmed, nothing is pushed.
 */
export function copyToStandby({ cwd, primary = PRIMARY, standby = STANDBY, git = (args) => runGit(cwd, args) }) {
  const got = fetchMainline({ cwd, primary, standby, git });
  if (!got.usable || !got.current) return { copied: false, head: null, reason: `${primary.name} did not confirm mainline, so nothing was copied. ${got.reason}` };
  const pushed = git(["push", "--quiet", "-o", "ci.skip", standby.url, `${got.head}:${standby.ref}`]).ok;
  const seen = remoteHead(git, standby);
  if (!pushed || seen !== got.head) return { copied: false, head: got.head, reason: `${standby.name} did not take ${got.head}; it reads ${seen ?? "unreadable"}.` };
  return { copied: true, head: got.head, reason: `${standby.name} now has the same mainline as ${primary.name}.` };
}
