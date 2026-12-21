/**
 * Local durable custody for one uncertain GitLab claim operation per task.
 * Every writer uses the same privately owned directory. Each operation reserves
 * the first empty slot following its task's closed history. Slots and closures
 * stay in place, so a late reader cannot remove a newer writer's reservation.
 * The journal does not make network calls.
 */
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readFileSync,
  realpathSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { makeGitLabClaimIssuance } from "./gitlab-claim-issuance.mjs";
import { isGitLabSeededClaimRef } from "./gitlab-queue-forge.mjs";
import { refName, validTaskId } from "../work-queue.mjs";

const mode = (info) => info.mode & 0o777;
const sameFile = (first, second) => first.dev === second.dev && first.ino === second.ino;
const writeOnce = (path, data) => writeFileSync(path, JSON.stringify(data) + "\n", { flag: "wx", mode: 0o600, flush: true });

function verifyTask({ id }, taskId) {
  const prefix = `gitlab-issue:${id}:`;
  if (!Number.isSafeInteger(id) || id < 1 || !validTaskId(taskId) || !taskId.startsWith(prefix)
    || !/^[1-9][0-9]*$/.test(taskId.slice(prefix.length))) {
    throw new Error("GitLab claim journal requires the selected project's task");
  }
}

export function openGitLabClaimJournal(directory, { seededSlot = null } = {}) {
  if (seededSlot && !isGitLabSeededClaimRef(seededSlot.ref, seededSlot.workId)) {
    throw new Error("GitLab claim journal requires the selected physical ref");
  }
  const selectedRef = taskId => {
    if (!seededSlot) return `refs/${refName(taskId)}`;
    if (taskId !== seededSlot.workId) throw new Error("GitLab claim journal task differs from its selected slot");
    return seededSlot.ref;
  };
  if (typeof directory !== "string" || !isAbsolute(directory) || realpathSync(directory) !== directory) {
    throw new Error("GitLab claim journal needs a private canonical directory");
  }
  const owner = process.getuid();
  const initial = lstatSync(directory);
  function verifyDirectory(observed) {
    if (!observed.isDirectory() || mode(observed) !== 0o700 || observed.uid !== owner || !sameFile(initial, observed)) {
      throw new Error("GitLab claim journal directory custody changed");
    }
  }
  verifyDirectory(initial);

  function flushDirectory() {
    const fd = openSync(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try {
      verifyDirectory(fstatSync(fd));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    verifyDirectory(lstatSync(directory));
  }

  function readRecord(path, { missing = false, flush = false } = {}) {
    let fd;
    try {
      fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch (error) {
      if (missing && error.code === "ENOENT") return null;
      throw error;
    }
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || info.uid !== owner || info.nlink !== 1 || mode(info) !== 0o600
        || info.size > 2_200_000 || !sameFile(info, lstatSync(path))) {
        throw new Error("GitLab claim journal record custody changed");
      }
      const record = JSON.parse(readFileSync(fd, "utf8"));
      if (record === null || typeof record !== "object" || Array.isArray(record)) {
        throw new Error("GitLab claim journal record is malformed");
      }
      // Ensure an observed closure is durable even if a concurrent closer
      // has written the bytes but has not finished flushing its descriptor.
      if (flush) fsyncSync(fd);
      return record;
    } finally {
      closeSync(fd);
    }
  }

  function locate(project, taskId) {
    verifyDirectory(lstatSync(directory));
    verifyTask(project, taskId);
    const ref = selectedRef(taskId);
    const taskHash = createHash("sha256").update(JSON.stringify([project.id, project.url, taskId])).digest("hex");
    let slot = join(directory, `task-${taskHash}.pending.json`);
    const seen = new Set();
    let latestClosedSha = null;
    for (;;) {
      const original = readRecord(slot, { missing: true });
      if (original === null) return { slot, attempt: null, latestClosedSha };
      // Historical records did not store a locator. They belong to the legacy
      // ref, even when the same work ID is selected in a new generation.
      const recordedRef = Object.hasOwn(original, "ref") ? original.ref : `refs/${refName(taskId)}`;
      if (recordedRef !== ref || Object.hasOwn(original, "ref") !== Boolean(seededSlot)
        || Object.keys(original).length !== (seededSlot ? 3 : 2)) {
        throw new Error("GitLab claim journal is bound to a different physical ref");
      }
      const intent = makeGitLabClaimIssuance(original.intent);
      if (original.taskId !== taskId || !isDeepStrictEqual(intent.project, project)
        || !isDeepStrictEqual(intent, original.intent) || JSON.parse(intent.message)?.task !== taskId || seen.has(intent.nonce)
        || (seededSlot && intent.parent !== (latestClosedSha ?? seededSlot.seedSha))) {
        throw new Error("GitLab claim journal history differs from the selected task");
      }
      seen.add(intent.nonce);
      const stem = join(directory, `claim-${intent.nonce}`);
      const attempt = { slot, stem, original };
      const closure = readRecord(stem + ".closed.json", { missing: true, flush: true });
      if (closure === null) return { slot, attempt, latestClosedSha };
      verifyOriginal(attempt, closure);
      if (!isDeepStrictEqual(closure, readRecord(stem + ".ref-intent.json"))) {
        throw new Error("GitLab claim journal closure differs from the recorded ref update");
      }
      latestClosedSha = closure.sha;
      slot = stem + ".next.json";
    }
  }

  function begin(intent) {
    const taskId = JSON.parse(intent.message)?.task;
    const { slot, attempt, latestClosedSha } = locate(intent.project, taskId);
    if (attempt !== null) throw new Error("GitLab claim is held for reconciliation");
    if (seededSlot && intent.parent !== (latestClosedSha ?? seededSlot.seedSha)) {
      throw new Error("GitLab seeded claim parent differs from the journal tip");
    }
    const stem = join(directory, `claim-${intent.nonce}`);
    const original = { intent, taskId, ...(seededSlot ? { ref: selectedRef(taskId) } : {}) };
    try {
      writeOnce(slot, original);
    } catch (error) {
      if (error.code === "EEXIST") throw new Error("GitLab claim is held for reconciliation");
      throw error;
    }
    writeOnce(stem + ".intent.json", original);
    flushDirectory();
    return { slot, stem, original };
  }

  function verifyOriginal(attempt, refUpdate) {
    const { slot, original } = attempt;
    const { ref, expectedSha, sha } = refUpdate;
    verifyDirectory(lstatSync(directory));
    if (Object.keys(refUpdate).length !== 3 || ref !== selectedRef(original.taskId)
      || (seededSlot && original.ref !== ref)
      || ((seededSlot || expectedSha !== null) && expectedSha !== original.intent.parent)
      || typeof sha !== "string" || !/^(?!0{40}$)[0-9a-f]{40}$/.test(sha) || sha === original.intent.parent
      || !isDeepStrictEqual(readRecord(slot), original)
      || !isDeepStrictEqual(readRecord(attempt.stem + ".intent.json"), original)) {
      throw new Error("GitLab claim journal operation differs from the selected original");
    }
  }

  function recordUpdate(attempt, refUpdate) {
    verifyOriginal(attempt, refUpdate);
    writeOnce(attempt.stem + ".ref-intent.json", refUpdate);
    flushDirectory();
  }

  function status(project, taskId) {
    const { attempt, latestClosedSha } = locate(project, taskId);
    const refUpdate = attempt === null ? null
      : readRecord(attempt.stem + ".ref-intent.json", { missing: true, flush: true });
    if (refUpdate !== null) verifyOriginal(attempt, refUpdate);
    return { attempt, refUpdate, latestClosedSha };
  }

  function pendingUpdate(project, taskId) {
    const { attempt, refUpdate } = status(project, taskId);
    return refUpdate === null ? null : { attempt, refUpdate };
  }

  function complete(attempt, observed) {
    verifyOriginal(attempt, observed);
    if (!isDeepStrictEqual(readRecord(attempt.stem + ".ref-intent.json"), observed)) {
      throw new Error("GitLab claim journal observation differs from the recorded ref update");
    }
    const path = attempt.stem + ".closed.json";
    try {
      writeOnce(path, observed);
    } catch (error) {
      if (error.code !== "EEXIST" || !isDeepStrictEqual(readRecord(path, { flush: true }), observed)) throw error;
    }
    flushDirectory();
  }

  return { begin, recordUpdate, status, pendingUpdate, complete };
}
