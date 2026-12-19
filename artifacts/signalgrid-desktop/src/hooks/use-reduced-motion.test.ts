import { afterEach, test } from "node:test";
import assert from "node:assert/strict";

import { getSnapshot, subscribe } from "./use-reduced-motion.ts";

// Pins the hook's rule that an unknown preference counts as reduced motion.
// getSnapshot and subscribe run directly against a fake window, so nothing is
// rendered. Keep this file byte-identical in signalgrid-app, signalgrid-desktop
// and signalgrid-mobile-pwa, like the hook it tests.
const QUERY = "(prefers-reduced-motion: reduce)";

type ListenerCall = [string, unknown];

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

afterEach(() => {
  delete (globalThis as any).window;
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
});

// A fake window whose matchMedia records each query and returns a new media
// query list that records its own listener calls.
function installMediaWindow(matches: boolean) {
  const queries: string[] = [];
  const lists: Array<{ added: ListenerCall[]; removed: ListenerCall[] }> = [];
  (globalThis as any).window = {
    matchMedia(query: string) {
      queries.push(query);
      const list = { added: [] as ListenerCall[], removed: [] as ListenerCall[] };
      lists.push(list);
      return {
        matches,
        addEventListener(type: string, listener: unknown) {
          list.added.push([type, listener]);
        },
        removeEventListener(type: string, listener: unknown) {
          list.removed.push([type, listener]);
        },
      };
    },
  };
  return { queries, lists };
}

test("with no window, getSnapshot is true and subscribe returns a cleanup that does not throw", () => {
  delete (globalThis as any).window;
  assert.equal(getSnapshot(), true);
  const unsubscribe = subscribe(() => {});
  assert.equal(typeof unsubscribe, "function");
  assert.doesNotThrow(() => unsubscribe());
});

test("with a window that has no matchMedia, getSnapshot is true", () => {
  (globalThis as any).window = {};
  assert.equal(getSnapshot(), true);
  assert.doesNotThrow(() => subscribe(() => {})());
});

test("when the reduced-motion query does not match, getSnapshot is false", () => {
  const media = installMediaWindow(false);
  assert.equal(getSnapshot(), false);
  assert.deepEqual(media.queries, [QUERY]);
});

test("when the reduced-motion query matches, getSnapshot is true", () => {
  const media = installMediaWindow(true);
  assert.equal(getSnapshot(), true);
  assert.deepEqual(media.queries, [QUERY]);
});

test("subscribe adds the change listener, and its cleanup removes that listener from the same list", () => {
  const media = installMediaWindow(false);
  const onChange = () => {};
  const unsubscribe = subscribe(onChange);
  assert.deepEqual(media.queries, [QUERY]);
  assert.deepEqual(media.lists, [{ added: [["change", onChange]], removed: [] }]);
  unsubscribe();
  assert.deepEqual(media.queries, [QUERY]);
  assert.deepEqual(media.lists, [{ added: [["change", onChange]], removed: [["change", onChange]] }]);
});
