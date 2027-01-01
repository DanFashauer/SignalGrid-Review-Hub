// formatLatency: an average latency in milliseconds as a whole number, or the
// absent-value dash.
//
// A latency that is missing, null, non-finite or not a number at all renders as
// the dash. Strings are deliberately not coerced: "12" is not a measured latency.

// U+2013 EN DASH: the glyph the desktop already renders for absent values
// ("– TOTAL", "– CONNECTED", the latency cell).
const ABSENT = "–";

export function formatLatency(ms: unknown): string {
  return typeof ms === "number" && Number.isFinite(ms) ? String(Math.round(ms)) : ABSENT;
}

// The same figure with its unit: "42ms", or the dash alone when there is none.
export function formatLatencyMs(ms: unknown): string {
  const figure = formatLatency(ms);
  return figure === ABSENT ? ABSENT : `${figure}ms`;
}
