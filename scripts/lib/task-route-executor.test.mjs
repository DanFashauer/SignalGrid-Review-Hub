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

const mcpCollector = "native/macos/signalgrid-mcp/src/signalgrid_mcp/tools/security.py";
const postureContract = "lib/integrations/src/integrations/macos-posture/contract/posture-report.contract.json";
for (const paths of [[mcpCollector, postureContract], [postureContract, mcpCollector]]) {
  test(`mixed MCP and posture changes retain the Mac constraint (${paths[0] === mcpCollector ? "collector" : "contract"} first)`, () => {
    const r = selectExecutor(t, { paths, bonsaiNeedsMac: false });
    assert.deepEqual([r.kind, r.tier, r.ownerGated], ["decision-core", "judgment", true]);
    assert.equal(r.needsMac, true);
    assert.equal(r.lane, "local-claude");
    const pending = selectExecutor(t, { paths, laneStatus: { "local-claude": { available: false }, "local-codex": { available: false } } });
    assert.equal(pending.pending, true);
    assert.equal(pending.needsMac, true);
    assert.equal(pending.lane, undefined);
  });
}

test("an explicit kind cannot turn a collector's hardware constraint into privacy-only work", () => {
  const r = selectExecutor(t, { kind: "web-ui", paths: [mcpCollector], bonsaiNeedsMac: "unknown", macReason: "privacy", small: true });
  assert.equal(r.needsMac, true);
  assert.equal(r.lane, "local-codex");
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

test("Bonsai's needs-the-Mac answer: true or unknown -> Mac lanes; only an explicit false allows the cloud", () => {
  const web = ["artifacts/signalgrid-app/src/lib/x.ts"];
  for (const answer of [true, "unknown"]) {
    const r = selectExecutor(t, { paths: web, bonsaiNeedsMac: answer });
    assert.ok(["local-codex", "local-claude"].includes(r.lane), `${answer}: ${r.lane}`);
    assert.equal(r.needsMac, true);
  }
  assert.equal(selectExecutor(t, { paths: web, bonsaiNeedsMac: false }).lane, "cloud-build");
  // an explicit false never overrides a kind that needs the Mac
  assert.equal(selectExecutor(t, { paths: ["native/ios/EnterpriseShell/Services/BackendService.swift"], bonsaiNeedsMac: false }).needsMac, true);
});

test("no fallback ever lands on mac-brain", () => {
  const lanes = ["cloud-build", "local-codex", "local-claude"];
  const statuses = [{}, ...lanes.map((l) => ({ [l]: { available: false } })), Object.fromEntries(lanes.map((l) => [l, { available: false }]))];
  for (const paths of [["native/ios/EnterpriseShell/Services/BackendService.swift"], ["scripts/x.mjs"], ["lib/integrations/src/x.ts"], ["artifacts/signalgrid-app/src/x.ts"], ["docs/a.md"]]) {
    for (const laneStatus of statuses) {
      for (const bonsaiNeedsMac of [undefined, true, "unknown", false]) {
        const r = selectExecutor(t, { paths, laneStatus, bonsaiNeedsMac });
        // the brain is a first choice for small work only, never a fallback
        if (r.lane === "mac-brain") assert.fail(`fell back to mac-brain: ${JSON.stringify({ paths, laneStatus, bonsaiNeedsMac })}`);
      }
    }
  }
  // and the brain is never chosen once anything ahead of it was skipped
  const r = selectExecutor(t, { paths: ["artifacts/signalgrid-app/src/x.ts"], small: true, laneStatus: { "mac-brain": { available: false } } });
  assert.equal(r.lane, "cloud-build");
});

test("privacy-only Mac work that is small and brain-publishable may go to mac-brain; hardware Mac work never does", () => {
  const web = ["artifacts/signalgrid-app/src/lib/x.ts"];
  assert.equal(selectExecutor(t, { paths: web, bonsaiNeedsMac: true, macReason: "privacy", small: true }).lane, "mac-brain");
  assert.equal(selectExecutor(t, { paths: web, bonsaiNeedsMac: "unknown", small: true }).lane, "mac-brain"); // unclear = treated as private
  assert.notEqual(selectExecutor(t, { paths: web, bonsaiNeedsMac: true, macReason: "privacy" }).lane, "mac-brain"); // not small
  assert.notEqual(selectExecutor(t, { paths: web, bonsaiNeedsMac: true, macReason: "hardware", small: true }).lane, "mac-brain");
  const ios = ["native/ios/EnterpriseShell/Services/BackendService.swift"];
  assert.notEqual(selectExecutor(t, { paths: ios, bonsaiNeedsMac: true, macReason: "privacy", small: true }).lane, "mac-brain"); // kind needs Xcode
  // private work never leaves the Mac, even with the brain out
  const r = selectExecutor(t, { paths: web, bonsaiNeedsMac: true, macReason: "privacy", small: true, laneStatus: { "mac-brain": { available: false } } });
  assert.ok(["local-codex", "local-claude"].includes(r.lane), r.lane);
});
