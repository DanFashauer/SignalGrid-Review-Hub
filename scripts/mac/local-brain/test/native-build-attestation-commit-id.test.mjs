import assert from "node:assert/strict";
import test from "node:test";
import { attestedNativeSteps, SCHEMA } from "../../../lib/native-build-attestation.mjs";

const registered = ["Build (all packages)", "Browser E2E (review console, website, admin)"];
const commit40 = "0123456789abcdef0123456789abcdef01234567";
const commit64 = "0123456789abcdef".repeat(4);

function attestMatchingCommit(commit) {
  return attestedNativeSteps(
    { schema: SCHEMA, status: "passed", treeSha: commit, treeClean: true, steps: [...registered] },
    { reviewHubCommit: commit, reviewHubClean: true, registered },
  );
}

// Accepting a matching malformed HEAD must fail these refusal assertions.
for (const [description, commit] of [
  ["the unknown placeholder", "unknown"],
  ["a seven-character hexadecimal abbreviation", "0123456"],
  ["an uppercase 40-character id", commit40.toUpperCase()],
  ["a 40-character id containing a non-hexadecimal character", `${commit40.slice(0, -1)}g`],
]) {
  test(`rejects ${description} even when treeSha matches`, () => {
    const result = attestMatchingCommit(commit);
    assert.deepEqual(result.attested, []);
    assert.deepEqual(result.excluded, [...registered].sort());
    assert.equal(typeof result.reason, "string");
    assert.ok(result.reason.trim().length > 0, "refusal must include a reason");
  });
}

for (const commit of [commit40, commit64]) {
  test(`attests registered steps for a matching lowercase hexadecimal ${commit.length}-character id`, () => {
    assert.deepEqual(attestMatchingCommit(commit), {
      attested: [...registered].sort(),
      excluded: [],
      reason: null,
    });
  });
}
