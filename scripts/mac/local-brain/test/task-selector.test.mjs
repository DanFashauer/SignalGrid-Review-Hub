import test from 'node:test';
import assert from 'node:assert/strict';
import {selectEligible} from '../task-selector.mjs';
const scope='scripts/mac/local-brain';
test('priority ordered and tie broken by id',()=>{
 const a=[{id:'z',status:'queued',priority:3,scope,dependencies:[]},{id:'a',status:'queued',priority:3,scope,dependencies:[]},{id:'b',status:'queued',priority:8,scope,dependencies:[]}];
 assert.deepEqual(selectEligible(a,scope).map(x=>x.id),['b','a','z']);
});
test('reject blocked and out of scope',()=>{
 assert.deepEqual(selectEligible([{id:'a',status:'blocked',priority:5,scope,dependencies:[]},{id:'b',status:'queued',priority:5,scope:'lib',dependencies:[]}],scope),[]);
});
test('unmet dependency cannot run',()=>{
 assert.deepEqual(selectEligible([{id:'b',status:'queued',priority:2,scope,dependencies:['a']}],scope),[]);
});
test('verified dependency unlocks queued task',()=>{
 const a=[{id:'a',status:'reviewed',priority:1,scope,dependencies:[]},{id:'b',status:'queued',priority:2,scope,dependencies:['a']}];
 assert.deepEqual(selectEligible(a,scope).map(x=>x.id),['b']);
});
test('duplicate IDs refuse to authorize any task',()=>{
 const t={id:'a',status:'queued',priority:5,scope,dependencies:[]};
 assert.throws(()=>selectEligible([t,t],scope));
});
test('malformed input is rejected',()=>{
 assert.throws(()=>selectEligible([{id:'a',status:'queued',priority:NaN,scope,dependencies:[]}],scope));
});
// #2561: C1 controls (U+0080-U+009F) are rejected in both scope positions.
const c1Task=s=>({id:'a',status:'queued',priority:1,scope:s,dependencies:[]});
for(let code=0x80;code<=0x9f;code++)test('reject C1 U+00'+code.toString(16)+' in either scope',()=>{
 const bad=scope+'/'+String.fromCharCode(code)+'name';
 assert.throws(()=>selectEligible([],bad),TypeError);
 assert.throws(()=>selectEligible([c1Task(bad)],scope),TypeError);
});
test('ordinary spaces and Unicode letters stay valid scopes',()=>{
 const s='scripts/mac/local brain/éü';
 const t=c1Task(s+'/näme');
 assert.deepEqual(selectEligible([t],s),[t]);
});
test('whitespace-only task id is rejected (#40)',()=>{
 for(const id of [' ','\t','  \n'])assert.throws(()=>selectEligible([{id,status:'queued',priority:1,scope,dependencies:[]}],scope),TypeError);
});
test('whitespace-only dependency id is rejected (#40)',()=>{
 for(const d of [' ','\t'])assert.throws(()=>selectEligible([{id:'a',status:'queued',priority:1,scope,dependencies:[d]}],scope),TypeError);
});
test('sparse dependency list is rejected (#41)',()=>{
 const sparse=new Array(2);sparse[1]='a';
 for(const dependencies of [new Array(1),sparse,[,]])assert.throws(()=>selectEligible([{id:'b',status:'queued',priority:1,scope,dependencies}],scope),TypeError);
});
