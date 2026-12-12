// GitLab #132: a preflight `--self-test` step that exits 0 without printing its pass line is a failure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { classifyStep, expectFor } from "../../../lib/preflight-verdict.mjs";
import * as verdict from "../../../lib/preflight-verdict.mjs";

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

test("a measured per-script override replaces the default, and still refuses empty output", () => {
  const rc = ["node", "scripts/check-gitlab-review-context.mjs", "--self-test"];
  const e = expectFor(rc);
  assert.equal(classifyStep({ status: 0, combined: "ℹ tests 9\nℹ pass 9\nℹ fail 0\n", expect: e }).verdict, "ok");
  assert.equal(classifyStep({ status: 0, combined: "ℹ tests 0\nℹ pass 0\n", expect: e }).verdict, "failed");
  assert.equal(classifyStep({ status: 0, combined: "# tests 9\n# pass 9\n# fail 0\n", expect: e }).verdict, "ok");
  assert.equal(classifyStep({ status: 0, combined: "# tests 0\n# pass 0\n", expect: e }).verdict, "failed");
  assert.equal(classifyStep({ status: 0, combined: "", expect: expectFor(["node", "scripts/check-keep-awake-installer.mjs", "--self-test"]) }).verdict, "failed");
  assert.equal(classifyStep({ status: 0, combined: "build-tick host gate passed: a fit host proceeds.", expect: expectFor(["node", "scripts/check-build-tick-host-gate.mjs", "--self-test"]) }).verdict, "ok");
});

// GitLab #186: on linux-arm64 pnpm-workspace.yaml strips @esbuild/linux-arm64 (and the other web-build natives), so
// a self-test that needs one cannot run there. It is SKIPPED with its reason, never counted as a pass; on linux-x64
// (nothing excluded) nothing is skipped. The exclusion is injected here, so this runs on any host.

const reasonCodes = ["node", "scripts/check-reason-codes.mjs", "--self-test"];
const arm64 = {
  excluded: true, target: "linux-arm64",
  packages: ["@rollup/rollup-linux-arm64-gnu", "@rolldown/binding-linux-arm64-gnu", "@esbuild/linux-arm64", "lightningcss-linux-arm64-gnu", "@tailwindcss/oxide-linux-arm64-gnu"],
  reason: "pnpm-workspace.yaml strips 5 native binaries for linux-arm64",
};
const x64 = { excluded: false, target: "linux-x64", packages: [], reason: null };

test("#186: on linux-arm64 the esbuild-native self-test is skipped with a reason that names the platform and the binary", () => {
  assert.equal(typeof verdict.nativeSkipReason, "function", "preflight-verdict.mjs exports nativeSkipReason");
  const why = verdict.nativeSkipReason(reasonCodes, arm64);
  assert.equal(typeof why, "string");
  assert.match(why, /linux-arm64/);
  assert.match(why, /@esbuild\/linux-arm64/);
  assert.match(why, /tsx/);
});

test("#186: on linux-x64 (nothing excluded) no self-test is skipped", () => {
  assert.equal(verdict.nativeSkipReason(reasonCodes, x64), null);
});

test("#186: a self-test that needs no native binary is never skipped, even on linux-arm64", () => {
  assert.equal(verdict.nativeSkipReason(["node", "scripts/check-blocking-scope.mjs", "--self-test"], arm64), null);
  assert.equal(verdict.nativeSkipReason(["node", "scripts/check-reason-codes.mjs"], arm64), null, "only the --self-test step is classified");
});

test("#186: excluded, but not for the family the step needs, does not skip it", () => {
  const onlyCss = { ...arm64, packages: ["lightningcss-linux-arm64-gnu"] };
  assert.equal(verdict.nativeSkipReason(reasonCodes, onlyCss), null);
  assert.equal(verdict.nativeSkipReason(reasonCodes, undefined), null, "no exclusion evidence never buys a skip");
});

test("#186: every native-need row names a script that exists", () => {
  const root = fileURLToPath(new URL("../../../../", import.meta.url));
  assert.ok(verdict.SELF_TEST_NATIVE_NEEDS instanceof Map && verdict.SELF_TEST_NATIVE_NEEDS.size > 0);
  for (const script of verdict.SELF_TEST_NATIVE_NEEDS.keys()) assert.ok(existsSync(root + script), script);
});
