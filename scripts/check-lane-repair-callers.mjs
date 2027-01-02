// Producer repair wiring and original-attempt preservation regression checks.
// Source copy + disposable Git + the real Bash FD8 guard. Only publication transport
// is replaced by a local argv/ops capture. This is not provider/host containment proof.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, readdirSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import control from 'node:test';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { closeSync, constants, fstatSync, openSync } from 'node:fs';
import { scratchGit, scratchGitEnv } from './lib/scratch-git.mjs';
// One-operation reads (no stat/exists-then-read on the same path): O_NOFOLLOW open, fstat and read the SAME descriptor.
// null only for ENOENT/ENOTDIR; every other error is thrown, so an unreadable file is never taken for a missing one.
const readRegular=p=>{const fd=openSync(p,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);try{return {s:fstatSync(fd),raw:readFileSync(fd)}}finally{closeSync(fd)}};
const readIfPresent=p=>{try{return readRegular(p).raw}catch(e){if(e&&(e.code==='ENOENT'||e.code==='ENOTDIR'))return null;throw e}};
const jsonLines=p=>{const b=readIfPresent(p);return b===null?[]:b.toString('utf8').trim().split('\n').filter(Boolean)};
{ // present-but-unreadable fails closed for EVERY uid (a directory where a file is required); only a missing path is null
  const probe=mkdtempSync(join(tmpdir(),'sg-read-probe-'));
  assert.equal(readIfPresent(join(probe,'absent')),null,'a missing path reads as absent');
  assert.throws(()=>readIfPresent(probe),'a present-but-unreadable path must throw, never read as absent');
  assert.throws(()=>jsonLines(probe),'jsonLines must not turn an unreadable path into an empty log');
  rmSync(probe,{recursive:true,force:false});
}

const SOURCE = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL('../', import.meta.url));
assert.ok(SOURCE, 'explicit disposable-source root argument required');
const MODULE = 'scripts/lib/lane-repair.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const enc = x => Buffer.from(JSON.stringify(x) + '\n');
const quote = s => "'" + String(s).replaceAll("'", "'\\''") + "'";
const parentEnv = scratchGitEnv(process.env);
// Both are known local executables; no repository hook or model helper is selected.
const GIT = spawnSync('/bin/sh',['-c','command -v git'],{env:parentEnv,encoding:'utf8'}).stdout.trim();
let serial = 0;
function put(p,b) { mkdirSync(dirname(p),{recursive:true}); writeFileSync(p,b,{flag:'wx',mode:0o600,flush:true}); }
function rawFiles(prefix) {
 const d=dirname(prefix),name=prefix.slice(d.length+1),out={};
 for(const n of readdirSync(d).filter(n=>n===name||n.startsWith(name+'.')||name.startsWith('.sg-heartbeat-')&&/^\.sg-last-heartbeat-(attempt|result)$/.test(n)).sort()) {
  const p=join(d,n),{s,raw}=readRegular(p);assert.ok(s.isFile(),'original evidence must remain regular');
  out[n]={raw:raw.toString('hex'),ino:s.ino,dev:s.dev,mode:s.mode,nlink:s.nlink};
 }
 return out;
}
// Owner order 2026-11-01: a refused original (exit 1/2) stays in place byte-identical,
// is marked refused/<name>.retried, and its retry runs under its own successor prefix.
const successorOf=name=>name.replace(/-[a-f0-9]{64}$/,'')+'-'+sha(name+':retry');
function retried(f,o) {
 const name=o.prefix.split('/').at(-1);preserved(o.prefix,o.initial);
 const marker=JSON.parse(readFileSync(join(f.store,'refused',name+'.retried'),'utf8'));
 assert.equal(marker.successor,successorOf(name));assert.equal(marker.n,1);assert.equal(marker.root,name);
 return join(f.store,marker.successor);
}
function preserved(prefix,before) {
 const now=rawFiles(prefix);for(const [name,state] of Object.entries(before))assert.deepEqual(now[name],state,'original bytes/inode/mode preserved: '+name);
}
function fixture() {
 // Baseline RED is an intentional behavior assertion, not ERR_MODULE_NOT_FOUND.
 assert.ok(existsSync(join(SOURCE,MODULE)), 'ASSERTFAIL missing bounded repair DATA/FD8 consumer capability at '+MODULE);
 const parent=realpathSync(mkdtempSync(join(tmpdir(),'sg-frozen-repair-v1-'))),root=join(parent,'repo'),bin=join(parent,'bin');
 mkdirSync(root);mkdirSync(bin);
 const env={...parentEnv,PATH:`${bin}:${dirname(process.execPath)}:${dirname(GIT)}:/usr/bin:/bin`,TMPDIR:parent,
  GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0',
  GIT_AUTHOR_NAME:'repair fixture',GIT_AUTHOR_EMAIL:'fixture@example.invalid',
  GIT_COMMITTER_NAME:'repair fixture',GIT_COMMITTER_EMAIL:'fixture@example.invalid',SIGNALGRID_LANE:'mac'};
 delete env.NODE_OPTIONS;
 function git(a,cwd=root) {
  const r=scratchGit(cwd,a,{env});
  assert.equal(r.status,0,'disposable Git failed: '+r.stderr);assert.equal(r.signal,null);return r.stdout.trim();
 }
 git(['init','-q','-b','SignalGrid_Alpha']);
 function copyTree(from,to) {
  mkdirSync(to,{recursive:true});
  for(const n of readdirSync(from)) {
   const a=join(from,n),b=join(to,n),s=lstatSync(a);
   assert.ok(!s.isSymbolicLink(),'fixture source cannot redirect through a symlink');
   if(s.isDirectory())copyTree(a,b);else if(s.isFile()&&n.endsWith('.mjs')){copyFileSync(a,b);chmodSync(b,s.mode&0o777);}
  }
 }
 copyTree(join(SOURCE,'scripts/lib'),join(root,'scripts/lib'));
 const tick=readFileSync(join(SOURCE,'scripts/mac/lane-tick.sh'),'utf8');
 const start=tick.indexOf('# BEGIN OWNED TICK GUARD'),finish=tick.indexOf('# END OWNED TICK GUARD',start);
 assert.ok(start>=0&&finish>start,'exact source guard boundaries required');
 const guardBlock=tick.slice(start,finish+'# END OWNED TICK GUARD'.length);
 const cliLog=join(parent,'transport.jsonl'),gitLog=join(parent,'git.jsonl');
 const transport=`import fs from 'node:fs';\nconst a=process.argv.slice(2);let ops=null;\nif(a[0]==='batch')ops=JSON.parse(fs.readFileSync(a[1],'utf8'));\nfs.appendFileSync(process.env.FIXTURE_CLI_LOG,JSON.stringify({args:a,ops})+'\\n');\nif(a[0]!=='batch'){console.error('forbidden original operation');process.exit(99)}\nconst mode=process.env.FIXTURE_TRANSPORT_MODE||'ok';\nif(mode==='signal')process.kill(process.pid,'SIGTERM');\nif(mode==='exit1'){console.error('fixture repair transport unconfirmed');process.exit(1)}\nif(mode==='exit2'){console.error('fixture repair transport refused');process.exit(2)}\nconst receipt=a[a.indexOf('--receipt')+1];if(!receipt)process.exit(98);\nfs.writeFileSync(receipt,JSON.stringify({version:1,fixtureRepair:true,canonical_merge_verified:false})+'\\n',{flag:'wx',mode:0o600,flush:true});\nconsole.log('fixture repair submitted; canonical merge unverified');\n`;
 put(join(root,'scripts/lane-deliver.mjs'),transport);
 put(join(root,'artifacts/agent-heartbeats/mac-lane-tick.json'),'{"result":"original frozen heartbeat"}\n');
 put(join(root,'fixture.txt'),'disposable fixture\n');git(['add','.']);git(['commit','-qm','frozen source-copy fixture']);
 const head=git(['rev-parse','HEAD']);env.FIXTURE_HEAD=head;env.FIXTURE_CLI_LOG=cliLog;
 // Real local Git handles metadata; a remote/network operation is never forwarded.
 put(join(bin,'git'),`#!${process.execPath}\nimport fs from 'node:fs';import{spawnSync}from'node:child_process';const a=process.argv.slice(2);fs.appendFileSync(${JSON.stringify(gitLog)},JSON.stringify(a)+'\\n');if(a[0]==='remote'&&a[1]==='get-url'){console.log('https://github.com/fixture/route.git');process.exit(0)}if(a[0]==='ls-remote'&&process.env.FIXTURE_LS_REMOTE==='absent')process.exit(0);const canon=process.env.FIXTURE_CANONICAL??(process.env.FIXTURE_LS_REMOTE==='absent'?'absent':'');if(a[0]==='fetch'&&canon)process.exit(0);if(a[0]==='merge-base'&&canon)process.exit(canon==='landed'?0:1);if(a[0]==='ls-remote'&&process.env.FIXTURE_LS_REMOTE==='present'){console.log('0'.repeat(40)+String.fromCharCode(9)+a[a.length-1]);process.exit(0)}if(a.some(x=>['push','fetch','ls-remote','clone'].includes(x))){console.error('fixture forbids remote transport');process.exit(97)}const r=spawnSync(${JSON.stringify(GIT)},a,{stdio:'inherit'});process.exit(r.status??96);\n`);chmodSync(join(bin,'git'),0o755);
 const storeModule=join(root,'scripts/lib/lane-attempt-store.mjs');
 const initialized=spawnSync(process.execPath,[storeModule,'init',root],{cwd:root,env,encoding:'utf8'});
 assert.equal(initialized.status,0,initialized.stderr);
 const store=initialized.stdout.trim();assert.ok(store.startsWith(root+sep+'.git'+sep),'fixture init must stay in disposable common Git directory');
 const f={parent,root,bin,env,head,store,guardBlock,cliLog,gitLog,git,storeModule,transport};
 f.cli=(a,{checkout=root,extra={}}={})=>spawnSync(process.execPath,[join(checkout,MODULE),...a],{cwd:checkout,env:{...env,...extra},encoding:'utf8'});
 f.calls=()=>jsonLines(cliLog).map(JSON.parse);
 f.clean=()=>rmSync(parent,{recursive:true,force:true});return f;
}
function original(f,producer,{exit=3,legacy=false,secret='',receipt=true,gitlab=false,title='Lane mail (mac): heartbeat mac-lane-tick',repository,pushExtra=[],pushExit=0}={}) {
 const attempt=producer==='heartbeat'?'20261031T010000Z-456':sha(producer+'-same-original');
 const prefix=join(f.store,producer==='heartbeat'?'.sg-heartbeat-'+attempt:producer==='build'?'hand-'+attempt:'objective-'+attempt);
 const intent=producer==='heartbeat'?{attempt,result:'unknown original '+secret}:
  producer==='build'?{at:'20261031T010000Z',state:'attempted; pending exact readback',receipt:prefix+'.submission.json'}:
  {at:'2026-10-31T01:00:00Z',escalation:'same-source-escalation',state:'attempted; pending exact readback',receipt:prefix+'.submission.json'};
 if(producer==='heartbeat'){put(prefix+'.log',Buffer.concat([enc(intent),Buffer.from('original transport/GET uncertainty '+secret+'\n')]));put(join(f.store,'.sg-last-heartbeat-attempt'),attempt);put(join(f.store,'.sg-last-heartbeat-result'),intent.result);}
 else put(prefix+'.attempt.json',enc(intent));
 if(producer==='build')put(prefix+'.output','original build hand unconfirmed '+secret+'\n');
 if(producer==='objective')put(prefix+'.terminal.json',enc({status:exit,error:null,stdout:'original escalation unconfirmed '+secret,stderr:''}));
 else put(prefix+'.exit',String(exit)+'\n');
 if(receipt) {
  const r={version:1,at:'2026-10-31T01:00:00Z',repository:repository??(gitlab?'DanFashauer/signalgrid-review-hub':'fixture/route'),base:f.head,head:f.head,
   target:'lane/mac-mail-20261031-010000Z-0123456789ab',
   ...(gitlab?{forge:'gitlab',title}:{}),
   ...(legacy?{}:{producer_head:f.head,producer_source_sha256:sha(f.transport)}),
   blobs:[{path:'artifacts/agent-heartbeats/mac-lane-tick.json',oid:f.git(['rev-parse',f.head+':artifacts/agent-heartbeats/mac-lane-tick.json'])}]};
  put(prefix+'.submission.json',enc(r));
  if(!legacy) {
   const binding={version:1,kind:'original-lane-push-terminal',receipt_sha256:sha(enc(r)),repository:r.repository,
    base:r.base,head:r.head,target:r.target,producer_head:r.producer_head,producer_source_sha256:r.producer_source_sha256};
   const command=['git','push',...(gitlab?['-o','merge_request.create','-o','merge_request.target=SignalGrid_Alpha','-o','merge_request.title='+title]:[]),...pushExtra,'origin','HEAD:refs/heads/'+r.target],stdout=Buffer.from('original topic accepted\n'),stderr=Buffer.alloc(0);
   const b={...binding,kind:binding.kind+'-raw',command,status:pushExit,signal:null,error:null,
    stdout_base64:stdout.toString('base64'),stderr_base64:stderr.toString('base64'),stdout_sha256:sha(stdout),stderr_sha256:sha(stderr)};
   put(prefix+'.submission.json.push.raw.json',enc(b));
   put(prefix+'.submission.json.push.json',enc({...binding,command,status:pushExit,signal:null,error:null,stdout:stdout.toString(),stderr:'',
    stdout_sha256:sha(stdout),stderr_sha256:sha(stderr),raw_capture_sha256:sha(enc(b)),utf8_valid:true}));
  }
 }
 return {producer,prefix,intent,initial:rawFiles(prefix)};
}
function request(f,o,checkout=f.root,extra={}) {
 const before=rawFiles(o.prefix),r=f.cli(['request',checkout,o.producer,o.prefix],{checkout,extra});
 assert.equal(r.status,0,'request must preserve bounded DATA: '+r.stderr+r.stdout);assert.equal(r.signal,null);
 const lines=r.stdout.trim().split('\n');assert.equal(lines.length,1,'request stdout is exactly one absolute DATA path');
 const p=lines[0];assert.ok(p.startsWith(f.store+sep),'request lives only in exact shared store');
 const {s,raw}=readRegular(p);assert.ok(s.isFile()&&s.nlink===1);assert.equal(s.mode&0o777,0o600);
 const data=JSON.parse(raw);assert.equal(data.version,1);assert.equal(data.kind,'lane-delivery-repair-request');
 assert.equal(data.producer,o.producer);assert.equal(data.original_attempt.prefix,o.prefix);assert.match(data.original_attempt.intent_sha256,/^[a-f0-9]{64}$/);
 assert.ok(typeof data.id==='string'&&data.id.length>0);assert.equal(data.readback_only,true);
 assert.ok(['SOURCE_BOUND','UNVERIFIED'].includes(data.provenance));assert.ok(Array.isArray(data.evidence)&&data.evidence.length>0);
 const base=o.prefix.split('/').at(-1);
 for(const [name,state] of Object.entries(before)){if(!name.startsWith(base+'.'))continue;const suffix=name.slice(base.length),e=data.evidence.find(e=>e.suffix===suffix);
  assert.ok(e,'DATA binds each original evidence suffix: '+suffix);const bytes=Buffer.from(state.raw,'hex');assert.equal(e.sha256,sha(bytes));assert.equal(e.bytes,bytes.length);
 }
 preserved(o.prefix,before);return {path:p,raw,data};
}
function owned(f,actions,{checkout=f.root,extra={},before=''}={}) {
 const file=join(f.parent,'owned-'+(++serial)+'.sh'),wrong=join(f.parent,'wrong-guard-'+serial);
 put(wrong,'not the actual tick guard\n');
 const script=`set -u\nREPO_ROOT=${quote(checkout)}\nRECORD_DIR=${quote(f.store)}\nsay(){ printf '%s\\n' "$1"; }\n${f.guardBlock}\n${before}\n${actions}\nexit 0\n`;
 put(file,script);
 // Reading a real Bash script preserves actual shell PPID through $(tick-acquire).
 return spawnSync('/bin/bash',[file],{cwd:checkout,env:{...f.env,FIXTURE_WRONG_GUARD:wrong,...extra},encoding:'utf8'});
}
function notifyCommand(f,r,{checkout=f.root,token='"$TICK_OWNER_TOKEN"',pid='"$$"',suffix=''}={}) {
 return `${quote(process.execPath)} ${quote(join(checkout,MODULE))} notify ${quote(checkout)} ${quote(r.path)} ${token} ${pid} ${suffix}`;
}
function acceptOwned(r) { assert.equal(r.status,0,'actual own Bash must close normally: '+r.stderr+r.stdout);assert.equal(r.signal,null); }
function noRemoteAttempt(f) {
 if(!existsSync(f.gitLog))return;
 for(const row of readFileSync(f.gitLog,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse))
  assert.ok(!row.some(a=>['push','clone'].includes(a)),'request/consumer must not retry or probe original remote operation');
}
function oneRepair(f,count=1) {
 noRemoteAttempt(f);
 const c=f.calls();assert.equal(c.length,count,'exactly the bounded different repair operation');
 for(const row of c){assert.equal(row.args[0],'batch');assert.ok(!row.args.includes('heartbeat')&&!row.args.includes('send')&&!row.args.includes('--auto'));
  assert.ok(Array.isArray(row.ops)&&row.ops.length===1);const op=row.ops[0];assert.equal(op.op,'raise');assert.equal(op.who,'cloud lane');
  assert.ok(typeof op.id==='string'&&op.id.length>0);assert.match(JSON.stringify(op),/unknown|unverified|uncertain/i);
  assert.doesNotMatch(JSON.stringify(op),/no publication|nothing was published|was not published|never published|failed to publish|publication did not occur/i);
 }
 return c;
}
function frozen(id,name,body) { control(id+' '+name,{concurrency:false},()=>{let f;try{f=fixture();body(f);}finally{if(f)f.clean();}}); }

for(const [name,options] of [['pending',{}],['refused',{exit:1,pushExit:1}]]) frozen('GLR01','GitLab source-bound '+name+' heartbeat fallback includes its canonical topic link',f=>{
 const o=original(f,'heartbeat',{gitlab:true,...options}),r=request(f,o);
 assert.equal(r.data.provenance,'SOURCE_BOUND','the exact GitLab option-bearing push is source-bound');
 acceptOwned(owned(f,notifyCommand(f,r)));
 const op=oneRepair(f)[0].ops[0];
 assert.equal(op.where,'https://gitlab.com/DanFashauer/signalgrid-review-hub/-/tree/lane%2Fmac-mail-20261031-010000Z-0123456789ab');
 assert.match(op.need,/no execution, landing or retry authority/);preserved(o.prefix,o.initial);
});
for(const [name,options] of [
 ['control title',{title:'bad\ncontrol'}],['oversized title',{title:'x'.repeat(121)}],
 ['foreign repository',{repository:'someone/else'}],['extra push option',{pushExtra:['-o','merge_request.merge_when_pipeline_succeeds']}],
]) frozen('GLR02','GitLab '+name+' remains unverified without a fallback link',f=>{
 const o=original(f,'heartbeat',{gitlab:true,...options}),r=request(f,o);
 assert.equal(r.data.provenance,'UNVERIFIED');acceptOwned(owned(f,notifyCommand(f,r)));
 assert.equal(oneRepair(f)[0].ops[0].where,undefined);preserved(o.prefix,o.initial);
});
frozen('GLR03','legacy source-bound fallback keeps its existing link behavior',f=>{
 const o=original(f,'heartbeat'),r=request(f,o);assert.equal(r.data.provenance,'SOURCE_BOUND');
 acceptOwned(owned(f,notifyCommand(f,r)));assert.equal(oneRepair(f)[0].ops[0].where,undefined);preserved(o.prefix,o.initial);
});


// Only external delivery is doubled. CLI entry logging observes the actual
// original producer terminal at the instant the real repair module is invoked.
const BLOCKER='same frozen source-backed build blocker';
function callerFixture() {
 const f=fixture(),trace=join(f.parent,'repair-entries.jsonl'),preload=join(f.parent,'module-entry-observer.cjs');
 for(const rel of ['scripts/mac/lane-tick.sh','scripts/mac/build-tick.sh','scripts/objective-loop.mjs']){
  const path=join(f.root,rel);mkdirSync(dirname(path),{recursive:true});copyFileSync(join(SOURCE,rel),path);
 }
 f.env.FIXTURE_ORIGINAL_HAND='build-'+sha(BLOCKER);
 const transport=`import fs from 'node:fs';\nconst a=process.argv.slice(2),ops=a[0]==='batch'?JSON.parse(fs.readFileSync(a[1],'utf8')):null;\nif(a[0]==='check-transport')process.exit(0);\nfs.appendFileSync(process.env.FIXTURE_CLI_LOG,JSON.stringify({args:a,ops})+'\\n');\nif(a[0]==='readback'){console.error('original canonical readback is unverified');process.exit(Number(process.env.FIXTURE_ORIGINAL_READBACK_EXIT||3));}\nconst original=a[0]==='send'||a[0]==='heartbeat'||a[0]==='batch'&&ops[0]?.id===process.env.FIXTURE_ORIGINAL_HAND;\nconst receipt=a[a.indexOf('--receipt')+1];\nif(receipt&&!process.env.FIXTURE_NO_RECEIPT)fs.writeFileSync(receipt,JSON.stringify({version:1,at:'2026-10-31T01:00:00Z',repository:'fixture/route',base:process.env.FIXTURE_HEAD,head:process.env.FIXTURE_HEAD,target:'lane/mac-mail-20261031-010000Z-0123456789ab',blobs:[{path:'artifacts/agent-heartbeats/mac-lane-tick.json',oid:process.env.FIXTURE_PAYLOAD_OID}]})+'\\n',{flag:'wx',mode:0o600,flush:true});\nif(original){console.error('original publication fixture unconfirmed');process.exit(Number(process.env.FIXTURE_ORIGINAL_EXIT||0));}\nif(a[0]!=='batch'){console.error('forbidden publication operation');process.exit(99);}\nconsole.log('one distinct fixture repair submitted; canonical merge unverified');\n`;
 writeFileSync(join(f.root,'scripts/lane-deliver.mjs'),transport,{mode:0o600});
 f.git(['add','scripts']);f.git(['commit','-qm','exact caller source and publication fixture']);
 f.head=f.git(['rev-parse','HEAD']);f.transport=transport;f.env.FIXTURE_HEAD=f.head;
 f.env.FIXTURE_PAYLOAD_OID=f.git(['rev-parse',f.head+':artifacts/agent-heartbeats/mac-lane-tick.json']);
 put(preload,`const fs=require('node:fs');if((process.argv[1]||'').endsWith('/scripts/lib/lane-repair.mjs')){const a=process.argv.slice(2),prefix=a[0]==='request'?a[3]:null;const read=p=>{try{return fs.readFileSync(p,'utf8')}catch{return null}};fs.appendFileSync(process.env.FIXTURE_REPAIR_TRACE,JSON.stringify({argv:a,pid:process.pid,ppid:process.ppid,original_exit:prefix?read(prefix+'.exit'):null,original_terminal:prefix?read(prefix+'.terminal.json'):null,original_intent:prefix?read(prefix+'.attempt.json'):null,heartbeat_log:prefix?read(prefix+'.log'):null})+'\\n');}\n`);
 f.env.NODE_OPTIONS='--require='+preload;f.env.FIXTURE_REPAIR_TRACE=trace;
 f.entries=()=>jsonLines(trace).map(JSON.parse);
 f.dataRequests=()=>{const found=[];function visit(dir){for(const d of readdirSync(dir,{withFileTypes:true})){const n=d.name,file=join(dir,n);if(d.isDirectory())visit(file);else if(d.isFile()&&n.endsWith('.json')){const raw=readRegular(file).raw;let value;try{value=JSON.parse(raw.toString('utf8'))}catch(e){if(!(e instanceof SyntaxError))throw e;continue}if(value.kind==='lane-delivery-repair-request')found.push({path:file,value});}}}visit(f.store);return found;};
 f.originalPublications=()=>f.calls().filter(c=>['heartbeat','send'].includes(c.args[0])||c.args[0]==='batch'&&c.ops[0]?.id===f.env.FIXTURE_ORIGINAL_HAND);
 f.repairs=()=>f.calls().filter(c=>c.args[0]==='batch'&&c.ops[0]?.id!==f.env.FIXTURE_ORIGINAL_HAND);
 return f;
}
function callerCase(id,name,body) {control(id+' '+name,{concurrency:false},()=>{let f;try{f=callerFixture();body(f);}finally{if(f)f.clean();}});}
function sourceFunction(file,start,end) {
 const text=readFileSync(join(SOURCE,file),'utf8'),a=text.indexOf(start),b=text.indexOf(end,a);
 assert.ok(a>=0&&b>a,'source function boundaries required: '+file);return text.slice(a,b);
}
function heartbeatScript(f,body) {
 const text=readFileSync(join(SOURCE,'scripts/mac/lane-tick.sh'),'utf8'),a=text.indexOf('heartbeat() {'),b=text.indexOf('\n}\n',a)+3;
 const w=text.indexOf('tick_record() {'),we=text.indexOf('\nJS\n}\n',w)+7;
 assert.ok(a>=0&&b>a&&w>=0&&we>w);return `${text.slice(w,we)}\nEXECUTION_ROOT=${quote(f.root)}\nDRY=0\nRESULT=quiet\nQUIET_HEARTBEAT_MIN=120\nSTAMP=20261101T010000Z\nHB_LAST_RESULT=${quote(join(f.store,'.sg-last-heartbeat-result'))}\nHB_LAST_ATTEMPT=${quote(join(f.store,'.sg-last-heartbeat-attempt'))}\nESTATE_RESULT=${quote(join(f.store,'.sg-estate-result'))}\nappend_unread_state(){ :; }\nappend_raised_hands_state(){ :; }\n${text.slice(a,b)}\n${body}`;
}
function runBuild(f,body,{extra={}}={}) {
 const source=sourceFunction('scripts/mac/build-tick.sh','raise_hand() {','\nfail() {');
 const cache=join(f.parent,'build-cache');if(!existsSync(cache))mkdirSync(cache);
 const file=join(f.parent,'build-caller-'+(++serial)+'.sh');put(file,`set -u\nREPO_ROOT=${quote(f.root)}\nCACHE=${quote(cache)}\nRUN_LOG=\nSTAMP=20261101T010000Z\nDRY=0\nsay(){ printf '%s\\n' "$1"; }\n${source}\n${body}\nexit 0\n`);
 return spawnSync('/bin/bash',[file],{cwd:f.root,env:{...f.env,...extra},encoding:'utf8'});
}
function emitObjective(f,{existingState=false,rounds=1}={}) {
 const text=readFileSync(join(SOURCE,'scripts/objective-loop.mjs'),'utf8'),a=text.indexOf('export function assignFreeRequestIds('),e=text.indexOf('function emit(state, { write, deliver }) {',a),b=text.indexOf('\n// ── --check:',e);
 assert.ok(a>=0&&e>a&&b>e,'actual emit source and its id-assignment helper required');
 const escalation={id:'same-source-escalation',clears:'cloud',asks:'source-backed repair remains needed'};
 const state={decisionAddress:'same frozen decision',derivedAt:'2026-11-01T01:00:00Z',derivedAtCommit:f.head,queue:[],escalations:[escalation],criteria:[],tasks:[],verdict:'building'};
 if(existingState)put(join(f.root,'frozen-state.json'),enc(state));
 const file=join(f.parent,'objective-caller-'+(++serial)+'.mjs');
 put(file,`import {createHash,randomBytes} from 'node:crypto';import {spawnSync} from 'node:child_process';import {lstatSync,mkdirSync,readFileSync,readdirSync,renameSync,existsSync,writeFileSync,rmSync} from 'node:fs';import {dirname,join} from 'node:path';import {fileURLToPath} from 'node:url';import {deliveryRecordDirectory,retryHead,setAsideRefusedAttempt} from ${JSON.stringify('file://'+join(f.root,'scripts/lib/lane-attempt-store.mjs'))};\nconst ROOT=${JSON.stringify(f.root)},SOURCE_ROOT=${JSON.stringify(f.root)},STATE_REL='frozen-state.json',STAMP_REL='node_modules/frozen-objective-stamp.json';\nconst queueWork=()=>{throw Error('escalation fixture unexpectedly queried a request')};const queuedWhere=queueWork,requestIdTaken=queueWork,nextFreeRequestId=queueWork,decisionAddress=queueWork;\n${text.slice(a,b)}\nconst state=${JSON.stringify(state)};for(let n=0;n<${rounds};n++){const r=emit(state,{write:true,deliver:true});console.log(r.lines.join('\\n'));}\n`);
 return spawnSync(process.execPath,[file],{cwd:f.root,env:f.env,encoding:'utf8'});
}
function exactRequest(f,o,{atLeast=1}={}) {
 const rows=f.entries().filter(e=>e.argv[0]==='request');assert.ok(rows.length>=atLeast,'real producer must invoke repair DATA request');
 for(const e of rows){assert.deepEqual(e.argv.slice(0,4),['request',f.root,o.producer,o.prefix]);
  if(o.producer==='objective'){const terminal=JSON.parse(e.original_terminal);assert.ok(Number.isInteger(terminal.status),'actual objective parent terminal must precede request');}
  else assert.ok(/^[0-9]+\n$/.test(e.original_exit??''),'actual independent parent exit must precede request');
 }
 const records=f.dataRequests();assert.equal(records.length,1,'one immutable request identity for the consumed original');
 assert.equal(records[0].value.producer,o.producer);assert.equal(records[0].value.original_attempt.prefix,o.prefix);assert.equal(records[0].value.readback_only,true);return rows;
}
function oneDifferentRepair(f,o) {
 const rows=f.repairs();assert.equal(rows.length,1,'only one distinct Cloud repair notification');const op=rows[0].ops[0];assert.equal(op.who,'cloud lane');
 assert.notEqual(op.id,f.env.FIXTURE_ORIGINAL_HAND);assert.match(JSON.stringify(op),/uncertain|unknown|unverified/i);
 assert.ok(!JSON.stringify(op).includes(o.prefix));assert.equal(f.originalPublications().length,0,'old heartbeat/batch/send must never be replayed');
 preserved(o.prefix,o.initial);return rows;
}

callerCase('CW01','heartbeat HOLD records and notifies its valid original prefix under actual FD8',f=>{
 const o=original(f,'heartbeat',{exit:3});utimesSync(join(f.store,'.sg-last-heartbeat-attempt'),new Date(0),new Date(0));
 acceptOwned(owned(f,heartbeatScript(f,'heartbeat || :')));exactRequest(f,o);oneDifferentRepair(f,o);
 const notices=f.entries().filter(e=>e.argv[0]==='notify');assert.equal(notices.length,1,'held heartbeat requests one actual owned notification');
 assert.equal(notices[0].ppid,Number(notices[0].argv[4]),'notify PID is the actual calling Bash parent');
});
callerCase('CW02','repeated heartbeat HOLD does not repeat the original send or a consumed repair notice',f=>{
 const o=original(f,'heartbeat',{exit:3});utimesSync(join(f.store,'.sg-last-heartbeat-attempt'),new Date(0),new Date(0));
 acceptOwned(owned(f,heartbeatScript(f,'heartbeat || :\nRESULT="different observation wording"\nheartbeat || :\nRESULT=quiet\nheartbeat || :')));
 exactRequest(f,o);oneDifferentRepair(f,o);assert.ok(f.calls().some(c=>c.args[0]==='readback'),'old original uses readback only');
});
for(const [id,status] of [['CW03',1],['CW04',2]])callerCase(id,'prior build exit'+status+' published nothing: kept in place, sent again once under its successor prefix',f=>{
 f.env.FIXTURE_LS_REMOTE='absent'; // readback: the original target ref is absent, so nothing was published
 const cause=sha(BLOCKER),o=original(f,'build',{exit:status,legacy:true});
 // Existing source derives this exact blocker identity before the failing branch.
 const desired=join(f.store,'hand-'+cause);for(const suffix of Object.keys(o.initial).filter(n=>n.startsWith(o.prefix.split('/').at(-1)+'.')).map(n=>n.slice(o.prefix.split('/').at(-1).length)))renameSync(o.prefix+suffix,desired+suffix);
 const prior=JSON.parse(readFileSync(desired+'.attempt.json','utf8'));prior.receipt=desired+'.submission.json';writeFileSync(desired+'.attempt.json',enc(prior));
 o.prefix=desired;o.initial=rawFiles(desired);
 acceptOwned(runBuild(f,`raise_hand ${quote(BLOCKER)}\nraise_hand ${quote(BLOCKER)}\nraise_hand ${quote(BLOCKER)}`));
 assert.equal(f.calls().filter(c=>c.args[0]==='batch').length,1,'the refused hand is retried exactly once, then the new attempt is held');assert.equal(f.entries().filter(e=>['notify','drain'].includes(e.argv[0])).length,0,'build DATA producer cannot invent FD8 ownership');
 const next=retried(f,o);assert.equal(readFileSync(next+'.exit','utf8'),'0\n');assert.equal(JSON.parse(readFileSync(next+'.attempt.json','utf8')).retryOf.attempt,'hand-'+cause);
});
callerCase('CW05','prior refused objective (exit2) is kept in place and sent again once under its successor prefix despite appearing submitted',f=>{
 f.env.FIXTURE_LS_REMOTE='absent';
 const o=original(f,'objective',{exit:2,legacy:true}),desired=join(f.store,'objective-'+sha('same-source-escalation')),base=o.prefix.split('/').at(-1);
 for(const name of Object.keys(o.initial).filter(n=>n.startsWith(base+'.')))renameSync(o.prefix+name.slice(base.length),desired+name.slice(base.length));
 const intent=JSON.parse(readFileSync(desired+'.attempt.json','utf8'));intent.receipt=desired+'.submission.json';writeFileSync(desired+'.attempt.json',enc(intent));o.prefix=desired;o.initial=rawFiles(desired);
 acceptOwned(emitObjective(f,{existingState:true,rounds:3}));
 assert.equal(f.originalPublications().length,1,'a refused escalation is retried exactly once');assert.equal(f.entries().filter(e=>['notify','drain'].includes(e.argv[0])).length,0);
 const next=retried(f,o),retryIntent=JSON.parse(readFileSync(next+'.attempt.json','utf8'));
 assert.equal(retryIntent.escalation,'same-source-escalation');assert.equal(retryIntent.retryOf.exit,2);assert.equal(retryIntent.receipt,next+'.submission.json');
});
callerCase('CW06','a fresh build batch refused with exit1 before its receipt records its terminal, queues no DATA, and is retried by the next raise',f=>{
 const prefix=join(f.store,'hand-'+sha(BLOCKER));
 acceptOwned(runBuild(f,`raise_hand ${quote(BLOCKER)}\nraise_hand ${quote(BLOCKER)}`,{extra:{FIXTURE_ORIGINAL_EXIT:'1',FIXTURE_NO_RECEIPT:'1'}}));
 assert.equal(f.originalPublications().length,2,'a refused hand is retried, never consumed');assert.equal(f.repairs().length,0);
 assert.equal(f.entries().filter(e=>e.argv[0]==='request').length,0,'a refused hand needs no repair DATA');
 assert.equal(readFileSync(prefix+'.exit','utf8'),'1\n','the original stays in place');const next=join(f.store,successorOf('hand-'+sha(BLOCKER)));
 assert.equal(readFileSync(next+'.exit','utf8'),'1\n');
 const retry=JSON.parse(readFileSync(next+'.attempt.json','utf8')).retryOf;assert.equal(retry.attempt,'hand-'+sha(BLOCKER));assert.equal(retry.exit,1);assert.equal(retry.n,1);assert.equal(retry.successor,successorOf('hand-'+sha(BLOCKER)));assert.ok(retry.stamp,'the retry chain names its original attempt, exit and stamp');
});
for(const [id,mode] of [['CW15','present'],['CW16','fail']])callerCase(id,'prior build exit1 whose receipt readback is '+mode+' is held, never resent',f=>{
 f.env.FIXTURE_LS_REMOTE=mode;
 const cause=sha(BLOCKER),o=original(f,'build',{exit:1,legacy:true});
 const desired=join(f.store,'hand-'+cause);for(const suffix of Object.keys(o.initial).filter(n=>n.startsWith(o.prefix.split('/').at(-1)+'.')).map(n=>n.slice(o.prefix.split('/').at(-1).length)))renameSync(o.prefix+suffix,desired+suffix);
 const prior=JSON.parse(readFileSync(desired+'.attempt.json','utf8'));prior.receipt=desired+'.submission.json';writeFileSync(desired+'.attempt.json',enc(prior));
 o.prefix=desired;o.initial=rawFiles(desired);
 acceptOwned(runBuild(f,`raise_hand ${quote(BLOCKER)}\nraise_hand ${quote(BLOCKER)}`));
 assert.equal(f.calls().filter(c=>c.args[0]==='batch').length,0,'no resend without proof of non-publication');preserved(o.prefix,o.initial);
 assert.equal(existsSync(join(f.store,'refused','hand-'+cause+'.retried')),false);assert.ok(f.entries().some(e=>e.argv[0]==='request'&&e.argv[3]===desired),'held: its repair DATA is queued');
});
for(const [id,mode] of [['CW17','present'],['CW18','fail']])callerCase(id,'prior refused objective whose receipt readback is '+mode+' is held, never resent',f=>{
 f.env.FIXTURE_LS_REMOTE=mode;
 const o=original(f,'objective',{exit:2,legacy:true}),desired=join(f.store,'objective-'+sha('same-source-escalation')),base=o.prefix.split('/').at(-1);
 for(const name of Object.keys(o.initial).filter(n=>n.startsWith(base+'.')))renameSync(o.prefix+name.slice(base.length),desired+name.slice(base.length));
 const intent=JSON.parse(readFileSync(desired+'.attempt.json','utf8'));intent.receipt=desired+'.submission.json';writeFileSync(desired+'.attempt.json',enc(intent));o.prefix=desired;o.initial=rawFiles(desired);
 acceptOwned(emitObjective(f,{existingState:true,rounds:2}));
 assert.equal(f.originalPublications().length,0,'no resend without proof of non-publication');preserved(o.prefix,o.initial);
 assert.equal(existsSync(join(f.store,'refused','objective-'+sha('same-source-escalation')+'.retried')),false);
});
callerCase('CW19','a retry interrupted after its marker but before its attempt starts on the next tick, with no repair',f=>{
 const o=original(f,'objective',{exit:2,legacy:true}),desired=join(f.store,'objective-'+sha('same-source-escalation')),base=o.prefix.split('/').at(-1);
 for(const name of Object.keys(o.initial).filter(n=>n.startsWith(base+'.')))renameSync(o.prefix+name.slice(base.length),desired+name.slice(base.length));
 const intent=JSON.parse(readFileSync(desired+'.attempt.json','utf8'));intent.receipt=desired+'.submission.json';writeFileSync(desired+'.attempt.json',enc(intent));o.prefix=desired;o.initial=rawFiles(desired);
 const name=desired.split('/').at(-1),next=successorOf(name);
 put(join(f.store,'refused',name+'.retried'),JSON.stringify({root:name,n:1,successor:next,exit:2})+'\n'); // marker only: the tick died here
 acceptOwned(emitObjective(f,{existingState:true,rounds:1}));
 assert.equal(f.originalPublications().length,1,'the unstarted retry starts');assert.equal(f.entries().filter(e=>e.argv[0]==='request').length,0,'and queues no repair');
 assert.equal(JSON.parse(readFileSync(join(f.store,next+'.attempt.json'),'utf8')).retryOf.resumed,true);preserved(o.prefix,o.initial);
});
callerCase('CW13','after three retries the fourth refusal holds, queues repair DATA and is capped visibly',f=>{
 const raise=`raise_hand ${quote(BLOCKER)}\n`;
 acceptOwned(runBuild(f,raise.repeat(5),{extra:{FIXTURE_ORIGINAL_EXIT:'1',FIXTURE_LS_REMOTE:'absent'}}));
 assert.equal(f.originalPublications().length,4,'the original plus exactly three retries');
 const root='hand-'+sha(BLOCKER);assert.equal(readFileSync(join(f.store,'refused',root+'.capped'),'utf8'),'4\n');
 const head=[root];for(let i=0;i<3;i++)head.push(successorOf(head.at(-1)));
 assert.ok(f.entries().some(e=>e.argv[0]==='request'&&e.argv[2]==='build'&&e.argv[3]===join(f.store,head.at(-1))),'the capped head queues its repair DATA');
});
callerCase('CW14','a retried attempt that already had repair DATA keeps that request valid; the retry gets its own',f=>{
 const cause=sha(BLOCKER),o=original(f,'build',{exit:1,legacy:true});
 const desired=join(f.store,'hand-'+cause);for(const suffix of Object.keys(o.initial).filter(n=>n.startsWith(o.prefix.split('/').at(-1)+'.')).map(n=>n.slice(o.prefix.split('/').at(-1).length)))renameSync(o.prefix+suffix,desired+suffix);
 const prior=JSON.parse(readFileSync(desired+'.attempt.json','utf8'));prior.receipt=desired+'.submission.json';writeFileSync(desired+'.attempt.json',enc(prior));
 o.prefix=desired;o.initial=rawFiles(desired);const first=request(f,o); // the old policy queued DATA for every nonzero exit
 acceptOwned(runBuild(f,`raise_hand ${quote(BLOCKER)}`,{extra:{FIXTURE_ORIGINAL_EXIT:'3',FIXTURE_LS_REMOTE:'absent'}}));
 const next=retried(f,o);assert.equal(readFileSync(next+'.exit','utf8'),'3\n');
 const again=f.cli(['request',f.root,'build',o.prefix]);assert.equal(again.status,0,'the original request binding is unchanged: '+again.stderr);assert.equal(again.stdout.trim(),first.path);
 assert.ok(f.entries().some(e=>e.argv[0]==='request'&&e.argv[3]===next),'the exit-3 retry queues its own request');
 const own=f.cli(['request',f.root,'build',next]);assert.equal(own.status,0,'and that request is valid: '+own.stderr);
 const text=readFileSync(join(SOURCE,'scripts/mac/lane-tick.sh'),'utf8'),a=text.indexOf('# Resolve once before use_tick_worktree'),b=text.indexOf('# An UNCHANGED tick',a);
 const script=join(f.parent,'drain-caller.sh');put(script,`set -u\nDRY=0\nREPO_ROOT=${quote(f.root)}\nEXECUTION_ROOT=${quote(f.root)}\nTICK_RUNTIME_KIND=mutable\nsay(){ printf '%s\\n' "$1"; }\n${text.slice(a,b)}\nexit 0\n`);
 for(let i=0;i<2;i++)acceptOwned(spawnSync('/bin/bash',[script],{cwd:f.root,env:f.env,encoding:'utf8'}));
 const ids=new Set(f.repairs().map(c=>c.ops[0].id));
 assert.ok(ids.has('repair-build-'+sha('hand-'+cause)),'draining the original request still sends its notice');assert.ok(ids.has('repair-build-'+sha(next.split('/').at(-1))),'the retry request drains too');
});
callerCase('CW20','a build hand exit1 with its receipt (a push was reached) queues exactly one repair request and is not resent',f=>{
 const prefix=join(f.store,'hand-'+sha(BLOCKER));
 // One raise: the delivery itself must hand the receipt-backed failure to repair DATA.
 acceptOwned(runBuild(f,`raise_hand ${quote(BLOCKER)}`,{extra:{FIXTURE_ORIGINAL_EXIT:'1',FIXTURE_LS_REMOTE:'present'}}));
 assert.equal(f.originalPublications().length,1,'not resent: its ref is on origin');assert.ok(existsSync(prefix+'.submission.json'));
 assert.equal(f.dataRequests().length,1,'exactly one repair request');assert.ok(f.entries().some(e=>e.argv[0]==='request'&&e.argv[3]===prefix));
});
callerCase('CW21','an objective send exit1 with its receipt queues its repair request',f=>{
 const prefix=join(f.store,'objective-'+sha('same-source-escalation'));f.env.FIXTURE_ORIGINAL_EXIT='1';acceptOwned(emitObjective(f,{rounds:1}));
 exactRequest(f,{producer:'objective',prefix});assert.equal(f.originalPublications().length,1);
});
callerCase('CW07','a fresh objective send failure records its actual terminal before the same-ID repair request',f=>{
 const prefix=join(f.store,'objective-'+sha('same-source-escalation'));f.env.FIXTURE_ORIGINAL_EXIT='3';acceptOwned(emitObjective(f,{rounds:2}));
 exactRequest(f,{producer:'objective',prefix});assert.equal(f.originalPublications().length,1,'fresh original send is attempted once');assert.equal(f.repairs().length,0);
 for(const e of f.entries().filter(e=>e.argv[0]==='request'))assert.equal(JSON.parse(e.original_terminal).status,3,'actual objective parent terminal precedes request');
 assert.equal(JSON.parse(readFileSync(prefix+'.attempt.json','utf8')).escalation,'same-source-escalation');
});
callerCase('CW08','a new unattended normal build hand targets Cloud source inspection without human merge/retry instructions',f=>{
 acceptOwned(runBuild(f,`raise_hand ${quote(BLOCKER)}`));const rows=f.originalPublications();assert.equal(rows.length,1);assert.equal(rows[0].args[0],'batch');
 const op=rows[0].ops[0];assert.equal(op.who,'cloud lane');assert.match(op.need,/source|inspect/i);assert.match(op.need,/protected|review|checks|CI/);
 assert.doesNotMatch(op.need,/person on the Mac|owner.*merge|Dan.*merge|delete.{0,40}claim|claim.{0,40}delet|row should be retried|retry (?:the )?(?:row|task|claim)/i);
 assert.equal(f.repairs().length,0,'a submitted fresh normal hand does not manufacture a repair notice');
});
callerCase('CW09','actual lane tick startup drains one queued request exactly once under its real FD8 owner',f=>{
 const o=original(f,'build',{exit:2,legacy:true});request(f,o);
 const text=readFileSync(join(SOURCE,'scripts/mac/lane-tick.sh'),'utf8'),a=text.indexOf('# Resolve once before use_tick_worktree'),b=text.indexOf('# An UNCHANGED tick',a);assert.ok(a>=0&&b>a);
 const script=join(f.parent,'startup-caller.sh');put(script,`set -u\nDRY=0\nREPO_ROOT=${quote(f.root)}\nEXECUTION_ROOT=${quote(f.root)}\nTICK_RUNTIME_KIND=mutable\nsay(){ printf '%s\\n' "$1"; }\n${text.slice(a,b)}\nexit 0\n`);
 const first=spawnSync('/bin/bash',[script],{cwd:f.root,env:f.env,encoding:'utf8'});acceptOwned(first);
 const drains=f.entries().filter(e=>e.argv[0]==='drain');assert.equal(drains.length,1,'actual startup invokes one drain');assert.equal(drains[0].ppid,Number(drains[0].argv[3]));oneDifferentRepair(f,o);
 const second=spawnSync('/bin/bash',[script],{cwd:f.root,env:f.env,encoding:'utf8'});acceptOwned(second);assert.equal(f.entries().filter(e=>e.argv[0]==='drain').length,2);oneDifferentRepair(f,o);
});
callerCase('CW10','generic successful readback without exact resolved blob never renews an original build episode',f=>{
 const o=original(f,'build',{exit:0,legacy:true}),desired=join(f.store,'hand-'+sha(BLOCKER)),base=o.prefix.split('/').at(-1);
 for(const name of Object.keys(o.initial).filter(n=>n.startsWith(base+'.')))renameSync(o.prefix+name.slice(base.length),desired+name.slice(base.length));
 const intent=JSON.parse(readFileSync(desired+'.attempt.json','utf8'));intent.receipt=desired+'.submission.json';writeFileSync(desired+'.attempt.json',enc(intent));o.prefix=desired;o.initial=rawFiles(desired);
 acceptOwned(runBuild(f,`raise_hand ${quote(BLOCKER)}\nraise_hand ${quote(BLOCKER)}`,{extra:{FIXTURE_ORIGINAL_READBACK_EXIT:'0'}}));
 assert.equal(f.originalPublications().length,0,'exit0 without exact current cleared-hand identity cannot issue another original hand');assert.equal(f.repairs().length,0);preserved(o.prefix,o.initial);
});

// New independently discovered gap: legacy exit1/2 alone is not a
// producing-source-bound proof that publication did not occur. Ten minutes, a
// changed result or a new tick owner cannot clear that original uncertainty.
for(const [id,status] of [['CW11',1],['CW12',2]])callerCase(id,'heartbeat exit'+status+' with no receipt (refused before its push) is sent again once, the original kept in place',f=>{
 const o=original(f,'heartbeat',{exit:status,legacy:true,receipt:false});
 utimesSync(join(f.store,'.sg-last-heartbeat-attempt'),new Date(0),new Date(0));
 const r=owned(f,heartbeatScript(f,'heartbeat || :\nRESULT="different outcome"\nheartbeat || :'));acceptOwned(r);
 assert.equal(f.originalPublications().length,1,'no receipt means no push: exactly one resend');
 assert.equal(existsSync(o.prefix+'.submission.json'),false,'missing old receipt is never synthesized or adopted');
 const marker=JSON.parse(readFileSync(join(f.store,'refused',o.prefix.split('/').at(-1)+'.retried'),'utf8'));
 const now=readFileSync(join(f.store,'.sg-last-heartbeat-attempt'),'utf8');assert.equal('.sg-heartbeat-'+now,marker.successor,'the pointer moves to the resend');
 const log=readFileSync(join(f.store,marker.successor+'.log'),'utf8');assert.equal(JSON.parse(log.split('\n')[0]).retryOf.attempt,o.prefix.split('/').at(-1));
 const base=o.prefix.split('/').at(-1);preserved(o.prefix,Object.fromEntries(Object.entries(o.initial).filter(([n])=>n.startsWith(base+'.'))));
});

// The sim/objective host admission waits a BOUNDED time, like publication's. Execute the real
// admission region of the shipped tick with the REAL mainline lock helper and a real flock held by
// a separate process. Only git (which hands the tick the helper bytes) and say/heartbeat are fixtures.
// The test copy may rewrite only the one bound literal; nothing in production reads an override.
const SIM_BUSY_TEXT='deferred: another SignalGrid verification chain holds the host lock; sim requests and objective evaluation not run';
function simAdmission({holdSec=0,bound=null,dropBounded=false}={}) {
 const root=realpathSync(mkdtempSync(join(tmpdir(),'sg-sim-admission-')));
 try {
  const text=readFileSync(join(SOURCE,'scripts/mac/lane-tick.sh'),'utf8');
  const start=text.indexOf('# Keep the tick alive and honest');
  const end=text.indexOf('# A busy sim/objective lane skips only work',start);
  assert.ok(start>=0&&end>start,'real sim/objective admission region required');
  let region=text.slice(start,end);
  const literal=/^( *)SIM_ADMISSION_WAIT_SEC=240$/m;
  assert.equal([...region.matchAll(new RegExp(literal.source,'gm'))].length,1,'the sim admission bound must be one named constant, default 240');
  if(bound!==null)region=region.replace(literal,(_,indent)=>indent+'SIM_ADMISSION_WAIT_SEC='+bound);
  let helperText=readFileSync(join(SOURCE,'scripts/mac/host-verification-lock.sh'),'utf8');
  if(dropBounded){
   assert.ok(helperText.includes('sg_host_verify_acquire_bounded() {'));
   helperText=helperText.replace('sg_host_verify_acquire_bounded() {','unused_fixture_bounded() {');
  }
  const helper=join(root,'helper');put(helper,helperText);
  const lock=join(root,'Library/Caches/signalgrid/host-verification.lock');
  const ready=join(root,'holder-ready');
  const script=`set -u
DRY=0
HOME=${quote(root)}
EXECUTION_ROOT=${quote(root)}
RESULT=quiet
say() { :; }
heartbeat() { printf 'heartbeat\\n'; }
git() { [ "$1" = -C ] && [ "$2" = "$EXECUTION_ROOT" ] || return 99; case "$3" in rev-parse) printf 'fixture\\n';; show) cat ${quote(helper)};; *) return 99;; esac; }
mkdir -p ${quote(dirname(lock))}
if [ ${holdSec} -gt 0 ]; then
 perl -MFcntl=:flock -e 'open(my $f,">>",$ARGV[0]) or exit 2; flock($f,LOCK_EX) or exit 3; open(my $r,">",$ARGV[1]) or exit 4; close $r; sleep $ARGV[2];' ${quote(lock)} ${quote(ready)} ${holdSec} &
 _holder=$!
 while [ ! -f ${quote(ready)} ]; do sleep 0.05; done
fi
${region}
printf '__DEFERRED__%s\\n__HELD__%s\\n__RESULT__%s\\n' "$SIM_HOST_DEFERRED" "\${SG_VERIFY_LOCK_HELD:-0}" "$RESULT"
if [ "\${SG_VERIFY_LOCK_HELD:-0}" = "1" ]; then sg_host_verify_release; fi
if [ ${holdSec} -gt 0 ]; then kill "$_holder" 2>/dev/null; wait "$_holder" 2>/dev/null; fi
:
`;
  const t0=Date.now();
  const r=spawnSync('/bin/bash',['-c',script],{cwd:root,env:parentEnv,encoding:'utf8',timeout:120000});
  const elapsedMs=Date.now()-t0;
  assert.equal(r.signal,null,r.stderr);assert.equal(r.status,0,r.stderr+r.stdout);
  const field=n=>(r.stdout.match(new RegExp('^__'+n+'__(.*)$','m'))||[])[1];
  return {deferred:field('DEFERRED'),held:field('HELD'),result:field('RESULT'),heartbeats:(r.stdout.match(/^heartbeat$/gm)||[]).length,elapsedMs};
 } finally { rmSync(root,{recursive:true,force:false}); }
}
control('sim admission: a host busy for less than the bound admits the tick and runs sim/objective',()=>{
 const r=simAdmission({holdSec:2});
 assert.equal(r.deferred,'0','a brief overlap with another chain must not cost the whole tick: '+r.result);
 assert.equal(r.held,'1','admission holds the host lock for the sim/objective work');
 assert.equal(r.result,'quiet');
 assert.ok(r.elapsedMs>=1500,'the tick waited for the other holder instead of racing it: '+r.elapsedMs+'ms');
});
control('sim admission: a host busy for the whole bound keeps the exact deferral text',()=>{
 const r=simAdmission({holdSec:8,bound:2});
 assert.equal(r.deferred,'1');assert.equal(r.held,'0','a deferred tick holds nothing');
 assert.equal(r.result,SIM_BUSY_TEXT);
 assert.equal(r.heartbeats,0,'the busy arm keeps today\'s behaviour: no early heartbeat or exit');
 assert.ok(r.elapsedMs>=2000&&r.elapsedMs<7000,'waited the bound, then gave up: '+r.elapsedMs+'ms');
});
control('sim admission: a sourced helper without the bounded function defers, never falls back',()=>{
 const r=simAdmission({dropBounded:true});   // the lock is FREE: any fallback admission would succeed
 assert.equal(r.deferred,'1','an older helper must not turn into a single-attempt or unbounded admission');
 assert.equal(r.held,'0');
 assert.match(r.result,/^deferred: .*; sim requests and objective evaluation not run$/);
});
for(const bad of ['0','-1','abc','""','241','999','1e3','" 5"','0240']) control(`sim admission: an invalid bound ${bad} is refused, not waited on or skipped`,()=>{
 const r=simAdmission({bound:bad});         // the lock is FREE: any attempt would admit
 assert.equal(r.deferred,'1','invalid bound must defer: '+r.result);
 assert.equal(r.held,'0','no admission attempt is made on an invalid bound');
 assert.equal(r.result,'deferred: invalid sim admission bound; sim requests and objective evaluation not run');
 assert.ok(r.elapsedMs<5000,'refusal is immediate, not a wait');
});

// Execute the real scheduling shell after the sim/objective host refuses. Only
// the publication transport and lock helper are fixtures; no live GitHub, model,
// private publication state or host reservation is accessed by these cases.
function publicationAfterBusyHost(kind, admitted) {
 const root=realpathSync(mkdtempSync(join(tmpdir(),'sg-publication-schedule-')));
 try {
  const text=readFileSync(join(SOURCE,'scripts/mac/lane-tick.sh'),'utf8');
  const start=text.indexOf('# Keep the tick alive and honest');
  const end=text.indexOf('# ── e. heartbeat, always',start);
  assert.ok(start>=0&&end>start,'real host-to-publication scheduling region required');
  let region=text.slice(start,end);
  const transport=/  \/usr\/bin\/python3 -I -[^\n]*<<'PY_BRAIN_PUBLICATION'\n[\s\S]*?\nPY_BRAIN_PUBLICATION\n/g;
  assert.equal([...region.matchAll(transport)].length,1,'exactly one publication transport required');
  region=region.replace(transport,'  fixture_publication_step "$@"\n');
  const log=join(root,'calls');
  const activationSha=sha('fixture publication activation');
  const helper=join(root,'helper');
  put(helper,`sg_host_verify_acquire() { SG_VERIFY_LOCK_REASON='fixture busy'; return 75; }
# The FIRST bounded call is the sim/objective admission: busy, the premise of every case below.
sg_host_verify_acquire_bounded() { printf 'bounded %s\\n' "$2" >> "$CALLS"; if [ ! -f "$CALLS.sim" ]; then : > "$CALLS.sim"; SG_VERIFY_LOCK_REASON='fixture busy'; return 75; fi; ${admitted?'SG_VERIFY_LOCK_HELD=1; return 0':'return 75'}; }
sg_host_verify_release() { printf 'release\\n' >> "$CALLS"; SG_VERIFY_LOCK_HELD=0; }
`);
  put(join(root,'scripts/mac/brain-proposal-pr.mjs'),'// fixture existence only\n');
  const script=`set -u
DRY=0
SG_VERIFY_LOCK_HELD=0
HOME=${quote(root)}
REPO_ROOT=${quote(root)}
EXECUTION_ROOT=${quote(root)}
RECORD_DIR=${quote(root)}
CALLS=${quote(log)}
export CALLS
say() { :; }
heartbeat() { printf 'heartbeat\\n' >> "$CALLS"; }
gh() { return 99; }
git() { [ "$#" -gt 0 ] || return 99; if [ "$1" = -C ]; then [ "$#" -ge 3 ] && [ "$2" = "$EXECUTION_ROOT" ] || return 99; shift 2; fi; case "$1" in rev-parse) printf 'fixture\\n';; show) cat ${quote(helper)};; *) return 99;; esac; }
fixture_publication_step() {
 printf '%s\\n' "$1" >> "$CALLS"
 case "$1" in
 inspect) printf '${kind==='disabled'?'UNAVAILABLE':'ACTIVE'}\\n${['publish','both','consumed'].includes(kind)?'fixture-job\\n':''}';;
 prepare-inspect) printf '${kind==='disabled'?'UNAVAILABLE':'ACTIVE'}\\n${['prepare','both'].includes(kind)?'fixture-job\\n':''}';;
 preflight|prepare-preflight) printf '${kind==='consumed'?'CONSUMED':'ABSENT '+activationSha}\\n';;
 claim|prepare-claim) [ "$#" -eq 3 ] && [ "$3" = ${quote(activationSha)} ] || return 98; printf 'CLAIMED\\n';;
 finish) printf 'VERIFIED https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/1\\n';;
 prepare-finish) printf 'PREPARED_PRIVATE_REQUEST\\n';;
 run|prepare-run) :;;
 *) return 99;;
 esac
}
${region}
heartbeat
`;
  const r=spawnSync('/bin/bash',['-c',script],{cwd:root,env:parentEnv,encoding:'utf8',timeout:5000});
  assert.equal(r.status,0,r.stderr);assert.equal(r.signal,null);
  return jsonLines(log);
 } finally { rmSync(root,{recursive:true,force:false}); }
}
control('busy sim host still gives a cleared publication its own bounded admission',()=>{
 assert.deepEqual(publicationAfterBusyHost('publish',true),
  ['bounded 240','inspect','preflight','bounded 90','claim','run','release','finish','prepare-inspect','heartbeat']);
});
control('busy sim host still gives privacy preparation its own bounded admission',()=>{
 assert.deepEqual(publicationAfterBusyHost('prepare',true),
  ['bounded 240','inspect','prepare-inspect','prepare-preflight','bounded 90','prepare-claim','prepare-run','release','prepare-finish','heartbeat']);
});
control('busy publication admission creates no claim or worker call and still heartbeats',()=>{
 assert.deepEqual(publicationAfterBusyHost('publish',false),
  ['bounded 240','inspect','preflight','bounded 90','prepare-inspect','heartbeat']);
});
control('busy sim host preserves the shared one-job publication and preparation limit',()=>{
 assert.deepEqual(publicationAfterBusyHost('both',true),
  ['bounded 240','inspect','preflight','bounded 90','claim','run','release','finish','prepare-inspect','heartbeat']);
});
control('busy sim host never replays an already consumed publication',()=>{
 assert.deepEqual(publicationAfterBusyHost('consumed',true),
  ['bounded 240','inspect','preflight','prepare-inspect','heartbeat']);
});
control('busy sim host cannot turn unavailable activation into publication authority',()=>{
 assert.deepEqual(publicationAfterBusyHost('disabled',true),
  ['bounded 240','inspect','prepare-inspect','heartbeat']);
});

// Drive the shipped main() collector with OWN operation results, then feed its
// actual stdout/exit to the shipped normal tick c/d shell. No real operation,
// host probe, result publication or remote command runs in these fixtures.
function normalSimProducer(rows) {
 const text=readFileSync(join(SOURCE,'scripts/mac/run-requests.mjs'),'utf8');
 const start=text.indexOf('// Request-level observations');
 const end=text.indexOf('// `process.exitCode`',start);
 assert.ok(start>=0&&end>start,'actual outcome collector and main required');
 const lines=[];
 const result=runInNewContext(`${text.slice(start,end).replace('export function outcomeSummary','function outcomeSummary')}\nmain();`,{
  listJson:()=>rows.map((_,i)=>`q${i}.json`),REQ_DIR:'req',RES_DIR:'res',plan:false,rerun:false,onlyId:null,
  settledIdsIn:()=>new Set(),awaitingOnBranches:()=>new Map(),
  readJson:p=>{const i=Number(p.match(/q(\d+)/)[1]);if(rows[i].malformed)throw Error('OWN invalid JSON');return {runs:['simulator'],reason:'OWN request',index:i};},
  join,process:{platform:'darwin'},spawnSync:()=>{throw Error('unexpected real subprocess');},
  executeRequest:({req})=>rows[req.index],readHostVerdict:()=>{throw Error('unexpected host probe');},
  runOperation:()=>{throw Error('unexpected operation');},provenance:()=>{},mkdirSync:()=>{},writeFileSync:()=>{},
  EXECUTED_STATUSES:['passed','failed'],collectCooldownResults:()=>[],hostStarvedCooldown:()=>null,refreshCooldown:()=>null,console:{log:s=>lines.push(String(s)),error:s=>lines.push(String(s))},
 });
 return {output:lines.join('\n')+'\n',status:result};
}
function normalSimTick({output,status,dirty=false,pushFails=false,pending=2}) {
 const root=realpathSync(mkdtempSync(join(tmpdir(),'sg-sim-outcome-caller-')));
 try {
  const text=readFileSync(join(SOURCE,'scripts/mac/lane-tick.sh'),'utf8');
  const start=text.indexOf('# ── c. run what the cloud asked for');
  const end=text.indexOf('# Unread mail reaches RESULT',start);
  assert.ok(start>=0&&end>start,'actual normal runner and all delivery result branches required');
  const outcomeFile=join(root,'runner.stdout'),calls=join(root,'calls');
  put(outcomeFile,output);
  const script=`set -u
DRY=0
RESULT=quiet
EXECUTION_ROOT=${quote(root)}
TICK_WT=${quote(root)}
STAMP=fixture
IN_TICK_WT=1
OUTCOME_FILE=${quote(outcomeFile)}
CALLS=${quote(calls)}
say() { printf '%s\\n' "$*"; }
heartbeat() { :; }
node() {
 case "$1" in
 scripts/mac/run-requests.mjs) ${Array.from({length:pending},(_,i)=>`printf '  PENDING q${i}\\n'`).join('; ')||':'}; printf '%s\\n' '--plan: ${pending} request(s) PENDING';;
 "$EXECUTION_ROOT/scripts/objective-loop.mjs") printf 'objective-loop: fixture\\n';;
 -e) ${quote(process.execPath)} "$@";;
 *) return 99;;
 esac
}
pnpm() { printf 'runner\\n' >> "$CALLS"; cat "$OUTCOME_FILE"; return ${status}; }
git() {
 printf '%s\\n' "$*" >> "$CALLS"
 case "$1" in
 status) ${dirty?"printf ' M docs/agent/objective-state.json\\n'":':'};;
 push) return ${pushFails?1:0};;
 ls-files) return 1;;
 checkout|add|commit|reset|clean) :;;
 *) return 99;;
 esac
}
gh() { return 99; }
${text.slice(start,end)}
printf '__RESULT__%s\\n' "$RESULT"
`;
  const r=spawnSync('/bin/bash',['-c',script],{cwd:root,env:parentEnv,encoding:'utf8',timeout:5000});
  assert.equal(r.status,0,r.stderr);assert.equal(r.signal,null);
  const recorded=jsonLines(calls);
  assert.equal(recorded.filter(x=>x==='runner').length,pending?1:0,'one normal invocation, no retry');
  return {stdout:r.stdout,result:r.stdout.split('\n').find(l=>l.startsWith('__RESULT__')).slice(10)};
 } finally { rmSync(root,{recursive:true,force:false}); }
}
const simDeferred={deferred:{verdict:'pressure',summary:'OWN pressure'},runs:[],anyFailed:false,wrote:false};
const simPassed={deferred:null,runs:[{status:'passed'}],anyFailed:false,wrote:true};
const simFailed={deferred:null,runs:[{status:'failed'}],anyFailed:true,wrote:true};
const simRefused={deferred:null,runs:[{status:'refused_platform'}],anyFailed:false,wrote:true};
for(const [name,dirty,pushFails] of [['no files',false,false],['objective-only push',true,false],['failed push',true,true]]) {
 control(`normal tick keeps all-deferred work deferred with ${name}`,()=>{
  const r=normalSimTick({...normalSimProducer([simDeferred,simDeferred]),dirty,pushFails});
  assert.match(r.result,/executed operations in 0 request\(s\); deferred 2; not run 0; failed 0/);
  assert.doesNotMatch(r.stdout,/acted: ran|sim requests ran/);
  assert.equal(r.result.startsWith('failed:'),pushFails);
 });
}
control('normal tick reports actual mixed execution, deferral and refusal counts',()=>{
 const r=normalSimTick({...normalSimProducer([simPassed,simDeferred,simRefused]),pending:3,dirty:true});
 assert.match(r.result,/executed operations in 1 request\(s\); deferred 1; not run 1; failed 0/);
});
control('normal tick distinguishes failed execution and malformed not-run requests',()=>{
 const r=normalSimTick({...normalSimProducer([simFailed,{malformed:true}]),dirty:true});
 assert.match(r.result,/executed operations in 1 request\(s\); deferred 0; not run 1; failed 2/);
});
control('normal tick reports one actual healthy execution rather than the plan count',()=>{
 const r=normalSimTick({...normalSimProducer([simPassed]),pending:2});
 assert.match(r.result,/executed operations in 1 request\(s\); deferred 0; not run 0; failed 0/);
});
control('normal tick reports no sim execution for objective-only changes and no pending requests',()=>{
 const r=normalSimTick({output:'',status:0,pending:0,dirty:true});
 assert.match(r.result,/sim: no pending requests; changes on/);
});
for(const [name,output,status] of [
 ['missing','OWN pre-summary error\n',1],
 ['abnormal',normalSimProducer([simPassed]).output,137],
 ['inconsistent exit',normalSimProducer([simFailed]).output,0],
 ['duplicate',normalSimProducer([simPassed]).output.repeat(2),0],
 ['malformed','--outcomes: {broken\n',0],
 ['extra key','--outcomes: '+JSON.stringify({schema:'signalgrid-sim-request-outcomes/v1',considered:1,executed:1,deferred:0,notRun:0,failed:0,extra:true})+'\n',0],
 ['inconsistent counts','--outcomes: '+JSON.stringify({schema:'signalgrid-sim-request-outcomes/v1',considered:2,executed:1,deferred:0,notRun:0,failed:0})+'\n',0],
]) control(`normal tick preserves UNKNOWN for ${name} outcome`,()=>{
 const r=normalSimTick({output,status,dirty:true});
 assert.match(r.result,/sim-request outcome UNKNOWN/);
 assert.doesNotMatch(r.stdout,/acted: ran|sim requests ran|sim: executed operations/);
});

// #1502: a gate rewrites its count files and exits 0. The shipped guard and the shipped
// worktree admission run here on a disposable tick worktree. Only the gate is a double.
// walker-floor: not needed — GATE_COUNTS is two fixture files written and read by name; no walk discovers them.
const GATE_COUNTS=['docs/agent/launch-claims-docs-ceiling.json','docs/agent/launch-claims-retired-labels-ceiling.json'];
const DROPPED='{"count":395}\n';
function countsFixture(f,{gateExit=0,gateWrites=DROPPED}={}) {
 for(const p of GATE_COUNTS)put(join(f.root,p),'{"count":404}\n');
 put(join(f.root,'scripts/check-launch-claims.mjs'),`import{writeFileSync}from'node:fs';for(const p of ${JSON.stringify(GATE_COUNTS)})writeFileSync(p,${JSON.stringify(gateWrites)});process.exit(${gateExit});\n`);
 f.git(['add','docs','scripts/check-launch-claims.mjs']);f.git(['commit','-qm','count files and their gate']);
 const wt=join(f.parent,'tick-wt');f.git(['worktree','add','-q','--detach',wt,'HEAD']);
 const admission=sourceFunction('scripts/mac/lane-tick.sh','sg_put_back_gate_counts() {','\nuse_tick_worktree "separate mutable');
 const tick=(body='',before='')=>{const r=owned(f,`EXECUTION_ROOT=${quote(f.root)}\nTICK_WT=${quote(wt)}
heartbeat() { printf 'heartbeat: %s\\n' "$RESULT"; }
git() { ${quote(GIT)} "$@"; } # the real one: the fixture's shim refuses every clone, this one is local
node() { case "$1" in */tick-runtime.mjs) return 0;; *) command node "$@";; esac; }
${admission}
${before}
use_tick_worktree "fixture"
printf 'WORKED\\n'
${body}`);acceptOwned(r);assert.deepEqual(readdirSync(f.parent).filter(n=>n.startsWith('sg-gate-counts')),[],'the throwaway worktree is removed');assert.doesNotMatch(f.git(['worktree','list'],wt),/sg-gate-counts/,'and is no longer registered');return r.stdout;};
 const read=p=>readFileSync(join(wt,p),'utf8');
 const stopped=out=>{assert.match(out,/heartbeat: skipped: .*dirty too/);assert.ok(!out.match(/heartbeat: .*/)[0].includes(wt),'the public heartbeat names no path');assert.doesNotMatch(out,/WORKED|put back/);};
 return {wt,tick,read,stopped,gitDir:()=>f.git(['rev-parse','--absolute-git-dir'],wt).trim(),status:()=>f.git(['status','--porcelain'],wt)};
}
const REWRITE='command node scripts/check-launch-claims.mjs';
frozen('GC01','count files the gate rewrote in one tick are put back by the next, which then works',f=>{
 const c=countsFixture(f);c.tick(REWRITE);for(const p of GATE_COUNTS)assert.equal(c.read(p),DROPPED);
 const next=c.tick();assert.match(next,/WORKED/);
 for(const p of GATE_COUNTS){assert.ok(next.includes('put back '+p),'the log names '+p);assert.equal(c.read(p),'{"count":404}\n');}
 assert.equal(c.status(),'');
});
for(const [kind,file] of [['changed','fixture.txt'],['new','a-persons-note.txt']])
 frozen('GC02','a '+kind+' other file next to the rewritten count files stops the tick and nothing is touched',f=>{
  const c=countsFixture(f);c.tick(`${REWRITE}\nprintf 'a person\\n' > ${file}`);
  c.stopped(c.tick());assert.equal(c.read(file),'a person\n');for(const p of GATE_COUNTS)assert.equal(c.read(p),DROPPED);
 });
for(const [kind,stage] of [['unstaged',''],['staged',`\ngit add ${GATE_COUNTS[0]}`]])
 frozen('GC03','a person\'s '+kind+' edit of a count file, made during a tick without a gate run, is kept and stops the next',f=>{
  const c=countsFixture(f);c.tick(`printf '{"count":401}\\n' > ${GATE_COUNTS[0]}${stage}`);const before=c.status();
  c.stopped(c.tick());assert.equal(c.read(GATE_COUNTS[0]),'{"count":401}\n');assert.equal(c.status(),before,'index and worktree are unchanged');
 });
frozen('GC04','a person\'s edit of one count file also keeps the other, rewritten one',f=>{
 const c=countsFixture(f);c.tick(`${REWRITE}\nprintf '{"count":401}\\n' > ${GATE_COUNTS[0]}`);
 c.stopped(c.tick());assert.equal(c.read(GATE_COUNTS[0]),'{"count":401}\n');assert.equal(c.read(GATE_COUNTS[1]),DROPPED);
});
frozen('GC05','a gate that fails in the clone proves nothing, so the tick still stops',f=>{
 const c=countsFixture(f,{gateExit:1});c.tick(REWRITE+' || :');c.stopped(c.tick());for(const p of GATE_COUNTS)assert.equal(c.read(p),DROPPED);
});
// The first link only probes the volume and changes nothing; a double acts on the later ones.
const laterLink=body=>`eval "$(declare -f sg_link_exact | sed '1s/.*/real_link ()/')"
sg_link_exact() { case "$2" in */probe) real_link "$@"; return;; esac; ${body}; }`;
// Another process writes while the count file is being put back. No version of it may be lost.
const DOCS_COUNT=GATE_COUNTS[0],write=n=>`printf '{"count":${n}}\\n' > ${DOCS_COUNT}`;
for(const [when,double,kept,index] of [
 ['after the comparison',`mv() { ${write(402)}; command mv "$@"; }`,402,404],
 ['after the comparison, with an earlier version staged',`mv() { ${write(402)}; git add ${DOCS_COUNT}; ${write(403)}; command mv "$@"; }`,403,402],
 ['after the file was moved aside',laterLink(`${write(402)}; real_link "$@"`),402,404],
]) frozen('GC06','a write '+when+' is kept and stops the tick',f=>{
 const c=countsFixture(f);c.tick(`${REWRITE}\ngit checkout -q -- ${GATE_COUNTS[1]}`);
 c.stopped(c.tick('',double));assert.equal(c.read(DOCS_COUNT),`{"count":${kept}}\n`);
 assert.equal(f.git(['show',':'+DOCS_COUNT],c.wt).trim(),`{"count":${index}}`,'the index holds what was staged');
});
frozen('GC07','the proof runs the gate of the bound source, never the one in the tick worktree',f=>{
 const c=countsFixture(f),marker=join(f.parent,'worktree-gate-ran'),gate='scripts/check-launch-claims.mjs';
 writeFileSync(join(c.wt,gate),`import{writeFileSync}from'node:fs';writeFileSync(${JSON.stringify(marker)},'x');\n${readFileSync(join(f.root,gate),'utf8').replace("import{writeFileSync}from'node:fs';",'')}`);
 f.git(['commit','-qam','a gate that differs from the bound source'],c.wt);c.tick(REWRITE);assert.ok(existsSync(marker));rmSync(marker);
 assert.match(c.tick(),/WORKED/);assert.ok(!existsSync(marker));assert.equal(c.status(),'');
});
// Staged while the proof runs or just before a move: the index and both working copies stay.
const stageBoth=`command git -C "$TICK_WT" add ${DOCS_COUNT}`;
for(const [when,double] of [
 ['while the proof runs',`sg_run_bounded() { shift; "$@"; ${stageBoth}; }`],
 ['just before the move',`mv() { ${stageBoth}; command mv "$@"; }`],
]) frozen('GC17','a count file staged '+when+' keeps its index and working copy',f=>{
 const c=countsFixture(f);c.tick(REWRITE);c.stopped(c.tick('',double));
 for(const p of GATE_COUNTS)assert.equal(c.read(p),DROPPED,p);
 assert.equal(f.git(['show',':'+DOCS_COUNT],c.wt).trim(),DROPPED.trim(),'the index holds what was staged');
});
const entries=dir=>readdirSync(dir);
const keptFiles=c=>{const git=c.gitDir();return entries(git).filter(n=>n.startsWith('sg-gate-counts.')).map(n=>join(git,n,'found'));};
const keptCounts=c=>keptFiles(c).map(p=>readFileSync(p,'utf8'));
for(const [when,double,left] of [
 ['fails once',laterLink('sg_link_exact() { real_link "$@"; }; return 1'),DROPPED],
 ['fails every time',laterLink('return 1'),null],
]) frozen('GC08','a link that '+when+' loses no version and stops the tick',f=>{
 const c=countsFixture(f);c.tick(`${REWRITE}\ngit checkout -q -- ${GATE_COUNTS[1]}`);c.stopped(c.tick('',double));
 if(left)assert.equal(c.read(DOCS_COUNT),left);else assert.deepEqual(keptCounts(c),[DROPPED]);
});
frozen('GC09','what a process writes into the moved file through an open descriptor is kept',f=>{
 const c=countsFixture(f);c.tick(`${REWRITE}\ngit checkout -q -- ${GATE_COUNTS[1]}`);
 assert.match(c.tick('',`exec 7>>${quote(join(c.wt,DOCS_COUNT))}\n${laterLink(`real_link "$@"; printf 'late\\n' >&7`)}`),/WORKED/);
 assert.equal(c.status(),'');assert.deepEqual(keptCounts(c),[DROPPED+'late\n']);
});
frozen('GC10','a worktree that cannot be linked into, such as one on another volume, is left as it is',f=>{
 const c=countsFixture(f);c.tick(REWRITE);c.stopped(c.tick('','sg_link_exact() { return 1; }'));
 for(const p of GATE_COUNTS)assert.equal(c.read(p),DROPPED);assert.deepEqual(keptCounts(c),[]);
});
frozen('GC11','a dry run moves nothing',f=>{
 const c=countsFixture(f);c.tick(REWRITE);const out=c.tick('','DRY=1');c.stopped(out);assert.match(out,/dry-run: would check/);
 for(const p of GATE_COUNTS)assert.equal(c.read(p),DROPPED);assert.deepEqual(keptCounts(c),[]);
});
const foundMove=body=>`mv() { case "$2" in */found) ${body}; return 1;; esac; command mv "$@"; }`;
frozen('GC12','a move that happened but reported a failure loses no version',f=>{
 const c=countsFixture(f);c.tick(REWRITE);
 assert.match(c.tick('',foundMove('command mv "$@"')),/WORKED/);
 assert.equal(c.status(),'');assert.deepEqual(keptCounts(c),[DROPPED,DROPPED]);
});
frozen('GC13','a move that did not happen leaves the file and nothing else',f=>{
 const c=countsFixture(f);c.tick(REWRITE);c.stopped(c.tick('',foundMove(':')));
 for(const p of GATE_COUNTS)assert.equal(c.read(p),DROPPED);assert.deepEqual(keptCounts(c),[]);
});
// `ln file target` goes INTO a target that is a directory, or a link to one, and reports success.
for(const [arm,before,kept] of [['committed','',DROPPED],['moved',`mv() { ${write(402)}; command mv "$@"; }\n`,'{"count":402}\n']])
 for(const [kind,make] of [['a directory',()=>'mkdir "$2"'],['a link to a directory',other=>`command ln -s ${quote(other)} "$2"`]])
  frozen('GC14',kind+' that appears where the '+arm+' version belongs receives nothing, and the version is kept',f=>{
   const c=countsFixture(f),other=join(f.parent,'another-directory');mkdirSync(other);c.tick(`${REWRITE}\ngit checkout -q -- ${GATE_COUNTS[1]}`);
   c.stopped(c.tick('',before+laterLink(`[ -e "$2" ] || ${make(other)}; real_link "$@"`)));
   assert.deepEqual(entries(join(c.wt,DOCS_COUNT)),[]);assert.deepEqual(entries(other),[]);assert.deepEqual(keptCounts(c),[kept]);
  });
for(const [when,gateWrites,body,double] of [
 ['alone, where the gate changes nothing','{"count":404}\n',`chmod +x ${DOCS_COUNT}`,''],
 ['next to the rewrite',DROPPED,`${REWRITE}\nchmod +x ${DOCS_COUNT}`,''],
 ['just before the move',DROPPED,`${REWRITE}\ngit checkout -q -- ${GATE_COUNTS[1]}`,'mv() { chmod +x "$1"; command mv "$@"; }'],
]) frozen('GC16','a count file made executable '+when+' stays so and stops the tick',f=>{
 const c=countsFixture(f,{gateWrites});c.tick(body);const text=c.read(DOCS_COUNT);
 c.stopped(c.tick('',double));assert.ok(lstatSync(join(c.wt,DOCS_COUNT)).mode&0o100,'still executable');
 assert.equal(c.read(DOCS_COUNT),text);assert.deepEqual(keptCounts(c),[]);
});
frozen('GC15','a link that takes the place of the count file just before the move is kept as a link',f=>{
 const c=countsFixture(f),target=join(f.parent,'a-persons-file');writeFileSync(target,DROPPED);c.tick(`${REWRITE}\ngit checkout -q -- ${GATE_COUNTS[1]}`);
 c.stopped(c.tick('',`mv() { rm -f "$1"; command ln -s ${quote(target)} "$1"; command mv "$@"; }`));
 const kept=keptFiles(c);assert.equal(kept.length,1);
 assert.ok(lstatSync(kept[0]).isSymbolicLink());assert.equal(readFileSync(target,'utf8'),DROPPED);
});

// ── The sign of life goes to its own branch (#1543). Real git against a bare repository; GitHub's address is only mapped to it. ──
function signFixture(f,{url='git@github.com:DanFashauer/SignalGrid-Review-Hub.git'}={}) {
 const bare=join(f.parent,'github.git'),ref='refs/heads/signal/mac-lane-tick',file='artifacts/agent-heartbeats/mac-lane-tick.json';
 f.git(['init','-q','--bare',bare]);
 if(spawnSync(GIT,['-C',f.root,'remote'],{env:f.env,encoding:'utf8'}).stdout.split('\n').includes('origin'))f.git(['remote','remove','origin']);
 f.git(['remote','add','origin',url]);f.git(['config',`url.${bare}.insteadOf`,url]);
 const text=readFileSync(join(SOURCE,'scripts/mac/lane-tick.sh'),'utf8'),cut=(name,from=text.indexOf('\n'+name+'() {')+1)=>{assert.ok(from>0,name+' required');return text.slice(from,text.indexOf('\n}\n',from)+3);};
 const realGit={...f.env,PATH:f.env.PATH.split(':').slice(1).join(':')}; // without the fixture's stand-ins
 const sh=(result,before='')=>{
  const script=join(f.parent,'sign-'+(++serial)+'.sh'),called=join(f.parent,'old-route');
  put(script,`set -u\nEXECUTION_ROOT=${quote(f.root)}\nRECORD_DIR=${quote(f.store)}\nDRY=0\nRESULT=${quote(result)}\nESTATE_RESULT=/nonexistent\nHB_LAST_ATTEMPT=${quote(join(f.store,'.sg-last-heartbeat-attempt'))}\nHB_LAST_RESULT=${quote(join(f.store,'.sg-last-heartbeat-result'))}\nSTAMP=20261101T010000Z\nQUIET_HEARTBEAT_MIN=120\nsay(){ printf '%s\\n' "$1"; }\nappend_unread_state(){ :; }\nappend_raised_hands_state(){ :; }\nappend_host_health_state(){ :; }\ntick_record(){ : > ${quote(called)}; return 1; }\n${cut('sg_run_bounded')}\n${cut('sign_of_life')}\n${cut('heartbeat').replace(/\n {2}if _hb_caps=[\s\S]*?\n {2}fi\n/,'\n')}\n${before}\nheartbeat\n`);
  const r=spawnSync('/bin/bash',[script],{cwd:f.root,env:realGit,encoding:'utf8',timeout:60_000});
  return {out:r.stdout+r.stderr,status:r.status,old:existsSync(called)};
 };
 const show=(...a)=>{const r=spawnSync(GIT,['--git-dir',bare,...a],{env:f.env,encoding:'utf8'});return r.status===0?r.stdout.trim():null;};
 return {sh,bare,ref,show,count:()=>Number(show('rev-list','--count',ref)??0),last:()=>JSON.parse(show('show',`${ref}:${file}`)),files:()=>show('ls-tree','-r','--name-only',ref),
  age(minutes){const at=new Date(Date.now()-minutes*60_000).toISOString(),blob=spawnSync(GIT,['--git-dir',bare,'hash-object','-w','--stdin'],{env:f.env,encoding:'utf8',input:JSON.stringify({firedAt:at,result:this.last().result})}).stdout.trim();
   let id=`100644 blob ${blob}\tmac-lane-tick.json`;for(const dir of ['agent-heartbeats','artifacts',null]){id=spawnSync(GIT,['--git-dir',bare,'mktree'],{env:f.env,encoding:'utf8',input:id+'\n'}).stdout.trim();if(dir)id=`040000 tree ${id}\t${dir}`;}
   show('update-ref',ref,show('commit-tree',id,'-p',show('rev-parse',ref),'-m','older'));}};
}
frozen('SL01','the first sign makes the branch with this one file; the second goes on top although nothing confirmed the first',f=>{
 const s=signFixture(f),first=s.sh('quiet');assert.equal(first.status,0,first.out);assert.equal(s.count(),1,first.out);assert.equal(s.files(),'artifacts/agent-heartbeats/mac-lane-tick.json');
 assert.deepEqual(Object.keys(s.last()),['firedAt','result']);const at=Date.parse(s.last().firedAt);assert.ok(Number.isFinite(at));assert.ok(Math.abs(Date.now()-at)<60_000);
 const one=s.show('rev-parse',s.ref);s.sh('acted: sim run');assert.equal(s.count(),2);assert.equal(s.last().result,'acted: sim run');assert.equal(s.show('rev-parse',s.ref+'^'),one,'on top, never forced');
});
frozen('SL02','the same result waits 30 minutes, then goes again',f=>{
 const s=signFixture(f);s.sh('quiet');assert.match(s.sh('quiet').out,/unchanged/);assert.equal(s.count(),1);
 s.age(29);s.sh('quiet');assert.equal(s.count(),2,'29 minutes: nothing new');s.age(31);s.sh('quiet');assert.equal(s.count(),4,'31 minutes: sent');
 s.age(-60);s.sh('quiet');assert.equal(s.count(),6,'a time in the future never silences the Mac');
});
frozen('SL03','an old attempt that is still open, or broken, stops nothing and stays as it is',f=>{
 const s=signFixture(f),p=join(f.store,'.sg-last-heartbeat-attempt');put(p,'not an attempt');
 const r=s.sh('quiet');assert.equal(s.count(),1,r.out);assert.equal(r.old,false);assert.ok(!r.out.includes('RAISED HAND'));assert.equal(readFileSync(p,'utf8'),'not an attempt');
});
frozen('SL04','a server that cannot be read, or refuses the push, is said and tried again; nothing goes the old way',f=>{
 const s=signFixture(f);f.git(['config','--unset-all',`url.${s.bare}.insteadOf`]);f.git(['config',`url.${join(f.parent,'nowhere.git')}.insteadOf`,'git@github.com:DanFashauer/SignalGrid-Review-Hub.git']);
 let r=s.sh('quiet');assert.match(r.out,/WARN sign of life not sent/);assert.equal(r.old,false);assert.equal(r.status,0);
 f.git(['config','--unset-all',`url.${join(f.parent,'nowhere.git')}.insteadOf`]);f.git(['config',`url.${s.bare}.insteadOf`,'git@github.com:DanFashauer/SignalGrid-Review-Hub.git']);
 const hook=join(s.bare,'hooks/pre-receive');mkdirSync(dirname(hook),{recursive:true});writeFileSync(hook,'#!/bin/sh\nexit 1\n');chmodSync(hook,0o755);
 r=s.sh('quiet');assert.match(r.out,/WARN sign of life not sent: the push/);assert.equal(r.old,false);assert.equal(s.count(),0);
 writeFileSync(hook,'#!/bin/sh\nexit 0\n');s.sh('quiet');assert.equal(s.count(),1,'the next tick gets through');
});
frozen('SL05','no local path reaches the public branch, and quotes stay text',f=>{
 const s=signFixture(f);s.sh(`failed: "x" in /Users/someone/Public/a.log; host=ok $(id) 'y'`);
 assert.equal(s.last().result,`failed: "x" in (local path; rest withheld)`);
});
frozen('SL07','nothing from a local path or after it is sent; text without one passes whole',f=>{
  const s=signFixture(f);
  for(const path of ['/Users/fixture/Private; Notes/plan.txt','/Users/fixture/My; plan.txt','/Users/fixture/a; b: c/plan.txt','~/My Files/a.log','/Volumes/Disk One/x']){
    s.sh(`failed: ${path}; host=ok`);assert.equal(s.last().result,'failed: (local path; rest withheld)',path);s.sh('quiet');
  }
  for(const held of ['failed: scripts/a.mjs','8/10','at:/opt/x','see https://example.com/a']){
    s.sh(held);assert.equal(s.last().result,'(result withheld: it held a slash)',held);s.sh('quiet');
  }
  for(const [cut,kept] of [['a/b','(result withheld: it held a slash)'],['/Users/fixture/x','failed: (local path; rest withheld)']]){
    s.sh(`failed: ${cut}; objective: replan; host=ok`);assert.equal(s.last().result,`${kept}; objective: replan`,cut);s.sh('quiet');
  }
  const plain='quiet; raised-hands=2 gaps=1; objective: goal_met; host=ok';s.sh(plain);assert.equal(s.last().result,plain);
});
frozen('SL06','with an origin that is not GitHub the older route runs and the branch stays away',f=>{
 const s=signFixture(f,{url:'git@gitlab.com:DanFashauer/signalgrid-review-hub.git'}),r=s.sh('quiet');assert.equal(r.old,true,r.out);assert.equal(s.count(),0);
});
