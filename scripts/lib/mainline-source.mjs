// Where a checkout gets mainline from: GitHub, and the exact copy on GitLab when GitHub
// does not answer. Any failure of the primary counts, a missing repository included,
// because a suspended account answers "not found" and not "down".
//
// Two local refs. CONFIRMED_REF is what GitHub itself last gave; GitHub is compared with
// that alone, so a commit that only the backup had never blocks GitHub afterwards.
// LOCAL_REF is the mainline to work from; an older backup never replaces it.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";

export const BRANCH = "SignalGrid_Alpha";
export const PRIMARY = { name: "GitHub", url: "https://github.com/DanFashauer/SignalGrid-Review-Hub.git", ref: `refs/heads/${BRANCH}` };
export const STANDBY = { name: "GitLab", url: "https://gitlab.com/DanFashauer/signalgrid-review-hub.git", ref: `refs/heads/standby/${BRANCH}` };
export const LOCAL_REF = "refs/signalgrid/mainline";
export const CONFIRMED_REF = "refs/signalgrid/mainline-confirmed";
const SHA = /^[0-9a-f]{40}$/;

// The calls whose failure somebody has to repair. The others ask a question, and "no" is an answer.
const TELLS = new Set(["ls-remote", "fetch", "push", "update-ref"]);
const toStderr = (line) => process.stderr.write(`${line}\n`);

/** Git's own words on a failure, at most six lines, without a sign-in that stood in an address. */
function why(r) {
  const words = `${r.error?.message ?? ""}\n${r.stderr ?? ""}`.replace(/:\/\/[^/\s]*@/g, "://").replace(/[^\P{Cc}\n]/gu, " ");
  return words.split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 6).join(" | ").slice(0, 600) || `exit ${r.status}`;
}

export function runGit(cwd, args, timeoutMs = 120_000, warn = toStderr) {
  const r = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: timeoutMs,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  const ok = r.status === 0 && !r.error;
  if (!ok && TELLS.has(args[0])) warn(`git ${args[0]} failed: ${why(r)}`);
  return { ok, status: r.status, out: (r.stdout ?? "").trim() };
}

function headOf(git, ref) {
  // Without the exact ref, `rev-parse` may fall back to a tag that carries its name.
  if (!git(["show-ref", "--verify", ref]).ok) return null;
  const r = git(["rev-parse", "--verify", `${ref}^{commit}`]);
  return r.ok && SHA.test(r.out) ? r.out : null;
}

const isShallow = (git) => git(["rev-parse", "--is-shallow-repository"]).out === "true";

/** How `next` stands to `known`: "first", "same", "newer", "older" or "diverged". */
function compare(git, known, next) {
  if (known === null) return "first";
  if (known === next) return "same";
  if (git(["merge-base", "--is-ancestor", known, next]).status === 0) return "newer";
  if (git(["merge-base", "--is-ancestor", next, known]).status === 0) return "older";
  return "diverged";
}

const follows = (relation) => relation === "same" || relation === "newer";

/** The commit of exactly this ref. `ls-remote` also lists refs that only END in the name, so the name is compared. */
function remoteHead(git, source) {
  const r = git(["ls-remote", source.url, source.ref]);
  if (!r.ok) return null;
  const sha = r.out.split("\n").map((line) => line.split("\t")).find(([, name]) => name === source.ref)?.[0] ?? "";
  return SHA.test(sha) ? sha : null;
}

function take(git, source) {
  // The commit is fetched, not the name: without the exact ref, `git fetch` may fall back to a tag that carries its name.
  const sha = remoteHead(git, source);
  if (sha === null) return null;
  // One ref per call: linked worktrees share refs, so a second run must not change what this one reads.
  const incoming = `refs/signalgrid/incoming-${randomUUID()}`;
  // In a shallow repository git cannot tell newer from beside, so the history is completed once.
  // This depth means all of it; unlike --unshallow it also works when another run was first.
  const full = isShallow(git) ? ["--depth=2147483647"] : [];
  try {
    if (!git(["fetch", "--no-tags", ...full, source.url, `+${sha}:${incoming}`]).ok) return null;
    return headOf(git, incoming);
  } finally {
    git(["update-ref", "-d", incoming]);
  }
}

/** Moves a ref only when it still holds what was read before; git checks that even when nothing changes. */
const move = (git, ref, next, before) => git(["update-ref", ref, next, before ?? "0".repeat(40)]).ok;

/**
 * Fetches mainline into LOCAL_REF. `usable` says that LOCAL_REF holds a mainline to work
 * from; `current` is true only when the primary itself confirmed it.
 */
export function fetchMainline({ cwd, primary = PRIMARY, standby = STANDBY, git = (args) => runGit(cwd, args) }) {
  const local = headOf(git, LOCAL_REF);
  const confirmed = headOf(git, CONFIRMED_REF);
  const unwritten = (source, head, known) => ({ usable: false, current: false, source, head, known, reason: "The local mainline refs could not be written; another run may have moved them. Run it again." });

  const fromPrimary = take(git, primary);
  if (fromPrimary !== null) {
    const result = { source: primary.name, head: fromPrimary, known: confirmed };
    if (["older", "diverged"].includes(compare(git, confirmed, fromPrimary))) {
      return { usable: false, current: false, ...result, reason: `${primary.name} has ${fromPrimary}, which does not follow the mainline it last confirmed here (${confirmed}). Nothing was changed.` };
    }
    if (!move(git, CONFIRMED_REF, fromPrimary, confirmed) || !move(git, LOCAL_REF, fromPrimary, local)) return unwritten(primary.name, fromPrimary, confirmed);
    const dropped = ["older", "diverged"].includes(compare(git, local, fromPrimary));
    return { usable: true, current: true, ...result, reason: `${primary.name} confirmed it.${dropped ? ` The backup had given ${local}, which ${primary.name} does not have.` : ""}` };
  }

  // A run that wrote only the confirmed ref left LOCAL_REF behind it; what GitHub confirmed counts then.
  const fromStandby = take(git, standby);
  const order = confirmed === null ? "newer" : local === null ? "older" : compare(git, confirmed, local);
  const unsure = order === "diverged" && isShallow(git);
  const known = unsure || follows(order) ? local : confirmed;
  if (fromStandby === null) {
    return { usable: false, current: false, source: null, head: null, known, reason: `Neither ${primary.name} nor ${standby.name} answered.${known === null ? "" : ` The last mainline here is ${known}.`}` };
  }
  // When it is unclear which of the two is newer, only a backup that follows both is safe.
  if (unsure && ![confirmed, local].every((here) => follows(compare(git, here, fromStandby)))) {
    return { usable: false, current: false, source: standby.name, head: fromStandby, known, reason: `${primary.name} did not answer, and this repository is shallow, so it is unclear whether ${confirmed} or ${local} is the newer mainline here. Nothing was changed.` };
  }
  const relation = compare(git, known, fromStandby);
  // Read again after the write: another run may have had GitHub confirm something newer meanwhile.
  const moveUnlessConfirmed = (next) => move(git, LOCAL_REF, next, local) && headOf(git, CONFIRMED_REF) === confirmed;
  // The backup cannot complete a history it does not have; then the two cannot be compared.
  const unclear = relation === "diverged" && isShallow(git);
  if (relation === "diverged" && !unclear) {
    return { usable: false, current: false, source: standby.name, head: fromStandby, known, reason: `${standby.name} has ${fromStandby}, which does not follow the mainline here (${known}). Nothing was changed.` };
  }
  if (relation === "older" || unclear) {
    if (!moveUnlessConfirmed(known)) return unwritten("local", known, known);
    return { usable: true, current: false, source: "local", head: known, known, reason: `${primary.name} did not answer and the copy on ${standby.name} (${fromStandby}) ${unclear ? "cannot be compared in this shallow repository. Kept the mainline" : "is older. Kept the newer mainline"} already here.` };
  }
  if (!moveUnlessConfirmed(fromStandby)) return unwritten(standby.name, fromStandby, known);
  return { usable: true, current: false, source: standby.name, head: fromStandby, known, reason: `${primary.name} did not answer. This is the copy on ${standby.name}; it may differ from ${primary.name} until ${primary.name} answers.` };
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
  const pushed = git(["push", "--no-follow-tags", "-o", "ci.skip", standby.url, `${got.head}:${standby.ref}`]).ok;
  const seen = remoteHead(git, standby);
  if (!pushed || seen !== got.head) return { copied: false, head: got.head, reason: `${standby.name} did not take ${got.head}; it reads ${seen ?? "unreadable"}.` };
  return { copied: true, head: got.head, reason: `${standby.name} now has the same mainline as ${primary.name}.` };
}
