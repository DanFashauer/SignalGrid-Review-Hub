import React from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import {
  controlPlane,
  VERTICAL_LABEL,
  type EdgeNode,
  type Tenant,
} from "@/lib/control-plane";
import { formatCount } from "@/lib/format";
import {
  indexBundleByTenant,
  indexSiteById,
  indexSyncByNode,
  NODE_VIEWS,
  nodesForTenant,
  nodesInView,
  pct,
  statusStyle,
  syncState,
  verticalLabel,
  type NodeView,
} from "@/lib/fleetView";

export function Fleet() {
  const [nodeView, setNodeView] = React.useState<NodeView>("all");
  const health = useQuery({ queryKey: ["cp-health"], queryFn: () => controlPlane.health() });
  const tenants = useQuery({ queryKey: ["cp-tenants"], queryFn: () => controlPlane.tenants() });
  const nodes = useQuery({ queryKey: ["cp-nodes"], queryFn: () => controlPlane.edgeNodes() });
  const sites = useQuery({ queryKey: ["cp-sites"], queryFn: () => controlPlane.sites() });

  const nodeList = nodes.data ?? [];
  const sync = useQuery({
    queryKey: ["cp-sync", nodeList.map((n) => n.id).join(",")],
    queryFn: () => Promise.all(nodeList.map((n) => controlPlane.sync(n.id))),
    enabled: nodeList.length > 0,
  });

  const tenantList = tenants.data ?? [];
  const bundles = useQuery({
    queryKey: ["cp-bundles", tenantList.map((t) => t.id).join(",")],
    queryFn: () => Promise.all(tenantList.map((t) => controlPlane.policyBundle(t.id))),
    enabled: tenantList.length > 0,
  });
  const ops = useQuery({ queryKey: ["cp-ops"], queryFn: () => controlPlane.opsIntelligence() });

  const syncByNode = indexSyncByNode(sync.data);
  const siteById = indexSiteById(sites.data);
  const bundleByTenant = indexBundleByTenant(bundles.data);

  const h = health.data;

  return (
    <div className="p-8 max-w-7xl mx-auto space-y-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Fleet &amp; tenants</h1>
        <p className="text-muted-foreground mt-1 font-mono text-sm">CONTROL PLANE · ONE PANE OF GLASS (FIXTURE)</p>
      </div>

      {/* Rollup */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Metric label="Tenants" value={h ? String(h.tenants) : "-"} sub={h ? `${h.sites} sites` : ""} />
        <Metric label="Edge nodes" value={h ? `${h.edgeHealthy}/${h.edgeNodes}` : "-"} sub="healthy / total" />
        <Metric label="Devices online" value={h ? `${pct(h.devicesOnline, h.devices)}%` : "-"} sub={h ? `${formatCount(h.devicesOnline)} / ${formatCount(h.devices)}` : ""} />
        <Metric label="Decisions · 24h" value={h ? formatCount(h.decisions) : "-"} sub="across all sites" />
      </div>

      {/* Per-vertical */}
      <Card className="border-border">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-mono uppercase tracking-wider text-muted-foreground">By vertical</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {(h?.byVertical ?? []).map((v) => (
              <div key={v.vertical} className="border border-border rounded-lg p-4">
                <div className="font-mono text-xs uppercase tracking-wider text-primary">{verticalLabel(v.vertical, VERTICAL_LABEL)}</div>
                <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                  <Stat n={v.sites} label="sites" />
                  <Stat n={v.devices} label="devices" />
                  <Stat n={v.decisions} label="decisions" />
                </div>
              </div>
            ))}
            {health.isError ? (
              <div className="text-sm text-muted-foreground font-mono p-4">{String(health.error instanceof Error ? health.error.message : health.error)}</div>
            ) : !h ? (
              <div className="text-sm text-muted-foreground p-4">Loading fleet health…</div>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {/* Operational intelligence (Phase 3 rollup) */}
      <Card className="border-border">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-mono uppercase tracking-wider text-muted-foreground">Operational intelligence</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Friction hotspots */}
            <div className="border border-border rounded-lg p-4">
              <div className="font-mono text-xs uppercase tracking-wider text-amber-400 mb-2">Friction hotspots</div>
              {(ops.data?.hotspots ?? []).slice(0, 4).map((h) => (
                <div key={h.nodeId} className="flex items-center justify-between text-xs font-mono py-1 border-b border-border/30 last:border-0">
                  <span className="text-muted-foreground truncate mr-2" title={h.nodeId}>{h.siteName}</span>
                  <span className={h.frictionRate >= 0.2 ? "text-amber-400" : "text-muted-foreground"}>{Math.round(h.frictionRate * 100)}%</span>
                </div>
              ))}
              {ops.data && ops.data.hotspots.length === 0 && <div className="text-xs text-muted-foreground">No telemetry yet</div>}
              {ops.data && ops.data.hotspots.length > 4 && <div className="text-xs text-muted-foreground pt-1">Showing 4 of {ops.data.hotspots.length}</div>}
            </div>
            {/* Posture / config drift */}
            <div className="border border-border rounded-lg p-4">
              <div className="font-mono text-xs uppercase tracking-wider text-primary mb-2">Posture / config drift</div>
              {(ops.data?.postureDrift ?? []).slice(0, 4).map((d) => (
                <div key={d.nodeId} className="flex items-center justify-between text-xs font-mono py-1 border-b border-border/30 last:border-0">
                  <span className="text-muted-foreground truncate mr-2" title={d.nodeId}>{d.siteName}</span>
                  <span className="text-amber-400">v{d.currentBundleVersion} → v{d.targetBundleVersion}</span>
                </div>
              ))}
              {ops.data && ops.data.postureDrift.length === 0 && <div className="text-xs text-muted-foreground">All nodes on target bundle</div>}
              {ops.data && ops.data.postureDrift.length > 4 && <div className="text-xs text-muted-foreground pt-1">Showing 4 of {ops.data.postureDrift.length}</div>}
            </div>
            {/* Custody gaps — DEFERRED capability, fixture rollup (not evaluated by the core) */}
            <div className="border border-border rounded-lg p-4">
              <div className="font-mono text-xs uppercase tracking-wider text-red-400 mb-2">Custody gaps</div>
              {(ops.data?.custodyGaps ?? []).slice(0, 4).map((g) => (
                <div key={g.nodeId} className="flex items-center justify-between text-xs font-mono py-1 border-b border-border/30 last:border-0">
                  <span className="text-muted-foreground truncate mr-2" title={g.reason}>{g.siteName}</span>
                  <span className="text-red-400 uppercase">{g.status}</span>
                </div>
              ))}
              {ops.data && ops.data.custodyGaps.length === 0 && <div className="text-xs text-muted-foreground">No custody gaps</div>}
              {ops.data && ops.data.custodyGaps.length > 4 && <div className="text-xs text-muted-foreground pt-1">Showing 4 of {ops.data.custodyGaps.length}</div>}
            </div>
          </div>
          {ops.isError ? (
            <div className="text-sm text-muted-foreground font-mono mt-2">{String(ops.error instanceof Error ? ops.error.message : ops.error)}</div>
          ) : !ops.data ? (
            <div className="text-sm text-muted-foreground mt-2">Loading operational intelligence…</div>
          ) : null}
        </CardContent>
      </Card>

      {/* Tenants → edge nodes with sync status */}
      <Card className="border-border">
        <CardHeader className="pb-2 flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <CardTitle className="text-sm font-mono uppercase tracking-wider text-muted-foreground">Tenants &amp; edge nodes</CardTitle>
          <div role="group" aria-label="Edge nodes to show" className="flex gap-1.5">
            {NODE_VIEWS.map((v) => (
              <button
                key={v.value}
                type="button"
                onClick={() => setNodeView(v.value)}
                aria-pressed={nodeView === v.value}
                className={`px-3 py-1 text-[11px] font-mono rounded border transition-colors ${
                  nodeView === v.value
                    ? "bg-primary text-primary-foreground border-primary"
                    : "border-border text-muted-foreground hover:text-foreground hover:border-primary/50"
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {(tenants.data ?? []).map((t: Tenant) => {
            const tNodes = nodesForTenant(nodeList, siteById, t.id);
            const shownNodes = nodesInView(tNodes, syncByNode, nodeView);
            const bundle = bundleByTenant.get(t.id);
            return (
              <div key={t.id}>
                <div className="flex items-center gap-2 mb-2 flex-wrap">
                  <span className="font-mono text-sm font-semibold">{t.name}</span>
                  <span className="font-mono text-[0.6rem] uppercase tracking-wider px-1.5 py-0.5 rounded border border-primary/30 text-primary">{verticalLabel(t.vertical, VERTICAL_LABEL)}</span>
                  <span className="font-mono text-[0.6rem] uppercase tracking-wider px-1.5 py-0.5 rounded border border-border text-muted-foreground">tier {t.tier}</span>
                  {/* "signature present", not "signed": PolicyBundle carries checksum and
                      signature STRINGS and no verification result (lib/control-plane.ts).
                      Nothing here checked them, so the chip says "present" in a neutral
                      tone — the verified tone belongs to a surface that re-verifies, like
                      the audit chain banner. */}
                  {bundle && (
                    <span className="font-mono text-[0.6rem] uppercase tracking-wider px-1.5 py-0.5 rounded border border-border text-muted-foreground inline-flex items-center gap-1" title={`checksum ${bundle.checksum.slice(0, 12)}… · signature ${bundle.signature.slice(0, 12)}… — present on the bundle, not verified by this console`}>
                      <span className="w-1 h-1 rounded-full bg-muted-foreground" />
                      bundle v{bundle.version} · signature present
                    </span>
                  )}
                </div>
                {bundle && (
                  <div className="flex items-center gap-1.5 mb-2 flex-wrap">
                    <span className="font-mono text-[0.6rem] uppercase tracking-wider text-muted-foreground">workflows</span>
                    {bundle.workflows.map((w) => (
                      <span key={w} className="font-mono text-[0.6rem] px-1.5 py-0.5 rounded bg-muted/40 text-muted-foreground">{w}</span>
                    ))}
                  </div>
                )}
                <div className="overflow-x-auto">
                  <table className="w-full text-xs font-mono">
                    <thead>
                      <tr className="border-b border-border text-muted-foreground">
                        <th className="text-left pb-1.5 font-medium">EDGE NODE</th>
                        <th className="text-left pb-1.5 font-medium">SITE</th>
                        <th className="text-left pb-1.5 font-medium">CORE</th>
                        <th className="text-left pb-1.5 font-medium">BUNDLE</th>
                        <th className="text-left pb-1.5 font-medium">SYNC</th>
                        <th className="text-left pb-1.5 font-medium">STATUS</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40">
                      {shownNodes.map((n: EdgeNode) => {
                        const st = statusStyle(n.status);
                        const sp = syncByNode.get(n.id);
                        return (
                          <tr key={n.id} className="hover:bg-muted/20">
                            <td className="py-1.5">{n.id}</td>
                            <td className="py-1.5 text-muted-foreground">{siteById.get(n.siteId)?.name ?? n.siteId}</td>
                            <td className="py-1.5 text-muted-foreground">v{n.coreVersion}</td>
                            <td className="py-1.5">
                              {/* Three-way. An absent sync plan (read failed, or not yet read)
                                  is NOT "no drift": the old two-way rendered it in the same
                                  muted current-version form as a node on target, so a dead
                                  sync route painted the whole fleet as current. */}
                              {syncState(sp) === "unread" ? (
                                <span className="text-amber-400" title="the sync plan for this node was not read — target bundle unknown, drift cannot be assessed">v{n.bundleVersion} · target unread</span>
                              ) : sp !== undefined && syncState(sp) === "update" ? (
                                <span className="text-amber-400">v{n.bundleVersion} → v{sp.targetBundleVersion}</span>
                              ) : (
                                <span className="text-muted-foreground">v{n.bundleVersion}</span>
                              )}
                            </td>
                            <td className="py-1.5 text-muted-foreground">{n.lastSyncMinsAgo}m ago</td>
                            <td className="py-1.5">
                              <span className={`inline-flex items-center gap-1.5 ${st.text}`}>
                                <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                                {st.label}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                      {shownNodes.length === 0 && (
                        <tr><td colSpan={6} className="py-2 text-muted-foreground">{nodes.isError || sites.isError ? "Edge nodes could not be loaded." : nodes.data && sites.data ? (tNodes.length === 0 ? "No edge nodes" : "No edge nodes need attention.") : "Loading edge nodes…"}</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
          {tenants.isError ? (
            <div className="text-sm text-muted-foreground font-mono p-4">{String(tenants.error instanceof Error ? tenants.error.message : tenants.error)}</div>
          ) : !tenants.data ? (
            <div className="text-sm text-muted-foreground p-4">Loading tenants…</div>
          ) : null}
          {/* The sync read's failure was surfaced nowhere; every BUNDLE cell above
              reads "target unread" because of it, and this line says why. */}
          {sync.isError && (
            <div className="text-xs text-amber-400 font-mono px-4 pb-2">
              {sync.data
                ? "Sync plans could not be refreshed — drift shown above is from the last successful read"
                : "Sync plans unreadable — drift cannot be assessed for any node"}
              : {String(sync.error instanceof Error ? sync.error.message : sync.error)}
            </div>
          )}
          {bundles.isError && (
            <div className="text-xs text-amber-400 font-mono px-4 pb-2">
              {bundles.data
                ? "Policy bundles could not be refreshed — those shown above are from the last successful read"
                : "Policy bundles unreadable — no tenant above shows a bundle"}
              : {String(bundles.error instanceof Error ? bundles.error.message : bundles.error)}
            </div>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground font-mono">
        The control plane distributes policy and aggregates health; decisions are made by the local decision plane at each site. Data is deterministic public-safe fixtures.
      </p>
    </div>
  );
}

function Metric({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="border-border bg-card">
      <CardHeader className="pb-2">
        <CardTitle className="text-xs font-mono uppercase tracking-wider text-muted-foreground">{label}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="text-2xl md:text-3xl font-mono font-bold tracking-tight">{value}</div>
        {sub && <div className="text-xs font-mono text-muted-foreground mt-0.5">{sub}</div>}
      </CardContent>
    </Card>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  return (
    <div>
      <div className="text-lg font-mono font-bold">{formatCount(n)}</div>
      <div className="text-[0.6rem] font-mono uppercase tracking-wider text-muted-foreground">{label}</div>
    </div>
  );
}
