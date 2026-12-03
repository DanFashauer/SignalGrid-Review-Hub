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

export function openGitLabClaimJournal(directory) {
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
    const taskHash = createHash("sha256").update(JSON.stringify([project.id, project.url, taskId])).digest("hex");
    let slot = join(directory, `task-${taskHash}.pending.json`);
    const seen = new Set();
    for (;;) {
      const original = readRecord(slot, { missing: true });
      if (original === null) return { slot, attempt: null };
      const intent = makeGitLabClaimIssuance(original.intent);
      if (original.taskId !== taskId || !isDeepStrictEqual(intent.project, project)
        || !isDeepStrictEqual(intent, original.intent) || JSON.parse(intent.message)?.task !== taskId || seen.has(intent.nonce)) {
        throw new Error("GitLab claim journal history differs from the selected task");
      }
      seen.add(intent.nonce);
      const stem = join(directory, `claim-${intent.nonce}`);
      const attempt = { slot, stem, original };
      const closure = readRecord(stem + ".closed.json", { missing: true, flush: true });
      if (closure === null) return { slot, attempt };
      verifyOriginal(attempt, closure);
      if (!isDeepStrictEqual(closure, readRecord(stem + ".ref-intent.json"))) {
        throw new Error("GitLab claim journal closure differs from the recorded ref update");
      }
      slot = stem + ".next.json";
    }
  }

  function begin(intent) {
    const taskId = JSON.parse(intent.message)?.task;
    const { slot, attempt } = locate(intent.project, taskId);
    if (attempt !== null) throw new Error("GitLab claim is held for reconciliation");
    const stem = join(directory, `claim-${intent.nonce}`);
    const original = { intent, taskId };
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
    if (ref !== `refs/${refName(original.taskId)}` || (expectedSha !== null && expectedSha !== original.intent.parent)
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

  function pendingUpdate(project, taskId) {
    const { attempt } = locate(project, taskId);
    if (attempt === null) return null;
    const refUpdate = readRecord(attempt.stem + ".ref-intent.json", { missing: true, flush: true });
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

  return { begin, recordUpdate, pendingUpdate, complete };
}
