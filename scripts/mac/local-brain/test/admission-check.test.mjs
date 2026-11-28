// Admission check: fixtures are trimmed copies of the REAL ready-issue bodies the audit named.
// Verdicts are judged against a disposable git repo (deterministic: the real tree changes as the
// brain lands work, and a fixture that flips with mainline proves nothing). The reachability rule
// itself is the checker's (`check-test-execution.mjs --reach-json`), exercised live at the end.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { scratchGit } from "../../../lib/scratch-git.mjs";
import { admitIssue, parseScope, reachViaChecker } from "../admission-check.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "..", "admission-check.mjs");
const fixture = (n) => JSON.parse(readFileSync(join(HERE, "admission-fixtures", `issue-${n}.json`), "utf8"));

const git = (cwd, ...args) => {
  const r = scratchGit(cwd, args);
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
const put = (root, p, text) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), text); };

// A scratch repo shaped like the real tree at the points the rules look at.
const root = mkdtempSync(join(tmpdir(), "admission-"));
process.on("exit", () => rmSync(root, { recursive: true, force: true }));
git(root, "init", "-q");
for (const p of ["scripts/lib/e2e-ports.mjs", "scripts/lib/lane-identity.mjs", "scripts/lib/ci-jobs.mjs", "scripts/lib/platform-native-build.mjs", "artifacts/signalgrid-mobile-pwa/src/lib/outcome-tone.ts", "artifacts/signalgrid-app/src/lib/facilityGraphLayout.ts", "artifacts/signalgrid-app/src/lib/facilityGraphLayout.test.ts"]) put(root, p, `// ${p} v1\n`);
git(root, "add", "-A");
git(root, "commit", "-q", "-m", "initial tree");
const FIRST = git(root, "rev-parse", "HEAD");
put(root, "scripts/lib/ci-jobs.mjs", "// ci-jobs v2\n");
git(root, "add", "-A");
git(root, "commit", "-q", "-m", "fix(#2120): facility graph layout preserves offsets");
// A LOOSE citation of an unfinished task: "hold open (RELEASE #2544)" must not read as done.
git(root, "commit", "-q", "--allow-empty", "-m", "Merged under DR-037: checks green; hold open (RELEASE #2544, f1ee3337); heartbeat for #2547");
const BASE = git(root, "rev-parse", "HEAD");

// Stand-in for the checker's answer: the persistent suite directory reaches, nothing else does.
const reach = (_repo, paths) => Object.fromEntries(paths.map((p) => [p, p.startsWith("scripts/mac/local-brain/test/") ? "shared runner --suite directory" : null]));
const git0 = (repo, args) => { const r = scratchGit(repo, args); return { ok: r.status === 0, out: r.stdout ?? "", status: r.status }; };
const run = (issue, extra = {}) => admitIssue({ issue, base: BASE, repo: root, reach, ...extra });
const ids = (r) => r.rules.map((x) => `${x.id}:${x.level}`);

test("#2540 refuses: its new test sits in scripts/lib, no runner reaches it, and the scope forbids registering it", () => {
  const r = run(fixture(2540));
  assert.equal(r.verdict, "refuse");
  assert.deepEqual(ids(r), ["R2:refuse", "R5:refuse"]);
  assert.deepEqual(r.rules[0].evidence.missingFromWriteSet, ["scripts/preflight.mjs", ".github/workflows/review-hub-ci.yml"]);
});
test("#2562 refuses on the same shape (R2 + R5)", () => {
  const r = run(fixture(2562));
  assert.equal(r.verdict, "refuse");
  assert.deepEqual(ids(r), ["R2:refuse", "R5:refuse"]);
});
test("#2095 refuses: tests/ is outside every runner and no package.json can register it", () => {
  const r = run(fixture(2095));
  assert.equal(r.verdict, "refuse");
  assert.equal(r.rules[0].id, "R2");
  assert.match(r.rules[0].reason, /nothing in the repository can register/);
});
test("#1337 refuses: it is a pull request (R0), and nothing else is judged", () => {
  const r = run(fixture(1337));
  assert.equal(r.verdict, "refuse");
  assert.deepEqual(ids(r), ["R0:refuse"]);
});
test("#2564 refuses as already done (R3): its superseded #2120 fix is on mainline", () => {
  const r = run(fixture(2564));
  assert.equal(r.verdict, "refuse");
  assert.ok(r.rules.some((x) => x.id === "R3" && x.level === "refuse" && x.evidence.issue === 2120));
});
test("#2544 and #2547 admit, even though mainline mentions them in 'hold open (RELEASE #N)' lines", () => {
  for (const n of [2544, 2547]) {
    const r = run(fixture(n));
    assert.equal(r.verdict, "admit", `#${n}: ${JSON.stringify(r.rules)}`);
    assert.deepEqual(r.rules, []);
  }
});
test("the parser reads the real write sets and planned tests", () => {
  const s = parseScope(fixture(2547).body);
  assert.deepEqual(s.writeSet.sort(), ["scripts/lib/platform-native-build.mjs", "scripts/mac/local-brain/test/native-build-availability.test.mjs"]);
  assert.deepEqual(s.plannedTests, ["scripts/mac/local-brain/test/native-build-availability.test.mjs"]);
  assert.deepEqual(parseScope(fixture(2564).body).plannedTests, ["artifacts/signalgrid-app/src/lib/facilityGraphLayout.test.ts"]);
  assert.deepEqual(parseScope(fixture(2564).body).supersedes, [2120]);
});

test("R1: a body with no parseable write set or planned test refuses as unparseable scope", () => {
  for (const body of ["", null, "Please make the thing better.", "Change only `scripts/lib/a.mjs`."]) {
    const r = run({ ...fixture(2544), body });
    assert.equal(r.verdict, "refuse", JSON.stringify(body));
    assert.equal(r.rules[0].id, "R1");
    assert.equal(r.rules[0].reason, "unparseable scope");
  }
});
test("HTML comments: nested or unclosed markers cannot leave a scope behind, and an unclosed one never admits", () => {
  const ok = fixture(2544).body;
  assert.equal(run({ ...fixture(2544), body: ok.replace("Correct job", "<!<!---->-- hidden --> Correct job") }).verdict, "admit");
  assert.deepEqual(parseScope("a <!<!---->-- Change only `a/b.mjs` -->").writeSet, []);
  const unclosed = run({ ...fixture(2544), body: `${ok}\n<!-- never closed` });
  assert.equal(unclosed.verdict, "admit");
  const cut = run({ ...fixture(2544), body: `<!-- never closed\n${ok}` });
  assert.equal(cut.verdict, "refuse");
  assert.equal(cut.rules[0].id, "R1");
});
test("R0: a closed issue refuses", () => {
  assert.equal(run({ ...fixture(2544), state: "closed" }).rules[0].id, "R0");
});
test("R3b: a test the task says to CREATE that already exists at base refuses", () => {
  const body = "Change only `scripts/lib/ci-jobs.mjs` and create `scripts/lib/ci-jobs.mjs.test.mjs`. node --test scripts/lib/ci-jobs.mjs.test.mjs";
  const root2 = mkdtempSync(join(tmpdir(), "admission2-"));
  try {
    git(root2, "init", "-q");
    put(root2, "scripts/lib/ci-jobs.mjs.test.mjs", "x\n");
    git(root2, "add", "-A"); git(root2, "commit", "-q", "-m", "t");
    const r = admitIssue({ issue: { number: 9001, state: "open", body }, base: git(root2, "rev-parse", "HEAD"), repo: root2, reach });
    assert.ok(r.rules.some((x) => x.id === "R3" && /already exists/.test(x.reason)));
    assert.equal(r.verdict, "refuse");
  } finally { rmSync(root2, { recursive: true, force: true }); }
});
test("R3c: a pinned blob that differs from the file at base is a WARN and the verdict is unchanged", () => {
  const issue = { ...fixture(2544), body: fixture(2544).body.replace(/blob\/[0-9a-f]{40}\//, `blob/${FIRST}/`) };
  const r = run(issue);
  assert.equal(r.verdict, "admit");
  assert.deepEqual(ids(r), ["R3:warn"]);
  assert.equal(r.rules[0].evidence.path, "scripts/lib/ci-jobs.mjs");
});
test("R5: a write-set path inside a prohibition clause refuses", () => {
  const body = fixture(2544).body + "\nDo not touch `scripts/lib/ci-jobs.mjs` under any circumstance.";
  const r = run({ ...fixture(2544), body });
  assert.equal(r.verdict, "refuse");
  assert.ok(r.rules.some((x) => x.id === "R5" && x.evidence.path === "scripts/lib/ci-jobs.mjs"));
});
test("R7: an open issue with an in-flight label that shares a write-set file defers; a ready-only one does not", () => {
  const other = (labels) => ({ number: 7000, state: "open", labels: labels.map((name) => ({ name })), body: "Change only `scripts/lib/ci-jobs.mjs` and create `scripts/mac/local-brain/test/other.test.mjs`. node --test scripts/mac/local-brain/test/other.test.mjs" });
  const r = run(fixture(2544), { openIssues: [other(["brain:in-progress"])] });
  assert.equal(r.verdict, "defer");
  assert.deepEqual(r.rules[0], { id: "R7", level: "defer", reason: "open issue #7000 (brain:in-progress) shares a write-set file", evidence: { other: 7000, files: ["scripts/lib/ci-jobs.mjs"] } });
  assert.equal(run(fixture(2544), { openIssues: [other(["brain:ready", "brain:attempt-2"])] }).verdict, "admit");
});
test("R2: an unanswerable reachability question defers, never admits", () => {
  const r = run(fixture(2540), { reach: () => null });
  assert.equal(r.verdict, "defer");
  assert.equal(r.rules[0].id, "R2");
});
test("the verdict is deterministic", () => {
  assert.deepEqual(run(fixture(2540)), run(fixture(2540)));
});

test("the reachability answer is the checker's own: tests/ is unreached, the scripts/lib and local-brain suite directories are reached", () => {
  const repoRoot = join(HERE, "..", "..", "..", "..");
  const got = reachViaChecker(repoRoot, ["scripts/lib/zz-admission-probe.test.mjs", "scripts/mac/local-brain/test/zz-admission-probe.test.mjs", "tests/zz-admission-probe.test.mjs"]);
  assert.ok(got, "the checker answers --reach-json");
  assert.equal(got["scripts/lib/zz-admission-probe.test.mjs"], "shared runner --suite directory");
  assert.equal(got["tests/zz-admission-probe.test.mjs"], null);
  assert.equal(got["scripts/mac/local-brain/test/zz-admission-probe.test.mjs"], "shared runner --suite directory");
});

const cli = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
test("CLI: exit codes 0 admit, 3 refuse, 4 defer", () => {
  const d = mkdtempSync(join(tmpdir(), "admission-cli-"));
  try {
    const f = (n, o) => { const p = join(d, `${n}.json`); writeFileSync(p, JSON.stringify(o)); return p; };
    // The CLI uses the checker at --repo, which a scratch repo lacks: reachability is then unanswerable -> defer, never admit.
    const scratch = cli(["--issue", f("a", fixture(2544)), "--base", BASE, "--repo", root]);
    assert.equal(scratch.status, 4);
    assert.equal(JSON.parse(scratch.stdout).verdict, "defer");
    const pr = cli(["--issue", f("b", fixture(1337)), "--base", BASE, "--repo", root]);
    assert.equal(pr.status, 3);
    assert.equal(JSON.parse(pr.stdout).issue, 1337);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
test("CLI: malformed input exits 1 and never admits", () => {
  const d = mkdtempSync(join(tmpdir(), "admission-bad-"));
  try {
    const w = (name, text) => { const p = join(d, name); writeFileSync(p, text); return p; };
    const cases = [
      [],
      ["--issue", w("x.json", "{"), "--base", BASE, "--repo", root],
      ["--issue", w("y.json", "[]"), "--base", BASE, "--repo", root],
      ["--issue", w("z.json", '{"state":"open","body":"Change only `a/b.mjs`"}'), "--base", BASE, "--repo", root],
      ["--issue", join(d, "missing.json"), "--base", BASE, "--repo", root],
      ["--issue", w("ok.json", JSON.stringify(fixture(2544))), "--base", "HEAD", "--repo", root],
      ["--issue", w("ok2.json", JSON.stringify(fixture(2544))), "--base", "0".repeat(40), "--repo", root],
      ["--issue", w("ok3.json", JSON.stringify(fixture(2544))), "--base", BASE, "--repo", root, "--open-issues", w("o.json", "{}")],
    ];
    for (const args of cases) {
      const r = cli(args);
      assert.equal(r.status, 1, `${args.join(" ")}\n${r.stdout}${r.stderr}`);
      assert.doesNotMatch(r.stdout, /"verdict":\s*"admit"/);
    }
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// A failed git read is never "nothing found": it defers with a fixed token (no stderr, no path).
test("G0: a base that is not a commit defers instead of admitting (exported API)", () => {
  const r = run(fixture(2544), { base: "f".repeat(40) });
  assert.equal(r.verdict, "defer");
  assert.deepEqual(r.rules, [{ id: "G0", level: "defer", reason: "git-base-unverifiable", evidence: {} }]);
  for (const base of ["HEAD", "", undefined, "-x"]) assert.equal(run(fixture(2544), { base }).verdict, "defer", String(base));
});
test("G0: a path that is not a git repository defers instead of admitting", () => {
  const d = mkdtempSync(join(tmpdir(), "admission-nonrepo-"));
  try {
    assert.equal(run(fixture(2544), { repo: d }).verdict, "defer");
    assert.equal(run(fixture(2544), { repo: join(d, "missing") }).verdict, "defer");
  } finally { rmSync(d, { recursive: true, force: true }); }
});
test("G0: a failing `git log` defers", () => {
  const runGit = (repo, args) => (args[0] === "log" ? { ok: false, out: "", status: 128 } : git0(repo, args));
  const r = run(fixture(2544), { runGit });
  assert.equal(r.verdict, "defer");
  assert.deepEqual(ids(r), ["G0:defer"]);
  assert.equal(r.rules[0].reason, "git-read-failed");
});
test("G0: `git grep` exiting 128 defers; exit 1 (no match) still admits", () => {
  const withGrep = (status) => (repo, args) => (args[0] === "grep" ? { ok: status === 0, out: "", status } : git0(repo, args));
  const bad = run(fixture(2544), { runGit: withGrep(128) });
  assert.equal(bad.verdict, "defer");
  assert.equal(bad.rules[0].reason, "git-read-failed");
  assert.equal(run(fixture(2544), { runGit: withGrep(null) }).verdict, "defer");
  assert.equal(run(fixture(2544), { runGit: withGrep(1) }).verdict, "admit");
});
test("G0: a real refuse still wins over a git-failure defer", () => {
  const r = run({ ...fixture(2544), state: "closed" }, { base: "f".repeat(40) });
  assert.equal(r.verdict, "refuse");
  assert.deepEqual(ids(r), ["R0:refuse"]);
  const grepFails = (repo, args) => (args[0] === "grep" ? { ok: false, out: "", status: 128 } : git0(repo, args));
  const r3 = run(fixture(2564), { runGit: grepFails });
  assert.equal(r3.verdict, "refuse");
  assert.ok(r3.rules.some((x) => x.id === "G0"));
});

// The pattern handed to git must mean the same on Linux and on macOS, where the brain runs: git's -E is the
// platform's POSIX ERE and `\\b` is not a word boundary there, so `#2120\\b` found nothing on a Mac and an
// already-done task was admitted (the hosted macOS slice failed on exactly the #2564 case above).
test("the issue-reference pattern is portable POSIX ERE and still means '#N as a whole number'", async () => {
  const { issueRefPattern } = await import("../admission-check.mjs");
  const p = issueRefPattern(2120);
  assert.doesNotMatch(p, /\\/, "no backslash escapes: they are not portable across regex libraries");
  const re = new RegExp(p);
  for (const yes of ["fix(#2120): x", "see #2120", "#2120.", "(#2120)", "#2120\n"]) assert.ok(re.test(yes), yes);
  for (const no of ["#21200", "#2120a", "#2120_x", "#212", "2120"]) assert.ok(!re.test(no), no);
  // and git itself agrees, on this platform's regex library
  const d = mkdtempSync(join(tmpdir(), "admission-ere-"));
  try {
    git(d, "init", "-q");
    writeFileSync(join(d, "a.mjs"), "// done in #2120\n// other #21200\n");
    git(d, "add", "-A"); git(d, "commit", "-q", "-m", "fix(#2120): one");
    git(d, "commit", "-q", "--allow-empty", "-m", "fix(#21200): another");
    const head = git(d, "rev-parse", "HEAD");
    const log = scratchGit(d, ["log", head, "-E", `--grep=${p}`, "--format=%s"]);
    assert.equal(log.status, 0);
    assert.deepEqual(log.stdout.trim().split("\n"), ["fix(#2120): one"]);
    const grep = scratchGit(d, ["grep", "-n", "-I", "-E", p, head, "--", "*.mjs"]);
    assert.equal(grep.status, 0);
    assert.equal(grep.stdout.trim().split("\n").length, 1);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// ── #2756 ────────────────────────────────────────────────────────────────────
test("#2756-1: adding assertions to an existing test plans it but does not create it; creating one still does", () => {
  const T = "scripts/mac/local-brain/test/admission-check.test.mjs";
  for (const phrase of [`Add regression assertions to \`${T}\`.`, `Extend \`${T}\` with a case.`, `Add cases in the existing \`${T}\`.`]) {
    const s = parseScope(`Change only \`scripts/mac/local-brain/admission-check.mjs\` and \`${T}\`.\n${phrase}\n`);
    assert.ok(s.plannedTests.includes(T) || s.writeSet.includes(T), phrase);
    assert.deepEqual(s.createdTests, [], phrase);
  }
  for (const phrase of [`Create \`${T}\`.`, `Add a new test \`${T}\`.`, `Add \`${T}\`.`, `Add the new regression test file \`${T}\`.`]) {
    const s = parseScope(`Change only \`scripts/x.mjs\` and \`${T}\`.\n${phrase}\n`);
    assert.deepEqual(s.createdTests, [T], phrase);
    assert.ok(s.plannedTests.includes(T), phrase);
  }
});
test("#2756-1: a task that extends a test already at base is not refused as already done", () => {
  const T = "scripts/mac/local-brain/test/zz-extend.test.mjs";
  const root2 = mkdtempSync(join(tmpdir(), "admission3-"));
  try {
    git(root2, "init", "-q");
    put(root2, T, "x\n"); put(root2, "scripts/mac/local-brain/zz.mjs", "x\n");
    git(root2, "add", "-A"); git(root2, "commit", "-q", "-m", "t");
    const base = git(root2, "rev-parse", "HEAD");
    const mk = (line) => ({ number: 9002, state: "open", body: `Change only \`scripts/mac/local-brain/zz.mjs\` and \`${T}\`.\n${line}\nnode --test ${T}\n` });
    const ext = admitIssue({ issue: mk(`Add regression assertions to \`${T}\`.`), base, repo: root2, reach });
    assert.equal(ext.verdict, "admit", JSON.stringify(ext.rules));
    const cre = admitIssue({ issue: mk(`Create \`${T}\`.`), base, repo: root2, reach });
    assert.ok(cre.rules.some((x) => x.id === "R3" && /already exists/.test(x.reason)));
  } finally { rmSync(root2, { recursive: true, force: true }); }
});

// A scratch repo whose HEAD can move past the base, to prove reachability is not read from the wrong tree.
const withRepo = (fn) => {
  const r2 = mkdtempSync(join(tmpdir(), "admission4-"));
  try {
    git(r2, "init", "-q");
    put(r2, "scripts/lib/zz.mjs", "x\n"); put(r2, ".github/workflows/ci.yml", "name: ci\n"); put(r2, "package.json", "{}\n");
    git(r2, "add", "-A"); git(r2, "commit", "-q", "-m", "base");
    fn(r2, git(r2, "rev-parse", "HEAD"));
  } finally { rmSync(r2, { recursive: true, force: true }); }
};
const reachIssue = { number: 9003, state: "open", body: "Change only `scripts/lib/zz.mjs` and `scripts/lib/zz-new.test.mjs`.\nCreate `scripts/lib/zz-new.test.mjs`.\nnode --test scripts/lib/zz-new.test.mjs\n" };
test("#2756-2: reachability is asked only at the base with a clean tree; a verified checkout still answers", () => {
  withRepo((r2, base) => {
    let asked = 0;
    const counting = (...a) => { asked += 1; return reach(...a); };
    const r = admitIssue({ issue: reachIssue, base, repo: r2, reach: counting });
    assert.equal(asked, 1);
    assert.ok(r.rules.every((x) => x.level !== "defer"), JSON.stringify(r.rules));
  });
});
test("#2756-2: HEAD past the base (a runner added in between) defers and never asks the checker", () => {
  withRepo((r2, base) => {
    put(r2, ".github/workflows/ci.yml", "name: ci\nrun: node --test scripts/lib/zz-new.test.mjs\n");
    git(r2, "add", "-A"); git(r2, "commit", "-q", "-m", "register a runner after the base");
    let asked = 0;
    const r = admitIssue({ issue: reachIssue, base, repo: r2, reach: () => { asked += 1; return { "scripts/lib/zz-new.test.mjs": "workflow" }; } });
    assert.equal(asked, 0);
    assert.equal(r.verdict, "defer");
    assert.equal(r.rules.find((x) => x.id === "R2").evidence.state, "checkout-not-at-base");
  });
});
test("#2756-2: an uncommitted, untracked or removed checker input defers", () => {
  const cases = {
    "a dirty workflow file": (r2) => put(r2, ".github/workflows/ci.yml", "name: ci\nrun: node --test scripts/lib/zz-new.test.mjs\n"),
    "an untracked workflow file": (r2) => put(r2, ".github/workflows/extra.yml", "name: x\n"),
    "a dirty package.json": (r2) => put(r2, "package.json", '{"scripts":{"t":"node --test scripts/lib/zz-new.test.mjs"}}\n'),
    "a locally removed workflow": (r2) => rmSync(join(r2, ".github/workflows/ci.yml")),
    "a dirty preflight/script file": (r2) => put(r2, "scripts/lib/zz.mjs", "changed\n"),
  };
  for (const [name, mutate] of Object.entries(cases)) {
    withRepo((r2, base) => {
      mutate(r2);
      let asked = 0;
      const r = admitIssue({ issue: reachIssue, base, repo: r2, reach: () => { asked += 1; return { "scripts/lib/zz-new.test.mjs": "x" }; } });
      assert.equal(asked, 0, name);
      assert.equal(r.verdict, "defer", name);
      assert.equal(r.rules.find((x) => x.id === "R2").evidence.state, "checkout-dirty-for-checker-inputs", name);
    });
  }
});
test("#2756-2: a state git cannot read defers, never admits", () => {
  withRepo((r2, base) => {
    const broken = (repo, args) => (args[0] === "status" ? { ok: false, out: "", status: 128 } : git0(repo, args));
    const r = admitIssue({ issue: reachIssue, base, repo: r2, reach, runGit: broken });
    assert.equal(r.verdict, "defer");
    assert.equal(r.rules.find((x) => x.id === "R2").evidence.state, "checkout-state-unreadable");
  });
});
