// cd artifacts/signalgrid-app && node --test src/lib/decision-context-width.test.ts
//
// The "Context" card of a decision's page is narrow, and a badge does not wrap by
// itself: the name of a workflow or of a route owner then runs out of the card. So the
// badges may wrap, and the card stands beside the others only from the lg width up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../pages/decisions/DecisionDetail.tsx", import.meta.url), "utf8");

// The classes of the last className before `text`.
function classesBefore(text: string): string[] {
  const at = page.indexOf(text);
  assert.notEqual(at, -1, `not found: ${text}`);
  return [...page.slice(0, at).matchAll(/className="([^"]*)"/g)].at(-1)?.[1]?.split(" ") ?? [];
}

test("the badges in the Context card wrap", () => {
  const workflow = classesBefore("{d.workflowId}</Badge>");
  assert.ok(workflow.includes("whitespace-normal"));
  assert.ok(workflow.includes("break-all"), "a workflow name has no space to wrap at");
  assert.ok(classesBefore("{o.label}").includes("whitespace-normal"));
  assert.ok(classesBefore("{c}: UNCLASSIFIED").includes("whitespace-normal"));
});

test("the cards stand side by side only from the lg width up", () => {
  const grid = classesBefore('<Card className="border-border md:col-span-1">');
  assert.ok(grid.includes("lg:grid-cols-3"));
  assert.ok(!grid.includes("md:grid-cols-3"));
});
