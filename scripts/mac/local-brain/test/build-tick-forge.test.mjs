// build-tick.sh on GitLab: the forge is read from the origin URL, gh is not required, and every
// forge call runs scripts/lib/forge.mjs as extracted from the pinned mainline sha (never the build
// clone's copy). Runs the script's own helper block under /bin/bash, with a scratch repository.
import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { detectForge } from "../../../lib/forge.mjs";
import { scratchGitOk } from "../../../lib/scratch-git.mjs";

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

// The Mac's sign of life may also sit on its own branch (signal/mac-lane-tick): the newer copy wins.
test("heartbeat: the newer of mainline's copy and the branch's is used; an unreadable branch is logged", () => {
  const root = mkdtempSync(join(tmpdir(), "bt-beat-"));
  try {
    const block = region("# >>> branch heartbeat", "# <<< branch heartbeat");
    const repo = join(root, "repo"), remote = join(root, "remote.git"), rel = "artifacts/agent-heartbeats/mac-lane-tick.json";
    git(root, "init", "-q", "--bare", remote);
    git(root, "init", "-q", repo);
    const beat = (firedAt) => JSON.stringify({ firedAt });
    const main = beat("2026-01-02T00:00:00Z");
    const publish = (body) => {
      mkdirSync(join(repo, dirname(rel)), { recursive: true });
      writeFileSync(join(repo, rel), body);
      git(repo, "add", "-A"); git(repo, "commit", "-q", "--allow-empty", "-m", "beat");
      git(repo, "push", "-q", "-f", remote, "HEAD:refs/heads/signal/mac-lane-tick");
    };
    const run = (src = remote) => {
      const r = spawnSync("/bin/bash", ["-c", `set -u\nsay() { echo "SAY $1"; }\nHEARTBEAT_JSON='${main}'\n${block}\nbranch_heartbeat "${src}"\nprintf 'USE %s' "$HEARTBEAT_JSON"`],
        { encoding: "utf8", env: { PATH: process.env.PATH, HOME: root, REPO_ROOT: repo } });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout;
    };
    assert.equal(run(), `USE ${main}`, "no branch: today's behaviour, nothing logged");
    const newer = beat("2026-01-03T00:00:00Z");
    publish(newer);
    assert.equal(run(), `USE ${newer}`);
    publish(beat("2026-01-01T00:00:00Z"));
    assert.equal(run(), `USE ${main}`, "an older branch copy never replaces mainline's");
    for (const bad of ["not json", beat("never"), "{}"]) {
      publish(bad);
      assert.match(run(), /^SAY WARN .*signal\/mac-lane-tick.*\nUSE /, bad);
      assert.ok(run().endsWith(`USE ${main}`), bad);
    }
    const gone = run(join(root, "gone.git"));
    assert.match(gone, /^SAY WARN .*signal\/mac-lane-tick/);
    assert.ok(gone.endsWith(`USE ${main}`));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
