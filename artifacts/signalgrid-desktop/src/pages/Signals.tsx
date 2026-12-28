import React, { useState } from "react";
import { useListLatestSignals } from "@workspace/api-client-react";
import { formatClockTime } from "../lib/clock-time";
import { LiveRegion } from "@/components/LiveRegion";

const TYPES = [
  { value: undefined, label: "ALL" },
  { value: "identity" as const, label: "IDENTITY" },
  { value: "device-posture" as const, label: "DEVICE POSTURE" },
  { value: "physical-access" as const, label: "PHYSICAL ACCESS" },
  { value: "network-posture" as const, label: "NETWORK" },
  { value: "operational-signals" as const, label: "OPERATIONAL" },
];

const STATUS_COLOR: Record<string, string> = {
  nominal: "text-green-400 bg-green-400/10",
  anomalous: "text-orange-400 bg-orange-400/10",
  critical: "text-red-400 bg-red-400/10",
  unknown: "text-muted-foreground bg-muted/20",
};

export default function SignalsPage() {
  const [typeFilter, setTypeFilter] = useState<typeof TYPES[number]["value"]>(undefined);
  const { data, isLoading, isError } = useListLatestSignals({ limit: 100, signalType: typeFilter });
  // The feed can replace a signal without changing either count: name the newest one.
  const newest = data?.signals.reduce<(typeof data.signals)[number] | undefined>((a, b) => (!a || b.receivedAt > a.receivedAt ? b : a), undefined);
  // The DesktopLayout shell reads the same feed with { limit: 5 } — a different query
  // key, so this filtered request can fail while the shell's succeeds. Reading the
  // shell's key shares its cache entry (no extra request); the page alerts only
  // when the shell is NOT already announcing the outage: one alert per outage.
  const shellFeed = useListLatestSignals({ limit: 5 });

  return (
    <div className="p-6 space-y-4">
      <LiveRegion
        message={data ? `${TYPES.find((t) => t.value === typeFilter)?.label ?? "ALL"} filter: ${data.signals.length} signals, ${data.signals.filter((s) => s.status === "critical").length} critical${newest ? `; newest: ${newest.status} ${newest.signalType} on ${newest.deviceId}, received ${formatClockTime(newest.receivedAt)}` : ""}.` : ""}
        alert={isError && !shellFeed.isError ? `${TYPES.find((t) => t.value === typeFilter)?.label ?? "ALL"} signals could not be refreshed — this list may be stale.` : ""}
      />
      <div>
        <h1 className="text-xl font-bold tracking-tight">Signals</h1>
        <p className="text-xs font-mono text-muted-foreground mt-0.5">SIGNAL FEED (FIXTURE)</p>
        <p className="text-[11px] text-amber-400/80 mt-1.5 max-w-2xl">
          Synthetic fixtures. Network / operational categories shown here are candidate,
          not evaluated by the decision core (identity, device posture, DockBridge custody, CIS baseline).
        </p>
      </div>

      <div className="flex gap-1.5 flex-wrap">
        {TYPES.map(t => (
          <button
            key={t.label}
            onClick={() => setTypeFilter(t.value)}
            aria-pressed={typeFilter === t.value}
            className={`px-2.5 py-1 text-xs font-mono rounded border transition-colors ${
              typeFilter === t.value
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-card text-muted-foreground border-border hover:border-primary/50"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="bg-card border border-border rounded overflow-hidden">
        <div className="grid grid-cols-[100px_160px_1fr_180px_120px] text-xs font-mono text-muted-foreground border-b border-border bg-background/50 px-3 py-2">
          <span>STATUS</span>
          <span>SIGNAL TYPE</span>
          <span>DEVICE</span>
          <span>PLATFORM</span>
          <span className="text-right">RECEIVED</span>
        </div>
        <div className="divide-y divide-border/50 max-h-[calc(100vh-14rem)] overflow-y-auto">
          {isError && (
            <div className="px-3 py-2 text-xs font-mono text-status-restrict">
              {data ? "SIGNAL FEED NOT REFRESHED — this list may be stale." : "SIGNAL FEED UNREACHABLE — nothing below is known."}
            </div>
          )}
          {isLoading ? (
            Array.from({ length: 10 }).map((_, i) => (
              <div key={i} className="h-9 bg-muted/10 animate-pulse mx-3 my-1 rounded" />
            ))
          ) : isError ? (
            <div className="px-3 py-6 text-xs font-mono text-status-restrict">
              SIGNAL FEED UNREACHABLE — nothing below is known.
            </div>
          ) : data?.signals.length === 0 ? (
            <div className="px-3 py-6 text-xs font-mono text-muted-foreground">
              {typeFilter ? "No signals of this type." : "No signals received."}
            </div>
          ) : data?.signals.map(s => (
            <div key={s.id} className="grid grid-cols-[100px_160px_1fr_180px_120px] px-3 py-2 hover:bg-muted/20 transition-colors text-xs font-mono">
              <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-xs font-semibold ${Object.hasOwn(STATUS_COLOR, s.status) ? STATUS_COLOR[s.status] : ""}`}>
                {s.status.toUpperCase()}
              </span>
              <span className="text-foreground/70 capitalize">{s.signalType.replace(/-/g, " ")}</span>
              <span className="text-muted-foreground truncate pr-2">{s.deviceId}</span>
              <span className="text-muted-foreground">{s.platform}</span>
              <span className="text-right text-muted-foreground">{formatClockTime(s.receivedAt)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
