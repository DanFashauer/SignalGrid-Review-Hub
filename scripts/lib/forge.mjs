#!/usr/bin/env node
// forge.mjs — the one place the Mac scripts learn which forge `origin` is and, on
// GitLab, talk to it. GitHub callers keep their existing `gh` code unchanged; this
// module only tells them they are on GitHub. On GitLab it offers exactly the
// operations the Mac scripts used `gh` for:
//
//   createDraft   open a draft MR for an already-pushed branch, then read it back
//   openOrUpdate  look first; update the open MR for a head branch, else create a draft
//   listOpen      every open MR (number, head branch, head sha, url, draft, title, body)
//   findForHead   the open MR(s) for one head branch
//   read          one MR by number
//   publicationReadback  GET-only facts for the lane tick's brain publication readback
//   comment       add one note to an MR
//   close         close one MR (used only by the live proof; never by a tick)
//
// CLI (stdout is JSON, or the named text format; stderr is one line on failure):
//   node scripts/lib/forge.mjs detect --origin <url>              # prints github|gitlab, exit 3 if neither
//   node scripts/lib/forge.mjs list-open [--format json|inflight-tsv]
//   node scripts/lib/forge.mjs find-head --branch <b> [--target <t>]
//   node scripts/lib/forge.mjs read --number <n>
//   node scripts/lib/forge.mjs create-draft --source <b> --sha <40-hex> --title <t> --body-file <f> [--target <t>]
//   node scripts/lib/forge.mjs open-or-update --source <b> --sha <40-hex> --title <t> --body-file <f> [--target <t>]
//   node scripts/lib/forge.mjs comment --number <n> --body-file <f>
//   node scripts/lib/forge.mjs publication-readback --branch <b> [--target <t>] [--sha <40-hex>]   # GET only
//   node scripts/lib/forge.mjs --self-test
//
// CREDENTIAL. Read at call time from env GITLAB_TOKEN or, when that is unset, from
// ~/.config/signalgrid/gitlab-token (a regular file owned by this account, no group
// or other permission bits, not a symlink) or, when that file is absent, on macOS
// from the login Keychain entry git already uses for this project (the Mac keeps
// its token there, so no second copy is written to disk). It is sent only as the PRIVATE-TOKEN
// header of a request to the fixed API origin, never put in argv, a URL, a log line
// or an error message.
//
// FAIL CLOSED. A missing token, any non-2xx status, an unparsable or oversized body,
// a record from another project or a fork, a pagination header that does not prove
// the last page, or a readback that does not match is an error. Nothing here turns
// an error into "no open work".

import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { isMainModule } from "./is-main.mjs";

export const GITHUB = Object.freeze({ kind: "github", slug: "DanFashauer/SignalGrid-Review-Hub" });
export const GITLAB = Object.freeze({
  kind: "gitlab",
  path: "DanFashauer/signalgrid-review-hub",
  projectId: 89699548,
  api: "https://gitlab.com/api/v4/projects/89699548",
  web: "https://gitlab.com/DanFashauer/signalgrid-review-hub",
  base: "SignalGrid_Alpha",
});

const SHA = /^[0-9a-f]{40}$/;
const MAX_BODY_BYTES = 8 << 20;
const MAX_PAGES = 20;
const PER_PAGE = 100;
const GITLAB_ORIGIN = /^(?:git@gitlab\.com:|https:\/\/gitlab\.com\/)danfashauer\/signalgrid-review-hub(?:\.git)?$/i;
const GITHUB_ORIGIN = /^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https:\/\/github\.com\/)[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?(?:\.git)?\/*$/;
export const GITLAB_MR_URL = /^https:\/\/gitlab\.com\/DanFashauer\/signalgrid-review-hub\/-\/merge_requests\/[1-9][0-9]*$/;

export class ForgeError extends Error {
  constructor(code, detail = "") {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "ForgeError";
    this.code = code;
  }
}
const stop = (code, detail) => { throw new ForgeError(code, detail); };
const need = (ok, code, detail) => { if (!ok) stop(code, detail); };

/** "github" | "gitlab" | null, from an origin URL as `git remote get-url` prints it. */
export function detectForge(url) {
  const value = typeof url === "string" ? url.trim() : "";
  if (GITLAB_ORIGIN.test(value)) return "gitlab";
  if (GITHUB_ORIGIN.test(value)) return "github";
  return null;
}

export function isCanonicalGitLabOrigin(url) {
  return typeof url === "string" && GITLAB_ORIGIN.test(url);
}

export function validBranch(value) {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(value)
    && !value.startsWith("refs/") && !value.includes("..") && !value.includes("//") && !value.endsWith("/")
    && value.split("/").every((p) => p && !p.startsWith(".") && !p.endsWith(".") && !p.endsWith(".lock"));
}

/** The project's token from the macOS login Keychain through git's own helper, or null. Same call the brain makes. */
export function keychainToken({ platform = process.platform, run = spawnSync } = {}) {
  if (platform !== "darwin") return null;
  const done = run("/usr/bin/git", ["-c", "credential.helper=", "-c", "credential.helper=osxkeychain", "-c", "credential.useHttpPath=true", "credential", "fill"], {
    input: `protocol=https\nhost=gitlab.com\npath=${GITLAB.path}.git\n\n`, cwd: "/", encoding: "utf8", timeout: 5000, maxBuffer: 8192,
    env: { PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "/usr/bin/false" } });
  if (done?.status !== 0 || typeof done.stdout !== "string") return null;
  const fields = Object.fromEntries(done.stdout.split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  return fields.host === "gitlab.com" && typeof fields.password === "string" ? fields.password : null;
}

/**
 * The token, read now. Env first; otherwise the private file; otherwise the Keychain. Throws on anything
 * else. Never returns an empty or multi-line value, and never names the value.
 */
export function readGitLabToken({ env = process.env, home = homedir(), fs = { lstatSync, openSync, fstatSync, readFileSync, closeSync }, uid = process.getuid?.(), keychain = keychainToken } = {}) {
  // Model sessions and gate runs over worker-patched trees carry this marker: no token source exists for them.
  need(env.SIGNALGRID_NO_FORGE_TOKEN === undefined, "token_disabled", "forge credentials are disabled in this environment (SIGNALGRID_NO_FORGE_TOKEN)");
  const fromEnv = env.GITLAB_TOKEN;
  if (typeof fromEnv === "string" && fromEnv.length) {
    need(/^[A-Za-z0-9_.-]{20,255}$/.test(fromEnv), "token_malformed", "GITLAB_TOKEN is not a single token value");
    return fromEnv;
  }
  const file = join(home, ".config", "signalgrid", "gitlab-token");
  const fromKeychain = () => {
    const value = keychain();
    need(value !== null, "token_missing", "GITLAB_TOKEN is unset, ~/.config/signalgrid/gitlab-token is absent and the Keychain has no entry");
    need(typeof value === "string" && /^[A-Za-z0-9_.-]{20,255}$/.test(value), "token_malformed", "Keychain entry is not a single token value");
    return value;
  };
  let dir;
  try { dir = fs.lstatSync(dirname(file)); }
  catch (e) { if (e?.code === "ENOENT") return fromKeychain(); stop("token_file_unsafe", "~/.config/signalgrid could not be inspected"); }
  need(dir.isDirectory() && !dir.isSymbolicLink() && (uid === undefined || dir.uid === uid) && (dir.mode & 0o022) === 0,
    "token_file_unsafe", "~/.config/signalgrid must be a real directory owned by this account and not group/other writable");
  // One descriptor for the checks and the read: O_NOFOLLOW refuses a symlink at open, the checks are made on the opened file.
  let fd;
  try { fd = fs.openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
  catch (e) { if (e?.code === "ENOENT") return fromKeychain(); stop("token_file_unsafe", "token file could not be opened safely (symlink or unreadable)"); }
  try {
    const st = fs.fstatSync(fd);
    need(st.isFile(), "token_file_unsafe", "token file is not a regular file");
    need(uid === undefined || st.uid === uid, "token_file_unsafe", "token file is not owned by this account");
    need((st.mode & 0o077) === 0, "token_file_unsafe", "token file must be mode 600 (no group/other bits)");
    need(st.size <= 4096, "token_malformed", "token file is too large");
    const raw = String(fs.readFileSync(fd, "utf8")).replace(/\r?\n$/, "");
    need(/^[A-Za-z0-9_.-]{20,255}$/.test(raw), "token_malformed", "token file does not hold a single token value");
    return raw;
  } finally { fs.closeSync(fd); }
}

// The only origin a real request may go to: scheme, exact hostname and port, compared whole. A URL built
// from file data (a branch, a number, a path) can change the path, never where the token is sent.
export const FORGE_ORIGINS = Object.freeze([new URL(GITLAB.api).origin]);

/** The parsed URL when it is on an allow-listed origin and carries no credentials; otherwise ForgeError host_refused. */
export function allowedRequestUrl(url, origins = FORGE_ORIGINS) {
  let parsed;
  try { parsed = new URL(url); } catch { stop("host_refused", "request URL does not parse"); }
  need(parsed.username === "" && parsed.password === "", "host_refused", "request URL carries credentials");
  need(origins.includes(parsed.origin), "host_refused", `${parsed.origin} is not an allow-listed forge origin`);
  return parsed;
}

/** A fetch transport limited to `origins` (exact). Fails closed before any network I/O on any other URL. */
export function createFetchTransport({ origins = FORGE_ORIGINS } = {}) {
  const allowed = Object.freeze([...origins]);
  return async (request) => fetchFrom(allowedRequestUrl(request?.url, allowed), request);
}

/** Default transport: Node's fetch to the GitLab origin only, no redirects, bounded time. */
export const fetchTransport = createFetchTransport();

async function fetchFrom(target, { method, headers, body }) {
  const response = await fetch(target.href, { method, headers, body, redirect: "error", signal: AbortSignal.timeout(60_000) });
  // The size cap applies while the body streams in, not after a large download has already landed.
  const chunks = [];
  let size = 0;
  if (response.body) {
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) { await response.body.cancel?.().catch(() => {}); throw new ForgeError("bad_body", `${method} response exceeds ${MAX_BODY_BYTES} bytes`); }
      chunks.push(chunk);
    }
  }
  const text = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
  return { status: response.status, url: response.url, headers: { get: (name) => response.headers.get(name) }, text };
}

function cleanMessage(text) {
  try {
    const value = JSON.parse(text);
    const m = value?.message ?? value?.error;
    const s = typeof m === "string" ? m : m ? JSON.stringify(m) : "";
    return s.replace(/[\x00-\x1f\x7f]/g, " ").slice(0, 200);
  } catch { return ""; }
}

// The mark openOrUpdate leaves at the end of a description it wrote: the sha256 of the text before it. A later
// update overwrites only a description that still carries a matching mark.
const OWNER_MARK = /\n\n<!-- forge\.mjs description sha256:([0-9a-f]{64}) -->$/;
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
export function withOwnerMark(body) { return `${body}\n\n<!-- forge.mjs description sha256:${sha256(body)} -->`; }
export function ownedByTool(description) {
  const m = OWNER_MARK.exec(description ?? "");
  return !!m && sha256(description.slice(0, m.index)) === m[1];
}

/** GitLab client over an injected transport. `token` is a function so it is read at call time. */
export function createGitLabForge({ transport = fetchTransport, token = () => readGitLabToken(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), readbackTries = 5 } = {}) {
  async function call(method, path, { query, body, expect } = {}) {
    const qs = query ? "?" + new URLSearchParams(query).toString() : "";
    const url = `${GITLAB.api}${path}${qs}`;
    const secret = token();
    const headers = { "PRIVATE-TOKEN": secret, Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let res;
    try { res = await transport({ method, url, headers, body: body === undefined ? undefined : JSON.stringify(body) }); }
    catch (e) { if (e instanceof ForgeError) throw e; stop("transport_failed", `${method} ${path}: ${e?.name ?? "error"}`); }
    need(res && Number.isInteger(res.status), "transport_failed", `${method} ${path}: no status`);
    if (!(expect ?? [200]).includes(res.status)) {
      const hint = cleanMessage(res.text).split(secret).join("[redacted]");
      const retryAfter = res.status === 429 ? res.headers?.get?.("retry-after") : null;
      const seconds = typeof retryAfter === "string" && /^[0-9]+$/.test(retryAfter) ? Number(retryAfter) : NaN;
      const retryHint = Number.isSafeInteger(seconds) ? `; retry after ${seconds} s` : "";
      stop(res.status === 401 ? "unauthorized" : res.status === 403 ? "forbidden" : res.status === 404 ? "not_found" : res.status === 429 ? "rate_limited" : "http_error",
        `${method} ${path} returned HTTP ${res.status}${hint ? ` (${hint})` : ""}${retryHint}`);
    }
    need(typeof res.url !== "string" || res.url === "" || res.url === url, "unexpected_url", `${method} ${path}: response came from another URL`);
    need(typeof res.text === "string" && Buffer.byteLength(res.text) <= MAX_BODY_BYTES, "bad_body", `${method} ${path}: body missing or too large`);
    let value;
    try { value = JSON.parse(res.text); } catch { stop("bad_body", `${method} ${path}: body is not JSON`); }
    return { value, headers: res.headers };
  }

  function mr(raw) {
    need(raw && typeof raw === "object" && !Array.isArray(raw), "bad_record", "merge request is not an object");
    need(Number.isSafeInteger(raw.iid) && raw.iid > 0, "bad_record", "merge request iid");
    need(raw.project_id === GITLAB.projectId && raw.target_project_id === GITLAB.projectId && raw.source_project_id === GITLAB.projectId,
      "wrong_project", `merge request !${raw.iid} is not inside ${GITLAB.path} (or comes from a fork)`);
    const url = `${GITLAB.web}/-/merge_requests/${raw.iid}`;
    need(raw.web_url === url && GITLAB_MR_URL.test(url), "wrong_project", `merge request !${raw.iid} URL is not canonical`);
    need(typeof raw.source_branch === "string" && typeof raw.target_branch === "string", "bad_record", "merge request branches");
    need(raw.sha === null || (typeof raw.sha === "string" && SHA.test(raw.sha)), "bad_record", "merge request sha");
    need(typeof raw.draft === "boolean" && typeof raw.state === "string" && typeof raw.title === "string", "bad_record", "merge request fields");
    return { number: raw.iid, url, headBranch: raw.source_branch, headSha: raw.sha, baseBranch: raw.target_branch,
      draft: raw.draft, state: raw.state, title: raw.title, body: typeof raw.description === "string" ? raw.description : "" };
  }

  /** Every page of a list endpoint; pagination must prove it reached the last page. */
  async function pages(path, query, map = mr, key = (item) => item.number) {
    const out = [], seen = new Set();
    for (let page = 1; ; page += 1) {
      need(page <= MAX_PAGES, "pagination_uncertain", `${path}: more than ${MAX_PAGES} pages`);
      const { value, headers } = await call("GET", path, { query: { ...query, per_page: String(PER_PAGE), page: String(page) } });
      need(Array.isArray(value), "bad_body", `${path}: list body is not an array`);
      const xPage = headers?.get?.("x-page"), next = headers?.get?.("x-next-page");
      need(xPage === String(page) && typeof next === "string", "pagination_uncertain", `${path}: page ${page} lacks x-page/x-next-page`);
      need(value.length <= PER_PAGE, "pagination_uncertain", `${path}: page ${page} is larger than requested`);
      for (const row of value) {
        const item = map(row);
        need(!seen.has(key(item)), "pagination_uncertain", `${path}: ${key(item)} appeared twice`);
        seen.add(key(item));
        out.push(item);
      }
      if (next === "") return out;
      need(next === String(page + 1), "pagination_uncertain", `${path}: next page ${JSON.stringify(next)} after ${page}`);
    }
  }

  async function read(number) {
    need(Number.isSafeInteger(number) && number > 0, "bad_input", "merge request number");
    const item = mr((await call("GET", `/merge_requests/${number}`)).value);
    need(item.number === number, "readback_mismatch", `asked for !${number}, got !${item.number}`);
    return item;
  }

  async function listOpen() {
    const all = await pages("/merge_requests", { state: "opened", order_by: "created_at", sort: "asc" });
    need(all.every((m) => m.state === "opened"), "bad_record", "an open-list row is not open");
    return all;
  }

  async function findForHead(branch, { target } = {}) {
    need(validBranch(branch) && (target === undefined || validBranch(target)), "bad_input", "branch name");
    const rows = await pages("/merge_requests", { state: "opened", source_branch: branch, ...(target ? { target_branch: target } : {}) });
    need(rows.every((m) => m.headBranch === branch && m.state === "opened" && (!target || m.baseBranch === target)), "bad_record", "server filter returned another branch");
    return rows;
  }

  /** Read until GitLab has computed the head sha (it can lag creation briefly); a different sha is never retried. */
  async function verifiedReadback(number, { source, target, sha, title, draft = true }) {
    for (let attempt = 1; ; attempt += 1) {
      const item = await read(number);
      need(item.headBranch === source && item.baseBranch === target, "readback_mismatch", `!${number} branches differ from the request`);
      need(item.state === "opened" && item.draft === draft, "readback_mismatch", `!${number} is not open${draft ? " as a draft" : ""}`);
      if (title !== undefined) need(item.title === title, "readback_mismatch", `!${number} title differs`);
      if (item.headSha === sha) return item;
      need(item.headSha === null && attempt < readbackTries, "readback_mismatch", `!${number} head ${item.headSha ?? "unknown"} is not the pushed ${sha}`);
      await sleep(2000);
    }
  }

  function draftTitle(title) {
    need(typeof title === "string" && title.trim().length > 0 && !/[\r\n\0]/.test(title) && title.length <= 255, "bad_input", "title");
    return /^draft:\s/i.test(title) ? title : `Draft: ${title}`;
  }
  function checkRequest({ source, target, sha, body }) {
    need(validBranch(source) && validBranch(target) && source !== target, "bad_input", "source/target branch");
    need(![GITLAB.base, "main"].includes(source) && !/^(?:codex|queue-issuance|signalgrid-claim-slots)\//.test(source), "bad_input", "refusing a protected or foreign source branch");
    need(typeof sha === "string" && SHA.test(sha), "bad_input", "head sha");
    need(typeof body === "string" && !body.includes("\0") && Buffer.byteLength(body) < 1_000_000, "bad_input", "description");
  }

  /** Open a draft MR for an already-pushed branch. Refuses when one is already open (readback-only, no replay). */
  async function createDraft({ source, target = GITLAB.base, sha, title, body = "", owned = false }) {
    checkRequest({ source, target, sha, body });
    if (owned) body = withOwnerMark(body);
    const t = draftTitle(title);
    const existing = await findForHead(source, { target });
    need(existing.length === 0, "already_open", `an open merge request already exists for ${source}: ${existing.map((m) => m.url).join(" ")}`);
    const created = mr((await call("POST", "/merge_requests", { body: { source_branch: source, target_branch: target, title: t, description: body, remove_source_branch: false }, expect: [201] })).value);
    return verifiedReadback(created.number, { source, target, sha, title: t, draft: true });
  }

  /**
   * gh-pr.mjs semantics: look first; update the one open MR for this head, else create a draft. An MR this tool
   * does not own any more is left alone and reported: one a person marked ready (not a draft, so never flipped
   * back), or one whose description no longer matches the mark this tool wrote (a person edited it).
   */
  async function openOrUpdate({ source, target = GITLAB.base, sha, title, body = "" }) {
    checkRequest({ source, target, sha, body });
    const t = draftTitle(title);
    const existing = await findForHead(source, { target });
    need(existing.length <= 1, "ambiguous", `${existing.length} open merge requests for ${source}`);
    if (existing.length === 0) return { verb: "opened", mr: await createDraft({ source, target, sha, title, body, owned: true }) };
    const n = existing[0].number;
    if (!existing[0].draft) return { verb: `left !${n} unchanged: a person marked it ready`, mr: await verifiedReadback(n, { source, target, sha, draft: false }) };
    if (!ownedByTool(existing[0].body)) return { verb: `left !${n} unchanged: its description was edited by a person`, mr: await verifiedReadback(n, { source, target, sha, draft: true }) };
    const updated = mr((await call("PUT", `/merge_requests/${n}`, { body: { title: t, description: withOwnerMark(body) } })).value);
    need(updated.number === n, "readback_mismatch", "update answered for another merge request");
    return { verb: `updated !${n}`, mr: await verifiedReadback(n, { source, target, sha, title: t, draft: true }) };
  }

  async function comment(number, body) {
    need(Number.isSafeInteger(number) && number > 0, "bad_input", "merge request number");
    need(typeof body === "string" && body.trim().length > 0 && Buffer.byteLength(body) < 1_000_000, "bad_input", "comment body");
    const { value } = await call("POST", `/merge_requests/${number}/notes`, { body: { body }, expect: [201] });
    need(value && Number.isSafeInteger(value.id) && value.id > 0 && value.body === body
      && (value.noteable_iid === undefined || value.noteable_iid === number), "readback_mismatch", "note was not recorded as sent");
    return { id: value.id, number };
  }

  async function close(number) {
    need(Number.isSafeInteger(number) && number > 0, "bad_input", "merge request number");
    mr((await call("PUT", `/merge_requests/${number}`, { body: { state_event: "close" } })).value);
    const after = await read(number);
    need(after.state === "closed", "readback_mismatch", `!${number} is ${after.state} after close`);
    return after;
  }

  function diffPath(row) {
    need(row && typeof row.new_path === "string" && typeof row.old_path === "string" && row.new_path.length > 0, "bad_record", "diff entry paths");
    return row.deleted_file === true ? row.old_path : row.new_path;
  }

  /**
   * What the lane tick's publication readback needs, read fresh (GET only): every MR in any state for
   * branch -> target; with a sha and exactly one MR, that MR, its changed paths (waiting a bounded time
   * while GitLab is still computing a non-empty diff), the commit's parents and the branch head.
   * It asserts identity only; the tick decides what the facts mean.
   */
  async function publicationReadback({ branch, target = GITLAB.base, sha }) {
    need(validBranch(branch) && validBranch(target) && (sha === undefined || SHA.test(sha)), "bad_input", "branch, target or sha");
    const mrs = await pages("/merge_requests", { state: "all", source_branch: branch, target_branch: target });
    need(mrs.every((m) => m.headBranch === branch && m.baseBranch === target), "bad_record", "server filter returned another branch");
    const out = { format: "signalgrid-gitlab-publication-readback/v1", mrs, mr: null, files: null, commit: null, branch: null };
    if (sha === undefined || mrs.length !== 1) return out;
    out.mr = await read(mrs[0].number);
    for (let attempt = 1; ; attempt += 1) {
      out.files = await pages(`/merge_requests/${out.mr.number}/diffs`, {}, diffPath, (path) => path);
      if (out.files.length > 0 || attempt >= readbackTries) break;
      await sleep(5000);
    }
    const commit = (await call("GET", `/repository/commits/${sha}`)).value;
    need(commit?.id === sha && Array.isArray(commit.parent_ids) && commit.parent_ids.every((p) => SHA.test(p)), "readback_mismatch", "commit readback");
    out.commit = { id: commit.id, parents: commit.parent_ids };
    const head = (await call("GET", `/repository/branches/${encodeURIComponent(branch)}`)).value;
    need(head?.name === branch && SHA.test(head?.commit?.id ?? ""), "readback_mismatch", "branch readback");
    out.branch = { name: head.name, sha: head.commit.id };
    return out;
  }

  return { createDraft, openOrUpdate, listOpen, findForHead, read, comment, close, publicationReadback };
}

/** build-tick's in-flight lines: head<TAB>title<TAB>body, whitespace collapsed (same shape as its gh --jq). */
export function inflightTsv(rows) {
  const flat = (s) => String(s ?? "").replace(/\s+/g, " ");
  return rows.map((m) => `${m.headBranch}\t${flat(m.title)}\t${flat(m.body)}`).join("\n");
}

// ── self-test: a fake transport, no network ──────────────────────────────────
export async function selfTest() {
  const checks = [];
  const t = (name, ok) => checks.push([name, !!ok]);
  const throwsCode = async (fn, code) => { try { await fn(); return false; } catch (e) { return e instanceof ForgeError && e.code === code; } };
  const SHA1 = "a".repeat(40), SHA2 = "b".repeat(40), TOKEN = "synthetic-selftest-token-0000";
  const row = (iid, extra = {}) => ({ iid, project_id: GITLAB.projectId, source_project_id: GITLAB.projectId, target_project_id: GITLAB.projectId,
    web_url: `${GITLAB.web}/-/merge_requests/${iid}`, source_branch: `claude/b${iid}`, target_branch: GITLAB.base, sha: SHA1,
    draft: true, state: "opened", title: `Draft: t${iid}`, description: `body\n${iid}`, ...extra });
  const hdr = (h) => ({ get: (n) => (n in h ? h[n] : null) });
  function fake(routes) {
    const calls = [];
    const transport = async (req) => {
      calls.push(req);
      for (const [match, reply] of routes) {
        if (match(req)) {
          const r = typeof reply === "function" ? reply(req) : reply;
          return { status: r.status ?? 200, url: req.url, headers: hdr(r.headers ?? { "x-page": new URL(req.url).searchParams.get("page") ?? "1", "x-next-page": "" }), text: r.text ?? JSON.stringify(r.json) };
        }
      }
      return { status: 599, url: req.url, headers: hdr({}), text: "{}" };
    };
    return { calls, forge: createGitLabForge({ transport, token: () => TOKEN, sleep: async () => {} }) };
  }
  const is = (method, frag) => (req) => req.method === method && req.url.includes(frag);

  // detection
  t("detect: gitlab ssh", detectForge("git@gitlab.com:DanFashauer/signalgrid-review-hub.git") === "gitlab");
  t("detect: gitlab https, mixed case, no .git", detectForge("https://gitlab.com/danfashauer/SignalGrid-Review-Hub") === "gitlab");
  t("detect: github ssh", detectForge("git@github.com:DanFashauer/SignalGrid-Review-Hub.git") === "github");
  t("detect: other gitlab project is neither", detectForge("git@gitlab.com:someone/signalgrid-review-hub.git") === null);
  t("detect: lookalike host is neither", detectForge("https://gitlab.com.evil.example/DanFashauer/signalgrid-review-hub.git") === null);
  t("detect: userinfo-bearing https URL is neither", detectForge("https://someuser@gitlab.com/DanFashauer/signalgrid-review-hub.git") === null);

  // token
  const fsOf = ({ dir = { isDirectory: () => true, isSymbolicLink: () => false, uid: 501, mode: 0o040700 }, file = { isFile: () => true, uid: 501, mode: 0o100600, size: 40 }, content = TOKEN, openError, dirError } = {}) => ({
    lstatSync: () => { if (!dir) throw Object.assign(new Error(dirError ?? "ENOENT"), { code: dirError ?? "ENOENT" }); return dir; },
    openSync: () => { if (openError) throw Object.assign(new Error(openError), { code: openError }); return 7; },
    fstatSync: () => file, readFileSync: () => content, closeSync: () => {} });
  const tok = (o, env = {}, uid = 501, keychain = () => null) => readGitLabToken({ env, home: "/h", uid, fs: fsOf(o), keychain });
  t("token: env wins", tok({ dir: null }, { GITLAB_TOKEN: TOKEN }) === TOKEN);
  t("token: malformed env value refused", await throwsCode(() => tok({}, { GITLAB_TOKEN: "two words here" }), "token_malformed"));
  t("token: disabled marker refuses even an env token", await throwsCode(() => tok({}, { GITLAB_TOKEN: TOKEN, SIGNALGRID_NO_FORGE_TOKEN: "1" }), "token_disabled"));
  t("token: disabled marker refuses the file", await throwsCode(() => tok({}, { SIGNALGRID_NO_FORGE_TOKEN: "1" }), "token_disabled"));
  t("token: file 600 accepted", tok({ content: TOKEN + "\n" }) === TOKEN);
  t("token: file 644 refused", await throwsCode(() => tok({ file: { isFile: () => true, uid: 501, mode: 0o100644, size: 40 } }), "token_file_unsafe"));
  t("token: other owner refused", await throwsCode(() => tok({}, {}, 502), "token_file_unsafe"));
  t("token: symlink refused at open (O_NOFOLLOW)", await throwsCode(() => tok({ openError: "ELOOP" }), "token_file_unsafe"));
  t("token: group-writable directory refused", await throwsCode(() => tok({ dir: { isDirectory: () => true, isSymbolicLink: () => false, uid: 501, mode: 0o040770 } }), "token_file_unsafe"));
  t("token: symlinked directory refused", await throwsCode(() => tok({ dir: { isDirectory: () => false, isSymbolicLink: () => true, uid: 501, mode: 0o120777 } }), "token_file_unsafe"));
  t("token: missing refused", await throwsCode(() => tok({ openError: "ENOENT" }), "token_missing"));
  t("token: Keychain used when the file is absent", tok({ openError: "ENOENT" }, {}, 501, () => TOKEN) === TOKEN && tok({ dir: null }, {}, 501, () => TOKEN) === TOKEN);
  t("token: Keychain never consulted for an unsafe file", await throwsCode(() => tok({ openError: "ELOOP" }, {}, 501, () => TOKEN), "token_file_unsafe"));
  t("token: Keychain never consulted when the directory cannot be inspected", await throwsCode(() => tok({ dir: null, dirError: "EACCES" }, {}, 501, () => TOKEN), "token_file_unsafe"));
  t("token: malformed Keychain value refused", await throwsCode(() => tok({ openError: "ENOENT" }, {}, 501, () => "two words"), "token_malformed"));
  t("token: Keychain helper off macOS, failing, or for another host yields none", keychainToken({ platform: "linux" }) === null
    && keychainToken({ platform: "darwin", run: () => ({ status: 1, stdout: "" }) }) === null
    && keychainToken({ platform: "darwin", run: () => ({ status: 0, stdout: "host=example.com\npassword=" + TOKEN + "\n" }) }) === null
    && keychainToken({ platform: "darwin", run: () => ({ status: 0, stdout: "host=gitlab.com\npassword=" + TOKEN + "\n" }) }) === TOKEN);
  t("token: two lines refused", await throwsCode(() => tok({ content: TOKEN + "\nmore" }), "token_malformed"));
  // transport identity
  {
    const forge = createGitLabForge({ token: () => TOKEN, transport: async (req) => ({ status: 302, url: req.url, headers: hdr({ location: "https://elsewhere.example/" }), text: "" }) });
    t("http: a 3xx is an error, never followed", await throwsCode(() => forge.read(1), "http_error"));
    const moved = createGitLabForge({ token: () => TOKEN, transport: async () => ({ status: 200, url: "https://gitlab.com/api/v4/projects/1/merge_requests/1", headers: hdr({}), text: "{}" }) });
    t("http: a response from another URL is refused", await throwsCode(() => moved.read(1), "unexpected_url"));
  }
  // ownership mark
  t("mark: a description this tool wrote is owned", ownedByTool(withOwnerMark("body\ntext")));
  t("mark: an edited description is not owned", !ownedByTool(withOwnerMark("body").replace("body", "edited")) && !ownedByTool("plain text"));

  // list: success, header use, no token in URL
  {
    const { calls, forge } = fake([[is("GET", "/merge_requests?"), { json: [row(1), row(2, { draft: false })] }]]);
    const rows = await forge.listOpen();
    t("list: two rows", rows.length === 2 && rows[1].draft === false && rows[0].url.endsWith("/merge_requests/1"));
    t("list: token only in PRIVATE-TOKEN header", calls.every((c) => c.headers["PRIVATE-TOKEN"] === TOKEN && !c.url.includes(TOKEN)));
    t("list: inflight tsv collapses whitespace", inflightTsv(rows).split("\n")[0] === "claude/b1\tDraft: t1\tbody 1");
  }
  // pagination
  {
    const { forge } = fake([[is("GET", "/merge_requests?"), (req) => {
      const p = new URL(req.url).searchParams.get("page");
      return p === "1" ? { json: [row(1)], headers: { "x-page": "1", "x-next-page": "2" } } : { json: [row(2)], headers: { "x-page": "2", "x-next-page": "" } };
    }]]);
    t("pagination: follows x-next-page", (await forge.listOpen()).map((m) => m.number).join() === "1,2");
  }
  for (const [name, headers] of [["missing x-next-page", { "x-page": "1" }], ["wrong x-page", { "x-page": "2", "x-next-page": "" }], ["skipping next page", { "x-page": "1", "x-next-page": "5" }]]) {
    const { forge } = fake([[is("GET", "/merge_requests?"), { json: [row(1)], headers }]]);
    t(`pagination: ${name} is uncertain, not empty`, await throwsCode(() => forge.listOpen(), "pagination_uncertain"));
  }
  {
    const { forge } = fake([[is("GET", "/merge_requests?"), (req) => ({ json: [row(1)], headers: { "x-page": new URL(req.url).searchParams.get("page"), "x-next-page": String(Number(new URL(req.url).searchParams.get("page")) + 1) } })]]);
    t("pagination: duplicate row across pages refused", await throwsCode(() => forge.listOpen(), "pagination_uncertain"));
  }
  // HTTP failures
  for (const [status, code] of [[401, "unauthorized"], [403, "forbidden"], [404, "not_found"], [500, "http_error"]]) {
    const { forge } = fake([[() => true, { status, json: { message: `${status} x` } }]]);
    t(`list: HTTP ${status} is ${code}`, await throwsCode(() => forge.listOpen(), code));
  }
  {
    const { forge } = fake([[() => true, { text: '[{"iid":1,' }]]);
    t("list: truncated JSON refused", await throwsCode(() => forge.listOpen(), "bad_body"));
  }
  {
    const { forge } = fake([[() => true, { json: { message: "x" } }]]);
    t("list: object instead of array refused", await throwsCode(() => forge.listOpen(), "bad_body"));
  }
  {
    const { forge } = fake([[() => true, { json: [row(1, { project_id: 1 })] }]]);
    t("list: wrong project refused", await throwsCode(() => forge.listOpen(), "wrong_project"));
  }
  {
    const { forge } = fake([[() => true, { json: [row(1, { source_project_id: 42 })] }]]);
    t("list: fork MR refused", await throwsCode(() => forge.listOpen(), "wrong_project"));
  }
  {
    const { forge } = fake([[() => true, { json: [row(1, { web_url: "https://gitlab.com/other/x/-/merge_requests/1" })] }]]);
    t("list: non-canonical URL refused", await throwsCode(() => forge.listOpen(), "wrong_project"));
  }
  {
    const forge = createGitLabForge({ transport: async () => { throw new Error("ECONNRESET"); }, token: () => TOKEN });
    t("list: transport failure is an error", await throwsCode(() => forge.listOpen(), "transport_failed"));
  }
  {
    const forge = createGitLabForge({ transport: async () => ({ status: 200, headers: hdr({}), text: "[]" }), token: () => readGitLabToken({ env: {}, home: "/nonexistent-selftest", keychain: () => null }) });
    t("list: missing token stops before any request", await throwsCode(() => forge.listOpen(), "token_missing"));
  }
  // find + read
  {
    const { forge } = fake([[is("GET", "source_branch=claude%2Fb1"), { json: [row(1)] }], [is("GET", "/merge_requests/1"), { json: row(1) }]]);
    t("find: one row for head", (await forge.findForHead("claude/b1")).length === 1);
    t("read: one MR", (await forge.read(1)).headSha === SHA1);
  }
  {
    const { forge } = fake([[is("GET", "source_branch="), { json: [row(7)] }]]);
    t("find: server returning another branch refused", await throwsCode(() => forge.findForHead("claude/b1"), "bad_record"));
  }
  {
    const { forge } = fake([[is("GET", "/merge_requests/3"), { json: row(4) }]]);
    t("read: other iid refused", await throwsCode(() => forge.read(3), "readback_mismatch"));
  }
  // create
  const createRoutes = (readSha, extra = {}) => [
    [is("GET", "source_branch="), { json: [] }],
    [is("POST", "/merge_requests"), (req) => { const b = JSON.parse(req.body); return { status: 201, json: row(9, { source_branch: b.source_branch, title: b.title, sha: null }) }; }],
    [is("GET", "/merge_requests/9"), { json: row(9, { source_branch: "claude/x", title: "Draft: hello", sha: readSha, ...extra }) }],
  ];
  {
    const { calls, forge } = fake(createRoutes(SHA1));
    const m = await forge.createDraft({ source: "claude/x", sha: SHA1, title: "hello", body: "b" });
    const post = calls.find((c) => c.method === "POST");
    t("create: draft prefix, target Alpha, verified readback", m.number === 9 && m.draft && JSON.parse(post.body).title === "Draft: hello" && JSON.parse(post.body).target_branch === GITLAB.base);
    t("create: URL is canonical", GITLAB_MR_URL.test(m.url));
  }
  {
    const { forge } = fake(createRoutes(SHA2));
    t("create: sha mismatch on readback refused", await throwsCode(() => forge.createDraft({ source: "claude/x", sha: SHA1, title: "hello" }), "readback_mismatch"));
  }
  {
    const { forge } = fake(createRoutes(null));
    t("create: sha never computed refused after bounded retries", await throwsCode(() => forge.createDraft({ source: "claude/x", sha: SHA1, title: "hello" }), "readback_mismatch"));
  }
  {
    const { forge } = fake(createRoutes(SHA1, { draft: false }));
    t("create: non-draft readback refused", await throwsCode(() => forge.createDraft({ source: "claude/x", sha: SHA1, title: "hello" }), "readback_mismatch"));
  }
  {
    const { forge } = fake([[is("GET", "source_branch="), { json: [row(5, { source_branch: "claude/x" })] }]]);
    t("create: already open refuses (no replay)", await throwsCode(() => forge.createDraft({ source: "claude/x", sha: SHA1, title: "hello" }), "already_open"));
  }
  {
    const { forge } = fake([[is("GET", "source_branch="), { json: [] }], [is("POST", "/merge_requests"), { status: 409, json: { message: ["Another open merge request already exists"] } }]]);
    t("create: HTTP 409 refused", await throwsCode(() => forge.createDraft({ source: "claude/x", sha: SHA1, title: "hello" }), "http_error"));
  }
  for (const source of ["SignalGrid_Alpha", "main", "codex/x", "queue-issuance/y", "../x"]) {
    const { calls, forge } = fake([]);
    t(`create: source ${source} refused before any request`, await throwsCode(() => forge.createDraft({ source, sha: SHA1, title: "x" }), "bad_input") && calls.length === 0);
  }
  // open-or-update
  {
    const { calls, forge } = fake([[is("GET", "source_branch="), { json: [row(5, { source_branch: "claude/x", description: withOwnerMark("old") })] }],
      [is("PUT", "/merge_requests/5"), { json: row(5, { source_branch: "claude/x", title: "Draft: new" }) }],
      [is("GET", "/merge_requests/5"), { json: row(5, { source_branch: "claude/x", title: "Draft: new" }) }]]);
    const r = await forge.openOrUpdate({ source: "claude/x", sha: SHA1, title: "new", body: "b2" });
    t("open-or-update: updates the existing MR it owns", r.verb === "updated !5" && calls.some((c) => c.method === "PUT") && !calls.some((c) => c.method === "POST")
      && ownedByTool(JSON.parse(calls.find((c) => c.method === "PUT").body).description));
  }
  for (const [name, extra] of [["marked ready by a person", { draft: false, title: "t5", description: withOwnerMark("old") }], ["description edited by a person", { description: "a person wrote this" }]]) {
    const { calls, forge } = fake([[is("GET", "source_branch="), { json: [row(5, { source_branch: "claude/x", ...extra })] }],
      [is("GET", "/merge_requests/5"), { json: row(5, { source_branch: "claude/x", ...extra }) }]]);
    const r = await forge.openOrUpdate({ source: "claude/x", sha: SHA1, title: "new", body: "b2" });
    t(`open-or-update: an MR ${name} is left unchanged and reported`, /^left !5 unchanged/.test(r.verb) && !calls.some((c) => c.method === "PUT" || c.method === "POST"));
  }
  // comment + close
  {
    const { forge } = fake([[is("POST", "/notes"), (req) => ({ status: 201, json: { id: 77, body: JSON.parse(req.body).body, noteable_iid: 5 } })]]);
    t("comment: recorded", (await forge.comment(5, "hi")).id === 77);
  }
  {
    const { forge } = fake([[is("POST", "/notes"), { status: 201, json: { id: 77, body: "other" } }]]);
    t("comment: altered body refused", await throwsCode(() => forge.comment(5, "hi"), "readback_mismatch"));
  }
  {
    const { forge } = fake([[is("PUT", "/merge_requests/5"), { json: row(5, { state: "closed" }) }], [is("GET", "/merge_requests/5"), { json: row(5, { state: "closed" }) }]]);
    t("close: verified closed", (await forge.close(5)).state === "closed");
  }
  // publication readback
  {
    const routes = (diffs) => [[is("GET", "state=all"), { json: [row(9, { source_branch: "brain/job-j1" })] }],
      [is("GET", "/merge_requests/9/diffs"), { json: diffs }],
      [is("GET", "/merge_requests/9"), { json: row(9, { source_branch: "brain/job-j1" }) }],
      [is("GET", `/repository/commits/${SHA1}`), { json: { id: SHA1, parent_ids: [SHA2] } }],
      [is("GET", "/repository/branches/brain%2Fjob-j1"), { json: { name: "brain/job-j1", commit: { id: SHA1 } } }]];
    const { calls, forge } = fake(routes([{ old_path: "docs/a.md", new_path: "docs/a.md" }, { old_path: "docs/gone.md", new_path: "docs/gone.md", deleted_file: true }]));
    const r = await forge.publicationReadback({ branch: "brain/job-j1", sha: SHA1 });
    t("readback: MR, paths, commit parents and branch head", r.mrs.length === 1 && r.mr.number === 9 && r.files.join() === "docs/a.md,docs/gone.md"
      && r.commit.parents.join() === SHA2 && r.branch.sha === SHA1 && calls.every((c) => c.method === "GET"));
    const none = fake([[is("GET", "state=all"), { json: [] }]]);
    const r0 = await none.forge.publicationReadback({ branch: "brain/job-j1" });
    t("readback: no MR is an empty list (existence check), nothing else read", r0.mrs.length === 0 && r0.mr === null && none.calls.length === 1);
    const empty = fake(routes([]));
    t("readback: a diff that stays empty is reported empty after bounded retries", (await empty.forge.publicationReadback({ branch: "brain/job-j1", sha: SHA1 })).files.length === 0
      && empty.calls.filter((c) => c.url.includes("/diffs")).length === 5);
    const bad = fake([[is("GET", "state=all"), { json: [row(9, { source_branch: "brain/job-j1" })] }], [is("GET", "/diffs"), { json: [{ old_path: "a", new_path: "a" }] }],
      [is("GET", "/merge_requests/9"), { json: row(9, { source_branch: "brain/job-j1" }) }], [is("GET", "/repository/commits/"), { json: { id: SHA2, parent_ids: [] } }]]);
    t("readback: a commit that is not the asked sha refuses", await throwsCode(() => bad.forge.publicationReadback({ branch: "brain/job-j1", sha: SHA1 }), "readback_mismatch"));
  }
  // CLI parsing
  {
    const p = parseArgs(["create-draft", "--title", "--body-file", "--body-file", "/tmp/b"]);
    t("cli: a title equal to a flag name stays the title", p.get("--title") === "--body-file" && p.get("--body-file") === "/tmp/b");
    t("cli: an unknown flag is refused", await throwsCode(() => parseArgs(["read", "--numbr", "1"]), "bad_input"));
    t("cli: a repeated flag is refused", await throwsCode(() => parseArgs(["read", "--number", "1", "--number", "2"]), "bad_input"));
    t("cli: a flag without a value is refused", await throwsCode(() => parseArgs(["read", "--number"]), "bad_input"));
  }
  // errors never carry the token
  {
    const { forge } = fake([[() => true, { status: 401, json: { message: `bad ${TOKEN}` } }]]);
    let msg = "";
    try { await forge.listOpen(); } catch (e) { msg = e.message; }
    t("errors: a server echo of the token is scrubbed from the message", msg.includes("HTTP 401") && !msg.includes(TOKEN));
  }

  const failed = checks.filter(([, ok]) => !ok);
  for (const [n, ok] of checks) console.log(`  ${ok ? "ok" : "FAIL"} — ${n}`);
  console.log(`\nforge self-test ${failed.length === 0 ? "passed" : "FAILED"} (${checks.length - failed.length}/${checks.length})`);
  return failed.length === 0 ? 0 : 1;
}

// ── CLI ──────────────────────────────────────────────────────────────────────
/** `<op> --flag value ...`: every flag known, given once, followed by its own value; a value is never re-read as a flag. */
export function parseArgs(argv) {
  const FLAGS = new Set(["--origin", "--format", "--branch", "--target", "--number", "--source", "--sha", "--title", "--body-file"]);
  const out = new Map();
  for (let i = 1; i < argv.length; i += 2) {
    const flag = argv[i], value = argv[i + 1];
    if (!FLAGS.has(flag)) throw new ForgeError("bad_input", `unknown argument ${JSON.stringify(String(flag).slice(0, 40))}`);
    if (out.has(flag)) throw new ForgeError("bad_input", `${flag} given twice`);
    if (value === undefined) throw new ForgeError("bad_input", `${flag} needs a value`);
    out.set(flag, value);
  }
  return out;
}

async function main(argv) {
  const op = argv[0];
  if (op === "--self-test") return selfTest();
  const args = parseArgs(argv);
  const val = (n) => args.get(n);
  if (op === "detect") {
    const kind = detectForge(val("--origin"));
    if (!kind) { console.error("forge: origin is neither the canonical GitHub nor the canonical GitLab repository"); return 3; }
    console.log(kind);
    return 0;
  }
  const forge = createGitLabForge();
  const num = () => { const n = Number(val("--number")); if (!Number.isSafeInteger(n) || n <= 0 || String(n) !== val("--number")) throw new ForgeError("bad_input", "--number"); return n; };
  const body = () => {
    const f = val("--body-file");
    if (!f) throw new ForgeError("bad_input", "--body-file is required");
    const fd = openSync(f, constants.O_RDONLY);
    try {
      if (fstatSync(fd).size >= 1_000_000) throw new ForgeError("bad_input", "--body-file is too large");
      return readFileSync(fd, "utf8");
    } finally { closeSync(fd); }
  };
  const req = () => ({ source: val("--source"), target: val("--target") ?? GITLAB.base, sha: val("--sha"), title: val("--title"), body: body() });
  let out;
  if (op === "list-open") {
    const rows = await forge.listOpen();
    if (val("--format") === "inflight-tsv") { const s = inflightTsv(rows); if (s) console.log(s); return 0; }
    out = rows;
  } else if (op === "find-head") out = await forge.findForHead(val("--branch"), { target: val("--target") });
  else if (op === "read") out = await forge.read(num());
  else if (op === "create-draft") out = await forge.createDraft(req());
  else if (op === "open-or-update") out = await forge.openOrUpdate(req());
  else if (op === "comment") out = await forge.comment(num(), body());
  else if (op === "publication-readback") out = await forge.publicationReadback({ branch: val("--branch"), target: val("--target") ?? GITLAB.base, sha: val("--sha") });
  else { console.error("usage: forge.mjs detect|list-open|find-head|read|create-draft|open-or-update|comment|publication-readback|--self-test"); return 2; }
  console.log(JSON.stringify(out));
  return 0;
}

if (isMainModule(process.argv[1], import.meta.url)) {
  let code;
  try { code = await main(process.argv.slice(2)); }
  catch (e) {
    const token = process.env.GITLAB_TOKEN;
    let msg = e instanceof ForgeError ? e.message : `unexpected ${e?.name ?? "error"}`;
    if (token) msg = msg.split(token).join("[redacted]");
    console.error(`forge: ${msg}`);
    code = 1;
  }
  process.exit(code);
}
