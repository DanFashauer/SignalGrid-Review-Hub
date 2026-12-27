// formatPercentage: a rate between 0 and 1 as a percentage with one decimal and
// its sign ("12.3%"), or the absent-value dash alone.
//
// The formatter owns the sign (LESSONS L87): a caller that adds its own shows a
// missing rate as "–%". A rate that is missing, null, non-finite or not a number
// at all is unknown, so it never renders as "NaN%" or as a measured "0.0%".

// U+2013 EN DASH: the glyph the desktop already renders for absent values.
const ABSENT = "–";

export function formatPercentage(rate: number | null | undefined): string {
  return typeof rate === "number" && Number.isFinite(rate) ? `${(rate * 100).toFixed(1)}%` : ABSENT;
}
