// cd artifacts/signalgrid-app && node --test src/lib/pressed-state.test.ts
//
// A row of choice buttons that marks the selected one by colour alone never
// tells a screen-reader user which one is selected. This file fails when the
// app gains such a button.
//
// It reads only a plain `<button>` whose className is a template literal that
// compares with `===`, the form every one of these buttons has used. A style
// chosen another way (`cn(...)`, a boolean, a `Button`) still needs review, and
// so does whether the state attribute holds the right value.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

// Buttons that show their selection by colour only today, per file under src/.
// Every other file has none. When you fix one, lower its number; never raise one.
const COLOUR_ONLY: Record<string, number> = {
  "pages/integrations/IntegrationList.tsx": 1,
  "pages/policies/PolicyDetail.tsx": 1,
};

type Button = { line: number; colourOnly: boolean };

function buttons(text: string): Button[] {
  return [...text.matchAll(/<button\b/g)].map((match) => {
    // `=>` inside onClick contains a ">", so the tag ends at the first ">" outside
    // every brace. `names` keeps what is outside braces, where the attribute
    // names are; `value` collects what is inside the current pair.
    let depth = 0;
    let names = "";
    let value = "";
    let className = "";
    for (const char of text.slice(match.index)) {
      if (char === ">" && depth === 0) break;
      if (char === "}") depth -= 1;
      if (depth > 0) value += char;
      else names += char;
      if (char === "{") depth += 1;
      if (char === "}" && depth === 0) {
        if (/\sclassName=\{\}$/.test(names)) className = value;
        value = "";
      }
    }
    const choosesStyle = className.trimStart().startsWith("`") && className.includes("===");
    const statesIt = /\saria-(?:pressed|expanded|current|selected|checked)=/.test(names);
    return {
      line: text.slice(0, match.index).split("\n").length,
      colourOnly: choosesStyle && !statesIt,
    };
  });
}

test("a button that chooses its style with === needs a state attribute", () => {
  const colourOnly = (attributes: string) =>
    buttons(`<button onClick={() => pick(id)} ${attributes}>{label}</button>`).map((button) => button.colourOnly);
  const chosen = 'className={`rounded ${picked === id ? "border-primary" : "border-border"}`}';

  assert.deepEqual(colourOnly(chosen), [true]);
  for (const name of ["pressed", "expanded", "current", "selected", "checked"]) {
    assert.deepEqual(colourOnly(`aria-${name}={picked === id} ${chosen}`), [false], `before: aria-${name}`);
    assert.deepEqual(colourOnly(`${chosen} aria-${name}={picked === id}`), [false], `after: aria-${name}`);
  }
  assert.deepEqual(colourOnly('className="rounded border-border"'), [false]);
  assert.deepEqual(colourOnly("className={`rounded ${size}`}"), [false]);
  // Another attribute does not state the selection, and a comment is not an attribute.
  assert.deepEqual(colourOnly(`aria-label="Pick" ${chosen}`), [true]);
  assert.deepEqual(colourOnly(`{/* aria-pressed={true} */} ${chosen}`), [true]);
  // A comparison outside className chooses no style.
  assert.deepEqual(colourOnly('disabled={picked === id} className={`rounded ${size}`}'), [false]);
});

test("no .tsx file gains a button that shows its selection by colour only", () => {
  const src = new URL("../", import.meta.url);
  const files = readdirSync(src, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".tsx"));

  let found = 0;
  const over: string[] = [];
  for (const file of files) {
    const all = buttons(readFileSync(new URL(file, src), "utf8"));
    found += all.length;
    const lines = all.filter((button) => button.colourOnly).map((button) => button.line);
    const allowed = COLOUR_ONLY[file] ?? 0;
    if (lines.length > allowed) {
      over.push(`${lines.map((line) => `${file}:${line}`).join(", ")} (${lines.length} found, ${allowed} recorded)`);
    }
  }
  assert.notEqual(found, 0, "the scan found no buttons, so it checked nothing");
  assert.deepEqual(over, [], `say which one is selected, for example with aria-pressed:\n${over.join("\n")}`);
});
