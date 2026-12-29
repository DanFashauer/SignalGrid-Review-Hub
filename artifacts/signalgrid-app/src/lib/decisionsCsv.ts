// Pure logic of the Decisions list page, lifted out of `pages/decisions/DecisionList.tsx` so it loads
// under plain `node` (no bundler, no React, no `@/` alias, no value import from `@workspace/*`, no
// `import.meta.env`; the only import is type-only and erased). The lift left behaviour unchanged from
// the component, defects included: the suspected ones are listed in issue #111 for the brain to fix
// afterwards, not here. Work item 124 has since made `decisionsToCsv` quote values by the standard CSV
// rule. The Blob, anchor and download stay in the component.
//
// The desktop app carries a separate copy of this export (`artifacts/signalgrid-desktop/src/pages/
// Decisions.tsx`, its own row type and filename); it is a different package and is not changed here.
import type { V1DecisionRecord, V1Outcome } from "./v1.ts";

export const DECISIONS_CSV_HEADER = ["id", "identityId", "deviceId", "workflowId", "outcome", "reasonCodes", "latencyMs", "createdAt", "policyId", "policyVersion"];

/**
 * One CSV field by the standard rule (RFC 4180): a value holding a comma, a double quote, a carriage return or
 * a line feed is wrapped in double quotes and every double quote inside it is doubled. Any other value is written
 * as before (as `join` writes it), so a missing value (null or undefined) is still an empty field.
 */
function csvField(value: unknown): string {
  const text = value === undefined || value === null ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Reason codes joined with "|". A missing, null or non-array value (an API record without the field) is an empty field rather than a throw that loses the whole export (#353). */
function reasonCodesField(reasonCodes: unknown): string {
  return Array.isArray(reasonCodes) ? reasonCodes.join("|") : "";
}

/** The CSV text of the decisions: a header row and one row per decision, joined by newlines. Reason codes are joined with "|" first (`reasonCodesField`); every value is then written by `csvField`. */
export function decisionsToCsv(decisions: V1DecisionRecord[]): string {
  const rows = decisions.map((d) =>
    [d.id, d.identityId, d.deviceId, d.workflowId, d.outcome, reasonCodesField(d.reasonCodes), d.latencyMs, d.createdAt, d.policyId, d.policyVersion].map(csvField).join(","),
  );
  return [DECISIONS_CSV_HEADER.join(","), ...rows].join("\n");
}

/** The outcome filter: everything for "all", otherwise only that outcome. */
export function filterByOutcome(decisions: V1DecisionRecord[] | undefined, outcomeFilter: V1Outcome | "all"): V1DecisionRecord[] {
  return (decisions ?? []).filter((d) => outcomeFilter === "all" || d.outcome === outcomeFilter);
}

/** The search box: every decision for an empty query (spaces around it are ignored), otherwise those whose person (`identityId`) or device (`deviceId`) contains it, in any case. A missing id matches nothing and does not throw. */
export function filterBySearch(decisions: V1DecisionRecord[], query: string): V1DecisionRecord[] {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return decisions;
  return decisions.filter((d) => [d.identityId, d.deviceId].some((id: unknown) => typeof id === "string" && id.toLowerCase().includes(wanted)));
}

/** The local time of an ISO timestamp, or "unknown time" when it is missing or not a date, so the summary never reads "Invalid Date" (#353). */
const localTime = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "unknown time" : date.toLocaleTimeString();
};

/** The live-region summary: how many shown, how many denied, and the newest record's last six id characters and time. */
export function decisionsSummaryMessage(
  decisions: V1DecisionRecord[] | undefined,
  filtered: V1DecisionRecord[],
  formatTime: (iso: string) => string = localTime,
): string {
  return decisions
    ? `${filtered.length} decisions shown, ${filtered.filter((d) => d.outcome === "deny").length} denied${filtered[0] ? `, newest record ${filtered[0].id.slice(-6)} at ${formatTime(filtered[0].createdAt)}` : ""}.`
    : "";
}
