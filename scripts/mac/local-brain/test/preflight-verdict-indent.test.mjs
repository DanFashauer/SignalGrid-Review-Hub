import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyStep } from "../../../lib/preflight-verdict.mjs";

const DIAG = "REPORTED — could not read the ledger";
const surface = /red streak/;
const run = (combined, over = {}) => classifyStep({ status: 0, combined, surface, ...over });

for (const [name, prefix] of [["spaces", "    "], ["tab", "\t"], ["mixed", " \t  \t"]]) {
  test(`indented (${name}) diagnostic stays unverified, trimmed`, () => {
    assert.deepEqual(run(`start\n${prefix}${DIAG}\nend`), { verdict: "unverified", line: DIAG });
  });
}

test("unindented diagnostic stays unverified", () => {
  assert.deepEqual(run(`${DIAG}\n`), { verdict: "unverified", line: DIAG });
});

test("CRLF indented diagnostic is trimmed", () => {
  assert.deepEqual(run(`a\r\n  ${DIAG}\r\nb\r\n`), { verdict: "unverified", line: DIAG });
});

test("unread outranks a surface hit", () => {
  assert.equal(run(`red streak 3\n\t${DIAG}`).verdict, "unverified");
});

test("nonzero status is failed", () => {
  assert.deepEqual(run(`  ${DIAG}`, { status: 1 }), { verdict: "failed" });
});

test("skipped-environment outcomes preserved", () => {
  assert.equal(run("SKIPPED", { selfSkipsWithout: "X", envSet: false }).verdict, "skipped-env");
  assert.equal(run("nothing", { selfSkipsWithout: "X", envSet: false }).verdict, "failed");
});

test("ordinary reported finding stays reported", () => {
  assert.deepEqual(run("x\n  red streak 2 \ny"), { verdict: "reported", line: "red streak 2" });
});

test("text mid-line is not a diagnostic", () => {
  assert.equal(run(`note: ${DIAG}`).verdict, "ok");
});

test("without surface, exit-zero stays ok even when quoting the diagnostic", () => {
  assert.deepEqual(run(`  ${DIAG}`, { surface: undefined }), { verdict: "ok" });
});
