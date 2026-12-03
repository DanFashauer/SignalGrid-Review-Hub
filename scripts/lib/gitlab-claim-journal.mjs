/**
 * Local durable custody for one uncertain GitLab claim operation per task.
 * The registered writer gives every process the same privately owned directory.
 * This records intent and observed closure only. It makes no network calls.
 */
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readFileSync,
  realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { refName, validTaskId } from "../work-queue.mjs";

const mode = (info) => info.mode & 0o777;
const sameFile = (first, second) => first.dev === second.dev && first.ino === second.ino;
const writeOnce = (path, data) => writeFileSync(path, JSON.stringify(data) + "\n", { flag: "wx", mode: 0o600, flush: true });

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

  function begin(intent) {
    const claim = JSON.parse(intent.message);
    const taskId = claim?.task;
    const { id } = intent.project;
    const prefix = `gitlab-issue:${id}:`;
    if (!Number.isSafeInteger(id) || id < 1 || typeof intent.nonce !== "string" || !/^[0-9a-f]{32}$/.test(intent.nonce)
      || !validTaskId(taskId) || !taskId.startsWith(prefix) || !/^[1-9][0-9]*$/.test(taskId.slice(prefix.length))) {
      throw new Error("GitLab claim journal requires the selected project's task");
    }
    verifyDirectory(lstatSync(directory));
    const taskHash = createHash("sha256").update(JSON.stringify([intent.project.id, intent.project.url, taskId])).digest("hex");
    const stem = join(directory, `claim-${intent.nonce}`);
    const original = { intent, taskId };
    const hold = join(directory, `task-${taskHash}.pending.json`);
    try {
      writeOnce(hold, original);
    } catch (error) {
      if (error.code === "EEXIST") throw new Error("GitLab claim is held for reconciliation");
      throw error;
    }
    writeOnce(stem + ".intent.json", original);
    flushDirectory();
    return { hold, stem, original };
  }

  function readRecord(path) {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || info.uid !== owner || info.nlink !== 1 || mode(info) !== 0o600
        || info.size > 2_200_000 || !sameFile(info, lstatSync(path))) {
        throw new Error("GitLab claim journal record custody changed");
      }
      return JSON.parse(readFileSync(fd, "utf8"));
    } finally {
      closeSync(fd);
    }
  }

  function verifyOriginal(attempt, refUpdate) {
    const { hold, original } = attempt;
    const { ref, expectedSha } = refUpdate;
    verifyDirectory(lstatSync(directory));
    if (ref !== `refs/${refName(original.taskId)}` || (expectedSha !== null && expectedSha !== original.intent.parent)
      || !isDeepStrictEqual(readRecord(hold), original)) {
      throw new Error("GitLab claim journal operation differs from the selected original");
    }
  }

  function recordUpdate(attempt, refUpdate) {
    verifyOriginal(attempt, refUpdate);
    writeOnce(attempt.stem + ".ref-intent.json", refUpdate);
    flushDirectory();
  }

  function complete(attempt, observed) {
    verifyOriginal(attempt, observed);
    if (!isDeepStrictEqual(readRecord(attempt.stem + ".ref-intent.json"), observed)) {
      throw new Error("GitLab claim journal observation differs from the recorded ref update");
    }
    writeOnce(attempt.stem + ".closed.json", observed);
    flushDirectory();
    unlinkSync(attempt.hold);
    flushDirectory();
  }

  return { begin, recordUpdate, complete };
}
