// outcome-ledger.mjs — route a task to the local model only where the local model has PROVEN it succeeds.
//
// Owner, 2026-12-08: the brain should learn what can and cannot run on this hardware and hand harder work to
// sessions that do it faster. The routing table (docs/agent/task-routing.json) says which lanes exist; this
// says, from the brain's own history, which lane has earned which kind of work.
//
// Pure: no clock, no randomness, no I/O. Inputs are outcome rows { kind, provider, status }.
//   - A cell is (kind, provider). Successes are `completed`; failures are `failed`, `blocked` and
//     `interrupted`; `cancelled` and in-flight states are not outcomes and are ignored.
//   - A cell is trusted only when the Wilson lower bound of its success rate clears the bar (default 0.8 at
//     95%): a conservative estimate, so ten wins out of ten (lower bound ~0.72) is not yet enough.
//   - decideLane: local when the local provider's cell is trusted; otherwise cloud. An unknown or thin cell is
//     cloud (fail closed: the stronger lane takes what is unproven). A small, DETERMINISTIC exploration share
//     (a task-id hash, not a random draw) still goes local so its estimate keeps moving; exploration never
//     applies to a kind the caller marks as not locally runnable.
// Not wired into the brain here: scripts/brain-outcome-ledger.mjs reports it; the brain runtime decides
// when to consult it.

const SUCCESS = new Set(["completed"]);
const FAILURE = new Set(["failed", "blocked", "interrupted"]);

/** Wilson score interval lower bound (z = 1.96 by default). 0 for no trials. */
export function wilsonLower(successes, trials, z = 1.96) {
  if (!(trials > 0)) return 0;
  const p = successes / trials;
  const z2 = z * z;
  return (p + z2 / (2 * trials) - z * Math.sqrt((p * (1 - p) + z2 / (4 * trials)) / trials)) / (1 + z2 / trials);
}

/** rows -> Map("kind\tprovider" -> { kind, provider, successes, trials, lower }) */
export function ledger(rows) {
  const cells = new Map();
  for (const r of rows ?? []) {
    const outcome = SUCCESS.has(r?.status) ? 1 : FAILURE.has(r?.status) ? 0 : null;
    if (outcome === null || typeof r.kind !== "string" || !r.kind) continue;
    const provider = typeof r.provider === "string" && r.provider ? r.provider : "-";
    const key = `${r.kind}\t${provider}`;
    const cell = cells.get(key) ?? { kind: r.kind, provider, successes: 0, trials: 0 };
    cell.successes += outcome;
    cell.trials += 1;
    cells.set(key, cell);
  }
  for (const cell of cells.values()) cell.lower = wilsonLower(cell.successes, cell.trials);
  return cells;
}

// FNV-1a: a stable bucket for a task id, so exploration is reproducible.
function bucket(id) {
  let h = 0x811c9dc5;
  for (const ch of String(id)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h % 100;
}

/**
 * Which lane takes this task: "local" or "cloud", with the reason.
 * @param {Map} cells       ledger() output
 * @param {{kind: string, taskId: string, localProvider?: string, bar?: number, explorePercent?: number, localRunnable?: boolean}} q
 */
export function decideLane(cells, { kind, taskId, localProvider = "mlx", bar = 0.8, explorePercent = 10, localRunnable = true }) {
  if (!localRunnable) return { lane: "cloud", reason: `${kind} is not locally runnable` };
  const cell = cells.get(`${kind}\t${localProvider}`);
  if (cell && cell.lower >= bar) return { lane: "local", reason: `${kind} on ${localProvider}: ${cell.successes}/${cell.trials}, lower bound ${cell.lower.toFixed(2)} >= ${bar}` };
  if (bucket(taskId) < explorePercent) return { lane: "local", reason: `exploration (${explorePercent}% by task id) for ${kind}`, explore: true };
  const seen = cell ? `${cell.successes}/${cell.trials}, lower bound ${cell.lower.toFixed(2)}` : "no history";
  return { lane: "cloud", reason: `${kind} on ${localProvider} not proven (${seen} < ${bar})` };
}
