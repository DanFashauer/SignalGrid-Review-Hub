// cd artifacts/signalgrid-app && node --test src/lib/keyboard-access.test.ts
//
// A plain element with a click handler works with a mouse only: it cannot take
// keyboard focus (WCAG 2.1.1). This file fails when a page gains one.
//
// The page scan reads source text, so it sees only the elements listed below, and
// it takes an onKeyDown as enough. The TableRow cases run the real component with
// stand-in events; they do not start a browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { cn } from "./utils.ts";

// Mouse-only controls today, per file under src/pages. Every other file has
// none. When you fix one, lower its number; never raise one.
const MOUSE_ONLY: Record<string, number> = {
  "FacilityGraph.tsx": 1,
  "integrations/IntegrationList.tsx": 1,
};

const PLAIN = /<(?:div|span|li|tr|td|g|p|Card)(?=[\s/>])/g;

// The opening tag that starts at `from`. A `>` inside braces or quotes (the one
// in `=>`, for example) does not end it.
function openingTag(text: string, from: number): string {
  let depth = 0;
  let quote = "";
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0) return text.slice(from, i + 1);
  }
  return text.slice(from);
}

function mouseOnly(text: string): number[] {
  return [...text.matchAll(PLAIN)]
    .filter((match) => {
      const tag = openingTag(text, match.index);
      return /\sonClick\s*=/.test(tag) && !/\sonKeyDown\s*=/.test(tag);
    })
    .map((match) => text.slice(0, match.index).split("\n").length);
}

test("the scanner flags a clickable plain element and accepts a button or a keyed one", () => {
  assert.deepEqual(mouseOnly(`<div onClick={() => go(1)}>x</div>`), [1]);
  assert.deepEqual(mouseOnly(`<g\n  key={id}\n  onClick={() => pick(a > b ? a : b)}\n>`), [1]);
  assert.deepEqual(mouseOnly(`<Card className="a>b" onClick={open}>`), [1]);
  assert.deepEqual(mouseOnly(`<button onClick={() => go(1)}>x</button>`), []);
  assert.deepEqual(mouseOnly(`<div onClick={go} onKeyDown={key}>x</div>`), []);
  assert.deepEqual(mouseOnly(`<div className="p-2"><Button onClick={go} /></div>`), []);
});

test("no page gains a control that only a mouse can use", () => {
  const pages = new URL("../pages/", import.meta.url);
  const files = readdirSync(pages, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".tsx"));

  assert.notEqual(files.length, 0, "the scan found no pages, so it checked nothing");
  const over: string[] = [];
  for (const file of files) {
    const lines = mouseOnly(readFileSync(new URL(file, pages), "utf8"));
    const allowed = MOUSE_ONLY[file] ?? 0;
    if (lines.length > allowed) {
      over.push(`${lines.map((line) => `${file}:${line}`).join(", ")} (${lines.length} found, ${allowed} recorded)`);
    }
  }
  assert.deepEqual(over, [], `use a button or a link, or handle the keyboard:\n${over.join("\n")}`);
});

type Handler = ((event: unknown) => void) | undefined;
type RowProps = { className: string; tabIndex?: number; onClick: Handler; onKeyDown: Handler };

// The <tr> props the real TableRow renders. Node cannot import .tsx, so the file
// is compiled here first.
function rowProps(props: object): RowProps {
  const source = readFileSync(new URL("../components/ui/table.tsx", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  });
  const load = createRequire(import.meta.url);
  const exports: { TableRow?: { render(props: object, ref: null): { props: RowProps } } } = {};
  new Function("require", "exports", outputText)((id: string) => (id === "@/lib/utils" ? { cn } : load(id)), exports);
  assert.ok(exports.TableRow, "table.tsx no longer exports TableRow");
  return exports.TableRow.render(props, null).props;
}

type Attributes = Record<string, string>;
type Part = [tag: string, attributes?: Attributes];

// A stand-in element with the parts of the DOM that TableRow reads. `matches` knows
// tag, [attribute] and tag[attribute], and throws on any other selector.
function element(tag: string, attributes: Attributes, parent: object | null) {
  return {
    parentElement: parent,
    contentEditable: { "": "true", true: "true", "plaintext-only": "plaintext-only", false: "false" }[
      attributes.contenteditable?.toLowerCase()
    ] ?? "inherit",
    getAttribute: (name: string) => attributes[name] ?? null,
    matches: (selector: string) =>
      selector.split(",").some((part) => {
        const [, name, attribute] = part.trim().match(/^([a-z]*)(?:\[([a-z]+)\])?$/) ?? assert.fail(`selector: ${part}`);
        return (!name || name === tag) && (!attribute || attribute in attributes);
      }),
  };
}

// A clickable row holding `parts`, each inside the one before; `inner` is the last.
// `click` and `press` send what a browser sends: a click bubbles to the row, and
// Enter on a control clicks it.
function mount(parts: Part[], props: object = {}) {
  let opened = 0;
  const row = rowProps({ onClick: () => opened++, ...props });
  const tr = { ...element("tr", { tabindex: "0" }, null), click: () => click(tr) };
  const inner = parts.reduce<object>((parent, [tag, attributes = {}]) => element(tag, attributes, parent), tr);
  function click(on: object) {
    row.onClick?.({ target: on, currentTarget: tr });
  }
  function press(on: object, key: string) {
    const event = {
      key,
      target: on,
      currentTarget: tr,
      defaultPrevented: false,
      preventDefault() {
        event.defaultPrevented = true;
      },
    };
    row.onKeyDown?.(event);
    if (on !== tr && key === "Enter" && !event.defaultPrevented) click(on);
  }
  return { row, tr, inner, click, press, opened: () => opened };
}

test("a clickable TableRow is a Tab stop with a visible focus style, and a plain row is not", () => {
  const clickable = rowProps({ onClick: () => {} });
  assert.equal(clickable.tabIndex, 0);
  assert.match(clickable.className, /focus-visible:outline-ring/);
  assert.equal(rowProps({ onClick: () => {}, tabIndex: -1 }).tabIndex, -1);

  const plain = rowProps({});
  assert.equal(plain.tabIndex, undefined);
  assert.equal(plain.onClick, undefined);
  assert.equal(plain.onKeyDown, undefined);
  assert.doesNotMatch(plain.className, /focus-visible/);
});

test("Enter or a click on the row, or a click on its text, opens it once", () => {
  const byKey = mount([["td"]]);
  byKey.press(byKey.tr, "Enter");
  assert.equal(byKey.opened(), 1);
  byKey.press(byKey.tr, "a");
  assert.equal(byKey.opened(), 1, "only Enter opens a row");

  const byMouse = mount([["td"]]);
  byMouse.click(byMouse.tr);
  byMouse.click(byMouse.inner);
  assert.equal(byMouse.opened(), 2);
});

test("a caller that handles the key keeps the row closed", () => {
  const view = mount([["td"]], { onKeyDown: (event: { preventDefault(): void }) => event.preventDefault() });
  view.press(view.tr, "Enter");
  assert.equal(view.opened(), 0);
});

const role = (value: string): Part => ["div", { role: value }];
const name = ([tag, attributes = {}]: Part) =>
  `<${[tag, ...Object.entries(attributes).map(([key, value]) => `${key}="${value}"`)].join(" ")}>`;

// Native controls, then custom ones, then the ARIA widget roles that take a click.
// Written out here so that one dropped from table.tsx fails.
const CONTROLS: Part[] = [
  ["a", { href: "/x" }], ["area", { href: "/x" }], ["button"], ["input"], ["select"], ["textarea"], ["label"],
  ["a"], ["details"], ["summary"], ["img", { usemap: "#m" }], ["iframe"], ["embed"], ["object"], ["audio", { controls: "" }], ["video", { controls: "" }],
  ["div", { tabindex: "0" }], ["div", { tabindex: "-1" }], ["td", { role: "gridcell", tabindex: "0" }],
  ["div", { contenteditable: "" }], ["div", { contenteditable: "true" }], ["div", { contenteditable: "plaintext-only" }],
  ...[
    "button", "checkbox", "combobox", "grid", "link", "listbox", "menu", "menubar", "menuitem", "menuitemcheckbox",
    "menuitemradio", "option", "radio", "radiogroup", "scrollbar", "searchbox", "slider", "spinbutton", "switch",
    "tab", "tablist", "textbox", "tree", "treegrid", "treeitem",
    // role takes a list of fallbacks, in any case and spacing.
    "button link", "unknown button", " Button ", "button gridcell",
  ].map(role),
];
for (const control of CONTROLS) {
  test(`Enter or a click on ${name(control)} inside the row does not open the row`, () => {
    const view = mount([["td"], control]);
    view.press(view.inner, "Enter");
    assert.equal(view.opened(), 0, "Enter on the control also opened the row");
    view.click(view.inner);
    assert.equal(view.opened(), 0, "a click on the control also opened the row");

    const nested = mount([["td"], control, ["span"]]);
    nested.click(nested.inner);
    assert.equal(nested.opened(), 0, "a click on the control's content also opened the row");
  });
}

// Not controls. Of the ARIA widget roles, a cell is part of the row, and the other
// three do nothing when clicked, so a click there must still open the row.
const PARTS: Part[] = [
  ["span"], ["img"], ["audio"], ["video"],
  ["div", { contenteditable: "false" }], ["td", { role: "gridcell", contenteditable: "false" }],
  ...["gridcell", "progressbar", "separator", "tabpanel", "gridcell button", "status", "heading button",
    "none button", "doc-chapter button", "unknown"].map(role),
];
for (const part of PARTS) {
  test(`a click on ${name(part)} inside the row opens the row`, () => {
    const view = mount([part]);
    view.click(view.inner);
    assert.equal(view.opened(), 1);
  });
}

test("a click in a menu or dialog that a cell opened elsewhere on the page does not open the row", () => {
  const view = mount([["td"]]);
  view.click(element("div", {}, element("body", {}, null)));
  assert.equal(view.opened(), 0);
});
