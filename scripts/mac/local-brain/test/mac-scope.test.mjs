// #2635 — the PR Mac check is "not applicable" when no macOS-sensitive path changed.
//
// Part 1: the pure classifier (scripts/mac/mac-scope.mjs). Part 2: the workflow's LOGIC, taken
// from mac-runner-auto.yml itself — its `if:` expressions are evaluated and its `run:` scripts
// (the real scope step, with a stub `gh` on PATH, and the real not-applicable step) are executed
// in bash, for both branches. Part 3: planted-defect controls — the same properties run against
// mutated copies of the workflow must FAIL, so the suite cannot pass on a workflow that lost the
// change. (WORKFLOW_PATH=<file> runs the properties against another copy, e.g. the pre-change one.)
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyMacScope as rawClassify, decide as rawDecide, deriveExecuted, outputLines, NOT_APPLICABLE_TEXT, PAGE_SIZE } from "../../mac-scope.mjs";

// Older cases do not care about the case-collision input: they get an empty tracked list unless they say otherwise.
// A real checkout always tracks files; an EMPTY list is refused (finding b), so fixtures carry a neutral one.
const TRACKED = ["docs/__fixture__.md"];
const classifyMacScope = (i) => (i !== null && typeof i === "object" && !("tracked" in i) ? rawClassify({ tracked: TRACKED, ...i }) : rawClassify(i));
const decide = (i) => rawDecide("listTracked" in i ? i : { listTracked: () => TRACKED, ...i });

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..", "..");
const WORKFLOW = process.env.WORKFLOW_PATH || join(ROOT, ".github", "workflows", "mac-runner-auto.yml");

// ───────────────────────── Part 1: the pure function ─────────────────────────
const f = (filename, extra = {}) => ({ filename, status: "modified", ...extra });
// A small executed-set fixture: one gate script, one imported helper, one workspace package.
const EXECUTED = { files: ["scripts/check-shell.mjs", "scripts/some-gate.mjs", "tools/helper.mjs"], dirs: ["lib/signalgrid-core/"] };
const judge = (files, changedFiles = files?.length, executed = EXECUTED) => classifyMacScope({ files, changedFiles, executed });

test("each sensitive pattern alone is sensitive", () => {
  for (const [path, pattern] of [
    ["native/ios/EnterpriseShell/App.swift", "native/**"],
    ["native/README.md", "native/**"],
    ["scripts/mac/lane-tick.sh", "scripts/mac/**"],
    ["scripts/mac/build-tick-stages.mjs", "scripts/mac/**"],
    ["validate-sim-macos.sh", "validate-sim-macos.sh"],
    ["scripts/anything/deep/tool.sh", "*.sh"],
    ["tool.sh", "*.sh"],
    [".github/workflows/mac-runner-auto.yml", ".github/workflows/*.yml"],
    [".github/workflows/mac-lane.yml", ".github/workflows/*.yml"],
    [".github/workflows/review-hub-ci.yml", ".github/workflows/*.yml"], [".github/workflows/x/nested.yaml", ".github/workflows/*.yml"],
    ["patches/pkg@1.0.0.patch", "patches/**"], ["tsconfig.json", "tsconfig"], ["lib/x/tsconfig.build.json", "tsconfig"],
    // the widened set (landing-lane review of #2671): what the slices run, not only the issue's five
    ["scripts/preflight.mjs", "scripts/preflight.mjs"],
    ["scripts/lib/preflight-slice.mjs", "scripts/lib/**"],
    ["scripts/lib/is-main.mjs", "scripts/lib/**"],
    ["package.json", "install/runtime input"], ["artifacts/api-server/package.json", "install/runtime input"],
    ["pnpm-lock.yaml", "install/runtime input"], ["pnpm-workspace.yaml", "install/runtime input"],
    [".nvmrc", "install/runtime input"], [".node-version", "install/runtime input"], [".npmrc", "install/runtime input"],
    [".githooks/pre-push", ".githooks/**"],
    ["tools/run.bash", "shell / Apple build input"], ["tools/run.zsh", "shell / Apple build input"], ["tools/Do.command", "shell / Apple build input"],
    ["apps/Thing/View.swift", "shell / Apple build input"], ["apps/project.yml", "install/runtime input"], ["apps/x.xcconfig", "shell / Apple build input"],
    ["apps/Info.plist", "shell / Apple build input"], ["apps/x.entitlements", "shell / Apple build input"],
    ["scripts/check-shell.mjs", "file a preflight step executes"], ["tools/helper.mjs", "file a preflight step executes"],
    ["lib/signalgrid-core/src/a.ts", "workspace package a preflight step uses"],
    ["bin/runme", "extensionless file (may be a script)"], ["Makefile", "extensionless file (may be a script)"],
  ]) {
    const v = judge([f(path)]);
    assert.equal(v.sensitive, true, path);
    assert.ok(v.matched[0].includes(pattern), `${path} -> ${v.matched}`);
  }
});

test("near misses are not sensitive", () => {
  for (const path of [
    "docs/README.md", "docs/LICENSE", "docs/agent/LOOP.md", "artifacts/lane-messages/m.json", "artifacts/agent-heartbeats/h.json", "artifacts/raised-hands/r.md",
    "artifacts/sim-results/x.json", "lib/other/src/index.ts", "scripts/some-unrun-tool.mjs", "scripts/preflight.mjs.bak",
    "scripts/macOS-notes.md", "scripts/machine/x.mjs", "nativeish/x.ts", "validate-sim-macos.shx", "docs/sh", "scripts/shell.md",
    ".github/workflows/macro.yml.txt", "mac-lane.yml",
  ]) {
    const v = judge([f(path)]);
    assert.equal(v.sensitive, false, `${path}: ${v.reason}`);
    assert.equal(v.reason, NOT_APPLICABLE_TEXT);
  }
});

test("a mixed diff is sensitive when any one path is", () => {
  const v = judge([f("docs/a.md"), f("lib/x.ts"), f("scripts/mac/x.mjs"), f("docs/b.md")]);
  assert.equal(v.sensitive, true);
  assert.match(v.reason, /scripts\/mac\/x\.mjs/);
  assert.equal(judge([f("docs/a.md"), f("lib/x.ts")]).sensitive, false);
});

test("an empty diff is not 'not applicable' (nothing was judged)", () => {
  const v = judge([], 0);
  assert.equal(v.sensitive, true);
  assert.match(v.reason, /empty diff/);
});

test("unreadable or ambiguous input is sensitive, never not-applicable", () => {
  const cases = {
    "null input": null,
    "undefined input": undefined,
    "string input": "docs/a.md",
    "executed set absent": { files: [f("docs/a.md")], changedFiles: 1 },
    "executed set empty": { files: [f("docs/a.md")], changedFiles: 1, executed: { files: [], dirs: [] } },
    "executed set malformed": { files: [f("docs/a.md")], changedFiles: 1, executed: { files: "x", dirs: [] } },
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
  };
  for (const [name, raw] of Object.entries(cases)) {
    const input = raw && typeof raw === "object" && !name.startsWith("executed set") ? { executed: EXECUTED, ...raw } : raw;
    const v = classifyMacScope(input);
    assert.equal(v.sensitive, true, name);
    assert.notEqual(v.reason, NOT_APPLICABLE_TEXT, name);
  }
});

test("a list as long as one page is sensitive (a second page may exist); one short of it is judged", () => {
  const docs = (n) => Array.from({ length: n }, (_, i) => f(`docs/d${i}.md`));
  const full = judge(docs(PAGE_SIZE));
  assert.equal(full.sensitive, true);
  assert.match(full.reason, /too long/);
  assert.equal(judge(docs(PAGE_SIZE - 1)).sensitive, false);
  assert.equal(judge(docs(250), 250).sensitive, true);
});

test("a rename where only the OLD path is sensitive is sensitive", () => {
  const v = judge([f("docs/moved.md", { status: "renamed", previous_filename: "scripts/mac/old-notes.md" })]);
  assert.equal(v.sensitive, true);
  assert.match(v.matched[0], /scripts\/mac\/old-notes\.md/);
  // ... and the mirror: only the NEW path is sensitive.
  assert.equal(judge([f("native/new.md", { status: "renamed", previous_filename: "docs/old.md" })]).sensitive, true);
  // A rename that touches neither side is still not applicable.
  assert.equal(judge([f("docs/b.md", { status: "renamed", previous_filename: "docs/a.md" })]).sensitive, false);
});

test("a deleted sensitive file is sensitive", () => {
  for (const path of ["native/ios/Old.swift", "scripts/mac/retired.mjs", "validate-sim-macos.sh", "scripts/x/retired.sh", ".github/workflows/mac-retired.yml"]) {
    assert.equal(judge([f(path, { status: "removed" })]).sensitive, true, path);
  }
  assert.equal(judge([f("docs/gone.md", { status: "removed" })]).sensitive, false);
});

test("matching is case-insensitive (the Mac filesystem is)", () => {
  for (const path of ["Native/x.swift", "SCRIPTS/MAC/x.mjs", "Validate-Sim-macOS.sh", "docs/RUN.SH"]) assert.equal(judge([f(path)]).sensitive, true, path);
});

test("the derived set: every file preflight executes classifies sensitive, a planted gap is caught, and a classifier edit cannot be exempt", () => {
  const real = deriveExecuted(ROOT);
  assert.ok(real.files.length > 100, `derived ${real.files.length} files`);
  for (const must of ["scripts/preflight.mjs", "scripts/check-shell.mjs", "scripts/mac/build-tick-stages.mjs", "scripts/lib/preflight-slice.mjs"]) assert.ok(real.files.includes(must), `${must} is derived`);
  // The GATE: nothing STEPS names, nor its static imports, may classify not-applicable.
  const exempt = real.files.filter((p) => !classifyMacScope({ files: [f(p)], changedFiles: 1, executed: real }).sensitive);
  assert.deepEqual(exempt, [], "executed files classified not-applicable");
  // Planted control: with the derivation withheld (a fixture that lacks the gate), a plain gate file IS exempt,
  // so the loop above can fail. scripts/check-shell.mjs is matched by no static pattern.
  const withheld = { files: ["scripts/preflight.mjs"], dirs: [] };
  assert.equal(classifyMacScope({ files: [f("scripts/check-shell.mjs")], changedFiles: 1, executed: withheld }).sensitive, false, "control: without the derived set the gate file is exempt");
  assert.equal(classifyMacScope({ files: [f("scripts/check-shell.mjs")], changedFiles: 1, executed: real }).sensitive, true);
  // A PR that edits the classifier, what it imports, or the workflow is sensitive by construction.
  for (const p of ["scripts/mac/mac-scope.mjs", "scripts/lib/is-main.mjs", ".github/workflows/mac-runner-auto.yml", "scripts/mac/local-brain/test/mac-scope.test.mjs"]) {
    assert.equal(classifyMacScope({ files: [f(p)], changedFiles: 1, executed: real }).sensitive, true, p);
  }
  // Documents and lane records stay exempt: the benefit of the change survives.
  assert.equal(classifyMacScope({ files: [f("docs/x.md"), f("artifacts/lane-messages/a.json")], changedFiles: 2, executed: real }).sensitive, false);
});

// The landing-lane re-review of #2671 (finding 1): `pnpm run X` -> root script `pnpm --filter <pkg> run Y` -> that
// package's own script was never followed, so code preflight DOES execute classified "not applicable".
test("the derived set follows pnpm run -> root script -> workspace package: every path preflight can execute is applicable", () => {
  const real = deriveExecuted(ROOT);
  for (const p of [
    "scripts/src/signalgrid-grid-proof.ts", "lib/signalgrid-simulator/src/decisionEngine.ts",
    "lib/integrations/src/integrations/webhooks/retry.ts", "artifacts/api-server/src/routes/v1.ts",
    "scripts/enforce-pnpm.cjs", "tsconfig.json", "tsconfig.base.json", ".github/workflows/review-hub-ci.yml",
  ]) {
    const v = classifyMacScope({ files: [f(p)], changedFiles: 1, executed: real });
    assert.equal(v.sensitive, true, `${p} must be applicable: ${v.reason}`);
  }
  // Workspace dependencies of an executed package, transitively, are executed too.
  assert.ok(real.dirs.includes("lib/signalgrid-simulator/"), "simulator package is in the derived dirs");
  // Control: a docs-only change stays not applicable.
  assert.equal(classifyMacScope({ files: [f("docs/agent/LOOP.md"), f("docs/NEW.md")], changedFiles: 2, executed: real, tracked: TRACKED }).sensitive, false);
});

test("a step the derivation cannot resolve fails closed (throws, so decide() answers applicable)", () => {
  const dir = mkdtempSync(join(tmpdir(), "mac-scope-"));
  try {
    mkdirSync(join(dir, "scripts"), { recursive: true });
    mkdirSync(join(dir, "lib", "a"), { recursive: true });
    writeFileSync(join(dir, "lib", "a", "package.json"), JSON.stringify({ name: "@workspace/a", scripts: { y: "echo" } }));
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "r", scripts: { "x": "pnpm --filter @workspace/ghost run y" } }));
    writeFileSync(join(dir, "scripts", "preflight.mjs"), `if (process.argv.includes("--list-steps")) console.log(JSON.stringify([{ cmd: ["pnpm", "run", "x"] }]));`);
    assert.throws(() => deriveExecuted(dir), /ghost|unresolv/i);
    const v = decide({ fetchFiles: () => [f("docs/a.md")], changedFiles: "1", derive: () => deriveExecuted(dir) });
    assert.equal(v.sensitive, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a case-colliding path is applicable (docs/index.md beside an existing docs/INDEX.md)", () => {
  const ex = { files: ["scripts/preflight.mjs"], dirs: [] };
  const v = classifyMacScope({ files: [f("docs/index.md", { status: "added" })], changedFiles: 1, executed: ex, tracked: ["docs/INDEX.md", "docs/a.md"] });
  assert.equal(v.sensitive, true);
  assert.match(v.reason, /case/i);
  // two paths in the same PR that differ only by case collide as well
  assert.equal(classifyMacScope({ files: [f("docs/a.md", { status: "added" }), f("docs/A.md", { status: "added" })], changedFiles: 2, executed: ex, tracked: ["docs/other.md"] }).sensitive, true);
  // an unrelated add is still exempt; a missing tracked list is unreadable input
  assert.equal(classifyMacScope({ files: [f("docs/b.md", { status: "added" })], changedFiles: 1, executed: ex, tracked: ["docs/INDEX.md"] }).sensitive, false);
  assert.equal(rawClassify({ files: [f("docs/b.md")], changedFiles: 1, executed: ex }).sensitive, true);
  assert.equal(decide({ fetchFiles: () => [f("docs/b.md")], changedFiles: "1", derive: () => ex, listTracked: () => { throw new Error("no git"); } }).sensitive, true, "a failed tracked listing is applicable");
});

// Landing-lane third review, (a): an NFC and an NFD spelling are one file on a normalization-insensitive volume.
test("(a) an NFC and an NFD spelling of one name collide (docs/café.md beside docs/café.md)", () => {
  const ex = { files: ["scripts/preflight.mjs"], dirs: [] };
  const nfc = "docs/café.md", nfd = "docs/café.md";
  assert.notEqual(nfc, nfd);
  const v = classifyMacScope({ files: [f(nfd, { status: "added" })], changedFiles: 1, executed: ex, tracked: [nfc, "docs/a.md"] });
  assert.equal(v.sensitive, true); assert.match(v.reason, /collid/i);
  // both spellings inside one PR
  assert.equal(classifyMacScope({ files: [f(nfc, { status: "added" }), f(nfd, { status: "added" })], changedFiles: 2, executed: ex, tracked: ["docs/a.md"] }).sensitive, true);
  // an NFC-vs-NFC and case-only collisions still hold, and a distinct name is exempt (control)
  assert.equal(classifyMacScope({ files: [f("docs/cafÉ.md", { status: "added" })], changedFiles: 1, executed: ex, tracked: [nfc] }).sensitive, true);
  assert.equal(classifyMacScope({ files: [f("docs/cafes.md", { status: "added" })], changedFiles: 1, executed: ex, tracked: [nfc] }).sensitive, false);
});

// (b): an empty collection is not proof of no collision.
test("(b) an empty tracked list is refused (applicable), a non-empty one is judged", () => {
  const ex = { files: ["scripts/preflight.mjs"], dirs: [] };
  const v = rawClassify({ files: [f("docs/a.md")], changedFiles: 1, executed: ex, tracked: [] });
  assert.equal(v.sensitive, true); assert.match(v.reason, /tracked/i);
  assert.equal(decide({ fetchFiles: () => [f("docs/a.md")], changedFiles: "1", derive: () => ex, listTracked: () => [] }).sensitive, true);
  assert.equal(rawClassify({ files: [f("docs/a.md")], changedFiles: 1, executed: ex, tracked: ["docs/b.md"] }).sensitive, false, "control: a non-empty list is judged");
});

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
const refuses = (steps, opts, re = /./) => { const d = fixture(steps, opts); try { assert.throws(() => deriveExecuted(d), re); const v = decide({ fetchFiles: () => [f("docs/a.md")], changedFiles: "1", derive: () => deriveExecuted(d) }); assert.equal(v.sensitive, true, "decide() answers applicable"); } finally { rmSync(d, { recursive: true, force: true }); } };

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

test("decide(): a throwing fetch, a string count and output lines fail closed", () => {
  const derive = () => EXECUTED;
  const boom = decide({ fetchFiles: () => { throw new Error("HTTP 502"); }, changedFiles: "1", derive });
  assert.equal(boom.sensitive, true);
  assert.equal(decide({ fetchFiles: () => [f("docs/a.md")], changedFiles: "1", derive }).sensitive, false, "the workflow passes the count as a string");
  assert.equal(decide({ fetchFiles: () => [f("docs/a.md")], changedFiles: "", derive }).sensitive, true);
  assert.equal(decide({ fetchFiles: () => [f("docs/a.md")], changedFiles: undefined, derive }).sensitive, true);
  assert.equal(decide({ fetchFiles: () => [f("docs/a.md")], changedFiles: "1", derive: () => { throw new Error("no preflight"); } }).sensitive, true, "a derivation failure is sensitive");
  assert.equal(decide({ fetchFiles: () => [f("docs/a.md")], changedFiles: "1", derive: () => ({ files: [], dirs: [] }) }).sensitive, true, "an empty derived set is sensitive");
  assert.equal(outputLines({ sensitive: true, reason: "a\nb\r\nc" }), "sensitive=true\nreason=a b c\n");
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
