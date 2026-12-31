#!/usr/bin/env node
// Solution status summary — one paste-ready report of whether the whole system is
// consistent, current, and flowing as intended.
//
//   node scripts/status-summary.mjs           # fast gates (seconds)
//   node scripts/status-summary.mjs --full    # + the heavy preflight (typecheck/build/proofs/E2E)
//   node scripts/status-summary.mjs --write   # also rewrites docs/STATUS.md, the PUBLIC page (there is no --md flag; docs/VALIDATION_COMMANDS.md carried one until 2026-09-06)
//
// TWO READERS, TWO TEXTS. The terminal report is for whoever runs this: verdict, repo
// state, raised hands, gates. docs/STATUS.md is public and nobody refreshes it, so it
// carries only what stays true between two commits (publicPage below): a committed
// verdict ages, and the raised hands are internal. A page with no verdict also cannot
// read all-green over a stuck organisation (owner, 2026-09-23).
//
// WHY THIS EXISTS. A status report is only worth pasting if it cannot overstate.
// This script therefore reports EXACTLY what it ran and nothing else: every gate is
// executed live, and anything not executed is printed as `not run` rather than
// silently omitted or assumed green. A summary that quietly drops a failing gate is
// worse than no summary, because it launders a regression into a clean bill of
// health — the same reasoning behind the repo's proof-count and FIGURE guards.
//
// It deliberately does NOT re-implement any check. It shells out to the same gates
// CI and preflight use, so this can never drift from them.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const full = process.argv.includes("--full");
// `--write` puts the public page (publicPage) in docs/STATUS.md; the full report is
// only printed.
const write = process.argv.includes("--write");

/** The "Would run here now?" answer for one live-vendor lane.
 *
 *  IT MUST ANSWER THE QUESTION IN THE COLUMN HEADER. Until 2026-09-06 the unarmed
 *  answer was "self-provisions in Docker" — a CAPABILITY, not an answer, in the one
 *  file whose header (":9-14") promises it "reports EXACTLY what it ran and nothing
 *  else, and anything not executed is printed as `not run`". Nothing here probes for
 *  Docker, a running daemon, or the ~2GB Wazuh pull the prose below mentions, so the
 *  capability was being asserted without evidence in the answer slot. The
 *  self-provisioning fact is true and is kept — one clause later, after the answer,
 *  and in the paragraph below where it already lived. */
function wouldRunHereNow(armed, envVar) {
  return armed
    ? `yes — \`${envVar}\` is set (external lab)`
    : `no — \`${envVar}\` unset; \`verify:live\` can self-provision it in Docker, which is NOT probed here`;
}

// ── inventory (facts, not claims) ─────────────────────────────────────────────
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
const proofCount = Object.keys(pkg.scripts ?? {}).filter((k) => k.startsWith("proof:")).length;
const e2eDir = path.join(repoRoot, "scripts/src/e2e");
const e2eSpecs = fs.existsSync(e2eDir) ? fs.readdirSync(e2eDir).filter((f) => f.endsWith(".spec.ts")).length : 0;
const workflows = fs.existsSync(path.join(repoRoot, ".github/workflows"))
  ? fs.readdirSync(path.join(repoRoot, ".github/workflows")).filter((f) => f.endsWith(".yml")).length
  : 0;

// ── Live-vendor lanes ────────────────────────────────────────────────────────
// These proofs read REAL vendor software rather than fixtures, so they are opt-in
// and skipped by name without their server. That made them invisible in this
// report — a whole evidence category the reader could not see. Derived from
// package.json rather than listed by hand, so a new lane appears here on its own;
// a hand-maintained list is the drift this file exists to avoid.
const LANE_ENV = {
  "proof:live-edr": ["WAZUH_URL", "docs/ZERO_COST_LIVE_TEST_MATRIX.md §6"],
  "proof:live-fleet": ["FLEET_URL", "docs/FLEET_LIVE_INTEGRATION.md"],
  "proof:live-location": ["TRACCAR_URL", "docs/TRACCAR_LIVE_INTEGRATION.md"],
  "proof:live-keycloak": ["KEYCLOAK_URL", "docs/KEYCLOAK_LIVE_INTEGRATION.md"],
};
// Only lanes that need an EXTERNAL server. `proof:live-idp` also begins "live-" but
// runs an in-process oidc-provider and always executes in preflight — listing it as
// "would SKIP" would be a false statement in the one file whose entire purpose is
// not to overstate. So membership comes from LANE_ENV, intersected with the scripts
// that actually exist, and a lane added to package.json without an entry here shows
// up in the mismatch line below rather than being silently dropped.
const declaredLanes = Object.keys(LANE_ENV);
const liveLanes = declaredLanes.filter((s) => s in (pkg.scripts ?? {}));
const undeclared = Object.keys(pkg.scripts ?? {}).filter(
  (s) => s.startsWith("proof:live-") && s !== "proof:live-idp" && !declaredLanes.includes(s),
);

/** The lane table. The "would run here now" column answers for ONE machine at one moment,
 *  so only the terminal report asks for it. */
function laneLines({ hereNow }) {
  const L = [];
  if (liveLanes.length) {
    L.push(`## Live-vendor lanes (opt-in — read real vendor software, not fixtures)`);
    L.push("");
    L.push(hereNow ? `| Lane | Needs | Would run here now? |` : `| Lane | Needs |`);
    L.push(hereNow ? `| --- | --- | --- |` : `| --- | --- |`);
    for (const lane of liveLanes.sort()) {
      const [envVar, doc] = LANE_ENV[lane] ?? ["(see docs)", ""];
      const armed = envVar !== "(see docs)" && !!process.env[envVar];
      L.push(`| \`${lane}\` | \`${envVar}\`${doc ? ` — ${doc}` : ""} |${hereNow ? ` ${wouldRunHereNow(armed, envVar)} |` : ""}`);
    }
    L.push("");
    L.push(
      `\`pnpm run verify:live\` stands up what Docker allows, runs those lanes and removes what it started. ` +
        `A lane it cannot provision is reported SKIPPED with the reason — never counted as passed. ` +
        `All four lanes self-provision (Wazuh since 2026-08-21, pinned 4.14.7; its first pull is ~2GB — omit it with --only fleet,location,keycloak).`,
    );
    if (undeclared.length) {
      L.push("");
      L.push(
        `> ⚠️ \`${undeclared.join("`, `")}\` looks like an external lane but has no entry in this ` +
          `report's LANE_ENV — add one, or it goes unlisted and this section quietly under-reports.`,
      );
    }
    L.push("");
  }
  return L;
}

// Truth-state taxonomy (docs/PURPOSE.md, DR-019). The single most misleading
// thing a repository of this size can do is let "it exists" read as "it works
// with a customer." Four states, derived rather than typed, because a hand-typed
// maturity claim is a fossil the day it is written.
function truthLines() {
  const L = [];
  L.push(`## Truth state — what "done" means here`);
  L.push("");
  L.push(`| State | Meaning | Where SignalGrid is |`);
  L.push(`| --- | --- | --- |`);
  L.push(`| **Implemented** | Code exists and its proof gate passes | **${proofCount}** proof gates |`);
  L.push(`| **Fixture-backed** | Runs on public-safe fixtures; no live tenant, no customer data | **all connectors** |`);
  L.push(`| **Live-validated** | Read real vendor software in an opt-in lane | **${liveLanes.length}** lane(s) available; run \`pnpm run verify:live\` for actual results |`);
  L.push(`| **Customer-validated** | A named organisation ran it against their own estate | **none** |`);
  L.push("");
  L.push(`Implemented is not fixture-backed is not live-validated is not`);
  L.push(`customer-validated. Nothing here has reached the fourth state, and no`);
  L.push(`document, demo or gate can move it there — only a customer can.`);
  L.push("");
  return L;
}

function inventoryLines() {
  const L = [];
  L.push(`## Inventory`);
  L.push(`- proof gates: **${proofCount}** · live-vendor lanes: **${liveLanes.length}** · browser E2E specs: **${e2eSpecs}** · CI workflows: **${workflows}**`);
  L.push("");
  return L;
}

function hardwareLines() {
  const L = [];
  L.push(`### Known hardware/licensing gates (cannot be closed in software)`);
  L.push(`- On-device MDM enforcement (kiosk / app-allowlist / non-removable) requires a **supervised** iOS device (Apple Business Manager + APNs).`);
  L.push(`- Fleet team-transfer enforcement requires **Fleet Premium**; posture read works on open-source Fleet.`);
  return L;
}

const CI_RESULTS = "https://github.com/DanFashauer/SignalGrid-Review-Hub/actions/workflows/review-hub-ci.yml?query=branch%3ASignalGrid_Alpha";

/** docs/STATUS.md. Built from the tree alone: no gate, no git, no clock, no environment. */
function publicPage() {
  return [
    `# SignalGrid — solution status`,
    "",
    `This page is generated by \`scripts/status-summary.mjs\`. It says what exists and how far it has been tested.`,
    `It does not say whether the checks pass today: the [CI workflow results for \`SignalGrid_Alpha\`](${CI_RESULTS}) on GitHub do.`,
    "",
    ...truthLines(),
    ...inventoryLines(),
    ...laneLines({ hereNow: false }),
    ...hardwareLines(),
  ].join("\n");
}

/** What the public page must never carry, and the lines it must. Empty = fine. */
function publicPageFaults(page) {
  const faults = [];
  const banned = [
    ["a verdict", /\bverdict\b|\b(?:RED|GREEN)\b/i],
    ["raised hands", /raised[- ]hands?|needs you|\bOVERDUE\b/i],
    ["a commit id", /\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/i],
    ["repo state", /## Repo state|working tree:|\bbranch `/i],
    ["gate results", /## Gates|✅|❌|⚪|not run\b|## What is red|## Not verified/i],
    ["live-sync state", /live-sync|fingerprint|real-hardware evidence/i],
    ["an answer for one machine", /would run here|\bunset\b/i],
  ];
  for (const [what, pattern] of banned) {
    const hit = page.match(pattern);
    if (hit) faults.push(`carries ${what}: "${hit[0]}"`);
  }
  if (!page.includes(inventoryLines()[1])) faults.push("has lost the inventory line");
  for (const heading of ["## Truth state", "### Known hardware/licensing gates"]) {
    if (!page.includes(heading)) faults.push(`has lost "${heading}"`);
  }
  if (!page.includes(CI_RESULTS)) faults.push("has lost the link to the CI results");
  return faults;
}

if (process.argv.includes("--self-test")) {
  const failures = [];
  const unarmed = wouldRunHereNow(false, "FLEET_URL");
  const armedAnswer = wouldRunHereNow(true, "FLEET_URL");
  // The property: the column answers yes/no FIRST. A capability sentence in that slot
  // is the defect, and it is what re-planting this reintroduces.
  if (!unarmed.startsWith("no")) failures.push(`an unarmed lane must answer "no" first, got: ${unarmed}`);
  if (!armedAnswer.startsWith("yes")) failures.push(`an armed lane must answer "yes" first, got: ${armedAnswer}`);
  if (unarmed === armedAnswer) failures.push("armed and unarmed produce the SAME answer — the column carries no information");
  // NON-VACUITY: the answer must still carry the reason, or "no" alone is unactionable.
  if (!unarmed.includes("FLEET_URL")) failures.push("the unarmed answer must name the env var that would arm it");
  // THE PUBLIC PAGE carries nothing that ages and nothing internal — asserted on the page
  // `--write` would write, and on the committed one, so an old-style page cannot come back.
  for (const f of publicPageFaults(publicPage())) failures.push(`the page --write writes ${f}`);
  const committed = path.join(repoRoot, "docs/STATUS.md");
  const committedPage = fs.existsSync(committed) ? fs.readFileSync(committed, "utf8") : "";
  for (const f of publicPageFaults(committedPage)) {
    // A stale COUNT is check-status-figures.mjs's finding, with its own repair text.
    if (f !== "has lost the inventory line") failures.push(`docs/STATUS.md ${f}`);
  }
  // NON-VACUITY: each kind of banned content, added to a good page, is caught by itself.
  const planted = [
    "**Verdict: GREEN**", "## Raised hands", "at `7d391c347`", "- working tree: clean",
    "| Some gate | ✅ pass |", "- real-hardware evidence: **fresh**", "no — `FLEET_URL` unset",
  ];
  for (const line of planted) {
    if (publicPageFaults(`${publicPage()}\n${line}`).length === 0) failures.push(`a page carrying ${JSON.stringify(line)} is not caught`);
  }
  if (publicPageFaults(publicPage().replace("- proof gates:", "- gates:")).length === 0) failures.push("a page without the inventory line is not caught");
  for (const f of failures) console.error(`  ✗ ${f}`);
  console.log(`status-summary self-test ${failures.length === 0 ? "pass" : `FAIL (${failures.length} problem(s))`} — no gates were run.`);
  process.exit(failures.length === 0 ? 0 : 1);
}

/** Run a gate. Returns {status, detail} — never throws, never guesses. */
function gate(name, cmd, args, { skip = false, reason = "" } = {}) {
  if (skip) return { name, status: "not run", detail: reason };
  const r = spawnSync(cmd, args, { cwd: repoRoot, encoding: "utf8", timeout: 30 * 60_000 });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  // A gate that was ASKED to run but couldn't spawn is a failure, not "not run" —
  // "not run" is reserved for gates deliberately skipped WITH a reason. Reporting
  // a spawn error as "not run" would let a broken gate read as merely deferred.
  if (r.error) return { name, status: "FAIL", detail: `could not run: ${r.error.message}` };
  return { name, status: r.status === 0 ? "pass" : "FAIL", detail: out.trim().split("\n").filter(Boolean).slice(-1)[0] ?? "" };
}

/** Run git with an argument VECTOR — never interpolate values into a shell string.
 *  Branch names are attacker-influencable text; execSync(`git ls-remote origin ${branch}`)
 *  is a command injection the moment a branch is named `x; rm -rf .`. */
function gitOut(args) {
  const r = spawnSync("git", args, { cwd: repoRoot, encoding: "utf8" });
  return r.status === 0 ? (r.stdout ?? "").trim() : "";
}

// ── repo state ────────────────────────────────────────────────────────────────
const branch = gitOut(["rev-parse", "--abbrev-ref", "HEAD"]);
const head = gitOut(["rev-parse", "--short", "HEAD"]);
const baseRef = gitOut(["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]).replace("refs/remotes/", "") || "origin/SignalGrid_Alpha";
// The behind/ahead numbers are only meaningful against a FRESH origin. If the
// fetch fails (offline, auth), say so explicitly instead of quietly reporting
// counts from a stale cached ref — a green verdict over stale repo state would
// misreport how current the checkout is (adversarial-review finding).
const fetchResult = spawnSync("git", ["fetch", "origin", "--quiet"], { cwd: repoRoot, encoding: "utf8" });
const originFresh = fetchResult.status === 0;
const counts = gitOut(["rev-list", "--left-right", "--count", `${baseRef}...HEAD`]).split(/\s+/);
const behind = originFresh ? (counts[0] ?? "?") : "unverified";
const ahead = originFresh ? (counts[1] ?? "?") : "unverified";
const dirty = gitOut(["status", "--porcelain"]).split("\n").filter(Boolean).length;
const localHead = gitOut(["rev-parse", "HEAD"]);
// Push status is TRI-STATE. A failed or empty `ls-remote` — offline, no remote
// credentials, a detached HEAD, or simply no matching remote ref — does NOT mean "local
// is ahead"; it means the relationship is UNKNOWN. Only a SUCCESSFUL lookup that returns
// a ref hash lets us assert pushed/not-pushed, and even then a mismatch means "differs"
// (ahead, behind, OR diverged), never specifically "ahead". (Adversarial-review finding:
// an empty ls-remote was collapsed to false and reported as "local is ahead of the
// remote", misreporting a branch that may be behind, pushed under another ref, or simply
// unverifiable.)
const lsRemote = spawnSync("git", ["ls-remote", "origin", branch], { cwd: repoRoot, encoding: "utf8" });
const remoteHead = lsRemote.status === 0 ? ((lsRemote.stdout ?? "").trim().split(/\s+/)[0] ?? "") : "";
// A detached checkout reports branch "HEAD", and `git ls-remote origin HEAD`
// then resolves the remote DEFAULT branch — a successful lookup of the wrong ref
// (review finding). Detached ⇒ the relationship is unknown, full stop.
const pushState = branch === "HEAD" || lsRemote.status !== 0 || remoteHead === ""
  ? "unknown"
  : localHead && localHead === remoteHead
    ? "yes"
    : "no";

// ── gates ─────────────────────────────────────────────────────────────────────
const results = [
  gate("Invariants (fail-closed / determinism / Assist / truth)", "node", ["scripts/review-invariants.mjs"]),
  gate("Docs sanity (required docs + unsafe-claim scan)", "node", ["scripts/docs-sanity.mjs"]),
  gate("Guard-registry drift", "node", ["scripts/check-guard-registries.mjs"]),
  gate("Docs↔proof FIGURE guard", "node", ["scripts/check-proof-figures.mjs"]),
  gate("Proof-count sync", "node", ["scripts/check-proof-counts.mjs"]),
  gate("Live-sync manifest (external builders)", "node", ["scripts/check-live-sync.mjs"]),
  gate("Preflight (typecheck, build, all proofs, browser E2E)", "node", ["scripts/preflight.mjs"], {
    skip: !full,
    reason: "heavy — re-run with --full",
  }),
];

// Live-evidence status comes from the live-sync gate's machine-greppable line.
const liveSync = spawnSync("node", ["scripts/check-live-sync.mjs"], { cwd: repoRoot, encoding: "utf8" });
const liveSyncOut = `${liveSync.stdout ?? ""}${liveSync.stderr ?? ""}`;
const evidence = (liveSyncOut.match(/liveEvidence=(\w+)/) ?? [, "unknown"])[1];
const manifestPath = path.join(repoRoot, "artifacts/sync/live-sync-manifest.json");
const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : null;

// ── report ────────────────────────────────────────────────────────────────────
const failed = results.filter((r) => r.status === "FAIL");
const notRun = results.filter((r) => r.status === "not run");
// The headline never claims more than the run verified (review finding): a failed
// origin fetch means repo currency — a property this report explicitly states —
// was NOT verified, so an unqualified GREEN would overstate exactly what this
// script exists not to overstate. Origin-unverified qualifies the verdict the
// same way a skipped gate does.
const qualifiers = [];
if (notRun.length) qualifiers.push("see not-run");
if (!originFresh) qualifiers.push("origin unreachable — repo currency unverified");
const verdict = failed.length ? "RED" : qualifiers.length ? `GREEN (partial — ${qualifiers.join("; ")})` : "GREEN";

const L = [];
L.push(`# SignalGrid — solution status`);
L.push("");
L.push(`**Verdict: ${verdict}** · branch \`${branch}\` @ \`${head}\` · generated by \`scripts/status-summary.mjs\`${full ? " --full" : ""}`);
L.push("");
// The staleness tell. A committed status file whose numbers are three commits old
// is the same failure mode as a pinned proof count: it reads as current and is not.
// So it names the commit it describes and says plainly how to check.
L.push(`> This file describes commit \`${head}\`. If \`git rev-parse --short HEAD\` differs,`);
L.push(`> these numbers are STALE — regenerate with \`pnpm run status -- --write\`. Nothing`);
L.push(`> auto-updates it; a status file that silently ages is worse than none.`);
L.push("");
L.push(`## Repo state`);
L.push(`- vs \`${baseRef}\`: **${behind} behind / ${ahead} ahead**${originFresh ? "" : " — **origin could not be reached; repo-state is from a stale cache and is NOT verified current**"}`);
L.push(`- working tree: ${dirty === 0 ? "clean" : `**${dirty} uncommitted change(s)**`}`);
L.push(`- pushed: ${
  pushState === "yes"
    ? "yes — remote matches local"
    : pushState === "no"
      ? "**no — local differs from the remote branch (ahead, behind, or diverged)**"
      : "**unknown — could not read the remote ref (offline, no remote credentials, detached HEAD, or no matching remote branch)**"
}`);
L.push("");
// Owner, 2026-09-23: a status page could read all-green over a stuck org. What is
// stuck, and who can clear it, sits above the gates — never below them.
{
  const hands = spawnSync("node", [path.join(repoRoot, "scripts/raised-hands.mjs")], { cwd: repoRoot, encoding: "utf8" });
  L.push(`## Raised hands — what is stuck, and who can clear it`);
  L.push("");
  if (hands.status !== 0) L.push("**UNKNOWN — `scripts/raised-hands.mjs` failed; run `pnpm run hands`. Unknown is not \"nothing stuck\".**");
  else L.push("```", hands.stdout.trim(), "```");
  L.push("");
}
L.push(`## Gates`);
L.push("");
L.push(`| Gate | Result |`);
L.push(`| --- | --- |`);
for (const r of results) {
  const icon = r.status === "pass" ? "✅ pass" : r.status === "FAIL" ? "❌ **FAIL**" : "⚪ not run";
  L.push(`| ${r.name} | ${icon}${r.status === "FAIL" && r.detail ? ` — ${r.detail.slice(0, 120)}` : ""}${r.status === "not run" && r.detail ? ` (${r.detail})` : ""} |`);
}
L.push("");
L.push(`## Live-sync loop (external builders: iOS EnterpriseShell + Mac MCP lane)`);
L.push(`- manifest: ${manifest ? `version **${manifest.manifestVersion}**, fingerprint \`${String(manifest.fingerprint ?? "").slice(0, 16)}…\`` : "**missing**"}`);
L.push(`- real-hardware evidence: **${evidence}**${evidence === "none" ? " — no committed proof a real machine ran both halves against current contracts" : ""}`);
L.push("");
L.push(...laneLines({ hereNow: true }), ...truthLines(), ...inventoryLines());

if (failed.length) {
  L.push(`## What is red`);
  for (const r of failed) L.push(`- **${r.name}** — ${r.detail || "see gate output"}`);
  L.push("");
}
if (notRun.length) {
  L.push(`## Not verified by this run`);
  for (const r of notRun) L.push(`- ${r.name}${r.detail ? ` — ${r.detail}` : ""}`);
  L.push("");
  L.push(`> Anything listed here was **not executed**, so this report makes no claim about it.`);
  L.push("");
}
L.push(...hardwareLines());

const report = L.join("\n");
console.log(report);
if (write) {
  const out = path.join(repoRoot, "docs/STATUS.md");
  fs.writeFileSync(out, `${publicPage()}\n`);
  console.log(`\n(wrote the public page to ${out})`);
}
process.exitCode = failed.length ? 1 : 0;
