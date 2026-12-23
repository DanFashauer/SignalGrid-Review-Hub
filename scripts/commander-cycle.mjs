#!/usr/bin/env node
// commander-cycle.mjs — one commander cycle in the cloud. READS GitLab and the repo, builds the picture
// with lib/commander-core.mjs, writes commander-state.json OUTSIDE the tree, and (with --post) leaves the proposals as a
// note on Second's board issue — only when they changed since the last cycle. It never labels, assigns,
// merges, closes or starts anything: "No matter what the 🧠 is in control" (owner, 2026-12-13).
//
//   GITLAB_TOKEN=… node scripts/commander-cycle.mjs --out <dir> [--post]
//
// GitLab is called at most ~3 times a minute (the hub's shared rate budget). A read that fails leaves its
// field unknown; the cycle still writes what it saw and exits 2 so the scheduler shows it as degraded.
import { readFileSync, writeFileSync, mkdirSync, existsSync, realpathSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildState, outDirRefusal, parseBoard, readAllPages, redRefs, renderMarkdown, renderSelfHeal, selfHeal, laneOfBranch, workStreams, renderStreams } from "./lib/commander-core.mjs";
import { classifyDiff } from "./check-owner-gated-surfaces.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const OUT = opt("--out");
const POST = args.includes("--post");
const PROJECT = process.env.COMMANDER_PROJECT ?? "89699548";
const BOARD = 190, BLOCKERS = 167, MAINLINE = "SignalGrid_Alpha";
const API = `https://gitlab.com/api/v4/projects/${PROJECT}`;
const GAP_MS = Number(process.env.COMMANDER_GAP_MS ?? 21000);

// Resolve symlinks for the longest existing prefix, so a link into the checkout is refused too.
const real = (p) => { let a = resolve(p), rest = ""; while (!existsSync(a) && dirname(a) !== a) { rest = join(basename(a), rest); a = dirname(a); } try { return join(realpathSync(a), rest).replace(/\/$/, ""); } catch { return resolve(p); } };
const outRefused = outDirRefusal(OUT, repo, real);
if (outRefused) { console.error(`${outRefused} (state files never go beside tracked files)`); process.exit(64); }
if (!process.env.GITLAB_TOKEN) { console.error("GITLAB_TOKEN is not set"); process.exit(64); }

let calls = 0, failed = [];
async function gl(path, init = {}) {
  if (calls++) await new Promise((r) => setTimeout(r, GAP_MS));
  try {
    const res = await fetch(`${API}${path}`, { ...init, headers: { "PRIVATE-TOKEN": process.env.GITLAB_TOKEN, "content-type": "application/json", ...(init.headers ?? {}) } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (e) { failed.push(`${path.split("?")[0]}: ${e.message}`); return null; }
}

const readJson = (rel) => { try { return JSON.parse(readFileSync(join(repo, rel), "utf8")); } catch { return null; } };

const now = Date.now();
const objective = readJson("docs/agent/objective-state.json");
const openMrs = await gl(`/merge_requests?state=opened&per_page=100`);
const pipes = await gl(`/pipelines?status=failed&per_page=100`);
const passedPipes = await gl(`/pipelines?status=success&per_page=100`);
// Oldest first, so an issue filed while the pages are read cannot push another one onto a page already read.
const openIssues = await readAllPages((page) => gl(`/issues?state=opened&order_by=created_at&sort=asc&per_page=100&page=${page}`));
const recentMrs = await gl(`/merge_requests?state=all&order_by=updated_at&per_page=100`);
const closedIssues = await gl(`/issues?state=closed&order_by=updated_at&per_page=100`);
const board = await gl(`/issues/${BOARD}`);
const main = await gl(`/repository/branches/${MAINLINE}`);

if (Array.isArray(openMrs) && Array.isArray(pipes)) {
  const red = redRefs(pipes, passedPipes);
  for (const mr of openMrs) if (red.has(mr.source_branch) || red.has(`refs/merge-requests/${mr.iid}/head`)) mr.pipeline = "failed";
}

const state = buildState({
  now, boardIssue: BOARD, blockerIssue: BLOCKERS,
  mainlineHead: main?.commit?.id ?? null, lastMergeAt: main?.commit?.committed_date ?? null,
  objective: objective ? { verdict: objective.verdict, criteria: (objective.criteria ?? []).map((c) => ({ id: c.id, state: c.met === true || c.state === "met" ? "met" : "unmet", source: c.source })) } : null,
  openMrs: openMrs ?? undefined, openIssues: openIssues ?? undefined, closedIssues: closedIssues ?? [], recentMrs: recentMrs ?? [],
  board: parseBoard(board?.description),
}, classifyDiff);
// Self-healing CI: read the notes of each red cloud-lane MR (the attempt memory). Other lanes' red MRs
// need no read — they are routed back to their lane, never fixed here.
const notesByIid = new Map();
for (const mr of (openMrs ?? []).filter((m) => m.pipeline === "failed" && !m.draft && ["cloud", "cloud-worker"].includes(laneOfBranch(m.source_branch)))) {
  const notes = await gl(`/merge_requests/${mr.iid}/notes?sort=asc&per_page=100`);
  if (Array.isArray(notes)) notesByIid.set(mr.iid, notes.map((n) => n.body));
}
state.selfHeal = selfHeal(openMrs ?? [], notesByIid);
state.streams = workStreams(openIssues, openMrs, now);
state.readFailures = failed;

mkdirSync(OUT, { recursive: true });
const fp = createHash("sha256").update(JSON.stringify([state.work.map((w) => [w.source, w.ref, w.suggestedLane]), state.selfHeal.map((a) => [a.ref, a.action, a.head]), state.streams.map((r) => [r.lane, r.state, r.ref ?? null])])).digest("hex").slice(0, 16);
state.proposalFingerprint = fp;
const prevPath = join(OUT, "commander-state.json");
const prevFp = existsSync(prevPath) ? JSON.parse(readFileSync(prevPath, "utf8")).proposalFingerprint : null;
writeFileSync(prevPath, JSON.stringify(state, null, 2) + "\n");
const md = [renderMarkdown(state), ...renderStreams(state.streams), ...renderSelfHeal(state.selfHeal)].join("\n") + (failed.length ? `\n\n**Reads that failed (fields shown unknown):** ${failed.join("; ")}` : "") + `\n\n_proposal fingerprint ${fp}_`;
writeFileSync(join(OUT, "commander-summary.md"), md + "\n");
console.log(md);

// A fresh cloud session has no previous state file, so the board itself is the memory: the last
// commander note on #BOARD carries its fingerprint, and an unchanged list is never posted twice.
let boardFp = null;
if (POST && !prevFp) {
  const notes = await gl(`/issues/${BOARD}/notes?sort=desc&order_by=created_at&per_page=30`);
  const last = (notes ?? []).find((n) => typeof n.body === "string" && n.body.startsWith("**Cloud lane commander"));
  boardFp = last?.body.match(/proposal fingerprint ([0-9a-f]{16})/)?.[1] ?? null;
}
if (POST && fp !== (prevFp ?? boardFp) && (state.work.length || state.selfHeal.length || state.streams.length)) {
  const r = await gl(`/issues/${BOARD}/notes`, { method: "POST", body: JSON.stringify({ body: md }) });
  console.log(r ? `posted proposals to #${BOARD} (fingerprint ${fp})` : `post to #${BOARD} failed`);
} else if (POST) console.log(`proposals unchanged (fingerprint ${fp}); nothing posted`);
// An exhausted self-heal goes to the blocker register once per MR head, never every hour.
if (POST) for (const a of state.selfHeal.filter((x) => x.action === "escalate")) {
  const key = `Self-heal escalation ${a.ref} on ${a.head ?? "unknown"}`;
  const seen = await gl(`/issues/${BLOCKERS}/notes?sort=desc&per_page=50`);
  if (Array.isArray(seen) && !seen.some((n) => typeof n.body === "string" && n.body.startsWith(key)))
    await gl(`/issues/${BLOCKERS}/notes`, { method: "POST", body: JSON.stringify({ body: `${key} — ${a.reason}. Branch \`${a.branch}\`. Owner of the fix: the lane that opened it; the cloud lane stops retrying.` }) });
}
process.exit(failed.length ? 2 : 0);
