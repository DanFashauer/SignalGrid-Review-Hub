// Validate the checkout for the GitLab merge-request review job.
// The diff base is the MR's comparison point, not an observation of the current target tip.
// This job context has no merge authority and carries no GitHub retirement evidence.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isMainModule } from "./lib/is-main.mjs";
import { scrubProcessGitEnv } from "./lib/scratch-git.mjs";
import { auditGitLabScheduledRegistry } from "./check-scheduled-routines.mjs";

const targetBranch = "SignalGrid_Alpha";
const oid = /^(?!0{40}$)[0-9a-f]{40}$/;
const id = /^[1-9][0-9]{0,14}$/;

function refusal(reason) {
  console.error(`GitLab review context unavailable: ${reason}`);
  return 1;
}

export function readCommittedGitLabScheduledRegistry(headSha, git, env) {
  function read(relativePath) {
    const blob = git("show", `${headSha}:${relativePath}`);
    if (blob.status !== 0) throw new Error(`cannot read ${relativePath} at the selected commit`);
    return blob.stdout;
  }
  const listed = git("ls-tree", "-r", "--name-only", "-z", headSha, "--", "artifacts/agent-heartbeats/");
  if (listed.status !== 0) throw new Error("cannot enumerate the committed heartbeat directory");
  const paths = listed.stdout.split("\0").filter(path => /^artifacts\/agent-heartbeats\/[^/]+\.json$/.test(path));
  const heartbeats = Object.fromEntries(paths.map(path => [path, read(path)]));
  const registry = JSON.parse(read("docs/agent/scheduled-routines.json"));
  const rosterText = read("docs/agent/org-roster.json");
  const result = auditGitLabScheduledRegistry(registry, heartbeats, rosterText, read, env);
  if (result.fatal.length) throw new Error(result.fatal.join("\n"));
  return { status: "checked", declaredRoutines: registry.routines.length, heartbeats: paths.length,
    outstandingAudits: result.outstandingAudits, ...(result.closedAudits.length ? { closedAudits: result.closedAudits } : {}),
    reported: result.reported };
}

function main(env, { scheduledRegistry = false } = {}) {
  const {
    CI_PROJECT_ID: projectId,
    CI_PIPELINE_ID: pipelineId,
    CI_MERGE_REQUEST_IID: mergeRequestIid,
    CI_COMMIT_SHA: headSha,
    CI_MERGE_REQUEST_DIFF_BASE_SHA: diffBaseSha,
  } = env;

  if (env.GITLAB_CI !== "true" || env.CI_SERVER_URL !== "https://gitlab.com"
    || env.CI_PIPELINE_SOURCE !== "merge_request_event" || env.CI_MERGE_REQUEST_EVENT_TYPE !== "detached") {
    return refusal("expected a GitLab.com detached merge request pipeline");
  }
  if (![projectId, pipelineId, mergeRequestIid].every(value => id.test(value))
    || projectId !== env.CI_MERGE_REQUEST_PROJECT_ID || projectId !== env.CI_MERGE_REQUEST_SOURCE_PROJECT_ID
    || env.CI_MERGE_REQUEST_REF_PATH !== `refs/merge-requests/${mergeRequestIid}/head`
    || env.CI_MERGE_REQUEST_TARGET_BRANCH_NAME !== targetBranch || env.CI_MERGE_REQUEST_TARGET_BRANCH_PROTECTED !== "true"
    || !env.CI_MERGE_REQUEST_SOURCE_BRANCH_NAME || env.CI_MERGE_REQUEST_SOURCE_BRANCH_NAME === targetBranch) {
    return refusal("expected a same-project merge request targeting the protected review branch");
  }
  if (!oid.test(headSha) || !oid.test(diffBaseSha)) return refusal("commit or diff-base identity is missing or malformed");

  const childEnv = { ...env };
  scrubProcessGitEnv(childEnv);
  childEnv.GIT_GRAFT_FILE = "/dev/null";
  const git = (...args) => spawnSync("git", ["--no-replace-objects", "--no-optional-locks", ...args], {
    env: childEnv, encoding: "utf8", timeout: 10_000,
  });
  const head = git("rev-parse", "--verify", "HEAD^{commit}");
  if (head.status !== 0 || head.stdout.trim() !== headSha) return refusal("checkout HEAD differs from the pipeline commit");
  const status = git("status", "--porcelain", "--untracked-files=no", "--ignore-submodules=none");
  if (status.status !== 0 || status.stdout !== "") return refusal("tracked checkout is not clean");
  const replacements = git("for-each-ref", "--count=1", "--format=%(refname)", "refs/replace/");
  if (replacements.status !== 0 || replacements.stdout !== "") return refusal("checkout replacement refs are present or unreadable");
  const ancestry = git("merge-base", "--is-ancestor", diffBaseSha, headSha);
  if (ancestry.status !== 0) return refusal("the selected diff base is unavailable or is not an ancestor of HEAD");

  const evidence = { scope: "gitlab_review_context", projectId, pipelineId, mergeRequestIid,
    headSha, diffBaseSha, targetBranch, legacyGitHubRetirement: "not_evaluated", authority: false };
  if (scheduledRegistry) {
    try {
      evidence.scheduledRegistry = readCommittedGitLabScheduledRegistry(headSha, git, env);
    } catch (error) {
      console.error(`GitLab scheduled-registry validation failed: ${error.message}`);
      return 1;
    }
  }
  console.log(JSON.stringify(evidence));
  return 0;
}

if (isMainModule(process.argv[1], import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--self-test") {
    const testFile = fileURLToPath(new URL("./mac/local-brain/test/gitlab-review-context.test.mjs", import.meta.url));
    const result = spawnSync(process.execPath, ["--test", testFile], { stdio: "inherit", timeout: 30_000 });
    process.exitCode = result.status ?? 1;
  } else if (args.length === 0 || (args.length === 1 && args[0] === "--scheduled-registry")) {
    process.exitCode = main(process.env, { scheduledRegistry: args.length === 1 });
  } else {
    process.exitCode = refusal("unsupported review arguments");
  }
}
