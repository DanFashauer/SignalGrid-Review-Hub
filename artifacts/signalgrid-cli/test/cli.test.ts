// Tests for the signalgrid CLI skeleton (#210, slice 1 of #62).
//
// main() is called directly, with globalThis.fetch replaced by a counter, so
// "nothing was sent" is asserted rather than assumed. The launcher is also run
// as a real process once, because a bin that cannot start is the one failure
// main() can never show.
//
// Run: pnpm --filter @workspace/signalgrid-cli run test

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "../src/cli.ts";
import { CliError, EXIT, readConfig } from "../src/client.ts";

const here = dirname(fileURLToPath(import.meta.url));

async function withFetchCounter<T>(fn: () => Promise<T>): Promise<{ result: T; calls: number }> {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    throw new Error("the CLI skeleton must not send a request");
  }) as typeof fetch;
  try {
    return { result: await fn(), calls };
  } finally {
    globalThis.fetch = real;
  }
}

test("help prints usage, exit 0", async () => {
  const { result: r, calls } = await withFetchCounter(() => main(["--help"], {}));
  assert.equal(r.exit, EXIT.ok);
  for (const c of ["decide", "explain", "signals", "audit", "escapes", "connectors"]) {
    assert.match(r.stdout, new RegExp(`signalgrid ${c}\\b`), `help names ${c}`);
  }
  assert.equal(r.stderr, "");
  assert.equal(calls, 0);
});

test("help --json is one parseable object naming the commands", async () => {
  const r = await main(["--help", "--json"], {});
  assert.equal(r.exit, EXIT.ok);
  const body = JSON.parse(r.stdout) as { ok: boolean; commands: { name: string }[] };
  assert.equal(body.ok, true);
  assert.deepEqual(body.commands.map((c) => c.name), ["decide", "explain", "signals", "audit", "escapes", "pilot-report", "connectors"]);
});

test("unknown command exits nonzero", async () => {
  const env = { SIGNALGRID_BASE_URL: "http://127.0.0.1:8080/api", SIGNALGRID_TENANT: "t", SIGNALGRID_TOKEN: "x" };
  const { result: r, calls } = await withFetchCounter(() => main(["bogus"], env));
  assert.equal(r.exit, EXIT.usage);
  assert.notEqual(r.exit, 0);
  assert.match(r.stderr, /unknown command "bogus"/);
  assert.equal(r.stdout, "");
  assert.equal(calls, 0, "no HTTP request is sent");
});

test("an inherited key is not a command", async () => {
  const r = await main(["constructor"], {});
  assert.equal(r.exit, EXIT.usage);
  assert.match(r.stderr, /unknown command/);
});

test("no command is a usage error, not help", async () => {
  const r = await main([], {});
  assert.equal(r.exit, EXIT.usage);
  assert.match(r.stderr, /no command given/);
});

test("an unknown option is a usage error, in JSON mode too", async () => {
  const r = await main(["audit", "--bogus", "--json"], {});
  assert.equal(r.exit, EXIT.usage);
  const body = JSON.parse(r.stdout) as { ok: boolean; error: { code: string; exit: number } };
  assert.equal(body.ok, false);
  assert.equal(body.error.code, "usage");
  assert.equal(body.error.exit, EXIT.usage);
});

test("unbuilt write operations refuse and send nothing", async () => {
  const env = { SIGNALGRID_BASE_URL: "http://127.0.0.1:8080/api", SIGNALGRID_TENANT: "t", SIGNALGRID_TOKEN: "x" };
  for (const args of [["decide"], ["connectors", "sync", "conn_fixture"]]) {
    const { result: r, calls } = await withFetchCounter(() => main(args, env));
    assert.notEqual(r.exit, EXIT.ok, `${args.join(" ")} must not exit 0`);
    assert.match(r.stderr, /nothing was sent/);
    assert.equal(calls, 0);
  }
});

// `decide` reports a verdict only when the answer names the person it was asked about.
async function decideAnswered(subject: Record<string, unknown>) {
  const real = globalThis.fetch;
  const requests: string[] = [];
  globalThis.fetch = (async (input: unknown, init?: { method?: string }) => {
    const path = new URL(String(input)).pathname;
    requests.push(`${init?.method} ${path}`);
    const ids = { tenantId: "tenant_t", outcome: "allow", evidenceSnapshotId: "evid_1" };
    if (path === "/api/v1/context") return Response.json({ tenant: { id: "tenant_t" } });
    if (path === "/api/v1/decisions/evaluate") return Response.json({ decision: { decisionId: "dec_1", ...ids, ...subject } });
    if (path === "/api/v1/decisions/dec_1/evidence") {
      return Response.json({ verified: true, evidence: { id: "evid_1", decisionId: "dec_1", tenantId: "tenant_t", signalsUsed: [] } });
    }
    if (path === "/api/v1/decisions/dec_1") return Response.json({ decision: { id: "dec_1", ...ids } });
    return Response.json({}, { status: 404 });
  }) as typeof fetch;
  try {
    const env = { SIGNALGRID_BASE_URL: "http://127.0.0.1:8080/api", SIGNALGRID_TENANT: "tenant_t", SIGNALGRID_TOKEN: "x" };
    const r = await main(["decide", "--identity", "nurse_1", "--device", "ipad_7", "--workflow", "med_pass", "--allow-write", "--json"], env);
    return { exit: r.exit, json: JSON.parse(r.stdout), text: r.stdout + r.stderr, requests };
  } finally {
    globalThis.fetch = real;
  }
}

test("decide: an answer about the requested subject is reported", async () => {
  const r = await decideAnswered({ subjectId: "nurse_1" });
  assert.equal(r.exit, EXIT.ok, r.text);
  assert.equal(r.json.decision.outcome, "allow");
});

test("decide: an answer about another subject, or one that names none, is refused", async () => {
  for (const subject of [{ subjectId: "nurse_other" }, {}, { subjectId: null }, { subjectId: "" }, { subjectId: "NURSE_1" }, { subjectId: ["nurse_1"] }]) {
    const r = await decideAnswered(subject);
    assert.equal(r.exit, EXIT.refused, JSON.stringify(subject));
    assert.equal(r.json.ok, false);
    assert.equal(r.json.error.code, "subject_mismatch");
    // The decision exists on the server, so the refusal names it; the other person is not named.
    assert.equal(r.json.error.decisionId, "dec_1");
    assert.equal(r.json.decision, undefined);
    assert.doesNotMatch(r.text, /nurse_other/);
    assert.deepEqual(r.requests, ["GET /api/v1/context", "POST /api/v1/decisions/evaluate"]);
  }
});

test("one leading -- separator is dropped", async () => {
  const r = await main(["--", "--help"], {});
  assert.equal(r.exit, EXIT.ok);
});

test("readConfig refuses missing values and names them", () => {
  assert.throws(
    () => readConfig({}),
    (e: unknown) => e instanceof CliError && e.code === "config_missing" && e.exit === EXIT.usage &&
      /SIGNALGRID_BASE_URL, SIGNALGRID_TENANT, SIGNALGRID_TOKEN/.test(e.message),
  );
});

test("readConfig refuses a remote host and a non-URL", () => {
  const base = { SIGNALGRID_TENANT: "t", SIGNALGRID_TOKEN: "x" };
  assert.throws(() => readConfig({ ...base, SIGNALGRID_BASE_URL: "https://example.com/api" }), (e: unknown) => e instanceof CliError && e.code === "config_invalid");
  assert.throws(() => readConfig({ ...base, SIGNALGRID_BASE_URL: "not a url" }), (e: unknown) => e instanceof CliError && e.code === "config_invalid");
});

test("readConfig strips userinfo from the display form", () => {
  const cfg = readConfig({ SIGNALGRID_BASE_URL: "http://user:pw@localhost:8080/api/", SIGNALGRID_TENANT: "t", SIGNALGRID_TOKEN: "x" });
  assert.equal(cfg.display, "http://localhost:8080/api");
  assert.equal(cfg.baseUrl, "http://user:pw@localhost:8080/api");
  assert.doesNotMatch(cfg.display, /pw/);
});

test("the launcher starts and prints help", () => {
  const r = spawnSync(process.execPath, [resolve(here, "../bin/signalgrid.mjs"), "--help"], { encoding: "utf8", timeout: 60_000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /signalgrid connectors/);
});

// `escapes`: unknown-to-trusted escapes in recorded decisions.
const PROVEN = {
  identityEnabled: true,
  deviceManaged: true,
  deviceCompliance: "compliant",
  deviceEncrypted: true,
  osSupported: true,
  postureFreshness: "fresh",
  localAuthorityState: "verified",
  managementHealthState: "healthy",
};

interface Recorded {
  outcome?: string;
  facts?: Record<string, unknown>;
  verified?: boolean;
  createdAt?: string;
  snapshot?: Record<string, unknown>;
  row?: Record<string, unknown>;
}

async function escapesOf(recorded: Recorded[], options: { total?: number; limited?: boolean; metrics?: unknown; source?: unknown } = {}) {
  const decisions = recorded.map((r, i) => ({
    id: `dec_${i}`, tenantId: "tenant_t", identityId: "person_secret", deviceId: "device_secret",
    outcome: r.outcome ?? "allow", createdAt: r.createdAt ?? `2026-12-10T1${i}:00:00.000Z`, evidenceSnapshotId: `evid_${i}`, ...r.row,
  }));
  const requests: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: { method?: string }) => {
    const path = new URL(String(input)).pathname;
    requests.push(`${init?.method} ${path}`);
    const evidenceOf = /^\/api\/v1\/decisions\/dec_(\d+)\/evidence$/.exec(path);
    if (path === "/api/v1/context") return Response.json({ tenant: { id: "tenant_t" } });
    if (path === "/api/v1/decisions") return Response.json({ decisions, total: options.total ?? decisions.length, source: "source" in options ? options.source : "memory" });
    if (path === "/api/v1/metrics") return Response.json({ metrics: "metrics" in options ? options.metrics : { window: { capped: false } } });
    if (!evidenceOf) return Response.json({}, { status: 404 });
    if (options.limited) return Response.json({}, { status: 429 });
    const i = Number(evidenceOf[1]);
    return Response.json({
      verified: recorded[i]!.verified ?? true,
      evidence: { id: `evid_${i}`, decisionId: `dec_${i}`, tenantId: "tenant_t", signalsUsed: [], evidence: { ...PROVEN, ...recorded[i]!.facts }, ...recorded[i]!.snapshot },
    });
  }) as typeof fetch;
  try {
    const env = { SIGNALGRID_BASE_URL: "http://127.0.0.1:8080/api", SIGNALGRID_TENANT: "tenant_t", SIGNALGRID_TOKEN: "x" };
    const machine = await main(["escapes", "--json"], env);
    const human = await main(["escapes"], env);
    return { exit: machine.exit, json: JSON.parse(machine.stdout), human: human.stdout, requests };
  } finally {
    globalThis.fetch = real;
  }
}

test("escapes: proven allows give none, read only the allows' evidence, and only with GET", async () => {
  const r = await escapesOf([{}, { outcome: "deny" }]);
  assert.equal(r.exit, EXIT.ok, r.human);
  assert.equal(r.json.ok, true);
  assert.deepEqual(r.json.escapes, []);
  assert.deepEqual([r.json.read, r.json.allow], [2, 1]);
  assert.deepEqual([r.json.first, r.json.last], ["2026-12-10T10:00:00.000Z", "2026-12-10T11:00:00.000Z"]);
  assert.match(r.human, /escapes\s+0 \(expected 0\)/);
  const once = ["GET /api/v1/context", "GET /api/v1/decisions", "GET /api/v1/metrics", "GET /api/v1/decisions/dec_0/evidence"];
  assert.deepEqual(r.requests, [...once, ...once]);
  assert.doesNotMatch(r.human + JSON.stringify(r.json), /person_secret|device_secret/);
});

test("escapes: an allow with a part 1 field unknown or absent is listed and exits 1", async () => {
  for (const field of ["identityEnabled", "deviceManaged", "deviceCompliance", "deviceEncrypted", "osSupported"]) {
    for (const value of ["unknown", undefined]) {
      const r = await escapesOf([{}, { facts: { [field]: value } }]);
      assert.equal(r.exit, EXIT.refused, `${field} ${value}`);
      assert.deepEqual(r.json.escapes, ["dec_1"], `${field} ${value}`);
      assert.match(r.human, /escapes\s+1 \(expected 0\)\n  dec_1/);
    }
  }
});

test("escapes: posture that is not fresh is an escape", async () => {
  for (const postureFreshness of ["stale", "expired", "missing", "unknown", undefined]) {
    const r = await escapesOf([{ facts: { postureFreshness } }]);
    assert.deepEqual(r.json.escapes, ["dec_0"], String(postureFreshness));
  }
});

test("escapes: silent local authority is counted apart and does not change the exit", async () => {
  const r = await escapesOf([{ facts: { localAuthorityState: "unverified" } }]);
  assert.equal(r.exit, EXIT.ok, r.human);
  assert.deepEqual(r.json.escapes, []);
  assert.deepEqual(r.json.allowedWithoutAnswer, { localAuthority: 1, managementHealth: 0 });
  const both = await escapesOf([{ facts: { localAuthorityState: undefined, managementHealthState: "unknown" } }]);
  assert.deepEqual(both.json.allowedWithoutAnswer, { localAuthority: 1, managementHealth: 1 });
});

test("escapes: a partial list exits 1 even with no escapes", async () => {
  const r = await escapesOf([{}], { total: 5 });
  assert.equal(r.exit, EXIT.refused);
  assert.equal(r.json.ok, false);
  assert.match(r.human, /^PARTIAL: read 1 of 5\n/);
});

test("escapes: a history the API has shortened is partial, though total matches the list", async () => {
  const r = await escapesOf([{}], { metrics: { window: { capped: true } } });
  assert.equal(r.exit, EXIT.refused);
  assert.deepEqual([r.json.ok, r.json.partial, r.json.olderDropped], [false, true, true]);
  assert.deepEqual([r.json.read, r.json.total], [1, 1]);
  assert.equal(r.human.split("\n")[0], "PARTIAL: the API's memory has dropped older decisions.");
  assert.match(r.human, /decisions read\s+1 of 1 still held/);
});

test("escapes: a complete list from the database is not partial because the API's memory is capped", async () => {
  const capped = { metrics: { window: { capped: true } }, source: "durable" };
  const r = await escapesOf([{}], capped);
  assert.equal(r.exit, EXIT.ok, r.human);
  assert.deepEqual([r.json.ok, r.json.partial, r.json.olderDropped, r.json.source], [true, false, false, "durable"]);
  assert.doesNotMatch(r.human, /PARTIAL|still held/);
  // The database's own limits and a real escape still count.
  const short = await escapesOf([{}], { ...capped, total: 5 });
  assert.equal(short.exit, EXIT.refused);
  assert.match(short.human, /^PARTIAL: read 1 of 5\n/);
  assert.equal((await escapesOf([{ facts: { deviceManaged: "unknown" } }], capped)).exit, EXIT.refused);
});

test("escapes: a list whose source is missing or unrecognised is partial, whatever the memory says", async () => {
  for (const source of [undefined, null, "", "database", "Durable", ["durable"]]) {
    for (const capped of [false, true]) {
      const r = await escapesOf([{}], { source, metrics: { window: { capped } } });
      const name = `${JSON.stringify(source)} capped ${capped}`;
      assert.equal(r.exit, EXIT.refused, name);
      assert.deepEqual([r.json.ok, r.json.partial, r.json.olderDropped, r.json.source], [false, true, capped, null], name);
      assert.match(r.human, /^PARTIAL: the API did not say whether this list came from its database or from its memory/, name);
    }
  }
});

test("escapes: only a list from the database says, once, what an older database can lack", async () => {
  const sentence = "Decisions that the two app workflow routes made before they saved to the database can be missing in an older database.";
  for (const [exit, recorded, options] of [
    [EXIT.ok, [{}], {}],
    [EXIT.refused, [{ facts: { deviceManaged: "unknown" } }], {}],
    [EXIT.refused, [{}], { total: 5 }],
    [EXIT.refused, [{ outcome: "deny" }], {}],
  ] as const) {
    for (const source of ["durable", "memory"]) {
      const r = await escapesOf([...recorded], { ...options, source });
      const name = `${source}: ${r.human}`;
      assert.equal(r.exit, exit, name);
      assert.equal(r.human.split(sentence).length - 1, source === "durable" ? 1 : 0, name);
      if (source === "durable") assert.ok(r.human.trimEnd().endsWith(`\n${sentence}`), name);
      // Both routes save their decisions now, so the old warning must not come back in either form.
      assert.equal("mayNotCoverWithDatabase" in r.json, false, name);
      assert.doesNotMatch(r.human + JSON.stringify(r.json), /may not be covered|\/v1\/app-workflows\//, name);
    }
  }
  // An unnamed source is partial already; it is not taken for a database.
  assert.ok(!(await escapesOf([{}], { source: undefined })).human.includes(sentence));
});

test("escapes: with no allow decision there is no pass", async () => {
  const r = await escapesOf([{ outcome: "deny" }]);
  assert.equal(r.exit, EXIT.refused);
  assert.equal(r.json.ok, false);
  assert.equal(r.json.nothingToCheck, true);
  assert.match(r.human, /nothing to check[\s\S]*escapes\s+not checked/);
});

test("escapes: evidence that cannot be vouched for, or a rate limit, gives a named error and no counts", async () => {
  for (const [code, recorded, options] of [
    ["evidence_unverified", [{ verified: false }], {}],
    ["malformed_answer", [{ snapshot: { decisionId: "dec_other" } }], {}],
    ["malformed_answer", [{ snapshot: { tenantId: "tenant_other" } }], {}],
    ["malformed_answer", [{ facts: { deviceCompliance: "mostly" } }], {}],
    ["malformed_answer", [{ facts: { managementHealthState: "fine" } }], {}],
    ["malformed_answer", [{ createdAt: "7" }], {}],
    ["malformed_answer", [{}], { total: 0 }],
    ["malformed_answer", [{}, { outcome: "deny", row: { id: "dec_0" } }], {}],
    ["malformed_answer", [{ outcome: "deny", row: { tenantId: "tenant_other" } }, {}], {}],
    ["malformed_answer", [{}], { metrics: undefined }],
    ["malformed_answer", [{}], { metrics: { window: {} } }],
    ["malformed_answer", [{}], { metrics: { window: { capped: "false" } } }],
    ["rate_limited", [{}], { limited: true }],
  ] as const) {
    const r = await escapesOf([...recorded], options);
    assert.equal(r.exit, EXIT.refused, code);
    assert.equal(r.json.error.code, code);
    assert.equal(r.json.read, undefined);
    assert.equal(r.json.escapes, undefined);
    assert.equal(r.human, "");
  }
});
