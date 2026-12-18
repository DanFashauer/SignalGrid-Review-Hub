import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";

// Exercise the real route body without a server, database or external request.
const source = await readFile(new URL("../src/routes/v1.ts", import.meta.url), "utf8");
const start = source.indexOf('router.get("/v1/audit",');
const end = source.indexOf('router.get("/v1/webhooks",', start);
assert.ok(start >= 0 && end > start);
const route = stripTypeScriptTypes(source.slice(start, end));
let projectDurableAuditEvent;
try {
  ({ projectDurableAuditEvent } = await import("../src/lib/audit-response.ts"));
} catch (error) {
  if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
}

const vectors = JSON.parse(await readFile(new URL("../../../fixtures/audit-response-conformance.json", import.meta.url), "utf8"));
const record = vectors.record;

async function invoke({ durable = true, rows = [record], memory = [] } = {}) {
  let handler, body, failure;
  const permissions = [];
  const chain = durable
    ? { ok: true, count: 3, truncated: false, headHash: record.hash }
    : { valid: true, length: memory.length, brokenAtSeq: null, truncated: false, evictedCount: 0 };
  const deps = {
    router: { get: (_path, fn) => { handler = fn; } },
    getAuditBackend: () => durable ? { ping() {} } : {},
    core: {
      authorizedContext: (_token, permission) => { permissions.push(permission); return { tenant: { id: "tenant_fixture" } }; },
      listAudit: () => memory, verifyAudit: () => chain,
    },
    token: () => "fixture_auditor",
    getAuditRecordsForTenant: async (tenantId) => { assert.equal(tenantId, "tenant_fixture"); return rows; },
    sharedLedgerWalk: async () => chain,
    envelope: (_req, payload) => payload,
    projectDurableAuditEvent,
  };
  new Function(...Object.keys(deps), route)(...Object.values(deps));
  await handler({ query: {} }, { json: (value) => { body = value; } }, (error) => { failure = error; });
  return { body, failure, permissions };
}

test("durable audit rows satisfy the shared web/iOS display contract without inventing a tenant sequence", async () => {
  const { body, failure, permissions } = await invoke();
  assert.equal(failure, undefined);
  const event = body.events[0];
  assert.equal(event.digest, record.hash);
  assert.equal(event.prevDigest, record.prevHash);
  assert.equal(event.recordedAt, record.ts);
  assert.equal(event.type, record.eventType);
  assert.equal(event.actor, "user:fixture_operator");
  assert.equal(event.subject, "decision_fixture");
  assert.equal(typeof event.summary, "string");
  assert.ok(Array.isArray(event.references));
  assert.equal(event.seq, null);
  assert.equal(event.digestScope, "global-ledger");
  assert.deepEqual(event.ledgerRecord, record);
  assert.deepEqual(event, { ...vectors.event, ledgerRecord: record });
  assert.equal(event.digest.slice(0, 5), "exact");
  assert.deepEqual(permissions, ["audit:read"]);
  assert.equal(body.chain.scope, "global-ledger");
});

test("the projection preserves original ledger bytes and the verifier's original global scope", async () => {
  const before = JSON.stringify(record);
  const { body } = await invoke();
  assert.equal(JSON.stringify(record), before);
  assert.equal(JSON.stringify(body.events[0].ledgerRecord), before);
  assert.equal(body.chain.count, 3);
  assert.equal(body.chain.headHash, record.hash);
});

test("a backend row with a mismatched or absent tenant is refused rather than reassigned", async () => {
  for (const tenantId of ["other_fixture", undefined]) {
    const { body, failure } = await invoke({ rows: [{ ...record, tenantId }] });
    assert.equal(body, undefined);
    assert.match(failure?.message ?? "", /tenant/i);
  }
});

test("memory audit events and their chain stay unchanged", async () => {
  const event = { id: "memory_fixture", seq: 8, digest: "memory_hash" };
  const { body, failure } = await invoke({ durable: false, memory: [event] });
  assert.equal(failure, undefined);
  assert.strictEqual(body.events[0], event);
  assert.equal(body.source, "memory");
  assert.equal(body.chain.valid, true);
});
