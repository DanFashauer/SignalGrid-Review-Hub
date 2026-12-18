import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { main } from "../src/cli.ts";
import { EXIT } from "../src/client.ts";

const tenant = { id: "tenant_fixture", slug: "fixture" };
const decision = {
  id: "dec_fixture",
  tenantId: tenant.id,
  identityId: "identity_fixture",
  outcome: "restrict",
  reasonCodes: ["DEVICE_NONCOMPLIANT"],
  matchedRules: [],
  policyVersionId: "policy_fixture_v1",
  evidenceSnapshotId: "evid_fixture",
  explanation: "The fixture device is noncompliant.",
};
const signal = {
  id: "signal_fixture",
  tenantId: tenant.id,
  category: "device_compliance",
  subjectType: "device",
  value: "non_compliant",
  freshness: "fresh",
  observedAt: "2026-12-10T15:00:00.000Z",
  sourceReference: "fixture:posture",
};
const evidence = {
  id: decision.evidenceSnapshotId,
  decisionId: decision.id,
  tenantId: tenant.id,
  signalsUsed: [signal],
};
const event = { id: "audit_fixture", seq: 1, tenantId: tenant.id, type: "decision.evaluated" };
const connector = { id: "conn_fixture", tenantId: tenant.id, kind: "dockbridge-custody", mode: "fixture", status: "healthy" };
const syncRun = { id: "run_fixture", connectorId: connector.id, tenantId: tenant.id, status: "success" };

const contextPath = "/api/v1/context";
const decisionPath = `/api/v1/decisions/${decision.id}`;
const evidencePath = `${decisionPath}/evidence`;
const auditPath = "/api/v1/audit";
const connectorsPath = "/api/v1/connectors";
const runsPath = `${connectorsPath}/${connector.id}/sync-runs`;

interface Reply {
  body?: unknown;
  status?: number;
  disconnect?: boolean;
  location?: string;
}

const replies: Record<string, Reply> = {
  [contextPath]: { body: { tenant } },
  [decisionPath]: { body: { decision, stepUp: null } },
  [evidencePath]: { body: { evidence, verified: true } },
  [auditPath]: { body: { source: "memory", chain: { valid: true, length: 1 }, events: [event] } },
  [connectorsPath]: { body: { connectors: [connector] } },
  [runsPath]: { body: { syncRuns: [syncRun] } },
};

async function withServer(
  run: (env: NodeJS.ProcessEnv, requests: string[]) => Promise<void>,
  overrides: Record<string, Reply | ((url: URL) => Reply)> = {},
): Promise<void> {
  const requests: string[] = [];
  const responses = { ...replies, ...overrides };
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    requests.push(`${req.method} ${url.pathname}`);
    const route = req.method === "GET" && Object.hasOwn(responses, url.pathname)
      ? responses[url.pathname]!
      : { status: 404, body: { error: "unexpected_route", message: "No fixture response for this request." } };
    const reply = typeof route === "function" ? route(url) : route;
    if (reply.disconnect) {
      req.socket.destroy();
      return;
    }
    res.writeHead(reply.status ?? 200, {
      "content-type": "application/json",
      ...(reply.location ? { location: reply.location } : {}),
    });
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

const commands = [
  {
    argv: ["explain", decision.id],
    command: "explain",
    json: { decision, evidenceVerified: true },
    text: [decision.id, "DEVICE_NONCOMPLIANT"],
    paths: [contextPath, decisionPath, evidencePath],
  },
  {
    argv: ["signals", decision.id],
    command: "signals",
    json: { signals: [signal], evidenceVerified: true },
    text: ["device_compliance", "fixture:posture"],
    paths: [contextPath, decisionPath, evidencePath],
  },
  {
    argv: ["audit"],
    command: "audit",
    json: { events: [event], chain: { valid: true, length: 1 } },
    text: ["chain", "decision.evaluated"],
    paths: [contextPath, auditPath],
  },
  {
    argv: ["connectors"],
    command: "connectors",
    json: { connectors: [connector] },
    text: [connector.id, "dockbridge-custody"],
    paths: [contextPath, connectorsPath],
  },
  {
    argv: ["connectors", "runs", connector.id],
    command: "connectors runs",
    json: { syncRuns: [syncRun] },
    text: [syncRun.id, "success"],
    paths: [contextPath, runsPath],
  },
];

for (const { argv, command, json, text, paths } of commands) {
  test(`${command} prints JSON and a readable answer using only the expected GET routes`, async () => {
    await withServer(async (env, requests) => {
      const machine = await main([...argv, "--json"], env);
      assert.equal(machine.exit, EXIT.ok, machine.stderr || machine.stdout);
      assert.equal(machine.stderr, "");
      const result = JSON.parse(machine.stdout);
      assert.equal(result.ok, true);
      assert.equal(result.command, command);
      assert.equal(result.tenant, tenant.id);
      for (const [key, data] of Object.entries(json)) assert.deepEqual(result[key], data, key);

      const human = await main(argv, env);
      assert.equal(human.exit, EXIT.ok, human.stderr || human.stdout);
      assert.equal(human.stderr, "");
      for (const value of text) assert.ok(human.stdout.includes(value), `text output includes ${value}`);

      assert.deepEqual(requests, [...paths, ...paths].map((path) => `GET ${path}`));
    });
  });
}

test("an invalid decision id is refused before the first request", async () => {
  await withServer(async (env, requests) => {
    for (const command of ["explain", "signals"]) {
      const result = await main([command, "bad/id?query", "--json"], env);
      assert.equal(result.exit, EXIT.usage);
      assert.equal(JSON.parse(result.stdout).ok, false);
    }
    assert.deepEqual(requests, []);
  });
});

for (const [name, body] of [
  ["a missing snapshot", { verified: true }],
  ["a snapshot for a different decision", { verified: true, evidence: { ...evidence, decisionId: "dec_other" } }],
] as const) {
  test(`explain refuses ${name} even when the server says verified`, async () => {
    await withServer(async (env, requests) => {
      const result = await main(["explain", decision.id, "--json"], env);
      assert.equal(result.exit, EXIT.refused);
      const envelope = JSON.parse(result.stdout);
      assert.equal(envelope.ok, false);
      assert.notEqual(envelope.evidenceVerified, true);
      assert.deepEqual(requests, [contextPath, decisionPath, evidencePath].map((path) => `GET ${path}`));
    }, { [evidencePath]: { body } });
  });
}

test("audit rejects a broken chain instead of reporting successful empty history", async () => {
  await withServer(async (env, requests) => {
    const result = await main(["audit", "--json"], env);
    assert.equal(result.exit, EXIT.refused);
    assert.equal(JSON.parse(result.stdout).ok, false);
    assert.deepEqual(requests, [`GET ${contextPath}`, `GET ${auditPath}`]);
  }, { [auditPath]: { body: { source: "memory", chain: { valid: false, length: 1, brokenAtSeq: 1 }, events: [event] } } });
});

test("durable audit reads successive pages before selecting the newest event", async () => {
  const firstPage = Array.from({ length: 1000 }, (_, i) => ({ ...event, id: `audit_${i}`, seq: i + 1 }));
  const newest = { ...event, id: "audit_newest", seq: 1001 };
  const chain = { ok: true, truncated: false, count: 1001, headHash: "abc123", scope: "global-ledger" };
  const offsets: number[] = [];
  await withServer(async (env, requests) => {
    const result = await main(["audit", "--limit", "1", "--json"], env);
    assert.equal(result.exit, EXIT.ok, result.stdout);
    assert.deepEqual(JSON.parse(result.stdout).events, [newest]);
    assert.deepEqual(offsets, [0, 1000]);
    assert.deepEqual(requests, [`GET ${contextPath}`, `GET ${auditPath}`, `GET ${auditPath}`]);
  }, {
    [auditPath]: (url) => {
      const offset = Number(url.searchParams.get("offset"));
      offsets.push(offset);
      return { body: { source: "durable", offset, limit: 1000, chain, events: offset === 0 ? firstPage : [newest] } };
    },
  });
});

test("durable audit refuses an incomplete chain verdict", async () => {
  await withServer(async (env, requests) => {
    const result = await main(["audit", "--json"], env);
    assert.equal(result.exit, EXIT.refused);
    assert.equal(JSON.parse(result.stdout).ok, false);
    assert.deepEqual(requests, [`GET ${contextPath}`, `GET ${auditPath}`]);
  }, {
    [auditPath]: { body: { source: "durable", offset: 0, limit: 1000, chain: { ok: true, truncated: true }, events: [event] } },
  });
});

test("durable audit refuses a smaller page limit before treating a short page as final", async () => {
  const chain = { ok: true, truncated: false, count: 1001, headHash: "abc123", scope: "global-ledger" };
  await withServer(async (env, requests) => {
    const result = await main(["audit", "--json"], env);
    assert.equal(result.exit, EXIT.refused);
    assert.match(JSON.parse(result.stdout).error.message, /different audit page/);
    assert.deepEqual(requests, [`GET ${contextPath}`, `GET ${auditPath}`]);
  }, {
    [auditPath]: { body: { source: "durable", offset: 0, limit: 1, chain, events: [event] } },
  });
});

test("a redirect cannot send the CLI to a second endpoint", async () => {
  await withServer(async (env, requests) => {
    const result = await main(["connectors", "--json"], env);
    assert.equal(result.exit, EXIT.refused);
    assert.equal(JSON.parse(result.stdout).error.code, "redirect_refused");
    assert.deepEqual(requests, [`GET ${contextPath}`]);
  }, { [contextPath]: { status: 302, location: connectorsPath } });
});

test("a base URL with a query or fragment delimiter is refused before sending a request", async () => {
  await withServer(async (env, requests) => {
    for (const delimiter of ["?", "#"]) {
      const result = await main(["connectors", "--json"], { ...env, SIGNALGRID_BASE_URL: `${env.SIGNALGRID_BASE_URL}${delimiter}` });
      assert.equal(result.exit, EXIT.usage);
      assert.equal(JSON.parse(result.stdout).error.code, "config_invalid");
    }
    assert.deepEqual(requests, []);
  });
});

test("a non-2xx answer is an error rather than an empty connector list", async () => {
  await withServer(async (env, requests) => {
    const result = await main(["connectors", "--json"], env);
    assert.equal(result.exit, EXIT.refused);
    const envelope = JSON.parse(result.stdout);
    assert.equal(envelope.ok, false);
    assert.equal(envelope.connectors, undefined);
    assert.deepEqual(requests, [`GET ${contextPath}`, `GET ${connectorsPath}`]);
  }, { [connectorsPath]: { status: 503, body: { error: "unavailable", message: "Fixture read unavailable." } } });
});

test("an unreachable server is reported as a transport error", async () => {
  await withServer(async (env, requests) => {
    const result = await main(["audit", "--json"], env);
    assert.equal(result.exit, EXIT.unreachable);
    assert.equal(JSON.parse(result.stdout).ok, false);
    assert.ok(requests.length >= 1);
    assert.ok(requests.every((request) => request === `GET ${contextPath}`));
  }, { [contextPath]: { disconnect: true } });
});
