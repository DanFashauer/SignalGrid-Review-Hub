import test from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, cpSync, lstatSync, symlinkSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { assignFreeRequestIds, queuedWhere } from "../objective-loop.mjs";
import { scratchGitOk, scratchGitEnv } from "./scratch-git.mjs";
import { runtimeContext, prepareRuntime } from "./tick-runtime.mjs";
import { ensureDeliveryRecordDirectory, deliveryRecordDirectory, tickGuardPath, retryHead, setAsideRefusedAttempt } from "./lane-attempt-store.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const tickPath = "scripts/mac/lane-tick.sh";
const tickSource = readFileSync(join(repo, tickPath), "utf8");
function fixture(run) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "tick-runtime-test-")));
  try { return run(root); } finally { rmSync(root, { recursive: true, force: true }); }
}
function tree(root) {
  const canonical = join(root, "repo"), remote = join(root, "remote.git");
  mkdirSync(canonical);
  const g = (args) => scratchGitOk(canonical, args);
  g(["init"]); g(["checkout", "-b", "SignalGrid_Alpha"]);
  mkdirSync(join(canonical, "scripts/mac"), { recursive: true });
  writeFileSync(join(canonical, tickPath), tickSource);
  if (tickSource.includes("# BEGIN TICK RUNTIME ROOTS")) {
    mkdirSync(join(canonical, "scripts/lib"));
    cpSync(join(repo, "scripts/lib/tick-runtime.mjs"), join(canonical, "scripts/lib/tick-runtime.mjs"));
    cpSync(join(repo, "scripts/lib/scratch-git.mjs"), join(canonical, "scripts/lib/scratch-git.mjs"));
    cpSync(join(repo, "scripts/lib/is-main.mjs"), join(canonical, "scripts/lib/is-main.mjs"));
    cpSync(join(repo, "scripts/lib/lane-attempt-store.mjs"), join(canonical, "scripts/lib/lane-attempt-store.mjs"));
    for (const rel of ["scripts/check-lane-messages.mjs", "scripts/lane-message.mjs", "scripts/lib/lane-identity.mjs", "scripts/check-raised-hands.mjs", "scripts/lib/raised-hand-kinds.mjs", "scripts/lib/tick-stall-probes.mjs", "scripts/lib/brain-activation-check.mjs"]) {
      mkdirSync(dirname(join(canonical,rel)), { recursive: true }); cpSync(join(repo,rel),join(canonical,rel));
    }
    for (const rel of ["artifacts/lane-messages/acks", "artifacts/raised-hands", "docs/agent"]) {
      mkdirSync(join(canonical,rel), { recursive: true }); writeFileSync(join(canonical,rel,".keep"), "owned fixture\n");
    }
    writeFileSync(join(canonical,"docs/agent/org-roster.json"), '{"roles":[]}\n');
  }
  g(["add", "."]); g(["commit", "-m", "approved source"]);
  const before = g(["rev-parse", "HEAD"]);
  g(["init", "--bare", remote]); g(["remote", "add", "origin", remote]); g(["push", "origin", "HEAD:refs/heads/SignalGrid_Alpha"]);
  writeFileSync(join(canonical, tickPath), tickSource + "\n# later mainline source\n");
  g(["add", "."]); g(["commit", "-m", "later source"]); g(["push", "origin", "HEAD:refs/heads/SignalGrid_Alpha"]);
  const later = g(["rev-parse", "HEAD"]);
  g(["reset", "--hard", before]);
  return { canonical, remote, before, later, g };
}
function update(canonical, captureFailureHeartbeat = false) {
  const start = tickSource.indexOf("# ── the tick's own worktree");
  const end = tickSource.indexOf("if ! command -v pnpm", start);
  assert.ok(start > 0 && end > start);
  const roots = tickSource.match(/# BEGIN TICK RUNTIME ROOTS[\s\S]*?# END TICK RUNTIME ROOTS/)?.[0] ?? "";
  const mailStart = tickSource.indexOf("append_unread_state() {"), mailEnd = tickSource.indexOf("append_raised_hands_state() {", mailStart);
  const heartbeat = captureFailureHeartbeat ? `${tickSource.slice(mailStart,mailEnd)}\nLANE_SELF=mac\nheartbeat(){ append_unread_state; printf 'HEARTBEAT=%s\\n' "$RESULT"; }` : "heartbeat(){ :; }";
  const body = `set -eu\nREPO_ROOT=$1\ncd "$REPO_ROOT"\nDRY=0\nRESULT=quiet\nsay(){ :; }\n${heartbeat}\n${roots}\n${tickSource.slice(start,end)}\nprintf 'WORKROOT=%s\\n' "$PWD"\n`;
  return spawnSync("/bin/bash", ["--noprofile", "--norc", "-c", body, "owned-updater", canonical],
    { encoding: "utf8", env: scratchGitEnv(), timeout: 20_000, maxBuffer: 128 * 1024 });
}
test("updater advances only the separate work root and preserves approved execution bytes", () => fixture((root) => {
  const f = tree(root), before = readFileSync(join(f.canonical,tickPath));
  const result = update(f.canonical);
  assert.equal(result.error, undefined); assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(createHash("sha256").update(readFileSync(join(f.canonical,tickPath))).digest("hex"), createHash("sha256").update(before).digest("hex"), "approved executable changed during its updater");
  assert.equal(f.g(["rev-parse", "HEAD"]), f.before);
  assert.equal(scratchGitOk(f.canonical + ".tick", ["rev-parse", "HEAD"]), f.later);
}));

function cli(root, mode) {
  return spawnSync(process.execPath, [join(root, "scripts/lib/tick-runtime.mjs"), mode, root],
    { encoding: "utf8", env: scratchGitEnv(), timeout: 20_000, maxBuffer: 128 * 1024 });
}
function journalSnapshot(directory) {
  return Object.fromEntries(readdirSync(directory).sort().map(name => [name, readFileSync(join(directory, name)).toString("hex")]));
}
test("two committed linked runtime versions keep the same original store, marker, guard and attempt bytes", () => fixture(root => {
  const f = tree(root), records = ensureDeliveryRecordDirectory(f.canonical);
  const history = { ".sg-heartbeat-last-attempt": "20261123T000000Z-123\n", "closed.exit": "0\n",
    "pending.submission.json": '{"state":"pending","no_resend":true}\n', "unknown.intent.json": '{"outcome":"UNKNOWN","retry_forbidden":true}\n' };
  for (const [name, bytes] of Object.entries(history)) writeFileSync(join(records, name), bytes, { flag: "wx", mode: 0o600 });
  const marker = readFileSync(records + ".json"), identity = lstatSync(records), guard = lstatSync(tickGuardPath(f.canonical));
  const bytes = journalSnapshot(records), oldRuntime = prepareRuntime(f.canonical);
  f.g(["reset", "--hard", f.later]);
  const newRuntime = prepareRuntime(f.canonical);
  assert.notEqual(oldRuntime, newRuntime);
  for (const source of [oldRuntime, newRuntime, f.canonical]) {
    const context = runtimeContext(source);
    assert.equal(context.canonicalRoot, f.canonical);
    assert.equal(context.workRoot, f.canonical + ".tick");
    assert.equal(deliveryRecordDirectory(source), records);
    assert.deepEqual(readFileSync(records + ".json"), marker);
    assert.equal(lstatSync(records).ino, identity.ino);
    assert.equal(lstatSync(tickGuardPath(source)).ino, guard.ino);
    assert.deepEqual(journalSnapshot(records), bytes, "runtime selection must not reset or resend known/unknown history");
  }
  const frozen = readFileSync(join(oldRuntime, tickPath));
  const result = update(oldRuntime);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readFileSync(join(oldRuntime, tickPath)), frozen);
  assert.deepEqual(journalSnapshot(records), bytes);
  assert.equal(scratchGitOk(f.canonical + ".tick", ["rev-parse", "HEAD"]), f.later);
}));

test("a versioned runtime requires historical state and refuses source/helper drift and resume updates", () => fixture(root => {
  const f = tree(root), runtime = prepareRuntime(f.canonical);
  const source = readFileSync(join(runtime, tickPath), "utf8");
  const mode = source.match(/_record_mode=ensure[\s\S]*?RECORD_DIR=.*?\|\| exit 1/)?.[0];
  assert.ok(mode);
  const r = spawnSync("/bin/bash", ["--noprofile", "--norc", "-c", `set -eu\nEXECUTION_ROOT=$1\nTICK_RUNTIME_KIND=versioned\n${mode}`, "owned-state", runtime],
    { env: scratchGitEnv(), encoding: "utf8", timeout: 10_000, maxBuffer: 128 * 1024 });
  assert.equal(r.status, 1); assert.match(r.stderr, /delivery record store unavailable/);
  assert.equal(readdirSync(runtimeContext(runtime).commonDir).some(name => name.startsWith("signalgrid-lane-records")), false);
  const resumed = cli(runtime, "mutable");
  assert.equal(resumed.status, 1); assert.match(resumed.stderr, /immutable/);
  writeFileSync(join(runtime, "scripts/lib/is-main.mjs"), "// changed helper\n", { flag: "a" });
  assert.throws(() => runtimeContext(runtime), /source changed/);
}));

test("independent clones, colliding roots, aliases and broken symlinks refuse without Git mutation", () => fixture(root => {
  const f = tree(root), runtime = prepareRuntime(f.canonical), other = join(root, "other");
  f.g(["clone", "--quiet", "--branch", "SignalGrid_Alpha", f.remote, other]);
  const prior = f.g(["rev-parse", "HEAD"]);
  assert.throws(() => runtimeContext(runtime, other), /independent/);
  const alias = join(root, "alias"), dangling = join(root, "dangling");
  symlinkSync(runtime, alias, "dir"); symlinkSync(join(root, "missing"), dangling, "dir");
  assert.throws(() => runtimeContext(alias), /aliased/);
  assert.throws(() => runtimeContext(runtime, alias), /aliased/);
  assert.throws(() => runtimeContext(runtime, dangling), /ENOENT|aliased/);
  const alienVersions = join(root, "alien.tick-runtimes"), alien = join(alienVersions, f.before);
  mkdirSync(alienVersions);
  f.g(["clone", "--quiet", "--branch", "SignalGrid_Alpha", f.remote, alien]);
  assert.throws(() => runtimeContext(alien), /must be linked/);
  for (const collision of [runtime, f.canonical, dirname(runtime)]) assert.throws(() => runtimeContext(runtime, collision), /collides/);
  assert.equal(f.g(["rev-parse", "HEAD"]), prior);
}));

test("installer selects an absolute detached runtime path and cwd; resume retains mutable updating", () => fixture(root => {
  const f = tree(root), runtime = prepareRuntime(f.canonical);
  const install = readFileSync(join(repo, "scripts/mac/install-launchd.sh"), "utf8");
  const plist = install.split('cat > "$PLIST" <<PLIST_EOF\n')[1]?.split("\nPLIST_EOF")[0];
  assert.ok(plist);
  const output = join(root, "own.plist");
  const r = spawnSync("/bin/bash", ["--noprofile", "--norc", "-c", `set -eu\nRUNTIME_ROOT=$1\nLABEL=own-fixture\nLOG=$2\nINTERVAL_SECONDS=300\ncat > "$3" <<PLIST_EOF\n${plist}\nPLIST_EOF`, "own-plist", runtime, join(root, "own.log"), output],
    { env: scratchGitEnv(), timeout: 5_000, encoding: "utf8", maxBuffer: 128 * 1024 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(readFileSync(output, "utf8").includes(`<string>${runtime}/scripts/mac/lane-tick.sh</string>`));
  assert.ok(readFileSync(output, "utf8").includes(`<key>WorkingDirectory</key><string>${runtime}</string>`));
  assert.equal(cli(f.canonical, "mutable").status, 0);
  const resume = readFileSync(join(repo, "scripts/mac/resume-lane.sh"), "utf8");
  const start = resume.indexOf('node "$REPO_ROOT/scripts/lib/tick-runtime.mjs" mutable');
  const end = resume.indexOf("# Undelivered work", start);
  assert.ok(start > 0 && end > start);
  const result = spawnSync("/bin/bash", ["--noprofile", "--norc", "-c", `set -eu\nREPO_ROOT=$1\ncd "$REPO_ROOT"\nsay(){ :; }\nok(){ :; }\nwarn(){ :; }\n${resume.slice(start,end)}`, "own-resume", f.canonical],
    { env: scratchGitEnv(), timeout: 20_000, encoding: "utf8", maxBuffer: 128 * 1024 });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(f.g(["rev-parse", "HEAD"]), f.later);
}));

// Execute the unmodified production emitter body. Only child transport is fake;
// root resolution, common-dir store, writes, consumed evidence and repair are real.
test("objective data stays in WORK while delivery and repair use fixed EXROOT without resend", () => fixture(root => {
  const f = tree(root), execution = prepareRuntime(f.canonical);
  const updated = update(execution); assert.equal(updated.status, 0, updated.stderr);
  const work = runtimeContext(execution).workRoot;
  mkdirSync(join(work, "docs/agent"), { recursive: true });
  const records = ensureDeliveryRecordDirectory(execution);
  const source = readFileSync(join(repo, "scripts/objective-loop.mjs"), "utf8");
  const begin = source.indexOf("function emit(state,"), end = source.indexOf("\n// ── --check:", begin);
  assert.ok(begin > 0 && end > begin);
  const calls = [];
  const wire = (_node, args, options) => {
    calls.push({ args, cwd: options.cwd });
    assert.equal(options.cwd, execution);
    assert.ok(args[0].startsWith(execution + "/scripts/"));
    if (args.includes("repair-status")) return { status: 1, signal: null, error: null };
    if (args.includes("request")) return { status: 0, signal: null, error: null };
    return { status: null, signal: "SIGKILL", error: null, stdout: "", stderr: "" }; // original unknown: consumed
  };
  const names = ["ROOT", "SOURCE_ROOT", "STATE_REL", "STAMP_REL", "REQ_DIR_REL", "readFileSync", "writeFileSync", "mkdirSync", "readdirSync", "lstatSync", "join", "dirname", "assignFreeRequestIds", "queuedWhere", "requestIdTaken", "deliveryRecordDirectory", "retryHead", "setAsideRefusedAttempt", "createHash", "spawnSync"];
  const values = [work, execution, "docs/agent/objective-state.json", "node_modules/.sg-objective-loop-last.json", "artifacts/sim-requests", fs.readFileSync, fs.writeFileSync, fs.mkdirSync, fs.readdirSync, fs.lstatSync, join, dirname, assignFreeRequestIds, queuedWhere, () => { throw Error("empty queue required by fixture"); }, deliveryRecordDirectory, retryHead, setAsideRefusedAttempt, createHash, wire];
  const emit = new Function(...names, `return (${source.slice(begin,end)});`)(...values);
  const state = { decisionAddress: "own-fixed-decision", derivedAt: "2026-11-23T00:00:00Z", derivedAtCommit: f.later,
    verdict: "blocked", queue: [], criteria: [], tasks: [], escalations: [{ id: "own-unknown", clears: "fixture", asks: "Fixture judgment" }] };
  emit(state, { write: true, deliver: true });
  const original = calls.find(c => c.args.includes("send")); assert.ok(original);
  const before = journalSnapshot(records);
  emit(state, { write: true, deliver: true });
  assert.equal(calls.filter(c => c.args.includes("send")).length, 1, "unknown original must never resend across roots");
  assert.ok(calls.some(c => c.args.includes("repair-status")) && calls.some(c => c.args.includes("request")));
  assert.deepEqual(journalSnapshot(records), before);
  assert.equal(JSON.parse(readFileSync(join(work, "docs/agent/objective-state.json"))).decisionAddress, state.decisionAddress);
  assert.equal(fs.existsSync(join(execution, "docs/agent/objective-state.json")), false);
}));

// This file is discovered by the existing scripts/lib regression registry. The
// publication harness uses fake client/host boundaries and never runs a tick.
test("publication activation binds the runtime resolver before admitting a child", () => {
  const result = spawnSync("python3", ["-I", "scripts/mac/test_tick_auto_publish.py",
    "TickAutoPublishRegression.test_activation_must_bind_the_runtime_root_resolver",
    "TickAutoPublishRegression.test_activation_bound_to_other_runtime_resolver_bytes_refuses"],
    { cwd: repo, encoding: "utf8", env: { ...scratchGitEnv(), SIGNALGRID_AUTOPUBLISH_TEST_REPO: repo }, timeout: 20_000, maxBuffer: 128 * 1024 });
  assert.equal(result.error, undefined); assert.equal(result.signal, null);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /Ran 2 tests in [0-9.]+s\s+OK\s*$/);
});


test("installer holds missing history and selects source only with the original store intact", () => fixture(root => {
  const f = tree(root);
  const source = readFileSync(join(repo, "scripts/mac/install-launchd.sh"), "utf8");
  const start = source.indexOf("# Prepare committed linked source only.");
  const end = source.indexOf('mkdir -p "$HOME/Library/LaunchAgents"', start);
  assert.ok(start > 0 && end > start);
  const argv = ["--noprofile", "--norc", "-c", `set -eu\nREPO_ROOT=$1\n${source.slice(start,end)}\nprintf '%s\n' "$RUNTIME_ROOT"`, "owned-install-prepare", f.canonical];
  const options = { encoding: "utf8", env: scratchGitEnv(), timeout: 20_000, maxBuffer: 128 * 1024 };
  const refused = spawnSync("/bin/bash", argv, options);
  assert.equal(refused.error, undefined); assert.equal(refused.status, 1);
  assert.match(refused.stderr, /delivery record store unavailable/);
  assert.equal(readdirSync(runtimeContext(f.canonical).commonDir).some(name => name.startsWith("signalgrid-lane-records")), false, "installer must never recreate missing history");
  const records = ensureDeliveryRecordDirectory(f.canonical);
  const before = journalSnapshot(records), marker = readFileSync(records + ".json");
  const accepted = spawnSync("/bin/bash", argv, options);
  assert.equal(accepted.error, undefined); assert.equal(accepted.status, 0, accepted.stderr);
  assert.equal(accepted.stdout.trim(), join(f.canonical + ".tick-runtimes", f.before));
  assert.deepEqual(journalSnapshot(records), before); assert.deepEqual(readFileSync(records + ".json"), marker);
}));

function summaries(execution, work) {
  const start=tickSource.indexOf("append_unread_state() {"), end=tickSource.indexOf("# Fold a sampled host reading",start);
  const region=tickSource.slice(start, end > start ? end : tickSource.indexOf("append_host_health_state()",start));
  assert.ok(start>0 && region.includes("append_raised_hands_state()"));
  return spawnSync("/bin/bash", ["--noprofile","--norc","-c", `set -eu\nEXECUTION_ROOT=$1\nTICK_WT=$2\nLANE_SELF=mac\nRESULT=quiet\n${region}\nappend_unread_state\nappend_raised_hands_state\nprintf '%s\n' "$RESULT"`, "owned-summaries",execution,work],
    {cwd:execution,env:{...scratchGitEnv(),SIGNALGRID_LANE_REPO:""},encoding:"utf8",timeout:15_000,maxBuffer:128*1024});
}
for (const kind of ["messages","hands"]) test(`review: ${kind} summary reads current WORK data with fixed execution source`,()=>fixture(root=>{
  const f=tree(root),execution=prepareRuntime(f.canonical);assert.equal(update(f.canonical).status,0);
  const work=f.canonical+".tick";
  writeFileSync(join(work,"artifacts/lane-messages/own-new.json"),JSON.stringify({id:"own-new",from:"cloud",to:"mac",subject:"Fixture",body:"Public fixture",sentAt:"2026-11-23T00:00:00Z"}));
  writeFileSync(join(work,"artifacts/raised-hands/own-open.json"),JSON.stringify({id:"own-open",status:"open",raisedAt:"2026-11-23T00:00:00Z",whoCanUnblock:"owner",doing:"Fixture",need:"Fixture judgment"}));
  const r=summaries(execution,work);assert.equal(r.error,undefined);assert.equal(r.status,0,r.stderr);
  assert.match(r.stdout,kind==="messages"?/unread=1/:/raised-hands=1/,"current WORK data was hidden by frozen execution data");
  writeFileSync(join(work,"artifacts/lane-messages/acks/own-new.json"),JSON.stringify({messageId:"own-new",ackedBy:"mac"}));
  writeFileSync(join(work,"artifacts/raised-hands/own-open.json"),JSON.stringify({id:"own-open",status:"resolved"}));
  const closed=summaries(execution,work);assert.equal(closed.status,0,closed.stderr);
  assert.doesNotMatch(closed.stdout,/unread=[1-9]|raised-hands=/,"resolved WORK data must stop appearing");
  assert.equal(runtimeContext(execution).head,f.before);
}));

test("review: linked immutable runtime validates its real per-worktree configuration",()=>fixture(root=>{
  const f=tree(root),execution=prepareRuntime(f.canonical);
  f.g(["config","extensions.worktreeConfig","true"]);
  const driver=String.raw`
import ast, os, stat, subprocess, hashlib, sys
from pathlib import Path
source=Path(sys.argv[1]).read_text().split("<<'PY_BRAIN_PUBLICATION'\n",1)[1].split("\nPY_BRAIN_PUBLICATION",1)[0]
tree=ast.parse(source)
names={'Refusal','need','directory','canonical_directory','read_file','need_inert_worktree_config'}
nodes=[n for n in tree.body if isinstance(n,(ast.ClassDef,ast.FunctionDef)) and n.name in names]
assert {n.name for n in nodes}==names
ns=dict(Path=Path,os=os,stat=stat,subprocess=subprocess,hashlib=hashlib,UID=os.getuid())
exec(compile(ast.Module(body=nodes,type_ignores=[]),'actual-tick-functions','exec'),ns)
root=Path(sys.argv[2]);os.chdir(root)
prefix=['/usr/bin/git','--no-replace-objects','-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null']
env=dict(os.environ,GIT_CONFIG_GLOBAL='/dev/null',GIT_CONFIG_NOSYSTEM='1',GIT_ALLOW_PROTOCOL='')
def check():ns['need_inert_worktree_config'](prefix,env)
try:check()
except ns['Refusal']:raise AssertionError('actual linked runtime with absent inert config was refused')
admin=Path(subprocess.check_output(prefix+['rev-parse','--absolute-git-dir'],env=env,text=True).strip())
config=admin/'config.worktree'
config.write_text('[codex]\nlocalEnvironmentConfigPath = __none__\n');config.chmod(0o600)
check()
for bad in ['', '[include]\npath = /does-not-exist\n','[core]\nsshCommand = /usr/bin/false\n','[user]\nname = fixture\n']:
    config.write_text(bad)
    try:check()
    except ns['Refusal']:pass
    else:raise AssertionError('unsafe per-worktree config was accepted')
config.unlink()
config.symlink_to(root/'not-a-config')
try:
    try:check()
    except ns['Refusal']:pass
    else:raise AssertionError('symlink config was accepted')
finally:config.unlink()
target=admin/'owned-inert';target.write_text('[codex]\nlocalEnvironmentConfigPath = __none__\n');target.chmod(0o600)
os.link(target,config)
try:
    try:check()
    except ns['Refusal']:pass
    else:raise AssertionError('hardlink config was accepted')
finally:config.unlink();target.unlink()
backlink=admin/'gitdir';before=backlink.read_bytes();backlink.write_text(str(root/'foreign.git')+'\n')
try:
    try:check()
    except ns['Refusal']:pass
    else:raise AssertionError('wrong linked admin backlink was accepted')
finally:backlink.write_bytes(before)
print('linked absent/inert accepted; unsafe and wrong backlink refused')
`;
  const r=spawnSync("python3",["-I","-c",driver,join(repo,tickPath),execution],{cwd:execution,env:scratchGitEnv(),encoding:"utf8",timeout:15_000,maxBuffer:128*1024});
  assert.equal(r.error,undefined);assert.equal(r.status,0,r.stdout+r.stderr);
}));


test("review: raised-hand data reader refuses unsafe or missing roots without creating state",()=>fixture(root=>{
  const f=tree(root),execution=prepareRuntime(f.canonical),missing=join(root,"missing"),alias=join(root,"alias"),alien=join(root,"alien");
  assert.equal(update(f.canonical).status,0);symlinkSync(f.canonical+".tick",alias,"dir");
  f.g(["clone","--quiet","--branch","SignalGrid_Alpha",f.remote,alien]);
  for (const target of [missing,alias,alien,execution]) {
    const r=spawnSync(process.execPath,[join(execution,"scripts/check-raised-hands.mjs"),"--data-root",target,"--tick-summary"],
      {env:scratchGitEnv(),encoding:"utf8",timeout:10_000,maxBuffer:128*1024});
    assert.equal(r.error,undefined);assert.equal(r.status,2,r.stderr);assert.match(r.stderr,/REFUSED/);
  }
  assert.equal(fs.existsSync(missing),false);
  const report=summaries(execution,missing);assert.equal(report.status,0,report.stderr);assert.match(report.stdout,/raised hands UNREADABLE/);
}));

test("review: runtime preparation refuses executable Git config before status can run its filter",()=>fixture(root=>{
  const f=tree(root),program=join(root,"owned-filter.sh"),marker=program+".marker";
  writeFileSync(program,'#!/bin/sh\n: > "$0.marker"\ncat\n',{mode:0o700});
  f.g(["config","filter.owned.clean",program]);
  writeFileSync(join(f.canonical,".gitattributes"),'*.sh filter=owned\n');
  writeFileSync(join(f.canonical,tickPath),readFileSync(join(f.canonical,tickPath),"utf8").replace("SignalGrid","SignalGrod"));
  let error;try{prepareRuntime(f.canonical);}catch(e){error=e;}
  assert.equal(fs.existsSync(marker),false,"runtime identity check executed an unapproved Git filter");
  assert.match(error?.message??"",/execution configuration/);
}));


function mailbox(execution,work) {
  const start=tickSource.indexOf("append_unread_state() {"),end=tickSource.indexOf("append_raised_hands_state() {",start);
  assert.ok(start>0&&end>start);
  return spawnSync("/bin/bash",["--noprofile","--norc","-c",`set -eu\nEXECUTION_ROOT=$1\nTICK_WT=$2\nLANE_SELF=mac\nRESULT=quiet\n${tickSource.slice(start,end)}\nappend_unread_state\nprintf '%s\n' "$RESULT"`,"owned-mailbox",execution,work],
    {cwd:execution,env:{...scratchGitEnv(),SIGNALGRID_LANE_REPO:""},encoding:"utf8",timeout:15_000,maxBuffer:128*1024});
}
test("mailbox: missing WORK during actual creation-failure heartbeat is unreadable",()=>fixture(root=>{
  const f=tree(root),execution=prepareRuntime(f.canonical),work=f.canonical+".tick";
  // Real Git cannot create this linked worktree once its requested ref is absent.
  // No fake Git/Node, network, full tick, delivery or host lock is involved.
  f.g(["update-ref","-d","refs/remotes/origin/SignalGrid_Alpha"]);
  const before=readFileSync(join(execution,tickPath));
  const r=update(execution,true);assert.equal(r.error,undefined);assert.equal(r.status,0,r.stderr);
  assert.match(r.stdout,/HEARTBEAT=.*could not be created/);
  assert.match(r.stdout,/mailbox UNREADABLE/,"creation failure falsely reported a readable empty mailbox");
  assert.equal(fs.existsSync(work),false);assert.deepEqual(readFileSync(join(execution,tickPath)),before);
}));
test("mailbox: valid WORK reads current mail and unsafe selections refuse",()=>fixture(root=>{
  const f=tree(root),execution=prepareRuntime(f.canonical),work=f.canonical+".tick";
  assert.equal(update(execution).status,0);
  writeFileSync(join(work,"artifacts/lane-messages/mailbox-current.json"),JSON.stringify({id:"mailbox-current",from:"cloud",to:"mac",subject:"Fixture",body:"Public fixture",sentAt:"2026-11-23T00:00:00Z"}));
  const valid=mailbox(execution,work);assert.equal(valid.error,undefined);assert.equal(valid.status,0,valid.stderr);assert.match(valid.stdout,/unread=1/);
  const missing=join(root,"missing-work"),alias=join(root,"work-alias"),alien=join(root,"alien-work"),child=join(work,"not-a-checkout");
  symlinkSync(work,alias,"dir");mkdirSync(child);f.g(["clone","--quiet","--branch","SignalGrid_Alpha",f.remote,alien]);
  for(const selection of [missing,alias,alien,execution,child]) {
    const r=mailbox(execution,selection);assert.equal(r.error,undefined);assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/mailbox UNREADABLE/,"invalid WORK selection masqueraded as an empty mailbox");
  }
  assert.equal(fs.existsSync(missing),false);
}));
