// The integrations table rendered `i.signalsIngested24h.toLocaleString()` directly,
// so a single record arriving without the field (or with null) threw while the
// table rendered and took the whole page down. A count that is missing, null,
// non-finite or not a number at all renders as the absent-value dash instead.
// Strings are deliberately not coerced: "12" is not a measured count.

// U+2013 EN DASH: the glyph the desktop already renders for absent values
// ("– TOTAL", "– CONNECTED", the latency cell).
const ABSENT = "–";

export function formatCount(n: unknown): string {
  return typeof n === "number" && Number.isFinite(n) ? n.toLocaleString() : ABSENT;
}
