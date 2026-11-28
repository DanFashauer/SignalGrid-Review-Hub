import assert from "node:assert/strict";
import test from "node:test";
import { statusHeadingsIn, auditRoleHeadings } from "../../../check-role-heading-status.mjs";

// Ignoring permitted Markdown indentation must fail both detection and counting.
for (const spaces of [0, 1, 2, 3]) {
  const heading = "### Tester (engaged)";
  const text = `Preamble\n\n${" ".repeat(spaces)}${heading}  \n`;

  test(`finds status with ${spaces} leading spaces and preserves finding details`, () => {
    assert.deepEqual(statusHeadingsIn(text), [
      { line: 3, heading, word: "engaged" },
    ]);
  });

  test(`counts a heading with ${spaces} leading spaces`, () => {
    assert.deepEqual(auditRoleHeadings({ "inline.md": text }), {
      fatal: [
        `inline.md:3 heading carries the status word "engaged" — status belongs in the entry's table, not the title: ${heading}`,
      ],
      headings: 1,
      docs: 1,
    });
  });
}

test("ignores code indentation, other heading levels, table rows and prose", () => {
  const text = [
    "    ### Tester (engaged)",
    "     ### Tester (engaged)",
    "## Tester (engaged)",
    "#### Tester (engaged)",
    "   #### Tester (engaged)",
    "###Tester (engaged)",
    "| Status | ACTIVE |",
    "- Currently covered by the founder",
    "The tester is engaged.",
  ].join("\n");

  assert.deepEqual(statusHeadingsIn(text), []);
  assert.deepEqual(auditRoleHeadings({ "inline.md": text }), {
    fatal: [],
    headings: 0,
    docs: 1,
  });
});

for (const spaces of [1, 2, 3]) {
  test(`counts a status-free heading with ${spaces} leading spaces`, () => {
    const text = `${" ".repeat(spaces)}### Tester (external)\n`;
    assert.deepEqual(statusHeadingsIn(text), []);
    assert.deepEqual(auditRoleHeadings({ "inline.md": text }), {
      fatal: [],
      headings: 1,
      docs: 1,
    });
  });
}

test("preserves tab whitespace after ### and the matched word's case", () => {
  const text = "###\tTester (ACTIVE)\n";
  assert.deepEqual(statusHeadingsIn(text), [
    { line: 1, heading: "###\tTester (ACTIVE)", word: "ACTIVE" },
  ]);
  assert.deepEqual(auditRoleHeadings({ "inline.md": text }), {
    fatal: [
      'inline.md:1 heading carries the status word "ACTIVE" — status belongs in the entry\'s table, not the title: ###\tTester (ACTIVE)',
    ],
    headings: 1,
    docs: 1,
  });
});
