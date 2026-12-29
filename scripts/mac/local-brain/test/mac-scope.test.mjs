// #2635 — the PR Mac check is "not applicable" only when EVERY changed path is on an explicit EXEMPT
// allowlist of prose and record locations; anything else is applicable.
//
// Part 1: the pure classifier (scripts/mac/mac-scope.mjs), and the CROSS-CHECK that no exempt pattern
// can match a file a macOS preflight run executes (support/derive-executed.mjs, test-only), a native/**
// path, or an Apple build file, with planted controls. Part 2: the workflow's LOGIC, taken from
// mac-runner-auto.yml itself — its `if:` expressions are evaluated and its `run:` scripts (the real
// scope step, with a stub `gh` on PATH, and the real not-applicable step) are executed in bash, for
// both branches. Part 3: planted-defect controls — the same properties run against mutated copies of
// the workflow must FAIL. (WORKFLOW_PATH=<file> runs the properties against another copy.)
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { scratchGitOk } from "../../../lib/scratch-git.mjs";
// These ride this already-wired test file: the GitLab SSH check tests and the forge-state migration's command tests.
import "./gitlab-ssh-check.test.mjs";
import "./migrate-forge-state-hosts.test.mjs";
import { classifyMacScope as rawClassify, decide as rawDecide, exemptPattern, EXEMPT, outputLines, NOT_APPLICABLE_TEXT, PAGE_SIZE, parseNameStatus, gitChangedFiles } from "../../mac-scope.mjs";
import { deriveExecuted, parseStepListing } from "./support/derive-executed.mjs";

// A real checkout always tracks files; an EMPTY list is refused, so fixtures carry a neutral one.
const TRACKED = ["docs/__fixture__.md"];
const classifyMacScope = (i) => (i !== null && typeof i === "object" && !("tracked" in i) ? rawClassify({ tracked: TRACKED, ...i }) : rawClassify(i));
const decide = (i) => rawDecide("listTracked" in i ? i : { listTracked: () => TRACKED, ...i });

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..", "..");
const WORKFLOW = process.env.WORKFLOW_PATH || join(ROOT, ".github", "workflows", "mac-runner-auto.yml");

// ───────────────────────── Part 1: the pure function ─────────────────────────
const f = (filename, extra = {}) => ({ filename, status: "modified", ...extra });
const judge = (files, changedFiles = files?.length) => classifyMacScope({ files, changedFiles });

test("the exempt allowlist: prose under docs/ and the lane record directories are not applicable", () => {
  for (const path of [
    "docs/README.md", "docs/agent/LOOP.md", "docs/agent/deep/nested/x.md", "docs/café.md",
    "artifacts/lane-messages/m.json", "artifacts/lane-messages/archive/m.json", "artifacts/lane-messages/README.md",
    "artifacts/raised-hands/r.json", "artifacts/raised-hands/README.md",
    "artifacts/agent-heartbeats/h.json", "artifacts/agent-heartbeats/README.md",
  ]) {
    const v = judge([f(path)]);
    assert.equal(v.sensitive, false, `${path}: ${v.reason}`);
    assert.equal(v.reason, NOT_APPLICABLE_TEXT);
  }
});

test("every path NOT on the allowlist is applicable, including code no preflight step reaches", () => {
  for (const path of [
    // the issue's five, and what the slices run
    "native/ios/EnterpriseShell/App.swift", "native/README.md", "scripts/mac/lane-tick.sh", "scripts/mac/mac-scope.mjs",
    "validate-sim-macos.sh", "tool.sh", ".github/workflows/mac-runner-auto.yml", ".github/workflows/review-hub-ci.yml",
    "scripts/preflight.mjs", "scripts/lib/is-main.mjs", "package.json", "pnpm-lock.yaml", ".nvmrc", ".githooks/pre-push",
    "tsconfig.json", "patches/x.patch", "Makefile", "bin/runme",
    // code the old resolver did NOT reach: under the inversion it is applicable without any derivation
    "lib/other/src/index.ts", "scripts/some-unrun-tool.mjs", "tools/c.mjs", "nativeish/x.ts", "scripts/macOS-notes.md",
    // look-alikes of exempt entries
    "docs/x.json", "docs/x.html", "docs/agent/estate/x.sh", "docs/x.md.sh", "docs/x.mdx", "docs/x.MD", "docs/tsconfig.json", "docs",
    "DOCS/x.md", "Docs/x.md", "docsx/a.md", "x/docs/a.md", "README.md", ".claude/skills/a/SKILL.md", ".claude/CLAUDE.md",
    "artifacts/lane-messages-x/m.json", "artifacts/lane-messages.json", "artifacts/sim-results/shot.png", "artifacts/sim-results/run.log",
    "artifacts/sim-results/x.body", "artifacts/sim-requests/x.sh", "artifacts/sim-requests/sub/x.mjs", "artifacts/raised-hands/r.js",
    "artifacts/connector-emulator/results.json", "fixtures/connectors/emulator/a.json", "tools/x/shell.html", "artifacts/live-evidence/mac-run.json",
    // malformed spellings of an exempt path
    "/docs/a.md", "docs//a.md", "docs/./a.md", "docs/../scripts/a.md", "docs\\a.md", "docs/a\n.md", "docs/a.md ", "docs/.md",
  ]) {
    const v = judge([f(path)]);
    assert.equal(v.sensitive, true, `${JSON.stringify(path)} must be applicable`);
    assert.match(v.reason, /not on the exempt list/, path);
  }
});

test("a mixed PR (one exempt file plus one non-exempt) is applicable; two exempt files are not (control)", () => {
  const v = judge([f("docs/a.md"), f("lib/x.ts")]);
  assert.equal(v.sensitive, true);
  assert.match(v.reason, /lib\/x\.ts/);
  assert.deepEqual(v.matched, ["lib/x.ts"]);
  assert.equal(judge([f("artifacts/lane-messages/a.json"), f("docs/b.md")]).sensitive, false);
});

test("an empty diff is not 'not applicable' (nothing was judged)", () => {
  const v = judge([], 0);
  assert.equal(v.sensitive, true);
  assert.match(v.reason, /empty diff/);
});

test("unreadable or ambiguous input is applicable, never not-applicable", () => {
  const cases = {
    "null input": null,
    "undefined input": undefined,
    "string input": "docs/a.md",
    "files not an array": { files: "docs/a.md", changedFiles: 1 },
    "files null (API error)": { files: null, changedFiles: 1 },
    "files an object (API error body)": { files: { message: "Bad credentials" }, changedFiles: 1 },
    "count missing": { files: [f("docs/a.md")] },
    "count a string": { files: [f("docs/a.md")], changedFiles: "1" },
    "count NaN": { files: [f("docs/a.md")], changedFiles: NaN },
    "count negative": { files: [f("docs/a.md")], changedFiles: -1 },
    "count fractional": { files: [f("docs/a.md")], changedFiles: 1.5 },
    "truncated list (fewer than reported)": { files: [f("docs/a.md")], changedFiles: 2 },
    "stale list (more than reported)": { files: [f("docs/a.md"), f("docs/b.md")], changedFiles: 1 },
    "entry is null": { files: [null], changedFiles: 1 },
    "entry is a string": { files: ["docs/a.md"], changedFiles: 1 },
    "entry has no filename": { files: [{ status: "modified" }], changedFiles: 1 },
    "entry filename empty": { files: [f("")], changedFiles: 1 },
    "entry filename a number": { files: [{ filename: 7 }], changedFiles: 1 },
    "renamed with no previous path": { files: [f("docs/b.md", { status: "renamed" })], changedFiles: 1 },
    "copied with no previous path": { files: [f("docs/b.md", { status: "copied" })], changedFiles: 1 },
    "previous path not a string": { files: [f("docs/b.md", { status: "renamed", previous_filename: 5 })], changedFiles: 1 },
    "previous path empty": { files: [f("docs/b.md", { status: "renamed", previous_filename: "" })], changedFiles: 1 },
    "tracked list absent": { files: [f("docs/a.md")], changedFiles: 1, tracked: undefined },
    "tracked list empty": { files: [f("docs/a.md")], changedFiles: 1, tracked: [] },
    "tracked list not an array": { files: [f("docs/a.md")], changedFiles: 1, tracked: "docs/a.md" },
  };
  for (const [name, input] of Object.entries(cases)) {
    const v = name.startsWith("tracked") ? rawClassify(input) : classifyMacScope(input);
    assert.equal(v.sensitive, true, name);
    assert.notEqual(v.reason, NOT_APPLICABLE_TEXT, name);
  }
});

test("a list as long as one page is applicable (a second page may exist); one short of it is judged", () => {
  const docs = (n) => Array.from({ length: n }, (_, i) => f(`docs/d${i}.md`));
  const full = judge(docs(PAGE_SIZE));
  assert.equal(full.sensitive, true);
  assert.match(full.reason, /too long/);
  assert.equal(judge(docs(PAGE_SIZE - 1)).sensitive, false);
  assert.equal(judge(docs(250), 250).sensitive, true);
});

test("a rename is judged on BOTH paths: either side off the list is applicable", () => {
  const v = judge([f("docs/moved.md", { status: "renamed", previous_filename: "scripts/mac/old-notes.md" })]);
  assert.equal(v.sensitive, true);
  assert.deepEqual(v.matched, ["scripts/mac/old-notes.md"]);
  assert.equal(judge([f("native/new.md", { status: "renamed", previous_filename: "docs/old.md" })]).sensitive, true);
  assert.equal(judge([f("docs/new.md", { status: "copied", previous_filename: "lib/x/README.md" })]).sensitive, true);
  assert.equal(judge([f("docs/b.md", { status: "renamed", previous_filename: "docs/a.md" })]).sensitive, false, "control");
});

test("a deletion is judged on the path it removed", () => {
  for (const path of ["native/ios/Old.swift", "scripts/mac/retired.mjs", "validate-sim-macos.sh", "scripts/x/retired.sh", "lib/x/gone.ts"]) {
    assert.equal(judge([f(path, { status: "removed" })]).sensitive, true, path);
  }
  assert.equal(judge([f("docs/gone.md", { status: "removed" })]).sensitive, false);
});

test("a case-colliding path is applicable (docs/index.md beside an existing docs/INDEX.md)", () => {
  const v = classifyMacScope({ files: [f("docs/index.md", { status: "added" })], changedFiles: 1, tracked: ["docs/INDEX.md", "docs/a.md"] });
  assert.equal(v.sensitive, true);
  assert.match(v.reason, /case/i);
  assert.equal(classifyMacScope({ files: [f("docs/a.md", { status: "added" }), f("docs/A.md", { status: "added" })], changedFiles: 2, tracked: ["docs/other.md"] }).sensitive, true);
  // a rename's previous path collides too
  assert.equal(classifyMacScope({ files: [f("docs/new.md", { status: "renamed", previous_filename: "docs/Old.md" })], changedFiles: 1, tracked: ["docs/old.md"] }).sensitive, true);
  assert.equal(classifyMacScope({ files: [f("docs/b.md", { status: "added" })], changedFiles: 1, tracked: ["docs/INDEX.md"] }).sensitive, false, "control");
  assert.equal(decide({ fetchFiles: () => [f("docs/b.md")], changedFiles: "1", listTracked: () => { throw new Error("no git"); } }).sensitive, true, "a failed tracked listing is applicable");
});

test("an NFC and an NFD spelling of one name collide (docs/café.md beside docs/café.md)", () => {
  const nfc = "docs/café.md", nfd = "docs/café.md";
  assert.notEqual(nfc, nfd);
  const v = classifyMacScope({ files: [f(nfd, { status: "added" })], changedFiles: 1, tracked: [nfc, "docs/a.md"] });
  assert.equal(v.sensitive, true); assert.match(v.reason, /collid/i);
  assert.equal(classifyMacScope({ files: [f(nfc, { status: "added" }), f(nfd, { status: "added" })], changedFiles: 2, tracked: ["docs/a.md"] }).sensitive, true);
  assert.equal(classifyMacScope({ files: [f("docs/cafÉ.md", { status: "added" })], changedFiles: 1, tracked: [nfc] }).sensitive, true);
  assert.equal(classifyMacScope({ files: [f("docs/cafes.md", { status: "added" })], changedFiles: 1, tracked: [nfc] }).sensitive, false, "control");
});

test("decide(): a throwing fetch, a string count and output lines fail closed; the decision takes no derivation", () => {
  const ok = decide({ fetchFiles: () => [f("docs/a.md")], changedFiles: "1" });
  assert.equal(ok.sensitive, false, "the workflow passes the count as a string; no derive() is needed");
  assert.equal(decide({ fetchFiles: () => { throw new Error("HTTP 502"); }, changedFiles: "1" }).sensitive, true);
  assert.equal(decide({ fetchFiles: () => [f("docs/a.md")], changedFiles: "" }).sensitive, true);
  assert.equal(decide({ fetchFiles: () => [f("docs/a.md")], changedFiles: undefined }).sensitive, true);
  assert.equal(decide({ fetchFiles: () => [f("docs/a.md")], changedFiles: "1", listTracked: () => [] }).sensitive, true);
  // A derive() hook, if a caller still passes one, is never called: the verdict cannot depend on it.
  let called = false;
  assert.equal(decide({ fetchFiles: () => [f("docs/a.md")], changedFiles: "1", derive: () => { called = true; throw new Error("x"); } }).sensitive, false);
  assert.equal(called, false);
  assert.equal(outputLines({ sensitive: true, reason: "a\nb\r\nc" }), "sensitive=true\nreason=a b c\n");
});

test("the decision module does not import or call the resolver", () => {
  const src = readFileSync(join(ROOT, "scripts", "mac", "mac-scope.mjs"), "utf8");
  assert.doesNotMatch(src, /from\s+["'][^"']*derive-executed|import\(\s*["'][^"']*derive-executed|deriveExecuted\s*\(|["']--list-steps["']/);
  assert.match("import { deriveExecuted } from \"./x/derive-executed.mjs\";", /from\s+["'][^"']*derive-executed/, "control: the pattern catches an import");
  assert.ok(Array.isArray(EXEMPT) && EXEMPT.length > 0 && EXEMPT.length <= 10, `a small allowlist (${EXEMPT.length})`);
  for (const e of EXEMPT) assert.ok(e.pattern && e.re instanceof RegExp && e.why, `each entry is named, anchored and commented: ${e.pattern}`);
});

// ───────────────── the CROSS-CHECK: no exempt pattern may reach anything macOS executes ─────────────────
const APPLE = /(^|\/)(project\.yml)$|\.(swift|plist|xcconfig|pbxproj|entitlements|sh|bash|zsh|command)$/i;
/** Every way `list` would exempt something it must not. Empty = the list is safe against this tree. */
function crossCheck(list, derived, tracked) {
  const bad = [];
  const hit = (p) => exemptPattern(p, list);
  for (const p of derived.files) if (hit(p)) bad.push(`derived file ${p} matches ${hit(p)}`);
  for (const p of tracked) {
    if (derived.dirs.some((d) => p.startsWith(d)) && hit(p)) bad.push(`${p} (in a derived package) matches ${hit(p)}`);
    if (p.startsWith("native/") && hit(p)) bad.push(`native path ${p} matches ${hit(p)}`);
    if (APPLE.test(p) && hit(p)) bad.push(`Apple/shell build file ${p} matches ${hit(p)}`);
  }
  for (const p of ["native/README.md", "native/ios/x.md", "docs/x.swift", "docs/Info.plist", "docs/project.yml", "docs/x.xcconfig", "docs/x.pbxproj", "artifacts/sim-results/x.sh"]) if (hit(p)) bad.push(`synthetic ${p} matches ${hit(p)}`);
  return bad;
}
const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 }).split("\0").filter(Boolean);
const derived = deriveExecuted(ROOT);

test("cross-check: no exempt pattern matches a derived file, a file in a derived package, a native/** path or an Apple build file", () => {
  assert.ok(derived.files.length > 100, `derived ${derived.files.length} files`);
  for (const must of ["scripts/preflight.mjs", "scripts/check-shell.mjs", "scripts/mac/build-tick-stages.mjs", "scripts/lib/preflight-slice.mjs"]) assert.ok(derived.files.includes(must), `${must} is derived`);
  assert.ok(tracked.some((p) => p.startsWith("native/")) && tracked.some((p) => p.endsWith(".swift")), "the tree has native files to check");
  assert.deepEqual(crossCheck(EXEMPT, derived, tracked), []);
  // every derived file, and every tracked file in a derived package, classifies applicable through the real classifier
  const leaked = derived.files.filter((p) => !classifyMacScope({ files: [f(p)], changedFiles: 1 }).sensitive);
  assert.deepEqual(leaked, []);
});

test("cross-check controls: an exempt entry that overlaps the derived set, native/** or an Apple file FAILS the check", () => {
  const plant = (pattern, re) => [...EXEMPT, { pattern, re, why: "planted" }];
  for (const [pattern, re] of [
    ["scripts/**", /^scripts\//],                                // overlaps the derived set
    ["scripts/check-shell.mjs", /^scripts\/check-shell\.mjs$/],  // one derived file
    ["lib/signalgrid-core/**", /^lib\/signalgrid-core\//],       // a derived package
    ["**/*.md", /\.md$/],                                        // reaches native/**/*.md
    ["**/*.swift", /\.swift$/], ["**/*.plist", /\.plist$/], ["**/project.yml", /(^|\/)project\.yml$/],
  ]) {
    assert.notDeepEqual(crossCheck(plant(pattern, re), derived, tracked), [], `planted ${pattern} not caught`);
  }
  // and the real list is clean, so the controls are not failing for another reason
  assert.deepEqual(crossCheck(EXEMPT, derived, tracked), []);
});

test("the exempt list covers real traffic: a docs-only or lane-record-only PR is not applicable against the real tree", () => {
  const sample = tracked.filter((p) => exemptPattern(p)).slice(0, 5);
  assert.ok(sample.length === 5, "the tree has exempt files");
  assert.equal(classifyMacScope({ files: sample.map((p) => f(p)), changedFiles: sample.length, tracked }).sensitive, false);
});

// ─────────── the resolver itself (test-only instrument of the cross-check), with its own controls ───────────
// (c): resolver shapes. A fixture tree whose preflight lists `steps`; lib/a, lib/b (depends on a), tools/.
function fixture(steps, { rootScripts = {}, extra = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "mac-scope-c-"));
  const put = (rel, text) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); };
  put("scripts/preflight.mjs", `if (process.argv.includes("--list-steps")) console.log(${JSON.stringify(JSON.stringify(steps))});`);
  put("package.json", JSON.stringify({ name: "r", scripts: rootScripts }));
  put("lib/a/package.json", JSON.stringify({ name: "@w/a", scripts: { test: "echo a", y: "node a.mjs" } }));
  put("lib/a/a.mjs", "export {};");
  put("lib/b/package.json", JSON.stringify({ name: "@w/b", dependencies: { "@w/a": "workspace:*" }, scripts: { test: "echo b" } }));
  put("tools/b.mjs", "export {};");
  for (const [rel, text] of Object.entries(extra)) put(rel, text);
  return dir;
}
const derives = (steps, opts) => { const d = fixture(steps, opts); try { return deriveExecuted(d); } finally { rmSync(d, { recursive: true, force: true }); } };
const refuses = (steps, opts, re = /./) => { const d = fixture(steps, opts); try { assert.throws(() => deriveExecuted(d), re); } finally { rmSync(d, { recursive: true, force: true }); } };

test("(c1) `pnpm test -r`: a flag after the subcommand is followed (every package), `pnpm test` is not (control)", () => {
  assert.ok(derives([{ cmd: ["pnpm", "test", "-r"] }], { rootScripts: { test: "echo root" } }).dirs.includes("lib/a/"));
  assert.ok(derives([{ cmd: ["pnpm", "test", "--filter", "@w/a"] }], { rootScripts: { test: "echo root" } }).dirs.includes("lib/a/"));
  assert.deepEqual(derives([{ cmd: ["pnpm", "test"] }], { rootScripts: { test: "echo root" } }).dirs, []);
  assert.ok(derives([{ cmd: ["pnpm", "run", "t"] }], { rootScripts: { t: "pnpm test -r", test: "echo r" } }).dirs.includes("lib/b/"), "inside a script too");
  refuses([{ cmd: ["pnpm", "test", "--dir", "lib/a"] }], { rootScripts: { test: "echo" } }, /unresolv/i);
});

test("(c2) `bash -c '…pnpm…'` inside a script is followed; the same without pnpm adds nothing (control)", () => {
  const out = derives([{ cmd: ["pnpm", "run", "x"] }], { rootScripts: { x: "bash -c 'pnpm --filter @w/a run y'" } });
  assert.ok(out.dirs.includes("lib/a/"), `dirs ${out.dirs}`);
  assert.ok(derives([{ cmd: ["pnpm", "run", "x"] }], { rootScripts: { x: "bash -c 'pnpm --filter @w/a run y && echo ok'" } }).dirs.includes("lib/a/"));
  assert.ok(derives([{ cmd: ["pnpm", "run", "x"] }], { rootScripts: { x: "echo $(pnpm --filter @w/a run y)" } }).dirs.includes("lib/a/"));
  assert.deepEqual(derives([{ cmd: ["pnpm", "run", "x"] }], { rootScripts: { x: "bash -c 'echo hi'" } }).dirs, []);
  refuses([{ cmd: ["pnpm", "run", "x"] }], { rootScripts: { x: "bash -c 'pnpm --filter @w/ghost run y'" } }, /ghost/);
});

test("(c3) `...@w/a` pulls in its dependents; plain `@w/a` does not (control)", () => {
  assert.ok(derives([{ cmd: ["pnpm", "--filter", "...@w/a", "run", "test"] }]).dirs.includes("lib/b/"));
  assert.ok(derives([{ cmd: ["pnpm", "--filter=...@w/a", "run", "test"] }]).dirs.includes("lib/b/"));
  assert.ok(derives([{ cmd: ["pnpm", "-F", "...@w/a", "run", "test"] }]).dirs.includes("lib/b/"));
  assert.ok(!derives([{ cmd: ["pnpm", "--filter", "@w/a", "run", "test"] }]).dirs.includes("lib/b/"));
  assert.ok(derives([{ cmd: ["pnpm", "--filter", "@w/b...", "run", "test"] }]).dirs.includes("lib/a/"), "dependencies selector still works");
});

test("(c4) `cd x && node f` resolves f against x; an unresolvable cd throws; the file missing from the right dir throws (control)", () => {
  assert.ok(derives([{ cmd: ["pnpm", "run", "x"] }], { rootScripts: { x: "cd tools && node b.mjs" } }).files.includes("tools/b.mjs"));
  assert.ok(derives([{ cmd: ["bash", "-c", "cd tools && node b.mjs"] }]).files.includes("tools/b.mjs"));
  assert.ok(derives([{ cmd: ["pnpm", "run", "x"] }], { rootScripts: { x: "cd lib/a && pnpm run y" } }).dirs.includes("lib/a/"), "pnpm after cd runs that package's script");
  refuses([{ cmd: ["pnpm", "run", "x"] }], { rootScripts: { x: "cd $TOOLS && node b.mjs" } }, /b\.mjs|cd|unresolv/i);
  refuses([{ cmd: ["pnpm", "run", "x"] }], { rootScripts: { x: "node b.mjs" } }, /b\.mjs|unresolv/i);
});

test("(c5) a step run with npm, yarn or another package runner throws; the pnpm step derives (control)", () => {
  for (const cmd of [["npm", "run", "x"], ["yarn", "x"], ["npx", "x"], ["pnpx", "x"], ["bun", "run", "x"]]) refuses([{ cmd }], { rootScripts: { x: "echo" } }, /npm|yarn|npx|pnpx|bun|unresolv/i);
  refuses([{ cmd: ["pnpm", "run", "x"] }], { rootScripts: { x: "yarn --cwd lib/a test" } }, /yarn|unresolv/i);
  refuses([{ cmd: ["pnpm", "run", "x"] }], { rootScripts: { x: "bash -c 'npm run y'" } }, /npm|unresolv/i);
  assert.ok(derives([{ cmd: ["pnpm", "run", "x"] }], { rootScripts: { x: "echo" } }).files.includes("scripts/preflight.mjs"));
});

test("(c6) pnpm calls inside a shell script a step runs are followed; a script without them adds nothing (control)", () => {
  const sh = (body) => ({ "tools/y.sh": `#!/usr/bin/env bash\n${body}\n` });
  assert.ok(derives([{ cmd: ["bash", "tools/y.sh"] }], { extra: sh("pnpm --filter @w/a run y") }).dirs.includes("lib/a/"));
  assert.ok(derives([{ cmd: ["pnpm", "run", "x"] }], { rootScripts: { x: "bash tools/y.sh" }, extra: sh("pnpm --filter @w/a run y") }).dirs.includes("lib/a/"));
  assert.ok(derives([{ cmd: ["bash", "tools/y.sh"] }], { extra: { ...sh("bash tools/z.sh"), "tools/z.sh": "pnpm --filter @w/a run y\n" } }).dirs.includes("lib/a/"), "transitively");
  assert.deepEqual(derives([{ cmd: ["bash", "tools/y.sh"] }], { extra: sh("echo hi\n# pnpm --filter @w/ghost run y") }).dirs, [], "a comment is not a call");
  refuses([{ cmd: ["bash", "tools/y.sh"] }], { extra: sh("pnpm --filter @w/ghost run y") }, /ghost/);
  refuses([{ cmd: ["bash", "tools/y.sh"] }], { extra: sh("npm run y") }, /npm|unresolv/i);
});

test("(c7) a file token that does not resolve throws; a resolving one does not (control)", () => {
  refuses([{ cmd: ["node", "tools/missing.mjs"] }], {}, /missing\.mjs|unresolv/i);
  refuses([{ cmd: ["pnpm", "run", "x"] }], { rootScripts: { x: "node tools/missing.mjs" } }, /missing\.mjs|unresolv/i);
  refuses([{ cmd: ["bash", "./tools/missing.sh"] }], {}, /missing\.sh|unresolv/i);
  assert.ok(derives([{ cmd: ["node", "tools/b.mjs"] }]).files.includes("tools/b.mjs"));
});

// ───────────────────────── Part 2: the workflow's logic ─────────────────────────
/** The text of one top-level job, by id. */
const jobOf = (text, id) => {
  const at = text.indexOf(`\n  ${id}:\n`);
  if (at < 0) return "";
  const rest = text.slice(at + 1);
  const next = rest.slice(1).search(/\n  [a-z][a-z-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
};
/** A job's `if:` expression (job level, four spaces), `${{ }}` stripped. */
const jobIf = (job) => {
  const m = /^ {4}if: (.*)$/m.exec(job);
  return m ? m[1].replace(/^\$\{\{\s*|\s*\}\}$/g, "") : null;
};
/** A job's steps: { name, id, if, run, uses }. */
const stepsOf = (job) => {
  const body = job.slice(job.indexOf("\n    steps:\n") + "\n    steps:\n".length);
  return body.split(/\n(?= {6}- )/).filter((s) => s.trim()).map((block) => {
    const get = (re) => { const m = re.exec(block); return m ? m[1].trim() : null; };
    const run = /^ {8}run: \|\n((?: {10}.*\n?|\n)+)/m.exec(block);
    return {
      name: get(/^ {6}- name: (.*)$/m),
      id: get(/^ {8}id: (.*)$/m),
      if: (get(/^ {8}if: (.*)$/m) ?? "").replace(/^\$\{\{\s*|\s*\}\}$/g, "") || null,
      uses: get(/(?:^ {6}- |^ {8})uses: (.*)$/m),
      run: run ? run[1].replace(/^ {10}/gm, "") : (get(/^ {8}run: (?!\|)(.*)$/m) ?? null),
    };
  });
};

/** Evaluate a GitHub Actions `if:` expression over `ctx`, for the small grammar this workflow uses. */
function evalIf(expr, ctx, status) {
  if (expr === null) return status.success; // a missing `if:` means success()
  const literals = [];
  let js = expr.replace(/'([^']*)'/g, (_, s) => { literals.push(s); return `__S${literals.length - 1}__`; });
  js = js.replace(/\b(always|cancelled|success|failure)\(\)/g, (_, fn) => `__fn_${fn}`);
  js = js.replace(/[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)+/g, (p) => `__ctx(${JSON.stringify(p)})`);
  js = js.replace(/!=|==/g, (m) => (m === "!=" ? "!==" : "===")).replace(/__S(\d+)__/g, (_, i) => JSON.stringify(literals[Number(i)]));
  if (!/^[\s\w"'.!&|=()\-:\/,]*$/.test(js.replace(/__ctx\("[^"]*"\)/g, "X"))) throw new Error(`expression outside the supported grammar: ${expr}`);
  const walk = (path) => { let v = ctx; for (const k of path.split(".")) { v = v == null ? null : (k in v ? v[k] : null); } return v ?? null; };
  const fns = { __fn_always: true, __fn_cancelled: status.cancelled, __fn_success: status.success, __fn_failure: !status.success };
  const named = Object.keys(fns);
  // A job/step `if:` that names no status function gets the implicit `success() &&`.
  const hasStatus = /\b(always|cancelled|success|failure)\(\)/.test(expr);
  const value = new Function("__ctx", ...named, `return (${js});`)(walk, ...named.map((n) => fns[n]));
  return hasStatus ? Boolean(value) : status.success && Boolean(value);
}

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), "mac-scope-"));
  mkdirSync(join(dir, "bin"));
  const gh = join(dir, "bin", "gh");
  writeFileSync(gh, `#!/bin/bash\n[ -n "\${FAKE_GH_FAIL:-}" ] && { echo "HTTP 502" >&2; exit 1; }\ncat "\${FAKE_GH_JSON}"\n`);
  chmodSync(gh, 0o755);
  return dir;
}
const bash = (script, env, cwd = ROOT) => spawnSync("/bin/bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script], { cwd, env: { PATH: process.env.PATH, ...env }, encoding: "utf8" });

/**
 * Drive the workflow for one PR. Returns what the workflow would do:
 *   { scope: {result, outputs}, slicesRun, aggregate: "failed-draft"|"not-applicable"|"judges-slices", text }
 */
function drive(workflowText, { files, changedFiles = files?.length, ghFails = false, draft = false, scopeFails = false }) {
  const dir = sandbox();
  try {
    const scopeJob = jobOf(workflowText, "pr-mac-scope"), slices = jobOf(workflowText, "pr-mac-slices"), agg = jobOf(workflowText, "pr-mac-checks");
    const base = { github: { event_name: "pull_request", event: { pull_request: { draft } } } };

    // 1. the scope job: its real classifier step, a stub `gh`
    let scope = { result: "skipped", outputs: {} };
    if (scopeJob && evalIf(jobIf(scopeJob), base, { success: true, cancelled: false })) {
      const step = stepsOf(scopeJob).find((s) => s.id === "scope");
      const json = join(dir, "files.json"), out = join(dir, "github_output");
      writeFileSync(json, JSON.stringify(files ?? null)); writeFileSync(out, "");
      const r = scopeFails || !step?.run ? { status: 1 } : bash(step.run, {
        PATH: `${join(dir, "bin")}:${process.env.PATH}`, FAKE_GH_JSON: json, ...(ghFails ? { FAKE_GH_FAIL: "1" } : {}),
        GITHUB_OUTPUT: out, REPO: "o/r", PR_NUMBER: "7", PR_CHANGED_FILES: String(changedFiles ?? ""), GH_TOKEN: "x",
      });
      const outputs = {};
      for (const line of readFileSync(out, "utf8").split("\n")) { const i = line.indexOf("="); if (i > 0) outputs[line.slice(0, i)] = line.slice(i + 1); }
      scope = r.status === 0 ? { result: "success", outputs } : { result: "failure", outputs: {} };
    }

    // 2. the slice jobs
    const needs = { "pr-mac-scope": scope };
    const ctx = { ...base, needs };
    const slicesRun = evalIf(jobIf(slices), ctx, { success: scope.result === "success", cancelled: false });
    needs["pr-mac-slices"] = { result: slicesRun ? "success" : "skipped" };

    // 3. the aggregate: every step in order, as the runner would
    const aggCtx = { ...base, needs, steps: {} };
    if (!evalIf(jobIf(agg), aggCtx, { success: true, cancelled: false })) return { scope, slicesRun, aggregate: "not-run" };
    let ok = true, aggregate = "judges-slices", text = "", judged = false;
    const summary = join(dir, "summary"); writeFileSync(summary, "");
    for (const step of stepsOf(agg)) {
      const runs = evalIf(step.if, aggCtx, { success: ok, cancelled: false });
      if (step.id) aggCtx.steps[step.id] = { outcome: runs ? "success" : "skipped" };
      if (!runs) continue;
      if (step.run && /not-applicable|not applicable/i.test(step.name ?? "")) {
        const r = bash(step.run, { GITHUB_STEP_SUMMARY: summary });
        text += r.stdout + readFileSync(summary, "utf8");
        if (r.status !== 0) { ok = false; aggregate = "failed"; aggCtx.steps[step.id].outcome = "failure"; } else aggregate = "not-applicable";
      } else if (step.run && /preflight\.mjs --aggregate/.test(step.run)) {
        judged = true;
      } else if (step.run && /draft: Mac check not run/.test(step.run)) {
        const r = bash(step.run.replace("${{ github.event.pull_request.number }}", "7"), {});
        text += r.stdout; ok = false; aggregate = "failed-draft";
      }
    }
    // The full judgement must run exactly when the check is NOT not-applicable.
    if (aggregate === "not-applicable" && judged) aggregate = "not-applicable-but-still-judged";
    if (aggregate === "judges-slices" && !judged && ok) aggregate = "never-judged";
    if (judged && ok) text += "judged by preflight --aggregate";
    return { scope, slicesRun, aggregate, text };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** The workflow's properties, as failures. Empty means the workflow keeps every one. */
function properties(workflowText) {
  const bad = [];
  const expect = (name, cond) => { if (!cond) bad.push(name); };
  const attempt = (name, fn) => { try { fn(); } catch (e) { bad.push(`${name}: ${e.message}`); } };
  const docs = [f("docs/a.md"), f("docs/b.md"), f("artifacts/lane-messages/m.json")];
  const sens = [f("docs/a.md"), f("scripts/mac/x.mjs")];

  attempt("not-applicable branch", () => {
    const r = drive(workflowText, { files: docs });
    expect("no-sensitive PR: scope says false", r.scope.outputs.sensitive === "false");
    expect("no-sensitive PR: the slices do NOT run", r.slicesRun === false);
    expect("no-sensitive PR: the aggregate SUCCEEDS as not-applicable", r.aggregate === "not-applicable");
    expect("no-sensitive PR: the aggregate says the words", r.text.includes("not applicable: no macOS-sensitive path"));
  });
  attempt("sensitive branch", () => {
    const r = drive(workflowText, { files: sens });
    expect("sensitive PR: the slices run", r.slicesRun === true);
    expect("sensitive PR: the aggregate judges the slices (never not-applicable)", r.aggregate === "judges-slices");
  });
  for (const [name, input] of Object.entries({
    "gh API error": { files: docs, ghFails: true },
    "truncated list (one fewer entry than the PR changed)": { files: docs, changedFiles: docs.length + 1 },
    "unknown count": { files: docs, changedFiles: "" },
    "full page": { files: Array.from({ length: PAGE_SIZE }, (_, i) => f(`docs/d${i}.md`)) },
    "scope job itself failed": { files: docs, scopeFails: true },
    "rename out of scripts/mac/": { files: [f("docs/x.md", { status: "renamed", previous_filename: "scripts/mac/x.md" })] },
    "deleted shell script": { files: [f("tools/old.sh", { status: "removed" })] },
  })) {
    attempt(name, () => {
      const r = drive(workflowText, input);
      expect(`${name}: the slices run (could not tell != not applicable)`, r.slicesRun === true);
      expect(`${name}: the aggregate is never not-applicable`, r.aggregate === "judges-slices");
    });
  }
  attempt("draft", () => {
    for (const files of [docs, sens]) {
      const r = drive(workflowText, { files, draft: true });
      expect("draft: the slices never run on a draft", r.slicesRun === false);
      expect("draft: the aggregate FAILS a draft, even a not-applicable one (#2593)", r.aggregate === "failed-draft");
    }
  });
  attempt("slices ran although scope said false", () => {
    // Belt and braces: not-applicable needs the slices SKIPPED; a ran-slice set goes to the judge.
    const job = jobOf(workflowText, "pr-mac-checks");
    const na = stepsOf(job).find((s) => /not-applicable/.test(s.id ?? ""));
    for (const sensitive of ["", "maybe", "true", "TRUE", undefined]) {
      const ctx = { needs: { "pr-mac-scope": { result: "success", outputs: sensitive === undefined ? {} : { sensitive } }, "pr-mac-slices": { result: "skipped" } }, steps: {} };
      expect(`not-applicable step refuses a scope output of ${JSON.stringify(sensitive)}`, na && evalIf(na.if, ctx, { success: true, cancelled: false }) === false);
    }
    const good = { needs: { "pr-mac-scope": { result: "success", outputs: { sensitive: "false" } }, "pr-mac-slices": { result: "skipped" } }, steps: {} };
    expect("not-applicable step accepts exactly a successful scope job saying false with skipped slices", na && evalIf(na.if, good, { success: true, cancelled: false }) === true);
    expect("not-applicable step refuses when the slices ran", na && evalIf(na.if, { ...good, needs: { ...good.needs, "pr-mac-slices": { result: "success" } } }, { success: true, cancelled: false }) === false);
    expect("not-applicable step requires the slice jobs skipped", na && /needs\.pr-mac-slices\.result == 'skipped'/.test(na.if ?? ""));
    expect("not-applicable step requires the scope job succeeded", na && /needs\.pr-mac-scope\.result == 'success'/.test(na.if ?? ""));
  });
  attempt("kept behaviours", () => {
    const agg = jobOf(workflowText, "pr-mac-checks"), slices = jobOf(workflowText, "pr-mac-slices");
    expect("the aggregate is never skipped on a PR (if: always())", /^ {4}if: always\(\) && github\.event_name == 'pull_request'$/m.test(agg));
    expect("the aggregate keeps its name", agg.includes("name: PR — Mac-only checks (full-clone provenance, preflight on macOS)"));
    expect("the aggregate still passes the slice jobs' result to the judge", /--jobs-result "\$SLICE_JOBS_RESULT"/.test(agg) && agg.includes("SLICE_JOBS_RESULT: ${{ needs.pr-mac-slices.result }}"));
    expect("the per-slice record attempt naming (#2597) is untouched", slices.includes("name: mac-pr-slice-record-${{ github.run_id }}-${{ github.run_attempt }}-${{ matrix.slice }}") && agg.includes("pattern: mac-pr-slice-record-${{ github.run_id }}-*"));
    const scopeJob = jobOf(workflowText, "pr-mac-scope");
    expect("the classifier runs from the BASE commit (a PR cannot grade its own classifier)", /uses: actions\/checkout@[^\n]*\n\s+with:\n\s+ref: \$\{\{ github\.event\.pull_request\.base\.sha \}\}/.test(scopeJob));
    expect("the scope step names shell: bash (bash -eo pipefail), as the test models", /id: scope\n\s+(?:#[^\n]*\n\s+)?shell: bash\n/.test(scopeJob));
    expect("the scope job is bounded", /^ {4}timeout-minutes: \d+$/m.test(jobOf(workflowText, "pr-mac-scope")));
  });
  return bad;
}

test("workflow logic: both branches, every fail-closed case and the draft rule hold in mac-runner-auto.yml", () => {
  const workflow = readFileSync(WORKFLOW, "utf8");
  assert.deepEqual(properties(workflow), []);
});

test("the not-applicable report carries the exact words and exits 0 (run from the workflow's own step)", () => {
  const workflow = readFileSync(WORKFLOW, "utf8");
  const step = stepsOf(jobOf(workflow, "pr-mac-checks")).find((s) => s.id === "not-applicable");
  assert.ok(step?.run, "the aggregate has a not-applicable step");
  const dir = mkdtempSync(join(tmpdir(), "mac-na-"));
  try {
    writeFileSync(join(dir, "s"), "");
    const r = bash(step.run, { GITHUB_STEP_SUMMARY: join(dir, "s") });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /^not applicable: no macOS-sensitive path$/m);
    assert.match(readFileSync(join(dir, "s"), "utf8"), /not applicable: no macOS-sensitive path/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ───────────────────────── Part 3: planted-defect controls ─────────────────────────
const mutate = (text, from, to) => { assert.ok(text.includes(from), `mutation target missing: ${from.slice(0, 60)}`); return text.replace(from, to); };

test("controls: each planted defect in the workflow is caught by the properties", { skip: process.env.WORKFLOW_PATH ? "WORKFLOW_PATH points at another copy" : false }, () => {
  const workflow = readFileSync(WORKFLOW, "utf8");
  const plants = {
    "the slices ignore the scope (the pre-change behaviour)": (t) => mutate(t, " && needs.pr-mac-scope.outputs.sensitive != 'false'", ""),
    "slices skip unless the scope says exactly true (an empty output skips them)": (t) => mutate(t, "needs.pr-mac-scope.outputs.sensitive != 'false'", "needs.pr-mac-scope.outputs.sensitive == 'true'"),
    "slices need the implicit success() (a failed scope job skips them)": (t) => mutate(t, "${{ !cancelled() && github.event_name == 'pull_request' && !github.event.pull_request.draft", "${{ github.event_name == 'pull_request' && !github.event.pull_request.draft"),
    "not-applicable fires without the scope's exact 'false'": (t) => mutate(t, "needs.pr-mac-scope.outputs.sensitive == 'false' && needs.pr-mac-slices.result == 'skipped'", "needs.pr-mac-scope.outputs.sensitive != 'true' && needs.pr-mac-slices.result == 'skipped'"),
    "not-applicable fires although the scope job failed": (t) => mutate(t, "needs.pr-mac-scope.result == 'success' && needs.pr-mac-scope.outputs.sensitive == 'false'", "needs.pr-mac-scope.outputs.sensitive == 'false'"),
    "the aggregate is skippable (no always())": (t) => mutate(t, "if: always() && github.event_name == 'pull_request'", "if: github.event_name == 'pull_request'"),
    "the draft step is dropped": (t) => mutate(t, "if: github.event.pull_request.draft\n", "if: false\n"),
    "the full judgement still runs after not-applicable": (t) => mutate(t, "      - name: Aggregate the slices into the one preflight verdict\n        if: steps.not-applicable.outcome != 'success'\n", "      - name: Aggregate the slices into the one preflight verdict\n"),
    "the scope job checks out the PR merge ref again": (t) => mutate(t, "          ref: ${{ github.event.pull_request.base.sha }}\n", ""),
    "the scope step loses shell: bash": (t) => mutate(t, "        shell: bash\n", ""),
    "no scope job at all (the workflow as it was)": (t) => t.replace(/\n {2}pr-mac-scope:\n[\s\S]*?(?=\n {2}# THE PR MAC CHECK IS FOUR SLICES)/, "\n"),
  };
  for (const [name, plant] of Object.entries(plants)) {
    assert.notDeepEqual(properties(plant(workflow)), [], `planted defect not caught: ${name}`);
  }
  // and the unmodified copy stays clean, so the controls above are not failing for another reason
  assert.deepEqual(properties(workflow), []);
});

// Fourth-review follow-up (landing lane, 2026-11-27).
test("sim records are applicable: their provenance gates are fatal only on the Mac job's full clone", () => {
  for (const path of ["artifacts/sim-results/x.json", "artifacts/sim-results/README.md", "artifacts/sim-requests/x.json"]) {
    const v = judge([f(path)]);
    assert.equal(v.sensitive, true, `${path}: ${v.reason}`);
    assert.equal(exemptPattern(path), null);
  }
  assert.ok(EXEMPT.every((e) => !/sim-re(sults|quests)/.test(e.pattern)), "no exempt entry names a sim record directory");
  // control: with the entry planted back, the same path would be exempt
  assert.equal(exemptPattern("artifacts/sim-results/x.json", [{ pattern: "planted", re: /^artifacts\/sim-results\/[^/]+\.json$/ }]), "planted");
});

test("an unknown or missing status, a path listed twice, a dot-directory and a non-string tracked entry are all applicable", () => {
  for (const status of ["unchanged", "weird", undefined, null, 7]) assert.equal(judge([{ filename: "docs/a.md", status }]).sensitive, true, `status ${String(status)}`);
  assert.equal(judge([f("docs/a.md"), f("docs/a.md")]).sensitive, true);
  assert.equal(judge([f("docs/.hidden/x.md")]).sensitive, true);
  assert.equal(judge([f("artifacts/lane-messages/.x/m.json")]).sensitive, true);
  assert.equal(rawClassify({ files: [f("docs/a.md")], changedFiles: 1, tracked: ["docs/b.md", null] }).sensitive, true);
  // controls: the ordinary forms stay not applicable
  for (const status of ["added", "modified", "removed", "changed"]) assert.equal(judge([{ filename: "docs/a.md", status }]).sensitive, false, status);
  assert.equal(judge([f("docs/a.md"), f("docs/b.md")]).sensitive, false);
});

test("the step listing is read from its JSON line, past the info line preflight prints on a Mac", () => {
  const list = JSON.stringify([{ name: "a", cmd: ["node", "x.mjs"] }]);
  const onMac = `ℹ native web build unavailable on darwin-arm64 — only the linux-x64 binaries are installed\n\n${list}`;
  assert.throws(() => JSON.parse(onMac), SyntaxError, "control: the whole output is not JSON, which is what crashed the suite on macOS");
  assert.deepEqual(parseStepListing(onMac), JSON.parse(list));
  assert.deepEqual(parseStepListing(`${list}\n`), JSON.parse(list));
  for (const bad of ["", "ℹ native web build unavailable\n", "{}", null]) assert.throws(() => parseStepListing(bad), /no step list/);
  assert.throws(() => parseStepListing("[not json"), SyntaxError);
});

// ───────────────────────── Part 4: the file list comes from local git ─────────────────────────
// No forge API: `--base`/`--head` (or CI_MERGE_REQUEST_DIFF_BASE_SHA / CI_COMMIT_SHA) name two commits and the
// list is `git diff --name-status -z -M base head` in the checkout. A list git cannot give is the restrictive answer.
const SCOPE_CLI = join(ROOT, "scripts", "mac", "mac-scope.mjs");
const git = (cwd, ...a) => scratchGitOk(cwd, a);

/** A repo with a base commit and a head commit that applies `change(dir)`; returns { dir, base, head }. */
function repoWithChange(change) {
  const dir = mkdtempSync(join(tmpdir(), "mac-scope-git-"));
  git(dir, "init", "--quiet", "--initial-branch=main");
  mkdirSync(join(dir, "docs"), { recursive: true });
  writeFileSync(join(dir, "docs", "a.md"), "a\n");
  writeFileSync(join(dir, "docs", "old.md"), "the same content for rename detection, long enough to match\n".repeat(5));
  git(dir, "add", "-A"); git(dir, "commit", "--quiet", "-m", "base");
  const base = git(dir, "rev-parse", "HEAD");
  change(dir);
  git(dir, "add", "-A"); git(dir, "commit", "--quiet", "--allow-empty", "-m", "head");
  return { dir, base, head: git(dir, "rev-parse", "HEAD") };
}
const runCli = (cwd, args, env = {}) => {
  const r = spawnSync(process.execPath, [SCOPE_CLI, ...args], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: tmpdir(), ...env } });
  return { status: r.status, out: r.stdout };
};

test("parseNameStatus reads added, modified, removed and renamed records, and throws on anything else", () => {
  assert.deepEqual(parseNameStatus("A\0docs/a.md\0M\0x.js\0D\0y.js\0R100\0docs/o.md\0docs/n.md\0"),
    [{ filename: "docs/a.md", status: "added" }, { filename: "x.js", status: "modified" }, { filename: "y.js", status: "removed" }, { filename: "docs/n.md", status: "renamed", previous_filename: "docs/o.md" }]);
  assert.throws(() => parseNameStatus("Z\0f\0"), /unknown git status/, "an unknown status letter");
  assert.throws(() => parseNameStatus("M\0"), /truncated/, "a record cut short");
  assert.throws(() => parseNameStatus("R90\0only-one\0"), /truncated/, "a rename with one path");
});

test("a docs-only change between two local commits is not applicable (the old GitHub-only path called gh and failed closed)", () => {
  const { dir, base, head } = repoWithChange((d) => writeFileSync(join(d, "docs", "b.md"), "b\n"));
  try {
    assert.deepEqual(gitChangedFiles(base, head, dir), [{ filename: "docs/b.md", status: "added" }]);
    const r = runCli(dir, ["--base", base, "--head", head]);
    assert.equal(r.status, 0);
    assert.match(r.out, /^sensitive=false$/m);
    assert.match(r.out, /^reason=not applicable: no macOS-sensitive path$/m);
    // The GitLab CI variables carry the same two shas.
    const viaEnv = runCli(dir, [], { CI_MERGE_REQUEST_DIFF_BASE_SHA: base, CI_COMMIT_SHA: head });
    assert.match(viaEnv.out, /^sensitive=false$/m);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a code change, and a rename out of an exempt path into code, are applicable", () => {
  const code = repoWithChange((d) => { mkdirSync(join(d, "scripts")); writeFileSync(join(d, "scripts", "x.mjs"), "x\n"); });
  const ren = repoWithChange((d) => { mkdirSync(join(d, "lib")); git(d, "mv", "docs/old.md", "lib/old.md"); });
  try {
    assert.match(runCli(code.dir, ["--base", code.base, "--head", code.head]).out, /^sensitive=true$/m);
    const out = runCli(ren.dir, ["--base", ren.base, "--head", ren.head]).out;
    assert.match(out, /^sensitive=true$/m);
    assert.deepEqual(gitChangedFiles(ren.base, ren.head, ren.dir), [{ filename: "lib/old.md", status: "renamed", previous_filename: "docs/old.md" }]);
  } finally { rmSync(code.dir, { recursive: true, force: true }); rmSync(ren.dir, { recursive: true, force: true }); }
});

test("fail closed: no shas, a short sha, an unknown sha, a count that disagrees and an empty diff are all applicable", () => {
  const { dir, base, head } = repoWithChange((d) => writeFileSync(join(d, "docs", "b.md"), "b\n"));
  const same = repoWithChange(() => {});
  try {
    const sensitive = (out) => /^sensitive=true$/m.test(out);
    assert.ok(sensitive(runCli(dir, []).out), "no base or head at all");
    assert.ok(sensitive(runCli(dir, ["--base", base]).out), "no head");
    assert.ok(sensitive(runCli(dir, ["--base", base.slice(0, 7), "--head", head.slice(0, 7)]).out), "short shas are refused");
    assert.ok(sensitive(runCli(dir, ["--base", "0".repeat(40), "--head", head]).out), "an unknown base");
    assert.ok(sensitive(runCli(tmpdir(), ["--base", base, "--head", head]).out), "run outside the repository");
    assert.ok(sensitive(runCli(dir, ["--base", base, "--head", head, "--changed-files", "5"]).out), "an explicit count that differs from the list");
    assert.match(runCli(dir, ["--base", base, "--head", head, "--changed-files", "1"]).out, /^sensitive=false$/m, "control: the matching count is judged");
    assert.match(runCli(same.dir, ["--base", same.head, "--head", same.head]).out, /^reason=empty diff/m, "an empty diff");
    assert.throws(() => gitChangedFiles("nothex", head, dir), /40-hex/);
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(same.dir, { recursive: true, force: true }); }
});

// ───────────────────────── The resume script's GitHub check ─────────────────────────
// The real scripts/mac/resume-lane.sh runs here from a copy, with stand-ins for git, node, pnpm, podman and uname.
const MAIN_REF = `${"a".repeat(40)}\trefs/heads/SignalGrid_Alpha`;
function resume(lsRemote, { url = "git@github.com:DanFashauer/SignalGrid-Review-Hub.git", limit = "20" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "sg-resume-"));
  try {
    const bin = join(dir, "bin"), mac = join(dir, "repo", "scripts", "mac");
    mkdirSync(bin); mkdirSync(mac, { recursive: true });
    copyFileSync(join(ROOT, "scripts", "mac", "resume-lane.sh"), join(mac, "resume-lane.sh"));
    const stub = (name, body) => { writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`); chmodSync(join(bin, name), 0o755); };
    stub("uname", "echo Darwin");
    for (const name of ["node", "pnpm", "ssh"]) stub(name, "exit 0");
    stub("podman", "echo running");
    stub("git", `case "$*" in
  "rev-parse --abbrev-ref HEAD") echo main ;;
  "rev-list --count "*) echo 0 ;;
  "remote get-url origin") echo '${url}' ;;
  "ls-remote origin refs/heads/SignalGrid_Alpha")
    [ "$GIT_TERMINAL_PROMPT" = 0 ] || { echo "a prompt was possible" >&2; exit 99; }
    ${lsRemote} ;;
esac`);
    const started = process.hrtime.bigint();
    const r = spawnSync("/bin/bash", [join(mac, "resume-lane.sh")], { encoding: "utf8", timeout: 60_000, env: { PATH: `${bin}:/usr/bin:/bin`, TMPDIR: dir, SG_GITHUB_CHECK_LIMIT: limit } });
    const seconds = Number(process.hrtime.bigint() - started) / 1e9;
    const section = /== GitHub\u001b\[0m\n([\s\S]*?)\n\n/.exec(r.stdout)?.[1] ?? "";
    return { status: r.status, out: r.stdout + r.stderr, section, seconds };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const isOk = (r) => / {3}ok {2}GitHub answered/.test(r.section);

test("resume: GitHub answering with the mainline branch is ok, over SSH and over HTTPS, and GitLab is not mentioned", () => {
  for (const url of ["git@github.com:DanFashauer/SignalGrid-Review-Hub.git", "ssh://git@github.com/DanFashauer/SignalGrid-Review-Hub.git", "https://github.com/DanFashauer/SignalGrid-Review-Hub"]) {
    const r = resume(`echo '${MAIN_REF}'`, { url });
    assert.ok(isOk(r), r.out);
    assert.equal(r.status, 0, r.out);
    assert.doesNotMatch(r.out, /gitlab/i);
  }
});

test("resume: a refusal is a WARN and ends with exit 1, and git's own text is not repeated", () => {
  for (const msg of [
    "git@github.com: Permission denied (publickey).",
    "remote: Repository not found.",
    "fatal: Authentication failed for 'ADDRESS-FROM-GIT'",
    "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
    "fatal: unable to access 'https://github.com/x/': The requested URL returned error: 403",
  ]) {
    const r = resume(`echo "${msg}" >&2; exit 128`);
    assert.match(r.section, /WARN.*GitHub REFUSED this machine/, msg);
    assert.equal(r.status, 1, r.out);
    assert.doesNotMatch(r.out, /ADDRESS-FROM-GIT/);
  }
});

test("resume: anything else is NOT VERIFIED, never ok and never a refusal", () => {
  const cases = [
    ["no network", `echo "ssh: Could not resolve hostname github.com" >&2; exit 128`],
    ["an empty answer with exit 0", "exit 0"],
    ["another branch with exit 0", `echo '${"a".repeat(40)}\trefs/heads/SignalGrid_Alpha-old'`],
    ["the branch with a failing exit", `echo '${MAIN_REF}'; exit 1`],
    ["an origin on another host", `echo '${MAIN_REF}'`, { url: "git@gitlab.com:DanFashauer/signalgrid-review-hub.git" }],
    ["a look-alike host", `echo '${MAIN_REF}'`, { url: "https://github.com.evil.example/DanFashauer/SignalGrid-Review-Hub" }],
    ["another repository", `echo '${MAIN_REF}'`, { url: "https://github.com/DanFashauer/other" }],
    ["no origin", `echo '${MAIN_REF}'`, { url: "" }],
  ];
  for (const [what, body, opts] of cases) {
    const r = resume(body, opts);
    assert.match(r.section, /NOT VERIFIED: /, `${what}: ${r.out}`);
    assert.ok(!isOk(r) && !/REFUSED/.test(r.section), what);
  }
});

test("resume: a git that never answers is stopped at the time limit and is NOT VERIFIED", () => {
  const r = resume("sleep 50 & sleep 50", { limit: "1" });
  assert.match(r.section, /NOT VERIFIED: no answer within 1 seconds/, r.out);
  assert.ok(r.seconds < 25, `took ${r.seconds} s`);
});
