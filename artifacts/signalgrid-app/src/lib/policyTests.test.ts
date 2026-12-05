import test from "node:test";
import assert from "node:assert/strict";
import { policyTestSetStatus } from "./policyTests.ts";

test("empty result set is 'empty', never 'passed'", () => {
  assert.equal(policyTestSetStatus([]), "empty");
});

test("all passing results is 'passed'", () => {
  assert.equal(policyTestSetStatus([{ passed: true }, { passed: true }]), "passed");
});

test("any failing result is 'failing'", () => {
  assert.equal(policyTestSetStatus([{ passed: true }, { passed: false }]), "failing");
});

test("only the boolean true counts as passing", () => {
  type Results = { passed: boolean }[];
  const stringFalse = [{ passed: true }, { passed: "false" }] as unknown as Results;
  const numberOne = [{ passed: 1 }] as unknown as Results;
  assert.equal(policyTestSetStatus(stringFalse), "failing");
  assert.equal(policyTestSetStatus(numberOne), "failing");
  assert.equal(policyTestSetStatus([{ passed: true }]), "passed");
});
