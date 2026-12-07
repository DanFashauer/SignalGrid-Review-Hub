// node --test native/macos/posture-bridge/bridge.test.mjs — no MCP server needed: a fake stdio child.
import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { BIND_HOST, createBridge } from "./bridge.mjs";

const TOKEN = "test-token-not-a-secret";
const REPORT = { security: { sip: { enabled: true }, filevault: { enabled: null } }, os: { product_version: "26.0" } };

// mode: ok | exit | hang | garbage
const fakeChild = (mode) => ({
  command: process.execPath,
  args: ["-e", `
    const mode = ${JSON.stringify(mode)};
    if (mode === "exit") process.exit(3);
    if (mode === "hang") setInterval(() => {}, 1000);
    else require("readline").createInterface({ input: process.stdin }).on("line", (l) => {
      const m = JSON.parse(l);
      if (mode === "garbage") { process.stdout.write("not json\\n"); return; }
      if (m.id === 1) process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }) + "\\n");
      if (m.id === 2) process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 2, result: { structuredContent: ${JSON.stringify(REPORT)}, content: [] } }) + "\\n");
    });
  `],
});

async function withBridge(mode, fn) {
  const logs = [];
  const server = createBridge({ token: TOKEN, child: fakeChild(mode), timeoutMs: 1500, log: (l) => logs.push(l) });
  server.listen(0, BIND_HOST);
  await once(server, "listening");
  try {
    await fn(`http://${BIND_HOST}:${server.address().port}/device-1`, server, logs);
  } finally {
    server.close();
  }
  assert.ok(!logs.join("\n").includes(TOKEN), "the token must never be logged");
}
const get = (url, auth) => fetch(url, auth ? { headers: { authorization: auth } } : {});

test("binds 127.0.0.1 only", () =>
  withBridge("ok", async (_url, server) => assert.equal(server.address().address, "127.0.0.1")));

test("401 without a token and with a wrong token", () =>
  withBridge("ok", async (url) => {
    assert.equal((await get(url)).status, 401);
    assert.equal((await get(url, "Bearer wrong")).status, 401);
    assert.equal((await get(url, TOKEN)).status, 401); // no "Bearer " scheme
  }));

test("200 with the parsed report for the right token", () =>
  withBridge("ok", async (url) => {
    const r = await get(url, `Bearer ${TOKEN}`);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), REPORT);
  }));

for (const mode of ["exit", "hang", "garbage"]) {
  test(`502 when the child ${mode === "exit" ? "exits non-zero" : mode === "hang" ? "exceeds the timeout" : "writes non-JSON"}`, () =>
    withBridge(mode, async (url) => {
      const r = await get(url, `Bearer ${TOKEN}`);
      assert.equal(r.status, 502);
      assert.equal((await r.json()).error, "posture unavailable");
    }));
}

test("refuses to start without a token (it never creates one)", () => {
  assert.throws(() => createBridge({ token: "", child: fakeChild("ok") }), /never creates one/);
});
