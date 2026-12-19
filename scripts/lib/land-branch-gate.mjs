import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isMainModule } from "./is-main.mjs";
import { classifyDiff } from "../check-owner-gated-surfaces.mjs";

// Pure push-gate for the land-branch saved workflow (docs/agent/LESSONS.md L2,
// docs/BUILD_BACKLOG.md row "The plan-row measurement tranche is a scripted
// workflow"). This is the single source of truth for "may the chain push?" —
// .claude/workflows/land-branch.js inlines a byte-for-byte MIRROR of canPush (the
// Workflow tool runs that file in a sandbox with no import.meta and no filesystem, so
// it cannot import this module). The self-test below reads that file and FAILS when
// the mirror drifts from this function — change here first, then paste there.
//
//   node scripts/lib/land-branch-gate.mjs --self-test
//
// canPush() takes the Chain-run result (never worker prose) and the expected
// head, and refuses unless: the run's headSha still matches, both exits are
// literally 0, AND both last-line strings EQUAL exactly "PREFLIGHT_EXIT 0
// <expected-head>" / "BREADTH_EXIT 0 <expected-head>" — belt AND suspenders
// against a worker that reports exit:0 while pasting a different log line.
export function canPush(run, expectedHead) {
  const reasons = [];
  if (!run || typeof run !== "object") return { ok: false, reasons: ["no chain-run result"] };
  if (run.headSha !== expectedHead) reasons.push(`headSha ${run.headSha} !== expected ${expectedHead}`);
  if (run.preflightExit !== 0) reasons.push(`preflightExit ${run.preflightExit} !== 0`);
  if (run.breadthExit !== 0) reasons.push(`breadthExit ${run.breadthExit} !== 0`);
  // Exact equality of the WHOLE line, not "contains" — a tag-scoped log can otherwise
  // still hold a PREVIOUS run's "…_EXIT 0 <old-sha>" line (the sentinel is bound to the
  // tag, not the sha), and a substring/"contains" check ALSO passed a line that merely
  // had the expected head somewhere in trailing text (e.g. "PREFLIGHT_EXIT 0 <stale>
  // unrelated=<expected>"). The chain writes the sentinel as exactly `echo
  // "PREFLIGHT_EXIT $? $(git rev-parse HEAD)"`, so no trailing text on that line, and
  // no other head sha earlier on it, is ever legitimate.
  if (run.preflightLastLine !== `PREFLIGHT_EXIT 0 ${expectedHead}`)
    reasons.push(`preflightLastLine is not exactly "PREFLIGHT_EXIT 0 ${expectedHead}": ${JSON.stringify(run.preflightLastLine)}`);
  if (run.breadthLastLine !== `BREADTH_EXIT 0 ${expectedHead}`)
    reasons.push(`breadthLastLine is not exactly "BREADTH_EXIT 0 ${expectedHead}": ${JSON.stringify(run.breadthLastLine)}`);
  return { ok: reasons.length === 0, reasons };
}

// --verify: the DETERMINISTIC push gate the push command itself runs (Codex #1126 P1
// / #1127 summary finding 1 — "have the push command invoke a local validator that
// reads the sentinel files and current HEAD itself"). It never trusts a worker's
// report of what the log files say; it reads them itself, resolves the worktree's
// own HEAD and the branch ref with `git`, and applies the SAME canPush() the script
// already used. Refuses (reasons.length > 0) on: a missing/empty log file, a last
// line that does not match the ANCHORED full-line sentinel shape
// "^<LABEL>_EXIT (-?\d+) ([0-9a-f]{40})$" (Codex #1130 P2 — the previous unanchored
// `${label}_EXIT (-?\d+)` parser matched a "<LABEL>_EXIT 0" prefix anywhere on the
// line and ignored everything after it), a sentinel that parses cleanly but names a
// DIFFERENT head than the one expected, or either ref not resolving to the expected
// head.
function lastNonEmptyLine(path) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return null;
  }
  const lines = text.split("\n").filter((l) => l.length > 0);
  return lines.length ? lines[lines.length - 1] : null;
}

function parseSentinelLine(line, label) {
  if (line == null) return null;
  const m = new RegExp(`^${label}_EXIT (-?\\d+) ([0-9a-f]{40})$`).exec(line);
  return m ? { exit: Number(m[1]), sha: m[2] } : null;
}

function revParse(worktree, ref) {
  try {
    return execFileSync("git", ["-C", worktree, "rev-parse", ref], { encoding: "utf8" }).trim();
  } catch (err) {
    return { error: err.message };
  }
}

/**
 * Reads <scratch>/<tag>-pf.log and <scratch>/<tag>-br.log itself, resolves
 * `git -C <worktree> rev-parse HEAD` and `git -C <worktree> rev-parse
 * refs/heads/<branch>`, and applies canPush() against <head>. Returns
 * { ok, reasons } — never throws.
 */
export function verify({ scratch, tag, worktree, branch, head }) {
  const reasons = [];
  const pfPath = join(scratch, `${tag}-pf.log`);
  const brPath = join(scratch, `${tag}-br.log`);
  const preflightLastLine = lastNonEmptyLine(pfPath);
  const breadthLastLine = lastNonEmptyLine(brPath);
  if (preflightLastLine === null) reasons.push(`missing or empty ${pfPath}`);
  if (breadthLastLine === null) reasons.push(`missing or empty ${brPath}`);

  const preflightParsed = preflightLastLine === null ? null : parseSentinelLine(preflightLastLine, "PREFLIGHT");
  const breadthParsed = breadthLastLine === null ? null : parseSentinelLine(breadthLastLine, "BREADTH");
  if (preflightLastLine !== null && preflightParsed === null)
    reasons.push(`${pfPath}: last line does not parse as a PREFLIGHT_EXIT sentinel: ${JSON.stringify(preflightLastLine)}`);
  if (breadthLastLine !== null && breadthParsed === null)
    reasons.push(`${brPath}: last line does not parse as a BREADTH_EXIT sentinel: ${JSON.stringify(breadthLastLine)}`);
  // The line can parse cleanly and still name the WRONG head — the anchored regex only
  // proves the SHAPE is right, not the sha; a tag-scoped log can hold a previous run's
  // well-formed sentinel for another commit.
  if (preflightParsed && preflightParsed.sha !== head)
    reasons.push(`${pfPath}: sentinel names head ${preflightParsed.sha} !== expected ${head}`);
  if (breadthParsed && breadthParsed.sha !== head)
    reasons.push(`${brPath}: sentinel names head ${breadthParsed.sha} !== expected ${head}`);

  const worktreeHead = revParse(worktree, "HEAD");
  if (typeof worktreeHead !== "string") reasons.push(`git -C ${worktree} rev-parse HEAD failed: ${worktreeHead.error}`);
  else if (worktreeHead !== head) reasons.push(`worktree HEAD ${worktreeHead} !== expected ${head}`);

  const branchHead = revParse(worktree, `refs/heads/${branch}`);
  if (typeof branchHead !== "string") reasons.push(`git -C ${worktree} rev-parse refs/heads/${branch} failed: ${branchHead.error}`);
  else if (branchHead !== head) reasons.push(`refs/heads/${branch} is at ${branchHead}, !== expected ${head}`);

  // Only ask canPush() once every input it needs parsed cleanly; a parse failure or a
  // ref mismatch above is already a refusal and canPush() would just re-report it
  // confusingly (headSha undefined, etc).
  if (reasons.length) return { ok: false, reasons };

  const gate = canPush(
    { headSha: typeof worktreeHead === "string" ? worktreeHead : null, preflightExit: preflightParsed.exit, preflightLastLine, breadthExit: breadthParsed.exit, breadthLastLine },
    head,
  );
  return gate;
}

function runVerifyCli(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--") && a !== "--verify") {
      args[a.slice(2)] = argv[i + 1];
      i++;
    }
  }
  const { scratch, tag, worktree, branch, head } = args;
  if (!scratch || !tag || !worktree || !branch || !head) {
    console.error("land-branch-gate --verify requires --scratch --tag --worktree --branch --head");
    process.exit(1);
  }
  const { ok, reasons } = verify({ scratch, tag, worktree, branch, head });
  if (!ok) {
    console.error(`land-branch-gate --verify REFUSED (head ${head}):`);
    for (const r of reasons) console.error(`  ${r}`);
    process.exit(1);
  }
  console.log(`land-branch-gate --verify PASS: head ${head} verified from ${scratch}/${tag}-{pf,br}.log and refs/heads/${branch}`);
  process.exit(0);
}

function withTempGitRepo(fn) {
  const dir = mkdtempSync(join(tmpdir(), "land-branch-gate-verify-"));
  try {
    execFileSync("git", ["init", "-q", dir]);
    execFileSync("git", ["-C", dir, "config", "user.email", "test@example.com"]);
    execFileSync("git", ["-C", dir, "config", "user.name", "test"]);
    writeFileSync(join(dir, "f.txt"), "x\n");
    execFileSync("git", ["-C", dir, "add", "f.txt"]);
    execFileSync("git", ["-C", dir, "commit", "-q", "-m", "initial"]);
    const head = execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    execFileSync("git", ["-C", dir, "branch", "feature-branch", head]);
    fn(dir, head);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function selfTest() {
  const HEAD = "abc1234deadbeef";
  const good = { headSha: HEAD, preflightExit: 0, preflightLastLine: `PREFLIGHT_EXIT 0 ${HEAD}`, breadthExit: 0, breadthLastLine: `BREADTH_EXIT 0 ${HEAD}` };
  const cases = [
    { name: "all green pushes", run: good, expect: true },
    { name: "missing breadth sentinel refused", run: { ...good, breadthLastLine: "" }, expect: false },
    { name: "missing preflight sentinel refused", run: { ...good, preflightLastLine: "" }, expect: false },
    { name: "non-zero breadth exit refused", run: { ...good, breadthExit: 1, breadthLastLine: `BREADTH_EXIT 1 ${HEAD}` }, expect: false },
    { name: "non-zero preflight exit refused", run: { ...good, preflightExit: 1, preflightLastLine: `PREFLIGHT_EXIT 1 ${HEAD}` }, expect: false },
    { name: "mismatched head refused", run: { ...good, headSha: "other" }, expect: false },
    { name: "exit 0 with stale/lying last-line text refused", run: { ...good, breadthLastLine: "some other line" }, expect: false },
    { name: "stale sentinel from a previous run at a different sha refused", run: { ...good, preflightLastLine: "PREFLIGHT_EXIT 0 someOldSha", breadthLastLine: "BREADTH_EXIT 0 someOldSha" }, expect: false },
    { name: "null run refused", run: null, expect: false },
    // Codex #1130 P2: the old "literally contain" + .includes(expectedHead) checks
    // both passed a line with a stale sha CONCATENATED with the expected one in
    // trailing text — exact-equality of the whole line closes that.
    { name: "concatenated stale-then-expected head refused", run: { ...good, preflightLastLine: `PREFLIGHT_EXIT 0 deadbeef00deadbeef00deadbeef00deadbeef00 unrelated=${HEAD}` }, expect: false },
    { name: "trailing space after expected head refused", run: { ...good, breadthLastLine: `BREADTH_EXIT 0 ${HEAD} ` }, expect: false },
  ];
  let pass = 0;
  for (const c of cases) {
    const { ok } = canPush(c.run, HEAD);
    if (ok === c.expect) { pass++; console.log(`PASS: ${c.name}`); }
    else console.error(`FAIL: ${c.name} — got ok=${ok}, want ${c.expect}`);
  }
  // The workflow's inlined copy must equal this function (whitespace-normalised); a
  // drifted mirror would let the workflow push on a rule this file no longer holds.
  const norm = (s) => s.replace(/\s+/g, " ").trim();
  let mirrored = false;
  try { mirrored = norm(readFileSync(new URL("../../.claude/workflows/land-branch.js", import.meta.url), "utf8")).includes(norm(canPush.toString())); } catch { mirrored = false; }
  if (mirrored) { pass++; console.log("PASS: .claude/workflows/land-branch.js carries a byte-for-byte mirror of canPush"); }
  else console.error("FAIL: .claude/workflows/land-branch.js does not carry this exact canPush — re-mirror it");

  // --verify: a temp git repo under os.tmpdir() (never inside this tree), never
  // reused between cases (fresh scratch dir each time avoids one case's log files
  // leaking into the next).
  withTempGitRepo((dir, head) => {
    const scratch = mkdtempSync(join(tmpdir(), "land-branch-gate-verify-scratch-"));
    try {
      const tag = "vt";
      const pf = join(scratch, `${tag}-pf.log`);
      const br = join(scratch, `${tag}-br.log`);
      const writeGood = () => {
        writeFileSync(pf, `preflight output\nPREFLIGHT_EXIT 0 ${head}\n`);
        writeFileSync(br, `breadth output\nBREADTH_EXIT 0 ${head}\n`);
      };

      writeGood();
      let r = verify({ scratch, tag, worktree: dir, branch: "feature-branch", head });
      if (r.ok) { pass++; console.log("PASS: --verify good logs + matching head → exit 0"); }
      else console.error(`FAIL: --verify good logs + matching head — refused: ${JSON.stringify(r.reasons)}`);

      writeGood();
      rmSync(br);
      r = verify({ scratch, tag, worktree: dir, branch: "feature-branch", head });
      if (!r.ok) { pass++; console.log("PASS: --verify missing br.log → refused"); }
      else console.error("FAIL: --verify missing br.log did not refuse");

      writeFileSync(pf, `preflight output\nPREFLIGHT_EXIT 1 ${head}\n`);
      writeFileSync(br, `breadth output\nBREADTH_EXIT 0 ${head}\n`);
      r = verify({ scratch, tag, worktree: dir, branch: "feature-branch", head });
      if (!r.ok) { pass++; console.log("PASS: --verify PREFLIGHT_EXIT 1 → refused"); }
      else console.error("FAIL: --verify PREFLIGHT_EXIT 1 did not refuse");

      // A well-formed, valid-hex sentinel naming a DIFFERENT commit than expected — this
      // exercises the new "sentinel names head X !== expected" reason specifically
      // (the old fixture used a non-hex "someOtherSha" that would only ever hit the
      // separate "does not parse" refusal, never the sha-mismatch one added here).
      const STALE_SHA = "0".repeat(40);
      writeFileSync(pf, `preflight output\nPREFLIGHT_EXIT 0 ${STALE_SHA}\n`);
      writeFileSync(br, `breadth output\nBREADTH_EXIT 0 ${STALE_SHA}\n`);
      r = verify({ scratch, tag, worktree: dir, branch: "feature-branch", head });
      if (!r.ok && r.reasons.some((x) => x.includes("sentinel names head"))) { pass++; console.log("PASS: --verify sentinel at another (valid-hex) sha → refused (sentinel-head reason)"); }
      else console.error(`FAIL: --verify sentinel at another sha — got ok=${r.ok}, reasons=${JSON.stringify(r.reasons)}`);

      // Codex #1130 P2's concatenated form at the --verify layer: a stale sha followed
      // by trailing text that happens to include the EXPECTED head does not parse under
      // the anchored full-line regex, so it is refused by the parse check rather than
      // ever reaching a sha comparison.
      writeFileSync(pf, `preflight output\nPREFLIGHT_EXIT 0 ${STALE_SHA} unrelated=${head}\n`);
      writeFileSync(br, `breadth output\nBREADTH_EXIT 0 ${head}\n`);
      r = verify({ scratch, tag, worktree: dir, branch: "feature-branch", head });
      if (!r.ok) { pass++; console.log("PASS: --verify concatenated stale+expected sentinel line → refused"); }
      else console.error("FAIL: --verify concatenated stale+expected sentinel line did not refuse");

      // This case must exercise the BRANCH-REF check specifically, not the HEAD check:
      // worktree HEAD stays AT the expected head (detached), while refs/heads/<branch>
      // is force-moved elsewhere. If the branch-ref check were deleted, this would
      // still pass (worktree HEAD matches) — the assertion below on the reason text
      // is what catches that, not just `!r.ok`.
      writeGood();
      execFileSync("git", ["-C", dir, "checkout", "-q", "--detach", head]);
      execFileSync("git", ["-C", dir, "commit", "--allow-empty", "-q", "-m", "a sha the branch ref will point to instead"]);
      const otherSha = execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
      execFileSync("git", ["-C", dir, "checkout", "-q", "--detach", head]);
      execFileSync("git", ["-C", dir, "branch", "-f", "feature-branch", otherSha]);
      r = verify({ scratch, tag, worktree: dir, branch: "feature-branch", head });
      if (!r.ok && r.reasons.some((x) => x.includes("refs/heads/"))) { pass++; console.log("PASS: --verify refs/heads/<branch> not at HEAD → refused (branch-ref reason)"); }
      else console.error(`FAIL: --verify refs/heads/<branch> not at HEAD — got ok=${r.ok}, reasons=${JSON.stringify(r.reasons)}`);
      execFileSync("git", ["-C", dir, "branch", "-f", "feature-branch", head]);

      writeFileSync(pf, `preflight output\nsomething that is not a sentinel line at all\n`);
      writeFileSync(br, `breadth output\nBREADTH_EXIT 0 ${head}\n`);
      r = verify({ scratch, tag, worktree: dir, branch: "feature-branch", head });
      if (!r.ok) { pass++; console.log("PASS: --verify unparsable last line → refused"); }
      else console.error("FAIL: --verify unparsable last line did not refuse");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  const total = cases.length + 1 + 7;
  console.log(`${pass}/${total} passed`);
  if (pass !== total) process.exit(1);
}

// --classify-branch: derive the owner-decision class of a merge request from its DIFF, not from anyone's
// say-so. The GitLab form of the land-branch classifier: the changed paths of an MR (old and new, so a rename OUT
// of a gated path still counts) go through check-owner-gated-surfaces' own classifyDiff, so the class here and the
// class the owner-gated gate computes cannot differ. Fail-closed: anything that is not a complete, well-formed diff
// listing (no entries, a malformed entry, a truncated page walk) is "owner-gated", never "autonomous".
//
//   node scripts/lib/land-branch-gate.mjs --classify-branch --mr <iid> [--project <id>]
//     reads GITLAB_TOKEN from the environment (never printed); exit 0 autonomous, 3 owner-gated, 1 error.
export function classifyMrDiffs(diffs, { complete = true } = {}) {
  const closed = (reason) => ({ tier: "owner-gated", matched: [], files: [], reasons: [reason] });
  if (complete !== true) return closed("the diff listing is incomplete (page limit reached); an unseen file could be gated");
  if (!Array.isArray(diffs) || diffs.length === 0) return closed("no diff entries; an empty or unreadable diff is not proof of an autonomous change");
  const files = new Set();
  for (const d of diffs) {
    if (!d || typeof d !== "object") return closed("a diff entry is not an object");
    const paths = [d.new_path, d.old_path].filter((x) => x !== undefined && x !== null);
    if (paths.length === 0 || paths.some((x) => typeof x !== "string" || x.length === 0)) return closed("a diff entry has no readable path");
    for (const x of paths) files.add(x);
  }
  const list = [...files];
  const { tier, matched } = classifyDiff(list);
  return { tier, matched, files: list, reasons: [] };
}

// Walks every page of GET /projects/:id/merge_requests/:iid/diffs. `fetchImpl` is injectable so the self-test never
// touches a network. A walk that hits `maxPages` is reported incomplete (and so classifies owner-gated).
export async function fetchMrDiffs({ apiBase, project, iid, token, fetchImpl = fetch, maxPages = 40 }) {
  const diffs = [];
  let page = 1;
  for (let n = 0; n < maxPages; n++) {
    const url = `${apiBase}/projects/${encodeURIComponent(project)}/merge_requests/${encodeURIComponent(iid)}/diffs?per_page=100&page=${page}`;
    const res = await fetchImpl(url, { headers: { "PRIVATE-TOKEN": token } });
    if (!res.ok) throw new Error(`GitLab answered HTTP ${res.status} for the diff listing`);
    const body = await res.json();
    if (!Array.isArray(body)) throw new Error("GitLab diff listing is not an array");
    diffs.push(...body);
    const next = res.headers.get("x-next-page");
    if (!next) return { diffs, complete: true };
    page = Number(next);
    if (!Number.isInteger(page) || page < 1) throw new Error("GitLab returned an unreadable next-page header");
  }
  return { diffs, complete: false };
}

async function runClassifyBranchCli(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--") && argv[i] !== "--classify-branch") { args[argv[i].slice(2)] = argv[i + 1]; i++; }
  }
  const token = process.env.GITLAB_TOKEN;
  const project = args.project ?? process.env.CI_PROJECT_ID;
  if (!/^[0-9]+$/.test(args.mr ?? "") || !project || !token) {
    console.error("land-branch-gate --classify-branch requires --mr <iid>, a project (--project or CI_PROJECT_ID) and GITLAB_TOKEN in the environment");
    process.exit(1);
  }
  try {
    const apiBase = process.env.CI_API_V4_URL ?? "https://gitlab.com/api/v4";
    const { diffs, complete } = await fetchMrDiffs({ apiBase, project, iid: args.mr, token });
    const result = classifyMrDiffs(diffs, { complete });
    console.log(JSON.stringify({ mr: Number(args.mr), tier: result.tier, matched: result.matched, files: result.files, reasons: result.reasons }, null, 2));
    process.exit(result.tier === "autonomous" ? 0 : 3);
  } catch (err) {
    console.error(`land-branch-gate --classify-branch failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

async function classifyBranchSelfTest() {
  const results = [];
  const check = (name, ok) => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}: ${name}`); };
  const d = (new_path, old_path = new_path) => ({ new_path, old_path });
  const sets = [
    ["a plain doc is autonomous", ["docs/guide.md"]],
    ["a decision-path file is owner-gated", ["lib/signalgrid-core/src/decision.ts"]],
    ["safety machinery is owner-gated", ["scripts/mac/lane-tick.sh"]],
    ["an owner-reserved file is owner-gated", ["README.md"]],
    ["one gated file among plain ones gates the whole MR", ["docs/guide.md", "lib/signalgrid-core/src/decision.ts"]],
  ];
  for (const [name, files] of sets) {
    const got = classifyMrDiffs(files.map((f) => d(f)));
    const want = classifyDiff(files);
    check(`class from the MR diff matches classifyDiff: ${name}`, got.tier === want.tier && JSON.stringify(got.matched) === JSON.stringify(want.matched));
  }
  check("a rename OUT of a gated path is still owner-gated", classifyMrDiffs([d("docs/moved.md", "lib/signalgrid-core/src/decision.ts")]).tier === "owner-gated");
  check("a rename INTO a gated path is owner-gated", classifyMrDiffs([d("lib/signalgrid-core/src/decision.ts", "docs/old.md")]).tier === "owner-gated");
  check("an empty diff fails closed to owner-gated", classifyMrDiffs([]).tier === "owner-gated");
  check("a non-array diff fails closed to owner-gated", classifyMrDiffs(undefined).tier === "owner-gated");
  check("a malformed entry fails closed to owner-gated", classifyMrDiffs([d("docs/guide.md"), { new_path: 7 }]).tier === "owner-gated");
  check("an incomplete page walk fails closed even when every seen file is plain", classifyMrDiffs([d("docs/guide.md")], { complete: false }).tier === "owner-gated");
  const pages = [
    { body: [d("docs/a.md")], next: "2" },
    { body: [d("docs/b.md")], next: "" },
  ];
  let calls = 0;
  const stub = async () => { const p = pages[calls++]; return { ok: true, status: 200, json: async () => p.body, headers: { get: () => p.next } }; };
  const walked = await fetchMrDiffs({ apiBase: "https://example.invalid/api/v4", project: "1", iid: "2", token: "t", fetchImpl: stub });
  check("the page walk reads every page and reports complete", walked.complete === true && walked.diffs.length === 2 && calls === 2);
  const endless = async () => ({ ok: true, status: 200, json: async () => [d("docs/a.md")], headers: { get: () => "9" } });
  const capped = await fetchMrDiffs({ apiBase: "https://example.invalid/api/v4", project: "1", iid: "2", token: "t", fetchImpl: endless, maxPages: 3 });
  check("a walk that hits the page cap is incomplete and so owner-gated", capped.complete === false && classifyMrDiffs(capped.diffs, { complete: capped.complete }).tier === "owner-gated");
  let threw = false;
  try { await fetchMrDiffs({ apiBase: "x", project: "1", iid: "2", token: "t", fetchImpl: async () => ({ ok: false, status: 403 }) }); } catch { threw = true; }
  check("an HTTP error throws instead of classifying", threw);
  const pass = results.filter(Boolean).length;
  console.log(`classify-branch: ${pass}/${results.length} passed`);
  if (pass !== results.length) process.exit(1);
}

const invokedDirectly = isMainModule(process.argv[1], import.meta.url);
if (invokedDirectly && process.argv.includes("--verify")) {
  runVerifyCli(process.argv.slice(2));
} else if (invokedDirectly && process.argv.includes("--classify-branch")) {
  await runClassifyBranchCli(process.argv.slice(2));
} else if (invokedDirectly && process.argv.includes("--self-test")) {
  selfTest();
  await classifyBranchSelfTest();
}
