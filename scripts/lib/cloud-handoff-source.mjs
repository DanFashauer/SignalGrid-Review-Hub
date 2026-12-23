// cloud-handoff-source.mjs — where a cloud handoff's authority comes from: WHERE it is, never what it says (#2735).
//
// A handoff is offered only when it is read from the COMMITTED tree of refs/remotes/origin/SignalGrid_Alpha (never
// the working tree, never a directory a caller names) as a lane message from `mac` to `cloud`, and the commit that
// added it is a Mac-lane `lane:deliver` delivery. The carrier is the existing lane-message channel
// (scripts/lane-message.mjs schema, scripts/lane-deliver.mjs delivery), not a new directory: it already has a
// sender, an addressee, an ack and a gated delivery path, and a parallel channel would have none of that.
//
// WHAT THE PROVENANCE CHECK ESTABLISHES (and what it does not). For artifacts/lane-messages/<id>.json at the tip:
//   1. exactly one commit in the tip's full history ADDED that path (no rename, no second add);
//   2. it is NOT itself on the tip's first-parent chain, and the first-parent commit that brought it in is one of the
//      two merge forms below for a `lane/mac-mail-<stamp>-<hex>` topic (the one lane-deliver pushes for the mac lane):
//      a GitLab merge-request merge commit titled `Merge branch '<topic>' into 'SignalGrid_Alpha'` whose message ends
//      `See merge request <namespace>/<project>!N`, or a GitHub pull-request merge commit titled
//      `Merge pull request #N from <this repository's owner>/<topic>`; and whose head reaches it only through the
//      steward's `Merge branch 'SignalGrid_Alpha' into <that same
//      branch>` refreshes, each of whose other parent is a mainline commit;
//   3. it has exactly one parent;
//   4. its subject is lane-deliver's `Lane mail (mac): …` and lists `send <id>`;
//   5. its body is lane-deliver's `Submitted by scripts/lane-deliver.mjs from a worktree at origin/SignalGrid_Alpha
//      <sha>.` followed by the staged file list, and that list is EXACTLY the set of files the commit changed;
//   6. every changed file is inside lane-deliver's own allow-list (the mail directories and its two generated pages),
//      and the PR merge changed exactly those files against its first parent (nothing else rode along);
//   7. the blob at the tip is the blob that commit added (nothing rewrote it since).
// This proves the file entered mainline in the SHAPE of a Mac-lane delivery, through a commit that landed on the
// protected branch. It does NOT prove the Mac wrote it: the subject, body and the message's `from` are text, and
// lane identity is self-declared (SIGNALGRID_LANE), so anyone who can land a commit on mainline can forge all of
// it. The real boundary is that landing on SignalGrid_Alpha requires the protected-branch checks and a merged pull or
// merge request.
//
// TWO FORMS (#293, #774). GitHub PR #2745 matched GitHub's merge title; the GitLab port replaced it with GitLab's
// default merge-commit template; with GitHub the home for code again, both are read. The GitHub title carries the head
// repository's owner, so a pull request from any other owner refuses. The GitLab trailer is checked for shape only and
// does not name which project (the reader is not told one). Both are text a merger can edit.
//
// Every read is pinned to one tip sha resolved once, so a ref that moves mid-read cannot mix two trees. A git
// failure of any kind is "unreadable", never "absent".
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { handoffFilePattern, parseHandoffMessage } from "./cloud-handoff.mjs";
import { GITHUB } from "./forge.mjs";

const hex64 = (v) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);

export const MAINLINE_REF = "refs/remotes/origin/SignalGrid_Alpha";
export const HANDOFF_DIR = "artifacts/lane-messages";
export const MAX_HANDOFF_BYTES = 16 * 1024;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
// lane-deliver.mjs's MAIL_DIRS and the two generated pages it may stage beside them.
const DELIVERY_DIRS = ["artifacts/lane-messages/", "artifacts/agent-heartbeats/", "artifacts/raised-hands/"];
const DELIVERY_FILES = ["docs/agent/SURFACE_REVIEW_COVERAGE.md", "docs/agent/scheduled-routines.json"];
const SUBMITTED = /^Submitted by scripts\/lane-deliver\.mjs from a worktree at origin\/SignalGrid_Alpha [0-9a-f]{40}\.$/;
const MAC_SUBJECT = /^Lane mail \(mac\): (.+?)(?: \(#[1-9][0-9]*\))?$/;
const SHA = /^[0-9a-f]{40}$/;
// A mac lane-deliver topic: lane/mac-mail-<stamp>-<12 hex>. Then the two merge-commit subjects that bring one in:
// GitLab's, for a merge request into mainline (with the trailer GitLab ends that message with), and GitHub's, for a
// pull request whose head belongs to this repository's owner.
const MAC_TOPIC = String.raw`(lane\/mac-mail-\d{8}-\d{6}Z-[a-f0-9]{12})`;
const MAC_MERGE = new RegExp(`^Merge branch '${MAC_TOPIC}' into 'SignalGrid_Alpha'$`);
const MAC_PR_MERGE = new RegExp(`^Merge pull request #[1-9][0-9]* from ${GITHUB.slug.split("/")[0]}/${MAC_TOPIC}$`);
const MR_TRAILER = /^See merge request [A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+![1-9][0-9]*$/;
/** The last non-empty line of a commit message (GitLab's trailer sits there). */
const lastLine = (lines) => { for (let i = lines.length - 1; i >= 0; i--) if (lines[i].trim() !== "") return lines[i]; return ""; };
const sameSet = (a, b) => a.length === b.length && new Set(a).size === a.length && a.every((x) => b.includes(x));
/** The mac topic a two-parent merge commit brought in, or null when it is neither merge form. */
function mergedMacTopic(merge) {
  if (!merge || merge.parents.length !== 2) return null;
  const title = merge.lines[0] ?? "";
  const mr = MAC_MERGE.exec(title);
  if (mr) return MR_TRAILER.test(lastLine(merge.lines)) ? mr[1] : null;
  return MAC_PR_MERGE.exec(title)?.[1] ?? null;
}
const names = (buf) => (buf === null ? null : buf.toString("utf8").split("\0").filter(Boolean));
/** A raw commit object's parents and message lines; null when it is not one. */
function commitParts(buf) {
  const text = buf.toString("utf8");
  const split = text.indexOf("\n\n");
  if (split < 0) return null;
  const headers = text.slice(0, split).split("\n");
  return { parents: headers.filter((h) => h.startsWith("parent ")).map((h) => h.slice(7)), lines: text.slice(split + 2).split("\n") };
}

function defaultGit(cwd) {
  return (args, { maxBuffer = 64 << 20 } = {}) => spawnSync("git", ["--no-replace-objects", "-c", "core.fsmonitor=false", ...args], { cwd, encoding: "buffer", maxBuffer, timeout: 60000 });
}

/**
 * gitMainline({ cwd, ref, git }) -> a reader pinned to the ref's tip, or { tip: null } when it cannot be resolved.
 * `git(args, opts)` returns spawnSync's result with Buffer stdout; it is the only seam (default: real git in cwd).
 */
export function gitMainline({ cwd = ROOT, ref = MAINLINE_REF, git = defaultGit(cwd) } = {}) {
  const run = (args, opts) => {
    const r = git(args, opts);
    return r && r.status === 0 && !r.error && !r.signal ? Buffer.from(r.stdout ?? "") : null;
  };
  // Resolve the ref EXACTLY: show-ref --verify takes only the full ref name, so a missing remote ref cannot fall
  // back (as rev-parse's search rules can) to a local branch or tag that merely looks like it.
  const exact = run(["show-ref", "--verify", ref]);
  const exactLine = exact ? exact.toString("utf8").trim().split("\n") : [];
  const exactSha = exactLine.length === 1 && exactLine[0].endsWith(` ${ref}`) ? exactLine[0].slice(0, -(ref.length + 1)) : null;
  const tipOut = exactSha && SHA.test(exactSha) ? run(["rev-parse", "--verify", "--quiet", `${exactSha}^{commit}`]) : null;
  const tip = tipOut ? tipOut.toString("utf8").trim() : null;
  if (!tip || !SHA.test(tip)) return { tip: null };
  let listing;
  let firstParents;
  return {
    tip,
    /** [{ mode, type, oid, size, name }] for the handoff directory at the tip; [] when it is absent; null when unreadable. */
    list() {
      if (listing !== undefined) return listing;
      const out = run(["ls-tree", "-z", "--long", tip, "--", `${HANDOFF_DIR}/`]);
      if (out === null) return (listing = null);
      const rows = [];
      for (const rec of out.toString("utf8").split("\0").filter(Boolean)) {
        const m = /^(\d{6}) (\w+) ([0-9a-f]{40}) +(-|\d+)\t(.+)$/.exec(rec);
        if (!m || !m[5].startsWith(`${HANDOFF_DIR}/`)) return (listing = null);
        rows.push({ mode: m[1], type: m[2], oid: m[3], size: m[4] === "-" ? null : Number(m[4]), name: m[5].slice(HANDOFF_DIR.length + 1) });
      }
      return (listing = rows);
    },
    /** The blob's bytes, or null when unreadable or larger than maxBytes. */
    readBlob(oid, maxBytes = MAX_HANDOFF_BYTES) {
      if (!SHA.test(oid)) return null;
      const size = run(["cat-file", "-s", oid]);
      if (size === null || !(Number(size.toString("utf8").trim()) <= maxBytes)) return null;
      return run(["cat-file", "blob", oid], { maxBuffer: maxBytes + 1 });
    },
    /** True / false for ancestry of the pinned tip; throws when git cannot answer. */
    mainlineHas(sha) {
      if (!SHA.test(String(sha))) return false;
      const r = git(["merge-base", "--is-ancestor", sha, tip]);
      if (r?.status === 0) return true;
      if (r?.status === 1) return false;
      throw new Error("could not read mainline ancestry");
    },
    /** The provenance checks in the header. { ok: true, commit, merge } | { ok: false, token }. */
    provenance(path, oid) {
      const adds = run(["log", "--full-history", "--no-renames", "--diff-filter=A", "--format=%H", tip, "--", path]);
      if (adds === null) return { ok: false, token: "provenance-unreadable" };
      const added = adds.toString("utf8").split("\n").filter(Boolean);
      if (added.length === 0) return { ok: false, token: "provenance-unknown" };
      if (added.length > 1 || !SHA.test(added[0])) return { ok: false, token: "provenance-ambiguous" };
      const c = added[0];
      if (firstParents === undefined) {
        const fp = run(["rev-list", "--first-parent", tip]);
        firstParents = fp === null ? null : fp.toString("utf8").split("\n").filter(Boolean);
      }
      if (firstParents === null || firstParents.length === 0) return { ok: false, token: "provenance-unreadable" };
      const fpSet = new Set(firstParents);
      // (No separate "c is on the first-parent chain" guard: a commit pushed straight to mainline is its own
      // "bringing-in" commit below, which is not a two-parent lane/mac-mail-* merge, so it refuses there with the same
      // token. A second guard for the same input could not be told from this one by any test.)
      // The mainline commit that brought c in: the OLDEST first-parent commit with c as an ancestor (ancestry is
      // monotone along the chain, so a binary search; each probe is one merge-base call).
      const isAnc = (x, y) => { const r = git(["merge-base", "--is-ancestor", x, y]); return r?.status === 0 ? true : r?.status === 1 ? false : null; };
      let lo = 0, hi = firstParents.length - 1; // index 0 is the tip (newest)
      const atTip = isAnc(c, firstParents[0]);
      if (atTip !== true) return { ok: false, token: atTip === null ? "provenance-unreadable" : "provenance-not-mainline" };
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        const a = isAnc(c, firstParents[mid]);
        if (a === null) return { ok: false, token: "provenance-unreadable" };
        if (a) lo = mid; else hi = mid - 1;
      }
      const m = firstParents[lo];
      const mergeRaw = run(["cat-file", "commit", m]);
      const raw = run(["cat-file", "commit", c]);
      if (mergeRaw === null || raw === null) return { ok: false, token: "provenance-unreadable" };
      const merge = commitParts(mergeRaw);
      const branch = mergedMacTopic(merge);
      if (branch === null) return { ok: false, token: "provenance-not-mac-delivery" };
      // From the PR head back to c: only the steward's refresh merges of mainline into this same topic branch.
      let head = merge.parents[1];
      for (let step = 0; head !== c; step++) {
        const h = step < 20 ? run(["cat-file", "commit", head]) : null;
        const parts = h === null ? null : commitParts(h);
        if (!parts || parts.parents.length !== 2 || parts.lines[0] !== `Merge branch 'SignalGrid_Alpha' into ${branch}` || !fpSet.has(parts.parents[1])) {
          return { ok: false, token: "provenance-not-mac-delivery" };
        }
        head = parts.parents[0];
      }
      const commit = commitParts(raw);
      if (!commit || commit.parents.length !== 1) return { ok: false, token: "provenance-not-mac-delivery" };
      const { lines } = commit;
      const id = path.slice(HANDOFF_DIR.length + 1).replace(/\.json$/, "");
      const subject = MAC_SUBJECT.exec(lines[0] ?? "");
      if (!subject || !subject[1].split(", ").includes(`send ${id}`)) return { ok: false, token: "provenance-not-mac-delivery" };
      if (lines[1] !== "" || !SUBMITTED.test(lines[2] ?? "")) return { ok: false, token: "provenance-not-mac-delivery" };
      const listed = [];
      for (let i = 3; i < lines.length && lines[i].startsWith("  "); i++) listed.push(lines[i].slice(2));
      const changed = names(run(["diff-tree", "--no-commit-id", "--name-only", "-r", "--no-renames", "-z", c]));
      const merged = names(run(["diff-tree", "--no-commit-id", "--name-only", "-r", "--no-renames", "-z", merge.parents[0], m]));
      if (changed === null || merged === null) return { ok: false, token: "provenance-unreadable" };
      if (changed.some((f) => !DELIVERY_FILES.includes(f) && !DELIVERY_DIRS.some((d) => f.startsWith(d)))) return { ok: false, token: "provenance-foreign-files" };
      if (!changed.includes(path) || !sameSet(listed, changed)) return { ok: false, token: "provenance-not-mac-delivery" };
      // The merge brought in exactly the delivery: no conflict resolution or extra edit rode along.
      if (!sameSet(merged, changed)) return { ok: false, token: "provenance-foreign-files" };
      const atAdd = run(["rev-parse", "--verify", "--quiet", `${c}:${path}`]);
      if (atAdd === null || atAdd.toString("utf8").trim() !== oid) return { ok: false, token: "provenance-modified" };
      return { ok: true, commit: c, merge: m };
    },
  };
}

/**
 * readHandoffFor(issue, reader) -> { absent: true } | { unreadable: true, token } | { record, path, messageId, commit }
 * `reader` is gitMainline()'s shape (list, readBlob, provenance). No file for the issue is absent; anything that
 * exists but cannot be read, parsed or traced to a Mac delivery is unreadable with a fixed token.
 * An edited issue gets a new handoff beside the old one. With `revisionSha256` (the issue's CURRENT revision) the file
 * whose record names that revision is selected and the others are stale (never ambiguous); none matching is
 * "handoff-stale"; two matching is ambiguous. Without a revision, more than one file is ambiguous.
 */
export function readHandoffFor(issue, reader, revisionSha256 = undefined) {
  try {
    if (!reader || reader.tip === null || typeof reader.list !== "function") return { unreadable: true, token: "mainline-unreadable" };
    const rows = reader.list();
    if (!Array.isArray(rows)) return { unreadable: true, token: "mainline-unreadable" };
    const pattern = handoffFilePattern(issue);
    const mine = rows.filter((r) => pattern.test(r.name));
    if (mine.length === 0) return { absent: true };
    let row = mine[0];
    if (mine.length > 1) {
      if (!hex64(revisionSha256)) return { unreadable: true, token: "handoff-ambiguous" };
      const current = mine.filter((r) => {
        if (r.mode !== "100644" || r.type !== "blob" || !(Number.isSafeInteger(r.size) && r.size <= MAX_HANDOFF_BYTES)) return false;
        const b = reader.readBlob(r.oid, MAX_HANDOFF_BYTES);
        if (!b) return false;
        try { const q = parseHandoffMessage(new TextDecoder("utf-8", { fatal: true }).decode(b), r.name, issue); return q.ok && q.record?.issueRevisionSha256 === revisionSha256; } catch { return false; }
      });
      if (current.length === 0) return { unreadable: true, token: "handoff-stale" };
      if (current.length > 1) return { unreadable: true, token: "handoff-ambiguous" };
      row = current[0];
    }
    // 100644 regular blob only: a symlink (120000, dangling or not), an executable or a tree is not a handoff.
    if (row.mode !== "100644" || row.type !== "blob") return { unreadable: true, token: "handoff-not-a-file" };
    if (!(Number.isSafeInteger(row.size) && row.size <= MAX_HANDOFF_BYTES)) return { unreadable: true, token: "handoff-oversize" };
    const bytes = reader.readBlob(row.oid, MAX_HANDOFF_BYTES);
    if (!bytes) return { unreadable: true, token: "handoff-unreadable" };
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return { unreadable: true, token: "handoff-unparseable" }; }
    const parsed = parseHandoffMessage(text, row.name, issue);
    if (!parsed.ok) return { unreadable: true, token: parsed.token };
    const path = `${HANDOFF_DIR}/${row.name}`;
    const prov = reader.provenance(path, row.oid);
    if (!prov?.ok) return { unreadable: true, token: typeof prov?.token === "string" ? prov.token : "provenance-unreadable" };
    return { record: parsed.record, path, messageId: parsed.envelope.id, commit: prov.commit };
  } catch {
    return { unreadable: true, token: "handoff-unreadable" };
  }
}

/** The intake/claim view of a reader: { tip, readFor(issue), mainlineHas(sha) }. */
export function handoffSource(reader) {
  return { tip: reader?.tip ?? null, readFor: (n, revisionSha256) => readHandoffFor(n, reader, revisionSha256), mainlineHas: (sha) => reader.mainlineHas(sha) };
}
