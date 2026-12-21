// Pins the behavior of `cn` (twMerge(clsx(inputs))) so that a clsx or
// tailwind-merge upgrade that changes how class values are joined, or how
// conflicting Tailwind classes are resolved, fails a test instead of silently
// changing styling across the UI. The signalgrid-app and signalgrid-desktop
// copies of this file are identical; change both together.
import { test } from "node:test"
import assert from "node:assert/strict"

import { cn } from "./utils.ts"

test("cn joins strings and drops false, undefined and null", () => {
  assert.equal(cn("a", false, undefined, null, "b"), "a b")
})

test("cn includes truthy object keys and flattens arrays", () => {
  assert.equal(cn("a", { b: true, c: false }, ["d"]), "a b d")
})

test("cn keeps only the later of two conflicting padding classes", () => {
  assert.equal(cn("p-2", "p-4"), "p-4")
})

test("cn replaces a conflicting text color but keeps the font size", () => {
  assert.equal(
    cn("text-sm text-red-500", "text-blue-500"),
    "text-sm text-blue-500",
  )
})

test("cn returns an empty string when there is nothing to join", () => {
  assert.equal(cn(), "")
  assert.equal(cn(false, undefined), "")
})
