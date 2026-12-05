/** Run the shared Mac preflight on an exact GitLab review subject, for evidence only.
 * A selected local launcher supplies the authenticated reader and retained original.
 * This entry has no merge, publication or approval authority.
 */
import { spawnSync } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import { isDeepStrictEqual, types } from "node:util";
import { fileURLToPath } from "node:url";
import { observeGitLabProtectedMainline } from "./gitlab-ci-observers.mjs";
import { collectGitLabReviewHubQualificationEvidence } from "./gitlab-merge-collector.mjs";
import { inspectGitLabRetainedOriginal, inspectGitLabRetainedQualificationCapture } from "./gitlab-merge-evidence.mjs";
import { scrubProcessGitEnv } from "./scratch-git.mjs";
import { readCommittedGitLabScheduledRegistry } from "../check-gitlab-review-context.mjs";

const repo = fileURLToPath(new URL("../../", import.meta.url)).replace(/\/$/, "");
const nativeSchema = "signalgrid-gitlab-native-preflight/v1";
const historicalLine = "nightly-build-agent: original GitHub retirement remains outside GitLab review";
const legacyArguments = new Set(["--quick", "--slice", "--slice-record", "--slice-plan", "--aggregate",
  "--slices", "--jobs-result", "--list-steps"]);
let active = null;

/** "unresolved" until a decision record closes the audit; then "closed-unverified (DR-nnn)" — closed by a
 *  proposed record that takes effect only by the owner's merge, because the original repository could not be
 *  reached; never "resolved": post-retirement silence was not verified. */
function legacyRetirementState(evidence) {
  const closed = evidence?.scheduledRegistry?.closedAudits;
  if (Array.isArray(closed) && closed.length === 1 && /^DR-\d{3}$/.test(closed[0]?.decisionRecord ?? "")) {
    return `closed-unverified (${closed[0].decisionRecord})`;
  }
  return "unresolved";
}

function report(status, reasonCode, evidence = null) {
  return { schema: nativeSchema, status, reasonCode, evidence, legacyGitHubRetirement: legacyRetirementState(evidence),
    evidenceOnly: true, authority: false };
}

function observed(report) {
  return report?.schema === "signalgrid-gitlab-native-qualification/v1"
    && report.status === "observed" && report.evidenceOnly === true && report.authority === false && report.evidence;
}

function gitAtCheckout() {
  const env = { ...process.env };
  scrubProcessGitEnv(env);
  env.GIT_GRAFT_FILE = "/dev/null";
  env.GIT_NO_LAZY_FETCH = "1";
  env.GIT_TERMINAL_PROMPT = "0";
  env.GIT_ALLOW_PROTOCOL = "";
  return (...args) => spawnSync("/usr/bin/git", ["--no-replace-objects", "--no-optional-locks",
    "-c", "core.fsmonitor=false", ...args], { cwd: repo, encoding: "utf8", timeout: 10_000, env });
}

function inspectCheckout(selection, git) {
  try {
    if (realpathSync(repo) !== repo) return null;
    const { dev, ino } = lstatSync(repo);
    const read = (...args) => {
      const result = git(...args);
      if (result.status !== 0) throw new Error("Cannot observe selected checkout");
      return result.stdout.trim();
    };
    const [root, headSha, treeSha] = read("rev-parse", "--show-toplevel", "HEAD^{commit}", "HEAD^{tree}").split("\n");
    if (root !== repo || headSha !== selection.headSha || !/^[a-f\d]{40}$/.test(treeSha)
      || read("status", "--porcelain=v1", "--untracked-files=all", "--ignore-submodules=none")
      || read("for-each-ref", "--count=1", "--format=%(refname)", "refs/replace/")
      || read("rev-parse", "--is-shallow-repository") !== "false"
      || read("merge-base", headSha, selection.targetSha) !== selection.diffBaseSha) return null;
    const after = lstatSync(repo);
    if (after.dev !== dev || after.ino !== ino) return null;
    return { headSha, treeSha, targetSha: selection.targetSha, diffBaseSha: selection.diffBaseSha, dev, ino };
  } catch {
    return null;
  }
}

/** The shared plan is evaluated once in its own launcher process. */
export async function runGitLabNativePreflight(options = {}) {
  if (active) return report("held", "native_preflight_in_use");
  if (process.argv.slice(2).some(arg => legacyArguments.has(arg))
    || process.env.CI || process.env.GITHUB_ACTIONS || process.env.GITLAB_CI) {
    return report("held", "native_local_context_required");
  }
  try {
    if (!options || typeof options !== "object" || types.isProxy(options)) return report("held", "selection_invalid");
    const captured = Object.hasOwn(options, "capture");
    const mainlineSelected = Object.hasOwn(options, "getMainlineCi");
    const expectedOptions = ["expected", captured ? "capture" : "original", "get", ...(mainlineSelected ? ["getMainlineCi"] : [])];
    if ((captured || mainlineSelected) && (![Object.prototype, null].includes(Object.getPrototypeOf(options))
      || Reflect.ownKeys(options).length !== expectedOptions.length || !expectedOptions.every(key => {
        const field = Object.getOwnPropertyDescriptor(options, key);
        return field?.enumerable && Object.hasOwn(field, "value");
      }))) return report("held", "selection_invalid");
    const { expected, original, capture, get, getMainlineCi } = options;
    if (mainlineSelected && (typeof getMainlineCi !== "function" || types.isProxy(getMainlineCi) || getMainlineCi === get)) {
      return report("held", "gitlab_mainline_selection_invalid");
    }
    // Copy caller-selected inputs before any transport callback is allowed to run.
    const invalid = captured ? inspectGitLabRetainedQualificationCapture(capture, expected)
      : inspectGitLabRetainedOriginal(original, expected);
    if (invalid) return report("held", invalid.reasonCode);
    const selection = structuredClone(expected);
    const retained = structuredClone(captured ? capture : original);
    const collect = () => collectGitLabReviewHubQualificationEvidence(captured
      ? { expected: selection, capture: retained, get } : { expected: selection, original: retained, get });
    const first = collect();
    const hosted = observed(first);
    if (!hosted) return report("held", first.reasonCode ?? "hosted_evidence_unverified");
    const git = gitAtCheckout();
    const checkout = inspectCheckout(hosted, git);
    if (!checkout) return report("held", "checkout_unverified");

    let scheduledRegistry = null;
    let mainline = null;
    let result = null;
    active = { taken: false, session: Object.freeze({
      auditScheduledRegistry() {
        scheduledRegistry = readCommittedGitLabScheduledRegistry(checkout.headSha, git, {
          GITLAB_CI: "true", CI_PIPELINE_SOURCE: "merge_request_event",
        });
        return scheduledRegistry.reported.filter(line => line !== historicalLine);
      },
      async auditMainline(observation) {
        if (!mainlineSelected || !["liveness", "streaks"].includes(observation)) return null;
        const { projectId, repositoryUrl, targetBranch, targetSha } = hosted;
        mainline ??= await observeGitLabProtectedMainline({
          expected: { projectId, repositoryUrl, targetBranch, targetSha }, get: getMainlineCi,
        });
        if (mainline.status !== "observed") return null;
        if (observation === "liveness") {
          const state = mainline.exactTipLiveness.state;
          if (state === "alive") return { status: "ok" };
          return { status: state === "dark" ? "reported" : "unverified",
            line: "GitLab mutation-sweep liveness at the selected protected tip is " + state };
        }
        const { jobs, unknown, red } = mainline.streaks;
        if (!jobs || unknown) return { status: "unverified", line: "GitLab mainline historical verdicts are incomplete" };
        if (red) return { status: "reported", line: "GitLab recorded " + red + " mainline red streak(s)" };
        return { status: "ok" };
      },
      finish({ planSha256, expectedSteps, checks, breadth, failed }) {
        const missingInputs = checks.filter(check => check.observation !== undefined)
          .map(({ observation, name }) => ({ observation, check: name }));
        const evidence = { hosted, checkout, planSha256, expectedSteps, checks, breadth, failedStep: failed, scheduledRegistry,
          ...(missingInputs.length ? { missingInputs } : {}), ...(mainline === null ? {} : { mainline }) };
        const finalHosted = observed(collect());
        if (!isDeepStrictEqual(checkout, inspectCheckout(hosted, git))) {
          result = report("held", "checkout_changed", evidence);
        } else if (!isDeepStrictEqual(hosted, finalHosted)) {
          result = report("held", "hosted_evidence_changed", evidence);
        } else if (failed || breadth?.status === "failed") {
          result = report("failed", "local_check_failed", evidence);
        } else if (missingInputs.length) {
          result = report("incomplete", "gitlab_mainline_ci_observation_required", evidence);
        } else if (!scheduledRegistry || checks.length !== expectedSteps || checks.some(check => check.status !== "ok")
          || breadth?.status !== "ok") {
          result = report("incomplete", "local_checks_incomplete", evidence);
        } else {
          result = report("review_checks_completed", null, evidence);
        }
      },
    }) };
    try {
      await import("../preflight.mjs");
      return result ?? report("held", "native_plan_did_not_close");
    } finally {
      active = null;
    }
  } catch {
    return report("held", "native_plan_unverified");
  }
}

/** Used by the shared plan. Importing the plan alone cannot enter native mode. */
export function takeGitLabNativePreflight() {
  if (!active || active.taken) throw new Error("GitLab native preflight has no selected invocation");
  active.taken = true;
  return active.session;
}
