import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

// The suite runs on plain Node and cannot import a .tsx file, so this reads the
// panel's source. It checks which cases are offered, not the verdicts: those
// come from the server and must never be written into the screen.
const source = readFileSync(new URL("../components/LiveDecisionPanel.tsx", import.meta.url), "utf8");

function readPresets(text: string) {
  const block = text.match(/const PRESETS: Preset\[\] = \[\n([\s\S]*?)\n\];/)?.[1];
  assert.ok(block, "the PRESETS list was not found in LiveDecisionPanel.tsx");
  const lines = block.split("\n").filter((line) => !/^\s*(\/\/|$)/.test(line));
  return lines.map((line) => {
    const m = line.match(
      /^\s*\{ label: "([^"]+)", sub: "([^"]+)", req: \{ identityRef: "([^"]+)", deviceRef: "([^"]+)", workflowKey: "([^"]+)" \} \},$/,
    );
    assert.ok(m, `a preset could not be read: ${line.trim()}`);
    return { label: m[1], sub: m[2], identity: m[3], device: m[4], workflow: m[5] };
  });
}

const presets = readPresets(source);

test("the two out-of-date devices follow the compliant nurse, each with its own device", () => {
  assert.deepEqual(presets.slice(0, 3), [
    { label: "Compliant nurse", sub: "med-admin", identity: "nurse.compliant", device: "ipad-ward-01", workflow: "med-admin" },
    { label: "Compliant, out of date", sub: "med-admin", identity: "nurse.stale", device: "ipad-ward-03", workflow: "med-admin" },
    { label: "Compliant, never synced", sub: "med-admin", identity: "nurse.nosync", device: "ipad-ward-05", workflow: "med-admin" },
  ]);
});

test("the other cases are still offered", () => {
  assert.deepEqual(
    presets.slice(3).map((p) => `${p.identity} ${p.device} ${p.workflow}`),
    [
      "nurse.noncompliant ipad-ward-02 med-admin",
      "nurse.badge_removed ipad-badge-01 clinical-session",
      "nurse.tamper ipad-loan-02 med-admin",
      "nurse.disabled ipad-ward-04 med-admin",
    ],
  );
});

test("the panel says the verdict is live and the people and devices are synthetic", () => {
  const text = source.replace(/\s+/g, " ");
  assert.doesNotMatch(text, /not fixtures/i);
  assert.match(text, /verdict is computed live by the \/v1 core\. The people and devices are synthetic\./);
});

test("a click while an evaluation runs is ignored before the selection moves", () => {
  assert.match(source, /async function run\(idx: number\) \{\s*if \(loading\) return;\s*setActiveIdx\(idx\);/);
});
