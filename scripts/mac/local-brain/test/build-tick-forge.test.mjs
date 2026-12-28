// build-tick.sh on GitLab: the forge is read from the origin URL, gh is not required, and every
// forge call runs scripts/lib/forge.mjs as extracted from the pinned mainline sha (never the build
// clone's copy). Runs the script's own helper block under /bin/bash, with a scratch repository.
import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { detectForge } from "../../../lib/forge.mjs";
import { scratchGitEnv, scratchGitOk } from "../../../lib/scratch-git.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const SCRIPT = readFileSync(join(REPO, "scripts/mac/build-tick.sh"), "utf8");
const BLOCK = SCRIPT.slice(SCRIPT.indexOf("# >>> forge helpers"), SCRIPT.indexOf("# <<< forge helpers"));
const git = (cwd, ...args) => scratchGitOk(cwd, args);
function helpers(env, tail) {
  return spawnSync("/bin/bash", ["-c", `set -u\n${BLOCK}\n${tail}`], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env } });
}

test("the helper block exists and is bash-3.2 shaped (no array expansion, no [[ =~ ]])", () => {
  assert.ok(BLOCK.length > 200, "forge helper block markers missing");
  assert.ok(!/\$\{[A-Za-z_]+\[@\]\}|=~|declare -A|mapfile|readarray/.test(BLOCK));
});

test("forge_detect: only the canonical GitLab project selects the GitLab path, and agrees with forge.mjs", () => {
  const urls = ["git@gitlab.com:DanFashauer/signalgrid-review-hub.git", "https://gitlab.com/DanFashauer/signalgrid-review-hub.git",
    "https://gitlab.com/danfashauer/SIGNALGRID-REVIEW-HUB", "git@github.com:DanFashauer/SignalGrid-Review-Hub.git",
    "git@gitlab.com:other/signalgrid-review-hub.git", "https://someuser@gitlab.com/DanFashauer/signalgrid-review-hub.git",
    "https://gitlab.com.evil.example/DanFashauer/signalgrid-review-hub.git", "/tmp/scratch-remote.git"];
  for (const url of urls) {
    const r = helpers({ ORIGIN_URL: url, REPO_SLUG: "", CACHE: tmpdir(), STAMP: "t" }, 'forge_detect; printf "%s %s" "$FORGE" "$REPO_SLUG"');
    assert.equal(r.status, 0, r.stderr);
    const expected = detectForge(url) === "gitlab" ? "gitlab DanFashauer/signalgrid-review-hub" : "github ";
    assert.equal(r.stdout, expected, url);
  }
});

// A scratch repository whose pinned commit carries forge.mjs, with a poisoned working copy after it.
function scratch() {
  const root = mkdtempSync(join(tmpdir(), "bt-forge-"));
  const repo = join(root, "repo"), cache = join(root, "cache"), tmp = join(root, "tmp");
  mkdirSync(join(repo, "scripts/lib"), { recursive: true });
  mkdirSync(cache); mkdirSync(tmp);
  git(repo, "init", "-q");
  writeFileSync(join(repo, "README"), "x\n");
  git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", "no forge yet");
  const without = git(repo, "rev-parse", "HEAD");
  for (const f of ["forge.mjs", "is-main.mjs"]) writeFileSync(join(repo, "scripts/lib", f), readFileSync(join(REPO, "scripts/lib", f)));
  git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", "forge");
  const pinned = git(repo, "rev-parse", "HEAD");
  writeFileSync(join(repo, "scripts/lib/forge.mjs"), 'console.log("WORKING-COPY"); process.exit(0);\n');
  const base = { REPO_ROOT: repo, CACHE: cache, TMPDIR: tmp, STAMP: "s1", DRY: "0", MAINLINE_SHA: pinned, ORIGIN_URL: "git@gitlab.com:DanFashauer/signalgrid-review-hub.git" };
  return { root, repo, tmp, pinned, without, base };
}

test("forge(): every call runs mainline's forge.mjs at the pinned sha, freshly extracted, and leaves nothing behind", () => {
  const f = scratch();
  try {
    const twice = helpers(f.base, 'forge detect --origin "$ORIGIN_URL" && ls -A "$TMPDIR" | wc -l && forge detect --origin "$ORIGIN_URL" && ls -A "$TMPDIR" | wc -l');
    assert.equal(twice.status, 0, twice.stderr);
    assert.deepEqual(twice.stdout.trim().split(/\s+/), ["gitlab", "0", "gitlab", "0"], "both calls ran the pinned copy and removed it");
    const missing = helpers({ ...f.base, MAINLINE_SHA: f.without }, 'forge detect --origin "$ORIGIN_URL"');
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /has no verifiable scripts\/lib\/forge\.mjs/);
    const dry = helpers({ ...f.base, DRY: "1", MAINLINE_SHA: "" }, 'forge detect --origin "$ORIGIN_URL"');
    assert.equal(dry.stdout.trim(), "WORKING-COPY", "a dry run uses the copy in front of you");
    assert.equal(readdirSync(f.tmp).length, 0);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("forge(): bytes that differ from the pinned blob are refused, never run", () => {
  const f = scratch();
  try {
    // A git whose `cat-file blob` hands back altered bytes stands in for anything that swaps the extracted file.
    const bin = join(f.root, "bin");
    mkdirSync(bin);
    const realGit = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
    writeFileSync(join(bin, "git"), `#!/bin/sh\ncase " $* " in *" cat-file blob "*) "${realGit}" "$@"; echo 'console.log("SWAPPED")';; *) exec "${realGit}" "$@";; esac\n`, { mode: 0o755 });
    const r = helpers({ ...f.base, PATH: `${bin}:${process.env.PATH}` }, 'forge detect --origin "$ORIGIN_URL"');
    assert.notEqual(r.status, 0);
    assert.doesNotMatch(r.stdout, /SWAPPED|gitlab/);
    assert.match(r.stderr, /no verifiable scripts\/lib\/forge\.mjs/);
    assert.equal(readdirSync(f.tmp).length, 0);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// The script's own tool check and in-flight reader, run as written with only `fail` and `forge` stubbed.
const region = (start, end) => { const a = SCRIPT.indexOf(start), b = SCRIPT.indexOf(end, a); assert.ok(a >= 0 && b > a, start); return SCRIPT.slice(a, b); };
const TOOL_LOOP = region("for _tool in git gh node", "\ndone\n") + "\ndone\n";
const LOAD_INFLIGHT = region("load_inflight() {", "\nload_inflight\n");
// A PATH with no gh: the real tools the snippets use, plus a stub for every other tool the check names, so the result
// depends only on gh and never on what the host happens to have installed (CI's smoke image has no pnpm).
function noGhPath(root) {
  const bin = join(root, "nogh");
  mkdirSync(bin);
  for (const tool of ["git", "cat", "cut", "head", "tr", "rm", "mktemp"]) {
    const found = spawnSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).stdout.trim();
    assert.ok(found, `${tool} is needed by the fixture`);
    symlinkSync(found, join(bin, tool));
  }
  for (const tool of ["node", "pnpm", "npm", "perl", "claude"]) writeFileSync(join(bin, tool), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  return bin;
}

test("tool check: gh is required on GitHub and not on GitLab", () => {
  const root = mkdtempSync(join(tmpdir(), "bt-tools-"));
  try {
    const PATH = noGhPath(root);
    const run = (forgeKind) => spawnSync("/bin/bash", ["-c", `set -u\nfail() { echo "FAIL: $1"; exit 9; }\nFORGE=${forgeKind}\nSG_STAGE_RUNNER=stub\n${TOOL_LOOP}\necho tools-ok`],
      { encoding: "utf8", env: { PATH, HOME: root } });
    const gitlab = run("gitlab"), github = run("github");
    assert.equal(gitlab.stdout.trim(), "tools-ok", gitlab.stdout + gitlab.stderr);
    assert.equal(github.status, 9);
    assert.match(github.stdout, /FAIL: gh is not on PATH/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("in-flight reader: on GitLab it reads forge list-open lines and never calls gh; a forge failure stops the run", () => {
  const root = mkdtempSync(join(tmpdir(), "bt-inflight-"));
  try {
    const remote = join(root, "remote.git");
    git(root, "init", "-q", "--bare", remote);
    const PATH = noGhPath(root);
    const run = (forgeBody) => spawnSync("/bin/bash", ["-c", `set -u\nfail() { echo "FAIL: $1"; exit 9; }\nforge() { ${forgeBody}; }\nFORGE=gitlab\nSEAMS=0\nREMOTE=origin\nORIGIN_URL=${remote}\nFORGE_DIR=${join(root, "f")}\nREPO_SLUG=x/y\n${LOAD_INFLIGHT}\nload_inflight\nprintf '%s|%s' "$PR_HEADS_TITLES" "$PR_BODIES"`],
      { encoding: "utf8", env: { PATH, HOME: root } });
    const ok = run(`[ "$1 $2 $3" = "list-open --format inflight-tsv" ] && printf 'claude/b1\\tDraft: plan row 7\\tbody names row-7\\n'`);
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.equal(ok.stdout, "claude/b1\tDraft: plan row 7|body names row-7");
    const bad = run(`echo "forge: unauthorized" >&2; return 1`);
    assert.equal(bad.status, 9);
    assert.match(bad.stdout, /FAIL: could not list open merge requests \(forge\.mjs: forge: unauthorized/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// prepare_clone and the helpers it calls, run as written: mainline and the "remote" are one scratch repository, and the
// build clone keeps whatever each case leaves in it between two runs, as an earlier run would.
const PREPARE = region("sgit() {", "\n# What this run's commits changed");
function buildClone() {
  const root = mkdtempSync(join(tmpdir(), "bt-prepare-"));
  const repo = join(root, "repo"), wt = join(root, "wt"), nohooks = join(root, "nohooks");
  mkdirSync(repo); mkdirSync(nohooks);
  git(repo, "init", "-q");
  writeFileSync(join(repo, ".gitignore"), "cache/\n");
  writeFileSync(join(repo, "README"), "x\n");
  git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", "mainline");
  const sha = git(repo, "rev-parse", "HEAD");
  const prepare = (stamp) => {
    const env = scratchGitEnv(process.env, { HOME: root, REPO_ROOT: repo, BUILD_WT: wt, ORIGIN_URL: repo, MAINLINE_SHA: sha, NOHOOKS: nohooks, NOGRAFTS: join(root, "nografts"), STAMP: stamp });
    const r = spawnSync("/bin/bash", ["-c", `set -u\n${PREPARE}\nprepare_clone || exit 9\nprintf 'ref=%s' "$SALVAGE_REF"`], { encoding: "utf8", env });
    return { status: r.status, out: r.stdout + r.stderr };
  };
  const first = prepare("s1");
  assert.equal(first.status, 0, first.out);
  return { root, wt, sha, prepare };
}
const saved = (wt, stamp) => git(wt, "ls-tree", "-r", "--name-only", `refs/salvage/${stamp}`).split("\n");

test("prepare_clone: a file that only the last run ignored is held and still exists, and the next run saves it", () => {
  const { root, wt, prepare } = buildClone();
  try {
    // the last run ignored one more directory; beside the ignored file it holds one that WAS saved (tracked by force)
    writeFileSync(join(wt, ".gitignore"), "cache/\nout/\n");
    mkdirSync(join(wt, "out"));
    writeFileSync(join(wt, "out", "forced.txt"), "saved\n");
    git(wt, "add", "-f", "out/forced.txt");
    writeFileSync(join(wt, "out", "only copy.txt"), "work\n");
    const held = prepare("s2");
    assert.equal(held.status, 9, held.out);
    assert.match(held.out, /clean would delete out\/only copy\.txt, .*held, nothing deleted/);
    assert.equal(readFileSync(join(wt, "out", "only copy.txt"), "utf8"), "work\n");
    assert.deepEqual(saved(wt, "s2"), [".gitignore", "README", "out/forced.txt"]);
    const next = prepare("s3");
    assert.equal(next.status, 0, next.out);
    assert.ok(saved(wt, "s3").includes("out/only copy.txt"));
    assert.ok(!existsSync(join(wt, "out")));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("prepare_clone: held too when the last run committed and pushed its ignore rule, so nothing was salvaged", () => {
  const { root, wt, prepare } = buildClone();
  try {
    writeFileSync(join(wt, ".gitignore"), "cache/\nout.log\n");
    git(wt, "commit", "-q", "-am", "ignore out.log");
    git(wt, "update-ref", "refs/tick/pushed/b", "HEAD");
    writeFileSync(join(wt, "out.log"), "work\n");
    const held = prepare("s2");
    assert.equal(held.status, 9, held.out);
    assert.match(held.out, /clean would delete out\.log, /);
    assert.ok(existsSync(join(wt, "out.log")));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("prepare_clone: an ordinary clone still resets, clean or with leftovers that were saved", () => {
  const { root, wt, sha, prepare } = buildClone();
  try {
    const clean = prepare("s2");
    assert.equal(clean.status, 0, clean.out);
    assert.match(clean.out, /ref=$/);
    // saved leftovers with awkward names, an empty directory, a nested repository, and a path both sides ignore
    const names = ["new/a b.txt", "new/\u00fc.txt", 'new/q"\t.txt'];
    const repos = ["nested", "n\u00e9sted"]; // git quotes the second name
    for (const d of ["new", "empty", "cache", ...repos]) mkdirSync(join(wt, d));
    for (const n of names) writeFileSync(join(wt, n), "x\n");
    writeFileSync(join(wt, "README"), "edited\n");
    writeFileSync(join(wt, "cache", "keep"), "x\n");
    for (const d of repos) {
      git(join(wt, d), "init", "-q");
      writeFileSync(join(wt, d, "f"), "x\n");
      git(join(wt, d), "add", "-A"); git(join(wt, d), "commit", "-q", "-m", "nested");
    }
    const reset = prepare("s3");
    assert.equal(reset.status, 0, reset.out);
    assert.match(reset.out, /ref=refs\/salvage\/s3/);
    assert.equal(git(wt, "rev-parse", "HEAD"), sha);
    assert.equal(readFileSync(join(wt, "README"), "utf8"), "x\n");
    for (const gone of ["new", "empty"]) assert.ok(!existsSync(join(wt, gone)), gone);
    assert.ok(existsSync(join(wt, "cache", "keep")));
    for (const d of repos) assert.ok(existsSync(join(wt, d, "f")), "clean -fd never deletes a nested repository");
    assert.equal(saved(wt, "s3").filter((n) => n.includes("new/")).length, names.length);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
