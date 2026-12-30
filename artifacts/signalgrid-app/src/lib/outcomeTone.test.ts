import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { outcomeTone } from "./outcomeTone.ts";

test("the four /v1 outcomes keep their own labels", () => {
  assert.equal(outcomeTone("allow").label, "ALLOW");
  assert.equal(outcomeTone("step_up").label, "STEP-UP");
  assert.equal(outcomeTone("restrict").label, "RESTRICT");
  assert.equal(outcomeTone("deny").label, "DENY");
});

test("an out-of-union outcome renders in the restrictive tone with its raw name", () => {
  const t = outcomeTone("step-up");
  assert.equal(t.text, outcomeTone("deny").text);
  assert.equal(t.label, "UNKNOWN: STEP-UP");
});

test("a missing, empty or prototype-key outcome is never undefined and never allow", () => {
  for (const v of [undefined, null, "", "  ", 7, "toString", "__proto__"]) {
    const t = outcomeTone(v);
    assert.ok(t, `tone for ${String(v)}`);
    assert.equal(t.text, "text-status-deny", `tone for ${String(v)}`);
    assert.match(t.label, /^UNKNOWN: /);
  }
});

test("a write to a returned tone never changes a later lookup of a known or unknown outcome", () => {
  const expected = {
    allow: { dot: "bg-[hsl(var(--decision-allow))]", text: "text-status-allow", ring: "border-[hsl(var(--decision-allow)/0.4)]", label: "ALLOW" },
    step_up: { dot: "bg-[hsl(var(--decision-review))]", text: "text-status-step-up", ring: "border-[hsl(var(--decision-review)/0.4)]", label: "STEP-UP" },
    restrict: { dot: "bg-[hsl(var(--decision-deny))]", text: "text-status-restrict", ring: "border-[hsl(var(--decision-deny)/0.4)]", label: "RESTRICT" },
    deny: { dot: "bg-[hsl(var(--decision-deny))]", text: "text-status-deny", ring: "border-[hsl(var(--decision-deny)/0.4)]", label: "DENY" },
  };
  const unknown = { ...expected.deny, label: "UNKNOWN: ESCALATE" };
  // Each field is written on its own. A write may throw (a frozen tone in strict mode)
  // or be ignored; neither may stop the next field from being tried.
  const attemptWrite = (target: Record<string, unknown>, values: Record<string, string>): void => {
    for (const [field, value] of Object.entries(values)) {
      try {
        target[field] = value;
      } catch {
        // A throwing write is accepted. Only the fresh lookups below are judged.
      }
    }
  };
  for (const outcome of ["deny", "allow", "step_up", "restrict"] as const) {
    attemptWrite(outcomeTone(outcome), outcome === "allow" ? expected.deny : expected.allow);
    assert.deepEqual(outcomeTone(outcome), expected[outcome], `${outcome} after a write to its returned tone`);
    assert.deepEqual(outcomeTone("escalate"), unknown, `unknown outcome after a write to ${outcome}`);
  }
  attemptWrite(outcomeTone("escalate"), expected.allow);
  assert.deepEqual(outcomeTone("escalate"), unknown, "unknown outcome after a write to its own returned tone");
  for (const outcome of ["allow", "step_up", "restrict", "deny"] as const) {
    assert.deepEqual(outcomeTone(outcome), expected[outcome], `${outcome} after every write`);
  }
});

test("the outcome badge draws an unrecognised verdict in the deny tone, never a neutral one", () => {
  const source = readFileSync(new URL("../components/StatusBadge.tsx", import.meta.url), "utf8");
  const badge = source.slice(source.indexOf("function OutcomeBadge"), source.indexOf("function SignalStatusBadge"));
  const fallback = badge.slice(badge.indexOf("default:"));
  assert.match(fallback, /^default:\s*return <Badge [^>]*className="bg-status-deny [^"]*">Unknown: \{outcome\}<\/Badge>;/);
});
