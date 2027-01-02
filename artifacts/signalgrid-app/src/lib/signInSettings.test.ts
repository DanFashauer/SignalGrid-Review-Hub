import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveSignInSettings, signInSettings } from "./signInSettings.ts";

const ALL = {
  VITE_OIDC_AUTHORIZATION_ENDPOINT: " https://idp.example.test/authorize ",
  VITE_OIDC_TOKEN_ENDPOINT: "https://idp.example.test/token",
  VITE_OIDC_CLIENT_ID: "console",
  VITE_OIDC_SCOPE: "openid api",
};

test("all four settings give a sign-in, none gives none", () => {
  assert.deepEqual(resolveSignInSettings(ALL), {
    authorizationEndpoint: "https://idp.example.test/authorize",
    tokenEndpoint: "https://idp.example.test/token",
    clientId: "console",
    scope: "openid api",
  });
  assert.equal(resolveSignInSettings({ BASE_URL: "/" }), null);
  assert.equal(resolveSignInSettings(Object.fromEntries(Object.keys(ALL).map((name) => [name, "  "]))), null);
  assert.equal(signInSettings(), null);
});

test("every part of a set stops the build and names what is missing", () => {
  const names = Object.keys(ALL);
  for (let mask = 1; mask < 2 ** names.length - 1; mask++) {
    const given = names.filter((_, i) => mask & (1 << i));
    const env = Object.fromEntries(given.map((name) => [name, ALL[name as keyof typeof ALL]]));
    const missing = names.filter((name) => !given.includes(name));
    assert.throws(() => resolveSignInSettings(env), new RegExp(`Missing or empty: ${missing.join(", ")}\\.$`), given.join());
  }
});

test("an address that is not https stops the build, and its value is not repeated", () => {
  for (const name of ["VITE_OIDC_AUTHORIZATION_ENDPOINT", "VITE_OIDC_TOKEN_ENDPOINT"]) {
    for (const value of ["http://idp.example.test/x", "idp.example.test", "javascript:alert(1)"]) {
      assert.throws(() => resolveSignInSettings({ ...ALL, [name]: value }), { message: `${name} must be an https address.` });
    }
  }
});
