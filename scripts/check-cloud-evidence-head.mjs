#!/usr/bin/env node
// Binds a claude/ merge request's "Cloud gate evidence" line to the head this pipeline runs on.
//
// Why: the cloud lane runs full preflight + verify:breadth before it opens an MR and writes the head it gated into
// the description. .gitlab-ci.yml then skips the long Mac jobs for that MR. Without this check the skip keyed on the
// line's PRESENCE only, so a later push kept the skip with evidence for older code. This job is the one cheap job a
// cloud-evidence MR pipeline runs on the single Mac runner; it fails unless the evidence names exactly this head.
//
//   node scripts/check-cloud-evidence-head.mjs     # reads CI_MERGE_REQUEST_DESCRIPTION, CI_MERGE_REQUEST_SOURCE_BRANCH_SHA, CI_COMMIT_SHA
import { isMainModule } from "./lib/is-main.mjs";

const LINE = /Cloud gate evidence: head ([0-9a-f]{40}) \| preflight exit 0 \| verify:breadth exit 0/g;
const SHA = /^[0-9a-f]{40}$/;

/** Pure. sourceSha is set only in merged-results pipelines; otherwise the commit sha IS the source head. */
export function evidenceVerdict({ description = "", commitSha = "", sourceSha = "" }) {
  const head = sourceSha || commitSha;
  if (!SHA.test(head)) return { ok: false, reason: `no 40-hex head for this pipeline (got ${JSON.stringify(head)})` };
  const named = [...new Set([...String(description).matchAll(LINE)].map((m) => m[1]))];
  if (named.length === 0) return { ok: false, reason: "no green Cloud gate evidence line in the MR description" };
  if (named.length > 1) return { ok: false, reason: `evidence lines name ${named.length} different heads` };
  if (named[0] !== head) return { ok: false, reason: `stale evidence: gated ${named[0]}, pipeline runs ${head} — re-gate and update the line` };
  return { ok: true, reason: `evidence names this head ${head}` };
}

if (isMainModule(process.argv[1], import.meta.url)) {
  const e = process.env;
  if (e.CI_MERGE_REQUEST_DESCRIPTION_IS_TRUNCATED === "true") console.log("note: description truncated by GitLab; the evidence line is its first line");
  const v = evidenceVerdict({ description: e.CI_MERGE_REQUEST_DESCRIPTION, commitSha: e.CI_COMMIT_SHA, sourceSha: e.CI_MERGE_REQUEST_SOURCE_BRANCH_SHA });
  console.log(`${v.ok ? "ok" : "FAIL"} — ${v.reason}`);
  process.exit(v.ok ? 0 : 1);
}
