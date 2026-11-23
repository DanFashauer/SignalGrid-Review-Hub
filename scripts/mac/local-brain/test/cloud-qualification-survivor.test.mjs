import test from "node:test";
import assert from "node:assert/strict";
import { survivorScenario } from "./fixtures/qualification-survivor.mjs";
import { ensureCloudQualificationLease } from "../../../lib/cloud-qualification-lease.mjs";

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
  test("a wrong custody nonce never releases the acknowledged child to start work",async()=>{
    const result=await survivorScenario({badTicket:true});
    assert.equal(result.rejectedBeforeWork,true);assert.equal(result.joined,true);assert.equal(result.afterQuietCode,0);
  });
}else{
  test("Cloud admission leaves other platforms with their existing host policy",()=>{
    assert.doesNotThrow(()=>ensureCloudQualificationLease({lockPath:"/nonexistent/fixture-only/host.lock"}));
  });
}
