#!/usr/bin/env node
// cloud-handoff-emit.mjs — the PRODUCER half of the cloud handoff (#2735).
//
//   node scripts/cloud-handoff-emit.mjs --binding <binding.json> --reason <reason> --emit-handoff <dir>
//
// <binding.json> is the five-field binding route-runner computes (repository, taskId, taskSha256,
// startingCommit, routeSha256). The handoff is built, then checked by the SAME validator the consumer runs
// (with the issue revision taken from the binding itself, since this side has no issue text; the consumer re-checks
// it against the live issue). A record that does not validate is NOT written. Nothing is pushed or posted: the
// file is written under <dir> and the delivery commands are PRINTED for a person or the lane to run.
//
// Why this is its own script and not a flag inside scripts/mac/local-brain/route-runner.mjs: that tree is pinned
// by the Mac brain and is off limits to the cloud lane (the brief for #2735). The Mac side calls buildHandoff (or
// this CLI) at the point where its route resolves to the cloud-build lane; route-runner's default output is
// untouched by this change.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { buildHandoff, validateHandoff, REASONS, escapeControls } from "./lib/cloud-handoff.mjs";
import { isMainModule } from "./lib/is-main.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Pure plan: { ok, record, file, commands } or { ok:false, token }. `mainlineHas` and `repository` are injected. */
export function planEmit({ binding, reason, dir, repository, mainlineHas }) {
  const record = buildHandoff({ ...(binding && typeof binding === "object" ? binding : {}), reason });
  const m = typeof record.binding.taskId === "string" ? /^issue:([1-9][0-9]*)$/.exec(record.binding.taskId) : null;
  if (!m) return { ok: false, token: "bad-task-id" };
  const v = validateHandoff(record, { repository, issue: { number: Number(m[1]), taskSha256: record.binding.taskSha256 }, mainlineHas });
  if (!v.ok) return { ok: false, token: v.token };
  const file = join(dir, `issue-${m[1]}.json`);
  return {
    ok: true, record, file,
    commands: [
      `git add ${file} && git commit -m "cloud handoff issue:${m[1]}" && git push   # a normal PR; the consumer reads committed files only`,
      `pnpm run lane:deliver send "cloud handoff issue:${m[1]}" "handoff ${record.handoffId} for issue:${m[1]} is committed under artifacts/cloud-handoffs/"   # pointer only; the file is the handoff`,
    ],
  };
}

function main(argv) {
  const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const bad = (msg) => { console.error(`cloud-handoff-emit: ${escapeControls(msg)}`); return 2; };
  const bindingPath = arg("--binding"), reason = arg("--reason"), dir = arg("--emit-handoff");
  if (!bindingPath || !reason || !dir || [bindingPath, reason, dir].some((v) => v.startsWith("--"))) return bad(`needs --binding <file> --reason <${REASONS.join("|")}> --emit-handoff <dir>`);
  let binding;
  try { binding = JSON.parse(readFileSync(bindingPath, "utf8")); } catch { return bad("could not read the binding as JSON"); }
  const repository = binding?.repository;
  const mainlineHas = (sha) => {
    const r = spawnSync("git", ["merge-base", "--is-ancestor", sha, "refs/remotes/origin/SignalGrid_Alpha"], { cwd: ROOT, encoding: "utf8" });
    if (r.status === 0) return true;
    if (r.status === 1) return false;
    throw new Error("unreadable");
  };
  const plan = planEmit({ binding, reason, dir, repository, mainlineHas });
  if (!plan.ok) { console.error(`cloud-handoff-emit: refused (${plan.token}); nothing written`); return 3; }
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(plan.file, `${JSON.stringify(plan.record, null, 2)}\n`, { flag: "wx" });
  console.log(`wrote ${plan.file} (handoff ${plan.record.handoffId}); nothing was pushed or posted. To deliver:`);
  for (const c of plan.commands) console.log(`  ${c}`);
  return 0;
}

if (isMainModule(process.argv[1], import.meta.url)) process.exit(main(process.argv.slice(2)));
