import assert from "node:assert/strict"
import { mock, test } from "node:test"

import { reducer } from "./use-toast.ts"

// Pins the current behaviour of the four action types handled by `reducer`.

type State = Parameters<typeof reducer>[0]

test("ADD_TOAST puts the newest toast first and keeps only one (TOAST_LIMIT is 1)", () => {
  const empty: State = { toasts: [] }

  const afterFirst = reducer(empty, {
    type: "ADD_TOAST",
    toast: { id: "1", open: true },
  })
  assert.deepEqual(afterFirst.toasts.map((t) => t.id), ["1"])

  const afterSecond = reducer(afterFirst, {
    type: "ADD_TOAST",
    toast: { id: "2", open: true },
  })
  assert.deepEqual(afterSecond.toasts.map((t) => t.id), ["2"])

  // Earlier states are left as they were.
  assert.deepEqual(empty.toasts, [])
  assert.deepEqual(afterFirst.toasts.map((t) => t.id), ["1"])
})

test("UPDATE_TOAST merges fields into the toast with the same id only", () => {
  const state: State = { toasts: [{ id: "1", open: true, title: "a" }] }

  const merged = reducer(state, {
    type: "UPDATE_TOAST",
    toast: { id: "1", description: "b" },
  })
  assert.deepEqual(merged.toasts, [
    { id: "1", open: true, title: "a", description: "b" },
  ])

  const unmatched = reducer(state, {
    type: "UPDATE_TOAST",
    toast: { id: "9", title: "z" },
  })
  assert.deepEqual(unmatched.toasts.map((t) => t.id), ["1"])
  assert.deepEqual(unmatched.toasts.map((t) => t.title), ["a"])

  // The input toast is not mutated by the merge.
  assert.deepEqual(state.toasts, [{ id: "1", open: true, title: "a" }])
})

test("REMOVE_TOAST drops the matching id, ignores unknown ids, and clears all without an id", () => {
  const state: State = { toasts: [{ id: "1", open: true }] }

  const removed = reducer(state, { type: "REMOVE_TOAST", toastId: "1" })
  assert.deepEqual(removed.toasts, [])

  const ignored = reducer(state, { type: "REMOVE_TOAST", toastId: "9" })
  assert.deepEqual(ignored.toasts.map((t) => t.id), ["1"])

  const cleared = reducer(state, { type: "REMOVE_TOAST" })
  assert.deepEqual(cleared.toasts, [])
})

test("DISMISS_TOAST closes the matching toast, or every toast without an id", (ctx) => {
  // DISMISS_TOAST queues a 1000000 ms setTimeout per toast (addToRemoveQueue).
  // Mock setTimeout so no real timer keeps the test process alive. The clock
  // is never advanced, so the queued REMOVE_TOAST never runs here.
  mock.timers.enable({ apis: ["setTimeout"] })
  ctx.after(() => mock.timers.reset())

  const state: State = {
    toasts: [
      { id: "1", open: true },
      { id: "2", open: true },
    ],
  }

  const one = reducer(state, { type: "DISMISS_TOAST", toastId: "1" })
  assert.deepEqual(one.toasts.map((t) => t.open), [false, true])

  const all = reducer(state, { type: "DISMISS_TOAST" })
  assert.deepEqual(all.toasts.map((t) => t.open), [false, false])

  // DISMISS returns new toast objects; the input toasts stay open.
  assert.deepEqual(state.toasts.map((t) => t.open), [true, true])
})
