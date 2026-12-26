// raised-hands.mjs — a stuck agent that says nothing looks exactly like a busy one.
//
//   pnpm run hands                                   # everything stuck, grouped by who can clear it
//   pnpm run hand:raise -- --doing "…" --blocked "…" --need "…" --who owner|"mac lane"|"cloud lane" [--domain d] [--covers mail:<id>]
//   pnpm run hand:take -- <id>   ·   pnpm run hand:clear -- <id> "what unblocked it"   (scripts/raise-hand.mjs)
//   node scripts/raised-hands.mjs --check            # the gate (preflight: fatal)
//   node scripts/raised-hands.mjs --check --warn     # CI's form: stalls warn, integrity still fails
//   node scripts/raised-hands.mjs --coherence        # schema only (lane-deliver's gate)
//   node scripts/raised-hands.mjs --markdown [--github]   # the owner's issue body
//   node scripts/raised-hands.mjs --self-test
//
// WHY (owner, 2026-09-23): "All agents will never raise their hand when they get
// stuck." Measured the same day: the steward read the wrong mailbox file for a day
// and reported "0 mail" while four Mac messages waited 15-26h; five cloud→mac
// messages sat unread two days; a classifier block and a scanner false positive
// each stopped a PR and reached the owner only because a session happened to be
// talking to him. Every stall signal in the tree (lane mail, sim requests, routine
// heartbeats) was REPORTED to a console nobody is required to read, and
// docs/STATUS.md could read all-green over a stuck org
// (docs/agent/ORG_SELF_EVALUATION_2026-09-12.md found the prose BLOCKED ON line
// stale within minutes of being written).
//
// TWO HALVES.
//   1. A HAND is one record in artifacts/raised-hands/<id>.json, written by
//      scripts/raise-hand.mjs (the Mac lane's #1014 ledger, merged 2026-09-23): what
//      the raiser was doing, what blocked it, what it needs, who can unblock it —
//      DR-054's four. scripts/check-raised-hands.mjs routes each to an org-roster role,
//      the owner, a lane or a tool, or names it a capability GAP; this file groups by
//      that route. One file per hand, so two lanes raising at once never conflict.
//   2. The system raises hands FOR agents that do not: mail unread past 24h, a sim
//      request pending past 48h, an active routine's heartbeat past its declared
//      tolerance, backlog rows the objective loop cannot rank because no dedicated
//      executor exists (needsExecutor[], past 48h, one aggregated hand), an
//      objective-loop escalation only the owner can clear (escalations[] with
//      clears: owner, past 48h, one hand each), and (with --github) a PR red or
//      idle-and-green too long, or the weekly Mac-lane run red. These are AUTO
//      hands, derived on every run, never stored.
//
// THE GATE (--check) fails when an auto hand is past its HARD limit (3× its soft
// limit) and no open raised hand `covers` it — silence past the limit is the
// defect; an explicit hand saying who must act is the cure, and costs one command.
// Raised hands past their own limit are OVERDUE: reported loudly, pushed to the
// owner's issue, never fatal — a gate cannot make a person act, only make the wait
// impossible to miss. Incoherent rows are fatal.
//
// --warn (DR-054 §5, 2026-09-24; widened by the gate audit 2026-11-23). A stall is somebody
// else's clock: in CI a Mac quiet for 9h turned mainline and every PR red until the next push,
// and because local preflight ran WITHOUT --warn, every PR's Mac preflight slice 4 kept failing
// on it (runs 45088787314, 45090389817) long after CI's own step was made lenient. Under --warn
// the stalls print as `WARN (fatal on the hourly raised-hands schedule):` and do not fail; the
// register's OWN integrity (an unreadable hand, a route naming a missing agent or skill, a sim
// gate that printed nothing) still exits 1. Preflight and CI both run --warn now; the FATAL form
// (no --warn) runs in .github/workflows/raised-hands.yml's `stall-gate` job, hourly and on every
// mainline push, so the signal still turns a run red — just never an unrelated branch's. The local change from
// fatal to --warn was RATIFIED by the owner on 2026-11-23 (PR #2604), superseding DR-054 §5's "preflight stays fatal".
//
// STALLS ARE MEASURED AT ORIGIN'S TIP (DR-054, B54b). The heartbeat, mailbox, sim-request and
// objective files are read from a throwaway checkout of origin/SignalGrid_Alpha, never from the
// branch tree: a branch 239 commits behind mainline carries 14h-old heartbeat files, and a worker
// on it raised a false "mac-lane-tick silent 14.4h" hand. The output says which source it read.
// When that ref does not exist the run FAILS CLOSED (exit 1): an unknown stall state never reads
// as "no stall". CI fetches the ref before this runs.
//
// A STALE HAND IS A FAILURE. A hand that `covers` an auto-stall (mail:/sim:/heartbeat:/…) that is
// no longer measured as stuck fails --check with the exact `hand:clear` command, instead of
// merging silently and staying open until someone clears it by hand. A hand that covers no auto
// stall (an owner-only decision) is exempt, and the output says so.
//
// UNKNOWN IS NEVER FRESH. An unparseable instant ages as infinitely old, exactly as
// check-lane-messages treats an unparseable sentAt.
import { spawnSync } from "node:child_process";
import { scratchGit, scratchGitEnv, scratchGitOk, scrubProcessGitEnv } from "./lib/scratch-git.mjs";
import { cpSync, existsSync, lstatSync, readlinkSync, symlinkSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = process.env.SIGNALGRID_LANE_REPO
  ? resolve(process.env.SIGNALGRID_LANE_REPO)
  : resolve(dirname(fileURLToPath(import.meta.url)), "..");
/**
 * Copy the git-TRACKED files under `dirs` from `src` into `dst`, and nothing else. A developer
 * checkout can hold minutes of untracked material under `.claude/worktrees/` or
 * `scripts/node_modules`; copying whole directories then made the e2e `git add -A` time out
 * (the 2026-10-17 Mac `evidence` failure). Fail closed: an unlistable repo or a tracked file that
 * cannot be copied throws a message naming it, never a partial fixture.
 */
export function copyTrackedInto(src, dst, dirs) {
  const ls = spawnSync("git", ["-C", src, "ls-files", "-z", "--", ...dirs], { encoding: "utf8", env: scratchGitEnv(process.env), timeout: 60000, maxBuffer: 64 * 1024 * 1024 });
  if (ls.error || ls.status !== 0) throw new Error(`git ls-files ${dirs.join(" ")} failed in ${src}: status=${ls.status} signal=${ls.signal}${ls.error ? ` error=${ls.error.message}` : ""} stderr=${(ls.stderr || "").trim()}`);
  const files = ls.stdout.split("\0").filter(Boolean);
  if (files.length === 0) throw new Error(`git ls-files ${dirs.join(" ")} listed no tracked file in ${src}`);
  for (const f of files) {
    try {
      const st = lstatSync(join(src, f)); // a tracked path deleted from the work tree is an error, not a skipped file
      mkdirSync(dirname(join(dst, f)), { recursive: true });
      if (st.isSymbolicLink()) symlinkSync(readlinkSync(join(src, f)), join(dst, f)); // a tracked link is copied as a link
      else cpSync(join(src, f), join(dst, f));
    } catch (x) { throw new Error(`cannot copy tracked file ${f} from ${src}: ${x.message}`); }
  }
  return files.length;
}
export const LEDGER_DIR = "artifacts/raised-hands";
export const ROUTING_FILE = "docs/agent/hand-routing.json";
/** Group order on the owner's page: what only he can do first, then the brain's (DR-067: the brain decides and records
 *  owner-marked items it can physically do; see the record for what stays the owner's), then the lanes, roles, tools and gaps. */
export const GROUP_ORDER = ["owner", "brain", "cloud", "mac", "role", "tool", "gap"];
const H = 3_600_000;
/** The sim gate printed nothing: our own loader failed, not a clock — fatal even under --warn. */
export const SIM_UNREADABLE = "UNREADABLE-check-sim-requests-printed-nothing";

/** Soft limit per source: past it the hand is on the list; past HARD_MULTIPLE× it the gate fails unless covered. */
export { SOFT_LIMIT_H, AUTO_KINDS } from "./lib/raised-hand-kinds.mjs"; // leaf policy avoids a cycle with the hand schema
import { SOFT_LIMIT_H, AUTO_KINDS } from "./lib/raised-hand-kinds.mjs";
import { isMainModule } from "./lib/is-main.mjs";
import { collectCompanyOperations, selfTestCompanyOperations } from "./lib/company-operations.mjs";
export const HARD_MULTIPLE = 3;
/** Every auto-hand kind, plus the two routes every explicit hand falls into. Each needs a responder. */
export const REQUIRED_ROUTES = Object.freeze([...AUTO_KINDS, "owner", "capability-gap"]);
/** A lane hand nobody has taken (`hand:take`) for this long is reported as unanswered. */
export const UNTAKEN_LIMIT_H = 2;
/** How long a RAISED hand may stay open before it is OVERDUE on the owner's issue. */
export const RAISED_LIMIT_H = { owner: 48, brain: 24, cloud: 24, mac: 48, role: 48, tool: 48, gap: 24 };
const MAC_TICK = "mac-lane-tick";
const MAC_HEARTBEAT_PATH = "artifacts/agent-heartbeats/mac-lane-tick.json";

const age = (iso, nowMs) => {
  const t = Date.parse(String(iso ?? ""));
  return Number.isFinite(t) ? Math.max(0, (nowMs - t) / H) : Infinity; // unknown is never fresh
};
const heartbeatTime = (raw) => {
  try { return JSON.parse(raw).firedAt; } catch { return undefined; }
};
export const fmtAge = (h) => (!Number.isFinite(h) ? "unknown age" : h < 1 ? `${Math.round(h * 60)}m` : h < 48 ? `${h.toFixed(1)}h` : `${(h / 24).toFixed(1)}d`);

// ── the explicit ledger (artifacts/raised-hands/*.json) ──────────────────────
export function loadLedger(root = repo) {
  const dir = join(root, LEDGER_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => {
    try { return { ...JSON.parse(readFileSync(join(dir, f), "utf8")), __file: f }; }
    catch (e) { return { __file: f, __unreadable: e instanceof Error ? e.message : String(e) }; } // never dropped
  });
}

/** Coherence problems — every one fatal. Pure, for the self-test. */
export function auditHands(records) {
  const problems = [];
  const seen = new Set();
  for (const h of records) {
    const id = h.id ?? h.__file;
    if (h.__unreadable) { problems.push(`raised hand ${h.__file}: does not parse (${h.__unreadable}) — an unreadable blocker is a lost one`); continue; }
    if (!h.id || `${h.id}.json` !== h.__file) problems.push(`raised hand ${h.__file}: id "${h.id}" does not match its filename`);
    if (seen.has(h.id)) problems.push(`raised hand ${id}: duplicate id`);
    seen.add(h.id);
    for (const [f, why] of [["doing", "what the raiser was doing"], ["blockedBy", "what blocked it"], ["need", "what unblocks it"]]) if (!String(h[f] ?? "").trim()) problems.push(`raised hand ${id}: no ${f} — DR-054 needs ${why}`);
    if (!Number.isFinite(Date.parse(String(h.raisedAt ?? "")))) problems.push(`raised hand ${id}: raisedAt is not an ISO instant`);
    if (h.covers !== undefined && !(Array.isArray(h.covers) && h.covers.every((c) => typeof c === "string" && /^[a-z-]+:.+/.test(c)))) problems.push(`raised hand ${id}: covers must be a list of auto-hand ids like "mail:<message-id>"`);
    if (h.takenBy !== undefined && (!String(h.takenBy).trim() || !Number.isFinite(Date.parse(String(h.takenAt ?? ""))))) problems.push(`raised hand ${id}: takenBy needs a name and an ISO takenAt`);
    if (h.status === "resolved") {
      if (!String(h.resolution ?? "").trim()) problems.push(`raised hand ${id}: resolved with no resolution — "done" without what was done is not evidence`);
      if (!Number.isFinite(Date.parse(String(h.resolvedAt ?? "")))) problems.push(`raised hand ${id}: resolved with no ISO resolvedAt`);
    } else if (h.status !== "open") problems.push(`raised hand ${id}: status "${h.status}" is not open or resolved`);
  }
  return problems;
}

/**
 * DR-067: how a hand or auto hand reads its optional `physical` field. "yes" = true, and `physical` means exactly
 * DR-067's "what stays with the owner": "typing a command that custody binds to his own Terminal, minting or pasting a
 * credential, anything needing his admin password or hardware, paying or naming a paid provider and budget, granting a
 * real-world resource (a lab, a host, a pilot), publishing under his name outside the repository, and anything a safety
 * check refuses." "no" = absent or false. "malformed" = present but not a boolean
 * (a string, a number, null). The fail-safe for "malformed" is to show the item in BOTH the brain's group and the
 * owner's, flagged: reading it as physical would hide a decision from the brain, reading it as not physical
 * would hide a real physical item from the owner, and showing it twice can lose neither.
 */
export function physicalState(h) {
  if (h?.physical === undefined || h?.physical === false) return "no";
  return h.physical === true ? "yes" : "malformed";
}

/** Which group an auto hand sits in: a `clears: owner` one is the brain's unless it is physical. */
export function autoGroup(a) {
  if (a.clears !== "owner") return { group: a.clears, alsoOwner: false };
  const p = physicalState(a);
  return { group: p === "yes" ? "owner" : "brain", alsoOwner: p === "malformed" };
}

/** Which group a hand sits in, from check-raised-hands.mjs's route. */
export function groupOf(h, route) {
  if (route.kind === "human") {
    const p = physicalState(h);
    return p === "yes" ? { group: "owner", label: "owner", alsoOwner: false } : { group: "brain", label: "brain", alsoOwner: p === "malformed" };
  }
  if (route.kind === "lane") {
    const who = String(h.whoCanUnblock ?? "").trim().toLowerCase();
    const origin = String(h.origin ?? "").toLowerCase();
    const l = /^(?:the )?(mac|cloud) lane\b/.exec(who)?.[1] ?? (origin.includes("mac") ? "cloud" : "mac"); // "the other lane"
    return { group: l, label: l };
  }
  if (route.kind === "tool") return { group: "tool", label: route.owner };
  if (route.kind === "role") return { group: "role", label: route.owner };
  return { group: "gap", label: "GAP — no agent or skill owns this" };
}

// ── routing: every stall kind has somebody who answers it ────────────────────
/** Pure: `exists(kind, name)` says whether an agent or skill of that name is in the tree. */
export function auditRouting(routing, exists) {
  const problems = [];
  const routes = routing?.routes ?? {};
  for (const k of REQUIRED_ROUTES) if (!routes[k]) problems.push(`hand-routing: no route for "${k}" — a stall of that kind would be detected and answered by nobody`);
  for (const [k, r] of Object.entries(routes)) {
    const who = [r.responder, ...(r.alternates ?? [])];
    if (!r.responder) problems.push(`hand-routing: route "${k}" names no responder`);
    for (const w of who) {
      if (w?.agent && !exists("agent", w.agent)) problems.push(`hand-routing: route "${k}" names agent "${w.agent}", which is not in .claude/agents`);
      if (w && !w.agent && !w.lane && !w.owner) problems.push(`hand-routing: route "${k}" has a responder that is not an agent, a lane or the owner`);
    }
    for (const sk of r.skills ?? []) if (!exists("skill", sk)) problems.push(`hand-routing: route "${k}" names skill "${sk}", which is not in .claude/skills`);
    if (!String(r.action ?? "").trim()) problems.push(`hand-routing: route "${k}" has no action — a responder with no instruction is a name, not an answer`);
  }
  return problems;
}

// ── the auto hands: stalls nobody raised ─────────────────────────────────────
/** Pure: every input injected, so the self-test drives this exact path. */
/** A routine's declared staleHold (docs/agent/scheduled-routines.json; check-scheduled-routines.mjs
 *  holds it to the same shape): a stall past its hard limit is reported as HELD, not fatal, until
 *  `expires` (YYYY-MM-DD, UTC end of day). Malformed, issue-less or expired reads as no hold. */
export function heldUntil(hold, nowMs) {
  if (!hold || typeof hold.reason !== "string" || !hold.reason || typeof hold.issue !== "string" || !hold.issue) return null;
  if (typeof hold.expires !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(hold.expires)) return null;
  const end = Date.parse(`${hold.expires}T23:59:59Z`);
  return Number.isFinite(end) && nowMs <= end ? `until ${hold.expires} (${hold.issue})` : null;
}

export function autoHands({ messages = [], acks = [], simPending = [], routines = [], heartbeats = {}, prs = [], objective = null, macLane = null }, nowMs = Date.now()) {
  const out = [];
  const acked = new Set(acks.map((a) => a.messageId));
  const withdrawn = new Set(messages.flatMap((m) => (m.supersedes === undefined || m.supersedes === null ? [] : [].concat(m.supersedes).map(String))));
  for (const m of messages) {
    if (acked.has(m.id) || withdrawn.has(m.id)) continue;
    const h = age(m.sentAt ?? m.__addedAt, nowMs);
    if (h > SOFT_LIMIT_H.mail) out.push({ id: `mail:${m.id}`, clears: m.to, ageH: h, softH: SOFT_LIMIT_H.mail, what: `${m.from}→${m.to} mail unread: "${m.subject}"`, needs: `the ${m.to} lane reads and acks it (pnpm run lane:inbox)` });
  }
  for (const p of simPending) {
    const h = Number.isFinite(p.ageDays) ? p.ageDays * 24 : Infinity;
    if (h > SOFT_LIMIT_H.sim) out.push({ id: `sim:${p.id}`, clears: "mac", ageH: h, softH: SOFT_LIMIT_H.sim, what: `sim request not run: ${p.id}`, needs: "the Mac runs it (pnpm run sim:run-requests)" });
  }
  for (const r of routines) {
    if (r.status !== "active" || !r.heartbeatPath || !(r.cadenceToleranceHours > 0)) continue;
    const raw = heartbeats[r.heartbeatPath];
    const h = age(heartbeatTime(raw), nowMs);
    const held = heldUntil(r.staleHold, nowMs);
    if (h > r.cadenceToleranceHours) out.push({ ...(held ? { held } : {}), id: `heartbeat:${r.id}`, clears: r.id.startsWith(MAC_TICK) || r.trigger?.startsWith?.("launchd:") ? "mac" : "cloud", ageH: h, softH: r.cadenceToleranceHours,
      what: r.id === MAC_TICK ? `protected Mac tick heartbeat overdue (${fmtAge(h)}, tolerance ${r.cadenceToleranceHours}h)` : `routine ${r.id} silent ${fmtAge(h)} (tolerance ${r.cadenceToleranceHours}h)`,
      needs: r.id === MAC_TICK ? "verify the Mac scheduler and the heartbeat’s protected delivery" : raw === undefined ? "its first heartbeat" : "the routine fires again, or its lane says why it cannot" });
  }
  for (const pr of prs) {
    const h = age(pr.updatedAt, nowMs);
    if (pr.state === "nocheck" && h > SOFT_LIMIT_H["pr-red"]) out.push({ id: `pr-red:${pr.number}`, clears: pr.lane, ageH: h, softH: SOFT_LIMIT_H["pr-red"], what: `PR #${pr.number} has NO gating check result, untouched ${fmtAge(h)}: ${pr.title}`, needs: "find why CI never reported (conflict, workflow skipped, renamed job) and get it to run", where: pr.url });
    else if (pr.state === "red" && h > SOFT_LIMIT_H["pr-red"]) out.push({ id: `pr-red:${pr.number}`, clears: pr.lane, ageH: h, softH: SOFT_LIMIT_H["pr-red"], what: `PR #${pr.number} red, untouched ${fmtAge(h)}: ${pr.title}`, needs: "a fix pushed, or the blocker stated on the PR", where: pr.url });
    else if (pr.state === "conflict" && h > SOFT_LIMIT_H["pr-red"]) out.push({ id: `pr-red:${pr.number}`, clears: pr.lane, ageH: h, softH: SOFT_LIMIT_H["pr-red"], what: `PR #${pr.number} conflicted, untouched ${fmtAge(h)}: ${pr.title}`, needs: "merge the base in and regenerate", where: pr.url });
    else if (pr.state === "green" && h > SOFT_LIMIT_H["pr-idle"]) out.push({ id: `pr-idle:${pr.number}`, clears: "cloud", ageH: h, softH: SOFT_LIMIT_H["pr-idle"], what: `PR #${pr.number} green and idle ${fmtAge(h)}: ${pr.title}`, needs: pr.lane === "mac" ? "decide land or close and record why (DR-067); DR-037's other conditions still apply, and a Mac-lane PR is landed when the Mac asks in mail or the brain's decision is recorded on it" : "land it under DR-037 or close it, and record which and why (DR-067)", where: pr.url });
  }
  // THE EXECUTOR GAP (DR-056 → DR-054). The objective loop ranks the backlog by role, and a
  // row whose every role resolves to "lane" (nothing dedicated) or dangles goes to
  // needsExecutor[] — work the brain has named and nobody is built to do. Those rows sat in
  // docs/agent/objective-state.json with no hand raised. ONE aggregated hand, aged from the
  // loop's own derivedAt (rewritten only when the decision changes, so it holds while the rows
  // persist), routed to the blocker-dispatcher. Only a WITNESSED state counts (readVerdict:
  // the tick heartbeat is fresh and names this verdict) — an unwitnessed state's rows are not
  // known to be current, and a silent tick is already the heartbeat hand above.
  if (objective?.witnessed && Array.isArray(objective.needsExecutor) && objective.needsExecutor.length > 0) {
    const h = age(objective.derivedAt, nowMs);
    const rows = objective.needsExecutor.map((n) => n.rowId).join(", ");
    if (h > SOFT_LIMIT_H["executor-gap"]) out.push({ id: "executor-gap:objective-state", clears: "cloud", ageH: h, softH: SOFT_LIMIT_H["executor-gap"], what: `${objective.needsExecutor.length} backlog row(s) the objective loop cannot rank — every named role resolves to "lane" or dangles: rows ${rows}`, needs: "a dedicated executor (agent or skill) for the role, or the row re-owned by a role that has one — the blocker-dispatcher decides which (docs/agent/hand-routing.json executor-gap)" });
  }
  // OWNER-SCOPED ESCALATIONS. objective-loop mails each NEW escalation once to the other lane (the
  // cloud, from the Mac tick), whoever clears it: an owner ask therefore never reaches the owner,
  // and one already in the committed state when delivery began was never mailed at all — it sat in
  // objective-state.json. One hand per escalation, aged from its own `since` (the loop carries it
  // across ticks), witnessed states only, as above.
  if (objective?.witnessed) {
    for (const e of objective.escalations ?? []) {
      if (e?.clears !== "owner") continue;
      const h = age(e.since, nowMs);
      if (h > SOFT_LIMIT_H["objective-owner"]) out.push({ id: `objective-owner:${e.id}`, clears: "owner", ageH: h, softH: SOFT_LIMIT_H["objective-owner"], what: e.asks, needs: "DR-067: the brain decides and records owner-marked items it can physically do; see the record for what stays the owner's. The loop re-derives", ...(e.physical === undefined ? {} : { physical: e.physical }) });
    }
  }
  // THE WEEKLY MAC-LANE RUN (.github/workflows/mac-lane.yml, --github only). A red run of the full
  // suite on macOS raised nothing: it was one red row in the Actions tab. Only a run that FAILED
  // counts — success is green, and cancelled is concurrency replacing a same-SHA duplicate. The
  // hand is per run id, so it clears itself when the next run completes.
  if (macLane && MAC_RED_CONCLUSIONS.includes(macLane.conclusion)) {
    const h = age(macLane.updatedAt, nowMs);
    if (h > SOFT_LIMIT_H["mac-lane-red"]) out.push({ id: `mac-lane-red:${macLane.id}`, clears: "mac", ageH: h, softH: SOFT_LIMIT_H["mac-lane-red"], what: `the weekly Mac-lane run ${macLane.id} ended ${macLane.conclusion}, ${fmtAge(h)} ago`, needs: "the Mac lane reads the run, reproduces it with ./validate-sim-macos.sh, and fixes it or states the blocker", where: macLane.url });
  }
  return out;
}

/** The whole picture: open raised hands (with OVERDUE) + auto hands (with covered/uncovered). */
/**
 * Pure: the heartbeat stalls THIS BRANCH ends. A branch that both (a) resolves a hand covering
 * `heartbeat:<id>` and (b) carries that routine's heartbeat within its tolerance is delivering the
 * evidence the stall is over, so that one stall is not measured from the tip's older copy.
 *
 * Without this, the PR that lands a fresh heartbeat and clears its hand can never pass beforehand:
 * the hand must stay open while the tip is stale (or "NO hand raised" fails), yet must be resolved
 * once the heartbeat lands (or "the hand is stale" fails). Found 2026-11-22 on #2545, where the tip's
 * tick heartbeat passed 9 h at 17:37:24Z and the branch carrying the 16:02:30Z heartbeat turned red.
 *
 * Narrow by construction: only `heartbeat:` stalls; only with a covering hand the branch RESOLVES and
 * the tip still carries OPEN;
 * only when the branch's own heartbeat is readable and inside tolerance. An unreadable, missing or
 * stale branch heartbeat ends nothing, and a branch that clears no hand changes nothing.
 */
export function stallsEndedByBranch(branchRecords, routines, branchHeartbeats, nowMs = Date.now(), tipRecords = []) {
  // Only a hand THIS branch resolves: one the tip still carries open. A hand resolved long ago on
  // mainline is history, not this branch's claim, and never credits a heartbeat.
  const tipOpen = new Set(tipRecords.filter((h) => !h.__unreadable && h.status !== "resolved").map((h) => h.id));
  const resolvedCovers = new Set(branchRecords.filter((h) => !h.__unreadable && h.status === "resolved" && tipOpen.has(h.id)).flatMap((h) => (Array.isArray(h.covers) ? h.covers : [])));
  const ended = new Set();
  for (const r of routines) {
    const id = `heartbeat:${r.id}`;
    if (!resolvedCovers.has(id) || !r.heartbeatPath || !(r.cadenceToleranceHours > 0)) continue;
    const raw = branchHeartbeats[r.heartbeatPath];
    let firedAt;
    try { firedAt = raw === undefined ? undefined : JSON.parse(raw).firedAt; } catch { firedAt = undefined; }
    const h = age(firedAt, nowMs);
    if (Number.isFinite(h) && h <= r.cadenceToleranceHours) ended.add(id);
  }
  return ended;
}

export function evaluate(records, autos, nowMs = Date.now(), route = () => ({ kind: "gap" }), measured = AUTO_KINDS) {
  const open = records.filter((h) => !h.__unreadable && h.status !== "resolved").map((h) => {
    const ageH = age(h.raisedAt, nowMs);
    const { group, label, alsoOwner } = groupOf(h, route(h));
    return { ...h, ageH, group, label, alsoOwner: alsoOwner === true, overdue: ageH > (RAISED_LIMIT_H[group] ?? 24) };
  });
  const covered = new Set(open.flatMap((h) => h.covers ?? []));
  const auto = autos.map((a) => ({ ...a, covered: covered.has(a.id), hard: a.ageH > a.softH * HARD_MULTIPLE }));
  const fatal = auto.filter((a) => a.hard && !a.covered && !a.held).map((a) => `${a.id}: ${a.what} — ${fmtAge(a.ageH)}, past the ${a.softH * HARD_MULTIPLE}h limit and NO hand raised. Act, or: pnpm run hand:raise -- --who ${a.clears === "owner" ? "owner" : `"${a.clears} lane"`} --covers ${a.id} --doing "…" --blocked "…" --need "…"`);
  const staleCovers = [...covered].filter((c) => !autos.some((a) => a.id === c)).map((c) => `a hand covers ${c}, which is no longer stuck — clear that hand`);
  const stale = staleHands(open, autos, measured);
  // THE MONITOR ON HAND-RAISING ITSELF (owner, 2026-09-23: "build something that
  // monitors the raise your hand function"). Two numbers: how much stuck work the
  // system had to find because no agent said so, and how many lane hands nobody
  // has picked up. Both are on the owner's page, every hour.
  const health = {
    systemFound: auto.filter((a) => !a.covered).length,
    agentRaised: open.length,
    untaken: open.filter((h) => h.group !== "owner" && !h.takenBy && h.ageH > UNTAKEN_LIMIT_H).map((h) => h.id),
  };
  return { open, auto, fatal, staleCovers, stale, health };
}

/** Pure: the parked-row stalls a witnessed objective state could not read. A row whose owner or lab marker aged
 *  out moves from `awaiting` to `unmeasured` and stops raising its escalation, though nobody unblocked it. A row
 *  unmeasured for its STAMP carries no marker any more: it is not parked, so its hand is judged as usual. */
export function unreadRowStalls(objective) {
  if (!objective?.witnessed || !Array.isArray(objective.unmeasured)) return new Set();
  return new Set(objective.unmeasured.filter((u) => typeof u?.rowId === "string" && /^(?:owner|lab) marker /.test(u.reason ?? "")).map((u) => `objective-owner:awaiting-owner-row-${u.rowId}`));
}

/** Pure: what the detectors need of the objective state file. */
export const objectiveInput = (state, witnessed) => ({ needsExecutor: state.needsExecutor ?? [], escalations: state.escalations ?? [], unmeasured: state.unmeasured ?? [], derivedAt: state.derivedAt, witnessed });

/** Pure: the stale-hand verdict of --check, for the hands this branch carries and for those only mainline carries. */
export function splitStale(view, { branchIds, measured, tolerance, objective }) {
  const of = (keep) => staleHands(view.open.filter(keep), view.auto, measured, tolerance, unreadRowStalls(objective));
  return { stale: of((h) => branchIds.has(h.id)), staleTip: of((h) => !branchIds.has(h.id)) };
}

/** Pure: split the open hands by what their `covers` point at. A cover whose auto-stall kind was
 *  MEASURED this run and is no longer stuck makes the hand stale (fatal); a kind this run could not
 *  measure (PR checks without --github, an unwitnessed objective state) is reported, never failed;
 *  a hand covering nothing auto is an owner-only decision and exempt. `unreadIds` are single stalls this
 *  run could not read although their kind was measured (unreadRowStalls): reported as well, never cleared. */
export function staleHands(open, autos, measured = AUTO_KINDS, toleranceH = () => null, unreadIds = new Set()) {
  const fatal = [], unknown = [], unmeasured = [], exempt = [];
  for (const h of open) {
    const covers = Array.isArray(h.covers) ? h.covers.filter((c) => typeof c === "string") : [];
    if (covers.length === 0) { exempt.push(h.id); continue; } // check-raised-hands.mjs owns a malformed `covers`
    for (const c of covers) {
      const kind = c.split(":")[0];
      // An unrecognised kind (a typo, or a kind with no detector) is NOT an owner decision: it would
      // switch the stale check off for that hand. Unknown fails.
      if (!AUTO_KINDS.includes(kind)) { unknown.push(`hand ${h.id} covers "${c}", whose kind "${kind}" is not an auto-stall kind (${AUTO_KINDS.join(", ")}) — fix the --covers id, or drop it if this hand covers no measured stall`); continue; }
      if (autos.some((a) => a.id === c)) continue;
      if (!measured.includes(kind)) { unmeasured.push(`${h.id} covers ${c} (kind not measured on this run)`); continue; }
      if (unreadIds.has(c)) { unmeasured.push(`${h.id} covers ${c} (the plan row's owner or lab marker is too old to read; re-measure the row)`); continue; }
      // A hand younger than its stall's soft limit cannot be judged stale: the stall only enters the
      // auto list past that limit, so an early hand on a real stall would otherwise fail the moment
      // it is raised. A heartbeat's limit is its routine's own cadenceToleranceHours (toleranceH).
      if (Number.isFinite(h.ageH) && h.ageH <= (SOFT_LIMIT_H[kind] ?? toleranceH(c) ?? 0)) continue;
      fatal.push(`hand ${h.id} covers ${c}, whose stall is no longer measured — the hand is stale. Clear it: pnpm run hand:clear -- ${h.id} "<what unblocked it>"`);
    }
  }
  return { fatal, unknown, unmeasured, exempt };
}

// ── the tip: stalls are measured from origin/SignalGrid_Alpha, not the branch tree ──────────
export const TIP_REF = "origin/SignalGrid_Alpha";
export class TipMissing extends Error {}
const git = (cwd, args) => spawnSync("git", args, { cwd, encoding: "utf8" });
/** A throwaway detached checkout of the tip. Throws TipMissing (fail closed) when the ref is absent. */
export function openTip(cwd = repo, ref = TIP_REF) {
  const sha = git(cwd, ["rev-parse", "--verify", "-q", `${ref}^{commit}`]);
  if (sha.status !== 0) throw new TipMissing(`${ref} does not exist in this checkout — stalls cannot be measured, and an unknown stall state never reads as "no stall". Fetch it: git fetch origin SignalGrid_Alpha`);
  const root = mkdtempSync(join(realpathSync(tmpdir()), "raised-hands-tip-"));
  const wt = git(cwd, ["worktree", "add", "--detach", "--force", root, ref]);
  if (wt.status !== 0) { rmSync(root, { recursive: true, force: true }); throw new TipMissing(`could not check out ${ref}: ${wt.stderr.trim()}`); }
  const date = git(cwd, ["log", "-1", "--format=%cI", ref]).stdout.trim();
  // No `git worktree prune`: this runs from read-only commands (`pnpm run hands`, the session-start hook),
  // and prune drops the registration of any OTHER worktree whose directory is momentarily absent (L22).
  return { root, sha: sha.stdout.trim(), ref, date, close() { git(cwd, ["worktree", "remove", "--force", root]); rmSync(root, { recursive: true, force: true }); } };
}

/** Pure: the --check verdict. `problems` are integrity (always fatal); `stalls` are
 *  view.fatal — other people's clocks, fatal unless `warn`. */
export function checkOutcome(problems, stalls, { warn = false } = {}) {
  const own = stalls.filter((f) => f.startsWith(`sim:${SIM_UNREADABLE}:`));
  const fatal = [...problems, ...own, ...(warn ? [] : stalls.filter((f) => !own.includes(f)))];
  const warned = warn ? stalls.filter((f) => !own.includes(f)) : [];
  return { code: fatal.length > 0 ? 1 : 0, fatal, warned };
}

// ── rendering ────────────────────────────────────────────────────────────────
const WHO = { owner: "Needs you (Dan)", brain: "Owned by the brain (was: needs the owner) — decide and record", cloud: "Needs the cloud lane", mac: "Needs the Mac lane", role: "Routed to a role", tool: "Needs a tool", gap: "Capability GAP — the blocker-dispatcher must route or create" };
export function render({ open, auto }, { markdown = false, prsChecked = false, macChecked = prsChecked, pendingMacHeartbeat = null } = {}) {
  const rows = [
    ...open.map((h) => ({ group: h.group, alsoOwner: h.alsoOwner === true, ageH: h.ageH, text: `${h.overdue ? "OVERDUE " : ""}${h.group === "role" || h.group === "tool" ? `[${h.label}] ` : ""}${h.doing} — blocked by: ${h.blockedBy} — needs: ${h.need}${h.where ? ` — ${h.where}` : ""} (raised by ${h.origin ?? "?"}${h.takenBy ? `; taken by ${h.takenBy}` : ""}; \`${h.id}\`)` })),
    ...auto.filter((a) => !a.covered).map((a) => ({ group: autoGroup(a).group, alsoOwner: autoGroup(a).alsoOwner, ageH: a.ageH, text: `${a.hard ? "PAST LIMIT " : ""}${a.held ? `HELD ${a.held} ` : ""}${a.what} — needs: ${a.needs}${a.where ? ` — ${a.where}` : ""} (auto; nobody raised a hand; \`${a.id}\`)` })),
  ];
  // A malformed `physical` shows the row in the owner's group as well (flagged), so neither reader loses it.
  const MAL = "MALFORMED `physical` (must be true or false) — shown to both the brain and the owner: ";
  for (const r of [...rows]) if (r.alsoOwner) { r.text = `${MAL}${r.text}`; rows.push({ ...r, group: "owner", alsoOwner: false, dup: true }); }
  const lines = [];
  const total = rows.filter((r) => !r.dup).length;
  lines.push(markdown ? `# Raised hands — ${total} open` : `Raised hands — ${total} open${prsChecked ? "" : " (PRs and the weekly Mac-lane run NOT CHECKED here — the hourly issue job checks them)"}`);
  if (markdown) lines.push("", `Oldest first. Anything marked OVERDUE or PAST LIMIT has waited too long.${prsChecked ? "" : " PRs and the weekly Mac-lane run were NOT checked on this run."}`);
  if (prsChecked && !macChecked) lines.push("", "No decisive full-suite Mac run was available. The full-suite status is unknown.");
  if (pendingMacHeartbeat) lines.push("", `Pending heartbeat PR #${pendingMacHeartbeat.number} reports a Mac tick at ${pendingMacHeartbeat.firedAt}. Protected delivery and scheduled execution still need verification.`);
  for (const who of GROUP_ORDER) {
    const mine = rows.filter((r) => r.group === who).sort((a, b) => b.ageH - a.ageH);
    if (mine.length === 0) continue;
    lines.push("", markdown ? `## ${WHO[who]} — ${mine.length}` : `  ${WHO[who]} — ${mine.length}`);
    for (const r of mine) lines.push(markdown ? `- **${fmtAge(r.ageH)}** ${r.text}` : `    · [${fmtAge(r.ageH)}] ${r.text}`);
  }
  if (total === 0) lines.push("", markdown ? "Nobody is stuck." : "  nobody is stuck");
  const hh = arguments[0].health;
  if (hh) {
    const note = `Hand-raising health: ${hh.agentRaised} raised by an agent, ${hh.systemFound} found by the system with no hand raised${hh.untaken.length ? `, ${hh.untaken.length} lane hand(s) nobody has taken for ${UNTAKEN_LIMIT_H}h+ (${hh.untaken.join(", ")})` : ""}.`;
    lines.push("", markdown ? `_${note}_` : `  ${note}`);
  }
  return lines.join("\n");
}

// ── loaders (the real tree) ──────────────────────────────────────────────────
async function loadInputs({ github = false, root = repo } = {}) {
  process.env.SIGNALGRID_LANE_REPO = root; // lane-message.mjs reads the mailbox from here, at import
  const { loadMessages, loadAcks } = await import(pathToFileURL(join(repo, "scripts/lane-message.mjs")).href);
  const { load: loadRoutines } = await import(pathToFileURL(join(repo, "scripts/check-scheduled-routines.mjs")).href);
  const { registry, heartbeats } = loadRoutines(root);
  // Sim pending is read from the gate's own output so "pending" means exactly what
  // the sim-request gate says it means — one definition, not two.
  const sim = spawnSync("node", [join(root, "scripts/check-sim-requests.mjs")], { cwd: root, encoding: "utf8" });
  const simPending = [];
  // A sim gate that printed nothing is not a sim loop with nothing pending: say so,
  // aged as unknown (never fresh), so the stuck list cannot go quiet by crashing.
  if (!/Simulation request loop —/.test(sim.stdout ?? "")) simPending.push({ id: SIM_UNREADABLE, ageDays: NaN });
  for (const line of (sim.stdout ?? "").split("\n")) {
    const m = /^\s+· (\S+) → (.*)$/.exec(line);
    if (!m || !/still queued|NOT run/.test(m[2])) continue;
    const d = /(\d+) day\(s\) old/.exec(m[2]);
    simPending.push({ id: m[1], ageDays: d ? Number(d[1]) : NaN });
  }
  const api = github ? githubApi() : null; // --check without --github never needs a token
  const prs = github ? await loadPrs(api) : [];
  const macLane = github ? await loadMacLane(api) : null;
  const canonicalMacHeartbeat = heartbeatTime(heartbeats[MAC_HEARTBEAT_PATH]);
  const macRoutine = registry.routines?.find((r) => r.id === MAC_TICK && r.status === "active" && r.heartbeatPath === MAC_HEARTBEAT_PATH);
  const observedAt = Date.now();
  const pendingMacHeartbeat = github && macRoutine?.cadenceToleranceHours > 0 && age(canonicalMacHeartbeat, observedAt) > macRoutine.cadenceToleranceHours
    ? await readPendingMacHeartbeat(api, prs, canonicalMacHeartbeat, macRoutine.cadenceToleranceHours, observedAt) : null;
  // The objective state, witnessed by the tick heartbeat (DR-056 reader rule). Absent or
  // malformed is NOT a stall here — `objective-loop.mjs --check` (preflight + CI) owns that.
  let objective = null;
  try {
    const state = JSON.parse(readFileSync(join(root, "docs/agent/objective-state.json"), "utf8"));
    const { readVerdict } = await import(pathToFileURL(join(repo, "scripts/objective-loop.mjs")).href);
    const hbRaw = heartbeats[MAC_HEARTBEAT_PATH];
    let heartbeat = null;
    try { heartbeat = hbRaw === undefined ? null : JSON.parse(hbRaw); } catch { heartbeat = null; }
    objective = objectiveInput(state, readVerdict(state, { heartbeat, nowIso: new Date().toISOString() }).verdict !== "unknown");
  } catch { objective = null; }
  return { messages: loadMessages(), acks: loadAcks(), simPending, routines: registry.routines ?? [], heartbeats, prs, objective, macLane, pendingMacHeartbeat };
}

const GATING_CHECK = "Typecheck, build, and proof scaffold";
function githubApi() {
  const token = process.env.GITHUB_TOKEN;
  const slug = process.env.GITHUB_REPOSITORY;
  if (!token || !slug) throw new Error("--github needs GITHUB_TOKEN and GITHUB_REPOSITORY — refusing to report PRs as checked when they were not");
  return async (path, { signal } = {}) => {
    const r = await fetch(`https://api.github.com/repos/${slug}${path}`, { signal, headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" } });
    if (!r.ok) throw new Error(`GitHub ${path}: HTTP ${r.status}`);
    return r.json();
  };
}

const MAC_FULL_RUN_TITLE = "Mac evidence: full suite";
const MAC_RED_CONCLUSIONS = ["failure", "timed_out", "startup_failure"];

/** An older scheduled run is full by construction. A legacy manual dispatch has no scope
 *  marker and cannot clear an earlier full-suite failure. */
export const latestDecisiveRun = (runs) => {
  const r = (runs ?? []).find((run) => run &&
    (run.event === "schedule" || (run.event === "workflow_dispatch" && run.display_title === MAC_FULL_RUN_TITLE)) &&
    (run.conclusion === "success" || MAC_RED_CONCLUSIONS.includes(run.conclusion)));
  return r ? { id: r.id, conclusion: r.conclusion, url: r.html_url, updatedAt: r.updated_at } : null;
};

/** Skip simulator-only and inconclusive runs even if they fill a complete API page. */
async function loadMacLane(api) {
  const perPage = 100;
  for (let page = 1; ; page += 1) {
    const { workflow_runs: runs } = await api(`/actions/workflows/mac-lane.yml/runs?branch=SignalGrid_Alpha&status=completed&per_page=${perPage}&page=${page}`);
    if (!Array.isArray(runs)) throw new Error("GitHub did not return the Mac-lane run list");
    const result = latestDecisiveRun(runs);
    if (result || runs.length < perPage) return result;
  }
}

async function loadPrs(api) {
  const mailbox = JSON.parse(readFileSync(join(repo, "docs/agent/lane-mailbox.json"), "utf8")).pr;
  const list = [];
  for (let page = 1; ; page += 1) {
    const batch = await api(`/pulls?state=open&per_page=100&page=${page}`);
    list.push(...batch);
    if (batch.length < 100) break;
  }
  const prs = [];
  for (const p of list) {
    if (p.number === mailbox || p.draft) continue; // the mailbox PR is open by design; a draft is not asking for anything yet
    const full = await api(`/pulls/${p.number}`);
    const runs = await api(`/commits/${p.head.sha}/check-runs?check_name=${encodeURIComponent(GATING_CHECK)}`);
    const run = runs.check_runs?.[0];
    // NO gating check-run at all is not "still running": it is either a PR CI never
    // reached, or GATING_CHECK no longer matches the job name — both read as red,
    // never as a quiet pending (below, a rename that blanks EVERY PR throws).
    const state = full.mergeable_state === "dirty" ? "conflict" : !run ? "nocheck" : run.conclusion === "failure" ? "red" : run.conclusion === "success" ? "green" : "pending";
    const ref = p.head?.ref ?? "";
    const lane = ref.startsWith("mac/") || ref.startsWith("lane/mac-mail-") ? "mac" : "cloud"; // claude/*, lane/cloud-*, dependabot/* are the cloud lane's to drive
    prs.push({ number: p.number, title: p.title, url: p.html_url, updatedAt: p.updated_at, state, lane, macHeartbeatHead: macHeartbeatHead(full) });
  }
  if (prs.length >= 3 && prs.every((p) => p.state === "nocheck")) {
    throw new Error(`no open PR carries a "${GATING_CHECK}" check-run — the job was renamed or CI is not running; fix GATING_CHECK in scripts/raised-hands.mjs rather than report every PR as quiet`);
  }
  return prs;
}

function macHeartbeatHead(pr) {
  const { base, head } = pr;
  if (pr.state !== "open" || pr.draft || pr.title !== `Lane mail (mac): heartbeat ${MAC_TICK}` || pr.changed_files !== 1 ||
      base?.ref !== "SignalGrid_Alpha" || !Number.isSafeInteger(base.repo?.id) || head?.repo?.id !== base.repo.id ||
      !/^lane\/mac-mail-\d{8}-\d{6}Z-[a-f0-9]{12}$/.test(head.ref) || !/^[a-f0-9]{40}$/.test(head.sha)) return null;
  return head.sha;
}

/** Read a bounded advisory candidate by commit. Only the protected heartbeat can count for the gate. */
async function readPendingMacHeartbeat(api, prs, canonical, toleranceH, nowMs) {
  const candidates = prs.filter((pr) => pr.macHeartbeatHead).sort((a, b) => b.number - a.number).slice(0, 3);
  const canonicalMs = Date.parse(canonical);
  const observations = await Promise.all(candidates.map(async ({ number, macHeartbeatHead: head }) => {
    try {
      const blob = await api(`/contents/${MAC_HEARTBEAT_PATH}?ref=${head}`, { signal: AbortSignal.timeout(3000) });
      if (blob?.path !== MAC_HEARTBEAT_PATH || blob.type !== "file" || blob.encoding !== "base64" ||
          !Number.isSafeInteger(blob.size) || blob.size < 1 || blob.size > 4096 ||
          typeof blob.content !== "string" || blob.content.length > 6000) return null;
      const bytes = Buffer.from(blob.content, "base64");
      if (bytes.length !== blob.size) return null;
      const firedAt = heartbeatTime(bytes.toString("utf8"));
      const ms = Date.parse(firedAt);
      if (!Number.isFinite(ms) || firedAt !== new Date(ms).toISOString() || ms > nowMs ||
          nowMs - ms > toleranceH * H || (Number.isFinite(canonicalMs) && ms <= canonicalMs)) return null;
      return { number, firedAt };
    } catch { return null; } // An advisory read can fail while the protected check still runs.
  }));
  return observations.filter(Boolean).sort((a, b) => b.firedAt.localeCompare(a.firedAt))[0] ?? null;
}

// ── self-test ────────────────────────────────────────────────────────────────
async function selfTest() {
  await selfTestCompanyOperations();
  scrubProcessGitEnv(); // inherited GIT_DIR/GIT_WORK_TREE/GIT_INDEX_FILE would aim openTip's plain git at the real repo
  const T = Date.parse("2026-09-23T12:00:00Z");
  const ago = (h) => new Date(T - h * H).toISOString();
  const checks = [];
  const refs = ["mac/tick-fixture", "lane/mac-mail-fixture", "lane/cloud-mail-fixture", "claude/build-fixture"];
  const listedPrs = refs.map((ref, i) => ({ number: 8 + i, head: { ref, sha: "a".repeat(40) },
    draft: false, title: ref, html_url: "https://example.invalid/pr", updated_at: ago(12) }));
  const loadedPrs = await loadPrs(async (path) => {
    if (path.startsWith("/pulls?")) return listedPrs;
    if (/^\/pulls\/\d+$/.test(path)) return { mergeable_state: "clean" };
    if (path.startsWith("/commits/")) return { check_runs: [{ conclusion: "success" }] };
    throw new Error(`unexpected PR fixture request: ${path}`);
  });
  checks.push(["Mac mail PRs belong to the Mac lane", loadedPrs[1].lane === "mac"]);
  checks.push(["existing Mac topics stay Mac; cloud mail and code stay cloud", loadedPrs[0].lane === "mac" && loadedPrs[2].lane === "cloud" && loadedPrs[3].lane === "cloud"]);
  const heartbeatPr = { number: 20, state: "open", draft: false, changed_files: 1, title: `Lane mail (mac): heartbeat ${MAC_TICK}`,
    base: { ref: "SignalGrid_Alpha", repo: { id: 1 } }, head: { ref: "lane/mac-mail-20260923-110000Z-123456abcdef", sha: "b".repeat(40), repo: { id: 1 } } };
  const heartbeatHead = macHeartbeatHead(heartbeatPr);
  checks.push(["only the open same-repository Mac heartbeat shape supplies a pending head", heartbeatHead === heartbeatPr.head.sha &&
    macHeartbeatHead({ ...heartbeatPr, state: "closed" }) === null && macHeartbeatHead({ ...heartbeatPr, changed_files: 2 }) === null &&
    macHeartbeatHead({ ...heartbeatPr, head: { ...heartbeatPr.head, repo: { id: 2 } } }) === null]);
  const pendingPrs = [{ number: 20, macHeartbeatHead: heartbeatHead }];
  const pendingBlob = (firedAt) => {
    const bytes = Buffer.from(JSON.stringify({ firedAt, result: "text from the branch must stay out of the report" }));
    return { path: MAC_HEARTBEAT_PATH, type: "file", encoding: "base64", size: bytes.length, content: bytes.toString("base64") };
  };
  let pendingRequest;
  const pending = await readPendingMacHeartbeat(async (path) => { pendingRequest = path; return pendingBlob(ago(1)); }, pendingPrs, ago(12), 3, T);
  checks.push(["the pending artifact is read at the exact head and exposes only its date and PR", pendingRequest === `/contents/${MAC_HEARTBEAT_PATH}?ref=${heartbeatHead}` &&
    pending?.number === 20 && pending.firedAt === ago(1) && Object.keys(pending).length === 2]);
  for (const [name, timestamp, canonical] of [["stale", ago(4), ago(12)], ["future-dated", ago(-1), ago(12)], ["older than protected", ago(2), ago(1)]]) {
    const result = await readPendingMacHeartbeat(async () => pendingBlob(timestamp), pendingPrs, canonical, 3, T);
    checks.push([`a ${name} pending heartbeat supplies no observation`, result === null]);
  }
  const unavailable = await readPendingMacHeartbeat(async () => { throw new Error("not readable"); }, pendingPrs, ago(12), 3, T);
  checks.push(["an unavailable pending read supplies no observation", unavailable === null]);
  const hand = (x = {}) => ({ id: "h1", __file: "h1.json", raisedAt: ago(1), origin: "cloud", doing: "d", blockedBy: "b", need: "n", whoCanUnblock: "owner", status: "open", ...x });
  const route = (h) => (String(h.whoCanUnblock).startsWith("owner") ? { kind: "human" } : String(h.whoCanUnblock).includes("lane") ? { kind: "lane" } : { kind: "gap" });

  checks.push(["a well-formed hand is coherent", auditHands([hand()]).length === 0]);
  checks.push(["a hand with no `need` is fatal — it cannot be acted on", auditHands([hand({ need: " " })]).some((p) => p.includes("no need"))]);
  checks.push(["an UNREADABLE ledger file is fatal — never dropped", auditHands([{ __file: "x.json", __unreadable: "bad json" }]).some((p) => p.includes("does not parse"))]);
  checks.push(["an id that disagrees with its filename is fatal", auditHands([hand({ __file: "other.json" })]).some((p) => p.includes("filename"))]);
  checks.push(["an unparseable raisedAt is fatal", auditHands([hand({ raisedAt: "soon" })]).some((p) => p.includes("raisedAt"))]);
  checks.push(["a resolved hand with no resolution is fatal", auditHands([hand({ status: "resolved", resolvedAt: ago(0) })]).some((p) => p.includes("no resolution"))]);
  checks.push(["duplicate ids are fatal", auditHands([hand(), hand()]).some((p) => p.includes("duplicate"))]);
  checks.push(["'the other lane' raised by the Mac is the cloud's", groupOf(hand({ whoCanUnblock: "the other lane", origin: "mac-lane" }), { kind: "lane" }).group === "cloud"]);
  const { routeHand: actualRouteHand, validateHand: actualValidateHand, coverProblem: actualCoverProblem } = await import("./check-raised-hands.mjs");
  const laneRoles = new Set();
  const routeActualLane = (h) => actualRouteHand(h, laneRoles);
  for (const [who, origin, expected] of [
    ["cloud lane (coordinates with the mac lane)", "mac", "cloud"],
    [" mac lane (coordinates with the cloud lane) ", "cloud", "mac"],
    [" mac lane ", "mac", "mac"],
    [" THE CLOUD LANE (MAC review) ", "mac", "cloud"],
    [" the other lane (mac input) ", "mac-lane", "cloud"],
    ["the other lane (cloud input)", "cloud", "mac"],
    ["other lane (cloud coordination for mac)", "mac", "cloud"],
    ["the other lane", "mac-lane", "cloud"],
    ["the other lane", "cloud-lane", "mac"],
  ]) {
    const h = hand({ whoCanUnblock: who, origin });
    const routed = routeActualLane(h);
    const grouped = groupOf(h, routed);
    checks.push([`valid lane ${JSON.stringify(who)} from ${origin} stays in ${expected}`,
      actualValidateHand(h, laneRoles).length === 0 && routed.kind === "lane"
        && grouped.group === expected && grouped.label === expected]);
  }
  const cloudAt30 = evaluate([hand({ whoCanUnblock: "cloud lane (coordinates with the mac lane)", origin: "mac", raisedAt: ago(30) })], [], T, routeActualLane).open[0];
  checks.push(["a cloud-lane hand mentioning Mac is overdue after 30h under the cloud window", cloudAt30.group === "cloud" && cloudAt30.overdue === true]);
  const macAt30 = evaluate([hand({ whoCanUnblock: "the other lane (cloud input)", origin: "cloud", raisedAt: ago(30) })], [], T, routeActualLane).open[0];
  checks.push(["an other-lane hand from cloud keeps the Mac window and is not overdue after 30h", macAt30.group === "mac" && macAt30.overdue === false]);

  // Importers cannot silence a real stall or change which covers the schema accepts.
  for (const [name, mutate] of [
    ["assignment", () => Reflect.set(SOFT_LIMIT_H, "sim", Infinity)],
    ["deletion", () => Reflect.deleteProperty(SOFT_LIMIT_H, "sim")],
  ]) {
    const before = Object.getOwnPropertyDescriptors(SOFT_LIMIT_H);
    try {
      mutate();
      const pending = autoHands({ simPending: [{ id: "immutable-policy", ageDays: 4 }] }, T);
      const overdue = evaluate([], autoHands({ simPending: [{ id: "immutable-policy", ageDays: 7 }] }, T), T);
      checks.push([`threshold ${name} cannot hide a four-day sim stall or its later hard failure`,
        pending.some((h) => h.id === "sim:immutable-policy") && overdue.fatal.some((h) => h.startsWith("sim:immutable-policy"))]);
    } finally {
      for (const key of Object.keys(SOFT_LIMIT_H)) Reflect.deleteProperty(SOFT_LIMIT_H, key);
      Object.defineProperties(SOFT_LIMIT_H, before);
    }
  }
  const { AUTO_KINDS: schemaKinds } = await import("./lib/raised-hand-kinds.mjs");
  for (const [entry, kinds] of [["leaf", schemaKinds], ["reporter", AUTO_KINDS]]) {
    for (const [name, mutate] of [
      ["append", () => kinds.push("mial")],
      ["replace", () => Reflect.set(kinds, 0, "mial")],
      ["truncate", () => Reflect.set(kinds, "length", 0)],
    ]) {
      const before = [...kinds];
      try {
        try { mutate(); } catch (error) { if (!(error instanceof TypeError)) throw error; }
        const unknown = staleHands([{ id: "unsupported", covers: ["mial:x"], ageH: 100 }], []);
        const known = staleHands([{ id: "supported", covers: ["mail:x"], ageH: 100 }], []);
        checks.push([`${entry} kinds ${name} cannot make an unsupported covers kind valid`,
          actualCoverProblem("mial:x") !== null && unknown.unknown.length === 1]);
        checks.push([`${entry} kinds ${name} cannot remove the supported mail kind`,
          actualCoverProblem("mail:x") === null && known.unknown.length === 0]);
      } finally {
        if (kinds.length !== before.length || kinds.some((kind, i) => kind !== before[i])) kinds.splice(0, kinds.length, ...before);
      }
    }
  }

  const msg = (h, extra = {}) => ({ id: "m1", from: "cloud", to: "mac", subject: "s", sentAt: ago(h), ...extra });
  let a = autoHands({ messages: [msg(10)] }, T);
  checks.push(["mail unread 10h is not a hand yet", a.length === 0]);
  a = autoHands({ messages: [msg(30)] }, T);
  checks.push(["mail unread 30h is an AUTO hand for the addressee", a.length === 1 && a[0].id === "mail:m1" && a[0].clears === "mac"]);
  checks.push(["…acked mail is not", autoHands({ messages: [msg(30)], acks: [{ messageId: "m1" }] }, T).length === 0]);
  checks.push(["…superseded mail is not", autoHands({ messages: [msg(30), { id: "m2", from: "cloud", to: "mac", subject: "s", sentAt: ago(1), supersedes: "m1" }] }, T).length === 0]);
  checks.push(["UNKNOWN IS NEVER FRESH — mail with no instant at all is a hand", autoHands({ messages: [msg(0, { sentAt: undefined })] }, T).length === 1]);

  let e = evaluate([], autoHands({ messages: [msg(80)] }, T), T, route);
  checks.push(["mail silent past 3×24h with NO hand raised FAILS the gate", e.fatal.length === 1 && e.fatal[0].startsWith("mail:m1")]);
  e = evaluate([hand({ whoCanUnblock: "mac lane", covers: ["mail:m1"] })], autoHands({ messages: [msg(80)] }, T), T, route);
  checks.push(["…and one raised hand covering it clears the gate (the cure is to say so)", e.fatal.length === 0 && e.auto[0].covered]);
  e = evaluate([hand({ status: "resolved", resolvedAt: ago(0), resolution: "r", covers: ["mail:m1"] })], autoHands({ messages: [msg(80)] }, T), T, route);
  checks.push(["…but a CLEARED hand covers nothing", e.fatal.length === 1]);
  e = evaluate([hand({ raisedAt: ago(60) })], [], T, route);
  checks.push(["an owner hand open 60h is OVERDUE, and overdue is not fatal", e.open[0].overdue && e.fatal.length === 0]);
  e = evaluate([hand({ covers: ["mail:gone"] })], [], T, route);
  checks.push(["a hand covering a stall that resolved is reported for clearing", e.staleCovers.length === 1]);

  a = autoHands({ simPending: [{ id: "r1", ageDays: 3 }, { id: "r2", ageDays: NaN }, { id: "r3", ageDays: 1 }] }, T);
  checks.push(["sim pending 3d and of unknown age are hands; 1d is not", a.map((x) => x.id).join() === "sim:r1,sim:r2"]);

  const routine = { id: "r", status: "active", heartbeatPath: "hb/r.json", cadenceToleranceHours: 3 };
  const macAuto = autoHands({ routines: [{ ...routine, id: MAC_TICK, heartbeatPath: MAC_HEARTBEAT_PATH }],
    heartbeats: { [MAC_HEARTBEAT_PATH]: JSON.stringify({ firedAt: ago(12) }) }, pendingMacHeartbeat: pending }, T);
  const macView = evaluate([], macAuto, T, route);
  const macReport = render(macView, { markdown: true, pendingMacHeartbeat: pending });
  checks.push(["a pending heartbeat explains delayed delivery while the protected heartbeat still fails the strict gate",
    macReport.includes("protected Mac tick heartbeat overdue") && macReport.includes("Pending heartbeat PR #20") &&
    macReport.includes("scheduled execution still need verification") && checkOutcome([], macView.fatal).code === 1]);
  checks.push(["a heartbeat past tolerance is a hand", autoHands({ routines: [routine], heartbeats: { "hb/r.json": JSON.stringify({ firedAt: ago(5) }) } }, T).length === 1]);
  checks.push(["…within tolerance is not", autoHands({ routines: [routine], heartbeats: { "hb/r.json": JSON.stringify({ firedAt: ago(1) }) } }, T).length === 0]);
  checks.push(["…a MISSING heartbeat is a hand (absent is never fresh)", autoHands({ routines: [routine], heartbeats: {} }, T).length === 1]);
  checks.push(["…a retired routine is not", autoHands({ routines: [{ ...routine, status: "retired" }], heartbeats: {} }, T).length === 0]);
  {
    const old = { "hb/r.json": JSON.stringify({ firedAt: ago(100) }) };
    const hold = (expires, issue = "#167") => ({ ...routine, staleHold: { reason: "delivery port", issue, expires } });
    const fatalOf = (r) => evaluate([], autoHands({ routines: [r], heartbeats: old }, T), T).fatal.length;
    const day = (d) => new Date(T + d * 86_400_000).toISOString().slice(0, 10);
    checks.push(["a stale heartbeat past its hard limit with NO hold is fatal", fatalOf(routine) === 1]);
    checks.push(["…with an unexpired staleHold it is HELD, not fatal", fatalOf(hold(day(3))) === 0 && autoHands({ routines: [hold(day(3))], heartbeats: old }, T)[0].held?.startsWith("until ")]);
    checks.push(["…with an EXPIRED staleHold it is fatal again", fatalOf(hold(day(-2))) === 1]);
    checks.push(["…a hold with no issue or a malformed date is no hold", fatalOf(hold(day(3), "")) === 1 && fatalOf(hold("2026-13-99x")) === 1]);
  }
  {
    const resolvedHand = { id: "hb-hand", status: "resolved", covers: ["heartbeat:r"] };
    const tipOpen = [{ ...resolvedHand, status: "open" }];
    const fresh = { "hb/r.json": JSON.stringify({ firedAt: ago(1) }) };
    const stale = { "hb/r.json": JSON.stringify({ firedAt: ago(10) }) };
    checks.push(["a branch that resolves the hand AND carries a fresh heartbeat ends that stall", stallsEndedByBranch([resolvedHand], [routine], fresh, T, tipOpen).has("heartbeat:r")]);
    checks.push(["…a hand already RESOLVED on the tip (history) ends nothing", stallsEndedByBranch([resolvedHand], [routine], fresh, T, [resolvedHand]).size === 0 && stallsEndedByBranch([resolvedHand], [routine], fresh, T, []).size === 0]);
    checks.push(["…with a STALE branch heartbeat it ends nothing", stallsEndedByBranch([resolvedHand], [routine], stale, T, tipOpen).size === 0]);
    checks.push(["…with an UNREADABLE or missing branch heartbeat it ends nothing", stallsEndedByBranch([resolvedHand], [routine], { "hb/r.json": "{not json" }, T, tipOpen).size === 0 && stallsEndedByBranch([resolvedHand], [routine], {}, T, tipOpen).size === 0]);
    checks.push(["…an OPEN hand ends nothing (the normal covered path applies)", stallsEndedByBranch([{ ...resolvedHand, status: "open" }], [routine], fresh, T, tipOpen).size === 0]);
    checks.push(["…a fresh heartbeat with NO resolved hand ends nothing (a branch cannot override a stall it does not clear)", stallsEndedByBranch([], [routine], fresh, T, tipOpen).size === 0]);
    checks.push(["…only heartbeat stalls: a resolved hand covering mail ends nothing", stallsEndedByBranch([{ ...resolvedHand, covers: ["mail:x"] }], [routine], fresh, T, [{ ...resolvedHand, covers: ["mail:x"], status: "open" }]).size === 0]);
  }

  const pr = (state, h) => ({ number: 7, title: "t", url: "u", updatedAt: ago(h), state, lane: "cloud" });
  checks.push(["a PR red 30h is the lane's hand", autoHands({ prs: [pr("red", 30)] }, T)[0]?.clears === "cloud"]);
  checks.push(["DR-067: a PR green and idle 50h clears to the CLOUD lane (it lands it), no longer the owner", autoHands({ prs: [pr("green", 50)] }, T)[0]?.clears === "cloud"]);
  checks.push(["DR-067: the pr-idle action text is true for the author — a cloud PR is landed or closed under DR-037 and recorded; a Mac-lane PR is decided and recorded, landed when the Mac asks or the decision is on it", (() => { const c = autoHands({ prs: [pr("green", 50)] }, T)[0].needs, m = autoHands({ prs: [{ ...pr("green", 50), lane: "mac" }] }, T)[0].needs; return /^land it under DR-037 or close it, and record which and why \(DR-067\)$/.test(c) && /decide land or close and record why \(DR-067\)/.test(m) && /Mac asks in mail/.test(m) && !/^land it/.test(m) && autoHands({ prs: [{ ...pr("green", 50), lane: "mac" }] }, T)[0].clears === "cloud"; })()]);
  checks.push(["a PR pending CI is nobody's hand", autoHands({ prs: [pr("pending", 90)] }, T).length === 0]);
  checks.push(["a PR with NO gating check-run at all is a hand, never a quiet pending", autoHands({ prs: [pr("nocheck", 30)] }, T)[0]?.id === "pr-red:7"]);
  // the bridge from check-sim-requests.mjs's real output: every pending shape carries an age
  const simLine = (tail) => /(\d+) day\(s\) old/.test(tail);
  checks.push(["every sim pending shape the sim gate prints carries an age (a missing age reads as infinitely old)", ["api (result exists but this operation has no row: NOT run; 0 day(s) old)", "api (refused_platform on linux: attempted, NOT run — still needs a machine that can; 2 day(s) old)", "every run still queued (no result yet; 1 day(s) old)"].every(simLine)]);

  const text = render(evaluate([hand({ physical: true })], autoHands({ messages: [msg(30)] }, T), T, route), { markdown: true, prsChecked: true });
  checks.push(["the owner's page groups by who clears it and names both kinds", text.includes("## Needs you (Dan) — 1") && text.includes("## Needs the Mac lane — 1") && text.includes("(auto; nobody raised a hand")]);
  checks.push(["a run that did not check PRs or the Mac-lane run SAYS so", render(evaluate([], [], T, route), { markdown: true }).includes("PRs and the weekly Mac-lane run were NOT checked")]);

  // routing
  const allExist = () => true;
  const full = { routes: Object.fromEntries(REQUIRED_ROUTES.map((k) => [k, { responder: { owner: true }, action: "a" }])) };
  checks.push(["a routing table covering every kind is clean", auditRouting(full, allExist).length === 0]);
  const { sim: _dropped, ...partial } = full.routes;
  checks.push(["a stall kind with NO route is fatal — it would be detected and answered by nobody", auditRouting({ routes: partial }, allExist).some((p) => p.includes('"sim"'))]);
  checks.push(["a route naming an agent that does not exist is fatal", auditRouting({ routes: { ...full.routes, "pr-red": { responder: { agent: "ghost" }, action: "a" } } }, (k, n) => n !== "ghost").some((p) => p.includes("ghost"))]);
  checks.push(["a route naming a skill that does not exist is fatal", auditRouting({ routes: { ...full.routes, owner: { responder: { owner: true }, skills: ["nope"], action: "a" } } }, (k, n) => n !== "nope").some((p) => p.includes("nope"))]);
  checks.push(["a route with no action is fatal", auditRouting({ routes: { ...full.routes, mail: { responder: { lane: "addressee" }, action: " " } } }, allExist).some((p) => p.includes("no action"))]);
  // the monitor on hand-raising itself
  e = evaluate([hand({ whoCanUnblock: "cloud lane", raisedAt: ago(3) })], autoHands({ messages: [msg(30)] }, T), T, route);
  checks.push(["health counts what the SYSTEM found with no hand raised", e.health.systemFound === 1 && e.health.agentRaised === 1]);
  checks.push(["health names a lane hand nobody has taken for 2h+", e.health.untaken.join() === "h1"]);
  e = evaluate([hand({ whoCanUnblock: "cloud lane", raisedAt: ago(3), takenBy: "blocker-dispatcher", takenAt: ago(1) })], [], T, route);
  checks.push(["…and a taken hand is not untaken", e.health.untaken.length === 0]);
  checks.push(["an owner hand is never 'untaken' — only the owner can take it", evaluate([hand({ raisedAt: ago(5), physical: true })], [], T, route).health.untaken.length === 0]);
  // DR-067: an owner-addressed hand is the brain's unless `physical: true`; a malformed `physical` is shown to BOTH.
  const eNo = evaluate([hand({ raisedAt: ago(5) })], [], T, route), eYes = evaluate([hand({ raisedAt: ago(5), physical: true })], [], T, route);
  checks.push(["DR-067: an owner hand WITHOUT `physical` lands in the brain group", eNo.open[0].group === "brain" && eNo.open[0].alsoOwner === false]);
  checks.push(["DR-067: `physical: false` is the same as absent (brain group)", evaluate([hand({ physical: false })], [], T, route).open[0].group === "brain"]);
  checks.push(["DR-067: `physical: true` stays with the owner", eYes.open[0].group === "owner"]);
  checks.push(["DR-067: a brain hand counts as a lane hand — untaken 2h+ is on the health line", eNo.health.untaken.join() === "h1" && evaluate([hand({ raisedAt: ago(5), takenBy: "brain", takenAt: ago(4) })], [], T, route).health.untaken.length === 0]);
  const both = render(evaluate([hand({ id: "p1", physical: true }), hand({ id: "b1" })], [], T, route), { markdown: true });
  checks.push(["DR-067: the page carries both headings, the brain's after the owner's", both.includes("## Needs you (Dan) — 1") && both.includes("## Owned by the brain (was: needs the owner) — decide and record — 1") && both.indexOf("Needs you (Dan)") < both.indexOf("Owned by the brain")]);
  checks.push(["DR-067: the page still renders when no hand has the field and shows the brain group first among the lanes", (() => { const t = render(evaluate([hand()], autoHands({ messages: [msg(30)] }, T), T, route), { markdown: true }); return t.includes("Owned by the brain") && t.indexOf("Owned by the brain") < t.indexOf("Needs the Mac lane") && !t.includes("Needs you (Dan)"); })()]);
  for (const bad of ["true", "yes", 1, 0, null, []]) {
    const eb = evaluate([hand({ physical: bad })], [], T, route), pg = render(eb, { markdown: true });
    checks.push([`DR-067: a malformed physical ${JSON.stringify(bad)} is shown in BOTH groups, flagged, and counted once`, eb.open[0].group === "brain" && eb.open[0].alsoOwner === true && pg.includes("## Needs you (Dan) — 1") && pg.includes("— 1\n- **") && pg.match(/MALFORMED `physical`/g)?.length === 2 && pg.startsWith("# Raised hands — 1 open")]);
  }
  const esc2 = (x) => autoHands({ objective: { witnessed: true, escalations: [{ id: "e", clears: "owner", asks: "decide", since: ago(60), ...x }] } }, T);
  const grp = (x) => { const a = esc2(x)[0]; return autoGroup(a); };
  checks.push(["DR-067: an objective-owner escalation without `physical` is the brain's", grp({}).group === "brain" && esc2({})[0].clears === "owner"]);
  checks.push(["DR-067: an objective-owner escalation with physical:true stays the owner's; malformed is shown to both", grp({ physical: true }).group === "owner" && grp({ physical: "x" }).alsoOwner === true]);
  checks.push(["DR-067: an uncovered objective-owner hand renders under the brain heading", render(evaluate([], esc2({}), T, route), { markdown: true }).includes("## Owned by the brain")]);
  checks.push(["takenBy with no takenAt is incoherent", auditHands([hand({ takenBy: "x" })]).some((p) => p.includes("takenAt"))]);
  checks.push(["the owner's page carries the health line", render(evaluate([], [], T, route), { markdown: true }).includes("Hand-raising health:")]);
  // --warn: lenient on other people's clocks, never on the register's own integrity
  const stall = evaluate([], autoHands({ messages: [msg(80)] }, T), T, route).fatal;
  const broken = auditHands([{ __file: "x.json", __unreadable: "bad json" }]);
  const noSim = evaluate([], autoHands({ simPending: [{ id: SIM_UNREADABLE, ageDays: NaN }] }, T), T, route).fatal;
  checks.push(["a stalled auto hand exits 1 by default", stall.length === 1 && checkOutcome([], stall).code === 1]);
  checks.push(["…and exits 0 under --warn, still printed as a warning", checkOutcome([], stall, { warn: true }).code === 0 && checkOutcome([], stall, { warn: true }).warned.length === 1]);
  checks.push(["an integrity failure exits 1 by default", broken.length === 1 && checkOutcome(broken, []).code === 1]);
  checks.push(["…and exits 1 under --warn too", checkOutcome(broken, [], { warn: true }).code === 1]);
  checks.push(["a sim gate that printed nothing exits 1 under --warn (our loader, not a clock)", noSim.length === 1 && checkOutcome([], noSim, { warn: true }).code === 1]);
  checks.push(["…and a route naming a missing agent exits 1 under --warn", checkOutcome(auditRouting({ routes: { ...full.routes, mail: { responder: { agent: "ghost" }, action: "a" } } }, (k, n) => n !== "ghost"), stall, { warn: true }).code === 1]);

  // the executor gap (DR-056 → DR-054): one aggregated hand, only from a witnessed state
  const gap = (over = {}) => ({ needsExecutor: [{ rowId: "19", title: "t", roles: ["sre"] }, { rowId: "22", title: "u", roles: ["finance-fundraising"] }], derivedAt: ago(60), witnessed: true, ...over });
  a = autoHands({ objective: gap() }, T);
  checks.push(["needsExecutor rows standing 60h in a WITNESSED state are ONE aggregated cloud hand naming the rows", a.length === 1 && a[0].id === "executor-gap:objective-state" && a[0].clears === "cloud" && a[0].what.includes("rows 19, 22")]);
  checks.push(["…the same rows in an UNWITNESSED state are not (the rows are not known to be current; a silent tick is the heartbeat hand)", autoHands({ objective: gap({ witnessed: false }) }, T).length === 0]);
  checks.push(["…rows standing 10h are not a hand yet", autoHands({ objective: gap({ derivedAt: ago(10) }) }, T).length === 0]);
  checks.push(["…and no rows is no hand", autoHands({ objective: gap({ needsExecutor: [] }) }, T).length === 0]);
  checks.push(["…a witnessed state with NO derivedAt ages as unknown (never fresh) — a hand", autoHands({ objective: gap({ derivedAt: undefined }) }, T).length === 1]);
  checks.push(["executor-gap is a REQUIRED route — a routing table without it is fatal", REQUIRED_ROUTES.includes("executor-gap") && auditRouting({ routes: Object.fromEntries(REQUIRED_ROUTES.filter((k) => k !== "executor-gap").map((k) => [k, { responder: { owner: true }, action: "a" }])) }, allExist).some((p) => p.includes('"executor-gap"'))]);

  // owner-scoped objective escalations: the loop's `clears: owner` asks reach the owner's page
  const esc = (over = {}) => ({ escalations: [{ id: "rows-awaiting-owner", clears: "owner", asks: "decide", since: ago(50) }], witnessed: true, ...over });
  a = autoHands({ objective: esc() }, T);
  checks.push(["a WITNESSED owner escalation standing 50h is ONE owner hand, aged from `since`", a.length === 1 && a[0].id === "objective-owner:rows-awaiting-owner" && a[0].clears === "owner" && a[0].what === "decide" && Math.round(a[0].ageH) === 50]);
  checks.push(["…the same escalation in an UNWITNESSED state is not", autoHands({ objective: esc({ witnessed: false }) }, T).length === 0]);
  checks.push(["…a `clears: cloud` or `mac` escalation is not an owner hand", autoHands({ objective: esc({ escalations: [{ id: "a", clears: "cloud", since: ago(50) }, { id: "b", clears: "mac", since: ago(50) }] }) }, T).length === 0]);
  checks.push(["…standing 10h is not a hand yet", autoHands({ objective: esc({ escalations: [{ id: "a", clears: "owner", since: ago(10) }] }) }, T).length === 0]);
  checks.push(["…with no `since` it ages as unknown (never fresh) — a hand", autoHands({ objective: esc({ escalations: [{ id: "a", clears: "owner" }] }) }, T).length === 1]);
  checks.push(["…two owner escalations are two hands", autoHands({ objective: esc({ escalations: [{ id: "a", clears: "owner", since: ago(50) }, { id: "b", clears: "owner", since: ago(60) }] }) }, T).length === 2]);
  e = evaluate([], autoHands({ objective: esc({ escalations: [{ id: "a", clears: "owner", since: ago(150) }] }) }, T), T, route);
  checks.push(["…standing past 3×48h with NO hand raised FAILS the gate", e.fatal.length === 1 && e.fatal[0].startsWith("objective-owner:a") && e.fatal[0].includes("--who owner")]);
  e = evaluate([hand({ covers: ["objective-owner:a"] })], autoHands({ objective: esc({ escalations: [{ id: "a", clears: "owner", since: ago(150) }] }) }, T), T, route);
  checks.push(["…and one raised owner hand covering it clears the gate", e.fatal.length === 0 && e.auto[0]?.covered === true]);

  // a red weekly Mac-lane run (.github/workflows/mac-lane.yml): only under --github, only a real failure
  const ml = (conclusion, h = 2) => ({ macLane: { conclusion, id: 7, updatedAt: ago(h), url: "u" } });
  a = autoHands(ml("failure"), T);
  checks.push(["a Mac-lane run that FAILED 2h ago is ONE Mac hand naming the run", a.length === 1 && a[0].id === "mac-lane-red:7" && a[0].clears === "mac" && a[0].where === "u"]);
  checks.push(["…timed_out and startup_failure are hands too", autoHands(ml("timed_out"), T).length === 1 && autoHands(ml("startup_failure"), T).length === 1]);
  checks.push(["…success and cancelled are not (concurrency cancels same-SHA duplicates)", autoHands(ml("success"), T).length === 0 && autoHands(ml("cancelled"), T).length === 0]);
  checks.push(["…a conclusion we do not know is not a hand either (only a named failure is red)", autoHands(ml("skipped"), T).length === 0 && autoHands(ml(null), T).length === 0 && autoHands({ macLane: null }, T).length === 0]);
  checks.push(["…failed 30 minutes ago is not a hand yet", autoHands(ml("failure", 0.5), T).length === 0]);
  checks.push(["…an unparseable updatedAt ages as unknown (never fresh) — a hand", autoHands({ macLane: { conclusion: "failure", id: 7, updatedAt: "soon" } }, T).length === 1]);
  // which run the loader reads: past the cancelled/skipped ones, to the newest with a known outcome
  const run = (conclusion, id) => ({ id, conclusion, event: "schedule", html_url: `u${id}`, updated_at: `t${id}` });
  checks.push(["a raw API-shaped run maps to id, conclusion, url and updatedAt", JSON.stringify(latestDecisiveRun([run("failure", 5)])) === JSON.stringify({ id: 5, conclusion: "failure", url: "u5", updatedAt: "t5" })]);
  checks.push(["…a cancelled or skipped run newer than a failed one does not hide it", latestDecisiveRun([run("cancelled", 9), run("skipped", 8), run("failure", 7)])?.id === 7]);
  checks.push(["…a success newer than a failure IS the answer (the red one is superseded)", latestDecisiveRun([run("success", 9), run("failure", 7)])?.conclusion === "success"]);
  checks.push(["…no runs, or only cancelled ones, is null", latestDecisiveRun([]) === null && latestDecisiveRun(undefined) === null && latestDecisiveRun([run("cancelled", 1)]) === null]);
  const scheduledFull = run("failure", 7);
  const dispatched = (conclusion, id, display_title) => ({ ...run(conclusion, id), event: "workflow_dispatch", display_title });
  checks.push(["a simulator-only success does not clear a full-suite failure", latestDecisiveRun([dispatched("success", 9, "Mac evidence: simulator only"), scheduledFull])?.id === 7]);
  checks.push(["an unlabelled legacy dispatch or an unknown result does not clear a full-suite failure", latestDecisiveRun([dispatched("success", 9, "Mac lane (full suite)"), dispatched(null, 8, "Mac evidence: full suite"), scheduledFull])?.id === 7]);
  checks.push(["an explicitly full manual success clears the prior full-suite failure", latestDecisiveRun([dispatched("success", 9, "Mac evidence: full suite"), scheduledFull])?.id === 9]);
  const macApiCalls = [];
  const resultAfterSimRuns = await loadMacLane(async (path) => {
    macApiCalls.push(path);
    return {
      workflow_runs: path.endsWith("&page=1")
        ? Array.from({ length: 100 }, (_, index) => dispatched("success", index + 8, "Mac evidence: simulator only"))
        : [scheduledFull],
    };
  });
  checks.push(["the Mac loader checks the next page after a page of simulator-only runs", macApiCalls.length === 2 && resultAfterSimRuns?.id === 7]);
  checks.push(["no decisive Mac result is reported as unknown", render({ open: [], auto: [] }, { prsChecked: true, macChecked: false }).includes("status is unknown")]);
  // routing: the new kinds are REQUIRED, so a detector cannot ship without an answerer
  for (const k of ["objective-owner", "mac-lane-red"]) checks.push([`${k} is a REQUIRED route — a routing table without it is fatal`, REQUIRED_ROUTES.includes(k) && auditRouting({ routes: Object.fromEntries(REQUIRED_ROUTES.filter((r) => r !== k).map((r) => [r, { responder: { owner: true }, action: "a" }])) }, allExist).some((p) => p.includes(`"${k}"`))]);

  checks.push(["REQUIRED_ROUTES is frozen — an importer cannot shrink the routes a routing table must answer", Object.isFrozen(REQUIRED_ROUTES) && (() => { try { REQUIRED_ROUTES.push("x"); return false; } catch { return true; } })()]);

  // (b) a stale hand: covers an auto-stall that is no longer measured -> fatal, with the clear command
  const openOf = (hs, autos, measured) => evaluate(hs, autos, T, route, measured);
  const old = (x = {}) => hand({ raisedAt: ago(100), ...x }); // past every soft limit, so no grace
  e = openOf([old({ covers: ["mail:gone"] })], []);
  checks.push(["a hand covering a stall that no longer exists is FATAL, with the exact clear command", e.stale.fatal.length === 1 && e.stale.fatal[0].includes('pnpm run hand:clear -- h1 "<what unblocked it>"') && checkOutcome(e.stale.fatal, []).code === 1]);
  checks.push(["…and under --warn it is a WARN (CI), not a failure: a lane's clock must not turn every branch red", checkOutcome([], e.stale.fatal, { warn: true }).code === 0 && checkOutcome([], e.stale.fatal, { warn: true }).warned.length === 1]);
  e = openOf([hand({ covers: ["mail:gone"], raisedAt: ago(10) })], []);
  checks.push(["…a hand younger than the stall's soft limit is not stale yet (an early hand on a real stall must not fail on arrival)", e.stale.fatal.length === 0]);
  e = openOf([old({ whoCanUnblock: "mac lane", covers: ["mail:m1"] })], autoHands({ messages: [msg(80)] }, T));
  checks.push(["…a hand covering a LIVE stall is not stale", e.stale.fatal.length === 0]);
  e = openOf([hand()], []);
  checks.push(["…an owner/lane-decision hand (covers nothing) is exempt, and listed as exempt", e.stale.fatal.length === 0 && e.stale.exempt.join() === "h1"]);
  e = openOf([old({ covers: ["mial:typo"] })], []);
  checks.push(["…a cover whose kind is NOT an auto-stall kind (a typo) FAILS as unknown, never exempt", e.stale.unknown.length === 1 && e.stale.exempt.length === 0 && checkOutcome(e.stale.unknown, [], { warn: true }).code === 1]);
  e = evaluate([old({ covers: ["pr-red:9"] })], [], T, route, ["mail", "sim", "heartbeat"]);
  checks.push(["…a cover of a kind this run did not measure (PRs without --github) is reported, never failed", e.stale.fatal.length === 0 && e.stale.unmeasured.length === 1]);
  {
    // A parked row whose MARKER aged out is unread, not unblocked (2026-12-22: rows 17, 22 and 38). The states
    // come from the loop's own rank(), so a change of its reason text fails here.
    const { rank } = await import(pathToFileURL(join(repo, "scripts/objective-loop.mjs")).href);
    const rowState = (text, witnessed = true) => objectiveInput(rank({ rows: [{ id: "9", text: `9. **Parked** — web-engineer, days. ${text}` }], openIds: ["9"], roster: { roles: [] }, roleIds: ["web-engineer"], evaluation: { criteria: [], unmet: [], unknown: [] }, nowIso: new Date(T).toISOString() }), witnessed);
    const day = (d) => ago(d * 24).slice(0, 10), row = "objective-owner:awaiting-owner-row-9";
    const split = (covers, objective, branch = ["h1"]) => splitStale(openOf([old({ covers })], autoHands({ objective }, T)), { branchIds: new Set(branch), measured: AUTO_KINDS, tolerance: () => null, objective });
    const aged = rowState(`AWAITING OWNER (a pilot, ${day(37)})`), cleared = rowState(`No longer waiting. re-measured ${day(37)}`);
    checks.push(["…the two fixtures are both unmeasured, so only the reason tells them apart", aged.unmeasured.length === 1 && cleared.unmeasured.length === 1]);
    const kept = split([row], aged);
    checks.push(["…a parked row whose marker aged out is reported, never read as unblocked", kept.stale.fatal.length === 0 && kept.stale.unmeasured.length === 1 && kept.stale.unmeasured[0].includes("re-measure")]);
    checks.push(["…and the same for a hand only mainline carries", split([row], aged, []).staleTip.fatal.length === 0 && split([row], aged, []).staleTip.unmeasured.length === 1]);
    checks.push(["…a row whose marker was REMOVED is stale even when its stamp is old", split([row], cleared).stale.fatal.length === 1]);
    checks.push(["…a row that is neither awaiting nor unmeasured is stale", split([row], { witnessed: true, unmeasured: [] }).stale.fatal.length === 1 && split([row], { witnessed: true }).stale.fatal.length === 1]);
    checks.push(["…an unread row excuses only its own cover", split([row, `${row}b`, "mail:gone", "objective-owner:owner-real-in-hand"], aged).stale.fatal.length === 3]);
    checks.push(["…an UNWITNESSED state, a numeric rowId or a missing reason names no unread row", [{ ...aged, witnessed: false }, null, { witnessed: true, unmeasured: [{ rowId: 9, reason: "lab marker x" }, { rowId: "9" }] }].every((o) => unreadRowStalls(o).size === 0)]);
  }
  e = openOf([old({ status: "resolved", resolvedAt: ago(0), resolution: "r", covers: ["mail:gone"] })], []);
  checks.push(["…a RESOLVED hand is not stale (it is already cleared)", e.stale.fatal.length === 0]);
  checks.push(["…a `covers` that is a string does not crash the rule (check-raised-hands names it)", (() => { try { return staleHands([{ id: "h", covers: "mail:abc", ageH: 99 }], []).exempt.length === 1; } catch { return false; } })()]);

  // (c) stalls are measured at the tip, not the branch tree
  const plant = async (workHb, tipHb) => {
    const dir = mkdtempSync(join(realpathSync(tmpdir()), "rh-plant-"));
    const hbPath = "artifacts/agent-heartbeats/x.json";
    const g = (...a) => { const r = scratchGit(dir, a); if (r.status !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`); return r; };
    try {
      g("init", "-q");
      mkdirSync(join(dir, "docs/agent"), { recursive: true }); mkdirSync(join(dir, "artifacts/agent-heartbeats"), { recursive: true });
      writeFileSync(join(dir, "docs/agent/scheduled-routines.json"), JSON.stringify({ routines: [{ id: "x-tick", status: "active", heartbeatPath: hbPath, cadenceToleranceHours: 3 }] }));
      writeFileSync(join(dir, hbPath), JSON.stringify({ firedAt: tipHb }));
      g("add", "-A"); g("commit", "-qm", "tip"); g("update-ref", "refs/remotes/origin/SignalGrid_Alpha", "HEAD");
      writeFileSync(join(dir, hbPath), JSON.stringify({ firedAt: workHb })); // the branch tree's copy, uncommitted
      const tip = openTip(dir);
      try {
        const { load } = await import(pathToFileURL(join(repo, "scripts/check-scheduled-routines.mjs")).href);
        const { registry, heartbeats } = load(tip.root);
        return autoHands({ routines: registry.routines, heartbeats }, T).length;
      } finally { tip.close(); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  checks.push(["a STALE heartbeat in the branch tree with a FRESH one at the tip raises NO hand", (await plant(ago(20), ago(1))) === 0]);
  checks.push(["…the inverse (fresh in the branch tree, stale at the tip) raises a hand", (await plant(ago(1), ago(20))) === 1]);
  const bare = mkdtempSync(join(realpathSync(tmpdir()), "rh-bare-"));
  try { scratchGitOk(bare, ["init", "-q"]); let missing = false; try { openTip(bare); } catch (x) { missing = x instanceof TipMissing && x.message.includes("does not exist"); } checks.push(["a MISSING origin ref fails closed (TipMissing), never reads as no-stall", missing]); }
  finally { rmSync(bare, { recursive: true, force: true }); }

  // the e2e fixture holds ONLY tracked files, and a scratch-git timeout is named
  {
    const src = mkdtempSync(join(realpathSync(tmpdir()), "rh-src-")); const dst = mkdtempSync(join(realpathSync(tmpdir()), "rh-dst-"));
    try {
      scratchGitOk(src, ["init", "-q"]);
      for (const f of ["scripts/a.mjs", ".claude/b.md"]) { mkdirSync(dirname(join(src, f)), { recursive: true }); writeFileSync(join(src, f), "x"); }
      scratchGitOk(src, ["add", "-A"]); scratchGitOk(src, ["commit", "-qm", "t"]);
      for (const f of [".claude/worktrees/plant/node_modules/p/i.js", "scripts/node_modules/q/j.js"]) { mkdirSync(dirname(join(src, f)), { recursive: true }); writeFileSync(join(src, f), "u"); }
      const n = copyTrackedInto(src, dst, ["scripts", ".claude"]);
      checks.push(["copyTrackedInto copies the tracked files and no untracked tree (.claude/worktrees, scripts/node_modules)", n === 2 && existsSync(join(dst, "scripts/a.mjs")) && existsSync(join(dst, ".claude/b.md")) && !existsSync(join(dst, ".claude/worktrees")) && !existsSync(join(dst, "scripts/node_modules"))]);
      const whole = mkdtempSync(join(realpathSync(tmpdir()), "rh-whole-"));
      try { cpSync(join(src, ".claude"), join(whole, ".claude"), { recursive: true }); checks.push(["…mutant: the old whole-directory cpSync DOES carry the untracked tree (the plant can fail the copy)", existsSync(join(whole, ".claude/worktrees"))]); }
      finally { rmSync(whole, { recursive: true, force: true }); }
      rmSync(join(src, "scripts/a.mjs"));
      let named = ""; try { copyTrackedInto(src, join(dst, "missing-file"), ["scripts", ".claude"]); } catch (x) { named = x.message; }
      checks.push(["…a tracked file missing from the work tree FAILS the copy and names the file (fail closed)", named.includes("scripts/a.mjs")]);
      let notRepo = ""; try { copyTrackedInto(dst, join(dst, "not-a-repo"), ["scripts"]); } catch (x) { notRepo = x.message; }
      checks.push(["…a source that lists no tracked file FAILS the copy (never an empty fixture passed as complete)", notRepo.includes("ls-files")]);
      // A deliberately slow alias must time out on a fast machine too. Its child is bounded
      // to one second even if git is killed before it can reap it.
      let t = ""; try { scratchGitOk(src, ["-c", "alias.sg-timeout=!sleep 1", "sg-timeout"], { timeout: 10 }); } catch (x) { t = x.message; }
      checks.push(["a scratch-git TIMEOUT is named (status, signal, error), never an empty message", /status=null/.test(t) && /signal=/.test(t) && /ETIMEDOUT/.test(t)]);
    } finally { rmSync(src, { recursive: true, force: true }); rmSync(dst, { recursive: true, force: true }); }
  }

  // main() end to end: a temp git repo holding a copy of the scripts, run as the real CLI. The cases
  // above call openTip/evaluate directly and never see main's wiring (the TipMissing exit, the tip root,
  // the stale rule reaching checkOutcome, the printed source line).
  const e2e = mkdtempSync(join(realpathSync(tmpdir()), "rh-e2e-"));
  try {
    const g2 = (...a) => scratchGitOk(e2e, a); // names status, signal and error: a timeout never reads as an empty message
    g2("init", "-q");
    copyTrackedInto(repo, e2e, ["scripts", ".claude"]);
    mkdirSync(join(e2e, "docs/agent"), { recursive: true }); mkdirSync(join(e2e, "artifacts/agent-heartbeats"), { recursive: true }); mkdirSync(join(e2e, LEDGER_DIR), { recursive: true });
    for (const f of ["org-roster.json", "hand-routing.json"]) cpSync(join(repo, "docs/agent", f), join(e2e, "docs/agent", f));
    writeFileSync(join(e2e, "docs/agent/scheduled-routines.json"), JSON.stringify({ routines: [{ id: "x-tick", status: "active", heartbeatPath: "artifacts/agent-heartbeats/x.json", cadenceToleranceHours: 3 }] }));
    const hbFile = join(e2e, "artifacts/agent-heartbeats/x.json");
    const hb = (hAgo) => writeFileSync(hbFile, JSON.stringify({ firedAt: new Date(Date.now() - hAgo * H).toISOString() }));
    const commit = (msg) => { g2("add", "-A"); g2("commit", "-qm", msg, "--allow-empty"); return g2("rev-parse", "HEAD"); };
    const main2 = (...a) => spawnSync("node", [join(e2e, "scripts/raised-hands.mjs"), "--check", ...a], { cwd: e2e, encoding: "utf8", env: scratchGitEnv(process.env, { SIGNALGRID_LANE_REPO: e2e }) });
    hb(1);
    const freshTip = commit("tip: fresh heartbeat");
    let r = main2();
    checks.push(["e2e: with NO origin ref the run FAILS CLOSED (rc 1, says so), even under --warn", r.status === 1 && r.stderr.includes("FAILED CLOSED") && !r.stderr.includes("TypeError") && main2("--warn").status === 1]);
    g2("update-ref", "refs/remotes/origin/SignalGrid_Alpha", freshTip);
    r = main2();
    checks.push(["e2e: a fresh tip is clean (rc 0) and the output names the ref and its sha", r.status === 0 && r.stdout.includes(`Stalls measured at origin/SignalGrid_Alpha @ ${freshTip.slice(0, 8)}`)]);
    hb(30); commit("branch: a STALE heartbeat committed at the branch HEAD (the B19 shape)");
    r = main2();
    checks.push(["e2e: a stale heartbeat COMMITTED at the branch HEAD, fresh at the tip, raises no hand (rc 0)", r.status === 0 && !r.stdout.includes("x-tick silent")]);
    g2("update-ref", "refs/remotes/origin/SignalGrid_Alpha", g2("rev-parse", "HEAD"));
    r = main2();
    checks.push(["e2e: the inverse — stale at the tip — is a stall that FAILS (rc 1)", r.status === 1 && r.stderr.includes("heartbeat:x-tick")]);
    checks.push(["e2e: …and under --warn it is a WARN (rc 0)", main2("--warn").status === 0]);
    hb(1); commit("tip: fresh again"); g2("update-ref", "refs/remotes/origin/SignalGrid_Alpha", g2("rev-parse", "HEAD"));
    const handBody = (id, extra = {}) => JSON.stringify({ id, raisedAt: new Date(Date.now() - 100 * H).toISOString(), origin: "cloud", doing: "d", blockedBy: "b", need: "n", whoCanUnblock: "owner", status: "open", ...extra });
    writeFileSync(join(e2e, LEDGER_DIR, "zz-stale.json"), handBody("zz-stale", { covers: ["heartbeat:x-tick"] }));
    r = main2();
    checks.push(["e2e: a hand covering a stall that is gone FAILS the run (rc 1) and prints the clear command", r.status === 1 && r.stderr.includes('pnpm run hand:clear -- zz-stale "<what unblocked it>"')]);
    checks.push(["e2e: …and under --warn exits 0 (CI: a lane's clock must not turn every branch red)", main2("--warn").status === 0]);
    writeFileSync(join(e2e, LEDGER_DIR, "zz-stale.json"), handBody("zz-stale", { covers: ["mial:typo"] }));
    checks.push(["e2e: a hand with a typo'd cover kind FAILS even under --warn (rc 1)", main2("--warn").status === 1]);
    rmSync(join(e2e, LEDGER_DIR, "zz-stale.json"));
    // a hand only the TIP carries must cover a stall the (older) branch tree reports
    hb(30); commit("branch: stale");
    const staleTip = g2("rev-parse", "HEAD");
    writeFileSync(join(e2e, LEDGER_DIR, "zz-tipcover.json"), handBody("zz-tipcover", { covers: ["heartbeat:x-tick"] }));
    commit("tip: stale heartbeat AND the hand covering it"); g2("update-ref", "refs/remotes/origin/SignalGrid_Alpha", g2("rev-parse", "HEAD"));
    g2("checkout", "-q", "--detach", staleTip); // the branch tree predates the hand
    r = main2();
    checks.push(["e2e: a stall covered by a hand that only the TIP carries is covered (no 'raise a duplicate')", r.status === 0 && !r.stderr.includes("NO hand raised")]);
    // heartbeat grace: the routine's own tolerance (3h here), not zero
    g2("checkout", "-q", "--detach", g2("rev-parse", "refs/remotes/origin/SignalGrid_Alpha"));
    rmSync(join(e2e, LEDGER_DIR, "zz-tipcover.json"), { force: true }); hb(1); commit("tip2: fresh heartbeat, no hands"); g2("update-ref", "refs/remotes/origin/SignalGrid_Alpha", g2("rev-parse", "HEAD"));
    writeFileSync(join(e2e, LEDGER_DIR, "zz-early.json"), handBody("zz-early", { raisedAt: new Date(Date.now() - 1 * H).toISOString(), covers: ["heartbeat:x-tick"] }));
    checks.push(["e2e: a hand raised 1h ago covering a heartbeat whose tolerance is 3h is NOT stale yet (rc 0)", main2().status === 0]);
    writeFileSync(join(e2e, LEDGER_DIR, "zz-early.json"), handBody("zz-early", { raisedAt: new Date(Date.now() - 5 * H).toISOString(), covers: ["heartbeat:x-tick"] }));
    checks.push(["e2e: …and the same hand raised 5h ago (past the tolerance) IS stale (rc 1)", main2().status === 1]);
    rmSync(join(e2e, LEDGER_DIR, "zz-early.json"));
    // kinds this run does not measure (no --github): a pr-red cover is NOT stale
    writeFileSync(join(e2e, LEDGER_DIR, "zz-pr.json"), handBody("zz-pr", { covers: ["pr-red:9"] }));
    r = main2();
    checks.push(["e2e: a pr-red cover on a run without --github is NOT CHECKED, never failed (rc 0)", r.status === 0 && r.stdout.includes("NOT CHECKED")]);
    rmSync(join(e2e, LEDGER_DIR, "zz-pr.json"));
    writeFileSync(join(e2e, LEDGER_DIR, "zz-unreadable.json"), "{");
    r = main2("--markdown");
    checks.push(["e2e: an unreadable hand stops issue rendering without a replacement body", r.status === 1 && r.stderr.includes("zz-unreadable.json") && !r.stdout.includes("hand-ids:")]);
    rmSync(join(e2e, LEDGER_DIR, "zz-unreadable.json"));
    // a stale hand that only the tip carries: reported, never fatal on a branch that cannot clear it
    writeFileSync(join(e2e, LEDGER_DIR, "zz-tipstale.json"), handBody("zz-tipstale", { covers: ["heartbeat:x-tick"] }));
    commit("tip3: a stale hand lands on mainline"); g2("update-ref", "refs/remotes/origin/SignalGrid_Alpha", g2("rev-parse", "HEAD"));
    g2("checkout", "-q", "--detach", g2("rev-parse", "HEAD~1")); // the branch tree lacks it
    r = main2();
    checks.push(["e2e: a stale hand only MAINLINE carries is REPORTED, not fatal, on a branch that cannot clear it (rc 0)", r.status === 0 && r.stdout.includes("a hand only mainline carries")]);
    // the same hand open on the branch but RESOLVED at the tip: resolved wins (no 'clear it again')
    g2("checkout", "-q", "--detach", g2("rev-parse", "refs/remotes/origin/SignalGrid_Alpha"));
    writeFileSync(join(e2e, LEDGER_DIR, "zz-tipstale.json"), handBody("zz-tipstale", { status: "resolved", resolvedAt: new Date().toISOString(), resolution: "cleared", covers: ["heartbeat:x-tick"] }));
    commit("tip4: that hand is resolved on mainline"); g2("update-ref", "refs/remotes/origin/SignalGrid_Alpha", g2("rev-parse", "HEAD"));
    writeFileSync(join(e2e, LEDGER_DIR, "zz-tipstale.json"), handBody("zz-tipstale", { covers: ["heartbeat:x-tick"] })); // the branch's older, OPEN copy
    r = main2();
    checks.push(["e2e: a hand open on the branch but RESOLVED at the tip is not stale (resolved anywhere wins; rc 0)", r.status === 0 && !r.stderr.includes("hand:clear")]);
    checks.push(["e2e: the output prints the tip commit's date", /committed \d{4}-\d\d-\d\dT/.test(r.stdout)]);
  } finally { rmSync(e2e, { recursive: true, force: true }); }

  const failed = checks.filter(([, ok]) => !ok);
  for (const [name, ok] of checks) console.log(`  ${ok ? "ok" : "FAIL"} — self-test: ${name}`);
  console.log(`\nself-test ${failed.length === 0 ? "passed" : "FAILED"} (${checks.length - failed.length}/${checks.length})`);
  return failed.length === 0 ? 0 : 1;
}

// ── main ─────────────────────────────────────────────────────────────────────
if (isMainModule(process.argv[1], import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes("--self-test")) process.exit(await selfTest());
  const records = loadLedger();
  const exists = (kind, name) => existsSync(join(repo, kind === "agent" ? `.claude/agents/${name}.md` : `.claude/skills/${name}/SKILL.md`));
  const routingPath = join(repo, ROUTING_FILE);
  const problems = [...auditHands(records), ...(existsSync(routingPath) ? auditRouting(JSON.parse(readFileSync(routingPath, "utf8")), exists) : [`${ROUTING_FILE} is missing — no stall kind has a responder`])];
  if (argv.includes("--coherence")) {
    for (const p of problems) console.error(`  ✗ ${p}`);
    console.log(problems.length === 0 ? "Raised hands register is coherent." : `Raised hands register FAILED: ${problems.length} problem(s).`);
    process.exit(problems.length === 0 ? 0 : 1);
  }
  const github = argv.includes("--github");
  const markdown = argv.includes("--markdown");
  const { routeHand } = await import(pathToFileURL(join(repo, "scripts/check-raised-hands.mjs")).href);
  let roleIds = new Set();
  try { const r = JSON.parse(readFileSync(join(repo, "docs/agent/org-roster.json"), "utf8")); roleIds = new Set((Array.isArray(r) ? r : r.roles ?? []).map((x) => x.id)); } catch { /* an unreadable roster routes every domain hand to GAP — loud, never quiet */ }
  let tip;
  try { tip = openTip(); } catch (e) {
    if (!(e instanceof TipMissing)) throw e;
    console.error(`Raised hands FAILED CLOSED: ${e.message}`);
    process.exit(1);
  }
  let inputs, tipRecords = [];
  try {
    tipRecords = loadLedger(tip.root);
    const publicationProblems = markdown ? [...new Set([...problems, ...auditHands(tipRecords)])] : [];
    if (publicationProblems.length) throw new Error(`Cannot render the Raised Hands issue:\n${publicationProblems.join("\n")}`);
    inputs = await loadInputs({ github, root: tip.root });
  } finally {
    tip.close();
  }
  // Hands are read from the branch tree AND the tip: a branch older than a mainline hand would
  // otherwise report its stall as "NO hand raised" and be told to raise a duplicate. The branch's
  // copy of a hand wins (it may have cleared it); the schema audit still reads the branch only.
  const branchIds = new Set(records.map((r) => r.id ?? r.__file));
  const tipById = new Map(tipRecords.filter((r) => !r.__unreadable).map((r) => [r.id, r]));
  // ...except a hand mainline has already RESOLVED: the branch's open copy is just behind, and telling its
  // worker to hand:clear it again would conflict on resolvedAt. Resolved anywhere wins.
  const allHands = [...records.map((r) => (tipById.get(r.id)?.status === "resolved" ? tipById.get(r.id) : r)), ...tipRecords.filter((r) => !r.__unreadable && !branchIds.has(r.id))];
  const measuredKinds = [...AUTO_KINDS.filter((k) => !["pr-red", "pr-idle", "mac-lane-red", "executor-gap", "objective-owner"].includes(k)),
    ...(github ? ["pr-red", "pr-idle"] : []), ...(inputs.macLane ? ["mac-lane-red"] : []), ...(inputs.objective?.witnessed ? ["executor-gap", "objective-owner"] : [])];
  // The branch's own heartbeats, read only to credit a stall this branch ends (stallsEndedByBranch).
  let branchHeartbeats = {};
  try { const { load: loadRoutines } = await import(pathToFileURL(join(repo, "scripts/check-scheduled-routines.mjs")).href); branchHeartbeats = loadRoutines(repo).heartbeats ?? {}; } catch { branchHeartbeats = {}; }
  const endedHere = stallsEndedByBranch(records, inputs.routines ?? [], branchHeartbeats, Date.now(), tipRecords);
  const view = evaluate(allHands, autoHands(inputs).filter((a) => !endedHere.has(a.id)), Date.now(), (h) => routeHand(h, roleIds), measuredKinds);
  // A stale hand FAILS for the hands this branch carries (it can clear them); a stale hand only mainline
  // carries is REPORTED — a branch cannot clear it (hand:clear exits 2 there), and failing every branch
  // for a file none of them contain would make one stale hand on Alpha turn every PR red.
  const tolerance = (c) => (inputs.routines ?? []).find((r) => `heartbeat:${r.id}` === c)?.cadenceToleranceHours ?? null;
  const { stale, staleTip } = splitStale(view, { branchIds, measured: measuredKinds, tolerance, objective: inputs.objective });
  if (!markdown) console.log(`Stalls measured at ${tip.ref} @ ${tip.sha.slice(0, 8)}, committed ${tip.date || "(date unknown)"} (the local ref: only as fresh as its last fetch; this branch's own tree is not read for stalls)\n`);
  const renderOptions = { prsChecked: github, macChecked: !!inputs.macLane, pendingMacHeartbeat: inputs.pendingMacHeartbeat };
  if (markdown) {
    console.log(render(view, { ...renderOptions, markdown: true }));
    const company = github ? await collectCompanyOperations() : null;
    if (company) console.log(`\n${company.markdown}`);
    const ids = [...view.open.map((h) => h.id), ...view.auto.filter((a) => !a.covered).map((a) => a.id), ...(company?.ids ?? [])].sort();
    console.log(`\n<!-- hand-ids: ${ids.join(",")} -->`);
    process.exit(0);
  }
  console.log(render(view, renderOptions));
  for (const id of endedHere) console.log(`  · ENDED BY THIS BRANCH: ${id} — this branch resolves its hand and carries the routine's heartbeat inside tolerance`);
  const unread = unreadRowStalls(inputs.objective); // named under NOT CHECKED below, never as "clear that hand"
  for (const s of view.staleCovers) if (![...unread].some((c) => s.startsWith(`a hand covers ${c},`))) console.log(`  · REPORTED: ${s}`);
  for (const u of [...stale.unmeasured, ...staleTip.unmeasured]) console.log(`  · NOT CHECKED: ${u}`);
  for (const f of [...staleTip.fatal, ...staleTip.unknown]) console.log(`  · REPORTED (a hand only mainline carries; it is cleared there, merge Alpha): ${f}`);
  const exempt = [...stale.exempt, ...staleTip.exempt];
  if (exempt.length) console.log(`  · EXEMPT from the stale-hand rule (cover no auto-stall — owner or lane decisions, not measurable): ${exempt.join(", ")}`);
  if (argv.includes("--check")) {
    const { code, fatal, warned } = checkOutcome([...problems, ...stale.unknown], [...view.fatal, ...stale.fatal], { warn: argv.includes("--warn") });
    for (const w of warned) console.log(`  WARN (fatal on the hourly raised-hands schedule): ${w}`);
    if (code !== 0) {
      console.error(`\nRaised hands check FAILED: ${fatal.length} problem(s).`);
      for (const f of fatal) console.error(`  ✗ ${f}`);
      process.exit(1);
    }
    console.log(warned.length
      ? `\nRaised hands check passed in --warn mode — ${warned.length} stall(s) past the limit WARNED above (fatal on the hourly raised-hands schedule); the register itself is coherent.`
      : "\nRaised hands check passed — nothing is stuck past its limit without a hand raised.");
  }
}
