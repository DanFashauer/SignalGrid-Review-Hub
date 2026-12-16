#!/usr/bin/env node
// check-reviewed-tooling.mjs — DR-076 item 3: decides from the diff alone whether a change is plain tooling
// that may land through Second's queue without the owner, and prints `reviewed-tooling: eligible` or the
// exact reasons it is not. Fail-closed: anything it cannot read or does not recognise is NOT eligible, and
// "not eligible" only means "the owner merges it", exactly as before DR-076. This file is itself on the
// DR-076 item 2 list, so only the owner changes it.
//
//   node scripts/check-reviewed-tooling.mjs --base <ref> --head <ref>   # exit 0 eligible, 1 not, 64 usage
//   node scripts/check-reviewed-tooling.mjs --self-test
import { execFileSync } from "node:child_process";
import { isMainModule } from "./lib/is-main.mjs";
import { classifyDiff } from "./check-owner-gated-surfaces.mjs";

// Item 1: the only classifier rules a qualifying path may match (and only under scripts/).
export const ALLOWED_RULES = new Set(["scripts/**", "any proof harness", "any fixtures dir"]);

// Item 2: files that stay the owner's wherever they live.
export const OWNER_KEPT = [
  /^scripts\/check-owner-gated-surfaces\.mjs$/,
  /^scripts\/(mutation-guard|check-guard-registries|check-mutation-sharding)\.mjs$/,
  /^scripts\/(preflight|verify-breadth)\.mjs$/,
  /^scripts\/check-test-execution\.mjs$/,
  /launch-(profile|claims)/i,
  /publication-boundary/i,
  /^scripts\/lib\/land-branch-gate\.mjs$/,
  /merge[-_]?(queue|tick)/i,
  /^scripts\/check-decision-path-purity\.mjs$/,
  /^scripts\/check-reviewed-tooling\.mjs$/,
];
// Anything that calls the GitLab or GitHub merge API is merge tooling (item 2), wherever it lives.
const MERGE_API = /merge_requests\/[^\s"'`]*\/merge\b|\/pulls\/[^\s"'`]*\/merge\b|\bmerge_request_merge\b/;

const TEST_FILE = /(\.test\.[cm]?[jt]s$|_test\.py$|(^|\/)test_[^/]*\.py$|(^|\/)tests?\/|(^|\/)fixtures?\/|self-test)/;
const SKIP_ADDED = [
  [/\b(test|it|describe)\.(skip|todo|only)\b/, "adds a skipped/todo/only test"],
  [/\{\s*(skip|todo)\s*:/, "adds a test skip option"],
  [/pytest\.mark\.(skip|xfail)/, "adds a pytest skip/xfail"],
  [/\ballow_failure\b/, "adds allow_failure"],
  [/(^|[\s'"`,[(])--(quiet|silent)\b|(^|\s)-q\b/, "adds a quiet flag"],
  [/\|\|\s*(true|:)\b|\|\|\s*exit 0\b/, "swallows a failure (|| true / || exit 0)"],
  [/--no-verify\b/, "adds --no-verify"],
];
const ASSERTION = /\bassert\b|\bassert\.|\bexpect\(|\bok\(|\bequal\(|\bthrows\(|\brejects\(/;
const COMPARED = /[<>]=?|===?|!==?|\b(threshold|min|max|limit|floor|ceiling|bar|budget|target)\w*\b/i;

/**
 * Pure: the reasons a diff is not eligible ([] = eligible).
 * files: [{ path, status: "A"|"M"|"D"|"R", added: string[], removed: string[], content?: string }]
 */
export function reviewedToolingReasons(files, classify = classifyDiff) {
  if (!Array.isArray(files) || files.length === 0) return ["empty or unreadable diff (unknown is never eligible)"];
  const reasons = [];
  const scriptsTouched = files.some((f) => typeof f.path === "string" && f.path.startsWith("scripts/"));
  if (!scriptsTouched) reasons.push("touches nothing under scripts/ (DR-076 covers only scripts/ tooling)");
  for (const f of files) {
    if (typeof f.path !== "string" || !Array.isArray(f.added) || !Array.isArray(f.removed)) { reasons.push(`unreadable entry ${JSON.stringify(f.path)}`); continue; }
    const { matched } = classify([f.path]);
    for (const m of matched) {
      if (m.category !== "SAFETY_MACHINERY") reasons.push(`${f.path}: ${m.category} (${m.rule}) stays the owner's`);
      else if (!ALLOWED_RULES.has(m.rule) || !f.path.startsWith("scripts/")) reasons.push(`${f.path}: SAFETY_MACHINERY rule "${m.rule}" stays the owner's`);
    }
    if (OWNER_KEPT.some((re) => re.test(f.path))) reasons.push(`${f.path}: on the DR-076 item 2 list (owner's file)`);
    const text = [...f.added, f.content ?? ""].join("\n");
    if (MERGE_API.test(text)) reasons.push(`${f.path}: calls a merge API (merge tooling stays the owner's)`);
    if (f.status === "D" && TEST_FILE.test(f.path)) reasons.push(`${f.path}: deletes a test or fixture`);
    const prose = /\.md$/i.test(f.path); // a doc that SAYS "never --no-verify" weakens nothing; code and config do
    if (!prose) for (const line of f.added) for (const [re, why] of SKIP_ADDED) if (re.test(line)) reasons.push(`${f.path}: ${why}: ${line.trim().slice(0, 120)}`);
    if (TEST_FILE.test(f.path)) {
      const lost = f.removed.filter((l) => ASSERTION.test(l)).length - f.added.filter((l) => ASSERTION.test(l)).length;
      if (lost > 0) reasons.push(`${f.path}: removes ${lost} assertion line(s) net`);
    }
    // A line whose only change is a number, on a line that compares or names a bound: the owner decides.
    const shape = (l) => l.replace(/\d+(\.\d+)?/g, "#").trim();
    const removedByShape = new Map();
    for (const l of f.removed) if (/\d/.test(l)) removedByShape.set(shape(l), l);
    for (const l of f.added) {
      const old = removedByShape.get(shape(l));
      if (!prose && old !== undefined && old.trim() !== l.trim() && COMPARED.test(l)) reasons.push(`${f.path}: changes a compared number: "${old.trim().slice(0, 80)}" -> "${l.trim().slice(0, 80)}"`);
    }
  }
  return [...new Set(reasons)];
}

/** Parse `git diff --name-status` + `git diff -U0` into the file entries above. */
export function parseDiff(nameStatus, unified) {
  const files = new Map();
  for (const line of nameStatus.split("\n").filter(Boolean)) {
    const [st, ...paths] = line.split("\t");
    const path = paths[paths.length - 1];
    files.set(path, { path, status: st[0], added: [], removed: [] });
    if (st[0] === "R" && paths.length === 2) files.set(paths[0], { path: paths[0], status: "D", added: [], removed: [] });
  }
  let cur = null;
  for (const line of unified.split("\n")) {
    const m = line.match(/^diff --git a\/(.+) b\/(.+)$/);
    if (m) { cur = files.get(m[2]) ?? files.get(m[1]) ?? null; continue; }
    if (!cur || line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) cur.added.push(line.slice(1));
    else if (line.startsWith("-")) cur.removed.push(line.slice(1));
  }
  return [...files.values()];
}

function selfTest() {
  const ok = (name, files, wantEligible, wantMatch) => {
    const r = reviewedToolingReasons(files);
    const pass = wantEligible ? r.length === 0 : r.length > 0 && (!wantMatch || r.some((x) => wantMatch.test(x)));
    if (!pass) { console.error(`self-test FAILED: ${name}: ${JSON.stringify(r)}`); process.exit(1); }
  };
  const f = (path, added = [], removed = [], status = "M") => ({ path, status, added, removed });
  ok("plain tooling", [f("scripts/lib/commander-core.mjs", ["export const X = 1;"]), f("scripts/lib/commander-core.test.mjs", ["assert.equal(1, 1);"])], true);
  ok("docs beside tooling", [f("scripts/lib/a.mjs", ["x"]), f("docs/agent/BROKER.md", ["text"])], true);
  ok("empty", [], false, /empty/);
  ok("docs only", [f("docs/agent/BROKER.md", ["text"])], false, /nothing under scripts/);
  ok("classifier", [f("scripts/check-owner-gated-surfaces.mjs", ["x"])], false, /item 2/);
  ok("preflight", [f("scripts/preflight.mjs", ["x"])], false, /item 2/);
  ok("ci yaml", [f("scripts/a.mjs", ["x"]), f(".gitlab-ci.yml", ["x"])], false, /stays the owner's/);
  ok("decision path", [f("scripts/a.mjs", ["x"]), f("lib/signalgrid-core/src/x.ts", ["x"])], false, /stays the owner's/);
  ok("merge api", [f("scripts/lib/x.mjs", ["fetch(`${api}/merge_requests/${iid}/merge`)"])], false, /merge API/);
  ok("deleted test", [f("scripts/lib/x.test.mjs", [], ["assert.ok(1)"], "D")], false, /deletes a test/);
  ok("skip", [f("scripts/lib/x.test.mjs", ["test.skip('a', () => {})"])], false, /skipped/);
  ok("or true", [f("scripts/x.sh", ["run || true"])], false, /swallows/);
  ok("quiet", [f("scripts/x.mjs", ["spawn('pnpm', ['--silent'])"])], false, /quiet/);
  ok("lost assertion", [f("scripts/lib/x.test.mjs", ["// gone"], ["assert.equal(a, b);"])], false, /assertion/);
  ok("lowered threshold", [f("scripts/lib/x.mjs", ["if (rate >= 0.5) pass();"], ["if (rate >= 0.9) pass();"])], false, /compared number/);
  ok("self", [f("scripts/check-reviewed-tooling.mjs", ["x"])], false, /item 2/);
  ok("doc prose", [f("scripts/a.mjs", ["x"]), f("docs/agent/X.md", ["Never use `--no-verify` or `|| true`."])], true);
  ok("skip in a markdown under scripts is still prose, the script beside it is not", [f("scripts/README.md", ["--quiet"]), f("scripts/x.sh", ["a || true"])], false, /x\.sh: swallows/);
  ok("unreadable", [{ path: "scripts/x.mjs" }], false, /unreadable/);
  console.log("check-reviewed-tooling self-test: 19/19 cases pass");
}

if (isMainModule(process.argv[1], import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes("--self-test")) { selfTest(); process.exit(0); }
  const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
  const base = opt("--base"), head = opt("--head");
  if (!base || !head) { console.error("usage: check-reviewed-tooling.mjs --base <ref> --head <ref> | --self-test"); process.exit(64); }
  let files;
  try {
    const range = `${base}...${head}`;
    const ns = execFileSync("git", ["diff", "--name-status", "-M", range], { encoding: "utf8" });
    const u = execFileSync("git", ["diff", "-U0", "-M", range], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    files = parseDiff(ns, u);
  } catch (e) { files = null; console.error(`git diff failed: ${e.message}`); }
  const reasons = reviewedToolingReasons(files);
  if (reasons.length === 0) { console.log("reviewed-tooling: eligible"); process.exit(0); }
  console.log("reviewed-tooling: NOT eligible (the owner merges it)");
  for (const r of reasons) console.log(`- ${r}`);
  process.exit(1);
}
