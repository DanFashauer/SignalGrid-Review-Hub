// #38 slice 3: a self-test is credited only for the whole token `--self-test`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { gateWiredIn } from "./workflow-invocation.mjs";

const wf = (cmd) => `jobs:\n  x:\n    steps:\n      - run: ${cmd}\n`;

test("`--self-test=false` and `--self-test.extra` do not credit the self-test", () => {
  assert.equal(gateWiredIn("scripts/check-x.mjs --self-test", wf("node scripts/check-x.mjs --self-test=false")), false);
  assert.equal(gateWiredIn("scripts/check-x.mjs --self-test", wf("node scripts/check-x.mjs --self-test.extra")), false);
  assert.equal(gateWiredIn("lint:x --self-test", wf("pnpm run lint:x -- --self-test=false")), false);
});

test("the whole token still credits, at the end or followed by another argument", () => {
  assert.equal(gateWiredIn("scripts/check-x.mjs --self-test", wf("node scripts/check-x.mjs --self-test")), true);
  assert.equal(gateWiredIn("scripts/check-x.mjs --self-test", wf("node scripts/check-x.mjs --self-test --verbose")), true);
  assert.equal(gateWiredIn("lint:x --self-test", wf("pnpm run lint:x -- --self-test")), true);
});
