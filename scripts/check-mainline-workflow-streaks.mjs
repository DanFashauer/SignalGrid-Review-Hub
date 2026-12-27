#!/usr/bin/env node
// Mainline workflow red streaks — REPORT-ONLY (DR-060, lesson L8 in docs/agent/LESSONS.md).
//
// GitHub's own "pages build and deployment" workflow concluded failure on every push to
// SignalGrid_Alpha from 2026-08-23 to 2026-09-26 (34 days, ~1800 runs) and nothing read it:
// every gate here reads the GATING workflow, and no gate read a non-gating workflow's own
// conclusion. This reads the last N completed runs of every non-gating workflow that runs
// on the default branch with nobody watching (push or schedule) and names any whose last K
// judged runs are all red.
// A disabled workflow is reported from its current API state. Earlier successes
// cannot establish that a disabled workflow is still providing coverage.
//
// NEVER FATAL ON A STREAK, BY DESIGN, ON DAY ONE: a red streak is printed with its length,
// when it started inside the window, and the run URL, and the exit is 0. Its own errors ARE
// fatal IN CI, and REPORTED (not fatal) outside it — same rule as check-ci-liveness.mjs's
// header: "FATAL IN CI, REPORTED LOCALLY". A workflow file in neither WATCHED nor NOT_WATCHED
// stays fatal EVERYWHERE (a tree defect, not an environment one), but an HTTP error (a 401/403
// from a proxy token that lacks `actions: read`, a rate limit), a payload of the wrong shape,
// or an unresolved dynamic Pages workflow are the check's own inability to reach the API from
// THIS environment: fatal in CI (the workflow step hands over a real GITHUB_TOKEN, so an
// unreachable API means the check could not run where it must), reported and exit-0 locally
// (a container or developer machine's GH_TOKEN is often a git-proxy credential with no API
// scope at all, and failing a developer's preflight over it is how a gate gets switched off).
// Without a token outside CI it prints SKIPPED and exits 0 (preflight classifies that with
// `selfSkipsWithout`); in CI a missing token is a broken step and exits 1, because a check
// that skips in CI is lesson L8 again.
//
//   node scripts/check-mainline-workflow-streaks.mjs                 # GITHUB_TOKEN or GH_TOKEN
//   node scripts/check-mainline-workflow-streaks.mjs --self-test
//   node scripts/check-mainline-workflow-streaks.mjs --fixture runs.json   # a saved runs payload, offline

// The CLI observes the selected CI provider. Off CI, it observes GitLab.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { apiWith } from "./check-ci-liveness.mjs";
import { runGitLabCiObserver } from "./lib/gitlab-ci-observers.mjs";
import { usesGitHubCi } from "./lib/clock-gate-scope.mjs";
import { isMainModule } from "./lib/is-main.mjs";
import { classifyStep } from "./lib/preflight-verdict.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BRANCH = "SignalGrid_Alpha";
const N = 10; // completed runs read per workflow
const K = 3; // consecutive red judged runs that make a streak
const RED = new Set(["failure", "timed_out", "startup_failure"]);
// A run cancelled by the next push, or skipped by a condition, says nothing about health.
// Counting it as green would let a red workflow with concurrency cancels hide its streak.
const NO_VERDICT = new Set(["cancelled", "skipped"]);
// Everything else (neutral, stale, action_required, and any future value) is neither red nor
// green — it must not fail-open a streak closed as if the run were healthy. It still ends the
// streak (report-only tool, day one) but is named on the row instead of silently passing.
const GREEN = new Set(["success", "neutral"]);

// Keyed by the Actions API `path`, which survives a display-name rename.
export const WATCHED = new Map([
  ["dynamic/pages/pages-build-deployment", "pages build and deployment"], // GitHub's, no file (deploy from branch)
  [".github/workflows/review-hub-ci.yml", "Review Hub CI (gating workflow; branch filter below already restricts this to SignalGrid_Alpha push runs)"],
  [".github/workflows/codeql.yml", "CodeQL"],
  [".github/workflows/supply-chain.yml", "Supply Chain"],
  [".github/workflows/connector-emulator-smoke.yml", "Connector Emulator Smoke"],
  [".github/workflows/raised-hands.yml", "Raised hands"],
  [".github/workflows/scheduled-verification.yml", "Scheduled Verification"],
  [".github/workflows/mac-runner-auto.yml", "Mac runner (automatic)"], // schedule, not push — still mainline
  [".github/workflows/mac-lane.yml", "Mac lane (full suite)"],
  [".github/workflows/ios-ci.yml", "Apple CI (iOS / iPadOS / macOS)"],
  [".github/workflows/android.yml", "Android"],
  [".github/workflows/desktop.yml", "Desktop (Windows / Linux)"],
  [".github/workflows/firmware.yml", "Dock firmware"],
]);
export const NOT_WATCHED = new Map([
  [".github/workflows/pages.yml", "workflow_dispatch only: whoever runs the deploy sees its result"],
  [".github/workflows/branch-prune.yml", "workflow_dispatch only"],
  [".github/workflows/mac-runner-harness.yml", "workflow_call / workflow_dispatch only"],
  [".github/workflows/phase-pr-evidence.yml", "pull_request / workflow_dispatch only: no mainline runs"],
  [".github/workflows/pr-triage.yml", "pull_request_target only: no mainline runs"],
]);

/** The workflow files that actually exist, as classificationProblems expects to see them. */
export function workflowFilesIn(dir) {
  return readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .map((f) => `.github/workflows/${f}`);
}

/** Pure. Every workflow file is classified exactly once, and no entry names a file that is gone. */
export function classificationProblems(files, watched = WATCHED, notWatched = NOT_WATCHED) {
  const out = [];
  const known = [...watched.keys(), ...notWatched.keys()].filter((p) => p.startsWith(".github/workflows/"));
  for (const f of files) {
    if (!known.includes(f)) out.push(`${f}: in neither WATCHED nor NOT_WATCHED — classify it (a red streak there would be unread)`);
  }
  for (const p of known) {
    if (!files.includes(p)) out.push(`${p}: classified here but no such workflow file — remove the entry`);
    if (watched.has(p) && notWatched.has(p)) out.push(`${p}: both WATCHED and NOT_WATCHED`);
  }
  return out;
}

/** Pure. `conclusions` newest first. `oldest` indexes the earliest red run of the streak.
 * `unknown` is the first conclusion seen that is in none of RED/GREEN/NO_VERDICT — it still
 * ends the streak (report-only tool, day one) but must be named, never silently treated green. */
export function streakVerdict(conclusions, k = K) {
  let judged = 0;
  let length = 0;
  let oldest = -1;
  let unknown = null;
  for (let i = 0; i < conclusions.length; i += 1) {
    if (NO_VERDICT.has(conclusions[i])) continue;
    judged += 1;
    if (!RED.has(conclusions[i])) {
      if (!GREEN.has(conclusions[i])) unknown = conclusions[i];
      break;
    }
    length += 1;
    oldest = i;
  }
  if (judged === 0) return { kind: "no-runs", length: 0, oldest: -1, unknown: null };
  return { kind: length >= k ? "red" : "none", length, oldest, unknown };
}

/** Pure. One report line for one workflow's runs payload. */
export function rowFor(label, runs) {
  const sorted = [...runs]
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || b.id - a.id)
    .slice(0, N);
  const v = streakVerdict(sorted.map((r) => r.conclusion));
  const unknownSuffix = v.unknown ? `; unknown conclusion ${v.unknown}` : "";
  if (v.kind === "no-runs") return { red: false, line: `  no runs  ${label}: no judged completed run on ${BRANCH} in the last ${N}` };
  if (v.kind === "none") return { red: false, line: `  ok       ${label}${v.length ? ` (last ${v.length} red, below ${K})` : ""}${unknownSuffix}` };
  const judged = sorted.filter((r) => !NO_VERDICT.has(r.conclusion)).length;
  const open = v.length === judged && sorted.length === N; // every run in a full window is red
  const first = sorted[v.oldest];
  return {
    red: true,
    line:
      `  RED      ${label}: ${open ? "≥" : ""}${v.length} consecutive red run(s)` +
      `${open ? " — began before this window" : ""}; earliest in window ${first.created_at} ${first.html_url}${unknownSuffix}`,
  };
}

/** Pure. Whether main() should read the API, skip (local, no token), or fail (CI, no token —
 * a check that skips in CI is lesson L8 again). */
export function tokenVerdict({ token, inCi }) {
  if (token) return "run";
  return inCi ? "fail" : "skip";
}

/** Pure. Whether this check's OWN error (an unreadable Actions API, a malformed payload, an
 * unresolved dynamic Pages workflow, no derivable owner/repo slug) is fatal or merely reported
 * — same rule as check-ci-liveness.mjs's header, "FATAL IN CI, REPORTED LOCALLY": CI's workflow
 * step hands over a real token, so an unreachable API there means the check could not run where
 * it must; a local or container GH_TOKEN is often a git-proxy credential with no `actions: read`
 * scope at all, and failing a developer's preflight over that is how a gate gets switched off.
 * Classification problems (a workflow file in neither WATCHED nor NOT_WATCHED) do NOT go through
 * this — that is a tree defect, not an environment one, and stays fatal everywhere; main() never
 * routes it here. */
export function ownErrorVerdict({ inCi }) {
  return inCi ? "fatal" : "reported";
}

/** Pure. The process exit code once this check has hit its own error (or not). */
export function exitCodeFor({ inCi, ownError }) {
  if (!ownError) return 0;
  return ownErrorVerdict({ inCi }) === "fatal" ? 1 : 0;
}

/** Pure. owner/repo from any remote URL form (https, ssh, a proxy path ending in owner/repo). */
export function slugFromRemote(url) {
  const m = /([^/:]+)\/([^/]+?)(?:\.git)?\/?$/.exec(String(url).trim());
  if (!m) throw new Error(`cannot derive owner/repo from origin URL`);
  return `${m[1]}/${m[2]}`;
}

/** Reads the Actions API through `fetchImpl`. Throws on any HTTP error or unresolved workflow. */
export async function scan(fetchImpl, slug, apiOpts = {}) {
  const get = (p) => apiWith(fetchImpl, p, apiOpts);
  const listed = [];
  for (let page = 1; ; page += 1) {
    const body = await get(`/repos/${slug}/actions/workflows?per_page=100&page=${page}`);
    if (!Array.isArray(body?.workflows)) throw new Error(`GET /repos/${slug}/actions/workflows: no workflows array`);
    listed.push(...body.workflows);
    if (body.workflows.length < 100) break;
  }
  const byPath = new Map(listed.map((w) => [w.path, w]));
  const missing = [...WATCHED].filter(([p]) => !byPath.has(p));
  // The dynamic Pages path never lives in the tree, so its absence from the listing can only
  // mean the API itself is broken or empty — that stays fatal. A workflow FILE can be missing
  // from the listing because it is new on this branch (not yet run) or was just renamed; that
  // is not this check's own error, so it is skipped and named instead of thrown.
  const missingDynamic = missing.filter(([p]) => !p.startsWith(".github/workflows/"));
  if (missingDynamic.length) {
    throw new Error(
      `the Actions API lists no workflow for ${missingDynamic.map(([p, label]) => `"${label}" (${p})`).join(", ")} — renamed or removed`,
    );
  }
  const skipPaths = new Set(missing.map(([p]) => p));
  const rows = [];
  for (const [path, label] of WATCHED) {
    if (skipPaths.has(path)) {
      console.log(`${path}: not yet listed by the Actions API (new on this branch?) — not read`);
      continue;
    }
    const workflow = byPath.get(path);
    if (/^disabled_[a-z_]+$/.test(workflow.state)) {
      rows.push({ red: false, disabled: true, line: `  DISABLED ${label}: ${workflow.state}` });
      continue;
    }
    const runsPath = `/repos/${slug}/actions/workflows/${workflow.id}/runs?branch=${BRANCH}&status=completed&per_page=${N}`;
    const body = await get(runsPath);
    if (!Array.isArray(body?.workflow_runs)) throw new Error(`GET ${runsPath}: no workflow_runs array`);
    rows.push(rowFor(label, body.workflow_runs));
  }
  return rows;
}

// One summary line carries both counts: preflight's classifyStep keeps only the first line its
// `surface` matches, so a count printed on a second line would be dropped there.
function print(rows, log = console.log) {
  for (const r of rows) log(r.line);
  const disabled = rows.filter((r) => r.disabled).length;
  const red = rows.filter((r) => r.red).length;
  const off = disabled > 0 ? ` and ${disabled} disabled mainline workflow(s)` : "";
  log(
    red === 0 && disabled === 0
      ? "\nno red streak"
      : `\n${red} red streak(s) of ${K}+${off} on ${BRANCH} — REPORTED, not fatal (day one, by design). Read the run and fix the workflow or the setting behind it.`,
  );
}

/** The `surface` pattern of this check's live step, read from preflight's own source. */
function streakStepSurface(source) {
  const step = source.split('cmd: ["node", "scripts/check-mainline-workflow-streaks.mjs"],')[1] ?? "";
  const pattern = step.slice(0, step.indexOf("\n  },")).match(/^\s*surface: \/(.+)\/,$/m);
  if (!pattern) throw new Error("scripts/preflight.mjs: no surface pattern on the mainline workflow streak step");
  return new RegExp(pattern[1]);
}

function fixtureRows(path) {
  const body = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(body?.workflow_runs)) throw new Error(`${path}: not a runs payload (no workflow_runs array)`);
  return [rowFor(body.workflow_runs[0]?.name ?? path, body.workflow_runs)];
}

// SYNTHETIC — shaped after GitHub's REST reference for "List workflow runs for a workflow"
// (GET /repos/{owner}/{repo}/actions/workflows/{workflow_id}/runs); ids, times and URLs are
// invented. Swap for a real Pages payload captured by this check in CI once it has run there.
const SYNTHETIC_PAGES_RUNS = {
  total_count: 1800,
  workflow_runs: Array.from({ length: N }, (_, i) => ({
    id: 9000 - i,
    name: "pages build and deployment",
    path: "dynamic/pages/pages-build-deployment",
    head_branch: BRANCH,
    event: "dynamic",
    status: "completed",
    conclusion: "failure",
    created_at: `2026-09-${String(26 - i).padStart(2, "0")}T06:00:00Z`,
    html_url: `https://github.com/OWNER/REPO/actions/runs/${9000 - i}`,
  })),
};

async function selfTest() {
  let pass = 0;
  let fail = 0;
  const t = (name, ok) => {
    if (ok) pass += 1;
    else { fail += 1; console.error(`  ✗ ${name}`); }
  };
  const kind = (c, k) => streakVerdict(c, k).kind;
  t("3 failures → streak 3", kind(["failure", "failure", "failure"]) === "red" && streakVerdict(["failure", "failure", "failure"]).length === 3);
  t("latest success → none", kind(["success", "failure", "failure"]) === "none");
  t("[] → no runs, not fatal", kind([]) === "no-runs");
  t("2 failures with K=3 → none", kind(["failure", "failure"], 3) === "none");
  t("timed_out and startup_failure are red", kind(["timed_out", "startup_failure", "failure"]) === "red");
  t("a cancelled run neither breaks nor extends a streak", streakVerdict(["cancelled", "failure", "failure", "failure", "success"]).length === 3);
  t("only cancelled/skipped → no runs", kind(["cancelled", "skipped"]) === "no-runs");
  t(
    "an unknown conclusion ends the streak and is reported, never treated green",
    (() => { const v = streakVerdict(["stale", "failure", "failure"]); return v.kind !== "red" && v.unknown === "stale"; })(),
  );

  const dir = mkdtempSync(join(tmpdir(), "streaks-"));
  const fx = join(dir, "pages-runs.json");
  writeFileSync(fx, JSON.stringify(SYNTHETIC_PAGES_RUNS));
  const [row] = fixtureRows(fx);
  t("--fixture: the synthetic Pages payload reads as red, ≥10, dated", row.red && row.line.includes("≥10") && row.line.includes("2026-09-17T06:00:00Z"));
  writeFileSync(join(dir, "bad.json"), "{}");
  t("--fixture: a payload of the wrong shape throws", (() => { try { fixtureRows(join(dir, "bad.json")); return false; } catch { return true; } })());
  rmSync(dir, { recursive: true, force: true });

  t("every workflow file classified → clean", classificationProblems([...WATCHED.keys(), ...NOT_WATCHED.keys()].filter((p) => p.startsWith("."))).length === 0);
  t("an unclassified workflow file is named", classificationProblems([".github/workflows/new.yml", ...[...WATCHED.keys(), ...NOT_WATCHED.keys()].filter((p) => p.startsWith("."))]).some((p) => p.includes("new.yml")));
  t("a stale classification is named", classificationProblems([]).some((p) => p.includes("codeql.yml")));

  // workflowFilesIn: pins the real readdir + extension-filter + path-prefix wiring, not just
  // the pure classifier above it — a mutated readdir call or a dropped filter would still pass
  // classificationProblems() alone.
  const wfDir = mkdtempSync(join(tmpdir(), "streaks-wf-"));
  for (const p of [...WATCHED.keys(), ...NOT_WATCHED.keys()].filter((p) => p.startsWith(".github/workflows/"))) {
    writeFileSync(join(wfDir, p.replace(".github/workflows/", "")), "");
  }
  writeFileSync(join(wfDir, "new.yml"), "");
  writeFileSync(join(wfDir, "ignore.txt"), ""); // non-yaml, must be filtered out
  const wfProblems = classificationProblems(workflowFilesIn(wfDir));
  t("workflowFilesIn: a temp dir with one unclassified file yields exactly one problem, naming it", wfProblems.length === 1 && wfProblems[0].includes("new.yml"));
  rmSync(wfDir, { recursive: true, force: true });

  t("tokenVerdict: empty token in CI → fail", tokenVerdict({ token: "", inCi: true }) === "fail");
  t("tokenVerdict: empty token outside CI → skip", tokenVerdict({ token: "", inCi: false }) === "skip");
  t("tokenVerdict: a real token → run, in or out of CI", tokenVerdict({ token: "x", inCi: true }) === "run" && tokenVerdict({ token: "x", inCi: false }) === "run");

  t("ownErrorVerdict: fatal in CI", ownErrorVerdict({ inCi: true }) === "fatal");
  t("ownErrorVerdict: reported outside CI", ownErrorVerdict({ inCi: false }) === "reported");
  t("exitCodeFor: no error → 0 regardless of CI", exitCodeFor({ inCi: true, ownError: false }) === 0 && exitCodeFor({ inCi: false, ownError: false }) === 0);
  t("exitCodeFor: an own error is fatal (1) in CI", exitCodeFor({ inCi: true, ownError: true }) === 1);
  t("exitCodeFor: the same own error is reported (0) outside CI", exitCodeFor({ inCi: false, ownError: true }) === 0);

  t("slug from https", slugFromRemote("https://github.com/o/r.git") === "o/r");
  t("slug from ssh", slugFromRemote("git@github.com:o/r.git") === "o/r");
  t("slug from a proxy path", slugFromRemote("http://proxy@127.0.0.1:1/git/o/r") === "o/r");

  // scan() over a fake API: one red workflow, a missing workflow, an HTTP error.
  const res = (status, body) => ({ ok: status < 400, status, statusText: String(status), headers: new Map(), json: async () => body, text: async () => "" });
  const listing = (paths) => ({ workflows: paths.map((path, id) => ({ id: id + 1, path, state: "active" })) });
  const allPaths = [...WATCHED.keys()];
  const green = { workflow_runs: [{ id: 1, conclusion: "success", created_at: "2026-09-26T00:00:00Z", html_url: "u" }] };
  const calledRunsUrls = [];
  const fake = (over) => async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/actions/workflows")) return res(200, over.list ?? listing(allPaths));
    calledRunsUrls.push(url);
    if (over.runsStatus) return res(over.runsStatus, {});
    return res(200, u.pathname.includes("/workflows/1/") ? SYNTHETIC_PAGES_RUNS : green);
  };
  const opts = { attempts: 1, wait: async () => {} };
  const rows = await scan(fake({}), "o/r", opts);
  t("scan: exactly the Pages workflow is red", rows.filter((r) => r.red).length === 1 && rows[0].red && rows.length === WATCHED.size);
  t(
    "scan: every runs request reads completed runs, N per page",
    calledRunsUrls.length > 0 && calledRunsUrls.every((u) => u.includes("status=completed") && u.includes(`per_page=${N}`)),
  );
  const disabledList = listing(allPaths);
  const macWorkflow = disabledList.workflows.find((w) => w.path.endsWith("/mac-runner-auto.yml"));
  macWorkflow.state = "disabled_manually";
  calledRunsUrls.length = 0;
  const rowsWithDisabled = await scan(fake({ list: disabledList }), "o/r", opts);
  const macRow = rowsWithDisabled.find((r) => r.line.includes("Mac runner (automatic)"));
  t("scan: disabled Mac workflow supersedes its historical success", macRow?.disabled === true &&
    macRow.red === false && macRow.line.includes("disabled_manually") &&
    !calledRunsUrls.some((url) => new URL(url).pathname.includes(`/workflows/${macWorkflow.id}/`)));
  const reported = [];
  print(rowsWithDisabled, (line) => reported.push(line));
  t("scan: disabled workflows reach the report-only summary", reported.some((line) =>
    line.includes(`1 disabled mainline workflow(s) on ${BRANCH} — REPORTED`)));
  // Preflight keeps one line per step, so the summary has to survive its real classifier with
  // the real `surface` of this step: a second summary line is a finding nobody reads.
  const surface = streakStepSurface(readFileSync(join(repo, "scripts/preflight.mjs"), "utf8"));
  const kept = (rs) => {
    const out = [];
    print(rs, (line) => out.push(line));
    return classifyStep({ status: 0, combined: out.join("\n"), selfSkipsWithout: "GITHUB_TOKEN", envSet: true, surface });
  };
  const redRow = { red: true, line: "  RED one" };
  const offRow = { red: false, disabled: true, line: "  DISABLED two: disabled_manually" };
  const okRow = { red: false, line: "  ok three" };
  const both = kept([redRow, redRow, offRow, okRow]);
  t("preflight keeps both counts when a red streak and a disabled workflow coexist",
    both.verdict === "reported" && /\b2 red streak\(s\)/.test(both.line) && /\b1 disabled mainline workflow\(s\)/.test(both.line));
  const onlyOff = kept([offRow, okRow]);
  t("preflight reports a disabled workflow when nothing is red",
    onlyOff.verdict === "reported" && /\b0 red streak\(s\)/.test(onlyOff.line) && /\b1 disabled mainline workflow\(s\)/.test(onlyOff.line));
  const onlyRed = kept([redRow, okRow]);
  t("preflight reports a red streak alone, without a disabled count",
    onlyRed.verdict === "reported" && /\b1 red streak\(s\)/.test(onlyRed.line) && !/disabled/.test(onlyRed.line));
  t("preflight reads neither finding as ok", kept([okRow]).verdict === "ok");
  const threw = async (f, needle) => { try { await f(); return false; } catch (e) { return String(e.message).includes(needle); } };
  t(
    "scan: the dynamic Pages path missing from the listing still fails, named",
    await threw(() => scan(fake({ list: listing(allPaths.filter((p) => p.startsWith(".github/workflows/"))) }), "o/r", opts), "pages build and deployment"),
  );
  const rowsMissingFile = await scan(fake({ list: listing(allPaths.filter((p) => !p.endsWith("codeql.yml"))) }), "o/r", opts);
  t(
    "scan: a watched workflow FILE missing from the listing is skipped, not thrown",
    rowsMissingFile.length === WATCHED.size - 1 && !rowsMissingFile.some((r) => r.line.includes("CodeQL")),
  );
  t("scan: an HTTP error fails, naming the path", await threw(() => scan(fake({ runsStatus: 404 }), "o/r", opts), "/runs?branch=SignalGrid_Alpha"));

  // End-to-end: runLive()'s own-error path (a 401 the container's proxy token draws from the
  // real Actions API) actually goes through ownErrorVerdict/exitCodeFor — REPORTED, exit 0
  // off CI; FATAL, exit 1 in CI. Drives runLive() itself (main() minus argv dispatch), not
  // just the pure functions above — calling main() here would re-enter this same --self-test
  // branch, since process.argv still carries that flag.
  {
    const realFetch = globalThis.fetch;
    const savedEnv = { GITHUB_TOKEN: process.env.GITHUB_TOKEN, GH_TOKEN: process.env.GH_TOKEN };
    globalThis.fetch = async () => ({
      ok: false,
      status: 401,
      statusText: "Unauthorized",
      headers: new Map(),
      json: async () => ({}),
      text: async () => "",
    });
    process.env.GITHUB_TOKEN = "container-proxy-token";
    delete process.env.GH_TOKEN;
    try {
      t("runLive: a 401 from the API is REPORTED, exit 0 off CI", (await runLive({ inCi: false })) === 0);
      t("runLive: the same 401 is FATAL, exit 1 in CI", (await runLive({ inCi: true })) === 1);
    } finally {
      globalThis.fetch = realFetch;
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  }

  console.log(`mainline-workflow-streaks self-test: ${pass}/${pass + fail} passed`);
  return fail === 0 ? 0 : 1;
}

/** Read Actions only in the explicitly selected GitHub CI context.
 * Split out of main() so the self-test can drive this exact path — including its own-error
 * handling — with a fake global fetch, without re-entering the `--self-test` branch above it. */
async function runLive({ inCi }) {
  const files = workflowFilesIn(join(repo, ".github/workflows"));
  const problems = classificationProblems(files);
  if (problems.length) {
    for (const p of problems) console.error(`  ✗ ${p}`);
    return 1;
  }
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";
  const verdict = tokenVerdict({ token, inCi });
  if (verdict === "fail") {
    console.error("  ✗ no GITHUB_TOKEN/GH_TOKEN in CI — the workflow step lost its env block; a check that skips in CI is lesson L8 again.");
    return 1;
  }
  if (verdict === "skip") {
    console.log("SKIPPED — no GITHUB_TOKEN/GH_TOKEN (this check runs in CI)");
    return 0;
  }
  try {
    const slug = slugFromRemote(execFileSync("git", ["remote", "get-url", "origin"], { cwd: repo, encoding: "utf8" }));
    console.log("Mainline workflow red streaks — REPORT-ONLY (exit 0 on a streak by design; its own errors are FATAL in CI, REPORTED locally)");
    console.log(`window: last ${N} completed runs per workflow on ${BRANCH}, streak = ${K}+ red in a row, read ${new Date().toISOString()}\n`);
    print(await scan(fetch, slug));
    return 0;
  } catch (err) {
    if (ownErrorVerdict({ inCi }) === "fatal") {
      console.error(`  ✗ ${err.message}\nMainline workflow streak check FAILED on its own error — an API it could not read is not "no red streak".`);
    } else {
      console.log(
        `REPORTED — could not read the Actions API locally (${err.message}); this check is FATAL in CI, where GITHUB_TOKEN has actions:read`,
      );
    }
    return exitCodeFor({ inCi, ownError: true });
  }
}

async function main() {
  if (process.argv.includes("--self-test")) return selfTest();
  const fx = process.argv.indexOf("--fixture");
  if (fx !== -1) {
    const path = process.argv[fx + 1];
    if (!path) throw new Error("--fixture needs a path to a saved runs payload");
    console.log(`Mainline workflow red streaks — OFFLINE over ${path} (K=${K}, N=${N})`);
    print(fixtureRows(path));
    return 0;
  }
  if (usesGitHubCi(process.env)) return runLive({ inCi: true });
  // Preserve the existing source-file classification gate while migrating live reads.
  const problems = classificationProblems(workflowFilesIn(join(repo, ".github/workflows")));
  if (problems.length) { for (const problem of problems) console.error(problem); return 1; }
  return runGitLabCiObserver("streaks");
}

// Importing this file (e.g. for WATCHED/streakVerdict/tokenVerdict) must not run main() or
// call process.exit — that surprise is the same class of bug lesson L8 already names.
const invokedDirectly = isMainModule(process.argv[1], import.meta.url);
if (invokedDirectly) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error(`  ✗ ${err.message}\nMainline workflow streak check FAILED on its own error — an API it could not read is not "no red streak".`);
      process.exit(1);
    },
  );
}
