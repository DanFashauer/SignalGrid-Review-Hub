// #184 follow-up: selectExecutor picks the session lane that BUILDS a task, its model and its agents.
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadRoutingTable, selectExecutor } from "./task-route.mjs";

const t = loadRoutingTable();
const codexOut = { "local-codex": { available: false, until: "2026-12-10", reason: "usage limit" } };

test("Mac-only work stays on a local session; Codex first for build-tier coding, skipped while out", () => {
  const ios = ["native/ios/EnterpriseShell/Services/BackendService.swift"];
  assert.equal(selectExecutor(t, { paths: ios }).lane, "local-codex");
  const r = selectExecutor(t, { paths: ios, laneStatus: codexOut });
  assert.equal(r.lane, "local-claude");
  assert.equal(r.label, "hands");
  assert.ok(r.reasons.some((x) => /skip local-codex: unavailable until 2026-12-10/.test(x)));
});

test("non-Mac work goes to the cloud on the kind's tier model, with its agents and skills", () => {
  const core = selectExecutor(t, { paths: ["lib/integrations/src/x.ts"] });
  assert.deepEqual([core.lane, core.label, core.model, core.ownerGated], ["cloud-build", "brain:offload", "opus", true]);
  assert.ok(core.agents.includes("fail-closed-auditor"));
  const docs = selectExecutor(t, { paths: ["docs/a.md"] });
  assert.deepEqual([docs.lane, docs.model], ["cloud-build", "haiku"]);
  const gate = selectExecutor(t, { paths: ["scripts/check-x.mjs"] });
  assert.equal(gate.model, "sonnet");
  assert.ok(gate.skills.length > 0 && gate.agents.includes("gate-and-proof-engineer"));
});

test("small brain-publishable work goes to the brain first; judgment work never does", () => {
  assert.equal(selectExecutor(t, { paths: ["artifacts/signalgrid-app/src/lib/x.ts"], small: true }).label, "brain:next");
  assert.equal(selectExecutor(t, { paths: ["lib/integrations/src/x.ts"], small: true }).lane, "cloud-build");
  assert.equal(selectExecutor(t, { paths: ["artifacts/signalgrid-app/src/lib/x.ts"] }).lane, "cloud-build");
});

test("a lane the ledger proves bad is skipped; every lane out is pending, not degraded", () => {
  // the outcome-ledger cell shape (scripts/lib/outcome-ledger.mjs, !135): 0 successes in 6 outcomes
  const cells = new Map([["web-ui\tcloud-build", { kind: "web-ui", provider: "cloud-build", successes: 0, trials: 6 }]]);
  const r = selectExecutor(t, { paths: ["artifacts/signalgrid-app/src/x.ts"], cells });
  assert.equal(r.lane, "local-codex");
  assert.ok(r.reasons.some((x) => /skip cloud-build: proven bad at web-ui \(0\/6\)/.test(x)));
  const allOut = { "cloud-build": { available: false }, "local-codex": { available: false }, "local-claude": { available: false } };
  const p = selectExecutor(t, { paths: ["scripts/x.mjs"], laneStatus: allOut });
  assert.equal(p.pending, true);
  assert.equal(p.lane, undefined);
});

test("no declared paths -> needs-breakdown; an unmatched path -> hands with the capability gap", () => {
  assert.equal(selectExecutor(t, { paths: [] }).label, "needs-breakdown");
  const g = selectExecutor(t, { paths: ["native/android/x.kt"] });
  assert.deepEqual([g.gap, g.label], [true, "hands"]);
});

test("a lane whose `until` date has passed is available again; on or before it, still out", () => {
  const ios = ["native/ios/EnterpriseShell/Services/BackendService.swift"];
  assert.equal(selectExecutor(t, { paths: ios, laneStatus: codexOut, today: "2026-12-11" }).lane, "local-codex");
  assert.equal(selectExecutor(t, { paths: ios, laneStatus: codexOut, today: "2026-12-10" }).lane, "local-claude");
  assert.equal(selectExecutor(t, { paths: ios, laneStatus: codexOut }).lane, "local-claude"); // no date given: stays out
  assert.equal(selectExecutor(t, { paths: ios, laneStatus: { "local-codex": { available: false } }, today: "2027-01-01" }).lane, "local-claude"); // no until: stays out
});
