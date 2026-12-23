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

// A click on one of these belongs to it, not to the row around it. Enter on a
// link or button arrives as a click too, so this covers the keyboard as well.
// The roles are the ARIA widget roles that take a click of their own. Four widget
// roles are left out: gridcell, because a cell is part of the row, and progressbar,
// separator and tabpanel, which do nothing when clicked. If one of the four can
// take focus, [tabindex] below still covers it.
const ROW_CONTROL_ROLES = [
  "button", "checkbox", "combobox", "grid", "link", "listbox", "menu", "menubar", "menuitem",
  "menuitemcheckbox", "menuitemradio", "option", "radio", "radiogroup", "scrollbar",
  "searchbox", "slider", "spinbutton", "switch", "tab", "tablist", "textbox", "tree", "treegrid", "treeitem",
]
// [tabindex] covers a custom control with no role. The row has one too, so the
// search stops at the row and never matches something around the table.
const ROW_CONTROLS = [
  "a", "button", "input", "select", "textarea", "label", "summary", "audio", "video",
  "[contenteditable]", "[tabindex]",
  ...ROW_CONTROL_ROLES.map((role) => `[role=${role}]`),
].join(", ")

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
        const control = (e.target as Element).closest(ROW_CONTROLS)
        if (!control || control === e.currentTarget) onClick(e)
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
