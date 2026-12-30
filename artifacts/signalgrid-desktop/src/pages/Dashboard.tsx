import React from "react";
import { useGetDashboardMetrics, useGetDecisionSeries, useListDecisions, useListLatestSignals } from "@workspace/api-client-react";
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { outcomeTone } from "../lib/outcome-tone";
import { formatCount } from "../lib/count";
import { formatLatency } from "../lib/latency";
import { formatPercentage } from "../lib/percentage";
import { LiveRegion } from "@/components/LiveRegion";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { formatClockTime } from "@/lib/clock-time";

export default function DashboardPage() {
  const reduceMotion = usePrefersReducedMotion();
  const { data: metrics, isLoading, isError: metricsError } = useGetDashboardMetrics({ window: "24h" });
  const { data: series, isError: seriesError } = useGetDecisionSeries({ window: "24h", granularity: "hour" });
  const { data: decisions, isError: decisionsError } = useListDecisions({ limit: 10 });
  const { data: signals, isError: signalsError } = useListLatestSignals({ limit: 8 });
  // The DesktopLayout shell reads the feed with { limit: 5 }, a different query key:
  // this { limit: 8 } request can fail while the shell's succeeds. Reading the shell's
  // key shares its cache entry; the page alerts only when the shell is not already.
  const shellFeed = useListLatestSignals({ limit: 5 });
  // Likewise the shell's 1h metrics: an endpoint outage fails both, and the shell's
  // status-bar alert already speaks it.
  const shellMetrics = useGetDashboardMetrics({ window: "1h" });

  const METRICS = [
    { label: "TOTAL DECISIONS", value: formatCount(metrics?.totalDecisions) },
    { label: "ALLOW RATE", value: formatPercentage(metrics?.allowRate), color: "text-green-400" },
    { label: "DENY / RESTRICT", value: formatPercentage(metrics?.restrictDenyRate), color: "text-red-400" },
    { label: "AVG LATENCY", value: metrics ? `${formatLatency(metrics?.avgLatencyMs)}ms` : "–", color: "text-primary" },
  ];

  return (
    <div className="p-6 space-y-6 max-w-screen-xl">
      <LiveRegion
        message={[
          decisions?.decisions[0]
            ? `Most recent decision: ${decisions.decisions[0].outcome.replace("_", " ")}, record ${decisions.decisions[0].id.slice(-6)} at ${formatClockTime(decisions.decisions[0].evaluatedAt)}. ${signals && !signalsError ? `${signals.signals.filter((s) => s.status === "critical").length} critical signals.` : "Critical signal count unknown."}`
            : "",
          // The metric tiles and the volume chart poll too: a refresh that changes only
          // them must change this text.
          metrics && !metricsError
            ? `24 hours: ${formatCount(metrics.totalDecisions)} decisions, ${formatPercentage(metrics.allowRate)} allow, ${formatPercentage(metrics.restrictDenyRate)} deny or restrict, ${formatLatency(metrics.avgLatencyMs)}ms average latency.`
            : "",
          series?.series?.length && !seriesError
            ? `Latest hour (${new Date(series.series[series.series.length - 1].timestamp).toLocaleTimeString()}): ${series.series[series.series.length - 1].allow} allow, ${series.series[series.series.length - 1].stepUp} step-up, ${series.series[series.series.length - 1].restrict} restrict, ${series.series[series.series.length - 1].deny} deny.`
            : "",
        ].filter(Boolean).join(" ")}
        alert={[
          decisionsError ? "Decisions could not be loaded." : "",
          (metricsError && !shellMetrics.isError) || seriesError
            ? `Dashboard ${[metricsError && !shellMetrics.isError ? "metrics" : "", seriesError ? "decision series" : ""].filter(Boolean).join(" and ")} could not be refreshed; figures shown may be stale.`
            : "",
          // The DesktopLayout shell owns the signal-feed outage alert: one assertive
          // announcement per outage, so this one speaks only when the shell is not.
          signalsError && !shellFeed.isError ? "Dashboard signal list could not be refreshed; critical signal count unknown." : "",
        ].filter(Boolean).join(" ")}
      />
      <div>
        <h1 className="text-xl font-bold tracking-tight">Overview</h1>
        <p className="text-xs font-mono text-muted-foreground mt-0.5">24H SYSTEM TELEMETRY (FIXTURE)</p>
      </div>

      {/* Metrics */}
      {metricsError && <div className="text-xs font-mono text-status-restrict">Metrics could not be refreshed; the figures below are missing or out of date.</div>}
      <div className="grid grid-cols-4 gap-3">
        {METRICS.map(m => (
          <div key={m.label} className="bg-card border border-border rounded p-4">
            <div className="text-xs font-mono text-muted-foreground mb-1">{m.label}</div>
            <div className={`text-2xl font-mono font-bold tracking-tight ${m.color ?? "text-foreground"}`}>
              {isLoading ? <div className="h-8 w-16 bg-muted/40 rounded animate-pulse" /> : m.value}
            </div>
          </div>
        ))}
      </div>

      {/* Chart */}
      <div className="bg-card border border-border rounded p-4">
        <div className="text-xs font-mono text-muted-foreground mb-3 uppercase tracking-wider">Decision Volume (24h)</div>
        <div className="h-48">
          {series?.series ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series.series}>
                <defs>
                  <linearGradient id="ga" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="hsl(var(--decision-allow))" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="hsl(var(--decision-allow))" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="gd" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="hsl(var(--decision-deny))" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="hsl(var(--decision-deny))" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                <XAxis dataKey="timestamp" tickFormatter={t => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} stroke="hsl(var(--muted-foreground))" fontSize={10} />
                <YAxis stroke="hsl(var(--muted-foreground))" fontSize={10} />
                <Tooltip contentStyle={{ backgroundColor: "hsl(var(--popover))", borderColor: "hsl(var(--border))", fontSize: 12 }} labelFormatter={t => new Date(t).toLocaleString()} />
                <Area isAnimationActive={!reduceMotion} type="monotone" dataKey="allow" stroke="hsl(var(--decision-allow))" fillOpacity={1} fill="url(#ga)" stackId="1" />
                <Area isAnimationActive={!reduceMotion} type="monotone" dataKey="stepUp" stroke="hsl(var(--decision-review))" fillOpacity={0.4} fill="hsl(var(--decision-review))" stackId="1" />
                <Area isAnimationActive={!reduceMotion} type="monotone" dataKey="restrict" stroke="hsl(var(--decision-deny))" strokeDasharray="4 2" fillOpacity={0.25} fill="hsl(var(--decision-deny))" stackId="1" />
                <Area isAnimationActive={!reduceMotion} type="monotone" dataKey="deny" stroke="hsl(var(--decision-deny))" fillOpacity={1} fill="url(#gd)" stackId="1" />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex items-center justify-center h-full text-muted-foreground text-sm">{seriesError ? "Decision volume could not be loaded." : "Loading..."}</div>
          )}
        </div>
        <div className="flex gap-4 mt-2">
          {/*
            RESTRICT and DENY are both painted from `--decision-deny` on purpose —
            only three decision tones are ratified, and the chart separates the two
            bands with a dash pattern rather than inventing a fourth colour.

            The legend used to reproduce the COLOUR and drop the PATTERN, so the two
            swatches were byte-identical: a computed 1.0000:1, no rendered boundary,
            on the only key the chart has. A reader could not tell which band was
            which, and restrict and deny are different operational outcomes.

            `dashed: true` gives RESTRICT the chart's own differentiator, so the key
            reproduces what the chart does instead of contradicting it.
          */}
          {[
            { c: "hsl(var(--decision-allow))", l: "ALLOW", dashed: false },
            { c: "hsl(var(--decision-review))", l: "STEP-UP", dashed: false },
            { c: "hsl(var(--decision-deny))", l: "RESTRICT", dashed: true },
            { c: "hsl(var(--decision-deny))", l: "DENY", dashed: false },
          ].map(({ c, l, dashed }) => (
            <div key={l} className="flex items-center gap-1.5">
              <div
                className="w-2 h-2 rounded-sm"
                style={
                  dashed
                    ? { border: `1px dashed ${c}`, background: "transparent" }
                    : { background: c }
                }
              />
              <span className="text-xs font-mono text-muted-foreground">{l}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        {/* Decision feed */}
        <div className="bg-card border border-border rounded p-4">
          <div className="text-xs font-mono text-muted-foreground mb-3 uppercase tracking-wider">Recent decisions (fixture)</div>
          <div className="space-y-1.5">
            {decisionsError && <div className="text-xs font-mono text-status-restrict">Decisions could not be refreshed; any shown may be out of date.</div>}
            {decisions?.decisions.slice(0, 8).map(d => (
              <div key={d.id} className="flex items-center gap-3 px-2 py-1.5 rounded hover:bg-muted/30 transition-colors decision-row">
                <span className={`text-xs font-mono font-semibold w-14 shrink-0 ${outcomeTone(d.outcome)}`}>{d.outcome.toUpperCase()}</span>
                <span className="text-xs font-mono text-foreground/80 truncate flex-1">{d.identityId}</span>
                <span className="text-xs font-mono text-muted-foreground shrink-0">{formatLatency(d.latencyMs)}ms</span>
              </div>
            ))}
          </div>
        </div>

        {/* Signal feed */}
        <div className="bg-card border border-border rounded p-4">
          <div className="text-xs font-mono text-muted-foreground mb-3 uppercase tracking-wider">Signal Feed</div>
          <div className="space-y-1.5">
            {signalsError && <div className="text-xs font-mono text-status-restrict">Signals could not be refreshed; any shown may be out of date.</div>}
            {signals?.signals.slice(0, 8).map(s => (
              <div key={s.id} className="flex items-center gap-3 px-2 py-1.5 rounded hover:bg-muted/30 transition-colors">
                <span className={`text-xs font-mono font-semibold w-16 shrink-0 ${
                  s.status === "critical" ? "text-red-400" :
                  s.status === "anomalous" ? "text-orange-400" :
                  s.status === "nominal" ? "text-green-400" : "text-muted-foreground"
                }`}>{s.status.toUpperCase()}</span>
                <span className="text-xs font-mono text-foreground/80 truncate flex-1">{s.platform}</span>
                <span className="text-xs font-mono text-muted-foreground shrink-0 capitalize">{s.signalType.replace(/-/g, " ")}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
