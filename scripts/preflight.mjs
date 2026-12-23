// SignalGrid preflight — one command that runs the WHOLE gate suite locally,
// mirroring CI, so a change is proven correct BEFORE it is pushed. This is the
// mechanical half of the two-layer self-review (docs/SELF_REVIEW.md); the other
// half is the adversarial agent review a human/agent runs on the diff.
//
//   node scripts/preflight.mjs          # full suite (what CI runs)
//   node scripts/preflight.mjs --quick  # skip the heavy web/app builds
//   node scripts/preflight.mjs --changed-since origin/SignalGrid_Alpha  # MR: unchanged gate tests / agent machinery skip
//   node scripts/preflight.mjs --list [--changed-since <ref>]           # selection only; no gates run
//   node scripts/preflight.mjs --self-test                            # selection regression controls only
//   node scripts/preflight.mjs --audit-selection                      # manual: re-derive scripts/preflight-selection-pure.json
//   node scripts/preflight.mjs --slice k/n --slice-record <file>   # ONE slice of the same list (a subset, never a verdict)
//   node scripts/preflight.mjs --aggregate <dir> --slices n --jobs-result <ci result>   # judge n slice records as one run
//   node scripts/preflight.mjs --slice-plan n                      # print who owns what, and stop
//
// Exits non-zero on the first failing gate and prints a compact report, so
// "green preflight" means "CI will be green".
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { ensureCloudQualificationLease } from "./lib/cloud-qualification-lease.mjs";
import { freeE2ePorts } from "./lib/e2e-ports.mjs";
import { appendFileSync, closeSync, constants, copyFileSync, existsSync, rmSync, symlinkSync, fstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { tmpdir } from "node:os";
import { resolve, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { uncoveredLines } from "./lib/ci-jobs.mjs";
import { usesGitHubCi } from "./lib/clock-gate-scope.mjs";
import { isMainModule } from "./lib/is-main.mjs";
import { nativeBuildExclusion } from "./lib/platform-native-build.mjs";
import { classifyStep, expectFor, playwrightFailureSummary } from "./lib/preflight-verdict.mjs";
import { remeasureInconclusive } from "./lib/preflight-remeasure.mjs";
import { aggregate, expectedSequence, parseSlice, planHash, planOf, roleOf, sliceRecord } from "./lib/preflight-slice.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const gitLabNative = isMainModule(process.argv[1], import.meta.url)
  ? null : (await import("./lib/gitlab-native-preflight.mjs")).takeGitLabNativePreflight();
const quick = process.argv.includes("--quick");
// SLICES (scripts/lib/preflight-slice.mjs). One hosted macOS runner cannot finish this list
// inside the PR Mac check's work bound, so that check runs the SAME list as n slices on n
// machines and one aggregate judges their union. Plain `node scripts/preflight.mjs` is unchanged.
const argAfter = (flag) => { const i = process.argv.indexOf(flag); return i === -1 ? null : process.argv[i + 1] ?? ""; };
const slice = process.argv.includes("--slice") ? parseSlice(argAfter("--slice")) : null;
const changedSince = argAfter("--changed-since");
if (changedSince !== null && (!changedSince || changedSince.startsWith("-"))) {
  console.error("preflight: --changed-since needs <git-ref>.");
  process.exit(2);
}
// Native qualification and slices certify the COMPLETE plan. They cannot inherit a subset or a metadata exit.
if (gitLabNative && (changedSince !== null || process.argv.includes("--list") || process.argv.includes("--self-test"))) {
  throw new Error("Native qualification requires full preflight, without change selection or metadata modes");
}
if (changedSince !== null && (slice || process.argv.includes("--aggregate") || process.argv.includes("--slice-plan"))) {
  console.error("preflight: --changed-since cannot be combined with slices or aggregation (those require the full plan).");
  process.exit(2);
}

// Exact allowlists: unknown steps run. A self-test entry exercises ONLY its gate, not the
// product. Product/security/claim gates (including their self-tests) and proof/test suites
// are deliberately absent. Do not infer machinery from a directory: local-brain/test also
// contains product auth and shared-parser regressions.
const GATE_SELF_TEST_SCRIPTS = new Set([
  "preflight.mjs", "gen-claim-inventory-md.mjs", "check-claim-inventory-anchors.mjs",
  "check-cited-paths.mjs", "check-stamp-citations.mjs", "check-cited-commands.mjs",
  "check-doc-line-counts.mjs", "check-status-figures.mjs", "check-gate-census.mjs",
  "capability-index.mjs", "loop-state.mjs", "check-doc-orphans.mjs", "check-lessons.mjs",
  "lib/land-branch-gate.mjs", "mac/build-tick-stages.mjs", "scan-estate-citations.mjs",
  "check-wire-truth-ledger.mjs", "check-index-banner-parity.mjs", "check-cross-doc-banner-parity.mjs",
  "check-published-page-scope-banner.mjs", "check-readiness-figure.mjs", "classify-failure.mjs",
  "scan-gaps.mjs", "check-doc-html-figures.mjs", "check-derived-doc-figures.mjs",
  "check-performance-figures.mjs", "check-sim-result-provenance.mjs", "check-discovery-log.mjs",
  "check-documented-branches.mjs", "check-env-doc-readers.mjs", "check-markdown-links.mjs",
  "check-role-heading-status.mjs", "agent/absence-check.mjs", "check-untracked-ignore.mjs",
  "check-brain-freshness.mjs", "brain-cycle-decide.mjs", "brain-cycle.mjs",
  "check-package-reachability.mjs", "check-cited-symbols.mjs", "check-inspiration-catalog-structure.mjs",
  "check-entry-guards.mjs", "check-shipped-imports.mjs", "check-plugin-manifest.mjs",
  "check-rendered-assets.mjs", "check-skill-instruction-conflicts.mjs", "check-gitignore-producers.mjs",
  "check-cost-figures.mjs", "check-override-parity.mjs", "check-ci-host-observer-lock.mjs",
  "mac/run-requests.mjs", "mac/migrate-forge-state.mjs", "lib/forge.mjs", "mac/brain-proposal-pr.mjs",
  "mac/local-brain/repairs/guards.py", "mac/statusline.sh", "check-scratch-git-hygiene.mjs",
  "check-row-citations.mjs", "check-preflight-ci-parity.mjs", "check-repo-links.mjs",
  "check-site-figures.mjs", "check-skill-plane-conformance.mjs", "check-agent-raise-hand.mjs",
  "check-gitlab-review-context.mjs", "check-gate-self-tests-run.mjs", "check-walker-floors.mjs",
  "lib/native-build-attestation.mjs", "check-workspace-cycles.mjs", "check-scheduled-workflow-liveness.mjs",
  "check-scheduled-verification-scope.mjs", "ensure-lib-build.mjs", "lib/e2e-ports.mjs",
  "check-sim-requests.mjs", "check-resource-scan-binding.mjs", "check-memory-freshness.mjs",
  "check-scheduled-routines.mjs", "check-lab-registry.mjs", "check-org-roster.mjs",
  "check-task-routing.mjs", "route-open-issues.mjs", "check-backlog-ownership.mjs",
  "check-raised-hands.mjs", "check-backlog-evidence.mjs", "check-row-status-drift.mjs",
  "check-surface-ownership.mjs", "check-role-coverage.mjs", "check-pr-gate-falsification.mjs",
  "brain-cycle-merge-decide.mjs", "check-review-coverage.mjs", "check-surface-review-coverage.mjs",
  "check-lane-messages.mjs", "raised-hands.mjs", "mac/host-health.mjs",
  "check-build-tick-host-gate.mjs", "check-keep-awake-installer.mjs", "objective-loop.mjs",
  "check-vendor-doc-drift.mjs", "check-mainline-workflow-streaks.mjs", "check-local-build-regressions.mjs",
  "work-queue.mjs",
].map(name => `scripts/${name}`));
const AGENT_MACHINERY_SCRIPTS = new Set([
  "check-pruner-exact-ref.mjs", "check-lane-push.mjs", "check-lane-mismatch.mjs", "check-lane-readback.mjs",
  "check-lane-delivery.mjs", "check-lane-lease-tree.mjs", "check-lane-heartbeat-refresh.mjs",
  "check-lane-repair.mjs", "check-lane-repair-callers.mjs", "check-lane-repair-bounds.mjs",
  "check-lane-messages.mjs", "check-scratch-git-hygiene.mjs", "check-skill-instruction-conflicts.mjs",
  "check-agent-roster.mjs", "check-skill-plane-conformance.mjs", "check-agent-raise-hand.mjs",
  "check-plugin-manifest.mjs", "check-task-routing.mjs", "check-org-roster.mjs",
  "check-backlog-ownership.mjs", "check-backlog-evidence.mjs", "check-row-status-drift.mjs",
  "check-role-heading-status.mjs", "objective-loop.mjs", "raised-hands.mjs", "check-raised-hands.mjs",
  "mac/local-brain/test/job-state.test.mjs", "mac/local-brain/test/task-selector.test.mjs",
  "mac/local-brain/test/task-selector-control-scope.test.mjs", "mac/local-brain/test/mac-scope.test.mjs",
  "mac/local-brain/test/route-runner.test.mjs", "mac/local-brain/test/route-runner-failover.test.mjs",
  "mac/local-brain/test/brain-failover.test.mjs", "mac/local-brain/test/workload-fit.test.mjs",
  "mac/local-brain/test/log-scan.test.mjs", "mac/local-brain/test/forge.test.mjs",
  "mac/local-brain/test/build-tick-forge.test.mjs", "mac/local-brain/test/role-heading-indent.test.mjs",
  "mac/local-brain/test/raise-hand-visible-clause.test.mjs",
].map(name => `scripts/${name}`));
const SELECTION_SHARED_INPUTS = new Set(["scripts/preflight.mjs", "scripts/preflight-selection-pure.json", "package.json", "pnpm-lock.yaml", ".gitlab-ci.yml"]);
function changedFilesSince(ref, git = spawnSync) {
  try {
    // No rename folding: moving a script away must still report its old path. NULs
    // preserve spaces/newlines. Missing refs/merge bases, truncated output and errors
    // all select MORE checks. Never fetch implicitly (including partial-clone blobs).
    const result = git("git", ["diff", "--name-only", "-z", "--no-renames", `${ref}...HEAD`, "--"], {
      cwd: repo, encoding: "utf8", timeout: 10_000, maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "" },
    });
    if (result.status !== 0 || result.error || result.signal || typeof result.stdout !== "string"
      || (result.stdout !== "" && !result.stdout.endsWith("\0"))) return null;
    return new Set(result.stdout.split("\0").filter(Boolean));
  } catch { return null; }
}
function selectionSource(path) {
  // Node resolves symlinks before loading relative imports. An alias whose target
  // we have not modelled cannot establish an unchanged closure.
  if (realpathSync(path) !== path) throw Error("symlinked selection input");
  return readFileSync(path, "utf8");
}
function localImportClosure(script, readSource) {
  const closure = new Set();
  const pending = [resolve(repo, script)];
  // Scan raw text conservatively: import-looking examples/comments can select
  // extra checks, but cannot hide a real import behind string/regex masking.
  const gap = String.raw`(?:\s|/\*[\s\S]*?\*/|//[^\r\n\u2028\u2029]*(?:\r\n|[\r\n\u2028\u2029]|$))*`;
  const literal = String.raw`(["'])((?:\\[\s\S]|(?!\1)[^\\\r\n])*)\1`;
  const specifier = new RegExp(`^(?:${gap})${literal}`);
  const dynamicLiteral = new RegExp(`^\\(${gap}${literal}${gap}(?=[,)])`);
  try {
    while (pending.length > 0) {
      const file = pending.pop();
      const path = relative(repo, file);
      if (path.startsWith("../") || !/\.(?:mjs|cjs|js|json)$/.test(path)) return null;
      if (closure.has(path)) continue;
      closure.add(path);
      const source = readSource(file);
      if (typeof source !== "string") return null;
      // require() and escaped syntax need a resolver outside this import model.
      if (/\brequire\s*\(|\\u(?:\{|[0-9a-f]{4})/i.test(source)) return null;
      for (const match of source.matchAll(/\b(?:import|from)\b/g)) {
        const tail = source.slice(match.index + match[0].length).replace(new RegExp(`^${gap}`), "");
        let found;
        if (match[0] === "import" && tail.startsWith("(")) {
          found = dynamicLiteral.exec(tail);
          if (!found) return null;
        } else {
          // import.meta and declarations without a module specifier add no edge;
          // the separate `from` match reads static imports and re-exports.
          if (!/^["']/.test(tail)) continue;
          found = specifier.exec(tail);
          if (!found) return null;
        }
        const spec = found[2];
        // URL spelling, escapes and aliases cannot be compared as plain Git paths.
        if (/[\\%?#\x00]/.test(spec) || /^(?:\/|file:)/.test(spec)) return null;
        if (/^\.{1,2}\//.test(spec)) pending.push(resolve(dirname(file), spec));
      }
    }
    return closure;
  } catch { return null; }
}
const PURE_FILE = "scripts/preflight-selection-pure.json";
const stepKey = step => step.cmd.join(" ");
// A step may skip only if it is PROVEN tree-independent (`--audit-selection` writes this list).
// Missing/unreadable/malformed file => empty set => everything runs.
function loadPureSteps() {
  try {
    const list = JSON.parse(readFileSync(resolve(repo, PURE_FILE), "utf8"));
    return new Set(Array.isArray(list) ? list.filter(k => typeof k === "string") : []);
  } catch { return new Set(); }
}
const isSkippableStep = step => AGENT_MACHINERY_SCRIPTS.has(step.cmd[1])
  || (step.cmd.includes("--self-test") && GATE_SELF_TEST_SCRIPTS.has(step.cmd[1]));
function shouldRunChangedStep(step, paths, readSource = selectionSource, pure = loadPureSteps()) {
  if (paths === null) return true;
  const script = step.cmd[1];
  if (!isSkippableStep(step) || !pure.has(stepKey(step)) || paths.has(script)
    || [...paths].some(path => path.startsWith("scripts/lib/") || SELECTION_SHARED_INPUTS.has(path))) return true;
  const closure = localImportClosure(script, readSource);
  return closure === null || [...closure].some(path => paths.has(path));
}
const changedFiles = changedSince === null ? null : changedFilesSince(changedSince);
if (changedSince !== null && changedFiles === null) {
  console.warn(`preflight: cannot compute diff since ${changedSince}; running all steps.`);
}
const changeSkipReason = step => shouldRunChangedStep(step, changedFiles) ? null : `SKIPPED (unchanged since ${changedSince})`;

// Ordered gates — a complete mirror of the CI jobs that need NOTHING BUT NODE
// (one honest exception: `proof:mobile-app-catalog` shells to python3, which is
// present on every CI image and every dev machine this repo targets; by design
// that proof FAILS — never skips — when python3 is absent, so this list still
// cannot silently pass a gate it could not run):
// `validation` and `docs-sanity` from `.github/workflows/review-hub-ci.yml`, plus
// the SBOM-drift gate from `supply-chain.yml`'s `sbom` job. Keep this list in
// lockstep with those; a proof that runs in CI but not here would let a red build
// pass preflight.
//
// WHAT IT DOES NOT COVER is NOT listed here. It is DERIVED and printed with the
// verdict at the bottom of this file (`uncoveredLines()` from
// ./lib/ci-jobs.mjs), and that is the only list to read.
//
// A hand-written copy stood in this slot and rotted exactly as you would expect.
// It said "Six CI jobs run on pull_request; this mirrors three. The other three
// need external services" and then named durable-persistence, deploy-stack and
// secret-scan. Three errors in four lines: `review-hub-ci.yml:podman-stack` and
// `review-hub-ci.yml:breadth` were never named at all, and `secret-scan` is a
// `supply-chain.yml` job rather than a fourth review-hub-ci one — so the list
// whose entire job is to enumerate what preflight does not prove was itself
// under-reporting. Same defect as the three-string array the derived footer
// replaced, re-introduced one comment higher up.
//
// So: a green preflight means EVERYTHING THIS HARNESS RUNS is green, and the
// footer says what that leaves out, recomputed from `.github/workflows/` on
// every run. `heavy` steps (full monorepo build) are skipped only under --quick.
const STEPS = [
  // Owner-ratified #2604: clock stalls report here; register integrity stays fatal.
  // Strict clock monitoring runs in raised-hands.yml on mainline/schedule; source/tool checks follow.
  { name: "Raised hands (nothing stuck past its limit without a hand raised)", cmd: ["node", "scripts/raised-hands.mjs", "--check", "--warn"], surface: /WARN \(fatal on the hourly raised-hands schedule\)/ },
  // Shell was the only language here with no static analysis: CodeQL takes JS/TS,
  // tsc takes types, gitleaks takes secrets, the proofs take behaviour. See
  // scripts/check-shell.mjs for why the floor is `warning` and why the Mac lane's
  // validate-sim-macos.sh is DEFERRED rather than excluded.
  { name: "Shell lint (the one language with no static analysis)", cmd: ["node", "scripts/check-shell.mjs"] },
  // Same shape as the stamp above, one document over. docs/CLAIM_INVENTORY.md is
  // DERIVED from docs/agent/CLAIM_INVENTORY.json and says so in its own preamble —
  // and until this line existed, nothing re-derived it: the generator was invoked by
  // no lane and no workflow, so the JSON could change and the published Markdown
  // would keep vouching for the old text. GATED on byte equality only; it says
  // nothing about whether a claim is true (that is check-launch-claims.mjs).
  { name: "Claim-inventory drift (the derived Markdown matches its JSON source)", cmd: ["node", "scripts/gen-claim-inventory-md.mjs", "--check"] },
  { name: "Claim-inventory self-test (the drift check can actually fail)", cmd: ["node", "scripts/gen-claim-inventory-md.mjs", "--self-test"] },
  // The inventory's quotations were never checked against their surfaces: 57 of the
  // 58 README rows quoted a README rebuilt five days earlier and none was resolved.
  { name: "Claim-inventory anchors (a quoted claim is still a quotation; absent is ratcheted)", cmd: ["node", "scripts/check-claim-inventory-anchors.mjs"] },
  { name: "Claim-inventory anchors self-test (the check can actually fail)", cmd: ["node", "scripts/check-claim-inventory-anchors.mjs", "--self-test"] },
  // Doc-orphans asks whether a reader can REACH a document. This asks whether
  // the document points anywhere real. A
  // citation that resolves to nothing reads as evidence and is not.
  { name: "Cited paths (a doc may not cite a file that does not exist)", cmd: ["node", "scripts/check-cited-paths.mjs"] },
  { name: "Cited-path self-test (the gate can actually fail)", cmd: ["node", "scripts/check-cited-paths.mjs", "--self-test"] },
  // check-cited-paths only sees BACKTICKED paths; a re-measured stamp (dated 2026-10-08 on) that
  // cites one in plain text passes it unchecked. Follow-up (d) of the PR #1456 review.
  { name: "Stamp citations (a re-measured stamp must backtick the repo paths it cites)", cmd: ["node", "scripts/check-stamp-citations.mjs"] },
  { name: "Stamp-citation self-test (the gate can actually fail)", cmd: ["node", "scripts/check-stamp-citations.mjs", "--self-test"] },
  { name: "Cited commands (a command a document promises must still exist)", cmd: ["node", "scripts/check-cited-commands.mjs"] },
  { name: "Cited-command self-test (the gate can actually fail)", cmd: ["node", "scripts/check-cited-commands.mjs", "--self-test"] },
  // The `path (N)` line counts in the build plan's tier lists: measured once,
  // quoted forever — 20 of 29 were wrong on 2026-09-05, three by 100+ lines.
  { name: "Doc line-count self-test (a planted drift must fail; the real tree must be clean)", cmd: ["node", "scripts/check-doc-line-counts.mjs", "--self-test"] },
  { name: "Doc line counts (every `path (N)` figure is within max(25 lines, 5%) of the file it names)", cmd: ["node", "scripts/check-doc-line-counts.mjs"] },
  // NOT a regenerate-and-diff gate, unlike build-artifact syncs, and the difference is
  // load-bearing: docs/STATUS.md embeds the HEAD sha by design (its own staleness
  // tell), so the commit that adds it changes HEAD and it can never equal its own
  // regeneration. Its generator is also slow and hits the network. So gate the part
  // that actually rots — the inventory counts, which are cheap and offline. They had
  // drifted to 95 proof gates against a real 122, 8 E2E specs against 10, and 12 CI
  // workflows against 16.
  { name: "STATUS.md figures still describe the repo", cmd: ["node", "scripts/check-status-figures.mjs"] },
  { name: "STATUS.md figure gate self-test (the gate can actually fail)", cmd: ["node", "scripts/check-status-figures.mjs", "--self-test"] },
  { name: "Gate census (every gate runs somewhere; self-test proves it can fail)", cmd: ["node", "scripts/check-gate-census.mjs"] },
  { name: "Gate census self-test", cmd: ["node", "scripts/check-gate-census.mjs", "--self-test"] },
  // Before build work: reap ORPHANED api-servers under THIS tree (DR-060, lesson L1 in
  // docs/agent/LESSONS.md). A killed run leaves a server holding a fixed test port, and
  // the next preflight fails at the OIDC middleware test with EADDRINUSE 127.0.0.1:5399.
  // FREE_TEST_PORT_ORPHANS_ONLY limits the kill to servers whose parent is gone (ppid 1),
  // so a live test:api, verify:breadth or tick evidence run in this checkout is reported
  // and left alone. CEILING: it matches only an argv carrying the absolute path
  // <tree>/artifacts/api-server/dist/index.mjs, so another worktree's orphan — L1's own
  // case, orphans in a scratch worktree — is never touched, and neither is a relative
  // `node ./dist/index.mjs`. The cross-tree case is covered by the orchestrator skill's
  // rule (a read-only brief boots no server) and, at the root, by oidc.test.mjs moving off
  // its fixed ports (docs/BUILD_BACKLOG.md, DR-060 section). Never fails.
  { name: "Reap orphaned api-servers under this tree (ppid 1 only; live runs are left)", cmd: ["bash", "scripts/mac/free-test-port.sh"], env: { GITHUB_WORKSPACE: repo, FREE_TEST_PORT_ORPHANS_ONLY: "1" } },
  { name: "Reviewed-tooling self-test (DR-076: the no-weakening check can actually fail)", cmd: ["node", "scripts/check-reviewed-tooling.mjs", "--self-test"] },
  // Before build work: this is the first thing CI installs and the cheapest way to be told
  // this push cannot even install. It was missing, and that omission let preflight
  // print "Safe to push" over a lockfile that did not match its manifests — CI then
  // failed on `Install dependencies` before running a single gate.
  //
  // The specific way it broke is worth naming: this harness adds darwin platform
  // binaries to build locally (the repo pins linux-x64) and restores the manifests
  // afterwards. That dance leaked the four darwin entries into pnpm-lock.yaml while
  // package.json had been restored without them. Every other gate passed, because
  // every other gate reads source rather than the lockfile.
  //
  // `--lockfile-only`, NOT `--offline`. The first version used `--offline` to keep
  // the check fast, and that conflated two different failures: a genuine
  // lockfile/manifest mismatch, and a package simply not being in the local store.
  // Rebasing a dependency PR failed it with ERR_PNPM_NO_OFFLINE_TARBALL over a
  // lockfile that was perfectly consistent — a gate that cries wolf precisely on
  // the branches that change dependencies, which is the only time it matters.
  // `--lockfile-only` resolves without fetching tarballs: exit 0 when consistent
  // even with an unwarmed store, exit 1 on a real mismatch. Both verified.
  { name: "Lockfile matches manifests (what CI installs with)", cmd: ["pnpm", "install", "--frozen-lockfile", "--lockfile-only"] },
  // Discovery needs the normal frozen dependency setup (TypeScript).
  // Validate it after the lockfile, before slow process fixtures or builds.
  { name: "Test execution (a test no runner reaches is not coverage; self-tested)", cmd: ["node", "scripts/check-test-execution.mjs"] },
  // After lockfile/discovery validation, and for the same reason: the Docker-compose
  // smoke is one of the CI jobs this file does NOT mirror (the count is derived and
  // printed with the verdict — it is not three, and this line used to say it was), so
  // anything only a `docker build` can see is invisible here by construction. A root lifecycle hook
  // whose entrypoint the Dockerfile does not COPY is exactly that — every source-reading
  // gate stays green and the image build dies on `pnpm install`. Reads two text files.
  { name: "Docker carries every install-hook entrypoint", cmd: ["node", "scripts/check-docker-lifecycle-copy.mjs"] },
  { name: "Branch-prune exact-tip regression (real CLI and name-only deletion mutants)", cmd: ["node", "scripts/check-pruner-exact-ref.mjs"] },
  { name: "Capability index self-test (known queries hit known paths, nonsense exits 2, output is byte-identical, a dropped source must fail)", cmd: ["node", "scripts/capability-index.mjs", "--self-test"] },
  { name: "Loop-state seam self-test (squash-of-a-merge-tree, whitespace twin and same-name-ahead fixtures can fail)", cmd: ["node", "scripts/loop-state.mjs", "--self-test"] },
  { name: "Lane original push (raw terminal and strict refusal unit)", cmd: ["node", "scripts/check-lane-push.mjs"] },
  { name: "Lane heartbeat mismatch (real uncertainty route, no refusal authority)", cmd: ["node", "scripts/check-lane-mismatch.mjs"] },
  { name: "Lane readback (bounded cadence and exact durable observations)", cmd: ["node", "scripts/check-lane-readback.mjs"] },
  { name: "Invariant review self-test (a default-less switch / stray clock read must fail)", cmd: ["node", "scripts/review-invariants.mjs", "--self-test"] },
  { name: "Invariant review (fail-closed / determinism / Assist / truth)", cmd: ["node", "scripts/review-invariants.mjs"] },
  { name: "Clock-spelling matcher mutation guard (every listed mutant of the shared matcher must fail its self-test)", cmd: ["node", "scripts/clock-spellings-mutants.mjs"] },
  { name: "Bash deny-list hook self-test (a wrapped `sh -c` payload and unreadable input must DENY)", cmd: ["node", "scripts/check-hook-denylist.mjs"] },
  { name: "Bash deny-list gate self-test (a hung hook self-test must fail closed within the timeout and reap its descendant)", cmd: ["node", "scripts/check-hook-denylist.mjs", "--self-test"] },
  { name: "Docs-sanity self-test (a planted over-claim fails; empty scan roots fail via the floor)", cmd: ["node", "scripts/docs-sanity.mjs", "--self-test"] },
  { name: "Docs sanity (required docs + unsafe-claim scan)", cmd: ["node", "scripts/docs-sanity.mjs"] },
  { name: "Doc orphans (a new doc must be reachable from an index)", cmd: ["node", "scripts/check-doc-orphans.mjs"] },
  { name: "Doc-orphan self-test (a prose mention is not a route)", cmd: ["node", "scripts/check-doc-orphans.mjs", "--self-test"] },
  // DR-060 rule 2: every incident a cycle hits is a row in docs/agent/LESSONS.md with a
  // landing. Fatal on shape; a row pending past 14 days is REPORTED, never fatal.
  { name: "Lessons ledger self-test (each malformed row shape must fail)", cmd: ["node", "scripts/check-lessons.mjs", "--self-test"] },
  { name: "Lessons ledger (every incident has evidence and a landing)", cmd: ["node", "scripts/check-lessons.mjs"] },
  // DR-060 rule 2 / lesson L2: the land-branch saved workflow may push only when the
  // script-side gate says so; this proves the gate refuses a missing, non-zero or
  // stale (previous-run, wrong-sha) sentinel.
  { name: "Land-branch push gate self-test (a missing, non-zero or stale sentinel must refuse the push)", cmd: ["node", "scripts/lib/land-branch-gate.mjs", "--self-test"] },
  { name: "Staged Mac worker self-test (triage, review, limits and transport)", cmd: ["node", "scripts/mac/build-tick-stages.mjs", "--self-test"] },
  { name: "Local worker job-state proofs", cmd: ["node", "scripts/mac/local-brain/test/job-state.test.mjs"] },
  { name: "Local worker task-selector proofs", cmd: ["node", "scripts/mac/local-brain/test/task-selector.test.mjs"] },
  { name: "Local worker task-selector C0 regressions", cmd: ["node", "scripts/mac/local-brain/test/task-selector-control-scope.test.mjs"] },
  { name: "Entry identity: a query or fragment import is never the entry (#2185)", cmd: ["node", "scripts/mac/local-brain/test/entry-guard-url.test.mjs"] },
  { name: "Preflight verdict: indented unread diagnostic stays unverified (#2583)", cmd: ["node", "scripts/mac/local-brain/test/preflight-verdict-indent.test.mjs"] },
  { name: "WebAuthn: the retired admin step-up knob is not read and not shipped (plan row 27, #66)", cmd: ["node", "scripts/mac/local-brain/test/webauthn-admin-step-up-retired.test.mjs"] },
  { name: "Container engine: an unknown explicitly requested engine is refused unexecuted (#36)", cmd: ["node", "scripts/mac/local-brain/test/container-engine-unknown-request.test.mjs"] },
  { name: "Mac PR check is not-applicable when no macOS-sensitive path changed, and fails closed otherwise (#2635)", cmd: ["node", "scripts/mac/local-brain/test/mac-scope.test.mjs"] },
  { name: "Local worker task-selector C0 proof envelope", cmd: ["node", "scripts/check-local-worker-task-selector-proof.mjs"] },
  { name: "Local worker proof-policy proofs", cmd: ["node", "scripts/mac/local-brain/test/proof-policy.test.mjs"] },
  { name: "Local worker route-runner proofs (queue -> local LLM -> local sessions -> cloud, fail-closed)", cmd: ["node", "scripts/mac/local-brain/test/route-runner.test.mjs"] },
  { name: "Local worker route-runner failover (DR-072): an outage re-issues the same unit on the other provider; a failed check still stops", cmd: ["node", "scripts/mac/local-brain/test/route-runner-failover.test.mjs"] },
  { name: "Brain failover diagnosis and coordinator watchdog (DR-072): closed cause set, independence, status-script tick is not a live coordinator", cmd: ["node", "scripts/mac/local-brain/test/brain-failover.test.mjs"] },
  { name: "Failure custody (#273/#297): one takeover of the same work or a hold; unknown effects, live owners, refusals and changed heads always hold", cmd: ["node", "scripts/lib/failure-custody.test.mjs"] },
  { name: "Local worker decision workload fit: the Bonsai decision runs only when the task fits (tokens, tier, quota, host); Cloud still codes pass 1", cmd: ["node", "scripts/mac/local-brain/test/workload-fit.test.mjs"] },
  { name: "Local worker log-scan early refusal (no executor call before the hand)", cmd: ["node", "scripts/mac/local-brain/test/log-scan.test.mjs"] },
  { name: "Untracked-ignore input: a non-string is never ignored scratch and no coercion hook runs", cmd: ["node", "scripts/mac/local-brain/test/untracked-ignore-input.test.mjs"] },
  // DR-060 rule 3, first slice: docs/agent/mcp-roster.json names which lane or
  // first-party skill may call which MCP server, with signalgrid-mcp's tool count
  // DERIVED from artifacts/mcp-server/src/index.ts, never hand-typed.
  { name: "MCP roster self-test (a drifted tool count, a ghost grant and an ungranted mcp__ call must fail)", cmd: ["node", "scripts/check-mcp-roster.mjs", "--self-test"] },
  { name: "MCP roster (per-lane and per-skill grants; signalgrid-mcp tool count derived from the server source)", cmd: ["node", "scripts/check-mcp-roster.mjs"] },
  // `pnpm run scan:estate` itself stays out of preflight and CI (CI has one checkout); only
  // its locator and tally are proved here, with disk and git injected, so the proof is the
  // same on a Mac with siblings and on a runner with none.
  { name: "Estate scan self-test (an unreachable or misidentified sibling must read NOT SCANNED; only an archived repo's breaks are report-only)", cmd: ["node", "scripts/scan-estate-citations.mjs", "--self-test"] },
  // Row 17's live-check ledger: every live check, its dimensions and the code it verified;
  // the coverage counts are derived here, and check-derived-doc-figures holds the plan to them.
  { name: "Wire-truth ledger self-test (an unknown dimension, an undeclared bound symbol and an uncited live record must fail)", cmd: ["node", "scripts/check-wire-truth-ledger.mjs", "--self-test"] },
  { name: "Wire-truth ledger (live checks bound to real dimensions, tracked evidence and declared symbols; coverage counts derived)", cmd: ["node", "scripts/check-wire-truth-ledger.mjs"] },
  { name: "Index\u2194banner parity self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-index-banner-parity.mjs", "--self-test"] },
  { name: "Index\u2194banner parity (a bannered doc is not described alive in INDEX.md)", cmd: ["node", "scripts/check-index-banner-parity.mjs"] },
  // One level wider than the line above: the index is not the only page that routes a
  // reader to a dead document. A pitch pack listed three "do not send from this file"
  // documents in the present tense while the index announced all three honestly.
  { name: "Cross-doc banner parity self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-cross-doc-banner-parity.mjs", "--self-test"] },
  { name: "Cross-doc banner parity (no live doc cites a bannered doc as live)", cmd: ["node", "scripts/check-cross-doc-banner-parity.mjs"] },
  { name: "Published-page scope banner self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-published-page-scope-banner.mjs", "--self-test"] },
  { name: "Published-page scope banner (every page pages.yml publishes states its deferred scope)", cmd: ["node", "scripts/check-published-page-scope-banner.mjs"] },
  // REPORT, not a gate — it prints and exits 0 on what it finds, and exits 1 only when
  // its own derivation breaks. docs/PURPOSE.md §2 owns the product sentence (DR-020);
  // this counts how many other sentences in the corpus also define the product.
  { name: "Product-sentence drift self-test (the detector must find the planted sentences)", cmd: ["node", "scripts/check-product-sentence-drift.mjs", "--self-test"] },
  { name: "Product-sentence drift REPORT (never fatal on findings; fatal on a broken derivation)", cmd: ["node", "scripts/check-product-sentence-drift.mjs"] },
  // Readiness figure (DR-036): three derived dimensions, headline = lowest; the number that gates
  // outreach. REPORT — a low number is information; only a broken derivation is fatal.
  { name: "Readiness figure self-test (the derivation must be able to fail)", cmd: ["node", "scripts/check-readiness-figure.mjs", "--self-test"] },
  { name: "Readiness figure REPORT (never fatal on the number; fatal on a broken derivation)", cmd: ["node", "scripts/check-readiness-figure.mjs"] },
  // Re-registered 2026-08-31: the gate census found this invoked by NO lane
  // and NO workflow — it had silently drifted out after #213 hardened it.
  { name: "Postman collection tracks the /v1 spec (57 paths at registration)", cmd: ["node", "scripts/build-postman.mjs", "--check"] },
  // The #336 self-check tooling, wired in 2026-08-31 after ECC's first pass
  // found (and this lane fixed) four fail-closed inversions in it. Latent
  // standalone scripts are how check:postman rotted; these run here now.
  { name: "Failure-diagnosis registry audit (evidence paths still exist)", cmd: ["node", "scripts/classify-failure.mjs", "--audit"] },
  { name: "Failure classifier self-test (exit contract + evidence parser)", cmd: ["node", "scripts/classify-failure.mjs", "--self-test"] },
  { name: "Gap scan (blocking findings fail; degraded scan is blocking)", cmd: ["node", "scripts/scan-gaps.mjs"] },
  { name: "Gap scan self-test", cmd: ["node", "scripts/scan-gaps.mjs", "--self-test"] },
  // PURPOSE.md makes the Decision Envelope the atomic product object; that only
  // holds if there is exactly one first-party name for it.
  { name: "Decision vocabulary (one name for the decision transaction)", cmd: ["node", "scripts/check-decision-vocabulary.mjs"] },
  // PURPOSE.md is canonical (DR-019); current-truth surfaces reference it rather
  // than paraphrase it. Historical records keep their terminology.
  { name: "Product framing (current-truth surfaces reference PURPOSE.md)", cmd: ["node", "scripts/check-product-framing.mjs"] },
  { name: "Product-framing self-test (a permitted phrase may not match a retired pattern; a single positive is not a pass)", cmd: ["node", "scripts/check-product-framing.mjs", "--self-test"] },
  // Sibling of the docs↔proof figure guard, for the format that guard cannot read.
  // `docs/architecture.html` said "12 dimensions" against a 17-member union for as
  // long as nobody could date, because no gate in this repository read a docs HTML
  // figure at all.
  { name: "Docs-HTML figure guard self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-doc-html-figures.mjs", "--self-test"] },
  { name: "Docs-HTML figures (a rendered page may not contradict a derived figure)", cmd: ["node", "scripts/check-doc-html-figures.mjs"] },
  // Third sibling of the same family, for markdown figures the docs↔proof guard cannot
  // reach because no proof publishes them: the Bruno request count, the Postman
  // request/folder counts, the proof-script count. All three were repaired by hand on
  // 2026-09-02 — a repair fixes the number and leaves the drift mechanism intact.
  { name: "Derived-doc-figure self-test (a planted drift in each live document must fail)", cmd: ["node", "scripts/check-derived-doc-figures.mjs", "--self-test"] },
  // The four capacity figures RELIABILITY_SLO.md owns, wherever a document restates
  // them. `check-derived-doc-figures` sweeps tree-derived values and never read a bare
  // `240` or `585`; COMPANY_BUILD_PLAN.md carried the superseded 5,128 for twelve days.
  { name: "Performance-figure self-test (a drifted or undated restatement must fail)", cmd: ["node", "scripts/check-performance-figures.mjs", "--self-test"] },
  { name: "Performance figures (every restatement matches RELIABILITY_SLO.md and carries its date)", cmd: ["node", "scripts/check-performance-figures.mjs"] },
  // A sim result is an attestation; `provenance.commit` is the only thing tying it to
  // code. One stamped a sha `git cat-file -e` could not resolve on Alpha.
  { name: "Sim-result provenance self-test (an unresolvable sha is reported; a non-ancestor and later evidence must fail)", cmd: ["node", "scripts/check-sim-result-provenance.mjs", "--self-test"] },
  { name: "Sim-result provenance (every result names a checkable commit and cites evidence no newer than itself)", cmd: ["node", "scripts/check-sim-result-provenance.mjs"] },
  // A generated input validator nobody parses reads exactly like coverage. One of the
  // thirteen in lib/api-zod is invoked; the rest are declared client/type-only.
  { name: "api-zod wiring self-test (an orphan schema and a stale declaration must fail)", cmd: ["node", "scripts/check-api-zod-wiring.mjs", "--self-test"] },
  { name: "api-zod wiring (every generated input schema is invoked or declared client/type-only)", cmd: ["node", "scripts/check-api-zod-wiring.mjs"] },
  // The /api document against the fixtures it serves — `lastSync: null` against a
  // `string`, `avgLatencyMs: 11.4` against an `integer`, both `limit` defaults crossed.
  { name: "/api fixture-contract self-test (each of the four rules must be able to fail)", cmd: ["node", "scripts/check-api-fixture-contract.mjs", "--self-test"] },
  { name: "/api fixture contract (the document describes what the fixtures answer)", cmd: ["node", "scripts/check-api-fixture-contract.mjs"] },
  // The /v1 document against the refusals the served source returns: 401 was on no
  // protected operation and 429 was nowhere, while every /v1 route can answer both.
  { name: "/v1 refusal-coverage self-test (a missing 401/429/400/404 must fail; the floors must fire)", cmd: ["node", "scripts/check-v1-refusal-coverage.mjs", "--self-test"] },
  { name: "/v1 refusal coverage (every refusal the server returns is documented)", cmd: ["node", "scripts/check-v1-refusal-coverage.mjs"] },
  // docker-compose.prod.yml explained at length why `api` needs a healthcheck and
  // added one — there. The review topology had none on any service.
  { name: "Compose healthcheck self-test (a planted port without a healthcheck must fail)", cmd: ["node", "scripts/check-compose-healthchecks.mjs", "--self-test"] },
  { name: "Compose healthchecks (every published port has a service that says whether it answers)", cmd: ["node", "scripts/check-compose-healthchecks.mjs"] },
  { name: "Derived doc figures (a stated count equals the artifact it describes)", cmd: ["node", "scripts/check-derived-doc-figures.mjs"] },
  // DR-043 rule 4 (Puck 5): the hardware tally in docs/agent/DISCOVERY_LOG.md's
  // Running tally (Rh/Ch/Ph) is derived from row marks, never typed by hand.
  { name: "Discovery-log self-test (a planted hardware-tally drift must fail; a hardware-tagged row must move the count)", cmd: ["node", "scripts/check-discovery-log.mjs", "--self-test"] },
  { name: "Discovery-log hardware tally (the typed Rh/Ch/Ph sentence matches the Running tally's marks)", cmd: ["node", "scripts/check-discovery-log.mjs"] },
  // Two documents stated the four tier branches as live after all four were pruned.
  // Offline by design: it compares prose to the tracked prune record, not to origin.
  { name: "Documented-branch self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-documented-branches.mjs", "--self-test"] },
  { name: "Documented branches (a doc may not state a pruned branch as existing)", cmd: ["node", "scripts/check-documented-branches.mjs"] },
  // A document that instructs `SIGNALGRID_X=…` names a control; if nothing reads X the
  // control does not exist. SIGNALGRID_SANITIZE_OUTPUT was "required" in two documents
  // and read by nothing, anywhere, for as long as the documents existed.
  { name: "Env-doc readers (an instructed SIGNALGRID_* variable must be read by something)", cmd: ["node", "scripts/check-env-doc-readers.mjs"] },
  { name: "Env-doc-reader self-test (the gate can actually fail)", cmd: ["node", "scripts/check-env-doc-readers.mjs", "--self-test"] },
  // A browser follows `](FOO.md)` from the document's own directory and nowhere
  // else. 41 documents moved to docs/research/ on 2026-08-10 and their sibling
  // links pointed at nothing for four weeks — 35 dead links across the tree.
  { name: "Markdown links (a relative link resolves from its own document to a tracked file)", cmd: ["node", "scripts/check-markdown-links.mjs"] },
  { name: "Markdown-link self-test (the gate can actually fail)", cmd: ["node", "scripts/check-markdown-links.mjs", "--self-test"] },
  // The Graph permission page told an administrator to grant two scopes while the
  // connector read three (the third landed hours earlier and updated seven records,
  // not this page). Tables ⇔ connector reads, both directions.
  { name: "Graph permission boundary (the page names exactly what the connector reads)", cmd: ["node", "scripts/check-graph-permission-boundary.mjs"] },
  { name: "Graph-permission-boundary self-test (the gate can actually fail)", cmd: ["node", "scripts/check-graph-permission-boundary.mjs", "--self-test"] },
  // A `Subject:` line is a template; a template is claim-scanned (docs/outreach) or
  // bannered do-not-send. One pitch pack was neither, with a retired label in its subject.
  { name: "Send-copy banner (a send template is claim-scanned or bannered do-not-send)", cmd: ["node", "scripts/check-send-copy-banner.mjs"] },
  { name: "Send-copy-banner self-test (the gate can actually fail)", cmd: ["node", "scripts/check-send-copy-banner.mjs", "--self-test"] },
  // The positioning SVG drew Allow · Step-Up · Deny · Remediate · Record — restrict
  // missing, a never-claim drawn in its place — and no gate opened an .svg.
  { name: "SVG outcome ladder (a rendered decision ladder is allow · step_up · restrict · deny)", cmd: ["node", "scripts/check-svg-outcome-ladder.mjs"] },
  { name: "SVG-outcome-ladder self-test (the gate can actually fail)", cmd: ["node", "scripts/check-svg-outcome-ladder.mjs", "--self-test"] },
  // .swiftlint.yml's `force_unwrap` regex matched force CASTS and never a force
  // unwrap; a first-party skill told every agent it "warns" on `.year!`.
  { name: "SwiftLint custom rules (each regex fires on a planted positive, not on a planted negative)", cmd: ["node", "scripts/check-swiftlint-rules.mjs"] },
  { name: "SwiftLint-rules self-test (the gate can actually fail)", cmd: ["node", "scripts/check-swiftlint-rules.mjs", "--self-test"] },
  // Two role-catalog headings read "(engaged)" over tables saying nobody is.
  { name: "Role headings carry no status word (status lives in the entry's table)", cmd: ["node", "scripts/check-role-heading-status.mjs"] },
  { name: "Role-heading-status self-test (the gate can actually fail)", cmd: ["node", "scripts/check-role-heading-status.mjs", "--self-test"] },
  // The Postman spec check was one-directional and path-only; a request the API
  // does not serve produced no signal.
  { name: "Postman coverage self-test (a planted orphan request must be reported)", cmd: ["node", "scripts/build-postman.mjs", "--self-test"] },
  // The MCP-ecosystem source-independence map: every externally-sourced connector
  // family must have a row in docs/research/MCP_ECOSYSTEM_SIGNAL_SOURCES.md (an MCP
  // server or an explicit gap marker), and the map may not name a family the tree
  // does not have. Derived from the family directories, self-tested both directions.
  { name: "MCP-ecosystem-map self-test (the gate can fail both directions)", cmd: ["node", "scripts/check-mcp-ecosystem-map.mjs", "--self-test"] },
  { name: "MCP-ecosystem map (every externally-sourced family has an ecosystem row or a stated gap)", cmd: ["node", "scripts/check-mcp-ecosystem-map.mjs"] },
  { name: "Absence-check self-test (a word in a disclaimer is not the thing existing)", cmd: ["node", "scripts/agent/absence-check.mjs", "--self-test"] },
  { name: "Untracked-ignore self-test (verify-all: an untracked lockfile is source, scratch stays ignored)", cmd: ["node", "scripts/check-untracked-ignore.mjs", "--self-test"] },
  // Brain cycle (DR-032). The live origin-diff is the cycle's STEP 0, not a per-push gate
  // (a feature branch legitimately differs from origin); preflight runs only the self-tests,
  // which prove each piece can fail in both directions.
  { name: "Brain-freshness self-test (empty derivation + drift must fail; identical is clean)", cmd: ["node", "scripts/check-brain-freshness.mjs", "--self-test"] },
  { name: "Brain-cycle decision self-test (ran:false=HARD NO, veto/owner-gated open nothing, consensus floor)", cmd: ["node", "scripts/brain-cycle-decide.mjs", "--self-test"] },
  { name: "Brain-cycle spine self-test (readBoard+decide integrate; malformed lens = ran:false)", cmd: ["node", "scripts/brain-cycle.mjs", "--self-test"] },
  { name: "Package reachability self-test (a comment naming a package is not an import)", cmd: ["node", "scripts/check-package-reachability.mjs", "--self-test"] },
  { name: "Package reachability (a library nobody ships is a library nobody runs)", cmd: ["node", "scripts/check-package-reachability.mjs"] },
  { name: "Core normalization-version (the provenance stamp must track the code it names)", cmd: ["node", "scripts/generate-core-normalization-version.mjs", "--check"] },
  { name: "Cited symbols (a symbol named beside a code citation must still be in that file; missing is ratcheted)", cmd: ["node", "scripts/check-cited-symbols.mjs"] },
  { name: "Cited symbols self-test (the check can actually fail)", cmd: ["node", "scripts/check-cited-symbols.mjs", "--self-test"] },
  { name: "Inspiration catalog structure (a stated total, a row-wise URL claim, a constant column and a duplicate product, re-derived from the rows)", cmd: ["node", "scripts/check-inspiration-catalog-structure.mjs"] },
  { name: "Inspiration catalog structure self-test (the check can actually fail)", cmd: ["node", "scripts/check-inspiration-catalog-structure.mjs", "--self-test"] },
  { name: "Entry guards (a module's gate body runs only when it IS the entry, never on a filename match)", cmd: ["node", "scripts/check-entry-guards.mjs"] },
  { name: "Entry-guard self-test (the suffix form is flagged, the exact form is not)", cmd: ["node", "scripts/check-entry-guards.mjs", "--self-test"] },
  { name: "Container shipped-import model (every script a container ships alone has its relative imports shipped beside it)", cmd: ["node", "scripts/check-shipped-imports.mjs"] },
  { name: "Shipped-import model self-test (an import the container does not ship is flagged)", cmd: ["node", "scripts/check-shipped-imports.mjs", "--self-test"] },
  { name: "Plugin manifest (the signalgrid plugin's agent list equals the tracked agent files; skills and commands present; claude plugin validate passes when the CLI is on PATH)", cmd: ["node", "scripts/check-plugin-manifest.mjs"] },
  { name: "Plugin-manifest self-test (a manifest missing or inventing an agent is flagged)", cmd: ["node", "scripts/check-plugin-manifest.mjs", "--self-test"] },
  { name: "Rendered assets (a committed PNG must be a render of the committed HTML; unpinned PNGs reported)", cmd: ["node", "scripts/check-rendered-assets.mjs"] },
  { name: "Rendered assets self-test (the check can actually fail)", cmd: ["node", "scripts/check-rendered-assets.mjs", "--self-test"] },
  { name: "Skill instruction conflicts (no skill may prescribe a command the Bash deny-list hook refuses, unless VENDORED.md Overrides names the site)", cmd: ["node", "scripts/check-skill-instruction-conflicts.mjs"] },
  { name: "Skill instruction conflicts self-test (the check can actually fail)", cmd: ["node", "scripts/check-skill-instruction-conflicts.mjs", "--self-test"] },
  { name: "Gitignore producers (every path a vendored skill writes into the tree is ignored by the TRACKED ignore files)", cmd: ["node", "scripts/check-gitignore-producers.mjs"] },
  { name: "Gitignore producers self-test (the check can actually fail)", cmd: ["node", "scripts/check-gitignore-producers.mjs", "--self-test"] },
  { name: "Console error states (a settled query error may never render as a pending word)", cmd: ["node", "scripts/check-console-error-states.mjs"] },
  { name: "Console error states self-test (the check can actually fail)", cmd: ["node", "scripts/check-console-error-states.mjs", "--self-test"] },
  { name: "Console enum coverage (every IntegrationHealthStatus member is bucketed and badged)", cmd: ["node", "scripts/check-console-enum-coverage.mjs"] },
  { name: "Console enum coverage self-test (the check can actually fail)", cmd: ["node", "scripts/check-console-enum-coverage.mjs", "--self-test"] },
  { name: "Console routes reachable (every registered route is linked; every non-launch route is preview-wrapped)", cmd: ["node", "scripts/check-console-routes-reachable.mjs"] },
  { name: "Console routes reachable self-test (the check can actually fail)", cmd: ["node", "scripts/check-console-routes-reachable.mjs", "--self-test"] },
  { name: "Console launch families (LAUNCH_FAMILIES equals the launch connector families, both directions)", cmd: ["node", "scripts/check-console-launch-families.mjs"] },
  { name: "Console launch families self-test (the check can actually fail)", cmd: ["node", "scripts/check-console-launch-families.mjs", "--self-test"] },
  { name: "Cost figures (every currency amount resolves to docs/COST_MODEL.md's register; no owner-only billing figure is published as our own spend)", cmd: ["node", "scripts/check-cost-figures.mjs"] },
  { name: "Cost figures self-test (the check can actually fail)", cmd: ["node", "scripts/check-cost-figures.mjs", "--self-test"] },
  { name: "Decision-path purity (a verdict may not be fetched, spawned, or sampled from a model)", cmd: ["node", "scripts/check-decision-path-purity.mjs"] },
  { name: "Decision-path purity self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-decision-path-purity.mjs", "--self-test"] },
  { name: "Guard-registry drift (coverage lists derived, not trusted)", cmd: ["node", "scripts/check-guard-registries.mjs"] },
  { name: "CI\u2194preflight drift (every proof runs in both places)", cmd: ["node", "scripts/check-ci-preflight-sync.mjs"] },
  // Pure static analysis of the Dockerfiles against pnpm-workspace.yaml — no
  // daemon needed, which is the point: the web image was unbuildable for months
  // because no gate ever built it.
  { name: "Container native base (a Dockerfile that cannot build is not a deploy path)", cmd: ["node", "scripts/check-container-native-base.mjs"] },
  // Plan row 59 + backlog "grype || true": the corepack pnpm fetch is retried and
  // pinned, the CVE-closing corepack-cache strip stays, grype cannot swallow a crash.
  { name: "Image build hardening (retried corepack fetch, cache strip kept, grype can fail)", cmd: ["node", "scripts/check-image-build-hardening.mjs"] },
  { name: "Image build hardening self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-image-build-hardening.mjs", "--self-test"] },
  { name: "Publication boundary (nothing reaches a public repo unclassified)", cmd: ["node", "scripts/check-publication-boundary.mjs"] },
  { name: "API collection (a committed request must name a served route)", cmd: ["node", "scripts/check-api-collection.mjs"] },
  { name: "Deployment runbook (the documented path must be the real one)", cmd: ["node", "scripts/check-deployment-runbook.mjs"] },
  { name: "Assist wire self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-assist-wire-served.mjs", "--self-test"] },
  { name: "Assist wire served-ness (a bound wire is served or a declared gap)", cmd: ["node", "scripts/check-assist-wire-served.mjs"] },
  { name: "Decision palette self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-decision-palette.mjs", "--self-test"] },
  { name: "Verdict tone source (a verdict may not pick its own colour inline)", cmd: ["node", "scripts/check-verdict-tone-source.mjs"] },
  { name: "Verdict tone source self-test (the gate can actually fail)", cmd: ["node", "scripts/check-verdict-tone-source.mjs", "--self-test"] },
  { name: "PWA fixture labels (control-plane data on the PWA says it is a fixture)", cmd: ["node", "scripts/check-pwa-fixture-labels.mjs"] },
  { name: "PWA fixture labels self-test (the gate can actually fail)", cmd: ["node", "scripts/check-pwa-fixture-labels.mjs", "--self-test"] },
  { name: "Decision palette (one palette, every tree, AA everywhere)", cmd: ["node", "scripts/check-decision-palette.mjs"] },
  { name: "Web a11y basics self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-web-a11y-basics.mjs", "--self-test"] },
  { name: "Web a11y basics (live regions on polling views, labelled icon buttons, reduced motion)", cmd: ["node", "scripts/check-web-a11y-basics.mjs"] },
  { name: "Reason codes self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-reason-codes.mjs", "--self-test"] },
  { name: "Reason codes (the engine's vocabulary is the catalog's and the contract's)", cmd: ["node", "scripts/check-reason-codes.mjs"] },
  { name: "Retention claims self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-retention-claims.mjs", "--self-test"] },
  { name: "Retention claims (no surface sells a duration nothing implements)", cmd: ["node", "scripts/check-retention-claims.mjs"] },
  { name: "iOS dynamic type self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-ios-dynamic-type.mjs", "--self-test"] },
  { name: "iOS dynamic type (no raw system font outside DesignSystem.swift)", cmd: ["node", "scripts/check-ios-dynamic-type.mjs"] },
  { name: "iOS dead stored properties self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-ios-dead-stored-properties.mjs", "--self-test"] },
  { name: "iOS dead stored properties (a field nothing assigns makes every read of it dead)", cmd: ["node", "scripts/check-ios-dead-stored-properties.mjs"] },
  { name: "iOS policy defaults self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-ios-policy-defaults.mjs", "--self-test"] },
  { name: "iOS policy defaults (no managed-config default derived from the absence of policy)", cmd: ["node", "scripts/check-ios-policy-defaults.mjs"] },
  { name: "iOS pinning enforced self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-ios-pinning-enforced.mjs", "--self-test"] },
  { name: "iOS pinning enforced (a configured certificate pin needs a URLSession challenge delegate)", cmd: ["node", "scripts/check-ios-pinning-enforced.mjs"] },
  { name: "Override parity self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-override-parity.mjs", "--self-test"] },
  { name: "Override parity (a package.json version that the workspace override overrides is dead text)", cmd: ["node", "scripts/check-override-parity.mjs"] },
  { name: "Console unknown-render self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-console-unknown-render.mjs", "--self-test"] },
  { name: "Console unknown-render (no good-state render on unguarded query data)", cmd: ["node", "scripts/check-console-unknown-render.mjs"] },
  { name: "iOS restriction defaults self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-ios-restriction-defaults.mjs", "--self-test"] },
  { name: "iOS restriction defaults (a DLP restriction may not default to permitted on an unknown session)", cmd: ["node", "scripts/check-ios-restriction-defaults.mjs"] },
  { name: "Shell backend paths self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-shell-backend-paths.mjs", "--self-test"] },
  { name: "Shell backend paths (every path EnterpriseShell's control-plane client builds is a declared /v1 path — no silent device 404)", cmd: ["node", "scripts/check-shell-backend-paths.mjs"] },
  { name: "Screen inventory self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-screen-inventory.mjs", "--self-test"] },
  { name: "Screen inventory (every page file listed; every stated launch status is launch-profile.mjs's)", cmd: ["node", "scripts/check-screen-inventory.mjs"] },
  { name: "Sim-script self-check self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-sim-scripts-selfcheck.mjs", "--self-test"] },
  { name: "Sim-script self-check (a queued Mac operation must name a script that runs)", cmd: ["node", "scripts/check-sim-scripts-selfcheck.mjs"] },
  { name: "CI host observer lock self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-ci-host-observer-lock.mjs", "--self-test"] },
  { name: "CI host observer lock (the brain is observed without the host reservation or fd 9; only a fresh acquisition authorizes work)", cmd: ["node", "scripts/check-ci-host-observer-lock.mjs"] },
  { name: "Sim-request runner self-test (a result awaiting landing on a tick branch is never re-run; refused/unreadable stays pending)", cmd: ["node", "scripts/mac/run-requests.mjs", "--self-test"] },
  { name: "Forge state migration self-test (dry run changes nothing; backup, restore, secret skip, symlink refusal, unmapped issue numbers and evidence stores all hold; planted mutants must fail)", cmd: ["node", "scripts/mac/migrate-forge-state.mjs", "--self-test"] },
  { name: "Forge transport self-test (GitLab MR create/list/read/comment over a fake transport; 401/404/500, truncated JSON, uncertain pagination, wrong project and sha mismatch all refuse)", cmd: ["node", "scripts/lib/forge.mjs", "--self-test"] },
  { name: "Forge transport tests (only the canonical GitLab project is detected; an unproven last page is an error, never no open work)", cmd: ["node", "scripts/mac/local-brain/test/forge.test.mjs"] },
  { name: "Build tick on GitLab (forge from origin, no gh needed, forge.mjs run from the pinned mainline sha and never the build clone)", cmd: ["node", "scripts/mac/local-brain/test/build-tick-forge.test.mjs"] },
  { name: "Brain proposal-PR route self-test (review build only; governance, decision-path and non-applying patches refused; publish idempotent)", cmd: ["node", "scripts/mac/brain-proposal-pr.mjs", "--self-test"] },
  { name: "Local-brain guard repairs self-test (stripped synthetic brain: --check fails, --apply restores and re-pins, drift refused; needs python3, FAILS without it)", cmd: ["python3", "scripts/mac/local-brain/repairs/guards.py", "--self-test"] },
  { name: "Lane status line self-test (open hands and unread mail counted from a fixture tree; an unreadable part is left out, never zeroed)", cmd: ["bash", "scripts/mac/statusline.sh", "--self-test"] },
  { name: "Swift serious violations self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-swift-serious.mjs", "--self-test"] },
  { name: "Swift serious violations (the error-severity swiftlint rules, without a Swift toolchain)", cmd: ["node", "scripts/check-swift-serious.mjs"] },
  { name: "iOS demo flags (every simulator flag the shell reads is documented, and vice versa)", cmd: ["node", "scripts/check-demo-flags-documented.mjs"] },
  { name: "Pagination-truncation guard (a capped read must not look complete)", cmd: ["node", "scripts/check-pagination-truncation.mjs"] },
  { name: "Absent-collection law (nothing observed ≠ nothing wrong)", cmd: ["pnpm", "run", "proof:absent-collection"] },
  // The doctrine-document proofs (zero-trust, security-operations-evidence,
  // kpi-kri-kci, municipal-resilience, itom-itsm-bridge, grid-lifecycle,
  // factory-flows, fabric-scenario) and the 47 deferred-family gates moved to
  // the BREADTH LANE on 2026-08-11 — `pnpm run verify:breadth`
  // (scripts/verify-breadth.mjs), a parallel required CI job on every PR. They
  // are kept and still gate every pull request; they no longer tax every local
  // per-push run. check-ci-preflight-sync.mjs holds the two lanes disjoint and
  // jointly complete. Run the breadth lane locally when touching a deferred
  // family or a doctrine document.
  // Completeness in both directions: every reason code a refusal can carry has an IT
  // layer and an owner, and nothing is classified that nothing emits. A new family or
  // a new rule fails this until a human classifies it — which is also one more
  // mechanical guard on the breadth freeze.
  { name: "Mutation sharding partitions the registry (the daily sweep loses no target)", cmd: ["node", "scripts/check-mutation-sharding.mjs"] },
  { name: "Scratch-git hygiene self-test (it can actually fail)", cmd: ["node", "scripts/check-scratch-git-hygiene.mjs", "--self-test"] },
  { name: "Scratch-repo self-tests spawn git through one hermetic helper", cmd: ["node", "scripts/check-scratch-git-hygiene.mjs"] },
  { name: "Backlog row citations name rows that exist", cmd: ["node", "scripts/check-row-citations.mjs"] },
  { name: "Row-citation gate self-test (it can actually fail)", cmd: ["node", "scripts/check-row-citations.mjs", "--self-test"] },
  { name: "IT-layer model (every refusal has an owner; nothing routes to a phantom)", cmd: ["node", "scripts/check-it-layer-model.mjs"] },
  { name: "IT-layer model self-test (the gate can actually fail)", cmd: ["node", "scripts/check-it-layer-model.mjs", "--self-test"] },
  { name: "Port parity (DecisionEngine + AppWorkflows vs their TS originals; SignalGridMobile's mock vs the core vocabulary)", cmd: ["node", "scripts/check-decision-port-parity.mjs"] },
  // Sibling of the gate above, one level down. That one keeps the Swift port faithful
  // to the TypeScript reference; this one keeps the two BUILD SYSTEMS that compile the
  // Swift port compiling the same files — the Xcode test target and the SwiftPM package
  // that gives it a macOS run. Both lists are hand-written, so both can drift, and the
  // drift is invisible: two green lanes covering different code.
  { name: "iOS port sources (Xcode and SwiftPM must compile the same port)", cmd: ["node", "scripts/check-ios-port-sources.mjs"] },
  // Three languages now implement the same fail-closed Assist rule (TypeScript,
  // Kotlin, Rust), each with its own tests — which is exactly how they diverge while
  // all three stay green. This checks every client is bound to ONE shared set of
  // cases. It found two real Kotlin defects the day it was written.
  { name: "Assist conformance (every client answers the shared cases the same way)", cmd: ["node", "scripts/check-assist-conformance.mjs"] },
  { name: "Read-error swallowing (a failed lookup must not report \"nothing found\")", cmd: ["node", "scripts/check-read-error-swallowing.mjs"] },
  { name: "Read-error swallowing self-test (detector + floors)", cmd: ["node", "scripts/check-read-error-swallowing.mjs", "--self-test"] },
  // Every other gate here checks what the text MEANS. This one checks that the text
  // is what it appears to be: no bidirectional control or invisible character may
  // make a tracked file render differently from how it executes (CVE-2021-42574).
  { name: "Text safety (no file may render differently from how it executes)", cmd: ["node", "scripts/check-text-safety.mjs"] },
  // Sibling of the gate above. That one catches text engineered to deceive; this
  // one catches text nobody meant to ship — and a conflict marker reached the
  // default branch in Dockerfile.web, where it broke the web image outright.
  { name: "Merge markers (no unresolved conflict may be committed)", cmd: ["node", "scripts/check-merge-markers.mjs"] },
  { name: "Proof: mcp-server (the published plugin path boots and serves its declared tools)", cmd: ["pnpm", "run", "proof:mcp-server"] },
  { name: "Preflight↔CI parity self-test (a comment mention is not a run)", cmd: ["node", "scripts/check-preflight-ci-parity.mjs", "--self-test"] },
  { name: "Preflight↔CI parity (a gate that runs only locally is not a gate)", cmd: ["node", "scripts/check-preflight-ci-parity.mjs"] },
  { name: "Assessor package (every link, command and path in it resolves)", cmd: ["node", "scripts/check-assessor-package.mjs"] },
  { name: "OpenAPI validity (the published contract parses as OpenAPI; self-tested)", cmd: ["node", "scripts/check-openapi-valid.mjs"] },
  { name: "Launch claims (buyer-facing copy asserts nothing deferred as current; self-tested)", cmd: ["node", "scripts/check-launch-claims.mjs"] },
  { name: "Repo links self-test (a blob/main link must be caught)", cmd: ["node", "scripts/check-repo-links.mjs", "--self-test"] },
  { name: "Repo links (every link into this repository names the default branch and a tracked path)", cmd: ["node", "scripts/check-repo-links.mjs"] },
  { name: "Site figures self-test (a stale count must be caught)", cmd: ["node", "scripts/check-site-figures.mjs", "--self-test"] },
  { name: "Site figures (a number on the site is bound to the artifact it counts)", cmd: ["node", "scripts/check-site-figures.mjs"] },
  { name: "Permission enforcement (no declared scope goes unrequired — DR-002; self-tested)", cmd: ["node", "scripts/check-permission-enforcement.mjs"] },
  { name: "Decision-record format (every call states how it gets undone; self-tested)", cmd: ["node", "scripts/check-decision-record-format.mjs"] },
  { name: "Accuracy doctrine (DR-015 — unsourced citations, bare external statistics; self-tested)", cmd: ["node", "scripts/check-accuracy-doctrine.mjs"] },
  { name: "Agent roster (DR-016 — tier, charter, disjoint write boundary, vendor drift; self-tested)", cmd: ["node", "scripts/check-agent-roster.mjs"] },
  { name: "Skill-plane conformance self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-skill-plane-conformance.mjs", "--self-test"] },
  { name: "Skill-plane conformance (every skill/agent carries the name+description the harness selects it by)", cmd: ["node", "scripts/check-skill-plane-conformance.mjs"] },
  { name: "Agent raise-your-hand self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-agent-raise-hand.mjs", "--self-test"] },
  { name: "Agent raise-your-hand (every subagent definition carries the surface-when-stuck contract)", cmd: ["node", "scripts/check-agent-raise-hand.mjs"] },
  { name: "GitLab review context self-test (forks and substituted checkout identities must refuse)", cmd: ["node", "scripts/check-gitlab-review-context.mjs", "--self-test"] },
  { name: "Gate self-tests run self-test (a gate's --self-test that no step runs is run by a gate)", cmd: ["node", "scripts/check-gate-self-tests-run.mjs", "--self-test"] },
  { name: "Gate self-tests run (a flag-less gate names a control; an unregistered --self-test is spawned)", cmd: ["node", "scripts/check-gate-self-tests-run.mjs"] },
  { name: "Positioning trace (every ratified claim resolves by id in the launch profile; self-tested)", cmd: ["node", "scripts/check-positioning-trace.mjs"] },
  { name: "Module init order (a const read before it is initialised; self-tested)", cmd: ["node", "scripts/check-module-init-order.mjs"] },
  { name: "Walker-floor self-test (a floorless roots-array walk must fail)", cmd: ["node", "scripts/check-walker-floors.mjs", "--self-test"] },
  { name: "Walker floors (every ROOTS/roots-array walk declares a non-vacuity floor)", cmd: ["node", "scripts/check-walker-floors.mjs"] },
  { name: "NaN fail-open (an unparseable expiry must read as EXPIRED; self-tested)", cmd: ["node", "scripts/check-nan-fail-open.mjs"] },
  { name: "Native-build attestation self-test (a VM-run step is recorded only when bound to this exact tree)", cmd: ["node", "scripts/lib/native-build-attestation.mjs", "--self-test"] },
  // Sibling of NaN fail-open: guards the BOUND, not the timestamp.
  { name: "Posed-bound self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-posed-bounds.mjs", "--self-test"] },
  { name: "Posed bounds (a caller-posed numeric bound is never read with ??)", cmd: ["node", "scripts/check-posed-bounds.mjs"] },
  // A workspace dependency cycle is an infinite symlink loop on disk; the Mac's
  // recursive readdir followed one until ENAMETOOLONG (#819). Refused at the manifest.
  { name: "Workspace-cycles self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-workspace-cycles.mjs", "--self-test"] },
  { name: "Workspace cycles (no workspace package depends on itself through any chain)", cmd: ["node", "scripts/check-workspace-cycles.mjs"] },
  // Third sibling: NaN fail-open guards the TIMESTAMP, posed-bounds guards the BOUND,
  // this one guards the RULE — that only one body decides whether a future sighting
  // is evidence of freshness, and that every copy that stays local says why.
  { name: "Freshness-divergence self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-freshness-divergence.mjs", "--self-test"] },
  { name: "Freshness divergence (one future/age rule, one body; exemptions REPORTED)", cmd: ["node", "scripts/check-freshness-divergence.mjs"] },
  // On a pull_request event a dark sweep is REPORTED, not fatal (gate audit 2026-11-23: another workflow's clock);
  // fatal on the mainline push and the schedule. `surface` keeps a reported or unchecked run out of the "ok" column.
  // Off CI with no token it did not run: SELF-SKIPPED, never a pass (the red-streaks step's rule). In CI a missing token still fails.
  { name: "CI liveness (a sweep that stops running must fail a build; self-tested)", cmd: ["node", "scripts/check-ci-liveness.mjs"], selfSkipsWithout: usesGitHubCi(process.env) ? "GITHUB_TOKEN" : "GITLAB_READ_TOKEN", surface: /^(?:REPORTED — |\s*· NOT CHECKED — )/ },
  // Every `schedule:` workflow names what would notice it STOPPED, or carries a dated exemption
  // with a reason (sre roster item; row 53's follow-on). Static: reads YAML + the registry only.
  { name: "Scheduled-workflow liveness self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-scheduled-workflow-liveness.mjs", "--self-test"] },
  { name: "Scheduled-workflow liveness (every scheduled workflow names its watcher or a dated exemption)", cmd: ["node", "scripts/check-scheduled-workflow-liveness.mjs"] },
  { name: "CI job timeouts (an unbounded job is an unbounded outage; self-tested)", cmd: ["node", "scripts/check-ci-job-timeouts.mjs"] },
  { name: "CI shard aggregate (the required check cannot pass on a shard that did not; self-tested)", cmd: ["node", "scripts/check-ci-shard-aggregate.mjs"] },
  { name: "Security controls matrix (every status in the legend; every Implemented row's paths + proof exist; self-tested)", cmd: ["node", "scripts/check-security-controls-matrix.mjs"] },
  { name: "Connector discipline (every family gated + proven, none acting on a device)", cmd: ["node", "scripts/check-connector-discipline.mjs"] },
  { name: "Launch profile (the declared product edge matches the real one)", cmd: ["node", "scripts/check-launch-profile.mjs"] },
  // DR-036's named follow-up (2026-09-12): every launch item binds the proof:* scripts that
  // certify it, and readiness dimension (b) divides by that set. A binding that names no
  // proof, a phantom, an unregistered or a self-skipping proof is a hollow claim — fatal.
  { name: "Launch-proof bindings self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-launch-proof-bindings.mjs", "--self-test"] },
  { name: "Launch-proof bindings (every launch item names real, per-push proofs)", cmd: ["node", "scripts/check-launch-proof-bindings.mjs"] },
  { name: "Ungated-fetch self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-ungated-fetch.mjs", "--self-test"] },
  { name: "Ungated fetch (a health check is still a live call)", cmd: ["node", "scripts/check-ungated-fetch.mjs"] },
  // Plan row 172: the connector-emulator smoke's evidence manifest used to TYPE six
  // public-safety properties; it now emits this script's measurement, and this gate
  // fails if the workflow ever types one again or a property stops holding.
  { name: "Connector-emulator evidence self-test (a planted fetch, GUID or typed claim must fail)", cmd: ["node", "scripts/check-connector-emulator-evidence.mjs", "--self-test"] },
  { name: "Connector-emulator evidence (the manifest asserts only what a step measured)", cmd: ["node", "scripts/check-connector-emulator-evidence.mjs"] },
  // Plan row 171: the daily rot check (scheduled-verification.yml) runs THIS file whole
  // instead of a hand-picked tenth of it; the gate fails if a named gate grows back there.
  { name: "Scheduled-verification scope self-test (a hand-picked nightly gate must fail)", cmd: ["node", "scripts/check-scheduled-verification-scope.mjs", "--self-test"] },
  { name: "Scheduled-verification scope (the daily rot check runs preflight whole)", cmd: ["node", "scripts/check-scheduled-verification-scope.mjs"] },
  // Sibling of the two assertions inside that gate. Ungated-fetch asks whether the call was
  // allowed and whether it is bounded; this asks whether it went out SIGNED. `if (secret)
  // { sign }` skipped the signature on an absent secret and reported 'sent' — a guard with
  // its sense inverted, failing open on the exact input it exists for.
  { name: "Signing-unconditional self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-signing-unconditional.mjs", "--self-test"] },
  { name: "Signing unconditional (a missing secret refuses; it never sends unsigned)", cmd: ["node", "scripts/check-signing-unconditional.mjs"] },
  // Third question at the same boundary. Ungated-fetch asks whether the call was
  // ALLOWED; signing-unconditional asks whether it went out SIGNED; this asks WHAT
  // WAS IN IT. The emit gate's own header says it "decides WHETHER anything may
  // leave, not what it looks like" — so `JSON.stringify(event)` sent an entire
  // inbound request to a customer-configured URL inside a boundary three documents
  // describe as closed, and nothing was watching.
  { name: "Emit-payload-discipline self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-emit-payload-discipline.mjs", "--self-test"] },
  { name: "Emit payload discipline (every field crossing to a vendor is named; open slots declared)", cmd: ["node", "scripts/check-emit-payload-discipline.mjs"] },
  // FOURTH question at the same boundary. Ungated-fetch asks whether the call was
  // ALLOWED and whether it is BOUNDED; signing-unconditional whether it went out
  // SIGNED; emit-payload-discipline WHAT WAS IN IT. This one asks about the WIRE:
  // where the packet actually goes (a 307 re-routed a signed body to an unvalidated
  // origin, and two families POSTed to config.url with no SSRF guard at all), what
  // signature scheme it carries (two existed, one of them the replayable v1 this
  // repo's own verifier refuses by name), and what we believe from the answer (a
  // `.json() as { access_token: string }` cast produced `Bearer undefined`).
  { name: "Emitter-wire-discipline self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-emitter-wire-discipline.mjs", "--self-test"] },
  { name: "Emitter wire discipline (validated target, one signature scheme, checked vendor values)", cmd: ["node", "scripts/check-emitter-wire-discipline.mjs"] },
  // Sibling of the ungated-fetch gate. That one asks whether a call was allowed to happen;
  // this one asks whether the RESULT reported was one anybody observed. Twelve connectors
  // returned `status: 200` after awaiting an injected transport that resolves a payload —
  // there was no response, so there was no status.
  { name: "Fabricated status (a connector may not report a status it never observed)", cmd: ["node", "scripts/check-fabricated-status.mjs"] },
  { name: "Fabricated status self-test (the gate can actually fail)", cmd: ["node", "scripts/check-fabricated-status.mjs", "--self-test"] },
  // A core proof can show authorizedContext refuses the wrong role; only this shows the
  // ROUTES still call it. Without it a handler could regress to context() and stay green.
  { name: "Durable-path authorization (a durable read must authorize, not just authenticate)", cmd: ["node", "scripts/check-durable-path-authorization.mjs"] },
  // SIX offline proofs ran in NO pull-request gate — not here, not in any workflow
  // except mac-lane.yml, which fires weekly and on dispatch, never on a PR. Each is
  // self-described as pure and offline, so there was no reason for it beyond nobody
  // wiring them up. proof:isolation-scope is the one that stings: it asserts no tenant
  // can read another tenant's row, across every scoped reader, and a break in that
  // would have passed preflight and every PR check.
  { name: "Proof: isolation-scope (no tenant can read another's row)", cmd: ["pnpm", "run", "proof:isolation-scope"] },
  { name: "Proof: graph-wire (throttling, 5xx, auth and malformed bodies fail closed)", cmd: ["pnpm", "run", "proof:graph-wire"] },
  { name: "Proof: estate-core (a customer estate boots a core; no allow on unread facts)", cmd: ["pnpm", "run", "proof:estate-core"] },
  { name: "Proof: estate-refresh (a scheduled posture re-read re-decides, and fails closed)", cmd: ["pnpm", "run", "proof:estate-refresh"] },
  { name: "Proof: secrets (one read site, fail-closed, and a rotation that actually rotates)", cmd: ["pnpm", "run", "proof:secrets"] },
  { name: "Proof: data-lifecycle (retention, erasure and DSAR leave the audit chain verifiable)", cmd: ["pnpm", "run", "proof:data-lifecycle"] },
  { name: "DMH domains exhaustive-by-construction self-test (a new field/member/raw key must fail tsc)", cmd: ["node", "scripts/check-dmh-domains-exhaustive.mjs"] },
  { name: "Figure-guard self-test (the baseline-age report must be able to fail)", cmd: ["node", "scripts/check-proof-figures.mjs", "--self-test"] },
  { name: "Docs\u2194proof FIGURE guard (a measured number must still be one)", cmd: ["node", "scripts/check-proof-figures.mjs"] },
  { name: "Proof-count self-test (a zeroed claim scan fails via the floor)", cmd: ["node", "scripts/check-proof-counts.mjs", "--self-test"] },
  { name: "Proof-count sync (documented check counts match their proofs)", cmd: ["node", "scripts/check-proof-counts.mjs"] },
  { name: "Live-sync manifest (external builders see current contracts)", cmd: ["node", "scripts/check-live-sync.mjs"] },
  { name: "Live-sync evidence-kind self-test (unreadable is not hardware)", cmd: ["node", "scripts/check-live-sync.mjs", "--self-test"] },
  { name: "MCP surface self-test (coverage + resource parity must be able to fail)", cmd: ["node", "scripts/check-mcp-surface.mjs", "--self-test"] },
  { name: "MCP surface (chat connection must match the fabric)", cmd: ["node", "scripts/check-mcp-surface.mjs"] },
  { name: "Lib-build heal self-test (an orphaned tsbuildinfo with no dist must be flagged)", cmd: ["node", "scripts/ensure-lib-build.mjs", "--self-test"] },
  // prerequisiteForLater: `typecheck:libs` builds the composite workspace libraries, and proofs
  // further down import them. A slice that owns a later step and not this one runs it first as a
  // PRELUDE (printed and recorded as such, never counted as that slice's pass).
  { name: "Typecheck (all packages)", cmd: ["pnpm", "run", "typecheck"], prerequisiteForLater: true },
  // needsNativeBuild: rollup/esbuild/lightningcss/oxide platform binaries. The
  // workspace strips every triple but linux-x64, so on other platforms this step
  // is structurally absent rather than failing — see scripts/lib/platform-native-build.mjs.
  { name: "Build (all packages)", cmd: ["pnpm", "run", "build"], heavy: true, needsNativeBuild: true, env: { PORT: "3000", BASE_PATH: "/" } },
  { name: "Proof: intune-entra-posture", cmd: ["pnpm", "run", "proof:intune-entra-posture"] },
  { name: "Proof: signalgrid-core", cmd: ["pnpm", "run", "proof:signalgrid-core"] },
  { name: "Proof: live-idp (real OIDC provider, real DPoP)", cmd: ["pnpm", "run", "proof:live-idp"] },
  // Drives the built bundles, so it inherits the same platform constraint.
  { name: "E2E port allocator self-test (distinct free ports; an explicit or busy port is never reused)", cmd: ["node", "scripts/lib/e2e-ports.mjs", "--self-test"] },
  { name: "Browser E2E (review console, website, admin)", cmd: ["pnpm", "run", "test:e2e"], heavy: true, needsNativeBuild: true, freeE2ePorts: true, env: { E2E_FRESH_SERVERS: "1" } },
  { name: "Proof: signalgrid-simulator", cmd: ["pnpm", "run", "proof:signalgrid-simulator"] },
  // Sibling of the proof above, one layer OUT. The simulator engine's remediation
  // branch grants `allow` without the `outcomes.size === 0` guard the base-trust
  // allow requires, so a verified remediation record buys a grant that the identical
  // evidence without the record would not get. The engine is not edited — it is the
  // byte-faithful original of DecisionEngine.swift (golden rule 1) — so the rule
  // lives in a wrapper around it, and this pins the wrapper against the same shared
  // vectors the Swift twin will be ported to.
  { name: "Proof: affected-audience (the blast radius is told, and silence is never reported as told)", cmd: ["pnpm", "run", "proof:affected-audience"] },
  { name: "Proof: remediation-verification (an unobserved fix is not a cleared fix)", cmd: ["pnpm", "run", "proof:remediation-verification"] },
  { name: "Proof: remediation-allow (a recorded-but-unverified remediation never buys an allow)", cmd: ["pnpm", "run", "proof:remediation-allow"] },
  { name: "Remediation-allow conformance (the shared vectors bind the TS side; the native port is REPORTED)", cmd: ["node", "scripts/check-remediation-allow-conformance.mjs"] },
  // The second guard around the engine (eighth verdict-core round): an UNKNOWN posture
  // attribute matches none of the engine's bad literals, so the engine allows on it.
  // Same lane order as remediation-allow — TS wrapper + vectors first, Swift twin second.
  { name: "Proof: posture-allow (an unknown or illegible posture never buys an allow)", cmd: ["pnpm", "run", "proof:posture-allow"] },
  { name: "Proof: device-registry (injective keys, an allowlist that opens only on an explicit false, freshness consulted)", cmd: ["pnpm", "run", "proof:device-registry"] },
  { name: "Proof: app-workflows parity (the committed Swift replay vectors equal a fresh TS regeneration)", cmd: ["pnpm", "run", "proof:app-workflows-parity"] },
  { name: "Posture-allow conformance (the shared vectors bind the TS proof AND the Swift twin's XCTest)", cmd: ["node", "scripts/check-posture-allow-conformance.mjs"] },
  { name: "Proof: signalgrid-grid", cmd: ["pnpm", "run", "proof:signalgrid-grid"] },
  { name: "Proof: microsoft-graph-sandbox", cmd: ["pnpm", "run", "proof:microsoft-graph-sandbox"] },
  { name: "Proof: graph-connector (read-only, gated)", cmd: ["pnpm", "run", "proof:graph-connector"] },
  { name: "Proof: event-contract (validation + cross-domain detections)", cmd: ["pnpm", "run", "proof:event-contract"] },
  { name: "Proof: local-authority (may this device act on its own authority now)", cmd: ["pnpm", "run", "proof:local-authority"] },
  { name: "Proof: launch-profile (the declared Limited GA scope is coherent and its figures are published)", cmd: ["pnpm", "run", "proof:launch-profile"] },
  { name: "Proof: launch-seam (fixture connector → bridge → core decision → evidence, all 3 launch families, offline)", cmd: ["pnpm", "run", "proof:launch-seam"] },
  { name: "Proof: evidence-adapter (source-agnostic — swap fleet/headwind/intune, the decision must not change)", cmd: ["pnpm", "run", "proof:evidence-adapter"] },
  { name: "Proof: mobile-app-catalog (hardened scanner — leak/symlink/determinism/cap; needs python3, FAILS without it)", cmd: ["pnpm", "run", "proof:mobile-app-catalog"] },
  { name: "Proof: sim-requests (the cloud↔Mac loop — a request cannot carry a command, an unrun run is never green)", cmd: ["pnpm", "run", "proof:sim-requests"] },
  { name: "/v1 under concurrency (correctness gated; throughput and saturation reported, never asserted)", cmd: ["pnpm", "run", "test:load"], heavy: true },
  { name: "Simulation request loop (every result binds to a request; pending is reported, never silent)", cmd: ["node", "scripts/check-sim-requests.mjs"] },
  { name: "Simulation request loop self-test (the gate can actually fail)", cmd: ["node", "scripts/check-sim-requests.mjs", "--self-test"] },
  { name: "Resource-scan binding (an intake row citing a scan file is backed by it)", cmd: ["node", "scripts/check-resource-scan-binding.mjs"] },
  { name: "Resource-scan binding self-test (the gate can actually fail)", cmd: ["node", "scripts/check-resource-scan-binding.mjs", "--self-test"] },
  { name: "Known-false claims (a claim proven false once is not made twice)", cmd: ["node", "scripts/check-known-false-claims.mjs"] },
  { name: "Known-false-claim self-test (the gate can actually fail)", cmd: ["node", "scripts/check-known-false-claims.mjs", "--self-test"] },
  { name: "Memory freshness (an aging 'as of' claim is named; stale is reported, registry rot is fatal)", cmd: ["node", "scripts/check-memory-freshness.mjs"] },
  { name: "Memory freshness self-test (the gate can actually fail)", cmd: ["node", "scripts/check-memory-freshness.mjs", "--self-test"] },
  { name: "Action pinning (a third-party action on a mutable tag is somebody else's write access to CI)", cmd: ["node", "scripts/check-action-pinning.mjs"] },
  { name: "Action pinning self-test (the gate can actually fail)", cmd: ["node", "scripts/check-action-pinning.mjs", "--self-test"] },
  { name: "Scheduled routines self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-scheduled-routines.mjs", "--self-test"] },
  { name: "Scheduled routines (every always-on lane declared, authorized, scoped, evidenced)", cmd: ["node", "scripts/check-scheduled-routines.mjs"], surface: /^[ \t]*· REPORTED:/ },
  { name: "Lane delivery (protected PR topics and one-attempt readback)", cmd: ["node", "scripts/check-lane-delivery.mjs"] },
  { name: "Lane fixture snapshot (exact filesystem descriptor binding)", cmd: ["node", "scripts/check-lane-lease-tree.mjs"] },
  { name: "Lane heartbeat self-refresh (own behind PR only, pinned head, verified)", cmd: ["node", "scripts/check-lane-heartbeat-refresh.mjs"] },
  { name: "Lab registry self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-lab-registry.mjs", "--self-test"] },
  { name: "Lab source collections are declared, openable, read-only and parseable", cmd: ["node", "scripts/check-lab-collections.mjs"] },
  { name: "Lab registry (both halves agree; every deployment claim cites evidence on disk)", cmd: ["node", "scripts/check-lab-registry.mjs"] },
  { name: "Evidence sources self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-evidence-sources.mjs", "--self-test"] },
  { name: "Evidence sources (the contract's vocabulary matches what exists)", cmd: ["node", "scripts/check-evidence-sources.mjs"] },
  { name: "Org roster (a role nobody has ever run is named on every run)", cmd: ["node", "scripts/check-org-roster.mjs"] },
  { name: "Org roster self-test (the gate can actually fail)", cmd: ["node", "scripts/check-org-roster.mjs", "--self-test"] },
  { name: "Task routing (each task kind -> model, effort, lane, role, validators; unknown kinds go to capability-gap)", cmd: ["node", "scripts/check-task-routing.mjs"] },
  { name: "Task routing self-test (the gate can actually fail)", cmd: ["node", "scripts/check-task-routing.mjs", "--self-test"] },
  { name: "Open-issue routing self-test (declared paths route to one kind; unmatched is reported, never defaulted)", cmd: ["node", "scripts/route-open-issues.mjs", "--self-test"] },
  { name: "Backlog ownership (a row with work left in it names the role that owns it)", cmd: ["node", "scripts/check-backlog-ownership.mjs"] },
  { name: "Backlog ownership self-test (the gate can actually fail)", cmd: ["node", "scripts/check-backlog-ownership.mjs", "--self-test"] },
  { name: "Raised-hands monitor self-test (DR-054 routing + gap detection must work)", cmd: ["node", "scripts/check-raised-hands.mjs", "--self-test"] },
  { name: "Raised hands schema (every hand file has its fields, a valid status/unblocker, id == filename)", cmd: ["node", "scripts/check-raised-hands.mjs"] },
  { name: "Backlog evidence (a row that says DONE says how you'd check)", cmd: ["node", "scripts/check-backlog-evidence.mjs"] },
  { name: "Backlog evidence self-test (the gate can actually fail)", cmd: ["node", "scripts/check-backlog-evidence.mjs", "--self-test"] },
  { name: "Row status drift (an open row still reading FIX PROPOSED for a merged PR; REPORTED, never fatal)", cmd: ["node", "scripts/check-row-status-drift.mjs"] },
  { name: "Row status drift self-test (a planted stale row must be flagged)", cmd: ["node", "scripts/check-row-status-drift.mjs", "--self-test"] },
  { name: "Surface-ownership self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-surface-ownership.mjs", "--self-test"] },
  { name: "Surface ownership (every file is somebody's)", cmd: ["node", "scripts/check-surface-ownership.mjs"] },
  { name: "Role coverage (has each role read the portion it owns; ratcheted)", cmd: ["node", "scripts/check-role-coverage.mjs"] },
  { name: "Role-coverage self-test (the gate can actually fail)", cmd: ["node", "scripts/check-role-coverage.mjs", "--self-test"] },
  { name: "Owner-gated surfaces manifest (the autonomous-merge escalation line is non-empty and well-formed)", cmd: ["node", "scripts/check-owner-gated-surfaces.mjs"] },
  { name: "Owner-gated surfaces self-test (classify routes safety-machinery + owner-reserved diffs to the owner)", cmd: ["node", "scripts/check-owner-gated-surfaces.mjs", "--self-test"] },
  { name: "PR gate-falsification (a green suite proves nothing if no gate can fail on the changed lines)", cmd: ["node", "scripts/check-pr-gate-falsification.mjs"] },
  { name: "PR gate-falsification self-test (every fail-closed arm, both directions)", cmd: ["node", "scripts/check-pr-gate-falsification.mjs", "--self-test"] },
  { name: "Brain-cycle merge authorizer (affirmative-green allowlist; an empty context is refused)", cmd: ["node", "scripts/brain-cycle-merge-decide.mjs"] },
  { name: "Merge-authorizer self-test (every conjunct falsified in both directions)", cmd: ["node", "scripts/brain-cycle-merge-decide.mjs", "--self-test"] },
  { name: "Review coverage (a green gate suite is not a reviewed codebase)", cmd: ["node", "scripts/check-review-coverage.mjs"] },
  { name: "Review-coverage self-test (the gate can actually fail)", cmd: ["node", "scripts/check-review-coverage.mjs", "--self-test"] },
  // SURFACE-level sibling of the two gates above, which are FILE-level. Validation
  // is whole-repo on every push; the deep independent reads are chosen surface by
  // surface, and nothing showed which surfaces had been chosen. A new package can no
  // longer appear without a row; an unread surface is named on every run.
  { name: "Surface-read-coverage self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-surface-review-coverage.mjs", "--self-test"] },
  { name: "Surface read coverage (an unread surface is named, never silent)", cmd: ["node", "scripts/check-surface-review-coverage.mjs"] },
  { name: "Proof: lane-messages (the cloud↔Mac channel — identity is derived, and no lane acknowledges its own mail)", cmd: ["pnpm", "run", "proof:lane-messages"] },
  { name: "Lane messages (unread mail is named on every run; only the addressee can close one)", cmd: ["node", "scripts/check-lane-messages.mjs"] },
  { name: "Lane message self-test (the gate can actually fail)", cmd: ["node", "scripts/check-lane-messages.mjs", "--self-test"] },
  { name: "codeOnly offsets: an unterminated template never gains a closing backtick or interpolation delimiter", cmd: ["node", "scripts/mac/local-brain/test/code-only-offsets.test.mjs"] },
  { name: "Ratchet genesis: only an exact boolean false from the history probe is proven absence", cmd: ["node", "scripts/mac/local-brain/test/ratchet-history-shape.test.mjs"] },
  { name: "Sanitizer line continuation: a backslash-LF inside a literal keeps its newline at the same offset", cmd: ["node", "scripts/mac/local-brain/test/sanitize-line-continuation.test.mjs"] },
  { name: "Role-heading indent: a 0-3 space role heading is still found (brain build #2528)", cmd: ["node", "scripts/mac/local-brain/test/role-heading-indent.test.mjs"] },
  { name: "Raise-hand visible clause: hidden or spliced text never satisfies the contract (brain build #2538)", cmd: ["node", "scripts/mac/local-brain/test/raise-hand-visible-clause.test.mjs"] },
  // Clock reporting runs first; its strict monitor remains scheduled/mainline.
  { name: "Raised hands self-test (the gate can actually fail)", cmd: ["node", "scripts/raised-hands.mjs", "--self-test"] },
  // Owner, 2026-11-22: the Mac locked up (Chrome relaunch loop) while local builds stopped as
  // "model call failed". host-health makes a starved host a stated cause in the tick heartbeat.
  { name: "Mac host-health self-test (pressure, Chrome runaway and unknown all refuse; tick line stays coarse)", cmd: ["node", "scripts/mac/host-health.mjs", "--self-test"] },
  { name: "Build tick host gate: no local-model build starts on a host host-health does not call fit (self-tested)", cmd: ["node", "scripts/check-build-tick-host-gate.mjs", "--self-test"] },
  // Owner, 2026-11-22: keep the Mac lane awake. Opt-in launchd caffeinate agent; split from #2550 (review 6014937235).
  { name: "Keep-awake installer: --status reports absence only on launchctl's exact not-found answer, and a failed plist write never reaches launchctl (self-tested)", cmd: ["node", "scripts/check-keep-awake-installer.mjs", "--self-test"] },
  // Objective loop (DR-056 §5 pre-authorized; appended after #1019 landed, BUILD_BACKLOG row
  // "Register objective-loop --check"). The committed shared task state must be well-formed,
  // derived against the declared objective, and never stall silently (DR-054).
  { name: "Objective loop state (well-formed, derived against the declared objective, every ranked task has a real executor, nothing stalls silently)", cmd: ["node", "scripts/objective-loop.mjs", "--check"] },
  { name: "Objective loop self-test (every clause driven from the failing side)", cmd: ["node", "scripts/objective-loop.mjs", "--self-test"] },
  { name: "Proof: operating-method (the handbook is a gate — buckets, ladder, dispositions, links, roles)", cmd: ["pnpm", "run", "proof:operating-method"] },
  { name: "Proof: evidence-coverage (what can this estate actually answer)", cmd: ["pnpm", "run", "proof:evidence-coverage"] },
  { name: "Proof: evidence observedAt ordering is host-timezone independent (TZ=UTC, New_York, Tokyo as child processes)", cmd: ["pnpm", "run", "proof:evidence-observedat-tz"] },
  { name: "Proof: device-resolver (read-only at the injection boundary)", cmd: ["pnpm", "run", "proof:device-resolver"] },
  { name: "Proof: config-scope (connector config keyed per tenant, never normalized)", cmd: ["pnpm", "run", "proof:config-scope"] },
  { name: "Proof: unsafe-claim (a disclaimer is not a claim)", cmd: ["pnpm", "run", "proof:unsafe-claim"] },
  { name: "Proof: macos-apple-schema (apple/device-management alignment)", cmd: ["pnpm", "run", "proof:macos-apple-schema"] },
  { name: "Proof: mcp-answer-discipline (silence is not an affirmative, over the raw wire)", cmd: ["pnpm", "run", "proof:mcp-answer-discipline"] },
  { name: "Proof: mdm-profile (the shipped profiles say what the product claims)", cmd: ["pnpm", "run", "proof:mdm-profile"] },
  { name: "Proof: facility-trust-graph (canonical space model + location certainty vs required precision)", cmd: ["pnpm", "run", "proof:facility-trust-graph"] },
  { name: "Proof: device-management-health (management-plane health / config drift, gated)", cmd: ["pnpm", "run", "proof:device-management-health"] },
  { name: "Proof: work-context (continuity carries work, trust re-earned per device)", cmd: ["pnpm", "run", "proof:work-context"] },
  { name: "Proof: handoff-sim (cross-device handoff + exception-release loop)", cmd: ["pnpm", "run", "proof:handoff-sim"] },
  { name: "Proof: adaptive-proposals (governed recommendation lifecycle, human-gated activation)", cmd: ["pnpm", "run", "proof:adaptive-proposals"] },
  { name: "Proof: self-audit (self-aware, self-healing checklist; fail-closed; no self-heal)", cmd: ["pnpm", "run", "proof:self-audit"] },
  { name: "Proof: reliability (SLO/error-budget; fail-closed integrity has no budget)", cmd: ["pnpm", "run", "proof:reliability"] },
  { name: "Proof: iac (trust-gated GitOps; plan/approve/apply; a rollout cannot apply itself)", cmd: ["pnpm", "run", "proof:iac"] },
  { name: "Proof: verdict-attestation (a forged verdict is degraded, not just flagged)", cmd: ["pnpm", "run", "proof:verdict-attestation"] },
  { name: "Proof: pim-activation (Entra PIM custom-extension decision surface)", cmd: ["pnpm", "run", "proof:pim-activation"] },
  { name: "Proof: dual-control (two-person integrity; a grant needs two distinct, co-present, verified authorizers)", cmd: ["pnpm", "run", "proof:dual-control"] },
  { name: "Proof: grant-safety (shared allow-path brute-force harness self-test)", cmd: ["pnpm", "run", "proof:grant-safety"] },
  { name: "Proof: posture-composition (unified signal fusion)", cmd: ["pnpm", "run", "proof:posture-composition"] },
  { name: "Proof: incident-playbook (decision → prioritized incident)", cmd: ["pnpm", "run", "proof:incident-playbook"] },
  { name: "Proof: fabric-evals (golden multi-signal decision quality)", cmd: ["pnpm", "run", "proof:fabric-evals"] },
  { name: "Proof: connector-emulator", cmd: ["pnpm", "run", "proof:connector-emulator"] },
  { name: "OpenAPI contract check (proof:api-contract)", cmd: ["pnpm", "run", "proof:api-contract"] },
  { name: "Proof: api-client-react (the web client's fetch boundary refuses what it cannot vouch for)", cmd: ["pnpm", "run", "proof:api-client-react"] },
  { name: "API integration test (boots the server)", cmd: ["pnpm", "run", "test:api"] },
  { name: "Lane repair (original uncertainty DATA and owned notification)", cmd: ["node", "scripts/check-lane-repair.mjs"] },
  { name: "Lane repair callers (durable handoff and current tick ownership)", cmd: ["node", "scripts/check-lane-repair-callers.mjs"] },
  { name: "Lane repair bounds (fair cursor and healthy hand suppression)", cmd: ["node", "scripts/check-lane-repair-bounds.mjs"] },
  // The review console's own node:test suite (policy-test-set status, facility-graph layout);
  // the test-execution gate refused these files while nothing reached them.
  { name: "Console + PWA + desktop unit tests (every src/**/*.test.ts of each app)", cmd: ["pnpm", "run", "test:console"] },
  { name: "SignalGrid CLI unit tests", cmd: ["pnpm", "--filter", "@workspace/signalgrid-cli", "--fail-if-no-match", "run", "test"] },
  // The MCP server's own node:test suite (wire-visible tool/resource contract +
  // read-only annotations, incl. the not-read-only bruno_collection_run). It sat
  // executed by no lane until 2026-09-02; wired here and in CI beside the
  // api-server suite. The parity gate does not track `pnpm --filter` steps, so it
  // is not a preflight-only gate — the CI step below is what check-test-execution
  // reads to see this file as reached.
  { name: "MCP server unit tests (tool/resource contract + annotations)", cmd: ["pnpm", "--filter", "@workspace/mcp-server", "run", "test"] },
  { name: "Console routes self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-console-routes.mjs", "--self-test"] },
  { name: "Console routes (every console fetch target maps to a served route: method + path)", cmd: ["node", "scripts/check-console-routes.mjs"] },
  { name: "Dead nav self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-dead-nav.mjs", "--self-test"] },
  { name: "Dead nav (a *_NAV/*_GROUPS array in components/layout rendered nowhere is dead code)", cmd: ["node", "scripts/check-dead-nav.mjs"] },
  { name: "OIDC middleware test (the PRODUCTION auth branch actually executes)", cmd: ["pnpm", "run", "test:oidc"] },
  { name: "Bruno collection live run (the committed contract, executed both profiles)", cmd: ["node", "scripts/run-bruno-collection.mjs"] },
  { name: "Proof: observability (metrics endpoint)", cmd: ["pnpm", "run", "proof:observability"] },
  { name: "Proof: enterprise-auth (OIDC/JWT)", cmd: ["pnpm", "run", "proof:enterprise-auth"] },
  { name: "Proof: fixture-idp (the deploy-stack smoke's token source)", cmd: ["pnpm", "run", "test:fixture-idp"] },
  { name: "Proof: webauthn-verify", cmd: ["pnpm", "run", "proof:webauthn-verify"] },
  { name: "Proof: webauthn-revocation (a revoked credential stays revoked; re-read before release)", cmd: ["pnpm", "run", "proof:webauthn-revocation"] },
  // Absorbed from the base lane. It SELF-SKIPS when DATABASE_URL is unset, which is
  // exactly why it belongs here rather than on the CI-only exempt list: preflight
  // stays deterministic and needs no Postgres, and an operator who HAS a database
  // gets the restore path exercised locally.
  //
  // `selfSkipsWithout` is the CLASSIFICATION, and it is load-bearing. Without it the
  // proof printed one line saying SKIPPED, exited 0, and this harness ticked it "ok"
  // — a green row for a gate that never executed an assertion. The runner below turns
  // that into the `skipped-db` status, which is printed WITH the verdict and never
  // counted as a pass. `check-preflight-ci-parity.mjs` derives the self-skipping set
  // from `scripts/src/*.ts` and fails if a proof here self-skips without this marker,
  // or carries the marker without self-skipping.
  {
    name: "Proof: backup-restore (the restore path, exercised not assumed)",
    cmd: ["pnpm", "run", "proof:backup-restore"],
    selfSkipsWithout: "DATABASE_URL",
  },
  // Same self-skip discipline: without DATABASE_URL it skips deterministically;
  // with one, the role split is proven locally in both directions.
  {
    name: "Proof: db-role-split (the ledger append-only by privilege)",
    cmd: ["pnpm", "run", "proof:db-role-split"],
    selfSkipsWithout: "DATABASE_URL",
  },
  { name: "Proof: audit-ledger", cmd: ["pnpm", "run", "proof:audit-ledger"] },
  { name: "Proof: itsm-credential-crypto (a weak key is refused, not stretched)", cmd: ["pnpm", "run", "proof:itsm-credential-crypto"] },
  { name: "Proof: telemetry-posture-cache (stale posture is never served as current)", cmd: ["pnpm", "run", "proof:telemetry-posture-cache"] },
  { name: "Proof: itsm-template (evidence text cannot rewrite itself on the way into a ticket)", cmd: ["pnpm", "run", "proof:itsm-template"] },
  { name: "Proof: itsm-dispatch (cascade join 1 — the mapper is total; every way the ticket fails to open refuses by name)", cmd: ["pnpm", "run", "proof:itsm-dispatch"] },
  { name: "Proof: session-store", cmd: ["pnpm", "run", "proof:session-store"] },
  { name: "Proof: orchestration", cmd: ["pnpm", "run", "proof:orchestration"] },
  { name: "Proof: room-sim", cmd: ["pnpm", "run", "proof:room-sim"] },
  { name: "Proof: app-workflows", cmd: ["pnpm", "run", "proof:app-workflows"] },
  { name: "Proof: app-workflow-templates", cmd: ["pnpm", "run", "proof:app-workflow-templates"] },
  { name: "Proof: flows", cmd: ["pnpm", "run", "proof:flows"] },
  { name: "Proof: grid-coverage (build the grid — the coverage ceiling and its basis)", cmd: ["pnpm", "run", "proof:grid-coverage"] },
  { name: "Proof: grid-config (workflows as code — CI validation)", cmd: ["pnpm", "run", "proof:grid-config"] },
  { name: "Proof: app-resilience (cloud-app downtime, PHI-safe fallback)", cmd: ["pnpm", "run", "proof:app-resilience"] },
  { name: "Proof: provisioning (zero-touch setup — record/validate/apply)", cmd: ["pnpm", "run", "proof:provisioning"] },
  { name: "Proof: provisioning-order (step order — the numbering is load-bearing)", cmd: ["pnpm", "run", "proof:provisioning-order"] },
  { name: "Proof: provisioning-teardown (prove the retreat before deploy)", cmd: ["pnpm", "run", "proof:provisioning-teardown"] },
  { name: "Proof: recommendations", cmd: ["pnpm", "run", "proof:recommendations"] },
  { name: "Proof: signal-discovery", cmd: ["pnpm", "run", "proof:signal-discovery"] },
  { name: "Proof: ddm-connector", cmd: ["pnpm", "run", "proof:ddm-connector"] },
  { name: "Proof: fleet-connector", cmd: ["pnpm", "run", "proof:fleet-connector"] },
  { name: "Proof: signal-radar", cmd: ["pnpm", "run", "proof:signal-radar"] },
  { name: "Proof: control-plane", cmd: ["pnpm", "run", "proof:control-plane"] },
  { name: "Proof: edge-sync", cmd: ["pnpm", "run", "proof:edge-sync"] },
  { name: "Proof: decision-cascade (the whole chain, and every refusal in it)", cmd: ["pnpm", "run", "proof:decision-cascade"] },
  { name: "Proof: decision-continuity (which decision wins across a partition)", cmd: ["pnpm", "run", "proof:decision-continuity"] },
  { name: "Proof: demo-live (signal to decision to cascade to restore, served live)", cmd: ["pnpm", "run", "proof:demo-live"] },
  { name: "Safety gate (guardrails)", cmd: ["pnpm", "run", "safety:check"] },
  // Mirrors the CI "Postman collection is committed in sync" step: regenerate,
  // then fail if the committed collection drifted.
  // `git ls-files --error-unmatch` FIRST. `git diff --exit-code <path>` reports nothing at
  // all for an UNTRACKED path, so on its own this gate passes whether the file is correct,
  // corrupt, forgotten at `git add`, deleted, or gitignored. Demonstrated, not theorised: a
  // review replaced a generated file's entire contents with garbage and the diff-only form
  // exited 0.
  { name: "Postman collection committed in sync", cmd: ["bash", "-c", "git ls-files --error-unmatch docs/postman >/dev/null && pnpm run build:postman && git diff --exit-code docs/postman"] },
  // Mirrors the CI "Evidence Coverage page is committed in sync" step. The page is a
  // GENERATED artifact with the real coverage model bundled into it, and its browser
  // E2E loads the COMMITTED file — so a stale commit would be tested instead of the
  // current model, and would keep passing for every model change that did not happen to
  // move one of the pinned figures. esbuild's output is byte-stable for a given input,
  // which is what makes the diff a usable gate rather than a flake.
  { name: "Evidence Coverage page committed in sync", cmd: ["bash", "-c", "git ls-files --error-unmatch docs/evidence-coverage.html >/dev/null && pnpm run build:evidence-coverage && git diff --exit-code -- docs/evidence-coverage.html"] },
  // Same shape for the Room Entry console: it inlines the WHOLE decision core, so a
  // stale committed copy ships old verdict logic to the public page. It sat stale for
  // weeks before this gate — every core change since the last rebuild was invisible
  // in the console. The build also runs the shell's sigClass vectors.
  { name: "Room Entry console committed in sync (and its signal colours pass their vectors)", cmd: ["bash", "-c", "git ls-files --error-unmatch docs/room-entry-console.html >/dev/null && pnpm run build:room-console && git diff --exit-code -- docs/room-entry-console.html"] },
  { name: "Decision-latency pilot gate (bench)", cmd: ["pnpm", "run", "bench:decision-latency"] },
  // The saturation companion. Its ops/sec figures are hardware-specific and
  // report-only — what it can fail on any machine is a throughput floor derived
  // from the latency gate above, a collapse when cores are added, and a verdict
  // that changes with thread count. Seven two-second windows (S0 P1 S1 P2 S2 P3 S3,
  // bracketed pairs) take about 17 s serial. A pair with a window that lost > 20% of
  // its time to stalls is starved: re-measured (P S, up to 3 per run), never judged,
  // and a slot that never measures clean FAILS as host-starved — so the measured worst
  // case is 13 windows, 29.4–29.5 s (cloud container, 2026-11-22, --inject=host-stall-persistent).
  // One CLEAN collapsed pair fails the run. Its BENCH-RECORD line is echoed after the verdict (see the step loop).
  {
    name: "Decision-throughput saturation gate (bench)",
    // --host-starved=report (gate audit 2026-11-23; owner ruling on PR #2604): every preflight host is shared, and a
    // slot that never measured clean is the host's state, not the code's. That run exits 3 = INCONCLUSIVE: preflight
    // keeps going, then ends "NOT PASSED" with exit 3 — never 0, so DR-037 can never read it as a pass. A clean
    // collapse, the floor and determinism stay exit 1 (FAILED). A rerun on a quieter host clears an inconclusive.
    cmd: ["pnpm", "run", "bench:decision-throughput", "--", "--seconds=2", "--host-starved=report"],
    inconclusiveExit: 3,
  },
  // Holds the three gate-audit demotions (2026-11-23) from both sides: reported on PRs, still fatal on
  // mainline/schedule, and the bench's report mode never swallowing a clean collapse (driven for real).
  { name: "Blocking scope (clock- and host-dependent gates report on PRs and still block on mainline/schedule)", cmd: ["node", "scripts/check-blocking-scope.mjs"] },
  // Mirrors the supply-chain job's "SBOM is committed and up to date" gate:
  // regenerate the CycloneDX SBOM and fail if it drifted (e.g. a new dependency
  // was added but the committed SBOM wasn't regenerated). `git ls-files --error-unmatch`
  // FIRST, like the sync steps above and supply-chain.yml: `git diff --exit-code <path>`
  // is silent for an untracked path. check-preflight-ci-parity.mjs enforces this for every
  // such step (unguardedDiffSteps).
  { name: "CycloneDX SBOM committed in sync", cmd: ["bash", "-c", "git ls-files --error-unmatch artifacts/sbom/cyclonedx.json >/dev/null && pnpm run sbom && git diff --exit-code -- artifacts/sbom/cyclonedx.json"] },
  { name: "Licence policy self-test (the gate must be able to fail)", cmd: ["node", "scripts/check-licence-policy.mjs", "--self-test"] },
  { name: "Licence policy (every component's licence resolves to a declared class)", cmd: ["node", "scripts/check-licence-policy.mjs"] },
  // BUILD_BACKLOG.md: "Vendor-doc drift is unwatched". Decided: a report-only
  // watcher, cheaper than fetching every vendor page — pure date arithmetic
  // against a committed manifest, no network call. REPORT-ONLY: the check
  // itself always exits 0; only the self-test can fail (a broken comparison,
  // never a stale link) a pull request.
  { name: "Vendor-doc drift watch self-test (the comparison logic must actually work)", cmd: ["node", "scripts/check-vendor-doc-drift.mjs", "--self-test"] },
  { name: "Vendor-doc drift watch (report-only — informational, never fails on a stale or unverified URL)", cmd: ["node", "scripts/check-vendor-doc-drift.mjs"] },
  // Lesson L8 (DR-060): the Pages branch build was red on every mainline push for 34 days
  // and no gate read a non-gating workflow's conclusion. REPORT-ONLY on a streak. An
  // unclassified legacy workflow file stays fatal everywhere. The live observer now
  // reads the selected CI provider. It uses GitLab locally and requires its scoped
  // token there. An absent token off CI prints SKIPPED, which never counts as a pass.
  // The Actions reader keeps its original binding in explicit GitHub CI. The verdict
  // classifier preserves REPORTED findings and unread results separately from green.
  { name: "Mainline workflow red streaks self-test (the verdict and its own-error paths must be able to fail)", cmd: ["node", "scripts/check-mainline-workflow-streaks.mjs", "--self-test"] },
  {
    name: "Mainline workflow red streaks (report-only — names every non-gating workflow red 3+ runs in a row; own errors REPORTED here, fatal only in CI)",
    cmd: ["node", "scripts/check-mainline-workflow-streaks.mjs"],
    selfSkipsWithout: usesGitHubCi(process.env) ? "GITHUB_TOKEN" : "GITLAB_READ_TOKEN",
    env: usesGitHubCi(process.env) ? { GH_TOKEN: "", GITLAB_READ_TOKEN: "" } : { GH_TOKEN: "", GITHUB_TOKEN: "" },
    surface: /red streak\(s\) of \d+\+ .* REPORTED, not fatal/,
  },
  { name: "Shared build-regression runner self-test (hash, case-count, counter-forgery, symlink and discovery defects must fail)", cmd: ["node", "scripts/check-local-build-regressions.mjs", "--self-test"] },
  { name: "Changed regression targets vs canonical (shared runner; an empty diff is not proof a build's regression ran)", cmd: ["node", "scripts/check-local-build-regressions.mjs", "--changed", "--base-optional"] },
  { name: "Local-brain regression suite (shared runner; every tracked build regression keeps running after it lands)", cmd: ["node", "scripts/check-local-build-regressions.mjs", "--suite", "scripts/mac/local-brain/test"] },
  { name: "scripts/lib regression suite (shared runner; every tracked scripts/lib test keeps running after it lands)", cmd: ["node", "scripts/check-local-build-regressions.mjs", "--suite", "scripts/lib"] },
  { name: "Work queue self-test (claims and route continuation)", cmd: ["node", "scripts/work-queue.mjs", "--self-test"] },
];

function selectionSelfTest() {
  const gate = { cmd: ["node", "scripts/check-cited-paths.mjs", "--self-test"] };
  const machinery = { cmd: ["node", "scripts/check-lane-push.mjs"] };
  const noImports = () => "export const unchanged = true;";
  const pure = new Set([stepKey(gate), stepKey(machinery)]);
  assert.equal(shouldRunChangedStep(gate, new Set(), noImports, pure), false, "unchanged gate is skipped");
  assert.equal(shouldRunChangedStep(gate, new Set([gate.cmd[1]])), true, "changed gate runs");
  assert.equal(shouldRunChangedStep(gate, new Set(), noImports, new Set()), true, "a step not in the pure list runs even when its closure is unchanged");
  assert.equal(shouldRunChangedStep(gate, new Set(), noImports, new Set(["other"])), true, "a step missing from a non-empty pure list runs");
  assert.equal(shouldRunChangedStep(machinery, new Set(), noImports, pure), false, "unchanged agent machinery is skipped");
  assert.equal(shouldRunChangedStep(machinery, new Set([machinery.cmd[1]])), true, "changed machinery runs");
  // Fake sources keep selection tests read-only and independent of live imports.
  const sources = new Map([
    [machinery.cmd[1], 'import { run } from "./mac/local-brain/runner.mjs";'],
    ["scripts/mac/local-brain/runner.mjs", 'export { run } from "./test/support/shared.mjs";'],
    ["scripts/mac/local-brain/test/support/shared.mjs", 'export const run = () => import("../route-runner-fixture.mjs");'],
    ["scripts/mac/local-brain/test/route-runner-fixture.mjs", 'import "../runner.mjs";'],
  ].map(([path, source]) => [resolve(repo, path), source]));
  const readSource = path => {
    assert(sources.has(path), `unreadable fake import: ${path}`);
    return sources.get(path);
  };
  assert.equal(shouldRunChangedStep(machinery, new Set(), readSource, pure), false, "unchanged import closure (including a cycle) is skipped");
  for (const path of ["scripts/mac/local-brain/runner.mjs", "scripts/mac/local-brain/test/support/shared.mjs", "scripts/mac/local-brain/test/route-runner-fixture.mjs"]) {
    assert.equal(shouldRunChangedStep(machinery, new Set([path]), readSource, pure), true, `${path}: transitive non-lib import runs its step`);
  }
  sources.delete(resolve(repo, "scripts/mac/local-brain/test/route-runner-fixture.mjs"));
  assert.equal(shouldRunChangedStep(machinery, new Set(), readSource, pure), true, "unreadable transitive import runs its step");
  assert.equal(shouldRunChangedStep(machinery, new Set(), () => { throw Error("unreadable entry"); }), true, "unreadable entry runs");
  for (const source of ['import(modulePath);', 'import("./mac/" + name);', 'import(`./mac/${name}`);']) {
    assert.equal(shouldRunChangedStep(machinery, new Set(), () => source), true, "non-literal dynamic import runs its step");
  }
  const dependency = "scripts/mac/local-brain/runner.mjs";
  for (const newline of ["\n", "\r\n", "\r", "\u2028", "\u2029"]) {
    for (const source of [
      `import { run } from // comment${newline} "./mac/local-brain/runner.mjs";`,
      `await import // comment${newline} ("./mac/local-brain/runner.mjs");`,
    ]) {
      const read = path => path === resolve(repo, machinery.cmd[1]) ? source : noImports();
      assert.equal(shouldRunChangedStep(machinery, new Set(), read, pure), false, "resolved commented import can skip");
      assert.equal(shouldRunChangedStep(machinery, new Set([dependency]), read, pure), true, "every JavaScript line-comment terminator preserves import edges");
    }
  }
  for (const path of ["scripts/lib/helper.mjs", "scripts/preflight.mjs", "package.json", "pnpm-lock.yaml", ".gitlab-ci.yml"]) {
    assert(STEPS.every(step => shouldRunChangedStep(step, new Set([path]))), `${path} runs all steps`);
  }
  assert(STEPS.every(step => shouldRunChangedStep(step, null)), "no option / failed diff runs everything");
  for (const cmd of [
    ["pnpm", "run", "proof:signalgrid-core"],
    ["node", "scripts/check-cited-paths.mjs"],
    ["node", "scripts/check-console-error-states.mjs"],
    ["node", "scripts/check-console-error-states.mjs", "--self-test"],
    ["node", "scripts/check-decision-path-purity.mjs", "--self-test"],
    ["node", "scripts/check-hook-denylist.mjs", "--self-test"],
    ["node", "scripts/check-security-controls-matrix.mjs"],
    ["node", "scripts/check-licence-policy.mjs", "--self-test"],
    ["node", "scripts/check-launch-claims.mjs", "--self-test"],
    ["node", "scripts/check-test-execution.mjs", "--self-test"],
    ["node", "scripts/mac/local-brain/test/webauthn-admin-step-up-retired.test.mjs"],
    ["node", "scripts/check-local-build-regressions.mjs", "--suite", "scripts/mac/local-brain/test"],
    ["node", "scripts/future-unknown-gate.mjs", "--self-test"],
  ]) assert.equal(shouldRunChangedStep({ cmd }, new Set()), true, `${cmd.join(" ")} always runs`);
  assert.equal(changedFilesSince("missing-ref", () => ({ status: 128, stdout: "" })), null);
  assert.equal(changedFilesSince("ref", () => ({ status: 0, stdout: "truncated" })), null);
  assert.equal(changedFilesSince("ref", () => { throw new Error("git unavailable"); }), null);
  assert.equal(changedFilesSince("ref", () => ({ status: 0, stdout: "", error: new Error("timeout") })), null);
  assert.deepEqual(changedFilesSince("ref", () => ({ status: 0, stdout: "" })), new Set());
  assert.deepEqual(changedFilesSince("ref", (_bin, args) => {
    assert(args.includes("--no-renames"), "renaming a script away still reports its old path");
    assert(args.includes("ref...HEAD"), "compare the MR against its merge base");
    return { status: 0, stdout: "scripts/lib/space and\nnewline.mjs\0" };
  }), new Set(["scripts/lib/space and\nnewline.mjs"]));
  console.log("preflight selection self-test: PASS (unchanged, own script, transitive imports, fixtures/support, unreadable imports, non-literal imports, comment gaps, shared inputs, diff failure, mandatory product/proof checks)");
}
if (process.argv.includes("--self-test")) {
  selectionSelfTest();
  process.exit(0);
}
// MANUAL maintenance (CI never runs it): a skippable self-test is PURE only if it passes both in the full
// tree and in a scratch dir holding just its import closure + package.json + node_modules.
if (process.argv.includes("--audit-selection")) {
  const run = (step, cwd) => {
    const r = spawnSync(step.cmd[0], step.cmd.slice(1), { cwd, encoding: "utf8", timeout: 120_000,
      env: { ...process.env, ...(step.env ?? {}) }, maxBuffer: 64 * 1024 * 1024 });
    return r.error || r.signal ? null : r.status;
  };
  const pureList = [], dataDependent = [];
  for (const step of STEPS.filter(isSkippableStep)) {
    const key = stepKey(step);
    const closure = localImportClosure(step.cmd[1], selectionSource);
    let pureStep = false;
    if (closure !== null) {
      const dir = mkdtempSync(join(tmpdir(), "preflight-audit-"));
      try {
        for (const rel of [...closure, "package.json"]) {
          mkdirSync(dirname(join(dir, rel)), { recursive: true });
          copyFileSync(join(repo, rel), join(dir, rel));
        }
        if (existsSync(join(repo, "node_modules"))) symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"));
        // Must PASS in both trees: equal failures (missing deps, busy ports) prove nothing. Only self-tests
        // and test files are eligible; a plain gate run reads the real tree by design.
        const selfTest = step.cmd.includes("--self-test") || /\.test\.mjs$/.test(step.cmd[1] ?? "");
        pureStep = selfTest && run(step, repo) === 0 && run(step, dir) === 0;
      } catch { pureStep = false; } finally { rmSync(dir, { recursive: true, force: true }); }
    }
    (pureStep ? pureList : dataDependent).push(key);
    console.log(`${pureStep ? "PURE          " : "DATA-DEPENDENT"} ${key}`);
  }
  writeFileSync(join(repo, PURE_FILE), JSON.stringify(pureList.sort(), null, 2) + "\n");
  console.log(`audit: ${pureList.length} PURE, ${dataDependent.length} DATA-DEPENDENT -> ${PURE_FILE}`);
  process.exit(0);
}
// Selection annotates the same complete inventory; registration never loses rows.
if (changedSince !== null) STEPS.forEach(step => { step.skipReason = changeSkipReason(step); });

const gitLabRegistrySteps = gitLabNative
  ? STEPS.filter(step => step.cmd.join("\0") === "node\0scripts/check-scheduled-routines.mjs") : [];
if (gitLabNative && gitLabRegistrySteps.length !== 1) {
  throw new Error("The shared preflight must contain exactly one scheduled-routine audit");
}
// The native launcher authenticates the selected MR, not the independently
// scoped mainline pipeline and job history used by these two diagnostics.
const gitLabMainlineObservers = new Map([
  ["node\0scripts/check-ci-liveness.mjs", "liveness"],
  ["node\0scripts/check-mainline-workflow-streaks.mjs", "streaks"],
]);
const gitLabMainlineObservation = step => gitLabNative ? gitLabMainlineObservers.get(step.cmd.join("\0")) : undefined;

// Is the native web build structurally impossible here? Derived from the committed
// pnpm-workspace.yaml plus whether the binaries actually resolve — never from a
// flag, so nobody can buy a skip by asking for one. On linux-x64 (CI) the binaries
// are present by design and this is always false, leaving the build mandatory.
const nativeExclusion = nativeBuildExclusion(repo);
if (nativeExclusion.excluded) {
  console.log(`ℹ native web build unavailable on ${nativeExclusion.target} — ${nativeExclusion.reason}\n`);
}

// The slice plan is the COMPLETE step list, every field (the `--list-steps` projection below is
// a registration view and omits env and the surface regex, so it is never the hash input).
const slicePlan = slice || process.argv.includes("--aggregate") || process.argv.includes("--slice-plan") ? planOf(STEPS, repo) : null;
const sliceRows = [];
const gitHead = () => spawnSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).stdout.trim();
// The CI run and attempt a slice or an aggregate belongs to ("<run id>.<attempt>"), null outside CI.
const runAttempt = process.env.GITHUB_RUN_ID && process.env.GITHUB_RUN_ATTEMPT ? `${process.env.GITHUB_RUN_ID}.${process.env.GITHUB_RUN_ATTEMPT}` : null;
if (slice && (quick || !argAfter("--slice-record"))) {
  console.error("preflight: --slice needs --slice-record <file> and cannot be combined with --quick (a slice of a shortened list is not a slice of preflight).");
  process.exit(2);
}
if (process.argv.includes("--slice-plan")) {
  const count = parseSlice(`1/${argAfter("--slice-plan")}`).count;
  const sequences = {};
  for (let k = 1; k <= count; k += 1) sequences[k] = expectedSequence(slicePlan, { index: k, count });
  await new Promise((done) => process.stdout.write(JSON.stringify({ plan: planHash(slicePlan), total: slicePlan.length, count, sequences }) + "\n", done));
  process.exit(0);
}
if (process.argv.includes("--aggregate")) {
  // The ONLY place a sliced run earns the verdict line. Every refusal is a problem line and exit 1.
  const dir = argAfter("--aggregate");
  const count = Number(argAfter("--slices"));
  const jobResult = argAfter("--jobs-result");
  let records = null;
  try {
    // The records sit at the top of <dir> or, when CI keeps one folder per artifact (one per run
    // attempt), one folder down. Reading both lets a partial re-run find its earlier attempt's records.
    const files = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && /^preflight-slice-\d+\.json$/.test(entry.name)) files.push(join(dir, entry.name));
      else if (entry.isDirectory()) for (const n of readdirSync(join(dir, entry.name))) if (/^preflight-slice-\d+\.json$/.test(n)) files.push(join(dir, entry.name, n));
    }
    records = files.sort().map((f) => {
      try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; }
    });
  } catch { records = null; }
  const verdict = aggregate({ records, plan: slicePlan, count, checkout: gitHead(), prHead: process.env.PREFLIGHT_PR_HEAD || null, attempt: runAttempt, jobResult: jobResult ?? "" });
  console.log(`preflight aggregate: plan ${planHash(slicePlan).slice(0, 16)}… (${slicePlan.length} steps), ${count} slice(s), slice jobs: ${JSON.stringify(jobResult)}`);
  if (!verdict.ok) {
    for (const problem of verdict.problems) console.error(`  ✗ ${problem}`);
    console.error(`\nPreflight FAILED at: the ${count}-slice aggregate (${verdict.problems.length} problem(s)). No slice set short of every step run exactly once is a pass.`);
    process.exit(1);
  }
  const named = (status) => slicePlan.filter((_, index) => records.some((r) => r.steps.some((row) => row[0] === index && row[1] === "owned" && row[2] === status))).map((step) => step.name);
  console.log(`  every one of the ${verdict.total} steps is accounted for exactly once across ${count} slices: ${Object.entries(verdict.counts).map(([k, v]) => `${v} ${k}`).join(", ")}`);
  if (verdict.remeasures.length > 0) {
    console.log(`\n  ${verdict.remeasures.length} step(s) initially INCONCLUSIVE were re-measured once (two recorded attempts; one owning result):`);
    for (const r of verdict.remeasures) console.log(`    · ${slicePlan[r.index].name} (slice ${r.slice})\n        attempt 1: exit ${r.attempts[0].exit} — ${r.attempts[0].line}; post-run re-measure: exit ${r.attempts[1].exit} — ${r.attempts[1].line}`);
  }
  if (verdict.historyUnrecorded.length > 0) console.log(`\n  Legacy slice record(s) ${verdict.historyUnrecorded.join(", ")} did not retain re-measurement history; first-attempt outcomes are not recorded. No first-attempt-pass claim is made for those records.`);
  if ((verdict.counts.inconclusive ?? 0) > 0) {
    for (const name of named("inconclusive")) console.error(`  · INCONCLUSIVE: ${name}`);
    console.error(`\nPreflight NOT PASSED — ${verdict.counts.inconclusive} step(s) INCONCLUSIVE across ${count} slices (nothing failed; this is not a pass).`);
    process.exit(3);
  }
  // Durations: REPORTED for time-balancing the slices, never gated.
  if (verdict.timings) {
    console.log(`  slice wall seconds (sum of recorded steps): ${verdict.timings.perSlice.map((t, i) => `${i + 1}/${count}=${t.toFixed(1)}s`).join(", ")}`);
    console.log(`  slowest ${verdict.timings.slowest.length} step(s):${verdict.timings.slowest.map((t) => `\n    ${t.seconds.toFixed(1)}s  ${t.name} (slice ${t.slice}, ${t.role})`).join("")}`);
  }
  console.log(`\nPreflight PASSED — everything it runs is green (${count} slices, aggregated).`);
  // The same caveats plain preflight prints WITH its verdict: a step that did not verify, did not
  // run or could not run is named here, never folded into the green count.
  for (const [status, label] of [["unverified", "exited 0 WITHOUT verifying what they check — nothing they check was verified by this run"], ["reported", "REPORTED a finding and exited 0 — report-only, not a clean result"], ["skipped-db", "SELF-SKIPPED — they exited 0 without running; nothing they prove was verified by this run"], ["unavailable", "did NOT run — unavailable on the slices' platform, not passed"]]) {
    const names = named(status);
    if (names.length > 0) { console.log(`\n  ${names.length} step(s) ${label}:`); for (const name of names) console.log(`    · ${name}`); }
  }
  console.log("\n  Each slice's own log carries the per-step lines and reasons. This aggregate ran no gate itself.");
  console.log("\n  NOT covered by this harness (CI runs these; a green preflight says nothing about them):");
  for (const j of uncoveredLines()) console.log(`    · ${j}`);
  process.exit(0);
}

// Selection view only. Keep the registration view unconditional: its consumers
// audit the complete inventory, even when an MR will not execute unchanged machinery.
if (process.argv.includes("--list")) {
  const listing = STEPS.map(s => ({ name: s.name, cmd: s.cmd, heavy: s.heavy === true,
    needsNativeBuild: s.needsNativeBuild === true, reportOnly: s.surface !== undefined,
    selfSkipsWithout: s.selfSkipsWithout ?? null, skipReason: s.skipReason ?? null }));
  const skipped = listing.filter(s => s.skipReason !== null).length;
  console.log(`preflight selection: ${listing.length} total, ${listing.length - skipped} run, ${skipped} skipped${changedSince === null ? " (full run)" : ` (since ${changedSince})`}`);
  await new Promise(done => process.stdout.write(JSON.stringify(listing) + "\n", done));
  process.exit(0);
}

// Runs ONE step's command. The loop and the post-run re-measure both call this, so attempt 2 is the identical command
// with the identical environment as attempt 1.
function diagnosticsDirectory() {
  const parent = join(repo, "scripts/playwright-report");
  mkdirSync(parent, { recursive: true });
  return mkdtempSync(join(parent, "preflight-"));
}
async function runStep(step) {
  if (step === gitLabRegistrySteps[0]) {
    let status = 0, stdout = "", stderr = "";
    try {
      stdout = gitLabNative.auditScheduledRegistry().map(line => "  · REPORTED: " + line).join("\n");
    } catch (error) {
      status = 1;
      stderr = "GitLab scheduled-registry validation failed: " + error.message;
    }
    return { status, signal: null, error: null, combined: stdout + stderr,
      spawn: { status, stdout, stderr }, diagnosticDir: null, browserReport: null };
  }
  const [bin, ...args] = step.cmd;
  // Off CI, playwright.config.ts reuses any server already on its port, so a concurrent preflight would test the
  // other tree's build. Each E2E run gets its own free ports unless the caller pinned them (scripts/lib/e2e-ports.mjs).
  const portEnv = step.freeE2ePorts ? await freeE2ePorts(process.env) : {};
  const browserStep = bin === "pnpm" && args.join("\0") === "run\0test:e2e";
  const diagnosticDir = browserStep ? diagnosticsDirectory() : null;
  const browserReport = diagnosticDir ? join(diagnosticDir, "playwright.json") : null;
  const env = { ...process.env, ...portEnv, ...(step.env ?? {}), ...(browserReport ? { PLAYWRIGHT_JSON_OUTPUT_FILE: browserReport } : {}) };
  if (gitLabNative) {
    for (const key of ["GITLAB_READ_TOKEN", "GITLAB_TOKEN", "GL_TOKEN", "CI_JOB_TOKEN", "GITHUB_TOKEN", "GH_TOKEN"]) delete env[key];
  }
  const stepStart = performance.now();
  const r = spawnSync(bin, args, {
    cwd: repo,
    encoding: "utf8",
    env,
  });
  // Opt-in per-step wall time (PREFLIGHT_TIMINGS=<file>, one JSON line per step) — what the gate audit
  // (docs/agent/GATE_AUDIT_2026-11-23.md) was measured with. Off by default; it never changes a verdict.
  if (process.env.PREFLIGHT_TIMINGS) {
    appendFileSync(process.env.PREFLIGHT_TIMINGS, JSON.stringify({ index: STEPS.indexOf(step), name: step.name, exit: r.status, ms: Math.round(performance.now() - stepStart) }) + "\n");
  }
  return {
    status: r.status, signal: r.signal ?? null, error: r.error ? String(r.error.code ?? "UNKNOWN") : null, combined: `${r.stdout ?? ""}${r.stderr ?? ""}`,
    spawn: r, diagnosticDir, browserReport,
  };
}
// Retain this invocation's captured streams BEFORE reducing the failure to a
// bounded excerpt. A unique native-report path cannot borrow an older result.
function retainFailure(step, run) {
  const r = run.spawn, browserReport = run.browserReport;
  let diagnosticDir = run.diagnosticDir;
  try {
    diagnosticDir ??= diagnosticsDirectory();
    writeFileSync(join(diagnosticDir, "stdout.log"), r.stdout ?? "");
    writeFileSync(join(diagnosticDir, "stderr.log"), r.stderr ?? "");
    const capture = {
      step: step.name, command: step.cmd, head: gitHead(), exit: r.status, signal: r.signal ?? null,
      spawnError: r.error ? { code: r.error.code ?? null, message: r.error.message } : null,
      capturedStdoutBytes: Buffer.byteLength(r.stdout ?? ""), capturedStderrBytes: Buffer.byteLength(r.stderr ?? ""),
      captureMayBeIncomplete: Boolean(r.error || r.signal), nativeReport: browserReport,
    };
    writeFileSync(join(diagnosticDir, "capture.json"), JSON.stringify(capture, null, 2) + "\n");
    console.error(`\nFailure artifacts: ${diagnosticDir}\nexit=${r.status} signal=${r.signal ?? "none"} spawn=${r.error?.code ?? "none"}; capture may be incomplete=${capture.captureMayBeIncomplete}`);
    if (browserReport) {
      try {
        // Pin the opened file, refuse links/non-files, and bound actual bytes
        // even if the child grows or replaces its report after the stat.
        const fd = openSync(browserReport, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
          const limit = 4 * 1024 * 1024, info = fstatSync(fd);
          if (!info.isFile()) throw new Error("native report is not a regular file");
          if (info.size > limit) throw new Error("native report exceeds bounded summary input");
          const bytes = Buffer.alloc(limit + 1);
          let length = 0, count;
          while (length < bytes.length && (count = readSync(fd, bytes, length, bytes.length - length, null)) > 0) length += count;
          if (length > limit) throw new Error("native report exceeds bounded summary input");
          console.error(playwrightFailureSummary(bytes.toString("utf8", 0, length)));
        } finally { closeSync(fd); }
      } catch (error) { console.error(`Playwright summary unavailable: ${error.message}; consult the retained streams/native report.`); }
    }
  } catch (error) { console.error(`Failure-artifact retention unavailable: ${error.message}`); }
  for (const [stream, text] of [["stdout", r.stdout ?? ""], ["stderr", r.stderr ?? ""]]) {
    const lines = text.trimEnd().split("\n");
    const selected = lines.length > 45 ? [...lines.slice(0, 20), "[middle omitted from bounded excerpt]", ...lines.slice(-25)] : lines;
    console.error(`\n─── ${step.name} ${stream} excerpt ───\n${selected.map((line) => line.slice(0, 4096)).join("\n")}\n`);
  }
}
// A step may emit public-safe figures as `BENCH-RECORD {json}` lines (the decision-throughput bench does). They
// are echoed after the verdict, pass or fail, so the numbers survive in the CI artifacts that keep this log; the
// rest of a passing step's output is still dropped. Bounded: at most 4 lines of 4 KB each.
function echoBenchRecords(combined) {
  for (const line of combined.split("\n").filter((l) => l.startsWith("BENCH-RECORD ")).slice(0, 4)) console.log(`  ↳ ${line.slice(0, 4096)}`);
}

// `--list-steps` prints the list the loop below iterates, as one JSON line, and stops. The registration gate
// (scripts/check-gate-self-tests-run.mjs) reads what is registered from HERE rather than parsing this file's source:
// source can be written to look like a step without being one, the list the loop runs cannot. Keep this block
// directly above the loop; the gate checks that it is.
if (process.argv.includes("--list-steps")) {
  // wait for the write to flush: process.exit() straight after a pipe write cuts the output at the 64 KiB pipe buffer
  await new Promise((done) => process.stdout.write(JSON.stringify(STEPS.map((s) => ({ name: s.name, cmd: s.cmd, heavy: s.heavy === true, needsNativeBuild: s.needsNativeBuild === true, reportOnly: s.surface !== undefined, selfSkipsWithout: s.selfSkipsWithout ?? null }))) + "\n", done));
  process.exit(0);
}

const results = [];
let failed = null;
const remeasureEvidence = [];
for (const step of STEPS) {
  // Admit before even orphan cleanup; metadata-only exits above start no work.
  if (step === STEPS[0]) ensureCloudQualificationLease();
  const stepIndex = STEPS.indexOf(step);
  const role = slice ? roleOf(stepIndex, slicePlan, slice) : "owned";
  if (role === "other") continue;
  // Wall seconds of THIS step, recorded in the slice record (timing only: reported, never gated, not a decision path).
  const t0 = performance.now();
  const took = () => Math.round((performance.now() - t0) / 100) / 10;
  const skipReason = step.skipReason ?? null;
  if (skipReason !== null) {
    console.log(`▶ ${step.name} … ${skipReason}`);
    results.push({ name: step.name, status: "skipped-unchanged", line: skipReason, seconds: took() });
    continue;
  }
  if (role === "prelude" && step.needsNativeBuild && nativeExclusion.excluded) {
    // A prerequisite this platform cannot run leaves later steps without what it sets up.
    console.log(`▶ ${step.name} … FAILED (a prerequisite for this slice that this platform cannot run)`);
    sliceRows.push([stepIndex, "prelude", "failed", 1, took()]);
    failed = step.name;
    break;
  }
  if (quick && step.heavy) { results.push({ name: step.name, status: "skipped", seconds: took() }); continue; }
  if (step.needsNativeBuild && nativeExclusion.excluded) {
    // NOT a pass. Recorded as absent, with the reason, and surfaced in the summary
    // and the final verdict so a reader is never told more than actually ran.
    results.push({ name: step.name, status: "unavailable", seconds: took() });
    console.log(`▶ ${step.name} … unavailable on this platform`);
    continue;
  }
  process.stdout.write(`▶ ${step.name} … `);
  const r = await runStep(step);
  const combined = r.combined;
  const failureOutput = () => retainFailure(step, r);
  const echoRecords = () => echoBenchRecords(combined);
  // Exit 0 is not evidence. A proof that SELF-SKIPS prints one line and exits 0; a report-only
  // check that could not read its input, or found something it does not fail on, exits 0
  // too. Classify each rather than tick it (scripts/lib/preflight-verdict.mjs).
  const observation = gitLabMainlineObservation(step);
  const c = classifyStep({
    status: r.status,
    combined,
    selfSkipsWithout: step.selfSkipsWithout,
    envSet: !observation && Boolean(step.selfSkipsWithout && process.env[step.selfSkipsWithout]),
    surface: step.surface,
    expect: expectFor(step.cmd),
  });
  if (role === "prelude") {
    // Run for what it sets up, judged strictly (only a clean ok), and never counted here.
    if (c.verdict === "ok") {
      console.log(`ok — PRELUDE for slice ${slice.index}/${slice.count} (owned and counted by an earlier slice)`);
      sliceRows.push([stepIndex, "prelude", "ok", 0, took()]);
      continue;
    }
    console.log("FAILED");
    failureOutput();
    sliceRows.push([stepIndex, "prelude", "failed", r.status ?? 1, took()]);
    failed = step.name;
    break;
  }
  if (step.inconclusiveExit !== undefined && r.status === step.inconclusiveExit && r.signal === null && r.error === null) {
    // INCONCLUSIVE (owner ruling 2026-11-23): not failed, not passed. The run continues so every other step still
    // gets its verdict, and the final line is NOT PASSED with exit 3 — a code no lander may read as a pass.
    const line = combined.split("\n").find((l) => l.startsWith("INCONCLUSIVE — "))?.trim() ?? `exit ${r.status}`;
    console.log(`INCONCLUSIVE — not passed: ${line}`);
    echoRecords();
    results.push({ name: step.name, status: "inconclusive", line, exit: r.status, signal: r.signal, error: r.error, seconds: took() });
    continue;
  }
  if (observation && c.verdict !== "failed") {
    const checked = await gitLabNative.auditMainline(observation);
    const finding = checked ?? { status: "unverified", observation,
      line: "Missing a selected authenticated GitLab mainline pipeline and job observation" };
    console.log(finding.status === "ok" ? "ok" : `${finding.status === "reported" ? "REPORTED" : "NOT VERIFIED"} — ${finding.line}`);
    results.push({ name: step.name, ...finding, seconds: took() });
    continue;
  }
  if (c.verdict === "skipped-env") {
    console.log(`SELF-SKIPPED (${step.selfSkipsWithout} unset — not run, not passed)`);
    results.push({ name: step.name, status: "skipped-db", env: step.selfSkipsWithout, seconds: took() });
    continue;
  }
  if (c.verdict === "unverified") {
    console.log(`NOT VERIFIED — ${c.line}`);
    results.push({ name: step.name, status: "unverified", line: c.line, seconds: took() });
    continue;
  }
  if (c.verdict === "reported") {
    console.log(`ok — REPORTED: ${c.line}`);
    echoRecords();
    results.push({ name: step.name, status: "reported", line: c.line, seconds: took() });
    continue;
  }
  if (c.verdict === "ok") {
    console.log("ok");
    echoRecords();
    results.push({ name: step.name, status: "ok", seconds: took() });
  } else if (r.status === 0 && c.reason === "missing-expect") {
    // Exit 0 without the pass line the step must print: a self-test that skipped its own body (#132).
    console.log("FAILED");
    console.error(
      `\n─── ${step.name} ───\n` +
        `exited 0 but its output never matched the expected pass line ${expectFor(step.cmd)}.\n` +
        `A self-test that prints nothing has not run; exit 0 alone is not evidence.\n`,
    );
    failureOutput();
    sliceRows.push([stepIndex, "owned", "failed", 0, took()]);
    failed = step.name;
    break;
  } else if (r.status === 0) {
    // The declaration and the behaviour disagree: it exited 0 with its input unset and no
    // SKIPPED. Either the proof stopped self-skipping (drop the marker) or it ran a real
    // path with no database, which is worse. Fail rather than guess — an unexplained exit 0
    // from a gate declared unable to run here is exactly the unearned green this classifies.
    console.log("FAILED");
    console.error(
      `\n─── ${step.name} ───\n` +
        `declared selfSkipsWithout: "${step.selfSkipsWithout}" (unset here) but exited 0 without printing SKIPPED.\n` +
        `Either the proof no longer self-skips — remove the marker — or it ran without the input it needs.\n`,
    );
    failureOutput();
    sliceRows.push([stepIndex, "owned", "failed", 0, took()]);
    failed = step.name;
    break;
  } else {
    console.log("FAILED");
    echoRecords();
    failureOutput();
    sliceRows.push([stepIndex, "owned", "failed", r.status ?? 1, took()]);
    failed = step.name;
    break;
  }
}

// POST-RUN RE-MEASURE (scripts/lib/preflight-remeasure.mjs). A step that returned its declared inconclusiveExit is
// run ONCE more, now that every other step of this run (or this slice) has finished and the run's own load is gone,
// with the identical command. Exit 0 → ok, and it says so; the inconclusive code again → still INCONCLUSIVE (NOT
// PASSED, exit 3, never 0); anything else → FAILED. Skipped when a step already failed: that run exits 1 regardless,
// and a clean failure on attempt 1 is never re-run. One re-run, never a loop (owner ruling on PR #2604 unchanged).
if (!failed && results.some((r) => r.status === "inconclusive")) {
  const again = await remeasureInconclusive({ results, steps: STEPS, run: runStep, echo: (_step, combined) => echoBenchRecords(combined) });
  remeasureEvidence.push(...again.remeasures.map((r) => ({ index: STEPS.findIndex((s) => s.name === r.name), attempts: r.attempts })));
  if (again.failed) {
    console.error(`\n─── ${again.failed} (post-run re-measure) output (tail) ───\n${again.failedOutput.trimEnd().split("\n").slice(-25).join("\n")}\n`);
    sliceRows.push([STEPS.findIndex((s) => s.name === again.failed), "owned", "failed", again.failedExit]);
    failed = again.failed;
  }
}

console.log("\n── preflight summary ──");
for (const r of results) {
  const mark = r.status === "ok" || r.status === "reported" ? "✓" : "–";
  const note =
    r.status === "skipped-unchanged" ? ` ${r.line}`
    : r.status === "skipped" ? " (skipped)"
    : r.status === "unavailable" ? " (UNAVAILABLE on this platform — not run, not passed)"
    : r.status === "skipped-db" ? ` (SELF-SKIPPED — ${r.env} unset; not run, not passed)`
    : r.status === "unverified" ? ` (NOT VERIFIED — ${r.line})`
    : r.status === "reported" ? ` (REPORTED — ${r.line})`
    : r.status === "inconclusive" ? ` (INCONCLUSIVE — not passed: ${r.line})`
    : r.remeasure ? ` (${r.line})`
    : "";
  console.log(`  ${mark} ${r.name}${note}`);
}
if (changedSince !== null) {
  const skipped = results.filter(r => r.status === "skipped-unchanged").length;
  console.log(`  ${skipped} step(s) SKIPPED (unchanged since ${changedSince}); never counted as passed.`);
}

if (gitLabNative) {
  let breadth = null;
  if (!failed) {
    const step = { name: "Full breadth", cmd: ["pnpm", "run", "verify:breadth"] };
    const run = await runStep(step);
    const proofs = run.combined.split("\n")
      .map(line => /^Breadth lane PASSED — ([1-9][0-9]{0,5}) breadth proofs green\b/.exec(line))
      .filter(Boolean);
    breadth = run.status !== 0 ? { status: "failed" }
      : proofs.length !== 1 ? { status: "unverified", line: "Missing exact breadth verdict" }
      : { status: "ok", proofs: Number(proofs[0][1]) };
    if (breadth.status === "failed") retainFailure(step, run);
  }
  gitLabNative.finish({ planSha256: planHash(planOf(STEPS, repo)), expectedSteps: STEPS.length,
    checks: results.map(({ name, status, line, observation }) => ({
      name, status, ...(line ? { line } : {}), ...(observation ? { observation } : {}),
    })), breadth, failed });
} else {
  finishLegacyPreflight();
}

function finishLegacyPreflight() {
  if (slice) {
    // A SLICE IS A SUBSET. It writes its record and stops here: the verdict line below is never
    // reached in slice mode, pass or fail. Only `--aggregate` may say the list passed.
    const indexOf = new Map(slicePlan.map((entry) => [entry.name, entry.index]));
    for (const r of results) sliceRows.push([indexOf.get(r.name), "owned", r.status, r.status === "inconclusive" ? r.exit : 0, r.seconds ?? 0]);
    sliceRows.sort((a, b) => a[0] - b[0]);
    writeFileSync(argAfter("--slice-record"), JSON.stringify(sliceRecord({ slice, checkout: gitHead(), prHead: process.env.PREFLIGHT_PR_HEAD || null, attempt: runAttempt, plan: slicePlan, steps: sliceRows, remeasures: remeasureEvidence })) + "\n");
    const owned = sliceRows.filter((row) => row[1] === "owned").length;
    if (failed) {
      console.error(`\nPreflight slice ${slice.index}/${slice.count} FAILED at: ${failed}.`);
      process.exit(1);
    }
    console.log(`\nPreflight slice ${slice.index}/${slice.count} complete: ${owned} owned step(s) run, none failed. This is a SUBSET of the list — not a preflight verdict. The aggregate judges all ${slice.count} slices.`);
    process.exit(0);
  }
  if (failed) {
    console.error(`\nPreflight FAILED at: ${failed}. Fix before pushing.`);
    process.exit(1);
  }
  const inconclusive = results.filter((r) => r.status === "inconclusive");
  if (inconclusive.length > 0) {
    // Owner ruling 2026-11-23 (PR #2604): an inconclusive measurement is not evidence either way, so the run is NOT
    // PASSED and exits 3. Nothing failed; a rerun on a host that is not starved clears it.
    console.error(`\nPreflight NOT PASSED — ${inconclusive.length} step(s) INCONCLUSIVE (nothing failed; this is not a pass — rerun on a quieter host):`);
    for (const r of inconclusive) console.error(`  · ${r.name}\n      ${r.line}`);
    process.exit(3);
  }
  // "Safe to push" was an overstatement, and it was believed. The sentence that used
  // to sit here said "This harness mirrors THREE of the six CI jobs; the other three
  // need external services it cannot start" — a hand-typed count in the one comment
  // block whose whole subject is a count going stale. The repo runs far more than six
  // CI jobs now; the true figures are DERIVED and printed by
  // `scripts/check-preflight-ci-parity.mjs` ("CI job coverage: …") and by the
  // `NOT covered by this harness` list below. No number is retyped here.
  // Twice now a green preflight was read as proof and the push went red anyway — once
  // on a lockfile CI could not install, once on a Docker image build. Both times the
  // header already said this. A caveat nobody reads at the moment of decision is not a
  // caveat, so it now prints WITH the verdict rather than being documented above it.
  //
  // Same rule the status file follows: never claim more than the run verified.
  // DERIVED from .github/workflows/, not hand-listed. It used to be three strings while
  // the repo ran nineteen CI jobs, so CodeQL, the level-10 audit, the emulator smoke,
  // phase-pr-evidence and the whole iOS suite were missing from the one list whose job is
  // to say what is missing. See scripts/lib/ci-jobs.mjs.
  const UNCOVERED = uncoveredLines();
  // Kept from the base lane and complementary to the line above: a step the platform
  // could not run is UNAVAILABLE, never passed. Two different honesty problems — what CI
  // covers that preflight does not, and what preflight could not execute here.
  const unavailable = results.filter((r) => r.status === "unavailable");
  // Third honesty problem, and the one this harness got wrong for longest: a proof
  // that decides for itself that it cannot run, says SKIPPED, and exits 0. It was
  // indistinguishable from a pass in every line preflight printed.
  const selfSkipped = results.filter((r) => r.status === "skipped-db");
  // Fourth and fifth: a report-only check that exits 0 having read nothing (`unverified`), or
  // having found something it does not fail on (`reported`). Both used to print a bare "ok".
  const unverified = results.filter((r) => r.status === "unverified");
  const reported = results.filter((r) => r.status === "reported");
  const remeasured = results.filter((r) => r.remeasure);
  console.log(`\nPreflight PASSED${quick ? " (quick — heavy builds skipped)" : ""} — everything it runs is green.`);
  if (remeasured.length > 0) {
    console.log(`\n  ${remeasured.length} step(s) were INCONCLUSIVE in the run and passed on the post-run re-measure (attempt 2 of 2, identical command):`);
    for (const r of remeasured) console.log(`    · ${r.name}\n        ${r.line}`);
  }
  if (unverified.length > 0) {
    console.log(`\n  ${unverified.length} step(s) exited 0 WITHOUT verifying what they check — they could not read their input:`);
    for (const r of unverified) console.log(`    · ${r.name}\n        ${r.line}`);
    console.log("    Nothing they check was verified by this run. CI fails these on their own error.");
  }
  if (reported.length > 0) {
    console.log(`\n  ${reported.length} step(s) REPORTED a finding and exited 0 — report-only, not a clean result:`);
    for (const r of reported) console.log(`    · ${r.name}\n        ${r.line}`);
  }
  if (selfSkipped.length > 0) {
    // WITH the verdict, for the same reason as the block below: the caveat has to be
    // where the decision to push is made, not in a comment nobody opens.
    console.log(`\n  ${selfSkipped.length} proof(s) SELF-SKIPPED — they exited 0 without running:`);
    for (const r of selfSkipped) console.log(`    · ${r.name} (${r.env} unset)`);
    console.log("    Nothing they prove was verified by this run.");
    if (selfSkipped.some((r) => r.env === "DATABASE_URL")) {
      console.log("    CI's durable-persistence job runs the DATABASE_URL ones against a real Postgres;");
      console.log("    set DATABASE_URL to run them here.");
    }
    if (selfSkipped.some((r) => r.env === "GITHUB_TOKEN")) {
      console.log("    CI's validation job runs the GITHUB_TOKEN one with the workflow token; set GITHUB_TOKEN to run it here.");
    }
  }
  if (unavailable.length > 0) {
    // Stated WITH the verdict, not below it. "Everything it runs is green" is true
    // and also incomplete; a reader deciding whether to trust this run needs to know
    // which steps never ran, and that this platform CANNOT run them.
    console.log(`\n  ${unavailable.length} step(s) did NOT run — unavailable on ${nativeExclusion.target}, not passed:`);
    for (const r of unavailable) console.log(`    · ${r.name}`);
    console.log(`    reason: ${nativeExclusion.reason}`);
    console.log("    These still run in CI on linux-x64, where the binaries exist. A green here");
    console.log("    is NOT evidence the web bundle builds.");
  }
  console.log("\n  NOT covered by this harness (CI runs these; a green preflight says nothing about them):");
  for (const j of UNCOVERED) console.log(`    · ${j}`);
  if (quick) console.log("    · the full monorepo build + browser E2E (--quick skipped them; drop --quick to include)");
  console.log("\n  Changed a Dockerfile, a lifecycle script, or dependencies? Build the image before");
  console.log("  pushing — `docker compose -f docker-compose.prod.yml up -d --build` — because");
  console.log("  nothing above does.");
}
