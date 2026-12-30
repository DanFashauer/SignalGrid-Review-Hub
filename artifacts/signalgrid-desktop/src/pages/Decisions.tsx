import React, { useState } from "react";
import { useListDecisions } from "@workspace/api-client-react";
import { outcomeTone } from "../lib/outcome-tone";
import { formatClockTime } from "../lib/clock-time";
import { formatCount } from "../lib/count";
import { formatLatency } from "../lib/latency";
import { decisionsToCsv, type DecisionCsvRow } from "../lib/decisionsCsv";
import { LiveRegion } from "@/components/LiveRegion";

const OUTCOMES = ["all", "allow", "step-up", "restrict", "deny"] as const;
type Filter = typeof OUTCOMES[number];

// The verdict→tone decision lives in lib/outcome-tone.ts and nowhere else. This
// page used to carry its own map with a NEUTRAL fallback (`?? "text-muted-
// foreground"`), so a verdict the map did not name — `step_up` spelled with an
// underscore, `escalate`, an empty string — rendered in the same grey as a
// timestamp. The doctrine in outcome-tone.ts is that an unrecognised verdict
// takes the RESTRICTIVE tone; it was written there and never carried here.

function exportCSV(rows: DecisionCsvRow[]) {
  if (!rows.length) return;
  const blob = new Blob([decisionsToCsv(rows)], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = `decisions-${Date.now()}.csv`; a.click();
  URL.revokeObjectURL(url);
}

export default function DecisionsPage() {
  const [filter, setFilter] = useState<Filter>("all");
  const { data, isLoading, isError } = useListDecisions({
    limit: 200,
    outcome: filter === "all" ? undefined : filter as any,
  });

  return (
    <div className="p-6 space-y-4">
      <LiveRegion
        message={data ? `${data.decisions.length} decisions shown, ${data.decisions.filter((d) => d.outcome === "deny").length} denied${data.decisions[0] ? `, newest record ${data.decisions[0].id.slice(-6)} at ${formatClockTime(data.decisions[0].evaluatedAt)}` : ""}.` : ""}
        alert={isError ? "Decisions could not be loaded." : ""}
      />
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Decisions</h1>
          <p className="text-xs font-mono text-muted-foreground mt-0.5">RUNTIME ACCESS DECISION LOG</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex gap-1">
            {OUTCOMES.map(o => (
              <button
                key={o}
                onClick={() => setFilter(o)}
                aria-pressed={filter === o}
                className={`px-2.5 py-1 text-xs font-mono rounded border transition-colors ${
                  filter === o
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-card text-muted-foreground border-border hover:border-primary/50"
                }`}
              >
                {o.toUpperCase()}
              </button>
            ))}
          </div>
          <button
            onClick={() => exportCSV(isError ? [] : data?.decisions ?? [])}
            disabled={isError || !data?.decisions.length}
            className="px-3 py-1 text-xs font-mono rounded border border-border bg-card text-muted-foreground hover:text-foreground hover:border-primary/50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            EXPORT CSV
          </button>
        </div>
      </div>

      <div className="bg-card border border-border rounded overflow-hidden">
        <div className="grid grid-cols-[120px_1fr_1fr_160px_80px_120px] text-xs font-mono text-muted-foreground border-b border-border bg-background/50 px-3 py-2">
          <span>OUTCOME</span>
          <span>IDENTITY</span>
          <span>DEVICE ID</span>
          <span>WORKFLOW</span>
          <span className="text-right">LATENCY</span>
          <span className="text-right">TIME</span>
        </div>
        <div className="divide-y divide-border/50 max-h-[calc(100vh-16rem)] overflow-y-auto">
          {isLoading ? (
            Array.from({ length: 10 }).map((_, i) => (
              <div key={i} className="h-9 bg-muted/10 animate-pulse mx-3 my-1 rounded" />
            ))
          ) : isError ? (
            // A failed fetch used to render the same empty list as "no decisions".
            // An unreachable log is not an empty log; say which one this is.
            <div className="px-3 py-6 text-xs font-mono text-status-restrict">
              DECISION LOG UNREACHABLE — nothing below is known. Retry, or check the control plane.
            </div>
          ) : !data ? (
            <div className="px-3 py-6 text-xs font-mono text-muted-foreground">Decision log not read. This computer may be offline.</div>
          ) : data?.decisions.length === 0 ? (
            <div className="px-3 py-6 text-xs font-mono text-muted-foreground">
              {filter === "all" ? "No decisions recorded yet." : "No decisions match this outcome filter."}
            </div>
          ) : data?.decisions.map(d => (
            <div key={d.id} className="grid grid-cols-[120px_1fr_1fr_160px_80px_120px] px-3 py-2 hover:bg-muted/20 transition-colors text-xs font-mono decision-row">
              <span className={`font-semibold ${outcomeTone(d.outcome)}`}>{d.outcome.toUpperCase()}</span>
              <span className="text-foreground/80 truncate pr-2">{d.identityId}</span>
              <span className="text-muted-foreground truncate pr-2">{d.deviceId}</span>
              <span className="text-muted-foreground truncate pr-2">{d.workflowId}</span>
              <span className="text-right text-muted-foreground">{formatLatency(d.latencyMs)}ms</span>
              <span className="text-right text-muted-foreground">{formatClockTime(d.evaluatedAt)}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="text-xs font-mono text-muted-foreground">
        {data && !isError ? `${formatCount(data.total)} total decisions · ${data.decisions.length} shown` : "– total decisions · – shown"}
      </div>
    </div>
  );
}
