// The device search of `pages/signals/SignalList.tsx`, kept here so it loads under plain
// `node`: no React, no `@/` alias, no value import from `@workspace/*`.

/**
 * The rows whose device ID contains `query`, in the order given. Case and the
 * space around the query do not matter; every other character is taken literally.
 * A blank query keeps every row. A row whose device ID is not text never matches
 * a query that is not blank.
 */
export function filterSignalsByDevice<T extends { deviceId?: unknown }>(rows: T[], query: string): T[] {
  const wanted = query.trim().toLowerCase();
  if (wanted === "") return [...rows];
  return rows.filter((row) => typeof row.deviceId === "string" && row.deviceId.toLowerCase().includes(wanted));
}
