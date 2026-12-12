#!/usr/bin/env node
// cloud-handoff-emit.mjs — the PRODUCER half of the cloud handoff (#2735), run by the Mac brain.
//
//   node scripts/cloud-handoff-emit.mjs --tasks <queue.json> --route-hand <route-runner-result.json>
//        --repo <owner/name> --head <sha> --attempt <attempt-record.json> --issue <issue.json>
//        --reason <not-local-publishable|source-over-limit|third-attempt|no-capacity> --emit-handoff <path>
//
// The inputs are route-runner's own: the same --tasks file, --repo and --head route-runner was given, and the JSON
// route-runner printed when it handed the task to the cloud lane (its `task` id and `route`). The routing table is
// loaded exactly as route-runner's CLI loads it (loadRoutingTable()). The binding is then computed by bindingFor,
// which is route-runner's own expression (scripts/lib/cloud-handoff.mjs), and the attempt facts are READ from the
// attempt record (missing or unreadable refuses; nothing is assumed "released"). The record is written only if
// the consumer's own validator accepts it.
//
// Without --emit-handoff nothing is written (exit 2). With it, exactly one file is created at that path (never
// overwritten, parent directory never created) holding the message BODY; nothing is committed, pushed or posted.
// The printed command delivers it as a mac -> cloud lane message, which is the only carrier the consumer reads.
//
// GITLAB PORT (#293). Ported unchanged from GitHub PR #2745: this script calls no forge API. The command it prints is
// lane-deliver's, and on GitLab mainline scripts/lane-deliver.mjs currently holds every delivery (exit 7, "GitLab lane
// delivery and receipt readback are not registered"), so the printed command does not deliver until that is built.
import { closeSync, openSync, readFileSync, writeSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { handoffFromRoute, REASONS } from "./lib/cloud-handoff.mjs";
import { loadRoutingTable } from "./lib/task-route.mjs";
import { isMainModule } from "./lib/is-main.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MAINLINE = "refs/remotes/origin/SignalGrid_Alpha";

/** POSIX single-quote: the printed command is exactly what a shell will run, whatever the path holds. */
export const shellQuote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

/**
 * The delivery command for an emitted handoff. $(cat …) strips the file's one trailing newline, so the message body
 * is exactly the record. The Mac's lane:deliver requires --receipt: $RECEIPT must name an unused file in a private
 * directory (docs/LANE_COORDINATION.md).
 */
export function deliveryCommand(subject, path) {
  return `pnpm run lane:deliver send ${shellQuote(subject)} "$(cat ${shellQuote(path)})" --receipt "$RECEIPT"`;
}

/**
 * Pure plan from already-read inputs. `routeHand` is route-runner's printed result for the hand-off.
 * -> { ok: true, record, subject, messageId, body } | { ok: false, token }
 */
export function planEmit({ tasks, routeHand, repository, head, attempt, issue, reason, table, mainlineHas }) {
  if (!routeHand || typeof routeHand !== "object" || routeHand.status !== "hand" || typeof routeHand.task !== "string") return { ok: false, token: "route-hand-unreadable" };
  // Only route-runner's CLOUD hand-off is a cloud hand-off: a pending or refused route, a capability gap, or a hand
  // for the Mac lane (fit refusal, missing pass) is not one, whatever reason the caller names.
  if (routeHand.pending === true) return { ok: false, token: "route-pending" };
  if (routeHand.route?.refused === true || routeHand.route?.gap === true) return { ok: false, token: "route-refused" };
  if (routeHand.whoCanUnblock !== "cloud lane") return { ok: false, token: "hand-not-for-cloud" };
  if (!Array.isArray(tasks)) return { ok: false, token: "tasks-unreadable" };
  const rows = tasks.filter((t) => t && typeof t === "object" && t.id === routeHand.task);
  if (rows.length !== 1) return { ok: false, token: "task-not-in-queue" };
  return handoffFromRoute({ task: rows[0], table, route: routeHand.route, repository, head, reason, attempt, issue, mainlineHas });
}

function readJson(path) {
  try { return { ok: true, value: JSON.parse(readFileSync(path, "utf8")) }; } catch { return { ok: false }; }
}

export function main(argv, { table = undefined, cwd = ROOT, out = console.log, err = console.error } = {}) {
  const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const flags = ["--tasks", "--route-hand", "--repo", "--head", "--attempt", "--issue", "--reason", "--emit-handoff"];
  const missing = flags.filter((f) => { const v = arg(f); return typeof v !== "string" || !v || v.startsWith("--"); });
  if (missing.length) { err(`cloud-handoff-emit: missing ${missing.join(", ")} (reason is one of ${REASONS.join(", ")}); nothing written`); return 2; }
  const inputs = {};
  for (const [key, flag] of [["tasks", "--tasks"], ["routeHand", "--route-hand"], ["issue", "--issue"]]) {
    const r = readJson(arg(flag));
    if (!r.ok) { err(`cloud-handoff-emit: refused (${key}-unreadable); nothing written`); return 3; }
    inputs[key] = r.value;
  }
  const att = readJson(arg("--attempt"));
  if (!att.ok) { err("cloud-handoff-emit: refused (attempt-record-unreadable); nothing written"); return 3; }
  let routing = table;
  if (routing === undefined) { try { routing = loadRoutingTable(); } catch { err("cloud-handoff-emit: refused (routing-table-unreadable); nothing written"); return 3; } }
  const mainlineHas = (sha) => {
    const r = spawnSync("git", ["merge-base", "--is-ancestor", sha, MAINLINE], { cwd, encoding: "utf8" });
    if (r.status === 0) return true;
    if (r.status === 1) return false;
    throw new Error("unreadable");
  };
  const plan = planEmit({ ...inputs, attempt: att.value, repository: arg("--repo"), head: arg("--head"), reason: arg("--reason"), table: routing, mainlineHas });
  if (!plan.ok) { err(`cloud-handoff-emit: refused (${plan.token}); nothing written`); return 3; }
  const path = arg("--emit-handoff");
  let fd;
  try { fd = openSync(path, "wx", 0o644); } catch (e) {
    err(`cloud-handoff-emit: refused (${e?.code === "EEXIST" ? "output-exists" : "output-unwritable"}); nothing written`);
    return 3;
  }
  try { writeSync(fd, `${plan.body}\n`); } finally { closeSync(fd); }
  out(`wrote the handoff body for ${plan.messageId} (handoff ${plan.record.handoffId}) to ${shellQuote(path)}; nothing was committed, pushed or posted.`);
  out("Deliver it from the Mac as a lane message (the only carrier the cloud consumer reads); set RECEIPT to an unused file in a private directory first:");
  out(`  ${deliveryCommand(plan.subject, path)}`);
  return 0;
}

if (isMainModule(process.argv[1], import.meta.url)) process.exit(main(process.argv.slice(2)));
