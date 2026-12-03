import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { claim, move, parseClaim, refName } from "../../../work-queue.mjs";
import { createGitLabClaimWriter } from "../../../lib/gitlab-claim-writer.mjs";
import { makeGitLabClaimIssuance } from "../../../lib/gitlab-claim-issuance.mjs";
import { scratchGit, scratchGitOk } from "../../../lib/scratch-git.mjs";

const project = { id: 101, url: "https://gitlab.com/fixture/review-hub" };
const base = "main";
const taskId = "gitlab-issue:101:7";
const fullClaimRef = `refs/${refName(taskId)}`;
const date = "2026-12-02T12:00:00.000Z";
const token = "fixture-owner-token";
const zero = "0".repeat(40);
function hasPending(journalDir) {
  const names = readdirSync(journalDir);
  return names.some((name) => name.endsWith(".intent.json")
    && !names.includes(name.replace(/\.intent\.json$/, ".closed.json")));
}


function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "sg-gitlab-writer-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  scratchGitOk(directory, ["init", "--bare", "-q"]);
  const tree = scratchGitOk(directory, ["mktree"], { input: "" });
  const stamp = { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  const commit = (message, parent) => scratchGitOk(directory, [
    "commit-tree", tree, ...(parent ? ["-p", parent] : []), "-F", "-",
  ], { env: stamp, input: message });
  // Keep the raw message bytes, including the absence of a trailing newline.
  const raw = (sha) => Buffer.from(scratchGit(directory, ["cat-file", "commit", sha]).stdout);
  const initial = commit("fixture base");
  scratchGitOk(directory, ["update-ref", "refs/heads/main", initial, zero]);
  const stateDir = realpathSync(join(directory));
  const journalDir = join(stateDir, "claim-journal");
  mkdirSync(journalDir, { mode: 0o700 });
  const receiptPath = (sha) => join(directory, `receipt-${sha}.json`);
  const calls = { issue: [], push: [] };
  const transport = {
    readRef(request) {
      const result = scratchGit(directory, ["show-ref", "--verify", "--hash", request.ref]);
      if (result.status === 0) return { ...request, state: "present", sha: result.stdout.trim() };
      // This is a direct read of the local ref database in the fixture.
      assert.match(result.stderr, /not a valid ref/);
      return { ...request, state: "absent" };
    },
    readCommit(request) {
      assert.equal(request.sha, initial);
      return { ...request, tree, parents: [], message: "fixture base", date, clock: "server" };
    },
    issueCommit(intent) {
      calls.issue.push(intent);
      const sha = commit(intent.message, intent.parent);
      const name = intent.request.body.branch;
      scratchGitOk(directory, ["update-ref", `refs/heads/${name}`, sha, zero]);
      const evidence = {
        request: intent.request,
        response: { status: 201, url: intent.request.url, body: {
          id: sha, parent_ids: [intent.parent], message: intent.message,
          committed_date: date, created_at: date, web_url: `${project.url}/-/commit/${sha}`,
        } },
        branch: { name, commit: { id: sha }, web_url: `${project.url}/-/tree/${name}` },
        commitObject: raw(sha),
        parentObject: raw(intent.parent),
      };
      writeFileSync(receiptPath(sha), JSON.stringify({ intent, evidence }), { flag: "wx", mode: 0o400 });
      return sha;
    },
    readIssuance({ sha }) {
      try {
        const receipt = JSON.parse(readFileSync(receiptPath(sha), "utf8"));
        receipt.evidence.commitObject = Buffer.from(receipt.evidence.commitObject);
        receipt.evidence.parentObject = Buffer.from(receipt.evidence.parentObject);
        return receipt;
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
    },
    pushExactTip(request) {
      calls.push.push(request);
      scratchGitOk(directory, ["update-ref", request.ref, request.sha, request.expectedSha ?? zero]);
    },
  };
  const writer = (overrides = {}) => createGitLabClaimWriter({ project, base, stateDir: journalDir, transport: { ...transport, ...overrides } });
  const take = (forge) => claim({ forge, tasks: [{ id: taskId }], taskId, lane: "mac-brain", token, expectedBase: initial,
    now: Date.parse(date) });
  return { writer, take, transport, calls, initial, tree, commit, directory, journalDir };
}

test("the ordinary queue creates, reopens, and releases a claim through the writer", (t) => {
  const f = fixture(t);
  const first = f.take(f.writer());
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(f.calls.push[0].expectedSha, null);
  assert.equal(f.calls.push[0].ref, fullClaimRef);
  const reopened = f.writer();
  assert.equal(reopened.read(refName(taskId)).date, date);
  const released = move({ forge: reopened, lane: "mac-brain", token, taskId, state: "released", now: Date.parse(date) });
  assert.equal(released.ok, true, JSON.stringify(released));
  assert.equal(f.calls.push[1].expectedSha, first.claimSha);
  assert.equal(f.calls.push[1].sha, released.claimSha);
  assert.equal(f.calls.issue[0].parent, f.initial);
  assert.equal(f.calls.issue[1].parent, first.claimSha);
});

test("a weak creation receipt cannot authorize a claim", (t) => {
  const f = fixture(t);
  const weak = f.writer({ readIssuance(request) {
    const receipt = f.transport.readIssuance(request);
    if (!receipt) return null;
    return { ...receipt, evidence: { ...receipt.evidence, response: { ...receipt.evidence.response, status: 200 } } };
  } });
  assert.equal(f.take(weak).ok, false);
  assert.equal(f.calls.push.length, 0);
});

test("a commit lookup cannot replace a missing creation receipt", (t) => {
  const f = fixture(t);
  const first = f.take(f.writer());
  assert.equal(first.ok, true);
  const noReceipt = f.writer({ readIssuance: () => null, readCommit(request) {
    const receipt = f.transport.readIssuance(request);
    return receipt ? { ...request, tree: receipt.intent.tree, parents: [receipt.intent.parent],
      message: receipt.intent.message, date, clock: "server" } : f.transport.readCommit(request);
  } });
  assert.throws(() => noReceipt.read(refName(taskId)), /server-assigned/);
  assert.equal(f.calls.push.length, 1);
});

test("unknown absence stops before the issuance operation", (t) => {
  const f = fixture(t);
  const writer = f.writer({ readRef(request) {
    return request.ref === fullClaimRef ? { ...request, state: "unknown" } : f.transport.readRef(request);
  } });
  assert.equal(f.take(writer).ok, false);
  assert.deepEqual(f.calls, { issue: [], push: [] });
});

test("a lost ref-write response is settled by original readback without a second push", (t) => {
  const f = fixture(t);
  const writer = f.writer({ pushExactTip(request) {
    f.transport.pushExactTip(request);
    throw new Error("fixture response lost after application");
  } });
  assert.equal(f.take(writer).ok, true);
  assert.equal(f.calls.push.length, 1);
});

test("an atomic competing first claim does not overwrite the winner", (t) => {
  const f = fixture(t);
  const winner = f.commit("concurrent winner", f.initial);
  const writer = f.writer({ pushExactTip(request) {
    scratchGitOk(f.directory, ["update-ref", request.ref, winner, zero]);
    f.transport.pushExactTip(request);
  } });
  assert.equal(f.take(writer).ok, false);
  assert.equal(f.transport.readRef({ project, ref: fullClaimRef }).sha, winner);
  assert.equal(f.calls.push.length, 1);
});

test("a wrong retained issue request cannot become server-clock evidence", (t) => {
  const f = fixture(t);
  const writer = f.writer({ readIssuance(request) {
    const seen = f.transport.readIssuance(request);
    return seen && { ...seen, intent: { ...seen.intent, nonce: "a".repeat(32) } };
  } });
  assert.equal(f.take(writer).ok, false);
  assert.equal(f.calls.push.length, 0);
});

test("ambiguous creation outcome cannot claim another task or repeat the write", (t) => {
  const f = fixture(t);
  let attempted = false;
  const writer = f.writer({
    readRef(request) {
      if (attempted && request.ref === fullClaimRef) return { ...request, state: "unknown" };
      return f.transport.readRef(request);
    },
    pushExactTip(request) {
      attempted = true;
      f.transport.pushExactTip(request);
      throw new Error("fixture response lost and readback unavailable");
    },
  });
  const nextTask = "gitlab-issue:101:8";
  const result = claim({ forge: writer, tasks: [{ id: taskId }, { id: nextTask }], lane: "mac-brain",
    token, now: Date.parse(date) });
  assert.equal(result.ok, false);
  assert.equal(f.calls.issue.length, 1);
  assert.equal(f.calls.push.length, 1);
  assert.equal(f.transport.readRef({ project, ref: `refs/${refName(nextTask)}` }).state, "absent");
});

test("an unknown issuance holds the task across writer instances and new nonces", (t) => {
  const f = fixture(t);
  const writer = f.writer({ issueCommit(intent) {
    f.transport.issueCommit(intent);
    throw new Error("original issuance response lost");
  } });
  assert.equal(f.take(writer).ok, false);
  const next = f.take(f.writer());
  assert.equal(next.ok, false, JSON.stringify(next));
  assert.equal(f.calls.issue.length, 1);
  assert.equal(f.calls.push.length, 0);
  assert.equal(readdirSync(f.journalDir).filter((name) => name.endsWith(".pending.json")).length, 1);
});

test("an unresolved ref update holds the task even when a later writer sees absence", (t) => {
  const f = fixture(t);
  let attempts = 0;
  let recorded;
  let submitted;
  const writer = f.writer({ pushExactTip(request) {
    attempts++;
    submitted = { ref: request.ref, expectedSha: request.expectedSha, sha: request.sha };
    const file = readdirSync(f.journalDir).find((name) => name.endsWith(".ref-intent.json"));
    if (file) recorded = JSON.parse(readFileSync(join(f.journalDir, file), "utf8"));
    throw new Error("original ref update outcome unknown");
  } });
  assert.equal(f.take(writer).ok, false);
  assert.equal(f.transport.readRef({ project, ref: fullClaimRef }).state, "absent");
  const next = f.take(f.writer());
  assert.equal(next.ok, false, JSON.stringify(next));
  assert.equal(attempts, 1);
  assert.deepEqual(recorded, submitted);
  assert.equal(f.calls.issue.length, 1);
  assert.equal(f.calls.push.length, 0);
});

test("a competing writer cannot start issuance while the selected original is live", (t) => {
  const f = fixture(t);
  let competitor;
  const writer = f.writer({ issueCommit(intent) {
    competitor = f.take(f.writer());
    return f.transport.issueCommit(intent);
  } });
  const first = f.take(writer);
  assert.equal(competitor.ok, false, JSON.stringify(competitor));
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(f.calls.issue.length, 1);
  assert.equal(f.calls.push.length, 1);
  const names = readdirSync(f.journalDir);
  assert.equal(hasPending(f.journalDir), false);
  assert.equal(names.filter((name) => name.endsWith(".closed.json")).length, 1);
});

test("the GitLab writer refuses a missing private journal directory", (t) => {
  const f = fixture(t);
  assert.throws(() => createGitLabClaimWriter({ project, base, transport: f.transport }), /journal/i);
  assert.deepEqual(f.calls, { issue: [], push: [] });
});

for (const phase of ["claim", "release"]) {
  test(`the queue's second positive readback closes the durable hold after a transient ${phase} read failure`, (t) => {
    const f = fixture(t);
    let affectNextWrite = phase === "claim";
    let missOneRead = false;
    const forge = f.writer({
      readRef(request) {
        if (request.ref === fullClaimRef && missOneRead) {
          missOneRead = false;
          throw new Error("first post-write ref read failed");
        }
        return f.transport.readRef(request);
      },
      pushExactTip(request) {
        f.transport.pushExactTip(request);
        if (affectNextWrite) {
          affectNextWrite = false;
          missOneRead = true;
        }
      },
    });
    const first = f.take(forge);
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(hasPending(f.journalDir), false);
    affectNextWrite = phase === "release";
    const release = move({ forge, lane: "mac-brain", token, taskId, state: "released", now: Date.parse(date) });
    assert.equal(release.ok, true, JSON.stringify(release));
    assert.equal(hasPending(f.journalDir), false);
    assert.equal(f.calls.push.length, 2);
  });
}

test("a restarted writer recovers a verified original claim without issuing or pushing it again", (t) => {
  const f = fixture(t);
  let pushed = false;
  const original = f.writer({
    readRef(request) {
      if (pushed && request.ref === fullClaimRef) throw new Error("original readback unavailable");
      return f.transport.readRef(request);
    },
    pushExactTip(request) {
      f.transport.pushExactTip(request);
      pushed = true;
      throw new Error("original push reply lost");
    },
  });
  assert.equal(f.take(original).ok, false);
  assert.equal(f.calls.issue.length, 1);
  assert.equal(f.calls.push.length, 1);
  const restarted = f.writer();
  const recovered = restarted.read(refName(taskId));
  assert.equal(recovered.sha, f.calls.push[0].sha);
  assert.equal(f.calls.issue.length, 1);
  assert.equal(f.calls.push.length, 1);
  const release = move({ forge: restarted, lane: "mac-brain", token, taskId, state: "released", now: Date.parse(date) });
  assert.equal(release.ok, true, JSON.stringify(release));
  assert.equal(f.calls.issue.length, 2);
  assert.equal(f.calls.push.length, 2);
});

test("a second reader can close the exact update while the original writer is still finishing", (t) => {
  const f = fixture(t);
  const observer = f.writer();
  let observed;
  const original = f.writer({ pushExactTip(request) {
    f.transport.pushExactTip(request);
    observed = observer.read(refName(taskId));
  } });
  const result = f.take(original);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(observed.sha, result.claimSha);
  assert.equal(f.calls.push.length, 1);
  assert.equal(readdirSync(f.journalDir).filter((name) => name.endsWith(".closed.json")).length, 1);
});

test("a positive ref read without its authenticated issuance leaves the original operation held", (t) => {
  const f = fixture(t);
  let pushed = false;
  const original = f.writer({
    readRef(request) {
      if (pushed && request.ref === fullClaimRef) throw new Error("original readback unavailable");
      return f.transport.readRef(request);
    },
    pushExactTip(request) {
      f.transport.pushExactTip(request);
      pushed = true;
      throw new Error("original push reply lost");
    },
  });
  assert.equal(f.take(original).ok, false);
  assert.throws(() => f.writer({ readIssuance: () => null }).read(refName(taskId)));
  assert.equal(readdirSync(f.journalDir).filter((name) => name.endsWith(".closed.json")).length, 0);
  assert.equal(f.calls.issue.length, 1);
  assert.equal(f.calls.push.length, 1);
});

function seededFixture(f, generation = "g1") {
  const namespace = "signalgrid-claim-slots";
  const manifest = { schema: "signalgrid-claim-slot-reference/v1", project, namespace, generation,
    workId: taskId, attemptId: "fixture-original", sourceSha: f.initial, state: "vacant" };
  const manifestBytes = Buffer.from(JSON.stringify(manifest));
  const digest = value => createHash("sha256").update(value).digest("hex");
  const seedSha = f.commit("fixture vacant " + generation, f.initial);
  const ref = `refs/heads/${namespace}/${generation}/${Buffer.from(taskId).toString("hex")}`;
  scratchGitOk(f.directory, ["update-ref", ref, seedSha, zero]);
  const seededSlot = { namespace, generation, workId: taskId, attemptId: manifest.attemptId,
    sourceSha: f.initial, seedSha, seedTree: f.tree, manifestSha256: digest(manifestBytes),
    taskSha256: digest(JSON.stringify({ id: taskId })), historySha256: digest("fixture fresh history"), writerId: "fixture-writer" };
  const transport = {
    ...f.transport,
    readCommit(request) {
      if (request.sha === seedSha) return { ...request, tree: f.tree, parents: [f.initial], message: "fixture vacant " + generation,
        date, clock: "client" };
      return f.transport.readCommit(request);
    },
    observeClaimSlot({ tip }) {
      const branch = { status: 200, ref, sha: tip, protected: true };
      return { project, status: 200, visibility: "private", branchBefore: branch, branchAfter: { ...branch },
        policy: { complete: true, ref, allEffectiveMatchingRules: [{ allowForcePush: false, writerIds: [seededSlot.writerId] }] },
        history: { state: "fresh", digest: seededSlot.historySha256, workId: taskId,
          attemptId: seededSlot.attemptId, ref, legacyRef: fullClaimRef },
        manifest: { status: 200, commitSha: seedSha, path: "claim-slot.json", raw: manifestBytes } };
    },
  };
  const writer = (overrides = {}) => createGitLabClaimWriter({
    project, base, seededSlot, stateDir: f.journalDir, transport: { ...transport, ...overrides },
  });
  return { writer, ref, seedSha };
}

test("a positive seed issues a direct child, records its physical ref, and remains update-only", (t) => {
  const f = fixture(t);
  const slot = seededFixture(f);
  const forge = slot.writer();
  const result = f.take(forge);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.throws(() => forge.createRef(refName(taskId), result.claimSha), /update-only/);
  assert.equal(f.calls.push.length, 1);
  const [request] = f.calls.push;
  assert.deepEqual(request, { projectUrl: project.url, taskId, ref: slot.ref,
    expectedSha: slot.seedSha, sha: result.claimSha });
  assert.equal(f.calls.issue[0].parent, slot.seedSha);
  assert.equal(f.calls.issue[0].tree, f.tree);
  const path = readdirSync(f.journalDir).find(name => name.endsWith(".pending.json"));
  assert.equal(JSON.parse(readFileSync(join(f.journalDir, path), "utf8")).ref, slot.ref);
  assert.equal(f.transport.readRef({ project, ref: fullClaimRef }).state, "absent");
  assert.equal(slot.writer().read(refName(taskId)).sha, result.claimSha);
});

test("a seeded writer refuses absent selected branches without calling issuance or push", (t) => {
  const f = fixture(t);
  const slot = seededFixture(f);
  const writer = slot.writer({ readRef(request) {
    return request.ref === slot.ref ? { ...request, state: "absent" } : f.transport.readRef(request);
  } });
  assert.equal(f.take(writer).ok, false);
  assert.deepEqual(f.calls, { issue: [], push: [] });
});

test("the same journal fences a lost seeded update from legacy and another generation", (t) => {
  const f = fixture(t);
  const original = seededFixture(f);
  const other = seededFixture(f, "g2");
  let hidden = false;
  const writer = original.writer({
    readRef(request) {
      if (hidden && request.ref === original.ref) return { ...request, state: "unknown" };
      return f.transport.readRef(request);
    },
    pushExactTip(request) {
      f.transport.pushExactTip(request);
      hidden = true;
      throw new Error("fixture lost response");
    },
  });
  assert.equal(f.take(writer).ok, false);
  assert.equal(hasPending(f.journalDir), true);
  assert.equal(f.take(f.writer()).ok, false);
  assert.equal(f.take(other.writer()).ok, false);
  const sha = f.calls.push[0].sha;
  assert.equal(original.writer().read(refName(taskId)).sha, sha);
  assert.equal(hasPending(f.journalDir), false);
  assert.equal(f.take(f.writer()).ok, false);
  assert.equal(f.take(other.writer()).ok, false);
  assert.equal(f.calls.issue.length, 1);
  assert.equal(f.calls.push.length, 1);
});

test("the original legacy journal holds a later seeded selection before issuance", (t) => {
  const f = fixture(t);
  const slot = seededFixture(f);
  const original = f.writer({ issueCommit(intent) {
    f.transport.issueCommit(intent);
    throw new Error("fixture lost legacy issuance response");
  } });
  assert.equal(f.take(original).ok, false);
  assert.equal(f.take(slot.writer()).ok, false);
  assert.equal(f.calls.issue.length, 1);
  assert.equal(f.calls.push.length, 0);
});

test("a used seed rewound to its former SHA is held across restart", (t) => {
  const f = fixture(t);
  const slot = seededFixture(f);
  const result = f.take(slot.writer());
  assert.equal(result.ok, true, JSON.stringify(result));
  scratchGitOk(f.directory, ["update-ref", slot.ref, slot.seedSha, result.claimSha]);
  assert.equal(f.take(slot.writer()).ok, false);
  assert.equal(f.calls.issue.length, 1);
  assert.equal(f.calls.push.length, 1);
});

test("a seeded writer requires a selected observer before creating its forge", (t) => {
  const f = fixture(t);
  const slot = seededFixture(f);
  assert.throws(() => slot.writer({ observeClaimSlot: undefined }), /registered slot observer/);
  assert.deepEqual(f.calls, { issue: [], push: [] });
});

test("a later update under the same seeded selection uses the prior claim tip", (t) => {
  const f = fixture(t);
  const slot = seededFixture(f);
  const first = f.take(slot.writer());
  assert.equal(first.ok, true, JSON.stringify(first));
  const released = move({ forge: slot.writer(), lane: "mac-brain", token, taskId, state: "released", now: Date.parse(date) });
  assert.equal(released.ok, true, JSON.stringify(released));
  assert.equal(f.calls.issue[1].parent, first.claimSha);
  assert.deepEqual(f.calls.push[1], { projectUrl: project.url, taskId, ref: slot.ref,
    expectedSha: first.claimSha, sha: released.claimSha });
  assert.equal(hasPending(f.journalDir), false);
});

test("a seeded original cannot be recovered from the candidate tip without its original issuance", (t) => {
  const f = fixture(t);
  const slot = seededFixture(f);
  let hidden = false;
  const writer = slot.writer({
    readRef(request) {
      if (hidden && request.ref === slot.ref) return { ...request, state: "unknown" };
      return f.transport.readRef(request);
    },
    pushExactTip(request) {
      f.transport.pushExactTip(request);
      hidden = true;
      throw new Error("fixture lost response");
    },
  });
  assert.equal(f.take(writer).ok, false);
  assert.equal(f.take(slot.writer({ readIssuance: () => null })).ok, false);
  assert.equal(hasPending(f.journalDir), true);
  assert.equal(slot.writer().read(refName(taskId)).sha, f.calls.push[0].sha);
  assert.equal(hasPending(f.journalDir), false);
  assert.equal(f.calls.issue.length, 1);
  assert.equal(f.calls.push.length, 1);
});

test("a fresh writer refuses a rewind to an older genuine claim commit", (t) => {
  const f = fixture(t);
  const slot = seededFixture(f);
  const first = f.take(slot.writer());
  assert.equal(first.ok, true, JSON.stringify(first));
  const released = move({ forge: slot.writer(), lane: "mac-brain", token, taskId, state: "released", now: Date.parse(date) });
  assert.equal(released.ok, true, JSON.stringify(released));
  scratchGitOk(f.directory, ["update-ref", slot.ref, first.claimSha, released.claimSha]);
  const reopened = slot.writer();
  assert.throws(() => reopened.read(refName(taskId)), /unknown readRef outcome/);
  assert.equal(f.calls.issue.length, 2);
  assert.equal(f.calls.push.length, 2);
});

test("a fresh journal refuses a valid but unrecorded advance from the selected seed", (t) => {
  const f = fixture(t);
  const slot = seededFixture(f);
  const message = JSON.stringify({ v: 2, task: taskId, lane: "mac-brain", state: "claimed", leaseMin: 120,
    holder: createHash("sha256").update(token).digest("hex"), action: null, model: null, pr: null, headSha: null, reviews: {} });
  assert.ok(parseClaim(message, taskId));
  const intent = makeGitLabClaimIssuance({ project, tree: f.tree, parent: slot.seedSha, message, nonce: "a".repeat(32) });
  const outside = f.transport.issueCommit(intent);
  scratchGitOk(f.directory, ["update-ref", slot.ref, outside, slot.seedSha]);
  assert.deepEqual(readdirSync(f.journalDir), []);
  assert.throws(() => slot.writer().read(refName(taskId)), /unknown readRef outcome/);
  assert.equal(f.calls.issue.length, 1);
  assert.equal(f.calls.push.length, 0);
});
