import assert from "node:assert/strict";
import test from "node:test";
import { detectForge, createGitLabForge, ForgeError, GITLAB, GITLAB_MR_URL, selfTest } from "../../../lib/forge.mjs";

test("forge self-test passes (fake transport: success, 401/403/404/500, truncated JSON, pagination, wrong project, sha mismatch)", async () => {
  const log = console.log;
  console.log = () => {};
  try { assert.equal(await selfTest(), 0); } finally { console.log = log; }
});

test("origin detection accepts only the canonical GitLab project in both remote forms", () => {
  assert.equal(detectForge("git@gitlab.com:DanFashauer/signalgrid-review-hub.git"), "gitlab");
  assert.equal(detectForge("https://gitlab.com/DanFashauer/signalgrid-review-hub.git"), "gitlab");
  assert.equal(detectForge("https://gitlab.com/DanFashauer/signalgrid-review-hub"), "gitlab");
  assert.equal(detectForge("git@github.com:DanFashauer/SignalGrid-Review-Hub.git"), "github");
  assert.equal(detectForge("git@gitlab.com:DanFashauer/signalgrid-review-hub-fork.git"), null);
  assert.equal(detectForge(""), null);
});

test("an empty page without x-next-page is pagination uncertainty, never 'no open work'", async () => {
  const forge = createGitLabForge({ token: () => "synthetic-test-token-0000000000",
    transport: async (req) => ({ status: 200, url: req.url, headers: { get: () => null }, text: "[]" }) });
  await assert.rejects(forge.listOpen(), (e) => e instanceof ForgeError && e.code === "pagination_uncertain");
});

test("MR URLs are only the canonical project's", () => {
  assert.ok(GITLAB_MR_URL.test(`${GITLAB.web}/-/merge_requests/12`));
  assert.ok(!GITLAB_MR_URL.test("https://gitlab.com/other/signalgrid-review-hub/-/merge_requests/12"));
  assert.ok(!GITLAB_MR_URL.test(`${GITLAB.web}/-/merge_requests/0`));
});
