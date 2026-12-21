import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { claim, move, parseClaim, refName, review } from "../../../work-queue.mjs";
import * as queue from "../../../work-queue.mjs";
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


function fixture(t, baseRef = base, serverDate = () => date) {
  const directory = mkdtempSync(join(tmpdir(), "sg-gitlab-writer-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  scratchGitOk(directory, ["init", "--bare", "-q"]);
  const tree = scratchGitOk(directory, ["mktree"], { input: "" });
  const commit = (message, parent, stamp = date) => scratchGitOk(directory, [
    "commit-tree", tree, ...(parent ? ["-p", parent] : []), "-F", "-",
  ], { env: { GIT_AUTHOR_DATE: stamp, GIT_COMMITTER_DATE: stamp }, input: message });
  // Keep the raw message bytes, including the absence of a trailing newline.
  const raw = (sha) => Buffer.from(scratchGit(directory, ["cat-file", "commit", sha]).stdout);
  const initial = commit("fixture base");
  scratchGitOk(directory, ["update-ref", "refs/heads/" + baseRef, initial, zero]);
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
      const issuedDate = serverDate(calls.issue.length);
      const sha = commit(intent.message, intent.parent, issuedDate);
      const name = intent.request.body.branch;
      scratchGitOk(directory, ["update-ref", `refs/heads/${name}`, sha, zero]);
      const evidence = {
        request: intent.request,
        response: { status: 201, url: intent.request.url, body: {
          id: sha, parent_ids: [intent.parent], message: intent.message,
          committed_date: issuedDate, created_at: issuedDate, web_url: `${project.url}/-/commit/${sha}`,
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

function seededFixture(f, generation = "g1", baseRef = base) {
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
    project, base: baseRef, seededSlot, stateDir: f.journalDir, transport: { ...transport, ...overrides },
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

function buildFixture(t, configure = {}) {
  const baseRef = "SignalGrid_Alpha";
  const issueTime = count => count === 1 ? date
    : new Date(Date.parse(date) + (configure.issuedTimeOffset ?? 30_000)).toISOString();
  const f = fixture(t, baseRef, issueTime);
  const slot = seededFixture(f, "g1", baseRef);
  let elapsed = 60_000;
  let transportCalls = 0;
  let beforeWriteResult;
  let afterWrite = false;
  let incompleteReadback = configure.incompleteReadback;
  const transportOverrides = {
    issueCommit(intent) {
      const sha = f.transport.issueCommit(intent);
      if (f.calls.issue.length === 2) configure.afterIssuance?.(f, () => { elapsed = 120 * 60_000; });
      return sha;
    },
    readIssuance(request) {
      if (afterWrite && incompleteReadback && request.sha === f.calls.push.at(-1).sha) return null;
      return f.transport.readIssuance(request);
    },
    pushExactTipGuarded(request, beforeWrite) {
      if (JSON.parse(f.calls.issue.at(-1).message).state === "merged" && configure.mergeDispatch) {
        return configure.mergeDispatch(f, request, beforeWrite);
      }
      transportCalls++;
      configure.beforeDispatch?.(f, () => { elapsed = 120 * 60_000; });
      if (!configure.skipFence) beforeWriteResult = beforeWrite();
      if (configure.repeatFence) beforeWrite();
      if (beforeWriteResult !== true && !configure.ignoreDenial) throw new Error("fixture provider held before mutation");
      f.transport.pushExactTip(request);
      afterWrite = true;
      if (configure.lostReply) throw new Error("fixture provider reply lost");
    },
  };
  const forge = slot.writer(transportOverrides);
  const claimed = f.take(forge);
  assert.equal(claimed.ok, true, JSON.stringify(claimed));
  const current = {
    schema: "signalgrid-gitlab-built-selection/v1",
    projectId: project.id, repositoryUrl: project.url, workId: taskId, baseSha: f.initial,
    generation: "g1", attemptId: "fixture-original", claimSha: claimed.claimSha,
    holderSha256: createHash("sha256").update(token).digest("hex"),
    checkpointSha256: "a".repeat(64), intakeBindingSha256: "b".repeat(64),
  };
  const now = () => Date.parse(date) + elapsed;
  const publish = overrides => {
    assert.equal(typeof queue.recordGitLabBuildCompletion, "function", "exact GitLab built carrier is missing");
    return queue.recordGitLabBuildCompletion({ expected: current, token, forge, now,
      verify: evidence => ({ ...evidence }), ...overrides });
  };
  const changeBase = () => {
    const sha = f.commit("moved Alpha fixture", f.initial);
    scratchGitOk(f.directory, ["update-ref", "refs/heads/" + baseRef, sha, f.initial]);
  };
  return { ...f, ...slot, forge, claimed, current, now, publish, baseRef, transportOverrides, changeBase,
    transportCalls: () => transportCalls, beforeWriteResult: () => beforeWriteResult,
    restoreIssuance: () => { incompleteReadback = false; } };
}

test("records one exact leased built tip in real disposable Git and rejects replay", (t) => {
  const f = buildFixture(t);
  const result = f.publish();
  assert.equal(result.status, "recorded", JSON.stringify(result));
  assert.equal(result.authority, false);
  assert.deepEqual(Object.keys(result).sort(), ["authority", "buildBindingSha256", "claimSha", "ok", "status"]);
  assert.equal(f.calls.issue.length, 2);
  assert.equal(f.calls.push.length, 2);
  assert.equal(f.calls.push.at(-1).expectedSha, f.claimed.claimSha);
  assert.equal(f.calls.push.at(-1).sha, result.claimSha);
  assert.equal(scratchGitOk(f.directory, ["rev-parse", f.ref]), result.claimSha);
  assert.equal(scratchGitOk(f.directory, ["rev-parse", result.claimSha + "^"]), f.claimed.claimSha);
  assert.equal(f.transportCalls(), 1);

  const saved = JSON.parse(scratchGitOk(f.directory, ["show", "-s", "--format=%B", result.claimSha]));
  assert.deepEqual(saved, { ...f.claimed.claim, state: "built", leaseFrom: f.claimed.claimSha,
    buildBindingSha256: result.buildBindingSha256 });
  assert.match(result.buildBindingSha256, /^[0-9a-f]{64}$/);
  assert.equal(JSON.stringify(saved).includes(f.current.checkpointSha256), false);
  assert.equal(JSON.stringify(saved).includes(token), false);
  const atOriginalExpiry = queue.readQueue([{ id: taskId }], f.forge, Date.parse(date) + 120 * 60_000)[0];
  assert.equal(atOriginalExpiry.stale, true, "the later issuance timestamp must not renew the original lease");
  assert.equal(atOriginalExpiry.claimedAt, new Date(Date.parse(date) + 30_000).toISOString());

  assert.equal(f.publish().status, "held");
  assert.equal(f.publish({ forge: f.writer(f.transportOverrides) }).status, "held");
  assert.equal(f.calls.issue.length, 2);
  assert.equal(f.calls.push.length, 2);
});

test("refuses unregistered, copied, changed and asynchronous build selections without issuance", (t) => {
  const f = buildFixture(t);
  const changes = [
    { expected: { ...f.current, claimSha: "c".repeat(40) } },
    { expected: { ...f.current, holderSha256: "c".repeat(64) } },
    { expected: { ...f.current, attemptId: "another-attempt" } },
    { expected: { ...f.current, generation: "g2" } },
    { expected: { ...f.current, baseSha: "c".repeat(40) } },
    { expected: { ...f.current, rawArtifact: "unselected fixture" } },
    { token: "different fixture holder" },
    { forge: { ...f.forge } },
    { forge: f.writer() },
    { verify: evidence => ({ ...evidence, checkpointSha256: "c".repeat(64) }) },
    { verify: () => Promise.reject(new Error("async fixture verifier")) },
    { verify: () => { throw new Error("unknown checkpoint fixture"); } },
  ];
  for (const change of changes) assert.equal(f.publish(change).status, "held");
  assert.equal(f.calls.issue.length, 1);
  assert.equal(f.calls.push.length, 1);
});

test("refuses future or expired leases, and base movement during typed verification", (t) => {
  const f = buildFixture(t);
  assert.equal(f.publish({ now: () => Date.parse(date) - 1 }).status, "held");
  assert.equal(f.publish({ now: () => Date.parse(date) + 120 * 60_000 }).status, "held");
  assert.equal(f.publish({ verify: evidence => { f.changeBase(); return evidence; } }).status, "held");
  assert.equal(f.calls.issue.length, 1);
  assert.equal(f.calls.push.length, 1);
});

test("checks the original expiry again after commit issuance and before driver work", (t) => {
  const f = buildFixture(t, { afterIssuance: (_f, expire) => expire() });
  assert.equal(f.publish().status, "held");
  assert.equal(f.calls.issue.length, 2);
  assert.equal(f.transportCalls(), 0);
  assert.equal(f.calls.push.length, 1);
  assert.equal(f.publish({ forge: f.writer(f.transportOverrides) }).status, "held");
  assert.equal(f.calls.issue.length, 2);
});

test("holds an expiry after driver preparation without dispatching or replaying the push", (t) => {
  const f = buildFixture(t, { beforeDispatch: (_f, expire) => expire() });
  assert.equal(f.publish().status, "held");
  assert.equal(f.beforeWriteResult(), false);
  assert.equal(f.transportCalls(), 1);
  assert.equal(f.calls.push.length, 1);
  assert.equal(f.publish({ forge: f.writer(f.transportOverrides) }).status, "held");
  assert.equal(f.calls.issue.length, 2);
});

test("settles a lost push reply only on independent exact resulting commit readback", (t) => {
  const f = buildFixture(t, { lostReply: true });
  const result = f.publish();
  assert.equal(result.status, "recorded", JSON.stringify(result));
  assert.equal(f.calls.issue.length, 2);
  assert.equal(f.calls.push.length, 2);
  assert.equal(scratchGitOk(f.directory, ["rev-parse", f.ref]), result.claimSha);
});

test("holds an observed applied tip with missing issuance evidence and will not write twice", (t) => {
  const f = buildFixture(t, { incompleteReadback: true });
  assert.equal(f.publish().status, "held");
  assert.equal(scratchGitOk(f.directory, ["rev-parse", f.ref]), f.calls.push.at(-1).sha);
  assert.ok(hasPending(f.journalDir), "missing guarded readback keeps the original pending");
  f.restoreIssuance();
  const reopened = f.writer(f.transportOverrides);
  assert.throws(() => reopened.read(refName(taskId)), /readRef outcome/);
  assert.equal(f.publish({ forge: reopened }).status, "held");
  assert.equal(f.calls.issue.length, 2);
  assert.equal(f.calls.push.length, 2);
});

test("rejects a future or backward authenticated candidate issuance time and fallback clock rollback", (t) => {
  for (const issuedTimeOffset of [-1000, 61_000]) {
    const f = buildFixture(t, { issuedTimeOffset });
    assert.equal(f.publish().status, "held");
    assert.equal(f.calls.issue.length, 2);
    assert.equal(f.calls.push.length, 1);
  }
  const f = buildFixture(t);
  let observed = Date.parse(date) + 60_000;
  assert.equal(f.publish({ now: () => observed-- }).status, "held");
  assert.equal(f.publish({ now: () => { throw new Error("fixture clock unavailable"); } }).status, "held");
  assert.equal(f.calls.issue.length, 1);
  assert.equal(f.calls.push.length, 1);
});

test("skipped, denied, or repeated provider fence callbacks cannot qualify an applied tip", (t) => {
  const cases = [
    { skipFence: true, ignoreDenial: true },
    { beforeDispatch: (_f, expire) => expire(), ignoreDenial: true },
    { repeatFence: true },
  ];
  for (const options of cases) {
    const f = buildFixture(t, options);
    assert.equal(f.publish().status, "held");
    assert.equal(scratchGitOk(f.directory, ["rev-parse", f.ref]), f.calls.push.at(-1).sha);
    assert.ok(hasPending(f.journalDir), "an unacknowledged mutation must not close its journal");
    const reopened = f.writer(f.transportOverrides);
    assert.throws(() => reopened.read(refName(taskId)), /readRef outcome/);
    assert.equal(f.publish({ forge: reopened }).status, "held");
    assert.equal(f.calls.issue.length, 2);
    assert.equal(f.calls.push.length, 2);
  }
});

test("generic seeded holder moves cannot bypass built or draft evidence, and release preserves the bound lease", (t) => {
  const f = buildFixture(t);
  const owner = { lane: "mac-brain", token, taskId, forge: f.forge };
  assert.equal(move({ ...owner, state: "built" }).reasonCode, "guarded_gitlab_transition_required");
  assert.equal(move({ ...owner, state: "pr", pr: 9, headSha: "c".repeat(40) }).reasonCode,
    "guarded_gitlab_transition_required");
  assert.equal(f.calls.issue.length, 1);
  const built = f.publish();
  assert.equal(built.status, "recorded");
  assert.equal(move({ ...owner, state: "built", leaseMin: 720 }).reasonCode, "guarded_gitlab_transition_required");
  assert.equal(move({ ...owner, state: "pr", pr: 9, headSha: "c".repeat(40) }).reasonCode,
    "guarded_gitlab_transition_required");
  assert.equal(move({ ...owner, state: "released", leaseMin: 720 }).ok, false);
  assert.equal(f.calls.issue.length, 2);
  const released = move({ ...owner, state: "released" });
  assert.equal(released.ok, true);
  assert.equal(released.claim.leaseFrom, f.claimed.claimSha);
  assert.equal(released.claim.leaseMin, f.claimed.claim.leaseMin);
  assert.equal(released.claim.buildBindingSha256, built.buildBindingSha256);
});

function mergedWriterFixture(t, mergeDispatch = (f, request, beforeWrite) => {
  assert.equal(beforeWrite(), true);
  f.transport.pushExactTip(request);
  return { status: "submitted", authority: false };
}) {
  const f = buildFixture(t, { mergeDispatch });
  const built = f.publish();
  assert.equal(built.status, "recorded", built.reasonCode);
  const name = refName(taskId), builtRef = f.forge.read(name);
  const pr = 7, headSha = "c".repeat(40);
  const draft = f.forge.commit(JSON.stringify({ ...parseClaim(builtRef.message, taskId),
    state: "pr", pr, headSha }), builtRef.appendTree, builtRef.sha);
  f.forge.fastForward(name, draft, { beforeWrite: () => true });
  for (const lane of ["codex", "cloud-claude"]) {
    assert.equal(review({ forge: f.forge, taskId, lane, pr, headSha }).ok, true);
  }
  const prior = f.forge.read(name);
  const candidate = { ...parseClaim(prior.message, taskId), state: "merged", mergeBindingSha256: "d".repeat(64) };
  const prepare = (selected = candidate) => f.forge.commit(JSON.stringify(selected), prior.appendTree, prior.sha);
  return { ...f, name, prior, candidate, prepare };
}

test("seeded merged and done refuse before issuance without the exact merge-bound reviewed parent", t => {
  const f = mergedWriterFixture(t);
  const { mergeBindingSha256, ...missing } = f.candidate;
  const before = f.calls.issue.length;
  for (const row of [missing, { ...f.candidate, mergeBindingSha256: "0".repeat(64) },
    { ...f.candidate, leaseFrom: f.prior.sha }, { ...f.candidate, state: "done" }]) {
    assert.throws(() => f.prepare(row), /createCommit outcome/);
    assert.equal(f.calls.issue.length, before);
  }
  const unguarded = f.writer({ ...f.transportOverrides, pushExactTipGuarded: undefined });
  assert.throws(() => unguarded.commit(JSON.stringify(f.candidate), f.prior.appendTree, f.prior.sha), /createCommit outcome/);
  assert.equal(f.calls.issue.length, before);
  assert.equal(hasPending(f.journalDir), false);
});

test("a seeded merged candidate cannot dispatch through ordinary compare-and-swap", t => {
  const f = mergedWriterFixture(t);
  const candidate = f.prepare();
  const before = f.calls.push.length;
  assert.throws(() => f.forge.fastForward(f.name, candidate), /compareAndSwapRef outcome/);
  assert.equal(f.calls.push.length, before);
  assert.equal(scratchGitOk(f.directory, ["rev-parse", f.ref]), f.prior.sha);
  assert.equal(hasPending(f.journalDir), true);
});

test("an admitted seeded merge closes from the exact native submitted outcome and independent Git readback", t => {
  const f = mergedWriterFixture(t);
  const candidate = f.prepare();
  const before = f.calls.push.length;
  let calls = 0;
  f.forge.fastForward(f.name, candidate, { beforeWrite: () => ++calls === 1 });
  assert.equal(calls, 1);
  assert.equal(f.calls.push.length, before + 1);
  assert.equal(f.forge.read(f.name).sha, candidate);
  assert.equal(hasPending(f.journalDir), false);
  assert.equal(f.writer(f.transportOverrides).read(f.name).sha, candidate);
});

test("a restarted writer cannot ratify a visible guarded merge before the original settles", t => {
  const f = mergedWriterFixture(t, (fixture, request, beforeWrite) => {
    assert.equal(beforeWrite(), true);
    fixture.transport.pushExactTip(request);
    assert.equal(hasPending(f.journalDir), true);
    assert.throws(() => f.writer(f.transportOverrides).read(f.name), /readRef outcome/);
    assert.equal(hasPending(f.journalDir), true);
    return { status: "submitted", authority: false };
  });
  const issued = f.prepare();
  f.forge.fastForward(f.name, issued, { beforeWrite: () => true });
  assert.equal(f.forge.read(f.name).sha, issued);
  assert.equal(hasPending(f.journalDir), false);
});

for (const outcome of ["not_sent", "denied", "unknown", "throw", "promise", "extra", "skipped"]) {
  test("matching competitor tip cannot close seeded merge after " + outcome, t => {
    const f = mergedWriterFixture(t, (fixture, request, beforeWrite) => {
      if (outcome !== "skipped") assert.equal(beforeWrite(), outcome !== "denied");
      // An independently visible tip does not prove the admitted writer dispatched.
      scratchGitOk(fixture.directory, ["update-ref", request.ref, request.sha, request.expectedSha]);
      if (outcome === "throw") throw Error("fixture transport stopped");
      if (outcome === "promise") return Promise.resolve({ status: "submitted", authority: false });
      if (outcome === "extra") return { status: "submitted", authority: false, other: true };
      if (outcome === "skipped") return { status: "submitted", authority: false };
      if (outcome === "unknown") return { status: "unknown", reason: "push_outcome_unverified", authority: false };
      return { status: "not_sent", reason: "checkout_custody_unverified", authority: false };
    });
    const candidate = f.prepare();
    const issued = f.calls.issue.length, pushed = f.calls.push.length;
    assert.throws(() => f.forge.fastForward(f.name, candidate, { beforeWrite: () => outcome !== "denied" }),
      /compareAndSwapRefGuarded outcome/, outcome);
    assert.equal(scratchGitOk(f.directory, ["rev-parse", f.ref]), candidate);
    assert.equal(hasPending(f.journalDir), true, outcome);
    assert.throws(() => f.forge.read(f.name), /readRef outcome/, outcome);
    const restarted = f.writer(f.transportOverrides);
    assert.throws(() => restarted.read(f.name), /readRef outcome/, outcome);
    assert.equal(f.calls.issue.length, issued);
    assert.equal(f.calls.push.length, pushed);
  });
}
