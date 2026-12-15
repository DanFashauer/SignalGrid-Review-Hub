// commander-core.test.mjs — the commander core: the brain stays in control, unknown stays unknown, and an
// owner-gated item is never proposed to an autonomous lane. `node --test scripts/lib/commander-core.test.mjs`
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildState, declaredPaths, findWork, laneOfBranch, learn, needsMac, outDirRefusal, parseBoard, renderMarkdown } from "./commander-core.mjs";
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

test("live lane labels (mac-local, cloud:build, brain:failed, claimed:second) are not 'untriaged'", () => {
  const extra = ["mac-local", "cloud:build", "brain:failed", "claimed:second"].map((l, i) => ({ iid: 400 + i, title: l, labels: [l], created_at: "2026-12-03T00:00:00Z" }));
  const w = findWork(snap({ openIssues: [...snap().openIssues, ...extra] }), classifyDiff);
  assert.deepEqual(w.filter((x) => x.source === "untriaged").map((x) => x.ref), ["#302"]);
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
