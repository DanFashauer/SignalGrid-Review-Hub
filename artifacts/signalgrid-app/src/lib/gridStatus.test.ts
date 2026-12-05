import test from "node:test";
import assert from "node:assert/strict";
import {
  allLoaded,
  anyLoaded,
  failedSurfaceNames,
  gridCaveats,
  gridFacts,
  gridHeadlineKind,
  pillarSummaries,
  type GridInput,
} from "./gridStatus.ts";

const observed: GridInput = {
  coverage: { basis: "observed", coveragePct: 100, handled: 10, total: 10 },
  sourcing: { unavailable: 0, wireable: 8, total: 8 },
  config: { valid: true, summary: { errors: 0, workflows: 4, signals: 12 } },
  fleet: { blocked: 0, workable: 5, total: 5 },
  plan: { steps: [1, 2, 3], matched: true },
};

test("gridFacts reads the projection flag and defaults missing summaries to zero and invalid", () => {
  assert.deepEqual(gridFacts({}), { covProjected: false, gaps: 0, blocked: 0, configOk: false });
  assert.equal(gridFacts({ coverage: { basis: "projected_from_sourcing", coveragePct: 50, handled: 1, total: 2 } }).covProjected, true);
  assert.deepEqual(gridFacts(observed), { covProjected: false, gaps: 0, blocked: 0, configOk: true });
});

test("a clean observed grid has no caveats", () => {
  assert.deepEqual(gridCaveats(observed), []);
});

test("caveats come in a fixed order: projection, gaps, blocked apps, config errors", () => {
  const all: GridInput = {
    coverage: { basis: "projected_from_sourcing", coveragePct: 90, handled: 9, total: 10 },
    sourcing: { unavailable: 2, wireable: 6, total: 8 },
    config: { valid: false, summary: { errors: 3, workflows: 1, signals: 1 } },
    fleet: { blocked: 4, workable: 1, total: 5 },
  };
  assert.deepEqual(gridCaveats(all), [
    "coverage is a ceiling, not a reading — no signal was observed",
    "2 signal gaps",
    "4 apps blocked",
    "3 config errors",
  ]);
});

test("caveats pluralise on one and zero", () => {
  assert.deepEqual(gridCaveats({ sourcing: { unavailable: 1, wireable: 1, total: 2 } }), ["1 signal gap"]);
  assert.deepEqual(gridCaveats({ fleet: { blocked: 1, workable: 0, total: 1 } }), ["1 app blocked"]);
  assert.deepEqual(gridCaveats({ config: { valid: false, summary: { errors: 1, workflows: 0, signals: 0 } } }), ["1 config error"]);
  assert.deepEqual(gridCaveats({ config: { valid: false, summary: { errors: 0, workflows: 0, signals: 0 } } }), ["0 config errors"]);
  assert.deepEqual(gridCaveats({ sourcing: { unavailable: 0, wireable: 1, total: 1 } }), []);
});

test("failedSurfaceNames lists the surfaces whose read errored, in order", () => {
  const ok = { isError: false };
  const bad = { isError: true };
  assert.deepEqual(failedSurfaceNames([[ok, "coverage"], [bad, "sourcing"], [ok, "config"], [bad, "provisioning"]]), ["sourcing", "provisioning"]);
  assert.deepEqual(failedSurfaceNames([[ok, "coverage"]]), []);
  assert.deepEqual(failedSurfaceNames([]), []);
});

test("the headline kind puts a failed surface before everything", () => {
  assert.equal(gridHeadlineKind({ failed: ["coverage", "config"], caveats: ["1 app blocked"], anyLoaded: true, allLoaded: false }), "failed");
  assert.equal(gridHeadlineKind({ failed: ["coverage"], caveats: [], anyLoaded: false, allLoaded: false }), "failed");
});

test("the headline kind falls through loading, caveats, partial and clear in that order", () => {
  assert.equal(gridHeadlineKind({ failed: [], caveats: [], anyLoaded: false, allLoaded: false }), "loading");
  assert.equal(gridHeadlineKind({ failed: [], caveats: ["a", "b"], anyLoaded: false, allLoaded: false }), "loading");
  assert.equal(gridHeadlineKind({ failed: [], caveats: ["a", "b"], anyLoaded: true, allLoaded: true }), "caveats");
  assert.equal(gridHeadlineKind({ failed: [], caveats: [], anyLoaded: true, allLoaded: false }), "partial");
  assert.equal(gridHeadlineKind({ failed: [], caveats: [], anyLoaded: true, allLoaded: true }), "clear");
});

test("pillar summaries show the fallback line and no tone until a surface has loaded", () => {
  const p = pillarSummaries({});
  assert.deepEqual(p.intelligence, { line: "flow health · recommendations" });
  assert.deepEqual(p.sourcing, { line: "how each signal reaches the grid", tone: undefined });
  assert.deepEqual(p.config, { line: "workflows as code", tone: undefined });
  assert.deepEqual(p.provisioning, { line: "zero-touch provisioning" });
  assert.deepEqual(p.resilience, { line: "work through cloud downtime", tone: undefined });
});

test("pillar summaries for a loaded, observed grid", () => {
  const p = pillarSummaries(observed);
  assert.equal(p.intelligence.line, "100% coverage · 10/10 handled");
  assert.deepEqual(p.sourcing, { line: "8/8 wireable · 0 gaps", tone: "ok" });
  assert.deepEqual(p.config, { line: "4 workflows · 12 signals · valid", tone: "ok" });
  assert.equal(p.provisioning.line, "3 steps · matched · simulated");
  assert.deepEqual(p.resilience, { line: "5/5 workable · 0 blocked", tone: "ok" });
});

test("pillar summaries for a projected, gappy, invalid grid use the cautious words and tones", () => {
  const p = pillarSummaries({
    coverage: { basis: "projected_from_sourcing", coveragePct: 80, handled: 8, total: 10 },
    sourcing: { unavailable: 1, wireable: 7, total: 8 },
    config: { valid: false, summary: { errors: 2, workflows: 1, signals: 2 } },
    fleet: { blocked: 2, workable: 3, total: 5 },
    plan: { steps: [], matched: false },
  });
  assert.equal(p.intelligence.line, "80% ceiling · 8/10 reachable");
  assert.deepEqual(p.sourcing, { line: "7/8 wireable · 1 gap", tone: "warn" });
  assert.deepEqual(p.config, { line: "1 workflows · 2 signals · invalid", tone: "bad" });
  assert.equal(p.provisioning.line, "0 steps · no match · simulated");
  assert.deepEqual(p.resilience, { line: "3/5 workable · 2 blocked", tone: "warn" });
});

test("anyLoaded and allLoaded gate on truthiness of the five surfaces", () => {
  assert.equal(anyLoaded([undefined, undefined]), false);
  assert.equal(anyLoaded([undefined, {}]), true);
  assert.equal(allLoaded([{}, {}, {}]), true);
  assert.equal(allLoaded([{}, undefined, {}]), false);
  assert.equal(allLoaded([]), true);
});
