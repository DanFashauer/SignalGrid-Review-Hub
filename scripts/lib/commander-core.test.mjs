// commander-core.test.mjs — the commander core: the brain stays in control, unknown stays unknown, and an
// owner-gated item is never proposed to an autonomous lane. `node --test scripts/lib/commander-core.test.mjs`
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { areaOf, buildState, declaredPaths, findWork, issueOfBranch, learnByArea, routeByLearning, laneOfBranch, learn, needsMac, outDirRefusal, parseBoard, renderMarkdown } from "./commander-core.mjs";
import { boardByLabel, isRed, readAll } from "./commander-core.mjs";
import { workStreams, renderStreams, STREAM_STALE_MS } from "./commander-core.mjs";
import { classifyDiff } from "../check-owner-gated-surfaces.mjs";

const NOW = Date.parse("2026-12-13T20:00:00Z");
const snap = (over = {}) => ({
  now: NOW, boardIssue: 190, blockerIssue: 167, mainlineHead: "876901b55aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  objective: { verdict: "escalate", criteria: [{ id: "readiness-floor", state: "unmet" }, { id: "plan-owned", state: "met" }] },
  openMrs: [
    { iid: 1, title: "old red", source_branch: "brain/x", pipeline: "failed", updated_at: "2026-12-12T00:00:00Z", detailed_merge_status: "ci_must_pass" },
    { iid: 2, title: "fresh red", source_branch: "codex/y", pipeline: "failed", updated_at: "2026-12-13T19:00:00Z", detailed_merge_status: "ci_must_pass" },
  ],
  openIssues: [
    { iid: 190, title: "board", labels: [], created_at: "2026-11-01T00:00:00Z" },
    { iid: 300, title: "tweak config", labels: ["brain:ready"], description: "edit `lib/enterprise-auth/src/config.ts`", created_at: "2026-12-10T00:00:00Z" },
    { iid: 301, title: "doc fix", labels: ["brain:ready"], description: "edit `docs/agent/NOTES.md`", created_at: "2026-12-10T00:00:00Z" },
    { iid: 302, title: "orphan", labels: [], created_at: "2026-12-03T00:00:00Z" },
  ],
  recentMrs: [
    ...Array.from({ length: 30 }, (_, i) => ({ state: "merged", source_branch: `codex/m${i}` })),
    { state: "merged", source_branch: "brain/a" }, { state: "closed", source_branch: "brain/b" },
    { state: "opened", source_branch: "brain/c" },
  ],
  ...over,
});

test("every work item is a proposal the brain decides", () => {
  const w = findWork(snap(), classifyDiff);
  assert.ok(w.length > 0);
  for (const it of w) { assert.equal(it.status, "proposed"); assert.equal(it.decidedBy, "brain"); assert.equal(it.lane, undefined); }
  const st = buildState(snap(), classifyDiff);
  assert.equal(st.authority, "brain");
  assert.match(renderMarkdown(st), /the brain decides; these are proposals only/);
});

test("owner-gated files under an autonomous label are proposed to the owner, autonomous ones are not flagged", () => {
  const w = findWork(snap(), classifyDiff);
  const mis = w.filter((x) => x.source === "misrouted").map((x) => x.ref);
  assert.deepEqual(mis, ["#300"]);
  assert.equal(w.find((x) => x.ref === "#300").suggestedLane, "owner");
});

test("planted fault: a classifier that calls everything autonomous hides the misroute", () => {
  const w = findWork(snap(), () => ({ tier: "autonomous", matched: [] }));
  assert.equal(w.filter((x) => x.source === "misrouted").length, 0);
});

test("failed MR proposed only after 12 h untouched; board issues never 'untriaged'", () => {
  const w = findWork(snap(), classifyDiff);
  assert.deepEqual(w.filter((x) => x.source === "mr-failed").map((x) => x.ref), ["!1"]);
  const un = w.filter((x) => x.source === "untriaged").map((x) => x.ref);
  assert.deepEqual(un, ["#302"]);
});

test("live lane labels (mac-local, cloud:build, brain:failed, brain:split, claimed:second) are not 'untriaged'", () => {
  const extra = ["mac-local", "cloud:build", "brain:failed", "brain:split", "claimed:second"].map((l, i) => ({ iid: 400 + i, title: l, labels: [l], created_at: "2026-12-03T00:00:00Z" }));
  const w = findWork(snap({ openIssues: [...snap().openIssues, ...extra] }), classifyDiff);
  assert.deepEqual(w.filter((x) => x.source === "untriaged").map((x) => x.ref), ["#302"]);
});

test("lane:* and state labels count as triaged; a plain label does not", () => {
  const sets = [["lane:second"], ["doing", "lane:local-codex"], ["doing"], ["blocked-on-dan"], ["bug"]];
  const extra = sets.map((labels, i) => ({ iid: 500 + i, title: labels.join(), labels, created_at: "2026-12-03T00:00:00Z" }));
  const w = findWork(snap({ openIssues: [...snap().openIssues, ...extra] }), classifyDiff);
  assert.deepEqual(w.filter((x) => x.source === "untriaged").map((x) => x.ref), ["#302", "#504"]);
});

test("board by lane and state: exact counts and refs; no lane label goes to none; unread is unknown", () => {
  const openIssues = [["lane:second"], ["lane:mac-local", "doing"], ["blocked-on-dan"], [], ["bug"]].map((labels, i) => ({ iid: 600 + i, title: "t", labels, created_at: "2026-12-03T00:00:00Z" }));
  const row = (...n) => ({ count: n.length, refs: n.map((x) => `#${x}`) });
  assert.deepEqual(boardByLabel(openIssues), {
    read: 5,
    rows: { "blocked-on-dan": row(602), doing: row(601), "lane:mac-local": row(601), "lane:second": row(600), none: row(602, 603, 604) },
  });
  assert.equal(boardByLabel(undefined), "unknown");
  assert.equal(buildState(snap({ openIssues: undefined }), classifyDiff).board.byLabel, "unknown");
  const md = renderMarkdown(buildState(snap({ openIssues }), classifyDiff));
  assert.match(md, /\*\*Board by lane and state \(5 open issues read\):\*\*/);
  assert.match(md, /- lane:second: 1 \(#600\)/);
  assert.match(renderMarkdown(buildState(snap({ openIssues: undefined }), classifyDiff)), /Board by lane and state:\*\* unknown/);
});

test("--out: the checkout root and anything inside it are refused; outside is fine", () => {
  const repo = "/work/sg";
  assert.match(outDirRefusal(undefined, repo, resolve), /required/);
  assert.match(outDirRefusal("/work/sg", repo, resolve), /outside the checkout/);
  assert.match(outDirRefusal("/work/sg/", repo, resolve), /outside the checkout/);
  assert.match(outDirRefusal("/work/sg/out", repo, resolve), /outside the checkout/);
  assert.match(outDirRefusal("/work/sg/a/../b", repo, resolve), /outside the checkout/);
  assert.equal(outDirRefusal("/work/sg-out", repo, resolve), null);
  assert.equal(outDirRefusal("/work/sg/..", repo, resolve), null);
});

test("commander-cycle refuses --out at the checkout root, and a symlink into it, before any GitLab read", () => {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const script = join(repo, "scripts/commander-cycle.mjs");
  const env = { ...process.env, GITLAB_TOKEN: "unused-test-value" };
  for (const out of [repo, "."]) {
    const r = spawnSync(process.execPath, [script, "--out", out], { cwd: repo, env, encoding: "utf8" });
    assert.equal(r.status, 64, r.stderr);
    assert.match(r.stderr, /outside the checkout/);
  }
  const tmp = mkdtempSync(join(tmpdir(), "commander-out-"));
  try {
    symlinkSync(repo, join(tmp, "link"));
    const r = spawnSync(process.execPath, [script, "--out", join(tmp, "link", "state")], { cwd: tmp, env, encoding: "utf8" });
    assert.equal(r.status, 64, r.stderr);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test("unknown stays unknown", () => {
  const st = buildState({ now: NOW }, classifyDiff);
  assert.equal(st.mergeRequests, "unknown");
  assert.equal(st.mainline.head, "unknown");
  assert.equal(st.objective.verdict, "unknown");
  assert.equal(st.board.brain, "unknown");
});

test("learn: open MRs are not outcomes; small samples are unproven", () => {
  const lanes = learn(snap().recentMrs);
  const brain = lanes.find((l) => l.lane === "brain");
  assert.deepEqual([brain.landed, brain.trials, brain.verdict], [1, 2, "unproven"]);
  assert.equal(lanes.find((l) => l.lane === "codex").verdict, "trusted");
});

test("helpers", () => {
  assert.equal(laneOfBranch("claude/offload-294"), "cloud-worker");
  assert.equal(laneOfBranch(undefined), "other");
  assert.deepEqual(declaredPaths("see `scripts/a.mjs:12` and `not a path` and `pnpm run x`"), ["scripts/a.mjs"]);
  const b = parseBoard("Updated 2026-12-13T19:45Z\n**Brain:** working !239\n**Open blockers:**\n- swap low\n(register: #167)");
  assert.deepEqual(b, { updated: "2026-12-13T19:45Z", brain: "working !239", blockers: ["swap low"] });
});

test("Mac slot: brain:ready work that needs no Mac is proposed for a cloud session; Mac work and unknowns stay", () => {
  const issues = [
    { iid: 401, title: "doc tidy", labels: ["brain:ready"], description: "edit `docs/agent/NOTES.md`" },
    { iid: 402, title: "ios tweak", labels: ["brain:ready"], description: "edit `native/ios/EnterpriseShell/X.swift`" },
    { iid: 403, title: "vague", labels: ["brain:next"], description: "make it better" },
    { iid: 404, title: "run on the simulator", labels: ["brain:ready"], description: "edit `docs/a/B.md`" },
    { iid: 405, title: "already out", labels: ["brain:ready", "brain:offload"], description: "edit `docs/a/C.md`" },
  ];
  const w = findWork({ now: NOW, openIssues: issues }, classifyDiff).filter((x) => x.source === "offloadable");
  assert.deepEqual(w.map((x) => x.ref), ["#401"]);
  assert.equal(w[0].suggestedLane, "cloud-worker");
  assert.equal(w[0].status, "proposed");
  assert.equal(needsMac({ title: "x" }, ["scripts/mac/lane-tick.sh"]), true);
});

test("done but open: an open issue whose own branch merged is proposed for closing; others are not", () => {
  const w = findWork({ now: NOW,
    openIssues: [{ iid: 351, title: "a", labels: ["brain:offload"] }, { iid: 352, title: "b", labels: ["brain:offload"] }, { iid: 227, title: "c", labels: ["hands"] }],
    recentMrs: [{ iid: 255, state: "merged", source_branch: "claude/offload-351" }, { iid: 260, state: "closed", source_branch: "claude/offload-352" }, { iid: 238, state: "merged", source_branch: "claude/227-proof-reason" }, { iid: 9, state: "merged", source_branch: "brain/job-3baa6718f8374c3a" }],
  }, classifyDiff).filter((x) => x.source === "done-open");
  assert.deepEqual(w.map((x) => x.ref), ["#227", "#351"]);
  assert.equal(issueOfBranch("brain/job-3baa6718f8374c3a"), null);
  assert.equal(issueOfBranch("codex/296-cli-validation"), 296);
});

test("closes-missing: an open lane MR whose branch names an issue but whose description lacks Closes #N is flagged", () => {
  const w = findWork({ now: NOW,
    openMrs: [
      { iid: 316, title: "Offload #416", source_branch: "claude/offload-416", description: "Offload #416 lane-delivery fixture\nBuilt by the cloud offload worker (#182)." },
      { iid: 317, title: "Offload #403", source_branch: "claude/offload-403", description: "Cloud gate evidence: ...\nCloses #403" },
      { iid: 206, title: "CLI", source_branch: "codex/296-cli-validation", description: "Run the CLI tests; fixes #296" },
      { iid: 400, title: "wrong number", source_branch: "claude/offload-500", description: "Closes #5000" },
      { iid: 9, title: "brain job", source_branch: "brain/job-3baa6718f8374c3a" },
      { iid: 401, title: "no description", source_branch: "claude/offload-501", description: null },
    ],
  }, classifyDiff).filter((x) => x.source === "closes-missing");
  assert.deepEqual(w.map((x) => x.ref), ["!316", "!400", "!401"]);
  assert.equal(w.find((x) => x.ref === "!316").suggestedLane, "cloud-worker");
  assert.match(w.find((x) => x.ref === "!316").reason, /Closes #416/);
  assert.match(w.find((x) => x.ref === "!400").reason, /#500\b/);
  for (const x of w) { assert.equal(x.priority, 2); assert.equal(x.status, "proposed"); }
});

// Issue #500's criteria section, in the bold-label form #502 names; the item texts are copied from #187 and #314.
const C1 = "Only the jobs named above lose their tag; every other job keeps `tags: [mac-vm]` (diff-checkable).";
const C2 = "A report inside the bound is unchanged (the existing 93 proof cases stay green).";
const ISSUE_500 = { iid: 500, title: "retone", labels: ["brain:offload"], description: `**Deliverable.** A CSS-only retone.\n\n**Acceptance criteria.**\n1. ${C1}\n2. ${C2}\n\n**Check that proves it.**\n- \`node --test x.test.mjs\` passes.` };

test("criteria-missing: an open lane MR that does not quote its issue's acceptance criteria is flagged", () => {
  const w = findWork({ now: NOW,
    openIssues: [ISSUE_500, { iid: 503, title: "no criteria", labels: ["brain:offload"], description: "**Deliverable.** A note.\n\n**Check that proves it.**\n- it exists." }],
    openMrs: [
      { iid: 359, title: "Offload #500", source_branch: "claude/offload-500", description: `Closes #500\n\n> 1. ${C1}\n> 2. ${C2.replace("unchanged (the", "unchanged\n> (the")}` },
      { iid: 360, title: "Offload #500 partial", source_branch: "codex/500-retone", description: `Closes #500\n- ${C1}\n- ${C2.slice(0, 40)}` },
      { iid: 361, title: "Offload #500 empty", source_branch: "claude/offload-500", description: null },
      { iid: 362, title: "Offload #503", source_branch: "claude/offload-503", description: "Closes #503" },
      { iid: 363, title: "brain job", source_branch: "brain/job-3baa6718f8374c3a", description: "nothing quoted" },
      { iid: 364, title: "issue not in snapshot", source_branch: "claude/offload-999", description: "Closes #999" },
    ],
  }, classifyDiff).filter((x) => x.source === "criteria-missing");
  assert.deepEqual(w.map((x) => x.ref), ["!360", "!361"]);
  const partial = w.find((x) => x.ref === "!360");
  assert.match(partial.reason, /criterion 2 of #500\b/);
  assert.doesNotMatch(partial.reason, /criteri\w* 1\b/);
  assert.equal(partial.suggestedLane, "codex");
  assert.match(w.find((x) => x.ref === "!361").reason, /criteria 1, 2 of #500 verbatim \(LESSONS L84\)/);
  for (const x of w) { assert.equal(x.priority, 2); assert.equal(x.status, "proposed"); assert.equal(x.decidedBy, "brain"); }
});

test("unquotedCriteria: a builder can check its MR body against the issue's criteria before opening it (#504, L84)", async () => {
  const { unquotedCriteria } = await import("./commander-core.mjs");
  assert.equal(typeof unquotedCriteria, "function");
  const issue = `## Declared paths\n- \`a.ts\`\n## Acceptance criteria\n- ${C1}\n- ${C2}\n## Check that proves it\n- x`;
  // 1. Both quoted, one as a "> " blockquote wrapped over two lines: nothing missing.
  assert.deepEqual(unquotedCriteria(issue, `Closes #500\n\n- ${C1}\n> ${C2.replace("unchanged (the", "unchanged\n> (the")}`), []);
  // 2. Only the builder's own summary (the !352/!355 shape): both items, in order.
  assert.deepEqual(unquotedCriteria(issue, "Closes #500\n\nRetoned the deck; preflight exit 0, verify:breadth exit 0."), [C1, C2]);
  // 3. One item quoted: the other one only.
  assert.deepEqual(unquotedCriteria(issue, `Closes #500\n> ${C2}`), [C1]);
  assert.deepEqual(unquotedCriteria(issue, `Closes #500\n> ${C1}\n> ${C2.slice(0, 40)}`), [C2]);
  // 4. Fail closed: a missing or non-string MR body misses every criterion; an issue with no section has nothing to quote.
  for (const mr of [null, undefined, 42]) assert.deepEqual(unquotedCriteria(issue, mr), [C1, C2]);
  assert.deepEqual(unquotedCriteria("**Deliverable.** A note.\n\n**Check that proves it.**\n- it exists.", null), []);
  assert.deepEqual(unquotedCriteria(null, "anything"), []);
});

test("acceptanceCriteria reads the section as real issues write it (label lines copied from #357, #350, #314)", async () => {
  const { acceptanceCriteria } = await import("./commander-core.mjs");
  // #357: "## Acceptance criteria" then "- " items, ending at the next heading.
  assert.deepEqual(acceptanceCriteria("## Declared paths\n- `a.ts`\n## Acceptance criteria\n- No other behaviour changes.\n- `cd artifacts/signalgrid-desktop && node --test src/lib/percentage.test.ts` passes.\n## After merge\n- not a criterion"),
    ["No other behaviour changes.", "`cd artifacts/signalgrid-desktop && node --test src/lib/percentage.test.ts` passes."]);
  // #350: a blank line after the heading, and an item wrapped onto a second line.
  assert.deepEqual(acceptanceCriteria("## Acceptance criteria\n\n- The objective and normal runner use one exact\n  request/result settlement predicate.\n- Local tests pass."),
    ["The objective and normal runner use one exact request/result settlement predicate.", "Local tests pass."]);
  // #314: prose after a blank line is not an item.
  assert.deepEqual(acceptanceCriteria(`## Acceptance criteria\n- ${C2}\n\nNo clock read is added (the fetch time is already injected).`), [C2]);
  // The bold-label form, with a count, ends at the next bold label.
  assert.deepEqual(acceptanceCriteria(`**Acceptance criteria (2):**\n* ${C1}\n* [x] ${C2}\n**Check that proves it.**\n- x`), [C1, C2]);
  // No section, no description, or a sentence that only mentions the words: nothing to quote.
  for (const t of [undefined, null, "", "**Bottleneck.** MRs lack the issue's acceptance criteria.\n- an item", "## Declared paths\n- `a.ts`"]) assert.deepEqual(acceptanceCriteria(t), []);
});

test("learning routing: the lane that lands this area wins; thin areas fall back to all work; exploration is stable", () => {
  const desk = (n) => ({ iid: n, title: `d${n}`, labels: [], description: "edit `artifacts/signalgrid-desktop/src/x.ts`" });
  const closedIssues = [1, 2, 3, 4, 5, 6, 7, 8].map(desk);
  // codex lands desktop work 4/4; cloud workers 1/4 there, but 20/20 elsewhere.
  const recentMrs = [
    ...[1, 2, 3, 4].map((n) => ({ state: "merged", source_branch: `codex/${n}-x` })),
    { state: "merged", source_branch: "claude/offload-5" }, ...[6, 7, 8].map((n) => ({ state: "closed", source_branch: `claude/offload-${n}` })),
    ...Array.from({ length: 20 }, (_, i) => ({ state: "merged", source_branch: `claude/offload-${100 + i}` })),
  ];
  const openIssues = [
    { iid: 50, title: "desktop NaN", labels: ["brain:ready"], description: "edit `artifacts/signalgrid-desktop/src/y.ts`" },
    { iid: 51, title: "docs tidy", labels: ["brain:ready"], description: "edit `docs/agent/NOTES.md`" },
  ];
  const st = buildState({ now: NOW, openIssues, closedIssues, recentMrs }, classifyDiff);
  const desktop = st.work.find((w) => w.ref === "#50");
  const docs = st.work.find((w) => w.ref === "#51");
  assert.equal(areaOf(["artifacts/signalgrid-desktop/src/y.ts"]), "artifacts/signalgrid-desktop");
  assert.equal(desktop.routing.area, "artifacts/signalgrid-desktop");
  assert.equal(desktop.suggestedLane, desktop.routing.explore ? "cloud-worker" : "codex");
  assert.match(desktop.reason, /codex 4\/4 \(area artifacts\/signalgrid-desktop/);
  // docs has no area history: falls back to all work, where cloud workers (21/24) beat codex (4/4).
  assert.equal(docs.routing.candidates[0].scope, "all work");
  assert.equal(docs.suggestedLane, docs.routing.explore ? "codex" : "cloud-worker");
  assert.ok(st.lanesByArea.some((a) => a.area === "artifacts/signalgrid-desktop" && a.lane === "cloud-worker" && a.trials === 4));
  // Same input, same answer (no clock, no randomness).
  assert.deepEqual(buildState({ now: NOW, openIssues, closedIssues, recentMrs }, classifyDiff).work, st.work);
});

test("routeByLearning: exploration sends ~10% of refs to the runner-up, by stable hash", () => {
  const lane = new Map([["mr\tcloud-worker", { successes: 9, trials: 10 }], ["mr\tcodex", { successes: 1, trials: 10 }]]);
  const picks = Array.from({ length: 200 }, (_, i) => routeByLearning({ ref: `#${i}` }, null, new Map(), lane));
  const explored = picks.filter((p) => p.explore).length;
  assert.ok(explored > 5 && explored < 40, `explored ${explored}/200`);
  for (const p of picks) assert.equal(p.lane, p.explore ? "codex" : "cloud-worker");
  assert.deepEqual(routeByLearning({ ref: "#7" }, null, new Map(), lane), routeByLearning({ ref: "#7" }, null, new Map(), lane));
});

test("learnByArea: an MR with no traceable issue teaches nothing about areas", () => {
  const cells = learnByArea([{ state: "merged", source_branch: "brain/job-abc" }, { state: "merged", source_branch: "claude/offload-9" }], []);
  assert.equal(cells.size, 0);
});

import { selfHeal, renderSelfHeal, SELF_HEAL_MAX } from "./commander-core.mjs";
const H1 = "a".repeat(40), H2 = "b".repeat(40);
const red = (iid, branch, sha = H1) => ({ iid, source_branch: branch, pipeline: "failed", sha, title: "t" });

test("self-heal: own red MR gets a fix attempt, numbered from the notes", () => {
  const [a] = selfHeal([red(5, "claude/x")], new Map([[5, []]]));
  assert.equal(a.action, "fix"); assert.equal(a.attempt, 1);
  const [b] = selfHeal([red(5, "claude/x", H2)], new Map([[5, [`Self-heal attempt 1/2 on ${H1} — reproduced`]]]));
  assert.equal(b.action, "fix"); assert.equal(b.attempt, 2);
});

test("self-heal: budget exhausted escalates; never a third try", () => {
  const notes = [`Self-heal attempt 1/2 on ${H1}`, `Self-heal attempt 2/2 on ${H2}`];
  const [a] = selfHeal([red(5, "claude/offload-9-x", "c".repeat(40))], new Map([[5, notes]]));
  assert.equal(a.action, "escalate"); assert.equal(SELF_HEAL_MAX, 2);
});

test("self-heal: unknown history escalates, never retries (fail-closed)", () => {
  const [a] = selfHeal([red(5, "claude/x")], new Map());
  assert.equal(a.action, "escalate"); assert.match(a.reason, /unknown/);
});

test("self-heal: another lane's red MR is routed back, never fixed by the cloud", () => {
  const acts = selfHeal([red(6, "brain/y"), red(7, "codex/z"), red(8, "second/w")], new Map([[6, []], [7, []], [8, []]]));
  assert.deepEqual(acts.map((a) => a.action), ["route", "route", "route"]);
});

test("self-heal: an attempt already on this head waits for its pipeline", () => {
  const [a] = selfHeal([red(5, "claude/x", H1)], new Map([[5, [`Self-heal attempt 1/2 on ${H1}`]]]));
  assert.equal(a.action, "wait");
  assert.deepEqual(selfHeal([{ ...red(5, "claude/x"), pipeline: "success" }], new Map([[5, []]])), []);
  assert.match(renderSelfHeal([a]).join("\n"), /WAIT !5/);
});

// #472: a pipeline created a few seconds before the evidence line was rewritten reads the previous head's line and
// fails "stale evidence". If the CURRENT description now names this head, start one fresh pipeline; spend no attempt.
const evid = (h) => `Cloud gate evidence: head ${h} | preflight exit 0 | verify:breadth exit 0\n\nCloses #1`;

test("self-heal: evidence that now names this head buys one rerun, not a fix attempt (#472)", () => {
  const [a] = selfHeal([{ ...red(5, "claude/x", H1), description: evid(H1) }], new Map([[5, []]]));
  assert.equal(a.action, "rerun");
  assert.equal(a.attempt, undefined);
  assert.match(a.reason, /evidence now names this head; start a fresh pipeline, no re-gate, no attempt spent/);
  assert.match(renderSelfHeal([a]).join("\n"), /RERUN !5/);
});

test("self-heal: one rerun per head; after it the normal fix path runs with no attempt spent (#472)", () => {
  const [a] = selfHeal([{ ...red(5, "claude/x", H1), description: evid(H1) }], new Map([[5, [`Evidence rerun on ${H1}`]]]));
  assert.equal(a.action, "fix"); assert.equal(a.attempt, 1);
  // A marker for an older head does not use up this head's rerun.
  const [b] = selfHeal([{ ...red(5, "claude/x", H2), description: evid(H2) }], new Map([[5, [`Evidence rerun on ${H1}`]]]));
  assert.equal(b.action, "rerun");
});

test("self-heal: really stale or unreadable evidence never buys a rerun (#472)", () => {
  const [stale] = selfHeal([{ ...red(5, "claude/x", H2), description: evid(H1) }], new Map([[5, []]]));
  assert.equal(stale.action, "fix"); assert.equal(stale.attempt, 1);
  for (const description of [undefined, null, 42, { text: evid(H1) }]) {
    const [u] = selfHeal([{ ...red(5, "claude/x", H1), description }], new Map([[5, []]]));
    assert.equal(u.action, "fix", `description ${JSON.stringify(description)}`); assert.equal(u.attempt, 1);
  }
  const [noSha] = selfHeal([{ ...red(5, "claude/x", H1), sha: undefined, description: evid(H1) }], new Map([[5, []]]));
  assert.equal(noSha.action, "fix");
  const [noNotes] = selfHeal([{ ...red(5, "claude/x", H1), description: evid(H1) }], new Map());
  assert.equal(noNotes.action, "escalate");
});

test("self-heal: a rerun marker never counts toward the attempt budget (#472)", () => {
  const notes = [`Evidence rerun on ${H2}`, `Self-heal attempt 1/2 on ${H2}`];
  const [a] = selfHeal([{ ...red(5, "claude/x", H1), description: evid(H1) }], new Map([[5, notes]]));
  assert.equal(a.action, "rerun");
  const [b] = selfHeal([{ ...red(5, "claude/x", H1), description: evid(H1) }], new Map([[5, [...notes, `Evidence rerun on ${H1}`]]]));
  assert.equal(b.action, "fix"); assert.equal(b.attempt, 2, "one real attempt counted; the two rerun markers count none");
});

// ── work streams (owner 2026-12-16) ──
const WS_NOW = Date.parse("2026-12-16T00:00:00Z");
const old = new Date(WS_NOW - STREAM_STALE_MS - 1).toISOString(), fresh = new Date(WS_NOW - 1000).toISOString();
const iss = (iid, labels, updated = old, created = `2026-12-${String(iid % 28 + 1).padStart(2, "0")}T00:00:00Z`) => ({ iid, labels, updated_at: updated, created_at: created, title: `t${iid}` });
const lane = (rows, l) => rows.find((r) => r.lane === l);

test("work streams: every lane gets its own next item and the cloud falls through to a stale Codex item", () => {
  const rows = workStreams([iss(1, ["brain:ready"]), iss(2, ["hands"]), iss(3, ["codex:offload"]), iss(4, ["codex:offload"])], [], WS_NOW);
  assert.equal(lane(rows, "brain").ref, "#1");
  assert.equal(lane(rows, "mac").ref, "#2");
  assert.equal(lane(rows, "codex").ref, "#3");
  assert.equal(lane(rows, "cloud-worker").ref, "#4");
  assert.equal(lane(rows, "cloud-worker").rung, 2);
});

test("work streams: one issue never goes to two lanes, and an issue with an open MR is taken", () => {
  const rows = workStreams([iss(5, ["codex:offload"]), iss(6, ["brain:offload"])], [{ source_branch: "claude/offload-6", title: "Offload #6: x" }], WS_NOW);
  assert.equal(lane(rows, "codex").ref, "#5");
  assert.equal(lane(rows, "cloud-worker").state, "empty");
});

test("work streams: a fresh or product Codex item stays with Codex; held and failed never stream", () => {
  const rows = workStreams([iss(7, ["codex:offload"], fresh), iss(8, ["codex:offload", "product"]), iss(9, ["brain:offload", "brain:failed"]), iss(10, ["needs-breakdown"])], [], WS_NOW);
  assert.equal(lane(rows, "codex").ref, "#7");
  assert.equal(lane(rows, "cloud-worker").ref, "#10");
  assert.equal(lane(rows, "cloud-worker").mode, "breakdown");
});

test("work streams: an unread board is unknown for every lane, never idle", () => {
  for (const r of workStreams(null, [], WS_NOW)) assert.equal(r.state, "unknown");
  for (const r of workStreams([], null, WS_NOW)) assert.equal(r.state, "unknown");
  const md = renderStreams(workStreams([], [], WS_NOW)).join("\n");
  assert.match(md, /cloud-worker: EMPTY — no unclaimed item on brain:offload → codex:offload → needs-breakdown/);
});

test("laneOfBranch routes stream/<n>-<lane> branches to their lane (#485)", () => {
  assert.equal(laneOfBranch("stream/382-local-codex"), "codex");
  assert.equal(laneOfBranch("stream/256-mac"), "mac");
  assert.equal(laneOfBranch("stream/277-mac-local"), "mac");
  // Any other stream/ suffix, or a malformed stream branch, is never a trusted lane.
  assert.equal(laneOfBranch("stream/9-unknown"), "other");
  assert.equal(laneOfBranch("stream/303-cloud"), "other");
  assert.equal(laneOfBranch("stream/x-mac"), "other");
  assert.equal(laneOfBranch("stream/12-mac-local-extra"), "other");
  assert.equal(laneOfBranch("stream/12-local-codex/sub"), "other");
  assert.equal(laneOfBranch("stream/-mac"), "other");
  // The existing prefixes are unchanged.
  assert.equal(laneOfBranch("codex/296-cli-validation"), "codex");
  assert.equal(laneOfBranch("claude/offload-485"), "cloud-worker");
});

test("issueOfBranch reads stream/<n>-<lane> branches, so 3c and 3d stop skipping stream MRs (#484)", () => {
  assert.equal(issueOfBranch("stream/382-local-codex"), 382);
  assert.equal(issueOfBranch("stream/277-mac-local"), 277);
  assert.equal(issueOfBranch("stream/256-mac"), 256);
  assert.equal(issueOfBranch("stream/x-mac"), null);
  // Malformed stream names name no issue (fail closed): no lane, no number, a sub-path, a bare number.
  for (const b of ["stream/-mac", "stream/382", "stream/382-", "stream/382-local-codex/sub", "stream/382-Mac", "streams/382-mac", "stream/382_mac"]) {
    assert.equal(issueOfBranch(b), null, b);
  }
  // The lane forms already read are unchanged.
  assert.equal(issueOfBranch("claude/offload-351"), 351);
  assert.equal(issueOfBranch("claude/227-proof-reason"), 227);
  assert.equal(issueOfBranch("codex/296-cli-validation"), 296);
  assert.equal(issueOfBranch("brain/job-3baa6718f8374c3a"), null);
});

test("findWork: a stream MR without Closes #N is closes-missing for its lane; with it, nothing; a merged stream MR is done-open (#484)", () => {
  const w = findWork({ now: NOW,
    openIssues: [{ iid: 365, title: "board counts", labels: ["lane:local-codex"] }],
    openMrs: [
      { iid: 297, title: "Draft: Desktop: add percentage formatter (#382)", source_branch: "stream/382-local-codex", description: "Draft (#382)" },
      { iid: 363, title: "Draft: board counts (#365)", source_branch: "stream/365-mac", description: "Board counts.\n\nCloses #365" },
      { iid: 370, title: "malformed", source_branch: "stream/x-mac", description: "nothing" },
    ],
    recentMrs: [{ iid: 371, state: "merged", source_branch: "stream/365-mac" }, { iid: 372, state: "merged", source_branch: "stream/x-mac" }],
  }, classifyDiff);
  const missing = w.filter((x) => x.source === "closes-missing");
  assert.deepEqual(missing.map((x) => x.ref), ["!297"]);
  assert.equal(missing[0].suggestedLane, "codex");
  assert.match(missing[0].reason, /Closes #382/);
  const done = w.filter((x) => x.source === "done-open");
  assert.deepEqual(done.map((x) => x.ref), ["#365"]);
  assert.match(done[0].reason, /!371 merged/);
});

test("duplicate-mr: of two open MRs naming the same issue, the older one is flagged for Second", () => {
  const w = findWork({ now: NOW, openMrs: [
    { iid: 206, title: "CLI", draft: true, source_branch: "codex/296-cli-validation", updated_at: "2026-12-11T23:47:00Z", description: "Closes #296" },
    { iid: 364, title: "CLI", source_branch: "stream/296-mac", updated_at: "2026-12-20T11:48:00Z", description: "Closes #296" },
    { iid: 347, title: "mcp", source_branch: "stream/425-mac", description: "Closes #425" },
    { iid: 348, title: "mcp", source_branch: "stream/425-mac-local", updated_at: "2026-12-19T19:10:00Z", description: "Closes #425" },
    { iid: 383, title: "lat", source_branch: "claude/offload-527", updated_at: "2026-12-20T11:24:00Z", description: "Closes #527" },
    { iid: 9, title: "job", source_branch: "brain/job-3baa6718f8374c3a" },
  ] }, classifyDiff).filter((x) => x.source === "duplicate-mr");
  assert.deepEqual(w.map((x) => x.ref), ["!206", "!347"]);
  assert.match(w[0].reason, /#296\b.*!364/);
  for (const x of w) { assert.equal(x.suggestedLane, "second"); assert.equal(x.priority, 2); }
});

test("duplicate-mr: an unparseable updated_at counts as older; a tie flags the lower iid; three MRs flag two", () => {
  const dup = (openMrs) => findWork({ now: NOW, openMrs }, classifyDiff).filter((x) => x.source === "duplicate-mr").map((x) => x.ref);
  assert.deepEqual(dup([
    { iid: 10, source_branch: "codex/50-a", updated_at: "not a date" },
    { iid: 5, source_branch: "stream/50-mac", updated_at: "2026-12-01T00:00:00Z" },
  ]), ["!10"]);
  assert.deepEqual(dup([
    { iid: 21, source_branch: "codex/60-a", updated_at: "2026-12-10T00:00:00Z" },
    { iid: 20, source_branch: "stream/60-mac", updated_at: "2026-12-10T00:00:00Z" },
  ]), ["!20"]);
  assert.deepEqual(dup([
    { iid: 31, source_branch: "codex/70-a", updated_at: "2026-12-01T00:00:00Z" },
    { iid: 32, source_branch: "stream/70-mac", updated_at: "2026-12-12T00:00:00Z" },
    { iid: 33, source_branch: "claude/offload-70", updated_at: "2026-12-05T00:00:00Z" },
  ]), ["!31", "!33"]);
  // One MR per issue, and branches that name no issue, are never duplicates.
  assert.deepEqual(dup([
    { iid: 40, source_branch: "codex/80-a", updated_at: "2026-12-01T00:00:00Z" },
    { iid: 41, source_branch: "brain/job-aaaa", updated_at: "2026-12-01T00:00:00Z" },
    { iid: 42, source_branch: "brain/job-bbbb", updated_at: "2026-12-02T00:00:00Z" },
  ]), []);
});

const at = (i) => new Date(Date.UTC(2026, 10, 1) + i * 60000).toISOString();
const issue = (iid) => ({ iid, title: `issue ${iid}`, labels: [], description: "", created_at: at(iid) });
const after = (rows, time) => rows.filter((r) => time === null || r.created_at >= time).slice(0, 100);

test("every open issue is read, also when one closes between two reads", async () => {
  const board = Array.from({ length: 330 }, (_, i) => issue(i + 1));
  assert.deepEqual(await readAll(async (time) => after(board, time)), board);
  let open = board.slice(0, 250), reads = 0;
  const got = await readAll(async (time) => { if (reads++ === 1) open = open.filter((r) => r.iid !== 5); return after(open, time); });
  assert.deepEqual(open.filter((r) => !got.some((g) => g.iid === r.iid)), [], "no open issue is missed");
});

test("a list that could not be read to its end is unknown, not cut short", async () => {
  const board = Array.from({ length: 330 }, (_, i) => issue(i + 1));
  let reads = 0;
  assert.equal(await readAll(async (time) => (reads++ === 2 ? null : after(board, time))), null);
  assert.equal(await readAll(async (time) => after(board, time), { maxReads: 2 }), null);
  const sameTime = Array.from({ length: 150 }, (_, i) => ({ iid: i, created_at: at(0) }));
  let calls = 0;
  assert.equal(await readAll(async (time) => { calls++; return after(sameTime, time); }), null);
  assert.equal(calls, 2, "it stops at once when a read brings nothing new");
});

test("a merge request is red only when its newest passed or failed pipeline failed", () => {
  const mr = { iid: 7, source_branch: "stream/7" }, own = "refs/merge-requests/7/head";
  const p = (id, ref = "stream/7") => ({ id, ref });
  assert.equal(isRed(mr, [p(10)], [p(11)]), false);
  assert.equal(isRed(mr, [p(30), p(10)], [p(20)]), true, "the newest failure counts, whatever the order");
  assert.equal(isRed(mr, [p(10), p(30)], [p(20)]), true);
  assert.equal(isRed(mr, [p(10)], [p(11, own)]), false, "its branch and its own ref are one merge request");
  assert.equal(isRed(mr, [p(12, own)], [p(11)]), true);
  assert.equal(isRed(mr, [p(10, own)], [p(11)]), true, "a one-job branch pass never clears a failed full pipeline");
  assert.equal(isRed(mr, [p(undefined)], [p(11)]), true, "a failure without an id stays");
  assert.equal(isRed(mr, [p(10)], [p(undefined)]), true, "a pass without an id clears nothing");
  assert.equal(isRed(mr, [p(12, "other")], []), false);
  assert.equal(isRed(mr, [p(10)], null), true, "an unread list never clears a failure");
});

/** Runs commander-cycle against a stand-in for GitLab: `count` open issues, the last one for codex, and one
 *  merge request whose failure was followed by a pass. */
function runCycle(count, sameTime = false) {
  const out = mkdtempSync(join(tmpdir(), "commander-"));
  const fake = `
    const at = (i) => new Date(Date.UTC(2026, 10, 1) + (${sameTime} ? 0 : i) * 60000).toISOString();
    const board = Array.from({ length: ${count} }, (_, i) => ({ iid: 1000 + i, title: "t", labels: i === ${count - 1} ? ["codex:offload"] : [], description: "", created_at: at(i), updated_at: at(i) }));
    const mr = { iid: 7, title: "m", source_branch: "claude/repaired", draft: false, sha: "a".repeat(40), updated_at: at(1), detailed_merge_status: "mergeable" };
    globalThis.fetch = async (url) => {
      const u = new URL(url), path = u.pathname.split("/89699548")[1], q = (k) => u.searchParams.get(k);
      const page = () => (q("sort") === "asc" ? board : [...board].reverse()).filter((r) => !q("created_after") || r.created_at >= q("created_after")).slice(0, 100);
      const rows = path === "/issues" && q("state") === "opened" ? page()
        : path === "/merge_requests" && q("state") === "opened" ? [mr]
        : path === "/pipelines" ? [{ id: q("status") === "failed" ? 10 : 11, ref: mr.source_branch }]
        : path.startsWith("/issues/") || path.startsWith("/repository/") ? {} : [];
      return { ok: true, json: async () => rows };
    };`;
  const script = join(resolve(dirname(fileURLToPath(import.meta.url)), "../.."), "scripts/commander-cycle.mjs");
  try {
    const r = spawnSync(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(fake)}`, script, "--out", out],
      { encoding: "utf8", timeout: 60000, env: { ...process.env, GITLAB_TOKEN: "test", COMMANDER_GAP_MS: "0", COMMANDER_PROJECT: "89699548" } });
    return { ...r, state: JSON.parse(readFileSync(join(out, "commander-state.json"), "utf8")) };
  } finally { rmSync(out, { recursive: true, force: true }); }
}

test("commander-cycle reads the whole board and does not call a repaired merge request red", () => {
  const r = runCycle(330);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.state.selfHeal, []);
  assert.match(JSON.stringify(r.state.streams), /1329/, "the 330th issue reaches the work streams");
  assert.match(r.stdout, /330 open issues read/);
});

test("commander-cycle reports a board it could not read to its end, and exits 2", () => {
  const r = runCycle(150, true);
  assert.equal(r.status, 2);
  assert.deepEqual(r.state.readFailures, ["/issues: the list of open issues did not end"]);
});

test("paths-incomplete: a ticket whose declared paths cannot pass preflight is flagged", () => {
  const flag = (description, labels = ["brain:offload"]) =>
    findWork({ now: NOW, openIssues: [{ iid: 507, title: "note", labels, description }] }, classifyDiff)
      .filter((x) => x.source === "paths-incomplete");
  const section = (...rows) => `## Declared paths\n${rows.join("\n")}\n\n## Check that proves it\n- x`;
  const doc = "- `docs/research/PUCK.md` (new)";

  const [hit, ...rest] = flag(section(doc));
  assert.equal(rest.length, 0);
  assert.match(hit.reason, /docs\/research\/PUCK\.md.*docs\/INDEX\.md/);
  assert.equal(hit.ref, "#507");
  assert.equal(hit.suggestedLane, "second");
  for (const index of ["docs/INDEX.md", "README.md"]) assert.deepEqual(flag(section(doc, `- \`${index}\``)), []);
  // Named elsewhere in the ticket is not declared.
  assert.equal(flag(`${section(doc)}\nSee \`docs/INDEX.md\`.`).length, 1);
  assert.equal(flag(`**Declared paths:** \`docs/a.md\` (new)\n\n**Check.** \`README.md\``).length, 1);

  assert.match(flag(section("- `scripts/x.test.mjs` (new)"))[0].reason, /scripts\/x\.test\.mjs.*scripts\/lib\//);
  assert.deepEqual(flag(section("- `scripts/lib/x.test.mjs` (new)")), []);
  // "(new)" belongs to the path just before it, and only the section counts.
  assert.deepEqual(flag(section("- `docs/a.md`, `lib/b.ts` (new)")), []);
  assert.deepEqual(flag("A new `docs/a.md` (new) is wanted.\n## Declared paths\n- `lib/b.ts`"), []);
  assert.deepEqual(flag(section(doc), ["lane:second"]), []);
  for (const label of ["brain:ready", "brain:next", "codex:offload"]) assert.equal(flag(section(doc), [label]).length, 1);
});
