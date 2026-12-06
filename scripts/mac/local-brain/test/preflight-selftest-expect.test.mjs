// GitLab #132: a preflight `--self-test` step that exits 0 without printing its pass line is a failure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyStep, expectFor } from "../../../lib/preflight-verdict.mjs";

const cmd = ["node", "scripts/check-x.mjs", "--self-test"];
const PASS_LINE = /self-test passed \(\d+\/\d+\)/;

test("a fake self-test that prints nothing and exits 0 is failed", () => {
  assert.deepEqual(classifyStep({ status: 0, combined: "", expect: PASS_LINE }), { verdict: "failed", reason: "missing-expect" });
});

test("the same fake self-test printing its pass line passes", () => {
  assert.deepEqual(classifyStep({ status: 0, combined: "self-test passed (3/3)\n", expect: PASS_LINE }), { verdict: "ok" });
});

test("every --self-test command gets an expect by default; a plain gate gets none", () => {
  assert.ok(expectFor(cmd) instanceof RegExp);
  assert.equal(expectFor(["node", "scripts/check-x.mjs"]), null);
  assert.equal(classifyStep({ status: 0, combined: "", expect: expectFor(cmd) }).verdict, "failed");
  assert.equal(classifyStep({ status: 0, combined: "x self-test passed (2/2)", expect: expectFor(cmd) }).verdict, "ok");
});
