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

test("a missing list or a malformed entry fails closed instead of throwing", () => {
  type Results = { passed: boolean }[];
  // Not an array: nothing ran, so "empty", never "passed".
  assert.equal(policyTestSetStatus(undefined), "empty");
  assert.equal(policyTestSetStatus(null), "empty");
  assert.equal(policyTestSetStatus({ passed: true } as unknown as Results), "empty");
  // Any entry that is null, undefined or not an object is "failing".
  const onlyNull = [null] as unknown as Results;
  const trailingUndefined = [{ passed: true }, undefined] as unknown as Results;
  const primitiveEntry = [{ passed: true }, "passed"] as unknown as Results;
  assert.equal(policyTestSetStatus(onlyNull), "failing");
  assert.equal(policyTestSetStatus(trailingUndefined), "failing");
  assert.equal(policyTestSetStatus(primitiveEntry), "failing");
  // A sparse-array hole reads as undefined and must not be skipped.
  const withHole: Results = [{ passed: true }];
  withHole.length = 2;
  assert.equal(policyTestSetStatus(withHole), "failing");
});
