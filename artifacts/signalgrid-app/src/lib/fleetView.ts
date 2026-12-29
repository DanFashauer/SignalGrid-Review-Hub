// Pure logic of the Fleet page, lifted out of `pages/Fleet.tsx` so it loads under plain `node`
// (no bundler, no React, no `@/` alias, no value import from `@workspace/*`, no `import.meta.env`).
// The label map is a parameter because `control-plane.ts` reads `import.meta.env` at load. Behaviour
// is unchanged from the component, defects included: the suspected ones are listed in issue #110
// for the brain to fix afterwards, not here.
import type { EdgeNode, EdgeStatus, PolicyBundle, Site, SyncPlan } from "./control-plane.ts";

export interface StatusStyle {
  dot: string;
  text: string;
  label: string;
}

export const STATUS_STYLE: Record<EdgeStatus, StatusStyle> = {
  healthy: { dot: "bg-emerald-400", text: "text-emerald-400", label: "HEALTHY" },
  degraded: { dot: "bg-amber-400", text: "text-amber-400", label: "DEGRADED" },
  unreachable: { dot: "bg-red-400", text: "text-red-400", label: "UNREACHABLE" },
};

// A status outside the union renders as UNKNOWN in the unknown tone with the raw
// value beside it — never a throw to the ErrorBoundary (which took the whole page
// down) and never a healthy-looking row.
// Only an own entry of STATUS_STYLE counts: a plain index read also finds names
// inherited from Object.prototype ("constructor", "toString", "__proto__") and
// hands back a function or an object that is not a style.
export const statusStyle = (status: string): StatusStyle =>
  Object.hasOwn(STATUS_STYLE, status)
    ? STATUS_STYLE[status as EdgeStatus]
    : { dot: "bg-gray-500", text: "text-gray-500", label: `UNKNOWN (${status})` };

// Same for a vertical the label map does not know: the raw value, not "undefined".
export const verticalLabel = (vertical: string, labels: Record<string, string>): string => labels[vertical] ?? vertical;

/**
 * Percent of `a` in `b`, rounded; 0 unless both are finite numbers and `b` is greater than zero.
 * The Fleet page passes counts from a server response that is cast to its type and not checked, so
 * either can be missing, null, NaN, Infinity or a string at run time; a missing `a` used to render
 * "NaN%". `Number.isFinite` does not coerce, so a numeric string is rejected too. Not clamped: an
 * `a` larger than `b` gives more than 100.
 */
export const pct = (a: number, b: number): number =>
  Number.isFinite(a) && Number.isFinite(b) && b > 0 ? Math.round((a / b) * 100) : 0;

/** Sync plans keyed by node id. */
export const indexSyncByNode = (plans: readonly SyncPlan[] | undefined): Map<string, SyncPlan> =>
  new Map<string, SyncPlan>((plans ?? []).map((s) => [s.nodeId, s]));

/** Sites keyed by site id. */
export const indexSiteById = (sites: readonly Site[] | undefined): Map<string, Site> =>
  new Map<string, Site>((sites ?? []).map((s) => [s.id, s]));

/** Policy bundles keyed by tenant id. */
export const indexBundleByTenant = (bundles: readonly PolicyBundle[] | undefined): Map<string, PolicyBundle> =>
  new Map((bundles ?? []).map((b) => [b.tenantId, b]));

/** The edge nodes whose site belongs to the tenant. A node whose site is not in the map belongs to no tenant. */
export const nodesForTenant = (nodes: readonly EdgeNode[], siteById: ReadonlyMap<string, Site>, tenantId: string): EdgeNode[] =>
  nodes.filter((n) => siteById.get(n.siteId)?.tenantId === tenantId);

export type SyncState = "unread" | "update" | "current";

/**
 * Three-way. An absent sync plan (read failed, or not yet read) is NOT "no drift": the old two-way
 * rendered it in the same muted current-version form as a node on target, so a dead sync route
 * painted the whole fleet as current.
 */
export const syncState = (plan: SyncPlan | undefined): SyncState =>
  plan === undefined ? "unread" : plan.updateAvailable ? "update" : "current";

/**
 * Whether "Needs attention" on the Fleet page lists the node. Only a node that is known to be healthy AND
 * known to be on its target bundle is left out: an unknown status and an unread sync plan both need attention.
 */
export const nodeNeedsAttention = (node: EdgeNode, plan: SyncPlan | undefined): boolean =>
  node.status !== "healthy" || syncState(plan) !== "current";

/** What the Fleet page lists. "all" comes first and is what the page shows at the start. */
export type NodeView = "all" | "attention";
export const NODE_VIEWS: readonly { value: NodeView; label: string }[] = [
  { value: "all", label: "All" },
  { value: "attention", label: "Needs attention" },
];

/** The nodes that the chosen view lists, in their own order. */
export const nodesInView = (nodes: EdgeNode[], syncByNode: ReadonlyMap<string, SyncPlan>, view: NodeView): EdgeNode[] =>
  view === "all" ? nodes : nodes.filter((n) => nodeNeedsAttention(n, syncByNode.get(n.id)));
