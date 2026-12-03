/**
 * Observe the registered claim slot through an injected authenticated GET.
 * This producer supports private personal namespaces and only reports the
 * protection entries it verifies. The native custodian separately qualifies
 * the deploy key and its owner, retained work history, and push transport.
 */
import { createHash } from "node:crypto";
import { isDeepStrictEqual, types } from "node:util";
import { gitLabSeededClaimBinding } from "./gitlab-queue-forge.mjs";

const OID = /^(?!0{40}$)[0-9a-f]{40}$/;
const FILE = "claim-slot.json";
const MAX_FILE_BYTES = 4096;
const MAX_RESPONSE_BYTES = 1 << 20;
const PER_PAGE = 100;
const MAX_PAGES = 10;
const ACCESS_FIELDS = new Set(["id", "access_level", "access_level_description",
  "user_id", "group_id", "member_role_id", "deploy_key_id"]);
const positiveId = value => Number.isSafeInteger(value) && value > 0;

function need(condition, reason) {
  if (!condition) throw new Error(`GitLab claim slot observation: ${reason}`);
}

function readSync(callback, request, reason) {
  let reply;
  try { reply = callback(Object.freeze(request)); }
  catch { throw new Error(`GitLab claim slot observation: ${reason}`); }
  if (types.isPromise(reply)) Promise.prototype.then.call(reply, undefined, () => {});
  need(reply !== null && typeof reply === "object" && !Array.isArray(reply) && typeof reply.then !== "function", reason);
  return reply;
}

function document(get, url, reason) {
  const reply = readSync(get, { method: "GET", url, redirect: "error" }, reason);
  need(reply.status === 200 && reply.url === url && typeof reply.body === "string"
    && Buffer.byteLength(reply.body, "utf8") <= MAX_RESPONSE_BYTES, reason);
  try { return { value: JSON.parse(reply.body), pagination: reply.pagination }; }
  catch { throw new Error(`GitLab claim slot observation: ${reason}`); }
}

// GitLab's protected-ref matcher treats '*' as a case-sensitive wildcard,
// including across slash. Match literal spans without constructing a regex
// from remote input.
function matches(branch, rule) {
  if (!rule.includes("*")) return rule === branch;
  const parts = rule.split("*");
  const first = parts.shift(), last = parts.pop();
  if (!branch.startsWith(first) || !branch.endsWith(last)) return false;
  const end = branch.length - last.length;
  let start = first.length;
  for (const part of parts) {
    const at = branch.indexOf(part, start);
    if (at === -1 || at + part.length > end) return false;
    start = at + part.length;
  }
  return start <= end;
}

function access(entry, selectedKey) {
  const reason = "protection has an unqualified push or merge principal";
  need(entry && typeof entry === "object" && !Array.isArray(entry) && positiveId(entry.id)
    && Object.keys(entry).every(key => ACCESS_FIELDS.has(key))
    && entry.user_id == null && entry.group_id == null && entry.member_role_id == null, reason);
  if (entry.deploy_key_id == null && entry.access_level === 0) return null;
  // GitLab dispatches entries with a deploy_key_id to the key's associated
  // owner, including when the legacy access_level column contains 40.
  need(selectedKey !== null && entry.deploy_key_id === selectedKey
    && (entry.access_level === null || entry.access_level === 40), reason);
  return selectedKey;
}

function matchingRules(get, api, branch, selectedKey, writerId) {
  const reason = "protection inventory is incomplete or unverified";
  const rules = [], ids = new Set(), names = new Set();
  let total = null;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { value, pagination } = document(get, `${api}/protected_branches?per_page=${PER_PAGE}&page=${page}`, reason);
    need(Array.isArray(value) && value.length <= PER_PAGE && pagination?.page === page
      && Number.isSafeInteger(pagination.total) && pagination.total >= 0 && (total === null || total === pagination.total)
      && (pagination.nextPage === null || pagination.nextPage === page + 1), reason);
    total = pagination.total;
    for (const rule of value) {
      need(positiveId(rule?.id) && !ids.has(rule.id) && !names.has(rule.name)
        && (!Object.hasOwn(rule, "inherited") || rule.inherited === false)
        && typeof rule.name === "string" && /^[A-Za-z0-9._/*-]{1,255}$/.test(rule.name)
        && !rule.name.includes("STAR_DONT_ESCAPE"), reason);
      ids.add(rule.id);
      names.add(rule.name);
      if (!matches(branch, rule.name)) continue;
      need(rule.allow_force_push === false && rule.code_owner_approval_required === false
        && Array.isArray(rule.push_access_levels) && Array.isArray(rule.merge_access_levels), reason);
      // GitLab checks whether any entry in all matching rules grants the
      // requested access. An explicit empty array grants none.
      for (const entry of rule.merge_access_levels) access(entry, null);
      const push = rule.push_access_levels.map(entry => access(entry, selectedKey)).filter(id => id !== null);
      need(push.length <= 1, reason);
      rules.push({ allowForcePush: false, writerIds: push.length === 1 ? [writerId] : [] });
    }
    if (pagination.nextPage === null) {
      need(total === ids.size && rules.some(rule => rule.writerIds.length === 1), reason);
      return rules;
    }
    need(value.length === PER_PAGE && ids.size < total, reason);
  }
  throw new Error(`GitLab claim slot observation: ${reason}`);
}

export function createGitLabSeededClaimObserver({ project, base, seededSlot, get, readHistory } = {}) {
  const slot = gitLabSeededClaimBinding({ project, base, seededSlot });
  const key = /^deploy-key-([1-9][0-9]*)$/.exec(slot?.writerId ?? "");
  const selectedKey = Number(key?.[1]);
  need(slot && positiveId(selectedKey) && typeof get === "function" && typeof readHistory === "function",
    "selection requires an exact deploy key and registered readers");
  const selectedProject = Object.freeze({ id: project.id, url: project.url });
  const path = selectedProject.url.slice("https://gitlab.com/".length);
  const api = `https://gitlab.com/api/v4/projects/${selectedProject.id}`;
  const [namespace, repository, subgroup] = path.split("/");
  need(namespace && repository && subgroup === undefined, "selection requires a personal project path");
  const branch = slot.ref.slice("refs/heads/".length);
  const branchUrl = `${api}/repository/branches/${encodeURIComponent(branch)}`;

  function verifyProject() {
    const reason = "private personal project identity differs";
    const { value } = document(get, api, reason);
    need(value?.id === selectedProject.id && value.web_url === selectedProject.url && value.path_with_namespace === path
      && value.visibility === "private" && value.archived === false && value.namespace?.kind === "user"
      && value.namespace.full_path === namespace && value.namespace.path === namespace
      && value.namespace.parent_id === null, reason);
  }

  function readBranch(tip) {
    const reason = "protected branch tip differs";
    const { value } = document(get, branchUrl, reason);
    need(value?.name === branch && value.protected === true && value.commit?.id === tip, reason);
    return { status: 200, ref: slot.ref, sha: value.commit.id, protected: value.protected };
  }

  function readManifest() {
    const reason = "seed manifest bytes or commit differ";
    const { value } = document(get, `${api}/repository/files/${FILE}?ref=${slot.seedSha}`, reason);
    need(value?.file_path === FILE && value.commit_id === slot.seedSha && value.ref === slot.seedSha
      && value.encoding === "base64" && typeof value.content === "string" && value.content.length <= 4 * Math.ceil(MAX_FILE_BYTES / 3)
      && value.content_sha256 === slot.manifestSha256 && Number.isSafeInteger(value.size) && value.size > 0
      && value.size <= MAX_FILE_BYTES, reason);
    const raw = Buffer.from(value.content, "base64");
    need(raw.length === value.size && raw.toString("base64") === value.content
      && createHash("sha256").update(raw).digest("hex") === slot.manifestSha256
      && createHash("sha1").update(`blob ${raw.length}\0`).update(raw).digest("hex") === value.blob_id, reason);
    return { status: 200, commitSha: value.commit_id, path: value.file_path, raw };
  }

  return function observeClaimSlot({ project, slot: requestSlot, tip } = {}) {
    need(isDeepStrictEqual(project, selectedProject) && isDeepStrictEqual(requestSlot, slot)
      && typeof tip === "string" && OID.test(tip), "selection differs from the registered claim slot");
    verifyProject();
    const branchBefore = readBranch(tip);
    const manifest = readManifest();
    const allEffectiveMatchingRules = matchingRules(get, api, branch, selectedKey, slot.writerId);
    const history = readSync(readHistory, { project: selectedProject, slot, tip }, "retained work history is unavailable");
    need(isDeepStrictEqual(history, { state: "fresh", digest: slot.historySha256, workId: slot.workId,
      attemptId: slot.attemptId, ref: slot.ref, legacyRef: slot.legacyRef }), "retained work history differs");
    verifyProject();
    const branchAfter = readBranch(tip);
    return { project: selectedProject, status: 200, visibility: "private", branchBefore, branchAfter, manifest,
      policy: { complete: true, ref: slot.ref, allEffectiveMatchingRules }, history: { ...history } };
  };
}
