#!/usr/bin/env node
// stage-receipts.mjs: record and read the proven steps of one workstream. See docs/agent/STAGE_RECEIPTS.md.
//   node scripts/stage-receipts.mjs open   --file F --workstream NAME --profile P --revision SHA
//   node scripts/stage-receipts.mjs record --file F --stage S --result pass|fail|unknown --source live|fixture|owner --id ID --by WHO [--terminal N --duplicates N]
//   node scripts/stage-receipts.mjs status --file F [--json]
// Exit: 0 every stage passed (status) or written (open, record); 3 pending; 1 failed, refused or unreadable; 64 usage.
import { appendFileSync, closeSync, existsSync, lstatSync, openSync, readFileSync, realpathSync, unlinkSync } from "node:fs";
import { basename, dirname, join, relative, resolve, isAbsolute, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { isMainModule } from "./lib/is-main.mjs";
import { evaluate } from "./lib/stage-receipts.mjs";

const REPO = realpathSync.native(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const USAGE = "usage: stage-receipts.mjs open|record|status --file <path outside this repository> (see docs/agent/STAGE_RECEIPTS.md)";

/** The log's real path, refused inside this repository or any other checkout: receipts are private. */
export function logPath(file, repo = REPO) {
  const asked = resolve(file);
  if (!existsSync(asked) && lstatSync(asked, { throwIfNoEntry: false })) throw new Error("the log is a link that leads nowhere");
  const real = existsSync(asked) ? realpathSync.native(asked) : join(realpathSync.native(dirname(asked)), basename(asked));
  const rel = relative(realpathSync.native(repo), real);
  const outside = rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
  if (!outside) throw new Error("the log must be outside this repository: receipts are private");
  for (let dir = dirname(real); ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) throw new Error(`the log must be outside every checkout, and ${dir} is one`);
    if (dir === dirname(dir)) return real;
  }
}

export function readLog(path) {
  if (!existsSync(path)) return [];
  const raw = readFileSync(path, "utf8");
  if (raw !== "" && !raw.endsWith("\n")) throw new Error("the last line is incomplete");
  return raw.split("\n").slice(0, -1).map((line, i) => {
    try { return JSON.parse(line); } catch { throw new Error(`line ${i + 1} is not JSON`); }
  });
}

/**
 * Runs one read, check and append with the log to itself, so a second session cannot write in between.
 * A lock left by a crash is refused by name, never taken over: whether its owner still runs is unknown.
 */
export function withLock(path, work, waitMs = 5000) {
  const lock = `${path}.lock`;
  let fd;
  for (let left = waitMs; fd === undefined; left -= 50) {
    try { fd = openSync(lock, "wx", 0o600); } catch (e) {
      if (e.code !== "EEXIST") throw e;
      if (left <= 0) throw new Error(`another session holds ${lock}; if none is running, remove that file`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try { return work(); } finally { closeSync(fd); unlinkSync(lock); }
}

const number = (v) => (v === undefined ? undefined : /^\d+$/.test(v) ? Number(v) : NaN);

export function main(argv, now = () => new Date().toISOString(), out = console.log, err = console.error, waitMs = 5000) {
  let o;
  try {
    const names = ["file", "workstream", "profile", "revision", "stage", "result", "source", "id", "by", "terminal", "duplicates"];
    o = parseArgs({ args: argv, allowPositionals: true, options: { json: { type: "boolean" }, ...Object.fromEntries(names.map((n) => [n, { type: "string" }])) } });
  } catch (e) { err(e.message); err(USAGE); return 64; }
  const { values: v, positionals: [cmd, ...rest] } = o;
  if (!["open", "record", "status"].includes(cmd) || rest.length || !v.file) { err(USAGE); return 64; }
  try {
    const path = logPath(v.file);
    if (cmd === "status") {
      const log = readLog(path);
      const s = evaluate(log);
      if (v.json) out(JSON.stringify(s));
      else if (!s.ok) out(`UNREADABLE: ${s.problems.join("; ")}`);
      else {
        out(`${s.workstream} at ${s.revision.slice(0, 12)}: ${s.state.toUpperCase()}${s.next ? `, next: ${s.next}` : ""}`);
        for (const t of s.stages) out(`  ${t.state.padEnd(7)} ${t.stage}: ${t.why}`);
      }
      return !s.ok || s.state === "failed" ? 1 : s.state === "passed" ? 0 : 3;
    }
    return withLock(path, () => {
      const log = readLog(path);
      const before = log.length ? evaluate(log) : null;
      if (before && !before.ok) throw new Error(before.problems.join("; "));
      let entry;
      if (cmd === "open") {
        if (before && before.revision === v.revision) throw new Error("this revision is already open");
        entry = { type: "open", at: now(), workstream: v.workstream, profile: v.profile, revision: v.revision };
      } else {
        if (!before) throw new Error("open the workstream first");
        if (v.revision !== undefined && v.revision !== before.revision) throw new Error("the open revision has moved: read the status again");
        const at = before.stages.findIndex((s) => s.stage === v.stage);
        const gap = before.stages.slice(0, Math.max(at, 0)).find((s) => s.state !== "passed");
        if (gap) throw new Error(`${v.stage} cannot be recorded: ${gap.stage} is ${gap.state}`);
        entry = { type: "receipt", at: now(), revision: before.revision, stage: v.stage, result: v.result, source: v.source, id: v.id, by: v.by, terminal: number(v.terminal), duplicates: number(v.duplicates) };
      }
      const after = evaluate([...log, entry]);
      if (!after.ok) throw new Error(after.problems.join("; "));
      appendFileSync(path, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
      const s = evaluate(readLog(path));
      if (!s.ok) throw new Error(`written, but the log no longer reads: ${s.problems.join("; ")}`);
      out(`written. ${s.workstream}: ${s.state}${s.next ? `, next: ${s.next}` : ""}`);
      return 0;
    }, waitMs);
  } catch (e) { err(`refused: ${e.message}`); return 1; }
}

if (isMainModule(process.argv[1], import.meta.url)) process.exitCode = main(process.argv.slice(2));
