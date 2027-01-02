import React from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { controlPlane } from "@/lib/control-plane";
import {
  allLoaded as everySurfaceLoaded,
  anyLoaded as someSurfaceLoaded,
  failedSurfaceNames,
  gridCaveats,
  gridFacts,
  gridHeadlineKind,
  pillarSummaries,
} from "@/lib/gridStatus";

// Grid overview — the whole grid at a glance (the capstone of the Build-the-grid
// surfaces). Composes the five read-only rollups the mobile PWA already exposes —
// coverage, signal sourcing, config, provisioning, app resilience — into one
// status, so "the grid which is the entire infrastructure" reads in a single
// screen. It is a composition of existing /cp/v1 reads; it adds no new authority
// and enforces nothing.

export function GridOverview() {
  const cov = useQuery({ queryKey: ["cp-grid-coverage"], queryFn: () => controlPlane.gridCoverage() });
  const src = useQuery({ queryKey: ["cp-grid-sourcing"], queryFn: () => controlPlane.gridSourcing() });
  const cfg = useQuery({ queryKey: ["cp-grid-config-page"], queryFn: () => controlPlane.gridConfig() });
  const prov = useQuery({ queryKey: ["cp-provisioning"], queryFn: () => controlPlane.provisioning() });
  const res = useQuery({ queryKey: ["cp-app-resilience-page"], queryFn: () => controlPlane.appResilience() });

  const coverage = cov.data?.coverage;
  // `/cp/v1/grid/coverage` serves a projection — states inferred from acquisition
  // method, nothing contacted — so these figures are a ceiling, not a reading. The
  // hero metric used to paint 100% emerald and the pillar card used to say "handled".
  // Green is reserved for an observed basis, because green means measured.
  const sourcing = src.data?.summary;
  const config = cfg.data;
  const plan = prov.data?.plan;
  const sensitive = prov.data?.plan.matched ? prov.data.recording.steps.filter((s) => s.sensitive).length : 0;
  const approvalNote = plan ? ` (${sensitive} step${sensitive === 1 ? "" : "s"} would await approval)` : "";
  const fleet = res.data?.fleet;

  const grid = { coverage, sourcing, config, fleet, plan };
  const { covProjected, configOk } = gridFacts(grid);

  // The honest headline: autonomous where every dependency holds; the caveats are
  // named, never hidden (gaps in sourcing, blocked apps, config errors).
  // The caveat that was missing, and the one that gates the green line below.
  //
  // "The grid is handling its situations on its own" is a claim about now. Coverage
  // from a projection is a claim about a ceiling — no signal was observed, nothing was
  // contacted. The old caveat list named signal gaps, blocked apps and config errors,
  // all real; it had no entry for "this number was never measured", so an estate with
  // no `unavailable` signals would show a full green all-clear computed entirely from
  // acquisition method.
  //
  // This makes the green branch unreachable while /cp/v1 serves a projection, which is
  // the correct outcome rather than a regression: that sentence cannot be earned by a
  // ceiling. It becomes reachable again the moment coverage is computed from observed
  // signal states, which is exactly when it would be true.
  const caveats = gridCaveats(grid);
  // Fail-safe honesty: only claim "all clear" once EVERY surface has loaded.
  // Caveats accumulate only from data already in hand, so gating the green state
  // on `anyLoaded` would read false-green while a slow/errored surface (whose
  // gaps/blocked default to 0) is still pending. Require all five.
  const loaded = [cov.data, src.data, cfg.data, prov.data, res.data];
  const anyLoaded = someSurfaceLoaded(loaded);
  const allLoaded = everySurfaceLoaded(loaded);
  // A settled error is not "loading": with every /cp/v1 read 404ing (the
  // shared-device-gateway profile does not mount the control-plane router) this
  // hero read "Loading the grid…" forever, and a partial failure read "no issues in
  // what has loaded so far" — a pending word over a dead surface. Name the surfaces
  // that did not answer; nothing here can be called clear until they do.
  const failed = failedSurfaceNames([
    [cov, "coverage"],
    [src, "sourcing"],
    [cfg, "config"],
    [prov, "provisioning"],
    [res, "app resilience"],
  ]);
  const headline = gridHeadlineKind({ failed, caveats, anyLoaded, allLoaded });
  const pillars = pillarSummaries(grid);

  return (
    <div className="p-8 max-w-6xl mx-auto space-y-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Grid</h1>
        <p className="text-muted-foreground mt-1 font-mono text-sm">THE WHOLE GRID AT A GLANCE · READ-ONLY · FIXTURE</p>
      </div>

      {/* Hero status */}
      <Card className="border-primary/30">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-mono uppercase tracking-wider text-primary">Grid status</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Metric label={covProjected ? "Coverage ceiling" : "Coverage"} value={coverage ? `${coverage.coveragePct}%` : "-"} accent={coverage && coverage.coveragePct === 100 && !covProjected ? "text-emerald-400" : "text-amber-400"} sub={coverage ? `${coverage.handled}/${coverage.total} situations` : ""} />
            <Metric label="Signals sourced" value={sourcing ? `${sourcing.wireable}/${sourcing.total}` : "-"} accent={sourcing ? (sourcing.unavailable ? "text-amber-400" : "text-emerald-400") : undefined} sub={sourcing ? `${sourcing.vendorIntegrated} vendor · ${sourcing.gridCollected} grid-lifted` : ""} />
            <Metric label="Config" value={config ? (configOk ? "valid" : "invalid") : "-"} accent={config ? (configOk ? "text-emerald-400" : "text-red-400") : undefined} sub={config ? `${config.summary.errors} err · ${config.summary.warnings} warn` : ""} />
            <Metric label="Apps workable" value={fleet ? `${fleet.workable}/${fleet.total}` : "-"} accent={fleet ? (fleet.blocked ? "text-amber-400" : "text-emerald-400") : undefined} sub={fleet ? (fleet.blocked ? `${fleet.blocked} blocked` : "all workable") : ""} />
          </div>
          <p className="text-sm">
            {headline === "failed" ? (
              <span className="text-red-400">
                Grid status unavailable — the control plane did not answer for {failed.join(", ")}.
                {caveats.length > 0 ? ` Caveats from what did load: ${caveats.join(" · ")}.` : ""} Nothing here reads as clear until every surface answers.
              </span>
            ) : headline === "loading" ? (
              <span className="text-muted-foreground">Loading the grid…</span>
            ) : headline === "caveats" ? (
              <span className="text-amber-400">The grid runs, with named caveats: {caveats.join(" · ")}. Nothing is papered over.</span>
            ) : headline === "partial" ? (
              <span className="text-muted-foreground">Reading the grid… (no issues in what has loaded so far)</span>
            ) : (
              <span className="text-emerald-400">The grid is handling its situations on its own — every dependency holds.</span>
            )}
          </p>
          <p className="text-[0.68rem] text-muted-foreground font-mono">
            Add a signal and the grid sees more; add a workflow and it does more. Provisioning is simulated{approvalNote}; enforcement
            stays off until an owner enables it. Composed live from <span className="text-muted-foreground">/cp/v1</span> — nothing is enforced.
          </p>
        </CardContent>
      </Card>

      {/* Pillars — each links to its surface */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <PillarCard href="/intelligence" title="Grid intelligence" line={pillars.intelligence ? pillars.intelligence.line : "flow health · recommendations"} />
        <PillarCard href="/signal-sourcing" title="Signal sourcing" line={pillars.sourcing ? pillars.sourcing.line : "how each signal reaches the grid"} tone={pillars.sourcing ? pillars.sourcing.tone : undefined} />
        <PillarCard href="/grid-config" title="Grid config" line={pillars.config ? pillars.config.line : "workflows as code"} tone={pillars.config ? pillars.config.tone : undefined} />
        <PillarCard href="/provisioning" title="Device recorder" line={pillars.provisioning ? pillars.provisioning.line : "zero-touch provisioning"} />
        <PillarCard href="/app-resilience" title="App resilience" line={pillars.resilience ? pillars.resilience.line : "work through cloud downtime"} tone={pillars.resilience ? pillars.resilience.tone : undefined} />
      </div>
    </div>
  );
}

function PillarCard({ href, title, line, tone }: { href: string; title: string; line: string; tone?: "ok" | "warn" | "bad" }) {
  const dot = tone === "bad" ? "bg-red-400" : tone === "warn" ? "bg-amber-400" : tone === "ok" ? "bg-emerald-400" : "bg-muted";
  return (
    <Link href={href}>
      <Card className="border-border hover:border-primary/40 transition-colors cursor-pointer">
        <CardContent className="p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-semibold tracking-tight flex items-center gap-2">
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dot}`} />
              {title}
            </div>
            <div className="text-xs font-mono text-muted-foreground mt-0.5 break-words">{line}</div>
          </div>
          <span className="text-muted-foreground shrink-0 font-mono text-xs">→</span>
        </CardContent>
      </Card>
    </Link>
  );
}

function Metric({ label, value, sub, accent }: { label: string; value: string; sub?: string; accent?: string }) {
  return (
    <Card className="border-border bg-card">
      <CardHeader className="pb-2">
        <CardTitle className="text-xs font-mono uppercase tracking-wider text-muted-foreground">{label}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className={`text-2xl md:text-3xl font-mono font-bold tracking-tight ${accent ?? ""}`}>{value}</div>
        {sub && <div className="text-xs font-mono text-muted-foreground mt-0.5">{sub}</div>}
      </CardContent>
    </Card>
  );
}

export default GridOverview;
