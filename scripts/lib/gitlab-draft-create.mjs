/** Guarded private GitLab draft coordination. All repository effects belong to the registered caller. */
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync, realpathSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual, types } from "node:util";
import { isGitLabDraftProposalSelection, observeGitLabDraftProposal, readGitLabMergedDraft } from "./gitlab-merge-collector.mjs";
import { verifyGitLabMergedArtifact } from "./gitlab-merged-artifact.mjs";
import { gitLabSelectedSeededClaimSlot, gitLabSupportsGuardedClaimUpdate, isGitLabQueueForge } from "./gitlab-queue-forge.mjs";
import { isGitLabTimestamp } from "./gitlab-timestamp.mjs";
import { parseClaim, recordGitLabDraftProposal, refName } from "../work-queue.mjs";

const BASE = "SignalGrid_Alpha";
const EFFECT_SCHEMA = "signalgrid-gitlab-draft-effect/v1";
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

function draftMetadata(selected, verifyArtifact, stage) {
  const value = synchronous(stage === undefined ? verifyArtifact(selected) : verifyArtifact(selected, stage));
  if (!exact(value, ["selection", "title", "description"]) || !isDeepStrictEqual(draftSelection(value.selection), selected)
    || typeof value.title !== "string" || !/^Draft: [^\x00-\x1f\x7f]+$/.test(value.title) || Buffer.byteLength(value.title) > 256
    || typeof value.description !== "string" || value.description.includes("\x00") || Buffer.byteLength(value.description) > 65536
    || hash(value.title) !== selected.titleSha256 || hash(value.description) !== selected.descriptionSha256
    || value.description.split(/\r?\n/).filter(line => line === "<!-- signalgrid-gitlab-draft:" + selected.attemptId + " -->").length !== 1) {
    throw Error("draft artifact selection unverified");
  }
  return fields(value, ["title", "description"]);
}

function ownedJournal(directory, workId, selection, guarded, readIdentity = null, settle = false) {
  if (typeof directory !== "string" || !isAbsolute(directory) || realpathSync(directory) !== directory) throw Error("draft journal path unverified");
  const initial = lstatSync(directory);
  const uid = process.getuid();
  const same = (a, b) => a.dev === b.dev && a.ino === b.ino;
  const owned = row => row.uid === uid && (row.mode & 0o077) === 0;
  function check(row = lstatSync(directory)) {
    if (!row.isDirectory() || !owned(row) || !same(initial, row)) throw Error("draft journal custody changed");
    if (readIdentity) {
      const dir = lstatSync(directory, { bigint: true });
      if (realpathSync(directory) !== directory || !dir.isDirectory() || String(dir.dev) !== readIdentity.device
        || String(dir.ino) !== readIdentity.inode || dir.uid !== BigInt(readIdentity.uid)
        || dir.mode !== BigInt(readIdentity.mode)) throw Error("selected draft journal custody differs");
    }
  }
  check();
  // Key by work, not attempt or claim tip. Unresolved attempts cannot get a new
  // mutation by changing those fields. All callers share the registered store.
  const stem = join(directory, "gitlab-draft-" + hash(workId));
  const selectionSha256 = hash(JSON.stringify(selection));
  const readRecords = readIdentity ? new Map() : null;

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
    if (readRecords && write && !(settle && stage === "merge")) throw Error("selected draft journal is read-only");
    const path = stem + "." + stage + "." + kind + ".json";
    const witness = { schema: "signalgrid-gitlab-draft-journal/v1", stage, kind, workId, selectionSha256 };
    if (guarded) witness.dispatchEvidence = EFFECT_SCHEMA;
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
      if (readRecords) {
        const tuple = row => [row.dev, row.ino, row.uid, row.mode, row.nlink, row.size, row.mtimeNs, row.ctimeNs];
        const opened = fstatSync(fd, { bigint: true });
        const identity = tuple(opened);
        if (!opened.isFile() || opened.nlink !== 1n || opened.uid !== BigInt(uid) || (opened.mode & 0o077n) !== 0n
          || opened.size < 1n || opened.size > BigInt(MAX_RECORD_BYTES)
          || (readRecords.has(path) && !isDeepStrictEqual(readRecords.get(path), identity))) {
          throw Error("retained draft journal custody differs");
        }
        const raw = Buffer.alloc(Number(opened.size) + 1);
        const count = readSync(fd, raw, 0, raw.length, 0);
        if (count !== Number(opened.size) || !raw.subarray(0, count).equals(Buffer.from(JSON.stringify(witness) + "\n"))
          || !isDeepStrictEqual(tuple(lstatSync(path, { bigint: true })), identity)) {
          throw Error("retained draft journal record differs");
        }
        check();
        readRecords.set(path, identity);
        return !write;
      }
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
  // Existence can withhold progress, but never authenticates a journal entry.
  record.exists = (stage, kind) => {
    check();
    try {
      lstatSync(stem + "." + stage + "." + kind + ".json");
      return true;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      return false;
    }
  };
  return record;
}

/** Observe one recorded issue draft after an authenticated merge. No dispatch is selected here. */
export function observeGitLabSeededMerge(options) {
  return inspectSeededMerge(options, ownedJournal);
}

function inspectSeededMerge(options, openJournal, retainArtifact) {
  const held = reasonCode => Object.freeze({ status: "held", reasonCode, evidence: null, authority: false });
  const deadline = performance.now() + 15000;
  try {
    if (!exact(options, ["expected", "stateDir", "stateDirIdentity", "recorded", "checkoutRoot", "get"])) {
      return held("merge_original_unverified");
    }
    const selection = draftSelection(options.expected);
    const identity = options.stateDirIdentity;
    const terminal = options.recorded;
    if (!selection || !exact(identity, ["device", "inode", "uid", "mode"])
      || ![identity.device, identity.inode].every(value => typeof value === "string" && /^(0|[1-9][0-9]{0,19})$/.test(value))
      || identity.uid !== process.getuid() || !Number.isSafeInteger(identity.mode)
      || identity.mode < 0o40000 || identity.mode > 0o40700 || (identity.mode & 0o077) !== 0
      || !exact(terminal, ["mergeRequestIid", "recordSha256", "claimSha"])
      || !Number.isSafeInteger(terminal.mergeRequestIid) || terminal.mergeRequestIid < 1
      || !digest(terminal.recordSha256) || !oid(terminal.claimSha) || terminal.claimSha === selection.claimSha
      || typeof options.get !== "function" || types.isProxy(options.get)) return held("merge_original_unverified");
    const { stateDir, checkoutRoot, get } = options;
    const workId = "gitlab-issue:" + selection.projectId + ":" + selection.issueIid;
    const journal = openJournal(stateDir, workId, selection, true, fields(identity, ["device", "inode", "uid", "mode"]));
    const observedDraft = fields(terminal, ["mergeRequestIid", "recordSha256"]);
    const recorded = { ...observedDraft, claimSha: terminal.claimSha };
    const checkOriginal = () => journal("source", "intent") && journal("source", "admitted")
      && journal("draft", "intent") && journal("draft", "admitted", false, observedDraft)
      && journal("claim", "intent", false, observedDraft) && journal("claim", "recorded", false, recorded);
    if (!checkOriginal()) return held("merge_original_unverified");
    const beforeRead = Object.freeze({ ...fields(selection, draftProofKeys), mergeRequestIid: recorded.mergeRequestIid });
    const observe = () => readGitLabMergedDraft(beforeRead, recorded.recordSha256, request => {
      if (performance.now() >= deadline) throw Error("merge observation expired");
      return get(request);
    });
    const before = observe();
    if (!before) return held("merge_event_unverified");
    const proof = verifyGitLabMergedArtifact({ root: checkoutRoot, base: selection.targetSha,
      head: selection.headSha, tree: selection.treeSha, merge: before.mergeSha, tip: before.currentTargetSha, deadline });
    if (proof.reasonCode) return held(proof.reasonCode);
    const after = observe();
    if (!isDeepStrictEqual(before, after) || !proof.current() || !checkOriginal()
      || (retainArtifact !== undefined && !retainArtifact(proof.custodyCurrent)) || performance.now() >= deadline) {
      return held("merge_readback_changed");
    }
    return Object.freeze({ status: "observed", reasonCode: null, evidence: Object.freeze({
      workId, projectId: selection.projectId, repositoryUrl: selection.repositoryUrl, targetBranch: BASE,
      generation: selection.generation, buildAttemptId: selection.buildAttemptId, draftAttemptId: selection.attemptId,
      originalClaimSha: selection.originalClaimSha, buildClaimSha: selection.claimSha, draftClaimSha: recorded.claimSha,
      mergeRequestIid: recorded.mergeRequestIid, draftRecordSha256: recorded.recordSha256, originalTargetSha: selection.targetSha,
      headSha: selection.headSha, treeSha: selection.treeSha, artifactSha256: selection.artifactSha256,
      buildBindingSha256: selection.buildBindingSha256, ...before,
    }), authority: false });
  } catch {
    return held("merge_original_unverified");
  }
}

/** Keep the same opened-record identities across a single guarded settlement. */
export function prepareGitLabSeededMergeSettlement(options) {
  let journal, intent, artifactCurrent;
  const openJournal = (...selection) => journal ??= ownedJournal(...selection, true);
  const retainArtifact = current => (artifactCurrent ??= current)();
  const first = inspectSeededMerge(options, openJournal, retainArtifact);
  if (first.status !== "observed") return first;
  return Object.freeze({
    ...first,
    recheck() {
      return artifactCurrent() && isDeepStrictEqual(inspectSeededMerge(options, openJournal, retainArtifact), first)
        && (intent === undefined || journal("merge", "intent", false, intent));
    },
    begin(binding) {
      if (journal.exists("merge", "intent") || journal.exists("merge", "recorded")
        || !journal("merge", "intent", true, binding) || !journal("merge", "intent", false, binding)) return false;
      intent = binding;
      return true;
    },
    finish(terminal) {
      return intent !== undefined && journal("merge", "intent", false, intent)
        && journal("merge", "recorded", true, terminal) && journal("merge", "recorded", false, terminal);
    },
  });
}

function proveAppliedEffect(result, request, draft) {
  if (!exact(result, ["schema", "status", "requestSha256", "mergeRequestIid", "authority"])
    || result.schema !== EFFECT_SCHEMA || result.status !== "applied" || result.authority !== false
    || (draft
      ? !Number.isSafeInteger(result.mergeRequestIid) || result.mergeRequestIid < 1
      : result.mergeRequestIid !== null)) return false;
  const ordered = fields(request, Object.keys(request).sort());
  return result.requestSha256 === hash(JSON.stringify(ordered));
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

/** Publication for registered writers with exact, positive own-dispatch terminals. */
export function coordinateGitLabGuardedDraftPublication({ expected, token, forge, verifyArtifact, transport, stateDir, now = Date.now } = {}) {
  return coordinate({ expected, token, forge, verifyArtifact, transport, stateDir, now }, true, true);
}

function coordinate({ expected, token, forge, verifyArtifact, transport, stateDir, now }, recordClaim, guarded = false) {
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
    const journal = ownedJournal(stateDir, workId, selected, guarded);
    const sourceIntent = journal("source", "intent");
    const draftIntent = journal("draft", "intent");
    const proposalEvidence = proposal => fields(proposal, ["mergeRequestIid", "recordSha256"]);
    let retainedDraft;
    if (guarded && draftIntent && journal.exists("draft", "admitted")) {
      const observed = observe();
      if (observed.status !== "confirmed_draft"
        || !journal("draft", "admitted", false, proposalEvidence(observed.proposal))) {
        return hold("draft_create_unconfirmed");
      }
      retainedDraft = observed;
    }
    const draftAdmitted = guarded ? Boolean(retainedDraft) : journal("draft", "admitted");
    if ((!sourceIntent && (guarded ? journal.exists("source", "admitted") : journal("source", "admitted")))
      || (!draftIntent && (guarded ? journal.exists("draft", "admitted") : draftAdmitted))
      || (draftIntent && (!sourceIntent || !journal("source", "admitted")))) return hold(phase);

    let priorObservation;
    if (recordClaim && draftIntent) {
      phase = "draft_create_unconfirmed";
      if (!draftAdmitted) return hold(phase);
      priorObservation = retainedDraft ?? observe();
      if (priorObservation.status !== "confirmed_draft") return hold(priorObservation.reasonCode);
      phase = "draft_claim_recording_unconfirmed";
      const proposal = priorObservation.proposal;
      const evidence = proposalEvidence(proposal);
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
    const metadataCurrent = stage => isDeepStrictEqual(draftMetadata(selected, verifyArtifact, stage), metadata);

    function sourceState(state) {
      const row = synchronous(readSource(pinned));
      return exact(row, [...projectKeys, "state", "visibility", "targetProtected", "headSha", "treeSha"])
        && projectKeys.every(key => row[key] === pinned[key]) && row.visibility === "private" && row.targetProtected === true
        && row.state === state && row.headSha === (state === "vacant" ? null : headSha)
        && row.treeSha === (state === "vacant" ? null : treeSha);
    }

    let newDraftObservation;
    function dispatch(stage, existing, request, operation, confirm) {
      const draft = stage === "draft";
      if (existing) {
        if (draft && guarded) {
          return Boolean(retainedDraft && journal(stage, "admitted", false, proposalEvidence(retainedDraft.proposal)));
        }
        return journal(stage, "admitted");
      }
      if (!journal(stage, "intent", true)) return !guarded && journal(stage, "admitted");
      let open = true, called = false, admitted = false, asynchronous = false;
      const beforeWrite = () => {
        if (!open || called) { admitted = false; return false; }
        called = true;
        admitted = metadataCurrent() && confirm() && admission();
        return admitted;
      };
      let result;
      try {
        result = operation(request, beforeWrite);
        if (types.isPromise(result)) Promise.prototype.then.call(result, undefined, () => {});
        asynchronous = types.isPromise(result) || typeof result?.then === "function";
      } catch { /* The original response may be lost; only the selected readback can settle it. */ }
      finally { open = false; }
      if (asynchronous || !admitted) return false;
      if (!guarded) return journal(stage, "admitted", true);
      if (!proveAppliedEffect(result, request, draft)) return false;
      if (!draft) return journal(stage, "admitted", true);
      newDraftObservation = observe();
      if (newDraftObservation.status !== "confirmed_draft"
        || newDraftObservation.proposal.mergeRequestIid !== result.mergeRequestIid) return false;
      return journal(stage, "admitted", true, proposalEvidence(newDraftObservation.proposal));
    }

    phase = "draft_source_unconfirmed";
    const sourceRequest = Object.freeze({
      ...pinned, headSha, treeSha, previousHeadSha: null, artifactSha256: selected.artifactSha256,
    });
    if ((!sourceIntent && !sourceState("vacant"))
      || !dispatch("source", sourceIntent, sourceRequest, pushSource, () => sourceState("vacant"))
      || !sourceState("present")) return hold(phase);

    phase = "draft_create_unconfirmed";
    const vacant = () => observe().reasonCode === "draft_not_observed";
    const draftRequest = Object.freeze({
      ...pinned, headSha, treeSha, draft: true, attemptId, authorId: selected.authorId, ...metadata,
    });
    if ((!draftIntent && !vacant())
      || !dispatch("draft", draftIntent, draftRequest, createDraft, () => sourceState("present") && vacant()
        && (!guarded || journal("source", "admitted")))) return hold(phase);
    const observed = observe();
    if (observed.status !== "confirmed_draft") return hold(observed.reasonCode);
    const witnessedDraft = priorObservation ?? newDraftObservation;
    if (witnessedDraft && !isDeepStrictEqual(witnessedDraft.proposal, observed.proposal)) {
      return hold("draft_proof_changed");
    }
    if (!recordClaim) return observed;

    phase = "draft_claim_recording_unconfirmed";
    const proposal = observed.proposal;
    const evidence = proposalEvidence(proposal);
    if (guarded && (!journal("source", "admitted") || !journal("draft", "admitted", false, evidence))) return hold(phase);
    if (!journal("claim", "intent", true, evidence)) return hold(phase);
    // The provider's expected-tip update owns the claim read during dispatch.
    // Join the local original after its final MR read without reopening the
    // claim writer, which now has an in-flight update.
    const verifyAdmission = guarded ? () => journal("source", "admitted")
      && journal("draft", "admitted", false, evidence) && journal("claim", "intent", false, evidence)
      && metadataCurrent("claim_before_write") : undefined;
    const result = recordGitLabDraftProposal({
      expected: { ...proposalSelection, mergeRequestIid: proposal.mergeRequestIid },
      proposalSha256: proposal.recordSha256,
      token, forge, get, now, verifyAdmission,
    });
    if (!result.ok) return hold(result.reasonCode);
    if (!journal("claim", "recorded", true, { ...evidence, claimSha: result.claimSha })) return hold(phase);
    return recorded(result.claimSha, result.proposal);
  } catch {
    return hold(phase);
  }
}
