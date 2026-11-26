#!/usr/bin/env node
// pnpm run brain:activation-check — read-only. See scripts/lib/brain-activation-check.mjs.
// Exit 0 pins current, 1 stale / not activated / switched off, 2 unknown.
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assess, render, EXIT } from "./lib/brain-activation-check.mjs";
import { isMainModule } from "./lib/is-main.mjs";

if (isMainModule(process.argv[1], import.meta.url)) {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  // The same default and the same override the tick reads.
  const stateDir = process.env.SIGNALGRID_BRAIN_PUBLICATION_STATE || join(homedir(), ".local/state/signalgrid/brain-publications");
  const result = assess({ stateDir, repoRoot, now: new Date().getTime() });
  process.stdout.write(render(result));
  process.exit(EXIT[result.verdict] ?? 2);
}
