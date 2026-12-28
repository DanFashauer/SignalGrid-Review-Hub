// Read-only CI observations for the owner-selected canonical GitLab project.
// These are liveness/streak gates, never merge, claim or publication authority.
import { createHash } from "node:crypto";
import { types } from "node:util";
import { clockVerdictsBlock } from "./clock-gate-scope.mjs";
import { isGitLabTimestamp } from "./gitlab-timestamp.mjs";
export const PROJECT_PATH = 'DanFashauer/signalgrid-review-hub';
export const MAINLINE = 'SignalGrid_Alpha';
export const SWEEP_PREFIX = 'Daily mutation sweep';
const SWEEP_NAMES = Array.from({ length: 4 }, (_, index) => SWEEP_PREFIX + ' ' + (index + 1) + '/4');
const ORIGIN = 'https://gitlab.com';
const TERMINAL = new Set(['success', 'failed', 'canceled', 'skipped']);
const ACTIVE = new Set(['created', 'waiting_for_resource', 'preparing', 'pending', 'running', 'manual', 'scheduled', 'canceling']);
const SOURCES = new Set(['push', 'schedule', 'web']);
const id = x => Number.isSafeInteger(x) && x > 0;
const credential = x => typeof x === 'string' && x.length > 0 && x.length <= 4096 && !/[\x00-\x20\x7f]/.test(x);
const sha = x => typeof x === 'string' && /^(?!0{40}$)[0-9a-f]{40}$/.test(x);
const label = x => typeof x === 'string' && x.length > 0 && x.length <= 512 && x === x.trim() && !/[\x00-\x1f\x7f]/.test(x);
const timestampMs = value => isGitLabTimestamp(value) ? Date.parse(value) : null;
const nanosecondsBelowMillisecond = value => Number((/\.(\d+)/.exec(value)?.[1] ?? '').padEnd(9, '0').slice(3));
const refuse = message => { throw new Error(message); };
const isCi = env => Boolean(env.CI || env.GITLAB_CI || env.GITHUB_ACTIONS);
const detailUrl = (type, value) => ORIGIN + '/' + PROJECT_PATH + '/-/' + type + '/' + value;
const maxResponseBytes = 2 * 1024 * 1024;

/** Bounded, authenticated GETs only. No redirect, retry, token fallback or body logging. */
export async function collectGitLabCi({ token, fetchImpl = globalThis.fetch, limit = 10, scheduledOnly = false } = {}) {
  if (!credential(token))
    refuse('GITLAB_READ_TOKEN is missing or malformed');
  if (typeof fetchImpl !== 'function' || !Number.isInteger(limit) || limit < 1 || limit > 10 || typeof scheduledOnly !== 'boolean')
    refuse('invalid GitLab observation bounds');
  async function get(path, list = false) {
    const url = ORIGIN + '/api/v4' + path;
    let response;
    try {
      response = await fetchImpl(url, { method: 'GET', redirect: 'error',
        signal: AbortSignal.timeout(10000), headers: { 'PRIVATE-TOKEN': token, Accept: 'application/json' } });
    } catch { refuse('GitLab GET failed; no response was verified'); }
    if (!response || response.status !== 200 || response.redirected !== false || response.url !== url)
      refuse('GitLab GET was not an exact authenticated HTTP 200 response');
    let data;
    try {
      const reader = response.body.getReader(), chunks = [];
      let bytes = 0;
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > maxResponseBytes) { await reader.cancel(); throw new Error('size'); }
        chunks.push(part.value);
      }
      const all = new Uint8Array(bytes);
      let offset = 0;
      for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.byteLength; }
      data = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(all));
    } catch { refuse('GitLab JSON response could not be read within the 2MiB bound'); }
    const next = list ? response.headers?.get('x-next-page') : '';
    if (list && (typeof next !== 'string' || !/^(?:|[1-9]\d*)$/.test(next) || !Array.isArray(data) || data.length > 100))
      refuse('GitLab list or pagination receipt is unverified');
    return { data, next };
  }
  return collectGitLabCiWindow(get, { limit, scheduledOnly });
}

async function collectGitLabCiWindow(read, { limit, scheduledOnly, selectedProject }) {
  let requests = 0;
  function get(path, list = false) {
    if (++requests > 64) refuse('GitLab read budget exhausted');
    return read(path, list);
  }
  const project = selectedProject ?? (await get('/projects/' + encodeURIComponent(PROJECT_PATH))).data;
  if (!id(project?.id) || project.path_with_namespace !== PROJECT_PATH ||
    project.web_url !== ORIGIN + '/' + PROJECT_PATH || project.visibility !== 'private')
    refuse('GitLab project identity/privacy binding failed');
  const base = '/projects/' + project.id;
  const selected = [], seen = new Set();
  let priorId = Infinity, windowComplete = false;
  for (let page = 1; page <= 3; page++) {
    const sourceFilter = scheduledOnly ? '&source=schedule' : '';
    const { data, next } = await get(base + '/pipelines?ref=' + MAINLINE + '&order_by=id&sort=desc&per_page=100&page=' + page + sourceFilter, true);
    if (next && next !== String(page + 1)) refuse('GitLab pipeline pagination is discontinuous');
    if (data.length === 0 && next) refuse('GitLab empty pipeline page claims a continuation');
    for (const p of data) {
      if (!id(p?.id) || seen.has(p.id) || p.id >= priorId || !sha(p.sha) || p.ref !== MAINLINE ||
        !label(p.source) || (scheduledOnly && p.source !== 'schedule') || ![...TERMINAL, ...ACTIVE].includes(p.status) ||
        p.project_id !== undefined && p.project_id !== project.id)
        refuse('GitLab pipeline inventory is ambiguous or bound to another source');
      seen.add(p.id); priorId = p.id;
      if (selected.length < limit && TERMINAL.has(p.status) && SOURCES.has(p.source)) selected.push(p);
    }
    if (selected.length === limit || next === '') { windowComplete = true; break; }
  }
  if (!windowComplete || selected.length === 0) refuse('GitLab completed mainline pipeline window is unverified or empty');
  const pipelines = [];
  for (const p of selected) {
    const full = (await get(base + '/pipelines/' + p.id)).data;
    if (full?.id !== p.id || full.project_id !== project.id || full.sha !== p.sha || full.ref !== MAINLINE ||
      full.source !== p.source || full.status !== p.status)
      refuse('GitLab pipeline detail changed or failed exact inventory binding');
    const jobs = [], jobIds = new Set();
    let complete = false;
    for (let page = 1; page <= 3; page++) {
      const { data, next } = await get(base + '/pipelines/' + p.id + '/jobs?include_retried=true&per_page=100&page=' + page, true);
      if (next && next !== String(page + 1)) refuse('GitLab job pagination is discontinuous');
      if (data.length === 0 && next) refuse('GitLab empty job page claims a continuation');
      for (const job of data) {
        if (!id(job?.id) || jobIds.has(job.id) || !label(job.name) || typeof job.allow_failure !== 'boolean' ||
          ![...TERMINAL, ...ACTIVE].includes(job.status) ||
          job.commit?.id !== p.sha || job.pipeline?.id !== p.id || job.pipeline?.project_id !== project.id ||
          job.pipeline?.sha !== p.sha || job.pipeline?.ref !== MAINLINE)
          refuse('GitLab job identity/state binding failed');
        if (job.status === 'success') {
          const started = timestampMs(job.started_at);
          const finished = timestampMs(job.finished_at);
          if (!Number.isFinite(started) || !Number.isFinite(finished) || finished < started
            || (finished === started && nanosecondsBelowMillisecond(job.finished_at) < nanosecondsBelowMillisecond(job.started_at)))
            refuse('GitLab successful job lacks a valid execution interval');
        }
        jobIds.add(job.id); jobs.push(job);
      }
      if (next === '') { complete = true; break; }
    }
    if (!complete || jobs.length === 0) refuse('GitLab job inventory is incomplete or empty');
    // Retain all attempts, but only the latest attempt per exact name is judged.
    const latest = new Map();
    for (const j of jobs) if (!latest.has(j.name) || latest.get(j.name).id < j.id) latest.set(j.name, j);
    pipelines.push({ ...full, jobs, latestJobs: [...latest.values()] });
  }
  return { projectId: project.id, branch: MAINLINE, pipelines, requests,
    inventoryScope: scheduledOnly ? 'bounded newest completed scheduled mainline pipeline window'
      : 'bounded newest completed mainline pipeline window; not whole-project indexing',
    evidenceOnly: true, authority: false };
}

const exact = (value, keys) => value && typeof value === 'object' && !types.isProxy(value)
  && [null, Object.prototype].includes(Object.getPrototypeOf(value)) && Reflect.ownKeys(value).length === keys.length
  && keys.every(key => {
    const property = Object.getOwnPropertyDescriptor(value, key);
    return property?.enumerable && Object.hasOwn(property, 'value');
  });
const digest = value => createHash('sha256').update(value).digest('hex');

/**
 * Separate, explicitly selected history input for native qualification. The
 * caller's registered transport owns authentication and timeouts. The MR
 * detail reader alone does not provide either mainline window.
 */
export async function observeGitLabProtectedMainline(options = {}) {
  const schema = 'signalgrid-gitlab-mainline-ci-observation/v1';
  const held = reasonCode => Object.freeze({ schema, status: 'held', reasonCode, evidenceOnly: true, authority: false });
  let phase = 'gitlab_mainline_selection_invalid';
  try {
    const withClock = exact(options, ['expected', 'get', 'now']);
    if (!withClock && !exact(options, ['expected', 'get'])) return held(phase);
    const { expected, get, now = Date.now } = options;
    if (!exact(expected, ['projectId', 'repositoryUrl', 'targetBranch', 'targetSha']) || !id(expected.projectId)
      || expected.repositoryUrl !== ORIGIN + '/' + PROJECT_PATH || expected.targetBranch !== MAINLINE
      || !sha(expected.targetSha) || typeof get !== 'function' || types.isProxy(get)
      || typeof now !== 'function' || types.isProxy(now)) return held(phase);
    const subject = Object.freeze({ ...expected });
    const base = '/projects/' + subject.projectId;
    const branchPath = base + '/repository/branches/' + MAINLINE;
    const records = new Map(), pages = new Map();

    async function packet(path, list) {
      const url = ORIGIN + '/api/v4' + path;
      const reply = await get(Object.freeze({ method: 'GET', url, redirect: 'error' }));
      const fields = ['status', 'url', 'body'];
      if (list) fields.push('pagination');
      if (!exact(reply, fields) || reply.status !== 200 || reply.url !== url || typeof reply.body !== 'string'
        || reply.body.length > maxResponseBytes || Buffer.byteLength(reply.body, 'utf8') > maxResponseBytes) refuse(phase);
      const { body } = reply;
      const data = JSON.parse(body);
      let pagination = null;
      if (list) {
        const requested = /[?&]page=([1-9][0-9]*)/.exec(path);
        const page = Number(requested?.[1]);
        if (!exact(reply.pagination, ['page', 'nextPage', 'total'])) refuse(phase);
        pagination = { ...reply.pagination };
        if (!requested || !Array.isArray(data) || data.length > 100 || pagination.page !== page
          || !Number.isSafeInteger(pagination.total) || pagination.total < data.length
          || (pagination.nextPage !== null && pagination.nextPage !== page + 1)) refuse(phase);
      }
      return { data, next: pagination?.nextPage == null ? '' : String(pagination.nextPage), pagination, list,
        sha256: digest(JSON.stringify([body, pagination?.page, pagination?.nextPage, pagination?.total])) };
    }

    async function read(path, list = false) {
      const known = records.get(path);
      if (known) return known;
      const result = await packet(path, list);
      if (list) {
        const key = path.replace(/([?&]page=)[1-9][0-9]*/, '$1');
        const { page, total, nextPage } = result.pagination;
        const previous = pages.get(key);
        // A second window may consume the same already validated endpoint.
        // Count each distinct page once and compare its server total to the
        // exact observed length before treating the page as terminal.
        const seen = (page - 1) * 100 + result.data.length;
        if ((page !== 1 && (!previous || previous.next !== page || previous.total !== total))
          || (result.next ? result.data.length !== 100 || seen >= total : seen !== total)) refuse(phase);
        pages.set(key, { total, next: nextPage });
      }
      records.set(path, result);
      return result;
    }

    function verifyTarget(project, branch) {
      if (project?.id !== subject.projectId || project.web_url !== subject.repositoryUrl || project.visibility !== 'private'
        || project.path_with_namespace !== PROJECT_PATH || branch?.name !== MAINLINE || branch.protected !== true
        || branch.commit?.id !== subject.targetSha) refuse(phase);
    }
    phase = 'gitlab_mainline_target_unverified';
    const project = (await read(base)).data;
    verifyTarget(project, (await read(branchPath)).data);
    phase = 'gitlab_mainline_history_unverified';
    const scheduled = await collectGitLabCiWindow(read, { limit: 10, scheduledOnly: true, selectedProject: project });
    const general = await collectGitLabCiWindow(read, { limit: 10, scheduledOnly: false, selectedProject: project });
    phase = 'gitlab_mainline_readback_changed';
    // Read back only the endpoints selected by the two bounded traversals,
    // without restarting or expanding either traversal.
    for (const [path, prior] of records) {
      if (path === branchPath || path === base) continue;
      if ((await packet(path, prior.list)).sha256 !== prior.sha256) refuse(phase);
    }
    const finalProject = await packet(base, false);
    const finalBranch = await packet(branchPath, false);
    verifyTarget(finalProject.data, finalBranch.data);
    if (finalProject.sha256 !== records.get(base).sha256 || finalBranch.sha256 !== records.get(branchPath).sha256) refuse(phase);

    phase = 'gitlab_mainline_history_unverified';
    const nowMs = now();
    if (!Number.isSafeInteger(nowMs) || nowMs < 0) refuse(phase);
    const liveness = Object.freeze(observeGitLabLiveness(scheduled, nowMs));
    const exactTipLiveness = Object.freeze(observeGitLabLiveness({
      ...scheduled, pipelines: scheduled.pipelines.filter(pipeline => pipeline.sha === subject.targetSha),
    }, nowMs));
    const rows = observeGitLabStreaks(general);
    const streaks = Object.freeze({ jobs: rows.length, red: rows.filter(row => row.streak).length,
      unknown: rows.filter(row => row.unknown !== null).length });
    return Object.freeze({ schema, status: 'observed', reasonCode: null, subject, observedAt: new Date(nowMs).toISOString(),
      readbackSha256: digest(JSON.stringify([...records].map(([path, value]) => [path, value.sha256]))),
      liveness, exactTipLiveness, streaks, evidenceOnly: true, authority: false });
  } catch {
    return held(phase);
  }
}

export function observeGitLabLiveness(snapshot, nowMs) {
  if (!Number.isFinite(nowMs)) refuse('GitLab observation clock is unverified');
  let newest = null, completeObserved = false;
  for (const p of snapshot.pipelines) {
    if (p.source !== 'schedule') continue;
    const sweep = SWEEP_NAMES.map(name => p.latestJobs.find(job => job.name === name));
    if (sweep.some(job => !job)) continue;
    completeObserved = true;
    if (sweep.some(job => job.status !== 'success' || job.allow_failure !== false)) continue;
    for (const j of sweep) {
      const completed = timestampMs(j.finished_at);
      if (!Number.isFinite(completed) || completed > nowMs) refuse('GitLab sweep completion time is unverified or in the future');
      if (!newest || completed > newest.completed) newest = { completed, jobId: j.id, pipelineId: p.id, sha: p.sha };
    }
  }
  if (!completeObserved) return { state: 'unverified', reason: 'no complete scheduled mutation sweep in the observed window' };
  if (!newest) return { state: 'dark', reason: 'no successful required mutation-sweep attempt in the observed window' };
  const ageHours = (nowMs - newest.completed) / 3600000;
  return { state: ageHours <= 48 ? 'alive' : 'dark', ageHours, ...newest,
    url: detailUrl('jobs', newest.jobId), authority: false };
}

export function observeGitLabStreaks(snapshot) {
  const names = [...new Set(snapshot.pipelines.flatMap(p => p.latestJobs.map(j => j.name)))].sort();
  return names.map(name => {
    // On the selected branch, the schedule runs the sweep and web runs smoke.
    // A different pipeline kind cannot add or erase a run for either job.
    let source = null;
    if (SWEEP_NAMES.includes(name)) source = 'schedule';
    if (name === 'review-hub-smoke') source = 'web';
    const history = source ? snapshot.pipelines.filter(p => p.source === source) : snapshot.pipelines;
    let red = 0, unknown = history.length ? null : 'not_observed';
    for (const p of history) {
      const j = p.latestJobs.find(j => j.name === name);
      if (!j) { unknown = 'not_observed'; break; }
      if (j.status === 'canceled' || j.status === 'skipped') continue;
      if (j.status !== 'failed') { if (j.status !== 'success') unknown = j.status; break; }
      red++;
    }
    return { name, red, streak: red >= 3, unknown, authority: false };
  });
}

/** Existing CLI entrypoints consume this result; no JSON field grants authority. */
export async function runGitLabCiObserver(kind, { env = process.env, fetchImpl = globalThis.fetch,
  now = Date.now, log = console.log, clockBlocks = clockVerdictsBlock(env) } = {}) {
  if (!['liveness', 'streaks'].includes(kind)) throw new Error('unknown CI observer');
  if (typeof clockBlocks !== 'boolean' || clockBlocks !== clockVerdictsBlock(env)) {
    log('FAILED — GitLab observer clock scope does not match the active provider policy');
    return 1;
  }
  const inCi = isCi(env), token = env.GITLAB_READ_TOKEN;
  if (!credential(token)) {
    // An absent token off CI is a check that did not run (SKIPPED, never a pass); a malformed one is a read that failed.
    log((inCi ? 'FAILED' : !token ? 'SKIPPED' : 'REPORTED — could not read') +
      ' — GitLab CI observer requires GITLAB_READ_TOKEN; no GitHub or job-token fallback');
    return inCi ? 1 : 0;
  }
  try {
    const snapshot = await collectGitLabCi({ token, fetchImpl, scheduledOnly: kind === 'liveness' });
    if (kind === 'streaks') {
      const rows = observeGitLabStreaks(snapshot);
      for (const row of rows) log(JSON.stringify(row));
      const red = rows.filter(row => row.streak).length;
      const unknown = rows.filter(row => row.unknown !== null).length;
      if (unknown) log('REPORTED — could not read a complete historical verdict for ' + unknown + ' observed job name(s)');
      if (red) log(red + ' red streak(s) of 3+ on ' + MAINLINE + ' — REPORTED, not fatal');
      else if (!unknown) log('GitLab observed job window: no red streak');
      return 0;
    }
    const verdict = observeGitLabLiveness(snapshot, now());
    if (verdict.state !== 'alive') {
      const block = clockBlocks;
      log((block ? 'FAILED' : verdict.state === 'unverified' ? 'REPORTED — could not read' : 'REPORTED') + ' — GitLab mutation-sweep liveness ' +
        verdict.state + ': ' + (verdict.reason ?? 'last completion exceeds 48h'));
      return block ? 1 : 0;
    }
    log('GitLab mutation sweep alive: ' + verdict.ageHours.toFixed(1) + 'h; ' + verdict.url);
    return 0;
  } catch (error) {
    const block = inCi && kind === 'streaks' || clockBlocks;
    // Collector errors are fixed public-safe messages; never print API bodies/tokens.
    log((block ? 'FAILED' : 'REPORTED — could not read') + ' — ' + error.message);
    return block ? 1 : 0;
  }
}
