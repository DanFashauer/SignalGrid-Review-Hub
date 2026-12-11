// Pure logic the Dashboard's integration-health card and its stale-signals card use, lifted out of
// `pages/Dashboard.tsx` so it loads under plain `node` (no bundler, no React, no `@/` alias, no value
// import from `@workspace/*`). Behaviour is unchanged from the component, defects included: the
// suspected ones are listed in issue #108 for the brain to fix afterwards, not here.

/** The four members of the wire enum `IntegrationHealthStatus` (the component binds this to the enum at compile time). */
export type HealthStatus = "connected" | "degraded" | "disconnected" | "not-configured";

export interface HealthBucket {
  label: string;
  text: string;
  dot: string;
  rank: number;
}

// Integration-health buckets, keyed on the wire enum. `rank` orders the not-connected list
// worst-first so a slice never hides a disconnected integration behind an unconfigured one.
export const HEALTH_BUCKET: Record<HealthStatus, HealthBucket> = {
  disconnected: { label: "DOWN", text: "text-red-400", dot: "bg-red-400", rank: 0 },
  degraded: { label: "DEGRADED", text: "text-yellow-400", dot: "bg-yellow-400", rank: 1 },
  "not-configured": { label: "NOT CONFIGURED", text: "text-muted-foreground", dot: "bg-gray-500", rank: 2 },
  connected: { label: "CONNECTED", text: "text-green-400", dot: "bg-green-400", rank: 3 },
};

// A status the enum does not know is treated as the worst bucket, never dropped. Only the table's own
// four entries count: an inherited name such as "constructor", "toString" or "__proto__" is unknown too,
// where an index read would hand back a function or `Object.prototype` instead of a bucket.
export const bucketOf = (status: string): HealthBucket =>
  Object.hasOwn(HEALTH_BUCKET, status) ? HEALTH_BUCKET[status as HealthStatus] : HEALTH_BUCKET.disconnected;

/** The minimal integration row shape the card reads. */
export interface IntegrationRow {
  id: string;
  status: string;
  vendor: string;
  product: string;
  signalsIngested24h: number;
  latencyMs: number;
}

/** The minimal signal row shape the stale-signals card reads. */
export interface SignalRow {
  status: string;
}

/** One summary tile's count: the integrations in exactly this status. */
export const countByStatus = <T extends { status: string }>(integrations: readonly T[], status: string): number =>
  integrations.filter((i) => i.status === status).length;

/** Top connected integrations by signalsIngested24h (connected, more than zero signals), at most `limit`. */
export const topConnectedBySignals = <T extends { status: string; signalsIngested24h: number }>(
  integrations: readonly T[],
  limit = 6,
): T[] =>
  integrations
    .filter((i) => i.status === "connected" && i.signalsIngested24h > 0)
    .sort((a, b) => b.signalsIngested24h - a.signalsIngested24h)
    .slice(0, limit);

/** Everything not connected, worst-first by bucket rank. */
export const notConnectedWorstFirst = <T extends { status: string }>(integrations: readonly T[]): T[] =>
  integrations
    .filter((i) => i.status !== "connected")
    .slice()
    .sort((a, b) => bucketOf(a.status).rank - bucketOf(b.status).rank);

/** The first `shown` not-connected rows plus how many more there are ("+N more not connected"). */
export const notConnectedView = <T extends { status: string }>(integrations: readonly T[], shown = 3): { shown: T[]; more: number } | null => {
  const all = notConnectedWorstFirst(integrations);
  if (all.length === 0) return null;
  return { shown: all.slice(0, shown), more: all.length > shown ? all.length - shown : 0 };
};

/** Signals that are not known-good: anything whose status is not "nominal". */
export const staleSignals = <T extends { status: string }>(signals: readonly T[] | undefined): T[] =>
  (signals ?? []).filter((s) => s.status !== "nominal");

/** The first `limit` stale signals, as the card lists them. */
export const staleSignalsShown = <T extends { status: string }>(signals: readonly T[] | undefined, limit = 3): T[] =>
  staleSignals(signals).slice(0, limit);

/** True when the stale/non-compliant card has nothing to list. */
export const noStaleSignals = (signals: readonly SignalRow[] | undefined): boolean => staleSignals(signals).length === 0;
