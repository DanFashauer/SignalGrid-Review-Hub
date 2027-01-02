import React, { useState, useMemo } from "react";
import { Link, useLocation } from "wouter";
import { useListIntegrations } from "@workspace/api-client-react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { IntegrationStatusBadge } from "@/components/StatusBadge";
import { formatCount, formatTimeAgo } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Search, ExternalLink } from "lucide-react";
import { GithubIcon } from "@/components/ui/brand-icons";
import {
  CATEGORY_ORDER,
  CATEGORY_OWNER_TEAM,
  filterIntegrations,
  groupByCategory,
  latencyClass,
  signalTypeColor,
  statusTotals,
  type ExtendedIntegration,
} from "@/lib/integrationCatalog";

const CATEGORY_DESCRIPTIONS: Record<string, string> = {
  "IGA / IDP": "Identity governance, administration, and authentication providers",
  "MDM / UEM": "Mobile device management and unified endpoint management",
  "EDR / XDR": "Endpoint detection, response, and extended detection & response",
  "SIEM": "Security information and event management platforms",
  "Networking / SDN": "Network infrastructure, SDN controllers, and access control",
  "Firewall / SASE": "Next-gen firewalls, SASE platforms, and SOAR orchestration",
  "Physical Access (PACS)": "Physical access control systems, biometrics, and badge credential platforms",
  "Security Keys / FIDO2": "Hardware security keys, passkeys, and phishing-resistant authenticators",
  "Mobile Credentials": "Apple Wallet, Google Wallet, and mobile badge credential platforms",
  "IoT / Smart Building": "Matter/CSA, building automation, and smart environment signal sources",
  "Cellular / eSIM": "Carrier IoT connectivity, eSIM management, and post-exit device reachability",
  "Infrastructure Monitoring": "Observability, metrics, and infrastructure health signal sources",
  "SOAR / Automation": "Security orchestration, event routing, and automated response platforms",
  "ITSM": "IT service management, incident response, and on-call platforms",
  "Disaster Recovery / BC": "Backup, replication, and business continuity resilience signal sources",
  "GRC / Compliance": "Governance, risk, compliance, and vulnerability management platforms — including DISA STIG, FedRAMP, and CMMC",
};

export function IntegrationList() {
  const { data: integrationsData, isLoading, isError, error } = useListIntegrations();
  const [search, setSearch] = useState("");
  const [activeCategory, setActiveCategory] = useState<string>("all");
  const [, navigate] = useLocation();

  const allIntegrations = (integrationsData?.integrations ?? []) as ExtendedIntegration[];

  const filtered = useMemo(() => filterIntegrations(allIntegrations, search, activeCategory), [allIntegrations, search, activeCategory]);

  const grouped = useMemo(() => groupByCategory(filtered, CATEGORY_ORDER), [filtered]);

  const { totalConnected, totalDegraded } = statusTotals(allIntegrations);

  // A failed read is its own state — not TOTAL 0 / CONNECTED 0 over "No integrations
  // match your search", which is what a dead backend used to render here.
  if (isError) {
    return (
      <div className="p-8 max-w-7xl mx-auto space-y-6">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Integrations</h1>
          <p className="text-muted-foreground mt-1 font-mono text-sm">SIGNAL-SOURCE CATALOG (FIXTURE)</p>
        </div>
        <div className="text-sm text-muted-foreground font-mono p-4 border border-dashed border-border rounded">
          Integrations unavailable — the control plane did not answer.
          <div className="text-xs mt-1">{String(error instanceof Error ? error.message : error)}</div>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="p-8 max-w-7xl mx-auto">
        <div className="grid grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="h-40 bg-card border border-border rounded animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (!integrationsData) {
    return <div className="p-8 text-sm text-muted-foreground font-mono">Integrations not read. This browser may be offline.</div>;
  }

  return (
    <div className="p-8 max-w-7xl mx-auto space-y-8">
      {/* Header */}
      <div className="flex max-md:flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Integrations</h1>
          {/* Says what the CONNECTED tile beside it counts: fixture records whose
              status field reads "connected" — not live vendor connections. The old
              line said "not connected" over a green CONNECTED 59 on the same screen. */}
          <p className="text-muted-foreground mt-1 font-mono text-sm">
            SIGNAL-SOURCE CATALOG (FIXTURE) — {totalConnected} OF {allIntegrations.length} MARKED CONNECTED IN THE FIXTURE · NO LIVE VENDOR CONNECTION
          </p>
        </div>
        <div className="flex gap-6 text-right">
          <div>
            <div className="text-xs font-mono text-muted-foreground">TOTAL</div>
            <div className="text-2xl font-mono">{allIntegrations.length}</div>
          </div>
          <div>
            <div className="text-xs font-mono text-muted-foreground">CONNECTED</div>
            <div className="text-2xl font-mono text-green-400">{totalConnected}</div>
          </div>
          <div>
            <div className="text-xs font-mono text-muted-foreground">DEGRADED</div>
            <div className="text-2xl font-mono text-amber-400">{totalDegraded}</div>
          </div>
        </div>
      </div>

      {/* Search + filter */}
      <div className="flex gap-4 items-center flex-wrap">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="Search vendors, products, categories..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 font-mono text-sm bg-card border-border"
          />
        </div>
        <div className="flex gap-2 flex-wrap">
          {["all", ...CATEGORY_ORDER].map((cat) => (
            <button
              key={cat}
              onClick={() => setActiveCategory(cat)}
              aria-pressed={activeCategory === cat}
              className={`px-3 py-1.5 rounded text-xs font-mono uppercase tracking-wider border transition-colors ${
                activeCategory === cat
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-card text-muted-foreground border-border hover:border-primary/50"
              }`}
            >
              {cat === "all" ? "ALL" : cat}
            </button>
          ))}
        </div>
      </div>

      {/* Grouped sections */}
      {Object.entries(grouped).map(([category, items]) => (
        <section key={category} className="space-y-4">
          <div className="flex max-md:flex-wrap items-baseline gap-3 border-b border-border pb-2">
            <h2 className="text-sm font-mono font-bold uppercase tracking-widest">{category}</h2>
            <span className="text-xs font-mono text-muted-foreground">{CATEGORY_DESCRIPTIONS[category]}</span>
            {CATEGORY_OWNER_TEAM[category] && (
              <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded border border-primary/20 bg-primary/5 text-xs font-mono text-primary">
                OWNER: {CATEGORY_OWNER_TEAM[category]}
              </span>
            )}
            <span className="ml-auto text-xs font-mono text-muted-foreground">{items.length} {items.length === 1 ? "source" : "sources"}</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {items.map((integration) => (
              <div key={integration.id} onClick={() => navigate(`/integrations/${integration.id}`)}>
                <Card
                  className={`border-border hover:border-primary/50 transition-colors cursor-pointer h-full group ${
                    integration.status === "degraded" ? "border-amber-500/40 bg-amber-500/5" : ""
                  } ${integration.status === "not-configured" ? "opacity-60" : ""}`}
                >
                  <CardHeader className="pb-2">
                    <div className="flex justify-between items-start gap-2">
                      <div className="flex-1 min-w-0">
                        <CardTitle className="text-base leading-tight"><Link href={"/integrations/" + integration.id} onClick={(e) => e.stopPropagation()} className="hover:underline focus-visible:underline">{integration.vendor}</Link></CardTitle>
                        <p className="text-xs text-muted-foreground mt-0.5">{integration.product}</p>
                      </div>
                      <IntegrationStatusBadge status={integration.status} />
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {/* Signal type pills */}
                    <div className="flex flex-wrap gap-1">
                      {integration.signalTypes.map((st) => (
                        <span
                          key={st}
                          className={`inline-block px-2 py-0.5 rounded border text-[10px] font-mono uppercase tracking-wider ${signalTypeColor(st)}`}
                        >
                          {st}
                        </span>
                      ))}
                    </div>

                    {/* Metrics */}
                    {integration.status !== "not-configured" && (
                      <div className="grid grid-cols-2 gap-3 pt-2 border-t border-border/50">
                        <div>
                          <div className="text-[10px] text-muted-foreground font-mono">SIGNALS/24H</div>
                          <div className="font-mono text-sm">{formatCount(integration.signalsIngested24h)}</div>
                        </div>
                        <div>
                          <div className="text-[10px] text-muted-foreground font-mono">LATENCY</div>
                          <div className={`font-mono text-sm ${latencyClass(integration.latencyMs)}`}>
                            {integration.latencyMs}ms
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Error message */}
                    {integration.errorMessage && (
                      <div className="text-[10px] font-mono text-amber-400 bg-amber-400/10 border border-amber-400/20 rounded px-2 py-1.5 break-words">
                        {integration.errorMessage}
                      </div>
                    )}

                    {/* External links */}
                    <div className="flex gap-3 pt-1">
                      {integration.githubUrl && (
                        <a
                          href={integration.githubUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="text-[10px] font-mono text-muted-foreground hover:text-primary flex items-center gap-1 transition-colors"
                        >
                          <GithubIcon className="w-3 h-3" /> GitHub
                        </a>
                      )}
                      {integration.apiDocsUrl && (
                        <a
                          href={integration.apiDocsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="text-[10px] font-mono text-muted-foreground hover:text-primary flex items-center gap-1 transition-colors"
                        >
                          <ExternalLink className="w-3 h-3" /> API Docs
                        </a>
                      )}
                    </div>

                    {/* Last sync footer */}
                    <div className="flex justify-between items-center text-[10px] font-mono text-muted-foreground pt-1 border-t border-border/50">
                      <span>LAST SYNC</span>
                      <span>{formatTimeAgo(integration.lastSync)}</span>
                    </div>
                  </CardContent>
                </Card>
              </div>
            ))}
          </div>
        </section>
      ))}

      {Object.keys(grouped).length === 0 && (
        <div className="text-center py-16 text-muted-foreground font-mono">
          No integrations match your search.
        </div>
      )}
    </div>
  );
}
