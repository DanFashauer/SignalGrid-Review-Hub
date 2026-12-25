// formatLatency: an average latency in milliseconds as a whole number, or the
// absent-value dash.
//
// The desktop shell (`components/DesktopLayout.tsx`) renders the status bar's
// average latency through a private helper of the same name. This is the shared,
// exported copy (part 1 of #514), with the same shape as `count.ts`; part 2 moves
// the shell onto it. Until then the two must render the same text for every
// input, which `latency.test.ts` pins.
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
