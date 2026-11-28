// Where a verdict that depends on the WALL CLOCK or ANOTHER LANE'S liveness may block
// (gate audit 2026-11-23, docs/agent/GATE_AUDIT_2026-11-23.md). Such a verdict is a fact about
// time and other workflows, never about the pull request under test, so on a `pull_request`
// event it is REPORTED (loudly, exit 0) and on every other CI event — a push to mainline, the
// schedule, a manual dispatch, an event name never seen before — it stays FATAL. Unknown
// tightens. Off CI (a developer's preflight) it does not block either: preflight runs before
// a PR exists, and the strict form still runs on mainline and the schedule. Pure.
export function clockVerdictsBlock(env) {
  const inCi = Boolean(env.CI || env.GITHUB_ACTIONS);
  if (!inCi) return false;
  return !(env.GITHUB_EVENT_NAME === "pull_request" || env.GITHUB_EVENT_NAME === "pull_request_target");
}
