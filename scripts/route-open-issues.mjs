#!/usr/bin/env node
// route-open-issues.mjs — every open brain issue, routed by its declared paths (#81).
//
//   node scripts/route-open-issues.mjs              report (reads GitLab; read-only)
//   node scripts/route-open-issues.mjs --self-test  prove the path parser and the routing can fail
//
// Each open issue labelled brain:backlog, brain:ready or brain:next is routed by the `## Declared paths`
// section of its body through docs/agent/task-routing.json's pathKinds (scripts/lib/task-route.mjs
// kindForPaths), then resolveRoute gives its role, skills and validators. An issue whose paths match no
// rule, or that declares none, is REPORTED as unrouted, never given a default route. It is a report, not a
// preflight gate: it needs the network, so the review tick runs it, not CI. Exit 1 only on a read failure.
import { fetchTransport, GITLAB, readGitLabToken } from "./lib/forge.mjs";
import { isMainModule } from "./lib/is-main.mjs";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { loadRoutingTable, selectExecutor } from "./lib/task-route.mjs";

const LABELS = ["brain:backlog", "brain:ready", "brain:next"];

/** Pure: the repository paths in an issue body's `## Declared paths` section (backticked, first token). */
export function declaredPaths(body) {
  const m = /^##\s+Declared paths\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(body ?? "");
  if (!m) return [];
  const out = [];
  for (const line of m[1].split("\n")) {
    if (!/^\s*[-*]\s/.test(line)) continue;
    for (const [, raw] of line.matchAll(/`([^`\s]+)`/g)) {
      const path = raw.replace(/^\.\//, "");
      if (/^[A-Za-z0-9_.][\w./*-]*$/.test(path) && !path.includes("..")) { out.push(path); break; }
    }
  }
  return out;
}

/** Pure: one report row for an issue: the label, lane, model, skills, agents and reasons selectExecutor gives. */
export function routeIssue(table, issue, laneStatus = {}, today = null) {
  const paths = declaredPaths(issue.description);
  const r = selectExecutor(table, { paths, laneStatus, today });
  return { iid: issue.iid, title: issue.title, paths, routed: !r.gap && !r.pending, ...r };
}

// Lane availability the sessions keep current (#184): { "<lane>": { "available": false, "until": "...", "reason": "..." } }.
// Absent or unreadable means no lane is known to be out.
function readLaneStatus() {
  const file = process.env.SIGNALGRID_LANE_STATUS ?? join(homedir(), "SignalGrid-Local-AI", "brain-state", "lane-status.json");
  try { return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}; } catch { return {}; }
}

function selfTest() {
  const table = loadRoutingTable();
  const body = (lines) => `## Requested change\n\nx\n\n## Declared paths\n\n${lines}\n\n## Acceptance criteria\n\n- \`scripts/not-this.mjs\`\n`;
  const cases = [
    ["paths are read from the Declared paths section only", JSON.stringify(declaredPaths(body("- `scripts/a.mjs` (new)\n- `docs/b.md`"))) === '["scripts/a.mjs","docs/b.md"]'],
    ["no Declared paths section declares nothing", declaredPaths("## Requested change\n\n- `scripts/a.mjs`\n").length === 0],
    ["a parent-directory path is not a path", declaredPaths(body("- `../escape.mjs`")).length === 0],
    ["an issue with routable paths gets a lane, label, model, role and skills", (() => { const r = routeIssue(table, { iid: 1, title: "t", description: body("- `scripts/a.mjs`") }); return r.routed && r.kind === "gate-or-proof" && r.lane === "cloud-build" && r.label === "brain:offload" && r.model && r.role && r.skills.length > 0; })()],
    ["an unmatched path leaves the issue unrouted (hands), never defaulted", (() => { const r = routeIssue(table, { iid: 2, title: "t", description: body("- `native/android/x.kt`") }); return !r.routed && r.label === "hands" && r.unmatched[0] === "native/android/x.kt"; })()],
    ["an issue with no declared paths is needs-breakdown", (() => { const r = routeIssue(table, { iid: 3, title: "t", description: "no sections" }); return !r.routed && r.label === "needs-breakdown"; })()],
  ];
  for (const [name, ok] of cases) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  const passed = cases.filter(([, ok]) => ok).length;
  console.log(`route-open-issues self-test: ${passed}/${cases.length}`);
  return passed === cases.length;
}

async function main() {
  const table = loadRoutingTable();
  const token = readGitLabToken();
  const seen = new Map();
  for (const label of LABELS) {
    const url = `${GITLAB.api}/issues?state=opened&per_page=100&labels=${encodeURIComponent(label)}`;
    const res = await fetchTransport({ method: "GET", url, headers: { "PRIVATE-TOKEN": token } });
    if (res.status !== 200) { console.error(`route-open-issues: GitLab answered ${res.status} for ${label}`); process.exit(1); }
    for (const issue of JSON.parse(res.text)) seen.set(issue.iid, issue);
  }
  const laneStatus = readLaneStatus();
  const rows = [...seen.values()].sort((a, b) => a.iid - b.iid).map((i) => routeIssue(table, i, laneStatus, new Date().toISOString().slice(0, 10)));
  for (const r of rows) {
    const what = r.lane ? `${r.lane}; ${r.model ?? "-"}${r.effort ? ` @ ${r.effort}` : ""}; skills ${r.skills?.join(", ") || "none"}; agents ${r.agents?.join(", ") || "none"}` : (r.pending ? "pending" : r.route ?? "");
    console.log(`  #${r.iid} [${r.label ?? "-"}] ${r.kind ?? ""} ${what} — ${r.reasons.at(-1)}`);
  }
  const unrouted = rows.filter((r) => !r.routed).length;
  console.log(`route-open-issues: ${rows.length} open brain issue(s), ${rows.length - unrouted} routed, ${unrouted} unrouted (reported, not defaulted)`);
}

if (isMainModule(process.argv[1], import.meta.url)) {
  if (process.argv.includes("--self-test")) process.exit(selfTest() ? 0 : 1);
  await main();
}
