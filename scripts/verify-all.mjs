// verify:all — ONE command to run the Review-Hub gate AND the signalgrid-mcp
// pytest, tied together by the shared posture-report contract.
//
// signalgrid-mcp now lives IN this repository at native/macos/signalgrid-mcp (owner, 2026-12-09:
// "everything in one repo"; GitLab #189). It keeps its own MIT LICENSE inside that directory, so it
// can still be published on its own later with `git subtree split --prefix=native/macos/signalgrid-mcp`.
// Without SIGNALGRID_MCP_PATH, a sibling or /workspace checkout is still found when the in-tree copy
// is missing; an explicit path outside this checkout is refused (#425). This wrapper just removes the friction of
// running them by hand:
//   1. runs the Review-Hub preflight (the full local gate);
//   2. locates a signalgrid-mcp checkout (SIGNALGRID_MCP_PATH, the in-tree native/macos/signalgrid-mcp,
//      a sibling clone, or /workspace/signalgrid-mcp), points its contract test at THIS repo's
//      canonical contract file, and runs its pytest;
//   3. prints one unified pass/fail.
//
// If the MCP checkout is not found it prints how to get it and continues with the
// Review-Hub side (pass --require-mcp to make its absence fatal). This is a DEV
// convenience command, not a CI gate — each repo's own CI still guards its half of
// the contract independently.
//
// --emit-evidence (the live-sync loop's real-hardware half — docs/LIVE_SYNC_LOOP.md):
//   After a FULLY-GREEN run — Review-Hub preflight passed AND the signalgrid-mcp
//   checkout was found, its pytest ran, and it passed — write
//   `artifacts/live-evidence/mac-run.json`. That file is committed as proof that a
//   real machine ran BOTH halves against the current repo contracts. It carries:
//     manifestFingerprint  — copied from the COMMITTED artifacts/sync/live-sync-manifest.json,
//                            so `scripts/check-live-sync.mjs` can later report the
//                            evidence FRESH or STALE as the repo's contracts move on;
//     reviewHubPass / mcpPass / mcpCheckoutFound — the gate outcomes (all true by
//                            construction: emission is refused otherwise);
//     mcpCommit / mcpDirty — WHICH signalgrid-mcp code produced the passing run,
//                            and whether the tree diverged from that commit —
//                            tracked modifications OR untracked SOURCE (known
//                            scratch excluded), each also counted on its own.
//                            Without these, a mint from an unmerged branch or a stale
//                            checkout is indistinguishable from one against
//                            published main. Recorded, not enforced — minting from
//                            a branch is legitimate as long as the evidence says so;
//     contractSha          — sha256 of the shared posture-report contract file,
//                            cross-checked against the manifest before emitting;
//     summary              — public-safe counts only (signal kinds, categories, MCP
//                            tools, documented proofs), copied from the manifest body;
//     proofs               — PER-PROOF/STEP RESULTS (2026-09-12, DR-036 follow-up;
//                            RESHAPED 2026-09-12, review finding): `passed` maps
//                            every `proof:*` the green preflight AND breadth lanes
//                            registered at mint time to an OBJECT —
//                            `{ status, manifestFingerprint, reviewHubCommit,
//                            sourceDigest }` — not the bare string "passed" the
//                            first version wrote. `sourceDigest` is a sha256 over
//                            the proof script's own git blob id plus the recursive
//                            blob listing of every `lib/*`/`artifacts/*` package it
//                            imports via `@workspace/*` (proofSourceDigest, derived
//                            in check-launch-proof-bindings.mjs and shared with the
//                            readiness figure so the two readings cannot drift).
//                            WHY: `manifestFingerprint` is a CONTRACT hash — it
//                            moves only when a cross-surface contract changes — so
//                            a proof or product-code change that leaves the
//                            manifest untouched kept an old string-form "passed"
//                            record reading "current" for up to FRESH_DAYS
//                            regardless of what the code actually did in the
//                            meantime. `sourceDigest` closes that: the readiness
//                            figure recomputes it against the CURRENT tree and
//                            only counts a record current when BOTH match.
//                            `reviewHubCommit` (this repo's HEAD at mint time) is
//                            recorded for AUDIT ONLY — never compared, so a
//                            docs-only commit after a mint cannot zero the ratio.
//                            `notRecorded` names the proofs that self-skip without
//                            an env var (a green run cannot say whether they ran).
//                            `steps` is the non-proof twin: every preflight STEP
//                            that actually ran (excluding one flagged
//                            `needsNativeBuild` when this machine's build was
//                            structurally excluded — see nativeBuildExclusion
//                            below, and one preflight marks `selfSkipsWithout`)
//                            mapped to `{ status, manifestFingerprint, sourceDigest }`,
//                            keyed by the STEP'S OWN NAME (no `step:` prefix —
//                            that prefix lives only in the launch-profile binding
//                            string). `stepsExcluded` names the ones this run could
//                            not attest to. A launch item may bind `step:<name>`
//                            when no `proof:*` exercises its surface (the Browser
//                            E2E lane drives a BUILT bundle a tsx-run proof
//                            cannot); the readiness figure counts a recorded step
//                            exactly like a proof: status passed + current
//                            fingerprint + current sourceDigest. A step's digest
//                            covers the paths STEP_SOURCES names for it (in
//                            check-launch-proof-bindings.mjs) and their workspace
//                            deps; a step with no entry records null and can never
//                            read current (#686 review, 2026-09-25).
//                            The readiness figure's dimension (b) is the share of
//                            the launch profile's bound proofs/steps that read
//                            current in `passed`/`steps` against the current
//                            manifest and current source; a file without a
//                            `proofs` block at all scores 0 (fail-closed).
//   Deliberately ABSENT: hostnames, usernames, serials, local paths, timestamps —
//   the file is committed to a public repo, and git history already dates it.
//   Emission is refused (with a message) when any half is not green, when the MCP
//   side merely SKIPPED, or when the committed manifest is missing/stale — a skip
//   or a red run must never mint "evidence".

import { spawnSync } from "node:child_process";
import { ensureCloudQualificationLease, qualificationStdio } from "./lib/cloud-qualification-lease.mjs";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { nativeBuildExclusion } from "./lib/platform-native-build.mjs";
import { attestedNativeSteps, readAttestation } from "./lib/native-build-attestation.mjs";
import { isIgnoredUntracked } from "./lib/untracked-ignore.mjs";
import { readStepReports } from "./lib/preflight-verdict.mjs";
// The proof/step roster a green run COVERS, and the per-proof source-fingerprint
// derivation, read through the SAME functions the binding gate and the readiness
// figure use — one reading, so the roster and digests the evidence records cannot
// drift apart from what those two gates require and recompute.
import {
  liveSelfSkipping,
  registeredProofs,
  registeredSteps,
  proofScriptFiles,
  workspacePackageDirs,
  proofSourceDigest,
  stepSourceDigest,
} from "./check-launch-proof-bindings.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const contractPath = resolve(
  repoRoot,
  "lib/integrations/src/integrations/macos-posture/contract/posture-report.contract.json",
);
const requireMcp = process.argv.includes("--require-mcp");
const emitEvidence = process.argv.includes("--emit-evidence");
// Same derivation preflight uses, from the same module, so the evidence cannot
// claim a coverage the run did not have. Computed here rather than parsed out of
// preflight's stdout: a text scrape would silently start lying the day the wording
// changes, and this file's whole job is to not do that.
const preflightNative = nativeBuildExclusion(repoRoot);
// --vm-native-build (Mac): when this machine cannot build natively, run the two native-build
// steps inside the amd64 Linux VM (scripts/mac/linux-web-build.sh --e2e --attest) and let the
// emit step record them from the attestation — bound to THIS tree's HEAD and a clean working
// tree, or not at all (scripts/lib/native-build-attestation.mjs). A VM failure never aborts the
// run: the steps simply stay excluded, and the note says why.
//
// ORDER (2026-11-24): the VM runs AFTER preflight and breadth, never before. It is started with
// 12 GB (`-m 12g`); run first, it pushed the rest of the Mac — the local model included — into
// swap, and preflight's timing benches then measured a host paging all of it back in. The
// `evidence` run of 2026-11-23T23:31Z went VM → preflight and its throughput bench came back
// INCONCLUSIVE (host-starved) after 2097 s, the third such run that day. The attestation is
// only read at the emit step, so nothing earlier needs it. And when preflight, breadth or the
// MCP half is not green, no evidence can be minted, so the VM is not started at all.
const vmNativeBuild = process.argv.includes("--vm-native-build");

// An EXPLICIT SIGNALGRID_MCP_PATH must lie inside THIS checkout (#425). A copy from another
// checkout may ignore the SIGNALGRID_CONTRACT_PATH set below and test its own contract, so its
// green says nothing about this one. Both paths are resolved through symlinks first. A path that
// cannot be resolved is judged as it is written, and the pyproject.toml check still refuses it.
// Asked before the lease and the gates: a wrong path fails at once, not after the whole suite.
const explicitMcp = process.env.SIGNALGRID_MCP_PATH?.trim();
const realOrWritten = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};
if (explicitMcp) {
  const fromRoot = relative(realOrWritten(repoRoot), realOrWritten(explicitMcp));
  if (fromRoot === ".." || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) {
    console.error(
      [
        "\n=== signalgrid-mcp ===",
        `SIGNALGRID_MCP_PATH is set to '${explicitMcp}', which is outside this checkout`,
        `(${repoRoot}). Its contract test may read another checkout's contract, so it cannot`,
        "verify this one. Nothing was run. Unset SIGNALGRID_MCP_PATH to use the in-tree",
        "native/macos/signalgrid-mcp, or run verify:all in the checkout that holds that path.",
      ].join("\n"),
    );
    process.exit(1);
  }
}

ensureCloudQualificationLease();
let attestationPath = process.env.SIGNALGRID_NATIVE_BUILD_ATTESTATION || null;
let vmNativeBuildNote = null;
function runVmNativeBuild() {
  if (vmNativeBuild && preflightNative.excluded) {
    const tmp = resolve(process.env.TMPDIR || "/tmp", `signalgrid-native-build-attestation-${process.pid}.json`);
    console.log(`\n=== Native build in the Linux VM (--vm-native-build): ${preflightNative.target} cannot build natively; running build + Browser E2E in Apple container ===`);
    const r = spawnSync("bash", [resolve(repoRoot, "scripts/mac/linux-web-build.sh"), "--e2e", "--attest", tmp], { cwd: repoRoot, stdio: "inherit" });
    if (r.status === 0) attestationPath = tmp;
    else vmNativeBuildNote = `linux-web-build.sh --e2e exited ${r.status ?? r.signal} — the native-build steps stay EXCLUDED (nothing attested)`;
    console.log(vmNativeBuildNote ?? `VM run passed; attestation at ${tmp}`);
  } else if (vmNativeBuild) {
    vmNativeBuildNote = "--vm-native-build ignored: this platform builds natively, so the steps ran in preflight itself";
  }
}

/** Are we on a hosted CI runner? Checked because the darwin test alone does NOT
 *  exclude a cloud sandbox — a GitHub macOS runner passes it. `CI` is set by every
 *  major provider; `GITHUB_ACTIONS` is belt-and-braces for this repo's own workflows.
 *  Deliberately NOT overridable: an override would be the lie with extra steps, which
 *  is the same reason the platform check has no override either. */
const IN_CI = process.env.CI === "true" || process.env.CI === "1" || !!process.env.GITHUB_ACTIONS;

function run(label, cmd, args, opts = {}) {
  console.log(`\n=== ${label} ===\n$ ${cmd} ${args.join(" ")}`);
  const r = spawnSync(cmd, args, { stdio: "inherit", ...opts });
  return r.status === 0;
}

// 1) Review-Hub gate: the per-push preflight PLUS the breadth lane. Since the
// 2026-08-11 lane split (plan §11.4 step 4) preflight alone is the launch
// surface only; "verify:all" keeps meaning ALL, so it runs both.
// Invoke the package aliases' actual Node targets directly: pnpm's intermediate
// process does not forward FD 9. Only these children receive the verified lease.
const rhOk = run("Review-Hub preflight", process.execPath, [resolve(repoRoot, "scripts/preflight.mjs")], { cwd: repoRoot, stdio: qualificationStdio() });
const breadthOk = run("Review-Hub breadth lane (deferred families + doctrine docs)", process.execPath, [resolve(repoRoot, "scripts/verify-breadth.mjs")], { cwd: repoRoot, stdio: qualificationStdio() });

// 2) Locate the signalgrid-mcp checkout (repos stay separate). An EXPLICIT
// SIGNALGRID_MCP_PATH is AUTHORITATIVE: if it's set (and inside this checkout, checked
// at the top) we use exactly that and fail if it isn't a valid MCP checkout, rather than silently falling through to a sibling
// clone (which could be the wrong branch and validate nothing the caller selected).
const isMcpCheckout = (p) => Boolean(p) && existsSync(resolve(p, "pyproject.toml"));
const siblingCandidates = [
  resolve(repoRoot, "native/macos/signalgrid-mcp"),
  resolve(repoRoot, "../signalgrid-mcp"),
  resolve(repoRoot, "signalgrid-mcp"),
  "/workspace/signalgrid-mcp",
];

let mcpRan = false;
let mcpOk = true;
let mcpPath;
let explicitPathError = false;

if (explicitMcp) {
  if (isMcpCheckout(explicitMcp)) {
    mcpPath = explicitMcp;
  } else {
    // The caller named a path explicitly — honor it. Do NOT fall back to a sibling
    // clone (which might be a different branch); an explicit-but-invalid path is a
    // failure, so the contract check can't silently validate the wrong checkout.
    explicitPathError = true;
    console.log(
      [
        "\n=== signalgrid-mcp ===",
        `SIGNALGRID_MCP_PATH is set to '${explicitMcp}', but that is not a signalgrid-mcp`,
        "checkout (no pyproject.toml). Refusing to fall back to another clone — fix the",
        "path or unset SIGNALGRID_MCP_PATH to auto-discover a sibling clone.",
      ].join("\n"),
    );
    mcpOk = false;
    mcpRan = true;
  }
} else {
  mcpPath = siblingCandidates.find(isMcpCheckout);
}

if (!explicitPathError && !mcpPath) {
  console.log(
    [
      "\n=== signalgrid-mcp ===",
      "signalgrid-mcp checkout not found. Looked in:",
      ...siblingCandidates.map((c) => `  - ${c}`),
      "Restore the in-tree native/macos/signalgrid-mcp, or clone it as a sibling:",
      "  git clone https://github.com/DanFashauer/signalgrid-mcp.git ../signalgrid-mcp",
      requireMcp ? "(--require-mcp set → treating this as a failure)" : "(continuing with the Review-Hub side only)",
    ].join("\n"),
  );
  if (requireMcp) mcpOk = false;
} else if (mcpPath) {
  // verify:all exists to PREVENT contract drift — running the rest of the suite and
  // reporting PASS while the producer-side contract test never executed would defeat
  // the point. A missing contract test means the checkout predates it (or is on an
  // older branch): that is a failure, not a pass.
  const contractTest = resolve(mcpPath, "tests/test_posture_contract.py");
  if (!existsSync(contractTest)) {
    console.log(
      [
        `\nsignalgrid-mcp found at ${mcpPath}, but its posture-report contract test is MISSING:`,
        `  ${contractTest}`,
        "This checkout predates the cross-repo contract (or is on an older branch), so the",
        "producer side cannot be verified. Refusing to report PASS without it.",
        `  git -C ${mcpPath} pull    # update to a main that includes the contract test`,
      ].join("\n"),
    );
    mcpOk = false;
    mcpRan = true;
  } else {
    // Prefer the repo's own venv python (verify.sh sets it up); fall back to python3.
    const venvPy = resolve(mcpPath, ".venv/bin/python");
    const py = existsSync(venvPy) ? venvPy : "python3";
    console.log(`\nsignalgrid-mcp found at ${mcpPath} (python: ${py})`);
    mcpOk = run("signalgrid-mcp pytest (+ posture-report contract)", py, ["-m", "pytest", "-q"], {
      cwd: mcpPath,
      env: { ...process.env, SIGNALGRID_CONTRACT_PATH: contractPath },
    });
    mcpRan = true;
    if (!mcpOk) {
      console.log("  (if this is a missing-pytest error, run the MCP repo's ./verify.sh once to set up its venv)");
    }
  }
}

// 2b) Derive the documented signalgrid-mcp tool count instead of trusting it.
//
// docs/API_ACCESS_AND_CONNECTORS.md quoted "18 tools, 30 tests" for a repo that
// lives somewhere else. Nothing checked it, so nothing caught it drifting to 22.
// This is the ONLY place the two repos meet, so this is where the number gets
// checked — against the checkout, not against memory.
//
// WHAT IT DOES NOT DO. It cannot run without a checkout, and a missing checkout is
// NOT a pass: the summary reports UNVERIFIED, because "we did not look" and "we
// looked and it was right" are different findings. Same law as proof:absent-collection.
const DOC_WITH_COUNT = "docs/API_ACCESS_AND_CONNECTORS.md";
let toolCountStatus = "UNVERIFIED (no signalgrid-mcp checkout)";

if (mcpPath) {
  // Tools are FastMCP-decorated functions under src/signalgrid_mcp/tools/. Count the
  // decorators in that directory only — the checkout's .venv vendors FastMCP's own
  // test fixtures, which carry the same decorator and would inflate a naive count.
  const toolsDir = resolve(mcpPath, "src/signalgrid_mcp/tools");
  const DECORATOR = /^\s*@(?:mcp|server|app)\.tool\b/gm;
  let derived = 0;
  try {
    for (const entry of readdirSync(toolsDir)) {
      if (!entry.endsWith(".py")) continue;
      derived += (readFileSync(resolve(toolsDir, entry), "utf8").match(DECORATOR) ?? []).length;
    }
  } catch {
    derived = 0;
  }

  if (derived === 0) {
    // Zero means the layout moved, not that the server lost its tools.
    console.log(`\n✗ derived 0 tools from ${toolsDir} — the deriver is stale, not the MCP empty.`);
    toolCountStatus = "FAIL (deriver found no tools)";
    mcpOk = false;
  } else {
    const docText = readFileSync(resolve(repoRoot, DOC_WITH_COUNT), "utf8");
    const claimed = docText.match(/\*\*(\d+)\s+tools\*\*/);
    if (!claimed) {
      console.log(`\n✗ ${DOC_WITH_COUNT} no longer states a "**N tools**" figure — this check cannot bind.`);
      toolCountStatus = "FAIL (no claim found to check)";
      mcpOk = false;
    } else if (Number(claimed[1]) !== derived) {
      console.log(
        [
          `\n✗ signalgrid-mcp tool count DRIFTED.`,
          `    ${DOC_WITH_COUNT} says: ${claimed[1]}`,
          `    ${toolsDir} has:  ${derived}`,
          "  Update the doc to the derived number — it is the one that was measured.",
        ].join("\n"),
      );
      toolCountStatus = `FAIL (doc ${claimed[1]} vs derived ${derived})`;
      mcpOk = false;
    } else {
      toolCountStatus = `PASS (${derived} tools, derived and matching the doc)`;
    }
  }
}

// 3) Unified summary.
console.log("\n=== verify:all summary ===");
console.log(`  mcp tool count:       ${toolCountStatus}`);
console.log(`  Review-Hub preflight: ${rhOk ? "PASS" : "FAIL"}`);
console.log(`  Review-Hub breadth:   ${breadthOk ? "PASS" : "FAIL"}`);
console.log(`  signalgrid-mcp:       ${mcpRan ? (mcpOk ? "PASS" : "FAIL") : "SKIPPED (not found)"}`);
console.log(`  shared contract:      ${contractPath}`);
if (!rhOk || !breadthOk || !mcpOk) process.exitCode = 1;

// 3b) The VM half, only now (see ORDER above) and only when the rest is green.
if (rhOk && breadthOk && mcpOk) runVmNativeBuild();
else if (vmNativeBuild && preflightNative.excluded) {
  vmNativeBuildNote = "VM native build not started: preflight, breadth or the MCP half is not green, so no evidence can be minted from this run";
  console.log(`\n${vmNativeBuildNote}`);
}

// 4) Optional live-evidence emission (see header). Gated HARD on a fully-green
// run of BOTH halves: reviewHubPass AND mcpCheckoutFound AND mcpPass — a skipped
// MCP side is not a passing one, so a sandbox without the checkout can never
// fabricate a "real Mac run".
if (emitEvidence) {
  const mcpCheckoutFound = Boolean(mcpPath);
  const fullyGreen = rhOk && breadthOk && mcpCheckoutFound && mcpRan && mcpOk;
  // GREEN-NESS IS NOT HARDWARE. The first dry run of the live-sync bot caught a
  // sandbox-minted evidence file claiming a "real Mac run": a Linux container
  // holding an MCP checkout passed both halves and emitted. Evidence exists to
  // record the OWNER'S REAL MACHINE, so emission requires a condition a cloud
  // sandbox cannot satisfy by accident: the process must actually be running on
  // macOS. There is no override flag on purpose — an override would be the lie
  // with extra steps.
  if (IN_CI) {
    // THE HOLE IN THE CHECK ABOVE. Its stated intent is "a condition a cloud sandbox
    // cannot satisfy by accident" — but a GitHub Actions macOS runner IS a cloud
    // sandbox running macOS, and this repo already uses one (.github/workflows/
    // ios-ci.yml, runs-on: macos-latest). A hosted runner would therefore have
    // satisfied the darwin check and minted a file asserting the owner's real machine
    // ran it. Nothing about that evidence would have been true, and nothing would have
    // said so.
    //
    // A hosted runner is a throwaway VM: not MDM-enrolled, not the managed device
    // whose posture the macos-posture connector exists to read. Under this repo's
    // platform-honesty rule it cannot stand in for real hardware any more than a
    // simulator can. So CI runs the suite — which is genuinely useful, and proves the
    // gates pass on macOS — and does NOT mint live evidence. Refusal, not a label:
    // an `environment: "ci"` field would sit in a file whose name and purpose still
    // say "the owner's Mac", and a skimming reader would take the filename over the
    // field.
    console.error(
      [
        "\n--emit-evidence: REFUSED — running on a CI runner (macOS or not).",
        "  A hosted macOS runner satisfies the platform check above while being exactly the",
        "  cloud sandbox that check was written to exclude: a throwaway VM, not MDM-enrolled,",
        "  not the managed Mac whose posture this evidence claims to describe.",
        "  CI running the suite is a rehearsal and reports as one. Evidence is minted only by",
        "  a real machine: run `pnpm run verify:all --emit-evidence` locally.",
      ].join("\n"),
    );
    process.exitCode = 1;
  } else if (process.platform !== "darwin") {
    console.error(
      [
        "\n--emit-evidence: REFUSED — this process is not running on macOS (platform=" + process.platform + ").",
        "  Live evidence records the owner's real Mac running both halves against the shared",
        "  contract. A green run in a cloud sandbox is a rehearsal, not evidence, and a",
        "  fabricated 'real Mac run' is exactly what the live-sync loop exists to prevent.",
      ].join("\n"),
    );
    process.exitCode = 1;
  } else
  if (!fullyGreen) {
    console.log(
      [
        "\n--emit-evidence: NOT emitting live evidence — the run was not fully green on both halves.",
        `  reviewHubPass=${rhOk} mcpCheckoutFound=${mcpCheckoutFound} mcpRan=${mcpRan} mcpPass=${mcpRan ? mcpOk : "n/a"}`,
        "  Evidence records a real machine running the Review-Hub gate AND the signalgrid-mcp",
        "  pytest against the shared contract; a skip or a failure must never mint it.",
      ].join("\n"),
    );
  } else {
    const manifestPath = resolve(repoRoot, "artifacts/sync/live-sync-manifest.json");
    let manifest = null;
    try {
      manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch {
      manifest = null;
    }
    const contractSha = createHash("sha256").update(readFileSync(contractPath)).digest("hex");
    if (!manifest?.fingerprint || !manifest?.body) {
      console.error(
        "\n--emit-evidence: committed artifacts/sync/live-sync-manifest.json is missing or unreadable." +
          "\n  Run: node scripts/generate-sync-manifest.mjs   (and commit it) before emitting evidence.",
      );
      process.exitCode = 1;
    } else if (manifest.body?.contract?.sha256 !== contractSha) {
      console.error(
        "\n--emit-evidence: the committed manifest's contract sha256 does not match the contract file on disk —" +
          "\n  the manifest is stale. Run: node scripts/generate-sync-manifest.mjs, commit it, and re-run.",
      );
      process.exitCode = 1;
    } else {
      // Which signalgrid-mcp code actually produced the passing run. Without this
      // the evidence says only "mcpPass: true", so a mint from an unmerged branch,
      // an old checkout, or a dirty tree is indistinguishable from one against
      // published main — and unverifiable evidence is not evidence. Recorded, not
      // enforced: a legitimate mint from a branch is fine as long as it SAYS so.
      const mcpGit = (args) => {
        const r = spawnSync("git", args, { cwd: mcpPath, encoding: "utf8" });
        return r.status === 0 ? r.stdout.trim() : null;
      };
      const mcpCommit = mcpGit(["rev-parse", "HEAD"]);
      const mcpStatus = mcpGit(["status", "--porcelain"]);
      // THIS repo's own HEAD at mint time — recorded on every `proofs.passed` entry
      // for AUDIT ONLY (finding, 2026-09-12): never compared when the readiness
      // figure decides whether a record is current, because a docs-only commit
      // after a mint (which moves reviewHubCommit but touches neither the
      // manifest fingerprint nor any proof's sourceDigest) must not zero the
      // ratio. `sourceDigest` is the field that actually gates currency.
      const reviewHubGit = (args) => {
        const r = spawnSync("git", args, { cwd: repoRoot, encoding: "utf8" });
        return r.status === 0 ? r.stdout.trim() : null;
      };
      const reviewHubCommit = reviewHubGit(["rev-parse", "HEAD"]);
      // Native-build attestation: the steps the VM ran on THIS tree, if any. Bound fail-closed
      // (schema, status, sha, clean at launch, clean now); anything else attests nothing.
      const reviewHubStatus = reviewHubGit(["status", "--porcelain"]);
      const reviewHubClean = reviewHubStatus === null ? false : reviewHubStatus.trim() === "";
      const nativeStepNames = [...registeredSteps(readFileSync(resolve(repoRoot, "scripts/preflight.mjs"), "utf8"))].filter(([, i]) => i.needsNativeBuild).map(([n]) => n);
      const attRead = attestationPath ? readAttestation(attestationPath) : { attestation: null, error: null };
      const nativeAttest = preflightNative.excluded
        ? attestedNativeSteps(attRead.attestation, { reviewHubCommit, reviewHubClean, registered: nativeStepNames })
        : { attested: [], excluded: [], reason: null };
      const attestedSet = new Set(nativeAttest.attested);
      if (preflightNative.excluded) console.log(`native-build attestation: ${nativeAttest.attested.length ? nativeAttest.attested.join(" + ") + " attested from the VM run" : "none"}${nativeAttest.reason ? ` (${nativeAttest.reason})` : ""}${attRead.error ? ` (${attRead.error})` : ""}`);
      // Split the checkout's dirtiness HONESTLY. The earlier form dropped every
      // untracked (`??`) entry, so an untracked test or module — which pytest can
      // still collect and run — left mcpDirty:false, attributing the pass to a
      // commit that cannot reproduce it (adversarial-review finding). Only KNOWN
      // generated/scratch paths are ignored; any other untracked path is source
      // that could change the outcome, so it counts toward dirtiness and is also
      // surfaced on its own so a reader can see exactly what was present.
      // IGNORED_UNTRACKED lives in scripts/lib/untracked-ignore.mjs (testable). No lockfile arm:
      // an untracked uv.lock / poetry.lock changes the resolved deps, so it counts as source.
      const statusLines = mcpStatus === null ? null : mcpStatus.split("\n").filter(Boolean);
      const trackedModified = statusLines === null ? null : statusLines.filter((l) => !l.startsWith("??")).length;
      const untrackedSource = statusLines === null ? null
        : statusLines.filter((l) => l.startsWith("??") && !isIgnoredUntracked(l.slice(3))).length;
      // Public-safe by construction: fingerprints, booleans, and counts only.
      const evidence = {
        schema: "signalgrid-live-evidence/v1",
        manifestFingerprint: manifest.fingerprint,
        manifestVersion: manifest.manifestVersion,
        platform: process.platform,
        // WHEN this evidence was minted, from the wall clock at mint time. Provenance,
        // not a decision path. Until this field existed the artifact carried no time at
        // all (ROLE_LENS_REVIEW 2026-08-21: "13 keys, none temporal"), so its only age
        // was its git commit date — which a SHALLOW clone reports as the clone boundary,
        // not the mint. The cloud lane mis-aged this file twice that way. The readiness
        // figure now prefers this field and falls back to git only when it is absent.
        mintedAt: new Date().toISOString(),
        // WHAT THE PREFLIGHT ACTUALLY RAN. On macOS the workspace strips the native
        // binaries the web build needs, so `Build (all packages)` and the browser
        // E2E do not run — they are absent, not passed. Recording it here is the
        // whole reason that skip is allowed to exist: a reader must be able to see
        // that this evidence does NOT attest to the web bundle building. Null-safe:
        // on linux-x64 nothing is excluded and this reads {excluded:false, steps:[]}.
        preflightCoverage: {
          nativeBuildExcluded: preflightNative.excluded,
          target: preflightNative.target,
          stepsNotRun: preflightNative.excluded ? nativeStepNames.filter((n) => !attestedSet.has(n)) : [],
          reason: preflightNative.reason,
          // When the Mac ran the native-build steps inside the amd64 Linux VM on THIS tree, the
          // attestation that stands for them — bound to the HEAD sha, clean at launch and at mint.
          nativeBuildAttestation: attestedSet.size > 0
            ? { steps: nativeAttest.attested, treeSha: attRead.attestation.treeSha, ranAt: attRead.attestation.ranAt ?? null, runner: attRead.attestation.runner ?? null }
            : null,
          vmNativeBuildNote,
        },
        reviewHubPass: true,
        mcpPass: true,
        mcpCheckoutFound: true,
        mcpCommit,
        // Dirty if the tree has tracked modifications OR untracked SOURCE that the
        // recorded commit cannot reproduce. Known scratch (venvs, caches, build
        // dirs) is excluded; lockfiles are NOT — see scripts/lib/untracked-ignore.mjs — and the untracked
        // source count is reported separately so the claim is auditable, not
        // asserted.
        mcpDirty: statusLines === null ? null : (trackedModified > 0 || untrackedSource > 0),
        mcpTrackedModified: trackedModified,
        mcpUntrackedSource: untrackedSource,
        contractSha,
        summary: {
          signalKinds: manifest.body.signalKinds?.length ?? 0,
          signalCategories: manifest.body.signalCategories?.length ?? 0,
          taskExceptionReasonCodes: manifest.body.taskExceptionReasonCodes?.length ?? 0,
          handoffSimRefusalCodes: manifest.body.handoffSimRefusalCodes?.length ?? 0,
          mcpTools: manifest.body.mcpTools?.length ?? 0,
          proofsDocumented: Object.keys(manifest.body.proofCounts ?? {}).length,
        },
        // Which proofs and non-proof preflight STEPS this green run COVERED, from
        // the lane files as they stood when the run happened (comment-stripped,
        // run position only). Both lanes are required green above (`fullyGreen`),
        // so every registered proof/step passed — EXCEPT a proof that skips
        // itself when an env var is unset (a green run cannot distinguish that
        // from a pass; listed, never counted) or a step this machine's toolchain
        // structurally excludes, or a diagnostic declaration that can report
        // without verifying (listed in `stepsExcluded`, never counted either).
        proofs: (() => {
          const selfSkipping = liveSelfSkipping(repoRoot);
          const preflightStepsReg = registeredSteps(readFileSync(resolve(repoRoot, "scripts/preflight.mjs"), "utf8"));
          // Metadata only: executes no gate and starts no qualification. Derive the
          // diagnostic declarations from the same runtime STEPS objects, not source regex.
          const stepListing = spawnSync(process.execPath, [resolve(repoRoot, "scripts/preflight.mjs"), "--list-steps"], { cwd: repoRoot, encoding: "utf8", timeout: 60_000, killSignal: "SIGKILL", maxBuffer: 4 * 1024 * 1024 });
          if (stepListing.status !== 0) throw new Error("preflight evidence: cannot read step metadata");
          const stepReports = readStepReports(stepListing.stdout, preflightStepsReg);
          const diagnosticProofs = new Set([...stepReports.values()].filter((row) => row.reportOnly || row.selfSkipsWithout).flatMap((row) => [...registeredProofs(`{ cmd: ${JSON.stringify(row.cmd)} }`)]));
          const registered = new Set([
            ...registeredProofs(readFileSync(resolve(repoRoot, "scripts/preflight.mjs"), "utf8")),
            ...registeredProofs(readFileSync(resolve(repoRoot, "scripts/verify-breadth.mjs"), "utf8")),
          ]);
          const rootScripts = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8")).scripts ?? {};
          const subScripts = JSON.parse(readFileSync(resolve(repoRoot, "scripts/package.json"), "utf8")).scripts ?? {};
          const files = proofScriptFiles(repoRoot, rootScripts, subScripts);
          const pkgDirs = workspacePackageDirs(repoRoot);
          const passed = {};
          for (const name of [...registered].sort()) {
            if (selfSkipping.has(name) || diagnosticProofs.has(name)) continue;
            const relPath = files.get(name);
            // A proof this cannot resolve to a file still passed (the run was
            // green), but its currency can never be VERIFIED against source —
            // sourceDigest null, so the readiness figure's stricter match (which
            // requires a string equal to what it recomputes) reads it as not
            // current rather than inventing a digest.
            const sourceDigest = relPath ? proofSourceDigest(repoRoot, relPath, pkgDirs) : null;
            passed[name] = { status: "passed", manifestFingerprint: manifest.fingerprint, reviewHubCommit, sourceDigest };
          }
          const steps = {};
          const stepsExcluded = [];
          for (const [name, info] of preflightStepsReg) {
            // Diagnostic and self-skipping declarations cannot be certified by
            // an aggregate exit0, even when they also have a native attestation.
            if (info.selfSkipsWithout || stepReports.get(name).selfSkipsWithout || stepReports.get(name).reportOnly) { stepsExcluded.push(name); continue; }
            if (info.needsNativeBuild && preflightNative.excluded) {
              if (!attestedSet.has(name)) { stepsExcluded.push(name); continue; }
              steps[name] = { status: "passed", manifestFingerprint: manifest.fingerprint, sourceDigest: stepSourceDigest(repoRoot, name, pkgDirs), attestedBy: "native-build-attestation/v1 (Linux VM on this tree)" };
              continue;
            }
            steps[name] = { status: "passed", manifestFingerprint: manifest.fingerprint, sourceDigest: stepSourceDigest(repoRoot, name, pkgDirs) };
          }
          return {
            recordedFrom: "scripts/preflight.mjs + scripts/verify-breadth.mjs STEPS at mint time; both lanes green; diagnostic declarations excluded",
            passed,
            notRecorded: [...registered].filter((n) => selfSkipping.has(n) || diagnosticProofs.has(n)).sort(),
            steps,
            stepsExcluded: stepsExcluded.sort(),
          };
        })(),
      };
      // Refuse to emit evidence the reader cannot verify. If EITHER MCP git query
      // failed — e.g. SIGNALGRID_MCP_PATH points at a source export (pyproject.toml
      // but no .git), which pytest can still pass — then mcpCommit is null and the
      // evidence cannot identify OR reproduce the MCP code that passed, defeating
      // the attribution the rest of this block exists to provide. Same logic for
      // reviewHubCommit: a null value means THIS repo's own git query failed, which
      // should not happen in a real checkout but must never mint an audit trail
      // that silently reads null as if it were a value. "Recorded, not enforced"
      // covers a branch mint (commit known, tree dirty); it does NOT cover a
      // checkout with no commit at all. Fail closed rather than publish
      // unverifiable evidence. (Review finding.)
      if (mcpCommit === null || mcpStatus === null || reviewHubCommit === null) {
        console.error(
          `\n--emit-evidence: ${reviewHubCommit === null ? "this Review-Hub checkout" : `the signalgrid-mcp checkout at ${mcpPath}`} ` +
            `is not a git repository (git rev-parse/status failed), so the evidence cannot identify or ` +
            `reproduce the code that passed. Refusing to emit unverifiable evidence.`,
        );
        process.exitCode = 1;
      } else {
        const evidenceDir = resolve(repoRoot, "artifacts/live-evidence");
        mkdirSync(evidenceDir, { recursive: true });
        const evidencePath = resolve(evidenceDir, "mac-run.json");
        writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`);
        console.log(`\n--emit-evidence: wrote ${evidencePath} (manifestFingerprint=${manifest.fingerprint.slice(0, 12)}…).`);
        console.log("  Commit artifacts/live-evidence/ to publish the run as repo evidence.");
      }
    }
  }
}
