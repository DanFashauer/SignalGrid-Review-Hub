import test from "node:test";
import assert from "node:assert/strict";
import { survivorScenario } from "./fixtures/qualification-survivor.mjs";
import { ensureCloudQualificationLease } from "../../../lib/cloud-qualification-lease.mjs";
import { verifiedCloudQualificationCustodian } from "../../../lib/lane-attempt-store.mjs";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

if(process.platform === "linux"){
  for(const escape of [false,true])test(`runner ${escape?"is killed":"exits"} with a redirected ${escape?"escaped-session":"same-group"} survivor: retain custody, join, then admit`,async()=>{
    const result=await survivorScenario({escape,killRunner:escape});
    assert.equal(result.secondCode,75);assert.equal(result.afterQuietCode,0);assert.equal(result.joined,true);
  });
  test("unknown runner wait never grants a group signal or release; actual child joins still prove quiet",async()=>{
    const result=await survivorScenario({unknownWait:true});
    assert.equal(result.secondCode,75);assert.equal(result.escapedStillBusy,75);
    assert.equal(result.events.includes("survivor-term"),false);
    assert.equal(result.afterQuietCode,0);assert.equal(result.joined,true);
  });
  test("unknown adopted-child wait revokes group signals and retains custody until actual child joins",async()=>{
    const result=await survivorScenario({unknownDrain:true});
    assert.equal(result.secondCode,75);assert.equal(result.escapedStillBusy,75);
    assert.equal(result.events.includes("survivor-term"),false);
    assert.equal(result.afterQuietCode,0);assert.equal(result.joined,true);
  });
  test("a wrong custody nonce never releases the acknowledged child to start work",async()=>{
    const result=await survivorScenario({badTicket:true});
    assert.equal(result.rejectedBeforeWork,true);assert.equal(result.joined,true);assert.equal(result.afterQuietCode,0);
  });
  test("live adoption holds only in the actual qualified context; exited adopted child joins before root release",async()=>{
    const result=await survivorScenario({recovery:true});
    assert.equal(result.observation.liveOrphanHeld,true);
    assert.equal(result.observation.foreignParentHeld,false);
    assert.equal(result.terminal,null);
    assert.equal(result.secondCode,75);assert.equal(result.afterQuietCode,0);assert.equal(result.fixtureJoined,true);
  });
  test("a caller label cannot create custody of an unrelated reservation inode",()=>{
    const dir=mkdtempSync(join(tmpdir(),"sg-own-unqualified-context-")),lock=join(dir,"host.lock");
    writeFileSync(lock,"");
    const prior=process.env.SG_CLOUD_QUALIFICATION_CHILD;process.env.SG_CLOUD_QUALIFICATION_CHILD="1";
    try{
      let identity=null;
      try{identity=verifiedCloudQualificationCustodian({lockPath:lock});}catch(error){assert.match(error.message,/unverified; holding/);}
      assert.equal(identity,null);
    }finally{
      if(prior===undefined)delete process.env.SG_CLOUD_QUALIFICATION_CHILD;else process.env.SG_CLOUD_QUALIFICATION_CHILD=prior;
      rmSync(dir,{recursive:true,force:true});
    }
  });
}else{
  test("Cloud admission leaves other platforms with their existing host policy",()=>{
    assert.doesNotThrow(()=>ensureCloudQualificationLease({lockPath:"/nonexistent/fixture-only/host.lock"}));
  });
}
