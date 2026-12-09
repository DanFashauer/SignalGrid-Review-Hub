#!/usr/bin/env node
// brain-outcome-ledger.mjs — what the brain's own history says each lane has earned (read-only).
//
//   node scripts/brain-outcome-ledger.mjs [--db <autonomy.sqlite3>] [--since YYYY-MM-DD] [--local mlx] [--bar 0.8]
//
// Reads the brain's job table (default ~/SignalGrid-Local-AI/brain-state/autonomy.sqlite3, opened read-only)
// and prints, per (kind, provider), successes / outcomes and the Wilson lower bound, then the lane
// scripts/lib/outcome-ledger.mjs would pick for each kind. It changes nothing: the brain runtime decides
// whether and when to consult it. Owner direction 2026-12-08 (learn what fits this hardware; hand harder
// work to faster sessions).
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { decideLane, ledger } from "./lib/outcome-ledger.mjs";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const dbPath = arg("--db", join(homedir(), "SignalGrid-Local-AI", "brain-state", "autonomy.sqlite3"));
const since = arg("--since", "2026-11-24");
const local = arg("--local", "mlx");
const bar = Number(arg("--bar", "0.8"));
if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || !(bar > 0 && bar < 1)) { console.error("usage: --since YYYY-MM-DD, --bar between 0 and 1"); process.exit(2); }
if (!existsSync(dbPath)) { console.error(`brain-outcome-ledger: no job database at ${dbPath}`); process.exit(1); }

const db = new DatabaseSync(dbPath, { readOnly: true });
const rows = db.prepare("SELECT kind, provider, status FROM autonomy_jobs WHERE created_at >= ?").all(since);
db.close();

const cells = ledger(rows);
console.log(`brain outcome ledger since ${since} (${rows.length} jobs; bar ${bar}, local provider ${local})`);
for (const c of [...cells.values()].sort((a, b) => a.kind.localeCompare(b.kind) || b.trials - a.trials)) {
  console.log(`  ${c.kind.padEnd(10)} ${c.provider.padEnd(10)} ${String(c.successes).padStart(4)}/${String(c.trials).padEnd(4)} lower ${c.lower.toFixed(2)}`);
}
console.log("\nlane per kind (no exploration shown):");
for (const kind of [...new Set([...cells.values()].map((c) => c.kind))].sort()) {
  const d = decideLane(cells, { kind, taskId: "report", localProvider: local, bar, explorePercent: 0 });
  console.log(`  ${kind.padEnd(10)} -> ${d.lane}: ${d.reason}`);
}
