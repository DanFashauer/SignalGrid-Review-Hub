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
 *
 * A seededSlot selects one existing, private, protected branch for one new
 * work ID and exact source/task. It replaces createRef with observeClaimSlot.
 * The observer supplies project/visibility, matching branch reads around the
 * pinned seed manifest, complete effective protection, and the retained
 * fresh-work disposition for both the legacy and selected refs. Production
 * custody, administrative changes and unresolved originals across processes
 * must be checked by the admitted native driver. This adapter is update-only
 * and does not provision a slot, establish credentials or qualify a driver.
 */
import { createHash } from 'node:crypto';
import { isDeepStrictEqual, types } from "node:util";
import { gitLabTimestampNs, isGitLabTimestamp } from './gitlab-timestamp.mjs';

const instances = new WeakMap();
const vacantSlots = new WeakMap();
const originalClaims = new WeakMap();
const reviewedClaimReaders = new WeakMap();
const unreadableClaimParentTrees = new WeakMap();
const SHA = /^(?!0{40}$)[0-9a-f]{40}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const MAX_MESSAGE_BYTES = 1 << 20;
const MAX_UNVERIFIED_SLOT_COMMITS = 256;
const MAX_REVIEW_CLAIM_COMMITS = 32;
const CLAIM_SLOT_NAMESPACE = 'signalgrid-claim-slots';
const SELECTION_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const METHODS = ['readRef', 'readCommit', 'createCommit', 'createRef', 'compareAndSwapRef'];
const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
const reviewedSelectionFields = ['schema', 'projectId', 'repositoryUrl', 'workId', 'generation', 'buildAttemptId',
  'originalTargetSha', 'originalClaimSha', 'buildClaimSha', 'draftClaimSha', 'expectedClaimSha', 'holderSha256',
  'buildBindingSha256', 'mergeRequestIid', 'headSha'];
const originalKeys = ['v', 'task', 'action', 'lane', 'holder', 'model', 'leaseMin', 'state', 'pr', 'headSha', 'reviews'];
const leaseBoundKeys = [...originalKeys, 'leaseFrom', 'buildBindingSha256'];
const reviewedHold = reasonCode => Object.freeze({ status: 'held', reasonCode, evidence: null, authority: false });

export class GitLabQueueForgeError extends Error {
  constructor(code, conflict = false) {
    super(`GitLab queue forge: ${code}`);
    this.name = 'GitLabQueueForgeError';
    this.code = code;
    if (conflict) this.status = 422;
  }
}
/** A diagnostic for one advisory intake row. The corresponding claim read still throws. */
export function isGitLabUnreadableClaimParentTree(error, forge, ref) {
  const read = unreadableClaimParentTrees.get(error);
  return read !== undefined && read.forge === forge && read.ref === ref;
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

export function isGitLabSeededClaimRef(ref, workId) {
  if (typeof ref !== 'string' || typeof workId !== 'string'
    || !/^gitlab-issue:[1-9][0-9]{0,15}:[1-9][0-9]{0,14}$/.test(workId)) return false;
  const [root, heads, namespace, generation, workKey, extra] = ref.split('/');
  return root === 'refs' && heads === 'heads' && namespace === CLAIM_SLOT_NAMESPACE
    && typeof generation === 'string' && SELECTION_ID.test(generation)
    && workKey === Buffer.from(workId, 'utf8').toString('hex') && extra === undefined;
}

export function gitLabSeededClaimBinding({ project, base = 'main', seededSlot: slot }) {
  if (slot === undefined) return null;
  const selected = projectValue(project), branch = baseValue(base);
  const fields = ['namespace', 'generation', 'workId', 'attemptId', 'sourceSha', 'seedSha',
    'seedTree', 'manifestSha256', 'taskSha256', 'historySha256', 'writerId'];
  const identifier = value => typeof value === 'string' && SELECTION_ID.test(value);
  const digest = value => typeof value === 'string' && DIGEST.test(value);
  need(exact(slot, fields) && slot.namespace === CLAIM_SLOT_NAMESPACE && identifier(slot.generation)
    && identifier(slot.attemptId) && identifier(slot.writerId)
    && typeof slot.workId === 'string' && new RegExp(`^gitlab-issue:${selected.id}:[1-9][0-9]{0,14}$`).test(slot.workId)
    && oid(slot.sourceSha) && oid(slot.seedSha) && oid(slot.seedTree) && slot.sourceSha !== slot.seedSha
    && digest(slot.manifestSha256) && digest(slot.taskSha256) && digest(slot.historySha256),
  'invalid seeded claim binding');
  const workKey = Buffer.from(slot.workId, 'utf8').toString('hex');
  const ref = `refs/heads/${slot.namespace}/${slot.generation}/${workKey}`;
  need(isGitLabSeededClaimRef(ref, slot.workId) && ref !== `refs/heads/${branch}`, 'invalid seeded claim ref or base');
  return Object.freeze({ ...slot, ref, legacyRef: `refs/queue/claims/${workKey}` });
}

function verifySlotEvidence(evidence, slot, project, tip) {
  const branchMatches = branch => exact(branch, ['status', 'ref', 'sha', 'protected'])
    && branch.status === 200 && branch.protected === true && branch.ref === slot.ref && branch.sha === tip;
  need(evidence.status === 200 && evidence.visibility === 'private'
    && branchMatches(evidence.branchBefore) && branchMatches(evidence.branchAfter),
  'seeded claim branch or private project unverified');
  const { policy, history, manifest } = evidence;
  need(exact(history, ['state', 'digest', 'workId', 'attemptId', 'ref', 'legacyRef'])
    && history.state === 'fresh' && history.digest === slot.historySha256 && history.workId === slot.workId
    && history.attemptId === slot.attemptId && history.ref === slot.ref && history.legacyRef === slot.legacyRef,
  'seeded claim work history unverified');
  need(exact(policy, ['complete', 'ref', 'allEffectiveMatchingRules']) && policy.complete === true && policy.ref === slot.ref
    && Array.isArray(policy.allEffectiveMatchingRules), 'seeded claim protection inventory unverified');
  const rules = policy.allEffectiveMatchingRules;
  need(rules.every(rule => exact(rule, ['allowForcePush', 'writerIds']) && rule.allowForcePush === false
    && Array.isArray(rule.writerIds) && (rule.writerIds.length === 0
      || (rule.writerIds.length === 1 && rule.writerIds[0] === slot.writerId)))
    && rules.some(rule => rule.writerIds.length === 1), 'seeded claim writer protection differs');
  need(exact(manifest, ['status', 'commitSha', 'path', 'raw']) && manifest.status === 200
    && manifest.commitSha === slot.seedSha && manifest.path === 'claim-slot.json' && Buffer.isBuffer(manifest.raw)
    && manifest.raw.length > 0 && manifest.raw.length <= 4096
    && createHash('sha256').update(manifest.raw).digest('hex') === slot.manifestSha256, 'claim seed manifest bytes differ');
  let decoded;
  try { decoded = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifest.raw)); }
  catch { throw new GitLabQueueForgeError('invalid claim seed manifest'); }
  need(exact(decoded, ['schema', 'project', 'namespace', 'generation', 'workId', 'attemptId', 'sourceSha', 'state'])
    && exact(decoded.project, ['id', 'url']) && decoded.project.id === project.id && decoded.project.url === project.url
    && decoded.schema === 'signalgrid-claim-slot-reference/v1' && decoded.state === 'vacant'
    && ['namespace', 'generation', 'workId', 'attemptId', 'sourceSha'].every(key => decoded[key] === slot[key]),
  'claim seed manifest binding differs');
}

function messageValue(message) {
  try { return JSON.parse(message); }
  catch { throw new GitLabQueueForgeError('invalid claim slot commit message'); }
}

/** Only an observation produced by this exact adapter and logical ref represents a vacant slot. */
export function gitLabVacantClaimSlot(record, forge, name) {
  const observed = vacantSlots.get(record);
  return observed && observed.forge === forge && observed.name === name ? observed.selection : null;
}
/** Opaque instance/projection check only; this does not qualify a live driver. */
export function isGitLabQueueForge(forge, expected) {
  const bound = instances.get(forge);
  return Boolean(bound && exact(expected, ['id', 'url', 'base'])
    && bound.id === expected.id && bound.url === expected.url && bound.base === expected.base);
}

/** The immutable selected slot of this registered forge, including after its tip advances. */
export function gitLabSelectedSeededClaimSlot(forge) {
  return instances.get(forge)?.slot ?? null;
}

export function gitLabOriginalSeededClaim(record, forge, name) {
  const observed = originalClaims.get(record);
  return observed?.forge === forge && observed.name === name;
}

/** A strict caller must never fall back to the ordinary unguarded transport. */
export function gitLabSupportsGuardedClaimUpdate(forge) {
  return instances.get(forge)?.guardedClaimUpdate === true;
}

/** Inspect authenticated slot history only. The eventual mutation uses its own registered admission. */
export function inspectGitLabSeededReviewedClaim(forge, expected) {
  const inspect = reviewedClaimReaders.get(forge);
  if (!inspect) return reviewedHold('reviewed_claim_reader_unregistered');
  try { return inspect(expected); }
  catch { return reviewedHold('reviewed_claim_lineage_unverified'); }
}

export function createGitLabQueueForge({ project, base = 'main', primitives, seededSlot } = {}) {
  const selected = projectValue(project), branch = baseValue(base);
  const slot = gitLabSeededClaimBinding({ project: selected, base: branch, seededSlot });
  const required = slot ? [...METHODS.filter(key => key !== 'createRef'), 'observeClaimSlot'] : METHODS;
  need(primitives && required.every(key => typeof primitives[key] === 'function'),
    'unsupported live transport: explicit synchronous primitives required');
  // Retain methods rather than consulting a changing method table per operation.
  const methods = Object.fromEntries(required.map(key => [key, primitives[key].bind(primitives)]));
  const guardedClaimUpdate = typeof primitives.compareAndSwapRefGuarded === 'function';
  if (guardedClaimUpdate) methods.compareAndSwapRefGuarded = primitives.compareAndSwapRefGuarded.bind(primitives);
  const issued = new Map();
  const anchoredCommits = new Set();
  let vacancyConsumed = false, pending = null, firstIssuanceStarted = false;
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
  function commitValue(r, expectedSha, requireClock, claimRefName) {
    const exactCommit = exact(r, ['project', 'sha', 'tree', 'parents', 'message', 'date', 'clock'])
      && oid(r.sha) && (expectedSha === undefined || r.sha === expectedSha)
      && Array.isArray(r.parents) && r.parents.every(oid)
      && typeof r.message === 'string' && Buffer.byteLength(r.message) <= MAX_MESSAGE_BYTES;
    const treeIsReadable = exactCommit && oid(r.tree);
    if (claimRefName !== undefined && exactCommit && !treeIsReadable
        && isGitLabTimestamp(r.date) && r.clock === 'server') {
      // This read selected a positive ref and an exact project-bound commit. Only its tree is unreadable.
      const error = new GitLabQueueForgeError('invalid commit response');
      unreadableClaimParentTrees.set(error, { forge, ref: claimRefName });
      throw error;
    }
    need(treeIsReadable, 'invalid commit response');
    need(isGitLabTimestamp(r.date), 'invalid server date');
    need(r.clock === 'server' || (!requireClock && r.clock === 'client'), 'server-assigned claim clock required');
    return { sha: r.sha, tree: r.tree, parents: [...r.parents], message: r.message, date: r.date, clock: r.clock };
  }
  function readCommit(sha, clock = true, claimRefName) {
    need(oid(sha), 'invalid commit id');
    return commitValue(invoke('readCommit', { sha }), sha, clock, claimRefName);
  }
  function physicalRef(name) {
    const legacy = claimRef(name);
    if (!slot) return legacy;
    need(legacy === slot.legacyRef, 'task is outside the selected claim slot');
    return slot.ref;
  }
  function verifySlotLineage(tip) {
    let current = tip;
    const verified = new Set();
    while (!anchoredCommits.has(current.sha)) {
      const body = messageValue(current.message);
      const parent = current.parents[0];
      need(verified.size < MAX_UNVERIFIED_SLOT_COMMITS && !verified.has(current.sha)
        && current.parents.length === 1 && current.tree === slot.seedTree
        && body?.v === 2 && body.task === slot.workId && !Object.hasOwn(body, 'route'),
      'claim slot lineage differs');
      verified.add(current.sha);
      if (parent === slot.seedSha) {
        need(body.state === 'claimed', 'seed child is not a first claim');
        break;
      }
      current = readCommit(parent);
    }
    for (const sha of verified) anchoredCommits.add(sha);
  }
  // The observer supplies fresh normalized GitLab observations and sealed
  // fresh-work/legacy exclusion evidence from the admitted custodian. Missing
  // history or policy, including a hidden branch, is held. Across processes the
  // native writer must enforce the durable original-operation journal.
  function readSlot() {
    const sha = readRef(slot.ref);
    if (sha !== slot.seedSha) vacancyConsumed = true;
    need(sha !== null, 'selected claim slot is unreadable');
    verifySlotEvidence(invoke('observeClaimSlot', { slot, tip: sha }), slot, selected, sha);
    const after = readRef(slot.ref);
    if (after !== sha) vacancyConsumed = true;
    need(after === sha, 'selected claim slot moved during observation');
    if (sha === slot.seedSha) {
      need(!vacancyConsumed && pending === null, 'previous claim slot outcome remains held');
    }
    const record = readCommit(sha, sha !== slot.seedSha);
    need(record.tree === slot.seedTree, 'claim slot tree changed');
    if (sha !== slot.seedSha) verifySlotLineage(record);
    if (pending !== null) {
      need(sha === pending, 'previous claim slot outcome remains held');
      pending = null;
    }
    return record;
  }

  function inspectReviewedClaim(expected) {
    if (!expected || typeof expected !== 'object' || types.isProxy(expected)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(expected))
      || Reflect.ownKeys(expected).length !== reviewedSelectionFields.length) {
      return reviewedHold('reviewed_claim_selection_invalid');
    }
    const fields = Object.getOwnPropertyDescriptors(expected);
    if (!reviewedSelectionFields.every(key => fields[key]?.enumerable && Object.hasOwn(fields[key], 'value'))) {
      return reviewedHold('reviewed_claim_selection_invalid');
    }
    const request = Object.freeze(Object.fromEntries(reviewedSelectionFields.map(key => [key, fields[key].value])));
    const { workId, originalClaimSha, buildClaimSha, draftClaimSha, expectedClaimSha } = request;
    const claims = [originalClaimSha, buildClaimSha, draftClaimSha, expectedClaimSha];
    if (request.schema !== 'signalgrid-gitlab-reviewed-claim-selection/v1' || branch !== 'SignalGrid_Alpha'
      || request.projectId !== selected.id || request.repositoryUrl !== selected.url
      || workId !== slot.workId || request.generation !== slot.generation || request.buildAttemptId !== slot.attemptId
      || request.originalTargetSha !== slot.sourceSha || ![...claims, request.headSha].every(oid)
      || new Set([slot.seedSha, ...claims]).size !== claims.length + 1 || request.headSha === slot.sourceSha
      || ![request.holderSha256, request.buildBindingSha256].every(value => typeof value === 'string' && DIGEST.test(value))
      || !Number.isSafeInteger(request.mergeRequestIid) || request.mergeRequestIid < 1) {
      return reviewedHold('reviewed_claim_selection_invalid');
    }

    function exactParent(record, parent) {
      return record.tree === slot.seedTree && record.parents.length === 1 && record.parents[0] === parent;
    }
    function validChronology(parent, child) {
      const before = gitLabTimestampNs(parent.date), after = gitLabTimestampNs(child.date);
      return before !== null && after !== null && before <= after;
    }
    const tip = readSlot();
    if (tip.sha !== expectedClaimSha) return reviewedHold('reviewed_claim_tip_changed');
    const original = readCommit(originalClaimSha), built = readCommit(buildClaimSha), draft = readCommit(draftClaimSha);
    if (!exactParent(original, slot.seedSha) || !exactParent(built, originalClaimSha) || !exactParent(draft, buildClaimSha)
      || !validChronology(original, built) || !validChronology(built, draft)) {
      return reviewedHold('reviewed_claim_lineage_unverified');
    }

    const originalBody = messageValue(original.message);
    const { leaseMin } = originalBody ?? {};
    const initial = { v: 2, task: workId, action: null, lane: 'mac-brain', holder: request.holderSha256, model: null,
      leaseMin, state: 'claimed', pr: null, headSha: null, reviews: {} };
    const builtBody = { ...initial, state: 'built', leaseFrom: originalClaimSha, buildBindingSha256: request.buildBindingSha256 };
    const draftBody = { ...builtBody, state: 'pr', pr: request.mergeRequestIid, headSha: request.headSha };
    if (!Number.isSafeInteger(leaseMin) || leaseMin < 5 || leaseMin > 720 || !isDeepStrictEqual(originalBody, initial)
      || !isDeepStrictEqual(messageValue(built.message), builtBody) || !isDeepStrictEqual(messageValue(draft.message), draftBody)) {
      return reviewedHold('reviewed_claim_lineage_unverified');
    }

    const lanes = ['codex', 'cloud-claude'];
    function reviews(record) {
      const body = messageValue(record.message);
      if (!exact(body, leaseBoundKeys) || !isDeepStrictEqual({ ...body, reviews: {} }, draftBody)
        || !body.reviews || typeof body.reviews !== 'object' || Array.isArray(body.reviews)) return null;
      const names = Object.keys(body.reviews);
      const review = { pr: request.mergeRequestIid, headSha: request.headSha };
      return names.every(lane => lanes.includes(lane) && isDeepStrictEqual(body.reviews[lane], review))
        ? names : null;
    }
    let child = tip, currentReviews = reviews(tip), reviewCommitCount = 0;
    if (currentReviews?.length !== lanes.length) return reviewedHold('reviewed_claim_reviews_unverified');
    while (child.sha !== draftClaimSha) {
      if (++reviewCommitCount > MAX_REVIEW_CLAIM_COMMITS || child.tree !== slot.seedTree || child.parents.length !== 1) {
        return reviewedHold('reviewed_claim_lineage_unverified');
      }
      const parent = readCommit(child.parents[0]);
      const priorReviews = reviews(parent);
      if (!priorReviews || !validChronology(parent, child) || currentReviews.length - priorReviews.length > 1
        || !priorReviews.every(lane => currentReviews.includes(lane))) return reviewedHold('reviewed_claim_reviews_unverified');
      currentReviews = priorReviews;
      child = parent;
    }
    if (!isDeepStrictEqual(child, draft)
      || ![original, built, draft].every(record => isDeepStrictEqual(readCommit(record.sha), record))
      || !isDeepStrictEqual(readSlot(), tip)) {
      return reviewedHold('reviewed_claim_tip_changed');
    }
    return Object.freeze({ status: 'observed', reasonCode: null, authority: false, evidence: Object.freeze({
      ...request, slotRef: slot.ref, leaseDate: original.date, leaseMin, reviewCommitCount,
    }) });
  }
  function write(method, name, sha, guard) {
    need(guard === undefined || (method === 'compareAndSwapRef' && guardedClaimUpdate
      && exact(guard, ['beforeWrite']) && typeof guard.beforeWrite === 'function'), 'guarded claim update is unavailable');
    const ref = physicalRef(name);
    need(!slot || method === 'compareAndSwapRef', 'selected claim slot is update-only');
    const commit = issued.get(sha);
    need(oid(sha) && commit, 'write requires an issued claim commit');
    let claim;
    try { claim = JSON.parse(commit.message.split('\n', 1)[0]); }
    catch { throw new GitLabQueueForgeError('invalid issued claim message'); }
    need(claim && Object.hasOwn(claim, 'task') && typeof claim.task === 'string'
      && name === `queue/claims/${Buffer.from(claim.task, 'utf8').toString('hex')}`, 'issued claim task differs from ref');
    const expectedSha = method === 'createRef' ? null : commit.parents[0];
    if (slot) {
      need(readSlot().sha === expectedSha, 'selected claim slot moved before update');
      if (expectedSha === slot.seedSha) {
        need(readRef(`refs/heads/${branch}`) === slot.sourceSha, 'selected source advanced before update');
      }
      pending = sha;
    }
    let r;
    if (guard === undefined) {
      r = invoke(method, { ref, sha, ...(method === 'createRef' ? {} : { expectedSha }) });
    } else {
      let open = true, checked = false, admitted = false;
      const beforeWrite = () => {
        if (!open || checked) {
          admitted = false;
          return false;
        }
        checked = true;
        admitted = guard.beforeWrite() === true;
        return admitted;
      };
      try { r = invoke('compareAndSwapRefGuarded', { ref, sha, expectedSha, beforeWrite }); }
      finally { open = false; }  // Retained callbacks cannot admit a later request.
      need(admitted, 'provider did not admit the guarded claim update');
    }
    need(r.ref === ref && r.expectedSha === expectedSha, 'write response binding differs');
    if (r.outcome === 'conflict') {
      need(exact(r, ['project', 'ref', 'expectedSha', 'outcome', 'actualSha'])
        && (r.actualSha === null || oid(r.actualSha)) && r.actualSha !== expectedSha, 'ambiguous ref conflict');
      if (slot) {
        vacancyConsumed = true;
        pending = null;
      }
      throw new GitLabQueueForgeError('atomic ref conflict', true);
    }
    need(r.outcome === 'applied' && exact(r, ['project', 'ref', 'expectedSha', 'outcome', 'sha'])
      && r.sha === sha, 'unknown write result');
    need((slot ? readSlot().sha : readRef(ref)) === sha, 'write readback differs');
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
      const ref = physicalRef(name);
      if (slot) {
        const r = readSlot();
        if (r.sha !== slot.seedSha) {
          const record = { sha: r.sha, message: r.message, date: r.date, appendTree: r.tree };
          if (r.parents.length === 1 && r.parents[0] === slot.seedSha) originalClaims.set(record, { forge, name });
          return record;
        }
        need(!firstIssuanceStarted, 'first claim issuance already attempted');
        const vacant = Object.freeze({ sha: r.sha, appendTree: r.tree });
        vacantSlots.set(vacant, { forge, name, selection: slot });
        return vacant;
      }
      const sha = readRef(ref);
      if (sha === null) return null;
      const r = readCommit(sha, true, name);
      return { sha, message: r.message, date: r.date, appendTree: r.tree };
    },
    commitDate(sha) { return readCommit(sha).date; },
    commit(message, tree, parent) {
      need(typeof message === 'string' && Buffer.byteLength(message) <= MAX_MESSAGE_BYTES
        && oid(tree) && oid(parent), 'invalid claim commit input');
      if (slot) {
        const body = messageValue(message);
        need(body?.task === slot.workId && body.v === 2 && !Object.hasOwn(body, 'route')
          && tree === slot.seedTree && readSlot().sha === parent, 'claim commit differs from selected slot');
        if (parent === slot.seedSha) {
          need(!firstIssuanceStarted && body.state === 'claimed' && readRef(`refs/heads/${branch}`) === slot.sourceSha,
            'first claim or selected source differs');
          firstIssuanceStarted = true;
        }
      }
      const r = commitValue(invoke('createCommit', { message, tree, parents: Object.freeze([parent]) }), undefined, true);
      need(r.sha !== parent && r.message === message && r.tree === tree
        && r.parents.length === 1 && r.parents[0] === parent, 'created commit differs');
      const reread = readCommit(r.sha);
      need(JSON.stringify(reread) === JSON.stringify(r), 'created commit readback differs');
      issued.set(r.sha, r);
      return r.sha;
    },
    createRef(name, sha) { return write('createRef', name, sha); },
    fastForward(name, sha, guard) { return write('compareAndSwapRef', name, sha, guard); },
  });
  instances.set(forge, Object.freeze({ ...selected, base: branch, slot, guardedClaimUpdate }));
  if (slot) reviewedClaimReaders.set(forge, inspectReviewedClaim);
  return forge;
}
