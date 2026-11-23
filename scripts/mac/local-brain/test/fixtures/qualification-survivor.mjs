// Event-controlled OWN cohort. The fixture janitor holds NO verification lease.
// It subreaps/joins the baseline's orphan too; no foreign PID or process is used.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const root=resolve(dirname(fileURLToPath(import.meta.url)),"../../../../..");
const helper=join(root,"scripts/mac/host-verification-lock.sh");
const wrapper=join(root,"scripts/mac/ci-host-verification.sh");
const janitor=String.raw`
  use IO::Socket::UNIX;
  require "syscall.ph";
  syscall(&SYS_prctl,36,1,0,0,0)==0 or die "OWN janitor subreaper: $!";
  my $socket=shift @ARGV;
  my $notify=sub { my $s=IO::Socket::UNIX->new(Peer=>$socket,Type=>1) or die "OWN event: $!"; print {$s} "$_[0]\n"; close $s; };
  my $child=fork(); defined($child) or die "OWN fork: $!";
  if(!$child){exec {$ARGV[0]} @ARGV; exit 127;}
  waitpid($child,0); my $code=($?&127)?128+($?&127):$?>>8;
  $notify->("outer-exit $code");
  while(1){my $joined=waitpid(-1,0);next if $joined>0;last if $joined==-1 && $!{ECHILD};}
  $notify->("cohort-joined"); exit 0;
`;

export async function survivorScenario({ modulePath=join(root,"scripts/lib/cloud-qualification-lease.mjs"), escape=false, killRunner=false, unknownWait=false, badTicket=false, baseline=false }={}) {
  const dir=mkdtempSync(join(tmpdir(),"sg-own-survivor-"));
  const socketPath=join(dir,"events.sock"), lock=join(dir,"host.lock");
  writeFileSync(lock,""); const inode=statSync(lock).ino;
  const events=[], queue=[], waiters=[], sockets=new Set(); let finishing=false;
  const send=(socket,line)=>{if(!socket.destroyed && socket.writable)socket.write(line+"\n");};
  const release=(socket,line)=>{
    if(line.startsWith("guardian-held"))send(socket,"go");
    if(line.startsWith("survivor-ready")||line.startsWith("sentinel-ready"))send(socket,"release");
    if(line.startsWith("root-ready"))send(socket,"exit");
  };
  const event=(line,socket)=>{
    events.push(line);
    if(finishing)release(socket,line);
    const at=waiters.findIndex(w=>line.split(" ")[0]===w.name);
    if(at>=0){const [w]=waiters.splice(at,1);clearTimeout(w.timer);w.resolve({line,socket});}
    else queue.push({line,socket});
  };
  const take=(name)=>{
    const at=queue.findIndex(x=>x.line.split(" ")[0]===name);
    if(at>=0)return Promise.resolve(queue.splice(at,1)[0]);
    return new Promise((resolve,reject)=>{
      const w={name,resolve,timer:setTimeout(()=>{const i=waiters.indexOf(w);if(i>=0)waiters.splice(i,1);reject(new Error("OWN event deadline: "+name));},15000)};
      waiters.push(w);
    });
  };
  const server=createServer(socket=>{
    sockets.add(socket);socket.setEncoding("utf8");let pending="";
    socket.on("data",data=>{pending+=data;let n;while((n=pending.indexOf("\n"))>=0){const line=pending.slice(0,n);pending=pending.slice(n+1);event(line,socket);}});
    socket.on("close",()=>sockets.delete(socket));socket.on("error",()=>{});
  });
  await new Promise((done,reject)=>{server.once("error",reject);server.listen(socketPath,done);});
  // Only a COPY gets this gate. The production guardian retains its original
  // lifecycle. This handshake pauses after waitid observes runner exit, while its
  // SAME lease is held and before any cleanup signal; it changes no timing bound.
  let guardian=readFileSync(wrapper,"utf8");
  if(unknownWait){
    const observed='        my $ended = $peek->($pid);';
    assert.equal(guardian.split(observed).length-1,1);
    guardian=guardian.replace(observed,()=>observed+' $ended = undef if $ARGV[-1] eq "root" && defined($ended) && @$ended;');
  }
  if(badTicket){
    const ready='      if ($cloud) { print {$notify} "ready $ticket $$ " . getpgrp() . "\\n"; }';
    assert.equal(guardian.split(ready).length-1,1);
    guardian=guardian.replace(ready,()=>'      if ($cloud) { my $proof=$ARGV[-1] eq "root" ? "wrong" : $ticket; print {$notify} "ready $proof $$ " . getpgrp() . "\\n"; }');
  }
  const token='    $mark->("ended with $code; ending the owned group");';
  assert.equal(guardian.split(token).length-1,1);
  const gate=`
    if ($ARGV[-1] eq "root") {
    require IO::Socket::UNIX;
    my $gate=IO::Socket::UNIX->new(Peer=>${JSON.stringify(socketPath)},Type=>1) or die "OWN gate: $!";
    $gate->autoflush(1); print {$gate} "guardian-held\\n";
    my $allow=$line_within->($gate,10);
    close $gate;
    }
`;
  guardian=guardian.replace(token,()=>token+gate);
  const guardianSource=join(dir,"guardian-source.sh");writeFileSync(guardianSource,guardian);
  const moduleUrl=pathToFileURL(modulePath).href;
  const source=`
    import {ensureCloudQualificationLease} from ${JSON.stringify(moduleUrl)};
    import {spawn} from 'node:child_process';
    import {connect} from 'node:net';
    import {fstatSync,statSync} from 'node:fs';
    const [mode]=process.argv.slice(2);
    const socketPath=${JSON.stringify(socketPath)};
    const lock=${JSON.stringify(lock)};
    const send=(s,line)=>s.write(line+'\\n');
    if(mode!=='survivor'&&mode!=='sentinel')ensureCloudQualificationLease({lockPath:lock,helper:${JSON.stringify(helper)},guardianSource:${JSON.stringify(guardianSource)},platform:'linux'});
    const socket=connect(socketPath);socket.setEncoding('utf8');
    const exit=(code)=>socket.end(()=>process.exit(code));
    const deadline=setTimeout(()=>exit(91),20000);
    socket.on('connect',()=>{
      if(mode==='survivor'||mode==='sentinel'){
        let holds=false;try{const a=fstatSync(9,{bigint:true}),b=statSync(lock,{bigint:true});holds=a.dev===b.dev&&a.ino===b.ino;}catch{}
        send(socket,mode+'-ready '+Number(holds));
      }else if(mode==='once'){send(socket,'entrant-ready');exit(0);}
      else{spawn(process.execPath,[process.argv[1],'survivor'],{stdio:'ignore',detached:${escape}});send(socket,'root-ready');}
    });
    let pending='';socket.on('data',data=>{pending+=data;let n;while((n=pending.indexOf('\\n'))>=0){const line=pending.slice(0,n);pending=pending.slice(n+1);if(line==='ping')send(socket,mode+'-pong');if(line==='release')exit(0);if(line==='exit'&&mode==='root'){if(${killRunner})process.kill(process.pid,'SIGKILL');else exit(7);}}});
    if(mode==='survivor')process.on('SIGTERM',()=>{send(socket,'survivor-term');exit(0);});
  `;
  const program=join(dir,"work.mjs");writeFileSync(program,source);
  const env={...process.env};delete env.SG_CLOUD_QUALIFICATION_CHILD;
  const sentinel=spawn(process.execPath,[program,"sentinel"],{env,stdio:"ignore"});
  const sentinelClosed=new Promise((resolve,reject)=>{sentinel.once("error",reject);sentinel.once("close",(code,signal)=>resolve({code,signal}));});
  const parent=spawn("perl",["-e",janitor,socketPath,process.execPath,program,"root"],{env,stdio:["ignore","pipe","pipe"]});
  let stdout="",stderr="";
  parent.stdout.on("data",d=>{stdout+=d;});
  parent.stderr.on("data",d=>{stderr+=d;if(stderr.includes("own child live or join unknown; retaining host reservation")&&!events.includes("custody-hold"))event("custody-hold",null);});
  const closed=new Promise((resolve,reject)=>{parent.once("error",reject);parent.once("close",(code,signal)=>resolve({code,signal}));});
  async function entrant(){
    const c=spawn(process.execPath,[program,"once"],{env,stdio:["ignore","pipe","pipe"]});let error="";c.stderr.on("data",d=>{error+=d;});c.stdout.resume();
    return new Promise((resolve,reject)=>{c.once("error",reject);c.once("close",(code,signal)=>resolve({code,signal,stderr:error}));});
  }
  let receipt;
  try {
    const witness=await take("sentinel-ready");assert.equal(witness.line,"sentinel-ready 0");
    if(badTicket){
      assert.equal((await take("outer-exit")).line,"outer-exit 125");
      await take("cohort-joined");assert.deepEqual(await closed,{code:0,signal:null});
      assert.equal(events.includes("root-ready"),false);
      assert.equal(events.some(e=>e.startsWith("survivor-ready")),false);
      const after=await entrant();assert.equal(after.code,0,after.stderr);
      send(witness.socket,"ping");await take("sentinel-pong");
      return {badTicket:true,rejectedBeforeWork:true,joined:true,afterQuietCode:after.code,events:[...events],stderr};
    }
    const survivor=await take("survivor-ready");assert.equal(survivor.line,"survivor-ready 0","ordinary survivor owns no lease FD");
    const root=await take("root-ready");send(root.socket,"exit");
    const held=await take(baseline?"outer-exit":"guardian-held");
    if(baseline)assert.equal(held.line,`outer-exit ${killRunner?137:7}`);
    send(survivor.socket,"ping");await take("survivor-pong");
    const second=await entrant();
    receipt={escape,killRunner,unknownWait,baseline,secondCode:second.code,events:[...events],stderr};
    assert.equal(second.code,75,"surviving work must prevent second qualification admission");
    send(held.socket,"go");
    if(escape||unknownWait){
      await take("custody-hold");
      send(survivor.socket,"ping");await take("survivor-pong");
      const still=await entrant();assert.equal(still.code,75,"a live child without FD9 keeps custody busy");
      receipt.escapedStillBusy=still.code;send(survivor.socket,"release");
    }else await take("survivor-term");
    assert.equal((await take("outer-exit")).line,`outer-exit ${unknownWait?125:killRunner?137:7}`);
    await take("cohort-joined");assert.deepEqual(await closed,{code:0,signal:null});
    assert.match(stderr,/cleanup confirmed: owned children joined/);
    const after=await entrant();assert.equal(after.code,0,after.stderr);
    send(witness.socket,"ping");await take("sentinel-pong");
    assert.equal(statSync(lock).ino,inode);
    return {...receipt,afterQuietCode:after.code,joined:true,stderr,stdout,events:[...events]};
  }catch(error){error.receipt=receipt??{escape,baseline,events:[...events],stderr};throw error;}
  finally{
    finishing=true;for(const item of queue)release(item.socket,item.line);
    for(const socket of sockets){send(socket,"go");send(socket,"release");send(socket,"exit");}
    const result=await closed;assert.equal(result.code,0,"OWN fixture janitor joined its cohort");
    assert.deepEqual(await sentinelClosed,{code:0,signal:null},"separate OWN sentinel was never signalled");
    if(receipt)receipt.fixtureJoined=true;
    for(const w of waiters)clearTimeout(w.timer);
    await new Promise(done=>server.close(done));rmSync(dir,{recursive:true,force:true});
  }
}
