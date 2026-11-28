// The CI job list, DERIVED — so preflight's "not covered by this harness" disclaimer
// cannot quietly under-report.
//
// WHY THIS EXISTS.
//
// `preflight.mjs` prints, beside its PASSED verdict, the jobs a green preflight says
// nothing about. That sentence is the most load-bearing line the harness emits: it is
// read at the exact moment someone decides to push. It was a hardcoded array of three:
//
//     deploy-stack, durable-persistence, secret-scan
//
// The repo runs many more than three CI jobs — `enumerateCiJobs()` below counts them,
// and `check-preflight-ci-parity.mjs` prints the current figure on every run, so no
// number is typed here (the sentence in this slot said NINETEEN and was stale within
// weeks; the count only moves upward). CodeQL, the level-10 audit, the connector
// emulator smoke, phase-pr-evidence and the entire iOS suite were all absent from a
// list whose whole purpose is to enumerate what is absent. A reader who takes the disclaimer at
// face value — the only reasonable reading — concludes everything else IS covered.
//
// So the disclaimer had the exact defect the harness around it exists to prevent: a
// coverage claim maintained by hand, drifting silently as the thing it described grew.
// Same shape as the mutation-guard registry that swept the wrong file set and the
// connector-discipline gate that walked directories only. Fixed the same way: derive
// the population, and make the exemptions self-invalidating.
//
// HOW. Jobs are read out of `.github/workflows/`. Each must be classified exactly once:
//
//   MIRRORED    — preflight genuinely runs the same gates locally, so a green preflight
//                 does say something about it.
//   NOT_A_GATE  — cannot fail a pull request on its own merits: deploys, bots,
//                 release automation. Listing these as "uncovered" would be noise that
//                 trains people to skim the section that matters.
//   everything else → printed as UNCOVERED, automatically, forever.
//
// A classified job that no longer exists FAILS `check-preflight-ci-parity.mjs`. An
// exemption that outlives its subject re-permits the gap it was granted for and reads
// as intentional ever after — the rule `check-guard-registries.mjs` established and
// `KNOWN_GAPS` proved on a real fix.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workflowDir = join(repoRoot, ".github", "workflows");

// `scheduled-verification.yml:mutation-sweep` (added 2026-08-21) is likewise
// deliberately NOT classified: preflight does not run the 40-minute sweep and
// must keep printing it as uncovered — that footer line IS the honest cadence
// statement. The daily cron runs it; a survivor opens the tracking issue.
// `review-hub-ci.yml:breadth` (the verify:breadth lane, added 2026-08-11) is
// deliberately NOT classified here. It is a real gate, but preflight does not
// run it — that is the whole point of the lane — so it must keep appearing in
// preflight's "not covered by this harness" footer, which is exactly what an
// unclassified job does. Classifying it MIRRORED would claim coverage preflight
// no longer has; NOT_A_GATE would be false. Run it locally with
// `pnpm run verify:breadth` when touching a deferred family or a doctrine doc.

/** Preflight runs these gates locally. Reason = what makes the local run equivalent. */
export const MIRRORED = new Map([
  [
    "review-hub-ci.yml:validation",
    "preflight runs the same typecheck, proofs and safety gates this job runs",
  ],
  // The proof scaffold runs as three parallel shards since 2026-11-13; preflight still
  // runs every one of their steps serially, so each shard is mirrored for the same reason
  // the single job was. `validation-gate` runs no gate of its own: it fails unless every
  // shard result is `success` (scripts/check-ci-shard-aggregate.mjs), which preflight
  // mirrors by stopping red on the first failing step.
  [
    "review-hub-ci.yml:validation-heavy-a",
    "preflight runs the tz, device-management, lane and staged-worker proofs this shard runs",
  ],
  [
    "review-hub-ci.yml:validation-heavy-b",
    "preflight runs the loop-state, skill-conflict, hygiene, figure, proof-count and browser E2E gates this shard runs",
  ],
  [
    "review-hub-ci.yml:validation-gate",
    "aggregates the three shards above into the required check; preflight fails on the same step failures",
  ],
  [
    "review-hub-ci.yml:docs-sanity",
    "preflight runs the doc-orphan, figure, proof-count and unsafe-claim checks directly",
  ],
  [
    "supply-chain.yml:sbom",
    "preflight asserts the committed CycloneDX SBOM is in sync, which is what this job regenerates",
  ],
]);

/** Cannot fail a PR on its own merits — deploys, bots, release plumbing. */
export const NOT_A_GATE = new Map([
  ["pages.yml:build", "builds the GitHub Pages site; a publish step, not a correctness gate"],
  ["pages.yml:deploy", "publishes to GitHub Pages"],
  ["pr-triage.yml:triage", "labels and summarises the PR; advisory, never blocking"],
  [
    "supply-chain.yml:sbom-sync",
    "commits a regenerated SBOM back to a dependabot branch; bot plumbing, and the drift it fixes is gated by supply-chain.yml:sbom",
  ],
  [
    // Exempt because it is report-only: it opens or updates a tracking issue and never
    // blocks a pull request. Since plan row 171 (2026-09-30) it runs preflight whole
    // plus the breadth lane — no longer a hand-picked selection, which this reason said
    // until then; scripts/check-scheduled-verification-scope.mjs holds that shape.
    "scheduled-verification.yml:verify",
    "report-only daily rot detection running full preflight + the breadth lane (see the workflow header); opens a tracking issue, never blocks a PR",
  ],
]);

/** Every job defined in `.github/workflows/`, as `file.yml:job-id`. */
export function enumerateCiJobs(dir = workflowDir) {
  const { files, parsed, jobs } = readCiWorkflows(dir);
  // Fail closed: a workflow file that contributed no `jobs:` block would otherwise
  // vanish from the count and shorten preflight's "not covered" disclaimer.
  if (parsed.length !== files.length) {
    const lost = files.filter((f) => !parsed.includes(f));
    throw new Error(`ci-jobs: ${lost.join(", ")} has no top-level \`jobs:\` this parser can find — refusing to enumerate a partial CI job list`);
  }
  return jobs;
}

/**
 * Read every workflow in `dir`. `files` is the readdir count, `parsed` the files a
 * top-level `jobs:` was found in; callers compare the two. `jobs:` is anchored with
 * /^jobs:/m, NOT indexOf("\njobs:") — the newline form missed a workflow whose FIRST
 * line is `jobs:` and dropped it with no log (BUILD_BACKLOG, finding #5).
 */
export function readCiWorkflows(dir) {
  const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort();
  const parsed = [];
  const jobs = [];
  for (const file of files) {
    const text = readFileSync(join(dir, file), "utf8");
    const at = text.search(/^jobs:/m);
    if (at < 0) continue;
    parsed.push(file);
    const rest = text.slice(at);
    // The `jobs:` section ends at the next top-level key: a line whose first character
    // is neither whitespace nor `#`. Keys under any later section are not jobs.
    const firstNl = rest.indexOf("\n");
    const stop = firstNl < 0 ? -1 : rest.slice(firstNl).search(/\n[^\s#]/);
    const body = stop < 0 ? rest : rest.slice(0, firstNl + stop + 1);
    const keys = [...body.matchAll(/^ {2}([a-zA-Z0-9_-]+):$/gm)];
    keys.forEach((m, i) => {
      // The job's own block ends where the next job key starts; only a DIRECT
      // (4-space) `name:` inside it is the job's display name. Nested step names
      // and sibling jobs' names are not this job's.
      const end = i + 1 < keys.length ? keys[i + 1].index : body.length;
      const block = body.slice(m.index + m[0].length, end);
      const named = block.match(/^ {4}name:[ \t]*(.+)$/m);
      jobs.push({
        id: `${file}:${m[1]}`,
        label: named ? named[1].trim().replace(/^['"]|['"]$/g, "") : m[1],
      });
    });
  }
  return { files, parsed, jobs: jobs.sort((a, b) => a.id.localeCompare(b.id)) };
}

/**
 * Split the derived job list three ways, and report classifications that have gone stale.
 *
 * `stale` is the self-invalidating half: an id in MIRRORED or NOT_A_GATE that no workflow
 * defines any more. Callers are expected to FAIL on it rather than log it.
 */
export function classifyCiJobs() {
  const jobs = enumerateCiJobs();
  const ids = new Set(jobs.map((j) => j.id));
  const uncovered = jobs.filter((j) => !MIRRORED.has(j.id) && !NOT_A_GATE.has(j.id));
  const stale = [...MIRRORED.keys(), ...NOT_A_GATE.keys()].filter((id) => !ids.has(id));
  return { jobs, uncovered, stale };
}

/** One line per uncovered job, padded for the preflight footer. */
export function uncoveredLines() {
  const { uncovered } = classifyCiJobs();
  const width = Math.max(...uncovered.map((j) => j.id.split(":")[1].length), 0);
  return uncovered.map((j) => `${j.id.split(":")[1].padEnd(width)}  (${j.label})`);
}
