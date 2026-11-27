#!/usr/bin/env node
// cloud-build-queue.mjs — READ-ONLY lister of issues the cloud lane could be offered to build (#2638).
//
//   pnpm run cloud:queue                          (live: reads open issues, their comments and open PRs with `gh api`)
//   pnpm run cloud:queue -- --snapshot <file>     (offline: the same data as one JSON file; how the tests feed it)
//   pnpm run cloud:queue -- --json                (machine output)
//   node scripts/cloud-build-queue.mjs --self-test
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
// THE CLAIM COMMENT. Comments are not atomic, so a claim is decided AFTER the fact: post the
// claim, re-read the comments, and proceed only if `decideClaim` says `proceed` — the claim
// with the LOWEST comment id wins; every later claimer stands down and says so in a comment.
// A stand-down never releases anything, and a marker that does not parse holds the issue.
//
// FAIL-CLOSED. An issue this file cannot classify is "not offered: unreadable", never a
// candidate. Every decision is a pure function over data; the network lives in `fetchLive`.
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { isMainModule } from "./lib/is-main.mjs";

export const REPO = "DanFashauer/SignalGrid-Review-Hub";
/** The local brain's read bound for pinned sources, as #2638 states it. */
export const LOCAL_READ_BOUND_BYTES = 16000;
export const HOLD_LABELS = Object.freeze(["brain:hold", "owner:hold", "owner:reserved"]);
const STOP_LABEL = /^(privacy|permission)[:-]/i;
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

/**
 * Resolve the claim comments on one issue. The claim with the lowest comment id wins.
 * { state: "unclaimed" } | { state: "claimed", winner, later: [...] } | { state: "unreadable", why }
 */
export function resolveClaims(issue, comments) {
  if (!Number.isSafeInteger(issue) || !Array.isArray(comments)) return { state: "unreadable", why: "comments could not be read" };
  const claims = [];
  for (const c of comments) {
    if (!Number.isSafeInteger(c?.id) || c.id < 1) return { state: "unreadable", why: "a comment has no valid id" };
    const { malformed, markers } = parseMarkers(c.body);
    if (malformed) return { state: "unreadable", why: `comment ${c.id} carries a cloud-build marker that does not parse` };
    for (const m of markers) {
      if (m.issue !== issue) return { state: "unreadable", why: `comment ${c.id} carries a marker for #${m.issue}, not #${issue}` };
      if (m.kind === "claim") claims.push({ commentId: c.id, session: m.session, base: m.base });
    }
  }
  if (!claims.length) return { state: "unclaimed" };
  claims.sort((a, b) => a.commentId - b.commentId);
  return { state: "claimed", winner: claims[0], later: claims.slice(1) };
}

/**
 * What a session that has posted (or wants to post) a claim must do now.
 * proceed — this session holds the earliest claim
 * stand-down — another session's claim is earlier; `comment` is the stand-down to post
 * post-claim — nobody has claimed; `comment` is the claim to post, then re-read and call again
 * held — the claims cannot be read; do nothing
 */
export function decideClaim({ issue, comments, session, base }) {
  const r = resolveClaims(issue, comments);
  if (r.state === "unreadable") return { action: "held", why: r.why };
  if (r.state === "unclaimed") return { action: "post-claim", comment: formatClaimComment({ issue, session, base }) };
  if (r.winner.session === session) return { action: "proceed", winner: r.winner };
  const alreadyStoodDown = comments.some((c) => parseMarkers(c.body).markers
    .some((m) => m.kind === "standdown" && m.session === session && m.winner === r.winner.commentId));
  return {
    action: "stand-down",
    winner: r.winner,
    comment: alreadyStoodDown ? null : formatStandDownComment({ issue, session, winner: r.winner }),
    why: `claim comment ${r.winner.commentId} (session ${r.winner.session}) is earlier`,
  };
}

// ── classification ────────────────────────────────────────────────────────────────────────────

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

function linkedPulls(issue, pulls) {
  const ref = new RegExp(`#${issue}(?![0-9])`);
  const branch = new RegExp(`(^|[^0-9])${issue}([^0-9]|$)`);
  return pulls.filter((p) => ref.test(`${p.title ?? ""}\n${p.body ?? ""}`) || branch.test(p.headRef ?? "")).map((p) => p.number);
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
export function classifyIssue(issue, { pulls, sourceSizes = {}, bound = LOCAL_READ_BOUND_BYTES } = {}) {
  const n = Number.isSafeInteger(issue?.number) ? issue.number : null;
  if (!readable(issue) || !Array.isArray(pulls)) return { issue: n, verdict: "unreadable", stops: ["not offered: unreadable"] };
  const labels = new Set(issue.labels);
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

  const stops = [];
  for (const h of HOLD_LABELS) if (labels.has(h)) stops.push(`label ${h}`);
  for (const l of [...labels].sort()) if (STOP_LABEL.test(l)) stops.push(`privacy or permission stop: label ${l}`);
  if (STOP_TEXT.test(issue.body ?? "") || issue.comments.some((c) => STOP_TEXT.test(c.body))) stops.push("privacy or permission stop recorded in the issue");
  const prs = linkedPulls(n, pulls);
  if (prs.length) stops.push(`open PR already linked: ${prs.map((p) => `#${p}`).join(", ")}`);
  const claims = resolveClaims(n, issue.comments);
  if (claims.state === "unreadable") return { issue: n, verdict: "unreadable", reasons: unique, stops: [`not offered: unreadable (${claims.why})`] };
  if (claims.state === "claimed") stops.push(`claimed by comment ${claims.winner.commentId} (session ${claims.winner.session})`);
  const prose = issue.comments.filter((c) => !parseMarkers(c.body).markers.length && PROSE_CLAIM.test(c.body)).map((c) => c.id);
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
    noSignal: pick("no-signal").length,
  };
}

export function render(q) {
  if (!q.ok) return `cloud-build-queue: ${q.why}`;
  const lines = [`cloud-build-queue (read-only; claims nothing) — ${q.repository}`,
    `  ${q.candidates.length} candidate(s), ${q.refused.length} refused, ${q.noSignal} open issue(s) with no cloud signal`,
    "  A candidate is NOT authorized to build: whether a label alone authorizes a cloud build is an open owner decision (#2638)."];
  for (const c of q.candidates) lines.push(`  candidate #${c.issue}: ${c.reasons.join("; ")}`);
  for (const r of q.refused) lines.push(`  refused   #${r.issue ?? "?"}: ${r.stops.join("; ")}${r.reasons ? ` [signal: ${r.reasons.join("; ")}]` : ""}`);
  return lines.join("\n");
}

// ── network (CLI only) ────────────────────────────────────────────────────────────────────────

function gh(path) {
  const r = spawnSync("gh", ["api", "--paginate", "--slurp", path], { encoding: "utf8", maxBuffer: 256 << 20 });
  if (r.status !== 0) throw new Error(`gh api ${path} failed: ${(r.stderr || "").trim().slice(0, 200)}`);
  return JSON.parse(r.stdout).flat();
}

function sizeOf(sha, path) {
  const r = spawnSync("git", ["cat-file", "-s", `${sha}:${path}`], { encoding: "utf8" });
  if (r.status === 0 && /^\d+\s*$/.test(r.stdout)) return Number(r.stdout);
  try { return statSync(path).size; } catch { return null; } // pinned sha not fetched here: this checkout's copy, else unknown
}

export function fetchLive() {
  const rows = gh(`repos/${REPO}/issues?state=open&per_page=100`).filter((i) => !Object.hasOwn(i, "pull_request"));
  const pulls = gh(`repos/${REPO}/pulls?state=open&per_page=100`).map((p) => ({ number: p.number, title: p.title, body: p.body, headRef: p.head?.ref }));
  const sourceSizes = {};
  const issues = rows.map((i) => {
    const labels = (i.labels ?? []).map((l) => l?.name);
    const signal = labels.some((l) => l === "cloud:build" || l === "brain:ready");
    let comments = [];
    if (signal && i.comments > 0) {
      try { comments = gh(`repos/${REPO}/issues/${i.number}/comments?per_page=100`).map((c) => ({ id: c.id, body: c.body })); } catch { comments = null; }
    }
    if (labels.includes("brain:ready")) for (const s of pinnedSources(i.body)) sourceSizes[`${s.sha}:${s.path}`] ??= sizeOf(s.sha, s.path);
    return { number: i.number, state: i.state, labels, body: i.body ?? null, comments };
  });
  return { repository: REPO, issues, pulls, sourceSizes };
}

// ── self-test with planted defects ────────────────────────────────────────────────────────────

const B = "a".repeat(40);
const C = "b".repeat(40);
const fixture = () => ({
  repository: REPO,
  pulls: [{ number: 900, title: "Fix #12", body: "", headRef: "claude/x" }, { number: 901, title: "t", body: "", headRef: "claude/build-13-y" }],
  sourceSizes: { [`${B}:scripts/preflight.mjs`]: 119000, [`${B}:lib/small.ts`]: 100, [`${B}:docs/big.md`]: 20000 },
  issues: [
    { number: 10, state: "open", labels: ["cloud:build"], body: "", comments: [] },
    { number: 11, state: "open", labels: ["brain:ready", "brain:attempt-3"], body: "", comments: [] },
    { number: 12, state: "open", labels: ["cloud:build"], body: "", comments: [] },
    { number: 13, state: "open", labels: ["cloud:build"], body: "", comments: [] },
    { number: 14, state: "open", labels: ["cloud:build", "owner:hold"], body: "", comments: [] },
    { number: 15, state: "open", labels: ["brain:ready", "brain:attempt-3", "brain:hold"], body: "", comments: [] },
    { number: 16, state: "open", labels: ["cloud:build", "owner:reserved"], body: "", comments: [] },
    { number: 17, state: "open", labels: ["cloud:build"], body: "", comments: [{ id: 5, body: formatClaimComment({ issue: 17, session: "s-a", base: B }) }] },
    { number: 18, state: "open", labels: ["cloud:build"], body: "", comments: null },
    { number: 19, state: "open", labels: ["cloud:build"], body: "", comments: [{ id: 6, body: "<!-- signalgrid-cloud-build-claim/v1 issue=19 -->" }] },
    { number: 20, state: "open", labels: ["brain:ready"], body: `see https://github.com/${REPO}/blob/${B}/scripts/preflight.mjs`, comments: [] },
    { number: 21, state: "open", labels: ["brain:ready"], body: `see https://github.com/${REPO}/blob/${B}/lib/small.ts`, comments: [] },
    { number: 22, state: "open", labels: ["brain:ready"], body: `see https://github.com/${REPO}/blob/${B}/docs/big.md`, comments: [] },
    { number: 23, state: "open", labels: ["cloud:build", "privacy:stop"], body: "", comments: [] },
    { number: 24, state: "open", labels: ["cloud:build"], body: "", comments: [{ id: 7, body: "The artifact privacy review refused publication." }] },
    { number: 25, state: "open", labels: ["cloud:build"], body: "", comments: [{ id: 8, body: "Root claims this two-file task for a local build." }] },
    { number: 26, state: "open", labels: ["brain:ready"], body: "", comments: [] },
    { number: 27, state: "open", labels: ["cloud:build"], body: "", comments: [{ id: 9, body: "Local brain owns this bounded code task." }] },
    { number: 28, state: "open", labels: ["cloud:build"], body: "", comments: [{ id: 10, body: "The original input/job is now failed and readback-only; no replay." }] },
    { number: "x", state: "open", labels: ["cloud:build"], body: "", comments: [] },
  ],
});

const verdictOf = (q, n) => [...q.candidates, ...q.refused].find((r) => r.issue === n)?.verdict ?? "no-signal";

/** The assertions. Each returns null on success or a failure message. */
function suite(impl) {
  const fails = [];
  const check = (name, ok) => { if (!ok) fails.push(name); };
  const q = impl.buildQueue(fixture());
  check("queue builds", q.ok);
  if (!q.ok) return fails;
  check("candidates are exactly 10, 11, 20, 22", JSON.stringify(q.candidates.map((c) => c.issue)) === "[10,11,20,22]");
  check("cloud:build is a reason", q.candidates[0]?.reasons.includes("label cloud:build"));
  check("attempt 3 is a reason", q.candidates[1]?.reasons.includes("brain:ready at attempt 3"));
  check("over-bound source is a reason", q.candidates.find((c) => c.issue === 22)?.reasons.some((r) => r.includes("20000 bytes")));
  check("scripts/** source is a reason", q.candidates.find((c) => c.issue === 20)?.reasons.some((r) => r.includes("scripts/**")));
  check("in-bound source has no signal", verdictOf(q, 21) === "no-signal" && verdictOf(q, 26) === "no-signal");
  check("noSignal count is 2", q.noSignal === 2);
  for (const n of [12, 13]) check(`linked open PR refuses #${n}`, verdictOf(q, n) === "refused");
  for (const n of [14, 15, 16]) check(`held issue #${n} is refused`, verdictOf(q, n) === "refused");
  check("claimed issue #17 is refused", verdictOf(q, 17) === "refused");
  for (const n of [18, 19]) check(`unreadable issue #${n} is not offered`, verdictOf(q, n) === "unreadable"
    && q.refused.find((r) => r.issue === n).stops[0].startsWith("not offered: unreadable"));
  check("unreadable issue without a number is not offered", q.refused.some((r) => r.issue === null && r.verdict === "unreadable"));
  for (const n of [23, 24]) check(`privacy/permission stop refuses #${n}`, verdictOf(q, n) === "refused");
  for (const n of [25, 27]) check(`prose claim refuses #${n}`, verdictOf(q, n) === "refused");
  check("retained readback-only attempt refuses #28", verdictOf(q, 28) === "refused");
  // stable order: any permutation of the input gives byte-identical output
  const base = JSON.stringify(q);
  const f = fixture();
  for (let k = 0; k < 6; k++) {
    const shuffled = { ...f, issues: f.issues.map((x, i) => [((i + 1) * 7919 * (k + 3)) % 101, x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]) };
    check(`stable order under permutation ${k}`, JSON.stringify(impl.buildQueue(shuffled)) === base);
  }
  check("reversed input gives the same output", JSON.stringify(impl.buildQueue({ ...f, issues: [...f.issues].reverse() })) === base);
  check("wrong repository refused", impl.buildQueue({ ...f, repository: "x/y" }).ok === false);
  check("duplicate issue refused", impl.buildQueue({ ...f, issues: [f.issues[0], f.issues[0]] }).ok === false);
  check("missing pulls refused", impl.buildQueue({ ...f, pulls: undefined }).ok === false);
  return fails;
}

function claimSuite() {
  const fails = [];
  const check = (name, ok) => { if (!ok) fails.push(name); };
  const a = formatClaimComment({ issue: 40, session: "cloud-a", base: B });
  const b = formatClaimComment({ issue: 40, session: "cloud-b", base: C });
  check("claim round-trips", JSON.stringify(parseMarkers(a).markers) === JSON.stringify([{ kind: "claim", issue: 40, session: "cloud-a", base: B }]));
  check("unclaimed → post-claim with the exact format", (() => { const d = decideClaim({ issue: 40, comments: [], session: "cloud-a", base: B }); return d.action === "post-claim" && d.comment === a; })());
  // race: both claims posted; the lower comment id wins regardless of list order
  const race = [{ id: 300, body: b }, { id: 200, body: a }];
  const da = decideClaim({ issue: 40, comments: race, session: "cloud-a", base: B });
  const db = decideClaim({ issue: 40, comments: race, session: "cloud-b", base: C });
  check("race: earlier comment id proceeds", da.action === "proceed" && da.winner.commentId === 200);
  check("race: later claimer stands down", db.action === "stand-down" && db.winner.commentId === 200);
  check("race: stand-down says so", typeof db.comment === "string" && db.comment.includes("Standing down on #40") && db.comment.includes("comment 200"));
  check("stand-down parses", parseMarkers(db.comment).markers[0]?.kind === "standdown");
  const after = [...race, { id: 400, body: db.comment }];
  check("stand-down is not repeated", decideClaim({ issue: 40, comments: after, session: "cloud-b", base: C }).comment === null);
  check("stand-down releases nothing", decideClaim({ issue: 40, comments: after, session: "cloud-a", base: B }).action === "proceed");
  check("a third session also stands down", decideClaim({ issue: 40, comments: after, session: "cloud-c", base: B }).action === "stand-down");
  check("malformed marker holds", decideClaim({ issue: 40, comments: [{ id: 1, body: "<!-- signalgrid-cloud-build-claim/v1 issue=40 session=x -->" }], session: "cloud-a", base: B }).action === "held");
  check("marker for another issue holds", decideClaim({ issue: 41, comments: [{ id: 1, body: a }], session: "cloud-a", base: B }).action === "held");
  check("unreadable comments hold", decideClaim({ issue: 40, comments: null, session: "cloud-a", base: B }).action === "held");
  check("comment without id holds", decideClaim({ issue: 40, comments: [{ body: a }], session: "cloud-a", base: B }).action === "held");
  let threw = 0;
  for (const bad of [{ issue: 0, session: "a", base: B }, { issue: 1, session: "a b", base: B }, { issue: 1, session: "a", base: "abc" }]) {
    try { formatClaimComment(bad); } catch { threw++; }
  }
  check("claim format refuses bad fields", threw === 3);
  return fails;
}

/** Planted defects: each variant must make the suite fail, or the suite proves nothing. */
const DEFECTS = {
  "held issue offered": () => {
    const held = new Set(HOLD_LABELS);
    return { buildQueue: (s, o) => buildQueue({ ...s, issues: s.issues.map((i) => (Array.isArray(i?.labels) ? { ...i, labels: i.labels.filter((l) => !held.has(l)) } : i)) }, o) };
  },
  "already-claimed issue offered": () => ({
    buildQueue: (s, o) => buildQueue({ ...s, issues: s.issues.map((i) => (Array.isArray(i?.comments) ? { ...i, comments: i.comments.filter((c) => !String(c.body).includes("cloud-build-claim/v1 issue=17")) } : i)) }, o),
  }),
  "unreadable issue offered": () => ({
    buildQueue: (s, o) => {
      const q = buildQueue({ ...s, issues: s.issues.map((i) => (i && !Array.isArray(i.comments) ? { ...i, comments: [] } : i)) }, o);
      return q;
    },
  }),
  "unstable order": () => ({
    buildQueue: (s, o) => {
      const q = buildQueue(s, o);
      if (!q.ok) return q;
      const pos = new Map(s.issues.map((i, k) => [i?.number, k]));
      const inInput = (a, b) => (pos.get(a.issue) ?? 0) - (pos.get(b.issue) ?? 0);
      return { ...q, candidates: [...q.candidates].sort(inInput), refused: [...q.refused].sort(inInput) };
    },
  }),
};

export function selfTest() {
  const out = [];
  const real = [...suite({ buildQueue }), ...claimSuite()];
  for (const f of real) out.push(`FAIL real: ${f}`);
  for (const [name, make] of Object.entries(DEFECTS)) {
    const caught = suite(make()).length > 0;
    out.push(`${caught ? "ok  " : "FAIL"} planted defect "${name}" ${caught ? "fails the suite" : "was NOT caught"}`);
  }
  const failed = out.filter((l) => l.startsWith("FAIL"));
  out.push(failed.length ? `cloud-build-queue self-test: ${failed.length} failure(s)` : `cloud-build-queue self-test: all assertions green, ${Object.keys(DEFECTS).length}/${Object.keys(DEFECTS).length} planted defects caught`);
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
  return q.ok ? 0 : 2;
}

if (isMainModule(process.argv[1], import.meta.url)) process.exit(main(process.argv.slice(2)));
