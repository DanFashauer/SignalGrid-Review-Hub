import * as React from "react"

import { cn } from "@/lib/utils"

const Table = React.forwardRef<
  HTMLTableElement,
  React.HTMLAttributes<HTMLTableElement>
>(({ className, ...props }, ref) => (
  <div className="relative w-full overflow-auto">
    <table
      ref={ref}
      className={cn("w-full caption-bottom text-sm", className)}
      {...props}
    />
  </div>
))
Table.displayName = "Table"

const TableHeader = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <thead ref={ref} className={cn("[&_tr]:border-b", className)} {...props} />
))
TableHeader.displayName = "TableHeader"

const TableBody = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <tbody
    ref={ref}
    className={cn("[&_tr:last-child]:border-0", className)}
    {...props}
  />
))
TableBody.displayName = "TableBody"

const TableFooter = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <tfoot
    ref={ref}
    className={cn(
      "border-t bg-muted/50 font-medium [&>tr]:last:border-b-0",
      className
    )}
    {...props}
  />
))
TableFooter.displayName = "TableFooter"

// A click on a control belongs to that control, not to the row around it. Enter on
// a link or button arrives as a click too, so this covers the keyboard as well.
//
// Native controls: the HTML standard's "interactive content", plus area, summary and
// object. Media counts only when it shows its controls. [tabindex] covers a custom
// control that has no role. In doubt an element counts, so the row stays closed: a and
// area count without an address, because an app can give them a click of their own.
const CONTROL_ELEMENTS = [
  "a", "area", "button", "input", "select", "textarea", "label", "details", "summary",
  "iframe", "embed", "object", "img[usemap]", "audio[controls]", "video[controls]", "[tabindex]",
].join(", ")
// The ARIA widget roles that take a click of their own.
const CONTROL_ROLES = new Set([
  "button", "checkbox", "combobox", "grid", "link", "listbox", "menu", "menubar", "menuitem",
  "menuitemcheckbox", "menuitemradio", "option", "radio", "radiogroup", "scrollbar",
  "searchbox", "slider", "spinbutton", "switch", "tab", "tablist", "textbox", "tree", "treegrid", "treeitem",
])
// Every other ARIA role. Four of them are widget roles: gridcell is part of the row,
// and progressbar, separator and tabpanel do nothing when clicked. With a tabindex
// they still count as controls. The doc- and graphics- roles are matched by prefix.
const OTHER_ROLES = new Set([
  "gridcell", "progressbar", "separator", "tabpanel",
  "alert", "alertdialog", "application", "article", "banner", "blockquote", "caption", "cell", "code",
  "columnheader", "comment", "complementary", "contentinfo", "definition", "deletion", "dialog", "directory",
  "document", "emphasis", "feed", "figure", "form", "generic", "group", "heading", "image", "img", "insertion",
  "list", "listitem", "log", "main", "mark", "marquee", "math", "meter", "navigation", "none", "note",
  "paragraph", "presentation", "region", "row", "rowgroup", "rowheader", "search", "sectionfooter",
  "sectionheader", "status", "strong", "subscript", "suggestion", "superscript", "table", "term", "time",
  "timer", "toolbar", "tooltip",
])
const isRole = (role: string) => CONTROL_ROLES.has(role) || OTHER_ROLES.has(role) || /^(doc|graphics)-/.test(role)

function isControl(element: Element): boolean {
  if (element.matches(CONTROL_ELEMENTS)) return true
  // The property, not the attribute: it reads contenteditable="false" as "false".
  const editable = (element as HTMLElement).contentEditable
  if (editable === "true" || editable === "plaintext-only") return true
  // role can list fallbacks ("button link"). As in a browser, the first real role decides.
  const role = (element.getAttribute("role") ?? "").toLowerCase().split(/\s+/).find(isRole)
  return role !== undefined && CONTROL_ROLES.has(role)
}

// True when no control sits between the click and the row. The walk stops at the
// row, which has a tabindex of its own. React also sends the row clicks from a menu
// or dialog that a cell opened elsewhere on the page; those never reach the row
// here, so they do not open it.
function isRowClick(target: Element, row: Element): boolean {
  let element: Element | null = target
  while (element && element !== row) {
    if (isControl(element)) return false
    element = element.parentElement
  }
  return element === row
}

const TableRow = React.forwardRef<
  HTMLTableRowElement,
  React.HTMLAttributes<HTMLTableRowElement>
>(({ className, onClick, onKeyDown, tabIndex, ...props }, ref) => (
  <tr
    ref={ref}
    className={cn(
      "border-b transition-colors hover:bg-muted/50 data-[state=selected]:bg-muted",
      // A row that opens something on click has to open from the keyboard too.
      onClick && "focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
      className
    )}
    onClick={
      onClick &&
      ((e) => {
        if (isRowClick(e.target as Element, e.currentTarget)) onClick(e)
      })
    }
    tabIndex={tabIndex ?? (onClick ? 0 : undefined)}
    onKeyDown={
      onClick
        ? (e) => {
            onKeyDown?.(e)
            // Only the row itself: Enter on a link or button inside it is that control's.
            if (!e.defaultPrevented && e.key === "Enter" && e.target === e.currentTarget) e.currentTarget.click()
          }
        : onKeyDown
    }
    {...props}
  />
))
TableRow.displayName = "TableRow"

const TableHead = React.forwardRef<
  HTMLTableCellElement,
  React.ThHTMLAttributes<HTMLTableCellElement>
>(({ className, ...props }, ref) => (
  <th
    ref={ref}
    className={cn(
      "h-10 px-2 text-left align-middle font-medium text-muted-foreground [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
      className
    )}
    {...props}
  />
))
TableHead.displayName = "TableHead"

const TableCell = React.forwardRef<
  HTMLTableCellElement,
  React.TdHTMLAttributes<HTMLTableCellElement>
>(({ className, ...props }, ref) => (
  <td
    ref={ref}
    className={cn(
      "p-2 align-middle [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
      className
    )}
    {...props}
  />
))
TableCell.displayName = "TableCell"

const TableCaption = React.forwardRef<
  HTMLTableCaptionElement,
  React.HTMLAttributes<HTMLTableCaptionElement>
>(({ className, ...props }, ref) => (
  <caption
    ref={ref}
    className={cn("mt-4 text-sm text-muted-foreground", className)}
    {...props}
  />
))
TableCaption.displayName = "TableCaption"

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}
