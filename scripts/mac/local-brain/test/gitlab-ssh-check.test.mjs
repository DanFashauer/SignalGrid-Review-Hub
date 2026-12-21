// gitlab-ssh-check.sh: only GitLab's success greeting is "ok"; a refused key is "denied"; everything
// else (dead network, DNS, missing ssh, unexpected reply) is "unverified" and never ok.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "gitlab-ssh-check.sh");

function run(fake) {
  const dir = mkdtempSync(join(tmpdir(), "sg-ssh-"));
  try {
    let bin = join(dir, "no-such-ssh");
    if (fake) {
      bin = join(dir, "ssh");
      writeFileSync(bin, `#!/bin/sh\n# args: $*\ncase "$*" in *BatchMode=yes*-T*git@gitlab.com*) ;; *) echo "bad args: $*" >&2; exit 99;; esac\n${fake}\n`);
      chmodSync(bin, 0o755);
    }
    const r = spawnSync("bash", [SCRIPT], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", SG_SSH: bin } });
    return { status: r.status, out: r.stdout.trim() };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("GitLab's greeting with exit 0 is ok, and ssh is called with BatchMode and -T to git@gitlab.com", () => {
  const r = run(`echo "Welcome to GitLab, @someone!"; exit 0`);
  assert.equal(r.status, 0);
  assert.match(r.out, /^ok: Welcome to GitLab/);
});

test("a refused key is denied (exit 1), not ok", () => {
  const r = run(`echo "git@gitlab.com: Permission denied (publickey)." >&2; exit 255`);
  assert.equal(r.status, 1);
  assert.match(r.out, /^denied: /);
});

test("a dead network, DNS failure or timeout is unverified (exit 2), never ok", () => {
  for (const msg of ["ssh: Could not resolve hostname gitlab.com: Name or service not known", "ssh: connect to host gitlab.com port 22: Operation timed out"]) {
    const r = run(`echo "${msg}" >&2; exit 255`);
    assert.equal(r.status, 2, msg);
    assert.match(r.out, /^unverified: /);
    assert.doesNotMatch(r.out, /^ok/);
  }
});

test("exit 0 WITHOUT the greeting is unverified: an unexpected reply is not proof", () => {
  const r = run(`echo "hello"; exit 0`);
  assert.equal(r.status, 2);
  assert.match(r.out, /^unverified: /);
});

test("the greeting with a non-zero exit is unverified, not ok", () => {
  const r = run(`echo "Welcome to GitLab, @someone!"; exit 255`);
  assert.equal(r.status, 2);
});

test("a missing ssh binary is unverified", () => {
  const r = run(null);
  assert.equal(r.status, 2);
  assert.match(r.out, /^unverified: ssh is not installed/);
});
