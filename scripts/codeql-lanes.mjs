#!/usr/bin/env node
// Three questions that .github/workflows/codeql.yml asks about its own work.
//
//   --scope <language> <key>        has mainline a result for exactly this Apple code? Writes swift=true|false and result=<id>.
//   --carry <id> <out>              fetches that result. Writes carried=true|false.
//   --read <language> <folder>      did the scan really read our files of this language?
//   --self-test
//
// WHY --scope. A Swift scan needs a Mac, and GitHub has few. It is left out only when a
// scan of mainline has already read the same Apple files, byte for byte. "This change
// touches no Apple file" is not enough: the last landing may still be waiting for its scan,
// or the scan failed, and then mainline's newest result is about other code. No answer
// from GitHub or git starts the scan.
//
// WHY --carry. GitHub compares a pull request with mainline language by language. If one
// is missing, its "CodeQL" check stays neutral, and then it does not fail for a new
// finding in any language. So the result that --scope found is handed in for this change.
//
// WHY --read. A scan that read nothing also ends green. CodeQL lists each file that it
// read in its result. This compares that list with the files that git tracks, names the
// ones that are missing, and fails when too many are.
//
// It never prints a finding: the log of a public repository is public.

import { appendFileSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { isMainModule } from "./lib/is-main.mjs";

const APPLE = [
  "native/ios/",
  "native/shared/",
  ".github/codeql/",
  ".github/workflows/codeql.yml",
  "scripts/codeql-lanes.mjs",
];

/** The results in `list` that this workflow job made for this language, newest first. */
export function ourResults(list, language, key) {
  const ours = list.filter((a) => a.tool?.name === "CodeQL" && a.category === `/language:${language}` && a.analysis_key === key && !a.error);
  return ours.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

// Not only the newest: when two landings are scanned at once, the older one can end last.
const TRIES = 5;

/** The id of a result of mainline whose Apple files are the ones checked out, or null.
 *  `ask(path)` gives the body of a GitHub answer, `same(commit)` compares the files. */
export async function resultFor(ask, same, repo, branch, language, key) {
  let tried = 0;
  // About five results per landing, so 20 pages reach back several weeks; the weekly scan is nearer.
  for (let page = 1; page <= 20; page++) {
    const list = JSON.parse(await ask(`/repos/${repo}/code-scanning/analyses?ref=${encodeURIComponent(`refs/heads/${branch}`)}&tool_name=CodeQL&per_page=100&page=${page}`));
    if (!Array.isArray(list)) return null;
    for (const result of ourResults(list, language, key)) {
      if (Number.isSafeInteger(result.id) && same(result.commit_sha)) return result.id;
      if (++tried === TRIES) return null;
    }
    if (list.length < 100) return null;
  }
  return null;
}

/** Are the Apple files of this commit the ones checked out? Only a proven yes is true. */
export function sameApple(git, commit) {
  if (!/^[0-9a-f]{40}$/.test(commit ?? "")) return false;
  try {
    git(["fetch", "--quiet", "--depth=1", "origin", commit]);
    return git(["diff", "--name-only", "--no-renames", commit, "HEAD", "--", ...APPLE]).trim() === "";
  } catch {
    return false;
  }
}

/** Through `gh`, which every GitHub runner has; it takes GH_TOKEN from the environment. */
function askGitHub(path, accept = "application/vnd.github+json") {
  try {
    return execFileSync("gh", ["api", "-H", `Accept: ${accept}`, path], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, timeout: 60_000, stdio: ["ignore", "pipe", "ignore"] });
  } catch (error) {
    // Its own message can quote the answer, and this log is public.
    throw new Error(`GitHub gave no answer (${error.code ?? `exit ${error.status}`})`);
  }
}

const LANGUAGES = {
  "javascript-typescript": /\.(?:[cm]?[jt]s|[jt]sx)$/,
  python: /\.py$/,
  actions: /^\.github\/workflows\/[^/]+\.ya?ml$/,
  rust: /\.rs$/,
  "java-kotlin": /\.(?:kt|java)$/,
  swift: /\.swift$/,
};
// Below this share the scan fails. Not 100: one file with syntax that CodeQL does not
// know yet must not stop every pull request. Each unread file is named in the log.
export const FLOOR = 0.9;

/** The files that a CodeQL result says it read. */
export function filesRead(sarif) {
  const read = new Set();
  for (const run of sarif?.runs ?? []) {
    for (const invocation of run.invocations ?? []) {
      for (const note of invocation.toolExecutionNotifications ?? []) {
        if (!/successfully-extracted-files$/.test(note.descriptor?.id ?? "")) continue;
        for (const place of note.locations ?? []) {
          const uri = place.physicalLocation?.artifactLocation?.uri;
          if (uri) read.add(decodeURIComponent(uri));
        }
      }
    }
  }
  return read;
}

export function judge(language, tracked, read) {
  const kind = LANGUAGES[language];
  if (!kind) return { ok: false, line: `unknown language ${language}`, unread: [] };
  const ours = tracked.filter((f) => kind.test(f));
  const unread = ours.filter((f) => !read.has(f));
  const got = ours.length - unread.length;
  return {
    ok: ours.length > 0 && got / ours.length >= FLOOR,
    line: `${language}: read ${got} of ${ours.length} files`,
    unread,
  };
}

async function selfTest() {
  const note = (id, uri) => ({
    descriptor: { id },
    locations: [{ physicalLocation: { artifactLocation: { uri } } }],
  });
  const result = (...notes) => ({ runs: [{ invocations: [{ toolExecutionNotifications: notes }] }] });
  const ten = Array.from({ length: 10 }, (_, i) => `a/${i}.py`);
  const KEY = "w.yml:swift";
  const made = (id, day, more = {}) => ({ id, created_at: `2026-12-${day}T00:00:00Z`, tool: { name: "CodeQL" }, category: "/language:swift", analysis_key: KEY, error: "", ...more });
  const github = (pages) => async (path) => JSON.stringify(pages[Number(/&page=(\d+)/.exec(path)[1]) - 1] ?? []);
  const find = (pages, same = () => true) => resultFor(github(pages), same, "o/r", "main", "swift", KEY);
  const SHA = "a".repeat(40);
  const repo = (changed) => (args) => (args[0] === "fetch" ? "" : args[0] === "diff" && args.includes(SHA) && args.includes("HEAD") && args.includes("native/ios/") ? changed : "?");
  const six = Array.from({ length: 6 }, (_, i) => made(i, `0${i + 1}`, { commit_sha: `c${i}` }));
  const full = Array.from({ length: 100 }, (_, i) => made(i, "01", { category: "/language:rust" }));
  const cases = [
    ["the newest result comes first", ourResults([made(1, "01"), made(3, "03"), made(2, "02")], "swift", KEY).map((a) => a.id).join() === "3,2,1"],
    ["another language, job or tool, or a failed one, is not taken", ourResults([made(1, "01", { category: "/language:rust" }),
      made(2, "02", { analysis_key: "dynamic/x:y" }), made(3, "03", { tool: { name: "other" } }), made(4, "04", { error: "bad" })], "swift", KEY).length === 0],
    ["a result for the same Apple code is found", (await find([[made(7, "01")]])) === 7],
    ["a result for other Apple code is not", (await find([[made(7, "01")]], () => false)) === null],
    ["an older result for the same code is found behind a newer one", (await find([six], (c) => c === "c3")) === 3],
    ["the sixth is not asked for", (await find([six], (c) => c === "c0")) === null],
    ["an older page is read too", (await find([full, [made(8, "01")]])) === 8],
    ["no result yet finds nothing", (await find([[]])) === null],
    ["an answer that is no list finds nothing", (await resultFor(async () => "{}", () => true, "o/r", "main", "swift", KEY)) === null],
    ["a result without a number finds nothing", (await find([[made("7;x", "01")]])) === null],
    ["the same Apple files are the same", sameApple(repo("\n"), SHA) === true],
    ["one changed Apple file is not", sameApple(repo("native/ios/a.swift\n"), SHA) === false],
    ["no answer from git is not the same", sameApple(() => { throw new Error("no git"); }, SHA) === false],
    ["a commit without a full id is not the same", sameApple(() => "", "main") === false && sameApple(() => "", undefined) === false],
    ["a read file counts", filesRead(result(note("py/diagnostics/successfully-extracted-files", "a/b%20c.py"))).has("a/b c.py")],
    ["another message does not count", filesRead(result(note("py/diagnostics/extraction-warnings", "a.py"))).size === 0],
    ["an empty result read nothing", filesRead({}).size === 0],
    ["all read passes", judge("python", ten, new Set(ten)).ok === true],
    ["nine of ten passes and names the tenth", judge("python", ten, new Set(ten.slice(1))).ok === true
      && judge("python", ten, new Set(ten.slice(1))).unread.join() === "a/0.py"],
    ["eight of ten fails", judge("python", ten, new Set(ten.slice(2))).ok === false],
    ["nothing read fails", judge("python", ten, new Set()).ok === false],
    ["files of another language do not help", judge("swift", ["a.swift"], new Set(["a.py"])).ok === false],
    ["no file of the language fails", judge("rust", ten, new Set(ten)).ok === false],
    ["an unknown language fails", judge("cobol", ten, new Set(ten)).ok === false],
  ];
  let failed = 0;
  for (const [name, ok] of cases) {
    console.log(`  ${ok ? "ok  " : "FAIL"} ${name}`);
    if (!ok) failed++;
  }
  console.log(`codeql-lanes self-test: ${cases.length - failed}/${cases.length}`);
  return failed === 0;
}

async function main(argv) {
  const git = (args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const tell = (line) => {
    console.log(line);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
  };
  if (argv[0] === "--self-test") return (await selfTest()) ? 0 : 1;
  if (argv[0] === "--scope" && argv.length === 3) {
    let id = null;
    // The weekly run and one by hand always scan.
    if (["pull_request", "push"].includes(process.env.GITHUB_EVENT_NAME)) {
      try {
        id = await resultFor(askGitHub, (commit) => sameApple(git, commit), process.env.GITHUB_REPOSITORY, process.env.MAINLINE, argv[1], argv[2]);
      } catch (error) {
        console.log(error.message);
      }
    }
    tell(`swift=${id === null}`);
    tell(`result=${id ?? ""}`);
    return 0;
  }
  if (argv[0] === "--carry" && argv.length === 3 && /^\d+$/.test(argv[1])) {
    let ok = false;
    try {
      const text = askGitHub(`/repos/${process.env.GITHUB_REPOSITORY}/code-scanning/analyses/${argv[1]}`, "application/sarif+json");
      ok = Array.isArray(JSON.parse(text).runs);
      if (ok) writeFileSync(argv[2], text);
    } catch (error) {
      console.log(error instanceof SyntaxError ? "GitHub's answer is not a result" : error.message);
    }
    if (!ok) console.log(`::warning::Mainline's result could not be fetched, so GitHub's "CodeQL" check cannot compare this change and stays neutral.`);
    tell(`carried=${ok}`);
    return 0;
  }
  if (argv[0] === "--read" && argv.length === 3) {
    const read = new Set();
    for (const name of readdirSync(argv[2]).filter((n) => n.endsWith(".sarif"))) {
      for (const file of filesRead(JSON.parse(readFileSync(join(argv[2], name), "utf8")))) read.add(file);
    }
    const verdict = judge(argv[1], git(["ls-files", "-z"]).split("\0").filter(Boolean), read);
    console.log(verdict.line);
    for (const file of verdict.unread) console.log(`  not read: ${file}`);
    if (!verdict.ok) console.error(`::error::The scan read too few files (${verdict.line}). It proves nothing about the rest.`);
    return verdict.ok ? 0 : 1;
  }
  console.error("usage: codeql-lanes.mjs --scope <language> <key> | --carry <id> <out> | --read <language> <folder> | --self-test");
  return 64;
}

if (isMainModule(process.argv[1], import.meta.url)) process.exit(await main(process.argv.slice(2)));
