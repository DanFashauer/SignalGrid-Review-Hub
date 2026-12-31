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

// `explain <id> --since <earlierId>`: two recorded decisions for one device, compared.
const later = {
  ...decision,
  deviceId: "device_fixture",
  workflowId: "workflow_fixture",
  createdAt: "2026-12-10T16:00:00.000Z",
  outcome: "deny",
  reasonCodes: ["IDENTITY_DISABLED"],
  matchedRules: [{ ruleId: "rule_identity" }],
};
const before = {
  ...later,
  id: "dec_earlier",
  createdAt: "2026-12-10T15:00:00.000Z",
  outcome: "allow",
  reasonCodes: ["ALL_CLEAR"],
  matchedRules: [{ ruleId: "rule_allow" }],
  evidenceSnapshotId: "evid_earlier",
};
const facts = { identityEnabled: true, deviceCompliance: "compliant", tags: ["a"] };
const earlierPath = `/api/v1/decisions/${before.id}`;

function pair(changes: { later?: object; earlier?: object; laterSnapshot?: object; earlierSnapshot?: object } = {}) {
  const snapshot = (of: typeof before, fields: object, extra: object) => ({
    body: {
      verified: true,
      evidence: { ...evidence, id: of.evidenceSnapshotId, decisionId: of.id, evidence: fields, coreNormalizationVersion: 1, ...extra },
    },
  });
  return {
    [decisionPath]: { body: { decision: { ...later, ...changes.later }, stepUp: null } },
    [evidencePath]: snapshot(later, { ...facts, identityEnabled: false }, changes.laterSnapshot ?? {}),
    [earlierPath]: { body: { decision: { ...before, ...changes.earlier }, stepUp: null } },
    [`${earlierPath}/evidence`]: snapshot(before, facts, changes.earlierSnapshot ?? {}),
  };
}

async function since(overrides: Record<string, Reply>, argv = ["explain", later.id, "--since", before.id]) {
  let answer!: { human: string; json: Record<string, any>; exit: number; requests: string[] };
  await withServer(async (env, requests) => {
    const machine = await main([...argv, "--json"], env);
    const sent = [...requests];
    const human = await main(argv, env);
    answer = { human: human.stdout, json: JSON.parse(machine.stdout), exit: machine.exit, requests: sent };
  }, overrides);
  return answer;
}

test("explain --since lists the one evidence field that changed, using only GET requests", async () => {
  const { human, json, exit, requests } = await since(pair());
  assert.equal(exit, EXIT.ok, JSON.stringify(json));
  assert.deepEqual(json.evidence, [{ field: "identityEnabled", earlier: true, later: false }]);
  assert.deepEqual(json.reasonCodes, { added: ["IDENTITY_DISABLED"], removed: ["ALL_CLEAR"] });
  assert.deepEqual(json.matchedRules, { added: ["rule_identity"], removed: ["rule_allow"] });
  assert.equal(json.sameVerdict, false);
  assert.equal(json.coreNormalizationChanged, false);
  assert.match(human, /^What differs\nperson same, workflow same, policy version same\n/);
  assert.match(human, /identityEnabled\s+true\s+false/);
  assert.doesNotMatch(human, /derives the evidence|Why/);
  assert.deepEqual(requests, [contextPath, decisionPath, evidencePath, earlierPath, `${earlierPath}/evidence`].map((path) => `GET ${path}`));
});

test("explain --since says when the verdict is the same and the evidence still changed", async () => {
  const { human, json } = await since(pair({ earlier: { outcome: "deny" } }));
  assert.equal(json.sameVerdict, true);
  assert.equal(json.evidence.length, 1);
  assert.match(human, /verdict\s+the same/);
});

test("explain --since names a different person, workflow and policy version first", async () => {
  const { human, json } = await since(pair({ earlier: { identityId: "other", workflowId: "other", policyVersionId: "other" } }));
  assert.deepEqual(json.asked, { person: "different", workflow: "different", policyVersion: "different" });
  assert.match(human.split("\n")[1]!, /person different, workflow different, policy version different \(.*same question\)/);
});

test("explain --since prints \"not recorded\" for a field on one side, and only names a changed list", async () => {
  const { json } = await since(pair({
    earlierSnapshot: { evidence: { tags: ["a"], gone: null } },
    laterSnapshot: { evidence: { tags: ["b"], added: "yes" } },
  }));
  assert.deepEqual(json.evidence, [
    { field: "added", earlier: "not recorded", later: "yes" },
    { field: "gone", earlier: null, later: "not recorded" },
    { field: "tags", earlier: "changed", later: "changed" },
  ]);
});

test("explain --since says when the code that derives the evidence changed or is on one side only", async () => {
  for (const coreNormalizationVersion of [2, undefined]) {
    const { human, json } = await since(pair({ earlierSnapshot: { coreNormalizationVersion } }));
    assert.equal(json.coreNormalizationChanged, true);
    assert.match(human, /code that derives the evidence also changed/);
  }
});

test("explain --since allows two decisions recorded at the same time", async () => {
  assert.equal((await since(pair({ earlier: { createdAt: later.createdAt } }))).exit, EXIT.ok);
});

for (const [name, overrides, code] of [
  ["a different device", pair({ earlier: { deviceId: "device_other" } }), "since_other_device"],
  ["no device on either side", pair({ earlier: { deviceId: undefined }, later: { deviceId: undefined } }), "since_other_device"],
  ["a --since decision recorded later", pair({ earlier: { createdAt: "2026-12-10T17:00:00.000Z" } }), "since_not_earlier"],
  ["an unreadable time", pair({ earlier: { createdAt: "7" } }), "since_time_unreadable"],
  ["an unverified earlier snapshot", { ...pair(), [`${earlierPath}/evidence`]: { body: { verified: false, evidence: { ...evidence, id: before.evidenceSnapshotId, decisionId: before.id, evidence: facts } } } }, "evidence_unverified"],
  ["a snapshot of another decision", pair({ earlierSnapshot: { decisionId: "dec_other" } }), "malformed_answer"],
  ["a snapshot of another tenant", pair({ laterSnapshot: { tenantId: "tenant_other" } }), "malformed_answer"],
  ["a snapshot with no evidence fields", pair({ laterSnapshot: { evidence: null } }), "malformed_answer"],
] as const) {
  test(`explain --since refuses ${name} and prints no comparison`, async () => {
    const { human, json, exit } = await since(overrides);
    assert.equal(exit, EXIT.refused);
    assert.equal(json.ok, false);
    assert.equal(json.error.code, code);
    assert.equal(json.evidence, undefined);
    assert.equal(human, "");
  });
}

test("explain --since refuses the same id twice before any request", async () => {
  const { json, exit, requests } = await since(pair(), ["explain", later.id, "--since", later.id]);
  assert.equal(exit, EXIT.usage);
  assert.equal(json.error.code, "since_same_decision");
  assert.deepEqual(requests, []);
});

test("--since is refused on every other command before any request", async () => {
  await withServer(async (env, requests) => {
    for (const argv of [["signals", later.id], ["audit"], ["connectors"], ["decide"]]) {
      const result = await main([...argv, "--since", before.id, "--json"], env);
      assert.equal(result.exit, EXIT.usage);
      assert.match(JSON.parse(result.stdout).error.message, /does not accept --since/);
    }
    assert.deepEqual(requests, []);
  });
});

// `pilot-report`: the pilot questions the recorded evidence can answer, counted by device and by decision.
type Seen = [device: string, facts: Record<string, unknown>];
const metricsPath = "/api/v1/metrics";
const listPath = "/api/v1/decisions";
const well = { deviceCompliance: "compliant", postureFreshness: "fresh", localAuthorityState: "verified" };
const stale = { ...well, postureFreshness: "stale" };
const neverSynced = { deviceCompliance: "compliant", postureFreshness: "missing", localAuthorityState: "unverified" };
const nine: Seen[] = [
  ["device_ward_01", well], ["device_ward_01", well],
  ["device_ward_04", well],
  ["device_ward_02", { ...well, deviceCompliance: "non_compliant" }],
  ["device_byod_01", { deviceCompliance: "unknown", postureFreshness: "fresh", localAuthorityState: "unverified" }],
  ["device_ward_03", stale], ["device_ward_03", stale],
  ["device_ward_05", neverSynced], ["device_ward_05", neverSynced],
];

interface PilotOptions {
  total?: number;
  window?: unknown;
  /** What the API says about where the list came from: its memory, unless named here. Undefined leaves it out. */
  source?: unknown;
  /** Replaces the evidence answer of the first decision. */
  firstEvidence?: Reply;
  /** Changes the first entry of the decision list. */
  firstEntry?: object;
}

async function pilot(seen: Seen[], options: PilotOptions = {}) {
  const list = seen.map(([deviceId], i) => ({
    ...decision, id: `dec_${i}`, evidenceSnapshotId: `evid_${i}`, deviceId, createdAt: `2026-12-10T15:0${i}:00.000Z`,
  }));
  const overrides: Record<string, Reply> = {
    [listPath]: { body: { decisions: list.map((entry, i) => (i === 0 ? { ...entry, ...options.firstEntry } : entry)), total: options.total ?? list.length, source: "source" in options ? options.source : "memory" } },
    [metricsPath]: { body: { metrics: { window: options.window ?? { capped: false, maxPerTenant: 5000 } } } },
  };
  seen.forEach(([, facts], i) => {
    overrides[`${listPath}/dec_${i}/evidence`] = {
      body: { verified: true, evidence: { ...evidence, id: `evid_${i}`, decisionId: `dec_${i}`, evidence: facts } },
    };
  });
  if (options.firstEvidence) overrides[`${listPath}/dec_0/evidence`] = options.firstEvidence;
  return since(overrides, ["pilot-report"]);
}

test("pilot-report counts six devices: 4 fresh, 1 compliant but stale, 2 with context missing, 1 never synced", async () => {
  const { human, json, exit, requests } = await pilot(nine);
  assert.equal(exit, EXIT.ok, JSON.stringify(json));
  assert.deepEqual(json.devices, { seen: 6, fresh: 4, compliantButStale: 1, contextMissing: 2, compliantNeverSynced: 1 });
  assert.deepEqual(json.decisions, { seen: 9, fresh: 5, compliantButStale: 2, contextMissing: 3, compliantNeverSynced: 2 });
  assert.equal(json.partial, false);
  assert.deepEqual([json.first, json.last], ["2026-12-10T15:00:00.000Z", "2026-12-10T15:08:00.000Z"]);
  assert.equal(json.memoryLimit, 5000);
  assert.deepEqual(requests, [contextPath, listPath, metricsPath, ...nine.map((_, i) => `${listPath}/dec_${i}/evidence`)].map((path) => `GET ${path}`));
  assert.match(human, /^1 fresh evidence[^\n]*\s4\s+5$/m);
  assert.match(human, /^3 compliant, but stale[^\n]*\s1\s+2$/m);
  assert.match(human, /^4 a launch signal missing[^\n]*\s2\s+3$/m);
  assert.match(human, /^ {2}compliant, but no sync time[^\n]*\s1\s+2$/m);
  assert.match(human, /decisions read\s+9 of 9/);
  assert.match(human, /at most 5000/);
});

test("pilot-report says questions 2, 5 and 6 are not measured, never a zero", async () => {
  const { human, json } = await pilot(nine);
  assert.deepEqual(json.notMeasured.map((item: { question: number }) => item.question), [2, 5, 6]);
  for (const question of [2, 5, 6]) assert.match(human, new RegExp(`^${question} .*not measured by this command$`, "m"));
});

test("pilot-report prints no device, person or decision identifier", async () => {
  const { human, json, exit } = await pilot(nine);
  assert.equal(exit, EXIT.ok);
  for (const text of [human, JSON.stringify(json)]) assert.doesNotMatch(text, /device_ward|device_byod|identity_fixture|dec_\d|evid_\d/);
});

test("pilot-report: a device that was fresh once and stale once is not fresh every time", async () => {
  const { json } = await pilot([["device_a", well], ["device_a", stale]]);
  assert.deepEqual(json.devices, { seen: 1, fresh: 0, compliantButStale: 1, contextMissing: 0, compliantNeverSynced: 0 });
  assert.equal(json.decisions.fresh, 1);
});

for (const [name, facts, expected] of [
  ["expired evidence is stale", { ...well, postureFreshness: "expired" }, { compliantButStale: 1, contextMissing: 0, compliantNeverSynced: 0 }],
  ["stale evidence on a non-compliant device is not a false green", { ...stale, deviceCompliance: "non_compliant" }, { compliantButStale: 0, contextMissing: 0, compliantNeverSynced: 0 }],
  ["an unknown freshness is missing context, not a missing sync time", { ...well, postureFreshness: "unknown" }, { compliantButStale: 0, contextMissing: 1, compliantNeverSynced: 0 }],
  ["withheld local authority is an answer, not a silence", { ...well, localAuthorityState: "withheld" }, { compliantButStale: 0, contextMissing: 0, compliantNeverSynced: 0 }],
  ["absent fields count as missing", {}, { compliantButStale: 0, contextMissing: 1, compliantNeverSynced: 0 }],
] as const) {
  test(`pilot-report: ${name}`, async () => {
    const { json, exit } = await pilot([["device_a", facts]]);
    assert.equal(exit, EXIT.ok, JSON.stringify(json));
    const { seen: _seen, fresh, ...rest } = json.devices;
    assert.deepEqual(rest, expected);
    assert.equal(fresh, "postureFreshness" in facts && facts.postureFreshness === "fresh" ? 1 : 0);
  });
}

test("pilot-report: a list shorter than the total is PARTIAL in both views and exits 1", async () => {
  const { human, json, exit } = await pilot(nine, { total: 240 });
  assert.equal(exit, EXIT.refused);
  assert.deepEqual([json.ok, json.partial, json.read, json.total], [false, true, 9, 240]);
  assert.equal(json.headline[0], "PARTIAL: read 9 of 240");
  assert.match(human, /^PARTIAL: read 9 of 240\n/);
});

test("pilot-report: a memory that dropped older decisions is PARTIAL though the total matches", async () => {
  const { human, json, exit } = await pilot(nine, { window: { capped: true, maxPerTenant: 5000 } });
  assert.equal(exit, EXIT.refused);
  assert.deepEqual([json.ok, json.partial, json.olderDropped], [false, true, true]);
  assert.match(human, /^PARTIAL: the API's memory has dropped older decisions/);
});

test("pilot-report: only a list from the database says, once, what an older database can lack", async () => {
  const sentence = "Decisions that the two app workflow routes made before they saved to the database can be missing in an older database.";
  for (const [seen, options, exit] of [[nine, {}, EXIT.ok], [nine, { total: 240 }, EXIT.refused], [[], {}, EXIT.refused]] as const) {
    for (const source of ["durable", "memory"]) {
      const { human, json, exit: code } = await pilot([...seen], { ...options, source });
      const name = `${source}: ${human}`;
      assert.equal(code, exit, name);
      assert.equal(human.split(sentence).length - 1, source === "durable" ? 1 : 0, name);
      if (source === "durable") assert.ok(human.trimEnd().endsWith(`\n${sentence}`), name);
      // Both routes save their decisions now, so the old warning must not come back in either form.
      assert.equal("mayNotCoverWithDatabase" in json, false, name);
      assert.doesNotMatch(human + JSON.stringify(json), /may not be covered|\/v1\/app-workflows\//, name);
    }
  }
});

test("pilot-report: a list whose source is missing or unrecognised is PARTIAL in both views and exits 1", async () => {
  const older = "can be missing in an older database";
  for (const source of [undefined, null, "", "database", "Durable", ["durable"]]) {
    const { human, json, exit } = await pilot(nine, { source });
    const name = `${JSON.stringify(source)}: ${human}`;
    assert.equal(exit, EXIT.refused, name);
    assert.deepEqual([json.ok, json.partial, json.olderDropped], [false, true, false], name);
    assert.match(json.headline[0], /^PARTIAL: the API did not say whether this list came from its database or from its memory, so decisions may be missing/, name);
    assert.ok(human.startsWith(`${json.headline[0]}\n`), name);
    // An unnamed source is not taken for a database.
    assert.ok(!human.includes(older), name);
  }
});

test("pilot-report: with no decisions there is nothing to report, and no count is printed", async () => {
  const { human, json, exit } = await pilot([]);
  assert.equal(exit, EXIT.refused);
  assert.equal(json.nothingToReport, true);
  assert.deepEqual([json.devices, json.decisions], [null, null]);
  assert.match(human, /There is nothing to report/);
  assert.doesNotMatch(human, /%|fresh evidence/);
});

const firstSnapshot = { ...evidence, id: "evid_0", decisionId: "dec_0", evidence: well };
for (const [name, options, code] of [
  ["evidence that does not verify", { firstEvidence: { body: { verified: false, evidence: firstSnapshot } } }, "evidence_unverified"],
  ["the evidence of another decision", { firstEvidence: { body: { verified: true, evidence: { ...firstSnapshot, decisionId: "dec_9" } } } }, "malformed_answer"],
  ["the evidence of another tenant", { firstEvidence: { body: { verified: true, evidence: { ...firstSnapshot, tenantId: "tenant_other" } } } }, "malformed_answer"],
  ["an unknown freshness word", { firstEvidence: { body: { verified: true, evidence: { ...firstSnapshot, evidence: { ...well, postureFreshness: "recent" } } } } }, "malformed_answer"],
  ["a decision with no device", { firstEntry: { deviceId: undefined } }, "malformed_answer"],
  ["a memory limit that is not a number", { window: { capped: false } }, "malformed_answer"],
  ["a rate limit part of the way", { firstEvidence: { status: 429, body: { error: "rate_limited" } } }, "rate_limited"],
] as [string, PilotOptions, string][]) {
  test(`pilot-report refuses ${name} and prints no counts`, async () => {
    const { human, json, exit } = await pilot(nine, options);
    assert.equal(exit, EXIT.refused);
    assert.equal(json.ok, false);
    assert.equal(json.error.code, code);
    assert.equal(json.devices, undefined);
    assert.equal(human, "");
  });
}

test("pilot-report takes no operand and no option of another command", async () => {
  await withServer(async (env, requests) => {
    for (const argv of [["pilot-report", "extra"], ["pilot-report", "--limit", "5"], ["pilot-report", "--allow-write"]]) {
      assert.equal((await main([...argv, "--json"], env)).exit, EXIT.usage);
    }
    assert.deepEqual(requests, []);
  });
});

// `connectors --max-age <minutes>`: the age is the answer's own `timestamp` minus `lastSyncAt`, never this machine's clock.
const answeredAt = "2026-12-26T12:00:00.000Z";
const syncedAt = (minutesBefore: number): string => new Date(Date.parse(answeredAt) - minutesBefore * 60_000).toISOString();
const aged = (id: string, lastSyncAt: unknown, status = "healthy") => ({ ...connector, id, status, lastSyncAt });
const connectorsAnswer = (connectors: unknown[], timestamp: unknown = answeredAt): Record<string, Reply> =>
  ({ [connectorsPath]: { body: { connectors, timestamp } } });

for (const [name, source, result, ageMinutes] of [
  ["healthy and recent", aged("conn_a", syncedAt(5)), "current", 5],
  ["an age exactly at the limit", aged("conn_a", syncedAt(120)), "current", 120],
  ["one millisecond over the limit", aged("conn_a", new Date(Date.parse(syncedAt(120)) - 1).toISOString()), "too old", 121],
  ["an age over the limit", aged("conn_a", syncedAt(500)), "too old", 500],
  ["no last sync", aged("conn_a", null), "never synced", null],
  ["the status never_synced beside a recent time", aged("conn_a", syncedAt(5), "never_synced"), "never synced", null],
  ["degraded and recent", aged("conn_a", syncedAt(5), "degraded"), "degraded", 5],
  ["degraded and old", aged("conn_a", syncedAt(500), "degraded"), "degraded", 500],
  ["a last sync that is not a time", aged("conn_a", "yesterday"), "time not usable", null],
  ["a last sync that is only a number", aged("conn_a", "7"), "time not usable", null],
  ["a missing lastSyncAt field", aged("conn_a", undefined), "time not usable", null],
  ["a last sync later than the answer", aged("conn_a", syncedAt(-1)), "time not usable", null],
] as const) {
  test(`connectors --max-age: ${name} is "${result}"`, async () => {
    await withServer(async (env, requests) => {
      const passes = result === "current";
      const machine = await main(["connectors", "--max-age", "120", "--json"], env);
      assert.equal(machine.exit, passes ? EXIT.ok : EXIT.refused, machine.stdout);
      const envelope = JSON.parse(machine.stdout);
      assert.equal(envelope.ok, passes);
      assert.equal(envelope.connectors.length, 1);
      assert.equal(envelope.connectors[0].id, "conn_a");
      assert.equal(envelope.connectors[0].result, result);
      assert.equal(envelope.connectors[0].ageMinutes, ageMinutes);

      const human = await main(["connectors", "--max-age", "120"], env);
      assert.equal(human.exit, machine.exit);
      const row = human.stdout.split("\n").find((line) => line.startsWith("conn_a"));
      assert.ok(row?.endsWith(result), human.stdout);
      assert.match(human.stdout, /not that every device in it reported recently/);
      assert.deepEqual(requests, [contextPath, connectorsPath, contextPath, connectorsPath].map((path) => `GET ${path}`));
    }, connectorsAnswer([source]));
  });
}

test("connectors --max-age: one old source fails the run, and every source is still listed", async () => {
  await withServer(async (env) => {
    const result = await main(["connectors", "--max-age", "120", "--json"], env);
    assert.equal(result.exit, EXIT.refused);
    const envelope = JSON.parse(result.stdout);
    assert.equal(envelope.ok, false);
    assert.deepEqual(envelope.connectors.map((c: { id: string; result: string }) => [c.id, c.result]),
      [["conn_old", "too old"], ["conn_new", "current"]]);
  }, connectorsAnswer([aged("conn_old", syncedAt(121)), aged("conn_new", syncedAt(1))]));
});

test("connectors --max-age: a tenant with no connectors does not pass", async () => {
  await withServer(async (env) => {
    const machine = await main(["connectors", "--max-age", "120", "--json"], env);
    assert.equal(machine.exit, EXIT.refused);
    assert.equal(JSON.parse(machine.stdout).ok, false);
    const human = await main(["connectors", "--max-age", "120"], env);
    assert.equal(human.exit, EXIT.refused);
    assert.match(human.stdout, /no connectors to check/);
  }, connectorsAnswer([]));
});

for (const timestamp of [undefined, null, "soon", 7]) {
  test(`connectors --max-age: an answer with the timestamp ${JSON.stringify(timestamp)} is refused, not aged by another clock`, async () => {
    await withServer(async (env) => {
      const result = await main(["connectors", "--max-age", "120", "--json"], env);
      assert.equal(result.exit, EXIT.refused);
      const envelope = JSON.parse(result.stdout);
      assert.equal(envelope.error.code, "malformed_answer");
      assert.equal(envelope.connectors, undefined);
    }, { [connectorsPath]: { body: { connectors: [aged("conn_a", syncedAt(5))], timestamp } } });
  });
}

test("connectors --max-age: a bad limit is a usage error before any request", async () => {
  await withServer(async (env, requests) => {
    for (const limit of ["0", "-5", "1.5", "2h", "", " ", "1e3", "99999999999999999999"]) {
      const result = await main(["connectors", `--max-age=${limit}`, "--json"], env);
      assert.equal(result.exit, EXIT.usage, limit);
      assert.match(JSON.parse(result.stdout).error.message, /whole number of minutes/, limit);
    }
    assert.equal((await main(["connectors", "--max-age"], env)).exit, EXIT.usage);
    assert.deepEqual(requests, []);
  });
});

test("--max-age belongs to the connector list alone", async () => {
  await withServer(async (env, requests) => {
    for (const argv of [["connectors", "runs", connector.id], ["connectors", "sync", connector.id], ["connectors", "sync", connector.id, "--allow-write"],
      ["explain", decision.id], ["signals", decision.id], ["audit"], ["escapes"], ["decide"]]) {
      const result = await main([...argv, "--max-age", "120", "--json"], env);
      assert.equal(result.exit, EXIT.usage, argv.join(" "));
      assert.match(JSON.parse(result.stdout).error.message, /does not accept --max-age/, argv.join(" "));
    }
    assert.deepEqual(requests, []);
  });
});

test("connectors without --max-age judges nothing: an old source still exits 0 with the same fields", async () => {
  const old = aged("conn_a", syncedAt(500_000));
  await withServer(async (env) => {
    const result = await main(["connectors", "--json"], env);
    assert.equal(result.exit, EXIT.ok);
    assert.deepEqual(JSON.parse(result.stdout), { ok: true, command: "connectors", tenant: tenant.id, connectors: [old] });
  }, connectorsAnswer([old]));
});
