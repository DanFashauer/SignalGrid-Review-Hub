// The CSV text of the Decisions page's export, kept out of `pages/Decisions.tsx`
// so it loads under plain `node` and can be tested. The Blob, the anchor and the
// download stay in the page.

export type DecisionCsvRow = { id: string; identityId: string; deviceId: string; workflowId: string; outcome: string; latencyMs: number; evaluatedAt: string };

const HEADER = ["id", "identity", "device", "workflow", "outcome", "latency_ms", "evaluated_at"];

// One field by the standard rule (RFC 4180): a value holding a comma, a double
// quote or a line break is quoted, with inner quotes doubled. Null and undefined
// are empty fields.
function csvField(value: unknown): string {
  const text = value == null ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function decisionsToCsv(rows: DecisionCsvRow[]): string {
  const body = rows.map(d =>
    [d.id, d.identityId, d.deviceId, d.workflowId, d.outcome, d.latencyMs, d.evaluatedAt].map(csvField).join(",")
  );
  return [HEADER.join(","), ...body].join("\n");
}
