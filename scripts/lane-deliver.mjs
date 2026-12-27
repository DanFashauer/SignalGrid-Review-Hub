// lane-deliver.mjs — write a lane artifact and DELIVER it in one step, on a path
// that never touches the caller's checkout and never rides a code branch.
//
//   pnpm run lane:deliver send "subject" "body…"
//   pnpm run lane:deliver ack <message-id> "what I did"
//   pnpm run lane:deliver heartbeat <routine-id> "quiet | acted: what"
//   pnpm run lane:deliver batch ops.json        # [{op:"ack",id,note},{op:"send",subject,body},{op:"heartbeat",routine,result}]
//                                               # + {op:"raise",doing,blocked,need,who,domain?,where?,covers?[],physical?:true} / {op:"take",id} / {op:"clear",id,resolution}
//                                               #   (a raised hand — artifacts/raised-hands/, scripts/raise-hand.mjs, DR-054)
//
//   The commit carries the mail directories and, when a message file was added,
//   the regenerated docs/agent/SURFACE_REVIEW_COVERAGE.md when it changed (it prints no file counts, so mail alone never moves it).
//   A genuine first heartbeat may additionally clear only its own waiting fields
//   in the existing routines registry, in the same gated artifact commit.
//   flags: --dry-run        build and gate the commit, push nothing, keep nothing
//          --via-pr         compatibility flag; both lanes already use a mail PR
//          --trailer "K: v" append a commit trailer (repeatable)
//          --allow-ungated  deliver even when mainline lacks a gate script (named
//                           in the output; never the default — see step 3)
//          --no-wake        skip the mailbox-PR comment
//          --receipt <file> required for Mac mutation entry; persist exact
//                           submission binding before the push
//   lane:deliver readback <receipt> verifies canonical landing without mutations
//   lane:deliver check-transport [<receipt>] checks the local origin before recovery
//   add --resolved-hand <id> to require that exact hand is now resolved in canonical
//   --pending-cadence <tick-token> <Bash-PID> is only for the actual owned tick:
//   fixed 120-minute read cadence, exit 6 means deferred and never canonical success.
//
// WHY THIS EXISTS (2026-09-05, owner: "this is not working and causing delay").
// The channel's law was "the push is the delivery", and three things made the
// push late. The cloud lane's acks and heartbeats rode its CODE branch, so they
// were held whenever that branch carried an open pull request — mail queued
// behind a ten-minute CI run it had nothing to do with. Both lanes had to run
// three commands after writing (add, commit, push) and the third was the one
// that got skipped. And a message written into a checkout mid-task sat there
// until the task finished. So this script does the whole delivery itself, from a
// throwaway worktree at origin/SignalGrid_Alpha:
//
//   Both lanes → push lane/<lane>-mail-<stamp>; GitLab push options open its MR.
//                The MR never arms its own auto-merge: the serial merge queue
//                lands it outside a Mac window. Canonical branch rules apply equally to
//                Mac and cloud credentials. A published branch is still pending
//                until its PR passes the required checks and actually merges.
//
// The caller's checkout is never modified: no branch switch, no stash, no
// commit on the branch the caller is working on.
//
// Exit 0 means accepted submission, still pending canonical merge. Exit 3
// requires readback of an unconfirmed mutation; exit 4 means pending landing.
// GitLab uses Git only, without gh or an API token. Retained GitHub receipts
// keep their legacy gh recovery path and its PR-tool handoff semantics.
// Exit 7 retains the original attempt when GitLab delivery/readback is unavailable.
//
// FAIL CLOSED. Every artifact is gated inside the worktree by the same checks CI
// runs (`check-lane-messages.mjs`; `check-scheduled-routines.mjs` for a
// heartbeat) BEFORE the commit exists. A rejected push is reported with the
// branch it tried, never retried into a different ref. The clock stamps artifact
// instants, branch names and readback observations; it never authorizes replay.
import { MERGE_HOLD_REF, mergeHoldState } from "./lib/merge-hold.mjs";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, ftruncateSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { currentLane } from "./lib/lane-identity.mjs";
import { checkTickOwner } from "./lib/lane-attempt-store.mjs";
import { ReadbackEvidence } from "./lib/lane-readback.mjs";
import { GITLAB, GITLAB_MR_URL } from "./lib/forge.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MAINLINE = "SignalGrid_Alpha";
const MAIL_DIRS = ["artifacts/lane-messages", "artifacts/agent-heartbeats", "artifacts/raised-hands"];
const COVERAGE_SCRIPT = "scripts/check-surface-review-coverage.mjs";
const COVERAGE_PAGE = "docs/agent/SURFACE_REVIEW_COVERAGE.md";
const MAILBOX_FILE = "docs/agent/lane-mailbox.json";
const ROUTINES_FILE = "docs/agent/scheduled-routines.json";
const GITLAB_DELIVERY_HOLD = 7;
const LEGACY_REPOSITORY = "danfashauer/signalgrid-review-hub";
const LEGACY_GITHUB_ORIGINS = new Set([
  `https://github.com/${LEGACY_REPOSITORY}`,
  `https://github.com/${LEGACY_REPOSITORY}.git`,
  `git@github.com:${LEGACY_REPOSITORY}.git`,
  `ssh://git@github.com/${LEGACY_REPOSITORY}.git`,
]);
const MIGRATED_GITLAB_ORIGINS = new Set([
  "https://gitlab.com/DanFashauer/signalgrid-review-hub",
  "https://gitlab.com/DanFashauer/signalgrid-review-hub.git",
  "git@gitlab.com:DanFashauer/signalgrid-review-hub.git",
  "ssh://git@gitlab.com/DanFashauer/signalgrid-review-hub.git",
]);

let publicationAttempted = false;
process.on("uncaughtException", (error) => {
  const code = publicationAttempted ? 3 : 1;
  console.error(`lane-deliver: unexpected error: ${error.message}; ${publicationAttempted ? "READBACK ONLY, no resend" : "no publication attempted"}`);
  process.exit(code);
});

function die(msg, code = 2) {
  console.error(`lane-deliver: ${msg}`);
  process.exit(code);
}

// Operational bookkeeping only: a first heartbeat ends its own declared wait.
// It grants no trigger, schedule, write scope, consent or merge permission.
function firstHeartbeatRegistry(text, registry, row, targetExists, now) {
  if (row.status !== "awaiting-activation") return null;
  if (registry.routines.filter((item) => item.id === row.id).length !== 1) die("first heartbeat: ambiguous routine identity");
  if (targetExists) die("first heartbeat: waiting row already carries a heartbeat; preserve state for review");
  const since = typeof row.awaitingSince === "string" ? Date.parse(row.awaitingSince) : NaN;
  // An owner-signed extension still in force carries the wait past 30 days. Its full shape is checked here:
  // this write deletes the field, so the routines gate never sees it again.
  const fallback = row.fallbackAtBound;
  const day = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s ?? "") ? Date.parse(s) : NaN);
  const signedOn = day(fallback?.signedOn), until = day(fallback?.until);
  const extended = fallback?.action === "extend" && Boolean(fallback.signedBy) && fallback.signedBy === row.authorizedBy &&
    Number.isFinite(signedOn) && signedOn <= now.getTime() && Number.isFinite(until) && until > now.getTime();
  if (!Number.isFinite(since) || since > now.getTime() || (now.getTime() - since > 30 * 86400000 && !extended) ||
      typeof row.awaitingReason !== "string" || row.awaitingReason.length < 40) {
    die("first heartbeat: waiting declaration is invalid or past its existing 30-day bound");
  }
  // Preserve the existing serialization. Duplicate object keys, unrecognized
  // formatting or lossy numbers must not be silently normalized by activation.
  const indent = [1, 2, 4, "\t"].find((space) => JSON.stringify(registry, null, space) + "\n" === text);
  if (indent === undefined) die("first heartbeat: registry serialization requires source review");
  const next = structuredClone(registry);
  const selected = next.routines.find((item) => item.id === row.id);
  for (const key of ["status", "awaitingReason", "awaitingSince", "fallbackAtBound"]) delete selected[key];
  return JSON.stringify(next, null, indent) + "\n";
}


// The gate consumes only flat JSON heartbeat artifacts. Refuse an indirect or
// outside target before a write, even when the later schema gate will fail.
function heartbeatTarget(wt, path) {
  if (typeof path !== "string" || !/^artifacts\/agent-heartbeats\/[a-zA-Z0-9][a-zA-Z0-9._-]*\.json$/.test(path)) {
    die("heartbeat: target must be a flat JSON file in artifacts/agent-heartbeats");
  }
  let parent = wt;
  for (const part of ["artifacts", "agent-heartbeats"]) {
    parent = join(parent, part);
    if (!present(parent)) mkdirSync(parent);
    if (!lstatSync(parent).isDirectory()) die("heartbeat: indirect artifact directory refused");
  }
  const target = join(wt, path);
  if (present(target)) {
    const st = lstatSync(target);
    if (!st.isFile() || st.nlink !== 1) die("heartbeat: indirect artifact file refused");
  }
  return target;
}
function writeHeartbeat(target, text) {
  const fd = openSync(target, constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW, 0o644);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1) throw Error("heartbeat: indirect opened artifact refused");
    ftruncateSync(fd, 0);
    writeFileSync(fd, text, "utf8");
  } finally { closeSync(fd); }
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, ...opts });
  return { code: r.status ?? -1, out: `${r.stdout ?? ""}`, err: `${r.stderr ?? ""}` };
}
function git(args, cwd = repo) {
  return run("git", args, { cwd });
}
function gitCapture(args, cwd = repo) {
  const r = spawnSync("git", args, { cwd, maxBuffer: 16 * 1024 * 1024 });
  return { status: r.status ?? null, signal: r.signal ?? null, error: r.error ? (r.error.code ?? r.error.name ?? "unknown") : null,
    stdout: Buffer.from(r.stdout ?? ""), stderr: Buffer.from(r.stderr ?? "") };
}
const digest = raw => createHash("sha256").update(raw).digest("hex");
function mergeHold(cwd) {
  return mergeHoldState({
    env: process.env,
    now: Date.now(), // the wall clock is read here, at the edge; the library stays pure
    lsRemote: git(["ls-remote", "origin", MERGE_HOLD_REF], cwd),
    // committer time of the exact tip subjectOf just fetched (epoch ms), or null.
    commitTimeOf: (sha) => {
      const t = git(["log", "-1", "--format=%ct", sha], cwd);
      return t.code === 0 && /^\d+$/.test(t.out.trim()) ? Number(t.out.trim()) * 1000 : null;
    },
    // The subject is read for the EXACT tip ls-remote observed. If the ref moved
    // between the two reads, FETCH_HEAD differs and the answer is unknown (held),
    // never the old tip's subject reported as the current state.
    subjectOf: (sha) => {
      const f = git(["fetch", "--quiet", "--no-tags", "origin", MERGE_HOLD_REF], cwd);
      if (f.code !== 0) return null;
      const fetched = git(["rev-parse", "FETCH_HEAD"], cwd);
      if (fetched.code !== 0 || fetched.out.trim() !== sha) return null;
      const s = git(["log", "-1", "--format=%s", sha], cwd);
      return s.code === 0 ? s.out.trim() : null;
    },
  });
}
function exactText(raw) {
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw);
  if (!Buffer.from(text).equals(raw)) throw Error("Git output is not exact UTF-8");
  return text;
}
function mustGit(args, cwd, what) {
  const r = git(args, cwd);
  if (r.code !== 0) die(`${what}: git ${args.join(" ")} failed\n${r.err || r.out}`, 1);
  return r.out.trim();
}

// ── argument parsing ──────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const flags = { dryRun: false, noWake: false, allowUngated: false, trailers: [] };
const positional = [];
for (let i = 0; i < argv.length; i += 1) {
  const a = argv[i];
  if (a === "--dry-run") flags.dryRun = true;
  else if (a === "--via-pr") continue;
  else if (a === "--no-wake") flags.noWake = true;
  else if (a === "--pending-cadence") {
    flags.pendingCadence = { token: argv[++i], shellPid: argv[++i] };
  }
  else if (a === "--allow-ungated") flags.allowUngated = true;
  else if (a === "--resolved-hand") {
    const id = argv[++i];
    if (!/^[a-z0-9][a-z0-9-]{0,127}$/.test(id ?? "")) die("--resolved-hand requires an exact safe hand id");
    flags.resolvedHand = id;
  }
  else if (a === "--receipt") {
    const v = argv[++i];
    if (!v || v.startsWith("--")) die("--receipt needs an unused local file");
    flags.receipt = resolve(v);
  } else if (a === "--trailer") {
    const v = argv[i + 1];
    if (!v) die("--trailer needs a value");
    flags.trailers.push(v);
    i += 1;
  } else positional.push(a);
}
const [cmd, ...rest] = positional;
if (flags.resolvedHand && cmd !== "readback") die("--resolved-hand is readback-only");
if (flags.pendingCadence && cmd !== "readback") die("--pending-cadence is readback-only");
if (cmd === "check-transport" && rest.length > 1) die("usage: lane:deliver check-transport [<original-receipt>]");
const ALLOW_UNGATED = flags.allowUngated;

/** @returns {Array<{op:string,[k:string]:string}>} */
function parseOps() {
  if (cmd === "send") {
    const [subject, ...body] = rest;
    if (!subject || body.length === 0) die('usage: lane:deliver send "subject" "body…"');
    return [{ op: "send", subject, body: body.join(" ") }];
  }
  if (cmd === "ack") {
    const [id, ...note] = rest;
    if (!id) die('usage: lane:deliver ack <message-id> ["what I did"]');
    return [{ op: "ack", id, note: note.join(" ") }];
  }
  if (cmd === "heartbeat") {
    const [routine, ...result] = rest;
    if (!routine || result.length === 0) die('usage: lane:deliver heartbeat <routine-id> "quiet | acted: what"');
    return [{ op: "heartbeat", routine, result: result.join(" ") }];
  }
  if (cmd === "batch") {
    const [file] = rest;
    if (!file || !existsSync(file)) die("usage: lane:deliver batch <ops.json> (a JSON array of {op, …})");
    let ops;
    try {
      ops = JSON.parse(readFileSync(file, "utf8"));
    } catch (e) {
      die(`${file} is not JSON: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!Array.isArray(ops) || ops.length === 0) die(`${file} must be a non-empty JSON array of operations`);
    for (const o of ops) {
      if (!o || typeof o !== "object" || !["send", "ack", "heartbeat", "raise", "take", "clear"].includes(o.op)) {
        die(`unknown op in ${file}: ${JSON.stringify(o)} (send | ack | heartbeat | raise | take | clear)`);
      }
    }
    return ops;
  }
  die(`unknown command "${cmd ?? ""}". Try: send | ack | heartbeat | batch`);
}


// Old loaded Bash can acquire new JS through its canonical checkout. Require its
// new caller ABI before even inspecting Git, rather than letting it publish
// without an independent parent attempt. A filename is not an execution grant;
// the caller still owns its durable one-attempt intent and exact finalization.
const mutationLane = ["send", "ack", "heartbeat", "batch"].includes(cmd) ? currentLane() : null;
if (mutationLane === "mac") {
  if (!flags.receipt) die("Mac mutation requires --receipt before repository access; legacy caller held", 1);
  try {
    for (const path of [flags.receipt, ...[".push.json", ".push.raw.json", ".push-ref.json", ".push-ref.raw.json"].map(suffix => flags.receipt + suffix)]) {
      try { lstatSync(path); throw Error("receipt or original push evidence was already used"); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    const parent = dirname(flags.receipt);
    const fd = openSync(parent, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try {
      const actual = fstatSync(fd), named = lstatSync(parent);
      if (!actual.isDirectory() || !named.isDirectory() || actual.dev !== named.dev || actual.ino !== named.ino
          || (typeof process.getuid === "function" && actual.uid !== process.getuid()) || (actual.mode & 0o022)) {
        throw Error("receipt parent is not an owned private directory");
      }
    } finally { closeSync(fd); }
  } catch {
    die("Mac mutation receipt destination is unavailable or already used; READBACK ONLY, no repository access", 1);
  }
}

// These local Git queries honor effective URL rewriting without opening a
// transport. A change, duplicate, or foreign push destination cannot select
// the GitLab route.
function localOrigin(args) {
  const env = { ...process.env };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR"]) delete env[key];
  return run("git", args, { cwd: repo, env, timeout: 3000, maxBuffer: 16384 });
}
function exactOriginUrl(result) {
  return result.code === 0 && result.out.endsWith("\n") ? result.out.slice(0, -1) : "";
}
function singleEffectiveOrigin(selected, matches) {
  const fetch = exactOriginUrl(localOrigin(["remote", "get-url", "--all", "origin"]));
  const push = exactOriginUrl(localOrigin(["remote", "get-url", "--push", "--all", "origin"]));
  return fetch === selected && matches(push) &&
    [fetch, push].every(url => exactOriginUrl(localOrigin(["ls-remote", "--get-url", url])) === url);
}

// Unknown identity never grants access to another forge's retained history.
const originArgs = ["remote", "get-url", "origin"];
const remoteUrl = cmd === "check-transport" ? localOrigin(originArgs) : git(originArgs);
const selectedOrigin = exactOriginUrl(remoteUrl);
const gitlab = MIGRATED_GITLAB_ORIGINS.has(selectedOrigin);
if ((mutationLane !== null || cmd === "readback" || cmd === "check-transport") &&
    gitlab && !singleEffectiveOrigin(selectedOrigin, url => MIGRATED_GITLAB_ORIGINS.has(url))) {
  die("GitLab lane origin is ambiguous or rewritten; original evidence retained, no publication attempted", GITLAB_DELIVERY_HOLD);
}
const slugMatch = /github\.com[:/]([^/]+)\/([^/.]+)(?:\.git)?$/.exec(remoteUrl.out.trim());
const repoSlug = gitlab ? GITLAB.path : remoteUrl.code === 0 && slugMatch ? `${slugMatch[1]}/${slugMatch[2]}` : null;
if (cmd === "check-transport") {
  const matchesLegacy = url => LEGACY_GITHUB_ORIGINS.has(url.toLowerCase());
  if (!gitlab && (!matchesLegacy(selectedOrigin) || !singleEffectiveOrigin(selectedOrigin, matchesLegacy))) {
    die("lane delivery origin is not registered; original evidence retained, no publication attempted");
  }
  if (rest.length === 1) {
    const held = "original receipt repository is unverified; original evidence retained, no publication attempted";
    try {
      const { value } = receiptRead(resolve(rest[0]));
      if (gitlab ? value?.forge !== "gitlab" || value.repository !== GITLAB.path
        : value?.forge !== undefined || typeof value?.repository !== "string" || value.repository.toLowerCase() !== LEGACY_REPOSITORY) die(held, gitlab ? GITLAB_DELIVERY_HOLD : 2);
    } catch (error) {
      if (error.code !== "ENOENT") die(held, gitlab ? GITLAB_DELIVERY_HOLD : 2);
    }
  }
  process.exit(0);
}

// One command shape for publication and its immutable raw receipt binding.
// Push options request an MR only; the merge queue owns landing.
function pushArgs(target, title, forge) {
  const options = [];
  if (forge === "gitlab") {
    if (typeof title !== "string" || !title || title.length > 120 || /[\x00-\x1f\x7f]/.test(title)) throw Error("invalid GitLab merge request title");
    options.push("-o", "merge_request.create", "-o", `merge_request.target=${MAINLINE}`, "-o", `merge_request.title=${title}`);
  } else if (forge !== undefined) throw Error("unregistered receipt transport");
  return ["push", ...options, "origin", `HEAD:refs/heads/${target}`];
}
const receiptPushCommand = r => ["git", ...pushArgs(r.target, r.title, r.forge)];
const truthGit = args => run("git", ["--no-replace-objects", "-c", "core.fsmonitor=false", ...args],
  { cwd: repo, env: { ...process.env, GIT_GRAFT_FILE: "/dev/null" } });

function gitlabMrUrl(output) {
  const urls = new Set((output.match(/https:\/\/gitlab\.com\/[^\s<>]+/g) ?? []).filter(url => GITLAB_MR_URL.test(url)));
  if (urls.size !== 1) return null;
  const [url] = urls, number = Number(url.split("/").at(-1));
  return Number.isSafeInteger(number) && number > 0 ? url : null;
}

// The pinned tick still constructs GitHub-shaped links for its own generated
// notification. Translate its location at this forge boundary; never rewrite
// the saved operation/attempt or unrelated hand and message content.
function handLocation(o) {
  if (!gitlab || o.op !== "raise" || !/^pending-heartbeat-[a-f0-9]{64}$/.test(o.id ?? "") ||
      o.who !== "cloud lane" || o.domain !== "lane" || o.doing !== "canonical delivery of a Mac heartbeat" || typeof o.where !== "string") return o.where;
  const prefix = `https://github.com/${GITLAB.path}/`;
  if (!o.where.toLowerCase().startsWith(prefix.toLowerCase())) return o.where;
  const suffix = o.where.slice(prefix.length), mr = /^pull\/([1-9][0-9]*)$/.exec(suffix);
  if (mr && Number.isSafeInteger(Number(mr[1]))) return `${GITLAB.web}/-/merge_requests/${mr[1]}`;
  const compare = `compare/${MAINLINE}...`;
  if (suffix.startsWith(compare)) {
    let topic;
    try { topic = decodeURIComponent(suffix.slice(compare.length)); } catch { return o.where; }
    if (/^lane\/(mac|cloud)-mail-\d{8}-\d{6}Z-[a-f0-9]{12}$/.test(topic)) return `${GITLAB.web}/-/tree/${encodeURIComponent(topic)}`;
  }
  return o.where;
}

// Immutable private receipts bind a caller's one attempt to its exact Git data.
// Readback uses GET/fetch only; it never repeats a publication mutation.
function receiptWrite(path, value) {
  writeFileSync(path, JSON.stringify(value) + "\n", { flag: "wx", mode: 0o600, flush: true });
}
function receiptRead(path, canonical = false) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.size > 1024 * 1024) throw Error("owned regular receipt required");
    const raw = readFileSync(fd);
    const after = fstatSync(fd);
    if (["dev", "ino", "size", "mtimeMs", "ctimeMs"].some(key => st[key] !== after[key]) || raw.length !== st.size) throw Error("receipt changed during read");
    const value = JSON.parse(exactText(raw));
    if (canonical && !Buffer.from(JSON.stringify(value) + "\n").equals(raw)) throw Error("captured Git record is not its exact representation");
    return { value, sha256: digest(raw) };
  } finally { closeSync(fd); }
}
// Raw buffers are committed before UTF-8 decoding or refusal/GET interpretation.
// A partial capture is evidence, never permission to publish with another ID.
function captureWrite(prefix, binding, command, result) {
  const raw = { ...binding, kind: binding.kind + "-raw", command,
    status: result.status, signal: result.signal, error: result.error,
    stdout_base64: result.stdout.toString("base64"), stderr_base64: result.stderr.toString("base64"),
    stdout_sha256: digest(result.stdout), stderr_sha256: digest(result.stderr) };
  receiptWrite(prefix + ".raw.json", raw);
  let stdout = null, stderr = null, valid = false;
  try { stdout = exactText(result.stdout); stderr = exactText(result.stderr); valid = true; } catch { /* raw evidence remains exact */ }
  const terminal = { ...binding, command, status: result.status, signal: result.signal, error: result.error,
    stdout, stderr, stdout_sha256: raw.stdout_sha256, stderr_sha256: raw.stderr_sha256,
    raw_capture_sha256: digest(Buffer.from(JSON.stringify(raw) + "\n")), utf8_valid: valid };
  receiptWrite(prefix + ".json", terminal);
  return terminal;
}
function captureRead(prefix) {
  const terminal = receiptRead(prefix + ".json", true), raw = receiptRead(prefix + ".raw.json", true);
  const p = terminal.value, b = raw.value;
  if (p.raw_capture_sha256 !== raw.sha256 || b.kind !== p.kind + "-raw") throw Error("original raw Git capture differs");
  for (const key of ["version", "receipt_sha256", "repository", "base", "head", "target", "producer_head", "producer_source_sha256", "push_result_sha256", "command", "status", "signal", "error", "stdout_sha256", "stderr_sha256"]) {
    if (JSON.stringify(p[key]) !== JSON.stringify(b[key])) throw Error("raw Git capture binding differs");
  }
  for (const name of ["stdout", "stderr"]) {
    const encoded = b[name + "_base64"];
    if (typeof encoded !== "string") throw Error("raw Git bytes missing");
    const bytes = Buffer.from(encoded, "base64");
    if (bytes.toString("base64") !== encoded || digest(bytes) !== b[name + "_sha256"] || p.utf8_valid !== true || exactText(bytes) !== p[name]) throw Error("raw Git output or UTF-8 differs");
  }
  return terminal;
}
function present(path) {
  try { lstatSync(path); return true; } catch (error) { if (error.code === "ENOENT") return false; throw error; }
}
function originalPushRefusal(path, receipt) {
  if (!present(path + ".push.json")) {
    if (present(path + ".push.raw.json")) throw Error("original push capture is incomplete");
    return null; // Older receipt: only ordinary GET/canonical readback can resolve it.
  }
  const r = receipt.value, push = captureRead(path + ".push"), p = push.value;
  if (p.version !== 1 || p.kind !== "original-lane-push-terminal" || p.receipt_sha256 !== receipt.sha256 || !/^[a-f0-9]{40}$/.test(r.base ?? "") ||
      ["repository", "base", "head", "target", "producer_head", "producer_source_sha256"].some(key => p[key] !== r[key]) ||
      !/^[a-f0-9]{40}$/.test(p.producer_head ?? "") || !/^[a-f0-9]{64}$/.test(p.producer_source_sha256 ?? "") ||
      JSON.stringify(p.command) !== JSON.stringify(receiptPushCommand(r))) throw Error("original push terminal belongs to different source/receipt/ref");
  const source = gitCapture(["--no-replace-objects", "-c", "core.fsmonitor=false", "show", `${p.producer_head}:scripts/lane-deliver.mjs`]);
  if (source.status !== 0 || source.signal || source.error || digest(source.stdout) !== p.producer_source_sha256) throw Error("original producing source unavailable or changed");
  if (!Number.isInteger(p.status) || p.status <= 0 || p.status > 255 || p.signal !== null || p.error !== null ||
      !/GH006|GH013|remote rejected|protected branch|permission .+ denied/i.test(p.stderr + p.stdout)) return null;
  const prefix = path + ".push-ref";
  let observed;
  if (present(prefix + ".json")) observed = captureRead(prefix);
  else {
    if (present(prefix + ".raw.json")) throw Error("exact original ref capture is incomplete");
    const args = ["ls-remote", "origin", `refs/heads/${r.target}`], result = gitCapture(args);
    const binding = { version: 1, kind: "original-lane-push-ref-readback", receipt_sha256: receipt.sha256,
      push_result_sha256: push.sha256, repository: r.repository, head: r.head, target: r.target,
      producer_head: p.producer_head, producer_source_sha256: p.producer_source_sha256 };
    captureWrite(prefix, binding, ["git", ...args], result);
    observed = captureRead(prefix);
  }
  const q = observed.value;
  if (q.version !== 1 || q.kind !== "original-lane-push-ref-readback" || q.receipt_sha256 !== receipt.sha256 || q.push_result_sha256 !== push.sha256 ||
      ["repository", "head", "target", "producer_head", "producer_source_sha256"].some(key => q[key] !== p[key]) ||
      JSON.stringify(q.command) !== JSON.stringify(["git", "ls-remote", "origin", `refs/heads/${r.target}`]) ||
      q.status !== 0 || q.signal !== null || q.error !== null || q.stdout !== "") throw Error("exact original ref absence remains UNKNOWN");
  return { version: 1, kind: "original-push-refused", repository: r.repository, target: r.target,
    original_head: r.head, base: r.base, receipt_sha256: receipt.sha256, push_result_sha256: push.sha256,
    ref_readback_sha256: observed.sha256, remote_ref_state: "ABSENT", remote_oid: null,
    producer_head: p.producer_head, producer_source_sha256: p.producer_source_sha256,
    original_push_exit: p.status, publication_state: "KNOWN_REFUSED", no_replay: true, repair_only: true };
}
// steward_pending is a NEW permission: an unarmed OPEN PR reads as pending only
// when the original push is positively evidenced. The receipt must carry its
// producer binding, and the exact raw push capture must exist, bind this receipt,
// source, head and ref, and report a clean exit. Absent, partial or mismatched
// evidence returns false, so the receipt falls through to the legacy
// "unverified" outcome; nothing is inferred and no receipt is rewritten.
function stewardEvidence(path, receipt) {
  const r = receipt.value;
  if (r.steward_pending !== true) return false;
  if (!/^[a-f0-9]{40}$/.test(r.producer_head ?? "") || !/^[a-f0-9]{64}$/.test(r.producer_source_sha256 ?? "") || !/^[a-f0-9]{40}$/.test(r.base ?? "")) return false;
  if (!present(path + ".push.json") || !present(path + ".push.raw.json")) return false;
  let p;
  try { p = captureRead(path + ".push").value; } catch { return false; }
  if (p.version !== 1 || p.kind !== "original-lane-push-terminal" || p.receipt_sha256 !== receipt.sha256 ||
      ["repository", "base", "head", "target", "producer_head", "producer_source_sha256"].some(key => p[key] !== r[key]) ||
      JSON.stringify(p.command) !== JSON.stringify(receiptPushCommand(r)) ||
      p.status !== 0 || p.signal !== null || p.error !== null) return false;
  const source = gitCapture(["--no-replace-objects", "-c", "core.fsmonitor=false", "show", `${p.producer_head}:scripts/lane-deliver.mjs`]);
  return source.status === 0 && !source.signal && !source.error && digest(source.stdout) === p.producer_source_sha256;
}

function gitlabReadback(path, receipt, evidence) {
  const r = receipt.value;
  const unavailable = message => { throw Object.assign(Error(message), { deliveryUnavailable: true }); };
  const named = evidence.capture(["git", "ls-remote", "origin", `refs/heads/${MAINLINE}`], repo);
  const observation = named.prefix;
  if (named.status !== 0 || named.signal !== null || named.error !== null) unavailable("GitLab canonical readback unavailable; original attempt stays held");
  const row = exactText(named.stdout).trim().split(/\s+/);
  if (row.length !== 2 || !/^[a-f0-9]{40}$/.test(row[0]) || row[1] !== `refs/heads/${MAINLINE}`) unavailable("exact current GitLab canonical OID unavailable");
  const canonical = row[0]; // Never authorize landing from a mutable FETCH_HEAD.
  const fetched = git(["fetch", "--no-tags", "origin", canonical]);
  receiptWrite(`${observation}.fetch.json`, { exit: fetched.code, stdout: fetched.out, stderr: fetched.err });
  if (fetched.code) unavailable("GitLab canonical fetch unavailable; original attempt stays held");
  const ancestry = truthGit(["merge-base", "--is-ancestor", r.head, canonical]);
  if (ancestry.code !== 0) {
    if (ancestry.code !== 1 && truthGit(["cat-file", "-e", `${r.head}^{commit}`]).code === 0) throw Error("original canonical ancestry is unverified");
    if (!stewardEvidence(path, receipt)) throw Error("original GitLab submission is unconfirmed; preserve it for readback");
    const push = captureRead(path + ".push").value;
    const mr = gitlabMrUrl(push.stdout + "\n" + push.stderr);
    if (!mr) throw Error("original GitLab merge request identity is unconfirmed");
    const topic = git(["ls-remote", "origin", `refs/heads/${r.target}`]);
    receiptWrite(`${observation}.topic.json`, { exit: topic.code, stdout: topic.out, stderr: topic.err });
    if (topic.code) unavailable("GitLab original topic readback unavailable");
    const head = topic.out.trim().split(/\s+/);
    if (head.length !== 2 || !/^[a-f0-9]{40}$/.test(head[0]) || head[1] !== `refs/heads/${r.target}`) throw Error("original GitLab topic is absent or unconfirmed");
    const observed = new Date(), created = typeof r.at === "string" ? Date.parse(r.at) : NaN;
    if (!Number.isFinite(created) || created > observed.getTime()) throw Error("original GitLab attempt time is unconfirmed");
    console.log(`original GitLab topic ${r.target} @ ${r.head} is still pending protected merge; no new submission`);
    // Compatibility scalar names consumed by the pinned tick. On this Git-only
    // route created_at is the ORIGINAL ATTEMPT time; pr_head is the advertised
    // TOPIC head. The MR URL is from the bound original push, not a fresh API
    // observation. False records that this producer never requested auto-merge;
    // it does not establish today's MR setting, state, or CI outcome.
    console.log("GitLab pending metadata: original attempt age and advertised topic head; current MR settings and checks unverified");
    console.log("pending delivery observation " + JSON.stringify({ version: 1, repository: r.repository,
      target: r.target, original_head: r.head, receipt_sha256: receipt.sha256,
      pr_number: Number(mr.split("/").at(-1)), base: MAINLINE, pr_head: head[0],
      created_at: r.at, observed_at: observed.toISOString(), age_seconds: Math.floor((observed.getTime() - created) / 1000),
      merge_state: "UNKNOWN", check_state: "unknown", auto_merge_requested: false, steward_pending: true }));
    return 4;
  }
  // The first canonical first-parent commit containing the original topic is
  // its landing snapshot, including a steward refresh. Later heartbeats may
  // lawfully replace these blobs, so compare at landing, not at today's tip.
  if (!/^[a-f0-9]{40}$/.test(r.base ?? "") || truthGit(["merge-base", "--is-ancestor", r.base, r.head]).code) throw Error("original GitLab base differs");
  const history = truthGit(["rev-list", "--first-parent", "--reverse", `${r.base}..${canonical}`]);
  if (history.code) throw Error("canonical landing history unavailable");
  const chain = history.out.trim().split("\n");
  // A fast-forward has no separate merge snapshot. Choosing r.head would miss
  // payload edits in a refresh that was fast-forwarded with it. Require the
  // current canonical payload in that case; a later replacement stays held.
  const landing = chain.includes(r.head) ? canonical
    : chain.find(oid => /^[a-f0-9]{40}$/.test(oid) && truthGit(["merge-base", "--is-ancestor", r.head, oid]).code === 0);
  if (!landing) throw Error("original topic has no canonical landing snapshot");
  for (const b of r.blobs) {
    const actual = truthGit(["rev-parse", `${landing}:${b.path}`]);
    if (actual.code || actual.out.trim() !== b.oid) throw Error(`canonical blob differs: ${b.path}`);
  }
  verifyResolvedHand(r, canonical, observation);
  console.log(`canonical merge verified: GitLab @ ${landing}; original topic ${r.target} @ ${r.head}`);
  return 0;
}

function verifyResolvedHand(r, canonical, observation) {
  if (!flags.resolvedHand) return;
  const path = `artifacts/raised-hands/${flags.resolvedHand}.json`;
  const hands = r.blobs.filter(b => b.path.startsWith("artifacts/raised-hands/"));
  if (hands.length !== 1 || hands[0].path !== path) throw Error("original hand identity differs");
  const object = truthGit(["rev-parse", `${canonical}:${path}`]);
  receiptWrite(`${observation}.resolved-oid.json`, { canonical, path, exit: object.code, stdout: object.out, stderr: object.err });
  const oid = object.out.trim();
  if (object.code || !/^[a-f0-9]{40}$/.test(oid)) throw Error("current hand object unavailable");
  const body = truthGit(["cat-file", "blob", oid]);
  receiptWrite(`${observation}.resolved-hand.json`, { canonical, path, oid, exit: body.code, stdout: body.out, stderr: body.err });
  if (body.code) throw Error("current hand body unavailable");
  const hand = JSON.parse(body.out);
  if (hand.id !== flags.resolvedHand || hand.status !== "resolved" || typeof hand.resolution !== "string" || !hand.resolution.trim() || typeof hand.resolvedAt !== "string" || !Number.isFinite(Date.parse(hand.resolvedAt))) throw Error("current canonical hand is not resolved with evidence");
  console.log(`resolved hand ${oid}`);
}
function readback(path) {
  try {
    const receipt = receiptRead(path), r = receipt.value;
    if (r.version !== 1 || !/^lane\/(mac|cloud)-mail-\d{8}-\d{6}Z-[a-f0-9]{12}$/.test(r.target)
      || !/^[a-f0-9]{40}$/.test(r.head)
      || !Array.isArray(r.blobs) || !r.blobs.length
      || r.blobs.some(b => typeof b.path !== "string" || b.path.includes("..") || !/^[a-f0-9]{40}$/.test(b.oid)
        || (b.path !== ROUTINES_FILE && ![...MAIL_DIRS, COVERAGE_PAGE].some(p => b.path === p || b.path.startsWith(p + "/"))))) throw Error("invalid submission binding");
    if (!repoSlug || repoSlug !== r.repository) throw Error("receipt repository differs");
    if (gitlab ? r.forge !== "gitlab" : r.forge !== undefined) throw Object.assign(Error("receipt transport differs; original attempt stays held"), { deliveryUnavailable: gitlab });
    receiptPushCommand(r); // Refuse unregistered transport/title before any read.
    const evidence = new ReadbackEvidence(path, receipt.sha256, {
      pendingCadence: Boolean(flags.pendingCadence), resolvedHand: flags.resolvedHand ?? null,
      checkOwner: flags.pendingCadence ? () => checkTickOwner(repo, flags.pendingCadence.token, flags.pendingCadence.shellPid) : null,
    });
    const deferred = evidence.deferred();
    if (deferred) { console.log(deferred); return 6; }
    const refusal = originalPushRefusal(path, receipt);
    if (refusal) {
      console.log("original Git push was refused and its exact topic was observed absent; no resend or remote-quiet claim");
      console.log("refused delivery observation " + JSON.stringify(refusal));
      return 5;
    }
    if (gitlab) return gitlabReadback(path, receipt, evidence);
    const query = evidence.capture(["gh", "pr", "view", r.target, "--repo", r.repository, "--json", "number,state,baseRefName,headRefName,headRefOid,mergeCommit,autoMergeRequest,createdAt,mergeStateStatus,statusCheckRollup"], repo);
    const observation = query.prefix;
    if (query.status !== 0 || query.signal !== null || query.error !== null) throw Error("PR readback unavailable; original attempt stays held");
    const pr = JSON.parse(exactText(query.stdout)); // exact raw and actual terminal are durable before interpretation
    if (pr.baseRefName !== MAINLINE || !Number.isInteger(pr.number) || pr.number <= 0) throw Error("PR binding differs");
    if (pr.headRefName !== undefined && pr.headRefName !== null && pr.headRefName !== r.target) throw Error("PR topic binding differs");
    // steward_pending is in every receipt written since publications stopped arming
    // themselves, and counts only with positive push evidence (stewardEvidence). An
    // older receipt, or an unarmed PR without that evidence, still falls through to
    // "unverified". An armed PR is recognised only by a real (non-null) request.
    const armed = pr.autoMergeRequest !== null && typeof pr.autoMergeRequest === "object" && !Array.isArray(pr.autoMergeRequest);
    const steward = pr.state === "OPEN" && !armed && stewardEvidence(path, receipt);
    if (pr.state === "OPEN" && (armed || steward)) {
      const observed = new Date(), createdMs = typeof pr.createdAt === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(pr.createdAt) ? Date.parse(pr.createdAt) : NaN;
      const knownTime = Number.isFinite(createdMs) && createdMs <= observed.getTime();
      const states = Array.isArray(pr.statusCheckRollup) ? pr.statusCheckRollup.map(check => {
        if (check?.__typename === "CheckRun") {
          if (check.status !== "COMPLETED") return ["QUEUED", "IN_PROGRESS", "WAITING", "REQUESTED", "PENDING"].includes(check.status) ? "pending" : "unknown";
          if (["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "STALE"].includes(check.conclusion)) return "failed";
          return check.conclusion === "SUCCESS" ? "success" : "unknown";
        }
        if (check?.__typename === "StatusContext") return ({ SUCCESS: "success", PENDING: "pending", FAILURE: "failed", ERROR: "failed" })[check.state] ?? "unknown";
        return "unknown";
      }) : [];
      const checkState = states.includes("failed") ? "failed" : states.includes("unknown") || !states.length ? "unknown" : states.includes("pending") ? "pending" : "success";
      const mergeState = ["BEHIND", "BLOCKED", "CLEAN", "DIRTY", "DRAFT", "HAS_HOOKS", "UNKNOWN", "UNSTABLE"].includes(pr.mergeStateStatus) ? pr.mergeStateStatus : "UNKNOWN";
      const bound = pr.headRefName === r.target && typeof pr.headRefOid === "string" && /^[a-f0-9]{40}$/.test(pr.headRefOid);
      console.log(`original PR ${pr.number} is still pending protected merge; no new submission`);
      console.log("pending delivery observation " + JSON.stringify({ version: 1, repository: r.repository,
        target: bound ? r.target : null, original_head: r.head, receipt_sha256: receipt.sha256,
        pr_number: pr.number, base: MAINLINE, pr_head: bound ? pr.headRefOid : null,
        created_at: knownTime ? pr.createdAt : null, observed_at: observed.toISOString(),
        age_seconds: knownTime ? Math.floor((observed.getTime() - createdMs) / 1000) : null,
        merge_state: mergeState, check_state: checkState,
        auto_merge_requested: armed ? true : pr.autoMergeRequest === null ? false : null,
        ...(steward ? { steward_pending: true } : {}) }));
      return 4;
    }
    if (pr.state !== "MERGED" || !/^[a-f0-9]{40}$/.test(pr.mergeCommit?.oid ?? "")) throw Error(`PR ${pr.number} is ${pr.state}; canonical delivery remains unverified`);
    const named = git(["ls-remote", "origin", `refs/heads/${MAINLINE}`]);
    receiptWrite(`${observation}.canonical.json`, { exit: named.code, stdout: named.out, stderr: named.err });
    const row = named.out.trim().split(/\s+/);
    if (named.code || row.length !== 2 || !/^[a-f0-9]{40}$/.test(row[0]) || row[1] !== `refs/heads/${MAINLINE}`) throw Error("exact current canonical OID unavailable");
    const canonical = row[0]; // immutable; another fetch may change FETCH_HEAD
    const fetched = git(["fetch", "--no-tags", "origin", canonical]);
    receiptWrite(`${observation}.fetch.json`, { exit: fetched.code, stdout: fetched.out, stderr: fetched.err });
    if (fetched.code || truthGit(["merge-base", "--is-ancestor", pr.mergeCommit.oid, canonical]).code || truthGit(["merge-base", "--is-ancestor", r.head, pr.mergeCommit.oid]).code) throw Error("merge is not verified in freshly fetched canonical ancestry");
    for (const b of r.blobs) {
      const actual = truthGit(["rev-parse", `${pr.mergeCommit.oid}:${b.path}`]);
      if (actual.code || actual.out.trim() !== b.oid) throw Error(`canonical blob differs: ${b.path}`);
    }
    verifyResolvedHand(r, canonical, observation);
    console.log(`canonical merge verified: PR ${pr.number} @ ${pr.mergeCommit.oid}; original topic ${r.target} @ ${r.head}`);
    return 0;
  } catch (e) { console.error(`RAISED HAND: ${e.message}; READBACK ONLY, no mutation`); return e.deliveryUnavailable ? GITLAB_DELIVERY_HOLD : 3; }
}
if (cmd === "readback") {
  if (rest.length !== 1) die("usage: lane:deliver readback <original-submission-receipt>");
  process.exit(readback(resolve(rest[0])));
}

const ops = parseOps();
const lane = mutationLane ?? currentLane();
const now = new Date();
const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z").replace("T", "-");

// ── 1. a throwaway worktree at the CURRENT mainline ───────────────────────────
console.log(`lane-deliver — this machine is the ${lane.toUpperCase()} lane`);
const fetched = git(["fetch", "--quiet", "origin", MAINLINE]);
if (fetched.code !== 0) die(`cannot fetch origin/${MAINLINE}: ${fetched.err.trim()} — a delivery needs the remote`, 1);
const base = mustGit(["rev-parse", `origin/${MAINLINE}`], repo, "resolving mainline");
const wt = mkdtempSync(join(tmpdir(), "sg-lane-deliver-"));
// The exit hook covers success, refusals and dry runs. A cleanup failure after
// publication keeps the original attempt readback-only; an abrupt kill may leave it.
process.on("exit", () => {
  try {
    git(["worktree", "remove", "--force", wt], repo);
    rmSync(wt, { recursive: true, force: true });
    git(["worktree", "prune"], repo);
  }
  catch (error) {
    process.exitCode = publicationAttempted ? 3 : 1;
    console.error(`lane-deliver: owned worktree cleanup failed: ${error.message}; ${publicationAttempted ? "READBACK ONLY, no resend" : "no publication attempted"}`);
  }
});
mustGit(["worktree", "add", "--quiet", "--detach", wt, base], repo, "creating the worktree");
console.log(`  worktree    ${wt} @ ${base} (origin/${MAINLINE})`);

{
  // ── 2. the operations, written INTO the worktree by the caller's own CLI ────
  // SIGNALGRID_LANE_REPO points lane-message.mjs at the worktree, so the file
  // lands where the commit is built and the caller's checkout stays untouched.
  const summary = [];
  const env = { ...process.env, SIGNALGRID_LANE_REPO: wt, SIGNALGRID_LANE: lane };
  let activatedRegistryText = null;
  let touchesHeartbeat = false;
  let touchesHands = false;
  for (const o of ops) {
    if (o.op === "send") {
      // `supersedes` (one id or a list) withdraws earlier messages by reference —
      // the writer refuses an id that does not exist in the worktree's mailbox.
      const sup = o.supersedes === undefined ? [] : Array.isArray(o.supersedes) ? o.supersedes : [o.supersedes];
      const args = [join(repo, "scripts/lane-message.mjs"), "send", o.subject, o.body];
      for (const s of sup) args.push("--supersedes", String(s));
      const r = run("node", args, { cwd: wt, env });
      if (r.code !== 0) die(`send refused:\n${r.err || r.out}`, r.code);
      const id = /wrote .*[\\/]([^\\/]+)\.json/.exec(r.out)?.[1] ?? "(id?)";
      summary.push(`send ${id}`);
    } else if (o.op === "ack") {
      const args = [join(repo, "scripts/lane-message.mjs"), "ack", o.id];
      if (o.note) args.push(o.note);
      const r = run("node", args, { cwd: wt, env });
      if (r.code !== 0) die(`ack refused:\n${r.err || r.out}`, r.code);
      summary.push(`ack ${o.id}`);
    } else if (o.op === "heartbeat") {
      // A heartbeat for a routine the registry does not declare is exactly the
      // "undeclared always-on lane" the routines gate calls fatal. Refuse here,
      // before a commit exists, rather than let the gate fail after.
      const registryPath = join(wt, ROUTINES_FILE);
      // One descriptor for the read, the check and any first-heartbeat rewrite: a path
      // reopened after the check could name a different file by the time it is written.
      const registryFd = (() => {
        try { return openSync(registryPath, constants.O_RDWR | constants.O_NOFOLLOW); }
        catch (e) { if (e?.code === "ENOENT") return null; throw e; }
      })();
      try {
      const registryText = registryFd === null ? null : readFileSync(registryFd, "utf8");
      const registry = registryText === null ? null : JSON.parse(registryText);
      const row = registry?.routines?.find((r) => r.id === o.routine);
      if (!row) die(`heartbeat: "${o.routine}" is not a routine declared in ${ROUTINES_FILE}`);
      if (!row.heartbeatPath) die(`heartbeat: "${o.routine}" declares no heartbeat path (${row.heartbeatPathReason ?? "no reason given"})`);
      if (!o.result || !String(o.result).trim()) die("heartbeat: an empty result is not evidence — say 'quiet' or what was done");
      const target = heartbeatTarget(wt, row.heartbeatPath);
      const activated = firstHeartbeatRegistry(registryText, registry, row, existsSync(target), now);
      if (activated !== null) {
        if (!existsSync(join(wt, "scripts/check-scheduled-routines.mjs"))) {
          die("first heartbeat: the scheduled routines gate is required even with --allow-ungated", 1);
        }
        const bytes = Buffer.from(activated, "utf8");
        ftruncateSync(registryFd, 0);
        if (writeSync(registryFd, bytes, 0, bytes.length, 0) !== bytes.length) die("first heartbeat: registry rewrite was incomplete");
        activatedRegistryText = activated;
        summary.push(`activate first heartbeat ${o.routine}`);
      }
      writeHeartbeat(target, `${JSON.stringify({ firedAt: now.toISOString(), result: String(o.result) }, null, 2)}\n`);
      touchesHeartbeat = true;
      summary.push(`heartbeat ${o.routine}`);
      } finally { if (registryFd !== null) closeSync(registryFd); }
    } else if (o.op === "raise" || o.op === "take" || o.op === "clear") {
      // A raised hand rides the same delivery as mail: a stuck lane must be able to
      // say so without a code branch, a PR of its own, or a person to relay it.
      const args = [join(repo, "scripts/raise-hand.mjs")];
      if (o.op === "raise") {
        for (const [flag, v] of [["--doing", o.doing], ["--blocked", o.blocked], ["--need", o.need], ["--who", o.who], ["--domain", o.domain], ["--where", handLocation(o)], ["--id", o.id], ["--origin", lane]]) if (v !== undefined) args.push(flag, String(v));
        for (const c of o.covers ?? []) args.push("--covers", String(c));
        // DR-067: `physical` is the owner's alone (what stays with him, per the record). Only the boolean true is passed through
        // as the bare `--physical` flag; any other value is REFUSED, never dropped (a dropped one would route a physical hand to the brain).
        if (o.physical !== undefined) {
          if (o.physical !== true) die(`raise refused: "physical" must be the boolean true or absent (DR-067), got ${JSON.stringify(o.physical)}`);
          args.push("--physical");
        }
      } else if (o.op === "take") {
        args.push("--take", String(o.id), "--by", String(o.by ?? lane));
      } else {
        args.push("--resolve", String(o.id), "--resolution", String(o.resolution ?? ""), "--by", lane);
      }
      const r = run("node", args, { cwd: wt, env });
      if (r.code !== 0) die(`${o.op} refused:\n${r.err || r.out}`, r.code);
      touchesHands = true;
      summary.push(`${o.op} ${o.op === "raise" ? (/raised-hands\/(\S+)\.json/.exec(r.out)?.[1] ?? "(id?)") : o.id}`);
    }
  }

  // ── 3. gate INSIDE the worktree, with mainline's own copies of the gates ────
  const gates = [["scripts/check-lane-messages.mjs", "lane messages"]];
  if (touchesHeartbeat) gates.push(["scripts/check-scheduled-routines.mjs", "scheduled routines"]);
  if (touchesHands) gates.push(["scripts/raised-hands.mjs", "raised hands", ["--coherence"]]);
  // The schema gate preflight and CI run: a hand it would reject must not reach mainline from here.
  if (touchesHands) gates.push(["scripts/check-raised-hands.mjs", "raised-hands schema"]);
  for (const [script, label, extra = []] of gates) {
    if (!existsSync(join(wt, script))) {
      // A check that did not run is not a check that passed. This used to
      // `continue` silently — "an older mainline without the gate has nothing to
      // fail" — and the run still ended "done" with no gate line at all, under a
      // header that promises FAIL CLOSED (artifacts/lane-messages read,
      // 2026-09-06). Now the skip is named and refused unless asked for.
      if (!ALLOW_UNGATED) die(`the ${label} gate is absent at origin/${MAINLINE}:${script} — refusing to deliver ungated (pass --allow-ungated to override, and say why in the message)`, 1);
      console.log(`  gate        ${label}: SKIPPED — script absent at ${script} (--allow-ungated)`);
      continue;
    }
    const r = run("node", [script, ...extra], { cwd: wt, env });
    if (r.code !== 0) die(`the ${label} gate refused this delivery:\n${r.out}${r.err}`, 1);
    console.log(`  gate        ${label}: passed`);
  }

  // ── 4. the commit ───────────────────────────────────────────────────────────
  mustGit(["add", "--", ...MAIL_DIRS.filter((d) => existsSync(join(wt, d)))], wt, "staging");
  // The surface-review coverage page used to print files-per-surface for the mailbox
  // trees, so a NEW message file changed artifacts/lane-messages' count, staled
  // docs/agent/SURFACE_REVIEW_COVERAGE.md and failed the mail PR (#445 did exactly
  // that) — and, worse, every regenerated page then conflicted every open product PR
  // (2026-09-12). Since then the generator prints no file count for any surface, so a
  // delivery leaves the page byte-identical and it regenerates only when read state moves.
  // The regeneration STAYS: it is idempotent when nothing moved, and it still catches a
  // page that is stale for any other reason. Run it AFTER the mail is staged (the
  // derivation reads the tracked set), with mainline's own generator, and let that one
  // file ride along when it did change. A generator that refuses (a ledger the gate rejects)
  // refuses the delivery: mail must never ship a page the gate will not accept.
  const stagedMail = mustGit(["diff", "--cached", "--name-only"], wt, "listing the stage").split("\n").filter(Boolean);
  const allowed = [...MAIL_DIRS];
  if (activatedRegistryText !== null) {
    if (readFileSync(join(wt, ROUTINES_FILE), "utf8") !== activatedRegistryText) die("first heartbeat: generated registry transition changed during gates", 1);
    mustGit(["add", "--", ROUTINES_FILE], wt, "staging only the generated first-heartbeat activation");
    allowed.push(ROUTINES_FILE);
  }
  if (stagedMail.length > 0 && !existsSync(join(wt, COVERAGE_SCRIPT))) {
    // Same rule as the gates above: a generator that is not there is not a page
    // that is current. Named, and refused unless asked for.
    if (!ALLOW_UNGATED) die(`the coverage generator is absent at origin/${MAINLINE}:${COVERAGE_SCRIPT} — refusing to deliver a page it cannot regenerate (pass --allow-ungated to override)`, 1);
    console.log(`  coverage    SKIPPED — generator absent at ${COVERAGE_SCRIPT} (--allow-ungated)`);
  }
  if (stagedMail.length > 0 && existsSync(join(wt, COVERAGE_SCRIPT))) {
    const r = run("node", [COVERAGE_SCRIPT, "--write"], { cwd: wt, env });
    if (r.code !== 0) die(`the surface-review coverage page could not be regenerated for this delivery:\n${r.out}${r.err}`, 1);
    mustGit(["add", "--", COVERAGE_PAGE], wt, "staging the coverage page");
    allowed.push(COVERAGE_PAGE);
    const pageChanged = mustGit(["diff", "--cached", "--name-only", "--", COVERAGE_PAGE], wt, "checking the coverage page").trim() !== "";
    console.log(`  coverage    ${COVERAGE_PAGE} ${pageChanged ? "regenerated (read state moved)" : "unchanged"}`);
  }
  const staged = mustGit(["diff", "--cached", "--name-only"], wt, "listing the stage").split("\n").filter(Boolean);
  if (staged.length === 0) die("nothing to deliver — the operations produced no change against mainline", 1);
  const outside = staged.filter((f) => !allowed.some((d) => f === d || f.startsWith(`${d}/`)));
  if (outside.length > 0) die(`refusing to deliver files outside the lane directories: ${outside.join(", ")}`, 1);
  const title = `Lane mail (${lane}): ${summary.join(", ")}`.slice(0, 120);
  const bodyLines = [
    `Submitted by scripts/lane-deliver.mjs from a worktree at origin/${MAINLINE} ${base}.`,
    ...staged.map((f) => `  ${f}`),
  ];
  if (flags.trailers.length > 0) bodyLines.push("", ...flags.trailers);
  mustGit(["commit", "--quiet", "-m", title, "-m", bodyLines.join("\n")], wt, "committing");
  const sha = mustGit(["rev-parse", "HEAD"], wt, "reading the commit");
  console.log(`  commit      ${sha} — ${title}`);
  for (const f of staged) console.log(`              ${f}`);
  const target = `lane/${lane}-mail-${stamp}-${randomBytes(6).toString("hex")}`;
  const args = pushArgs(target, title, gitlab ? "gitlab" : undefined);

  if (flags.dryRun) {
    const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
    console.log(`  command     git ${args.map(quote).join(" ")}`);
    console.log("  dry-run     pushed nothing; the worktree is removed and the commit discarded.");
    process.exit(0);
  }

  // ── 5. one topic push; canonical changes go through the protected PR ────────
  const ghAuthenticated = !gitlab && run("gh", ["auth", "status", "--hostname", "github.com"]).code === 0;
  if (!gitlab && lane === "mac" && (!ghAuthenticated || !repoSlug)) die("unattended Mac delivery requires authenticated gh and a GitHub origin; no push was attempted", 1);
  let producer = {};
  if (flags.receipt) {
    const head = mustGit(["--no-replace-objects", "-c", "core.fsmonitor=false", "rev-parse", "HEAD"], repo, "binding producing source");
    const source = readFileSync(fileURLToPath(import.meta.url)), blob = gitCapture(["--no-replace-objects", "-c", "core.fsmonitor=false", "show", `${head}:scripts/lane-deliver.mjs`]);
    if (!/^[a-f0-9]{40}$/.test(head) || blob.status !== 0 || blob.signal || blob.error || !blob.stdout.equals(source)) die("exact committed producing source unavailable; no push attempted", 1);
    producer = { producer_head: head, producer_source_sha256: digest(source) };
  }
  // Every new publication is steward-pending: it never arms its own auto-merge
  // (see step 6), so its readback must treat the unarmed OPEN PR as pending, not
  // lost. Receipts written before this rule carry no field and keep the old rule.
  if (flags.receipt) receiptWrite(flags.receipt, { version: 1, at: now.toISOString(), repository: repoSlug,
    ...(gitlab ? { forge: "gitlab", title } : {}),
    base, head: sha, target, ...producer, steward_pending: true, blobs: staged.map(path => ({ path, oid: mustGit(["rev-parse", `${sha}:${path}`], wt, "binding the submission blob") })) });
  const receiptSha = flags.receipt ? receiptRead(flags.receipt).sha256 : null;
  publicationAttempted = true;
  const actualPush = gitCapture(args, wt);
  if (flags.receipt) captureWrite(flags.receipt + ".push", { version: 1, kind: "original-lane-push-terminal",
    receipt_sha256: receiptSha, repository: repoSlug, base, head: sha, target, ...producer }, ["git", ...args], actualPush);
  let pushed;
  try { pushed = { code: actualPush.status ?? -1, out: exactText(actualPush.stdout), err: exactText(actualPush.stderr) }; }
  catch { die(`original push output encoding is UNKNOWN; ${flags.receipt ? "raw bytes retained" : "no durable raw receipt was requested"}; READBACK ONLY, no retry`, 3); }
  const pushResponse = `${pushed.err}${pushed.out}`.trim();
  if (actualPush.signal || actualPush.error || actualPush.status === null) die(`original push parent terminal is UNKNOWN; ${flags.receipt ? "raw evidence retained" : "no durable raw receipt was requested"}; READBACK ONLY, no retry`, 3);
  if (pushed.code !== 0 && /GH006|GH013|remote rejected|protected branch|permission .+ denied/i.test(pushResponse)) {
    die(`Git reported REFUSED for ${target}; publication remains unverified pending exact GET readback — no retry or other ref was tried:\n${pushResponse}`, 1);
  }

  // ── 6. confirm on the remote — local-only is not delivered ──────────────────
  const remoteRef = git(["ls-remote", "origin", `refs/heads/${target}`], wt);
  const remoteSha = remoteRef.code === 0 ? remoteRef.out.trim().split(/\s+/)[0] : null;
  if (remoteSha !== sha) die(`push outcome for ${target} @ ${sha} is unconfirmed; preserve it for readback, never resend:\n${pushResponse}\n${remoteRef.err.trim()}`, 3);
  if (pushed.code !== 0) console.log(`  push        response failed; exact remote ${sha} confirms the original push`);
  console.log(`  published   origin/${target} @ ${sha} (confirmed with git ls-remote; pending protected PR merge)`);

  if (gitlab) {
    // A topic ref alone cannot prove the push options opened its MR. Preserve
    // an uncertain response for readback instead of making a second request.
    const mr = gitlabMrUrl(pushResponse);
    if (pushed.code !== 0 || !mr) die(`GitLab MR submission for ${target} @ ${sha} is unconfirmed; readback only, never repost`, 3);
    console.log(`  mr          ${mr}`);
    console.log("  auto-merge  not armed — the GitLab merge queue owns landing");
    if (!flags.noWake) console.log("  wake        the other lane sees this GitLab mail MR on its next fetch");
    console.log(`lane-deliver: submitted — ${target} @ ${sha}; canonical merge pending`);
    process.exit(0);
  }

  const compare = repoSlug ? `https://github.com/${repoSlug}/compare/${MAINLINE}...${encodeURIComponent(target)}?expand=1` : `(compare ${MAINLINE}...${target})`;
  console.log(`  next        PR ${target} → ${MAINLINE}: ${compare}`);
  if (!ghAuthenticated || !repoSlug) die(`published cloud topic ${target} @ ${sha}; explicit PR-tool handoff required — do not push it again`, 4);
  const pr = run("gh", ["pr", "create", "--repo", repoSlug, "--base", MAINLINE, "--head", target, "--title", title, "--body", bodyLines.join("\n")], { cwd: wt });
  if (pr.code !== 0) die(`PR creation for ${target} @ ${sha} is unconfirmed; readback only, never repost:\n${pr.err || pr.out}`, 3);
  console.log(`  pr          ${pr.out.trim().split("\n").pop()}`);
  // A Mac proof window freezes mainline. Mail and heartbeats used to arm auto-merge
  // straight through it (#2463 merged at 07:10Z 2026-11-21 inside a START/RESULT
  // hold; #2467 and #2468 had to be disarmed by hand). Reading lane/merge-hold
  // first and arming when it was open still raced: HOLD could be published after
  // the read and before the arm, and an already-green PR then merged inside the
  // window (Main review 7061157919). No read-then-arm sequence is atomic, so a
  // publication never arms itself: the PR is opened, the receipt says
  // steward_pending, and the one serial Cloud steward lands it outside a window.
  // The hold is still read, for the operator's line only; it decides nothing.
  const hold = mergeHold(wt);
  console.log(`  auto-merge  not armed — the Cloud steward lands this PR outside a Mac window (merge hold now: ${hold.held ? "HELD" : hold.expired ? "open (EXPIRED HOLD, no RELEASE)" : "open"} — ${hold.why})`);
  if (hold.raiseHand) console.log(`  raise-hand  pnpm run hand:raise -- --doing ${JSON.stringify(hold.raiseHand.doing)} --blocked ${JSON.stringify(hold.raiseHand.blocked)} --need ${JSON.stringify(hold.raiseHand.need)} --who "mac lane"`);

  // ── 7. wake the other lane: a comment on the standing mailbox PR ────────────
  if (!flags.noWake) {
    try {
      const prNumber = JSON.parse(readFileSync(join(repo, MAILBOX_FILE), "utf8"))?.pr;
      if (!Number.isInteger(prNumber) || prNumber <= 0) {
        console.log(`  wake        no usable mailbox PR found in ${MAILBOX_FILE} — the other lane learns of this on its next fetch`);
      } else {
        const line = `${lane} lane published, pending protected merge: ${summary.join(", ")} — origin/${target} @ ${sha}`;
        const posted = run("gh", ["pr", "comment", String(prNumber), "--repo", repoSlug, "--body", line]);
        if (posted.code === 0) console.log(`  wake        commented on the mailbox PR #${prNumber} — the other lane wakes on it`);
        else console.log(`  wake        gh could not comment; to wake the other lane NOW, comment on https://github.com/${repoSlug}/pull/${prNumber}\n              (otherwise it sees this on its next hourly cycle)`);
      }
    } catch {
      console.log("  wake        optional wake unavailable; protected PR submission remains pending; the other lane sees it on its next fetch");
    }
  }
  console.log(`lane-deliver: submitted — ${target} @ ${sha}; canonical merge pending`);
}
