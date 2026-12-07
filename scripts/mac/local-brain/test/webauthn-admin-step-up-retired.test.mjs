// Plan row 27: WEBAUTHN_REQUIRE_STEP_UP_FOR_ADMIN was parsed into the WebAuthn config and read by nothing. A dead knob
// named "FOR_ADMIN" reads as a control that does not exist, so it stays deleted until approve executes a real change
// (then enforce it, do not resurrect it). This pins that the variable is not read and not shipped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../../../../", import.meta.url);
const types = await import(fileURLToPath(new URL("lib/webauthn/src/webauthn/types.ts", root)));

const withEnv = (vars, fn) => {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try { return fn(); } finally {
    for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
};

test("the env variable is not read: the config carries only the relying-party fields, whatever it is set to", () => {
  for (const value of ["true", "false", "1", ""]) {
    const config = withEnv({ WEBAUTHN_REQUIRE_STEP_UP_FOR_ADMIN: value }, () => types.getWebAuthnConfig());
    assert.deepEqual(Object.keys(config).sort(), ["origin", "rpId", "rpName"], `value ${JSON.stringify(value)}`);
  }
});

test("the relying-party fields still come from their own variables", () => {
  const config = withEnv({ WEBAUTHN_RP_ID: "example.test", WEBAUTHN_RP_NAME: "Example", WEBAUTHN_ORIGIN: "https://example.test" }, () => types.getWebAuthnConfig());
  assert.deepEqual(config, { rpId: "example.test", rpName: "Example", origin: "https://example.test" });
});

test("the production compose file and the type no longer name the retired knob", () => {
  for (const rel of ["lib/webauthn/src/webauthn/types.ts", "docker-compose.prod.yml"]) {
    const src = readFileSync(new URL(rel, root), "utf8");
    assert.ok(!/requireStepUpForAdmin|REQUIRE_STEP_UP_FOR_ADMIN/.test(src), `${rel} still names the retired admin step-up knob`);
  }
});
