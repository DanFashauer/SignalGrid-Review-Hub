/** Guarded private GitLab draft coordination. All repository effects belong to the registered caller. */
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync, realpathSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual, types } from "node:util";
import { isGitLabDraftProposalSelection, observeGitLabDraftProposal } from "./gitlab-merge-collector.mjs";
import { gitLabSelectedSeededClaimSlot, gitLabSupportsGuardedClaimUpdate, isGitLabQueueForge } from "./gitlab-queue-forge.mjs";
import { isGitLabTimestamp } from "./gitlab-timestamp.mjs";
import { parseClaim, recordGitLabDraftProposal, refName } from "../work-queue.mjs";

const BASE = "SignalGrid_Alpha";
const MAX_RECORD_BYTES = 8192;
const oid = value => typeof value === "string" && /^(?!0{40}$)[0-9a-f]{40}$/.test(value);
const digest = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const hash = value => createHash("sha256").update(value).digest("hex");
const proposalKeys = ["projectId", "repositoryUrl", "issueIid", "targetSha", "headSha", "attemptId", "authorId",
  "claimSha", "descriptionSha256", "mergeRequestIid"];
const draftProofKeys = [...proposalKeys, "titleSha256"];
const selectionKeys = [...proposalKeys, "generation", "buildAttemptId", "originalClaimSha", "buildBindingSha256",
  "treeSha", "artifactSha256", "clearanceSha256", "titleSha256"];
const projectKeys = ["projectId", "repositoryUrl", "sourceBranch", "targetBranch", "targetSha"];
const transportKeys = ["get", "readSource", "pushSource", "createDraft"];
const claimKeys = ["v", "task", "action", "lane", "holder", "model", "leaseMin", "state", "pr", "headSha", "reviews",
  "leaseFrom", "buildBindingSha256"];

function exact(row, keys) {
  return row !== null && typeof row === "object" && !types.isProxy(row)
    && [Object.prototype, null].includes(Object.getPrototypeOf(row))
    && Reflect.ownKeys(row).length === keys.length && keys.every(key => {
      const field = Object.getOwnPropertyDescriptor(row, key);
      return field?.enumerable && Object.hasOwn(field, "value");
    });
}

const fields = (row, keys) => Object.freeze(Object.fromEntries(keys.map(key => [key, row[key]])));
function synchronous(value) {
  if (types.isPromise(value)) {
    Promise.prototype.then.call(value, undefined, () => {});
    throw Error("asynchronous draft transport");
  }
  if (typeof value?.then === "function") throw Error("asynchronous draft transport");
  return value;
}

function draftSelection(value) {
  if (!exact(value, selectionKeys)) return null;
  const selected = fields(value, selectionKeys);
  if (!isGitLabDraftProposalSelection(fields(selected, draftProofKeys))
    || selected.repositoryUrl.length > 512 || selected.mergeRequestIid !== null
    || ![selected.treeSha, selected.originalClaimSha].every(oid) || selected.originalClaimSha === selected.claimSha
    || ![selected.generation, selected.buildAttemptId].every(id => typeof id === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(id))
    || selected.attemptId === selected.buildAttemptId
    || ![selected.buildBindingSha256, selected.artifactSha256, selected.clearanceSha256, selected.titleSha256].every(digest)) return null;
  return selected;
}

function draftMetadata(selected, verifyArtifact) {
  const value = synchronous(verifyArtifact(selected));
  if (!exact(value, ["selection", "title", "description"]) || !isDeepStrictEqual(draftSelection(value.selection), selected)
    || typeof value.title !== "string" || !/^Draft: [^\x00-\x1f\x7f]+$/.test(value.title) || Buffer.byteLength(value.title) > 256
    || typeof value.description !== "string" || value.description.includes("\x00") || Buffer.byteLength(value.description) > 65536
    || hash(value.title) !== selected.titleSha256 || hash(value.description) !== selected.descriptionSha256
    || value.description.split(/\r?\n/).filter(line => line === "<!-- signalgrid-gitlab-draft:" + selected.attemptId + " -->").length !== 1) {
    throw Error("draft artifact selection unverified");
  }
  return fields(value, ["title", "description"]);
}

function ownedJournal(directory, workId, selection) {
  if (typeof directory !== "string" || !isAbsolute(directory) || realpathSync(directory) !== directory) throw Error("draft journal path unverified");
  const initial = lstatSync(directory);
  const uid = process.getuid();
  const same = (a, b) => a.dev === b.dev && a.ino === b.ino;
  const owned = row => row.uid === uid && (row.mode & 0o077) === 0;
  function check(row = lstatSync(directory)) {
    if (!row.isDirectory() || !owned(row) || !same(initial, row)) throw Error("draft journal custody changed");
  }
  check();
  // Key by work, not attempt or claim tip. Unresolved attempts cannot get a new
  // mutation by changing those fields. All callers share the registered store.
  const stem = join(directory, "gitlab-draft-" + hash(workId));
  const selectionSha256 = hash(JSON.stringify(selection));

  function syncDirectory() {
    const parent = openSync(directory, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_DIRECTORY);
    try {
      check(fstatSync(parent));
      fsyncSync(parent);
      check();
    } finally { closeSync(parent); }
  }

  function record(stage, kind, write = false, evidence) {
    check();
    const path = stem + "." + stage + "." + kind + ".json";
    const witness = { schema: "signalgrid-gitlab-draft-journal/v1", stage, kind, workId, selectionSha256 };
    if (kind === "intent") witness.selection = selection;
    if (evidence !== undefined) witness.evidence = evidence;
    let fd;
    try { fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      if (!write) return false;
      try { writeFileSync(path, JSON.stringify(witness) + "\n", { flag: "wx", mode: 0o600, flush: true }); }
      catch (failure) {
        if (failure.code !== "EEXIST") throw failure;
        record(stage, kind, false, evidence);
        return false;
      }
      syncDirectory();
      return true;
    }
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || !owned(info) || info.nlink !== 1 || info.size > MAX_RECORD_BYTES
        || !same(info, lstatSync(path))) throw Error("retained draft attempt custody differs");
      const raw = Buffer.alloc(MAX_RECORD_BYTES + 1);
      const count = readSync(fd, raw, 0, raw.length, 0);
      const after = lstatSync(path);
      if (count !== info.size || after.size !== count || after.mtimeMs !== info.mtimeMs
        || !same(info, after) || !isDeepStrictEqual(JSON.parse(raw.subarray(0, count).toString("utf8")), witness)) {
        throw Error("retained draft attempt differs");
      }
      // A previous write can leave the name visible even when sync failed.
      // Re-establish durability before this witness permits any next step.
      fsyncSync(fd);
      syncDirectory();
      const settled = lstatSync(path);
      if (!same(info, settled) || settled.size !== count || settled.mtimeMs !== info.mtimeMs) {
        throw Error("retained draft attempt changed during sync");
      }
      return !write;
    } finally { closeSync(fd); }
  }
  return record;
}

function epochNs(date) {
  if (!isGitLabTimestamp(date)) return null;
  const fraction = /\.(\d+)/.exec(date)?.[1] ?? "";
  return BigInt(Date.parse(date)) * 1_000_000n + BigInt(fraction.padEnd(9, "0").slice(3));
}

function builtAdmission({ selected, forge, token, now, workId }) {
  const name = refName(workId), holder = hash(token);
  let original, last = null, refused = false;
  return () => {
    if (refused) return false;
    try {
      const current = forge.read(name);
      const claim = parseClaim(current?.message, workId);
      if (current?.sha !== selected.claimSha || !exact(claim, claimKeys) || claim.lane !== "mac-brain"
        || claim.state !== "built" || claim.holder !== holder || claim.leaseFrom !== selected.originalClaimSha
        || claim.buildBindingSha256 !== selected.buildBindingSha256 || claim.action !== null || claim.model !== null
        || claim.pr !== null || claim.headSha !== null || !exact(claim.reviews, [])
        || forge.mainline().sha !== selected.targetSha) {
        refused = true;
        return false;
      }
      const start = epochNs(forge.commitDate(claim.leaseFrom));
      const written = epochNs(current.date);
      const stamp = now();
      const time = Number.isSafeInteger(stamp) ? BigInt(stamp) * 1_000_000n : null;
      if (start === null || written === null || time === null || start > written || written > time
        || (last !== null && time < last) || (original && !isDeepStrictEqual(original, { current, start }))
        || time >= start + BigInt(claim.leaseMin) * 60_000_000_000n) {
        refused = true;
        return false;
      }
      original ??= { current, start };
      last = time;
      return true;
    } catch {
      refused = true;
      return false;
    }
  };
}

/**
 * The injected transport has an independently qualified source inventory and
 * exact source/create writers. Each writer calls its synchronous fence once
 * immediately before its original dispatch. This module has no live driver.
 */
export function coordinateGitLabDraftCreation({ expected, token, forge, verifyArtifact, transport, stateDir, now = Date.now } = {}) {
  return coordinate({ expected, token, forge, verifyArtifact, transport, stateDir, now }, false);
}

/** Create an exact draft, read it back, and durably record it on the original claim. */
export function coordinateGitLabDraftPublication({ expected, token, forge, verifyArtifact, transport, stateDir, now = Date.now } = {}) {
  return coordinate({ expected, token, forge, verifyArtifact, transport, stateDir, now }, true);
}

function coordinate({ expected, token, forge, verifyArtifact, transport, stateDir, now }, recordClaim) {
  const hold = reasonCode => ({ status: "held", reasonCode, proposal: null, authority: false });
  const recorded = (claimSha, proposal) => ({ status: "recorded", claimSha, proposal, authority: false });
  let phase = "draft_creation_selection_invalid";
  try {
    const selected = draftSelection(expected);
    if (!selected || typeof token !== "string" || !token.trim() || token.length > 256
      || typeof verifyArtifact !== "function" || typeof now !== "function"
      || !exact(transport, transportKeys) || !transportKeys.every(key => typeof transport[key] === "function")
      || !isGitLabQueueForge(forge, { id: selected.projectId, url: selected.repositoryUrl, base: BASE })
      || !gitLabSupportsGuardedClaimUpdate(forge)) return hold(phase);
    const { projectId, repositoryUrl, issueIid, targetSha, headSha, treeSha, attemptId } = selected;
    const workId = "gitlab-issue:" + projectId + ":" + issueIid;
    const slot = gitLabSelectedSeededClaimSlot(forge);
    if (!slot || slot.workId !== workId || slot.sourceSha !== targetSha
      || slot.generation !== selected.generation || slot.attemptId !== selected.buildAttemptId) {
      return hold("draft_built_claim_unverified");
    }
    const sourceBranch = "brain/gitlab-issue-" + issueIid + "-" + attemptId;
    const pinned = Object.freeze({ projectId, repositoryUrl, sourceBranch, targetBranch: BASE, targetSha });
    const get = transport.get.bind(transport);
    const readSource = transport.readSource.bind(transport);
    const pushSource = transport.pushSource.bind(transport);
    const createDraft = transport.createDraft.bind(transport);
    const admission = builtAdmission({ selected, forge, token, now, workId });
    const proposalSelection = fields(selected, draftProofKeys);
    const observe = () => observeGitLabDraftProposal(proposalSelection, get);

    phase = "draft_original_intent_unverified";
    const journal = ownedJournal(stateDir, workId, selected);
    const sourceIntent = journal("source", "intent");
    const draftIntent = journal("draft", "intent");
    const draftAdmitted = journal("draft", "admitted");
    if ((!sourceIntent && journal("source", "admitted"))
      || (!draftIntent && draftAdmitted)
      || (draftIntent && (!sourceIntent || !journal("source", "admitted")))) return hold(phase);

    let priorObservation;
    if (recordClaim && draftIntent) {
      phase = "draft_create_unconfirmed";
      if (!draftAdmitted) return hold(phase);
      priorObservation = observe();
      if (priorObservation.status !== "confirmed_draft") return hold(priorObservation.reasonCode);
      phase = "draft_claim_recording_unconfirmed";
      const proposal = priorObservation.proposal;
      const evidence = fields(proposal, ["mergeRequestIid", "recordSha256"]);
      if (journal("claim", "intent", false, evidence)) {
        // An existing dispatch is readback-only. A matching draft by itself
        // cannot close a claim update whose outcome was never recorded.
        const current = forge.read(refName(workId));
        const claim = parseClaim(current?.message, workId);
        if (!oid(current?.sha) || !exact(claim, claimKeys) || claim.state !== "pr"
          || claim.lane !== "mac-brain" || claim.holder !== hash(token) || claim.leaseFrom !== selected.originalClaimSha
          || claim.buildBindingSha256 !== selected.buildBindingSha256 || claim.pr !== proposal.mergeRequestIid
          || claim.headSha !== headSha || forge.mainline().sha !== targetSha
          || !journal("claim", "recorded", false, { ...evidence, claimSha: current.sha })) return hold(phase);
        const readback = observe();
        if (readback.status !== "confirmed_draft" || !isDeepStrictEqual(readback.proposal, proposal)) return hold(phase);
        return recorded(current.sha, proposal);
      }
    }

    phase = "draft_built_claim_unverified";
    if (!admission()) return hold(phase);
    phase = "draft_artifact_unverified";
    const metadata = draftMetadata(selected, verifyArtifact);
    const metadataCurrent = () => isDeepStrictEqual(draftMetadata(selected, verifyArtifact), metadata);

    function sourceState(state) {
      const row = synchronous(readSource(pinned));
      return exact(row, [...projectKeys, "state", "visibility", "targetProtected", "headSha", "treeSha"])
        && projectKeys.every(key => row[key] === pinned[key]) && row.visibility === "private" && row.targetProtected === true
        && row.state === state && row.headSha === (state === "vacant" ? null : headSha)
        && row.treeSha === (state === "vacant" ? null : treeSha);
    }

    function dispatch(stage, existing, operation, confirm) {
      if (existing || !journal(stage, "intent", true)) return journal(stage, "admitted");
      let open = true, called = false, admitted = false, asynchronous = false;
      const beforeWrite = () => {
        if (!open || called) { admitted = false; return false; }
        called = true;
        admitted = metadataCurrent() && confirm() && admission();
        return admitted;
      };
      try {
        const result = operation(beforeWrite);
        if (types.isPromise(result)) Promise.prototype.then.call(result, undefined, () => {});
        asynchronous = types.isPromise(result) || typeof result?.then === "function";
      } catch { /* The original response may be lost; only the selected readback can settle it. */ }
      finally { open = false; }
      return !asynchronous && admitted && journal(stage, "admitted", true);
    }

    phase = "draft_source_unconfirmed";
    if ((!sourceIntent && !sourceState("vacant"))
      || !dispatch("source", sourceIntent, beforeWrite => pushSource(Object.freeze({
        ...pinned, headSha, treeSha, previousHeadSha: null, artifactSha256: selected.artifactSha256,
      }), beforeWrite), () => sourceState("vacant"))
      || !sourceState("present")) return hold(phase);

    phase = "draft_create_unconfirmed";
    const vacant = () => observe().reasonCode === "draft_not_observed";
    if ((!draftIntent && !vacant())
      || !dispatch("draft", draftIntent, beforeWrite => createDraft(Object.freeze({
        ...pinned, headSha, treeSha, draft: true, attemptId, authorId: selected.authorId, ...metadata,
      }), beforeWrite), () => sourceState("present") && vacant())) return hold(phase);
    const observed = observe();
    if (observed.status !== "confirmed_draft") return hold(observed.reasonCode);
    if (priorObservation && !isDeepStrictEqual(priorObservation.proposal, observed.proposal)) {
      return hold("draft_proof_changed");
    }
    if (!recordClaim) return observed;

    phase = "draft_claim_recording_unconfirmed";
    const proposal = observed.proposal;
    const evidence = fields(proposal, ["mergeRequestIid", "recordSha256"]);
    if (!journal("claim", "intent", true, evidence)) return hold(phase);
    const result = recordGitLabDraftProposal({
      expected: { ...proposalSelection, mergeRequestIid: proposal.mergeRequestIid },
      proposalSha256: proposal.recordSha256,
      token, forge, get, now,
    });
    if (!result.ok) return hold(result.reasonCode);
    if (!journal("claim", "recorded", true, { ...evidence, claimSha: result.claimSha })) return hold(phase);
    return recorded(result.claimSha, result.proposal);
  } catch {
    return hold(phase);
  }
}
