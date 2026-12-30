// commander-core.mjs — the cloud commander's pure core (owner direction 2026-12-13: "the brain and the
// dashboard as one commander: it sees everything, finds its own work, learns from what lands", run in the
// cloud; and, the same day: "No matter what the 🧠 is in control no matter the session or task/job or
// dashboard."). So this is the brain's EYES, not a second commander: it sees and PROPOSES, the brain
// (Second) decides and dispatches. Nothing here labels, assigns, merges or starts work; every work item
// leaves with status "proposed" and a suggestedLane the brain is free to ignore.
// One cycle turns a SNAPSHOT of GitLab + repo state into ONE picture, a ranked proposal list and the
// per-lane outcome record. cycle.mjs does the reading and writing; this file has no clock, no network and
// no randomness, so the same snapshot always yields the same answer.
//
// Fail-closed rules (golden rule 2):
//   - A field the snapshot could not read is reported "unknown", never as zero or healthy.
//   - A work item whose declared files the classifier marks owner-gated is never offered to an
//     autonomous lane: it is routed to "owner" with the matched rules, so it stops bouncing between lanes
//     (the #227 pattern: brain -> cloud:build -> brain:offload -> declined).
//   - A lane with too few landed outcomes is "unproven", never "trusted" (outcome-ledger's Wilson bound).
import { ledger, wilsonLower } from "./outcome-ledger.mjs";
import { evidenceTextVerdict } from "../check-cloud-evidence-head.mjs";

// Every live lane label on the board. An issue carrying only a label missing here would count as
// untriaged and be proposed again (Second review on !249).
export const LANE_LABELS = ["brain:ready", "brain:next", "brain:offload", "brain:failed", "brain:split", "codex:offload", "cloud:build", "mac-local", "claimed:second", "hands", "needs-breakdown", "triage:held", "idea"];

/** Reads a whole list, oldest first. `getAfter(time)` returns the next `perPage` rows created at or after
 *  `time` (null for the first call), or null when the read failed. Each call starts from the last row seen, not
 *  from a page number, so an issue that closes between two calls cannot push another one out of view. A failed
 *  read, or a list that does not end, returns null: a part is never shown as the whole. */
export async function readAll(getAfter, { perPage = 100, maxReads = 20 } = {}) {
  const seen = new Map();
  let after = null;
  for (let read = 0; read < maxReads; read++) {
    const rows = await getAfter(after);
    if (!Array.isArray(rows)) return null;
    const before = seen.size;
    for (const row of rows) seen.set(row.iid, row);
    if (rows.length < perPage) return [...seen.values()];
    if (seen.size === before) return null;
    after = rows.at(-1).created_at;
  }
  return null;
}

/** True when this merge request's checks failed and nothing newer clears that. A pipeline on the merge
 *  request's own ref runs every check, so its pass clears any older failure. One started by hand on the branch
 *  runs a single job, so its pass clears only a branch failure. Unknown never clears: an unread `passed` list or
 *  a pass without an id counts for nothing, and a failure without an id stays. */
export function isRed(mr, failed, passed) {
  const own = `refs/merge-requests/${mr.iid}/head`;
  const newest = (rows, ref, noId) => Math.max(0, ...(rows ?? []).filter((p) => p.ref === ref).map((p) => (Number.isFinite(p.id) ? p.id : noId)));
  const fullPass = newest(passed, own, 0);
  return newest(failed, own, Infinity) > fullPass
    || newest(failed, mr.source_branch, Infinity) > Math.max(fullPass, newest(passed, mr.source_branch, 0));
}

/**
 * Why an --out directory is refused, or null when it is fine. The state files must land OUTSIDE the
 * checkout: the checkout root itself and anything under it are refused (paths compared after resolve).
 */
export function outDirRefusal(out, repoRoot, resolvePath) {
  if (typeof out !== "string" || out === "") return "--out <dir> is required";
  const abs = resolvePath(out), root = resolvePath(repoRoot);
  if (abs === root || abs.startsWith(root.endsWith("/") ? root : root + "/")) return "--out must be outside the checkout";
  return null;
}
const HOUR = 3600_000;

/** Lane that produced an MR, from its source branch. Unknown prefixes and stream/ suffixes are "other", never a trusted lane. */
export function laneOfBranch(branch) {
  if (typeof branch !== "string") return "other";
  if (branch.startsWith("brain/")) return "brain";
  if (branch.startsWith("claude/offload-")) return "cloud-worker";
  if (branch.startsWith("claude/")) return "cloud";
  if (branch.startsWith("codex/")) return "codex";
  if (branch.startsWith("second/")) return "second";
  // Session work-stream branches (#485): stream/<n>-local-codex is Codex, stream/<n>-mac and
  // stream/<n>-mac-local are the Mac. Any other stream/ suffix stays "other".
  const stream = branch.match(/^stream\/\d+-(local-codex|mac|mac-local)$/);
  if (stream) return stream[1] === "local-codex" ? "codex" : "mac";
  return "other";
}

/** Repo-relative file paths an issue declares, from backticked spans that look like paths. */
export function declaredPaths(text) {
  if (typeof text !== "string") return [];
  const out = new Set();
  for (const m of text.matchAll(/`([^`\s]+)`/g)) {
    const p = m[1].replace(/^\.\//, "").replace(/[:#].*$/, "");
    if (/^[\w.@-]+(\/[\w.@-]+)+$/.test(p) || /^[\w-]+\.(m?[jt]s|json|md|ya?ml|swift|sh)$/.test(p)) out.add(p);
  }
  return [...out].sort();
}

/**
 * The issue a lane branch was built for: claude/offload-351 -> 351, claude/227-proof-reason -> 227,
 * and session work streams stream/<n>-<lane> (#484): stream/382-local-codex -> 382, stream/256-mac -> 256.
 * A stream name without a number and a lane suffix (stream/x-mac, stream/382, a sub-path) names no issue: null.
 */
export function issueOfBranch(branch) {
  if (typeof branch !== "string") return null;
  const m = branch.match(/^(?:claude|codex|brain|cloud|second)\/(?:offload-)?(\d+)(?:-|$)/)
    ?? branch.match(/^stream\/(\d+)-[a-z0-9]+(?:-[a-z0-9]+)*$/);
  return m ? Number(m[1]) : null;
}

// The acceptance-criteria label: a heading or a bold label, as issues write it by hand ("## Acceptance criteria",
// "**Acceptance criteria.**", "**Acceptance criteria (3):**"). The section runs to the next heading or bold label.
const CRITERIA_LABEL = /^\s*(?:#{1,6}\s*|\*\*\s*)acceptance criteria\b/i;
const SECTION_END = /^\s*(?:#{1,6}\s|\*\*)/;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*\S)\s*$/;
const collapse = (s) => s.replace(/\s+/g, " ").trim();
/** An MR description as one whitespace-collapsed string, with blockquote markers removed so a quoted item still matches. */
const unquote = (s) => collapse(s.split("\n").map((l) => l.replace(/^\s*(?:>\s?)+/, "")).join("\n"));

/**
 * The list items of an issue's acceptance-criteria section, in order; [] when there is no such section or
 * no description. A wrapped item's continuation lines (no blank line between) belong to that item.
 */
export function acceptanceCriteria(text) {
  if (typeof text !== "string") return [];
  const lines = text.split("\n");
  const at = lines.findIndex((l) => CRITERIA_LABEL.test(l));
  if (at < 0) return [];
  const items = [];
  let open = false; // the previous line was part of an item, so a plain line continues it
  for (const line of lines.slice(at + 1)) {
    if (SECTION_END.test(line)) break;
    const m = LIST_ITEM.exec(line);
    if (m) { items.push(m[1]); open = true; }
    else if (!line.trim()) open = false;
    else if (open) items[items.length - 1] += ` ${line.trim()}`;
  }
  return items.map(collapse).filter(Boolean);
}

/**
 * The acceptance criteria of an issue that an MR description does not quote verbatim, in order (#504, L84).
 * Matching is whitespace-collapsed with blockquote markers removed, so a "> " quote wrapped over lines counts.
 * Fail closed: a missing or non-string MR description quotes nothing, so every criterion is returned; an
 * issue with no criteria section returns [] (nothing to quote). Pure: a builder can run it on its MR body
 * before opening the MR, and findWork's criteria-missing check (3e) uses the same answer.
 */
export function unquotedCriteria(issueDescription, mrDescription) {
  const criteria = acceptanceCriteria(issueDescription);
  const quoted = typeof mrDescription === "string" ? unquote(mrDescription) : null;
  return criteria.filter((c) => quoted === null || !quoted.includes(collapse(c)));
}

/** The "Declared paths" section of a ticket (heading or bold label, to the next one); "" when there is none. */
function declaredSection(text) {
  const lines = typeof text === "string" ? text.split("\n") : [];
  const at = lines.findIndex((l) => /^\s*(?:#{1,6}\s*|\*\*\s*)declared paths\b/i.test(l));
  if (at < 0) return "";
  const end = lines.findIndex((l, i) => i > at && SECTION_END.test(l));
  return lines.slice(at, end < 0 ? undefined : end).join("\n");
}

/** True when the work plausibly needs the Mac itself: native code, Mac scripts, macOS signals, Xcode/simulator. */
export function needsMac(issue, paths) {
  if (paths.some((p) => /^native\//.test(p) || /^scripts\/mac\//.test(p) || /\.swift$/.test(p) || /macos/i.test(p))) return true;
  return /\b(xcode|xcodebuild|simulator|simctl|macos|launchd|on the mac|mac-only|keychain)\b/i.test(`${issue.title ?? ""} ${issue.description ?? ""}`);
}

/**
 * Outcome rows from MRs: merged = completed, closed without merge = failed. Open MRs are not outcomes.
 * The kind is the producing lane, so the ledger answers "which lane lands its work".
 */
export function outcomeRows(mrs) {
  const rows = [];
  for (const mr of mrs ?? []) {
    const status = mr.state === "merged" ? "completed" : mr.state === "closed" ? "failed" : null;
    if (status) rows.push({ kind: "mr", provider: laneOfBranch(mr.source_branch), status });
  }
  return rows;
}

/** Per-lane landing record: successes, trials, Wilson lower bound, and a verdict against the bar. */
export function learn(mrs, bar = 0.8) {
  const cells = ledger(outcomeRows(mrs));
  const lanes = [];
  for (const c of cells.values()) {
    const lower = wilsonLower(c.successes, c.trials);
    lanes.push({ lane: c.provider, landed: c.successes, closed: c.trials - c.successes, trials: c.trials, lowerBound: Math.round(lower * 1000) / 1000, verdict: lower >= bar ? "trusted" : "unproven" });
  }
  return lanes.sort((a, b) => a.lane.localeCompare(b.lane));
}

/**
 * Find work for the brain to decide on. Each item: { source, ref, title, suggestedLane, reason, priority,
 * status: "proposed", decidedBy: "brain" }. Lower priority number = sooner.
 * `classify` is check-owner-gated-surfaces' classifyDiff (injected so the core stays pure and testable).
 */
export function findWork(snap, classify) {
  const now = snap.now;
  const work = [];
  const age = (t) => (now - Date.parse(t)) / HOUR;

  // 1. Objective criteria the repo itself says are unmet (docs/agent/objective-state.json, DR-056).
  for (const c of snap.objective?.criteria ?? []) {
    if (c.state === "unmet") work.push({ source: "objective", ref: c.id, title: `Objective criterion unmet: ${c.id}`, lane: "second", reason: `objective-state verdict ${snap.objective.verdict}; source ${c.source ?? "unknown"}`, priority: 1 });
  }

  // 2. Open MRs whose pipeline failed and nobody has touched for 12 h: back to the lane that made them.
  for (const mr of snap.openMrs ?? []) {
    if (mr.draft) continue;
    if (mr.pipeline === "failed" && age(mr.updated_at) >= 12) {
      work.push({ source: "mr-failed", ref: `!${mr.iid}`, title: mr.title, lane: laneOfBranch(mr.source_branch), reason: `pipeline failed, untouched ${Math.floor(age(mr.updated_at))} h`, priority: 2 });
    }
  }

  // 3. Lane-labelled issues routed to an autonomous lane whose declared files are owner-gated.
  //    These are the ones that bounce; route them to the owner once, with the rule that matched.
  for (const is of snap.openIssues ?? []) {
    const labels = is.labels ?? [];
    const autonomous = labels.some((l) => l === "brain:ready" || l === "brain:next" || l === "brain:offload" || l === "codex:offload");
    if (!autonomous) continue;
    const paths = declaredPaths(is.description);
    if (!paths.length) continue;
    const cls = classify(paths);
    if (cls.tier !== "autonomous") {
      const cats = [...new Set(cls.matched.map((m) => m.category))].join(", ");
      work.push({ source: "misrouted", ref: `#${is.iid}`, title: is.title, lane: "owner", reason: `labelled ${labels.filter((l) => LANE_LABELS.includes(l)).join(", ")} but touches ${cats} (${cls.matched[0].file})`, priority: 3 });
    }
  }

  // 3b. Owner, 2026-12-13: the Mac does one job at a time, so its slot is for work that needs the Mac.
  //     A brain:ready / brain:next issue whose declared files are all autonomous-tier AND none needs the
  //     Mac is proposed for a small cloud session (brain:offload). No declared paths = unknown: not proposed,
  //     the brain keeps deciding (an unknown never moves work off the Mac on a guess).
  for (const is of snap.openIssues ?? []) {
    const labels = is.labels ?? [];
    if (!labels.some((l) => l === "brain:ready" || l === "brain:next")) continue;
    if (labels.includes("brain:offload")) continue;
    const paths = declaredPaths(is.description);
    if (!paths.length || needsMac(is, paths)) continue;
    if (classify(paths).tier !== "autonomous") continue;
    work.push({ source: "offloadable", ref: `#${is.iid}`, title: is.title, lane: "cloud-worker", reason: `holds the Mac slot (${labels.filter((l) => l.startsWith("brain:")).join(", ")}) but needs no Mac: ${paths.length} autonomous file(s), suggest brain:offload`, priority: 3 });
  }

  // 3c. Done but still open: an open issue whose own branch (claude/offload-<n>, <lane>/<n>-…) has a merged MR.
  //     The board reads busier than it is and workers keep skipping it; the brain closes or re-opens the work.
  const mergedFor = new Map();
  for (const mr of snap.recentMrs ?? []) {
    if (mr.state !== "merged") continue;
    const n = issueOfBranch(mr.source_branch);
    if (n !== null) mergedFor.set(n, mr.iid);
  }
  for (const is of snap.openIssues ?? []) {
    if (!mergedFor.has(is.iid)) continue;
    work.push({ source: "done-open", ref: `#${is.iid}`, title: is.title, lane: "second", reason: `its MR !${mergedFor.get(is.iid)} merged; close it or say what is left`, priority: 2 });
  }

  // 3d. Before the merge, not after it: an open MR whose branch names issue N but whose description has no
  //     `Closes #N` line would merge and leave N open (3c then only catches it afterwards). Back to the lane
  //     that made it. A missing or non-string description counts as missing (fail closed); branches with no
  //     issue number (brain/job-*) are skipped, exactly as 3c does.
  for (const mr of snap.openMrs ?? []) {
    const n = issueOfBranch(mr.source_branch);
    if (n === null) continue;
    const closes = new RegExp(`\\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\\s+#${n}\\b`, "i");
    if (typeof mr.description === "string" && closes.test(mr.description)) continue;
    work.push({ source: "closes-missing", ref: `!${mr.iid}`, title: mr.title, lane: laneOfBranch(mr.source_branch), reason: `branch names #${n} but the description has no \`Closes #${n}\` line; add it or GitLab leaves #${n} open after merge`, priority: 2 });
  }

  // 3e. Next to 3d (#502, LESSONS L84): an open MR whose branch names issue N must quote every item of N's
  //     acceptance-criteria section verbatim, or the review tick cannot check the diff against what was
  //     asked and holds it for a hand review. Back to the lane that made it, before the review. A missing
  //     or non-string description counts as missing (fail closed, as 3d). An issue with no criteria
  //     section, or one not in the snapshot, is skipped: there is nothing to quote.
  const openById = new Map((snap.openIssues ?? []).map((is) => [is.iid, is]));
  for (const mr of snap.openMrs ?? []) {
    const n = issueOfBranch(mr.source_branch);
    if (n === null || !openById.has(n)) continue;
    const criteria = acceptanceCriteria(openById.get(n).description);
    const unquoted = new Set(unquotedCriteria(openById.get(n).description, mr.description));
    const missing = criteria.map((c, i) => (unquoted.has(c) ? i + 1 : null)).filter((k) => k !== null);
    if (!missing.length) continue;
    work.push({ source: "criteria-missing", ref: `!${mr.iid}`, title: mr.title, lane: laneOfBranch(mr.source_branch), reason: `description does not quote acceptance ${missing.length === 1 ? "criterion" : "criteria"} ${missing.join(", ")} of #${n} verbatim (LESSONS L84)`, priority: 2 });
  }

  // 3f. Two open MRs whose branches name the same issue N build the same work twice (#529: !206 and !364 for
  //     #296). Keep the most recently updated one and propose each other one to Second to close or hand off.
  //     A missing or unparseable updated_at counts as older (fail closed: the MR that shows it is alive is the
  //     one kept); on a tie the lower iid is the duplicate. Nothing is closed or relabelled; like 3c-3e, it
  //     only proposes. Branches that name no issue (brain/job-*) are skipped.
  const byIssue = new Map();
  for (const mr of snap.openMrs ?? []) {
    const n = issueOfBranch(mr.source_branch);
    if (n === null) continue;
    if (!byIssue.has(n)) byIssue.set(n, []);
    byIssue.get(n).push(mr);
  }
  const updatedMs = (mr) => { const t = typeof mr.updated_at === "string" ? Date.parse(mr.updated_at) : NaN; return Number.isFinite(t) ? t : -Infinity; };
  for (const [n, mrs] of byIssue) {
    if (mrs.length < 2) continue;
    const ranked = [...mrs].sort((a, b) => updatedMs(b) - updatedMs(a) || b.iid - a.iid);
    const keep = ranked[0];
    for (const mr of ranked.slice(1)) {
      work.push({ source: "duplicate-mr", ref: `!${mr.iid}`, title: mr.title, lane: "second", reason: `also builds #${n}, as !${keep.iid} (updated later); keep one, close or hand off the other`, priority: 2 });
    }
  }

  // 3g. Before anyone builds it (#735): a ticket that declares a new doc or script test without the path its
  //     preflight gate needs can only end in a stuck draft. Only the "Declared paths" section counts, and only
  //     files marked "(new)": findWork cannot see the tree, so an unmarked new file is missed.
  for (const is of snap.openIssues ?? []) {
    if (!(is.labels ?? []).some((l) => l === "brain:ready" || l === "brain:next" || l === "brain:offload" || l === "codex:offload")) continue;
    const section = declaredSection(is.description);
    const declared = declaredPaths(section);
    const indexed = declared.includes("docs/INDEX.md") || declared.includes("README.md");
    const gaps = [];
    for (const [, path] of section.matchAll(/`(?:\.\/)?([^`\s]+)`[ \t]*\(new\b/gi)) {
      if (!indexed && /^docs\/.+\.md$/.test(path)) gaps.push(`new ${path} needs docs/INDEX.md (or README.md) declared`);
      if (/^scripts\/[^/]+\.test\.mjs$/.test(path)) gaps.push(`new ${path} belongs under scripts/lib/`);
    }
    if (gaps.length) work.push({ source: "paths-incomplete", ref: `#${is.iid}`, title: is.title, lane: "second", reason: gaps.join("; "), priority: 2 });
  }

  // 4. Open issues with no lane label at all: nobody will ever pick them up.
  for (const is of snap.openIssues ?? []) {
    const labels = is.labels ?? [];
    // Board lane/state labels triage an issue too; kept out of LANE_LABELS so they do not feed "misrouted".
    if (labels.some((l) => LANE_LABELS.includes(l) || l.startsWith("lane:") || l === "doing" || l === "blocked-on-dan")) continue;
    if (is.iid === snap.boardIssue || is.iid === snap.blockerIssue) continue;
    work.push({ source: "untriaged", ref: `#${is.iid}`, title: is.title, lane: "second", reason: `no lane label, open ${Math.floor(age(is.created_at) / 24)} d`, priority: 4 });
  }

  for (const w of work) { w.suggestedLane = w.lane; delete w.lane; w.status = "proposed"; w.decidedBy = "brain"; }
  return work.sort((a, b) => a.priority - b.priority || a.ref.localeCompare(b.ref, "en", { numeric: true }));
}

/** The area of the code a task touches: two segments under artifacts/, lib/, scripts/, native/, docs/; else one. */
export function areaOf(paths) {
  const p = [...(paths ?? [])].sort()[0];
  if (!p) return null;
  const seg = p.split("/");
  if (seg.length === 1) return "(root)";
  return ["artifacts", "lib", "scripts", "native", "docs"].includes(seg[0]) && seg.length > 2 ? `${seg[0]}/${seg[1]}` : seg[0];
}

/**
 * Landing record per (area, lane): which lane lands which kind of work. An MR's area comes from the issue
 * its branch was built for (issueOfBranch), read from any issue the snapshot has, open or closed. An MR
 * with no traceable issue or no declared paths teaches nothing about areas (it still counts per lane).
 */
export function learnByArea(mrs, issues) {
  const byIid = new Map((issues ?? []).map((i) => [i.iid, i]));
  const rows = [];
  for (const mr of mrs ?? []) {
    const status = mr.state === "merged" ? "completed" : mr.state === "closed" ? "failed" : null;
    if (!status) continue;
    const is = byIid.get(issueOfBranch(mr.source_branch));
    const area = is ? areaOf(declaredPaths(is.description)) : null;
    if (area) rows.push({ kind: area, provider: laneOfBranch(mr.source_branch), status });
  }
  return ledger(rows);
}

// FNV-1a bucket of a ref, 0..99: exploration is reproducible, never random (golden rule 2).
function bucket(id) {
  let h = 0x811c9dc5;
  for (const ch of String(id)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h % 100;
}

const BUILD_LANES = ["cloud-worker", "codex"]; // lanes that take work which needs no Mac (owner, 2026-12-13)
const MIN_AREA_TRIALS = 3;

/**
 * Route one proposal by what has landed. Candidates are the lanes that may take it; each is scored by
 * the Wilson lower bound of its landing record in this area, or, with fewer than MIN_AREA_TRIALS there,
 * across all its work. The best wins; EXPLORE percent of refs (by stable hash) go to the runner-up so an
 * unproven lane keeps earning a record. Equal scores keep the candidate order (cloud workers first).
 * The answer is still a proposal: the brain decides.
 */
export function routeByLearning(item, area, areaCells, laneCells, { candidates = BUILD_LANES, explorePercent = 10 } = {}) {
  const scored = candidates.map((lane, order) => {
    const a = area ? areaCells.get(`${area}\t${lane}`) : null;
    const useArea = a && a.trials >= MIN_AREA_TRIALS;
    const c = useArea ? a : laneCells.get(`mr\t${lane}`);
    const lower = c ? wilsonLower(c.successes, c.trials) : 0;
    return { lane, order, scope: useArea ? `area ${area}` : "all work", landed: c?.successes ?? 0, trials: c?.trials ?? 0, lower: Math.round(lower * 1000) / 1000 };
  }).sort((x, y) => y.lower - x.lower || x.order - y.order);
  const explore = scored.length > 1 && bucket(item.ref) < explorePercent;
  const pick = explore ? scored[1] : scored[0];
  const why = (s) => `${s.lane} ${s.landed}/${s.trials} (${s.scope}, lower ${s.lower.toFixed(2)})`;
  return { lane: pick.lane, explore, candidates: scored.map(({ order, ...s }) => s), reason: explore ? `exploring ${why(pick)} over ${why(scored[0])}` : `learned: ${scored.map(why).join(" vs ")}` };
}

// Board rows (#365): a lane label says who holds an issue, a state label says where it stands.
const LANE_ROW = /^(lane:|brain:)|^(codex:offload|hands|mac-local)$/;
const STATE_ROW = /^(doing|blocked-on-dan|needs-breakdown)$/;

/** Open issues per lane and state label; an issue with no lane label also counts under "none". Unread is "unknown", never zeros. */
export function boardByLabel(openIssues) {
  if (!Array.isArray(openIssues)) return "unknown";
  const refs = new Map();
  for (const is of openIssues) {
    const labels = is.labels ?? [];
    const keys = labels.filter((l) => LANE_ROW.test(l) || STATE_ROW.test(l));
    if (!labels.some((l) => LANE_ROW.test(l))) keys.push("none");
    for (const k of keys) refs.set(k, [...(refs.get(k) ?? []), `#${is.iid}`]);
  }
  const rows = Object.fromEntries([...refs].sort(([a], [b]) => a.localeCompare(b, "en")).map(([k, v]) => [k, { count: v.length, refs: v }]));
  return { read: openIssues.length, rows };
}

/** The one picture. Every field the snapshot lacks is "unknown". */
export function buildState(snap, classify) {
  const known = (v) => (v === undefined || v === null ? "unknown" : v);
  const open = snap.openMrs;
  const byStatus = {};
  if (Array.isArray(open)) for (const mr of open) byStatus[mr.detailed_merge_status ?? "unknown"] = (byStatus[mr.detailed_merge_status ?? "unknown"] ?? 0) + 1;
  const work = findWork(snap, classify);
  const laneCells = ledger(outcomeRows(snap.recentMrs));
  const areaCells = learnByArea(snap.recentMrs, [...(snap.openIssues ?? []), ...(snap.closedIssues ?? [])]);
  const byIid = new Map((snap.openIssues ?? []).map((i) => [`#${i.iid}`, i]));
  for (const w of work) {
    if (w.source !== "offloadable") continue;
    const area = areaOf(declaredPaths(byIid.get(w.ref)?.description));
    const r = routeByLearning(w, area, areaCells, laneCells);
    w.suggestedLane = r.lane; w.routing = { area, ...r };
    w.reason += `; ${r.reason}`;
  }
  const areas = [];
  for (const c of areaCells.values()) areas.push({ area: c.kind, lane: c.provider, landed: c.successes, trials: c.trials, lowerBound: Math.round(wilsonLower(c.successes, c.trials) * 1000) / 1000 });
  areas.sort((a, b) => a.area.localeCompare(b.area) || a.lane.localeCompare(b.lane));
  return {
    schemaVersion: 1,
    at: new Date(snap.now).toISOString(),
    mainline: { head: known(snap.mainlineHead), lastMerge: known(snap.lastMergeAt) },
    objective: { verdict: known(snap.objective?.verdict), unmet: (snap.objective?.criteria ?? []).filter((c) => c.state === "unmet").map((c) => c.id) },
    mergeRequests: Array.isArray(open) ? { open: open.length, byStatus } : "unknown",
    board: { updated: known(snap.board?.updated), brain: known(snap.board?.brain), blockers: snap.board?.blockers ?? "unknown", byLabel: boardByLabel(snap.openIssues) },
    lanes: learn(snap.recentMrs),
    lanesByArea: areas,
    work,
    authority: "brain",
    proposalsBySuggestedLane: work.reduce((acc, w) => ((acc[w.suggestedLane] = (acc[w.suggestedLane] ?? 0) + 1), acc), {}),
  };
}

/** Pull the brain line and blocker bullets out of Second's #190 description. */
export function parseBoard(description) {
  if (typeof description !== "string") return null;
  const updated = description.match(/Updated (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z)/)?.[1] ?? null;
  const brain = description.match(/\*\*Brain:\*\*\s*([^\n]+)/)?.[1]?.trim() ?? null;
  const block = description.split("**Open blockers:**")[1]?.split("(register:")[0] ?? "";
  const blockers = block.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("- ")).map((l) => l.slice(2));
  return { updated, brain, blockers };
}

/** Markdown for the commander's issue note / dashboard card. */
export function renderMarkdown(state) {
  const lines = [`**Cloud lane commander → Second (the brain decides; these are proposals only)**`];
  lines.push(`Picture ${state.at} · mainline ${String(state.mainline.head).slice(0, 8)} · objective ${state.objective.verdict}`);
  lines.push("", `**Brain:** ${state.board.brain} · board updated ${state.board.updated}`);
  if (state.mergeRequests !== "unknown") lines.push(`**Open MRs:** ${state.mergeRequests.open} (${Object.entries(state.mergeRequests.byStatus).map(([k, v]) => `${k} ${v}`).join(", ")})`);
  const by = state.board.byLabel;
  if (by === "unknown") lines.push("", "**Board by lane and state:** unknown");
  else {
    lines.push("", `**Board by lane and state (${by.read} open issues read):**`);
    for (const [label, row] of Object.entries(by.rows)) lines.push(`- ${label}: ${row.count} (${row.refs.slice(0, 8).join(", ")}${row.count > 8 ? ", …" : ""})`);
  }
  lines.push("", "**What lands, by lane (recent MRs):**");
  for (const l of state.lanes) lines.push(`- ${l.lane}: ${l.landed} landed / ${l.trials} (${l.verdict})`);
  if (state.lanesByArea?.length) {
    lines.push("", "**What lands, by area (learned from merged vs closed MRs):**");
    for (const a of state.lanesByArea.filter((x) => x.trials >= 2).slice(0, 10)) lines.push(`- ${a.area} · ${a.lane}: ${a.landed}/${a.trials}`);
  }
  lines.push("", `**Proposed work (${state.work.length}) — brain to accept, re-route or drop:**`);
  for (const w of state.work.slice(0, 15)) lines.push(`- [suggest ${w.suggestedLane}] ${w.ref} ${w.title} — ${w.reason}`);
  if (state.work.length > 15) lines.push(`- …and ${state.work.length - 15} more in commander-state.json`);
  return lines.join("\n");
}

// ── Self-healing CI (owner 2026-12-15: "fix it, retry a limited number of times, then escalate") ──
// A cloud lane's own red MR gets at most SELF_HEAL_MAX fix attempts. Each attempt leaves an MR note that
// starts with the marker below and names the head it tried on; the notes are the memory, so a fresh
// session counts the same attempts the last one made. Another lane's red MR is never touched here: it is
// routed back to that lane on the board. Exhausted, or red with no lane that may fix it → escalate.
export const SELF_HEAL_MAX = 2;
export const SELF_HEAL_MARK = /^Self-heal attempt (\d+)\/\d+ on ([0-9a-f]{40})/;
// #472: the evidence job reads the description as it was when the pipeline was created, so a push followed seconds
// later by the evidence rewrite fails "stale evidence" on a correct MR. When the CURRENT description names this head,
// one fresh pipeline per head is the answer, not a fix attempt. The marker note is the memory, like SELF_HEAL_MARK.
export const RERUN_MARK = /^Evidence rerun on ([0-9a-f]{40})/;
const SELF_FIXABLE = new Set(["cloud", "cloud-worker"]);

/** Pure: what to do about each red open MR. notesByIid: Map iid → array of note bodies (missing = unknown). */
export function selfHeal(openMrs, notesByIid, max = SELF_HEAL_MAX) {
  const out = [];
  for (const mr of openMrs ?? []) {
    if (mr.draft || mr.pipeline !== "failed") continue;
    const lane = laneOfBranch(mr.source_branch);
    const base = { ref: `!${mr.iid}`, iid: mr.iid, branch: mr.source_branch, head: mr.sha ?? null, lane };
    if (!SELF_FIXABLE.has(lane)) { out.push({ ...base, action: "route", reason: `red; ${lane} lane owns the fix` }); continue; }
    const notes = notesByIid?.get?.(mr.iid);
    // Unknown attempt history never earns another try: without the notes we cannot prove the budget remains.
    if (!Array.isArray(notes)) { out.push({ ...base, action: "escalate", reason: "red; attempt history unreadable (unknown never buys a retry)" }); continue; }
    const tries = notes.map((b) => (typeof b === "string" ? b.match(SELF_HEAL_MARK) : null)).filter(Boolean);
    if (tries.length >= max) { out.push({ ...base, action: "escalate", reason: `red after ${tries.length}/${max} self-heal attempts` }); continue; }
    if (mr.sha && tries.some((m) => m[2] === mr.sha)) { out.push({ ...base, action: "wait", reason: `attempt ${tries.length}/${max} already made on this head; waiting for its pipeline` }); continue; }
    // Rerun only on positive proof: a string description whose evidence names exactly mr.sha, and no rerun on it yet.
    // A missing description or sha takes the existing path; unknown never buys a rerun.
    if (mr.sha && typeof mr.description === "string" && evidenceTextVerdict({ description: mr.description, head: mr.sha }).ok
      && !notes.some((b) => typeof b === "string" && b.match(RERUN_MARK)?.[1] === mr.sha)) {
      out.push({ ...base, action: "rerun", reason: "evidence now names this head; start a fresh pipeline, no re-gate, no attempt spent" }); continue;
    }
    out.push({ ...base, action: "fix", attempt: tries.length + 1, reason: `red; self-heal attempt ${tries.length + 1}/${max}` });
  }
  return out;
}

/** Markdown lines for the self-heal section of the commander note. */
export function renderSelfHeal(actions) {
  if (!actions?.length) return [];
  return ["", `**Self-healing CI (${actions.length} red MR${actions.length > 1 ? "s" : ""}, max ${SELF_HEAL_MAX} fix attempts, then escalate):**`,
    ...actions.map((a) => `- ${a.action.toUpperCase()} ${a.ref} \`${a.branch}\` — ${a.reason}`)];
}

// ── Work streams (owner 2026-12-16: "each session needs to have a work stream for each session no matter
// what … the 🧠 run everything period") ──
// Every lane gets a ladder of rungs. Its stream is the oldest open, unclaimed issue on the first rung that
// has one; a lane falls through to the next rung only when the one above is empty. One issue goes to one
// lane only (the lane listed first wins it), so two lanes never build the same thing. These are still
// proposals: the brain dispatches. An issue with an open MR naming it is taken already; an issue whose
// labels say held or failed is never streamed.
export const STREAM_STALE_MS = 12 * HOUR;
export const STREAMS = [
  { lane: "brain", rungs: [{ label: "brain:next" }, { label: "brain:ready" }] },
  { lane: "mac", rungs: [{ label: "hands" }] },
  { lane: "codex", rungs: [{ label: "codex:offload" }] },
  { lane: "cloud-worker", rungs: [{ label: "brain:offload" }, { label: "codex:offload", staleOnly: true, skip: ["product", "owner:approved"] }, { label: "needs-breakdown", mode: "breakdown" }] },
];
const NEVER_STREAM = new Set(["triage:held", "brain:failed", "claimed:second"]);

/** Pure: each lane's next item. openIssues/openMrs may be null (unread): every lane then reads "unknown". */
export function workStreams(openIssues, openMrs, now, streams = STREAMS) {
  if (!Array.isArray(openIssues) || !Array.isArray(openMrs)) return streams.map((s) => ({ lane: s.lane, state: "unknown", reason: "board unread; unknown is never idle" }));
  const taken = new Set();
  for (const mr of openMrs) {
    const n = issueOfBranch(mr.source_branch);
    if (n !== null) taken.add(n);
    for (const m of String(mr.title ?? "").matchAll(/#(\d+)/g)) taken.add(Number(m[1]));
  }
  const given = new Set();
  const byAge = [...openIssues].sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) || a.iid - b.iid);
  const out = [];
  // Dedicated owners first, so a fallback rung only takes what its owner is not on.
  const order = [...streams].sort((a, b) => (a.rungs.some((r) => r.staleOnly || r.mode) ? 1 : 0) - (b.rungs.some((r) => r.staleOnly || r.mode) ? 1 : 0));
  for (const s of order) {
    let pick = null;
    for (const [i, r] of s.rungs.entries()) {
      const hit = byAge.find((iss) => {
        const labels = iss.labels ?? [];
        if (!labels.includes(r.label) || given.has(iss.iid) || taken.has(iss.iid)) return false;
        if (labels.some((l) => NEVER_STREAM.has(l)) || labels.some((l) => (r.skip ?? []).includes(l))) return false;
        if (r.staleOnly) { const t = Date.parse(iss.updated_at); if (!Number.isFinite(t) || now - t < STREAM_STALE_MS) return false; }
        return true;
      });
      if (hit) { pick = { rung: i + 1, label: r.label, mode: r.mode ?? "build", issue: hit }; break; }
    }
    if (pick) { given.add(pick.issue.iid); out.push({ lane: s.lane, state: "next", rung: pick.rung, label: pick.label, mode: pick.mode, ref: `#${pick.issue.iid}`, title: pick.issue.title ?? "" }); }
    else out.push({ lane: s.lane, state: "empty", reason: `no unclaimed item on ${s.rungs.map((r) => r.label).join(" → ")}` });
  }
  return streams.map((s) => out.find((o) => o.lane === s.lane));
}

/** Markdown lines for the work-stream section. */
export function renderStreams(rows) {
  if (!rows?.length) return [];
  return ["", "**Work streams (every lane's next item; the brain dispatches):**",
    ...rows.map((r) => r.state === "next" ? `- ${r.lane}: ${r.ref} ${r.title} (rung ${r.rung}, \`${r.label}\`${r.mode === "breakdown" ? ", break down" : ""})` : `- ${r.lane}: ${r.state.toUpperCase()} — ${r.reason}`)];
}
