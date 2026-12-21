import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";

// Pins where every `/v1` call's bearer comes from (#413). A registered token
// source wins on every call, the audit read and the connector-sync trigger
// included. The published demo keys are sent only on the review-demo branch,
// and with neither a source nor that branch a call rejects with a typed
// "not signed in" error before any request leaves the page.
//
// Plain Node has no `import.meta.env`, so v1.ts resolves the unset profile, which
// is review-demo (the same default the api-server's resolveProfile uses). fetch is
// stubbed before the import, so no request reaches the network.

type Sent = { url: string; authorization: string | undefined };
const sent: Sent[] = [];

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  const headers = (init?.headers ?? {}) as Record<string, string>;
  sent.push({ url: String(input), authorization: headers.authorization });
  return {
    ok: true,
    json: async () => ({
      decision: { decisionId: "d1" },
      decisions: [],
      events: [],
      chain: { valid: true, brokenAtSeq: null, length: 0 },
      syncRun: { id: "s1" },
    }),
  };
}) as unknown as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

const v1 = await import("./v1.ts");
const { V1NotSignedInError, evaluateV1, getAuditV1, listDecisionsV1, resolveV1Profile, setV1Profile, setV1TokenSource, triggerSyncV1 } = v1;

const EVAL = { identityRef: "i", deviceRef: "d", workflowKey: "w" };

beforeEach(() => {
  sent.length = 0;
  setV1TokenSource(null);
  setV1Profile(resolveV1Profile(undefined));
});

test("resolveV1Profile: unset is review-demo; anything unrecognized never selects the demo keys", () => {
  assert.equal(resolveV1Profile(undefined), "review-demo");
  assert.equal(resolveV1Profile(""), "review-demo");
  assert.equal(resolveV1Profile(" Review-Demo "), "review-demo");
  assert.equal(resolveV1Profile("shared-device-gateway"), "shared-device-gateway");
  assert.equal(resolveV1Profile("shared-device-gatewy"), "shared-device-gateway");
  assert.equal(resolveV1Profile("   "), "shared-device-gateway");
});

test("(a) a registered source's token reaches the decision list, the audit read, the sync trigger and evaluate", async () => {
  setV1TokenSource(() => "sgk_session_token_abc");
  await listDecisionsV1();
  await getAuditV1();
  await triggerSyncV1("c1");
  await evaluateV1(EVAL);
  assert.deepEqual(
    sent.map((s) => [s.url, s.authorization]),
    [
      ["/api/v1/decisions", "Bearer sgk_session_token_abc"],
      ["/api/v1/audit", "Bearer sgk_session_token_abc"],
      ["/api/v1/connectors/c1/sync", "Bearer sgk_session_token_abc"],
      ["/api/v1/decisions/evaluate", "Bearer sgk_session_token_abc"],
    ],
  );
});

test("(a) a registered source wins over the review-demo keys, and is read on every call", async () => {
  let token = "first";
  setV1TokenSource(() => token);
  await listDecisionsV1();
  token = "second";
  await getAuditV1();
  assert.deepEqual(sent.map((s) => s.authorization), ["Bearer first", "Bearer second"]);
});

test("a registered source that has no token fails closed, even on review-demo, and sends nothing", async () => {
  setV1TokenSource(() => null);
  await assert.rejects(listDecisionsV1(), V1NotSignedInError);
  setV1TokenSource(() => "");
  await assert.rejects(getAuditV1(), V1NotSignedInError);
  assert.equal(sent.length, 0);
});

test("(b) no source and no review-demo branch: every call rejects as not signed in and sends no request", async () => {
  setV1Profile("shared-device-gateway");
  for (const call of [
    () => listDecisionsV1(),
    () => getAuditV1(),
    () => triggerSyncV1("c1"),
    () => evaluateV1(EVAL),
  ]) {
    await assert.rejects(call(), (err: unknown) => {
      assert.ok(err instanceof V1NotSignedInError);
      assert.equal(err.code, "not_signed_in");
      return true;
    });
  }
  assert.equal(sent.length, 0);
});

test("(c) review-demo with no source sends the operator, auditor and owner demo keys where it does today", async () => {
  await listDecisionsV1();
  await getAuditV1();
  await triggerSyncV1("c1");
  await evaluateV1(EVAL);
  assert.deepEqual(
    sent.map((s) => s.authorization),
    [
      "Bearer sgk_demo_northwind_operator",
      "Bearer sgk_demo_northwind_auditor",
      "Bearer sgk_demo_northwind_owner",
      "Bearer sgk_demo_northwind_operator",
    ],
  );
});
