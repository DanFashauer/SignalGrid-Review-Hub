import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { collectGitLabCi, observeGitLabLiveness, observeGitLabStreaks, runGitLabCiObserver,
  PROJECT_PATH, MAINLINE, SWEEP_PREFIX } from '../../../lib/gitlab-ci-observers.mjs';

const TOKEN = 'synthetic-read-token', HEAD = 'a'.repeat(40), NOW = Date.parse('2026-12-03T02:00:00Z');
const PID = 101, BASE = '/projects/' + PID;
const SWEEP_SHARDS = [1, 2, 3, 4];
const listing = page => BASE + '/pipelines?ref=' + MAINLINE + '&order_by=id&sort=desc&per_page=100&page=' + page;
const jobsPath = (id, page = 1) => BASE + '/pipelines/' + id + '/jobs?include_retried=true&per_page=100&page=' + page;
function fixture(count = 1) {
  const project = { id: PID, path_with_namespace: PROJECT_PATH, web_url:'https://gitlab.com/' + PROJECT_PATH, visibility:'private' };
  const pipelines = Array.from({length:count}, (_, i) => ({id:501-i, project_id:PID, sha:HEAD, ref:MAINLINE, source:'schedule', status:'success'}));
  const makeJob = (p, shard = 1, attempt = shard) => ({
    id:p.id * 10 + attempt, name:SWEEP_PREFIX + ' ' + shard + '/4', allow_failure:false, status:'success',
    commit:{id:HEAD}, pipeline:{id:p.id, project_id:PID, sha:HEAD, ref:MAINLINE},
    started_at:'2026-12-03T00:00:00Z', finished_at:'2026-12-03T01:00:00Z'});
  const routes = new Map(), calls = [];
  const entry = (data, next = '', status = 200) => ({data,next,status});
  routes.set('/projects/' + encodeURIComponent(PROJECT_PATH), entry(project));
  const firstListing=entry(pipelines);
  routes.set(listing(1),firstListing);
  routes.set(listing(1)+'&source=schedule',firstListing);
  for (const p of pipelines) {
    routes.set(BASE + '/pipelines/' + p.id, entry({...p}));
    routes.set(jobsPath(p.id), entry(SWEEP_SHARDS.map(shard => makeJob(p, shard))));
  }
  async function fetchImpl(url, options) {
    calls.push({url, options});
    const path = url.replace('https://gitlab.com/api/v4','');
    const e = routes.get(path);
    assert.ok(e, 'unexpected fixture route: ' + path);
    if (e.throw) throw new Error('DO-NOT-LOG-PRIVATE');
    const headers = {'content-type':'application/json'};
    if (e.next !== null) headers['x-next-page'] = e.next;
    const response = new Response(JSON.stringify(e.data), {status:e.status,headers});
    Object.defineProperty(response,'url',{value:e.url ?? url});
    if (e.redirected) Object.defineProperty(response,'redirected',{value:true});
    return response;
  }
  const collect = () => collectGitLabCi({token:TOKEN,fetchImpl});
  return {project,pipelines,routes,calls,entry,makeJob,fetchImpl,collect};
}
const env = {CI:'true',GITLAB_CI:'true',CI_PIPELINE_SOURCE:'schedule',GITLAB_READ_TOKEN:TOKEN};
async function run(f, kind = 'liveness', options = {}) {
  const lines = [];
  const code = await runGitLabCiObserver(kind,{env,fetchImpl:f.fetchImpl,now:()=>NOW,log:s=>lines.push(s),...options});
  return {code,output:lines.join('\n')};
}
test('canonical authenticated GET collection is bounded and gives observation authority only', async () => {
  const f=fixture(), s=await f.collect();
  assert.equal(s.projectId,PID); assert.equal(s.authority,false);
  assert.equal(s.inventoryScope.includes('bounded'),true);
  assert.equal(s.requests,4);
  for (const c of f.calls) {
    assert.ok(c.url.startsWith('https://gitlab.com/api/v4/'));
    assert.equal(c.url.includes(TOKEN),false); assert.equal(new URL(c.url).hostname,'gitlab.com');
    assert.equal(c.options.method,'GET'); assert.equal(c.options.redirect,'error');
    assert.equal(c.options.headers['PRIVATE-TOKEN'],TOKEN);
    assert.ok(c.options.signal instanceof AbortSignal);
  }
  assert.equal(observeGitLabLiveness(s,NOW).state,'alive');
});
for (const change of [
  p=>p.id=0, p=>p.path_with_namespace='other/project', p=>p.web_url='https://evil.invalid/p', p=>p.visibility='public',
]) test('project identity/privacy drift refuses before pipeline reads',async()=>{
  const f=fixture();change(f.project);await assert.rejects(f.collect());assert.equal(f.calls.length,1);
});
for (const status of [302,401,403,404,429,500]) test('HTTP '+status+' is an unread result with no retry or credential fallback',async()=>{
  const f=fixture();f.routes.get('/projects/'+encodeURIComponent(PROJECT_PATH)).status=status;
  await assert.rejects(f.collect());assert.equal(f.calls.length,1);
});
for (const e of [{redirected:true},{url:'https://evil.invalid/other'},{throw:true}])
  test('redirect/rebound/network errors cannot become verified reads or print private error prose',async()=>{
    const f=fixture();Object.assign(f.routes.get('/projects/'+encodeURIComponent(PROJECT_PATH)),e);
    const result=await run(f);assert.equal(result.code,1);assert.equal(result.output.includes('DO-NOT-LOG-PRIVATE'),false);
  });
test('missing pagination headers are not inferred complete',async()=>{
  const f=fixture();f.routes.get(listing(1)).next=null;await assert.rejects(f.collect(),/pagination/);
});
test('metadata body size is bounded independently of Content-Length',async()=>{
  const f=fixture();f.project.untrusted='x'.repeat(2*1024*1024);
  await assert.rejects(f.collect(),/2MiB/);
});
for (const token of [' ', 'with space', '\nprivate', true, 'x'.repeat(4097)])
  test('malformed CI credentials are fatal even on MR events without issuing a read',async()=>{
    const f=fixture();
    const r=await run(f,'liveness',{env:{...env,CI_PIPELINE_SOURCE:'merge_request_event',GITLAB_READ_TOKEN:token}});
    assert.equal(r.code,1);assert.equal(f.calls.length,0);
  });
for (const empty of ['pipelines','jobs']) test('empty '+empty+' is never a healthy observation',async()=>{
  const f=fixture();f.routes.get(empty==='pipelines'?listing(1):jobsPath(501)).data=[];
  await assert.rejects(f.collect(),/empty/);
});
test('an API error object is not an empty list',async()=>{
  const f=fixture();f.routes.get(jobsPath(501)).data={message:'error'};await assert.rejects(f.collect(),/list or pagination/);
});
for (const change of [p=>p.id=0,p=>p.sha='b'.repeat(39),p=>p.ref='other',p=>p.project_id++,p=>p.status='new-state'])
  test('malformed or foreign pipeline listing refuses',async()=>{
    const f=fixture();change(f.pipelines[0]);await assert.rejects(f.collect(),/pipeline inventory/);
  });
test('duplicate/reordered pipeline IDs are ambiguous',async()=>{
  const f=fixture(2);f.pipelines[1].id=f.pipelines[0].id;await assert.rejects(f.collect(),/ambiguous/);
});
test('a changed detail head is not the earlier list head',async()=>{
  const f=fixture();f.routes.get(BASE+'/pipelines/501').data.sha='b'.repeat(40);await assert.rejects(f.collect(),/detail changed/);
});
for (const change of [
  j=>j.commit.id='b'.repeat(40),j=>j.pipeline.id++,j=>j.pipeline.project_id++,j=>j.pipeline.sha='b'.repeat(40),
  j=>j.pipeline.ref='other',j=>delete j.allow_failure,j=>j.status='new-status',
]) test('foreign or untyped job data refuses',async()=>{
  const f=fixture();change(f.routes.get(jobsPath(501)).data[0]);await assert.rejects(f.collect(),/job identity/);
});
test('duplicate job IDs refuse',async()=>{
  const f=fixture(),e=f.routes.get(jobsPath(501));e.data.push(structuredClone(e.data[0]));await assert.rejects(f.collect(),/job identity/);
});
for (const change of [j=>delete j.finished_at,j=>j.finished_at='not-time',j=>j.finished_at='2026-12-02T00:00:00Z'])
  test('success requires an actual non-reversed execution interval',async()=>{
    const f=fixture();change(f.routes.get(jobsPath(501)).data[0]);await assert.rejects(f.collect(),/execution interval/);
  });
test('successful jobs refuse calendar rollover and the unknown timezone offset', async () => {
  for (const [field, value] of [
    ['finished_at', '2026-12-32T01:00:00Z'],
    ['finished_at', '2027-02-29T01:00:00Z'],
    ['started_at', '2026-12-03T00:00:00-00:00'],
  ]) {
    const f = fixture();
    f.routes.get(jobsPath(501)).data[0][field] = value;
    await assert.rejects(f.collect(), /execution interval/);
  }
});
test('valid explicit offsets are compared as instants and the original values are kept', async () => {
  const f = fixture();
  const job = f.routes.get(jobsPath(501)).data[0];
  job.started_at = '2026-12-03T01:00:00+01:00';
  job.finished_at = '2026-12-02T20:00:00-05:00';
  const collected = await f.collect();
  assert.equal(collected.pipelines[0].jobs[0].started_at, job.started_at);
  assert.equal(collected.pipelines[0].jobs[0].finished_at, job.finished_at);
  assert.equal(observeGitLabLiveness(collected, NOW).state, 'alive');
});
test('execution cannot finish early within its starting millisecond', async () => {
  const f = fixture();
  const job = f.routes.get(jobsPath(501)).data[0];
  job.started_at = '2026-12-03T01:00:00.123900001+01:00';
  job.finished_at = '2026-12-03T00:00:00.123900000Z';
  await assert.rejects(f.collect(), /execution interval/);
  job.finished_at = '2026-12-03T00:00:00.123900001Z';
  assert.equal((await f.collect()).pipelines[0].jobs[0].finished_at, job.finished_at);
});
test('full job pagination is consumed before finding a successful sweep',async()=>{
  const f=fixture(),e=f.routes.get(jobsPath(501));
  const remaining=e.data.splice(2);
  e.data.unshift({...f.makeJob(f.pipelines[0],1,0),name:'other-job'});
  e.next='2';
  f.routes.set(jobsPath(501,2),f.entry(remaining));
  const s=await f.collect();assert.equal(s.pipelines[0].jobs.length,5);
  assert.equal(observeGitLabLiveness(s,NOW).state,'alive');
});
test('discontinuous or over-budget job pages are unverified',async()=>{
  const f=fixture();f.routes.get(jobsPath(501)).next='3';await assert.rejects(f.collect(),/discontinuous/);
  const g=fixture();
  for(let page=1;page<=3;page++)g.routes.set(jobsPath(501,page),g.entry([g.makeJob(g.pipelines[0],page)],String(page+1)));
  await assert.rejects(g.collect(),/incomplete/);
});
test('pending-only pipeline windows do not supply completed-run evidence',async()=>{
  const f=fixture();f.pipelines[0].status='running';await assert.rejects(f.collect(),/window.*empty/);
});
test('pipeline pagination cannot silently stop at the first pending page',async()=>{
  const f=fixture();const pending={...f.pipelines[0],id:502,status:'running'};
  f.routes.set(listing(1),f.entry([pending],'2'));f.routes.set(listing(2),f.entry(f.pipelines));
  assert.equal((await f.collect()).pipelines[0].id,501);
});
test('all observed sweep shards must succeed and optional jobs cannot supply required proof',async()=>{
  const f=fixture(),e=f.routes.get(jobsPath(501));
  e.data[1].status='failed';
  assert.equal(observeGitLabLiveness(await f.collect(),NOW).state,'dark');
  e.data[1].status='success';e.data[0].allow_failure=true;
  assert.equal(observeGitLabLiveness(await f.collect(),NOW).state,'dark');
});
test('a newer failed retry is not hidden by an older successful attempt',async()=>{
  const f=fixture(),e=f.routes.get(jobsPath(501));const retry=f.makeJob(f.pipelines[0],1,9);retry.status='failed';e.data.push(retry);
  const s=await f.collect();assert.equal(s.pipelines[0].jobs.length,5);assert.equal(observeGitLabLiveness(s,NOW).state,'dark');
});
test('smoke-only jobs cannot be renamed by the observer into mutation-sweep proof',async()=>{
  const f=fixture(),e=f.routes.get(jobsPath(501));
  e.data=[{...e.data[0],name:'review-hub-smoke'}];
  assert.equal(observeGitLabLiveness(await f.collect(),NOW).state,'unverified');
});
test('a scheduled pipeline with just one exact shard cannot establish liveness',async()=>{
  const f=fixture(),e=f.routes.get(jobsPath(501));
  e.data=e.data.slice(0,1);
  const s=await f.collect();
  assert.equal(s.pipelines[0].latestJobs[0].name,SWEEP_PREFIX+' 1/4');
  assert.notEqual(observeGitLabLiveness(s,NOW).state,'alive');
});
test('a successful prefix-only imitation cannot establish liveness',async()=>{
  const f=fixture(),e=f.routes.get(jobsPath(501));
  e.data=[{...e.data[0],name:SWEEP_PREFIX+' 1/4 substitute'}];
  assert.notEqual(observeGitLabLiveness(await f.collect(),NOW).state,'alive');
});
test('shards from different scheduled pipelines cannot be assembled into a run',async()=>{
  const f=fixture(2);
  const first=f.routes.get(jobsPath(501)),second=f.routes.get(jobsPath(500));
  first.data=first.data.slice(0,2);second.data=second.data.slice(2);
  const s=await f.collect();
  assert.equal(new Set(s.pipelines.flatMap(p=>p.latestJobs.map(j=>j.name))).size,4);
  assert.notEqual(observeGitLabLiveness(s,NOW).state,'alive');
});
for (const source of ['web','push']) test('a '+source+' pipeline cannot impersonate the complete scheduled roster',async()=>{
  const f=fixture();
  f.pipelines[0].source=source;f.routes.get(BASE+'/pipelines/501').data.source=source;
  const s=await f.collect();
  assert.equal(s.pipelines[0].latestJobs.length,4);
  assert.notEqual(observeGitLabLiveness(s,NOW).state,'alive');
});
test('freshness boundary, old completion, future completion and unknown clock stay distinct',async()=>{
  const s=await fixture().collect(),finish=Date.parse('2026-12-03T01:00:00Z');
  assert.equal(observeGitLabLiveness(s,finish+48*3600000).state,'alive');
  assert.equal(observeGitLabLiveness(s,finish+48*3600000+1).state,'dark');
  assert.throws(()=>observeGitLabLiveness(s,finish-1),/future/);
  assert.throws(()=>observeGitLabLiveness(s,NaN),/clock/);
});
test('three failures are report-only streaks; cancellations do not reset them',async()=>{
  const f=fixture(4);
  for(const p of f.pipelines)f.routes.get(jobsPath(p.id)).data[0].status='failed';
  f.routes.get(jobsPath(f.pipelines[1].id)).data[0].status='canceled';
  const rows=observeGitLabStreaks(await f.collect());assert.equal(rows[0].red,3);assert.equal(rows[0].streak,true);
  const r=await run(f,'streaks');assert.equal(r.code,0);assert.match(r.output,/3\+.*REPORTED, not fatal/);
});
test('ten newer web pipelines cannot hide a fresh scheduled sweep',async()=>{
  const f=fixture(11);
  for (const p of f.pipelines.slice(0,10)) {
    p.source=f.routes.get(BASE+'/pipelines/'+p.id).data.source='web';
    const jobs=f.routes.get(jobsPath(p.id));
    jobs.data=[{...jobs.data[0],name:'review-hub-smoke'}];
  }
  const filtered=listing(1)+'&source=schedule';
  f.routes.set(filtered,f.entry([f.pipelines.at(-1)]));
  const result=await run(f);
  assert.equal(result.code,0,result.output);
  assert.match(result.output,/GitLab mutation sweep alive/);
  assert.ok(f.calls.some(call=>call.url.endsWith(filtered)));
});
test('a scheduled-only response refuses any pipeline from another source',async()=>{
  const f=fixture();
  f.pipelines[0].source='web';
  const result=await run(f);
  assert.equal(result.code,1);
  assert.match(result.output,/pipeline inventory/);
  assert.equal(f.calls.length,2);
});
test('web smoke runs do not break the streak of scheduled shard failures',async()=>{
  const f=fixture(5);
  for (const [index,p] of f.pipelines.entries()) {
    const jobs=f.routes.get(jobsPath(p.id));
    const detail=f.routes.get(BASE+'/pipelines/'+p.id).data;
    if (index%2===0) {
      p.status=detail.status='failed';
      jobs.data[0].status='failed';
    } else {
      p.source=detail.source='web';
      jobs.data=[{...jobs.data[0],name:'review-hub-smoke'}];
    }
  }
  const rows=observeGitLabStreaks(await f.collect());
  const shard=rows.find(row=>row.name===SWEEP_PREFIX+' 1/4');
  assert.equal(shard.red,3);
  assert.equal(shard.streak,true);
  assert.equal(shard.unknown,null);
  assert.equal(rows.find(row=>row.name==='review-hub-smoke').unknown,null);
});
test('missing historical job names remain reported as unverified, not healthy',async()=>{
  const f=fixture(2);f.routes.get(jobsPath(500)).data[0].name='older-only-job';
  const r=await run(f,'streaks');assert.equal(r.code,0);assert.match(r.output,/REPORTED — could not read/);
  assert.equal(r.output.includes('no red streak'),false);
});
for (const kind of ['liveness','streaks']) test(kind+' missing CI credential is fatal and never borrows GitHub or job tokens',async()=>{
  const f=fixture();const r=await run(f,kind,{env:{...env,GITLAB_READ_TOKEN:'',GITHUB_TOKEN:'legacy',CI_JOB_TOKEN:'job'}});
  assert.equal(r.code,1);assert.match(r.output,/GITLAB_READ_TOKEN/);assert.equal(f.calls.length,0);
});
test('outside CI an absent token is explicitly skipped by both observers; a malformed one is explicitly unread',async()=>{
  const f=fixture();assert.match((await run(f,'streaks',{env:{}})).output,/^SKIPPED/);
  assert.match((await run(f,'liveness',{env:{}})).output,/^SKIPPED/);
  for (const kind of ['streaks','liveness']) assert.match((await run(f,kind,{env:{GITLAB_READ_TOKEN:'has a space'}})).output,/^REPORTED — could not read/);
  assert.equal(f.calls.length,0);
});
test('GitLab MR clock/read findings report; streak API errors remain fatal in CI',async()=>{
  const f=fixture();f.routes.get('/projects/'+encodeURIComponent(PROJECT_PATH)).status=403;
  const mr={...env,CI_PIPELINE_SOURCE:'merge_request_event'};
  assert.equal((await run(f,'liveness',{env:mr})).code,0);
  assert.equal((await run(f,'streaks',{env:mr})).code,1);
  assert.equal((await run(f,'liveness',{env:{...env,GITHUB_EVENT_NAME:'pull_request'}})).code,1);
});
test('an environment API URL cannot redirect a scoped read credential',async()=>{
  const f=fixture();assert.equal((await run(f,'liveness',{env:{...env,CI_API_V4_URL:'https://evil.invalid'}})).code,0);
  assert.ok(f.calls.every(c=>c.url.startsWith('https://gitlab.com/api/v4/')));
});
test('a supplied clock result cannot override the mandatory shared provider policy',async()=>{
  const f=fixture();const r=await run(f,'liveness',{clockBlocks:false});
  assert.equal(r.code,1);assert.match(r.output,/clock scope/);assert.equal(f.calls.length,0);
});
test('GitLab-only CI context still treats missing credentials as fatal',async()=>{
  const f=fixture();const r=await run(f,'liveness',{env:{GITLAB_CI:'true',CI_PIPELINE_SOURCE:'schedule'}});
  assert.equal(r.code,1);assert.equal(f.calls.length,0);
});
test('conflicting provider flags cannot borrow either merge-request clock exemption',async()=>{
  const f=fixture();f.routes.get('/projects/'+encodeURIComponent(PROJECT_PATH)).status=403;
  const r=await run(f,'liveness',{env:{...env,GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'pull_request',CI_PIPELINE_SOURCE:'merge_request_event'}});
  assert.equal(r.code,1);
});
for (const file of ['check-ci-liveness.mjs','check-mainline-workflow-streaks.mjs'])
  test('actual '+file+' entrypoint consumes the GitLab credential policy',()=>{
    const path=fileURLToPath(new URL('../../../'+file,import.meta.url));
    const result=spawnSync(process.execPath,[path],{encoding:'utf8',env:{PATH:process.env.PATH,CI:'true',GITHUB_TOKEN:'',GH_TOKEN:'',GITLAB_READ_TOKEN:''}});
    assert.equal(result.status,1);assert.match(result.stdout+result.stderr,/GITLAB_READ_TOKEN/);
  });
for (const file of ['check-ci-liveness.mjs','check-mainline-workflow-streaks.mjs']) {
  test('explicit GitHub CI keeps its own credential policy in '+file,()=>{
    const path=fileURLToPath(new URL('../../../'+file,import.meta.url));
    const env={PATH:process.env.PATH,CI:'true',GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'push'};
    const result=spawnSync(process.execPath,[path],{encoding:'utf8',env});
    const output=result.stdout+result.stderr;
    assert.equal(result.status,1,output);
    assert.match(output,/GITHUB_TOKEN/);
    assert.doesNotMatch(output,/GITLAB_READ_TOKEN/);
  });
}
for (const kind of ['liveness','streaks']) test('actual '+kind+' CLI consumes authenticated fixture records without a GitHub request',()=>{
  const f=fixture(kind==='streaks'?3:1);
  if(kind==='streaks') for(const p of f.pipelines) {
    p.status='failed';f.routes.get(BASE+'/pipelines/'+p.id).data.status='failed';
    f.routes.get(jobsPath(p.id)).data[0].status='failed';
  }
  const preload='Date.now=()=>'+NOW+';const routes=new Map('+JSON.stringify([...f.routes])+');'+
    "globalThis.fetch=async(url,options)=>{if(!url.startsWith('https://gitlab.com/api/v4/'))throw Error('unapproved fixture host');"+
    "const e=routes.get(url.replace('https://gitlab.com/api/v4',''));if(!e)throw Error('unknown fixture route');"+
    "const r=new Response(JSON.stringify(e.data),{status:e.status,headers:{'x-next-page':e.next,'content-type':'application/json'}});"+
    "Object.defineProperty(r,'url',{value:url});return r;};";
  const file=kind==='liveness'?'check-ci-liveness.mjs':'check-mainline-workflow-streaks.mjs';
  const path=fileURLToPath(new URL('../../../'+file,import.meta.url));
  const result=spawnSync(process.execPath,['--import','data:text/javascript;base64,'+Buffer.from(preload).toString('base64'),path],
    {encoding:'utf8',env:{PATH:process.env.PATH,CI:'true',CI_PIPELINE_SOURCE:'schedule',GITLAB_READ_TOKEN:TOKEN,GITHUB_TOKEN:'',GH_TOKEN:''}});
  assert.equal(result.status,0,result.stdout+result.stderr);
  assert.match(result.stdout,kind==='liveness'?/GitLab mutation sweep alive/:/red streak\(s\) of 3\+/);
});

function protectedMainlineFixture() {
  const f = fixture(3);
  const expected = { projectId: PID, repositoryUrl: f.project.web_url, targetBranch: MAINLINE, targetSha: HEAD };
  const branch = { name: MAINLINE, protected: true, commit: { id: HEAD } };
  const branchPath = BASE + '/repository/branches/' + MAINLINE;
  f.routes.set(BASE, f.entry(f.project));
  f.routes.set(branchPath, f.entry(branch));
  const calls = [];
  const get = request => {
    assert(Object.isFrozen(request));
    assert.deepEqual(request, { method: 'GET', url: request.url, redirect: 'error' });
    const path = request.url.replace('https://gitlab.com/api/v4', '');
    const record = f.routes.get(path);
    assert(record, 'unexpected selected mainline endpoint ' + path);
    calls.push(path);
    const page = path.match(/[?&]page=(\d+)/);
    return { status: record.status, url: record.url ?? request.url, body: JSON.stringify(record.data),
      ...(page ? { pagination: { page: Number(page[1]), nextPage: record.next ? Number(record.next) : null,
        total: record.total ?? record.data.length } } : {}) };
  };
  return { ...f, expected, branch, branchPath, get, mainlineCalls: calls };
}

async function observeProtected(f, options = {}) {
  const module = await import('../../../lib/gitlab-ci-observers.mjs');
  assert.equal(typeof module.observeGitLabProtectedMainline, 'function', 'the separately selected history reader is missing');
  return module.observeGitLabProtectedMainline({ expected: f.expected, get: f.get, now: () => NOW, ...options });
}

test('protected mainline uses both real algorithms on independently reread bounded windows', async () => {
  const f = protectedMainlineFixture();
  const result = await observeProtected(f);
  assert.equal(result.status, 'observed', JSON.stringify(result));
  assert.equal(result.liveness.state, 'alive');
  assert.equal(result.streaks.red, 0);
  assert.equal(result.streaks.unknown, 0);
  assert.equal(result.streaks.jobs, 4);
  assert.equal(result.authority, false);
  assert.equal(result.evidenceOnly, true);
  assert.deepEqual(result.subject, f.expected);
  assert(Object.isFrozen(result) && Object.isFrozen(result.subject) && Object.isFrozen(result.liveness)
    && Object.isFrozen(result.streaks));
  assert.match(result.readbackSha256, /^[a-f0-9]{64}$/);
  for (const path of [f.branchPath, listing(1), listing(1) + '&source=schedule', jobsPath(501)]) {
    assert.equal(f.mainlineCalls.filter(p => p === path).length, 2, 'exact source read and readback ' + path);
  }
  assert(!JSON.stringify(result).includes('started_at'));
});

test('red streaks and a dark sweep stay distinct actual verdicts', async () => {
  const f = protectedMainlineFixture();
  for (const p of f.pipelines) f.routes.get(jobsPath(p.id)).data[0].status = 'failed';
  const result = await observeProtected(f);
  assert.equal(result.status, 'observed');
  assert.equal(result.streaks.red, 1);
  assert.equal(result.liveness.state, 'dark');
  assert.equal(result.authority, false);
});

test('a moved protected tip, wrong project, or unqualified source never gives history credit', async () => {
  for (const change of [
    f => { f.branch.commit.id = 'b'.repeat(40); },
    f => { f.branch.protected = false; },
    f => { f.project.id++; },
    f => { f.project.visibility = 'public'; },
  ]) {
    const f = protectedMainlineFixture();
    change(f);
    const result = await observeProtected(f);
    assert.equal(result.status, 'held');
    assert.equal(result.reasonCode, 'gitlab_mainline_target_unverified');
    assert(!f.mainlineCalls.some(p => p.includes('/pipelines')));
  }
});

test('changed jobs at a retained target hold on independent selected readback', async () => {
  const f = protectedMainlineFixture();
  const path = jobsPath(501);
  const result = await observeProtected(f, { get(request) {
    if (request.url.endsWith(path) && f.mainlineCalls.includes(path)) {
      f.routes.get(path).data[0].status = 'failed';
    }
    return f.get(request);
  } });
  assert.equal(result.status, 'held');
  assert.equal(result.reasonCode, 'gitlab_mainline_readback_changed');
});

test('inconsistent totals and read-only callback refusal cannot manufacture an empty history', async () => {
  const f = protectedMainlineFixture();
  f.routes.get(listing(1)).total = 20;
  const mismatch = await observeProtected(f);
  assert.equal(mismatch.status, 'held');
  assert.equal(mismatch.reasonCode, 'gitlab_mainline_history_unverified');
  const denied = await observeProtected(protectedMainlineFixture(), { get() { throw Error('RAW-INERT-TOKEN'); } });
  assert.equal(denied.status, 'held');
  assert(!JSON.stringify(denied).includes('RAW-INERT-TOKEN'));
});
