// cd artifacts/signalgrid-app && node --test src/lib/truncate-usage.test.ts
//
// The class `truncate` cuts text off without a word. Hover text does not help: a
// phone has none. This file fails when a page gains such a cut. Let the text wrap
// instead (`break-words`, `break-all`), or raise the number here with a reason.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

// Cuts that exist today, per file under src. Every other file has none. A lower
// count passes, so a repair needs no change here; lower the number when you can.
const CUTS: Record<string, number> = {
  "pages/AppResilience.tsx": 1,
  "pages/Audit.tsx": 2,
  "pages/ConnectorSetup.tsx": 2,
  "pages/Dashboard.tsx": 3,
  "pages/Fleet.tsx": 3,
  "pages/GridConfig.tsx": 3,
  "pages/GridOverview.tsx": 1,
  "pages/Intelligence.tsx": 3,
  "pages/Provisioning.tsx": 3,
  "pages/decisions/DecisionDetail.tsx": 1,
  "pages/decisions/DecisionList.tsx": 3,
  "pages/policies/PolicyDetail.tsx": 4,
  "pages/signals/SignalList.tsx": 2,
};

// Only the class itself: `truncated` in a comment or a field name is another word.
function cuts(text: string): number {
  return [...text.matchAll(/(?<=["'`\s:])truncate(?=["'`\s])/g)].length;
}

test("the count finds the class and nothing else", () => {
  assert.equal(cuts('<span className="truncate">'), 1);
  assert.equal(cuts('<span className="text-xs sm:truncate max-w-[9px]">'), 1);
  assert.equal(cuts("const truncated = chain.truncated;"), 0);
});

test("no page or component gains text that is cut off", () => {
  const src = new URL("../", import.meta.url);
  const files = readdirSync(src, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".tsx") && !file.startsWith("components/ui/"));
  assert.ok(files.length > 20, `only ${files.length} files found`);
  const over = files
    .map((file) => ({ file, found: cuts(readFileSync(new URL(file, src), "utf8")), limit: CUTS[file] ?? 0 }))
    .filter(({ found, limit }) => found > limit)
    .map(({ file, found, limit }) => `${file}: ${found} cuts, ${limit} allowed`);
  assert.deepEqual(over, []);
});
