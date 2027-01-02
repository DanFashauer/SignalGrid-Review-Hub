#!/usr/bin/env node
// Delete remote branches that are provably absorbed, using plain git only.
//
//   node scripts/prune-merged-branches.mjs          # plan only, deletes nothing
//   APPLY=true node scripts/prune-merged-branches.mjs
//
// ENVIRONMENT
//   REMOTE            the remote to read and delete from: a name or a URL/path (default `origin`).
//                     A name is resolved once, in the directory the script is run from.
//   BASE              the branch "merged" is judged against (default `SignalGrid_Alpha`). It is
//                     NOT the remote's HEAD: the forge's default branch is not the mainline.
//   APPLY=true        delete. Anything else is a dry run, and the default is a dry run.
//   FORCE_BRANCHES    comma-separated EXACT names whose unmerged commits may be deleted after an
//                     `archive/<branch>` tag anchors the tip (see below).
//   PRUNE_SUMMARY_FILE  optional file the audit record is appended to (falls back to
//                     GITHUB_STEP_SUMMARY when that is set).
//
// WHERE THE FACTS COME FROM. No forge API is called. Everything is read with git:
//   · branches                          `git ls-remote --heads REMOTE`
//   · pull/merge-request heads          `git ls-remote REMOTE 'refs/merge-requests/*/head' 'refs/pull/*/head'`
//     (GitLab's name and GitHub's; a github.com remote that lists no refs/pull stops the run)
//   · "is this tip already in BASE?"    a fetch into a throwaway bare repo, then
//                                       `git merge-base --is-ancestor TIP BASE`
// Deletion is `git push --force-with-lease=refs/heads/NAME:TIP REMOTE :refs/heads/NAME`: a
// compare-and-swap on the exact tip that was judged. If the branch moved after it was read, the
// push is refused and the newer tip survives. There is no name-only delete and no retry.
//
// WHAT GIT CANNOT TELL US, stated so nobody trusts the output further than it goes:
//   · A squash merge creates one new commit, so a squash-merged branch's tip is NOT an ancestor of
//     the default branch and reads as "unmerged work". It is kept (or, if named in FORCE_BRANCHES,
//     archived and then deleted). The GitHub-era rule "the PR says merged" has no git equivalent.
//   · Both kinds of request ref exist for open, merged and closed requests alike, so git
//     cannot say which. A branch whose tip equals ANY merge-request head is therefore KEPT — the
//     conservative reading is "it may be open". FORCE_BRANCHES cannot override this.
//   · Protection is a server setting that git cannot read. Names that are long-lived by
//     convention are refused here; a server-side protected branch that slips past is refused by the
//     server when the delete push is attempted, and is reported as a failed deletion.
//
// WHAT IT WILL NOT DO. Every one of these is a refusal, not a filter — each is counted and named
// in the report, because a prune that silently skipped things would leave you unable to tell
// "nothing to do" from "it did not look":
//
//   · the base branch, and the long-lived tier names (alpha, beta, dev, prod, main, master)
//   · `lane/merge-hold` — an absent hold reads as OPEN, so deleting it unfreezes mainline
//   · any `lane/*` or `brain/job-*` branch — delivery and brain branches; a human removes them
//     deliberately, not this tool. FORCE_BRANCHES cannot override either of these.
//   · any `dependabot/*` branch — bot-owned; deleting one makes it reopen
//   · any branch whose tip is a merge-request head (see above)
//   · any branch with commits that exist nowhere else (unmerged work), unless named in
//     FORCE_BRANCHES, and then only after the archive tag is created AND read back
//   · any branch whose containment check ERRORED. A failed read is not "not contained", and
//     the run exits 1 after reporting it.
//   · every branch, when BASE is not a branch on the remote: the run stops with exit 1.
//   · every branch, when the remote listing or the fetch fails: the run stops with exit 1.
//   · any branch whose NAME is outside the ref grammar below. Such a name is refused UNREAD — not
//     compared, not rendered, not deleted — and the report names it by length and tip sha.
//
// REVERSIBILITY IS PRINTED BEFORE ANYTHING IS DELETED. Each branch's tip SHA goes into the audit
// record as a ready-to-paste restore command, written before the first mutation. A deletion whose
// tip was never recorded is not reversible, and this is the only moment that record can be made.

import { appendFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { scratchGit } from "./lib/scratch-git.mjs";

const APPLY = process.env.APPLY === "true";
// REMOTE_GIVEN is what the caller typed and what the report and restore commands show. REMOTE is
// what git is handed: every call below runs inside a scratch repository that has no remotes, so a
// remote NAME is resolved to its URL here, once, in the caller's directory. A value that is not a
// configured remote name is taken to be a URL or path already (a path is made absolute, because
// the scratch repository is somewhere else).
const REMOTE_GIVEN = process.env.REMOTE || "origin";
const REMOTE = (() => {
  const r = scratchGit(process.cwd(), ["remote", "get-url", REMOTE_GIVEN]);
  const url = r.status === 0 && r.stdout.trim() ? r.stdout.trim() : REMOTE_GIVEN;
  return existsSync(url) ? resolve(url) : url;
})();
const BASE = process.env.BASE || "SignalGrid_Alpha";
const SUMMARY_FILE = process.env.PRUNE_SUMMARY_FILE || process.env.GITHUB_STEP_SUMMARY || "";

// Branches to delete even though they carry commits that exist nowhere else. This is
// the ONE way past the "unmerged work" refusal, and it is deliberately awkward: an
// explicit, comma-separated list of exact names, typed per run, never a pattern.
//
// It cannot override the other refusals. The base branch, `dependabot/*`, a merge-request
// head, the long-lived tier names, `lane/*` and `brain/job-*` stay refused even when named here.
//
// AND IT CANNOT DELETE UNANCHORED WORK. Before a forced branch is removed, its tip is
// tagged `archive/<branch>` on the remote and the tag is read back. If that fails, the
// branch is NOT deleted. A tag is a real ref, so the commits survive the branch
// indefinitely and the work is restorable with
// `git push REMOTE archive/<branch>:refs/heads/<branch>`.
const FORCE = new Set(
  (process.env.FORCE_BRANCHES ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);

const PROTECTED_NAME = /^(?:SignalGrid_Alpha|alpha|beta|dev|prod|main|master|lane\/merge-hold)$/;
// Delivery and brain branches. A human removes these deliberately; this tool never does.
const HUMAN_ONLY_NAME = /^(?:lane\/|brain\/job-)/;
const SHA40 = /^[0-9a-f]{40}$/;

// ── Rendering untrusted names safely ─────────────────────────────────────────
//
// A branch name is NOT a safe string. Git's ref grammar forbids spaces, control
// characters, `~ ^ : ? * [ \` and `..` — and permits everything else, including
// `$`, backticks, parentheses, `&`, `;`, `|`, `%` and single quotes. So
// `x$(whoami)` is a perfectly legal branch name, and every one of these helpers
// exists because the obvious rendering of it is wrong in a different way.
//
// CodeQL flagged the file write below as "network data written to file system".
// That is the right finding and the summary understates it: the most serious sink
// is not the file, it is the RESTORE COMMAND. This script's whole safety story is
// that a human can copy a line out of the run summary and paste it into a shell to
// undo a deletion — so an unquoted branch name there is command injection with a
// helpful "paste this" label on it.

/** Single-quote for POSIX sh. Inside single quotes only `'` is special. */
const shellQuote = (s) => `'${s.replaceAll("'", `'\\''`)}'`;

/** Render as a code span that cannot break out of it. Backticks in a name would
 *  close a markdown span and let the rest inject headings into the audit record —
 *  the record being the only evidence of what this run did. HTML entities render
 *  the name faithfully and escape nothing into markup. */
const escapeHtml = (s) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const mdCode = (s) => `<code>${escapeHtml(s)}</code>`;

/** One rendered line, forced onto ONE line.
 *
 *  `escapeHtml` neutralises MARKUP but not LINE STRUCTURE, and the audit record is a
 *  line-structured document. `k.reason` embeds `err.message`, which splices in
 *  `body.slice(0, 200)` — the raw text of whatever answered the request. A JSON error
 *  body is one line; a 502 HTML page from an edge proxy is not, so a single kept entry
 *  could expand into several lines and forge a `### Result` block inside the record
 *  that is the only evidence of what the run did. Every element of these arrays is
 *  MEANT to be one line, so collapsing the breaks costs nothing and closes it. */
const oneLine = (s) => String(s).replaceAll(/[\r\n\u2028\u2029]+/gu, " ");

/** The fenced restore block, returned as summary ELEMENTS \u2014 one command per element,
 *  never a single joined string. `appendSummary` runs every element through `oneLine`,
 *  which collapses newlines; a multi-line element (the old `restore.join("\n")`) was
 *  therefore flattened into ONE line \u2014 `git push \u2026b1 git push \u2026b2` \u2014 so a >=2-branch
 *  prune printed a restore record that reversed only the first branch. Each command is
 *  its own element so each survives intact. Every command is built from a hex sha and a
 *  ref-grammar name (isRefName-gated at the door), so no element carries an injectable
 *  newline of its own. */
const restoreSection = (commands) => [
  "```bash",
  ...(commands.length > 0 ? commands : ["# nothing to restore \u2014 no branch qualified"]),
  "```",
];

/** The branch-name grammar this script will handle at all. git's own is wider; this
 *  is the subset every branch this repository has ever carried (85 of 85 on
 *  2026-09-18), and it excludes everything the escapers below exist to neutralise —
 *  control characters, quotes, backticks, angle brackets, spaces — so an untrusted
 *  name is refused at the door rather than escaped at the window. Also refuses what
 *  git refuses: `..`, a component starting with `.`, a `.lock` suffix. */
const REF_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._/+-]*[A-Za-z0-9])?$/;
export const isRefName = (s) =>
  typeof s === "string" && s.length <= 255 && REF_NAME.test(s) && !s.includes("..") && !s.includes("/.") && !s.endsWith(".lock");

// The helpers are checked against the adversarial cases before they are used, for
// the same reason the text-safety gate tests itself: an escaper that has quietly
// stopped escaping produces output that looks exactly like correct output.
{
  const cases = [
    [shellQuote("x$(whoami)"), `'x$(whoami)'`],
    [shellQuote("it's"), `'it'\\''s'`],
    [mdCode("a`b"), "<code>a`b</code>"],
    [mdCode("<script>"), "<code>&lt;script&gt;</code>"],
    [oneLine("a\nb"), "a b"],
    [oneLine("a\r\n### Result\r\n- deleted: 0"), "a ### Result - deleted: 0"],
    [oneLine("plain"), "plain"],
    [isRefName("claude/check-workspace-cycles"), true],
    [isRefName("lane/cloud-mail-20260918-052636Z"), true],
    [isRefName("dependabot/npm_and_yarn/types/node-25.3.3"), true],
    [isRefName("mac/native-ledger-2026-09-02"), true],
    [isRefName("v1.2+build"), true],
    [isRefName("a b"), false],
    [isRefName("a\u001bb"), false], // an ANSI escape would reach the console log
    [isRefName("a`b"), false],
    [isRefName("it's"), false],
    [isRefName("<b>"), false],
    [isRefName("a..b"), false],
    [isRefName("a/.b"), false],
    [isRefName("x.lock"), false],
    [isRefName("-lead"), false],
    [isRefName("trail/"), false],
    [isRefName(""), false],
    [isRefName(undefined), false],
  ];
  const bad = cases.filter(([got, want]) => got !== want);
  if (bad.length > 0) {
    console.error("✗ escaping self-test FAILED — refusing to render untrusted names.\n");
    for (const [got, want] of bad) console.error(`    got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
    process.exit(1);
  }
}

// The recovery record must survive appendSummary intact. appendSummary runs every
// element through `oneLine` (collapses newlines), so the restore commands must reach
// it as ONE ELEMENT PER BRANCH — a single joined multi-line element would flatten to
// one broken line and reverse only the first branch. Render exactly as appendSummary
// does and require every command to survive on its own line. Falsifiable: rejoin the
// commands before restoreSection, or drop the array spread, and this fails.
{
  const commands = [
    "git push origin " + "a".repeat(40) + ":refs/heads/claude/one",
    "git push origin " + "b".repeat(40) + ":refs/heads/claude/two",
  ];
  const rendered = restoreSection(commands).map(oneLine).join("\n");
  const survived = rendered.split("\n").filter((l) => l.startsWith("git push origin "));
  if (survived.length !== commands.length) {
    console.error(
      `✗ restore self-test FAILED — a ${commands.length}-branch restore rendered ${survived.length} command line(s); ` +
        "a multi-branch prune would print a restore record that reverses only the first branch.\n",
    );
    process.exit(1);
  }
}


// ── git transport ─────────────────────────────────────────────────────────────
// Every git call goes through here. `scratch` is a throwaway bare repository: fetched objects
// land there, never in the caller's checkout, and pushes run from it.
let scratch = null;
function git(args, { cwd } = {}) {
  const r = scratchGit(cwd ?? scratch ?? process.cwd(), args, { timeout: 300000 });
  if (r.error || r.signal) throw new Error(`git ${args[0]} did not complete: ${r.error?.message ?? r.signal}`);
  if (r.status !== 0) {
    const e = new Error(`git ${args.join(" ")} exited ${r.status}: ${String(r.stderr).trim().slice(0, 200)}`);
    e.status = r.status;
    throw e;
  }
  return r.stdout;
}

/** Delete only the selected tip. A name-only delete can erase a concurrent push. */
function deleteExactHeadRef(name, expectedSha) {
  if (typeof expectedSha !== "string" || !SHA40.test(expectedSha) || /^0+$/.test(expectedSha)) {
    throw new Error("Exact-tip deletion requires a full selected SHA");
  }
  // --force-with-lease=<ref>:<sha> with a delete refspec: the remote ref is removed only if it
  // still points at <sha>. A moved branch makes the push fail; there is no fallback.
  git(["push", `--force-with-lease=refs/heads/${name}:${expectedSha}`, REMOTE, `:refs/heads/${name}`]);
}

/** `ls-remote` lines → [{sha, ref}]. Throws when the remote cannot be listed. */
function lsRemote(flags, patterns = []) {
  return git(["ls-remote", ...flags, REMOTE, ...patterns])
    .split("\n")
    .filter(Boolean)
    .map((l) => { const [sha, ref] = l.split("\t"); return { sha, ref }; });
}

try {
  scratch = mkdtempSync(join(tmpdir(), "sg-prune-"));
  git(["init", "--bare", "--quiet", scratch], { cwd: tmpdir() });
} catch (err) {
  console.error(`✗ could not create the scratch repository: ${err.message}`);
  process.exit(1);
}
process.on("exit", () => { try { if (scratch) rmSync(scratch, { recursive: true, force: true }); } catch { /* best effort */ } });

// ── Read the remote. A failed read stops the run: it is not an empty result. ───
// "Merged" is judged against BASE, never the remote's HEAD: the forge's default branch (`main`) is
// not the mainline, and a branch contained only in it is not merged.
const defaultBranch = BASE;
let branches, mrHeads;
try {
  if (!isRefName(BASE)) throw new Error("BASE is not an acceptable branch name");
  branches = lsRemote(["--heads"]).map((r) => ({ name: r.ref.replace(/^refs\/heads\//, ""), sha: r.sha }));
  const requests = lsRemote([], ["refs/merge-requests/*/head", "refs/pull/*/head"]);
  // GitHub always has refs/pull once a pull request exists, so none at all is a broken read, not "no requests".
  if (/(?:^|@|\/\/)github\.com[:/]/i.test(REMOTE) && !requests.some((r) => r.ref.startsWith("refs/pull/"))) {
    throw new Error("a github.com remote listed no refs/pull heads");
  }
  mrHeads = new Set(requests.map((r) => r.sha));
  if (!branches.some((b) => b.name === defaultBranch)) throw new Error(`the base branch ${defaultBranch} is not among the remote's branches`);
  // One fetch of every head, into the scratch repo, so containment can be asked locally.
  git(["fetch", "--quiet", "--no-tags", REMOTE, "+refs/heads/*:refs/prune/heads/*"]);
} catch (err) {
  console.error(`✗ could not read the remote — refusing to judge any branch (${err.message})`);
  process.exit(1);
}
const defaultSha = branches.find((b) => b.name === defaultBranch).sha;

console.log(`Branch prune — ${REMOTE_GIVEN}, base branch ${defaultBranch}`);
console.log(`Mode: ${APPLY ? "APPLY (branches will be deleted)" : "DRY RUN (nothing will be deleted)"}`);
console.log(`${branches.length} remote branches\n`);

const doomed = [];
const forced = []; // {name, sha, unique} — unmerged, named explicitly, archived then deleted
const kept = []; // {name, reason}
let unjudged = 0; // branches kept because a check ERRORED — the run is not clean

for (const b of branches) {
  const name = b.name;
  if (!isRefName(name)) {
    const tip = typeof b.sha === "string" ? b.sha.slice(0, 12) : "unknown";
    kept.push({
      name: `[name outside the ref grammar: ${String(name ?? "").length} chars, tip ${tip}]`,
      reason: "name outside the accepted ref grammar — refused unread: not compared, not rendered, not deleted",
    });
    continue;
  }
  const sha = typeof b.sha === "string" ? b.sha.trim() : "";
  if (name === defaultBranch) { kept.push({ name, reason: "base branch" }); continue; }
  if (PROTECTED_NAME.test(name)) { kept.push({ name, reason: "protected name" }); continue; }
  if (HUMAN_ONLY_NAME.test(name)) { kept.push({ name, reason: "delivery/brain branch — removed by a human, never by this tool" }); continue; }
  if (name.startsWith("dependabot/")) { kept.push({ name, reason: "dependabot-owned (deleting makes it reopen)" }); continue; }
  // NOT `?? ""`. An empty sha renders the restore line as `git push origin :refs/heads/'x'` — an
  // empty SOURCE refspec, which git reads as DELETE. A tip that is not a full sha is unrestorable.
  if (!SHA40.test(sha)) { kept.push({ name, reason: "no full commit sha reported — unrestorable, so never deleted" }); continue; }
  if (mrHeads.has(sha)) {
    kept.push({ name, reason: "a merge-request head points at this tip (open or merged is not derivable from git) — kept" });
    continue;
  }

  // CONTAINMENT. Is this tip already in the base branch? Exit 0 yes, 1 no; anything else is an
  // error and the branch is refused.
  const anc = scratchGit(scratch, ["merge-base", "--is-ancestor", sha, defaultSha]);
  if (anc.error || anc.signal || (anc.status !== 0 && anc.status !== 1)) {
    kept.push({ name, reason: `CONTAINMENT CHECK FAILED — refusing to judge it (${String(anc.stderr ?? anc.error?.message ?? "").trim().slice(0, 120)})` });
    unjudged += 1;
    continue;
  }
  if (anc.status === 0) {
    doomed.push({ name, sha, why: `fully contained in ${defaultBranch}` });
    continue;
  }
  let ahead;
  try {
    ahead = Number(git(["rev-list", "--count", `${defaultSha}..${sha}`]).trim());
    if (!Number.isInteger(ahead) || ahead < 1) throw new Error("unexpected count");
  } catch (err) {
    kept.push({ name, reason: `COUNT FAILED — refusing to judge it (${err.message.slice(0, 120)})` });
    unjudged += 1;
    continue;
  }
  const unmerged = `${ahead} commit(s) exist ONLY here (not in ${defaultBranch}) — this is unmerged work`;
  if (FORCE.has(name)) { forced.push({ name, sha, unique: ahead, note: unmerged }); continue; }
  kept.push({ name, reason: unmerged });
}

// ── The recovery record, emitted BEFORE any deletion ──────────────────────────
// One command PER branch, kept as an array so each reaches the summary as its own element.
const restoreLines = [
  ...doomed.map((d) => `git push ${shellQuote(REMOTE_GIVEN)} ${d.sha}:refs/heads/${shellQuote(d.name)}`),
  // A forced branch restores from its archive tag, a real ref that survives indefinitely.
  ...forced.map((f) => `git push ${shellQuote(REMOTE_GIVEN)} ${shellQuote(`archive/${f.name}`)}:refs/heads/${shellQuote(f.name)}`),
];

const summary = [
  `## Branch prune — ${APPLY ? "APPLIED" : "dry run"}`,
  "",
  `- ${branches.length} remote branches examined`,
  `- **${doomed.length}** released by the normal rules${APPLY ? " — deleted" : " — would be deleted"}`,
  ...(forced.length > 0
    ? [
        `- **${forced.length} FORCED** — carry unmerged commits and were named explicitly.`,
        `  Each is tagged \`archive/<branch>\` at its tip BEFORE deletion; if the tag fails, the branch stays.`,
      ]
    : []),
  `- ${kept.length} kept`,
  "",
  "### Restore any of these",
  "",
  ...restoreSection(restoreLines),
  "",
  "### Kept, and why",
  "",
  ...kept.map((k) => `- ${mdCode(k.name)} — ${escapeHtml(k.reason)}`),
  "",
];

/** Append to the audit record. Every line is passed through `oneLine` HERE: this is the one place
 *  untrusted text reaches the file, so it is the one place that cannot be forgotten. */
async function appendSummary(lines) {
  if (!SUMMARY_FILE) return;
  appendFileSync(SUMMARY_FILE, `${lines.map(oneLine).join("\n")}\n`);
}

// THE RECOVERY RECORD IS WRITTEN HERE, BEFORE THE DELETE LOOP, so a run interrupted mid-loop has
// still recorded how to undo what it did.
await appendSummary(summary);

for (const d of doomed) console.log(`  prune  ${d.name}  — ${d.why}  ${d.sha}`);
for (const f of forced) console.log(`  FORCE  ${f.name}  — ${f.unique} unique commit(s); archive tag first, then delete  ${f.sha}`);
for (const k of kept) console.log(`  keep   ${k.name}  — ${k.reason}`);

// ── Delete ────────────────────────────────────────────────────────────────────
let deleted = 0;
const failed = [];
if (APPLY) {
  for (const d of doomed) {
    try {
      deleteExactHeadRef(d.name, d.sha);
      deleted += 1;
    } catch (err) {
      failed.push(`${d.name}: ${err.message}`);
    }
  }
  // FORCED branches: anchor, verify the anchor, and only then delete. A tag that fails to create
  // leaves the branch ALONE — deleting unmerged work having just failed to save it is the worst
  // outcome available.
  for (const f of forced) {
    const tag = `archive/${f.name}`;
    try {
      git(["push", REMOTE, `${f.sha}:refs/tags/${tag}`]);
    } catch (err) {
      failed.push(`${f.name}: archive tag FAILED, branch left in place (${err.message})`);
      continue;
    }
    // Read the tag back. A push that reported success but left no ref would mean deleting on the
    // strength of an anchor that is not there.
    let anchored = false;
    try {
      anchored = lsRemote([], [`refs/tags/${tag}`]).some((r) => r.ref === `refs/tags/${tag}` && r.sha === f.sha);
    } catch {
      anchored = false;
    }
    if (!anchored) {
      failed.push(`${f.name}: archive tag not readable at ${f.sha}, branch left in place`);
      continue;
    }
    try {
      deleteExactHeadRef(f.name, f.sha);
      deleted += 1;
      console.log(`  archived ${tag} then deleted ${f.name}`);
    } catch (err) {
      failed.push(`${f.name}: ${err.message}`);
    }
  }

  const result = [`### Result`, "", `- deleted: ${deleted}`, `- failed: ${failed.length}`, ""];
  for (const f of failed) result.push(`- ${mdCode(f)}`);
  await appendSummary(result);
  console.log(`\ndeleted=${deleted} failed=${failed.length}`);
} else {
  console.log(`\nDRY RUN — nothing was deleted. Re-run with APPLY=true to act on this plan.`);
}

// A failed deletion is a failed run. Partial success reported as green is the
// thing this repository keeps refusing to ship.
if (failed.length > 0) {
  console.error(`\n✗ ${failed.length} deletion(s) failed — see above. The rest succeeded.`);
  process.exit(1);
}
// So is a branch that could not be judged: it was kept, and "kept because unreadable" is not green.
if (unjudged > 0) {
  console.error(`\n✗ ${unjudged} branch(es) could not be judged and were kept — see above.`);
  process.exit(1);
}
