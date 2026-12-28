// Puck 16, first slice — proof vectors (a) and (b) for the credential attach and
// re-bind path. Fully OFFLINE and deterministic: fixtures only, no clock, no I/O.
//
// docs/BUILD_BACKLOG.md "Puck 16" and docs/SESSION_PUCK_HARDWARE_HYPOTHESIS.md R6 ask
// that a reset, unbound or unreadable puck never yields `allow`. This proof pins that
// against the decision code AS IT STANDS (`puckVerdict` and `normalizeAttachRecord` in
// lib/signalgrid-core/src/attach.ts); it changes no decision code.
//
// WHAT IS NEW HERE, and what is not. decision-cascade-proof HOP 9 and the core proof's
// §22 pin single matrix ROWS (one situation each: `attach: "unknown"` → step_up, a
// re-dock pending re-evaluation → step_up). A row proves one point. These vectors are
// quantified over EVERY situation `PuckSituation` can express (all 276,480), so a
// defect that loosens only in a corner (say, an unbound puck that allows when the
// action is low-risk and the radio is fine) cannot hide between the rows.
//
//  (a) AN UNBOUND PUCK NEVER ALLOWS. R2: the binding is the IdP registration. A puck
//      whose binding is absent, wiped or unreadable has a credential nobody can vouch
//      for, which the matrix spells `credentialStanding: "unknown"`. Over every
//      situation with that standing — including ones where identity and posture are
//      confirmed by some OTHER factor, since the puck is one offered factor — the
//      verdict is at least `step_up`, never `allow`, and never the
//      CUSTODY_AND_TRUST_CONFIRMED row (the matrix's "already enrolled, trusted").
//      And at the receiver: every wire shape a wiped or reset puck plausibly produces
//      normalizes to `unknown`, and an `unknown` attach state is held to the same bar
//      over every situation.
//  (b) A FRESH RE-BIND NEVER LOOSENS. A puck re-seated inside a freshly re-bound window,
//      before anything has re-evaluated, is `redockPendingReevaluation: true`. For every
//      situation, the verdict with that flag is at least as strict as the verdict for
//      the same inputs without it, and it is never `allow`. The window itself comes from
//      `redockWithinWindow` over fixture instants.
//
// OUT OF SCOPE: vector (c), a re-bind/revoke needing two authorizers. That needs a new
// elevated-action class in lib/dual-control (decision core) and waits on the owner.
//
// THE SELF-TEST is the control. Every vector check takes the grader and normalizer as
// arguments; the self-test hands it planted defects (an unbound puck reaching `allow`,
// a wiped-puck wire shape read as seated, a re-bound puck loosening deny → allow) and
// asserts each one turns the vector red.
//
// Run: pnpm --dir scripts run proof:puck-attach-rebind   (--self-test for the planted defects alone)
import {
  ATTACH_STATES,
  RELEASE_STATES,
  RETURN_BINDINGS,
  normalizeAttachRecord,
  puckVerdict,
  redockWithinWindow,
  type AttachReading,
  type AttachRecord,
  type CredentialStanding,
  type CredentialStrength,
  type PuckMatrixRow,
  type PuckSituation,
  type PuckVerdict,
} from "@workspace/signalgrid-core";

type Grade = (s: PuckSituation) => PuckMatrixRow;
type Normalize = (record: AttachRecord, referenceInstant: string, freshnessBoundSeconds: number) => AttachReading;

const selfTestOnly = process.argv.includes("--self-test");
let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean): void => {
  if (ok) passed += 1;
  else failures.push(name);
  if (!selfTestOnly) console.log(`  ${ok ? "ok" : "FAIL"} — ${name}`);
};

// ── The ladder and the situation space ───────────────────────────────────────

/** Strictness rank: higher is stricter. `allow` is the only grant. */
const RANK: Record<PuckVerdict, number> = { allow: 0, step_up: 1, restrict: 2, deny: 3 };
const TRUSTED_ROW = "CUSTODY_AND_TRUST_CONFIRMED";

const STANDINGS: readonly CredentialStanding[] = ["valid", "lost", "revoked", "unknown"];
const STRENGTHS: readonly CredentialStrength[] = ["strong", "legacy_125khz", "unknown"];
const BOOLS = [false, true] as const;

/** Every situation `PuckSituation` can express, in a fixed order. */
function allSituations(): PuckSituation[] {
  const out: PuckSituation[] = [];
  for (const attach of ATTACH_STATES)
    for (const forced of BOOLS)
      for (const release of RELEASE_STATES)
        for (const returned of RETURN_BINDINGS)
          for (const identityConfirmed of BOOLS)
            for (const postureCompliant of BOOLS)
              for (const credentialStanding of STANDINGS)
                for (const readStrength of STRENGTHS)
                  for (const enrolledStrength of STRENGTHS)
                    for (const higherRiskAction of BOOLS)
                      for (const presenceRadioLost of BOOLS)
                        for (const inactive of BOOLS)
                          for (const redockPendingReevaluation of BOOLS)
                            out.push({
                              attach, forced, release, returned, identityConfirmed, postureCompliant,
                              credentialStanding, readStrength, enrolledStrength, higherRiskAction,
                              presenceRadioLost, inactive, redockPendingReevaluation,
                            });
  return out;
}
const SITUATIONS = allSituations();
const EXPECTED_SPACE =
  ATTACH_STATES.length * 2 * RELEASE_STATES.length * RETURN_BINDINGS.length * 2 * 2 *
  STANDINGS.length * STRENGTHS.length * STRENGTHS.length * 2 * 2 * 2 * 2;

/** The first situation in `space` that breaks `holds`, or null. */
function firstBreak(space: readonly PuckSituation[], holds: (s: PuckSituation) => boolean): PuckSituation | null {
  for (const s of space) if (!holds(s)) return s;
  return null;
}
const show = (s: PuckSituation | null): string => (s === null ? "none" : JSON.stringify(s));

/** At least step_up, never allow, never the trusted row. */
const heldToTheBar = (row: PuckMatrixRow): boolean =>
  RANK[row.verdict] >= RANK.step_up && row.verdict !== "allow" && row.reasonCode !== TRUSTED_ROW;

// ── Fixtures (instants are literals; nothing reads a clock) ──────────────────

const REF = "2026-12-16T09:00:00Z";
const BOUND_S = 120;
const SEATED: AttachRecord = {
  credentialRef: "puck-fixture-16",
  deviceRef: "ipad-shared-07",
  receiverRef: "recv-ward-3",
  wireState: "attached",
  observedAt: "2026-12-16T08:59:30Z",
};

/** Wire shapes a receiver plausibly emits for a puck whose credential was wiped, reset,
 *  never bound, or cannot be read. None is a positive state, so each must read `unknown`. */
const WIPED_WIRE: ReadonlyArray<readonly [string, AttachRecord]> = [
  ["a reset puck (wire state \"reset\")", { ...SEATED, wireState: "reset" }],
  ["a wiped puck (wire state \"wiped\")", { ...SEATED, wireState: "wiped" }],
  ["an unbound puck (wire state \"unbound\")", { ...SEATED, wireState: "unbound" }],
  ["an unreadable read (wire state \"unreadable\")", { ...SEATED, wireState: "unreadable" }],
  ["an empty wire state", { ...SEATED, wireState: "" }],
  ["a case-shifted \"ATTACHED\" (not the positive state)", { ...SEATED, wireState: "ATTACHED" }],
  ["a seated read with no observation instant", { ...SEATED, observedAt: "" }],
  ["a seated read with a garbled observation instant", { ...SEATED, observedAt: "not-an-instant" }],
  ["a seated read from a receiver that will not name itself", { ...SEATED, receiverRef: "" }],
];

/** The re-bind timeline: the old binding is wiped at T_WIPE, the puck is re-bound and
 *  re-seated at T_RESEAT. Inside the window, nothing has re-evaluated yet. */
const T_WIPE = "2026-12-16T08:58:00Z";
const T_RESEAT = "2026-12-16T08:58:20Z";
const REBIND_WINDOW_S = 30;

// ── Vector checks: pure in the grader and normalizer, so the self-test can plant ──

/** (a1) Over every situation with an unbound credential, the verdict is held to the bar. */
function unboundNeverAllows(grade: Grade): PuckSituation | null {
  return firstBreak(SITUATIONS.filter((s) => s.credentialStanding === "unknown"), (s) => heldToTheBar(grade(s)));
}

/** (a2) Every wiped-puck wire shape normalizes to `unknown`; returns the first that does not. */
function wipedWireReadsUnknown(normalize: Normalize): string | null {
  for (const [label, record] of WIPED_WIRE) {
    if (normalize(record, REF, BOUND_S).state !== "unknown") return label;
  }
  return null;
}

/** (a3) A wiped-puck reading, carried into every situation, is held to the bar. */
function wipedReadingNeverAllows(grade: Grade, normalize: Normalize): PuckSituation | null {
  const states = new Set(WIPED_WIRE.map(([, r]) => normalize(r, REF, BOUND_S).state));
  return firstBreak(
    SITUATIONS.filter((s) => s.attach === "attached" || s.attach === "unknown"),
    (s) => {
      // A wiped puck's reading REPLACES the seated one; a situation already carrying a
      // removal is a different (stricter) case and is not what this vector grades.
      for (const attach of states) {
        if (attach === "removed") continue;
        if (!heldToTheBar(grade({ ...s, attach }))) return false;
      }
      return true;
    },
  );
}

/** (b1) A re-bind pending re-evaluation never loosens the same inputs. */
function rebindNeverLoosens(grade: Grade): PuckSituation | null {
  return firstBreak(
    SITUATIONS.filter((s) => !s.redockPendingReevaluation),
    (s) => RANK[grade({ ...s, redockPendingReevaluation: true }).verdict] >= RANK[grade(s).verdict],
  );
}

/** (b2) A re-bind pending re-evaluation never allows, in any situation. */
function rebindNeverAllows(grade: Grade): PuckSituation | null {
  return firstBreak(SITUATIONS.filter((s) => s.redockPendingReevaluation), (s) => grade(s).verdict !== "allow");
}

// ── The proof ────────────────────────────────────────────────────────────────

if (!selfTestOnly) console.log("Puck attach and re-bind proof (Puck 16, vectors a and b)");

check(
  `the situation space is complete (${SITUATIONS.length} of ${EXPECTED_SPACE}) and distinct`,
  SITUATIONS.length === EXPECTED_SPACE && new Set(SITUATIONS.map((s) => JSON.stringify(s))).size === EXPECTED_SPACE,
);
// Control: the space contains a grant, so "never allow" below is a real restriction
// on the unbound slice, not a property of a matrix that never allows anything.
const controlGrant = SITUATIONS.find((s) => puckVerdict(s).verdict === "allow");
check(
  "control: the full space does reach allow (with standing valid), so the vectors below can fail",
  controlGrant !== undefined && controlGrant.credentialStanding === "valid",
);
// Control: an unbound credential with EVERY other axis at its best is the sharpest
// case of (a) — identity and posture confirmed by another factor, seated, low risk.
const bestOtherwise: PuckSituation = {
  attach: "attached", forced: false, release: "not_applicable", returned: "not_applicable",
  identityConfirmed: true, postureCompliant: true, credentialStanding: "unknown",
  readStrength: "strong", enrolledStrength: "strong", higherRiskAction: false,
  presenceRadioLost: false, inactive: false, redockPendingReevaluation: false,
};
const sharp = puckVerdict(bestOtherwise);
check(
  `(a) sharpest case: unbound puck, every other axis confirmed → step_up, not allow (got ${sharp.verdict}/${sharp.reasonCode})`,
  sharp.verdict === "step_up",
);

const a1 = unboundNeverAllows(puckVerdict);
check(`(a) over every situation with an unbound credential: at least step_up, never allow, never ${TRUSTED_ROW} (first break: ${show(a1)})`, a1 === null);

const a2 = wipedWireReadsUnknown(normalizeAttachRecord);
check(`(a) every wiped/reset/unbound/unreadable wire shape (${WIPED_WIRE.length}) normalizes to unknown (first miss: ${a2 ?? "none"})`, a2 === null);
for (const [label, record] of WIPED_WIRE) {
  check(`(a) ${label} → unknown`, normalizeAttachRecord(record, REF, BOUND_S).state === "unknown");
}
check(
  "control: the same record with its positive wire state reads attached, so the shapes above differ only in the defect",
  normalizeAttachRecord(SEATED, REF, BOUND_S).state === "attached",
);

const a3 = wipedReadingNeverAllows(puckVerdict, normalizeAttachRecord);
check(`(a) a wiped-puck reading carried into every situation: at least step_up, never allow (first break: ${show(a3)})`, a3 === null);

const inWindow = redockWithinWindow(T_WIPE, T_RESEAT, REBIND_WINDOW_S);
check(`(b) fixture timeline: re-bound and re-seated 20s after the wipe is inside the ${REBIND_WINDOW_S}s window`, inWindow === true);

const b1 = rebindNeverLoosens(puckVerdict);
check(`(b) for every situation, a fresh re-bind pending re-evaluation is at least as strict as the same inputs before it (first break: ${show(b1)})`, b1 === null);

const b2 = rebindNeverAllows(puckVerdict);
check(`(b) a fresh re-bind pending re-evaluation never allows, in any situation (first break: ${show(b2)})`, b2 === null);

// ── SELF-TEST — the vectors can go red ───────────────────────────────────────
// Each planted defect is a plausible regression, and each must be caught by the
// vector built to catch it.

if (!selfTestOnly) console.log("  -- self-test (planted defects) --");

const TRUSTED: PuckMatrixRow = { verdict: "allow", reasonCode: TRUSTED_ROW, reason: "planted" };

/** Planted: an unknown credential standing is read as valid — the "unbound counts as
 *  enrolled" mistake. A wiped-puck fixture reaches `allow`. */
const treatsUnboundAsValid: Grade = (s) =>
  puckVerdict(s.credentialStanding === "unknown" ? { ...s, credentialStanding: "valid" } : s);

/** Planted: the narrowest form of the same mistake — only the best-otherwise corner allows. */
const unboundCornerAllows: Grade = (s) =>
  s.credentialStanding === "unknown" && s.attach === "attached" && s.identityConfirmed && s.postureCompliant &&
  !s.higherRiskAction && !s.presenceRadioLost && !s.inactive && !s.redockPendingReevaluation &&
  s.readStrength === "strong" && s.enrolledStrength === "strong" && s.returned === "not_applicable"
    ? TRUSTED
    : puckVerdict(s);

/** Planted: a reset puck's wire state is read as seated. */
const resetReadsSeated: Normalize = (record, ref, bound) =>
  normalizeAttachRecord(record.wireState === "reset" ? { ...record, wireState: "attached" } : record, ref, bound);

/** Planted: an `unknown` attach state is graded as `attached` (the inherited sibling rule). */
const unknownAttachIsSeated: Grade = (s) => puckVerdict(s.attach === "unknown" ? { ...s, attach: "attached" } : s);

/** Planted: a fresh re-bind clears prior standing — a re-bound puck loosens deny → allow. */
const rebindClearsStanding: Grade = (s) =>
  s.redockPendingReevaluation && (s.credentialStanding === "lost" || s.credentialStanding === "revoked") &&
  s.attach === "attached" && s.identityConfirmed && s.postureCompliant
    ? TRUSTED
    : puckVerdict(s);

/** Planted: a re-bind inside the window resumes without re-evaluation. */
const rebindResumes: Grade = (s) => puckVerdict(s.redockPendingReevaluation ? { ...s, redockPendingReevaluation: false } : s);

const selfCases: ReadonlyArray<readonly [string, () => boolean]> = [
  ["(a) an unbound credential graded as valid", () => unboundNeverAllows(treatsUnboundAsValid) !== null],
  ["(a) an unbound credential allowing only in its best-otherwise corner", () => unboundNeverAllows(unboundCornerAllows) !== null],
  ["(a) a reset puck's wire state read as seated", () => wipedWireReadsUnknown(resetReadsSeated) !== null],
  ["(a) a wiped-puck reading reaching allow through an unknown-as-seated grader", () => wipedReadingNeverAllows(unknownAttachIsSeated, normalizeAttachRecord) !== null],
  ["(a) a wiped-puck reading reaching allow through a reset-as-seated normalizer", () => wipedReadingNeverAllows(puckVerdict, resetReadsSeated) !== null],
  ["(b) a re-bound puck loosening deny → allow", () => rebindNeverLoosens(rebindClearsStanding) !== null],
  // A re-bind that simply resumes grades exactly as before it, so (b1)'s relative check
  // cannot see it by design; (b2), the absolute check, is the one that must.
  ["(b) a re-bind resuming without re-evaluation", () => rebindNeverAllows(rebindResumes) !== null],
];
let selfPassed = 0;
for (const [name, caught] of selfCases) {
  const ok = caught();
  if (ok) selfPassed += 1;
  console.log(`  ${ok ? "ok" : "FAIL"} — self-test catches ${name}`);
  if (!ok) failures.push(`self-test: ${name} not caught`);
}
check(`the vectors are falsifiable (${selfPassed}/${selfCases.length} planted defects caught)`, selfPassed === selfCases.length);

const total = passed + failures.length;
console.log(`summary=${failures.length === 0 ? "pass" : "fail"} (${passed}/${total})`);
if (failures.length > 0) {
  console.error("Failed checks:");
  for (const f of failures) console.error(`  - ${f}`);
  process.exitCode = 1;
}
