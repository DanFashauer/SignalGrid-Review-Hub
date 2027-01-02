import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";

// The way out to the company's sign-in page and back, with a pretend provider and a
// pretend server. What a real browser does is in scripts/src/e2e/company-sign-in.spec.ts.

const TOKEN = "a-token-only-this-test-knows";
const who = { principal: { role: "owner" }, tenant: { slug: "suite" }, assurance: { tier: "dev" } };
const asked: Array<string | undefined> = [];
let server: () => Response;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
  asked.push((init?.headers as Record<string, string>)?.authorization);
  return server();
}) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

const { companySignIn, createCompanySignIn } = await import("./companySignIn.ts");
const { COMPANY_TEXT, createConnection } = await import("./connection.ts");

const HOME = "https://console.example.test/admin/";
const SETTINGS = {
  authorizationEndpoint: "https://idp.example.test/authorize",
  tokenEndpoint: "https://idp.example.test/token",
  clientId: "console",
  scope: "openid api",
};
const GOOD = { access_token: TOKEN, token_type: "Bearer", expires_in: 60 };

beforeEach(() => {
  asked.length = 0;
  server = () => new Response(JSON.stringify(who));
});

// An open console waits for the end of its token; a test that leaves one open never finishes.
const opened: Array<ReturnType<typeof createConnection>> = [];
afterEach(() => opened.splice(0).forEach((connection) => connection.disconnect()));

function harness(token: () => Response | Promise<Response> = () => new Response(JSON.stringify(GOOD))) {
  const stored = new Map<string, string>();
  const sent: Array<{ url: string; form: URLSearchParams }> = [];
  const clock = { now: 1_000 };
  const left: string[] = [];
  const tab = { address: HOME, storage: true, addressAtExchange: "" };
  const made: string[] = [];
  let next = 0;
  const connection = createConnection({ texts: COMPANY_TEXT, now: () => clock.now });
  opened.push(connection);
  const signIn = createCompanySignIn(
    SETTINGS,
    {
      home: HOME,
      address: () => tab.address,
      replaceAddress: (url) => void (tab.address = url),
      leaveTo: (url) => void left.push(url),
    },
    {
      fetch: (async (url: string, init: RequestInit) => {
        tab.addressAtExchange = tab.address;
        sent.push({ url, form: new URLSearchParams(String(init.body)) });
        return token();
      }) as unknown as typeof fetch,
      now: () => clock.now,
      // Other bytes on every call, as a real source gives.
      randomBytes: (length) => {
        const bytes = new Uint8Array(length).fill(++next);
        made.push(Buffer.from(bytes).toString("base64url"));
        return bytes;
      },
      storage: {
        getItem: (k) => stored.get(k) ?? null,
        setItem: (k, v) => {
          if (!tab.storage) throw new Error("forbidden");
          stored.set(k, v);
        },
        removeItem: (k) => void stored.delete(k),
      },
    },
    connection,
  );
  /** Goes to the sign-in page and comes back with `answer`. */
  async function roundTrip(answer: Record<string, string> = { code: "the-code" }) {
    assert.equal(await signIn.begin(), true);
    const state = new URL(left.at(-1)!).searchParams.get("state")!;
    tab.address = `${HOME}sign-in?${new URLSearchParams({ state, ...answer })}`;
    await signIn.comeBack();
  }
  return { signIn, connection, stored, sent, clock, left, tab, made, roundTrip };
}

const error = (h: ReturnType<typeof harness>) => {
  const state = h.connection.getState();
  assert.equal(state.kind, "closed");
  return state.kind === "closed" ? state.error : null;
};

test("this build, without settings, has no company sign-in", () => assert.equal(companySignIn, null));

test("out and back: the server is asked with the new token and the console opens", async () => {
  const h = harness();
  await h.roundTrip();
  assert.deepEqual(h.connection.getState(), { kind: "open", session: 1, tenant: "suite", role: "owner" });
  assert.deepEqual(asked, [`Bearer ${TOKEN}`]);
  assert.equal(h.tab.address, HOME);
  assert.equal(h.tab.addressAtExchange, HOME, "the code left the address before anything was sent");
  assert.deepEqual([...h.stored], []);

  const [state, verifier] = h.made;
  assert.notEqual(state, verifier);
  const out = new URL(h.left[0]).searchParams;
  assert.equal(out.get("state"), state);
  assert.equal(out.get("redirect_uri"), `${HOME}sign-in`);
  assert.equal(out.toString().includes(verifier), false, "the verifier stays here");
  assert.equal(h.sent[0].form.get("code_verifier"), verifier);
  assert.equal(h.sent[0].form.get("redirect_uri"), `${HOME}sign-in`);
});

const http = (body: unknown, status = 200) => () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
const refusals: Array<[name: string, answer: Record<string, string>, token: () => Response | Promise<Response>, says: RegExp]> = [
  ["another state", { code: "c", state: "other" }, http(GOOD), /not started in this tab/],
  ["a no from the provider", { error: "access_denied", error_description: `<b>${TOKEN}</b>` }, http(GOOD), /did not let you in/],
  ["no code", {}, http(GOOD), /no usable answer/],
  ["no provider", { code: "c" }, () => Promise.reject(new TypeError(TOKEN)), /could not be reached/],
  ["an error of the provider", { code: "c" }, http({ error: TOKEN }, 400), /no usable answer/],
  ["no JSON", { code: "c" }, http("<html>"), /no usable answer/],
  ["no token", { code: "c" }, http({ ...GOOD, access_token: "" }), /no usable answer/],
  ["another kind of token", { code: "c" }, http({ ...GOOD, token_type: "DPoP" }), /no usable answer/],
  ["no end time", { code: "c" }, http({ ...GOOD, expires_in: undefined }), /no usable answer/],
  ["a token no header can carry", { code: "c" }, http({ ...GOOD, access_token: "a b" }), /cannot use/],
];
for (const [name, answer, token, says] of refusals) {
  test(`stays closed, asks the server nothing and repeats nothing it was sent: ${name}`, async () => {
    const h = harness(token);
    await h.roundTrip(answer);
    const text = error(h)!;
    assert.match(text, says);
    assert.equal(text.includes(TOKEN), false);
    assert.deepEqual(asked, []);
    assert.equal(h.tab.address, HOME);
  });
}

test("a server that refuses the person keeps the console closed", async () => {
  server = () => new Response("{}", { status: 401 });
  const h = harness();
  await h.roundTrip();
  assert.match(error(h)!, /did not accept your sign-in/);
});

test("an address works once, and only the callback address does anything", async () => {
  const h = harness();
  await h.signIn.begin();
  const state = h.made[0];
  for (const elsewhere of ["", "decisions", "sign-in/", "sign-in-2"]) {
    h.tab.address = `${HOME}${elsewhere}?code=c&state=${state}`;
    await h.signIn.comeBack();
    assert.deepEqual(h.connection.getState(), { kind: "closed", error: null }, elsewhere);
  }
  assert.deepEqual(h.sent, []);
  const back = `${HOME}sign-in?code=c&state=${state}`;
  h.tab.address = back;
  await h.signIn.comeBack();
  assert.equal(h.connection.getState().kind, "open");
  h.tab.address = back;
  await h.signIn.comeBack();
  assert.match(error(h)!, /used before/);
  assert.equal(h.sent.length, 1);
});

test("Disconnect during the exchange wins over the answer that comes later", async () => {
  let answer!: (r: Response) => void;
  const h = harness(() => new Promise((done) => (answer = done)));
  const coming = h.roundTrip();
  while (!answer) await new Promise((done) => setTimeout(done, 1));
  assert.equal(h.connection.getState().kind, "checking");
  h.connection.disconnect();
  answer(http(GOOD)());
  await coming;
  assert.deepEqual(h.connection.getState(), { kind: "closed", error: null });
  assert.deepEqual(asked, []);
});

test("a browser that keeps nothing gets a text, not a dead button", async () => {
  const h = harness();
  h.tab.storage = false;
  assert.equal(await h.signIn.begin(), false);
  assert.match(error(h)!, /could not be started/);
  assert.deepEqual(h.left, []);
});
