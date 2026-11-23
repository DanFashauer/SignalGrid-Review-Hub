// The post-run re-measure of an INCONCLUSIVE preflight step.
//
// Why: the throughput bench takes its 3 re-measures back to back inside one ~30 s window, in the
// middle of a preflight that is itself loading the host. On the owner's Mac (evidence refresh
// 2026-11-23, 46 min) and on PR #2617's macOS CI aggregate, that single step was the only one not
// green — "host-starved: P1, P2, P3 never measured clean after 3 of 3 re-measures". The step's own
// comment says a rerun on a quieter host clears an inconclusive; the quietest moment a preflight
// run has is after its last step. So a step that returned its declared `inconclusiveExit` is run
// ONCE more, then, with the identical command.
//
// The owner's ruling on PR #2604 is unchanged by this:
//   - attempt 2 exit 0              → ok, and the line says it passed on the post-run re-measure;
//   - attempt 2 = inconclusiveExit  → still INCONCLUSIVE (preflight ends NOT PASSED, exit 3, never 0);
//   - attempt 2 any other exit      → FAILED (preflight exit 1);
//   - a clean failure on attempt 1 is never here (preflight stops on it), so it is never re-run.
// One re-run, never a loop; no timeout, threshold, re-measure count or bench flag changes.

import { classifyStep } from "./preflight-verdict.mjs";

/**
 * Re-measure every `inconclusive` row of `results` once, in place.
 * @param {object} o
 * @param {Array<{name:string,status:string,line?:string,exit?:number}>} o.results  preflight's result rows (mutated)
 * @param {Array<{name:string,cmd:string[],inconclusiveExit?:number}>} o.steps     the step list the rows came from
 * @param {(step) => Promise<{status:number|null, combined:string}>} o.run         runs ONE step's command, identically to the loop
 * @param {(line:string) => void} [o.log]                                          progress output
 * @param {(step, combined:string) => void} [o.echo]                               echo a run's BENCH-RECORD lines
 * @returns {Promise<{failed:string|null, failedExit:number|null, failedOutput:string|null, failedRemeasure:object|null}>}
 */
export async function remeasureInconclusive({ results, steps, run, log = (l) => console.log(l), echo = () => {} }) {
  const byName = new Map(steps.map((s) => [s.name, s]));
  const pending = results.filter((r) => r.status === "inconclusive");
  // Refuse before running anything: an inconclusive row from a step that never declared the code is a bug upstream.
  for (const row of pending) {
    const step = byName.get(row.name);
    if (!step || !Number.isInteger(step.inconclusiveExit)) throw new Error(`preflight re-measure: "${row.name}" is inconclusive but does not declare inconclusiveExit`);
  }
  for (const row of pending) {
    const step = byName.get(row.name);
    // The original inconclusive receipt, kept verbatim and never rewritten: the slice record carries it to the aggregate.
    const first = Object.freeze({ exit: row.exit, line: row.line });
    log(`▶ ${step.name} (post-run re-measure — attempt 2 of 2, after every other step; attempt 1: ${first.line})`);
    const r = await run(step);
    const second = Object.freeze({ exit: r.status ?? 1, line: lastMarker(r.combined) ?? (r.status === null ? "killed by a signal" : `exit ${r.status}`) });
    row.remeasure = Object.freeze({ attempts: Object.freeze([first, second]) });
    if (r.status === step.inconclusiveExit) {
      row.status = "inconclusive";
      row.exit = r.status;
      row.line = `attempt 1: ${first.line}; post-run re-measure: ${second.line.startsWith("INCONCLUSIVE") ? second.line : `INCONCLUSIVE — ${second.line}`}`;
      log(`  INCONCLUSIVE again — not passed: ${second.line}`);
      echo(step, r.combined);
      continue;
    }
    if (r.status === 0) {
      const c = classifyStep({ status: 0, combined: r.combined, selfSkipsWithout: step.selfSkipsWithout, envSet: Boolean(step.selfSkipsWithout && process.env[step.selfSkipsWithout]), surface: step.surface });
      if (c.verdict === "ok" || c.verdict === "reported" || c.verdict === "unverified") {
        row.status = c.verdict;
        row.exit = 0;
        row.line = `passed on the post-run re-measure (attempt 1: ${first.line})${c.verdict === "ok" ? "" : `; ${c.line}`}`;
        log(`  ok — passed on the post-run re-measure`);
        echo(step, r.combined);
        continue;
      }
    }
    // Any other exit (1 = a clean collapse/floor/determinism failure) is FAILED.
    log("  FAILED (post-run re-measure)");
    echo(step, r.combined);
    results.splice(results.indexOf(row), 1);
    return { failed: step.name, failedExit: r.status ?? 1, failedOutput: r.combined, failedRemeasure: row.remeasure };
  }
  return { failed: null, failedExit: null, failedOutput: null, failedRemeasure: null };
}

const lastMarker = (combined) => combined.split("\n").find((l) => /^(INCONCLUSIVE|FAILED) — /.test(l))?.trim() ?? null;

/** The slice record's `remeasured` receipts: one per step re-run after the run, attempt 1 verbatim. `indexOf` maps a
 *  step name to its plan index. `failedRemeasure` is the receipt of a re-measure that FAILED (its row left `results`). */
export function remeasureReceipts(results, indexOf, failed = null) {
  const out = results.filter((r) => r.remeasure).map((r) => ({ index: indexOf(r.name), attempts: r.remeasure.attempts.map((x) => ({ exit: x.exit, line: x.line })) }));
  if (failed?.name && failed.remeasure) out.push({ index: indexOf(failed.name), attempts: failed.remeasure.attempts.map((x) => ({ exit: x.exit, line: x.line })) });
  return out.sort((a, b) => a.index - b.index);
}
