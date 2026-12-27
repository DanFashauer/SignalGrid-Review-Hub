#!/usr/bin/env node
// Binds a claude/ merge request's "Cloud gate evidence" line to the head this pipeline runs on.
//
// Why: the cloud lane runs full preflight + verify:breadth before it opens an MR and writes the head it gated into
// the description. .gitlab-ci.yml then skips the long Mac jobs for that MR. Without this check the skip keyed on the
// line's PRESENCE only, so a later push kept the skip with evidence for older code. This job is the one cheap job a
// cloud-evidence MR pipeline runs on the single Mac runner; it fails unless the evidence names exactly this head.
//
//   node scripts/check-cloud-evidence-head.mjs     # reads CI evidence/SHAs and verifies this checkout's HEAD
//   node scripts/check-cloud-evidence-head.mjs --self-test   # planted controls: a stale, missing or doubled line must fail
import { isMainModule } from "./lib/is-main.mjs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { scrubProcessGitEnv } from "./lib/scratch-git.mjs";

const LINE = /Cloud gate evidence: head ([0-9a-f]{40}) \| preflight exit 0 \| verify:breadth exit 0/g;
const SHA = /^[0-9a-f]{40}$/;

/** Pure. Does this description name exactly `head`? Text only: it says nothing about any checkout. */
export function evidenceTextVerdict({ description = "", head = "" }) {
  if (!SHA.test(head)) return { ok: false, reason: `no 40-hex head for this pipeline (got ${JSON.stringify(head)})` };
  const firstLine = String(description).split(/\r?\n/, 1)[0];
  const [first] = [...firstLine.matchAll(LINE)];
  if (!first || first[0] !== firstLine) {
    return { ok: false, reason: "green Cloud gate evidence must be the exact first line of the MR description — re-gate and update the line" };
  }
  const named = [...new Set([...String(description).matchAll(LINE)].map((m) => m[1]))];
  if (named.length === 0) return { ok: false, reason: "no green Cloud gate evidence line in the MR description" };
  if (named.length > 1) return { ok: false, reason: `evidence lines name ${named.length} different heads` };
  if (named[0] !== head) return { ok: false, reason: `stale evidence: gated ${named[0]}, pipeline runs ${head} — re-gate and update the line` };
  return { ok: true, reason: `evidence names this head ${head}` };
}

/** Pure. sourceSha is set only in merged-results pipelines; otherwise the commit sha IS the source head. */
export function evidenceVerdict({ description = "", commitSha = "", sourceSha = "", checkoutSha = "" }) {
  if (!SHA.test(commitSha)) return { ok: false, reason: `no 40-hex pipeline commit (got ${JSON.stringify(commitSha)})` };
  if (!SHA.test(checkoutSha) || checkoutSha !== commitSha) {
    return { ok: false, reason: `checkout HEAD ${JSON.stringify(checkoutSha)} does not match pipeline commit ${commitSha}` };
  }
  return evidenceTextVerdict({ description, head: sourceSha || commitSha });
}

/** Planted controls: each must produce the stated verdict, or the gate cannot be trusted to fail. */
export function selfTest() {
  const a = "a".repeat(40), b = "b".repeat(40);
  const line = (h) => `Cloud gate evidence: head ${h} | preflight exit 0 | verify:breadth exit 0`;
  const controls = [
    ["matching head passes", { description: line(a), commitSha: a }, true],
    ["merged-results source sha is the head", { description: line(a), commitSha: b, sourceSha: a }, true],
    ["planted stale evidence fails", { description: line(a), commitSha: b }, false],
    ["planted missing line fails", { description: "no evidence", commitSha: a }, false],
    ["planted two heads fail", { description: line(a) + "\n" + line(b), commitSha: a }, false],
    ["planted non-zero exit fails", { description: line(a).replace("preflight exit 0", "preflight exit 1"), commitSha: a }, false],
    ["planted bad pipeline sha fails", { description: line(a), commitSha: "abc" }, false],
    ["planted later-line evidence fails", { description: "Summary\n" + line(a), commitSha: a }, false],
    ["planted prefixed evidence fails", { description: "prefix " + line(a), commitSha: a }, false],
    ["planted substituted checkout fails", { description: line(a), commitSha: a, checkoutSha: b }, false],
    ["planted missing checkout fails", { description: line(a), commitSha: a, checkoutSha: "" }, false],
    ["planted source sha with bad pipeline commit fails", { description: line(a), commitSha: "abc", sourceSha: a }, false],
    ["canonical first line with body passes", { description: line(a) + "\r\n\r\nSummary", commitSha: a }, true],
  ];
  let bad = 0;
  for (const [name, input, want] of controls) {
    const got = evidenceVerdict({ checkoutSha: input.commitSha, ...input }).ok;
    if (got !== want) bad++;
    console.log(`  ${got === want ? "ok" : "FAIL"} — self-test: ${name}`);
  }
  console.log(bad ? `self-test FAILED (${controls.length - bad}/${controls.length})` : `self-test ok (${controls.length}/${controls.length})`);
  return bad === 0;
}

if (isMainModule(process.argv[1], import.meta.url)) {
  if (process.argv.includes("--self-test")) process.exit(selfTest() ? 0 : 1);
  const e = process.env;
  if (e.CI_MERGE_REQUEST_DESCRIPTION_IS_TRUNCATED === "true") console.log("note: description truncated by GitLab; the evidence line is its first line");
  let checkoutSha;
  try {
    const gitEnv = { ...e };
    scrubProcessGitEnv(gitEnv);
    checkoutSha = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: fileURLToPath(new URL("../", import.meta.url)), env: gitEnv,
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10000,
    }).trim();
  } catch {
    console.log("FAIL — cannot read pipeline checkout HEAD");
    process.exit(1);
  }
  const v = evidenceVerdict({ description: e.CI_MERGE_REQUEST_DESCRIPTION, commitSha: e.CI_COMMIT_SHA, sourceSha: e.CI_MERGE_REQUEST_SOURCE_BRANCH_SHA, checkoutSha });
  console.log(`${v.ok ? "ok" : "FAIL"} — ${v.reason}`);
  process.exit(v.ok ? 0 : 1);
}
