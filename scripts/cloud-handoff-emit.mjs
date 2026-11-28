// cloud-handoff-emit.mjs — the PRODUCER helper for the cloud handoff (#2735).
//
//   node scripts/cloud-handoff-emit.mjs --binding <binding.json> --attempt <attempt.json> --reason <reason> --emit-handoff <dir>
//
// <binding.json> is the five-field binding (repository, taskId, taskSha256, startingCommit, routeSha256);
// <attempt.json> is the ORIGINAL ATTEMPT RECORD ({ disposition, privacyReject, retryForbidden, readbackOnly }),
// read, never assumed. The record is built and checked by the SAME validator the consumer runs (the issue revision
// is taken from the binding itself here; the consumer re-checks it against the live issue). A record that does not
// validate is NOT written. Nothing is pushed or posted: the file is written under <dir> and the delivery command is
// PRINTED. Delivery is a lane message (`lane:deliver send`) whose body is exactly the compact record; the consumer
// reads only mainline lane mail added by a Mac-lane delivery commit.
//
// NOT YET WIRED: scripts/mac/local-brain/route-runner.mjs does not call this (that tree is Mac-pinned and was off
// limits for this change), and its binding.taskSha256 is digest(task) while the consumer checks issueTaskSha256
// (sha256 of number, title, body). Closing that gap is the remaining work recorded in PR #2745.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { buildHandoff, validateHandoff, handoffText, handoffSubject, REASONS, escapeControls } from "./lib/cloud-handoff.mjs";
import { isMainModule } from "./lib/is-main.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const BINDING_KEYS = ["repository", "taskId", "taskSha256", "startingCommit", "routeSha256"];
const shq = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;

/** Pure plan: { ok, record, file, commands } or { ok:false, token }. `mainlineHas` and `repository` are injected. */
export function planEmit({ binding, attempt, reason, dir, repository, mainlineHas }) {
  if (!binding || typeof binding !== "object" || Array.isArray(binding)) return { ok: false, token: "bad-binding" };
  const keys = Object.keys(binding);
  if (keys.length !== BINDING_KEYS.length || !BINDING_KEYS.every((k) => keys.includes(k))) return { ok: false, token: "bad-binding-keys" };
  const record = buildHandoff({ ...binding, reason, attempt });
  const m = typeof record.binding.taskId === "string" ? /^issue:([1-9][0-9]*)$/.exec(record.binding.taskId) : null;
  if (!m) return { ok: false, token: "bad-task-id" };
  const v = validateHandoff(record, { repository, issue: { number: Number(m[1]), taskSha256: record.binding.taskSha256 }, mainlineHas });
  if (!v.ok) return { ok: false, token: v.token };
  const file = join(dir, `issue-${m[1]}.json`);
  return {
    ok: true, record, file,
    commands: [`pnpm run lane:deliver send ${shq(handoffSubject(record))} "$(cat ${shq(file)})"   # the body is exactly the record; one send per revision`],
  };
}

function main(argv) {
  const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const bad = (msg) => { console.error(`cloud-handoff-emit: ${escapeControls(msg)}`); return 2; };
  const bindingPath = arg("--binding"), attemptPath = arg("--attempt"), reason = arg("--reason"), dir = arg("--emit-handoff");
  if (!bindingPath || !attemptPath || !reason || !dir || [bindingPath, attemptPath, reason, dir].some((v) => v.startsWith("--"))) return bad(`needs --binding <file> --attempt <file> --reason <${REASONS.join("|")}> --emit-handoff <dir>`);
  let binding, attempt;
  try { binding = JSON.parse(readFileSync(bindingPath, "utf8")); attempt = JSON.parse(readFileSync(attemptPath, "utf8")); } catch { return bad("could not read the binding or attempt as JSON"); }
  const repository = binding?.repository;
  const mainlineHas = (sha) => {
    const r = spawnSync("git", ["merge-base", "--is-ancestor", sha, "refs/remotes/origin/SignalGrid_Alpha"], { cwd: ROOT, encoding: "utf8" });
    if (r.status === 0) return true;
    if (r.status === 1) return false;
    throw new Error("unreadable");
  };
  const plan = planEmit({ binding, attempt, reason, dir, repository, mainlineHas });
  if (!plan.ok) { console.error(`cloud-handoff-emit: refused (${plan.token}); nothing written`); return 3; }
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  try { writeFileSync(plan.file, handoffText(plan.record), { flag: "wx" }); } catch (e) { return bad(e?.code === "EEXIST" ? `${plan.file} already exists; never overwritten` : "could not write the handoff file"); }
  console.log(`wrote ${plan.file} (handoff ${plan.record.handoffId}); nothing was pushed or posted. To deliver:`);
  for (const c of plan.commands) console.log(`  ${c}`);
  return 0;
}

if (isMainModule(process.argv[1], import.meta.url)) process.exit(main(process.argv.slice(2)));
