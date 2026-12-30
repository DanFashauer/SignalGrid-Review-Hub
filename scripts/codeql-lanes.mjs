#!/usr/bin/env node
// Two questions that .github/workflows/codeql.yml asks about its own work.
//
//   --scope                      does this change reach the Android code? Writes kotlin=true|false.
//   --read <language> <folder>   did the scan really read our files of this language?
//   --self-test
//
// WHY --scope. A Kotlin scan needs a real Android build. Only an answer that is proven
// leaves it out: a pull request whose files all lie elsewhere. A push, a commit that is
// not a two-parent merge, an empty list or a git error starts it.
//
// WHY --read. A scan that read nothing also ends green. CodeQL lists each file that it
// read in its result. This compares that list with the files that git tracks, names the
// ones that are missing, and fails when too many are. It never prints a finding: the log
// of a public repository is public.

import { appendFileSync, readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { isMainModule } from "./lib/is-main.mjs";

const ANDROID = [
  "native/android/",
  "native/shared/",
  ".github/codeql/",
  ".github/workflows/codeql.yml",
  "scripts/codeql-lanes.mjs",
];

/** The files a pull request changes, or null when that cannot be proven. */
export function changedFiles(git) {
  try {
    // actions/checkout gives a pull request its merge commit: parent 1 is the base.
    const parents = git(["rev-list", "--parents", "-n", "1", "HEAD"]).trim().split(/\s+/);
    if (parents.length !== 3) return null;
    // --no-renames: a file moved out of a folder counts for the folder it left, too.
    return git(["diff", "--name-only", "--no-renames", "-z", parents[1], "HEAD"]).split("\0").filter(Boolean);
  } catch {
    return null;
  }
}

export function kotlinInScope(files) {
  if (!Array.isArray(files) || files.length === 0) return true;
  return files.some((f) => ANDROID.some((root) => f.startsWith(root)));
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

function selfTest() {
  const note = (id, uri) => ({
    descriptor: { id },
    locations: [{ physicalLocation: { artifactLocation: { uri } } }],
  });
  const result = (...notes) => ({ runs: [{ invocations: [{ toolExecutionNotifications: notes }] }] });
  const ten = Array.from({ length: 10 }, (_, i) => `a/${i}.py`);
  const merge = (list) => (args) => (args[0] === "rev-list" ? "c a b\n" : list.join("\0") + "\0");
  const cases = [
    ["a merge commit is read", changedFiles(merge(["docs/a.md"]))?.join() === "docs/a.md"],
    ["a plain commit is not proven", changedFiles((a) => (a[0] === "rev-list" ? "c a\n" : "docs/a.md\0")) === null],
    ["no answer from git is not proven", changedFiles(() => { throw new Error("no git"); }) === null],
    ["no list starts Kotlin", kotlinInScope(null) === true],
    ["an empty list starts Kotlin", kotlinInScope([]) === true],
    ["an Android file starts Kotlin", kotlinInScope(["docs/a.md", "native/android/core/x.kt"]) === true],
    ["a shared file starts Kotlin", kotlinInScope(["native/shared/v.json"]) === true],
    ["this workflow starts Kotlin", kotlinInScope([".github/workflows/codeql.yml"]) === true],
    ["other files leave Kotlin out", kotlinInScope(["docs/a.md", "native/ios/a.swift"]) === false],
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

function main(argv) {
  const git = (args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (argv[0] === "--self-test") return selfTest() ? 0 : 1;
  if (argv[0] === "--scope" && argv.length === 1) {
    const files = process.env.GITHUB_EVENT_NAME === "pull_request" ? changedFiles(git) : null;
    const line = `kotlin=${kotlinInScope(files)}`;
    console.log(line);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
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
  console.error("usage: codeql-lanes.mjs --scope | --read <language> <folder> | --self-test");
  return 64;
}

if (isMainModule(process.argv[1], import.meta.url)) process.exit(main(process.argv.slice(2)));
