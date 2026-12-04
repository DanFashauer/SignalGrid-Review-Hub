// build-tick.sh on GitLab: the forge is read from the origin URL, gh is not required, and every
// forge call runs scripts/lib/forge.mjs as extracted from the pinned mainline sha (never the build
// clone's copy). Runs the script's own helper block under /bin/bash, with a scratch repository.
import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { detectForge } from "../../../lib/forge.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const SCRIPT = readFileSync(join(REPO, "scripts/mac/build-tick.sh"), "utf8");
const BLOCK = SCRIPT.slice(SCRIPT.indexOf("# >>> forge helpers"), SCRIPT.indexOf("# <<< forge helpers"));
const git = (cwd, ...args) => {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
function helpers(env, tail) {
  return spawnSync("/bin/bash", ["-c", `set -u\n${BLOCK}\n${tail}`], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env } });
}

test("the helper block exists and is bash-3.2 shaped (no arrays, no [[ =~ ]])", () => {
  assert.ok(BLOCK.length > 200, "forge helper block markers missing");
  assert.ok(!/\$\{[A-Za-z_]+\[@\]\}|=~|declare -A|mapfile|readarray/.test(BLOCK));
});

test("forge_detect: only the canonical GitLab project selects the GitLab path, and agrees with forge.mjs", () => {
  const urls = ["git@gitlab.com:DanFashauer/signalgrid-review-hub.git", "https://gitlab.com/DanFashauer/signalgrid-review-hub.git",
    "https://gitlab.com/danfashauer/SIGNALGRID-REVIEW-HUB", "git@github.com:DanFashauer/SignalGrid-Review-Hub.git",
    "git@gitlab.com:other/signalgrid-review-hub.git", "https://oauth2:x@gitlab.com/DanFashauer/signalgrid-review-hub.git",
    "https://gitlab.com.evil.example/DanFashauer/signalgrid-review-hub.git", "/tmp/scratch-remote.git"];
  for (const url of urls) {
    const r = helpers({ ORIGIN_URL: url, REPO_SLUG: "", CACHE: tmpdir(), STAMP: "t" }, 'forge_detect; printf "%s %s" "$FORGE" "$REPO_SLUG"');
    assert.equal(r.status, 0, r.stderr);
    const expected = detectForge(url) === "gitlab" ? "gitlab DanFashauer/signalgrid-review-hub" : "github ";
    assert.equal(r.stdout, expected, url);
  }
});

test("forge(): a real run executes mainline's forge.mjs at the pinned sha, not the working copy, and refuses without one", () => {
  const root = mkdtempSync(join(tmpdir(), "bt-forge-"));
  try {
    const repo = join(root, "repo"), cache = join(root, "cache");
    mkdirSync(join(repo, "scripts/lib"), { recursive: true });
    mkdirSync(cache);
    git(root, "init", "-q", repo);
    writeFileSync(join(repo, "README"), "x\n");
    git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", "no forge yet");
    const without = git(repo, "rev-parse", "HEAD");
    for (const f of ["forge.mjs", "is-main.mjs"]) writeFileSync(join(repo, "scripts/lib", f), readFileSync(join(REPO, "scripts/lib", f)));
    git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", "forge");
    const pinned = git(repo, "rev-parse", "HEAD");
    // The working copy is poisoned after the pinned commit: a real run must not execute it.
    writeFileSync(join(repo, "scripts/lib/forge.mjs"), 'console.log("WORKING-COPY"); process.exit(0);\n');
    const base = { REPO_ROOT: repo, CACHE: cache, STAMP: "s1", DRY: "0", ORIGIN_URL: "git@gitlab.com:DanFashauer/signalgrid-review-hub.git" };
    const ok = helpers({ ...base, MAINLINE_SHA: pinned }, 'forge detect --origin "$ORIGIN_URL"');
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(ok.stdout.trim(), "gitlab");
    const missing = helpers({ ...base, STAMP: "s2", MAINLINE_SHA: without }, 'forge detect --origin "$ORIGIN_URL"');
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /has no scripts\/lib\/forge\.mjs/);
    assert.ok(!existsSync(join(cache, "forge-s2")), "a failed extraction leaves nothing to run next time");
    const dry = helpers({ ...base, STAMP: "s3", DRY: "1", MAINLINE_SHA: "" }, 'forge detect --origin "$ORIGIN_URL"');
    assert.equal(dry.stdout.trim(), "WORKING-COPY", "a dry run uses the copy in front of you");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("the GitLab path needs no gh and opens a verified draft MR; GitHub keeps gh-pr.mjs and gh api", () => {
  assert.match(SCRIPT, /if \[ "\$_tool" = "gh" \] && \[ "\$FORGE" = "gitlab" \]; then continue; fi/);
  assert.match(SCRIPT, /forge list-open --format inflight-tsv/);
  assert.match(SCRIPT, /forge open-or-update --source "\$BRANCH" --target SignalGrid_Alpha --sha "\$HEAD_SHA"/);
  assert.match(SCRIPT, /node scripts\/mac\/gh-pr\.mjs open --head "\$BRANCH"/);
  assert.match(SCRIPT, /gh api --paginate "repos\/\$REPO_SLUG\/pulls\?state=open&per_page=100"/);
  assert.match(SCRIPT, /rm -rf "\$\{FORGE_DIR:\?\}" "\$FORGE_DIR\.err"/);
});
