import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { main } from "../src/cli.ts";
import { EXIT } from "../src/client.ts";

// #212: the two write commands (decide, connectors sync) send nothing without
// --allow-write, send exactly one keyed POST with it, and --allow-write is refused
// on every read command.

const tenant = { id: "tenant_fixture", slug: "fixture" };
const decision = {
  decisionId: "dec_written",
  subjectId: "nurse_1",
  outcome: "allow",
  reasonCodes: ["DEVICE_COMPLIANT"],
  policyVersionId: "policy_fixture_v1",
  evidenceSnapshotId: "evid_written",
  matchedRules: [],
  explanation: "The fixture device is compliant.",
};
const stored = { id: decision.decisionId, tenantId: tenant.id, outcome: decision.outcome, evidenceSnapshotId: decision.evidenceSnapshotId };
const evidence = {
  id: decision.evidenceSnapshotId,
  decisionId: decision.decisionId,
  tenantId: tenant.id,
  signalsUsed: [{ id: "signal_fixture", tenantId: tenant.id, category: "device_compliance" }],
};
const connectorId = "conn_fixture";
const syncRun = { id: "run_written", connectorId, tenantId: tenant.id, status: "success" };

const contextPath = "/api/v1/context";
const evaluatePath = "/api/v1/decisions/evaluate";
const decisionPath = `/api/v1/decisions/${decision.decisionId}`;
const evidencePath = `${decisionPath}/evidence`;
const syncPath = `/api/v1/connectors/${connectorId}/sync`;

interface Recorded {
  method: string;
  path: string;
  key: string | undefined;
  body: string;
}

type Reply = { status?: number; body: unknown };

const replies: Record<string, Reply> = {
  [`GET ${contextPath}`]: { body: { tenant } },
  [`POST ${evaluatePath}`]: { body: { decision } },
  [`GET ${evidencePath}`]: { body: { evidence, verified: true } },
  [`GET ${decisionPath}`]: { body: { decision: stored, stepUp: null } },
  [`POST ${syncPath}`]: { body: { syncRun } },
  [`GET /api/v1/connectors`]: { body: { connectors: [] } },
  [`GET /api/v1/connectors/${connectorId}/sync-runs`]: { body: { syncRuns: [] } },
  [`GET /api/v1/audit`]: { body: { source: "memory", chain: { valid: true, length: 0 }, events: [] } },
};

async function withServer(
  run: (env: NodeJS.ProcessEnv, requests: Recorded[]) => Promise<void>,
  overrides: Record<string, Reply> = {},
): Promise<void> {
  const requests: Recorded[] = [];
  const responses = { ...replies, ...overrides };
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const route = `${req.method} ${url.pathname}`;
    const key = req.headers["idempotency-key"];
    requests.push({ method: req.method ?? "", path: url.pathname, key: typeof key === "string" ? key : undefined, body: Buffer.concat(chunks).toString("utf8") });
    const reply = Object.hasOwn(responses, route) ? responses[route]! : { status: 404, body: { error: "unexpected_route" } };
    res.writeHead(reply.status ?? 200, { "content-type": "application/json" });
    res.end(JSON.stringify(reply.body));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    await run({
      SIGNALGRID_BASE_URL: `http://127.0.0.1:${address.port}/api`,
      SIGNALGRID_TENANT: tenant.slug,
      SIGNALGRID_TOKEN: "fixture-token",
    }, requests);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

const decideArgs = ["decide", "--identity", "nurse_1", "--device", "ipad_7", "--workflow", "med_pass"];
const posts = (requests: Recorded[]) => requests.filter((r) => r.method !== "GET");

test("decide without --allow-write exits 4, prints the request it would send, and the stub receives zero requests", async () => {
  await withServer(async (env, requests) => {
    const human = await main(decideArgs, env);
    assert.equal(human.exit, EXIT.writeNotAllowed, human.stderr || human.stdout);
    assert.equal(human.stdout, "");
    assert.match(human.stderr, /NOT SENT/);
    assert.match(human.stderr, /nothing was sent/);
    assert.ok(human.stderr.includes("POST /v1/decisions/evaluate"), human.stderr);
    assert.ok(human.stderr.includes('"identityRef":"nurse_1"'), human.stderr);

    const machine = await main([...decideArgs, "--json"], env);
    assert.equal(machine.exit, EXIT.writeNotAllowed);
    const result = JSON.parse(machine.stdout);
    assert.equal(result.ok, false);
    assert.equal(result.sent, false);
    assert.equal(result.error.code, "write_not_allowed");
    assert.deepEqual(result.wouldSend, {
      method: "POST",
      path: "/v1/decisions/evaluate",
      body: { identityRef: "nurse_1", deviceRef: "ipad_7", workflowKey: "med_pass" },
    });
    assert.deepEqual(requests, []);
  });
});

test("decide without --allow-write needs no configuration: the preview reads no token", async () => {
  const result = await main(decideArgs, {});
  assert.equal(result.exit, EXIT.writeNotAllowed, result.stderr || result.stdout);
});

test("connectors sync without --allow-write exits 4 and the stub receives zero requests", async () => {
  await withServer(async (env, requests) => {
    const result = await main(["connectors", "sync", connectorId, "--json"], env);
    assert.equal(result.exit, EXIT.writeNotAllowed, result.stderr || result.stdout);
    const envelope = JSON.parse(result.stdout);
    assert.equal(envelope.sent, false);
    assert.deepEqual(envelope.wouldSend, { method: "POST", path: `/v1/connectors/${connectorId}/sync`, body: null });
    assert.deepEqual(requests, []);
  });
});

test("decide with --allow-write sends exactly one POST with an idempotency key, then verifies what was recorded", async () => {
  await withServer(async (env, requests) => {
    const result = await main([...decideArgs, "--allow-write", "--json"], env);
    assert.equal(result.exit, EXIT.ok, result.stderr || result.stdout);
    const envelope = JSON.parse(result.stdout);
    assert.equal(envelope.ok, true);
    assert.equal(envelope.sent, true);
    assert.equal(envelope.evidenceVerified, true);
    assert.equal(envelope.decision.outcome, "allow");
    assert.deepEqual(requests.map((r) => `${r.method} ${r.path}`),
      [`GET ${contextPath}`, `POST ${evaluatePath}`, `GET ${evidencePath}`, `GET ${decisionPath}`]);
    const [post] = posts(requests);
    assert.equal(posts(requests).length, 1);
    assert.match(post!.key ?? "", /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/);
    assert.deepEqual(JSON.parse(post!.body), { identityRef: "nurse_1", deviceRef: "ipad_7", workflowKey: "med_pass" });
    assert.equal(envelope.idempotencyKey, post!.key);
    assert.ok(requests.filter((r) => r.method === "GET").every((r) => r.key === undefined), "reads carry no idempotency key");
  });
});

test("decide --idempotency-key sends the operator's key, and a malformed key is refused before any request", async () => {
  await withServer(async (env, requests) => {
    const result = await main([...decideArgs, "--allow-write", "--idempotency-key", "retry_key-1"], env);
    assert.equal(result.exit, EXIT.ok, result.stderr || result.stdout);
    assert.equal(posts(requests)[0]!.key, "retry_key-1");
    assert.ok(result.stdout.includes(decision.decisionId));

    requests.length = 0;
    const bad = await main([...decideArgs, "--allow-write", "--idempotency-key", "bad key/1"], env);
    assert.equal(bad.exit, EXIT.usage);
    assert.deepEqual(requests, []);
  });
});

test("--idempotency-key without --allow-write is refused as usage, and nothing is sent", async () => {
  await withServer(async (env, requests) => {
    const result = await main([...decideArgs, "--idempotency-key", "k1"], env);
    assert.equal(result.exit, EXIT.usage, result.stderr || result.stdout);
    assert.deepEqual(requests, []);
  });
});

test("decide with a missing required flag is refused before any request", async () => {
  await withServer(async (env, requests) => {
    const result = await main(["decide", "--identity", "nurse_1", "--device", "ipad_7", "--allow-write"], env);
    assert.equal(result.exit, EXIT.usage);
    assert.match(result.stderr, /--workflow/);
    assert.deepEqual(requests, []);
  });
});

test("decide refuses an answer without a recognisable decision, names the key, and sends nothing more", async () => {
  await withServer(async (env, requests) => {
    const result = await main([...decideArgs, "--allow-write", "--json"], env);
    assert.equal(result.exit, EXIT.refused);
    const envelope = JSON.parse(result.stdout);
    assert.equal(envelope.ok, false);
    assert.equal(envelope.error.idempotencyKey, posts(requests)[0]!.key);
    assert.deepEqual(requests.map((r) => `${r.method} ${r.path}`), [`GET ${contextPath}`, `POST ${evaluatePath}`]);
  }, { [`POST ${evaluatePath}`]: { body: { decision: { ...decision, outcome: "maybe" } } } });
});

test("decide does not report a verdict whose recorded decision disagrees with the evaluate answer", async () => {
  await withServer(async (env) => {
    const result = await main([...decideArgs, "--allow-write", "--json"], env);
    assert.equal(result.exit, EXIT.refused);
    const envelope = JSON.parse(result.stdout);
    assert.equal(envelope.error.code, "decision_mismatch");
    assert.equal(envelope.error.decisionId, decision.decisionId);
    assert.ok(envelope.error.idempotencyKey);
  }, { [`GET ${decisionPath}`]: { body: { decision: { ...stored, outcome: "deny" }, stepUp: null } } });
});

test("decide does not report a verdict whose evidence snapshot does not verify", async () => {
  await withServer(async (env) => {
    const result = await main([...decideArgs, "--allow-write", "--json"], env);
    assert.equal(result.exit, EXIT.refused);
    assert.equal(JSON.parse(result.stdout).error.code, "evidence_unverified");
  }, { [`GET ${evidencePath}`]: { body: { evidence, verified: false } } });
});

test("a refused write (HTTP 403) exits 1 and still names the idempotency key", async () => {
  await withServer(async (env) => {
    const result = await main([...decideArgs, "--allow-write", "--json"], env);
    assert.equal(result.exit, EXIT.refused);
    const envelope = JSON.parse(result.stdout);
    assert.equal(envelope.error.code, "http_error");
    assert.ok(envelope.error.idempotencyKey);
  }, { [`POST ${evaluatePath}`]: { status: 403, body: { error: "forbidden" } } });
});

test("connectors sync with --allow-write sends exactly one keyed POST and reports the run", async () => {
  await withServer(async (env, requests) => {
    const result = await main(["connectors", "sync", connectorId, "--allow-write", "--json"], env);
    assert.equal(result.exit, EXIT.ok, result.stderr || result.stdout);
    const envelope = JSON.parse(result.stdout);
    assert.equal(envelope.command, "connectors sync");
    assert.equal(envelope.sent, true);
    assert.deepEqual(envelope.syncRun, syncRun);
    assert.deepEqual(requests.map((r) => `${r.method} ${r.path}`), [`GET ${contextPath}`, `POST ${syncPath}`]);
    assert.ok(posts(requests)[0]!.key);
  });
});

test("connectors sync refuses a run that belongs to another connector", async () => {
  await withServer(async (env) => {
    const result = await main(["connectors", "sync", connectorId, "--allow-write", "--json"], env);
    assert.equal(result.exit, EXIT.refused);
    assert.ok(JSON.parse(result.stdout).error.idempotencyKey);
  }, { [`POST ${syncPath}`]: { body: { syncRun: { ...syncRun, connectorId: "conn_other" } } } });
});

for (const argv of [["explain", "dec_fixture"], ["signals", "dec_fixture"], ["audit"], ["connectors"], ["connectors", "runs", connectorId]]) {
  test(`--allow-write on the read command "${argv.join(" ")}" is rejected as an unknown option and nothing is sent`, async () => {
    await withServer(async (env, requests) => {
      for (const flag of [["--allow-write"], ["--idempotency-key", "k1"]]) {
        const result = await main([...argv, ...flag], env);
        assert.equal(result.exit, EXIT.usage, result.stderr || result.stdout);
        assert.match(result.stderr, /does not accept/);
      }
      assert.deepEqual(requests, []);
    });
  });
}

test("decide-only flags are refused on connectors sync", async () => {
  await withServer(async (env, requests) => {
    const result = await main(["connectors", "sync", connectorId, "--allow-write", "--identity", "x"], env);
    assert.equal(result.exit, EXIT.usage);
    assert.deepEqual(requests, []);
  });
});

test("the read commands from slices 1 and 2 never send a write", async () => {
  await withServer(async (env, requests) => {
    for (const argv of [["audit"], ["connectors"], ["connectors", "runs", connectorId]]) await main(argv, env);
    assert.ok(requests.length > 0);
    assert.deepEqual(posts(requests), []);
  });
});
