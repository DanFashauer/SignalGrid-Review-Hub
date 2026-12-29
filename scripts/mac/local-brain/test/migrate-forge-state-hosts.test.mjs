// CodeQL #284 (js/incomplete-url-substring-sanitization on scripts/mac/migrate-forge-state.mjs): a readback is
// counted as naming GitHub only when a URL in it has the host github.com exactly. The text "github.com" inside a
// longer host, a query string, a path or plain prose is not that host.
import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { scratchGitOk } from "../../../lib/scratch-git.mjs";
import { planStateDir } from "../../migrate-forge-state.mjs";

const READBACKS = {
  "a-github": { web_url: "https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/1" },
  "b-github-scp": { remote: "git@github.com:DanFashauer/SignalGrid-Review-Hub.git" },
  "c-lookalike-host": { web_url: "https://github.com.evil.example/DanFashauer/SignalGrid-Review-Hub/pull/1" },
  "d-query": { web_url: "https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/1?from=github.com" },
  "e-path": { web_url: "https://evil.example/github.com/DanFashauer/SignalGrid-Review-Hub" },
  "f-prose": { note: "formerly mirrored on github.com" },
  "g-subdomain": { web_url: "https://notgithub.com/x" },
};

test("planStateDir counts only readbacks with a github.com URL host, never a substring match", () => {
  const dir = mkdtempSync(join(tmpdir(), "sg-migrate-hosts-"));
  try {
    for (const [name, body] of Object.entries(READBACKS)) {
      const at = join(dir, "brain-publications", "attempts", name);
      mkdirSync(at, { recursive: true });
      writeFileSync(join(at, "readback.json"), JSON.stringify(body));
    }
    const plan = planStateDir(dir, {});
    const note = plan.notes.find((n) => n.startsWith("LEAVE | brain-publications"));
    assert.ok(note, plan.notes.join("\n"));
    assert.match(note, /: 7 attempt dir\(s\), 2 readback\(s\) naming github\.com;/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// The move to GitLab is over: GitHub is the main copy. A checkout's address must survive --apply unchanged.
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "migrate-forge-state.mjs");
const GITHUB_URL = "git@github.com:DanFashauer/SignalGrid-Review-Hub.git";

test("--apply is refused with exit 1 and one sentence, and the checkout keeps its GitHub address", () => {
  const dir = mkdtempSync(join(tmpdir(), "sg-migrate-over-"));
  try {
    const checkout = join(dir, "co");
    scratchGitOk(dir, ["init", "-q", checkout]);
    scratchGitOk(checkout, ["remote", "add", "origin", GITHUB_URL]);
    const config = join(checkout, ".git", "config");
    const before = readFileSync(config, "utf8");
    const backup = join(dir, "backup");
    // The machine's own git settings (an insteadOf rewrite, for one) must not decide what the plan says.
    const env = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
    const run = (...args) => spawnSync(process.execPath, [SCRIPT, "--checkout", checkout, ...args], { encoding: "utf8", env });

    const dry = run();
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /1 change\(s\) planned/, "the fixture is one that --apply would have rewritten");
    assert.match(dry.stdout, /dry run: nothing was changed/);

    for (const extra of [[], ["--no-strict"]]) {
      const r = run("--apply", "--backup-dir", backup, "--stamp", "20261229T000000Z", ...extra);
      assert.equal(r.status, 1, r.stdout + r.stderr);
      assert.equal(r.stdout, "");
      assert.match(r.stderr, /^refused: GitHub is the main copy, [^.]*\.\n$/);
      assert.equal(readFileSync(config, "utf8"), before);
      assert.equal(existsSync(backup), false);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
