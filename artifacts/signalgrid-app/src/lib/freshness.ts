/**
 * Freshness badge tone, from the core's severity ladder.
 *
 * MIRRORS `FRESHNESS_SEVERITY` in lib/signalgrid-core/src/evidence.ts (fresh 0 <
 * missing 1 < unknown 2 < stale 3 < expired 4, worst-wins). It is mirrored rather
 * than imported because the core is not a dependency of this package and this
 * batch may not touch package.json; the union it keys on is the core's `Freshness`
 * (lib/signalgrid-core/src/types.ts). `Record<…>` over the full union is exhaustive
 * by construction — a member added to the core union must be placed here too.
 *
 * Only `fresh` earns the ok tone. Every other member is the warning or danger tone,
 * and a value outside the union is DANGER: a live nurse.stale decision rendered
 * seven stale rows in the same neutral outline as fresh ones, beside values reading
 * compliant / true / verified, so a stale reading looked like a fresh one.
 */
export type Freshness = "fresh" | "missing" | "unknown" | "stale" | "expired";
export const FRESHNESS_TONE: Record<Freshness, string> = {
  fresh: "bg-status-allow",
  missing: "bg-signal-anomalous",
  unknown: "bg-signal-anomalous",
  stale: "bg-status-deny",
  expired: "bg-status-deny",
};
// Own keys only: a plain index would hand back Object.prototype members for
// "constructor", "toString" or "__proto__" instead of the deny tone (#193).
export const freshnessTone = (f: string): string =>
  Object.hasOwn(FRESHNESS_TONE, f) ? FRESHNESS_TONE[f as Freshness] : "bg-status-deny";
