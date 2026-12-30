import React, { useState } from "react";
import { useListLatestSignals, ListLatestSignalsSignalType } from "@workspace/api-client-react";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SignalStatusBadge } from "@/components/StatusBadge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatTimeAgo } from "@/lib/format";
import { filterSignalsByDevice } from "@/lib/signalSearch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

const SIGNAL_TYPE_COLORS: Record<string, string> = {
  "identity": "text-teal-400 bg-teal-400/10 border-teal-400/20",
  "device-posture": "text-green-400 bg-green-400/10 border-green-400/20",
  "session-context": "text-purple-400 bg-purple-400/10 border-purple-400/20",
  "operational-signals": "text-amber-400 bg-amber-400/10 border-amber-400/20",
  "network-posture": "text-slate-400 bg-slate-400/10 border-slate-400/20",
  "physical-access": "text-orange-400 bg-orange-400/10 border-orange-400/20",
};

// Own keys only: a plain index read also reaches Object.prototype, so a signal
// type named "constructor" or "toString" would get a function, not a class string.
function signalTypeColorClass(signalType: string): string {
  const own = Object.hasOwn(SIGNAL_TYPE_COLORS, signalType) ? SIGNAL_TYPE_COLORS[signalType] : undefined;
  return own ?? "text-muted-foreground bg-muted/20 border-border";
}

const TABS = [
  { value: "all", label: "ALL SIGNALS" },
  { value: "identity", label: "IDENTITY" },
  { value: "device-posture", label: "DEVICE POSTURE" },
  { value: "session-context", label: "SESSION CONTEXT" },
  { value: "operational-signals", label: "OPERATIONAL" },
  { value: "network-posture", label: "NETWORK POSTURE" },
  { value: "physical-access", label: "PHYSICAL ACCESS" },
];

export function SignalList() {
  const [activeTab, setActiveTab] = useState<string>("all");
  const [deviceQuery, setDeviceQuery] = useState("");

  const signalType = activeTab === "all" ? undefined : activeTab as ListLatestSignalsSignalType;

  const { data: signalsData, isLoading, isError, error } = useListLatestSignals({
    limit: 100,
    signalType,
  });

  const loadedSignals = signalsData?.signals ?? [];
  const shownSignals = filterSignalsByDevice(loadedSignals, deviceQuery);
  const signalCount = deviceQuery.trim()
    ? `${shownSignals.length} OF ${loadedSignals.length} SIGNALS`
    : `${loadedSignals.length} SIGNALS`;

  return (
    <div className="p-8 max-w-7xl mx-auto space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Signal Feed</h1>
        {/* A failed read is not "0 SIGNALS": the count defaulted to 0 and the body
            rendered an empty table, which is exactly what a quiet, healthy feed looks like. */}
        <p className="text-muted-foreground mt-1 font-mono text-sm">
          SIGNAL STREAM (FIXTURE) — {signalsData ? signalCount : isError ? "FEED UNAVAILABLE" : "…"}
        </p>
        <p className="text-xs text-amber-400/80 mt-2 max-w-2xl">
          Synthetic fixture data. This catalog view includes candidate signal categories
          (session, network, operational) that the decision core does not evaluate today —
          the core normalizes identity, device posture, DockBridge custody, and CIS baseline.
          Physical access is also a candidate category that the core does not evaluate today.
          {/* Source for the sentence above: SIGNAL_CATEGORIES in lib/signalgrid-core/src/types.ts,
              the list the core's SignalCategory type comes from, has no door or area-access
              category. Its badge_binding is custody (is the badge in the reader case), which
              this note already counts as evaluated. IntegrationDetail.tsx says the same. */}
        </p>
      </div>

      <div className="space-y-2 max-w-sm">
        <Label htmlFor="signal-device-search">Search devices</Label>
        <Input
          id="signal-device-search"
          type="search"
          placeholder="Search by device ID"
          aria-describedby="signal-device-search-help"
          value={deviceQuery}
          onChange={(e) => setDeviceQuery(e.target.value)}
          className="font-mono text-sm bg-card border-border"
        />
        {/* "Up to 100" is the `limit` of the useListLatestSignals call above. */}
        <p id="signal-device-search-help" className="text-xs text-muted-foreground">
          Searches the loaded signals (up to 100).
        </p>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="font-mono text-[10px] flex-wrap h-auto gap-1 bg-card border border-border p-1">
          {TABS.map((tab) => (
            <TabsTrigger key={tab.value} value={tab.value} className="text-[10px] tracking-wider">
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <Card className="border-border overflow-hidden">
        <Table>
          <TableHeader className="bg-card">
            <TableRow className="border-border hover:bg-transparent">
              <TableHead className="w-[110px] font-mono text-[10px] uppercase tracking-wider">Status</TableHead>
              <TableHead className="font-mono text-[10px] uppercase tracking-wider">Type</TableHead>
              <TableHead className="font-mono text-[10px] uppercase tracking-wider">Platform</TableHead>
              <TableHead className="font-mono text-[10px] uppercase tracking-wider">Device ID</TableHead>
              <TableHead className="font-mono text-[10px] uppercase tracking-wider">Value Preview</TableHead>
              <TableHead className="font-mono text-[10px] uppercase tracking-wider text-right">Received</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!signalsData && !isError ? (
              <TableRow>
                <TableCell colSpan={6} className="h-32 text-center text-muted-foreground font-mono">
                  {isLoading ? "Loading signals..." : "Signals not loaded — waiting for a network connection."}
                </TableCell>
              </TableRow>
            ) : isError && !signalsData ? (
              <TableRow>
                <TableCell colSpan={6} className="h-32 text-center text-muted-foreground font-mono">
                  Signal feed unavailable — the control plane did not answer.
                  <div className="text-xs mt-1">{String(error instanceof Error ? error.message : error)}</div>
                </TableCell>
              </TableRow>
            ) : signalsData && signalsData.signals.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="h-32 text-center text-muted-foreground font-mono">No signals found.</TableCell>
              </TableRow>
            ) : loadedSignals.length > 0 && shownSignals.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="h-32 text-center text-muted-foreground font-mono">No signals match this device search.</TableCell>
              </TableRow>
            ) : (
              shownSignals.map((signal) => {
                const typeColor = signalTypeColorClass(signal.signalType);
                return (
                  <TableRow key={signal.id} className="border-border hover:bg-muted/30">
                    <TableCell>
                      <SignalStatusBadge status={signal.status} />
                    </TableCell>
                    <TableCell>
                      <span className={`inline-block px-2 py-0.5 rounded border text-[10px] font-mono uppercase tracking-wider ${typeColor}`}>
                        {signal.signalType}
                      </span>
                    </TableCell>
                    <TableCell className="font-mono text-sm">{signal.platform}</TableCell>
                    <TableCell className="font-mono text-sm truncate max-w-[140px]" title={signal.deviceId}>
                      {signal.deviceId}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground max-w-[280px] truncate" title={JSON.stringify(signal.value)}>
                      {JSON.stringify(signal.value)}
                    </TableCell>
                    <TableCell className="font-mono text-sm text-right text-muted-foreground">
                      {formatTimeAgo(signal.receivedAt)}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
