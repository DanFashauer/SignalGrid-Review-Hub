// Coordinator watchdog CLI (owner-directed 2026-12-11, DR-071). Reads the brain-state heartbeats directory and
// says whether the coordinator ("Second") is alive, from its own SESSION heartbeat only. The zero-token status
// script (duty_watch.py) ticks every 15 minutes whether or not a session is alive, so its tick never counts.
//
//   node scripts/mac/local-brain/coordinator-watchdog.mjs --dir <heartbeats dir> [--coordinator second]
//        [--max-age-min 45] [--now-ms <epoch ms>]
//
// Prints the verdict as JSON. Exit 0 live, 4 coordinator_stale (the cloud lane may take over routing with the
// same task selector and route: routeIfCoordinatorDark in scripts/lib/brain-failover.mjs), 5 unknown (raise a
// hand: unknown is never live and never a takeover), 2 usage error.
// The clock is read here, at the edge, once; the verdict itself (coordinatorWatchdog) is pure.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { coordinatorWatchdog } from "../../lib/brain-failover.mjs";
import { isMainModule } from "../../lib/is-main.mjs";

/** One record per *.json heartbeat file; a file that cannot be read or parsed is { name, unreadable: true }. Null if the directory cannot be read. */
export function readHeartbeats(dir) {
  let names;
  try { names = readdirSync(dir).filter((n) => n.endsWith(".json")).sort(); } catch { return null; }
  return names.map((file) => {
    const name = file.slice(0, -5);
    try {
      const body = JSON.parse(readFileSync(join(dir, file), "utf8"));
      if (!body || typeof body !== "object" || Array.isArray(body)) return { name, unreadable: true };
      return { name, at: body.at, doing: body.doing, writer: body.writer };
    } catch { return { name, unreadable: true }; }
  });
}

export const EXIT = Object.freeze({ live: 0, coordinator_stale: 4, unknown: 5 });

if (isMainModule(process.argv[1], import.meta.url)) {
  const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
  const dir = arg("--dir");
  if (!dir || dir.startsWith("--")) { console.error("coordinator-watchdog: --dir <heartbeats dir> is required"); process.exit(2); }
  const rawNow = arg("--now-ms");
  if (rawNow !== undefined && !/^[0-9]{1,16}$/.test(rawNow)) { console.error("coordinator-watchdog: --now-ms must be epoch milliseconds"); process.exit(2); }
  const rawAge = arg("--max-age-min");
  if (rawAge !== undefined && !/^[1-9][0-9]{0,5}$/.test(rawAge)) { console.error("coordinator-watchdog: --max-age-min must be a positive whole number"); process.exit(2); }
  const verdict = coordinatorWatchdog({
    heartbeats: readHeartbeats(dir),
    nowMs: rawNow === undefined ? Date.now() : Number(rawNow),
    maxAgeMs: rawAge === undefined ? undefined : Number(rawAge) * 60_000,
    coordinator: arg("--coordinator") ?? "second",
  });
  console.log(JSON.stringify(verdict, null, 2));
  process.exit(verdict.live ? EXIT.live : EXIT[verdict.cause] ?? EXIT.unknown);
}
