#!/usr/bin/env node
// Preflight↔CI parity — a gate that runs only locally is not a gate.
//
// scripts/preflight.mjs is described as "a complete mirror of the CI jobs that
// need NOTHING BUT NODE", and its header asks that the two lists be kept "in
// lockstep". But it only ever worried about ONE direction:
//
//     "a proof that runs in CI but not here would let a red build pass preflight"
//
// The reverse gap is worse, and it is the one that had actually opened. FIVE
// preflight gates ran in no workflow at all:
//
//   scripts/check-doc-orphans.mjs
//   scripts/check-pagination-truncation.mjs
//   proof:absent-collection
//   scripts/check-decision-port-parity.mjs
//   proof:dual-control
//
// Three of those were added recently and never wired up, which is the honest
// reason this check exists: guards against silent drift were left where they
// could not fail a pull request.
//
// The first version of this file said SEVEN and named `review-invariants.mjs` as
// the worst offender. That was WRONG, and the way it was wrong is the point:
// CI ran it as `pnpm run review:invariants`, an npm-script ALIAS, while the check
// searched for the script PATH. Colons are not hyphens, so the substring never
// matched and a gate that had been running all along was reported as running
// nowhere. Same for `check-proof-counts.mjs`. See `wired()` below.
//
// A guard that runs in preflight but not in CI does not fail a pull request. So
// the drift it exists to catch lands on the branch unchallenged, while the guard
// keeps reporting green to whoever runs it locally afterwards — it does not even
// leave a red mark to find later. It is the same shape as every other defect this
// repo keeps finding: something that reports success while not doing its job.
//
// This closes it in the direction that was missing: every command preflight runs
// must be referenced by SOME workflow. Being referenced is a weaker claim than
// being run on every PR (a workflow may be scheduled, or gated by paths), but it
// is the strongest claim checkable without executing GitHub's workflow semantics,
// and it catches the real failure — a gate nobody wired up at all.
//
// It also carries a SECOND, closely-related law (added 2026-09-06): a proof that
// decides for itself that it cannot run, prints SKIPPED and exits 0 must be
// CLASSIFIED as a skip in both runners, never counted green. Same defect shape as
// an unwired gate — something reporting success while proving nothing. See the
// "self-skipping proofs" section at the bottom.
//
//   node scripts/check-preflight-ci-parity.mjs
//   node scripts/check-preflight-ci-parity.mjs --self-test
//   node scripts/check-preflight-ci-parity.mjs --list-self-skipping-proofs

import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MIRRORED, NOT_A_GATE, classifyCiJobs, enumerateCiJobs, readCiWorkflows } from "./lib/ci-jobs.mjs";
import { classifyStep, expectFor } from "./lib/preflight-verdict.mjs";
import { ENV, SEP, gateWiredIn, maskQuoted, runCommands, runSteps, stripYamlComments } from "./lib/workflow-invocation.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WORKFLOW_DIR = join(repo, ".github/workflows");

// Gates that intentionally run ONLY locally. DELIBERATELY EMPTY, and asserted so
// below: every entry here is a gate that cannot fail a pull request, so the honest
// default is that there are none. The staleness loop over this map therefore
// asserts nothing today — that is correct, not an oversight, and the assertion
// after this map states the reason rather than leaving an empty loop to read as a
// forgotten TODO. Add an entry (with the reason it cannot run in CI) only when a
// gate genuinely cannot, and the loop will start guarding it.
const LOCAL_ONLY = new Map([
  // ["some:gate", "why it cannot run in CI"],
]);
// The reason the map is empty, made checkable: if it is EVER non-empty, every
// entry must carry a non-empty reason. This keeps "empty on purpose" honest
// without pretending there is a local-only gate when there is not.
for (const [gate, reason] of LOCAL_ONLY) {
  if (!reason || !String(reason).trim()) {
    console.error(`  ✗ LOCAL_ONLY entry "${gate}" has no reason — a silent exemption is the thing this gate forbids.`);
    process.exit(1);
  }
}

// Gates CI runs WEAKER than preflight: `node scripts/x.mjs … --warn`, which the
// wiring check below credits as the same gate even though CI cannot fail on its
// main finding. Same rule as LOCAL_ONLY: every weakening is declared with a reason,
// an undeclared `--warn` fails, and a declaration CI no longer uses is stale.
// ponytail: matches only the `node scripts/x.mjs … --warn` form; an alias run with
// `-- --warn` is not seen. Widen when a second warn-only gate uses an alias.
const CI_WARN_ONLY = new Map([
  ["scripts/raised-hands.mjs", "DR-054 §5 (2026-09-24): stalls are other lanes' clocks — a Mac quiet 9h turned mainline red until the next push. CI warns on stalls; register integrity still fails. Since the gate audit (2026-11-23) preflight warns too (it failed every PR's Mac slice 4 on another lane's heartbeat); the fatal form runs hourly and on mainline in raised-hands.yml `stall-gate`. Owner ruling 2026-11-23 (PR #2604) ratified the local change."],
]);
/** Pure: every `scripts/x.mjs` a workflow invokes via `node` with `--warn` among its flags. */
export function warnInvoked(rawWorkflowText) {
  const out = new Set();
  for (const m of stripYamlComments(rawWorkflowText).matchAll(/node\s+(scripts\/[\w./-]+\.mjs)((?:[ \t]+--?[\w=-]+)*)/g)) {
    if (/(^|\s)--warn(?![\w-])/.test(m[2])) out.add(m[1]);
  }
  return out;
}

const preflight = readFileSync(join(repo, "scripts/preflight.mjs"), "utf8");

// A workflow may invoke a gate by its PATH (`node scripts/x.mjs`) or through an
// npm-script ALIAS (`pnpm run review:invariants`). Matching only the path was the
// first version's bug, and it produced a false positive with real consequences:
// it reported `review-invariants.mjs` — the repo's automated second reviewer — as
// running nowhere, when CI had been running it as `pnpm run review:invariants`
// all along. Colons are not hyphens, and a substring search cannot know that.
//
// So resolve package.json's scripts into path -> [alias] and accept either form.
// The lesson is the one this whole file is about: a checker that cannot see a
// gate is indistinguishable from a gate that is not there, and it will happily
// invent work.
const pkgScripts = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).scripts ?? {};
const aliasesFor = new Map();
for (const [name, cmd] of Object.entries(pkgScripts)) {
  const m = /scripts\/([a-z0-9-]+\.mjs)/.exec(cmd ?? "");
  if (!m) continue;
  const list = aliasesFor.get(m[1]) ?? [];
  list.push(name);
  aliasesFor.set(m[1], list);
}

// ── Self-skipping proofs: DERIVED from scripts/src/*.ts, never hand-listed ────
//
// Five proofs (audit-ledger-pg, decision-store-pg, session-store-pg,
// backup-restore, db-role-split) open with
//
//     const url = process.env.DATABASE_URL;
//     if (!url) { console.log("… SKIPPED (DATABASE_URL unset …)"); process.exit(0); }
//
// so on any machine without a Postgres they print one line, exit 0, and are
// indistinguishable from a pass. `validate-sim-macos.sh` counted all five as PASSED
// and `preflight.mjs` printed "ok" beside each one it runs. That is the exact defect
// this file already exists to catch, one layer in: a gate reporting success while
// executing none of what it claims.
//
// The set is DERIVED from the sources, so a sixth self-skipping proof cannot arrive
// unnoticed — it fails this gate until it is classified in both runners.
// `scripts/src/e2e/` is deliberately out of scope (it belongs to the e2e runner and
// holds no proofs); the readdir is non-recursive, which is what enforces that.
const SRC_DIR = join(repo, "scripts/src");

/** Pure. `sources` is a Map of filename -> file text. Returns Map filename -> ENV
 *  name for every file that self-skips (exits 0) when that env var is missing. */
export function selfSkippingSources(sources) {
  const found = new Map();
  for (const [file, text] of sources) {
    const lines = text.split("\n");
    // id -> ENV, from `const id = process.env.ENV;`
    const envOf = new Map();
    for (const l of lines) {
      const m = /^\s*const\s+([A-Za-z_$][\w$]*)\s*=\s*process\.env\.([A-Z][A-Z0-9_]*)\s*;?\s*$/.exec(l);
      if (m) envOf.set(m[1], m[2]);
    }
    for (let i = 0; i < lines.length; i += 1) {
      const g = /^\s*if\s*\(\s*!\s*([A-Za-z_$][\w$]*)\s*\)\s*\{\s*$/.exec(lines[i]);
      if (!g || !envOf.has(g[1])) continue;
      // The skip body is short by construction: a log line and the exit. Six lines
      // of lookahead is generous and keeps this from matching an unrelated later
      // `process.exit(0)` further down the file.
      const body = lines.slice(i + 1, i + 7).join("\n");
      if (!/console\.log\(.*\bSKIPPED\b/.test(body)) continue;
      if (!/process\.exit\(\s*0\s*\)/.test(body)) continue;
      found.set(file, envOf.get(g[1]));
      break;
    }
  }
  return found;
}

/** Live: read scripts/src/*.ts (non-recursive) and resolve each self-skipping
 *  source to the `proof:*` script name that runs it. Returns Map name -> ENV. */
function liveSelfSkippingProofs() {
  const files = readdirSync(SRC_DIR).filter((f) => f.endsWith(".ts"));
  // FLOOR. Finding no sources means the layout moved, not that nothing self-skips.
  if (files.length < 1) {
    console.error(`  ✗ scripts/src holds no .ts files — the derivation for self-skipping proofs is broken, not clean.`);
    process.exit(1);
  }
  const sources = new Map(files.map((f) => [f, readFileSync(join(SRC_DIR, f), "utf8")]));
  const skipping = selfSkippingSources(sources);
  // source file -> proof script name, from the scripts package's own registrations.
  const scriptsPkg = JSON.parse(readFileSync(join(repo, "scripts/package.json"), "utf8")).scripts ?? {};
  const nameOfFile = new Map();
  for (const [name, cmd] of Object.entries(scriptsPkg)) {
    const m = /\.\/src\/([A-Za-z0-9._-]+\.ts)/.exec(cmd ?? "");
    if (m) nameOfFile.set(m[1], name);
  }
  const out = new Map();
  for (const [file, env] of skipping) {
    const name = nameOfFile.get(file);
    // A self-skipping source nobody runs is not a gate at all; report it rather
    // than drop it silently, because dropping it is how the set shrinks unnoticed.
    if (!name) {
      out.set(`__UNREGISTERED_SOURCE__:${file}`, env);
      continue;
    }
    out.set(name, env);
  }
  return out;
}

// `--list-self-skipping-proofs` is the machine-readable face of the same
// derivation, so validate-sim-macos.sh can name its skip rows without typing a
// list. One `<proof:name> <ENV>` per line. Must print before any other output.
if (process.argv.includes("--list-self-skipping-proofs")) {
  for (const [name, env] of [...liveSelfSkippingProofs()].sort()) console.log(`${name} ${env}`);
  process.exit(0);
}

// Each STEPS entry is `cmd: ["node", "scripts/x.mjs"]` or `["pnpm", "run", "x"]`.
// Reduce both to the identifying token a workflow would have to mention.
//
// THE `--self-test` FLAG IS PRESERVED, not dropped. A gate is registered TWICE in
// preflight — the real run and its `--self-test` — and dropping the flag collapsed
// both to one token, so a workflow that ran only the real gate credited the
// self-test step too, even though CI never executed it. The token now carries
// ` --self-test` so a self-test step is only satisfied by a workflow that actually
// runs `--self-test`. CI already registers every self-test step this way.
/**
 * Drop whole-line JS comments before the STEPS scan.
 *
 * `stripYamlComments` below exists because "a workflow that merely NAMES a gate in a
 * `# comment` was credited" — and the identical hole sat on the PREFLIGHT side of the
 * same file, unstripped. Comment a step out:
 *
 *     // TEMPORARILY DISABLED while the fixture is rebuilt:
 *     // { name: "Proof: audit-ledger", cmd: ["pnpm", "run", "proof:audit-ledger"] },
 *
 * and `gatesIn` still extracted `proof:audit-ledger` (verified 2026-09-06), so this
 * checker — and the "N preflight gates" figure it prints — reported a gate that no
 * longer runs anywhere. A disabled gate reported as registered is worse than a
 * missing one: nobody goes looking.
 *
 * Deliberately conservative: only lines whose FIRST non-space characters are `//`.
 * That is exactly the commented-out-code shape, and it cannot touch a `//` inside a
 * string on a live line (a URL in a `bash -c` gate, for instance).
 */
export function stripCommentedLines(source) {
  return source
    .split("\n")
    .map((line) => (/^\s*\/\//.test(line) ? "" : line))
    .join("\n");
}

function gatesIn(rawSource) {
  const source = stripCommentedLines(rawSource);
  const out = [];
  for (const m of source.matchAll(/cmd:\s*\[([^\]]+)\]/g)) {
    const parts = m[1].replace(/["']/g, "").split(",").map((s) => s.trim());
    const suffix = parts.includes("--self-test") ? " --self-test" : "";
    if (parts[0] === "node" && parts[1]) out.push(parts[1] + suffix);
    else if (parts[0] === "pnpm" && parts[1] === "run" && parts[2]) out.push(parts[2] + suffix);
    else if (parts[0] === "bash") {
      // A `bash -c "…"` gate used to be dropped here while the comment claimed the
      // workflow scan caught it "via the script names it invokes" — it did not: a
      // gate with no key was simply never compared, so a bash-registered gate could
      // vanish from CI with this checker green (backlog row 10's third defect).
      // Reduce it to its pnpm-run / script tokens; a bash gate that yields NO
      // extractable token fails the parity check loudly instead of being skipped.
      const inner = m[1];
      const keys = [
        ...[...inner.matchAll(/pnpm run ([a-z0-9:_-]+)/g)].map((x) => x[1]),
        ...[...inner.matchAll(/scripts\/[a-z0-9./_-]+\.(?:mjs|sh)/g)].map((x) => x[0]),
      ];
      if (keys.length === 0) out.push(`__UNPARSEABLE_BASH_GATE__:${inner.slice(0, 60)}`);
      // A direct `["bash", "scripts/x.sh", "--self-test"]` keeps the suffix like the
      // `node` branch does (2026-10-08): without it the pair collapsed to one token and
      // a workflow running `bash scripts/x.sh --self-test` could never credit it — the
      // `invokes()` lookahead refuses a self-test line as the plain gate.
      else out.push(...keys.map((k) => (suffix && k.startsWith("scripts/") ? k + suffix : k)));
    }
  }
  return out;
}
const gates = gatesIn(preflight);

/**
 * Pure: the path of every `["bash", "-c", "… git diff --exit-code|--quiet [--] <path> …"]` step whose
 * command lacks `git ls-files --error-unmatch <path> … &&` for that path.
 *
 * `git diff --exit-code <path>` reports NOTHING for a path git does not track, so a generated
 * file that was never committed (or was deleted) reads as "in sync" over no comparison at all.
 * The SBOM step ran without the guard its three siblings and supply-chain.yml carry; a guard
 * that is only a convention is what the next step forgets. Any hit is FATAL below.
 * The bash string is captured whole (not the `[...]` array — a `[ -f x ]` test bracket ends
 * that early), the guard must name the path exactly and gate what follows with `&&` (so
 * `… || true` and `…;` do not count), and `--quiet` is `--exit-code` by another name.
 * ponytail: reads only the `bash -c` string shape; an argv-form `["git", "diff", …]` step
 * cannot carry a guard at all and is not seen here.
 */
export function unguardedDiffSteps(rawSource) {
  const out = [];
  for (const m of stripCommentedLines(rawSource).matchAll(/cmd:\s*\[\s*["']bash["']\s*,\s*["']-c["']\s*,\s*(["'`])((?:(?!\1)[^\\]|\\.)*)\1/g)) {
    const cmd = m[2];
    const guarded = new Set([...cmd.matchAll(/git ls-files --error-unmatch ([^\s>&;|]+)[^;|]*?&&/g)].map((g) => g[1]));
    for (const d of cmd.matchAll(/git diff ([^"&;|<>]*)/g)) {
      if (!/(^|\s)--(exit-code|quiet)(\s|$)/.test(d[1])) continue;
      for (const path of d[1].split(/\s+/).filter((t) => t && !t.startsWith("-"))) {
        if (!guarded.has(path)) out.push(path);
      }
    }
  }
  return out;
}

// The breadth lane's gates (scripts/verify-breadth.mjs) are held to the SAME
// rule — a proof that runs only on a developer's machine is not a gate — but
// CI invokes the lane as one step (`pnpm run verify:breadth`), so each of its
// gates is wired exactly when the RUNNER is. Checked, not assumed: if no
// workflow RUNS the runner (a run line in command position — see
// breadthLaneWiredIn), the lane is reported unwired once below.
const breadthSource = readFileSync(join(repo, "scripts/verify-breadth.mjs"), "utf8");
const breadthGates = new Set(gatesIn(breadthSource));
gates.push(...breadthGates);

const workflows = readdirSync(WORKFLOW_DIR).filter((f) => /\.ya?ml$/.test(f));
const blob = workflows.map((f) => readFileSync(join(WORKFLOW_DIR, f), "utf8")).join("\n");

if (gates.length === 0) {
  console.error(
    "✗ parsed no gates out of scripts/preflight.mjs — the STEPS shape changed, so this\n" +
      "  check is no longer reading it and therefore no longer checking anything.",
  );
  process.exit(1);
}

let problems = 0;
const localOnlyHit = [];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export { gateWiredIn, maskQuoted, runCommands, runSteps, stripYamlComments };

/** Pure: does a workflow RUN the breadth lane (scripts/verify-breadth.mjs) — as
 *  `node scripts/verify-breadth.mjs` or its npm alias `pnpm run verify:breadth`,
 *  in command position? It was `blob.includes(...)`, which a YAML comment, an
 *  `echo`, or the lane's own `--self-test` step all satisfied, and every one of
 *  the lane's gates was credited off that. It reuses gateWiredIn, so it inherits
 *  the same rules (comments stripped, quotes masked, `--self-test` is not the
 *  plain run) and the same KNOWN LIMITS (`|| true`, `if:`, `continue-on-error`). */
export function breadthLaneWiredIn(rawWorkflowText, aliasMap = new Map()) {
  return gateWiredIn("scripts/verify-breadth.mjs", rawWorkflowText, aliasMap);
}

/** Pure: the `node scripts/<x>.mjs … --self-test` run commands in a workflow that are NOT behind
 *  scripts/lib/expect-output.mjs — each one passes CI on exit code alone, so a module that skips
 *  its own body (exits 0, prints nothing) goes green. The wrapper's own self-test is exempt: it is
 *  the thing doing the asserting. Comments and quoted text are stripped, as gateWiredIn does. */
export function unwrappedSelfTests(rawWorkflowText) {
  const commands = runCommands(stripYamlComments(rawWorkflowText)).map(maskQuoted).join("\n");
  const re = new RegExp(`${SEP}${ENV}(node[ \\t]+scripts/[^\\s;&|()]+\\.mjs)((?:[ \\t]+[^\\s;&|()]+)*)`, "gm");
  const out = [];
  for (const m of commands.matchAll(re)) {
    if (!m[2].split(/\s+/).includes("--self-test")) continue;
    if (m[1].endsWith("scripts/lib/expect-output.mjs")) continue;
    out.push(`${m[1]}${m[2]}`.replace(/\s+/g, " "));
  }
  return out;
}

/** Gates whose CI run line must carry a flag, or the run is a different (weaker) check.
 *  A flag is a claim the gate checks about its own checkout; remove or misspell it on the
 *  run line and every other gate stays green (measured 2026-10-08), so the run line is
 *  pinned here, by gate path -> { flag, why }. */
export const REQUIRED_RUN_FLAGS = new Map([
  [
    "scripts/check-sim-result-provenance.mjs",
    { flag: "--require-history", why: "without it the CI provenance run only REPORTS an unresolvable sha instead of failing on it" },
  ],
]);

/** Pure: does some run: step invoke `node <script>` in command position with `flag` as a
 *  whole argument, on an invocation that is NOT the `--self-test` run? Comments are
 *  stripped and quotes masked (as gateWiredIn does), so a comment, an `echo`, a quoted
 *  string or a misspelling (`--require-histroy`, `--require-history-x`) does not carry
 *  the flag. Each invocation's whole argument list is judged: the flag on the
 *  `--self-test` line (before or after it) is the self-test, not the real run, and must
 *  not let CI drop the flag from the plain run. */
export function runLineCarriesFlag(script, flag, rawWorkflowText) {
  const commands = runCommands(stripYamlComments(rawWorkflowText)).map(maskQuoted);
  const re = new RegExp(`${SEP}${ENV}node[ \\t]+${escapeRe(script)}((?:[ \\t]+[^\\s;&|()]+)*)`, "gm");
  for (const m of commands.join("\n").matchAll(re)) {
    const args = m[1].split(/\s+/).filter(Boolean);
    if (args.includes(flag) && !args.includes("--self-test")) return true;
  }
  return false;
}

/** True when a workflow invokes this gate by path OR by any npm-script alias —
 *  or, for a breadth-lane gate, when a workflow RUNS the lane runner. */
const breadthRunnerWired = breadthLaneWiredIn(blob, aliasesFor);
function wired(gate) {
  if (breadthGates.has(gate) && breadthRunnerWired) return true;
  return gateWiredIn(gate, blob, aliasesFor);
}

// ── self-test: a mention is not a run, and a --self-test step needs its own run ─
function selfTest() {
  const checks = [];
  const aliasMap = new Map([["review-invariants.mjs", ["review:invariants"]]]);

  checks.push(["a gate named only in a YAML comment is NOT credited", gateWiredIn("scripts/check-x.mjs", "steps:\n  # runs scripts/check-x.mjs by hand\n") === false]);
  checks.push(["a real `node` run is credited", gateWiredIn("scripts/check-x.mjs", "  - run: node scripts/check-x.mjs\n") === true]);
  checks.push(["a real run with a trailing YAML comment is still credited", gateWiredIn("scripts/check-x.mjs", "  - run: node scripts/check-x.mjs  # nightly\n") === true]);
  checks.push(["a plain run does not credit a separately-registered --self-test step", gateWiredIn("scripts/check-x.mjs --self-test", "  - run: node scripts/check-x.mjs\n") === false]);
  checks.push(["a --self-test run credits the --self-test step", gateWiredIn("scripts/check-x.mjs --self-test", "  - run: node scripts/check-x.mjs --self-test\n") === true]);
  checks.push(["a lone --self-test run does not credit the plain gate", gateWiredIn("scripts/check-x.mjs", "  - run: node scripts/check-x.mjs --self-test\n") === false]);
  checks.push(["a path gate run via its pnpm alias is credited", gateWiredIn("scripts/review-invariants.mjs", "  - run: pnpm run review:invariants\n", aliasMap) === true]);
  checks.push(["a shorter gate name does not borrow a longer one's invocation", gateWiredIn("proof:live", "  - run: pnpm run proof:live-fleet\n") === false]);

  // ── the breadth lane is credited from a real run line, never a mention ─────
  const breadthAlias = new Map([["verify-breadth.mjs", ["verify:breadth"]]]);
  checks.push(["breadth lane: a YAML comment naming `pnpm run verify:breadth` credits nothing", breadthLaneWiredIn("steps:\n  # pnpm run verify:breadth\n", breadthAlias) === false]);
  checks.push(["breadth lane: `run: echo pnpm run verify:breadth` credits nothing", breadthLaneWiredIn("  - run: echo pnpm run verify:breadth\n", breadthAlias) === false]);
  checks.push(["breadth lane: a lone `node scripts/verify-breadth.mjs --self-test` step credits nothing", breadthLaneWiredIn("  - run: node scripts/verify-breadth.mjs --self-test\n", breadthAlias) === false]);
  checks.push(["breadth lane: `run: pnpm run verify:breadth` is credited", breadthLaneWiredIn("  - run: pnpm run verify:breadth\n", breadthAlias) === true]);
  checks.push(["breadth lane: `run: node scripts/verify-breadth.mjs` is credited", breadthLaneWiredIn("  - run: node scripts/verify-breadth.mjs\n", breadthAlias) === true]);
  const PV = "scripts/check-sim-result-provenance.mjs", PF = "--require-history";
  checks.push(["required flag: the plain run line without the flag does not carry it", runLineCarriesFlag(PV, PF, "  - run: node scripts/check-sim-result-provenance.mjs\n") === false]);
  checks.push(["required flag: a misspelt flag does not carry it", runLineCarriesFlag(PV, PF, "  - run: node scripts/check-sim-result-provenance.mjs --require-histroy\n") === false]);
  checks.push(["required flag: a longer flag does not carry it", runLineCarriesFlag(PV, PF, "  - run: node scripts/check-sim-result-provenance.mjs --require-history-x\n") === false]);
  checks.push(["required flag: the flag in a comment or an echo does not carry it", runLineCarriesFlag(PV, PF, "  - run: node scripts/check-sim-result-provenance.mjs # --require-history\n  - run: echo node scripts/check-sim-result-provenance.mjs --require-history\n") === false]);
  checks.push(["required flag: the flag on the --self-test step does not carry it for the plain run", runLineCarriesFlag(PV, PF, "  - run: node scripts/check-sim-result-provenance.mjs --self-test --require-history\n") === false]);
  checks.push(["required flag: the flag before --self-test does not carry it either", runLineCarriesFlag(PV, PF, "  - run: node scripts/check-sim-result-provenance.mjs --require-history --self-test\n") === false]);
  checks.push(["required flag: a --self-test step does not mask the real run line that carries it", runLineCarriesFlag(PV, PF, "  - run: node scripts/check-sim-result-provenance.mjs --self-test\n  - run: node scripts/check-sim-result-provenance.mjs --require-history\n") === true]);
  checks.push(["required flag: the real run line is credited", runLineCarriesFlag(PV, PF, "  - run: node scripts/check-sim-result-provenance.mjs --require-history\n") === true]);
  checks.push(["required flag: the flag may come after another argument", runLineCarriesFlag(PV, PF, "  - run: node scripts/check-sim-result-provenance.mjs --x --require-history\n") === true]);
  checks.push(["required flag: LIVE positive control — every REQUIRED_RUN_FLAGS entry is carried by the real workflows", [...REQUIRED_RUN_FLAGS].every(([sc, { flag }]) => runLineCarriesFlag(sc, flag, blob))]);
  checks.push(["breadth lane: LIVE positive control — the real workflows run the lane (the fix cannot pass by never crediting)", breadthLaneWiredIn(blob, aliasesFor) === true]);

  // ── self-skipping-proof derivation: it must FIND the shape and REJECT lookalikes
  const SELF_SKIP_SRC = [
    'const url = process.env.DATABASE_URL;',
    'if (!url) {',
    '  console.log("Thing proof: SKIPPED (DATABASE_URL unset).");',
    "  process.exit(0);",
    "}",
  ].join("\n");
  checks.push([
    "SYNTHETIC VIOLATION: a proof that logs SKIPPED and exits 0 on a missing env var is DETECTED",
    selfSkippingSources(new Map([["thing-proof.ts", SELF_SKIP_SRC]])).get("thing-proof.ts") === "DATABASE_URL",
  ]);
  checks.push([
    "a proof that REFUSES (exit 1) without the env var is not a self-skip",
    selfSkippingSources(new Map([["r.ts", SELF_SKIP_SRC.replace("process.exit(0)", "process.exit(1)")]])).size === 0,
  ]);
  checks.push([
    "a mid-run section that reports SKIPPED without exiting is not a self-skip",
    selfSkippingSources(new Map([["s.ts", 'const t = "x";\nconsole.log("  ~ SKIPPED (reported, not counted): no licence");\n']])).size === 0,
  ]);
  checks.push([
    "a guard on a plain local (not process.env) is not a self-skip",
    selfSkippingSources(new Map([["l.ts", SELF_SKIP_SRC.replace("process.env.DATABASE_URL", 'argv[2] ?? ""')]])).size === 0,
  ]);
  // The LIVE half: the derivation must still find the five real sources. A parse
  // that drifts to zero would make every classification check above vacuous.
  const liveSkip = [...liveSelfSkippingProofs().keys()].filter((k) => !k.startsWith("__"));
  checks.push([`LIVE: ${liveSkip.length} self-skipping proof(s) derived from scripts/src/*.ts (floor 1)`, liveSkip.length >= 1]);

  // ── the same comment rule on the PREFLIGHT side, not just the workflow side ──
  const liveStep = '  { name: "X", cmd: ["pnpm", "run", "proof:x"] },';
  checks.push(["a live STEPS entry is extracted", stripCommentedLines(liveStep).includes("proof:x")]);
  checks.push([
    "SYNTHETIC VIOLATION: a COMMENTED-OUT STEPS entry is NOT counted as a registered gate",
    stripCommentedLines(`  // ${liveStep.trim()}`).trim() === "",
  ]);
  checks.push([
    "a `//` inside a live line (a URL in a bash gate) is NOT stripped",
    stripCommentedLines('  { cmd: ["bash", "-c", "curl https://x/y && pnpm run z"] },').includes("https://x/y"),
  ]);
  checks.push([
    "a trailing `//` comment after real code keeps the code",
    stripCommentedLines(`${liveStep} // note`).includes("proof:x"),
  ]);

  checks.push([`LIVE: ${gates.length} preflight gate token(s) parsed`, gates.length > 0]);
  checks.push(["SYNTHETIC VIOLATION: a CI step running a gate with --warn is DETECTED", warnInvoked("  - run: node scripts/check-x.mjs --check --warn\n").has("scripts/check-x.mjs")]);
  checks.push(["a --warn only in a YAML comment, or a --warning flag, is not", warnInvoked("  - run: node scripts/check-x.mjs --check # --warn\n  - run: node scripts/y.mjs --warning\n").size === 0]);

  // ── a `git diff --exit-code <path>` step needs `git ls-files --error-unmatch <path>` first ──
  const diffStep = (c) => `  { name: "X", cmd: ["bash", "-c", "${c}"] },`;
  const bare = "pnpm run x && git diff --exit-code -- a/b.json";
  checks.push(["SYNTHETIC VIOLATION: a `git diff --exit-code -- a/b.json` step with no ls-files guard is flagged", unguardedDiffSteps(diffStep(bare)).join() === "a/b.json"]);
  checks.push(["the same step with the `git ls-files --error-unmatch` prefix is not flagged", unguardedDiffSteps(diffStep(`git ls-files --error-unmatch a/b.json >/dev/null && ${bare}`)).length === 0]);
  checks.push(["a guard on a DIFFERENT path does not cover the diffed one, and `--` is optional", unguardedDiffSteps(diffStep("git ls-files --error-unmatch a/c.json >/dev/null && git diff --exit-code a/b.json")).join() === "a/b.json"]);
  checks.push(["a COMMENTED-OUT unguarded step is not flagged", unguardedDiffSteps(`  // ${diffStep(bare).trim()}`).length === 0]);
  checks.push(["SYNTHETIC VIOLATION: a `[ -f x ]` test bracket before the diff does not hide an unguarded step", unguardedDiffSteps(diffStep("[ -f a/b.json ] && git diff --exit-code -- a/b.json")).join() === "a/b.json"]);
  checks.push(["`git diff --quiet` is `--exit-code` by another name, and is flagged", unguardedDiffSteps(diffStep("git diff --quiet -- a/b.json")).join() === "a/b.json"]);
  checks.push(["a guard on a path that only STARTS with the diffed one (a/b.json.bak) does not cover it", unguardedDiffSteps(diffStep("git ls-files --error-unmatch a/b.json.bak >/dev/null && git diff --exit-code -- a/b.json")).join() === "a/b.json"]);
  checks.push(["a guard neutered with `|| true` does not count", unguardedDiffSteps(diffStep("git ls-files --error-unmatch a/b.json || true; git diff --exit-code -- a/b.json")).join() === "a/b.json"]);
  checks.push(["a guard with a `2>&1` redirect before its `&&` still counts", unguardedDiffSteps(diffStep("git ls-files --error-unmatch a/b.json >/dev/null 2>&1 && git diff --exit-code -- a/b.json")).length === 0]);
  checks.push(["a non-bash step, and a `git diff` without --exit-code, are not flagged", unguardedDiffSteps(`  { cmd: ["node", "scripts/x.mjs"] },\n${diffStep("git diff --stat -- a/b.json")}`).length === 0]);

  // ── classifyStep: exit 0 is not evidence (the verdict helper preflight.mjs calls) ──
  const streakSurface = /red streak\(s\) of \d+\+ .* REPORTED, not fatal/;
  const unread = "REPORTED — could not read the Actions API locally (HTTP 401); this check is FATAL in CI";
  const redLine = "2 red streak(s) of 3+ on SignalGrid_Alpha — REPORTED, not fatal (day one, by design).";
  const cs = (o) => classifyStep({ status: 0, combined: "", selfSkipsWithout: "GITHUB_TOKEN", envSet: true, surface: streakSurface, ...o });
  const unreadV = cs({ combined: `window: x\n${unread}\n` });
  const redV = cs({ combined: `window: x\n\n${redLine}\n` });
  checks.push(["SYNTHETIC VIOLATION: token set, exit 0, `REPORTED — could not read` is 'unverified', not 'ok'", unreadV.verdict === "unverified" && unreadV.line === unread]);
  checks.push(["exit 0 with a red-streak REPORTED line is 'reported' and carries that line", redV.verdict === "reported" && redV.line === redLine]);
  checks.push(["exit 0 with `no red streak` is 'ok'", cs({ combined: "window: x\n\nno red streak\n" }).verdict === "ok"]);
  checks.push(["token unset + SKIPPED is 'skipped-env' (unchanged)", cs({ envSet: false, combined: "SKIPPED — no GITHUB_TOKEN/GH_TOKEN" }).verdict === "skipped-env"]);
  checks.push(["token unset, exit 0, no SKIPPED is 'failed' (unchanged)", cs({ envSet: false, combined: "all fine" }).verdict === "failed"]);
  checks.push(["a non-zero exit is 'failed', whatever it printed", cs({ status: 1, combined: `${redLine}\n${unread}` }).verdict === "failed"]);
  checks.push([
    "a step with no `surface` that merely PRINTS `REPORTED — could not read` (a passing self-test's fake-fetch case) is 'ok', not 'unverified'",
    classifyStep({ status: 0, combined: `${unread}\nmainline-workflow-streaks self-test: 32/32 passed`, envSet: false }).verdict === "ok",
  ]);
  checks.push(["a step with no `surface` prints a streak line as plain 'ok'", classifyStep({ status: 0, combined: redLine, envSet: false }).verdict === "ok"]);
  checks.push([
    "a direct bash script self-test keeps its --self-test suffix, and the plain bash gate does not gain one",
    gatesIn('  { name: "X", cmd: ["bash", "scripts/mac/x.sh", "--self-test"] },\n  { name: "Y", cmd: ["bash", "scripts/mac/y.sh"] },').join() === "scripts/mac/x.sh --self-test,scripts/mac/y.sh",
  ]);
  checks.push([
    "a workflow running `bash x.sh --self-test` credits the self-test token and not the plain one",
    gateWiredIn("scripts/mac/x.sh --self-test", "  - run: bash scripts/mac/x.sh --self-test\n") === true &&
      gateWiredIn("scripts/mac/x.sh", "  - run: bash scripts/mac/x.sh --self-test\n") === false,
  ]);
  // ── per-step `expect`: exit 0 without the pass line is not a pass (BUILD_BACKLOG "Self-test steps pass on exit code alone") ──
  const stCmd = ["node", "scripts/check-x.mjs", "--self-test"];
  const stExpect = expectFor(stCmd);
  checks.push(["a `--self-test` step has a default expect; a plain gate has none", stExpect instanceof RegExp && expectFor(["node", "scripts/check-x.mjs"]) === null]);
  checks.push(["SYNTHETIC VIOLATION: a self-test step exiting 0 with NO output classifies 'failed' (missing-expect)", (() => { const v = classifyStep({ status: 0, combined: "", envSet: false, expect: stExpect }); return v.verdict === "failed" && v.reason === "missing-expect"; })()]);
  checks.push(["a self-test step exiting 0 that only names itself in a banner classifies 'failed'", classifyStep({ status: 0, combined: "check-x --self-test: running\n", envSet: false, expect: stExpect }).verdict === "failed"]);
  checks.push(["a self-test step exiting 0 and printing `self-test passed (3/3)` classifies 'ok'", classifyStep({ status: 0, combined: "x self-test passed (3/3)\n", envSet: false, expect: stExpect }).verdict === "ok"]);
  checks.push(["every self-test pass-line shape in use classifies 'ok' (PASS / N/N passed / OK: N/N self-test cases)", ["PASS  self-test — fine", "19/19 passed", "OK: 7/7 self-test cases behaved as declared.", "x self-test: 5/5"].every((c) => classifyStep({ status: 0, combined: c, envSet: false, expect: stExpect }).verdict === "ok")]);
  checks.push(["a non-zero exit is still 'failed' with the pass line printed", classifyStep({ status: 1, combined: "self-test passed (1/1)", envSet: false, expect: stExpect }).verdict === "failed"]);
  checks.push(["MUTANT: classifyStep with its expect check deleted is caught by the synthetic violation above", (() => { const src = readFileSync(join(repo, "scripts/lib/preflight-verdict.mjs"), "utf8"); const mutated = src.replace(/  if \(expect && combined\.search\(expect\) === -1\) return [^\n]*\n/, ""); if (mutated === src) return false; const mod = new Function(`${mutated.replace(/^export /gm, "")}\nreturn classifyStep;`)(); return mod({ status: 0, combined: "", envSet: false, expect: stExpect }).verdict !== "failed"; })()]);
  const wrapped = "  - run: node scripts/lib/expect-output.mjs node scripts/check-x.mjs --self-test\n";
  checks.push(["the CI expect wrapper still credits the wrapped self-test step", gateWiredIn(`${"scripts/check-x.mjs"} --self-test`, wrapped) === true && gateWiredIn("scripts/check-x.mjs", wrapped) === false]);
  checks.push(["a bare `node … --self-test` CI run is reported unwrapped; the wrapped form and a plain gate are not", unwrappedSelfTests("  - run: node scripts/check-x.mjs --self-test\n").length === 1 && unwrappedSelfTests(wrapped).length === 0 && unwrappedSelfTests("  - run: node scripts/check-x.mjs\n").length === 0 && unwrappedSelfTests("  - run: node scripts/lib/expect-output.mjs --self-test\n").length === 0]);
  // ── command position (Codex on PR #1450, 2026-10-08): a path that is merely NAMED in a
  // step is not a step that RUNS it. Each case marked [old: true] returned true under the
  // anywhere-after-whitespace matcher and must now be false.
  const SH = "scripts/mac/x.sh --self-test";
  const MJS = "scripts/check-x.mjs";
  const wiredSh = (yaml) => gateWiredIn(SH, yaml);
  const wiredMjs = (yaml, gate = MJS) => gateWiredIn(gate, yaml);
  checks.push(["[old: true] a `name:` label carrying the script path beside `run: echo nope` does NOT credit it", wiredSh("  - name: scripts/mac/x.sh --self-test\n    run: echo nope\n") === false]);
  checks.push(["[old: true] `run: echo scripts/mac/x.sh --self-test` does NOT credit it (an echo is not a run)", wiredSh("  - run: echo scripts/mac/x.sh --self-test\n") === false]);
  checks.push(["[old: true] `run: echo node scripts/check-x.mjs` does NOT credit the node gate", wiredMjs("  - run: echo node scripts/check-x.mjs\n") === false]);
  checks.push(["[old: true] a `description:` or `with:` body naming `node scripts/check-x.mjs` does NOT credit it", wiredMjs("  - name: n\n    description: node scripts/check-x.mjs\n    with:\n      script: |\n        node scripts/check-x.mjs\n") === false]);
  checks.push(["[old: true] a quoted mention inside an echo does NOT credit it", wiredMjs('  - run: echo "node scripts/check-x.mjs"\n') === false]);
  checks.push(["[old: true] `run: echo pnpm run review:invariants` does NOT credit the pnpm alias", gateWiredIn("scripts/review-invariants.mjs", "  - run: echo pnpm run review:invariants\n", new Map([["review-invariants.mjs", ["review:invariants"]]])) === false]);
  checks.push(["[old: true] a key AFTER the run step (a sibling at the same column) is not part of the step", wiredMjs("  - run: echo hi\n    name: node scripts/check-x.mjs\n") === false]);
  checks.push(["`run: bash scripts/mac/x.sh --self-test` credits it", wiredSh("  - run: bash scripts/mac/x.sh --self-test\n") === true]);
  checks.push(["a block scalar `run: |` continuation line credits it", wiredSh("  - run: |\n      bash scripts/mac/x.sh --self-test\n") === true]);
  checks.push(["`run: cd somewhere && bash scripts/mac/x.sh --self-test` credits it (after `&&`)", wiredSh("  - run: cd somewhere && bash scripts/mac/x.sh --self-test\n") === true]);
  checks.push(["after `;`, `||` and `|` credits it", wiredMjs("  - run: echo a; node scripts/check-x.mjs\n") === true && wiredMjs("  - run: false || node scripts/check-x.mjs\n") === true && wiredMjs("  - run: echo a | node scripts/check-x.mjs\n") === true]);
  checks.push(["`sh`, `source` and `. ` before a script path credit it, and so does a bare `./` path", wiredSh("  - run: sh scripts/mac/x.sh --self-test\n") === true && wiredSh("  - run: source scripts/mac/x.sh --self-test\n") === true && wiredSh("  - run: . scripts/mac/x.sh --self-test\n") === true && wiredSh("  - run: ./scripts/mac/x.sh --self-test\n") === true]);
  checks.push(["`VAR=value` prefixes before the command still credit it", wiredMjs("  - run: FOO=1 BAR=\"a b\" node scripts/check-x.mjs\n") === true]);
  checks.push(["a `--self-test` flag on a backslash-continued next line of a `run: |` block still credits the self-test token", wiredMjs("  - run: |\n      node scripts/check-x.mjs \\\n        --self-test\n", `${MJS} --self-test`) === true]);
  checks.push(["a real step after a block scalar that named the script only in an echo does credit the later step", wiredMjs("  - run: |\n      echo node scripts/check-x.mjs\n  - run: node scripts/check-x.mjs\n") === true]);
  checks.push(["the pnpm alias at a command position credits it", gateWiredIn("scripts/review-invariants.mjs", "  - run: pnpm run review:invariants\n", new Map([["review-invariants.mjs", ["review:invariants"]]])) === true]);
  // ── quoted text (Codex, second pass on PR #1450): a separator or a gate path inside shell
  // quotes is neither a boundary nor a run. [old: true] = true under the db67ad7a matcher.
  const ALIAS = new Map([["proof-x.mjs", ["proof:x"]]]);
  checks.push(["[old: true] `run: echo \"disabled | node scripts/check-x.mjs\"` does NOT credit it (a quoted `|`)", wiredMjs('  - run: echo "disabled | node scripts/check-x.mjs"\n') === false]);
  checks.push(["[old: true] `run: echo 'x; node scripts/check-x.mjs'` does NOT credit it (a quoted `;`)", wiredMjs("  - run: echo 'x; node scripts/check-x.mjs'\n") === false]);
  checks.push(["[old: true] `run: echo \"a && bash scripts/mac/x.sh --self-test\"` does NOT credit the script (a quoted `&&`)", wiredSh('  - run: echo "a && bash scripts/mac/x.sh --self-test"\n') === false]);
  checks.push(["[old: true] `run: echo \"(pnpm run proof:x)\"` does NOT credit the pnpm form (a quoted `(`)", gateWiredIn("scripts/proof-x.mjs", '  - run: echo "(pnpm run proof:x)"\n', ALIAS) === false]);
  checks.push(["[old: true] an escaped quote does not end a double-quoted span", wiredMjs('  - run: echo "a \\" | node scripts/check-x.mjs"\n') === false]);
  checks.push(["[old: true] a `$(…)` with its own quotes inside a double-quoted span stays inside the span", wiredMjs('  - run: echo "$(echo "x"; node scripts/check-x.mjs)"\n') === false]);
  checks.push(["[old: true] a backslash-escaped `;` outside quotes is not a separator", wiredMjs("  - run: echo a \\; node scripts/check-x.mjs\n") === false]);
  checks.push(["[old: true] an unterminated quote masks to the end of the step", wiredMjs('  - run: echo "oops; node scripts/check-x.mjs\n') === false]);
  checks.push(["`run: echo \"starting\" && node scripts/check-x.mjs` still credits it", wiredMjs('  - run: echo "starting" && node scripts/check-x.mjs\n') === true]);
  checks.push(["`run: echo 'done'; bash scripts/mac/x.sh --self-test` still credits it", wiredSh("  - run: echo 'done'; bash scripts/mac/x.sh --self-test\n") === true]);
  checks.push(["`run: VAR=\"a b\" node scripts/check-x.mjs` still credits it (a quoted env value)", wiredMjs('  - run: VAR="a b" node scripts/check-x.mjs\n') === true]);
  checks.push(["a quoted argument after the command does not hide it", wiredMjs('  - run: node scripts/check-x.mjs --flag "a | b"\n') === true]);
  checks.push(["a gate AFTER a multi-line quoted string in a block scalar still credits", wiredMjs('  - run: |\n      echo "line one\n      node scripts/check-x.mjs inside"\n      node scripts/check-x.mjs\n') === true]);
  // ── what the shell RECEIVES (round 2 review of PR #1450). [old: true] = credited by the cae7b29b matcher.
  const SHF = "scripts/mac/x.sh --self-test";
  const sh = (yaml) => gateWiredIn(SHF, yaml);
  checks.push(["[old: true] a folded `run: >` scalar: `echo skipped` on line one swallows the script named on line two", sh("  - run: >\n      echo skipped\n      bash scripts/mac/x.sh --self-test\n") === false]);
  checks.push(["[old: true] the same with `>-` and with `>+`", sh("  - run: >-\n      echo skipped\n      bash scripts/mac/x.sh --self-test\n") === false && sh("  - run: >+\n      echo skipped\n      bash scripts/mac/x.sh --self-test\n") === false]);
  checks.push(["[old: true] a plain `run:` value wrapped onto an indented line folds into one echo", sh("  - run: echo skipped\n      bash scripts/mac/x.sh --self-test\n") === false]);
  checks.push(["[old: true] a plain scalar wrapped with a trailing backslash does NOT join (YAML folds it to `\\ `, an escaped space)", wiredMjs("  - run: node scripts/check-x.mjs \\\n      --self-test\n", `${MJS} --self-test`) === false]);
  checks.push(["[old: true] `bash -n scripts/mac/x.sh --self-test` and `sh -n` are syntax checks, not runs", sh("  - run: bash -n scripts/mac/x.sh --self-test\n") === false && sh("  - run: sh -n scripts/mac/x.sh --self-test\n") === false && sh("  - run: bash -en scripts/mac/x.sh --self-test\n") === false]);
  checks.push(["[old: true] `bash -c scripts/mac/x.sh --self-test` (the path is a command string) is not a run", sh("  - run: bash -c scripts/mac/x.sh --self-test\n") === false]);
  checks.push(["[old: true] a step with `continue-on-error: true` (after or before its run) cannot fail CI and credits nothing", sh("  - run: bash scripts/mac/x.sh --self-test\n    continue-on-error: true\n") === false && sh("  - name: n\n    continue-on-error: true\n    run: bash scripts/mac/x.sh --self-test\n") === false && sh("  - continue-on-error: true\n    run: bash scripts/mac/x.sh --self-test\n") === false]);
  checks.push(["[old: true] a `continue-on-error` that is not provably false (a quoted true, an expression) credits nothing", sh("  - run: bash scripts/mac/x.sh --self-test\n    continue-on-error: \"true\"\n") === false && sh("  - run: bash scripts/mac/x.sh --self-test\n    continue-on-error: ${{ matrix.experimental }}\n") === false]);
  checks.push(["`continue-on-error: false` still credits, and so does a neighbouring step's `continue-on-error: true`", sh("  - run: bash scripts/mac/x.sh --self-test\n    continue-on-error: false\n") === true && sh("  - run: echo a\n    continue-on-error: true\n  - run: bash scripts/mac/x.sh --self-test\n") === true && sh("  - run: bash scripts/mac/x.sh --self-test\n  - run: echo a\n    continue-on-error: true\n") === true]);
  checks.push(["a folded `run: >` scalar holding only the command still credits it", sh("  - run: >\n      bash scripts/mac/x.sh --self-test\n") === true]);
  checks.push(["a blank line, or a more-indented line, inside a `>` scalar starts a new line, so the later command is credited", sh("  - run: >\n      echo hi\n\n      bash scripts/mac/x.sh --self-test\n") === true && sh("  - run: >\n      echo hi\n        bash scripts/mac/x.sh --self-test\n") === true]);
  checks.push(["a `run: |` block keeps its lines: an echo on one line does not swallow the next", sh("  - run: |\n      echo skipped\n      bash scripts/mac/x.sh --self-test\n") === true]);
  checks.push(["runner flags e u x v f before the script still credit it", sh("  - run: bash -e scripts/mac/x.sh --self-test\n") === true && sh("  - run: bash -ex scripts/mac/x.sh --self-test\n") === true && sh("  - run: sh -eu scripts/mac/x.sh --self-test\n") === true]);
  // KNOWN GAPS: shapes the step would not really gate on, credited today (see KNOWN LIMITS in the header). Each
  // assertion records the CURRENT behaviour; if one is closed, this check fails and the header must change with it.
  checks.push(["KNOWN GAP: `false && bash scripts/mac/x.sh --self-test` is still credited", sh("  - run: false && bash scripts/mac/x.sh --self-test\n") === true]);
  checks.push(["KNOWN GAP: `bash scripts/mac/x.sh --self-test || true` is still credited", sh("  - run: bash scripts/mac/x.sh --self-test || true\n") === true]);
  checks.push(["KNOWN GAP: a heredoc body naming the script is still credited", sh("  - run: |\n      cat <<'EOF'\n      bash scripts/mac/x.sh --self-test\n      EOF\n") === true]);
  checks.push(["KNOWN GAP: a step `if: false` condition is still credited", sh("  - if: false\n    run: bash scripts/mac/x.sh --self-test\n") === true]);
  const stepCount = (yaml) => runSteps(yaml).length;
  checks.push(["a `run:` under `with:` is not a step", stepCount("jobs:\n  j:\n    steps:\n      - uses: x\n        with:\n          run: echo a\n") === 0]);
  checks.push(["a `run:` under `env:` is not a step", stepCount("jobs:\n  j:\n    steps:\n      - name: x\n        env:\n          run: echo a\n") === 0]);
  checks.push(["a matrix `include:` entry keyed `run:` is not a step", stepCount("jobs:\n  j:\n    strategy:\n      matrix:\n        include:\n          - run: echo a\n") === 0]);
  checks.push(["a real step's `run:` is still a step", stepCount("jobs:\n  j:\n    steps:\n      - name: x\n        run: echo a\n      - run: echo b\n") === 2]);
  checks.push(["KNOWN GAP: a job-level `continue-on-error: true` is still credited", sh("jobs:\n  j:\n    continue-on-error: true\n    steps:\n      - run: bash scripts/mac/x.sh --self-test\n") === true]);
  checks.push(["maskQuoted keeps length, blanks quoted spans and leaves the rest", (() => { const m = maskQuoted(`a "b | c" 'd; e' f`); return m.length === 18 && m.startsWith("a ") && !m.includes("|") && !m.includes(";") && m.endsWith(" f"); })()]);
  checks.push([
    "a STEPS entry carrying a `surface: /…/` field is still parsed by the gate extractor",
    gatesIn('  {\n    name: "X",\n    cmd: ["node", "scripts/x.mjs"],\n    selfSkipsWithout: "GITHUB_TOKEN",\n    env: { GH_TOKEN: "" },\n    surface: /red streak\\(s\\) of \\d+\\+ .* REPORTED, not fatal/,\n  },').join() === "scripts/x.mjs",
  ]);

  // The CI job enumeration (scripts/lib/ci-jobs.mjs), on a temp workflow dir. A
  // workflow whose FIRST line is `jobs:` was dropped silently by indexOf("\njobs:").
  const wfDir = mkdtempSync(join(tmpdir(), "ci-parity-selftest-"));
  try {
    writeFileSync(join(wfDir, "first-line.yml"), "jobs:\n  lead:\n    name: Lead job\n    runs-on: ubuntu-latest\n");
    writeFileSync(join(wfDir, "usual.yml"), "name: U\non: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n");
    const wf = readCiWorkflows(wfDir);
    checks.push(["a workflow whose first line is `jobs:` still enumerates its job id", wf.jobs.some((j) => j.id === "first-line.yml:lead")]);
    checks.push(["workflow files parsed equals the readdir count", wf.parsed.length === wf.files.length && wf.files.length === 2]);
    // Fail closed: a workflow file with no top-level `jobs:` must make enumeration THROW,
    // never drop out of the count (the silent `continue` this replaced).
    writeFileSync(join(wfDir, "no-jobs.yml"), "name: N\non: push\n");
    let threw = false;
    try { enumerateCiJobs(wfDir); } catch (e) { threw = /no-jobs\.yml/.test(String(e?.message)); }
    checks.push(["a workflow file with no parsable `jobs:` makes enumerateCiJobs() throw, naming the file", threw]);
  } finally {
    rmSync(wfDir, { recursive: true, force: true });
  }

  const failed = checks.filter(([, k]) => !k);
  for (const [n, k] of checks) console.log(`  ${k ? "ok" : "FAIL"} — self-test: ${n}`);
  console.log(`\nself-test ${failed.length === 0 ? "passed" : "FAILED"} (${checks.length - failed.length}/${checks.length})`);
  return failed.length === 0 ? 0 : 1;
}

if (process.argv.includes("--self-test")) process.exit(selfTest());

if (!breadthRunnerWired) {
  console.error(
    `  ✗ breadth lane (${breadthGates.size} gates): no workflow run: step runs \`pnpm run verify:breadth\` ` +
      "(or `node scripts/verify-breadth.mjs`). A mention, an echo or the --self-test step is not a run, " +
      "so none of the lane's gates can fail a pull request.",
  );
  problems += 1;
}

for (const [script, { flag, why }] of REQUIRED_RUN_FLAGS) {
  if (runLineCarriesFlag(script, flag, blob)) continue;
  console.error(`  ✗ ${script}: no workflow run: step carries ${flag} — ${why}.`);
  problems += 1;
}

for (const gate of gates) {
  if (breadthGates.has(gate) && !breadthRunnerWired) continue; // reported once, above
  if (wired(gate)) continue;
  if (LOCAL_ONLY.has(gate)) {
    localOnlyHit.push(gate);
    continue;
  }
  console.error(
    `  ✗ ${gate}: runs in preflight but is referenced by NO workflow — it cannot fail a pull request.\n` +
      `      Wire it into .github/workflows/, or add it to LOCAL_ONLY in this file WITH A REASON.`,
  );
  problems += 1;
}

// A stale exemption is its own failure: it quietly re-permits the gap it was
// granted for, and reads as intentional forever after.
for (const [gate, reason] of LOCAL_ONLY) {
  if (wired(gate)) {
    console.error(`  ✗ ${gate}: listed as local-only ("${reason}") but IS now in a workflow — remove the exemption`);
    problems += 1;
  } else if (!gates.includes(gate)) {
    console.error(`  ✗ ${gate}: listed as local-only but is no longer a preflight gate — remove the exemption`);
    problems += 1;
  }
}

const warned = warnInvoked(blob);
for (const gate of warned) {
  if (CI_WARN_ONLY.has(gate)) continue;
  console.error(`  ✗ ${gate}: a workflow runs it with --warn, so CI cannot fail on its main finding, and CI_WARN_ONLY in this file gives no reason.`);
  problems += 1;
}
for (const [gate, reason] of CI_WARN_ONLY) {
  if (!String(reason ?? "").trim()) { console.error(`  ✗ ${gate}: CI_WARN_ONLY entry has no reason`); problems += 1; }
  if (!warned.has(gate)) { console.error(`  ✗ ${gate}: listed in CI_WARN_ONLY but no workflow runs it with --warn — remove the exemption`); problems += 1; }
  if (!gates.includes(gate)) { console.error(`  ✗ ${gate}: listed in CI_WARN_ONLY but is not a preflight gate — remove the exemption`); problems += 1; }
}

// ── A diff-against-committed step must first prove the path is tracked ───────
for (const path of [...unguardedDiffSteps(preflight), ...unguardedDiffSteps(breadthSource)]) {
  console.error(
    `  ✗ ${path}: a step runs \`git diff --exit-code\` on it with no \`git ls-files --error-unmatch ${path}\` before it — ` +
      `git reports nothing for an untracked path, so a never-committed file reads as "in sync".`,
  );
  problems += 1;
}

// ── Every `pnpm run <script>` the gates name must EXIST at the root ──────────
//
// Wiring is not enough: a step can be registered in preflight AND in a workflow
// and still be a script nobody defined. proof:api-client-react was added to the
// scripts package and to both registrations on 2026-09-05 without its root
// forwarder, so the local proof ran (invoked through --filter) while CI failed at
// the gate itself with "Missing script" — after 200 gates, on a PR that had been
// verified. The parity check above was green, because it only asks whether the
// name appears in a workflow, not whether the name resolves.
const namedScripts = new Set([
  ...gates.filter((g) => !g.includes("/") && !g.startsWith("__")).map((g) => g.replace(/ --self-test$/, "")),
  ...[...blob.matchAll(/(?<![\w-])pnpm run ([a-z0-9:_-]+)/g)].map((m) => m[1]),
]);
for (const name of [...namedScripts].sort()) {
  if (name in pkgScripts) continue;
  console.error(
    `  ✗ ${name}: named by preflight or a workflow as \`pnpm run ${name}\` but the root package.json defines no such script — ` +
      `CI fails with "Missing script" at that step. Add the root forwarder.`,
  );
  problems += 1;
}

// ── The other direction: preflight's own "not covered" disclaimer ────────────
//
// That footer is the most load-bearing line the harness prints — it is read at the
// moment someone decides to push. It is now DERIVED (scripts/lib/ci-jobs.mjs) rather
// than a hardcoded three, but a derived list still depends on a hand-written
// classification, and a classification that outlives its job silently shrinks the
// disclaimer. Same rule as LOCAL_ONLY above: a stale exemption re-permits the gap it
// was granted for and reads as intentional ever after.
const { jobs: ciJobs, uncovered: ciUncovered, stale: ciStale } = classifyCiJobs();
for (const id of ciStale) {
  console.error(
    `  ✗ ${id}: classified in scripts/lib/ci-jobs.mjs but NO workflow defines it any more — ` +
      `delete the entry. Leaving it silently shortens preflight's "not covered" list.`,
  );
  problems += 1;
}
console.log(
  `CI job coverage: ${ciJobs.length} jobs, ${MIRRORED.size} mirrored by preflight, ` +
    `${NOT_A_GATE.size} not a gate, ${ciUncovered.length} reported as uncovered`,
);

// FLOOR (DR-054): this count feeds preflight's load-bearing "not covered" disclaimer,
// but classifyCiJobs()/ci-jobs.mjs had no non-vacuity floor — its two siblings (gates,
// self-skipping proofs) do. A workflow-YAML format drift that shrinks the enumeration
// would silently shorten the disclaimer, re-permitting a gap as "intentional". 35 jobs
// today; a floor the tree provably exceeds turns the shrink loud.
const CI_JOB_FLOOR = 25;
if (ciJobs.length < CI_JOB_FLOOR) {
  console.error(
    `  ✗ only ${ciJobs.length} CI job(s) enumerated (floor ${CI_JOB_FLOOR}) — scripts/lib/ci-jobs.mjs drifted, ` +
      `not the workflows emptied; preflight's "not covered" disclaimer would silently shrink.`,
  );
  problems += 1;
}

// ── Self-skipping proofs must be CLASSIFIED in BOTH runners ──────────────────
//
// Derived above from scripts/src/*.ts. Two runners enumerate proofs, and both used
// to count a self-skip as a pass:
//
//   · scripts/preflight.mjs — needs `selfSkipsWithout: "<ENV>"` on the step, which
//     turns the exit-0 into the `skipped-db` status printed with the verdict.
//   · validate-sim-macos.sh — enumerates EVERY `proof:*` script, so all five reach
//     it. It needs a named skip row, fed by `--list-self-skipping-proofs`.
//
// Both directions are checked: an unclassified self-skipping proof fails, and a
// classification for a proof that no longer self-skips fails too (a stale exemption
// re-permits the gap it was granted for — the same rule LOCAL_ONLY follows above).
// ── Every review-hub-ci self-test step asserts its pass line ─────────────────
// preflight fails a `--self-test` step that exits 0 without printing its pass line (classifyStep's
// `expect`); the CI twin is scripts/lib/expect-output.mjs. A bare `node … --self-test` line passes CI
// on exit code alone, so it is reported here for the two workflows that run node self-test steps (python/tsx steps in ios-ci and phase-pr-evidence are not covered).
{
  for (const wf of ["review-hub-ci.yml", "supply-chain.yml"]) for (const bare of unwrappedSelfTests(readFileSync(join(WORKFLOW_DIR, wf), "utf8"))) {
    console.error(`  ✗ ${wf} runs \`${bare}\` on exit code alone — prefix it with \`node scripts/lib/expect-output.mjs\` so exit 0 without the pass line fails the step.`);
    problems += 1;
  }
}

const selfSkipping = liveSelfSkippingProofs();
const problemsBeforeSelfSkip = problems;
// FLOOR. Zero derived is a broken parse, not a clean tree: the five sources are in
// the repo and this gate would otherwise go green by finding nothing.
if (selfSkipping.size < 1) {
  console.error(
    "  ✗ derived 0 self-skipping proofs from scripts/src/*.ts — the parse drifted.\n" +
      "      Refusing to report classification clean over a population this gate could not find.",
  );
  problems += 1;
}
for (const key of selfSkipping.keys()) {
  if (!key.startsWith("__UNREGISTERED_SOURCE__:")) continue;
  console.error(
    `  ✗ ${key.split(":")[1]}: self-skips (prints SKIPPED, exits 0) but scripts/package.json runs it under no ` +
      `\`proof:*\` script — it can neither be classified nor run.`,
  );
  problems += 1;
}

// preflight step -> its selfSkipsWithout marker, if any. The property is written
// immediately after `cmd`, which is what makes this pairing unambiguous.
const preflightMarker = new Map();
for (const m of stripCommentedLines(preflight).matchAll(/cmd:\s*\[([^\]]+)\],?\s*(?:selfSkipsWithout:\s*"([A-Z][A-Z0-9_]*)")?/g)) {
  const parts = m[1].replace(/["']/g, "").split(",").map((s) => s.trim());
  if (parts[0] === "pnpm" && parts[1] === "run" && parts[2]) preflightMarker.set(parts[2], m[2] ?? null);
}
for (const [name, env] of selfSkipping) {
  if (!preflightMarker.has(name)) continue; // preflight does not run it; nothing to classify here
  const marker = preflightMarker.get(name);
  if (marker === env) continue;
  console.error(
    marker === null
      ? `  ✗ ${name}: self-skips when ${env} is unset (exit 0, nothing proven) but its scripts/preflight.mjs step ` +
          `carries no \`selfSkipsWithout\` — preflight prints "ok" for a proof that never ran.\n` +
          `      Add \`selfSkipsWithout: "${env}"\` to that step.`
      : `  ✗ ${name}: scripts/preflight.mjs declares selfSkipsWithout: "${marker}" but the source self-skips on ` +
          `${env} — the classification names the wrong input.`,
  );
  problems += 1;
}
for (const [name, marker] of preflightMarker) {
  if (marker === null) continue;
  if (selfSkipping.has(name)) continue;
  console.error(
    `  ✗ ${name}: scripts/preflight.mjs declares selfSkipsWithout: "${marker}" but scripts/src no longer shows it ` +
      `self-skipping — remove the marker, or preflight will keep excusing a proof that does run.`,
  );
  problems += 1;
}

// validate-sim-macos.sh enumerates every proof:* script, so it meets all five
// regardless of what preflight runs. Its classification is structural: it must ASK
// for the derived list, refuse an empty answer, and route those proofs to `skip`.
// Checked by required token, so ripping any one of the three out goes red.
const VALIDATE_SH = "validate-sim-macos.sh";
const validateSh = readFileSync(join(repo, VALIDATE_SH), "utf8");
const REQUIRED_IN_VALIDATE = [
  ["check-preflight-ci-parity.mjs --list-self-skipping-proofs", "the derivation call (the list is never typed by hand)"],
  ["DB_SELF_SKIP_PROOFS", "the variable holding the derived list"],
  ["FATAL: derived 0 self-skipping proofs", "the floor that refuses an empty derivation"],
  ['skip "$p" "self-skips without', "the named skip row itself"],
];
for (const [token, why] of REQUIRED_IN_VALIDATE) {
  if (validateSh.includes(token)) continue;
  console.error(
    `  ✗ ${VALIDATE_SH}: missing ${why} — expected to contain \`${token}\`.\n` +
      `      Without it the harness runs the self-skipping proofs through \`gate\` and counts each exit-0 as PASSED.`,
  );
  problems += 1;
}

// The count CLAUDE.md points at. It said "node scripts/check-preflight-ci-parity.mjs
// prints the current one" while this gate printed no such line, so the sentence sent
// a reader to a command that could not answer it. It answers now.
const preflightOwnGates = gatesIn(preflight);
const preflightProofGates = preflightOwnGates.filter((g) => g.startsWith("proof:"));
console.log(
  `preflight gates: ${preflightOwnGates.length - preflightProofGates.length} non-proof of ` +
    `${preflightOwnGates.length} (proof:* entries excluded)`,
);
const selfSkipUnclassified = problems - problemsBeforeSelfSkip;
console.log(
  `self-skipping proofs: ${[...selfSkipping.keys()].filter((k) => !k.startsWith("__")).length} derived from scripts/src/*.ts, ` +
    (selfSkipUnclassified === 0
      ? `all classified in preflight.mjs and ${VALIDATE_SH}`
      : `${selfSkipUnclassified} classification problem(s) above — a self-skip is being counted as a pass`),
);

console.log(
  `preflight↔CI parity: ${gates.length} preflight gates, ${workflows.length} workflow files, ` +
    `${localOnlyHit.length} declared local-only, ${CI_WARN_ONLY.size} declared warn-only in CI, ${problems} unwired`,
);

if (problems > 0) {
  console.error(
    "\nPreflight↔CI parity FAILED.\n" +
      "A gate that runs only on a developer's machine does not block anything. It reports\n" +
      "green locally while the drift it guards against sits on the branch.",
  );
  process.exit(1);
}
console.log("Preflight↔CI parity passed — every preflight gate is wired into a workflow.");
