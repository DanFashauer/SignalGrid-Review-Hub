/**
 * Pure request construction and evidence checks for a GitLab API empty commit.
 * The managed writer must authenticate and retain the original POST and the
 * independent Git reads. Supplied records alone grant no clock or write authority.
 */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { isGitLabTimestamp } from "./gitlab-timestamp.mjs";

const oid = /^(?!0{40}$)[0-9a-f]{40}$/;
const maxMessage = 1 << 20;
const maxHeader = 64 * 1024;
const isOid = (value) => typeof value === "string" && oid.test(value);
const need = (condition, message) => {
  if (!condition) throw new Error(`GitLab claim issuance: ${message}`);
};

export function makeGitLabClaimIssuance({ project, nonce, parent, tree, message } = {}) {
  need(Number.isSafeInteger(project?.id) && project.id > 0 && typeof project.url === "string"
    && /^https:\/\/gitlab\.com(?:\/[\w][\w.-]*){2,}$/.test(project.url)
    && !project.url.includes("..") && !/\s/.test(project.url), "invalid project");
  need(typeof nonce === "string" && /^[0-9a-f]{32}$/.exec(nonce)?.[0] === nonce
    && isOid(parent) && isOid(tree) && typeof message === "string" && message.length > 0
    && !/[\r\n\0]/.test(message) && Buffer.byteLength(message) <= maxMessage, "invalid issuance selection");
  const body = Object.freeze({
    branch: `queue-issuance/${nonce}`, start_sha: parent, commit_message: message,
    allow_empty: true,
  });
  return Object.freeze({
    project: Object.freeze({ id: project.id, url: project.url }), nonce, parent, tree, message,
    request: Object.freeze({ method: "POST", url: `https://gitlab.com/api/v4/projects/${project.id}/repository/commits`, body }),
  });
}

function rawCommit(raw, expectedSha) {
  need(Buffer.isBuffer(raw) && raw.length <= maxMessage + maxHeader + 1, "invalid Git commit bytes");
  const digest = createHash("sha1").update(`commit ${raw.length}\0`).update(raw).digest("hex");
  need(digest === expectedSha, "Git object ID differs");
  const headerEnd = raw.indexOf("\n\n");
  need(headerEnd > 0 && headerEnd <= maxHeader, "Git commit headers are unavailable");
  const headers = raw.subarray(0, headerEnd).toString("utf8").split("\n");
  const trees = headers.filter((line) => line.startsWith("tree ")).map((line) => line.slice(5));
  const parents = headers.filter((line) => line.startsWith("parent ")).map((line) => line.slice(7));
  const committers = headers.filter((line) => line.startsWith("committer "));
  const stamp = / (\d+) [+-]\d{4}$/.exec(committers[0] ?? "");
  const seconds = stamp ? Number(stamp[1]) : NaN;
  need(trees.length === 1 && isOid(trees[0]) && parents.every(isOid) && committers.length === 1
    && Number.isSafeInteger(seconds), "Git object metadata is invalid");
  return { tree: trees[0], parents, seconds, message: raw.subarray(headerEnd + 2) };
}

function timeMatches(timestamp, seconds) {
  return isGitLabTimestamp(timestamp) && !/\.[0-9]*[1-9]/.test(timestamp)
    && Date.parse(timestamp) === seconds * 1000;
}

function checkedSelection(intent) {
  const selected = makeGitLabClaimIssuance(intent);
  need(isDeepStrictEqual(intent, selected), "issuance intent differs");
  return selected;
}

/** Cross-check supplied bytes without assuming that an opaque connector exposed HTTP status. */
export function verifyGitLabClaimCommitReadback(intent, evidence) {
  return verifyReadback(checkedSelection(intent), evidence);
}

function verifyReadback(selected, { body, branch, commitObject, parentObject } = {}) {
  const { project, parent, tree, message } = selected;
  const sha = body?.id;
  const name = selected.request.body.branch;
  need(isOid(sha) && sha !== parent && body.web_url === `${project.url}/-/commit/${sha}`
    && (!Object.hasOwn(body, "project_id") || body.project_id === project.id)
    && Array.isArray(body.parent_ids) && body.parent_ids.length === 1 && body.parent_ids[0] === parent,
    "commit response does not identify the expected object");
  need(branch?.name === name && branch.commit?.id === sha
    && [`${project.url}/-/tree/${name}`, `${project.url}/-/tree/${encodeURIComponent(name)}`].includes(branch.web_url),
    "issuance branch readback differs");
  const original = rawCommit(parentObject, parent);
  const created = rawCommit(commitObject, sha);
  need(original.tree === tree && created.tree === tree && created.parents.length === 1 && created.parents[0] === parent,
    "claim did not preserve the exact parent and tree");
  need(body.message === message && created.message.equals(Buffer.from(message)), "claim message differs");
  need(timeMatches(body.committed_date, created.seconds) && timeMatches(body.created_at, created.seconds),
    "committer time does not match the creation response");
  return { evidenceOnly: true, sha, tree, parents: [parent], message, date: new Date(created.seconds * 1000).toISOString() };
}

export function verifyGitLabClaimIssuance(intent, { request, response, branch, commitObject, parentObject } = {}) {
  const selected = checkedSelection(intent);
  need(isDeepStrictEqual(request, selected.request)
    && response?.status === 201 && response.url === selected.request.url, "original creation response is unverified");
  return verifyReadback(selected, { body: response.body, branch, commitObject, parentObject });
}
