import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { classifyStep, readStepReports } from "../../../lib/preflight-verdict.mjs";
import { checkOutcome } from "../../../raised-hands.mjs";
import { registeredSteps, registeredProofs } from "../../../check-launch-proof-bindings.mjs";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const source = readFileSync(new URL("../../../preflight.mjs", import.meta.url), "utf8");
const emitter = readFileSync(new URL("../../../verify-all.mjs", import.meta.url), "utf8");
const loopStart = source.indexOf("for (const step of STEPS) {");
const loopEnd = source.indexOf('\nconsole.log("\\n── preflight summary', loopStart);
assert(loopStart > 0 && loopEnd > loopStart);
const loop = source.slice(loopStart, loopEnd);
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

async function produce(steps) {
  const context = {
    STEPS: steps, results: [], failed: null, slice: null, slicePlan: null,
    quick: false, nativeExclusion: { excluded: false }, sliceRows: [], repo: root,
    classifyStep, ensureCloudQualificationLease: () => {},
    // Only this deterministic Node fixture runs. No full entrypoint or benchmark worker.
    spawnSync, process: { env: {}, stdout: { write: () => {} } },
    console: { log: () => {}, error: () => {} },
  };
  const c = vm.createContext(context);
  await vm.runInContext(`(async()=>{${loop}})()`, c, { timeout: 1000 });
  return { results: context.results, failed: context.failed };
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

test("actual live registry keeps strict local stall and throughput gates", async () => {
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
    assert.deepEqual(first.cmd, ["node", "scripts/raised-hands.mjs", "--check"]);
    assert(rows.every((s) => typeof s.reportOnly === "boolean"));
    const bench = rows.find((s) => s.cmd.includes("bench:decision-throughput"));
    assert(bench && !bench.cmd.includes("--report-inconclusive"));
    assert.equal(checkOutcome([], ["heartbeat:fixture stalled"], { warn: first.cmd.includes("--warn") }).code, 1);
  }
});

test("strict refusal stops the actual producer before later expensive work", async () => {
  const strict = child("strict stall fixture", "stalled", {}, checkOutcome([], ["heartbeat:fixture stalled"]).code);
  const later = child("later expensive fixture", "SHOULD NOT RUN");
  const p = await produce([strict, later]);
  assert.equal(p.failed, strict.name);
  assert.equal(p.results.length, 0);
});
