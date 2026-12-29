#!/usr/bin/env node
// route-open-issues.mjs — every open brain issue, routed by its declared paths (#81).
//
//   node scripts/route-open-issues.mjs              report (reads GitLab; read-only)
//   node scripts/route-open-issues.mjs --self-test  prove the path parser and the routing can fail
//
// Each open issue labelled brain:backlog, brain:ready or brain:next is routed by the "Declared paths" label
// (a heading or bold label, #457) in its body through docs/agent/task-routing.json's pathKinds (scripts/lib/task-route.mjs
// kindForPaths), then resolveRoute gives its role, skills and validators. An issue whose paths match no
// rule, or that declares none, is REPORTED as unrouted, never given a default route. It is a report, not a
// preflight gate: it needs the network. Exit 1 on a read failure, or when an issue matches no route (`gap`);
// a pending issue has a known destination and does not fail the report. Neither does an owner-gated one,
// unless it also declares a path that is not owner-gated and matches no route.
import { classifyDiff } from "./check-owner-gated-surfaces.mjs";
import { fetchTransport, GITLAB, readGitLabToken } from "./lib/forge.mjs";
import { isMainModule } from "./lib/is-main.mjs";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { loadRoutingTable, selectExecutor } from "./lib/task-route.mjs";

const LABELS = ["brain:backlog", "brain:ready", "brain:next"];

// A "Declared paths" label line (#457): a Markdown heading (`#`–`######`) or a bold label, with an optional
// parenthetical such as `(2)`, `(max 2)` or `(1 file)` and an optional `:` or `.`, inside or outside the bold.
// Whatever follows on the line must be empty or start with a backticked path, so a heading or sentence that merely
// starts with the words is not a label. Group 1 is the rest of the line (inline paths).
const LABEL_LINE = /^\s*(?:#{1,6}\s+Declared paths(?:\s*\([^)\n]*\))?\s*[:.]?|\*\*Declared paths(?:\s*\([^)\n]*\))?\s*[:.]?\s*\*\*\s*[:.]?)\s*((?:`.*)?)$/;
const PATH_SHAPE = /^[A-Za-z0-9_.][\w./*-]*$/;

function safePath(raw) {
  const path = raw.replace(/^\.\//, "");
  return PATH_SHAPE.test(path) && !path.includes("..") ? path : null;
}

/**
 * Pure: the repository paths an issue body declares under its first "Declared paths" label (heading or bold,
 * see LABEL_LINE). Read paths on the label itself and the leading bare path or first backticked token of
 * each following bullet until the next heading, the next bold label line, or a blank line after a bullet
 * run. A path with `..`, a leading `/` or characters outside the path class is refused. No label declares nothing.
 */
export function declaredPaths(body) {
  const lines = String(body ?? "").split(/\r?\n/);
  const at = lines.findIndex((line) => LABEL_LINE.test(line));
  if (at < 0) return [];
  const out = [];
  for (const [, raw] of LABEL_LINE.exec(lines[at])[1].matchAll(/`([^`\s]+)`/g)) {
    const path = safePath(raw);
    if (path) out.push(path);
  }
  let inRun = false;
  for (const line of lines.slice(at + 1)) {
    if (/^\s*#{1,6}\s/.test(line) || /^\s*\*\*/.test(line)) break;
    if (!line.trim()) { if (inRun) break; continue; }
    if (!/^\s*[-*]\s/.test(line)) continue;
    inRun = true;
    const bare = /^\s*[-*]\s+([\w.][\w./*-]*)(?=\s|:|$)/.exec(line)?.[1];
    if (bare && !bare.startsWith("./") && safePath(bare) &&
        (bare.includes("/") || bare.startsWith(".") || /^[\w-][\w.-]*\.[a-z0-9]+$/i.test(bare))) {
      if (!out.includes(bare)) out.push(bare);
    }
    for (const [, raw] of line.matchAll(/`([^`\s]+)`/g)) {
      const path = safePath(raw);
      if (path) { if (path !== bare) out.push(path); break; }
    }
  }
  return out;
}

/** Estimate a lane from the declared paths. This never checks a sharing grant or observes dispatch. */
export function routeIssue(table, issue, laneStatus = {}, today = null) {
  const paths = declaredPaths(issue.description);
  // Match route_new_issues in scripts/second-ops/duty_watch.py for the paths this reader parsed.
  const r = selectExecutor(table, { paths, laneStatus, today, small: paths.length <= 3 });
  const row = { iid: issue.iid, title: issue.title, paths, routed: !r.gap && !r.pending, ...r };
  // #462: the cloud workers refuse an owner-gated diff, so never offer one a lane.
  const { matched } = classifyDiff(paths);
  if (!matched.length) {
    // The watcher keeps session instructions on the hands lane even for autonomous paths.
    const instruction = paths.find((p) => /(^|\/)(CLAUDE|AGENTS)\.md$/i.test(p));
    if (instruction && ["brain:next", "brain:ready", "brain:offload", "codex:offload"].includes(r.label)) {
      return { ...row, routed: false, lane: undefined, label: "hands", reasons: [...r.reasons, `agent instruction file (${instruction}) needs a Mac session`] };
    }
    return row;
  }
  const hit = matched.find((m) => m.category !== "SAFETY_MACHINERY") ?? matched[0];
  const why = `owner-gated: ${hit.file} (${hit.category}, ${hit.rule})`;
  // The owner gate is the destination for its own paths only: any other unmatched path is still a gap.
  const gap = r.unmatched?.length ? r.unmatched.some((p) => !matched.some((m) => m.file === p)) : r.gap;
  return { ...row, gap, routed: false, lane: undefined, label: hit.category === "SAFETY_MACHINERY" ? "hands" : "needs-owner", reasons: [...r.reasons, why] };
}

// Lane availability the sessions keep current (#184): { "<lane>": { "available": false, "until": "...", "reason": "..." } }.
// Preserve unknown availability separately from an explicitly empty list of outages.
function readLaneStatus(read = readFileSync) {
  const file = process.env.SIGNALGRID_LANE_STATUS ?? join(homedir(), "SignalGrid-Local-AI", "brain-state", "lane-status.json");
  try {
    const data = JSON.parse(read(file, "utf8"));
    if (!data || typeof data !== "object" || Array.isArray(data) ||
        Object.values(data).some((row) => typeof row?.available !== "boolean")) return null;
    return data;
  } catch { return null; }
}

// Keep each label scan bounded. A partial page sequence must not look like a
// complete inventory. Never follow a server-supplied URL with the credential.
async function issuesForLabel(label, token, transport = fetchTransport) {
  const rows = new Map();
  for (let page = 1; page <= 20; page++) {
    const query = new URLSearchParams({ state: "opened", per_page: "100", labels: label, page: String(page), order_by: "created_at", sort: "asc" });
    const res = await transport({ method: "GET", url: `${GITLAB.api}/issues?${query}`, headers: { "PRIVATE-TOKEN": token } });
    if (res.status !== 200) throw new Error(`GitLab answered ${res.status} for ${label}`);
    const batch = JSON.parse(res.text);
    const next = res.headers.get("x-next-page");
    if (!Array.isArray(batch) || batch.length > 100 || res.headers.get("x-page") !== String(page) ||
        (next !== "" && (next !== String(page + 1) || !batch.length))) {
      throw new Error(`Incomplete issue list for ${label} on page ${page}`);
    }
    for (const issue of batch) {
      if (!Number.isSafeInteger(issue?.iid) || issue.iid < 1 || rows.has(issue.iid)) {
        throw new Error(`Invalid or repeated issue for ${label} on page ${page}`);
      }
      rows.set(issue.iid, issue);
    }
    if (next === "") return [...rows.values()];
  }
  throw new Error(`Issue scan for ${label} exceeded 20 pages`);
}

async function selfTest() {
  const table = loadRoutingTable();
  const same = (got, want) => JSON.stringify(got) === JSON.stringify(want);
  const body = (lines) => `## Requested change\n\nx\n\n## Declared paths\n\n${lines}\n\n## Acceptance criteria\n\n- \`scripts/not-this.mjs\`\n`;
  const webPaths = [
    "artifacts/signalgrid-app/src/pages/ConnectorSetup.tsx",
    "artifacts/signalgrid-desktop/src/components/DesktopLayout.tsx",
    "artifacts/signalgrid-app/src/pages/A.tsx",
    "artifacts/signalgrid-app/src/pages/B.tsx",
  ];
  const cases = [
    ["a missing or unreadable status file means availability is unknown", readLaneStatus(() => { throw new Error("no fixture"); }) === null],
    ["an invalid availability record cannot report normal operation", ["{", "[]", "null", '{"cloud-build":{"available":"false"}}'].every((text) => readLaneStatus(() => text) === null)],
    ["valid lane status and an explicitly empty map are preserved", same(readLaneStatus(() => "{}"), {}) && readLaneStatus(() => '{"cloud-build":{"available":false}}')["cloud-build"].available === false],
    ["a bare instruction path among ordinary files still requires supervision", ["AGENTS.md", "docs/AGENTS.md", "docs/CLAUDE.md"].every((p) => {
      const r = routeIssue(table, { description: body("- `docs/PILOT_PACKAGE.md`\n- " + p + " (edit)") });
      return !r.routed && r.label === "hands" && !r.lane;
    })],
    ["bare paths exclude prose and relative import notes", same(declaredPaths(body("- docs/x.md\n- ./src/y.ts\n- ../no\n- change the text")), ["docs/x.md"])],
    ["a path written bare and again in backticks counts once", same(declaredPaths(body("- docs/x.md (see `docs/x.md`)\n- `docs/y.md`")), ["docs/x.md", "docs/y.md"])],
    ["paths are read from the Declared paths section only", JSON.stringify(declaredPaths(body("- `scripts/a.mjs` (new)\n- `docs/b.md`"))) === '["scripts/a.mjs","docs/b.md"]'],
    ["no Declared paths section declares nothing", declaredPaths("## Requested change\n\n- `scripts/a.mjs`\n").length === 0],
    ["a parent-directory path is not a path", declaredPaths(body("- `../escape.mjs`")).length === 0],
    // #457: the label shapes the departments, Second and the scout actually file. Label lines copied from #426, #430, #438, #449.
    ["#426 shape: `## Declared paths (2)` heading, blank line, then bullets", same(declaredPaths("x.\n\n## Declared paths (2)\n\n- `docs/outreach/SECURITY_ONE_PAGER.md` (new; the `ONE_PAGER` token puts it in the launch-claims gate's audience scope automatically)\n- `docs/PILOT_PACKAGE.md` (one link line)\n\n## Check that proves it\n\n- `node scripts/check-launch-claims.mjs` passes\n"), ["docs/outreach/SECURITY_ONE_PAGER.md", "docs/PILOT_PACKAGE.md"])],
    ["#430 shape: `**Declared paths (2)**:` bold label with both paths inline", same(declaredPaths("e SVG.\n\n**Declared paths (2)**: `docs/brand/social-card.svg`, `artifacts/signalgrid-web/public/opengraph.jpg`\n\nOut of scope, for a follow-up: `index.html`.\n\n**Check that proves it**\n- `scripts/not-this.mjs`\n"), ["docs/brand/social-card.svg", "artifacts/signalgrid-web/public/opengraph.jpg"])],
    ["#438 shape: `**Declared paths (at most 2)**` bold label, blank line, then bullets", same(declaredPaths("tus\").\n\n**Declared paths (at most 2)**\n\n- `docs/outreach/WAREHOUSE_ONE_PAGER.md` (new)\n- `docs/outreach/TEMPLATES.md`: optional, one line in T3 that points warehouse replies to the page\n\n**Check that proves it**\n\n- `node scripts/check-launch-claims.mjs` passes, with the new file in scope (it is in `docs/outreach/`).\n"), ["docs/outreach/WAREHOUSE_ONE_PAGER.md", "docs/outreach/TEMPLATES.md"])],
    ["#449 shape: `**Declared paths (2).**` bold label with both paths inline", same(declaredPaths("ow-up.\n\n**Declared paths (2).** `docs/brand/BRAND_STYLE.md`, `docs/brand/palette.html`\n\n**Check that proves it.**\n- Every hex added appears verbatim in `DesignSystem.swift` (grep each value).\n"), ["docs/brand/BRAND_STYLE.md", "docs/brand/palette.html"])],
    ["#401 shape: colon inside the bold, path inline", same(declaredPaths("**Declared paths (2):** `scripts/src/a-proof.ts`, `scripts/package.json`\n"), ["scripts/src/a-proof.ts", "scripts/package.json"])],
    ["#419 shape: `## Declared paths (max 2)` heading; a bullet run ends at a blank line", same(declaredPaths("## Declared paths (max 2)\n- `docs/outreach/A.md` (new)\n- `docs/outreach/B.md`\n\n- `scripts/not-this.mjs`\n"), ["docs/outreach/A.md", "docs/outreach/B.md"])],
    ["#409 shape: `**Declared paths (1 file)**` then a bullet", same(declaredPaths("**Declared paths (1 file)**\n- `docs/company/X.md` (new)\n"), ["docs/company/X.md"])],
    ["a \"Declared paths\" phrase inside a sentence is not a label", declaredPaths("The Declared paths for this are `scripts/a.mjs` and `scripts/b.mjs`.\nSee **Declared paths (2)** `scripts/c.mjs` in the text.\n").length === 0],
    ["a heading that only starts with the words is not a label", declaredPaths("## Declared paths are listed elsewhere\n- `scripts/a.mjs`\n").length === 0],
    ["a parent-directory path on an inline label is still refused", same(declaredPaths("**Declared paths (2):** `../escape.mjs`, `scripts/ok.mjs`\n"), ["scripts/ok.mjs"])],
    ["an issue with routable autonomous paths gets a lane, label, role and skills when the brain is unavailable", (() => { const r = routeIssue(table, { iid: 1, title: "t", description: body("- `docs/PILOT_PACKAGE.md`") }, { "mac-brain": { available: false } }); return r.routed && r.kind === "docs-restamp" && r.lane === "cloud-build" && r.label === "brain:offload" && r.model === "haiku" && r.role === "docs-writer" && r.skills.length > 0; })()],
    ...[1, 3, 4].map((count) => {
      const paths = webPaths.slice(0, count);
      const expected = selectExecutor(table, { paths, small: count <= 3 });
      const r = routeIssue(table, { description: body(paths.map((p) => `- \`${p}\``).join("\n")) });
      return [`preview passes the watcher's size hint for ${count} declared path(s)`, r.routed && same([r.lane, r.label, r.model, r.reasons], [expected.lane, expected.label, expected.model, expected.reasons])];
    }),
    ["a nested agent instruction file stays off unattended lanes", (() => { const r = routeIssue(table, { description: body("- `docs/AGENTS.md`") }); return !r.routed && r.label === "hands" && !r.lane; })()],
    // #462: the cloud workers refuse owner-gated work, so the router must not offer it to them. Paths from #426.
    ["#426: an OWNER_RESERVED path is needs-owner with no lane, naming the file and category", (() => { const r = routeIssue(table, { iid: 4, title: "t", description: body("- `docs/outreach/SECURITY_ONE_PAGER.md`\n- `docs/PILOT_PACKAGE.md`") }); const why = r.reasons.at(-1); return !r.routed && r.label === "needs-owner" && !r.lane && why.includes("docs/outreach/SECURITY_ONE_PAGER.md") && why.includes("OWNER_RESERVED"); })()],
    ["a SAFETY_MACHINERY path is hands, never brain:offload", (() => { const r = routeIssue(table, { iid: 5, title: "t", description: body("- `scripts/a.mjs`") }); return !r.routed && r.label === "hands" && !r.lane && r.reasons.at(-1).includes("SAFETY_MACHINERY"); })()],
    ["an unmatched path leaves the issue unrouted (hands), never defaulted", (() => { const r = routeIssue(table, { iid: 2, title: "t", description: body("- `native/android/x.kt`") }); return !r.routed && r.label === "hands" && r.unmatched[0] === "native/android/x.kt"; })()],
    ["an issue with no declared paths is needs-breakdown", (() => { const r = routeIssue(table, { iid: 3, title: "t", description: "no sections" }); return !r.routed && r.label === "needs-breakdown"; })()],
  ];
  const fixture = (next, repeated = false) => async ({ url }) => {
    const page = new URL(url).searchParams.get("page");
    return {
      status: 200, text: JSON.stringify([{ iid: repeated ? 1 : Number(page) }]),
      headers: new Headers({ "x-page": page, "x-next-page": page === "1" ? next : "" }),
    };
  };
  const scan = (next, repeated) => issuesForLabel(LABELS[0], "fixture", fixture(next, repeated));
  cases.push(["a second page contributes its own issues", same(await scan("2"), [{ iid: 1 }, { iid: 2 }])]);
  for (const [name, next, repeated] of [["skipped page", "3", false], ["duplicate issue", "2", true]]) {
    cases.push([`reject an incomplete inventory with a ${name}`, await scan(next, repeated).then(() => false, () => true)]);
  }
  let pagesRead = 0;
  const endless = async ({ url }) => {
    const page = Number(new URL(url).searchParams.get("page"));
    pagesRead += 1;
    return { status: 200, text: JSON.stringify([{ iid: page }]), headers: new Headers({ "x-page": String(page), "x-next-page": String(page + 1) }) };
  };
  const limit = await issuesForLabel(LABELS[0], "fixture", endless).then(() => "", (e) => e.message);
  cases.push(["a list longer than 20 pages is refused, not cut short", pagesRead === 20 && limit.includes("exceeded 20 pages")]);
  // The exit code, through main itself: each fixture is [issues on page 1, issues on page 2].
  const at = (...paths) => ({ description: paths.length ? body(paths.map((p) => `- \`${p}\``).join("\n")) : "no paths" });
  const exitFor = (...pages) => main({
    token: "fixture", laneStatus: {}, log: () => {},
    transport: async ({ url }) => {
      const q = new URL(url).searchParams;
      const page = Number(q.get("page"));
      const rows = q.get("labels") === LABELS[0] ? pages[page - 1].map((issue, i) => ({ iid: page * 100 + i, title: "t", ...issue })) : [];
      return { status: 200, text: JSON.stringify(rows), headers: new Headers({ "x-page": String(page), "x-next-page": page < pages.length && rows.length ? String(page + 1) : "" }) };
    },
  });
  const routed = at("docs/PILOT_PACKAGE.md");
  cases.push(
    ["a fully routed report exits 0", await exitFor([routed]) === 0],
    ["an owner-gated issue has a destination and exits 0", await exitFor([at("scripts/a.mjs")]) === 0],
    ["an owner-gated path with no path rule exits 0", await exitFor([at("pnpm-lock.yaml")]) === 0],
    ["an owner-gated path beside an unmatched one still exits 1", await exitFor([at("pnpm-lock.yaml", "native/android/x.kt")]) === 1],
    ["an unmatched path exits 1", await exitFor([routed, at("native/android/x.kt")]) === 1],
    ["an issue with no declared paths exits 1", await exitFor([at()]) === 1],
    ["an unmatched issue on page 2 exits 1", await exitFor([routed], [at("native/android/x.kt")]) === 1],
  );
  for (const [name, ok] of cases) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  const passed = cases.filter(([, ok]) => ok).length;
  console.log(`route-open-issues self-test: ${passed}/${cases.length}`);
  return passed === cases.length;
}

async function main({ transport = fetchTransport, token = readGitLabToken(), laneStatus = readLaneStatus(), log = console.log } = {}) {
  const table = loadRoutingTable();
  const seen = new Map();
  for (const label of LABELS) {
    for (const issue of await issuesForLabel(label, token, transport)) seen.set(issue.iid, issue);
  }
  const today = new Date().toISOString().slice(0, 10);
  const rows = [...seen.values()].sort((a, b) => a.iid - b.iid).map((i) => routeIssue(table, i, laneStatus ?? {}, today));
  log(laneStatus ? "Lane estimates use declared paths and local availability." : "Lane availability is unknown. Estimates assume no outages.");
  log("Dispatch and sharing permissions remain unverified.");
  for (const r of rows) {
    const what = r.lane ? `${r.lane}; ${r.model ?? "-"}${r.effort ? ` @ ${r.effort}` : ""}; skills ${r.skills?.join(", ") || "none"}; agents ${r.agents?.join(", ") || "none"}` : (r.pending ? "pending" : r.route ?? "");
    log(`  #${r.iid} [${r.label ?? "-"}] ${r.kind ?? ""} ${what} — ${r.reasons.at(-1)}`);
  }
  const unrouted = rows.filter((r) => !r.routed).length;
  log(`route-open-issues: ${rows.length} open brain issue(s), ${rows.length - unrouted} with a candidate lane, ${unrouted} without one`);
  return rows.some((r) => r.gap) ? 1 : 0;
}

if (isMainModule(process.argv[1], import.meta.url)) {
  if (process.argv.includes("--self-test")) process.exit((await selfTest()) ? 0 : 1);
  process.exitCode = await main().catch((e) => { console.error(`route-open-issues: ${e.message}`); return 1; });
}
