// cd artifacts/signalgrid-app && node --test src/lib/oidcSignIn.test.ts
//
// The console's PKCE sign-in: one case per refusal, the published S256 example,
// and the token reaching a real `/v1` call. No network: fetch is injected, and
// the global one is stubbed before `v1.ts` loads.
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sent: (string | undefined)[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
  sent.push((init?.headers as Record<string, string> | undefined)?.authorization);
  return { ok: true, json: async () => ({ decisions: [] }) };
}) as unknown as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

const { createOidcSignIn, OidcSignInError } = await import("./oidcSignIn.ts");
const { listDecisionsV1, setV1TokenSource, V1NotSignedInError } = await import("./v1.ts");

const CONFIG = {
  authorizationEndpoint: "https://idp.example.test/authorize",
  tokenEndpoint: "https://idp.example.test/token",
  clientId: "console",
  redirectUri: "https://console.example.test/callback",
  scope: "openid offline_access",
};
const TOKEN = "access-token-value";
const GOOD = { access_token: TOKEN, token_type: "Bearer", expires_in: 60, refresh_token: "refresh-token-value" };

// RFC 7636, Appendix B: these octets give this verifier and this challenge.
const RFC_OCTETS = [
  116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186, 22, 212, 37, 77, 105, 214, 191, 240, 91,
  88, 5, 88, 83, 132, 141, 121,
];
const RFC_VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const RFC_CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

function harness(reply: () => unknown = () => ({ ok: true, json: async () => GOOD })) {
  const stored = new Map<string, string>();
  const requests: { url: string; init: RequestInit }[] = [];
  const clock = { now: 1_000 };
  const signIn = createOidcSignIn(CONFIG, {
    fetch: (async (url: string, init: RequestInit) => {
      requests.push({ url, init });
      return reply();
    }) as unknown as typeof fetch,
    now: () => clock.now,
    randomBytes: () => new Uint8Array(RFC_OCTETS),
    storage: {
      getItem: (k) => stored.get(k) ?? null,
      setItem: (k, v) => void stored.set(k, v),
      removeItem: (k) => void stored.delete(k),
    },
  });
  /** Start a flow and build the callback the provider would send. */
  const begin = async (extra: Record<string, string> = { code: "the-code" }) => {
    const state = new URL(await signIn.start()).searchParams.get("state")!;
    return `${CONFIG.redirectUri}?${new URLSearchParams({ state, ...extra })}`;
  };
  return { signIn, stored, requests, clock, begin };
}

async function refuses(run: Promise<unknown>, code: string) {
  await assert.rejects(run, (err: unknown) => err instanceof OidcSignInError && err.code === code);
}

test("start asks for a code with the RFC 7636 S256 challenge and no refresh token", async () => {
  const h = harness();
  const url = new URL(await h.signIn.start());
  assert.equal(url.origin + url.pathname, CONFIG.authorizationEndpoint);
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("code_challenge"), RFC_CHALLENGE);
  assert.equal(url.searchParams.get("scope"), "openid");
  assert.ok([...h.stored.values()].includes(RFC_VERIFIER));
});

test("the token reaches a /v1 call, is stored nowhere, and after expiry nothing is sent", async () => {
  const h = harness();
  await h.signIn.finish(await h.begin());
  const body = new URLSearchParams(String(h.requests[0].init.body));
  assert.equal(body.get("grant_type"), "authorization_code");
  assert.equal(body.get("code_verifier"), RFC_VERIFIER);
  assert.equal(h.requests[0].url, CONFIG.tokenEndpoint);
  assert.equal(h.requests[0].init.redirect, "error");
  assert.equal([...h.stored.values()].some((v) => v.includes(TOKEN) || v.includes("refresh-token-value")), false);

  setV1TokenSource(h.signIn.tokenSource);
  await listDecisionsV1();
  assert.deepEqual(sent, [`Bearer ${TOKEN}`]);

  h.clock.now += 60_000;
  await assert.rejects(listDecisionsV1(), V1NotSignedInError);
  assert.equal(sent.length, 1);
  h.clock.now -= 60_000; // a clock stepping back does not bring the token back
  assert.equal(h.signIn.tokenSource(), null);
  setV1TokenSource(null);
});

test("an unreadable clock yields no token", async () => {
  const h = harness();
  await h.signIn.finish(await h.begin());
  h.clock.now = Number.NaN;
  assert.equal(h.signIn.tokenSource(), null);
});

test("a missing or different state is refused before any exchange", async () => {
  for (const query of ["code=c", "code=c&state=other"]) {
    const h = harness();
    await h.signIn.start();
    await refuses(h.signIn.finish(`${CONFIG.redirectUri}?${query}`), "state_mismatch");
    assert.equal(h.requests.length, 0);
    assert.equal(h.signIn.tokenSource(), null);
  }
});

test("a replayed callback is refused and exchanges once", async () => {
  const h = harness();
  const callback = await h.begin();
  await h.signIn.finish(callback);
  await refuses(h.signIn.finish(callback), "state_mismatch");
  assert.equal(h.requests.length, 1);
  assert.equal(h.signIn.tokenSource(), null);
});

test("a provider error or a missing code is refused", async () => {
  const cases: [Record<string, string>, string][] = [
    [{ error: "access_denied", code: "c" }, "provider_error"],
    [{}, "no_code"],
  ];
  for (const [query, code] of cases) {
    const h = harness();
    await refuses(h.signIn.finish(await h.begin(query)), code);
    assert.equal(h.requests.length, 0);
  }
});

test("a bad token response is refused by name and yields no token", async () => {
  const ok = (body: unknown) => () => ({ ok: true, json: async () => body });
  const cases: [() => unknown, string][] = [
    [() => { throw new TypeError("offline"); }, "token_unreachable"],
    [() => ({ ok: false, json: async () => GOOD }), "token_http"],
    [() => ({ ok: true, json: async () => { throw new SyntaxError("html"); } }), "token_not_json"],
    [ok(null), "no_access_token"],
    [ok({ ...GOOD, access_token: "" }), "no_access_token"],
    [ok({ ...GOOD, token_type: undefined }), "not_bearer"],
    [ok({ ...GOOD, token_type: "DPoP" }), "not_bearer"],
    [ok({ ...GOOD, expires_in: undefined }), "bad_expires_in"],
    [ok({ ...GOOD, expires_in: "60" }), "bad_expires_in"],
    [ok({ ...GOOD, expires_in: 0 }), "bad_expires_in"],
    [ok({ ...GOOD, expires_in: -1 }), "bad_expires_in"],
    [ok({ ...GOOD, expires_in: Number.POSITIVE_INFINITY }), "bad_expires_in"],
  ];
  for (const [reply, code] of cases) {
    const h = harness(reply);
    await refuses(h.signIn.finish(await h.begin()), code);
    assert.equal(h.signIn.tokenSource(), null);
  }
});

test("an endpoint that is not https is refused, except http on localhost", () => {
  const deps = { fetch, now: () => 0, randomBytes: () => new Uint8Array(32), storage: {} as Storage };
  const make = (tokenEndpoint: string, authorizationEndpoint = CONFIG.authorizationEndpoint) =>
    createOidcSignIn({ ...CONFIG, tokenEndpoint, authorizationEndpoint }, deps);
  for (const bad of ["http://idp.example.test/t", "http://localhost.example.test/t", "ftp://localhost/t", "/token"]) {
    assert.throws(() => make(bad), OidcSignInError, bad);
    assert.throws(() => make(CONFIG.tokenEndpoint, bad), OidcSignInError, bad);
  }
  for (const local of ["http://localhost:8080/t", "http://127.0.0.1/t", "http://[::1]:9/t"]) {
    assert.doesNotThrow(() => make(local, local));
  }
});

test("the token is handed over once, with its end, and no copy stays", async () => {
  const h = harness();
  assert.equal(h.signIn.take(), null);
  await h.signIn.finish(await h.begin());
  assert.deepEqual(h.signIn.take(), { token: TOKEN, endsAt: 61_000 });
  assert.equal(h.signIn.tokenSource(), null);
  assert.equal(h.signIn.take(), null);
});

test("a token that has run out is not handed over", async () => {
  const h = harness();
  await h.signIn.finish(await h.begin());
  h.clock.now = 61_000;
  assert.equal(h.signIn.take(), null);
});
