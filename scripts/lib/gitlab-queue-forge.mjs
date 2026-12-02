/**
 * GitLab queue contract adapter, with NO built-in HTTP, Git or credential driver.
 *
 * createGitLabQueueForge({ project: { id, url }, base, primitives }) implements
 * work-queue.mjs's synchronous forge contract. Every primitive request/reply is
 * bound to that exact project; references are fully qualified Git references.
 *
 * Required injected primitives (all synchronous):
 *   readRef({project, ref}) -> {project,ref,state:'absent'} OR
 *                            {project,ref,state:'present',sha}
 *   readCommit({project,sha}) -> {project,sha,tree,parents,message,date,clock}
 *   createCommit({project,tree,parents:[parent],message}) -> same commit shape
 *   createRef({project,ref,sha}) -> write result below (expectedSha:null)
 *   compareAndSwapRef({project,ref,sha,expectedSha}) -> write result below
 * Write result: {project,ref,expectedSha,outcome:'applied',sha} OR
 *               {project,ref,expectedSha,outcome:'conflict',actualSha}.
 *
 * Only a positively reported atomic conflict maps to the queue's status 422.
 * A thrown error, malformed reply or lost response remains UNKNOWN. The existing
 * queue, not this adapter, settles a lost write by reading the original ref.
 *
 * A real driver must prove atomic create, expected-tip CAS, complete readback and
 * SERVER-assigned claim-commit dates. The `clock` field is the primitive's data
 * contract, not attestation or an admission grant. Ordinary Git committer dates
 * and GitLab's client-supplied dates cannot establish this invariant. No live
 * driver is supplied or qualified here. Tests exercise only inert primitives.
 * GitLab claim appends preserve the existing claim parent's tree. The product
 * source revision and expected ref tip are bound separately by the queue. A ref
 * write requires the issued commit's task to match the task encoded by the ref.
 * The canonical pre-push hook can check one raw SHA claim refspec when an
 * admitted Git writer supplies SG_QUEUE_CLAIM_PUSH_EXPECTED (ref, old object,
 * new object, separated by spaces; zero old object for creation) and
 * SG_QUEUE_CLAIM_PUSH_REMOTE (exact destination). The writer must establish
 * that this hook ran and verify the actual GitLab ref update and readback.
 */
import { isGitLabTimestamp } from './gitlab-timestamp.mjs';
import { types } from 'node:util';

const instances = new WeakMap();
const SHA = /^[0-9a-f]{40}$/;
const MAX_MESSAGE_BYTES = 1 << 20;
const METHODS = ['readRef', 'readCommit', 'createCommit', 'createRef', 'compareAndSwapRef'];
const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));

export class GitLabQueueForgeError extends Error {
  constructor(code, conflict = false) {
    super(`GitLab queue forge: ${code}`);
    this.name = 'GitLabQueueForgeError';
    this.code = code;
    if (conflict) this.status = 422;
  }
}
const need = (value, code) => { if (!value) throw new GitLabQueueForgeError(code); };
const oid = value => typeof value === 'string' && SHA.test(value);
function projectValue(value) {
  need(exact(value, ['id', 'url']) && Number.isSafeInteger(value.id) && value.id > 0
    && typeof value.url === 'string' && /^https:\/\/gitlab\.com(?:\/[\w][\w.-]*){2,}$/.test(value.url)
    && !value.url.includes('..'), 'invalid project');
  return Object.freeze({ id: value.id, url: value.url });
}
function baseValue(base) {
  need(typeof base === 'string' && /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/.test(base)
    && !base.startsWith('refs/') && !base.includes('..') && !base.includes('//')
    && base.split('/').every(part => part && !part.startsWith('.') && !part.endsWith('.') && !part.endsWith('.lock')),
  'invalid base branch');
  return base;
}
function claimRef(name) {
  need(typeof name === 'string' && /^queue\/claims\/(?:[0-9a-f]{2}){1,120}$/.test(name), 'invalid claim ref');
  const task = Buffer.from(name.slice('queue/claims/'.length), 'hex').toString('utf8');
  need(task.length <= 120 && /^[a-z][a-z0-9-]*:[!-~]+$/.test(task), 'invalid claim task');
  return `refs/${name}`;
}
/** Opaque instance/projection check only; this does not qualify a live driver. */
export function isGitLabQueueForge(forge, expected) {
  const bound = instances.get(forge);
  return Boolean(bound && exact(expected, ['id', 'url', 'base'])
    && bound.id === expected.id && bound.url === expected.url && bound.base === expected.base);
}

export function createGitLabQueueForge({ project, base = 'main', primitives } = {}) {
  const selected = projectValue(project), branch = baseValue(base);
  need(primitives && METHODS.every(key => typeof primitives[key] === 'function'),
    'unsupported live transport: explicit synchronous primitives required');
  // Retain methods rather than consulting a changing method table per operation.
  const methods = Object.fromEntries(METHODS.map(key => [key, primitives[key].bind(primitives)]));
  const issued = new Map();
  const matchesProject = value => exact(value, ['id', 'url']) && value.id === selected.id && value.url === selected.url;
  function invoke(method, args) {
    let reply;
    const request = Object.freeze({ project: selected, ...args });
    try { reply = methods[method](request); }
    catch { throw new GitLabQueueForgeError(`unknown ${method} outcome`); }
    if (types.isPromise(reply)) {
      // Refuse the asynchronous result without leaving its transport error unhandled.
      Promise.prototype.then.call(reply, undefined, () => {});
      throw new GitLabQueueForgeError('asynchronous primitive response unsupported');
    }
    need(reply !== null && typeof reply === 'object' && !Array.isArray(reply)
      && typeof reply.then !== 'function' && matchesProject(reply.project), `invalid ${method} project or response`);
    return reply;
  }
  function readRef(ref) {
    const r = invoke('readRef', { ref });
    need(r.ref === ref, 'ref response differs');
    if (r.state === 'absent') {
      need(exact(r, ['project', 'ref', 'state']), 'ambiguous absent ref');
      return null;
    }
    need(r.state === 'present' && exact(r, ['project', 'ref', 'state', 'sha']) && oid(r.sha), 'unknown ref state');
    return r.sha;
  }
  function commitValue(r, expectedSha, requireClock) {
    need(exact(r, ['project', 'sha', 'tree', 'parents', 'message', 'date', 'clock'])
      && oid(r.sha) && (expectedSha === undefined || r.sha === expectedSha) && oid(r.tree)
      && Array.isArray(r.parents) && r.parents.length <= 2 && r.parents.every(oid)
      && typeof r.message === 'string' && Buffer.byteLength(r.message) <= MAX_MESSAGE_BYTES,
    'invalid commit response');
    need(isGitLabTimestamp(r.date), 'invalid server date');
    need(r.clock === 'server' || (!requireClock && r.clock === 'client'), 'server-assigned claim clock required');
    return { sha: r.sha, tree: r.tree, parents: [...r.parents], message: r.message, date: r.date, clock: r.clock };
  }
  function readCommit(sha, clock = true) {
    need(oid(sha), 'invalid commit id');
    return commitValue(invoke('readCommit', { sha }), sha, clock);
  }
  function write(method, name, sha) {
    const ref = claimRef(name);
    const commit = issued.get(sha);
    need(oid(sha) && commit, 'write requires an issued claim commit');
    let claim;
    try { claim = JSON.parse(commit.message.split('\n', 1)[0]); }
    catch { throw new GitLabQueueForgeError('invalid issued claim message'); }
    need(claim && Object.hasOwn(claim, 'task') && typeof claim.task === 'string'
      && name === `queue/claims/${Buffer.from(claim.task, 'utf8').toString('hex')}`, 'issued claim task differs from ref');
    const expectedSha = method === 'createRef' ? null : commit.parents[0];
    const r = invoke(method, { ref, sha, ...(method === 'createRef' ? {} : { expectedSha }) });
    need(r.ref === ref && r.expectedSha === expectedSha, 'write response binding differs');
    if (r.outcome === 'conflict') {
      need(exact(r, ['project', 'ref', 'expectedSha', 'outcome', 'actualSha'])
        && (r.actualSha === null || oid(r.actualSha)) && r.actualSha !== expectedSha, 'ambiguous ref conflict');
      throw new GitLabQueueForgeError('atomic ref conflict', true);
    }
    need(r.outcome === 'applied' && exact(r, ['project', 'ref', 'expectedSha', 'outcome', 'sha'])
      && r.sha === sha, 'unknown write result');
    need(readRef(ref) === sha, 'write readback differs');
    return undefined;
  }
  const forge = Object.freeze({
    mainline() {
      const sha = readRef(`refs/heads/${branch}`);
      need(sha !== null, 'selected base is absent');
      const r = readCommit(sha, false);
      return { sha, tree: r.tree };
    },
    read(name) {
      const sha = readRef(claimRef(name));
      if (sha === null) return null;
      const r = readCommit(sha);
      return { sha, message: r.message, date: r.date, appendTree: r.tree };
    },
    commitDate(sha) { return readCommit(sha).date; },
    commit(message, tree, parent) {
      need(typeof message === 'string' && Buffer.byteLength(message) <= MAX_MESSAGE_BYTES
        && oid(tree) && oid(parent), 'invalid claim commit input');
      const r = commitValue(invoke('createCommit', { message, tree, parents: Object.freeze([parent]) }), undefined, true);
      need(r.sha !== parent && r.message === message && r.tree === tree
        && r.parents.length === 1 && r.parents[0] === parent, 'created commit differs');
      const reread = readCommit(r.sha);
      need(JSON.stringify(reread) === JSON.stringify(r), 'created commit readback differs');
      issued.set(r.sha, r);
      return r.sha;
    },
    createRef(name, sha) { return write('createRef', name, sha); },
    fastForward(name, sha) { return write('compareAndSwapRef', name, sha); },
  });
  instances.set(forge, Object.freeze({ ...selected, base: branch }));
  return forge;
}
