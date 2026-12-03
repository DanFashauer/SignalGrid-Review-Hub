/**
 * Positive-present claim append composition; no built-in network or create path.
 *
 * readClaim({projectUrl, taskId}) must independently advertise the selected ref
 * using gitlab-git-read's exact result shape. pushExactTip receives one frozen
 * {projectUrl, taskId, ref, expectedSha, sha} request. Its transport must bind the
 * canonical pre-push hook, exact destination and prior object, one non-force raw
 * SHA refspec, bounded output and normal process closure. This module does not
 * qualify a transport, establish commit/server-clock provenance or grant a run.
 * A registered seeded writer may supply its already selected physical claim ref.
 *
 * Both primitives are synchronous. A thrown/lost push response is settled only
 * by a fresh independent advertisement of our candidate. Missing/hidden refs,
 * other tips and transport errors stay unknown; none yields absence or 422.
 */
import { types } from 'node:util';
import { refName, validTaskId } from '../work-queue.mjs';
import { isGitLabSeededClaimRef } from './gitlab-queue-forge.mjs';

const oid = value => typeof value === 'string' && value.length === 40 && /^(?!0{40}$)[0-9a-f]{40}$/.test(value);
const unknown = reason => ({ ok: false, reason });
function synchronous(value) {
  if (types.isPromise(value)) {
    Promise.prototype.then.call(value, undefined, () => {});
    return false;
  }
  return typeof value?.then !== 'function';
}

export function appendGitLabGitClaim({ projectUrl, taskId, expectedSha, sha, readClaim, pushExactTip, seededRef } = {}) {
  const project = typeof projectUrl === 'string' && /^https:\/\/gitlab\.com(?:\/[\w][\w.-]*){2,}$/.exec(projectUrl);
  if (!project || project[0] !== projectUrl || projectUrl.includes('..') || !validTaskId(taskId)
    || (seededRef !== undefined && !isGitLabSeededClaimRef(seededRef, taskId))
    || !oid(expectedSha) || !oid(sha) || sha === expectedSha
    || typeof readClaim !== 'function' || typeof pushExactTip !== 'function') return unknown('invalid_selection');
  const ref = seededRef ?? `refs/${refName(taskId)}`;
  const selection = Object.freeze({ projectUrl, taskId });
  function readTip() {
    try {
      const reply = readClaim(selection);
      if (!synchronous(reply) || !reply || typeof reply !== 'object' || Array.isArray(reply)
        || Object.keys(reply).length !== 3 || !['ok', 'ref', 'sha'].every(key => Object.hasOwn(reply, key))
        || reply.ok !== true || reply.ref !== ref || !oid(reply.sha)) return null;
      return reply.sha;
    } catch { return null; }
  }
  const prior = readTip();
  if (prior === null) return unknown('prior_tip_unverified');
  if (prior !== expectedSha) return unknown('prior_tip_changed');
  const request = Object.freeze({ projectUrl, taskId, ref, expectedSha, sha });
  try {
    if (!synchronous(pushExactTip(request))) return unknown('asynchronous_push_unsupported');
  } catch { /* A lost response may follow an applied write; read the original ref once. */ }
  return readTip() === sha ? { ok: true, ref, sha } : unknown('claim_append_unverified');
}
