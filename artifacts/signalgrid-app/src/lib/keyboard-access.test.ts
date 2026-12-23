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

// A clickable row holding one element, `inner`. `click` and `press` send what a
// browser sends: a click bubbles to the row, and Enter on a control clicks it.
function mount(inner: string, props: object = {}) {
  let opened = 0;
  const row = rowProps({ onClick: () => opened++, ...props });
  const element = (name: string) => ({
    // Nearest match, as Element.closest: the element itself, then the row.
    closest: (selector: string) => (selector.split(",").some((part) => part.trim() === name) ? target[name] : null),
  });
  const target: Record<string, object> = { [inner]: element(inner) };
  const tr = { ...element("tr"), click: () => click(tr) };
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
  return { row, tr, inner: target[inner], click, press, opened: () => opened };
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
  const byKey = mount("td");
  byKey.press(byKey.tr, "Enter");
  assert.equal(byKey.opened(), 1);
  byKey.press(byKey.tr, "a");
  assert.equal(byKey.opened(), 1, "only Enter opens a row");

  const byMouse = mount("td");
  byMouse.click(byMouse.tr);
  byMouse.click(byMouse.inner);
  assert.equal(byMouse.opened(), 2);
});

test("a caller that handles the key keeps the row closed", () => {
  const view = mount("td", { onKeyDown: (event: { preventDefault(): void }) => event.preventDefault() });
  view.press(view.tr, "Enter");
  assert.equal(view.opened(), 0);
});

// Native controls, then a focusable element with no role, then the ARIA widget roles
// that take a click. Written out here so that a role dropped from table.tsx fails.
const CONTROLS = [
  "a", "button", "input", "select", "textarea", "label", "summary", "audio", "video",
  "[contenteditable]", "[tabindex]",
  "[role=button]", "[role=checkbox]", "[role=combobox]", "[role=grid]", "[role=link]", "[role=listbox]", "[role=menu]",
  "[role=menubar]", "[role=menuitem]", "[role=menuitemcheckbox]", "[role=menuitemradio]", "[role=option]",
  "[role=radio]", "[role=radiogroup]", "[role=scrollbar]", "[role=searchbox]", "[role=slider]",
  "[role=spinbutton]", "[role=switch]", "[role=tab]", "[role=tablist]", "[role=textbox]", "[role=tree]",
  "[role=treegrid]", "[role=treeitem]",
];
for (const control of CONTROLS) {
  test(`Enter or a click on ${control} inside the row does not open the row`, () => {
    const view = mount(control);
    view.press(view.inner, "Enter");
    assert.equal(view.opened(), 0, "Enter on the control also opened the row");
    view.click(view.inner);
    assert.equal(view.opened(), 0, "a click on the control also opened the row");
  });
}

// The other ARIA widget roles: a cell is part of the row, and the rest do nothing
// when clicked, so a click there must still open the row.
for (const part of ["[role=gridcell]", "[role=progressbar]", "[role=separator]", "[role=tabpanel]"]) {
  test(`a click on ${part} inside the row opens the row`, () => {
    const view = mount(part);
    view.click(view.inner);
    assert.equal(view.opened(), 1);
  });
}
