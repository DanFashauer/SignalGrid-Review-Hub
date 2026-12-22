import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { scratchGit, scratchGitEnv, scratchGitOk } from "./scratch-git.mjs";

const workflow = parse(readFileSync(new URL("../../.github/workflows/supply-chain.yml", import.meta.url), "utf8"));
const producer = workflow.jobs.sbom;
const sync = workflow.jobs["sbom-sync"];
const repository = "Example/Review-Hub";
const sbomFile = "artifacts/sbom/cyclonedx.json";
const refreshed = '{"bomFormat":"CycloneDX","version":2}\n';
const branch = "dependabot/npm_and_yarn/fixture";
const target = `refs/heads/${branch}`;
const gitConfig = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const sourceStep = producer.steps.find((step) => step.id === "source");
const verifyCheckout = producer.steps.find((step) => step.name === "Verify the checked-out source");
const recordDigest = producer.steps.find((step) => step.id === "sbom-digest");
const verifyArtifact = sync.steps.find((step) => step.name === "Verify the artifact source");
const commitArtifact = sync.steps.find((step) => step.name === "Commit the refreshed SBOM");
const git = (cwd, args) => scratchGitOk(cwd, args, { env: gitConfig });

function run(step, cwd, env) {
  return spawnSync("bash", ["-c", step.run], {
    cwd, env: scratchGitEnv(process.env, { ...gitConfig, ...env }), encoding: "utf8", timeout: 10000,
  });
}

function temp(t) {
  const root = mkdtempSync(join(tmpdir(), "sbom-provenance-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function checkoutFixture(t) {
  const root = temp(t);
  const checkout = join(root, "checkout");
  mkdirSync(checkout);
  git(checkout, ["init", "-q"]);
  mkdirSync(join(checkout, dirname(sbomFile)), { recursive: true });
  writeFileSync(join(checkout, sbomFile), '{"bomFormat":"CycloneDX","version":1}\n');
  git(checkout, ["add", "."]);
  git(checkout, ["commit", "-qm", "Base SBOM"]);
  const initial = git(checkout, ["rev-parse", "HEAD"]);
  git(checkout, ["commit", "--allow-empty", "-qm", "Pinned PR head"]);
  const head = git(checkout, ["rev-parse", "HEAD"]);
  return { root, checkout, initial, head };
}

test("the read-only job passes exact repository and commit to checkout, and sync takes only the same-run artifact ID", () => {
  assert.deepEqual(producer.permissions, { contents: "read" });
  assert.deepEqual(producer.steps.find((step) => step.uses?.startsWith("actions/checkout@")).with, {
    repository: "${{ steps.source.outputs.repository }}",
    ref: "${{ steps.source.outputs.sha }}",
    "persist-credentials": false,
  });
  assert.deepEqual(sync.permissions, { contents: "write" });
  assert.match(sync.if, /github\.event\.pull_request\.user\.login == 'dependabot\[bot\]'/);
  assert.match(sync.if, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
  assert.equal(producer.outputs.artifact_id, "${{ steps.sbom-upload.outputs.artifact-id }}");
  assert.deepEqual(sync.steps.find((step) => step.uses?.startsWith("actions/download-artifact@")).with, {
    "artifact-ids": "${{ needs.sbom.outputs.artifact_id }}",
    "digest-mismatch": "error",
    path: "${{ runner.temp }}/cyclonedx-sbom",
  });
});

test("source selection is independent of PR branch names and refuses incomplete PR identity", (t) => {
  const root = temp(t);
  const output = join(root, "out");
  const env = { GITHUB_OUTPUT: output, GITHUB_REPOSITORY: repository, GITHUB_SHA: "a".repeat(40) };
  for (const [event, sourceRepo, ref] of [
    ["pull_request", "Contributor/Review-Hub", "SignalGrid_Alpha"],
    ["pull_request", "Contributor/Review-Hub", "topic"],
    ["pull_request", repository, "topic"],
    ["push", repository, ""],
    ["schedule", repository, ""],
    ["workflow_dispatch", repository, ""],
  ]) {
    writeFileSync(output, "");
    const prSha = "b".repeat(40);
    const result = run(sourceStep, root, {
      ...env, GITHUB_EVENT_NAME: event, PR_REPOSITORY: sourceRepo, PR_SHA: prSha, GITHUB_HEAD_REF: ref,
    });
    assert.equal(result.status, 0, result.stderr);
    const expectedSha = event === "pull_request" ? prSha : env.GITHUB_SHA;
    assert.equal(readFileSync(output, "utf8"), `repository=${sourceRepo}\nsha=${expectedSha}\n`);
  }
  for (const [sourceRepo, sha] of [["", "b".repeat(40)], [repository, "refs/heads/main"]]) {
    const result = run(sourceStep, root, { ...env, GITHUB_EVENT_NAME: "pull_request", PR_REPOSITORY: sourceRepo, PR_SHA: sha });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /missing or invalid/);
  }
});

test("checkout verification refuses a different repository or a different commit", (t) => {
  const { checkout, initial, head } = checkoutFixture(t);
  git(checkout, ["remote", "add", "origin", `https://github.com/${repository}`]);
  const env = { GITHUB_SERVER_URL: "https://github.com", SBOM_REPOSITORY: repository, SBOM_SOURCE_SHA: head };
  assert.equal(run(verifyCheckout, checkout, env).status, 0);
  assert.equal(run(verifyCheckout, checkout, { ...env, SBOM_REPOSITORY: "Contributor/Review-Hub" }).status, 1);
  assert.equal(run(verifyCheckout, checkout, { ...env, SBOM_SOURCE_SHA: initial }).status, 1);
});

test("sync validates the producer's repository, head, artifact ID and digest before checkout", (t) => {
  const root = temp(t);
  const head = "b".repeat(40);
  const env = {
    GITHUB_REPOSITORY: repository, EXPECTED_HEAD: head, SOURCE_REPOSITORY: repository,
    SOURCE_SHA: head, ARTIFACT_ID: "123", SBOM_SHA256: "f".repeat(64),
  };
  assert.equal(run(verifyArtifact, root, env).status, 0);
  for (const change of [{ SOURCE_REPOSITORY: "Other/Hub" }, { SOURCE_SHA: "a".repeat(40) }, { ARTIFACT_ID: "" }, { SBOM_SHA256: "unknown" }]) {
    assert.equal(run(verifyArtifact, root, { ...env, ...change }).status, 1);
  }
});

test("the producer records the generated bytes only under the selected HEAD", (t) => {
  const { root, checkout, initial, head } = checkoutFixture(t);
  const output = join(root, "out");
  writeFileSync(join(checkout, sbomFile), refreshed);
  assert.equal(run(recordDigest, checkout, { GITHUB_OUTPUT: output, SBOM_SOURCE_SHA: head }).status, 0);
  assert.equal(readFileSync(output, "utf8"), `sha256=${createHash("sha256").update(refreshed).digest("hex")}\n`);
  assert.equal(run(recordDigest, checkout, { GITHUB_OUTPUT: output, SBOM_SOURCE_SHA: initial }).status, 1);
});

test("the sync step fast-forwards the pinned branch and rejects altered artifacts or changed branch tips", async (t) => {
  for (const scenario of ["matching", "digest mismatch", "advanced", "rewound", "deleted"]) {
    await t.test(scenario, (st) => {
      const { root, checkout, initial, head } = checkoutFixture(st);
      const remote = join(root, "origin");
      git(root, ["init", "--bare", "-q", remote]);
      git(checkout, ["remote", "add", "origin", remote]);
      git(checkout, ["push", "-q", "origin", `HEAD:${target}`]);
      let expectedRemote = head;
      if (scenario === "advanced") {
        git(checkout, ["commit", "--allow-empty", "-qm", "Branch advanced"]);
        git(checkout, ["push", "-q", "origin", `HEAD:${target}`]);
        expectedRemote = git(checkout, ["rev-parse", "HEAD"]);
      } else if (scenario === "rewound") {
        git(remote, ["update-ref", target, initial]);
        expectedRemote = initial;
      } else if (scenario === "deleted") {
        git(remote, ["update-ref", "-d", target]);
      }
      git(checkout, ["switch", "-q", "--detach", head]);
      mkdirSync(join(root, "cyclonedx-sbom"));
      writeFileSync(join(root, "cyclonedx-sbom", "cyclonedx.json"), scenario === "digest mismatch" ? "{}\n" : refreshed);
      const result = run(commitArtifact, checkout, {
        RUNNER_TEMP: root, GITHUB_HEAD_REF: branch, SOURCE_SHA: head,
        SBOM_SHA256: createHash("sha256").update(refreshed).digest("hex"),
      });
      if (scenario === "matching") {
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.equal(git(remote, ["rev-parse", `${target}^`]), head);
        assert.equal(git(remote, ["diff", "--name-only", head, target]), sbomFile);
        assert.equal(git(remote, ["show", `${target}:${sbomFile}`]), refreshed.trimEnd());
      } else {
        assert.equal(result.status, 1, result.stdout + result.stderr);
        if (scenario === "deleted") assert.equal(scratchGit(remote, ["show-ref", "--verify", target], { env: gitConfig }).status, 128);
        else assert.equal(git(remote, ["rev-parse", target]), expectedRemote);
        if (scenario === "rewound" || scenario === "deleted") {
          assert.match(result.stderr, /branch changed after SBOM generation/);
        }
        if (scenario === "digest mismatch") {
          assert.match(result.stdout, /does not match the verified artifact/);
          assert.equal(git(checkout, ["rev-parse", "HEAD"]), head);
        }
      }
    });
  }
});
