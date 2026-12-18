/**
 * Connect a selected, synchronous GitLab transport to the normal queue.
 *
 * The registered transport owns authentication and durable issuance custody.
 * issueCommit(intent) issues once, retains the authenticated POST and object
 * evidence, and returns the issued SHA. The shared stateDir holds an unsettled issuance
 * or ref result across writers until reconciliation. readIssuance({project,sha}) reads the
 * original retained {intent,evidence}, or null if this is an ordinary commit.
 * A lookup of an ordinary commit cannot supply server-clock provenance.
 *
 * readRef and readCommit serve the forge's source/read shapes. An absent ref
 * must be independently established. pushExactTip must perform one atomic
 * update using expectedSha (null means the ref must not exist) and the
 * existing protected push hook. This composition does not provide or qualify
 * that live transport, start work or grant approval. A selected seeded slot
 * uses its own positive observer and permits only physical expected-tip updates.
 */
import { randomBytes } from "node:crypto";
import { isDeepStrictEqual, types } from "node:util";
import { appendGitLabGitClaim } from "./gitlab-claim-append.mjs";
import { makeGitLabClaimIssuance, verifyGitLabClaimIssuance } from "./gitlab-claim-issuance.mjs";
import { createGitLabQueueForge, gitLabSeededClaimBinding } from "./gitlab-queue-forge.mjs";
import { openGitLabClaimJournal } from "./gitlab-claim-journal.mjs";

const methods = ["readRef", "readCommit", "readIssuance", "issueCommit", "pushExactTip"];
const shaPattern = /^(?!0{40}$)[0-9a-f]{40}$/;
const digestPattern = /^(?!0{64}$)[0-9a-f]{64}$/;

function submitted(value) {
  if (!value || typeof value !== "object" || types.isProxy(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) || Reflect.ownKeys(value).length !== 2) return false;
  const { status, authority } = Object.getOwnPropertyDescriptors(value);
  return status?.enumerable === true && status.value === "submitted"
    && authority?.enumerable === true && authority.value === false;
}

function synchronous(value) {
  if (types.isPromise(value)) {
    Promise.prototype.then.call(value, undefined, () => {});
    throw new Error("asynchronous GitLab claim writer result");
  }
  if (typeof value?.then === "function") throw new Error("asynchronous GitLab claim writer result");
  return value;
}

export function createGitLabClaimWriter({ project, base = "main", stateDir, transport, seededSlot } = {}) {
  const slot = gitLabSeededClaimBinding({ project, base, seededSlot });
  const required = slot ? [...methods, "observeClaimSlot"] : methods;
  if (!required.every((name) => typeof transport?.[name] === "function")) {
    throw new Error(slot ? "GitLab seeded claim writer requires a registered slot observer and transport"
      : "GitLab claim writer requires the five registered transport operations");
  }
  const io = Object.fromEntries(required.map((name) => [name, transport[name].bind(transport)]));
  if (typeof transport.pushExactTipGuarded === "function") io.pushExactTipGuarded = transport.pushExactTipGuarded.bind(transport);
  const journal = openGitLabClaimJournal(stateDir, { seededSlot: slot });
  const held = new Map();
  let activeSeededAttempt;

  function verifiedIssuance(request, expectedIntent) {
    const receipt = synchronous(io.readIssuance(Object.freeze(request)));
    if (receipt === null && expectedIntent === undefined) return null;
    if (!isDeepStrictEqual(receipt?.intent?.project, request.project)
      || (expectedIntent !== undefined && !isDeepStrictEqual(receipt.intent, expectedIntent))) {
      throw new Error("retained GitLab issuance does not match the selected request");
    }
    const { sha, tree, parents, message, date } = verifyGitLabClaimIssuance(receipt.intent, receipt.evidence);
    if (sha !== request.sha) throw new Error("retained GitLab issuance has a different commit");
    return { project: request.project, sha, tree, parents, message, date, clock: "server" };
  }

  function readRef(request) {
    const { project, ref } = request;
    if (slot && ref !== slot.ref && ref !== `refs/heads/${base}`) {
      throw new Error("GitLab seeded writer cannot observe that ref");
    }
    const reply = synchronous(io.readRef(Object.freeze(request)));
    if (!isDeepStrictEqual(reply?.project, project) || reply.ref !== ref
      || !["project", "ref", "state"].every((key) => Object.hasOwn(reply, key))) {
      throw new Error("GitLab claim ref readback differs from the selected request");
    }
    if (reply.state === "absent" && Object.keys(reply).length === 3 && ref !== slot?.ref) return reply;
    if (reply.state === "present" && Object.hasOwn(reply, "sha") && Object.keys(reply).length === 4
      && typeof reply.sha === "string" && shaPattern.test(reply.sha)) return reply;
    throw new Error("GitLab claim ref state is unverified");
  }

  function applied(request, expectedSha) {
    journal.complete(held.get(request.sha)?.attempt, { ref: request.ref, expectedSha, sha: request.sha });
    held.delete(request.sha);
    if (slot) activeSeededAttempt = undefined;
    return { project: request.project, ref: request.ref, expectedSha, outcome: "applied", sha: request.sha };
  }

  function pushExactTip(request, beforeWrite) {
    const { ref, expectedSha, sha } = request;
    const pending = held.get(sha);
    const refUpdate = { ref, expectedSha, sha };
    journal.recordUpdate(pending?.attempt, refUpdate);
    pending.refUpdate = refUpdate;
    if (pending.mergeSettlement) {
      let open = true;
      try {
        const result = io.pushExactTipGuarded(request, () => open && beforeWrite());
        // Native unknown also covers a runner failure before a child starts.
        // Only its existing positive result qualifies this original dispatch.
        pending.guardedDispatched = pending.guardedAdmitted === true && submitted(result);
        return result;
      } finally {
        open = false;
      }
    }
    return beforeWrite === undefined ? io.pushExactTip(request) : io.pushExactTipGuarded(request, beforeWrite);
  }

  function isSeededMerge(intent, body) {
    if (!slot) return false;
    if (body.state === "done") throw new Error("GitLab seeded completion requires its own qualified lifecycle");
    if (body.state !== "merged") return false;
    if (typeof io.pushExactTipGuarded !== "function" || typeof body.mergeBindingSha256 !== "string"
      || !digestPattern.test(body.mergeBindingSha256)) throw new Error("GitLab merge binding or guarded transport is unverified");
    const retained = verifiedIssuance({ project: intent.project, sha: intent.parent });
    const prior = retained && JSON.parse(retained.message);
    const { mergeBindingSha256, ...unchanged } = body;
    const review = { pr: prior?.pr, headSha: prior?.headSha };
    if (prior?.state !== "pr" || prior.lane !== "mac-brain" || Object.hasOwn(prior, "mergeBindingSha256")
      || typeof prior.leaseFrom !== "string" || !shaPattern.test(prior.leaseFrom)
      || typeof prior.buildBindingSha256 !== "string" || !digestPattern.test(prior.buildBindingSha256)
      || !Number.isSafeInteger(prior.pr) || prior.pr < 1 || typeof prior.headSha !== "string" || !shaPattern.test(prior.headSha)
      || !isDeepStrictEqual(prior.reviews, { codex: review, "cloud-claude": review })
      || !isDeepStrictEqual({ ...unchanged, state: "pr" }, prior)) {
      throw new Error("GitLab merge requires the original reviewed draft and lease");
    }
    return true;
  }

  function requiresGuardedAdmission(intent) {
    const body = JSON.parse(intent.message);
    if (isSeededMerge(intent, body)) return "merge";
    if (body.state === "built") return typeof body.buildBindingSha256 === "string" ? "standard" : null;
    if (body.state !== "pr" || typeof body.leaseFrom !== "string") return null;
    // A guarded draft retains the lease while moving from built. An ordinary
    // review may also retain that lease, but its parent is already a PR.
    const parent = verifiedIssuance({ project: intent.project, sha: intent.parent });
    if (parent === null) throw new Error("GitLab guarded draft parent is unverified");
    return JSON.parse(parent.message).state === "built" ? "standard" : null;
  }

  function confirmUpdate(request, intent) {
    const guard = requiresGuardedAdmission(intent);
    const operation = held.get(request.sha);
    if ((guard && operation?.guardedAdmitted !== true) || (guard === "merge" && operation?.guardedDispatched !== true)) {
      // The existing journal has no durable provider-edge admission record.
      // A restarted writer must leave this original held, even at the exact tip.
      throw new Error("GitLab guarded update admission is unverified");
    }
    verifiedIssuance(request, intent);
  }

  function readSeededRef(request, reply) {
    const { attempt, refUpdate, latestClosedSha } = journal.status(request.project, slot.workId);
    let expectedTip = latestClosedSha ?? slot.seedSha;
    if (attempt !== null) {
      if (refUpdate?.ref === slot.ref && refUpdate.sha === reply.sha) {
        confirmUpdate({ project: request.project, sha: reply.sha }, attempt.original.intent);
        journal.complete(attempt, refUpdate);
        held.delete(reply.sha);
        activeSeededAttempt = undefined;
        expectedTip = refUpdate.sha;
      } else {
        // Only the writer that qualified this issuance can observe the prior
        // tip between issuance and its one journaled push.
        const ownBeforePush = refUpdate === null && activeSeededAttempt?.intent.nonce === attempt.original.intent.nonce
          && reply.sha === attempt.original.intent.parent;
        if (!ownBeforePush) throw new Error("GitLab seeded claim is held for original reconciliation");
      }
    }
    if (reply.sha !== expectedTip) throw new Error("GitLab seeded claim tip differs from its journal");
    return reply;
  }

  function compareAndSwap(request, beforeWrite) {
    const { project, ref, expectedSha, sha } = request;
    if (slot && (ref !== slot.ref || !shaPattern.test(expectedSha))) {
      throw new Error("GitLab seeded claim expected tip is unverified");
    }
    const taskId = slot?.workId ?? Buffer.from(ref.slice("refs/queue/claims/".length), "hex").toString("utf8");
    const operation = held.get(sha);
    const original = operation?.attempt?.original?.intent;
    if (!original || (requiresGuardedAdmission(original) && beforeWrite === undefined)) {
      throw new Error("GitLab claim update has no verified original admission path");
    }
    const admitDispatch = beforeWrite === undefined ? undefined : () => {
      operation.guardedAdmitted = false;
      operation.guardedAdmitted = beforeWrite() === true;
      return operation.guardedAdmitted;
    };
    const result = appendGitLabGitClaim({
      projectUrl: project.url, taskId, expectedSha, sha, seededRef: slot?.ref,
      readClaim: () => {
        const reply = readRef({ project, ref });
        return reply.state === "present" ? { ok: true, ref, sha: reply.sha } : { ok: false };
      },
      pushExactTip: selected => pushExactTip(selected, admitDispatch),
    });
    if (!result.ok) throw new Error("GitLab claim append is unverified");
    if (beforeWrite !== undefined) {
      if (operation.guardedAdmitted !== true) throw new Error("GitLab claim dispatch admission is unverified");
      confirmUpdate({ project, sha }, original);
    }
    return applied(request, expectedSha);
  }

  return createGitLabQueueForge({ project, base, seededSlot, primitives: {
    ...(slot ? { observeClaimSlot: request => synchronous(io.observeClaimSlot(request)) } : {}),
    readRef(request) {
      const reply = readRef(request);
      if (slot) return request.ref === slot.ref ? readSeededRef(request, reply) : reply;
      if (reply.state !== "present" || !request.ref.startsWith("refs/queue/claims/")) return reply;

      const taskId = Buffer.from(request.ref.slice("refs/queue/claims/".length), "hex").toString("utf8");
      const pending = held.get(reply.sha) ?? journal.pendingUpdate(request.project, taskId);
      if (pending?.refUpdate?.ref === request.ref && pending.refUpdate.sha === reply.sha) {
        // Recovery is readback-only. Authenticate the original issuance again
        // before closing the durable operation in a new writer instance.
        confirmUpdate({ project: request.project, sha: reply.sha }, pending.attempt.original.intent);
        journal.complete(pending.attempt, pending.refUpdate);
        held.delete(reply.sha);
      }
      return reply;
    },
    readCommit(request) {
      const issued = verifiedIssuance(request);
      if (issued) return issued;
      const commit = synchronous(io.readCommit(request));
      return { ...commit, clock: "client" };
    },
    createCommit({ project, tree, parents: [parent], message }) {
      const mergeSettlement = slot ? isSeededMerge({ project, parent }, JSON.parse(message)) : false;
      const intent = makeGitLabClaimIssuance({ project, tree, parent, message, nonce: randomBytes(16).toString("hex") });
      const attempt = journal.begin(intent);
      const sha = synchronous(io.issueCommit(intent));
      if (typeof sha !== "string" || !shaPattern.test(sha)) throw new Error("GitLab issuance is unverified");
      const issued = verifiedIssuance({ project, sha }, intent);
      held.set(sha, { attempt, refUpdate: null, mergeSettlement });
      if (slot) activeSeededAttempt = attempt.original;
      return issued;
    },
    createRef(request) {
      if (slot) throw new Error("GitLab seeded claim is update-only");
      const { project, ref, sha } = request;
      const refRequest = { project, ref };
      if (readRef(refRequest).state !== "absent") {
        throw new Error("GitLab claim absence is unverified");
      }
      const taskId = Buffer.from(ref.slice("refs/queue/claims/".length), "hex").toString("utf8");
      let result;
      try {
        result = pushExactTip(Object.freeze({ projectUrl: project.url, taskId, ref, expectedSha: null, sha }));
      } catch { /* Read the original ref once if the write response was lost. */ }
      synchronous(result);
      const current = readRef(refRequest);
      if (current.state !== "present" || current.sha !== sha) throw new Error("GitLab claim creation is unverified");
      return applied(request, null);
    },
    compareAndSwapRef: request => compareAndSwap(request),
    ...(io.pushExactTipGuarded ? { compareAndSwapRefGuarded({ beforeWrite, ...request }) {
      if (typeof beforeWrite !== "function") throw new Error("GitLab guarded update requires a final read-only fence");
      return compareAndSwap(request, beforeWrite);
    } } : {}),
  } });
}
