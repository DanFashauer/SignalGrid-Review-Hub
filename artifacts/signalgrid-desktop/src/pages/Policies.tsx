import React from "react";
import { useListPolicies } from "@workspace/api-client-react";
import { formatClockTime } from "@/lib/clock-time";
import { failModeTone, outcomeTone } from "@/lib/outcome-tone";
import { LiveRegion } from "@/components/LiveRegion";

export default function PoliciesPage() {
  const { data: lastData, isLoading, isError } = useListPolicies();
  const data = isError ? undefined : lastData;
  // A poll can change a policy in place (fail mode, rules, active) without
  // changing the count: announce the most recently updated one, by name and time.
  const latest = data?.policies.reduce<(typeof data.policies)[number] | undefined>((a, b) => (!a || b.updatedAt > a.updatedAt ? b : a), undefined);

  return (
    <div className="p-6 space-y-4">
      <LiveRegion message={data ? `${data.policies.length} policies, ${data.policies.filter((p) => p.active).length} active${latest ? `; last changed: ${latest.name} (${latest.active ? "active" : "inactive"}, ${latest.failMode}, ${latest.rules.length} rules) at ${formatClockTime(latest.updatedAt)}` : ""}.` : ""} alert={isError ? "Policies could not be loaded." : ""} />
      <div>
        <h1 className="text-xl font-bold tracking-tight">Policies</h1>
        <p className="text-xs font-mono text-muted-foreground mt-0.5">ACCESS CONTROL POLICY ENGINE</p>
      </div>

      <div className="space-y-3">
        {isLoading ? (
          Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-24 bg-card border border-border rounded animate-pulse" />
          ))
        ) : isError || !data ? (
          <div className="px-3 py-6 text-xs font-mono text-status-restrict">POLICY LIST UNREACHABLE — which policies are active is unknown.</div>
        ) : data?.policies.map(p => (
          <div key={p.id} className={`bg-card border rounded p-4 space-y-3 ${p.active ? "border-border" : "border-border/40 opacity-60"}`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className={`w-1.5 h-6 rounded-full ${p.active ? "bg-primary" : "bg-muted"}`} />
                <div>
                  <div className="font-semibold text-sm">{p.name}</div>
                  <div className="text-xs font-mono text-muted-foreground mt-0.5">{p.workflowPattern}</div>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <span className={`text-xs font-mono px-2 py-0.5 rounded border ${failModeTone(p.failMode)}`}>
                  {p.failMode.toUpperCase()}
                </span>
                <span className={`text-xs font-mono ${p.active ? "text-green-400" : "text-muted-foreground"}`}>
                  {p.active ? "ACTIVE" : "INACTIVE"}
                </span>
              </div>
            </div>
            {p.description && (
              <p className="text-xs text-muted-foreground pl-4">{p.description}</p>
            )}
            <div className="flex gap-2 pl-4 flex-wrap">
              {p.rules.map((r, idx) => (
                <div key={idx} className="text-xs font-mono px-2 py-1 rounded border border-border bg-background/50 flex items-center gap-2">
                  <span className="text-muted-foreground capitalize">{r.signal.replace(/-/g, " ")}</span>
                  <span className="text-foreground/40">·</span>
                  <span className="text-foreground/70">{r.condition}</span>
                  <span className="text-foreground/40">→</span>
                  <span className={`font-semibold ${
                    outcomeTone(r.outcome)
                  }`}>{r.outcome.toUpperCase()}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
