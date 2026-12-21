// Pipeline canary: proves a brain-built change travels build -> review -> CI -> merge.
import { test } from "node:test";
import assert from "node:assert/strict";

test("pipeline canary reaches the merged mainline", () => {
  assert.equal("pipeline-canary".length, 15);
});
