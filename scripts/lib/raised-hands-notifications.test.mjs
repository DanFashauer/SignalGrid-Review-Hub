import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const workflow = readFileSync(new URL("../../.github/workflows/raised-hands.yml", import.meta.url), "utf8");
const script = /name: Refresh the issue; comment only on a NEW hand\n[\s\S]*?script: \|\n((?: {12}[^\n]*\n|\n)+)/.exec(workflow)?.[1];
assert.ok(script, "Read the actual issue-refresh workflow step");
const run = new vm.Script(`(async () => {\n${script}\n})()`);
const bot = { type: "Bot", login: "github-actions[bot]" };

function body(ids) {
  return ["Raised Hands fixture", ...ids.map((id) => `- \`${id}\` needs a response`), `<!-- hand-ids: ${ids.join(",")} -->`].join("\n");
}

function fixture(ids = []) {
  let issueBody = body(ids);
  let runId = 0;
  const comments = [];
  const faults = new Set();
  const issues = {
    async listForRepo() {
      return { data: [{ number: 1, body: issueBody, updated_at: "2026-12-22T00:00:00Z" }] };
    },
    async update({ body: next }) {
      if (comments.some((comment) => comment.user === bot) && faults.delete("updateAfterComment")) {
        throw new Error("issue update refused");
      }
      issueBody = next;
    },
    async createComment({ body: next }) {
      if (faults.delete("commentRefused")) throw new Error("comment refused");
      comments.push({ id: comments.length + 100, user: bot, body: next });
      if (faults.delete("commentReplyLost")) throw new Error("comment response lost");
    },
    async listComments() {
      return { data: comments };
    },
  };
  return {
    faults,
    comments,
    get issueBody() { return issueBody; },
    set issueBody(value) { issueBody = value; },
    delivered() { return comments.filter((comment) => comment.user === bot); },
    refresh(ids, markdown = body(ids)) {
      return run.runInNewContext({
        require: (name) => {
          if (name === "fs") return { readFileSync: () => markdown };
          if (name === "node:crypto") return { randomUUID: () => `00000000-0000-4000-8000-${String(runId).padStart(12, "0")}` };
          throw new Error(`Unexpected dependency ${name}`);
        },
        process: { env: { RUNNER_TEMP: "/fixture" } },
        Buffer,
        github: { rest: { issues }, paginate: async (method, args) => (await method(args)).data },
        context: { repo: { owner: "fixture", repo: "hub" }, serverUrl: "https://github.com", runId: ++runId },
      });
    },
  };
}

test("a refused comment is retried and acknowledged on the next run", async () => {
  const state = fixture();
  state.faults.add("commentRefused");
  await assert.rejects(state.refresh(["fixture:new"]), /comment refused/);
  assert.doesNotMatch(state.issueBody, /hand-ids: fixture:new/);
  await state.refresh(["fixture:new"]);
  assert.equal(state.delivered().length, 1);
  assert.match(state.delivered()[0].body, /fixture:new/);
  assert.match(state.issueBody, /hand-ids: fixture:new/);
});

test("a lost response is reconciled from the bot comment", async () => {
  const state = fixture();
  state.faults.add("commentReplyLost");
  await assert.rejects(state.refresh(["fixture:new"]), /comment response lost/);
  assert.doesNotMatch(state.issueBody, /hand-ids: fixture:new/);
  await state.refresh(["fixture:new"]);
  await state.refresh(["fixture:new"]);
  assert.equal(state.delivered().length, 1);
  assert.match(state.issueBody, /hand-ids: fixture:new/);
});

test("an acknowledgment update failure leaves the same recoverable notification", async () => {
  const state = fixture();
  state.faults.add("updateAfterComment");
  await assert.rejects(state.refresh(["fixture:new"]), /issue update refused/);
  assert.equal(state.delivered().length, 1);
  await state.refresh(["fixture:new"]);
  assert.equal(state.delivered().length, 1);
  assert.match(state.issueBody, /hand-ids: fixture:new/);
});

test("an unchanged hand is quiet and a resolved hand can raise again", async () => {
  const state = fixture();
  await state.refresh(["fixture:new"]);
  await state.refresh(["fixture:new"]);
  await state.refresh([]);
  await state.refresh(["fixture:new"]);
  assert.equal(state.delivered().length, 2);
});

test("an incomplete estate read retains previously acknowledged evidence", async () => {
  const state = fixture(["company:ci:review-hub:job-9"]);
  await state.refresh(["company:ci:review-hub:evidence"]);
  assert.match(state.issueBody, /company:ci:review-hub:job-9/);
  await state.refresh(["company:ci:review-hub:job-9"]);
  assert.equal(state.delivered().length, 1);
  assert.match(state.delivered()[0].body, /company:ci:review-hub:evidence/);
});

test("a non-bot cannot confirm a pending notification", async () => {
  const state = fixture();
  state.faults.add("commentReplyLost");
  await assert.rejects(state.refresh(["fixture:new"]), /comment response lost/);
  state.comments[0].user = { type: "User", login: "example" };
  await state.refresh(["fixture:new"]);
  assert.equal(state.delivered().length, 1);
});

test("a hand that arrives during recovery remains eligible on the next run", async () => {
  const state = fixture();
  state.faults.add("commentReplyLost");
  await assert.rejects(state.refresh(["fixture:first"]), /comment response lost/);
  await state.refresh(["fixture:first", "fixture:second"]);
  assert.match(state.issueBody, /hand-ids: fixture:first -->/);
  await state.refresh(["fixture:first", "fixture:second"]);
  assert.equal(state.delivered().length, 2);
  assert.match(state.delivered()[1].body, /fixture:second/);
});

test("an incomplete read while recovering does not lose the earlier hand", async () => {
  const hand = "company:ci:review-hub:job-9";
  const state = fixture();
  state.faults.add("commentRefused");
  await assert.rejects(state.refresh([hand]), /comment refused/);
  await state.refresh(["company:ci:review-hub:evidence"]);
  assert.match(state.delivered()[0].body, /job-9.*earlier/);
  await state.refresh([hand]);
  assert.equal(state.delivered().length, 1);
});

test("an acknowledged comment cannot settle a hand that was absent from its batch", async () => {
  const state = fixture();
  const first = "fixture:first";
  const second = "fixture:second";
  state.faults.add("commentRefused");
  await assert.rejects(state.refresh([first, second]), /comment refused/);
  state.faults.add("updateAfterComment");
  await assert.rejects(state.refresh([first]), /issue update refused/);
  assert.match(state.delivered()[0].body, /fixture:first/);
  assert.doesNotMatch(state.delivered()[0].body, /fixture:second/);
  await state.refresh([first, second]);
  await state.refresh([first, second]);
  assert.equal(state.delivered().length, 2);
  assert.match(state.delivered()[1].body, /fixture:second/);
});

test("a human-readable row mentioning pending syntax remains ordinary report text", async () => {
  const ids = ["fixture:existing"];
  const state = fixture(ids);
  const markdown = ["A documentation row quotes `<!-- hand-pending: example -->`.", body(ids)].join("\n");
  await state.refresh(ids, markdown);
  await state.refresh(ids, markdown);
  assert.equal(state.delivered().length, 0);
  assert.match(state.issueBody, /documentation row/);
});

test("only the renderer's trailing ID record determines pending notification IDs", async () => {
  const ids = ["fixture:new"];
  const state = fixture();
  const markdown = ["A documentation row quotes `<!-- hand-ids: sample:id -->`.", body(ids)].join("\n");
  await state.refresh(ids, markdown);
  assert.equal(state.delivered().length, 1);
  assert.match(state.delivered()[0].body, /fixture:new/);
  assert.doesNotMatch(state.delivered()[0].body, /sample:id/);
});

test("a malformed receipt in the workflow footer stays unresolved", async () => {
  const ids = ["fixture:new"];
  const state = fixture();
  state.faults.add("commentRefused");
  await assert.rejects(state.refresh(ids), /comment refused/);
  state.issueBody = state.issueBody.replace(/^<!-- hand-pending: .* -->$/m, "<!-- hand-pending: invalid receipt -->");
  const original = state.issueBody;
  await assert.rejects(state.refresh(ids), /Invalid pending Raised Hands record/);
  assert.equal(state.delivered().length, 0);
  assert.equal(state.issueBody, original);
});
