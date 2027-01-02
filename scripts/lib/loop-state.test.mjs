// The loop check in a checkout whose origin is the standby copy: the branches are listed through origin's own address, which has the login, and a standby that does not answer stays a failing row.
//   node --test scripts/lib/loop-state.test.mjs
// Each case runs a copy of the whole script in a throwaway checkout, and that script is the only program the test starts: the repositories are written as plain files. No case reaches the network: a stand-in `ssh` serves a local bare repository, and a stand-in `git` answers or refuses every listing over https.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { scratchGitEnv } from "./scratch-git.mjs";

const SCRIPT = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "..", "loop-state.mjs"), "utf8");
const REPO_PATH = "DanFashauer/SignalGrid-Review-Hub.git";
const STANDBY_HTTPS = `https://gitlab.com/${REPO_PATH}`;
const STANDBY_SSH = `git@gitlab.com:${REPO_PATH}`;
const PRIMARY_HTTPS = `https://github.com/${REPO_PATH}`;
const PRIMARY_SSH = `git@github.com:${REPO_PATH}`;
const REAL_GIT = process.env.PATH.split(delimiter).filter((dir) => dir.startsWith("/")).map((dir) => join(dir, "git")).find(isExecutable);
assert.ok(REAL_GIT, "git is on PATH");

function isExecutable(file) {
  try { accessSync(file, constants.X_OK); return true; } catch { return false; }
}

// One git object written as a loose file, the way git stores it. Returns its id.
function writeObject(gitDir, type, body) {
  const data = Buffer.concat([Buffer.from(`${type} ${body.length}\0`), body]), id = createHash("sha1").update(data).digest("hex");
  mkdirSync(join(gitDir, "objects", id.slice(0, 2)), { recursive: true });
  writeFileSync(join(gitDir, "objects", id.slice(0, 2), id.slice(2)), deflateSync(data));
  return id;
}

// A commit whose tree holds exactly one file.
function writeCommit(gitDir, file, text, parent) {
  const blob = writeObject(gitDir, "blob", Buffer.from(text));
  const tree = writeObject(gitDir, "tree", Buffer.concat([Buffer.from(`100644 ${file}\0`), Buffer.from(blob, "hex")]));
  const who = "scratch <scratch@invalid> 1700000000 +0000";
  return writeObject(gitDir, "commit", Buffer.from(`tree ${tree}\n${parent ? `parent ${parent}\n` : ""}author ${who}\ncommitter ${who}\n\nfixture\n`));
}

// A repository with one commit on `main`, checked out there. Returns the commit's id.
function writeRepository(gitDir, config) {
  mkdirSync(join(gitDir, "refs", "heads"), { recursive: true });
  const base = writeCommit(gitDir, "base.txt", "base\n");
  writeFileSync(join(gitDir, "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(join(gitDir, "config"), `[core]\n\trepositoryformatversion = 0\n${config}`);
  writeFileSync(join(gitDir, "refs", "heads", "main"), `${base}\n`);
  return base;
}

// A checkout with one commit on `main` that the Hub also has, plus an unpushed branch when asked for. Returns the finished run and what each stand-in was asked for.
function run(t, origin, { ssh = "serves", https = "refuses", unpushed = false, config = "" } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "loop-state-standby-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const work = join(root, "work"), hub = join(root, "hub.git"), bin = join(root, "bin"), sshLog = join(root, "ssh.log"), httpsLog = join(root, "https.log"), globalConfig = join(root, "gitconfig");
  for (const dir of [bin, join(work, "scripts"), join(work, "docs")]) mkdirSync(dir, { recursive: true });
  for (const [file, text] of [[sshLog, ""], [httpsLog, ""], [globalConfig, config]]) writeFileSync(file, text);
  writeFileSync(join(work, "scripts", "loop-state.mjs"), SCRIPT);
  writeFileSync(join(work, "docs", "PURPOSE.md"), "fixture\n");
  const env = { GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: "1" };
  writeRepository(hub, "\tbare = true\n");
  const gitDir = join(work, ".git"), base = writeRepository(gitDir, `\tbare = false\n[remote "origin"]\n\turl = ${origin}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`);
  if (unpushed) writeFileSync(join(gitDir, "refs", "heads", "only-here"), `${writeCommit(gitDir, "new.txt", "work the standby never saw\n", base)}\n`);
  writeFileSync(join(bin, "ssh"), ssh === "serves"
    ? `#!/bin/sh\nprintf '%s\\n' "$*" >> '${sshLog}'\nexec '${REAL_GIT}' upload-pack '${hub}'\n`
    : `#!/bin/sh\nprintf '%s\\n' "$*" >> '${sshLog}'\necho 'Permission denied (publickey).' >&2\nexit 255\n`, { mode: 0o755 });
  const overHttps = https === "serves"
    ? `exec '${REAL_GIT}' -C '${hub}' for-each-ref --format='%(objectname)%09%(refname)' refs/heads`
    : "echo \"fatal: could not read Username for 'https://gitlab.com': terminal prompts disabled\" >&2; exit 128";
  writeFileSync(join(bin, "git"), `#!/bin/sh
heads=
for a in "$@"; do
  case "$a" in
    --heads) heads=1 ;;
    https://*) if [ -n "$heads" ]; then printf '%s\\n' "$a" >> '${httpsLog}'; ${overHttps}; fi ;;
  esac
done
exec '${REAL_GIT}' "$@"
`, { mode: 0o755 });
  const childEnv = scratchGitEnv(process.env, { ...env, PATH: `${bin}${delimiter}${process.env.PATH}` });
  for (const k of ["HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"]) delete childEnv[k];
  const r = spawnSync(process.execPath, [join(work, "scripts", "loop-state.mjs")], { cwd: work, env: childEnv, encoding: "utf8", timeout: 60000 });
  assert.equal(r.error, undefined);
  const lines = (file) => readFileSync(file, "utf8").split("\n").filter(Boolean);
  return { status: r.status, out: r.stdout.replace(/\x1b\[\d*m/g, ""), sshCalls: lines(sshLog), httpsCalls: lines(httpsLog) };
}

test("a standby origin that answers over ssh is listed through that origin, and the unpushed-work check runs", (t) => {
  const clean = run(t, STANDBY_SSH);
  assert.equal(clean.sshCalls.length, 1, clean.out);
  assert.match(clean.sshCalls[0], /git@gitlab\.com git-upload-pack/);
  assert.deepEqual(clean.httpsCalls, []);
  assert.match(clean.out, /all present on the Review Hub/);
  assert.match(clean.out, /! Review Hub transport .*ssh's own configuration, keys and known hosts \(not read by this check\)/);
  assert.equal(clean.status, 0, clean.out);

  const ahead = run(t, STANDBY_SSH, { unpushed: true });
  assert.match(ahead.out, /✗ .*not on the Review Hub.*only-here/);
  assert.equal(ahead.status, 1, ahead.out);
});

test("a standby origin that does not answer is a failing row, and no other address is asked instead", (t) => {
  const r = run(t, STANDBY_SSH, { ssh: "refuses", https: "serves" });
  assert.equal(r.sshCalls.length, 1, r.out);
  assert.deepEqual(r.httpsCalls, []);
  assert.match(r.out, /✗ Review Hub reachable .*the unpushed-work check did NOT run; unknown is not clean/);
  assert.doesNotMatch(r.out, /all present on the Review Hub/);
  assert.equal(r.status, 1, r.out);
});

test("a rewrite of the standby's plain address stops the listing, although origin's own address is not rewritten", (t) => {
  const r = run(t, STANDBY_SSH, { config: '[url "https://mirror.example/"]\n\tinsteadOf = https://gitlab.com/\n' });
  assert.deepEqual([r.sshCalls, r.httpsCalls], [[], []], r.out);
  assert.match(r.out, /✗ Review Hub URL .*rewrites the Hub URL/);
  assert.equal(r.status, 1, r.out);
});

test("a login in the standby origin's https address is used for the listing and never printed", (t) => {
  const login = "fixture-value", address = STANDBY_HTTPS.replace("https://", `https://reader:${login}@`);
  for (const https of ["serves", "refuses"]) {
    const r = run(t, address, { https });
    assert.deepEqual(r.httpsCalls, [address], r.out);
    assert.equal(r.out.includes(login), false, r.out);
    assert.equal(r.status, https === "serves" ? 0 : 1, r.out);
  }
});

test("every other checkout is listed at the plain address of its home, as before", (t) => {
  for (const [origin, address] of [[STANDBY_HTTPS, STANDBY_HTTPS], [PRIMARY_HTTPS, PRIMARY_HTTPS], [PRIMARY_SSH, PRIMARY_HTTPS]]) {
    const r = run(t, origin, { https: "serves" });
    assert.deepEqual([r.httpsCalls, r.sshCalls], [[address], []], r.out);
    assert.equal(r.status, 0, r.out);
  }
});
