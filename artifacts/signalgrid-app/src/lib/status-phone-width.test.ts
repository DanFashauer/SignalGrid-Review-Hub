// cd artifacts/signalgrid-app && node --test src/lib/status-phone-width.test.ts
//
// On a phone the Assurance page must show the whole label that says the data is
// made up, and must not break its values in the middle of a word. This reads the
// classes of the drawn page; how wide the text really is, only a browser shows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderPage } from "./render-page.ts";

const CONTEXT = {
  assurance: {
    profile: "demo",
    tier: "assist",
    signalSource: "fixtures",
    verdictEffect: "advisory",
    stepUpAnswerable: true,
  },
};
const draw = () => renderPage("Status.tsx", (client) => void client.setQueryData(["v1-context"], CONTEXT));

/** The classes of the element that directly holds this text. */
function classesAround(html: string, text: string): string[] {
  const found = html.match(new RegExp(`class="([^"]*)"[^>]*>${text}`));
  assert.ok(found, `"${text}" is not on the page`);
  return found[1].split(/\s+/);
}

test("the label of the signal source wraps and keeps a gap to its name", async () => {
  const html = await draw();
  const label = classesAround(html, "fixtures — no live vendor call possible here");
  assert.ok(label.includes("whitespace-normal"), "the label may not wrap");
  assert.ok(!label.includes("whitespace-nowrap"), "the label is still held on one line");
  const row = html.match(/<div class="([^"]*)"><span[^>]*>SIGNAL SOURCE</);
  assert.ok(row, "the row of the signal source is not on the page");
  assert.ok(row[1].split(/\s+/).includes("gap-4"), "the label can touch its name");
});

test("a long value wraps between words, not inside one", async () => {
  const value = classesAround(await draw(), "advisory — the gate answers");
  assert.ok(!value.includes("break-all"), "the value breaks inside a word");
  assert.ok(value.includes("break-words"), "a word longer than the line would run out");
  assert.ok(value.includes("min-w-0"), "the value cannot get narrower than its longest word");
});
