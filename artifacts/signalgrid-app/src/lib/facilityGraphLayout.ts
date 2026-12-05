/**
 * Tile-less layout for the Facility Trust Graph console view.
 *
 * BUILD_BACKLOG.md row: "A maplibre-gl-js operator map … blocked on tiles."
 * Measured before building anything: `@workspace/facility-trust-graph`
 * (lib/facility-trust-graph/src/graph.ts) is a pure spaceId hierarchy — every
 * node's only positional fact is `parentId` (and, for a door, `connects`).
 * There is no latitude/longitude, no floor-plan pixel coordinate, no vendor
 * map reference used for placement anywhere in the type. A tile renderer has
 * nothing to project: this isn't "blocked on where tiles come from", it's
 * that the shipped data has no geography to tile. What it IS is a tree, and a
 * tree needs no map — this module lays it out with plain arithmetic, and the
 * page renders it with an inline `<svg>`. No maplibre, no tile fetch, no new
 * runtime dependency.
 */
export interface GraphNodeInput {
  readonly spaceId: string;
  readonly kind: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly connects?: readonly string[];
}

export interface LaidOutNode {
  readonly spaceId: string;
  readonly kind: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly x: number;
  readonly y: number;
}

export interface GraphEdge {
  readonly from: string;
  readonly to: string;
  readonly kind: "parent" | "door";
}

export interface GraphLayout {
  readonly nodes: LaidOutNode[];
  readonly edges: GraphEdge[];
  readonly width: number;
  readonly height: number;
}

const X_GAP = 150;
const Y_GAP = 100;
const MARGIN = 60;

/**
 * A classic leaf-counting tree layout: each leaf claims the next integer
 * column; each parent centers over its children's columns; depth (by
 * `parentId` chain) becomes the row. Deterministic and order-independent —
 * the fixture-backed console must render the same picture on every load.
 */
export function layoutFacilityGraph(nodes: readonly GraphNodeInput[]): GraphLayout {
  const byId = new Map(nodes.map((n) => [n.spaceId, n]));
  // Order independence: the roots, every children list and the leftover cycle
  // nodes are all walked in spaceId order, never input order, so for unique
  // spaceIds every permutation of the same nodes gets the same coordinates.
  // The comparison is plain UTF-16 code-unit order, deliberately not
  // `localeCompare`, whose result depends on the runtime's locale and ICU data.
  // The sort is stable, so input already in this order is walked exactly as
  // before and keeps its coordinates. Only placement uses this order: the
  // returned `nodes` and `edges` arrays still follow input order.
  const bySpaceId = (a: GraphNodeInput, b: GraphNodeInput): number =>
    a.spaceId < b.spaceId ? -1 : a.spaceId > b.spaceId ? 1 : 0;
  const sorted = [...nodes].sort(bySpaceId);
  // Filled from the sorted copy, so each children list is in spaceId order.
  const childrenOf = new Map<string | null, GraphNodeInput[]>();
  for (const n of sorted) {
    const list = childrenOf.get(n.parentId) ?? [];
    list.push(n);
    childrenOf.set(n.parentId, list);
  }
  // Roots: parentId null, or parentId pointing outside this node set (so a
  // partial/filtered graph still lays out instead of silently dropping nodes).
  // Taken from the sorted copy, so the roots are in spaceId order too.
  const roots = sorted.filter((n) => n.parentId === null || !byId.has(n.parentId));

  const columnOf = new Map<string, number>();
  const depthOf = new Map<string, number>();
  let nextColumn = 0;

  function place(node: GraphNodeInput, depth: number): number {
    depthOf.set(node.spaceId, depth);
    const children = childrenOf.get(node.spaceId) ?? [];
    if (children.length === 0) {
      const col = nextColumn++;
      columnOf.set(node.spaceId, col);
      return col;
    }
    const childColumns = children.map((c) => place(c, depth + 1));
    const col = (Math.min(...childColumns) + Math.max(...childColumns)) / 2;
    columnOf.set(node.spaceId, col);
    return col;
  }
  for (const root of roots) place(root, 0);
  // A parentId cycle (a self-parent, a↔b, …) has no root to descend from, and
  // neither has anything hanging under it. Rather than silently dropping those
  // nodes, place each one as a flat root after the normal trees, in spaceId
  // order (the sorted copy, never input order): the valid trees above keep
  // their exact coordinates, and no recursion enters the cycle, so it cannot
  // loop.
  for (const n of sorted) {
    if (columnOf.has(n.spaceId)) continue;
    depthOf.set(n.spaceId, 0);
    columnOf.set(n.spaceId, nextColumn++);
  }

  const laidOut: LaidOutNode[] = nodes
    .filter((n) => columnOf.has(n.spaceId))
    .map((n) => ({
      spaceId: n.spaceId,
      kind: n.kind,
      name: n.name,
      parentId: n.parentId,
      x: MARGIN + (columnOf.get(n.spaceId) ?? 0) * X_GAP,
      y: MARGIN + (depthOf.get(n.spaceId) ?? 0) * Y_GAP,
    }));

  const edges: GraphEdge[] = [];
  for (const n of nodes) {
    if (n.parentId !== null && byId.has(n.parentId)) edges.push({ from: n.parentId, to: n.spaceId, kind: "parent" });
    // A target listed more than once in this node's `connects` still gets one door edge,
    // emitted at its first listing; later listings of the same target add nothing.
    const doorTargets = new Set<string>();
    for (const target of n.connects ?? []) {
      if (!byId.has(target) || doorTargets.has(target)) continue;
      doorTargets.add(target);
      edges.push({ from: n.spaceId, to: target, kind: "door" });
    }
  }

  const maxX = laidOut.reduce((m, n) => Math.max(m, n.x), 0);
  const maxY = laidOut.reduce((m, n) => Math.max(m, n.y), 0);
  return { nodes: laidOut, edges, width: maxX + MARGIN, height: maxY + MARGIN };
}
