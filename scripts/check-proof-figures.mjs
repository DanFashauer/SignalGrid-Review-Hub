// Docs↔proof FIGURE guard — the numbers, not just the check counts.
//
// `check-proof-counts.mjs` already guards one number per proof: the `(N checks)` a doc
// advertises. That caught real drift and it is not enough, because the numbers that
// actually carry the argument are the other ones — how large a space was enumerated, and
// how many states grant. Those went stale three separate times in one working session:
//
//   1. `INTEGRATION_CATALOG` quoted "eight" reason-code changes and "1,788" unknownSignals
//      as measurements "over the full raw space", two lines below a sentence declaring
//      that space to be 1,037,232. They were the PRE-SPLIT figures, correct against a
//      space 64x smaller. Nothing noticed; an adversarial reviewer re-derived them.
//   2. A PR body advertised "141 checks" and "1,037,232 raw reports" after both had moved.
//   3. `SELF_REVIEW` said `link-usability` pins "exactly six" granting shapes — true when
//      written, false two commits later when review found three of the six were
//      self-contradictory. It went stale INSIDE the pull request that made it false.
//
// The common shape: a number stated as a measurement, and then the thing it measured
// changed. A reader has no way to tell a live figure from a fossil, and the fossil is
// more persuasive than it deserves to be because it looks precise.
//
// HOW THIS WORKS. Each participating proof emits one machine-readable line:
//
//     figures=normalized=21600,raw=1354752,grants=3
//
// The guard runs the proof, reads that line, and then scans the docs. In any SCOPE that
// names the proof — a `##`/`###` section, or a single table row that names a proof of its
// own — every comma-formatted number >= 1,000 must be one of that proof's live figures,
// unless it is marked historical. See `scopesMentioning` for why a table row is its own
// unit: the intake ledger is one section holding fifty-plus rows about fifty-plus
// unrelated inputs, and section scope judged each row against every other row's proof.
//
// HISTORICAL NUMBERS ARE LEGITIMATE and the repo uses them deliberately ("proof 96 -> 162
// checks", "down from six once the roam contradiction was modelled"). They are recognised
// by the words around them rather than by an allowlist, because an allowlist of numbers
// would itself go stale — which is the whole failure being guarded against. A number
// introduced by was/were/from/previously/originally/earlier/before/until/rather than is
// read as a deliberate comparison to a past state and left alone.

import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainModule } from "./lib/is-main.mjs";
import { runBounded, runBoundedControls } from "./lib/run-bounded.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** True only when this file is the entrypoint, so another script can import its
 *  registry without running the gate. */
const IS_MAIN = isMainModule(process.argv[1], import.meta.url);
const DOCS_DIR = join(repoRoot, "docs");

/** Proofs that emit a `figures=` line. A proof that does not is simply not checked here —
 *  this guard never invents a figure it was not given. */
export const PROOFS = ["proof:device-management-health", "proof:link-usability", "proof:task-exception", "proof:verdict-attestation", "proof:work-context", "proof:handoff-sim", "proof:adaptive-proposals", "proof:self-audit", "proof:reliability", "proof:iac", "proof:agent-behavior", "proof:dual-control", "proof:custody-beacon", "proof:rtls-custody", "proof:app-update", "proof:platform-sso", "proof:passkey-assurance", "proof:benchmark-selection", "proof:shift-context", "proof:change-window", "proof:app-protection", "proof:change-draft", "proof:affected-audience", "proof:remediation-verification", "proof:bootstrap-credential", "proof:caep-events", "proof:facility-trust-graph", "proof:emitter-discipline", "proof:policy-binding", "proof:isolation-scope", "proof:mcp-answer-discipline", "proof:decision-continuity", "proof:decision-cascade", "proof:service-lifecycle", "proof:session-readiness", "proof:evidence-coverage", "proof:break-glass", "proof:signalgrid-core", "proof:credential-rotation", "proof:observability-integrity", "proof:local-authority", "proof:launch-profile", "proof:launch-seam", "proof:operating-method", "proof:evidence-adapter", "proof:mobile-app-catalog", "proof:sim-requests", "proof:lane-messages", "proof:remediation-allow", "proof:posture-allow", "proof:app-workflows-parity"];

/** Figures a proof may only print COMPUTED, never as a digit literal.
 *
 *  The docs half of this guard compares documents against what proofs print; it trusts
 *  the proof's own line. That trust was misplaced for these keys: thirteen proofs printed
 *  `ladderRungs=` as a hand-typed number sitting on the same line as genuinely derived
 *  values, and they disagreed — eleven said 6, agent-behavior said 5 against its
 *  six-member action union, and the guard held docs to the 5 (plan rows 124 and 150).
 *  A key listed here must be printed from `${...}`; a literal fails the gate.
 *
 *  SCOPE, stated so it is not over-read: this catches HONEST drift — someone typing the
 *  count they believe. It does not catch `${6}`, a const that is itself a typed number,
 *  or a figures template split across lines. Those are deliberate evasions, not drift. */
export const DERIVED_ONLY_KEYS = ["ladderRungs", "gateClausesPerFamily"];

/** Every `key=<digits>` a proof source prints for a derived-only key. Pure over the
 *  source text so the self-test can plant one. */
export function typedDerivedFigures(src) {
  const found = [];
  const re = new RegExp(`\\b(${DERIVED_ONLY_KEYS.join("|")})=(\\d+)`, "g");
  for (const line of src.split("\n")) {
    if (!line.includes("figures=")) continue;
    for (const m of line.matchAll(re)) found.push(`${m[1]}=${m[2]}`);
  }
  return found;
}

/** Scan every proof source; one failure per literal found. */
export function derivedOnlyFailures(srcDir = join(repoRoot, "scripts", "src")) {
  const failures = [];
  for (const f of readdirSync(srcDir).filter((n) => n.endsWith("-proof.ts")).sort()) {
    for (const hit of typedDerivedFigures(readFileSync(join(srcDir, f), "utf8"))) {
      failures.push(`scripts/src/${f} prints ${hit} as a literal — compute it from the ladder or list it describes`);
    }
  }
  return failures;
}

/** Words marking a number as a deliberate reference to a PAST value or a counterfactual.
 *
 *  Checked on BOTH sides. The first version looked only behind the number, and missed
 *  "…read eight and 1,788 UNTIL a review re-derived them" — where the marker follows what
 *  it qualifies, which is ordinary English. A one-directional check would have forced that
 *  sentence to be rewritten to suit the tool rather than the reader.
 *
 *  TWO EXEMPTION HOLES, both found by a negative control that did NOT fire, both fixed
 *  here, and each verified in BOTH directions against a figure first proven to be checked:
 *
 *  1. THE WINDOW CROSSED NEWLINES. `[^.]{0,60}` stops at a period but not at a line break,
 *     so a marker on the PREVIOUS line silently exempted a number on this one. Breaking a
 *     real checked figure PASSED with an innocent "before" at the end of the line above,
 *     and FAILED once the window was bounded. Now `[^.\n]{0,60}`.
 *
 *  2. THREE MARKERS WERE ORDINARY PROSE. `from`, `rather than` and `would` appear
 *     constantly in normal sentences and carry no past-tense intent — "stated plainly
 *     RATHER THAN buried" exempted the figure that followed it. Removed, and controlled the
 *     same way: the break is caught without them and passes with them restored.
 *
 *  `before` was tested for removal and KEPT. INTEGRATION_CATALOG's "measured it, **before
 *  this fix**, at 21,168 reports" is exactly the deliberate historical usage this list
 *  exists to honour; dropping it would turn a correct sentence into a failure, which is how
 *  a gate earns a reputation for crying wolf and gets switched off.
 *
 *  Neither narrowing breaks a single currently-passing figure — measured, not assumed. */
const MARKER =
  "was|were|previously|originally|earlier|before|until|had|used to|instead of|down to|up to|counterfactual|no longer|→|->";
const HISTORICAL_BEFORE = new RegExp(`\\b(?:${MARKER})\\b[^.\\n]{0,60}$`, "i");
const HISTORICAL_AFTER = new RegExp(`^[^.\\n]{0,60}\\b(?:${MARKER})\\b`, "i");

/** Comma-formatted integers of four digits or more — the shape a measured figure takes in
 *  this repo's prose. Plain four-digit numbers without separators are skipped: they are
 *  far more often years or identifiers than figures. */
const FIGURE_RE = /\b\d{1,3}(?:,\d{3})+\b/g;

/**
 * Did the proof actually RUN? Pure over a spawnSync result so `--self-test` can drive
 * every branch without spawning anything.
 *
 * THE DEFECT THIS CLOSES. `liveFigures` read `run.stdout` and never looked at
 * `run.status`, `run.signal` or `run.error`. A proof that printed its `figures=` line
 * and then FAILED — an assertion further down, a throw during teardown — handed this
 * guard a figure set from a broken run, and every document figure was then validated
 * against it. So did a proof killed at the 180s timeout, which returns a partial
 * transcript and `signal: "SIGTERM"`. The one case that did fail closed was a proof
 * that died before printing anything (no `figures=` line → null), which is exactly the
 * case that made the hole hard to see: the gate looked like it noticed broken proofs.
 *
 * A measurement from a failing measurement process is not a measurement.
 */
export function classifyRun(run) {
  if (run.error) return { ok: false, why: `could not be started (${run.error.message})` };
  if (run.signal) return { ok: false, why: `was killed by ${run.signal} (the 180s timeout?) — a partial transcript is not a measurement` };
  if (run.status !== 0) return { ok: false, why: `FAILED (exit ${run.status}) — figures printed by a failing proof are not measurements` };
  return { ok: true };
}

/**
 * Parse a proof transcript's `figures=` line into the value set the comparison uses.
 * Pure, and separate from the spawn, so the parser has controls of its own.
 */
export function parseFigures(out) {
  const line = out.match(/^figures=(.+)$/m);
  if (!line) return null;
  const values = new Set();
  for (const pair of line[1].split(",")) {
    const [, v] = pair.split("=");
    const n = Number(v);
    if (Number.isFinite(n)) {
      values.add(n);
      values.add(n.toLocaleString("en-US"));
    }
  }
  // Both readers share ONE transcript. An earlier draft called a second function that
  // ran every proof again, doubling a multi-minute gate — the kind of cost that gets a
  // check moved out of preflight, which is the same outcome as deleting it.
  values.named = namedFiguresFrom(out);
  return values;
}

const LIVE_CEILING_MS = 180_000;

function liveFigures(proof) {
  const run = spawnSync("pnpm", ["run", proof], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: LIVE_CEILING_MS,
  });
  return figuresFromRun(run);
}

/** One proof's figures from a finished run — the same judgement whether the run was
 *  serial (`liveFigures`) or one of the concurrent batch (`prefetchLiveFigures`). */
function figuresFromRun(run) {
  const verdict = classifyRun(run);
  if (!verdict.ok) return { ok: false, why: verdict.why };
  const figures = parseFigures(`${run.stdout ?? ""}${run.stderr ?? ""}`);
  if (figures === null) return { ok: false, why: "emitted no `figures=` line. Add one, or remove it from PROOFS" };
  return { ok: true, figures };
}

/**
 * Every registered proof run CONCURRENTLY (bounded by os.availableParallelism(), see
 * scripts/lib/run-bounded.mjs), each result judged by the same `figuresFromRun` the serial
 * path uses. Measured 2026-11-23 on 4 vCPU: the serial loop was 69 s with one core busy.
 * Every proof in PROOFS is still run; nothing is skipped, cached or reordered in the
 * comparison — `main` walks PROOFS in order and looks each result up here.
 */
async function prefetchLiveFigures(proofs) {
  const runs = await runBounded(
    proofs.map((proof) => ({ cmd: "pnpm", args: ["run", proof] })),
    { cwd: repoRoot, timeout: LIVE_CEILING_MS },
  );
  return new Map(proofs.map((proof, i) => [proof, figuresFromRun(runs[i])]));
}

/**
 * The same `figures=` line, keyed — `assertions` → 209, `categories` → 15.
 *
 * WHY A SECOND READER. `liveFigures` above throws the KEY away and keeps only values,
 * which is right for `FIGURE_RE`: that regex matches comma-formatted numbers, and a
 * bare "1,788" in prose has no key attached to compare against.
 *
 * But `FIGURE_RE` is `\d{1,3}(?:,\d{3})+` — it matches ONLY numbers with a thousands
 * separator. Every figure under 1,000 has always been invisible to this guard, and that
 * is where the drift actually lives: `docs/WHAT_SIGNALGRID_DOES_TODAY.md` claimed "13
 * normalized signal categories" against a real 15, and "206 assertions" against a real
 * 209 — the second having ALREADY been hand-corrected once, from 188. A figure that goes
 * stale twice is not a documentation slip, it is a missing check.
 *
 * Widening `FIGURE_RE` to bare integers was the obvious move and is the wrong one: it
 * would match years, versions, ports, percentages and every "13" in ordinary prose. This
 * file argues twice over that a gate which cries wolf gets switched off, and it is right.
 *
 * So this reader is NAMED and therefore narrow. A number is only checked when the
 * document writes it immediately before the figure's own key — "209 assertions",
 * "15 evidence fields". The key word must be present, so prose numbers never match, and
 * the check is exact rather than heuristic.
 */
function namedFiguresFrom(out) {
  const line = out.match(/^figures=(.+)$/m);
  if (!line) return null;
  const named = new Map();
  for (const pair of line[1].split(",")) {
    const [k, v] = pair.split("=");
    const n = Number(v);
    if (k && Number.isFinite(n)) named.set(k.trim(), n);
  }
  return named;
}

/**
 * The nouns a proof's own figure keys use — `assertions`, `categories`, `pairs`.
 *
 * These are a TRIGGER, not a binding. A number is checked when it sits just before one
 * of this proof's figure nouns; it is then tested against the proof's whole value set,
 * exactly as `FIGURE_RE` numbers are.
 *
 * BINDING THE PHRASE TO ONE KEY WAS THE FIRST DESIGN AND IT CRIED WOLF. Anchoring
 * "3,744 compromised-frontier pairs" to the key `pairs` reported it stale against
 * `pairs=9216` — but the document was right: that figure is `veto=3744`, and
 * "288 clean-authority pairs" is `unstick=288`. Four of ten reported problems were the
 * guard's own error. This file argues twice that a gate which cries wolf gets switched
 * off; a gate that invents failures in correct documentation earns that fate fastest.
 *
 * Testing against the value SET keeps the precision that matters — a bare number must
 * still sit beside a figure noun, so years, ports and versions never match — while
 * making it impossible to fail a document for describing a real measurement in its own
 * words.
 */
function figureNouns(named) {
  const nouns = new Set();
  for (const key of named?.keys() ?? []) {
    const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/\s+/);
    nouns.add(words[words.length - 1].replace(/s$/, ""));
  }
  return nouns;
}

function nounPhrase(noun) {
  return new RegExp(`\\b(\\d[\\d,]*)\\s+(?:[A-Za-z-]+\\s+){0,3}${noun}s?\\b`, "gi");
}

/** Any registered-or-not `proof:<name>` mention. Used to decide whether a table row
 *  carries its own scope — see `scopesMentioning`. Deliberately NOT limited to the
 *  PROOFS registry: a row naming a proof that emits no `figures=` line is still a row
 *  about that proof, and inheriting the section's scope would be wrong for it too. */
const PROOF_MENTION_RE = /\bproof:[a-z0-9-]+/;
const PROOF_MENTION_ALL = /\bproof:[a-z0-9-]+/g;

/**
 * Character ranges holding an INLINE code span — a single-backtick pair on one line.
 *
 * A number inside inline backticks is being EXHIBITED, not asserted. `INTAKE_LEDGER.md`
 * row 64 narrates this guard's own development and quotes two figures from other
 * contexts to do it: "value-set membership let `15 evidence fields` pass by colliding
 * with `categories=15`" and "(`3,744 compromised-frontier pairs` is `veto=3744`, not
 * `pairs=9216`)". The first quotes a string that WRONGLY passed an earlier design; the
 * second quotes a correct sentence this guard once cried wolf over. Read as claims they
 * are both false, and the guard failed on both — demanding that a document describing a
 * measurement error be unable to write the erroneous number down.
 *
 * FENCED BLOCKS ARE DELIBERATELY NOT EXEMPT, and that is not a judgement call — the
 * first version of this function exempted them and the pair-set difference immediately
 * showed what it cost:
 *
 *     LOST: proof:signalgrid-core | PRODUCT_CORE_FOUNDATION.md:167 |
 *           "209 deterministic invariant assertions"
 *
 * which is the comment in `pnpm run proof:signalgrid-core   # 209 deterministic
 * invariant assertions` — a live claim about what that command prints, and precisely the
 * kind of figure this guard exists to keep honest. A ```bash block in these docs is a
 * runnable instruction annotated with measurements; an inline span is a quotation. Same
 * character, opposite meaning.
 *
 * THE HOLE THIS STILL OPENS, stated rather than glossed: an author can exempt a live
 * claim by wrapping it in backticks. That is why the count is PRINTED every run beside
 * the out-of-SCOPE and out-of-SHAPE totals — an exemption whose size is visible is a
 * different thing from one that is not — and why the pairing is tight: an inline span
 * may not cross a newline, so a stray backtick cannot silently exempt a region.
 */
function codeSpans(text) {
  const spans = [];
  for (const m of text.matchAll(/`[^`\n]*`/g)) {
    spans.push([m.index, m.index + m[0].length]);
  }
  return spans;
}

/**
 * Which proof a figure is ABOUT, when its scope names more than one.
 *
 * The scope rules above decide what text is about a proof. They do not decide what a
 * figure inside that text is about, and when a scope names several proofs the guard
 * checked every number against every registered one of them. `VALIDATION_EVIDENCE.md`
 * has the row that shows why that is wrong:
 *
 *     | Real-life simulator | `proof:signalgrid-simulator` (11 scenarios / 43
 *       assertions), `proof:room-sim`, `proof:signalgrid-core`, … | PASS |
 *
 * "43 assertions" is bound to the simulator by the parenthetical it sits in — as plainly
 * as English binds anything. The guard read it as a claim about `proof:signalgrid-core`,
 * the only REGISTERED proof in the row, and failed a correct document. Which proof a
 * number gets judged against was decided by which proofs happen to publish figures.
 *
 * So: a figure binds to the nearest PRECEDING proof mention, falling back to the first
 * following one when nothing precedes it. If that proof is not the one being checked,
 * this pass skips the figure — it is checked when its own proof comes round, or
 * announced as unchecked if that proof publishes no figures.
 *
 * PRECEDING, NOT NEAREST-BY-DISTANCE, and a control is why. The first version took the
 * smallest |mentionStart - figureStart|, which sounds neutral and is not: it measures
 * from the START of the mention, so a preceding proof is penalised by the length of its
 * own name. Dropping a deliberately wrong "(9,999 assertions)" immediately after
 * `proof:signalgrid-core` in a four-proof row, the guard PASSED — 9,999 had been
 * attributed to `proof:signalgrid-grid`, four characters further on in the other
 * direction. A rule that systematically prefers the FOLLOWING proof would have shipped
 * looking symmetric. English binds a parenthetical to what precedes it, and so does this.
 *
 * THIS CANNOT NARROW A SINGLE-PROOF SCOPE, which is the property that makes it safe: if
 * a scope names one distinct proof, every figure binds to that proof whichever side it
 * falls on. It changes behaviour only where the old rule had to guess.
 */
function nearestProof(mentions, at) {
  let before = null;
  let after = null;
  for (const m of mentions) {
    if (m.index <= at) {
      if (before === null || m.index > before.index) before = m;
    } else if (after === null || m.index < after.index) {
      after = m;
    }
  }
  return (before ?? after)?.name ?? null;
}

/** Scope by SECTION — except for a table row that names its own proof.
 *
 *  SECTION, not paragraph, because paragraph scope was the first attempt and it was too
 *  narrow to catch the drift that actually happened: the stale "eight" and "1,788" sat
 *  in a paragraph about a REMOVED guard, several paragraphs from the one naming the
 *  proof. A doc section is the unit a reader treats as being about one thing.
 *
 *  THE TABLE-ROW EXCEPTION, and the measurement that forced it. `docs/INTAKE_LEDGER.md`
 *  is one `## Ledger` section holding fifty-plus rows about fifty-plus unrelated inputs.
 *  Under pure section scope every comma-formatted number anywhere in that table was
 *  checked against every proof named anywhere in that table — so a row stating its OWN
 *  proof's live figures failed against five other proofs it merely shares a table with.
 *  That is not drift detection; it is a scope that cannot express what the document is.
 *
 *  The rule: a table row that names a proof is SELF-SCOPING; a row that names none
 *  inherits its section's scope. That keeps the coverage that matters — a laws table
 *  whose figures sit under a heading paragraph naming the proof is still checked against
 *  it, because those rows name no proof of their own — while stopping one row from being
 *  judged against another row's proof. It can only ever remove (proof, figure) pairs that
 *  were never about each other; it cannot hide a number from the proof it belongs to,
 *  because the row that names that proof is exactly the row that stays scoped to it.
 *
 *  THE SAME UNIT IN THE OTHER SYNTAX: a top-level LIST ITEM. `INTEGRATION_CATALOG`'s
 *  "Endpoint-management, NAC, entitlement and provisioning proofs" section is a bulleted
 *  list of one entry per proof — structurally identical to the ledger table, written with
 *  `-` instead of `|`. It went unnoticed only because none of the proofs it named were
 *  registered here; the moment one was, every OTHER bullet's figures (1,200 for
 *  entitlement-binding, 3,600 and 14,400 for response-accountability) were judged against
 *  that one proof. The table-row rule was the right rule attached to the wrong syntax.
 *
 *  A list item is its `- `/`* ` line plus the indented lines continuing it, so the block
 *  is reconstructed rather than assumed to be one line — a multi-line bullet is one
 *  bullet. Nested bullets stay with their parent: they are continuation, not a new
 *  subject.
 *
 *  NARROWING A GUARD NEEDS EVIDENCE, NOT AN ARGUMENT, so this one was measured rather
 *  than reasoned about: the (proof, figure) pair sets were computed under both the old
 *  and new scoping and differenced. Exactly five pairs are lost and none is gained, and
 *  every lost pair is `proof:service-lifecycle` against a number belonging to a
 *  different bullet — 1,200 (entitlement-binding), 1,440 (uem), 3,600 and 14,400
 *  (response-accountability), and 1,128, which is a character-length allowlist bound and
 *  never was a figure. No other proof loses a pair; no proof loses one of its own. */
function scopesMentioning(text, needle) {
  const lines = text.split("\n");
  const bounds = [];
  lines.forEach((l, i) => {
    if (/^#{2,3} /.test(l)) bounds.push(i);
  });
  bounds.push(lines.length);
  const sections = [];
  for (let i = 0; i < bounds.length - 1; i += 1) {
    sections.push({ start: bounds[i], lines: lines.slice(bounds[i], bounds[i + 1]) });
  }
  // A doc with no headings is one section.
  if (sections.length === 0) sections.push({ start: 0, lines });

  const scopes = [];
  for (const section of sections) {
    // Self-scoped units are BLANKED rather than removed, so a match's line offset inside
    // the inherited scope still maps back to its real line number in the file.
    const inherited = [...section.lines];

    for (let i = 0; i < inherited.length; i += 1) {
      const line = inherited[i];
      // A table row: one line, self-scoping when it names a proof.
      if (/^\s*\|/.test(line) && PROOF_MENTION_RE.test(line)) {
        if (line.includes(needle)) scopes.push({ p: line, startLine: section.start + i });
        inherited[i] = "";
        continue;
      }
      // A top-level list item: this line plus its indented continuations.
      if (/^[-*] /.test(line)) {
        let end = i + 1;
        while (end < inherited.length && /^\s+\S/.test(inherited[end])) end += 1;
        const block = inherited.slice(i, end).join("\n");
        if (PROOF_MENTION_RE.test(block)) {
          if (block.includes(needle)) scopes.push({ p: block, startLine: section.start + i });
          for (let k = i; k < end; k += 1) inherited[k] = "";
        }
        i = end - 1;
      }
    }

    const joined = inherited.join("\n");
    if (joined.includes(needle)) scopes.push({ p: joined, startLine: section.start });
  }
  return scopes;
}

/**
 * @param {object} [opts]
 * @param {(proof: string) => {ok: boolean, figures?: Set<any>, why?: string}} [opts.figuresFor]
 *        how to obtain a proof's figures — injected so `--self-test` can drive the
 *        COMPARISON against a known figure set instead of spawning 44 proofs.
 * @param {string} [opts.docsDir] the documentation tree to scan.
 * @param {string[]} [opts.proofs] which proofs to check.
 * @param {boolean} [opts.returnFailures] return the failure count instead of exiting,
 *        so the self-test can assert both directions of the comparison.
 */
function main(opts = {}) {
  // `opts.prefetched` is the concurrent live batch; a proof missing from it (never the case
  // from the entrypoint, which prefetches PROOFS itself) falls back to a serial live run,
  // so a lookup can never silently skip a proof.
  const figuresFor = opts.figuresFor ?? ((proof) => opts.prefetched?.get(proof) ?? liveFigures(proof));
  const docsDir = opts.docsDir ?? DOCS_DIR;
  const proofList = opts.proofs ?? PROOFS;
  if (!opts.quiet) console.log("Docs↔proof FIGURE guard — a number stated as a measurement must still be one\n");

  let failures = 0;
  let checked = 0;
  // A live run (no injected figures) also checks the proofs' OWN lines: a figure the
  // docs are held to is worthless if the proof typed it. See DERIVED_ONLY_KEYS.
  if (opts.figuresFor === undefined) {
    for (const why of derivedOnlyFailures()) {
      console.error(`✗ ${why}.`);
      failures += 1;
    }
  }
  /** DISTINCT figures reached, keyed by file + line + value.
   *
   *  `checked` counts (proof, figure) PAIRS, and one figure can be paired with several
   *  proofs that share a scope — so subtracting it from the document's total to report
   *  "not checked" understates the gap, and with enough multi-proof sections would go
   *  negative. The coverage line this guard prints is itself a measurement; it gets the
   *  same treatment as the ones it polices. */
  const reached = new Set();
  const pairLog = [];
  /** Figures deliberately NOT judged, keyed by file+line+offset so a figure skipped for
   *  several proofs is counted once. Printed every run — see the coverage block below. */
  const quoted = new Set();
  const attributedElsewhere = new Set();
  // RECURSIVE on purpose (D3): a doc moved into docs/research/ must stay inside
  // guard scope — a non-recursive scan let a move silently un-check a figure.
  const docFiles = readdirSync(docsDir, { recursive: true }).map(String).filter((f) => f.endsWith(".md"));

  for (const proof of proofList) {
    const result = figuresFor(proof);
    if (!result.ok) {
      console.error(`✗ ${proof} — ${result.why}.`);
      failures += 1;
      continue;
    }
    const figures = result.figures;
    const live = [...figures].filter((v) => typeof v === "string").sort();
    console.log(`  ${proof} — live figures: ${live.join(", ")}`);

    for (const file of docFiles) {
      const text = readFileSync(join(docsDir, file), "utf8");
      for (const { p, startLine } of scopesMentioning(text, proof)) {
        const mentions = [...p.matchAll(PROOF_MENTION_ALL)].map((x) => ({ name: x[0], index: x.index }));
        const spans = codeSpans(p);
        /** Shared by both passes: is this figure an exhibit, or about another proof?
         *  Returns true when the figure should not be judged against `proof`. */
        const skip = (at, key) => {
          if (spans.some(([a, b]) => at >= a && at < b)) {
            quoted.add(key);
            return true;
          }
          const owner = nearestProof(mentions, at);
          if (owner !== null && owner !== proof) {
            attributedElsewhere.add(key);
            return true;
          }
          return false;
        };
        // ── NOUN-ADJACENT pass — see figureNouns. Catches figures under 1,000,
        // which `FIGURE_RE` (comma-formatted only) has never been able to see.
        for (const noun of figureNouns(figures.named)) {
          for (const m of p.matchAll(nounPhrase(noun))) {
            const stated = Number(m[1].replace(/,/g, ""));
            if (!Number.isFinite(stated)) continue;
            const lineNo = startLine + p.slice(0, m.index).split("\n").length - 1;
            if (skip(m.index, `${file}:${lineNo}:${m.index}`)) continue;
            checked += 1;
            reached.add(`${file}:${lineNo}:${m.index}:noun:${m[0]}`);
            pairLog.push(`${proof} | ${file}:${lineNo} | noun | ${m[0].trim()}`);
            // A MULTI-WORD key binds exactly when the phrase contains all its words:
            // "15 evidence fields" is unambiguously `evidenceFields`, so it is checked
            // against 18 rather than against the value set — where it would have passed
            // by colliding with `categories=15`, a different measurement entirely.
            //
            // Single-word keys deliberately do NOT bind. "3,744 compromised-frontier
            // pairs" contains "pairs", but its real key is `veto`; binding on one word
            // is what produced four false failures against correct documentation.
            const phrase = m[0].toLowerCase();
            let bound = null;
            for (const [key, value] of figures.named ?? []) {
              const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/\s+/);
              if (words.length < 2) continue;
              if (words.every((w) => phrase.includes(w.replace(/s$/, "")))) bound = { key, value };
            }
            if (bound) {
              if (stated === bound.value) continue;
              const b4 = p.slice(0, m.index);
              const af = p.slice(m.index + m[0].length);
              if (HISTORICAL_BEFORE.test(b4) || HISTORICAL_AFTER.test(af)) continue;
              console.error(`\n✗ docs/${file} — "${m[0].trim()}" in a section about ${proof},`);
              console.error(`  but that proof measures ${bound.key}=${bound.value}.`);
              failures += 1;
              continue;
            }
            if (figures.has(stated)) continue;
            const before = p.slice(0, m.index);
            const after = p.slice(m.index + m[0].length);
            if (HISTORICAL_BEFORE.test(before) || HISTORICAL_AFTER.test(after)) continue;
            console.error(`\n✗ docs/${file} — "${m[0].trim()}" in a section about ${proof},`);
            console.error(`  but that proof's live figures are: ${live.join(", ")}`);
            failures += 1;
          }
        }

        for (const m of p.matchAll(FIGURE_RE)) {
          const lineNo = startLine + p.slice(0, m.index).split("\n").length - 1;
          if (skip(m.index, `${file}:${lineNo}:${m.index}`)) continue;
          checked += 1;
          reached.add(`${file}:${lineNo}:${m.index}:${m[0]}`);
          pairLog.push(`${proof} | ${file}:${lineNo} | comma | ${m[0]}`);
          if (figures.has(m[0])) continue;
          // A deliberate comparison to a past value or a counterfactual, in either
          // direction. Judged by the words around the number rather than by an allowlist of
          // numbers — an allowlist of numbers would itself go stale, which is the exact
          // failure being guarded against.
          const before = p.slice(0, m.index);
          const after = p.slice(m.index + m[0].length);
          if (HISTORICAL_BEFORE.test(before) || HISTORICAL_AFTER.test(after)) continue;
          console.error(`\n✗ docs/${file} — "${m[0]}" is stated in a ${p.includes("\n") ? "section" : "table row"} about ${proof},`);
          console.error(`  but that proof's live figures are: ${live.join(", ")}`);
          const line = p.split("\n").find((l) => l.includes(m[0])) ?? "";
          console.error(`  ${line.trim().slice(0, 160)}`);
          failures += 1;
        }
      }
    }
  }

  // ANNOUNCE WHAT THIS GUARD CANNOT SEE, every run. `checked` on its own reads as
  // coverage, and it is not: two independent filters keep most doc figures out of
  // reach, and an audit found 11 stale claims living in the gap — including a copy
  // of a fossil that had just been corrected 40 lines away in another file.
  //
  //   SCOPE filter  — only `docs/*.md`, and only inside a `##`/`###` section whose
  //                   text contains a registered `proof:<name>`. A section naming a
  //                   GUARD, a script, a suite, or the `proof:*` glob matches nothing,
  //                   and `####` does not open a section.
  //   SHAPE filter  — FIGURE_RE sees only comma-formatted numbers >= 1,000. Every
  //                   bare number is invisible even inside a perfectly scoped section.
  //
  // Both are stated as live measurements rather than prose so they cannot quietly rot
  // the way the numbers they describe did.
  const allCommaFigures = docFiles.reduce(
    (n, f) => n + [...readFileSync(join(docsDir, f), "utf8").matchAll(FIGURE_RE)].length,
    0,
  );
  const bareMeasurementRe =
    /\b\d{2,3}\b(?=[^.\n]{0,24}\b(?:checks?|assertions?|gates?|mutations?|proofs?|scripts?|states?|combos?|categories|tests?|survivors?|killed|scenarios?|dimensions?|connectors?|targets?)\b)/gi;
  const bareMeasurements = docFiles.reduce(
    (n, f) => n + [...readFileSync(join(docsDir, f), "utf8").matchAll(bareMeasurementRe)].length,
    0,
  );

  // FIGURE_GUARD_DUMP=<path> writes every (proof, file:line, figure) pair this run
  // judged. It exists to make the rule stated in `scopesMentioning` — "NARROWING A GUARD
  // NEEDS EVIDENCE, NOT AN ARGUMENT" — something you can execute rather than promise:
  // dump before the change, dump after, `comm` the two, and read what coverage moved.
  //
  // Both narrowings below were accepted on that evidence, 68 pairs → 64, none gained:
  //
  //     LOST  INTAKE_LEDGER.md:43     1,000               (FIGURE_RE's own bound)
  //     LOST  INTAKE_LEDGER.md:43     3,744               (a quoted example)
  //     LOST  INTAKE_LEDGER.md:43     15 evidence fields  (a quoted WRONG example)
  //     LOST  VALIDATION_EVIDENCE.md:24  43 assertions    (the simulator's, not core's)
  //
  // The same procedure rejected a third: exempting FENCED blocks alongside inline spans
  // cost `209 deterministic invariant assertions` in PRODUCT_CORE_FOUNDATION.md, a live
  // claim, so fenced blocks stayed in scope. The argument for it had sounded identical.
  if (process.env.FIGURE_GUARD_DUMP) {
    writeFileSync(process.env.FIGURE_GUARD_DUMP, pairLog.sort().join("\n"));
  }
  console.log(`\nfigures checked in docs: ${reached.size} distinct (${checked} proof×figure pairs)`);
  console.log(
    `NOT checked — out of SCOPE: ${allCommaFigures - reached.size} of ${allCommaFigures} comma-formatted figures ` +
      `sit outside any proof-named scope`,
  );
  console.log(
    `NOT checked — out of SHAPE: ~${bareMeasurements} bare measurement-adjacent numbers ` +
      `(FIGURE_RE only matches comma-formatted values >= 1,000)`,
  );
  console.log(
    `NOT checked — QUOTED: ${quoted.size} figures sit inside backticks (exhibits a document ` +
      "writes down, not claims it makes)",
  );
  console.log(
    `NOT checked — ATTRIBUTED ELSEWHERE: ${attributedElsewhere.size} figures in multi-proof ` +
      "scopes bind to a nearer proof than the one being checked",
  );
  console.log(
    "  Partial coverage announced every run is a very different thing from partial\n" +
      "  coverage that looks complete. Widening either filter is tracked work, not a waiver.",
  );

  if (failures > 0) {
    if (opts.returnFailures) return failures;
    console.error(
      `\nFigure guard FAILED: ${failures} problem${failures === 1 ? "" : "s"}.\n\n` +
        "A number presented as a measurement has to still be one. Either re-measure and update\n" +
        "the doc, or — if the number is a deliberate reference to a past value — write it that\n" +
        'way ("was 1,037,232", "down from 21,168"), which is both clearer and recognised here.\n',
    );
    process.exit(1);
  }

  // REPORTED, never fatal: the age of the performance baseline this guard CANNOT cover.
  //
  // docs/RELIABILITY_SLO.md says so about itself, in the section below its table:
  // this guard "catches comma-formatted numbers of 1000 or more inside a section
  // naming a proof; `1.3 ms` is neither. Nothing mechanical keeps the latency figure
  // true, so keeping it true is a standing duty of the performance-engineer role."
  //
  // A standing duty nobody is reminded of is how a figure fossilises. The absolute
  // values stay UNGATED on purpose — a latency threshold on a shared runner is a flaky
  // gate, and a flaky gate gets switched off — but the DATE is not a judgement call, so
  // its age is printed on every run. Stale is reported, never fatal: the honest reason
  // to re-measure is that the decision path changed, not that a calendar rolled over.
  const sloAge = baselineAge(readFileSync(resolve(repoRoot, "docs/RELIABILITY_SLO.md"), "utf8"), new Date());
  if (sloAge === null) {
    console.log("\n  ⚠ docs/RELIABILITY_SLO.md — no dated performance baseline found where one is expected.");
  } else {
    const note = sloAge.days >= 90 ? "  ← re-measure: the decision path has had a quarter to move" : "";
    console.log(`\n  performance baseline (REPORTED, not gated): re-measured ${sloAge.date}, ${sloAge.days} day(s) ago${note}`);
  }

  console.log("Figure guard passed — every measured figure in the docs matches a live proof run.");
  return failures;
}


/**
 * Age of the performance baseline in docs/RELIABILITY_SLO.md, or null if the dated
 * sentence that owns it is gone. Exported so it can be self-tested; `now` is injected
 * so the test does not depend on today's date.
 */
export function baselineAge(text, now) {
  const m = text.match(/re-measured on \*\*(\d{4})-(\d{2})-(\d{2})\*\*/);
  if (m === null) return null;
  const then = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const days = Math.floor((now.getTime() - then) / 86_400_000);
  return { date: `${m[1]}-${m[2]}-${m[3]}`, days };
}

/**
 * Falsification for the baseline-age REPORT. It is a report and not a gate, so the bar
 * is "can it be watched failing", not "does it fail the build".
 *   node scripts/check-proof-figures.mjs --self-test
 */
async function selfTest() {
  const NOW = new Date("2026-08-24T00:00:00Z");
  const doc = (d) => `The figures were re-measured on **${d}** and all still hold:`;
  const checks = [];
  checks.push(...[
    ["a same-day baseline reports 0 days", baselineAge(doc("2026-08-24"), NOW)?.days === 0],
    ["a 90-day-old baseline reports 90 — the age is real arithmetic, not a flag",
      baselineAge(doc("2026-05-26"), NOW)?.days === 90],
    ["the date is echoed back so the reader can check it", baselineAge(doc("2026-05-26"), NOW)?.date === "2026-05-26"],
    ["a MISSING dated sentence returns null rather than a comfortable zero",
      baselineAge("no dated baseline anywhere in this text", NOW) === null],
    ["an unbolded date does not count — the report tracks the sentence that owns the table",
      baselineAge("re-measured on 2026-05-26 and all still hold:", NOW) === null],
    ["LIVE: the committed RELIABILITY_SLO.md still carries a parseable baseline date",
      baselineAge(readFileSync(resolve(repoRoot, "docs/RELIABILITY_SLO.md"), "utf8"), NOW) !== null],
  ]);
  // ── the RUN was a real run: figures from a failed proof are not measurements ──
  checks.push(["a proof exiting 0 is usable", classifyRun({ status: 0 }).ok === true]);
  checks.push(["a proof exiting NON-ZERO is refused — the planted defect", classifyRun({ status: 1 }).ok === false]);
  checks.push(["a proof KILLED by a signal is refused (a partial transcript is not a measurement)", classifyRun({ status: null, signal: "SIGTERM" }).ok === false]);
  checks.push(["a spawn that could not start is refused", classifyRun({ error: new Error("ENOENT") }).ok === false]);
  // …and the concurrent runner must hand classifyRun those same shapes, live.
  for (const [name, ok] of await runBoundedControls()) checks.push([`runner: ${name}`, ok]);
  checks.push(["the refusal NAMES the exit code, so the reader is not left guessing", /exit 3/.test(classifyRun({ status: 3 }).why)]);

  // ── the PARSER reads what a proof actually prints ─────────────────────────
  const transcript = "some log\nfigures=pairs=1234,categories=15\ndone\n";
  const parsed = parseFigures(transcript);
  checks.push(["a `figures=` line parses to its values, comma-formatted and bare", parsed.has(1234) && parsed.has("1,234") && parsed.has(15)]);
  checks.push(["…and keeps the KEYS for the named comparison", parsed.named.get("pairs") === 1234 && parsed.named.get("categories") === 15]);
  checks.push(["a transcript with NO figures line parses to null, never an empty set", parseFigures("no figures here") === null]);

  // ── DERIVED-ONLY figures: a typed literal is caught, a computed one is not ──
  checks.push(["a proof printing ladderRungs as a LITERAL is caught — the planted defect",
    typedDerivedFigures("console.log(`figures=combos=${n},signals=5,ladderRungs=5`);").join() === "ladderRungs=5"]);
  checks.push(["…and gateClausesPerFamily likewise",
    typedDerivedFigures("console.log(`figures=families=${F.length},gateClausesPerFamily=4`);").join() === "gateClausesPerFamily=4"]);
  checks.push(["a COMPUTED ladderRungs passes (the scan is not always-red)",
    typedDerivedFigures("console.log(`figures=combos=${n},ladderRungs=${FAMILY_ACTIONS.length}`);").length === 0]);
  checks.push(["a literal OUTSIDE a figures= line is not this scan's business",
    typedDerivedFigures("const note = 'ladderRungs=5 was the old value';").length === 0]);
  checks.push(["LIVE: no committed proof prints a derived-only figure as a literal",
    derivedOnlyFailures().length === 0]);

  // ── THE COMPARISON ITSELF, planted in both directions ─────────────────────
  // Until this existed, nothing in the self-test touched the thing the gate is FOR:
  // every control was about the baseline-age REPORT, which is not even gated.
  const tmp = mkdtempSync(join(tmpdir(), "figure-guard-selftest-"));
  try {
    // The fixture runs print a full guard report each; silence them so the self-test's
    // own verdict is readable. Restored in `finally`, always.
    const realLog = console.log;
    const realErr = console.error;
    const hush = () => { console.log = () => {}; console.error = () => {}; };
    const unhush = () => { console.log = realLog; console.error = realErr; };
    const injected = (out) => () => ({ ok: true, figures: parseFigures(out) });
    const doc = (n) => `# Fixture\n\n## About proof:local-authority\n\nThe proof measures **${n} pairs** on this tree.\n`;
    const run = (n, out) => {
      writeFileSync(join(tmp, "FIXTURE.md"), doc(n));
      hush();
      try {
        return main({ figuresFor: injected(out), docsDir: tmp, proofs: ["proof:local-authority"], returnFailures: true, quiet: true });
      } finally {
        unhush();
      }
    };
    const agreeing = run("1,234", "figures=pairs=1234\n");
    const drifted = run("9,999", "figures=pairs=1234\n");
    checks.push(["a document figure that MATCHES the proof passes (the comparison is not always-red)", agreeing === 0]);
    checks.push(["a document figure that DRIFTED from the proof FAILS — the planted defect", drifted > 0]);
    // …and a failing proof must not be able to certify a document at all.
    writeFileSync(join(tmp, "FIXTURE.md"), doc("1,234"));
    hush();
    let brokenProof;
    try {
      brokenProof = main({
        figuresFor: () => ({ ok: false, why: "FAILED (exit 1)" }),
        docsDir: tmp, proofs: ["proof:local-authority"], returnFailures: true, quiet: true,
      });
    } finally {
      unhush();
    }
    checks.push(["a FAILING proof cannot certify a document — it is a failure, not a pass", brokenProof > 0]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  const failed = checks.filter(([, ok]) => !ok);
  for (const [n, ok] of checks) console.log(`  ${ok ? "ok" : "FAIL"} — self-test: ${n}`);
  console.log(`\nself-test ${failed.length === 0 ? "passed" : "FAILED"} (${checks.length - failed.length}/${checks.length})`);
  return failed.length === 0 ? 0 : 1;
}

if (IS_MAIN && process.argv.includes("--self-test")) process.exit(await selfTest());
if (IS_MAIN) main({ prefetched: await prefetchLiveFigures(PROOFS) });
