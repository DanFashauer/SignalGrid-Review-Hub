// Seed test for the scripts/lib suite. Any tracked scripts/lib/**/*.test.{mjs,cjs,js} is run by the
// shared runner (`--suite scripts/lib`, preflight + CI) and counts as persistent coverage in
// scripts/check-test-execution.mjs. This one pins freeE2ePorts' contract.
import test from "node:test";
import assert from "node:assert/strict";
import { E2E_PORT_VARS, freeE2ePorts } from "./e2e-ports.mjs";

test("every unset E2E port variable gets a distinct valid port", async () => {
  const got = await freeE2ePorts({});
  const ports = Object.values(got).map(Number);
  assert.equal(Object.keys(got).length, E2E_PORT_VARS.length);
  assert.equal(new Set(ports).size, ports.length);
  assert.ok(ports.every((p) => Number.isInteger(p) && p > 0 && p < 65536));
});

test("an explicitly set port is respected, never replaced", async () => {
  const got = await freeE2ePorts({ E2E_API_PORT: "4613" });
  assert.ok(!("E2E_API_PORT" in got));
  assert.equal(Object.keys(got).length, E2E_PORT_VARS.length - 1);
});

test("the E2E port variable registry is frozen", () => {
  assert.ok(Object.isFrozen(E2E_PORT_VARS));
  assert.throws(() => E2E_PORT_VARS.push("E2E_EXTRA_PORT"), TypeError);
});
