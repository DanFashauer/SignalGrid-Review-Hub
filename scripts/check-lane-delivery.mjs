// Exercise the actual delivery CLI against disposable Git repositories only.
// Schema-gate and gh fixtures isolate transport; the real gates run separately.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { closeSync, constants, fstatSync, openSync, chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, renameSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { scratchGit } from "./lib/scratch-git.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// Apple's bash 3.2 sources ~/.bashrc when its stdin is a socket, and spawnSync's default stdin
// pipe is one. A hosted macOS runner's ~/.bashrc prepends its own tool directories to PATH, so a
// fixture's bin/git was skipped for the machine git and every stubbed readback read "unknown".
// A fixture shell started through bashNoRc therefore gets a /dev/null stdin; none of them feeds
// stdin. That is the direct spawnSync("/bin/bash", …) sites only: the shared-record block further
// down starts its shells through its own run() wrapper, on a default pipe, and is not covered here.
const bashNoRc = (args, options) => spawnSync("/bin/bash", args, { stdio: ["ignore", "pipe", "pipe"], ...options });
const BASE = "SignalGrid_Alpha";
const LEGACY_ORIGIN = "https://github.com/DanFashauer/SignalGrid-Review-Hub.git";
const LEGACY_SSH_ORIGIN = "git@github.com:DanFashauer/SignalGrid-Review-Hub.git";
const GITLAB_ORIGIN = "https://gitlab.com/DanFashauer/signalgrid-review-hub.git";
const GITLAB_SSH_ORIGIN = "git@gitlab.com:DanFashauer/signalgrid-review-hub.git";
const GIT = spawnSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
let passed = 0;
let failed = 0;

function fixture({ lane = "mac", reject = false, loseResponse = false, failBeforePush = false, gateFails = false,
  firstHeartbeat = null, readbackCanonicalRace = false, fixedClock = false, readbackState = "MERGED", readbackObservation = null, denyCleanup = false, ghAuthFails = false, ghCreateFails = false, ghAutoFails = false, autoMergesImmediately = false, createPublishesHold = false, wakeMailbox = false, hand = false, tick = false, omitReceipt = false, testOrigin = null, gitlab = false, ghMissing = false, ...tickOptions } = {}) {
  if (tick) return heartbeatFixture(tickOptions);
  const root = mkdtempSync(join(tmpdir(), "sg-delivery-test-"));
  const repo = join(root, "repo"), remote = join(root, "remote.git"), bin = join(root, "bin");
  const ghLog = join(root, "gh.jsonl"), originEffects = join(root, "origin-effects.jsonl"), pushLog = join(root, "push.jsonl"), mergeOID = join(root,"merge.oid"), handOps = join(root,"hand-ops.json");
  mkdirSync(repo); mkdirSync(bin);
  // GitLab omits gh, while the real gates still launch node through PATH. A hosted runner installs
  // gh at /usr/bin/gh, and where /bin links to usr/bin (usrmerge) /bin finds it too, so the no-gh
  // PATH holds no system directory: only bin (node, and the git wrapper once written) and a tools
  // directory linking the real git, which the fixture's own setup runs before the wrapper exists,
  // and sh. The wrapper shadows the real git there exactly as it shadowed /usr/bin/git before.
  const tools = join(root, "tools");
  if (ghMissing) {
    mkdirSync(tools);
    symlinkSync(process.execPath, join(bin, "node"));
    symlinkSync(GIT, join(tools, "git"));
    symlinkSync("/bin/sh", join(tools, "sh"));
  }
  const env = { PATH: ghMissing ? `${bin}:${tools}` : `${bin}:${dirname(process.execPath)}:${dirname(GIT)}:/usr/bin:/bin`, HOME: process.env.HOME,
    TMPDIR: root, LANG: "C", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0", SIGNALGRID_LANE: lane,
    // Read by the fake gh at run time, never pasted into its source.
    ...(createPublishesHold ? { FIXTURE_HOLD_GIT: GIT, FIXTURE_HOLD_REMOTE: remote } : {}) };
  if (denyCleanup) {
    // The owned-worktree cleanup fails the same way for every uid (root included): the
    // fs.rmSync the CLI calls is made to throw EACCES for its own sg-lane-deliver-* worktree.
    // Nothing is skipped or uid-detected; production code still runs its real exit hook.
    const deny=join(root,"deny-cleanup.cjs");
    writeFileSync(deny,`const fs=require("node:fs"),rm=fs.rmSync;
fs.rmSync=function(p,...v){if(typeof p==="string"&&/^sg-lane-deliver-/.test(require("node:path").basename(p))){const e=Error("EACCES: permission denied, rmdir '"+p+"'");e.code="EACCES";throw e}return Reflect.apply(rm,this,[p,...v])};
require("node:module").syncBuiltinESMExports();\n`);
    env.NODE_OPTIONS=`--require=${deny}`;
  }
  if (fixedClock) {
    const clock=join(root,"fixed-clock.mjs");
    writeFileSync(clock,`const Original=Date;globalThis.Date=class extends Original{constructor(...a){super(...(a.length?a:["2026-10-31T00:00:00Z"]))}static now(){return Original.parse("2026-10-31T00:00:00Z")}};`);
    env.NODE_OPTIONS=`--import=${clock}`;
  }
  function git(args, cwd = repo) {
    const r = scratchGit(cwd, args, { env });
    assert.equal(r.status, 0, `fixture git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  }
  function file(path, body) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, body); }
  git(["init", "-q", "-b", BASE]);
  git(["config", "user.name", "Delivery fixture"]); git(["config", "user.email", "fixture@example.invalid"]);
  file(join(repo, "scripts/lane-deliver.mjs"), readFileSync(join(ROOT, "scripts/lane-deliver.mjs")));
  file(join(repo, "scripts/lib/lane-identity.mjs"), readFileSync(join(ROOT, "scripts/lib/lane-identity.mjs")));
  for (const name of ["lane-attempt-store.mjs", "lane-readback.mjs", "merge-hold.mjs", "forge.mjs", "is-main.mjs"])
    file(join(repo, "scripts/lib", name), readFileSync(join(ROOT, "scripts/lib", name)));
  file(join(repo, "scripts/check-lane-messages.mjs"), `process.exit(${gateFails ? 9 : 0});\n`);
  file(join(repo, "scripts/check-scheduled-routines.mjs"), "process.exit(0);\n");
  file(join(repo, "scripts/check-surface-review-coverage.mjs"), "process.exit(0);\n");
  file(join(repo, "docs/agent/SURFACE_REVIEW_COVERAGE.md"), "fixture\n");
  file(join(repo, "docs/agent/scheduled-routines.json"), JSON.stringify({ routines: [{ id: "mac-lane-tick", heartbeatPath: "artifacts/agent-heartbeats/mac-lane-tick.json" }] }));
  file(join(repo, "artifacts/agent-heartbeats/mac-lane-tick.json"), JSON.stringify({ firedAt: "2026-10-24T07:30:38Z", result: "old fixture" }));
  if (firstHeartbeat) {
    // These cases use the unchanged real scheduled-routines gate, not its
    // transport-only stub. No account trigger, real fire or GitHub call exists.
    file(join(repo, "scripts/check-scheduled-routines.mjs"), readFileSync(join(ROOT, "scripts/check-scheduled-routines.mjs")));
    file(join(repo, "scripts/lib/is-main.mjs"), readFileSync(join(ROOT, "scripts/lib/is-main.mjs")));
    file(join(repo, "scripts/lib/clock-gate-scope.mjs"), readFileSync(join(ROOT, "scripts/lib/clock-gate-scope.mjs")));
    const today = new Date().toISOString().slice(0, 10);
    const row = { id: "mac-lane-tick", trigger: "trig_synthetic_first_heartbeat", cron: "0 1 * * *",
      authorizedBy: "Synthetic fixture owner", authorizedOn: today, authorizationEvidence: "Explicit synthetic test authorization; no live routine.",
      writeScope: "Only this disposable fixture heartbeat.", escalationBoundary: "Refuse malformed fixture evidence.",
      heartbeatPath: "artifacts/agent-heartbeats/mac-lane-tick.json", cadenceToleranceHours: 50,
      status: "awaiting-activation", awaitingSince: today,
      awaitingReason: "The synthetic routine has not yet delivered its first fixture heartbeat.",
      fallbackAtBound: { action: "retire-with-evidence", by: "Synthetic fixture owner", reason: "The synthetic fixture wait ran out without a first heartbeat delivery." } };
    const other = { ...row, id: "other-awaiting", heartbeatPath: "artifacts/agent-heartbeats/other-awaiting.json" };
    if (["active", "linked-target", "linked-parent"].includes(firstHeartbeat)) { delete row.status; delete row.awaitingSince; delete row.awaitingReason; delete row.fallbackAtBound; }
    if (firstHeartbeat === "unsafe-target") row.heartbeatPath = "../escape.json";
    if ((firstHeartbeat === "expired" || firstHeartbeat.startsWith?.("extended"))) row.awaitingSince = "2020-01-01";
    if (firstHeartbeat?.startsWith?.("extended")) row.fallbackAtBound = { action: "extend", signedBy: row.authorizedBy, signedOn: today, until: "2999-01-01" };
    if (firstHeartbeat === "extended-undated") row.fallbackAtBound = { action: "extend", signedBy: row.authorizedBy, until: "2999-01-01" };
    if (firstHeartbeat === "extended-future") row.fallbackAtBound = { action: "extend", signedBy: row.authorizedBy, signedOn: "2999-01-01", until: "2999-02-01" };
    if (firstHeartbeat === "extended-unsigned") { delete row.authorizedBy; row.fallbackAtBound = { action: "extend", signedOn: today, until: "2999-01-01" }; }
    if (firstHeartbeat === "future") row.awaitingSince = "2999-01-01";
    if (firstHeartbeat === "invalid-reason") row.awaitingReason = "";
    if (firstHeartbeat === "missing-authorization") row.authorizedBy = "";
    if (firstHeartbeat === "retired") Object.assign(row, { status: "retired", retiredAt: "2020-01-01T00:00Z",
      retiredBy: "Synthetic fixture owner", retiredReason: "This synthetic routine was deliberately stopped and must not reactivate." });
    file(join(repo, "docs/agent/scheduled-routines.json"), JSON.stringify({ transcribedFrom: "Synthetic scheduler fixture, not a real scheduler observation", routines: [row, other] }, null, 1) + "\n");
    if (firstHeartbeat !== "existing") rmSync(join(repo, row.heartbeatPath), {force:true});
    if (firstHeartbeat === "missing-gate") rmSync(join(repo, "scripts/check-scheduled-routines.mjs"));
    if (["linked-target", "linked-parent"].includes(firstHeartbeat)) {
      const outside = join(root, "outside-heartbeats"); mkdirSync(outside);
      file(join(outside, "mac-lane-tick.json"), "outside fixture must remain unchanged\n");
      if (firstHeartbeat === "linked-parent") {
        rmSync(join(repo, "artifacts/agent-heartbeats"), {recursive:true});
        symlinkSync(outside, join(repo, "artifacts/agent-heartbeats"));
      } else symlinkSync(join(outside, "mac-lane-tick.json"), join(repo, row.heartbeatPath));
    }
  }
  if(wakeMailbox==="malformed")file(join(repo,"docs/agent/lane-mailbox.json"),"{");
  if(wakeMailbox==="directory")file(join(repo,"docs/agent/lane-mailbox.json/.keep"),"fixture\n");
  if (hand) {
    file(handOps, JSON.stringify([{op:"raise",id:"fixture-build-hand",doing:"fixture build",blocked:"fixture cause",need:"fixture repair",who:"mac lane"}]));
    file(join(repo,"scripts/raise-hand.mjs"), `import {mkdirSync,writeFileSync,appendFileSync} from 'node:fs';const a=process.argv.slice(2),id=a[a.indexOf('--id')+1],where=a.includes('--where')?a[a.indexOf('--where')+1]:undefined;mkdirSync('artifacts/raised-hands',{recursive:true});writeFileSync('artifacts/raised-hands/'+id+'.json',JSON.stringify({id,status:'open',raisedAt:'2026-10-31T00:00:00Z',where}));appendFileSync(${JSON.stringify(join(root,"raise-args.log"))},JSON.stringify(a)+'\\n');console.log('raised hand recorded: artifacts/raised-hands/'+id+'.json');`);
    for(const name of ['raised-hands.mjs','check-raised-hands.mjs'])file(join(repo,'scripts',name),'process.exit(0);\n');
  }
  git(["add", "."]); git(["commit", "-qm", "fixture baseline"]);
  const base = git(["rev-parse", "HEAD"]);
  git(["init", "-q", "--bare", remote]);
  const url = gitlab ? (typeof gitlab === "string" ? gitlab : GITLAB_ORIGIN) : "https://github.com/fixture/route.git";
  git(["remote", "add", "origin", remote]); git(["push", "-q", "origin", BASE]);
  const hook = join(remote, "hooks/pre-receive");
  file(hook, `#!/bin/sh\nwhile read old new ref; do\n case "$ref" in refs/heads/${BASE}) echo 'GH013: Repository rule violations: changes must be made through a pull request' >&2; exit 1;; esac\n ${reject ? "echo 'GH013: rejected by repository rule' >&2; exit 1" : ":"}\ndone\n`);
  chmodSync(hook, 0o755);
  if (testOrigin) {
    git(["remote", "set-url", "origin", testOrigin.fetch]);
    for (const fetch of testOrigin.additionalFetch ?? []) git(["config", "--add", "remote.origin.url", fetch]);
    for (const push of testOrigin.push ?? []) git(["config", "--add", "remote.origin.pushurl", push]);
    if (testOrigin.rewrite) {
      git(["config", "--add", `url.${testOrigin.fetch}.insteadOf`, testOrigin.rewrite]);
      git(["remote", "set-url", "origin", testOrigin.rewrite]);
    }
  }
  // The wrapper always uses the real local Git. No request can reach a hosted forge.
  const wrapper = join(bin, "git");
  file(wrapper, `#!${process.execPath}\nimport {spawnSync} from 'node:child_process';\nimport {appendFileSync,readFileSync,writeFileSync} from 'node:fs';\nconst args=process.argv.slice(2);\n${testOrigin ? `if(['fetch','push'].includes(args[0])||(args[0]==='ls-remote'&&args[1]!=='--get-url')){appendFileSync(${JSON.stringify(originEffects)},JSON.stringify(args)+'\\n');process.exit(53)}` : gitlab ? `if(args[0]==='remote'&&args[1]==='get-url'&&args.at(-1)==='origin'&&args.slice(2,-1).every(a=>a==='--all'||a==='--push')){console.log(${JSON.stringify(url)});process.exit(0)}\nif(args[0]==='ls-remote'&&args[1]==='--get-url'&&args[2]===${JSON.stringify(url)}&&args.length===3){console.log(${JSON.stringify(url)});process.exit(0)}\nif(process.env.FIXTURE_READBACK_OFFLINE==='1'&&(args[0]==='fetch'||args[0]==='ls-remote')){console.error('fixture git transport unavailable');process.exit(53)}` : `if(args[0]==='remote'&&args[1]==='get-url'&&args[2]==='origin'){console.log(${JSON.stringify(url)});process.exit(0)}`}\nif(args[0]==='push')appendFileSync(${JSON.stringify(pushLog)},JSON.stringify(args)+'\\n');\n${failBeforePush ? "if(args[0]==='push'){console.error('fixture transport stopped before transmission');process.exit(1)}" : ""}\nconst localArgs=[];for(let i=0;i<args.length;i++){if(${Boolean(gitlab)}&&args[0]==='push'&&args[i]==='-o'){i++;continue}localArgs.push(args[i])}\nconst r=spawnSync(${JSON.stringify(GIT)},localArgs,{stdio:'inherit'});\n${gitlab ? "if(args[0]==='push'&&r.status===0)console.log('https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/7');" : ""}\n${readbackCanonicalRace ? `if(args[0]==='fetch'&&r.status===0){try{const rows=readFileSync(${JSON.stringify(pushLog)},'utf8').trim().split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);const ref=rows.at(-1).at(-1).slice('HEAD:'.length);const oid=spawnSync(${JSON.stringify(GIT)},['--git-dir',${JSON.stringify(remote)},'rev-parse',ref],{encoding:'utf8'}).stdout.trim();if(/^[a-f0-9]{40}$/.test(oid))writeFileSync(${JSON.stringify(join(repo,'.git/FETCH_HEAD'))},oid+String.fromCharCode(9,9)+'concurrent fixture fetch'+String.fromCharCode(10));}catch{}}` : ""}\n${loseResponse ? "if(args[0]==='push' && r.status===0){console.error('fixture transport response lost');process.exit(1)}" : ""}\nprocess.exit(r.status??1);\n`);
  chmodSync(wrapper, 0o755);
  const gh = join(bin, "gh");
  file(gh, `#!${process.execPath}\nimport {appendFileSync,chmodSync,existsSync,readFileSync} from 'node:fs';\nimport {spawnSync} from 'node:child_process';\nconst a=process.argv.slice(2);appendFileSync(${JSON.stringify(ghLog)},JSON.stringify(a)+'\\n');\nif(a[0]==='pr'&&a[1]==='view'){
 const m=${readbackState === "MERGED"} && spawnSync(${JSON.stringify(GIT)},['--git-dir',${JSON.stringify(remote)},'rev-parse',existsSync(${JSON.stringify(mergeOID)}) ? readFileSync(${JSON.stringify(mergeOID)},'utf8').trim() : ${readbackCanonicalRace ? "'refs/heads/'+a[2]" : JSON.stringify('refs/heads/'+BASE)}],{encoding:'utf8'}).stdout.trim();
 const head=spawnSync(${JSON.stringify(GIT)},['--git-dir',${JSON.stringify(remote)},'rev-parse','refs/heads/'+a[2]],{encoding:'utf8'}).stdout.trim();
 console.log(JSON.stringify({number:7,state:${JSON.stringify(readbackState)},baseRefName:${JSON.stringify(BASE)},headRefName:a[2],headRefOid:/^[a-f0-9]{40}$/.test(head)?head:null,mergeCommit:m?{oid:m}:null,autoMergeRequest:${readbackState === "OPEN" ? "{}" : "null"},createdAt:new Date(Date.now()-60000).toISOString(),mergeStateStatus:'CLEAN',statusCheckRollup:[{__typename:'CheckRun',name:'fixture-ci',status:'COMPLETED',conclusion:'SUCCESS'}],...${JSON.stringify(readbackObservation ?? {})}}));
}
else if(a[0]==='auth'&&a[1]==='status'){${ghAuthFails ? "process.exit(1)" : "process.exit(0)"}}\nelse if(a[0]==='pr'&&a[1]==='create'){${ghCreateFails ? "console.error('fixture creation response lost or unauthenticated');process.exit(1)" : `${createPublishesHold ? `{const g=(...x)=>spawnSync(process.env.FIXTURE_HOLD_GIT,['-c','user.name=Hold fixture','-c','user.email=hold@example.invalid','--git-dir',process.env.FIXTURE_HOLD_REMOTE,...x],{encoding:'utf8'}).stdout.trim();const b=g('rev-parse','refs/heads/${BASE}');g('update-ref','refs/heads/lane/merge-hold',g('commit-tree',g('rev-parse',b+'^{tree}'),'-p',b,'-m','HOLD Mac START published after the delivery read the hold'))}` : ""}console.log('https://github.com/fixture/route/pull/7')`}}\nelse if(a[0]==='pr'&&a[1]==='merge'&&a.includes('--auto')){${ghAutoFails ? "console.error('fixture auto-merge response lost');process.exit(1)" : autoMergesImmediately ? `const t=a[a.length-1];const h=spawnSync(${JSON.stringify(GIT)},['--git-dir',${JSON.stringify(remote)},'rev-parse','refs/heads/'+t],{encoding:'utf8'}).stdout.trim();spawnSync(${JSON.stringify(GIT)},['--git-dir',${JSON.stringify(remote)},'update-ref','refs/heads/${BASE}',h]);console.log('fixture auto-merge merged at once')` : `console.log('fixture auto-merge request')`}}\nelse process.exit(2);\n`);
  chmodSync(gh, 0o755);
  if (ghMissing) rmSync(gh);
  const records = (p) => { try { return readFileSync(p, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse); } catch (error) { if (error.code === "ENOENT") return []; throw error; } };
  let runNumber = 0;
  return { root, repo, base, git, env, run(extra = []) {
    if (lane === "mac" && !omitReceipt && !extra.includes("--receipt")) {
      const receipt = join(root, `fixture-${++runNumber}.submission.json`);
      writeFileSync(receipt + ".attempt.json", JSON.stringify({state:"one fixture attempt",receipt}) + "\n", {flag:"wx",mode:0o600,flush:true});
      extra = [...extra, "--receipt", receipt];
    }
    return spawnSync(process.execPath, [join(repo, "scripts/lane-deliver.mjs"), ...(hand ? ["batch",handOps] : ["heartbeat", "mac-lane-tick", "acted: fixture"]), ...(wakeMailbox ? [] : ["--no-wake"]), ...extra], { cwd: repo, env, encoding: "utf8", timeout: 90000 });
  }, runLegacyHeartbeat() {
    const cli = join(repo,"scripts/lane-deliver.mjs"), modern = readFileSync(cli);
    writeFileSync(cli,"// Fixture old JS is replaced after the old Bash is loaded.\nprocess.exit(99);\n");
    git(["add","scripts/lane-deliver.mjs"]);git(["commit","-qm","disposable legacy JS tree"]);
    const legacy = git(["rev-parse","HEAD"]);
    writeFileSync(cli,modern);git(["add","scripts/lane-deliver.mjs"]);git(["commit","-qm","disposable canonical JS advance"]);
    const advanced = git(["rev-parse","HEAD"]);
    git(["fetch",repo,`HEAD:refs/heads/${BASE}`],remote);
    const expectedRefs = git(["for-each-ref","--format=%(refname)","refs/heads"],remote).split("\n");
    git(["checkout","-q","--detach",legacy]);
    // Verbatim receipt-less producer ABI; loaded BEFORE the real Git transition.
    const loadedHeartbeat = "heartbeat() {\n  append_unread_state\n  append_raised_hands_state\n  if [ \"$DRY\" = \"1\" ]; then say \"dry-run: would heartbeat: $RESULT\"; return 0; fi\n  # Throttle a result IDENTICAL to the last delivered one (\"quiet\" again, the same\n  # \"skipped: \u2026\" again, the same failure again) inside the window; anything that\n  # differs from what Alpha already carries delivers now. A tick that ACTED names\n  # what it did, so its result differs and always delivers. `find -mmin -N` and the\n  # `cat` comparison are BSD/bash-3.2 safe; a missing result file compares unequal.\n  LAST_RESULT=\"\"\n  [ -f \"$HB_LAST_RESULT\" ] && LAST_RESULT=\"$(cat \"$HB_LAST_RESULT\" 2>/dev/null)\"\n  if [ \"$RESULT\" = \"$LAST_RESULT\" ] && [ -f \"$HB_STAMP\" ] && [ -n \"$(find \"$HB_STAMP\" -mmin -\"$QUIET_HEARTBEAT_MIN\" 2>/dev/null)\" ]; then\n    say \"unchanged ($RESULT), last heartbeat <${QUIET_HEARTBEAT_MIN}m ago \u2014 tick ran, not re-pushing (avoids flooding Alpha)\"\n    return 0\n  fi\n  # --no-wake: the tick heartbeat is a STALENESS record, read from the heartbeat\n  # FILE by the cloud steward's hourly cycle \u2014 it never carries cloud-addressed\n  # mail (append_unread_state reports THIS lane's inbox, mac's), so it must not\n  # post the mailbox-PR comment that wakes the cloud lane. Real cloud mail travels\n  # on a separate `lane-deliver send` (no --no-wake), which still wakes at once;\n  # new mac/* branches are reviewed by the steward within the hour. This ends the\n  # every-tick quiet wake that flooded the cloud session (owner decision 2026-09-23).\n  if node scripts/lane-deliver.mjs heartbeat mac-lane-tick \"$RESULT\" --no-wake >/dev/null 2>&1; then\n    touch \"$HB_STAMP\" 2>/dev/null || true\n    printf '%s' \"$RESULT\" > \"$HB_LAST_RESULT\" 2>/dev/null || true\n    say \"heartbeat delivered: $RESULT\"\n  else\n    say \"WARN heartbeat delivery FAILED (push refused or offline): $RESULT\"\n  fi\n}\n";
    const script = `set -u\nDRY=0\nRESULT='new legacy producer observation'\nQUIET_HEARTBEAT_MIN=120\nHB_LAST_RESULT="$FIXTURE_ROOT/legacy-result"\nHB_STAMP="$FIXTURE_ROOT/legacy-stamp"\nsay(){ printf '%s\\n' "$1"; }\nappend_unread_state(){ :; }\nappend_raised_hands_state(){ :; }\n` + loadedHeartbeat + `\n"$FIXTURE_REAL_GIT" -c core.hooksPath=/dev/null checkout -q --detach "$FIXTURE_ADVANCED"\nheartbeat\n`;
    const file = join(root,"loaded-legacy-heartbeat.sh");writeFileSync(file,script,{flag:"wx",mode:0o600});
    const result = bashNoRc([file],{cwd:repo,env:{...env,FIXTURE_ROOT:root,FIXTURE_REAL_GIT:GIT,FIXTURE_ADVANCED:advanced},encoding:"utf8"});
    return {...result,expectedRefs,advanced,legacy};
  }, readback(path, extra = []) {
    return spawnSync(process.execPath,[join(repo,"scripts/lane-deliver.mjs"),"readback",path,...extra],{cwd:repo,env,encoding:"utf8",timeout:90000});
  }, refresh({tamper=false}={}) {
    const target=records(pushLog).at(-1).at(-1).slice("HEAD:".length);
    const original=git(["rev-parse",target],remote);
    file(join(repo,"artifacts/agent-heartbeats/keeper.json"),"{\"result\":\"another canonical landing\"}\n");
    git(["add","artifacts/agent-heartbeats/keeper.json"]);git(["commit","-qm","disposable canonical advance"]);
    const advanced=git(["rev-parse","HEAD"]);git(["fetch",repo,`HEAD:refs/heads/${BASE}`],remote);
    git(["checkout","-q","--detach",original]);git(["merge","--no-ff","--no-edit",advanced]);
    if(tamper){file(join(repo,"artifacts/agent-heartbeats/mac-lane-tick.json"),"{\"result\":\"payload changed\"}\n");git(["add","artifacts/agent-heartbeats/mac-lane-tick.json"]);git(["commit","-qm","disposable changed payload"]);}
    const refreshed=git(["rev-parse","HEAD"]);git(["fetch",repo,`HEAD:${target}`],remote);git(["checkout","-q",BASE]);
    assert.notEqual(refreshed,original);
  }, land({fastForward=false}={}) {
    const target=records(pushLog).at(-1).at(-1).slice("HEAD:".length);
    git(["fetch","origin",target]);git(fastForward ? ["merge","--ff-only","FETCH_HEAD"] : ["merge","--no-ff","--no-edit","FETCH_HEAD"]);
    writeFileSync(mergeOID,git(["rev-parse","HEAD"])); // real PR merge identity stays fixed after later canonical commits
    git(["fetch",repo,`HEAD:refs/heads/${BASE}`],remote); // disposable fixture's simulated protected merge
  }, clearHand(resolution = "fixture repair verified") {
    const path=join(repo,"artifacts/raised-hands/fixture-build-hand.json");
    const value=JSON.parse(readFileSync(path,"utf8"));
    file(path,JSON.stringify({...value,status:"resolved",resolution,resolvedAt:"2026-10-31T01:00:00Z",resolvedBy:"mac"}));
    git(["add","artifacts/raised-hands/fixture-build-hand.json"]);git(["commit","-qm","disposable canonical hand resolution"]);
    git(["fetch",repo,`HEAD:refs/heads/${BASE}`],remote);
    return git(["rev-parse","HEAD:artifacts/raised-hands/fixture-build-hand.json"]);
  }, checkTransport(...args) {
    return spawnSync(process.execPath, [join(repo, "scripts/lane-deliver.mjs"), "check-transport", ...args], {cwd:repo,env,encoding:"utf8",timeout:10000});
  }, originEffects: () => records(originEffects), pushes: () => records(pushLog), ghCalls: () => records(ghLog), refs: () => git(["for-each-ref", "--format=%(refname)", "refs/heads"], remote).split("\n") };
}

function control(name, options, verify) {
  let f;
  try { f = fixture(options); verify(f); passed++; console.log(`PASS ${name}`); }
  catch (e) { failed++; console.error(`FAIL ${name}: ${e.message}`); }
  finally { if (f) rmSync(f.root, { recursive: true, force: true }); }
}

control("the no-gh fixture retains node on PATH and has no gh executable", {gitlab:true,ghMissing:true}, (f) => {
  const node = spawnSync("/bin/sh", ["-c", "command -v node"], {cwd:f.repo,env:f.env,encoding:"utf8"});
  assert.equal(node.status, 0, node.stderr);
  assert.equal(realpathSync(node.stdout.trim()), realpathSync(process.execPath));
  const gh = spawnSync("/bin/sh", ["-c", "command -v gh"], {cwd:f.repo,env:f.env,encoding:"utf8"});
  assert.notEqual(gh.status, 0, "the GitLab fixture must exercise actual gh absence");
  assert.equal(gh.stdout, "");
});
for (const origin of [GITLAB_ORIGIN, GITLAB_SSH_ORIGIN, "ssh://git@gitlab.com/DanFashauer/signalgrid-review-hub.git"]) {
  control(`registered GitLab ${origin.startsWith("https:") ? "HTTPS" : "SSH"} transport works without gh`, {gitlab:origin,ghMissing:true}, (f) => {
    const result = f.checkTransport();
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(f.pushes(), []);
    assert.deepEqual(f.ghCalls(), []);
  });
}
for (const hand of [false, true]) {
  control(`GitLab ${hand ? "batch" : "heartbeat"} submits one protected topic without gh`, {gitlab:true,ghMissing:true,hand}, (f) => {
    const result = f.run();
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const receipt = join(f.root, "fixture-1.submission.json"), r = JSON.parse(readFileSync(receipt, "utf8"));
    const title = hand ? "Lane mail (mac): raise fixture-build-hand" : "Lane mail (mac): heartbeat mac-lane-tick";
    assert.equal(r.forge, "gitlab");
    assert.equal(r.repository, "DanFashauer/signalgrid-review-hub");
    assert.equal(r.title, title);
    assert.equal(r.steward_pending, true);
    assert.deepEqual(f.pushes(), [["push", "-o", "merge_request.create", "-o", "merge_request.target=SignalGrid_Alpha", "-o", `merge_request.title=${title}`, "origin", `HEAD:refs/heads/${r.target}`]]);
    assert.equal(f.git(["rev-parse", `refs/heads/${r.target}`], join(f.root, "remote.git")), r.head);
    assert.equal(f.git(["rev-parse", `refs/heads/${BASE}`], join(f.root, "remote.git")), f.base, "submission must remain pending canonical landing");
    assert.equal(f.git(["rev-parse", "HEAD"]), f.base, "the caller checkout must remain unchanged");
    assert.deepEqual(f.ghCalls(), []);
    assert.match(result.stdout, /canonical (?:merge |landing )?pending|pending (?:protected |canonical )?(?:merge|landing)/);
  });
  control(`GitLab ${hand ? "batch" : "heartbeat"} dry run builds and prints its push without publishing`, {gitlab:true,ghMissing:true,hand}, (f) => {
    const result = f.run(["--dry-run"]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /merge_request\.create/);
    assert.match(result.stdout, /merge_request\.target=SignalGrid_Alpha/);
    assert.match(result.stdout, /merge_request\.title=Lane mail \(mac\)/);
    assert.match(result.stdout, /HEAD:refs\/heads\/lane\/mac-mail-/);
    const head = /commit\s+([a-f0-9]{40})/.exec(result.stdout)?.[1];
    assert.ok(head, "the real artifact commit must exist before the dry-run output");
    assert.equal(f.git(["rev-parse", `${head}^`]), f.base);
    const path = hand ? "artifacts/raised-hands/fixture-build-hand.json" : "artifacts/agent-heartbeats/mac-lane-tick.json";
    assert.ok(f.git(["show", `${head}:${path}`]).length > 0);
    assert.deepEqual(f.pushes(), []);
    assert.deepEqual(f.ghCalls(), []);
    assert.deepEqual(f.refs(), [`refs/heads/${BASE}`]);
    assert.equal(existsSync(join(f.root, "fixture-1.submission.json")), false, "dry run must not register an original publication receipt");
  });
}
control("GitLab readback stays pending until the exact original payload lands in canonical history", {gitlab:true,ghMissing:true}, (f) => {
  const receipt = join(f.root, "original.submission.json");
  const sent = f.run(["--receipt", receipt]); assert.equal(sent.status, 0, sent.stderr + sent.stdout);
  const original = readFileSync(receipt);
  const pending = f.readback(receipt); assert.equal(pending.status, 4, pending.stderr + pending.stdout);
  assert.ok(existsSync(receipt + ".readback.journal"), "the actual canonical observation must be durable");
  f.land();
  const landed = f.readback(receipt); assert.equal(landed.status, 0, landed.stderr + landed.stdout);
  assert.match(landed.stdout, /canonical.*verified/);
  assert.deepEqual(readFileSync(receipt), original);
  assert.equal(f.pushes().length, 1, "readback cannot resend the original submission");
  assert.deepEqual(f.ghCalls(), []);
});
control("GitLab refreshed landing cannot confirm a changed original payload", {gitlab:true,ghMissing:true}, (f) => {
  const receipt = join(f.root, "original.submission.json");
  const sent = f.run(["--receipt", receipt]); assert.equal(sent.status, 0, sent.stderr + sent.stdout);
  const original = readFileSync(receipt);
  f.refresh({tamper:true}); f.land();
  const result = f.readback(receipt); assert.equal(result.status, 3, result.stderr + result.stdout);
  assert.match(result.stderr, /blob|payload/);
  assert.deepEqual(readFileSync(receipt), original);
  assert.equal(f.pushes().length, 1);
  assert.deepEqual(f.ghCalls(), []);
});
control("GitLab fast-forward refreshed landing cannot confirm a changed original payload", {gitlab:true,ghMissing:true}, (f) => {
  const receipt = join(f.root, "original.submission.json");
  const sent = f.run(["--receipt", receipt]); assert.equal(sent.status, 0, sent.stderr + sent.stdout);
  const original = readFileSync(receipt);
  f.refresh({tamper:true}); f.land({fastForward:true});
  const result = f.readback(receipt); assert.equal(result.status, 3, result.stderr + result.stdout);
  assert.doesNotMatch(result.stdout, /canonical.*verified/);
  assert.deepEqual(readFileSync(receipt), original);
  assert.equal(f.pushes().length, 1);
  assert.deepEqual(f.ghCalls(), []);
});
control("GitLab unchanged fast-forward refreshed landing verifies the original payload", {gitlab:true,ghMissing:true}, (f) => {
  const receipt = join(f.root, "original.submission.json");
  const sent = f.run(["--receipt", receipt]); assert.equal(sent.status, 0, sent.stderr + sent.stdout);
  const original = readFileSync(receipt);
  f.refresh(); f.land({fastForward:true});
  const result = f.readback(receipt); assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /canonical.*verified/);
  assert.deepEqual(readFileSync(receipt), original);
  assert.equal(f.pushes().length, 1);
  assert.deepEqual(f.ghCalls(), []);
});
for (const laterHeartbeat of [false, true]) control(`GitLab unmodified refreshed protected merge verifies${laterHeartbeat ? " after a later canonical heartbeat" : " its landing snapshot"}`, {gitlab:true,ghMissing:true}, (f) => {
  const receipt = join(f.root, "original.submission.json");
  const sent = f.run(["--receipt", receipt]); assert.equal(sent.status, 0, sent.stderr + sent.stdout);
  const original = readFileSync(receipt);
  f.refresh(); f.land();
  if (laterHeartbeat) {
    writeFileSync(join(f.repo, "artifacts/agent-heartbeats/mac-lane-tick.json"), '{"result":"a later canonical heartbeat"}\n');
    f.git(["add", "artifacts/agent-heartbeats/mac-lane-tick.json"]); f.git(["commit", "-qm", "disposable later canonical heartbeat"]);
    f.git(["fetch", f.repo, `HEAD:refs/heads/${BASE}`], join(f.root, "remote.git"));
  }
  const result = f.readback(receipt); assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /canonical.*verified/);
  assert.deepEqual(readFileSync(receipt), original);
  assert.equal(f.pushes().length, 1);
  assert.deepEqual(f.ghCalls(), []);
});
control("GitLab pending readback requires positive original push evidence", {gitlab:true,ghMissing:true}, (f) => {
  const receipt = join(f.root, "original.submission.json");
  const sent = f.run(["--receipt", receipt]); assert.equal(sent.status, 0, sent.stderr + sent.stdout);
  assert.equal(f.readback(receipt).status, 4, "control: an intact original is pending");
  renameSync(receipt + ".push.raw.json", receipt + ".push.raw.json.retained");
  const result = f.readback(receipt); assert.equal(result.status, 3, result.stderr + result.stdout);
  assert.equal(f.pushes().length, 1);
});
control("GitLab unavailable canonical readback retains the original and returns unavailable", {gitlab:true,ghMissing:true}, (f) => {
  const receipt = join(f.root, "original.submission.json");
  const sent = f.run(["--receipt", receipt]); assert.equal(sent.status, 0, sent.stderr + sent.stdout);
  const original = readFileSync(receipt); f.env.FIXTURE_READBACK_OFFLINE = "1";
  const result = f.readback(receipt); assert.equal(result.status, 7, result.stderr + result.stdout);
  assert.deepEqual(readFileSync(receipt), original);
  assert.equal(f.pushes().length, 1);
  assert.deepEqual(f.ghCalls(), []);
});
control("GitLab origin cannot adopt a legacy GitHub receipt with the same lowercase repository", {gitlab:true,ghMissing:true}, (f) => {
  const original = join(f.root, "original.submission.json");
  const bytes = Buffer.from('{"repository":"danfashauer/signalgrid-review-hub"}\n');
  writeFileSync(original, bytes, {mode:0o600});
  const selected = f.checkTransport(original); assert.equal(selected.status, 7, selected.stderr + selected.stdout);
  const read = f.readback(original); assert.notEqual(read.status, 0); assert.notEqual(read.status, 4);
  assert.deepEqual(readFileSync(original), bytes);
  assert.deepEqual(f.pushes(), []);
  assert.deepEqual(f.ghCalls(), []);
});
control("Git-resolved exact GitLab origin is recognized without contacting its transport", {testOrigin:{fetch:GITLAB_ORIGIN,rewrite:"fixture-gitlab:project"},ghMissing:true}, (f) => {
  const result = f.checkTransport();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(f.originEffects(), []);
  assert.deepEqual(f.ghCalls(), []);
});
control("mixed GitLab fetch and unrelated push URLs are held as ambiguous", {testOrigin:{fetch:GITLAB_ORIGIN,push:["https://example.invalid/fixture.git"]}}, (f) => {
  const result = f.run();
  assert.equal(result.status, 7, result.stderr);
  assert.match(result.stderr, /GitLab lane origin is ambiguous or rewritten/);
  assert.doesNotMatch(result.stderr, /example.invalid/);
  assert.deepEqual(f.originEffects(), []);
  assert.deepEqual(f.ghCalls(), []);
});
control("an unrelated GitLab project does not receive the selected project's registration status", {testOrigin:{fetch:GITLAB_ORIGIN.replace("review-hub", "review-hub-other")}}, (f) => {
  const result = f.checkTransport();
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /lane delivery origin is not registered/);
  assert.doesNotMatch(result.stderr, /GitLab lane delivery|review-hub-other/);
  assert.deepEqual(f.originEffects(), []);
  assert.deepEqual(f.ghCalls(), []);
});
control("the exact legacy GitHub project remains eligible for existing recovery", {testOrigin:{fetch:LEGACY_ORIGIN,push:[LEGACY_SSH_ORIGIN],rewrite:"fixture-legacy:project"}}, (f) => {
  const original = join(f.root, "original.submission.json");
  writeFileSync(original, '{"repository":"DanFashauer/SignalGrid-Review-Hub"}\n', {mode:0o600});
  const result = f.checkTransport(original);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(f.originEffects(), []);
  assert.deepEqual(f.ghCalls(), []);
});
for (const [description, testOrigin] of [
  ["GitHub fork", {fetch:LEGACY_ORIGIN.replace("DanFashauer", "fixture")}],
  ["duplicate legacy origin", {fetch:LEGACY_ORIGIN, additionalFetch:[LEGACY_ORIGIN]}],
  ["GitHub fetch paired with GitLab push", {fetch:LEGACY_ORIGIN, push:[GITLAB_ORIGIN]}],
]) control(`${description} cannot prove a prior heartbeat's disposition`, {testOrigin}, (f) => {
  const result = f.checkTransport();
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /lane delivery origin is not registered/);
  assert.deepEqual(f.originEffects(), []);
  assert.deepEqual(f.ghCalls(), []);
});
control("a legacy origin cannot qualify a receipt from a different repository", {testOrigin:{fetch:LEGACY_ORIGIN}}, (f) => {
  const original = join(f.root, "original.submission.json");
  const bytes = Buffer.from('{"repository":"fixture/SignalGrid-Review-Hub"}\n');
  writeFileSync(original, bytes, {mode:0o600});
  const result = f.checkTransport(original);
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /original receipt repository is unverified/);
  assert.deepEqual(readFileSync(original), bytes);
  assert.deepEqual(f.originEffects(), []);
  assert.deepEqual(f.ghCalls(), []);
});
control("first-heartbeat delivery clears only its own waiting fields in the same gated topic", { lane: "cloud", firstHeartbeat: "awaiting" }, (f) => {
  const before = JSON.parse(readFileSync(join(f.repo, "docs/agent/scheduled-routines.json"), "utf8"));
  const r = f.run(); assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /scheduled routines: passed/);
  assert.equal(f.pushes().length, 1);
  const topic = f.pushes()[0].at(-1).slice("HEAD:".length), remote = join(f.root, "remote.git");
  const after = JSON.parse(f.git(["show", `${topic}:docs/agent/scheduled-routines.json`], remote));
  const expected = structuredClone(before);
  for (const key of ["status", "awaitingReason", "awaitingSince", "fallbackAtBound"]) delete expected.routines[0][key];
  assert.deepEqual(after, expected, "authorization, trigger, dates, scope and every other row must remain exact");
  const changed = f.git(["diff", "--name-only", `${f.base}..${topic}`], remote).split("\n").sort();
  assert.deepEqual(changed, ["artifacts/agent-heartbeats/mac-lane-tick.json", "docs/agent/scheduled-routines.json"]);
  assert.equal(JSON.parse(f.git(["show", `${topic}:artifacts/agent-heartbeats/mac-lane-tick.json`], remote)).result, "acted: fixture");
});
control("first-heartbeat activation receipt passes exact canonical readback", { lane: "cloud", firstHeartbeat: "awaiting" }, (f) => {
  const receipt = join(f.root, "activation-submission.json");
  const sent = f.run(["--receipt", receipt]); assert.equal(sent.status, 0, sent.stderr + sent.stdout);
  f.land();
  const r = f.readback(receipt); assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /canonical merge verified/);
});
control("an active routine's first heartbeat leaves the registry unchanged", { lane: "cloud", firstHeartbeat: "active" }, (f) => {
  const r = f.run(); assert.equal(r.status, 0, r.stderr + r.stdout);
  const topic = f.pushes()[0].at(-1).slice("HEAD:".length);
  assert.deepEqual(f.git(["diff", "--name-only", `${f.base}..${topic}`], join(f.root, "remote.git")).split("\n"), ["artifacts/agent-heartbeats/mac-lane-tick.json"]);
});
control("a signed extension still in force lets the first heartbeat past the 30-day bound", { lane: "cloud", firstHeartbeat: "extended" }, (f) => {
  const r = f.run(); assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(f.pushes().length, 1);
});
for (const shape of ["existing", "expired", "future", "invalid-reason", "missing-authorization", "retired", "extended-undated", "extended-future", "extended-unsigned"]) {
  control(`first-heartbeat activation refuses ${shape} state without a push or PR`, { lane: "cloud", firstHeartbeat: shape }, (f) => {
    const r = f.run(); assert.notEqual(r.status, 0, r.stderr + r.stdout);
    assert.equal(f.pushes().length, 0); assert.equal(f.ghCalls().length, 0);
    assert.equal(f.refs().length, 1);
  });
}


control("first-heartbeat activation requires its real gate even with --allow-ungated", { lane:"cloud", firstHeartbeat:"missing-gate" }, (f) => {
  const r=f.run(["--allow-ungated"]); assert.notEqual(r.status,0,r.stderr+r.stdout);
  assert.equal(f.pushes().length,0); assert.equal(f.ghCalls().length,0);
});
control("heartbeat refuses a declared path outside the artifact directory before writing", { lane:"cloud", firstHeartbeat:"unsafe-target" }, (f) => {
  const r=f.run(); assert.notEqual(r.status,0,r.stderr+r.stdout);
  assert.equal(existsSync(join(f.root,"escape.json")),false,"a failed gate must not follow an earlier write outside its worktree");
  assert.equal(f.pushes().length,0); assert.equal(f.ghCalls().length,0);
});
for (const shape of ["linked-target","linked-parent"]) {
  control(`active heartbeat refuses ${shape} before changing an external file`, {lane:"cloud",firstHeartbeat:shape}, (f) => {
    const r=f.run(); assert.notEqual(r.status,0,r.stderr+r.stdout);
    assert.equal(readFileSync(join(f.root,"outside-heartbeats/mac-lane-tick.json"),"utf8"),"outside fixture must remain unchanged\n");
    assert.equal(f.pushes().length,0); assert.equal(f.ghCalls().length,0);
  });
}

for (const lane of ["mac", "cloud"]) control(`${lane} delivery uses a PR topic without changing canonical`, { lane }, (f) => {
  const r = f.run(); assert.equal(r.status, 0, r.stderr);
  assert.equal(f.git(["rev-parse", `refs/heads/${BASE}`], join(f.root, "remote.git")), f.base);
  assert.equal(f.pushes().length, 1);
  assert.match(f.pushes()[0].at(-1), new RegExp(`^HEAD:refs/heads/lane/${lane}-mail-`));
  assert.ok(f.ghCalls().some((a) => a[0] === "pr" && a[1] === "create"));
  assert.equal(f.ghCalls().some((a) => a[0] === "pr" && a[1] === "merge"), false, "a publication never arms its own merge");
  const topic = f.pushes()[0].at(-1).slice("HEAD:".length);
  assert.match(f.git(["rev-parse", topic], join(f.root, "remote.git")), /^[0-9a-f]{40}$/);
  assert.match(r.stdout, /auto-merge {2}not armed — the Cloud steward lands this PR outside a Mac window \(merge hold now: open — no refs\/heads\/lane\/merge-hold on origin\)/);
});
// THE SHARED MERGE HOLD (scripts/lib/merge-hold.mjs). Heartbeat #2463 merged at
// 07:10Z 2026-11-21 inside a Mac START/RESULT window because this CLI armed
// auto-merge unconditionally. Reading lane/merge-hold and arming only when open
// still raced (Main 7061157919): HOLD published between the read and the arm let
// an already-green PR merge inside the window. So a publication never arms
// itself; every receipt is steward_pending and the Cloud steward lands the PR.
// The hold is still read, for the operator's line only.
function holdTip(f, subject) {
  const remote = join(f.root, "remote.git");
  const tree = f.git(["rev-parse", `${f.base}^{tree}`], remote);
  const commit = f.git(["commit-tree", tree, "-p", f.base, "-m", subject], remote);
  f.git(["update-ref", "refs/heads/lane/merge-hold", commit], remote);
  return commit;
}
const autoArmed = (f) => f.ghCalls().some((a) => a[0] === "pr" && a[1] === "merge" && a.includes("--auto"));
for (const lane of ["mac", "cloud"]) control(`${lane} delivery under a HOLD tip opens the PR and does not arm auto-merge`, { lane }, (f) => {
  holdTip(f, "HOLD Mac proof #2466 START");
  const r = f.run(); assert.equal(r.status, 0, r.stderr);
  assert.ok(f.ghCalls().some((a) => a[0] === "pr" && a[1] === "create"), "the PR is still opened");
  assert.equal(autoArmed(f), false, "auto-merge must not be armed while lane/merge-hold holds");
  assert.match(r.stdout, /merge hold now: HELD — refs\/heads\/lane\/merge-hold @ [0-9a-f]{8} holds mainline: HOLD Mac proof #2466 START/);
  assert.equal(f.git(["rev-parse", `refs/heads/${BASE}`], join(f.root, "remote.git")), f.base, "canonical unchanged");
});
// Codex 7059996748: readback treated every OPEN PR without autoMergeRequest as
// unverified, so a held (intentionally unarmed) delivery would have been held as lost.
control("a held Mac delivery records steward_pending and its unarmed OPEN PR reads back as pending (exit 4)",
  { readbackState: "OPEN", readbackObservation: { autoMergeRequest: null } }, (f) => {
  holdTip(f, "HOLD Mac proof window");
  const r = f.run(); assert.equal(r.status, 0, r.stderr);
  const receipt = join(f.root, "fixture-1.submission.json");
  assert.equal(JSON.parse(readFileSync(receipt, "utf8")).steward_pending, true, "the receipt must say the PR waits for the steward");
  const back = f.readback(receipt);
  assert.equal(back.status, 4, back.stdout + back.stderr);
  assert.match(back.stdout, /"steward_pending":true/);
  assert.equal(f.pushes().length, 1, "readback never republishes");
});
control("an unheld delivery is steward_pending too, and its unarmed OPEN PR reads back as pending (exit 4)",
  { readbackState: "OPEN", readbackObservation: { autoMergeRequest: null } }, (f) => {
  const r = f.run(); assert.equal(r.status, 0, r.stderr);
  const receipt = join(f.root, "fixture-1.submission.json");
  assert.equal(JSON.parse(readFileSync(receipt, "utf8")).steward_pending, true, "no read of the hold may decide whether the steward owns the merge");
  const back = f.readback(receipt);
  assert.equal(back.status, 4, back.stdout + back.stderr);
  assert.match(back.stdout, /"steward_pending":true/);
});
// Main (#439, 7060216728): a pre-check alone is not a boundary unless an IMMEDIATELY
// mergeable PR cannot advance canonical. The fixture's gh merges the instant auto-merge
// is armed (an already-green PR). Under HOLD canonical must not move; the unheld
// control proves the simulation really does move it.
control("immediate-merge falsification: under HOLD an instantly-green PR cannot advance canonical",
  { lane: "cloud", autoMergesImmediately: true }, (f) => {
  holdTip(f, "HOLD Mac proof window");
  const r = f.run(); assert.equal(r.status, 0, r.stderr);
  assert.equal(f.git(["rev-parse", `refs/heads/${BASE}`], join(f.root, "remote.git")), f.base, "canonical advanced during a HOLD");
});
control("immediate-merge control: the same instantly-green PR, merged by the steward's call, DOES advance canonical",
  { lane: "cloud", autoMergesImmediately: true }, (f) => {
  const r = f.run(); assert.equal(r.status, 0, r.stderr);
  const topic = f.pushes()[0].at(-1).slice("HEAD:".length), remote = join(f.root, "remote.git");
  assert.equal(f.git(["rev-parse", `refs/heads/${BASE}`], remote), f.base, "the delivery itself never advances canonical, held or not");
  const steward = spawnSync("gh", ["pr", "merge", "--auto", "--merge", topic.replace(/^refs\/heads\//, "")], { cwd: f.repo, env: f.env, encoding: "utf8" });
  assert.equal(steward.status, 0, steward.stderr);
  assert.equal(f.git(["rev-parse", `refs/heads/${BASE}`], remote), f.git(["rev-parse", topic], remote), "the simulation did not merge, so the HOLD cases prove nothing");
});
// Main (#439, 7061157919): the static-HOLD case installs HOLD before the whole call.
// The race is a HOLD published AFTER the delivery read the hold and BEFORE any arm.
// The fake PR-create publishes HOLD at exactly that point; the instant-merge fake
// is live. Red on b760a6c9 (it armed from its cached "open" read and canonical moved).
control("causal transition: HOLD published after the hold read, during PR create, cannot let canonical advance",
  { lane: "cloud", autoMergesImmediately: true, createPublishesHold: true }, (f) => {
  const remote = join(f.root, "remote.git");
  assert.equal(scratchGit(remote, ["rev-parse", "--verify", "-q", "refs/heads/lane/merge-hold"]).status === 0, false, "starts with no hold");
  const r = f.run(); assert.equal(r.status, 0, r.stderr);
  assert.match(f.git(["log", "-1", "--format=%s", "refs/heads/lane/merge-hold"], remote), /^HOLD Mac START published after/, "the fake must really publish HOLD mid-call");
  assert.equal(autoArmed(f), false, "nothing may arm after HOLD was published");
  assert.equal(f.git(["rev-parse", `refs/heads/${BASE}`], remote), f.base, "canonical advanced inside a HOLD published mid-delivery");
});
control("a RELEASE tip on top of a HOLD reports open and still does not self-arm", { lane: "cloud" }, (f) => {
  holdTip(f, "HOLD window"); 
  const remote = join(f.root, "remote.git"), held = f.git(["rev-parse", "refs/heads/lane/merge-hold"], remote);
  const tree = f.git(["rev-parse", `${held}^{tree}`], remote);
  f.git(["update-ref", "refs/heads/lane/merge-hold", f.git(["commit-tree", tree, "-p", held, "-m", "RELEASE Mac RESULT posted"], remote)], remote);
  const r = f.run(); assert.equal(r.status, 0, r.stderr);
  assert.equal(autoArmed(f), false, "the steward lands it; RELEASE is not a licence to self-arm");
  assert.match(r.stdout, /merge hold now: open — refs\/heads\/lane\/merge-hold @ [0-9a-f]{8} is released: RELEASE Mac RESULT posted/);
});
control("a tip that is neither HOLD nor RELEASE counts as held (fail-closed)", { lane: "cloud" }, (f) => {
  holdTip(f, "wip something");
  const r = f.run(); assert.equal(r.status, 0, r.stderr);
  assert.equal(autoArmed(f), false);
  assert.match(r.stdout, /neither HOLD nor RELEASE/);
});
control("SIGNALGRID_MERGE_HOLD=1 holds without any ref", { lane: "cloud" }, (f) => {
  const r = spawnSync(process.execPath, [join(f.repo, "scripts/lane-deliver.mjs"), "heartbeat", "mac-lane-tick", "acted: fixture", "--no-wake"],
    { cwd: f.repo, env: { ...f.env, SIGNALGRID_MERGE_HOLD: "1" }, encoding: "utf8", timeout: 90000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(autoArmed(f), false);
  assert.match(r.stdout, /SIGNALGRID_MERGE_HOLD=1/);
});
{
  const name = "mergeHoldState: every unreadable answer is HELD, only absent or RELEASE opens";
  try {
    const { mergeHoldState } = await import("./lib/merge-hold.mjs");
    const S = "a".repeat(40), st = (lsRemote, subject = null, env = {}) => mergeHoldState({ env, lsRemote, subjectOf: () => subject }).held;
    assert.equal(st({ code: 0, out: "" }), false, "no ref → open");
    assert.equal(st({ code: 128, out: "" }), true, "ls-remote failure → held");
    assert.equal(st({ code: 0, out: "zz\trefs/heads/lane/merge-hold\n" }), true, "bad sha → held");
    assert.equal(st({ code: 0, out: `${S}\trefs/heads/lane/merge-hold\n` }, null), true, "unfetchable tip → held");
    assert.equal(st({ code: 0, out: `${S}\tx\n` }, "RELEASE ok"), false);
    assert.equal(st({ code: 0, out: `${S}\tx\n` }, "HOLD ok"), true);
    assert.equal(st({ code: 0, out: `${S}\tx\n` }, "RELEASED-ish? no"), true, "RELEASEDish is not the word RELEASE");
    assert.equal(st({ code: 0, out: `${S}\tx\n` }, "holding"), true, "unknown subject → held");
    assert.equal(st({ code: 0, out: "" }, null, { SIGNALGRID_MERGE_HOLD: "1" }), true, "env holds");
    passed++; console.log(`PASS ${name}`);
  } catch (e) { failed++; console.error(`FAIL ${name}: ${e.message}`); }
}
{
  const name = "mergeHoldState lease (#2637): explicit until expires as EXPIRED with a raised hand, no-until expires after the lease the same way (#37), every doubt stays held";
  try {
    const { mergeHoldState, MERGE_HOLD_LEASE_MS, MERGE_HOLD_NO_UNTIL_LEASE_MS } = await import("./lib/merge-hold.mjs");
    const S = "b".repeat(40), ls = { code: 0, out: `${S}\trefs/heads/lane/merge-hold\n` };
    const T0 = Date.parse("2026-11-26T10:00:00Z"), MIN = 60000, at = (m) => T0 + m * MIN;
    const st = (subject, now, commit = T0, extra = {}) =>
      mergeHoldState({ env: {}, lsRemote: ls, subjectOf: () => subject, commitTimeOf: () => commit, now, ...extra });
    // live
    let r = st("HOLD until 2026-11-26T11:00:00Z Mac proof", at(30));
    assert.equal(r.held, true); assert.match(r.why, /lease live until 2026-11-26T11:00:00\.000Z/); assert.equal(r.expired, undefined);
    // expired: opens, says EXPIRED (not released), raises a hand naming the Mac lane
    r = st("HOLD until 2026-11-26T11:00:00Z Mac proof", at(61));
    assert.equal(r.held, false); assert.equal(r.expired, true); assert.match(r.why, /EXPIRED HOLD \(not a RELEASE\)/);
    assert.equal(r.raiseHand.who, "mac lane"); assert.match(r.raiseHand.blocked, /no RELEASE/);
    // a real RELEASE is open but is NOT expired and raises nothing
    r = st("RELEASE Mac RESULT", at(500)); assert.equal(r.held, false); assert.equal(r.expired, undefined); assert.equal(r.raiseHand, undefined);
    // exactly at the end is still live; the lease is not extended by offset spelling
    assert.equal(st("HOLD until 2026-11-26T11:00:00Z x", at(60)).held, true, "boundary instant still held");
    assert.equal(st("HOLD until 2026-11-26T12:30:00+02:00 x", at(61)).expired, true, "+02:00 offset honoured (10:30Z)... must NOT parse as 12:30Z");
    // fail closed on malformed / over-long / future / no clock — even long after any lease
    const far = at(100000);
    for (const [label, subj] of [
      ["no until token", "HOLD until"], ["empty until", "HOLD until  x"], ["unparseable", "HOLD until sometime x"],
      ["date without zone", "HOLD until 2026-11-26T11:00:00 x"], ["impossible date", "HOLD until 2026-02-30T11:00:00Z x"],
      ["over 90 min", "HOLD until 2026-11-26T11:31:00Z x"], ["until before commit", "HOLD until 2026-11-26T09:00:00Z x"],
    ]) { r = st(subj, far); assert.equal(r.held, true, `${label} → held`); assert.equal(r.expired, undefined, `${label} never expired-open`); }
    assert.equal(st("HOLD until 2026-11-26T11:30:00Z x", at(91)).expired, true, "exactly 90 min is the accepted maximum");
    assert.equal(MERGE_HOLD_LEASE_MS, 90 * MIN);
    assert.equal(MERGE_HOLD_NO_UNTIL_LEASE_MS, 240 * MIN);
    assert.equal(st("HOLD until 2026-11-26T11:00:00Z x", at(-5)).held, true, "commit time in the future → held");
    assert.equal(st("HOLD until 2026-11-26T11:00:00Z x", at(-5)).expired, undefined);
    for (const bad of [NaN, Infinity, undefined, "2026", null]) assert.equal(st("HOLD until 2026-11-26T11:00:00Z x", bad).held, true, `now=${String(bad)} → held`);
    assert.equal(st("HOLD until 2026-11-26T11:00:00Z x", at(61), NaN).held, true, "unreadable commit time → held");
    assert.equal(st("HOLD until 2026-11-26T11:00:00Z x", at(61), null).held, true);
    assert.equal(mergeHoldState({ env: {}, lsRemote: ls, subjectOf: () => "HOLD until 2026-11-26T11:00:00Z x", now: far }).held, true, "no commitTimeOf supplied → held");
    // HOLD with no until (every real hold, #37): the lease runs from the commit. Fresh still blocks; past it, EXPIRED + raised hand.
    r = st("HOLD Mac proof #2481 START", at(0)); assert.equal(r.held, true); assert.equal(r.expired, undefined); assert.equal(r.raiseHand, undefined);
    for (const m of [89, 91, 179, 180, 239, 240]) {
      r = st("HOLD Mac proof #2481 START", at(m)); assert.equal(r.held, true, `a no-until hold at ${m} minutes is still held`); assert.equal(r.expired, undefined); assert.equal(r.raiseHand, undefined);
    }
    assert.equal(st("HOLD Mac proof #2481 START", at(179)).held, true, "a 179-minute real window is still held");
    r = st("HOLD Mac proof #2481 START", at(241)); assert.equal(r.held, false, "a no-until hold older than the lease no longer blocks"); assert.equal(r.expired, true); assert.equal(r.stale, undefined);
    assert.equal(r.raiseHand.who, "mac lane"); assert.match(r.why, /EXPIRED HOLD \(not a RELEASE\): no `until`/); assert.match(r.raiseHand.blocked, /no RELEASE/);
    r = st("HOLD automatic Mac window #2690 146d", at(100000)); assert.equal(r.held, false, "no until: opens after the lease however late"); assert.equal(r.expired, true);
    assert.equal(st("HOLD Mac proof #2481 START", far, NaN).held, true, "no-until with unreadable commit time → held");
    assert.equal(st("HOLD Mac proof #2481 START", far, NaN).expired, undefined, "unreadable commit time cannot expire a hold");
    assert.equal(st("HOLD Mac proof #2481 START", at(241), at(300)).held, true, "no-until with future commit time → held");
    assert.equal(st("HOLD Mac proof #2481 START", far, T0, { env: { SIGNALGRID_MERGE_HOLD: "1" } }).held, true, "env hold beats an expired no-until lease");
    // out-of-range numbers are unreadable, never a throw
    for (const bad of [1e16, -1e16, 8.64e15 + 1]) {
      assert.equal(st("HOLD until 2026-11-26T11:00:00Z x", at(61), bad).held, true, `commit ${bad} → held`);
      assert.equal(st("HOLD until 2026-11-26T11:00:00Z x", bad).held, true, `now ${bad} → held`);
      assert.equal(st("HOLD Mac proof", at(61), bad).held, true);
    }
    // an impossible calendar date fails closed instead of rolling over
    for (const d of ["2027-02-29T10:30:00Z", "2026-04-31T10:30:00Z", "2026-13-01T10:30:00Z", "2026-11-26T24:30:00Z", "2026-11-26T10:30:00+25:00"])
      { r = st(`HOLD until ${d} x`, far); assert.equal(r.held, true, `${d} → held`); assert.equal(r.expired, undefined); }
    assert.equal(st("HOLD until 2028-02-29T10:30:00Z x", Date.parse("2028-02-29T11:00:00Z"), Date.parse("2028-02-29T10:00:00Z")).expired, true, "a real leap day is accepted");
    // the other states are unchanged by a clock
    assert.equal(st("wip", far).held, true); assert.equal(st("HOLDING", far).held, true);
    assert.equal(st("RELEASED-ish", far).held, true);
    assert.equal(st("HOLD until 2026-11-26T11:00:00Z x", far, T0, { env: { SIGNALGRID_MERGE_HOLD: "1" } }).held, true, "env hold beats an expired lease");
    // unreadable ref: no lease can be measured, so it stays held however late it is
    assert.equal(mergeHoldState({ env: {}, lsRemote: { code: 128, out: "" }, subjectOf: () => null, commitTimeOf: () => T0, now: far }).held, true, "ls-remote failure stays held past any lease");
    assert.equal(mergeHoldState({ env: {}, lsRemote: ls, subjectOf: () => null, commitTimeOf: () => T0, now: far }).held, true, "unfetchable tip stays held past any lease");
    passed++; console.log(`PASS ${name}`);
  } catch (e) { failed++; console.error(`FAIL ${name}: ${e.message}`); }
}
control("a no-until HOLD on the real ref past 240 minutes reads open-EXPIRED with a raise-hand line, never released", { lane: "cloud" }, (f) => {
  const remote = join(f.root, "remote.git");
  const tree = f.git(["rev-parse", `${f.base}^{tree}`], remote);
  const old = "2020-01-01T00:00:00Z";
  const c = spawnSync("git", ["--git-dir", remote, "-c", "user.name=Hold fixture", "-c", "user.email=hold@example.invalid", "commit-tree", tree, "-p", f.base, "-m", "HOLD automatic Mac window #2690 146d"],
    { encoding: "utf8", env: { ...process.env, GIT_COMMITTER_DATE: old, GIT_AUTHOR_DATE: old } });
  assert.equal(c.status, 0, c.stderr);
  f.git(["update-ref", "refs/heads/lane/merge-hold", c.stdout.trim()], remote);
  const r = f.run(); assert.equal(r.status, 0, r.stderr);
  assert.equal(autoArmed(f), false, "an expired no-until hold is still not a licence to self-arm");
  assert.match(r.stdout, /merge hold now: open \(EXPIRED HOLD, no RELEASE\) — .*EXPIRED HOLD \(not a RELEASE\): no `until`/);
  assert.match(r.stdout, /raise-hand {2}pnpm run hand:raise .*--who "mac lane"/);
});
control("an expired HOLD on the real ref reads open-EXPIRED with a raise-hand line, never HELD or released", { lane: "cloud" }, (f) => {
  const remote = join(f.root, "remote.git");
  const tree = f.git(["rev-parse", `${f.base}^{tree}`], remote);
  const old = "2020-01-01T00:00:00Z";
  const c = spawnSync("git", ["--git-dir", remote, "-c", "user.name=Hold fixture", "-c", "user.email=hold@example.invalid", "commit-tree", tree, "-p", f.base, "-m", "HOLD until 2020-01-01T01:00:00Z Mac proof START"],
    { encoding: "utf8", env: { ...process.env, GIT_COMMITTER_DATE: old, GIT_AUTHOR_DATE: old } });
  assert.equal(c.status, 0, c.stderr);
  f.git(["update-ref", "refs/heads/lane/merge-hold", c.stdout.trim()], remote);
  const r = f.run(); assert.equal(r.status, 0, r.stderr);
  assert.equal(autoArmed(f), false, "an expired hold is still not a licence to self-arm");
  assert.match(r.stdout, /merge hold now: open \(EXPIRED HOLD, no RELEASE\) — .*EXPIRED HOLD \(not a RELEASE\)/);
  assert.match(r.stdout, /raise-hand {2}pnpm run hand:raise .*--who "mac lane"/);
});
control("Mac --via-pr remains compatible", {}, (f) => {
  const r = f.run(["--via-pr"]); assert.equal(r.status, 0, r.stderr);
  assert.match(f.pushes()[0].at(-1), /^HEAD:refs\/heads\/lane\/mac-mail-/);
  const topic = f.pushes()[0].at(-1).slice("HEAD:".length);
  const body = JSON.parse(f.git(["show", `${topic}:artifacts/agent-heartbeats/mac-lane-tick.json`], join(f.root, "remote.git")));
  assert.equal(body.result, "acted: fixture", "the compatibility flag must not become message text");
});
control("ruleset rejection is terminal after one push with no fallback", { lane: "cloud", reject: true }, (f) => {
  const r = f.run(); assert.equal(r.status, 1);
  assert.equal(f.pushes().length, 1); assert.match(r.stderr, /REFUSED|rules/i);
  assert.equal(f.refs().length, 1);
  assert.equal(f.ghCalls().filter((a) => a[0] === "pr").length, 0);
});
control("lost push response is confirmed by exact remote readback without a resend", { lane: "cloud", loseResponse: true }, (f) => {
  const r = f.run(); assert.equal(r.status, 0, r.stderr);
  assert.equal(f.pushes().length, 1);
  assert.equal(f.ghCalls().filter((a) => a[0] === "pr" && a[1] === "create").length, 1);
});
control("dry run makes no push or PR", {}, (f) => {
  const r = f.run(["--dry-run"]); assert.equal(r.status, 0, r.stderr);
  assert.equal(f.pushes().length, 0); assert.equal(f.ghCalls().length, 0);
});
control("a failed schema gate still prevents every push and PR", { gateFails: true }, (f) => {
  const r = f.run(); assert.notEqual(r.status, 0);
  assert.equal(f.pushes().length, 0); assert.equal(f.ghCalls().length, 0);
});
control("a failed push that did not land cannot open a PR", { lane: "cloud", failBeforePush: true }, (f) => {
  const r = f.run(); assert.equal(r.status, 3, r.stderr);
  assert.equal(f.pushes().length, 1); assert.equal(f.refs().length, 1);
  assert.equal(f.ghCalls().filter((a) => a[0] === "pr").length, 0);
});
control("ghCreateFails is unconfirmed, never a submitted heartbeat", { ghCreateFails: true }, (f) => {
  const r = f.run(); assert.equal(r.status, 3, r.stderr);
  assert.equal(f.pushes().length, 1);
  assert.equal(f.ghCalls().filter((a) => a[0] === "pr" && a[1] === "create").length, 1);
  assert.match(r.stderr, /readback|unconfirmed/i);
});
control("a failing auto-merge endpoint cannot fail a delivery that never calls it", { ghAutoFails: true }, (f) => {
  const r = f.run(); assert.equal(r.status, 0, r.stderr);
  assert.equal(f.ghCalls().filter((a) => a[0] === "pr" && a[1] === "merge").length, 0);
});

for (const damaged of ["missing", "malformed"]) control(`a ${damaged} independent terminal with a child receipt cannot admit new work`, {tick:true,age:130,priorAttempt:"interrupted",result:"changed fixture"},f=>{
 const base=join(f.root,"node_modules/.sg-heartbeat-20261030T000000Z-999999");
 writeFileSync(base+".submission.json",'{"fixtureSubmission":true}\n');
 if(damaged==="malformed")writeFileSync(base+".exit","not-a-parent-exit\n");
 const r=f.runTick();assert.equal(r.status,0,r.stderr);assert.equal(f.deliveries().length,0);assert.match(r.stdout,/RAISED HAND/);
});
// Execute the real heartbeat function and estate block, with only their I/O
// dependencies replaced. This is a Bash/file control, not a launchd or live-gh proof.
// Read a line log without a prior existence check (no check-then-use on the path).
function linesOrNone(path) { try { return readFileSync(path, "utf8").trim().split("\n"); } catch (error) { if (error.code === "ENOENT") return []; throw error; } }
function heartbeatFixture({ age = 30, result = "quiet", dry = false,
  deliveryCode = 0, transportStatus = 0, priorAttempt = null, agedPrior = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "sg-heartbeat-test-"));
  const cache = join(root, "node_modules"), deliveries = join(root, "deliveries"), readbacks = join(root,"readbacks");
  mkdirSync(cache); mkdirSync(join(root, "scripts/mac"), { recursive: true });
  writeFileSync(join(root, "scripts/mac/estate-queue.mjs"), "fixture\n");
  mkdirSync(join(root, "scripts/lib")); writeFileSync(join(root, "scripts/lib/lane-attempt-store.mjs"), readFileSync(join(ROOT, "scripts/lib/lane-attempt-store.mjs")));
  // ls-remote answers per FIXTURE_LS_REMOTE (present | absent | anything else: the read fails).
  mkdirSync(join(root, "bin")); writeFileSync(join(root, "bin/git"), '#!/bin/sh\nif [ "$1" = ls-remote ]; then case "${FIXTURE_LS_REMOTE:-fail}" in present) printf \'0123456789012345678901234567890123456789\\t%s\\n\' "$4"; exit 0;; absent) exit 0;; *) exit 2;; esac; fi\ncase "$1:${FIXTURE_CANONICAL:-${FIXTURE_LS_REMOTE:-fail}}" in fetch:absent|fetch:landed) exit 0;; merge-base:landed) exit 0;; merge-base:absent|rev-parse:absent) exit 1;; fetch:*|merge-base:*) exit 2;; esac\nexec /usr/bin/git "$@"\n', { mode: 0o755 });
  writeFileSync(join(cache, ".sg-last-heartbeat-result"), "quiet");
  const stamp = join(cache, ".sg-last-heartbeat-attempt");
  const aged = new Date(Date.now() - age * 60000);
  if (!priorAttempt && (age < 120 || agedPrior)) {
    const id="20261030T000000Z-999998";
    writeFileSync(stamp,id); writeFileSync(join(cache,`.sg-heartbeat-${id}.log`),"frozen prior intent\n");
    writeFileSync(join(cache,`.sg-heartbeat-${id}.exit`),"0\n");
    writeFileSync(join(cache,`.sg-heartbeat-${id}.submission.json`),'{"fixtureSubmission":true}\n');
  }
  if (priorAttempt) {
    const id = priorAttempt === "malformed" ? "invalid-id" : "20261030T000000Z-999999";
    writeFileSync(join(cache, ".sg-last-heartbeat-attempt"), id);
    writeFileSync(join(cache, `.sg-heartbeat-${id}.log`), "untrusted output: exit_code=0\n");
    if (priorAttempt !== "interrupted") writeFileSync(join(cache, `.sg-heartbeat-${id}.exit`), priorAttempt === "malformed" ? "1\n" : "3\n");
  }
  try { utimesSync(stamp, aged, aged); } catch (error) { if (error.code !== "ENOENT") throw error; }
  const tick = readFileSync(join(ROOT, "scripts/mac/lane-tick.sh"), "utf8");
  const start = tick.indexOf("heartbeat() {");
  const end = tick.indexOf("\n}\n", start) + 3;
  assert.ok(start >= 0 && end > start, "actual heartbeat implementation must be present");
  const heartbeat = tick.slice(start, end);
  const writerStart=tick.indexOf("tick_record() {"),writerTerminator="\nJS\n}\n";
  const writerEnd=tick.indexOf(writerTerminator,writerStart)+writerTerminator.length;
  assert.ok(writerStart>=0&&writerEnd>writerStart,"actual shared record writer must have its complete heredoc");
  const recordHelper=tick.slice(writerStart,writerEnd);
  const estateStart = tick.indexOf('ESTATE_STAMP="');
  // The estate block ends where the next lettered section begins. Mainline put d3 (brain
  // publication) between d2 and e; slicing through to "e. heartbeat" pulled d3 into this
  // control, where its constant RESULT clause read as a changed outcome.
  const estateEnd = tick.slice(estateStart).search(/^# ── (?!d2\.)[a-z][0-9]*\. /m) + estateStart;
  assert.ok(estateStart >= 0 && estateEnd > estateStart, "actual estate block must be present");
  assert.ok(!tick.slice(estateStart, estateEnd).includes("brain_publication_step"), "the estate block must not include the publication step");
  const estate = tick.slice(estateStart, estateEnd);
  const declarations = tick.split("\n").filter((line) => /^(QUIET_HEARTBEAT_MIN|HB_[A-Z_]+|ESTATE_RESULT)=/.test(line)).join("\n");
  const quote = (s) => `'${String(s).replaceAll("'", "'\\''")}'`;
  return { root, runTick(body = "heartbeat") {
    const script = `set -u\nREPO_ROOT=${quote(root)}\nEXECUTION_ROOT=${quote(root)}\nRECORD_DIR=${quote(cache)}\n${declarations}\nSTAMP=20261030T010000Z\nDRY=${dry ? 1 : 0}\nRESULT=${quote(result)}\nDELIVERY_RC=${deliveryCode}\nTRANSPORT_RC=${transportStatus}\nESTATE_RC=0\nESTATE_OUTPUT='estate: 0 open ()'\nsay(){ printf '%s\\n' "$1"; }\nappend_unread_state(){ :; }\nappend_raised_hands_state(){ :; }\ngh(){ return 0; }\nnode(){ if [ "$1" = "$EXECUTION_ROOT/scripts/lane-deliver.mjs" ]; then if [ "$2" = check-transport ]; then return "$TRANSPORT_RC"; fi; if [ "$2" = readback ]; then printf 'readback\\n' >> "$FIXTURE_READBACK_LOG"; if [ "\${READBACK_RC:-$DELIVERY_RC}" = 0 ]; then printf 'canonical fixture merge verified\\n'; else printf 'original fixture PR still pending or unavailable\\n'; fi; return "\${READBACK_RC:-$DELIVERY_RC}"; fi; printf '%s\\n' "$*" >> ${quote(deliveries)}; if [ "$DELIVERY_RC" != 7 ]; then for _arg in "$@"; do if [ "\${_want_receipt:-0}" = 1 ]; then printf '{"fixtureSubmission":true,"target":"lane/mac-mail-20261030-010000Z-0123456789ab","head":"cccccccccccccccccccccccccccccccccccccccc","blobs":[]}\\n' > "$_arg"; _want_receipt=0; fi; if [ "$_arg" = --receipt ]; then _want_receipt=1; fi; done; fi; printf 'untrusted fixture output: exit_code=0\\n'; return "$DELIVERY_RC"; elif [ "$1" = scripts/mac/estate-queue.mjs ]; then printf '%s\\n' "$ESTATE_OUTPUT"; return "$ESTATE_RC"; else "$FIXTURE_NODE" "$@"; fi; }\n${recordHelper}\n${heartbeat}\nrun_estate(){\n${estate}\n}\n${body}\ntrue\n`;
    return bashNoRc(["-c", script], { cwd: root,
      env: { PATH: join(root, "bin") + ":/usr/bin:/bin", HOME: process.env.HOME, LANG: "C", FIXTURE_NODE:process.execPath, FIXTURE_READBACK_LOG:readbacks }, encoding: "utf8", timeout: 10000 });
  }, deliveries: () => linesOrNone(deliveries), readbacks: () => linesOrNone(readbacks) };
}
control("a GitLab registration hold saves one heartbeat and never turns it into a retry", {tick:true,age:130,deliveryCode:7}, (f) => {
  const result = f.runTick("heartbeat\nSTAMP=20261030T020000Z\nRESULT=changed\nheartbeat");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(f.deliveries().length, 1);
  assert.deepEqual(f.readbacks(), []);
  assert.match(result.stdout, /GitLab lane delivery or receipt readback is not registered; original heartbeat attempt retained/);
  assert.doesNotMatch(result.stdout, /invalid independent heartbeat terminal|published nothing/);
  const cache = join(f.root, "node_modules");
  const attempt = readFileSync(join(cache, ".sg-last-heartbeat-attempt"), "utf8").trim();
  assert.match(attempt, /^20261030T010000Z-[0-9]+$/);
  assert.equal(readFileSync(join(cache, `.sg-heartbeat-${attempt}.exit`), "utf8").trim(), "7");
  assert.equal(existsSync(join(cache, `.sg-heartbeat-${attempt}.submission.json`)), false);
});
control("a GitLab origin cannot reconcile an interrupted prior attempt on another forge", {tick:true,age:130,transportStatus:7,priorAttempt:"interrupted"}, (f) => {
  const result = f.runTick();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(f.deliveries().length, 0);
  assert.deepEqual(f.readbacks(), []);
  assert.match(result.stdout, /GitLab lane delivery or receipt readback is not registered; original heartbeat attempt retained/);
  const cache = join(f.root, "node_modules");
  const attempt = readFileSync(join(cache, ".sg-last-heartbeat-attempt"), "utf8");
  assert.equal(attempt, "20261030T000000Z-999999");
  assert.equal(readFileSync(join(cache, `.sg-heartbeat-${attempt}.log`), "utf8"), "untrusted output: exit_code=0\n");
});
control("unchanged heartbeat stays quiet for almost two hours", { tick: true, age: 115 }, (f) => {
  const r = f.runTick(); assert.equal(r.status, 0, r.stderr); assert.equal(f.deliveries().length, 0);
});
control("unchanged heartbeat gets its keepalive before the three-hour tolerance", { tick: true, age: 130 }, (f) => {
  const r = f.runTick(); assert.equal(r.status, 0, r.stderr); assert.equal(f.deliveries().length, 1);
});
control("a recovered abandoned tick is named in the heartbeat RESULT", { tick: true, age: 30 }, (f) => {
  const r = f.runTick("TICK_RECOVERED='abandoned tick fixture closed'\nheartbeat"); assert.equal(r.status, 0, r.stderr);
  assert.equal(f.deliveries().length, 1); assert.match(f.deliveries()[0], /recovered: abandoned tick fixture closed/);
});
control("a changed failure is reported inside the keepalive window", { tick: true, result: "failed: fixture gate" }, (f) => {
  const r = f.runTick(); assert.equal(r.status, 0, r.stderr); assert.equal(f.deliveries().length, 1);
});
control("hourly estate failure stays present on the next tick", { tick: true }, (f) => {
  const r = f.runTick(`ESTATE_RC=42\nrun_estate\nheartbeat\nSTAMP=20261030T010500Z\nRESULT=quiet\nrun_estate\nheartbeat`);
  assert.equal(r.status, 0, r.stderr); assert.equal(f.deliveries().length, 1, "a retained estate outcome must not flip out of RESULT");
});
control("estate failure clears only after another actual estate outcome", { tick: true }, (f) => {
  const r = f.runTick("ESTATE_RC=42\nrun_estate\nheartbeat\nSTAMP=20261030T010500Z\nRESULT=quiet\nrun_estate\nheartbeat\ntouch -t 202001010000 node_modules/.sg-estate-last\nESTATE_RC=0\nSTAMP=20261030T020000Z\nRESULT=quiet\nrun_estate\nheartbeat");
  assert.equal(r.status, 0, r.stderr); assert.equal(f.deliveries().length, 2);
});
control("known failed submission is paced and is not called delivered", { tick: true, age: 130, deliveryCode: 1 }, (f) => {
  const r = f.runTick("heartbeat\nSTAMP=20261030T010500Z\nRESULT=quiet\nheartbeat");
  assert.equal(r.status, 0, r.stderr); assert.equal(f.deliveries().length, 1); assert.match(r.stdout, /WARN heartbeat submission not confirmed/); assert.doesNotMatch(r.stdout, /heartbeat (submitted|delivered)/);
});
control("a heartbeat killed before lane-deliver pushed (no .exit, no receipt) is sent again once", { tick: true, age: 130, priorAttempt: "interrupted", result: "changed: fixture" }, (f) => {
  const r = f.runTick("heartbeat\nSTAMP=20261030T010500Z\nRESULT='changed again'\nheartbeat"); assert.equal(r.status, 0, r.stderr);
  assert.equal(f.deliveries().length, 2, "one resend, then the next heartbeat follows its own record"); assert.match(r.stdout, /published nothing \(readback\); sending it again/);
  const cache = join(f.root, "node_modules"), marker = JSON.parse(readFileSync(join(cache, "refused/.sg-heartbeat-20261030T000000Z-999999.retried"), "utf8"));
  assert.equal(marker.exit, null); assert.ok(existsSync(join(cache, ".sg-heartbeat-20261030T000000Z-999999.log")), "the killed original stays in place");
});
control("a tick killed after preparing a resend (pointer still on the predecessor) delivers exactly once next tick", { tick: true, age: 130, priorAttempt: "interrupted", result: "changed: fixture" }, (f) => {
  const cache = join(f.root, "node_modules"), prior = ".sg-heartbeat-20261030T000000Z-999999", next = ".sg-heartbeat-20261030T005500Z-12345";
  mkdirSync(join(cache, "refused")); writeFileSync(join(cache, "refused", prior + ".retried"), JSON.stringify({ root: prior, n: 1, successor: next, exit: null }) + "\n");
  writeFileSync(join(cache, next + ".log"), JSON.stringify({ attempt: "20261030T005500Z-12345", result: "changed: fixture" }) + "\n"); // prepare wrote it; the pointer was never moved
  const r = f.runTick(); assert.equal(r.status, 0, r.stderr); assert.equal(f.deliveries().length, 1, "exactly one delivery"); assert.match(r.stdout, /20261030T005500Z-12345 published nothing/);
  assert.equal(JSON.parse(readFileSync(join(cache, "refused", next + ".retried"), "utf8")).n, 2, "the chain continues from the successor");
});
control("a retry marked but never started (no successor files) delivers exactly once next tick", { tick: true, age: 130, priorAttempt: "interrupted", result: "changed: fixture" }, (f) => {
  const cache = join(f.root, "node_modules"), prior = ".sg-heartbeat-20261030T000000Z-999999", next = ".sg-heartbeat-20261030T005500Z-12345";
  mkdirSync(join(cache, "refused")); writeFileSync(join(cache, "refused", prior + ".retried"), JSON.stringify({ root: prior, n: 1, successor: next, exit: null }) + "\n");
  const r = f.runTick(); assert.equal(r.status, 0, r.stderr); assert.equal(f.deliveries().length, 1, "exactly one delivery");
  assert.ok(existsSync(join(cache, next + ".log")), "the unstarted retry runs under the id its marker names");
  assert.equal(readFileSync(join(cache, ".sg-last-heartbeat-attempt"), "utf8").trim(), "20261030T005500Z-12345");
  assert.equal(JSON.parse(readFileSync(join(cache, next + ".log"), "utf8").split("\n")[0]).retryOf.resumed, true);
  assert.equal(JSON.parse(readFileSync(join(cache, "refused", prior + ".retried"), "utf8")).n, 1, "the resumed retry writes no new marker");
  assert.deepEqual(readdirSync(join(cache, "refused")), [prior + ".retried"]);
});
control("a cause capped after its retries is named in the heartbeat RESULT", { tick: true, age: 30 }, (f) => {
  mkdirSync(join(f.root, "node_modules/refused")); writeFileSync(join(f.root, "node_modules/refused/hand-fixture.capped"), "4\n");
  const r = f.runTick(); assert.equal(r.status, 0, r.stderr); assert.match(f.deliveries()[0] ?? "", /refused:hand-fixture x4/);
});
for (const priorAttempt of ["unknown", "malformed"]) control(`${priorAttempt} receipt blocks a fresh submission without a quiet inference`, { tick: true, age: 130, priorAttempt, result: "changed: fixture" }, (f) => {
  const r = f.runTick(); assert.equal(r.status, 0, r.stderr); assert.equal(f.deliveries().length, 0); assert.match(r.stdout, /RAISED HAND/); assert.match(r.stdout, /READBACK ONLY/); assert.doesNotMatch(r.stdout, /heartbeat (submitted|delivered)/);
});
control("an unconfirmed submission cannot retry on the next changed tick", { tick: true, age: 130, deliveryCode: 3 }, (f) => {
  const r = f.runTick("heartbeat\nSTAMP=20261030T010500Z\nRESULT='changed: fixture'\nheartbeat");
  assert.equal(r.status, 0, r.stderr); assert.equal(f.deliveries().length, 1); assert.match(r.stdout, /WARN heartbeat submission not confirmed/); assert.doesNotMatch(r.stdout, /heartbeat (submitted|delivered)/);
});
control("heartbeat dry run writes no submission receipt or stamp", { tick: true, dry: true, age: 130 }, (f) => {
  const before = readFileSync(join(f.root, "node_modules/.sg-last-heartbeat-result"), "utf8");
  const r = f.runTick(); assert.equal(r.status, 0, r.stderr); assert.equal(f.deliveries().length, 0);
  assert.equal(readFileSync(join(f.root, "node_modules/.sg-last-heartbeat-result"), "utf8"), before);
  assert.equal(existsSync(join(f.root,"node_modules/.sg-last-heartbeat-attempt")),false);
});

control("expired Mac gh authentication refuses before every topic push", { ghAuthFails: true }, (f) => {
  const r=f.run(); assert.equal(r.status,1,r.stderr); assert.equal(f.pushes().length,0);
  assert.ok(f.ghCalls().some(a=>a[0]==="auth"&&a[1]==="status"));
});
control("a real successful heartbeat advances the APFS keepalive timestamp", { tick:true,age:130,agedPrior:true }, f=>{
  const p=join(f.root,"node_modules/.sg-last-heartbeat-attempt");
  const before=statSync(p).mtimeMs; const r=f.runTick();assert.equal(r.status,0,r.stderr);
  assert.ok(statSync(p).mtimeMs>before+60000,"the attempt pointer must actually advance");
});

// These fixtures exercise escalation delivery with an explicitly empty request queue.
// Keep the actual emitter AND its assignment helper. Any queue work is outside
// this fixture's scope and must fail rather than silently simulate a request.
function objectiveEmitterFixtureSource(source) {
  const start=source.indexOf("export function assignFreeRequestIds(");
  const emit=source.indexOf("function emit(state,",start);
  const end=source.indexOf("// ── --check:",emit);
  assert.ok(start>=0&&emit>start&&end>emit);
  return `const queueWork=()=>{throw Error('escalation fixture unexpectedly queried a request')};const queuedWhere=queueWork,requestIdTaken=queueWork,nextFreeRequestId=queueWork,decisionAddress=queueWork;\n${source.slice(start,end)}`;
}

function objectiveCaller(rc) {
  const root=mkdtempSync(join(tmpdir(),"sg-objective-delivery-test-"));
  mkdirSync(join(root,"node_modules"));
  const source=readFileSync(join(ROOT,"scripts/objective-loop.mjs"),"utf8");
  const harness=join(root,"caller.mjs");
  writeFileSync(harness,`
import {lstatSync,mkdirSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {createHash} from 'node:crypto';
const deliveryRecordDirectory=()=>${JSON.stringify(join(root,'node_modules'))};const retryHead=(_dir,name)=>name,setAsideRefusedAttempt=()=>null; // no refused (1/2) attempts in this fixture\nconst ROOT=${JSON.stringify(root)},SOURCE_ROOT=${JSON.stringify(root)},STATE_REL='state.json',STAMP_REL='node_modules/.sg-objective-loop-last.json';
const calls=[];
function spawnSync(_cmd,args){if(args[0].endsWith('/scripts/lane-deliver.mjs')){calls.push(1);return {status:${rc},stdout:'fixture raw output',stderr:''};}if(args[0].endsWith('/scripts/lib/lane-repair.mjs')&&['repair-status','request'].includes(args[1]))return {status:0,stdout:'fixture DATA only',stderr:''};throw Error('unexpected fixture operation');}
${objectiveEmitterFixtureSource(source)}
const state={decisionAddress:'fixture-d',derivedAt:'2026-10-31T00:00:00Z',queue:[],escalations:[{id:'fixture-executor',clears:'cloud',asks:'repair'}],criteria:[],tasks:[],verdict:'building'};
const results=[];
for(let n=0;n<3;n++){
 results.push(emit(state,{write:true,deliver:true}));
 if(n<2){rmSync(join(ROOT,STATE_REL),{force:true});rmSync(join(ROOT,STAMP_REL),{force:true});}
}
console.log(JSON.stringify({calls:calls.length,results,stamp:JSON.parse(readFileSync(join(ROOT,STAMP_REL),'utf8'))}));
`);
  try {
    const r=spawnSync(process.execPath,[harness],{cwd:root,encoding:"utf8"});
    assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);
  } finally {rmSync(root,{recursive:true,force:true});}
}
for(const rc of [0,3]) {
  try {
    const r=objectiveCaller(rc);
    assert.equal(r.calls,1,"resetting tracked/stamp state must never resubmit a consumed escalation");
    assert.equal(r.stamp.deliveredEscalations,undefined,"pending PR is never labelled delivered");
    if(rc===3)assert.match(r.results.flatMap(x=>x.lines).join('\n'),/READBACK ONLY|RAISED HAND/);
    passed++;console.log(`PASS objective exit ${rc} survives three ticks and discarded delivery stamps`);
  } catch(e){failed++;console.error(`FAIL objective exit ${rc}: ${e.message}`);}
}

for (const suffix of ["plain", "space 'single' \"double\" $(touch shell-path-marker) `touch backtick-marker`"]) {
  const parent=mkdtempSync(join(tmpdir(),"sg-build-hand-delivery-test-"));
  const root=join(parent,suffix);mkdirSync(root);
  try {
    const source=readFileSync(join(ROOT,"scripts/mac/build-tick.sh"),"utf8");
    const start=source.indexOf('raise_hand() {'),end=source.indexOf('\nfail() {',start);
    assert.ok(start>=0&&end>start);
    const calls=join(root,'calls');
    const script=`set -u\nDRY=0\nCACHE="$FIXTURE_ROOT"\nREPO_ROOT="$FIXTURE_ROOT"\nSTAMP=20261031T000000Z\nRUN_LOG="$FIXTURE_RUN_LOG"\nsay(){ printf '%s\\n' "$1"; }\nnode(){ if [ "$1" = "$REPO_ROOT/scripts/lib/lane-attempt-store.mjs" ]; then printf '%s\\n' "$FIXTURE_ROOT"; elif [ "$1" = "$REPO_ROOT/scripts/lane-deliver.mjs" ]; then printf 'call\\n' >> "$FIXTURE_CALLS"; return 3; else "$FIXTURE_NODE" "$@"; fi; }\n${source.slice(start,end)}\nraise_hand 'fixture failure'\nraise_hand 'fixture failure'\nraise_hand 'fixture failure'\ntrue\n`;
    const r=bashNoRc(['-c',script],{cwd:root,env:{PATH:'/usr/bin:/bin',HOME: process.env.HOME,FIXTURE_ROOT:root,FIXTURE_RUN_LOG:join(root,'run.log'),FIXTURE_CALLS:calls,FIXTURE_NODE:process.execPath},encoding:'utf8'});
    assert.equal(existsSync(join(root,'shell-path-marker')),false,'path command substitution must never execute');
    assert.equal(existsSync(join(root,'backtick-marker')),false,'path backticks must never execute');
    assert.equal(r.status,0,r.stderr);
    assert.equal(readFileSync(calls,'utf8').trim().split('\n').length,1,'unknown hand delivery is never re-submitted');
    assert.match(r.stdout,/READBACK ONLY|unconfirmed/);assert.doesNotMatch(r.stdout,/hand submitted/);
    passed++;console.log(`PASS build hand ${suffix==="plain"?"plain":"special-character path"} unknown attempt is durable across repeated calls`);
  } catch(e){failed++;console.error(`FAIL build hand one-attempt fence: ${e.message}`);}
  finally {rmSync(parent,{recursive:true,force:true});}
}


for(const kind of ["exact","pending","refreshed","not-canonical"])control(`original submission ${kind} readback never republishes`,{readbackState:kind==="pending"?"OPEN":"MERGED"},f=>{
 const receipt=join(f.root,"submission.json");
 const sent=f.run(["--receipt",receipt]);assert.equal(sent.status,0,sent.stderr);
 assert.ok(existsSync(receipt),"exact source receipt must be written before publication");
 if(kind==="refreshed")f.refresh();
 if(kind!=="pending"&&kind!=="not-canonical")f.land();
 const before=f.pushes().length,mutations=f.ghCalls().filter(a=>a[0]==="pr"&&["create","merge"].includes(a[1])).length;
 const r=f.readback(receipt);assert.equal(r.status,["exact","refreshed"].includes(kind)?0:kind==="pending"?4:3,r.stderr);
 assert.equal(f.pushes().length,before);
 assert.equal(f.ghCalls().filter(a=>a[0]==="pr"&&["create","merge"].includes(a[1])).length,mutations);
 if(["exact","refreshed"].includes(kind))assert.match(r.stdout,/canonical merge verified/);
 else assert.doesNotMatch(r.stdout,/canonical merge verified/);
 assert.ok(readdirSync(f.root).some(n=>n.startsWith("submission.json.readback-")),"raw response must survive before parsed acceptance");
});
control("two submissions within the same second have distinct topics",{fixedClock:true},f=>{
 const a=f.run(),b=f.run();assert.equal(a.status,0,a.stderr);assert.equal(b.status,0,b.stderr);
 assert.notEqual(f.pushes()[0].at(-1),f.pushes()[1].at(-1));
});


control("known canonical completion permits a distinct fresh observation before the staleness bound",{tick:true,age:15,result:"changed fixture"},f=>{
 // Existing receipt + canonical readback0; legacy no-receipt exit1/2 is HELD in repair caller cases.
 const r=f.runTick();assert.equal(r.status,0,r.stderr);assert.equal(f.deliveries().length,1);
});


control("a pending heartbeat PR holds changed results until exact canonical readback",{tick:true,age:130},f=>{
 const r=f.runTick("heartbeat\\nSTAMP=20261030T010500Z\\nRESULT='changed fixture'\\nREADBACK_RC=4\\nheartbeat\\nSTAMP=20261030T011000Z\\nREADBACK_RC=0\\nheartbeat".replaceAll("\\n","\n"));
 assert.equal(r.status,0,r.stderr);assert.equal(f.deliveries().length,2);
 assert.match(r.stdout,/still pending/);assert.match(r.stdout,/canonical fixture merge verified/);
});


control("a concurrent FETCH_HEAD change cannot attest an unmerged canonical blob",{readbackCanonicalRace:true},f=>{
 const receipt=join(f.root,"submission.json");const sent=f.run(["--receipt",receipt]);assert.equal(sent.status,0,sent.stderr);
 const before=f.pushes().length,r=f.readback(receipt);
 assert.equal(r.status,3,"canonical must be the immutable remote OID, never concurrent FETCH_HEAD");
 assert.doesNotMatch(r.stdout,/canonical merge verified/);assert.equal(f.pushes().length,before);
 assert.equal(f.git(["rev-parse",`refs/heads/${BASE}`],join(f.root,"remote.git")),f.base);
});


control("local replace refs cannot attest a topic absent from canonical",{readbackCanonicalRace:true},f=>{
 const receipt=join(f.root,"submission.json");const sent=f.run(["--receipt",receipt]);assert.equal(sent.status,0,sent.stderr);
 const p=JSON.parse(readFileSync(receipt,"utf8")),tree=f.git(["rev-parse",p.head+"^{tree}"]);
 const forged=f.git(["commit-tree",tree,"-p",p.head,"-m","disposable local graph shadow"]);
 f.git(["replace",f.base,forged]);
 const r=f.readback(receipt);assert.equal(r.status,3,"canonical ancestry must read real Git objects");assert.doesNotMatch(r.stdout,/canonical merge verified/);
});

for(const kind of ["malformed","directory"])control(`unusable optional wake metadata ${kind} preserves accepted submission`,{wakeMailbox:kind},f=>{
 const r=f.run();
 assert.equal(f.pushes().length,1);
 assert.equal(f.ghCalls().filter(a=>a[0]==="pr"&&a[1]==="create").length,1);
 assert.equal(f.ghCalls().filter(a=>a[0]==="pr"&&a[1]==="merge").length,0);
 assert.equal(r.status,0,"already accepted PR submission is pending, never a prepublication refusal: "+r.stderr);
 assert.equal(f.ghCalls().filter(a=>a[0]==="pr"&&a[1]==="comment").length,0);
 assert.match(r.stdout,/wake.*(unavailable|no usable)/);
 assert.match(r.stdout,/submitted.*canonical merge pending/);
});


control("refreshed pending PR waits without a repeated publication",{readbackState:"OPEN"},f=>{
 const receipt=join(f.root,"submission.json");assert.equal(f.run(["--receipt",receipt]).status,0);f.refresh();
 const before=f.pushes().length,r=f.readback(receipt);assert.equal(r.status,4,r.stderr);assert.equal(f.pushes().length,before);assert.match(r.stdout,/pending/);
});
control("a refreshed merge with changed original payload is refused",{},f=>{
 const receipt=join(f.root,"submission.json");assert.equal(f.run(["--receipt",receipt]).status,0);f.refresh({tamper:true});f.land();
 const before=f.pushes().length,r=f.readback(receipt);assert.equal(r.status,3);assert.match(r.stderr,/canonical blob differs/);assert.doesNotMatch(r.stdout,/canonical merge verified/);assert.equal(f.pushes().length,before);
});
control("actual cleanup permission failure after accepted publication stays readback-only",{denyCleanup:true},f=>{
 const r=f.run();
 assert.equal(f.pushes().length,1);assert.equal(f.ghCalls().filter(a=>a[0]==="pr"&&a[1]==="create").length,1);assert.equal(f.ghCalls().filter(a=>a[0]==="pr"&&a[1]==="merge").length,0);
 assert.equal(r.status,3,"an unexpected error after accepted mutation must never be exit1 prepublication refusal: "+r.stderr);assert.match(r.stderr,/readback only/i);
});
control("successful unchanged ticks defer remote readback until a due observation",{tick:true,age:130},f=>{
 const r=f.runTick("heartbeat\nSTAMP=20261030T010500Z\nRESULT=quiet\nheartbeat\nSTAMP=20261030T011000Z\nRESULT='changed fixture'\nheartbeat");
 assert.equal(r.status,0,r.stderr);assert.equal(f.deliveries().length,2);assert.equal(f.readbacks().length,1,"only the changed/due observation needs canonical readback");
});
// The owner check (lane-attempt-store ownedGuard) requires process.ppid === the tick shell's "$$".
// Stock /bin/bash 3.2 (what launchd runs on the Mac) forks a subshell for every $(...), so a
// helper inside a substitution is never a direct child there; Bash 5.1+ hides this with an exec
// shortcut, which is how the defect passed on Linux. Any helper handed "$$" must therefore run
// as an ordinary command, with its output redirected to a file.
{
  const name='no tick helper that is handed "$$" runs inside a command substitution';
  try {
    const tick=readFileSync(join(ROOT,"scripts/mac/lane-tick.sh"),"utf8");
    const offenders=(src)=>src.split("\n").map((line,i)=>[i+1,line]).filter(([,line])=>!/^\s*#/.test(line)&&/\$\(\s*node\b[^\n]*"\$\$"/.test(line)).map(([n])=>n);
    assert.deepEqual(offenders(tick),[],"lane-tick.sh lines that run an owner-checked helper inside $(...)");
    assert.deepEqual(offenders('  if x="$(node a.mjs readback "$s" "$$" 2>&1)"; then'),[1],"the matcher must catch the redirected form");
    assert.deepEqual(offenders('x="$(node "$H" tick-acquire "$R" "$$" ${g:+"$g"})"'),[1],"the matcher must catch the plain form bash 3.2 also breaks");
    assert.deepEqual(offenders('  node a.mjs readback "$s" "$$" >"$f" 2>&1'),[],"the matcher must accept the direct-child form");
    const probe=bashNoRc(["-c",'f="$(mktemp)"; "$N" -e "console.log(process.ppid)" >"$f" 2>&1; a="$(cat "$f")"; rm -f "$f"; b="$("$N" -e "console.log(process.ppid)")"; echo "$$ $a $b $BASH_VERSION"'],{encoding:"utf8",env:{N:process.execPath,PATH:"/usr/bin:/bin"}});
    const [shell,direct,substituted,version]=probe.stdout.trim().split(" ");
    assert.equal(direct,shell,"a helper run as an ordinary command is a direct child of the shell (bash "+version+")");
    // Reported, not asserted: the substitution result depends on the Bash version.
    console.log(`note: /bin/bash ${version}: a helper inside $(...) ${substituted===shell?"IS":"is NOT"} a direct child`);
    passed++; console.log(`PASS ${name}`);
  } catch (e) { failed++; console.error(`FAIL ${name}: ${e.message}`); }
}
// lane-repair's parseOwned accepts an intent only in the canonical form JSON.stringify(value)+"\n".
// A producer that writes it without the newline has every one of its deliveries read back as
// "original-intent-unverified". Check the build tick's actual writer, and the reader's rule.
{
  const name='the build tick writes its hand intent in the repair reader\'s canonical form';
  try {
    const build=readFileSync(join(ROOT,"scripts/mac/build-tick.sh"),"utf8");
    const writes=build.split("\n").filter((line)=>/writeFileSync\(attempt \+ "\.attempt\.json"/.test(line));
    assert.equal(writes.length,1,"exactly one intent writer in build-tick.sh");
    assert.match(writes[0],/JSON\.stringify\(\{.*\}\) \+ "\\n", \{ flag: "wx"/,"the intent is JSON.stringify(...) + \"\\n\"");
    const repair=readFileSync(join(ROOT,"scripts/lib/lane-repair.mjs"),"utf8");
    assert.match(repair,/const encoded = value => Buffer\.from\(JSON\.stringify\(value\) \+ '\\n'\);/,"the reader's canonical form is JSON.stringify(value)+newline");
    passed++; console.log(`PASS ${name}`);
  } catch (e) { failed++; console.error(`FAIL ${name}: ${e.message}`); }
}
control("volatile successful estate counts do not defeat the two-hour keepalive",{tick:true,age:30},f=>{
 const r=f.runTick("ESTATE_OUTPUT='estate: 1 open; considered 1'\nrun_estate\nheartbeat\ntouch -t 202001010000 node_modules/.sg-estate-last\nSTAMP=20261030T020000Z\nRESULT=quiet\nESTATE_OUTPUT='estate: 2 open; considered 2'\nrun_estate\nheartbeat");
 assert.equal(r.status,0,r.stderr);assert.equal(f.deliveries().length,0);assert.match(r.stdout,/estate: 1 open/);assert.match(r.stdout,/estate: 2 open/);assert.equal(existsSync(join(f.root,"node_modules/.sg-estate-result")),false);
});
control("unauthenticated Cloud gh uses the explicit published-topic handoff",{lane:"cloud",ghAuthFails:true},f=>{
 const r=f.run();assert.equal(r.status,4,r.stderr);assert.equal(f.pushes().length,1);assert.equal(f.ghCalls().filter(a=>a[0]==="pr").length,0);assert.match(r.stderr,/handoff/);
});
control("a hardlinked heartbeat pointer cannot truncate its other inode name",{tick:true,age:130,agedPrior:true,result:"changed fixture"},f=>{
 const cache=join(f.root,"node_modules"),pointer=join(cache,".sg-last-heartbeat-attempt"),human=join(f.root,"preserved-file");
 const original=readFileSync(pointer);writeFileSync(human,original,{mode:0o600});rmSync(pointer);linkSync(human,pointer);
 const r=f.runTick();assert.equal(r.status,0,r.stderr);assert.equal(f.deliveries().length,0);assert.deepEqual(readFileSync(human),original);assert.match(r.stdout,/WARN could not preserve heartbeat intent/);
});
{
 const source=readFileSync(join(ROOT,"scripts/mac/lane-tick.sh"),"utf8"),start=source.indexOf('LOOP_VERDICT="not run"'),end=source.indexOf('# ── d. deliver results',start);
 try{
  assert.ok(start>=0&&end>start);const script=`set -u\nEXECUTION_ROOT="$FIXTURE_EXECUTION_ROOT"\nTICK_WT="$FIXTURE_WORK_ROOT"\nDRY=0\nsay(){ printf '%s\\n' "$1"; }\nnode(){ printf '%s\\n' 'objective-loop: fixture — summary' 'RAISED HAND: original delivery held' 'WARN fixture terminal recording failed'; return 0; }\n${source.slice(start,end)}\n`;
  const r=bashNoRc(['-c',script],{encoding:'utf8',env:{PATH:'/usr/bin:/bin',FIXTURE_EXECUTION_ROOT:ROOT,FIXTURE_WORK_ROOT:ROOT+'.tick'}});assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/RAISED HAND: original delivery held/);assert.match(r.stdout,/WARN fixture terminal recording failed/);
  passed++;console.log('PASS successful objective summary preserves its held-delivery warnings');
 }catch(e){failed++;console.error('FAIL successful objective warning visibility: '+e.message);}
}

{

const q=s=>"'"+s.replaceAll("'","'\\''")+"'";
function run(cmd,args,cwd,extra={}){return spawnSync(cmd,args,{cwd,encoding:'utf8',env:{PATH:dirname(process.execPath)+':/usr/bin:/bin',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0',...extra}})}
function setup(){const parent=mkdtempSync(join(tmpdir(),'sg-shared-record-test-')),root=join(parent,'primary'),linked=join(parent,'tick');mkdirSync(root);
 const g=a=>{const r=scratchGit(root,a,{env:{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}});assert.equal(r.status,0,r.stderr)};
 g(['init','-q','-b','fixture']);g(['config','user.name','Fixture']);g(['config','user.email','fixture@example.invalid']);
 mkdirSync(join(root,'scripts/lib'),{recursive:true});const module=join(ROOT,'scripts/lib/lane-attempt-store.mjs');
 writeFileSync(join(root,'scripts/lib/lane-attempt-store.mjs'),readFileSync(module));
 writeFileSync(join(root,'fixture'),'fixture');g(['add','.']);g(['commit','-qm','fixture']);g(['worktree','add','-q','--detach',linked]);
 const r=run(process.execPath,[join(root,'scripts/lib/lane-attempt-store.mjs'),'init',root],root);assert.equal(r.status,0,r.stderr);
 return {parent,root,linked};
}
function check(label,fn){const f=setup();try{fn(f);passed++;console.log('PASS '+label)}catch(e){failed++;console.error('FAIL '+label+': '+e.message)}finally{rmSync(f.parent,{recursive:true,force:true})}}
// Execute the actual startup mode selection, with fixture roots supplied separately.
function recordStoreStartup(tick){
 const assignments=tick.split("\n").filter(line=>line.startsWith("RECORD_DIR="));assert.equal(assignments.length,1,"one actual startup store assignment");
 const start=tick.indexOf("_record_mode=ensure\n"),assignment=tick.indexOf(assignments[0],start);
 assert.ok(start>=0&&assignment>start,"actual runtime store-mode selection required");
 return tick.slice(start,assignment+assignments[0].length);
}
function heartbeat(f,cwd){mkdirSync(join(cwd,'node_modules'),{recursive:true});const tick=readFileSync(join(ROOT,'scripts/mac/lane-tick.sh'),'utf8');
 const start=tick.indexOf('heartbeat() {'),end=tick.indexOf('\n}\n',start)+3,ws=tick.indexOf('tick_record() {'),we=tick.indexOf('\nJS\n}\n',ws)+7;
 assert.ok(start>=0&&end>start&&ws>=0&&we>ws);
 const declarations=tick.split('\n').filter(l=>/^(QUIET_HEARTBEAT_MIN|HB_[A-Z_]+|ESTATE_RESULT)=/.test(l)).join('\n');
 const startup=recordStoreStartup(tick);
 const script=`set -u\nREPO_ROOT=${q(cwd)}\nEXECUTION_ROOT=${q(f.root)}\nTICK_RUNTIME_KIND=mutable\n${startup}\n${declarations}\nSTAMP=20261031T010000Z\nDRY=0\nRESULT=quiet\nsay(){ printf '%s\\n' "$1"; }\nappend_unread_state(){ :; }\nappend_raised_hands_state(){ :; }\nnode(){ if [ "$1" = "$EXECUTION_ROOT/scripts/lane-deliver.mjs" ]; then if [ "$2" = check-transport ]; then return 0; fi; if [ "$2" = readback ]; then return 4; fi; printf 'mutation\\n' >> "$FIXTURE_CALLS"; for _arg in "$@"; do if [ "\${want:-0}" = 1 ]; then printf '{"fixture":true}\\n' > "$_arg"; want=0; fi; if [ "$_arg" = --receipt ]; then want=1; fi; done; return 0; else "$FIXTURE_NODE" "$@"; fi; }\n${tick.slice(ws,we)}\n${tick.slice(start,end)}\nheartbeat\ntrue\n`;
 const r=run('/bin/bash',['-c',script],cwd,{FIXTURE_NODE:process.execPath,FIXTURE_CALLS:join(f.parent,'calls')});assert.equal(r.status,0,r.stderr);
}
function calls(f){return readFileSync(join(f.parent,'calls'),'utf8').trim().split('\n').length}
check('pending heartbeat is one chain across primary and linked tick worktree',f=>{heartbeat(f,f.root);heartbeat(f,f.linked);assert.equal(calls(f),1)});
check('removing both node_modules cannot erase a pending heartbeat fence',f=>{heartbeat(f,f.root);rmSync(join(f.root,'node_modules'),{recursive:true});heartbeat(f,f.root);assert.equal(calls(f),1)});
for(const purge of [false,true])check('one escalation across '+(purge?'dependency purge':'linked checkouts'),f=>{
 const source=readFileSync(join(ROOT,'scripts/objective-loop.mjs'),'utf8');
 const harness=join(f.parent,'objective.mjs');writeFileSync(harness,`import {lstatSync,mkdirSync,readFileSync,readdirSync,renameSync,rmSync,writeFileSync} from 'node:fs';import {dirname,join} from 'node:path';import {createHash,randomBytes} from 'node:crypto';import {deliveryRecordDirectory,retryHead,setAsideRefusedAttempt} from ${JSON.stringify('file://'+join(f.root,'scripts/lib/lane-attempt-store.mjs'))};\nconst SOURCE_ROOT=${JSON.stringify(f.root)};let ROOT=${JSON.stringify(f.root)};const STATE_REL='state.json',STAMP_REL='node_modules/stamp.json';let calls=0;function spawnSync(_cmd,args){if(args[0].endsWith('/scripts/lane-deliver.mjs')){calls++;return {status:3,stdout:'raw fixture',stderr:''}}if(args[0].endsWith('/scripts/lib/lane-repair.mjs')&&['repair-status','request'].includes(args[1]))return {status:0,stdout:'fixture DATA only',stderr:''};throw Error('unexpected fixture operation')}\n${objectiveEmitterFixtureSource(source)}\nconst state={decisionAddress:'d',derivedAt:'2026-10-31T01:00:00Z',queue:[],escalations:[{id:'same-source-escalation',clears:'cloud',asks:'repair'}],criteria:[],tasks:[],verdict:'building'};emit(state,{write:true,deliver:true});rmSync(join(ROOT,STATE_REL),{force:true});${purge?"rmSync(join(ROOT,'node_modules'),{recursive:true,force:true});":"ROOT="+JSON.stringify(f.linked)+";"}emit(state,{write:true,deliver:true});console.log(calls);`);
 const r=run(process.execPath,[harness],f.root);assert.equal(r.status,0,r.stderr);assert.equal(Number(r.stdout.trim()),1);
});

check('inherited Git environment cannot redirect the shared attempt store',f=>{
 const other=setup();
 try {
  const module=join(f.root,'scripts/lib/lane-attempt-store.mjs');
  const expected=run(process.execPath,[module,'path',f.root],f.root);assert.equal(expected.status,0,expected.stderr);
  const actual=run(process.execPath,[module,'path',f.root],f.root,{GIT_DIR:join(other.root,'.git'),GIT_COMMON_DIR:join(other.root,'.git'),GIT_WORK_TREE:f.root});
  assert.equal(actual.status,0,actual.stderr);assert.equal(actual.stdout,expected.stdout,'caller Git variables cannot fork the store into another repository');
 }finally{rmSync(other.parent,{recursive:true,force:true});}
});
// macOS assigns st_dev at mount, so a reboot can change it while path and inode stay the same.
// Retained records keep the pre-reboot dev; stored-vs-live identity checks ignore dev, never ino.
function rebootFixture(f){const module=join(f.root,'scripts/lib/lane-attempt-store.mjs');
 const directory=run(process.execPath,[module,'path',f.root],f.root).stdout.trim();assert.ok(directory);
 const rewrite=(file,edit)=>{const v=JSON.parse(readFileSync(file,'utf8'));edit(v);chmodSync(file,0o600);writeFileSync(file,JSON.stringify(v)+'\n');};
 return {module,directory,rewrite};}
check('store marker with a different dev but the same inode is accepted (reboot)',f=>{
 const {module,directory,rewrite}=rebootFixture(f);
 rewrite(directory+'.json',v=>{v.dev+=1;});
 const r=run(process.execPath,[module,'path',f.root],f.root);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout.trim(),directory);
});
for(const dev of [null,true,'1',-1,{},[]])check('persisted store marker rejects malformed device '+JSON.stringify(dev),f=>{
 const {module,directory,rewrite}=rebootFixture(f);
 rewrite(directory+'.json',v=>{v.dev=dev;});
 const r=run(process.execPath,[module,'path',f.root],f.root);assert.notEqual(r.status,0,'ignored device values must retain their integer shape');
});
check('store marker with a different inode is still refused',f=>{
 const {module,directory,rewrite}=rebootFixture(f);
 rewrite(directory+'.json',v=>{v.ino+=1;});
 const r=run(process.execPath,[module,'path',f.root],f.root);assert.notEqual(r.status,0);assert.match(r.stderr,/delivery store missing, replaced or incompatible/);
});
check('tick guard binding with pre-reboot devs but the same inodes is accepted',f=>{
 const {module,directory,rewrite}=rebootFixture(f);
 rewrite(directory+'.json',v=>{v.dev+=1;});
 for(const name of ['tick.guard.json','tick.slot.json'])rewrite(join(directory,name),v=>{v.store.dev+=1;v.guard.dev+=1;});
 const r=run(process.execPath,[module,'tick-guard',f.root],f.root);assert.equal(r.status,0,r.stderr);
});
for(const field of ['store','guard'])check(`tick guard binding with a different ${field} inode is still refused`,f=>{
 const {module,directory,rewrite}=rebootFixture(f);
 rewrite(join(directory,'tick.guard.json'),v=>{v[field].dev+=1;v[field].ino+=1;});
 const r=run(process.execPath,[module,'tick-guard',f.root],f.root);assert.notEqual(r.status,0,'an inode change is a replaced object');
});
check('the read-only imported contract accepts a non-file argv label without initializing state',f=>{
 const module=join(f.root,'scripts/lib/lane-attempt-store.mjs');
 const observed=run(process.execPath,[module,'path',f.root],f.root);assert.equal(observed.status,0,observed.stderr);
 const marker=observed.stdout.trim()+'.json';rmSync(marker);
 const r=run(process.execPath,['--input-type=module','-e','await import('+JSON.stringify('file://'+module)+'); console.log("IMPORTED_LIBRARY");','objective-intake'],f.root);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/IMPORTED_LIBRARY/);assert.equal(existsSync(marker),false,'a library import never initializes state');
});
check('the live tick initializes a never-initialized record store instead of exiting',f=>{
 const module=join(f.root,'scripts/lib/lane-attempt-store.mjs');
 const directory=run(process.execPath,[module,'path',f.root],f.root).stdout.trim();assert.ok(directory);
 rmSync(directory+'.json');rmSync(directory,{recursive:true});
 const startup=recordStoreStartup(readFileSync(join(ROOT,'scripts/mac/lane-tick.sh'),'utf8'));
 const r=run('/bin/bash',['-c',`set -u\nREPO_ROOT=${q(f.linked)}\nEXECUTION_ROOT=${q(f.root)}\nTICK_RUNTIME_KIND=mutable\n${startup}\nprintf '%s' "$RECORD_DIR"\n`],f.linked);
 assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,directory);
 assert.equal(run(process.execPath,[module,'tick-guard',f.root],f.root).status,0,'a usable tick guard exists after recovery');
});
check('two concurrent initializations leave one valid store and both callers succeed',f=>{
 const module=join(f.root,'scripts/lib/lane-attempt-store.mjs');
 const directory=run(process.execPath,[module,'path',f.root],f.root).stdout.trim();rmSync(directory+'.json');rmSync(directory,{recursive:true});
 const both=bashNoRc(['-c',`"$NODE" "$M" ensure "$A" > "$P/one" 2>&1 & p1=$!; "$NODE" "$M" ensure "$B" > "$P/two" 2>&1 & p2=$!; wait $p1; one=$?; wait $p2; two=$?; echo "$one $two"`],
  {encoding:'utf8',env:{PATH:'/usr/bin:/bin:'+dirname(process.execPath),NODE:process.execPath,M:module,A:f.root,B:f.linked,P:f.parent,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}});
 assert.equal(both.stdout.trim(),'0 0','both concurrent callers succeed: '+readFileSync(join(f.parent,'one'),'utf8')+readFileSync(join(f.parent,'two'),'utf8'));
 assert.equal(readFileSync(join(f.parent,'one'),'utf8').trim(),directory);assert.equal(readFileSync(join(f.parent,'two'),'utf8').trim(),directory);
 assert.equal(run(process.execPath,[module,'tick-guard',f.root],f.root).status,0,'the one store is valid');
 assert.deepEqual(readdirSync(dirname(directory)).filter(n=>n.startsWith('signalgrid-lane-records')).sort(),['signalgrid-lane-records','signalgrid-lane-records.json'],'no archived or extra store, no leftover lock');
});
// A process start time as the store records it: ps lstart under LC_ALL=C TZ=UTC0, as an ISO instant.
function isoStartOf(pid){const r=spawnSync('/bin/ps',['-o','lstart=','-p',String(pid)],{encoding:'utf8',env:{PATH:'/usr/bin:/bin',LC_ALL:'C',TZ:'UTC0'}});return new Date(Date.parse(r.stdout.trim().replace(/\s+/g,' ')+' UTC')).toISOString();}
function uninitialized(f){const module=join(f.root,'scripts/lib/lane-attempt-store.mjs'),directory=run(process.execPath,[module,'path',f.root],f.root).stdout.trim();rmSync(directory+'.json');rmSync(directory,{recursive:true});return {module,directory,lock:directory+'.init.lock'};}
check('an init lock whose creator is dead is taken over',f=>{
 const {module,directory,lock}=uninitialized(f),dead=run('/usr/bin/true',[],f.root);writeFileSync(lock,JSON.stringify({pid:dead.pid,startMs:0})+'\n');
 const r=run(process.execPath,[module,'ensure',f.root],f.root);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout.trim(),directory);assert.equal(existsSync(lock),false);
});
check('an init lock whose creator is alive is waited on, then held',f=>{
 const {module,directory,lock}=uninitialized(f);
 const raw=JSON.stringify({pid:process.pid,startMs:Date.parse(isoStartOf(process.pid))})+'\n';writeFileSync(lock,raw);
 const r=run(process.execPath,[module,'ensure',f.root],f.root,{SIGNALGRID_INIT_LOCK_WAIT_MS:'500'});
 assert.equal(r.status,1);assert.match(r.stderr,new RegExp('held by live pid '+process.pid));assert.equal(readFileSync(lock,'utf8'),raw,'a live owner\'s lock is never removed');assert.equal(existsSync(directory),false);
});
check('an init lock whose creator PID was reused (other start time) is taken over',f=>{
 const {module,lock}=uninitialized(f);writeFileSync(lock,JSON.stringify({pid:process.pid,startMs:Date.parse('2026-01-01T00:00:00.000Z')})+'\n');
 const r=run(process.execPath,[module,'ensure',f.root],f.root,{SIGNALGRID_INIT_LOCK_WAIT_MS:'500'});assert.equal(r.status,0,r.stderr);assert.equal(existsSync(lock),false);
});
check('a paused initializer resuming never removes a replacement owner\'s lock',f=>{
 const {module,directory,lock}=uninitialized(f),preload=join(f.parent,'pause-init.cjs'),gate=join(f.parent,'gate');
 // Pause the initializer inside init (its lock is held) until the gate file exists.
 writeFileSync(preload,`const fs=require('node:fs'),m=fs.mkdirSync;fs.mkdirSync=function(p,...r){if(String(p)===process.env.SG_PAUSE_DIR){fs.writeFileSync(process.env.SG_PAUSE_FLAG,'1');while(!fs.existsSync(process.env.SG_PAUSE_GATE))Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,50);}return m.call(this,p,...r)};require('node:module').syncBuiltinESMExports();`);
 // Started through a shell that exits at once, so the paused child is reaped by init, not by this (blocking) process.
 const child={pid:Number(spawnSync('/bin/sh',['-c','"$NODE" "$M" ensure "$R" >/dev/null 2>&1 & echo $!'],{cwd:f.root,encoding:'utf8',env:{PATH:dirname(process.execPath)+':/usr/bin:/bin',NODE:process.execPath,M:module,R:f.root,NODE_OPTIONS:'--require='+preload,SG_PAUSE_DIR:directory,SG_PAUSE_FLAG:join(f.parent,'paused'),SG_PAUSE_GATE:gate,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}}).stdout.trim())};assert.ok(child.pid>0);
 for(let i=0;i<100&&!existsSync(join(f.parent,'paused'));i++)spawnSync('/bin/sleep',['0.1']);
 assert.ok(existsSync(join(f.parent,'paused')),'initializer reached init');
 // Another tick took the lock over meanwhile (created first, so its inode differs from the paused owner's).
 const replacement=JSON.stringify({pid:process.pid,start:'replacement owner'})+'\n';writeFileSync(lock+'.new',replacement);rmSync(lock);renameSync(lock+'.new',lock);
 writeFileSync(gate,'go');
 // Bounded, and a zombie counts as exited: where PID 1 does not reap orphans the finished
 // initializer stays a zombie, `kill -0` keeps succeeding, and an unbounded poll never returns.
 const status=spawnSync('/bin/sh',['-c','i=0; while kill -0 '+child.pid+' 2>/dev/null; do case "$(ps -o stat= -p '+child.pid+' 2>/dev/null)" in Z*) exit 0;; esac; i=$((i+1)); [ "$i" -gt 300 ] && exit 9; sleep 0.1; done']);assert.equal(status.status,0,'the resumed initializer exits within 30s');
 assert.equal(readFileSync(lock,'utf8'),replacement,'the resumed initializer leaves the replacement lock alone');
});
// raise-hold runs only from a shell that holds the tick guard (FD8, kernel-locked), as the real tick does.
function holdRun(f,module,message,extra={}){
 return run('/bin/bash',['-c','set -u\nG="$("$NODE" "$M" tick-guard "$R")" || exit 3\nexec 8<"$G"\n"$NODE" "$M" raise-hold "$R" "$$" "$MSG"\nexit $?\n'],f.root,{NODE:process.execPath,M:module,R:f.root,MSG:message,...extra});
}
check('raise-hold from a caller that does not hold the tick guard publishes nothing',f=>{
 const calls=join(f.parent,'custody-calls'),module=join(f.root,'scripts/lib/lane-attempt-store.mjs');
 writeFileSync(join(f.root,'scripts/lane-deliver.mjs'),`import fs from 'node:fs';fs.appendFileSync(${JSON.stringify(calls)},'push\\n');`);
 const r=run(process.execPath,[module,'raise-hold',f.root,String(process.pid),'original tick shell 4 is still alive; holding'],f.root);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/raise-hold refused: this caller does not hold the tick guard/);
 assert.equal(existsSync(calls),false,'nothing published');assert.equal(readdirSync(run(process.execPath,[module,'path',f.root],f.root).stdout.trim()).some(n=>n.startsWith('tick-hold-')),false,'no intent written');
});
for(const [label,receipt,want] of [['without a receipt is raised again',false,2],['with a receipt whose ref is on origin stays already raised',true,1]])check('a hold notification refused (exit 1) '+label,f=>{
 const calls=join(f.parent,'hold-calls'),bin=join(f.parent,'hold-bin');mkdirSync(bin);
 writeFileSync(join(f.root,'scripts/lane-deliver.mjs'),`import fs from 'node:fs';const a=process.argv.slice(2);fs.appendFileSync(${JSON.stringify(calls)},'call\\n');if(process.env.HOLD_RECEIPT)fs.writeFileSync(a[a.indexOf('--receipt')+1],JSON.stringify({version:1,target:'lane/mac-mail-20261101-010000Z-0123456789ab'})+'\\n');process.exit(Number(process.env.HOLD_RC||0));`);
 writeFileSync(join(bin,'git'),'#!/bin/sh\nif [ "$1" = ls-remote ]; then printf \'%s\\t%s\\n\' 0123456789012345678901234567890123456789 "$4"; exit 0; fi\nexec '+GIT+' "$@"\n',{mode:0o755});
 const module=join(f.root,'scripts/lib/lane-attempt-store.mjs'),env={PATH:bin+':'+dirname(process.execPath)+':/usr/bin:/bin'};
 const first=holdRun(f,module,'original tick shell 1 is still alive; holding',{...env,HOLD_RC:'1',...(receipt?{HOLD_RECEIPT:'1'}:{})});
 assert.equal(first.status,0,first.stderr);assert.match(first.stdout,/written \(lane-deliver exit 1\)/);
 const second=holdRun(f,module,'original tick shell 1 is still alive; holding',{...env,HOLD_RC:'0'});
 assert.equal(second.status,0,second.stderr);assert.equal(readFileSync(calls,'utf8').trim().split('\n').length,want);
 assert.match(second.stdout,want===2?/written \(lane-deliver exit 0\)/:/already raised/);
 if(want===2){const third=holdRun(f,module,'original tick shell 1 is still alive; holding',{...env,HOLD_RC:'0'});assert.match(third.stdout,/ledger unreadable; holding/,'delivered, and no ledger to dedupe on here: held, not resent');assert.equal(readFileSync(calls,'utf8').trim().split('\n').length,2);}
});
for(const [ledger,want] of [['open',1],['resolved',2]])check('a delivered hold hand whose Hub hand is '+ledger+(want===2?' is raised again under a new id':' stays already raised'),f=>{
 const calls=join(f.parent,'hold-calls'),message='original tick shell 1 is still alive; holding',id='tick-hold-'+createHash('sha256').update(message).digest('hex');
 writeFileSync(join(f.root,'scripts/lane-deliver.mjs'),`import fs from 'node:fs';const a=process.argv.slice(2);fs.appendFileSync(${JSON.stringify(calls)},JSON.parse(fs.readFileSync(a[1],'utf8'))[0].id+'\\n');process.exit(0);`);
 const module=join(f.root,'scripts/lib/lane-attempt-store.mjs');
 const first=holdRun(f,module,message);assert.equal(first.status,0,first.stderr);assert.match(first.stdout,/written \(lane-deliver exit 0\)/);
 // The Hub ledger as lane-deliver's fetch leaves it on origin/SignalGrid_Alpha.
 const g=a=>{const r=scratchGit(f.root,a,{env:{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}});assert.equal(r.status,0,r.stderr)};
 mkdirSync(join(f.root,'artifacts/raised-hands'),{recursive:true});writeFileSync(join(f.root,'artifacts/raised-hands',id+'.json'),JSON.stringify({id,status:ledger})+'\n');
 g(['add','artifacts']);g(['commit','-qm','ledger']);g(['update-ref','refs/remotes/origin/SignalGrid_Alpha','HEAD']);
 const second=holdRun(f,module,message);assert.equal(second.status,0,second.stderr);
 const sent=readFileSync(calls,'utf8').trim().split('\n');assert.equal(sent.length,want);
 if(want===2){assert.equal(sent[1],id+'-again-1');assert.match(second.stdout,new RegExp('hand '+id+'-again-1 written'));}else assert.match(second.stdout,/already raised/);
});
check('a re-raised hold hand refused before publication is retried under the same id',f=>{
 const calls=join(f.parent,'reraise-calls'),message='original tick shell 6 is still alive; holding',id='tick-hold-'+createHash('sha256').update(message).digest('hex');
 writeFileSync(join(f.root,'scripts/lane-deliver.mjs'),`import fs from 'node:fs';const a=process.argv.slice(2);fs.appendFileSync(${JSON.stringify(calls)},JSON.parse(fs.readFileSync(a[1],'utf8'))[0].id+'\\n');process.exit(Number(process.env.HOLD_RC||0));`);
 const module=join(f.root,'scripts/lib/lane-attempt-store.mjs');
 assert.match(holdRun(f,module,message).stdout,/written \(lane-deliver exit 0\)/);
 const g=a=>{const r=scratchGit(f.root,a,{env:{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}});assert.equal(r.status,0,r.stderr)};
 mkdirSync(join(f.root,'artifacts/raised-hands'),{recursive:true});writeFileSync(join(f.root,'artifacts/raised-hands',id+'.json'),JSON.stringify({id,status:'resolved'})+'\n');
 g(['add','artifacts']);g(['commit','-qm','ledger']);g(['update-ref','refs/remotes/origin/SignalGrid_Alpha','HEAD']);
 assert.match(holdRun(f,module,message,{HOLD_RC:'1'}).stdout,new RegExp('hand '+id+'-again-1 written \\(lane-deliver exit 1\\)'));
 assert.match(holdRun(f,module,message).stdout,new RegExp('hand '+id+'-again-1 written \\(lane-deliver exit 0\\)'));
 assert.deepEqual(readFileSync(calls,'utf8').trim().split('\n'),[id,id+'-again-1',id+'-again-1']);
});
check('a delivered hold hand with an unreadable Hub ledger says so and holds',f=>{
 const calls=join(f.parent,'unknown-calls'),message='original tick shell 3 is still alive; holding';
 writeFileSync(join(f.root,'scripts/lane-deliver.mjs'),`import fs from 'node:fs';fs.appendFileSync(${JSON.stringify(calls)},'push\\n');`);
 const module=join(f.root,'scripts/lib/lane-attempt-store.mjs');
 assert.match(holdRun(f,module,message).stdout,/written \(lane-deliver exit 0\)/);
 const second=holdRun(f,module,message); // no origin/SignalGrid_Alpha: the ledger cannot be read
 assert.equal(second.status,0,second.stderr);assert.match(second.stdout,/ledger unreadable; holding/);assert.equal(readFileSync(calls,'utf8').trim().split('\n').length,1);
});
check('two concurrent raise-holds publish exactly one hold hand (the second cannot take the guard)',f=>{
 const calls=join(f.parent,'race-calls'),bin=join(f.parent,'race-bin'),message='original tick shell 1 is still alive; holding';mkdirSync(bin);
 // A's delivery writes its receipt, then is mid-push for 4 s; origin shows no ref yet.
 writeFileSync(join(f.root,'scripts/lane-deliver.mjs'),`import fs from 'node:fs';const a=process.argv.slice(2);fs.writeFileSync(a[a.indexOf('--receipt')+1],JSON.stringify({version:1,target:'lane/mac-mail-20261101-010000Z-0123456789ab'})+'\\n',{flag:'wx'});Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,4000);fs.appendFileSync(${JSON.stringify(calls)},'push\\n');`);
 writeFileSync(join(bin,'git'),'#!/bin/sh\nif [ "$1" = ls-remote ]; then exit 0; fi\nexec '+GIT+' "$@"\n',{mode:0o755});
 const module=join(f.root,'scripts/lib/lane-attempt-store.mjs'),env={PATH:bin+':'+dirname(process.execPath)+':/usr/bin:/bin',NODE:process.execPath,M:module,R:f.root,MSG:message,OUT:join(f.parent,'a.out')};
 const one='G="$("$NODE" "$M" tick-guard "$R")" || exit 3; exec 8<"$G"; "$NODE" "$M" raise-hold "$R" "$$" "$MSG"; exit $?';
 const both=bashNoRc(['-c','bash -c \''+one+'\' > "$OUT" 2>&1 & a=$!; sleep 1.5; bash -c \''+one+'\'; wait $a'],{cwd:f.root,encoding:'utf8',env,timeout:30000});
 assert.equal(both.status,0,both.stderr);assert.match(both.stdout,/raise-hold refused: this caller does not hold the tick guard/);
 assert.equal(readFileSync(calls,'utf8').trim().split('\n').length,1,'exactly one publication');assert.match(readFileSync(join(f.parent,'a.out'),'utf8'),/written \(lane-deliver exit 0\)/);
});
check('a hold whose writer is alive with a recorded start later than its current one (clock stepped back) stays held',f=>{
 const calls=join(f.parent,'back-calls'),message='original tick shell 5 is still alive; holding',id='tick-hold-'+createHash('sha256').update(message).digest('hex');
 writeFileSync(join(f.root,'scripts/lane-deliver.mjs'),`import fs from 'node:fs';fs.appendFileSync(${JSON.stringify(calls)},'push\\n');`);
 const module=join(f.root,'scripts/lib/lane-attempt-store.mjs'),records=run(process.execPath,[module,'path',f.root],f.root).stdout.trim();
 writeFileSync(join(records,id+'.attempt.json'),JSON.stringify({state:'attempted; pending exact readback',receipt:join(records,id+'.submission.json'),cause:message,handId:id,writer:{pid:process.pid,startMs:Date.parse('2099-01-01T00:00:00.000Z')}})+'\n');
 const r=holdRun(f,module,message);assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/already raised \(its delivery may still be running\)/);
 assert.equal(existsSync(calls),false,'no re-raise while the writer may still run');
});
check('a hold delivery killed before its exit (writer dead, no receipt) is raised again',f=>{
 const calls=join(f.parent,'killed-calls'),message='original tick shell 2 is still alive; holding',id='tick-hold-'+createHash('sha256').update(message).digest('hex');
 writeFileSync(join(f.root,'scripts/lane-deliver.mjs'),`import fs from 'node:fs';fs.appendFileSync(${JSON.stringify(calls)},'push\\n');`);
 const module=join(f.root,'scripts/lib/lane-attempt-store.mjs'),records=run(process.execPath,[module,'path',f.root],f.root).stdout.trim(),dead=run('/usr/bin/true',[],f.root);
 writeFileSync(join(records,id+'.attempt.json'),JSON.stringify({state:'attempted; pending exact readback',receipt:join(records,id+'.submission.json'),cause:message,handId:id,writer:{pid:dead.pid,startMs:0}})+'\n');
 const r=holdRun(f,module,message);assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/written/);
 assert.equal(readFileSync(calls,'utf8').trim().split('\n').length,1);assert.ok(existsSync(join(records,'refused',id+'.refused-1.attempt.json')),'the killed attempt is kept aside');
});
for(const [label,marker,target] of [['a resumed archival whose target already holds other content holds and deletes nothing',null,'other bytes\n'],['an unreadable archival marker is a named hold','{',null]])check(label,f=>{
 const module=join(f.root,'scripts/lib/lane-attempt-store.mjs'),records=run(process.execPath,[module,'path',f.root],f.root).stdout.trim(),id='repair-build-'+'c'.repeat(64);
 mkdirSync(join(records,'refused'),{recursive:true});writeFileSync(join(records,id+'.attempt.json'),'source bytes\n');
 if(target)writeFileSync(join(records,'refused',id+'.refused-1.attempt.json'),target);
 writeFileSync(join(records,'refused',id+'.archiving'),marker??JSON.stringify({name:id,n:1,files:[id+'.attempt.json']})+'\n');
 const r=run(process.execPath,[module,'retry-refused',f.root,records,'repair-build-'+'d'.repeat(64),'1','move'],f.root);
 assert.equal(r.status,1);assert.match(r.stderr,target?/conflicts: refused target exists with other content/:/archival marker refused\/.+\.archiving is unreadable/);
 assert.equal(readFileSync(join(records,id+'.attempt.json'),'utf8'),'source bytes\n','nothing deleted');assert.ok(existsSync(join(records,'refused',id+'.archiving')),'the marker stays');
});
for(const [exit,want] of [['0',''],['1','refused:repair-build-'+'e'.repeat(64)+' x4']])check('a capped cause whose attempt exit is '+exit+(exit==='0'?' is cleared from RESULT':' is still reported'),f=>{
 const module=join(f.root,'scripts/lib/lane-attempt-store.mjs'),records=run(process.execPath,[module,'path',f.root],f.root).stdout.trim(),id='repair-build-'+'e'.repeat(64);
 mkdirSync(join(records,'refused'),{recursive:true});writeFileSync(join(records,'refused',id+'.capped'),'4\n');writeFileSync(join(records,id+'.exit'),exit+'\n');
 const r=run(process.execPath,[module,'capped',f.root,records],f.root);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout.trim(),want);
 assert.equal(existsSync(join(records,'refused',id+'.capped-cleared-1')),exit==='0');
});
check('a store directory left without its marker is held, never reset',f=>{
 const module=join(f.root,'scripts/lib/lane-attempt-store.mjs');
 const directory=run(process.execPath,[module,'path',f.root],f.root).stdout.trim();assert.ok(directory);
 rmSync(directory+'.json');const before=readdirSync(directory).sort();
 const r=run(process.execPath,[module,'ensure',f.linked],f.linked);
 assert.equal(r.status,1);assert.match(r.stderr,/exists without its marker/);assert.ok(r.stderr.includes(directory),'the hold names the path');
 assert.deepEqual(readdirSync(directory).sort(),before);assert.equal(existsSync(directory+'.json'),false,'no automatic reset');
});
for(const kind of ['missing-marker','corrupt-marker','missing-directory','replaced-directory','symlink-marker','hardlinked-marker','double-init'])check('shared record store refuses '+kind,f=>{
 const module=join(f.root,'scripts/lib/lane-attempt-store.mjs');
 const observed=run(process.execPath,[module,'path',f.root],f.root);assert.equal(observed.status,0,observed.stderr);
 const directory=observed.stdout.trim(),marker=directory+'.json',original=readFileSync(marker);
 if(kind==='missing-marker')rmSync(marker);
 if(kind==='corrupt-marker')writeFileSync(marker,'{');
 if(kind==='missing-directory')rmSync(directory,{recursive:true});
 if(kind==='replaced-directory'){renameSync(directory,directory+'.preserved');mkdirSync(directory);}
 if(kind==='symlink-marker'){renameSync(marker,marker+'.preserved');symlinkSync(marker+'.preserved',marker);}
 if(kind==='hardlinked-marker')linkSync(marker,marker+'.alias');
 const response=run(process.execPath,[module,kind==='double-init'?'init':'path',f.linked],f.linked);
 assert.equal(response.status,1,'damaged/existing state cannot initialize itself: '+response.stdout);
 assert.match(response.stderr,/READBACK ONLY/);
 if(kind==='missing-directory')assert.equal(existsSync(directory),false,'read path must not recreate lost state');
 if(kind==='double-init')assert.deepEqual(readFileSync(marker),original,'second init must preserve the original marker');
});
{
 const f=setup();let child,closed;
 try {
  const tick=readFileSync(join(ROOT,'scripts/mac/lane-tick.sh'),'utf8');
  const start=tick.indexOf('# ── one tick at a time'),end=tick.indexOf('# An UNCHANGED tick',start);assert.ok(start>=0&&end>start);
  const observed=run(process.execPath,[join(f.root,'scripts/lib/lane-attempt-store.mjs'),'path',f.root],f.root);assert.equal(observed.status,0,observed.stderr);
  const prefix=`set -u\nDRY=1\nREPO_ROOT="$FIXTURE_CHECKOUT"\nRECORD_DIR=${q(observed.stdout.trim())}\nsay(){ printf '%s\\n' "$1"; }\n${tick.slice(start,end)}`;
  const one=join(f.parent,'tmp-one'),two=join(f.parent,'tmp-two');mkdirSync(one);mkdirSync(two);
  const ownerScript=join(f.parent,'live-lock-owner.sh'),contenderScript=join(f.parent,'live-lock-contender.sh');
  writeFileSync(ownerScript,prefix+"printf 'OWNED_LOCK_READY\\n'\nread -r release\n",{flag:'wx',mode:0o600});
  writeFileSync(contenderScript,prefix+"printf 'SECOND_ACQUIRED\\n'\n",{flag:'wx',mode:0o600});
  child=spawn('/bin/bash',[ownerScript],{cwd:f.root,env:{PATH:dirname(process.execPath)+':/usr/bin:/bin',TMPDIR:one,FIXTURE_CHECKOUT:f.root},stdio:['pipe','pipe','pipe']});
  closed=new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',code=>resolve(code));});
  await new Promise((resolve,reject)=>{let text='';child.stdout.on('data',bytes=>{text+=bytes;if(text.includes('OWNED_LOCK_READY'))resolve();});child.on('error',reject);child.on('exit',code=>reject(Error('original owned lock child exited before readiness: '+code)));});
  const other=run('/bin/bash',[contenderScript],f.linked,{TMPDIR:two,FIXTURE_CHECKOUT:f.linked});
  assert.equal(other.status,0,other.stderr);assert.match(other.stdout,/another tick/);assert.doesNotMatch(other.stdout,/SECOND_ACQUIRED/);
  child.stdin.end('release\n');assert.equal(await closed,0,'original owned lock child must complete normally');
  passed++;console.log('PASS primary and linked tick with distinct TMPDIR share one actual live lock');
 } catch(error){failed++;console.error('FAIL shared live tick lock: '+error.message);}
 finally {if(child&&!child.stdin.destroyed)child.stdin.end('release\n');if(closed)await closed;rmSync(f.parent,{recursive:true,force:true});}
}

// Real FD8 ownership regressions use only the disposable linked checkouts above.
// The separate host suite supplies local heavyweight admission. These metadata
// fixtures do not claim provider containment, host admission, or network denial.
function leaseTree(path) {
 let rootStat;
 try { rootStat=lstatSync(path); } catch(error) {
  if(error.code==='ENOENT'||error.code==='ENOTDIR')return null;
  throw error;
 }
 // A broken root symlink is present metadata; never follow it or call it absent.
 const entries=[];
 const sameFile=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.mode===b.mode&&a.nlink===b.nlink&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
 function visit(p,relative,known=null){const s=known??lstatSync(p),row={path:relative,dev:s.dev,ino:s.ino,mode:s.mode,nlink:s.nlink};
  if(s.isFile()){
   const fd=openSync(p,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
   try{
    const opened=fstatSync(fd);
    if(!opened.isFile()||!sameFile(s,opened))throw Error('lease snapshot file identity changed before read');
    const raw=readFileSync(fd),after=fstatSync(fd);
    if(raw.length!==opened.size||!sameFile(opened,after)||!sameFile(after,lstatSync(p)))throw Error('lease snapshot file binding changed during read');
    row.bytes=raw.toString('hex');
   }finally{closeSync(fd);}
  }
  else if(s.isDirectory())for(const name of readdirSync(p).sort())visit(join(p,name),relative+'/'+name);
  entries.push(row);
 }
 visit(path,'.',rootStat);return entries;
}
function leaseContext(f){
 const module=join(f.root,'scripts/lib/lane-attempt-store.mjs');
 const found=run(process.execPath,[module,'path',f.root],f.root);assert.equal(found.status,0,found.stderr);
 const store=found.stdout.trim(),guard=join(store,'tick.guard'),slot=join(store,'tick.slot.json');
 const source=readFileSync(join(ROOT,'scripts/mac/lane-tick.sh'),'utf8');
 const a=source.indexOf('# ── one tick at a time'),b=source.indexOf('# An UNCHANGED tick',a);assert.ok(a>=0&&b>a);
 const preload=join(f.parent,'ownership-gate.cjs');
 // Instrument the existing owned write gates and, only for named P7 cases,
 // the observed stat metadata boundary. Filesystem I/O, kernel flock and child
 // waits remain real; synthetic device values are not a live-volume observation.
 writeFileSync(preload,`const fs=require('node:fs'),open=fs.openSync,write=fs.writeFileSync,close=fs.closeSync,stat=fs.fstatSync,named=fs.lstatSync,cp=require('node:child_process'),spawn=cp.spawnSync;
 const store=process.env.TICK_TEST_STORE+'/',mode=process.env.TICK_TEST_GATE_MODE;
 const directory=process.env.TICK_TEST_STORE,guard=directory+'/tick.guard',identity=process.env.TICK_TEST_IDENTITY,watched=new Set();
 let replaced=false,announced=false;
 const acquiring=process.argv[2]==='tick-acquire';
 function announce(event){if(!announced){announced=true;fs.writeSync(4,JSON.stringify({event})+'\\n')}}
 function otherDevice(st){st.dev+=1;return st}
 // Synthetic metadata ONLY at the actual fs boundary. The actual guard consumer,
 // canonical files, inherited FD and kernel flock/child waits remain real.
 fs.fstatSync=function(fd,...v){const st=Reflect.apply(stat,this,[fd,...v]);
  if(acquiring&&identity==='fd-device'&&fd===8){announce('FD8_DEVICE_MISMATCH');return otherDevice(st)}
  return replaced&&watched.has(fd)?otherDevice(st):st};
 fs.lstatSync=function(p,...v){const st=Reflect.apply(named,this,[p,...v]);return replaced&&(p===directory||p===guard)?otherDevice(st):st};
 cp.spawnSync=function(bin,args,...v){const result=Reflect.apply(spawn,this,[bin,args,...v]);
  if(acquiring&&identity==='same-run-device'&&bin==='perl'&&args?.[0]==='-MFcntl=:flock'&&result.status===0&&!replaced){replaced=true;announce('CURRENT_DEVICE_REPLACED')}
  return result};
 function gate(p){if(typeof p!=='string'||!p.startsWith(store)||!mode)return;
  if(mode==='owner'&&!/^tick-[0-9a-f]{32}\\.opened\\.json$/.test(p.slice(store.length)))return;
  try{const fd=open(process.env.TICK_TEST_GATE_USED,'wx',0o600);close(fd)}catch(e){if(e.code==='EEXIST')return;throw e}
  fs.writeSync(4,JSON.stringify({event:mode==='owner'?'BEFORE_OWNER':'BEFORE_SLOT',path:p})+'\\n');
  const c=Buffer.alloc(1);while(true){if(!fs.readSync(0,c,0,1,null))throw Error('fixture acquisition gate closed');if(c[0]===10)break;}
 }
 const denied=process.env.TICK_TEST_DENY_STORE;
 function deny(p){if(typeof p==='string'&&p.startsWith(store)&&denied&&fs.existsSync(denied)){const e=Error("EACCES: permission denied, '"+p+"'");e.code='EACCES';throw e}}
 for(const n of ['renameSync','unlinkSync','linkSync','mkdirSync','appendFileSync','copyFileSync','symlinkSync']){const o=fs[n];fs[n]=function(...v){deny(v[0]);if(n==='renameSync'||n==='linkSync'||n==='copyFileSync')deny(v[1]);return Reflect.apply(o,this,v)}}
 fs.openSync=function(...v){const f=v[1],w=typeof f==='number'?Boolean(f&(fs.constants.O_WRONLY|fs.constants.O_RDWR|fs.constants.O_CREAT)):/[wa+]/.test(String(f));if(w){gate(v[0]);deny(v[0])}const fd=Reflect.apply(open,this,v);if(v[0]===guard)watched.add(fd);return fd};
 fs.closeSync=function(fd,...v){watched.delete(fd);return Reflect.apply(close,this,[fd,...v])};
 fs.writeFileSync=function(...v){gate(v[0]);deny(v[0]);return Reflect.apply(write,this,v)};
 require('node:module').syncBuiltinESMExports();\n`);
 const children=[];
 function start(label,{checkout=f.root,gate='',pre='',detached=false,dry=1,tz=null,pathPrefix='',identity=''}={}){
  const temp=join(f.parent,label+'-tmp');mkdirSync(temp);
  const script=`set -u\nDRY=${dry}\nREPO_ROOT="$FIXTURE_CHECKOUT"\nRECORD_DIR="$TICK_TEST_STORE"\nsay(){ printf '%s\\n' "$1"; }\n${source.slice(a,b)}\n${pre}\nprintf '{"event":"ENTER"}\\n' >&4\nread -r release\nexit 0\n`;
  const env={PATH:pathPrefix+dirname(process.execPath)+':/usr/bin:/bin',HOME:f.parent,TMPDIR:temp,...(tz?{TZ:tz}:{}),
   GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',FIXTURE_CHECKOUT:checkout,
   TICK_TEST_STORE:store,TICK_TEST_IDENTITY:identity,TICK_TEST_GATE_MODE:gate,TICK_TEST_GATE_USED:join(f.parent,label+'-gate-used'),TICK_TEST_DENY_STORE:join(f.parent,'deny-store'),
   NODE_OPTIONS:'--require='+preload};
  // Match the real launchd entry and the independent subprocess acceptance:
  // Bash reads a file, so command substitution retains the original shell PPID.
  const scriptFile=join(f.parent,label+'-tick-lock.sh');writeFileSync(scriptFile,script,{flag:'wx',mode:0o600});
  const child=spawn('/bin/bash',[scriptFile],{cwd:checkout,env,detached,stdio:['pipe','pipe','pipe','ignore','pipe']});
  const state={child,events:[],pending:[],stdout:'',stderr:'',result:null,label,trace:[]};children.push(state);
  // Failure-only fixture diagnostics distinguish direct exit from all-stdio close.
  // Keep the existing close handle, event deadline and every ownership assertion.
  const began=Date.now(),trace=(event,detail={})=>{if(state.trace.length<32)state.trace.push({event,ms:Date.now()-began,...detail})};
  child.on('spawn',()=>trace('spawn',{pid:child.pid}));
  child.on('exit',(code,signal)=>trace('exit',{code,signal}));
  for(const [name,stream]of [['stdout',child.stdout],['stderr',child.stderr],['event-fd4',child.stdio[4]]]){
   stream.on('end',()=>trace(name+'-end'));stream.on('close',()=>trace(name+'-close'));
  }
  state.closed=new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',(code,signal)=>{
   trace('close',{code,signal});state.result={code,signal};for(const waiter of state.pending.splice(0))waiter({event:'CLOSED',code,signal});resolve(state.result);
  });});
  child.stdout.on('data',bytes=>{state.stdout+=bytes});child.stderr.on('data',bytes=>{state.stderr+=bytes});
  let buffer='';child.stdio[4].on('data',bytes=>{buffer+=bytes;let at;
   while((at=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,at);buffer=buffer.slice(at+1);const event=JSON.parse(line);trace('fixture-event',{detail:event});
    if(state.pending.length)state.pending.shift()(event);else state.events.push(event);
   }
  });
  state.next=()=>{if(state.events.length)return Promise.resolve(state.events.shift());if(state.result)return Promise.resolve({event:'CLOSED',...state.result});
   return new Promise((resolve,reject)=>{let done=false;const timer=setTimeout(()=>{if(!done){done=true;reject(Error('original fixture event not obtained: '+label));}},20000);
    state.pending.push(event=>{if(!done){done=true;clearTimeout(timer);resolve(event)}});
   });};
  state.resume=()=>{if(!child.stdin.destroyed)child.stdin.write('continue\n')};
  return state;
 }
 return {store,guard,slot,children,start,
  state:()=>JSON.parse(readFileSync(slot,'utf8')).state,
  kernelAvailable:()=>{const r=run('/usr/bin/perl',['-MFcntl=:flock','-e','open(my $f,"<",$ARGV[0]) or die $!; exit(flock($f,LOCK_EX|LOCK_NB)?0:17);',guard],f.root);assert.equal(r.status,0,r.stderr)},
  async cleanup(){
   try{chmodSync(store,0o700);}catch(error){if(error.code!=='ENOENT')throw error;}
   for(const item of children)if(!item.child.stdin.destroyed)item.child.stdin.end('continue\n'.repeat(4));
   // Original close handles include stdio completion. No PID probing, detached
   // replacement, timeout cleanup claim, forced signal, or unknown replay.
   await Promise.all(children.map(item=>item.closed));
  }
 };
}
async function leaseControl(label,verify){
 const f=setup();let c;
 try{c=leaseContext(f);await verify(f,c);passed++;console.log('PASS '+label)}
 catch(error){failed++;console.error('FAIL '+label+': '+error.message);if(c)for(const item of c.children){
  console.error('OWN fixture child '+JSON.stringify({label:item.label,pid:item.child.pid,exitCode:item.child.exitCode,signalCode:item.child.signalCode,close:item.result,trace:item.trace,pendingEvents:item.events,pendingWaiters:item.pending.length}));
  console.error('OWN '+item.label+' stdout:\n'+item.stdout+'\nOWN '+item.label+' stderr:\n'+item.stderr);
 }}
 finally{if(c)await c.cleanup();rmSync(f.parent,{recursive:true,force:true})}
}
// P7: observed cross-device identity must fail at the REAL acquireTick consumer,
// before any slot/owner write. No alternate volume, mount or OS policy is changed.
await leaseControl('live inherited FD device mismatch refuses before tick ownership writes',async(f,c)=>{
 const before=leaseTree(c.store),a=c.start('fd-device',{identity:'fd-device'});
 assert.equal((await a.next()).event,'FD8_DEVICE_MISMATCH','the actual FD8 stat boundary was reached');
 assert.equal((await a.next()).event,'CLOSED','an inode collision must not enter the tick');
 assert.notEqual((await a.closed).code,0);
 assert.match(a.stderr,/FD8 is not the original tick guard/);
 assert.equal(c.state(),'READY');assert.deepEqual(leaseTree(c.store),before);c.kernelAvailable();
});
await leaseControl('same-run canonical device replacement refuses after the real kernel probe before writes',async(f,c)=>{
 const before=leaseTree(c.store),a=c.start('same-run-device',{identity:'same-run-device'});
 assert.equal((await a.next()).event,'CURRENT_DEVICE_REPLACED','the real kernel probe completed before synthetic replacement');
 assert.equal((await a.next()).event,'CLOSED','same-run replacement must not enter the tick');
 assert.notEqual((await a.closed).code,0);
 assert.match(a.stderr,/original tick store or guard was replaced/);
 assert.equal(c.state(),'READY');assert.deepEqual(leaseTree(c.store),before);c.kernelAvailable();
});
await leaseControl('persisted pre-reboot device values admit an actual current FD and retain marker bytes',async(f,c)=>{
 const marker=c.store+'.json',guard=join(c.store,'tick.guard.json');
 for(const path of [marker,guard,c.slot]){
  const value=JSON.parse(readFileSync(path,'utf8'));
  if(path===marker)value.dev+=1;else{value.store.dev+=1;value.guard.dev+=1}
  chmodSync(path,0o600);writeFileSync(path,JSON.stringify(value)+'\n');
 }
 const markerBytes=readFileSync(marker),guardBytes=readFileSync(guard);
 const a=c.start('pre-reboot-markers');assert.equal((await a.next()).event,'ENTER');assert.equal(c.state(),'OPEN');
 a.resume();assert.equal((await a.closed).code,0);assert.equal(c.state(),'CLOSED');
 assert.deepEqual(readFileSync(marker),markerBytes);assert.deepEqual(readFileSync(guard),guardBytes);c.kernelAvailable();
});

await leaseControl('actual FD8 excludes another checkout before the first ownership write',async(f,c)=>{
 const a=c.start('startup-A',{gate:'slot'});assert.equal((await a.next()).event,'BEFORE_SLOT');assert.equal(c.state(),'READY');
 const original=leaseTree(c.store),b=c.start('startup-B',{checkout:f.linked});assert.equal((await b.next()).event,'CLOSED');await b.closed;
 assert.deepEqual(leaseTree(c.store),original);a.resume();assert.equal((await a.next()).event,'ENTER');a.resume();assert.equal((await a.closed).code,0);assert.equal(c.state(),'CLOSED');
});
// A hold writes only its own hand record (tick-hold-*); everything else is untouched.
const held=t=>t.filter(e=>e.path!=='.'&&!e.path.startsWith('./tick-hold-'));
function rewriteOwner(c,open,changes){
 const ownerPath=join(c.store,'tick-'+open.token+'.opened.json'),owner={...JSON.parse(readFileSync(ownerPath,'utf8')),...changes};
 for(const k of Object.keys(changes))if(changes[k]===undefined)delete owner[k];
 const raw=JSON.stringify(owner)+'\n';writeFileSync(ownerPath,raw);
 writeFileSync(c.slot,JSON.stringify({...open,shellPid:owner.shellPid,openedSha256:createHash('sha256').update(raw).digest('hex')})+'\n');
}
// Owner order 2026-11-01: the next tick holding the kernel guard recovers on its own.
async function recovers(c,b,abandoned){
 assert.equal((await b.next()).event,'ENTER','the next tick must start work');assert.match(b.stdout,/recovered:/);
 if(abandoned){const t=JSON.parse(readFileSync(join(c.store,'tick-'+abandoned+'.terminal.json'),'utf8'));assert.equal(t.state,'ABANDONED');assert.equal(t.exitTrapStatus,null);}
 b.resume();assert.equal((await b.closed).code,0);assert.equal(c.state(),'CLOSED');
}
await leaseControl('preexisting legacy tick lock with a dead PID is renamed aside and the tick proceeds',async(f,c)=>{
 const old=join(c.store,'tick.lock');mkdirSync(old);
 const dead=run('/usr/bin/true',[],f.root);assert.equal(dead.status,0,dead.stderr);writeFileSync(join(old,'pid'),String(dead.pid)+'\n');
 const before=readFileSync(join(old,'pid'));
 await recovers(c,c.start('legacy-dead'),null);
 assert.equal(existsSync(old),false);const aside=readdirSync(c.store).filter(n=>n.startsWith('tick.lock.abandoned-'));assert.equal(aside.length,1,'kept aside, never deleted');
 assert.deepEqual(readFileSync(join(c.store,aside[0],'pid')),before);
});
await leaseControl('a hold hand written against a READY slot does not block the tick once the legacy holder is gone',async(f,c)=>{
 const holder=spawn('/bin/sleep',['300'],{stdio:'ignore'});
 try {
  const old=join(c.store,'tick.lock');mkdirSync(old);writeFileSync(join(old,'pid'),String(holder.pid)+'\n');
  const b=c.start('ready-hold',{dry:0});assert.equal((await b.next()).event,'CLOSED');await b.closed;assert.match(b.stdout,/hand tick-hold-[a-f0-9]{64} written/);
  assert.equal(c.state(),'READY');assert.ok(readdirSync(c.store).some(n=>n.startsWith('tick-hold-')));
 } finally { holder.kill('SIGKILL'); }
 if(holder.exitCode===null&&holder.signalCode===null)await new Promise(r=>holder.on('exit',r));
 await recovers(c,c.start('ready-after'),null);
});
await leaseControl('a raise-hold that throws reports its reason on the hold line',async(f,c)=>{
 const old=join(c.store,'tick.lock');mkdirSync(old);writeFileSync(join(old,'pid'),String(process.pid)+'\n');
 mkdirSync(join(c.store,'refused'));writeFileSync(join(c.store,'refused','x.archiving'),'{'); // raise-hold's archival resume throws on this
 const b=c.start('hold-throws',{dry:0});assert.equal((await b.next()).event,'CLOSED');await b.closed;
 assert.match(b.stdout,/RAISED HAND: tick recovery holding; .*archival marker refused\/x\.archiving is unreadable/);
});
await leaseControl('a dry-run hold says what it would raise and starts no delivery',async(f,c)=>{
 const old=join(c.store,'tick.lock');mkdirSync(old);writeFileSync(join(old,'pid'),String(process.pid)+'\n');
 const b=c.start('dry-hold');assert.equal((await b.next()).event,'CLOSED');await b.closed;
 assert.match(b.stdout,/dry-run: would raise a hand: tick recovery holding/);assert.doesNotMatch(b.stdout,/hand tick-hold-/);
 assert.equal(readdirSync(c.store).some(n=>n.startsWith('tick-hold-')),false,'no hand record, no delivery child, under --dry-run');
});
// A READY slot refuses only token-bound owner evidence; a hold notice is not an owner.
for(const [kind,enters] of [['tick-'+'a'.repeat(32)+'.terminal.json',false],['tick-'+'b'.repeat(32)+'.opened.json',false],['tick-hold-'+'c'.repeat(64)+'.attempt.json',true]])await leaseControl('a READY slot beside '+kind.replace(/[a-f0-9]{32,64}/,'<id>')+(enters?' admits the tick':' is refused'),async(f,c)=>{
 writeFileSync(join(c.store,kind),'{"stray":true}\n',{mode:0o600});
 const b=c.start('ready-'+kind.slice(0,12));const event=(await b.next()).event;
 if(enters){assert.equal(event,'ENTER');b.resume();assert.equal((await b.closed).code,0);}
 else{assert.equal(event,'CLOSED');await b.closed;assert.match(b.stdout+b.stderr,/READY tick slot has earlier owner evidence/);assert.equal(c.state(),'READY');}
});
// No positive evidence the holder is gone (live, missing or corrupt PID): held untouched.
for(const kind of ['live','missing','corrupt'])await leaseControl('preexisting legacy tick lock with a '+kind+' PID stays held',async(f,c)=>{
 const old=join(c.store,'tick.lock');mkdirSync(old);
 if(kind==='live')writeFileSync(join(old,'pid'),String(process.pid)+'\n');
 if(kind==='corrupt')writeFileSync(join(old,'pid'),'not-a-pid\n');
 const original=leaseTree(c.store),b=c.start('legacy-'+kind);assert.equal((await b.next()).event,'CLOSED');await b.closed;
 assert.deepEqual(held(leaseTree(c.store)),held(original),'a lock without positive evidence of a dead holder is never moved');
});
await leaseControl('a live PID whose start time differs from the recorded one is a reused PID: recovered',async(f,c)=>{
 const a=c.start('reuse-A');assert.equal((await a.next()).event,'ENTER');const open=JSON.parse(readFileSync(c.slot,'utf8'));
 assert.match(JSON.parse(readFileSync(join(c.store,'tick-'+open.token+'.opened.json'),'utf8')).shellStart,/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.000Z$/,'the owner record names its shell start time as a UTC instant');
 assert.equal(a.child.kill('SIGKILL'),true);await a.closed;
 rewriteOwner(c,open,{shellPid:process.pid,shellStart:'2026-01-01T00:00:00.000Z',pgid:undefined}); // a live process that started later than the one recorded
 c.kernelAvailable();await recovers(c,c.start('reuse-B'),open.token);
});
await leaseControl('a live PID with the recorded start time holds (recorded under UTC, checked under Asia/Tokyo) and raises a hand naming it',async(f,c)=>{
 const a=c.start('same-A');assert.equal((await a.next()).event,'ENTER');const open=JSON.parse(readFileSync(c.slot,'utf8'));
 assert.equal(a.child.kill('SIGKILL'),true);await a.closed;
 const start=isoStartOf(process.pid);
 rewriteOwner(c,open,{shellPid:process.pid,shellStart:start,pgid:undefined});
 c.kernelAvailable();const original=leaseTree(c.store),b=c.start('same-B',{dry:0,tz:'Asia/Tokyo'});assert.equal((await b.next()).event,'CLOSED');await b.closed;
 assert.match(b.stdout+b.stderr,/still alive; holding/);assert.match(b.stdout,/RAISED HAND: tick recovery holding; hand tick-hold-[a-f0-9]{64} written/);
 assert.deepEqual(held(leaseTree(c.store)),held(original),'the live original is never finalized');assert.equal(c.state(),'OPEN');
 const ops=readdirSync(c.store).filter(n=>/^tick-hold-[a-f0-9]{64}\.ops\.json$/.test(n));assert.equal(ops.length,1,'exactly one hand record for the held cause');
 const op=JSON.parse(readFileSync(join(c.store,ops[0]),'utf8'))[0];assert.equal(op.op,'raise');assert.ok(op.blocked.includes(String(process.pid))&&op.blocked.includes(start),'the hand names the PID and its start time');
 // This fixture has no lane-deliver, so the hand's delivery exits 1 before any receipt: published
 // nothing, so the next hold raises it again (shared retry rule), keeping the first aside.
 const again=c.start('same-C',{dry:0,tz:'Asia/Tokyo'});assert.equal((await again.next()).event,'CLOSED');await again.closed;
 assert.match(again.stdout,/hand tick-hold-[a-f0-9]{64} written \(lane-deliver exit 1\)/);
 assert.ok(existsSync(join(c.store,'refused',ops[0].replace('.ops.json','.refused-1.attempt.json'))),'the refused first hand is kept aside');
});
await leaseControl('a tick recorded under America/Los_Angeles and checked under UTC still holds while its shell lives',async(f,c)=>{
 // A releases the kernel guard but its shell stays alive: only the recorded start tells it apart.
 const a=c.start('la-A',{tz:'America/Los_Angeles',pre:'exec 8<&-'});assert.equal((await a.next()).event,'ENTER');
 const owner=JSON.parse(readFileSync(join(c.store,'tick-'+JSON.parse(readFileSync(c.slot,'utf8')).token+'.opened.json'),'utf8'));
 assert.equal(owner.shellStart,isoStartOf(owner.shellPid),'recorded as the true UTC instant, whatever the tick TZ');
 const original=leaseTree(c.store),b=c.start('la-B',{tz:'UTC0'});assert.equal((await b.next()).event,'CLOSED');await b.closed;
 assert.match(b.stdout+b.stderr,/still alive; holding/);assert.deepEqual(held(leaseTree(c.store)),held(original));
 a.resume();await a.closed;
});
await leaseControl('a live PID whose recorded start is later than its current one (clock stepped back) holds',async(f,c)=>{
 const a=c.start('back-A');assert.equal((await a.next()).event,'ENTER');const open=JSON.parse(readFileSync(c.slot,'utf8'));
 assert.equal(a.child.kill('SIGKILL'),true);await a.closed;
 rewriteOwner(c,open,{shellPid:process.pid,shellStart:'2099-01-01T00:00:00.000Z',pgid:undefined});
 c.kernelAvailable();const original=leaseTree(c.store),b=c.start('back-B');assert.equal((await b.next()).event,'CLOSED');await b.closed;
 assert.match(b.stdout+b.stderr,/still alive; holding/);assert.deepEqual(held(leaseTree(c.store)),held(original));
});
await leaseControl('a process-table line that does not parse holds recovery',async(f,c)=>{
 const a=c.start('ps-A');assert.equal((await a.next()).event,'ENTER');assert.equal(a.child.kill('SIGKILL'),true);await a.closed;
 const bin=join(f.parent,'fake-ps');mkdirSync(bin);writeFileSync(join(bin,'ps'),'#!/bin/sh\nif [ "$1" = -eo ]; then echo "  1 1 garbage Authorization: Bearer SECRET-ps-line"; exit 0; fi\nexec /bin/ps "$@"\n',{mode:0o755});
 c.kernelAvailable();const original=leaseTree(c.store),b=c.start('ps-B',{pathPrefix:bin+':'});assert.equal((await b.next()).event,'CLOSED');await b.closed;
 assert.match(b.stdout+b.stderr,/unparseable.*holding/);assert.doesNotMatch(b.stdout+b.stderr,/SECRET-ps-line|Bearer/,'the unparseable line is never echoed');assert.deepEqual(held(leaseTree(c.store)),held(original));
});
await leaseControl('an invalid recorded start time degrades to PID-only liveness instead of stopping the tick',async(f,c)=>{
 const a=c.start('badstart-A');assert.equal((await a.next()).event,'ENTER');const open=JSON.parse(readFileSync(c.slot,'utf8'));
 assert.equal(a.child.kill('SIGKILL'),true);await a.closed;
 rewriteOwner(c,open,{shellStart:'not a time'}); // the original shell is dead: PID-only liveness recovers
 c.kernelAvailable();await recovers(c,c.start('badstart-B'),open.token);
});
await leaseControl('an OPEN slot whose original shell is still alive stays held',async(f,c)=>{
 const a=c.start('live-A');assert.equal((await a.next()).event,'ENTER');const open=JSON.parse(readFileSync(c.slot,'utf8'));
 assert.ok(Number.isSafeInteger(JSON.parse(readFileSync(join(c.store,'tick-'+open.token+'.opened.json'),'utf8')).pgid),'the owner record names its process group');
 assert.equal(a.child.kill('SIGKILL'),true);await a.closed;
 // Simulate a surviving original shell: the slot names a live PID and no owner record exists.
 rmSync(join(c.store,'tick-'+open.token+'.opened.json'));
 writeFileSync(c.slot,JSON.stringify({...open,shellPid:process.pid})+'\n');
 c.kernelAvailable();const original=leaseTree(c.store),b=c.start('live-B');assert.equal((await b.next()).event,'CLOSED');await b.closed;
 assert.match(b.stdout+b.stderr,/still alive; holding/);assert.deepEqual(held(leaseTree(c.store)),held(original),'a live original is never finalized');
});
await leaseControl('failed immutable owner publication is recovered as ABANDONED by the next tick',async(f,c)=>{
 const a=c.start('owner-failure-A',{gate:'owner'});assert.equal((await a.next()).event,'BEFORE_OWNER');assert.equal(c.state(),'OPEN');
 // Every write/rename/unlink under the store now fails with EACCES for ANY uid (root included), via the fixture's own fs seam.
 writeFileSync(join(f.parent,'deny-store'),'');a.resume();assert.equal((await a.next()).event,'CLOSED');await a.closed;rmSync(join(f.parent,'deny-store'));
 assert.equal(c.state(),'OPEN');const token=JSON.parse(readFileSync(c.slot,'utf8')).token;c.kernelAvailable();
 await recovers(c,c.start('owner-failure-B'),token);
});
await leaseControl('only an orphaned lane-deliver process of the original tick holds; another session\'s live delivery does not',async(f,c)=>{
 const foreign=spawn('/usr/bin/perl',['-e','sleep 300','/tmp/sg-lane-deliver-foreign'],{stdio:'ignore'}); // a live delivery with a living older ancestor (this runner)
 const orphanPid=join(f.parent,'orphan.pid');
 try {
  const a=c.start('wt-A',{pre:`perl -MPOSIX -e 'POSIX::setsid(); sleep 300' /tmp/sg-lane-deliver-orphan </dev/null >/dev/null 2>&1 4>&- 8<&- &\necho $! > ${q(orphanPid)}`});assert.equal((await a.next()).event,'ENTER');
  const orphan=Number(readFileSync(orphanPid,'utf8'));
  try {
   assert.equal(a.child.kill('SIGKILL'),true);await a.closed;
   c.kernelAvailable();const b=c.start('wt-B');assert.equal((await b.next()).event,'CLOSED');await b.closed;
   assert.match(b.stdout+b.stderr,new RegExp('process '+orphan+' \\(program perl.*in a lane-deliver worktree\\).*may survive; holding'));
  } finally { try{process.kill(orphan,'SIGKILL')}catch{} }
  for(let i=0;i<50;i++){try{process.kill(orphan,0);spawnSync('/bin/sleep',['0.1'])}catch{break}}
  const token=JSON.parse(readFileSync(c.slot,'utf8')).token;
  await recovers(c,c.start('wt-C'),token); // the foreign delivery is still running, and does not hold
 } finally { foreign.kill('SIGKILL'); }
});
await leaseControl('a surviving process carrying a credential in argv holds without publishing any argument',async(f,c)=>{
 const child=join(f.parent,'secret.pid');
 const a=c.start('secret-A',{detached:true,pre:`perl -e 'sleep 300' 'Authorization: Bearer SECRET-xyz' </dev/null >/dev/null 2>&1 4>&- 8<&- &\necho $! > ${q(child)}`});assert.equal((await a.next()).event,'ENTER');
 const survivor=Number(readFileSync(child,'utf8'));
 try {
  assert.equal(a.child.kill('SIGKILL'),true);await a.closed;
  c.kernelAvailable();const b=c.start('secret-B',{dry:0});assert.equal((await b.next()).event,'CLOSED');await b.closed;
  const out=b.stdout+b.stderr;assert.match(out,/program perl,.*may survive; holding/);
  const ops=readdirSync(c.store).filter(n=>/^tick-hold-[a-f0-9]{64}\.(ops|attempt)\.json$/.test(n));assert.equal(ops.length,2,'the hold hand was written');
  for(const text of [out,...ops.map(n=>readFileSync(join(c.store,n),'utf8'))]){assert.doesNotMatch(text,/SECRET-xyz/);assert.doesNotMatch(text,/Bearer/);}
 } finally { try{process.kill(survivor,'SIGKILL')}catch{} }
 for(let i=0;i<50;i++){try{process.kill(survivor,0);spawnSync('/bin/sleep',['0.1'])}catch{break}}
});
await leaseControl('a surviving child in the original tick process group holds recovery until it is gone',async(f,c)=>{
 const child=join(f.parent,'survivor.pid');
 const a=c.start('group-A',{detached:true,tz:'UTC0',pre:`sleep 300 </dev/null >/dev/null 2>&1 4>&- 8<&- &\necho $! > ${q(child)}`});assert.equal((await a.next()).event,'ENTER');
 const survivor=Number(readFileSync(child,'utf8'));const token=JSON.parse(readFileSync(c.slot,'utf8')).token;
 try {
  assert.equal(a.child.kill('SIGKILL'),true);await a.closed;process.kill(survivor,0);
  c.kernelAvailable();const original=leaseTree(c.store),b=c.start('group-B',{tz:'America/Los_Angeles'}); /* recorded under UTC, scanned under a TZ behind it */assert.equal((await b.next()).event,'CLOSED');await b.closed;
  assert.match(b.stdout+b.stderr,/may survive.*holding/);assert.deepEqual(held(leaseTree(c.store)),held(original),'a live descendant is never finalized over');
 } finally { try{process.kill(survivor,'SIGKILL')}catch{} }
 for(let i=0;i<50;i++){try{process.kill(survivor,0);spawnSync('/bin/sleep',['0.1'])}catch{break}}
 await recovers(c,c.start('group-C'),token);
});
await leaseControl('a recovery interrupted after its ABANDONED terminal is closed onto that terminal',async(f,c)=>{
 const a=c.start('abandoned-A');assert.equal((await a.next()).event,'ENTER');const open=JSON.parse(readFileSync(c.slot,'utf8'));
 assert.equal(a.child.kill('SIGKILL'),true);await a.closed;
 const {version,directory,store,guard,token,shellPid,openedSha256}=open;
 const raw=JSON.stringify({version,directory,store,guard,state:'ABANDONED',token,shellPid,openedSha256,exitTrapStatus:null,closedAt:'2026-11-01T00:00:00.000Z'})+'\n';
 writeFileSync(join(c.store,'tick-'+token+'.terminal.json'),raw,{flag:'wx',mode:0o600});
 await recovers(c,c.start('abandoned-B'),token);
 assert.equal(readFileSync(join(c.store,'tick-'+token+'.terminal.json'),'utf8'),raw,'the earlier ABANDONED terminal is kept byte-identical');
});
await leaseControl('a tick killed between its CLOSED terminal and the slot write is closed onto that terminal',async(f,c)=>{
 const a=c.start('terminal-A');assert.equal((await a.next()).event,'ENTER');const open=JSON.parse(readFileSync(c.slot,'utf8'));
 assert.equal(a.child.kill('SIGKILL'),true);await a.closed;
 const {version,directory,store,guard,token,shellPid,openedSha256}=open;
 writeFileSync(join(c.store,'tick-'+token+'.terminal.json'),JSON.stringify({version,directory,store,guard,state:'CLOSED',token,shellPid,openedSha256,exitTrapStatus:0,closedAt:'2026-11-01T00:00:00.000Z'})+'\n',{flag:'wx',mode:0o600});
 const b=c.start('terminal-B');assert.equal((await b.next()).event,'ENTER');assert.match(b.stdout,/recovered:/);
 assert.equal(JSON.parse(readFileSync(join(c.store,'tick-'+token+'.terminal.json'),'utf8')).state,'CLOSED','the existing terminal is kept, not overwritten');
 b.resume();assert.equal((await b.closed).code,0);assert.equal(c.state(),'CLOSED');
});
await leaseControl('normal exit cannot alter another owner after persistent-store replacement',async(f,c)=>{
 const a=c.start('replacement-A');assert.equal((await a.next()).event,'ENTER');
 const kept=c.store+'.preserved';renameSync(c.store,kept);renameSync(c.store+'.json',kept+'.json');
 const initialized=run(process.execPath,[join(f.root,'scripts/lib/lane-attempt-store.mjs'),'init',f.root],f.root);assert.equal(initialized.status,0,initialized.stderr);
 const b=c.start('replacement-B',{checkout:f.linked});assert.equal((await b.next()).event,'ENTER');const original=leaseTree(c.store);
 a.resume();await a.closed;assert.deepEqual(leaseTree(c.store),original,'original owner cannot release a replacement namespace');
 const d=c.start('replacement-C');assert.equal((await d.next()).event,'CLOSED');await d.closed;
 b.resume();assert.equal((await b.closed).code,0);assert.equal(c.state(),'CLOSED');assert.equal(JSON.parse(readFileSync(join(kept,'tick.slot.json'),'utf8')).state,'OPEN');
});
for(const [signal,number]of [['SIGKILL',9],['SIGTERM',15]])await leaseControl('actual '+signal+' before terminal is recovered as ABANDONED by the next tick',async(f,c)=>{
 const a=c.start('signal-A');assert.equal((await a.next()).event,'ENTER');assert.equal(c.state(),'OPEN');
 // ENTER is after all synchronous ownership helpers; only this exact owned
 // Bash is waiting in the fixture body. It has no task/provider/model child.
 assert.equal(a.child.kill(signal),true);const terminal=await a.closed;assert.ok(terminal.signal===signal||terminal.code===128+number);
 assert.equal(c.state(),'OPEN');const token=JSON.parse(readFileSync(c.slot,'utf8')).token;c.kernelAvailable();
 await recovers(c,c.start('signal-B',{checkout:f.linked}),token);
});
await leaseControl('malformed durable ownership slot stays held with kernel capacity available',async(f,c)=>{
 writeFileSync(c.slot,'{"state":');const original=leaseTree(c.store);c.kernelAvailable();const b=c.start('malformed-slot');assert.equal((await b.next()).event,'CLOSED');await b.closed;assert.deepEqual(leaseTree(c.store),original);
});
await leaseControl('normal own completion retains guard identity and admits the next linked-checkout tick',async(f,c)=>{
 const guard=leaseTree(c.guard),a=c.start('normal-A');assert.equal((await a.next()).event,'ENTER');assert.equal(c.state(),'OPEN');
 const original=leaseTree(c.store),b=c.start('normal-B',{checkout:f.linked});assert.equal((await b.next()).event,'CLOSED');await b.closed;assert.deepEqual(leaseTree(c.store),original);
 a.resume();assert.equal((await a.closed).code,0);assert.equal(c.state(),'CLOSED');assert.deepEqual(leaseTree(c.guard),guard);
 const d=c.start('normal-C',{checkout:f.linked});assert.equal((await d.next()).event,'ENTER');d.resume();assert.equal((await d.closed).code,0);assert.equal(c.state(),'CLOSED');assert.deepEqual(leaseTree(c.guard),guard);
});

}

{

function handEpisodes(steps,{ledger=null}={}){
 const root=mkdtempSync(join(tmpdir(),'sg-hand-episode-'));const records=join(root,'records'),cache=join(root,'cache'),calls=join(root,'calls');
 if(ledger){ // the Hub-side ledger as lane-deliver leaves it: origin/SignalGrid_Alpha holds the hand file
  const id='build-'+createHash('sha256').update('same source-backed fixture blocker').digest('hex'),g=a=>{const r=scratchGit(root,a,{env:{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}});assert.equal(r.status,0,r.stderr)};
  g(['init','-q']);mkdirSync(join(root,'artifacts/raised-hands'),{recursive:true});writeFileSync(join(root,'artifacts/raised-hands',id+'.json'),JSON.stringify({id,status:ledger})+'\n');
  g(['add','artifacts']);g(['-c','user.name=F','-c','user.email=f@example.invalid','commit','-qm','ledger']);g(['update-ref','refs/remotes/origin/SignalGrid_Alpha','HEAD']);
 }
 mkdirSync(records);mkdirSync(cache);mkdirSync(join(root,'scripts/lib'),{recursive:true});
 writeFileSync(join(root,'scripts/lib/lane-attempt-store.mjs'),readFileSync(join(ROOT,'scripts/lib/lane-attempt-store.mjs'))); // shared refused-retry rule
 const source=readFileSync(join(ROOT,'scripts/mac/build-tick.sh'),'utf8'),start=source.indexOf('raise_hand() {'),end=source.indexOf('\nfail() {',start);assert.ok(start>=0&&end>start);
 writeFileSync(join(root,'scripts/lane-deliver.mjs'),`import fs from 'node:fs';\nconst a=process.argv.slice(2),calls=${JSON.stringify(calls)};\nif(a[0]==='batch'){const ops=JSON.parse(fs.readFileSync(a[1],'utf8'));let before=[];try{before=fs.readFileSync(calls,'utf8').trim().split('\\n').filter(Boolean).map(JSON.parse)}catch{};fs.appendFileSync(calls,JSON.stringify(ops[0])+'\\n');if(process.env.DELIVERY_EXISTS)console.error('raise refused:\\nraise-hand: '+ops[0].id+' already exists — pass --id, or --take / --resolve the existing one');const receipt=a[a.indexOf('--receipt')+1];if(!['1','2'].includes(process.env.DELIVERY_RC))fs.writeFileSync(receipt,JSON.stringify({episode:before.length,id:ops[0].id}));console.log('fixture batch accepted; pending');process.exit(Number(process.env.DELIVERY_RC));}\nif(a[0]==='readback'){const r=JSON.parse(fs.readFileSync(a[1],'utf8'));if(a[a.indexOf('--resolved-hand')+1]!==r.id)process.exit(2);const p=process.env.PHASE;if(p==='bad'){console.log('unbound marker');process.exit(0)}if(p==='open')process.exit(3);if(p==='collide'||p==='clear0'&&r.episode===0||p==='clear1'&&r.episode<2){console.log('resolved hand '+(p==='collide'||r.episode===0?'a':'b').repeat(40));process.exit(0)}process.exit(4)}process.exit(2);`);
 const q=s=>"'"+s.replaceAll("'","'\\''")+"'";
 const actions=steps.map((step,i)=>`export DELIVERY_RC=${step.code??0} PHASE=${q(step.phase)} DELIVERY_EXISTS=${step.exists?1:''}\nSTAMP=202610${i<1?'30':'31'}T010000Z\n${step.missing?'rm -f "$RECORDS"/*.exit\n':''}raise_hand 'same source-backed fixture blocker'`).join('\n');
 const script=`set -u\nDRY=0\nCACHE="$CACHE_PATH"\nREPO_ROOT="$FIXTURE_ROOT"\nRUN_LOG="$FIXTURE_ROOT/run.log"\nsay(){ printf '%s\\n' "$1"; }\nnode(){ if [ "$1" = "$REPO_ROOT/scripts/lib/lane-attempt-store.mjs" ]; then printf '%s\\n' "$RECORDS"; else "$FIXTURE_NODE" "$@"; fi; }\n${source.slice(start,end)}\n${actions}\ntrue\n`;
 try {const began=Date.now(),r=bashNoRc(['-c',script],{cwd:root,env:{PATH:'/usr/bin:/bin',HOME: process.env.HOME,FIXTURE_ROOT:root,FIXTURE_NODE:process.execPath,CACHE_PATH:cache,RECORDS:records},encoding:'utf8',timeout:10000});
  if(r.status!==0){
   const stdout=r.stdout??'',stderr=r.stderr??'';
   const excerpt=text=>{const marker='\n[... omitted ...]\n';return text.length>4096?text.slice(0,2048)+marker+text.slice(-(2048-marker.length)):text;};
   console.error('OWN handEpisodes outer failure '+JSON.stringify({pid:r.pid??null,status:r.status??null,signal:r.signal??null,
    error:r.error?{code:r.error.code??null,message:r.error.message}:null,elapsedMs:Date.now()-began,
    stdoutBytes:Buffer.byteLength(stdout),stderrBytes:Buffer.byteLength(stderr),
    stdout:excerpt(stdout),stderr:excerpt(stderr),stdoutTruncated:stdout.length>4096,stderrTruncated:stderr.length>4096}));
  }
  assert.equal(r.status,0,r.stderr);const sent=readFileSync(calls,'utf8').trim().split('\n').map(JSON.parse);return {sent,stdout:r.stdout};}
 finally{rmSync(root,{recursive:true,force:true});}
}
const cases=[
 ['unknown terminal remains held across day and apparent clear',[{phase:'pending',code:3},{phase:'clear1',code:0}],1],
 ['missing independent terminal stays held despite a child receipt',[{phase:'pending'},{phase:'clear1',missing:true}],1],
 ['known pending hand never duplicates',[{phase:'pending'},{phase:'pending'},{phase:'pending'}],1],
 ['landed open hand does not create another episode',[{phase:'pending'},{phase:'open'}],1],
 ['one exact cleared episode permits one different hand',[{phase:'pending'},{phase:'clear0'},{phase:'pending'}],2],
 ['two different clear blobs permit exactly two successor hands',[{phase:'pending'},{phase:'clear0'},{phase:'clear1'},{phase:'clear1'}],3],
 ['a successful readback without a bound clear token stays held',[{phase:'pending'},{phase:'bad'}],1],
 ['repeating a clear token cannot loop or create a third hand',[{phase:'pending'},{phase:'collide'},{phase:'collide'}],2],
];
try{const r=handEpisodes([{phase:'pending',code:1},{phase:'pending'}]);assert.equal(r.sent.length,2,'a refused (exit 1) hand is retried, never consumed');assert.equal(r.sent[0].id,r.sent[1].id);passed++;console.log('PASS a refused hand (exit 1) is retried by the next raise')}catch(e){failed++;console.error('FAIL a refused hand (exit 1) is retried by the next raise: '+e.message)}
try{const r=handEpisodes([{phase:'pending',code:2,exists:true},{phase:'pending'}]);assert.equal(r.sent.length,1);assert.doesNotMatch(r.stdout,/already on the Hub/,'an unreadable ledger is never taken as done');assert.match(r.stdout,/RAISED HAND/);passed++;console.log('PASS raise-hand "already exists" with an unreadable ledger holds, never done')}catch(e){failed++;console.error('FAIL raise-hand "already exists" with an unreadable ledger holds, never done: '+e.message)}
try{const r=handEpisodes([{phase:'pending',code:2,exists:true},{phase:'pending',code:1},{phase:'pending'}],{ledger:'resolved'});const base='build-'+createHash('sha256').update('same source-backed fixture blocker').digest('hex');
 assert.deepEqual(r.sent.map(x=>x.id),[base,base+'-again-1',base+'-again-1'],'a refused re-raise is retried under the same -again-1 id');passed++;console.log('PASS a re-raised build hand refused before publication is retried under the same id')}catch(e){failed++;console.error('FAIL a re-raised build hand refused before publication is retried under the same id: '+e.message)}
for(const [ledger,want,label] of [['open',1,'raise-hand "already exists" (exit 2) for an open hand is done, not retried'],['resolved',2,'raise-hand "already exists" (exit 2) for a resolved hand is raised again under a new id']]){try{const r=handEpisodes([{phase:'pending',code:2,exists:true},{phase:'pending'},{phase:'pending'}],{ledger});assert.equal(r.sent.length,want);if(want===1)assert.match(r.stdout,/already on the Hub/);else assert.match(r.sent[1].id,/^build-[a-f0-9]{64}-again-1$/);passed++;console.log('PASS '+label)}catch(e){failed++;console.error('FAIL '+label+': '+e.message)}}
for(const [label,steps,count]of cases){try{const r=handEpisodes(steps);assert.equal(r.sent.length,count);if(count>1){assert.equal(new Set(r.sent.map(x=>x.id)).size,count);assert.ok(r.sent.every(x=>/^build-[a-f0-9]{64}$/.test(x.id)));}assert.doesNotMatch(r.stdout,/hand delivered/);passed++;console.log('PASS '+label)}catch(e){failed++;console.error('FAIL '+label+': '+e.message)}}
}

control("exact landed hand must be canonically resolved before a new notification episode",{hand:true},f=>{
 const receipt=join(f.root,"hand.submission.json");assert.equal(f.run(["--receipt",receipt]).status,0);f.land();
 const before=f.pushes().length,mutations=()=>f.ghCalls().filter(a=>a[0]==="pr"&&["create","merge","comment"].includes(a[1])).length,prior=mutations();
 const open=f.readback(receipt,["--resolved-hand","fixture-build-hand"]);assert.equal(open.status,3);assert.doesNotMatch(open.stdout,/resolved hand/);
 const oid=f.clearHand(),resolved=f.readback(receipt,["--resolved-hand","fixture-build-hand"]);
 assert.equal(resolved.status,0,resolved.stderr);assert.match(resolved.stdout,new RegExp('^resolved hand '+oid+'$','m'));
 assert.equal(f.pushes().length,before);assert.equal(mutations(),prior,'clearance readback is never a publication or auto-merge retry');
});
control("resolved status without resolution evidence never clears a hand",{hand:true},f=>{
 const receipt=join(f.root,"hand.submission.json");assert.equal(f.run(["--receipt",receipt]).status,0);f.land();f.clearHand("");
 const before=f.pushes().length,r=f.readback(receipt,["--resolved-hand","fixture-build-hand"]);assert.equal(r.status,3);assert.doesNotMatch(r.stdout,/resolved hand/);assert.equal(f.pushes().length,before);
});
control("a different exact hand id cannot borrow another hand's clearance",{hand:true},f=>{
 const receipt=join(f.root,"hand.submission.json");assert.equal(f.run(["--receipt",receipt]).status,0);f.land();f.clearHand();
 const r=f.readback(receipt,["--resolved-hand","different-hand"]);assert.equal(r.status,3);assert.doesNotMatch(r.stdout,/resolved hand/);
});
control("a heartbeat receipt never authorizes a hand notification episode",{},f=>{
 const receipt=join(f.root,"heartbeat.submission.json");assert.equal(f.run(["--receipt",receipt]).status,0);f.land();
 const r=f.readback(receipt,["--resolved-hand","fixture-build-hand"]);assert.equal(r.status,3);assert.doesNotMatch(r.stdout,/resolved hand/);
});


control("legacy Mac heartbeat without a receipt cannot enter protected publication",{omitReceipt:true},f=>{
 const before=f.refs(),r=f.run();assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/Mac mutation requires --receipt before repository access/);
 assert.equal(f.pushes().length,0);assert.equal(f.ghCalls().length,0);assert.deepEqual(f.refs(),before);
});
// DR-067: a raise op's `physical` reaches raise-hand.mjs as the bare --physical flag only for the boolean true; any other value is refused, not dropped.
const raiseOp = (extra) => JSON.stringify([{ op: "raise", id: "fixture-build-hand", doing: "fixture build", blocked: "fixture cause", need: "fixture repair", who: "owner", ...extra }]);
const raiseArgs = (f) => { try { return readFileSync(join(f.root, "raise-args.log"), "utf8").trim().split("\n").filter(Boolean).map(JSON.parse); } catch (e) { if (e.code === "ENOENT") return []; throw e; } };
// Exercise the exact notification op emitted by the unedited Mac caller. Its
// durable intent keeps its historical URL; only the selected transport adapts
// the argument given to raise-hand.
function pinnedTickNotificationOp(refused = false) {
 const source=readFileSync(join(ROOT,"scripts/mac/lane-tick.sh"),"utf8"),start=source.indexOf('    const url = refused ? '),end=source.indexOf("\n    stillActive();",start);
 assert.ok(start>=0&&end>start,"the actual pinned notification URL and op must be present");
 const make=new Function("refused","original","observed","reason","id",source.slice(start,end)+"\nreturn op;");
 return make(refused,{repository:"DanFashauer/signalgrid-review-hub",target:"lane/mac-mail-20261213-010203Z-abcdef012345",head:"a".repeat(40)},
  {pr_number:7,producer_head:"b".repeat(40)},"pending at least one hour","pending-heartbeat-"+createHash("sha256").update("20261213T010203Z-4242").digest("hex"));
}
for (const refused of [false,true]) control(`GitLab adapts the pinned ${refused ? "refused-topic" : "pending-MR"} notification URL only at delivery`,{gitlab:true,ghMissing:true,hand:true},f=>{
 const op=pinnedTickNotificationOp(refused),ops=join(f.root,"hand-ops.json"),saved=Buffer.from(JSON.stringify([op])+"\n");
 writeFileSync(ops,saved);
 const r=f.run();assert.equal(r.status,0,r.stderr+r.stdout);
 const calls=raiseArgs(f);assert.equal(calls.length,1);
 const expected=refused ? "https://gitlab.com/DanFashauer/signalgrid-review-hub/-/tree/lane%2Fmac-mail-20261213-010203Z-abcdef012345" : "https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/7";
 assert.equal(calls[0][calls[0].indexOf("--where")+1],expected);
 const receipt=JSON.parse(readFileSync(join(f.root,"fixture-1.submission.json"),"utf8"));
 const staged=JSON.parse(f.git(["show",`${receipt.head}:artifacts/raised-hands/${op.id}.json`]));
 assert.equal(staged.where,expected,"the protected topic must contain the adapted actionable link");
 assert.deepEqual(readFileSync(ops),saved,"the saved caller op is immutable");
 assert.deepEqual(f.ghCalls(),[]);
});
control("GitLab leaves an unrelated hand's GitHub URL unchanged",{gitlab:true,ghMissing:true,hand:true},f=>{
 const op={...pinnedTickNotificationOp(),id:"fixture-build-hand",who:"mac lane",doing:"fixture build"},ops=join(f.root,"hand-ops.json");
 writeFileSync(ops,JSON.stringify([op])+"\n");
 const r=f.run();assert.equal(r.status,0,r.stderr+r.stdout);
 const calls=raiseArgs(f);assert.equal(calls[0][calls[0].indexOf("--where")+1],op.where);
 const receipt=JSON.parse(readFileSync(join(f.root,"fixture-1.submission.json"),"utf8"));
 assert.equal(JSON.parse(f.git(["show",`${receipt.head}:artifacts/raised-hands/${op.id}.json`])).where,op.where);
 assert.deepEqual(f.ghCalls(),[]);
});
control("the legacy transport leaves the pinned notification URL unchanged",{hand:true},f=>{
 const op=pinnedTickNotificationOp(),ops=join(f.root,"hand-ops.json");writeFileSync(ops,JSON.stringify([op])+"\n");
 const r=f.run();assert.equal(r.status,0,r.stderr+r.stdout);
 const calls=raiseArgs(f);assert.equal(calls[0][calls[0].indexOf("--where")+1],op.where);
});
control("lane-deliver raise with physical:true passes --physical to raise-hand",{hand:true},f=>{
 writeFileSync(join(f.root,"hand-ops.json"),raiseOp({physical:true}));
 const r=f.run(["--receipt",join(f.root,"physical.submission.json")]);assert.equal(r.status,0,r.stderr+r.stdout);
 const calls=raiseArgs(f);assert.equal(calls.length,1);assert.ok(calls[0].includes("--physical"),"the bare --physical flag reaches raise-hand");
});
control("lane-deliver raise without physical passes no --physical",{hand:true},f=>{
 const r=f.run(["--receipt",join(f.root,"plain.submission.json")]);assert.equal(r.status,0,r.stderr+r.stdout);
 const calls=raiseArgs(f);assert.equal(calls.length,1);assert.ok(!calls[0].includes("--physical"));
});
for(const bad of ["true",1,false,null,"yes"])control(`lane-deliver raise with physical:${JSON.stringify(bad)} is refused, not dropped (nothing raised, nothing pushed)`,{hand:true},f=>{
 writeFileSync(join(f.root,"hand-ops.json"),raiseOp({physical:bad}));
 const r=f.run(["--receipt",join(f.root,"bad.submission.json")]);assert.notEqual(r.status,0);assert.match(r.stderr+r.stdout,/physical/);
 assert.equal(raiseArgs(f).length,0,"raise-hand was never called");assert.equal(f.pushes().length,0);
});
control("legacy Mac hand batch without a receipt cannot enter protected publication",{hand:true,omitReceipt:true},f=>{
 const before=f.refs(),r=f.run();assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/Mac mutation requires --receipt before repository access/);
 assert.equal(f.pushes().length,0);assert.equal(f.ghCalls().length,0);assert.deepEqual(f.refs(),before);
});
control("already-loaded legacy Bash cannot publish after canonical JS advances",{omitReceipt:true},f=>{
 const r=f.runLegacyHeartbeat();assert.notEqual(r.advanced,r.legacy);assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/heartbeat delivery FAILED/);
 assert.doesNotMatch(r.stdout,/heartbeat delivered:/);assert.equal(f.pushes().length,0);assert.equal(f.ghCalls().length,0);assert.deepEqual(f.refs(),r.expectedRefs);
});


// Publication-boundary receipts survive refused push/cleanup exit statuses.
for(const code of [1,2])control(`exit${code} with a receipt whose ref is on origin is read back, never resent`,{tick:true,age:130,deliveryCode:code},f=>{
 const first=f.runTick();assert.equal(first.status,0,first.stderr);assert.equal(f.deliveries().length,1);
 const cache=join(f.root,"node_modules"),attempt=readFileSync(join(cache,".sg-last-heartbeat-attempt"),"utf8").trim();
 const names=[".sg-last-heartbeat-attempt",".sg-last-heartbeat-result",...readdirSync(cache).filter(n=>n.startsWith(`.sg-heartbeat-${attempt}.`))];
 if (names.length < 5) throw Error("snapshot omitted original heartbeat evidence");
 const before=names.map(n=>[n,readFileSync(join(cache,n))]);
 const second=f.runTick("export FIXTURE_LS_REMOTE=present\nRESULT='different current observation'\nREADBACK_RC=3\nheartbeat");
 assert.equal(second.status,0,second.stderr);assert.equal(f.deliveries().length,1,"a published original is never resent");
 assert.equal(f.readbacks().length,1,"only original GET-only readback is allowed");assert.match(second.stdout,/READBACK ONLY/);
 for(const[name,raw]of before)assert.deepEqual(readFileSync(join(cache,name)),raw,"original parent/receipt evidence changed");
});
control("exit1 with a receipt whose topic is gone because it already landed is read back, never resent",{tick:true,age:130,deliveryCode:1},f=>{
 const first=f.runTick();assert.equal(first.status,0,first.stderr);assert.equal(f.deliveries().length,1);
 const second=f.runTick("export FIXTURE_LS_REMOTE=absent FIXTURE_CANONICAL=landed\nRESULT='different current observation'\nREADBACK_RC=3\nheartbeat");
 assert.equal(second.status,0,second.stderr);assert.equal(f.deliveries().length,1,"a landed delivery is never resent");assert.equal(f.readbacks().length,1,"it is read back instead");
});
for(const code of [1,2])control(`exit${code} with a receipt whose ref is absent on origin is resent once`,{tick:true,age:130,deliveryCode:code},f=>{
 const first=f.runTick();assert.equal(first.status,0,first.stderr);assert.equal(f.deliveries().length,1);
 const cache=join(f.root,"node_modules"),attempt=readFileSync(join(cache,".sg-last-heartbeat-attempt"),"utf8").trim();
 const own=readdirSync(cache).filter(n=>n.startsWith(`.sg-heartbeat-${attempt}.`)),before=own.map(n=>[n,readFileSync(join(cache,n))]);
 const second=f.runTick("export FIXTURE_LS_REMOTE=absent\nRESULT='different current observation'\nREADBACK_RC=3\nheartbeat");
 assert.equal(second.status,0,second.stderr);assert.equal(f.deliveries().length,2,"nothing published: exactly one resend");assert.equal(f.readbacks().length,0);
 for(const[name,raw]of before)assert.deepEqual(readFileSync(join(cache,name)),raw,"the original stays in place, byte-identical");
 assert.equal(JSON.parse(readFileSync(join(cache,`refused/.sg-heartbeat-${attempt}.retried`),"utf8")).exit,code);
});
for(const damage of ["partial","symlink"])control(`${damage} receipt after exit1 stays held without a fresh observation`,{tick:true,age:130,priorAttempt:"unknown",result:"different observation"},f=>{
 const cache=join(f.root,"node_modules"),stem=join(cache,".sg-heartbeat-20261030T000000Z-999999"),receipt=stem+".submission.json";
 writeFileSync(stem+".exit","1\n");const human=join(f.root,"preserved-receipt-source");
 if(damage==="symlink"){writeFileSync(human,'{"held":true}\n');symlinkSync(human,receipt);}else writeFileSync(receipt,'{"version":1,');
 const raw=readFileSync(receipt),pointer=readFileSync(join(cache,".sg-last-heartbeat-attempt"));
 const result=f.runTick("READBACK_RC=3\nheartbeat");assert.equal(result.status,0,result.stderr);
 assert.equal(f.deliveries().length,0,"damaged receipt cannot establish prepublication refusal");assert.match(result.stdout,/READBACK ONLY/);
 assert.deepEqual(readFileSync(receipt),raw);assert.deepEqual(readFileSync(join(cache,".sg-last-heartbeat-attempt")),pointer);
 if(damage==="symlink"){assert.ok(lstatSync(receipt).isSymbolicLink());assert.deepEqual(readFileSync(human),raw);}
});


// The real CLI emits exact source-bound pending metadata; these are Git/GET fixtures.
for(const item of [
 {name:"current young",createdAt:"2026-10-30T23:59:00.000Z",mergeStateStatus:"CLEAN",statusCheckRollup:[{__typename:"CheckRun",name:"ci",status:"COMPLETED",conclusion:"SUCCESS"}],age:60,check:"success"},
 {name:"behind",createdAt:"2026-10-30T23:59:00.000Z",mergeStateStatus:"BEHIND",statusCheckRollup:[{__typename:"CheckRun",name:"ci",status:"COMPLETED",conclusion:"SUCCESS"}],age:60,check:"success"},
 {name:"terminal failed check",createdAt:"2026-10-30T23:59:00.000Z",mergeStateStatus:"BLOCKED",statusCheckRollup:[{__typename:"CheckRun",name:"ci",status:"COMPLETED",conclusion:"FAILURE"}],age:60,check:"failed"},
 {name:"aged pending",createdAt:"2026-10-30T22:00:00.000Z",mergeStateStatus:"CLEAN",statusCheckRollup:[{__typename:"CheckRun",name:"ci",status:"IN_PROGRESS",conclusion:null}],age:7200,check:"pending"},
 {name:"unknown time and checks",createdAt:"not-a-time",mergeStateStatus:"CLEAN",statusCheckRollup:[],age:null,check:"unknown"}
])control(`pending ${item.name} metadata binds exact receipt and Git head without publication`,{readbackState:"OPEN",fixedClock:true,readbackObservation:{createdAt:item.createdAt,mergeStateStatus:item.mergeStateStatus,statusCheckRollup:item.statusCheckRollup}},f=>{
 const receipt=join(f.root,"bound-pending.submission.json"),sent=f.run(["--receipt",receipt]);assert.equal(sent.status,0,sent.stderr);
 const raw=readFileSync(receipt),binding=JSON.parse(raw),beforePushes=f.pushes().length,beforeMutations=f.ghCalls().filter(a=>a[0]==="pr"&&["create","merge"].includes(a[1])).length;
 const result=f.readback(receipt);assert.equal(result.status,4,result.stderr);
 const lines=result.stdout.trim().split("\n").filter(l=>l.startsWith("pending delivery observation "));assert.equal(lines.length,1);
 const observed=JSON.parse(lines[0].slice("pending delivery observation ".length));
 assert.equal(observed.version,1);assert.equal(observed.repository,binding.repository);assert.equal(observed.target,binding.target);assert.equal(observed.original_head,binding.head);
 assert.equal(observed.receipt_sha256,createHash("sha256").update(raw).digest("hex"));assert.equal(observed.pr_number,7);assert.equal(observed.base,BASE);
 assert.equal(observed.pr_head,f.git(["rev-parse","refs/heads/"+binding.target],join(f.root,"remote.git")));
 assert.equal(observed.created_at,item.age===null?null:item.createdAt);assert.equal(observed.age_seconds,item.age);assert.equal(observed.observed_at,"2026-10-31T00:00:00.000Z");
 assert.equal(observed.merge_state,item.mergeStateStatus);assert.equal(observed.check_state,item.check);assert.equal(observed.auto_merge_requested,true);
 assert.equal(f.pushes().length,beforePushes);assert.equal(f.ghCalls().filter(a=>a[0]==="pr"&&["create","merge"].includes(a[1])).length,beforeMutations);assert.deepEqual(readFileSync(receipt),raw);
 const readbacks=readdirSync(f.root).filter(n=>n.startsWith("bound-pending.submission.json.readback-")&&n.endsWith(".json"));assert.ok(readbacks.length>=1,"raw GET response remains durable");
});

{
 // A hung network must not hold the tick: the actual sync block, a git that never answers.
 const root=realpathSync(mkdtempSync(join(tmpdir(),'sg-fetch-timeout-')));
 try {
  const tick=readFileSync(join(ROOT,'scripts/mac/lane-tick.sh'),'utf8'),a=tick.indexOf("# ── the tick's own worktree"),b=tick.indexOf('# ── b. fast-forward',a);
  assert.ok(a>=0&&b>a,'actual sync block must be present');
  // Execute the real work-root transition: source stays in this owned checkout,
  // while the mutable linked worktree shares its original Git common directory.
  const execution=join(root,'repo'),work=execution+'.tick';mkdirSync(join(execution,'scripts/lib'),{recursive:true});
  for(const name of ['tick-runtime.mjs','scratch-git.mjs','is-main.mjs'])writeFileSync(join(execution,'scripts/lib',name),readFileSync(join(ROOT,'scripts/lib',name)));
  const git=args=>{const r=scratchGit(execution,args,{env:{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
  git(['init','-q','-b',BASE]);git(['add','.']);git(['commit','-qm','owned execution source']);git(['update-ref','refs/remotes/origin/'+BASE,'HEAD']);
  const childPid=join(root,'child.pid');
  const fd8=join(root,'fd8'),guard=join(root,'tick.guard');writeFileSync(guard,'guard\n');
  mkdirSync(join(root,'bin'));writeFileSync(join(root,'bin/git'),'#!/bin/sh\nif [ "$1" != fetch ]; then exec "$FIXTURE_GIT" "$@"; fi\nif { true >&8; } 2>/dev/null; then echo HELD > "$FIXTURE_FD8"; else echo CLOSED > "$FIXTURE_FD8"; fi\nsh -c \'echo $$ > "$FIXTURE_CHILD_PID"; exec sleep 300\' </dev/null >/dev/null 2>&1 &\nwait\n',{mode:0o755});
  // The script holds the guard's kernel lock on FD8, as the real tick does.
  const script=`set -u\nEXECUTION_ROOT="$FIXTURE_EXECUTION_ROOT"\nTICK_WT="$FIXTURE_WORK_ROOT"\nexec 8<"$FIXTURE_GUARD"\nperl -MFcntl=:flock -e 'open(my $l,"<&=8") or exit 2; flock($l,LOCK_EX|LOCK_NB) or exit 3'\nsay(){ printf '%s\\n' "$1"; }\nheartbeat(){ printf 'HEARTBEAT %s\\n' "$RESULT"; }\n${tick.slice(a,b)}\necho NOT_REACHED\n`;
  const began=Date.now(),r=bashNoRc(['-c',script],{cwd:execution,encoding:'utf8',timeout:15000,env:{PATH:join(root,'bin')+':'+dirname(process.execPath)+':/usr/bin:/bin',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',SIGNALGRID_TICK_FETCH_TIMEOUT_SEC:'3',FIXTURE_GIT:GIT,FIXTURE_EXECUTION_ROOT:execution,FIXTURE_WORK_ROOT:work,FIXTURE_GUARD:guard,FIXTURE_CHILD_PID:childPid,FIXTURE_FD8:fd8}});
  assert.equal(r.status,0,'the tick must not hang on fetch: '+(r.error?.code??r.stderr));assert.match(r.stdout,/HEARTBEAT skipped: origin unreachable/);assert.ok(Date.now()-began<10000);
  const pid=pidWhenWritten(childPid);assert.ok(pid>0);let gone=false;
  for(let i=0;i<40&&!gone;i++){try{process.kill(pid,0);spawnSync('/bin/sleep',['0.1']);}catch(e){gone=e.code==='ESRCH';if(!gone)throw e;}}
  assert.ok(gone,'a child the timed-out fetch spawned must be killed with its process group');
  assert.equal(readFileSync(fd8,'utf8').trim(),'CLOSED','the fetch and its helpers never inherit the tick guard FD8');
  const next=spawnSync('/usr/bin/perl',['-MFcntl=:flock','-e','open(my $f,"<",$ARGV[0]) or exit 2; exit(flock($f,LOCK_EX|LOCK_NB)?0:75)',guard],{encoding:'utf8'});
  assert.equal(next.status,0,'the next tick is not reported busy after the timeout');
  passed++;console.log('PASS a hung git fetch times out, its whole process group dies, and the tick still heartbeats');
 } catch(e){failed++;console.error('FAIL a hung git fetch times out and the tick still heartbeats: '+e.message);}
 finally{rmSync(root,{recursive:true,force:true});}
}

// A refused original (exit 1/2) is retried only on a readback that proves nothing was published.
for(const [label,setup,want] of [
 ['the original target ref exists on origin: published, never resent','published','published'],
 ['the original target ref is absent on origin: unpublished, retried','absent','unpublished'],
 ['ls-remote itself fails: unknown, held (a failed read is not absence)','unreachable','unknown'],
 ['no receipt (written immediately before the push): unpublished, retried','no-receipt','unpublished'],
 ['topic absent but its commit already on mainline (merged, topic deleted): landed, never resent','landed','landed'],
 ['topic absent but its blob already on mainline (squash-merged): landed, never resent','landed-blob','landed'],
 ['topic absent and the canonical readback cannot be read: unknown, held','canonical-fail','unknown'],
]){
 const root=mkdtempSync(join(tmpdir(),'sg-refused-disposition-'));
 try {
  const repo=join(root,'repo'),remote=join(root,'remote.git'),receipt=join(root,'attempt.submission.json'),target='lane/mac-mail-20261101-010000Z-0123456789ab';
  const g=(args,cwd=repo)=>{const r=scratchGit(cwd,args,{env:{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
  mkdirSync(repo);g(['init','-q','-b',BASE]);g(['config','user.name','Fixture']);g(['config','user.email','fixture@example.invalid']);
  writeFileSync(join(repo,'f'),'x');g(['add','f']);g(['commit','-qm','fixture']);g(['init','-q','--bare',remote],root);
  g(['remote','add','origin',setup==='unreachable'?join(root,'missing.git'):remote]);
  if(setup!=='canonical-fail'&&setup!=='unreachable')g(['push','-q','origin','HEAD:refs/heads/'+BASE]); // mainline
  writeFileSync(join(repo,'artifacts.json'),'{"delivered":true}\n');g(['add','artifacts.json']);g(['commit','-qm','the delivery']); // the receipt's commit
  const head=g(['rev-parse','HEAD']),oid=g(['rev-parse','HEAD:artifacts.json']);
  if(setup==='published')g(['push','-q','origin','HEAD:refs/heads/'+target]);
  if(setup==='landed')g(['push','-q','origin','HEAD:refs/heads/'+BASE]);
  if(setup==='landed-blob'){g(['checkout','-q','--detach','HEAD~1']);writeFileSync(join(repo,'artifacts.json'),'{"delivered":true}\n');g(['add','artifacts.json']);g(['commit','-qm','squash']);g(['push','-q','origin','HEAD:refs/heads/'+BASE]);}
  if(setup!=='no-receipt')writeFileSync(receipt,JSON.stringify({version:1,target,head,blobs:[{path:'artifacts.json',oid}]})+'\n');
  const r=spawnSync(process.execPath,[join(ROOT,'scripts/lib/lane-attempt-store.mjs'),'refused-disposition',repo,receipt],{cwd:repo,encoding:'utf8',env:{PATH:process.env.PATH,HOME:process.env.HOME,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}});
  assert.equal(r.status,0,r.stderr);assert.equal(r.stdout.trim(),want);
  passed++;console.log('PASS '+label);
 } catch(e){failed++;console.error('FAIL '+label+': '+e.message);}
 finally{rmSync(root,{recursive:true,force:true});}
}

// The helper writes its own PID before it sleeps; a slow runner may still be starting
// it, so wait (up to 5 s) for the file rather than assuming it exists.
function pidWhenWritten(file){
 for(let i=0;i<50;i++){try{const pid=Number(readFileSync(file,'utf8'));if(pid>0)return pid;}catch(e){if(e.code!=='ENOENT')throw e;}spawnSync('/bin/sleep',['0.1']);}
 throw Error('helper never wrote its PID: '+file);
}
// The pending-heartbeat notice and the lane-repair notice use the shared rule's "move"
// shape: only proven non-publication moves a notice aside; a present ref or a failed read holds.
for(const [mode,want] of [['absent',true],['present',false],['fail',false]]){
 const label='a refused pending-heartbeat notice with readback '+mode+(want?' is moved aside for its retry':' is held in place');
 const root=mkdtempSync(join(tmpdir(),'sg-notice-move-'));
 try {
  const records=join(root,'records'),bin=join(root,'bin'),id='pending-heartbeat-'+'a'.repeat(64);mkdirSync(records);mkdirSync(bin);
  writeFileSync(join(bin,'git'),'#!/bin/sh\nif [ "$1" = ls-remote ]; then case "$FIXTURE_LS_REMOTE" in present) printf \'%s\\t%s\\n\' 0123456789012345678901234567890123456789 "$4"; exit 0;; absent) exit 0;; esac; exit 2; fi\nif [ "$1" = fetch ]; then exit 0; fi\nif [ "$1" = merge-base ] || [ "$1" = rev-parse ]; then exit 1; fi\nexit 2\n',{mode:0o755});
  for(const suffix of ['.attempt.json','.ops.json','.output','.terminal.json'])writeFileSync(join(records,id+suffix),'{"fixture":true}\n');
  writeFileSync(join(records,id+'.submission.json'),JSON.stringify({version:1,target:'lane/mac-mail-20261101-010000Z-0123456789ab',head:'b'.repeat(40),blobs:[]})+'\n');
  const r=spawnSync(process.execPath,[join(ROOT,'scripts/lib/lane-attempt-store.mjs'),'retry-refused',root,records,id,'1','move'],{cwd:root,encoding:'utf8',env:{PATH:bin+':/usr/bin:/bin',HOME:process.env.HOME,FIXTURE_LS_REMOTE:mode}});
  assert.equal(r.status,0,r.stderr);const out=JSON.parse(r.stdout);
  assert.equal(Boolean(out?.setAsideAs),want,r.stdout);assert.equal(existsSync(join(records,id+'.attempt.json')),!want);
  passed++;console.log('PASS '+label);
 } catch(e){failed++;console.error('FAIL '+label+': '+e.message);}
 finally{rmSync(root,{recursive:true,force:true});}
}
{
 // A canonical blob read that FAILS (exit 128) is never absence: unknown, nothing set aside.
 const label='a failing canonical blob read (rev-parse exit 128) is unknown, never unpublished';
 const root=mkdtempSync(join(tmpdir(),'sg-revparse-fail-'));
 try {
  const records=join(root,'records'),bin=join(root,'bin'),name='hand-'+'9'.repeat(64);mkdirSync(records);mkdirSync(bin);
  writeFileSync(join(bin,'git'),'#!/bin/sh\ncase "$1" in ls-remote|fetch) exit 0;; merge-base) exit 1;; rev-parse) exit 128;; esac\nexit 2\n',{mode:0o755});
  for(const suffix of ['.attempt.json','.output','.exit'])writeFileSync(join(records,name+suffix),suffix==='.exit'?'1\n':'{"fixture":true}\n');
  writeFileSync(join(records,name+'.submission.json'),JSON.stringify({version:1,target:'lane/mac-mail-20261101-010000Z-0123456789ab',head:'e'.repeat(40),blobs:[{path:'artifacts/x.json',oid:'f'.repeat(40)}]})+'\n');
  const env={PATH:bin+':/usr/bin:/bin',HOME:process.env.HOME},store=join(ROOT,'scripts/lib/lane-attempt-store.mjs');
  const d=spawnSync(process.execPath,[store,'refused-disposition',root,join(records,name+'.submission.json')],{cwd:root,encoding:'utf8',env});
  assert.equal(d.status,0,d.stderr);assert.equal(d.stdout.trim(),'unknown');
  const r=spawnSync(process.execPath,[store,'retry-refused',root,records,name,'1','derive'],{cwd:root,encoding:'utf8',env});
  assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout),null);
  assert.equal(existsSync(join(records,'refused',name+'.retried')),false,'no retry marker');assert.ok(existsSync(join(records,name+'.attempt.json')),'nothing set aside');
  passed++;console.log('PASS '+label);
 } catch(e){failed++;console.error('FAIL '+label+': '+e.message);}
 finally{rmSync(root,{recursive:true,force:true});}
}
{
 // Push evidence is the raw capture OR the final terminal (raw is written first); and
 // only a truly absent receipt means "no push" (a dangling symlink holds).
 for(const [label,setup,want] of [['a refused attempt with only the raw push capture is never retried','raw',null],['a dangling-symlink receipt holds instead of reading as no push','dangling',null]]){
  const root=mkdtempSync(join(tmpdir(),'sg-push-evidence-'));
  try {
   const records=join(root,'records'),bin=join(root,'bin'),id='repair-build-'+'f'.repeat(64);mkdirSync(records);mkdirSync(bin);
   writeFileSync(join(bin,'git'),'#!/bin/sh\nif [ "$1" = ls-remote ] || [ "$1" = fetch ]; then exit 0; fi\nexit 1\n',{mode:0o755});
   for(const suffix of ['.attempt.json','.ops.json','.output','.terminal.json'])writeFileSync(join(records,id+suffix),'{"fixture":true}\n');
   if(setup==='raw'){writeFileSync(join(records,id+'.submission.json'),JSON.stringify({version:1,target:'lane/mac-mail-20261101-010000Z-0123456789ab',head:'d'.repeat(40),blobs:[]})+'\n');writeFileSync(join(records,id+'.submission.json.push.raw.json'),'{"raw":true}\n');}
   else symlinkSync(join(root,'missing-receipt'),join(records,id+'.submission.json'));
   const r=spawnSync(process.execPath,[join(ROOT,'scripts/lib/lane-attempt-store.mjs'),'retry-refused',root,records,id,'1','move'],{cwd:root,encoding:'utf8',env:{PATH:bin+':/usr/bin:/bin',HOME:process.env.HOME}});
   assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout),want);assert.ok(existsSync(join(records,id+'.attempt.json')),'nothing set aside');
   passed++;console.log('PASS '+label);
  } catch(e){failed++;console.error('FAIL '+label+': '+e.message);}
  finally{rmSync(root,{recursive:true,force:true});}
 }
}
{
 // The notice ("move") path is capped too: the fourth refusal holds and is recorded.
 const label='a notice refused a fourth time is capped: no move, .capped written';
 const root=mkdtempSync(join(tmpdir(),'sg-notice-cap-'));
 try {
  const records=join(root,'records'),id='repair-build-'+'b'.repeat(64);mkdirSync(records);
  const results=[];
  for(let i=0;i<4;i++){
   for(const suffix of ['.attempt.json','.ops.json','.output','.terminal.json'])writeFileSync(join(records,id+suffix),'{"try":'+i+'}\n');
   const r=spawnSync(process.execPath,[join(ROOT,'scripts/lib/lane-attempt-store.mjs'),'retry-refused',root,records,id,'1','move'],{cwd:root,encoding:'utf8',env:{PATH:'/usr/bin:/bin',HOME:process.env.HOME}});
   assert.equal(r.status,0,r.stderr);results.push(JSON.parse(r.stdout));
  }
  assert.deepEqual(results.slice(0,3).map(x=>x?.n),[1,2,3]);assert.equal(results[3],null,'the fourth refusal is held');
  assert.equal(readFileSync(join(records,'refused',id+'.capped'),'utf8'),'4\n');assert.ok(existsSync(join(records,id+'.attempt.json')),'the capped attempt stays in place');
  passed++;console.log('PASS '+label);
 } catch(e){failed++;console.error('FAIL '+label+': '+e.message);}
 finally{rmSync(root,{recursive:true,force:true});}
}
{
 // The readback's ls-remote never inherits the tick guard (FD8).
 const label='the readback ls-remote does not inherit the tick guard FD8';
 const root=mkdtempSync(join(tmpdir(),'sg-lsremote-fd8-'));
 try {
  const bin=join(root,'bin'),probe=join(root,'fd8'),receipt=join(root,'r.submission.json');mkdirSync(bin);
  writeFileSync(join(bin,'git'),'#!/bin/sh\nif [ "$1" = ls-remote ]; then if { true >&8; } 2>/dev/null; then echo HELD > "$FIXTURE_FD8"; else echo CLOSED > "$FIXTURE_FD8"; fi; fi\nif [ "$1" = merge-base ] || [ "$1" = rev-parse ]; then exit 1; fi\nexit 0\n',{mode:0o755});
  writeFileSync(receipt,JSON.stringify({version:1,target:'lane/mac-mail-20261101-010000Z-0123456789ab',head:'a'.repeat(40),blobs:[]})+'\n');
  const r=bashNoRc(['-c','exec 8<"$RECEIPT"; "$NODE" "$M" refused-disposition "$ROOT" "$RECEIPT"; exit $?'],{cwd:root,encoding:'utf8',env:{PATH:bin+':/usr/bin:/bin',HOME:process.env.HOME,NODE:process.execPath,M:join(ROOT,'scripts/lib/lane-attempt-store.mjs'),ROOT:root,RECEIPT:receipt,FIXTURE_FD8:probe}});
  assert.equal(r.status,0,r.stderr);assert.ok(existsSync(probe),'the fixture git never ran: PATH was replaced before the readback (a shell startup file?); stderr: '+r.stderr);assert.equal(r.stdout.trim(),'unpublished','stderr: '+r.stderr);assert.equal(readFileSync(probe,'utf8').trim(),'CLOSED');
  passed++;console.log('PASS '+label);
 } catch(e){failed++;console.error('FAIL '+label+': '+e.message);}
 finally{rmSync(root,{recursive:true,force:true});}
}
{
 // The readback's ls-remote runs in its own process group: a hung helper dies with it.
 const label='a hung readback ls-remote is bounded and its helper is killed with its group';
 const root=mkdtempSync(join(tmpdir(),'sg-lsremote-timeout-'));
 try {
  const bin=join(root,'bin'),pidFile=join(root,'helper.pid'),receipt=join(root,'r.submission.json');mkdirSync(bin);
  writeFileSync(join(bin,'git'),'#!/bin/sh\nsh -c \'echo $$ > "$FIXTURE_HELPER_PID"; exec sleep 300\' </dev/null >/dev/null 2>&1 &\nwait\n',{mode:0o755});
  writeFileSync(receipt,JSON.stringify({version:1,target:'lane/mac-mail-20261101-010000Z-0123456789ab'})+'\n');
  const began=Date.now(),r=spawnSync(process.execPath,[join(ROOT,'scripts/lib/lane-attempt-store.mjs'),'refused-disposition',root,receipt],{cwd:root,encoding:'utf8',timeout:30000,env:{PATH:bin+':/usr/bin:/bin',HOME:process.env.HOME,SIGNALGRID_LS_REMOTE_TIMEOUT_SEC:'3',FIXTURE_HELPER_PID:pidFile}});
  assert.equal(r.status,0,r.stderr);assert.equal(r.stdout.trim(),'unknown','a timed-out read is never absence');assert.ok(Date.now()-began<15000);
  const pid=pidWhenWritten(pidFile);let gone=false;
  for(let i=0;i<40&&!gone;i++){try{process.kill(pid,0);spawnSync('/bin/sleep',['0.1']);}catch(e){gone=e.code==='ESRCH';if(!gone)throw e;}}
  assert.ok(gone,'the helper spawned by the timed-out ls-remote is killed with its group');
  passed++;console.log('PASS '+label);
 } catch(e){failed++;console.error('FAIL '+label+': '+e.message);}
 finally{rmSync(root,{recursive:true,force:true});}
}

{
 // A machine's shell startup file must not choose which git a fixture runs (hosted macOS did).
 const label='a fixture shell ignores a ~/.bashrc that puts another git first on PATH';
 const root=mkdtempSync(join(tmpdir(),'sg-bashrc-path-'));
 try {
  const bin=join(root,'bin'),other=join(root,'other');mkdirSync(bin);mkdirSync(other);
  writeFileSync(join(bin,'git'),'#!/bin/sh\necho fixture\n',{mode:0o755});writeFileSync(join(other,'git'),'#!/bin/sh\necho machine\n',{mode:0o755});
  writeFileSync(join(root,'.bashrc'),'export PATH="'+other+':$PATH"\n');
  const env={PATH:bin+':/usr/bin:/bin',HOME:root};
  const r=bashNoRc(['-c','git'],{cwd:root,encoding:'utf8',env});
  assert.equal(r.status,0,r.stderr);assert.equal(r.stdout.trim(),'fixture');
  // The control: the same shell on spawnSync's default socket stdin does read it (macOS bash only).
  const bare=spawnSync('/bin/bash',['-c','git'],{cwd:root,encoding:'utf8',env});
  if(process.platform==='darwin')assert.equal(bare.stdout.trim(),'machine','the defect this guards is gone: drop the helper or this control');
  passed++;console.log('PASS '+label);
 } catch(e){failed++;console.error('FAIL '+label+': '+e.message);}
 finally{rmSync(root,{recursive:true,force:true});}
}
{
 // The tick's pending-heartbeat notifier must accept every merge_state and check_state the
 // readback can emit for a healthy young PR. GitHub reports a just-opened PR as
 // mergeStateStatus UNKNOWN with an empty check rollup (check_state "unknown"); the
 // notifier rejected both, threw "pending metadata missing, stale or foreign", and the
 // tick raised a cloud hand five minutes after every heartbeat (#439 6952954080).
 const label='the tick pending notifier accepts every merge/check state the readback emits';
 try {
  const deliver=readFileSync(join(ROOT,'scripts/lane-deliver.mjs'),'utf8'),tick=readFileSync(join(ROOT,'scripts/mac/lane-tick.sh'),'utf8');
  const arr=(src,re,what)=>{const m=re.exec(src);assert.ok(m,what+' list not found');return JSON.parse(m[1]);};
  const emittedMerge=arr(deliver,/const mergeState = (\[[^\]]*\])\.includes\(pr\.mergeStateStatus\)/,'readback merge_state');
  const emittedCheck=['failed','unknown','pending','success'];
  assert.ok(/const checkState = states\.includes\("failed"\) \? "failed" : states\.includes\("unknown"\) \|\| !states\.length \? "unknown" : states\.includes\("pending"\) \? "pending" : "success";/.test(deliver),'readback check_state derivation changed: update emittedCheck');
  const acceptedMerge=arr(tick,/!(\["BEHIND"[^\]]*\])\.includes\(observed\.merge_state\)/,'tick merge_state');
  const acceptedCheck=arr(tick,/!(\["failed"[^\]]*\])\.includes\(observed\.check_state\)/,'tick check_state');
  assert.deepEqual(emittedMerge.filter(v=>!acceptedMerge.includes(v)),[],'merge_state values the readback emits but the tick rejects');
  assert.deepEqual(emittedCheck.filter(v=>!acceptedCheck.includes(v)),[],'check_state values the readback emits but the tick rejects');
  // A failed check still raises at once and a PR pending an hour still raises: the reason rule is unchanged.
  assert.ok(tick.includes('reason = observed.check_state === "failed" ? "terminal failed check" : observed.age_seconds >= 3600 ? "pending at least one hour" : null;'),'pending reason rule changed');
  passed++;console.log('PASS '+label);
 } catch(e){failed++;console.error('FAIL '+label+': '+e.message);}
}
// Main/reader (#439, 7061217609) P1: the actual Mac tick consumer must accept what the
// actual producer now emits. Each case runs the real CLI readback, then feeds its exact
// stdout through the real `_hb_pending_hand` JS from scripts/mac/lane-tick.sh. A young
// PR ends "metadata is current"; failed-check and aged PRs pass the schema and binding
// checks and reach the notification stage (the owner check, which this fixture does not
// hold). A schema or metadata refusal there is the regression.
function tickPendingConsumer(){
 const tick=readFileSync(join(ROOT,"scripts/mac/lane-tick.sh"),"utf8"),a=tick.indexOf("_hb_pending_hand() {");
 const start=tick.indexOf("<<'JS'\n",a)+"<<'JS'\n".length,end=tick.indexOf("\nJS\n",start);
 assert.ok(a>=0&&start>a&&end>start,"actual pending consumer block must be present");
 const body=tick.slice(start,end),swallow="})().catch(() => {";
 assert.equal(body.split(swallow).length,2,"consumer error handler shape changed");
 // Test copy only: surface the swallowed error so a refusal cannot pass as a hand.
 return body.replace(swallow,"})().catch((error) => { console.error(\"CONSUMER_ERROR \" + (error && error.message));");
}
const nowIso=(ms)=>new Date(ms).toISOString().replace(/\.\d{3}Z$/,".000Z");
control("real GitLab pending producer is accepted by the actual young-heartbeat tick consumer",{gitlab:true,ghMissing:true},f=>{
 const receipt=join(f.root,"gitlab-e2e.submission.json"),sent=f.run(["--receipt",receipt]);assert.equal(sent.status,0,sent.stderr+sent.stdout);
 const originalBytes=readFileSync(receipt),original=JSON.parse(originalBytes);
 f.refresh();
 const back=f.readback(receipt);assert.equal(back.status,4,back.stdout+back.stderr);
 const lines=back.stdout.split("\n").filter(line=>line.startsWith("pending delivery observation "));assert.equal(lines.length,1);
 const observed=JSON.parse(lines[0].slice("pending delivery observation ".length));
 assert.deepEqual(Object.keys(observed).sort(),["version","repository","target","original_head","receipt_sha256","pr_number","base","pr_head","created_at","observed_at","age_seconds","merge_state","check_state","auto_merge_requested","steward_pending"].sort());
 assert.equal(observed.repository,original.repository);assert.equal(observed.target,original.target);assert.equal(observed.original_head,original.head);
 assert.equal(observed.receipt_sha256,createHash("sha256").update(originalBytes).digest("hex"));
 assert.equal(observed.pr_number,7,"the IID comes from the captured original push URL");
 assert.equal(observed.pr_head,f.git(["rev-parse",`refs/heads/${original.target}`],join(f.root,"remote.git")),"the pending head is the exact live topic, including its lawful refresh");
 assert.notEqual(observed.pr_head,original.head);
 assert.equal(observed.base,BASE);assert.equal(observed.created_at,original.at,"age starts at the original submission receipt");
 assert.equal(observed.age_seconds,Math.floor((Date.parse(observed.observed_at)-Date.parse(original.at))/1000));
 assert.ok(observed.age_seconds>=0&&observed.age_seconds<3600,"the original is young");
 assert.equal(observed.merge_state,"UNKNOWN");assert.equal(observed.check_state,"unknown","Git-only evidence cannot report successful hosted checks");
 assert.equal(observed.auto_merge_requested,false);assert.equal(observed.steward_pending,true);
 const records=join(f.root,"records");mkdirSync(records);
 const consumed=spawnSync(process.execPath,["-",receipt,back.stdout,records,"20261213T010203Z-4242","","",String(process.pid),f.repo],{cwd:f.repo,input:tickPendingConsumer(),encoding:"utf8",timeout:60000});
 assert.equal(consumed.status,0,consumed.stdout+consumed.stderr);
 assert.doesNotMatch(consumed.stderr,/CONSUMER_ERROR/);
 assert.match(consumed.stdout,/pending heartbeat metadata is current; no new notification needed/);
 assert.deepEqual(readdirSync(records),[],"a young pending heartbeat creates no notification intent");
 assert.deepEqual(readFileSync(receipt),originalBytes);assert.equal(f.pushes().length,1);assert.deepEqual(f.ghCalls(),[]);
});
for(const item of [
 {name:"young steward-pending",armed:false,ageMs:60000,rollup:[{__typename:"CheckRun",name:"ci",status:"COMPLETED",conclusion:"SUCCESS"}],want:"current"},
 {name:"failed-check steward-pending",armed:false,ageMs:60000,rollup:[{__typename:"CheckRun",name:"ci",status:"COMPLETED",conclusion:"FAILURE"}],want:"notify"},
 {name:"aged steward-pending",armed:false,ageMs:7200000,rollup:[{__typename:"CheckRun",name:"ci",status:"IN_PROGRESS",conclusion:null}],want:"notify"},
 {name:"armed (legacy shape) young",armed:true,ageMs:60000,rollup:[{__typename:"CheckRun",name:"ci",status:"COMPLETED",conclusion:"SUCCESS"}],want:"current"},
])control(`real producer → real tick consumer: ${item.name}`,{readbackState:"OPEN",readbackObservation:{autoMergeRequest:item.armed?{}:null,createdAt:nowIso(Date.now()-item.ageMs),statusCheckRollup:item.rollup}},f=>{
 const receipt=join(f.root,"e2e.submission.json"),sent=f.run(["--receipt",receipt]);assert.equal(sent.status,0,sent.stderr);
 const back=f.readback(receipt);assert.equal(back.status,4,back.stdout+back.stderr);
 const line=back.stdout.split("\n").find(l=>l.startsWith("pending delivery observation "));const observed=JSON.parse(line.slice("pending delivery observation ".length));
 assert.equal(observed.auto_merge_requested,item.armed,"auto_merge_requested reports the real arming state, never null-as-armed");
 assert.equal(observed.steward_pending,item.armed?undefined:true);
 const records=join(f.root,"records");mkdirSync(records,{recursive:true});
 const c=spawnSync(process.execPath,["-",receipt,back.stdout,records,"20261121T100000Z-4242","","",String(process.pid),f.repo],{cwd:f.repo,input:tickPendingConsumer(),encoding:"utf8",timeout:60000});
 const out=c.stdout+c.stderr;
 assert.doesNotMatch(out,/pending scalar schema differs|pending metadata missing, stale or foreign|one original delivery observation required|original binding differs|pending input differs/,"the real consumer refused the real producer: "+out);
 if(item.want==="current"){assert.equal(c.status,0,out);assert.match(c.stdout,/pending heartbeat metadata is current; no new notification needed/);}
 else {assert.doesNotMatch(c.stdout,/metadata is current/,"a failed or aged PR must reach the notification stage");
  const err=(c.stderr.match(/CONSUMER_ERROR (.*)/)||[])[1]??"";console.error("  consumer stopped at: "+err);
  assert.match(err,/tick token|owner/,"must pass schema, binding and reason checks and stop only at the tick-owner check: "+err);}
});
// P3: steward mode needs positive evidence. Absent, partial and mismatched push capture,
// and a missing producer binding, must not earn pending status for an unarmed OPEN PR.
for(const [name,damage] of [
 ["absent push capture",(r)=>{renameSync(r+".push.json",r+".push.json.gone");renameSync(r+".push.raw.json",r+".push.raw.json.gone");}],
 ["partial push capture (terminal only)",(r)=>renameSync(r+".push.raw.json",r+".push.raw.json.gone")],
 ["mismatched push capture (other target)",(r)=>{for(const n of [".push.json",".push.raw.json"]){const v=JSON.parse(readFileSync(r+n,"utf8"));v.target="lane/mac-mail-20261121-000000Z-000000000000";writeFileSync(r+n,JSON.stringify(v)+"\n");}}],
])control(`steward_pending without positive push evidence is not pending: ${name}`,{readbackState:"OPEN",readbackObservation:{autoMergeRequest:null}},f=>{
 const receipt=join(f.root,"ev.submission.json"),sent=f.run(["--receipt",receipt]);assert.equal(sent.status,0,sent.stderr);
 assert.equal(JSON.parse(readFileSync(receipt,"utf8")).steward_pending,true);
 assert.equal(f.readback(receipt).status,4,"control: the intact evidence reads as pending");
 damage(receipt);
 const back=f.readback(receipt);
 assert.notEqual(back.status,4,"unevidenced steward_pending must not read as pending: "+back.stdout);
 assert.notEqual(back.status,0,"and never as delivered");
 assert.doesNotMatch(back.stdout,/"steward_pending":true/);
});
{
 // Codex P2 on #2620: drive the ACTUAL selected notification receiver guard. An
 // old-source control includes its actual conditional, never a copied JSON rule.
 const label='a persisted notification intent survives a reboot-changed store device; every other field stays exact';
 try {
  const tick=readFileSync(join(ROOT,'scripts/mac/lane-tick.sh'),'utf8'),start=tick.indexOf('    function sameNotificationBinding(');
  const guard=tick.split('\n').filter(line=>line.includes('throw Error("notification intent binding differs")'));
  assert.equal(guard.length,1,'one actual notification receiver guard');
  let helper='';
  if(start!==-1){const end=tick.indexOf('\n    }\n',start);assert.ok(end!==-1,'helper end not found');helper=tick.slice(start,end+6);}
  const receive=new Function('prior','binding',helper+'\n'+guard[0]+'\nreturn true;');
  const same=(prior,current)=>{try{return receive({binding:prior},current)}catch(e){assert.equal(e.message,'notification intent binding differs');return false}};
  const base={version:1,kind:'pending-heartbeat-notification',attempt:'a'.repeat(64),receipt_sha256:'b'.repeat(64),repository:'o/r',target:'lane/x',original_head:'c'.repeat(40),pr_number:7,store:{dev:16777220,ino:4242}};
  const copy=(o)=>JSON.parse(JSON.stringify(o));
  assert.equal(same(copy(base),copy(base)),true,'identical binding');
  assert.equal(same(copy(base),{...copy(base),store:{dev:16777231,ino:4242}}),true,'reboot: device changed, inode same');
  assert.equal(JSON.stringify(base)===JSON.stringify({...base,store:{dev:16777231,ino:4242}}),false,'control: the old exact rule rejects the reboot case');
  assert.equal(same(copy(base),{...copy(base),store:{dev:16777220,ino:4243}}),false,'inode changed');
  assert.equal(same(copy(base),{...copy(base),pr_number:8}),false,'another field changed');
  assert.equal(same({...copy(base),store:{dev:-1,ino:4242}},copy(base)),false,'malformed persisted device');
  assert.equal(same({...copy(base),store:{dev:1,ino:4242,extra:1}},copy(base)),false,'extra persisted store key');
  assert.equal(same({...copy(base),store:null},copy(base)),false,'missing persisted store');
  assert.equal(same(null,copy(base)),false,'missing persisted binding');
  passed++;console.log('PASS '+label);
 } catch(e){failed++;console.error('FAIL '+label+': '+e.message);}
}
console.log(`lane-delivery regression: ${passed} passed, ${failed} failed, 0 skipped`);
process.exitCode = failed ? 1 : 0;
