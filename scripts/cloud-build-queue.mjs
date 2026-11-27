#!/usr/bin/env node
// cloud-build-queue.mjs — READ-ONLY lister of issues the cloud lane could be offered to build (#2638).
//
//   pnpm run cloud:queue                          (live: reads open issues, their comments and open PRs with `gh api`)
//   pnpm run cloud:queue -- --snapshot <file>     (offline: the same data as one JSON file; how the tests feed it)
//   pnpm run cloud:queue -- --json                (machine output)
//   node scripts/cloud-build-queue.mjs --self-test
//
// EXIT CODES: 0 listed, nothing unreadable · 3 listed, but at least one issue is "not offered:
// unreadable" (a caller checking only the code must not read that as a clean list) · 2 the issue
// data itself could not be read or has the wrong shape (nothing listed) · 1 self-test failed.
//
// WHY THIS EXISTS. The local brain refuses a task whose pinned sources exceed its read bound
// (16000 bytes, quoted in #2638) "left for the cloud lane", but nothing read that hand-off, so
// brain:ready issues sat. This file answers ONE question: which open issues carry a cloud
// signal, and which of those must NOT be built, and why. It claims nothing, writes nothing,
// comments on nothing and applies no label.
//
// IT IS NOT AN AUTHORIZATION. Whether a `cloud:build` label (or attempt-3) alone authorizes a
// cloud build is an OPEN OWNER DECISION: docs/LANE_COORDINATION.md still says a label is not a
// transfer. "candidate" below means "carries a signal and no stop was found", nothing more.
//
// RELATION TO `work-queue.mjs cloud-intake`. That report reads the atomic git-ref queue claims
// (`issue:N`). This one reads what lives on the issue itself — hold labels, claim comments,
// prose claims, privacy/permission stops, linked open PRs and pinned-source size. Run both;
// either one refusing is a refusal.
//
// THE CLAIM COMMENT IS NOT A LOCK. Comments are not atomic and can be deleted, so a claim is
// decided AFTER the fact: post the claim, re-read the comments, and continue only while
// `decideClaim` says `proceed` — the claim with the LOWEST comment id wins; every later claimer
// stands down and says so. A pure function cannot remember a comment that was deleted: if the
// winner's claim disappears, a later claimer reads `proceed` while the first may still be
// building. What it does guarantee: duplicate comment ids, two claims from one session, an
// unparsable marker and a stand-down whose claim is missing all HOLD the issue. What the claimer
// must do: re-read immediately before every push and before opening the PR, stand down if its own
// claim is not the earliest remaining, and check for a linked open PR (the first claimer's PR, once
// opened, refuses the issue here).
//
// FAIL-CLOSED. An issue this file cannot classify is "not offered: unreadable", never a
// candidate. Every decision is a pure function over data; the network lives in `fetchLive`.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isMainModule } from "./lib/is-main.mjs";

export const REPO = "DanFashauer/SignalGrid-Review-Hub";
/** The local brain's read bound for pinned sources, as #2638 states it. */
export const LOCAL_READ_BOUND_BYTES = 16000;
export const HOLD_LABELS = Object.freeze(["brain:hold", "owner:hold", "owner:reserved"]);
const STOP_LABEL = /^(privacy|permission)[:-]/;
const STOP_TEXT = /privacy review (?:refused|declined|stopped)|refused publication|permission (?:stop|denied|refused)|publication (?:refused|stopped)/i;
// Ownership language a lane or Root has used in prose. Conservative on purpose: a false match
// refuses (safe); a miss could let two lanes build one issue.
const PROSE_CLAIM = /\bclaims? this\b|\bqueue claim\b|\bI am handling\b|\breservation\b|\breassigns?\b|\baccepted this\b[^.]*\bintake\b|\bowns (?:the implementation|this)\b|\bkeep other writers off\b/i;
// A retained original attempt: the issue says not to replay it, so a rebuild needs a handoff first.
const RETAINED = /\breadback[- ]only\b|\bno replay\b/i;
const BLOB_URL = /https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/blob\/([0-9a-f]{40})\/([^\s)`'"<>#?]+)/g;

const CLAIM_TAG = "signalgrid-cloud-build-claim/v1";
const STAND_DOWN_TAG = "signalgrid-cloud-build-standdown/v1";
const MARKER = /<!--\s*(signalgrid-cloud-build-(?:claim|standdown)\/v\d+)\b([^>]*)-->/g;
const SESSION = /^[A-Za-z0-9._-]{1,80}$/;
const SHA40 = /^[0-9a-f]{40}$/;
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

// ── labels ────────────────────────────────────────────────────────────────────────────────────

// Look-alike letters a label could carry instead of Latin (Cyrillic and Greek).
const CONFUSABLE = { "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "у": "y", "х": "x", "і": "i", "ј": "j", "ѕ": "s", "ԁ": "d", "ӏ": "l", "һ": "h", "ο": "o", "α": "a", "ε": "e", "ι": "i", "ν": "v", "ρ": "p", "κ": "k", "τ": "t", "ɡ": "g", "ı": "i" };
/** Case-folded, trimmed, NFKC — the spelling a label is MATCHED by. */
export const normLabel = (s) => String(s).normalize("NFKC").trim().toLowerCase();
/** Normalised, accents stripped, look-alikes mapped, separators unified — for near-match only. */
export function skeleton(s) {
  return normLabel(s).normalize("NFKD").replace(/\p{M}/gu, "")
    .replace(/./gu, (c) => CONFUSABLE[c] ?? c).replace(/[\s_.\-/]+/g, ":").replace(/[^a-z0-9:]/g, "");
}
function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
}
/**
 * The hold stops one raw label raises. Exact → `label <hold>`; any other spelling that
 * normalises to, or skeleton-matches within 2 edits of, a hold label → "not offered".
 */
export function holdStops(raw) {
  const out = [];
  for (const h of HOLD_LABELS) {
    if (raw === h) out.push(`label ${h}`);
    else if (normLabel(raw) === h || skeleton(raw) === h || distance(skeleton(raw), h) <= 2) {
      out.push(`not offered: label ${JSON.stringify(raw)} resembles hold label ${h}`);
    }
  }
  return out;
}

// ── claim comments ────────────────────────────────────────────────────────────────────────────

/** The exact claim comment body. Throws on any field this file would itself refuse to parse. */
export function formatClaimComment({ issue, session, base }) {
  if (!Number.isSafeInteger(issue) || issue < 1) throw new Error("claim needs a positive issue number");
  if (typeof session !== "string" || !SESSION.test(session)) throw new Error("claim needs a session id matching [A-Za-z0-9._-]{1,80}");
  if (typeof base !== "string" || !SHA40.test(base)) throw new Error("claim needs the full 40-character base sha");
  return `<!-- ${CLAIM_TAG} issue=${issue} session=${session} base=${base} -->\n`
    + `Cloud build claim for #${issue}: session \`${session}\` from base \`${base}\`. `
    + `The earliest claim comment wins; a later claimer stands down. This claim does not decide whether a label authorizes a cloud build.`;
}

/** The comment a later claimer posts when it loses. */
export function formatStandDownComment({ issue, session, winner }) {
  if (!Number.isSafeInteger(issue) || issue < 1 || typeof session !== "string" || !SESSION.test(session)
    || !Number.isSafeInteger(winner?.commentId) || typeof winner?.session !== "string" || !SESSION.test(winner.session)) {
    throw new Error("stand-down needs the issue, this session and the winning claim");
  }
  return `<!-- ${STAND_DOWN_TAG} issue=${issue} session=${session} winner=${winner.commentId} -->\n`
    + `Standing down on #${issue}: an earlier claim (comment ${winner.commentId}, session \`${winner.session}\`) wins. Session \`${session}\` builds nothing here.`;
}

function fields(raw) {
  const out = {};
  for (const part of raw.trim().split(/\s+/).filter(Boolean)) {
    const m = /^([a-z]+)=(\S+)$/.exec(part);
    if (!m || Object.hasOwn(out, m[1])) return null;
    out[m[1]] = m[2];
  }
  return out;
}

/**
 * Every marker in one comment body. A body that contains the marker prefix but no parsable
 * marker yields { malformed: true }, which holds the issue.
 */
export function parseMarkers(body) {
  if (typeof body !== "string") return { malformed: true, markers: [] };
  const markers = [];
  let malformed = false;
  for (const m of body.matchAll(MARKER)) {
    const f = fields(m[2]);
    const issue = f && /^[1-9]\d*$/.test(f.issue ?? "") ? Number(f.issue) : null;
    if (m[1] === CLAIM_TAG && f && issue && SESSION.test(f.session ?? "") && SHA40.test(f.base ?? "") && Object.keys(f).length === 3) {
      markers.push({ kind: "claim", issue, session: f.session, base: f.base });
    } else if (m[1] === STAND_DOWN_TAG && f && issue && SESSION.test(f.session ?? "") && /^[1-9]\d*$/.test(f.winner ?? "") && Object.keys(f).length === 3) {
      markers.push({ kind: "standdown", issue, session: f.session, winner: Number(f.winner) });
    } else malformed = true;
  }
  if (!markers.length && body.includes("signalgrid-cloud-build-")) malformed = true;
  return { malformed, markers };
}
const stripMarkers = (body) => String(body).replace(MARKER, " ");

/** Orphan stand-downs: a stand-down whose winner claim is not among the claims read. Injectable for planted defects. */
export function orphanStandDowns(claims, standDowns) {
  const ids = new Set(claims.map((c) => c.commentId));
  return standDowns.filter((s) => !ids.has(s.winner));
}

/**
 * Resolve the claim comments on one issue. The claim with the lowest comment id wins.
 * { state: "unclaimed" } | { state: "claimed", winner, later } | { state: "held", why } | { state: "unreadable", why }
 */
export function resolveClaims(issue, comments, rules = RULES) {
  if (!Number.isSafeInteger(issue) || !Array.isArray(comments)) return { state: "unreadable", why: "comments could not be read" };
  const claims = [];
  const standDowns = [];
  const ids = new Set();
  for (const c of comments) {
    if (!Number.isSafeInteger(c?.id) || c.id < 1) return { state: "unreadable", why: "a comment has no valid id" };
    if (ids.has(c.id)) return { state: "unreadable", why: `comment id ${c.id} appears twice` };
    ids.add(c.id);
    const { malformed, markers } = parseMarkers(c.body);
    if (malformed) return { state: "unreadable", why: `comment ${c.id} carries a cloud-build marker that does not parse` };
    for (const m of markers) {
      if (m.issue !== issue) return { state: "unreadable", why: `comment ${c.id} carries a marker for #${m.issue}, not #${issue}` };
      if (m.kind === "claim") claims.push({ commentId: c.id, session: m.session, base: m.base });
      else standDowns.push({ commentId: c.id, session: m.session, winner: m.winner });
    }
  }
  const sessions = new Set();
  for (const c of claims) {
    if (sessions.has(c.session)) return { state: "unreadable", why: `session ${c.session} has more than one claim comment` };
    sessions.add(c.session);
  }
  const orphans = rules.orphanStandDowns(claims, standDowns);
  if (orphans.length) {
    return { state: "held", why: `stand-down in comment ${orphans.map((o) => o.commentId).join(", ")} answers a claim that is not present (comment ${orphans.map((o) => o.winner).join(", ")}); a stand-down releases nothing` };
  }
  if (!claims.length) return { state: "unclaimed" };
  claims.sort((a, b) => a.commentId - b.commentId);
  return { state: "claimed", winner: claims[0], later: claims.slice(1) };
}

/**
 * What a session that has posted (or wants to post) a claim must do now. NOT A LOCK (header).
 * proceed — this session holds the earliest claim still present; re-read before every push
 * stand-down — another session's claim is earlier; `comment` is the stand-down to post
 * post-claim — nobody has claimed; `comment` is the claim to post, then re-read and call again
 * held — the claims cannot be read, or a stand-down's claim is missing; do nothing
 */
export function decideClaim({ issue, comments, session, base }) {
  const r = resolveClaims(issue, comments);
  if (r.state === "unreadable" || r.state === "held") return { action: "held", why: r.why };
  if (r.state === "unclaimed") return { action: "post-claim", comment: formatClaimComment({ issue, session, base }) };
  if (r.winner.session === session) return { action: "proceed", winner: r.winner, note: "not a lock: re-read and call again immediately before every push" };
  const alreadyStoodDown = comments.some((c) => parseMarkers(c.body).markers
    .some((m) => m.kind === "standdown" && m.session === session && m.winner === r.winner.commentId));
  return {
    action: "stand-down",
    winner: r.winner,
    comment: alreadyStoodDown ? null : formatStandDownComment({ issue, session, winner: r.winner }),
    why: `claim comment ${r.winner.commentId} (session ${r.winner.session}) is earlier`,
  };
}

// ── pull requests ─────────────────────────────────────────────────────────────────────────────

/** The stated pull shape: { number: positive int, title: string, body: string|null, headRef: string }. */
export function readablePull(p) {
  return p !== null && typeof p === "object" && Number.isSafeInteger(p.number) && p.number > 0
    && typeof p.title === "string" && (p.body === null || typeof p.body === "string")
    && typeof p.headRef === "string" && p.headRef.length > 0;
}

/** Open PRs linking an issue: `#N`, `<repo>#N`, the issue URL, or the number in the head branch. Injectable. */
export function linkedPulls(issue, pulls, repo = REPO) {
  const text = new RegExp(`(?:^|[^\\w/])(?:${escape(repo)})?#${issue}(?![0-9])|github\\.com/${escape(repo)}/issues/${issue}(?![0-9])`, "i");
  const branch = new RegExp(`(^|[^0-9])${issue}([^0-9]|$)`);
  return pulls.filter((p) => text.test(`${p.title}\n${p.body ?? ""}`) || branch.test(p.headRef)).map((p) => p.number);
}

// ── classification ────────────────────────────────────────────────────────────────────────────

/** The production decision rules. `classifyIssue` takes them as a parameter so the self-test can plant defects in them. */
export const RULES = Object.freeze({ holdStops, linkedPulls, orphanStandDowns });

/** Pinned blob sources named in an issue body: [{ sha, path }], this repository only, deduplicated. */
export function pinnedSources(body, repo = REPO) {
  const seen = new Map();
  for (const m of String(body ?? "").matchAll(BLOB_URL)) {
    if (m[1].toLowerCase() !== repo.toLowerCase()) continue;
    const path = m[3].replace(/[.,;:]+$/, "");
    seen.set(`${m[2]}:${path}`, { sha: m[2], path });
  }
  return [...seen.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.sha < b.sha ? -1 : a.sha > b.sha ? 1 : 0));
}

function readable(issue) {
  return Number.isSafeInteger(issue?.number) && issue.number > 0
    && issue.state === "open"
    && Array.isArray(issue.labels) && issue.labels.every((l) => typeof l === "string" && l.trim())
    && (issue.body === null || typeof issue.body === "string")
    && Array.isArray(issue.comments)
    && issue.comments.every((c) => Number.isSafeInteger(c?.id) && typeof c.body === "string");
}

/**
 * Classify one open issue.
 * { issue, verdict: "candidate", reasons } | { issue, verdict: "refused", reasons, stops } |
 * { issue, verdict: "unreadable", stops } | { issue, verdict: "no-signal" }
 */
export function classifyIssue(issue, { pulls, sourceSizes = {}, bound = LOCAL_READ_BOUND_BYTES, rules = RULES } = {}) {
  const n = Number.isSafeInteger(issue?.number) ? issue.number : null;
  if (!readable(issue)) return { issue: n, verdict: "unreadable", stops: ["not offered: unreadable"] };
  const labels = new Set(issue.labels.map(normLabel));
  const reasons = [];
  if (labels.has("cloud:build")) reasons.push("label cloud:build");
  if (labels.has("brain:ready") && labels.has("brain:attempt-3")) reasons.push("brain:ready at attempt 3");
  if (labels.has("brain:ready")) {
    for (const s of pinnedSources(issue.body)) {
      const size = sourceSizes[`${s.sha}:${s.path}`];
      if (Number.isSafeInteger(size) && size > bound) reasons.push(`pinned source ${s.path} is ${size} bytes (> ${bound})`);
      if (s.path.startsWith("scripts/")) reasons.push(`pinned source ${s.path} is under scripts/**`);
    }
  }
  if (!reasons.length) return { issue: n, verdict: "no-signal" };
  const unique = [...new Set(reasons)];
  if (!Array.isArray(pulls) || !pulls.every(readablePull)) {
    return { issue: n, verdict: "unreadable", reasons: unique, stops: ["not offered: unreadable (the open PR list is not in the stated shape)"] };
  }

  const stops = [];
  for (const raw of [...issue.labels].sort()) stops.push(...rules.holdStops(raw));
  for (const l of [...labels].sort()) if (STOP_LABEL.test(l)) stops.push(`privacy or permission stop: label ${l}`);
  const texts = [issue.body ?? "", ...issue.comments.map((c) => c.body)];
  if (texts.some((t) => STOP_TEXT.test(t))) stops.push("privacy or permission stop recorded in the issue");
  const prs = rules.linkedPulls(n, pulls);
  if (prs.length) stops.push(`open PR already linked: ${prs.map((p) => `#${p}`).join(", ")}`);
  const claims = resolveClaims(n, issue.comments, rules);
  if (claims.state === "unreadable") return { issue: n, verdict: "unreadable", reasons: unique, stops: [`not offered: unreadable (${claims.why})`] };
  if (claims.state === "held") stops.push(`held: ${claims.why}`);
  if (claims.state === "claimed") stops.push(`claimed by comment ${claims.winner.commentId} (session ${claims.winner.session})`);
  if (PROSE_CLAIM.test(issue.body ?? "")) stops.push("prior claim or handling stated in the issue body (read it)");
  const prose = issue.comments.filter((c) => PROSE_CLAIM.test(stripMarkers(c.body))).map((c) => c.id);
  if (prose.length) stops.push(`prior claim or handling stated in comment ${prose.join(", ")} (read it)`);
  const retained = issue.comments.filter((c) => RETAINED.test(c.body)).map((c) => c.id);
  if (retained.length) stops.push(`original attempt retained readback-only in comment ${retained.join(", ")} (needs a handoff, not a replay)`);
  return stops.length ? { issue: n, verdict: "refused", reasons: unique, stops } : { issue: n, verdict: "candidate", reasons: unique };
}

/** The whole queue, in a stable order (issue number ascending) whatever the input order. */
export function buildQueue(snapshot, opts = {}) {
  if (snapshot?.repository !== REPO || !Array.isArray(snapshot.issues) || !Array.isArray(snapshot.pulls)) {
    return { ok: false, why: "expected { repository, issues, pulls } for this repository" };
  }
  const rows = snapshot.issues.map((i) => classifyIssue(i, { pulls: snapshot.pulls, sourceSizes: snapshot.sourceSizes ?? {}, ...opts }));
  const seen = new Set();
  for (const r of rows) {
    if (r.issue !== null && seen.has(r.issue)) return { ok: false, why: `issue #${r.issue} appears twice in the snapshot` };
    if (r.issue !== null) seen.add(r.issue);
  }
  const order = (a, b) => (a.issue ?? Infinity) - (b.issue ?? Infinity);
  const pick = (v) => rows.filter((r) => r.verdict === v).sort(order);
  return {
    ok: true,
    repository: REPO,
    candidates: pick("candidate"),
    refused: [...pick("refused"), ...pick("unreadable")].sort(order),
    unreadable: pick("unreadable").length,
    noSignal: pick("no-signal").length,
  };
}

export function render(q) {
  if (!q.ok) return `cloud-build-queue: ${q.why}`;
  const lines = [`cloud-build-queue (read-only; claims nothing) — ${q.repository}`,
    `  ${q.candidates.length} candidate(s), ${q.refused.length} refused (${q.unreadable} of them unreadable), ${q.noSignal} open issue(s) with no cloud signal`,
    "  A candidate is NOT authorized to build: whether a label alone authorizes a cloud build is an open owner decision (#2638)."];
  for (const c of q.candidates) lines.push(`  candidate #${c.issue}: ${c.reasons.join("; ")}`);
  for (const r of q.refused) lines.push(`  refused   #${r.issue ?? "?"}: ${r.stops.join("; ")}${r.reasons ? ` [signal: ${r.reasons.join("; ")}]` : ""}`);
  return lines.join("\n");
}

/** 0 clean, 3 when any listed issue is unreadable, 2 when the data itself was refused. */
export const exitCodeFor = (q) => (!q.ok ? 2 : q.unreadable > 0 ? 3 : 0);

// ── network (CLI only) ────────────────────────────────────────────────────────────────────────

function gh(path) {
  const r = spawnSync("gh", ["api", "--paginate", "--slurp", path], { encoding: "utf8", maxBuffer: 256 << 20 });
  if (r.status !== 0) throw new Error(`gh api ${path} failed: ${(r.stderr || "").trim().slice(0, 200)}`);
  return JSON.parse(r.stdout).flat();
}

/** The pinned blob's size, or null when this checkout cannot read that exact blob. Never another revision's size. */
function sizeOf(sha, path) {
  const r = spawnSync("git", ["cat-file", "-s", `${sha}:${path}`], { encoding: "utf8" });
  return r.status === 0 && /^\d+\s*$/.test(r.stdout) ? Number(r.stdout) : null;
}

export function fetchLive() {
  const rows = gh(`repos/${REPO}/issues?state=open&per_page=100`).filter((i) => !Object.hasOwn(i, "pull_request"));
  const pulls = gh(`repos/${REPO}/pulls?state=open&per_page=100`).map((p) => ({ number: p.number, title: p.title, body: p.body ?? null, headRef: p.head?.ref }));
  const sourceSizes = {};
  const issues = rows.map((i) => {
    const labels = (i.labels ?? []).map((l) => l?.name);
    const norm = labels.map((l) => (typeof l === "string" ? normLabel(l) : ""));
    const signal = norm.includes("cloud:build") || norm.includes("brain:ready");
    let comments = [];
    if (signal) {
      // Fetch whenever the issue carries a signal: a missing or non-integer count is unreadable, not zero.
      if (!Number.isSafeInteger(i.comments)) comments = null;
      else {
        try { comments = gh(`repos/${REPO}/issues/${i.number}/comments?per_page=100`).map((c) => ({ id: c.id, body: c.body })); } catch { comments = null; }
      }
    }
    if (norm.includes("brain:ready")) for (const s of pinnedSources(i.body)) sourceSizes[`${s.sha}:${s.path}`] ??= sizeOf(s.sha, s.path);
    return { number: i.number, state: i.state, labels, body: i.body ?? null, comments };
  });
  return { repository: REPO, issues, pulls, sourceSizes };
}

// ── self-test with planted defects ────────────────────────────────────────────────────────────

const B = "a".repeat(40);
const C = "b".repeat(40);
const pull = (number, title, headRef, body = "") => ({ number, title, body, headRef });
const open = (number, labels, extra = {}) => ({ number, state: "open", labels, body: "", comments: [], ...extra });
const fixture = () => ({
  repository: REPO,
  pulls: [
    pull(900, "Fix #12", "claude/x"),
    pull(901, "t", "claude/build-13-y"),
    pull(902, "t", "claude/z", `Closes https://github.com/${REPO}/issues/29`),
    pull(903, "t", "claude/w", `${REPO}#30`),
  ],
  sourceSizes: { [`${B}:scripts/preflight.mjs`]: 119000, [`${B}:lib/small.ts`]: 100, [`${B}:docs/big.md`]: 20000, [`${B}:docs/unknown.md`]: null },
  issues: [
    open(10, ["cloud:build"]),
    open(11, ["brain:ready", "brain:attempt-3"]),
    open(12, ["cloud:build"]),
    open(13, ["cloud:build"]),
    open(14, ["cloud:build", "owner:hold"]),
    open(15, ["brain:ready", "brain:attempt-3", "brain:hold"]),
    open(16, ["cloud:build", "owner:reserved"]),
    open(17, ["cloud:build"], { comments: [{ id: 5, body: formatClaimComment({ issue: 17, session: "s-a", base: B }) }] }),
    open(18, ["cloud:build"], { comments: null }),
    open(19, ["cloud:build"], { comments: [{ id: 6, body: "<!-- signalgrid-cloud-build-claim/v1 issue=19 -->" }] }),
    open(20, ["brain:ready"], { body: `see https://github.com/${REPO}/blob/${B}/scripts/preflight.mjs` }),
    open(21, ["brain:ready"], { body: `see https://github.com/${REPO}/blob/${B}/lib/small.ts` }),
    open(22, ["brain:ready"], { body: `see https://github.com/${REPO}/blob/${B}/docs/big.md` }),
    open(23, ["cloud:build", "privacy:stop"]),
    open(24, ["cloud:build"], { comments: [{ id: 7, body: "The artifact privacy review refused publication." }] }),
    open(25, ["cloud:build"], { comments: [{ id: 8, body: "Root claims this two-file task for a local build." }] }),
    open(26, ["brain:ready"]),
    open(27, ["cloud:build"], { comments: [{ id: 9, body: "Local brain owns this bounded code task." }] }),
    open(28, ["cloud:build"], { comments: [{ id: 10, body: "The original input/job is now failed and readback-only; no replay." }] }),
    open(29, ["cloud:build"]),
    open(30, ["cloud:build"]),
    open(31, ["Cloud:Build", "Owner:Hold"]),
    open(32, ["cloud:build", "BRAIN:HOLD"]),
    open(33, ["cloud:build", "owner:hold "]),
    open(34, ["cloud:build", "owner:hоld"]),
    open(35, ["cloud:build", "owner-reservd"]),
    open(36, ["cloud:build"], { comments: [{ id: 11, body: formatStandDownComment({ issue: 36, session: "s-b", winner: { commentId: 4, session: "s-a" } }) }] }),
    open(37, ["cloud:build"], { body: "I am handling this one." }),
    open(38, ["cloud:build"], { comments: [{ id: 12, body: `<!-- ${STAND_DOWN_TAG} issue=38 session=s-b winner=3 -->\nI am handling this instead.` }] }),
    open(39, ["brain:ready"], { body: `see https://github.com/${REPO}/blob/${B}/docs/unknown.md` }),
    open(40, ["cloud:build"], { comments: [{ id: 13, body: "a" }, { id: 13, body: "b" }] }),
    open(41, ["cloud:build"], { comments: [
      { id: 14, body: formatClaimComment({ issue: 41, session: "s-a", base: B }) },
      { id: 15, body: formatClaimComment({ issue: 41, session: "s-a", base: C }) }] }),
    open(42, ["cloud:build"], { state: "closed" }),
    { number: "x", state: "open", labels: ["cloud:build"], body: "", comments: [] },
  ],
});

const rowOf = (q, n) => [...q.candidates, ...q.refused].find((r) => r.issue === n) ?? { verdict: "no-signal", stops: [] };
const stopsOf = (q, n) => (rowOf(q, n).stops ?? []).join(" | ");

/** The assertions. Returns the names of the failed ones. Every refusal asserts its SPECIFIC reason. */
function suite(opts = {}) {
  const bq = activeBuild ?? buildQueue;
  const fails = [];
  const check = (name, ok) => { if (!ok) fails.push(name); };
  const q = bq(fixture(), opts);
  check("queue builds", q.ok);
  if (!q.ok) return fails;
  check("candidates are exactly 10, 11, 20, 22", JSON.stringify(q.candidates.map((c) => c.issue)) === "[10,11,20,22]");
  check("cloud:build is a reason", rowOf(q, 10).reasons?.includes("label cloud:build"));
  check("attempt 3 is a reason", rowOf(q, 11).reasons?.includes("brain:ready at attempt 3"));
  check("over-bound source is a reason", rowOf(q, 22).reasons?.some((r) => r.includes("20000 bytes")));
  check("scripts/** source is a reason", rowOf(q, 20).reasons?.some((r) => r.includes("scripts/**")));
  check("in-bound or unknown-size source has no signal", [21, 26, 39].every((n) => rowOf(q, n).verdict === "no-signal"));
  check("noSignal count is 3", q.noSignal === 3);
  check("#12 refused for its #N-linked PR", stopsOf(q, 12).includes("open PR already linked: #900"));
  check("#13 refused for its branch-linked PR", stopsOf(q, 13).includes("open PR already linked: #901"));
  check("#29 refused for its URL-linked PR", stopsOf(q, 29).includes("open PR already linked: #902"));
  check("#30 refused for its repo#N-linked PR", stopsOf(q, 30).includes("open PR already linked: #903"));
  check("#14 refused for owner:hold", stopsOf(q, 14).includes("label owner:hold"));
  check("#15 refused for brain:hold", stopsOf(q, 15).includes("label brain:hold"));
  check("#16 refused for owner:reserved", stopsOf(q, 16).includes("label owner:reserved"));
  check("#31 Owner:Hold resembles owner:hold (and Cloud:Build is a signal)", stopsOf(q, 31).includes('"Owner:Hold" resembles hold label owner:hold'));
  check("#32 BRAIN:HOLD resembles brain:hold", stopsOf(q, 32).includes('"BRAIN:HOLD" resembles hold label brain:hold'));
  check("#33 trailing space resembles owner:hold", stopsOf(q, 33).includes('"owner:hold " resembles hold label owner:hold'));
  check("#34 Cyrillic о resembles owner:hold", stopsOf(q, 34).includes("resembles hold label owner:hold"));
  check("#35 near-miss resembles owner:reserved", stopsOf(q, 35).includes("resembles hold label owner:reserved"));
  check("#17 refused for its claim comment", stopsOf(q, 17).includes("claimed by comment 5 (session s-a)"));
  check("#36 lone stand-down holds", stopsOf(q, 36).includes("held: stand-down in comment 11 answers a claim that is not present"));
  check("#38 prose beside a marker is still read", stopsOf(q, 38).includes("prior claim or handling stated in comment 12"));
  check("#37 prose in the body is read", stopsOf(q, 37).includes("prior claim or handling stated in the issue body"));
  check("#18 null comments not offered", rowOf(q, 18).verdict === "unreadable" && stopsOf(q, 18).startsWith("not offered: unreadable"));
  check("#19 malformed marker not offered", rowOf(q, 19).verdict === "unreadable" && stopsOf(q, 19).includes("does not parse"));
  check("#40 duplicate comment id not offered", rowOf(q, 40).verdict === "unreadable" && stopsOf(q, 40).includes("comment id 13 appears twice"));
  check("#41 two claims from one session not offered", rowOf(q, 41).verdict === "unreadable" && stopsOf(q, 41).includes("session s-a has more than one claim"));
  check("#42 closed issue not offered", rowOf(q, 42).verdict === "unreadable");
  check("issue without a number not offered", q.refused.some((r) => r.issue === null && r.verdict === "unreadable"));
  check("unreadable count is 6", q.unreadable === 6);
  check("#23 privacy label stop", stopsOf(q, 23).includes("privacy or permission stop: label privacy:stop"));
  check("#24 recorded privacy stop", stopsOf(q, 24).includes("privacy or permission stop recorded in the issue"));
  check("#25 prose claim", stopsOf(q, 25).includes("prior claim or handling stated in comment 8"));
  check("#27 ownership prose", stopsOf(q, 27).includes("prior claim or handling stated in comment 9"));
  check("#28 retained attempt", stopsOf(q, 28).includes("original attempt retained readback-only in comment 10"));
  // pulls of the wrong shape make every signalled issue unreadable, never "no linked PR"
  const f = fixture();
  for (const [name, bad] of [["REST shape", { number: 9, head: { ref: "claude/build-10-x" } }], ["gh --json shape", { number: 9, headRefName: "x" }], ["empty object", {}], ["null", null]]) {
    const qq = bq({ ...f, pulls: [...f.pulls, bad] }, opts);
    check(`pull of ${name} makes #10 unreadable`, qq.ok && rowOf(qq, 10).verdict === "unreadable" && stopsOf(qq, 10).includes("open PR list is not in the stated shape") && qq.candidates.length === 0);
  }
  // stable order: any permutation of the input gives byte-identical output
  const base = JSON.stringify(q);
  for (let k = 0; k < 6; k++) {
    const shuffled = { ...f, issues: f.issues.map((x, i) => [((i + 1) * 7919 * (k + 3)) % 101, x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]) };
    check(`stable order under permutation ${k}`, JSON.stringify(bq(shuffled, opts)) === base);
  }
  check("reversed input gives the same output", JSON.stringify(bq({ ...f, issues: [...f.issues].reverse() }, opts)) === base);
  check("wrong repository refused", bq({ ...f, repository: "x/y" }, opts).ok === false);
  check("duplicate issue refused", bq({ ...f, issues: [f.issues[0], f.issues[0]] }, opts).ok === false);
  check("missing pulls refused", bq({ ...f, pulls: undefined }, opts).ok === false);
  check("exit code 3 when anything is unreadable", exitCodeFor(q) === 3);
  check("exit code 0 when clean", exitCodeFor(bq({ ...f, issues: f.issues.slice(0, 2) }, opts)) === 0);
  check("exit code 2 when the data is refused", exitCodeFor(bq({ ...f, repository: "x/y" }, opts)) === 2);
  check("#263 / #2638 / #26380 do not collide", JSON.stringify(linkedPulls(2638, [pull(1, "#263 and #26380", "claude/26380")])) === "[]"
    && JSON.stringify(linkedPulls(2638, [pull(2, "see #2638", "x")])) === "[2]");
  return fails;
}

function claimSuite() {
  const fails = [];
  const check = (name, ok) => { if (!ok) fails.push(name); };
  const a = formatClaimComment({ issue: 40, session: "cloud-a", base: B });
  const b = formatClaimComment({ issue: 40, session: "cloud-b", base: C });
  check("claim round-trips", JSON.stringify(parseMarkers(a).markers) === JSON.stringify([{ kind: "claim", issue: 40, session: "cloud-a", base: B }]));
  check("unclaimed → post-claim with the exact format", (() => { const d = decideClaim({ issue: 40, comments: [], session: "cloud-a", base: B }); return d.action === "post-claim" && d.comment === a; })());
  const race = [{ id: 300, body: b }, { id: 200, body: a }];
  const da = decideClaim({ issue: 40, comments: race, session: "cloud-a", base: B });
  const db = decideClaim({ issue: 40, comments: race, session: "cloud-b", base: C });
  check("race: earlier comment id proceeds", da.action === "proceed" && da.winner.commentId === 200);
  check("race: proceed says it is not a lock", /not a lock/.test(da.note ?? ""));
  check("race: later claimer stands down", db.action === "stand-down" && db.winner.commentId === 200);
  check("race: stand-down says so", typeof db.comment === "string" && db.comment.includes("Standing down on #40") && db.comment.includes("comment 200"));
  check("stand-down parses", parseMarkers(db.comment).markers[0]?.kind === "standdown");
  const after = [...race, { id: 400, body: db.comment }];
  check("stand-down is not repeated", decideClaim({ issue: 40, comments: after, session: "cloud-b", base: C }).comment === null);
  check("stand-down releases nothing", decideClaim({ issue: 40, comments: after, session: "cloud-a", base: B }).action === "proceed");
  check("a third session also stands down", decideClaim({ issue: 40, comments: after, session: "cloud-c", base: B }).action === "stand-down");
  const deleted = after.filter((c) => c.id !== 200);
  const dd = decideClaim({ issue: 40, comments: deleted, session: "cloud-b", base: C });
  check("winner's claim deleted after a stand-down holds", dd.action === "held" && dd.why.includes("not present"));
  check("malformed marker holds", decideClaim({ issue: 40, comments: [{ id: 1, body: "<!-- signalgrid-cloud-build-claim/v1 issue=40 session=x -->" }], session: "cloud-a", base: B }).action === "held");
  check("marker for another issue holds", decideClaim({ issue: 41, comments: [{ id: 1, body: a }], session: "cloud-a", base: B }).action === "held");
  check("unreadable comments hold", decideClaim({ issue: 40, comments: null, session: "cloud-a", base: B }).action === "held");
  check("comment without id holds", decideClaim({ issue: 40, comments: [{ body: a }], session: "cloud-a", base: B }).action === "held");
  check("duplicate comment ids hold, whatever the order", [[{ id: 5, body: a }, { id: 5, body: b }], [{ id: 5, body: b }, { id: 5, body: a }]]
    .every((cs) => decideClaim({ issue: 40, comments: cs, session: "cloud-a", base: B }).action === "held"));
  check("one session claiming twice holds", decideClaim({ issue: 40, comments: [{ id: 5, body: a }, { id: 6, body: a }], session: "cloud-a", base: B }).action === "held");
  let threw = 0;
  for (const bad of [{ issue: 0, session: "a", base: B }, { issue: 1, session: "a b", base: B }, { issue: 1, session: "a", base: "abc" }]) {
    try { formatClaimComment(bad); } catch { threw++; }
  }
  check("claim format refuses bad fields", threw === 3);
  return fails;
}

/**
 * Planted defects. The first four perturb the queue's input or output; the last four replace a
 * production decision rule inside `classifyIssue`. Each must make the suite fail.
 */
const DEFECTS = {
  "held issue offered (hold labels stripped)": () => ({ wrap: (s) => ({ ...s, issues: s.issues.map((i) => (Array.isArray(i?.labels) ? { ...i, labels: i.labels.filter((l) => !holdStops(l).length) } : i)) }) }),
  "already-claimed issue offered (claim comment dropped)": () => ({ wrap: (s) => ({ ...s, issues: s.issues.map((i) => (Array.isArray(i?.comments) ? { ...i, comments: i.comments.filter((c) => !String(c?.body).includes("cloud-build-claim/v1 issue=17")) } : i)) }) }),
  "unreadable issue offered (null comments read as none)": () => ({ wrap: (s) => ({ ...s, issues: s.issues.map((i) => (i && i.comments === null ? { ...i, comments: [] } : i)) }) }),
  "unstable order (input order kept)": () => ({ reorder: true }),
  "rule: hold labels matched exactly only": () => ({ rules: { ...RULES, holdStops: (raw) => (HOLD_LABELS.includes(raw) ? [`label ${raw}`] : []) } }),
  "rule: linked PR by #N only": () => ({ rules: { ...RULES, linkedPulls: (n, pulls) => pulls.filter((p) => new RegExp(`#${n}(?![0-9])`).test(p.title)).map((p) => p.number) } }),
  "rule: linked PR ignored entirely": () => ({ rules: { ...RULES, linkedPulls: () => [] } }),
  "rule: stand-down without its claim ignored": () => ({ rules: { ...RULES, orphanStandDowns: () => [] } }),
};

function runWithDefect(defect) {
  const realBuild = buildQueue;
  const wrapped = (s, o) => {
    const q = realBuild(defect.wrap && s?.issues ? defect.wrap(s) : s, { ...o, ...(defect.rules ? { rules: defect.rules } : {}) });
    if (!defect.reorder || !q.ok) return q;
    const pos = new Map(s.issues.map((i, k) => [i?.number, k]));
    const inInput = (a, b) => (pos.get(a.issue) ?? 0) - (pos.get(b.issue) ?? 0);
    return { ...q, candidates: [...q.candidates].sort(inInput), refused: [...q.refused].sort(inInput) };
  };
  return suiteWith(wrapped);
}
// The suite runs against an injected queue builder so a defect can wrap it.
let activeBuild = null;
function suiteWith(build) { activeBuild = build; try { return suite(); } finally { activeBuild = null; } }

export function selfTest() {
  const out = [];
  const real = [...suiteWith(buildQueue), ...claimSuite()];
  for (const f of real) out.push(`FAIL real: ${f}`);
  for (const [name, make] of Object.entries(DEFECTS)) {
    const failed = runWithDefect(make());
    const caught = failed.length > 0;
    out.push(`${caught ? "ok  " : "FAIL"} planted defect "${name}" ${caught ? `fails the suite (${failed.length}; first: ${failed[0]})` : "was NOT caught"}`);
  }
  const failed = out.filter((l) => l.startsWith("FAIL"));
  const n = Object.keys(DEFECTS).length;
  out.push(failed.length ? `cloud-build-queue self-test: ${failed.length} failure(s)` : `cloud-build-queue self-test: all assertions green, ${n}/${n} planted defects caught`);
  return { ok: failed.length === 0, lines: out };
}

function main(argv) {
  if (argv.includes("--self-test")) {
    const r = selfTest();
    console.log(r.lines.join("\n"));
    return r.ok ? 0 : 1;
  }
  const i = argv.indexOf("--snapshot");
  let snapshot;
  try {
    snapshot = i >= 0 ? JSON.parse(readFileSync(argv[i + 1], "utf8")) : fetchLive();
  } catch (e) {
    console.error(`cloud-build-queue: could not read the issue data (${String(e.message ?? e).slice(0, 200)}); nothing listed`);
    return 2;
  }
  const q = buildQueue(snapshot);
  console.log(argv.includes("--json") ? JSON.stringify(q, null, 2) : render(q));
  return exitCodeFor(q);
}

if (isMainModule(process.argv[1], import.meta.url)) process.exit(main(process.argv.slice(2)));
