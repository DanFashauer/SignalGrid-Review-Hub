#!/usr/bin/env node
// work-queue.mjs — ONE queue every lane claims from, so no two lanes build the same task.
//
//   node scripts/work-queue.mjs list [--json]
//   node scripts/work-queue.mjs cloud-intake --snapshot <open-issues.json>   (read only; handoffs from mainline only, #2735)
//   node scripts/work-queue.mjs gitlab-intake --project-id N --project-url <url> --snapshot <issues.json>
//   node scripts/work-queue.mjs claim  --lane <lane> [--task <id>] [--model <m>] [--lease-min N]
//                                      → prints {task, token}; keep the token, it is the holder's proof
//   node scripts/work-queue.mjs move   --lane <lane> --token <t> --task <id> --state <s> [--pr N --head <sha>]
//   node scripts/work-queue.mjs review --lane codex|cloud-claude --task <id> --pr N --head <sha>
//   node scripts/work-queue.mjs recover --lane owner --task <id> --witness "<what was checked>"   (annotates; never frees)
//   node scripts/work-queue.mjs --self-test
//
// WHY THIS EXISTS. The owner's /goal (2026-10-29): "the second brain [should have] a
// queue system to hand off instead of everyone trying [to] do the same tasks at once".
// Before this, each lane claimed work its own way — a `mac/build-row-*` branch, an HTML
// marker in an issue comment, `job-state.mjs` inside one Mac process — and none of them
// was atomic ACROSS machines. Proposal and division of work: issue #1546 (the cloud lane
// builds this file; the Mac brain and Codex wire their builders to it).
//
// THE CLAIM is a git ref on the Hub, the one place every lane can reach:
//   refs/queue/claims/<hex of the task id>   (hex: reversible, always a valid ref name)
// - Creating it is atomic: the second creator gets HTTP 422 and moves on.
// - Every later change is a NEW commit whose parent is the current tip, written with a
//   fast-forward-only update: a compare-and-swap. A lane that lost the race fails and
//   never overwrites. Nothing is ever deleted. Claim refs sit outside refs/heads, so the
//   branch estate does not grow.
// - The commit message is the claim, as one JSON line. Its time is the SERVER's commit
//   date (no client clock is written).
// - ONE claim per PR (`pr:N`), whatever the action: a fix and a refresh of the same
//   branch are the same lock. The action is metadata on the claim. A `done` claim is final
//   for its action at its head; a NEW head or a NEW action opens a fresh cycle, which
//   fast-forwards on top of the old record.
//
// A LEASE NEVER FREES A CLAIM. An expired lease only marks the claim STALE in `list`:
// the old run may still be working, or a request it sent may still land, so elapsed time
// is not evidence that it stopped. A claim is freed ONLY by its holder releasing it with
// the token. The owner's `recover` records on a STALE claim what a person checked, but
// frees nothing: a typed note is not proof that the old attempt ended, and until a trusted
// recovery check exists (one that verifies the exact attempt and its process/provider
// outcome) a dead holder's task stays held and is listed for a person. The lease runs from the holder's own
// last claim/move commit (`leaseFrom` when a review has written on top), so a review
// never makes a dead holder look alive.
//
// LIFECYCLE (the owner's flow), enforced as a transition table:
//   claimed → built → pr → merged → done        (any of the first three → released;
//                                                 owner `recover` annotates only)
//   pr needs --pr and --head; merged needs BOTH reviews recorded against that same PR and
//   head; done only follows merged; released hands the task back to the queue.
//   A review is recorded by its own lane (codex / cloud-claude) only while the claim is at
//   `pr`, bound to {pr, head}; it changes nothing else on the claim.
//
// TRUST MODEL, stated rather than implied: lanes are processes the owner runs. `--lane`
// is self-declared. The holder TOKEN (random, only its hash is stored) proves continuity
// — that a move comes from the run that claimed — not identity. A review's "independence"
// rests on each system using its own credentials; this file records which lane said it
// reviewed which head, and refuses `merged` without both.
//
// FAIL-CLOSED: a claim that cannot be read refuses the claim; a malformed claim, or one
// whose body names a different task, is held, never free. Only a 422 counts as a lost
// race; any other forge error stops the run after re-reading what actually happened.
//
// PRIVACY: a task carries an id, a kind and a source; a claim carries lane, model, state,
// PR number and head sha. Nothing from the private Obsidian vault is ever written here.

import { spawnSync } from "node:child_process";
import { isDeepStrictEqual, types } from "node:util";
import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isMainModule } from "./lib/is-main.mjs";
import { GITLAB } from "./lib/forge.mjs";
import { gitLabIssueSource } from "./lib/gitlab-issue-url.mjs";
import { gitLabTimestampNs } from "./lib/gitlab-timestamp.mjs";
import { gitLabOriginalSeededClaim, gitLabSelectedSeededClaimSlot, gitLabSupportsGuardedClaimUpdate,
  gitLabVacantClaimSlot, inspectGitLabSeededReviewedClaim, isGitLabQueueForge, isGitLabUnreadableClaimParentTree } from "./lib/gitlab-queue-forge.mjs";
import { isGitLabDraftProposalSelection, observeGitLabDraftProposal } from "./lib/gitlab-merge-collector.mjs";
import { prepareGitLabSeededMergeSettlement } from "./lib/gitlab-draft-create.mjs";
import { offerFor, issueTaskSha256, validateHandoff } from "./lib/cloud-handoff.mjs";
import { gitMainline, handoffSource, MAINLINE_REF } from "./lib/cloud-handoff-source.mjs";
import JobState from "./mac/local-brain/job-state.mjs";
import { validDiagnosis, validFailover, FAILOVER_CAUSES } from "./lib/brain-failover.mjs";

const REPO = GITLAB.path;
const BASE = "SignalGrid_Alpha";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const CLAIM_PREFIX = "queue/claims/";
export const LANES = new Set(["mac-brain", "codex", "cloud-claude", "owner"]);
const REVIEW_LANES = new Set(["codex", "cloud-claude"]);
/** Holder moves: from → allowed next states (a state to itself is a renew). */
export const TRANSITIONS = {
  claimed: ["claimed", "built", "pr", "released"],
  built: ["built", "pr", "released"],
  pr: ["pr", "merged", "released"],
  merged: ["done"],
  done: [],
  released: [],
};
const FINAL = new Set(["merged", "done"]);
export const LEASE_MIN = { min: 5, max: 720, default: 120 };
const SHA = /^[0-9a-f]{40}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const ROUTE_UNITS = ["decision", "pass:1", "pass:2", "pass:3", "pass:4"];

// ── ids ──────────────────────────────────────────────────────────────────────
// 120 characters → 240 hex: stays inside one ref path component on every filesystem.
export const validTaskId = (id) => typeof id === "string" && id.length <= 120 && /^[a-z][a-z0-9-]*:[!-~]+$/.test(id);
export const refName = (id) => {
  if (!validTaskId(id)) throw new TypeError(`invalid task id: ${JSON.stringify(id)}`);
  return CLAIM_PREFIX + Buffer.from(id, "utf8").toString("hex");
};
export const idOfRef = (name) => Buffer.from(name.slice(CLAIM_PREFIX.length), "hex").toString("utf8");
const hash = (token) => createHash("sha256").update(String(token)).digest("hex");

const nullOr = (v, ok) => v === undefined || v === null || ok(v);
const validReview = (rv) => rv && typeof rv === "object" && Number.isSafeInteger(rv.pr) && SHA.test(rv.headSha ?? "");
const exactKeys = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const textField = (value, max) => typeof value === "string" && value.length <= max && value.trim().length > 0;
const optionalKeys = (value, required, optional) => exactKeys(value,
  [...required, ...optional.filter((key) => value && Object.hasOwn(value, key))]);

function validParentTerminal(terminal, disposition) {
  if (terminal === null) return disposition === null;
  if (!exactKeys(terminal, ["status", "signal", "spawnError", "ownedChildrenJoined", "resultRef"])) return false;
  const { status, signal, spawnError, ownedChildrenJoined, resultRef } = terminal;
  if (!(status === null || (Number.isInteger(status) && status >= 0 && status <= 255))
    || !(signal === null || (typeof signal === "string" && /^SIG[A-Z0-9]{2,12}$/.test(signal)))
    || !(spawnError === null || (typeof spawnError === "string" && /^[A-Z0-9_]{1,32}$/.test(spawnError)))
    || (status !== null && signal !== null)
    || typeof ownedChildrenJoined !== "boolean"
    || !(resultRef === null || (typeof resultRef === "string" && DIGEST.test(resultRef)))) return false;
  if (disposition === null) return true;
  if (!ownedChildrenJoined || resultRef === null) return false;
  if (disposition === "completed") return status === 0 && signal === null && spawnError === null;
  if (disposition === "not_started") return signal === null && (status !== null || spawnError !== null);
  return status !== null || signal !== null || spawnError !== null;
}

const PROOF_COUNTS = ["failed", "errors", "cancelled", "todo"];
const PASS_FIELDS = ["pass", "lane", "tier", "provider", "model", "effort", "headIn", "headOut"];
const findings = (rows) => Array.isArray(rows) && rows.every((row) => optionalKeys(row, ["id"], ["severity", "text"])
  && textField(row.id, 256) && ["severity", "text"].every((key) => !Object.hasOwn(row, key) || typeof row[key] === "string"));
const answers = (rows) => Array.isArray(rows) && rows.every((row) => exactKeys(row, ["id", "disposition"])
  && textField(row.id, 256) && typeof row.disposition === "string");

// The coordinator supplies public-safe receipt text. Only the documented receipt fields
// cross into the claim, so unused payload fields cannot carry raw account/host observations.
function publicPass(details, unit) {
  const fields = unit === 2 ? ["findings"]
    : unit === 3 ? ["proof", "findingsAnswered", "openFindings"]
      : unit === 4 ? ["deliveredRef", "ownerGated", "reviewFindings", "findingsAnswered", "openFindings"] : [];
  // A failed-over pass (DR-072) carries one more field: the lane and provider that actually ran, and why.
  const failover = details && Object.hasOwn(details, "failover") ? details.failover : undefined;
  if (failover !== undefined && !validFailover(failover, ROUTE_UNITS[unit])) return false;
  if (!exactKeys(details, [...PASS_FIELDS, ...fields, ...(failover === undefined ? [] : ["failover"])]) || details.pass !== unit
    || !["headIn", "headOut"].every((key) => typeof details[key] === "string" && SHA.test(details[key]))
    || !["tier", "provider", "model", "effort"].every((key) => details[key] === null || typeof details[key] === "string")) return false;
  if (unit === 2) return findings(details.findings);
  if (unit === 3) return answers(details.findingsAnswered) && findings(details.openFindings)
    && optionalKeys(details.proof, ["command", "exitCode", "tests", "pass", "fail", "skipped", "changedFiles"], PROOF_COUNTS)
    && typeof details.proof.command === "string" && Array.isArray(details.proof.changedFiles)
    && details.proof.changedFiles.every((path) => typeof path === "string")
    && ["exitCode", "tests", "pass", "fail", "skipped", ...PROOF_COUNTS].every((key) =>
      !Object.hasOwn(details.proof, key) || Number.isSafeInteger(details.proof[key]));
  return unit !== 4 || (typeof details.ownerGated === "boolean" && textField(details.deliveredRef, 4096)
    && findings(details.reviewFindings) && answers(details.findingsAnswered) && findings(details.openFindings));
}

function completedUnits(job, binding) {
  if (job.status === "PENDING") return 0;
  const checkpoints = job.checkpoints;
  const decision = checkpoints[0];
  if (job.stateVersion !== checkpoints.length + 2 || decision?.type !== "decision"
    || !checkpoints.every((entry) => exactKeys(entry, ["id", "type", "timestamp", "workerId", "details"]))) return -1;
  const first = decision.details;
  // A decision that failed over from Bonsai (DR-072) ran on a local Claude or Codex session, still at max
  // effort and still edit-free; it names its own model and carries the failover record.
  const decided = first && Object.hasOwn(first, "failover") ? first.failover : undefined;
  if (decided !== undefined && !validFailover(decided, "decision")) return -1;
  if (!exactKeys(first, ["ok", "head", "model", "effort", "source", "plan", "changedFiles", ...(decided === undefined ? [] : ["failover"])])
    || first.ok !== true || first.head !== binding.startingCommit
    || (decided === undefined ? first.model !== "bonsai" : !textField(first.model, 80) || first.model === "bonsai") || first.effort !== "max"
    || typeof first.plan !== "string" || !Array.isArray(first.changedFiles) || first.changedFiles.length !== 0
    || !exactKeys(first.source, ["repository", "head", "taskId", "scope", "taskSha256"])
    || first.source.repository !== binding.repository || first.source.head !== binding.startingCommit
    || first.source.taskId !== binding.taskId || first.source.taskSha256 !== binding.taskSha256 || typeof first.source.scope !== "string") return -1;
  let unit = 1;
  let index = 1;
  let worker = decision.workerId;
  let head = first.head;
  while (index < checkpoints.length) {
    const handoff = checkpoints[index].type === "handoff" ? checkpoints[index++] : null;
    if (handoff) {
      if (handoff.workerId !== worker || !exactKeys(handoff.details, ["from", "to"]) || handoff.details.from !== worker
        || handoff.details.to === worker || typeof handoff.details.to !== "string") return -1;
      worker = handoff.details.to;
    }
    const entry = checkpoints[index++];
    if (unit >= ROUTE_UNITS.length || entry?.type !== (unit === 4 ? "cloud-handoff" : "pass")
      || entry.workerId !== worker || !publicPass(entry.details, unit) || entry.details.lane !== worker || entry.details.headIn !== head
      || (unit >= 3 && entry.details.headOut !== head)) return -1;
    head = entry.details.headOut;
    if (unit === 3) {
      const verification = checkpoints[index++];
      if (verification?.type !== "verification" || verification.workerId !== worker
        || !optionalKeys(verification.details, ["command", "exitCode", "passed"], ["tests", "pass", "fail", "skipped", ...PROOF_COUNTS])) return -1;
      const proof = entry.details.proof;
      const expected = { command: proof.command, exitCode: proof.exitCode, passed: proof.pass };
      for (const key of ["tests", "pass", "fail", "skipped", ...PROOF_COUNTS]) {
        if (Object.hasOwn(proof, key)) expected[key] = proof[key];
      }
      if (!exactKeys(verification.details, Object.keys(expected))
        || !Object.entries(expected).every(([key, value]) => verification.details[key] === value)) return -1;
    }
    unit++;
  }
  return job.assignedWorkerId === worker ? unit : -1;
}

function validRoute(route, taskId) {
  const keys = ["v", "binding", "job", "attempt"];
  if (route && Object.hasOwn(route, "pending")) keys.push("pending");
  if (!exactKeys(route, keys) || route.v !== 1) return false;
  const { binding, job, attempt, pending } = route;
  if (!exactKeys(binding, ["repository", "taskId", "taskSha256", "startingCommit", "routeSha256"])
    || binding.taskId !== taskId || !textField(binding.repository, 180)
    || typeof binding.startingCommit !== "string" || !SHA.test(binding.startingCommit)
    || typeof binding.taskSha256 !== "string" || !DIGEST.test(binding.taskSha256)
    || typeof binding.routeSha256 !== "string" || !DIGEST.test(binding.routeSha256)) return false;
  if (!exactKeys(job, ["jobId", "repository", "assignedWorkerId", "startingCommit", "status", "stateVersion", "checkpoints"])) return false;
  if (job.jobId !== taskId || job.repository !== binding.repository || job.startingCommit !== binding.startingCommit || !["PENDING", "ASSIGNED"].includes(job.status)) return false;
  try { JobState.restore(job); } catch { return false; }
  const completed = completedUnits(job, binding);
  if (completed < 0) return false;
  if (attempt !== null) {
    if (Object.hasOwn(attempt, "failover") && !validFailover(attempt.failover, attempt.unit)) return false;
    if (!exactKeys(attempt, ["id", "unit", "lane", "state", "disposition", "parentTerminal", ...(Object.hasOwn(attempt, "failover") ? ["failover"] : [])])
      || typeof attempt.id !== "string" || !/^[0-9a-f]{32}$/.test(attempt.id)
      || !ROUTE_UNITS.includes(attempt.unit) || !textField(attempt.lane, 80)
      || !["intent", "closed", "unknown"].includes(attempt.state)) return false;
    if (attempt.state === "closed" ? !["completed", "not_started", "failed"].includes(attempt.disposition) : attempt.disposition !== null) return false;
    if (attempt.state === "intent" && attempt.parentTerminal !== null) return false;
    if (!validParentTerminal(attempt.parentTerminal, attempt.disposition)) return false;
    if (attempt.unit !== ROUTE_UNITS[attempt.disposition === "completed" ? completed - 1 : completed]) return false;
    if (attempt.disposition === "completed" && attempt.lane !== job.assignedWorkerId) return false;
    if (attempt.unit === "decision" && attempt.lane !== job.assignedWorkerId) return false;
  } else if (completed !== 0) {
    return false;
  }
  if (Object.hasOwn(route, "pending")) {
    if (Object.hasOwn(pending, "diagnosis") && !validDiagnosis(pending.diagnosis)) return false;
    if (!exactKeys(pending, ["unit", "reasonCode", "observationRef", "wakeAtMs", ...(Object.hasOwn(pending, "diagnosis") ? ["diagnosis"] : [])]) || !ROUTE_UNITS.includes(pending.unit)
      || pending.unit !== ROUTE_UNITS[completed]
      || (attempt !== null && !(attempt.state === "closed" && ["completed", "not_started"].includes(attempt.disposition)))
      || pending.reasonCode !== "provider_unavailable"
      || !(pending.wakeAtMs === null || (Number.isSafeInteger(pending.wakeAtMs) && pending.wakeAtMs > 0))) return false;
    const ref = pending.observationRef;
    if (ref !== null && (!exactKeys(ref, ["sha256", "producerSha256"]) || typeof ref.sha256 !== "string" || !DIGEST.test(ref.sha256)
      || typeof ref.producerSha256 !== "string" || !DIGEST.test(ref.producerSha256))) return false;
  }
  return Buffer.byteLength(JSON.stringify(route), "utf8") <= 64 * 1024;
}

const untouchedRoute = (route) => route.attempt === null && !Object.hasOwn(route, "pending")
  && route.job.status === "PENDING" && route.job.checkpoints.length === 0 && route.job.stateVersion === 1;

function handedOffHead(route) {
  const attempt = route.attempt;
  const last = route.job.checkpoints.at(-1);
  return attempt?.unit === "pass:4" && attempt.state === "closed" && attempt.disposition === "completed"
    && last?.type === "cloud-handoff" ? last.details.headOut : null;
}

/** The stored claim, validated EXACTLY; anything else is held evidence, never normalised. */
export function parseClaim(message, taskId) {
  try {
    const c = JSON.parse(String(message).split("\n")[0]);
    if (c?.v !== 2 || c.task !== taskId || !LANES.has(c.lane) || !Object.hasOwn(TRANSITIONS, c.state) || !/^[0-9a-f]{64}$/.test(c.holder ?? "")) return null;
    if (!Number.isInteger(c.leaseMin) || c.leaseMin < LEASE_MIN.min || c.leaseMin > LEASE_MIN.max) return null;
    if (!nullOr(c.action, (a) => typeof a === "string" && /^[a-z-]{1,40}$/.test(a))) return null;
    if (!nullOr(c.model, (m) => typeof m === "string" && m.length <= 80)) return null;
    if (!nullOr(c.pr, Number.isSafeInteger) || !nullOr(c.headSha, (h) => SHA.test(h)) || !nullOr(c.leaseFrom, (h) => SHA.test(h))) return null;
    if (c.state === "pr" && !(Number.isSafeInteger(c.pr) && SHA.test(c.headSha ?? ""))) return null;
    if (!nullOr(c.reviews, (rv) => typeof rv === "object" && !Array.isArray(rv) && Object.entries(rv).every(([k, v]) => REVIEW_LANES.has(k) && validReview(v)))) return null;
    if (Object.hasOwn(c, "buildBindingSha256")
      && (typeof c.buildBindingSha256 !== "string" || !DIGEST.test(c.buildBindingSha256))) return null;
    if (Object.hasOwn(c, "mergeBindingSha256")
      && (c.state !== "merged" || typeof c.mergeBindingSha256 !== "string" || !DIGEST.test(c.mergeBindingSha256))) return null;
    if (!nullOr(c.recoveryNote, (x) => typeof x === "object" && typeof x.witness === "string" && x.witness.length > 0 && x.witness.length <= 200)) return null;
    if (Object.hasOwn(c, "route")) {
      if (c.state === "released" || !validRoute(c.route, taskId)) return null;
      if (c.state !== "claimed") {
        const routedHead = handedOffHead(c.route);
        if (!routedHead || (["pr", "merged", "done"].includes(c.state) && c.headSha !== routedHead)) return null;
      }
    }
    return c;
  } catch { return null; }
}

export function clampLease(min) {
  const n = Number(min ?? LEASE_MIN.default);
  if (!Number.isFinite(n)) throw new RangeError("--lease-min must be a number");
  return Math.min(LEASE_MIN.max, Math.max(LEASE_MIN.min, Math.round(n)));
}

// ── tasks: derived from what the repo already measures ──────────────────────
export function tasksFromHands(hands) {
  const out = [];
  for (const h of hands) {
    if (h?.status !== "open" || typeof h.id !== "string") continue;
    const who = String(h.whoCanUnblock ?? "");
    if (/^owner$/i.test(who)) continue; // owner-only hands are not lane work
    out.push({ id: `hand:${h.id}`, kind: "raised-hand", priority: 60, source: `artifacts/raised-hands/${h.id}.json`, title: String(h.doing ?? "").slice(0, 120), suggestedLane: /mac/i.test(who) ? "mac-brain" : /cloud/i.test(who) ? "cloud-claude" : null });
  }
  return out;
}

/** PR tasks are keyed by the PR alone: neither a push nor a changed estate action may
 *  mint a second, independent lock on the same branch. The action rides as metadata. */
export function tasksFromEstate(items) {
  const pri = { "land-ready": 70, fix: 50, refresh: 30, superseded: 20 };
  return items
    .filter((i) => Object.hasOwn(pri, i.action) && Number.isSafeInteger(i.number))
    .map((i) => ({ id: `pr:${i.number}`, action: i.action, kind: `pr-${i.action}`, priority: pri[i.action], source: `PR #${i.number}`, headSha: SHA.test(i.headSha ?? "") ? i.headSha : null, title: String(i.title ?? i.why ?? "").slice(0, 120), suggestedLane: i.action === "land-ready" ? "cloud-claude" : "mac-brain" }));
}

export function orderTasks(tasks, warn = () => {}) {
  const seen = new Set();
  return tasks
    .filter((t) => { if (!validTaskId(t.id)) { warn(`skipped task with an invalid id: ${JSON.stringify(t.id)}`); return false; } return seen.has(t.id) ? false : seen.add(t.id); })
    .sort((a, b) => b.priority - a.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function loadHands() {
  const dir = join(ROOT, "artifacts", "raised-hands");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => {
    try { return JSON.parse(readFileSync(join(dir, f), "utf8")); } catch { return null; }
  }).filter(Boolean);
}

async function loadTasks() {
  const tasks = tasksFromHands(loadHands());
  const estate = join(ROOT, "scripts", "mac", "estate-queue.mjs");
  if (!existsSync(estate)) {
    console.error("work-queue: WARNING estate source scripts/mac/estate-queue.mjs is absent in this checkout; PR tasks are NOT listed (raised hands only)");
  } else {
    try { const m = await import(pathToFileURL(estate).href); tasks.push(...tasksFromEstate(m.plan())); }
    catch (e) { console.error(`work-queue: WARNING estate source failed (${String(e.message ?? e).slice(0, 120)}); PR tasks are NOT listed`); }
  }
  return orderTasks(tasks, (m) => console.error(`work-queue: ${m}`));
}

// ── the forge (REST through gh), injectable for the self-test ────────────────
function gh(args, input) {
  const r = spawnSync("gh", ["api", ...args], { encoding: "utf8", input, maxBuffer: 64 << 20 });
  if (r.status !== 0) {
    const m = /HTTP (\d{3})/.exec(r.stderr ?? "");
    const e = new Error(`gh api ${args[0]}: ${(r.stderr || r.stdout).trim().slice(0, 200)}`);
    e.status = m ? Number(m[1]) : null;
    throw e;
  }
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}

export const ghForge = {
  mainline: () => { const c = gh([`repos/${REPO}/commits/${BASE}`]); return { sha: c.sha, tree: c.commit.tree.sha }; },
  /** One claim: null if absent; throws if it cannot be read. Only the refs asked for are read. */
  read: (name) => {
    let ref;
    try { ref = gh([`repos/${REPO}/git/ref/${name}`]); } catch (e) { if (e.status === 404) return null; throw e; }
    const c = gh([`repos/${REPO}/git/commits/${ref.object.sha}`]);
    return { sha: ref.object.sha, message: c.message, date: c.committer?.date ?? null };
  },
  /** The server date of one commit (the lease's starting commit, when it is not the tip). */
  commitDate: (sha) => gh([`repos/${REPO}/git/commits/${sha}`]).committer?.date ?? null,
  // No author/committer in the payload: GitHub stamps the commit with ITS time.
  commit: (message, tree, parent) => gh([`repos/${REPO}/git/commits`, "-X", "POST", "--input", "-"], JSON.stringify({ message, tree, parents: [parent] })).sha,
  createRef: (name, sha) => gh([`repos/${REPO}/git/refs`, "-X", "POST", "--input", "-"], JSON.stringify({ ref: `refs/${name}`, sha })),
  fastForward: (name, sha) => gh([`repos/${REPO}/git/refs/${name}`, "-X", "PATCH", "--input", "-"], JSON.stringify({ sha, force: false })),
};

// ── the queue ────────────────────────────────────────────────────────────────
/** A claim tip and optional verified tree to preserve when appending to it. */
function readOne(id, forge) {
  const ref = refName(id);
  const raw = forge.read(ref); // may throw: the caller decides
  if (!raw) return { claim: null, sha: null, date: null, leaseDate: null, held: false };
  const { appendTree } = raw;
  if (appendTree !== undefined && (typeof appendTree !== "string" || !SHA.test(appendTree))) {
    throw new Error("claim parent tree is unreadable");
  }
  const vacantSlot = gitLabVacantClaimSlot(raw, forge, ref);
  if (vacantSlot) {
    return { claim: null, sha: raw.sha, date: null, leaseDate: null, appendTree, vacantSlot, held: false };
  }
  const claim = parseClaim(raw.message, id);
  // A review writes a new tip but must not renew the holder's lease: the lease runs from
  // the commit named in `leaseFrom` (the holder's last claim/move), not from the tip.
  let leaseDate = raw.date;
  if (claim?.leaseFrom) {
    if (!/^[0-9a-f]{40}$/.test(claim.leaseFrom)) return { claim: null, sha: raw.sha, date: raw.date, leaseDate: null, held: true };
    leaseDate = forge.commitDate(claim.leaseFrom); // may throw
  }
  return { claim, sha: raw.sha, date: raw.date, leaseDate, appendTree, held: claim === null,
    originalSeedClaim: gitLabOriginalSeededClaim(raw, forge, ref) };
}

function expired(r, now) {
  const t = Date.parse(r.leaseDate ?? "");
  return Number.isFinite(t) && t + r.claim.leaseMin * 60000 <= now;
}
/** Free for `task`: no claim, released, or a DONE claim for an older head or another
 *  action. Never because time passed: an expired lease is stale, not free. */
function isFree(r, task = null) {
  if (r.held) return false;
  if (!r.claim) return true;
  if (r.claim.state === "released") return true;
  if (r.claim.state !== "done") return false;
  const newHead = task?.headSha && r.claim.headSha && task.headSha !== r.claim.headSha;
  const newAction = task?.action && r.claim.action && task.action !== r.claim.action;
  return Boolean(newHead || newAction);
}
const isStale = (r, now) => Boolean(r.claim) && !FINAL.has(r.claim.state) && r.claim.state !== "released" && expired(r, now);

function projectClaimRows(tasks, forge, now, allowUnknownParentTree = false) {
  const out = [];
  for (const t of tasks) {
    let r;
    try {
      r = readOne(t.id, forge);
    } catch (error) {
      // Only advisory Cloud intake can retain a partial view of independent tasks.
      if (!allowUnknownParentTree || !isGitLabUnreadableClaimParentTree(error, forge, refName(t.id))) return null;
      out.push({ ...t, claim: null, held: true, free: false, stale: false, claimStateUnknown: true });
      continue;
    }
    out.push({ ...t, claim: r.claim, held: r.held, free: isFree(r, t), stale: isStale(r, now),
      claimSha: r.sha, claimedAt: r.date, ...(r.vacantSlot ? { slotState: "vacant" } : {}) });
  }
  return out;
}

export function readQueue(tasks, forge, now = Date.now()) {
  return projectClaimRows(tasks, forge, now);
}

function issueSignal(labels) {
  return labels.has("cloud:build") ? "cloud:build"
    : labels.has("brain:ready") && labels.has("brain:attempt-3") ? "brain:ready+brain:attempt-3" : null;
}

function eligibleGitLabIssueMetadata(issue) {
  return issue.issue_type === "issue" && issue.confidential === false && issue.moved_to_id == null;
}

/**
 * Discover public Cloud issue leads without adding them to the claimable task list.
 * `handoffs` is handoffSource(gitMainline()) (scripts/lib/cloud-handoff-source.mjs): { readFor(issue), mainlineHas }
 * reading ONLY the committed mainline tree, and only a Mac-lane delivery (#2735). A lead is OFFERED only when its
 * handoff validates exactly; every other lead is listed in `notOffered` with a fixed token. No label and no text is
 * read as authority; `candidates` keeps its shape. An offer is advisory: `claimCloudIssue` re-reads and re-validates.
 */
export function inspectCloudIssueIntake(snapshot, forge = null, now = Date.now(), handoffs = undefined) {
  if (snapshot?.repository !== REPO || !Array.isArray(snapshot.issues)) {
    return { ok: false, why: "expected an issue snapshot for this repository" };
  }
  const seen = new Set();
  const leads = [];
  const revisions = new Map();
  const found = new Map();
  const readFor = (n) => {
    if (!found.has(n)) {
      let h;
      try { h = typeof handoffs?.readFor === "function" ? handoffs.readFor(n, revisions.get(n) ?? undefined) : { absent: true }; } catch { h = { unreadable: true, token: "handoff-unreadable" }; }
      found.set(n, h);
    }
    return found.get(n);
  };
  for (const issue of snapshot.issues) {
    const number = issue?.iid;
    if (!Number.isSafeInteger(number) || number < 1 || seen.has(number)
      || !["opened", "closed"].includes(issue.state) || !Array.isArray(issue.labels)) {
      return { ok: false, why: "invalid or duplicate issue in the snapshot" };
    }
    if (issue.project_id !== GITLAB.projectId || issue.web_url !== `${GITLAB.web}/-/issues/${number}`
      || Object.hasOwn(issue, "repository_url")) {
      return { ok: false, why: "issue row does not match its repository and issue number" };
    }
    if (issue.labels.some((label) => typeof label !== "string" || !label.trim())) {
      return { ok: false, why: "issue snapshot contains an invalid label" };
    }
    seen.add(number);
    if (issue.state !== "opened" || Object.hasOwn(issue, "pull_request") || !eligibleGitLabIssueMetadata(issue)) continue;
    revisions.set(number, issueTaskSha256(issue)); // before any handoff read: the read selects by the CURRENT revision
    const signal = issueSignal(new Set(issue.labels))
      ?? (readFor(number)?.absent !== true ? "handoff" : null);
    if (signal) leads.push({ id: `issue:${number}`, issue: number, signal });
  }
  leads.sort((a, b) => a.issue - b.issue);
  // A snapshot cannot establish remote claim ownership. Without a registered claim reader, keep every lead held.
  const queue = forge === null ? leads.map((t) => ({ ...t, claim: null, held: true, stale: false })) : projectClaimRows(leads, forge, now, true);
  if (queue === null) return { ok: false, why: "could not read the existing issue claims" };
  const candidates = queue.map(({ id, issue, signal, claim: prior, held, stale, claimStateUnknown }) => {
    const pr = Number.isSafeInteger(prior?.pr) && prior.pr > 0 ? prior.pr : null;
    let state;
    // A terminal queue record still requires independent canonical readback.
    const mergeReadbackRequired = FINAL.has(prior?.state);
    if (claimStateUnknown) state = "claim-state-unknown";
    else if (mergeReadbackRequired) state = "held";
    else if (pr !== null) state = "existing-pr";
    else if (held || (prior && prior.state !== "released")) state = "held";
    else state = signal === "cloud:build" ? "needs-qualified-handoff" : "needs-explicit-handoff";
    return { id, issue, signal, state, pr, stale, ...(mergeReadbackRequired ? { reasonCode: "merge-readback-required" } : {}) };
  });
  const offers = [], notOffered = [];
  for (const c of candidates) {
    const entry = readFor(c.issue);
    // Context is fixed here: this checkout's repository and the snapshot's revision. A revision that could not be
    // computed is null and refuses; it never falls back to the record's own hash.
    const ctx = { repository: REPO, issue: { number: c.issue, revisionSha256: revisions.get(c.issue) ?? null }, mainlineHas: handoffs?.mainlineHas };
    const o = offerFor({ state: c.state, handoff: entry, ctx });
    if (o.offered) offers.push({ id: c.id, issue: c.issue, handoffId: o.handoffId, reason: o.reason, claim: `node scripts/work-queue.mjs claim --lane cloud-claude --task ${c.id}` });
    else notOffered.push({ id: c.id, issue: c.issue, token: o.token });
  }
  const claimStatus = forge === null ? "unverified" : queue.some((task) => task.claimStateUnknown) ? "partial" : "checked";
  return { ok: true, repository: REPO, mainline: handoffs?.tip ?? null, claimStatus, candidates, offers, notOffered };
}

/** Inspect a saved GitLab.com project issue response. No forge or claim store is used. */
export function inspectGitLabIssueIntake(issues, project) {
  const { id, url } = project ?? {};
  if (!Number.isSafeInteger(id) || id < 1 || typeof url !== "string"
    || !/^https:\/\/gitlab\.com(?:\/[\w][\w.-]*){2,}$/.test(url) || url.includes("..")) {
    return { ok: false, why: "expected a numeric project ID and a canonical GitLab.com project URL" };
  }
  if (!Array.isArray(issues)) return { ok: false, why: "expected an array of GitLab issue rows" };
  const seen = new Set();
  const candidates = [];
  for (const issue of issues) {
    const iid = issue?.iid;
    if (!Number.isSafeInteger(iid) || iid < 1 || seen.has(iid)
      || !["opened", "closed"].includes(issue.state) || !textField(issue.issue_type, 64)
      || typeof issue.confidential !== "boolean" || !Array.isArray(issue.labels)
      || issue.labels.some((label) => typeof label !== "string" || !label.trim())) {
      return { ok: false, why: "invalid or duplicate GitLab issue in the snapshot" };
    }
    const source = gitLabIssueSource(url, iid, issue.web_url);
    if (issue.project_id !== id || source === null) {
      return { ok: false, why: "GitLab issue row does not match the selected project and issue IID" };
    }
    seen.add(iid);
    if (issue.state !== "opened" || !eligibleGitLabIssueMetadata(issue)) continue;
    const signal = issueSignal(new Set(issue.labels));
    if (signal) candidates.push({ iid, signal, source });
  }
  candidates.sort((a, b) => a.iid - b.iid);
  return { ok: true, project: { id, url }, scope: "supplied-snapshot", claimStatus: "unverified", candidates };
}

/** After an error that is not a clean 422, find out what actually happened to the ref. */
function settle(id, forge, ourSha) {
  try { return forge.read(refName(id))?.sha === ourSha; } catch { return false; }
}

/**
 * Claim one task. Reads claims lazily in priority order and stops at the first free one.
 * Returns { ok, task, token, claimSha } — the token is shown once; only its hash is stored.
 * A caller may require a first claim by passing the exact branded seeded slot it observed.
 */
export function claim(options) {
  if (typeof options.taskId === "string" && options.taskId.startsWith("issue:")) return issueRefusal("issue-claim-requires-handoff");
  return claimTask({ ...options, tasks: options.tasks.filter((task) => typeof task.id !== "string" || !task.id.startsWith("issue:")) });
}

// Only claimCloudIssue may pass an issue task here, after its complete claim-time verification.
function claimTask({ tasks, lane, taskId = null, model = null, leaseMin, now = Date.now(), forge = ghForge, token = randomBytes(16).toString("hex"), route, expectedBase, expectedVacantSlot }) {
  if (!LANES.has(lane)) return { ok: false, why: `unknown lane ${lane}` };
  if (expectedVacantSlot !== undefined && !validTaskId(taskId)) {
    return { ok: false, reasonCode: "claim_vacancy_invalid", why: "a selected vacancy requires one explicit task" };
  }
  if (route !== undefined && (!validTaskId(taskId) || !validRoute(route, taskId) || !untouchedRoute(route) || !textField(token, 256))) {
    return { ok: false, why: "a route claim requires an explicit task and an untouched bound route snapshot" };
  }
  let lease; try { lease = clampLease(leaseMin); } catch (e) { return { ok: false, why: e.message }; }
  const list = taskId ? tasks.filter((t) => t.id === taskId) : tasks;
  if (!list.length) return { ok: false, why: taskId ? `unknown task ${taskId}` : "the queue is empty" };
  let base = null;
  for (const t of list) {
    let r;
    try { r = readOne(t.id, forge); } catch { return { ok: false, why: "could not read the claims; not claiming (an unread claim may be someone else's)" }; }
    if (expectedVacantSlot !== undefined
      && (r.vacantSlot !== expectedVacantSlot || r.sha !== r.vacantSlot.seedSha)) {
      return { ok: false, reasonCode: "claim_vacancy_changed", why: "the selected claim slot is no longer vacant" };
    }
    if (!isFree(r, t)) continue;
    if (r.vacantSlot && (route !== undefined || hash(JSON.stringify(t)) !== r.vacantSlot.taskSha256
      || (expectedBase !== undefined && expectedBase !== r.vacantSlot.sourceSha))) {
      return { ok: false, why: "the selected task or source differs from the verified GitLab claim slot" };
    }
    if (route !== undefined && (r.sha !== null || route.binding.taskSha256 !== hash(JSON.stringify(t)))) {
      return { ok: false, why: "route continuation must be initialized in a new claim for the exact bound task" };
    }
    if (expectedBase !== undefined || r.appendTree === undefined) {
      try { base ??= forge.mainline(); }
      catch {
        return { ok: false, reasonCode: "route_base_unverified", why: "could not verify the selected queue base before claiming" };
      }
    }
    if (expectedBase !== undefined && expectedBase !== base.sha) {
      return { ok: false, reasonCode: "route_base_changed", why: "the queue base advanced after route planning" };
    }
    // Claiming a RELEASED task that already had a PR carries the PR, head and reviews: an
    // open PR must not be orphaned. A done claim starts a fresh cycle.
    const carry = r.claim?.state === "released" && Number.isSafeInteger(r.claim.pr);
    // The PR is kept; the head is the one the task NOW names, and reviews of any other
    // head are dropped, so a handoff can never satisfy the same-head review gate with
    // evidence about a head nobody reviewed.
    const head = carry ? (t.headSha ?? r.claim.headSha ?? null) : (t.headSha ?? null);
    const inherit = carry
      ? { state: "claimed", pr: r.claim.pr, headSha: head, reviews: head === r.claim.headSha ? (r.claim.reviews ?? {}) : {} }
      : { state: "claimed", pr: null, headSha: head, reviews: {} };
    const body = { v: 2, task: t.id, action: t.action ?? null, lane, holder: hash(token), model, leaseMin: lease, ...inherit };
    if (route !== undefined) body.route = route;
    // Never write a claim this file would itself refuse to read: it would hold the task for good.
    if (parseClaim(JSON.stringify(body), t.id) === null) return { ok: false, why: "the claim would be invalid as stored (check --model ≤80 chars and the task's fields); nothing written" };
    let ours = null;
    try {
      const candidate = forge.commit(JSON.stringify(body), r.appendTree ?? base.tree, r.sha ?? base.sha);
      // Commit issuance may require a remote round trip. Recheck before taking ownership.
      if (expectedBase !== undefined && forge.mainline().sha !== expectedBase) {
        return { ok: false, reasonCode: "route_base_changed", why: "the queue base advanced during claim preparation" };
      }
      ours = candidate;
      if (r.sha) forge.fastForward(refName(t.id), ours); else forge.createRef(refName(t.id), ours);
      return { ok: true, task: t, token, claim: body, claimSha: ours };
    } catch (e) {
      if (ours && settle(t.id, forge, ours)) return { ok: true, task: t, token, claim: body, claimSha: ours }; // landed; only the response was lost
      if (e.status === 422) continue; // a real lost race: take the next task
      return { ok: false, why: `forge error while claiming ${t.id} (${String(e.message ?? e).slice(0, 120)}); stopped, nothing else claimed` };
    }
  }
  return { ok: false, why: taskId ? `task ${taskId} is held` : "nothing free in the queue" };
}

/** The fixed refusals of an `issue:N` claim. A validator refusal is `issue-claim-refused:<token>`. */
const issueRefusal = (token) => ({ ok: false, why: token, token });

/**
 * Claim `issue:N` for the cloud lane (#2735). Allowed ONLY when, at claim time:
 *  - the lane is cloud-claude;
 *  - the local mainline ref is exactly the forge's current mainline (a stale view could miss a withdrawal);
 *  - the issue, read fresh by the caller, is an open issue of this repository;
 *  - a handoff for it is read from that mainline tree as a Mac-lane delivery and validates EXACTLY against the
 *    issue's current revision, this repository and mainline ancestry.
 * Nothing from an earlier intake is trusted. Every other case refuses with a fixed token, before any write.
 *
 * The CLI uses an injected fresh GitLab issue reader and registered claim forge. There is no qualified default
 * GitLab claim transport; a missing forge refuses as issue-claim-mainline-unreadable before any write, without
 * falling through to the GitHub claim store.
 */
export function claimCloudIssue({ taskId, lane, issue, source, forge, leaseMin, model = null, now = Date.now(), token }) {
  const m = typeof taskId === "string" ? /^issue:([1-9][0-9]{0,8})$/.exec(taskId) : null;
  if (!m) return issueRefusal("issue-claim-bad-task");
  if (lane !== "cloud-claude") return issueRefusal("issue-claim-wrong-lane");
  const number = Number(m[1]);
  if (!source || typeof source.tip !== "string" || !SHA.test(source.tip) || typeof source.readFor !== "function") return issueRefusal("issue-claim-mainline-unreadable");
  if (!forge || typeof forge.mainline !== "function") return issueRefusal("issue-claim-mainline-unreadable");
  let live;
  try { live = forge.mainline()?.sha; } catch { return issueRefusal("issue-claim-mainline-unreadable"); }
  if (live !== source.tip) return issueRefusal("issue-claim-mainline-stale");
  if (!issue || typeof issue !== "object" || issue.iid !== number || issue.project_id !== GITLAB.projectId
    || issue.web_url !== `${GITLAB.web}/-/issues/${number}` || Object.hasOwn(issue, "repository_url")) return issueRefusal("issue-claim-issue-unreadable");
  if (issue.state !== "opened" || Object.hasOwn(issue, "pull_request")) return issueRefusal("issue-claim-issue-not-open");
  if (!eligibleGitLabIssueMetadata(issue)) return issueRefusal("issue-claim-issue-ineligible");
  let h;
  try { h = source.readFor(number, issueTaskSha256(issue) ?? undefined); } catch { h = { unreadable: true, token: "handoff-unreadable" }; }
  if (!h || h.absent === true) return issueRefusal("issue-claim-refused:no-handoff");
  if (h.unreadable === true || !Object.hasOwn(h, "record")) return issueRefusal(`issue-claim-refused:handoff-unreadable:${/^[a-z-]{1,40}$/.test(h.token ?? "") ? h.token : "unknown"}`);
  const v = validateHandoff(h.record, { repository: REPO, issue: { number, revisionSha256: issueTaskSha256(issue) }, mainlineHas: source.mainlineHas });
  if (!v.ok) return issueRefusal(`issue-claim-refused:${v.token}`);
  const task = { id: taskId, kind: "cloud-handoff", priority: 0, source: h.path, handoffId: v.handoff.handoffId };
  const r = claimTask({ tasks: [task], lane, taskId, model, leaseMin, now, forge, expectedBase: source.tip, ...(token === undefined ? {} : { token }) });
  return r.ok ? { ...r, handoff: { handoffId: v.handoff.handoffId, reason: v.handoff.reason, scope: v.handoff.scope, binding: v.handoff.binding, path: h.path, commit: h.commit, mainline: source.tip } } : r;
}

function write(id, r, next, forge) {
  if (parseClaim(JSON.stringify(next), id) === null) return { ok: false, why: "the update would be invalid as stored; nothing written" };
  const tree = r.appendTree ?? forge.mainline().tree;
  let ours = null;
  try {
    ours = forge.commit(JSON.stringify(next), tree, r.sha);
    forge.fastForward(refName(id), ours);
    return { ok: true, claim: next, claimSha: ours };
  } catch (e) {
    if (ours && settle(id, forge, ours)) return { ok: true, claim: next, claimSha: ours };
    return { ok: false, why: e.status === 422 ? "the claim moved since it was read (lost a race); re-read" : `forge error (${String(e.message ?? e).slice(0, 120)})` };
  }
}

function readRouteTip({ lane, token, taskId, expectedClaimSha, forge }) {
  if (!LANES.has(lane) || !textField(token, 256) || !validTaskId(taskId) || typeof expectedClaimSha !== "string" || !SHA.test(expectedClaimSha)) {
    return { ok: false, why: "route continuation needs holder credentials and the expected claim tip" };
  }
  let current;
  try { current = readOne(taskId, forge); } catch { return { ok: false, why: "could not read the claim" }; }
  if (!current.claim || current.sha !== expectedClaimSha || current.claim.lane !== lane || current.claim.holder !== hash(token)) {
    return { ok: false, why: "claim is unreadable, changed, or held by another lane or token" };
  }
  if (current.claim.state !== "claimed" || !current.claim.route) {
    return { ok: false, why: "claim has no active bound route continuation" };
  }
  return { ok: true, current };
}

/** Read the exact active claim observation. A missing tip is never authority to resume. */
export function readRouteClaim({ forge = ghForge, ...owned }) {
  const result = readRouteTip({ ...owned, forge });
  if (!result.ok) return result;
  return { ok: true, claimSha: result.current.sha, route: result.current.claim.route };
}

/** Record one unit intent or its known completion, without changing prior checkpoint bytes. */
export function saveRouteClaim({ route, forge = ghForge, ...owned }) {
  const result = readRouteTip({ ...owned, forge });
  if (!result.ok) return result;
  const { current } = result;
  const prior = current.claim.route;
  if (!validRoute(route, owned.taskId) || JSON.stringify(route.binding) !== JSON.stringify(prior.binding)) {
    return { ok: false, why: "route binding or snapshot is invalid" };
  }
  const prefix = prior.job.checkpoints;
  const next = route.job.checkpoints;
  const samePrefix = next.length >= prefix.length && prefix.every((entry, i) => JSON.stringify(entry) === JSON.stringify(next[i]));
  const sameJob = JSON.stringify(route.job) === JSON.stringify(prior.job);
  const before = prior.attempt;
  const after = route.attempt;
  const ready = before === null || (before.state === "closed" && ["completed", "not_started"].includes(before.disposition));
  // DR-072: a unit whose original closed as failed may be re-issued ONCE PER LANE on another lane, only with an
  // availability diagnosis (validated by validRoute above) and never on the lane that failed.
  const failedOver = before?.state === "closed" && before.disposition === "failed" && after?.failover !== undefined
    && after.unit === before.unit && FAILOVER_CAUSES.includes(after.failover.diagnosis?.cause)
    && after.failover.fromLane === (before.failover?.toLane ?? before.lane)
    // the failed account is never retried, except as the cloud account on the cloud review lane
    && (after.failover.provider !== after.failover.diagnosis.provider || after.failover.toLane === "cloud-review")
    && (before.failover ? `${after.failover.toLane}\t${after.failover.provider}` !== `${before.failover.toLane}\t${before.failover.provider}`
      : after.failover.toLane !== before.lane || ["cloud-build", "cloud-final"].includes(before.lane));
  const priorCompleted = completedUnits(prior.job, prior.binding);
  const nextUnit = ROUTE_UNITS[priorCompleted];
  const begin = (ready || failedOver) && nextUnit !== undefined && after?.state === "intent" && after.unit === nextUnit
    && after.id !== before?.id && sameJob && !Object.hasOwn(route, "pending");
  const defer = ready && nextUnit !== undefined && route.pending?.unit === nextUnit && sameJob
    && JSON.stringify(before) === JSON.stringify(after);
  const sameAttempt = before?.state === "intent" && after?.id === before.id && after.unit === before.unit && after.lane === before.lane;
  const close = sameAttempt && !Object.hasOwn(route, "pending") && (after.state === "unknown" && sameJob
    || after.state === "closed" && (after.disposition === "completed"
      ? samePrefix && next.length > prefix.length && completedUnits(route.job, route.binding) === priorCompleted + 1
        && route.job.stateVersion > prior.job.stateVersion
      : sameJob));
  if (!begin && !defer && !close) return { ok: false, why: "route intent and completed history cannot be reset or skipped" };
  const written = write(owned.taskId, current, { ...current.claim, route }, forge);
  return written.ok ? { ok: true, claimSha: written.claimSha, route } : written;
}

// A guarded handoff keeps its original authenticated lease through every phase.
// The clock is sampled again immediately before the registered provider dispatch.
function gitLabLeaseAdmission(current, now) {
  const start = gitLabTimestampNs(current.leaseDate);
  if (start === null || !Number.isSafeInteger(current.claim.leaseMin)) return () => false;
  const expiry = start + BigInt(current.claim.leaseMin) * 60_000_000_000n;
  let last = start;
  let refused = false;
  return (issuedDate) => {
    if (refused) return false;
    try {
      const milliseconds = now();
      const time = Number.isSafeInteger(milliseconds) ? BigInt(milliseconds) * 1_000_000n : null;
      const issued = issuedDate === undefined ? start : gitLabTimestampNs(issuedDate);
      refused = time === null || issued === null || time < last
        || time >= expiry || issued < start || issued > time;
      if (!refused) last = time;
      return !refused;
    } catch {
      refused = true;
      return false;
    }
  };
}

const guardedClaimAttempts = new WeakMap();

function appendGitLabLeaseBoundClaim({ taskId, current, next, forge, isCurrent, expectedBase, confirmSubject, beforeIssue, verifyAdmission }) {
  const held = reasonCode => ({ ok: false, reasonCode });
  if (!gitLabSupportsGuardedClaimUpdate(forge)) return held("guarded_claim_update_unavailable");
  const message = JSON.stringify({ ...next, leaseFrom: current.claim.leaseFrom ?? current.sha });
  if (parseClaim(message, taskId) === null) return held("claim_transition_invalid");
  try {
    const observed = readOne(taskId, forge);
    if (!isDeepStrictEqual(observed, current) || !isCurrent()
      || forge.mainline().sha !== expectedBase || !isCurrent()) return held("original_claim_changed");
    let attempts = guardedClaimAttempts.get(forge);
    if (!attempts) {
      attempts = new Set();
      guardedClaimAttempts.set(forge, attempts);
    }
    if (attempts.has(current.sha)) return held("original_claim_attempted");

    const tree = current.appendTree ?? forge.mainline().tree;
    if (!isCurrent() || (confirmSubject !== undefined && (!confirmSubject() || !isCurrent()))) {
      return held("original_claim_changed");
    }
    if (beforeIssue !== undefined && (!beforeIssue() || !isCurrent())) return held("original_claim_attempted");
    // The registered writer also fences unresolved issuance across its restarts.
    attempts.add(current.sha);
    const candidate = forge.commit(message, tree, current.sha);
    const issuedDate = forge.commitDate(candidate);
    if (!isCurrent(issuedDate) || forge.mainline().sha !== expectedBase || !isCurrent(issuedDate)) {
      return held("claim_transition_held_after_issuance");
    }
    const name = refName(taskId);
    forge.fastForward(name, candidate, {
      beforeWrite: () => isCurrent(issuedDate) && forge.mainline().sha === expectedBase
        && (confirmSubject === undefined || confirmSubject())
        && (verifyAdmission === undefined || verifyAdmission() === true) && isCurrent(issuedDate),
    });
    const result = forge.read(name);
    if (result?.sha !== candidate || result.message !== message || result.date !== issuedDate
      || result.appendTree !== tree || forge.mainline().sha !== expectedBase
      || (confirmSubject !== undefined && !confirmSubject())) return held("claim_update_unconfirmed");
    return { ok: true, claimSha: candidate };
  } catch {
    return held("claim_update_unconfirmed");
  }
}

const buildSelectionFields = [
  "schema", "projectId", "repositoryUrl", "workId", "baseSha", "generation", "attemptId",
  "claimSha", "holderSha256", "checkpointSha256", "intakeBindingSha256",
];
const firstGitLabClaimFields = ["v", "task", "action", "lane", "holder", "model", "leaseMin", "state", "pr", "headSha", "reviews"];

function gitLabBuildSelection(value) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
    || Reflect.ownKeys(value).length !== buildSelectionFields.length) return null;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (!buildSelectionFields.every(key => descriptors[key]?.enumerable && Object.hasOwn(descriptors[key], "value"))) return null;
  const selection = Object.fromEntries(buildSelectionFields.map(key => [key, descriptors[key].value]));
  if (selection.schema !== "signalgrid-gitlab-built-selection/v1"
    || !Number.isSafeInteger(selection.projectId) || selection.projectId <= 0
    || typeof selection.repositoryUrl !== "string" || typeof selection.workId !== "string"
    || !new RegExp(`^gitlab-issue:${selection.projectId}:[1-9][0-9]{0,14}$`).test(selection.workId)
    || ![selection.generation, selection.attemptId].every(value => typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value))
    || ![selection.baseSha, selection.claimSha].every(value => typeof value === "string" && SHA.test(value) && value !== "0".repeat(40))
    || selection.baseSha === selection.claimSha
    || ![selection.holderSha256, selection.checkpointSha256, selection.intakeBindingSha256]
      .every(value => typeof value === "string" && DIGEST.test(value))) return null;
  return Object.freeze(selection);
}

/** Bind a locally verified checkpoint to exactly one existing private GitLab claim. */
export function recordGitLabBuildCompletion({ expected, token, forge, verify, now = Date.now } = {}) {
  const held = reasonCode => ({ ok: false, status: "held", reasonCode, authority: false });
  let phase = "build_selection_invalid";
  try {
    const selection = gitLabBuildSelection(expected);
    if (!selection || !textField(token, 256) || hash(token) !== selection.holderSha256
      || typeof verify !== "function" || typeof now !== "function"
      || !isGitLabQueueForge(forge, { id: selection.projectId, url: selection.repositoryUrl, base: BASE })
      || !gitLabSupportsGuardedClaimUpdate(forge)) return held(phase);
    const slot = gitLabSelectedSeededClaimSlot(forge);
    if (!slot || slot.workId !== selection.workId || slot.generation !== selection.generation
      || slot.attemptId !== selection.attemptId || slot.sourceSha !== selection.baseSha) return held(phase);

    phase = "original_claim_unverified";
    const current = readOne(selection.workId, forge);
    const prior = current.claim;
    if (!current.originalSeedClaim || current.sha !== selection.claimSha || !exactKeys(prior, firstGitLabClaimFields)
      || prior.state !== "claimed" || prior.lane !== "mac-brain" || prior.holder !== selection.holderSha256
      || prior.action !== null || prior.model !== null || prior.pr !== null || prior.headSha !== null
      || !exactKeys(prior.reviews, [])) return held(phase);
    const isCurrent = gitLabLeaseAdmission(current, now);
    if (!isCurrent() || forge.mainline().sha !== selection.baseSha || !isCurrent()) return held(phase);

    phase = "build_checkpoint_unverified";
    const evidence = verify(selection);
    if (types.isPromise(evidence)) {
      Promise.prototype.then.call(evidence, undefined, () => {});
      return held(phase);
    }
    if (!isDeepStrictEqual(gitLabBuildSelection(evidence), selection)) return held(phase);
    const buildBindingSha256 = hash(JSON.stringify(selection));
    const appended = appendGitLabLeaseBoundClaim({
      taskId: selection.workId, current, next: { ...prior, state: "built", buildBindingSha256 },
      forge, isCurrent, expectedBase: selection.baseSha,
    });
    if (!appended.ok) return held(appended.reasonCode);
    return { ok: true, status: "recorded", claimSha: appended.claimSha, buildBindingSha256, authority: false };
  } catch {
    return held(phase);
  }
}

/** The holder moves its claim along the transition table. Resolved by ref, not by the task list. */
export function move({ lane, token, taskId, state, pr = null, headSha = null, leaseMin, now = Date.now(), forge = ghForge }) {
  if (!validTaskId(taskId)) return { ok: false, why: "invalid task id" };
  let r; try { r = readOne(taskId, forge); } catch { return { ok: false, why: "could not read the claim" }; }
  if (!r.claim) return { ok: false, why: r.held ? "claim unreadable or for another task; held" : `task ${taskId} is not claimed` };
  if (r.claim.lane !== lane || r.claim.holder !== hash(token)) return { ok: false, why: "not the holder (lane or token does not match)" };
  const seeded = gitLabSelectedSeededClaimSlot(forge) !== null;
  if (seeded && (state === "built" || state === "pr" || state === "merged" || state === "done")) {
    return { ok: false, reasonCode: "guarded_gitlab_transition_required", why: "selected GitLab claim requires its verified artifact transition" };
  }
  const preserveLease = seeded && Object.hasOwn(r.claim, "buildBindingSha256");
  if (preserveLease && (typeof r.claim.leaseFrom !== "string" || leaseMin !== undefined)) {
    return { ok: false, why: "selected GitLab claim must retain its original lease" };
  }
  return moveClaim(taskId, r, forge, { state, pr, headSha, leaseMin, preserveLease });
}

function moveClaim(taskId, r, forge, { state, pr = null, headSha = null, leaseMin, preserveLease = false }) {
  const routedHead = r.claim.route && handedOffHead(r.claim.route);
  if (r.claim.route && (state === "released" || (state !== "claimed" && !routedHead))) {
    return { ok: false, why: "bound route history still owns the claim" };
  }
  // An expired lease does not fence the holder out: nobody else can take a stale claim,
  // so the holder may still finish, renew, or release it.
  if (!(TRANSITIONS[r.claim.state] ?? []).includes(state)) return { ok: false, why: `${r.claim.state} → ${state} is not an allowed move` };
  const next = { ...r.claim, state };
  if (!preserveLease) delete next.leaseFrom; // Ordinary legacy holder moves restart their lease.
  delete next.recoveryNote;
  if (state === "pr") {
    const p = pr ?? r.claim.pr, h = headSha ?? r.claim.headSha;
    if (!Number.isSafeInteger(p) || !SHA.test(h ?? "")) return { ok: false, why: "pr needs --pr N and --head <40-char sha>" };
    if (routedHead && h !== routedHead) return { ok: false, why: "PR head must match the completed route handoff" };
    const bound = /^pr:(\d+)$/.exec(taskId);
    if (bound && Number(bound[1]) !== p) return { ok: false, why: `task ${taskId} is PR #${bound[1]}; it cannot record PR #${p}` };
    next.pr = p; next.headSha = h;
  }
  if (state === "merged") {
    const ok = (rv) => rv && rv.pr === r.claim.pr && rv.headSha === r.claim.headSha;
    if (!(ok(r.claim.reviews?.codex) && ok(r.claim.reviews?.["cloud-claude"]))) return { ok: false, why: "merged needs both reviews (codex and cloud-claude) on this PR's current head" };
  }
  if (leaseMin !== undefined) { try { next.leaseMin = clampLease(leaseMin); } catch (e) { return { ok: false, why: e.message }; } }
  return write(taskId, r, next, forge);
}

/**
 * Record an existing draft on a built private GitLab claim. The managed caller
 * must bind the retained original build and the exact title of the one-shot
 * proposal before supplying this selection and its registered transports. Never create or
 * replay the proposal here. Existing review and merge gates still apply.
 */
export function recordGitLabDraftProposal({ expected, proposalSha256, get, token, forge, now = Date.now, verifyAdmission } = {}) {
  const hold = reasonCode => ({ ok: false, status: "held", reasonCode });
  if (!isGitLabDraftProposalSelection(expected) || !Object.hasOwn(expected, "titleSha256") || !textField(token, 256)
    || (proposalSha256 !== undefined && (typeof proposalSha256 !== "string" || !DIGEST.test(proposalSha256)))
    || (verifyAdmission !== undefined && (typeof verifyAdmission !== "function" || types.isProxy(verifyAdmission)))
    || typeof get !== "function" || typeof now !== "function"
    || !isGitLabQueueForge(forge, { id: expected.projectId, url: expected.repositoryUrl, base: BASE })) {
    return hold("draft_selection_invalid");
  }
  if (!gitLabSupportsGuardedClaimUpdate(forge)) return hold("draft_transport_unregistered");
  const selection = Object.freeze({ ...expected });
  const taskId = "gitlab-issue:" + selection.projectId + ":" + selection.issueIid;
  const seeded = gitLabSelectedSeededClaimSlot(forge);
  if (seeded && (seeded.workId !== taskId || seeded.sourceSha !== selection.targetSha)) {
    return hold("draft_seed_binding_mismatch");
  }

  function readBuiltClaim() {
    try {
      if (forge.mainline().sha !== selection.targetSha) return null;
      const current = readOne(taskId, forge);
      if (current.sha !== selection.claimSha || current.claim?.state !== "built"
        || current.claim.lane !== "mac-brain" || current.claim.holder !== hash(token)
        || Object.hasOwn(current.claim, "route") || current.claim.pr !== null
        || current.claim.headSha !== null) return null;
      return current;
    } catch {
      return null;
    }
  }

  const original = readBuiltClaim();
  if (!original) return hold("draft_claim_mismatch");
  if (seeded && (!Object.hasOwn(original.claim, "buildBindingSha256") || !original.claim.leaseFrom)) {
    return hold("draft_build_binding_missing");
  }
  const isCurrent = gitLabLeaseAdmission(original, now);
  if (!isCurrent || !isCurrent()) return hold("draft_lease_unverified");
  const observation = observeGitLabDraftProposal(selection, get);
  if (observation.status !== "confirmed_draft") return hold(observation.reasonCode);
  if (proposalSha256 !== undefined && observation.proposal.recordSha256 !== proposalSha256) {
    return hold("draft_proof_changed");
  }
  const current = readBuiltClaim();
  if (!current || current.leaseDate !== original.leaseDate) return hold("draft_claim_changed");
  if (!isCurrent()) return hold("draft_lease_unverified");

  const next = { ...current.claim, state: "pr", leaseFrom: current.claim.leaseFrom ?? current.sha,
    pr: observation.proposal.mergeRequestIid, headSha: observation.proposal.headSha };
  const confirmSubject = () => {
    const observed = observeGitLabDraftProposal(selection, get);
    return observed.status === "confirmed_draft" && isDeepStrictEqual(observed.proposal, observation.proposal);
  };
  const result = appendGitLabLeaseBoundClaim({
    taskId, current, next, forge, isCurrent, expectedBase: selection.targetSha, confirmSubject, verifyAdmission,
  });
  if (!result.ok) return hold("draft_claim_update_unconfirmed");
  return { ok: true, status: "recorded", claimSha: result.claimSha, proposal: observation.proposal };
}

/** Record the exact merge of an already published, reviewed seeded GitLab claim. */
export function recordGitLabSeededMerge({ expected, stateDir, stateDirIdentity, recorded, checkoutRoot, get,
  expectedClaimSha, token, forge, now = Date.now } = {}) {
  const held = reasonCode => ({ ok: false, status: "held", reasonCode, authority: false });
  if (!gitLabSelectedSeededClaimSlot(forge) || !gitLabSupportsGuardedClaimUpdate(forge)
    || !textField(token, 256) || typeof now !== "function" || typeof expectedClaimSha !== "string"
    || !SHA.test(expectedClaimSha) || expectedClaimSha === "0".repeat(40)) return held("merge_settlement_selection_invalid");
  try {
    const source = prepareGitLabSeededMergeSettlement({ expected, stateDir, stateDirIdentity, recorded, checkoutRoot, get });
    if (source.status !== "observed") return held(source.reasonCode);
    const merge = source.evidence;
    const { workId, projectId, repositoryUrl, generation, buildAttemptId, originalTargetSha, originalClaimSha,
      buildClaimSha, draftClaimSha, buildBindingSha256, mergeRequestIid, headSha, currentTargetSha } = merge;
    const reviewed = inspectGitLabSeededReviewedClaim(forge, {
      schema: "signalgrid-gitlab-reviewed-claim-selection/v1", projectId, repositoryUrl, workId, generation, buildAttemptId,
      originalTargetSha, originalClaimSha, buildClaimSha, draftClaimSha, expectedClaimSha,
      holderSha256: hash(token), buildBindingSha256, mergeRequestIid, headSha,
    });
    if (reviewed.status !== "observed") return held(reviewed.reasonCode);
    const current = readOne(workId, forge);
    if (current.sha !== expectedClaimSha || current.held || current.claim?.state !== "pr"
      || current.claim.leaseFrom !== originalClaimSha || current.leaseDate !== reviewed.evidence.leaseDate
      || current.claim.leaseMin !== reviewed.evidence.leaseMin) return held("reviewed_claim_tip_changed");

    const admit = gitLabLeaseAdmission(current, now);
    const mergedAt = gitLabTimestampNs(merge.mergedAt);
    if (mergedAt === null || !admit(merge.mergedAt)) return held("merge_lease_unverified");
    const reviewedAt = gitLabTimestampNs(current.date);
    if (reviewedAt === null || reviewedAt > mergedAt) return held("merge_review_chronology_unverified");
    const isCurrent = issuedDate => admit(issuedDate ?? merge.mergedAt)
      && (issuedDate === undefined || gitLabTimestampNs(issuedDate) >= mergedAt);
    const binding = Object.freeze({ schema: "signalgrid-gitlab-merge-settlement/v1", ...merge,
      expectedClaimSha, leaseDate: current.leaseDate, leaseMin: current.claim.leaseMin });
    const mergeBindingSha256 = hash(JSON.stringify(binding));
    const result = appendGitLabLeaseBoundClaim({ taskId: workId, current,
      next: { ...current.claim, state: "merged", mergeBindingSha256 }, forge, isCurrent,
      expectedBase: currentTargetSha, confirmSubject: source.recheck, beforeIssue: () => source.begin(binding) });
    if (!result.ok) return held(result.reasonCode);
    if (!source.finish({ mergeBindingSha256, claimSha: result.claimSha })) return held("merge_settlement_journal_unconfirmed");
    return { ok: true, status: "recorded", claimSha: result.claimSha, mergeBindingSha256, authority: false };
  } catch {
    return held("merge_settlement_unconfirmed");
  }
}

/** A reviewer records its review of {pr, head}. Changes nothing else; renews no lease. */
export function review({ lane, taskId, pr, headSha, forge = ghForge }) {
  if (!REVIEW_LANES.has(lane)) return { ok: false, why: `only codex or cloud-claude record a review, not ${lane}` };
  if (!validTaskId(taskId) || !Number.isSafeInteger(pr) || !SHA.test(headSha ?? "")) return { ok: false, why: "review needs --task, --pr N and --head <40-char sha>" };
  let r; try { r = readOne(taskId, forge); } catch { return { ok: false, why: "could not read the claim" }; }
  if (!r.claim) return { ok: false, why: "not claimed, or held unreadable" };
  if (r.claim.state !== "pr") return { ok: false, why: `reviews are recorded only at state pr (now ${r.claim.state})` };
  if (r.claim.pr !== pr || r.claim.headSha !== headSha) return { ok: false, why: `the claim is at PR #${r.claim.pr} head ${String(r.claim.headSha).slice(0, 8)}, not the one reviewed` };
  // leaseFrom pins the lease to the holder's last own commit; a review never moves it.
  return write(taskId, r, { ...r.claim, leaseFrom: r.claim.leaseFrom ?? r.sha, reviews: { ...(r.claim.reviews ?? {}), [lane]: { pr, headSha } } }, forge);
}

/** The owner can annotate a stale claim or a recorded merge. A note preserves
 *  the holder and state and provides no independent delivery or release evidence. */
export function recover({ lane, taskId, witness, now = Date.now(), forge = ghForge }) {
  if (lane !== "owner") return { ok: false, why: "only the owner annotates a stale claim" };
  if (!validTaskId(taskId) || typeof witness !== "string" || !witness.trim() || witness.length > 200) return { ok: false, why: "recover needs --task and --witness \"<what was checked>\" (1–200 chars)" };
  let r; try { r = readOne(taskId, forge); } catch { return { ok: false, why: "could not read the claim" }; }
  if (!r.claim) return { ok: false, why: r.held ? "claim unreadable or for another task; held (fix the record by hand)" : `task ${taskId} is not claimed` };
  if (r.claim.state === "done" || r.claim.state === "released") return { ok: false, why: `nothing to recover (state ${r.claim.state})` };
  if (r.claim.state !== "merged" && !isStale(r, now)) return { ok: false, why: "the claim's lease has not expired; only its holder can act on it" };
  // A note neither renews the holder's lease nor substantiates a recorded merge.
  const next = { ...r.claim, leaseFrom: r.claim.leaseFrom ?? r.sha, recoveryNote: { witness: witness.trim(), state: r.claim.state } };
  const w = write(taskId, r, next, forge);
  return w.ok ? { ...w, note: "annotated; claim state and ownership are unchanged" } : w;
}

// ── self-test: an in-memory forge with create-once, fast-forward-only and server time ──
async function selfTest() {
  const mk = () => {
    const commits = new Map(), refs = new Map(); let n = 0;
    const f = {
      clock: Date.parse("2026-10-29T20:00:00Z"), calls: { create: 0, ff: 0, read: 0 },
      mainline: () => ({ sha: "m".repeat(40), tree: "t".repeat(40) }),
      read: (name) => {
        f.calls.read++;
        if (f.unreadable) throw Object.assign(new Error("502"), { status: 502 });
        if (f.hide?.has(name)) { f.hide.delete(name); return null; }
        const sha = refs.get(name);
        return sha ? { sha, message: commits.get(sha).message, date: new Date(commits.get(sha).at).toISOString() } : null;
      },
      commit: (message, tree, parent) => { const sha = String(++n).padStart(40, "0"); commits.set(sha, { message, parent, at: f.clock }); return sha; },
      commitDate: (sha) => { const c = commits.get(sha); if (!c) throw Object.assign(new Error("404"), { status: 404 }); return new Date(c.at).toISOString(); },
      createRef: (name, sha) => { f.calls.create++; if (refs.has(name)) throw Object.assign(new Error("422 exists"), { status: 422 }); refs.set(name, sha); if (f.loseResponse) throw Object.assign(new Error("timeout"), { status: null }); },
      fastForward: (name, sha) => { f.calls.ff++; if (commits.get(sha)?.parent !== refs.get(name)) throw Object.assign(new Error("422 not ff"), { status: 422 }); refs.set(name, sha); },
      refs, commits,
    };
    return f;
  };
  const tip = (f, id) => JSON.parse(f.commits.get(f.refs.get(refName(id))).message);
  const H = "a".repeat(40), H2 = "b".repeat(40);
  const T = orderTasks([
    { id: "pr:10:fix", kind: "pr-fix", priority: 50 },
    { id: "hand:x", kind: "raised-hand", priority: 60 },
    { id: "pr:11:refresh", kind: "pr-refresh", priority: 30 },
  ]);
  const res = []; const check = (name, ok) => { res.push(ok); if (!ok) console.error(`FAIL: ${name}`); };
  {
    const f = mk();
    const repoUrl = GITLAB.web;
    const issue = (number, labels, fields = {}) => ({
      iid: number, project_id: GITLAB.projectId, web_url: `${repoUrl}/-/issues/${number}`,
      state: "opened", issue_type: "issue", confidential: false, labels, ...fields,
    });
    const snapshot = { repository: GITLAB.path, issues: [
      issue(20, ["cloud:build"]), issue(21, ["brain:ready", "brain:attempt-3"]),
      issue(22, ["brain:ready", "brain:attempt-2"]), issue(23, ["cloud:build"], { pull_request: {} }),
      issue(24, ["cloud:build"], { state: "closed" }), issue(25, ["cloud:build"]),
      issue(26, ["cloud:build"]), issue(27, ["cloud:build"]),
    ] };
    // Seed historical claim states to exercise intake readback; public issue claiming is tested separately.
    const held = claimTask({ tasks: [{ id: "issue:25" }], lane: "mac-brain", leaseMin: 5, now: f.clock, forge: f });
    const attached = claimTask({ tasks: [{ id: "issue:26" }], lane: "mac-brain", now: f.clock, forge: f });
    move({ lane: "mac-brain", token: attached.token, taskId: "issue:26", state: "pr", pr: 88, headSha: H, now: f.clock, forge: f });
    const completed = claimTask({ tasks: [{ id: "issue:27" }], lane: "mac-brain", now: f.clock, forge: f });
    const completedOwner = { lane: "mac-brain", token: completed.token, taskId: "issue:27", now: f.clock, forge: f };
    move({ ...completedOwner, state: "pr", pr: 89, headSha: H });
    review({ lane: "codex", taskId: "issue:27", pr: 89, headSha: H, forge: f });
    review({ lane: "cloud-claude", taskId: "issue:27", pr: 89, headSha: H, forge: f });
    const writes = () => f.calls.create + f.calls.ff;
    const report = (...args) => typeof inspectCloudIssueIntake === "function" ? inspectCloudIssueIntake(...args) : null;
    for (const state of ["merged", "done"]) {
      const recorded = move({ ...completedOwner, state });
      const beforeReport = writes();
      const row = report(snapshot, f, f.clock)?.candidates?.find((candidate) => candidate.id === "issue:27");
      check("cloud intake requires merge readback for a recorded " + state + " claim and preserves its PR",
        recorded.ok && row?.state === "held" && row.reasonCode === "merge-readback-required"
        && row.pr === 89 && writes() === beforeReport);
    }
    const before = writes();
    const result = report(snapshot, f, f.clock + 6 * 60000);
    check("cloud intake shows explicit and aged issues without treating labels as authorization",
      result?.ok === true && JSON.stringify(result.candidates.map((row) => [row.id, row.state])) === JSON.stringify([
        ["issue:20", "needs-qualified-handoff"], ["issue:21", "needs-explicit-handoff"],
        ["issue:25", "held"], ["issue:26", "existing-pr"], ["issue:27", "held"],
      ]) && writes() === before);
    check("cloud intake preserves original ownership and sends an existing PR back to its normal queue",
      held.ok && result?.candidates?.find((row) => row.id === "issue:25")?.stale === true
      && result?.candidates?.find((row) => row.id === "issue:26")?.pr === 88
      && Object.keys(result.candidates[2]).sort().join(",") === "id,issue,pr,signal,stale,state");
    const reads = f.calls.read;
    check("cloud intake rejects a foreign or duplicate snapshot before looking up claims",
      report({ ...snapshot, repository: "other/forge" }, f)?.ok === false
      && report({ repository: GITLAB.path, issues: [snapshot.issues[0], snapshot.issues[0]] }, f)?.ok === false
      && f.calls.read === reads);
    check("cloud intake rejects rows from a foreign repository or a different issue before reading claims",
      report({ ...snapshot, issues: [issue(20, ["cloud:build"], {
        project_id: GITLAB.projectId + 1, web_url: "https://gitlab.com/other/forge/-/issues/20",
      })] }, f)?.ok === false
      && report({ ...snapshot, issues: [issue(20, ["cloud:build"], { web_url: `${repoUrl}/-/issues/21` })] }, f)?.ok === false
      && f.calls.read === reads);
    check("cloud intake refuses a malformed label before reading claims",
      report({ ...snapshot, issues: [issue(20, [], { labels: [{ name: "cloud:build" }, null] })] }, f)?.ok === false
      && f.calls.read === reads);
    f.unreadable = true;
    check("cloud intake refuses to infer an issue is free when claim data cannot be read",
      report(snapshot, f)?.ok === false && writes() === before);
  }
  {
    const issue = { iid: 7, project_id: GITLAB.projectId, state: "opened", issue_type: "issue", confidential: false,
      web_url: `${GITLAB.web}/-/issues/7`, title: "fix", description: "public fix", labels: [] };
    const forge = mk();
    forge.mainline = () => ({ sha: H, tree: H2 });
    const source = { tip: H, readFor: () => ({ absent: true }) };
    check("a native GitLab issue reaches handoff verification instead of GitHub shape refusal",
      claimCloudIssue({ taskId: "issue:7", lane: "cloud-claude", issue, source, forge }).why === "issue-claim-refused:no-handoff"
      && forge.calls.create === 0);
  }
  {
    const forge = mk();
    const tasks = [{ id: "issue:7", kind: "cloud-handoff", priority: 1, handoffId: "a".repeat(64) }];
    check("generic claims cannot claim issue tasks explicitly or by queue selection, even with forged handoff metadata",
      !claim({ tasks, taskId: "issue:7", lane: "cloud-claude", forge }).ok
      && !claim({ tasks, lane: "cloud-claude", forge }).ok && forge.calls.create === 0);
    let malformed;
    try { malformed = claim({ tasks: [{ id: 7 }], lane: "cloud-claude", forge }); } catch { /* a throw is a regression */ }
    check("the issue guard preserves structured refusal for malformed task IDs", malformed?.ok === false && forge.calls.create === 0);
  }
  {
    const dir = mkdtempSync(join(tmpdir(), "sg-cloud-intake-"));
    const path = join(dir, "issues.json");
    const issue = { iid: 7, project_id: GITLAB.projectId, state: "opened", issue_type: "issue", confidential: false,
      web_url: `${GITLAB.web}/-/issues/7`, title: "fix", description: "public fix", labels: ["cloud:build"] };
    writeFileSync(path, JSON.stringify({ repository: GITLAB.path, issues: [issue] }));
    const output = [], errors = [];
    const options = { forge: mk(), readMainline: () => ({ tip: null }), out: (line) => output.push(JSON.parse(line)), err: (line) => errors.push(line) };
    const code = await main(["cloud-intake", "--snapshot", path], options);
    check("cloud intake works from a snapshot when the mainline ref is missing and reports the skipped check",
      code === 0 && output[0]?.mainlineCheck === "skipped" && output[0]?.candidates.length === 1
      && output[0]?.offers.length === 0);
    output.length = 0;
    const compatible = await main(["cloud-intake", "--snapshot", path, "--handoffs", join(dir, "untrusted.json")], options);
    check("legacy --handoffs remains accepted without trusting a caller-supplied handoff file",
      compatible === 0 && output[0]?.offers.length === 0 && output[0]?.mainlineCheck === "skipped");
    output.length = 0;
    const snapshotOnly = await main(["cloud-intake", "--snapshot", path], { ...options, forge: undefined });
    check("snapshot-only intake keeps unverified claims held without a live forge",
      snapshotOnly === 0 && output[0]?.claimStatus === "unverified"
      && output[0]?.candidates[0]?.state === "held" && output[0]?.offers.length === 0);
    rmSync(dir, { recursive: true, force: true });
  }
  {
    const project = { id: 101, url: "https://gitlab.com/review-fixtures/ops/hub" };
    const issue = (iid, labels, fields = {}) => ({
      id: 500 + iid, iid, project_id: project.id, web_url: `${project.url}/-/issues/${iid}`,
      issue_type: "issue", confidential: false, state: "opened", labels, ...fields,
    });
    const inspect = (issues, expected = project) => typeof inspectGitLabIssueIntake === "function"
      ? inspectGitLabIssueIntake(issues, expected) : null;
    const rows = [
      issue(9, ["brain:ready", "brain:attempt-3"], { description: "fixture text", title: "fixture title" }),
      issue(2, ["cloud:build", "brain:ready", "brain:attempt-3"]),
      issue(3, ["brain:ready"]),
      issue(4, ["cloud:build"], { confidential: true }),
      issue(5, ["cloud:build"], { state: "closed" }),
      issue(6, ["cloud:build"], { issue_type: "incident" }),
      issue(7, ["cloud:build"], { moved_to_id: 140 }),
    ];
    const report = inspect(rows);
    check("GitLab intake lists only relevant non-confidential project issues in IID order with the existing label precedence",
      report?.ok === true && JSON.stringify(report.candidates.map(({ iid, signal }) => [iid, signal]))
        === JSON.stringify([[2, "cloud:build"], [9, "brain:ready+brain:attempt-3"]]));
    check("GitLab intake reports unknown ownership and excludes issue text and claimable task IDs",
      report?.claimStatus === "unverified" && report?.scope === "supplied-snapshot"
      && report.candidates.every((lead) => Object.keys(lead).sort().join(",") === "iid,signal,source"));
    check("GitLab intake accepts the legacy issue URL and emits the canonical current URL",
      inspect([issue(2, ["cloud:build"], { web_url: `${project.url}/issues/2` })])
        ?.candidates[0]?.source === `${project.url}/-/issues/2`);
    check("GitLab intake accepts the native work-item issue URL and preserves its source",
      inspect([issue(2, ["cloud:build"], { web_url: `${project.url}/-/work_items/2` })])
        ?.candidates?.[0]?.source === `${project.url}/-/work_items/2`);
    const nativeExcluded = inspect([
      issue(4, ["cloud:build"], { web_url: `${project.url}/-/work_items/4`, confidential: true }),
      issue(5, ["cloud:build"], { web_url: `${project.url}/-/work_items/5`, state: "closed" }),
      issue(6, ["cloud:build"], { web_url: `${project.url}/-/work_items/6`, issue_type: "task" }),
      issue(2, ["cloud:build"]),
    ]);
    check("confidential, closed and non-issue native work items do not suppress an eligible issue or become leads",
      nativeExcluded?.ok === true && JSON.stringify(nativeExcluded.candidates) === JSON.stringify([
        { iid: 2, signal: "cloud:build", source: `${project.url}/-/issues/2` },
      ]));
    check("GitLab intake rejects foreign project and wrong issue URL before returning any leads",
      [issue(2, ["cloud:build"], { project_id: 102 }), issue(2, ["cloud:build"], { web_url: `${project.url}/-/issues/22` }),
        issue(2, ["cloud:build"], { web_url: "https://gitlab.com/other/hub/-/issues/2" }),
        issue(2, ["cloud:build"], { web_url: `${project.url}/-/issues/2?redirect=elsewhere` }),
        issue(2, ["cloud:build"], { web_url: `${project.url}/-/work_items/2`, project_id: 102 }),
        issue(2, ["cloud:build"], { web_url: `${project.url}/-/work_items/22` }),
        issue(2, ["cloud:build"], { web_url: "https://gitlab.com/other/hub/-/work_items/2" }),
        issue(2, ["cloud:build"], { web_url: `${project.url}/-/work_items/2?view=other` }),
        issue(2, ["cloud:build"], { web_url: `${project.url}/-/work_items/2#other` })]
        .every((row) => inspect([rows[0], row])?.ok === false));
    check("GitLab intake refuses duplicates and malformed labels, state, visibility, or IID",
      [[rows[0], rows[0]], [issue(2, ["cloud:build", null])],
        [issue(2, ["cloud:build"], { state: "open" })], [issue(2, ["cloud:build"], { confidential: null })],
        [issue(0, ["cloud:build"])], [{ ...rows[0], issue_type: null }]]
        .every((value) => inspect(value)?.ok === false));
    check("GitLab intake requires explicit canonical GitLab.com project coordinates",
      [{ id: 0, url: project.url }, { ...project, url: "https://gitlab.com.attacker.invalid/review-fixtures/hub" },
        { ...project, url: "https://user@gitlab.com/review-fixtures/hub" },
        { ...project, url: `${project.url}/-/issues/9` },
        ...["\n", "\r", "\u2028", "\u2029"].map((suffix) => ({ ...project, url: project.url + suffix }))]
        .every((value) => inspect([], value)?.ok === false));
    check("GitLab intake treats an empty snapshot as empty within its supplied scope",
      inspect([])?.ok === true && inspect([])?.candidates.length === 0 && inspect({ issues: [] })?.ok === false);
  }
  {
    const f = mk();
    const a = claim({ tasks: T, lane: "mac-brain", now: f.clock, forge: f });
    const b = claim({ tasks: T, lane: "codex", now: f.clock, forge: f });
    check("two lanes never get the same task; highest priority first", a.ok && b.ok && a.task.id === "hand:x" && b.task.id === "pr:10:fix");
  }
  {
    const f = mk();
    claim({ tasks: T, lane: "mac-brain", now: f.clock, forge: f });
    f.hide = new Set([refName("hand:x")]); // the second lane's read misses the first claim
    const b = claim({ tasks: T, lane: "codex", now: f.clock, forge: f });
    check("a create race: the loser gets 422 and takes the NEXT task", b.ok && b.task.id === "pr:10:fix" && f.refs.size === 2);
  }
  {
    const f = mk();
    claim({ tasks: T, lane: "mac-brain", taskId: "hand:x", leaseMin: 10, now: f.clock, forge: f });
    const early = claim({ tasks: T, lane: "codex", taskId: "hand:x", now: f.clock + 5 * 60000, forge: f });
    f.clock += 11 * 60000;
    const late = claim({ tasks: T, lane: "codex", taskId: "hand:x", now: f.clock, forge: f });
    const q = readQueue(T, f, f.clock).find((t) => t.id === "hand:x");
    const notOwner = recover({ lane: "codex", taskId: "hand:x", witness: "looked", forge: f });
    const noWitness = recover({ lane: "owner", taskId: "hand:x", witness: " ", forge: f });
    const rec = recover({ lane: "owner", taskId: "hand:x", witness: "mac-brain process gone; no PR opened", now: f.clock, forge: f });
    const after = claim({ tasks: T, lane: "codex", taskId: "hand:x", now: f.clock, forge: f });
    const q2 = readQueue(T, f, f.clock).find((t) => t.id === "hand:x");
    check("elapsed time never frees a claim, and neither does an owner note: STALE and annotated is still held",
      !early.ok && !late.ok && q.stale && !q.free && !notOwner.ok && !noWitness.ok && rec.ok && rec.claim.recoveryNote.state === "claimed" && rec.claim.lane === "mac-brain" && !after.ok && q2.stale && !q2.free);
  }
  {
    // Codex's counterexample: an UNEXPIRED live claim, an owner note with unverified text.
    const f = mk();
    claim({ tasks: T, lane: "mac-brain", taskId: "hand:x", leaseMin: 60, now: f.clock, forge: f });
    const rec = recover({ lane: "owner", taskId: "hand:x", witness: "unverified text", now: f.clock + 60000, forge: f });
    const take = claim({ tasks: T, lane: "codex", taskId: "hand:x", now: f.clock + 60000, forge: f });
    check("an unexpired claim cannot be recovered, and a codex claim of it is refused", !rec.ok && !take.ok && tip(f, "hand:x").lane === "mac-brain");
  }
  {
    const f = mk();
    const c0 = claim({ tasks: T, lane: "mac-brain", taskId: "hand:x", leaseMin: 5, now: f.clock, forge: f });
    move({ lane: "mac-brain", token: c0.token, taskId: "hand:x", state: "released", now: f.clock, forge: f });
    const later = f.clock + 6 * 60000;
    const oldTip = f.refs.get(refName("hand:x")); const oldMsg = f.commits.get(oldTip).message; const oldAt = f.commits.get(oldTip).at;
    claim({ tasks: T, lane: "codex", taskId: "hand:x", now: later, forge: f });
    const realRead = f.read; f.read = (name) => (name === refName("hand:x") ? { sha: oldTip, message: oldMsg, date: new Date(oldAt).toISOString() } : realRead(name));
    const second = claim({ tasks: T, lane: "cloud-claude", taskId: "hand:x", now: later, forge: f });
    f.read = realRead;
    check("a takeover race after a release: a taker that read the OLD tip is refused; nothing overwritten", !second.ok && tip(f, "hand:x").lane === "codex");
  }
  {
    const f = mk(); const now = f.clock;
    const c = claim({ tasks: T, lane: "mac-brain", taskId: "hand:x", now, forge: f }); const tok = c.token;
    const skip = move({ lane: "mac-brain", token: tok, taskId: "hand:x", state: "done", now, forge: f });
    const wrongTok = move({ lane: "mac-brain", token: "nope", taskId: "hand:x", state: "built", now, forge: f });
    const prNoHead = move({ lane: "mac-brain", token: tok, taskId: "hand:x", state: "pr", pr: 5, now, forge: f });
    const prOk = move({ lane: "mac-brain", token: tok, taskId: "hand:x", state: "pr", pr: 5, headSha: H, now, forge: f });
    const early = move({ lane: "mac-brain", token: tok, taskId: "hand:x", state: "merged", now, forge: f });
    const rc = review({ lane: "codex", taskId: "hand:x", pr: 5, headSha: H, forge: f });
    const notReviewer = review({ lane: "mac-brain", taskId: "hand:x", pr: 5, headSha: H, forge: f });
    const pushed = move({ lane: "mac-brain", token: tok, taskId: "hand:x", state: "pr", pr: 5, headSha: H2, now, forge: f });
    const rl = review({ lane: "cloud-claude", taskId: "hand:x", pr: 5, headSha: H2, forge: f });
    const staleReviews = move({ lane: "mac-brain", token: tok, taskId: "hand:x", state: "merged", now, forge: f });
    const rc2 = review({ lane: "codex", taskId: "hand:x", pr: 5, headSha: H2, forge: f });
    const merged = move({ lane: "mac-brain", token: tok, taskId: "hand:x", state: "merged", now, forge: f });
    const done = move({ lane: "mac-brain", token: tok, taskId: "hand:x", state: "done", now, forge: f });
    const reclaim = claim({ tasks: T, lane: "codex", taskId: "hand:x", now: now + 1e9, forge: f });
    check("transitions: no skip to done, token required, pr needs a head, merged needs both reviews on the CURRENT head, done follows merged and is final",
      !skip.ok && !wrongTok.ok && !prNoHead.ok && prOk.ok && !early.ok && rc.ok && !notReviewer.ok && pushed.ok && rl.ok && !staleReviews.ok && rc2.ok && merged.ok && done.ok && !reclaim.ok);
  }
  {
    const f = mk(); const now = f.clock;
    const c = claim({ tasks: T, lane: "mac-brain", taskId: "hand:x", now, forge: f });
    move({ lane: "mac-brain", token: c.token, taskId: "hand:x", state: "pr", pr: 5, headSha: H, now, forge: f });
    const before = tip(f, "hand:x");
    const wrongHead = review({ lane: "codex", taskId: "hand:x", pr: 999, headSha: H, forge: f });
    review({ lane: "codex", taskId: "hand:x", pr: 5, headSha: H, forge: f });
    const after = tip(f, "hand:x");
    check("a review changes nothing but the reviews, and must match the claim's PR and head",
      !wrongHead.ok && after.pr === 5 && after.headSha === H && after.leaseMin === before.leaseMin && after.holder === before.holder && after.state === "pr");
  }
  {
    const f = mk(); const now = f.clock;
    const c = claim({ tasks: T, lane: "mac-brain", taskId: "hand:x", leaseMin: 5, now, forge: f });
    move({ lane: "mac-brain", token: c.token, taskId: "hand:x", state: "pr", pr: 7, headSha: H, now, forge: f });
    review({ lane: "codex", taskId: "hand:x", pr: 7, headSha: H, forge: f });
    const early = claim({ tasks: T, lane: "codex", taskId: "hand:x", now: now + 6 * 60000, forge: f });
    recover({ lane: "owner", taskId: "hand:x", witness: "PR #7 open, builder gone", now: now + 6 * 60000, forge: f });
    const noted = claim({ tasks: T, lane: "codex", taskId: "hand:x", now: now + 6 * 60000, forge: f });
    move({ lane: "mac-brain", token: c.token, taskId: "hand:x", state: "released", now: now + 6 * 60000, forge: f });
    const t = claim({ tasks: T, lane: "codex", taskId: "hand:x", now: now + 6 * 60000, forge: f });
    const stale = move({ lane: "mac-brain", token: c.token, taskId: "hand:x", state: "built", now: now + 6 * 60000, forge: f });
    const back = move({ lane: "codex", token: t.token, taskId: "hand:x", state: "pr", now: now + 6 * 60000, forge: f });
    check("a released PR-stage claim, claimed again, keeps the PR, head and reviews; a note alone frees nothing; the old holder is fenced out",
      !early.ok && !noted.ok && t.ok && t.claim.pr === 7 && t.claim.headSha === H && t.claim.reviews.codex?.headSha === H && !stale.ok && back.ok && back.claim.pr === 7);
  }
  {
    const f = mk(); const now = f.clock;
    const c = claim({ tasks: T, lane: "mac-brain", taskId: "hand:x", now, forge: f });
    const rel = move({ lane: "mac-brain", token: c.token, taskId: "hand:x", state: "released", now, forge: f });
    const backToWork = move({ lane: "mac-brain", token: c.token, taskId: "hand:x", state: "built", now, forge: f });
    const again = claim({ tasks: T, lane: "codex", taskId: "hand:x", now, forge: f });
    check("released hands the task back; the old holder cannot resume it without claiming", rel.ok && !backToWork.ok && again.ok);
  }
  {
    const f = mk(); f.unreadable = true;
    check("unreadable claims refuse every claim", !claim({ tasks: T, lane: "mac-brain", now: f.clock, forge: f }).ok && f.calls.create === 0);
  }
  {
    const f = mk();
    f.refs.set(refName("hand:x"), "9".repeat(40));
    f.commits.set("9".repeat(40), { message: JSON.stringify({ v: 2, task: "hand:OTHER", lane: "codex", holder: "0".repeat(64), state: "released", leaseMin: 5 }), parent: null, at: 0 });
    check("a claim whose body names another task is held, never free", !claim({ tasks: T, lane: "codex", taskId: "hand:x", now: f.clock + 1e9, forge: f }).ok);
  }
  {
    const f = mk(); f.loseResponse = true;
    const c = claim({ tasks: T, lane: "mac-brain", now: f.clock, forge: f });
    check("a create whose response was lost is settled by re-reading: exactly one claim, held by us", c.ok && c.task.id === "hand:x" && f.refs.size === 1);
  }
  {
    const f = mk(); f.createRef = () => { throw Object.assign(new Error("403 forbidden"), { status: 403 }); };
    const c = claim({ tasks: T, lane: "mac-brain", now: f.clock, forge: f });
    check("a non-race forge error stops loudly; it is not reported as a lost race", !c.ok && /forge error/.test(c.why));
  }
  {
    const f = mk();
    const a = claim({ tasks: T, lane: "mac-brain", taskId: "hand:x", leaseMin: -5, now: f.clock, forge: f });
    const b = claim({ tasks: T, lane: "mac-brain", taskId: "pr:10:fix", leaseMin: 1e7, now: f.clock, forge: f });
    const c = claim({ tasks: T, lane: "mac-brain", taskId: "pr:11:refresh", leaseMin: "x", now: f.clock, forge: f });
    check("leases are clamped to 5–720 minutes; a non-number is refused", a.claim.leaseMin === 5 && b.claim.leaseMin === 720 && !c.ok);
  }
  {
    // A moving clock: holder claims at t0 with a 5-minute lease and dies; reviews at t+4
    // must NOT make it look alive: at t+6 it reads STALE (and is still not free).
    const f = mk(); const t0 = f.clock;
    const c = claim({ tasks: T, lane: "mac-brain", taskId: "hand:x", leaseMin: 5, now: t0, forge: f });
    move({ lane: "mac-brain", token: c.token, taskId: "hand:x", state: "pr", pr: 9, headSha: H, now: t0, forge: f });
    f.clock = t0 + 4 * 60000; review({ lane: "codex", taskId: "hand:x", pr: 9, headSha: H, forge: f });
    f.clock = t0 + 4.5 * 60000; review({ lane: "codex", taskId: "hand:x", pr: 9, headSha: H, forge: f });
    f.clock = t0 + 6 * 60000;
    const take = claim({ tasks: T, lane: "cloud-claude", taskId: "hand:x", now: f.clock, forge: f });
    const q = readQueue(T, f, f.clock).find((t) => t.id === "hand:x");
    check("reviews never renew the holder's lease (moving clock): stale at t+6, still held", q.stale && !q.free && !take.ok);
  }
  {
    // A recurring PR task: done at head H; the estate later asks for the same action at H2.
    const f = mk(); const now = f.clock;
    const PT = tasksFromEstate([{ number: 10, action: "refresh", headSha: H }]);
    const c = claim({ tasks: PT, lane: "mac-brain", now, forge: f });
    move({ lane: "mac-brain", token: c.token, taskId: "pr:10", state: "pr", pr: 10, headSha: H, now, forge: f });
    review({ lane: "codex", taskId: "pr:10", pr: 10, headSha: H, forge: f });
    review({ lane: "cloud-claude", taskId: "pr:10", pr: 10, headSha: H, forge: f });
    move({ lane: "mac-brain", token: c.token, taskId: "pr:10", state: "merged", now, forge: f });
    move({ lane: "mac-brain", token: c.token, taskId: "pr:10", state: "done", now, forge: f });
    const sameHead = claim({ tasks: PT, lane: "codex", now, forge: f });
    const newHead = claim({ tasks: [{ ...PT[0], headSha: H2 }], lane: "codex", now, forge: f });
    check("a done PR task is final at its head, but a NEW head starts a fresh cycle (record kept)",
      !sameHead.ok && newHead.ok && newHead.claim.state === "claimed" && newHead.claim.headSha === H2 && Object.keys(newHead.claim.reviews).length === 0 && f.commits.get(f.refs.get(refName("pr:10"))).parent !== null);
  }
  {
    // Cross-action: a live fix claim on PR 77 must hold a refresh of the same PR and head.
    const f = mk(); const now = f.clock;
    const fix = claim({ tasks: tasksFromEstate([{ number: 77, action: "fix", headSha: H }]), lane: "mac-brain", now, forge: f });
    const refresh = claim({ tasks: tasksFromEstate([{ number: 77, action: "refresh", headSha: H }]), lane: "cloud-claude", now, forge: f });
    move({ lane: "mac-brain", token: fix.token, taskId: "pr:77", state: "released", now, forge: f });
    const afterRelease = claim({ tasks: tasksFromEstate([{ number: 77, action: "refresh", headSha: H }]), lane: "cloud-claude", now, forge: f });
    const viaDone = mk();
    const c2 = claim({ tasks: tasksFromEstate([{ number: 78, action: "fix", headSha: H }]), lane: "mac-brain", now, forge: viaDone });
    move({ lane: "mac-brain", token: c2.token, taskId: "pr:78", state: "pr", pr: 78, headSha: H, now, forge: viaDone });
    review({ lane: "codex", taskId: "pr:78", pr: 78, headSha: H, forge: viaDone });
    review({ lane: "cloud-claude", taskId: "pr:78", pr: 78, headSha: H, forge: viaDone });
    move({ lane: "mac-brain", token: c2.token, taskId: "pr:78", state: "merged", now, forge: viaDone });
    move({ lane: "mac-brain", token: c2.token, taskId: "pr:78", state: "done", now, forge: viaDone });
    const sameAction = claim({ tasks: tasksFromEstate([{ number: 78, action: "fix", headSha: H }]), lane: "codex", now, forge: viaDone });
    const nextAction = claim({ tasks: tasksFromEstate([{ number: 78, action: "land-ready", headSha: H }]), lane: "codex", now, forge: viaDone });
    check("one lock per PR: a live claim for one action holds every other action on that PR; a DONE action at the same head frees only a different action",
      !sameAction.ok && nextAction.ok && nextAction.claim.action === "land-ready" &&
      fix.ok && fix.claim.action === "fix" && !refresh.ok && afterRelease.ok && afterRelease.claim.action === "refresh");
  }
  {
    // Malformed STORED claims are held evidence, never free and never normalised.
    const base = { v: 2, task: "hand:x", lane: "codex", holder: "0".repeat(64), state: "claimed" };
    const bad = [{ leaseMin: -1 }, { leaseMin: 0 }, { leaseMin: 7.5 }, { leaseMin: 721 }, { leaseMin: 5, pr: "7" }, { leaseMin: 5, headSha: "zz" },
      { leaseMin: 5, state: "pr" }, { leaseMin: 5, reviews: { mallory: { pr: 1, headSha: H } } }, { leaseMin: 5, leaseFrom: "x" }, { leaseMin: 5, action: 3 }];
    const held = bad.map((extra) => {
      const f = mk(); const sha = "9".repeat(40);
      f.refs.set(refName("hand:x"), sha);
      f.commits.set(sha, { message: JSON.stringify({ ...base, ...extra }), parent: null, at: f.clock });
      const q = readQueue(T, f, f.clock).find((t) => t.id === "hand:x");
      return q.held && !q.free && !claim({ tasks: T, lane: "mac-brain", taskId: "hand:x", now: f.clock, forge: f }).ok;
    });
    check("a stored claim with leaseMin -1/0/7.5/721 or a malformed pr/head/review/leaseFrom/action is held, not free", held.every(Boolean));
  }
  {
    // Codex P1: released at H with reviews, PR advanced to H2; the next claim takes H2 and drops H's reviews.
    const f = mk(); const now = f.clock;
    const c = claim({ tasks: tasksFromEstate([{ number: 40, action: "fix", headSha: H }]), lane: "mac-brain", now, forge: f });
    move({ lane: "mac-brain", token: c.token, taskId: "pr:40", state: "pr", pr: 40, headSha: H, now, forge: f });
    review({ lane: "codex", taskId: "pr:40", pr: 40, headSha: H, forge: f });
    review({ lane: "cloud-claude", taskId: "pr:40", pr: 40, headSha: H, forge: f });
    move({ lane: "mac-brain", token: c.token, taskId: "pr:40", state: "released", now, forge: f });
    const t = claim({ tasks: tasksFromEstate([{ number: 40, action: "fix", headSha: H2 }]), lane: "codex", now, forge: f });
    move({ lane: "codex", token: t.token, taskId: "pr:40", state: "pr", now, forge: f });
    const merged = move({ lane: "codex", token: t.token, taskId: "pr:40", state: "merged", now, forge: f });
    check("a reclaimed released PR task takes the NEW head and drops reviews of the old one; merged is refused",
      t.ok && t.claim.pr === 40 && t.claim.headSha === H2 && Object.keys(t.claim.reviews).length === 0 && !merged.ok);
  }
  {
    // Codex P2: invalid metadata is refused before the lock is taken.
    const f = mk();
    const bad = claim({ tasks: T, lane: "mac-brain", taskId: "hand:x", model: "m".repeat(81), now: f.clock, forge: f });
    const good = claim({ tasks: T, lane: "mac-brain", taskId: "hand:x", model: "m".repeat(80), now: f.clock, forge: f });
    check("a claim the reader would refuse is never written (model >80 chars); nothing is locked", !bad.ok && f.calls.create === 1 && good.ok);
  }
  {
    // Codex P2: a pr:N task cannot record another PR's number.
    const f = mk(); const now = f.clock;
    const c = claim({ tasks: tasksFromEstate([{ number: 1, action: "fix", headSha: H }]), lane: "mac-brain", now, forge: f });
    const wrong = move({ lane: "mac-brain", token: c.token, taskId: "pr:1", state: "pr", pr: 2, headSha: H, now, forge: f });
    const right = move({ lane: "mac-brain", token: c.token, taskId: "pr:1", state: "pr", pr: 1, headSha: H, now, forge: f });
    check("a pr:N task records only PR #N", !wrong.ok && right.ok);
  }
  {
    // A witness can annotate the record without making an unverified merge final.
    const f = mk(); const now = f.clock;
    const c = claim({ tasks: T, lane: "mac-brain", taskId: "hand:x", now, forge: f });
    move({ lane: "mac-brain", token: c.token, taskId: "hand:x", state: "pr", pr: 5, headSha: H, now, forge: f });
    review({ lane: "codex", taskId: "hand:x", pr: 5, headSha: H, forge: f });
    review({ lane: "cloud-claude", taskId: "hand:x", pr: 5, headSha: H, forge: f });
    move({ lane: "mac-brain", token: c.token, taskId: "hand:x", state: "merged", now, forge: f });
    const notOwner = recover({ lane: "codex", taskId: "hand:x", witness: "PR #5 merged", now, forge: f });
    const before = tip(f, "hand:x");
    const fin = recover({ lane: "owner", taskId: "hand:x", witness: "PR #5 merged at H", now, forge: f });
    check("owner recovery annotates an alleged merge without finalizing delivery or releasing ownership",
      !notOwner.ok && fin.ok && fin.claim.state === "merged" && fin.claim.lane === "mac-brain"
      && fin.claim.holder === before.holder
      && fin.claim.pr === 5 && fin.claim.headSha === H && fin.claim.recoveryNote.state === "merged"
      && readQueue(T, f, now).find((row) => row.id === "hand:x")?.free === false);
  }
  check("a hand-written state like toString is rejected, not thrown on",
    parseClaim(JSON.stringify({ v: 2, task: "hand:x", lane: "codex", holder: "0".repeat(64), state: "toString", leaseMin: 5 }), "hand:x") === null);
  {
    const ids = ["hand-:x", "hand:-x", "pr:5:fix", "hand:a/b..c"];
    const names = ids.map(refName);
    const skipped = [];
    const kept = orderTasks([{ id: "hand:ok", priority: 1 }, { id: "hand:has space", priority: 1 }, { id: "../x", priority: 1 }, { id: "hand:" + "y".repeat(130), priority: 1 }], (m) => skipped.push(m));
    check("ids map to refs one-to-one and back; invalid or over-long ids are skipped, not fatal",
      new Set(names).size === ids.length && ids.every((id, i) => idOfRef(names[i]) === id) && kept.length === 1 && skipped.length === 3 && names.every((x) => /^queue\/claims\/[0-9a-f]+$/.test(x)));
  }
  check("estate PR task ids do not change when the PR's head or its action changes",
    tasksFromEstate([{ number: 3, action: "fix", headSha: H }])[0].id === tasksFromEstate([{ number: 3, action: "refresh", headSha: H2 }])[0].id);
  check("tasks from hands skip owner-only and resolved hands", tasksFromHands([
    { id: "a", status: "open", whoCanUnblock: "mac lane", doing: "x" },
    { id: "b", status: "open", whoCanUnblock: "owner" },
    { id: "c", status: "resolved", whoCanUnblock: "cloud lane" },
  ]).map((t) => `${t.id}:${t.suggestedLane}`).join() === "hand:a:mac-brain");
  {
    const f = mk();
    const task = T[0];
    const repo = "fixture/repo";
    const initial = {
      v: 1,
      binding: { repository: repo, taskId: task.id, taskSha256: hash(JSON.stringify(task)), startingCommit: H, routeSha256: "c".repeat(64) },
      job: new JobState(task.id, repo, "local-llm", H).snapshot(),
      attempt: null,
    };
    const a = claim({ tasks: T, taskId: task.id, lane: "mac-brain", route: initial, forge: f });
    const owned = { lane: "mac-brain", token: a.token, taskId: task.id, forge: f };
    const initialRead = readRouteClaim({ ...owned, expectedClaimSha: a.claimSha });
    check("route history is part of the initial claim commit before the holder token is issued",
      a.ok && initialRead.ok && initialRead.claimSha === f.refs.get(refName(task.id)) && JSON.stringify(initialRead.route) === JSON.stringify(initial));
    check("route read refuses missing expected tip, wrong holder and wrong token",
      !readRouteClaim(owned).ok && !readRouteClaim({ ...owned, lane: "owner", expectedClaimSha: a.claimSha }).ok
      && !readRouteClaim({ ...owned, token: "another-token", expectedClaimSha: a.claimSha }).ok);
    const intent = {
      ...initial,
      attempt: { id: "a".repeat(32), unit: "decision", lane: "local-llm", state: "intent", disposition: null, parentTerminal: null },
    };
    const b = saveRouteClaim({ ...owned, expectedClaimSha: a.claimSha, route: intent });
    const stale = saveRouteClaim({ ...owned, expectedClaimSha: a.claimSha, route: intent });
    const reset = saveRouteClaim({ ...owned, expectedClaimSha: b.claimSha, route: initial });
    const release = move({ ...owned, state: "released" });
    check("one expected-tip intent wins; a stale write, reset and holder release cannot replay it",
      b.ok && !stale.ok && !reset.ok && !release.ok && f.refs.get(refName(task.id)) === b.claimSha);
    const job = JobState.restore(intent.job);
    job.claim(job.assignedWorkerId, job.getVersion());
    job.checkpoint({ type: "decision", details: {
      ok: true, head: H, model: "bonsai", effort: "max", plan: "Public fixture plan", changedFiles: [],
      source: { repository: repo, head: H, taskId: task.id, scope: "scripts", taskSha256: initial.binding.taskSha256 },
    } }, job.getVersion(), job.assignedWorkerId);
    const terminal = { status: 0, signal: null, spawnError: null, ownedChildrenJoined: true, resultRef: "b".repeat(64) };
    const closed = {
      ...intent, job: job.snapshot(),
      attempt: { ...intent.attempt, state: "closed", disposition: "completed", parentTerminal: terminal },
    };
    const unjoined = { ...closed, attempt: { ...closed.attempt, parentTerminal: { ...terminal, ownedChildrenJoined: false } } };
    const wrongPhase = { ...closed, job: { ...closed.job, checkpoints: [{ ...closed.job.checkpoints[0], type: "pass" }] } };
    const beforeClose = { ...owned, expectedClaimSha: b.claimSha };
    const noSubmitUnknown = { ...intent, attempt: {
      ...intent.attempt, state: "closed", disposition: "not_started", parentTerminal: { ...terminal, status: null },
    } };
    const noSubmitWrite = saveRouteClaim({ ...beforeClose, route: noSubmitUnknown });
    check("a no-submit label and joined flag cannot close an unknown original terminal",
      !noSubmitWrite.ok && f.refs.get(refName(task.id)) === b.claimSha
      && parseClaim(JSON.stringify({ ...a.claim, route: noSubmitUnknown }), task.id) === null);
    const c = saveRouteClaim({ ...beforeClose, route: unjoined });
    const d = saveRouteClaim({ ...beforeClose, route: wrongPhase });
    const privateExtra = JobState.restore(closed.job);
    privateExtra.checkpoints[0].details = { ...privateExtra.checkpoints[0].details, accountScope: "example-private-field" };
    const extra = saveRouteClaim({ ...beforeClose, route: { ...closed, job: privateExtra.snapshot() } });
    const e = saveRouteClaim({ ...beforeClose, route: closed });
    check("only the matching next checkpoint and known joined terminal close an original",
      !c.ok && !d.ok && !extra.ok && e.ok && f.refs.get(refName(task.id)) === e.claimSha);
    check("persisted later claim states require an exact completed handoff",
      parseClaim(JSON.stringify({ ...a.claim, state: "merged", route: closed }), task.id) === null);
    const fullJob = JobState.restore(closed.job);
    const proof = { command: "fixture validation", exitCode: 0, tests: 1, pass: 1, fail: 0, skipped: 0, changedFiles: ["scripts/fixture.mjs"] };
    for (const [index, lane] of ["cloud-build", "local-claude", "local-codex", "cloud-final"].entries()) {
      const phase = index + 1;
      fullJob.handoff(lane, fullJob.getVersion(), fullJob.assignedWorkerId);
      const details = { pass: phase, lane, tier: "fixture-tier", provider: "claude", model: "fixture-model", effort: "max", headIn: H, headOut: H };
      if (phase === 2) details.findings = [];
      if (phase === 3) Object.assign(details, { proof, findingsAnswered: [], openFindings: [] });
      if (phase === 4) Object.assign(details, { deliveredRef: "fixture-review", ownerGated: false, reviewFindings: [], findingsAnswered: [], openFindings: [] });
      fullJob.checkpoint({ type: phase === 4 ? "cloud-handoff" : "pass", details }, fullJob.getVersion(), lane);
      if (phase === 3) fullJob.checkpoint({
        type: "verification", details: { command: proof.command, exitCode: 0, passed: 1, tests: 1, pass: 1, fail: 0, skipped: 0 },
      }, fullJob.getVersion(), lane);
    }
    const full = { ...closed, job: fullJob.snapshot(), attempt: { ...closed.attempt, unit: "pass:4", lane: "cloud-final" } };
    const serialized = JSON.stringify({ ...a.claim, route: full });
    const changedValidation = JSON.parse(serialized);
    changedValidation.route.job.checkpoints.find((row) => row.type === "verification").details.command = "different validation";
    const movedHeads = [3, 4].map((phase) => {
      const changed = JSON.parse(serialized);
      changed.route.job.checkpoints.find((row) => row.details?.pass === phase).details.headOut = H2;
      if (phase === 3) {
        const handoff = changed.route.job.checkpoints.find((row) => row.details?.pass === 4);
        handoff.details.headIn = H2;
        handoff.details.headOut = H2;
      }
      return JSON.stringify(changed);
    });
    check("stored validation and final handoff retain the validated head and exact cited proof",
      parseClaim(serialized, task.id) !== null && parseClaim(JSON.stringify(changedValidation), task.id) === null
      && movedHeads.every((message) => parseClaim(message, task.id) === null));
    const lost = { ...initial, attempt: { ...intent.attempt, unit: "pass:1" } };
    check("rewriting the prefix after a closed original is refused",
      !saveRouteClaim({ ...owned, expectedClaimSha: e.claimSha, route: lost }).ok);
    const legacy = mk();
    const old = claim({ tasks: T, taskId: task.id, lane: "mac-brain", forge: legacy });
    const oldOwner = { ...owned, token: old.token, forge: legacy, expectedClaimSha: old.claimSha };
    check("legacy claim remains readable through its original path and cannot be backfilled",
      old.ok && !readRouteClaim(oldOwner).ok && !saveRouteClaim({ ...oldOwner, route: initial }).ok
      && !claim({ tasks: T, taskId: task.id, lane: "mac-brain", route: initial, forge: legacy }).ok);
  }
  const pass = res.filter(Boolean).length;
  console.log(`work-queue self-test: ${pass}/${res.length} passed`);
  return pass === res.length;
}

// ── CLI ───────────────────────────────────────────────────────────────────────
function arg(argv, name) { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; }
const num = (v) => (v === undefined ? null : Number(v));

export async function main(argv, { forge, readIssue = () => null, readMainline = gitMainline, load = loadTasks,
  out = console.log, err = console.error } = {}) {
  if (argv.includes("--self-test")) return await selfTest() ? 0 : 1;
  const cmd = argv[0] ?? "list";
  const lane = arg(argv, "--lane");
  if (cmd === "cloud-intake" || cmd === "gitlab-intake") {
    // Legacy --handoffs remains a no-op. Only committed mainline can supply a handoff.
    const path = arg(argv, "--snapshot");
    if (!path || path.startsWith("--")) {
      err(`work-queue: ${cmd} needs --snapshot <open-issues.json>`);
      return 2;
    }
    let snapshot;
    try { snapshot = JSON.parse(readFileSync(path, "utf8")); }
    catch { err("work-queue: could not read the issue snapshot as JSON"); return 2; }
    const projectId = arg(argv, "--project-id");
    const result = cmd === "gitlab-intake"
      ? inspectGitLabIssueIntake(snapshot, {
        id: /^[1-9][0-9]*$/.test(projectId ?? "") ? Number(projectId) : null,
        url: arg(argv, "--project-url"),
      })
      : (() => {
        const reader = readMainline();
        if (reader.tip === null) return { ...inspectCloudIssueIntake(snapshot, forge ?? null), mainlineCheck: "skipped",
          mainlineCheckReason: `${MAINLINE_REF} is missing; handoff verification was skipped` };
        return inspectCloudIssueIntake(snapshot, forge ?? null, Date.now(), handoffSource(reader));
      })();
    out(JSON.stringify(result, null, 2));
    return result.ok ? 0 : 1;
  }
  if (cmd === "move") {
    const r = move({ lane, token: arg(argv, "--token"), taskId: arg(argv, "--task"), state: arg(argv, "--state"), pr: num(arg(argv, "--pr")), headSha: arg(argv, "--head") ?? null, leaseMin: arg(argv, "--lease-min") });
    console.log(JSON.stringify(r)); return r.ok ? 0 : 3;
  }
  if (cmd === "recover") {
    const r = recover({ lane, taskId: arg(argv, "--task"), witness: arg(argv, "--witness"), now: Date.now() });
    console.log(JSON.stringify(r)); return r.ok ? 0 : 3;
  }
  if (cmd === "review") {
    const r = review({ lane, taskId: arg(argv, "--task"), pr: num(arg(argv, "--pr")), headSha: arg(argv, "--head") ?? null });
    console.log(JSON.stringify(r)); return r.ok ? 0 : 3;
  }
  const taskId = arg(argv, "--task") ?? null;
  if (cmd === "claim" && taskId?.startsWith("issue:")) {
    let issue = null, source;
    try { source = handoffSource(readMainline()); } catch { source = undefined; }
    try { issue = await readIssue(Number(taskId.slice(6))); } catch { /* unreadable issue is refused below */ }
    const r = claimCloudIssue({ taskId, lane, issue, source, forge, model: arg(argv, "--model") ?? null, leaseMin: arg(argv, "--lease-min") });
    out(JSON.stringify(r.ok ? { ok: true, task: r.task.id, token: r.token, claim: r.claim, claimSha: r.claimSha, handoff: r.handoff } : r));
    return r.ok ? 0 : 3;
  }
  const tasks = await load();
  if (cmd === "list") {
    const q = readQueue(tasks, forge ?? ghForge);
    if (q === null) { console.error("work-queue: could not read the claims"); return 1; }
    if (argv.includes("--json")) { console.log(JSON.stringify(q, null, 2)); return 0; }
    for (const t of q) console.log(`${t.held ? "held(unreadable)" : t.claim ? `${t.claim.state}@${t.claim.lane}${t.stale ? " (STALE: held; only the holder's release frees it)" : ""}` : "free"}\t${t.priority}\t${t.id}\t${t.title ?? ""}`);
    console.error(`work-queue: ${q.length} task(s), ${q.filter((t) => t.free).length} free`);
    return 0;
  }
  if (cmd === "claim") {
    const r = claim({ tasks, lane, taskId: arg(argv, "--task") ?? null, model: arg(argv, "--model") ?? null, leaseMin: arg(argv, "--lease-min"), forge: forge ?? ghForge });
    out(JSON.stringify(r.ok ? { ok: true, task: r.task.id, token: r.token, claim: r.claim, claimSha: r.claimSha } : r));
    return r.ok ? 0 : 3;
  }
  console.error("use: list | cloud-intake | gitlab-intake | claim | move | review | --self-test");
  return 2;
}

if (isMainModule(process.argv[1], import.meta.url)) main(process.argv.slice(2)).then((c) => process.exit(c));
