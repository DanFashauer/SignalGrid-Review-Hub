// cd artifacts/signalgrid-app && node --test src/lib/overview-small-laptop.test.ts
//
// On a small laptop (1024 to 1279 pixels) half a page is too narrow for the lower
// cards of the Overview. This reads the classes of the drawn page; how wide the text
// really is, only a browser shows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderPage } from "./render-page.ts";

const SYSTEM = { id: "int-1", vendor: "Example Vendor", product: "Example Product", status: "connected", signalsIngested24h: 48210, latencyMs: 120 };
const draw = () =>
  renderPage("Dashboard.tsx", (client) => void client.setQueryData(["/api/integrations"], { integrations: [SYSTEM] }));

/** The classes that the pattern finds, or a clear failure when the element is missing. */
function classesOf(html: string, pattern: RegExp, what: string): string[] {
  const found = html.match(pattern);
  assert.ok(found, `${what} is not on the page`);
  return found[1].split(/\s+/);
}

test("the two lower columns stand side by side only from 1280 pixels up", async () => {
  const grid = classesOf(await draw(), /<div class="([^"]*\bgap-8)"><div[^>]*><div[^>]*><div[^>]*>Recent decisions/, "the grid of the lower cards");
  assert.ok(grid.includes("grid-cols-1"), "a narrow window does not get one column");
  assert.deepEqual(grid.filter((name) => /:grid-cols-/.test(name)), ["xl:grid-cols-2"]);
});

test("the numbers of a connected system go to the next line when there is no room", async () => {
  const row = classesOf(await draw(), /<div class="([^"]*)"><div[^>]*><div[^>]*><\/div><span[^>]*>Example Vendor</, "the row of the system");
  assert.ok(row.includes("flex-wrap"), "the numbers run out of the card");
  assert.ok(row.includes("gap-x-3"), "the numbers can touch the name");
});
