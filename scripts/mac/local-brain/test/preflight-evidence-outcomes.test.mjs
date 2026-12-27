import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import * as fixtureFs from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { performance } from "node:perf_hooks";
import { classifyStep, expectFor, playwrightFailureSummary, readStepReports } from "../../../lib/preflight-verdict.mjs";
import { remeasureInconclusive } from "../../../lib/preflight-remeasure.mjs";
import { freeE2ePorts } from "../../../lib/e2e-ports.mjs";
import { checkOutcome } from "../../../raised-hands.mjs";
import { registeredSteps, registeredProofs, stepSourceDigest } from "../../../check-launch-proof-bindings.mjs";
import { evidenceDimension } from "../../../check-readiness-figure.mjs";
import { ratchetObject, serializeRatchet } from "../../../check-claim-inventory-anchors.mjs";
import { scratchGit, scratchGitEnv, scratchGitOk } from "../../../lib/scratch-git.mjs";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
// #132: preflight fails a self-test step that exits 0 without its pass line, so a simulated
// successful prerequisite prints one that matches that step's expect. A step no line fits fails loudly.
const PASS_LINES = ["self-test passed (1/1)", "ℹ pass 1", "build-tick host gate passed: fixture", "keep-awake installer check passed: fixture"];
const passing = (cmd, text) => {
  const expect = expectFor(cmd);
  if (!expect) return text;
  const line = PASS_LINES.find((l) => l.search(expect) !== -1);
  assert(line, `no fixture pass line matches ${expect} for ${cmd.join(" ")}`);
  return `${text}\n${line}`;
};
const source = readFileSync(new URL("../../../preflight.mjs", import.meta.url), "utf8");
const emitter = readFileSync(new URL("../../../verify-all.mjs", import.meta.url), "utf8");
const loopStart = source.indexOf("for (const step of STEPS) {");
const loopEnd = source.indexOf('\nconsole.log("\\n── preflight summary', loopStart);
assert(loopStart > 0 && loopEnd > loopStart);
const loop = source.slice(loopStart, loopEnd);
// The loop and the post-run re-measure share ONE step runner and its failure capture, defined above the
// `--list-steps` block. Execute those real functions with the loop; never a copy of their bodies.
const runnerStart = source.indexOf("// Runs ONE step's command.");
const runnerEnd = source.indexOf("// `--list-steps` prints the list", runnerStart);
assert(runnerStart > 0 && runnerEnd > runnerStart && runnerEnd < loopStart);
const runner = source.slice(runnerStart, runnerEnd);
for (const name of ["runStep", "retainFailure", "echoBenchRecords", "diagnosticsDirectory"]) assert.match(runner, new RegExp(`^(async )?function ${name}\\(`, "m"), `the shared runner must define ${name}`);
const projection = /JSON\.stringify\(STEPS\.map\([^\n]+\)\)\s*\+/.exec(source)?.[0].replace(/\s*\+$/, "");
assert(projection, "actual metadata producer must exist");
const emitStart = emitter.indexOf("proofs: (() => {");
const emitEnd = emitter.indexOf("\n        })(),", emitStart);
assert(emitStart > 0 && emitEnd > emitStart);
const emitBody = emitter.slice(emitStart + "proofs: (() => {".length, emitEnd);
const greenExpression = /const fullyGreen = ([^;]+);/.exec(emitter)?.[1];
assert(greenExpression, "the real emission admission must exist");

const registration = (steps) => steps.map((s) => `  {\n    name: ${JSON.stringify(s.name)},\n    cmd: ${JSON.stringify(s.cmd)},\n${s.selfSkipsWithout ? `    selfSkipsWithout: ${JSON.stringify(s.selfSkipsWithout)},\n` : ""}${s.needsNativeBuild ? "    needsNativeBuild: true,\n" : ""}  },`).join("\n");
const metadata = (steps) => vm.runInNewContext(projection, { STEPS: steps });
const child = (name, output, fields = {}, exit = 0) => ({ name, cmd: [process.execPath, "-e", `console.log(${JSON.stringify(output)});process.exitCode=${exit}`], ...fields });

// Execute the real metadata-only producer, including its platform banner and
// early exit. Fake only the native capability, not the transported stdout.
const listingStart = source.indexOf("const nativeExclusion = nativeBuildExclusion(repo);");
const listingEnd = source.indexOf("\nconst results = [];", listingStart);
assert(listingStart > 0 && listingEnd > listingStart);
async function nativeExcludedListing(steps) {
  let stdout = "";
  const exited = { code: null };
  const context = {
    STEPS: steps, repo: root, slice: null, quick: false,
    nativeBuildExclusion: () => ({ excluded: true, target: "darwin-arm64", reason: "fixture binary unavailable" }),
    process: {
      argv: [process.execPath, "scripts/preflight.mjs", "--list-steps"], env: {},
      stdout: { write: (chunk, done) => { stdout += chunk; done(); } },
      exit: (code) => { exited.code = code; throw exited; },
    },
    console: { log: (...args) => { stdout += args.join(" ") + "\n"; } },
  };
  await assert.rejects(vm.runInNewContext(`(async()=>{${source.slice(listingStart, listingEnd)}})()`, context, { timeout: 1000 }), (error) => error === exited && error.code === 0);
  assert.match(stdout, /^ℹ native web build unavailable on darwin-arm64 — fixture binary unavailable\n\n\[/);
  return stdout;
}

async function produce(steps, { execute = spawnSync, admit = () => {}, role = "owned", prepare = () => {}, filesystem = {} } = {}) {
  const own = mkdtempSync(join(tmpdir(), "preflight-producer-")), output = [];
  prepare(own);
  const context = {
    STEPS: steps, results: [], failed: null, slice: role === "prelude" ? { index: 2, count: 4 } : null, slicePlan: null,
    quick: false, nativeExclusion: { excluded: false }, sliceRows: [], repo: own,
    roleOf: () => role, gitHead: () => "fixture-head",
    // These fixtures exercise the ordinary producer without a native qualification selection.
    gitLabNative: null, gitLabRegistrySteps: [], gitLabMainlineObservation: () => undefined,
    ...fixtureFs, join, Buffer, playwrightFailureSummary, ...filesystem,
    classifyStep, expectFor, performance, ensureCloudQualificationLease: admit,
    remeasureInconclusive, remeasureEvidence: [], freeE2ePorts,
    // Only this deterministic Node fixture runs. No full entrypoint or benchmark worker.
    spawnSync: execute, process: { env: {}, stdout: { write: () => {} } },
    console: { log: (...args) => output.push(args.join(" ")), error: (...args) => output.push(args.join(" ")) },
  };
  try {
    const c = vm.createContext(context);
    await vm.runInContext(`(async()=>{${runner}\n${loop}})()`, c, { timeout: 1000 });
    const parent = join(own, "scripts/playwright-report");
    const captures = existsSync(parent) && statSync(parent).isDirectory() ? readdirSync(parent).map((dir) => {
      const path = join(parent, dir);
      return { metadata: JSON.parse(readFileSync(join(path, "capture.json"), "utf8")), stdout: readFileSync(join(path, "stdout.log"), "utf8"), stderr: readFileSync(join(path, "stderr.log"), "utf8") };
    }) : [];
    return { results: context.results, failed: context.failed, output: output.join("\n"), captures };
  } finally { rmSync(own, { recursive: true, force: true }); }
}

function emit(steps, { listing = metadata(steps), attested = [], breadth = "" } = {}) {
  const preflight = registration(steps);
  const c = {
    repoRoot: root, resolve: (...p) => p.join("/"), process: { execPath: process.execPath },
    liveSelfSkipping: () => new Set(steps.filter((s) => s.selfSkipsWithout).map((s) => s.name)),
    registeredSteps, registeredProofs, readStepReports,
    readFileSync: (p) => p.endsWith("scripts/preflight.mjs") ? preflight : p.endsWith("scripts/verify-breadth.mjs") ? breadth : "{\"scripts\":{}}",
    spawnSync: () => ({ status: 0, stdout: listing }),
    proofScriptFiles: () => new Map(), workspacePackageDirs: () => new Map(),
    proofSourceDigest: () => "fixture-digest", stepSourceDigest: () => "fixture-digest",
    manifest: { fingerprint: "fixture-manifest" }, reviewHubCommit: "fixture-head",
    preflightNative: { excluded: attested.length > 0 }, attestedSet: new Set(attested),
  };
  return vm.runInNewContext(`(function(){${emitBody}})()`, c, { timeout: 1000 });
}

test("real reported producer result cannot become passed in the actual emitter", async () => {
  const s = child("throughput fixture", "REPORTED — host-starved, INCONCLUSIVE: scaling NOT QUALIFIED", { surface: /^REPORTED —/ });
  const p = await produce([s]);
  assert.equal(p.failed, null);
  assert.equal(p.results[0].status, "reported");
  const e = emit([s]);
  assert.equal(e.steps[s.name], undefined);
  assert(e.stepsExcluded.includes(s.name));
});

test("real unverified producer result is excluded rather than certified", async () => {
  const s = child("unread fixture", "REPORTED — could not read fixture input", { surface: /^REPORTED —/ });
  assert.equal((await produce([s])).results[0].status, "unverified");
  assert.equal(emit([s]).steps[s.name], undefined);
});

test("real skipped producer result remains excluded", async () => {
  const s = child("skip fixture", "SKIPPED", { selfSkipsWithout: "FIXTURE_INPUT_UNSET" });
  assert.equal((await produce([s])).results[0].status, "skipped-db");
  assert.equal(emit([s]).steps[s.name], undefined);
  const runtime = child("runtime skip declaration fixture", "SKIPPED");
  const rows = JSON.parse(metadata([runtime]));
  rows[0].selfSkipsWithout = "FIXTURE_INPUT_UNSET";
  assert.equal(emit([runtime], { listing: JSON.stringify(rows) }).steps[runtime.name], undefined);
});

test("ordinary actual producer success still records a passed step", async () => {
  const s = child("ordinary fixture", "verified");
  assert.equal((await produce([s])).results[0].status, "ok");
  assert.equal(emit([s]).steps[s.name]?.status, "passed");
});

test("diagnostics never gain a pass from native attestation", () => {
  const s = child("native diagnostic fixture", "fixture", { surface: /^REPORTED/, needsNativeBuild: true });
  assert.equal(emit([s], { attested: [s.name] }).steps[s.name], undefined);
  const normal = { ...s, surface: undefined };
  assert.equal(emit([normal], { attested: [s.name] }).steps[s.name]?.status, "passed");
});

test("actual native-excluded producer stdout reaches the emitter with valid native attestation", async () => {
  const ordinary = child("native ordinary fixture", "verified", { needsNativeBuild: true });
  const diagnostic = child("native diagnostic fixture", "REPORTED — fixture", { needsNativeBuild: true, surface: /^REPORTED/ });
  const steps = [ordinary, diagnostic];
  const listing = await nativeExcludedListing(steps);
  const evidence = emit(steps, { listing, attested: steps.map((s) => s.name) });
  assert.equal(evidence.steps[ordinary.name]?.status, "passed");
  assert.match(evidence.steps[ordinary.name]?.attestedBy, /^native-build-attestation\/v1/);
  assert.equal(evidence.steps[diagnostic.name], undefined);
  assert(evidence.stepsExcluded.includes(diagnostic.name));
  // A banner is transport, never permission to scan backward past broken or
  // trailing output, or to weaken the roster/type/duplicate checks.
  for (const invalid of ["", "not json", "[]", JSON.stringify([JSON.parse(metadata(steps))[0], JSON.parse(metadata(steps))[0]]), JSON.stringify(JSON.parse(metadata(steps)).map((row) => ({ ...row, reportOnly: null })))]) {
    assert.throws(() => emit(steps, { listing: `ℹ fixture banner\n\n${invalid}\n` }));
  }
  assert.throws(() => emit(steps, { listing: listing + "trailing malformed output\n" }));
});

test("diagnostic proof alias is not minted as passed", () => {
  const s = { name: "diagnostic proof fixture", cmd: ["pnpm", "run", "proof:fixture"], surface: /^REPORTED/ };
  const e = emit([s]);
  assert.equal(e.passed["proof:fixture"], undefined);
  assert(e.notRecorded.includes("proof:fixture"));
});

test("declared self-skipping proof alias is not minted as passed", () => {
  const s = { name: "skipping proof fixture", cmd: ["pnpm", "run", "proof:fixture"], selfSkipsWithout: "FIXTURE_INPUT_UNSET" };
  const e = emit([s]);
  assert.equal(e.passed["proof:fixture"], undefined);
  assert(e.notRecorded.includes("proof:fixture"));
});

test("semantic/code failure remains fatal even with a diagnostic line", async () => {
  const s = child("code failure fixture", "REPORTED — fixture", { surface: /^REPORTED/ }, 1);
  assert.equal((await produce([s])).failed, s.name);
  assert.equal(vm.runInNewContext(greenExpression, { rhOk: false, breadthOk: true, mcpCheckoutFound: true, mcpRan: true, mcpOk: true }), false);
});

test("missing, malformed, duplicate or stale producer metadata refuses emission", () => {
  const s = child("fixture", "ok");
  const row = JSON.parse(metadata([s]))[0];
  for (const listing of ["not json", "[]", JSON.stringify([row, row]), JSON.stringify([{ ...row, reportOnly: null }]), JSON.stringify([{ ...row, name: "stale" }]), JSON.stringify([{ ...row, cmd: [] }]), JSON.stringify([{ ...row, reportOnly: undefined }]), JSON.stringify([{ ...row, selfSkipsWithout: undefined }]), JSON.stringify([{ ...row, selfSkipsWithout: 1 }])]) {
    assert.throws(() => emit([s], { listing }));
  }
});

const publicationDiagnosticSource = readFileSync(join(root, "scripts/check-sim-scripts-selfcheck.mjs"), "utf8");
// Check and read through one descriptor, or read and handle absence: never a stat/exists followed by a read of the
// same path (CodeQL #284, file-system race). A missing `terminal` still throws, as the stat it replaces did.
function readRegularFile(path, encoding) {
  const fd = fixtureFs.openSync(path, "r");
  try { return fixtureFs.fstatSync(fd).isFile() ? readFileSync(fd, encoding) : null; } finally { fixtureFs.closeSync(fd); }
}
function readIfPresent(path) {
  try { return readFileSync(path); } catch (e) { if (e?.code === "ENOENT" || e?.code === "ENOTDIR") return null; throw e; }
}
function publicationDiagnosticControl({ program = "process.stderr.write('Ran 94 tests in 0.001s\\n\\nOK\\n')", missing = false, collision = false, gateSource = publicationDiagnosticSource } = {}) {
  const start = gateSource.indexOf('const publicationHarness = join(MAC_DIR, "test_tick_auto_publish.py");');
  const end = gateSource.indexOf("\n// Rule (f)'s REPORTED half", start);
  assert(start > 0 && end > start, "the actual nested Python producer must exist");
  const own = mkdtempSync(join(tmpdir(), "publication-diagnostic-control-")), problems = [], output = [];
  let actual;
  try {
    const context = {
      join, Buffer, createHash, performance, process, MAC_DIR: join(root, "scripts/mac"), repo: root, problems,
      tmpdir: () => own, writeFileSync,
      mkdtempSync: (prefix) => {
        const dir = mkdtempSync(prefix);
        if (collision) mkdirSync(join(dir, "wrapper-original-terminal.json"));
        return dir;
      },
      spawnSync: (command, args, options) => {
        assert.equal(command, "python3"); assert.equal(args.join("\0"), "-B\0" + join(root, "scripts/mac/test_tick_auto_publish.py"));
        assert.equal(options.timeout, 900000); assert.equal(options.maxBuffer, 8 << 20); assert.equal(options.encoding, "utf8");
        actual = spawnSync(missing ? join(own, "absent-child") : process.execPath, missing ? [] : ["-e", program], options);
        return actual;
      },
      console: { log: (...args) => output.push(args.join(" ")) },
    };
    vm.runInNewContext(gateSource.slice(start, end), context, { filename: "actual-publication-producer.mjs" });
    const dirs = readdirSync(own).filter(name => name.startsWith("sg-tick-publication-"));
    const dir = dirs.length === 1 ? join(own, dirs[0]) : null;
    const terminal = dir && join(dir, "wrapper-original-terminal.json");
    const retainedText = terminal ? readRegularFile(terminal, "utf8") : null;
    const retained = retainedText === null ? null : JSON.parse(retainedText);
    return { actual, problems, output, retained,
      stdout: dir ? readIfPresent(join(dir, "python.stdout.raw")) : null,
      stderr: dir ? readIfPresent(join(dir, "python.stderr.raw")) : null };
  } finally { rmSync(own, { recursive: true, force: true }); }
}

test("actual Python publication failure retains the early case and stack before warning noise", () => {
  const text = "ERROR: OWN_early_case (OWN_suite)\nTraceback: OWN_FIRST_STACK\n" + "warning noise\n".repeat(600) + "Ran 94 tests in 0.001s\n\nFAILED (errors=2)\n";
  const r = publicationDiagnosticControl({ program: `process.stderr.write(${JSON.stringify(text)});process.exitCode=1` });
  assert.equal(r.problems.length, 1); assert.equal(r.problems[0].label, "tick publication");
  assert(r.retained, "the actual original terminal must survive before the bounded failure summary");
  assert.equal(r.stderr.toString(), r.actual.stderr); assert.match(r.stderr.toString(), /OWN_early_case.*\nTraceback: OWN_FIRST_STACK/);
  assert.equal(r.retained.pid, r.actual.pid); assert.equal(r.retained.status, 1); assert.equal(r.retained.signal, null); assert.equal(r.retained.error, null);
  assert.equal(r.retained.stderr.capturedBytes, Buffer.byteLength(r.actual.stderr)); assert.equal(r.retained.stderr.truncated, false);
  assert.match(r.problems[0].detail, /Original Python evidence: /);
});

test("actual Python publication normal result retains fields without changing its verdict", () => {
  const r = publicationDiagnosticControl();
  assert.equal(r.problems.length, 0); assert(r.retained); assert.equal(r.retained.status, 0); assert.equal(r.retained.signal, null); assert.equal(r.retained.error, null);
  assert.equal(r.retained.pid, r.actual.pid); assert(Number.isFinite(r.retained.elapsedMs) && r.retained.elapsedMs >= 0);
  assert.equal(r.retained.timeoutMs, 900000); assert.equal(r.retained.maxBufferBytes, 8 << 20);
  assert.equal(r.retained.captureMayBeIncomplete, false); assert.match(r.output.join("\n"), /94 behavioral tests passed/);
});

test("actual Python publication long error label stays bounded while raw evidence remains exact", () => {
  const label = "ERROR: OWN_LONG_CASE_" + "L".repeat(9000);
  const text = label + "\n" + "warning noise\n".repeat(600) + "Ran 94 tests in 0.001s\n\nFAILED (errors=2)\n";
  const r = publicationDiagnosticControl({ program: `process.stderr.write(${JSON.stringify(text)});process.exitCode=1` });
  assert.equal(r.problems.length, 1); assert(r.retained); assert.equal(r.stderr.toString(), text);
  const at = r.problems[0].detail.indexOf("ERROR: OWN_LONG_CASE_"); assert(at >= 0);
  const summaryLabel = r.problems[0].detail.slice(at).split("\n")[0];
  assert(summaryLabel.length <= 512, "the actual extracted error label must be bounded to 512 characters");
  assert.equal(summaryLabel, label.slice(0, 512));
  assert.equal(r.retained.stderr.capturedSha256, createHash("sha256").update(text).digest("hex"));
  assert.equal(r.retained.stderr.truncated, false);
});

test("actual Python publication spawn refusal retains original abnormal fields", () => {
  const r = publicationDiagnosticControl({ missing: true });
  assert.equal(r.problems.length, 1); assert(r.retained); assert.equal(r.retained.status, null); assert.equal(r.retained.signal, null);
  assert.equal(r.retained.error.code, "ENOENT"); assert.equal(r.retained.error.message, r.actual.error.message);
  assert.equal(r.retained.captureMayBeIncomplete, true);
});

test("actual Python publication capture remains bounded after native buffer refusal", () => {
  const r = publicationDiagnosticControl({ program: "process.stdout.write('X'.repeat(10 << 20))" });
  assert.equal(r.problems.length, 1); assert(r.actual.error); assert.equal(r.actual.error.code, "ENOBUFS"); assert(r.retained);
  assert.equal(r.retained.error.code, "ENOBUFS"); assert.equal(r.retained.captureMayBeIncomplete, true);
  assert(r.stdout.length <= (8 << 20)); assert.equal(r.retained.stdout.retainedBytes, r.stdout.length);
  assert.equal(r.retained.stdout.capturedBytes, Buffer.byteLength(r.actual.stdout));
  assert.equal(r.retained.stdout.truncated, r.retained.stdout.capturedBytes > r.stdout.length);
});

test("actual Python publication retention failure refuses without claiming retained evidence", () => {
  const r = publicationDiagnosticControl({ collision: true });
  assert.equal(r.actual.status, 0); assert.equal(r.problems.length, 1); assert.equal(r.problems[0].label, "tick publication diagnostics");
  assert.equal(r.retained, null); assert.match(r.problems[0].detail, /retention unavailable/i);
  assert.doesNotMatch(r.output.join("\n"), /Original Python evidence:/);
});

test("actual live registry preserves ratified clock reporting and nonpassing throughput", async () => {
  const r = spawnSync(process.execPath, [root + "/scripts/preflight.mjs", "--list-steps"], { cwd: root, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stderr);
  // Keep the real CLI read, then also drive THESE assertions with the actual
  // banner-producing path on every platform, using the CLI's validated roster.
  const nativeSteps = [...readStepReports(r.stdout, registeredSteps(source))].map(([name, row]) => ({
    name, cmd: row.cmd, selfSkipsWithout: row.selfSkipsWithout,
    surface: row.reportOnly ? /^REPORTED/ : undefined,
  }));
  for (const stdout of [r.stdout, await nativeExcludedListing(nativeSteps)]) {
    const line = String(stdout ?? "").split("\n").filter((l) => l.trim() !== "").pop() ?? "";
    const rows = JSON.parse(line), first = rows[0];
    assert.equal(readStepReports(stdout, registeredSteps(source)).size, rows.length);
    assert.deepEqual(first.cmd, ["node", "scripts/raised-hands.mjs", "--check", "--warn"]);
    assert.equal(first.reportOnly, true);
    assert(rows.every((s) => typeof s.reportOnly === "boolean"));
    const bench = rows.find((s) => s.cmd.includes("bench:decision-throughput"));
    assert(bench && bench.cmd.includes("--host-starved=report"));
    assert.equal(bench.reportOnly, false);
    assert.equal(checkOutcome([], ["heartbeat:fixture stalled"], { warn: first.cmd.includes("--warn") }).code, 0);
    const monitor = readFileSync(join(root, ".github/workflows/raised-hands.yml"), "utf8");
    assert.match(monitor, /^  stall-gate:/m);
    assert.match(monitor, /run: node scripts\/raised-hands\.mjs --check --github\s*$/m);
    assert.equal(checkOutcome([], ["heartbeat:fixture stalled"]).code, 1);
  }
});

test("scheduled-routine clock reports survive the actual registered producer and evidence emitter", async () => {
  const row = source.split("\n").find((line) => line.includes('cmd: ["node", "scripts/check-scheduled-routines.mjs"]'));
  assert(row, "actual scheduled-routines registration is required");
  const step = vm.runInNewContext("(" + row.trim().replace(/,$/, "") + ")");
  const own = mkdtempSync(join(tmpdir(), "scheduled-report-transport-"));
  try {
    mkdirSync(join(own, "docs/agent"), { recursive: true });
    const base = { id: "owned-fixture", cron: "0 1 * * *", authorizedBy: "fixture human", authorizationEvidence: "fixture authorization", writeScope: "OWN fixture only", escalationBoundary: "fixture held", heartbeatPath: "artifacts/agent-heartbeats/owned-fixture.json", cadenceToleranceHours: 50, authorizedOn: "2000-01-01" };
    const run = (routine, event) => {
      writeFileSync(join(own, "docs/agent/scheduled-routines.json"), JSON.stringify({ transcribedFrom: "OWN fixture", routines: [routine] }));
      const env = { PATH: process.env.PATH ?? "/usr/bin:/bin", SIGNALGRID_LANE_REPO: own };
      if (event) Object.assign(env, { CI: "true", GITHUB_ACTIONS: "true", GITHUB_EVENT_NAME: event });
      return spawnSync(process.execPath, [join(root, step.cmd[1])], { cwd: own, encoding: "utf8", env });
    };
    for (const routine of [base, { ...base, status: "awaiting-activation", awaitingSince: "2000-01-01", awaitingReason: "OWN fixture deliberately waiting for a missing fixture host prerequisite", fallbackAtBound: { action: "extend", signedBy: "fixture human", signedOn: "2000-01-01", until: "2000-02-01" } }]) {
      for (const event of [null, "pull_request"]) {
        const actual = run(routine, event);
        assert.equal(actual.status, 0, actual.stdout + actual.stderr);
        assert.match(actual.stdout, /  · REPORTED: \(clock bound/);
        const p = await produce([step], { execute: () => actual });
        assert.equal(p.failed, null);
        assert.equal(p.results[0].status, "reported", actual.stdout);
        assert.match(p.output, /REPORTED:.*owned-fixture/);
        assert.equal(p.results.some((r) => r.status === "ok"), false);
        const e = emit([step]);
        assert.equal(e.steps[step.name], undefined);
        assert(e.stepsExcluded.includes(step.name));
      }
      for (const event of ["push", "schedule", "unknown-event"]) {
        const actual = run(routine, event);
        assert.equal(actual.status, 1, actual.stdout + actual.stderr);
        assert.equal((await produce([step], { execute: () => actual })).failed, step.name);
      }
    }
    const malformed = run({ ...base, authorizedBy: null }, null);
    assert.equal(malformed.status, 1, malformed.stdout + malformed.stderr);
    assert.match(malformed.stderr, /no authorizing human/);
    assert.equal((await produce([step], { execute: () => malformed })).failed, step.name);
  } finally { rmSync(own, { recursive: true, force: true }); }
});

test("actual inconclusive producer and final verdict cannot admit evidence publication", async () => {
  const s = child("host-starved fixture", "INCONCLUSIVE — host-starved fixture", { inconclusiveExit: 3 }, 3);
  const later = child("later deterministic fixture", "passed");
  const p = await produce([s, later]);
  assert.equal(p.failed, null);
  assert.deepEqual(Array.from(p.results, (r) => r.status), ["inconclusive", "ok"]);
  const preflight = ts.createSourceFile("preflight.mjs", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const finish = preflight.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "finishLegacyPreflight");
  assert(finish, "the actual legacy finish function must exist");
  const exited = { code: null }, lines = [];
  assert.throws(() => vm.runInNewContext(finish.getText(preflight) + "\nfinishLegacyPreflight();", {
    slice: null, failed: p.failed, results: p.results,
    console: { error: (...args) => lines.push(args.join(" ")) },
    process: { exit: code => { exited.code = code; throw exited; } },
  }), error => error === exited && error.code === 3);
  assert.match(lines.join("\n"), /Preflight NOT PASSED.*INCONCLUSIVE/);
  assert.equal(vm.runInNewContext(greenExpression, { rhOk: exited.code === 0, breadthOk: true, mcpCheckoutFound: true, mcpRan: true, mcpOk: true }), false);
});

test("strict refusal stops the actual producer before later expensive work", async () => {
  const strict = child("strict stall fixture", "stalled", {}, checkOutcome([], ["heartbeat:fixture stalled"]).code);
  const later = child("later expensive fixture", "SHOULD NOT RUN");
  const p = await produce([strict, later]);
  assert.equal(p.failed, strict.name);
  assert.equal(p.results.length, 0);
});

const earlySourceCommands = [
  ["node", "scripts/check-shell.mjs"],
  ["node", "scripts/gen-claim-inventory-md.mjs", "--check"],
  ["node", "scripts/gen-claim-inventory-md.mjs", "--self-test"],
  ["node", "scripts/check-claim-inventory-anchors.mjs"],
  ["node", "scripts/check-claim-inventory-anchors.mjs", "--self-test"],
  ["node", "scripts/check-cited-paths.mjs"],
  ["node", "scripts/check-cited-paths.mjs", "--self-test"],
  ["node", "scripts/check-stamp-citations.mjs"],
  ["node", "scripts/check-stamp-citations.mjs", "--self-test"],
  ["node", "scripts/check-cited-commands.mjs"],
  ["node", "scripts/check-cited-commands.mjs", "--self-test"],
  ["node", "scripts/check-doc-line-counts.mjs", "--self-test"],
  ["node", "scripts/check-doc-line-counts.mjs"],
  ["node", "scripts/check-status-figures.mjs"],
  ["node", "scripts/check-status-figures.mjs", "--self-test"],
  ["node", "scripts/check-gate-census.mjs"],
  ["node", "scripts/check-gate-census.mjs", "--self-test"],
];
const commandKey = (cmd) => cmd.join("\0");
function liveSteps() {
  const r = spawnSync(process.execPath, [root + "/scripts/preflight.mjs", "--list-steps"], { cwd: root, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stderr);
  const line = r.stdout.split("\n").filter((l) => l.trim() !== "").pop();
  readStepReports(r.stdout, registeredSteps(source));
  return JSON.parse(line);
}

test("actual registered source gates precede cleanup and successful prefix admits later work", async () => {
  const steps = liveSteps(), calls = [];
  const cleanup = steps.find((s) => s.cmd.includes("scripts/mac/free-test-port.sh"));
  assert(cleanup);
  let admissions = 0;
  const p = await produce(steps, {
    admit: () => { admissions++; },
    execute: (bin, args) => {
      const cmd = [bin, ...args]; calls.push(cmd);
      // Stop at the first later command; no cleanup or heavy worker executes.
      return { status: commandKey(cmd) === commandKey(cleanup.cmd) ? 1 : 0, stdout: passing(cmd, "fixture"), stderr: "" };
    },
  });
  assert.equal(admissions, 1);
  assert.equal(p.failed, cleanup.name);
  assert.deepEqual(calls, [["node", "scripts/raised-hands.mjs", "--check", "--warn"], ...earlySourceCommands, cleanup.cmd]);
  assert.equal(p.results.length, earlySourceCommands.length + 1);
});

for (const kind of ["missing ShellCheck", "stale claim citation"]) {
  test(`real ${kind} refuses the actual registered producer before any later command`, async () => {
    const own = mkdtempSync(join(tmpdir(), "preflight-source-refusal-"));
    try {
      const steps = liveSteps(), calls = [];
      const target = kind === "missing ShellCheck" ? earlySourceCommands[0] : earlySourceCommands[3];
      let run;
      if (kind === "missing ShellCheck") {
        const bin = join(own, "bin"); mkdirSync(bin);
        const git = spawnSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" });
        assert.equal(git.status, 0, git.stderr);
        symlinkSync(git.stdout.trim(), join(bin, "git"));
        run = () => spawnSync(process.execPath, [join(root, target[1])], { cwd: root, env: { ...process.env, PATH: bin }, encoding: "utf8" });
      } else {
        mkdirSync(join(own, "docs/agent"), { recursive: true }); mkdirSync(join(own, "scripts"));
        writeFileSync(join(own, "README.md"), "fixture claim quotation\n");
        writeFileSync(join(own, "scripts/preflight.mjs"), "// padding\n".repeat(20) + "fixture cited quotation\n");
        writeFileSync(join(own, "docs/agent/CLAIM_INVENTORY.json"), JSON.stringify({ rows: [{ file: "README.md", line: "1", claim: '"fixture claim quotation"', action: "keep", evidence: 'scripts/preflight.mjs:1 ("fixture cited quotation")' }] }));
        const ratchet = "docs/agent/claim-inventory-anchors-ratchet.json";
        writeFileSync(join(own, ratchet), serializeRatchet(ratchetObject({ absent: [], removeStillPresent: [], absentByFile: {} }, { absent: [] }, { mismatch: [] })));
        scratchGitOk(own, ["init", "-q"]); scratchGitOk(own, ["add", "--", ratchet]);
        run = () => spawnSync(process.execPath, [join(root, target[1])], { cwd: own, env: scratchGitEnv(), encoding: "utf8" });
      }
      const actual = run();
      assert.equal(actual.status, 1, actual.stdout + actual.stderr);
      assert.match(actual.stdout + actual.stderr, kind === "missing ShellCheck" ? /shellcheck is not installed/ : /1 evidence citation\(s\).*more than 10 lines/);
      const p = await produce(steps, { execute: (bin, args) => {
        const cmd = [bin, ...args]; calls.push(cmd);
        return commandKey(cmd) === commandKey(target) ? actual : { status: 0, stdout: passing(cmd, "fixture prerequisite satisfied"), stderr: "" };
      } });
      assert.equal(p.failed, steps.find((s) => commandKey(s.cmd) === commandKey(target)).name);
      const allowed = new Set([["node", "scripts/raised-hands.mjs", "--check", "--warn"], ...earlySourceCommands].map(commandKey));
      assert(calls.every((cmd) => allowed.has(commandKey(cmd))), `later work ran before refusal: ${JSON.stringify(calls.filter((cmd) => !allowed.has(commandKey(cmd))))}`);
      assert.equal(calls.filter((cmd) => commandKey(cmd) === commandKey(target)).length, 1);
      if (kind === "stale claim citation") {
        const fixed = spawnSync(process.execPath, [join(root, target[1]), "--write"], { cwd: own, env: scratchGitEnv(), encoding: "utf8" });
        assert.equal(fixed.status, 0, fixed.stdout + fixed.stderr);
        const green = run(); assert.equal(green.status, 0, green.stdout + green.stderr);
      }
    } finally { rmSync(own, { recursive: true, force: true }); }
  });
}

test("real stale line count refuses the actual registered producer before any later command", async () => {
  const own = mkdtempSync(join(tmpdir(), "preflight-line-count-refusal-"));
  try {
    mkdirSync(join(own, "scripts/lib"), { recursive: true });
    mkdirSync(join(own, "docs/agent"), { recursive: true });
    for (const path of ["scripts/check-doc-line-counts.mjs", "scripts/lib/scratch-git.mjs"]) {
      writeFileSync(join(own, path), readFileSync(join(root, path)));
    }
    writeFileSync(join(own, "scripts/fixture.mjs"), "// fixture\n".repeat(100));
    writeFileSync(join(own, "docs/PLAN.md"), "scripts/fixture.mjs (100)\n".repeat(19) + "scripts/fixture.mjs (1)\n");
    writeFileSync(join(own, "docs/agent/EVIDENCE.md"), "dated fixture scripts/fixture.mjs (999)\n");
    scratchGitOk(own, ["init", "-q"]); scratchGitOk(own, ["add", "-A"]);
    const target = ["node", "scripts/check-doc-line-counts.mjs", "--self-test"];
    const actual = spawnSync(process.execPath, [join(own, target[1]), target[2]], { cwd: own, env: scratchGitEnv(), encoding: "utf8" });
    assert.equal(actual.status, 1, actual.stdout + actual.stderr);
    assert.match(actual.stdout, /FAIL.*real tree is clean/);
    assert.match(actual.stdout, /self-test FAILED \(11\/12\)/);
    const steps = liveSteps(), calls = [];
    const p = await produce(steps, { execute: (bin, args) => {
      const cmd = [bin, ...args]; calls.push(cmd);
      return commandKey(cmd) === commandKey(target) ? actual : { status: 0, stdout: passing(cmd, "fixture prerequisite satisfied"), stderr: "" };
    } });
    assert.equal(p.failed, steps.find((s) => commandKey(s.cmd) === commandKey(target)).name);
    const allowed = new Set([["node", "scripts/raised-hands.mjs", "--check", "--warn"], ...earlySourceCommands].map(commandKey));
    assert(calls.every((cmd) => allowed.has(commandKey(cmd))), `later work ran before refusal: ${JSON.stringify(calls.filter((cmd) => !allowed.has(commandKey(cmd))))}`);
    assert.equal(calls.filter((cmd) => commandKey(cmd) === commandKey(target)).length, 1);
  } finally { rmSync(own, { recursive: true, force: true }); }
});

test("real stale STATUS inventory refuses the actual producer before later work", async () => {
  const own = mkdtempSync(join(tmpdir(), "preflight-status-refusal-"));
  try {
    for (const dir of ["scripts/src/e2e", "docs", ".github/workflows"]) mkdirSync(join(own, dir), { recursive: true });
    for (const path of ["scripts/check-status-figures.mjs", "scripts/status-summary.mjs"]) writeFileSync(join(own, path), readFileSync(join(root, path)));
    writeFileSync(join(own, "package.json"), JSON.stringify({ scripts: { "proof:fixture": "fixture" } }));
    writeFileSync(join(own, "scripts/src/e2e/one.spec.ts"), "// OWN fixture\n");
    writeFileSync(join(own, "scripts/src/e2e/two.spec.ts"), "// OWN fixture\n");
    writeFileSync(join(own, ".github/workflows/fixture.yml"), "name: OWN fixture\n");
    writeFileSync(join(own, "docs/STATUS.md"), "- proof gates: **1** · live-vendor lanes: **4** · browser E2E specs: **1** · CI workflows: **1**\n");
    const target = ["node", "scripts/check-status-figures.mjs"];
    const actual = spawnSync(process.execPath, [join(own, target[1])], { cwd: own, encoding: "utf8" });
    assert.equal(actual.status, 1, actual.stdout + actual.stderr);
    assert.match(actual.stdout, /DRIFT.*browser E2E specs: says 1, repo has 2/);
    const steps = liveSteps(), calls = [], cleanup = steps.find((s) => s.cmd.includes("scripts/mac/free-test-port.sh"));
    const p = await produce(steps, { execute: (bin, args) => {
      const cmd = [bin, ...args]; calls.push(cmd);
      if (commandKey(cmd) === commandKey(target)) return actual;
      // A simulated later-work sentinel stops the old ordering; no cleanup runs.
      return { status: commandKey(cmd) === commandKey(cleanup.cmd) ? 1 : 0, stdout: passing(cmd, "OWN later-work sentinel"), stderr: "" };
    } });
    assert.equal(p.failed, steps.find((s) => commandKey(s.cmd) === commandKey(target)).name);
    const allowed = new Set([["node", "scripts/raised-hands.mjs", "--check", "--warn"], ...earlySourceCommands].map(commandKey));
    assert(calls.every((cmd) => allowed.has(commandKey(cmd))));
    assert.equal(calls.filter((cmd) => commandKey(cmd) === commandKey(target)).length, 1);
  } finally { rmSync(own, { recursive: true, force: true }); }
});

test("actual discovery dispatch follows lockfile validation and precedes slow work", async () => {
  const steps = liveSteps(), calls = [];
  const discovery = steps.find((s) => s.cmd.includes("scripts/check-test-execution.mjs"));
  const lockfile = steps.find((s) => s.cmd.includes("--frozen-lockfile"));
  const slow = steps.find((s) => s.cmd.includes("scripts/check-pruner-exact-ref.mjs"));
  assert(discovery && lockfile && slow);
  const p = await produce(steps, { execute: (bin, args) => {
    const cmd = [bin, ...args]; calls.push(cmd);
    // Explicit dispatcher control: no parser body, cleanup or slow fixture runs.
    return { status: [discovery, slow].some((s) => commandKey(cmd) === commandKey(s.cmd)) ? 1 : 0, stdout: passing(cmd, "OWN dispatch control"), stderr: "" };
  } });
  assert.equal(p.failed, discovery.name);
  const lockAt = calls.findIndex((c) => commandKey(c) === commandKey(lockfile.cmd));
  const discoveryAt = calls.findIndex((c) => commandKey(c) === commandKey(discovery.cmd));
  assert(lockAt >= 0 && discoveryAt > lockAt);
  assert.equal(calls.filter((c) => commandKey(c) === commandKey(discovery.cmd)).length, 1);
  assert(!calls.some((c) => commandKey(c) === commandKey(slow.cmd)));
});

test("an HTML-only change invalidates old Browser evidence in the actual readiness consumer", () => {
  const own = mkdtempSync(join(tmpdir(), "browser-source-binding-"));
  try {
    mkdirSync(join(own, "scripts")); mkdirSync(join(own, "docs"));
    writeFileSync(join(own, "scripts/playwright.config.ts"), "// stable OWN browser source\n");
    const html = readFileSync(join(root, "docs/evidence-coverage.html"));
    writeFileSync(join(own, "docs/evidence-coverage.html"), html);
    scratchGitOk(own, ["init", "-q"]); scratchGitOk(own, ["add", "-A"]); scratchGitOk(own, ["commit", "-qm", "OWN baseline"]);
    const step = "Browser E2E (review console, website, admin)", name = `step:${step}`, fp = "OWN-fixture-fingerprint";
    const before = stepSourceDigest(own, step, new Map());
    const evidence = { reviewHubPass: true, mcpPass: true, manifestFingerprint: fp, proofs: { steps: { [step]: { status: "passed", manifestFingerprint: fp, sourceDigest: before } } } };
    assert.equal(evidenceDimension(evidence, 0, fp, [name], new Map([[name, before]])).pct, 100);
    writeFileSync(join(own, "docs/evidence-coverage.html"), Buffer.concat([html, Buffer.from("\n<!-- OWN changed document -->\n")]));
    scratchGitOk(own, ["add", "--", "docs/evidence-coverage.html"]); scratchGitOk(own, ["commit", "-qm", "OWN document-only change"]);
    const after = stepSourceDigest(own, step, new Map());
    const stale = evidenceDimension(evidence, 0, fp, [name], new Map([[name, after]]));
    assert.equal(stale.pct, 0);
    assert.deepEqual(stale.missing, [name]);
    assert.notEqual(after, before);
    evidence.proofs.steps[step].sourceDigest = after;
    assert.equal(evidenceDimension(evidence, 0, fp, [name], new Map([[name, after]])).pct, 100);
  } finally { rmSync(own, { recursive: true, force: true }); }
});

for (const role of ["owned", "prelude"]) {
  test(`actual ${role} failure retains the early child error ahead of warning noise`, async () => {
    const code = 'console.log("ACTIONABLE fixture hook error");console.log("stdout detail");console.error("warning noise\\n".repeat(80));process.exitCode=1';
    const step = { name: "noisy failing child", cmd: [process.execPath, "-e", code] };
    let actual;
    const p = await produce([step], { role, execute: (bin, args, options) => { actual = spawnSync(bin, args, options); return actual; } });
    assert.equal(p.failed, step.name);
    assert.match(p.output, /ACTIONABLE fixture hook error/);
    assert.match(p.output, /Failure artifacts: .*preflight-/);
    assert.match(p.output, /exit=1 signal=none spawn=none/);
    assert.equal(p.captures.length, 1);
    assert.equal(p.captures[0].stdout, actual.stdout);
    assert.equal(p.captures[0].stderr, actual.stderr);
    assert.equal(p.captures[0].metadata.exit, 1);
    assert.equal(p.captures[0].metadata.captureMayBeIncomplete, false);
  });
}

test("actual retention failure never claims the omitted stream was retained", async () => {
  const step = child("retention write failure", "ACTIONABLE retention fixture\n" + "warning noise\n".repeat(80), {}, 1);
  const p = await produce([step], { prepare: (own) => {
    mkdirSync(join(own, "scripts"));
    // A real OWN filesystem conflict makes the production artifact write fail.
    writeFileSync(join(own, "scripts/playwright-report"), "OWN fixture blocks directory creation");
  } });
  assert.equal(p.failed, step.name);
  assert.match(p.output, /Failure-artifact retention unavailable: .*EEXIST/);
  assert.match(p.output, /ACTIONABLE retention fixture/);
  assert.match(p.output, /middle omitted/);
  assert.doesNotMatch(p.output, /full captured stream retained/);
  assert.equal(p.captures.length, 0);
  assert(!p.results.some((r) => r.status === "ok"));
});

test("actual browser-failure consumer keeps the native case error despite a warning-only tail", async () => {
  const error = { message: "fixture navigation refused", stack: "Error: fixture navigation refused\n at fixture.spec.ts:7:3" };
  const report = { suites: [{ title: "fixture.spec.ts", specs: [{ id: "fixture-case-id", file: "fixture.spec.ts", line: 7, title: "navigation failure", tests: [{ status: "unexpected", results: [{ status: "failed", error, errors: [error] }] }] }] }], errors: [] };
  const step = { name: "browser failure fixture", cmd: ["pnpm", "run", "test:e2e"] };
  const p = await produce([step], { execute: (_bin, _args, options) => {
    const path = options.env.PLAYWRIGHT_JSON_OUTPUT_FILE;
    if (path) writeFileSync(path, JSON.stringify(report));
    return spawnSync(process.execPath, ["-e", 'console.error("browser warning\\n".repeat(80));process.exitCode=1'], { encoding: "utf8" });
  } });
  assert.equal(p.failed, step.name);
  assert.match(p.output, /FAILED fixture-case-id fixture\.spec\.ts:7/);
  assert.match(p.output, /fixture navigation refused/);
  assert.equal(p.captures.length, 1);
  assert.match(p.captures[0].metadata.nativeReport, /playwright\.json$/);
  assert.equal(p.captures[0].metadata.exit, 1);
  assert(!p.results.some((r) => r.status === "ok"));
});


const nativeFailureReport = (message) => JSON.stringify({ suites: [], errors: [{ message }] });
async function nativeReportControl(writeReport, filesystem = {}) {
  const step = { name: "native report race fixture", cmd: ["pnpm", "run", "test:e2e"] };
  const p = await produce([step], { filesystem, execute: (_bin, _args, options) => {
    writeReport(options.env.PLAYWRIGHT_JSON_OUTPUT_FILE);
    return { status: 1, stdout: "OWN failed browser stdout", stderr: "OWN failed browser stderr" };
  } });
  assert.equal(p.failed, step.name);
  assert.equal(p.captures.length, 1);
  assert.equal(p.captures[0].metadata.exit, 1);
  assert(!p.results.some((r) => r.status === "ok"));
  return p;
}

test("actual native report consumer reads the pinned file after path replacement", async () => {
  let reportPath, swaps = 0, opens = 0, closes = 0;
  const replace = (info) => {
    if (++swaps === 1) {
      fixtureFs.renameSync(reportPath, reportPath + ".opened");
      writeFileSync(reportPath + ".replacement", nativeFailureReport("OWN replacement report"));
      symlinkSync(reportPath + ".replacement", reportPath);
    }
    return info;
  };
  const p = await nativeReportControl((path) => { reportPath = path; writeFileSync(path, nativeFailureReport("OWN original opened report")); }, {
    // Both real stat boundaries are controlled so this same assertion falsifies
    // the old path-stat/path-read producer as well as testing the current one.
    statSync: (path) => replace(statSync(path)),
    fstatSync: (fd) => replace(fixtureFs.fstatSync(fd)),
    openSync: (...args) => { opens++; return fixtureFs.openSync(...args); },
    closeSync: (fd) => { closes++; return fixtureFs.closeSync(fd); },
  });
  assert.match(p.output, /OWN original opened report/);
  assert.doesNotMatch(p.output, /OWN replacement report/);
  assert.equal(swaps, 1); assert.equal(opens, 1); assert.equal(closes, 1);
});

test("actual native report consumer bounds growth after the descriptor stat", async () => {
  let path, reads = 0, bytesRead = 0, closes = 0;
  const p = await nativeReportControl((value) => { path = value; writeFileSync(path, nativeFailureReport("OWN report before growth")); }, {
    fstatSync: (fd) => { const info = fixtureFs.fstatSync(fd); fixtureFs.appendFileSync(path, " ".repeat(4 * 1024 * 1024)); return info; },
    readSync: (...args) => { reads++; const count = fixtureFs.readSync(...args); bytesRead += count; return count; },
    closeSync: (fd) => { closes++; return fixtureFs.closeSync(fd); },
  });
  assert.match(p.output, /Playwright summary unavailable: native report exceeds bounded summary input/);
  assert.doesNotMatch(p.output, /Playwright global\/launch error/);
  assert(reads > 0); assert.equal(bytesRead, 4 * 1024 * 1024 + 1); assert.equal(closes, 1);
});

for (const kind of ["symlink", "directory", "oversize"]) {
  test(`actual native report consumer refuses ${kind} without reading its contents`, async () => {
    let reads = 0, opens = 0, closes = 0;
    const p = await nativeReportControl((path) => {
      if (kind === "directory") mkdirSync(path);
      else if (kind === "symlink") { writeFileSync(path + ".target", nativeFailureReport("OWN symlink target must not be read")); symlinkSync(path + ".target", path); }
      else writeFileSync(path, " ".repeat(4 * 1024 * 1024 + 1));
    }, {
      openSync: (...args) => { const fd = fixtureFs.openSync(...args); opens++; return fd; },
      readSync: (...args) => { reads++; return fixtureFs.readSync(...args); },
      closeSync: (fd) => { closes++; return fixtureFs.closeSync(fd); },
    });
    assert.match(p.output, kind === "symlink" ? /Playwright summary unavailable: .*ELOOP/ : kind === "directory" ? /native report is not a regular file/ : /native report exceeds bounded summary input/);
    assert.doesNotMatch(p.output, /OWN symlink target must not be read/);
    assert.equal(reads, 0); assert.equal(closes, opens);
  });
}


test("actual owned lane-fixture failure reports child exit and pipe-close frontier", async () => {
  const fixture = readFileSync(join(root, "scripts/check-lane-delivery.mjs"), "utf8");
  const setupStart = fixture.indexOf("const q=s=>"), setupEnd = fixture.indexOf("function check(label,fn)", setupStart);
  const leaseStart = fixture.indexOf("function leaseTree(path)"), leaseEnd = fixture.indexOf("// P7: observed cross-device identity", leaseStart);
  assert(setupStart > 0 && setupEnd > setupStart && leaseStart > 0 && leaseEnd > leaseStart);
  const errors = [], context = vm.createContext({ ...fixtureFs, assert, createHash, spawn, spawnSync, scratchGit, dirname, join, tmpdir, process, setTimeout, clearTimeout, ROOT: root, passed: 0, failed: 0, console: { log: () => {}, error: (...args) => errors.push(args.join(" ")) } });
  // Real disposable files/kernel ownership, cooperative original close, then a
  // deliberately failed assertion: drive the unchanged actual failure producer.
  await vm.runInContext(`(async()=>{${fixture.slice(setupStart, setupEnd)}
${fixture.slice(leaseStart, leaseEnd)}
await leaseControl('OWN diagnostic transport control', async(f,c)=>{const a=c.start('OWN-diagnostic-child');assert.equal((await a.next()).event,'ENTER');a.resume();assert.equal((await a.closed).code,0);throw Error('OWN forced diagnostic assertion');});})()`, context);
  assert.equal(context.failed, 1, "the forced failure remains a failure");
  assert.match(errors[0], /FAIL OWN diagnostic transport control: OWN forced diagnostic assertion$/, errors.join("\n"));
  const row = errors.find((line) => line.startsWith("OWN fixture child "));
  assert(row, errors.join("\n"));
  const detail = JSON.parse(row.slice("OWN fixture child ".length));
  assert.equal(detail.label, "OWN-diagnostic-child");
  assert(detail.pid > 0); assert.deepEqual(detail.close, { code: 0, signal: null });
  assert.equal(detail.exitCode, 0); assert.equal(detail.signalCode, null);
  for (const event of ["spawn", "fixture-event", "exit", "close", "stdout-end", "stdout-close", "stderr-end", "stderr-close", "event-fd4-end", "event-fd4-close"]) assert(detail.trace.some((r) => r.event === event), event);
  assert(errors.some((line) => line.includes("OWN OWN-diagnostic-child stdout:") && line.includes("OWN OWN-diagnostic-child stderr:")));
});


test("actual observability startup refusal preserves diagnostics and joins the original child", async () => {
  const proof = readFileSync(join(root, "scripts/src/observability-proof.ts"), "utf8");
  const waitStart = proof.indexOf("async function waitReady("), waitEnd = proof.indexOf("\n// Parse a single", waitStart);
  const start = proof.indexOf("  const server = spawn(process.execPath", proof.indexOf("async function main()"));
  const end = proof.indexOf("    // ── drive real traffic", start);
  const finalStart = proof.indexOf("  } finally {", end), finalEnd = proof.indexOf("\n}\n\nmain().catch", finalStart);
  assert(waitStart > 0 && waitEnd > waitStart && start > 0 && end > start && finalStart > end && finalEnd > finalStart);
  const program = ts.transpileModule(`(async()=>{${proof.slice(waitStart, waitEnd)}\n${proof.slice(start, end)}\n${proof.slice(finalStart, finalEnd)}\n})()`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const own = mkdtempSync(join(tmpdir(), "observability-startup-refusal-"));
  try {
    for (const noisy of [false, true]) {
      const entry = join(own, noisy ? "noisy.mjs" : "refused.mjs"), output = [];
      const fixture = noisy
        ? 'process.stdout.write("OWN discarded first marker\\n"+"OWN bounded noise\\n".repeat(2000)+"OWN startup refusal tail\\n",()=>process.exit(37));'
        : 'process.stderr.write("OWN startup refusal reason\\n",()=>process.exit(37));';
      writeFileSync(entry, fixture);
      let original, joined = false, close = null, launchedEnv = null;
      const execute = (...args) => { launchedEnv = args[2].env; original = spawn(...args); original.once("close", (code, signal) => { joined = true; close = { code, signal }; }); return original; };
      const fixtureProcess = { execPath: process.execPath, env: { PATH: process.env.PATH ?? "", OWN_AMBIENT_SECRET: "public-fixture-sentinel", SIGNALGRID_TIER: "prod", SIGNALGRID_LIVE_INTEGRATIONS: "true", SIGNALGRID_PRODUCT_PROFILE: "assist", METRICS_TOKEN: "public-fixture-token" } };
      const context = vm.createContext({ spawn: execute, process: fixtureProcess, serverEntry: entry, PORT: 1, BASE: "http://127.0.0.1:1/api", Buffer, Date, AbortSignal, setTimeout, clearTimeout,
        fetch: async () => { throw Error("OWN health unavailable"); }, console: { error: (...args) => output.push(args.join(" ")) } });
      await assert.rejects(vm.runInContext(program, context), /server did not become ready/);
      assert(original && joined, "original child close is joined before the refusal returns");
      assert.deepEqual(close, { code: 37, signal: null });
      const text = output.join("\n");
      assert.match(text, /observability server refused:.*"code":37.*spawn=none/);
      assert.deepEqual(Object.keys(launchedEnv).sort(), ["DATABASE_URL", "LOG_LEVEL", "PATH", "PORT", "SIGNALGRID_PRODUCT_PROFILE"].sort());
      assert.equal(launchedEnv.SIGNALGRID_PRODUCT_PROFILE, "review-demo");
      assert.equal(launchedEnv.DATABASE_URL, "");
      assert.match(text, noisy ? /OWN startup refusal tail/ : /OWN startup refusal reason/);
      if (noisy) {
        assert(!text.includes("OWN discarded first marker"));
        const n = /server output \(last (\d+) chars\)/.exec(text);
        assert(n && Number(n[1]) <= 8000, "the actual continuously drained capture stays bounded");
      }
    }
    // The original process exits while its OWN retainer still holds the output
    // pipes. Release that retainer only after the production readiness loop has
    // observed exit and all its promise continuations have run. No sleep/race.
    {
      const entry = join(own, "late-pipe.mjs"), output = [];
      const retain = 'const fs=require("node:fs"),b=Buffer.alloc(1);while(fs.readSync(3,b,0,1,null)&&b[0]!==10){};fs.writeSync(2,"OWN late pipe refusal tail\\n");';
      writeFileSync(entry, `import {spawn} from "node:child_process";const c=spawn(process.execPath,["-e",${JSON.stringify(retain)}],{stdio:["ignore",1,2,3]});c.once("spawn",()=>process.exit(37));`);
      let original, joined = false, close = null, releaseState = null;
      let sawExit;
      const exitSeen = new Promise((done) => { sawExit = done; });
      const execute = (bin, args, options) => {
        original = spawn(bin, args, { ...options, stdio: [...options.stdio, "pipe"] });
        original.once("exit", () => sawExit());
        original.once("close", (code, signal) => { joined = true; close = { code, signal }; });
        return original;
      };
      const pause = (done) => {
        queueMicrotask(done);
        setImmediate(() => {
          releaseState = { exit: original.exitCode, joined, reported: output.some((s) => s.includes("observability server refused:")) };
          original.stdio[3].end("release\n");
        });
      };
      const context = vm.createContext({ spawn: execute, process: { execPath: process.execPath, env: {} }, serverEntry: entry, PORT: 1, BASE: "http://127.0.0.1:1/api", Buffer, Date, AbortSignal, setTimeout: pause,
        fetch: async () => { await exitSeen; throw Error("OWN unavailable health"); }, console: { error: (...args) => output.push(args.join(" ")) } });
      await assert.rejects(vm.runInContext(program, context), /server did not become ready/);
      assert.deepEqual(close, { code: 37, signal: null });
      assert(joined && releaseState && releaseState.exit === 37 && !releaseState.joined, "real exit preceded the remaining pipe data and original close");
      assert.equal(releaseState.reported, false, "refusal must not be reported before the original close");
      assert.match(output.join("\n"), /OWN late pipe refusal tail/);
    }
    // A synthetic deadline advances only after an actual OWN child announces
    // readiness-to-block on a pipe. Exercise the real timeout cleanup, not time.
    {
      const entry = join(own, "unready.mjs"), output = [];
      writeFileSync(entry, 'import fs from "node:fs";fs.writeSync(1,"OWN running but unready\\n");const b=Buffer.alloc(1);fs.readSync(3,b,0,1,null);');
      let original, joined = false, close = null, ready = false, announced;
      const announcement = new Promise((done) => { announced = done; });
      const execute = (bin, args, options) => {
        original = spawn(bin, args, { ...options, stdio: [...options.stdio, "pipe"] });
        original.stdout.on("data", () => { ready = true; announced(); });
        original.once("close", (code, signal) => { joined = true; close = { code, signal }; });
        return original;
      };
      const context = vm.createContext({ spawn: execute, process: { execPath: process.execPath, env: {} }, serverEntry: entry, PORT: 1, BASE: "http://127.0.0.1:1/api", Buffer, Date: { now: () => ready ? 15000 : 0 }, AbortSignal, setTimeout, clearTimeout,
        fetch: async () => { await announcement; throw Error("OWN unavailable health"); }, console: { error: (...args) => output.push(args.join(" ")) } });
      await assert.rejects(vm.runInContext(program, context), /server did not become ready/);
      assert(joined, "timeout returns only after the original child close");
      assert.deepEqual(close, { code: null, signal: "SIGKILL" });
      assert.match(output.join("\n"), /observability server refused:.*"code":null,"signal":"SIGKILL"/);
      assert.match(output.join("\n"), /OWN running but unready/);
    }
  } finally { rmSync(own, { recursive: true, force: true }); }
});


test("actual handEpisodes abnormal shell retains its result before cleanup", () => {
  const handSource = readFileSync(join(root, "scripts/check-lane-delivery.mjs"), "utf8");
  const start = handSource.indexOf("function handEpisodes("), end = handSource.indexOf("\nconst cases=[", start);
  assert(start > 0 && end > start, "actual handEpisodes source boundaries must exist");
  let actual, ownRoot, loggedBeforeCleanup = false;
  const records = [];
  const context = { assert, ROOT: root, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync,
    join, tmpdir, createHash, scratchGit, process, Buffer,
    console: { error: (line) => { loggedBeforeCleanup = existsSync(ownRoot); records.push(line); } },
    bashNoRc: (args, options) => {
      assert.equal(args[0], "-c");
      assert.equal(options.timeout, 10000, "the actual fixture readiness bound must stay unchanged");
      ownRoot = options.cwd;
      // A genuine owned shell emits both streams, then execs its sole sleeper.
      // The EXISTING 10000ms spawnSync timeout produces real error/signal fields.
      actual = spawnSync("/bin/bash", ["--noprofile", "--norc", "-c",
        "printf 'OWN_STDOUT_START\\n'; printf '%08000d' 0; printf '\\nOWN_STDOUT_END\\n'; " +
        "{ printf 'OWN_STDERR_START\\n'; printf '%08000d' 0; printf '\\nOWN_STDERR_END\\n'; } >&2; exec /bin/sleep 30"],
        { ...options, stdio: ["ignore", "pipe", "pipe"] });
      return actual;
    },
  };
  assert.throws(() => vm.runInNewContext(handSource.slice(start, end) + "\nhandEpisodes([]);", context),
    (error) => error.code === "ERR_ASSERTION");
  assert.equal(actual.status, null);
  assert.equal(actual.error?.code, "ETIMEDOUT");
  assert.equal(actual.signal, "SIGTERM");
  assert(actual.pid > 0);
  assert.equal(existsSync(ownRoot), false, "original finally still removes its owned fixture");
  assert.equal(records.length, 1, "actual abnormal-shell details must survive the assertion and cleanup");
  assert.equal(loggedBeforeCleanup, true);
  const prefix = "OWN handEpisodes outer failure ";
  assert(records[0].startsWith(prefix));
  const detail = JSON.parse(records[0].slice(prefix.length));
  assert.equal(detail.pid, actual.pid); assert.equal(detail.status, actual.status); assert.equal(detail.signal, actual.signal);
  assert.deepEqual(detail.error, { code: actual.error.code, message: actual.error.message });
  assert(Number.isFinite(detail.elapsedMs) && detail.elapsedMs >= 0);
  assert.equal(detail.stdoutBytes, Buffer.byteLength(actual.stdout)); assert.equal(detail.stderrBytes, Buffer.byteLength(actual.stderr));
  for (const [name, marker] of [["stdout", "STDOUT"], ["stderr", "STDERR"]]) {
    assert.equal(detail[name + "Truncated"], true); assert(detail[name].length <= 4096);
    assert.match(detail[name], new RegExp("OWN_" + marker + "_START")); assert.match(detail[name], new RegExp("OWN_" + marker + "_END"));
  }
});
