// cd artifacts/signalgrid-review && node --test src/hooks/useWorkspaceState.test.ts
//
// A damaged browser store must not blank the dashboard: a saved value is kept only
// when it is a known one, and the rest comes from the defaults.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { useWorkspaceState, type OutreachBatchState, type WorkspaceState } from "./useWorkspaceState.ts";

const KEY = "signalgrid-workspace-v1";
const BATCH: OutreachBatchState = {
  sendDate: "TBD",
  responsesCounted: 0,
  qualifiedConversations: 0,
  status: "planned",
  notes: "default note",
};
const SAVED_BATCH: OutreachBatchState = {
  sendDate: "June 3",
  responsesCounted: 4,
  qualifiedConversations: 2,
  status: "sent",
  notes: "",
};
const VALID: WorkspaceState = {
  integrationStatuses: { a: "demo-ready", b: "in-progress" },
  integrationNotes: { a: "call back" },
  milestoneStatuses: { m1: "blocked", m2: "complete" },
  outreachBatches: { batch1: SAVED_BATCH, batch2: SAVED_BATCH },
  lastUpdated: "2026-01-02T03:04:05.000Z",
};

afterEach(() => void Reflect.deleteProperty(globalThis, "localStorage"));

/** The state the hook starts with when the browser store holds `stored`. */
function start(stored: unknown): WorkspaceState {
  const raw = typeof stored === "string" ? stored : JSON.stringify(stored);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (key: string) => (key === KEY ? raw : null), setItem() {} },
  });
  let state: WorkspaceState | undefined;
  function Probe() {
    ({ state } = useWorkspaceState(
      { a: "not-started", b: "not-started" },
      { m1: "in-progress", m2: "not-started" },
      { batch1: BATCH, batch2: BATCH },
    ));
    return null;
  }
  renderToString(createElement(Probe));
  assert.ok(state);
  return state;
}

test("a valid saved state is kept as it is", () => {
  assert.deepEqual(start(VALID), VALID);
});

test("an unknown status becomes the default, and its neighbours are kept", () => {
  const state = start({
    ...VALID,
    integrationStatuses: { a: "validated", b: "in-progress" },
    milestoneStatuses: { m1: "toString", m2: "complete" },
  });
  assert.deepEqual(state.integrationStatuses, { a: "not-started", b: "in-progress" });
  assert.deepEqual(state.milestoneStatuses, { m1: "in-progress", m2: "complete" });
});

test("a null batch entry becomes the default, and the other batch is kept", () => {
  const state = start({ ...VALID, outreachBatches: { batch1: null, batch2: SAVED_BATCH } });
  assert.deepEqual(state.outreachBatches, { batch1: BATCH, batch2: SAVED_BATCH });
});

test("only the wrong fields of a batch come from the default", () => {
  const damaged = { sendDate: 3, responsesCounted: "4", qualifiedConversations: null, status: "lost", notes: "kept" };
  const state = start({ ...VALID, outreachBatches: { batch1: damaged, batch2: SAVED_BATCH } });
  assert.deepEqual(state.outreachBatches.batch1, { ...BATCH, notes: "kept" });
});

test("a missing key is filled from the defaults", () => {
  const state = start({
    ...VALID,
    integrationStatuses: { b: "in-progress" },
    milestoneStatuses: { m2: "complete" },
    outreachBatches: { batch2: SAVED_BATCH },
  });
  assert.deepEqual(state.integrationStatuses, { a: "not-started", b: "in-progress" });
  assert.deepEqual(state.milestoneStatuses, { m1: "in-progress", m2: "complete" });
  assert.deepEqual(state.outreachBatches, { batch1: BATCH, batch2: SAVED_BATCH });
});

test("a missing or wrong section is replaced alone", () => {
  const { milestoneStatuses: _gone, ...rest } = VALID;
  const state = start({ ...rest, outreachBatches: [] });
  assert.deepEqual(state.milestoneStatuses, { m1: "in-progress", m2: "not-started" });
  assert.deepEqual(state.outreachBatches, { batch1: BATCH, batch2: BATCH });
  assert.deepEqual(state.integrationStatuses, VALID.integrationStatuses);
});

test("a note that is not text is dropped, and an unreadable date is replaced", () => {
  const state = start({ ...VALID, integrationNotes: { a: { x: 1 }, b: "kept" }, lastUpdated: "yesterday" });
  assert.deepEqual(state.integrationNotes, { b: "kept" });
  assert.ok(!Number.isNaN(Date.parse(state.lastUpdated)));
});

for (const stored of ["{", "null", "[]", '"text"', "7"]) {
  test(`a store that holds ${stored} gives the defaults`, () => {
    const state = start(stored);
    assert.deepEqual(state.integrationStatuses, { a: "not-started", b: "not-started" });
    assert.deepEqual(state.milestoneStatuses, { m1: "in-progress", m2: "not-started" });
    assert.deepEqual(state.outreachBatches, { batch1: BATCH, batch2: BATCH });
    assert.deepEqual(state.integrationNotes, {});
  });
}
