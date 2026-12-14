#!/usr/bin/env node
// Runs every plain doc/figure gate that preflight runs, in the MR pipeline (2026-12-14: !246 and !248 each
// passed their MR pipeline, then turned mainline red on a doc gate the MR job never ran: proof-file count,
// then a moved preflight.mjs citation). The list is read from preflight.mjs itself, so it never drifts.
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const DOC = /doc|figure|citation|cited|claim|banner|link|orphan|census|readiness|stamp/;

export function docGates(src) {
  const seen = new Set(), out = [];
  const re = /cmd: \[("node", "scripts\/((?:check-[a-z-]+)|gen-claim-inventory-md)\.mjs"(?:, "--check")?)\]/g;
  for (let m; (m = re.exec(src)); ) {
    if (DOC.test(m[2]) && !seen.has(m[1])) { seen.add(m[1]); out.push(JSON.parse(`[${m[1]}]`)); }
  }
  return out;
}

const gates = docGates(readFileSync(new URL("./preflight.mjs", import.meta.url), "utf8"));

if (process.argv.includes("--self-test")) {
  const keys = gates.map((g) => g.join(" "));
  const must = ["node scripts/check-claim-inventory-anchors.mjs", "node scripts/check-doc-line-counts.mjs",
                "node scripts/gen-claim-inventory-md.mjs --check"];
  const missing = must.filter((k) => !keys.includes(k));
  const selfTests = keys.filter((k) => k.includes("--self-test"));
  const ok = missing.length === 0 && selfTests.length === 0 && gates.length >= 20;
  console.log(ok ? `run-doc-gates self-test: PASS (${gates.length} gates)` : `run-doc-gates self-test: FAIL missing=${missing} selfTests=${selfTests} n=${gates.length}`);
  process.exit(ok ? 0 : 1);
}

let failed = 0;
for (const cmd of gates) {
  const r = spawnSync(cmd[0], cmd.slice(1), { stdio: "inherit" });
  if (r.status !== 0) { failed++; console.error(`✗ ${cmd.join(" ")} (exit ${r.status ?? r.signal})`); }
}
console.log(`doc gates: ${gates.length - failed}/${gates.length} passed`);
process.exit(failed ? 1 : 0);
