import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";

// Pins when the gateway console is open: only after a good answer to one signed-in
// read, and only until the token is dropped or refused. fetch is stubbed before the
// import, so no request reaches the network.

type Call = { url: string; bearer: string | undefined; signal: AbortSignal | null | undefined };
const calls: Call[] = [];
let reply: (call: Call) => Promise<Response> | Response;

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  const call = { url: String(input), bearer: (init?.headers as Record<string, string>)?.authorization, signal: init?.signal };
  calls.push(call);
  return reply(call);
}) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

const { createConnection } = await import("./connection.ts");
const { getAuditV1, listDecisionsV1, setV1TokenSource, V1NotSignedInError } = await import("./v1.ts");

const TOKEN = "a-token-only-this-test-knows";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const who = { principal: { role: "owner" }, tenant: { slug: "suite" }, assurance: { tier: "dev" } };
const good = ({ url }: Call) => json(url.endsWith("/v1/context") ? who : { decisions: [{ id: "dec_1" }] });
/** Never answers by itself; rejects when the caller gives up, as fetch does. */
const silent = ({ signal }: Call) =>
  new Promise<Response>((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason)));
const settle = () => new Promise((done) => setTimeout(done, 20));

beforeEach(() => {
  calls.length = 0;
  reply = good;
  setV1TokenSource(null);
});

test("a good signed-in read opens the console, and the token then reaches the /v1 calls", async () => {
  const connection = createConnection();
  assert.deepEqual(connection.getState(), { kind: "closed", error: null });
  const connecting = connection.connect(`  ${TOKEN}\n`);
  assert.equal(connection.getState().kind, "checking");
  await assert.rejects(listDecisionsV1(), V1NotSignedInError);
  await connecting;
  assert.deepEqual(connection.getState(), { kind: "open", session: 1, tenant: "suite", role: "owner" });
  assert.equal((await listDecisionsV1())[0].id, "dec_1");
  assert.deepEqual(calls.map((c) => [c.url, c.bearer]), [
    ["/api/v1/context", `Bearer ${TOKEN}`],
    ["/api/v1/decisions", `Bearer ${TOKEN}`],
  ]);
});

const closedBy: Array<[name: string, reply: typeof reply, says: RegExp]> = [
  ["401", () => json({ message: `no ${TOKEN}` }, 401), /refused this token/],
  ["403", () => json({}, 403), /refused this token/],
  ["500", () => json({}, 500), /HTTP 500/],
  ["204", () => new Response(null, { status: 204 }), /HTTP 204/],
  ["no server", () => Promise.reject(new TypeError(`failed for ${TOKEN}`)), /could not be reached/],
  ["no answer in time", silent, /did not answer within/],
  ["a web page", () => new Response("<!doctype html>"), /did not come from a SignalGrid server/],
  ["null", () => json(null), /did not come from a SignalGrid server/],
  ["no tenant", () => json({ ...who, tenant: {} }), /did not come from a SignalGrid server/],
  ["no role", () => json({ ...who, principal: { role: " " } }), /did not come from a SignalGrid server/],
  ["no assurance", () => json({ ...who, assurance: null }), /did not come from a SignalGrid server/],
];
for (const [name, answer, says] of closedBy) {
  test(`stays closed and says why, without the token: ${name}`, async () => {
    reply = answer;
    const connection = createConnection({ timeoutMs: 30 });
    await connection.connect(TOKEN);
    const state = connection.getState();
    assert.ok(state.kind === "closed" && state.error);
    assert.match(state.error, says);
    assert.ok(!state.error.includes(TOKEN));
    calls.length = 0;
    await assert.rejects(listDecisionsV1(), V1NotSignedInError);
    assert.equal(calls.length, 0);
  });
}

test("an empty field, or text that no header can carry, is refused before any request", async () => {
  const connection = createConnection();
  for (const typed of ["", "   ", `Bearer ${TOKEN}`, "line\nbreak", "tokén"]) {
    await connection.connect(typed);
    const state = connection.getState();
    assert.ok(state.kind === "closed" && state.error, JSON.stringify(typed));
  }
  assert.equal(calls.length, 0);
});

test("disconnect drops the token and stops a request that is still running", async () => {
  const connection = createConnection();
  await connection.connect(TOKEN);
  reply = silent;
  const running = listDecisionsV1();
  connection.disconnect();
  await assert.rejects(running, V1NotSignedInError);
  assert.deepEqual(connection.getState(), { kind: "closed", error: null });
  calls.length = 0;
  await assert.rejects(getAuditV1(), V1NotSignedInError);
  assert.equal(calls.length, 0);
});

test("an answer that arrives after disconnect, or after a new token, is dropped", async () => {
  const connection = createConnection();
  await connection.connect(TOKEN);
  // A transport that ignores the abort: only the check on the session can stop these.
  for (const late of [() => json({ decisions: [{ id: "dec_old" }] }), () => json({ message: "no" }, 401)]) {
    let release!: () => void;
    reply = () => new Promise<Response>((done) => (release = () => done(late())));
    const running = listDecisionsV1();
    connection.disconnect();
    reply = good;
    await connection.connect("the-next-token");
    release();
    await assert.rejects(running, V1NotSignedInError);
    assert.equal(connection.getState().kind, "open", "a late refusal of the old token must not close the new session");
  }
});

test("an answer whose body is still arriving at disconnect is dropped", async () => {
  const connection = createConnection();
  await connection.connect(TOKEN);
  let body!: ReadableStreamDefaultController<Uint8Array>;
  reply = () => new Response(new ReadableStream({ start: (controller) => void (body = controller) }));
  const running = listDecisionsV1();
  await settle();
  connection.disconnect();
  body.enqueue(new TextEncoder().encode('{"decisions":[]}'));
  body.close();
  await assert.rejects(running, V1NotSignedInError);
});

test("disconnect while the token is being checked keeps the console closed", async () => {
  let release!: () => void;
  reply = () => new Promise<Response>((done) => (release = () => done(json(who))));
  const connection = createConnection();
  const connecting = connection.connect(TOKEN);
  connection.disconnect();
  release();
  await connecting;
  assert.deepEqual(connection.getState(), { kind: "closed", error: null });
});

test("a 401 to any page closes the console", async () => {
  const connection = createConnection();
  await connection.connect(TOKEN);
  reply = () => json({ message: "revoked" }, 401);
  await assert.rejects(listDecisionsV1(), /revoked/);
  const state = connection.getState();
  assert.ok(state.kind === "closed" && /no longer accepts/.test(state.error ?? ""));
});

test("a 403 closes the console unless the server confirms the token again", async () => {
  const forbidden = () => json({ message: "not permitted" }, 403);
  const cases: Array<[again: typeof reply, says: RegExp | null]> = [
    [good, null],
    [forbidden, /no longer accepts/],
    [() => Promise.reject(new TypeError("offline")), /did not confirm/],
    [silent, /did not confirm/],
  ];
  for (const [again, says] of cases) {
    reply = good;
    const connection = createConnection({ timeoutMs: 10 });
    await connection.connect(TOKEN);
    reply = (call) => (call.url.endsWith("/v1/context") ? again(call) : forbidden());
    await assert.rejects(getAuditV1(), /not permitted/);
    await settle();
    const state = connection.getState();
    if (says === null) assert.equal(state.kind, "open");
    else assert.ok(state.kind === "closed" && says.test(state.error ?? ""));
  }
});

test("a server that repeats the bearer in its refusal does not put it in the error text", async () => {
  const connection = createConnection();
  await connection.connect(TOKEN);
  reply = () => json({ message: `cannot read Bearer ${TOKEN}` }, 500);
  await assert.rejects(listDecisionsV1(), (error: Error) => !error.message.includes(TOKEN) && /\[token\]/.test(error.message));
});
