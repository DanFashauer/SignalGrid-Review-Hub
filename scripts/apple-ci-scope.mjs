#!/usr/bin/env node
// Says which Apple CI jobs a pull request can affect, so that a change to one app does
// not wait for a Mac that would only build the other one.
//
// WHY. Every change under native/ios asked for all Apple jobs. The EnterpriseShell
// project (native/ios/project.yml) and the SignalGridMobile project
// (native/ios/SignalGridMobile/project.yml) compile no common file. A one-line change to
// a Wardlink view still waited for the EnterpriseShell iPhone and iPad runs, and when
// GitHub had no free Mac it could not land.
//
// THE RULE. Only an answer that is proven narrows the work. A job is left out when every
// changed file that the workflow listens to lies inside the OTHER app's own folder.
// Anything else runs everything: a shared file, an unknown path, an empty list, a push to
// mainline, a commit that is not a two-parent merge, or a git error.
//
// Run: node scripts/apple-ci-scope.mjs [--self-test]

import { appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const MOBILE = ["native/ios/SignalGridMobile/"];
const SHELL = ["native/ios/EnterpriseShell/", "native/ios/EnterpriseShellTests/"];
// The workflow's own path filter. Other files cannot start it, so they say nothing here.
const LISTENS = ["native/ios/", "native/shared/"];
const LISTENS_EXACT = [
  ".github/workflows/ios-ci.yml",
  "scripts/check-ios-port-sources.mjs",
  "scripts/apple-ci-scope.mjs",
];

const inside = (file, roots) => roots.some((root) => file.startsWith(root));
const EVERYTHING = { shell: true, mobile: true };

export function scopeOf(files) {
  if (!Array.isArray(files)) return EVERYTHING;
  const heard = files.filter((f) => inside(f, LISTENS) || LISTENS_EXACT.includes(f));
  if (heard.length === 0) return EVERYTHING;
  return {
    shell: !heard.every((f) => inside(f, MOBILE)),
    mobile: !heard.every((f) => inside(f, SHELL)),
  };
}

/** The files the pull request changes, or null when that cannot be proven. */
export function changedFiles(git) {
  try {
    // actions/checkout gives a pull request its merge commit: parent 1 is the base.
    const parents = git(["rev-list", "--parents", "-n", "1", "HEAD"]).trim().split(/\s+/);
    if (parents.length !== 3) return null;
    // --no-renames: a file moved out of a folder counts for the folder it left, too.
    return git(["diff", "--name-only", "--no-renames", "-z", parents[1], "HEAD"])
      .split("\0")
      .filter(Boolean);
  } catch {
    return null;
  }
}

function selfTest() {
  const wardlink = "native/ios/SignalGridMobile/WardlinkDemo/WardlinkView.swift";
  const engine = "native/ios/EnterpriseShell/Services/DecisionEngine.swift";
  const shellTest = "native/ios/EnterpriseShellTests/DecisionEngineTests.swift";
  const merge = (list) => (args) => (args[0] === "rev-list" ? "c a b\n" : list.join("\0") + "\0");
  const cases = [
    ["a Wardlink view needs no EnterpriseShell run", scopeOf([wardlink]), false, true],
    ["an EnterpriseShell file needs no SignalGridMobile run", scopeOf([engine, shellTest]), true, false],
    ["both apps", scopeOf([wardlink, engine]), true, true],
    ["a document beside a Wardlink view changes nothing", scopeOf([wardlink, "docs/PURPOSE.md"]), false, true],
    ["the shared vectors run everything", scopeOf([wardlink, "native/shared/posture-allow-vectors.json"]), true, true],
    ["the shared simulator picker runs everything", scopeOf([wardlink, "native/ios/scripts/pick-simulator.py"]), true, true],
    ["the EnterpriseShell project file runs everything", scopeOf([wardlink, "native/ios/project.yml"]), true, true],
    ["the workflow itself runs everything", scopeOf([wardlink, ".github/workflows/ios-ci.yml"]), true, true],
    ["this script itself runs everything", scopeOf([wardlink, "scripts/apple-ci-scope.mjs"]), true, true],
    ["a folder that only starts with the same letters", scopeOf(["native/ios/SignalGridMobileNew/A.swift"]), true, true],
    ["no file", scopeOf([]), true, true],
    ["only files the workflow does not listen to", scopeOf(["docs/PURPOSE.md"]), true, true],
    ["unknown", scopeOf(null), true, true],
    ["read from a merge commit", scopeOf(changedFiles(merge([wardlink]))), false, true],
    ["not a merge commit", scopeOf(changedFiles((a) => (a[0] === "rev-list" ? "c a\n" : wardlink + "\0"))), true, true],
    ["git does not answer", scopeOf(changedFiles(() => { throw new Error("no git"); })), true, true],
  ];
  const wrong = cases.filter(([, got, shell, mobile]) => got.shell !== shell || got.mobile !== mobile);
  for (const [name, got] of wrong) console.error(`x ${name}: got ${JSON.stringify(got)}`);
  if (wrong.length > 0) process.exit(1);
  console.log(`apple-ci-scope self-test: ${cases.length} of ${cases.length} cases right.`);
}

if (process.argv.includes("--self-test")) {
  selfTest();
} else {
  const git = (args) => execFileSync("git", args, { encoding: "utf8" });
  const files = process.env.GITHUB_EVENT_NAME === "pull_request" ? changedFiles(git) : null;
  const scope = scopeOf(files);
  console.log(files === null ? "Changed files: not read, so everything runs." : `Changed files: ${files.length}`);
  console.log(`EnterpriseShell runs: ${scope.shell}. SignalGridMobile runs: ${scope.mobile}.`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `shell=${scope.shell}\nmobile=${scope.mobile}\n`);
  }
}
