/**
 * The server's `passed` flag is `results.every((r) => r.passed)`, which is
 * vacuously `true` on an empty array (`GET /v1/policies/:id/tests` — see
 * `artifacts/api-server/src/routes/v1.ts`). A policy version with zero pinned
 * tests is therefore reported as passing even though nothing ran. This is the
 * single place the console decides how to render that: an empty result set is
 * `"empty"`, never `"passed"`.
 */
export type PolicyTestSetStatus = "passed" | "failing" | "empty";

export function policyTestSetStatus(
  results: { passed: boolean }[] | null | undefined,
): PolicyTestSetStatus {
  // The /v1 response is cast, not parsed, so the list itself may be missing,
  // null or not an array. Nothing ran, so that is "empty", never "passed".
  if (!Array.isArray(results) || results.length === 0) return "empty";
  // `for...of` visits sparse-array holes as `undefined`; `every` would skip them.
  // An entry that is null, undefined or not an object is malformed, so the set
  // is "failing". `passed` may also arrive as a truthy non-boolean such as
  // "false" or 1. Only the boolean `true` counts as passing.
  for (const entry of results as readonly unknown[]) {
    if (typeof entry !== "object" || entry === null) return "failing";
    if ((entry as { passed?: unknown }).passed !== true) return "failing";
  }
  return "passed";
}
