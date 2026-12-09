import assert from "node:assert/strict";
import { test } from "node:test";
import { decideLane, ledger, wilsonLower } from "./outcome-ledger.mjs";

const rows = (kind, provider, done, fail) => [
  ...Array.from({ length: done }, () => ({ kind, provider, status: "completed" })),
  ...Array.from({ length: fail }, () => ({ kind, provider, status: "failed" })),
];

test("Wilson lower bound is conservative and 0 with no trials", () => {
  assert.equal(wilsonLower(0, 0), 0);
  assert.ok(wilsonLower(10, 10) < 0.8, "ten of ten is not yet proof at the 0.8 bar");
  assert.ok(wilsonLower(91, 97) > 0.85);
  assert.ok(wilsonLower(5, 10) < 0.5);
});

test("only completed/failed/blocked/interrupted are outcomes", () => {
  const c = ledger([{ kind: "ingest", provider: "mlx", status: "cancelled" }, { kind: "ingest", provider: "mlx", status: "running" }, { kind: "ingest", provider: "mlx", status: "blocked" }]);
  assert.deepEqual([...c.values()].map((x) => [x.successes, x.trials]), [[0, 1]]);
});

test("a proven local kind goes local; an unproven one goes to the cloud", () => {
  const c = ledger([...rows("ingest", "mlx", 91, 6), ...rows("build", "ollama", 0, 5), ...rows("goal", "mlx", 76, 55)]);
  const cloudId = "task-cloud-0"; // pick an id outside the exploration bucket
  assert.equal(decideLane(c, { kind: "ingest", taskId: cloudId }).lane, "local");
  const goal = decideLane(c, { kind: "goal", taskId: "no-explore-id-1", explorePercent: 0 });
  assert.equal(goal.lane, "cloud");
  assert.match(goal.reason, /not proven/);
});

test("unknown kinds fail closed to the cloud, and a not-locally-runnable kind never explores", () => {
  const c = ledger([]);
  assert.equal(decideLane(c, { kind: "research", taskId: "x", explorePercent: 0 }).lane, "cloud");
  for (let i = 0; i < 50; i++) assert.equal(decideLane(c, { kind: "build", taskId: `t${i}`, localRunnable: false, explorePercent: 100 }).lane, "cloud");
});

test("exploration is deterministic by task id and roughly the asked share", () => {
  const c = ledger([]);
  const pick = (id) => decideLane(c, { kind: "research", taskId: id, explorePercent: 10 }).lane;
  assert.equal(pick("same-id"), pick("same-id"));
  let local = 0;
  for (let i = 0; i < 1000; i++) if (pick(`id-${i}`) === "local") local++;
  assert.ok(local > 50 && local < 150, `explored ${local}/1000`);
});
