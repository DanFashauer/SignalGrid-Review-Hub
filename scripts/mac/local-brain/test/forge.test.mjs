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

test("the default transport stops reading a body past the cap while it streams", async () => {
  const { createServer } = await import("node:http");
  const { createFetchTransport } = await import("../../../lib/forge.mjs");
  let sent = 0;
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    const chunk = Buffer.alloc(1 << 20, 0x20);
    const pump = () => { while (sent < 64 * (1 << 20)) { sent += chunk.length; if (!res.write(chunk)) return res.once("drain", pump); } res.end(); };
    res.on("error", () => {}); pump();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    await assert.rejects(createFetchTransport({ origins: [origin] })({ method: "GET", url: `${origin}/x`, headers: {} }),
      (e) => e instanceof ForgeError && e.code === "bad_body");
    assert.ok(sent < 64 * (1 << 20), "the transport hung up before the whole body was sent");
  } finally { server.closeAllConnections?.(); server.close(); }
});
