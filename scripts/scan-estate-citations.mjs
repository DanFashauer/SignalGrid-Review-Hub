// scan-estate-citations.mjs — run the cited-path check across every repository in the
// estate, not just this one.
//
//   node scripts/scan-estate-citations.mjs              # report
//   node scripts/scan-estate-citations.mjs --json       # machine-readable
//   node scripts/scan-estate-citations.mjs --self-test  # the locator and the tally; no disk, no git
//
// WHY THE ESTATE AND NOT JUST THIS REPO. The defect this catches — a document citing a
// file that is not there — is worst in the repositories nobody is looking at. This one
// has 189 gates watching it (measured 2026-09-06 by `node scripts/check-gate-census.mjs`,
// which prints the current figure — this line said "~175" and there is no point retyping a
// number the census owns); the private core, the legacy `DEV` tree and the MCP server
// have none. And a reader deciding what to build does not stop at a repository boundary:
// the private core's own "Where things live" map is exactly the kind of document an
// agent treats as ground truth, and it is the least likely to have been re-measured.
//
// A REPO THAT COULD NOT BE SCANNED IS REPORTED, NEVER COUNTED CLEAN. This is the same
// law the simulation-request loop enforces one floor down: unrun is not green. A missing
// checkout is loud here, because "5 of 7 clean" and "5 clean, 2 never opened" look
// identical in a summary and mean completely different things.
//
// Look at the declared path, its canonical folder spelling, and the folder beside the
// primary Git worktree, in that order. A verified match is a checkout root with the exact
// github.com owner/name origin, and the first verified match is scanned: a second clone must not
// stop a readable one from being checked. The estate stays declared, with no directory walk
// or clone.
//
// The checkout this script runs in is the exception: it is scanned whatever its origin is.
// It is the tree in front of the caller, not a folder that might be somebody else's, and a
// clone from GitLab or a sandbox proxy that skipped itself would exit 0 on a broken citation.
// Other checkouts prefer github.com identity: a proxy or GitLab address does not prove
// which GitHub repository the folder holds. If no verified
// GitHub copy exists, a declared checkout root can still be scanned with a matching GitLab
// or loopback sandbox-proxy origin, or no origin. Sibling folders require GitHub identity;
// a declared origin naming another owner or repository is still refused.
import { existsSync, realpathSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { repoKeyFromRemote } from "./lib/remote-key.mjs";
import { isMainModule } from "./lib/is-main.mjs";
import { scrubProcessGitEnv } from "./lib/scratch-git.mjs";

// Guarded on being the entry point: importing `locate` or `tally` must not scan the estate.
const isEntry = isMainModule(process.argv[1], import.meta.url);
const SELF_TEST = isEntry && process.argv.includes("--self-test");
if (isEntry) scrubProcessGitEnv(); // A caller's Git index or worktree cannot identify a different checkout.
// check-cited-paths.mjs runs `git ls-files` when it LOADS (via lib/skill-plane.mjs). The
// self-test needs none of it — `locate` and `tally` take their disk and git as arguments, and
// the origin parser is the git-free lib/remote-key.mjs — so it is not loaded for the
// self-test, which then runs with git off PATH.
const { scanRepo } = SELF_TEST ? {} : await import("./check-cited-paths.mjs");

const SELF_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// The estate, declared rather than discovered: a scan that silently covers whatever
// happens to be on disk cannot tell you what it missed.
export const ESTATE = [
  { name: "SignalGrid-Review-Hub", path: SELF_ROOT, sibling: "SignalGrid-Review-Hub", note: "this repository — the product surface" },
  {
    name: "signalgrid",
    path: "/workspace/signalgrid",
    sibling: "SignalGrid",
    // Not marked `archived`: no confirmed reading says it is read-only, so its breaks gate.
    note: "private core (Replit lineage)",
  },
  {
    name: "dev",
    path: "/workspace/dev",
    // Use the canonical folder spelling on case-sensitive filesystems.
    sibling: "DEV",
    note:
      "legacy alpha lineage, superseded — archived on GitHub and read-only " +
      "(api.github.com `archived: true`, read 2026-10-01)",
    archived: true,
  },
  { name: "signalgrid-inspiration", path: "/workspace/signalgrid-inspiration", note: "private intake source material" },
  { name: "vaultlens", path: "/workspace/danfashauer/vaultlens", note: "separate product" },
  {
    name: "fleet",
    path: "/workspace/fleet",
    note: "fork of fleetdm/fleet — upstream's docs, not this owner's writing",
    upstreamFork: true,
  },
];

// An origin naming another owner is refused: a same-named clone of someone else's repository is
// not the repository being counted. Declared, like the estate (the same owner as the
// SELF_KEY in check-cited-paths.mjs); an owner change fails closed — every sibling reads
// NOT SCANNED until this is updated.
const OWNER = "DanFashauer";

const expectedName = (entry) => entry.sibling ?? basename(entry.path);

function gitRead(dir, args) {
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}

// The raw `origin` URL, or undefined when there is no origin / git cannot read the
// directory. Raw on purpose: `locate` parses it with repoKeyFromRemote, so the self-test
// feeds it URL strings and exercises the real parser. No origin is accepted only at the
// declared checkout root, after looking for a verified GitHub copy.
function gitOriginUrl(dir) {
  try {
    return gitRead(dir, ["remote", "get-url", "--all", "origin"]);
  } catch {
    return undefined;
  }
}

// True only when `dir` IS the top of a git working tree. A plain subdirectory of some other
// checkout inherits that checkout's origin, so the origin check alone would accept an empty
// child folder and report it CLEAN while the real repository goes unscanned (Codex review of
// #1939, P2). Unreadable or mismatched fails closed.
function isCheckoutRoot(dir) {
  try {
    const top = gitRead(dir, ["rev-parse", "--show-toplevel"]).trim();
    return realpathSync(top) === realpathSync(dir);
  } catch {
    return false;
  }
}

function primaryWorktree(root = SELF_ROOT) {
  try {
    const [first] = gitRead(root, ["worktree", "list", "--porcelain", "-z"]).split("\0");
    const match = /^worktree ([\s\S]+)$/.exec(first);
    if (match && isCheckoutRoot(match[1])) return match[1];
  } catch { /* The declared workspace paths are still available. */ }
  return root;
}

/**
 * Pure (disk and git are injected): where to scan an estate entry, as `{ path }`, or
 * `{ reason }` when it must be reported NOT SCANNED.
 */
export function locate(entry, { exists = existsSync, originUrl = gitOriginUrl, owner = OWNER, isRoot = isCheckoutRoot,
  siblingRoot = SELF_ROOT } = {}) {
  if (entry.path === SELF_ROOT) return { path: entry.path }; // This revision, from a linked worktree too.
  const expected = expectedName(entry);
  const want = `${owner}/${expected}`;
  const candidates = [...new Set([entry.path, resolve(dirname(entry.path), expected), resolve(siblingRoot, "..", expected)])];
  const rejected = [];
  let declaredFallback;
  for (const path of candidates.filter(exists)) {
    const rawOrigin = originUrl(path)?.trim();
    const got = rawOrigin && !/[\r\n]/.test(rawOrigin) ? repoKeyFromRemote(rawOrigin) : undefined;
    const onGitHub = got?.hasOwner && got.host === "github.com" && got.depth === 2;
    const matches = got?.hasOwner && got.key.toLowerCase() === want.toLowerCase();
    const verified = onGitHub && matches;
    const sandboxProxy = matches && ["127.0.0.1", "localhost"].includes(got.host) &&
      got.depth === 3 && /^https?:\/\/[^/]+\/git\//i.test(rawOrigin);
    const fallbackOrigin = matches && ((got.host === "gitlab.com" && got.depth === 2) || sandboxProxy);
    const fallback = path === entry.path && (!rawOrigin || fallbackOrigin);
    if (!verified && !fallback) {
      const safeName = got && /^[\w.-]+(?:\/[\w.-]+)?$/.test(got.key) ? got.key : "an unverified remote";
      const named = !rawOrigin ? "nothing" : got && !got.hasOwner ? `${safeName} (no owner)` : safeName;
      rejected.push(`${path}: origin names ${named}, not github.com/${want}`);
      continue;
    }
    if (!isRoot(path)) {
      rejected.push(`${path}: not the top of a git checkout (a subfolder inherits its parent's origin)`);
      continue;
    }
    if (verified) return { path };
    declaredFallback = { path };
  }
  return declaredFallback ?? { reason: rejected.join("; ") || `no checkout at ${candidates.join(" or ")}` };
}

// `upstreamFork` WAS DECLARED AND READ NOWHERE. The fleet entry carries
// `upstreamFork: true` with the note "upstream's docs, not this owner's writing",
// and nothing in this file ever consulted it — so fleetdm's own broken README links
// were tallied into one figure with this owner's. Measured 2026-09-06: 26 broken
// citations "in 3 repos", of which 23 were fleet's. The headline number was ~9x the
// thing it was supposed to measure, and a reader could not tell from the summary.
//
// A fork's citations are REPORTED (a broken link is still worth seeing) and never
// gate: nobody here wrote them and nobody here can fix them without diverging from
// upstream. An ARCHIVED repository is the same case from the other side: read-only on
// GitHub, so a broken citation in it can be seen but not fixed, and gating on it would
// leave `pnpm run scan:estate` red forever — a script that is always red gets ignored.
//
// GATED on first-party, writable broken citations only; REPORTED for forks, archived
// repos and repos this checkout could not reach. It used to `console.log` its ✗ rows and
// exit 0 on every path, so `pnpm run scan:estate` printed 26 failures and told its
// caller — and any script wrapping it — that everything was fine.
export function tally(results) {
  const reportOnly = (r) => r.upstreamFork || r.archived;
  const sum = (rs) => rs.reduce((n, r) => n + r.missing.length, 0);
  const broken = results.filter((r) => r.status === "BROKEN");
  const firstPartyBroken = broken.filter((r) => !reportOnly(r));
  const reportOnlyBroken = broken.filter(reportOnly);
  const firstPartyMissing = sum(firstPartyBroken);
  return {
    scanned: results.filter((r) => r.status !== "NOT_SCANNED"),
    unscanned: results.filter((r) => r.status === "NOT_SCANNED"),
    firstPartyBroken,
    reportOnlyBroken,
    firstPartyMissing,
    reportOnlyMissing: sum(reportOnlyBroken),
    exitCode: firstPartyMissing > 0 ? 1 : 0,
  };
}

function selfTest() {
  const throwsIfCalled = () => {
    throw new Error("must not be consulted");
  };
  const entry = { name: "demo", path: "/nowhere-declared/Demo" };
  const sib = resolve(SELF_ROOT, "..", "Demo");
  const only = (p) => (q) => q === p;
  const dev = ESTATE.find((e) => e.name === "dev");
  const row = (over) => ({ name: "x", status: "BROKEN", missing: [{ doc: "d", path: "p" }], ...over });
  // `origin` is the RAW URL string: `locate` parses it with the real repoKeyFromRemote, so a
  // case that is wrong in the parser is wrong here. `owner: "acme"` is injected so the cases
  // do not lean on the declared OWNER, except the one that proves the default is wired.
  const url = (u) => () => u;
  const opts = (exists, originUrl) => ({ exists, originUrl, owner: "acme", isRoot: () => true });
  const reads = (u) => locate(entry, opts(only(sib), url(u)));

  const a = locate(entry, opts(only(entry.path), url("https://github.com/acme/Demo")));
  const badDeclared = locate(entry, opts(only(entry.path), url("https://github.com/acme/Other")));
  const nestedDeclared = locate(entry, { ...opts(only(entry.path), url("https://github.com/acme/Demo")), isRoot: () => false });
  const b = reads("https://github.com/ACME/demo");
  const c = locate(entry, opts(() => false, throwsIfCalled));
  const d = reads("https://github.com/acme/SignalGrid-Review-Hub");
  const d2 = reads("https://github.com/acme/Demo.mint");
  const d3 = reads("https://github.com/someone-else/Demo");
  const d4 = reads("/srv/git/acme/Demo");
  const e = locate(entry, opts(only(sib), () => undefined));
  const devSib = resolve(SELF_ROOT, "..", "DEV");
  const f = locate(dev, opts(only(devSib), url("https://github.com/acme/DEV")));
  const g = locate(entry, { ...opts(only(sib), url(`https://github.com/${OWNER}/Demo`)), owner: undefined });
  const sub = locate(entry, { ...opts(only(sib), url("https://github.com/acme/Demo")), isRoot: () => false });
  const signalgrid = ESTATE.find((e) => e.name === "signalgrid");
  // Asked of tally itself, so any flag that excuses a repository from the exit code shows up here.
  const reportOnlyNames = ESTATE.filter((e) => tally([row(e)]).exitCode === 0).map((e) => e.name);
  const cloudCore = locate(signalgrid, opts(only("/workspace/SignalGrid"), url("https://github.com/acme/signalgrid.git")));
  const cloudDev = locate(dev, opts(only("/workspace/DEV"), url("https://github.com/acme/dev.git")));
  const mainSib = "/mock-workspaces/DEV";
  const besideMain = locate(dev, { ...opts(only(mainSib), url("https://github.com/acme/dev")), siblingRoot: "/mock-workspaces/Review-Hub" });
  const both = opts((p) => p === entry.path || p === sib, url("https://github.com/acme/Demo"));
  const twoClones = locate(entry, both);
  const declaredUnproven = locate(entry, { ...both, isRoot: (p) => p !== entry.path });
  const conflictingOrigins = locate(entry, opts(only(entry.path), url("https://github.com/acme/Demo\nhttps://github.com/acme/Other\n")));
  const self = locate(ESTATE[0], { ...opts(() => true, url("https://github.com/acme/SignalGrid-Review-Hub")), siblingRoot: "/mock-workspaces/SignalGrid-Review-Hub" });
  // The origins this repository is really cloned from besides github.com, and no origin at all.
  const otherOrigins = ["https://gitlab.com/acme/signalgrid-review-hub.git", "http://local_proxy@127.0.0.1:41234/git/acme/SignalGrid-Review-Hub", undefined];
  const selfSkipped = otherOrigins.filter((u) => locate(ESTATE[0], opts(() => true, url(u))).path !== SELF_ROOT);
  const declaredElsewhere = ["https://gitlab.com/acme/Demo", "git@gitlab.com:acme/Demo.git", "http://local_proxy@127.0.0.1:41234/git/acme/Demo", undefined]
    .map((u) => locate(entry, opts(only(entry.path), url(u))));
  const fallbackWithSibling = locate(entry, { ...both, originUrl: (p) =>
    p === entry.path ? "https://gitlab.com/acme/Demo" : "https://github.com/acme/Demo" });
  const fallbackImpostors = ["https://gitlab.com/someone-else/Demo", "http://127.0.0.1:41234/git/someone-else/Demo",
    "https://gitlab.com/acme/Other", "https://elsewhere.invalid/acme/Demo",
    "http://127.0.0.1:41234/other/acme/Demo", "ssh://localhost/git/acme/Demo"];
  const wrongFallbacks = fallbackImpostors.filter((u) => locate(entry, opts(only(entry.path), url(u))).path);
  const nestedFallback = locate(entry, { ...opts(only(entry.path), url(undefined)), isRoot: () => false });
  // Origins that must NEVER prove identity. Each is a way an origin can SPELL acme/Demo while
  // naming something else: git resolves a bare `acme/Demo` as a local directory (so the relative
  // forms are paths, not hosted names), an owner that merely ENDS in ours is another owner, and
  // only github.com with exactly owner/name is the repository itself.
  // GH is interpolated, not typed, into the two spellings that put `:word@` in front of it:
  // the publication-boundary gate reads that literal text as a token-bearing git remote.
  const GH = "github.com";
  const impostors = [
    "acme/Demo", // relative path
    "mirrors/acme/Demo", // relative path with an owner-shaped tail
    "acme/Demo.git", // relative path, .git suffix
    "xacme/Demo", // relative path whose first segment ends in the owner
    "https://github.com/xacme/Demo", // owner that ends in ours
    "https://gitlab.com/acme/Demo", // not GitHub
    "git@gitlab.com:acme/Demo.git", // not GitHub, scp form
    "https://github.com/evil/acme/Demo", // deeper than owner/name
    "evil.example:x/acme/Demo.git", // scp form with no user: not a shape the parser vouches for
    "evilhelper::https://github.com/acme/Demo", // remote-helper transport
    "x\ngit@github.com:acme/Demo", // a first line in front of the scp form
    // …the spellings that SAY github.com but that git sends elsewhere (PR #1356 review):
    "github.com:acme/Demo", // owner-less scp: ssh to host github.com, no user — not a shape the parser vouches for
    "hg::https://github.com/acme/Demo", // remote helper in front of a URL
    `evil.invalid:x@${GH}:acme/Demo`, // git splits scp at the FIRST colon: the host is evil.invalid
    `hg::git@${GH}:acme/Demo`, // remote helper in front of the scp form
    "https://evil.invalid#@github.com/acme/Demo", // `#` ends the authority: the host is evil.invalid
    "https://evil.invalid?@github.com/acme/Demo", // `?` ends it too
    "https://evil.invalid\\@github.com/acme/Demo", // …and so does a backslash
    "https:///github.com/acme/Demo", // empty authority
  ];
  // …and the spellings of the genuine repository that MUST still locate, so a parser that
  // refuses everything cannot pass.
  const genuine = [
    "https://github.com/acme/Demo",
    "https://github.com/acme/Demo.git",
    "https://github.com/acme/Demo/",
    "https://user@github.com/acme/Demo",
    "https://github.com/ACME/DEMO",
    "git@github.com:acme/Demo.git",
    "ssh://git@github.com/acme/Demo",
    "https://github.com/acme/Demo\n", // what `git remote get-url` prints
  ];
  const wronglyScanned = impostors.filter((u) => reads(u).path);
  const wronglyRefused = genuine.filter((u) => !reads(u).path);
  const listed = (us) => (us.length ? ` — WRONG: ${us.map((u) => JSON.stringify(u)).join(", ")}` : "");
  const notClean = tally([{ name: "nope", status: "NOT_SCANNED", reason: "r" }]);
  const mixed = tally([{ name: "ok", status: "CLEAN", missing: [] }, { name: "nope", status: "NOT_SCANNED", reason: "r" }]);

  const checks = [
    ["(i) declared path accepted with exact identity and top-level proof", a.path === entry.path && !a.reason],
    ["a configured impostor or nested path is not scanned", !badDeclared.path && !nestedDeclared.path && /not the top/.test(nestedDeclared.reason)],
    ["canonical /workspace folder spelling finds both case-sensitive checkouts", cloudCore.path === "/workspace/SignalGrid" && cloudDev.path === "/workspace/DEV"],
    ["the SignalGrid core is not declared archived, so its broken citations fail the scan", tally([row(signalgrid)]).exitCode === 1],
    [
      `only dev and fleet are report-only: excusing another repository needs a confirmed reading first (declared: ${reportOnlyNames.join(", ")})`,
      reportOnlyNames.join(",") === "dev,fleet",
    ],
    ["a sibling is sought beside the primary checkout", besideMain.path === mainSib],
    ["the scanner checks its own Review Hub worktree and revision", self.path === SELF_ROOT],
    [
      `…whatever its origin is (GitLab, the sandbox proxy, none), so a broken citation here still fails the scan${selfSkipped.length ? ` — SKIPPED: ${selfSkipped.map(String).join(", ")}` : ""}`,
      selfSkipped.length === 0,
    ],
    [
      "a declared checkout with a matching GitLab or sandbox proxy origin, or no origin, is scanned when no verified GitHub copy exists",
      declaredElsewhere.every((l) => l.path === entry.path && !l.reason),
    ],
    ["a verified GitHub sibling takes precedence over a declared GitLab fallback", fallbackWithSibling.path === sib],
    ["declared fallback still refuses another owner, another repository or an unrelated host", wrongFallbacks.length === 0],
    ["declared fallback still requires a checkout root", !nestedFallback.path && /not the top/.test(nestedFallback.reason)],
    ["two verified clones → the declared one is scanned, so its broken citation still fails the scan", twoClones.path === entry.path && !twoClones.reason],
    ["a declared path that cannot prove itself does not hide a verified sibling", declaredUnproven.path === sib],
    ["multiple origin URLs give NOT SCANNED", !conflictingOrigins.path],
    ["(ii) declared absent, sibling present, origin is owner/name (case-insensitively) → the sibling", b.path === sib && !b.reason],
    [
      "(iii) both absent → a reason naming both places, no path (NOT SCANNED), and git is never consulted",
      !c.path && c.reason.includes(entry.path) && c.reason.includes(sib),
    ],
    [
      "(iv) sibling present but origin names another repo (a clone of something else, or a plain dir nested in another checkout) → NOT SCANNED",
      !d.path && d.reason.includes("origin names acme/SignalGrid-Review-Hub, not github.com/acme/Demo"),
    ],
    ["(iv) …and a near-miss name (Demo.mint) is not a match — the name must be exact", !d2.path && !!d2.reason],
    [
      "(iv) …and the right NAME under another OWNER (someone-else/Demo) is not a match — the owner must be ours",
      !d3.path && d3.reason.includes("origin names someone-else/Demo, not github.com/acme/Demo"),
    ],
    [
      "(iv) …and a local-path origin (no owner) proves nothing → NOT SCANNED",
      !d4.path && d4.reason.includes("no owner"),
    ],
    [
      `(iv) …and every impostor spelling of acme/Demo (${impostors.length}: relative paths, an owner that ends in ours, a non-GitHub host, a deeper path, owner-less scp, a remote helper, a stray first line) → NOT SCANNED${listed(wronglyScanned)}`,
      wronglyScanned.length === 0,
    ],
    [
      `(ii) …and every genuine spelling of github.com/acme/Demo (${genuine.length}: https, .git, slash, userinfo, case, scp, ssh://, trailing newline) still locates${listed(wronglyRefused)}`,
      wronglyRefused.length === 0,
    ],
    ["(v) sibling present with no origin → NOT SCANNED, never scanned on faith", !e.path && e.reason.includes("origin names nothing")],
    ["(ii) …with no owner injected, the declared OWNER is the one required", g.path === sib],
    ["(ii-b) a subfolder whose parent checkout has the right origin is NOT SCANNED, never clean", !sub.path && /not the top of a git checkout/.test(sub.reason ?? "")],
    [
      "(ix) dev is declared with its real folder name DEV and as archived, with the premise dated in its note",
      dev?.sibling === "DEV" && dev.archived === true && /archived: true.*2026-10-01/.test(dev.note) && f.path === devSib,
    ],
    [
      "(vi) tally of an archived BROKEN result → exit 0, counted as reported, not as first-party",
      (() => {
        const t = tally([row({ archived: true })]);
        return t.exitCode === 0 && t.reportOnlyMissing === 1 && t.firstPartyMissing === 0 && t.reportOnlyBroken.length === 1;
      })(),
    ],
    ["(vi) …and an upstream fork's BROKEN result is still report-only (the fork rule did not regress)", tally([row({ upstreamFork: true })]).exitCode === 0],
    [
      "(vii) tally of an unflagged first-party BROKEN result → exit 1",
      (() => {
        const t = tally([row({}), row({ archived: true })]);
        return t.exitCode === 1 && t.firstPartyMissing === 1;
      })(),
    ],
    [
      "(viii) a NOT_SCANNED result is never counted as scanned, clean or broken",
      notClean.scanned.length === 0 && notClean.unscanned.length === 1 && notClean.firstPartyBroken.length === 0 && notClean.exitCode === 0,
    ],
    ["(viii) …and next to a CLEAN one it is still only the clean one that counts as scanned", mixed.scanned.length === 1 && mixed.unscanned.length === 1],
    ["(x) the MCP package is a folder of this repository (native/macos/signalgrid-mcp), so it is not an entry of its own", !ESTATE.some((e) => e.name === "signalgrid-mcp")],
  ];

  const failed = checks.filter(([, ok]) => !ok);
  for (const [name, ok] of checks) console.log(`  ${ok ? "ok" : "FAIL"} — ${name}`);
  console.log(`${failed.length === 0 ? "PASS" : "FAIL"} ${checks.length - failed.length}/${checks.length}`);
  return failed.length === 0 ? 0 : 1;
}

function main() {
  const AS_JSON = process.argv.includes("--json");
  const siblingRoot = primaryWorktree();

  const results = [];
  for (const entry of ESTATE) {
    const loc = locate(entry, { siblingRoot });
    if (!loc.path) {
      results.push({ ...entry, status: "NOT_SCANNED", reason: loc.reason });
      continue;
    }
    try {
      const r = scanRepo(loc.path);
      results.push({ ...entry, scannedPath: loc.path, status: r.missing.length === 0 ? "CLEAN" : "BROKEN", ...r });
    } catch (err) {
      results.push({ ...entry, status: "NOT_SCANNED", reason: String(err?.message ?? err) });
    }
  }

  const { scanned, unscanned, firstPartyBroken, reportOnlyBroken, firstPartyMissing, reportOnlyMissing, exitCode } = tally(results);
  const totalMissing = firstPartyMissing + reportOnlyMissing;

  if (AS_JSON) {
    console.log(JSON.stringify({ results, firstPartyMissing, reportOnlyMissing, unscanned: unscanned.length }, null, 2));
    process.exit(exitCode);
  }

  console.log("Estate cited-path scan — a document may not point at a file that is not there\n");
  console.log(`  ${"repository".padEnd(24)} ${"status".padEnd(12)} docs  cites  broken`);
  console.log(`  ${"-".repeat(24)} ${"-".repeat(12)} ----  -----  ------`);
  for (const r of results) {
    const docs = r.status === "NOT_SCANNED" ? "—" : String(r.docs);
    const cites = r.status === "NOT_SCANNED" ? "—" : String(r.checked);
    const bad = r.status === "NOT_SCANNED" ? "—" : String(r.missing.length);
    console.log(`  ${r.name.padEnd(24)} ${r.status.padEnd(12)} ${docs.padStart(4)}  ${cites.padStart(5)}  ${bad.padStart(6)}`);
  }

  for (const r of firstPartyBroken) {
    console.log(`\n── ${r.name} — ${r.missing.length} broken citation(s)  [GATED: this owner's writing]`);
    console.log(`   ${r.note}`);
    for (const m of r.missing) console.log(`   ✗ ${m.doc}  →  ${m.path}`);
  }

  for (const r of reportOnlyBroken) {
    const why = r.upstreamFork ? "upstream fork" : "archived upstream, read-only";
    console.log(`\n── ${r.name} — ${r.missing.length} broken citation(s)  [REPORTED, not gated: ${why}]`);
    console.log(`   ${r.note}`);
    for (const m of r.missing) console.log(`   · ${m.doc}  →  ${m.path}`);
  }

  for (const r of scanned) {
    if (r.scannedPath && r.scannedPath !== r.path) console.log(`\n  note: ${r.name} — scanned ${r.scannedPath} (its origin names ${OWNER}/${expectedName(r)})`);
    if (r.intakeDocs > 0) console.log(`\n  note: ${r.name} — ${r.intakeDocs} pasted/intake document(s) skipped (not this owner's claims)`);
    for (const e of r.exempted ?? []) console.log(`  note: ${r.name} — ${e.doc} exempt, ${e.count} path(s) describing ${e.reason}`);
  }

  if (unscanned.length > 0) {
    console.log(`\n  NOT SCANNED — reported, never counted clean:`);
    for (const r of unscanned) console.log(`    · ${r.name} — ${r.reason}`);
    console.log("    Locations checked include the declared workspace paths and siblings of the primary checkout.");
  }

  console.log(
    `\n${scanned.length}/${ESTATE.length} repositories scanned · ` +
      `${firstPartyMissing} broken citation(s) in ${firstPartyBroken.length} first-party repo(s) [GATED] · ` +
      `${reportOnlyMissing} in ${reportOnlyBroken.length} archived/fork repo(s) [REPORTED] · ${totalMissing} total` +
      (unscanned.length ? ` · ${unscanned.length} NOT SCANNED` : ""),
  );
  if (exitCode !== 0) {
    console.error(
      `\nEstate cited-path scan FAILED: ${firstPartyMissing} broken citation(s) in writing this owner controls.\n` +
        `A document pointing at a file that is not there is read as ground truth by the next agent.`,
    );
  }
  process.exit(exitCode);
}

// The self-test runs BEFORE any scan; `isEntry` is computed at the top of the file.
if (isEntry) {
  if (SELF_TEST) process.exit(selfTest());
  main();
}
