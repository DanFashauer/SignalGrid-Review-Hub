// OWN processes, OWN persistent inode, no actual host reservation or full gates.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, statSync, rmSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { scratchGitEnv, scratchGitOk } from "../../../lib/scratch-git.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const lease = pathToFileURL(join(root, "scripts/lib/cloud-qualification-lease.mjs")).href;
const helper = join(root, "scripts/mac/host-verification-lock.sh");
const verifier = join(root, "scripts/lib/land-branch-gate.mjs");
const pause = () => new Promise((done) => setTimeout(done, 10));
async function until(check) {
  const end = performance.now() + 6000;
  while (!check()) { assert.ok(performance.now() < end, "OWN fixture did not reach its checkpoint"); await pause(); }
}
const program = `
  import { ensureCloudQualificationLease, qualificationStdio } from ${JSON.stringify(lease)};
  import { spawnSync } from 'node:child_process';
  import { existsSync, writeFileSync, fstatSync, statSync } from 'node:fs';
  const [dir, mode, id] = process.argv.slice(2);
  if (mode !== 'baseline') ensureCloudQualificationLease({lockPath: dir+'/host.lock', platform:'linux'});
  writeFileSync(dir+'/entered-'+id, 'entered');
  if (mode === 'nested') {
    const child = spawnSync(process.execPath, [process.argv[1], dir, 'once', 'nested'], {stdio: qualificationStdio('linux')});
    if (child.status !== 0) process.exit(6);
    const ordinary = spawnSync(process.execPath, ['-e', "try { const f=require('fs'),a=f.fstatSync(9),b=f.statSync(process.argv[1]);process.exit(a.dev===b.dev&&a.ino===b.ino?9:0) } catch { process.exit(0) }", dir+'/host.lock']);
    if (ordinary.status !== 0) process.exit(8);
  }
  if (mode === 'hold' || mode === 'baseline' || mode === 'nested') {
    const end = performance.now()+8000;
    while (!existsSync(dir+'/release-'+id)) {
      if (performance.now()>end) process.exit(90);
      await new Promise(done=>setTimeout(done, 10));
    }
  }
  process.exit(mode === 'fail' ? 7 : 0);
`;
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "sg-cloud-qualification-"));
  const script = join(dir, "work.mjs");
  writeFileSync(join(dir, "host.lock"), "");
  writeFileSync(script, program);
  const env={...process.env}; delete env.SG_CLOUD_QUALIFICATION_CHILD;
  const children = [];
  function start(mode, id, extra = {}) {
    const child = spawn(process.execPath, [script, dir, mode, id], { cwd: dir, env, ...extra });
    children.push(child);
    let stdout = "", stderr = "";
    child.stdout?.on("data", (s) => { stdout += s; });
    child.stderr?.on("data", (s) => { stderr += s; });
    const result = new Promise((done, reject) => { child.once("error", reject); child.once("close", (code, signal) => done({code, signal, stdout, stderr})); });
    return { child, result };
  }
  const entered = (id) => existsSync(join(dir, "entered-"+id));
  const release = (id) => writeFileSync(join(dir, "release-"+id), "release");
  async function cleanup() {
    // Only children created here, with a finite self-exit; never a foreign PID/group.
    for (const id of ["a", "b", "parent"]) release(id);
    await Promise.all(children.map((c) => c.exitCode !== null || c.signalCode !== null ? null : new Promise((done) => c.once("close", done))));
    rmSync(dir, {recursive: true, force: true});
  }
  return {dir, script, env, start, entered, release, cleanup};
}

test("baseline: two bare OWN workloads actually overlap", async () => {
  const f = fixture();
  try {
    const a=f.start("baseline", "a"), b=f.start("baseline", "b");
    await until(() => f.entered("a") && f.entered("b"));
    assert.equal(a.child.exitCode, null); assert.equal(b.child.exitCode, null);
    f.release("a"); f.release("b");
    assert.equal((await a.result).code, 0); assert.equal((await b.result).code, 0);
  } finally { await f.cleanup(); }
});

test("same source with admission: competing work refuses, inode survives, release admits next", async () => {
  const f = fixture();
  try {
    const a=f.start("hold", "a"); await until(() => f.entered("a"));
    const before=statSync(join(f.dir, "host.lock"));
    const b=await f.start("once", "b", {cwd: tmpdir()}).result;
    assert.equal(b.code, 75, b.stderr); assert.equal(f.entered("b"), false);
    assert.equal(statSync(join(f.dir,"host.lock")).ino, before.ino);
    f.release("a"); assert.equal((await a.result).code, 0);
    assert.equal((await f.start("once", "after").result).code, 0);
    assert.equal(f.entered("after"), true);
  } finally { await f.cleanup(); }
});

test("nested qualification keeps actual custody; ordinary child gets none; parent still excludes", async () => {
  const f=fixture();
  try {
    const parent=f.start("nested", "parent");
    await until(() => f.entered("nested"));
    const b=await f.start("once", "b").result;
    assert.equal(b.code, 75, b.stderr); assert.equal(f.entered("b"), false);
    f.release("parent"); assert.equal((await parent.result).code, 0);
    assert.equal((await f.start("once", "after").result).code, 0);
  } finally { await f.cleanup(); }
});

test("an ambient child marker without the kernel lease refuses", async () => {
  const f=fixture();
  try {
    const r=await f.start("once", "forged", {env:{...process.env, SG_CLOUD_QUALIFICATION_CHILD:"1"}}).result;
    assert.equal(r.code, 2); assert.equal(f.entered("forged"), false);
  } finally { await f.cleanup(); }
});

test("an open but unlocked canonical FD cannot attest custody", async () => {
  const f=fixture();
  try {
    const r=spawnSync("/bin/bash", ["--noprofile","--norc","-c", 'exec 9>>"$1/host.lock"; export SG_CLOUD_QUALIFICATION_CHILD=1; exec "$2" "$3" "$1" once unlocked', "fixture", f.dir, process.execPath, f.script], {env:f.env, encoding:"utf8", timeout:6000});
    assert.equal(r.status, 2, r.stderr); assert.equal(f.entered("unlocked"), false);
  } finally { await f.cleanup(); }
});

test("an unrelated locked FD cannot borrow admission or release the genuine holder", async () => {
  const f=fixture();
  try {
    const a=f.start("hold", "a"); await until(() => f.entered("a"));
    const r=spawnSync("/bin/bash", ["--noprofile","--norc","-c", '. "$1"; sg_host_verify_acquire "$2/unrelated.lock" || exit $?; exec "$3" "$4" "$2" once unrelated', "fixture", helper, f.dir, process.execPath, f.script], {env:f.env, encoding:"utf8", timeout:6000});
    assert.equal(r.status, 75, r.stderr); assert.equal(f.entered("unrelated"), false);
    const impostor=spawnSync("/bin/bash", ["--noprofile","--norc","-c", 'exec 9>>"$1/host.lock"; exec "$2" "$3" "$1" once impostor', "fixture", f.dir, process.execPath, f.script], {env:f.env, encoding:"utf8", timeout:6000});
    assert.equal(impostor.status, 2, impostor.stderr); assert.equal(f.entered("impostor"), false);
    assert.equal((await f.start("once", "b").result).code, 75);
    f.release("a"); assert.equal((await a.result).code, 0);
  } finally { await f.cleanup(); }
});

test("work failure propagates and normal process exit releases its OWN lease", async () => {
  const f=fixture();
  try {
    assert.equal((await f.start("fail", "failed").result).code, 7);
    assert.equal((await f.start("once", "after").result).code, 0);
  } finally { await f.cleanup(); }
});

test("existing checked-publication verifier refuses failed/stale receipts; exact current 0/0 permits only verification", () => {
  const dir=mkdtempSync(join(tmpdir(),"sg-cloud-push-receipts-"));
  try {
    scratchGitOk(dir,["init","-q"]);
    writeFileSync(join(dir,"input.txt"),"public fixture\n");
    scratchGitOk(dir,["add","input.txt"]); scratchGitOk(dir,["commit","-qm","OWN fixture"]);
    const head=scratchGitOk(dir,["rev-parse","HEAD"]).trim();
    const branch=scratchGitOk(dir,["branch","--show-current"]).trim();
    function check(pf,br,sha=head) {
      writeFileSync(join(dir,"own-pf.log"),`fixture\nPREFLIGHT_EXIT ${pf} ${sha}\n`);
      writeFileSync(join(dir,"own-br.log"),`fixture\nBREADTH_EXIT ${br} ${sha}\n`);
      return spawnSync(process.execPath,[verifier,"--verify","--scratch",dir,"--tag","own","--worktree",dir,"--branch",branch,"--head",head],{env:scratchGitEnv(),encoding:"utf8",timeout:6000});
    }
    for (const r of [check(1,0),check(0,1),check(0,0,"0".repeat(40))]) {
      assert.equal(r.status,1); assert.match(r.stderr,/REFUSED/);
    }
    const good=check(0,0); assert.equal(good.status,0,good.stderr); assert.match(good.stdout,/--verify PASS:/);
    assert.equal(scratchGitOk(dir,["rev-parse","HEAD"]).trim(),head);
    // No remote, no push command, no publication — only the actual existing verifier.
    assert.equal(scratchGitOk(dir,["remote"]).trim(),"");
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test("a killed orphan adopted by the qualification guardian is reaped while work still runs, not left a zombie", () => {
  // The guardian is a subreaper. If it only watched its leader, an orphan the
  // workload killed would linger as a zombie until the run ended, and kill(pid,0)
  // inside the workload (the lane-delivery process-group tests) would read it alive.
  const source = readFileSync(join(root, "scripts/mac/ci-host-verification.sh"), "utf8");
  const guardian = [...source.matchAll(/^ci_capped\(\) \{\n[\s\S]*?^\}\n/gm)];
  assert.equal(guardian.length, 1);
  const dir = mkdtempSync(join(tmpdir(), "sg-qual-orphan-"));
  try {
    // Double fork so the sleeper's parent exits and the guardian adopts it.
    const work = `( sh -c 'echo $$ > "$1/orphan.pid"; exec sleep 300' orphan "$1" </dev/null >/dev/null 2>&1 & ); \
      i=0; while [ ! -s "$1/orphan.pid" ] && [ $i -lt 100 ]; do sleep 0.05; i=$((i+1)); done; \
      p=$(cat "$1/orphan.pid"); kill -KILL "$p"; \
      i=0; while kill -0 "$p" 2>/dev/null && [ $i -lt 60 ]; do sleep 0.05; i=$((i+1)); done; \
      if kill -0 "$p" 2>/dev/null; then grep State /proc/$p/status >&2; exit 9; fi; exit 0`;
    const r = spawnSync("/bin/bash", ["--noprofile", "--norc", "-c", `eval "$1"; shift; ci_capped 0 --qualification-lease /bin/sh -c "$1" work "$2"`, "fixture", guardian[0][0], work, dir], { encoding: "utf8", timeout: 20000 });
    assert.equal(r.status, 0, `killed orphan must not linger: ${r.stderr}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
