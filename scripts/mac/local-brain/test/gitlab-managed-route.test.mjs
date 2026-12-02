import assert from "node:assert/strict";
import test from "node:test";
import * as runner from "../route-runner.mjs";
import { loadRoutingTable } from "../../../lib/task-route.mjs";
import { createGitLabIssueReader } from "../../../lib/gitlab-issue-reader.mjs";
import { refName } from "../../../work-queue.mjs";
import { controlledRoute } from "./route-runner-fixture.mjs";

let gitLab;
try { gitLab = await import("../../../lib/gitlab-queue-forge.mjs"); }
catch (error) { if (error.code !== "ERR_MODULE_NOT_FOUND") throw error; }

const project = { id: 101, url: "https://gitlab.com/route-fixtures/hub" };
const base = "SignalGrid_Alpha";
const startingHead = "a".repeat(40);
const tree = "b".repeat(40);
const date = "2026-12-01T12:00:00.000Z";
const taskId = "gitlab-issue:101:7";
const claimRef = "refs/" + refName(taskId);

function fixture({ stopAfterDecision = true, advanceBaseOnClaimRead = false, advanceBaseOnCommit = false,
  labels = ["brain:ready"] } = {}) {
  assert.equal(typeof runner.runGitLabNext, "function", "managed GitLab entry must exist");
  assert.equal(typeof gitLab?.createGitLabQueueForge, "function", "GitLab claim adapter must exist");
  let serial = 0;
  const mainRef = "refs/heads/" + base;
  const refs = new Map([[mainRef, startingHead]]);
  const commits = new Map([[startingHead, { sha: startingHead, tree, message: "fixture base",
    parents: [], date, clock: "client" }]]);
  commits.set("e".repeat(40), { sha: "e".repeat(40), tree, message: "fixture base advanced",
    parents: [startingHead], date, clock: "client" });
  const wrap = (row) => ({ project, ...row });
  const write = ({ ref, expectedSha = null, sha }) => {
    const actualSha = refs.get(ref) ?? null;
    if (actualSha !== expectedSha) return wrap({ outcome: "conflict", ref, expectedSha, actualSha });
    refs.set(ref, sha);
    return wrap({ outcome: "applied", ref, expectedSha, sha });
  };
  const forge = gitLab.createGitLabQueueForge({ project, base, primitives: {
    readRef: ({ ref }) => {
      if (advanceBaseOnClaimRead && ref === claimRef) refs.set(mainRef, "e".repeat(40));
      return wrap(refs.has(ref) ? { ref, state: "present", sha: refs.get(ref) } : { ref, state: "absent" });
    },
    readCommit: ({ sha }) => wrap(commits.get(sha)),
    createCommit: ({ tree: commitTree, parents, message }) => {
      if (advanceBaseOnCommit) refs.set(mainRef, "e".repeat(40));
      const sha = (++serial).toString(16).padStart(40, "0");
      const row = { sha, tree: commitTree, parents, message, date, clock: "server" };
      commits.set(sha, row);
      return wrap(row);
    },
    createRef: write,
    compareAndSwapRef: write,
  } });
  const issue = { id: 702, iid: 7, project_id: project.id, web_url: project.url + "/-/issues/7", issue_type: "issue",
    state: "opened", confidential: false, labels: [...labels], updated_at: date, title: "Fixture", description: null };
  const task = { id: taskId, kind: "docs-restamp", status: "queued", priority: 1, scope: "docs", dependencies: [],
    privacy: "public", gitLabOrigin: runner.gitLabIssueOrigin(project, issue) };
  const called = [];
  const executors = {
    "local-llm": (request) => {
      called.push(request);
      return { ok: true, head: request.head, model: "bonsai", effort: request.pass.effort, source: request.source,
        plan: "Fixture plan.", changedFiles: [] };
    },
    "cloud-build": (request) => {
      called.push(request);
      return { ok: true, provider: "claude", head: "c".repeat(40), model: request.pass.claudeModel, effort: request.pass.effort };
    },
    "local-claude": (request) => {
      called.push(request);
      return { ok: true, head: request.head, model: request.pass.model, effort: request.pass.effort, findings: [] };
    },
    "local-codex": (request) => {
      called.push(request);
      return { ok: true, head: request.head, effort: request.pass.effort, findingsAnswered: [], openFindings: [],
        proof: { command: "node scripts/preflight.mjs", exitCode: 0, tests: 1, pass: 1, fail: 0, skipped: 0,
          changedFiles: ["docs/example.md"] } };
    },
    "cloud-final": (request) => {
      called.push(request);
      return { ok: true, head: request.head, provider: "claude", model: request.pass.claudeModel, effort: request.pass.effort,
        deliveredRef: "codex/gitlab-review@" + request.head };
    },
  };
  const options = controlledRoute({ tasks: [task], scope: "docs", table: loadRoutingTable(), head: startingHead,
    executors,
  }, { forge, beforeUnit: (request, evidence) => !stopAfterDecision || request.planning || request.unit === "decision" ? evidence : null });
  const api = `https://gitlab.com/api/v4/projects/${project.id}`;
  const reader = createGitLabIssueReader({ project, base, head: startingHead, get: ({ url }) => {
    if (url === `${api}/issues/${issue.iid}`) return { status: 200, url, body: JSON.stringify(issue) };
    assert.equal(url, `${api}/repository/branches/${base}`);
    return { status: 200, url, body: JSON.stringify({ name: base, commit: { id: refs.get(mainRef) },
      protected: true, web_url: `${project.url}/-/tree/${base}` }) };
  } });
  delete options.tasks;
  return { issue, task, refs, called, commits, options: { ...options, project, base, task, ...reader,
    fit: () => ({ fits: true, why: "fixture fit" }), localLlmAvailable: true } };
}

test("a bound GitLab issue enters the existing durable route and retains its one completed decision", () => {
  const f = fixture();
  const result = runner.runGitLabNext(f.options);
  assert.equal(f.called.length, 1, JSON.stringify(result));
  assert.equal(f.called[0].source.repository, project.url);
  const tip = f.options.continuation.forge.read(refName(taskId));
  assert.equal(tip.sha, f.refs.get(claimRef));
  assert.equal(JSON.parse(tip.message).route.job.checkpoints[0].type, "decision");
  assert.equal(result.status, "hand");
});

for (const label of ["brain:hold", "owner:hold", "owner:reserved"]) {
  test(`a ready GitLab issue marked ${label} creates no claim and dispatches nothing`, () => {
    const f = fixture({ labels: ["brain:ready", label] });
    const initialSize = f.commits.size;
    const result = runner.runGitLabNext(f.options);
    assert.equal(f.called.length, 0, "a hold or reservation must prevent executor dispatch");
    assert.equal(f.refs.has(claimRef), false, "a held issue must not acquire a claim ref");
    assert.equal(f.commits.size, initialSize, "refusal must precede claim commit issuance");
    assert.equal(result.status, "hand");
  });

  test(`a GitLab issue marked ${label} during admission creates no claim and dispatches nothing`, () => {
    const f = fixture();
    const initialSize = f.commits.size;
    let observations = 0;
    const result = runner.runGitLabNext({ ...f.options, beforeUnit: (request) => {
      const evidence = f.options.beforeUnit(request);
      if (++observations === 1) f.issue.labels.push(label);
      return evidence;
    } });
    assert.equal(observations, 1, "the label changes in the actual admission callback");
    assert.equal(f.called.length, 0);
    assert.equal(f.refs.has(claimRef), false);
    assert.equal(f.commits.size, initialSize);
    assert.equal(result.status, "hand");
  });
}

test("stale or confidential issues, an unauthorized scope, and a missing GitLab forge create no claim", () => {
  const variants = [
    f => ({ ...f.options, readIssue: () => ({ ...f.issue, description: "changed" }) }),
    f => ({ ...f.options, readIssue: () => ({ ...f.issue, confidential: true }) }),
    f => ({ ...f.options, readIssue: () => ({ ...f.issue, labels: ["brain:ready", "cloud:build"] }) }),
    f => ({ ...f.options, task: { ...f.task, privacy: "private" } }),
    f => ({ ...f.options, readBase: () => ({ name: base, commit: { id: startingHead }, protected: false }) }),
    f => ({ ...f.options, task: { ...f.task, id: "issue:7" } }),
    f => ({ ...f.options, scope: "scripts" }),
    f => ({ ...f.options, table: null }),
    f => ({ ...f.options, fit: undefined }),
    f => ({ ...f.options, continuation: { ...f.options.continuation, forge: { ...f.options.continuation.forge } } }),
  ];
  for (const variant of variants) {
    const f = fixture();
    assert.equal(runner.runGitLabNext(variant(f)).status, "hand");
    assert.equal(f.called.length, 0);
    assert.equal(f.refs.has(claimRef), false);
  }
});

test("the same GitLab claim carries all five units, and settled handoff readback runs none again", () => {
  const f = fixture({ stopAfterDecision: false });
  const result = runner.runGitLabNext(f.options);
  assert.equal(result.status, "handed-to-cloud", result.why);
  assert.equal(f.called.length, 5);
  assert.deepEqual(f.called.map((request) => [request.pass.lane, request.head]), [
    ["local-llm", startingHead], ["cloud-build", startingHead], ["local-claude", "c".repeat(40)],
    ["local-codex", "c".repeat(40)], ["cloud-final", "c".repeat(40)],
  ]);
  const resumed = runner.runGitLabNext({ ...f.options, continuation: {
    ...f.options.continuation, taskId, expectedClaimSha: result.claimSha,
  } });
  assert.deepEqual(resumed, result);
  assert.equal(f.called.length, 5);
  assert.equal(f.refs.get(claimRef), result.claimSha);
});

test("an issue revision or base change before admission prevents dispatch", () => {
  for (const swapBase of [false, true]) {
    const f = fixture();
    let reads = 0;
    const result = runner.runGitLabNext({ ...f.options, readIssue: () => {
      if (++reads < 2) return f.issue;
      if (swapBase) { f.refs.set("refs/heads/" + base, "e".repeat(40)); return f.issue; }
      return { ...f.issue, labels: ["brain:ready", "brain:attempt-3"] };
    } });
    assert.equal(result.status, "hand");
    assert.equal(f.called.length, 0);
    assert.equal(f.refs.has(claimRef), false);
  }
});

test("a base that moves during the actual admission callback cannot dispatch a decision", () => {
  const f = fixture();
  const result = runner.runGitLabNext({ ...f.options, beforeUnit: (request) => {
    const evidence = f.options.beforeUnit(request);
    if (!request.planning) f.refs.set("refs/heads/" + base, "e".repeat(40));
    return evidence;
  } });
  assert.equal(result.status, "hand");
  assert.equal(f.called.length, 0);
  const entry = JSON.parse(f.options.continuation.forge.read(refName(taskId)).message).route;
  assert.equal(entry.attempt, null);
  assert.deepEqual(entry.job.checkpoints, []);
});

test("a base change at claim creation leaves no claim or claim commit for the old plan", () => {
  const f = fixture({ advanceBaseOnClaimRead: true });
  const priorCommits = [...f.commits.keys()];
  const result = runner.runGitLabNext(f.options);
  assert.equal(result.status, "hand");
  assert.equal(result.reasonCode, "route_base_changed");
  assert.equal(f.refs.get("refs/heads/" + base), "e".repeat(40));
  assert.equal(f.refs.has(claimRef), false);
  assert.deepEqual([...f.commits.keys()], priorCommits);
  assert.equal(f.called.length, 0);
});

test("a base change during commit issuance leaves the old plan without a claim ref", () => {
  const f = fixture({ advanceBaseOnCommit: true });
  const initialSize = f.commits.size;
  const result = runner.runGitLabNext(f.options);
  assert.equal(result.status, "hand");
  assert.equal(f.refs.get("refs/heads/" + base), "e".repeat(40));
  assert.equal(f.called.length, 0);
  assert.equal(f.refs.has(claimRef), false, "the stale plan must not leave a claim ref");
  assert.equal(f.commits.size, initialSize + 1, "fixture changed base during the actual commit call");
  assert.equal(result.reasonCode, "route_base_changed");
});
