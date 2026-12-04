// Where a verdict that depends on the WALL CLOCK or ANOTHER LANE'S liveness may block
// (gate audit 2026-11-23, docs/agent/GATE_AUDIT_2026-11-23.md). Such a verdict is a fact about
// time and other workflows, never about the pull request under test, so on a `pull_request`
// event it is REPORTED (loudly, exit 0) and on every other CI event — a push to mainline, the
// schedule, a manual dispatch, an event name never seen before — it stays FATAL. Unknown
// tightens. Off CI (a developer's preflight) it does not block either: preflight runs before
// a PR exists, and the strict form still runs on mainline and the schedule. Pure.
export function clockVerdictsBlock(env) {
  const inCi = Boolean(env.CI || env.GITHUB_ACTIONS || env.GITLAB_CI);
  if (!inCi) return false;
  if (env.GITLAB_CI && env.GITHUB_ACTIONS) return true; // Ambiguous provider context tightens.
  // The active CI provider owns its event vocabulary; a GitHub PR variable
  // cannot demote a GitLab mainline/schedule run.
  if (env.GITLAB_CI) return env.CI_PIPELINE_SOURCE !== "merge_request_event";
  return !(env.GITHUB_EVENT_NAME === "pull_request" || env.GITHUB_EVENT_NAME === "pull_request_target");
}

// Choose the legacy Actions reader only inside its explicit provider context.
export function usesGitHubCi(env) {
  return env.GITHUB_ACTIONS === "true" && !env.GITLAB_CI;
}
