/**
 * The parallel-collapse judge for `throughput-bench.ts`, kept free of timing so
 * it can be proved against fixtures on every run. Two rules live here: the
 * #2485 pooled rule (`judgePairs`, reported) and the starved-pair rule
 * (`judgeRun`, the gate since 2026-11-22).
 *
 * WHY PAIRS (BUILD_BACKLOG, "Decision-throughput saturation gate fails about
 * one in five hosted macOS slice-4 jobs", 2026-11-21). The gate used to compare
 * ONE parallel window with ONE single-core window measured before it. On the
 * hosted Intel macOS runners the ten decoded failures had saturated p99 of
 * 41–140 ms and max stalls of 137–543 ms, against p99 near 4 ms and max under
 * 20 ms on the 4-vCPU Linux runners, which scaled 1.91–2.60x in every one of
 * 14 runs. Those numbers fit a VM starved for part of one window; they do not
 * prove it, and nothing in this module can.
 *
 * The schedule is now S0 P1 S1 P2 S2 … Pk Sk: every parallel window is
 * bracketed by single-core windows taken on either side of it. Pair i judges
 * P_i against the HIGHER of its two brackets, so a slow single-core window can
 * never make a parallel window look better than it is.
 *
 * SUPERSEDED AS THE GATE ON 2026-11-22 by the starved-pair rule further down (`judgeRun`). `judgePairs` and its
 * fixtures stay: they are the parent gate's rule, still run as a self-test and printed on every run as "what the
 * #2485 rule would have said", so the two can be compared on real hosts. The paragraphs below describe it as it was.
 *
 * THE POOLED-THROUGHPUT CONTRACT. The gate FAILS when the pooled ratio
 * — Σ parallel / Σ bracket, over all pairs — is ≤ 1: the parallel windows taken
 * together did not beat one core measured on either side of them. It is a
 * contract on aggregate throughput over the run, and that is ALL it is.
 *
 * What it does NOT establish: why a single pair collapsed. A run in which some
 * pairs collapse and the pooled ratio still passes is reported as MIXED
 * WINDOWS, by name, with its numbers, and with its cause left undetermined.
 * This module sees only rates, and outside load on the host, intermittent
 * in-code serialisation, a periodic allocation or GC burst, or a lock taken in
 * one window only can all produce the same rates. The recorded fixtures below
 * include both kinds (`host-stall` and `intermittent-lock`), with the same
 * expected verdict, for exactly that reason. Contention present in every
 * window drags every pair down and fails the contract; contention present in
 * only part of the run is, by this contract, outvoted. That is a stated limit
 * of the contract, not a claim about the cause.
 *
 * Why pooled and not "fail only when every pair collapses": workers serialised
 * on one barging mutex sit at ≈1.0x, right on the old threshold, so per-pair
 * noise lets one pair "gain" by a few percent (measured: 0.87x / 1.04x /
 * 0.91x). An every-pair rule passed that run; the pooled rule fails it
 * (0.94x). The old single-window rule passed it too. The comparison is still
 * "parallel must beat one core" (≤ fails), against the HIGHER of two
 * single-core measurements instead of one.
 */

export interface PairJudgement {
  /** 1-based pair index. */
  pair: number;
  singleBefore: number;
  singleAfter: number;
  /** max(singleBefore, singleAfter): the single-core rate this pair is judged against. */
  reference: number;
  parallel: number;
  /** parallel / reference. */
  ratio: number;
  collapsed: boolean;
}

export interface CollapseVerdict {
  pairs: PairJudgement[];
  collapsedPairs: number;
  /** Σ parallel / Σ reference over every pair. */
  pooledRatio: number;
  /** pooledRatio ≤ 1: the parallel windows together did not beat one core. The gate fails. */
  fail: boolean;
  /** The run passes the pooled contract but at least one pair collapsed: reported as MIXED WINDOWS, cause undetermined. */
  mixed: boolean;
  /** What the pre-2026-11-21 rule (P1 against S0 alone) would have said. */
  firstPairOnlyRuleFails: boolean;
}

/**
 * `singles` holds k+1 single-core rates (S0..Sk), `parallels` k aggregate rates
 * (P1..Pk). Fail-closed on malformed input: a missing, non-finite or negative
 * rate is a broken measurement, and a broken measurement must not pass.
 */
export function judgePairs(singles: readonly number[], parallels: readonly number[]): CollapseVerdict {
  if (parallels.length < 1) throw new Error("judgePairs: at least one parallel window is required");
  if (singles.length !== parallels.length + 1) {
    throw new Error(`judgePairs: ${parallels.length} parallel windows need ${parallels.length + 1} bracketing single-core windows, got ${singles.length}`);
  }
  for (const r of [...singles, ...parallels]) {
    if (!Number.isFinite(r) || r < 0) throw new Error(`judgePairs: rate ${r} is not a finite non-negative number`);
  }
  const pairs = parallels.map((parallel, i): PairJudgement => {
    const singleBefore = singles[i];
    const singleAfter = singles[i + 1];
    const reference = Math.max(singleBefore, singleAfter);
    return {
      pair: i + 1,
      singleBefore,
      singleAfter,
      reference,
      parallel,
      ratio: reference > 0 ? parallel / reference : 0,
      // Same comparison as the old gate (`aggregate <= single`), per pair.
      collapsed: parallel <= reference,
    };
  });
  const collapsedPairs = pairs.filter((p) => p.collapsed).length;
  const sumParallel = pairs.reduce((a, p) => a + p.parallel, 0);
  const sumReference = pairs.reduce((a, p) => a + p.reference, 0);
  const pooledRatio = sumReference > 0 ? sumParallel / sumReference : 0;
  const fail = sumParallel <= sumReference;
  return {
    pairs,
    collapsedPairs,
    pooledRatio,
    fail,
    mixed: !fail && collapsedPairs > 0,
    firstPairOnlyRuleFails: parallels[0] <= singles[0],
  };
}

interface PooledFixture {
  name: string;
  singles: number[];
  parallels: number[];
  expectFail: boolean;
  expectMixed: boolean;
  expectFirstPairOnlyRuleFails: boolean;
}

/**
 * Fixtures the judge must classify correctly before any measurement is
 * trusted. The "recorded" fixtures are rates printed by this bench in the
 * cloud-lane container on 2026-11-21 (4 cores, --seconds=2; the barging-mutex
 * run predates moving the single-core windows into a worker, so its S rates
 * were taken on the main thread); the rest are constructed edges.
 */
export const POOLED_FIXTURES: readonly PooledFixture[] = [
  {
    name: "recorded: workers serialised on one fair ticket lock (--inject=lock) — contention drags every pair",
    singles: [1404, 1620, 1143, 1765],
    parallels: [1017, 954, 947],
    expectFail: true,
    expectMixed: false,
    expectFirstPairOnlyRuleFails: true,
  },
  {
    name: "recorded: workers serialised on a barging mutex (≈1.0x) — one pair 'gains' by noise, pooled still fails",
    singles: [1205, 1390, 1073, 1474],
    parallels: [1208, 1440, 1342],
    expectFail: true,
    expectMixed: false,
    expectFirstPairOnlyRuleFails: false,
  },
  {
    name: "recorded: 16 CPU-hog threads over P1's window only (--inject=host-stall:1) — mixed, cause not determined",
    singles: [1717, 1322, 1262, 1231],
    parallels: [947, 4633, 5366],
    expectFail: false,
    expectMixed: true,
    expectFirstPairOnlyRuleFails: true,
  },
  {
    name: "recorded: one shared lock in P2's window only (--inject=intermittent-lock:2) — in-code cause, SAME mixed verdict as host-stall",
    singles: [1752, 1949, 2011, 1933],
    parallels: [5946, 1239, 6341],
    expectFail: false,
    expectMixed: true,
    expectFirstPairOnlyRuleFails: false,
  },
  {
    name: "edge: parallel EQUAL to its bracket is collapse (≤, as the old gate)",
    singles: [1000, 1000, 1000],
    parallels: [1000, 1000],
    expectFail: true,
    expectMixed: false,
    expectFirstPairOnlyRuleFails: true,
  },
  {
    name: "edge: a stalled single-core window cannot rescue a collapsed pair (judged against the higher bracket)",
    singles: [1500, 300, 1500, 1500],
    parallels: [1400, 1400, 1400],
    expectFail: true,
    expectMixed: false,
    expectFirstPairOnlyRuleFails: true,
  },
  {
    name: "edge: every pair gains",
    singles: [1500, 1480, 1510, 1490],
    parallels: [2900, 3000, 2950],
    expectFail: false,
    expectMixed: false,
    expectFirstPairOnlyRuleFails: false,
  },
];

/*
 * ───────────────────────── THE STARVED-PAIR RULE (2026-11-22) ─────────────────────────
 *
 * What the pooled rule above could not do. PR #2516's slice-4 job 137084524010 (run 44982070185) failed it at 1.00x
 * pooled. Its BENCH-RECORD shows every parallel window stalled 51.2–66.9% (ops slower than 10x the single-core p50,
 * p99 ≈ 65 ms against a p50 of 0.71 ms), and S1 stalled 31.9%. The same head's next run passed. Pooling cannot help
 * when every window in the run is starved: there is no clean window left to outvote the starved ones. And pooling
 * did the opposite of what is wanted on a CLEAN collapse: `--inject=intermittent-lock:2` (one shared lock in P2 only,
 * stalled 2.9%, 0.67x) passed at 2.41x pooled.
 *
 * The rule. Each pair attempt is three windows (the S before, the P, the S after), each with the share of its time
 * lost to stalls. An attempt is STARVED when any of its three windows lost more than `STARVED_STALL_PCT` of its time;
 * otherwise it is CLEAN. Then:
 *
 *   • A clean attempt is a measurement and is judged as it stands: P ≤ max(S before, S after) is a collapse, and ONE
 *     clean collapse fails the run. No outvoting — contention that a clean window shows is not excused by another
 *     window gaining.
 *   • A starved attempt is NOT a measurement of the code. It is never judged as a pass and never as a collapse; its
 *     slot is re-measured (`P S`, bracketed by the last single-core window and a fresh one), up to
 *     `MAX_REMEASURES` extra attempts per run, shared across slots.
 *   • A slot still starved when the budget runs out fails the run as HOST-STARVED (inconclusive), labelled as such.
 *     A run never passes on a window that shows more than STARVED_STALL_PCT stall time. That is what "starved"
 *     means here, and all it means: a host that slows EVERY op evenly (none past 10x the single-core p50) reads
 *     0% stalled, and if it deflates both single-core brackets of a pair, a real collapse can read as a gain. The
 *     #2485 rule had the same blind spot; the difference is that the stall share now decides whether a window is
 *     judged, so an undercounted stall weakens the gate instead of only the report.
 *   • Every slot clean and none collapsed: the run passes (the pooled ratio over the clean attempts is then > 1 by
 *     construction, and is still checked).
 *
 * What the rule guarantees, and what it does not. Contention present in a window either leaves the window clean —
 * and then that window's collapse fails the run outright (`--inject=lock`: stalled 0.9–9.0%, 0.62–0.71x) — or makes
 * it look starved, in which case the slot is re-measured. Contention that RECURS on re-measure then either collapses
 * clean or exhausts the budget starved: FAIL either way. Recurrence is not guaranteed: a transient in-code cause can
 * vanish on re-measure, and the run can then pass (the "#2516 record then clean re-measures" fixture is exactly that
 * parent-FAIL/new-PASS shape). The only path to PASS is a clean attempt in every slot, each beating
 * the higher of its two single-core brackets. A starved bracket does not hide a collapse beside it: stall time can
 * only LOWER a window's rate, so a clean parallel window at or below a CLEAN bracket is a proven collapse whatever
 * the other bracket shows, and is judged at once instead of re-measured (`attemptProvesCollapse`; found by the
 * fail-closed review of PR #2521, where a clean 1000/s P against a clean 1600/s bracket was thrown away because the
 * other bracket read 40% stalled, and a non-recurring lock then passed on re-measure). The stated limit: an in-code
 * cause that shows ONLY in a window that also looks starved — the parallel window itself, or both brackets — and is
 * gone when that slot is re-measured, passes; so does the even-slowdown case above. This is a bounded measured
 * contract, not set-wise non-regression against the #2485 rule: some runs that rule failed (a starved first attempt,
 * then clean re-measures) now pass, and some it passed (a clean intermittent collapse) now fail.
 * A run of 11 or more workers on a fair global lock waits more than 10x per op, reads starved in every attempt, and
 * fails as host-starved rather than collapse: still a FAIL, with the cause stated as undetermined.
 */

/**
 * A window that lost more than this share of its wall time to stalls (ops slower than 10x the single-core p50) is
 * starved. Where the number came from (`--seconds=2`, 4 cores): the cloud-lane container on 2026-11-22 recorded every
 * clean window at 0–4.0% across five plain runs, and the lock windows of three `--inject=lock` and five
 * `--inject=intermittent-lock` runs at 0.9–9.0% (so a serialised window reads CLEAN and its collapse is judged;
 * one that read starved would be re-measured, recur, and fail anyway); hosted macOS slice 4 recorded its clean
 * single-core windows at 0–3.8% in job 137084524010; the starved windows of that job sat at 31.9% (S1) and 51.2–66.9%
 * (P1–P3), and `--inject=host-stall:1` put P1 at 84.2%. 20% is five times the highest clean window, twice the highest lock window, and
 * below the lowest starved one.
 */
export const STARVED_STALL_PCT = 20;

/**
 * Extra pair attempts per run, shared across slots: one per default pair. Each costs two windows (P, S), so at
 * `--seconds=2` the worst case adds 3 × 2 × 2 s = 12 s to the 7 × 2 s schedule.
 */
export const MAX_REMEASURES = 3;

export interface WindowMeasure {
  /** Decisions per second (aggregate for a parallel window). */
  rate: number;
  /** Share of the window's wall time lost to stalls, in percent. */
  stalledPct: number;
}

export interface PairAttempt {
  /** 1-based pair slot this attempt measures. */
  slot: number;
  before: WindowMeasure;
  parallel: WindowMeasure;
  after: WindowMeasure;
}

function checkWindow(w: WindowMeasure, what: string): void {
  if (!Number.isFinite(w.rate) || w.rate < 0) throw new Error(`${what}: rate ${w.rate} is not a finite non-negative number`);
  // An unreadable stall figure is an unreadable measurement: refused, never read as clean.
  if (!Number.isFinite(w.stalledPct) || w.stalledPct < 0 || w.stalledPct > 100) {
    throw new Error(`${what}: stalled share ${w.stalledPct} is not a percentage`);
  }
}

/** True when one window lost more than STARVED_STALL_PCT of its time (the bench uses it to refresh a starved bracket). */
export function windowStarved(w: WindowMeasure): boolean {
  return w.stalledPct > STARVED_STALL_PCT;
}

/** True when any of the attempt's three windows lost more than STARVED_STALL_PCT of its time. */
export function attemptStarved(a: PairAttempt): boolean {
  return [a.before, a.parallel, a.after].some((w) => w.stalledPct > STARVED_STALL_PCT);
}

/**
 * True when a starved attempt still proves a collapse: its parallel window is clean and at or below a CLEAN bracket.
 * Stall time only lowers a window's rate, so the starved bracket could only have raised the reference further.
 */
export function attemptProvesCollapse(a: PairAttempt): boolean {
  if (a.parallel.stalledPct > STARVED_STALL_PCT) return false;
  return [a.before, a.after].some((b) => b.stalledPct <= STARVED_STALL_PCT && a.parallel.rate <= b.rate);
}

/** True when the attempt is judged rather than re-measured: clean, or starved but already a proven collapse. */
export function attemptDecided(a: PairAttempt): boolean {
  return !attemptStarved(a) || attemptProvesCollapse(a);
}

/** Slots whose latest attempt is undecided (starved, no proven collapse), ascending: what the bench re-measures next. */
export function slotsToRemeasure(attempts: readonly PairAttempt[]): number[] {
  const latest = new Map<number, PairAttempt>();
  for (const a of attempts) latest.set(a.slot, a);
  return [...latest.values()].filter((a) => !attemptDecided(a)).map((a) => a.slot).sort((x, y) => x - y);
}

export interface RunVerdict {
  /** The clean attempt judged for each slot that has one, in slot order. */
  judged: PairJudgement[];
  /** Slots with no clean attempt: never measured, only starved. */
  starvedSlots: number[];
  /** Attempts beyond the first per slot. */
  remeasured: number;
  collapsedPairs: number;
  /** Σ parallel / Σ reference over the judged (clean) attempts; 0 when none. */
  pooledRatio: number;
  fail: boolean;
  /** "collapse": a clean pair did not beat one core. "host-starved": no collapse seen, but some slot never measured clean. */
  reason: "pass" | "collapse" | "host-starved";
  /** The #2485 pooled rule on each slot's FIRST attempt, stall ignored: what the parent gate would have said. */
  parentRuleFails: boolean;
  /** The pre-2026-11-21 rule (P1 against S0 alone, first attempt). */
  firstPairOnlyRuleFails: boolean;
}

/**
 * Judge a run of `slotCount` pair slots from its attempts in measurement order. Fail-closed on malformed input: a
 * slot with no attempt, an attempt after a clean one (that would be re-rolling a measurement), more re-measures than
 * the budget, or an unreadable rate or stall share is refused, not judged.
 */
export function judgeRun(attempts: readonly PairAttempt[], slotCount: number): RunVerdict {
  if (!Number.isInteger(slotCount) || slotCount < 1) throw new Error(`judgeRun: slotCount ${slotCount} must be a positive integer`);
  const bySlot = new Map<number, PairAttempt[]>();
  for (const a of attempts) {
    if (!Number.isInteger(a.slot) || a.slot < 1 || a.slot > slotCount) throw new Error(`judgeRun: slot ${a.slot} is outside 1..${slotCount}`);
    checkWindow(a.before, `slot ${a.slot} single-core before`);
    checkWindow(a.parallel, `slot ${a.slot} parallel`);
    checkWindow(a.after, `slot ${a.slot} single-core after`);
    const list = bySlot.get(a.slot) ?? [];
    if (list.length > 0 && attemptDecided(list[list.length - 1])) {
      throw new Error(`judgeRun: slot ${a.slot} was re-measured after a decided attempt — a clean measurement or a proven collapse is judged, not re-rolled`);
    }
    list.push(a);
    bySlot.set(a.slot, list);
  }
  for (let slot = 1; slot <= slotCount; slot++) {
    if (!bySlot.has(slot)) throw new Error(`judgeRun: slot ${slot} has no attempt`);
  }
  const remeasured = attempts.length - slotCount;
  if (remeasured > MAX_REMEASURES) throw new Error(`judgeRun: ${remeasured} re-measures exceed the budget of ${MAX_REMEASURES}`);

  const judged: PairJudgement[] = [];
  const starvedSlots: number[] = [];
  for (let slot = 1; slot <= slotCount; slot++) {
    const clean = bySlot.get(slot)!.find(attemptDecided);
    if (!clean) {
      starvedSlots.push(slot);
      continue;
    }
    // A clean attempt is judged against both brackets; a proven collapse against its clean bracket(s) only.
    const brackets = attemptStarved(clean) ? [clean.before, clean.after].filter((b) => b.stalledPct <= STARVED_STALL_PCT) : [clean.before, clean.after];
    const reference = Math.max(...brackets.map((b) => b.rate));
    judged.push({
      pair: slot,
      singleBefore: clean.before.rate,
      singleAfter: clean.after.rate,
      reference,
      parallel: clean.parallel.rate,
      ratio: reference > 0 ? clean.parallel.rate / reference : 0,
      collapsed: clean.parallel.rate <= reference,
    });
  }
  const collapsedPairs = judged.filter((p) => p.collapsed).length;
  const sumParallel = judged.reduce((a, p) => a + p.parallel, 0);
  const sumReference = judged.reduce((a, p) => a + p.reference, 0);
  const pooledRatio = sumReference > 0 ? sumParallel / sumReference : 0;
  const reason: RunVerdict["reason"] =
    collapsedPairs > 0 || (judged.length > 0 && sumParallel <= sumReference) ? "collapse" : starvedSlots.length > 0 ? "host-starved" : "pass";

  const first = Array.from({ length: slotCount }, (_, i) => bySlot.get(i + 1)![0]);
  const parent = judgePairs([first[0].before.rate, ...first.map((a) => a.after.rate)], first.map((a) => a.parallel.rate));
  return {
    judged,
    starvedSlots,
    remeasured,
    collapsedPairs,
    pooledRatio,
    fail: reason !== "pass",
    reason,
    parentRuleFails: parent.fail,
    firstPairOnlyRuleFails: parent.firstPairOnlyRuleFails,
  };
}

/** Build the main schedule's attempts (S0 P1 S1 … Pk Sk) from per-window rates and stall shares. */
export function scheduleAttempts(singles: readonly WindowMeasure[], parallels: readonly WindowMeasure[]): PairAttempt[] {
  if (singles.length !== parallels.length + 1) throw new Error(`scheduleAttempts: ${parallels.length} parallel windows need ${parallels.length + 1} single-core windows`);
  return parallels.map((parallel, i) => ({ slot: i + 1, before: singles[i], parallel, after: singles[i + 1] }));
}

/** One pair attempt as indices into the schedule's single-core and parallel windows, in measurement order. */
export interface AttemptIndex {
  slot: number;
  before: number;
  parallel: number;
  after: number;
}

/**
 * What `runSchedule` needs from a bench: how to measure a window, and how to read one as a `WindowMeasure`. The
 * reading may depend on `calibrate` (the bench fixes its stall threshold from the main schedule's single-core
 * windows), so no window is read before `calibrate` has run.
 */
export interface ScheduleIO<S, P> {
  pairCount: number;
  /** False at one worker: there is no parallelism to collapse, so nothing is re-measured. */
  remeasure: boolean;
  /** Measure one single-core window. `mainSlot` is the slot whose `after` bracket this is in the main schedule (0 for S0), or null for a refresh or a re-measure's window. */
  single(mainSlot: number | null): Promise<S>;
  parallel(slot: number, firstAttempt: boolean): Promise<P>;
  calibrate(singles: readonly S[]): void;
  readSingle(s: S): WindowMeasure;
  readParallel(p: P): WindowMeasure;
  /**
   * Self-test control only: false skips the starved-bracket refresh, to show the fixture depends on it. The bench
   * never passes it.
   */
  refreshStarvedBracket?: boolean;
}

export interface ScheduleResult<S, P> {
  singles: S[];
  parallels: P[];
  attemptIdx: AttemptIndex[];
  /** Single-core windows measured only to replace a starved `before` bracket; never a pair attempt of their own. */
  bracketRefreshes: number;
  attempts: PairAttempt[];
}

/**
 * The bench's measurement schedule: S0 P1 S1 … Pk Sk, then up to MAX_REMEASURES re-measures of undecided slots, each
 * `P S` bracketed by the last single-core window and a fresh one. The production bench runs exactly this function;
 * the self-test drives it with scripted windows, so a change to the retry order or the refresh is caught here.
 */
export async function runSchedule<S, P>(io: ScheduleIO<S, P>): Promise<ScheduleResult<S, P>> {
  const singles: S[] = [];
  const parallels: P[] = [];
  const attemptIdx: AttemptIndex[] = [];
  let bracketRefreshes = 0;
  const attempts = (): PairAttempt[] =>
    attemptIdx.map((a) => ({
      slot: a.slot,
      before: io.readSingle(singles[a.before]),
      parallel: io.readParallel(parallels[a.parallel]),
      after: io.readSingle(singles[a.after]),
    }));
  singles.push(await io.single(0));
  for (let slot = 1; slot <= io.pairCount; slot++) {
    parallels.push(await io.parallel(slot, true));
    singles.push(await io.single(slot));
    attemptIdx.push({ slot, before: singles.length - 2, parallel: parallels.length - 1, after: singles.length - 1 });
  }
  io.calibrate(singles);
  for (let n = 0; io.remeasure && n < MAX_REMEASURES; n++) {
    const todo = slotsToRemeasure(attempts());
    if (todo.length === 0) break;
    // A re-measure's `before` bracket is the last single-core window. If that window is itself starved, the attempt
    // could never be decided and would spend a retry for nothing (review finding 4 on #2521; Codex P2 on #2524).
    // Refresh it first with one fresh single-core window. The refresh is not a pair attempt, so it does not count
    // against MAX_REMEASURES; it is bounded at one per re-measure, and a refresh that is starved too is simply used
    // as is — the attempt then stays starved and the run still fails as host-starved, never passes.
    if (io.refreshStarvedBracket !== false && windowStarved(io.readSingle(singles[singles.length - 1]))) {
      singles.push(await io.single(null));
      bracketRefreshes++;
    }
    const before = singles.length - 1;
    parallels.push(await io.parallel(todo[0], false));
    singles.push(await io.single(null));
    attemptIdx.push({ slot: todo[0], before, parallel: parallels.length - 1, after: singles.length - 1 });
  }
  return { singles, parallels, attemptIdx, bracketRefreshes, attempts: attempts() };
}

interface ScheduleFixture {
  name: string;
  slots: number;
  /** Single-core windows in the order the schedule asks for them. */
  singles: WindowMeasure[];
  /** Parallel windows in the order the schedule asks for them. */
  parallels: WindowMeasure[];
  refresh: boolean;
  expectReason: RunVerdict["reason"];
  expectRemeasured: number;
  expectRefreshes: number;
  /** The slot of every attempt, in measurement order: the retry order itself. */
  expectSlots: number[];
}

const CLEAN_S = { rate: 1600, stalledPct: 1 };
const CLEAN_P = { rate: 5200, stalledPct: 2 };
const STARVED = (rate: number) => ({ rate, stalledPct: 60 });

/**
 * Fixtures that drive `runSchedule` itself (review P2 on #2545: the RUN_FIXTURES above are completed attempt arrays,
 * so removing the refresh could not change their result). Each scripts the windows the schedule will be handed and
 * asserts the attempts it actually takes.
 */
export const SCHEDULE_FIXTURES: readonly ScheduleFixture[] = [
  {
    name: "schedule: every first parallel window starved and the final single-core window starved, later windows clean — the refresh replaces the starved bracket and all three slots decide within the three-retry budget",
    slots: 3,
    singles: [CLEAN_S, CLEAN_S, CLEAN_S, STARVED(500), CLEAN_S, CLEAN_S, CLEAN_S, CLEAN_S],
    parallels: [STARVED(1200), STARVED(1100), STARVED(1300), CLEAN_P, CLEAN_P, CLEAN_P],
    refresh: true,
    expectReason: "pass",
    expectRemeasured: 3,
    expectRefreshes: 1,
    expectSlots: [1, 2, 3, 1, 2, 3],
  },
  {
    name: "control: the same windows with the refresh removed — the first re-measure reuses the starved S3, slot 1 is re-measured twice, slot 3 is never reached and the run fails host-starved",
    slots: 3,
    singles: [CLEAN_S, CLEAN_S, CLEAN_S, STARVED(500), CLEAN_S, CLEAN_S, CLEAN_S],
    parallels: [STARVED(1200), STARVED(1100), STARVED(1300), CLEAN_P, CLEAN_P, CLEAN_P],
    refresh: false,
    expectReason: "host-starved",
    expectRemeasured: 3,
    expectRefreshes: 0,
    expectSlots: [1, 2, 3, 1, 1, 2],
  },
  {
    name: "continuous starvation: every window starved — one refresh per re-measure at most, the budget is spent, and the run fails host-starved, never passes",
    slots: 3,
    singles: Array.from({ length: 4 + 2 * MAX_REMEASURES }, () => STARVED(500)),
    parallels: Array.from({ length: 3 + MAX_REMEASURES }, () => STARVED(1200)),
    refresh: true,
    expectReason: "host-starved",
    expectRemeasured: 3,
    expectRefreshes: 3,
    expectSlots: [1, 2, 3, 1, 1, 1],
  },
  {
    name: "collapse: a clean P1 at or below its clean brackets — judged at once, never re-measured or refreshed",
    slots: 3,
    singles: [CLEAN_S, CLEAN_S, CLEAN_S, CLEAN_S],
    parallels: [{ rate: 1000, stalledPct: 1 }, CLEAN_P, CLEAN_P],
    refresh: true,
    expectReason: "collapse",
    expectRemeasured: 0,
    expectRefreshes: 0,
    expectSlots: [1, 2, 3],
  },
];

/** Drive `runSchedule` with each fixture's scripted windows. A fixture that asks for more windows than it scripts fails. */
export async function scheduleSelfTest(): Promise<string[]> {
  const failures: string[] = [];
  for (const f of SCHEDULE_FIXTURES) {
    let si = 0;
    let pi = 0;
    try {
      const r = await runSchedule<WindowMeasure, WindowMeasure>({
        pairCount: f.slots,
        remeasure: true,
        single: async () => {
          if (si >= f.singles.length) throw new Error(`asked for single-core window ${si}, only ${f.singles.length} scripted`);
          return f.singles[si++];
        },
        parallel: async () => {
          if (pi >= f.parallels.length) throw new Error(`asked for parallel window ${pi}, only ${f.parallels.length} scripted`);
          return f.parallels[pi++];
        },
        calibrate: () => {},
        readSingle: (s) => s,
        readParallel: (p) => p,
        refreshStarvedBracket: f.refresh,
      });
      const v = judgeRun(r.attempts, f.slots);
      const slots = r.attemptIdx.map((a) => a.slot);
      if (v.reason !== f.expectReason) failures.push(`${f.name}: reason=${v.reason}, expected ${f.expectReason}`);
      if (v.remeasured !== f.expectRemeasured) failures.push(`${f.name}: remeasured=${v.remeasured}, expected ${f.expectRemeasured}`);
      if (r.bracketRefreshes !== f.expectRefreshes) failures.push(`${f.name}: bracketRefreshes=${r.bracketRefreshes}, expected ${f.expectRefreshes}`);
      if (JSON.stringify(slots) !== JSON.stringify(f.expectSlots)) failures.push(`${f.name}: attempt slots ${JSON.stringify(slots)}, expected ${JSON.stringify(f.expectSlots)}`);
      if (si !== f.singles.length || pi !== f.parallels.length) failures.push(`${f.name}: used ${si}/${f.singles.length} single-core and ${pi}/${f.parallels.length} parallel windows`);
    } catch (error) {
      failures.push(`${f.name}: ${String(error)}`);
    }
  }
  return failures;
}

interface RunFixture {
  name: string;
  slots: number;
  attempts: PairAttempt[];
  /** Slots the bench must re-measure next, given these attempts. */
  expectRemeasure: number[];
  expectReason: RunVerdict["reason"];
  /** What the #2485 pooled rule said on the first attempts (the parent's verdict, for the record). */
  expectParentRuleFails: boolean;
}

const w = (rate: number, stalledPct: number): WindowMeasure => ({ rate, stalledPct });

/** PR #2516, job 137084524010, run 44982070185, 2026-11-22T04:04:45Z — the failure this rule exists for. */
const RECORD_2516 = scheduleAttempts(
  [w(1264, 3.8), w(495, 31.9), w(1298, 0), w(1267, 1.6)],
  [w(1299, 66.9), w(1123, 65.5), w(1429, 51.2)],
);

/**
 * Fixtures for the starved-pair rule. "recorded" rates and stall shares were printed by this bench (BENCH-RECORD);
 * the clean re-measures appended to RECORD_2516 are the cloud-lane container's plain run of 2026-11-22 (P 5157/5823/
 * 5513 at 3.2/2.1/2.5% stalled, S 1518/1509/1576), standing in for the hosted re-run that passed. The rest are
 * constructed edges.
 */
export const RUN_FIXTURES: readonly RunFixture[] = [
  {
    name: "recorded: PR #2516 slice 4 — every pair starved: re-measure all three, never a collapse verdict, and with no re-measure yet it cannot pass",
    slots: 3,
    attempts: RECORD_2516,
    expectRemeasure: [1, 2, 3],
    expectReason: "host-starved",
    expectParentRuleFails: true,
  },
  {
    name: "recorded: PR #2516 slice 4, then each slot re-measured clean and gaining — PASS on clean pairs only",
    slots: 3,
    attempts: [
      ...RECORD_2516,
      { slot: 1, before: w(1267, 1.6), parallel: w(5157, 3.2), after: w(1518, 0.6) },
      { slot: 2, before: w(1518, 0.6), parallel: w(5823, 2.1), after: w(1509, 0.8) },
      { slot: 3, before: w(1509, 0.8), parallel: w(5513, 2.5), after: w(1576, 0) },
    ],
    expectRemeasure: [],
    expectReason: "pass",
    expectParentRuleFails: true,
  },
  {
    name: "constructed: PR #2516 slice 4 with every re-measure starved too — FAIL as host-starved, not a pass",
    slots: 3,
    attempts: [
      ...RECORD_2516,
      { slot: 1, before: w(1267, 1.6), parallel: w(4000, 45), after: w(1300, 2) },
      { slot: 2, before: w(1300, 2), parallel: w(4100, 38), after: w(1310, 1) },
      { slot: 3, before: w(1310, 1), parallel: w(3900, 41), after: w(1290, 3) },
    ],
    expectRemeasure: [1, 2, 3],
    expectReason: "host-starved",
    expectParentRuleFails: true,
  },
  {
    name: "recorded: --inject=lock (fair ticket lock in every window, 2026-11-22) — lock windows read CLEAN, so every pair is a judged collapse",
    slots: 3,
    attempts: scheduleAttempts([w(1628, 0), w(1602, 0), w(1495, 1.1), w(1661, 0)], [w(1104, 2.4), w(1096, 3), w(1073, 0.9)]),
    expectRemeasure: [],
    expectReason: "collapse",
    expectParentRuleFails: true,
  },
  {
    name: "constructed: --inject=lock on a host where the lock wait reads as a stall — re-measured, the lock recurs, budget spent: still FAIL",
    slots: 3,
    attempts: [
      ...scheduleAttempts([w(1600, 0), w(1600, 0), w(1600, 0), w(1600, 0)], [w(1050, 90), w(1050, 90), w(1050, 90)]),
      { slot: 1, before: w(1600, 0), parallel: w(1050, 90), after: w(1600, 0) },
      { slot: 2, before: w(1600, 0), parallel: w(1050, 90), after: w(1600, 0) },
      { slot: 3, before: w(1600, 0), parallel: w(1050, 90), after: w(1600, 0) },
    ],
    expectRemeasure: [1, 2, 3],
    expectReason: "host-starved",
    expectParentRuleFails: true,
  },
  {
    name: "recorded: --inject=intermittent-lock:2 (2026-11-22) — P2 clean at 2.9% stalled and 0.67x: ONE clean collapse fails, no outvoting (the parent passed it at 2.41x pooled)",
    slots: 3,
    attempts: scheduleAttempts([w(1619, 0.4), w(1690, 0), w(1669, 0), w(1614, 0.6)], [w(5505, 2.4), w(1140, 2.9), w(5525, 1.5)]),
    expectRemeasure: [],
    expectReason: "collapse",
    expectParentRuleFails: false,
  },
  {
    name: "recorded: --inject=host-stall:1 (2026-11-22) — P1 starved at 84.2%: P1 is re-measured, not judged and not outvoted",
    slots: 3,
    attempts: scheduleAttempts([w(1505, 0), w(1531, 2.4), w(1486, 0), w(1511, 0.5)], [w(962, 84.2), w(5004, 3), w(5241, 1.5)]),
    expectRemeasure: [1],
    expectReason: "host-starved",
    expectParentRuleFails: false,
  },
  {
    name: "constructed: a clean collapse beside a starved slot fails as a COLLAPSE — evidence of contention is not held back for a re-measure (the parent passed it at 1.48x pooled)",
    slots: 3,
    attempts: scheduleAttempts([w(1600, 0), w(1600, 0), w(1600, 0), w(1600, 0)], [w(1200, 2), w(900, 70), w(5000, 2)]),
    expectRemeasure: [2],
    expectReason: "collapse",
    expectParentRuleFails: false,
  },
  {
    name: "edge: a starved single-core bracket starves the attempt — a low reference cannot make a parallel window pass",
    slots: 1,
    attempts: scheduleAttempts([w(300, 60), w(310, 55)], [w(1400, 2)]),
    expectRemeasure: [1],
    expectReason: "host-starved",
    expectParentRuleFails: false,
  },
  {
    name: "review #2521 case A: a clean P at or below a clean bracket is a collapse even when the other bracket is starved — judged, not re-measured",
    slots: 1,
    attempts: scheduleAttempts([w(1600, 2), w(1600, 40)], [w(1000, 2)]),
    expectRemeasure: [],
    expectReason: "collapse",
    expectParentRuleFails: true,
  },
  {
    name: "control for case A: a clean P ABOVE its clean bracket beside a starved bracket proves nothing — re-measured",
    slots: 1,
    attempts: scheduleAttempts([w(1600, 2), w(1600, 40)], [w(3000, 2)]),
    expectRemeasure: [1],
    expectReason: "host-starved",
    expectParentRuleFails: false,
  },
  {
    name: "control for case A: a STARVED P below a clean bracket proves nothing (stall lowers P) — re-measured",
    slots: 1,
    attempts: scheduleAttempts([w(1600, 2), w(1600, 2)], [w(1000, 50)]),
    expectRemeasure: [1],
    expectReason: "host-starved",
    expectParentRuleFails: true,
  },
  {
    name: "edge: stalled exactly at the threshold is clean (> starves), and P equal to its bracket is collapse (≤)",
    slots: 1,
    attempts: scheduleAttempts([w(1000, STARVED_STALL_PCT), w(1000, 0)], [w(1000, STARVED_STALL_PCT)]),
    expectRemeasure: [],
    expectReason: "collapse",
    expectParentRuleFails: true,
  },
];

function runSelfTest(): string[] {
  const failures: string[] = [];
  for (const f of RUN_FIXTURES) {
    let v: RunVerdict;
    try {
      v = judgeRun(f.attempts, f.slots);
    } catch (error) {
      failures.push(`${f.name}: refused — ${String(error)}`);
      continue;
    }
    const again = slotsToRemeasure(f.attempts);
    if (v.reason !== f.expectReason) failures.push(`${f.name}: reason=${v.reason}, expected ${f.expectReason}`);
    if (v.fail !== (f.expectReason !== "pass")) failures.push(`${f.name}: fail=${v.fail} disagrees with reason ${v.reason}`);
    if (JSON.stringify(again) !== JSON.stringify(f.expectRemeasure)) failures.push(`${f.name}: re-measure ${JSON.stringify(again)}, expected ${JSON.stringify(f.expectRemeasure)}`);
    if (v.parentRuleFails !== f.expectParentRuleFails) failures.push(`${f.name}: parentRuleFails=${v.parentRuleFails}, expected ${f.expectParentRuleFails}`);
  }
  const clean = w(1500, 0);
  const malformed: Array<[string, PairAttempt[], number]> = [
    ["a slot with no attempt", scheduleAttempts([clean, clean], [w(3000, 0)]), 2],
    ["an unreadable stall share", [{ slot: 1, before: clean, parallel: w(3000, Number.NaN), after: clean }], 1],
    ["a stall share above 100%", [{ slot: 1, before: clean, parallel: w(3000, 101), after: clean }], 1],
    ["a negative rate", [{ slot: 1, before: w(-1, 0), parallel: w(3000, 0), after: clean }], 1],
    ["a negative stall share", [{ slot: 1, before: clean, parallel: w(3000, -5), after: clean }], 1],
    ["an unreadable rate on a re-measure", [{ slot: 1, before: clean, parallel: w(3000, 90), after: clean }, { slot: 1, before: w(Number.NaN, 0), parallel: w(3000, 0), after: clean }], 1],
    ["a slot above the slot count", [{ slot: 1, before: clean, parallel: w(3000, 0), after: clean }, { slot: 2, before: clean, parallel: w(3000, 0), after: clean }], 1],
    ["a re-measure after a proven collapse (re-rolling)", [{ slot: 1, before: clean, parallel: w(1000, 0), after: w(1500, 60) }, { slot: 1, before: clean, parallel: w(3000, 0), after: clean }], 1],
    ["a re-measure after a clean attempt (re-rolling)", [{ slot: 1, before: clean, parallel: w(1000, 0), after: clean }, { slot: 1, before: clean, parallel: w(3000, 0), after: clean }], 1],
    [
      "more re-measures than the budget",
      Array.from({ length: MAX_REMEASURES + 2 }, () => ({ slot: 1, before: clean, parallel: w(3000, 90), after: clean })),
      1,
    ],
  ];
  for (const [what, attempts, slots] of malformed) {
    let threw = false;
    try {
      judgeRun(attempts, slots);
    } catch {
      threw = true;
    }
    if (!threw) failures.push(`starved-pair rule: ${what} was judged instead of refused`);
  }
  return failures;
}

/** Malformed inputs each judge must refuse (reported by the bench's self-test line). */
export const MALFORMED_INPUTS = 5 + 10;

/** Returns failure messages; empty means both judges classified every fixture correctly. */
export function judgeSelfTest(): string[] {
  const failures: string[] = [...runSelfTest()];
  for (const f of POOLED_FIXTURES) {
    const v = judgePairs(f.singles, f.parallels);
    if (v.fail !== f.expectFail) failures.push(`${f.name}: fail=${v.fail}, expected ${f.expectFail}`);
    if (v.mixed !== f.expectMixed) failures.push(`${f.name}: mixed=${v.mixed}, expected ${f.expectMixed}`);
    if (v.firstPairOnlyRuleFails !== f.expectFirstPairOnlyRuleFails) {
      failures.push(`${f.name}: firstPairOnlyRuleFails=${v.firstPairOnlyRuleFails}, expected ${f.expectFirstPairOnlyRuleFails}`);
    }
  }
  const malformed: Array<[number[], number[]]> = [
    [[1000], [2000]], // too few brackets
    [[1000, Number.NaN], [2000]],
    [[1000, 1000], [Number.POSITIVE_INFINITY]],
    [[1000, -1], [2000]],
    [[1000], []],
  ];
  for (const [s, p] of malformed) {
    let threw = false;
    try {
      judgePairs(s, p);
    } catch {
      threw = true;
    }
    if (!threw) failures.push(`malformed input singles=${JSON.stringify(s)} parallels=${JSON.stringify(p)} was judged instead of refused`);
  }
  return failures;
}
