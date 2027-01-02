// Real git repositories in a temporary folder stand in for GitHub and GitLab.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkCopies, CONFIRMED_REF, copyToStandby, fetchMainline, LOCAL_REF, PRIMARY, runGit, STANDBY } from "./mainline-source.mjs";
import { main } from "../mainline-source.mjs";
import { scratchGit, scratchGitOk as git, scrubProcessGitEnv } from "./scratch-git.mjs";

scrubProcessGitEnv();

function world(fn) {
  const dir = mkdtempSync(join(tmpdir(), "sg-mainline-"));
  try {
    for (const name of ["author", "here"]) { mkdirSync(join(dir, name)); git(join(dir, name), ["init", "-q"]); }
    for (const name of ["hub", "lab"]) {
      git(dir, ["init", "-q", "--bare", name]);
      git(join(dir, name), ["config", "receive.advertisePushOptions", "true"]);
    }
    const primary = { ...PRIMARY, url: join(dir, "hub") };
    const standby = { ...STANDBY, url: join(dir, "lab") };
    const author = join(dir, "author");
    const commit = (text) => { git(author, ["commit", "-q", "--allow-empty", "-m", text]); return git(author, ["rev-parse", "HEAD"]); };
    const put = (source, sha) => git(author, ["push", "-q", "-f", source.url, `${sha}:${source.ref}`]);
    const stop = (source) => renameSync(source.url, `${source.url}.gone`);
    const start = (source) => renameSync(`${source.url}.gone`, source.url);
    const cwd = join(dir, "here");
    const local = () => scratchGit(cwd, ["rev-parse", "--verify", LOCAL_REF]).stdout.trim();
    fn({ dir, author, commit, put, stop, start, local, o: { cwd, primary, standby } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the primary is used when it answers, and only then is mainline called current", () => world(({ commit, put, local, o }) => {
  const a = commit("a"); const b = commit("b");
  put(o.standby, a); put(o.primary, b);
  const r = fetchMainline(o);
  assert.deepEqual([r.usable, r.current, r.source, r.head, local()], [true, true, "GitHub", b, b]);
}));

test("a primary that is gone hands over to the standby, and the result is not called current", () => world(({ commit, put, stop, local, o }) => {
  const a = commit("a");
  put(o.primary, a); put(o.standby, a); stop(o.primary);
  const r = fetchMainline(o);
  assert.deepEqual([r.usable, r.current, r.source, r.head, local()], [true, false, "GitLab", a, a]);
}));

test("an older standby never replaces the newer mainline already here", () => world(({ commit, put, stop, local, o }) => {
  const a = commit("a"); const b = commit("b");
  put(o.standby, a); put(o.primary, b); fetchMainline(o); stop(o.primary);
  const r = fetchMainline(o);
  assert.deepEqual([r.usable, r.current, r.source, r.head, local()], [true, false, "local", b, b]);
}));

test("a second run in between does not change what the first one reports", () => world(({ dir, commit, put, local, o }) => {
  const a = commit("a"); const b = commit("b");
  put(o.primary, a); put(o.standby, a); fetchMainline(o); put(o.primary, b);
  let other = null;
  const git = (args) => {
    const done = runGit(o.cwd, args);
    if (args[0] === "fetch" && other === null) {
      other = {};
      other = fetchMainline({ ...o, primary: { ...o.primary, url: join(dir, "nowhere") } });
    }
    return done;
  };
  const r = fetchMainline({ ...o, git });
  assert.deepEqual([other.source, other.head], ["GitLab", a]);
  assert.deepEqual([r.usable, r.current, r.source, r.head, local()], [true, true, "GitHub", b, b]);
  assert.equal(scratchGit(o.cwd, ["for-each-ref", "--format=%(refname)"]).stdout.trim(), `${LOCAL_REF}\n${CONFIRMED_REF}`);
}));

test("a commit only the standby had never blocks the primary when it answers again", () => world(({ author, commit, put, stop, start, local, o }) => {
  const a = commit("a"); const extra = commit("only on the standby");
  put(o.primary, a); fetchMainline(o); put(o.standby, extra); stop(o.primary);
  const down = fetchMainline(o);
  assert.deepEqual([down.usable, down.current, down.source, local()], [true, false, "GitLab", extra]);
  start(o.primary);
  const back = fetchMainline(o);
  assert.deepEqual([back.usable, back.current, back.source, back.head, local()], [true, true, "GitHub", a, a]);
  assert.match(back.reason, new RegExp(`The backup had given ${extra}`));
  stop(o.primary); fetchMainline(o); start(o.primary);
  git(author, ["checkout", "-q", "-b", "next", a]); const c = commit("c"); put(o.primary, c);
  assert.deepEqual([fetchMainline(o).current, local()], [true, c], "a primary that went on beside the extra commit");
}));

test("a ref that another run moved in between is not overwritten", () => world(({ commit, put, local, o }) => {
  const a = commit("a"); const b = commit("b"); const c = commit("c");
  put(o.primary, a); fetchMainline(o); put(o.primary, b);
  const git = (args) => {
    if (args[0] === "update-ref" && args[1] === CONFIRMED_REF) { put(o.primary, c); fetchMainline(o); }
    return runGit(o.cwd, args);
  };
  assert.equal(fetchMainline({ ...o, git }).usable, false);
  assert.equal(local(), c);
}));

/** Runs `other` once, after this run has fetched and before it writes its refs. */
const interrupted = (cwd, other) => {
  let done = false;
  return (args) => {
    const r = runGit(cwd, args);
    if (!done && args[0] === "update-ref" && args[1] === "-d") { done = true; other(); }
    return r;
  };
};

test("a run with nothing new still notices that another run moved the ref to a standby-only commit", () => world(({ commit, put, stop, local, o }) => {
  const a = commit("a"); const b = commit("b");
  put(o.primary, a); put(o.standby, b); fetchMainline(o);
  const r = fetchMainline({ ...o, git: interrupted(o.cwd, () => { stop(o.primary); fetchMainline(o); }) });
  assert.deepEqual([r.usable, r.current, local()], [false, false, b]);
}));

test("a run that keeps the newer local mainline notices that another run moved it", () => world(({ commit, put, stop, start, local, o }) => {
  const a = commit("a"); const b = commit("b"); const c = commit("c");
  put(o.standby, a); put(o.primary, b); fetchMainline(o); stop(o.primary);
  const r = fetchMainline({ ...o, git: interrupted(o.cwd, () => {
    start(o.primary); put(o.primary, c); fetchMainline(o);
  }) });
  assert.deepEqual([r.usable, r.current, local()], [false, false, c]);
}));

test("a write of either ref that fails is reported, and what GitHub confirmed is not lost in the next outage", () => world(({ commit, put, stop, local, o }) => {
  const failing = (ref) => (args) => args[0] === "update-ref" && args[1] === ref ? { ok: false, status: 1, out: "" } : runGit(o.cwd, args);
  const a = commit("a"); const b = commit("b"); const c = commit("c");
  put(o.primary, a); put(o.standby, b); fetchMainline(o); put(o.primary, c);
  assert.equal(fetchMainline({ ...o, git: failing(CONFIRMED_REF) }).usable, false);
  assert.equal(fetchMainline({ ...o, git: failing(LOCAL_REF) }).usable, false);
  assert.equal(local(), a, "only the confirmed ref was written");
  stop(o.primary);
  assert.equal(fetchMainline({ ...o, git: failing(LOCAL_REF) }).usable, false, "on the standby path");
  const r = fetchMainline(o);
  assert.deepEqual([r.usable, r.current, r.source, r.head, local()], [true, false, "local", c, c]);
}));

test("a branch or tag that only ends in the name of mainline is never taken for it", () => world(({ author, commit, put, o }) => {
  const a = commit("a"); const b = commit("b"); const c = commit("c");
  for (const side of [o.primary, o.standby]) {
    for (const name of [`refs/heads/A/${side.ref}`, `refs/heads/${side.ref}`, `refs/tags/${side.ref}`]) git(author, ["push", "-q", side.url, `${a}:${name}`]);
  }
  assert.deepEqual(checkCopies(o), { state: "unknown", primary: null, standby: null });
  assert.equal(fetchMainline(o).source, null);
  // Written in the repository itself: git refuses a push to a name that several refs carry.
  for (const [side, sha] of [[o.primary, b], [o.standby, c]]) {
    git(author, ["push", "-q", side.url, `${sha}:refs/heads/incoming`]);
    git(side.url, ["update-ref", side.ref, sha]);
  }
  assert.deepEqual(checkCopies(o), { state: "different", primary: b, standby: c });
  assert.equal(fetchMainline(o).head, b);
}));

test("a backup is not handed out when another run got a newer commit confirmed meanwhile", () => {
  // The other run has written the confirmed ref and not yet the local one.
  for (const standbyHasB of [true, false]) world(({ commit, put, stop, start, o }) => {
    const a = commit("a"); const b = commit("b"); const c = commit("c");
    put(o.primary, a); put(o.standby, standbyHasB ? b : a); fetchMainline(o); stop(o.primary);
    const r = fetchMainline({ ...o, git: interrupted(o.cwd, () => {
      start(o.primary); put(o.primary, c);
      fetchMainline({ ...o, git: (args) => args[0] === "update-ref" && args[1] === LOCAL_REF ? { ok: false, status: 1, out: "" } : runGit(o.cwd, args) });
    }) });
    assert.equal(r.usable, false);
  });
});

test("a repository that became shallow still follows the primary and keeps what it confirmed", () => world(({ commit, put, stop, local, o }) => {
  const shallow = () => git(o.cwd, ["fetch", "-q", "--depth=1", `file://${o.primary.url}`, o.primary.ref]);
  const a = commit("a"); commit("between"); const b = commit("b");
  put(o.primary, a); put(o.standby, a); fetchMainline(o); put(o.primary, b); shallow();
  assert.equal(git(o.cwd, ["rev-parse", "--is-shallow-repository"]), "true");
  assert.deepEqual([fetchMainline(o).current, local()], [true, b]);
  commit("later"); const c = commit("c"); put(o.primary, c); shallow(); fetchMainline(o); stop(o.primary);
  assert.deepEqual([fetchMainline(o).source, local()], ["local", c], "an older backup in an outage");
}));

test("in an outage a shallow repository keeps its mainline when the backup cannot be compared", () => world(({ commit, put, stop, local, o }) => {
  const a = commit("a"); commit("between"); const b = commit("b");
  put(o.standby, a); put(o.primary, b); fetchMainline(o);
  git(o.cwd, ["fetch", "-q", "--depth=1", `file://${o.primary.url}`, o.primary.ref]); stop(o.primary);
  const r = fetchMainline(o);
  assert.deepEqual([r.usable, r.current, r.source, r.head, local()], [true, false, "local", b, b]);
  assert.match(r.reason, /cannot be compared/);
}));

test("a shallow repository never goes back from a newer backup to an older one", () => world(({ commit, put, local, o }) => {
  const a = commit("a"); const b = commit("b"); const c = commit("c"); const d = commit("d");
  put(o.primary, a); fetchMainline(o);
  // The newer backup lives elsewhere: the standby must not hold its history, or git completes it from there.
  const newer = { ...o.standby, url: o.primary.url, ref: "refs/heads/newer" };
  const outage = { ...o, primary: { ...o.primary, url: `${o.primary.url}-gone` } };
  put(newer, c); fetchMainline({ ...outage, standby: newer });
  git(o.cwd, ["fetch", "-q", "--depth=1", `file://${newer.url}`, newer.ref]);
  put(o.standby, b);
  assert.deepEqual([fetchMainline(outage).usable, local()], [false, c]);
  put(o.standby, d);
  assert.deepEqual([fetchMainline(outage).usable, local()], [true, d], "a backup that follows both is fine");
}));

test("a shallow repository does not take a backup that is behind what the primary confirmed", () => world(({ commit, put, local, o }) => {
  const a = commit("a"); const b = commit("b"); commit("between"); const c = commit("c");
  put(o.primary, a); fetchMainline(o); put(o.primary, c);
  // Only the confirmed ref reaches c, and the cut history hides that it is newer than a.
  fetchMainline({ ...o, git: (args) => args[0] === "update-ref" && args[1] === LOCAL_REF ? { ok: false, status: 1, out: "" } : runGit(o.cwd, args) });
  git(o.cwd, ["fetch", "-q", "--depth=1", `file://${o.primary.url}`, o.primary.ref]);
  put(o.standby, b);
  const r = fetchMainline({ ...o, primary: { ...o.primary, url: `${o.primary.url}-gone` } });
  assert.deepEqual([r.usable, r.source, r.head, local()], [false, "GitLab", b, a]);
}));

test("in an outage a shallow repository without its local mainline ref goes on from what the primary confirmed", () => world(({ commit, put, stop, local, o }) => {
  const a = commit("a"); const b = commit("b");
  put(o.standby, a); put(o.primary, b); fetchMainline(o);
  git(o.cwd, ["fetch", "-q", "--depth=1", `file://${o.primary.url}`, o.primary.ref]); stop(o.primary);
  git(o.cwd, ["update-ref", "-d", LOCAL_REF]);
  const r = fetchMainline(o);
  assert.deepEqual([r.usable, r.current, r.source, r.head, local()], [true, false, "local", b, b]);
}));

test("another run that completes the history first does not make the primary look down", () => world(({ commit, put, o }) => {
  put(o.primary, commit("a")); const b = commit("b"); put(o.primary, b);
  git(o.cwd, ["fetch", "-q", "--depth=1", `file://${o.primary.url}`, o.primary.ref]);
  const first = (args) => {
    if (args[0] === "fetch") git(o.cwd, ["fetch", "-q", "--unshallow", `file://${o.primary.url}`, o.primary.ref]);
    return runGit(o.cwd, args);
  };
  assert.equal(fetchMainline({ ...o, git: first }).current, true);
}));

test("a branch that disappears between the look and the fetch is not replaced by a tag with its name", () => world(({ author, commit, put, o }) => {
  const a = commit("a"); const t = commit("tag"); put(o.primary, a);
  git(author, ["push", "-q", o.primary.url, `${t}:refs/tags/${o.primary.ref}`]);
  const vanish = (args) => {
    if (args[0] === "fetch") git(o.primary.url, ["update-ref", "-d", o.primary.ref]);
    return runGit(o.cwd, args);
  };
  assert.notEqual(fetchMainline({ ...o, git: vanish }).head, t);
}));

test("a local tag that carries the name of a local ref does not block the command", () => world(({ commit, put, o }) => {
  const a = commit("a"); const b = commit("b"); put(o.primary, a); fetchMainline(o);
  for (const ref of [LOCAL_REF, CONFIRMED_REF]) { git(o.cwd, ["update-ref", `refs/tags/${ref}`, a]); git(o.cwd, ["update-ref", "-d", ref]); }
  put(o.primary, b);
  assert.deepEqual([fetchMainline(o).current, git(o.cwd, ["show-ref", "--verify", "--hash", LOCAL_REF])], [true, b]);
}));

test("copy sends the mainline only, no local tag", () => world(({ commit, put, o }) => {
  const a = commit("a"); put(o.primary, a); fetchMainline(o);
  git(o.cwd, ["tag", "-a", "-m", "mine", "mine", a]); git(o.cwd, ["config", "push.followTags", "true"]);
  assert.equal(copyToStandby(o).copied, true);
  assert.equal(git(o.standby.url, ["for-each-ref", "--format=%(refname)"]), o.standby.ref);
}));

test("copy trusts what the standby shows afterwards, not the push alone", () => world(({ commit, put, o }) => {
  put(o.primary, commit("a"));
  const git = (args) => args[0] === "push" ? { ok: true, status: 0, out: "" } : runGit(o.cwd, args);
  assert.equal(copyToStandby({ ...o, git }).copied, false);
}));

test("a mainline that does not follow the confirmed one is refused, from either side", () => world(({ author, commit, put, stop, local, o }) => {
  const a = commit("a"); const b = commit("b");
  git(author, ["checkout", "-q", "-b", "other", a]);
  const side = commit("side");
  put(o.primary, b); fetchMainline(o);
  for (const head of [side, a]) {
    put(o.primary, head);
    assert.equal(fetchMainline(o).usable, false, "a rewritten or rewound primary");
    assert.equal(local(), b);
  }
  put(o.standby, side); stop(o.primary);
  assert.equal(fetchMainline(o).usable, false, "a standby beside mainline");
  assert.equal(local(), b);
}));

test("with neither side there is no mainline, and the last confirmed one is named", () => world(({ commit, put, stop, o }) => {
  const a = commit("a");
  put(o.primary, a); put(o.standby, a); fetchMainline(o); stop(o.primary); stop(o.standby);
  const r = fetchMainline(o);
  assert.deepEqual([r.usable, r.current, r.source], [false, false, null]);
  assert.ok(r.reason.includes(a));
}));

test("check tells equal, different and unreadable apart", () => world(({ commit, put, stop, start, o }) => {
  const a = commit("a"); const b = commit("b");
  put(o.primary, b); put(o.standby, a);
  assert.equal(checkCopies(o).state, "different");
  put(o.standby, b);
  assert.equal(checkCopies(o).state, "equal");
  for (const side of [o.primary, o.standby]) { stop(side); assert.equal(checkCopies(o).state, "unknown"); start(side); }
}));

test("copy brings the standby up, and never overwrites commits only the standby has", () => world(({ author, commit, put, o }) => {
  const a = commit("a"); const b = commit("b");
  put(o.primary, a);
  assert.equal(copyToStandby(o).copied, true, "a first copy");
  put(o.primary, b);
  assert.equal(copyToStandby(o).copied, true);
  assert.equal(checkCopies(o).standby, b);
  git(author, ["checkout", "-q", "-b", "own", a]);
  const own = commit("only on the standby");
  put(o.standby, own);
  assert.equal(copyToStandby(o).copied, false);
  assert.equal(checkCopies(o).standby, own);
}));

test("copy pushes nothing when the primary did not answer", () => world(({ commit, put, stop, o }) => {
  const a = commit("a"); const b = commit("b");
  put(o.standby, a); put(o.primary, b); fetchMainline(o); stop(o.primary);
  assert.equal(copyToStandby(o).copied, false);
  assert.equal(checkCopies(o).standby, a);
}));

test("the command says in words when it runs on the backup, and its exit codes hold", () => world(({ commit, put, stop, o }) => {
  const lines = [];
  const run = (...argv) => main(argv, { ...o, print: (l) => lines.push(l) });
  const a = commit("a");
  put(o.primary, a);
  assert.equal(run("fetch"), 0); assert.match(lines.at(-1), /^CURRENT /);
  assert.equal(run("check"), 2);
  assert.equal(run("copy"), 0); assert.equal(run("check"), 0);
  stop(o.primary);
  assert.equal(run("fetch"), 0); assert.match(lines.at(-1), /^BACKUP .*GitHub did not answer/);
  assert.equal(run("fetch", "--json"), 0); assert.equal(JSON.parse(lines.at(-1)).current, false);
  assert.equal(run("copy"), 1);
  stop(o.standby);
  assert.equal(run("fetch"), 2); assert.match(lines.at(-1), /^NO MAINLINE/);
  assert.equal(run("push"), 2); assert.equal(run("fetch", "extra"), 2); assert.equal(run(), 2);
}));

test("a failed git call says why, without a sign-in from the address, and a plain no stays silent", () => world(({ dir, commit, put, o }) => {
  const said = [];
  const ask = (args, ms) => runGit(o.cwd, args, ms, (line) => said.push(line));
  ask(["ls-remote", join(dir, "nowhere")]);
  assert.match(said.at(-1), /^git ls-remote failed: .*nowhere.*does not (appear to be|exist)/);
  ask(["update-ref", "refs/x", "https://someone:a-sign-in@host/x"]); // git repeats this one word for word
  assert.match(said.at(-1), /^git update-ref failed: .*https:\/\/host\/x/);
  assert.ok(!said.at(-1).includes("a-sign-in"), said.at(-1));
  put(o.primary, commit("a"));
  ask(["ls-remote", o.primary.url], 1);
  assert.match(said.at(-1), /^git ls-remote failed: .*ETIMEDOUT/);
  const before = said.length;
  ask(["show-ref", "--verify", LOCAL_REF]); ask(["ls-remote", o.primary.url]);
  assert.equal(said.length, before);
}));

test("with --json a failure is told beside the one JSON line, not in it", () => world(({ dir }) => {
  const script = join(dirname(fileURLToPath(import.meta.url)), "..", "mainline-source.mjs");
  const r = spawnSync(process.execPath, [script, "check", "--json"], { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_ALLOW_PROTOCOL: "file" } });
  assert.equal(JSON.parse(r.stdout).state, "unknown");
  assert.match(r.stderr, /^git ls-remote failed: /);
}));

test("the script runs through a symbolic link", () => world(({ dir }) => {
  const link = join(dir, "link.mjs");
  symlinkSync(join(dirname(fileURLToPath(import.meta.url)), "..", "mainline-source.mjs"), link);
  const r = spawnSync(process.execPath, [link], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stdout, /^Usage:/);
}));
